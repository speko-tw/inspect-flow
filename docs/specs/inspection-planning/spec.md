# 查核計畫與任務（inspection-planning）

**代碼**：`IP`　**Phase**：P1、P3、P4　**狀態**：已取代<br>
**前置規格**：`template-system`、`state-machines`、`domain-model`、`authentication`、`audit-log`、`api-conventions`<br>
**引用意圖**：[PR-01](../../intents/02-principles.md#pr-01)、[PR-04](../../intents/02-principles.md#pr-04)、[KD-03](../../intents/03-decisions-and-stack.md#kd-03)、[KD-36](../../intents/03-decisions-and-stack.md#kd-36)、[KD-40](../../intents/03-decisions-and-stack.md#kd-40)、[KD-42](../../intents/03-decisions-and-stack.md#kd-42)、[KD-54](../../intents/03-decisions-and-stack.md#kd-54)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-57](../../intents/03-decisions-and-stack.md#kd-57)、[KD-58](../../intents/03-decisions-and-stack.md#kd-58)；恢復時套用目前標準依負責人[裁定](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5970733042)，該裁定已同步至 intents（PR #351）。<br>
**被擋議題**：無；Evidence／Report 不屬本規格範圍，依各自規格處理。<br>


> **已取代**：本規格已由 [`inspection-sheet`](../inspection-sheet/spec.md)（代碼 `SHT`）與 [`template-system`](../template-system/spec.md) 取代（v0.8.0 取消查核計畫層）。內文保留作歷史紀錄，**不再作為實作依據**；編號不重複使用。條文移往處見下表。

## 移往對照

| 條文 | 去向 |
|---|---|
| IP-R01、R06、R08、R20 | 撤回（計畫層、計畫狀態、P4 不提供結果端點、`PUT .../items`），見 SHT-R01 |
| IP-R02、R03、R04 | 移至 `inspection-sheet`：SHT-R02、R20、R32、R48（KD-55 重新查核改為「只對未完成單、由使用者選擇」）；IP-R04 的檢查表修改確認另接 `template-system` |
| IP-R05、R12 | 移至 SHT-R57、R28（指派只是建議；可指派成員） |
| IP-R07 | 移至 SHT-R25、R40～R43（刪除、作廢、恢復新矩陣） |
| IP-R09 | 移至 SHT 的 API 慣例（草稿對現場隱藏）與 SHT-R23 |
| IP-R10 | 移至 SHT-R27、R100～R104（位置、多選、跨區／整棟、停用） |
| IP-R11 | 移至 SHT 的〈資料〉（`dispatched_at`、`dispatched_by`）；「不重建 Task 資料表」撤回（0.8.0 重置） |
| IP-R13、R14、R21～R26、R34、R35 | 移至 `template-system`（檢查表項次識別、同名、停用、直接建立、表格輸入）；SHT-R29、R36 引用 |
| IP-R15、R30 | 移至 SHT-R74～R75、R84～R85（缺失、概況） |
| IP-R16、R17 | 移至 SHT-R11、R03（檢查層級、分項名稱） |
| IP-R18、R19 | 移至 SHT-R80～R83 與「單張動作」（清單、單筆讀取；`plan` 欄位撤回） |
| IP-R27～R29 | 移至 SHT-R89、R95 與〈前端〉路由表（舊路由全部移除） |
| IP-R31～R33 | 移至 SHT-R86、R87（預定完成日與逾期改以單計） |
| IP-AC01、AC02、AC07、AC08、AC20 | 撤回 |
| IP-AC03 | SHT-AC29 |
| IP-AC04、AC05、AC09、AC14、AC15、AC21～AC26、AC32～AC36、AC38 | `template-system`；其中重新查核行為為 SHT-AC48，貼上為 SHT-AC33、AC34 |
| IP-AC06 | SHT-AC55 |
| IP-AC10、AC17、AC18、AC19 | SHT-AC42、AC52、AC54、AC80～AC82 |
| IP-AC11 | SHT-AC100～AC103 |
| IP-AC12 | SHT-AC84 |
| IP-AC13 | SHT-AC28 |
| IP-AC16 | SHT-AC93.15 |
| IP-AC27～AC29、AC30、AC31 | SHT-AC88、AC91、AC85、AC86 |
| IP-AC37 | SHT-AC09 |

## 目的

讓有權限的內業人員依專案已建立的查核項目建立 `Inspection Plan`，並為現場查核建立 `Inspection Task`；任務固定建立當時的查核需求，讓後續修改能依裁定流程保留歷史（依據：架構基準 §2.5、§12.9、§18；[PR-04](../../intents/02-principles.md#pr-04)）。

## 範圍

**包含**：

- `Inspection Plan` 與 `Inspection Task` 的本功能資料欄位、關聯、API 與授權。
- 由內業依專案查核項目手動建立任務；MVP 不自動切分或產生任務。
- 任務建立時產生 `Task Requirement Snapshot`。
- 專案查核項目修改時，詢問是否重新查核；依裁定只作廢受影響項目的需求、結果及照片歷史，或更正既有 Snapshot 文字。
- `ProjectInspectionItem` 的 P4 擴充欄位，以及與 Plan、Task、Snapshot 的關聯。
- 專案選用的 `ProjectZone` 維護，以及 Task 的分區與補充地點資料。
- `state-machines` 已定義的 Plan／Task 規則；Evidence／Report 尚未裁定的轉換不屬本規格範圍，依各自規格處理。

**不包含**（注明移到哪份規格，或屬於哪一條非目標）：

- 依起訖點與 interval 自動產生任務；MVP 由內業手動建立，未來選用功能另議（[KD-36](../../intents/03-decisions-and-stack.md#kd-36)）。
- 範本庫與範本版本；由 `template-system` 定義，`Inspection Template` 不版本化（[KD-03](../../intents/03-decisions-and-stack.md#kd-03)）。
- 現場填寫及更正查核結果、實測值與照片，及任務完成欄位驗證；依 `state-machines`／[KD-54](../../intents/03-decisions-and-stack.md#kd-54)，現場結果與照片的新增／更正端點屬 0.7.x。P4 的 KD-55「不要重新查核」只更正 `Task Requirement Snapshot` 文字；選「要」時依補充裁定只標示受影響項目的既有結果／照片為作廢歷史，不提供結果／照片端點。
- Evidence 的獨立刪除與保留政策；已由 [KD-62](../../intents/03-decisions-and-stack.md#kd-62) 決定，屬 `field-evidence`。
- Report 狀態依 [KD-75](../../intents/03-decisions-and-stack.md#kd-75) 與 `report-delivery` 定義，不在本規格實作；G-07 尚待團隊採納 RPT-R12 的草稿 Report 實體與快照方案。
- 不符合結果的改善追蹤與缺失管理；屬 0.7.x（[KD-54](../../intents/03-decisions-and-stack.md#kd-54)）。

## 使用情境

- 具專案查核計畫管理權限的內業人員，建立計畫並從該專案的查核項目逐筆建立任務。
- 內業建立任務時可填建議執行人；指派不構成排他限制，同專案具現場查核權限的成員皆可執行，系統記錄實際操作者（SM-Q12）。
- 內業修改專案查核項目時，系統詢問是否重新查核；選擇重查時只使受影響項目的舊需求、結果及照片作廢並保留歷史，其他項目不變；選擇不重查時更正相關 Snapshot 文字。
- 同專案具現場查核權限的成員，依 `state-machines` 規則開始、完成任務；實際查核人記在 Task 的領域資料欄位。完成任務後的結果或照片更正屬 0.7.x；P4 不提供這些更正端點（[KD-42](../../intents/03-decisions-and-stack.md#kd-42)）。

## 需求

以下技術欄位、端點與表示法若沒有直接的已裁定來源，均屬**規格設計（非負責人裁定）**。業務依據為 main 的 [KD-55](../../intents/03-decisions-and-stack.md#kd-55)／[KD-56](../../intents/03-decisions-and-stack.md#kd-56) 及負責人補充情境裁定。本規格的 KD-56 未定細節只以明示的規格設計（非負責人裁定）收斂，不表示負責人已裁定。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| IP-R01 | 系統**必須**提供專案範圍的 `Inspection Plan`，並由後端依專案權限檢查建立、讀取與修改；端點使用 `/api/v1`、UUID 與共用錯誤契約。 | 必須 | [PR-01](../../intents/02-principles.md#pr-01)、[API-R01](../api-conventions/spec.md#需求)、[API-R06](../api-conventions/spec.md#需求)；欄位及端點為規格設計（非負責人裁定） |
| IP-R02 | 內業人員**必須**依專案既有 `ProjectInspectionItem` 手動建立 `Inspection Task`；一筆 Task 得包含多個項目，也得只含一個項目。MVP 不自動依起訖點、間距或其他推算規則產生任務，也不得要求 interval 才能建立計畫或任務。KD-55 標準變更不會自動建立 Task；依內業流程保留並更新原 Task，詳 IP-R04／IP-Q07。 | 必須／不得／得 | [KD-36](../../intents/03-decisions-and-stack.md#kd-36)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[負責人補充裁定](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5970063986)；多對多／明細表表示為規格設計（非負責人裁定） |
| IP-R03 | 建立 `Inspection Task` 時，系統**必須**保存當時有效的 `Task Requirement Snapshot`；後續範本或專案查核項目變更不得一般性地改寫快照。KD-55 選「不要重新查核」時，相關且未取消 Task 的 Snapshot 文字**必須**一併更新，結果、照片及任務狀態不變；已取消 Task 恢復時的標準依 IP-R07。選「要重新查核」時，對未取消 Task 只將受影響項目的舊需求、結果與照片標示「標準變更作廢」並保留、可查找的歷史，並以新標準更新目前 Snapshot；已取消 Task 恢復時的標準依 IP-R07。同 Task 內未受影響項目及其結果、照片不變。系統**必須**以稽核事件記錄項目修改內容、選擇、操作者與時間。 | 必須 | [PR-04](../../intents/02-principles.md#pr-04)、[KD-03](../../intents/03-decisions-and-stack.md#kd-03)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[負責人補充裁定](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5970063986)；Snapshot 欄位結構及稽核事件代碼為規格設計（非負責人裁定） |
| IP-R04 | 內業修改專案查核項目或查核項次並存檔時，系統**必須**詢問是否重新查核並說明後果。「使用」指同專案所有 Plan 中 Task 項目明細及 Snapshot 含該項目／項次。選「要」時，對已派出且未取消 Task 的受影響項目，舊需求／Snapshot 歷史**必須**標示「標準變更作廢」、保留並供搜尋，並以新標準更新目前 Snapshot。若該項目已有結果或有效照片（未刪除、未作廢；`has_result` 兩者都算），系統另**必須**將其舊結果與照片標示「標準變更作廢」、保留可查並將該項目標記待重查，只有照片、尚無結果的項目也一樣；尚未完成的 Task 若尚無結果也無有效照片，直接使用新 Snapshot，不標待重查；逐項結果上線前已完成的 Task 依 CMV-AC35，退回 `IN_PROGRESS` 時被修改項目仍標待重查（規格澄清，#885）。被刪除的點位連同項目一併作廢（IP-R13）。同 Task 其他項目及其結果、照片不變。受影響 Task 為 `COMPLETED` 時**必須**退回 `IN_PROGRESS`；為 `PENDING` 或 `IN_PROGRESS` 時維持原狀；有待重查項目的未取消 Task 不得完成。原 Task 為 `DRAFT` 時，在同一 Task 內套用新標準並更新 Snapshot，不保留作廢歷史、不改狀態、不建立新 Task。已取消 Task 若取消期間項目標準已修改，取消期間維持原紀錄、不作廢，恢復時**必須**改用目前標準，並在恢復的同一交易將被修改項目的原有結果與有效照片標示「標準變更作廢」、該項目標示待重查；其他項目不受影響。此恢復行為依負責人裁定；如何在明細更新為目前標準時保留原 Snapshot、結果與待重查標記屬**規格設計（非負責人裁定）**。若任何受影響 Task 所屬 Plan 已封存，修改請求必須拒絕且不得寫入；內業先取消封存所有受影響 Plan 再重送。選「不要」時，相關且未取消 Task 的 Snapshot **必須**一併更正文字，不更動結果、照片及狀態；已取消 Task 恢復時的標準依 IP-R07。系統**必須**在同一交易寫入 `project_inspection_item.updated` 稽核事件，記錄修改內容、選擇、操作者與時間。 | 必須 | [KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[PR-04](../../intents/02-principles.md#pr-04)、[負責人補充裁定](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5970063986)、[負責人裁定（2026-10-10，第 2、3 題）](https://github.com/speko-tw/inspect-flow/issues/106#issuecomment-6094452837)、[負責人直接指示（2026-10-10，#106）](https://github.com/speko-tw/inspect-flow/issues/106#issuecomment-6093842438)（有效照片算已有結果、只有照片也作廢並標待重查、已取消 Task 恢復時才作廢）；歷史記錄方式與項目待重查表示為規格設計（非負責人裁定） |
| IP-R05 | 任務指派**必須**只作為建議；同專案查核人員、專案工程師及專案經理皆得開始與完成已派出的任務。實際開始及完成操作者**必須**記錄在 Task 領域欄位（暫定為 `started_by`、`completed_by`），不得以指派人取代實際操作者，也不得以 AuditLog 取代這些欄位。 同專案已啟用成員作為候選的條件與指派操作權分離，詳 IP-R12。 | 必須 | STM-R11：[SM-Q12](../state-machines/spec.md#sm-q12)、[#1071 四角色逐層包含裁定](https://github.com/speko-tw/inspect-flow/issues/1071)；工程師與經理得開始並完成任務：負責人裁定（2026-12-15，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7720731381)；[KD-78](../../intents/03-decisions-and-stack.md#kd-78)）；實際操作者欄位名稱為規格設計（非負責人裁定） |
| IP-R06 | 第一筆 Task 派出時，系統**必須**自動將 Plan 設為 `IN_PROGRESS`。零 Task 的 Plan 為 `DRAFT`；有任何 `DRAFT` Task 時 Plan 不得為 `COMPLETED`，且新增 `DRAFT` Task 至 `COMPLETED` Plan 時須回到 `IN_PROGRESS`。Plan 至少有一筆可納入完成判定的 Task，且所有未取消 Task 均為 `COMPLETED`、沒有待重查項目時，Plan **必須**自動完成；只要未取消 Task 仍有待重查項目，該 Task 不得完成，Plan 也不得完成。Task 至少一筆且全部 Task 均已取消時，Plan **必須**自動成為 `CANCELLED`；若至少一筆 Task 已完成、其餘均已取消，Plan **必須**為 `COMPLETED`。取消封存時，系統**必須**按當前 Task 狀態重新衍生 Plan 有效狀態；不得依封存前狀態直接還原。用戶端不得直接設定衍生狀態。 | 必須／得／不得 | [KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[STM-R02](../state-machines/spec.md#需求)；待重查項目完成門檻為規格設計（非負責人裁定） |
| IP-R07 | 尚未派出的 `DRAFT` Task 得由內業直接硬刪除，不得取消；刪除動作**必須**另寫 `inspection_task.deleted` AuditLog 事件，記錄操作者、時間與內容摘要。派出後的 `PENDING` 或 `IN_PROGRESS` Task 得取消，已完成 Task 不得取消。取消時**必須**填原因、保留既有結果與照片、顯示「已取消」，保存取消前狀態且不計入 Plan 完成判定。已取消 Task 得恢復至取消前狀態並繼續查核；若取消期間標準變更，取消期間維持原紀錄，恢復時**必須**改用目前標準，並在恢復的同一交易將被修改項目的原有結果與有效照片標示「標準變更作廢」、該項目標示待重查。恢復不要求原因，操作者、時間與狀態變更須保留為歷史紀錄。上述恢復標準依[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5970733042)；恢復沿用取消權限、不另設恢復原因為**規格設計（非負責人裁定）**。 | 必須／不得／得 | [KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5970733042)、[負責人裁定（2026-10-10，第 3 題）](https://github.com/speko-tw/inspect-flow/issues/106#issuecomment-6094452837)；刪除方式、AuditLog 事件與欄位為規格設計（非負責人裁定） |
| IP-R08 | P4 **不得**提供結果或照片新增／更正端點；本規格中的 Snapshot 文字更新，不屬結果或照片端點。KD-42 所述已完成任務結果／照片更正與修正紀錄屬 0.7.x，由 [`completion-validation`](../completion-validation/spec.md) 定義。系統**不得**提供一般人工重新開啟 `COMPLETED` Task 的端點；但 KD-55 選「要」重新查核時，系統必須依項目級補充裁定自動將受影響 Task 由 `COMPLETED` 轉回 `IN_PROGRESS`，這是標準變更觸發的明確例外，不是人工重新開啟。 | 必須／不得 | [KD-42](../../intents/03-decisions-and-stack.md#kd-42)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[負責人補充裁定](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5970063986)、[STM-R03](../state-machines/spec.md#需求)；版本範圍依 `state-machines` 與 06-versioning-and-milestone-governance |
| IP-R09 | 系統**必須**以資料表示各專案的查核項目與任務，不得為特定項目寫死條件分支；所有狀態與權限變更由後端覆核。Task 建立後為 `DRAFT`，僅內業派出後才對 Field 查核執行入口可見；計畫／進度與有效資料的既有讀取範圍不因本條改變。草稿可見性除既有讀取權限外，另須 Admin 或同專案工程師以上角色；此草稿限制只適用草稿 Task，不收回查閱者對專案進度、計畫或有效資料的既有讀取權。單有查閱者角色或 Field 執行角色不算草稿管理權，直接讀取草稿回 404，清單與摘要排除草稿；Plan 在第一筆 Task 派出時自動進入 `IN_PROGRESS`。 | 必須 | [PR-01](../../intents/02-principles.md#pr-01)、[PR-09](../../intents/02-principles.md#pr-09)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[#1071 四角色逐層包含裁定](https://github.com/speko-tw/inspect-flow/issues/1071) |
| IP-R11 | `Inspection Task.dispatched_at` **必須**在首次 `DRAFT → PENDING` 派送時於同一交易記錄伺服器 UTC 時間；之後的狀態轉換（含取消與恢復）不得更改。新建 `DRAFT` 為空值。migration 對既有非 `DRAFT` Task 以 `created_at` 近似回填、既有 `DRAFT` 留空；migration 只新增欄位與更新資料，不重建 Task 資料表。Task API 回應須包含 `dispatched_at`。不在本次新增派送稽核事件。以上是規格設計（非負責人裁定）。 | 必須 | `dispatched_at`、歷史回填及 API 回應依 #416 維護者裁定；資料演進與介面細節為規格設計（非負責人裁定） |
| IP-R12 | （四角色逐層包含與候選／操作者權限依 [#1071 裁定](https://github.com/speko-tw/inspect-flow/issues/1071)。）可指派成員端點 `GET /api/v1/projects/{project_id}/inspection-task-assignees` **必須**只列啟用中（`is_active`）、同專案、具查核人員、專案工程師或專案經理角色的成員；已停用的成員**不得**出現在候選。停用者在既有 Task 上的建議指派保持不變（DOM-R67）；未完成 Task 的改派由專案工程師或專案經理以既有的修改建議指派人操作完成，管理畫面在停用確認與成員清單提供前往「計畫與任務」的連結（ADM-R33）。新增停用者為建議指派人時，建立與派出的驗證回既有的指派人無效錯誤。任務回應的 assignee 及 Field suggested_assignee 另提供 is_active，不改變指派或執行權限；停用建議人於計畫、進度、主管總覽及現場清單／詳情保留名稱；僅 Task 為 DRAFT／PENDING／IN_PROGRESS 且 Plan 未封存時醒目標示「已停用，請改派」，計畫提醒靠近修改建議指派入口。已完成、已取消或 Plan 已封存時改為中性「已停用」。Field 與主管任務回應的 plan_archived 提供相同判斷依據，不新增修改權限。 | 必須 | [#1071 四角色逐層包含裁定](https://github.com/speko-tw/inspect-flow/issues/1071)；候選資格含工程師與經理：負責人裁定（2026-12-15，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7720731381)；[KD-78](../../intents/03-decisions-and-stack.md#kd-78)）；停用成員處理與候選過濾的細節沿用本列既有規則 |
| IP-R16 | `Inspection Task` **必須**具備不可空值的 `inspection_level`（檢查層級：`self_inspection` 一級自主檢查、`spot_check` 二級抽查（驗），取自 `domain-model` 的角色與層級登記表，DOM-R76），於建立時帶入、派出（`DRAFT` → `PENDING`）時固定。本公司人員建立的 Task 由後端依所屬專案**當時**的 `company_role` 帶入；建立請求**不得**帶此欄（帶了回 422 共用驗證錯誤）。之後專案角色改變不影響既有 Task（含 `DRAFT`），只影響之後新建的 Task。指派給外部協作人員的 Task（**待 [#550](https://github.com/speko-tw/inspect-flow/issues/550) 實作**；在此之前外部人員只有唯讀角色，這條路徑不會發生）：派出時建議指派人為外部協作人員者，派出請求**必須**明確帶 `inspection_level`，指定值取代建立時帶入的值，沒帶回 422 專用錯誤碼（`inspection_task.level_required`）。所有回傳 Task 的非 Field 端點（單筆、Plan 詳情、Plan 與專案任務列表，以及各狀態動作的回應；讀取權限不變）都含 `inspection_level`；Field API 是白名單回應，不含此欄；KD-55 重新查核、取消與恢復都不改層級。既有 Task 由 migration 依所屬專案的 `company_role` 回填（升級當下既有專案都是承攬施工方，DOM-R76，結果為 `self_inspection`；若資料庫已先把某專案改為監造方，該專案的 Task 回填 `spot_check`；回填寫字面值、不 import app，只新增欄位與更新資料、不重建資料表）。派出後才改派給外部協作人員時層級怎麼處理，隨 #550 的規格確認 | 必須／不得 | 負責人裁定（[#559 六題裁定](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093033801)、[#559 專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)、[#559 最後一題](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093217072)，2026-10-10；衝突處以修正為準）：每個任務建立時帶入並固定檢查層級、外部協作人員的任務由派工時指定層級；[KD-51](../../intents/03-decisions-and-stack.md#kd-51)；欄位名、列舉值、migration 回填與專用錯誤碼為規格設計（非負責人裁定）；「建立請求不得帶 `inspection_level`」是規格設計（非負責人裁定） | IP-AC16 |
| IP-R17 | `Inspection Task` **必須**有不可空值的名稱 `name`，與項目、分區、補充地點、建議指派人分開保存與回傳；建立 Task 的請求**必須**帶 `name`。名稱 trim 後存入，長度 1～128 字元，可重複，不加唯一限制。預設名稱只在建立表單由前端帶入一次：單一項目為「項目名稱－地點」，多項目為「首項名稱等 N 項－地點」，地點取分區名稱、沒有分區用補充地點、兩者都沒有就只留項目部分，超過 128 字元由前端截斷；使用者**得**在建立前修改，手動改過後再改勾選項目或分區，不覆蓋手動值。之後項目或分區改名、IP-R20 的項目替換與地點修改，**都不得**改變名稱；改名也不得改變項目或地點。具 工程師以上角色 權限者**得**在 `DRAFT`、`PENDING`、`IN_PROGRESS` 且 Plan 未封存時修改名稱；`COMPLETED`、`CANCELLED` Task 與封存 Plan 下**不得**改名；名稱修改與地點修改**不得**在同一請求。名稱真的改變時，**必須**與 Task 更新在同一交易寫入 `inspection_task.renamed` 稽核（操作者、時間、修改前後名稱）；名稱未變**不得**寫稽核，也不更新 Task 的 `updated_by`、`updated_at`。名稱隨 Task 讀取授權回傳（Task 詳情、Plan 詳情、Plan 與專案 Task 清單、Field 清單與詳情），不新增讀取權限。畫面以名稱為任務標題，但**必須**仍讓使用者看得出任務含哪些查核項目（`admin-dashboard` ADM-R28、`field-ui` FUI-R03）。既有 Task 由 migration 回填預設名稱：依該 Task 當下的項目與地點，分區與補充地點並存時分區優先，沒有任何項目時用「查核任務」。格式、長度、錯誤碼與端點細節見〈介面〉。 | 必須／得／不得 | [#497 負責人裁定（2026-10-10）](https://github.com/speko-tw/inspect-flow/issues/497#issuecomment-6092949322)：任務名稱由系統先帶預設、可以修改；[專家審視補充（負責人 2026-10-10 同意）](https://github.com/speko-tw/inspect-flow/issues/497#issuecomment-6093172189)：預設名稱只帶入一次、可重複、多項目用「首項名稱等 N 項－地點」；必填、128 字元上限、請求上限 512 字元、可改名的狀態與權限、PATCH 端點、稽核事件代碼與欄位、名稱未變的處理、migration 回填細節與錯誤碼為規格設計（非負責人裁定） |
| IP-R10 | `Project` **得**依需求設定零筆以上 `ProjectZone`；具 工程師以上角色 權限的專案內業人員**得**新增、改名及刪除分區；分區 CRUD 與列表 API 路徑見下方介面表。`Inspection Task` **得**保存同專案的 `zone_id` 與選填 `location_text`（補充文字，上限 256 字元）；地點屬單一 Task 的執行位置，不是查核需求，因此不納入 `Task Requirement Snapshot`；Snapshot 只保存查核標準。若專案有分區，建立 Task 時**必須**選一筆該專案分區；若沒有分區，`zone_id` **必須**為空，只能填補充文字。每個 API 均須確認分區、Task 與 Plan 屬於同一 Project。分區有 Task 引用時不得刪除，回應 409；新增、改名及刪除成功時各寫一筆 AuditLog。分區名稱最多 128 字元（沿用 `Project.name` 的暫定上限），輸入先 trim 並存為 trim 後的名稱；trim 後不得為空，否則回 422。再以 Unicode casefold 比對，在同專案內唯一；重複名稱回 409。`location_text` 最多 256 字元（沿用 `Project.site_location` 的暫定上限）。Task 地點由具 工程師以上角色 權限者在 `DRAFT`、`PENDING`、`IN_PROGRESS` 狀態修改，且須遵守上述分區與文字規則；`COMPLETED`、`CANCELLED` Task 及封存 Plan 期間均不得修改。成功修改必須以 `inspection_task.location_updated` 稽核事件記錄操作者、時間及修改前後地點。讀取 Task 的回應**必須**內嵌所屬分區 ID 與名稱；授權只檢查 具專案查閱權，不得要求現場查核人員另有 `project_zone.read`。這些長度、空名稱拒絕、正規化算法、Task 地點可修改狀態與事件代碼為**規格設計（非負責人裁定）**。 | 必須／得／不得 | [KD-40](../../intents/03-decisions-and-stack.md#kd-40)、[KD-58](../../intents/03-decisions-and-stack.md#kd-58)；技術細節為規格設計（非負責人裁定） |
| IP-R30 | 系統**必須**提供專案流程摘要 API，回傳專案識別 `{id, project_code, name, company_role}`（`company_role` 供專案首頁顯示本公司角色，DOM-R76、ADM-R41）、成員、查核項目、分區、計畫數、可見 Task 各狀態數、待重查 Task 數，以及缺少建議指派人的草稿數；所有具摘要讀取權限者均可讀專案識別欄位。非 Admin 必須是專案成員且具專案查閱人員以上固定角色。P1 沿用既有摘要回應與授權；P3 依 AUT-R08 切換固定角色摘要，不以 `viewer_permission_codes` 或模組狀態判斷能力。系統**必須**以資料庫聚合計數，不得載入完整資料列。`task_counts` 固定含 `DRAFT`、`PENDING`、`IN_PROGRESS`、`COMPLETED`、`CANCELLED` 五欄。Task 狀態數、待重查數、草稿待派出數及缺少建議指派人數是否可見，以 `task_counts_visible` 表示；固定角色可讀非草稿任務時為 `true`；未獲內容讀取授權的回應不得洩漏 Task 計數，為 `false` 且數值回 0。Task DRAFT 可見性沿用 `inspection_task_visibility_filters`：沒有 IP-R09 所定同專案內業存取權者看不到 DRAFT，其計數為 0。`dispatch_draft_tasks` 及 `draft_tasks_missing_assignee` 只計未封存 Plan 下可見的 DRAFT Task；缺少建議指派人是指 Task 的 `assignee_id` 為 null。`pending_reinspection_task_count` 只計至少一個項目待重查且狀態為 `PENDING` 或 `IN_PROGRESS`、所屬 Plan 未封存的不同 Task 數。`next_steps` **必須**依序列出 `add_members`、`add_inspection_items`、`create_plan`、`create_tasks`、`dispatch_draft_tasks`、`complete_reinspection`、`create_report`；每筆帶 `count` 與 `pending`，前三步在 count 為 0 時 pending，其餘在 count 大於 0 時 pending，`create_tasks` 例外：專案為進行中、有啟用項目與至少一個未封存計畫、具建立任務權限，且專案內沒有任何未取消任務時 pending（`count` 為未取消任務總數，不受任務可見性過濾；無建立任務權限者回 0 且不 pending，結案與封存專案不 pending；協調者判斷，可推翻）。`create_report` 計算尚未成功納入報告的完成查核；依同專案非 `CANCELLED` 報告的 `snapshot_id` 連到成功提交的 `ReportSnapshot`，僅其 `data_snapshot_json.inspection_items` 實際記錄的項目 ID 且 `created_at` 不早於該次 `completed_at` 才算已納入；草稿目前的選取列不代表成功內容。先展開成功快照中的項目並彙總最近成功產製時間再連接，不逐項重掃報告。主要步驟優先序不變，另供 ADM-R16 的有權限者顯示次要報告提示（協調者判斷，可推翻）。`primary_step` 為第一筆 pending 的代碼；全部完成時為 null。非法 UUID 路徑參數依 FastAPI 型別驗證回 422；非 Admin 對不存在或非成員專案回 403；Admin 查詢不存在專案回 404。欄位、代碼與詳細錯誤契約為**規格設計（非負責人裁定）**。 `inspection_item_count` 僅計啟用項目；全停用時「下一步」回到新增查核項目，可從已停用清單恢復。 | 必須／不得 | [PR-01](../../intents/02-principles.md#pr-01)、[AUT-R19](../authentication/spec.md#需求)；API 表示為規格設計（非負責人裁定） |
| IP-R13 | 專案查核項目 PATCH 的查核項次與實測欄位**必須**以識別保留身分：請求中的每個項次與實測欄位**得**帶 `id`；有 `id` 的更新同一筆（穩定識別 `source_point_id`、`source_field_id` 不變，文字更正與重排後仍是同一筆）、沒有 `id` 的視為新增、集合中缺席的視為刪除；`id` 不屬於該項目時回 422。若有 Task 使用此專案查核項目：選「不要」重新查核時，系統**必須**拒絕增減項次，也拒絕新增或刪除實測欄位、改變既有欄位的類型，回 422 並提示改選「要」，只更正既有項次與欄位的內容（含重排）才允許；`reinspect: false` 時視為結構變更而拒絕的還包括照片張數、判定標準種類（數值／文字／無）、數值標準綁定的欄位與單位；選「要」時，被刪除的點位連同該項目的舊結果與有效照片一併作廢（IP-R04）。 | 必須 | [KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[PR-04](../../intents/02-principles.md#pr-04)、[負責人裁定（2026-10-10，第 1、12 題）](https://github.com/speko-tw/inspect-flow/issues/106#issuecomment-6094452837)、[負責人直接指示（2026-10-10，#106）](https://github.com/speko-tw/inspect-flow/issues/106#issuecomment-6093842438)（點位與實測欄位帶 id 保留身分、選「不要」不得增減項次、已使用者不得改成零項次）；新增或刪除實測欄位的限制（比照增減項次）、改變欄位類型視同改欄位集合、`id` 錯誤的回應為規格設計（非負責人裁定） |
| IP-R14 | 建立 `Inspection Task` 時，系統**必須**擋下沒有任何查核項次的專案查核項目（422，不建立 Task）。已被任何 Task 使用的專案查核項目，PATCH **不得**改成零項次（422）；尚未被使用的項目可以暫時沒有項次。 | 必須／不得 | [KD-54](../../intents/03-decisions-and-stack.md#kd-54)、[負責人裁定（2026-10-10，第 16 題）](https://github.com/speko-tw/inspect-flow/issues/106#issuecomment-6094452837)、[負責人直接指示（2026-10-10，#106）](https://github.com/speko-tw/inspect-flow/issues/106#issuecomment-6093842438)；錯誤碼為規格設計（非負責人裁定） |
| IP-R15 | Task 讀取端點、Plan 詳情與 Task 清單內的 Task 摘要**必須**新增 `has_defects`（布林）、`defect_count`、`improved_count`（整數），讀取權限不變，仍為 具專案查閱權。三者由有效結果與最新改善登記即時聚合，不另存欄位；`completion-validation`（0.7.x）上線前恆為 `false`、0、0。定義與驗收見 [`completion-validation`](../completion-validation/spec.md) 的 CMV-R10、CMV-R14（CMV-AC11、AC12、AC19）。 | 必須 | [KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-65](../../intents/03-decisions-and-stack.md#kd-65)、[負責人裁定（2026-10-10，第 14、15 題）](https://github.com/speko-tw/inspect-flow/issues/106#issuecomment-6094452837)、[負責人直接指示（2026-10-10，#106）](https://github.com/speko-tw/inspect-flow/issues/106#issuecomment-6093842438)；欄位名稱為規格設計（非負責人裁定） |
| IP-R18 | 專案 Task 清單 `GET /api/v1/projects/{project_id}/inspection-tasks` **必須**支援以下選填查詢參數與排序，供專案進度區段（`admin-dashboard` ADM-R43）使用：(1) `status`（`DRAFT`、`PENDING`、`IN_PROGRESS`、`COMPLETED`、`CANCELLED` 之一）只回該狀態的 Task；(2) `needs_reinspection=true` 只回「待重查 Task」，定義與 IP-R30（流程摘要）的 `pending_reinspection_task_count` 完全相同：至少一個項目待重查、狀態為 `PENDING` 或 `IN_PROGRESS`、所屬 Plan 未封存，所以跨頁取完的筆數**必須**等於該計數；(3) 兩者同時帶入時取交集，結果為空頁而不是錯誤（例如 `status=COMPLETED` 加 `needs_reinspection=true`）；省略參數代表不篩選，封存 Plan 下的 Task 只被待重查的定義排除，其餘情況照常回傳；(4) `status` 不是上列五個值、或 `needs_reinspection` 不是 `true` 時回 422 `request.validation_failed`；(5) 可見性不變，沿用 `inspection_task_visibility_filters`：沒有 IP-R09 所定同專案內業存取權者看不到 DRAFT，這類呼叫者帶 `status=DRAFT` 回 200 空頁，不回 403，也不洩漏草稿數；篩選不得放寬任何權限；(6) 排序鍵改為 `COALESCE(dispatched_at, created_at)` 遞減（已派出取派出時間、草稿取建立時間），同值以 `id` 遞減；cursor 沿用 API-R08 並綁定這組排序鍵，換篩選時不得沿用舊 cursor；(7) 每筆 Task 摘要在原欄位之外新增 `plan: {id, name, archived}`（Plan 名稱與是否封存）與 `item_summary: {first_title, count}`（依該 Task 回應 `items` 的順序，第一個項目目前 Snapshot 的名稱，與項目總數）；原欄位與意義不變。`item_summary` 保留項目摘要契約；進度卡片與詳情的任務標題依 IP-R17 使用 Task 的 `name`。篩選、排序、`plan` 與 `item_summary` 都由資料庫與批次載入完成，查詢次數不隨每頁筆數成長（比照 #462） | 必須 | 範圍變更（負責人核可 #445 原型方案 A，[#452](https://github.com/speko-tw/inspect-flow/issues/452)）：[#445 負責人指示](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988461779)、[原型核可](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988590932)（2026-10-05）；參數、待重查篩選沿用 IP-R30（流程摘要）的口徑；排序鍵由 `(created_at, id)` 升冪改為本條是契約變更；參數與值的限制、`plan`／`item_summary` 欄位與 422 行為為規格設計（非負責人裁定） |
| IP-R19 | 單筆 Task 讀取 `GET /api/v1/inspection-tasks/{task_id}` 的回應**必須**在原欄位之外新增 `plan: {id, name, archived}`，以及實際操作者的顯示資料 `started_by_user`、`completed_by_user`（`{id, name_zh, name_source}`，沒有時為 `null`；不回帳號、email 或其他欄位），與既有的 `started_by`、`completed_by` 並列，供專案進度的任務詳情（`admin-dashboard` ADM-R44）顯示所屬計畫與實際開始／完成者。新快照的來源為 `event_time`；舊資料在刪除帳號前才補存的姓名來源為 `pre_deletion_last_known_name`，只代表刪除前最後可得姓名，不得假稱任務當時姓名。查詢與清單顯示優先採用任務快照，避免依目前 User 姓名改寫歷史；刪除流程須在同一交易補存開始者及完成者缺少的快照。計畫與專案任務清單，以及任務變更回應也必須提供 `completed_by_user`（`{id, name_zh}`，尚未完成為 `null`），供清單與變更後畫面顯示完成者姓名。非 DRAFT Task 的權限為 具專案查閱權 或 查核人員以上角色；DRAFT 另須 IP-R09 的同專案內業存取權，只有讀取碼或現場碼者回 404（#914 澄清）。不另要求 `inspection_plan.read`（比照分區名稱內嵌，IP-R10）；原欄位與意義不變 | 必須 | 範圍變更（負責人核可 #445 原型方案 A，[#452](https://github.com/speko-tw/inspect-flow/issues/452)）；刪帳號後歷史姓名來源依 #1071、DOM-R93；任務清單及變更回應的完成者姓名欄位依 main 既有契約 |
| IP-R20 | `DRAFT` Task 且所屬 Plan 未封存時，具 工程師以上角色 權限者**得**以 `PUT /api/v1/inspection-tasks/{task_id}/items` 取代其查核項目集合，不必刪除重建；body 為 `{ "item_ids": UUID[] }`。檢查順序（錯誤碼見〈介面〉的 API 表示與錯誤契約）為先判斷所屬 Plan 是否封存（409）、再判斷 Task 是否為 `DRAFT`（409），之後才驗證項目：至少一筆（422，缺項目）、最多 200 筆且不重複（422，格式或數量不符）、均屬本專案（422 `inspection_task.invalid_project_item`）、不得新選用停用項目（409 `project_inspection_item.inactive`，原已選取者可保留）、均有查核項次（422，項目沒有查核項次）。通過後系統**必須**在同一交易以目前的專案查核項目重新產生該 Task 的項目明細與 Snapshot（草稿沒有結果，不保留舊內容），並寫入 `inspection_task.items_updated` 稽核事件，記錄修改前後的項目 ID 與名稱；任何一步失敗則全部回滾，資料與稽核都不變。Task 識別碼、狀態與任務名稱不變（沿用 #497「名稱只在建立時帶入一次」）。新集合與目前集合相同時回 200，不重建、不寫稽核。重建與建立 Task、修改專案查核項目共用鎖序（來源項目、Plan、Task），並在持鎖後重讀目前的項目集合，避免快照讀到併發修改前的標準（#555）。編輯草稿查核項目時的既有任務清單排除本筆草稿，縮排及間距須讓歸屬清楚。 | 得／必須 | [負責人裁定（2026-10-12，#615）](https://github.com/speko-tw/inspect-flow/issues/615#issuecomment-6127145609)（可以直接修改草稿任務的查核項目、只限草稿與未封存 Plan、至少一筆、重新產生內容並寫稽核、任務名稱不自動改、計畫頁加原地表單）；端點與錯誤碼、檢查順序、同集合不重建不寫稽核、鎖序與重讀為規格設計（非負責人裁定） |
| IP-R21 | 具 工程師以上角色 權限者**得**刪除同專案未被任何現存 Task 明細引用的查核項目；引用判斷**必須**包含草稿、已取消及所有其他狀態，不能把取消視為解除引用。已有引用**必須**回 409 `project_inspection_item.in_use`，`error.details` 為只含十進位任務數字串的陣列，例如 `["2"]`；UI 提示分兩行：「為什麼不能刪：已有 2 個任務使用這個項目，草稿與已取消的任務也算；為保留查核紀錄，不能刪除。」及「可以怎麼做：若只是寫錯名稱或標準，請改用「修改」；若都是草稿，到「計畫與任務」刪除草稿後即可刪除。」。成功回 204，項目、子結構與該項目變更紀錄在同一交易刪除，另寫 `project_inspection_item.deleted`，`before` 含 `project_id`、`title`，`after=null`；稽核失敗全部回滾。停用及恢復依 IP-R23～IP-R26。 | 得／必須 | [負責人裁定（#435，2026-10-22）](https://github.com/speko-tw/inspect-flow/issues/435)；錯誤表示、權限沿用及稽核欄位為規格設計。 |
| IP-R22 | 專案查核項目改名**必須**先 trim，與同專案其他項目名稱以 Unicode casefold 比較；正規化名稱確實改變且與其他項目同名時回 409 `project_inspection_item.duplicate_name`，`error.details` 含送入的 trim 後名稱，項目、修訂、Task 與稽核均不得變更。自身不算衝突；名稱正規化後未變時**必須**跳過重複檢查，避免舊資料已有同名而阻擋說明、標準、點位等修改。套用與改名的名稱檢查須序列化。前端依 ADM-R28／ADM-AC27：只有草稿 Task 受影響時，包含改名在內均不詢問，確認儲存時送 `reinspect=true`，草稿 Snapshot 原位更新、不產生重查；送出前重讀任務，若已有派出則停下重新確認。有非草稿 Task 引用時，每次修改仍確認重查後果；只有純改名（僅標題變更）**得**預設不要並送 `reinspect=false`，仍須確認儲存；說明、標準值、點位、照片需求等其他內容變更**必須**保持未選（`null`），直到明確選擇才得儲存，純改名後混入其他內容不得沿用隱含預設，明確選要才送 `true`。後端已有引用而省略 `reinspect` 的實際變更仍回 422。 | 必須／得 | [協調者更正與補充（#435，2026-10-22）](https://github.com/speko-tw/inspect-flow/issues/435)；依 KD-55、ADM-R28，Unicode 比較、錯誤表示與序列化方式為規格設計。 |
| IP-R23 | 專案查核項目得停用及恢復；由 Admin 或同時具 （不再檢查模組開通旗標；依專案角色） 與 工程師以上角色 者操作，與刪除相同。任何項目皆可停用，未使用者建議刪除；UI 只在使用中項目的刪除說明面板提供「停用這個項目」。確認框緊鄰操作，說明「停用後不會出現在新任務的選單，既有任務與查核紀錄不受影響，之後可以恢復」。清單預設呈現啟用項目，底部收合「已停用（N）」提供恢復（亦須確認），停用項目須恢復才可修改。 | 得／必須 | [負責人指示（#717）](https://github.com/speko-tw/inspect-flow/issues/717)；[實作細節](https://github.com/speko-tw/inspect-flow/issues/717#issuecomment-6397735011)，細節為規格設計（非負責人裁定） |
| IP-R24 | 停用只改來源項目的 `is_active`，不得改變任何既有 Task（含草稿）、Snapshot、查核紀錄及照片。新增 Task 與草稿新增選用項目時不得選入停用項目；草稿原先已選取者保留，修改草稿選單只額外呈現原有的停用項目，不得將其換成其他停用項目。保留停用項目的草稿仍可派出。草稿選單標示「已停用」並說明「取消勾選後無法再加回」；新增任務表單重載項目後，裁除剛停用的勾選並提示移除的名稱；送出時才發現項目已停用（409 `project_inspection_item.inactive`），表單自動重載項目並取消該勾選，不清其他欄位，不要求使用者手動重新載入；修改草稿重載後，停用項目只保留最新計畫明細中該任務仍有的，其餘停用勾選一併取消。專案沒有啟用項目時，新增任務表單說明先到專案查核項目新增或恢復。 | 必須／不得 | [負責人指示（#717）](https://github.com/speko-tw/inspect-flow/issues/717)；[實作細節](https://github.com/speko-tw/inspect-flow/issues/717#issuecomment-6397735011)，細節為規格設計（非負責人裁定）；PR-04 |
| IP-R25 | 同名檢查包含停用項目，改名與套用範本均沿用 trim／casefold 與名稱鎖。同名衝突只要含任何啟用項目即回 409 `project_inspection_item.duplicate_name`；衝突全為停用名稱時才回 409 `project_inspection_item.inactive_name`，`details` 保留衝突名稱陣列；改名、套用 UI 均顯示「同名項目已停用，可在已停用清單恢復」；存為範本選到停用來源時顯示「來源項目已停用，請先到已停用清單恢復，才能存為範本。」，須先恢復，並回 409 `project_inspection_item.inactive_name`（TPL-R28），不在範本庫新增停用狀態；範本庫本身的同名仍依 TPL-R03。直接修改停用項目或新加入停用項目回 409 `project_inspection_item.inactive`。 | 必須 | [負責人指示（#717）](https://github.com/speko-tw/inspect-flow/issues/717)；[實作細節](https://github.com/speko-tw/inspect-flow/issues/717#issuecomment-6397735011)，細節為規格設計（非負責人裁定） |
| IP-R26 | 狀態轉換與 `project_inspection_item.deactivated`／`project_inspection_item.reactivated` 稽核事件必須在同一交易，before／after 含 `is_active`，並保留來源名稱 `title`、專案、操作者與時間；稽核失敗全部回滾。重送相同狀態回 200，不更新時間或重複寫事件。動作端點沿用冒號慣例；清單與項目詳情回傳 `is_active`。為相容既有讀取端，API 清單預設包含兩種狀態，`active_only=true` 僅列啟用；前端依 IP-R23／IP-R24 過濾。 | 必須 | [負責人指示（#717）](https://github.com/speko-tw/inspect-flow/issues/717)；[實作細節](https://github.com/speko-tw/inspect-flow/issues/717#issuecomment-6397735011)，細節為規格設計（非負責人裁定）；PR-08、PR-16 |
| IP-R27 | 計畫與任務管理**必須**採清單 → 詳情 → 獨立表單。計畫清單 `/projects/:projectId/planning`、新增計畫 `/planning/new`、計畫詳情 `/planning/:planId`（後兩者均在同專案下）；計畫改名維持詳情頁原地編輯。清單不堆疊建立表單或已選計畫詳情。 | 必須 | [負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)；PR-19 |
| IP-R28 | 任務詳情、建立、修改**必須**有獨立網址：同計畫下 `/tasks/:taskId`、`/tasks/new`、`/tasks/:taskId/edit`。修改地點、建議指派、草稿查核項目採獨立表單頁，分別由 `section=location`、`assignee`、`items` 指定；沒有 section 時預設地點。此分頁為規格設計，避免不同 API 的部分成功冒充整份儲存。任務改名維持詳情頁原地編輯，取消原因維持破壞性確認。既有 IP-R05、R07、R12、R20、R23～R26 均繼續適用。 | 必須 | [負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)；[分批定案](https://github.com/speko-tw/inspect-flow/issues/635#issuecomment-6410458831)；PR-19 |
| IP-R29 | 新頁**必須**受路由 ID 守衛與實際動作權限保護，直接輸入表單網址不得繞過權限、Plan 封存或 Task 狀態限制。重新整理維持同一資源及表單種類；建立計畫成功後到新計畫詳情，提示「已建立計畫，接著新增任務」；建立任務與儲存成功後到該任務詳情並顯示就近結果。成功導頁使用 replace，提示讀取後清掉路由 state，重新整理與上一頁不再出現。載入中不得以舊明細誤判找不到任務；載入失敗提供錯誤與重新載入。返回、取消與跨頁依 ADM-R28 保護未儲存資料；確認離開後清除草稿，回到表單不帶回已捨棄值。網址中的 Plan 必須屬於路徑專案，Task 必須屬於路徑 Plan。 | 必須 | [負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)；PR-01、PR-19 |

### 預定查完日（#778）

| 編號 | 需求 | 等級 | 依據 |
|---|---|---|---|
| IP-R31 | 建立 Plan 時**得**選填預定查完日；修改由 工程師以上角色 控制，讀取沿用 Plan 讀取權限；專案內動作仍受 （不再檢查模組開通旗標；依專案角色） 總開關約束，Admin 放行。封存 Plan 不得改日期；完成或取消後得改日期但仍不計入逾期。 | 必須／得 | KD-74、#778；權限沿用 IP-R01；封存不得改日期、完成或取消後得改日期但不計逾期為規格設計（非負責人裁定） |
| IP-R32 | 日期以 `YYYY-MM-DD` 或 `null` 傳輸；省略建立日期為空、省略修改日期保留原值、明確 `null` 清空。Plan 建立／清單／詳情／修改回應均包含 `planned_completion_date`；PATCH 得同時改名稱與日期，空 body、null 名稱與無效日期回 422，封存回 409。名稱與日期同一交易提交，失敗皆回滾。 | 必須 | #778；契約為規格設計（非負責人裁定） |
| IP-R33 | 前端建立與修改計畫資料表單**必須**提供選填日期及留空的說明，並告知逾期郵件只依 admin-dashboard ADM-R86 的開關及彙整規則寄送，不因修改日期即時寄信，詳情顯示日期或「未設日期」；日期草稿納入離頁保護，無權限或封存不得修改；改期依 ALG-R33 寫稽核。 | 必須 | KD-74、#778；介面為規格設計（非負責人裁定） |

### 專案直接建立查核項目（#1065）

| ID | 需求 | 等級 | 依據 |
|---|---|---|---|
| IP-R34 | Admin，或具該專案工程師以上角色者（不再檢查模組開通旗標，依專案角色），**得**不經範本庫直接建立 `ProjectInspectionItem`；不要求 `template.use` 或 `template.manage`。請求欄位、長度及結構驗證沿用專案項目 PATCH 與 TPL-R24；名稱 trim 後非空，以 Unicode casefold 比對同專案全部項目，包含停用項目，並沿用 IP-R22／IP-R25 的名稱鎖與 409 錯誤。新序號為該專案全部項目最大序號加一（無項目從 1 開始），配號與建立同交易且與套用序列化。初始啟用、標準修訂為 1；`source_template_name`、`applied_at`、`source_category_name`、`source_system_name` 均為空值，不偽造來源或套用時間。成功回 201 與完整項目，恰好寫一筆 `project_inspection_item.created`；項目、全部子結構及稽核同交易，失敗全數回滾。自建項目可依既有規則建立 Task、存為範本及建議加入範本庫，且不改既有授權與內容複製規則。 | 得／必須 | [KD-47](../../intents/03-decisions-and-stack.md#kd-47)、TPL-R01；[負責人指示（#1065）](https://github.com/speko-tw/inspect-flow/issues/1065) |
| IP-R35 | 專案「新增查核項目」**必須**提供共用同一列資料與穩定 ID 的表格與卡片輸入模式。桌面（`(min-width: 900px) and (pointer: fine)`）預設表格，其他預設卡片；使用者可切換，手動選擇以本機偏好記住，未手選時隨媒體條件變化。寬度小於 `40rem` 時一律卡片、不顯示切換且不套用舊手選值，但不得覆寫桌面偏好；切換須保留未填完的文字與錯誤。標題列左側為「查核項次」與「已填 N／200」計數膠囊，右側為高 44px、含勾選標記的「檢視」分段鈕（表格／卡片）；下方固定一句「逐項填寫，或從 Excel 複製後直接貼上。」。表格保持唯一空白尾列、開始輸入後自動接續，尾列名稱 placeholder 為「輸入項次名稱，自動新增下一列」；卡片零項次時顯示可直接輸入的「第 1 項」起始卡，移除最後一項後亦同，其餘不自動續卡。空白起始卡與尾列不計數、不送出。清單尾端依序為次要動作「再填一個項次」「貼上表格資料」，不 sticky；新增時已有全空尾列／尾卡就聚焦它，不重複新增，否則在尾端新增並捲動聚焦名稱。小於 `40rem` 時新增鈕全寬、貼上為下方有底線文字鈕，兩者高至少 44px。滿 200 時新增、貼上、複製停用並就近說明原因；鍵盤貼上表格資料不開預覽，直接顯示上限說明。錯誤摘要置於尾端動作下方、緊貼頁面送出列；零項次錯誤為「請至少填寫一個項次（名稱與判定）」，點擊聚焦第一項名稱，欄位錯誤仍就地顯示。不得另顯示頁底計數或通用數值例列；表格數值例「例：≥ 0.5、5～10、10 ± 0.5」置於標準欄表頭下，卡片選數值判定時置於標準內容欄下。貼上格式細節只在貼上對話框顯示。兩模式列可直接編輯、複製及移除；Enter 在表格前往下一列同欄，在卡片前往下一個可見欄位，最後一張卡的最後一欄按 Enter 則新增下一卡（全空尾卡重用）；滿 200 時焦點留在原欄位，並捲動顯示上限說明；IME 組字期間不得跳列或提交。兩模式的任一欄位貼上只在內容含 Tab，或去掉結尾換行後至少兩行時才開啟預覽，單格或單行文字交還輸入欄原生貼上，說明欄（多行輸入）沒有 Tab 的多行文字同樣原生貼上；貼上有 Tab 時以支援雙引號與儲存格換行的 TSV 解析；沒有 Tab 時才以 RFC 4180 CSV 解析，不支援空格分隔。第一列可自動略過表頭；加入時保留有內容（含未填完）的項次，取代完全空白的列與起始卡，區塊內顯示「已加入 N 個項次」；兩模式共用貼上預覽，須顯示格式、欄數基準、需修正／請確認列，逐列只顯示前 50 列、其餘以計數說明，加入超過 200 項次時停用加入並說明原因，取消預覽即清除貼上內容。標準文法與 `inspectionStandard` 一致：`≥`、`≤`、`> 標準值`、`< 標準值`（嚴格比較，不含標準值本身，全形 `＞`、`＜` 同義，不接受 `± 誤差`，TPL-R06）、`= 標準值 ± 誤差`（等於）、`下限～上限`，以及沒有比較符號的 `標準值 ± 誤差` 一律是範圍（`range`、`range_form: tolerance`，TPL-R13），數值判定須填單位；解析與格式化須可往返且不得把 `5-10` 猜為區間。無法解析時錯誤訊息一律列出全部可用寫法（「可用：≥ 1、≤ 1、> 1、< 1、= 1、5～10、10 ± 0.5」），只有輸入連字號區間（如 `5-10`）時才另提示區間改用 `～`；貼上預覽與送出驗證用同一組訊息。草稿以專案與使用者隔離存於本機、24 小時到期，進頁時清掉所有已逾期的草稿；選擇繼續或捨棄前不得覆寫舊草稿，進頁時一併清掉非目前使用者的草稿；建立成功或登出成功清除草稿，清除後（含其他分頁清除）本頁不再寫回；登入逾時（401）不清草稿也不停止暫存，同一人重新登入可接續；頁面隱藏或離開時寫出最後一次輸入；只有名稱或至少一列有內容才算尚未建立的內容，即使已暫存仍受離頁提醒。貼上預覽與草稿還原是需要先決定才能繼續的 modal 對話框（ADM-R38 已列為計畫頁以外的例外），以 portal 掛載並讓背景 inert，須有初始焦點、Esc 取消、焦點陷阱與關閉後還焦點，還原框開著時底層表單不可輸入。送出後的伺服器欄位錯誤保留到下次送出，欄位被改動後標「（待驗證）」（UDS-R32），列被移除時一併清除。建立沿用 IP-R34 單次請求；成功後以 replace 導回專案查核項目清單（瀏覽器上一頁不會回到空白新增頁），新項目標亮「剛新增」並展開白話摘要（每個項次的標準與照片數），提示附「修改這個項目」「再新增一個」兩個連結，不直接進入舊式修改頁；清單的標亮文字依來源參數化（剛新增、剛套用）。頁尾只有退出鈕「取消」與主要鈕「新增查核項目（N 個項次）」（UDS-R24、UDS-R25），不另設「暫時保存」，草稿由自動暫存保存；頁面上「新增…」字樣的鈕只有這一顆。專案查核項目修改頁（舊編輯器）只有一個 h2「修改專案查核項目」，其「再填一個項次」加入的空白項次在填寫前不算未儲存變更，不填就離開不跳離頁確認。範本庫欄位對齊由 #1163 承接。 | 必須 | 負責人指示 [#1157](https://github.com/speko-tw/inspect-flow/issues/1157)（[方案 2 決定](https://github.com/speko-tw/inspect-flow/issues/1157#issuecomment-7797281943)、[原型走查結果](https://github.com/speko-tw/inspect-flow/issues/1157#issuecomment-7798905844)）；[#1205 定案指示](https://github.com/speko-tw/inspect-flow/issues/1205#issuecomment-7886644524)；[#1226](https://github.com/speko-tw/inspect-flow/issues/1226)、[#1228](https://github.com/speko-tw/inspect-flow/issues/1228)（負責人 2026-12-21 試用回覆）；UDS-R28、UDS-R34 |

## 資料

`ProjectInspectionItem.source_template_name` 與 `applied_at` 改為可空值，另兩個來源路徑欄位維持可空值；套用而來的項目仍必須保存來源，直接建立的四欄一律空值。單一 migration 在 SQLite 與 PostgreSQL 保留所有既有來源值、子結構、Task 引用及索引；自建項目的 Task Snapshot 來源範本名稱亦得為空值。

共通 UUID、建立／修改時間及操作者欄位沿用 `database-foundation`。完整的 `Inspection Plan`、`Inspection Task`、`Task Requirement Snapshot` 欄位與關聯由本規格補充；`Project`、`User`、`ProjectMember` 沿用 `domain-model`；`ProjectInspectionItem` 的範本結構與子表沿用 `template-system`，本規格只定義 P4 擴充部分。

以下為**規格設計（非負責人裁定）**：`Inspection Plan` 以 `project_id` 關聯專案；`Inspection Task` 以 `plan_id` 關聯計畫，並有必填的 `name`（IP-R17）及選填 `zone_id` 與 `location_text`；分區外鍵必須與 Plan 所屬 Project 相同。Task 與 `ProjectInspectionItem` 採多對多關聯，可用 Task 項目明細表實作；每筆明細保存對應專案項目及建立當時的 `Task Requirement Snapshot`，不得以目前範本或目前專案項目內容靜默覆寫歷史。KD-55 選「不要」重新查核時，Snapshot 文字更正是明確例外，必須保留變更紀錄；其餘歷史需求仍須可追溯。精確欄位型別、唯一性、快照子表及刪除約束由 T1 設計並以 migration 驗收。

<a id="開工門檻逐實體比對"></a>
### 開工門檻逐實體比對

依 [README 部分凍結規則](../README.md#partial-freeze)，逐項核對 G-07 部分裁定、已由 [KD-75](../../intents/03-decisions-and-stack.md#kd-75) 定義的 Report 狀態，以及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-56、KD-61、KD-62）；「字面命中」只以引用另一實體 UUID 的欄位，不作為對被引用實體本身的阻擋。KD-56 明確點名 Plan／Task，已裁定行為依 KD-42、KD-55～KD-57；本文未裁定的資料表示與剩餘狀態邊界均標為規格設計（非負責人裁定），不宣稱為負責人裁定。

| 實體 | 門檻與原文理由／選項比對 | 結論與理由 |
|---|---|---|
| `Inspection Plan` | interval 歸屬議題（KD-36）的理由明列 `Inspection Plan`，兩種歸屬立場是 interval 屬 Template 或屬 Plan 輸入；KD-36 已定 MVP 不設 interval，未來選用欄位留待該功能。照片版本模型（KD-32）只談 Evidence 的兩版與儲存鍵；照片流程（KD-61）只談編輯結果何時可見、何時上傳及重試；報告選圖與核可（KD-34）只談 Evidence 核可治理，另有缺圖能否出報表等餘項（OQ-07）；刪除與保留（KD-62）只談 Evidence 刪除、報告引用及保留期限；KD-75 是 Report 狀態；G-07 是 Report 快照及版次；KD-54 是 Result 欄位。以上均未要求 Plan 新欄位或狀態。KD-56 明列 Plan 狀態，已裁定部分依 KD-56；派出前狀態、空 Plan 等細節在本規格標示規格設計。 | 凍結 MVP Plan 對 Project 關聯及需求 IP-R01、R06、R09。未來 interval 不在凍結欄位內；KD-75／G-07 與已裁定的 KD-32、KD-34、KD-54、KD-61、KD-62 的選項不改變 Plan 本身欄位或狀態。KD-56 沒有涵蓋的細節不冒稱負責人裁定。 |
| `Inspection Task` | interval 歸屬議題（KD-36）理由明列 Task 與 Snapshot，兩種歸屬立場決定的是未來 interval 歸屬；KD-36 已排除 MVP interval。架構基準 §13.1 的儲存鍵範例路徑（KD-32、PR-02）含 `<task_id>`，此為引用 Task 的 ID，不增加 Task 欄位或改其規則；KD-32、KD-61、KD-34、KD-62 的原文選項分別限於 Evidence 原圖、編輯上傳時序、Variant 核可、Evidence 刪除保留，未要求 Task 欄位或狀態改動。KD-75／G-07 僅 Report 狀態與報告快照邊界。任務完成判定依賴 Result 資料（KD-54）與伺服器端覆核（PR-01、PR-16）；完成所需資料已依 KD-54 裁定，Task 的狀態轉換與伺服器覆核由 state-machines 定義，不新增 Task 欄位。KD-56 明列 Task 狀態與更正例外；KD-42、KD-55、KD-56 已裁定的業務行為照文引用，未裁定的細節以規格設計標示。 | 凍結 Task 對 Plan 關聯及需求 IP-R02～R09。KD-32 的 `task_id` 僅作 ID 引用，不改 Task 本身欄位／規則；完成條件所需的 Result 資料依 KD-54，Task 狀態行為由 state-machines 負責；Evidence／Report／Result 議題不改 Task 定義。KD-56 的未知細節依規格設計明示，不升格為負責人裁定。 |
| `ProjectInspectionItem`（P4 擴充） | interval 歸屬議題（KD-36）選項討論 Template Item 與 Plan 的 interval 歸屬，KD-36 已定 MVP 項目由內業事先提供；KD-32、KD-61、KD-34、KD-62 分別談照片儲存、上傳編輯、核可、刪除政策，會影響被參照的歷史證據，不改此專案項目的欄位契約。KD-75／G-07 是 Report 狀態及快照；KD-54 的 Result 欄位由 `template-system`／Result 責任規格定義，不在 P4 擴充。KD-56 明列標準變更與未開始 Task，KD-55 已定修改及重查流程；套用表示列作規格設計。 | 凍結本規格限定的 P4 標準修改與影響追蹤責任（IP-R03、R04）；不含 interval、Evidence 刪除或 Report／Result 欄位。KD-55 業務規則依原文，未定資料表示標為規格設計。 |
| Task 項目關聯 | interval 歸屬議題（KD-36）原文問 interval 是否快照至 Task Requirement Snapshot，沒有裁定未來 interval；MVP 無 interval。KD-32、KD-61、KD-34、KD-62 只改 Evidence 本身及照片生命週期，沒有指定 Task 項目關聯鍵。KD-75／G-07 只問 Report 狀態、快照時點與版次；KD-54 只問 Result 語意。KD-56 及 KD-55 補充明列只影響被修改項目；一筆 Task 得含多項目已依 #103 裁定。 | 凍結多項目關聯及項目級影響範圍（IP-R02～R04）；關聯表／明細表的具體結構是規格設計（非負責人裁定）。未來 interval、Evidence 與 Report 規則不納入此關聯。 |
| `Task Requirement Snapshot` | interval 歸屬議題（KD-36）原文直接問 interval 是否快照到此實體，兩種歸屬立場尚有未來分歧；KD-36 已裁定 MVP 不設 interval，因此本期不存 interval。KD-32、KD-61、KD-34、KD-62 原文分別涉及 Evidence 版本、上傳編輯、核可、Evidence 獨立刪除／報告引用，不要求改 Snapshot 欄位；KD-55 作廢照片及結果另依其明確裁定保留歷史。KD-75／G-07 的選項只談 Report 狀態及 Report Snapshot 邊界；KD-54 的 Result 內容不是需求快照欄位。KD-03、PR-04 要求建立 Task 時有需求快照，KD-55「不要」是更正例外；未決新舊標準表示明標為規格設計。 | 凍結建立時保存項目需求、不可靜默覆寫及 KD-55 更正／作廢歷史責任（IP-R03、R04）。未來 interval 不進本期 Snapshot；具體欄位／子表及新舊版本並存方式是規格設計（非負責人裁定）。 |

任務組成依負責人[情境裁定](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5969654262)：一筆 Task 得含多筆查核項目；具體多對多關聯或明細表是**規格設計（非負責人裁定）**。依[補充裁定](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5970063986)，選擇 KD-55 重查時只標示受影響項目的既有需求、結果與照片為「標準變更作廢」，保留並可查找；Task 其他項目與結果不變，Task 回到 `IN_PROGRESS` 以待重新查核。來源 Task 若為 `DRAFT`，則同一 Task 更新受影響標準及 Snapshot，不作廢、不改狀態、不建立新 Task。這項補充依負責人留言 5970063986；#346 是追蹤 issue，對應 PR #347 已合併。本項目明細各自保存狀態及歷史，是**規格設計（非負責人裁定）**。Task 另記可空的 `assignee_id` 作為建議指派；實際查核者是 Task 領域資料，暫定欄位為 `started_by`、`completed_by`（及相應時間欄位），非 AuditLog 替代物。

**規格設計（非負責人裁定）**：Plan 建立時為 `DRAFT`，空 Plan 保持 `DRAFT`；Task 建立後為 `DRAFT`，現場不可見。未派出的 `DRAFT` Task 不是 `CANCELLED`，不納入全數取消的判定。首次派出前 Plan 維持 `DRAFT`；具權限的內業派出 Task 後，該 Task 才對現場可見，首筆派出使 Plan 成為 `IN_PROGRESS`。任何 `DRAFT` Task 都阻止 Plan 成為 `COMPLETED`；新增 `DRAFT` Task 至 `COMPLETED` Plan 時，Plan 回到 `IN_PROGRESS`。Plan 狀態依當前 Task 重新衍生；`有缺失` 是顯示旗標，不是 Plan 或 Task 狀態。

KD-55 原 SM-Q03 技術提案是整筆 Task 作廢並建立新 Task；本規格依 2026-10-03 補充裁定改為項目級作廢，不再採用整筆 Task 取代。Task 項目明細各自保存狀態與歷史，只有受影響項目的結果／照片標記「標準變更作廢」；既有 Task 保持原識別碼並回到 `IN_PROGRESS`。原 Task 是 `DRAFT` 時直接更新該筆 Task 的標準及 Snapshot，不作廢也不更改狀態。上述流程及每項狀態欄位是依補充裁定形成的**規格設計（非負責人裁定）**；已合併的 `state-machines` SM-Q03 已反映 KD-55 項目級行為。

Plan 的有效狀態為 `DRAFT`、`IN_PROGRESS`、`COMPLETED`、`CANCELLED`；另有 `ARCHIVED` 封存狀態。依 KD-56，任何狀態皆可封存；封存中的 Plan 及所屬 Task 均唯讀。取消封存後依當前 Task 狀態重算 Plan 狀態，不保存或還原 `archived_from_status`（**規格設計（非負責人裁定）**）。已合併的 `state-machines` SM-Q03 已反映 KD-55 項目級規則。至少一筆 Task 且全部取消時 Plan 為 `CANCELLED`；至少一筆完成且其餘均取消時為 `COMPLETED`；零 Task 維持 `DRAFT`。Task 狀態為 `DRAFT`、`PENDING`、`IN_PROGRESS`、`COMPLETED`、`CANCELLED`；`DRAFT` 可硬刪除、不可取消，派出後為 `PENDING`，`PENDING`／`IN_PROGRESS` 得取消並可恢復至取消前狀態，完成 Task 不可取消。`有缺失` 為旗標而非狀態（**規格設計（非負責人裁定）**）。含 `DRAFT` Task 的 Plan 不得為 `COMPLETED`。任何 Task 仍有待重查項目時不得完成；KD-55 觸發的項目重查只讓原 `COMPLETED` Task 轉為 `IN_PROGRESS`，`PENDING`／`IN_PROGRESS` Task 維持原狀。項目層級狀態／待重查表示為規格設計（非負責人裁定）。

`ProjectInspectionItem` 的來源範本名稱、套用時間、套用當下工程類別／系統名稱快照與既有結構沿用 `template-system` TPL-R08。舊資料若沒有來源路徑，欄位保持空值，不得依可能重複的來源名稱推測；前端需清楚呈現此資訊未知。其他欄位由本規格增補，以支援後續任務建立、修改影響追蹤及 KD-55 作廢／更正紀錄。任何歷史任務資料不得因來源項目變動而無聲改寫。

`project_inspection_item.updated` 是 KD-55 項目修改及重新查核選擇的 AuditLog 事件；事件目錄的 `before`／`after` 登記項目修改欄位與所選重新查核旗標。DRAFT Task 硬刪除另以 `inspection_task.deleted` 記錄 Task 識別碼、操作者、時間及內容摘要；刪除事件與硬刪除在同一交易寫入。Task 名稱修改以 `inspection_task.renamed` 記錄修改前後名稱（IP-R17）；Task 取消以 `inspection_task.cancelled` 記錄原因、操作者、時間及狀態；恢復以 `inspection_task.restored` 記錄操作者、時間及恢復前後狀態，不記恢復原因。Task 地點修改以 `inspection_task.location_updated` 記錄 Task 識別碼、操作者、時間及修改前後的 `zone_id`／`location_text`，與地點更新在同一交易寫入。草稿 Task 查核項目替換以 `inspection_task.items_updated` 記錄 Task 識別碼、操作者、時間及修改前後的項目 ID 與名稱（`{項目 ID: 名稱}` 對照），與項目重建在同一交易寫入，集合未變時不寫入（IP-R20）。上述新增事件的代碼與欄位為**規格設計（非負責人裁定）**，由 T2 登記。Task 的 `started_by`、`completed_by` 是領域資料欄位，與上述 AuditLog 事件用途不同。

## 介面

下列路徑與方法為**規格設計（非負責人裁定）**；實作須遵守 [api-conventions](../api-conventions/spec.md)，權限代碼依 `authentication`／`domain-model` 登記，預設拒絕。KD-55／KD-56 已是合併意圖；KD-55 項目級重查依負責人補充裁定，`state-machines` 的 SM-Q03 已依 KD-55 項目級裁定同步；本規格凍結範圍見標頭。

| 方法 | 路徑 | 用途 | 權限 |
|---|---|---|---|
| GET | `/api/v1/projects/{project_id}` | 讀取單一專案基本資料（`id`、`project_code`、`name`、預計起訖日、`company_role`）；Project 不設狀態欄位（DOM-R43） | 專案成員依角色可讀 |
| GET | `/api/v1/projects/{project_id}/workflow-summary` | 讀取專案識別、依角色裁切的流程計數、待辦步驟與主要步驟，以及 `can_apply_templates`（工程師以上可為 true）；不得回傳舊模組權限碼 | 專案成員依角色可讀；Admin 依系統管理規則 |
| GET | `/api/v1/projects/{project_id}/inspection-plans` | 列出專案計畫 | 專案成員依角色可讀 |
| POST | `/api/v1/projects/{project_id}/inspection-plans` | 建立計畫，初始為 `DRAFT` | 查核人員以上角色 |
| GET | `/api/v1/projects/{project_id}/zones` | 列出專案分區 | 專案成員依角色可讀 |
| POST | `/api/v1/projects/{project_id}/zones` | 新增專案分區 | 工程師以上角色 |
| PATCH | `/api/v1/projects/{project_id}/zones/{zone_id}` | 修改分區名稱 | 工程師以上角色 |
| DELETE | `/api/v1/projects/{project_id}/zones/{zone_id}` | 刪除未被 Task 引用的分區；被引用時回 409 | 工程師以上角色 |
| GET | `/api/v1/inspection-plans/{plan_id}` | 讀取計畫、任務與摘要 | 專案成員依角色可讀 |
| PATCH | `/api/v1/inspection-plans/{plan_id}` | 修改計畫資料；用戶端不得直接設定狀態 | 工程師以上角色 |
| POST | `/api/v1/inspection-plans/{plan_id}/tasks` | 由一筆或多筆專案查核項目建立一筆 `DRAFT` Task 及各項 Snapshot；輸入 `name`（必填，IP-R17）作為任務名稱，`zone_id`、`location_text` 作為地點；現場不可見 | 工程師以上角色 |
| POST | `/api/v1/inspection-tasks/{task_id}:dispatch` | 內業派出草稿任務，使其對現場可見；第一筆派出時 Plan 進入 `IN_PROGRESS`，回應含首次派送時間 `dispatched_at` | 工程師以上角色 |
| POST | `/api/v1/inspection-tasks/{task_id}:assign` | 設定或清除建議執行人 | 工程師以上角色 |
| POST | `/api/v1/inspection-tasks/{task_id}:start` | 開始執行任務 | 查核人員以上角色 |
| POST | `/api/v1/inspection-tasks/{task_id}:complete` | 提交任務完成動作；0.7.x 起接收選填 `proxy_entry`、`actual_inspector`，依 [CMV-R09、CMV-R22](../completion-validation/spec.md#需求) | 查核人員以上角色 |
| DELETE | `/api/v1/inspection-tasks/{task_id}` | 硬刪除尚未派出的 `DRAFT` Task；派出後不得刪除 | 工程師以上角色 |
| POST | `/api/v1/inspection-tasks/{task_id}:cancel` | 取消已派出且未完成的 Task，body 必含原因；保存取消前狀態、結果及照片。封存 Plan 下不得操作 | 工程師以上角色 |
| POST | `/api/v1/inspection-tasks/{task_id}:restore` | 恢復已取消任務至取消前狀態，若取消期間標準變更則恢復時依目前標準標記受影響項目待重查；body 不含原因 | 工程師以上角色（沿用取消權限；規格設計，非負責人裁定） |
| PUT | `/api/v1/inspection-tasks/{task_id}/items` | 取代未封存 Plan 下 `DRAFT` Task 的查核項目集合（`{ "item_ids": UUID[] }`）；依目前專案項目重建明細與 Snapshot，寫入 `inspection_task.items_updated`；已派出 Task 或封存 Plan 回 409，集合相同時不重建；回應為完整 Task 表示（IP-R20） | 工程師以上角色 |
| PATCH | `/api/v1/inspection-tasks/{task_id}` | 修改 `DRAFT`、`PENDING`、`IN_PROGRESS` Task 的地點（IP-R10）或名稱（IP-R17），兩者不得在同一請求；已完成、已取消 Task 或封存 Plan 下拒絕；回應含 `name` 與 `zone: {id, name}`，任務名稱與分區名稱都隨 Task 讀取授權回傳 | 工程師以上角色 |
| GET | `/api/v1/inspection-tasks/{task_id}` | 讀取任務及需求快照；回應內嵌所屬分區 `{id, name}`，不另要求 `project_zone.read`；另含 `plan`、`started_by_user`、`completed_by_user`（IP-R19） | 具專案查閱權 或 查核人員以上角色（非 DRAFT）；DRAFT 另須 IP-R09 的同專案內業存取權，否則回 404（#914 澄清） |
| POST | `/api/v1/inspection-plans/{plan_id}:archive` | 封存任何有效狀態的計畫 | `inspection_plan.archive` |
| POST | `/api/v1/inspection-plans/{plan_id}:unarchive` | 取消封存並依目前 Task 狀態重算 Plan 有效狀態 | `inspection_plan.unarchive` |
| POST | `/api/v1/projects/{project_id}/inspection-items` | 直接建立專案查核項目，成功回 201 與完整項目；來源四欄為 null，依 IP-R34 驗證、配號及同交易稽核 | 工程師以上角色，Admin 例外；不要求範本模組權限 |
| PATCH | `/api/v1/projects/{project_id}/inspection-items/{project_inspection_item_id}` | 修改專案查核項目及子表；契約見下 | 工程師以上角色 |
| DELETE | `/api/v1/projects/{project_id}/inspection-items/{project_inspection_item_id}` | 僅刪除未被任何 Task 明細引用的專案項目；成功 204、有引用 409 `project_inspection_item.in_use`，同交易清除變更紀錄並寫稽核（IP-R21） | 工程師以上角色 |
| POST | `/api/v1/projects/{project_id}/inspection-items/{project_inspection_item_id}:deactivate` | 停用來源，回 200 項目詳情，不變更既有 Task | （不再檢查模組開通旗標；依專案角色） ＋ 工程師以上角色，Admin 例外 |
| POST | `/api/v1/projects/{project_id}/inspection-items/{project_inspection_item_id}:activate` | 恢復選用，回 200 項目詳情 | 同上 |
| GET | `/api/v1/inspection-plans/{plan_id}/tasks` | 以 cursor 列出計畫任務 | 專案成員依角色可讀 |
| GET | `/api/v1/projects/{project_id}/inspection-tasks` | 以 cursor 列出專案 Task；現場查核者看不到 DRAFT Task；可用選填的 `status`、`needs_reinspection=true` 篩選，依派出時間（草稿依建立時間）新到舊排序，每筆另含 `plan`、`item_summary`（IP-R18） | 具專案查閱權 或 查核人員以上角色 |
| GET | `/api/v1/projects/{project_id}/workflow-summary` | 回傳成員、查核項目、分區、計畫與角色可見 Task 聚合數量，以及依序排列的 `next_steps` | 專案成員依角色可讀；Admin 依系統管理規則 |
| GET | `/api/v1/projects/{project_id}/inspection-items/{project_inspection_item_id}/tasks` | 列出使用此專案查核項目的 Task，含 Plan 名稱、封存狀態與 Task 狀態，供修改前確認影響 | 工程師以上角色 |
| GET | `/api/v1/projects/{project_id}/inspection-task-assignees` | 列出同專案且具 查核人員以上角色 的可指派成員 | 工程師以上角色 |
| GET | `/api/v1/field/inspection-tasks` | 由 Field 查詢跨專案已派 Task；預設本人，支援全部範圍、專案篩選及 cursor | Admin 或任何專案的 查核人員以上角色；逐筆只回有權限資料 |
| GET | `/api/v1/field/inspection-tasks/{task_id}` | Field 安全詳情，只回目前需求快照及必要顯示欄位；隱藏草稿與無權限資源 | 查核人員以上角色；不存在、DRAFT 或無權限回 404 |

被引用分區的刪除端點 `DELETE /api/v1/projects/{project_id}/zones/{zone_id}` 回 409 `project_zone.in_use`。

分區同名的新增與改名端點遇到衝突時，回 409 `project_zone.name_conflict`。

動作與固定角色門檻**規格設計（非負責人裁定）**：P3 依 DOM-R19 的固定角色逐層包含；Admin 依系統管理例外，P1 維持既有授權且不新增舊模組權限碼。各 task 門檻如下：

| 固定角色門檻 | 用途 |
|---|---|
| 查閱人員以上 | 讀取專案分區 |
| 工程師以上角色 | 管理專案分區 |
| 查閱人員以上（草稿 Task 另依 IP-R09） | 讀取計畫與所屬任務 |
| 工程師以上角色 | 建立計畫 |
| 工程師以上角色 | 修改計畫非狀態資料 |
| 工程師以上角色 | 封存任何有效狀態的計畫 |
| 工程師以上角色 | 取消封存計畫 |
| 查閱人員以上（草稿 Task 另依 IP-R09） | 讀取任務 |
| 工程師以上角色 | 修改非狀態欄位，包括地點與草稿 Task 的查核項目集合；地點僅可在 `DRAFT`、`PENDING`、`IN_PROGRESS` Task 修改，查核項目集合僅可在未封存 Plan 下的 `DRAFT` Task 修改 |
| 工程師以上角色 | 建立任務 |
| 工程師以上角色 | 派出任務並使其對現場可見 |
| 工程師以上角色 | 修改建議指派人 |
| 查核人員以上角色 | 開始與完成任務 |
| 工程師以上角色 | 刪除尚未派出的草稿 Task |
| 工程師以上角色 | 取消或恢復任務；恢復沿用相同角色門檻（規格設計，非負責人裁定） |
| 工程師以上角色 | 修改專案查核項目；沿用 `template-system` TPL-R09，不新增舊模組權限碼 |

修改專案查核項目的 PATCH body 可帶項目欄位及完整子表集合；未提供的頂層欄位不變，若提供查核項次、標準、實測欄位或照片需求集合，該集合以完整取代方式處理，並套用與範本相同的結構驗證（每個項次恰好一筆照片需求、項次 `sequence` 不重複等），不符回 422。若有 Task 使用此專案查核項目，body **必須**帶布林值 `reinspect`；未提供時回 422 `project_inspection_item.reinspection_choice_required`。沒有任何 Task 使用時可省略，由後端判斷。整次修改、KD-55 選擇、Snapshot 更新／項目級結果及照片作廢須在同一交易內完成；任何一步失敗則全部回滾。「要」時只將相關 Task 明細中的受影響項目標示「標準變更作廢」，保留可搜尋的舊 Snapshot、結果與照片；`COMPLETED` Task 回到 `IN_PROGRESS`，`PENDING`／`IN_PROGRESS` Task 維持原狀，僅將受影響項目標記待重查；原 Task 為 `DRAFT` 則更新同一 Task 的標準與 Snapshot，不作廢、不改狀態。「不要」時更新相關 Task 的 Snapshot 文字，結果、照片、狀態不變。已取消 Task 遇標準變更時，在恢復操作依目前標準處理，規則見 IP-R07。

### API 表示與請求契約（規格設計，非負責人裁定）

- 直接建立專案項目的 body 為 `{ "title": string, "instruction"?: string, "inspection_points"?: ProjectPoint[] }`：`title` 必填並 trim，請求上限 256 字元；`instruction` 預設空字串、上限 2000 字元；`inspection_points` 預設空集合、最多 200 筆，未使用項目得暫時沒有項次（IP-R14）。子結構沿用 PATCH 的欄位與 TPL-R24 驗證，新項次／欄位的伺服器 `id` 不接受非空值，`client_id` 與數值標準綁定仍依既有契約。來源、序號、狀態、修訂與 `reinspect` 由伺服器決定，不得提交。422 欄位錯誤依共用請求驗證與 TPL-R24 回 `error.fields`；名稱衝突沿用 IP-R25 的 code 與 `details`。回應為項目詳情（含項次完整結構），四個來源欄位均為 JSON null。

- 單一專案 GET 對具 `inspection_plan.read` 的專案成員只回 `id`、`project_code`、`name`、`planned_start_date`、`planned_completion_date`。Admin 回傳 `client_name`、`site_location` 與 `warnings` 等完整欄位。Project 沒有狀態欄位（DOM-R43），因此回應不含 `status`；依 #361 審查裁決不新增衍生狀態。Plan 建立 body 為 `{ "name": string, "planned_completion_date"?: "YYYY-MM-DD" | null }`；PATCH 得選填名稱與日期，至少帶一個欄位，省略日期保留原值、明確 null 清空（IP-R32），禁止提交狀態。Plan 回應含 `id`、`project_id`、`name`、`status`、`archived`、`planned_completion_date`（日期字串或 null）、`created_at`、`updated_at`。計畫列表為 `{items, next_cursor}`，不內嵌 Tasks；單筆 Plan 詳情可內嵌 Tasks。
- 建立 Task body 為 `{ "name": string, "item_ids": UUID[], "zone_id": UUID|null, "location_text": string|null, "suggested_assignee_id": UUID|null }`。`name` 必填，trim 後 1～128 字元，Task 回應回傳 trim 後的值（IP-R17）。Task 回應含 `id`、`project_id`、`plan_id`、`name`、`status`、`inspection_level`、`dispatched_at`、`zone_id`、`zone: {id,name}|null`、`location_text`、`assignee_id`、`assignee: {id,username,name_zh}|null`、`started_by`、`completed_by`、`cancellation_reason`、`cancelled_from`、`items`、建立與修改時間。`items` 含項目 ID、明細狀態、`needs_reinspection`、目前及歷史 Snapshot；Snapshot 含修訂、來源標準修訂、項目名稱／指示、來源範本名稱、有效性、作廢原因／時間與完整查核項次。
- 請求欄位上限（SEC-004，規格設計，非負責人裁定）：為擋下超大 payload，請求欄位在到達資料庫前先限制長度。計畫、分區與 Task 名稱 body 上限 512 字元、`location_text` 1024 字元、取消原因 `reason` 與項目 `instruction` 2000 字元、項目 `title` 256 字元，`item_ids` 與 `inspection_points` 各最多 200 筆；超過回 422 `request.validation_failed`。計畫、分區與 Task 名稱仍以 128 字元、`location_text` 仍以 256 字元為業務上限，超過這兩個值但未達請求上限時，維持回 `inspection_plan.invalid_name`、`project_zone.invalid_name`、`inspection_task.invalid_name`、`inspection_task.invalid_location`。巢狀項次欄位的上限見 [template-system](../template-system/spec.md#介面)。
- `:assign` body 為 `{ "assignee_id": UUID|null }`；`:cancel` body 為 `{ "reason": string }`；`:restore`、`:dispatch`、`:start`、`:archive`、`:unarchive` 不收 body；`:complete` 在 0.7.x 前不收 body，0.7.x 起只接受選填 `proxy_entry`、`actual_inspector`（依 CMV-R09、CMV-R22）。Task 地點 PATCH body 必含 `zone_id` 與 `location_text`，成功回應為完整 Task 表示，含分區 ID／名稱。Task 名稱修改使用同一個 PATCH 端點，body 只含 `name`（IP-R17）；`name` 與 `zone_id`、`location_text` 不得在同一請求，違反回 422 `request.validation_failed`；成功回應為完整 Task 表示，含 `name`，名稱與目前相同時回 200、不寫稽核、不更新 `updated_by`、`updated_at`。 草稿 Task 查核項目 PUT body 只含 `item_ids`（IP-R20）；空陣列與重複 ID 不在請求層擋下，而是在檢查 Plan 與 Task 狀態之後才回 422，所以封存 Plan 或已派出 Task 送出不合法項目時仍回 409；只有 UUID 格式錯誤與超過 200 筆在請求層先回 422 `request.validation_failed`。成功回應為完整 Task 表示。
- Task 清單端點包含 Plan 下的 `/inspection-plans/{plan_id}/tasks`、專案下的 `/projects/{project_id}/inspection-tasks`，以及按專案查核項目列出的 `/projects/{project_id}/inspection-items/{project_inspection_item_id}/tasks`；三者均回 `{items, next_cursor}`；專案下的清單另支援 `status`、`needs_reinspection=true` 篩選與派出時間排序，每筆含 `plan`、`item_summary`（IP-R18）。專案計畫列表不得內嵌 Task。項目影響列表的每筆回應另含 `plan_name`、`plan_archived`、`has_result`；`has_result` 為真表示該項目在該 Task 有未作廢的結果或有效照片（未刪除、未作廢），照片隨 0.6.x `field-evidence`、結果隨 0.7.x `completion-validation` 上線，兩者上線前恆為 `false`。
- `workflow-summary` 回應欄位包含 `can_apply_templates`（依 TPL-R09 判斷同專案工程師以上套用能力），以及 `member_count`、`inspection_item_count`、`zone_count`、`plan_count`、`task_counts`、`pending_reinspection_task_count` 與 `next_steps`。`task_counts` 固定包含 `DRAFT`、`PENDING`、`IN_PROGRESS`、`COMPLETED`、`CANCELLED` 五個整數欄位；`pending_reinspection_task_count` 計算至少有一筆待重查項目的不同 Task 數。聚合須由資料庫計數，不得先載入全部資料列。 `inspection_item_count` 僅計啟用項目；全停用時「下一步」回到新增查核項目，可從已停用清單恢復。
- `next_steps` 固定依序回傳 `{code, count}`：`add_members`（成員數）、`add_inspection_items`（查核項目數）、`create_plan`（計畫數）、`create_tasks`（未取消任務數，0 且具建立權限時提示建立任務）、`dispatch_draft_tasks`（可見 DRAFT Task 數）、`complete_reinspection`（待重查 Task 數）。前三項的 count 為 0 時代表該步驟尚未完成；後兩項大於 0 時代表存在待處理工作。前端依此順序選取第一個符合條件的下一步。
- 此端點的讀取權限沿用專案讀取權限：非 Admin 必須是該專案成員且具專案查閱人員以上固定角色，Admin 依系統管理例外。不具 IP-R09 同專案工程師以上草稿能力者不會取得 DRAFT 的 `task_counts` 或 DRAFT 導引數；其他 Task 狀態與待重查數依其可見 Task 計算。Admin 可讀全部狀態。專案其他彙總欄位只取路徑專案的資料。
- 權限不足回 `403 permission.denied`；通過權限檢查後專案不存在回 `404 resource.not_found`。非 Admin 查詢不存在或非成員專案依 AUT-R19 回 403。
- 可指派候選人端點只回同專案成員中具 查核人員以上角色 權限者；列表外型為 `{items, next_cursor}`。候選人須在資料庫以成員、角色及權限關聯一次篩選，並在資料庫套用既有 `created_at, id` 排序、cursor 與 limit，不得先逐一讀取成員權限或載入全部候選人再分頁；SELECT 次數不得隨專案成員數線性增加。項目影響列表需 工程師以上角色；候選人列表需 工程師以上角色。
- 查閱人員以上可讀 Plan 顯示所需的專案分區名稱及分區列表；Task 回應內嵌 `zone` 不額外要求另一個權限碼。
- 具 查核人員以上角色 或 具專案查閱權 的使用者可讀非 DRAFT Task；不具 IP-R09 同專案工程師以上草稿能力的使用者讀取 `DRAFT` Task（Plan 詳情、Plan 任務列表、專案任務列表或 Task 詳情）一律隱藏；Task 詳情回 404 `resource.not_found`，列表不包含該 Task（依維護者決定（#624，2026-10-16））。
- 具體錯誤：不存在的資源回 404 `resource.not_found`。Plan／Task 是 global ID 路徑；所有單筆 Plan／Task 讀取、建立子 Task、修改、刪除、狀態轉換、封存及取消封存操作，非專案成員不論資源是否存在均回 404 `resource.not_found`，避免洩漏存在性；專案成員缺少對應操作權限依 AUT-R19 回 403 `permission.denied`，Admin 可操作。專案範圍的計畫／任務／項目影響列表先檢查專案權限，非成員回 403，且不查詢或回傳單筆資源存在資訊。Zone／項目以 `project_id` 為路徑範圍；資源屬於另一專案時回 404 `resource.not_found`，不洩漏跨專案存在性。所有格式錯誤的路徑 UUID 均在權限判斷前回 422 `request.validation_failed`，Admin 亦同。非法狀態轉換、封存中修改、地點不可修改、分區名稱重複或分區仍被引用分別回 409 `inspection_task.invalid_transition`、`inspection_plan.archived`、`inspection_task.location_locked`、`project_zone.name_conflict`、`project_zone.in_use`。取消原因 trim 後為空回 422 `inspection_task.reason_required`；Task 缺少項目、項目不屬於專案、分區缺少／不允許／跨專案、地點文字超過 256 字元、指派人不是同專案且具 查核人員以上角色 的非 Admin 成員、項目重查選擇未提供，分別回 422 `inspection_task.items_required`、`inspection_task.invalid_project_item`、`inspection_task.invalid_zone`、`inspection_task.invalid_location`、`inspection_task.invalid_assignee`、`project_inspection_item.reinspection_choice_required`。Plan／分區名稱 trim 後為空或超過 128 字元，分別回 422 `inspection_plan.invalid_name`／`project_zone.invalid_name`；Task 名稱 trim 後為空或超過 128 字元回 422 `inspection_task.invalid_name`（建立與改名相同）；更新項目修訂未增加回 422 `project_inspection_item.revision_not_increased`；Task 有待重查項目未完成時回 422 `inspection_task.items_incomplete`。Task 改名依序檢查權限（403）、名稱格式（422）、Plan 是否封存、Task 狀態：封存 Plan 下回 409 `inspection_plan.archived`，`COMPLETED`、`CANCELLED` Task 回 409 `inspection_task.invalid_transition`（IP-R17）。所有 404 使用共用 `resource.not_found`。 草稿 Task 查核項目 PUT（IP-R20）沿用上述 `inspection_task.items_required`、`inspection_task.invalid_project_item`、`inspection_task.item_without_points`，並先以 409 `inspection_plan.archived`、`inspection_task.invalid_transition` 回應封存與狀態，再驗證項目。建立 Task 與草稿項目 PUT 的項目驗證順序均見 IP-R20。
- Field API `GET /api/v1/field/inspection-tasks` 的回應為 `{items,next_cursor}`；每筆只含 `id`、`project_id`、`project_name`、`name`、`status`、`dispatched_at`、`location: {zone_name,location_text}`、`suggested_assignee: {name_zh,is_active}|null`、`plan_archived`（清單已排除封存計畫，固定 false；詳情依所屬 Plan 回傳）。`GET /api/v1/field/inspection-tasks/{task_id}` 另含 `items`，每項只含目前 Snapshot 的標題、指示及查核點（文字／量測／照片要求）；不回傳 Plan ID、其他資料庫關聯 ID、其他人帳號、歷史 Snapshot 或內業專用欄位，但量測欄位 `id` 與 `numeric_standard.measurement_field_id` 為對應關係所需的例外。列表使用 `assigned_to_me=true` 預設篩選，可設 `false`；可選 `project_id`、`cursor`，`limit` 預設 50、範圍 1–100，排序及 cursor 均為 `dispatched_at DESC, id DESC`；量測欄位依 `sort_order, id` 排序。非 Admin 的專案可見範圍須由資料庫一次套用成員、角色與 查核人員以上角色 權限關聯篩選；Admin 直接查詢符合條件的任務，不得先載入所有專案 ID。SELECT 次數不得隨該使用者的專案數線性增加。未登入 401；非 Admin 列表無任何專案 inspect 權限或指定專案無權限回 403 `permission.denied`；Admin 即使沒有專案權限或指定不存在的 `project_id` 仍回 200 空頁；有權限但無符合資料回 200 空頁；Field 詳情不存在、DRAFT 或無 inspect 權限一律回 404 `resource.not_found`。
- 專案查核項目 PATCH body 為空或所有指定欄位與目前值相同時，回 200 與目前完整項目，`affected_tasks` 為空；不得更新修訂、建立變更列或寫稽核（依維護者決定（#624，2026-10-16））。其他成功 PATCH 回應包含修改後完整項目、`reinspection_selected`，以及 `affected_tasks`。每筆 Task 記錄 `task_id`、`prior_status`、目前 `status`、`needs_reinspection` 與處理動作 `draft_updated`、`returned_to_in_progress`、`needs_reinspection`、`updated` 或 `apply_current_standard_on_restore`。
- 專案查核項目 PATCH 的點位與實測欄位帶 `id`（IP-R13）：`id` 不屬於該項目回 422 `request.validation_failed`；選「不要」（`reinspect: false`）時增減項次、新增或刪除實測欄位、改變欄位類型，以及改變照片張數、判定標準種類（數值／文字／無）、數值標準綁定的欄位與單位，都回 422 `project_inspection_item.structure_locked`（提示改選「要」）；已被 Task 使用的項目改成零項次回 422 `project_inspection_item.points_required`；建立 Task 時選到沒有項次的項目回 422 `inspection_task.item_without_points`（IP-R14）。錯誤碼為規格設計（非負責人裁定）。

若被修改項目關聯的 Task 位於已封存 Plan，請求須先被拒絕；內業取消相關 Plan 封存後才可重送修改。封存 Plan 的 Task 全部唯讀：`:start`、`:complete`、`:cancel`、`:restore`、DELETE 草稿及其他 Task 修改，均須先檢查所屬 Plan 是否封存；若已封存，一律回 409 `inspection_plan.archived`，再檢查 Task 狀態轉換。取消封存後依目前 Task 狀態重算 Plan 狀態。任何狀態皆可封存依 KD-56；取消封存後重算為本規格規則。已合併的 `state-machines` SM-Q03 已反映 KD-55 項目級行為。

`project_inspection_item.updated` 稽核事件採 ALG-R07～ALG-R10 欄位規則，由實作 task 登記至 [audit-log 事件目錄](../audit-log/spec.md#template-system-事件)的本規格專屬區段。此事件至少包含變更內容與 `reinspect` 選擇，並與項目、快照及任務變更同一交易寫入。其他實際查核者資料寫在 Task 欄位，不新增替代稽核事件。其餘成功回應、分頁與錯誤格式沿用 API 共用契約。## 驗收條件

本表列出已裁定的業務行為，以及 KD-56 留給本規格的規格設計（非負責人裁定）。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| IP-AC01 | 使用者對專案有／沒有計畫建立權限 | 建立計畫 | 有權限者可建立且資料關聯正確；無權限者被拒絕，資料不變；用戶端不能任意設定狀態 | IP-R01、IP-R09 |
| IP-AC02 | 專案有多筆查核項目，沒有任何 interval | 內業建立一筆含多個項目的 Task，或建立只含單項的 Task | Task 僅含明確選取的項目；建立後為 `DRAFT` 且現場不可見；不要求 interval，不依間距自動產生任務 | IP-R02、IP-R09 |
| IP-AC03 | 專案項目含完整結構，且範本來源之後可能被修改 | 建立任務後修改來源範本或其他專案項目 | 任務快照仍代表建立當時內容；查詢任務需求不依賴目前範本內容 | IP-R03 |
| IP-AC04 | (1) 多 Plan 的 `PENDING`、`IN_PROGRESS` 或 `COMPLETED` Task 使用同專案項次，且 Plan 未封存；(2) 有受影響 Task 所屬 Plan 已封存；(3) 來源 Task 為 `DRAFT`；(4) 有目前為 `CANCELLED` 的 Task 使用同一項次 | (1) 選「要」修改項次；(2) 直接修改項次，再取消封存所有受影響 Plan 後重送；(3) 修改項次並選「要」；(4) 修改項次並選「要」 | (1) 保留並可搜尋受影響項目的舊需求／Snapshot，標示「標準變更作廢」；若已有結果或有效照片（含只有照片、尚無結果者），另外將舊結果與照片標示作廢並將該項目標記待重查；尚無結果也無有效照片時直接使用新 Snapshot，不標待重查。其他項目不變。`COMPLETED` Task 回到 `IN_PROGRESS`；`PENDING`／`IN_PROGRESS` 維持原狀；有待重查項目時，完成該項目前 Task 不可完成；(2) 封存中請求拒絕且資料不變，Task 唯讀，取消封存後重送成功；(3) 原 `DRAFT` Task 更新標準及 Snapshot，不作廢、不改狀態、不硬刪除／建立新 Task；(4) 修改期間維持取消狀態及原紀錄；恢復時改用目前標準，並在恢復的同一交易將受影響項目的原有結果與有效照片作廢、標記待重查，其他項目不變，恢復失敗時一併回滾；皆記錄修改選擇與歷史 | IP-R03、IP-R04、IP-R06 |
| IP-AC05 | 一個專案項次已被未開始、進行中、已完成任務使用 | 內業修改 Snapshot 對應文字並選「不要」重新查核 | 相關 Task 的 Snapshot 文字一併更正，Task 狀態、結果與照片不變；系統記錄操作者、時間、選擇與更正內容 | IP-R03、IP-R04、IP-R08 |
| IP-AC06 | 任務有建議指派人，且同專案另有現場查核權限成員 | 非指派成員開始／完成任務 | 有權限者可執行；系統保存實際操作者而非建議指派人 | IP-R05 |
| IP-AC07 | (1) Plan 無 Task；(2) Plan 有 `DRAFT` Task；(3) Plan 已完成且新增一筆 `DRAFT` Task；(4) 有已派出未完成 Task；(5) Task 內有待重查項目；(6) 有一筆以上已完成 Task 且其餘取消；(7) 至少一筆 Task 且全部取消 | 建立／硬刪除草稿 Task、派出、完成、取消／恢復 Task | (1) 空 Plan 維持 `DRAFT`，且不能判為全取消；(2) `DRAFT` Task 阻止 Plan 完成，得硬刪除但不得取消，刪除時寫 `inspection_task.deleted` 事件且現場不可見；(3) Plan 回到 `IN_PROGRESS`，直至草稿刪除或派出並完成；(4) 派出後才可取消，取消保留結果／照片及取消前狀態，恢復沿用取消權限且不要求原因；若取消期間標準變更，恢復採目前標準，並作廢受影響項目的舊結果與有效照片、標示待重查，其他項目保留；完成 Task 不可取消；(5) 待重查項目完成前 Task 與 Plan 均不得完成；(6) Plan 為 `COMPLETED`；(7) Plan 為 `CANCELLED` | IP-R06、IP-R07、IP-R09 |
| IP-AC08 | Plan 處於 `DRAFT`、`IN_PROGRESS`、`COMPLETED` 或 `CANCELLED`；封存期間所屬 Task 不可操作 | 具權限者封存 Plan，再嘗試操作 Task，之後取消封存 | 任一狀態均可封存；封存期間 Task 唯讀；取消封存後依當前 Task 狀態重新計算有效 Plan 狀態，不使用封存前狀態欄位直接還原 | IP-R06 |
| IP-AC09 | `PENDING`、`IN_PROGRESS` 或 `COMPLETED` Task 使用被修改項次 | KD-55 選「要」或「不要」重新查核；呼叫 P4 API | 不存在結果／照片新增或更正端點，也不存在一般人工重新開啟 `COMPLETED` Task 的端點；「不要」只更新 Snapshot 文字且狀態、結果、照片不變；「要」保留並標示作廢受影響項目的舊需求／Snapshot 歷史，並以新標準更新目前 Snapshot；已有結果或有效照片者（含只有照片者）另作廢舊結果與照片並標待重查，尚無結果也無有效照片者直接使用新 Snapshot、不標待重查。`COMPLETED` Task 回 `IN_PROGRESS`，`PENDING`／`IN_PROGRESS` 維持原狀；待重查項目完成前不得完成 Task；完成後結果／照片更正依 [`completion-validation`](../completion-validation/spec.md)（0.7.x） | IP-R03、IP-R04、IP-R06、IP-R08 |
| IP-AC10 | 有管理 Plan、Task 或項目之請求；另有 Admin、具讀取權限的專案成員、無讀取權限的專案成員、非成員及不存在的 Plan／Task | 以非預期狀態值、跨專案識別碼或無權限帳號呼叫 API；非成員以全域 ID 讀取或操作既有 Plan／Task，或以各角色讀取、操作不存在的 ID | 後端拒絕不合法狀態或越權存取，其他專案資料不變；所有使用全域 ID 的單筆 Plan／Task 讀取、建立子 Task、修改、刪除、狀態轉換、封存及取消封存，對非專案成員與不存在資源均回 404；專案成員缺少對應操作權限回 403，Admin 維持可操作；專案範圍列表仍先檢查專案權限，不回傳單筆存在資訊；所有格式錯誤的路徑 UUID 均回輸入驗證錯誤，且不受 Admin 身分影響 | IP-R01、IP-R09 |
| IP-AC11 | 專案 P 有分區 Z1、專案 Q 有分區 Z2、專案 R 無分區；P、R 各有一筆尚無 Task 的 Plan | 以工程師以上／低於工程師角色者新增 P 的未引用分區 Z3、修改 Z3 名稱並刪除 Z3；嘗試新增同名分區與 trim 後空白名稱；建立 P 的 T1 並引用 Z1，另嘗試引用 Q 的 Z2 或不提供分區；在 R 的 Plan 建立 T2；以工程師以上角色修改 `DRAFT`、`PENDING`、`IN_PROGRESS` Task 地點，並嘗試修改 `COMPLETED`、`CANCELLED` Task 及封存 Plan 下的 Task；以查閱人員及查核人員讀取 T1 | 有權限新增、改名及刪除未引用的 Z3 均成功且各產生一筆稽核事件，無權限回 403；同專案重複名稱（忽略前後空白及 Unicode casefold）回 409；trim 後空白名稱回 422；名稱與補充文字上限分別為 128、256 字元，超過回 422；T1 引用 Z2 或未提供 P 必要的 `zone_id` 回 422；R 的 T2 不得帶 `zone_id`，得單獨填 `location_text`；可編輯狀態的地點修改成功並各記一筆含前後值的稽核事件，跨專案分區拒絕；已完成、已取消或封存 Plan 下的地點修改拒絕且資料不變；Task 讀取回應含分區 ID 與名稱且不要求額外分區權限碼；引用中的 Z1 刪除回 409 且資料不變。地點欄位不進 Task Requirement Snapshot | IP-R10 |
| IP-AC12 | 專案有各種 Task 狀態、已封存與未封存 Plan、待重查項目，且成員具不同專案讀取權限 | 以 Admin、查閱人員、查核人員、工程師與經理讀取流程摘要；並以非成員、無讀取權限者及不存在專案查詢 | 回應只涵蓋指定專案；Task 狀態數符合可見性，回應的 `project` 含 `company_role`；`task_counts_visible` 正確（四角色均可讀非草稿任務計數），查閱人員與查核人員的 DRAFT 數為 0，工程師與經理依 IP-R09 讀草稿；草稿待派出與缺少建議指派人數不含封存 Plan；待重查數只含未封存 Plan 下 `PENDING`／`IN_PROGRESS` Task，排除取消 Task；`next_steps` 含 `create_report`，每筆 `pending` 與 `primary_step` 正確，覆蓋中間狀態及全完成；三件逐件產製失敗仍待出三件、成功草稿及已核發不重複提示、取消後再提示、重查後同份報告重產成功即消除提示；`create_tasks` 只在專案進行中、有項目與未封存計畫、本人能建立任務（Admin 或有建立任務權限）且沒有任何未取消任務時為 `pending`，其他身分（查閱、查核人員）回 0 不提示，結案與封存專案不提示；成功一件後加勾另兩件但未重產或重產失敗，仍提示兩件；重存相同勾選、只改名、取消勾選均不改變上次成功範圍，成功重產才更新；非成員回 403、Admin 查不存在專案回 404、非法 UUID 回 422；聚合由資料庫完成；P3 角色切換前沿用既有授權，P3 後按本矩陣驗收 | IP-R30 |
| IP-AC16 | 專案 P（`contractor`）、已有一筆 `DRAFT` Task T1；Admin 把 P 改為 `supervisor` 後，內業再建立 Task T2（程式改造完成後的行為） | 建立 T1、T2；建立請求帶 `inspection_level`；讀取 T1、T2；P 改回 `contractor` 後再讀 T1、T2；既有資料庫執行 migration | 建立時由後端帶入：T1 為 `self_inspection`、T2 為 `spot_check`；帶 `inspection_level` 的建立請求回 422、資料不變；專案角色之後再變，T1、T2 都不變；既有 Task 依所屬專案角色回填（承攬施工方專案為 `self_inspection`、監造方專案為 `spot_check`）；Field API 回應不含 `inspection_level`；外部協作人員派出的指定層級待 #550 實作後驗收 | IP-R16、DOM-R76 |
| IP-AC17 | 專案有查核項目 X、Y；Plan 內有 `DRAFT` Task T（含 X）；另有已完成與已取消的 Task、封存 Plan 下的 Task；具 `inspection_task.manage` 的非 Admin 成員，以及只有讀取或現場查核權限的成員；另有一個升級前已有 Task 的資料庫（Task 有分區、有補充地點、兩者並存、多項目，以及項目名稱超過 128 字元者） | (1) 建立 Task 帶名稱，再以同名建立另一筆，並讀取 Task 詳情、Plan 詳情、Plan 的 Task 清單與 Field 清單、詳情；(2) 建立 Task 時 `name` 為空白、129、512、513 字元；(3) 有管理權限者對 `DRAFT`、`PENDING`、`IN_PROGRESS` 的 Task 改名（含前後空白）；(4) 改成與目前相同的名稱（含由不同操作者送出）；(5) 唯讀或現場查核權限者改名；(6) 對 `COMPLETED`、`CANCELLED` Task 與封存 Plan 下的 Task 改名；(7) 同一個 PATCH 同時帶名稱與地點欄位；(8) 改名後再改地點，並以 PUT 取代項目（IP-R20）；(9) 執行 migration 升級，再降級後重新升級 | (1) 建立回 201，各讀取面都帶名稱，同名可重複；(2) 空白、129、512 字元回 422 專用名稱錯誤碼且不建立 Task，513 字元回 422 共用驗證錯誤（錯誤碼見〈介面〉的 API 表示與請求契約）；(3) 回 200，名稱為 trim 後的值，每次改名各留一筆 `inspection_task.renamed`（修改前後名稱）；(4) 回 200，不新增稽核，不同操作者送出也不更新 Task 的 `updated_by`、`updated_at`；(5) 回 403；(6) 回 409（已完成、已取消 Task 回狀態轉換錯誤，封存 Plan 回封存錯誤，錯誤碼見〈介面〉），已完成與已取消 Task 的名稱及稽核筆數不變；(7) 回 422 共用驗證錯誤；(8) 改名後項目與地點不變，改地點後名稱與項目不變，PUT 取代項目後名稱不變；(9) 回填名稱為「項目名稱－分區」「首項名稱等 N 項－補充地點」等格式，分區與補充地點並存時以分區為準，只有補充地點時用補充地點，項目名稱過長時截為 128 字元；降級再升級後 Task 項目關聯仍在，名稱欄位為必填 | IP-R17 |
| IP-AC13 | 專案有啟用的查核人員 A、工程師 D、經理 E 及已停用的成員 B；呼叫者另有查核人員 F 與工程師 G；一筆未完成 Task 的建議指派人是 B（程式改造完成後的行為） | 呼叫可指派成員端點；工程師 G 把 Task 的建議指派人改為 A；嘗試把建議指派人設為 A、D、E，另以查核人員 F 嘗試建立、派出及改派 | 候選含 A、D、E；候選資格不授予規劃／派出權；只有工程師 G 可建立、派出及改派，查核人員 F 的同類請求拒絕且無副作用；Task 原本指向 B 的建議指派保持到內業改派為止；工程師改派 A、D、E 均成功；查核人員無建立、派出及改派權；指派停用的 B 回既有的指派人無效錯誤；改派沿用既有行為。已指派後再停用的帳號保留建議人名稱，API 回 is_active=false；未封存且仍可執行的 Task 才醒目提醒改派，已完成／已取消／封存計畫只標「已停用」。 | IP-R05、IP-R12 |
| IP-AC14 | 專案查核項目 X 被已派出 Task 使用，X 有兩個項次（各有實測欄位）；項次與欄位都已有穩定識別 | 以 PATCH 帶 `id` 修改項次與欄位文字、調整順序並選「不要」；另送：新增項次、刪除項次、新增或刪除實測欄位、改變欄位類型、帶不屬於 X 的 `id`；再選「要」並刪除一個項次、新增一個項次 | 帶 `id` 的更新保留原識別，讀回的 `source_point_id`、`source_field_id` 不變，Snapshot 文字更正；選「不要」時增減項次與欄位集合的請求都被拒絕並提示改選「要」，資料不變；`id` 不屬於 X 回 422；選「要」成功，被刪除的點位連同其舊結果與有效照片作廢，新增的項次沒有 `id` 而取得新識別 | IP-R13 |
| IP-AC15 | 專案有一個沒有任何項次的專案查核項目 E，另有被 Task 使用且有項次的項目 X | 建立含 E 的 Task；把 X 以 PATCH 改成零項次；把尚未被使用的項目暫時改成零項次 | 建立含 E 的 Task 被拒絕且不建立；X 改成零項次被拒絕且資料不變；尚未被使用的項目可以暫時沒有項次 | IP-R14 |
| IP-AC18 | 專案 P 有各狀態 Task（草稿、待開始、進行中、已完成、已取消），含封存 Plan 下的 Task、有待重查項目的 `PENDING`／`IN_PROGRESS` Task（其中一筆在封存 Plan 下）、含三個項目的 Task；成員 A 具 專案查閱權 及有效內業操作權限、B 只具 查核人員以上角色；另有他專案的 Task | A 依序以每個 `status`、`needs_reinspection=true`、`status=COMPLETED` 加 `needs_reinspection=true`、不帶參數呼叫並以 cursor 取完所有頁；A 帶 `status=BOGUS`、`needs_reinspection=false`；B 帶 `status=DRAFT` 與不帶參數 | 各 `status` 只回該狀態，筆數等於 workflow summary 的 `task_counts` 對應欄；不帶參數時含封存 Plan 下的 Task；`needs_reinspection=true` 的筆數等於 `pending_reinspection_task_count`，排除封存 Plan、已取消與已完成；兩者並用取交集，不符時回 200 空頁；非法值回 422 `request.validation_failed` 且資料不變；B 看不到 DRAFT，`status=DRAFT` 回 200 空頁而非 403；排序依 `COALESCE(dispatched_at, created_at)` 新到舊、同值以 `id` 遞減，跨頁無重複遺漏；每筆含 `plan`（`archived` 隨 Plan 封存狀態）與 `item_summary`（三個項目的 Task 為第一個項目名稱與 `count=3`），原欄位不變；不含他專案的 Task；查詢次數不隨每頁筆數成長 | IP-R18、IP-R30 |
| IP-AC19 | 一筆 `IN_PROGRESS` Task（建議指派 X、開始者 Y）與一筆 `COMPLETED` Task（完成者 Z）；A 具 專案查閱權 但沒有 `inspection_plan.read`；尚未開始的 `PENDING` Task | A 讀取三筆 Task；沒有 專案查閱權 的專案成員讀取同一筆；A 同時讀取計畫與專案任務清單；另由具既有任務變更權限的成員執行合法變更 | 單筆回應含 `plan {id, name, archived}`；單筆 `started_by_user`、`completed_by_user` 為 `{id, name_zh, name_source}`，新快照來源為 `event_time`，刪除前補存的 legacy 快照來源為 `pre_deletion_last_known_name`，且沒有其他個資；計畫／專案任務清單及任務變更回應中的 `completed_by_user` 為 `{id, name_zh}`；尚未開始／完成者為 `null`；既有 ID 欄位與其他回應欄位不變；A 沒有 `inspection_plan.read` 仍可讀；沒有 專案查閱權 者依原規則被拒 | IP-R19 |
| IP-AC20 | 專案有項目 X、Y、Z（Z 沒有任何項次），另有另一專案的項目 W；Plan 內有 `DRAFT` Task T 含 X；另有已派出的 Task、已封存 Plan 下的 `DRAFT` Task，以及無 `inspection_task.manage` 的成員 | (1) 內業 PUT T 的項目為 Y、X；(2) 再送同一集合；(3) 分別送空集合、重複 ID、201 筆、不存在或 W 的 ID、含 Z 的集合；(4) 對已派出的 Task、已封存 Plan 下的 `DRAFT` Task 送合法與不合法項目；(5) 無權限成員送出；(6) 兩個請求同時取代同一 Task 的項目，或取代項目與 PATCH 同一來源項目並行（PostgreSQL） | (1) 回 200，Task 的項目為 Y、X，各有以目前專案內容重建的 Snapshot，舊明細與舊 Snapshot 消失，Task 識別碼、狀態與名稱不變，`updated_at` 更新，寫入一筆稽核記錄修改前後的項目 ID 與名稱；(2) 回 200，不重建、不寫稽核；(3) 依序回 422（缺項目、格式不符、數量超限、項目不屬於專案或不存在、項目沒有查核項次，錯誤碼見 IP-R20 的介面說明），資料與稽核筆數不變；(4) 一律回 409，已封存回封存錯誤、已派出回狀態轉換錯誤，不論項目是否合法，資料與稽核不變；(5) 回 403；(6) 兩者依序完成，後到者以持鎖後重讀的項目集合記錄 before，新 Snapshot 的來源標準修訂等於來源項目目前修訂。既有任務清單不包含正在修改的草稿，展開後與下一項選擇有明顯間距。 | IP-R20 |
| IP-AC21 | 同專案有含歷史變更列的未使用項目、被兩個草稿／已取消／已完成 Task 引用的項目，以及沒有編輯權限的帳號 | 刪除各項目；跨專案或不存在 ID；注入稽核失敗；與 Task 建立並行 | 未使用成功 204，子結構與變更紀錄消失並新增一筆刪除事件；任何引用回 409 且 details 為任務數，資料與稽核不變；無權限 403、跨專案或不存在 404；稽核失敗全部回滾；並行時刪除與建立互斥，不留下孤兒引用 | IP-R21 |
| IP-AC22 | 同專案有名稱 ` Pump A ` 的項目與其他項目、另一專案有同名項目；另有歷史同名資料，以及只有草稿或含非草稿 Task 引用的項目 | 改成 ` pUmP a `、自身名稱、另一專案同名；對舊同名資料不改標題或帶正規化後未變的標題並更正說明；同時改名／套用同名；在 UI 純改名、修改說明／標準值／點位／照片需求及混合修改，並測只有草稿的改名 | 實際改名與同專案其他項目衝突回 409 且無副作用；自身及跨專案同名不受阻，舊同名資料未改名仍可編輯；並行只有一個成功；含非草稿時純改名預設不要且保留確認，混入其他內容回未選並禁止儲存，明確選擇才得提交；只有草稿時不問、送 true 並原位更新；不要不動結果、照片及狀態，選要沿用 KD-55 | IP-R22 |
| IP-AC23 | 任意使用狀態的專案項目、工程師以上角色、查核人員與無權限者 | 停用與恢復、跨專案及不存在 ID、重複送出 | 工程師以上操作成功；不具工程師以上角色者拒絕且無寫入；跨專案／不存在 ID 回 404；停用項目不能 PATCH；重複狀態不新增稽核 | IP-R23、IP-R26 |
| IP-AC24 | 草稿及其他狀態的任務已引用項目 X，另一停用項目 Y | 停用 X；新增 Task 選 X；草稿保留 X 並選入啟用項目；嘗試選入 Y；派出原草稿 | 停用前後既有 Task／Snapshot／紀錄／照片不變，新選 X／Y 被拒；原草稿可保留 X 並派出；新任務選單無停用項目，草稿選單只保留原選取者 | IP-R24 |
| IP-AC25 | 停用項目與目前專案其他項目或範本同名 | 改名、套用單項／整系統、以停用來源存為範本 | 回 inactive_name、保留草稿並提示到已停用清單恢復，不部分寫入；恢復後可重新選用 | IP-R25 |
| IP-AC26 | 啟用／停用的項目，另有模擬稽核失敗 | 停用、恢復、同狀態重送、注入失敗 | 每次真正轉換恰一筆事件且 before／after 有 is_active、title，帶正確專案與操作者；同狀態不寫；失敗連同旗標回滾；紀錄頁顯示白話名稱 | IP-R26 |
| IP-AC27 | 專案具計畫與任務 | 從計畫清單開詳情、建立計畫，再開任務詳情與新增／修改頁；直接輸入或重新整理各網址 | 清單、詳情與表單分離；對應資源與表單種類不變；計畫與任務改名維持原地，取消原因維持確認框；站內無舊網址轉址 | IP-R27、IP-R28 |
| IP-AC28 | 無寫入權限者、封存 Plan、不允許修改的 Task，或錯誤／跨資源 ID | 直接開啟新增與修改網址 | 無權限者看不到表單；封存或狀態不符顯示說明；ID 格式不合法由路由守衛拒絕，跨專案／Plan 不顯示錯誤資源 | IP-R29 |
| IP-AC29 | 新增及修改表單有輸入或欄位錯誤 | 儲存、取消、返回、跨頁、重新整理，或捨棄後重開 | 欄旁錯誤與首錯聚焦保留；dirty 離開先確認、保留不丟值、捨棄後不留草稿；成功返回正確父頁並有就近提示；IP-AC24 停用項目與 409 自動重載裁除、既有任務排除本筆、指派停用提示、派送及封存唯讀均保留 | IP-R28、IP-R29 |

### #778 日期驗收

| 編號 | 條件與操作 | 預期結果 | 需求 |
|---|---|---|---|
| IP-AC30 | 專案工程師以上建立有日期與無日期計畫並修改、清空及省略日期；專案查核人員、查閱人員、其他專案成員嘗試修改；封存計畫、空 body 與無效日期；注入名稱／日期原子提交失敗 | 日期符合 IP-R32；不具工程師以上角色或封存狀態拒絕且無寫入；同請求名稱與日期原子提交 | IP-R31、R32 |
| IP-AC31 | 前端建立／編輯、取消、離頁、失敗修正及清空 | 正確送出日期或 null，省略表示保留；唯讀呈現、草稿保護與重新載入正確；說明依 ADM-R86 開關及彙整寄信，不再宣稱永不通知。 | IP-R33 |

### 專案直接建立驗收（#1065）

| ID | 前提 | 操作 | 預期 | 對應需求 |
|---|---|---|---|---|
| IP-AC32 | 具本專案工程師以上角色、沒有範本管理權的內業；專案已有不同序號的項目 | POST 建立含文字／數值標準、實測欄位及照片需求的項目，讀回清單並用於建立 Task | 回 201；名稱 trim、序號接全專案最大值後、啟用且初始修訂 1；結構及欄位綁定正確，四個來源欄位均 null；Task 建立成功且 Snapshot 保留結構及空來源名稱 | IP-R34、IP-R14 |
| IP-AC33 | 專案存在啟用或停用的同名項目 | 分別以空白差異、大小寫與 Unicode casefold 等價名稱 POST；同時與套用／改名競爭 | 啟用衝突 409 `project_inspection_item.duplicate_name`；僅停用衝突 409 `project_inspection_item.inactive_name`；`details` 含 trim 後名稱；不新增項目、子結構或建立稽核；名稱檢查與配號序列化 | IP-R34、IP-R22、IP-R25 |
| IP-AC34 | 專案查核人員或查閱人員、非專案成員、僅具範本管理權或只在其他專案具工程師以上角色者；另有 Admin | POST 有效內容 | 無權限者 403 且不建立；Admin 依既有規則放行，不存在專案 404 | IP-R34、IP-R23 |
| IP-AC35 | 合法權限者 | POST 空白／超長名稱、超大集合、錯誤子結構、重複序號、照片需求筆數錯誤或無效數值綁定 | 422；請求與結構錯誤依 TPL-R24 回可定位的 `error.fields`，不含原始值；資料與建立稽核不變 | IP-R34、TPL-R24 |
| IP-AC36 | 合法權限者；可注入稽核寫入失敗 | POST 成功一次，再注入失敗重做 | 成功恰好一筆 `project_inspection_item.created`，`before=null`、`after` 含 `project_id`、`title`，專案與操作者正確；失敗時項目、全部子結構與建立稽核均不存在 | IP-R34、ALG-R06、ALG-R24 |
| IP-AC37 | 上一版含已套用項目、來源路徑、子結構與 Task 引用的資料庫 | 在 SQLite 與 PostgreSQL 升級，再讀回舊項目及建立來源空值的新項目 | 舊來源欄位、時間、子結構及引用不變，外鍵與索引有效；兩個必填來源欄位變可空值，自建項目可寫入與讀回 | IP-R34、TPL-R08 |
| IP-AC38 | 專案可建立查核項目的內業使用者；有 0、1、3 與 200 項次，或貼上含表頭、引號換行、欄數不齊及無效列的資料；另有 `>1`、`＜ 5`、`5-10` 與無法解析的標準輸入 | 直接切換／編輯表格與卡片、Enter／IME、複製／移除、TSV／CSV 預覽與確認；離頁、重新進入、繼續／捨棄、登出及建立成功 | 桌面預設符合媒體條件、手選可記憶；小於 40rem 強制卡片且無切換，回寬版恢復桌面偏好；標題計數／檢視、單句說明、清單、尾端次要動作、錯誤摘要依 IP-R35 排列，無底部重複計數或貼上細節；零項次與移除最後一項後可直接填第一卡；新增重用全空尾列／卡而不累積空白，且名稱捲入視窗並聚焦；切換保留文字、錯誤與未完成項次；卡片末欄 Enter 續卡，IME Enter 不續卡；空白不計數／不送出；手打 3 項再貼 10 項得到 13 項，原全空列／起始卡被取代且顯示「已加入 10 個項次」；200 項時新增、貼上、複製均停用且有原因；零項次摘要文字正確並可聚焦第一卡名稱；表格標準欄表頭及卡片數值標準欄就近顯示例子；900～965px 表格無橫向捲動；列穩定對應錯誤且表格保持唯一空白尾列；格式判斷及標頭略過正確，需修正與請確認分級、欄數基準及 200 上限可見；標準 parse/format 往返且 `5-10` 拒絕；草稿按專案／使用者隔離並於 24 小時過期，進頁清除非目前使用者的草稿，選擇前不覆寫、已本機暫存仍提醒離頁；成功恰一次呼叫既有建立 API 並清除草稿；登出成功清理草稿、不影響其他本機設定；360px 卡片可操作，控制高度符合 UDS-R28；送出失敗後聚焦錯誤欄、之後在別處輸入焦點不被拉回，編輯只清被編輯列與欄且本地重驗通過的錯誤、伺服器錯誤保留到下次送出；裸 `10 ± 0.5` 為 tolerance 範圍、`= 10 ± 0.5` 為等於，四種條件格式化後可往返，建立後的報告不印丟誤差；單格與單行貼上不攔截；兩個對話框的焦點、Esc、inert 與還焦點行為成立；進頁清除逾期與非目前使用者的草稿，登出與其他分頁清除後不再寫回、401 不清也不停寫，頁面隱藏與卸載時寫出最後輸入，只多一列空白不算未建立內容；`>1`、`＜ 5` 可解析，預覽為「大於 1」「小於 5」，`≥`、`≤`、`>`、`<` 格式化後可往返；`> 1 ± 0.5` 與無法解析的輸入顯示列出全部可用寫法的訊息，只有 `5-10` 另提示改用 ～；成功後 replace 回清單、新項目標亮「剛新增」並展開摘要、提示附「修改這個項目」「再新增一個」，瀏覽器上一頁到新增頁之前的頁面；頁尾只有「取消」與「新增查核項目（N 個項次）」，沒有「暫時保存」，新增頁與修改頁都只有一顆「新增…」字樣的鈕；修改頁只有一個 h2，加入空白項次後不填就離開不跳離頁確認、填了內容才跳 | IP-R35、IP-R34 |

## 決議追蹤

以下記錄 IP-Q01～IP-Q11 的處理狀態，供既有錨點連結使用。IP-Q02/Q05/Q06/Q09/Q10 已依 KD-55／KD-56 裁定更新；IP-Q11 已依負責人裁定改為恢復需求。逐條對照表見[開工門檻逐項比對](#開工門檻逐實體比對)；已裁定部分依 KD-54～KD-57 與 state-machines 凍結範圍引用，技術細節不得表述成負責人裁定。

<a id="ip-q01"></a>
- **IP-Q01：已併入 IP-Q09，不再是獨立待決題。** 原情境是 Plan 從建立至派出前的狀態與操作；其業務問題與「建立 Task 何時算派出」同屬 IP-Q09。保留本錨點供既有連結使用。
<a id="ip-q02"></a>
- **IP-Q02：已裁定。** 一個 Task 得包含多個查核項目；只查一項時也得建立只含該項目的 Task。情境：同趟檢查數個項目可放進同一任務，不同趟則分開建任務。Task 與項目的多對多／明細表方式為規格設計（非負責人裁定）；引用 KD-55／KD-56。保留本錨點。
<a id="ip-q03"></a>
- **IP-Q03：已解決的技術規則（規格設計，非負責人裁定）。** Plan 已完成後新增一筆 `DRAFT` Task，Plan 回到 `IN_PROGRESS`；有草稿 Task 時不得完成 Plan。草稿 Task 可刪除或派出；派出後須完成才可完成 Plan。若 Plan 已封存，須先取消封存；取消封存後依目前 Task 狀態重算 Plan 狀態。
<a id="ip-q04"></a>
- **IP-Q04：已裁定（KD-55），不再是待決題。** 情境：同一專案的多份 Plan 都引用被修改的項次。KD-55 要求處理該專案所有使用此項次的相關任務，不限目前開啟的 Plan；修改及重新查核選擇留有稽核紀錄。若改成只影響單一 Plan，須先處理意圖變更。保留本錨點供既有連結使用。
<a id="ip-q05"></a>
- **IP-Q05：已裁定。** 尚未派出的 `DRAFT` Task 得直接刪除，不得取消；派出後的未完成 Task 得取消，已完成 Task 不得取消。取消須填原因、顯示「已取消」、保留照片與結果，並保留取消前狀態及歷史；已取消 Task 得恢復至取消前狀態。硬刪除及刪除 AuditLog 事件為規格設計（非負責人裁定）。引用 KD-56。
<a id="ip-q06"></a>
- **IP-Q06：已裁定。** 至少一筆 Task 且全部 Task 均取消時 Plan 自動為 `CANCELLED`；至少一筆已完成、其餘均取消時為 `COMPLETED`；零 Task 維持 `DRAFT`，任何 `DRAFT` Task 阻止 Plan 完成。引用 KD-56。
<a id="ip-q07"></a>
- **IP-Q07：採用項目級重查技術設計（非負責人裁定）。** KD-55 選「要」時，舊需求／Snapshot 歷史均保留、標示「標準變更作廢」且可查找，並以新標準更新目前 Snapshot；已有結果的受影響項目，其舊結果與照片也標示作廢、保留可查，並標待重查；尚無結果的項目直接使用新 Snapshot，不標待重查。同 Task 其他項目維持有效。`COMPLETED` Task 回到 `IN_PROGRESS`；`PENDING`／`IN_PROGRESS` Task 維持原狀。來源 Task 為 `DRAFT` 時，在原 Task 套用新標準及 Snapshot，不保留作廢歷史。這依 KD-55 與負責人補充裁定整理為明細層級技術設計。
<a id="ip-q08"></a>
- **IP-Q08：技術呈現已採用（非負責人裁定）。** KD-55 選「要」時，舊需求／Snapshot 歷史標示「標準變更作廢」並保留；目前 Snapshot 套用新標準。已有結果的受影響項目之舊結果／照片也標示作廢並待重查；尚無結果者不標待重查。原 Task 狀態為 `IN_PROGRESS` 且有待重查項目時，完成補查後才可再次完成。其他項目及結果／照片仍有效。來源 Task 為 `DRAFT` 時直接更新原 Task，不顯示作廢。此處保留既有錨點。先前選項 B 的正確原意是一般 Task 顯示「待開始」、系統建立的重查 Task 顯示「尚未查核」，舊 Task 標示「標準變更作廢」；現依補充裁定不會系統建立重查 Task，因此該選項及「尚未查核」新 Task 呈現不再適用。
<a id="ip-q09"></a>
- **IP-Q09：已裁定（合併 IP-Q01）。** 新 Task 建立後為 `DRAFT`，現場不可見；內業派出後才對現場可見，第一筆 Task 派出時 Plan 自動進入 `IN_PROGRESS`。引用 KD-56。
<a id="ip-q10"></a>
- **IP-Q10：已裁定。** Plan 任何狀態都得封存；封存期間所屬 Task 唯讀。取消封存後依當前 Task 狀態重算 Plan 有效狀態，不依封存前狀態直接還原。引用 KD-56；`state-machines` 仍須在其責任範圍內與本規格狀態規則對齊。

## 變更紀錄

- 範圍變更（負責人指示，[#1226](https://github.com/speko-tw/inspect-flow/issues/1226)、[#1228](https://github.com/speko-tw/inspect-flow/issues/1228)，同一 PR）：IP-R35／IP-AC38 標準文法新增 `>`、`<`（含全形）並改為列出全部可用寫法的錯誤訊息；「＋ 新增項次」改「再填一個項次」，頁尾退出鈕改「取消」、移除「暫時保存」；新增成功改為 replace 回清單並標亮「剛新增」、展開摘要與兩個連結；修改頁止血（單一 h2、空白項次不算未儲存變更）。決定依據：負責人 2026-12-21 試用中回覆「OK」；清單展開摘要的版面與嚴格比較不接受誤差是協調者判斷，非負責人裁定。修改頁與範本庫共用同一套表格屬第二段，由 #1163 承接。

- 意圖變更＋範圍變更（負責人指示，2026-12-21，[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）：IP-R33／IP-AC31 的日期說明改指查核逾期彙整規則，移除不通知的衝突文案。本 PR 僅修改文件，後續實作依相關 issue；合併前新增條文仍為草稿。寄信重設、變更密碼寄信認證、0.7.x 排程與寄件名稱為負責人直接要求，其餘細節依 #1208 協調者決定與各條規格設計，不混作逐項負責人裁定。
- 範圍變更（負責人指示，#1205）：依[重新設計定案與同一 PR 落地指示](https://github.com/speko-tw/inspect-flow/issues/1205#issuecomment-7886644524) 更新 IP-R35／IP-AC38：「長條」改「卡片」，新增零項次起始卡、尾端動作與空列重用、標題計數與檢視、40rem 強制卡片、摘要聚焦、卡片末欄 Enter 續卡及貼上取代空列與加入回饋。原草稿／貼上 parser／API 契約不變。

- 範圍變更（負責人指示，#1157）：新增 IP-R35、IP-AC38，專案新增查核項目改為表格與長條雙模式輸入、貼上預覽、本機草稿；PR #1177 第 1、2 輪審查修正補明標準文法（裸 `± 誤差` 為 tolerance 範圍）、貼上攔截條件、草稿生命週期（401 不清草稿、進頁清非目前使用者草稿）、modal 對話框焦點規則與伺服器錯誤待驗證標示，並修正報告 DOCX 不印「＝ 標準值 ± 誤差」誤差的缺漏。決定依據：[方案 2 決定](https://github.com/speko-tw/inspect-flow/issues/1157#issuecomment-7797281943)、[原型走查結果](https://github.com/speko-tw/inspect-flow/issues/1157#issuecomment-7798905844)、[兩種輸入模式](https://github.com/speko-tw/inspect-flow/issues/1157#issuecomment-7801200985) — [#1157](https://github.com/speko-tw/inspect-flow/issues/1157)

- 範圍變更（負責人指示，#1065）：新增 IP-R34、IP-AC32～IP-AC37、直接建立端點、空來源契約及原子稽核。依 [#1065 內文](https://github.com/speko-tw/inspect-flow/issues/1065) 在同一 PR 先提交規格再實作。

- 範圍變更（負責人指示，#778）：新增選填預定查完日、查核逾期與改期軌跡，依 [負責人裁定（#778，2026-10-29）](https://github.com/speko-tw/inspect-flow/issues/778)；意圖依 KD-74。介面、事件碼與測試細節為規格設計（非負責人裁定）。

- 規格澄清（#885）：IP-R04 的無資料不標待重查限尚未完成任務；CMV-AC35 的舊完成任務退回仍標被修改項目待重查，兩者適用範圍不同。

- 範圍變更（協調者工作單，#875）：依協調者指定同步 IP-R08、IP-AC09 與 `:complete` 規格；其中 `:complete` 介面列補列選填 `proxy_entry`、`actual_inspector`，另依負責人 2026-11-29 明確同意（[指示紀錄](https://github.com/speko-tw/inspect-flow/issues/875#issuecomment-7256076611)），端點實作由 completion-validation T3 負責。

- 規格澄清（#433）：workflow-summary 回應新增 `can_apply_templates`，依 TPL-R09 檢查 `template.use`、`inspection.use` 與專案 `project_inspection_item.edit`；Admin 為 `true`。
- 意圖變更跟進（負責人裁定，[#551](https://github.com/speko-tw/inspect-flow/issues/551)）：IP-Q02 的用語「抽查」改為「檢查」，行為與範圍不變；檢查層級改由專案設定帶出，欄位由 [#559](https://github.com/speko-tw/inspect-flow/issues/559) 處理 — [#551](https://github.com/speko-tw/inspect-flow/issues/551)
- 規格澄清（規格設計，非負責人裁定，#464）：專案查核項目 PATCH 提供子表集合時，改為套用與範本相同的結構驗證（每個項次恰好一筆照片需求、`sequence` 不重複等），不符回 422；原本重複 `sequence` 會回 500。合法輸入的行為不變 — [#464](https://github.com/speko-tw/inspect-flow/issues/464)
- 規格澄清（規格設計，非負責人裁定，[#553](https://github.com/speko-tw/inspect-flow/issues/553)，PR #544 延後項）：IP-R30 與 workflow-summary 介面表的讀取權限加入 `project.read`，只有 `project.read` 者回 200、`task_counts_visible` 為 `false`，不再回 403；IP-AC12 同步 — [#553](https://github.com/speko-tw/inspect-flow/issues/553)
- 規格澄清（規格設計，非負責人裁定，[#553](https://github.com/speko-tw/inspect-flow/issues/553)，PR #563 第 1 輪審查）：IP-R30、workflow-summary 介面表與 IP-AC12 的 `project.read` 標明為正式行為（`authentication` 任務 P 合併時生效，此前維持現行讀取碼清單）；專案詳情端點註明正式行為改為 `project.read` — [#553](https://github.com/speko-tw/inspect-flow/issues/553)
- 範圍變更（意圖變更跟進，負責人裁定，走標準路徑、未使用負責人直接指示的例外，[#559](https://github.com/speko-tw/inspect-flow/issues/559)）：新增 IP-R16、IP-AC16，`Inspection Task` 於建立時帶入並於派出時固定 `inspection_level`；IP-R30（流程摘要）、IP-AC12 與介面表的 workflow-summary 列、`GET /projects/{project_id}` 列的專案欄位加 `company_role`（本公司人員建立的取專案 `company_role` 對應層級，指派給外部協作人員的由派工時指定，待 #550 實作）。裁定留言：[六題裁定](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093033801)、[專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)、[最後一題](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093217072)；欄位名、列舉值與專用錯誤碼為規格設計（非負責人裁定） — [#559](https://github.com/speko-tw/inspect-flow/issues/559)
- 範圍變更（#472）：全域 ID 的 Plan／Task 讀取與操作對非成員隱藏存在性；格式錯誤的路徑 UUID 統一回 422 `request.validation_failed`。專案範圍列表維持先檢查專案權限 — [#472](https://github.com/speko-tw/inspect-flow/issues/472)
- 範圍變更（負責人指示，#446）：新增專案流程摘要 API、權限與聚合回應契約（IP-R30、IP-AC12）— [負責人指示](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988461779)
- 範圍變更（負責人指示，#369）：新增 `ProjectZone` 管理、Task 分區與補充地點欄位及其規則（IP-R10、IP-AC11）— [#73 裁定](https://github.com/speko-tw/inspect-flow/issues/73#issuecomment-5976192382)、[#369](https://github.com/speko-tw/inspect-flow/issues/369)
- 規格澄清（#369 留言，非負責人裁定）：分開說明 KD-55 選「要」與「不要」重新查核時對目前 Snapshot 的更新方式 — [#369](https://github.com/speko-tw/inspect-flow/issues/369)
- 凍結 Plan／Task、Task 項目關聯及 Snapshot 的 IP-R01～IP-R09、IP-AC01～IP-AC10；逐項核對開工門檻並更正 SM-Q12 的引用錨點 — #358
- 規格澄清：補充 Plan／Task 回應與動作 body、cursor 列表、項目使用 Task 清單、可指派候選人及錯誤碼；`inspection_plan.read` 可讀分區名稱，現場人員讀取 DRAFT Task 回 404；封存 Plan 下的 Task 動作一律先回 `inspection_plan.archived` — #361
- 規格設計（非負責人裁定，#416）：首次派送寫入 `dispatched_at`，後續狀態轉換維持不變；歷史非 DRAFT Task 以 `created_at` 近似回填；Task API 回應加入 `dispatched_at`，本次不新增派送稽核事件 — [#416 維護者裁定](https://github.com/speko-tw/inspect-flow/issues/416#issuecomment-5987138346)
- 規格澄清（#728）：原第二條重複的 IP-R11（workflow-summary）改編為未使用編號 IP-R30，更新其程式、規格與驗收引用；dispatched_at 保留 IP-R11。
- 規格澄清（#416，第 2 輪審查）：Field 詳情的量測欄位 ID 與數值標準對應為關聯 ID 例外；補充 Admin 列表空頁行為及量測欄位排序 — PR #443
- 規格澄清（規格設計，非負責人裁定，#462）：列表端點改以批次載入子資料，查詢數不隨每頁筆數成長；新增 Task 與 Plan 列表索引；請求欄位加長度與筆數上限。定為規格澄清，因為合法輸入的行為不變，上限都高於業務上限數倍，只是提早拒絕原本就不合理的超大請求 — [#462 盤點](https://github.com/speko-tw/inspect-flow/issues/462#issuecomment-5995612083)
- 意圖變更跟進（負責人裁定，[#538](https://github.com/speko-tw/inspect-flow/issues/538)，意圖見 KD-69）：新增 IP-R12、IP-AC13，可指派成員候選排除已停用者並依查核模組「可使用」過濾（正式行為，任務 P 合併時生效），並說明停用後改派的落點；細節為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 規格澄清（規格設計，非負責人裁定，[#646](https://github.com/speko-tw/inspect-flow/issues/646)）：IP-R16 的 migration 改為依所屬專案 `company_role` 回填（升級當下結果仍是 `self_inspection`，但資料庫若已有監造方專案，其 Task 不會被誤標為一級）；所有回傳 Task 的非 Field 端點（含介面表的 Task 回應欄位清單）都列出 `inspection_level`，Field API 白名單不含此欄；建立 Task 時以共享鎖讀取專案列取得層級，與改角色的 PATCH 並行時序列化 — [#646](https://github.com/speko-tw/inspect-flow/issues/646)
- 規格澄清（#468）：Field Task 清單與可指派候選人以資料庫關聯批次篩選權限，並將候選人的排序及 cursor 分頁留在資料庫；確認查詢次數不隨專案數或成員數線性增加。既有權限、排序、cursor 與回應契約不變 — [#468](https://github.com/speko-tw/inspect-flow/issues/468)


<a id="ip-q11"></a>
- **IP-Q11：已裁定並轉為 IP-R07／IP-AC07。** 情境：Task 取消期間，專案查核項目標準被修改，之後內業恢復 Task。負責人選擇恢復時使用目前標準，原有結果中被修改的項目標示待重查；引用[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/103#issuecomment-5970733042)。歷史資料表示、恢復權限重用及不要求原因是規格設計（非負責人裁定）。保留錨點供既有連結使用。
- 範圍變更（負責人指示，#106）：IP-R04、IP-R07、IP-AC04、IP-AC07、IP-AC09 的「已有結果」納入有效照片（只有照片也作廢並標待重查），已取消 Task 恢復時才作廢；新增 IP-R13、IP-AC14（點位與實測欄位帶 `id`、選「不要」不得增減項次）、IP-R14、IP-AC15（零項次）、IP-R15（Task 回應新增 `has_defects`、`defect_count`、`improved_count`）；`has_result` 納入有效照片與結果 — [負責人直接指示](https://github.com/speko-tw/inspect-flow/issues/106#issuecomment-6093842438)
- 範圍變更（負責人核可 #445 原型方案 A，#452）：新增 IP-R18（專案 Task 清單的 `status`、`needs_reinspection=true` 篩選、排序改為派出時間／草稿建立時間新到舊、每筆加 `plan`、`item_summary`）、IP-R19（單筆 Task 讀取加 `plan`、`started_by_user`、`completed_by_user`）、IP-AC18、IP-AC19；介面表與 API 表示同步。排序變更是契約變更，原本為 `(created_at, id)` 升冪；欄位與參數細節為規格設計（非負責人裁定）— [#445 負責人指示](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988461779)、[原型核可](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988590932)、[#452](https://github.com/speko-tw/inspect-flow/issues/452)
- 規格澄清（[#542](https://github.com/speko-tw/inspect-flow/issues/542)）：intents 整併後，已裁定的 OQ／G 與被取代的 KD 引用改指新位置，開工門檻比對改列仍擋門檻的 G-06、G-07 與已併入決策的原門檻項目；只改引用與依據欄，不改需求、驗收條件與狀態 — [#542](https://github.com/speko-tw/inspect-flow/issues/542)
- 範圍變更（負責人指示，[#615](https://github.com/speko-tw/inspect-flow/issues/615)，依 [`docs/specs/README.md`](../README.md#change) 的例外在同一 PR 落地）：新增 IP-R20、IP-AC20 與 `PUT /api/v1/inspection-tasks/{task_id}/items`，`DRAFT` Task 得直接取代查核項目集合；新增稽核事件 `inspection_task.items_updated`；`inspection_task.manage` 涵蓋此操作。IP-R17～R19、IP-AC17～AC19 另由 #497、#452 使用，此處不佔用 — [負責人裁定（2026-10-12）](https://github.com/speko-tw/inspect-flow/issues/615#issuecomment-6127145609)
- 範圍變更（負責人指示，[#497](https://github.com/speko-tw/inspect-flow/issues/497)，依 [`docs/specs/README.md`](../README.md#change) 的例外在同一 PR 落地）：新增 IP-R17、IP-AC17；`Inspection Task` 新增必填 `name`（建立 body、Task 回應、Field 清單與詳情），`PATCH /api/v1/inspection-tasks/{task_id}` 兼收名稱修改，新增稽核事件 `inspection_task.renamed`，既有 Task 由 migration 回填預設名稱。128／512 字元上限、可改名的狀態、錯誤碼與稽核欄位為規格設計（非負責人裁定） — [負責人裁定（2026-10-10）](https://github.com/speko-tw/inspect-flow/issues/497#issuecomment-6092949322)、[專家審視補充](https://github.com/speko-tw/inspect-flow/issues/497#issuecomment-6093172189)、[細節定案](https://github.com/speko-tw/inspect-flow/issues/497#issuecomment-6125955967)

- 維護者決定（#624，2026-10-16）：統一 Task read 權限與 DRAFT 可見規則，並規定專案項目 PATCH 無變更時不建立修訂。

- 範圍變更（負責人直接指示，#435）：新增 IP-R21～IP-R22、IP-AC21～IP-AC22，落實專案項目刪除與改名裁定；依 `docs/specs/README.md` 的負責人例外於同一分支落地。來源：[負責人裁定（#435，2026-10-22）](https://github.com/speko-tw/inspect-flow/issues/435)。本工作單禁止開 PR 與留言，PR 永久連結在後續整合流程補登。

- 審查修正（#435，W-P1c）：純改名預設與草稿例外依 ADM-R28／AC27；其他修改保持明確選擇；修正刪除提示、舊同名未改名的更正，以及存為範本來源共享鎖。來源：[協調者更正與補充（#435，2026-10-22）](https://github.com/speko-tw/inspect-flow/issues/435)。

- 規格澄清（負責人試用回饋 #734，W-734R）：IP-R12、IP-AC13、IP-R20、IP-AC20 補明發版前重測行為，依 [#734](https://github.com/speko-tw/inspect-flow/issues/734) 同步實作與驗收。

- 規格澄清（#734，第 2 輪審查）：限定停用建議人的改派提醒狀態，補上封存資訊與驗收。

- 規格澄清（#779）：任務項目清單只在已有任務時顯示摘要；未指派時採「指定」標題與送出文案，已有指派時採「修改」；只有草稿上方已有指定捷徑時隱藏下排入口，已派出未指派或草稿無派出權限時，下排保留「指定建議指派人」；查核項目刪除提示分成原因與處理方式兩行。

- 範圍變更（負責人指示，#717）：新增 IP-R23～IP-R26、IP-AC23～IP-AC26，專案項目停用與恢復；所有操作、同名、UI、API 與稽核細節為規格設計（非負責人裁定）。來源：[負責人指示（#717）](https://github.com/speko-tw/inspect-flow/issues/717)；[實作細節](https://github.com/speko-tw/inspect-flow/issues/717#issuecomment-6397735011)，細節為規格設計（非負責人裁定）。
- 規格澄清（#717，第 1 輪審查）：IP-R24 補明送出遇 `project_inspection_item.inactive` 時自動重載項目、取消停用的勾選，以及專案沒有啟用項目時的新增任務提示；IP-R20 的項目驗證順序只在 IP-R20 完整描述，其他處改為引用；IP-R25 補明存為範本選到停用來源回 `inactive_name`。細節為規格設計（非負責人裁定）。
- 規格澄清（#717，第 2 輪審查）：IP-R25 改名、套用與存為範本的停用提示分開陳述，存為範本選到停用來源顯示「來源項目已停用，請先到已停用清單恢復，才能存為範本。」（TPL-R28、TPL-AC32 同步）；IP-R24 補明修改草稿重載後以最新計畫明細判定「原有」的停用項目。細節為規格設計（非負責人裁定）。

- 範圍變更（負責人指示，#635 第 1、2 批）：[負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)；清單 → 詳情 → 獨立表單與各頁網址依[分批定案](https://github.com/speko-tw/inspect-flow/issues/635#issuecomment-6410458831)，本單同時落地規格與實作；技術分頁、草稿生命週期與錯誤處理細節為規格設計。

- 規格澄清（#914）：落實 IP-R09 草稿只給內業，內業判定沿用 ADM-R59 同專案有效操作碼；讀取碼本身不代表內業，清單與流程摘要同步排除不可見草稿。

- 範圍變更（負責人裁定，#1071）：IP-R05、R09、R10、R12、R15、R17、R19～R21、R23、R30、R31 與 IP-AC11～AC13、AC18、AC19、AC23、AC30 的權限改依四固定角色：規劃、派出及調整指派限專案工程師以上，查核人員以上得被指派並執行查核；候選資格含專案工程師與經理依負責人裁定（2026-12-15，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7720731381)；[KD-78](../../intents/03-decisions-and-stack.md#kd-78)）。Plan／Task 資料、狀態與需求快照契約不變。來源：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)。


## #1249 操作補充

貼上標題辨識（#1249，協調者判斷，可推翻）：共用 PointGrid 的所有入口沿用同一 parser 與預覽。常見「項次／檢查項目／檢查標準／檢查結果／備註」可換序，空白列略過；序號與結果預設不匯入，未知欄位可人工對應或不匯入，重複目的欄位須修正。沒有標題的原六欄順序保留；兩欄的名稱／標準自動對應，第二欄為明確判定值時沿用舊名稱／判定格式。缺少判定欄時，標準非空預設文字，空白預設無；不推測數值判定，預覽可修改統一預設、加入後可逐項改。表格複製與逗號分欄的格式支援不變，產品說明改用白話。


### PR #1254 第 1 輪修正

協調者判斷，可推翻，非負責人裁定：貼上欄位依標題及資料最大欄數呈現，正規化全半形與括號補充，加入允收標準／檢查基準別名。未知有內容欄位必須選用途或明確不匯入；第一列標題可切換，單欄相符提示確認，前置表名不加入。原六欄及真正引用儲存格保留，儲存格中間吋記號為原文。同欄數修字保留手動對應，重貼／欄數變動提示重判；第 51 列以後的錯誤仍列號定位。

驗收先留各意見 RED，再以相關元件／頁面測試及真後端 Chrome 375／1280 驗證；完整 gate 交 CI，不新增 migration 或稽核事件。

### #1248 流程摘要接點

IP-R30／IP-AC12 增補（協調者判斷，可推翻，非負責人裁定）：既有準備、派出與重查步驟之後，新增 `create_report`。沿用報告來源資格（Task／項目均完成、項目不待重查且有目前需求副本）；任一合格項目尚未成功納入同專案、非取消報告時，該 Task 計一次。只認 `Report.snapshot_id` 指向的成功提交快照中 `data_snapshot_json.inspection_items` 的項目 ID；目前草稿選取與失敗 attempt 自己持有的快照均不算成功內容。該快照 `created_at >= completed_at` 才涵蓋本輪完成，舊快照不能吃掉重查提示；同一報告重產成功後，才依本次實際輸出範圍更新提示。加勾但未重產或重產失敗時，新項目仍提示；重存相同勾選、只改名稱或取消勾選均不改變上次成功範圍，不依賴會整批重建的選取列及其時間。先在資料庫展開成功快照中的項目 ID，按項目彙總最近成功產製時間，再以單次資料庫查詢計數，不逐項重掃報告；不變更報告內容或選取 API。驗收未勾選、已勾選、加勾後未重產／失敗／成功、重存相同勾選、只改名、取消勾選、待重查、重新完成、跨專案與查詢數固定；查詢計畫不得出現相關子查詢。
