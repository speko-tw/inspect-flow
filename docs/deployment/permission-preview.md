# 權限轉換唯讀預覽

本指令是 #1200／#1083 的演練工具，供負責人逐人確認固定角色切換影響。它不執行轉換，也不新增、回填或改寫操作紀錄（ALG-R35）。實際轉換見 [權限切換](permission-cutover.md)（`permission-apply`）；本指令仍是唯讀。

## 執行

先在**正式資料的副本**套用目前的 migration，並完成 `make setup`。指定環境變數時注意勿把連線資訊提交到版本控制；輸出含姓名、帳號及授權資訊，應存放在受控位置。

```sh
export INSPECTFLOW_DATABASE_URL='sqlite:////absolute/path/to/copy.db'
cd backend
uv run --locked python -m app permission-preview > preview.md
uv run --locked python -m app permission-preview --format json > preview.json
uv run --locked python -m app permission-preview \
  --format decisions-template > decisions.json
```

PostgreSQL 同樣使用 `INSPECTFLOW_DATABASE_URL`（SQLAlchemy 的 `postgresql+psycopg` URL）。可使用僅能讀取所需資料表的帳號。不需啟動 API，不需登入，也不接受套用／確認參數。請由具資料庫操作權限的維運人員執行。

SQLite 只開啟既有檔案（`mode=ro`），另開啟 `query_only` 並明確開始讀取交易；不切換 WAL 模式。WAL 資料庫在唯讀連線下仍可能建立空的 `-wal`／`-shm` 輔助檔，主檔不變；請將副本放在可寫目錄。PostgreSQL 使用 `REPEATABLE READ READ ONLY` 交易。所有查詢共用同一快照，結束一律回滾；唯讀設定失敗就停止。成功退出碼為 0，資料庫連線、schema 或路徑錯誤為 2。不支援的資料庫設定與缺少驅動分開顯示一行原因，不輸出 traceback 或連線字串。

## 閱讀結果

每人列出舊模組碼、委派、現有及預計管理權；每個成員專案列出舊角色識別及內容、目前及預計固定角色、轉換前後與新增／減少的授權動作。`held` 是持有授權，`effective` 另排除停用及已刪除帳號；停用者保留資料，以便評估日後啟用的影響。Admin 的全部專案內容例外在 Markdown 合併說明，涵蓋專案以名稱列出，不虛構經理角色。`held` 與 `effective` 相同時省略重複表格。

已裁定映射：

| 舊資料 | 預覽 |
|---|---|
| 預設專案工程師 | `manager` |
| 預設現場工程師 | `inspector` |
| 預設專案查閱人員 | `viewer`，依目前固定角色矩陣補讀取能力 |
| 多個可辨識的預設角色 | 取最高固定角色，不合併角色 |
| `all_project_progress.read` | `all_projects` |
| `template.manage` | `templates` |

既有三項管理權與固定角色保留。自建、改名或改過權限內容的同名角色不依名稱猜測；預設角色內容以 `b209b60` 的 `default_permissions.py` 及當時代碼表辨識。歷史角色早期尚未包含後來新增代碼時，也會保守列入確認。

Markdown 開頭的「待確認 X／Y 人」表列出人員、原因、專案名稱與「要你決定」（寫出要回答的問題）；JSON 的 `review_summary` 提供相同彙總，同一人有多個原因仍只計一人。未開通項會列出缺少的 `.use` 碼。已刪除帳號顯示「已刪除」，以 `deleted_account` 分類列入確認，和停用分開。

確認清單包含：原可開專案者、委派者、無角色成員、角色所需模組未完整開通者、自建／修改角色與外部及已刪除帳號。委派不會變成人員管理權；可開專案不會直接變成跨專案管理。外部帳號不推定新增固定角色或管理權；其他未決成員不補 `viewer`。同一人的已裁定映射仍可列出，但 `mapping_complete=false` 表示結果未完整，`after` 僅為已知部分；此時 `removed` **不是核准收回清單**。須交負責人逐人確認後，才可轉換：用 `--format decisions-template` 產出待填的決定檔，再依[權限切換](permission-cutover.md)流程 dry-run 與 apply。

管理權有兩種來源：已裁定的映射（「看全部專案進度」→ 跨專案管理權、「管理範本」→ 範本管理權）自動套用，所以管理權欄會出現「無 → 跨專案管理權」；「未自動授予」指的是可開專案（`project.create`），沒有對應映射，須在決定檔逐人回答。已刪除帳號不得持有管理權（DOM-R93），不套用映射。

## 比較邊界與重現

舊側規則凍結自 `b209b60` 的 `services/permissions.py`、`module_permissions.py`、`auth/access.py` 與預設角色：採實際角色代碼聯集，再套用代碼所屬模組的 `.use` 門檻。委派不提供業務編輯權，外部標記不另行擴權。舊內業照片／結果讀取包含作廢紀錄，預覽將它們展開為目前的歷史讀取動作；R3 產製草稿沿用 `project_inspection_item.edit`，另正規化為 `report.generate` 與 `report.draft.read`。舊範本套用需 `template.use` 加 `project_inspection_item.edit`，提出建議則只需後者及查核模組；預覽分為 `template.apply` 與比較用別名 `template.propose`。新側的 `template.apply` 包含套用與建議。新側使用正式的 `role_permission_codes` 逐層包含矩陣；`report.draft.read` 為比較用別名，包含在新制 `report.read_history` 中，不新增正式權限碼。

`evidence.read` 的新增表示內業照片讀取路徑；舊制現場人員原可透過查核任務看照片，不代表原本看不到照片。

比較的是授權動作集合，並非逐筆資料或逐端點可操作的保證；Task／Plan 狀態、原作答者、照片上傳者、報告狀態、專案生命週期及 revision／CAS 等業務條件仍適用。P3 的報告能力以新角色矩陣呈現；未推出的核發能力可能出現在新增欄位。舊 `.use` 碼退場不代表同模組功能全部消失，應併看專案動作與管理權。人員管理權保持現值，不由舊委派推導。

JSON 含資料庫的 Alembic revision、舊規則來源及每筆未決原因，不含執行時間或連線字串。同一份資料與同一程式重跑，兩種格式各自逐位元組一致；有其他寫入時應重新執行並重新確認，不以舊輸出當成轉換承諾。

測試透過真正 migration 與非空授權／稽核資料，對全部資料表（含 `audit_logs`、`alembic_version`）比較前後列數與內容雜湊，驗證重跑一致及資料庫確實拒絕 UPDATE。`tests/db/test_permission_preview.py` 隨既有 `make check-postgres` 入口在專用 PostgreSQL 測試資料庫執行，與 SQLite 使用同一套驗收；未設定測試 URL 時屬 SKIPPED，不能當成 PostgreSQL 通過。

授權責任邊界測試只對這兩個隔離預覽模組保留歷史碼與矩陣讀取例外，另驗證業務模組不得匯入它們，以及 CLI 不得使用 ORM 寫入／commit、任意或動態 SQL。正式權限判斷仍由既有單一入口負責。
