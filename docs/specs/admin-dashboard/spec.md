# 管理後台（admin-dashboard）

**代碼**：`ADM`　**Phase**：P5　**狀態**：草稿
**前置規格**：`inspection-planning`、`authentication`、`audit-log`、`domain-model`；四固定角色與三管理權依 #1071（domain-model DOM-R19～DOM-R22、DOM-R92；authentication AUT-R19～AUT-R22、AUT-R50）
**引用意圖**：[PR-03](../../intents/02-principles.md#pr-03)、[PR-08](../../intents/02-principles.md#pr-08)、[KD-13](../../intents/03-decisions-and-stack.md#kd-13)、[KD-24](../../intents/03-decisions-and-stack.md#kd-24)、[KD-49](../../intents/03-decisions-and-stack.md#kd-49)、[KD-66](../../intents/03-decisions-and-stack.md#kd-66)、[KD-69](../../intents/03-decisions-and-stack.md#kd-69)、[04-glossary](../../intents/04-glossary.md)
**待決接點**：ProjectCompany GET／PUT／候選 API 精確角色門檻、承接工項情境必填與封存專案範本讀取細節依各條標示「待決（負責人）」。落點已依 #1071 多重角色登入裁定同步至意圖與本規格，不再待決。P1 導覽、P2 人員／公司、P3 固定角色、P4 摘要與生命週期分期依 #1089。

## 目的

提供專案與任務工作台、人員與公司管理、專案成員固定角色管理及唯讀稽核查詢。跨專案管理者只能看跨專案摘要與明確列出的任務清單；全域管理權不授予專案內容權限。Dashboard 是管理工具，不是正式交付物；正式報告仍由 `report-delivery` 負責（依據：[01-overview.md](../../intents/01-overview.md#查核生命週期)，架構基準 §20.1、§20.22）。

## 範圍

**包含**：

- 管理後台唯讀總覽及 Dashboard 查詢 API：今日工作量、完成數、完成率、專案進度、工程師工作量。
- 依會員範圍呈現我的專案；Admin 或跨專案管理權可進全部專案摘要，但不因此取得專案內容。
- 工程師工作量並列「派給誰」的待辦數與「誰查的」實際完成數；任務候選、我的任務與查核執行涵蓋查核人員以上，任務規劃／指派由工程師以上操作。
- 專案進度區段：專案內依任務狀態篩選的進度清單、待重查入口與唯讀任務詳情（[#452](https://github.com/speko-tw/inspect-flow/issues/452)）；與上方 Dashboard 是不同畫面與口徑，不共用數字。
- Admin 專用、唯讀的稽核紀錄查詢頁與 API，依專案、操作者、時間、動作類型篩選並分頁。
- P2 人員與公司管理：單頁新增人員、一般 User／Company CRUD；只有 Admin 可授予／收回三種全域管理權。CompanyContact 不是登入帳號；承接工項為可清空純文字。Admin 獨享 Admin 身分、臨時密碼重設與操作紀錄。
- 專案清單與首頁摘要顯示 DOM-R77 的成員數；成員列表依 `is_active` 標示已停用帳號，不依舊到期日另行停用或扣除成員數。非 Admin「我的專案」不增加成員數或搜尋。
- 已有簡便版管理功能維持由 0.2.x 規格負責；本規格承接進階管理畫面及搜尋、分頁、批次能力（依 #259 裁定與既有規格）。

**不包含**（注明移到哪份規格，或屬於哪一條非目標）：

- 建立、派出、取消、恢復或封存 Plan／Task 的操作，屬 `inspection-planning` 與現場工作流程；本規格只讀取並呈現其資料（#363）。
- 完成查核所需的證據或影像編修，屬 `field-evidence`；完成數與完成率在 0.5.x 依 Task 狀態計算，0.7.x 完成驗證上線後改採伺服器驗證完成，維持相同指標（依 [KD-66](../../intents/03-decisions-and-stack.md#kd-66)）。
- 定義角色、權限資料模型或重新制定存取控制規則；模型由 `authentication`、`domain-model` 與 intents 負責，本規格只使用（#538）。
- 稽核事件寫入、保留與不可變更規則，屬 `audit-log`。
- 正式報告、報告範本及核發流程，屬 `report-delivery`。
- 全公司使用者／公司基本管理、基本角色與專案管理的 0.2.x 簡便功能；其已交付部分見 `domain-model`、`authentication` 及 #263、#265、#274、#275、#277。

### 0.2.x 現況與散落工作處置

以下依目前程式碼確認既有交付與缺口；「本規格」代表本規格涵蓋的新功能，不代表相關 API 已實作。

| 項目 | 0.2.x 現況（程式證據） | 處置 |
|---|---|---|
| 使用者基本管理 | `backend/app/api/v1/users.py` 提供列表、單筆、建立、修改、公司連結、Admin 與啟用狀態；`frontend/src/admin/UsersPage.tsx` 提供基本管理及搜尋、cursor 分頁 | 搜尋與 cursor 分頁已完成；基本 CRUD 沿用既有功能，批次啟用狀態仍由本規格處理 |
| 公司基本管理 | `backend/app/api/v1/companies.py` 提供列表、單筆、建立、修改、啟用狀態及停用前指定使用者；`frontend/src/admin/CompaniesPage.tsx` 提供影響確認、搜尋及 cursor 分頁 | 搜尋與 cursor 分頁已完成；既有單筆 CRUD 沿用，批次狀態操作仍由本規格處理 |
| Admin 為既有使用者重設臨時密碼 | `backend/app/api/v1/users.py` 目前僅在建立使用者時回傳臨時密碼，沒有既有使用者重設路由；`authentication` AUT-R36／AUT-R37 已定義共用入口與臨時密碼規則 | 本規格加入 Admin 重設端點及一次性顯示流程，呼叫 AUT-R36，不另定密碼機制 |
| 專案角色目錄 | 提供四個固定專案角色的唯讀目錄 | 不提供角色定義維護；成員角色變更依 ADM-R22、ADM-R34 |
| 專案與成員基本管理 | `backend/app/api/v1/projects.py`、`frontend/src/admin/projects/ProjectsPage.tsx`、`frontend/src/admin/projects/ProjectDetailPage.tsx` 提供專案及成員基本操作；專案角色指派沿用既有角色 API | 基本管理與列表搜尋／cursor 分頁已完成；成員批次指派／撤銷仍由本規格處理 |
| 全域管理權與專案成員管理 | Admin 管理三種全域管理權；專案經理或 Admin 管理專案成員角色 | 全域管理權變更依 ADM-R09、ADM-R10；成員操作依 ADM-R22、ADM-R34，並留稽核 |
| #286 專案成員數 | `domain-model` DOM-R77 已定義專案成員數口徑；列表與首頁摘要共用有效啟用成員計數 | 依 DOM-R77 顯示 API 回傳值；非 Admin「我的專案」不增加成員數或搜尋 |

## 使用情境

- 內勤人員開啟後台，依自己的專案權限查看工作量、完成情況及專案進度。
- 具跨專案管理權者查看限定摘要與任務明細，並比較各專案及工程師的進度與工作量。
- 內勤人員比較任務建議指派給誰與實際由誰完成查核，辨識代查情形。
- 內業人員在專案的進度區段依狀態篩選任務，從首頁數字或待重查入口找出需要處理的任務，點進唯讀詳情查看，要修改時再前往計畫與任務。
- Admin 在人員頁勾選／撤回三管理權；人員管理者管理一般 User／Company，Admin 專屬管理 Admin 身分、重設臨時密碼與操作紀錄；有「開設專案」權限的人開專案並自動成為成員。
- Admin 依專案、操作者、時間及動作類型查詢稽核紀錄；頁面不提供修改或刪除操作。

## 需求

P1 僅更新導覽名稱與入口並沿用既有授權；P2 人員／公司可獨立交付；P3 切換固定四角色與三種管理權；P4 提供跨專案摘要及專案生命週期管理，依 #1089 分期。除明確標為負責人裁定的項目外，呈現方式、批次操作及 API 路徑屬規格設計（非負責人裁定）。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| ADM-R01 | 後台**必須**提供唯讀總覽及查詢 API；Dashboard 不得包裝成正式報告或正式交付物 | 必須 | 0.5.x 雛形流程依負責人補充（[#107 留言](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977852498)）；Dashboard 不作正式交付物依 #375 與 [01-overview.md](../../intents/01-overview.md#查核生命週期)，屬範圍依據 |
| ADM-R02 | 今日工作量與「派給誰」**必須**只計非封存 Plan 下狀態為 `PENDING` 或 `IN_PROGRESS` 的 Task；不依日期篩選，排除 `DRAFT`、`CANCELLED` 及封存 Plan 下的 Task | 必須 | 負責人裁定（[#104 留言](https://github.com/speko-tw/inspect-flow/issues/104#issuecomment-5977711401)）；`inspection-planning`、`state-machines` |
| ADM-R03 | 完成數**必須**只計 `COMPLETED` Task；完成率**必須**為 `COMPLETED` 數 ÷ 同一查詢範圍內所有非取消且已派出的 Task 數（含 `PENDING`、`IN_PROGRESS`、`COMPLETED`）。分母為 0 時回傳 `0` | 必須 | 完成數與完成率 0.5.x 依 Task 狀態計算（依 [KD-66](../../intents/03-decisions-and-stack.md#kd-66) 與 #388）；公式為規格設計（非負責人裁定） |
| ADM-R04 | 專案進度**必須**按專案呈現已派出 Task 總數、完成數與完成率，使用 ADM-R03 口徑；封存 Plan 不排除在歷史完成數與分母之外 | 必須 | 功能範圍依 #375、#388；封存 Plan 的計算口徑為規格設計（非負責人裁定） |
| ADM-R05 | 工程師工作量**必須**分開呈現「派給誰」的 `PENDING`／`IN_PROGRESS` 數與「誰查的」依 `completed_by` 歸屬的 `COMPLETED` 數；不得混為單一數字。另應呈現由 `started_by` 歸屬的 `IN_PROGRESS` 開始者數；畫面欄名依序為「待開始」「進行中」「實際進行」「累計完成」，並說明各欄歸屬依據及數字可能重複、不得加總 | 必須／應 | 負責人裁定（[#107 留言](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977779246)）、[負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)（欄名與說明句）；額外開始者數為規格設計（非負責人裁定） |
| ADM-R06 | 跨專案總覽**必須**只供系統管理員或具跨專案管理權者使用；一般使用者只能看自己實際為 ProjectMember 的專案範圍。跨專案頁與 API 只回傳各專案數字、進度、異常及明確列出的任務清單；可見的任務欄位固定為任務清單、狀態、地點、建議指派四項白名單，所有入口（總覽、任務明細頁、API）一致，**不得**回傳照片、查核結果或正式報告，照片與結果的下載另行檢查權限；要讀取專案內容仍須具該專案成員身分與固定角色能力。另依 #778 負責人裁定得讀取 ADM-R59 明訂的計畫層逾期投影，任務欄位白名單不變；不得因此讀取 Plan 詳情。此管理權本身不得用來修改專案一般資料或查核內容；已裁定的專案生命週期操作另依本規格與 domain-model 的生命週期條文授權。只有 Admin 能授予或收回此管理權。專案進度與任務明細由查核模組提供唯讀查詢，專案模組不直接讀查核資料表（DOM-R60）。狀態含只供提醒的 plan_archived，建議指派含 is_active，均依 IP-R12 區分仍可執行與歷史任務，不擴大照片、結果或修改權限。 | 必須 | #1071；ADM-R59；report-delivery；四項白名單與原唯讀查詢邊界沿用 #538、#778 |
| ADM-R07 | 只有 Admin **得**進入稽核查詢頁及呼叫查詢 API；介面唯讀，不新增、修改或刪除紀錄 | 必須 | 負責人裁定（[#107 留言](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977843511)）；[KD-24](../../intents/03-decisions-and-stack.md#kd-24)、ALG-R04 |
| ADM-R08 | 稽核查詢**必須**支援專案、操作者、時間範圍、事件類型篩選與穩定 cursor 分頁；沿用 `audit-log` 定義的事件及欄位 | 必須 | 負責人裁定選 C（[#107 留言](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977843511)）；欄位及 cursor 契約沿用 [audit-log](../audit-log/spec.md) 與 [KD-13](../../intents/03-decisions-and-stack.md#kd-13) |
| ADM-R09 | 人員管理權持有人與 Admin 可管理一般人員、公司及公司聯絡窗口；只有 Admin 可逐人授予／收回人員管理、跨專案管理、範本管理三種全域管理權及設定／修改 `is_admin`。表單變更先保留為草稿，明確儲存才送出；不得自我授權，也不得由專案角色推導管理權。候選及名冊資料採必要最小欄位，不向專案名冊提供 email／phone。 | 必須 | #1071；ADM-R46 |
| ADM-R10 | 只有 Admin 可授予／收回三種管理權或變更 Admin 身分；操作前必須呈現目標與後果並明確確認，取消不得送出。以白話名稱呈現，不顯示舊權限代碼、委派者或組合來源。結果與錯誤顯示在目標人員旁，失敗保留草稿並可重試；成功變更才寫稽核。專案角色調整／移出依 ADM-R22，不由全域管理權推得。 | 必須 | PR-18；#1071；ADM-R09、ADM-R34、ADM-R46 |
| ADM-R11 | 範本管理權是逐人授予的管理能力，不是專案固定角色，也不等同範本讀取或套用能力。範本導覽與操作資格依 template-system；只有具範本管理權者可進入該管理功能，單純持有人員管理權不得讀取範本來源或操作範本。舊 `template_admin` 遷移與模板資料讀取依 template-system 規格；此條不建立新使用者角色。 | 必須 | [#1071](https://github.com/speko-tw/inspect-flow/issues/1071)；template-system |
| ADM-R12 | 專案清單與專案首頁摘要**必須**顯示 API 提供的 `member_count`，依 DOM-R77 計算啟用成員；不得由 UI 推算或以假值替代。成員詳情**必須**保留原始 `is_active`，停用帳號顯示「已停用」並採灰階；不依內外部旗標或舊到期日改變有效狀態與成員數 | 必須 | [DOM-R77](../domain-model/spec.md#project-members)、[#286](https://github.com/speko-tw/inspect-flow/issues/286)、[變更規則](../README.md#change) |
| ADM-R13 | 已交付的 0.2.x 基本管理不得重做；本規格**必須**補使用者／公司搜尋、cursor 分頁、批次啟用狀態、專案搜尋／分頁、成員批次指派／撤銷及 Admin 為既有使用者設定臨時密碼 | 必須 | 基本功能與進階功能分工依 #259、[authentication](../authentication/spec.md#範圍)、[domain-model](../domain-model/spec.md#範圍)；批次操作與既有使用者臨時密碼端點屬規格設計（非負責人裁定） |
| ADM-R14 | 0.5.x 主要流程**應**涵蓋派出 Task、現場查看／開始 Task、後台查看進度與工作量；0.5.x 不提供現場完成 Task，因此完成數、完成率及「誰查的」得為 0；示範資料建議含 `COMPLETED` Task | 應 | 主要流程依負責人補充（[#107 留言](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977852498)），Field 尚不能完成依負責人裁定（[#104 留言](https://github.com/speko-tw/inspect-flow/issues/104#issuecomment-5977711401)）；seed 建議依 #381，非負責人裁定 |
| ADM-R15 | 新帳號建立成功後，前端**必須**導到帳號詳情並顯示帳號與只存在記憶體的臨時密碼；既有帳號重設臨時密碼仍在獨立結果畫面顯示，提供複製操作，說明離開後無法再次查看且首次登入必須變更密碼。從結果畫面前往帳號清單、查看帳號或執行其他站內導覽（含建立後帳號詳情的導覽、連結、返回及瀏覽器上一頁）前，**必須**先詢問「臨時密碼抄下了嗎？」；選擇留在頁面時，保留可見的帳號與臨時密碼及目前的錯誤／重試狀態；選擇離開時才清除畫面中的臨時密碼並執行原導覽，之後不得再次取得該密碼。指派／收回管理者、停用與啟用帳號、重設臨時密碼前，**必須**在該帳號列顯示說明對象及後果的頁內確認，取消不得送出請求；顏色與按鈕規則依 ADM-R37、ADM-R38，已停用帳號的啟用確認內容（列出將恢復的內容並勾選）依 ADM-R33，不在此重複。單筆與批次停用確認均顯示「停用 N 個帳號？」標題；對象以「要停用的帳號：」獨立列出，與四項後果分開。 | 必須 | 負責人直接指示（[#430](https://github.com/speko-tw/inspect-flow/issues/430)，2026-10-04 核可範圍）；臨時密碼僅顯示一次依 AUT-R36；結果畫面、訊息與轉場細節屬規格設計（非負責人裁定）；離頁確認（負責人指示，W-P2，[#499](https://github.com/speko-tw/inspect-flow/issues/499#issuecomment-6250057864)）；啟用帳號的確認步驟由 v0.3.1 修正（[#527](https://github.com/speko-tw/inspect-flow/issues/527)）補上；維護者決定（#619，2026-10-16）；畫面用詞依負責人裁定（[#704](https://github.com/speko-tw/inspect-flow/issues/704)，2026-10-18)；帳號清單路徑依 #705／ADM-R50 |
| ADM-R16 | 專案管理介面**必須**提供專案首頁，以專案代號及名稱識別專案；首頁依 workflow summary 的 `primary_step` 顯示唯一主要下一步及前往連結，沒有待處理步驟時顯示「追蹤進度」；關鍵數字呈現成員、查核項目、草稿任務、已派出未完成及待重查，其中任務相關的數字在可進入進度區段時可點，帶入進度區段的對應篩選（ADM-R43）；非成員跨專案摘要依 ADM-R06 欄位白名單呈現；不得由跨專案摘要進入照片、查核結果或報告 | 必須 | 範圍變更（負責人指示，#447）；欄位與顯示細節為規格設計（非負責人裁定）；數字可點屬 #452 的範圍變更（負責人核可 #445 原型方案 A），見 ADM-R43 |
| ADM-R17 | 專案首頁**必須**提供「概況、進度、報告、查核計畫、查核項目、成員」區段導覽，與 ADM-R28 一致；全部成員可讀名冊基本資料（姓名、公司、固定角色；不含 email／phone）；只有專案經理或系統管理員可加入、調整、移出或轉移成員。其餘區段依固定角色讀取能力顯示；查核人員以上（含工程師、經理）可執行查核，工程師以上可規劃／派出。分區操作依原路徑與 IP-R10 保留，由查核計畫區段提供入口；全域管理權不授予非成員專案區段內容。桌機以**頂部分頁籤**呈現區段導覽（取代左側選單；頁籤列在標題列下、與內容之間 1px 細線，可帶數量），各頁以麵包屑（含前往專案清單的連結）取代獨立的「返回專案清單」連結；手機版仍以「區段選單」抽屜呈現（現行入口不變），觸控目標至少 44px、可用鍵盤操作，當前區段使用 `aria-current`；專案各區段共用一個頁面 `<h1>` 和一個麵包屑，區段標題使用 `<h2>` | 必須 | ADM-R43、ADM-R44；#1071；#1089；UDS-R19；桌機與手機互動依 #1003、PR-19 |
| ADM-R18 | 專案查核人員以上（含專案工程師、專案經理）均屬任務指派候選，可在「我的任務」看到被指派任務，並進入及完成查核；工程師與經理均可執行查核。建立任務指派、規劃／派出及調整指派的操作者須為工程師以上。登入落點依 ADM-R23 固定優先序；候選／任務入口資格不改變優先序，也不授予指派操作權。無查核人員角色的工程師落在「我的任務」且零待辦時，提供「前往我的專案」空狀態連結；這不表示工程師不能查核。 | 必須 | #1071；#1089；[落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) |
| ADM-R19 | 專案列表**必須**提供「開啟專案」連結；建立專案成功後**必須**導向該專案首頁；若 API 回傳專案代號重複警告，首頁**必須**顯示仍已儲存的可關閉警告 | 必須 | 範圍變更（負責人指示，#447）；導向與警告呈現方式為規格設計（非負責人裁定）；警告語意依 DOM-R42 |
| ADM-R20 | 專案成員加入或角色調整必須指定一個 DOM-R19 固定角色；同一人在同一專案只能有一個角色。空角色輸入依 domain-model 的欄位驗證回 422 且資料不變。不得以全域管理權或自訂權限集合替代專案角色。 | 必須 | #1071；domain-model DOM-R19、R25、R70 |
| ADM-R21 | 成員表單必須讓操作者為每位新成員選擇一個固定角色；未選人或未選角色時，錯誤顯示在該欄位下方並把焦點移到第一個有錯的欄位，已選的人與角色保留；伺服器回成員管理專用錯誤碼時同樣對應到角色欄或使用者欄，不只顯示通用錯誤。角色名稱以白話說明其逐層包含能力，不顯示權限碼或可編輯權限清單；原摘要、展開互動與無障礙名稱依 UDS 與表單契約保留。 | 必須 | #1071；原型互動依 #496；PR-19 |
| ADM-R22 | 成員清單**必須**以卡片列出全體專案成員的姓名、公司與單一固定角色；不得在名冊顯示 email 或 phone。角色修改使用獨立畫面，僅專案經理或系統管理員可加入、調整、移出或轉移成員；一人同一專案只能有一個固定角色。保留原卡片版型、無角色舊資料提示、未儲存變更取消確認、卡片內移出確認、附近顯示操作結果與錯誤並於下次操作前清除；360px 觸控目標至少 44px，並可鍵盤操作（Esc 取消確認）。經理轉移、最後一位經理保護依 domain-model。 | 必須 | #1071；#1089；[PR-19](../../intents/02-principles.md#pr-19) |
| ADM-R23 | 登入、`/` 與成功變更密碼後，先遵守強制變更密碼及同帳號、安全路徑、仍有權的深連結回返，再依[登入落點優先序表](#landing-priority)由上往下取第一個符合者。優先序固定，不依待辦數變動；不記住上次頁面、不提供使用者自選首頁。角色判斷計入封存專案會員；「恰一個」須以完整本人會員專案集合排除封存後計數，不只算 PM 專案、不計非會員的可管理專案、不以未取完分頁推定；清單取不到或唯一性不明時留在我的專案。切換帳號清除前帳號的回返路徑、專案清單與落點判斷，舊請求晚到不得改變新帳號落點。P1 只改導覽並沿用原授權，例外是先修正範本先於人員與公司的落點順序（#1078）；P3 改用專案固定角色判斷 PM，不沿用 `can_manage_project_planning_or_members`；專案封存上線時 `/me/projects` 帶生命週期狀態。落點與頁籤可見性不授予額外權限。 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689)；#1089；AUT-R08、AUT-R30、AUT-R52 |
| ADM-R24 | 「我的專案」**必須**只列登入者實際具有 ProjectMember 身分且可讀取的專案，沿用 `GET /me/projects` 的會員範圍；系統管理員固定保留該入口，沒有成員身分時回傳空列表並顯示空狀態及「前往全部專案」。跨專案管理權不擴張此列表；全部專案摘要依 ADM-R06 獨立授權。保留會員專案卡片版型、唯讀與可編輯內容依實際固定角色、無專案時顯示下一步說明。ADM-R23 的角色判斷須保留封存專案會員身分；唯一使用中專案必須取完整會員集合、排除封存，不能只算 PM 專案或未取完分頁。清單失敗或唯一性未確定時停在我的專案，不猜專案 ID。封存功能上線時會員專案 API 提供生命週期狀態。 | 必須 | #1071 A3；[落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689)；domain-model `GET /me/projects` 契約 |
| ADM-R25 | 任何「無權限」畫面**必須**有出路：提供依權限落點的「前往全部專案／我的專案／我的任務」連結，頂端列右上角個人選單提供「設定、支援、登出」；專案頁底部的返回與「專案不屬內業」導向一律走 ADM-R23 落點，不形成迴圈。登入落點依 ADM-R23 的完整優先序，不能只以某一專案角色推定；專案內容仍依實際固定角色讀取。非 Admin 的專案頁**必須**有頂端列（帳號名稱、「我的專案」及個人選單「設定、支援、登出」）。一般與強制變更密碼均在 `/settings`，頁面**必須**提供依 ADM-R23 落點的返回連結。查核人員以上且同時具專案成員身分的帳號，任務頁頂端列**必須**有「我的專案」入口至 `/projects`；現場加唯讀專案存取權限時，登入落點依 ADM-R23，專案卡片只提供唯讀檢視。「我的專案」入口對所有人固定可用；Admin 無 membership 時仍顯示空列表；，沒有可讀專案時顯示空狀態或依固定角色落點導回（ADM-R24）。專案區段導覽**必須**依 ADM-R17 顯示正式區段；「分區」與「進度」都是正式區段（進度依 ADM-R43、ADM-R44）。專案首頁的「追蹤進度」與待重查步驟（`complete_reinspection`）連到進度區段（待重查帶入 `?status=reinspection`）；沒有該任務內容區段讀取能力時改連其可讀工作區，再沒有可讀區段就只顯示文字、不給連結；草稿待派出步驟仍連到「計畫與任務」。不存在的 UI 網址（包含舊 `/admin/...`、`/field/...`、`/change-password`）**必須**顯示 404 並附「回首頁」連結，且不得轉址；API 路徑不受此規則影響。找不到與無權限的分界如下：<br>1. 帶 id 的頁面（專案、查核項目、現場任務），id 格式不對（HTTP 422）或不存在（404），**必須**顯示找不到並附「回首頁」。<br>2. 專案底下不存在的子路徑同樣顯示找不到。<br>3. 無權限頁只用在確實存在、但使用者沒有權限的頁面：後端回 403 的頁面；不具相應管理權者開管理頁；沒有範本管理權限的人開 `/templates`。<br>4. 例外一：非管理者查格式正確但不存在的專案，後端回 403（避免洩漏專案是否存在），顯示無權限頁。<br>5. 管理者專用或範本頁的路徑授權範圍依 ADM-R50 | 必須 | 範圍變更（負責人指示，[#480](https://github.com/speko-tw/inspect-flow/issues/480#issuecomment-6013263124)）；細節為規格設計（非負責人裁定）；進度區段改為正式區段與首頁連結改指向進度，屬 #452 的範圍變更（負責人核可 #445 原型方案 A）；Field 與唯讀專案存取權限可並存及其唯讀行為依 #565；路徑與 404 規則依 #705／ADM-R50；[PR-10](../../intents/02-principles.md#pr-10)、ADM-R23、ADM-R24 |
| ADM-R26 | 成員區段必須使用專案範圍候選 API，不依賴全域 `/users`、`/roles`，兩者仍依各自全域管理資格授權；候選限啟用、非系統帳號且尚未加入目標專案的人員，搜尋依帳號或姓名，附名冊所需的公司名稱，不回 email、phone、模組狀態或內外部旗標。角色選項僅列四個固定角色名稱與白話說明。加入、角色調整、移出與經理轉移僅專案經理或 Admin 可操作；單人同專案只指派一個角色，不能改自己或一般移出／降級其他經理。候選使用者可用 `q` 依帳號名稱或姓名搜尋，每位附 `company_name`；不新增 migration。成員管理專用錯誤須對應到角色欄或使用者欄，不只顯示通用錯誤；不得放寬全域 `/users`、`/roles` 的讀取權限。前端成員區段的成員列表、候選使用者、角色（與 Admin 的專案基本資料）各自呼叫、各自處理錯誤：任何一支失敗只在該區塊顯示原因與「重新載入」，其餘區塊與成員操作照常；專案不存在（404 或 422）才整頁顯示找不到。必選單一角色、白話說明、新增與修改分開、移出確認、360px 與 44px 規則全部保留。任務指派候選、我的任務及執行查核資格依 ADM-R18，與成員管理資格分開。 | 必須 | #1071；ADM-R18；原型互動依 #481 |
| ADM-R27 | 所有專案成員可讀名冊；沒有專案經理／Admin 權限者不得看到加入、修改、移出或轉移操作，直接呼叫寫入端點由伺服器拒絕。`GET /projects/{id}/members` 依共同名冊欄位白名單回傳姓名、公司及固定角色，不回 email／phone。保留 403 無權頁、404／422 路由區分與每區塊載入錯誤行為。 | 必須 | [#1071](https://github.com/speko-tw/inspect-flow/issues/1071)；ADM-R22、ADM-R34 |
| ADM-R28 | 管理頁與現場頁的入口名稱**必須**統一：全站導覽名稱固定為「全部專案、我的任務、我的專案、範本、人員與公司、操作紀錄」；專案導覽固定為「概況、進度、報告、查核計畫、查核項目、成員」。角色入口與登入落點依 ADM-R23、ADM-R50。畫面文案**必須**是白話中文，不得出現 Snapshot、Task 等英文術語。操作成功後**必須**在該操作所屬的區塊旁顯示簡短提示（`role="status"`，沿用既有提示樣式，下一次操作就清掉舊提示）：非管理者套用範本後導回專案首頁要顯示提示；「分區」區段的新增與改名分區、刪除分區（刪除前先在該列原地確認，依 ADM-R37、ADM-R38），以及計畫與任務頁的建立與改名計畫、封存與取消封存、建立任務、修改地點與建議指派、修改草稿任務的查核項目、派出、刪除草稿、取消、恢復，都要有提示。修改專案查核項目的儲存確認依受影響任務狀態分兩種說法：只有草稿任務受影響時，說明草稿會直接更新為新內容，只有一個「確認儲存」，不問是否重新查核（前端送出 `reinspect: true`，依 IP-R04 在同一 Task 內套用新標準並更新 Snapshot，不保留作廢歷史、不改狀態、不建立新 Task、不標待重查；稽核與變更紀錄的 `reinspection_required` 因此記為 true；後端只要有任務使用此項目就要求帶這個欄位，選「不要」時才依 IP-R13 鎖定結構；送出前先重新讀取任務，若已有任務被派出就停下並請使用者重新選擇）；有已派出任務受影響時，才讓使用者選「要，用新標準重新查核」或「不要，只更正文字與標準值」，每個選項旁用一句白話說明後果，重新查核的選擇在儲存確認框內，未選擇時確認鈕停用；純改名（只有標題變更）的例外依 IP-R22 預設「不要」，其他內容修改仍須明確選擇。建立任務時的查核項目清單**不得**顯示各範本自己的項次編號（跨範本會重複或跳號）。任務以名稱（IP-R17）為標題：新增任務表單**必須**有「任務名稱」欄並依 IP-R17 帶入預設名稱，使用者手動改過後，改勾選或分區不得覆蓋；計畫頁的任務標題與派出、取消、刪除確認文字使用任務名稱，任務卡與派出、刪除確認仍**必須**列出查核項目；每筆可修改的任務提供「修改名稱」原地表單，沿用共用欄位樣式，支援取消與未儲存離開確認，成功後更新標題並顯示提示；名稱空白與伺服器名稱錯誤顯示在名稱欄旁並聚焦，改名表單須擋下輸入法選字中的 Enter。專案成員頁沒有任何可加入的人時，**必須**隱藏角色勾選與加入按鈕，只顯示說明。若 TPL-R09 待決的專案內直接存範本流程確認保留，成功後範本樹中目標系統的項目數**必須**重新載入。變更密碼頁**必須**事先顯示密碼規則（8～128 個字元，依 AUT-R04）。計畫與任務區段的新增任務及修改操作**必須**清楚分開；欄位伺服器錯誤**必須**顯示在對應欄位旁並聚焦第一個錯誤，包含 422 的欄位清單，以及業務專用錯誤碼：分區名稱重複（409）對應名稱欄，任務名稱無效對應任務名稱欄，任務的分區無效、指派人無效、缺查核項目、查核項目不屬於專案與地點無效（專用碼見後端錯誤碼定義，本表不重列）依表單對應分區、建議指派、查核項目與補充地點欄。派出受阻時**必須**列出未指派、缺少地點及未選查核項目等原因（沒有任何原因時不顯示清單），並連到對應欄位；缺查核項目的捷徑直接開啟該草稿任務的「修改查核項目」獨立表單頁（IP-R28）（IP-R20），不靠網址 hash；表單沿用新增任務的查核項目清單與「本計畫已有 N 筆任務」提示，沿用共用欄位樣式，支援取消與未儲存離開確認，伺服器錯誤顯示在查核項目欄旁並聚焦；計畫封存或畫面唯讀時只列原因，不提供捷徑與修改表單，也不顯示「修改查核項目」按鈕。派出前檢查只是畫面引導，不由後端強制（建議指派為非排他，IP-R05）。有未儲存變更離開時**必須**先確認：站內連結用頁內確認框（第一個按鈕「繼續編輯」、確認鈕「捨棄變更」，依 ADM-R15、ADM-R38），只有 hash 不同不算離開；上一頁／下一頁沿用瀏覽器原生確認，Data Router 以 `useBlocker` 攔截上一頁／下一頁，並在確認後繼續導覽；重新整理與關閉分頁只能用瀏覽器原生提示，這兩項是 ADM-R38 頁內確認的例外。操作確認及回饋的位置、入視窗與焦點依 UDS-R18：確認就近，成功在被修改區塊，錯誤與補救留在來源區塊；成功不自動消失，下一次相關操作或離開所屬頁面清除；導頁完成提示得沿用目的頁 flash。草稿查核項目選擇的既有任務清單必須縮排、保留段落間距並排除正在編輯的本筆草稿。 | 必須 | 必須；參照：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)；#1089；原畫面回饋規則 |
| ADM-R32 | 開設專案入口**必須**只提供給系統管理員或具跨專案管理權者。建立時必須指定一位專案經理（可為操作者本人）；既有沒有經理的專案補指定時，操作者不得將自己指定為經理。新增成功後依原路由規則導向新專案概況；Admin 不因建立專案自動成為成員。保留既有欄位、預設值、建立者角色（若來源欄位仍適用）的 UI 流程、成功提示與欄位錯誤處理；角色/權限能力不由跨專案管理權自動推得。API 權限與經理關係以 domain-model 為單一來源。 | 必須 | #1071；domain-model 專案建立與經理規則；#1089 |
| ADM-R33 | 帳號停用／啟用與名冊保留停用狀態標籤；停用與一般成員管理的未完成任務改派提醒不得構成額外阻擋。啟用前由 Admin 確認恢復的帳號／專案關係。人員停用前列未完成指派及專案責任提醒，並提供原授權的交接入口；停用保留成員身分，不用選項暗中移出。啟用只限未刪除者，沿當下固定角色與管理權；不恢復舊模組／委派清單。刪除依 ADM-R61：唯一 PM 須先轉移、清 company_id 及個資，歷史身分保留，已刪除不可啟用。普通停用仍依既有 Admin 保護，刪除不能以停用完成為由跳過 PM 交接。 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)；DOM-R10、R33、R67、R93 |
| ADM-R34 | 角色頁只讀列出四個固定角色：專案查閱人員、專案查核人員、專案工程師、專案經理；不得提供自訂角色 CRUD、可指派角色清單維護或外部旗標。名冊成員可查看姓名、公司與固定角色；成員新增、角色調整、移出及經理轉移僅專案經理或 Admin 可操作。不得修改自己的角色或一般移出／降級其他經理；經理責任以原子轉移流程交接並維持至少一位經理。跨公司提醒不得阻擋操作；搜尋輸入至少 2 字，候選清單最多 20 筆。保留欄位錯誤定位、就近回饋與確認互動。 | 必須 | #1071；domain-model；PR-19 |
| ADM-R35 | 人員新增**必須**採單頁表單，不再提供五職務新增精靈，也不得建立自訂職務、外部協作角色或可登入聯絡人。CompanyContact 是公司聯絡資料，不是 User，不能取得帳號、密碼或登入身分。公司頁不設 WorkCategory 列表；承接工項以純文字輸入、修改、清空及讀回（#1088），不新增保存空值拒絕門檻；必填情境仍標待決（負責人）。保留原帳號欄位驗證、搜尋分頁、載入／儲存錯誤、重設密碼結果頁與安全提示等非角色契約；一般人員與公司／聯絡窗口維護權依 ADM-R46。 | 必須 | #1071；[#1088](https://github.com/speko-tw/inspect-flow/issues/1088) |
| ADM-R36 | Admin 的人員或專案頁**必須**提供沒有專案經理的既有專案清單，顯示專案與成員數，並連到成員區段的指定經理流程；清單只給 Admin。建立新專案時必須指定經理（ADM-R32），本清單用於處理既有資料，不放寬新建條件。 | 必須 | domain-model 專案經理不變式；ADM-R32 |
| ADM-R37 | **危險操作的顏色**：只有「立即拿掉他人權限或讓他人手上的工作失效」（收回管理者、停用使用者／公司、移出成員、取消任務、重設臨時密碼），或「無法復原」（刪除、捨棄未儲存內容）的最終確認鈕用紅色（`btn-danger`），例如收回管理者、停用使用者、停用公司、重設臨時密碼、刪除角色、刪除分區、移出成員、捨棄未儲存內容、取消任務、刪除範本；授予、恢復或一般確認（例如指派管理者、啟用使用者、派出、封存、恢復、修改角色）用一般主色（`btn-primary`）。紅色（`btn-danger` 實心紅）只留給確認框內的最終確認；觸發確認的危險按鈕（例如「刪除」「停用」「重設臨時密碼」）統一為**外框紅**（2px 紅框、紅字，與 ADM-R55 的停用觸發鈕一致），一般確認（指派管理者、啟用、封存等）的觸發鈕不用外框紅；每個區塊最多一個主要按鈕。觸發樣式、確認鈕色、後果與安全鈕的完整對照以 UDS-R26 的危險操作矩陣為準，本條清單是其子集，不得以「可恢復即紅色」之類的單軸規則取代 | 必須 | v0.3.1 修正（[#500](https://github.com/speko-tw/inspect-flow/issues/500)、[#510](https://github.com/speko-tw/inspect-flow/pull/510)）已實作並定案的畫面規則，規格同步（[#533](https://github.com/speko-tw/inspect-flow/issues/533)）；清單與文字為規格設計（非負責人裁定）；觸發鈕統一外框紅依 UDS-R23、R26（#1003，協調者整理，負責人可推翻） |
| ADM-R38 | **確認框**：按鈕順序固定為［取消］［確認］，取消一律叫「取消」；開啟時焦點在「取消」；內容含必選項或長清單的確認（例如專案項目修改頁的「儲存前確認」）與計畫頁的 modal，焦點放在標題。按 Esc 等同取消且不送出請求。捨棄未儲存內容的確認沿用 ADM-R15 的用語，第一個按鈕統一叫「繼續編輯」（例如專案成員的未儲存確認），不再使用「保留編輯」。**取消任務的確認框是唯一例外**：確認鈕叫「取消任務」，安全鈕叫「保留任務」，避免「取消」同詞反義；其餘確認框的退出鈕一律叫「取消」。在表單其他欄位按 Enter 不得啟動危險操作，輸入法組字中的 Enter 不送出（UDS-R26）。只有計畫頁的確認框（含取消任務）使用蓋住整頁的 modal，頁面其餘部分不可操作；其餘確認框一律在觸發處原地展開，不蓋住整頁。專案新增或修改頁取消／儲存後，焦點必須移到目的頁標題；修改頁的返回目的及新增成功導向依 ADM-R54。 | 必須 | v0.3.1 修正（[#500](https://github.com/speko-tw/inspect-flow/issues/500)、[#510](https://github.com/speko-tw/inspect-flow/pull/510)）已實作並定案的畫面規則，規格同步（[#533](https://github.com/speko-tw/inspect-flow/issues/533)）；清單與文字為規格設計（非負責人裁定） |
| ADM-R39 | **狀態標籤顏色**：同一個狀態詞在任何畫面都是同一個顏色：待開始（`PENDING`）黃、進行中（`IN_PROGRESS`）藍、已完成（`COMPLETED`）綠；草稿（`DRAFT`）、已取消（`CANCELLED`）、已封存（`ARCHIVED`）、停用（`INACTIVE`）為灰；啟用（`ACTIVE`）為綠。紅色目前沒有狀態使用，保留給之後的失敗或逾期 | 必須 | v0.3.1 修正（[#500](https://github.com/speko-tw/inspect-flow/issues/500)、[#510](https://github.com/speko-tw/inspect-flow/pull/510)）已實作並定案的畫面規則，規格同步（[#533](https://github.com/speko-tw/inspect-flow/issues/533)）；清單與文字為規格設計（非負責人裁定）；啟用為綠依實作對照表（`frontend/src/ui/statusBadge.ts`）；現場頁同一份對照見 `field-ui` FUI-R13 |
| ADM-R40 | **開案欄位**：新增專案表單**必須**把「本公司在這個案子的角色」放在表單最上面，選項取自唯讀端點 `GET /api/v1/project-company-roles`（DOM-R76，後端角色登記表，不在畫面寫死），預設選取「承攬施工方」，旁邊註明「會決定報表種類」，並提示「同工地的另一種角色請另開專案」。送出時前端**必須**明確送出選取值（`company_role`），不依賴後端的預設值（DOM-R76） | 必須 | 負責人裁定（[#559 六題裁定](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093033801)、[#559 專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)，2026-10-10）：必填、預設承攬施工方、欄位放最上面、「會決定報表種類」與「同工地的另一種角色請另開專案」兩句提示；其餘版面與「前端明確送出」為規格設計（非負責人裁定） |
| ADM-R41 | **顯示本公司角色**：專案首頁**必須**顯示本公司角色（文字標籤），資料取自專案流程摘要 `GET /projects/{project_id}/workflow-summary` 的 `project.company_role`（IP-R30（流程摘要）），不另呼叫專案詳情端點；文字標籤由唯讀端點 `GET /api/v1/project-company-roles` 的角色清單對應，清單載入失敗或沒有該值時顯示角色值本身，不擋住首頁。報表預覽也**必須**顯示本公司角色，版面隨報表規格（`report-delivery`，0.8.x），本規格不定義 | 必須 | 負責人裁定（[#559 六題裁定](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093033801)、[#559 專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)，2026-10-10）：專案頁與報表預覽都要顯示本公司角色；資料來源選擇（擴充 workflow summary）為規格設計（非負責人裁定） |
| ADM-R42 | **改本公司角色**：專案設定畫面對專案工程師、專案經理與系統管理者（Admin）顯示修改入口，其他成員唯讀顯示。修改前**必須**先跳確認框（依 ADM-R37、ADM-R38；一般主色），寫明「之後新建的任務改為新的檢查層級，已建立的任務與已產生的報表維持原樣」，並要求填寫原因（必填，去除前後空白後 1～256 字元）；取消不得送出請求；缺原因時在欄旁顯示錯誤並擋下。目前角色從專案流程摘要的 `project.company_role` 讀取（ADM-R41）；專案修改的角色門檻依 domain-model DOM-R40～R44。後端的錯誤依 DOM-R76 對應 | 必須 | 負責人裁定（[#559 六題裁定](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093033801)、[#559 專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)，2026-10-10）：開案後可改、限具「調整專案」權限者與系統管理者、改的時候跳確認框說明影響、寫稽核（舊值、新值、原因）；「原因必填」與確認框文字為規格設計（非負責人裁定） |
| ADM-R43 | 專案進度區段**必須**提供：(1) 入口與權限：區段導覽的「進度」依同專案固定角色之讀取能力顯示（ADM-R17），路由為 `/admin/projects/:projectId/progress`；(2) 七個篩選：全部、草稿、待開始、進行中、已完成、已取消、待重查，分別對應 `GET /api/v1/projects/{project_id}/inspection-tasks` 的 `status`（五種狀態）與 `needs_reinspection=true`（待重查），「全部」不帶參數（IP-R18）；「待重查」的定義與 IP-R30（流程摘要）的 `pending_reinspection_task_count` 相同（至少一個項目待重查、狀態 `PENDING` 或 `IN_PROGRESS`、Plan 未封存）；(3) 每個篩選旁的數字直接取自 workflow summary 的 `task_counts` 與 `pending_reinspection_task_count`（首頁與進度區段同一份口徑），「全部」為五個狀態數的合計；這些是「各狀態的任務數」，包含封存 Plan 下的任務（待重查依其定義排除封存 Plan），與 ADM-R03 的完成數、完成率無關，兩邊數字不同是正常的，不得互相驗算也不得共用計算；進入區段與切換篩選時重新讀取摘要，摘要讀取失敗時只隱藏數字並在該處提供「重新載入」，篩選與清單照常；(4) 篩選寫在網址查詢參數 `status`：`DRAFT`、`PENDING`、`IN_PROGRESS`、`COMPLETED`、`CANCELLED`、`reinspection`，省略為全部，不認得的值當作全部、不顯示錯誤；重新整理、瀏覽器返回與前進都保留篩選；切換篩選時取代目前網址、不新增瀏覽紀錄，讓從詳情返回時回到同一個篩選；篩選項目是指向對應網址的連結，目前篩選帶 `aria-current="true"`，360px 時換行排列、不橫向捲動，觸控目標至少 44px；(5) 首頁關鍵數字（ADM-R16）的「草稿任務」「待重查」可點，分別帶入 `?status=DRAFT`、`?status=reinspection`；「已派出未完成」是待開始與進行中的合計，沒有對應的單一篩選，所以數字旁並列「待開始 a」「進行中 b」兩個連結，各帶 `?status=PENDING`、`?status=IN_PROGRESS`；可點的前提是 `task_counts_visible` 為 `true` 且具進度區段權限，否則數字照顯示但不可點（`task_counts_visible=false` 時維持 ADM-R16 的「無權查看任務」） | 必須 | 範圍變更（負責人核可 #445 原型方案 A，[#452](https://github.com/speko-tw/inspect-flow/issues/452)）：[#445 負責人指示](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988461779)、[原型核可](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988590932)（2026-10-05）；七個篩選、數字直接用摘要的口徑、網址查詢參數、首頁數字可點依原型與顧問建議；其餘細節為規格設計（非負責人裁定），包括「已派出未完成」並列兩個連結、不認得的網址值當作全部、切換篩選取代網址；[PR-19](../../intents/02-principles.md#pr-19) |
| ADM-R44 | 進度區段的清單與任務詳情：(1) **清單**桌機與 360px 都用卡片，不用橫向捲動的表格；已派出的任務依派出時間、草稿依建立時間，新到舊（IP-R18）；「載入更多」沿用 cursor，已載入的卡片不重排、不重複；每張卡顯示：任務名稱（取 Task 的 `name`，依 IP-R17 保存；查核項目仍在詳情顯示）、狀態標籤（顏色依 ADM-R39）、分區或補充地點（兩者皆有時並列，皆無顯示「未填地點」）、建議指派人（沒有顯示「未指派」）、所屬計畫名稱、待重查標記（任務符合 IP-R18 的待重查定義時顯示，由 `status`、`plan.archived` 與 `items[].needs_reinspection` 判定）、封存計畫標記（`plan.archived` 為 `true` 時顯示「計畫已封存」）；沒有任務時顯示「這個狀態目前沒有任務」（篩選為全部時改說明「還沒有任務，請到計畫與任務建立」，並在具該區段權限時附連結）；清單與「載入更多」失敗時，錯誤顯示在清單處並提供「重新載入」，已載入的卡片保留；(2) **詳情**點整張卡進全頁詳情 `/admin/projects/:projectId/progress/tasks/:taskId`（卡片是單一連結，可用鍵盤操作，觸控目標至少 44px），唯讀，資料取自 `GET /api/v1/inspection-tasks/{task_id}`（IP-R19）：狀態、所屬計畫（名稱與是否封存）、分區與補充地點、建議指派人、實際開始者與實際完成者（沒有時顯示「尚未開始」「尚未完成」）、派出時間（草稿顯示「尚未派出」）、各項目的名稱（取目前Snapshot）與是否待重查；詳情不提供修改、派出或取消操作，另提供「前往計畫與任務」連結到該專案的計畫與任務區段（依 ADM-R17 該區段可見才顯示）供修改；(3) **返回**：詳情頁的「返回進度」與瀏覽器返回，回到同一個篩選（網址）、同樣的已載入頁數與原來的捲動位置；(4) **找不到與無權限**：任務 id 格式不對（422）、不存在（404），或回應的 `project_id` 與網址的專案不同時，顯示找不到並附「回首頁」（ADM-R25），不顯示他專案的任務；非專案成員開啟內容頁時依實際角色回 403 並顯示無權限頁；(5) 頁面標題階層沿用 ADM-R17 | 必須 | 範圍變更（負責人核可 #445 原型方案 A，[#452](https://github.com/speko-tw/inspect-flow/issues/452)）：[#445 負責人指示](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988461779)、[原型核可](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988590932)（2026-10-05）：進度區段的卡片清單、全頁詳情與返回保留篩選；卡片欄位、排序、詳情欄位、空狀態與失敗畫面為規格設計（非負責人裁定）；待重查標記由前端依既有欄位判定，是為了不另增 Task 摘要欄位；[PR-19](../../intents/02-principles.md#pr-19) |
| ADM-R45 | Admin 唯讀診斷 API 必須以 `/auth/me` 與目標專案唯一固定角色為權威；只呈現三種全域管理權及專案固定角色所需能力，不計算多角色聯集、不顯示模組、委派、權限組合或舊權限來源。僅 Admin 可查詢；指定 `project_id` 時限定該 membership 範圍。保留端點既有回應結構、`allowed`、缺少條件欄位、錯誤格式、唯讀保證及停用目標行為。 | 必須 | #1071；authentication；domain-model；#702 原 API 契約 |
| ADM-R46 | 帳號／公司管理依三種全域管理權與 Admin 身分顯示入口：人員管理權可管理一般 User、Company、CompanyContact；只有 Admin 可授予／收回三種全域管理權及設定 Admin 身分、重設臨時密碼及讀取操作紀錄。CompanyContact 不是 User 且不能登入。固定四角色僅提供唯讀目錄；管理權不授予專案內容權。範本操作依 template-system；人員管理權不授予範本或專案來源內容。專案成員操作仍依專案經理／Admin 門檻。 | 必須 | #1071；#1088；ADM-R32；template-system |
| ADM-R47 | 全站管理介面**必須**讓主要動作清楚且只顯示有權使用的入口：右上角以有外框與箭頭的「姓名 ▾」按鈕開啟「設定、支援、登出」，按鈕提供 `aria-haspopup` 與 `aria-expanded`；帳號清單不重複顯示清單標題，無提醒資料時隱藏提醒，有資料時**必須自動顯示**在清單上方，以精簡摘要呈現，每組先列前 5 筆並提供「查看全部（N）」，含數量與查看連結，不得要求手動展開；清單只呈現姓名連結、帳號、公司、狀態及一句固定角色／管理權能力摘要，360px 使用卡片；新增人員採獨立單頁表單，可取消回清單，建立後導向帳號詳情並在詳情顯示臨時密碼與離頁確認，不提供五職務精靈。帳號詳情以姓名為標題、帳號名稱為副標，依 UDS-R23 分區：標題列右側為頁級次要動作「修改資料」「修改公司連結」；Admin 的管理權授予及帳號啟用是一般確認動作，放在內容區對應的管理權或狀態區塊；依各自操作資格顯示「停用帳號」「重設臨時密碼」「收回管理權」，各占「危險操作」區的一列（一行說明加一顆外框紅觸發鈕，不貼主要鈕），不得收進「更多」選單，停用在頁內確認；不再要求五顆同列與固定順序。「專案角色」頁只讀列出四固定角色與白話說明，不提供角色新增／編輯、新專案預設角色設定、模組面板、委派或權限組合入口；成員與管理權操作資格依 ADM-R22、ADM-R46。 | 必須 | #1071；負責人 G7 易用性修正與 #715；動作分區依 UDS-R23、#1003；ADM-R46、R50、R55、R56 |
| ADM-R48 | Admin 帳號詳情必須立即顯示白話的三種管理權、參與專案及其唯一固定角色；沒有專案時顯示空狀態，既有無角色資料依 domain-model 的舊資料處理契約提示。唯讀診斷另置於明確的檢查區，且不提供授權寫入入口。參與專案沿單次批次查詢端點，不逐專案查詢。不得提供舊委派開通、職務重套或權限組合操作。 | 必須 | #1071；ADM-R45；domain-model；原 G7 畫面裁定 |
| ADM-R49 | 任何身分**不得**看到實際權限不允許的寫入入口；專案唯讀角色不得看到寫入連結。專案首頁的下一步只在使用者有實際能力時顯示；主管任務清單與詳情使用允許欄位中的地點作標題，任何情況都不顯示 UUID（指派人姓名為空時顯示「未指派」、專案名稱取不到時顯示通用文字），也不顯示任務編號；非 Admin 畫面不得顯示「管理後台」。描述帳號與操作能力時只使用「帳號、專案、成員、角色、權限、任務」六個白話詞，不顯示內部權限實作術語。 | 必須 | #1071；[#713](https://github.com/speko-tw/inspect-flow/issues/713)；[KD-69](../../intents/03-decisions-and-stack.md#kd-69) |
| ADM-R50 | 本需求取代 ADM-R15、ADM-R23～R25、R28 中舊導覽與授權落點規則，但保留其路徑、404、原路徑回返安全、密碼記憶體保護與頁面互動契約。頁面仍使用 `/tasks(/:id)`、`/projects/...`、`/overview(/projects/:id(/tasks/:taskId))`、`/templates`、`/accounts(/:id)`、`/companies`、`/roles`、`/logs`、`/settings`；舊 `/admin/...`、`/field/...`、`/change-password` UI 網址仍 404、不轉址，API 路徑不變。P1 更新六項全站導覽名稱及入口，底層授權保持現行，另先修範本先於人員與公司的落點順序；P3 接入四固定角色與三管理權，以專案固定角色判斷 PM，不沿用 `can_manage_project_planning_or_members`。登入、根路徑、成功變更密碼及回返／切換帳號一律依 ADM-R23；恰一個使用中會員專案才依經理／全查閱分支直入概況／進度，無法確定唯一時留在我的專案。角色判斷仍計入封存專案會員；封存上線時 `/me/projects` 帶生命週期狀態。Admin 固定顯示「我的專案」，空清單含「前往全部專案」。人員與公司、操作紀錄、範本管理入口依各自能力顯示；管理權帳號功能入口與首頁落點分開判斷。`/projects` 僅本人會員範圍，Admin 無 membership 仍為空；`/overview` 跨專案摘要只供 Admin 或跨專案管理權，內容依 ADM-R06 白名單；`/tasks` 及任務入口依查核人員以上能力；`/templates` 依 TPL 規則，低角色隱藏入口不收回既有讀取能力；人員與公司頁依 ADM-R46，重設臨時密碼、Admin 身分操作與操作紀錄只限 Admin。 | 必須 | #1071 A1～A3；#1089；AUT-R08、AUT-R52；參照：ADM-R15、ADM-R23～R25、ADM-R28 |
| ADM-R51 | 總覽的任務資料**必須**只露出畫面上看得到的內容：工程師彙總的 `q` 只比對回應中的 `username` 與 `name_zh`，**不得**比對 email、工號、英文姓名等未顯示的欄位；專案任務清單與單筆任務明細**不得**包含 `DRAFT` 任務（草稿只給 IP-R09 定義的同專案有效工程師以上規劃能力者；現場查核角色不得藉總覽讀取草稿，與摘要計數及 IP-R09 一致），單筆查詢草稿任務回 404，`CANCELLED` 維持原行為。 | 必須 | 發版前安全性檢查（#711）；沿用 ADM-R06 白名單精神與 IP-R09，行為細節為規格設計（非負責人裁定） |
| ADM-R52 | 成員新增與角色修改**必須**使用獨立網址 `/projects/:projectId/members/new`、`/projects/:projectId/members/:userId/edit`；分區新增**必須**使用 `/projects/:projectId/zones/new`，分區改名維持清單列內編輯。清單入口使用上述網址，表單儲存或取消回到原成員清單或詳情；帳號詳情入口待後續提供。既非專案經理也非 Admin 的使用者 直接開成員寫入表單網址時不得看到表單，重新整理仍停留在對應表單網址；不提供舊表單網址的別名或轉址。候選或角色載入失敗須在對應表單就近提示並提供重試，使用者可返回清單；失敗不得遮蔽成員清單或改變其權限行為。 | 必須 | [負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308) |
| ADM-R53 | 計畫與任務區段**必須**依 IP-R27～R29 分離清單、詳情與獨立表單；計畫／任務改名留在各自詳情頁，取消原因維持確認框。任務列表以名稱連到任務詳情，派出阻擋捷徑導往該任務的獨立修改頁，不在清單堆疊多份表單；直接網址也依實際動作權限檢查。 | 必須 | [負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)；PR-19 |
| ADM-R54 | 專案新增與修改**必須**使用獨立網址 `/projects/new`、`/projects/:projectId/edit`；新增由 Admin 或具跨專案管理權者使用且建立時必須指定經理；修改由專案工程師以上或 Admin 使用，其他使用者直接開網址不得看到表單且重新整理仍停留原網址。欄位、預設值、建立者候選欄（如保留）、重複代號警告與既有 API 契約維持不變；修改只送有變動欄位，本公司業務角色變更仍依 ADM-R42 確認及填原因。修改儲存以取代歷史回到安全的原專案清單或首頁；修改取消也回到安全的原專案清單或首頁。新增成功以取代歷史導向專案首頁並顯示一次性成功提示。載入或儲存錯誤就近呈現，欄位錯誤定位且保留草稿；載入失敗可重試。專案清單沒有選取側欄，不新增 `selected` 查詢狀態；清單維持 ADM-R24 權限呈現，具專案修改權者可從專案首頁進入修改頁。 | 必須 | [負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308) |
| ADM-R55 | 角色與公司管理**必須**採清單 → 詳情 → 獨立表單：角色只提供唯讀固定四角色目錄 `/roles`，不得有新增／修改／刪除路由；公司使用 `/companies`、`/companies/new`、`/companies/:companyId`；公司及聯絡窗口 CRUD 由 Admin 或具人員管理權者使用，公司改名維持詳情頁原地編輯，不提供公司 edit 路由；報告用公司資料與 Logo 依 domain-model DOM-R80～R82（#873）於詳情頁另設獨立修改區塊，沿用 Admin 權限與表單、確認及未存提示。清單只導向唯讀詳情，角色頁不提供角色修改、刪除或新專案預設角色設定。新增與清單到詳情、詳情 BackLink 與詳情到修改頁使用一般導頁；只有離開表單的儲存、取消及刪除成功使用 replace，提供 BackLink，取消在主動作之前。公司搜尋條件放在 q 參數，返回清單仍保留；切換資源／路由重置草稿與操作狀態。角色唯讀目錄按頁面可見能力顯示；公司管理網址只允許 Admin 或具人員管理權者，無權者 403 顯示無權限頁；壞網址不得呼叫 API；載入失敗就近提示並可重試；欄位錯誤定位到對應欄位，保留公司資料欄位驗證、公司啟用／停用確認與錯誤定位。公司單筆與批次啟用／停用皆須確認，停用觸發鈕用外框紅，啟用觸發鈕用一般次按鈕，實心紅限危險操作確認框。按鈕沿用 UDS-R04／AC03。此條取代 ADM-R47 的角色新增展開區規則。 | 必須 | 範圍變更（負責人裁定，#534，2026-10-26）：角色與公司獨立頁面 — [負責人裁定](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)；[#635 分批定案](https://github.com/speko-tw/inspect-flow/issues/635#issuecomment-6410458831) |
| ADM-R56 | 新增人員表單**必須**使用獨立網址 `/accounts/new`，系統管理者或具人員管理權者可進入；`new` 不得當成帳號編號或送入帳號 API。採單頁人員表單，不提供五職務精靈；一般人員建立不要求指定專案，未選專案時不查詢專案預設角色，也不以沒有專案角色阻擋建立；進階設定僅在帳號詳情顯示；步驟與草稿只存在頁內記憶體，重新整理保持同一網址並回到未建立的第一步，不宣稱已建立。只有取消與建立成功使用 `replace`；清單入口、BackLink、清單到詳情及查看帳號使用一般導頁，取消及返回保留 `q` 搜尋；成功到新帳號詳情並把成功訊息捲入視窗，臨時密碼只存在記憶體，離頁保護沿用 ADM-R15。每頁恰好一個 h1；載入 403 顯示無權限頁；寫入 403 就近顯示錯誤並保留密碼與重試，選項載入失敗就近提示並可重試，壞帳號網址顯示 RouteNotFound 且不打 API，換路由重置草稿。取消位於主按鈕之前，按鈕沿用 UDS-R04／AC03。人員管理與一般人員及公司資料依人員管理權；三管理權授予／收回與管理 Admin 身分、重設臨時密碼及操作紀錄分別依 ADM-R09、ADM-R10、ADM-R46；臨時密碼重設與 Admin 身分改動只限 Admin。新帳號結果由詳情頁承接，依 ADM-R15／ADM-AC14；既有帳號重設密碼結果不變。 | 必須 | [負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)；#635 第 6 批；PR-19 |

### 查核逾期（#778）

| 編號 | 需求 | 等級 | 依據 |
|---|---|---|---|
| ADM-R57 | 總覽**必須**以 `Asia/Taipei` 當日判定查核逾期：有日期且日期早於當日，Plan 未完成、未封存、未取消。未派出 Task 也算未完成，取消 Task 不計未完成；零 Task 草稿仍屬未完成，全部取消或有效 Task 全完成不計。日期為今天或未來不逾期。未設日期數使用相同未完成、未封存、未取消範圍；不將空日期顯示為正常。 | 必須 | KD-74、#778；零 Task 與未設日期母體為沿用 IP-R06 的規格設計（非負責人裁定） |
| ADM-R58 | 總覽**必須**呈現逾期計畫數、「未設日期 N 個」及可展開逾期明細：計畫名、預定日、逾期天數、未完成 Task 件數（含未派出）及改期次數。改期次數依 ALG-R33 的成功變更事件計，不包含建立時設定；無變更不累加。淺色／深色與手機可讀，載入、失敗、空清單及分頁有明確回饋，切範圍立即隱藏舊資料。 | 必須 | #778；分頁與互動為規格設計（非負責人裁定） |
| ADM-R59 | `GET /api/v1/admin/dashboard/overdue-plans` **必須**沿用總覽授權：全域需 Admin 或跨專案管理權，指定專案請求仍限制於呼叫者實際成員範圍；非成員僅可讀全域摘要白名單，無權讀取照片、結果、報告或 Plan 詳情。既有 IP-R09 草稿讀取規則不變。回應為 `as_of_date`、完整範圍 `overdue_count`／`undated_count`、`items` 及 `next_cursor`；明細只投影 `plan_id`、`name`、`planned_completion_date`、`overdue_days`、`unfinished_task_count`、`reschedule_count`，不含照片、結果或任務草稿內容，也不授予 Plan 詳情／修改權。cursor 依建立時間與 UUID 升冪，limit 1～100、預設 50；無效參數 422、無權限或越權專案 403。每頁批次聚合 Task 與稽核，SQL 查詢數不得隨計畫數增加。 | 必須 | ADM-R06、KD-69、#778；API 及額外內業限制為協調者判斷／規格設計（非 #778 負責人裁定）；額外內業限制經本次工作單確認 |
| ADM-R60 | 專案設定的選填 ProjectCompany 區塊依 DOM-R84；GET／PUT／候選精確角色門檻仍待決，不沿用舊 project.update 當既定政策。一般公司入口供 Admin／人員管理權；非 Admin 新選候選仍限專案既有關係及本人可選公司；無候選可留空，報告欄位可另行覆寫；不以 client_name 建關係。新選／變更的公司須啟用且未刪除；整批 PUT 對未變的 (role_key, company_id) 不重做公司可選檢查，既有停用／已刪除引用須可原樣保存，不能為儲存其他角色而被迫移除。既有關係依狀態標「（已停用）」／「（已刪除）」，已刪除只讀必要公司資料、無窗口／恢復入口。UI 過濾不能取代伺服器端授權、集合 CAS、差異檢查與並行重驗；公司生命週期不擴張人員或專案權限，既有引用不等於可新增同公司到另一角色。刪除及 FK／revision／稽核依 DOM-R75／R84 已定，不再列待決。 | 必須；API 門檻待決 | #917；[公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)；DOM-R84 |


<a id="landing-priority"></a>
### 登入落點優先序（ADM-R23）

依[#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689)，以下由上往下取第一個符合者；每天相同，不依待辦數變動，頁籤排列不變。補充條件依 ADM-R23／R24，驗收依 ADM-AC67～AC74。

| 身分（由上往下比對） | 登入後落點 |
|---|---|
| 系統管理員，或有跨專案管理權 | 全部專案（Admin 的「我的專案」頁籤仍固定保留，A3） |
| 任一專案的固定角色為專案經理 | 我的專案；本人使用中會員專案恰一個時直接進該專案概況 |
| 無專案經理，但有工程師或查核人員角色 | 我的任務；零待辦也不改落點 |
| 專案角色皆為查閱（不論另有範本／人員管理） | 我的專案；恰一個使用中專案時直接進該專案進度 |
| 無專案角色，只有範本管理 | 範本 |
| 無專案角色，只有人員管理 | 人員與公司 |
| 無專案角色，同時有範本與人員管理 | 範本（與頁籤順序一致） |
| 都沒有 | 歡迎卡 |

### 公司與人員停用／刪除（P2）

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| ADM-R61 | 人員／公司詳情分開提供「停用」與「刪除」；刪除須先停用、輸入名稱，明示「既有工程紀錄仍保留」，不承諾所有資料消失。預覽呈現引用專案數、旗下人員／未完成指派及唯一 PM 等適用影響；公司仍有人員或人員仍為唯一 PM 時不能刪，須先處理人員／轉移。人員管理權只看引用數量，專案名稱／連結與工作內容另依既有授權，不能只前端隱藏而 API 洩漏。名稱／數量與條件提交時重驗。成功依 DOM-R75／R93 決定實體刪除或永久退場；停用可恢復，刪除無復原入口，已刪除公司從名錄候選移除但既有工程標已刪除。新增同名公司／相同廠商代碼時提示不釋放。清主檔與記稽核同交易，不複製手機／email／LINE 到刪除日誌，既有工程與當時姓名不變。 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)；KD-21；DOM-R75、R93 |

## 資料

本規格不新增領域實體。Task 狀態、`assignee_id`、`started_by`、`completed_by` 與 Plan 狀態沿用 [domain-model](../domain-model/spec.md)、[inspection-planning](../inspection-planning/spec.md) 與 [state-machines](../state-machines/spec.md)；稽核資料沿用 [audit-log](../audit-log/spec.md)。四個專案固定角色與三種全域管理權依 `domain-model`（DOM-R19～R22、R25、R91）及 `authentication`（AUT-R19～R22、R50～R52）；本規格不定義自訂角色、模組權限、委派或權限組合。

專案清單與首頁摘要的 `member_count` 依 `domain-model` DOM-R77 計算啟用成員。專案成員詳情保留原始 `is_active`；UI 對 `is_active=false` 顯示「已停用」並採灰階。P3 不以內外部旗標或舊到期日另算帳號有效狀態；若為 P1 相容保留 `is_effectively_active`，不得在 P3 將其作為另一個到期授權條件。

### 指標口徑

- **今日工作量／派給誰**：查詢時有效權限範圍內，Plan 非 `ARCHIVED` 且 Task 為 `PENDING` 或 `IN_PROGRESS` 的數量；不以日期過濾。取消與草稿不計。
- **完成數**：`COMPLETED` Task 數，按 `completed_by` 歸屬「誰查的」。0.5.x Field 尚不能完成 Task（#104），故正式串接尚無完成紀錄時數值為 0；驗收與示範資料必須透過 API／seed 準備已完成 Task，不得假設現場畫面能建立它。
- **完成率**：分子為 `COMPLETED` 數；分母為同範圍內 `PENDING`、`IN_PROGRESS`、`COMPLETED` 數。Task 所屬 Plan 為 `ARCHIVED` 時，不納入今日工作量，但仍納入歷史完成數及完成率。分母為 0 時回傳 0。
- **專案進度區段的數字**（ADM-R43）：取自 workflow summary 的 `task_counts` 與 `pending_reinspection_task_count`，是各狀態的任務數；包含草稿、已取消與封存 Plan 下的任務（待重查依其定義排除封存 Plan），不套用上列完成率公式，也不是今日工作量，兩處數字不同是正常的。
- **工程師彙總**：`assignee_id` 的進行中未完成數、`completed_by` 的完成數、`started_by` 的進行中數分開分組；一人可同時出現在不同欄位，三者不可相加當作互斥總人數。

上述完成率分母及封存 Plan 的歷史統計處理為規格設計（非負責人裁定）；若 #388 或正式前置規格後續有明確公式，依規格變更流程同步調整。


## 介面

本節列出具體 API 契約。`GET /api/v1/users`、`/api/v1/companies`、`/api/v1/projects` 依 #407 同 PR 範圍變更採用 cursor 回應；`authentication`／`domain-model` 介面同步列出契約。清單端點遵守 API-R08：`cursor` 是不透明字串，`limit` 預設 50、範圍 1–100，回應 `{items, next_cursor}`；排序鍵均含 UUID。這組 page-size 預設是規格設計，沿用既有 `GET /api/v1/roles` 慣例。所有端點使用 API-R01 前綴 `/api/v1`、API-R02 HTTP 狀態及 API-R05 錯誤 envelope；錯誤代碼由共用 ErrorCode 列舉提供，不在本規格另列代碼對照表。

| 方法與路徑 | 契約與回應 | 權限與錯誤 |
|---|---|---|
| `GET /api/v1/admin/dashboard/overdue-plans?project_id=&cursor=&limit=` | 依 ADM-R59 回傳臺灣判定日、完整範圍逾期與未設日期數，以及只含計畫白名單欄位的分頁明細 | 全域需看全部專案進度，指定專案另依 ADM-R59 檢查同專案內業操作權限及模組可使用；401／403／422 如 ADM-R59 |
| `GET /api/v1/admin/dashboard/summary?project_id=<uuid>` | 單一物件：`pending_count`、`in_progress_count`、`completed_count`、`completion_rate`；不分頁。指定時限單一專案；省略時依 Admin／跨專案管理權查核准摘要範圍 | Admin 或跨專案管理權；指定專案仍須同專案固定角色內容權限；401／403／越權或不存在專案均 403 |
| `GET /api/v1/admin/dashboard/projects?cursor=&limit=&q=` | `{items:[{project_id,name,pending_count,in_progress_count,completed_count,completion_denominator_count,completion_rate,member_count}],next_cursor}`；依 `(project.name,project.id)` 升冪；`q` 為名稱／代碼不分大小寫子字串；`member_count` 依 DOM-R77 | Admin 或跨專案管理權；只回摘要白名單；cursor／limit／q 無效 422 |
| `GET /api/v1/admin/dashboard/engineers?project_id=<uuid>&cursor=&limit=&q=` | `{items:[{user_id,username,name_zh,assigned_pending_count,assigned_in_progress_count,completed_by_count,started_in_progress_count}],next_cursor}`；依 `(username,user_id)` 升冪；`q` 只搜尋回應可見欄位 | Admin／跨專案管理權，或指定專案內具可讀摘要資格者；不得藉參數擴權；401／403／422 |
| `GET /api/v1/audit-logs?project_id=&actor_id=&from=&to=&event_type=&cursor=&limit=` | `{items:[既有 AuditLog 欄位],next_cursor}`；依 `(created_at,id)` 降冪；`from`／`to` 為 UTC ISO-8601，含起不含迄；多條件 AND 篩選；指定格式正確但不存在的 `project_id` 回 200 空頁 `{items:[],next_cursor:null}` | Admin；401 未登入、403 非 Admin；不存在專案為空結果而非權限錯誤；格式錯誤 422；只讀 |
| `GET /api/v1/users?q=&cursor=&limit=` | `{items:[既有 User 欄位],next_cursor}`；依 `(username,id)` 升冪；`q` 不分大小寫搜尋 username、姓名、email、employee number | Admin 或人員管理權；401／403／422；保留既有單筆及寫入端點 |
| `GET /api/v1/users/{user_id}` | 既有 User 欄位加上必填 `company_name`（字串或 `null`）；直接開啟詳情不依賴清單分頁或完整公司目錄 | Admin 或人員管理權；401／403；未知使用者 404 |
| `POST /api/v1/users:batch-active-status` | 本體 `{user_ids:[uuid],is_active:boolean}`；`user_ids` 最多 200 筆；停用不得含操作者本人；成功回 `{items:[User]}` 且整批原子提交；重複／空／未知 ID、停用最後一位 Admin 等驗證失敗時不改任何列；超限回 422 並指出欄位 | Admin 或人員管理權；401／403；輸入或管理規則違反 422，衝突依既有管理錯誤映射 409 |
| `POST /api/v1/users/{user_id}/temporary-password` | 空本體；經 AUT-R36 設定系統產生的臨時密碼並標 `must_change_password=true`；回 `{user_id,username,temporary_password,must_change_password:true}` 一次，回應設 `Cache-Control: no-store`；呼叫 AUT-R36 的工作階段撤銷、失敗計數重設與稽核行為 | Admin；401／403；未知使用者 404；不得重設自己、內建 `admin` 或外部身分帳號，回 422；成功後舊 session 失效 |
| `GET /api/v1/companies?q=&cursor=&limit=` | `{items:[既有 Company 欄位],next_cursor}`；依 `(name,id)` 升冪；`q` 不分大小寫搜尋名稱 | Admin；401／403／422 如上；保留既有單筆及寫入端點 |
| `POST /api/v1/companies:batch-status` | 本體 `{items:[{company_id,is_active,disable_user_ids:[uuid]}]}`；保留逐公司停用語意、200項上限、`disable_user_ids` 合計 200 人上限、欄位錯誤及整批原子提交；不得停用操作者本人；失敗時整批不變 | Admin 或人員管理權；401／403；未知 ID、重複項目或非該公司使用者回 422 |
| `GET /api/v1/projects?q=&cursor=&limit=` | `{items:[既有 Project 欄位,member_count],next_cursor}`；依 `(name,id)` 升冪；`q` 搜尋名稱／代碼；`member_count` 依 DOM-R77 | 會員專案使用 `GET /api/v1/me/projects`；全部專案摘要依 ADM-R06；基本欄位不得擴大為專案內容；401／403／422 |
| `GET /api/v1/projects/{project_id}/workflow-summary` | 依 IP-R30 回傳專案摘要、下一步、`primary_step`、任務數可見狀態及待派出草稿數；摘要只供入口顯示，不代替各 API 授權 | 依 IP-R30 與目標專案唯一固定角色；Admin 遵循系統管理例外 |
| `GET /api/v1/projects/{project_id}/inspection-tasks?status=&needs_reinspection=&cursor=&limit=` | 進度區段的任務清單（ADM-R43、ADM-R44）；契約、篩選、排序與新增欄位 `plan`、`item_summary` 見 `inspection-planning` IP-R18 | 專案查閱人員以上；DRAFT 另依 IP-R09；其餘權限與錯誤依 IP-R18 |
| `GET /api/v1/inspection-tasks/{task_id}` | 進度區段的任務詳情（ADM-R44）；回應另含 `plan`、`started_by_user`、`completed_by_user`，見 `inspection-planning` IP-R19 | 專案查閱人員以上；DRAFT 另依 IP-R09；其餘權限與錯誤依 `inspection-planning` |
| `GET /api/v1/projects/{project_id}/member-candidates?cursor=&limit=&q=` | `{items:[{id,username,name_zh,company_name}],next_cursor}`；限啟用、非系統且尚未加入此專案的人員，不限公司；`q` 搜尋帳號或姓名；依 `(username,id)` 升冪，`limit` 預設 50、範圍 1–100 | 專案經理或 Admin；401／403／專案不存在 404；無效 cursor 或 `limit` 422 |
| `GET /api/v1/projects/{project_id}/assignable-roles?cursor=&limit=` | `{items:[{id,name,description}],next_cursor}`；只列固定四角色，無權限碼、可指派旗標或外部旗標；依角色階序穩定排序，分頁同上 | 專案經理或 Admin；401／403／專案不存在 404；無效 cursor 或 `limit` 422 |
| `GET /api/v1/admin/projects/unmanaged?cursor=&limit=` | `{items:[{id,project_code,name,member_count}],next_cursor}`；列出沒有有效專案經理的既有專案，供 Admin 透過指定經理流程處理；`member_count` 依 DOM-R77 | 僅 Admin；401／403 |
| `GET /api/v1/users/{user_id}/deactivation-check`、`GET /api/v1/users/{user_id}/reactivation-preview`、`POST /api/v1/users/{user_id}:reactivate` | 停用前檢查回傳未完成任務與成員關係供提醒，不阻擋停用；重新啟用預覽列出帳號／專案關係及待確認項目；`:reactivate` 依 domain-model 帳號狀態契約處理既有 membership 與固定角色，不接受舊模組權限、委派或權限組合欄位；單一交易完成並沿用 `user.active_changed` 稽核 | Admin；401／403；未知使用者 404；無效或過期選項 422 |
| `POST /api/v1/projects/{project_id}/members:batch-roles` | 本體以 `{items:[{user_id,role_id}]}` 完整替換每位成員的單一固定角色；成功回 `{items:[既有 ProjectMember 欄位]}`；全批原子提交並保留最多 200 人上限、欄位錯誤與原子失敗行為 | 專案經理或 Admin；401／403；未知使用者／固定角色、重複使用者或跨專案成員、停用成員回 422；不得變更全域管理權 |
| `GET /api/v1/admin/dashboard/projects/{project_id}/tasks?cursor=&limit=` | `{items:[{task_id,status,location,suggested_assignee:{user_id,name_zh}|null}],next_cursor}`；依 `(created_at,task_id)` 升冪；欄位固定為這四項白名單（清單、狀態、地點、建議指派），唯讀，**不含**照片與查核結果，也不含 `DRAFT` 任務（ADM-R51）；由查核模組提供查詢，所有入口一致 | 專案模組「看全部專案進度」（不需查核模組「可使用」），或專案角色含「看專案進度與工作量」（另需查核模組「可使用」）；Admin 放行；401／403；不存在專案 403 |
| `GET /api/v1/users/{user_id}/participating-projects` | `{items:[{id,project_code,name,role:{id,name}}]}`；一次回傳帳號參與專案及每專案唯一固定角色；舊資料無角色時回 `role:null`；不得逐專案查詢 | 僅 Admin；401／403；未知帳號 404 |
| `GET /api/v1/users/{user_id}/effective-access?project_id=<uuid>` | Admin 唯讀回 `{user:{id,is_active,is_admin},management_grants:[...],project_role:{id,name}|null,diagnostics:[{action,allowed,missing_conditions}]}`；`project_id` 可省略；不回模組、委派、權限組合或權限碼來源；停用目標依既有查詢行為 | 僅 Admin；目標或指定專案不存在 404；未登入 401、非 Admin 403；格式錯誤 422 |

本節只凍結本規格所需的使用流程、HTTP 操作與錯誤邊界；四角色與管理權之來源及授權以 `domain-model`、`authentication` 為準。稽核查詢 API 實作須先同步 `audit-log` 的既定查詢契約。

## 驗收條件

ADM-AC50 是目前 UI 路由、登入落點及導覽權限的權威驗收；ADM-AC23～AC25 及其他較早 AC 中的舊路徑僅保留未受 #705 影響的權限與畫面斷言，路徑和落點以 ADM-R50／AC50 為準。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| ADM-AC01 | 有 `DRAFT`、`PENDING`、`IN_PROGRESS`、`COMPLETED`、`CANCELLED` Task，另有封存 Plan 下的未完成 Task，日期各異 | 查詢今日工作量 | 只計非封存 Plan 的 `PENDING`／`IN_PROGRESS`；草稿、取消、完成及封存 Plan Task 均排除，日期不影響結果 | ADM-R02 |
| ADM-AC02 | 專案含各狀態 Task，包括封存 Plan 下完成 Task | 查詢完成數與完成率 | 完成數僅為 `COMPLETED`；分母為所有非取消已派出狀態；封存 Plan 的完成項仍列入歷史完成數與分母；分母 0 時率為 0 | ADM-R03、ADM-R04 |
| ADM-AC03 | `PENDING`／`IN_PROGRESS` Task 有建議指派人；`IN_PROGRESS` 有開始者；`COMPLETED` 有實際完成者，且至少一筆由非指派人完成 | 查詢工程師彙總 | 三類數字各自歸屬 `assignee_id`、`started_by`、`completed_by`；畫面依序顯示「待開始」「進行中」「實際進行」「累計完成」，並說明前兩欄依建議指派人、第三欄依實際開始者、最後一欄為實際完成累計；同一 Task 可能重複計入、不得加總；Field 尚無完成資料時完成數可為 0 | ADM-R05、ADM-R14 |
| ADM-AC04 | 使用者只有部分專案權限 | 呼叫總覽並指定有權及無權 project_id | 可查有權專案；無權／不存在 project_id 都回 403，且不洩漏專案是否存在 | ADM-R06 |
| ADM-AC05 | Admin、具跨專案管理權者、具專案 membership 的各固定角色、無關聯專案的管理權者與一般使用者；另有封存及非封存任務 | 查全部專案摘要及明細，指定專案讀取內容，再嘗試照片、查核結果及修改；撤除管理權後重試 | Admin／跨專案管理權可讀摘要白名單與核准任務清單；單一專案內容依 membership 固定角色；全域管理權不授照片、結果、報告或專案修改；封存／草稿可見性依 ADM-R06、R51 與來源規格；權限撤除即拒絕 | ADM-R06、R51、R59 |
| ADM-AC06 | 非 Admin 或未登入者 | 開啟稽核頁並呼叫查詢 API | 未登入回 401、非 Admin 回 403，均不回稽核內容 | ADM-R07 |
| ADM-AC07 | 多專案、操作者、時間及事件類型的稽核資料；資料時間可能相同 | 組合篩選並跨 cursor 翻頁，另以不存在的合法 UUID 作 `project_id` 篩選 | 結果符合 AND 篩選、`(created_at,id)` 穩定排序且無重複遺漏；不存在 project_id 時仍回 200、`items: []`、`next_cursor: null`；GET 不改資料 | ADM-R07、ADM-R08 |
| ADM-AC08 | Admin、人員管理權者、跨專案管理權者、範本管理權者及無管理權者；一般使用者與四固定角色成員 | 以各身分進入人員／公司、全部專案、範本及操作紀錄功能；嘗試直接呼叫未授權端點 | 三管理權分別提供其管理入口且不授予專案內容權；只有 Admin 能管理 Admin 身分、重設臨時密碼、操作紀錄及授予／收回管理權；專案內容依 membership 角色；未授權端點 403；無模組授權、委派、權限組合介面 | ADM-R06、R09～R11、R46、R50 |
| ADM-AC09 | 專案列表及專案首頁摘要有不同成員數，含零成員專案；成員列表含啟用及停用帳號，含具有舊到期日期的啟用帳號 | 開啟清單與首頁、讀取成員 | 清單與摘要依 DOM-AC76 一致顯示 DOM-R77 計數；成員 API 保留原始 `is_active`；UI 對停用帳號標示「已停用」且採灰階，舊到期日期不得另行扣除啟用成員或阻止登入 | ADM-R12 |
| ADM-AC10 | 0.2.x 現有使用者、公司與專案資料 | 以搜尋、cursor 翻頁及批次操作管理 | 搜尋大小寫不敏感；跨頁無重複遺漏；任一批次項目失敗時整批資料不變；基本 CRUD 沿用已交付能力 | ADM-R13 |
| ADM-AC11 | 有既有使用者及符合 AUT-R36 的密碼服務 | Admin 取消與確認重設其臨時密碼（說明舊密碼與登入狀態失效及只顯示一次的新密碼），再嘗試取得第二次；在結果畫面透過連結、返回或其他站內導覽離開 | 僅成功回應顯示一次；標記臨時、舊 session 失效、登入失敗鎖定計數清除並寫既定稽核；離開前詢問「臨時密碼抄下了嗎？」選擇留在頁面時帳號、密碼及錯誤／重試狀態仍在，選擇離開才清除畫面密碼並繼續導覽；不可再次取得密碼 | ADM-R13、ADM-R15、AUT-R36、AUT-R37 |
| ADM-AC12 | 驗收資料由 API／seed 建立已完成 Task；0.5.x Field 使用者只能開始而不能完成 Task | 開啟後台試用流程 | 示範完成數、完成率及「誰查的」可由 seed 顯示；無完成紀錄時三者為 0；現場主要流程可從派出、查看／開始至後台監看 | ADM-R14 |
| ADM-AC13 | 各管理端點收到未登入、無權限、跨專案、無效 cursor／limit、未知 ID 請求 | 逐一呼叫 API | 一般專案受限端點依契約回 401／403／422／404 且不洩漏；Admin 稽核端點以不存在 project_id 篩選必須回 200 空頁；所有錯誤符合 API-R05 envelope | ADM-R06～ADM-R13 |
| ADM-AC14 | Admin 新增帳號或為既有帳號重設臨時密碼；使用者含管理者與啟用狀態；專案表單有未儲存變更。另備可單筆及批次停用的一般成員與最後管理成員。 | 建立帳號或重設密碼後，分別從建立後的帳號詳情及既有帳號密碼結果畫面嘗試用帳號清單／帳號詳情連結、返回及其他站內導覽離開；選擇留在頁面與確認離開；取消及確認管理者指派／收回、停用與啟用、重設臨時密碼；在新增／編輯模式間及不同專案間切換。分別觸發單筆與批次停用，核對數量標題、獨立帳號名單與四項後果。 | 兩種結果畫面都先詢問「臨時密碼抄下了嗎？」；留在頁面時帳號、可複製的臨時密碼及錯誤／重試狀態保留；確認離開後才清除畫面密碼並執行導覽，之後不能再次取得；未確認／取消時沒有寫入請求，確認後才送出且提示對象與後果；啟用的確認為一般主色，已停用者的啟用確認內容見 ADM-AC32；未儲存時可保留原表單，捨棄後才切換模式或專案；延遲 A 的儲存回應並切換至 B，A 成功後 B 仍開啟且草稿保留。停用確認有數量標題，名單與後果分區；單筆與批次一致。停用一般成員（非最後管理者）時也有其參與專案的任務改派連結；批次確認依帳號名單、專案警告、改派連結排列。 | ADM-R15、ADM-R33、AUT-R46 |
| ADM-AC15 | 專案摘要 `next_steps` 各代碼分別為主要待辦，另有 `primary_step=null` 的全完成摘要 | 開啟專案首頁 | 首頁以 API 的 `primary_step` 顯示正確白話文案與對應區段連結；全完成時顯示「追蹤進度」並連到進度區段（全部）；`complete_reinspection` 連到進度區段的 `?status=reinspection`；沒有進度區段權限時這兩者改連「計畫與任務」；不自行從單一計數推導主要步驟 | ADM-R16、ADM-R25 |
| ADM-AC16 | 專案摘要包含各項非零數字；另一摘要為 `task_counts_visible=false` 且固定 Task 計數為 0 | 開啟專案首頁 | 首頁顯示成員、查核項目、草稿、已派出未完成、待重查數；無任務讀取權限時顯示「無權查看任務」，不顯示任務的零值卡片；數字可點時帶入對應篩選（見 ADM-AC43） | ADM-R16、ADM-R43 |
| ADM-AC17 | 使用者位於專案首頁或任一專案區段；另有無權讀取各區段的成員情境 | 以桌面滑鼠、360px 觸控及鍵盤開啟與切換區段 | 桌面顯示頂部分頁籤（標題列下、帶數量）且沒有左側選單；手機以區段選單抽屜顯示；只顯示具讀取權限的區段；只有專案經理或 Admin 看到成員管理操作；連結可用鍵盤操作、觸控目標至少 44px，每個區段恰一個目前頁連結帶 `aria-current="page"`；頁面恰有一個 `<h1>` 與麵包屑 | ADM-R17、ADM-R22、ADM-R34 |
| ADM-AC18 | 專案查核人員、工程師、經理及唯讀查閱人員；工程師被指派一筆可執行任務 | 登入後檢查「我的任務」、可執行查核入口與專案唯讀區段；工程師開啟被指派任務並完成查核 | 查核人員以上（含工程師、經理）具任務候選、我的任務可見及執行查核資格；工程師可看到並完成被指派任務；指派、規劃與派出操作依工程師以上門檻；其他專案內容依固定角色 | ADM-R18 |
| ADM-AC19 | 專案列表有既有專案；Admin 建立新專案成功，包含 API 回傳重複代號警告 | 開啟專案清單或送出新增專案表單 | 每列「開啟專案」導向對應首頁；建立後直接導向新專案首頁，編輯既有專案仍留在清單；重複代號情況在首頁明示「仍已儲存」且警告可關閉 | ADM-R19、DOM-R42 |
| ADM-AC20 | 專案經理、Admin、四固定角色成員及尚未加入專案的啟用 User | 以授權成員管理者加入人員並指定一個固定角色；嘗試零角色、多角色、未授權寫入與修改自己 | 合法加入只寫入一個固定角色；零／多角色及違規操作回既有 422 欄位錯誤且資料不變；無權操作者 403；名冊欄位與 domain-model 契約一致 | ADM-R20、DOM-R25、DOM-R70 |
| ADM-AC21 | 專案經理、Admin 及一般成員；同專案四個固定角色 | 查看唯讀角色目錄及成員名冊，加入一名成員並為其指定一個角色；嘗試從介面或 API 建立自訂角色、改角色定義或變更角色能力 | 只顯示四個固定角色的白話說明，角色定義不可新增／修改／刪除；成員只持有一個固定角色；名冊不回 email／phone；錯誤依原欄位定位與回饋契約呈現 | ADM-R21、R22、R34 |
| ADM-AC22 | 專案有多位成員（含一位沒有角色的舊成員）；360px 與 1280px 視窗 | 開啟成員區段；修改角色（含取消全部角色、有未儲存變更時取消）；移出成員（取消、Esc、確認） | 成員以卡片呈現且無橫向捲動、觸控目標至少 44px；修改角色在獨立畫面，零角色擋下並在欄旁顯示錯誤；未儲存取消先確認；移出需確認，成功後顯示結果訊息且不殘留舊訊息；舊成員顯示「尚未指派角色」 | ADM-R22 |
| ADM-AC23 | Admin；四固定角色的單一與跨專案組合；三管理權的單獨及組合；無角色／無管理權者 | 逐一登入並覆蓋 ADM-R23 優先序表全部八列，再改變待辦數與重複登入 | 每次採由上往下第一個符合者；頁籤排列不變，不隨待辦數改落點；全查閱者不因另有範本／人員管理權而離開我的專案分支；沒有專案角色而同時有範本及人員管理者到範本；所有入口及內容仍各自授權 | ADM-R23～R25、R50 |
| ADM-AC24 | 有效會員、非會員跨專案管理權者、Admin 有／無會員、純管理權持有人；集合含使用中及封存會員專案 | 開啟我的專案與全部專案；分別回傳完整、未取完分頁、失敗的會員清單 | 我的專案僅回本人 ProjectMember 專案，不因管理權擴張；Admin 固定入口與空狀態不變；角色判斷計入封存會員，唯一性只計完整集合中的使用中會員，不計非會員可管理專案；不明／失敗留在我的專案；預設落點依 ADM-R23，不增加內容權限 | ADM-R24、R06、R23 |
| ADM-AC25 | 四固定角色、非成員、三種管理權持有人與 Admin 帳號各一；`/projects`、`/settings`、不存在的網址、無權限畫面；格式不對或不存在的專案與任務 id | 各角色從登入開始只靠點擊（不改網址）走：登入 → `/projects`（若有權）→ 專案 → 頂端列各項 → 個人選單「設定」→ `/settings` 個人設定頁返回；再登出；開專案無權限畫面及不存在網址；另直接輸入無權管理路由與舊 UI 網址 | 個人選單可用鍵盤操作且有「設定、支援、登出」；每一步都有可點出路，沒有迴圈；`/projects` 只列本人會員範圍；沒有專案時顯示 ADM-R24 空狀態；專案區段依 ADM-R17 的六項名稱及固定角色能力顯示，分區操作依 IP-R10 保留在查核計畫入口；首頁「追蹤進度」與待重查步驟指向進度區段（無進度權限時指向「計畫與任務」）；所有 404 頁的「回首頁」回到該角色落點；格式不對（422）的 id 顯示找不到，非管理者查格式正確但不存在的專案顯示無權限（後端 403、不洩漏存在性）；未授權的新路由顯示有出路的無權限頁，舊 `/admin/...`、`/field/...`、`/change-password` UI 網址回 404，不轉址；密碼設定一律在 `/settings` | ADM-R25、ADM-R50 |
| ADM-AC26 | 專案經理、Admin、查閱／查核人員、工程師及經理；候選包含不同公司、已停用與已加入者 | 查詢專案候選並分頁搜尋；以各角色檢查候選、我的任務、查核執行入口及成員管理操作 | 候選只含啟用且未加入者，欄位不含 email／phone、模組狀態或外部標籤；候選資格與操作權分離；候選、我的任務及查核入口涵蓋查核人員以上，工程師被指派後能在我的任務看到並完成查核；成員操作僅經理／Admin，規劃派出由工程師以上；保留分頁、載入錯誤與重試 | ADM-R18、R26、R27、R34、ADM-AC66 |
| ADM-AC27 | 四固定角色各一，另有範本管理權持有人；專案 P 有草稿任務、已派出任務；P 的成員候選已全部加入；範本庫有可套用的系統；直接存範本驗收須等 TPL-R09 待決流程確認保留 | 各角色從登入開始只靠點擊：看頂端列名稱；工程師以上套用範本、建分區與計畫、建立並派出任務、刪除草稿、取消、恢復；修改專案查核項目（只有草稿任務受影響、有已派出任務受影響各一次）；成員頁加完最後一人；在 TPL-R09 流程確認保留後另驗存為範本；開變更密碼頁 | 全站六項導覽名稱及專案六項導覽名稱依 ADM-R28；固定角色入口與落點依 ADM-R50，任務入口稱「我的任務」，不向無範本管理權者開管理操作；上述每個操作成功後在該區塊旁看到 `role="status"` 提示，下一次操作舊提示消失；只有草稿受影響時沒有重新查核選項、只有「確認儲存」，有已派出任務時兩個選項各附一句說明；畫面沒有 Snapshot、Task 等英文術語；建立任務的項目清單沒有項次編號；沒有候選人時成員頁只有說明，沒有角色勾選與加入按鈕；TPL-R09 流程確認保留後，存為範本成功才驗範本樹項目數增加；變更密碼頁顯示 8～128 個字元的規則；含非草稿時純改名依 IP-R22 預設不要，混合其他內容後未選不能存；只有草稿的改名同樣不問、送 true；確認與操作回饋依 UDS-AC17 於同一來源或被修改區塊可見；成功不搶焦點且持續顯示，非欄位錯誤就近聚焦，清單結果不帶進詳情或其他頁。修改草稿項目時，展開清單不含本筆草稿，與下一個選項有清楚間距。 | ADM-R28 |

| 編號 | Given | When | Then | 強度 | 依據 | 對應需求 |
|---|---|---|---|---|---|---|
| ADM-AC28 | 專案查閱人員、查核人員、工程師、經理及 Admin；Role API 已提供固定角色 | 開啟角色目錄、嘗試自訂新增／修改／刪除角色 | 只顯示固定四角色與說明；沒有自訂角色 CRUD、權限組合、白名單或外部旗標；嘗試寫入被拒絕 | 必須 |  #1071 | ADM-R34、ADM-R55 |
| ADM-AC29 | 一般 User 管理權者、Admin、一般使用者；三管理權狀態不同 | 開啟帳號詳情並嘗試管理帳號、管理權、Admin 身分、重設臨時密碼與操作紀錄 | 人員管理權可管理一般 User/Company；只有 Admin 可授予／收回三種全域管理權、設定／修改 Admin、重設密碼及讀操作紀錄；全程不可操作模組授權／委派 | 必須 |  #1071 | ADM-R09、ADM-R10、ADM-R46 |
| ADM-AC30 | 專案經理、Admin、一般 User 與 CompanyContact；CompanyContact 非登入資料 | 新增／修改人員與公司聯絡資料；檢查不同公司成員候選提醒 | CompanyContact 不產生帳號或密碼；跨公司成員提醒不阻擋；欄位與載入失敗仍在原表單就近呈現 | 必須 |  #1071；#1088 | ADM-R34、ADM-R35、ADM-R35、ADM-R60、DOM-R84 |
| ADM-AC31 | Admin、跨專案管理者；新專案候選經理及既有無經理專案 | 開設新專案指定自己／他人經理；為既有專案補經理；嘗試補指定自己 | 只有 Admin／跨專案管理者能開設；新建必須指定經理且可指定自己；舊專案補指定不得自任；其他欄位錯誤、重複代號提示及成功路由保留 | 必須 |  #1071；domain-model | ADM-R32、ADM-R36、ADM-R54 |
| ADM-AC32 | 停用成員、其唯一專案經理情境、Admin 啟用流程 | 停用前看提醒；從名冊檢查停用狀態；重新啟用並確認 | 提醒包含未完成任務改派且不阻擋；保留原成員與固定角色資料並顯示停用狀態；不恢復已移除的舊管理結構；membership 與固定角色依 domain-model；最後經理保護仍生效 | 必須 |  #1071；domain-model | ADM-R33、ADM-R22、ADM-R34 |
| ADM-AC33 | 經理、Admin、工程師及查核人員；兩公司成員與最後一位經理情境 | 查看名冊、搜尋、加入、修改角色、移出、轉移；直接呼叫未授權操作 | 名冊全員可讀姓名／公司／固定角色且不含 email/phone；經理／Admin 才可改；不得改自己或一般移出其他經理，轉移保護最後經理；公司提醒不阻擋 | 必須 |  #1071；使用者補充 | ADM-R22、ADM-R34 |
| ADM-AC34 | CompanyContact 與一般 User；人員管理權者及 Admin | 使用單頁表單新增人員、公司與聯絡窗口；嘗試給聯絡人密碼／登入 | 單頁新增人員取代五職務精靈；三種管理權僅 Admin 可授予／收回；CompanyContact 無登入身分；個人欄位驗證與附近錯誤提示保持 | 必須 |  #1071；#1088 | ADM-R35、ADM-R46、ADM-R56 |
| ADM-AC35 | 純文字承接工項、公司停用／刪除與既有 ProjectCompany 引用 | 輸入／清空承接工項，刪公司並保存未變引用 | 承接工項可清空、不設 WorkCategory；其必填與 API 精確角色門檻仍待決；公司停用／永久退場／零引用實體刪除依 DOM-R75，未變引用可存且標示正確，不因 FK 或整批 PUT 可選檢查誤擋 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)；#1088；DOM-R84 | ADM-R60、R61 |

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| ADM-AC36 | 帳號清單有已啟用與已停用的使用者、管理者與非管理者；角色頁有可刪除與可修改的角色 | 分別開啟指派管理者、收回管理者、停用使用者、啟用帳號、重設臨時密碼的確認，以及刪除角色、修改角色的確認 | 收回管理者、停用使用者、刪除角色、重設臨時密碼的確認鈕為紅色；指派管理者、啟用使用者、修改角色的確認鈕為一般主色；危險操作（收回管理者、停用、重設臨時密碼、刪除）的觸發按鈕為外框紅而非實心紅，一般確認的觸發按鈕不是外框紅 | ADM-R37 |
| ADM-AC37 | 同上；另有計畫頁的任務與專案新增或修改頁有未儲存變更 | 開啟各確認框，按 Esc，再開一次並用鍵盤操作；在計畫頁開啟取消任務確認；切換專案觸發未儲存確認 | 按鈕順序為［取消］［確認］，開啟時焦點在「取消」（專案項目修改頁的「儲存前確認」與計畫頁 modal 的焦點在標題），Esc 關閉且沒有送出請求；未儲存確認的第一個按鈕為「繼續編輯」；取消任務確認的安全鈕為「保留任務」、其餘確認框的退出鈕為「取消」；只有計畫頁的確認是蓋住整頁的 modal，其餘都在原地展開；專案新增或修改頁取消、捨棄或儲存後，鍵盤焦點落在目的頁標題。 | ADM-R38 |
| ADM-AC38 | 有草稿、待開始、進行中、已完成、已取消的任務，已封存的計畫，已啟用與已停用的使用者與公司；現場任務清單與詳情 | 檢視各清單與詳情的狀態標籤 | 顏色依 ADM-R39 的對照，同一狀態在管理頁與現場頁同色 | ADM-R39、FUI-R13 |
| ADM-AC39 | 具 `project.create` 的使用者與 Admin；角色登記表有 `contractor`、`supervisor` | 開啟新增專案表單；不改選項直接送出；改選「監造方」後送出 | 角色欄在表單最上面、預設「承攬施工方」、旁有「會決定報表種類」與「同工地的另一種角色請另開專案」；兩次送出的請求本體都明確含 `company_role`（`contractor`、`supervisor`），不靠後端預設；選項來自 `GET /api/v1/project-company-roles` | ADM-R40 |
| ADM-AC40 | 兩個專案：P1（`contractor`）、P2（`supervisor`）；專案流程摘要含 `project.company_role` | 開啟兩個專案首頁 | 首頁顯示「承攬施工方」「監造方」標籤；資料取自 workflow summary，沒有另外呼叫專案詳情端點；報表預覽的顯示隨 `report-delivery`，本 AC 不驗 | ADM-R41 |
| ADM-AC41 | 專案 P；具 `project.update` 的成員 M、沒有該權限的成員 V、Admin A | M 開專案設定，改角色後在確認框按取消、再改一次不填原因按確認、填原因按確認；V 與 A 各開專案設定 | 取消時沒有請求；缺原因在欄旁顯示錯誤且不送出；填原因確認後送出 `company_role` 與 `company_role_change_reason`；確認框為一般主色、［取消］［確認］、文字含「已建立的任務與已產生的報表維持原樣」；V 唯讀看到角色、沒有修改入口；A 可修改；程式改造完成前只有 A 看得到修改入口 | ADM-R42 |
| ADM-AC42 | 具／不具分區讀取權限的專案成員；專案含計畫、草稿任務、指派候選與查核項目 | 以 360px 與桌面寬度操作分區、計畫與任務；提交欄位錯誤；分別觸發未指派、缺地點、未選項目阻擋；在草稿中使用站內連結、Back、Forward 及重新整理離開 | 分區依權限顯示（具 `project_zone.read` 者顯示分區）、進度仍隱藏；刪除分區在該列原地確認且確認鈕為紅色；觸控目標至少 44px 且可鍵盤操作；新增與修改任務分開；伺服器錯誤（含分區名稱重複與任務業務碼）顯示在欄位旁且首錯聚焦；每個派出阻擋原因連到對應欄位，沒有原因時不顯示清單，封存或唯讀時沒有捷徑與修改表單；缺查核項目的草稿提供捷徑並開啟修改查核項目表單，可開啟、儲存與取消，取消與未儲存離開走同一套確認；封存或唯讀時沒有按鈕與表單；站內連結離開時出現頁內「繼續編輯／捨棄變更」確認框，繼續編輯時草稿與畫面不變，捨棄後才離開；Back／Forward 與重新整理維持瀏覽器原生確認 | ADM-R17、ADM-R25、ADM-R28、IP-R10、IP-R20 |
| ADM-AC43 | 專案有各狀態任務（草稿、待開始、進行中、已完成、已取消），含封存 Plan 下的任務，以及 `PENDING`／`IN_PROGRESS` 且有待重查項目的任務（其中一筆在封存 Plan 下）；使用者 U 為工程師、V 為查核人員、W 為查閱人員；三者都是本專案成員 | U 在首頁點「草稿任務」「待重查」與「已派出未完成」旁的「待開始」「進行中」；在進度區段逐一切換七個篩選；重新整理與瀏覽器返回；開 `?status=` 為不認得的值；載完各篩選所有頁並比對數字；V 與 W 開首頁與專案導覽 | 首頁連結帶入 `?status=DRAFT`、`reinspection`、`PENDING`、`IN_PROGRESS` 並顯示對應清單；七個篩選旁的數字等於 workflow summary 的 `task_counts` 與 `pending_reinspection_task_count`，「全部」為五個狀態數合計，載完的清單筆數各自等於該數字；「全部」與五個狀態篩選含封存 Plan 下的任務，待重查排除封存 Plan 的那一筆；網址帶 `status`，重新整理與返回都保留篩選，不認得的值視為全部且沒有錯誤；篩選項目是連結、目前項目 `aria-current="true"`，360px 換行且觸控目標至少 44px；數字與 Dashboard 的完成率互不驗算；U、V、W 均可看「進度」及非草稿任務；只有 U 依 IP-R09 可看草稿，V／W 的草稿計數為 0 且列表排除草稿；有權讀取的首頁數字可點；摘要讀取失敗時只有數字隱藏並有「重新載入」，清單照常 | ADM-R16、ADM-R17、ADM-R43 |
| ADM-AC44 | 同上的專案；任務有多項目與單一項目、有與沒有分區和補充地點、有與沒有建議指派、封存 Plan 與一筆待重查項目；超過一頁的任務；360px 與 1280px 視窗；另有格式不對、不存在與他專案的任務 id | 開進度區段看清單，載入更多；點卡片進詳情；點「前往計畫與任務」；從詳情用「返回進度」與瀏覽器返回；讓清單與載入更多各失敗一次；直接開三種不正常的任務 id；用鍵盤操作 | 清單是卡片、無橫向捲動，依派出時間（草稿依建立時間）新到舊，載入更多無重複遺漏；卡片顯示任務名稱（取 Task 的 `name`）、狀態標籤、地點、建議指派或「未指派」、計畫名稱、待重查與「計畫已封存」標記；點卡進 `/admin/projects/:projectId/progress/tasks/:taskId`，詳情唯讀並含狀態、計畫、地點、建議指派、實際開始與完成者（沒有時顯示「尚未開始」「尚未完成」）、派出時間、各項目與是否待重查，沒有任何修改操作；「前往計畫與任務」只在該區段可見時出現；返回後篩選、已載入頁數與捲動位置不變；失敗時錯誤在清單處並有「重新載入」，已載入卡片保留；格式不對、不存在與他專案的任務 id 都顯示找不到並附「回首頁」；觸控目標至少 44px、整張卡是單一連結且可用鍵盤操作 | ADM-R44、ADM-R25 |
| ADM-AC45 | 專案有分區與多筆查核項目；Plan 內有 `DRAFT` 任務 | 開新增任務表單，勾選單一項目與多個項目並選分區；手動改名後再改勾選；名稱留空送出；後端回名稱錯誤；對任務按「修改名稱」改名、取消、儲存；在名稱欄按輸入法選字用的 Enter | 名稱欄自動帶預設（單項「項目名稱－地點」，多項「首項名稱等 N 項－地點」，超過 128 字元截斷），手動改過後不被覆蓋；任務卡標題與派出、刪除確認文字使用名稱，仍列出查核項目；空白與後端名稱錯誤顯示在名稱欄旁並聚焦；修改名稱是原地表單，有改動時取消會先確認，儲存後標題更新並顯示提示；輸入法選字中的 Enter 不會送出 | ADM-R28、IP-R17 |

| ADM-AC46 | Admin A、一般 User U、固定角色成員 M、停用目標 D；合法及不存在目標 | 以 A 查人員及成員能力；M 嘗試跨專案診斷；查不存在 user/project | API 唯讀、內容只含三管理權與固定角色摘要；Admin 成功；非 Admin 403；不存在目標 404；既有錯誤與資料不變格式保持 | 必須 |  #702；#1071 | ADM-R45 |
| ADM-AC47 | Admin、跨專案管理權者、四固定角色成員及純人員／範本管理權帳號 | 讀取有效能力診斷並指定／省略 `project_id` | 僅 Admin 可查；回應只表達三種管理權與目標唯一固定角色能力，不回舊模組、委派或組合來源；跨專案管理權不擴張專案內容；`project_id` scope 僅限目標 membership | ADM-R45、R46 |
| ADM-AC48 | Admin、人員管理權者、四固定角色人員及 CompanyContact | 開帳號、人員、公司、角色頁並查看各項操作入口 | 人員管理權允許一般 User/Company CRUD；只有 Admin 可授予／收回三種全域管理權；固定角色唯讀；CompanyContact 不可登入；Admin 專屬管理 Admin／重設密碼／操作紀錄；不顯示模組、委派或組合畫面 | 必須 |  #704；#1071 | ADM-R09、R10、R34、R35、R46、R55 |
| ADM-AC49 | Admin、四固定角色、三種管理權持有人與一般使用者；各自有允許及拒絕的頁面 | 以滑鼠、鍵盤及 1280px／360px 淺深色檢視主導覽、帳號／公司、角色目錄、專案首頁及管理操作 | 只顯示有權入口；角色目錄只讀；人員管理權不授予專案內容；Admin 專屬操作正確；候選資格及執行查核涵蓋查核人員以上，工程師受指派可從我的任務完成查核；各區塊保留既有錯誤、焦點、回饋與手機版型 | ADM-R17、R18、R22、R34、R46～R50、ADM-AC66 |

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| ADM-AC50 | 四固定角色、三管理權與 Admin 的單一／組合；所有落點、允許／拒絕路徑與切換帳號情境 | 登入、開根路徑、直接開新舊 UI 網址，測一般／強制變更密碼與安全深連結，重複登入並切換帳號 | 落點符合 ADM-R23 與 ADM-AC67～AC74；頁籤可見性與預設落點不授權；Admin 的我的專案空狀態保留；未知／舊 UI 路徑仍 404，未授權頁仍有出路；專案內容依會員與固定角色。強制改密碼優先，同帳號安全且仍有權的深連結優先於表格；切換帳號不沿用舊路徑或舊清單，舊請求晚到不改新落點 | ADM-R23～R25、R50、AUT-R53 |
| ADM-AC51 | 專案含草稿、已派出及取消任務；帳號為 Admin、跨專案管理權者、專案成員或一般使用者 | 以各身份查詢 Dashboard 摘要、任務白名單與工程師彙總，並用 email／工號／英文姓名及可見姓名搜尋 | 摘要及任務清單欄位遵守 ADM-R06／R51；一般使用者不能跨 membership 查詢；搜尋只比對回應允許欄位；草稿依來源權限排除；不回照片、結果或報告 | ADM-R06、R51 |
| ADM-AC52 | 具成員管理權的專案成員與無此權限的專案使用者；專案有可加入的人員、既有成員與分區 | 從成員清單開加入表單並儲存；從成員列開角色修改、取消或儲存；直接開三種表單網址並重新整理；模擬候選／角色載入失敗及重試；從分區清單新增分區及原地重新命名 | 新增網址只顯示加入表單，儲存回成員清單且成功訊息緊鄰新增成員並在後續操作後消失；候選或角色失敗在表單就近提示、可重試或返回清單，成員清單仍可顯示；角色編輯網址只顯示角色表單，取消或儲存回原成員清單或詳情（帳號詳情入口待後續），恰好保留一個固定角色及欄位錯誤定位；分區新增網址只顯示新增表單，儲存回分區清單，改名仍在原列；重新整理維持表單路徑；無管理權限者直接開網址看不到表單；沒有舊網址別名或轉址 | ADM-R52、ADM-R17、ADM-R21、ADM-R22、ADM-R26、ADM-R27、IP-R10 |
| ADM-AC53 | 內業、唯讀成員與無權限者 | 操作計畫清單 → 詳情 → 新增與任務詳情 → 修改，並直接輸入網址 | 新網址可重新整理，返回層級正確；無權限無表單，封存唯讀；ADM-AC42 的欄旁錯誤、未儲存保護、派出與停用項目提示在獨立頁繼續成立 | ADM-R53、ADM-R28、IP-R27～R29 |
| ADM-AC54 | Admin、具跨專案管理權者、具專案工程師以上角色者與唯讀成員；既有專案 | 以 Admin／跨專案管理權者開新專案並指定經理；工程師以上修改既有專案；直接開網址、重新整理、送出錯誤欄位並返回 | 新建限 Admin／跨專案管理權，必須指定經理且可指定自己；修改限工程師以上／Admin；唯讀成員不可寫；保留欄位預設、payload、錯誤定位、草稿、公司角色確認、返回歷史與一次性提示 | ADM-R22、ADM-R24、ADM-R32、ADM-R36、ADM-R42、ADM-R54 |
| ADM-AC55 | Admin 與非 Admin；已有角色及公司 | 直接開新網址與重新整理，清單前往詳情，新增／修改後按上一頁，切換資源，搜尋後返回，模擬 403／404／422／載入失敗 | 只顯示對應頁面，無權限無表單；成功 replace 到詳情且訊息不重播，上一頁不回表單；取消與 BackLink 目的正確，搜尋保留；壞網址零 API，失敗可重試，欄位錯誤聚焦且草稿保留；確認前不寫入；1280 淺色與 360 深色無溢位，主按鈕至多一顆且至少 48px／700，實心紅只在確認框 | ADM-R55 |
| ADM-AC56 | 系統管理者、具人員管理權者及一般帳號；帳號清單已有搜尋條件 | 開 `/accounts/new`，未選專案建立一般人員、取消及返回；直接開網址並重新整理；模擬選項失敗、403 及壞網址 | Admin／人員管理權者可使用單頁新增；未選專案仍建立成功且不查詢預設角色；人員建立不要求專案；非授權帳號不可進入；`new` 不送入帳號 API；取消／建立成功導頁及搜尋、一次性密碼、離頁保護、載入／寫入錯誤、重試、單一 h1、按鈕尺寸等沿用原契約；不提供五職務精靈 | ADM-R56、R15、UDS-R04 |

### #778 查核逾期驗收

| 編號 | 條件與操作 | 預期結果 | 需求 |
|---|---|---|---|
| ADM-AC57 | 固定 UTC 時間跨臺灣午夜；昨日、今日、未來、空日期、零 Task、未派出、完成、全部取消與封存的 Plan | 嚴格早於臺灣當日才逾期；草稿阻止完成，未完成件數含未派出、不含取消；排除完成／取消／封存；未設日期數依相同母體。 | ADM-R57 |
| ADM-AC58 | Admin、跨專案管理權者、同專案固定角色成員、無權限者及越權專案；讀取逾期明細；查全域／指定專案分頁結果，嘗試讀照片、結果、報告、Plan 詳情與修改 | 全域摘要權限限 Admin／跨專案管理權；指定專案依 membership；回應欄位、完整計數及 cursor 符合 ADM-R59；無照片、結果、報告、草稿內容或修改能力；越權／無效參數拒絕 | ADM-R06、R59 |
| ADM-AC59 | 同頁一個與多個計畫；主管展開、續頁、失敗重試、切專案，手機與淺深色檢視 | 查詢探針非空且查詢數不隨資料增加；計數與明細均取伺服器，日期、天數、未完成件數、改期次數、空／載入／錯誤狀態可讀。 | ADM-R58、ADM-R59 |
| ADM-AC60 | 空集合、Admin 無公司、具／不具最終角色資格者；既有停用／刪除公司及新選不可用公司的案例；操作：保存未變角色、改其他角色、新增或替換公司，再繞 UI PUT 越權 ID | 未變引用原樣保存且正確標示停用／刪除；只對新增／變更公司驗啟用與未刪除，越權、不可選新值與 CAS 衝突拒絕且不部分保存；既有公司可供後續報告依 RPT-R09 讀保留資料；不以 client_name 匹配，不因公司關係授權 | ADM-R60、DOM-R84、RPT-R09 |


| 編號 | Given | When | Then | 強度 | 依據 | 對應需求 |
|---|---|---|---|---|---|---|
| ADM-AC61 | P1 帳號沿用既有底層授權；P3 已完成部署的四角色入口矩陣 | 更新全站與專案導覽名稱；P1 呼叫原授權 API；P3 逐角色登入並檢查主導覽與功能入口 | P1 導覽名稱正確且授權結果完全沿用原模型；P3 僅按四固定角色與三管理權顯示入口，管理權不轉成專案內容權；登入落點與功能可見性分開驗收 | 必須 | #1089；#1071 | ADM-R28、ADM-R50 |
| ADM-AC62 | 單頁新增人員與 CompanyContact；具／不具人員管理權帳號；Admin 與一般人員 | 分別新增登入人員及公司聯絡人；檢查管理權勾選、臨時密碼重設、Admin 身分及操作紀錄入口 | 人員使用單頁新增；CompanyContact 無帳號／密碼／登入；一般人員管理權只能管理一般 User/Company；只有 Admin 可授予／收回三種全域管理權、重設臨時密碼、變更 Admin 身分及讀操作紀錄 | 必須 | #1071；#1088 | ADM-R35、ADM-R46 |
| ADM-AC63 | 無 WorkCategory 清單的 Company；承接工項為有值、空字串與修改情境 | 建立／修改／清空／讀回承接工項文字 | 純文字可往返且可清空；不得因未填而自行拒絕儲存；哪些情境必填仍待決（負責人） | 必須；必填情境待決（負責人） | #1088 | ADM-R35、ADM-R60 |
| ADM-AC64 | 具四固定角色的同專案名冊；不同角色之被指派候選與操作人；最後一位經理及另一位經理 | 讀取名冊、搜尋、加入／調整／移出／轉移；執行任務及嘗試派出 | 名冊回姓名／公司／角色而不含 email／phone；成員操作僅經理/Admin；經理保護與轉移有效；候選、我的任務、執行入口包含查核人員以上（含工程師、經理）；派出操作者仍工程師以上 | 必須 | #1071；使用者補充 | ADM-R22、ADM-R26、ADM-R34、ADM-R22、ADM-R34 |
| ADM-AC65 | 四固定角色跨專案組合、三管理權所有組合與 Admin；含封存會員、零待辦 | 逐列比對優先序、頁籤顯示與專案內容，重複登入並改變待辦數 | 優先序表八列皆符合 ADM-R23；全查閱（不論另有範本／人員管理）到我的專案，唯一使用中會員專案進進度；PM 分支唯一時進概況；Admin／跨專案管理權優先到全部專案。工程師可查核且零待辦不改落點；管理入口與內容不額外放權；補充情境依 ADM-AC67～AC74 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) | ADM-R06、R18、R23、R24、R50 |
| ADM-AC66 | 工程師 E 已是專案 P 成員且被指派一筆可執行查核任務；另有查核人員 C 與經理 M | 分別登入 E、C、M，檢查指派候選清單、我的任務及查核執行入口；E 開啟被指派任務並完成查核 | 候選、我的任務及執行查核入口涵蓋查核人員以上；E 在我的任務看見被指派任務並可完成查核；候選資格不代表可派出或調整指派，該操作仍要求工程師以上 | 必須 | 使用者補充；#1071 | ADM-R18、ADM-R26、IP-R12、IP-AC13、FUI-R02、FUI-AC08 |
| ADM-AC67 | A 專案為 PM、B 專案為查核人員；另含 Admin／跨專案管理權兼 PM 的帳號，及 A 已封存而 B 使用中的變體 | 登入並回傳完整會員集合 | PM 優先於工程師／查核；A、B 均使用中時到我的專案；A 封存後仍以其 PM 身分判斷優先序，唯一使用中 B 直入 B 概況，不只計 PM 專案；Admin／跨專案管理權仍先到全部專案 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) | ADM-R18、R23、R24、R50 |
| ADM-AC68 | 工程師兼其他專案查核人員；另有無查核人員角色的工程師；待辦數分別為零與非零 | 登入並檢查我的任務、待辦數與空狀態 | 無 PM 時均到我的任務；待辦數變動不改落點；無查核人員角色的工程師零待辦時提供前往我的專案連結，仍保有查核能力，受派任務可完成 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) | ADM-R18、R23、R24、R50 |
| ADM-AC69 | 所有會員專案角色皆為查閱，另有範本管理，或同時有人員管理；使用中會員專案數為一與多個 | 登入並檢查預設落點與管理入口 | 均採全查閱分支到我的專案；恰一個使用中會員專案直接進其進度，多個則留清單；管理入口仍按能力顯示，不因管理權改落點或放寬專案內容 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) | ADM-R18、R23、R24、R50 |
| ADM-AC70 | 無專案角色，分別僅範本管理、僅人員管理、兩管理權兼具、兩者皆無；P1 使用既有授權摘要 | 登入並重複檢查固定落點與頁籤排列 | 依序到範本、人員與公司、範本、歡迎卡；兩權兼具時範本先於人員與公司；P1 先完成此順序修正且不變更授權、頁籤排列或其他角色判斷 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) | ADM-R18、R23、R24、R50 |
| ADM-AC71 | 完整本人會員集合含使用中及封存專案、不同角色；另有可管理但非會員的專案；分頁第一頁僅一筆但後頁仍有資料 | 在 PM／全查閱分支判斷唯一，並於封存功能上線後讀取 /me/projects 生命週期狀態 | 只在完整集合排除封存後恰一筆才直入：PM 分支到該專案概況，全查閱分支到進度；不只計 PM 專案，不計非會員可管理專案，不以首頁一筆推定；角色判斷仍包含封存會員 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) | ADM-R18、R23、R24、R50 |
| ADM-AC72 | 已知符合 PM 或全查閱分支；會員清單載入失敗、缺少必要生命週期資訊、或尚有未取完分頁 | 登入並嘗試唯一專案捷徑，再重試取得完整集合 | 清單取不到或唯一性不明時留在我的專案，保留既有錯誤與重試入口，不猜測專案或套用其他落點；取得完整集合後才可依 ADM-R23 判斷，不改其他已定分支 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) | ADM-R18、R23、R24、R50 |
| ADM-AC73 | 登入前同帳號的安全深連結，包含仍有權、已失權、不安全／外站路徑及必須改密碼情境 | 登入並完成一般／強制變更密碼 | 強制改密碼優先；同帳號、安全且仍有權時先回深連結，不被優先序表蓋過；失權或不安全路徑依既有保護回 ADM-R23 落點，不新增記住上次頁面或自選首頁 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) | ADM-R18、R23、R24、R50 |
| ADM-AC74 | 帳號 A 保有深連結、會員清單與未完成請求，主動登出後改登入具有不同角色／管理權的 B | 在 B 登入後讓 A 的舊請求晚到，另重新整理或再次登入 B | 清除 A 的回返路徑與會員／落點狀態；B 只依自己的深連結保護與固定優先序落點，A 晚到回應不得改變 B 落點或顯示 A 專案；不跨帳號記住上次頁面 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) | ADM-R18、R23、R24、R50 |
| ADM-AC75 | 已停用、無人員且從未引用的公司；使用者有公司管理權 | 檢查影響、輸入名稱後刪除，再試未先停用／錯名稱 | 正確條件才實體刪除；確認說明工程紀錄仍保留、不承諾所有資料消失；失敗不部分刪除或記成功事件 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623) | ADM-R33、R60、R61；DOM-R75、R93 |
| ADM-AC76 | 有使用中／封存專案或報告引用的公司，及僅停用公司 | 刪除、比較工程顯示／名錄／報告，再嘗試啟用 | 有引用者永久退場，既有工程標已刪除、名錄候選不見、無復原；僅停用仍可啟用。之後報告仍可帶刪除公司保留資料，不跳過去補另一家 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623) | ADM-R33、R60、R61；DOM-R75、R93 |
| ADM-AC77 | 已停用且有歷史的人員、唯一 PM 與已交接 PM | 刪除並查名冊、公司人數、歷史姓名及登入；重試啟用／改密碼 | 唯一 PM 未轉移拒絕；其餘條件滿足才清帳號個資與 company_id，名冊已刪除人員、歷史姓名不變，不能登入／新指派或恢復 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623) | ADM-R33、R60、R61；DOM-R75、R93 |
| ADM-AC78 | 僅有人員管理權者，另有同時具部分專案讀取權者；同案多角色引用 | 讀取刪除影響並直接檢查 API payload | 無專案授權者只得不重複專案數，不得得到名稱／連結／照片／結果或未授權工作內容；有權者只得自己可讀的名稱，刪除管理權不擴內容權 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623) | ADM-R33、R60、R61；DOM-R75、R93 |
| ADM-AC79 | 已停用／永久退場／實體刪除公司的管理名稱與廠商代碼 | 新增／改名為相同值，並進舊詳情／候選與嘗試恢復 | 提示重名／代碼已使用，不能把新公司接回舊引用；刪除無復原入口。既有關係仍標已刪除，未變關係可保存；一般名錄候選不重現 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623) | ADM-R33、R60、R61；DOM-R75、R93 |

## 待釐清

- 已裁定的固定角色、三種管理權、報告矩陣及分期依 #1071／#1089，內容見本規格及 domain-model／authentication／report-delivery；仍待決項僅為頁首待決接點與各條明列的 ProjectCompany、承接工項、封存範本讀取。
- ALG-Q2 已由負責人裁定選 C（[#107 留言](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977843511)）。T5a 將此裁定獨立同步至 `audit-log` spec／plan；T5b 依賴 T5a 合併後即可實作稽核查詢 API／頁面。
- 完成數與完成率依 Task 狀態計算；0.7.x 完成驗證上線後，同一指標改採伺服器驗證完成（依 [KD-66](../../intents/03-decisions-and-stack.md#kd-66)），不另增新完成率。

## 變更紀錄

- 範圍變更（負責人裁定，#1071）：公司與人員採停用可恢復／刪除永久退場，明定清除主檔、歷史保留、引用與報告交界及驗收；來源：[公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)，由 #1077 於 v0.7.5（P2）承接程式。

- 範圍變更（負責人裁定，#1071）：寫入固定登入落點優先序、完整使用中會員專案唯一判定、深連結／切換帳號保護與 P1／P3／封存分期；來源：[多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689)。

- 範圍變更（負責人指示，#917）：依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)定稿選填「專案相關公司」設定（ADM-R60、ADM-AC60）；候選與權限為規格設計，#923 承接 UI，依賴 #922 API。
- 範圍變更（負責人指示，#778）：新增選填預定查完日、查核逾期與改期軌跡，依 [負責人裁定（#778，2026-10-29）](https://github.com/speko-tw/inspect-flow/issues/778)；意圖依 KD-74。介面、事件碼與測試細節為規格設計（非負責人裁定）。

- 範圍變更（負責人裁定，#534，2026-10-26）：新增 ADM-R54、ADM-AC54，明定專案新增與修改使用獨立網址、角色差異、返回路徑及保存後歷史替換行為 — [負責人裁定](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)。

- 規格澄清：[負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)，工程師工作量四欄改為「待開始／進行中／實際進行／累計完成」；明示依建議指派者、實際開始者及實際完成累計歸屬，同一任務可能重複計入、不能加總。

- 規格澄清及意圖決定跟進（#705）：新增 ADM-R50／ADM-AC50，統一路由、導覽權限、登入與密碼變更落點、舊 UI 網址 404；KD-12 已決定（#760）。
- 規格澄清（#705）：ADM-R23、ADM-R25、ADM-R50、ADM-AC23、ADM-AC50 的任務落點以 AUT-R08 `can_manage_project_planning_or_members` 摘要判斷專案成員、計畫與任務管理權。
- #702：新增有效權限唯讀查詢與四項診斷；Admin 可看完整兩層，模組委派者只看受委派模組權限及直接相關診斷且不回專案角色，也不得查詢 Admin 目標；新增 ADM-R45、ADM-AC46～47 與介面契約。
- 範圍變更（負責人指示，W-P2，2026-10-20；依 [#499 留言](https://github.com/speko-tw/inspect-flow/issues/499#issuecomment-6250057864)）：ADM-R15、ADM-AC11、ADM-AC14 明定新帳號建立及既有帳號重設臨時密碼結果畫面的離頁確認、留在頁面時保留結果與錯誤／重試狀態，以及確認離開後清除一次性密碼。
- G7 易用性修正（負責人指示，2026-10-19）：新增 ADM-R47～R49、ADM-AC49；補個人選單、帳號清單／精靈／詳情、專案角色頁、唯讀入口及白話用詞要求，並同步有效權限的可選專案查詢、Admin 批次參與專案查詢與委派者最小帳號詳情契約。

- 範圍變更（負責人指示，#496）：ADM-R21／ADM-AC21 明定依權限清單順序顯示摘要、可展開完整清單及「等共 X 項」計數，統一未對照權限碼文字並固定展開按鈕無障礙名稱；依 [#496](https://github.com/speko-tw/inspect-flow/issues/496) 負責人已同意的做法。
- 規格澄清（#493）：ADM-R25 寫明帶 id 的頁面 id 格式不對（422）或不存在（404）、各層不存在的子路徑都顯示找不到，無權限頁只用在確實存在但沒有權限的頁面；ADM-R26 的 404 補 422；ADM-AC25 補開格式不對或不存在 id 的步驟。行為與範圍不變 — [#493](https://github.com/speko-tw/inspect-flow/issues/493)
- 範圍變更（負責人指示，#489）：換帳號登入一律去新帳號的落點，主動登出後不保留原頁面（ADM-R23）；「我的專案」入口只給系統管理者與有內業權限的人，沒有內業權限者直接開 `/admin/projects` 導回落點，取消原本「非管理者都看得到」與「沒有範本權限也列」的規則（ADM-R24、ADM-R25、ADM-AC24）；`authentication` AUT-R29 補一句指向。細節為規格設計（非負責人裁定）— [負責人指示紀錄](https://github.com/speko-tw/inspect-flow/issues/489#issuecomment-6051721016)、[#378](https://github.com/speko-tw/inspect-flow/issues/378)
- 範圍變更（負責人指示，#487）：統一入口名稱（非管理者「我的專案」、現場「今日任務」、現場頁頂端列「我的專案」「範本管理」；修改 ADM-R23～ADM-R25、ADM-AC23），新增 ADM-R28、ADM-AC27：操作成功提示、項目修改確認依任務狀態分兩種說法、白話文案、成員頁無候選時隱藏表單、存為範本後更新項目數、變更密碼頁顯示規則。細節為規格設計（非負責人裁定）；管理者專案清單頁標題改為「專案」— [負責人指示](https://github.com/speko-tw/inspect-flow/issues/480#issuecomment-6013263124)、[#487](https://github.com/speko-tw/inspect-flow/issues/487)
- 範圍變更（負責人指示，#480）：新增登入落點與 `/field` 前往專案管理按鈕、非管理者的我的專案清單與導覽、無權限畫面的出路、專案頁頂端列、變更密碼返回、隱藏分區與進度、404 頁（ADM-R23～ADM-R25、ADM-AC23～ADM-AC25）；後端存取摘要見 `authentication` AUT-R08 — [#480](https://github.com/speko-tw/inspect-flow/issues/480#issuecomment-6013263124)。細節為規格設計（非負責人裁定）
- 範圍變更（負責人指示，#481）：非 Admin 的內業只要有 `project_member.manage` 就能完整使用成員區段；新增專案範圍的候選使用者與可指派角色端點（ADM-R26、ADM-R27、ADM-AC26），非 Admin 加入成員時伺服器端同樣檢查同公司（`project.member_company_mismatch`）；成員頁各 API 各自處理錯誤，不再因全域 `/users`、`/roles` 403 整頁失敗；沒有管理權限者不顯示成員區段、不提供唯讀列表。端點細節、同公司判讀與伺服器端檢查為規格設計（非負責人裁定）；同步 `domain-model` 專案管理 API 介面表 — [負責人指示](https://github.com/speko-tw/inspect-flow/issues/481#issuecomment-6013263458)、[#481](https://github.com/speko-tw/inspect-flow/issues/481)
- 範圍變更（負責人核可 #445 原型，#449）：專案成員加入與取代角色至少一個，零角色回 422 `project.member_roles_required`；成員區段加入表單附角色白話說明與欄旁錯誤，成員清單改卡片、修改角色獨立畫面、移出確認（ADM-R20～ADM-R22、ADM-AC20～ADM-AC22）；同步 `domain-model` 專案管理 API 介面表。畫面與錯誤碼細節為規格設計（非負責人裁定）— [#445 負責人指示](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988461779)、[原型核可](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988590932)、[#449](https://github.com/speko-tw/inspect-flow/issues/449)
- 範圍變更（負責人指示，#447）：新增專案首頁、下一步與關鍵數字、區段導覽、現場專屬使用者路由及專案建立導向（ADM-R16～ADM-R19、ADM-AC15～ADM-AC19）— [#445 負責人指示](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988461779)。介面細節為規格設計（非負責人裁定）。
- 初稿：依 #107、#375、#387、#388、#390 及 #286 整理 0.5.x 範圍；權限與前置規格仍待各自變更完成。
- 使用者結果畫面、管理者／停用確認及專案未儲存提示 — 負責人直接指示（#430，2026-10-04 核可範圍）；細節屬規格設計（非負責人裁定）。
- 意圖變更跟進（負責人裁定，[#538](https://github.com/speko-tw/inspect-flow/issues/538)，意圖變更見 KD-69，裁定留言：[問題 1～5](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081228914)、[補充裁定 6～9](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081327833)）：「全公司角色」管理改為人員的模組權限、權限組合、委派與建立者角色設定（ADM-R09～ADM-R11，新增 ADM-R29～ADM-R33、ADM-AC28～ADM-AC32）；ADM-R06 改為專案模組「看全部專案進度」且到任務明細、不含照片與結果；介面表移除 `company-roles` 草稿 API，改列模組權限、委派、權限組合、建立者角色與任務明細端點；ADM-R23、ADM-R24 的「範本管理員」改為範本管理權限；ADM-AC05、ADM-AC08 改寫；路徑與回應形狀、畫面文案為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 意圖變更跟進（負責人裁定，[#538 第 10～24 點](https://github.com/speko-tw/inspect-flow/issues/538)）：ADM-R06 改為看全部專案進度不另需查核模組「可使用」、欄位四項白名單、所有入口一致；ADM-R09～R11 改為委派不附帶編輯能力、不能自授；ADM-R10 加收回「可使用」前的影響與建立者角色不可刪除；ADM-R26 取消「非管理者只能加同公司人員」；ADM-R29、R32、R33 改為預設三組組合、Admin 開專案不自動成為成員並可選填專案工程師、停用與重新啟用流程；新增 ADM-R34（可指派角色白名單與外部人員）、ADM-AC33；介面表新增最小欄位人員查詢、`is_assignable`、停用與重新啟用端點；新端點路徑與畫面細節為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 意圖變更跟進（負責人裁定，[#538 第 22、25 點](https://github.com/speko-tw/inspect-flow/issues/538)，2026-10-10）：ADM-R23～R25 納入 `has_project_access`，唯讀成員（含外部協作人員）有入口與落點；ADM-R26 取消同公司限制並顯示所屬公司與外部標籤；ADM-R29 被委派者只看得到能完整套用的組合；ADM-R32 改稱「建立者角色人選」；ADM-R34 加外部可用角色；新增 ADM-R35（外部協作人員標記、改標記、到期日、無專案的外部帳號清單）、ADM-R36（無人管理的專案）、ADM-AC34、ADM-AC35；`has_project_access` 修改 #489 的入口限制、畫面與清單形式為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 規格澄清（規格設計，非負責人裁定，[#553](https://github.com/speko-tw/inspect-flow/issues/553)，PR #544 延後項）：ADM-AC23 改「十種」、ADM-AC24 改「七種」並以 `has_project_access` 取代「專案成員」；ADM-R24 列表條件補專案模組「可使用」；前言 AUT 範圍改 R48～R51；ADM-R18／ADM-AC18 容許另含 `project.read`；建立者角色保留三項（ADM-R32、介面表、ADM-AC31）；workflow-summary 容許只有 `project.read` — [#553](https://github.com/speko-tw/inspect-flow/issues/553)
- 規格澄清（規格設計，非負責人裁定，[#553](https://github.com/speko-tw/inspect-flow/issues/553)，PR #563 第 1 輪審查）：ADM-AC23 註明範本管理權限兼現場為變體、不另計；workflow-summary 的 403 改稱「無任一摘要讀取碼」並標註 `project.read` 過渡期；ADM-R32 依據欄註明「檢視專案」第三項為規格設計 — [#553](https://github.com/speko-tw/inspect-flow/issues/553)
- 規格澄清（[#533](https://github.com/speko-tw/inspect-flow/issues/533)，v0.3.1 修正同步）：新增 ADM-R37～ADM-R39（危險操作顏色、確認框、狀態標籤顏色）與 ADM-AC36～ADM-AC38；ADM-R15、ADM-AC14 補啟用帳號的確認，啟用確認內容依 ADM-R33（#538 第 23 點）不重複；plan 驗證欄的「保存截圖」改為「附在 PR」（RG-S09）。對應程式已於 v0.3.1 完成，行為與範圍不變；定為規格澄清，因為 #533 完成條件已指定以規格澄清更新，且 v0.3.1 已實作，新增的 R／AC 只是補記既有行為；ADM-R38 補記兩處焦點與按鈕文字的例外（專案項目修改頁、專案成員未儲存確認）；任務編號為 T17（T16 為 #469） — [#533](https://github.com/speko-tw/inspect-flow/issues/533)
- 範圍變更（意圖變更跟進，負責人裁定，走標準路徑、未使用負責人直接指示的例外，[#559](https://github.com/speko-tw/inspect-flow/issues/559)）：新增 ADM-R40～ADM-R42、ADM-AC39～ADM-AC41（開案欄位、專案首頁顯示本公司角色、改角色確認框）；workflow summary 的 `project` 加 `company_role`。裁定留言：[六題裁定](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093033801)、[專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)、[最後一題](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093217072)；畫面位置、文字與資料來源為規格設計（非負責人裁定） — [#559](https://github.com/speko-tw/inspect-flow/issues/559)
- 規格澄清（規格設計，非負責人裁定，[#559](https://github.com/speko-tw/inspect-flow/issues/559)，實作落地）：ADM-R41 寫明首頁角色標籤由角色清單端點對應、載入失敗時顯示角色值；行為與範圍不變 — [#559](https://github.com/speko-tw/inspect-flow/issues/559)
- 範圍變更（負責人核可 #445 原型方案 A，#451）：ADM-R28 新增計畫與任務區段的互動規則（新增任務與修改分開、欄位伺服器錯誤顯示在欄旁並聚焦、派出受阻列出原因並連到欄位、未儲存離開先確認），新增 ADM-AC42；ADM-R17、ADM-R25、ADM-AC25 讓「分區」成為正式區段、「進度」仍隱藏至 #452。站內連結的未儲存確認採頁內確認框，Back／Forward 與重新整理沿用原生確認為例外；派出前檢查只在畫面引導；維持既有 API 契約，不新增或放寬後端端點；分區導覽只認 `project_zone.read`，讓導覽可見者必讀得到列表。畫面細節為規格設計（非負責人裁定）— [#445 負責人指示](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988461779)、[#451](https://github.com/speko-tw/inspect-flow/issues/451)
- 範圍變更（負責人核可 #445 原型方案 A，#452）：新增 ADM-R43（進度區段的入口、七個篩選、數字口徑、網址查詢參數與首頁數字連結）、ADM-R44（進度卡片清單、全頁唯讀詳情與返回保留）、ADM-AC43、ADM-AC44；ADM-R16 首頁關鍵數字可點；ADM-R17 加入進度區段的 `inspection_task.read`；ADM-R25、ADM-AC15、ADM-AC16、ADM-AC25、ADM-AC42 把「進度仍隱藏」與暫時指向「計畫與任務」改為正式行為；介面表補兩列引用 `inspection-planning` 的端點。數字口徑（直接用摘要，與 Dashboard 完成率無關）、卡片與詳情欄位為規格設計（非負責人裁定）；同步 `inspection-planning` IP-R18、IP-R19 — [#445 負責人指示](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988461779)、[原型核可](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988590932)、[#452](https://github.com/speko-tw/inspect-flow/issues/452)
- 規格澄清（[#542](https://github.com/speko-tw/inspect-flow/issues/542)）：intents 整併後，已裁定的 OQ／G 與被取代的 KD 引用改指新位置，開工門檻比對改列仍擋門檻的 G-06、G-07 與已併入決策的原門檻項目；只改引用與依據欄，不改需求、驗收條件與狀態；ADM-R32 的「檢視專案」第三項改引 KD-69，標為負責人裁定（2026-10-13） — [#542](https://github.com/speko-tw/inspect-flow/issues/542)
- 範圍變更（負責人指示，[#615](https://github.com/speko-tw/inspect-flow/issues/615)，依 [`docs/specs/README.md`](../README.md#change) 的例外在同一 PR 落地）：ADM-R28 缺查核項目的派出阻擋捷徑改為開啟草稿任務的「修改查核項目」原地表單（取代刪除重建提示），並列入成功提示；ADM-AC42 對應改寫並加入 IP-R20 — [負責人裁定（2026-10-12）](https://github.com/speko-tw/inspect-flow/issues/615#issuecomment-6127145609)
- 範圍變更（負責人指示，[#497](https://github.com/speko-tw/inspect-flow/issues/497)，依 [`docs/specs/README.md`](../README.md#change) 的例外在同一 PR 落地）：ADM-R28 加入任務名稱的建立與修改規則（預設名稱、不覆蓋手動值、標題與確認文字、修改名稱原地表單、欄旁錯誤），新增 ADM-AC45；畫面細節為規格設計（非負責人裁定） — [細節定案](https://github.com/speko-tw/inspect-flow/issues/497#issuecomment-6125955967)

- 規格澄清（#623）：ADM-R28 更新上一頁／下一頁確認的實作理由，改為 Data Router `useBlocker` 攔截 POP 導覽；確認方式與需求範圍不變。
- 範圍變更（負責人指示，[#704](https://github.com/speko-tw/inspect-flow/issues/704)，2026-10-18）：更新 ADM-R09、R15、R24、R30，新增 ADM-R46、ADM-AC48；帳號與角色頁分工、五種僅供精靈使用的職務、無預設職務及依權限顯示的管理導覽依 KD-69、KD-71。保留 #702 ADM-R45、ADM-AC46～47 的有效權限端點及委派者查 Admin 的拒絕行為。
- 規格澄清（規格設計，非負責人裁定，[#711](https://github.com/speko-tw/inspect-flow/issues/711)，v0.5.0 發版前安全性檢查）：新增 ADM-R51、ADM-AC51；工程師彙總的 `q` 只比對回應可見欄位，專案任務清單與單筆明細排除 `DRAFT`；對應 ADM-R06 白名單與 IP-R09 既有規則，不新增端點。
- 規格澄清（規格設計，非負責人裁定，[#713](https://github.com/speko-tw/inspect-flow/issues/713)，發版前逐身分易用性走查）：ADM-R49 補明專案首頁的下一步入口依實際權限顯示（新增查核項目依 `can_apply_templates`）、主管任務頁在任何情況都不顯示 UUID（指派人姓名為空顯示「未指派」、專案名稱取不到顯示通用文字）。依據：負責人「簡單、好用」原則。

- 規格澄清（#435，W-P1c）：ADM-R28／AC27 保留草稿不詢問規則，補純改名預設不要的 IP-R22 例外；其他內容修改仍須明確選擇。來源：[協調者更正與補充（#435，2026-10-22）](https://github.com/speko-tw/inspect-flow/issues/435)。
- #414 審查規格澄清：依 #715 負責人試用裁定同步帳號詳情五顆平鋪動作，保留重設臨時密碼第五顆與停用危險色；補單帳號公司名稱契約。

- 規格澄清（#727，依 PR-18／PR-19）：ADM-R15、ADM-AC11、ADM-AC14 明定重設臨時密碼須先確認對象與後果，取消不得寫入；ADM-R37、ADM-AC36 補明重設臨時密碼的最終確認鈕用紅色。

- 規格澄清（#734、#735）：ADM-R28／ADM-AC27 補明就近回饋、入視窗、焦點及清單訊息的生命週期；依 [UDS-R18](../ui-design-system/spec.md) 與[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/734#issuecomment-6385278650)。

- 範圍變更（負責人裁定，#534，2026-10-26）：新增 ADM-R52、ADM-AC52，明定成員新增／角色修改與分區新增的獨立網址、返回路徑、直接網址權限及重新整理行為；分區改名維持原列編輯 — [負責人裁定](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)。

- 規格澄清（#731）：補明批次外層、子清單與單筆停用／重新啟用入口的 200 筆上限、422 欄位定位與白話提示；角色子清單保留 64 筆，跨公司停用人員合計最多 200 人。

- 規格澄清（#734、#735 第二輪）：停用確認統一四項條列後果與最後管理者警告；建立／重設密碼結果標題帶姓名及本人改密碼說明；提醒自動載入、空時隱藏；批次啟用排除已到期者並提供到期日編輯連結；診斷以結構化功能／角色缺口逐項提供直接補救，任何補救後自動重查。依[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/734#issuecomment-6385278650)及追加單。

- 範圍變更（負責人指示，#734）：ADM-R28 將重新查核選擇放在儲存確認框內，未選時停用確認鈕 — https://github.com/speko-tw/inspect-flow/issues/734#issuecomment-6385278650

- 規格澄清（負責人試用回饋 #734，W-734R）：ADM-R15、ADM-AC14、ADM-R28、ADM-AC27、ADM-R47、ADM-AC49 補明發版前重測行為，依 [#734](https://github.com/speko-tw/inspect-flow/issues/734) 同步實作與驗收。

- 規格澄清（#734，第 2 輪審查）：說明主管任務的狀態 metadata，補齊停用確認與提醒的驗收情境。

- 規格澄清（[#728](https://github.com/speko-tw/inspect-flow/issues/728)）：ADM-AC49 補明功能與專案角色缺口須合併為一句白話提示；補救後依重查結果保留尚缺項目，不改既有授權規則。

- 規格澄清（#741，PR #748 審查修正）：ADM-AC14 補一般成員的任務改派連結與批次確認順序；ADM-AC49 補補救送出後仍有缺口及寫入成功但重查失敗的訊息，不改授權規則。

- 範圍變更（負責人指示，#635 第 1、2 批）：[負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)；清單 → 詳情 → 獨立表單與各頁網址依[分批定案](https://github.com/speko-tw/inspect-flow/issues/635#issuecomment-6410458831)，本單同時落地規格與實作；技術分頁、草稿生命週期與錯誤處理細節為規格設計。
- 範圍變更（負責人裁定，#534，2026-10-26）：#635 第 5 批新增 ADM-R55／ADM-AC55，角色／公司清單、詳情及獨立表單；公司名稱原地編輯；沿用既有領域與 API 契約，ADM-R54／AC54 留給 #755 — [負責人裁定](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)。

- 範圍變更（負責人裁定，#534，2026-10-26）：新增 ADM-R56、ADM-AC56，新增帳號精靈獨立網址、成功進詳情及返回搜尋；保留四步與原地操作，清除無正式入口的舊帳號列內修改／新增及權限組合定義編輯；ADM-R54／AC54 與 ADM-R55／AC55 分別保留給 #755、#756 — [負責人裁定](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)。

- 規格澄清（#728）：ADM-R27 改為顯示共用無權限頁（ADM-R25）；ADM-R46 明定持有人數包含已停用帳號；ADM-R47 的提醒有資料時直接顯示精簡摘要，不要求手動展開；每組先列前 5 筆、提供查看全部與帳號／專案查看連結。
- 規格澄清（#728）：`GET /projects` 移除系統角色過渡描述，對齊已生效的模組權限聯集；不改回應欄位與其他專案端點的授權。

- 規格澄清（#760）：路由清單以 ADM-R50 為唯一權威，KD-12 已決定。
- 範圍變更（負責人裁定，#760，2026-10-28）：系統預建三組權限組合，保留建立、修改與刪除 API，目前沒有維護畫面；確認框只用於收回權限與收回委派 — [#760](https://github.com/speko-tw/inspect-flow/issues/760)。

- 規格澄清（[#760](https://github.com/speko-tw/inspect-flow/issues/760)）：ADM-R50 區分帳號清單／詳情的模組委派存取與僅 Admin 可用的新增帳號路由，對齊 ADM-R56 及 `frontend/src/routes.ts`。

- 規格澄清（#774）：ADM-R38 以「計畫頁的確認框」稱呼 modal，不依賴個別確認框的標題文字；互動規則不變。

- 規格澄清（#774）：ADM-AC21 的固定無障礙名稱同步為「查看完整權限（角色名稱）」，與現行展開按鈕一致；不改權限清單與展開行為。

- 規格澄清（#779）：成員本人列的移出操作停用並說明不能修改自己的角色或移出自己；強制改密碼期間隱藏主導覽但保留登出；角色名稱連結為唯一換頁入口，完整權限按鈕仍只展開摘要並保留 ADM-AC21 無障礙名稱。

- 規格澄清（#806）：ADM-R50 補本人 `/settings/template-suggestions/*` 與審核 `/templates/suggestions/*` 子路由，沿 TPL-R34／R36 的登入與管理權限，不新增全域導覽。

- 範圍變更（負責人指示，#873）：ADM-R55 的公司詳情補報告資料／Logo 獨立編輯區塊，欄位與驗收由 domain-model DOM-R80～R82、DOM-AC79～AC81 承接；不新增公司 edit 路由。[直接指示](https://github.com/speko-tw/inspect-flow/issues/873)、[統一編號裁定](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264571526)及[報告用公司資料追加裁定](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264660671)。

- 規格澄清（#968）：ADM-R25、ADM-R47、ADM-AC49 的個人選單項目由「設定、登出」改為「設定、支援、登出」，同步 UDS-R19 與 support-center SUP-R04；其餘行為不變。

- 範圍變更（負責人直接指示，#1003）：ADM-R17／ADM-AC17 桌機區段導覽由左側選單改為頂部分頁籤、取消各頁「返回專案清單」連結（改由麵包屑承擔），手機抽屜、權限顯示與 `aria-current` 不變；依[負責人指示](https://github.com/speko-tw/inspect-flow/issues/1003#issuecomment-7557313759)與實作同一系列 PR 落地。

- 規格澄清（#1003，全系統視覺規則）：ADM-R37／ADM-AC36 的危險觸發鈕統一外框紅（原「維持次要色」與 ADM-R55 不一致），確認鈕色清單不變；ADM-R38／ADM-AC37 的離開前安全鈕統一為「繼續編輯」並加「取消任務→保留任務」例外；ADM-R47／ADM-AC49 的帳號詳情改為標題列動作加危險操作區，不再要求五顆同列與固定順序。對應 UDS-R23、R25、R26，D2、D4～D9 為協調者決定、負責人可推翻。
