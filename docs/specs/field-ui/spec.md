# 現場介面（field-ui）

**代碼**：`FUI`　**Phase**：P1、P3　**狀態**：部分凍結
**前置規格**：`inspection-sheet`、`state-machines`、`authentication`、`domain-model`、`api-conventions`
**引用意圖**：[PR-01](../../intents/02-principles.md#pr-01)、[PR-10](../../intents/02-principles.md#pr-10)、[KD-21](../../intents/03-decisions-and-stack.md#kd-21)、[KD-12](../../intents/03-decisions-and-stack.md#kd-12)、[06 路線圖](../../intents/06-versioning-and-milestone-governance.md#roadmap)、[KD-58](../../intents/03-decisions-and-stack.md#kd-58)、[KD-78](../../intents/03-decisions-and-stack.md#kd-78)、[權限表](../../intents/07-permission-model.md#permission-table)、[KD-12](../../intents/03-decisions-and-stack.md#kd-12)
**被擋議題**：無。`KD-12` 已裁定；查驗單行為依已凍結的 `state-machines` 與 [`inspection-sheet`](../inspection-sheet/spec.md)。
**凍結範圍**：我的查驗單與查核入口涵蓋專案查核人員以上，工程師被指派後可在我的查驗單看到並完成查核（FUI-R02、FUI-R04～R06、FUI-AC08、FUI-AC17；依據負責人裁定（2026-12-15，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7720731381)），見 [KD-78](../../intents/03-decisions-and-stack.md#kd-78)）；v0.8.0 新增的逐項填寫、暫存、完成前檢視與缺失處置（FUI-R15～R19、FUI-AC18～AC22）依 [`inspection-sheet`](../inspection-sheet/spec.md)。分頁、排序與草稿安全沿既有契約。未列入者為草稿。
**用語**：v0.8.0 起畫面稱「任務」為「查驗單」、「分區」為「位置」、「取消」為「作廢」、「查核項次」為「檢查項目」（[KD-82](../../intents/03-decisions-and-stack.md#kd-82)；名詞表見 SHT 的名詞常數表）；本檔既有條文的舊稱即同一物，逐條修訂時改詞。

## 目的

讓現場查核人員以手機或平板登入後，查看已派出的查驗單、閱讀建立時的檢查需求，逐項判定、拍照並完成查驗；同專案具現場查核權限的成員可協助執行，不受建議指派人限制（依據：架構基準 §5.3、§6.1、§13A.13、§31；[PR-10](../../intents/02-principles.md#pr-10)、[06 路線圖](../../intents/06-versioning-and-milestone-governance.md#roadmap)、[STM-R11](../state-machines/spec.md#需求)）。

## 範圍

**包含**：

- 單一 React application 的現場路由與依路由群組拆分程式碼；現場路由不載入管理程式（[KD-12](../../intents/03-decisions-and-stack.md#kd-12)、FUI-R14）。
- 我的查驗單入口與清單、查驗單單頁、逐項填寫、暫存、完成前檢視、缺失與處置（畫面行為；資料與端點由 [`inspection-sheet`](../inspection-sheet/spec.md) 定義）、唯讀需求快照及開始填寫操作。
- 跨專案現場查驗單列表 API，遵守登入、專案權限、cursor 分頁及共用 API 錯誤契約；另需安全地讀取 Field 可見查驗單詳情。
- 手機／平板操作、Online-first 的 PWA-ready 基礎，以及區網 HTTPS 開發與 iPhone 實機驗收說明。
- 將現有個人工作台轉為現場首頁；範本瀏覽及套用範本依 ADM-R50 提供於 `/templates` 與 `/projects/...`。

**不包含**：

- 拍照、Evidence 建立與上傳、影像編輯：由 `field-evidence` 負責；上傳佇列的現場層級行為見 FUI-R16。
- 結果與實測值的驗證規則、完成條件：由 `completion-validation` 負責；本規格只定義現場的畫面行為。
- 查驗單、Snapshot 的資料欄位與狀態轉換：由 `domain-model`、[`inspection-sheet`](../inspection-sheet/spec.md)、`state-machines` 負責，本規格只消費其契約。
- Admin 功能內容（管理者範本庫、專案設定等）：由 `admin-dashboard` 負責；本規格不定義其 UI 路徑。
- 離線編輯、離線同步及背景上傳：PWA 卡片明定 MVP 為 Online-first，未來依試用資料再評估。

## 使用情境

- 現場查核人員登入後，從「我的查驗單」看到預設指派給自己的已派單，並可切換檢視自己有權限的專案中所有未完成已派單；清單下方另有「已完成」區（不限天數，可展開）。
- 現場查核人員開啟一張查驗單，查看專案、位置、狀態、建議執行人，以及每個檢查項目的需求快照和需檢查／拍攝／量測的說明，再逐項填寫、暫存並完成。
- 同專案具查核人員以上固定角色的成員，即使不是建議指派人，也能開始該查驗單；系統記錄實際開始者。
- 管理者或專案管理者在區網提供開發中的前端給 iPhone／iPad 測試時，使用 HTTPS 與受信任的開發憑證登入，不降低 Cookie 安全要求。

## 需求

凡下列細節未由來源直接指定者，明確標為**規格設計（非負責人裁定）**；這些設計不改變已凍結的領域與狀態契約。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| FUI-R01 | Field **必須**在同一 React application 中提供現場任務路由，並依路由群組拆分程式碼，使現場路由不載入管理程式（路徑及拆包依 FUI-R14）。 | 必須 | [KD-12](../../intents/03-decisions-and-stack.md#kd-12)；路由組織為規格設計 |
| FUI-R02 | 「我的查驗單」頁（路徑 `/sheets`）**必須**先查登入者有無被指派的未完成已派查驗單：有則預設「派給我」，沒有則預設「全部」；預設範圍決定前，頁面標題顯示中性的「查驗單」，決定後才顯示「我的查驗單」或「全部查驗單」。使用者明確選定的範圍與網址篩選不得被預設邏輯蓋掉。頁面共用全站導覽元件，Admin 顯示 Admin 標記及「管理」選單。「派給我」列出登入者在其具查核人員以上角色的專案中、建議指派給本人的未完成已派單（`PENDING`、`IN_PROGRESS`）；「今日」不按日期欄位篩選；頁面**必須**可切換到所有有權限專案的未完成已派單。未派出的 `DRAFT` 不得出現在 Field 清單或詳情。建議指派只作預設篩選，不限制同專案其他具查核人員以上角色的成員開始查驗單；開始別人的單前先問一次。「全部」檢視的標題為「全部查驗單」，隱藏無指派提醒與查看全部按鈕；「派給我」空清單只在空狀態區塊說明。建議指派人停用的提醒（ADM-R90）：未結案且仍可執行時醒目標示「已停用，請改派」，歷史單中性標示「已停用」。清單的搜尋、晶片、樓層分組與頂端提示見 FUI-R18。 | 必須 | 我的查驗單與後續日期檢視：[今日任務裁定](https://github.com/speko-tw/inspect-flow/issues/104#issuecomment-5977711401)、[日期需求檢視裁定](https://github.com/speko-tw/inspect-flow/issues/104#issuecomment-5977713303)；範圍切換及排序為規格設計；預設範圍未決時的中性標題：[維護者裁定（#728）](https://github.com/speko-tw/inspect-flow/issues/728#issuecomment-6437129344)；SHT-R57、SHT-R88、[STM-R11](../state-machines/spec.md#需求) |
| FUI-R03 | 查驗單詳情（路徑 `/sheets/:sheetId`）**必須**以分項名稱（`name`，SHT-R03）為標題，並呈現查驗單狀態、專案、位置（含補充文字）、類型、系統及 Task Requirement Snapshot；清單的卡片同樣以分項名稱為標題，並以次要文字顯示檢查表名稱與進度。需求清單逐項顯示內容與必要照片／量測要求。Snapshot 預設為開單時的需求；符合 [KD-55](../../intents/03-decisions-and-stack.md#kd-55) 的「一起更新」或文字更正例外時，Field 顯示 Task API 回傳的最新內容。`DRAFT` 查驗單對 Field 清單及詳情 API 必須由後端隱藏，詳情統一回 404。草稿、作廢及結案或封存專案不得呈現為可操作狀態。詳情分頁為「項目」「照片」「缺失與處置」（FUI-R19）。 | 必須 | [不開放完成裁定](https://github.com/speko-tw/inspect-flow/issues/104#issuecomment-5977723428)、[PR-04](../../intents/02-principles.md#pr-04)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-58](../../intents/03-decisions-and-stack.md#kd-58)、[DOM-R57](../domain-model/spec.md)、[STM-R09](../state-machines/spec.md#需求)；Field 專用詳情端點與呈現方式為規格設計 |
| FUI-R04 | 我的查驗單的卡片與單頁**必須**直接提供「開始填寫」（已開始者為「繼續填寫」），**一次點擊就進到第一個沒填齊的檢查項目**（「填齊」＝判定、必填實測欄與照片都齊，見 SHT 的 `complete_count`），不先經項目清單、不另跳確認；`PENDING` 的單由此呼叫既有開始端點。**只有建議指派人是別人的單**才在開始前先問一次（確認框，依 FUI-R13）。登入者為該專案查核人員以上角色且專案未結案或封存時可操作；伺服器覆核狀態與權限，成功後顯示最新狀態與實際開始者。`IN_PROGRESS` 不得重複開始，其他狀態不提供開始操作。卡片上的主要動作只有這一顆，其餘動作為外框或文字鈕（UDS-R23）。 | 必須 | [#1071 四角色逐層包含裁定](https://github.com/speko-tw/inspect-flow/issues/1071)、SHT-R57、SHT-R58、[STM-R01](../state-machines/spec.md#需求)、[STM-R11](../state-machines/spec.md#需求)；直達第一個沒填齊的項目與只對別人的單確認屬 #1302 的畫面規則 |
| FUI-R05 | 系統**必須**提供跨專案 Field 查驗單清單端點（`GET /field/inspection-tasks`，SHT 端點 42），預設只回傳登入者有 查核人員以上角色專案中的 `PENDING`、`IN_PROGRESS` 已派 Task；另可用 `status=COMPLETED` 查詢已完成的單：同樣範圍中 `COMPLETED` 的單，**不限 14 天**（SHT-R88，取代舊的 `completed_within_days` 預設 14 天限制），排序為 `completed_at` 新到舊、再以 UUID 排序。未完成查詢採 `dispatched_at` 新到舊、再以 Task UUID 排序；`limit` 預設 50、上限 100，使用不透明 cursor。不得以客戶端提供的 User ID 決定本人任務。存取範圍逐專案依查核人員以上角色計算；非 Admin 且任何專案都沒有該權限時回 403；有權限但沒有符合資料時回 200 空清單。指定 `project_id` 而使用者不是該專案成員或無 查核人員以上角色時回 403。兩種查詢都不含 `DRAFT`、`CANCELLED`；省略 `status` 的預設查詢不含 `COMPLETED`。頁面在未完成清單下方設「已完成」區，預設收合並顯示筆數，可展開列出已完成的單，點進去是唯讀詳情。首次派送時間使用 Task 的 `dispatched_at` 欄位；歷史非 DRAFT Task 依 `created_at` 近似回填。 | 必須 | 跨專案端點為 0.4.x 缺漏（#104）；[#1071 四角色逐層包含裁定](https://github.com/speko-tw/inspect-flow/issues/1071)、[PR-01](../../intents/02-principles.md#pr-01)、[API-R01](../api-conventions/spec.md#需求)、[API-R06](../api-conventions/spec.md#需求)、[API-R08](../api-conventions/spec.md#需求)、[DOM-R35](../domain-model/spec.md#需求)；派送時間依 #416 維護者裁定；近期已完成區依[負責人裁定（2026-10-10，第 6 題）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6094452625)與[負責人直接指示（2026-10-10，#105）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135)（裁定 FEV-Q14，見 [`field-evidence`](../field-evidence/spec.md)，預設 14 天、可展開）；端點與分頁細節為規格設計 |
| FUI-R06 | Field 清單與詳情都**必須**以 查核人員以上角色 作為專案權限。跨專案列表逐筆只回傳有權限專案資料；無權限的其他專案不影響列表。Field 詳情對不存在、`DRAFT` 或無該 Task 權限者統一回 404；不得讓查閱者看見現場任務。管理者依現有 Admin 規則放行。不再檢查模組開通旗標。 | 必須 | [#1071 四角色逐層包含裁定](https://github.com/speko-tw/inspect-flow/issues/1071)、SHT-R58；查核角色與逐層包含依 #1071；API 錯誤碼及 Field 隱藏草稿詳情契約為規格設計，後端依賴 #361、#416 |
| FUI-R07 | 登入狀態**必須**沿用 `authentication` 的伺服器端 Session 與 HttpOnly、Secure Cookie。未登入進入 Field 頁面時導向既有登入流程，登入成功後返回原請求路徑；Session 失效時依 `authentication` 的 401 契約重新登入。403 不得偽裝成空清單或登出。Field 頁面**必須**提供登出操作。 | 必須 | [KD-21](../../intents/03-decisions-and-stack.md#kd-21)、[AUT-R14](../authentication/spec.md#需求)、[AUT-R18](../authentication/spec.md#權限檢查)、[PR-01](../../intents/02-principles.md#pr-01)；返回路徑處理為規格設計 |
| FUI-R08 | Field **必須**提供適配手機與平板的觸控介面，基準寬度為 360px、390px、768px，主要觸控目標至少 44×44 CSS px；主要內容不得需要水平捲動即可閱讀。`viewport` meta **必須**允許使用者縮放。不得顯示範本庫設定、資料庫 ID、Requirement Schema、Project Configuration、Storage Key、metadata 或資料庫管理功能；唯一例外是 Field 量測欄位與其數值標準間關聯所需的 `measurement_fields[].id`、`numeric_standard.measurement_field_id`，供表單正確對應欄位，不得用於其他資料操作。另一個例外限於 [`field-evidence`](../field-evidence/spec.md) 的現場照片端點：回傳 `item_id`、`point_ids` 供前端對應查核項目與項次，畫面不顯示（FEV-R13）。 | 必須／不得 | [PR-10](../../intents/02-principles.md#pr-10)；尺寸及觸控基準與量測欄位關聯回應為規格設計（#416） |
| FUI-R09 | 現場 Web **必須**提供最小 Web App Manifest，含應用名稱、圖示、`display: standalone`、`start_url: /tasks/` 及主題色，並提供 iOS 主畫面捷徑所需圖示與 meta。MVP **不得**註冊快取型 Service Worker；採 Online-first，不宣稱離線查核、同步或背景上傳。 | 必須／不得 | [PWA 技術棧卡片](../../intents/03-decisions-and-stack.md#stack-pwa)、[KD-12](../../intents/03-decisions-and-stack.md#kd-12)、FUI-R14；最小 manifest 與 iOS meta 為規格設計 |
| FUI-R10 | 設定 `INSPECTFLOW_DEV_HOST` 開放區網時，開發伺服器**必須**限制連入至明確指定的網段或介面，實際方式依 Vite 能力定案；**必須**提供 iPhone 安裝並明確信任 mkcert 根憑證的逐步指引，以及 iPhone 實測登入、Session 維持、登出流程。保留 Secure Cookie 所需 HTTPS；根憑證私鑰不得傳至裝置或提交 repository，後端仍只綁 localhost、由 HTTPS 前端代理 API。開發流程不得被描述為正式部署設定。 | 必須 | [KD-21](../../intents/03-decisions-and-stack.md#kd-21)、[#231](https://github.com/speko-tw/inspect-flow/issues/231)、[README iPhone 測試流程](../../../README.zh-TW.md)；網段限制技術方式為規格設計 |
| FUI-R11 | 現場首頁**必須**呈現我的查驗單；檢查表範本瀏覽與專案挑選加入為內業功能，依 `admin-dashboard` ADM-R50 提供。舊 UI 網址不轉址，依 FUI-R14 回 404。個人資料與密碼變更入口由「設定」頁提供，Field 保留登出入口；公司資訊、專案清單及專案管理細節不得留在現場工作台，相關管理入口由 `admin-dashboard` 負責。任務本身所需的專案名稱及地點仍顯示於任務清單與詳情。 | 必須 | [PR-10](../../intents/02-principles.md#pr-10)、[KD-12](../../intents/03-decisions-and-stack.md#kd-12)；路由依 FUI-R14；管理頁整合依賴 `admin-dashboard` |
| FUI-R12 | 現場任務頁內容不得提供範本瀏覽、套用或存為範本入口；全域導覽依固定角色及管理權顯示。低於工程師角色可隱藏範本入口，但隱藏導覽不得撤銷原有範本讀取權；舊 UI 網址不轉址並回 404，API 路徑不變。 | 不得／必須 | [#1071 A2](https://github.com/speko-tw/inspect-flow/issues/1071)、#429、#705、FUI-R14 |
| FUI-R13 | Field 沿用 `admin-dashboard` 的 UI 共通規則（ADM-R37～ADM-R39），不另寫一份：「開始別人的查驗單」的確認為一般主色（一般確認；自己的單不確認）、按鈕為［取消］［確認開始］、開啟時焦點在「取消」、Esc 等同取消、在原地展開（不使用蓋住整頁的 modal）；Field 清單與詳情的查驗單狀態標籤與管理頁共用 `SHEET_STATUS_BADGES`：待填白底深框、進行中藍、已查完，缺失待處理橙黃、已完成綠、已作廢灰，同一狀態在兩邊同色同詞 | 必須 | v0.3.1 修正（[#510](https://github.com/speko-tw/inspect-flow/pull/510)、[#511](https://github.com/speko-tw/inspect-flow/pull/511)）已實作並定案的畫面規則，規格同步（[#533](https://github.com/speko-tw/inspect-flow/issues/533)）；規則內容見 ADM-R37～ADM-R39；套用方式為規格設計（非負責人裁定） |
| FUI-R14 | 本需求**取代** FUI-R01、FUI-R09、FUI-R11、FUI-R12 中與 UI 路徑、PWA 起始網址及舊路徑轉址有關的部分。現場路由為 `/sheets`（我的查驗單）、`/sheets/:sheetId`（單頁，分頁 `/photos`、`/deficiencies`）、`/sheets/:sheetId/fill/:pointId`（逐項填寫）與 `/sheets/:sheetId/review`（完成前檢視），完整路由表以 SHT 的路由段為準；管理介面路由依 `admin-dashboard` ADM-R50；單一 React application 依路由群組拆包，Field 路由不得載入管理模組。Manifest `start_url` 為 `/sheets/`。舊 `/tasks`、`/tasks/:id`、`/field/...`、`/admin/...` 與 `/change-password` UI 網址一律回 404，不轉址（SHT-R95）；API 路徑不變。 | 必須 | #705 路由規則改由 SHT 路由表承接；KD-12 已決定（#760），本需求規定依路由群組拆包；PWA 其餘規則依 FUI-R09；`start_url` 隨路由改名為規格設計 |
| FUI-R15 | 逐項填寫畫面（`/sheets/:sheetId/fill/:pointId`）**必須**一次一個檢查項目，由上而下的順序固定為**照片、實測欄、判定、備註**（檢查標準在標題區；嚴重度與說明在選「不符合」後出現於判定下方）：照片置前（拍照、從相簿一次選多張、「這張也適用於…」讓一張照片涵蓋多項，SHT-R67、R73）；判定大鈕高度至少 56px，符號加文字（符合、不符合、不適用），初始一律不選（CMV-R01）；選「不符合」才出現嚴重度與說明；選「不適用」出現兩種（無此項目、應查但無法量測）與原因（CMV-R02）；實測欄依型別呈現文字、數字、日期時間，選填欄有標示（CMV-R03）；提供上一項、下一項與項目清單；選「符合」後前端得就地提醒超標（SHT-R66）。照片區的「拍照」與「從相簿選」並排、各自全寬，拍照優先；另有「沿用上一張照片」一鍵讓上一張照片也涵蓋目前項目（每個檢查項目至少一張的規則不變，SHT-R67；細節見 CMV-R18）。畫面遵守 FUI-R08 的觸控規格。 | 必須 | [KD-54](../../intents/03-decisions-and-stack.md#kd-54)、[KD-38](../../intents/03-decisions-and-stack.md#kd-38)；SHT-R64～R67、R73；畫面細節為規格設計，依原型關卡（README）與 SHT 的示範原型 |
| FUI-R16 | 填寫頁底部固定列**必須**是［暫存離開］［完成查驗（還剩 N 項）］兩個動作（N＝尚未填齊的檢查項目數）。「暫存離開」把目前項目的輸入存成伺服器暫存草稿並回「我的查驗單」，保留原本的樓層與篩選，頂端顯示「『分項名稱』已暫存，還要補 N 項」；「暫存，下一項」把目前項目存成草稿後前往下一項。草稿**必須**保存實測值、備註，以及已選但尚未填完的判定、嚴重度、不適用種類與原因（SHT-R60、CMV-R04）：例如選了「不符合」還沒填嚴重度就離開，回來時選擇仍在；草稿仍不算結果。已有有效結果的檢查項目改判到一半時，草稿與舊結果**並存**，填齊並判定成功才取代舊結果；草稿存在期間該項計為**未填齊**，進度與完成檢查都以此為準（CMV-R04、R07）。重新進入該項時帶回草稿；版本衝突（409）時保留使用者輸入並顯示最新內容。照片尚未傳完時**不得**顯示「已暫存」，要顯示「還有 N 張照片未上傳」；照片上傳佇列屬現場層級，離開填寫頁後仍繼續，站內離頁不詢問，只有關閉分頁或重新整理才由瀏覽器提醒（FEV-R08）；重新整理後的保留不在本版（SHT-R72、#811）。 | 必須／不得 | [KD-85](../../intents/03-decisions-and-stack.md#kd-85)；SHT-R60～R63、R72 |
| FUI-R17 | 完成前檢視（`/sheets/:sheetId/review`）**必須**顯示符合、不符合、不適用、未填計數；本頁只在**全部填齊**後才進入（還有項目沒填齊時，按「完成查驗（還剩 N 項）」是帶到第一個沒填齊的項目並說明還差幾項，不進本頁），列出前端比對的超標清單（只提醒，不擋），並讓使用者填實際檢查日（預設今天，可改為過去，不可晚於今天，SHT-R68）、選填代登（預設不勾，可選實際檢查人含外部姓名，SHT-R70）；確認前說明後果（完成後不能重開；之後可更正實測值、文字、不適用原因、照片說明與基本資料，判定與嚴重度不能改，要改判就作廢後重開）。最終確認由伺服器預檢與完成端點把關，頁面不自行判定「已齊全」（CMV-R09）。 | 必須 | [KD-42](../../intents/03-decisions-and-stack.md#kd-42)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)；SHT-R66、R68、R70；CMV-R09 |
| FUI-R18 | 「我的查驗單」清單**必須**提供搜尋（分項名稱、位置、系統）、「我的／全部」切換，以及**一排樓層鈕附各樓層張數**（位置有樓層才出現，不從名稱推測；一點就切換清單，不整頁重載；可與「未完整」「完成」晶片並用，API 支援 `floor` 與各樓層張數，SHT-R88）；另有狀態晶片（待填、未完整、完成）、頂端「補改善後照片」提示（SHT-R88）與「已完成」收合區。每張卡片顯示類型、系統、位置、**進度 n/m（n 算「填齊」，不只算已判定，不得出現 5/5 卻不能完成）**與預定完成日，逾期的單標示「逾期 N 天」（逾期判定只用伺服器的 `overdue_sheets`，前端不自行計算，SHT-R86）。本頁與填寫頁的狀態說明**合成一行**，不用「這是／現在／下一步」三句；三句只用在單頁與報告頁（SHT-R92）。手機第一張卡片的起點須符合 UDS-R42 的量測。 | 必須 | SHT-R86、R88；#1302 |
| FUI-R19 | 現場單頁**必須**有「項目」「照片」「缺失與處置」三個分頁；完成後的單在缺失分頁逐處顯示缺失（待處理、改善中、已改善），查核人員以上可補拍改善後照片與登記「改善中」，登記「已改善」與新增另一處缺失限工程師以上；處置方式依單的類型提供選單（SHT-R75～R77、CMV-R16）。完成後的單唯讀，只提供更正入口（CMV-R11、R18）。 | 必須 | [KD-65](../../intents/03-decisions-and-stack.md#kd-65)；SHT-R74～R77；CMV-R11、R16 |

## 資料

本規格不新增資料實體或欄位。`Inspection Task`、Task 項目與 `Task Requirement Snapshot` 沿用 [domain-model](../domain-model/spec.md)；Project、位置與開單規則沿用 [`inspection-sheet`](../inspection-sheet/spec.md)；狀態與轉換沿用 [state-machines](../state-machines/spec.md)。Task Requirement Snapshot 建立時保存需求；依 KD-55 核准的文字更正例外由 Task API 回傳更新後內容，Field 只呈現伺服器權威資料，不自行修改或還原快照。查驗單的位置使用回應內嵌的 `{id, name, floor}` 與 `location_text`；Field 不呼叫位置列表 API，也不要求 `project_zone.read`。無位置（進料、測試單得無位置）時只顯示 `location_text`。

排序使用 `Inspection Task.dispatched_at`，首次派送時記錄伺服器時間；既有非 DRAFT Task 以 `created_at` 近似回填，細節見 [DOM-R56](../domain-model/spec.md#查驗單與需求快照部分凍結)、SHT 的資料段與 #416。

## 介面

畫面路由及新增 API 的精確形式為**規格設計（非負責人裁定）**。下表前兩列的 `GET` 表示頁面載入路徑，不是後端端點；其餘 `/api/v1/...` 列為後端 API 契約，API 路徑維持不變。清單與詳情均使用 查核人員以上角色；跨專案列表為逐筆篩選，指定單一專案時依該專案權限拒絕存取。Field 詳情須使用能將 `DRAFT` 與無權限資源隱藏的 API 端點；通用 Task 讀取端點的 查核人員以上角色 契約不等同 Field 可見性。

| 方法 | 路徑 | 用途 | 權限 |
|---|---|---|---|
| GET | `/sheets` | 頁面載入路徑：我的查驗單與跨專案已派查驗單清單；預設本人建議指派，可切換全部可查核；資料由下方 API 取得並以 `limit`／`cursor` 分頁；其餘現場路由（單頁、逐項填寫、完成前檢視）見 FUI-R14 | 前端需登入；後端逐筆套用查核人員以上角色 |
| GET | `/sheets/:sheetId` | 頁面載入路徑：現場單頁與需求快照；資料由下方詳情 API 取得 | 前端需登入；後端查核人員以上角色；不存在、`DRAFT` 或無權限一律 404 |
| GET | `/api/v1/field/inspection-tasks` | 跨專案列出已派查驗單；`assigned_to_me=true` 預設，`false` 列出所有可查核專案的單；可選 `project_id`、`status=PENDING\|IN_PROGRESS\|COMPLETED`（省略為全部未完成狀態，不含 `COMPLETED`；`COMPLETED` 不限天數）、`q`、`view`（`WAITING`、`INCOMPLETE`、`DONE`）、`limit`（預設 50、範圍 1–100）、`cursor`。狀態在資料庫查詢層篩選，與 cursor 分頁共用相同排序。回 `{items,next_cursor}`；每筆含 `id`、`project_id`、`project_name`、`name`（分項名稱）、`status`、`dispatched_at`、`inspection_type`、`system`、位置 `{name, floor}` 與 `location_text`、`progress`、`due_date`、`overdue`、缺失摘要、`completed_at`（只有 `COMPLETED` 非空）、`suggested_assignee: {name_zh}\|null`，另有 `header.needs_after_photos`；欄位定義以 SHT 的清單契約為準。全部檢視中的建議執行人姓名可見，以便同專案協作 | `SYSTEM_ROLE_OR_ANY_PROJECT_PERMISSION`；逐筆檢查查核人員以上角色；Admin 即使無專案或指定不存在的 `project_id` 仍回 200 空頁；非 Admin 無任何專案權限或指定專案無權限回 403；有權限無符合資料為空頁 |
| GET | `/api/v1/field/inspection-tasks/{task_id}` | 現場安全詳情另回專案是否結案或封存；含分項名稱 `name`、類型、系統、位置名稱（含樓層）、補充位置、建議執行人及目前需求快照；另含 `suggested_assignee.is_me`（登入者是否為建議執行人）與 `suggested_assignee.is_active`（建議人啟用狀態）、`started_by: {name_zh,is_me}\|null`（實際開始者顯示名稱，未開始為 null）、`cancellation_reason: string\|null`（僅 `CANCELLED` 回作廢原因，其餘為 null）；只給顯示名稱、建議人啟用狀態與是否為本人，不給使用者 ID 或帳號。不回傳其他人帳號、歷史 Snapshot 或內業專用欄位。量測欄位回 `id`、`name`、`field_type`、`unit`；數值標準回 `measurement_field_id` 以關聯量測欄位 | 查核人員以上角色；`DRAFT`／不存在／無權限統一回 404；只具 查核人員以上角色 回 404 |
| POST | `/api/v1/inspection-tasks/{task_id}:start` | 開始填寫；既有端點，本規格定義 Field 呼叫行為與被拒絕時的說明（見表後說明） | 查核人員以上角色，後端覆核查驗單狀態與專案是否結案或封存 |

開始查核被拒絕時，前端依後端回應對應說明，並顯示在操作旁、聚焦錯誤訊息；不做樂觀更新，成功與否以後端回應為準。回應為 409 且為專案結案或封存的守門錯誤碼（SHT-R55）時說明專案已結案或封存；409 且錯誤碼 `inspection_task.invalid_transition` 時表示狀態已變，前端重抓 Field 詳情，依權威狀態說明已作廢（附作廢原因）、已由他人開始或已完成，若其實是登入者自己已開始則直接顯示進行中；403 說明權限不足；404 說明找不到任務；401 重新登入；其餘狀態碼與網路中斷視為任務未開始，保留確認並允許再試。

列表排序鍵為 `dispatched_at DESC, id DESC`，只查詢 `dispatched_at IS NOT NULL` 的非草稿資料，NULL 明確排在最後；游標包含此排序鍵並遵循 API-R08，不能以 `updated_at` 作游標或排序鍵；開始查核不得改變派送順序。Field 詳情只回目前 Snapshot 的使用者可見內容；不包含來源範本名、查驗單／項目關聯 ID、Snapshot 歷史、其他使用者帳號或內業專用資料。數值標準與量測欄位以來源欄位 UUID 對應；量測欄位按 `sort_order, id` 排序。不存在資源、DRAFT、只具 read 權限或無專案 inspect 權限統一回 404 `resource.not_found`；列表入口無任何 inspect 權限或指定專案無權限的非 Admin 回 403 `permission.denied`。Admin 有權限但無符合資料（含不存在的 `project_id`）回 200 空頁。有權限但沒有符合資料回 200 空頁。未登入回 401。端點與回應欄位為規格設計（非負責人裁定）；#416 實作契約依 #417 前端需求對齊。

## 現況與銜接

原 Field 工作台含個人資料、公司、專案、範本瀏覽、變更密碼、登出及管理入口。現行 UI 路徑與舊網址行為依 FUI-R14、ADM-R50：現場使用 `/sheets` 系列路由，舊 UI 網址（含 `/tasks`）回 404；API 路徑不變。現場首頁呈現我的查驗單；範本及專案管理入口由 `admin-dashboard` 負責。個人資料與變更密碼改由「設定」頁提供，現場介面保留登出入口；公司資訊、專案清單及專案管理細節由 `admin-dashboard` 負責，現場只顯示完成查驗所需的專案名稱與地點。

## 驗收條件

以下 AC 必須以真實 API／後端整合驗證；mock 僅可用於單元與元件呈現測試，不能作為 API、權限或端到端驗收證據。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| FUI-AC01 | 真實後端有兩個具 查核人員以上角色 權限的專案，含本人／他人／未指派及各種狀態任務；另有無權限專案。另有停用建議人及結案或封存專案中的歷史查驗單。 | 讀取我的查驗單清單、切換全部可查核任務，並展開「已完成」區。無指派者切回「派給我」空清單；開啟已完成、已作廢與封存 Task 詳情。 | 範圍決定前標題為「查驗單」，不先出現「我的查驗單」。有指派時預設只見本人建議指派的未完成查驗單；另以沒有被指派任務的人驗證預設全部、標題為「全部查驗單」並隱藏沒有指派提醒及查看全部按鈕；「派給我」空清單只在空狀態說明，不重複顯示頂部提醒；切換後見所有有權限專案的未完成任務；只具 專案查閱權 者看不到任務；`DRAFT`、`CANCELLED` 及無權限專案資料均不可見；未完成清單不含 `COMPLETED`；「已完成」區（`status=COMPLETED`）不限 14 天、依 `completed_at` 新到舊排序、預設收合並可展開；建議指派人提醒依 ADM-R90，已完成、已作廢或結案封存的單不出現「請改派」 | FUI-R02、R05、R06 |
| FUI-AC02 | 真實 API 中，非 Admin 對任何專案皆無 查核人員以上角色 權限；另有有權限但無符合資料的使用者 | 呼叫跨專案列表；再以無權限及有權限的 `project_id` 篩選 | 無任何專案權限回 403；有權限但無符合資料回 200 空清單；指定專案無成員資格或無權限回 403；有權限的跨專案清單逐筆過濾 | FUI-R05、R06 |
| FUI-AC03 | 真實 Task API 回應含位置名稱（及樓層）與補充位置文字；另有無位置、僅 `location_text` 的進料單；需求快照含照片／量測要求，其中一筆已依 KD-55「一起更新」更正文字 | 開啟現場任務詳情 | 顯示內嵌位置名稱與補充文字，無位置時只顯示補充文字；不呼叫位置列表 API；唯讀呈現 API 回傳的當前需求文字（含 KD-55 授權更正）及其要求；不寫入 Evidence、Result 或自行修改快照 | FUI-R03、R06 |
| FUI-AC04 | 真實後端有 `DRAFT` Task；使用者僅有 查核人員以上角色，沒有開單與管理權限 | 以列表與詳情 API 直接請求該 Task ID | 列表排除該 Task，詳情回 404；直接知道 ID 不會繞過 Field 隱藏規則 | FUI-R03、R06 |
| FUI-AC05 | 真實後端有未結案專案中的 `PENDING` 查驗單，登入者具 查核人員以上角色 但不是建議指派人 | 使用者按開始查核 | 後端接受合法動作，變為 `IN_PROGRESS` 並記錄實際使用者；介面顯示伺服器最新狀態 | FUI-R04 |
| FUI-AC06 | 真實後端有 `IN_PROGRESS`、`COMPLETED`、`CANCELLED` 及結案或封存專案的查驗單 | 查看操作並直接重送開始請求 | UI 不提供非法開始操作；後端拒絕非法狀態或權限請求且 Task 不變；結案或封存專案的單唯讀 | FUI-R04 |
| FUI-AC07 | 真實 API 有超過一頁且具相同派送時間的資料 | 使用預設與全部任務篩選，以 `limit`／cursor 取完資料並開始其中一筆 | `limit` 預設 50、拒絕或限制至上限 100；依 `dispatched_at DESC` 再 Task UUID 穩定排序，無重複遺漏；開始查核不改變排序；cursor 不透明且本人條件由 Session 決定 | FUI-R02、R05 |
| FUI-AC08 | 未登入、Session 失效、查閱者、查核人員、工程師及經理，並含 403 與 404 | 開啟 Field 路由或呼叫列表／詳情 API | 未登入依登入流程成功後返回原路徑；Session 失效依 401 重新登入；查核人員以上可見其專案任務；查閱者及非成員不可執行；403／404 不偽裝成空清單或登出 | FUI-R06、R07 |
| FUI-AC09 | 以真實前端及後端在 360px、390px、768px viewport 檢視列表、詳情、操作區 | 使用觸控閱讀需求及操作允許的 Task，檢查頁面 meta | 主要觸控目標至少 44×44 CSS px；內容無水平捲動；viewport 可縮放；無 PR-10 禁止內容 | FUI-R08 |
| FUI-AC10 | （已撤回，保留編號）原驗收要求 `/field/` 為 PWA 起始網址；#705 改用 `/tasks/`，由 FUI-AC16 驗收。 | 撤回 | 不再驗收舊 manifest 起始網址與以 Field URL 判斷程式碼拆包的行為。 | #705；FUI-R14 |
| FUI-AC11 | `INSPECTFLOW_DEV_HOST` 啟用區網 HTTPS 開發伺服器，並有 iPhone 與開發機同網段 | 從允許網段／非允許來源連線；在 iPhone 安裝並信任 mkcert 根憑證，登入、重新載入、登出 | 僅指定網段或介面可連入；指引可依序完成根憑證安裝與完整信任；Safari 可登入、維持 Session 並登出；Secure Cookie 與 HTTPS API proxy 可用；不傳送 CA 私鑰 | FUI-R07、R10 |
| FUI-AC12 | （已撤回，保留編號）原驗收要求舊 Field 路徑轉址；#705 改為舊 UI 網址 404，改由 FUI-AC16 覆蓋。 | 撤回 | 不再驗收舊 `/field/...` 路徑轉址。 | #705；FUI-R14 |
| FUI-AC13 | （已撤回，保留編號）原驗收要求 Field 專案路徑轉址；#705 刪除舊 UI 相容轉址，改由 FUI-AC16 覆蓋。 | 撤回 | 不再驗收舊 `/field/projects/{project_id}` 轉址行為。 | #705；FUI-R14 |
| FUI-AC14 | Field 清單與詳情有待填、進行中、已查完，缺失待處理、已完成、已作廢的查驗單；有權限者開始自己的單與別人的單 | 檢視狀態標籤；開啟「開始別人的單」確認，按 Tab 與 Esc；開始自己的單 | 狀態標籤顏色與管理頁共用 `SHEET_STATUS_BADGES`（待填白底深框、進行中藍、已查完，缺失待處理橙黃、已完成綠、已作廢灰）；確認為一般主色、順序［取消］［確認開始］、焦點在「取消」、Esc 不送出並關閉、在原地展開；自己的單不出現確認、直接進到第一個沒填齊的項目 | FUI-R13、ADM-R37～R39 |
| FUI-AC15 | Field 清單有單項與多項目的查驗單，其中一筆的分項名稱已被內業改過 | 開啟我的查驗單清單與該查驗單詳情 | 卡片與詳情標題都是分項名稱；卡片以次要文字顯示檢查表名稱與進度；詳情仍逐項列出需求 | FUI-R03 |
| FUI-AC16 | Field 身分（查閱者、查核人員、工程師及經理）；範本套用所需專案各一；舊 `/tasks`、`/field/...` 與 `/admin/...` UI 路徑樣本 | 檢查 build 產物、manifest 與 iOS meta；從 `/sheets` 點開查驗單及有權限入口；從導覽開啟設定；另直接輸入新路由、舊路由及未知路徑 | manifest 含名稱、圖示、`display: standalone`、`start_url: /sheets/`、主題色；iOS 圖示及 meta 可用，未註冊快取型 Service Worker；Field 路由群組不載入管理 chunk；查驗單清單與詳情使用 `/sheets`、`/sheets/:sheetId`；現場頁內容沒有檢查表範本操作入口；範本入口按角色／管理權顯示；低角色隱藏導覽但保留既有讀取權，範本管理不授予專案或報告內容存取；「設定」頁提供個人資料、變更密碼及登出入口；舊 UI 路徑不轉址並回 404；`/api/v1/...` 路徑不變 | FUI-R01、R09、R11、R12、R14、ADM-R50 |
| FUI-AC17 | 專案工程師被指派一筆已派出、專案未結案且未完成的查驗單 | 以工程師帳號登入，開啟「我的查驗單」，進入該單開始並完成查驗，依完成檢查提交結果 | 查驗單出現在工程師「我的查驗單」；工程師可進入、開始並完成查核，完成者與實際操作者記錄正確 | FUI-R02、FUI-R04～R06、SHT-R57、CMV-R04 |
| FUI-AC18 | 進行中的查驗單有三個檢查項目（一個有 `datetime` 實測欄、一個有選填實測欄、一個要兩張照片）；360px 與 390px 手機 | 逐項填寫：不選判定即看下一項；選符合、不符合（缺嚴重度）、不適用（兩種）；用相簿一次選三張；一張照片勾選涵蓋兩項；超標值選符合 | 判定初始不預選；缺嚴重度、缺不適用原因的錯誤顯示在欄位旁；多選相簿與涵蓋多項成功；超標值只就地提醒、仍可存；判定大鈕至少 56px；畫面不橫向捲動 | FUI-R15 |
| FUI-AC19 | 檢查項目已輸入實測值但未判定；另有照片尚在上傳 | 選了「不符合」但未填嚴重度時按［暫存離開］；按「暫存，下一項」；上傳未完成時再按；離開填寫頁再回來；以舊版本號於另一裝置存草稿 | 草稿存在伺服器且換裝置可帶回，含已選的判定與嚴重度；［暫存離開］回我的查驗單並保留樓層與篩選，頂端顯示「已暫存，還要補 N 項」；照片未傳完顯示「還有 N 張照片未上傳」、不顯示「已暫存」；離開填寫頁上傳繼續；版本衝突回 409、保留使用者輸入並顯示最新內容；草稿不計入結果；已有結果的項目改判到一半時草稿與舊結果並存、該項計為未填齊並擋下完成；站內離頁不問，只有關閉分頁或重新整理才提醒 | FUI-R16 |
| FUI-AC20 | 有符合、不符合、不適用各若干的查驗單，全部填齊；一項實測值超標；另一張單還有項目沒填齊 | 沒填齊的單按「完成查驗（還剩 N 項）」；填齊的單開完成前檢視，填實際檢查日、勾代登；確認完成 | 沒填齊時帶到第一個沒填齊的項目並說明還差幾項，不進完成前檢視；填齊才進完成前檢視，計數與超標清單正確；實際檢查日預設今天、不可晚於今天；代登預設不勾；完成前說明後果；完成成功由伺服器判定 | FUI-R17 |
| FUI-AC21 | 位置有樓層與無樓層的查驗單各若干；一張已完成且有缺失待補改善後照片；一張已完成 | 開我的查驗單：搜尋、切晶片、切「我的／全部」、展開已完成區；逾期單 | 樓層鈕附各樓層張數、一點就切、可與未完整／完成並用；進度 n/m 算填齊；晶片與搜尋依資料庫篩選；頂端提示補改善後照片的單；已完成區不限 14 天；逾期標籤來自伺服器；派給別人的單開始前先問一次 | FUI-R18、R02 |
| FUI-AC22 | 已完成的查驗單有 3 處缺失；進料、施工、測試單各一；查核人員 I 與工程師 E | I 與 E 在缺失分頁補拍改善後照片、登記改善中、登記已改善、新增另一處缺失；選處置方式 | I 可補拍與登記改善中，登記已改善與新增缺失回 403；E 全部可以；處置方式選單依單的類型；完成後單唯讀、只有更正入口 | FUI-R19 |
| FUI-AC23 | 待填與已開始的查驗單各一，其中一張派給別人；360px 手機與 1440 桌機 | 從卡片點「開始填寫」「繼續填寫」；開始別人的單；檢視填寫頁與照片區 | 自己的單一次點擊進到第一個沒填齊的項目、沒有確認框；別人的單才先問一次；狀態說明在清單與填寫頁各一行；照片區「拍照」「從相簿選」並排全寬，有「沿用上一張照片」且每項至少一張的規則照舊；整頁通過 UDS-R42 量測 | FUI-R04、R15、R18 |

## 待釐清

- `dispatched_at`、Field 清單及安全詳情 API 已由 #416 提供；前端整合由 T2、T3 驗收。
- Field 安全詳情對 DRAFT 與不具同專案查核人員以上角色者回 `404 resource.not_found`；不得以一般進度詳情端點取代 Field 白名單回應。
- #231 的區網限制落實方式須依 Vite 能力於實作時選定；若 Vite 無法限制來源網段或介面，先提出可驗證替代設計再實作。
- 範本頁遷移需要 `admin-dashboard` 提供目標路由；若時程交錯，維持此項為明確整合依賴，不得保留在 Field。

## 變更紀錄

- 規格澄清（#1302，協調者判斷，非負責人裁定）：同步完成缺項 409／格式 422、確認詞庫、停用檢查表具名 409、報告短交易例外、開單位置與專案共享鎖及 T12 保留有效重查選擇中與本規格相關的條文與驗收。

- 規格澄清（#760）：路由清單以 ADM-R50 為唯一權威；[KD-12](../../intents/03-decisions-and-stack.md#kd-12) 已決定，拆包依 FUI-R14。
- 規格澄清（#705）：FUI-R14 更新 Field 路徑、Manifest `start_url` 及舊 UI 網址 404；撤回 FUI-AC10、AC12、AC13 並保留編號，新增 FUI-AC16。API 路徑不變。
- 規格澄清（#705）：FUI-R12 明定範本操作不屬於現場任務頁內容；全域導覽的範本項目只對 Admin 或具 `template.manage` 者顯示，單有 `template.use` 不足。

- 規格設計（非負責人裁定，#419）：Field 安全詳情增列 `suggested_assignee.is_me`、`started_by`（顯示名稱與是否本人）與 `cancellation_reason`（僅已作廢查驗單），讓開始查核後顯示實際開始者、非建議指派者的提示及取消競態的原因；開始被拒絕的說明文案依後端錯誤碼對應，屬規格設計。
- 規格設計（非負責人裁定，#417）：Field 列表增列目前查核項目摘要及資料庫層 `status` 篩選；卡片多項目文案為「第一項等 N 項」，返回清單時以 URL 保留範圍與狀態、Field 頁面記憶保留已載入頁數及捲動位置；離開 Field 頁面後清除記憶。
- 依 PR #443 第 1 輪審查補充 Field API 邊界、量測欄位對應與排序契約 — #416
- 規格設計（非負責人裁定，#416）：明定 Field 列表／安全詳情 API 的端點、參數、回應欄位、錯誤碼、逐專案權限過濾及 `dispatched_at` 排序來源；詳情只回 Field 安全欄位 — [#416 維護者裁定](https://github.com/speko-tw/inspect-flow/issues/416#issuecomment-5987138346)

- FUI-R12、FUI-AC13：依 #429 核可原型，Field 首頁移除範本入口並由內業專案工作台卡片提供套用入口；路徑行為屬規格設計。
- 修正草稿：補齊來源裁定連結、權限與草稿保護、PWA/iPhone 驗收及現有路由銜接；未改變領域模型。
- 意圖變更跟進（負責人裁定，[#538](https://github.com/speko-tw/inspect-flow/issues/538)）：FUI-R06 補現場查核另需查核模組「可使用」，過渡期維持現行行為；引用意圖改為 KD-69 — [#538 裁定留言](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081327833)
- 範圍變更（負責人指示，#105）：FUI-R05、FUI-AC01 增設「近期已完成」區，預設最近 14 天、可展開，清單端點新增 `status=COMPLETED` 與 `completed_within_days`；FUI-R08 宣告現場照片端點回傳 `item_id`、`point_ids` 的例外 — [負責人直接指示](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135)（負責人直接指示：[#105 留言](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6094754996)）
- 規格澄清（[#533](https://github.com/speko-tw/inspect-flow/issues/533)，v0.3.1 修正同步）：新增 FUI-R13、FUI-AC14，Field 沿用 `admin-dashboard` 的 UI 共通規則（顏色、確認框、狀態標籤）；對應程式已於 v0.3.1 完成，行為與範圍不變 — [#533](https://github.com/speko-tw/inspect-flow/issues/533)
- 規格澄清（[#542](https://github.com/speko-tw/inspect-flow/issues/542)）：intents 整併後，已裁定的 OQ／G 與被取代的 KD 引用改指新位置，開工門檻比對改列仍擋門檻的 G-06、G-07 與已併入決策的原門檻項目；只改引用與依據欄，不改需求、驗收條件與狀態 — [#542](https://github.com/speko-tw/inspect-flow/issues/542)
- 範圍變更（負責人指示，[#497](https://github.com/speko-tw/inspect-flow/issues/497)，依 [`docs/specs/README.md`](../README.md#change) 的例外在同一 PR 落地）：FUI-R03 改為以任務名稱為標題、項目摘要為次要文字，清單與詳情回應新增 `name`，新增 FUI-AC15；呈現細節為規格設計（非負責人裁定） — [細節定案](https://github.com/speko-tw/inspect-flow/issues/497#issuecomment-6125955967)

- 範圍變更（負責人指示，#734）：#735 第二輪 T16 調整無指派任務的預設範圍及共用導覽，API 可見範圍與權限不變；依[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/734#issuecomment-6385278650)及追加工作單，同一任務落地。

- 規格澄清（負責人試用回饋 #734，W-734R）：FUI-R02、FUI-AC01 補明發版前重測行為，依 [#734](https://github.com/speko-tw/inspect-flow/issues/734) 同步實作與驗收。
- 規格澄清（#734，第 2 輪審查）：釐清空清單與停用建議人的提醒，補上歷史任務驗收情境。
- 範圍變更（維護者裁定，#728，2026-10-28）：FUI-R02、FUI-AC01 明定預設範圍決定前顯示中性標題「任務」，決定後才顯示範圍標題 — [維護者裁定](https://github.com/speko-tw/inspect-flow/issues/728#issuecomment-6437129344)

- 範圍變更（負責人裁定，#1071）：FUI-R02、R04～R06、R12 與 FUI-AC01、AC02、AC04、AC05、AC08、AC16 的現場權限改為專案查核人員以上，新增 FUI-AC17（工程師被指派後可在我的任務看到並完成查核；依據負責人裁定（2026-12-15，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7720731381)），[KD-78](../../intents/03-decisions-and-stack.md#kd-78)）；導覽隱藏範本入口不收回讀取權。來源：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)、[#1071 A1～A3](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7682427413)。


- 範圍變更（意圖 #1302，v0.8.0）：FUI-R02～R06、R11、R14 與 FUI-AC01、AC03～AC06、AC14～AC17 改為查驗單用語與新路由（`/sheets`）；已完成區不限 14 天；新增 FUI-R15～R19（逐項填寫、暫存、完成前檢視、清單樓層與搜尋、缺失與處置）與 FUI-AC18～AC22 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)
- 範圍變更（#1302，v0.8.0 示範畫面對照）：FUI-R04（卡片直達第一個沒填齊的項目，只有別人的單才先問）、R13、R15（拍照與相簿並排、沿用上一張）、R16（［暫存離開］、草稿含判定與嚴重度）、R18（樓層鈕附張數、進度算填齊、狀態一行）改寫；新增 FUI-AC23 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)
- 範圍變更（#1302，第 2 次示範畫面對照）：FUI-R15（照片、實測、判定、備註的順序）、R16（草稿與舊結果並存、站內離頁不問）、R17（只在填齊後進入）與 FUI-AC19、AC20 同步 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)