# 範本系統（template-system）：實作計畫

**規格**：[spec.md](spec.md)

本計畫依 `template-system` 現行需求拆分任務。T1～T20 保留歷史實作拆分與 Proof；其中提及 `SystemRoleAssignment`、`template_admin`、範本管理員跨專案讀取／存檔的任務內容只描述舊切片，不構成現行授權。現行 P1／P3 交接由 T21 承接，依 TPL-R09 與 TPL-AC25；專案內直接存範本與其 API 保留待決，不續用舊跨專案能力。專案查核項目副本的最小資料表由本規格的 T1、套用寫入由 T4 負責；專案查核項目編輯權限代碼為 `project_inspection_item.edit`。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T1 | 定義並實作工程類別、系統、每筆帶 `system_id` 的查核項目範本、項次、文字與數值標準、實測欄位、照片需求、最小 `ProjectInspectionItem` 副本資料表，以及以固定角色代碼指派的 `SystemRoleAssignment`；名稱去除前後空白並忽略大小寫後在同一父層唯一；數值標準依 TPL-R11 綁定。角色清單以程式 enum／常數表示，不建角色定義表或 seed；指派／收回寫稽核。只存結構，不建 `Template Version`、interval、結果、實測值或照片資料 | `backend/app/models/`、`backend/alembic/versions/`、`backend/tests/db/` | `database-foundation` #110、`domain-model`、`audit-log` | TPL-AC02、TPL-AC03、TPL-AC04、TPL-AC07、TPL-AC08、TPL-AC09；DBF-AC12、DBF-AC13 | #325 |
| T2 | 全系統範本管理員授權與指派：本規格新增的全系統角色機制沿用 `authentication` 授權入口，支援範本權限檢查、Admin 指派／收回範本管理員並寫稽核紀錄、查看所有專案與將專案項目存為範本；Admin 與範本管理員可管理範本庫及存成範本，專案編輯者可唯讀瀏覽範本並套用；不得把全系統角色併入 `is_admin` 或專案 `Role` | `backend/app/` 授權服務與相關測試（依 T1 實際路徑調整） | T1；`authentication`、`audit-log` | TPL-AC01、TPL-AC06、TPL-AC08 | #326；專案項目存成範本 API #365 |
| T3 | 範本庫服務與 API：工程類別、系統新增／改名／刪除，以及單項範本 CRUD 與覆蓋更新；整個系統僅以 `system_id` 查詢或操作其項目集合；刪除有子系統／範本分別回 `template.category_not_empty`／`template.system_not_empty`（409）；依 api-conventions 實作錯誤、UUID 與分頁，讀取授權依 T2，所有範本寫入允許 Admin 或範本管理員；另以 `system_id` 提供分頁巢狀讀取與整系統覆蓋；Admin 依 AUT-Q2 可讀，請求內的實測欄位識別只用於綁定，持久 UUID 由後端產生 | `backend/app/api/`、`backend/app/auth/access.py`、`backend/app/services/`、`backend/app/main.py`、`backend/tests/api/`、`backend/tests/contract/`、`docs/specs/template-system/`、`docs/specs/authentication/spec.md` | T1、T2 | TPL-AC01、TPL-AC02、TPL-AC03、TPL-AC04、TPL-AC07、TPL-AC08、TPL-AC09、TPL-AC10 | #327、#389 |
| T4 | 專案套用範本：依 `project_inspection_item.edit` 複製單項或指定 `system_id` 下全部項目結構至 `ProjectInspectionItem`，並保存 `project_id`、來源範本名稱、套用時間及套用當下來源類別／系統名稱；系統套用來源名稱用系統名稱。提供專案成員、Admin、範本管理員讀取完整副本的 cursor 分頁 API。驗證來源覆蓋、改名或刪除不影響副本與來源路徑快照；舊資料路徑未知時保留空值。P4 得擴充副本欄位並定義作廢／重查／更正流程 | `backend/app/` 專案服務/API 與測試 | T1、T2、T3 | TPL-AC05、TPL-AC06、TPL-AC08 | #328；專案副本列表 API #365 |
| T5 | MVP 範本管理 UI：管理兩層分類、編輯範本結構、標準與實測欄位定義、管理照片需求、預覽單項與整個系統範本；入口掛載於既有 AdminPage，瀏覽連結位於 FieldPage，樣式沿用全域樣式表；Admin 與範本管理員皆可編輯 | `frontend/src/admin/templates/api.ts`、`frontend/src/admin/templates/api.test.ts`、`frontend/src/admin/templates/TemplatesPage.tsx`、`frontend/src/admin/templates/TemplatesPage.test.tsx`、`frontend/src/admin/AdminPage.tsx`、`frontend/src/admin/AdminPage.test.tsx`、`frontend/src/field/FieldPage.tsx`、`frontend/src/field/FieldPage.test.tsx`、`frontend/src/styles.css` | T2、T3 | TPL-AC02、TPL-AC03、TPL-AC04、TPL-AC07、TPL-AC09、TPL-AC10 | #329、#357、#389 |
| T6 | 專案套用與存為範本 UI：由具 `project_inspection_item.edit` 權限者以 `template_id` 套用單項，或以 `system_id` 套用整個系統；Admin 與範本管理員可跨專案瀏覽並把專案項目存至指定系統；顯示副本記錄的來源名稱與時間。範本頁另提供管理者跨專案存入範本的流程，並驗證非成員只有讀取／複製能力；專案查核項目列表提供引用任務數（含 #734 負責人核可的綜合修正） | `frontend/src/admin/projects/ProjectTemplatesPage.tsx`、`ProjectTemplatesPage.test.tsx`、`projectTemplatesApi.ts`、`projectTemplatesApi.test.ts`、`frontend/src/admin/projectItems/ProjectItemLinks.tsx`、`ProjectItemLinks.test.tsx`、`ProjectItemLinks.css`、`frontend/src/admin/projectItems/api.ts`、`api.test.ts`、`frontend/src/admin/projectItems/ProjectItemChangePage.tsx`、`ProjectItemChangePage.test.tsx`、`frontend/src/admin/templates/TemplateItemEditor.tsx`、`frontend/src/admin/planning/PlanningPage.tsx`、`PlanningPage.test.tsx`、`PlanningPage.css`、`ProjectZonesPage.tsx`、`ProjectZonesPage.test.tsx`、`frontend/src/admin/projectHome/ProjectSectionShell.tsx`、`ProjectSectionShell.test.tsx`、`ProjectSectionShell.css`、`ProjectHomePage.tsx`、`ProjectHomePage.test.tsx`、`frontend/src/admin/projects/ProjectDetailPage.tsx`、`ProjectDetailPage.test.tsx`、`ProjectCreationForm.tsx`、`ProjectsPage.tsx`、`ProjectsAdmin.test.tsx`、`frontend/src/auth/ChangePasswordPage.tsx`、`ChangePasswordPage.test.tsx`、`frontend/src/admin/templates/TemplatesPage.tsx`、`TemplatesPage.test.tsx`、`SaveTemplateFromProjectPage.tsx`、`SaveTemplateFromProjectPage.test.tsx`、`SaveTemplateFromProjectPage.css`、`frontend/src/routes.ts`、`routes.test.ts`、`frontend/src/admin/AdminPage.tsx`、`backend/app/api/v1/project_inspection_items.py`、`backend/app/services/inspection_details.py`、`backend/tests/api/test_project_template_application.py`、`test_project_item_removal.py`、`test_planning_query_counts.py`、`docs/specs/template-system/spec.md` | T2、T3、T4 | TPL-AC05、TPL-AC06、TPL-AC08、TPL-AC30、TPL-AC31 | #330、#389、#734、#736 |
| T7 | E2E／整合驗收與文件收尾：驗證權限、複製隔離、照片需求結構及不版本化；依規格確認範圍並更新索引，確保 TPL-AC01～TPL-AC12 都有證據 | `backend/tests/api/`、`backend/tests/contract/`、`frontend/` 範本相關測試、`docs/specs/template-system/spec.md`、`docs/specs/template-system/plan.md`、`docs/specs/README.md` | T1～T6、T8（#356）、#357、#365 | TPL-AC01～TPL-AC12 | #331 |
| T8 | 範圍條件兩種形式與套用同名拒絕：更新數值標準欄位、驗證、遷移、複製與重複名稱檢查 | `backend/`、`docs/specs/template-system/`、必要的 `docs/specs/database-foundation/` | T1、T3、T4 | TPL-AC11、TPL-AC12 | #356 |
| T9 | 依核可原型重設範本管理 UI：階層導覽與詳情、手機單欄往返、分開新增與改名、單頁項次卡片與即時預覽、欄位錯誤及草稿保留；項目寫入使用既有單項端點，並驗證綁定欄位的 `unit: null` 契約，不變更 API 端點。#427 第 1 輪修正另持久化實測欄位順序，覆蓋範本、專案副本與任務快照 | 原 T9 檔案；另含 `backend/app/models/template_system.py`、`backend/app/models/inspection_planning.py`、`backend/app/services/template_library.py`、`backend/app/services/inspection_details.py`、`backend/app/services/project_templates.py`、`backend/app/services/inspection_planning_snapshots.py`、`backend/alembic/versions/`、`backend/tests/api/test_project_template_application.py`、`backend/tests/services/test_inspection_planning.py` | T3、T5、T8 | TPL-AC13～TPL-AC17 | #427 |
| T10 | 依核可原型重設專案套用與存為範本流程：內業專案卡片入口、單項／整系統預覽與確認、同名出口、存為範本目的地選擇與衝突保留；Field 首頁移除範本入口；補上 1280px／360px 前端流程驗收並保留 API 權限行為 | `frontend/src/field/ProjectTemplatesPage.tsx`、`ProjectTemplatesPage.test.tsx`、`projectTemplatesApi.ts`、`projectTemplatesApi.test.ts`、`frontend/src/admin/templates/TemplateLibraryNav.tsx`、`frontend/src/admin/projects/ProjectsPage.tsx`、`ProjectsAdmin.test.tsx`、`ProjectItemLinks.tsx`、`AdminPage.tsx`、`AdminPage.test.tsx`、`frontend/src/App.tsx`、`frontend/src/field/FieldPage.tsx`、`FieldPage.test.tsx`、`frontend/src/styles.css`、`docs/specs/template-system/`、`docs/specs/field-ui/spec.md`、`docs/specs/template-system/ui-apply-prototype.html` | T2、T3、T4、T6、#441 | TPL-AC21、TPL-AC22、FUI-AC13 | #429 |
| T11 | 範本 API 採用 `error.fields`（TPL-R24，[#432](https://github.com/speko-tw/inspect-flow/issues/432)）：服務層 `InvalidTemplateError` 改帶欄位路徑與資源專屬碼（每種結構違規各自對應，整系統覆蓋含 `/items/{k}`）；驗證函式（`validate_template_structure`、`validate_system_structures`）與專案查核項目 PATCH 的 `_validate_project_points` 都改為收集全部違規後一次回報，不在第一個錯誤就 raise；範本庫寫入端點與專案查核項目 PATCH 的 422 回 `fields`，資料庫約束造成的 422 維持只有 `error.code`；後端契約測試含 sentinel | `backend/app/services/template_library.py`、`backend/app/api/v1/template_library.py`、`backend/app/api/v1/inspection_planning.py`（只動 PATCH 點位驗證的呼叫）、`backend/tests/api/`（範本與專案項目 422 測試） | api-conventions T7 | TPL-AC26 | #432 |
| T12 | 範本編輯器依 `error.fields` 顯示欄位錯誤（TPL-R18、TPL-R24）：把 `path` 對應到標題、項次、實測欄位、數值標準與照片數欄位，展開有錯誤的項次並聚焦第一個錯誤，對不到欄位的併入一般提示；待修正數量由畫面自己的欄位錯誤計算，不拿 `fields.length` 當總數（`fields` 不保證涵蓋全部錯誤，也可能被截在 100 筆）；沒有 `fields` 時維持現行一般提示與草稿保留；接真實 API | `frontend/src/admin/templates/TemplateItemEditor.tsx`、`InspectionPointCard.tsx`、`MeasurementFieldEditor.tsx`、`NumericStandardEditor.tsx`、`templateEditorUtils.ts`、`TemplatesPage.tsx`、`frontend/src/admin/projectItems/api.ts`、`frontend/src/admin/projectItems/api.test.ts` 與對應前端測試 | api-conventions T8；T11（真 API） | TPL-AC27、TPL-AC16 | #432 |
| T13 | 套用來源路徑顯示（#667）：新增可空來源類別／系統快照欄位；單項與系統套用都在同一交易讀取來源並保存名稱；專案項目 API 回傳兩欄，前端統一顯示「類別／系統」，舊資料顯示未記錄、不從來源範本名稱推測；migration 可升降版 | `backend/app/models/template_system.py`、`backend/app/services/project_templates.py`、`backend/app/services/inspection_details.py`、`backend/app/api/v1/project_inspection_items.py`、`backend/alembic/versions/`、`backend/tests/api/test_project_template_application.py`、`backend/tests/db/test_migrations.py`、`frontend/src/admin/projectItems/`、`docs/specs/template-system/`、`docs/specs/inspection-planning/` | T1、T3、T4 | TPL-R08、TPL-AC05 | #667 |
| T14 | 存為範本時可選擇名稱（#434）：API 接受 optional `name`，省略沿用來源名稱；依範本名稱規則 trim、限制 256 字元並由系統內唯一索引拒絕同名；稽核事件保存最終名稱；UI 預填來源名稱，衝突後可修改名稱重試 | `backend/app/api/v1/project_inspection_items.py`、`backend/app/services/project_templates.py`、`backend/app/services/audit.py`、`backend/tests/api/test_project_template_application.py`、`frontend/src/admin/projects/ProjectTemplatesPage.tsx`、`ProjectTemplatesPage.test.tsx`、`projectTemplatesApi.ts`、`docs/specs/template-system/spec.md`、`plan.md` | T3、T6；#382 稽核事件 | TPL-R26、TPL-AC22、TPL-AC29 | #434 |
| T21 | P1／P3 現行讀取、套用、建議審核與管理權切換：任何專案成員可讀可用範本不因隱藏導覽而撤權；工程師以上套用及提出建議；範本管理權可管理範本庫與 DOCX 樣板並審核獨立副本，不取得專案或報告內容權限。移除範本頁任選專案存檔入口及舊 `template_admin` 跨專案能力。專案內直接存範本入口與 `POST /projects/{project_id}/templates` 的去留及授權依 TPL-R09 待決，不延用舊權力；封存專案成員的範本讀取細節亦待決。逐項驗收：低角色直連讀取、導航隱藏、角色包含、審核副本、DOCX 管理隔離、來源／報告內容拒絕及 Admin 例外 | 範本導覽、讀取／套用／建議／審核 API、DOCX 管理與權限測試；移除任選專案入口；待決 direct-save 確認後再拆後端改動 | P1 導覽；P3 固定角色與管理權；report-delivery 樣板管理接點；direct-save 待決不阻擋已裁定的讀取／套用／建議切片 | TPL-R09、TPL-AC25；#1071；R3／R4 各自依賴本規格，不等待全部 P4 | #1073 P1/P3 |

- 每個任務一個 PR 就能完成，並能單獨驗收；任務 issue 開立前應把表內概略檔案責任換成實際檔案清單。
- 每條本規格 AC 至少由一個任務涵蓋；TPL-AC01、AC08 涵蓋權限及管理員指派稽核，AC02～AC04 涵蓋結構與不版本化，AC05～AC06 涵蓋複製與權限，AC07 涵蓋標準及照片需求，AC09 涵蓋實測欄位結構與單位。
- 不在本計畫建立報告範本、檢查層級（自主檢查／抽查（驗））欄位、現場證據上傳、實測值、自動判定、interval 自動切分；範本建議審核另由下方 0.6.x T15～T20 承接。
- 任務 issue 已開立，依表格 T1～T7 對應 #325～#331。
- T8 依負責人追加裁定由 #356 落地；範圍兩種形式與同名拒絕分別對應 TPL-AC11、TPL-AC12。
- T9 依負責人 [#427 定案留言](https://github.com/speko-tw/inspect-flow/issues/427#issuecomment-5981195507) 與核可原型調整既有 T5 介面；單項 API 沿用 T3，不修改後端產品程式碼。
- #365（PR #370）補上專案查核項目列表與存成範本 API；#357（PR #376）補上畫面，納入 T7 收尾驗收。
- #389（負責人依 #387 指示）：Admin 與範本管理員可管理範本庫、存成範本及跨專案瀏覽；一般專案成員維持 403。此變更採用 `backend/app/auth/access.py` 的共用授權判斷，並由 TPL-AC08 API／契約測試及前端 Admin 控制項測試驗證。
- TPL-AC07 在本規格只驗收範本端每項次恰好一筆必填照片需求（多送一筆回 422）、`min_count >= 1`、無上限、固定照片類型，以及拒絕 `overview`／`is_overview` 總覽標記（範本沒有此欄位，因此總覽照不計入項次最低數量）；現場覆蓋與總覽照行為移交 P6 `field-evidence` #105。
- #538（負責人裁定，意圖見 [KD-78](../../intents/03-decisions-and-stack.md#kd-78)）：範本庫管理改為範本模組權限（`template.manage`、`template.use`；委派不附帶編輯能力，TPL-R09、TPL-AC25）；`template_admin` 與 `SystemRoleAssignment`（T1、T2）僅過渡期保留，改造時逐人轉換、不得失去權限，由 [`domain-model` 後續任務 M](../domain-model/plan.md#1073-固定角色及管理權分期實作) 與 `authentication` 任務 Q 接手；本計畫 T1～T10 已完成的內容不改寫。規格合併到程式完成前，T2 的行為維持不變。
- #429 原型核可後，TPL-AC21～TPL-AC22 覆蓋套用、存為範本及內業專案工作台；互動與文案依原型，技術細節標為規格設計。正式套用網址為 `/projects/{id}/inspection-items/templates`；舊 `/admin/projects/{id}/inspection-items/templates` 與 `/admin/projects/{id}/templates` 回 404、不轉址（#705）。
- #482（v0.3.0 走查缺陷修正）：套用頁依登入本體的 `has_template_access`（#484）顯示「存為範本」，並新增 TPL-AC23～TPL-AC24；#486 將 TPL-AC24 的格式化函式共用至範本編輯器與現場詳情。驗證由 `inspectionStandard.test.ts`、`TemplatesPage.test.tsx`、`ProjectTemplatesPage.test.tsx`、`ProjectItemChangePage.test.tsx`、`TaskDetail.test.tsx` 負責。
- #434（負責人直接指示的範圍變更）：新增 T14，涵蓋存為範本 API 的可選名稱、重用範本標題 trim/長度/同系統不分大小寫唯一規則、UI 名稱預填與衝突後改名重試，以及 `template_item.created_from_project` 的最終名稱稽核。TPL-R23／TPL-AC22 先前「不得有名稱欄」由本項目修正；不需另開 spec-change issue。
- #382（發版前稽核缺漏）：依 TPL-R25／TPL-AC28，在範本庫服務寫入分類、系統及查核項目事件，在專案套用服務以一筆 `project.template_applied` 記錄來源與實際項目數；整系統覆蓋沿用逐項事件。事件目錄、事件欄位與白話標籤同步見 `audit-log` ALG-R32／ALG-AC31；不含範本模組權限授予／收回（#538）。

## 並行分組

T1～T20 的條文是各歷史 issue／PR 的實作範圍記錄；其舊授權敘述不覆蓋 T21 與現行 TPL-R09。依實際改動檔案及依賴拆波；以下僅為預排，開 issue 前需依 `domain-model` 最終責任表覆核，避免共用 migration、model registry、router 或授權檔案重疊。

- 第 1 波：T1（範本與全系統角色資料模型、migration；共用 migration 鏈，單獨執行）。
- 第 2 波：T2（授權與稽核；依賴 T1）。
- 第 3 波：T3（範本服務與 API；依賴 T1、T2，避免 API 權限驗收早於授權）。
- 第 4 波：T4（依賴 T1 資料模型、T2 授權與 T3 API 完成）。
- 第 5 波：T5（前端範本管理；依賴 T2、T3）與 T6（專案套用；依賴 T2、T3、T4）；若路由及共用 client 不重疊可並行，否則依序。
- 第 6 波：T7（整合驗收、規格收尾與索引同步）。
- 第 7 波（#432，api-conventions 的 `error.fields`）：T11（後端採用，依賴 api-conventions T7）；T12（範本編輯器畫面，依賴 api-conventions T8 與 T11；與 T11 的程式檔不重疊，但要用真實 API，所以排在其後）。T11、T12 的最後合併者在同一個 PR 把本規格改回已完成。

## 風險

- **專案列表授權影響**：範本管理員跨專案瀏覽需調整既有 `/api/v1/projects` 授權；T2 應與 `domain-model`／projects 契約對齊並驗證其他呼叫者。
- **歷史全系統角色模型**：T1/T2 當時使用的 `SystemRoleAssignment`／`template_admin` 不屬現行授權；新任務依四角色與範本管理權契約執行，不新增舊角色指派路由或跨專案內容權。範本管理權授撤稽核依 TPL-R09 與 audit-log 現行事件目錄。
- **待決 direct-save**：專案內存為範本入口及 POST API 的保留範圍／門檻待負責人裁定；不影響既定讀取、套用、建議及審核工作，也不授予舊範本管理員能力。
- **專案副本與任務快照界線**：專案副本欄位及修改後套用到未完成查驗單的流程由 TPL-R37 與 `inspection-sheet` 定義；T4、T6 只依本規格處理套用複製與來源名稱／時間，不依賴 KD-56。
- **照片欄位與證據類型**：MVP 只收照片且照片無張數上限；MVP 不建立 `TEXT` Evidence 類型。
- **分類名稱唯一性**：名稱先去除前後空白，再以不分大小寫的方式於相同父層比較；T1 依此規則建立與驗證唯一性約束。
- **資料複製完整性**：套用整個系統須涵蓋分類、項目、項次、檢查標準及照片需求；使用交易確保複製完整或全數回滾，依架構基準 §12.3–12.7 與 KD-47。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| TPL-AC01 | 後端 API 整合測試：專案編輯者不得建立、修改或刪除範本；範本管理員可建立範本；讀取與套用權限依 TPL-AC08 驗證。 |
| TPL-AC02 | 資料庫/API 測試：同一父層同名被唯一性規則拒絕，不同父層同名成功，且 model/schema 無代號欄位。 |
| TPL-AC03 | model/API 測試：建立各類結構後讀回相等；資料表與序列化回應不含現場結果、照片檔或 interval。 |
| TPL-AC04 | API 測試：更新同一 `Inspection Template` 後只有一份最新內容，migration/schema 中不存在 `Template Version`。 |
| TPL-AC05 | 服務/API 測試：以 `template_id` 套用單項、以 `system_id` 套用整個系統；確認每筆 `ProjectInspectionItem` 複製完整、含 `project_id`、來源名稱與時間，且來源變更不影響專案資料。 |
| TPL-AC06 | 權限與整合測試：範本管理員可跨專案讀取並存成範本；專案副本在來源刪改後保持不變。 |
| TPL-AC07 | API 測試 `test_photo_requirements_are_required_unbounded_and_photo_only`、`test_template_writes_reject_two_photo_requirements_per_point`、`test_structure_validation_requires_exactly_one_photo_requirement`、`test_save_as_template_rejects_a_source_with_two_photo_requirements`、`test_project_item_patch_rejects_invalid_point_structure`，以及資料庫測試 `test_duplicate_photo_requirement_rows_are_blocked_by_the_database`與遷移測試 `test_evidence_unique_migration_keeps_largest_min_count_per_point`：每項次恰好一筆必填照片需求（範本 POST、PUT、整系統 PUT 與專案項目 PATCH 送兩筆都回 422；另存為範本的結構驗證與資料庫唯一索引同樣擋下）、`min_count >= 1`、無最大數量且只接受照片；送入 `overview`／`is_overview` 總覽標記回 422，範本沒有總覽需求欄位，因此總覽照不計入此最低需求。現場照片覆蓋、跨項次共用及總覽照選拍由 P6 `field-evidence` #105 驗收。 |
| TPL-AC08 | API 整合／契約測試：逐端點驗證讀寫權限；Admin 與範本管理員可執行所有範本庫寫入、存成範本及跨專案瀏覽，一般專案成員（含專案管理者）仍為 403；只有 Admin 可指派或收回固定 `template_admin` 角色，成功後查核稽核紀錄；Admin 與範本管理員的 `GET /api/v1/projects` 均回傳全部專案，其他非 Admin 為 403；正式條件見 domain-model 專案管理 API；分類或系統刪除衝突回指定 409；路徑、UUID、內容型別與錯誤 envelope 依 `api-conventions`。 |
| TPL-AC09 | model/API 測試：同一項次可設多個文字或數字實測欄位；數字欄位有單位；每個數值標準綁定一個數字欄位，僅該欄位單位自動帶入且不可另設；範本 schema 不含現場填值或換算行為。 |
| TPL-AC10 | 前端測試：範本管理 UI 可管理工程類別、系統與單項查核項目範本；分類或系統刪除衝突顯示對應 409。 |
| TPL-AC11 | API／migration 測試：兩種形式建立、更新與讀回；省略形式預設 `tolerance`，且空誤差補 `0` 並持久化；明填形式時空誤差及其他非法欄位組合回 422；舊資料轉為 `tolerance` 且空誤差補 `0`；套用後再存成範本保留形式。 |
| TPL-AC12 | API 測試：單項與整系統套用遇同專案同名回 409 與衝突名稱；整次無新增項目。 |
| TPL-AC17 | API 整合測試驗證欄位順序在範本建立／讀取、套用、存回範本及任務快照中一致；migration 對舊資料依 `created_at`、`id` 回填。 |
| TPL-AC17（#427 第 2 輪） | 含資料的 migration 測試：範本、專案副本、任務快照的測量欄位與數值標準在 upgrade、downgrade、再 upgrade 後筆數與內容保留，且欄位順序回填正確。 |
| TPL-AC24（#486） | 共用格式化單元測試及範本編輯器、專案查核項目修改、套用預覽、現場任務詳情前端測試：區間、公差、單側、文字回退與未設定顯示一致；編輯器草稿的單側區間顯示未設定；桌面與 360px 登入後點擊走查，截圖附在 PR。 |
| TPL-AC46（#1226） | `backend/tests/db/test_strict_numeric_condition_migration.py`（SQLite 與 PostgreSQL：三張標準表接受 `<`、`>`、拒絕未知條件，升級／降級／再升級，降級遇嚴格條件資料時拒絕）；`backend/tests/api/test_template_library.py`、`test_project_item_creation.py`（範本、專案項次、任務快照往返）；`backend/tests/services/test_report_docx.py`（報告印出 `> 1 m`、`< 5 m`）；前端 `inspectionStandard.test.ts`、`batchRows.test.ts`、`NumericStandardEditor.test.tsx`（格式化、解析往返、條件選項）。 |
| TPL-AC26（#432） | 後端 API 測試：各結構違規（含綁定欄位帶單位）與模型驗證的 422 回 `error.fields`（路徑含整系統覆蓋的 `/items/{k}`、重複者各一筆）；資料庫約束的 422 沒有 `fields`；sentinel 測試回應不含請求值；既有 409、403 不變。 |
| TPL-AC27（#432） | 前端測試：帶 `fields` 時錯誤顯示在欄位旁、有錯誤項次展開並聚焦第一個錯誤；沒有 `fields` 或形狀錯誤時一般提示並保留草稿；路徑對不到欄位併入一般提示；對真實後端走查，桌面與 360px 截圖附在 PR。 |
| TPL-AC28（#382） | `backend/tests/api/test_template_library.py`、`backend/tests/api/test_project_template_application.py`、`frontend/src/admin/audit-log/auditLabels.test.ts`：驗證分類／系統／項目 CRUD 與整系統覆蓋、單筆套用事件與項目數、空系統及冪等操作不寫、稽核失敗回滾與新事件白話對照。 |

## 考慮過但沒採用的做法

- **把全系統角色模型交由其他規格**：KD-49 已裁定全系統角色機制與專案角色、`is_admin` 並存且互相獨立；`domain-model` 目前沒有此實體，本規格負責定義範本管理員及其角色／指派模型，避免依賴不存在的模型。
- **把專案副本與任務需求快照合併**：KD-55 已把修改檢查表後的處理交給查驗單規格（TPL-R37、SHT-R48）；本規格仍定義 0.3.x 最小 `ProjectInspectionItem`，避免範本覆蓋語意改寫任務既有需求。
- **替查核範本保留版本表**：與 KD-03、PR-04 的現行裁定相反；專案套用副本承接快照，任務快照仍在建立任務時產生。
- #432 新增 `error.fields`：T11、T12 與 TPL-AC26、TPL-AC27 只涵蓋範本 API 與範本編輯器；其他 API 與畫面之後逐步採用，不在本計畫。


## Issue #435：專案查核項目移除與改名

- 依負責人 2026-10-22 裁定，在既有 #622 worktree 接續；不建立停用或恢復功能。
- 專案項目 DELETE 依編輯權限覆核，鎖來源項目後查所有 Task 明細（含草稿、取消），沒有引用才清除子結構與變更紀錄，並於同交易新增 `project_inspection_item.deleted`。回應帶任務數，操作紀錄加白話標籤。
- PATCH 改名與套用範本共用名稱檢查鎖，trim／casefold、排除自身；409 保留 UI 編輯內容並提示換名。含非草稿引用時，只有純改名預設不要且保留確認；其他修改須明確選擇。只有草稿（含改名）不詢問、送 true，Snapshot 原位更新。
- 實作範圍：`backend/app/services/inspection_planning.py`、`project_templates.py`、`backend/app/api/v1/inspection_planning.py`、`backend/app/api/errors.py`、前端 `projectItems/` 與 `audit-log/auditLabels.ts`；不需 migration。
- 驗收：`tests/api/test_project_item_removal.py`、`tests/db/test_project_item_removal.py`（SQLite／PostgreSQL）、`tests/db/test_project_item_edit_concurrency.py`、`tests/services/test_audit.py`、`ProjectItemLinks.test.tsx`、`ProjectItemChangePage.test.tsx` 與 `auditLabels.test.ts`。
- TPL-AC30：先取得新增測試紅燈，再執行 `make check`（專用 `inspectflow_test_622`、4 個前端 worker）、demo E2E 與 1280／390 真畫面截圖；報告保留命令、退出碼、需求與 commit 對照。


### W-P1c 審查修正（#435）

- TPL-R41／TPL-R27 與 ADM-R28／AC27 一致：純改名只問是否一起更新未完成單；涉及標準或記錄方式時未選不可存（TPL-R37）。
- 刪除提示明確說明保留紀錄與草稿刪除的解除方式，取消不解除引用。
- 舊資料已有同名時，正規化標題未變的編輯仍可成功；新增 API 與 PostgreSQL 重用驗收。
- 存為範本持來源 `FOR SHARE` 到複製及稽核完成；PostgreSQL 以固定交錯及 `pg_stat_activity` 驗證兩種先後均互斥：先存完整複製、先刪回 404。
- 先紅後綠，補主線的未選阻擋測試；完整 `make check` 使用 `inspectflow_test_622` 與 4 個前端 worker。

## Issue #723：共用項目欄位檢查

- 在 `TemplateItemEditor` 旁新增獨立驗證模組，兩頁共用欄位檢查與文案；範本同系統重名留頁面檢查，專案重名仍交後端。
- 專案維持 clientKey／id 的穩定錯誤識別；共用檢查保留欄位聚焦與未送出保障。
- 依 TPL-AC16，兩頁前端的容許誤差有填時一律須為非負有限值，避免 KD-52 的 ± 顯示負誤差而誤導；後端 API 接受條件不變。舊格式缺省形式統一為 tolerance。
- 單元測試涵蓋界限、容差、欄位必填與錯誤識別；元件測試將同組輸入套到兩頁，驗證區間空白、負容差、缺省形式及各自重名範圍。驗收對應 TPL-R13、TPL-R16、TPL-R18 與既有 TPL-AC11、TPL-AC16；不改版面。

## Issue #717：停用名稱仍參與比對

套用／改名／存為範本的來源狀態、錯誤訊息與驗證由 inspection-planning 的 #717 接續工作負責，範本庫本身無停用欄位。涵蓋 TPL-R28、TPL-AC32；專案 templates UI 與 API 錯誤轉譯新增停用提示，範本頁不變。

## #717 第 1 輪審查修正

依負責人工作單修正既有停用範圍的規格澄清與驗收：錯誤優先序、啟用同名優先、摘要只計啟用項目、選單重載裁除、草稿停用標示、兩個存為範本入口過濾、錯誤聚焦，以及 PostgreSQL 雙連線鎖等待。不新增或重用 R／AC 編號；仍為規格設計（非負責人裁定），沿用 #717 的負責人指示範圍。

## #717 第 2 輪審查修正

存為範本選到停用來源時，`inactive_name` 的提示改為「來源項目已停用，請先到已停用清單恢復，才能存為範本。」且不附清單連結，與套用／改名的同名衝突提示分開；TPL-R28、TPL-AC32 同步。不新增或重用 R／AC 編號；仍為規格設計（非負責人裁定）。

## 0.6.x 範本建議與核准（#314）

依 [TPL-R29～R36／AC33～AC43](spec.md#template-suggestions)及該節四則負責人裁定拆分。這裡只規劃未來實作，不在本次文件工作建立資料表、migration、API、UI 或新 issue。原 T1～T14 不改為「尚未完成」；下列任務另以 task issue 開立，issue 只追蹤交付工作，規格仍以文件為準。依已凍結規格開工；重大 UI 仍需人工核可原型。

| ID | 0.6.x 內容 | 預定獨占檔案／共用責任 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T15 | 建議主件、不可變修訂／審核／狀態歷程資料與一致性約束；來源刪除隔離、內容快照及穩定邏輯識別；SQLite／PostgreSQL migration 測試，不新增正式範本版本表 | 新 `backend/app/models/template_suggestions.py`、一支 `backend/alembic/versions/` migration、`backend/app/models/__init__.py` 只加匯出、新 `backend/tests/db/test_template_suggestions.py`、既有 `backend/tests/db/test_template_system.py` 僅將正式範本無 JSON 斷言限定在正式結構表，避免誤套到建議快照；migration 鏈單獨一波，先查最新 head | 本節已凍結規格；現有 template-system schema | TPL-AC34～AC36（資料約束）、AC39（唯一性） | #802 |
| T16 | 本人 API：一致性複製來源並建立即送審、退回修訂與重送、撤回、本人清單與各版歷程（從首次送審起）；重用共用授權與結構驗證、expected 欄位／主列鎖；同步五種專屬稽核事件登記（本次文件已列目錄，實作時核對） | 新 `backend/app/services/template_suggestions.py`、`backend/app/api/v1/template_suggestions.py`、新 API／service 測試；`backend/app/template_structure.py` 與 `backend/app/api/v1/template_library.py` 僅抽離／重匯出既有完整結構驗證模型，避免服務依賴路由；`main.py` 只加路由註冊、`api/errors.py` 只登記本功能錯誤碼、`services/audit.py` 只加本功能事件；`test_route_access.py` 本功能存取宣告由本任務一次登記；`tests/services/test_audit.py` 同步專案事件完整目錄斷言 | T15；既有專案項目來源共享鎖／結構驗證與兩層授權；初次提出沿 IP-R23 檢查啟用來源，既有建議不回查來源狀態 | TPL-AC33～AC36、AC41、AC42（本人操作事件） | #803 |
| T17 | 管理 API：曾送審件清單、待審計數、修訂比較、修改、附原因退回與同交易核准入庫；沿用既有名稱／結構／配號規則；故障注入及固定交錯驗證核准、撤回、修訂競爭；新增範本與核准事件一起回滾 | 接續 T16 的同兩個服務／API 模組，重用 `services/template_library.py` 的驗證與建庫函式，必要時只抽共用入口；新 `test_template_suggestion_review.py` API／DB 測試；既有 `test_route_access.py` 同一份宣告盤點補五個審核端點；稽核欄位僅限本功能 | T16（同檔，不能同波）；既有範本建立與稽核機制 | TPL-AC36～AC43（含 SQLite／PostgreSQL 併發與回滾） | #804 |
| T18 | 【人工關卡，已由負責人核可（2026-10-31），依建議調整】提議入口、個人清單與各版原因、待審數量／清單、兩版比較、修改後核准、同名與欄位錯誤的可點原型及試用腳本；先討論設計，負責人親手操作核可，涵蓋 360px 與鍵盤 | `docs/specs/template-system/ui-suggestion-prototype.html`（新增）與本計畫試用腳本，僅本功能區段 | 本節已凍結規格；可與 T15～T17 後端分波工作並行 | TPL-AC40、AC42（只取得 UI 設計核可，不冒充產品 PASS） | #805 |
| T19 | 接真 API 的提議／個人歷程／待審審核畫面；共用既有項目結構編輯器但不改正式範本版本模型；成功刷新計數、失敗保留草稿／目標並就近提示；操作前顯示對象／影響與確認 | 新 `frontend/src/admin/templates/suggestions/`、對應元件／契約測試；`TemplatesPage.tsx` 只加本功能入口與待審數量、專案 `projectItems/` 只對可編輯者加提議入口與「我的範本建議（本案共 N 件）」連結，直接開本人清單並預設篩選本案、返回專案頁；N 為 0 仍可進入並顯示空白說明（不新增全域入口或 Field 首頁入口）、既有 `frontend/src/auth/AppearanceSettings.tsx`（`/settings`）新增只對曾提議者顯示的「我的範本建議」區塊，作為另一個本人清單入口、返回設定頁（不要求仍具來源專案／template.use）、`styles.css` 只加本頁樣式；既有 `routes.ts`、`terms.ts`、`admin/AdminPage.tsx`、`testing/preloadRoutes.ts` 與相關測試登記本功能；`TemplateItemEditor.tsx`／`MeasurementFieldEditor.tsx` 僅增加可選重排、初始收合與取消返回狀態參數；後端 `services/template_suggestions.py`／`api/v1/template_suggestions.py` 及新 `tests/db/test_template_suggestion_ui_contract.py` 只補 ALL／最近送審排序、授權內姓名與時間投影及契約驗收，不新增 migration；開 task 前列實際檔案鎖 | T17 真 API；T18 人工核可；上述共用前端檔案當時責任線先合併 | TPL-AC33、AC36、AC40～AC42（UI 與真後端契約） | #806 |
| T20 | 真後端整合：來源改刪不影響待審，核准後來源改刪亦不影響入庫範本與已核准件、退回兩次重送、管理者修改後核准、撤回競爭、同名與故障回滾、稽核追溯；桌面／360px／鍵盤走查，整理 0.6.x AC 證據與規格索引 | 新本功能 integration／demo 腳本及測試資料；截圖／log 放 repo 外工作目錄；規格與索引只更新本功能完成證據 | T15～T19；驗收用獨立 SQLite／PostgreSQL 測試庫，不與其他線共用會重建的 schema | TPL-AC33～AC43（彙整） | #807 |

### 分波與共用檔案

1. T15 單獨處理 migration／model registry；T18 原型只寫獨立文件，可與後端工作並行。
2. T16 → T17 依序：兩者改相同 service／API 模組，不拆成同波寫入；router、錯誤碼與存取分類登記只由 T16 負責，T17 不再改第二份。
3. T18 核可且 T17 完成後才做 T19；與其他前端線協調 TemplatesPage、projectItems、settings、styles 的責任波次，不動 lockfile。
4. T20 在最終來源跑整合驗收；每支 migration 接最新鏈、不改舊 migration，不為本功能新增跨模組狀態或稽核慣例。

### 驗證對照與風險

- AC33／AC41：API 權限矩陣與本人歷史隔離，含失去來源專案權限、只有委派、只有範本管理權、跨件 revision 與偽造身分欄位。
- AC34：控制來源共享讀與刪除先後；確認原項目、現場值、照片不受影響，後續改源不改待審 JSON。
- AC35／AC36：完整合法／非法轉換、至少兩次退回與重送、每次內容／原因／審核人的不可覆寫、提議人可讀與前後兩版比較（非相鄰拒絕）；版本從首次送審起保存。
- AC37／AC38：退回原因必填、結構驗證／同名／錯誤目標，配號沿用目標系統最大序號；審核者不需要來源專案角色，審核也不授予該角色。
- AC39：SQLite／PostgreSQL 固定交錯的兩人核准、核准對撤回／修訂，以及各寫入點故障；斷言恰一個新範本或全部回滾，不只檢查 HTTP 成功。
- AC43：核准後修改再刪除來源項目，逐欄比較已入庫範本與已核准件／各版／審核／目的地快照完全不變。
- AC40／AC42：跨頁／搜尋不影響待審總數、動作後刷新、無通知功能、settings 曾提議者區塊、專案本人件數連結且全域／Field 無入口；核准新範本事件形狀不改、project_id 空值，五種建議事件均標專案脈絡且僅 approved 保存新範本關聯；真 API／元件與瀏覽器各負責適合層級，原型不是產品通過證據。
- 版本不限次數可能成長：歷程採 cursor 分頁、不默默清除；提議／核准紀錄沿既有不可刪稽核政策保存。正式範本仍不版本化，不能為方便讀歷程而復活 Template Version。
- 自訂 JSON 只存建議結構快照；核准必須轉成既有正規化範本子表並重驗，不把審核 JSON 直接當正式範本資料模型。共享規格只補本功能責任指向與事件區段，無新共用慣例。

### T18：範本建議原型與連續試用腳本（#805）

原型：[範本建議與審核](ui-suggestion-prototype.html)。**已由負責人核可（2026-10-31，[核可與六項調整指示](https://github.com/speko-tw/inspect-flow/issues/805#issuecomment-6541910039)），依建議調整**；本節只交付原型與試用腳本，不代表 TPL-AC40／AC42 的真 API／產品驗收通過。依該核可完成調整後，T19（#806）在 T17 完成後可開工，仍須遵守共用前端檔案責任波次。

這是一份可離線開啟的單檔 HTML，假資料只留在本頁記憶體；每輪重新載入重置，不跨裝置同步。工具列不高於 40px，外觀可切跟隨裝置／淺／深，角色為內業林小姐與範本管理吳經理，說明預設收合。建議內容與各版可操作；其他產品功能不在本原型範圍。下列步驟必須依序進行，後續沿用前面的版本、原因、目的地與狀態。

1. 用 360px 或 1280px 開啟原型，選淺色／深色，角色先用林小姐。檢視專案、來源項目與項次內容；「我的範本建議（本案共 0 件）」仍可直接進清單，顯示本案尚未提出的空白說明，返回回專案頁。姓名選單開設定，尚未提議時不顯示個人區塊，再回專案。
2. 在「鋼筋綁紮」列按「建議加入範本庫」。閱讀複製當下結構、不改來源與送出即待審，以及「待審期間不能修改，只能撤回；撤回後不能再重送」。確認先聚焦取消，先取消再確認提出；本案共 1 件，不建立草擬狀態。成功訊息旁可直接按「查看我的範本建議」。
3. 從專案捷徑直接開本人清單，預設只看本案，返回回專案；另由姓名→設定→個人區塊進入，返回回設定。頂端分列待審／退回／已核准／已撤回件數，計數含當前專案範圍所有狀態、不受搜尋或頁次影響；只看得到林小姐的建議。開第 1 版，閱讀來源、完整結構及首次送審歷程。
4. 切吳經理，從「查核範本」按「待審建議（3）」。搜尋「鋼筋」後只有一件符合，但全體待審仍為 3；清除搜尋，試上一頁／下一頁，待審數不隨本頁筆數改變。其餘兩件由負責 B、C 案、可修改該兩案查核項目的內業陳先生提出，來源為「B 案 FP-2026-02／示範辦公大樓消防改善工程」與「C 案 FP-2026-03／示範廠房消防設備更新工程」；吳經理只擔任審核者。
5. 開啟林小姐的待審件，按「附原因退回」。原因留白、只填空白或超過 1000 字元送出，錯誤須貼原因欄並聚焦，狀態仍待審。填「請補充梁柱接頭的間距與照片要求」，退回確認先取消，再確認；第 1 版及原因、吳經理與時間保留，待審總數減為 2。
6. 切林小姐，由設定開本人清單，看到退回原因與分狀態件數。未修改前「重新送審」停用，旁邊說明須先修改並保存新版本；不能直接重送。
7. 按「修改退回件」，先改名稱再取消修改。放棄框明說本次未儲存的改動會遺失，按鈕為「繼續編輯／捨棄變更」，先聚焦繼續編輯；先繼續確認草稿仍在，再放棄，原第 1 版不變。
8. 再修改，名稱填「鋼筋綁紮與間距檢查」，間距標準改為 180、續接器最低照片改為 3；試欄位與項次重排、增刪及取消移除。另新增數字欄位「覆核間距」、單位 mm，把間距標準綁到新欄位，保留原數字欄位，供比對綁定差異。保留至少一個合法項次，儲存第 2 版；來源與前版不變。
9. 保存後訊息明寫「尚未送審」，訊息下方有「重新送審」。先取消重送確認，再確認；重送確認也明寫待審不能修改、撤回後不能再重送。本件回待審、全體待審回 3，沿用同一件與歷程。
10. 切吳經理開同件，比較第 1／2 版。桌機兩份內容並排展開，寬度 ≤640px 時完整內容預設收合；先看差異摘要，包含綁定欄位。逐項按「看前版／看後版」，自動展開該版並跳到同一穩定項次（新增／刪除的缺側回該版項目內容），可返回差異摘要；完整內容、原因與編輯者仍可讀。
11. 按「修改建議內容」，名稱清空、任一項次最低照片填 0 後保存。欄旁及可跳轉摘要顯示錯誤，第一個錯誤聚焦，其他草稿保留。修正照片為 1，名稱改回「鋼筋綁紮」，保存第 3 版；回詳情核准區，尚未選目的地時提示「已存第 3 版，請選擇目的地後再按核准」，不誤稱已保留；不修改再保存時不增版，訊息以「內容沒有變更」開頭。不直接入庫。
12. 按核准但未選類別／系統，分別就近指出欄位。選建築工程／結構工程後立即出現同名預警及「修改名稱」，不阻擋操作；再按核准才拒絕本次入庫並聚焦名稱。第 3 版、目的地與既有範本保留，未新增或覆蓋。
13. 從同名訊息旁按「修改名稱」，焦點直達名稱，其他項次預設收合；手動展開項次後切換標準選單，重繪不再強制收合，離開編輯頁清除聚焦改名模式；改為「鋼筋綁紮通用版」，另存第 4 版，回核准區重新檢查同名；只有已選系統才提示目的地已保留。不修改再存不增版、不稱已存新版，但仍重查預警。清單與歷程的管理者修訂標示「（吳經理修改）」。選歷史第 1 版，核准區顯示「請切回最新版才能核准」與切回按鈕；切回後目的地不變並重新檢查同名。相鄰比較仍只列 1／2、2／3、3／4。
14. 按核准，確認先取消，確定未入庫；再確認核准。只建立一筆獨立範本，序號接目標系統最大值；來源、舊版與退回紀錄保留，全體待審減為 2。已核准件沒有再次核准／撤回入口。
15. 切林小姐，個人清單看到核准目的地、入庫名稱與第 4 版。逐一讀第 1～4 版：第 1 版的內容及退回原因不被改掉，管理者第 3／4 版、核准者與各次時間可追溯。
16. 回專案，從「混凝土外觀」再提出一件。本人本專案數為 2，包含已核准與新待審；開新件按撤回，先取消保留，再確認撤回。內容與歷程保留，不能重送或核准，全體待審回 2。
17. 從鋼筋項目再提出第三件，吳經理附「請補充施工說明」退回；林小姐修改說明保存第 2 版並重送；吳經理再附「請補充查核時機」退回。保持同件與兩次原因，不限制重送次數。
18. 林小姐檢視第三件第 1／2 版與兩次原因。再修改說明、保存第 3 版並重送；吳經理可比較第 2／3 版，再附「請確認最後照片張數」退回。保留這件退回，供後續查閱三次原因與各版。
19. 林小姐開這件退回件，展開工具列「說明」，勾「模擬失去來源專案編輯權」。本人歷程仍可讀，不能修改或重送；撤回仍可操作，但先取消確認，保留此件退回。回專案不再有提議入口，姓名設定的本人區塊仍可進。
20. 取消失權模擬，回同件把名稱清空，仍可先保存不完整退回修訂；訊息明寫尚未送審。重送時列出所有未完成欄位，按錯誤可進編輯器並聚焦。編輯頁按「儲存並重新送審」同樣先驗完整性，失敗不存新版、不進待審。修正後再按該按鈕，先保存新版再確認重送；取消確認仍保留新版退回狀態。普通「儲存新版本」仍允許未完成內容；名稱空白時，詳情、清單與比較頁均顯示「（未填名稱）」。
21. 吳經理清單切各狀態及搜尋空結果，條件與頁次不改全體待審數。林小姐再從仍有待審／退回件的同一來源提出，確認框提醒但不阻擋，成功建立新件。再退回較舊件、修改重送，待審清單依最近送審時間把較舊但剛重送者排在新件之前，不按建立 ID 或管理者修改時間排序。
22. 吳經理由已核准件重看各版／比較，確認其內容與目的地快照仍可讀，沒有修改已核准件入口。專案原項目仍維持初始內容，不因審核修訂而同步修改。
23. 用鍵盤完整重跑以上動作：Tab／Shift+Tab、Enter／Space、選單方向鍵／Home／End、確認取消／Escape、錯誤摘要導欄位。長內容自然換行、沒有橫向溢出；每個修改、撤回與退回都有可辨認對象與後果。
24. 分別以 360 淺／深、1280 淺／深與 360 純鍵盤依序重跑；逐項斷言六項指示與原始提議／退回／核准／撤回流程，保存截圖，檢查無水平溢出、pageerror、外部請求。外觀與角色切換只影響原型，不更動正式帳號或權限。

**核可後調整範圍**：本輪依負責人六項指示改善入口、計數、手機比較、同名核准、重送與確認文案，以及重複來源提醒／修改者標記／送審排序；原提議資格、不另通知、各版保留及同件重送規則不變。T18 原型調整後即依上述紀錄核可；T19 等 T17 完成後可開工，不以原型自走冒充真 API／資料庫驗收。

### T20：範本建議整合驗收證據（#807）

在最終來源（T15～T19 已合併）上以真後端、真瀏覽器驗收 TPL-AC33～AC43；截圖與 log 放 repo 外，不提交。已在 T15～T19 驗過的測試（`backend/tests/db/test_template_suggestion*.py`）在 SQLite 與 PostgreSQL 重跑引用，不重寫。本任務不改產品行為、不新增 migration。

- 工具：`demo/scripts/suggestion-acceptance.sh sqlite|postgres` 建立獨立資料庫、啟動後端與前端、載入示範資料後依序跑 `demo/scripts/suggestion_integration.py`（真 HTTP，各情境以並行請求驗證競爭）與 `demo/e2e/template-suggestion-acceptance.mjs`（桌面 1280、360px、純鍵盤三段）。PostgreSQL 模式由 `suggestion_db_guard.py` 檢查最終連線目標（拒絕任何網址查詢參數，只接受本機且名稱含 `test` 或 `e2e` 的資料庫，附反例自測）後才清空其 `public` schema；工作目錄與資料庫各有 mkdir 互斥鎖，拿不到鎖或埠位被占用時不刪任何檔案、不停任何程序。
- 人員為虛構：林小姐與陳先生（提議人）、吳經理與王主任（只有 `template.manage`、不是來源專案成員的審核者）；來源項目、目標系統與專案每次執行重建，彼此不共用。

| AC | 真後端證據 |
|---|---|
| TPL-AC33 | `suggestion_integration.py` 的 `scenario_ac33`：十種身分的提議矩陣、被拒者無新件與稽核、停用來源恢復後才可提出、林小姐沒有 `template.use` 仍可提議 |
| TPL-AC34 | `scenario_ac34_ac43`：來源掛現場任務時提議不改來源與任務、內容不含來源主鍵；來源改名、刪除後待審內容與雜湊不變；複製與刪除並行 6 輪皆為完整快照或 404。固定交錯與照片不複製引用 T16 `test_ac34_*` |
| TPL-AC35 | `scenario_ac35_ac36`：待審本人不可改、退回未改不可重送、退回兩次後同一件重送、不可直接改狀態、終止件不可再動作、撤回保留歷程 |
| TPL-AC36 | 同上：第 1 版退回、第 2 版重送、管理者第 3 版後核准；比較 1／2、2／3 成功、1／3 回 422；舊版不可覆寫；畫面為 `desktop-07-compare`、`m360-05-compare` |
| TPL-AC37 | `scenario_ac37`：無權者的清單、退回、核准皆 403、審核者不取得來源寫入權、原因空白或超長回 422 且不留審核與事件、1000 字可退回 |
| TPL-AC38 | `scenario_ac38_ac39`：同名 409（含 trim／casefold）、系統不屬類別 422、不存在 404、改名後核准序號接最大值、範本日後刪除與分類改名不改核准快照；畫面為 `desktop-08-name-conflict` |
| TPL-AC39 | 同上：兩位審核者並行核准、核准對撤回、核准對修訂各 5 輪，皆恰一方成功且範本數與狀態一致；過期 expected 回 `template_suggestion.changed`。各寫入點故障注入與固定交錯引用 T17 `test_ac39_*` |
| TPL-AC40 | `scenario_ac40`：待審數等於逐頁讀完的待審件、分頁與搜尋不改數量、四個動作後數量依序變動、本人隔離與跨人 404、本案件數含所有狀態、從未提議者為 0、沒有通知端點；畫面為 `desktop-01-empty-list`、`desktop-05-settings-entry` |
| TPL-AC41 | `scenario_ac41`：失權後仍可讀清單、詳情與各版並可撤回，修改、重送與新提議皆 403；跨件比較不洩漏；請求夾帶身分或狀態欄位回 422；失權中的編輯畫面引用 T19 |
| TPL-AC42 | `scenario_ac42_trace`：五種事件順序與欄位、來源 `project_id`、無變更與被拒絕無成功事件、`template_item.created` 形狀不變、由範本經核准事件追到建議與受審版本；瀏覽器走查含確認、欄位錯誤就近顯示，並以純鍵盤完成提議、退回、重送、版本比較（看前版、看後版、返回差異摘要）、管理者保存修訂後核准、設定頁進個人清單與逐版歷史、撤回；畫面為 `kbd-01`～`kbd-11` |
| TPL-AC43 | `scenario_ac34_ac43` 與畫面 `desktop-11-approved-after-source-delete`：核准後先改再刪來源，範本、核准件與各版全部不變；另引用 T17 `test_ac43_*` |

驗證中的觀察：撤回、重送、核准與退回的確認框按取消後，焦點不回到原按鈕（只有提議確認框會回）。ADM-R38 只要求開啟時焦點在「取消」與 Esc 等同取消，因此不算違規；若要改善，另開 task。


### 確認框焦點改善（#822）

依 T20 的鍵盤觀察補上取消後的操作連續性：撤回、重送、核准、退回確認框在取消或 Esc 後歸還焦點；成功後由結果訊息承接已消失的操作焦點，沿用 UDS-R18 的成功觸發者消失例外。

實作範圍為 `frontend/src/ui/ConfirmBox.tsx` 與其測試，以及 `frontend/src/admin/templates/suggestions/SuggestionDetailPage.tsx` 與其測試。共用元件維持現有 props 相容，統一取消行為並尊重呼叫頁已指定的焦點；成功與一般卸載的焦點由呼叫頁管理。不修改 `frontend/src/field/`，供照片功能繼續沿用既有 API。

驗證：四個確認框各覆蓋取消、Esc、成功結果焦點；共用元件覆蓋 StrictMode、呼叫頁指定焦點、已移除或停用的觸發者及確認成功。完整 `make check-frontend` 覆蓋其他既有呼叫頁，另以獨立真後端及 Chrome 純鍵盤走四個流程，截圖與原始結果置於工作單指定的 repo 外目錄。

## 專案自建來源（#1065）

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T22 | 配合 #1065 放寬來源欄位；確認來源為空的項目仍依既有規則存為範本、提議及核准；不改範本管理／使用授權 | `backend/app/models/template_system.py`、共用項目序列化；`backend/tests/api/test_project_item_creation.py` 的存入與提議整合驗收；必要時修正 `services/project_templates.py`／`template_suggestions.py`，migration 只由當時的 inspection-planning T17 新增一支 | TPL-R46（原 IP-R34）、#1065；既有 TPL-R26、TPL-R29～R36 | TPL-AC44、SHT-AC09 | #1065 |
| T23 | 依 TPL-R18／TPL-R22，範本建立／修改與專案查核項目新增／修改頁收到含多個 `error.fields` 的 422 時，展開所有出錯項次並聚焦第一個錯誤；展開只由 422 事件觸發，輸入即時驗證不得改變卡片狀態；手動收合後編輯其他項次仍保持收合，新 422 即使錯誤 key 相同仍重新展開。建議修改頁已由 `SuggestionContentEditor` 回傳所有出錯項次索引，沿用既有展開機制，不改該頁 | `frontend/src/admin/templates/TemplateItemEditor.tsx`、`TemplatesPage.tsx`、`TemplatesPage.test.tsx`、`frontend/src/admin/projectItems/ProjectItemCreatePage.tsx`、`ProjectItemCreatePage.test.tsx`、`ProjectItemChangePage.tsx`、`ProjectItemChangePage.test.tsx`、本計畫 | TPL-R18、TPL-R22 | TPL-AC20、TPL-AC27；三頁測多項次 422 展開、首錯焦點及輸入期間狀態穩定；修改頁另測即時驗證，範本頁測相同 keys 的新 422 再展開 | #1129 |

驗證完整項次、文字／數值標準、欄位綁定及照片需求複製；來源四欄仍為 null，複製後內容獨立；SQL migrations 以 SQLite 與 PostgreSQL 執行並保留既有套用來源。前端留待 #1054 後另單處理。

### #1156 數值欄錯誤說明補驗

- 範本編輯器的本地與後端數值格式錯誤提供數字範例；其他欄位錯誤、負誤差與範圍順序原因維持原語意（TPL-R18、TPL-AC16）。
- 補驗 abc 不合法、1.0 合法，以及後端數值欄／非數值欄錯誤的對照；保留輸入內容與既有欄旁定位。


| #1156 項目 | 改動檔案 | 對應驗證 |
|---|---|---|
| 數值格式錯誤提示 | `frontend/src/admin/templates/itemFieldValidation.ts`、`templateEditorUtils.ts`、`TemplatesPage.tsx` | 同目錄 `itemFieldValidation.test.ts`、`templateEditorUtils.test.ts`、`TemplatesPage.test.tsx`、`itemFieldValidation.pages.test.tsx`：abc 提示數字範例、1.0 合法、後端數值欄 `field.invalid` 精準映射；非數值欄錯誤及負容差／反向區間保留原原因，輸入內容保留（TPL-AC16）。 |
| 判定方式／條件／範圍形式的選項按鈕 | `frontend/src/admin/templates/NumericStandardEditor.tsx`、`frontend/src/styles.css` 的 `.tpl-option-buttons` | 同目錄 `NumericStandardEditor.test.tsx` 驗兩卡三組互相獨立、原回呼與鎖定語意；沿用 `MeasurementFieldEditor.test.tsx` 回歸。375／1280 淺深色瀏覽器檢查 radio 本體實際命中區手機至少 48px／電腦至少 44px、✓＋2px 主色框＋700、兩卡一致、鍵盤及 disabled 行為（UDS-R34、UDS-R39）。 |

表中未重列目錄的檔案均位於 `frontend/src/admin/templates/`。原第二卡色差未在本次基準重現；本單依 UDS-R34 統一選項按鈕外觀，不將未重現原因當成已排除。此表列驗證方法，實測結果以工作單回報為準。

## P3 範本讀取與頁籤（#1082）

依 TPL-R09／R34、ADM-R50 與 UDS-R19，保留後端既有授權，前端分開範本讀取路由與全站入口；共用子頁籤連到查核項目範本、審核／本人建議，R5 前不顯示報告樣板。移除舊跨專案存為範本 UI 與路由，取代 T6 對該流程的舊描述，不處理 TPL-R09 尚待裁定的專案內直接存檔後端。角色矩陣驗證查閱、查核、工程師、經理、Admin、範本管理者與新人，重跑 A1 落點、建議權限與 `make check`；1440／360 淺深色各留工程師與查閱視角截圖。僅封存專案成員讀取仍待決，維持可讀。

改動責任範圍：`frontend/src/routes.ts`、`auth/landing.ts`、`layout/AppHeader.tsx`、`admin/AdminPage.tsx` 與各自測試；`admin/templates/TemplateTabs.*`、`TemplatesPage.*`、`suggestions/api.*`、`suggestions/routing.test.tsx`；移除 `SaveTemplateFromProjectPage.*`；`frontend/src/styles.css` 僅唯讀標記中性色；`backend/tests/api/test_template_read_rules.py`；本工作單涉及的 ADM／TPL／UDS 規格、計畫與意圖用詞。沒有 migration、manifest 或 lockfile 變更。

## 數值條件 `<`、`>`（#1226）

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T24 | 數值標準新增嚴格比較 `<`、`>`：後端 `Literal` 與三張標準表 CHECK（migration 可升降版，降級遇嚴格條件資料時拒絕）、報告標準文字；前端共用條件型別、格式器、表格文法與白話預覽、範本編輯器條件選項；表格輸入的錯誤訊息改列全部可用寫法；同步手冊與 Q&A | `backend/alembic/versions/c1226a1b2c3d_strict_numeric_conditions.py`、`backend/app/template_structure.py`、`backend/app/models/template_system.py`、`backend/app/models/inspection_planning.py`、`backend/app/services/report_docx_values.py`、`frontend/src/ui/inspectionStandard.ts`、`frontend/src/admin/templates/batchRows.ts`、`NumericStandardEditor.tsx`、`api.ts`、`suggestions/content.ts`、`frontend/src/field/api.ts`、相關測試、`frontend/src/support/content/` | T22 | TPL-AC46 | #1226 |

系統仍不依標準值自動判定（KD-37、CMV-R01）；本任務只讓 `<`、`>` 能被記錄、顯示並印進報告。


### PR #1254 第 1 輪修正

協調者判斷，可推翻，非負責人裁定：共用項次編輯器以必填 replacePoints 寫回整批項次，範本庫、專案修改及範本建議修改／審核均接入；不得只更新照片草稿卻遺失項次。兩個漏接入口由頁面測試驗證新增項次與實際儲存 payload，並同步範本庫手冊。

驗收先留各意見 RED，再以相關元件／頁面測試及真後端 Chrome 375／1280 驗證；完整 gate 交 CI，不新增 migration 或稽核事件。


## v0.8.0 檢查表與查驗單接點（#1302）

接收 `inspection-planning` 移來的條文（TPL-R37～R47、TPL-AC47～AC61）與新增的系統代碼、預設類型與預設系統（TPL-R48～R49、TPL-AC62～AC63）。實作任務由 [`inspection-sheet` 計畫](../inspection-sheet/plan.md)統一排程，本計畫不另開任務：

| 規則 | 由哪個 SHT 任務實作 |
|---|---|
| TPL-R37～R39、R49（修改檢查表、套用到未完成單、識別保留、預設類型與實測欄新屬性） | T12（後端）、T22（編輯器） |
| TPL-R40～R45（刪除、改名、停用與同名檢查） | T12、T21 |
| TPL-R46、R47（直接建立、表格與卡片輸入、貼上） | T12、T22 |
| TPL-R48（範本庫系統代碼） | T5（欄位與索引）、T16（維護 API 與畫面） |

- 範圍變更（#1302，v0.8.0）：新增本節，TPL 既有任務與 Proof 不變 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)