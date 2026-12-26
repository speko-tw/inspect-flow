# 前端設計系統：實作計畫（草案）

**規格**：[spec.md](spec.md)

> 本計畫隨規格 PR 提供草案，供後續拆分實作 task。須待本規格 PR 合併並凍結後，才依最終規格內容執行或開實作 issue；規格凍結前不得宣稱此計畫已核准。

計畫先建立語意 token 與共用元件，再按功能規格分批套用頁面，最後補齊規範與跨頁驗收。這能讓每波以可重用基礎支援後續頁面，並避免 0.5.0 第四波權限畫面自行建立另一套互動語彙。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T1 | 建立中性語意 token：品牌、表面、文字、邊界、焦點、狀態、間距、圓角、陰影、字型及動態；加入淺／深色映射與色彩對比檢查 | `frontend/src/styles/`、`frontend/src/styles.css`、token tests | 本規格凍結 | UDS-AC04、09、15 | 待開 task |
| T2 | 建立共用 Button、IconButton、Badge、Tag、Card、SectionHeader、Field、Input、InfoRow、StatCard 等元件，定義所需變體、互動狀態與可及語意 | `frontend/src/components/`、元件測試 | T1 | UDS-AC03、04、09、16 | 待開 task |
| T3 | 建立共用表單群組、錯誤欄位、錯誤摘要、送出生命週期與確認包裝模式；處理 IME 組字、重複送出及同步／非同步失敗 | `frontend/src/components/forms/`、`frontend/src/components/confirm/`、元件測試 | T1、T2 | UDS-AC05～07 | 待開 task |
| T4 | 建立清單＋詳情、獨立新增／修改、空／載入／失敗及手機逐層版面模式；定義 CJK 斷行與 reduced-motion 基礎 | `frontend/src/components/layout/`、`frontend/src/styles/`、元件測試 | T1、T2 | UDS-AC02、10、11、15 | 待開 task |
| T5 | 將 tokens、共用元件及版面模式套用至 Field UI 主要清單與任務詳情，驗收 360px、鍵盤、狀態與任務操作 | `frontend/src/field/`、Field 頁面測試 | T2～T4；`field-ui` 與 `inspection-planning` 對應契約已凍結 | UDS-AC02、03、07、10、11、15 | 待開 task |
| T6 | 將 tokens、元件及清單／詳情模式套用至 Admin 專案清單與摘要；依凍結 API 顯示 `member_count`、搜尋及 cursor，不以前端推算替代 | `frontend/src/admin/projects/ProjectsPage.tsx`、專案清單測試與契約 fixture | T2～T4；#413 搜尋／cursor 契約與已凍結 DOM-R77；未管理專案清單計數由 #414 先合併後再共用 | UDS-AC02～05、12、13、16 | 待開 task |
| T7 | P1 導覽名稱與入口：沿用舊授權來源，更新全站／專案 tab 名稱、導覽呈現與 AC18，先修範本先於人員與公司的落點順序；可獨立交付，不宣稱完成四角色切換 | `frontend/src/components/layout/AppHeader*`、全站／專案導覽測試與截圖 | T1～T4 的共用元件；不依賴 P3 角色切換 | UDS-AC18 | #1073（P1） |
| T19 | P2 人員與公司導覽承接：頁面使用「人員與公司」名稱，不建立 WorkCategory 導覽頁；公司承接工項以純文字呈現，沿用既定管理權入口 | Admin 人員／公司頁、導覽與頁面測試；本規格與功能規格同步 | P1 可先完成名稱；P2 人員／公司管理可獨立交付，不等待 P3 | UDS-AC18 | #1073（P2）；#1088 |
| T20 | P3 固定角色導覽與首頁落點：按 ADM-R23 固定優先序，直接以專案固定角色判斷 PM，不沿用 can_manage_project_planning_or_members；驗完整使用中會員唯一性、深連結／切換帳號保護與工程師零待辦出口；Admin 固定我的專案，範本入口與讀取能力保留 | `AppHeader*`、登入後路由、專案工作區導覽及角色矩陣測試 | 各責任規格凍結後接入；P1 順序修正不等待 P3；封存上線時 /me/projects 必須帶生命週期狀態 | UDS-AC18；ADM-AC67～AC74 | #1073（P3）；[#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) |
| T21 | v0.8.0 版面量測與驗收機制：建立版面量測腳本與資料集（長名稱、零筆、大量資料；寬 1440、375、360；淺色與深色），涵蓋 UDS-R42 的六條規則；PR 範本加入 UDS-R43 的「更好／相同／較差」逐項判定與操作次數對照 | `frontend/` 的量測測試、`scripts/`、PR 範本 | 無；**必須先於** [`inspection-sheet` 計畫](../inspection-sheet/plan.md)中任何畫面 PR（T20～T28、T31～T34）合併 | UDS-AC41、UDS-AC42 | 待開 |
| T8 | 套用共用表單、錯誤與回饋模式至 Admin 新增／修改與密碼流程，驗收新增修改分離、未儲存提醒、IME、送出生命週期 | 指定的 Admin／Auth 表單檔案及相關測試 | T2、T3；各頁功能規格與 API 契約已凍結 | UDS-AC02、05～07、09 | 待開 task |
| T9 | 依 #515／AUT-R55／DOM-R78 契約實作外觀三態、跨裝置保存與首次繪製快取；確認頁首、內容與狀態一同切換 | 指定的 Auth 外觀設定檔案、共用樣式入口及契約測試 | T1、T2；#515 負責人直接指示的範圍變更，於同一任務同步 authentication／domain-model 契約與實作 | UDS-AC04、08、14 | #515（本任務實作與驗收） |
| T10 | 補齊元件規範、使用指引、設計系統回饋及跨頁視覺／無障礙驗收；追蹤各功能頁的套用範圍 | `docs/`、`frontend/src/components/`、相關測試 | T1～T9；前端主要路由已套用 | UDS-AC01、09～16 | 待開 task |
| T11 | #734 回饋擺放範圍變更：共用 ConfirmBox／Form 捲動與焦點、Notice、BatchActionBar、scroll-margin；帳號與權限區套用，補元件／頁面與四種視窗主題驗收 | `frontend/src/ui/`、`frontend/src/styles.css`、帳號／權限／角色／公司／紀錄頁及測試、相關規格與審查準則 | [負責人直接指示](https://github.com/speko-tw/inspect-flow/issues/734#issuecomment-6385278650)；承接既有元件，其他草案任務維持原凍結關卡 | UDS-AC17；ADM-AC27 | #735 |
| T12 | 將 overview 品牌頁首外框移至共用 AppHeader 樣式；修正品牌 hover、焦點環、鎖定文字與觸控狀態，驗收全站兩主題 | `frontend/src/styles/g7-shell.css`、`styles.css` 頁首段、`DashboardPage.css`、`AdminPage.tsx` 外殼條件、`layout/AppHeader*`、`styles.test.ts`、本規格與計畫 | 既有品牌 token／AppHeader；#737 負責人直接指示，承接 #734 裁定；不改 #739 內頁與 ui/ | UDS-AC18、09 | #737 |
| T13 | 將品牌主題套用內頁元件：主要按鈕尺寸／字重／留白層級（含外框強調與外框紅）、共用 PageTabs、分段與晶片選取、區塊標題，淺深色同一層級；補主要按鈕、PageTabs 的測試與真頁矩陣對比驗收 | `frontend/src/styles/tokens.css`、`styles.css`、`components/`、`admin/dashboard/`、`admin/people/`、`admin/projects/`、`field/field-redesign.css`、本規格與計畫、對應測試 | T1、T2、T12；[負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308) | UDS-AC03、04、09 | #738 |
| T14 | 建立全站頁尾：第一行版本與「Powered by」＋SPEKO Logo 淺深主題切換（#963 起頁尾不含回報連結），第二行版權行「© 2026–當年 思倍秀有限公司 · Special Kingdom Co. Ltd.」（#997；年份由瀏覽器當年帶入）；保留回報信組字（mailto：路由樣式、網域加部署子路徑、UTC 時間，不含 query／hash／ID）供支援頁（#965）使用；補組字函式、頁尾、CSS 與 App 層測試及真瀏覽器截圖驗收 | `frontend/src/VersionFooter.tsx`、`support.ts`、`reportProblem.ts`、`styles/site-footer.css`、`assets/brand/`、`styles.css`（移除舊頁尾規則）、`styles.test.ts`、對應測試、本規格與計畫 | 既有語意 token；[負責人裁定（#948）](https://github.com/speko-tw/inspect-flow/issues/948#issuecomment-7489377854)，規格與實作同一個 PR | UDS-AC20、21 | #948 |
| T15 | B0：**只做可向下相容的基礎**：token（pressed 淺深值、字級階）、圓角、輸入欄高、斑馬紋、表頭、訊息、徽章；加入**用詞與數量掃描工具**（可由 CI 跑） | `styles.css`、`styles/tokens.css`、`ui/Form.css`、`styles/form-patterns.css`、`components/*.css`、`index.html`、`styles.test.ts`、`styles/tokens.test.ts`、掃描腳本 | 先做；頁首專用焦點環的 token 與計算在此建立 | UDS-AC22（掃描）、AC25、AC27（pressed）、AC28～AC31、AC34 | #1012；PR #1018 已合併 |
| T16 | B1：**既有元件整合加補缺**：盤點 `Button`／`.btn-*` 用量後合併；補 `DataTable`、`SegmentedFilter`、`EmptyState`、`BottomBar`、`Thumb`；以一個真桌機頁（專案成員）加一個真手機流程（`/tasks` 清單與一個作答流程，含 BottomBar 與鍵盤）驗證後再擴散，不把 iOS 鍵盤問題留到最後 | `components/*`、`ui/*`、`admin/projects/ProjectDetailPage.tsx`、`field/FieldPage.tsx`、`field/results/FieldResults.tsx`（試點範圍） | 依賴 B0；試點失敗就回頭修元件，不進 B3 | UDS-AC22～AC24、AC32、AC33、AC36、AC38 | #1019；PR #1022 已合併；iOS 實機 NOT_RUN，B3 關卡未解除 |
| T17 | S1：**前置：拆 `PlanningPage.tsx`（約 3600 行），無行為變更** | `admin/planning/PlanningPage.tsx` | 獨立 PR、純拆檔；可與 B0／B1 並行（不同檔案） | — | #1020；PR #1021 已合併 |
| T18 | 發版前修正全域訊息前綴與成功語意、hidden 按鈕、EmptyState 標題及 BottomBar 開發期提示；移除死碼並同步進度 | `frontend/src/`、`demo/e2e/completion-acceptance.mjs`、本規格與計畫 | T15～T17 已合併；不解除 B3 實機關卡 | UDS-AC24、27、34、36、38 | #1026 |

