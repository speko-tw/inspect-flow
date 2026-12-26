# 權限切換（舊制模組權限 → 固定角色與管理權）

> 站台仍在 v0.7.5 以前時，請改用 [v0.7.7 發布版的這份文件](https://github.com/speko-tw/inspect-flow/blob/v0.7.7/docs/deployment/permission-cutover.md)與同版部署手冊執行；本文件之後的版本已改用還原指令，步驟與舊版不同。

v0.7.6（P3）起，授權只看「專案固定角色」與三項管理權。舊資料（舊角色、模組權限、委派）要由本流程轉成新制，轉換前**必須**經過隔離區演練與負責人確認。依據：#1071 裁定、#1083、ALG-R35。

本流程只新增資料，不刪除也不改寫任何既有資料或操作紀錄：

- 只寫「尚無固定角色的專案成員」的角色，以及「尚未持有」的管理權旗標；已有的固定角色與管理權一律保留。
- 舊制資料表（角色、模組權限、委派）原樣保留，供追查與日後收尾。
- 每位實際被轉換的人員新增一筆 `user.permission_migrated`（操作者為內建 admin）；沒有變動的人不寫。既有稽核列不改。
- 整個轉換是單一交易，提交前任何一步失敗全部回滾（資料不動）。

## 步驟總覽

| 章節 | 做什麼 | 在哪裡做 |
|---|---|---|
| 1 | 線上備份正式機（不停機）→ 還原到隔離區 → 升到要上線的版本 → 產出預覽與決定檔範本 | 正式機只備份；其餘在隔離區 |
| 2 | 負責人逐人確認，填好決定檔 | 負責人 |
| 3 | 在副本 dry-run 並實跑 apply，檢查比對報告 | 隔離區副本 |
| 4 | 還原（沒有反向轉換） | 正式機 |
| 5 | 正式機：記 digest → 預檢新版 → 停機備份並驗證 → 換 image → migrate → dry-run → apply → 確認 0 不一致 → 才啟動 | 正式機（此時才停機） |
| 6 | 驗證登入與各角色落點 | 正式機 |

**為什麼不能先 `up`：** 升級後、轉換前，所有專案成員的固定角色是空的，等於沒有專案權限；服務一啟動就會有人以「沒有權限」的狀態登入並操作。所以 migrate 一律用 `docker compose run --rm --no-deps migrate` 單獨跑，確認轉換與比對都完成才 `up -d`。

服務啟動時，若資料庫仍有專案成員、全部尚無固定角色，且沒有任何 `user.permission_migrated` 紀錄，日誌會提醒「尚未完成權限轉換」並指向本文件。這只是警告，不會阻擋啟動，也不會自動授權；請依下列流程完成轉換。全新安裝、已有固定角色或已有轉換紀錄時不顯示這則警告；它不代替第 3 節的逐帳號比對。此提示條件為 #1237 協調者判斷，可推翻。

## 1. 隔離區副本演練

演練全程**正式機不停機**：備份用不停機的線上備份，正式機的停機只發生在第 5 節。隔離區是另建的專用 Compose 目錄與獨立 `.env`（見 [pilot-install 暫時驗收環境](pilot-install.md#暫時驗收環境與驗收資料清除934)；一律加 `-p inspectflow-trial`，使用全新的 bind mount，不碰正式 volume）。

**1-1. 正式機做線上備份**（[pilot-install 4.1](pilot-install.md#41-線上備份不停機)，需先完成該節一次性的 `compose.override.yaml` 設定；`--keep-forever` 讓這份不被輪替）：

```sh
( set -eu
  REF="$(docker image inspect "$(docker compose images -q app)" \
    --format '{{index .RepoDigests 0}}')"
  docker compose exec -T app python -m app.cli.backup --output /backups \
    --keep-forever --image "${REF%@*}" --image-digest "${REF#*@}"
)
```

**1-2. 在隔離區還原並驗證。** 還原與驗證只能對「相同 image、相同 revision」進行，所以此刻隔離區 `.env` 的 `INSPECTFLOW_IMAGE_TAG` 與 `compose.yaml` 必須是**正式機目前的版本**（尚未升級）：

```sh
( set -eu
  NAME=inspectflow-backup-YYYYmmddTHHMMSSZ-keep   # 以 online-backups/ 內實際目錄名為準
  BK=/絕對路徑/正式機/online-backups
  cd /絕對路徑/inspectflow-trial
  docker compose -p inspectflow-trial run --rm --no-deps -T \
    -v "$BK:/backups:ro" app python -m app.cli.integrity_report \
    --backup "/backups/$NAME"
  docker compose -p inspectflow-trial run --rm --no-deps -T \
    -v "$BK:/backups:ro" --entrypoint /bin/sh app -ec "
    find /data /uploads -mindepth 1 -maxdepth 1 -exec rm -rf {} +
    cp /backups/$NAME/database/inspectflow.db /data/inspectflow.db
    find /backups/$NAME/uploads -type f -exec cp {} /uploads/ ';'
  "
  docker compose -p inspectflow-trial run --rm --no-deps -T \
    -v "$BK:/backups:ro" app python -m app.cli.integrity_report \
    --manifest "/backups/$NAME/manifest.json"
)
```

`integrity_report` 任一步非 0 都代表這份備份不可用，不得往下。

**1-3. 把隔離區副本升到要上線的版本，只跑 migrate（不要 `up`）。** 把隔離區 `.env` 的 `INSPECTFLOW_IMAGE_TAG` 改成目標版本——**image tag 不含 `v`**（來源 tag `v0.7.6` 對應 image tag `0.7.6`，見 [pilot-install 第 1 節](pilot-install.md#1-取得同版設定)）：

```sh
( set -eu
  cd /絕對路徑/inspectflow-trial
  SOURCE_REF=v0.7.6 # 改成要上線版本的來源 tag 或完整 SHA
  curl -fL "https://raw.githubusercontent.com/speko-tw/inspect-flow/$SOURCE_REF/compose.yaml" -o compose.yaml
  docker compose -p inspectflow-trial pull
  docker compose -p inspectflow-trial run --rm --no-deps migrate
)
```

接著在隔離區的 Compose 目錄執行以下指令；決定檔放在隔離區專用資料夾（含人員資料，請存放在受控位置、不要提交到版本控制）：

```sh
mkdir -p cutover
docker compose -p inspectflow-trial run --rm --no-deps -T app \
  python -m app permission-preview > cutover/preview.md
docker compose -p inspectflow-trial run --rm --no-deps -T app \
  python -m app permission-preview --format decisions-template \
  > cutover/decisions.json
```

- `preview.md`：逐人「多了什麼、少了什麼」。開頭的「待確認」表有「要你決定」欄，寫出每個待決項目要回答的問題。
- `decisions.json`：待填的決定檔，只列需要逐人決定的項目，值都是 `null`（尚未決定）；已刪除帳號預填「不授予」（仍須負責人檢視）。

管理權有兩種來源，不要混在一起看：

- **已裁定的映射，自動套用**：「看全部專案進度」→ 跨專案管理權、「管理範本」→ 範本管理權。預覽的管理權欄出現「無 → 跨專案管理權」就是這個來源。
- **未自動授予**：指「可開專案」（`project.create`）。它沒有對應映射，須由負責人在決定檔逐人回答要不要另外授予管理權。委派者同理，不會自動變成人員管理權。

已刪除帳號依 DOM-R93 不得持有管理權：不套用管理權映射，決定檔也不得授予；其成員專案也不自動映射固定角色，由決定檔確認（預填 `none`）。

## 2. 負責人確認、填決定檔

決定檔格式（以底線開頭的鍵是給人看的註記，程式忽略）：

```json
{
  "kind": "permission-conversion-decisions",
  "database_revisions": ["（範本已填好，勿改）"],
  "confirmed_by": "負責人姓名",
  "users": {
    "<人員識別>": {
      "username": "demo-user",
      "management_rights": ["all_projects"],
      "project_roles": {"<專案識別>": "engineer"}
    }
  }
}
```

| 欄位 | 填法 |
|---|---|
| `confirmed_by` | 確認者姓名，必填；會寫進轉換紀錄 |
| `management_rights` | **額外**授予的管理權：`people`、`all_projects`、`templates` 的清單；確認「不另外授予」填 `[]`；`null` 代表還沒決定 |
| `project_roles` | 每個無法自動映射的成員專案：四個角色鍵之一，或 `none`（維持沒有固定角色）；`null` 代表還沒決定 |

**角色鍵與中文名對照（務必核對）：**

| 角色鍵 | 中文名 |
|---|---|
| `viewer` | 專案查閱人員 |
| `inspector` | 專案查核人員 |
| `engineer` | 專案工程師（新制） |
| `manager` | 專案經理 |

> **陷阱：** 舊制的「專案工程師」映射為新制的 **`manager`（專案經理）**；新制的 `engineer` 才叫「專案工程師」，權限範圍與舊制的專案工程師不同，以固定角色的權限矩陣為準。填 `engineer` 前請確認你要的是新制工程師，不是舊制專案工程師。

自動映射可決定的人不會出現在範本：舊專案工程師 → `manager`、現場工程師 → `inspector`、查閱 → `viewer`、多角色取最高。需要逐人確認的類別有：可開專案、委派者、無角色或未開通成員、自建／改過內容的角色、外部帳號（外部標記不再參與授權，每個專案要明確指定角色）、已刪除帳號。

**決定檔不容許多餘的答案：** 對已可自動映射的專案、已有固定角色且答案不同的專案、沒有待決管理權的人所填的條目，dry-run 與 apply 都會列為錯誤，請移除。（同一份決定檔在 apply 之後重跑時，答案與已寫入的值相同者不算錯。）

## 3. dry-run 與 apply

在隔離區副本先實跑一次（apply 前一律先 dry-run）：

```sh
docker compose -p inspectflow-trial run --rm --no-deps -T \
  -v "$PWD/cutover:/cutover:ro" app \
  python -m app permission-apply --decisions /cutover/decisions.json
```

- dry-run 不寫任何資料，印出「將寫入的內容」與計畫 `digest`。有未決定項目或決定檔問題時列出並以結束碼 1 離開。
- 計畫末尾列出「轉換後沒有啟用中專案經理的專案」；這類專案要由 Admin 或跨專案管理權補指定經理。

確認計畫無誤後，備份完成才可以 apply。三個條件缺一不可：

```sh
docker compose -p inspectflow-trial run --rm --no-deps -T \
  -v "$PWD/cutover:/cutover:ro" app \
  python -m app permission-apply --decisions /cutover/decisions.json \
  --apply --confirm-backup --expect-digest <dry-run 印出的 digest>
```

| 旗標 | 用途 |
|---|---|
| `--apply` | 實際寫入；沒有它只是 dry-run |
| `--confirm-backup` | 聲明已完成並驗證備份（本指令無法替你查證，請依第 5 節確實備份） |
| `--expect-digest` | 綁定 dry-run 看過的計畫；資料或決定檔在 dry-run 之後變動，digest 不同就拒絕 |
| `--allow-rerun` | 資料庫已有轉換紀錄時才需要；預設拒絕重跑，避免誤用 |

apply 的行為：

- dry-run 與 apply 用同一個計算，寫入內容完全等於 dry-run 的「將寫入的內容」。
- 單一交易；任何提交前的失敗整筆回滾。資料庫層會先取得寫入鎖（SQLite）或使用可序列化隔離（PostgreSQL），但**真正防止切換期間有人寫入的是先 `docker compose down`**，不要依賴資料庫鎖。
- 提交前以所有路由守衛使用的授權入口逐帳號比對：管理權與每個專案的有效權限，須與預覽的預期完全一致，不一致就回滾、不寫任何資料。提交後再用全新連線比對一次並印出「轉換後比對報告」。
- 寫入內容不會重複（只寫尚無固定角色的成員與尚未持有的管理權，已有的不覆蓋；重跑時計畫為空，不新增紀錄）。但這不代表可以隨意重跑：資料庫已有 `user.permission_migrated` 紀錄時，**預設拒絕重跑**（結束碼 1），要明確加 `--allow-rerun` 才會執行（例如重做比對）。dry-run 會提醒目前已有幾筆轉換紀錄。

**結束碼：**

| 碼 | 意義 | 資料狀態 | 要做什麼 |
|---|---|---|---|
| 0 | 完成 | 已寫入（或無需寫入），比對一致 | 繼續下一步 |
| 1 | 拒絕執行：資料庫尚未升版（migration 未完成）、未決定、決定檔過期或有多餘答案、digest 不符、已有轉換紀錄、提交前比對不一致 | **沒有任何寫入** | 依訊息修正後重跑；不需還原 |
| 2 | 設定或環境錯誤：找不到資料庫、決定檔格式有誤、缺少旗標、資料庫連線或讀寫失敗 | **沒有任何寫入**（資料庫失敗時交易已回滾） | 修正後重跑；不需還原 |
| 3 | **已提交**，但提交後比對不一致或比對時出錯 | **資料已寫入** | **須依備份還原**，不要啟動服務；通知開發端 |

**只有結束碼 3 需要還原。** 指令被中斷（連線斷、主機重開）而不確定有沒有提交時：先跑 dry-run，若顯示「資料庫已有 N 筆權限轉換紀錄」即已提交，此時以 `--allow-rerun` 重跑確認比對一致即可；比對不一致才還原；沒有該提示表示沒提交，直接重跑。

## 4. 還原

沒有「反向轉換」指令，因為新增的固定角色與管理權旗標一旦被使用者操作，反向會覆蓋新操作；回復一律靠切換前的備份，步驟見 pilot-install 第 5 節的還原與回滾區塊。

## 5. 正式機切換

隔離區演練通過、負責人確認清單後才動正式機。順序與 [pilot-install 第 5 節](pilot-install.md#5-更新與失敗還原) 一致：演練 → 確認 → 備份 → apply。**服務只在 B 步驟 `down` 之後停機，直到 F 才啟動。**

**A. 記錄目前 image digest**（服務還在跑時執行；`down` 之後容器不存在，這個指令讀不到）：

```sh
docker image inspect "$(docker compose images -q app)" \
  --format '{{json .RepoDigests}}'
```

**B. 預檢新版（服務仍在跑，不改 `.env`）：** 新版 `compose.yaml` 先存成另一個檔名，目標 tag 用 shell 環境變數覆蓋，**不要現在改 `.env`**（C 的完整性報告要用舊版 image 對舊資料）。image tag 不含 `v`：

```sh
( set -eu
  SOURCE_REF=v0.7.6 # 改成新 image 的來源 tag 或完整 SHA
  NEW_TAG=0.7.6     # 不含 v
  SOURCE="https://raw.githubusercontent.com/speko-tw/inspect-flow/$SOURCE_REF"
  curl -fL "$SOURCE/compose.yaml" -o compose.yaml.new
  curl -fL "$SOURCE/deploy/.env.example" -o .env.example
  INSPECTFLOW_IMAGE_TAG="$NEW_TAG" docker compose -f compose.yaml.new pull
  INSPECTFLOW_IMAGE_TAG="$NEW_TAG" docker compose -f compose.yaml.new \
    run --rm --no-deps app python -m app.cli.validate_deployment_config
)
```

預檢失敗時服務還在跑，什麼都沒改；修正設定後重跑 B。比對 `.env.example` 的新增設定項並合入你的 `.env`，**不得覆蓋自己的 `.env`**。

**C. 停機備份並驗證**（取自 pilot-install 第 5 節；有排程線上備份時，整段包在 `sudo flock -x online-backups/.maintenance.lock sh -c '…'` 內，見該節）。此時仍是舊 `.env`、舊 `compose.yaml`：

```sh
( set -eu
  docker compose down
  mkdir -p backups
  BACKUP="backups/inspectflow-$(date +%Y%m%d-%H%M%S).tar.gz"
  docker compose run --rm --no-deps -T app \
    python -m app.cli.integrity_report --json > "$BACKUP.report.json"
  docker compose run --rm --no-deps -T --entrypoint tar app \
    -czf - /data /uploads > "$BACKUP.part"
  gzip -t "$BACKUP.part"
  mv "$BACKUP.part" "$BACKUP"
)
```

接著在隔離區還原並與基準報告比對。**還原前必須先讓隔離區回到正式機目前的版本**（演練時它已被升到新版）：把隔離區 `.env` 的 `INSPECTFLOW_IMAGE_TAG` 改回正式機目前的 tag，並 `cp /絕對路徑/正式機/compose.yaml /絕對路徑/inspectflow-trial/compose.yaml`（正式機的 `compose.yaml` 此時仍是舊版）；否則完整性報告會因 revision 不符而必然失敗。`integrity_report` 非 0 或 `diff` 有輸出，這份備份不可用，不得往下：

```sh
( set -eu
  BACKUP=/絕對路徑/backups/inspectflow-YYYYmmdd-HHMMSS.tar.gz
  cd /絕對路徑/inspectflow-trial
  gzip -t "$BACKUP"
  docker compose -p inspectflow-trial run --rm --no-deps -T \
    --entrypoint /bin/sh app \
    -ec 'find /data /uploads -mindepth 1 -maxdepth 1 -exec rm -rf {} +'
  docker compose -p inspectflow-trial run --rm --no-deps -T \
    --entrypoint tar app -xzf - -C / < "$BACKUP"
  docker compose -p inspectflow-trial run --rm --no-deps -T app \
    python -m app.cli.integrity_report --json > "$BACKUP.restored.json"
  KEEP='{alembic: .alembic.revisions, tables, photos,
         files: .uploads.file_count, bytes: .uploads.total_bytes}'
  diff <(jq -S "$KEEP" "$BACKUP.report.json") \
       <(jq -S "$KEEP" "$BACKUP.restored.json")
)
```

**D. 換 image、只跑 migrate（不要 `up`）：** 備份驗證通過後，才把 B 存下的新 `compose.yaml` 換上，並把 `.env` 的 `INSPECTFLOW_IMAGE_TAG` 改成目標版本（不含 `v`）：

```sh
( set -eu
  mv compose.yaml.new compose.yaml
  # 此時編輯 .env：INSPECTFLOW_IMAGE_TAG=0.7.6
  docker compose pull
  docker compose run --rm --no-deps migrate
)
```

**任一步失敗：維持停機、不要 `up`。** 看 `docker compose logs migrate` 或指令輸出，修正原因後重跑 D（已成功的 `pull`、`migrate` 重跑無妨）。若 migration 本身無法修好，依 pilot-install 第 5 節還原步驟取回 C 的備份，`.env` tag 改回舊版與 A 記下的 digest，才可啟動。

**E. dry-run → apply：** 用隔離區演練時負責人確認過的決定檔，放在正式機的 `cutover/`。正式機資料若與演練時不同，digest 會不同，須重新 dry-run 並由負責人確認差異。

```sh
docker compose run --rm --no-deps -T -v "$PWD/cutover:/cutover:ro" app \
  python -m app permission-apply --decisions /cutover/decisions.json
# 確認計畫與 digest 後：
docker compose run --rm --no-deps -T -v "$PWD/cutover:/cutover:ro" app \
  python -m app permission-apply --decisions /cutover/decisions.json \
  --apply --confirm-backup --expect-digest <digest>
```

結束碼與處置見第 3 節表格。**比對報告須顯示「不一致 0 個」且結束碼為 0**，才進下一步；結束碼 3 要還原，結束碼 1、2 沒有寫入，修正後重跑（仍維持停機）。

**F. 啟動服務：**

```sh
docker compose up -d --wait --wait-timeout 120
docker compose ps -a
```

## 6. 切換後驗證

- 以各角色帳號登入，確認登入落點與導覽符合 #1071 裁定。
- 處理「沒有啟用中專案經理」的專案。
- 發版通知附 DB 資訊（head、`audit_logs` 新增筆數＝實際轉換人數）。

## 範圍外

舊制資料表與外部協作旗標欄位在本流程後仍保留；移除它們（收緊約束）是切換穩定後另行處理的 migration，不在本指令內。
