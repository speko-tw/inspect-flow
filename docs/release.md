# 發布流程（Release Process）

**這份文件回答**：一個版本從「功能做完」到「建好 Git tag 與 GitHub Release」要經過哪些步驟、誰負責做？
**什麼時候讀**：規劃版本、準備發版，或要寫 Release Notes 草稿時。

版號規則見 06 的 [VG-03](intents/06-versioning-and-milestone-governance.md#vg-03)、[VG-04](intents/06-versioning-and-milestone-governance.md#vg-04)：tag 用 `v0.MINOR.PATCH`，新能力升 MINOR，PATCH 只放修正。第一個正式版是 `v0.2.0`（#211）。

## 誰做什麼

| 工作 | 誰做 |
|---|---|
| 開 Release 追蹤 issue、發版前檢查 issue | agent 或負責人 |
| 發版前檢查的清單盤點、小 PR 修正 | agent |
| 角色走查（各角色從登入開始只靠點擊，逐項檢查本版 issue） | agent |
| 帶負責人實機操作（給指令、等回報、一起查資料庫） | agent |
| 實機操作並提出修正意見 | 負責人 |
| 確認檢查清單（要修哪些、哪些延後） | 負責人 |
| Release Notes 草稿 | agent |
| 建立 tag 與 GitHub Release | **負責人**（對外操作，agent 不得代做） |

## 步驟

1. **開 Release 追蹤 issue**：每個版本一個（例：#211），標題 `Release v0.X.Y`，放在該版本的 Milestone，列出發版前必須完成的 issue 清單。
2. **完成功能**：清單上的功能 issue 都關閉。
   - **角色走查**（agent 執行，每版必做）：功能都合併後、負責人試用前，agent 用各角色從登入開始只靠點擊，逐項檢查本版每個 issue。
     - 拍桌機與 360px 截圖（淺色模式）。
     - 列出通過、失敗、未能測的項目。
     - 走查找到的漏改，在負責人試用前修掉。
   - **負責人實機操作**（每版必做）：角色走查之後、發版前檢查之前，agent **先列出本版試用重點給負責人**，再逐步帶負責人實際啟動並操作系統（給指令、等回報，必要時一起查資料庫）。
     - **試用清單格式**：
       - 每一步寫成「動作 → 檢核」，用編號條列，不用表格。
       - 寫明帳號、網址與預先建好的資料。
       - 每段開頭說明要換哪個帳號、用哪種裝置。
       - 測不到的項目單獨列出並說明原因。
     - **試用環境**：試用前用 `main` 最新版重開；不得同時起兩套共用同一個工作目錄的環境（後起的腳本一啟動就會關掉先起的那套）。
     - **試用發現的修正**：每個發現開一個 issue，放在同一個 Milestone，列為該版必修；全部修完後，請負責人只重測受影響的步驟，才進入第 3 步。
     - 每版親自試用並預告重點依[負責人指示（2026-10-04，#378）](https://github.com/speko-tw/inspect-flow/issues/378#issuecomment-5978114511)，試用問題列該版必修依[負責人指示（2026-10-04，#431）](https://github.com/speko-tw/inspect-flow/issues/431)；架構基準 §5.3、§6.1–6.2、§31。
3. **發版前檢查（程式碼優化與安全性檢查）**：每個版本開一個檢查 issue（第一次是 #222），放在同一個 Milestone，功能都完成後才開始。
   1. 先盤點問題，每項標嚴重度與建議處理，列成清單貼在檢查 issue，給負責人確認。
   2. 負責人確認要修的項目，以小 PR 逐項（或同類一組）修正。
   3. 這次不修的項目，開 issue 並設 Milestone 追蹤，不可只記在留言。
   4. 完成條件：清單全部處理完、`make check` 與 CI 通過、手動驗收重跑通過；檢查 issue 關閉。
   - 報告內容、版面或雜湊有改動時，依[報告快照格式檢查](#report-snapshot-format)確認版本號。
   - PATCH 版（例：`v0.2.1`）只檢查 `上一版 tag..main` 的變更，並含相依套件漏洞掃描（後端 `uv`、前端 `npm audit`）。
4. **用 PR 更新發布版本**：建立 tag 前，開 PR 將根目錄 `VERSION` 更新為本次完整版號（例如 `0.3.0`），並同步更新 `backend/pyproject.toml`、`backend/uv.lock`、`frontend/package.json` 與 `frontend/package-lock.json`。鎖定檔必須使用 `uv`、`npm` 等套件工具更新，不得手改。PR 的 `make check` 會由 `scripts/check-version.py` 比對 `VERSION`、`backend/pyproject.toml` 的 `project.version`、`frontend/package.json` 的 `version` 三處；這項檢查不把兩個鎖定檔的根版號列入比對。檢查通過且 PR 合併後，才進行下一步。
5. **確認可以發**：
   - Release 追蹤 issue 的清單全部關閉（含檢查 issue）。
   - 取得 `main` 最新 commit，確認它的 CI 綠燈並記下來，這個 commit 就是要打 tag 的對象：
     ```bash
     git fetch origin
     git rev-parse origin/main
     ```
6. **準備 Release Notes 草稿**：agent 依下方格式撰寫，貼在 Release 追蹤 issue 的留言。
7. **建立 tag 與 Release**（負責人）：先把確認後的草稿存成 `release-notes.md`，再執行：
   ```bash
   RELEASE_SHA=0123abcd   # 換成第 5 步記下的 commit；v0.X.Y 換成版號
   if git fetch origin &&
     [ "$(git rev-parse origin/main)" = "$(git rev-parse "$RELEASE_SHA")" ]
   then
     git tag -a v0.X.Y "$RELEASE_SHA" -m "v0.X.Y" &&
       git push origin v0.X.Y &&
       gh release create v0.X.Y --verify-tag --title "v0.X.Y" \
         --notes-file release-notes.md
   else
     echo "fetch 失敗或 main 已變動，未建 tag"
   fi
   ```
   印出「fetch 失敗或 main 已變動」時不會建 tag 或 Release：fetch 失敗就排除網路或權限問題後重跑；`main` 已變動（第 5 步之後又有合併）就回到第 5 步。建 tag 之後任一行失敗也會停在該行；不要整段重跑，先用 `git rev-parse v0.X.Y^{commit}` 確認 tag 指向第 5 步的 commit，再從中斷的那行（push 或 `gh release create`）接著執行。tag 指向別的 commit 就停下，找負責人處理。
   推 tag 後 `Publish Docker image` workflow 會自動產生 `release.json` 與部署腳本壓縮檔、校驗檔，並附到這個 Release（見下方〈部署腳本與 release.json〉）；不需要手動操作。
8. **收尾**：關閉 Release 追蹤 issue，留言附 Release 連結。
   - Milestone `0.X.x` 保持開啟，之後的 PATCH（例：`v0.2.1`）照樣放在同一個 Milestone；確定這個系列不用再修 bug，或確認沒問題要進入下一個階段後才關閉。

## Release Notes 格式


| 段落 | 寫什麼 |
|---|---|
| 新增功能 | 使用者看得到的能力，一項一句；附 issue 或 PR 編號 |
| 修正 | bug fix、安全性修正（PATCH 版的主體） |
| 已知限制 | 這版還不能做的事、延後處理的檢查項目（附 issue） |
| 升級或初始化步驟 | 從上一版升級，或第一次安裝要執行的指令（例：migration、初始化指令）；沒有就寫「無」 |
| 公開介面變動 | 稽核事件契約（`release/audit-events.json`）有新增、改名、移除或條件值變動時逐項列出；沒有就寫「無」 |

沒有內容的段落寫「無」，不要刪掉，讀者才知道有檢查過。

範本：

```markdown
## 新增功能
- 帳號登入、登出（#…）

## 修正
- 無

## 已知限制
- …（#…）

## 升級或初始化步驟
1. `make migrate`
2. …

## 公開介面變動
- 無
```

### v0.8.0 升級資訊核對

v0.8.0 的 Release Notes 與部署說明必須寫清楚下列事項，內容以查驗單與報告規格及 migration 為準：

- **新增外寄郵件**：公開系統問題回報會寄到固定支援信箱，見 `release/outbound-calls.json` 的 `mail.support_report`。系統只將回覆信箱放在單一 Reply-To；dry-run 不保存回報內容。寄送成功或取消後立即刪除暫存；失敗者 24 小時內可重試，72 小時後清理；還原後暫存清空。
- **報告快照格式**：v0.8.0 將格式 1 升為格式 2。升級會重設報告資料，舊預覽紀錄不會留在新版供查閱；舊實體檔仍可能留在儲存目錄，但不再有新版報告紀錄可供開啟。新報告必須重新產生格式 2 預覽，才能核發。完整變更列在[報告快照格式規格](specs/report-delivery/spec.md#snapshot-format)及相鄰的 Release Notes。
- **資料重置前必讀**：M1、M2 會先檢查 24 張資料表；有資料且未明確設定 `INSPECTFLOW_ALLOW_DOMAIN_RESET=1` 時會中止。明確同意後，任務域 16 張表與報告域 8 張表的資料列會清空；請在升級前備份資料庫與照片目錄。被清除資料的 Storage 照片檔不由 migration 刪除，既有關聯也不再保留。
- **保留資料與編號**：帳號、公司、專案、位置與成員、專案設定、檢查表／範本、報告樣板與版本租約、稽核紀錄、郵件與認證資料會保留。報告編號高水位會在清除前依可辨認的既有編號合併或補建；自動配號避免重用已辨認的流水號，但可能跳號，不能承諾所有自訂編號都會被推斷。
- **不能降版**：不支援以 migration 降回舊版；從更早版本直接升級時，前序資料庫變更可能已經生效。重新部署舊程式不會復原已清除資料；若要退回，必須還原升級前的資料庫與照片備份。


## 部署腳本與 release.json

穩定版 Release 會附上 `release.json`、`deploy-scripts.tar.gz` 與
`deploy-scripts.tar.gz.sha256`。部署腳本壓縮檔只包含該版本
`scripts/deploy/` 下的五個發版腳本，路徑保留為
`scripts/deploy/<檔名>`。`publish-image.yml` 的 `release-metadata` job
從同一個 tag 的 checkout 呼叫 `scripts/build-deploy-bundle.py`；該腳本
產生壓縮檔，並以壓縮檔的實際 SHA-256 值產生校驗檔。job 會先執行
`sha256sum -c deploy-scripts.tar.gz.sha256`，之後等負責人建立 Release，
再把三個檔案一起上傳。這不會自動建立 Release。

部署時，`compose.yaml` 從選定版本的 Git tag 取得，例如以
`git show v0.X.Y:compose.yaml` 讀取；壓縮檔與校驗檔則從同一個版本的
GitHub Release「Assets」下載。確認檔名與 tag 相符後，在 Linux 上用
`sha256sum -c deploy-scripts.tar.gz.sha256` 驗證。不可把不同版本的
`compose.yaml`、部署腳本或校驗檔混用。較早建立且沒有這些資產的 Release
不會自動補上；不可用 `main` 或其他版本的檔案替代。

## release.json

每個穩定版 Release 都附一個機器可讀的 `release.json`，給部署端的升級腳本讀，取代人工查 digest、migration 與 compose 差異（#1032）。

**怎麼產生**：推 `v0.X.Y` tag 後，`publish-image.yml` 的 `release-metadata` job 在 image 推完之後執行：

1. 用 `scripts/generate-release-metadata.py` 比較「前一個穩定 tag」與本版，輸出 `release.json` 並依 `release/release.schema.json` 驗證。
2. 以 digest 取回實際推出的 image，確認內含的 alembic head 與 `VERSION` 和 `release.json` 一致；不一致就失敗，不附檔。
3. 等 Release 建立後用 `gh release upload` 附檔。這個 job 只附檔，不建立也不修改 Release 內文；等不到 Release（30 分鐘）就失敗，建好 Release 後重跑該 job 即可。

預發版與手動測試建置（`workflow_dispatch`）不產生。

**本機試算**（不需發版；要 Docker CLI 與 `git fetch --tags`）：

```bash
cd backend
uv run --locked python ../scripts/generate-release-metadata.py
```

省略 `--previous-tag` 時取版號小於本版 `VERSION` 的最大穩定 tag，與發版流程一致。覆寫只認本版 `VERSION` 的項目，所以拿更早的 tag 對 `HEAD` 試算時，中間版本的回填表會因缺少覆寫而失敗，這是預期行為，不是設定錯誤。

`--current-ref` 可指定本版 ref（預設 `HEAD`）；沒有 `--image-digest` 時 `image.digest` 為 `null`。後端測試（`make check`）會用同樣的預設前一版對 `HEAD` 試算一次，驗證結構與腳本可執行。

| 欄位 | 內容 | 來源 |
|---|---|---|
| `schema_version` | `release.json` 格式版本，目前 `1`；欄位有不相容變動時才遞增 | 腳本 |
| `version`、`commit` | 本版版號與完整 commit SHA | `VERSION`、tag |
| `previous` | 比較對象：前一版 `tag`、`version`、`commit` | 版號小於本版的最大穩定 tag |
| `image` | `name`、`tag`、`digest`（`sha256:…`） | push 後 workflow 取得 |
| `alembic` | `head`、`previous_head`、`has_migration`、`new_revisions` | 兩版的 migration 腳本 |
| `tables.new` | 本版新增的資料表與升級後預期筆數：固定整數 `expected_rows`（預設 0）、「等於升級前某表筆數」的 `expected_rows_from`，或「無機器可核對值」的 `expected_rows_check: "manual"`，三擇一 | 兩版 SQLAlchemy metadata 比較；筆數見下方覆寫與判讀 |
| `tables.removed` | 本版移除的資料表 | 同上 |
| `tables.may_change_rows` | migration 可能改動既有列或寫入資料的表與原因 | 新增 migration 的宣告與覆寫檔合併 |
| `compose` | 與前一版 `compose.yaml` 的差異（`services_added`、`services_removed`、`services_changed`），以及本版各 service 的快照 | `docker compose config` 正規化後比較 |
| `audit_events` | 公開稽核事件契約 | 本版 ref 內的 `release/audit-events.json` |
| `audit_events_source` | `ref`：契約取自本版；`absent`：該版沒有契約檔（#1032 之前的版本），`audit_events` 為空陣列 | 腳本 |

- `compose` 比較的欄位：`image`、`read_only`、`tmpfs`、`cap_drop`、`security_opt`、掛載（`mounts`）、環境變數**名稱**；不含任何值，bind mount 也不含來源路徑。
- **migration 資料異動宣告**：migration 若含資料操作，必須在模組層宣告 `MAY_CHANGE_ROWS`，格式為 `[{"table": "表名", "reason": "原因"}]`；結構操作被偵測到但不改資料時，明寫 `MAY_CHANGE_ROWS = []`。純新增空表與純新增可空欄位不需列為受影響表。從 `a64b82e1f309` 及其後代 revisions 起，發版腳本會檢查比較範圍內新增的 revisions 是否包含 `op.execute`、`bulk_insert`、SQL `UPDATE`／`INSERT`／`DELETE` 或 SQLAlchemy `update()`／`insert()`／`delete()`（含直接匯入）；若有而未宣告就失敗。更早的歷史 migration 不追溯要求；舊 ref 尚未包含基準 revision 時略過此規則。每個 revision 的宣告不執行 migration 程式碼，而由 AST 讀取常數。
- 同一張表的 migration 原因會排序後合併；`release/overrides.json` 中同名表的項目會覆寫宣告原因，其他表則補充。覆寫指到目前不存在的表時腳本會失敗，避免過期設定殘留。
- **覆寫筆數**：migration 會寫入種子資料、回填，或會改動既有表的筆數時，在 `release/overrides.json` 以版號為鍵補充；沒有寫就是預設值。

  ```json
  {
    "0.8.0": {
      "new_table_rows": {
        "some_new_table": { "expected_rows": 3, "reason": "migration 寫入預設值" }
      },
      "may_change_rows": [
        { "table": "some_old_table", "reason": "migration 回填欄位並刪除重複列" }
      ]
    }
  }
  ```

- **筆數取決於部署端資料時**：預期筆數若等於升級前某表的列數（例如依既有公司逐列回填），不得硬填數字；改在 `new_table_rows` 的項目用 `expected_rows_from` 寫來源表名，並附非空 `reason`。`expected_rows`、`expected_rows_from`、`expected_rows_check` 三擇一：兩種並存、`reason` 為空、或來源表不是前一版就存在的表，腳本與 schema 都會失敗。新表若同時被 migration 寫入（出現在 `tables.may_change_rows`），三種形式必須明寫其一，不得沿用預設 0；明寫 `"expected_rows": 0` 是有意識的宣告。

  ```json
  {
    "0.8.0": {
      "new_table_rows": {
        "some_new_table": {
          "expected_rows_from": "some_old_table",
          "reason": "migration 依升級前 some_old_table 逐列回填（含已刪除）"
        }
      }
    }
  }
  ```

  `release.json` 的 `tables.new` 項目會是 `{"name": "some_new_table", "expected_rows_from": "some_old_table", "reason": "…"}`，沒有 `expected_rows`。
- **條件或聚合型回填沒有機器可核對形式**：例如只回填符合條件的列、或依欄位去重後才建列，筆數無法用單一來源表的 `COUNT(*)` 表達，也**不可**用 `expected_rows_from` 近似。此時寫 `"expected_rows_check": "manual"` 並附非空 `reason`，在 `reason` 與該版 Release Notes 寫明升級前要執行的查詢與推算方式。`release.json` 不放 SQL，部署端以 Release Notes 為準人工核對。
- **部署端怎麼判讀 `tables.new`**：每個項目只會有 `expected_rows`、`expected_rows_from`、`expected_rows_check` 其中之一。
  - `expected_rows`：升級後該表筆數必須等於這個整數。
  - `expected_rows_from`：必須在**升級前**對來源表執行 `SELECT COUNT(*) FROM <來源表>`（不加任何篩選，已刪除的列也算），升級後新表筆數必須等於這個數字。升級後來源表可能已被改動，所以升級前先記下，不可事後再查。
  - `expected_rows_check: "manual"`：沒有可自動比對的值，依 `reason` 與 Release Notes 載明的查詢與推算方式核對。
  - 遇到不認得的形狀（沒有上述三個欄位之一，或出現新欄位）必須失敗，不可略過該表；`expected_rows` 不再保證存在。
- `tables`、`alembic`、`compose` 只比較「前一版 tag 與本版」；跨多版升級時，部署端要依序讀每個中間版本的 `release.json`。
- **跨多版升級與 `expected_rows_from`**：只有來源表在升級**起點版本**就存在、且中間各版都不改它的筆數時，才能一次升級後用起點的 `COUNT(*)` 核對；否則（來源表在中間版本才出現，或中間版本會改動它的筆數）必須逐版升級，每一版各自在升級前記錄一次。Release Notes 寫出升級前要記錄筆數的步驟與查詢。

### Alembic migration 撰寫說明

在 migration 的模組層設定 `MAY_CHANGE_ROWS`，列出會改動既有列或新增資料的表；新表若會被 migration 寫入也要列出。原因要說明資料如何改變，例如回填欄位、補入預設權限或把既有引用連到新資料。結構操作本身不改資料時可以設空陣列。宣告必須是靜態 literal，發版工具不會匯入或執行 migration。

## 稽核事件契約是公開介面

`release/audit-events.json` 列出外部（部署端、報表、監控）可以依賴的稽核事件：事件代碼、欄位，以及具特定意義的欄位值。例如專案成員的固定角色變更會寫 `project_member.roles_changed`，專案經理轉移會寫 `project.manager_transferred`。

- 契約是**公開介面**：新增、改名、移除事件或欄位，或改變條件值，都要寫進該版 Release Notes 的「公開介面變動」。
- 單一權威檔就是 `release/audit-events.json`；後端測試 `tests/contract/test_release_audit_contract.py` 確認其中每個事件已登錄、欄位存在、字串確實出現在後端程式。改了契約或程式使測試失敗時，兩邊要一起改。
- 契約內容會原樣寫進每個 `release.json` 的 `audit_events`。契約與 `release/overrides.json` 一律從 `--current-ref` 指定的 ref 讀取，不讀目前的 checkout；該 ref 沒有這些檔（例如 v0.7.0 以前）時，`audit_events` 為空、`audit_events_source` 為 `absent`，覆寫視為空。

## 不做

- 自動建立 tag 與 Release、自動撰寫 Release Notes：維持手動（負責人操作）。除了附 `release.json`，發布流程沒有其他自動化；需要時再開 issue。


<a id="report-snapshot-format"></a>
## 報告快照格式檢查（#1270）

報告內容或雜湊算法改變卻沒有提升格式版本時，舊預覽會被誤判：不是說成有人改過資料，就是核發出舊格式的正式檔。每次發版前比較上一個正式版：

```bash
PREVIOUS=v0.7.7   # 換成上一個正式版 tag
git diff "$PREVIOUS" -- \
  backend/app/services/report_snapshot_format.py \
  backend/tests/fixtures/report_snapshot_format.json
git diff --stat "$PREVIOUS" -- backend/app/services/ \
  | grep -E 'report_(docx|layout|renderer|view_model|selection)'
```

| 情況 | 怎麼做 |
|---|---|
| 紀錄檔有差異，版本號也已加 1 | 通過 |
| 紀錄檔有差異，版本號沒變 | 提升 `SNAPSHOT_FORMAT_VERSION`，補版本紀錄並更新紀錄檔 |
| 紀錄檔沒差異，但同一份內容印出來的樣子變了 | 一樣要提升；測試看不到版面改動，這一項人工判斷 |
| 都沒變 | 不用做 |

- 同一次發版的多項改動只加 1 次；例如 v0.8.0 的所有報告改動共用一次升版。
- 版本有提升時，Release Notes 的「升級或初始化步驟」寫明：「升級前產生、尚未核發的報告預覽，要重新產生才能核發；這不代表有人改過資料。」
- v0.7.7 是第一個有版本的格式（版本 1）；v0.8.0 升為版本 2，v0.7.7 以前產生的預覽都要重新產生，這次的 Release Notes 要寫上面那句。

## 新增對外呼叫檢查（PDP-R36）

每次發版前檢查新增外部副作用，在 Release Notes 明寫有／無新增外呼。
`release/outbound-calls.json` 為完整用途目錄；新增用途必須加入目錄。
產生器比較前一版與本版的目錄，輸出 `outbound_calls.new`，無新增時
`outbound_calls.declaration=none`。不得寫入實際 SMTP 主機、收件者或憑證。

- v0.8.0 本次新增：公開系統問題回報 `mail.support_report`（固定寄支援信箱，細節見上方「v0.8.0 升級資訊核對」）。
- 以下是 0.7.x 已新增的郵件外呼與新表筆數說明，v0.8.0 不再新增，留作部署時對照。
- SMTP 測試信 `mail.test`，預設 off。
- 新表 `mail_deliveries` 升級後預期 **0 筆**，既有表筆數不變。
- 新環境欄位見 `.env.example` 的郵件區；發版產物
  `compose.services.app.environment_names` 必須含所有郵件設定名稱。
- 示範／演練先用 `MAIL_ENVIRONMENT=demo/rehearsal` 強制 dry-run，
  還原後先取消舊待寄再更換世代，確認無 SMTP 連線才進行演練。
- 正式測試信必須與還原演練分開，只使用部署人員授權的測試收件信箱。
- 帳號郵件（#1210）新增四種操作信：`mail.reset_password`、
  `mail.change_password`、`mail.verify_email`、`mail.change_email`；另有
  `mail.email_change_notice`、`mail.email_changed_notice`、
  `mail.email_change_done_notice`、`mail.password_changed_notice` 四種通知。
  操作信依入口受帳號、可信來源 IP 及收件信箱每日總量限制；安全通知本身
  不受每日收件上限限制且不占名額。off 不排程，dry-run 不寄信、不簽 token。
  正式寄送前簽發一次性 token、只存雜湊；重寄受理時撤銷同用途舊 token。
  帳號邀請（#1212）新增操作信用途 `mail.invitation`，同樣受每日收件上限限制；
  重寄受理即撤銷舊連結，邀請 token 為 7 天、單次使用，寄前重驗邀請狀態。
  新表 `user_invitations` 升級後預期 **0 筆**。
- 上述七張郵件／邀請新表的筆數覆寫歸 `0.7.6`；`v0.7.5` 已包含
  `company_identifier_reservations`，其歷史覆寫維持 `0.7.5`。
- 新表 `mail_tokens`、`mail_rate_slots` 升級後預期均為 **0 筆**，
  既有帳號的 email 驗證欄位留空，不將舊地址視為已驗證。
- 逾期彙整信（#1213）新增用途 `mail.overdue_digest`，同樣預設 off、演練強制 dry-run。
  新表 `mail_notification_settings` 升級後預期 **1 筆**（全站開關單例，預設開啟）、
  `user_mail_preferences` 與 `mail_generation_fences` 預期 **0 筆**，既有表筆數不變。
  新環境欄位 `INSPECTFLOW_MAIL_OVERDUE_TIME`、`INSPECTFLOW_MAIL_OVERDUE_WEEKDAYS`。
  發版後第一個寄送世代第一次排信的那一天不寄逾期信（柵欄），部署公告須寫明。
