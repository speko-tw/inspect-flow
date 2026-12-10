# 管理後台（admin-dashboard）：實作計畫

**規格**：[spec.md](spec.md)

計畫記錄「為什麼這樣拆」。實作中發現更好的拆法就直接更新本檔（屬於「計畫調整」）；進度看 issue，不在這裡打勾。

目前 UI 路由、導覽及落點依規格 ADM-R50；現場任務落點的專案管理能力依 authentication AUT-R08／AUT-R54 的 `can_manage_project_planning_or_members` 摘要判斷。本計畫較早任務中的 `/admin/...` 字樣只保留為當時背景，不代表現行 UI 路徑。API 路徑不隨 UI 路由調整。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T0 | 修改既有 users、companies、projects 清單契約，加入 `q` 與 cursor paging，將陣列回應改為 `{items,next_cursor}`；更新後端、前端呼叫端、測試與受影響規格。`member_count` 依 DOM-R77；本分支不變更 `/admin/projects/unmanaged` 或 `users.py`，該清單計數由 #414 先行處理 | `docs/specs/authentication/spec.md`、`docs/specs/domain-model/spec.md`（介面表）、`docs/specs/admin-dashboard/spec.md`、`backend/app/api/pagination.py`、`backend/app/api/v1/users.py`、`companies.py`、`projects.py`、相關 API tests、`frontend/src/admin/api.ts`、`UsersPage.tsx`、`CompaniesPage.tsx`、`projects/api.ts`、`ProjectsPage.tsx`、`ProjectDetailPage.tsx` 與相關測試 | [#407 維護者留言](https://github.com/speko-tw/inspect-flow/issues/407#issuecomment-5979672050) 確認同 PR 同步規格與前後端；本任務不實作 #286 的 `member_count`；該口徑已於 DOM-R77 凍結 | ADM-AC10、13 的前置 | #407 |
| T1 | Dashboard summary、projects、engineers API；落實狀態計數、權限範圍、游標分頁、錯誤及工程師三種歸屬數 | `backend/app/api/v1/`、`backend/app/services/`、`backend/tests/api/`、`backend/tests/services/` | #361（Plan／Task API）；`inspection-planning`、`state-machines` | ADM-AC01～05、13 | #408 |
| T2 | Dashboard 總覽 UI；依授權呈現單一專案或全部專案範圍，完成率與零資料狀態沿用 T1 契約；全部專案範圍需 `all_project_progress.read` 或系統管理者，只呈現進度與任務明細，不含照片與查核結果 | `frontend/src/admin/dashboard/`（新增）、`frontend/src/admin/AdminPage.tsx`（僅新增入口）、`frontend/tests/` | T1；#361；與 #104 Field UI 分開路由及檔案；先以 mock 接版型，再替換為 API | ADM-AC01～05、12 | #409 |
| T3 | 工程師工作量視圖，分別顯示 assignee、started_by、completed_by 統計，不混用人員歸屬 | `backend/app/services/`、`backend/tests/services/`、`frontend/src/admin/dashboard/`、`frontend/tests/` | T1；`inspection-planning` 的指派及實際操作者欄位 | ADM-AC03、12 | #410 |
| T4 | 模組權限管理與影響確認：人員頁的模組權限勾選、收回與刪除前的確認（ADM-R10；含收回前的影響查詢 `revoke-impact`）、委派指派與收回、被委派者的受限畫面、被委派者用的最小欄位人員查詢、權限組合維護與套用（逐項驗權）、建立者角色設定、角色頁的可指派角色核准（`is_assignable`）與外部可用標記（`is_external_allowed`）；選項從權限登記表取得 | `frontend/src/admin/module-permissions/`（新增）、`frontend/src/admin/AdminPage.tsx`（僅新增入口）、`backend/app/api/v1/`、`backend/app/services/`、`backend/tests/`、`frontend/tests/` | `domain-model` 任務 L（模組權限資料、Service 介面、登記表）與 `authentication` 任務 P（存取層級與檢查）合併；Admin 權限依 AUT-R48、AUT-R49 | ADM-AC08、13、28、29 | #581、#582 |
| T5a | 將負責人已裁定的 ALG-Q2 選項 C 獨立同步到 `audit-log` 的需求、介面與驗收；只修改 audit-log 規格與其 plan，不與實作同 PR | `docs/specs/audit-log/spec.md`、`docs/specs/audit-log/plan.md` | 已裁定：[#107 負責人留言](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977843511)；先依規格變更流程開獨立 issue／PR，同步 `audit-log` 規格 | ADM-AC06、07 的前置 | 待開 task |
| T5b | Admin 唯讀稽核查詢 API 與頁面；按專案、操作者、時間、事件類型篩選並 cursor 分頁；不存在的合法 `project_id` 篩選回 200 空頁 | `backend/app/api/v1/`、`backend/app/services/`、`backend/tests/api/`、`backend/tests/services/`、`frontend/src/admin/audit-log/`（新增）、`frontend/src/admin/AdminPage.tsx`（僅新增入口）、`frontend/src/admin/AdminPage.test.tsx`、`frontend/src/testing/preloadRoutes.ts`、`frontend/tests/` | ALG-Q2 已裁定 C；T5a 合併同步 `audit-log` 契約後實作；`authentication` Admin 存取檢查 | ADM-AC06、07、13 | #412 |
| T6a | 已由 #286 完成：依 DOM-R77 定義專案清單與首頁摘要共用的有效啟用成員計數 | `docs/specs/domain-model/spec.md` | 已裁定並合併後由 413 實作；未管理專案清單計數由 414 負責 | ADM-AC09 | #286 |
| T6b | 專案列表 API cursor 分頁、搜尋與 DOM-R77 成員數，並同步專案首頁摘要與成員有效狀態呈現 | `backend/app/api/v1/projects.py`、共用計數服務、相關測試、`frontend/src/admin/projects/` 及測試 | T0 與 DOM-R77 契約已合併；#275／#277 既有專案列表；#414 先合併後未管理清單沿用共用計數 | ADM-AC09、10、13 | #413 |
| T7 | 進階管理：既有 user/company list 增加搜尋及 cursor 分頁，加入全批原子狀態操作（啟用須每帳號各帶 `restore`）、專案成員批次角色操作（`project_member.manage` 與 `project.use`，Admin 放行）、既有使用者臨時密碼重設；三個批次端點上限 200 筆並以白話回 422，批次停用與重設密碼排除操作者自己，角色批次排除停用成員；既有帳號重設結果依 ADM-R15 加入離頁確認與一次性密碼清除；不重做 0.2.x 基本 CRUD | `backend/app/api/v1/users.py`、`companies.py`、必要 services／測試；`frontend/src/admin/UsersPage.tsx`、`CompaniesPage.tsx`、`frontend/src/admin/AdminPage.tsx`、`AdminPage.test.tsx`、`TemporaryPassword.tsx` 及測試、`frontend/src/admin/projects/ProjectDetailPage.tsx` 及測試 | T0 的 user/company/project 既有列表 cursor 契約變更合併；#263、#265、#274、#275、#277 已完成；AUT-R36／R37；#499 離頁確認；與 T4 共用人員頁時錯開（T4 依賴 `domain-model` 任務 L） | ADM-AC10、11、13、14 | #414、#499 |
| T8 | 0.7.x 完成驗證上線後，將 Dashboard 的完成數與完成率這兩個既有指標改採伺服器驗證完成，維持欄位與指標名稱並補測試 | `backend/app/services/`、相關 API／service tests、Dashboard UI／tests | `completion-validation` 完成驗證契約與 [計畫 T3](../completion-validation/plan.md#任務) 實作；依 [KD-66](../../intents/03-decisions-and-stack.md#kd-66)；0.5.x seed 的完成 Task 由 ADM-AC12 對應 task 準備 | ADM-AC02 | 0.7.x 前置規格完成後開 task |
| T9 | 新帳號建立後導到帳號詳情並顯示臨時密碼及離頁確認、留在頁面狀態保留；管理者指派／收回與停用的列內確認；專案表單未儲存轉場提示 | `frontend/src/admin/AdminPage.tsx`、`AdminPage.test.tsx`、`UsersPage.tsx`、`frontend/src/admin/people/PeoplePage.tsx` 及測試、`TemporaryPassword.tsx` 及測試、`projects/ProjectsPage.tsx`、`frontend/src/styles.css` | 負責人直接指示（#430，2026-10-04 核可範圍）；使用者建立沿用 AUT-R46；#499 離開前確認適用建立後的帳號詳情及其他臨時密碼結果；變更既有列表能力不得回退 | ADM-AC14 | #430、#499 |
| T10 | 建立專案首頁、流程摘要顯示、依有效權限過濾區段及現場專屬路由；專案建立成功後導向新首頁並保留重複代號警告。`AdminPage` 移除專用 `MemberProjectItems` 元件，管理者與非管理者共用 `ProjectSectionPage` 區段殼；非管理者 planning 路由移入同一殼層，調整區段頁標題階層及唯一回清單連結；#470 讓首頁與第一個區段共用同一份短效摘要，離開專案／切換使用者時不沿用；補前端契約測試、瀏覽器走查及真後端驗證 | `docs/specs/admin-dashboard/spec.md`、`docs/specs/admin-dashboard/plan.md`、`frontend/src/admin/projectHome/`（新增與測試）、`frontend/src/admin/AdminPage.tsx`、`frontend/src/admin/AdminPage.test.tsx`、`frontend/src/admin/projectHome/ProjectHomePage.test.tsx`、`frontend/src/admin/projects/ProjectsPage.tsx`、`frontend/src/admin/projects/ProjectsAdmin.test.tsx`、`frontend/src/admin/projects/ProjectDetailPage.tsx`、`frontend/src/admin/projectItems/ProjectItemChangePage.tsx`、`frontend/src/admin/planning/PlanningPage.tsx`、`frontend/src/styles.css` | #454 workflow summary API；#470；原型由負責人操作核可；Field/內業分類及各區段可見性依摘要 `viewer_permission_codes` 與各區段讀取權限 | ADM-AC15～19 | #447、#470 |
| T11 | 專案成員區段：加入成員必選至少一個角色並附白話說明、成員卡片清單、修改角色獨立畫面、移出確認；後端專案成員 API 零角色回 422 專用錯誤碼；補 API 測試、前端 UI 測試與前後端契約 fixture、真後端瀏覽器走查 | `docs/specs/admin-dashboard/spec.md`、`docs/specs/admin-dashboard/plan.md`、`docs/specs/domain-model/spec.md`、`backend/app/api/errors.py`、`backend/app/api/v1/projects.py`、`backend/tests/api/test_projects.py`、`frontend/src/admin/projects/ProjectDetailPage.tsx`、`frontend/src/admin/projects/MemberRoleFields.tsx`、`frontend/src/admin/projects/roleDescriptions.ts`、`frontend/src/admin/projects/ProjectMembers.css`、`frontend/src/admin/projects/fixtures/`、`frontend/src/admin/projects/ProjectsAdmin.test.tsx` | T10（專案區段殼）；原型由負責人操作核可（#445） | ADM-AC20～22 | #449 |
| T12 | 非 Admin 內業的成員頁：後端新增專案範圍候選使用者與可指派角色端點（權限同 `project_member.manage`、不限公司、不 N+1）；前端成員頁改用候選端點並讓各 API 各自處理錯誤；沒有管理權限者不顯示成員操作；補 API 測試、前端測試、契約 fixture 與真後端內業走查 | `docs/specs/admin-dashboard/spec.md`、`docs/specs/admin-dashboard/plan.md`、`docs/specs/domain-model/spec.md`、`backend/app/api/v1/projects.py`、`backend/tests/api/test_projects.py`、`backend/tests/contract/test_route_access.py`、`frontend/src/admin/projects/ProjectDetailPage.tsx`、`frontend/src/admin/projects/api.ts`、`frontend/src/admin/projects/ProjectMembers.css`、`frontend/src/admin/projects/fixtures/`、`frontend/src/admin/projects/ProjectsAdmin.test.tsx` | T11（成員區段）；不新增 migration | ADM-AC26 | #481 |
| T13 | v0.3.0 角色走查後的操作回饋與文案整理：統一入口名稱、非管理者外殼與計畫任務頁的成功提示、項目修改確認依任務狀態分兩種說法並拿掉英文術語、建立任務的項目清單不顯示項次、成員頁無候選時隱藏表單、存為範本後更新範本樹項目數、變更密碼頁顯示密碼規則；補前端測試與真後端無頭瀏覽器走查 | `docs/specs/admin-dashboard/spec.md`、`docs/specs/admin-dashboard/plan.md`、`frontend/src/admin/AdminPage.tsx`、`frontend/src/admin/planning/PlanningPage.tsx`、`frontend/src/admin/projectItems/ProjectItemChangePage.tsx`、`frontend/src/admin/projects/ProjectDetailPage.tsx`、`frontend/src/field/FieldPage.tsx`、`frontend/src/admin/projects/ProjectTemplatesPage.tsx`、`frontend/src/auth/ChangePasswordPage.tsx` 及各自的前端測試 | T10、T11、T12 已合併；專案項目修改頁的數值標準編輯屬 #596（待 #595 保留點位與欄位 id 後再做），不在此 | ADM-AC27 | #487 |
| T14 | 角色摘要與完整權限清單：依 #496 顯示摘要、可展開清單、項目計數與未知碼回退；補混合已知／未知碼、雙未知碼及組件行為測試，並同步規格 | `docs/specs/admin-dashboard/spec.md`、`docs/specs/admin-dashboard/plan.md`、`frontend/src/admin/projects/roleDescriptions.ts`、`roleDescriptions.test.ts`、`RolePermissionSummary.tsx`、`RolePermissionSummary.css`、`RolePermissionSummary.test.tsx`、`RolesPage.tsx` | 負責人已同意 #496 提案；依權限 registry 次序產生摘要及清單 | ADM-AC21 | #496 |
| T15 | 開設專案與建立者：專案清單「新增專案」入口依 `can_create_project` 顯示、「我的專案」入口與落點依 `has_project_access`（唯讀成員有入口；有內業權限但沒有 `has_project_access` 者，即 AUT-AC70 的 U10，停在空清單與說明、不被導回，ADM-R23、R24）、可開設專案但尚未加入專案者的落點與空清單、建立後導向首頁、Admin 開專案時選填建立者角色人選（ADM-R32，設定畫面屬 T4）；專案新增與修改表單改用 ADM-R54 的獨立路由；成員區段的未開通模組提示、可指派角色與外部協作人員限制、已停用標示、候選的所屬公司與外部標籤（ADM-R26、R31、R34）；停用前提醒與重新啟用預覽（ADM-R33）；外部協作人員標記、改標記與到期日、無專案的外部人員與無人管理的專案清單（ADM-R35、R36）；看全部專案進度的任務明細頁（四項白名單欄位；停用提醒、恢復預覽與外部帳號到期/清單已由 #578 落地） | `frontend/src/admin/projects/`、`frontend/src/admin/dashboard/`、`backend/app/api/v1/projects.py`、`backend/app/api/v1/`（任務明細與候選欄位）、相關測試                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | T4；`authentication` 任務 P 的 `can_create_project`；`domain-model` 任務 N（開設專案同一交易、`project.update`）、任務 O（停用與啟用稽核）；`authentication` 任務 P                     | ADM-AC05、23、24（含 U10）、30～35、54                         | #583、#584、#635                                            |
| T16 | 將 Admin 的大型範本庫、專案範本及專案項目修改頁改為路由層 lazy chunk，並將專案範本頁及其專用 API／測試移至 `admin/projects/`；量測修改前後的 Admin chunk | `frontend/src/admin/AdminPage.tsx`、`frontend/src/admin/projects/ProjectTemplatesPage.tsx`、`frontend/src/admin/projects/projectTemplatesApi.ts`、相關測試與 `frontend/src/testing/preloadRoutes.ts`、`frontend/src/field/api.ts` | #469；維持 `/admin/*` 與 `/field/*` 單一 app 的路由拆分；不改 UI 路徑、權限或 API 契約 | SKL-AC03、FUI-AC10；另以 build chunk 尺寸及 Admin 路由測試驗收 | #469 |
| T17 | 同步 v0.3.1 已實作的 UI 共通規則（危險操作顏色、確認框、狀態標籤顏色、啟用使用者確認）到規格與計畫，並把 skeleton 規格的版本範例改為 `<VERSION>`；對應程式已於 #510、#511、#530 完成，本任務只更新文件，不改程式 | `docs/specs/admin-dashboard/`、`docs/specs/field-ui/`、`docs/specs/template-system/plan.md`、`docs/specs/skeleton/spec.md` | 無 | ADM-AC14、ADM-AC36～38；`field-ui` FUI-AC14 | [#533](https://github.com/speko-tw/inspect-flow/issues/533) |
| T18 | 本公司角色的畫面：新增專案表單最上面的角色欄（預設承攬施工方、註明與提示、明確送出值）、專案首頁顯示角色（資料取自 workflow summary）、專案設定的改角色確認框與原因欄（依 ADM-R37、ADM-R38）；補元件測試與真後端走查 | `frontend/src/admin/projects/`、`frontend/src/admin/ProjectsAdmin` 相關測試（依當時程式碼盤點） | `domain-model` 任務 L（`project.update` 登記）與任務 R；`inspection-planning` T11；T17（確認框規則，#533） | ADM-AC39～41 | [#559](https://github.com/speko-tw/inspect-flow/issues/559) |
| T19 | 專案查核項目連結依編輯權限顯示修改或檢視；範本套用頁支援範本管理員跨專案檢視，並依專案成員權限決定能否套用；補齊套用狀態、無障礙關聯與舊 UI 路徑 404（不轉址） | `docs/specs/admin-dashboard/plan.md`、`docs/specs/admin-dashboard/spec.md`、`docs/specs/template-system/spec.md`、`docs/specs/field-ui/spec.md`、`frontend/src/admin/AdminPage.tsx`、`frontend/src/admin/AdminPage.test.tsx`、`frontend/src/admin/projectItems/ProjectItemLinks.tsx`、`.test.tsx`、`.css`、`frontend/src/admin/projects/ProjectTemplatesPage.tsx`、`.test.tsx`、`frontend/src/admin/templates/TemplateLibraryNav.tsx`、`.test.tsx`、`frontend/src/auth/landing.ts`、`.test.ts`、`frontend/src/App.test.tsx`、`frontend/src/admin/projectHome/ProjectSectionPage.tsx`、`frontend/src/admin/projectHome/ProjectSectionShell.tsx`、`frontend/src/admin/projectHome/ProjectSectionShell.test.tsx`、`frontend/src/admin/projectHome/ProjectHomePage.test.tsx`、`frontend/src/admin/projects/ProjectTemplatesPage.css` | T16（新路徑與 lazy chunk）；套用權限依 TPL-R09 與後端 `project_inspection_item.edit` | ADM-AC17、27；TPL-AC21、23；FUI-AC13 | #450 |
| T20 | 將 #451 分區正式區段、規劃／任務表單錯誤、離頁確認與派出阻擋互動同步至規格及 AC；維持既有 API 契約 | `docs/specs/admin-dashboard/spec.md`、`docs/specs/admin-dashboard/plan.md`、`frontend/src/admin/planning/PlanningPage.tsx`、`PlanningPage.test.tsx`、`ProjectZonesPage.tsx`、`ProjectZonesPage.test.tsx`、`useUnsavedNavigationGuard.ts`、`useUnsavedNavigationGuard.test.tsx`、`UnsavedLeaveBox.tsx`、`frontend/src/admin/planning/fixtures/name-too-long-422.json`、`frontend/src/admin/planning/fixtures/task-assignee-validation-422.json`、`frontend/src/admin/planning/fixtures/task-cancel-validation-422.json`、`frontend/src/admin/planning/fixtures/task-create-validation-422.json`、`frontend/src/admin/planning/fixtures/task-location-validation-422.json`、`frontend/src/admin/projectHome/ProjectSectionPage.tsx`、`ProjectSectionShell.tsx`、`ProjectSectionShell.test.tsx`、`ProjectHomePage.test.tsx`、`frontend/src/styles.css`、`frontend/src/ui/fieldErrors.ts`、`frontend/src/ui/fieldErrors.test.ts`、`frontend/src/admin/templates/TemplatesPage.tsx`、`backend/tests/api/test_planning_field_error_contract.py`、`backend/tests/contract/test_error_envelope.py` | T10 專案區段殼；#601 共用欄位錯誤處理已合併；既有 inspection-planning T1～T4 API；維持既有 API 契約，不新增或放寬後端端點 | ADM-AC42 | #451 |
| T21 | 專案進度區段前端：區段導覽的「進度」（`inspection_task.read`）、七個篩選與數字、網址 `?status=`、卡片清單與載入更多、全頁唯讀詳情、返回保留篩選／已載入頁數／捲動位置；首頁關鍵數字可點、「追蹤進度」與待重查步驟改連進度區段；任務名稱在 [#497](https://github.com/speko-tw/inspect-flow/issues/497) 合併前用項目摘要；先以 mock 接版型，`inspection-planning` T13 合併後接真 client 並以真後端走查；補元件測試與契約 fixture | 依當時程式碼盤點，預計 `frontend/src/admin/progress/`（新增）、`frontend/src/admin/projectHome/`、`frontend/src/admin/AdminPage.tsx`、`frontend/src/styles.css`、相關測試 | T10、T20；`inspection-planning` T13（IP-R18、IP-R19）；任務名稱依 #497 另行調整 | ADM-AC15、ADM-AC16、ADM-AC25、ADM-AC42～ADM-AC44 | [#452](https://github.com/speko-tw/inspect-flow/issues/452) |
| T22 | 管理者查詢他人有效權限的唯讀 API：集中使用 `calculate_effective_access`、保留模組權限來源與指定專案角色代碼，回傳四項固定診斷；Admin 全量、委派者依 ADM-R45 嚴格切片；委派者查 Admin 一律 403、查自己允許；補 SQLite 與 PostgreSQL API 測試 | `docs/specs/admin-dashboard/spec.md`、本檔、 `backend/app/api/v1/users.py`、相關 API 測試 | #582／#576 兩層權限 規則、ADM-R45 | ADM-AC46 | #702 |
| T23 | G7 易用性修正：個人選單、帳號清單／新增精靈／詳情、權限明確開通、白話有效權限與診斷、批次參與專案角色摘要、唯讀入口、任務標題與專案角色頁；補前後端行為測試及八身分真瀏覽器驗收 | `docs/intents/07-permission-model.md`、`docs/specs/admin-dashboard/spec.md`、本檔、`backend/app/api/v1/users.py`、`backend/tests/api/`、`frontend/src/admin/`、`frontend/src/layout/`、`frontend/src/styles/` 及相關測試 | #702 有效權限查詢；G6 導覽與帳號／權限模型（#582／#583／#584／#704）；G7 定案修正清單 | ADM-AC49 | #582、#583、#584、#704 |
| T24 | #734 帳號與權限區試用修正：批次與單筆回饋就近、白話停用後果、清單訊息生命週期、臨時密碼姓名與文案、雙層缺口診斷與分區補救、角色／公司確認、稽核快照白話呈現；共用規則由 UDS T11 承接 | `frontend/src/admin/UsersPage.tsx`、`AdminPage.tsx`、`people/`、`module-permissions/`、`roles/`、`CompaniesPage.tsx`、`audit-log/` 與相關測試；本規格 | #734 負責人裁定；既有權限與稽核 API；UDS T11 同單實作；專案／範本區由 #736 負責 | ADM-AC27；UDS-AC17 | #735 |

- 每個 task 一個 PR 即可單獨驗收；每個 AC 至少由一個 task 涵蓋。
- T5a 是已裁定選項 C 的 audit-log 契約同步，T5b 是依同步契約進行實作；兩者不得合併成同一 PR。決議已完成，T5b 只等待 T5a 合併。
- T0 已同步 user/company/project 清單契約、後端與前端；DOM-R77 已由 #286 裁定，T6b 依賴 T0 與該契約，T7 依賴 T0。
- T6b 依 DOM-R77 實作 API 回傳值；`/admin/projects/unmanaged` 的計數由 #414 先合併，本分支不修改 `users.py` 或該端點，後續分支再共用計數服務。
- T7 根據本規格的 0.2.x 現況表執行；實作前若現況改變，更新該表及對應 task。已交付基本管理不得重做。
- T10 首頁與區段導覽依賴 #454 的 workflow summary 欄位；未合併前只依其最新已核定回應契約建置 mock，合併後必須 merge 最新 `main` 再完成真後端走查。現場專屬帳號的權限分類依 `viewer_permission_codes`，不得從 `task_counts_visible` 或零計數推斷。

## 並行分組

依改動檔案分波；有相同 API router、`AdminPage.tsx`、Dashboard 前端區域或規格檔的工作須錯開。

- 第 1 波：T0、T1、T5a 可分別進行；T0 是先行 spec-change，T4、T15 等 `domain-model` 任務 L 與 `authentication` 任務 P，T5a 只負責把已裁定 C 同步到 audit-log。若 T1／T4 等需共用 `backend/app/main.py` 註冊，依 README 的共用檔案規則錯開。
- 第 2 波：T2、T3 依賴 T1；兩者共用 Dashboard 前端區域，應同一責任人串接或錯開。T5b 在 T5a 合併後開始。T6b 在 T0 與 DOM-R77 契約可用後開始；未管理專案列表計數等 #414 合併後再共用。
- 第 3 波：T7 等 T0 合併後開始；與 T4 若共用角色／使用者路由，錯開實作；其餘檔案不重疊時可並行。
- 0.7.x 後續版本：T8 等 `completion-validation` 契約與實作完成後執行，僅切換既有完成數與完成率的計算來源。
- T21 依賴 `inspection-planning` T13 的 API；先以 mock 開工時，合併前須接真 client 並重跑真後端走查（mock 與真 API 的欄位以契約 fixture 對齊）。
- #104 Field UI 僅在路由、共用 API client 或共用元件有重疊時錯開；其餘可平行。

## 風險

- ADM-R45 的委派者查詢不得沿用 Admin 完整回應：不回`project_roles`，模組碼與診斷都按被委派模組過濾；新增測試需斷言欄位缺席與其他模組資訊不洩漏。
- 有效權限診斷省略 `project_id` 時只提供專案外動作；專案內診斷必須綁定目標成員所在的指定專案。Admin 的參與專案摘要使用單次查詢，含無角色成員；委派者帳號詳情端點僅回標題所需欄位並拒絕 Admin 目標。

- 模組權限與委派模型依 [KD-69](../../intents/03-decisions-and-stack.md#kd-69)；T4、T15 必須等待 `domain-model` 任務 L／N／O 與 `authentication` 任務 P 把資料、Service 介面與存取層級合併。發現衝突先同步文件，不以本計畫推論覆蓋。
- PR-18 確認需在寫入前取得最新對象與後果；測試收回模組權限與收回委派的確認與取消，以及被委派者不能越過自己被委派的模組。權限組合只保留 API，沒有維護畫面；刪除權限組合依 API 契約驗證，不列入畫面確認流程。
- T0 依賴既有規格變更合併；#286 的 `member_count` 已由 DOM-R77 凍結，UI 必須使用 API 值。未管理專案清單計數由 #414 先合併，本分支不改 `users.py` 或該端點。
- Dashboard 彙總可能讀取大量 Task；先受授權範圍及 cursor 查詢限制，效能門檻依實際量測訂定。
- Project home 的內業／現場路由依賴摘要 API 回傳呼叫者的有效 `viewer_permission_codes`；契約缺欄時須先補 API，不得由前端自行猜測專案角色。
- 0.5.x Field 不提供完成 Task；若 seed 沒有 `COMPLETED` 資料，完成數、完成率與實際查核人數為 0，應在 demo fixture 中準備可重現案例。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| ADM-AC01、02 | API/service 測試建立各 Task 狀態及封存 Plan，驗證今日工作、完成數與分母公式；前端驗證零值顯示 |
| ADM-AC03 | service/API 與 UI 測試使用指派者 A、開始者 B、完成者 C 的任務，確認三種歸屬獨立；含代查任務 |
| ADM-AC04、05、13 | API 測試覆蓋專案可見／不可見、指定越權 ID、全公司權限撤銷、未登入、一般使用者、無效 cursor／limit 和錯誤 envelope |
| ADM-AC06、07 | API／UI 測試非 Admin 拒絕、四類篩選 AND 組合、同 timestamp 的 cursor 穩定性及唯讀資料庫行為 |
| ADM-AC08 | 前後端測試覆蓋模組權限授予／收回、委派指派／收回、被委派者受限畫面與直接呼叫 403、收回與刪除前的確認門檻、取消不送出 |
| ADM-AC28～35 | 前後端測試與真後端走查：權限組合套用與失敗處理、被委派者畫面、加入成員的未開通提示、開設專案與建立者（Admin 不自動成為成員、可選填建立者角色人選）、可指派角色與外部協作人員（候選的所屬公司與外部標籤）、外部協作人員標記與改標記、無專案的外部人員與無人管理的專案清單、停用提醒與重新啟用預覽；桌面與 360px 截圖附在 PR |
| ADM-AC09 | API 測試涵蓋多專案、零值、清單與首頁同值，以及角色指派前後不變；UI 使用 DOM-R77 API 值 |
| ADM-AC10、11 | user/company 搜尋、cursor、原子批次 rollback、臨時密碼一次性回傳、舊 session 失效、計數與稽核，以及專案成員批次角色操作的 API/UI 測試；既有帳號密碼結果頁另測離開確認、留頁保留狀態與確認離開後清除 |
| ADM-AC12 | demo seed／API fixture 建立已完成、進行中及取消 Task；走通派出、現場開始、Dashboard 查看，並驗證沒有完成資料時指標為 0 |
| ADM-AC15、16 | 前端摘要 mock 驗證五種 `primary_step`、全完成狀態、各數字、未指派草稿數與 `task_counts_visible=false`；#454 合併後再用真後端確認；首頁連結的目標（進度區段、`?status=reinspection`、無權限時退回「計畫與任務」）與數字可點條件見 ADM-AC43 |
| ADM-AC17 | Testing Library 驗證每個區段恰一個目前頁、缺少各區段權限時導覽隱藏、頁面單一 `<h1>` 與麵包屑（無獨立「返回專案清單」連結）、桌機頂部分頁籤（無左側選單）、手機選單展開及 Escape 關閉；真實 Vite 與無頭瀏覽器分別走查 1280px、360px，截圖附在 PR |
| ADM-AC18 | 前端測試以 `viewer_permission_codes` 只含 `inspection_task.inspect`／`inspection_task.read` 的帳號驗證導向 `/tasks`，並以任一內業權限驗證留在專案；真後端登入測試帳號走查權限結果 |
| ADM-AC19 | 專案清單測試建立成功導向新首頁、重複代號仍已儲存警告顯示且可關閉、每列「開啟專案」及「成員」各自連至正確區段 |
| ADM-AC20 | `backend/tests/api/test_projects.py`：零角色加入／取代回 422 且資料不變、帶角色成功、無權限先 403；同檔契約測試讀取 `frontend/src/admin/projects/fixtures/member-roles-contract.json`，驗證真 API 的欄位集合與錯誤碼和前端 mock 一致（RG-M22） |
| ADM-AC21 | `ProjectsAdmin.test.tsx`、`roleDescriptions.test.ts`、`RolePermissionSummary.test.tsx`：未選角色擋下＋欄旁錯誤＋聚焦、伺服器 422 對應、後端 registry 完整覆蓋、依 registry 順序摘要與清單、合併後項目計數一致、混合已知／未知碼及雙未知碼回退、兩個角色各自展開、零權限無按鈕、固定可及名稱；SQLite 真後端、Vite 與無頭瀏覽器走查 360px／1280px，記錄 HTTP 狀態與截圖 |
| ADM-AC22 | `ProjectsAdmin.test.tsx`：修改角色、未儲存確認、移出確認與 Esc、卡片清單與舊成員提示；SQLite 真後端、Vite 與無頭瀏覽器走查 360px／1280px，記錄 HTTP 狀態與截圖 |
| ADM-AC26 | `backend/tests/api/test_projects.py`：不限公司、已加入與停用者排除、外部協作人員顯示所屬公司與標籤、Admin 看全部、欄位與契約 fixture 一致、cursor、權限（401／403／他專案 403／404）、全域 `/users`、`/roles` 仍 403、非 Admin 違反可指派角色、外部協作人員只能被指派外部可用的角色、不能改自己時回 422 與專用錯誤碼，Admin 不受白名單限制（對外部協作人員仍受外部可用限制）、查詢數不隨資料增加；`test_route_access.py` 登記兩條新路由；`ProjectsAdmin.test.tsx`：內業以點擊加入（必選角色）、修改角色、移出，全程不呼叫全域 `/users`、`/roles`，伺服器 422（不可指派角色、外部可用限制、不能改自己）對應到角色欄或使用者欄；候選或角色失敗時成員列表仍顯示並可重新載入，無權限者看不到操作；SQLite 真後端、Vite 與無頭瀏覽器以內業帳號走查 1280px／360px，記錄 HTTP 狀態與截圖 |
| ADM-AC27 | 各畫面的前端測試：入口名稱、非管理者外殼與計畫任務頁的成功提示（`role="status"`、舊提示清除）、項目修改確認的兩種說法（草稿只有確認儲存、已派出才有選項與說明）、成員頁無候選時隱藏表單、存為範本後項目數更新、變更密碼頁規則；SQLite 真後端、Vite 與無頭瀏覽器從登入開始只靠點擊走查內業、現場、混合三種帳號並保存桌面與 360px 截圖 |
| ADM-AC14 | 前端測試分別驗證建立後的帳號詳情及既有帳號重設結果畫面的離頁提示、留在頁面時保留帳號／密碼／錯誤重試狀態、確認離開後清除密碼並執行導覽；驗證三種高風險操作取消不送出與確認送出、專案未儲存時保留或捨棄；以 SQLite 真後端、Vite 與無頭瀏覽器走通兩種密碼流程並記錄 HTTP 狀態與桌面／360px 截圖 |
| ADM-AC36～38 | 前端元件與頁面測試：確認框的顏色變體、按鈕順序、初始焦點與 Esc（`ConfirmBox.test.tsx`、`UsersCompaniesGuards.test.tsx`）、狀態標籤對照（`Badge.test.tsx`）；程式於 v0.3.1 已有這些測試，本規格只補對照，截圖需要時附在 PR |
| ADM-AC39～41 | 前端元件測試：新增專案表單的欄位位置、預設值、提示與明確送出的請求本體；專案首頁顯示角色與資料來源；改角色確認框的按鈕、取消不送出、缺原因擋下、無權限者唯讀；SQLite 真後端、Vite 與無頭瀏覽器走查 1280px 與 360px，截圖附在 PR |
| ADM-AC43、44 | 前端元件測試：七個篩選與數字取自摘要、「全部」為合計、網址 `status` 的保留與不認得值、首頁連結（含「待開始」「進行中」並列）與不可點條件、卡片欄位與標記、載入更多、失敗重新載入、詳情欄位、返回保留篩選／頁數／捲動、找不到與無權限；契約 fixture 與 `inspection-planning` T13 一致；SQLite 真後端、Vite 與無頭瀏覽器走查 1280px 與 360px，截圖附在 PR |

| ADM-AC46 | API 測試覆蓋 Admin 完整回應、Admin 隱含權限、外部協作者、組合來源、撤權後即時一致、停用目標、403／404、委派模組切片與無角色欄位洩漏；SQLite 定向驗證，專用 PostgreSQL 驗證同一路由契約 |
| ADM-AC47 | SQLite 與 PostgreSQL API 測試：委派者查專案內與專案外 Admin 均回與無權限相同的 403 body，且不含目標欄位；委派者查自己回 200；Admin 查 Admin 維持成功 |
| ADM-AC49 | `UsersPage`、`PeoplePage`、`ModulePermissionsPage`、`RolesPage`、`AppHeader`、Dashboard 與專案首頁的前端測試：開通前不寫入、成功文案、精確搜尋、個人選單 aria／鍵盤、清單提醒與卡片、精靈焦點／stepper／欄位、停用確認、角色卡片、有效權限診斷、參與專案角色與空狀態、唯讀入口和任務標題；API 測試驗證 Admin 專用批次端點、無角色結果、委派者最小詳情及 Admin 目標 403、可省略專案 ID 的診斷及專案內查詢必要範圍；依 G7 work order 完成八身分 1280px／360px 淺／深真瀏覽器走查與點擊數比較 |
純文件規格 PR 不跑 `make setup`／`make check`。產品實作 task 依範圍執行必要檢查及資料庫驗收；PostgreSQL 未設定時記為 SKIPPED，不能當成 PASS。

## #735 第二輪追加

承接 T24：以共用四項停用後果與管理者警告防止詳情遺漏；密碼結果帶姓名、五碼視覺分組及持續的一次性顯示；診斷直接補救與自動重查；提醒自動載入與重試；到期者不進批次啟用請求；角色總人數另標停用人數；操作紀錄以變更欄位對照表摘要，原 JSON 留技術細節。每項加入同容器與副作用測試，並重跑四種視窗／主題與完整 make check、demo E2E。


### PR #740 第一輪審查修正（#735）

同步 PR #740 審查：密碼原生選取、有效否定斷言、組合重查、收回焦點、到期參數一次消費與舊診斷退路；使用指南同步新畫面。

## #635 第 5 批：角色與公司獨立頁面

依據：負責人裁定（#534，2026-10-26）。對應 ADM-R55／ADM-AC55；不占用 #755 的 ADM-R54／AC54。

- `RolesPage` 拆成清單、唯讀詳情、新增與修改路由；保留影響確認、建立者角色及旗標規則。
- `CompaniesPage` 拆成清單、詳情、新增；只有名稱可改，詳情原地改名，啟用／停用（含批次）確認。
- 路由守門、壞網址零 API、一般導頁與離開表單 replace、一次性訊息、BackLink、錯誤定位／重試與草稿清理；搜尋 q 以本頁最小方式保存，不改共用 cursor hook。
- 前端測試覆蓋直接網址、返回、權限、錯誤及歷史；Chrome 真後端流程、八頁各兩種視窗／主題截圖與按鈕量測；完整 make check 與 demo E2E。

### 第 2 輪審查修正

補齊角色錯誤文字、預設角色提示、分組展開權限與 InfoRow；公司改名鎖定、焦點回復及最新狀態確認；更新 API 訊息、管理路由與既有回歸測試、使用說明文字。驗收補大小寫網址、輔助 API 失敗分類、按鈕樣式與瀏覽歷史，重跑完整 make check、demo E2E 與 Chrome 截圖量測。

完整 gate 追加修正：成功訊息 state 清理以 location.key 去重，避免重繪重複 replace 蓋掉立即返回；角色與公司都補完成後立即返回的測試，既有角色建立案例以 --repeats 30 留下修正前失敗、修正後通過證據。

## #635 第 6 批：新增帳號獨立頁

- 範圍：`frontend/src/routes.ts`、`routes.test.ts`、`admin/AdminPage.tsx` 與帳號測試區段、`admin/people/`、`admin/UsersPage.tsx`、`admin/TemporaryPassword.tsx`、`admin/api.ts` 的帳號錯誤文案、`admin/module-permissions/`、`demo/e2e/permissions-acceptance.mjs`；同步本規格與 authentication 的帳號建立說明，不改 API、資料模型或全域樣式。
- `SaveErrorFocus.test.tsx`、`UsersCompaniesGuards.test.tsx` 只調整帳號部分（負責人本次執行時明示授權）；公司／角色部分保留 #756 責任區。
- ADM-AC56：路由、搜尋返回、無權直接開頁、重新整理、單一 h1、成功 replace 與一次性密碼、上一頁不回精靈，分別以 routes、PeoplePage、AdminPage 測試與真 Chrome E2E 驗證。舊列內修改測試遷移至正式詳情；舊新增表單與組合定義編輯專屬測試刪除，保留首次設定 UserForm 與組合套用測試。
- 完整驗收：指定專用 PostgreSQL 的 `make check`、demo E2E；1280 淺色／360 深色逐頁截圖與按鈕、實心紅、水平溢位量測，產物存工作單指定的 repo 外目錄。

- 完整 gate 跟進：負責人另行授權 `App.navigation.test.tsx` 只補帳號詳情 API mock；`auth/RequireAuth.test.tsx` 的帳號落點改等待真正的帳號 h1，仍保留登入返回路徑斷言。

### PR #757 第二輪審查修正（#635）

- ADM-R15、ADM-AC14、ADM-R47 直接同步建立後的帳號詳情結果；重設密碼仍用獨立結果頁。ADM-R56／AC56 明確區分一般導頁與取消／成功 replace，以及載入 403 與寫入錯誤的就近回饋。
- 精靈補職務必選、DOM-R28 帳號與電子郵件檢查、API 衝突與欄位錯誤回第一步並聚焦摘要、選項專屬重試、單列確認操作、完整確認資訊、主管略過專案與一次性密碼說明。局部樣式只改 `ModulePermissionsPage.css`。
- 帳號詳情補載入／失敗、404 與重設結果的單一 h1，並以 hold 壓住 PUT 驗證詳情操作互鎖。測試覆蓋大小寫／尾斜線保留字、一般導頁的返回歷史、403 保留密碼與成功重試、未授權零選項請求。移除不可達的 standalone 權限管理畫面及其角色治理專屬測試，既有診斷與委派案例移到詳情驗證。
- 真 Chrome 重拍原 16 張及新增 10 張；每張以 1280 淺色／360 深色驗證。量測排除收合 details 中的控制項，並核對按鈕順序、間距、必填星號與空值標籤。


## #778 查核逾期

依據：[負責人裁定（#778，2026-10-29）](https://github.com/speko-tw/inspect-flow/issues/778)；意圖 KD-74，於本任務同一 PR 同步規格與實作。

| 工作 | 範圍與依賴 | 驗收 |
|---|---|---|
| 日期資料 | InspectionPlan 新增可空 DATE；migration 接最新 main head，升降版不重建父表或影響 Task／Snapshot；合併前 main 新增 migration 時調整 down_revision | DOM-AC82 |
| 設定與稽核 | 計畫 create／patch／read；沿用建立與管理權限、封存守門、同交易單一稽核入口；日期清空與 no-op | IP-AC30、ALG-AC32 |
| 主管總覽 | 查核模組提供受限投影與固定數量批次查詢，主管只讀；日期採 Asia/Taipei，未派出阻止完成；分頁與完整範圍計數 | ADM-AC57～ADM-AC59 |
| 前端 | 沿用既有計畫表單加選填日期與離頁保護；總覽獨立區塊，展開明細與分頁／重試；日期前後值白話稽核 | IP-AC31、ADM-AC59、ALG-AC32 |

以 API／service／migration／前端測試驗收，補真瀏覽器 1280px／360px 淺深色視覺檢查，執行完整 make check。未設定 PostgreSQL 時列 SKIPPED，不冒充實跑。責任檔案為兩個 planning／dashboard model-service-router、單一新 migration、planning／dashboard 前端、稽核標籤與其測試；其他同時進行中的規格與 CMV-* 編號不修改。本次同步 #893 後保留 main 的公司資料編號，預定查完日使用 DOM-R83／DOM-AC82；需求與驗收內容不變。

本工作單完整檔案責任見 [inspection-planning 的 #778 檔案清單](../inspection-planning/plan.md#issue-778-files)，各規格只修改本單所需條目。

## #914 草稿可見性修正

落實既有 IP-R09／ADM-R51；不是新增草稿讀取權限。內業判定共用 ADM-R59 的同專案操作碼與其模組可使用條件。

- 責任檔案：`backend/app/services/access_summary.py`、`backend/app/services/inspection_planning.py`、`backend/app/services/admin_dashboard.py`、`backend/app/api/v1/inspection_planning.py`、`backend/tests/api/test_draft_task_visibility.py`、`backend/tests/api/test_project_workflow_summary.py`，以及兩份規格的 `spec.md`／`plan.md`。
- 驗收：現場加讀取碼及純唯讀角色，任務清單／計畫內嵌清單／流程摘要不含草稿，直接草稿詳情回 404；儀表板不得洩漏草稿，逾期入口回 403；Admin 與同專案有效內業保留草稿存取。執行 API 回歸、`make check` 與 CI。

## 專案相關公司（#917）

依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)定稿 ADM-R60／ADM-AC60；後端契約依 DOM-R84，由 domain-model PC1（#922）承接。

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T25 | 專案設定頁選填「專案相關公司」、角色候選、唯讀與可編輯狀態、來源停用提示、保存／移除與 revision 衝突草稿保留 | frontend/src/admin/projects/ 設定頁與獨立公司元件、API client 及其測試；本計畫驗收證據 | 本 PR 合併；#922 API 完成；若屬重大畫面先依 README 完成原型核可 | ADM-AC60 | #923 |

驗收 Admin 無公司、非 Admin 可編輯／唯讀／越權、同名／停用／零與多候選；以真後端契約、桌面／360px／鍵盤走查及 make check 驗證。UI 不改 migration 或 Report 映射；report-delivery T7-A（#904）待 #922／#923 完成。
