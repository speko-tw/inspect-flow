# 權限切換（舊制模組權限 → 固定角色與管理權）

v0.7.6（P3）起，授權只看「專案固定角色」與三項管理權。舊資料（舊角色、模組權限、委派）要由本流程轉成新制，轉換前**必須**經過隔離區演練與負責人確認。依據：#1071 裁定、#1083、ALG-R35。

本流程只新增資料，不刪除也不改寫任何既有資料或操作紀錄：

- 只寫「尚無固定角色的專案成員」的角色，以及「尚未持有」的管理權旗標；已有的固定角色與管理權一律保留。
- 舊制資料表（角色、模組權限、委派）原樣保留，供追查與日後收尾。
- 每位實際被轉換的人員新增一筆 `user.permission_migrated`（操作者為內建 admin）；沒有變動的人不寫。既有稽核列不改。
- 整個轉換是單一交易，任何一步失敗全部回滾。

## 步驟總覽

| 步驟 | 做什麼 | 在哪裡做 |
|---|---|---|
| 1 | 備份正式機，還原到隔離區副本 | 隔離區（見 pilot-install 第 5 節） |
| 2 | 產出預覽與決定檔範本 | 隔離區副本 |
| 3 | 負責人逐人確認，填好決定檔 | 負責人 |
| 4 | 在副本 dry-run 並實跑 apply，檢查比對報告 | 隔離區副本 |
| 5 | 正式機停機備份、apply、比對 | 正式機 |
| 6 | 驗證登入與各角色落點後恢復使用 | 正式機 |

## 1. 隔離區副本演練

先依 [pilot-install 第 5 節](pilot-install.md#5-更新與失敗還原) 做停機備份，並在隔離區（獨立 Compose 目錄與 `.env`）還原，再把隔離區升到要上線的版本（跑 migration）。**不要在正式資料上直接試。**

以下指令在隔離區的 Compose 目錄執行；決定檔放在隔離區專用資料夾（含人員資料，請存放在受控位置、不要提交到版本控制）：

```sh
mkdir -p cutover
docker compose run --rm --no-deps -T app \
  python -m app permission-preview > cutover/preview.md
docker compose run --rm --no-deps -T app \
  python -m app permission-preview --format decisions-template \
  > cutover/decisions.json
```

- `preview.md`：逐人「多了什麼、少了什麼」。開頭的「待確認」表有「要你決定」欄，寫出每個待決項目要回答的問題。
- `decisions.json`：待填的決定檔，只列需要逐人決定的項目，值都是 `null`（尚未決定）。

管理權有兩種來源，不要混在一起看：

- **已裁定的映射，自動套用**：「看全部專案進度」→ 跨專案管理權、「管理範本」→ 範本管理權。預覽的管理權欄出現「無 → 跨專案管理權」就是這個來源。
- **未自動授予**：指「可開專案」（`project.create`）。它沒有對應映射，須由負責人在決定檔逐人回答要不要另外授予管理權。委派者同理，不會自動變成人員管理權。

已刪除帳號依 DOM-R93 不得持有管理權：不套用映射，決定檔也不得授予。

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
| `project_roles` | 每個無法自動映射的成員專案：`viewer`、`inspector`、`engineer`、`manager` 之一，或 `none`（維持沒有固定角色）；`null` 代表還沒決定 |

自動映射可決定的人不會出現在範本：舊專案工程師 → 專案經理、現場工程師 → 專案查核人員、查閱 → 專案查閱人員、多角色取最高。需要逐人確認的類別有：可開專案、委派者、無角色或未開通成員、自建／改過內容的角色、外部帳號（外部標記不再參與授權，每個專案要明確指定角色）、已刪除帳號。

## 3. dry-run 與 apply

在隔離區副本先實跑一次（apply 前一律先 dry-run）：

```sh
docker compose run --rm --no-deps -T -v "$PWD/cutover:/cutover:ro" app \
  python -m app permission-apply --decisions /cutover/decisions.json
```

- dry-run 不寫任何資料，印出「將寫入的內容」與計畫 `digest`。有未決定項目或決定檔問題時列出並以結束碼 1 離開。
- 計畫末尾列出「轉換後沒有啟用中專案經理的專案」；這類專案要由 Admin 或跨專案管理權補指定經理。

確認計畫無誤後，備份完成才可以 apply。三個條件缺一不可：

```sh
docker compose run --rm --no-deps -T -v "$PWD/cutover:/cutover:ro" app \
  python -m app permission-apply --decisions /cutover/decisions.json \
  --apply --confirm-backup --expect-digest <dry-run 印出的 digest>
```

| 旗標 | 用途 |
|---|---|
| `--apply` | 實際寫入；沒有它只是 dry-run |
| `--confirm-backup` | 聲明已完成並驗證備份（本指令無法替你查證，請依第 5 節確實備份） |
| `--expect-digest` | 綁定 dry-run 看過的計畫；資料或決定檔在 dry-run 之後變動，digest 不同就拒絕 |

apply 的保證：

- dry-run 與 apply 用同一個計算，寫入內容完全等於 dry-run 的 `將寫入的內容`。
- 單一交易；SQLite 先取寫入鎖、PostgreSQL 用可序列化隔離，過程中不會被其他寫入插隊。
- 提交前以所有路由守衛使用的授權入口逐帳號比對：管理權與每個專案的有效權限，須與預覽的預期完全一致，不一致就回滾、不寫任何資料。提交後再用全新連線比對一次並印出「轉換後比對報告」。
- 冪等：重跑同一個指令時，計畫是空的，不寫入、不新增紀錄，只重做比對。

結束碼：`0` 完成；`1` 拒絕執行（未決定、決定檔過期、digest 不符、比對不一致）；`2` 設定或環境錯誤（找不到資料庫、未升版、決定檔格式有誤、缺少旗標）。

## 4. 正式機切換

隔離區演練通過、負責人確認清單後，才動正式機。這段要停機，避免切換期間有新寫入：

```sh
( set -eu
  docker compose down
  # 依 pilot-install 第 5 節：停機完整性報告 + 打包備份 + 隔離區還原驗證
)
```

備份驗證通過後，用**同一份**決定檔 apply（正式機資料若與演練時不同，digest 會不同，須重新 dry-run 並由負責人確認差異）：

```sh
docker compose run --rm --no-deps -T -v "$PWD/cutover:/cutover:ro" app \
  python -m app permission-apply --decisions /cutover/decisions.json
# 確認 digest 後：
docker compose run --rm --no-deps -T -v "$PWD/cutover:/cutover:ro" app \
  python -m app permission-apply --decisions /cutover/decisions.json \
  --apply --confirm-backup --expect-digest <digest>
```

比對報告顯示「不一致 0 個」才可啟動服務。切換後待辦：

- 以各角色帳號登入，確認登入落點與導覽符合 #1071 裁定。
- 處理「沒有啟用中專案經理」的專案。
- 發版通知附 DB 資訊（head、`audit_logs` 新增筆數＝實際轉換人數）。

## 回復

apply 之後若發現問題：依 pilot-install 第 5 節還原切換前的備份，並把 `.env` 的映像改回舊版。本流程沒有「反向轉換」指令，因為新增的固定角色與管理權旗標一旦被使用者操作，反向會覆蓋新操作。

## 範圍外

舊制資料表與外部協作旗標欄位在本流程後仍保留；移除它們（收緊約束）是切換穩定後另行處理的 migration，不在本指令內。
