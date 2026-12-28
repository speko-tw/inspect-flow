# 查驗單（inspection-sheet）：實作計畫

**規格**：[spec.md](spec.md)

計畫記錄「為什麼這樣拆」。目標是 v0.8.0 的後端、內業前端、現場前端三組在規格合併後立刻同時開工，所以先做三件讓大家能平行的事：升級測試先行、契約與假資料、殼層與路由先合併。進度看 issue，不在這裡打勾。

## 拆法的原則

1. **先契約、後實作。** T1 把端點的型別、範例與前端 mock 一次放進 repo；前端用 mock 開發，後端合併後才切真後端並跑真後端 E2E（field-ui、completion-validation 規格要求）。
2. **熱點檔案一次處理。** 路由、詞庫、外殼、權限碼、元件索引這些大家都會碰的檔案，各由一個任務先改完，其餘任務只換內容、不碰它們（見[並行分組](#並行分組)的共用檔案責任表）。
3. **刪舊與換新同 PR。** 前端每換一頁，同 PR 刪舊頁與其測試，並附「測試去向表」（行為已消失→刪；規則仍有效→移植）。不並存、不轉址。
4. **migration 一個 PR 一支**，依序接 head；M0（升級測試）不是 migration，但必須先於 M1 合併（SHT-R15）。

## 任務

大小：S＝半天內可審完；M＝一般；L＝大 PR，單獨審。「組」：D＝資料與後端、O＝內業前端、F＝現場前端、X＝跨組。

### 前置與契約

| ID | 組 | 內容 | 獨占的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|---|
| T0 | D | 「有資料的 v0.7.7 資料庫」升級測試與夾具（SQLite、PostgreSQL），逐表核對保留表筆數；之後每支 migration 沿用 | `backend/tests/db/upgrade/`、`backend/tests/fixtures/upgrade/` | — | AC09～AC11 | 待開 |
| T1 | X | 契約與假資料：每個端點的請求／回應型別、範例 JSON、錯誤碼表；前端 `sheets` 資料層（型別、API client、mock、fixture）；後端契約測試骨架 | `frontend/src/sheets/`（api、types、mock、fixtures）、`backend/tests/contract/test_sheet_contract.py`、`backend/app/schemas/inspection_sheet.py` | — | 全部（形狀） | 待開 |
| T2 | O | 設計元件補件：可點計數卡、系統×類型矩陣、精靈區段、狀態句列、危險區、`Notice` warning、`BottomBar` 三操作 | `frontend/src/components/`（含 `index.ts`、`components.module.css`）、`frontend/src/ui/Notice*`、`ui/statusBadge.ts` | — | AC89、示範畫面對照 | 待開 |
| T3 | F | 現場上傳佇列抽成現場層級 provider，與逐項頁脫鉤，不改畫面；離頁提示保留 | `frontend/src/field/evidence/useUploadQueue*`、`field/evidence/EvidenceSection*`、`field/uploadQueue/` | — | AC71（機制） | 待開 |
| T4 | O | 殼層、詞庫與完整路由表：頁籤五項、全站導覽、`terms.ts`、`routes.ts`、`AdminPage.tsx`、角色顯示名稱；**只把現有頁面掛到新路徑**（現場 `/tasks` → `/sheets` 等），不換成占位頁，並在同 PR 改 e2e 與測試的網址，使 `photo-corrections` 等 CI 必要檢查維持綠；舊路由移除。**必須單獨最先合併** | `frontend/src/terms.ts`、`routes.ts`、`admin/AdminPage*`、`AppHeader*`、`auth/landing.ts`、`admin/projects/ProjectSection*`、`scripts/check-button-copy.mjs` 與其測試、`demo/e2e/` 內的網址 | T1 | AC88、AC89、AC91、AC93.05～07、示範畫面對照 | 待開 |
| T5a | D | **零行為變更的拆檔**：把 `inspection_planning.py`（模型、服務、API）依責任拆成多個檔案（單、位置、結果相關、檢查表、快照），只搬移不改行為，測試不改；讓後續任務的獨占檔案不重疊。先於 T5、T6 合併 | `backend/app/models/inspection_planning.py`、`services/inspection_planning*.py`、`api/v1/inspection_planning.py` 與拆出的新檔案 | — | （無新行為） | 待開 |

### 後端

| ID | 組 | 內容 | 獨占的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|---|
| T5 | D | **M1**：保留表加欄（位置的樓層／種類／停用與 `WHOLE` 補列、檢查表與範本庫的類型與預設系統、範本與專案兩張實測欄表的 `required`／`value_format`／`time_role`、列舉欄位的 CHECK、`template_systems.code`、`audit_logs.task_id`；M1 開頭先過保護閘門；任務域的快照實測欄表由 T6 的 M2 帶入），模型與服務層同步；**同 PR 修改被 M1 閘門擋下的現有升級測試**（例如 `test_plan_completion_date_migration.py`，讓它們設定 `INSPECTFLOW_ALLOW_DOMAIN_RESET=1` 或改用空庫） | `backend/alembic/versions/`（1 支）、`backend/app/models/template_system.py`、`backend/app/models/project_zone.py`、`models/audit_log.py` 的 `task_id` 欄、`backend/tests/db/test_m1_*` | T0、T5a | AC07、AC09、AC10、AC100 | 進行中（PR #1325） |
| T6 | D | **資料結構 PR（自成可綠的一包）**：**M2**（再查閘門、先把所有報告系列編號併入 `report_sequences`、刪報告域 8 張的資料列、丟棄並重建任務域 16 張（`task_snapshot_measurement_fields` 的 `required`／`value_format`／`time_role` 三欄與約束在此帶入，M1 沒有加）、建共用 `idempotency_requests`；有外鍵指向被重建表的報告表先移除再原樣建回，`alembic check` 無差異）；新模型與服務；移除計畫的**全部引用**（報告選取與預覽、概況、逾期、管理台、郵件、專案生命週期；報告檔只做移除 `plan_id`、替換欄位來源的最小調整，明列可改的檔：`services/report_selection.py`、`services/report_view_model.py`、`services/report_generation.py`、`api/v1/report_preview.py`、`api/v1/report_selection.py`；`task_inspection_items.needs_reinspection` 暫留並固定為 false（報告選取仍讀它，保留到報告線 B4a）；**不升快照格式版號**，1→2 與雜湊來源由報告線升）；`lock_rows` 與鎖序；單張與批次開單的核心 API（`:create-batch` 與冪等，並在此 PR 把 `created`、`dispatched`、`assigned` 事件加進事件目錄四處）；完成時自動建缺失與新的改善登記端點（取代被刪的 `result_follow_ups`，`seed.py` 會登記改善）；`seed.py`、`photo-corrections` 與 demo-seed 改走新 API；刪除只靠計畫 API 的舊前端頁（以「製作中」頁代替）；同 PR 重寫受影響的測試（先搬斷言）。CI 的 7 個必要檢查在此 PR 就必須全綠 | `backend/alembic/versions/`（1 支）、`backend/app/models/`（任務域各檔）、`backend/app/services/`（上列報告檔、`inspection_planning*`（含 `inspection_planning_tasks.py`、`inspection_planning_task_queries.py`、`inspection_planning_snapshots.py`、`inspection_planning_item_usage.py`、`inspection_planning_locks.py`）、`inspection_results.py`、`evidence*.py`、`result_*.py`、`completion_validation.py`、`project_workflow_summary.py`、`overdue_*`、`admin_dashboard.py`、`projects_console.py`）、`backend/app/mail/overdue*`、`backend/app/api/`（單、開單與拆檔後 `v1/inspection_planning_tasks.py`、`v1/inspection_planning_task_views.py`、`v1/inspection_planning_common.py`，計畫路由 `v1/inspection_planning_plans.py`、`v1/inspection_planning_plan_detail.py`、`v1/inspection_planning_plan_lifecycle.py` 的移除，以及 `project_lifecycle.py`、`admin_dashboard.py`、`errors.py`）、`backend/app/seed*`／`demo/seed.py`、`demo/e2e/photo-corrections-acceptance.mjs`、前端 `admin/planning/` 的計畫頁（刪）與占位頁、相關 `backend/tests/` | T5、T5a | AC01～AC04、AC06、AC08、AC09、AC12～AC15、AC20～AC22、AC59 | 待開 |
| T7 | D | 權限碼一次定義：規格列的新權限碼、改名、撤回，與權限矩陣、路由存取契約測試；**不一次登記事件目錄**（契約測試要求程式已使用該事件字串）——每個新事件由實際寫入它的任務（T6、T8、T9、T10、T11、T12、T13）在同一個 PR 加進 `audit.py`、`audit-events.json`、`auditLabels.ts`、fixture | `backend/app/permission_codes.json`、`services/access_summary.py`、`backend/tests/services/test_permissions.py`、`tests/api/test_permission_matrix.py`、`tests/permission_conversion_fixtures.py`、`backend/tests/contract/test_route_access.py`、`project_write_routes.json`（只加自己的列） | T6 | AC44 | 待開 |
| T8 | D | 開單其餘部分：`:check-duplicates`、`:dispatch-batch`、`:undo-batch`、批次 CRUD、系統選單（含回傳範本庫代碼與單上快照，SHT-AC04；核心 `:create-batch` 與冪等已在 T6）；原子性與併發測試 | `backend/app/services/inspection_sheets_open.py`（新）、`api/v1/inspection_sheets_open.py`（新）、`api/v1/inspection_batches.py`（新）、對應 `backend/tests/` | T7 | AC04、AC05、AC16（開單與快照段）、AC23～AC32、AC59（T6 核心交接回歸） | 待開 |
| T9 | D | 狀態與動作：刪除／作廢／恢復矩陣、`has_record`、已完成作廢、`PATCH` 與 `row_version`、改派、更正基本資料（含實際檢查日）、`allowed_actions`、`GET …/events`；作廢只**呼叫**報告線 B3 提供的 `report_refs_for_tasks` 與 `detach_task_from_open_reports`（「產出中」的報告也要移出），不重複實作 | `backend/app/services/inspection_sheets_actions.py`（新）、`api/v1/inspection_sheets_actions.py`（新）、對應 `backend/tests/` | T7、`report-delivery` B3（順序 T6 → 報告線 B1 → B3） | AC40～AC58 | 待開 |
| T10 | D | 暫存與填寫：不適用兩種、暫存草稿、`:bulk-na`、`datetime`／選填／起訖檢核、前一版留存、實際檢查日、完成與預檢調整、暫存草稿的判定與嚴重度與不適用欄位（草稿可與舊結果並存，`draft_pending` 擋完成）、`progress.complete_count`、`last_photo`；既有結果更正 API 同步所有新增更正原因必填（CMV-R11／AC13，UI 由 T33 承接） | `backend/app/services/inspection_results_drafts.py`（新）、`services/completion_validation.py`、`services/result_corrections.py`、`api/v1/result_corrections.py`、`services/inspection_results.py` 的新增段落（T6 後歸此任務）、`api/v1/inspection_results.py`、`api/v1/completion_validation.py`、對應 `backend/tests/` | T7 | AC60～AC70、AC92、AC95、AC98、CMV-AC13 | 待開 |
| T11 | D | 缺失與改善其餘部分（核心的自動建缺失與改善登記已在 T6）：新增另一處、處置方式與依類型限制、照片綁定與指紋、權限分層、冪等 | `backend/app/services/result_deficiencies.py`（新）、`api/v1/result_deficiencies.py`（新）、`services/evidence_follow_up*.py`、對應 `backend/tests/` | T7 | AC73～AC76 | 待開 |
| T12 | D | 檢查表：預覽影響、套用到未完成的單、類型與預設系統、`sort=RECENT`、`last_used_at`、`last_system` 與 `recent`（工程師以下回 null）、列表／新增／停用／刪除的欄位契約、**從檢查表範本加入時複製新欄位**（類型、預設系統、實測欄的 `required`／`value_format`／`time_role`）、只刪除計畫層的舊重新查核分支，保留 SHT-R48／AC48 的變動分類與 `reinspect` 重查選擇 | `backend/app/services/project_inspection_items*.py`、`services/project_templates.py`、`api/v1/project_inspection_items.py`、`api/v1/project_inspection_items_write.py`、對應 `backend/tests/` | T7 | AC07、AC48 | 待開 |
| T13 | D | 位置與批次的規則：改名、停用、`WHOLE` 保護、一次貼上多個；**建專案時建立內建 `WHOLE` 位置**（`services/projects.py` 的建立段） | `backend/app/services/project_zones.py`（目前建立／改名／刪除入口）、`api/v1/project_zones.py`、`services/projects.py` 的建立段、對應 `backend/tests/` | T7 | AC100～AC103 | 待開 |
| T14 | D | 清單、統計、概況、我的查驗單（含 `floor` 篩選與 `header.floors` 各樓層張數、`view=COMPLETED`）、進貨統計，清單的 `report_refs` 改呼叫報告線 B3 的 `report_refs_for_tasks`（`include_unissued` 依角色）；`overdue_sheets`、逾期信與管理台逾期頁改以單計 | `backend/app/services/project_workflow_summary.py`、`services/overdue_sheets.py`（新，取代 `overdue_plans.py`）、`backend/app/mail/overdue.py`、`mail/overdue_scheduler.py`、`services/admin_dashboard.py`、`api/v1/projects.py` 的摘要段、`api/v1/admin_dashboard.py`、`api/v1/inspection_sheets_list.py`（新；承接目前 `api/v1/inspection_planning_tasks.py` 的清單與 `inspection_planning_task_views.py` 的視圖、`services/inspection_planning_task_queries.py` 的查詢）、對應 `backend/tests/` | T8、T9、T11、`report-delivery` B3 | AC80～AC87、AC97、AC104、AC105 | 待開 |
| T16 | X | 範本庫系統代碼：`template_systems.code` 的維護 API 與畫面（選填、不重複、忽略大小寫與前後空白）；系統選單回代碼與單上快照由 T8 負責 | `backend/app/services/template_library*.py`、`api/v1/template_library.py`、`frontend/src/admin/templates/` 的系統維護段、對應測試 | T5 | AC16（僅範本庫維護段；開單與快照由 T8 驗收） | 待開 |

### 內業前端

| ID | 組 | 內容 | 獨占的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|---|
| T20 | O | 位置管理、批次管理、專案設定與結案頁換詞（含一次貼上位置） | `frontend/src/admin/zones/`、`admin/batches/`、`admin/projects/ProjectEditPage*`、`ProjectLifecyclePanel*` | T4、T1 | AC100～AC103、AC93.15～17、示範畫面對照 | 待開 |
| T21 | O | 檢查表清單與從檢查表範本挑選加入 | `frontend/src/admin/checklists/list/`、`admin/projects/ProjectTemplatesPage*` | T4、T1 | AC07、AC93.11、示範畫面對照 | 待開 |
| T22 | O | 檢查表編輯器（表格與卡片、貼上、多實測欄、起訖、儲存時的套用選擇）；`PointGrid` 抽共用 | `frontend/src/admin/checklists/editor/`、`admin/templates/PointGrid*`、`PastePreviewDialog*` 與貼上解析 | T4、T1、T12（切真後端） | AC07、AC34、AC48、示範畫面對照 | 待開 |
| T23 | O | 查驗單清單與單頁（內業）：篩選、分組、批次列、單頁分頁、作廢／刪除／恢復／改派／更正基本資料對話框；刪 `progress/*` | `frontend/src/admin/sheets/list/`、`admin/sheets/detail/`、`admin/progress/`（刪）、`admin/results/`、`admin/evidence/` 的掛載點 | T4、T1、T2 | AC40～AC54、AC80～AC83、示範畫面對照 | 待開 |
| T24 | O | 開查驗單（單張）三段頁（自動帶入最近用過的檢查表、就地新增位置與挑範本、一張／多張切換、建立並派出不確認）、開單結果頁（逐張清單、再開一張同樣的、復原這批）；刪 `planning/*` 剩餘部分（T6 已留占位頁）並同 PR 改 `backend/tests/contract/test_error_envelope.py` 的 fixture 路徑 | `frontend/src/admin/sheets/open/`、`admin/planning/`（刪）、`backend/tests/contract/test_error_envelope.py` | T4、T1、T2 | AC20～AC31、AC94、示範畫面對照 | 待開 |
| T25 | O | 一次開多張（共用設定含進場日、每列可另選派給與檢查表、位置選單列下展開、表格／卡片、貼上預覽、批次建立失敗保留輸入） | `frontend/src/admin/sheets/open-many/`、貼上解析（從 `templates/batchRows.ts` 抽通用 TSV 解析） | T24 | AC33、AC20、AC21、示範畫面對照 | 待開 |
| T26 | O | 概況（卡片、矩陣、報告卡、管理區）與進貨數量統計；刪 `OverduePlans` | `frontend/src/admin/projectHome/`、`admin/intake/`、`admin/dashboard/OverduePlans*` | T4、T2、T1 | AC84、AC104、AC105、示範畫面對照 | 待開 |
| T27 | O | 成員頁拆檔與換詞（名冊／新增／改角色） | `frontend/src/admin/projects/ProjectDetailPage*`、`MemberRoleFields*` | T4 | AC88、AC90、示範畫面對照 | 待開 |
| T28 | O | 全站殼層保留功能逐項驗收與修補（SHT-AC93.01～22 中屬內業的項目） | 各項既有頁面的測試檔；缺口修補限於該頁 | T4 及各頁面任務 | AC93 | 待開 |

### 現場前端

| ID | 組 | 內容 | 獨占的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|---|
| T30 | F | 「FieldResults」零行為拆檔（純搬移，測試不改） | `frontend/src/field/results/FieldResults*` 與拆出的檔案 | — | （無新行為） | 待開 |
| T31 | F | 我的查驗單（樓層鈕附張數、卡片單一主按鈕直接進第一個沒填齊的項目、搜尋、晶片、我的／全部、樓層分組、補改善後照片提示、派給別人先問一次） | `frontend/src/field/FieldPage*`、`field/TaskDetail*`（改為現場單頁）、`field/StartAction*` | T4、T1、T14（切真後端） | AC87、AC97、示範畫面對照 | 待開 |
| T32 | F | 逐項填寫、項目清單、完成前檢視（底部固定列［暫存離開］與依目前項填齊狀態的［下一項］／［完成查驗］（F26／F27／F32，含即時計數預覽、填齊自動保存與慢回應版本保全）、沿用上一張照片、照片置前、判定大鈕、不適用兩種、datetime、暫存、起訖檢核、實際檢查日、代登、超標提醒的前端比對）；同 PR 換 `photo-corrections` 等 e2e | `frontend/src/field/results/`（T30 之後）、`demo/e2e/photo-corrections-acceptance.mjs`、`field-form-feedback.mjs` | T3、T30、T4、T10（切真後端） | AC60～AC72、AC92、AC95、AC98、示範畫面對照 | 待開 |
| T33 | F | 單頁分頁（項目、照片、紀錄）、更正單項對話框、照片詳情與內業編修入口、完成後換照片 | `frontend/src/field/evidence/` 的頁面段、`admin/evidence/OfficeEvidencePage*` 的入口 | T3、T4 | AC93.18～22、CMV-AC13、示範畫面對照 | 待開 |
| T34 | F | 缺失與處置分頁（每缺失一張卡）、處置對話框、改善後照片 | `frontend/src/deficiencies/` | T32、T11（切真後端） | AC73～AC76、示範畫面對照 | 待開 |

### 收尾

| ID | 組 | 內容 | 獨占的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|---|
| T40 | X | 手冊與 Q&A（用詞、故事式教學）、DEMO 資料與 `seed.py`（走新 API）、九章故事 E2E（真後端）、其餘 demo／e2e 腳本（`seed.py` 與 `photo-corrections` 已在 T6 改走新 API）、孤兒 CSS、過期的 `feedbackPolicies.json` 條目、剩餘舊詞硬字串 | `docs/user-guide/`、`frontend/src/support/content/`、`demo/`、`frontend/src/styles.css`（只刪孤兒）、`frontend/src/ui/feedbackPolicies.json` | 其餘全部 | AC89、AC91、AC93、AC96、AC99 | 待開 |

報告相關的任務（清單、五步、詳情、版次與更正紀錄、核發與送出、快照升版、報告域重建 M3）由 [`report-delivery`](../report-delivery/plan.md) 負責，不在本計畫。

## 示範畫面對照驗收

規格要求流程、位置、用語與步驟數不得比示範畫面差（SHT-R96）。凡畫面任務（T2、T4、T20～T27、T31～T34）的 PR 在合併前都必須附「示範畫面對照」表，否則不得合併：

1. **情境**：桌機 1440、手機 375（另量 360）、深色模式、長資料（長分項名稱、50 張單、20 個位置、10 項檢查項目）各一輪，用真後端的 DEMO 資料。
2. **項目**：每個主要畫面逐項標「更好／相同／較差」：步驟數（SHT-R99 的操作次數）、區塊順序、按鈕字、對話框、空白狀態、手機第一屏、完成後去向、可讀性。示範畫面的版面問題（規格中標★者）必須已改善。
3. **判準**：只要有一項「較差」就不得合併，必須修到相同或更好；沒有「更好」的項目也要附一句理由說明為何維持相同。
4. **證據**：把並排圖留在私人資料夾，PR 只貼成品圖與對照表；版面量測用 `ui-design-system` 的 UDS-R42 腳本，結果貼進 PR。
5. 示範畫面的來源檔與截圖是私人資料，不放進 repo 或 PR。

## 並行分組

同一波內的任務檔案不重疊。對後端與資料庫都有動作的任務標明依賴；前端任務在對應後端任務合併前用 T1 的 mock 開發，合併前最後一步切真後端並跑真後端 E2E。

- **第 1 波**（互不相依）：T0、T1、T2、T3、T5a、T30。
- **第 2 波**：T4（單獨最先合併前端）、T5。
- **第 3 波**：T6（L，後端單獨，自成可綠的一包）；前端同時可做 T20、T21、T27（只依賴 T4）。
- **第 4 波**：T7（權限碼一次定義）、T16（範本庫系統代碼，只依賴 T5）；前端 T23、T24、T26 以 mock 進行。
- **第 5 波**：T8、T10、T11、T12、T13 全部以新檔案為主、彼此檔案不重疊，可同時；**T9 要等報告線 B3**（順序 T6 → 報告線 B1 → B3），B3 尚未合併時 T9 不開工或只做不含作廢的部分；前端 T22、T25、T31、T32 以 mock 進行。
- **第 6 波**：T14（依賴多個後端任務與報告線 B3）；前端 T33、T34、T28 與切真後端。
- **第 7 波**：T40，加上整體走查與逐角色試用。

共用檔案責任（其他任務不得修改，需要時開小 PR 交給責任任務）：

| 共用檔案 | 責任任務 |
|---|---|
| `terms.ts`、`routes.ts`、`AdminPage.tsx`、`AppHeader.tsx`、`ProjectSection*`、`check-button-copy.mjs` | T4（之後各任務只換 element 與自己的字串） |
| `components/index.ts`、`components.module.css`、`ui/Notice` | T2 |
| `styles.css` | 各任務禁動，T40 只刪孤兒 |
| `ui/feedbackPolicies.json` | 各任務只增不刪（衝突時後合併者 rebase），T40 清過期條目 |
| `permission_codes.json`、權限矩陣測試 | T7 |
| 共用冪等表 `idempotency_requests` | T6 建立；報告批次建立由 `report-delivery` 使用（`purpose` 不同） |
| Alembic migration 鏈 | T5（M1）、T6（M2）、`report-delivery`（M3，只加欄與新表）；每個 PR 至多一支，依序接 head |
| 開放登記檔：事件目錄四處（`services/audit.py`、`release/audit-events.json`、`auditLabels.ts`、契約 fixture；由實際寫事件的任務各自加）、`api/main.py` 的 router 註冊、`api/errors.py`、`tests/api/project_write_routes.json`、`tests/contract/test_route_access.py`（要求路由集合完全相等）、`ui/feedbackPolicies.json` | 各任務只加自己的列；後合併者 **merge main**（不用 rebase）再解衝突，不得改別人的列。T6 先把既有路由登記搬到新模組 |
| `frontend/src/sheets/`（型別、client、mock） | T1；契約變更走獨立小 PR 並同步後端契約測試 |
| `backend/tests/contract/test_error_envelope.py` 等讀前端 fixture 的測試 | 刪對應前端 fixture 的任務同 PR 一起改 |

## 風險

- **T6 是大石頭**，也是其他後端任務的前提：單獨審、單獨合併；把位置端點搬檔與逾期、郵件、管理台改寫留給後續任務，降低一次改動量。
- **SQLite 重建表的連鎖刪除**：M1 只 ADD COLUMN（日期時間用 `value_format` 欄），不重建保留表；T0 的筆數核對仍是升級的第一道防線。
- **主線半新半舊**：T4 之後到切換完成前，main 會是半新半舊；示範站與業主環境固定在 v0.7.7 的 tag，業主只看第一個「舊頁已刪除」的建置。
- **CI 必要檢查**：`check` 需要 7 個元件全綠，含 `photo-corrections` Playwright；T32 必須同 PR 換掉該 e2e，否則 CI 紅。
- **CI 長期紅的風險**：T4 只掛載現有頁面並同 PR 改 e2e；T6 把 M2、移除計畫的全部引用、開單核心、seed 與 e2e 放在同一包，不留中間狀態；T5a 先把大檔拆開降低審查難度。
- **`FieldResults` 約 2.7k 行**：T30 先零行為拆檔，T32 再改；不就地大改舊檔。
- **併發與鎖**：T6 到 T11 每個含鎖的任務（含作廢對報告產製、核發的併發測試）都要在 `backend/tests/db/` 補 SQLite 與 PostgreSQL 的併發測試（`tests/api` 只跑 PostgreSQL 參數案例，放錯位置會漏測）。
- **視覺與可用性**：新頁依 README 的原型關卡，由負責人逐角色走過；規格的畫面區塊與狀態句即原型依據，不得另立與規格衝突的版面。
- **報告接點延遲**：T9 的作廢守門先用 `report-delivery` 提供的函式簽章；若報告線 B3 尚未合併，作廢相關部分等它，其餘動作先做；函式簽章以 RPT-R42 為準。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| AC01～AC15 | `backend/tests/db/`（含 T0 的升級測試）、`backend/tests/api/`；SQLite 與 PostgreSQL 各跑 |
| AC20～AC34 | `backend/tests/api/test_sheets_open*.py`、`tests/db/test_sheets_open_concurrency*.py`；前端貼上解析的單元測試與 T24、T25 的元件測試 |
| AC40～AC55 | 表驅動的矩陣測試（狀態×角色×動作）；併發測試放 `tests/db/`；契約測試 `test_route_access.py` |
| AC60～AC77 | `backend/tests/api/`（結果、暫存、缺失）；前端逐項頁測試；T32 的真後端 E2E |
| AC71 | 前端元件測試（模擬上傳佇列未完成）加真機操作紀錄（沿用 BottomBar 與 iOS 的既有備註：iOS 真機行為需實機驗證） |
| AC80～AC91 | `backend/tests/api/`（含查詢次數斷言）、前端頁面測試、T40 的九章故事 E2E（真後端、各角色走完整流程） |
| AC93.01～22 | 逐項各一個 E2E 步驟或測試；T28 彙整成清單附在 PR |
| AC100～AC105 | `backend/tests/api/`、`tests/db/`；前端 T20、T26 的測試（含 T14／T26 進貨統計角色矩陣） |
| 發版驗收 | 負責人逐角色試用；`make check`；SQLite 與 PostgreSQL 的 migration 在 CI 皆綠 |

## 考慮過但沒採用的做法

- **保留計畫層為隱藏預設批次**：資料庫改動最少，但每次開單要取得或建立預設計畫、`is_default` 唯一索引、狀態與封存欄位永遠無人使用，詞彙與規則多一層；正式站沒有需要保留的舊資料，故不採用。
- **整庫重建新 baseline**：多刪約 60 支舊 migration，但會丟失永久 append-only 的操作紀錄與帳號，release 與備份流程以 Alembic revision 為準的鏈也會斷；不採用。
- **保留資料升級（約 9 支 migration）**：兩支要重建被引用最多的表，且舊資料的類型與系統永遠是空，要長期維護「未分類」分支；不採用。
- **前端暫存、不建草稿表**：不符合「換裝置也能接著填」的需求與定案表（暫存存伺服器）；不採用。
- **報告改成只收整張單**：與既有的取捨自由（可展開選項次與照片）牴觸，已改為預設整張收錄、可展開；詳見 `report-delivery`。
- **新舊畫面並存、整合分支**：測試與守門檔案雙份、衝突熱點更多、最後一次大 rebase；不採用，改主線逐頁替換。

## 規格澄清（#1302）

同步 T6、T12～T14 的實際拆檔入口；T13 的位置服務與 API 路徑核對後維持不變。補列 T6／T8 的 AC59 交接、進貨統計 AC105 Proof，以及 T10／T33 的 CMV-AC13 後端與畫面承接。新增模組仍標新檔，既有入口不冒充已完成的新 API。

- 規格澄清（#1302，協調者判斷，非負責人裁定）：T12 只移除計畫層舊分支，保留 SHT-R48／AC48 的重查選擇。
