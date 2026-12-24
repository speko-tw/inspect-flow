# 管理後台（admin-dashboard）：實作計畫

**規格**：[spec.md](spec.md)

計畫記錄「為什麼這樣拆」。實作中發現更好的拆法就直接更新本檔（屬於「計畫調整」）；進度看 issue，不在這裡打勾。

目前 UI 路由、導覽及落點依規格 ADM-R50；P1 沿用既有授權，例外先修範本先於人員與公司落點順序；P3 依 ADM-R23 固定優先序及專案固定角色判斷 PM，封存上線時 /me/projects 帶生命週期狀態。本計畫較早任務中的 `/admin/...` 字樣只保留為當時背景，不代表現行 UI 路徑。API 路徑不隨 UI 路由調整。

## 郵件系列銜接（#1208）

R1 契約同步：郵件模式只依 [PDP-R39](../pilot-deployment/spec.md#業務郵件底座12081209) 的 off／dry-run／on；登入頁旗標及不真寄提示由既有 profile 的 SUP-R33 白名單提供，不新增公開端點。所有臨時密碼均可直接改密碼後進系統，再驗 email；邀請未接受者可先加入專案；寄送／撤銷稽核在管理者 HTTP 交易，worker 不寫稽核。上述協調者細節為規格設計，非負責人裁定；驗收含 AUT-AC97～AC98。

ADM-R86～R88、ADM-AC86～AC89，由 #1210／#1212 更新待確認 email、邀請清單與後備分支，#1213 抽共用 ADM-R57 查詢、加入個人／全站開關及當日冪等；不重寫逾期定義。

### 逾期彙整信實作（#1213）

本節是 #1213 實作時的計畫調整與規格澄清，非負責人裁定。

- **共用判定**：`backend/app/services/overdue_plans.py` 持有臺灣當日、未完成／未取消／未封存條件與
  「日期嚴格早於當日」判定；總覽 `list_overdue_plans` 與彙整信都呼叫它。Project 生命週期
  （ADM-R62）上線時只改這一處。目前 Project 尚無封存欄位，故兩邊同樣尚未排除封存專案。
- **收件者**：專案固定角色 `manager`；逾期計畫內狀態 `PENDING`／`IN_PROGRESS`（已派出、未完成）
  任務的 assignee，且在該專案仍為 inspector 以上。排程與寄前各查一次帳號啟用、未刪除、非系統帳號、
  有 email、email 已驗證與兩個開關；寄前另驗 email 未更動、日期仍是當日、仍有逾期項目。
- **email 驗證**：`email_verified_at` 由 #1210 新增；#1213 只透過 `is_email_verified()` 單一入口讀取，
  欄位未上線前沒有人算已驗證。
- **偏好與開關**：個人偏好另表 `user_mail_preferences`（無列＝允許），不改 `User`；全站開關為單例
  `mail_notification_settings`（含 `updated_at`／`updated_by`）。API：`GET／PUT /api/v1/me/mail-preferences`
  （需登入、只能改本人）、`GET／PUT /api/v1/admin/mail/notification-settings`（限 Admin）；
  回應只有開關值與更新時間。介面在「設定」頁「逾期通知信」，勾選即儲存。
  ADM-R87 的「修改紀錄」以單例的 `updated_at`／`updated_by` 保存，不另增稽核事件，避免改動公開稽核事件契約。
- **排程**：app 內背景執行緒，`INSPECTFLOW_MAIL_OVERDUE_TIME`（HH:MM，臺灣時間，預設 08:00）與
  `INSPECTFLOW_MAIL_OVERDUE_WEEKDAYS`（1～7，預設 1～5）。時區固定 `Asia/Taipei`，因為逾期判定與
  冪等日期鍵都以臺灣日期為準；到點後當日第一次檢查即排信，重啟補排不會重寄。
- **冪等**：寄送紀錄 `throttle_key = overdue_digest:<user>:<日期>` 唯一；每個寄送世代第一次出現時建立
  `mail_generation_fences`，只寄晚於柵欄日期的日子（還原後換世代即略過當日）。

依賴、Issue-to-AC 對照與共用檔案責任見 [郵件系列後續實作](../authentication/plan.md#郵件系列後續實作1208)。本次只改文件，新增／改寫郵件契約待 [#1208](https://github.com/speko-tw/inspect-flow/issues/1208) 的 PR 合併後作基準，不宣告已實作或已通過畫面原型關卡。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T0 | 修改既有 users、companies、projects 清單契約，加入 `q` 與 cursor paging，將陣列回應改為 `{items,next_cursor}`；更新後端、前端呼叫端、測試與受影響規格。`member_count` 依 DOM-R77；本分支不變更 `/admin/projects/unmanaged` 或 `users.py`，該清單計數由 #414 先行處理 | `docs/specs/authentication/spec.md`、`docs/specs/domain-model/spec.md`（介面表）、`docs/specs/admin-dashboard/spec.md`、`backend/app/api/pagination.py`、`backend/app/api/v1/users.py`、`companies.py`、`projects.py`、相關 API tests、`frontend/src/admin/api.ts`、`UsersPage.tsx`、`CompaniesPage.tsx`、`projects/api.ts`、`ProjectsPage.tsx`、`ProjectDetailPage.tsx` 與相關測試 | [#407 維護者留言](https://github.com/speko-tw/inspect-flow/issues/407#issuecomment-5979672050) 確認同 PR 同步規格與前後端；本任務不實作 #286 的 `member_count`；該口徑已於 DOM-R77 凍結 | ADM-AC10、13 的前置 | #407 |
| T1 | Dashboard summary、projects、engineers API；落實狀態計數、權限範圍、游標分頁、錯誤及工程師三種歸屬數 | `backend/app/api/v1/`、`backend/app/services/`、`backend/tests/api/`、`backend/tests/services/` | #361（Plan／Task API）；`inspection-planning`、`state-machines` | ADM-AC01～05、13 | #408 |
| T2 | Dashboard 總覽 UI；具跨專案管理權或 Admin 可看全部專案；只呈現數字、進度、異常及任務清單（含任務名稱、狀態、地點、建議指派），不含照片、查核結果或報告；單一專案內容仍依 ProjectMember 固定角色授權 | `frontend/src/admin/dashboard/`（新增）、`frontend/src/admin/AdminPage.tsx`、前端測試 | T1；#361；P4 依 ADM-R06；不授予專案內容權 | ADM-AC01～05、12、65 | #409 |
| T3 | 工程師工作量視圖，分別顯示 assignee、started_by、completed_by 統計，不混用人員歸屬 | `backend/app/services/`、`backend/tests/services/`、`frontend/src/admin/dashboard/`、`frontend/tests/` | T1；`inspection-planning` 的指派及實際操作者欄位 | ADM-AC03、12 | #410 |
| T4 | P2 人員與公司管理：單頁新增人員、三種管理權、CompanyContact 不可登入、可清空純文字承接工項；移除五職務精靈、自訂角色、模組權限、委派及權限組合介面 | 人員／公司頁、User/Company API、測試及對應規格 | 共用元件；P2 不等待 P3；#1088 | ADM-AC62～63 | #1073 P2 |
| T5a | 將負責人已裁定的 ALG-Q2 選項 C 獨立同步到 `audit-log` 的需求、介面與驗收；只修改 audit-log 規格與其 plan，不與實作同 PR | `docs/specs/audit-log/spec.md`、`docs/specs/audit-log/plan.md` | 已裁定：[#107 負責人留言](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977843511)；先依規格變更流程開獨立 issue／PR，同步 `audit-log` 規格 | ADM-AC06、07 的前置 | 待開 task |
| T5b | Admin 唯讀稽核查詢 API 與頁面；按專案、操作者、時間、事件類型篩選並 cursor 分頁；不存在的合法 `project_id` 篩選回 200 空頁 | `backend/app/api/v1/`、`backend/app/services/`、`backend/tests/api/`、`backend/tests/services/`、`frontend/src/admin/audit-log/`（新增）、`frontend/src/admin/AdminPage.tsx`（僅新增入口）、`frontend/src/admin/AdminPage.test.tsx`、`frontend/src/testing/preloadRoutes.ts`、`frontend/tests/` | ALG-Q2 已裁定 C；T5a 合併同步 `audit-log` 契約後實作；`authentication` Admin 存取檢查 | ADM-AC06、07、13 | #412 |
| T6a | 已由 #286 完成：依 DOM-R77 定義專案清單與首頁摘要共用的有效啟用成員計數 | `docs/specs/domain-model/spec.md` | 已裁定並合併後由 413 實作；未管理專案清單計數由 414 負責 | ADM-AC09 | #286 |
| T6b | 專案列表 API cursor 分頁、搜尋與 DOM-R77 成員數，並同步專案首頁摘要與成員有效狀態呈現 | `backend/app/api/v1/projects.py`、共用計數服務、相關測試、`frontend/src/admin/projects/` 及測試 | T0 與 DOM-R77 契約已合併；#275／#277 既有專案列表；#414 先合併後未管理清單沿用共用計數 | ADM-AC09、10、13 | #413 |
| T7 | 既有 user/company 清單搜尋與 cursor paging、批次啟用狀態、經理/Admin 成員角色批次操作、既有使用者臨時密碼重設；批次上限 200、白話 422、操作者自我保護與草稿保留沿原契約 | `backend/app/api/v1/users.py`、`companies.py`、必要 services／測試；`frontend/src/admin/UsersPage.tsx`、`CompaniesPage.tsx`、`TemporaryPassword.tsx` 與測試、專案成員頁 | T0；#263、#265、#274、#275、#277；臨時密碼沿 AUT-R36／R37；成員批次依 ADM-R22、R34；與 T27 共用人員頁需錯開 | ADM-AC10、11、13、14、64 | #414、#499 |
| T8 | 0.7.x 完成驗證上線後，將 Dashboard 的完成數與完成率這兩個既有指標改採伺服器驗證完成，維持欄位與指標名稱並補測試 | `backend/app/services/`、相關 API／service tests、Dashboard UI／tests | `completion-validation` 完成驗證契約與 [計畫 T3](../completion-validation/plan.md#任務) 實作；依 [KD-66](../../intents/03-decisions-and-stack.md#kd-66)；0.5.x seed 的完成 Task 由 ADM-AC12 對應 task 準備 | ADM-AC02 | 0.7.x 前置規格完成後開 task |
| T9 | 新帳號建立後導到帳號詳情並顯示臨時密碼及離頁確認、留在頁面狀態保留；管理者指派／收回與停用的列內確認；專案表單未儲存轉場提示 | `frontend/src/admin/AdminPage.tsx`、`AdminPage.test.tsx`、`UsersPage.tsx`、`frontend/src/admin/people/PeoplePage.tsx` 及測試、`TemporaryPassword.tsx` 及測試、`projects/ProjectsPage.tsx`、`frontend/src/styles.css` | 負責人直接指示（#430，2026-10-04 核可範圍）；使用者建立沿用 AUT-R46；#499 離開前確認適用建立後的帳號詳情及其他臨時密碼結果；變更既有列表能力不得回退 | ADM-AC14 | #430、#499 |
| T10 | 建立專案首頁與流程摘要呈現、依四固定角色及實際專案能力顯示區段；非成員跨專案管理者只進摘要入口，不取得專案內容。保留首頁數字、連結、路由、錯誤與鍵盤行為 | `frontend/src/admin/projectHome/`、`AdminPage.tsx`、專案首頁及測試 | #454 workflow summary；P3 固定角色契約；原型核可；P1 可先改名稱 | ADM-AC15～19、64～65 | #447、#470 |
| T11 | P3 專案成員區段：所有專案成員可讀完整名冊；加入、單一固定角色調整、移出與經理轉移僅專案經理／Admin 可操作，保護最後一位經理。角色 badge 依固定 key 顯示查核能力；加入、修改與批次指派經理須明確勾選確認，角色或成員變更重設確認。經理轉移由次要入口展開，非 Admin 來源預設本人，原經理預設工程師、可選查閱／查核或退出；Admin 代轉必填原因。跨公司以 notice 提醒不阻擋，依操作者公司暫定比較；Admin 公司未載入完成不顯示提醒，無公司不提示，有公司仍依操作者公司比較。僅公司比較基準與 Admin 公司載入／缺值時的提醒處理是協調者暫定判讀、非負責人裁定，#922 後重檢。無啟用經理時的補指定入口／橫幅由 #1080（P4）承接，本 PR 不補；此分工為協調者判斷、非負責人裁定 | 專案成員頁與 API、相關測試及契約 fixture | T10；domain-model P3；原型核可；ADM-R85；#922 之後重檢公司比較基準 | ADM-AC20～22、64、85 | #449、#1073 P3、#1081、PR #1202 R1 |
| T12 | P3 成員候選、我的任務與查核入口：`viewer` 僅可查看；`inspector`、`engineer`、`manager` 可依 key 執行查核；候選資格不授予管理權；工程師被指派後可在我的任務看到並完成查核；成員治理仍限經理／Admin。沿用 R85 的經理指派確認：包含批次指派，成員或角色選取改變即重設確認；批次確認沿用本規格的經理指派確認要求。跨公司提醒以操作者公司暫定比較、不阻擋，Admin 公司資料未載入時不顯示、無公司不提示；比較基準待 #922 後重檢。無啟用經理時的補指定入口／橫幅由 #1080（P4）承接，本 PR 不補；此分工為協調者判斷、非負責人裁定 | 成員與任務 API、前後端測試、契約 fixture | T11；domain-model、field-ui 固定角色契約；ADM-R85（公司比較／提醒細節為協調者暫定判讀） | ADM-AC20～22、64、66、85 | #481、#1073 P3、#1081、PR #1202 R1 |
| T13 | v0.3.0 角色走查後的操作回饋與文案整理：統一入口名稱、非管理者外殼與計畫任務頁的成功提示、項目修改確認依任務狀態分兩種說法並拿掉英文術語、建立任務的項目清單不顯示項次、成員頁無候選時隱藏表單、存為範本後更新範本樹項目數、變更密碼頁顯示密碼規則；補前端測試與真後端無頭瀏覽器走查 | `docs/specs/admin-dashboard/spec.md`、`docs/specs/admin-dashboard/plan.md`、`frontend/src/admin/AdminPage.tsx`、`frontend/src/admin/planning/PlanningPage.tsx`、`frontend/src/admin/projectItems/ProjectItemChangePage.tsx`、`frontend/src/admin/projects/ProjectDetailPage.tsx`、`frontend/src/field/FieldPage.tsx`、`frontend/src/admin/projects/ProjectTemplatesPage.tsx`、`frontend/src/auth/ChangePasswordPage.tsx` 及各自的前端測試 | T10、T11、T12 已合併；專案項目修改頁的數值標準編輯屬 #596（待 #595 保留點位與欄位 id 後再做），不在此 | ADM-AC27 | #487 |
| T14 | 固定四角色白話說明與舊角色資料處理：說明放在加成員與調整角色的選單（沒有獨立角色頁；負責人裁定 2026-12-19；選單先只放各角色的功能描述，「適合誰」的一句話與手冊對應段落標為 [#1081](https://github.com/speko-tw/inspect-flow/issues/1081)），歷史未知值按 domain-model 顯示安全提示；不提供 Role CRUD、可指派白名單、外部標記或權限組合 | 成員頁選單的角色說明及測試 | domain-model DOM-R19、R34、R68；#1071 | ADM-R34、R55；ADM-AC28、64 | #496；#1073 P3 |
| T15 | P3 專案開設與成員交接：入口限 Admin／跨專案管理；建立時必指經理，可指派自己；既有無經理專案補指定不得自任。保留表單欄位、重複代號提示與建立後路由 | 專案表單、建立 API、管理者指定經理流程與測試 | domain-model 專案建立／經理規則；T10；P2 可獨立先上 | ADM-R32、R36、R54；ADM-AC54、64 | #1073 P3 |
| T16 | 將 Admin 的大型範本庫、專案範本及專案項目修改頁改為路由層 lazy chunk，並將專案範本頁及其專用 API／測試移至 `admin/projects/`；量測修改前後的 Admin chunk | `frontend/src/admin/AdminPage.tsx`、`frontend/src/admin/projects/ProjectTemplatesPage.tsx`、`frontend/src/admin/projects/projectTemplatesApi.ts`、相關測試與 `frontend/src/testing/preloadRoutes.ts`、`frontend/src/field/api.ts` | #469；維持 `/admin/*` 與 `/field/*` 單一 app 的路由拆分；不改 UI 路徑、權限或 API 契約 | SKL-AC03、FUI-AC10；另以 build chunk 尺寸及 Admin 路由測試驗收 | #469 |
| T17 | 同步 v0.3.1 已實作的 UI 共通規則（危險操作顏色、確認框、狀態標籤顏色、啟用使用者確認）到規格與計畫，並把 skeleton 規格的版本範例改為 `<VERSION>`；對應程式已於 #510、#511、#530 完成，本任務只更新文件，不改程式 | `docs/specs/admin-dashboard/`、`docs/specs/field-ui/`、`docs/specs/template-system/plan.md`、`docs/specs/skeleton/spec.md` | 無 | ADM-AC14、ADM-AC36～38；`field-ui` FUI-AC14 | [#533](https://github.com/speko-tw/inspect-flow/issues/533) |
| T18 | 本公司角色的畫面：新增專案表單最上面的角色欄（預設承攬施工方、註明與提示、明確送出值）、專案首頁顯示角色（資料取自 workflow summary）、專案設定的改角色確認框與原因欄（依 ADM-R37、ADM-R38）；補元件測試與真後端走查 | `frontend/src/admin/projects/`、`frontend/src/admin/ProjectsAdmin` 相關測試（依當時程式碼盤點） | `domain-model` 任務 L（`project.update` 登記）與任務 R；`inspection-planning` T11；T17（確認框規則，#533） | ADM-AC39～41 | [#559](https://github.com/speko-tw/inspect-flow/issues/559) |
| T19 | 範本套用頁的可見性與操作資格依 TPL 角色讀取／管理權分離；具範本管理權者可進管理功能，但純管理者不取得來源專案內容 | 範本套用頁與測試；相關規格 | template-system TPL 契約；直接保存與 backend 授權界線仍按其待決處理 | ADM-R46、ADM-AC50 | #736 |
| T20 | 將 #451 分區正式區段、規劃／任務表單錯誤、離頁確認與派出阻擋互動同步至規格及 AC；維持既有 API 契約 | `docs/specs/admin-dashboard/spec.md`、`docs/specs/admin-dashboard/plan.md`、`frontend/src/admin/planning/PlanningPage.tsx`、`PlanningPage.test.tsx`、`ProjectZonesPage.tsx`、`ProjectZonesPage.test.tsx`、`useUnsavedNavigationGuard.ts`、`useUnsavedNavigationGuard.test.tsx`、`UnsavedLeaveBox.tsx`、`frontend/src/admin/planning/fixtures/name-too-long-422.json`、`frontend/src/admin/planning/fixtures/task-assignee-validation-422.json`、`frontend/src/admin/planning/fixtures/task-cancel-validation-422.json`、`frontend/src/admin/planning/fixtures/task-create-validation-422.json`、`frontend/src/admin/planning/fixtures/task-location-validation-422.json`、`frontend/src/admin/projectHome/ProjectSectionPage.tsx`、`ProjectSectionShell.tsx`、`ProjectSectionShell.test.tsx`、`ProjectHomePage.test.tsx`、`frontend/src/styles.css`、`frontend/src/ui/fieldErrors.ts`、`frontend/src/ui/fieldErrors.test.ts`、`frontend/src/admin/templates/TemplatesPage.tsx`、`backend/tests/api/test_planning_field_error_contract.py`、`backend/tests/contract/test_error_envelope.py` | T10 專案區段殼；#601 共用欄位錯誤處理已合併；既有 inspection-planning T1～T4 API；維持既有 API 契約，不新增或放寬後端端點 | ADM-AC42 | #451 |
| T21 | 專案進度區段前端：區段導覽的「進度」（專案查閱人員以上；草稿另依 IP-R09）、七個篩選與數字、網址 `?status=`、卡片清單與載入更多、全頁唯讀詳情、返回保留篩選／已載入頁數／捲動位置；首頁關鍵數字可點、「追蹤進度」與待重查步驟改連進度區段；任務名稱在 [#497](https://github.com/speko-tw/inspect-flow/issues/497) 合併前用項目摘要；先以 mock 接版型，`inspection-planning` T13 合併後接真 client 並以真後端走查；補元件測試與契約 fixture | 依當時程式碼盤點，預計 `frontend/src/admin/progress/`（新增）、`frontend/src/admin/projectHome/`、`frontend/src/admin/AdminPage.tsx`、`frontend/src/styles.css`、相關測試 | T10、T20；`inspection-planning` T13（IP-R18、IP-R19）；任務名稱依 #497 另行調整 | ADM-AC15、ADM-AC16、ADM-AC25、ADM-AC42～ADM-AC44 | [#452](https://github.com/speko-tw/inspect-flow/issues/452) |
| T22 | P3 Admin 唯讀有效能力診斷：回傳三種管理權與專案唯一固定角色摘要，不回傳舊模組／委派／權限組合來源，不寫入資料 | `backend/app/api/v1/users.py`、API 測試、規格 | authentication `/auth/me`、domain-model 固定角色契約 | ADM-R45～46、ADM-AC46～47 | #702；#1073 P3 |
| T23 | 跨切片易用性驗收：核對導覽、管理權入口、固定角色名冊、候選資格、查核入口及手機／鍵盤操作；不得新增自訂角色、模組授權或委派流程 | Admin layout、people、roles、projects、dashboard 頁及相關測試 | 各 P1～P4 契約；不跨期等待 | ADM-AC49、61～66 | #582、#583、#584、#704、#1073 |
| T24 | #734 帳號與權限區試用修正：回饋就近、白話停用後果、清單訊息生命週期、臨時密碼安全、固定角色／公司確認及稽核快照呈現；維持共用視覺與操作回饋 | `frontend/src/admin/UsersPage.tsx`、`AdminPage.tsx`、`people/`、`roles/`、`CompaniesPage.tsx`、audit-log 與相關測試；本規格 | #734 裁定；按目前固定角色與管理權契約更新，不保留模組／委派 UI | ADM-AC27；UDS-AC17 | #735 |
| T26 | P1 導覽名稱與入口：更新六項全站及六項專案 tab 名稱，先修範本先於人員與公司落點順序，底層沿用現行授權；驗收既有路由、空狀態、鍵盤及手機尺寸 | `frontend/src/admin/AdminPage.tsx`、`AppHeader`、導覽測試與 UDS 對照 | 共用元件；不依賴 P3 | ADM-R23、R24、R28、R50；ADM-AC61、AC70 | #1073 P1 |
| T27 | P2 人員／公司獨立管理切片：單頁新增人員、三管理權、CompanyContact 與純文字承接工項；一般 User/Company CRUD 與本次停用／刪除生命週期由 #1077 於 v0.7.5 承接，人員管理權不取得專案內容，Admin 專屬密碼／Admin／操作紀錄 | people/company 頁、API client、測試及本規格 | 共用元件；#1088；P2 不依賴 P3 | ADM-R09、R10、R35、R46、R55、R56、R60；ADM-AC62～63 | #1073 P2 |
| T28 | P3 固定角色與成員治理：成員讀取、經理/Admin 寫入、原子經理轉移、ADM-R23 固定落點優先序及完整會員範圍；PM 依專案固定角色判斷，不沿用 can_manage_project_planning_or_members；四角色逐層包含且單人單專案只持一角色 | 成員頁（含角色說明選單）、登入路由及矩陣測試 | domain-model／authentication P3；P1/P2 可先交付 | ADM-R17、R22～R24、R32～R36、R45；ADM-AC64～69、AC71～AC74 | #1073 P3 |
| T29 | P4 跨專案摘要、結案／封存與專案移出：摘要僅呈現核定欄位，今日工作量、跨專案進度、逾期計數與明細排除封存專案（ADM-R62），封存會員仍供角色判斷；結案鎖查核資料但依報告角色允許報告操作；封存凍結全部寫入；一般專案移出採申請後 30 天冷靜期、完整封存包驗證與保管交接，保留目錄卡，不等於正式銷毀；測試／示範專案只在提交時確認從未核發報告才可直接刪除；/me/projects 帶生命週期狀態供完整會員唯一判定，角色仍計入封存會員；精確 API 角色門檻仍待決；主管任務清單與明細均驗證唯讀任務名稱並保留地點標題；ProjectCompany 接點依 DOM-R75／R84 | Dashboard、專案 lifecycle UI/API、audit-log/state-machines 接點與測試 | P3 角色契約及 lifecycle spec；完整封存包依賴 #1106、報告匯出依賴 #1105 | ADM-R06、R23～R24、R57、R59～R60、R62；ADM-AC57、AC71～AC72、AC80～AC81；lifecycle AC | #1073 P4 |

- 每個 task 一個 PR 即可單獨驗收；每個 AC 至少由一個 task 涵蓋。
- T5a 是已裁定選項 C 的 audit-log 契約同步，T5b 是依同步契約進行實作；兩者不得合併成同一 PR。決議已完成，T5b 只等待 T5a 合併。
- T0 已同步 user/company/project 清單契約、後端與前端；DOM-R77 已由 #286 裁定，T6b 依賴 T0 與該契約，T27 依賴 T0。
- T6b 依 DOM-R77 實作 API 回傳值；`/admin/projects/unmanaged` 的計數由 #414 先合併，本分支不修改 `users.py` 或該端點，後續分支再共用計數服務。
- T7 根據本規格的 0.2.x 現況表執行；實作前若現況改變，更新該表及對應 task。已交付基本管理不得重做。
- T10 首頁與區段導覽依賴 #454 workflow summary；依目標 membership 的單一固定角色判斷內容與區段，不用舊 permission-code 摘要或零計數推斷權限。

## 並行分組

依改動檔案分波；有相同 API router、`AdminPage.tsx`、Dashboard 前端區域或規格檔的工作須錯開。

- 第 1 波：T0、T1、T5a 可分別進行；T0 是先行 spec-change，T27（P2）及 T28（P3）依其分期契約，T5a 只負責把已裁定 C 同步到 audit-log。若 T1／T4 等需共用 `backend/app/main.py` 註冊，依 README 的共用檔案規則錯開。
- 第 2 波：T2、T3 依賴 T1；兩者共用 Dashboard 前端區域，應同一責任人串接或錯開。T5b 在 T5a 合併後開始。T6b 在 T0 與 DOM-R77 契約可用後開始；未管理專案列表計數等 #414 合併後再共用。
- 第 3 波：T26 可先交付名稱；T27 人員／公司切片不等待 P3；T28 接固定角色與成員守門；T29 最後接跨專案摘要及生命週期。共用路由依檔案責任錯開。
- 0.7.x 後續版本：T8 等 `completion-validation` 契約與實作完成後執行，僅切換既有完成數與完成率的計算來源。
- T21 依賴 `inspection-planning` T13 的 API；先以 mock 開工時，合併前須接真 client 並重跑真後端走查（mock 與真 API 的欄位以契約 fixture 對齊）。
- #104 Field UI 僅在路由、共用 API client 或共用元件有重疊時錯開；其餘可平行。

## 風險

- ADM-R45 的有效能力診斷只對 Admin 開放；回應不含舊模組、委派或權限組合來源，且不可寫入。
- 有效能力診斷依固定角色與管理權契約；跨專案管理權不可外推到單一專案內容。

- P1 導覽只改名稱與入口、維持舊授權；P2 人員／公司可獨立交付；P3 才切換固定四角色與成員守門；P4 摘要／生命週期不作前置。不得以舊模組權限、委派或權限組合推導新角色能力。
- 管理權授予／收回、Admin 身分、成員變更及生命週期操作均須依各自既定確認與稽核契約；不建立委派或可自訂權限組合介面。
- T0 依賴既有規格變更合併；#286 的 `member_count` 已由 DOM-R77 凍結，UI 必須使用 API 值。未管理專案清單計數由 #414 先合併，本分支不改 `users.py` 或該端點。
- Dashboard 彙總可能讀取大量 Task；先受授權範圍及 cursor 查詢限制，效能門檻依實際量測訂定。
- Project home 的區段與寫入入口依實際 ProjectMember 固定角色及明確管理權；跨專案摘要權不得作為專案內容權。
- 0.5.x Field 不提供完成 Task；若 seed 沒有 `COMPLETED` 資料，完成數、完成率與實際查核人數為 0，應在 demo fixture 中準備可重現案例。


## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| ADM-AC01、02 | API/service 測試建立各 Task 狀態及封存 Plan，驗證今日工作、完成數與分母公式；前端驗證零值顯示 |
| ADM-AC03 | service/API 與 UI 測試使用指派者 A、開始者 B、完成者 C 的任務，確認三種歸屬獨立；含代查任務 |
| ADM-AC04、05、13 | API 測試覆蓋專案可見／不可見、指定越權 ID、全公司權限撤銷、未登入、一般使用者、無效 cursor／limit 和錯誤 envelope |
| ADM-AC06、07 | API／UI 測試非 Admin 拒絕、四類篩選 AND 組合、同 timestamp 的 cursor 穩定性及唯讀資料庫行為 |
| ADM-AC08 | 前後端測試覆蓋目前規格指定的管理權授予／收回、確認門檻及拒絕操作；歷史委派畫面不作為現行產品驗收 |
| ADM-AC28～35 | 固定角色唯讀、人員管理與三管理權授予者、CompanyContact 不可登入、承接工項可清空、停用提示、經理保護及 P4 全案摘要／生命週期 API 與 UI 驗收；桌面與 360px 畫面留證 |
| ADM-AC09 | API 測試涵蓋多專案、零值、清單與首頁同值，以及角色指派前後不變；UI 使用 DOM-R77 API 值 |
| ADM-AC10、11 | user/company 搜尋、cursor、原子批次 rollback、臨時密碼一次性回傳、舊 session 失效、計數與稽核，以及專案成員批次角色操作的 API/UI 測試；既有帳號密碼結果頁另測離開確認、留頁保留狀態與確認離開後清除 |
| ADM-AC12 | demo seed／API fixture 建立已完成、進行中及取消 Task；走通派出、現場開始、Dashboard 查看，並驗證沒有完成資料時指標為 0 |
| ADM-AC15、16 | 前端摘要 mock 驗證五種 `primary_step`、全完成狀態、各數字、未指派草稿數與 `task_counts_visible=false`；#454 合併後再用真後端確認；首頁連結的目標（進度區段、`?status=reinspection`、無權限時退回「計畫與任務」）與數字可點條件見 ADM-AC43 |
| ADM-AC17 | Testing Library 驗證每個區段恰一個目前頁、缺少各區段權限時導覽隱藏、頁面單一 `<h1>` 與麵包屑（無獨立「返回專案清單」連結）、桌機頂部分頁籤（無左側選單）、手機選單展開及 Escape 關閉；真實 Vite 與無頭瀏覽器分別走查 1280px、360px，截圖附在 PR |
| ADM-AC18 | 專案登入／任務 UI 測試覆蓋查核人員、工程師、經理；確認工程師被指派後在我的任務看到任務並完成查核，且指派操作門檻仍為工程師以上 |
| ADM-AC19 | 專案清單測試建立成功導向新首頁、重複代號仍已儲存警告顯示且可關閉、每列「開啟專案」及「成員」各自連至正確區段 |
| ADM-AC20 | API 測試驗證專案成員只能建立／替換單一固定角色；零／多角色、未知或跨專案角色及未授權寫入依既有 422／403 envelope 拒絕，資料保持不變 |
| ADM-AC21 | 前端成員表單測試驗證單一固定角色選取、欄位錯誤定位、保留已輸入資料、名冊只顯示姓名／公司／角色，以及固定角色唯讀白話說明；不驗自訂權限碼清單 |
| ADM-AC22 | 成員 UI 測試驗證角色調整、未儲存確認、移出確認與 Esc、卡片清單及舊資料提示；API 測試驗證經理保護與原子轉移 |
| ADM-AC26 | 候選 API／UI 測試覆蓋啟用、未加入條件、搜尋、分頁、欄位最小化及區塊錯誤重試；角色/管理者不得從候選資格推得成員寫入權；任務候選與查核入口另按 AC66 驗收 |
| ADM-AC27 | 各畫面的前端測試：入口名稱、非管理者外殼與計畫任務頁的成功提示（`role="status"`、舊提示清除）、項目修改確認的兩種說法（草稿只有確認儲存、已派出才有選項與說明）、成員頁無候選時隱藏表單、存為範本後項目數更新、變更密碼頁規則；SQLite 真後端、Vite 與無頭瀏覽器從登入開始只靠點擊走查內業、現場、混合三種帳號並保存桌面與 360px 截圖 |
| ADM-AC14 | 前端測試分別驗證建立後的帳號詳情及既有帳號重設結果畫面的離頁提示、留在頁面時保留帳號／密碼／錯誤重試狀態、確認離開後清除密碼並執行導覽；驗證三種高風險操作取消不送出與確認送出、專案未儲存時保留或捨棄；以 SQLite 真後端、Vite 與無頭瀏覽器走通兩種密碼流程並記錄 HTTP 狀態與桌面／360px 截圖 |
| ADM-AC36～38 | 前端元件與頁面測試：確認框的顏色變體、按鈕順序、初始焦點與 Esc（`ConfirmBox.test.tsx`、`UsersCompaniesGuards.test.tsx`）、狀態標籤對照（`Badge.test.tsx`）；程式於 v0.3.1 已有這些測試，本規格只補對照，截圖需要時附在 PR |
| ADM-AC39～41 | 前端元件測試：新增專案表單的欄位位置、預設值、提示與明確送出的請求本體；專案首頁顯示角色與資料來源；改角色確認框的按鈕、取消不送出、缺原因擋下、無權限者唯讀；SQLite 真後端、Vite 與無頭瀏覽器走查 1280px 與 360px，截圖附在 PR |
| ADM-AC43、44 | 前端元件測試：七個篩選與數字取自摘要、「全部」為合計、網址 `status` 的保留與不認得值、首頁連結（含「待開始」「進行中」並列）與不可點條件、卡片欄位與標記、載入更多、失敗重新載入、詳情欄位、返回保留篩選／頁數／捲動、找不到與無權限；契約 fixture 與 `inspection-planning` T13 一致；SQLite 真後端、Vite 與無頭瀏覽器走查 1280px 與 360px，截圖附在 PR |
| ADM-AC46 | API 測試覆蓋 Admin 唯讀診斷、固定角色／三管理權摘要、即時撤權、停用目標、403／404 及最小欄位；SQLite 定向驗證，專用 PostgreSQL 驗證同一路由契約 |
| ADM-AC47 | SQLite 與 PostgreSQL API 測試：僅 Admin 可查診斷；回應不含舊模組、委派或權限組合來源；跨專案管理權不擴大 membership 範圍 |
| ADM-AC49 | 人員／公司、加成員與調整角色選單、AppHeader、Dashboard 與專案首頁前端測試驗入口權限、搜尋、鍵盤、手機版型、提醒及錯誤回饋；API 驗證僅 Admin 授予管理權；工程師指派後可由我的任務完成查核依 AC66 單獨驗收 |
| ADM-AC61～66 | 各切片契約測試：P1 名稱／入口且授權不變；P2 單頁人員管理、Admin-only grants、CompanyContact 及可清空承接工項；P3 固定角色、候選、經理保護、工程師受派後在我的任務完成查核、ADM-R23 固定優先序；P4 摘要白名單、封存唯讀、刪除報告數確認及稽核 |
| ADM-AC67～74 | P1 先驗無專案角色的範本／人員管理落點順序；P3 驗 A 案 PM＋B 案查核、工程師兼查核與零待辦、全查閱兼範本管理、完整會員唯一性及清單失敗、安全深連結與切換帳號；封存上線時再驗生命週期狀態、排除封存後計唯一但角色判斷仍計入 |
純文件規格 PR 不跑 `make setup`／`make check`。產品實作 task 依範圍執行必要檢查及資料庫驗收；PostgreSQL 未設定時記為 SKIPPED，不能當成 PASS。

## #735 第二輪追加

承接 T24：以共用四項停用後果與管理者警告防止詳情遺漏；密碼結果帶姓名、五碼視覺分組及持續的一次性顯示；診斷直接補救與自動重查；提醒自動載入與重試；到期者不進批次啟用請求；角色總人數另標停用人數；操作紀錄以變更欄位對照表摘要，原 JSON 留技術細節。每項加入同容器與副作用測試，並重跑四種視窗／主題與完整 make check、demo E2E。


### PR #740 第一輪審查修正（#735）

同步 PR #740 審查：密碼原生選取、有效否定斷言、組合重查、收回焦點、到期參數一次消費與舊診斷退路；使用指南同步新畫面。

## #635 第 5 批：角色與公司獨立頁面

依據：負責人裁定（#534，2026-10-26）。對應 ADM-R55／ADM-AC55；不占用 #755 的 ADM-R54／AC54。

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
| T25 | 專案設定頁選填「專案相關公司」、公司角色資料、唯讀與可編輯狀態；GET 查閱人員以上／Admin、PUT 與候選工程師以上／Admin（#922 協調者判斷，可推翻）、來源停用提示、保存／移除與 revision 衝突草稿保留 | frontend/src/admin/projects/ 設定頁與獨立公司元件、API client 及其測試；本計畫驗收證據 | DOM-R84 與 #917 採 C；門檻依 #922 最新協調者整理；刪除沿 DOM-R84／R93 已定條文；#922 後端與本項同一 PR；若屬重大畫面先依 README 完成原型核可 | ADM-AC60 | #923 |

驗收 Admin 無公司、非 Admin 可編輯／唯讀／越權、同名／停用／零與多候選；以真後端契約、桌面／360px／鍵盤走查及 make check 驗證。UI 不改 migration 或 Report 映射；report-delivery T7-A（#904）待 #922／#923 完成。


## #1071 公司與人員生命週期（v0.7.5／P2）

依 [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)，本節是現行實作接點，不以早期歷史計畫的「User 不刪除」或舊 Company RESTRICT 作為業務拒絕。程式由 #1077 承接；同一 migration 鏈、reports model／service 等共用檔案須錯開責任，不改寫既有 migration。P2 不以整套 P3 角色切換或 R5 報告上線為前置；但唯一 PM 交接保護不能略過，前 P3 相容識別依已裁映射及技術設計，不能猜測未定資料。

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T30 | P2 停用／刪除雙操作、名稱確認、影響數量／唯一PM交接與不可恢復提示；既有停用／刪除引用整批PUT差異驗證；人員管理者只有數量，名稱按專案原授權；後端落實全量計數、個資清除／歷史快照、永久識別台帳與稽核同交易。交付拆分：後端由 #1153／PR #1152 交付；前端刪除確認畫面（影響預覽、輸入名稱確認、不可恢復提示）由 #1079 的 PR 交付；兩者合併後 #1077 才算完成。 | `backend/app/api/v1/users.py`、`companies.py`、`auth.py`、`backend/app/services/user_lifecycle.py`、`companies.py`、`users.py`、`company_vendor.py`、`reference_tracking.py`、`backend/app/models/`、單一新 Alembic migration、API/auth/service tests、P2 API 契約 | 本次規格人工審查合併；#1077；ProjectCompany model/API 真實整合由 #922 獨立負責，不以 ReportCompanyRoleMapping 代替 | ADM-AC35、AC60、AC75～AC79；DOM-AC105 | #1077、#1153、#1079 |

實作時須跑所屬 API／service／migration、真後端契約與權限測試，驗失敗全回滾、並行引用、歷史姓名／報告不變、名錄排除及無法復活；本次僅更新規格，以上產品驗收一律 NOT_RUN。

## P3 範本讀取與頁籤（#1082）

依 TPL-R09／R34、ADM-R50 與 UDS-R19，保留後端既有授權，前端分開範本讀取路由與全站入口；共用子頁籤連到查核項目範本、審核／本人建議，R5 前不顯示報告樣板。移除舊跨專案存為範本 UI 與路由，取代 T6 對該流程的舊描述，不處理 TPL-R09 尚待裁定的專案內直接存檔後端。角色矩陣驗證查閱、查核、工程師、經理、Admin、範本管理者與新人，重跑 A1 落點、建議權限與 `make check`；1440／360 淺深色各留工程師與查閱視角截圖。僅封存專案成員讀取仍待決，維持可讀。

改動責任範圍：`frontend/src/routes.ts`、`auth/landing.ts`、`layout/AppHeader.tsx`、`admin/AdminPage.tsx` 與各自測試；`admin/templates/TemplateTabs.*`、`TemplatesPage.*`、`suggestions/api.*`、`suggestions/routing.test.tsx`；移除 `SaveTemplateFromProjectPage.*`；`frontend/src/styles.css` 僅唯讀標記中性色；`backend/tests/api/test_template_read_rules.py`；本工作單涉及的 ADM／TPL／UDS 規格、計畫與意圖用詞。沒有 migration、manifest 或 lockfile 變更。


## #1245／#1248：日誌與完成後導覽

協調者判斷，可推翻（非負責人裁定）。依兩張 issue 的驗收條件，同一張 PR 修復正式 uvicorn 入口的應用日誌、來源 IP 與專案「下一步」，保持報告 API／表單及權限不變。以實際子程序 stdout、可信／不可信代理、報告來源選取與重查後提示、四角色元件測試及 Chrome 真後端走查驗收。CI check 納入既有 Docker、示範資料、照片修正 jobs；PDF workflow 保持獨立，整合建議與等待時間影響記在 PR。


### PR #1253 第 1 輪修正

協調者判斷，可推翻，非負責人裁定。`frontend/src/admin/projectHome/ProjectHomePage.tsx`／`.css` 僅對可產生報告者並列次要提示，保留主要步驟優先序、不重複、不對結案／封存提示；元件與真後端 Chrome 驗四角色、375／1280 深淺色。同步手冊、Q&A、DEMO；CI Docker timeout 依近期實際耗時設定。不新增 migration；後端受影響測試序列執行，完整 gate 交 CI。


### PR #1253 第 2 輪修正

協調者判斷，可推翻，非負責人裁定。報告提示的納入定義依 IP-R30，以各報告上次成功輸出的項目為準；加勾未重產或失敗仍提示新增項目，重存相同勾選、只改名稱或取消勾選不改變上次成功範圍，成功重產才更新。同步手冊、Q&A 與 DEMO；本輪不變更畫面元件或權限。

## 全部專案管理台（#1080、#1126 B）

本節是協調者的計畫調整，可推翻，非負責人裁定。生命週期基礎已隨 #1239 併入 main；本切片不包含 #1109 的刪除與移出。

- 查核模組提供 `GET /admin/dashboard/console`，單次回傳同範圍概況及專案／經理／人員分頁；任務、計畫、經理分別在 SQL 彙總後連接，避免多對多重複計數。查詢數以含 200 專案的測試驗證，不逐案取數。
- 沿用核可原型的三檢視、七天停滯與草稿／空計畫待派出口徑。工作量與逾期採 #1239：已結案仍計工作量、逾期與歷史完成數；封存預設排除。明確選封存時僅清單各列可讀歷史完成數；概況一律排除封存，不開例外。
- 排序支援異常種類數降序、名稱；同值用名稱與 ID 穩定續頁。人員異常排序依逾期任務與停滯任務件數；單選異常晶片、名稱／代號搜尋與生命週期共同篩選。這些 API 細節為協調者判斷，可推翻。
- 經理彙總以每位啟用中經理計入所負責專案；無啟用經理獨立成組。多經理專案會在不同群組出現，提示不可加總；查看負責專案再走同一份受限專案分頁。
- 頁名固定「全部專案」，共用 PageHeader、inline 檢視／範圍、概況單一分格加異常列，對應 #1126 B。原型以新增專案為頁級操作，取代重複管理入口；Admin 與成員按名稱進完整專案頁，非成員進進度摘要與任務清單。建立時指定他人為經理的純管理者亦導向安全摘要。
- 生命週期使用 #1239 既有確認／revision API；補指定使用現有候選與 manager-assignment API，不擴張成員或人員查詢權。沒有新增稽核事件或 migration。
- 驗收：API 最小投影、撤權、狀態／邊界、多人歸屬、多經理、穩定分頁、200 專案查詢；前端晚回應與分頁重試；Chrome 真後端登入至管理／新增／恢復流程，375／1280 淺深色及 360 無橫捲。

整合驗收追加：#1239 的生命週期確認框以 passive effect 設定取消焦點，完整前端測試實際觀察到 DOM 已出現而焦點尚在 body。只將該筆正向焦點斷言改為等待實際 toHaveFocus 條件，保留產品同步焦點、連按防護及其他斷言，不調高 timeout；以獨立程序連跑及完整前端 gate 複驗。

ADM-R57 的既有查核逾期明細保留在未封存專案的展開列，直接沿用最小投影與分頁元件，不新增 Plan 詳情讀取權。

#1239 更新至 310b1e5 後同步：結案仍納入工作量、逾期、停滯與待派出，只有封存排除；API 測試與既有摘要比對避免漂移。「專案狀態」的非成員確認連結改連最小任務清單；一般專案頁保留原進度入口。Chrome 第一案指定他人為經理，使操作者在結案／封存／恢復全程保持非成員；所有對應口徑與文件以這一版取代前述舊說明。

權限責任邊界整合：保留既有 ROLE_COLUMN_READERS 防線，不新增例外。經理名單、彙總及成員保護共用 permissions 的唯讀查詢母體（啟用且已完成邀請），專案入口只使用 calculate_effective_access 的有效權限快照。以原契約測試 RED→GREEN 與 pending_invitation／ready 案例驗證，沒有下放角色矩陣判斷。

## #1242 R1：管理台審查修正

9則inline各以回歸測試先重現；修正人員母體、固定晶片口徑、啟用成員、完成分母與長條、穩定概況／焦點、具名真實結果及保留載入頁、返回來源、網址篩選與經理標示、非成員建案一次性回饋。追加NUL／游標422、共用無經理母體、摘要重試、指定停用原因與跨公司非阻擋提醒。刪除未路由的ProjectProgressDashboard、樣式與專屬測試，移除我的專案重複管理入口；既有仍有路由及建立／修改返回依賴的ProjectsPage不當作死程式刪除，亦不加舊網址轉址。

概況一律排除封存並遵循ADM-R62；異常晶片只篩清單。最後動靜以現場開始／完成／結果更新時間彙總，不含內容。依人員、經理列無公司欄，不做原地展開，晶片維持單選。重跑受影響後端、完整前端、真後端Chrome及375／1280深淺色；另定位生命週期腳本間歇逾時，保留正常路徑時序與失敗後證據。

生命週期走查只在失敗後保存頁面、任務API回應、畫面與前後端log，成功路徑不新增回應監聽，避免診斷改變時序；保留原正向斷言與timeout，另以故意缺少任務的fixture驗證擷取管線。

## #1242 R2：管理台審查修正

本節是協調者的計畫調整，可推翻，非負責人裁定。

- 返回來源（全部專案、專案管理）屬於跨頁籤保留的導覽欄位；各頁清除一次性狀態時只清自己的欄位，頁內導覽與取消連結也帶著來源，由 `routeOrigin` 統一處理。
- 管理台搜尋框用元件內即時值，停止輸入約 0.3 秒且不在輸入法組字時才寫進網址；返回、重整、外部改網址或切換檢視時，再由網址同步回輸入框。
- 專案狀態選「已封存」時清掉異常篩選，網址同時帶兩者時忽略異常。網址只存經理識別碼，名稱由已載入的資料取得，不再接受網址上的名稱。
- 游標排序值超出資料庫整數範圍或含不成對代理字元回 422。清單載入失敗不顯示篩選數。刪除只剩測試在用的舊儀表板 API 函式。

T25 驗收接點：`ProjectCompanies` 元件、`projectCompaniesApi`、概況唯讀與修改頁編輯、離頁保護、409 草稿保留；公司刪除預覽 `project_company_count` 以不同專案計。後端契約與同交易／並行證據見 #922；真後端 Chrome 深淺色 375／1280 與 360px 溢出、鍵盤走查另留報告，未跑不得列 PASS。

#923 R1：專案資料與相關公司分卡、各自儲存；五角色各自搜尋，Enter 不儲存，候選縮小前確認並在儲存後重查。失敗依角色就近提示，每次被公司草稿阻擋均重新揭露。雙區草稿及角色確認期間受保護；封存唯讀，結案可設定公司。375／1280 深淺色與真後端流程留驗收證據。
