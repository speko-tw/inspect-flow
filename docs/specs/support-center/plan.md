# 支援中心與使用單位部署設定：實作計畫

**規格**：[spec.md](spec.md)

計畫記錄「為什麼這樣拆」。實作中發現更好的拆法就直接更新本檔（屬於「計畫調整」）；進度看 issue，不在這裡打勾。檔名與模組名中標「暫定」的，實作時以現行慣例為準。

第一批（T1～T6，加上 T0 的頁尾）合在一起上線；手冊後續各批（T7～T13）不限在 0.7.x，依功能穩定程度分批。母單是 [#965](https://github.com/speko-tw/inspect-flow/issues/965)，第一批隨 v0.7.0 上線（負責人指示，2026-12-11）。

## 郵件系列銜接（#1208）

R1 契約同步：郵件模式只依 [PDP-R39](../pilot-deployment/spec.md#業務郵件底座12081209) 的 off／dry-run／on；登入頁旗標及不真寄提示由既有 profile 的 SUP-R33 白名單提供，不新增公開端點。所有臨時密碼均可直接改密碼後進系統，再驗 email；邀請未接受者可先加入專案；寄送／撤銷稽核在管理者 HTTP 交易，worker 不寫稽核。上述協調者細節為規格設計，非負責人裁定；驗收含 AUT-AC97～AC98。

SUP-R13／R16、SUP-AC14 與 AUT-R58／R64 由 #966 承接；登入頁依郵件是否啟用分流，入口文案與登入錯誤訊息依 #1235 精簡為兩個連結及通用錯誤；手冊與 Q&A 同步更新。#1210～#1213 交付各自功能時同步 DEMO。

依賴、Issue-to-AC 對照與共用檔案責任見 [郵件系列後續實作](../authentication/plan.md#郵件系列後續實作1208)。本次只改文件，新增／改寫郵件契約待 [#1208](https://github.com/speko-tw/inspect-flow/issues/1208) 的 PR 合併後作基準，不宣告已實作或已通過畫面原型關卡。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T0 | 頁尾精簡（拿掉回報連結，第一行只剩版本與 Powered by SPEKO Logo；#997 起另有第二行版權行）；保留回報信組字供支援頁使用。已是獨立 PR，**與第一批同批合併**（合併順序見[風險](#風險)） | `frontend/src/VersionFooter.tsx`、`frontend/src/support.ts`、`frontend/src/reportProblem.ts`、`frontend/src/styles/site-footer.css`、`docs/specs/ui-design-system/` | — | UDS-AC20、UDS-AC21（不屬本規格） | #963／PR #967 |
| T1 | 部署設定檔載入、驗證與降級（TOML、`utf-8-sig`、欄位路徑加原因的日誌、INFO 摘要）、公開 profile 端點（`branding.logo` 先回 `null`）、`PUBLIC_ROUTES`、契約測試（白名單鍵集合、無 Cookie、快取標頭）、空／最小／完整三份固定測試設定 | `backend/app/deployment_config/`（新增，暫定）、`backend/app/api/v1/deployment.py`（新增，暫定）、`backend/app/main.py`（加一行註冊）、`backend/app/auth/access.py`（加兩條公開路由）、`backend/tests/contract/test_route_access.py`、`backend/tests/`（新增測試與夾具） | — | SUP-AC24～SUP-AC28、AUT-AC16、API-AC20 | #969（969a：設定與窗口） |
| T2 | 部署 Logo：抽出共用影像解碼函式（DOM-R81 行為與測試不變）、啟動時載入重編、`GET /api/v1/deployment/logo/{variant}`、profile 的 `branding.logo` 區塊；證明公司 Logo 與部署 Logo 互不影響 | `backend/app/services/company_profile.py`（只抽函式）、`backend/app/services/logo_images.py`（新增，暫定）、`backend/app/deployment_config/`、`backend/app/api/v1/deployment.py`、`backend/tests/` | T1（同改 `deployment_config/`，所以排在後面；可並行開發，後合併者 rebase） | SUP-AC29～SUP-AC31 | #969（969b：Logo） |
| T3 | 部署前檢查指令（含 Logo 檢查、拼字與大小寫提示、預覽、`--strict`）、範例檔與 CI 載入驗證、compose 唯讀目錄掛載、`.env.example`、`check-compose-config.py`、安裝說明與升級流程；實機驗證 `docker compose run --rm --no-deps` | `backend/app/cli/validate_deployment_config.py`（新增）、`deploy/inspectflow.toml.example`（新增）、`compose.yaml`、`deploy/.env.example`、`scripts/check-compose-config.py`、`.github/workflows/ci.yml`（只在範例檔驗證不由 pytest 涵蓋時才改）、`docs/deployment/pilot-install.md`、`docs/specs/pilot-install/` | T1、T2 | SUP-AC32～SUP-AC35、DPL-AC11～DPL-AC13 | #969（第三個 PR：部署與檢查） |
| T4 | 前端殼層：公開路由、`OptionalSession`、帳號選單「支援」、登入頁求助列與 401／503／網路錯誤分流、首次設定頁「需要協助？」、登入頁／首次設定頁／支援頁的使用單位識別與環境標籤徽章（失敗退回通用版）、`routes.test` 與存取清單 | `frontend/src/routes.ts`、`frontend/src/App.tsx`、`frontend/src/auth/`（`OptionalSession`、`LoginPage`、`AuthLayout`）、`frontend/src/setup/`、`frontend/src/layout/AppHeader.tsx`、`frontend/src/deployment/`（profile 取用，新增，暫定）、對應測試 | 本規格；T1 的契約（可先 mock，合併前接真 API 驗證） | SUP-AC01、SUP-AC02、SUP-AC04、SUP-AC11～SUP-AC13、SUP-AC15～SUP-AC17、AUT-AC29、AUT-AC41 | #970（970a） |
| T5 | 支援頁三區塊：窗口卡（含空狀態與失敗重試）、區塊 ② 入口與搜尋框、③ 舊寄信工具（已由 T19 #964 的頁內表單取代）；網站欄與來源頁轉由 T19 保留安全樣板 | `frontend/src/support/`（新增頁面與元件，暫定）、`frontend/src/reportProblem.ts`、`frontend/src/support.ts`、對應測試 | T4；T6 的手冊首頁（區塊 ② 的入口要有目的地） | SUP-AC03、SUP-AC05～SUP-AC10、SUP-AC36 | #970（970b） |
| T6 | 手冊載入機制（Markdown 加 front matter、不用 `innerHTML`、href 白名單）、建置檢查（front matter、連結、slug 唯一、draft 排除、路由對應警告）、手冊首頁、搜尋、版型元件；第一批篇章（認識系統與六個常用詞、登入與第一次改密碼、現場人員入門、任務清單）與約 6 題 Q&A（含忘記密碼） | `frontend/src/support/content/`（新增）、`frontend/src/support/manual/`（新增，暫定）、`frontend/scripts/check-manual.mjs`（新增，暫定）、`frontend/package.json`（只加 script）、`frontend/vite.config.ts`（只加正式建置排除草稿的外掛）、`Makefile`（`check-frontend` 加一行 `npm run check:manual`）、`frontend/.prettierignore`、`frontend/scripts/check-split.mjs`（手冊整包在 `SupportPage` 的既有 chunk 內，拆包檢查不需調整） | 本規格；可與 T1 並行 | SUP-AC14、SUP-AC18～SUP-AC22、SUP-AC36 | #971 |
| T7 | 手冊批 2：A 開始使用（導覽列、個人設定與外觀、手機）；Q&A 登入與看不到功能補全 | `frontend/src/support/content/` | T6；authentication、權限模型穩定 | SUP-AC18、SUP-AC19、SUP-AC22 | #972 |
| T8 | 手冊批 3：現場人員（B 的現場人員補全、C 任務詳情）；Q&A「現場任務」 | `frontend/src/support/content/` | T6；`field-ui` 穩定 | SUP-AC18、SUP-AC19、SUP-AC22 | #973 |
| T9 | 手冊批 4：管理員與主管（B 的主管、系統管理員，含〈維護支援窗口資料〉完整版；C 的總覽、帳號、公司、專案角色、紀錄）；Q&A 管理員類。**完成後**才在 `docs/user-guide/README.md` 標「以支援頁為準」並處理 #962，不刪 `images/`（`acceptance-t10.md` 引用） | `frontend/src/support/content/`、`docs/user-guide/README.md` | T6；`admin-dashboard`、`audit-log` 穩定 | SUP-AC18、SUP-AC19、SUP-AC22、SUP-AC31 | #974 |
| T10 | 手冊批 5：內業人員（B 的內業、C 的專案清單、專案詳情、範本庫）；Q&A 內業類 | `frontend/src/support/content/` | T6；`inspection-planning`、`template-system` 穩定 | SUP-AC18、SUP-AC19、SUP-AC22 | #975 |
| T11 | 手冊批 6：現場證據與完成驗證（拍照上傳、完成驗證）；**同批補**故事式 Q&A「工地拍完照片，上傳一直失敗」（可安全確認的步驟、應提供的錯誤訊息、求助入口） | `frontend/src/support/content/` | T6；`field-evidence`、`completion-validation` **已上線** | SUP-AC18、SUP-AC19、SUP-AC22 | #976 |
| T12 | 手冊批 7：報告與交付及 Q&A，依 #977／#1089 的 R1～R5 逐版切片；R1 選取預覽、R2 示範樣板產檔下載先交付草稿，R3 表單與重產、R4 核發生命週期、R5 樣板匯入與公司角色隨各版補齊 | `frontend/src/support/content/`、`frontend/src/support/manual/content.test.ts`、`frontend/src/support/manual/ManualPages.test.tsx`、`docs/specs/support-center/plan.md`（本項計畫調整） | T6；草稿可先合併，正式發布依賴 `report-delivery` 對應 R1～R5 切片已上線，不等待全數上線 | SUP-AC18、SUP-AC19、SUP-AC22 | #977 |
| T13 | 手冊批 8：收尾（D 名詞與狀態；強化）；系統內回報與現場代號改由 T19 #964 負責；忘記密碼由 #966 依 SUP-R16 實作寄信自助及未設郵件後備，手冊與畫面同步，不預告未交付功能 | `frontend/src/support/content/`、`frontend/src/support/` | T6；#964、#966 | SUP-AC18、SUP-AC19、SUP-AC22 | #978 |
| T14 | 維護規則文件：發版前檢查加「手冊走查」、PR 範本加手冊勾選項、審查準則新條 | `docs/release.md`、`.github/pull_request_template.md`、`docs/review-guidelines.md` | T6 | SUP-AC23 | 待開 task |
| T15 | 第三方開源授權：`scripts/licenses.py` 產生清單、`make licenses`／`check-licenses`（併入 `make check`）、支援頁底部的「開源授權」區（收合、展開才載入、搜尋、全文收合）；LGPL 套件的額外聲明；系統套件另案 | `scripts/licenses.py`、`scripts/licenses-extra.json`、`backend/tests/test_licenses_script.py`、`Makefile`、`frontend/.prettierignore`、`frontend/src/support/licenses/`、`frontend/src/support/SupportPage.tsx`、`frontend/src/support/SupportPage.test.tsx`、`frontend/src/support/support.css` | T5 | SUP-AC37 | #994 |
| SUP-AC38 | `WelcomePage.test.tsx`（有窗口、tel 有無、焦點移動、只請求 profile 端點） |
| SUP-AC39 | `WelcomePage.test.tsx`（通用模式、profile 500 與重新載入、載入中、非法值純文字） |
| SUP-AC40 | `WelcomePage.test.tsx`（Logo 有名稱、只有 Logo、載入失敗、資源連結）；真瀏覽器 1280／375 × 淺深 × 有無窗口共 8 張截圖 |
| T16 | 手冊桌機左右目錄 sticky、本頁目錄目前段落標示與錨點焦點；短文末捲到底時標示最後可見段落；手機維持摺疊、減少動態效果時不平滑捲動 | `frontend/src/support/manual/ManualPages.tsx`、`frontend/src/support/manual/ManualBlocks.tsx`、`frontend/src/support/manual/manual.css`（來源）；`frontend/src/support/manual/ManualPages.test.tsx`、`frontend/src/support/manual/manual.styles.test.ts`（測試）；`docs/specs/support-center/spec.md` | T6；[#1046 內文負責人指示](https://github.com/speko-tw/inspect-flow/issues/1046) | SUP-AC36（SUP-R43、SUP-R45） | #1046 |
| T17 | 試用手冊修正：手機目錄開合提示與狀態同步、表格列卡欄名語意、提示框，以及報告返回入口、導覽與角色頁籤文案 | `frontend/src/support/manual/`、對應 `frontend/src/support/content/`、本規格 | T6；#1156 範圍 | SUP-AC20、SUP-AC21、SUP-AC36；375／1280 × 淺深色 Chrome／WebKit | #1156 |
| T18 | 無權限歡迎頁：識別區、白話指引、窗口卡（讀 profile 同一份資料）、資源連結；手冊與 Q&A 同步 | `frontend/src/auth/WelcomePage.tsx`、`frontend/src/auth/WelcomePage.css`、`frontend/src/auth/WelcomePage.test.tsx`、`frontend/src/support/content/` | T4 | SUP-AC38～AC40 | #1155 |

- 每個任務原則上一個 PR 就能完成，並能單獨驗收；T12 依 #977／#1089 按 R1～R5 拆成多個可獨立驗收的 PR。
- 每個任務至少對應一條 AC；每條 AC 至少被一個任務涵蓋。T7～T13 的共同驗收是：新增的頁面符合版型與建置檢查，且「對應 route 的『這一頁的說明』可從支援頁到達」。
- T12 分草稿與發布兩階段驗收：R1／R2 章節先以 `draft: true` 合併，驗證版型、front matter、連結與正式目錄及建置排除草稿；此時不宣稱正式手冊可到達。各功能上線的那一版才移除對應章節的 draft、核對當版路由與權限、補示範資料截圖，並以實機驗證「從支援頁可到達對應頁面說明」。R3～R5 的章節與 Q&A 隨各版切片補齊，發布時同樣完成上述驗收；不把 R1／R2 草稿通過視為 T12 全部完成。
- #969 的內容分三個 PR 做（969a、969b、部署與檢查）；開 sub-issue 時沿用這個切法。#969、#970 的內文仍寫舊端點名稱與舊欄位，開工前依本規格更新。
- 跨規格的依賴寫 issue 編號。

## 並行分組

依「改動的檔案」分波；同一波內的任務檔案不重疊。

- 第 1 波：T1（後端）、T6（前端手冊）。T1 只碰 `backend/`，T6 只碰 `frontend/src/support/` 與手冊檢查。
- 第 2 波：T2（Logo，與 T1 同改 `deployment_config/` 所以排在後）、T4（前端殼層，依 T1 的契約）。T2 在 `backend/`，T4 在 `frontend/`，不重疊。
- 第 3 波：T3（要 T1、T2 的驗證與 Logo 處理才能做完整檢查）、T5（要 T4 的外殼與 T6 的手冊首頁）。T3 在 `backend/`、`deploy/`、`docs/`，T5 在 `frontend/`，不重疊。
- 第 4 波：T0（#967）。與第一批同批合併，順序見風險。
- 手冊後續各批 T7～T13：各自依功能穩定程度開工；不同批改不同的內容檔案，可並行。若 T6 建了集中的手冊索引檔，各批只加自己的條目，後合併者先 rebase。
- T14：任何時間，只改文件。

碰到[共用檔案](../README.md#parallel)的任務：`backend/app/main.py`（T1，只加一行註冊）、`frontend/src/routes.ts`、`frontend/src/App.tsx`（T4）、`compose.yaml`、`deploy/.env.example`（T3）、lockfile。預期不新增任何執行期相依（`tomllib` 是標準函式庫，Pillow 已在使用）；若 T6 為手冊解析器新增開發相依，T6 的 lockfile 變更先合併，其他分支再 rebase 並重新產生。

## 風險

- **回報入口空窗**：#967 把頁尾的回報連結拿掉，T4、T5 合併前使用者沒有回報管道。因此 T0 排在第一批最後合併，或與 T5 同日合併；不得單獨先合併 #967。
- **UDS-R21 文字衝突**：本 PR 沒有改 UDS-R21，因為 #967 正在改寫同一條（拆成「頁尾」與「回報信格式」兩段）。回報信格式的唯一來源是 SUP-R11；T5 或 #967 後合併者，把 UDS-R21 的「回報信格式」段改成引用 SUP-R11，並以合併時的 `main` 為準解決文字與編號衝突。
- **回報信「網站」欄格式**：規格採網域加子路徑（與 #967 實作一致），設計初稿的範例是完整網址，見 SUP-Q1；T5 若要改格式屬小幅調整。
- **設定目錄打錯時靜默進入通用模式**：Docker 對不存在的目錄會建出 root 擁有的空目錄。第一批靠 ERROR 日誌、部署前檢查與上線後核對清單；曾考慮 compose 長語法 `create_host_path: false` 讓打錯就啟動失敗，但會讓還沒建 `config/` 的既有升級直接失敗，所以不採用（**非完全確定**該選項行為，需實機）。
- **回滾映像而設定檔已升版**：只有升過 `schema_version` 才會發生（新增選填欄位不升版，預期很少見）；安裝說明的失敗還原步驟要寫「連設定檔一起換回對應版本」。
- **檔案權限**：設定檔 644、目錄 755，Logo 檔同；檢查指令要把 `EACCES` 講成人話，含目錄與 Logo。容器內服務使用者目前約為 UID 999（**非完全確定**）。
- **抽出共用影像函式的回歸**：DOM-R81 的測試（DOM-AC80、DOM-AC81）必須全過才能合併 T2；若有行為差異，退回只複製必要邏輯，不改公司頁。
- **登入頁首繪位移**：Logo 區塊出現前卡片置中位置可能微跳。先以 profile 的寬高預留空間；若實機在 VPN 下仍明顯，另開 issue 改成啟動時把 profile 注入 `index.html`（要處理 JSON 內嵌的跳脫字元）。**非完全確定**，需實機看。
- **公開資料的隱私**：窗口資料對任何連得到網站的人可見。部署文件與範例檔頭提醒填職稱與共用信箱，不填個人手機與私人信箱；`name` 選填，範例不填。
- **登入頁耦合**：`LoginPage` 不得 import 支援頁本體，否則登入首屏變重、被支援頁錯誤拖累；以 `check:split` 與 SUP-AC12 把關。
- **`OptionalSession` 細節未覆核**：以現行 `auth/api.ts` 的 `fetchCurrentUser`（401 回 `null`、不發 `SESSION_EXPIRED`）為準，實作時覆核；`setup_required` 為 `true` 時對 `/support*` 的導向例外要有測試（SUP-AC02）。**非完全確定**。
- **並行 PR 的編號衝突**：本規格新增 SUP-R01～R45、SUP-AC01～AC37、DPL-R10～R12、DPL-AC11～AC13、API-R16、API-AC20。其他 PR 若同時搶同一批編號，後合併者改號並同步 PR 說明；以合併時的 `main` 為準。
- **定稿前的假設**：SUP-D1～D5 是協調者暫定，負責人若推翻（例如登入頁不顯示使用單位識別），T4 的範圍與 SUP-AC15～AC17 要跟著調整。

## 驗證（Proof）

測試檔名皆為暫定。

| AC | 驗證方式 |
|---|---|
| SUP-AC01 | 前端路由測試（`routes.test.ts`、`App` 層）；後端 `test_static_files.py` 加子路徑情境；`make check` |
| SUP-AC02 | `OptionalSession` 元件測試三情境；請求清單斷言沒有新增 API 呼叫 |
| SUP-AC03 | 前端測試攔截所有請求，斷言只有公開端點、靜態資源與外殼的 `/auth/me`，且 `/auth/me` 回應內容不出現在畫面與信件；真後端整合測試（資料庫有專案、公司與使用者時回應不含資料） |
| SUP-AC04 | `AppHeader` 選單測試；`routePatternFor` 與 `from` 的單元測試；`VersionFooter` 測試（無回報連結）；鎖定狀態元件測試 |
| SUP-AC05 | 支援頁元件測試；1280／360 與 200% 的真瀏覽器截圖與溢出量測 |
| SUP-AC06 | 窗口區元件測試（空資料、500、逾時、格式不符、重試）；斷言 ② ③ 不發 profile 請求以外的依賴 |
| SUP-AC07 | 支援頁區塊 ② 測試；手冊 `route` 對應表測試 |
| SUP-AC08 | `ReportSection.test.tsx`：三題驗證、收據焦點、代收、改信箱重送、IME、防重複、附圖與複製備援；`reportApi.test.ts`：匿名請求及逾時 |
| SUP-AC09 | `reportProblem.test.ts`：路由樣板及子路徑；回報表單三模式與網路備援；`test_support_reports.py`：公開端點、圖片、配額、去重、worker、保留期限與還原清理 |
| SUP-AC10 | 元件測試餵入惡意字串；靜態掃描 `dangerouslySetInnerHTML`（lint 規則或測試） |
| SUP-AC11 | `LoginPage.test.tsx`：401／503／網路錯誤替身、空白欄位；文案掃描測試；與 AUT-AC29 並行驗證 |
| SUP-AC12 | `LoginPage`／`SetupPage` 測試（profile 失敗）；import 圖靜態檢查；`npm run check:split` |
| SUP-AC13 | `SetupPage` 元件測試 |
| SUP-AC14 | 手冊內容測試（Q&A 存在與關鍵句）；文案掃描 |
| SUP-AC15 | `AuthLayout`／使用單位識別元件測試（六種設定組合）；CSS 文字測試（主題切換不用 JS）；1280／360 × 淺深截圖 |
| SUP-AC16 | 元件測試（徽章、頁面標題）；靜態搜尋 `display_name` 的使用處 |
| SUP-AC17 | 後端三份固定設定的矩陣測試加前端渲染測試；真瀏覽器截圖逐一比對；`styles.test.ts` 斷言 Logo 無 fixed／absolute |
| SUP-AC18 | 手冊內容與建置結果檢查；`npm run build` 的產物檢查（draft 不收） |
| SUP-AC19 | `check-manual` 腳本檢查版型段落與 front matter；人工抽查 |
| SUP-AC20 | 手冊搜尋與導覽元件測試；360 寬截圖 |
| SUP-AC21 | 載入器與渲染器單元測試（含惡意 Markdown）；lint／靜態掃描；`package.json` 相依 diff |
| SUP-AC22 | `check-manual` 腳本的負向測試（逐項製造壞資料，斷言非零結束與訊息）；CI |
| SUP-AC23 | 文件檢查（T14 的 PR 內附對應段落連結） |
| SUP-AC24 | `backend/tests/deployment_config/`：通用模式、BOM、未知欄位、含行為與機密類欄位的檔案 |
| SUP-AC25 | 欄位驗證參數化測試；模型欄位與本規格資料表比對測試；啟動與 CLI 共用驗證的一致性測試 |
| SUP-AC26 | 降級各情境測試（含 `EACCES`，以暫時檔案權限建立）；日誌 sentinel 測試；INFO 摘要斷言 |
| SUP-AC27 | 缺漏預設矩陣參數化測試 |
| SUP-AC28 | `backend/tests/api/test_deployment_profile.py`（暫定）：鍵集合、非公開欄位不外洩、標頭、通用模式、重啟後新 `version`、子路徑；`test_route_access.py` 與 AUT-AC16 |
| SUP-AC29 | Logo 載入參數化測試（含符號連結逃逸、偽裝副檔名）；`backend/tests/` 內 DOM-AC80、DOM-AC81 全過 |
| SUP-AC30 | Logo 端點測試（`v` 相符、不帶、不符、非法 `variant`、無深色版、只換深色圖後兩個 `version` 的變化）；子路徑下的前端測試 |
| SUP-AC31 | 後端測試：公司頁上傳 Logo 前後 profile 不變、報告與信件不含部署 Logo；文件檢查（部署文件與管理員手冊 T9） |
| SUP-AC32 | CLI 測試（暫存設定目錄，逐情境斷言輸出與結束碼）；`docker compose run --rm --no-deps` 實機驗證記錄（**NOT_RUN** 前不得宣稱通過） |
| SUP-AC33 | pytest 載入範例檔斷言無錯誤無警告；內容掃描；CI |
| SUP-AC34 | `python3 scripts/check-compose-config.py`；安裝說明逐項檢視（同 DPL-AC11～DPL-AC13） |
| SUP-AC35 | 後端測試（不重啟不變、重啟後生效）；日誌斷言；文件檢視 |
| SUP-AC36 | 真瀏覽器 1280／360 × 淺深截圖、200% 放大、鍵盤與輔助科技操作；元件幾何量測；`role` 與 `aria-live` 測試。T16 的 SUP-R43 以 `manual.styles.test.ts` 驗證僅 ≥60rem 的左右目錄可 sticky、既有 token／高度上限／內捲，並以 1280×800、1280×667 × 淺深色長文章底部截圖與 360／200% 等效單欄量測驗證；SUP-R45 以 `ManualPages.test.tsx` mock IntersectionObserver、段落幾何與捲動位置，涵蓋目前項唯一、上下／跨段／大幅跳捲、底部 2px 容差下最後可見標題、離頁清理與錨點焦點，以及點擊鎖定（已在底部點倒數第二節、重複點、點完再捲動才解除、點擊後立刻以滾輪／觸控／捲動鍵／捲軸操作即解除、直開錨點、上一頁與下一頁、Q&A 共用）；`manual.styles.test.ts` 驗證標題提示僅在允許動態時才有動畫；真瀏覽器確認目前項、預設捲動與 reduced-motion，並重拍 bottom 截圖 |
| SUP-AC37 | `backend/tests/test_licenses_script.py`（缺授權或全文、Windows 專屬邊排除、`--check` 對多、少、版本不符、全文 id 懸空與額外聲明未套用都失敗並指名）；解析、搜尋的單元測試（含壞資料與非 https 網址）；`LicensesSection` 元件測試（收合、延後載入、篩選、失敗重新載入、純文字）；`make check-licenses` 對故意不同步的清單失敗；真瀏覽器 1280／360 × 淺深截圖 |

## 延後

下列項目不在第一批，也不在本規格範圍；要做時各自開 issue（母單 #965）：

1. 登入後頁首顯示使用單位 Logo 與名稱、頁面標題、PWA `short_name`／`theme_color`（要逐角色走查）。
2. `support.links[]` 與 `login.welcome_text`。
3. 預設時區單一來源（與 `INSPECTFLOW_EVIDENCE_LABEL_TIMEZONE` 合併評估）。
4. SVG Logo（含白名單消毒器與嚴格回應標頭），只有真的有人給不出 PNG 才開。
5. 主色預設色盤，等 #534 的 token 命名穩定。
6. 啟動時把 profile 注入 `index.html`，消除首繪位移與載入失敗狀態，視實測決定。
7. 時效公告（資料庫功能，不是設定檔）。
8. 登入頁色線與密碼顯示鈕、找不到頁面的「需要協助？」、問題分流晶片與雙欄對照表、bigram 搜尋、詞彙代換、`specs` 反向 CI、nginx `limit_req`／`X-Robots-Tag`。

## 考慮過但沒採用的做法

- **把使用單位背景資訊存資料庫、由管理員維護**：負責人裁定不採用；也讓登入頁拿不到資料（資料庫內容需登入才讀得到）。
- **YAML 或 JSON**：YAML 的隱式轉型會悄悄改電話與時間，且要新增 PyYAML；JSON 不能寫註解。見 SUP-D4。
- **profile 用 `Cache-Control: public, max-age=300`**：與「重啟後核對」矛盾，最多 5 分鐘看到舊資料；改 `no-cache`。
- **設定檔錯誤時拒絕啟動**：純顯示資料不該讓登入頁一起起不來；嚴格性由部署前檢查與 CI 提供。
- **熱載入設定檔**：要處理半寫入、監看與多 worker 一致性，而改動很少，改用重啟生效。
- **SVG Logo**：可含腳本與外部參照，直接開啟該網址會以本站同源執行；PNG 在 2～3 倍解析度下夠用。
- **profile 回傳 Logo 網址**：子路徑部署時網址會錯；改回傳雜湊與寬高，由前端用 `withBasePath` 組網址。
- **掛載單一檔案**：Docker 對不存在的單檔會建成同名資料夾，路徑打錯時錯誤難懂；改掛目錄。
- **用 `/support/info` 與 `[deployment]` 命名**：內容已超出支援窗口，且「deployment」範圍模糊；改 `deployment/profile` 與 `[identity]`、`[branding]`、`[support]`。正式發布前不做相容，成本只是改一個路由字串。
- **手冊放資料庫或外部 wiki**：版本不一致、不走 PR 審查、離線不可看，還要新增後端與資料表；改為 repo 內 Markdown 隨版本發行。
- **登入頁依賴支援頁元件**：登入首屏變重、被支援頁錯誤拖累；改純連結加整包 lazy-load。

## T19 系統內回報（#964）

- 同分支交付核可原型、SUP-R02／03／06／10／11／43／46、AC03／08／09／36 與 PDP-R40／41／AC37。
- 獨占 support 表單、API、專用模型與一支 migration、郵件 worker 用途、mail-reset、相關測試與手冊。
- 共用檔只加自己的 router、PUBLIC_ROUTES、模型註冊與 outbound 宣告；不改 sheets、元件與 styles.css。
- migration 接 b0802d6f9a31（M2 查驗域重建），是目前唯一的 head。
- 驗證：輸入／圖片／限流併發、三模式、替身 worker／Reply-To／清理、SQLite／PostgreSQL、前端互動、真瀏覽器與版面量測；禁止真的外寄。