- 每個任務一個 PR 就能完成，並能單獨驗收。
- 每個任務至少對應一條 AC；每條 AC 至少被一個任務涵蓋（UDS-AC22～AC38 由下方〈#1003 全系統視覺改版：分批計畫〉的各批涵蓋）。
- 跨規格依賴於建立 task 時填入實際 issue 編號；本草案不預先建立實作 issue。

## 並行分組

分波依共用樣式與元件責任拆分；共用檔案、元件目錄及路由入口不可在同一波重疊修改。

- 第 1 波：T1；tokens 先合併，作為後續共用基礎。
- 第 2 波：T2；依賴 T1，完成後 T3、T4 可依檔案責任錯開實作。
- 第 3 波：T3、T4 合併後，T5 與 T6 可在不共用元件／路由檔案時平行；同一頁或共用入口需錯開。
- P1：T7 依共用元件完成導覽名稱／入口，並先修範本先於人員與公司的落點順序；其他授權沿用既有契約。P2：T19 人員／公司切片獨立交付。P3：T20 依 ADM-R23 固定優先序，以專案固定角色判斷 PM；專案封存上線時 /me/projects 帶生命週期狀態，完整會員集合排除封存後才判唯一，角色判斷仍計入封存會員。
- 後續波：T8、T9 依帳號及表單 API 契約安排；T10 在主要頁面採用後收斂規範與驗收證據。
- v0.8.0：T21 先於所有畫面 PR；畫面 PR 之間依 SHT 計畫分波。

