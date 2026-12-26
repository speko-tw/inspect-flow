# 狀態機（State Machines）

**代碼**：`STM`　**Phase**：P4、P6、P7、P8　**狀態**：部分凍結
**前置規格**：[domain-model](../domain-model/spec.md)、[api-conventions](../api-conventions/spec.md)
**引用意圖**：[PR-01](../../intents/02-principles.md#pr-01)、[PR-04](../../intents/02-principles.md#pr-04)、[PR-05](../../intents/02-principles.md#pr-05)、[PR-06](../../intents/02-principles.md#pr-06)、[PR-15](../../intents/02-principles.md#pr-15)、[PR-16](../../intents/02-principles.md#pr-16)、[KD-03](../../intents/03-decisions-and-stack.md#kd-03)、[KD-24](../../intents/03-decisions-and-stack.md#kd-24)、[KD-25](../../intents/03-decisions-and-stack.md#kd-25)、[KD-26](../../intents/03-decisions-and-stack.md#kd-26)、[KD-27](../../intents/03-decisions-and-stack.md#kd-27)、[KD-29](../../intents/03-decisions-and-stack.md#kd-29)、[KD-42](../../intents/03-decisions-and-stack.md#kd-42)、[KD-53](../../intents/03-decisions-and-stack.md#kd-53)、[KD-54](../../intents/03-decisions-and-stack.md#kd-54)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-57](../../intents/03-decisions-and-stack.md#kd-57)、[KD-78](../../intents/03-decisions-and-stack.md#kd-78)、[KD-82](../../intents/03-decisions-and-stack.md#kd-82)、[KD-87](../../intents/03-decisions-and-stack.md#kd-87)、[KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-62](../../intents/03-decisions-and-stack.md#kd-62)、[KD-63](../../intents/03-decisions-and-stack.md#kd-63)、[KD-64](../../intents/03-decisions-and-stack.md#kd-64)、[KD-65](../../intents/03-decisions-and-stack.md#kd-65)
**被擋議題**：無；Report 產製狀態及快照由 [`report-delivery`](../report-delivery/spec.md) 定義
**凍結範圍**：查驗單（Task）的 STM-R01、R03～R06、R09～R11、R13～R15、R18 與 STM-AC01、AC03、AC05、AC08～AC15（v0.8.0 已取消計畫層，Plan 相關條文與 AC 撤回）；Project 生命週期 STM-R19／STM-AC16 依 #1076 新裁定於本規格 PR 合併後納入；Evidence／Report 其他狀態需求與 AC 維持草稿。

## 目的

定義 `Inspection Task`（查驗單）、`Evidence` 與 `Report` 的狀態和轉換邊界，讓後端能一致地驗證業務動作並保留可追溯紀錄（依據：架構基準 §18、§20.6–20.8、§20.17；[PR-16](../../intents/02-principles.md#pr-16)）。查驗單的狀態行為依部分凍結規則凍結（v0.8.0 起不再有 Plan，查驗單直接屬於專案，見 [`inspection-sheet`](../inspection-sheet/spec.md) SHT-R01）；Evidence 政策依 KD-61～KD-64 已決定，但 Evidence 的需求與 AC 仍維持草稿；Report 產製狀態與快照由 [`report-delivery`](../report-delivery/spec.md) 負責，本規格不重複定義。

## 範圍

**包含**：

- `Inspection Task` 的已裁定狀態轉換及明確標示的規格設計；Evidence 狀態整理草稿；Report 狀態由 `report-delivery` 負責。Evidence 的照片流程與刪除／保留政策依 KD-61～KD-64 已決定，狀態整理及本規格凍結範圍仍維持草稿。
- 狀態轉換由後端 Service 層控制的介面邊界。
- Task 與 Evidence 的狀態關係；Report 產製狀態與快照只引用 [`report-delivery`](../report-delivery/spec.md)，不在本規格重述。Evidence 已決定的照片與刪除政策見 KD-61～KD-64。

**不包含**：

- 0.6.x `Template Suggestion` 的待審／退回／核准／撤回狀態由 [template-system 專節](../template-system/spec.md#template-suggestions)負責（TPL-R31、AC35）；它是獨立待審件，不是 Inspection Template 的狀態或版本，不改 STM-R06，也不擴大本規格凍結範圍。依據：[負責人 #314 裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)。

- 實體欄位、關聯與完整資料模型（由 [domain-model](../domain-model/spec.md) 負責）。
- API 的共通格式（由 [api-conventions](../api-conventions/spec.md) 負責）。
- 查驗單的建立、開單、指派、派出、作廢、刪除與恢復的操作契約、動作矩陣與權限碼（由 [`inspection-sheet`](../inspection-sheet/spec.md) 負責）；本規格只定義狀態與轉換的邊界。
- 證據上傳、刪除 API、保留期限及實體刪除政策（政策已由 [KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-62](../../intents/03-decisions-and-stack.md#kd-62) 決定；相關功能由 0.6.x [`field-evidence`](../field-evidence/spec.md) 規格負責，本規格不判定 Evidence 是否可凍結）。
- 報告欄位、版次、產製狀態與快照（由 [`report-delivery`](../report-delivery/spec.md) 負責）。

## 使用情境

- 查驗單由草稿經派出、開始到完成；除草稿外的未完成單與已完成單都得作廢，作廢後得恢復；有沒有紀錄決定能不能刪除（[KD-87](../../intents/03-decisions-and-stack.md#kd-87)）。
- 同專案具現場查核權限的成員可開始、完成查驗單並提交查核資料；完成後可更正實測值、文字、不適用原因、照片說明與基本資料，判定與嚴重度不可更正，要改就作廢後「照這張再開」。
- 專案檢查表被修改時，已完成的查驗單一律不動；未完成的單由使用者選擇是否一起更新，標準或記錄方式有變的檢查項目沿用「是否重新查核」確認，選「要」時該項舊結果標為「舊結果（標準已變更）」並需重填；呈現與快照依 `report-delivery` RPT-R02、RPT-R03、RPT-R12。
- 具報告產製／核發權限代碼的使用者產製及核發報告；產製失敗時可辨認失敗並依裁定流程重試，已核發版次不被後續異動覆蓋。
- 使用者透過明確的業務動作要求狀態轉換，後端拒絕不合法的轉換。

## 需求

本表「建議」代表依業界常見做法提出、非負責人裁定；理由列於狀態表或待決題。未經裁定的建議不能當成業務規則實作。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| STM-R01 | `Inspection Task` 的狀態轉換必須由後端 Service 層驗證；用戶端不得直接寫入任意狀態值。Evidence 與 Report 的同項需求仍屬草稿。 | 必須 | [PR-01](../../intents/02-principles.md#pr-01)、[PR-16](../../intents/02-principles.md#pr-16)；架構基準 §18 |
| STM-R02 | 撤回（v0.8.0 取消查核計畫層）：Plan 狀態推導、草稿阻擋計畫完成與計畫自動完成不再存在，查驗單的狀態只描述單自己的進度，見 SHT-R01、SHT-R40。編號保留，不重複使用。 | 撤回 | [KD-82](../../intents/03-decisions-and-stack.md#kd-82)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56) |
| STM-R03 | 已完成的 `Inspection Task` 得由查核人員以上更正實測值、文字、不適用原因與照片說明；基本資料更正限專案工程師以上（分項名稱、位置、進場日、送貨單號、數量、實際檢查日）；原因必須填、舊值必須保留，更正不得令查驗單離開完成狀態。判定與嚴重度不得更正；要改就作廢後「照這張再開」（只帶基本資料，不帶結果與照片）。欄位、端點與紀錄見 SHT-R46、SHT-R47。 | 必須 | [KD-42](../../intents/03-decisions-and-stack.md#kd-42)；[PR-08](../../intents/02-principles.md#pr-08) |
| STM-R04 | 修改專案檢查表並存檔時，已完成的查驗單必須一律不動；未完成（`DRAFT`、`PENDING`、`IN_PROGRESS`）的單由使用者選擇是否一起更新，已作廢的單不在更新範圍、恢復時不重算。一起更新時，逐個檢查項目的變動分類、哪些可選擇保留、哪些一律重新查核，以及舊結果、照片與暫存草稿的處理，**一律依 SHT-R48**。系統必須記錄操作者、時間與選擇。 | 必須 | [KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[PR-04](../../intents/02-principles.md#pr-04) |
| STM-R05 | 上述「不要」重新查核、或只改文字的檢查項目，使用該項次的未完成單只更正快照文字，不改結果、照片或狀態；已完成單與已作廢單不受影響。系統須記錄誰、何時、改了什麼。 | 必須 | [KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[PR-04](../../intents/02-principles.md#pr-04) |
| STM-R06 | 建立查驗單時必須固定當時需求為 `Task Requirement Snapshot`；`Inspection Template` 不設版本狀態機。KD-55 所述的文字更正與「一起更新」是明確例外，已完成單永不更新。 | 必須 | [PR-04](../../intents/02-principles.md#pr-04)、[KD-03](../../intents/03-decisions-and-stack.md#kd-03)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55) |
| STM-R07 | Report 欄位、狀態、快照、核發及版本取代由 `report-delivery` RPT-R11～RPT-R20 負責；本規格保留本列作歷史交接錨點，不重複定義。 | 交接引用 | [KD-57](../../intents/03-decisions-and-stack.md#kd-57)、[KD-75](../../intents/03-decisions-and-stack.md#kd-75)、[report-delivery](../report-delivery/spec.md) |
| STM-R08 | Report 產製失敗、重試與產製嘗試紀錄由 `report-delivery` RPT-R11、RPT-R12 負責；本規格保留本列作歷史交接錨點。 | 交接引用 | [PR-15](../../intents/02-principles.md#pr-15)、[report-delivery](../report-delivery/spec.md) |
| STM-R09 | `Inspection Task` 各狀態的進入條件、允許動作及操作者範圍，須依本規格明確列出；未裁定的轉換標示為草稿，不得由技術提案推定。Evidence 與 Report 的同項整理亦屬草稿。 | 必須 | [KD-56](../../intents/03-decisions-and-stack.md#kd-56)；本規格之可追溯需求 |
| STM-R10 | Task 完成時，伺服器必須覆核完成條件；有待重填項目（舊結果已標示、尚無有效新結果）的查驗單不得完成。查核結果欄位驗證與寫入屬 0.7.x，由 [`completion-validation`](../completion-validation/spec.md) 定義。本規格不另設單位欄位或單位系統；項次設有數值標準時，對應實測欄位的單位須與數值標準相同，由系統自動帶入、不得另設，現場自行換算且單位換算不在本次範圍。實測欄位定義（型別、單位）屬 0.3.x，現場填值屬 0.7.x。不得依標準值自動判定結果。含「不符合」結果時，只要必要資料完整仍可完成，並於查驗單清單標示「有缺失」旗標（非狀態）；缺失與改善紀錄見 SHT-R74～R77。 | 完成時伺服器覆核、數值標準對應單位相同且由系統帶入不得另設：必須；其他依裁定與 0.7.x 範圍 | 負責人裁定：[同一留言](https://github.com/speko-tw/inspect-flow/issues/78#issuecomment-5967467998)、[KD-54](../../intents/03-decisions-and-stack.md#kd-54)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)；簡易改善追蹤排程由負責人裁定（#542，2026-10-13 確認），見 [KD-65](../../intents/03-decisions-and-stack.md#kd-65)；[PR-01](../../intents/02-principles.md#pr-01)、[KD-37](../../intents/03-decisions-and-stack.md#kd-37) |
| STM-R11 | 同專案且具現場查核權限的成員皆得開始與完成任務，指派僅供參考；系統必須記錄實際操作者，報告與稽核以實際查核人為準。 | 必須 | 負責人裁定：[SM-Q12 裁定](https://github.com/speko-tw/inspect-flow/issues/100#issuecomment-5968301878)；權限模型依負責人裁定（#538），見 [權限表](../../intents/07-permission-model.md#permission-table)、[KD-78](../../intents/03-decisions-and-stack.md#kd-78) |
| STM-R13 | 除草稿外，查驗單得作廢（API 路徑與事件沿用 `:cancel`、`inspection_task.cancelled`，畫面一律稱「作廢」）；作廢必須填原因，保留照片與結果。誰能刪除、作廢與恢復，依 KD-87 的矩陣，並由伺服器在鎖內重新判斷「有沒有紀錄」（結果含已失效者、暫存草稿、照片含軟刪除、缺失與改善、更正任一即有；只按過開始不算）：已完成的單不可刪除，由專案經理作廢；進行中且有紀錄的單不可刪除。被「現行已核發」報告收錄的單不可作廢。矩陣、權限碼與錯誤碼見 SHT-R40～R45。 | 必須 | [KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-87](../../intents/03-decisions-and-stack.md#kd-87) |
| STM-R14 | 已作廢的查驗單得恢復到作廢前狀態，結果與照片不變、不要求恢復原因；權限依 KD-87（作廢前已完成者由專案經理，其餘由專案工程師）。 | 得；權限與原因屬規格設計 | [KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-87](../../intents/03-decisions-and-stack.md#kd-87) |
| STM-R15 | 草稿得由專案工程師刪除；已派出的單是否可刪除依「有沒有紀錄」與 KD-87 矩陣判定，有紀錄者只能作廢。 | 得 | [KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-87](../../intents/03-decisions-and-stack.md#kd-87) |
| STM-R16 | 撤回（v0.8.0 取消查核計畫層）：Plan 封存不再存在。專案結案或封存後，查驗資料唯讀、報告依 STM-R19 與 RPT-R25 處理，見 SHT-R55。編號保留，不重複使用。 | 撤回 | [KD-82](../../intents/03-decisions-and-stack.md#kd-82)、[KD-78](../../intents/03-decisions-and-stack.md#kd-78) |
| STM-R17 | 撤回（v0.8.0 取消查核計畫層）：Plan 狀態推導不再存在。編號保留，不重複使用。 | 撤回 | [KD-82](../../intents/03-decisions-and-stack.md#kd-82) |
| STM-R18 | 查驗單作廢期間，專案檢查表被修改時，作廢單不在「一起更新」的範圍；恢復後維持作廢前的快照與結果，不重算快照（SHT-R48、SHT-R49）。 | 必須 | [KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-87](../../intents/03-decisions-and-stack.md#kd-87) |
| STM-R19 | **0.9.x 改寫前，專案移出與刪除以 [KD-88](../../intents/03-decisions-and-stack.md#kd-88)、[KD-89](../../intents/03-decisions-and-stack.md#kd-89) 為準；本條的 30 天申請、保管人、正式銷毀不適用。** Project 由進行中轉為結案，再由結案轉為封存；結案鎖住查核資料，但報告依 RPT-R25 可產製與管理；封存後所有查核及報告寫入均被拒絕，只能查看、下載及重新打包既有成果。封存專案恢復至結案，結案專案重新開案至進行中，兩種操作均須填原因；兩者都取消待移出申請，內容變動也取消申請。一般移出申請提出後 30 天才可執行，完整封存包驗證、指定保管人及存放位置均為必要條件；#1105 上線前提示另存報告但不硬擋，上線後須先匯出，Admin 可填理由作報告匯出例外，此例外不得略過完整包與交接。測試／示範專案僅在提交時確認無已核發報告可直接刪除。正式銷毀另須保存期滿、無保全及核可；冷靜期不代表保存期。還原備份後須在重新上線前重套台帳。 | 必須 | [負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)；DOM-R43、DOM-R94～R95、RPT-R25 |

## 資料

- `Inspection Task`、`Evidence` 的屬性與關聯由 [domain-model](../domain-model/spec.md) 定義；本規格定義其狀態行為，`Report` 的欄位與狀態由 [report-delivery](../report-delivery/spec.md) 定義。
- 建立 `Inspection Task` 時保存 `Task Requirement Snapshot`；不得為 `Inspection Template` 新增版本實體或狀態（[PR-04](../../intents/02-principles.md#pr-04)、[KD-03](../../intents/03-decisions-and-stack.md#kd-03)）。
- `Evidence` 的照片流程依負責人裁定（#542，2026-10-13 確認）見 [KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-63](../../intents/03-decisions-and-stack.md#kd-63)、[KD-64](../../intents/03-decisions-and-stack.md#kd-64)，刪除與保留政策依同一授權見 [KD-62](../../intents/03-decisions-and-stack.md#kd-62)；本規格不判定 Evidence 狀態需求與 AC 是否可凍結。
- `Report` 作為持久化版本實體保存資料快照；具體快照與草稿重產設計見 [`report-delivery`](../report-delivery/spec.md) RPT-R12（[PR-06](../../intents/02-principles.md#pr-06)、[KD-75](../../intents/03-decisions-and-stack.md#kd-75)）。

**門檻比對**（依[部分凍結](../README.md#partial-freeze)規則 1，比對開工門檻內 G-07 部分裁定、Report 狀態決策 [KD-75](../../intents/03-decisions-and-stack.md#kd-75)，及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-61、KD-62）；結論只判斷是否阻擋本次 查驗單狀態行為凍結）：

| 議題 | 字面是否指到查驗單 | 結論 | 理由 |
|---|---|---|---|
| KD-36 | 是，點名 `Inspection Task` 與 `Task Requirement Snapshot` | 不阻擋本次 MVP 凍結 | MVP 已裁定不需要 interval；未決歸屬與快照只適用未來選用的自動切分功能。本次凍結範圍不含該功能；[KD-36](../../intents/03-decisions-and-stack.md#kd-36) 與[開工門檻](../../intents/05-open-questions.md#gate)已寫明 MVP 凍結範圍不需為 interval 保留欄位、未來歸屬另行裁定。 |
| KD-32 | 架構基準 §13.1 的儲存鍵範例路徑含 `task_id`（KD-32、PR-02） | 不相關 | 只以 Task ID 作證據儲存路徑的一段，不影響 Task 欄位、狀態或規則，適用只用 ID 引用例外；原圖模型已裁定。 |
| KD-61 | 否 | 不阻擋本次凍結 | 照片流程已由負責人裁定（#542，2026-10-13 確認），見 KD-61；不改變本次 查驗單狀態行為。 |
| KD-34 | 否 | 不相關 | KD-34 涉及 Evidence 核可機制，且已定不另設核可流程；不影響 查驗單狀態行為。 |
| KD-62 | 否 | 不阻擋本次凍結 | Evidence 刪除與保留政策已由負責人裁定（#542，2026-10-13 確認），見 KD-62；本表只判斷查驗單，Evidence 是否可凍結不在本次判定範圍。 |
| KD-75：Report 狀態 | 否 | 不阻擋本次凍結 | Report 狀態已由 `report-delivery` 定義，不改變 查驗單狀態行為。 |
| G-07（照片凍結已裁定；草稿邊界依規格設計） | 否 | 不阻擋本次凍結 | Report 快照與草稿更新由 report-delivery RPT-R12 定義，不改變 查驗單狀態行為。 |
| KD-54 | 是，提到任務完成判定 | 不阻擋本次凍結 | Result 語意與完成必要資料已由 KD-54 裁定；尚未定的 Defect／改善追蹤在 0.7.x，報告呈現不屬查驗單凍結範圍。 |

### 凍結範圍與阻擋議題

查驗單狀態行為依標頭所列需求與 AC 凍結。STM-AC07、Evidence／Report 的 STM-R07、STM-R08、STM-AC06，以及 Evidence／Report 表格、需求與議題段落均維持草稿；Report 狀態與快照已移交 `report-delivery`，本規格不承接其 AC。Evidence 的照片流程與刪除／保留政策已由 KD-61～KD-64 決定，但其需求與 AC 是否可凍結不在 #404 判定範圍。KD-36 規定未來選用的 interval 功能（歸屬與快照另行裁定）不在 MVP 範圍，不阻擋 MVP 狀態行為凍結。`inspection-sheet` 負責查驗單建立、開單、派出、作廢、刪除與現場可見性及操作契約；本規格負責狀態與轉換的邊界。資料模型仍由 `domain-model` 負責；查驗單、Task 項目關聯與 Snapshot 已由 DOM-R56～DOM-R57 凍結，本規格本次只凍結狀態行為。

## 狀態與轉換

查驗單表格列出來源已裁定的業務行為；狀態值與動作端點由 [`inspection-sheet`](../inspection-sheet/spec.md) 定義，本規格只留狀態圖與邊界。Evidence／Report 表格仍屬草稿提案。

### Inspection Task

查驗單建立後為草稿（`DRAFT`），派出後現場才看得到（`PENDING`）；開始後為 `IN_PROGRESS`，完成後為 `COMPLETED`。除草稿外都得作廢（`CANCELLED`，畫面稱「已作廢」），作廢得恢復到作廢前狀態。已完成的單不重開；完成後可更正實測值、文字、不適用原因、照片說明與基本資料，判定與嚴重度不可更正（KD-42），要改判就作廢後「照這張再開」。專案檢查表被修改時，已完成的單不動，未完成的單由使用者選擇是否一起更新（KD-55）。同專案具現場查核權限的成員皆可開始與完成，不限受指派者；系統記錄實際操作人，稽核與報告使用實際查核人（SM-Q12）。依據：[KD-42](../../intents/03-decisions-and-stack.md#kd-42)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-87](../../intents/03-decisions-and-stack.md#kd-87)、[#100 留言](https://github.com/speko-tw/inspect-flow/issues/100#issuecomment-5968301878)。

| 目前狀態 | 動作與後續狀態 | 觸發者 | 裁定／提案及說明 |
|---|---|---|---|
| 草稿 | 派出 → `PENDING`（未開始查核） | 專案工程師以上；由 SHT 定義 | 已裁定：派出必須有指派人，得批次派出；草稿現場看不到。 |
| `PENDING` | 開始查核 → `IN_PROGRESS` | 同專案具現場查核權限的成員 | 已裁定：不限受指派者；記錄實際操作者。 |
| `IN_PROGRESS` | 完成查核 → `COMPLETED` | 同專案具現場查核權限的成員 | 已裁定：完成時伺服器覆核並記錄實際操作者；必要資料完整即可完成，即使有「不符合」，清單標示「有缺失」。完成條件依 [`completion-validation`](../completion-validation/spec.md)（STM-R10）。 |
| `COMPLETED` | 更正基本資料 → `COMPLETED` | 專案工程師以上 | 已裁定：原因必填、舊值保留；判定與嚴重度不得更正（KD-42）。 |
| `PENDING`／`IN_PROGRESS`／`COMPLETED` | 作廢並填原因 → `CANCELLED` | 依 KD-87 矩陣：已完成由專案經理，其餘專案工程師 | 已裁定：保留照片與結果；被現行已核發報告收錄者不可作廢。 |
| `CANCELLED` | 恢復 → 作廢前狀態 | 依 KD-87：作廢前已完成由專案經理，其餘專案工程師 | 已裁定：不要求原因；結果不變。 |
| 草稿、或依矩陣可刪的單 | 刪除 → 不再存在 | 依 KD-87 矩陣 | 已裁定：有紀錄的單不可刪除，只能作廢；伺服器在鎖內重新判斷。 |
| 未完成的單 | 專案檢查表變更，使用者選擇「一起更新」 → 狀態不變 | 具檢查表管理權限者 | 已裁定：只改文字者保留結果；選擇與重填範圍依 SHT-R48（KD-55）。已完成與已作廢的單不動。 |

**規格設計（非負責人裁定）**：舊結果如何在資料上表示（`void_reason=STANDARD_CHANGED`）、「待重填」由「無有效結果且有舊結果」推導，見 SHT 的資料段與 `domain-model`。


### Evidence

MVP 的 Evidence 只收照片；照片保存現場版與內業版，不保存原圖或編輯中間圖（[KD-53](../../intents/03-decisions-and-stack.md#kd-53)、[PR-05](../../intents/02-principles.md#pr-05)）。照片流程依負責人裁定（#542，2026-10-13 確認）見 [KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-63](../../intents/03-decisions-and-stack.md#kd-63)，刪除與保留政策依同一授權見 [KD-62](../../intents/03-decisions-and-stack.md#kd-62)。Evidence 的需求、權限、API 與驗收條件由 [`field-evidence`](../field-evidence/spec.md)（FEV）定義；下表只摘要它對狀態的設計，已依該規格修訂，不在本規格另設需求編號，也不擴大本規格的凍結範圍。

| 階段／狀態 | 動作與後續階段 | 觸發者 | 說明 |
|---|---|---|---|
| 尚未保存 | 上傳現場版 → 已保存（同一請求同時產生初版內業版） | 具同專案查核人員以上角色的成員；Task 須為 `IN_PROGRESS` | 現場版由前端編修、壓縮後上傳；後端同一交易保存兩版，任一失敗則整筆不保存（FEV-R03、FEV-R06、FEV-R09）。 |
| 尚未保存 | 上傳失敗 → 仍未保存 | 用戶端 | 「上傳中」「失敗待重送」只存在於前端畫面，不是後端狀態；以同一冪等鍵自動重試 3 次後手動重送，後端對同鍵回傳原結果（FEV-R07、FEV-R08、[KD-63](../../intents/03-decisions-and-stack.md#kd-63)）。 |
| 已保存 | 修改註記與對應項次 → 已保存 | 拍照者或具 `evidence.manage` 者；Task 須為 `IN_PROGRESS` | 寫稽核事件（FEV-R05、FEV-R12、FEV-R14）。 |
| 已保存 | 內業編修內業版 → 已保存（更新同一張內業版） | 具 `evidence.manage` 者；Task 須為 `IN_PROGRESS` 或 `COMPLETED` | 由現場版依參數重新產生，不另增版本或中間檔（PR-05、FEV-R03）。完成後現場版與註記的更正依 KD-42 移至 0.7.x。 |
| 已保存 | 所屬檢查項目因檢查表修改被標為「舊結果（標準已變更）」（只發生在使用者選擇一起更新的未完成單，SHT-R48） | 系統 | 照片的標示範圍與處理見 FEV-R11；已完成與已作廢的單不在更新範圍，作廢單恢復時也不重算。 |
| 已保存 | 刪除 → 已刪除（軟刪除） | 仍具同專案查核人員以上角色的拍照者，或同專案工程師以上角色者；Task 完成前；未作廢；未被核發報告引用 | 檔案與記錄保留並寫稽核事件；任務完成後不可刪除，只能依 KD-42 修正（FEV-R10、[KD-62](../../intents/03-decisions-and-stack.md#kd-62)）。 |
| 已刪除、作廢 | 保留期限到期 | — | MVP 不做自動清除；保存期限依核定的使用單位保存政策，未明定時不得正式銷毀。 |

Evidence 沒有另設「核可」階段（[KD-34](../../intents/03-decisions-and-stack.md#kd-34)）。內業版在同一請求內產生，因此沒有後端的「內業版產製中／失敗」階段；若日後改為非同步產製，須補狀態並同步本規格（FEV-Q10）。MVP 不含非照片 Evidence（KD-53）。KD-55 作廢以項目為單位標記其結果與照片，保留並供內業查找，不另設整個 Task 的作廢狀態。

### Report

Report 的唯一欄位與狀態流程、草稿重產、核發及被取代版本由 [`report-delivery`](../report-delivery/spec.md) 的 RPT-R11～RPT-R20 定義，依 [KD-57](../../intents/03-decisions-and-stack.md#kd-57)、[KD-75](../../intents/03-decisions-and-stack.md#kd-75)、[PR-06](../../intents/02-principles.md#pr-06)。本規格的 STM-R07、STM-R08 與 STM-AC06 為歷史交接錨點，實作與驗收以 RPT 需求及 AC 為準。此分工不改變 Plan／Task 凍結範圍。

依 KD-55，Report 不使用被作廢查核項目的舊結果與照片；同一 Task 其他未作廢項目的結果與照片仍可用，已核發 Report 不受後續來源變動影響（[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[PR-06](../../intents/02-principles.md#pr-06)）。

## 介面

| 方法 | 路徑 | 用途 | 權限 |
|---|---|---|---|
| 業務動作 API | 由功能規格定義 | 請求開始、完成、取消、作廢、重試或核發等業務動作；不得以通用欄位更新任意狀態 | 依各功能規格及權限規格 |
| 後端 Service | 內部介面 | 驗證狀態轉換、轉換前條件及關聯資料一致性 | 由各功能規格定義 |

具體 endpoint 與權限待各功能規格定義；本表不表示所有列出的動作都已獲准實作。查驗單作廢及 Report 直接核發依本規格已記錄的負責人裁定。依據：[PR-01](../../intents/02-principles.md#pr-01)、[PR-16](../../intents/02-principles.md#pr-16)。

## 驗收條件

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| STM-AC01 | 查驗單有本規格已定義的業務動作 | 用戶端嘗試任意寫入狀態，或請求不合法轉換 | 後端拒絕；合法業務動作由 Service 層驗證後更新狀態 | STM-R01 |
| STM-AC02 | （撤回）Plan 狀態推導已隨計畫層撤回；查驗單狀態轉換驗收見 SHT-AC40～AC59 | — | — | STM-R02（撤回） |
| STM-AC03 | 查驗單已完成 | 專案工程師以上更正基本資料；另嘗試更正判定或嚴重度 | 基本資料更正成功，單仍為完成，查得到更正者、時間、原因與舊值；判定與嚴重度更正被拒，須作廢後重開 | STM-R03 |
| STM-AC04 | 專案檢查表被修改；有已完成單、進行中單（有結果）與草稿使用它 | 使用者選擇一起更新，並依 SHT-R48 的各類變動各做一次選擇 | 系統警告舊結果將成為「舊結果（標準已變更）」；已完成單不動；進行中單只被影響的項目舊結果標示並需重填（範圍依 SHT-R48），其他項目保留；有待重填項目的單不得完成 | STM-R04、STM-R10 |
| STM-AC05 | 專案檢查表被修改，且未完成單使用該檢查項目 | 使用者選擇不一起更新，或對標準有變的項目選「不要」重新查核 | 不一起更新：所有單不動；選「不要」：僅更正快照文字，結果、照片與狀態不變；更正可追溯 | STM-R05、STM-R06 |
| STM-AC06 | Report 已產製完成、正在產製或產製失敗 | 有權限者核發、產製成功／失敗，或以新版更正錯誤已核發內容 | 產製完成後可直接核發、不送審；錯誤已核發內容以新版取代，舊版保留並標示已取代；產製中／失敗狀態、快照與版次邊界依 report-delivery RPT-R11～RPT-R16 | STM-R07、STM-R08 |
| STM-AC07 | Evidence／Report 狀態或轉換尚未有來源裁定 | 規格審查或實作規劃時遇到該轉換 | 先列入對應待決題；不得把 Evidence／Report 草案提案當成核准的業務規則 | STM-R09 |
| STM-AC08 | 查驗單提交完成請求 | 後端覆核完成條件 | 伺服器覆核必要資料完整且沒有待重查項目；含「不符合」仍可完成，查驗單清單標示「有缺失」旗標（非狀態）。Result 欄位驗證、完成請求及完成條件依 [`completion-validation`](../completion-validation/spec.md) 定義；檢查項目設有數值標準時，對應實測欄位的單位須與數值標準相同，由系統自動帶入、不得另設（KD-54）；不得依標準值自動判定結果（KD-37） | STM-R10 |
| STM-AC09 | 任務已指派或未指派；操作者為同專案且具現場查核權限的成員 | 成員開始或完成查核 | 成員均可開始／完成；系統記錄實際操作者，稽核及後續報告歸屬使用實際查核人 | STM-R11 |
| STM-AC10 | 查驗單有已裁定的作廢、恢復與刪除動作 | 使用者作廢、恢復或刪除 | 依 KD-87 矩陣判斷：已完成單只能由專案經理作廢、不可刪除；有紀錄的單不可刪除；作廢必須填原因，恢復回到作廢前狀態 | STM-R13、STM-R14、STM-R15 |
| STM-AC11 | `PENDING`／`IN_PROGRESS`／`COMPLETED` 查驗單 | 具權限者作廢 | 單變為 `CANCELLED`，記錄原因、保留資料並顯示作廢紀錄；草稿作廢請求遭拒（只能刪除）；被現行已核發報告收錄者遭拒 | STM-R13 |
| STM-AC12 | 單為 `CANCELLED`，所屬專案未結案 | 具權限者恢復 | 單回到作廢前狀態，結果與照片不變、不要求恢復原因；權限依作廢前狀態（已完成：專案經理） | STM-R14 |
| STM-AC13 | （撤回）Plan 封存已隨計畫層撤回；專案結案與封存對查驗資料的限制見 STM-AC16 與 SHT-AC55 | — | — | STM-R16、STM-R17（撤回） |
| STM-AC14 | 單為草稿，或為進行中且無紀錄；另有進行中且有紀錄的單 | 具權限者刪除 | 草稿由專案工程師刪除成功；進行中無紀錄由專案經理刪除成功；有紀錄者刪除遭拒，須使用作廢 | STM-R15 |
| STM-AC15 | 單已作廢；作廢期間專案檢查表被修改並選擇一起更新未完成單 | 恢復該單 | 作廢單不在更新範圍；恢復後快照與結果維持作廢前內容 | STM-R18 |
| STM-AC16 | （**0.9.x 改寫前，專案移出與刪除以 [KD-88](../../intents/03-decisions-and-stack.md#kd-88)、[KD-89](../../intents/03-decisions-and-stack.md#kd-89) 為準；本條的 30 天申請、保管人、正式銷毀不適用。**）進行中、結案、封存專案；有報告草稿、有效／歷史核發版；一般移出申請、測試／示範專案及備份還原情境 | 逐項嘗試查核寫入、報告五種操作、恢復、內容變更、移出及銷毀；於 #1105 上線前後重跑匯出門檻；在服務啟動前執行台帳重套 | 結案只鎖查核寫入且報告依 RPT-R25 可操作；封存阻擋所有寫入；封存恢復至結案、結案重新開案至進行中，兩者均需原因並取消申請；一般移出從申請日起滿 30 天、完整包已驗證且已交接才成功；Admin 匯出例外只免除 #1105 匯出，不免除完整包／交接；測試／示範直刪只在提交時確認沒有已核發報告；保存期未定、未屆滿或有保全／未核可時正式銷毀被拒；備份重套完成前服務不上線 | STM-R19、DOM-R43、DOM-R94～R95、RPT-R25 |

STM-AC08 的結果欄位驗證與寫入由 `completion-validation` 負責；本規格只保留完成時伺服器覆核的介面責任。查驗單凍結範圍如標頭所列；STM-AC07 及 Evidence／Report 仍維持草稿並受各自議題阻擋。

## 議題紀錄

以下保留待決與已裁定議題的編號、錨點及處理結果。未裁定業務規則不作為已核准規則；技術設計提案已標示為「規格設計（非負責人裁定）」。

<a id="sm-q01"></a>
<a id="sm-q02"></a>
<a id="sm-q11"></a>
### SM-Q01／SM-Q02／SM-Q11（合併）：計畫狀態與啟動方式（已撤回）

- **撤回**：v0.8.0 取消查核計畫層（[KD-82](../../intents/03-decisions-and-stack.md#kd-82)），Plan 的自動進行、完成、取消與封存規則不再存在。Task 作廢、恢復與草稿的規則改依 [KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-87](../../intents/03-decisions-and-stack.md#kd-87)。
- **依據**：[KD-82](../../intents/03-decisions-and-stack.md#kd-82)；原裁定為 [#78 留言](https://github.com/speko-tw/inspect-flow/issues/78#issuecomment-5967467998)，已被取代。
- 原 SM-Q02 與 SM-Q11 併入本題；保留編號及錨點供舊引用定位（RG-M08）。

<a id="sm-q03"></a>
### SM-Q03：KD-55 項目作廢的狀態效果（已裁定，v0.8.0 改寫；資料表示為規格設計）

- **裁定**：不作廢整個查驗單，也不另建替代單。已完成的單一律不動；未完成的單由使用者選擇是否一起更新，標準有變且選「要」的檢查項目，其舊結果與照片標為「舊結果（標準已變更）」並需重填，同單其他項目保留；有待重填項目的單不得完成。依據 [KD-55](../../intents/03-decisions-and-stack.md#kd-55)。
- **規格設計（非負責人裁定）**：舊結果在資料上如何表示，由 `inspection-sheet` 與 `domain-model` 依各自責任定義。
- KD-62 的獨立 Evidence 刪除問題不受本題決定。

<a id="sm-q04"></a>
### SM-Q04：誰可作廢／恢復查驗單、允許哪些狀態？（已裁定，v0.8.0 改依 KD-87）

- **已裁定**：作廢必須填原因，保留照片與結果；得恢復到作廢前狀態。誰能刪除、作廢與恢復依 [KD-87](../../intents/03-decisions-and-stack.md#kd-87) 的矩陣（已完成單由專案經理作廢，不可刪除）。
- **依據**：[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-87](../../intents/03-decisions-and-stack.md#kd-87)；原裁定 [#103 留言](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5969654262) 的「已完成不可取消」已被取代。

<a id="sm-q05"></a>
### SM-Q05：已完成任務是否開放重開？（已裁定）

- **裁定**：已完成查驗單不重開。資料更正依 KD-42 維持完成；判定要改就作廢後「照這張再開」；檢查表被修改時已完成的單不動（KD-55）。
- **依據**：負責人裁定 [#78 留言](https://github.com/speko-tw/inspect-flow/issues/78#issuecomment-5967467998)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)；[KD-42](../../intents/03-decisions-and-stack.md#kd-42)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)。原 SM-Q05 選項題保留編號與錨點（RG-M08）。

<a id="sm-q06"></a>
### SM-Q06：任務完成失敗如何表示與重試？（規格設計，非負責人裁定）

- **規格設計**：採原選項 A，以單一資料庫交易寫入完成結果與狀態；任一步驟失敗時回復交易並維持原狀，不建立「完成失敗」狀態，顯示可修正錯誤後由使用者重試。這避免部分寫入造成狀態與結果不一致，符合後端覆核邊界（[PR-01](../../intents/02-principles.md#pr-01)、[PR-16](../../intents/02-principles.md#pr-16)）。
- 任務完成失敗採單一資料庫交易；含「不符合」仍可完成的裁定與必要資料條件見 STM-R10、SM-Q15。

<a id="sm-q07"></a>
### SM-Q07：Evidence 照片是否可獨立刪除，如何保留？（已決定）

- **裁定**：任務完成前，照片得由拍照者或內業軟刪除並寫稽核；任務完成後不可刪除，只能依 KD-42 修正；已被核發報告引用的照片不刪除；KD-55 作廢資料保留；MVP 不自動清除；保存期限依核定的使用單位保存政策，未明定時不得正式銷毀。依負責人裁定（#542，2026-10-13 確認），見 [KD-62](../../intents/03-decisions-and-stack.md#kd-62)。
- **已規格化**：權限代碼、API、具體狀態表示及各操作的驗收由 0.6.x [`field-evidence`](../field-evidence/spec.md)（FEV-R09～R14、FEV-AC12～AC18）定義。本條更新裁定狀態，不判定 Evidence 是否可凍結。
- 原選項不再作為待選方案；裁定由 KD-62 取代。

<a id="sm-q08"></a>
### SM-Q08：報告狀態清單如何整併？（已移至 report-delivery）

Report 狀態由 [`report-delivery`](../report-delivery/spec.md) RPT-R11～RPT-R20 定義，依 KD-75；舊候選狀態不再作為規格依據。

<a id="sm-q09"></a>
### SM-Q09：Report 快照及草稿更新（移至 report-delivery）

快照及草稿重產邊界依 [`report-delivery`](../report-delivery/spec.md) RPT-R12，含同一 Report 草稿實體、產製嘗試及同一快照產出 DOCX／PDF；此為規格設計，非負責人裁定。依 [KD-75](../../intents/03-decisions-and-stack.md#kd-75)、[PR-06](../../intents/02-principles.md#pr-06)。舊選項已不再適用。

<a id="sm-q10"></a>
### SM-Q10：Report 產製失敗如何重試？（移至 report-delivery）

失敗與重試依 [`report-delivery`](../report-delivery/spec.md) RPT-R11、RPT-R12、RPT-AC10，遵守 [PR-15](../../intents/02-principles.md#pr-15)。跨檔案復原細節依該規格與儲存契約制定。

<a id="sm-q12"></a>
### SM-Q12：誰能開始與完成 Inspection Task？（已裁定）

- **裁定**：選 B。同專案且具現場查核權限的成員皆得開始與完成任務；指派只是建議。系統必須記錄實際操作者（開始、完成等），報告與稽核以實際查核人為準。
- **依據**：負責人裁定 [#100 留言](https://github.com/speko-tw/inspect-flow/issues/100#issuecomment-5968301878)；角色與權限模型依負責人裁定（#538），見 [權限表](../../intents/07-permission-model.md#permission-table)、[KD-78](../../intents/03-decisions-and-stack.md#kd-78)，不寫固定職稱。原 SM-Q12 選項題保留錨點與編號（RG-M08）。

<a id="sm-q13"></a>
### SM-Q13：照片上傳、照片更正與內業版產製失敗怎麼處理？（規格設計，非負責人裁定）

- **適用範圍**：MVP 的 Evidence 只收照片（[KD-53](../../intents/03-decisions-and-stack.md#kd-53)）；非照片 Evidence 不在本題或本規格範圍。
- **規格設計**：上傳失敗由用戶端以同一冪等鍵自動重試後手動重送，後端失敗時不留記錄與孤兒檔；內業版於同一請求產生，沒有獨立的產製失敗階段（見 [`field-evidence`](../field-evidence/spec.md) FEV-R03、FEV-R06～R08）。照片更正依 KD-42：任務完成前，現場與內業依 [`field-evidence`](../field-evidence/spec.md) 修改註記與對應；完成後，內業版編修仍允許，現場版與註記的更正移至 0.7.x（FEV-Q3，內業版編修在完成後仍允許，待負責人確認）；保存規則仍依 PR-05，只保留現場版及內業版，不保留原圖或中間圖。理由是維持裁定權限與既定照片資料邊界（[KD-42](../../intents/03-decisions-and-stack.md#kd-42)、[PR-05](../../intents/02-principles.md#pr-05)）。
- **作廢照片**：依 KD-55 標記所屬查核項目的舊照片為作廢；不另設整個 Task 的作廢狀態。獨立刪除與保留政策依負責人裁定（#542，2026-10-13 確認），見 KD-62；API 與狀態表示見 [`field-evidence`](../field-evidence/spec.md)。

<a id="sm-q14"></a>
### SM-Q14：Report 狀態決策（已裁定並移至 report-delivery）

Report 狀態依 [KD-75](../../intents/03-decisions-and-stack.md#kd-75) 及 [`report-delivery`](../report-delivery/spec.md) RPT-R11～RPT-R16。負責人已裁定產製預覽後直接核發、不送審，產製失敗可重試（[#94 留言](https://github.com/speko-tw/inspect-flow/issues/94#issuecomment-7267531825)）；草稿實體更新方式為該規格設計。原 SM-Q08 業務題納入本題，編號與錨點保留供舊引用定位。

<a id="sm-q15"></a>
### SM-Q15：含「不符合」結果時，Task 何時可完成？（已裁定）

- **情境**：Task 的一個或多個查核項次已選「不符合」，並已填嚴重度、註解及所有適用實測欄位；後端正覆核完成請求。
- **裁定**：必要資料完整即可完成 Task，即使結果含「不符合」；清單與報告標示「有缺失」，改善追蹤屬 0.7.x。
- **依據**：負責人裁定 [#78 留言](https://github.com/speko-tw/inspect-flow/issues/78#issuecomment-5967467998)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)；[KD-54](../../intents/03-decisions-and-stack.md#kd-54)、[KD-37](../../intents/03-decisions-and-stack.md#kd-37)。原 SM-Q15 選項題保留編號與錨點（RG-M08）。

<a id="sm-q16"></a>
### SM-Q16：KD-55 作廢項目後，已完成的 Plan 是否退回？（已撤回）

- **撤回**：v0.8.0 沒有 Plan；已完成的查驗單在檢查表被修改時也不再退回進行中（KD-55 改為已完成一律不動）。
- **依據**：[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-82](../../intents/03-decisions-and-stack.md#kd-82)。

<a id="sm-q02-legacy"></a>
**原 SM-Q02 編號保留**：已併入 SM-Q01；此舊錨點僅供既有引用定位（RG-M08）。

<a id="sm-q11-legacy"></a>
**原 SM-Q11 編號保留**：已併入 SM-Q01；此舊錨點僅供既有引用定位（RG-M08）。

## 待決議題來源對照

- **KD-56（已決定）**：KD-42 已確定完成後可更正實測值、文字、不適用原因、照片說明與基本資料，判定與嚴重度不可更正；KD-56 與 KD-87 裁定派出、作廢、恢復、刪除與狀態連動（v0.8.0 取消計畫層）。KD-03 已確定 `Inspection Template` 不版本化；KD-55 已確定項目層級作廢與文字更正例外。SM-Q12 已裁定：同專案具現場查核權限的成員都可開始／完成；指派僅供參考，記錄實際查核人。查驗單欄位與關聯由 domain-model 規格負責；查驗單、Task 項目關聯與 Snapshot 已由 DOM-R56～DOM-R57 凍結，不影響本規格狀態行為凍結。Evidence 政策已由 KD-61～KD-64 決定；Evidence 狀態整理仍維持草稿，Report 狀態及快照已移至 `report-delivery`。
- **KD-62（已決定）**：照片刪除與保留依負責人裁定（#542，2026-10-13 確認），見 [KD-62](../../intents/03-decisions-and-stack.md#kd-62)；API、權限及具體狀態表示由 0.6.x [`field-evidence`](../field-evidence/spec.md) 規格負責，已於該規格定義。
- Report 狀態及快照已移至 `report-delivery` RPT-R11～RPT-R16；SM-R07/R08/AC06 為歷史交接錨點，不再代表尚待裁定事項。

## 變更紀錄

- 範圍／意圖變更（負責人直接指示，#1076）：新增 Project 結案、封存、恢復、移出及正式銷毀狀態規則與驗收；STM-R19／STM-AC16 於本 PR 合併後納入凍結範圍。來源：[負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)；追蹤：[issue #1076](https://github.com/speko-tw/inspect-flow/issues/1076)。

- 對齊 #375 路線圖，將本規格涵蓋的 Report Phase 由 P9 更新為 P8 — [#375](https://github.com/speko-tw/inspect-flow/issues/375)

- 依 #100／#103 裁定及補充裁定對齊 查驗單狀態規則，並依部分凍結規則凍結標頭列出的狀態行為範圍；Evidence 凍結依 KD-62；Report 行為已移交 `report-delivery`。本 PR 不修改 intents — #348。依據：[KD-42](../../intents/03-decisions-and-stack.md#kd-42)、[KD-54](../../intents/03-decisions-and-stack.md#kd-54)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-57](../../intents/03-decisions-and-stack.md#kd-57) 已由主線合併。
- 對齊已決定的 Evidence 流程與刪除政策（KD-61、KD-62），並修正 KD-61／KD-62 阻擋狀態與權限依據；不擴大凍結範圍 — [#404](https://github.com/speko-tw/inspect-flow/issues/404)
- 對齊 `field-evidence` 規格（#105）：Evidence 狀態表改為摘要並指向該規格，上傳中與失敗待處理改為前端畫面狀態，內業版同步產生故刪除「產製中／失敗」階段；Evidence 的需求與 AC 由該規格負責，不擴大本規格凍結範圍 — [#105](https://github.com/speko-tw/inspect-flow/issues/105)
- 規格澄清（負責人指示，#105）：Evidence 狀態表中，只有照片的項目選「要」時作廢並標待重查、已取消 Task 恢復時才作廢，由「待負責人裁定」改為已裁定；行為依 `field-evidence` 與 `inspection-planning` 的同步修改 — [負責人直接指示](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135)
- 規格澄清（[#542](https://github.com/speko-tw/inspect-flow/issues/542)）：intents 整併後，已裁定的 OQ／G 與被取代的 KD 引用改指新位置，開工門檻比對改列仍擋門檻的 G-07 與已併入決策的原門檻項目；只改引用與依據欄，不改需求、驗收條件與狀態 — [#542](https://github.com/speko-tw/inspect-flow/issues/542)

- 範圍變更（負責人裁定，#1071）：STM-R16 只保留 Plan 封存，封存者改為專案工程師以上，封存後查核資料對專案成員唯讀；專案封存、Report 五項操作例外與封存滿 30 日刪除接點拆成新條目 STM-R19（舊 STM-R16 合併寫法一併撤銷）；Evidence 狀態表的觸發者改用固定角色名稱；凍結範圍標頭同步列出 STM-R16、STM-R19。來源：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071) 已定案的模型與 B5、B6 裁定。


- 範圍變更（意圖 #1302，v0.8.0）：取消查核計畫層。STM-R02、R16、R17 與 STM-AC02、AC13 撤回（編號保留）；STM-R03、R04、R05、R06、R10、R13～R15、R18 與對應 AC 改寫為查驗單規則（已完成不重開、檢查表修改已完成單不動、作廢／恢復／刪除依 KD-87 矩陣）；Task 狀態表改為指向 `inspection-sheet`；SM-Q01、SM-Q16 標撤回，SM-Q03、SM-Q04、SM-Q05 同步改寫 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)