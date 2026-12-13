# 範本系統（template-system）

**代碼**：`TPL`　**Phase**：P3、P6　**狀態**：已凍結<br>
**前置規格**：`database-foundation`（UUID 與稽核欄位）、`domain-model`（`User`、`Project`、`ProjectMember` 與專案權限）、`authentication`（登入者與權限檢查）、`api-conventions`（API 共用契約）<br>
**引用意圖**：[PR-19](../../intents/02-principles.md#pr-19)、[PR-18](../../intents/02-principles.md#pr-18)、[PR-16](../../intents/02-principles.md#pr-16)、[PR-08](../../intents/02-principles.md#pr-08)、[PR-01](../../intents/02-principles.md#pr-01)、[PR-04](../../intents/02-principles.md#pr-04)、[PR-09](../../intents/02-principles.md#pr-09)、[PR-10](../../intents/02-principles.md#pr-10)、[KD-03](../../intents/03-decisions-and-stack.md#kd-03)、[KD-36](../../intents/03-decisions-and-stack.md#kd-36)、[KD-37](../../intents/03-decisions-and-stack.md#kd-37)、[KD-47](../../intents/03-decisions-and-stack.md#kd-47)～[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-40](../../intents/03-decisions-and-stack.md#kd-40)、[KD-38](../../intents/03-decisions-and-stack.md#kd-38)、[KD-54](../../intents/03-decisions-and-stack.md#kd-54)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-53](../../intents/03-decisions-and-stack.md#kd-53)、[KD-69](../../intents/03-decisions-and-stack.md#kd-69)<br>
**凍結狀態**：本規格的需求、資料模型、介面及驗收條件已凍結；0.6.x 建議流程依負責人裁定寫入[專節](#template-suggestions)，不代表產品已實作。以下設計決定是本規格設計，不代表負責人另行裁定。

## 目的

提供獨立於專案、可由有權限人員重複套用的查核範本庫，使範本管理員能維護共用結構，專案人員仍能依專案需求建立自己的查核項目（依據：架構基準 §2.4、§12.3–12.7；[KD-47](../../intents/03-decisions-and-stack.md#kd-47)）。

## 範圍

**包含**：

- 範本庫及 `Inspection Template` 的新增、讀取、修改與刪除。
- 兩層分類「工程類別 → 系統」，及其下的查核項目與查核項次結構。
- 文字標準、數值標準、實測欄位定義及照片需求的範本定義。
- 單一查核項目及以 `system_id` 為範圍的整個系統範本讀取、儲存與套用。
- 固定全系統角色代碼及其使用者指派，以及本功能中的權限；此角色與 `domain-model` 既有專案 `Role` 分開。
- 0.6.x 專案查核項目建議加入範本庫、人工審核、退回改版重送、撤回、歷程與稽核（#314）。

**不包含**：

- 專案副本在 0.3.x 以外的完整資料模型與欄位，以及修改副本後是否作廢任務、重新查核或更正既有任務的流程：由 P4 `inspection-planning` 定義。0.3.x 最小專案副本資料表仍由本規格定義，以支援套用及記錄來源名稱與套用時間。
- `Inspection Plan`、`Inspection Task`、任務快照與任務狀態：移至 `inspection-planning`（P4）。
- 檢查層級（由專案的本公司角色決定、任務建立時固定）與檢查人員身分快照、代登欄位：不屬本規格範圍；依 [KD-51](../../intents/03-decisions-and-stack.md#kd-51)，欄位由 [#559](https://github.com/speko-tw/inspect-flow/issues/559) 處理。
- 現場選擇符合／不符合／不適用、填寫實測值、嚴重度、註解與原因，以及自動判定、缺失流程：屬 0.7.x 現場規格；本規格只定義範本的實測欄位結構，不定義現場填值或結果行為（依 [KD-37](../../intents/03-decisions-and-stack.md#kd-37)、[KD-52](../../intents/03-decisions-and-stack.md#kd-52)、[KD-54](../../intents/03-decisions-and-stack.md#kd-54)）。
- Evidence 上傳與照片檔案儲存：移至 `field-evidence`（P6）；本規格只定義範本中的照片需求。
- 報告版面與 `Report Template`：移至 `report-delivery`（P8）。查核範本不等於報告範本，報告範本的版本規則不受本規格影響。
- 額外通知平台、信件、推播或未讀通知：#314 裁定不另做；只由待審與個人建議清單顯示結果。
- interval 欄位及依間距自動切分任務：MVP 不需要；未來若提出選用功能，再依 [KD-36](../../intents/03-decisions-and-stack.md#kd-36) 裁定其歸屬與快照規則。

## 使用情境

- 範本管理員在範本庫建立工程類別與系統，並維護單一查核項目或整個系統的範本內容。
- 範本管理員可查看所有專案，並將任一專案的查核項目存成查核範本。
- 有權限編輯目標專案查核項目的人，選擇套用單一查核項目或整個系統；系統複製結構到該專案並記錄來源範本名稱與套用時間。
- 內業依專案需要從範本套用，或不使用範本而從零建立查核項目。

## 需求

用「必須／應／得」，每條附依據；來源只是建議的，不得寫成「必須」。本表列出本規格負責的行為；範本實體與（過渡期的）全系統角色／指派模型由本規格定義，範本庫管理改用範本模組權限（TPL-R09），模組權限與委派的資料模型歸 `domain-model`（DOM-R59～DOM-R63），其他共用領域實體欄位定義歸 `domain-model`。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| TPL-R01 | 系統**必須**提供獨立於專案的查核範本庫；專案**得**套用範本，也**得**從零建立自己的查核項目。 | 必須／得 | [KD-47](../../intents/03-decisions-and-stack.md#kd-47) |
| TPL-R02 | `Inspection Template` 修改時**必須**直接覆蓋，只保留最新內容；不得建立或使用 `Template Version`。 | 必須／不得 | [KD-03](../../intents/03-decisions-and-stack.md#kd-03)、[PR-04](../../intents/02-principles.md#pr-04) |
| TPL-R03 | 範本管理**必須**支援兩層分類「工程類別 → 系統」，其下為查核項目；工程類別、系統及同一系統下查核項目的名稱欄位（項目為 `Template Item.title`），去除前後空白並忽略大小寫後，在各自父層內**必須**唯一。衝突回 HTTP 409、`template.name_conflict`。不同父層可有同名項目；目前使用名稱，不設代號。 | 必須 | [KD-48](../../intents/03-decisions-and-stack.md#kd-48)；欄位、正規化、唯一性與錯誤碼為本規格設計（見[設計決定](#design-decisions)）。 |
| TPL-R04 | 查核範本**必須**只保存結構資料：分類、查核項目、查核項次、檢查標準、實測欄位定義與照片需求；**不得**保存現場結果、實測值或照片。API 的 `templates` 資源與一筆 `Template Item` 一對一，代表一個查核項目，建立時帶所屬 `system_id`；整個系統是以 `system_id` 為範圍的一組操作，不是獨立範本實體。 | 必須 | [KD-47](../../intents/03-decisions-and-stack.md#kd-47)、[KD-48](../../intents/03-decisions-and-stack.md#kd-48)；資源單位為本規格設計。 |
| TPL-R05 | `Template Item` **必須**有 `sequence`、`title`、`instruction`；其下**得**有多個查核項次，每個查核項次由內業預先設定。MVP 不要求 interval，也不依 interval 自動產生查核點。 | 必須／得 | 架構基準 §12.5；[KD-36](../../intents/03-decisions-and-stack.md#kd-36)、[KD-37](../../intents/03-decisions-and-stack.md#kd-37) |
| TPL-R06 | 每個查核項次**得**選擇文字標準或數值標準。文字標準按計畫書原文記錄，不解析條件；數值標準包含標準值、條件（`≤`、`≥`、`＝` 或範圍）、單位與容許誤差。範本只定義標準與實測欄位，不記錄實測值或自動判定結果。 | 得 | [KD-37](../../intents/03-decisions-and-stack.md#kd-37)、[KD-52](../../intents/03-decisions-and-stack.md#kd-52) |
| TPL-R11 | 每個查核項次**得**設定多個實測欄位；每欄由內業設定為文字或數字。數字欄位**必須**有單位。每個數值標準**必須**綁定該項次的一個數字實測欄位；有數值標準時**必須**有綁定欄位，一個數字欄位最多綁定一個數值標準。僅被綁定欄位的單位**必須**與該數值標準相同，並由系統自動帶入、不得另設；其他數字欄位由內業自設單位。範本只定義欄位，不保存現場填值；單位換算由現場自行處理。 | 得／必須／不得 | [KD-37](../../intents/03-decisions-and-stack.md#kd-37)、[KD-52](../../intents/03-decisions-and-stack.md#kd-52)、[KD-54](../../intents/03-decisions-and-stack.md#kd-54)（已由 [#332](https://github.com/speko-tw/inspect-flow/issues/332)／[PR #333](https://github.com/speko-tw/inspect-flow/pull/333) 記錄；原始依據為負責人[#76 留言](https://github.com/speko-tw/inspect-flow/issues/76#issuecomment-5965931420)）；綁定方式與限制為本規格設計（見 TPL-Q8） |
| TPL-R07 | MVP 的 `Evidence Requirement` **必須**支援照片需求，Evidence 類型固定為照片。每個查核項次**必須**恰好有一筆必填照片需求（多送一筆回 422），張數以該筆的 `min_count` 表達，`min_count` 至少為 1 且不設最大數量；照片需求**不得**在程式中針對特定項目寫死。範本結構不設總覽照片欄位；`overview`、`is_overview` 等總覽標記不屬範本欄位，因此不能用總覽照滿足項次的最低照片需求。現場照片覆蓋行為（每個查核項次至少一張非總覽照片、一張照片可覆蓋多個項次、總覽照片由現場選拍且不計入最低數量、照片數無上限）由 P6 `field-evidence` 驗收，追蹤於 [#105](https://github.com/speko-tw/inspect-flow/issues/105)。 | 必須／得／不得 | [PR-09](../../intents/02-principles.md#pr-09)、[KD-38](../../intents/03-decisions-and-stack.md#kd-38)、[KD-48](../../intents/03-decisions-and-stack.md#kd-48)、[KD-50](../../intents/03-decisions-and-stack.md#kd-50)、[KD-53](../../intents/03-decisions-and-stack.md#kd-53) |
| TPL-R08 | 套用範本時**必須**複製所選單一查核項目，或 `system_id` 範圍內全部查核項目的結構，建立專案自己的查核項目副本；每筆副本沿用範本項目結構，並帶 `project_id`、來源範本名稱與套用時間。另**必須**保存套用當下的工程類別與系統名稱，作為來源路徑快照；日後類別或系統改名、刪除均不得改寫此快照。單項套用的來源名稱為項目 `title`；系統套用的來源名稱為系統名稱，同次套用的各副本記錄相同來源名稱、來源路徑及時間。既有資料若無來源路徑，欄位保持空值且不得依可能重複的來源名稱推測。項次、標準、實測欄位及照片需求各自存於對應的專案端子表，並以 `project_inspection_item_id` 外鍵連至副本，不以 JSON 欄位保存。此後修改或刪除來源範本**不得**改動已套用的專案內容。本條的來源必填只適用套用而來的項目；依 IP-R34 直接建立的項目，`source_template_name`、`applied_at`、`source_category_name`、`source_system_name` 均為空值。P4 `inspection-planning` 得擴充副本欄位，並定義修改後的作廢／重查／更正流程。 | 必須／不得 | [KD-03](../../intents/03-decisions-and-stack.md#kd-03)、[KD-47](../../intents/03-decisions-and-stack.md#kd-47)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)；來源路徑快照與既有資料處理為 #667 的維護者決定。 |
| TPL-R09 | **範本庫管理權限**。**正式行為**（依 [KD-69](../../intents/03-decisions-and-stack.md#kd-69)，`authentication` 任務 Q 合併、過渡期結束後生效）：範本庫的新增、修改、刪除（工程類別、系統、查核範本）、將專案查核項目存成範本，以及為此跨專案瀏覽查核項目，**必須**具範本模組的模組權限 `template.manage`；Admin 放行。模組委派（DOM-R61）只代表可以替別人開通範本模組的權限，**不附帶**維護範本庫的能力，誰能改範本庫只看 `template.manage`。讀取範本庫（瀏覽、供專案套用）**必須**具範本模組「可使用」`template.use`；套用到專案另須專案角色含 `project_inspection_item.edit` 與查核模組「可使用」（AUT-R19）。跨專案瀏覽只用於存成範本，**不得**因此取得任何專案內的查核動作權限；一般專案成員（包括專案管理者）不得管理範本庫或跨專案查看查核項目。授予與收回依 DOM-R62，寫稽核紀錄（`audit-log` 的模組權限事件）。**過渡期**（程式改造完成前，AUT-R50）維持：系統有固定的全系統角色代碼 `template_admin`（範本管理員），以程式內 enum／常數表示；`SystemRoleAssignment` 指派表記錄 `user_id` 與角色代碼；Admin 指派或收回角色**必須**寫稽核紀錄，事件代碼與欄位依 [audit-log 的 `template-system` 事件目錄](../audit-log/spec.md#template-system-事件)；Admin 與範本管理員均可新增、修改、刪除分類、系統與查核範本，並將可跨專案查看的查核項目存成範本，範本管理員可查看所有專案，Admin 依既有權限亦可；此角色與 `Role`、`ProjectMember`、`is_admin` 並存且互相獨立；套用範本由具目標專案查核項目編輯權限 `project_inspection_item.edit` 者執行，不要求範本管理員身分。改造時以 migration 自動回填：`template_admin` 逐人轉為範本權限：內部人員取得 `template.manage` 與 `template.use`；外部協作人員依 [#538 規則 25.3](https://github.com/speko-tw/inspect-flow/issues/538) 與已合併 [PR #612](https://github.com/speko-tw/inspect-flow/pull/612) 只保留 `template.use`，不取得 `template.manage`；可套用範本者補 `template.use`，並以自動化測試驗證內部新舊有效權限一致，不得失去權限（`domain-model` DOM-Q13）。本規格其餘各處的「範本管理員」，過渡期指具 `template_admin` 者，正式行為指具 `template.manage` 者。 | 必須／得 | [KD-24](../../intents/03-decisions-and-stack.md#kd-24)、[KD-27](../../intents/03-decisions-and-stack.md#kd-27)、[KD-29](../../intents/03-decisions-and-stack.md#kd-29)、[KD-49](../../intents/03-decisions-and-stack.md#kd-49)、[KD-69](../../intents/03-decisions-and-stack.md#kd-69)；Admin 放行為負責人指示（[#387](https://github.com/speko-tw/inspect-flow/issues/387)）；範本模組權限、「可使用」與「管理範本庫」的分工、委派、過渡期行為：負責人裁定（[#538](https://github.com/speko-tw/inspect-flow/issues/538)，2026-10-09）。 |
| TPL-R10 | 所有本規格 API **必須**遵守 `api-conventions`，使用 `/api/v1` 路徑、UUID 資源識別、JSON 請求／回應與共用錯誤格式（含可選的欄位層級錯誤 `error.fields`，見 TPL-R24），並由後端依 TPL-R09 執行授權。分類與系統均提供新增、改名及刪除；分類下仍有系統或系統下仍有範本時均**必須**拒絕刪除並回 HTTP 409，錯誤碼分別為 `template.category_not_empty`、`template.system_not_empty`。 | 必須 | [API-R01](../api-conventions/spec.md#需求)、[API-R02](../api-conventions/spec.md#需求)、[API-R03](../api-conventions/spec.md#需求)、[API-R05](../api-conventions/spec.md#需求)、[API-R06](../api-conventions/spec.md#需求)；路徑、錯誤碼與刪除行為為本規格設計。 |
| TPL-R12 | 範本管理 UI **必須**納入 MVP，提供管理範本分類、系統與範本內容的能力。 | 必須 | 本規格範圍設計；依據架構基準 §12.3–12.7 及 [KD-47](../../intents/03-decisions-and-stack.md#kd-47)。 |
| TPL-R13 | 數值標準的 `range` 條件**必須**擇一使用 `range_form`：`interval` 使用 `lower_bound`、`upper_bound`，且下限不得大於上限；`tolerance` 使用 `value`、`tolerance`，且容許誤差不得小於零。舊版請求省略 `range_form` 時預設為 `tolerance`，此時容許誤差為 `null`、空字串或省略時補 `0`；明填 `range_form: null` 不視為省略，明填 `range_form: tolerance` 時容許誤差仍必填。兩種形式不得混填。非 `range` 條件維持 `value` 與原有可選 `tolerance`，不得填形式或上下限；所有數字均須為有限值。兩種形式均沿用 TPL-R11 的欄位綁定與單位自動帶入。 | 必須／不得 | [KD-52](../../intents/03-decisions-and-stack.md#kd-52)；欄位、驗證與舊請求預設為本規格設計。 |
| TPL-R14 | 套用範本前，系統**必須**將待套用項目的 `title` 與同一專案既有項目名稱比較，去除前後空白並忽略大小寫；有任何同名時整次拒絕，不寫入單項或整個系統的任何新項目，回 HTTP 409 `project_inspection_item.duplicate_name`，`error.details` 以既有字串陣列列出衝突的範本項目名稱；API-R14 新增的物件形狀不改本端點。 | 必須 | [KD-47](../../intents/03-decisions-and-stack.md#kd-47)；比對與錯誤契約為本規格設計。 |

## 資料

`ProjectInspectionItem` 也得依 IP-R34 不經範本建立；`source_template_name` 與 `applied_at` 為可空值，直接建立時四個來源欄位均為 null，套用既有項目的來源記錄不變。存為範本（TPL-R26）及初次提議（TPL-R29）從項目本身讀取名稱與完整結構，不得因來源為空值而拒絕、補造來源或變更既有權限。

兩層分類、`Template Item`（每筆帶 `system_id`，與 API `templates` 資源一對一）、查核項次、檢查標準、實測欄位定義、`Evidence Requirement`、最小專案副本表 `ProjectInspectionItem` 與 `SystemRoleAssignment` 由本規格定義；其他共用實體欄位由 `domain-model` 定義。不新增角色定義資料表或 `Template Version`。系統是分類節點；以 `system_id` 操作該系統下全部項目時，這只是操作範圍，不是另一種範本實體。`ProjectInspectionItem` 複製範本項目的結構，另含 `project_id`、來源範本名稱、套用時間及套用當下的工程類別／系統名稱；來源路徑是不可回查來源時仍保留的快照。既有資料沒有來源路徑時保留空值，不依來源名稱推測。項次、標準、實測欄位及照片需求各自存於對應的專案端子表，並以 `project_inspection_item_id` 外鍵連至副本，不以 JSON 欄位保存。P4 `inspection-planning` 得在此基礎擴充欄位，並定義後續作廢／重查／更正流程。

`Evidence Requirement` 依架構基準 §12.6 含 `type`、`required`、`min_count`、`max_count`；照片的實際規則由 KD-50 覆蓋：每項次最少一張、沒有張數上限，故照片不設有效的 `max_count` 上限。MVP 的 Evidence 類型只有照片，沒有 `TEXT` 類型；若未來需要文字或其他 Evidence 類型，另開規格處理（[KD-53](../../intents/03-decisions-and-stack.md#kd-53)）。

## 介面

所有路徑依 [api-conventions](../api-conventions/spec.md)；以下資源路徑是規格提案，具體欄位與回應格式沿用共用契約。授權失敗沿用 API 共用錯誤格式。

| 方法 | 路徑 | 用途 | 權限 |
|---|---|---|---|
| GET | `/api/v1/template-categories` | 列出工程類別；每筆含 `system_count`（該類別下的系統總數，不分頁、不受載入狀態影響），建立與改名的回應同樣帶此欄位 | Admin、範本管理員或具任一專案查核項目編輯權限者 |
| POST | `/api/v1/template-categories` | 建立工程類別 | Admin 或範本管理員 |
| PATCH | `/api/v1/template-categories/{category_id}` | 改名工程類別 | Admin 或範本管理員 |
| DELETE | `/api/v1/template-categories/{category_id}` | 刪除工程類別；其下仍有系統時回 409 `template.category_not_empty` | Admin 或範本管理員 |
| GET | `/api/v1/template-categories/{category_id}/systems` | 列出類別下系統；每筆含 `item_count`（該系統下的查核項目總數），建立與改名的回應同樣帶此欄位 | Admin、範本管理員或具任一專案查核項目編輯權限者 |
| POST | `/api/v1/template-categories/{category_id}/systems` | 建立系統 | Admin 或範本管理員 |
| PATCH | `/api/v1/template-systems/{system_id}` | 改名系統 | Admin 或範本管理員 |
| DELETE | `/api/v1/template-systems/{system_id}` | 刪除系統；其下仍有查核項目時回 409 `template.system_not_empty` | Admin 或範本管理員 |
| GET | `/api/v1/template-systems/{system_id}/templates` | 依 cursor 分頁讀取系統下的範本，每筆含完整項次、標準、實測欄位及照片需求 | Admin、範本管理員或具任一專案查核項目編輯權限者 |
| PUT | `/api/v1/template-systems/{system_id}/templates` | 在單一交易中覆蓋系統下的範本集合；保留 body 中有既有 `id` 的項目，刪除未列出的項目並建立沒有 `id` 的項目 | Admin 或範本管理員 |
| GET | `/api/v1/templates` | 查詢範本與查核項目 | Admin、範本管理員或具任一專案查核項目編輯權限者 |
| POST | `/api/v1/templates` | 建立一筆查核項目範本；body 必含 `system_id` | Admin 或範本管理員 |
| GET | `/api/v1/templates/{template_id}` | 讀取範本結構 | Admin、範本管理員或具任一專案查核項目編輯權限者 |
| PUT | `/api/v1/templates/{template_id}` | 覆蓋目前範本內容 | Admin 或範本管理員 |
| DELETE | `/api/v1/templates/{template_id}` | 刪除範本 | Admin 或範本管理員 |
| POST | `/api/v1/projects/{project_id}/inspection-items:apply-template` | body 擇一帶 `template_id`（單項）或 `system_id`（複製該系統下全部項目）；同專案同名項目回 409 與衝突名稱清單且整次不寫入；有效但沒有項目的系統回 `200` 與空清單 | 具該專案 `project_inspection_item.edit` 權限者 |
| POST | `/api/v1/projects/{project_id}/templates` | 將該專案的一筆查核項目存成範本；body 必含 `project_inspection_item_id` 與目標 `system_id` | Admin 或範本管理員 |
| GET | `/api/v1/projects/{project_id}/inspection-items` | 依 cursor 分頁列出專案查核項目，每筆含完整巢狀結構、來源範本名稱、來源類別／系統快照與套用時間；既有資料的來源路徑可為 `null` | 該專案成員、Admin 或範本管理員；跨專案瀏覽限 Admin 或範本管理員 |
| GET | `/api/v1/projects` | 沿用既有專案列表 API；Admin 或範本管理員可列出全部專案 | Admin 或範本管理員；其他非 Admin 回 403 |
| PUT | `/api/v1/system-role-assignments/template_admin/{user_id}` | 指派固定代碼 `template_admin` 給使用者；已指派時仍回 204；對象是外部協作人員時回 `422 user.external_not_qualified`（外部協作人員不得持有 `template_admin`，DOM-R71） | Admin |
| DELETE | `/api/v1/system-role-assignments/template_admin/{user_id}` | 收回使用者的 `template_admin` 指派；尚未指派時回 404 | Admin |

上表「範本管理員」一詞與 `system-role-assignments` 路由是**過渡期**行為（TPL-R09、AUT-R50）；正式行為依 [KD-69](../../intents/03-decisions-and-stack.md#kd-69)：寫入、存成範本與跨專案瀏覽的存取層級改為「需模組權限 `template.manage`（委派不放行）」，讀取範本庫改為需範本模組「可使用」`template.use`（原「具任一專案查核項目編輯權限者」另須具 `template.use`），`GET /api/v1/projects` 列出全部專案的條件依 `domain-model` 專案管理 API（正式條件為規格設計，非負責人裁定）；`system-role-assignments` 兩條路由在改造完成後移除，改由 `admin-dashboard` 的模組權限 API 授予與收回。

`GET /api/v1/projects` 的正式存取條件見 domain-model 專案管理 API。回歸驗收確認有權使用者可取得全部專案，未授權者回 403，不提供過濾列表。名稱衝突回 `template.name_conflict`（409）；分類有系統時回 `template.category_not_empty`（409）；系統有查核項目時回 `template.system_not_empty`（409）。

`POST /api/v1/projects/{project_id}/templates` 的 body 必含 `project_inspection_item_id` 與目標 `system_id`；來源項目必須屬於路徑指定的專案。系統以專案副本的結構欄位建立獨立範本；目標系統中去除前後空白且不分大小寫後同名的項目回 `409 template.name_conflict`。成功建立時寫入 `template_item.created_from_project` 稽核事件。專案查核項目列表以 `created_at`、`id` 升冪分頁，回 `{items, next_cursor}`，無下一頁時 `next_cursor` 為 `null`。一般登入者依 `require_project_permission` 檢查專案成員權限；非成員或不存在的專案都回 `403 permission.denied`。Admin 與範本管理員可讀取全部專案，指定的專案不存在時回 `404 resource.not_found`。

範本結構寫入時，每個實測欄位以請求內的 `client_id`（UUID）供同項次的數值標準用 `measurement_field_client_id` 綁定；此識別只用於一次請求，資料表 `id` 由後端產生，回應以 `id` 與 `measurement_field_id` 表示持久識別。整份範本及整系統覆蓋請求內的 `client_id` 不得重複。項目與項次的 `sequence` 限 1～32767；數值標準凡有填入的數字欄位均必須是有限數字，所有數字單位去除前後空白後不得為空。這些輸入不合法時回 422 與共用驗證錯誤格式（含可確定欄位時的 `error.fields`，TPL-R24）。Admin 讀取範本庫沿用 [AUT-Q2](../authentication/spec.md#aut-q2) 的所有專案權限放行裁定，不授予範本寫入權限。

請求欄位上限（SEC-004，規格設計，非負責人裁定）：範本與系統覆蓋的請求在到達資料庫前先限制大小。範本類別與系統名稱、範本與項次 `title`、實測欄位 `name` 各最多 256 字元；`instruction` 與文字標準 `text` 各最多 2000 字元；數值標準 `unit` 最多 32 字元，`value`、`tolerance`、`lower_bound`、`upper_bound` 的字串各最多 64 字元；`min_count` 不得超過 1000。單一範本最多 200 個項次，單一項次最多 50 個實測欄位，照片需求恰好一筆（TPL-R07）；整系統覆蓋一次最多 200 個範本。專案查核項目的 PATCH 沿用同一組項次上限。超過一律回 422 `request.validation_failed`。

數值標準 `condition=range` 時請求得省略 `range_form`，省略時預設為 `tolerance`，且 `tolerance` 為 `null`、空字串或省略時補 `0`；明填 `range_form: null` 則回 422，明填 `range_form: tolerance` 時容許誤差必填且不得為空。`interval` 僅填上下限，`value` 與 `tolerance` 為 `null`；`tolerance` 形式僅填標準值與非負容許誤差，上下限為 `null`。其他條件的 `range_form` 與上下限均為 `null`。既有 `range` 資料遷移為 `tolerance` 形式；舊容許誤差為空時補 `0`。範本與專案副本的讀取回應皆提供形式及上下限；套用和存成範本時保留這些欄位。

指派 `template_admin` 的 PUT 是冪等操作：使用者已被指派時回 204，不新增稽核紀錄；並行重複指派遇到相同唯一鍵衝突時，確認指派已存在後亦回 204，不重複寫稽核。收回尚未指派的角色回 404。

## 驗收條件

以下條件涵蓋本規格的凍結範圍。KD-54 已裁定的現場結果語意屬 0.7.x，本規格只驗收實測欄位定義。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| TPL-AC01 | 範本管理員與一般專案編輯者各一人 | 一般編輯者建立範本、範本管理員建立範本 | 一般編輯者被拒絕；範本管理員可建立範本 | TPL-R01、TPL-R09 |
| TPL-AC02 | 已有含前後空白或大小寫差異的工程類別、系統及查核項目名稱 | 建立正規化後同名的分類、系統或同系統項目，再於不同父層建立同名 | 去除前後空白並忽略大小寫後，同一父層名稱衝突回 409 `template.name_conflict`；不同父層同名可建立；資料沒有分類代號欄位 | TPL-R03 |
| TPL-AC03 | 範本含具 `sequence`、`title`、`instruction` 的查核項目、項次、文字及數值標準、照片需求 | 儲存後讀回範本 | 所有結構一致；沒有現場結果、照片檔或 interval 欄位 | TPL-R04、TPL-R05、TPL-R06、TPL-R07 |
| TPL-AC04 | 範本管理員儲存一份範本 | 更新同一範本，再讀取 | 回傳更新後唯一現行內容；沒有版本記錄或 `Template Version` | TPL-R02 |
| TPL-AC05 | 一個 `system_id` 下有多個查核項目，另有單一項目範本；另有一個沒有查核項目的有效系統 | 分別以 `system_id` 與 `template_id` 套用到專案；套用後改名或刪除來源系統及類別 | 可套用單項與整個系統；每筆 `ProjectInspectionItem` 複製項目結構並保存 `project_id`、套用時間、來源範本名稱（單項用 `title`、系統用系統名稱）及當下來源類別／系統名稱；來源改名或刪除不改寫來源路徑快照及副本內容；既有無路徑資料回傳空值、不推測類別／系統；套用沒有查核項目的有效系統回 `200` 與空清單 | TPL-R04、TPL-R08 |
| TPL-AC06 | 專案已套用範本，另有 Admin 或範本管理員 | 覆蓋或刪除來源範本，檢查專案副本；Admin 或範本管理員再讀取及存成範本 | 專案副本不變；Admin 或範本管理員能查看所有專案並把任一專案項目存成範本 | TPL-R08、TPL-R09 |
| TPL-AC07 | 項次含文字標準、數值標準及照片需求 | 儲存並讀回定義，檢查範本結構與允許欄位 | 文字標準不解析；數值標準不接受實測值或自動判定；每個項次恰好有一筆必填的照片需求，多送一筆回 422；`min_count >= 1`、無最大數量且只接受照片類型；範本不接受 `overview`、`is_overview` 等總覽標記，故總覽照不能滿足項次最低數量。現場拍照覆蓋、跨項次共用照片與總覽照選拍行為由 P6 `field-evidence` #105 驗收 | TPL-R05、TPL-R06、TPL-R07 |
| TPL-AC08 | 已登入 Admin、範本管理員、一般專案成員（含專案管理者）、無專案權限者 | 呼叫範本分類、系統、單項與整系統寫入端點、存成範本、跨專案查核項目列表及 `GET /api/v1/projects`；改名／刪除分類與系統；指派或收回全系統角色 | Admin 與範本管理員可執行全部範本庫寫入、存成範本及跨專案瀏覽；Admin 與範本管理員可列出全部專案，其他非 Admin 回 403；正式條件見 domain-model 專案管理 API；只有 Admin 可指派或收回固定角色且成功後留下稽核紀錄；專案成員（含專案管理者）可瀏覽與套用有權限的範本，但不能寫入範本或跨專案瀏覽；分類下有系統或系統下有查核項目時刪除分別回 409 與對應錯誤碼；API 符合共用慣例 | TPL-R09、TPL-R10 |
| TPL-AC09 | 項次有多個文字或數字實測欄位，且設有數值標準 另有多個實測欄位與既有綁定錯誤。 | 儲存並讀回範本欄位定義，另嘗試省略綁定欄位、綁文字欄位或讓一個數字欄位綁兩個標準 移除失敗後解除再綁定，另在有錯誤的欄位之前新增／移除其他欄位。 | 每個數字欄位都有單位；每個數值標準必須綁定該項次的一個數字欄位，有數值標準時不得缺少綁定欄位；一個數字欄位最多綁一個數值標準；只有綁定欄位的單位與標準相同並由系統帶入、不可另設；其他數字欄位可自設單位；非法關聯被拒絕；範本不含現場實測值或單位換算。嘗試移除綁定欄位時只有原因與判定標準捷徑，沒有移除確認；解除標準後可正常移除。 舊錯誤不復活，錯誤不跑到另一欄，主動失敗時警示取得焦點。 | TPL-R11 |
| TPL-AC10 | Admin 或範本管理員已登入且範本庫有工程類別、系統及範本 | 使用 MVP 範本管理 UI 新增、改名、預覽及刪除分類、系統與範本 | 管理 UI 可完成分類與範本管理；分類下有系統或系統下有查核項目時刪除被拒絕，並顯示對應的 409 錯誤 | TPL-R10、TPL-R12 |
| TPL-AC11 | 數值標準分別採區間與標準值加減誤差，且資料庫已有舊 `range` 資料 | 建立、更新、讀取、套用及存成範本；另測試省略形式且誤差為空的舊請求、上下限反序、負誤差、缺欄位與欄位混填 | 兩種合法形式完整保留；省略形式預設 `tolerance` 且空誤差補 `0`；明填形式時空誤差及其他非法輸入回 422；舊資料遷移為 `tolerance`，空誤差補 `0`；實測欄位綁定與單位規則不變 | TPL-R11、TPL-R13 |
| TPL-AC12 | 專案已有與待套用項目去空白且不分大小寫後同名的項目 | 套用單項或含衝突項目的整個系統 | 回 409 `project_inspection_item.duplicate_name`，`error.details` 列出衝突名稱，整次不新增任何項目 | TPL-R14 |

### 範本管理介面（#427）

以下介面行為由負責人直接指示（[#427 定案留言](https://github.com/speko-tw/inspect-flow/issues/427#issuecomment-5981195507)，原型核可 2026-10-04）。互動細節屬規格設計（非負責人裁定）；版面、文案及操作次序依核可原型與本次工作單。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| TPL-R15 | 範本管理 UI **必須**以桌面左側階層導覽、右側詳情呈現工程類別、系統與查核項目；手機先顯示清單，選取後顯示詳情並提供返回。新增與重新命名須使用分開入口；同一父層名稱須在送出前檢查，欄位錯誤顯示於欄位旁。 | 必須 | 負責人直接指示（#427）；介面細節為規格設計。 |
| TPL-R16 | 查核項目編輯 UI **必須**以單頁分段卡片呈現基本資料、查核項次、各項次的「要記錄什麼 → 判定標準 → 照片」及即時預覽；不得以逐步精靈隱藏未作用中的區段。查核項次卡片**必須**可展開或收合，摘要顯示項次名稱；即時預覽在同頁可見。新增項目預設一張空白查核項次卡，不預設實測欄位。選擇數值標準且沒有數字欄位時，**必須**新增可見的數字欄位；僅有一個數字欄位時自動綁定，多個時由管理者選擇。 | 必須 | 負責人直接指示（#427）；介面細節為規格設計。 |
| TPL-R17 | 數字欄位單位**必須**由實測欄位編輯；欄位綁定數值標準後仍可在該欄位編輯單位，標準區顯示帶入的單位。綁定欄位不得直接刪除或改為文字型別，須先解除綁定並說明原因。寫入時綁定欄位的 `unit` **必須**為 `null`，其數值標準 `unit` **必須**取自該欄位，以符合 TPL-R11。欄位仍綁定數值標準時不得出現移除確認，直接說明原因，並提供聚焦同項次「判定標準」的捷徑。 移除與型別限制的操作錯誤以欄位穩定識別保存，增刪／重排不得轉移到另一欄；解除綁定立即清除，重新綁定也不重播舊錯誤。主動操作失敗依 UDS-R18 就近捲動並聚焦警示。 | 必須 | 負責人直接指示（#427）；欄位關聯與畫面互動為規格設計；單位來源依 TPL-R11。 |
| TPL-R18 | 範本頁與專案查核項目頁**必須**共用項目欄位檢查及錯誤文字，送出前驗證必填名稱、數字欄位單位、數值標準、照片數與區間界限（上、下限空白均拒絕）；同名檢查依各自範圍：範本同系統由頁面先查，專案同專案由後端回 409（IP-R22）。錯誤顯示在對應欄位並聚焦、捲動至第一個錯誤，並顯示待修正數量與可聚焦欄位的錯誤摘要。後端 422 帶 `error.fields` 時，UI **必須**把每筆錯誤顯示在對應欄位旁、展開含錯誤的項次（TPL-R22），並聚焦、捲動至第一個錯誤；後端未提供 `fields`、或路徑對不到任何欄位時，UI **必須**保留草稿並顯示一般錯誤，不得推測欄位位置（[API-R14](../api-conventions/spec.md#需求)）。切換選取對象時若草稿有變更，**必須**先提供繼續編輯或捨棄變更的頁內選項。 | 必須 | 負責人直接指示（#427）、[#432](https://github.com/speko-tw/inspect-flow/issues/432) 內文（範圍段）；前端驗證及狀態互動為規格設計。 |
| TPL-R19 | 範本 `measurement_fields` 的陣列位置**必須**作為使用者排列順序持久化；讀取、更新、套用至專案、存回範本及建立任務快照時**必須**保留此順序。既有資料的遷移順序依原有 `created_at`、`id` 排序。 | 必須 | 規格設計（非負責人裁定）；#427 審查中發現的缺陷修正。 |
| TPL-R20 | 在查核項次新增第一個實測欄位時，若項次標題非空白，欄位名稱**必須**預填該標題，並在管理者手動修改欄位名稱前隨標題同步；手動修改後停止同步。編輯既有項目時，名稱與標題相同的欄位視為仍同步，不同則視為已手動修改。同步狀態只存在前端草稿，不得送入 API。 | 必須 | 負責人試用回饋（#444，2026-10-05）；細節為規格設計（非負責人裁定）。 |
| TPL-R21 | 項次標題為空白時新增實測欄位**不得**預填名稱，必填驗證維持不變；同一項次後續新增的欄位**不得**預填名稱，且焦點**必須**移至新欄位名稱。包含選擇數值標準所自動新增的第一個數字欄位，亦依 TPL-R20 預填。 | 不得／必須 | 負責人試用回饋（#444，2026-10-05）；細節為規格設計（非負責人裁定）。 |
| TPL-R22 | 查核項次卡片**必須**維持手風琴互動。儲存驗證失敗時，UI **必須**將當下所有有錯誤的項次展開並聚焦第一個錯誤；使用者輸入期間，卡片展開狀態**不得**隨即時驗證結果改變。使用者點擊已展開項次可手動收合；點擊收合項次或新增項次時，該項次成為目前展開項次，仍有錯誤的項次保持展開，已無錯誤的項次收合。儲存成功或離開編輯器時清除錯誤展開狀態。 | 必須 | 負責人試用回饋（#444，2026-10-05）；細節為規格設計（非負責人裁定）。 |
| TPL-R23 | 內業專案工作台的每張專案卡片**必須**提供可見的「套用範本」入口；套用頁的正式路徑為 `/projects/{project_id}/inspection-items/templates`；舊路徑 `/admin/projects/{project_id}/inspection-items/templates` 與 `/admin/projects/{project_id}/templates` **必須**回 404，不得轉址。套用頁**必須**顯示專案代號與名稱、不顯示 UUID，並以階層導覽選擇類別、系統及項目。已套用的單項**必須**顯示「已套用」標籤、停用選取並以 `aria-describedby` 關聯說明「專案已有同名項目，需要第二份請先改名」；名稱比對採 Python `strip().casefold()` 語意。整個系統的所有項目已套用時，**不得**顯示項目選項或預覽，只顯示「專案已有這些項目，沒有可套用項目。」並停用「套用至專案」按鈕；按鈕的 `aria-describedby` **必須**關聯該說明。部分項目已套用時，預覽**必須**顯示已套用數量、說明不支援部分套用，並停用套用按鈕；因已套用而停用的單項選項、整個系統選項與套用按鈕，**必須**以 `aria-describedby` 關聯相應說明；樹狀項目列的可存取名稱**必須**包含「已套用」標籤文字。單項或整個系統的可套用預覽須顯示新增數量、每個項目的白話摘要、項次的文字／數值標準及照片需求，並說明副本不隨範本更新；整個系統多於一項時，送出前須頁內確認。套用成功後回到專案查核項目；同名 409 顯示「已套用過「X」，本次沒有新增任何項目。」及「改選其他範本／返回專案」出口。手機版須採單欄清單→詳情導覽，詳情提供返回選擇且保留樹狀展開及選取狀態。非專案成員的範本管理員可跨專案開啟並檢視套用頁；套用頁必須顯示專案代號與名稱，並提供「返回範本管理」出口，不呼叫 workflow-summary、也不使用專案區段外殼；實際套用仍須具專案 `project_inspection_item.edit` 權限。範本管理員若同時是專案成員，仍依 ADM-R25 的內業區段權限決定能否開啟，不因範本管理權繞過權限落點導向。存為範本須標示來源項目、提供系統層目的地預覽；名稱欄及改名行為依 TPL-R26。範本管理者另可在範本頁選擇任一專案、讀取該專案查核項目並選擇目標系統存為範本；此流程限 `template.manage`，不授予專案編輯或套用權限。Field 首頁不得提供範本入口。由專案項目卡片存為範本成功後回到來源專案查核項目清單，在來源卡片顯示成功訊息與「到範本庫查看」連結；跨專案存檔頁保留依選取進度變動的步驟提示，段落只編號一次，專案及項目選取須有明顯樣式及 aria-pressed。 來源清單導頁以 replace 取代存檔頁；成功提示顯示後從 history state 消費掉，保留無關欄位，離頁返回與重新整理不得再顯示。 | 必須 | 負責人直接指示（#429，原型核可 2026-10-05）；試用後全數已套用與 409 文案依負責人試用回饋（#666，2026-10-15）；跨專案存為範本入口依負責人直接指示（#734）；其餘頁面、文案、互動及無障礙細節為規格設計（非負責人裁定）。 |
| TPL-R24 | 範本庫寫入與專案查核項目 POST／PATCH 的結構驗證 422（請求模型驗證與服務層 `InvalidTemplateError`）**必須**依 [API-R10～API-R15](../api-conventions/spec.md#需求) 回 `error.fields`，每種結構違規對應一個可確定的欄位路徑（相對於該端點的請求本文，整系統覆蓋的本文是 `{"items": [...]}`，路徑含 `/items/{k}`）：項次 `sequence` 重複（所有取值重複的項次（含第一個）各一筆，`/inspection_points/{i}/sequence`）、照片需求不是恰好一筆（`/inspection_points/{i}/evidence_requirements`）、實測欄位 `client_id` 重複（所有取值重複的欄位含第一個各一筆，`/inspection_points/{i}/measurement_fields/{j}/client_id`，整系統覆蓋含跨項目重複）、數值標準沒有綁定一個數字欄位（`/inspection_points/{i}/numeric_standard/measurement_field_client_id`）、數字欄位缺單位、文字欄位帶單位、已綁定數值標準的欄位帶單位（TPL-R17 要求綁定欄位的 `unit` 為 `null`）都指到 `/inspection_points/{i}/measurement_fields/{j}/unit`。共用原因用 `field.*`，上述結構違規用資源專屬碼（暫定 `template.<reason>`，名稱由實作任務定案）；資料庫約束造成的 422 無法對應欄位，維持只有 `error.code`；`fields` 不含請求中的原始值。範本 API 與範本管理畫面先落地；共用 handler 已對所有端點的 JSON 本文驗證錯誤填入 `fields`（API-R15），逐步採用的是各端點的服務層欄位錯誤與前端畫面。 | 必須 | [#432](https://github.com/speko-tw/inspect-flow/issues/432) 內文（範圍：先從範本 API 含 `InvalidTemplateError` 落地）；各違規的路徑對應與資源專屬碼為規格設計（非負責人裁定）。 |
| TPL-R25 | 範本庫的工程類別、系統與查核項目成功新增、改名、刪除，以及整個系統的範本覆蓋，**必須**在同一交易寫入事件目錄所列稽核紀錄；成功套用單項或整系統**必須**各寫一筆 `project.template_applied`，記錄來源種類、來源 ID、來源名稱與實際套用項目數。整系統沒有項目時不寫事件；無實際差異的改名或覆蓋不寫事件；寫入稽核失敗時操作與紀錄一併回滾。授予與收回範本模組權限依 ALG-R26，不屬本條。 | 必須 | [ALG-R06](../audit-log/spec.md#寫入)、[ALG-R32](../audit-log/spec.md#需求)；寫入範圍依負責人指示（[#382](https://github.com/speko-tw/inspect-flow/issues/382)），事件形式為規格設計。 |
| TPL-R26 | 從專案查核項目存為範本時，API **得**接受可選 `name`；省略時沿用來源項目名稱。存為範本時新項目序號接在目標系統最大序號之後；空系統從 1 開始。指定名稱先去除前後空白，空白名稱或超過 `TITLE_MAX` 的名稱回 422；同系統的名稱依既有 trim 後不分大小寫唯一規則，衝突回 409 `template.name_conflict`。存為範本表單**必須**預填來源名稱並允許編輯；衝突時保留來源、名稱與目的地，欄位顯示衝突並可改名重試。`template_item.created_from_project` 稽核事件**必須**記錄最終採用名稱。 | 必須 | 負責人直接指示（[#434](https://github.com/speko-tw/inspect-flow/issues/434)）；名稱唯一性與欄位上限沿用 TPL-Q1、TPL-R12。 |
| TPL-R27 | 專案查核項目的移除與改名**必須**依 IP-R21、IP-R22：僅未被任何 Task 明細引用（含草稿、已取消及所有其他狀態）者得刪除；刪除同交易清除變更紀錄並新增稽核事件。取消任務不解除引用；提示應說明保留查核紀錄及可刪除草稿後移除。專案查核項目列表每筆**必須**包含 `task_count`：Admin 與同時具 `inspection.use`、`project_inspection_item.edit` 權限者回傳引用該項目的 distinct Task 整數數量，涵蓋所有狀態且不得用狀態過濾；其他讀取者回傳 `null` 且不得執行引用聚合；此口徑須與刪除 guard 及 409 `error.details` 相同。`task_count` 大於 0 時清單**必須**顯示「使用中（N 個任務）」；為 0 時不顯示此標籤。刪除前已知有引用時，**不得**提供「確認刪除」；須在該項目操作附近說明原因與補救方式，並依 IP-R23 提供「停用這個項目」、「知道了」與「前往修改」。若引用在清單讀取後新增，後端仍須以原子刪除 guard 拒絕；前端須在原操作附近顯示相同原因與補救方式，且不得保留確認刪除操作。改名沿用套用範本的名稱比較規則，正規化名稱未變時跳過重複檢查；只有草稿時依 ADM-R28 不問、送 true；含非草稿時僅純改名預設不要，其他內容變更須明確選擇，均保留儲存確認。存為範本時須持來源共享鎖直到複製與稽核完成，與來源刪除互斥，避免不完整複製。停用與恢復依 IP-R23～IP-R26、TPL-R28。 | 必須 | [協調者更正與補充（#435，2026-10-22）](https://github.com/speko-tw/inspect-flow/issues/435)、負責人直接指示（#734；TPL-R27 清單顯示與不可刪除時不提供確認刪除）。 |
| TPL-R28 | 專案項目停用與恢復依 IP-R23～IP-R26；停用項目仍參與套用與改名的同名比對。衝突集合只要含啟用同名即回 `project_inspection_item.duplicate_name`；全為停用同名，或選用停用來源存為範本時才回 `project_inspection_item.inactive_name`；套用與改名的同名衝突 UI 提示「同名項目已停用，可在已停用清單恢復」並連到專案查核項目清單，存為範本選到停用來源則提示「來源項目已停用，請先到已停用清單恢復，才能存為範本。」（此路徑不附清單連結）；兩個存為範本入口皆不列出停用項目，並提示先恢復。不得默默跳過或部分套用。範本庫無停用欄位，範本庫內的同名仍依 TPL-R03。 | 必須 | [負責人指示（#717）](https://github.com/speko-tw/inspect-flow/issues/717)；[實作細節](https://github.com/speko-tw/inspect-flow/issues/717#issuecomment-6397735011)，細節為規格設計（非負責人裁定） |
| TPL-AC13 | 桌面範本庫含空資料、至少一個類別、系統與項目；手機寬度為 360px | 新增／改名類別或系統、選取階層節點並在手機往返清單與詳情 | 空狀態引導新增；詳情及選取狀態正確；新增與改名入口分開；同父層重複名稱與空名稱顯示欄位錯誤；手機返回後選取與展開位置保留 | TPL-R15 |
| TPL-AC14 | 管理者新增查核項目或編輯既有項目 | 開啟編輯器並新增項次、欄位、標準與照片數 | 基本資料、所有查核項次卡片、實測欄位、判定標準、照片需求及即時預覽同頁可見；項次卡片可收合並以標題作摘要；新項目有一張空白項次卡且沒有實測欄位；數值標準按需新增數字欄位；唯一數字欄位自動綁定，多個數字欄位須明選 | TPL-R16 |
| TPL-AC15 | 項次有數值標準及綁定數字欄位 | 編輯單位、重綁，並儲存新增或修改的單項 | 綁定欄位單位輸入保持可編輯；標準顯示同一單位；改型別或刪除綁定欄位時顯示解除綁定原因；單項 CRUD 呼叫 `/templates` 對應端點，綁定欄位送 `unit: null` 且標準送欄位單位，不以整系統 PUT 儲存單項 | TPL-R11、TPL-R17 |
| TPL-AC16 | 查核項目包含空白必填欄位、反序上下限、負容許誤差或無效照片數，或後端回 422／403 | 儲存或在有未儲存草稿時切換節點 | 本地錯誤在欄位下顯示、第一個錯誤獲得焦點並捲動至可見位置、摘要可聚焦對應欄位；後端 422 帶 `error.fields` 時錯誤顯示在對應欄位旁並聚焦第一個錯誤（見 TPL-AC27），沒有 `fields` 時保留草稿並只顯示一般訊息；403 切換唯讀並保留草稿；切換節點先提供保留或捨棄選擇，從左側新增工程類別時同樣先確認 | TPL-R18 |
| TPL-AC17 | 範本項次有多個以特定順序排列的實測欄位，並在 migration 前建立範本、專案副本及任務快照資料與數值標準 | 儲存、讀回、更新、套用至專案、存回範本並建立任務快照；對含資料資料庫執行 migration upgrade、downgrade、再 upgrade | 各階段欄位順序均與原排列相同；upgrade、downgrade、再 upgrade 後範本／專案副本／任務快照的測量欄位及數值標準筆數與內容均保留；既有資料依遷移前的 `created_at`、`id` 順序回填 | TPL-R19 |
| TPL-AC18 | 新增查核項次，標題為空白或已有標題；另有一個既有項次，其欄位名稱分別與標題相同或不同 | 新增第一個欄位、修改標題、手動修改名稱後再改標題，並開啟既有項目 | 第一個欄位依 TPL-R20 預填與同步；手動修改後不再跟隨；既有欄位依名稱相同與否判定同步；空白標題不預填；同步狀態不出現在 POST／PUT payload | TPL-R20、TPL-R21 |
| TPL-AC19 | 一個項次已有實測欄位，且可新增另一欄；另在沒有數字欄位時選擇數值標準 | 新增第二個欄位，或由數值標準自動新增第一個數字欄位 | 第二個欄位名稱為空且焦點位於名稱欄；自動新增的第一個數字欄位依標題預填；空白標題仍須通過原必填驗證 | TPL-R20、TPL-R21 |
| TPL-AC20 | 查核項次 1、3 有驗證錯誤，項次 2 無錯誤；目前展開項次可為項次 1，也可為 `null` | 儲存後分別在項次 1（目前展開）及項次 1（目前展開為 `null`）連續輸入 `AB`，另在項次 3 連續輸入 `XY`；修正項次 3 後展開項次 2；手動收合一張仍有錯誤的卡片 | 儲存失敗後項次 1、3 展開並聚焦第一個錯誤；輸入期間標題完整保留、卡片保持展開且焦點仍在輸入框；展開項次 2 後仍有錯誤的項次 1 保持展開，已修正的項次 3 收合；使用者可手動收合錯誤卡片 | TPL-R22 |
| TPL-AC21 | 專案有可套用項目，且使用者有 `project_inspection_item.edit` 權限；另有以 Python `strip().casefold()` 比對後的同名項目，並分別準備整個系統全數已套用與部分已套用的資料 | 以 1280px 和 360px 檢視套用頁，分別預覽並套用單項、預覽含多項的整個系統、觸發同名 409，再使用兩個出口；另檢視全數與部分已套用狀態及鍵盤／輔助科技說明關聯，並直接開啟兩個舊 UI 路徑 | 頁首只顯示專案代號及名稱；已套用項目旁顯示「已套用」且停用選取，說明由 `aria-describedby` 關聯；全數已套用時不顯示項目選項、標題或預覽，只顯示「專案已有這些項目，沒有可套用項目。」；「套用至專案」停用且以 `aria-describedby` 關聯該句說明；部分已套用顯示數量及不支援部分套用的說明，套用按鈕停用且 `aria-describedby` 指向說明；可套用預覽列出新增數量、白話項目摘要、項次文字／數值標準、照片需求及副本固定說明；多項系統出現頁內確認且確認後才送出；成功回到專案並看見新項目；手機使用清單→詳情單欄導覽，返回後保留樹狀展開／選取；載入目前專案查核項目完成前，套用按鈕維持停用；初次載入失敗時顯示錯誤與「重新載入專案項目」並維持停用，重試成功後才依最新項目狀態開放。409 顯示「已套用過「X」，本次沒有新增任何項目。」並重新載入專案查核項目以同步「已套用」狀態；409 後重新載入失敗時同樣顯示錯誤與重試並維持停用；改選可重新選取，返回可回專案；403 後維持唯讀且不得送出；舊 `/admin/projects/{id}/inspection-items/templates` 與 `/admin/projects/{id}/templates` 回 404、不轉址 | TPL-R08、TPL-R09、TPL-R14、TPL-R23 |
| TPL-AC22 | 專案含可存為範本的查核項目，且目標系統含同名範本；內業專案清單含專案 | 從專案項目啟動存為範本，編輯名稱並提交；觸發同名衝突後改名重試；在 360px 開啟專案工作台 另由來源卡片成功存檔，檢查 replace 與 state，離頁返回並重新整理。 | 標題顯示來源項目；名稱欄預填來源名稱且可編輯；導覽最多展開到系統層，目的地預覽正確；手機以清單→詳情單欄導覽並可返回選擇；409 後來源、所編名稱與系統選取保留，改名後衝突訊息清除且可成功存入；手機每個專案以獨立卡片呈現，主要「開啟專案」按鈕排第一且可見，「套用範本」為次要按鈕，無需水平捲動；Field 首頁無範本入口。從卡片存檔成功回來源清單，卡片旁可看到成功訊息與範本庫連結。 不退回存檔頁，提示只播放一次且其他 state 保留。 | TPL-R09、TPL-R23、TPL-R26 |
| TPL-AC23 | 內業帳號（非 Admin、非範本管理員）、範本管理員與 Admin 各一；另準備一個非專案成員但具有範本管理權限的使用者，以及專案有已套用的查核項目 | 各自登入後開啟套用頁；另模擬登入本體缺少 `has_template_access`，並由非成員範本管理員跨專案開啟正式套用路徑 | 內業帳號看不到「存為範本」，且載入專案時改讀 `GET /me/projects`、不呼叫 `GET /projects`（不靠 403 降級）；範本管理員與 Admin（`has_template_access` 為 `true`）看得到，並用 `GET /projects` 讀專案；非專案成員範本管理員可載入專案查核項目並瀏覽套用頁，不呼叫 workflow-summary 或套用專案區段外殼，但沒有 `project_inspection_item.edit` 時不可修改專案查核項目或套用範本；存為範本仍依 TPL-R09；`has_template_access` 缺值時一律不顯示 | TPL-R09、TPL-R23、AUT-R08 |
| TPL-AC24 | 範本編輯器、專案查核項目修改頁、套用頁預覽與現場任務詳情分別有區間（`lower_bound`、`upper_bound`，`value` 為空）、標準值加減誤差、單側條件及文字標準；另有未設定標準與只填一側的編輯器區間草稿 | 開啟範本編輯器、專案查核項目修改頁、套用頁預覽與現場任務詳情 | 區間顯示「下限～上限 單位」，公差顯示「標準值 ± 誤差 單位」，單側顯示「≤／≥／＝ 值 單位」；單側條件有容許誤差時再附「± 誤差」。有文字標準時顯示文字標準；未設定標準時各頁一律顯示「標準未設定」，不得出現「未指定」。現場詳情也使用同一個格式化函式。編輯器草稿的區間只填一側時顯示「標準未設定」，已儲存資料的單側區間仍顯示「≥／≤ 值 單位」 | TPL-R06、TPL-R13 |
| TPL-AC25 | 過渡期結束後（任務 Q 合併）：Admin A、具 `template.manage` 的 U、被委派範本模組但沒有 `template.manage` 的 D、具 `template.use` 與 `inspection.use` 且專案角色含 `project_inspection_item.edit` 的 V、具 `inspection.use` 且專案角色含 `project_inspection_item.edit` 但不具任何範本模組權限的 X | 各呼叫範本庫寫入、存成範本、跨專案瀏覽查核項目、範本讀取與套用端點 | A、U 可寫入、存成範本與跨專案瀏覽，D 這些操作回 403（委派不附帶編輯能力）；V 可讀取並套用、寫入與跨專案瀏覽回 403；X 讀取與套用回 403（缺 `template.use`）；另一個具 `template.use` 與專案角色但缺 `inspection.use` 的帳號套用回 403（缺查核模組「可使用」，AUT-R19）；U 與 D 不因此能操作任何專案內的查核動作（沒有專案角色時回 403）；轉換前後逐人比對內部 `template_admin` 持有者的有效權限沒有任何人失去權限；歷史上持有 `template_admin` 的外部協作人員只保留讀取、不保留寫入（依 #538 規則 25.3 與 PR #612） | TPL-R09 |
| TPL-AC26 | 範本庫寫入端點（單項建立與覆蓋、整系統覆蓋）與專案查核項目 PATCH；請求分別含：項次 `sequence` 重複、照片需求不是恰好一筆、實測欄位 `client_id` 重複（含整系統跨項目）、數值標準未綁定數字欄位、數字欄位缺單位、文字欄位帶單位、已綁定數值標準的欄位帶單位、請求模型欄位不合法（例如必填欄位為空）；另有一個資料庫約束造成的 422；各請求的欄位值都含可辨識的測試字串 | 送出各請求 | 結構違規與模型驗證的 422 都回 `error.code` 為共用驗證錯誤碼，`error.fields` 的每筆 `path` 精確指到該欄位（整系統覆蓋含 `/items/{k}`），所有取值重複的 `sequence`、`client_id`（含第一個）各一筆；`code` 符合 dot-namespace；回應不含任何測試字串與其他鍵；資料庫約束的 422 沒有 `fields`；既有 409、403 與其他回應不變 | TPL-R24 |
| TPL-AC27 | 範本編輯器中有多個項次與實測欄位的草稿；後端分別回：帶 `error.fields` 的 422（含項次 1、3 的欄位錯誤與一筆路徑對不到任何欄位的項目）、沒有 `fields` 的 422、`fields` 形狀錯誤的 422 | 儲存 | 帶 `fields` 時，每筆錯誤顯示在對應欄位旁（含實測欄位與數值標準），有錯誤的項次展開並聚焦、捲動至第一個錯誤，錯誤摘要列出可聚焦的項目；對不到欄位的那一筆併入一般提示；沒有 `fields` 或形狀錯誤時只顯示一般提示、保留草稿且不聚焦任何欄位；編輯期間的卡片展開狀態依 TPL-R22；全程可用鍵盤 | TPL-R18、TPL-R24 |
| TPL-AC28 | 範本管理者與有專案查核項目編輯權限的使用者；分類、系統、單項範本與整系統覆蓋的有效新增／改名／刪除、無變動覆蓋、單項及整系統套用（含空系統），以及注入的稽核寫入失敗 | 執行上述成功與失敗操作，再查稽核紀錄及資料列 | 成功的分類、系統、範本新增／改名／刪除各恰有對應事件，`before`／`after` 符合 ALG-R32；單項與非空整系統套用各恰有一筆 `project.template_applied`，`project_id` 為目標專案且 `item_count` 是實際副本數；空系統、冪等改名及無變動覆蓋不寫事件；稽核寫入失敗時範本或專案副本與稽核紀錄均回滾 | TPL-R25、ALG-R06、ALG-R32 |
| TPL-AC29 | 專案含可存為範本的查核項目與可寫入的目標系統；目標系統另有大小寫與前後空白正規化後同名項目 | 省略名稱、指定前後空白名稱、送入空白／超過 256 字元名稱、送入正規化後重名名稱；查詢新範本及 `template_item.created_from_project` 事件 | 省略時沿用來源名稱；指定名稱先 trim 再保存且事件 `after.title` 記錄保存值；空白或超長回 422、重名回 409 `template.name_conflict`，不得建立範本；新序號為目標系統目前最大序號加 1，空系統的第一個序號為 1 | TPL-R12、TPL-R26、ALG-R24 |
| TPL-AC30 | 專案含未使用、草稿或已取消 Task 引用、改名會重名及歷史同名的項目 | 列出項目；嘗試刪除；改名、其他內容修改、存為範本與刪除並行 | Admin 與同時具 `inspection.use`、`project_inspection_item.edit` 權限者的列表 `task_count` 是引用該項目的 distinct Task 數且不分狀態；現場成員、無角色成員及非成員範本管理者回傳 `null` 且不執行引用聚合。只有可編輯者在大於 0 時顯示「使用中（N 個任務）」，0 不顯示。未使用項目可刪除且留操作紀錄；引用項目不得出現「確認刪除」，在列內說明任務數、保留紀錄及刪除草稿後可移除，提供「停用這個項目」、「知道了」與「前往修改」；若清單載入後才新增引用，刪除仍回 409 並就近顯示阻擋原因且不保留確認刪除。取消不解除引用；純改名、非純改名與草稿的重查選擇依 IP-AC22；實際改名重名 409、舊同名未改名可編輯；存為範本先到則完整複製後才刪除，刪除先到則存為範本回 404、不建立空範本 | TPL-R27、IP-R21、IP-R22 |
| TPL-AC31 | 範本管理者不是專案成員的專案、含可存為範本項目；範本庫有可寫入的目標系統，且其中有與來源同名的範本 | 從範本頁依序選專案、查核項目、目標系統；以來源名稱提交觸發 409，再改名重試；直接呼叫專案修改與套用 API | 管理者可列出全部專案、讀取非成員專案的查核項目並存為範本；入口只使用既有 API，不依賴 workflow-summary；名稱預填來源值且可改；409 後來源項目、名稱與目標系統保留，改名後可成功存入；同一使用者仍不得編輯或套用該專案查核項目。步驟標示隨專案及項目選取變化、沒有重複編號，選取有可見樣式及 aria-pressed。 | TPL-R09、TPL-R23、TPL-R26 |
| TPL-AC32 | 專案同名衝突全為停用項目，或存為範本選到停用來源；另有啟用／停用混合衝突 | 套用單項／整系統、存為範本；恢復後再操作 | 回 409 inactive_name 並保留選擇與草稿；套用顯示恢復提示與清單連結，存為範本顯示「來源項目已停用，請先到已停用清單恢復，才能存為範本。」且不附連結；混合衝突回 duplicate_name；兩個存為範本入口不列停用來源且提示先恢復。未部分新增；恢復後可依原規則操作 | TPL-R28 |

<a id="design-decisions"></a>
## 設計決定

以下是本規格為可實作性作出的設計決定，不是負責人裁定；初期細節依常見做法先定，之後可依使用經驗迭代。

| 原待釐清項目 | 決定 | 理由 | 依據 |
|---|---|---|---|
| TPL-Q1 名稱與歸屬 | 名稱去除前後空白、比對不分大小寫；工程類別在根層唯一、系統在所屬工程類別內唯一、查核項目 `title` 在所屬系統內唯一，衝突回 `template.name_conflict`（409）。系統是分類節點；`templates` 資源各代表一個帶 `system_id` 的查核項目；以 `system_id` 執行的整系統操作只是指定項目集合。 | 同一父層避免視覺上相同名稱造成選錯；明確的資源單位與系統範圍讓 CRUD 和批次套用使用同一模型。 | KD-48；架構基準 §12.3–12.5；欄位、錯誤碼與資源單位為規格設計。 |
| TPL-Q2 全系統角色（過渡期） | 過渡期（程式改造完成前）固定只有 `template_admin`（範本管理員），以程式內 enum／常數表示；不建角色定義表或 seed；改造後改為範本模組權限（TPL-R09）。`SystemRoleAssignment` 只記 `user_id` 與角色代碼。Admin 指派或收回均寫稽核紀錄；是否可自訂定為 MVP 不提供，未來需要時另開規格。 | 固定單一角色可避免為尚無其他需求的角色清單引入管理表、種子時序及不可取得的 role ID。 | KD-24、KD-27、KD-29、KD-49；固定清單與實作方式為規格設計（非負責人裁定）。 |
| TPL-Q3、TPL-Q6 專案副本責任 | 本規格定義並建立 0.3.x 最小 `ProjectInspectionItem`：複製一筆範本項目及其巢狀結構，另含 `project_id`、來源範本名稱、套用時間。單項套用的來源名稱取 `title`；整系統套用取系統名稱。P4 `inspection-planning` 得擴充副本欄位，並定義修改後的作廢、重查或更正流程。 | KD-55 將後續作廢／重查／更正流程交由 P4；目前實作套用仍須有穩定的最小目標資料表。 | KD-03、KD-47、KD-55（依 PR #335）；最小表與名稱來源為規格設計。 |
| TPL-Q4 Evidence `TEXT` | MVP 不建立 `TEXT` Evidence 類型，只支援照片；未來如需文字或其他類型，另開規格。 | KD-53 將 MVP 範圍限為照片，避免規格資料模型超出已定 MVP 邊界。 | KD-53；架構基準 §12.6。 |
| TPL-Q7 API 與管理 UI | 採本規格「介面」列出的 `/api/v1` 資源路徑；分類與系統支援新增、改名、刪除，分類有系統或系統有項目時回指定 409；角色指派以固定代碼操作。`GET /api/v1/projects` 的正式存取條件見 domain-model 專案管理 API，依 TPL-AC08 回歸。範本管理 UI 納入 MVP（T5）。 | 明確固定資源路徑、拒絕條件與授權分支，讓 API、授權與 UI 任務依同一契約拆分。 | API-R01～API-R09；KD-49；架構基準 §12.3–12.7；授權分支為規格設計。 |
| TPL-Q8 數值標準綁定 | 每個數值標準必須綁定同一項次的一個數字實測欄位；有數值標準時必須存在綁定欄位；一個數字欄位最多綁定一個數值標準。被綁欄位沿用標準單位，其他數字欄位自行設定單位。 | 單一明確欄位避免標準對應值含糊；限制一對一關聯可以維持單位來源唯一。 | KD-37、KD-52、KD-54；原始單位裁定見 [#76 留言](https://github.com/speko-tw/inspect-flow/issues/76#issuecomment-5965931420)。 |


<a id="template-suggestions"></a>
## 0.6.x 範本建議與核准（#314）

本節依負責人已定案的[版本安排](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-5977799701)、[權限用語](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6084599859)、[提議資格與不另通知](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231392325)、[退回重送與歷程](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)補齊。0.3.x 直接存為範本仍依 TPL-R09／R26；本節是獨立的「提出建議 → 人工審核 → 建立範本」路徑，不取代既有入口。

**責任與門檻**：本節定義 `Template Suggestion` 與其修訂／審核紀錄，並負責其狀態、資料與 API；不是 `Inspection Template` 的版本化，不改 KD-03／TPL-R02。Report 狀態依 [KD-75](../../intents/03-decisions-and-stack.md#kd-75) 與 `report-delivery` 定義；G-07 剩餘的草稿 Report 實體與快照方案待團隊採納。本節不定義 Report、Evidence 或 Task 的新行為，只複製來源項目結構，與上述 Report 議題無關。本規格維持已凍結；本次依已定案裁定更新規格與設計，實作仍由計畫任務交付。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| TPL-R29 | 只有當下能修改來源專案查核項目的人可建立、修改並送出自己的建議：非 Admin 必須具 `inspection.use`、該專案成員身分及 `project_inspection_item.edit`，Admin 依既有規則放行；不要求提議人具 `template.manage` 或為提議而另開 `template.use`。來源必須符合 IP-R23 的當下可修改條件：停用項目先恢復，才能初次提出；這項檢查不把來源目前狀態帶入既有建議的內容、歷程或核准判斷。只有 `template.manage`、只有模組委派、只有現場查核權限或只有專案唯讀權限，都不能因此提議。建立時後端在一致性讀取下複製當下單一項目的完整結構，建立即成為獨立待審件（PENDING）並保存首次送審修訂；不得改來源項目、結果或 Task。 | 必須／不得 | [提議資格與複製裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231392325)、AUT-R19、TPL-R04；分層代碼與一致性複製方式為規格設計 |
| TPL-R30 | 每件建議必須保存提議人、來源專案／項目識別及名稱快照；內容只含項目、項次、文字／數值標準、實測欄位定義與照片需求，不複製結果、實測值、照片、來源資料庫子表主鍵或 Task 引用數。來源項目後續被修改或刪除不得改寫、刪除待審件或歷程；核准後再改刪來源項目，也不得影響已入庫範本或已核准件；不得在審核時重讀目前來源當成待審內容。 | 必須／不得 | [提出時複製當下結構](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231392325)、TPL-R04、PR-04；快照欄位與刪除隔離為規格設計 |
| TPL-R31 | 建議只能經後端業務動作依下方狀態機轉換：待審、退回、已核准、已撤回；不得 PATCH 任意狀態。提議人可將退回件在同一件修改後重送，不限次數；退回件必須已有退回後新修訂才可重送（**規格設計**：避免未調整內容就反覆送審）；可撤回任何尚未核准的非終止件。已核准／已撤回為終止狀態；待審內容由審核者修改時不離開待審。並行審核、撤回與重送必須以狀態及最新修訂檢查確保只有一個成功。 | 必須／不得 | [退回、撤回與不限次數重送](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)、PR-16；狀態名稱、重送須新修訂、撤回終止與併發控制為規格設計 |
| TPL-R32 | 每次保存不同內容必須新增不可覆寫的修訂，含版本序號、完整結構、編輯者、時間及所基於的前版；不得覆寫舊內容。提交、退回、核准與撤回的狀態歷程另行追加，退回／核准紀錄固定對應所審版本、審核人、時間及退回原因；退回原因去空白後必填。提議人可讀自己各版內容、狀態與原因；範本管理者可讀曾送審件的完整歷程並對照前後兩版。管理者修改後核准必須保存修改版，再以該版核准，原提交版仍可讀。 | 必須／不得 | [各版不可覆寫與兩版對照裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)、PR-08；修訂／狀態／審核分表與原因長度為規格設計 |
| TPL-R33 | 審核、退回、審核中修改及核准必須具 `template.manage`（Admin 放行）；模組委派不附帶審核權限，不要求審核者是來源專案成員。審核者可修改待審結構後核准，或附原因退回。核准時必須明選仍存在的目標工程類別／系統，並核對系統屬於該類別；以受審修訂建立一筆獨立 `Template Item`，序號接目標系統最大序號（空系統從 1）。名稱、結構及同名衝突沿用 TPL-R03／R11／R26／R24；同名回既有 409，不覆蓋既有範本。範本建立、核准狀態、審核紀錄與稽核同一交易，任一步失敗全部回滾；同件最多核准並產生一筆範本。 | 必須／不得 | [範本管理權限用語裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6084599859)、[流程範圍](https://github.com/speko-tw/inspect-flow/issues/314)、[版本保留裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)、KD-49；目的地、交易、配號及衝突處理為沿用既有規則的規格設計 |
| TPL-R34 | 不另做通知、信件、推播或未讀通知功能。具審核權者在範本管理頁看到「待審建議（N）」與待審清單，N 是全部仍待審件數，不受目前頁次或搜尋篩選影響，不計退回、已核准與已撤回。個人設定頁（已登入者皆能進入的 `/settings`）另提供「我的範本建議」入口，只有曾提出建議者可見；由此開啟本人清單，返回時回設定頁，失去來源專案權限或沒有 template.use 時仍能進入。專案查核項目頁對具 `project_inspection_item.edit` 者顯示「我的範本建議（本案共 N 件）」連結，**必須**直接開啟本人清單並預設篩選本案，返回時回專案頁；N 為 0 時**必須**仍可進入清單並顯示本案尚未提出建議的空白說明。該 N 是本人在該專案的建議件數，含所有狀態，不是管理頁的待審總數。本人清單顯示最新狀態、核准目的地、退回原因及各版；動作後重讀清單與數量。不新增全域導覽或 AppHeader 項目，不出現在 Field 首頁，沿用 [ADM-R50](../admin-dashboard/spec.md#需求) 與 [FUI-R12](../field-ui/spec.md#需求) 的路由／導覽規則。 | 必須／不得 | [不另通知與待審數量裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231392325)、[提議人歷程可見](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)；settings 區塊與專案入口依第 2 輪負責人裁定，數量範圍與刷新時點為規格設計 |
| TPL-R35 | 成功首次提出（建立即送審）、修改、重送、退回、核准、撤回必須在同一交易寫入下方登記的 `template_suggestion.*` 事件。核准另寫既有 `template_item.created`，不可冒用直接讀來源項目的 `template_item.created_from_project`；關聯只放在 `template_suggestion.approved` 的建議／修訂與新範本 ID，`template_item.created` 不新增 project_id、suggestion_id 或 revision_id，其形狀維持既有目錄。被拒絕、回滾或無變更保存不留成功事件；任一稽核寫入失敗即回滾業務變更。 | 必須／不得 | [留存提議與核准紀錄](https://github.com/speko-tw/inspect-flow/issues/314)、[保留審核人及各版](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)、ALG-R06、TPL-R25；事件代碼與欄位為規格設計 |
| TPL-R36 | 後端必須每次驗證本人／審核權限與目前狀態。本人即使失去來源專案編輯權，仍可讀自己已保存建議及歷程、撤回未核准件；修改與重送則重新檢查來源專案編輯權，不因歷史提議而取得任何專案權限。本人清單只列自己的建議；管理者可讀所有已提出件及後續退回、核准與撤回的完整歷程（Admin 全權仍依 KD-69）。所有新增畫面須依 PR-18／PR-19 呈現對象、影響與事前確認，欄位錯誤就近顯示並保留草稿；重大畫面實作前須先過原型關卡。 | 必須／不得 | [提議人與管理者可見範圍](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)、PR-01、PR-18、PR-19；失權後只讀／撤回與可見範圍為規格設計 |

### 建議狀態機

```mermaid
stateDiagram-v2
  [*] --> PENDING: 提出時複製來源並首次送審
  PENDING --> RETURNED: 管理者附原因退回
  PENDING --> APPROVED: 管理者核准並建立範本
  PENDING --> WITHDRAWN: 提議人撤回
  RETURNED --> PENDING: 提議人修改後重送
  RETURNED --> WITHDRAWN: 提議人撤回
  APPROVED --> [*]
  WITHDRAWN --> [*]
```

待審 `PENDING`、退回 `RETURNED`、已核准 `APPROVED`、已撤回 `WITHDRAWN`。上圖之外的狀態轉換一律拒絕；同狀態下保存修訂不算狀態轉換。

| 動作 | 允許狀態與操作者 | 成功後 |
|---|---|---|
| 提出 | 可編輯來源專案的提議人 | 同交易建立 PENDING、第 1 版與首次提交歷程 |
| 保存修訂 | 本人的 RETURNED 且仍可編輯來源專案；管理者的 PENDING | 狀態不變、新增修訂，前版不可覆寫 |
| 重送 | 本人的 RETURNED 且仍可編輯來源專案；必須已有退回後新修訂（規格設計） | PENDING，追加提交歷程與修訂 ID |
| 退回 | 具 template.manage 者；PENDING；原因必填 | RETURNED，追加審核紀錄 |
| 核准 | 具 template.manage 者；PENDING；目標系統與內容合法 | APPROVED，追加審核紀錄與新範本 ID |
| 撤回 | 本人的 PENDING／RETURNED | WITHDRAWN，保留內容與歷程；要再提時建立新件 |

### 資料與 API（規格設計）

以下資料表、欄位、端點、錯誤及限制是**規格設計，非負責人另行裁定**，本單不實作。沿用共用 UUIDv7、建立／修改紀錄與 UTC ISO 8601 時間。

| 實體／預定資料表 | 欄位及不變條件 |
|---|---|
| `Template Suggestion`／`template_suggestions` | `id`、`proposer_id`、來源專案／項目 ID 與名稱快照、`status`、`current_revision_id`、`first_submitted_at`、`approved_template_id`（可空）。`approved_template_id` 是目前可選的連結，核准時 ID 與名稱另以審核快照保留；來源 ID 只供追溯，來源刪除不得 cascade 刪除建議；可使用可空外鍵加不可變原 ID 快照。 |
| 修訂／`template_suggestion_revisions` | `id`、`suggestion_id`、遞增 `revision_no`、`based_on_revision_id`、`content`（不可變 JSON 結構快照）、`content_sha256`、編輯者與時間；`(suggestion_id, revision_no)` 唯一。初建即存第 1 版送審內容；每次不同內容保存新增一版，無變更回原版、不留事件。項次／欄位用本件內穩定邏輯識別供比較，不帶原資料庫子表主鍵；核准建立範本時重新分配實體 UUID。 |
| 審核／`template_suggestion_reviews` | 建議與修訂 ID、`decision`（APPROVED／RETURNED）、`reason`（退回時 trim 後 1～1000 字元）、審核人、審核時間、核准範本 ID、核准時範本標題與目標類別／系統 ID 及名稱快照（退回為空）；正式範本之後改名或刪除不改此快照，不能 cascade 或因本關聯禁止原本允許的範本刪除；只能新增，不能改寫或刪除前次審核。 |
| 狀態歷程／`template_suggestion_transitions` | 建議、修訂 ID、`from_status`、`to_status`、操作者、時間、可空的審核 ID、對應 AuditLog.id；首次 from_status 為空、to_status=PENDING，之後皆記實際轉換；只能新增。主表 status 只是最新狀態投影，各版本的提交／退回／撤回狀態由歷程重建，不修改修訂內容或舊審核。 |

建立時以來源項目的既有共享鎖讀完整結構，避免複製與刪除交錯（沿用存為範本的來源鎖）。所有既有件寫入帶 `expected_revision_id` 與 `expected_status`，鎖定建議主列後檢查；不符回 409 `template_suggestion.changed`，不得盲覆蓋。首次提出、重送與核准重用既有結構驗證；RETURNED 保存可保留不完整工作內容，重送時才要求完整合法。審核中保存與核准也須通過完整結構驗證。JSON 快照只屬待審件，不改正式範本／專案子表的正規化模型。

| 方法 | 預定路徑 | 契約與授權 |
|---|---|---|
| POST | `/api/v1/projects/{project_id}/template-suggestions` | 本文 `project_inspection_item_id`；檢查 TPL-R29，來源必須屬於該專案；複製建立 PENDING、第 1 版及首次提交歷程，寫 submitted 事件，201，不修改原項目。 |
| POST | `/api/v1/template-suggestions/{id}/revisions` | 本文 `content`、expected 欄位；依 TPL-R36／動作表限制本人或管理者；不同內容新增修訂回 201，無變更回 200 原版。 |
| POST | `/api/v1/template-suggestions/{id}:submit` | 本文 expected 欄位；本人且具當前來源專案編輯權，成功回 200；只允許 RETURNED，必須已有退回後新版本（規格設計），不限制重送次數。 |
| POST | `/api/v1/template-suggestions/{id}:withdraw` | 本文 expected 欄位；本人撤回未核准非終止件回 200，不刪版本。 |
| POST | `/api/v1/template-suggestions/{id}:return` | 本文 `reason`、expected 欄位；template.manage，PENDING；原因空白／超長回 422 並指向 `/reason`；成功回 200。 |
| POST | `/api/v1/template-suggestions/{id}:approve` | 本文 `category_id`、`system_id`、expected 欄位；template.manage，PENDING；目的地與唯一性驗證成功後同交易建立範本，回 200 建議、受審修訂及 template_id。名稱或結構要改時先保存審核修訂，不在核准本文藏未保存的內容。 |
| GET | `/api/v1/me/template-suggestions` | 只列本人建議，含最新狀態、版本號、退回原因或核准目的地；cursor 分頁，可按狀態或 `source_project_id` 篩選；另回篩選後的本人件數 `total_count`，不受頁次影響。settings 以未篩選總數是否大於 0 判斷區塊可見，專案連結 N 以該專案且不篩狀態的總數呈現。 |
| GET | `/api/v1/template-suggestions` | template.manage；列曾送審件，預設 PENDING；status 可選四種狀態或 ALL（完整歷程，不是第五種主件狀態），q 搜尋最新名稱或來源名稱；依最近送審時間分頁。 |
| GET | `/api/v1/template-suggestions:pending-count` | template.manage；回 `{pending_count: N}`，是所有 PENDING 主件數，不按修訂、頁次或搜尋累加。 |
| GET | `/api/v1/template-suggestions/{id}` | 本人，或對曾送審件具 template.manage 者；Admin 依既有全權規則。回來源名稱快照、最新內容、狀態與審核摘要。 |
| GET | `/api/v1/template-suggestions/{id}/revisions` | 同詳情授權，cursor 分頁讀不可變各版內容及關聯狀態／原因／審核人；回 `{items, next_cursor}`，每筆修訂含其關聯狀態與審核歷程，不能只回最後一版。 |
| GET | `/api/v1/template-suggestions/{id}/revisions:compare` | 本文無；query 指定 `from_revision_id`／`to_revision_id`，兩者必須屬於本件；限 template.manage，兩版須是本件前後相鄰修訂（to 的 revision_no = from + 1），非相鄰回 422；回前後兩版及穩定邏輯識別對照的新增／刪除／修改／重排。 |

清單 `limit` 預設 50、上限 100；本人清單依 `created_at`、`id` 降冪；管理清單依最近一次送審（狀態歷程轉入 PENDING）的 `last_submitted_at`、`id` 降冪，送審時間相同以 ID 穩定續頁，不依管理者保存修訂的時間排序，版本依 `revision_no`、`id` 升冪，回 `{items, next_cursor}`（本人建議清單另含 total_count）。不得從請求接受 proposer_id、reviewer_id 或任意 status，操作者均由登入身分取得；來源 read、版本詳情與比較不得成為跨件或跨專案任意查詢入口。未登入 401；沒有動作權限 403；非本人且無審核可見權或資源不存在時回 404（Admin 全權依既有規則）；非法轉換回 409 `template_suggestion.invalid_state`；同名沿用 409 `template.name_conflict`；不存在的目標回 404；系統不屬於所選類別、非法內容或原因回 422，沿用 `error.fields`。核准遇衝突時保持 PENDING、歷史及既有範本不變，UI 保留目標與草稿以便修正；並行核准只有一件成功，重送失敗請先重讀結果。

### 稽核與介面驗收

事件登記於 [audit-log 的建議事件](../audit-log/spec.md#template-suggestion-事件)，共用欄位與同交易規則依 ALG-R06；事件代碼由本節登記，不新增跨模組慣例。五種建議事件都保留來源專案脈絡，依 ALG-R24 標 project_scoped=true，AuditLog.project_id 取來源專案 UUID；審核發生在範本管理頁仍不抹掉其來源專案。另寫的既有 template_item.created 是全域範本事件，project_scoped=false、project_id 為空，不加關聯欄位。revised／submitted 依 ALG-R09 只記變更欄位；重送的修訂對應由不可變狀態歷程的 AuditLog.id 追溯，不在事件重複未變的 revision_id。提議／修訂／審核的完整內容讀本功能歷史 API，稽核事件以各版 ID 與雜湊追溯，避免把大量結構重複塞入事件。

| 事件代碼 | 什麼時候寫 | entity_type | project_scoped | before | after |
|---|---|---|---|---|---|
| `template_suggestion.revised` | 保存不同內容修訂 | `template_suggestion` | true | 原 revision_id、content_sha256 | 新 revision_id、content_sha256 |
| `template_suggestion.submitted` | 首次提出或退回後重送 | `template_suggestion` | true | 首次空值；重送只記 status=RETURNED | 首次記 proposer_id、來源專案／項目 ID、revision_id、content_sha256、status=PENDING；重送只記 status=PENDING |
| `template_suggestion.returned` | 管理者附原因退回 | `template_suggestion` | true | status=PENDING | status=RETURNED、review_id、reviewed_revision_id、reviewer_id、reason |
| `template_suggestion.approved` | 核准並建立新範本 | `template_suggestion` | true | status=PENDING | status=APPROVED、review_id、reviewed_revision_id、reviewer_id、template_id、category_id、system_id |
| `template_suggestion.withdrawn` | 本人撤回未核准件 | `template_suggestion` | true | status=PENDING／RETURNED | status=WITHDRAWN |

下列 AC 已由 0.6.x 任務 T15～T20 以真後端驗收；逐條證據見 [plan 的 T20 證據](plan.md#t20範本建議整合驗收證據807)。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| TPL-AC33 | 啟用與停用來源項目；來源專案編輯者、只有現場權限者、唯讀者、只有 template.manage 者、只有委派者及 Admin；各具／不具 inspection.use | 提出建議（建立即送審） | 只有當前可編輯來源者／Admin 成功；停用來源先恢復才可初次提出，未恢復時無新件；不要求 template.use；其餘拒絕且無新件或稽核；只有管理範本權不會取得專案提議資格 | TPL-R29、R36 |
| TPL-AC34 | 來源項目含多項次、標準、實測欄位、照片需求，另有現場值／照片／Task 引用 | 建立即送審後修改／刪除來源；另控制複製與刪除先後 | 待審內容只含當時完整結構且保持不變，無現場資料；原項目不因建議改動；複製先到得到完整快照，刪除先到回 404、不產生空件 | TPL-R29、R30 |
| TPL-AC35 | 待審、退回、已核准、已撤回各一件；本人與審核者 | 走完全部合法路徑，直接 PATCH status 與呼叫其他非法動作；退回後保存新修訂並重送兩次以上 | 僅合法路徑成功；重送沿用同一件、不限次數，未修改的退回件不能重送；撤回保留歷史，終止件不能再修改、核准或撤回 | TPL-R31、R32 |
| TPL-AC36 | 同件第 1 版被退回附原因，提議人第 2 版重送，管理者改第 3 版後核准 | 分別以本人與管理者讀歷程，管理者比較前後兩版 1／2 及 2／3，另請求非相鄰 1／3 版；嘗試覆寫舊版 | 非相鄰比較回 422；三版完整內容、各自編輯者／時間、各次狀態、退回原因與審核人不可覆寫；核准指向第 3 版；對照顯示項次／欄位的新增、刪除、修改、重排；不是正式範本版本表 | TPL-R30、R32、R33 |
| TPL-AC37 | 已核准／退回／待審各件；具 template.manage 的非專案成員、只有 template.use 者、只有委派者 | 各讀管理清單、修改待審件、退回／核准；原因留白或超長 | 管理權者可審核曾送審件且不取得來源專案寫入權，其他人拒絕；退回必須保存合法原因，422 保留 PENDING，不產生審核或成功事件 | TPL-R32、R33、R36 |
| TPL-AC38 | 待審件、兩個目標系統；其中含正規化同名項目，另有不存在／不屬所選分類的系統 | 選目標核准；衝突後改修訂名稱或改選目標，再核准 | 沿用 trim／casefold、256 字元、結構與配號規則；衝突 409、錯誤目標 404／422，原範本與待審件不變；成功只新增一項，與審核版本一致、保存建議到範本的關聯；日後範本改名／刪除不改寫核准時內容與目的地名稱快照、不刪建議歷程 | TPL-R33 |
| TPL-AC39 | 多位審核者與提議人並行；另外在建立範本、寫審核或寫第二筆稽核時注入失敗 | 競爭核准／撤回／保存新修訂，或使用過期 expected 欄位 | 只有一個匹配目前狀態／修訂的動作成功，其他 409；同件最多一個新範本；任一步失敗時新範本、狀態、審核、版本指標及稽核一起回滾 | TPL-R31、R33、R35 |
| TPL-AC40 | 所有狀態各多件，另有從未提議的使用者；管理清單分頁及搜尋，提議人甲乙 | 開範本頁與自己的建議清單，依序送審、退回、重送、核准、撤回 | 「待審建議（N）」只計全部 PENDING 件且不受分頁／搜尋影響；動作後刷新數量；甲只能看甲的結果與各版，管理者可看所有已提出件完整歷程；settings 區塊只對曾提議者顯示，專案連結依編輯權顯示且 N 是本人該專案所有狀態件數，兩者不依 template.use；Field 首頁與全域導覽無新增入口；沒有額外通知或通知 API | TPL-R34、R36 |
| TPL-AC41 | 本人失去來源專案編輯權；非本人且沒有管理權；其他件的修訂 ID | 讀本人歷史、撤回、修改／重送；跨件讀詳情與比較 | 本人仍可讀自己歷史／撤回，修改與重送拒絕；無權者與跨件修訂不洩漏內容；來源及舊版不能經請求中的身分欄位或任意 status 被冒用／改寫 | TPL-R29、R32、R36 |
| TPL-AC42 | 每種成功建議動作、無變更保存、被拒絕及故障回滾；桌面與 360px、鍵盤 | 查事件；以真後端完成提議、退回改版、比較、修改後核准與撤回，測同名／422 | 五種事件欄位符合目錄，建議事件均填來源 project_id，revised／submitted 無未變欄位，核准另有既有形狀的 template_item.created（project_id 空值、不新增 suggestion_id／revision_id），關聯僅由 template_suggestion.approved 的 template_id 追溯且同交易；無變更／失敗無成功事件。UI 有對象與影響、事前確認、欄位錯誤、草稿保留，完整流程與個人歷史可用鍵盤及手機完成 | TPL-R32～R36 |
| TPL-AC43 | 一件已核准建議及由該修訂建立的獨立範本，來源專案項目尚在且可修改／刪除 | 核准後先修改再刪除來源專案項目，讀回已入庫範本、已核准件與全部歷程 | 範本結構與核准件的受審版本／狀態／原因／審核人／目的地快照不變，歷程仍可追溯；不因來源改刪更動或刪除已入庫範本或建議 | TPL-R30、R32、R33 |



### 專案自建來源驗收（#1065）

| ID | 前提 | 操作 | 預期 | 對應需求 |
|---|---|---|---|---|
| TPL-AC44 | 依 IP-R34 建立、四個來源欄位為空的啟用項目；內業及範本管理者 | 內業提議加入範本庫；管理者存為範本，並於另一目標核准提議 | 沿用既有授權及名稱／結構規則；存出與核准的範本內容等同專案項目（識別碼各自獨立），不要求範本來源非空；原項目來源與內容不變 | TPL-R01、TPL-R08、TPL-R26、TPL-R29～TPL-R36、IP-R34 |

## 變更紀錄

- 範圍變更（負責人指示，#1065）：TPL-R08 的來源必填限定套用項目，TPL-R24 納入直接建立驗證；新增 TPL-AC44 驗證空來源項目的存為範本與建議入庫。依 [#1065 內文](https://github.com/speko-tw/inspect-flow/issues/1065) 在同一 PR 先提交規格再實作。

- 範圍變更（負責人直接指示，#434）：存為範本支援可選名稱，更新 TPL-R23、TPL-R26、TPL-AC22 與 TPL-AC29；省略名稱沿用來源，稽核記錄最終名稱 — [#434](https://github.com/speko-tw/inspect-flow/issues/434)
- 意圖變更跟進（負責人裁定，[#551](https://github.com/speko-tw/inspect-flow/issues/551)）：「不包含」中的檢查層級與檢查者說明改為由專案的本公司角色決定、任務建立時固定、檢查人員取身分快照（KD-51），不再指向 `inspection-planning`；行為與範圍不變 — [#551](https://github.com/speko-tw/inspect-flow/issues/551)
- TPL-R20～TPL-R22、TPL-AC18～TPL-AC20：依負責人試用回饋補充實測欄位名稱預填與項次卡手風琴行為；細節為規格設計（非負責人裁定）— [#444](https://github.com/speko-tw/inspect-flow/issues/444)。
- TPL-R23、TPL-AC21～TPL-AC22：依 #429 核可原型補充專案套用與存為範本流程；介面細節為規格設計（非負責人裁定）。
- 規格澄清（#705）：TPL-R23、TPL-AC21～TPL-AC23 改用 `/projects/{id}/inspection-items/templates`；舊 `/admin/projects/{id}/inspection-items/templates` 與 `/admin/projects/{id}/templates` 回 404、不轉址。
- 範圍變更（負責人試用回饋，#666，2026-10-15）：全數已套用時改為只顯示一句說明並停用套用；409 訊息使用「」— [#666](https://github.com/speko-tw/inspect-flow/issues/666)
- 規格澄清（#728）：`GET /projects` 授權條件統一引用 domain-model 專案管理 API — [#728](https://github.com/speko-tw/inspect-flow/issues/728)
- TPL-R22／TPL-AC20：依第 3 輪審查明確手風琴展開狀態轉移與輸入期間的穩定性 — [PR #453 第 3 輪審查](https://github.com/speko-tw/inspect-flow/pull/453#pullrequestreview-5411083162)。
- 規格澄清（#807）：TPL-AC33～AC43 的驗收證據指向計畫的 T20 證據表；需求、範圍與行為不變 — [#807](https://github.com/speko-tw/inspect-flow/issues/807)
- 對齊 #375 路線圖，將 Report Delivery 更新為 P8，並將範本建議、審核與核准流程更新為 0.6.x — [#375](https://github.com/speko-tw/inspect-flow/issues/375)

- 單位規則的意圖已由 [#332](https://github.com/speko-tw/inspect-flow/issues/332)／[PR #333](https://github.com/speko-tw/inspect-flow/pull/333) 記錄（KD-54 已合併；原始來源為負責人[#76 留言](https://github.com/speko-tw/inspect-flow/issues/76#issuecomment-5965931420)）。本規格依此將數值標準綁定一個數字欄位，並在 TPL-Q8 定案具體欄位關聯；單位換算仍由現場處理且不在本規格範圍。
- TPL-Q1～TPL-Q4、TPL-Q6～TPL-Q8 定案並凍結規格；模板管理、API、資料模型與套用責任依本規格明確分界 — #110（PR #335 後續）。
- 登記範本管理員角色指派／收回的稽核事件代碼與欄位，並引用 `audit-log` 事件目錄 — [#325](https://github.com/speko-tw/inspect-flow/issues/325)
- 澄清範本庫 Admin 讀取、整系統巢狀讀寫路徑、請求內實測欄位識別與驗證邊界 — [PR #345 第 1 輪審查](https://github.com/speko-tw/inspect-flow/pull/345#pullrequestreview-5401219325)。
- 範圍變更（負責人指示，#328）：有效但沒有查核項目的 system 套用回 HTTP 200 與空清單 — [#328 留言](https://github.com/speko-tw/inspect-flow/issues/328#issuecomment-5970915340)。
- 澄清專案查核項目列表的授權順序與不存在專案的回應，補足存成範本的結構複製與隔離驗收 — [PR #370 第 1 輪審查](https://github.com/speko-tw/inspect-flow/pull/370#pullrequestreview-5404213410)。
- TPL-R13～TPL-R14、TPL-AC11～TPL-AC12：依負責人裁定，範圍條件可擇一使用區間或標準值加誤差，同專案同名時整次拒絕套用並列出衝突項目 — [#313 留言](https://github.com/speko-tw/inspect-flow/issues/313#issuecomment-5974836112)、[#356](https://github.com/speko-tw/inspect-flow/issues/356)。
- #356 第 1 輪審查後，舊 `range` 列的空容許誤差轉為 `0`（視為精確值），避免新契約讀回後無法原樣儲存；舊版請求省略 `range_form` 時預設 `tolerance`，維持 T5 畫面的建立行為。這是相容性取捨；明填空形式仍回 422 — [PR #373 第 1 輪審查](https://github.com/speko-tw/inspect-flow/pull/373#pullrequestreview-5404511885)。
- #356 第 2 輪審查後，省略 `range_form` 的舊版 `range` 請求若容許誤差為空，也補 `0`；明填 `tolerance` 形式仍要求非空誤差，與資料遷移的取捨一致 — [PR #373 第 2 輪審查](https://github.com/speko-tw/inspect-flow/pull/373#pullrequestreview-5404582144)。
- 澄清 TPL-AC07：本規格驗收範本端的必填照片需求、最低數量、無上限、照片類型及沒有總覽照片需求欄位；現場照片覆蓋、跨項次共用與總覽照選拍行為移交 P6 `field-evidence` — [#105 留言](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-5977919739)。
- Admin 亦可管理範本庫並跨專案瀏覽、存成範本；一般專案成員（含專案管理者）仍不得寫入範本或跨專案瀏覽 — [#387](https://github.com/speko-tw/inspect-flow/issues/387)。
- 範本管理頁改採階層清單與詳情、單頁分段查核項目編輯、欄位錯誤定位及單項範本 CRUD；數值單位輸入維持在綁定欄位 — [#427 定案留言](https://github.com/speko-tw/inspect-flow/issues/427#issuecomment-5981195507)。
- TPL-R19、TPL-AC17：#427 第 1 輪審查確認實測欄位必須依使用者排列穩定讀回；既有欄位以原 `created_at`、`id` 順序回填。
- TPL-R19 的排序需求屬規格設計（非負責人裁定），為 #427 審查中發現的缺陷修正；TPL-AC17 增列含資料 upgrade、downgrade、再 upgrade 遷移測試 — [PR #441 第 2 輪審查](https://github.com/speko-tw/inspect-flow/pull/441#pullrequestreview-5407786064)。
- 規格澄清（規格設計，非負責人裁定，#462）：範本與專案項目列表、範本詳情改以批次載入項次子資料，查詢數不隨項目數成長；請求欄位加長度與筆數上限。定為規格澄清，因為合法輸入的行為不變，上限都高於業務上限數倍，只是提早拒絕原本就不合理的超大請求 — [#462 盤點](https://github.com/speko-tw/inspect-flow/issues/462#issuecomment-5995612083)
- 規格澄清（規格設計，非負責人裁定，#464）：TPL-R07、TPL-AC07 由「每個項次至少一筆照片需求」改為「恰好一筆，多送一筆回 422」，專案查核項目 PATCH 也套用同一套結構驗證（重複 `sequence` 等改回 422）。理由：依 KD-50 張數用 `min_count` 表達，UI 與快照表原本就是每個項次一筆，照正常操作的行為不變；多筆照片需求只能由直接呼叫 API 寫入，且會讓之後建立任務、恢復任務與修改被草稿任務使用的項目回 500。升級時既有的重複照片需求會合併為最大張數 — [#464](https://github.com/speko-tw/inspect-flow/issues/464)
- 範圍變更（負責人指示，#482）：套用頁「存為範本」只依登入本體的 `has_template_access`（#484 已提供）顯示，缺值視為不允許，非管理者改讀 `GET /me/projects`；不新增端點。修改頁數值標準改用範本編輯器的格式化函式，修正區間形式顯示「未指定」；新增 TPL-AC23～TPL-AC24 — [#482 負責人指示](https://github.com/speko-tw/inspect-flow/issues/482#issuecomment-6013263921)
- 規格澄清（規格設計，非負責人裁定，#492）：類別回應新增 `system_count`、系統回應新增 `item_count`，讓範本樹在子層尚未載入時也能顯示每個節點的數量。只新增回應欄位，既有欄位與行為不變 — [#492](https://github.com/speko-tw/inspect-flow/issues/492)。
- 規格澄清（規格設計，非負責人裁定，#486）：TPL-AC24 涵蓋範本編輯器、專案查核項目修改、套用預覽及現場任務詳情；單側條件有容許誤差時顯示「± 誤差」，編輯器不完整區間草稿顯示「標準未設定」，文字標準顯示原文。
- 意圖變更跟進（負責人裁定，[#538](https://github.com/speko-tw/inspect-flow/issues/538)，意圖變更見 KD-69，裁定留言：[問題 1～5](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081228914)、[補充裁定 6～9](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081327833)）：TPL-R09 改為範本模組權限（`template.manage`、`template.use`、委派），`template_admin` 與 `SystemRoleAssignment` 僅過渡期保留，改造時逐人轉換且不得失去權限；介面表補正式存取層級說明；TPL-Q2 標過渡期；新增 TPL-AC25；過渡期行為不變；`GET /projects` 正式條件與跨專案瀏覽只限存成範本為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 規格澄清（依負責人對 #579 的裁定）：TPL-R09、TPL-AC25 明定歷史上持有 `template_admin` 的外部協作人員只保留 `template.use`、不取得 `template.manage`；內部人員仍符合轉換不失去有效權限。依 [#538 規則 25.3](https://github.com/speko-tw/inspect-flow/issues/538) 與已合併 [PR #612](https://github.com/speko-tw/inspect-flow/pull/612) — [#579](https://github.com/speko-tw/inspect-flow/issues/579)
- 範圍變更（#432）：新增 TPL-R24、TPL-AC26～TPL-AC27，範本庫寫入與專案查核項目 PATCH 的結構驗證 422 回可選的 `error.fields`；TPL-R18、TPL-AC16 改為有 `fields` 時顯示在欄位旁並聚焦，沒有時維持一般提示；`error.code` 與 `error.details` 語意不變 — [#432](https://github.com/speko-tw/inspect-flow/issues/432)
- 規格澄清（[#542](https://github.com/speko-tw/inspect-flow/issues/542)）：intents 整併後，已裁定的 OQ／G 與被取代的 KD 引用改指新位置，開工門檻比對改列仍擋門檻的 G-06、G-07 與已併入決策的原門檻項目；只改引用與依據欄，不改需求、驗收條件與狀態 — [#542](https://github.com/speko-tw/inspect-flow/issues/542)

- 範圍變更（負責人直接指示，#435）：新增 TPL-R27、TPL-AC30，落實專案項目刪除與改名裁定；依 `docs/specs/README.md` 的負責人例外於同一分支落地。來源：[負責人裁定（#435，2026-10-22）](https://github.com/speko-tw/inspect-flow/issues/435)。本工作單禁止開 PR 與留言，PR 永久連結在後續整合流程補登。

- 審查修正（#435，W-P1c）：純改名預設與草稿例外依 ADM-R28／AC27；其他修改保持明確選擇；修正刪除提示、舊同名未改名的更正，以及存為範本來源共享鎖。來源：[協調者更正與補充（#435，2026-10-22）](https://github.com/speko-tw/inspect-flow/issues/435)。

- 兩頁共用欄位檢查，一律要求容許誤差非負、區間界限必填 — [#723](https://github.com/speko-tw/inspect-flow/issues/723)

- 規格澄清（#727）：TPL-R26 補明存為範本依目標系統最大序號接續配號，空系統從 1 開始。
- 範圍變更（負責人指示，#734）：TPL-R27／TPL-AC30 增加可編輯者專案查核項目列表的 `task_count`（唯讀者回 `null` 且不聚合）及使用中刪除阻擋行為；TPL-R23／新增 TPL-AC31 增加範本頁跨專案存為範本流程，沿用既有 `template.manage` 權限，不擴張專案動作權限 — https://github.com/speko-tw/inspect-flow/issues/734#issuecomment-6385278650

- 規格澄清（負責人試用回饋 #734，W-734R）：TPL-R17、TPL-AC09、TPL-R23、TPL-AC22、TPL-AC31 補明發版前重測行為，依 [#734](https://github.com/speko-tw/inspect-flow/issues/734) 同步實作與驗收。

- 規格澄清（#734，第 2 輪審查）：補齊穩定欄位錯誤、就近聚焦與單次存檔提示的 R／AC。

- 範圍變更（負責人指示，#717）：TPL-R27 改引用停用規則，新增 TPL-R28、TPL-AC32；細節為規格設計（非負責人裁定）。來源：[負責人指示（#717）](https://github.com/speko-tw/inspect-flow/issues/717)；[實作細節](https://github.com/speko-tw/inspect-flow/issues/717#issuecomment-6397735011)，細節為規格設計（非負責人裁定）。

- 規格澄清（#742）：TPL-R27、TPL-AC30 的 `task_count` 只對 Admin 與同時具 `inspection.use`、`project_inspection_item.edit` 權限者回傳數字，其他讀取者回 `null` 且不執行引用聚合，與刪除操作的授權一致 — [#742](https://github.com/speko-tw/inspect-flow/issues/742)

- 規格澄清（#728）：TPL-AC29 補上新序號為目標系統最大序號加 1，空系統從 1 開始。

- 規格澄清（#779）：從專案存為範本的名稱欄位顯示必填標記，缺值提示緊鄰欄位；建立帳號精靈的專案選項使用「代碼／名稱」。

- 範圍變更（負責人裁定，#314）：補齊 0.6.x 範本建議流程：新增 TPL-R29～R36、TPL-AC33～AC42，涵蓋專案編輯者提議、獨立結構快照、不另通知、管理權者審核、不可覆寫各版與原因、重送／撤回、核准入庫及稽核；狀態名稱、資料表、API 與交易為規格設計，不建立 Template Version。依據：[提議／不另通知](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231392325)、[版本／重送／撤回](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)、[0.6.x](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-5977799701)、[權限用語](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6084599859)；來源 issue 內文另明定可修改後核准或附原因退回與留存提議／核准紀錄。

- 第 2 輪範圍變更修正（負責人裁定，#314）：提出時直接複製成待審件，修訂歷程從首次送審開始；移除額外草擬狀態及 created 事件。個人清單依 ADM-R50 放 `/settings` 的既有提議人區塊，專案項目頁依編輯權連入，不改全域／Field 導覽；revised／submitted 只列變更欄位，新建範本事件形狀不變，建議關聯只記 approved。補 TPL-AC43 以驗證核准後來源改刪仍不影響範本與核准件；退回須新修訂與來源隔離理由為規格設計，對照範圍依裁定限前後兩版。依 [docs/specs/README.md 負責人直接指示例外](../README.md#change)，以[「0.6.x 開工時寫進 template-system 規格」裁定留言](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)為依據，在同一 PR 落地本次意圖、規格與計畫；本工作單只 commit／push，不開 PR／留言。
- 意圖變更跟進（負責人裁定，#314）：KD-49 僅記錄已裁定的 0.6.x 範本建議權限、回饋與歷程原則，具體狀態／API／資料設計留在本規格；依據：[版本](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-5977799701)、[用語](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6084599859)、[提議與不另通知](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231392325)、[版本留存與重送](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)。維持已凍結規格狀態；新增 glossary 詞條須另取得負責人同意，本次不新增。

- 規格澄清（#314，整合 v0.5.2 main）：保留 #717 已使用的 TPL-R28／TPL-AC32，將本節建議規則順延為 TPL-R29～R36、TPL-AC33～AC43；同步計畫、稽核、狀態責任與索引引用。行為與驗收內容不變；KD-49 沿用 #765 的唯讀範本 API 與專案內入口說明，保留既有停用、名稱衝突及稽核契約。

- 規格澄清（負責人核可原型，#805）：TPL-R34 對齊專案捷徑直接開本人本案清單、依進入來源返回專案或設定、N 為 0 仍可進入空白狀態；設定頁保留另一入口，不改權限、計數範圍或全域導覽。依據：[負責人核可與調整指示](https://github.com/speko-tw/inspect-flow/issues/805#issuecomment-6541910039)。

- 規格澄清（#806）：依已核可 T18 步驟 21 對齊管理清單的最近送審時間排序與 cursor，明列 ALL／q 查詢；本人清單維持建立時間排序。主件摘要補最新名稱、最後編輯者及最近送審時間，修訂／審核／歷程只在原有可見範圍投影目前人員顯示名稱；不授予查詢全域帳號或來源專案的能力，不改不可變內容與操作者 ID。HTTP 回應沿用 content、reviews、transitions，畫面事件由前端對照 review_id 衍生。