## 風險

- **計畫仍是草案**：規格未合併凍結前，不能依本表開實作 issue；若最終 AC 有變，先更新 task 對照。
- **導覽分期**：落點已由 #1071 固定優先序裁定；P1 先修範本先於人員與公司，P2 獨立，P3 才以固定角色判斷 PM；封存上線時提供會員專案生命週期狀態。清單失敗／不完整留在我的專案，安全深連結及切換帳號保護依 ADM-R23。落點與頁籤可見性不授予額外權限。
- **共用樣式衝突**：T1／T2 影響全站；任何其他頁面同時改 `frontend/src/styles.css` 或共用元件時須錯開。
- **未管理專案清單計數**：該端點由 #414 先行更新；#413 不得修改 `users.py` 或 `/admin/projects/unmanaged`，後續分支在 #414 合併後共用 DOM-R77 計數。
- **#515 契約已確認**：authentication AUT-R55 承接本人 API，domain-model DOM-R78 承接欄位；依負責人直接指示於同一任務同步規格與實作。本人 PATCH 不放寬臨時密碼 gate；驗收跨帳號快取覆寫及保存失敗回復。
- **資料責任**：#286／#413 的數值與列表必須讀正式 API；前端 fixture 只用測試，不可作正式 fallback。
- **無障礙回歸**：深色語意色、焦點環、錯誤狀態及動態偏好須在兩主題與窄螢幕重驗，不能只以單一元件故事頁證明。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| UDS-AC01 | 核對核可原型連結、KD-70、重大畫面 RG-M21 入口與試用紀錄 |
| UDS-AC02～04、16 | 元件與頁面測試；桌機與 360px 瀏覽器走查清單、詳情、表單、狀態及 token 使用 |
| UDS-AC05～08 | Testing Library／瀏覽器測試欄旁錯誤、摘要導覽、IME、重複提交、失敗回饋、確認取消及未儲存提示 |
| UDS-AC09～11 | WCAG 對比計算、鍵盤焦點檢查、360px 互動目標幾何與 CJK 斷行走查；未達 AA 的色值不得通過 |
| UDS-AC12～13 | API contract fixture 與真後端 UI 測試：DOM-R77 計數、停用／到期標示、搜尋、cursor、空結果、載入更多、失敗重試 |
| UDS-AC14 | 驗證帳號選單可達外觀與密碼入口；以真帳號偏好 API 測試跨裝置保存及首次繪製前主題套用，不以原型狀態模擬代替 |
| UDS-AC15 | `prefers-reduced-motion` 元件測試及瀏覽器偏好切換走查 |
| UDS-AC17 | 共用元件測試先捲動再聚焦、長區塊起點與 modal 關閉；頁面以 within(來源容器) 驗證位置與訊息生命週期；真瀏覽器以 1280／360、淺／深色截圖及距離／視窗幾何 evidence 驗收 |
| UDS-AC18 | 共用樣式來源與 AdminPage 外殼來源回歸檢查；真瀏覽器 1280 淺色／360 深色逐頁截圖，驗算 hover、焦點、鎖定文字對比及觸控狀態 |
| UDS-AC20 | 組字函式單元測試（編碼、無 `+`、長度、路由樣式、未對應路徑、UTC 時間、不含 query／hash／ID）；頁尾測試確認無連結與信箱、版權行文案與年份（固定系統時間為 2026 與 2028 兩種），組字測試涵蓋有／無子路徑的「網站」欄；頁尾與 App 層測試（登入、首次設定、404）；真瀏覽器 1280／768／375／360／320、200% 縮放與橫向手機，確認 360 與 320 無水平捲動、版權行不截斷 |
| UDS-AC21 | CSS 文字測試（三組主題選擇器、無 fixed／sticky、Logo 寬度下限與淨空）；真瀏覽器兩主題截圖；子路徑部署下以請求紀錄證明兩個 Logo 檔載入 |
| UDS-AC22～AC27 | 按鈕數量與用詞掃描工具（共用基礎批加入，可由 CI 跑）、各頁元件與頁面測試、真瀏覽器 1280 淺色／360 深色截圖；UDS-AC24 另需 iOS Safari 實機（目前 NOT_RUN），驗證點擊數與誤觸率亦為 NOT_RUN |
| UDS-AC28～AC30 | 真瀏覽器 computed style 掃描（圓角、陰影、字級、間距、徽章）與元件測試；字級與間距的例外白名單逐項核對 |
| UDS-AC31～AC33 | 元件與頁面測試（當欄重驗、輸入欄高度、搜尋列、表格與列卡、選項控制、主從同步）；1280／375 截圖 |
| UDS-AC34～AC36 | 元件測試與真瀏覽器：訊息 30 秒不消失、照片非 4:3 原圖不裁切、五類空狀態文案 |
| UDS-AC37～AC38 | 各主要頁 1280／375 × 淺深色截圖、頁首對比量測、可點區域量測、鍵盤逐項聚焦與送出中連按 |

## 考慮過但沒採用的做法

- 將文件型品牌元件原樣套用所有工作頁：核可原型的工作清單、詳情及表單有不同資訊密度；直接照搬會削弱工作掃描與手機操作。
- 先做權限頁再補共用元件：v0.5.0 第四波權限頁應沿用共用元件，且必須等待 `domain-model` L／N／O 與 `authentication` P，避免兩套互動與錯誤狀態。


### PR #740 第一輪審查修正（#735）

modal 預設不 reveal；背景 Notice 可關閉自動捲動與聚焦，主動重試維持錯誤聚焦。

### #737 範圍變更

品牌頁首獨立於內頁元件，T12 依[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/734#issuecomment-6385278650)與 #737 工作單先行落地；其他草案任務維持原凍結關卡。UDS-AC18 以共用樣式來源與 AdminPage 外殼來源回歸檢查、對比計算及真瀏覽器五個正式路由及 AppHeader 鎖定狀態元件的兩組尺寸主題截圖驗證。

### #738 範圍

依[負責人裁定（#534，2026-10-26）](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)，T13 在 T12 之後把品牌主題套進內頁元件；UDS-AC03 以主要按鈕實測尺寸、真瀏覽器 1280／360 淺深色矩陣與對比量測驗證，不重拍使用說明圖片（另案整批重拍）。

### #948 範圍變更

頁尾由[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/948#issuecomment-7489377854)直接指示，規格與實作同一個 PR 落地；T14 不依賴其他草案任務。UDS-AC20 以組字函式單元測試、App 層測試與真瀏覽器截圖驗證，UDS-AC21 以 CSS 文字測試、四種寬度與兩種主題截圖及 Logo 請求紀錄驗證。

### #1000 共用表單重驗

共用欄位錯誤工具集中重驗與過濾，現場作答、新增及編輯帳號共用；既有規劃、專案及範本表單維持各欄的清除生命週期。以多欄錯誤、無效輸入、合法輸入與摘要同步的元件測試驗證 UDS-AC05。

## #1003 全系統視覺改版：分批計畫

依[負責人指示（#1003）](https://github.com/speko-tw/inspect-flow/issues/1003#issuecomment-7557313759)與 #1009 的「先套用新的設計，再整體檢查」，把 spec.md〈全系統視覺規則〉的 UDS-R23～R39 分批落地。批次在開 task 時依序編為 T15 起、移入任務表，並填 Issue 欄；B0、B1、S1 已移為 T15～T17，本修正批為 T18。

**已移入任務表**：B0 → T15／#1012（PR #1018）；B1 → T16／#1019（PR #1022）；S1 → T17／#1020（PR #1021），三批均已合併。B1 的 iOS 實機仍為 NOT_RUN，B3 關卡未解除。

**順序**：盤點與規則消歧 → B0 基礎 → B1 既有元件整合加桌機／手機各一個真頁 → B3 殼層 → B4～B9 依責任遷移 → 全系統回歸。沒有 B2：原「按鈕規則落地」拆進各頁批次。

**原則**：

- 每批獨立一個 PR；**一頁只遷移一次**：頁面的改字、順序、版型、危險分級併在該頁所屬批次，不先全站機械改字、再回頭重做同批頁面。
- 同波寫入責任區不得重疊（來源檔、共用樣式、lockfile、測試資料都算）。
- 估檔數含測試檔，是靜態推估，**非完全確定**，不能當工期或完成率。
- 每批驗收：保留既有行為測試，**新增受影響行為的驗收**（不能只改數值斷言，改測試的數值須有對應的行為驗收）；至少 375／1280 × 淺／深色各驗，加現行規格的 360、390、768、667×375、200% 放大與 iOS 鍵盤的適用項；前後對照截圖、對比檢查（UDS-R11）、`make check`。

| 批 | 內容 | 主要改動的檔案 | 估檔數 | 主要對應 AC | 依賴與備註 | 狀態 |
|---|---|---|---|---|---|---|
| **盤點** | 盤點修正（路由、狀態清單）、規則消歧（數量矩陣、危險矩陣、例外詞）、同步規格文字；**不改程式** | `docs/specs/` | — | — | 先於所有實作；負責人 2026-12-10 指示套用後才開 B0 | #1003（PR #1010 已合併） |
| **B3** | 殼層與導覽：頁首品牌列 56（含專用焦點環；手機導覽列另計）、頁尾、專案工作區頂部分頁籤加麵包屑（ADM-R17／AC17）、手機頁籤直接顯示、可橫捲、路由權限回歸 | `layout/AppHeader.tsx`、`admin/projectHome/*`、`styles/g7-shell.css`、`VersionFooter.tsx` | 10～14 | UDS-AC18、AC20、AC37、AC38；ADM-AC17 | 依賴 T16（B1）；iOS 實機 NOT_RUN，關卡未解除；先於頁面大批遷移；回歸涵蓋 Admin 與現場、手機與電腦 | 待開 task |
| **B4a** | 總覽、專案清單、專案首頁、成員、查核項目、分區 | `admin/dashboard/*`、`admin/projects/*`、`admin/projectItems/*`、`admin/planning/ProjectZonesPage.tsx` | 18～24 | UDS-AC22、AC25、AC26、AC32、AC36 | 依賴 B3；一頁一次 | 待開 task |
| **B4b** | 帳號清單與帳號詳情（標題列動作加危險操作區） | `admin/UsersPage.tsx`、`CursorListSearch.tsx`、`TemporaryPassword.tsx` | 6～10 | UDS-AC22、AC25、AC26、AC32；ADM-AC49 | 依賴 B3；**只動 UsersPage**，與 B9b 不交叉 | 待開 task |
| **B4c** | 公司、操作紀錄 | `admin/CompaniesPage.tsx`、`CompanyReportProfile.tsx`、`admin/audit-log/*` | 10～14 | UDS-AC22、AC25、AC26、AC32；ADM-AC36、AC37、AC55 | 依賴 B3 | 待開 task |
| **B5** | 計畫與任務的視覺與按鈕 | `admin/planning/*` | 6～10 | UDS-AC22～AC27；ADM-AC37 | 依賴 S1、B3 | 待開 task |
| **B6** | 任務結果主從並列加內業照片 | `admin/results/*`、`admin/evidence/*` | 10～14 | UDS-AC33、AC35、AC22、AC26；CMV-AC30、AC33 | 與 B8 共用 `Thumb`／`BottomBar` 但**不共用業務守門**；重跑完成驗證 e2e、更新 demo 截圖（CMV-R19／AC30／AC33） | 待開 task |
| **B7** | 範本與建議（主從並列加樹） | `admin/templates/*` | 12～16 | UDS-AC22、AC25、AC32、AC33 | 依賴 B3 | 待開 task |
| **B8** | 現場手機：列卡、底部列、按鈕組、縮圖；B1 試點已做的不重做 | `field/*` | 10～16 | UDS-AC23～AC25、AC27、AC34、AC35 | 需 iOS 實機驗證（UDS-AC24） | #1042；PR #1060 |
| **S2** | ~~前置：拆 `ModulePermissionsPage.tsx`（約 2800 行），無行為變更~~ | ~~`admin/module-permissions/*`~~ | 6～10 | — | 已取消：#1079 以人員專用頁取代該頁，原檔已移除，不再需要拆分 | 已取消 |
| **B9a** | 登入、首次設定、設定、錯誤頁 | `auth/*`、`setup/*`、`NotFoundPage.tsx` | 6～10 | UDS-AC23、AC31、AC37 | 依賴 B3 | 待開 task |
| **B9b** | ~~新增帳號精靈加既有帳號的模組權限（含委派者受限視圖）~~ | ~~`admin/module-permissions/*`~~、`admin/people/PeoplePage.tsx` | 6～10 | UDS-AC22、AC23、AC25、AC26；ADM-AC49 | 已取消：#1079 移除模組權限精靈與該頁；管理權與專案角色由 `admin/people/` 專用元件承接 | 已取消 |
| 隨專案 | 支援頁（support-center） | support-center | — | UDS-AC22、AC25 | 新頁直接套用同一元件版本，不另開改版批 | — |
| **回歸** | 全系統回歸：狀態清單逐項（空、載入、失敗、無權限、停用、已完成、有缺失、確認展開、錯誤、鍵盤彈出）、全頁截圖、對比、鍵盤 | — | — | UDS-AC22～AC38 | 最後一關；NOT_RUN 項（iOS 實機、點擊數與誤觸率）在此補證據 | 待開 task |

合計約 14 個 PR（含 2 個純拆檔）、160～230 個檔案（含測試），**非完全確定**。

### #1009 試用回饋第二批併入各批

[#1009](https://github.com/speko-tw/inspect-flow/issues/1009) 的試用第 1 輪回饋，第一批（功能錯誤）先修、不等改版；**第二批（畫面類）併入上表各批，同一頁只改一次**，T 編號對應如下：

| 批 | 併入的 #1009 項目 |
|---|---|
| B3 | T19-1 |
| B4a | T21-1、T34-1、T35-1 |
| B5、B6 | T18-2、T18-3、T19-2、T22-1、T27-1、T31-1 |
| B8 | T23-1、T24-1、T25-1、T26-1、T27-1、T29-1、T30-1 |
| B9a | T33-1 |

T27-1 同時列在 B5／B6 與 B8：兩邊各自處理自己頁面上的部分，不互相等待。

### #1007 維護橫幅

UDS-R40／AC39 不屬 #1003 的批次，由 #1007 單獨一個 PR 落地：新增 `frontend/src/maintenance/`（狀態、橫幅、輪詢）；`http.ts`、`auth/api.ts` 與 `evidenceApi.ts` 收到代理維護回應時進入維護狀態；`uploadRetry.ts`／`useUploadQueue.ts` 在維護中暫停自動上傳與退避、恢復後同一冪等鍵續傳一次；`App.tsx` 只加一行掛載。維護中不碰 B3 正在改的 `layout/*`、`VersionFooter.tsx`。

**不做唯讀模式**（#1007 AC4）：沒有預先停用按鈕或攔截寫入；寫入收到維護回應時，由 `httpErrorMessage` 的維護文案就地顯示。

### #1003 風險

- **iOS Safari 的 `sticky` 與鍵盤互動未驗證**：UDS-AC24 的實機證據在 B1 試點取得；試點失敗就回頭修元件，不進 B3。
- **48／44 尺寸基線未經日照、戴手套驗證**，D4（列內 ≤ 2）也未用點擊數與誤觸率驗證；這兩項在回歸批補實測，結果可能推翻 D4。
- **大檔拆分成本**：`PlanningPage.tsx`、`FieldResults.tsx` 都超過千行，S1 與 B6 的成本可能高於估計（S2 已取消，見上表）。
- **電腦內文 15px 改 16px** 會讓電腦版略大，表格密度要再驗。
- **手機原型 10／22px 改 8／12／full** 是 token 對齊，未做視覺比對；若負責人認為 10px 才是質感來源，改 token 比改原型便宜。
- **頁首專用焦點環與 56px 品牌列**需實測：淺色通用焦點環對比約 2.84:1；手機長姓名不得被擠出視窗。

### #1156 試用回饋補驗

- B1：文字按鈕常態顯示底線，保留既定按鈕數量矩陣與層級；驗我的專案及其他列表一致（UDS-R23）。
- B3／T7：將主導覽溢出提示改成可操作的 ‹／› 按鈕；保留觸控、鍵盤及目前頁籤自動入視野，方向鈕不得遮住頁籤（UDS-R19、UDS-AC18）。
- 補導覽點擊一段、兩端停用、無溢出隱藏、resize 同步、鎖定狀態不新增操作的回歸測試，並保存 375／1280 × 淺／深色修正前後截圖；WebKit／Safari 依 #1156 工作單實測，未跑明列 NOT_RUN。


| #1156 項目 | 改動檔案 | 對應驗證 |
|---|---|---|
| 1：列表文字動作 | `frontend/src/styles.css` 的 `.btn-text` | 沿用 `frontend/src/admin/projects/MyProjectsPage.test.tsx` 的套用範本入口回歸；以我的專案及其他列表的 375／1280 淺深色畫面確認常態可點提示與按鈕數量矩陣不變（UDS-R23、UDS-AC22）。 |
| 2：報告完成日期空值 | `frontend/src/admin/reports/ReportPreviewPage.tsx`、`ReportPreviewPage.css` | `ReportPreviewPage.test.tsx` 驗空值／清除後不限日期與原篩選契約；WebKit／Chrome 實測空值顯示「不限」、聚焦後可選日期、清除恢復不限（RPT-AC01、RPT-AC25）。 |
| 3：結果判定與照片說明 | `frontend/src/admin/results/ResultBadges.tsx`、`ResultHistory.tsx` | 同目錄 `OfficeResultsPage.test.tsx` 驗 PASS／FAIL／NA 沿用唯一徽章表、照片拍攝時間取 `captured_at` 而非不同的 `uploaded_at`，缺拍攝時間與註記時如實提示；`PlanningResultsRoute.test.tsx` 的 async fixture 等待資料 effect 後進行路由斷言，保留複查草稿的保留／放棄與權限守門驗證；`FollowUpHistory.contract.test.tsx` 透過真 HTTP client 驗改善歷程的拍攝／上傳時間不同及空值，後端 `test_result_follow_ups.py` 以真上傳、保存、歷程讀回驗證契約；瀏覽器確認具名欄位及 375／1280 可讀性（UDS-AC30、CMV-AC30）。 |
| 5：窄寬度導覽方向鈕 | `frontend/src/layout/AppHeader.tsx`、`frontend/src/styles/g7-shell.css` | `frontend/src/layout/AppHeader.test.tsx` 驗點擊捲動、兩端停用、原生捲動／resize 同步、無溢出隱藏與鎖定不新增操作；瀏覽器驗 44px 命中、鍵盤 Enter／空白、目前頁籤可見與不溢出（UDS-AC18、UDS-R39）。Safari 依鍵盤設定使用 Option+Tab 移焦，與原生按鈕對照校準。 |

表中檔名未重列目錄者與同列來源檔同目錄。此表是本單改動與驗證的對照，不表示尚未執行的驗收已通過；實跑命令、退出碼、截圖及 NOT_RUN 另記工作單回報。


## v0.8.0 對照（#1302）

歷史任務不改寫。v0.8.0 的詞庫與導覽改名、UDS-R20 的表單頁、UDS-R41 的判定鈕與設計元件補件（可點計數卡、系統×類型矩陣、精靈區段、狀態句列、危險區、`Notice` warning、`BottomBar` 三操作）由 [`inspection-sheet` 計畫](../inspection-sheet/plan.md)的 T2（設計元件補件）與 T4（殼層與詞庫）承接。

- 範圍變更（#1302，v0.8.0）：新增本節 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)
- 範圍變更（#1302，v0.8.0）：新增 T21（版面量測腳本與驗收機制）— [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)