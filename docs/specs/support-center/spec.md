# 支援中心與使用單位部署設定規格

**代碼**：`SUP`　**Phase**：P7（第一批；手冊各批不限 0.7.x，見[計畫](plan.md)）　**狀態**：草稿
**前置規格**：`authentication`、`api-conventions`、`ui-design-system`、`pilot-install`
**引用意圖**：[PR-01](../../intents/02-principles.md#pr-01)、[PR-14](../../intents/02-principles.md#pr-14)、[PR-17](../../intents/02-principles.md#pr-17)、[PR-19](../../intents/02-principles.md#pr-19)、[KD-09](../../intents/03-decisions-and-stack.md#kd-09)、[KD-70](../../intents/03-decisions-and-stack.md#kd-70)、[KD-71](../../intents/03-decisions-and-stack.md#kd-71)、[KD-73](../../intents/03-decisions-and-stack.md#kd-73)、[KD-77](../../intents/03-decisions-and-stack.md#kd-77)
**被擋議題**：無；忘記密碼的自助方案屬 [#966](https://github.com/speko-tw/inspect-flow/issues/966)；[#964](https://github.com/speko-tw/inspect-flow/issues/964) 的系統內回報與現場代號已納入本規格，依負責人指示同一 PR 落地規格與實作。

本規格的設計來源是支援頁設計說明與[負責人核可的可點原型](https://claude.ai/artifact/Gxdp3VnhhfjVhdUC6tDctw)（#965、#968）。負責人的裁定與確認標「負責人」；協調者暫定的項目標 SUP-D1～D5（[待釐清](#待釐清)），**不是負責人裁定**，負責人可推翻。「使用單位」指付費部署這套系統的公司，不用「業主」，原因見 [04-glossary.md](../../intents/04-glossary.md)。

## 目的

任何人（含未登入、必須改密碼的人）都能在支援頁找到自己使用單位的聯絡窗口、自己查操作手冊與 Q&A，並把系統問題回報給開發商；部署人員用一份設定檔，就能把同一個映像檔變成特定使用單位的樣貌（名稱、Logo、環境標籤、支援窗口）。（依據：負責人裁定（[#965：支援頁不需登入](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516088134)）、負責人裁定（[#965：部署時從設定檔讀取](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516299096)）；[KD-77](../../intents/03-decisions-and-stack.md#kd-77)）

## 範圍

**包含**：

- 公開的支援頁、操作手冊與 Q&A 的路由、版面與規則（內容正文由各批 issue 撰寫，本規格只定結構與規則）。
- 入口：帳號選單「支援」、登入頁與首次設定頁的「需要協助？」；登入頁的「忘記密碼？」依郵件模式連到重設頁或支援頁聯絡窗口。
- 回報信格式（自 `ui-design-system` UDS-R21 接手）與系統資訊。
- 部署設定檔：格式、欄位、驗證、降級、公開端點與白名單、Logo、檢查指令、範例檔，以及登入頁、首次設定頁與支援頁的使用單位識別。
- 登入後沒有任何可用頁面時的歡迎頁（#1155）：使用單位識別、白話指引、聯絡窗口與資源連結。
- 手冊的內容存放、建置檢查與維護規則。

**不包含**（注明移到哪裡）：

- 登入後頁首的使用單位 Logo 與名稱、頁面標題、PWA `short_name`／`theme_color`：後續 issue（見[計畫](plan.md#延後)）。
- `support.links[]`、`login.welcome_text`、預設時區單一來源、SVG Logo、主色預設色盤、啟動時把設定注入 `index.html`、時效公告：後續 issue（見計畫）。
- 登入頁色線與密碼顯示鈕、找不到頁面的「需要協助？」、問題分流晶片與雙欄對照表、bigram 搜尋、詞彙代換、`specs` 反向 CI、nginx `limit_req`／`X-Robots-Tag`：後續批次。
- 忘記密碼後端與 token 流程：由 authentication AUT-R57～R58／R64（#966）負責，本規格負責支援入口與說明。
- 報告用公司資料與公司 Logo：維持資料庫，見 `domain-model` DOM-R80～DOM-R82 與 [KD-73](../../intents/03-decisions-and-stack.md#kd-73)。
- 報告、信件與 PDF 使用的 Logo：只用資料庫的公司 Logo，不用部署 Logo（SUP-R37）。
- `compose.yaml`、`.env.example`、`check-compose-config.py` 與安裝說明的細節：屬 `pilot-install`（DPL-R10～DPL-R12）。
- 手冊各章正文：#971～#978。
- 映像內系統套件（Debian 基底、LibreOffice、Noto CJK 字型）的授權聲明：SUP-R44 只涵蓋前端與後端套件，系統套件另案處理（#994 範圍的其餘部分）。

## 使用情境

- 現場人員忘記密碼，在登入頁按「需要協助？」，不登入就看到使用單位的窗口電話，一點就撥出去。
- 內業人員不知道某頁怎麼用，從帳號選單進支援頁，在搜尋框輸入關鍵字，讀到對應的手冊頁。
- 使用者遇到畫面錯誤，在支援頁填寫回報並附圖；無法代寄時複製內容自行寄信。
- 部署人員為新的使用單位複製範例設定檔、填入名稱、Logo 與窗口，先執行部署前檢查，再重啟；登入頁立刻換成該使用單位的樣貌，頁尾仍是 InspectFlow 與 SPEKO。
- 必須改密碼的新帳號在 `/settings` 被鎖住時，仍能開啟支援頁問人。

## 需求

用「必須／應／得」，每條附依據；來源只是建議的，不得寫成「必須」。專家設計與協調者暫定的項目，只有安全邊界、對外契約與可測的限制寫成「必須」，其餘用「應」。

### 路由、公開性與入口

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SUP-R01 | 下列路由**必須**不需登入即可開啟，且支援以 `INSPECTFLOW_BASE_PATH` 子路徑部署：`/support`（錨點 `#contact`、`#help`、`#report`）、`/support/manual`、`/support/manual/:slug`、`/support/faq`、`/support/faq/:id`。前端連結**必須**用 Router 的 `Link`（basename 已處理子路徑）；前端 `ROUTES` 登記為公開，並納入路由掃描清單與前後端存取清單。後端沿用既有 SPA fallback，不新增頁面路由。 | 必須 | 負責人裁定（[#965：支援頁不需登入](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516088134)）、負責人追加（[#965：支援頁三區塊](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516259948)）；DPL-R09 |
| SUP-R02 | 支援路由必須用可選登入外殼；開頁僅沿用既有 `/auth/me` 推導外框與能力，以及既有公開 profile，不得新增 API 呼叫。唯一可傳入回報表單的帳號值是信箱預填，可修改，不帶姓名或公司。開頁不新增 API 的限制不含使用者按下送出；公開回報端點不讀登入狀態。 | 必須 | 負責人指示，[#964](https://github.com/speko-tw/inspect-flow/issues/964) |
| SUP-R03 | 公開支援資訊不得含資料庫專案、公司與使用者資料。回報只接受使用者自填描述、回信信箱、代收姓名及自選圖片；系統資訊為頁面路由樣板、可信網站、伺服器版本與 commit、收到當下 UTC、裝置及瀏覽器主要版本、非公開現場代號、回報編號。 | 必須 | 負責人指示，[#964](https://github.com/speko-tw/inspect-flow/issues/964) |
| SUP-R04 | 入口**必須**有：（1）帳號選單依序為「設定」「支援」「登出」，必須改密碼的鎖定狀態下選單仍在、也要有「支援」；（2）登入頁與首次設定頁的「需要協助？」（SUP-R13、SUP-R15）；（3）頁尾**不得**有回報或支援連結（UDS-R21、#963）。找不到頁面的入口是後續批次。 | 必須 | 負責人裁定（[#965：支援頁不需登入](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516088134)）；負責人追加（[#965：支援頁三區塊](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516259948)）；[負責人指示（#963：頁尾移除回報、入口改到支援頁）](https://github.com/speko-tw/inspect-flow/issues/963#issuecomment-7516006080) |
| SUP-R05 | 從各入口進支援頁時，以 `location.state.from` 傳來源頁，**只存 pathname**（不含 query、hash）。回報信的「頁面」把它轉為路由樣板（例如 `/tasks`、`/projects/:projectId`，不含實際 ID）：從登入頁、首次設定頁來是 `/login`、`/setup`，直接開啟沒有來源時寫 `/support`，對不到路由寫「未對應頁面」。支援頁左上返回：已登入回來源頁，未登入回登入頁。 | 必須 | UDS-R21（路由樣板規則）；[PR-14](../../intents/02-principles.md#pr-14)（不外洩 ID 與個資）；來源頁規則為專案設計所定，核可原型已呈現 |

### 支援頁

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SUP-R06 | 支援頁依序保留 `#contact`、`#help`、`#report` 三區塊及開源授權。頁首用「登不進去、忘記密碼、看不到功能」「不知道怎麼操作」「畫面出錯、系統壞了、傳不上去」三個分流按鈕，捲到對應區並聚焦。區塊①②內容不變。 | 必須 | 負責人指示，[#964](https://github.com/speko-tw/inspect-flow/issues/964) |
| SUP-R07 | 區塊 ① 每位窗口一張卡，**必須**呈現職稱（或名稱）、`scope`（可以問什麼）、電話（有 `tel` 時為 `tel:` 撥號按鈕，沒有時只顯示 `phone`）、Email（`mailto:` 連結加「複製」按鈕）、服務時間與備註。桌機 2 欄、手機 1 欄，格線最小欄寬 `min(100%, 240px)`，長字串可換行。結尾小字：聯絡資料有誤或不通時，請用下方 ③ 通知開發商；一般窗口區**不得**放技術指令。已登入的系統管理員多一行連到〈維護支援窗口資料〉的連結，**只在該手冊頁存在時顯示**。 | 必須；應（欄寬、換行） | 負責人追加（[#965：支援頁三區塊](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516259948)）；負責人裁定（[#965：部署時從設定檔讀取](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516299096)）；核可原型 |
| SUP-R08 | 沒有窗口資料（通用模式或 `contacts` 為空）時，區塊 ① **必須**顯示虛線框「你們公司尚未提供支援窗口資料。請先問你的主管或系統管理員。如果是系統本身的錯誤，可以直接回報給開發商。」並就地附「回報系統問題」按鈕（跳到 ③）；系統管理員另附連到〈維護支援窗口資料〉的連結（頁面存在時）。畫面**不得**出現設定檔、環境變數等字眼。端點逾時、5xx 或回應格式不符時，區塊內顯示「暫時無法載入聯絡窗口資料」與緊鄰的「重試」按鈕；② ③ **不得**依賴這支 API。 | 必須 | 負責人追加（[#965：支援頁三區塊](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516259948)）；負責人裁定（[#965：部署時從設定檔讀取](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516299096)）；核可原型 |
| SUP-R09 | 區塊 ② **必須**有搜尋框與兩張入口卡「操作手冊」「常見問題 Q&A」。已知來源頁時**應**顯示「看這一頁的說明」，對應表來自手冊 front matter 的 `route`；未登入從登入頁來時顯示「看『登入與第一次改密碼』」。 | 必須；應（提示） | 負責人裁定（[#965：支援頁不需登入](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516088134)）（手冊連結放在支援頁）；核可原型 |
| SUP-R10 | 回報只問三件事：固定問題類型、描述（2000 字）及必填回信信箱（254 字）。選帳號／操作類問題先引導窗口，仍可繼續。可選窗口代收並必填姓名（100 字）；窗口讀不到仍可填信箱。就地提供常見網域拼字建議。送出前可展開查看系統資訊，版本與時間標示送出時記錄，現場代號只顯示「由系統附上」。送出使用共用 Form，擋重複與輸入法 Enter，等圖片處理完成。告知預設「信箱只用來回覆這次回報，由開發商支援人員查看」，待負責人確認。 | 必須 | 負責人指示，[#964](https://github.com/speko-tw/inspect-flow/issues/964) |
| SUP-R11 | 公開 `POST /api/v1/support/reports` 用 multipart，固定收件者 `support@speko.tw`，請求與部署都不能改。多餘欄位回 422。使用者信箱為單一 Reply-To，取代部署值，不寄確認或副本。主旨 `[InspectFlow][<現場代號>] <問題類型>｜<回報編號>`，未設代號時省略。內文描述在先，其次自填未驗證的回信資訊及系統資訊；HTML 跳脫且保留換行。頁面樣板上限 200 字，各段英數、底線、連字號或冒號參數，拒絕 UUID、純數字、query 與 hash，不合法改為「未對應頁面」。網站只取 PUBLIC_BASE_URL 去 scheme／尾斜線，不信 Host。允許使用者自行選擇 PNG／JPEG 圖片，不自動截圖。 | 必須 | 負責人指示，[#964](https://github.com/speko-tw/inspect-flow/issues/964) |
| SUP-R12 | 前端**必須**把部署設定檔與手冊內容當不可信輸入：`tel:`、`mailto:` 的 href 只由通過驗證的值組成並用 `encodeURIComponent`；其餘欄位一律純文字渲染，**不得**用 `dangerouslySetInnerHTML`；任何連結的 href scheme 只允許 `http`、`https`、`mailto`、`tel` 與站內路由。 | 必須 | [PR-14](../../intents/02-principles.md#pr-14)；專家設計（非負責人裁定） |

### 登入頁、首次設定頁與使用單位識別

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SUP-R13 | 登入頁**必須**在密碼欄下方、登入鈕上方只放「忘記密碼？」與「需要協助？」兩個連結。「忘記密碼？」依 SUP-R33 的 `auth.password_reset_enabled`：true（dry-run／on）連到 `/forgot-password`；false（off）連到 `/support#contact`。公開 profile 載入中、失敗或無效時按 false 處理，連到 `/support#contact`；不另顯示說明段落。dry-run 且有 `environment_label` 時不在登入頁顯示郵件提示。「需要協助？」連到 `/support` 並帶 `from='/login'`。401 登入錯誤只顯示 AUT-R06 通用訊息；503 顯示簡短忙碌訊息，其他網路錯誤顯示簡短連線錯誤；錯誤框不重複提供求助文字或連結。欄位空白錯誤不附加求助連結。 | 必須 | 負責人裁定（[#965：支援頁不需登入](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516088134)）；登入頁只留兩個入口及失敗訊息精簡依[負責人指示（#1235）](https://github.com/speko-tw/inspect-flow/issues/1235)；旗標行為依 SUP-R16；AUT-R06、AUT-R29 |
| SUP-R14 | 登入頁與首次設定頁不得依賴新增 API：支援連結仍是純前端路由。忘記密碼入口只讀既有 GET /api/v1/deployment/profile 的 `auth.password_reset_enabled`（SUP-R33／PDP-R39），不新增公開設定端點。profile 失敗、逾時、缺漏該欄位時當 false，「忘記密碼？」連到 `/support#contact`，登入與首次設定照常且不顯示載入錯誤；登入頁保留兩個入口（SUP-R13），不顯示郵件提示。LoginPage／SetupPage 不得 import 支援頁本體，支援手冊仍獨立 lazy-load 並通過 check:split。 | 必須 | KD-77、KD-81；SKL-AC03、AUT-R29；公開衍生旗標及失敗預設為規格設計，非負責人裁定；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| SUP-R15 | 首次設定頁（`/setup`）**必須**在設定碼欄位下方放「需要協助？」，連到 `/support`（`from='/setup'`），文案**應**為「設定碼或首次設定有問題？請聯絡部署這個系統的人員或開發商」。 | 必須；應（文案與位置） | 負責人裁定（[#965：支援頁不需登入](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516088134)）；核可原型 |
| SUP-R16 | 模式依 PDP-R39：off 不提供 Email 忘記密碼入口，登入頁「忘記密碼？」連到支援頁聯絡窗口，由 Admin 設臨時密碼；dry-run／on 由公開布林 `auth.password_reset_enabled` 提供登入頁的重設連結。profile 讀取失敗時登入頁依 SUP-R14 使用 off 的支援頁後備。on 請求固定回「若帳號存在，已寄出重設信」，dry-run 固定回「若帳號存在，已建立重設要求；此環境不會寄出實際郵件」，各模式內對所有帳號資格與限流結果回應一致，只對符合 AUT-R58 者排程；dry-run 只記安全化伺服器紀錄、不真寄。登入頁不顯示 `mail_delivery_notice`，避免與只保留兩個入口的 SUP-R13 衝突；重設要求頁依本條的正式／模擬固定回應說明結果。收不到信保留窗口及 Admin 強制更正 email 後重寄驗證的出口。所有臨時密碼登入不論模式、SMTP 或未驗證 email 都直接以現密碼＋新密碼完成並進系統，之後才提示驗證 email。內建 admin 只走伺服器救援。登入頁、手冊及 Q&A 一致，保留「忘記密碼怎麼辦」現場故事、不要寄密碼給開發商的提醒。 | 必須（提供寄信重設）；其餘為規格設計契約 | [負責人要求寄信自助重設](https://github.com/speko-tw/inspect-flow/issues/1208)；[登入入口精簡](https://github.com/speko-tw/inspect-flow/issues/1235)；KD-79；#966；模式、回應及後備細節為規格設計，非負責人裁定 |
| SUP-R17 | 登入頁、首次設定頁卡片頂端與支援頁頁首**必須**顯示使用單位識別：有 Logo 時顯示 Logo（高度上限 56px，用 profile 的寬高預留空間），有名稱時顯示名稱；Logo 旁有名稱時 Logo 的 `alt=""`，只有 Logo 時 `alt` 依序取 `logo_alt`、`display_name`、「使用單位標誌」。深色主題用 `logo_dark`，沒有則同一張圖放在白色底板上（不反相、不改色）；兩張 `<img>` 以 CSS 依主題切換，不用 JavaScript。profile 失敗、逾時或圖片載入失敗時**必須**維持通用版（只有產品名）、不顯示錯誤，Logo 載入失敗改顯示名稱文字。profile 回來後**應**淡入。登入後頁首的識別不在本規格。 | 必須；應（淡入） | SUP-D1（非負責人裁定）；專家設計；[KD-77](../../intents/03-decisions-and-stack.md#kd-77) |
| SUP-R18 | 系統名稱固定為 InspectFlow，頁面標題維持「InspectFlow 工程查核系統」。使用單位的 `display_name` 只在系統名稱之外加識別，**不得**取代系統名稱，也**不得**作為任何驗證、授權或邏輯判斷依據。 | 必須 | SUP-D2（非負責人裁定）；[KD-77](../../intents/03-decisions-and-stack.md#kd-77) |
| SUP-R19 | `environment_label` 有值時，登入卡片與支援頁**必須**以文字徽章顯示：純文字，色彩不由使用單位指定，不做色線與頁首；沒有值就不顯示（只有非正式環境才填）。 | 必須 | SUP-D3（非負責人裁定）；專家設計 |
| SUP-R20 | SPEKO 頁尾**不得**被設定覆蓋：頁尾元件**不得**接受任何設定輸入、只吃版本；設定檔**不得**有關閉或替換 SPEKO Logo 的欄位（寫了只會得到「未知欄位」警告）。使用單位 Logo 與 SPEKO Logo 不並排、不同列、不比大小；使用單位 Logo 永遠不出現在頁尾，只用 `max-height`、`max-width` 限制，**不得**用 `position: fixed` 或 `absolute`，不得疊到頁尾。頁尾仍須符合 UDS-R21、UDS-R22。 | 必須 | [KD-77](../../intents/03-decisions-and-stack.md#kd-77)（負責人確認的三層分工）；UDS-R22 |
| SUP-R46 | 登入後沒有任何可用頁面（沒有專案、也沒有管理權）時，`/welcome` **必須**顯示歡迎頁，由上而下為：頂端識別區（沿用 SUP-R17、R18 的規則：歡迎頁的 Logo 高度上限為 40px（取原型值，比 SUP-R17 的 56px 上限更小）、有名稱時 `alt=""`、深色主題用深色版或白底板；版面為 Logo 在左，右側上行是使用單位名稱（1rem、粗）、下行是小字「InspectFlow 工程查核系統」（0.8125rem），兩行靠左堆疊、行距收緊並與 Logo 垂直置中，各寬度相同；寬 Logo（例如 4:1）在窄螢幕縮小，不得把小字擠成多行；沒有 Logo 與名稱時只剩產品名）、標題「先確認你的帳號可以使用哪些功能」與一句與位置、狀態無關的白話說明（「你可以先看操作指引，再向公司窗口詢問開通。」，不寫「下方」「聯絡資訊」）、「帳號已建立，尚未加入專案」狀態、「你現在可以做什麼」兩步（第 2 步依有無窗口切換：有窗口寫「請聯絡負責開通權限的公司窗口」，沒有窗口寫「請詢問提供你帳號的人或系統管理員」，兩種情況都**不得**同時出現兩句；載入中用中性文案「請聯絡能幫你開通權限的人」，載入完成不整句換掉，主要按鈕的位置先預留）、操作資源連結（操作手冊、常見問題、支援頁，連到 `/support/manual`、`/support/faq`、`/support`，帶 `from='/welcome'`；桌機一列、手機直向清單）。profile 失敗、逾時或沒有設定時**必須**退回通用版（識別區只有產品名），識別區不顯示錯誤（窗口卡的讀取失敗提示見 SUP-R48）；profile 回來時識別區**應**淡入（SUP-R17）。這是頁面本體，不是登入後頁首；登入後頁首的識別仍不在本規格。 | 必須 | [#1155](https://github.com/speko-tw/inspect-flow/issues/1155)；負責人走查核可原型（2026-12-17，`ui-design-system/ui-welcome-prototype.html`）；SUP-R17、R18 |
| SUP-R47 | 歡迎頁的聯絡窗口**必須**讀與支援頁區塊 ① 同一份資料（`GET /api/v1/deployment/profile` 的 `support.contacts`，#965），**不得**另建設定、**不得**讀專案或公司的資料庫資料。有窗口時以窗口卡顯示每位窗口的窗口、可以詢問、服務時間、電話、共用信箱與備註（有值才顯示）；電話與信箱依 SUP-R12 只有通過驗證才成為 `tel:`、`mailto:` 連結，內容一律純文字。有窗口時才有主要按鈕「聯絡公司窗口」，作用是把視線與焦點帶到窗口卡（手機上窗口卡在內容下方，已在畫面內時不捲動）；窗口卡標題下有一句「需要開通專案或功能時，可以聯絡負責窗口。」 | 必須 | #965；SUP-R07、R12；#1155 |
| SUP-R48 | 沒有設定窗口時，窗口卡**必須**只用一段話寫「目前沒有設定聯絡窗口。請詢問提供你帳號的人，或聯絡系統管理員，請他協助確認專案權限。」，**不得**重複說兩次；沒有窗口時**不顯示**主要按鈕（沒有可帶往的對象，操作手冊連結已在下方）；**不得**虛構任何功能，也**不得**出現「設定檔」「環境變數」字眼。profile 載入失敗時窗口卡顯示「暫時無法載入聯絡窗口資料」與「重新載入」（按鈕 ≥ 44px），並**只**加一句「請詢問提供你帳號的人，或聯絡系統管理員，請他協助確認專案權限。」，**不得**說「目前沒有設定聯絡窗口」（讀取失敗時不知道有沒有）；按「重新載入」後焦點**必須**移到窗口卡，不得掉到頁面頂端（UDS-R18）；載入中顯示「載入窗口資料中…」。版面 360 與 1280 寬、淺色與深色都**必須**可用（375 寬另列於 SUP-AC40），全頁文字靠左，獨立操作元件 ≥ 44px，沒有 fixed、absolute 定位，只用既有語意 token。本頁只讀；管理員維護窗口資料的後台**不在**本規格（#1155 不實作）。 | 必須 | #1155；負責人要求全頁靠左；SUP-R43 |

### 手冊與 Q&A

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SUP-R21 | 手冊與 Q&A **必須**是網站內容的一部分、另外撰寫，不沿用 `docs/user-guide/`；以 wiki 加 Q&A 的方式設計，涵蓋基本操作、各角色與各頁面。章節為：A 開始使用（所有人）、B 角色入門（現場、內業、主管、系統管理員）、C 頁面說明（依導覽列結構）、D 名詞與狀態、Q&A。內容**必須**分批上線（[計畫](plan.md)），**未上線的功能不寫進手冊**，`draft: true` 的頁面正式建置不收。`docs/user-guide/` 在第 4 批（管理員章節）上線後才標「以支援頁為準」，不刪 `images/`。 | 必須 | 負責人裁定（[#965：支援頁不需登入](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516088134)）（1、2）；負責人指示（[#965：手冊分批](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516151591)）；協調者決定（設計第 1 輪審查：舊 user-guide 在管理員章節上線後才標「以支援頁為準」，非負責人裁定） |
| SUP-R22 | 手冊版型**應**固定：角色入門含「你是誰、你能做／不能做、典型的一天（編號步驟）、會用到的頁面、卡住了（連 Q&A）」；0.8 起，依功能撰寫的章節（開單、現場填寫、缺失、更正與作廢、檢查表、位置與批次、概況、成員與角色、報告、結案）改用故事版型：一句話、小故事（現場人物）、編號步驟、為什麼這樣設計、卡住了；其餘頁面說明（範本庫、報告樣板、人員與公司、逾期信）仍用「一句話、誰看得到、怎麼進來、畫面導覽、可以做的事、狀態與標籤、常見狀況、相關頁面」七段；名詞對照頁為查表型。front matter 有 `route`、`roles`、`updated_for`；Q&A 標題用使用者的說法，先一句短答、再原因與編號步驟，最後連到手冊或回報，並標 `category`、`roles`、`aliases`。v1 不放截圖（會過期且不得含真實資料），用線框示意。 | 應 | 專家設計（參考 Diátaxis）；核可原型 |
| SUP-R23 | 手冊與 Q&A 頁頂**應**有三個分頁「手冊｜Q&A｜聯絡與回報」；每篇文末**應**有「這篇沒有解決你的問題？→ 找窗口／回報給開發商」。桌機為左側目錄、文章與右側「本頁目錄」（≥60rem），手機目錄收成文章上方的摺疊區，以明確的展開／收合提示及 `aria-expanded` 呈現狀態，換篇與斷點變更後仍須一致。搜尋在前端（索引於建置時產生）；第一批是子字串比對（標題、別名、內文，Q&A 優先於手冊），結果標示類型並反白命中片段，無結果就地提示「換個說法試試，或直接找窗口／回報」。點進搜尋結果**應**立即退出搜尋、把焦點移到文章標題，文章上方有「← 回到搜尋結果『關鍵字』」；`/` 聚焦搜尋框、`Esc` 清除，提示只在有實體鍵盤的裝置顯示。 | 應 | 專家設計；核可原型；[#1156 試用回饋](https://github.com/speko-tw/inspect-flow/issues/1156)（同 PR 澄清） |
| SUP-R24 | 手冊內容**必須**是 repo 內的 Markdown（含 front matter），隨前端建置、隨系統版本發行，不存資料庫、不用外部 wiki。載入**應**優先零相依（Vite `import.meta.glob` 的 `?raw` 加小型解析器）；語法子集為二、三級標題、段落、有序與無序清單、表格、粗體、站內連結 `[[slug]]`、提示框 `:::tip`／`:::warn`。手機表格以附欄名的列卡呈現，保留表格與欄位語意；提示框依 UDS-R35 使用 1px 全框及前綴符號。渲染成 React 元素，**不得**用 `dangerouslySetInnerHTML`；內容**不得**含專案、公司、使用者的真實資料。若子集不夠而新增解析器，**必須**是開發相依、鎖定版本並關閉原始 HTML。 | 必須；應（零相依、語法子集） | 專家設計；[PR-14](../../intents/02-principles.md#pr-14)；負責人裁定（[#965：支援頁不需登入](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516088134)）；[#1156 試用回饋](https://github.com/speko-tw/inspect-flow/issues/1156)（同 PR 澄清） |
| SUP-R25 | 手冊第一批的建置檢查**必須**在 CI 失敗時擋下：front matter 欄位齊全、型別正確；站內連結都找得到目標；slug 與 FAQ id 唯一、符合 `[a-z0-9-]`，且固定、不隨標題改名；`draft: true` 的頁面不收進正式建置。「`ROUTES` 每條需要登入的產品路由都有頁面說明」先做成警告、不擋 CI。 | 必須；警告（路由對應） | 協調者決定（設計第 1 輪審查：建置檢查先縮減，非負責人裁定）；專家設計 |
| SUP-R26 | 功能變動（文案、權限、路由）時，**應**在同一個 PR 更新對應的手冊頁；使用者回報「說明有誤」走支援頁回報；發版前檢查**應**加「手冊走查」（逐角色照入門章節走一遍，`updated_for` 落後 2 個次版號以上的頁面列出複核）。PR 範本勾選項與審查準則新條**另開任務**，不在第一批。 | 應 | 專家設計；協調者決定（設計第 1 輪審查，非負責人裁定） |

### 部署設定檔與公開端點

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SUP-R27 | 同一個映像檔搭配不同的部署設定檔，**必須**得到不同使用單位的樣貌。設定檔只放顯示與聯絡用的背景資訊，**不得**含：改變行為或授權的欄位（功能或模組開關、權限、密碼政策）、機密（密碼、金鑰、token、連線字串）、專案／人員／公司資料。`INSPECTFLOW_BASE_PATH`、逾時、鎖定門檻等基礎設施設定維持環境變數。 | 必須 | [KD-77](../../intents/03-decisions-and-stack.md#kd-77)；負責人裁定（[#965：部署時從設定檔讀取](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516299096)）；負責人澄清（[#965：與公司資料的界線](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516314705)）；[PR-14](../../intents/02-principles.md#pr-14) |
| SUP-R28 | 設定檔路徑由環境變數 `INSPECTFLOW_DEPLOYMENT_CONFIG`（容器內檔案路徑）指定；未設定就是通用模式，啟動日誌 INFO 一行。格式為 TOML（Python 標準函式庫 `tomllib`），以 `utf-8-sig` 讀取（吃掉 Windows 編輯器的 BOM）。設定檔與 Logo 放在同一個唯讀掛載目錄，TOML 內的 Logo 只寫檔名。檔案裡寫的**所有**內容都視為對未登入者公開，範例檔頭與部署文件**必須**明寫；v1 沒有任何不公開欄位。 | 必須 | [KD-77](../../intents/03-decisions-and-stack.md#kd-77)；負責人裁定（[#965：部署時從設定檔讀取](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516299096)）；SUP-D4（TOML，非負責人裁定） |
| SUP-R29 | 設定檔結構**必須**是 `schema_version`（整數，目前為 1）加三個區段，欄位如[資料](#資料)所列：`[identity]`（`display_name`、`environment_label`、`site_code`）、`[branding]`（`logo`、`logo_dark`、`logo_alt`）、`[[support.contacts]]`。`schema_version` 支援當前與前一版：新增選填欄位不升版（舊映像讀新檔時，對未知欄位只警告）；更名、移除或語意改變才升版；欄位淘汰先保留並警告一個次版本；檔案版本比映像支援的新時，ERROR 並進入通用模式。欄位文件表與驗證模型**應**用測試比對一致。 | 必須；應（測試比對） | 專家設計；SUP-D4 |
| SUP-R30 | 啟動載入與部署前檢查**必須**共用同一套驗證：所有字串欄位拒絕控制字元（含換行），純文字、不支援 HTML 與 Markdown，並有長度上限（見資料表）；email 用 pydantic `field_validator` 加簡單 regex，不新增 `email-validator` 相依；`tel` 只允許 `+`、`0-9`、`,`，省略時只顯示 `phone`、不提供撥號鈕；`site_code` 限 `[A-Za-z0-9._-]`；`contacts` 最多 10 筆，每筆至少有 `phone` 或 `email`。 | 必須 | 專家設計；[PR-14](../../intents/02-principles.md#pr-14)；欄位上限為規格設計（非負責人裁定） |
| SUP-R31 | 設定檔內容有誤時，系統**不得**拒絕啟動，而是 ERROR 日誌加降級（例外：這是純顯示資料；`validate_auth_settings()` 與 `get_base_path` 屬行為相關設定，錯了仍擋啟動）。降級規則見下表。日誌**只印欄位路徑與原因，不印值**（值可能是個資）；啟動時 INFO 摘要「部署設定檔已載入（schema 1，N 位窗口，略過 M）」。 | 必須 | 協調者決定（設計第 1 輪審查：設定檔內容錯誤降級、不拒絕啟動，非負責人裁定）；[PR-14](../../intents/02-principles.md#pr-14) |
| SUP-R32 | 缺漏時**必須**用通用預設，空檔、沒有檔與通用模式等價，任何缺漏都**不得**讓登入頁或支援頁壞掉。矩陣見下表。 | 必須 | 專家設計；[KD-77](../../intents/03-decisions-and-stack.md#kd-77) |
| SUP-R33 | `GET /api/v1/deployment/profile` **必須**不需登入，回應由獨立的 `PublicDeploymentProfile` 模型**逐欄位**組出，**不得**對整個設定物件做 `model_dump`。白名單另增 `auth.password_reset_enabled`（必填布林，由 PDP-R39 的已驗證模式衍生，off=false，dry-run／on=true，與 TOML 內容及帳號存在無關）及 `auth.mail_delivery_notice`（固定字串「此環境不會寄出實際郵件」，僅 dry-run 且 environment_label 有值時回此字串，其他為 null）；這是 KD-77／KD-81 明定的執行期安全顯示例外，不是開放公開 TOML 的功能設定，不讀資料庫或寄送紀錄，也不提供 SMTP／原始模式／機密。既有白名單為 `identity.display_name`、`identity.environment_label`、`branding.logo`（`alt`；`light`＝`{version, width, height}`；`dark`＝同樣三欄或 `null`＝沒有深色版；各主題圖**各自**帶版本與尺寸，**不回 URL**）、`support.contacts[]`（`title`、`name`、`scope`、`phone`、`tel`、`email`、`hours`、`note`）；`site_code`、`schema_version`、檔案路徑與日後新增的欄位預設**不公開**，要公開須在公開模型明確加入。資料來自啟動時算好的記憶體物件，**不碰資料庫、不讀 Cookie 與 Session**，無 `Set-Cookie`、無 `Vary: Cookie`。通用模式回 200 與空資料（`contacts` 為空陣列、`logo` 為 `null`），**不得**回 404。`Cache-Control` 為 `no-cache`（可加 ETag），讓重啟換檔後重新整理就拿到新值。應用層不做速率限制（常數大小、記憶體來源、沒有輸入參數）；這不豁免 AUT-R57 的寄信端點限流。 | 必須 | 負責人裁定（[#965：支援頁不需登入](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516088134)）；負責人裁定（[#965：部署時從設定檔讀取](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516299096)）；[PR-14](../../intents/02-principles.md#pr-14)；API-R16；衍生 auth 欄位為規格設計，非負責人裁定；`no-cache` 取代設計初稿的 `max-age=300`（專家設計：與「重啟後核對」矛盾）；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| SUP-R34 | 部署 Logo **必須**只接受 PNG、WebP、JPEG，以 Pillow 實際解碼為準、不信副檔名；**不得**接受 SVG 與動圖。檔名限 `[A-Za-z0-9._-]{1,64}`，解析後必須仍在設定目錄內（防 `..` 與符號連結逃逸）。原檔 ≤ 1 MiB、≤ 4,000,000 像素；處理後重編為 RGBA PNG、去除 metadata、最長邊 ≤ 800px、輸出 ≤ 512 KiB，超過者視為不合法。啟動時**一次**讀檔、驗證、重編並放進記憶體，各主題圖片**各自**以處理後（重編後）PNG 位元組的 SHA-256 前 12 碼為該圖的 `version`（兩張圖互不牽連，只換深色圖時淺色版的 `version` 不變），執行期間不再讀磁碟。解碼與檢查**應**與公司頁 Logo（DOM-R81）共用同一個帶參數的函式，DOM-R81 的行為與測試不變。任何 Logo 失敗時 ERROR（只印欄位路徑與原因，不印檔案內容）、視為無該 Logo，其他設定照常；只有 `logo_dark`、沒有 `logo` 時忽略並警告。 | 必須；應（共用函式） | 專家設計；DOM-R81；[PR-14](../../intents/02-principles.md#pr-14)；數值上限為規格設計（非負責人裁定） |
| SUP-R35 | `GET /api/v1/deployment/logo/{variant}`（`variant` 只能是 `light` 或 `dark`）**必須**不需登入。`?v=` 與**該 `variant`** 目前圖片的 `version` 相符時，回 `Cache-Control: public, max-age=31536000, immutable`、`ETag: "<雜湊>"`、`Content-Type: image/png`、`X-Content-Type-Options: nosniff`；沒帶 `v` 或不符時，回目前內容但 `no-cache` 加 ETag，**不得**給 `immutable`。`variant` 不是 `light`、`dark` 時回 422（共用驗證錯誤）；沒有該 Logo（含沒有深色版）時回 404。前端用 `withBasePath` 組 `…/api/v1/deployment/logo/{variant}?v=<該 variant 的 version>`（淺色與深色各用自己的 `version`），所以 profile 不回 URL（子路徑部署才會正確）。 | 必須 | 專家設計；API-R16；[PR-14](../../intents/02-principles.md#pr-14) |
| SUP-R36 | 兩條公開端點**必須**列入 `PUBLIC_ROUTES`（AUT-R18），並以契約測試鎖定：回應 JSON 鍵集合＝白名單；設定模型新增一個非公開欄位時，公開回應不會多出該欄；無 `Set-Cookie`、無 `Vary: Cookie`；快取標頭符合 SUP-R33、SUP-R35。 | 必須 | AUT-R18、AUT-R31；API-R16 |
| SUP-R37 | 三個 Logo **必須**分清、互相獨立、不自動同步：SPEKO Logo 內建在映像檔、只在頁尾、不可關閉；部署 Logo 來自設定目錄、只在系統外殼識別（本規格的位置）、可省略；公司 Logo 在資料庫、只用於公司頁與報告。部署 Logo **不得**用於報告、信件與 PDF。管理員在公司頁上傳 Logo 不會改變登入頁，管理員手冊與部署文件**應**寫明。 | 必須；應（文件說明） | [KD-77](../../intents/03-decisions-and-stack.md#kd-77)；[KD-73](../../intents/03-decisions-and-stack.md#kd-73) |
| SUP-R38 | 部署前檢查指令 `python -m app.cli.validate_deployment_config` **必須**用與啟動相同的驗證與 Logo 處理，以嚴格模式執行：任何錯誤都以非零結束碼結束，逐項輸出 `[OK]`、`[錯誤]`、`[警告]` 與欄位路徑和原因；權限不足（`EACCES`）要說成人話（例如「無法讀取 /config/inspectflow.toml：權限不足，請確認檔案權限為 644」）。結尾輸出「將會顯示」預覽與錯誤、警告數量。指令**應**提示：Logo 檔名大小寫不符（「找不到 `Logo.png`，但有 `logo.png`」）、欄位拼錯（用 `difflib`，「是否要寫 `support.contacts`？」）、SVG、檔案太大、解析度太低與轉檔建議。指令在部署人員自己的終端，**得**印名稱做預覽（伺服器日誌仍不印值）；**得**提供 `--strict` 讓警告也回傳非零。執行方式為 `docker compose run --rm --no-deps app python -m app.cli.validate_deployment_config`。 | 必須；應（提示）；得（預覽內容、`--strict`） | 協調者決定（設計第 1 輪審查，非負責人裁定）；專家設計 |
| SUP-R39 | 範例檔 `deploy/inspectflow.toml.example` **必須**只用示範資料（示範公司、`example.test`、`0000` 電話），頂端註解寫明「這個檔案裡寫的所有內容，都當作沒登入的人也看得到」、不要放密碼、金鑰、內部分機與 VPN 資訊、所有文字都要用雙引號包起來、修改後先執行部署前檢查再重啟。CI **必須**載入並驗證範例檔全數通過，防止範例與驗證規則漂移。 | 必須 | 專家設計；協調者決定（設計第 1 輪審查，非負責人裁定） |
| SUP-R40 | 設定檔與 Logo 以同一個目錄唯讀掛載，只掛給提供 HTTP 的服務；compose、`.env.example`、`check-compose-config.py` 與安裝說明的需求寫在 `pilot-install` 的 DPL-R10～DPL-R12，本規格不重複。 | 必須 | 負責人裁定（[#965：部署時從設定檔讀取](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516299096)）；DPL-R10～DPL-R12 |
| SUP-R41 | 設定檔修改後**必須**重啟才生效，**不做**熱載入。流程為：改檔、部署前檢查、重啟、看日誌摘要、開登入頁與支援頁核對（淺色與深色主題各一次）。日誌記載入摘要，**不得**記錄聯絡內容。設定檔變更由部署單位的變更管理負責（建議放維運 repo 並以 PR 審查），應用層沒有稽核。回滾映像時**應**連設定檔一起換回對應版本。部署文件**應**提醒窗口欄位填職稱與共用信箱或總機，不要填個人手機與私人信箱。 | 必須；應（回滾、提醒） | 專家設計；[PR-14](../../intents/02-principles.md#pr-14) |
| SUP-R42 | 以三份固定的測試設定（空、最小、完整）載入同一份程式，**必須**得到三種不同的登入頁、首次設定頁與支援頁外觀，且三種情況下 SPEKO 頁尾都存在、符合 UDS-R22。 | 必須 | [KD-77](../../intents/03-decisions-and-stack.md#kd-77)（同一映像檔多使用單位）；專家設計 |
| SUP-R43 | 支援頁採既有語意 token；360px 單欄、觸控至少 44px、200% 無整頁橫向溢出。結果用常駐 role=status，成功收據及送出失敗聚焦結果，欄位錯誤依 UDS-R18。手機主要操作沿用共用 BottomBar；手冊桌機 sticky 目錄維持 SUP-R45。不得用 alert、confirm 或 toast 代替就地結果。 | 必須 | 負責人指示，[#964](https://github.com/speko-tw/inspect-flow/issues/964) |
| SUP-R44 | 支援頁最底部（回報區之後）**必須**有未編號的「開源授權」區，不算 SUP-R06 的三個區塊。清單涵蓋前端 npm 與後端 Python 的**執行期**套件（不含開發工具），每筆有套件名、版本、授權類型、專案網址（有且為 https 才顯示）與授權全文。清單**必須**由 `scripts/licenses.py` 從 `package-lock.json`、`uv.lock` 與已安裝套件的資料產生並提交，**不得**手寫；產生不出授權類型或授權全文的套件**必須**讓產生失敗。套件 metadata 沒有的聲明（LGPL 要求隨附的 GPL 全文與使用聲明、wheel 內打包的原生函式庫授權）放在手維護的 `scripts/licenses-extra.json`，產生時疊到對應套件，`make check` 一併驗證。`make check` **必須**在鎖定檔與清單的套件集合不一致時失敗，並提示執行 `make licenses`。畫面**應**預設收合、展開才載入清單（獨立 chunk），可依來源與關鍵字篩選，每個套件的授權全文再各自預設收合；全文與所有欄位一律純文字（SUP-R12）；載入中、失敗（附「重新載入」）、沒有資料與沒有符合的套件，用共用 `EmptyState` 分開說明。映像內的系統套件（Debian 基底、LibreOffice、Noto CJK 字型）不在本條範圍，另案處理。 | 必須；應（畫面行為） | 負責人指示（[#994](https://github.com/speko-tw/inspect-flow/issues/994)，2026-12-09）；MIT 等授權要求保留授權聲明；SUP-R12、SUP-R43 |
| SUP-R45 | 手冊與 Q&A 文章右側本頁目錄**必須**以 IntersectionObserver 追蹤目前閱讀的段落，以 `aria-current="location"` 與既有選中樣式標示，任一時間至多一項；段落標題離開視窗後仍保留標示。捲到底時，**必須**標示最後一個標題在視窗內的段落。點擊目錄連結後焦點移至對應標題，保留預設錨點捲動，`prefers-reduced-motion` 時不得平滑捲動。點擊（或直接開帶錨點的網址、上一頁、下一頁）後，標示**必須**停在該項，即使頁面已在底部而無法再捲、同一項重複點也一樣；直到使用者自己再捲動才恢復上述閱讀線與到底規則，程式造成的錨點捲動不算使用者捲動；使用者的滾輪、觸控滑動、捲動鍵或拖曳捲軸一發生就解除，包含程式捲動尚未停止時。對應標題**必須**有短暫可見的提示；`prefers-reduced-motion` 時改為不動畫的靜態底色。 | 必須 | [#1046 內文〈負責人指示（2026-12-13）〉](https://github.com/speko-tw/inspect-flow/issues/1046) |

**降級規則（SUP-R31）**

| 情況 | 行為 |
|---|---|
| 未設定環境變數 | 通用模式，INFO |
| 已設定但檔案不存在、不可讀（含權限不足）、整檔非 TOML、`schema_version` 缺或不支援 | ERROR 加通用模式（整檔視為無效） |
| `identity` 或 `branding` 區段有欄位不合法 | ERROR；只丟掉該欄位（Logo 問題見 SUP-R34），其他欄位與區段照常 |
| 某一筆 `support.contacts[i]` 不合法 | ERROR；只丟掉那一筆，其餘窗口照常 |
| 未知欄位 | WARNING（只印欄位路徑），忽略 |

**缺漏預設矩陣（SUP-R32）**

| 缺什麼 | 系統行為 |
|---|---|
| 整個檔案或沒掛載 | 登入頁只有「InspectFlow 工程查核系統」；支援頁窗口區顯示空狀態與「回報系統問題」；沒有徽章 |
| `identity.display_name` | 不顯示使用單位名稱；頁面標題不變 |
| `identity.environment_label` | 沒有徽章 |
| `branding.logo` | 純文字：有名稱就顯示名稱，沒有就只有產品名 |
| 只有 `logo`、沒有 `logo_dark` | 深色主題把同一張圖放在白色底板上；不自動反相、不改色 |
| 只有 `logo_dark`、沒有 `logo` | 忽略並警告，視為無 Logo |
| `support.contacts` 為空 | 空狀態（SUP-R08） |
| 任一欄位或一筆窗口不合法 | 只丟掉該欄位或該筆，其餘照常 |

## 資料

本規格不新增資料庫實體。使用單位的背景資訊只存在部署設定檔，不進資料庫、不進 repo（範例檔除外）；公司頁與公司 Logo 的資料維持 `domain-model` DOM-R80～DOM-R82。

**部署設定檔欄位**（均視為公開；v1 沒有不公開欄位。「公開」欄指是否進公開 profile）：

| 區段與欄位 | 型別與限制 | 必填 | 公開 | 用途 |
|---|---|---|---|---|
| `schema_version` | 整數，目前 1 | 是 | 否 | 版本管理 |
| `identity.display_name` | ≤ 40 字 | 否 | 是 | 使用單位顯示名稱，僅顯示用（SUP-R18） |
| `identity.environment_label` | ≤ 20 字 | 否 | 是 | 非正式環境的文字徽章（SUP-R19）；正式環境不填 |
| `identity.site_code` | `[A-Za-z0-9._-]`、≤ 32 | 否 | **否** | 由伺服器組回報信時讀取，維持不公開 |
| `branding.logo` | 檔名（SUP-R34） | 否 | 是（`light`：`version`、寬、高；另回 `alt`） | 淺色主題 Logo |
| `branding.logo_dark` | 檔名 | 否 | 是（`dark`：`version`、寬、高，沒有時為 `null`） | 深色主題 Logo |
| `branding.logo_alt` | ≤ 80 字 | 否 | 是（`alt`） | Logo 替代文字，沒填用 `display_name` |
| `support.contacts[].title` | ≤ 40 字 | 是 | 是 | 窗口職稱或名稱 |
| `support.contacts[].name` | ≤ 40 字 | 否 | 是 | 個人姓名；範例不填 |
| `support.contacts[].scope` | ≤ 80 字 | 否 | 是 | 可以問什麼 |
| `support.contacts[].phone` | ≤ 30 字，顯示用 | 與 `email` 至少一項 | 是 | 例 `(02) 0000-0000 分機 101` |
| `support.contacts[].tel` | ≤ 24，只含 `+`、`0-9`、`,` | 否 | 是 | 撥號用，例 `+886200000000,101` |
| `support.contacts[].email` | 簡單 regex | 與 `phone` 至少一項 | 是 | 共用信箱 |
| `support.contacts[].hours` | ≤ 80 字 | 否 | 是 | 服務時間 |
| `support.contacts[].note` | ≤ 200 字 | 否 | 是 | 備註 |

**手冊 front matter**：頁面說明有 `slug`、`title`、`route`、`roles`、`updated_for`、`draft`；Q&A 有 `id`、`title`、`category`、`roles`、`aliases`、`draft`；`slug` 與 `id` 限 `[a-z0-9-]`。實作的細節（規格澄清，T6）：頁面說明的 `route`、`draft` 可省略（`draft` 預設 `false`；沒有對應產品頁的篇章不寫 `route`），其餘欄位必填，未知欄位視為拼錯而擋下；`roles` 的值是 `all`、`field`、`office`、`manager`、`admin`；`updated_for` 寫「主.次」版本（例如 `0.7`）；Q&A 的 `category` 限 `登入與密碼`、`看不到功能`、`現場查驗單`、`手機與回報`，`aliases` 必填但可為空陣列。章節不寫在 front matter，由檔案位置決定：`frontend/src/support/content/manual/<章節資料夾>/NN-名稱.md`，資料夾 `a-start`、`b-roles`、`c-pages`、`d-terms` 依序對應 A～D 章，`NN` 決定章內順序；Q&A 放在 `content/faq/NN-名稱.md`。頁面說明的「一句話」是第一個二級標題之前的第一段，其後固定七個二級標題；內容檔不經 prettier（`.prettierignore`），由 `npm run check:manual` 把關。

**範例檔**（`deploy/inspectflow.toml.example`，示範資料）：

```toml
# InspectFlow 使用單位設定檔（示範資料）
# 這個檔案裡寫的所有內容，都當作「沒登入的人也看得到」。
# 不要放密碼、金鑰、內部分機、VPN 資訊；專案、人員、公司資料也不放這裡。
# 所有文字都要用雙引號包起來。修改後先執行部署前檢查，再重啟服務。
schema_version = 1

[identity]
display_name = "示範公司"            # 顯示在登入頁與支援頁，最多 40 字
# environment_label = "試用環境"     # 選填；非正式環境才填，正式環境請不要填
site_code = "DEMO-01"               # 選填；現場代號，由伺服器加入回報信

[branding]
logo = "logo.png"                   # 選填；PNG／WebP／JPEG，放在這個資料夾
# logo_dark = "logo-dark.png"       # 選填；深色主題專用，沒有就用白底板顯示 logo
# logo_alt = "示範公司標誌"          # 選填；沒填就用顯示名稱

# 以下會公開給「沒有登入」的人，請填職稱與共用信箱或總機，不要填個人手機。
[[support.contacts]]
title = "系統管理組"
scope = "帳號與密碼、權限、加入專案"
phone = "(02) 0000-0000 分機 101"   # 顯示用
tel = "+886200000000,101"          # 撥號用：只能有 + 數字 逗號
email = "it-admin@example.test"
hours = "週一至週五 08:30–17:30（國定假日休息）"

[[support.contacts]]
title = "示範廠擴建工程 專案窗口"
scope = "開查驗單、現場操作與查核流程"
phone = "(02) 0000-0000 分機 205"
tel = "+886200000000,205"
email = "site-office@example.test"
hours = "週一至週六 07:30–17:00"
note = "現場緊急狀況請直接來電"
```

設定目錄長這樣：`config/inspectflow.toml`、`config/logo.png`、`config/logo-dark.png`（選填）。

## 介面

| 方法 | 路徑 | 用途 | 權限 |
|---|---|---|---|
| GET | `/api/v1/deployment/profile` | 公開白名單 profile（SUP-R33） | 公開 |
| GET | `/api/v1/deployment/logo/{variant}` | 部署 Logo（`light`／`dark`，SUP-R35） | 公開 |
| 前端 | `/support`、`/support/manual`、`/support/manual/:slug`、`/support/faq`、`/support/faq/:id` | 支援頁、手冊、Q&A（SUP-R01） | 公開 |
| CLI | `python -m app.cli.validate_deployment_config` | 部署前檢查（SUP-R38） | 部署人員 |
| 環境變數 | `INSPECTFLOW_DEPLOYMENT_CONFIG` | 設定檔的容器內路徑（SUP-R28） | 部署人員 |

profile 回應範例：

```json
{
  "identity": { "display_name": "示範公司", "environment_label": null },
  "auth": { "password_reset_enabled": false, "mail_delivery_notice": null },
  "branding": { "logo": {
      "alt": "示範公司",
      "light": { "version": "a1b2c3d4e5f6", "width": 480, "height": 120 },
      "dark": { "version": "0f9e8d7c6b5a", "width": 480, "height": 120 } } },
  "support": { "contacts": [ { "title": "系統管理組", "name": null,
               "scope": "帳號與密碼、權限、加入專案",
               "phone": "(02) 0000-0000 分機 101", "tel": "+886200000000,101",
               "email": "it-admin@example.test", "hours": "週一至週五 08:30–17:30",
               "note": null } ] }
}
```

off 的通用模式回 `{"identity": {"display_name": null, "environment_label": null}, "branding": {"logo": null}, "support": {"contacts": []}, "auth": {"password_reset_enabled": false, "mail_delivery_notice": null}}`。

dry-run／on 即使沒有 TOML 仍由執行期模式回 true；沒有 environment_label 時 notice 為 null，重設要求回應仍說明不真寄。

## 驗收條件

每條至少對應一個需求；每條都要能用測試或具體操作驗證。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| SUP-AC01 | 已設定與未設定 `INSPECTFLOW_BASE_PATH` 兩種部署；未登入 | 開啟 `/support`、`/support/manual`、`/support/manual/<slug>`、`/support/faq`、`/support/faq/<id>`，並在各頁重新整理 | 都顯示頁面，不導向 `/login`；`routes.test` 的掃描清單含這些路由；SPA fallback 在子路徑下可用 | SUP-R01 |
| SUP-AC02 | 三個情境：`setup_required` 為 `true` 的未登入訪客；`must_change_password` 為 `true` 的帳號；目前使用者 API 依序回 401、網路錯誤、5xx | 各開啟 `/support` | 都能顯示支援頁，不被導向 `/setup`、`/settings`、`/login`，沒有錯誤訊息；開頁時除既有 `/auth/me` 與公開 profile 外沒有新增 API 呼叫（不含使用者送出回報），頁首、返回目標與系統管理員連結依能力旗標變化，其餘內容與未登入相同 | SUP-R02 |
| SUP-AC03 | 公開回報及三種郵件模式 | 表單與真瀏覽器操作 | 三顆分流按鈕保留來源，捲動並移焦，三區錨點與登入頁入口可用。 | SUP-R10、SUP-R11、SUP-R43、SUP-R49 |
| SUP-AC04 | 一般、必須改密碼的鎖定狀態、系統管理員三種已登入帳號，另有未登入的登入頁與首次設定頁 | 開啟帳號選單；從 `/tasks?x=1#h` 與 `/projects/<實際 ID>` 進支援頁；讀取頁尾 | 選單依序為「設定」「支援」「登出」，鎖定狀態也有「支援」；`from` 只含 pathname，信件「頁面」為路由樣板（`/tasks`、`/projects/:projectId`）、登入頁來是 `/login`、直接開啟是 `/support`、對不到路由是「未對應頁面」；頁尾沒有回報或支援連結；返回目標已登入回來源頁、未登入回登入頁 | SUP-R04、SUP-R05 |
| SUP-AC05 | 設定兩位窗口（一位有 `tel`、一位沒有）；1280 與 360 寬 | 開啟支援頁，並放大 200% | 三區塊依序為 ①②③；窗口卡呈現各欄位，有 `tel` 才有撥號按鈕、`mailto:` 與「複製」可用；桌機 2 欄、手機 1 欄；無橫向溢出；結尾小字存在、沒有技術指令；系統管理員連結只在對應手冊頁存在時顯示；③ 最前面有分流句 | SUP-R06、SUP-R07 |
| SUP-AC06 | 通用模式（無設定檔）、profile 端點回 500、逾時、格式不符各一次 | 開啟支援頁；按「重試」 | 通用模式顯示指定空狀態文案與「回報系統問題」（點了跳到 ③），畫面無「設定檔」「環境變數」字眼；失敗時區塊內顯示「暫時無法載入聯絡窗口資料」與「重試」，重試成功後顯示窗口；② ③ 在 API 失敗時仍可用 | SUP-R08 |
| SUP-AC07 | 手冊有 `route` 對應的頁面；來源頁為該路由，另有從登入頁來的未登入情境 | 開啟支援頁區塊 ② | 有搜尋框與兩張入口卡；已知來源頁時顯示「看這一頁的說明」並連到對應頁，從登入頁來顯示「看『登入與第一次改密碼』」 | SUP-R09 |
| SUP-AC08 | 公開回報及三種郵件模式 | 表單與真瀏覽器操作 | 公開回報成功顯示已收到、可複製編號、回信地址、窗口電話入口；改信箱重送沿用同編號；另一件建立新編號。不得宣稱已寄達。 | SUP-R10、SUP-R11、SUP-R43、SUP-R49 |
| SUP-AC09 | 公開回報及三種郵件模式 | 表單與真瀏覽器操作 | off、dry-run、429、網路／逾時／5xx 保留全部文字與圖片，提供複製固定信箱及整份回報，提醒自行附圖；不顯示已送出。無 mailto 啟動與信件預覽。 | SUP-R10、SUP-R11、SUP-R43、SUP-R49 |
| SUP-AC10 | 設定檔窗口欄位與手冊內容含 `javascript:`、`<script>`、帶特殊字元的 `tel` 與 `email` | 渲染支援頁與手冊 | 不產生非白名單 scheme 的連結；HTML 字串以純文字顯示；`tel:`、`mailto:` 的 href 經 `encodeURIComponent`；原始碼靜態掃描沒有 `dangerouslySetInnerHTML` | SUP-R12 |
| SUP-AC11 | off／dry-run／on 及 profile 缺漏／失敗；登入替身回 401／503／網路錯誤／空白欄位 | 檢查求助列、旗標及各種送出結果 | 登入頁僅有「忘記密碼？」與「需要協助？」；true 連 `/forgot-password`，false、缺漏或失敗連 `/support#contact`；需要協助連 `/support` 並帶 from=/login；登入頁不顯示 dry-run 郵件提示；401 只顯示 AUT-R06 通用訊息，503／網路錯誤各顯示簡短狀態訊息，錯誤框無求助文字或連結；空白欄位錯誤不加連結。重設要求頁依模式顯示固定正式／模擬回應，不洩漏帳號資格或限流 | SUP-R13、SUP-R14、SUP-R16、SUP-R33；AUT-R06、AUT-R29 |
| SUP-AC12 | profile 端點失敗、逾時；登入與首次設定流程；建置後的拆包檢查 | 載入登入頁與首次設定頁並登入 | 兩頁維持通用版、無載入錯誤訊息，忘記密碼旗標失敗預設 false，登入與首次設定照常；`LoginPage`、`SetupPage` 沒有 import 支援頁本體；`check:split` 通過，支援與手冊是獨立 lazy chunk | SUP-R14 |
| SUP-AC13 | `setup_required` 為 `true` 的首次設定頁 | 檢視設定碼欄位下方並點擊 | 有「需要協助？」與指定文案，連到 `/support`（`from='/setup'`） | SUP-R15 |
| SUP-AC14 | off／dry-run／on；已驗證、未驗證、停用、不存在、內建 admin；SMTP 故障且有臨時密碼 | 從登入頁及「忘記密碼怎麼辦」Q&A 操作 | 三模式入口與固定回應符合 R16；登入頁只有兩個連結、profile 失敗走聯絡窗口，錯誤框不重複求助文字；dry-run 不宣稱寄出且不洩漏資格；off／收不到信有管理員出口，臨時密碼直接改密碼並進系統後才引導驗證；admin 伺服器救援，手冊及 Q&A 一致且不寄密碼給開發商 | SUP-R13、SUP-R16；AUT-R06、R29、R34、R58、R64 |
| SUP-AC15 | 完整設定（名稱、淺深色 Logo、`logo_alt`）、只有名稱、只有 Logo、無設定、Logo 檔載入失敗、profile 失敗 | 開啟登入頁、首次設定頁、支援頁；切換淺色與深色 | 完整設定顯示 Logo 加名稱（Logo 的 `alt=""`）；只有 Logo 時 `alt` 依序取 `logo_alt`、`display_name`、「使用單位標誌」；深色主題用深色版或白底板；兩張 `<img>` 由 CSS 切換；Logo 區域依寬高預留；Logo 載入失敗改顯示名稱；無設定與 profile 失敗時為通用版且無錯誤 | SUP-R17 |
| SUP-AC16 | 設定 `display_name` 與 `environment_label`；另一份只設名稱 | 開啟登入頁、支援頁並讀頁面標題 | 頁面標題仍是「InspectFlow 工程查核系統」；有 `environment_label` 時登入卡片與支援頁顯示純文字徽章，沒有就不顯示；程式沒有以 `display_name` 做驗證、授權或分支判斷（靜態搜尋與審查） | SUP-R18、SUP-R19 |
| SUP-AC17 | 空、最小、完整三份固定設定，用同一個映像檔載入；另有一份寫了假想的 SPEKO 相關欄位 | 開啟登入頁、首次設定頁、支援頁與登入後外殼 | 三種設定得到三種不同的外觀；每種情況 SPEKO 頁尾都在且符合 UDS-R22；頁尾沒有使用單位 Logo、不接受設定輸入；使用單位 Logo 沒有 fixed／absolute 定位、不與 SPEKO Logo 同列；假想欄位只得到「未知欄位」警告、無任何效果 | SUP-R20、SUP-R42 |
| SUP-AC18 | 第一批手冊與 Q&A；建置結果 | 檢視手冊首頁與目錄 | 有章節目錄與依身分開始；含「認識系統與常用詞」「登入與第一次改密碼」「現場人員入門」「查驗單清單」四篇與約 6 題 Q&A；未上線的功能與 `draft` 頁面不在正式建置；不含 `docs/user-guide/` 的內容搬運 | SUP-R21 |
| SUP-AC19 | 手冊所有頁面 | 抽查角色入門、頁面說明與 Q&A 各頁 | 版型段落與 front matter 欄位符合 SUP-R22；沒有截圖，線框不含真實資料 | SUP-R22 |
| SUP-AC20 | 手冊與 Q&A 頁；搜尋索引 | 搜尋已知標題、別名、內文、無結果的詞；點入結果；按 `/` 與 `Esc`；360 寬 | 結果標示類型、Q&A 優先、命中片段反白；無結果顯示指定提示；點入後退出搜尋、焦點在文章標題、有「回到搜尋結果」且點了恢復關鍵字；三個分頁與文末求助存在；手機目錄為摺疊區；`/` 提示只在有實體鍵盤時顯示 | SUP-R23 |
| SUP-AC21 | 手冊原始碼與建置 | 檢視載入方式與渲染程式；以測試加入含原始 HTML 與非白名單 scheme 的 Markdown | 內容隨前端建置、不存資料庫；沒有 `dangerouslySetInnerHTML`；不支援的語法與連結不被渲染成 HTML；若新增解析器相依則為開發相依且鎖版本；內容沒有真實專案、公司、使用者資料 | SUP-R24 |
| SUP-AC22 | 故意製造的壞資料：缺欄位的 front matter、站內連結指向不存在頁、重複 slug、含大寫或空白的 slug、`draft: true` 頁面；缺頁面說明的產品路由 | 執行建置與檢查 | 前四種讓檢查失敗並指出檔案；`draft` 頁不進正式建置；缺頁面說明的路由只產生警告、不擋 CI | SUP-R25 |
| SUP-AC23 | 發版前檢查清單與手冊維護規則文件 | 檢視文件 | 發版前檢查含「手冊走查」，功能變動同 PR 更新手冊的約定已寫入維護文件（由計畫 T14 落地，第一批不含） | SUP-R26 |
| SUP-AC24 | 通用模式、設定檔存在；設定檔含改變行為的欄位（例如 `feature_flags`）、機密類欄位；含 BOM 的檔案；路徑指向唯讀掛載目錄 | 啟動載入 | 通用模式啟動成功並有 INFO 日誌；含 BOM 的 TOML 可正常讀取；行為與機密類欄位只得到未知欄位警告、被忽略；設定與 Logo 同目錄、TOML 內 Logo 只寫檔名；範例檔頭與測試證明「所有內容視為公開」的警語存在 | SUP-R27、SUP-R28 |
| SUP-AC25 | 欄位表所列各欄位；測試模型欄位與文件欄位表 | 逐欄載入合法與非法值 | 長度上限、控制字元、`tel` 字元集、email regex、`site_code` 字元集、`contacts` 最多 10 筆、每筆至少 `phone` 或 `email` 都依 SUP-R30 判定；`schema_version` 當前與前一版可載入、較新者降級為通用模式、新增選填欄位不升版；模型欄位與文件欄位表一致（測試比對）；啟動與檢查指令對同一份輸入結果一致 | SUP-R29、SUP-R30 |
| SUP-AC26 | 降級規則表各情境，含權限不足；日誌擷取，欄位值放可辨識的測試字串（sentinel） | 啟動並讀取 profile 與日誌 | 每種情境都不拒絕啟動，結果符合降級表；日誌含欄位路徑與原因、不含 sentinel；啟動有 INFO 摘要（載入幾筆、略過幾筆）；只丟掉不合法的那一筆窗口 | SUP-R31 |
| SUP-AC27 | 缺漏預設矩陣各列的設定 | 讀取 profile 並開登入頁、支援頁 | 每列的實際行為與矩陣相符；任何缺漏都沒有讓頁面壞掉 | SUP-R32 |
| SUP-AC28 | 未登入的 HTTP 用戶端；完整、最小、空三份設定；子路徑部署；另一個測試用的非公開欄位暫時加進設定模型 | 呼叫 `GET /api/v1/deployment/profile`；改檔後重啟再呼叫；加入非公開欄位後再呼叫；檢視標頭 | 不需登入；回應鍵集合等於白名單（含兩個衍生 auth 欄位）；off=false、dry-run／on=true，dry-run 加 environment_label 才有固定 notice，無 TOML 亦可正確衍生；`site_code` 與新增的非公開欄位都不出現；無 `Set-Cookie`、無 `Vary: Cookie`；`Cache-Control: no-cache`；通用模式回 200、既有背景空資料與模式衍生 auth，而不是 404；重啟後新 `version` 立即可見；子路徑下可用；列入 `PUBLIC_ROUTES`，AUT-AC16 通過 | SUP-R33、SUP-R36 |
| SUP-AC29 | PNG、WebP、JPEG 正常檔；SVG、動圖、副檔名與內容不符、>1 MiB、>4,000,000 像素、檔名含 `..` 或不合字元、符號連結指到目錄外、處理後 >512 KiB 的檔案 | 啟動載入 | 三種格式都被接受並重編為 RGBA PNG、無 metadata、最長邊 ≤ 800px、輸出 ≤ 512 KiB；其餘一律拒絕，ERROR 日誌只含欄位路徑與原因、不含檔案內容，視為無該 Logo 且其他設定照常；只有 `logo_dark` 時忽略並警告；公司頁 Logo 的 DOM-AC80、DOM-AC81 測試仍通過 | SUP-R34 |
| SUP-AC30 | 有 Logo 與深色版、只有淺色版的設定 | 呼叫 `GET /api/v1/deployment/logo/{variant}`：`v` 相符、不帶、不符、`variant` 非法、沒有深色版 | `v` 與該 `variant` 的 `version` 相符回 `public, max-age=31536000, immutable`、`ETag`、`image/png`、`nosniff`；不帶或不符（含拿淺色版的 `version` 去要深色圖）回 `no-cache` 加 ETag、沒有 `immutable`；只更換深色圖後重啟，profile 的 `dark.version` 改變、`light.version` 不變，舊的深色網址不再命中 `immutable`；非法 `variant` 回 422、沒有深色版回 404；不需登入；子路徑下以 `withBasePath` 組出的網址可載入 | SUP-R35、SUP-R36 |
| SUP-AC31 | 管理員在公司頁上傳公司 Logo；已設定部署 Logo；產生報告與回報信 | 讀取 profile、報告與信件內容 | profile 不因公司 Logo 改變；報告、信件與 PDF 不含部署 Logo；管理員手冊與部署文件寫明兩者不同步 | SUP-R37 |
| SUP-AC32 | 各種有問題的設定目錄：權限 600、Logo 大小寫不符、欄位拼錯（`support.contact`）、`phone` 寫成整數、SVG、太大、解析度太低、全部正確 | 執行 `validate_deployment_config`，含 `--strict` | 有錯誤時非零結束；每項輸出欄位路徑與原因；權限不足說成人話並提到 644；大小寫與拼字有提示；全部正確時結束碼為 0 並輸出「將會顯示」預覽與錯誤、警告數量；`--strict` 時警告也非零；以 `docker compose run --rm --no-deps app` 可執行（實機驗證，見計畫） | SUP-R38 |
| SUP-AC33 | `deploy/inspectflow.toml.example`；CI | 在 CI 載入並驗證範例檔；掃描範例檔內容 | 範例檔全數通過驗證且沒有警告；只含示範資料（示範公司、`example.test`、`0000` 電話），沒有真實公司名或網域；頂端警語四項俱全 | SUP-R39 |
| SUP-AC34 | `compose.yaml`、`.env.example`、安裝說明 | 執行 `scripts/check-compose-config.py` 並檢視安裝說明 | 符合 DPL-AC11～DPL-AC13 | SUP-R40 |
| SUP-AC35 | 已啟動的服務；修改設定檔；日誌擷取 | 不重啟讀 profile；重啟後再讀；檢視日誌與部署文件 | 重啟前 profile 不變、重啟後生效；日誌有載入摘要、沒有聯絡內容；文件列出改檔、檢查、重啟、核對流程、回滾連同設定檔、隱私提醒 | SUP-R41 |
| SUP-AC36 | 公開回報及三種郵件模式 | 表單與真瀏覽器操作 | 1280／1440、375／360、淺深、長資料、零筆／大量窗口、200% 無整頁橫向溢出；鍵盤送出、IME、防重複、role=status 焦點與圖片處理中狀態可用。 | SUP-R10、SUP-R11、SUP-R43、SUP-R49 |

| SUP-AC37 | 建置後的清單與鎖定檔；一份故意與鎖定檔不一致的清單（多一筆、少一筆、版本不符）；清單被竄改成含 `javascript:` 網址與 `<script>` 字串；1280 與 360 寬 × 淺色與深色 | 開啟支援頁、展開「開源授權」、搜尋與篩選、展開一個套件的全文（含 psycopg）；執行 `make check-licenses` | 區塊在回報區之後、未編號，預設收合且展開前沒有載入清單；展開後顯示套件數、授權類型統計與每筆的名稱、版本、授權類型；搜尋與來源篩選有效，沒有結果顯示指定提示，載入失敗有「重新載入」；全文預設收合、純文字顯示；psycopg 與 psycopg-binary 的全文含 GPL-3.0 與補充聲明；非 https 網址不成為連結；不一致的清單讓檢查失敗並指出套件；360 單欄、操作元件 ≥ 44×44px、無橫向溢出；保存真瀏覽器截圖 | SUP-R44 |
| SUP-AC38 | 設定兩位窗口（一位有 `tel`、一位沒有）、有 Logo 與名稱；已登入但沒有任何可用頁面的帳號 | 開啟 `/welcome`；點「聯絡公司窗口」 | 顯示識別區（Logo 的 `alt=""`；名稱在上、「InspectFlow 工程查核系統」小字在下，垂直堆疊）、標題、狀態、兩步（第 2 步指向公司窗口、沒有「窗口尚未設定」）與資源連結；窗口卡呈現兩位窗口的各欄位，有 `tel` 才有撥號連結，信箱為 `mailto:`；焦點移到窗口卡（已在畫面內時不捲動）；請求只有公開 profile 端點，不讀專案或公司資料 | SUP-R46、SUP-R47 |
| SUP-AC39 | 通用模式（無窗口）、profile 回 500、載入中；窗口欄位含 `<script>`、`javascript:` 的 `tel` 與不合法的 email | 開啟 `/welcome`；失敗時按「重新載入」 | 無窗口只有一段指定說明、第 2 步改為詢問提供帳號的人、沒有主要按鈕、沒有錯誤框與「設定檔」字眼；失敗時頁面照常、識別區只剩產品名、沒有主要按鈕，窗口卡有「暫時無法載入聯絡窗口資料」與「重新載入」，並只說該問誰、不說「目前沒有設定聯絡窗口」；按「重新載入」後焦點在窗口卡，重試成功後顯示窗口；載入中顯示提示、沒有主要按鈕、步驟 2 為中性文案並預留按鈕位置；不合法的值只顯示純文字、不產生連結 | SUP-R46、SUP-R47、SUP-R48 |
| SUP-AC40 | 完整設定、只有 Logo、Logo 檔載入失敗；1280、375 與 360 寬 × 淺色與深色 × 有與無窗口；另以 480×120 的寬 Logo 在 375 與 360 寬各檢視一次 | 逐一開啟 `/welcome` 並檢視 | 只有 Logo 時 `alt` 取 `logo_alt`；Logo 載入失敗改顯示名稱；375 單欄、窗口卡在內容下方、資源連結直向清單，1280 兩欄；識別區各寬度都是名稱與小字堆疊且小字不折行；Logo 高度 ≤ 40px；全頁文字靠左；無橫向溢出；操作元件 ≥ 44px；淺深色對比可讀；三個資源連結連到手冊、Q&A、支援頁；保存真瀏覽器截圖 | SUP-R46、SUP-R48 |

## 待釐清

### 協調者暫定（非負責人裁定，負責人可推翻）

| 編號 | 暫定 | 理由 |
|---|---|---|
| SUP-D1 | 登入頁與首次設定頁第一批就顯示使用單位名稱與 Logo（推翻設計初稿原本的延後） | 登入頁是最先看到的地方，成本只是失敗時退回通用版；符合「不同設定檔變出不同樣貌」 |
| SUP-D2 | 系統名稱固定為 InspectFlow，使用單位不能改 | SPEKO 是開發商，頁尾已固定署名；改名會讓品牌層級混亂，並多出版面與信件樣板規則 |
| SUP-D3 | 環境標籤第一批就上前端，做成文字徽章 | 已有升級演練在隔離區測試、正式機只升級的流程，兩台機器必須一眼分得出來 |
| SUP-D4 | 設定檔格式用 TOML | 可寫註解、寫錯當場報錯、不新增相依；YAML 的隱式轉型會悄悄改電話與時間，JSON 不能寫註解 |
| SUP-D5 | 文件一律用「使用單位」，不用「業主」 | 「業主」在規格裡已指專案業主（DOM-R80），會混淆 |

### 其他待確認

- **SUP-Q1：回報信「網站」欄的格式**。設計初稿的範例寫完整服務網址（含 `https://` 與結尾斜線），但負責人 [#963 指示](https://github.com/speko-tw/inspect-flow/issues/963#issuecomment-7515731411)與 #967 實作是網域加部署子路徑（無 scheme、無結尾斜線）。本規格採後者（SUP-R11）；若要改成完整網址，是 #970 的小幅調整。
- **SUP-Q2：〈維護支援窗口資料〉文章何時上線**。設計初稿把它放在管理員章節（第 4 批，#974），第一批最小手冊不含。本規格讓相關連結「頁面存在才顯示」（SUP-R07、SUP-R08），所以第一批沒有這篇不會留下死連結；若要第一批就提供，需調整 #971 的範圍。
- **SUP-Q3：欄位細節補定**。`title` 必填、`scope` 與 `name` 選填、`logo_alt` ≤ 80 字，是依設計初稿的範例推定，非完全確定。
- **SUP-Q4：待實機驗證的假說**。`docker compose run --rm --no-deps app …` 在 `read_only` 加 tmpfs 下的行為；掛載目錄打錯時 Docker 建出空目錄、系統靜默進入通用模式（compose 長語法 `create_host_path: false` 的行為，未採用）；抽出共用影像函式後 DOM-AC80、DOM-AC81 是否全過；實機登入頁首繪位移程度（若 VPN 下仍明顯，後續改成啟動時注入 `index.html`）。這些在實作時驗證，不是本規格的決定。
- **SUP-Q5：`docs-manual` label**。設計初稿曾提議用 `docs-manual` label 追蹤說明有誤的回報；label 固定為 7 個，新增需先開 issue 說明（`docs/specs/README.md`），本規格不採用，追蹤方式改為一般 issue。

## 變更紀錄

- 範圍變更（負責人指示，#1235）：登入頁的忘記密碼入口改為「忘記密碼？」並依公開 profile 連到重設頁；off 或 profile 讀取失敗時連支援頁聯絡窗口。登入頁只保留兩個求助連結，登入錯誤框不再重複求助說明；dry-run 郵件提示留在重設要求頁 — [#1235](https://github.com/speko-tw/inspect-flow/issues/1235)。

- 審查修正（#1208／PR #1215 R1，協調者規格設計，非負責人裁定）：SUP-AC11／AC14 對齊三模式，SUP-R14／R33 於既有 profile 白名單新增執行期公開布林與固定提示，失敗預設關閉入口、不新增端點；[議題依據](https://github.com/speko-tw/inspect-flow/issues/1208)。僅修文件，不宣告產品實作驗收。

- 意圖變更＋範圍變更（負責人指示，2026-12-21，[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）：改寫 SUP-R13／R16、SUP-AC14，忘記密碼採寄信自助與明確後備，手冊與登入文案依郵件模式一致。本 PR 僅修改文件，後續實作依相關 issue；合併前新增條文仍為草稿。寄信重設、變更密碼寄信認證、0.7.x 排程與寄件名稱為負責人直接要求，其餘細節依 #1208 協調者決定與各條規格設計，不混作逐項負責人裁定。

- 規格澄清（#1155）：新增無權限歡迎頁 SUP-R46～R48（放在〈登入頁、首次設定頁與使用單位識別〉）、SUP-AC38～AC40；歡迎頁讀支援頁同一份 profile 窗口資料，不新增資料來源與 API。
- 範圍變更（依負責人指示，[#1046 內文〈負責人指示（2026-12-13）〉](https://github.com/speko-tw/inspect-flow/issues/1046)）：SUP-R43、SUP-AC36 僅允許手冊桌機兩側目錄 sticky；新增 SUP-R45 的目前段落標示、錨點焦點與減少動態效果要求。
- 範圍變更（負責人指示，[#994](https://github.com/speko-tw/inspect-flow/issues/994)）：新增 SUP-R44、SUP-AC37，支援頁底部列出前端與後端第三方開源授權；SUP-R06 加註未編號區塊。
- 新增規格（草稿，#968）：依[負責人 2026-12-08 的裁定與確認](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516314705)撰寫；同一個 PR 同步 `authentication`、`ui-design-system`、`api-conventions`、`pilot-install` 與意圖 KD-77。


- 規格澄清（#1302，v0.8.0）：手冊與 Q&A 隨新詞庫改稱（任務→查驗單）；Q&A `category` 的「現場任務」改為「現場查驗單」，第一批手冊「任務清單」改為「查驗單清單」；front matter 與內容檔的實際改名、教學頁與 DEMO 資料隨程式 PR 同步（SHT 計畫 T40，SUP-R26） — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)

### 系統內回報與防濫用（#964）

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SUP-R49 | 回報內容只在 on 暫存於專用表；圖片重編碼後以 ZIP 存在專用 Storage，資料庫只存 UUID 與大小，文字在專用表，不放 mail_deliveries。全域 gate 交易鎖序列化配額、去重與容量。成功／取消同交易刪內容與圖片引用，提交後刪除實體檔；持 gate 的請求／worker 清理補刪孤兒；失敗 24 小時內遞增重試、最長保留 72 小時，worker 啟動後第一輪與之後每分鐘（含 off）都清理，請求路徑最多每分鐘補清一次。啟動清理屬附屬功能：由背景 worker 執行，失敗只記 log、下一輪重試，不得擋住或延遲系統啟動，lifespan 內不碰資料目錄與資料庫；上限等行為設定非法時仍依郵件設定擋啟動。mail-reset 清空內容與收據。每 IP 每小時成功 10、全站每日 50，dry-run 計額、不存內容；另設獨立的「嘗試」額度（每 IP 每小時預設為成功額度 3 倍），處理前先占，成功、驗證失敗與重放都算，額滿回 429；IPv6 /64，無 IP 共用桶，Retry-After 為實際時窗剩餘秒。相同內容（含信箱與附圖）10 分鐘去重，排除寄送失敗者；改信箱重送憑短期不透明憑證沿用編號。文字合計 16 KiB，串流累積前即檢查，整請求限制為圖片上限加 256 KiB；型別與長度白名單，拒絕控制及雙向字元，描述允許常見組合表情與輸入法零寬字元，姓名與信箱拒絕所有換行類字元。讀本文前先查限流，排程時原子覆核；圖片重編碼限制同時數量並限制等待數，超過回 503，單次檔案數、multipart 段數與總像素均設上限。圖片預設總計 15 MiB、像素上限 2000 萬、長邊縮至 1600，驗實際格式並移除中繼資料；待寄圖片全站預設 150 MiB；單一來源另有每小時圖片容量上限，預設為待寄上限的三分之一（至少容得下一份最大的回報），超過回 429，Retry-After 為時窗剩餘秒（協調者判斷，非負責人裁定）。專用目錄由 INSPECTFLOW_SUPPORT_STORAGE_ROOT 設定，預設 SQLite 資料庫同層的 support-reports；PostgreSQL 部署預設 /data/support-reports（無 /data 時為 backend/data），應明確掛載持久卷。限制由 SUPPORT_IMAGE_BYTES、SUPPORT_PENDING_BYTES、SUPPORT_IP_PER_HOUR、SUPPORT_GLOBAL_PER_DAY、SUPPORT_ATTEMPT_PER_HOUR 部署環境設定。畫面的等待時間以「約 N 分鐘／小時」呈現；填過的內容離開前依 PR-19 確認，取得收據後不再攔。組信錯誤轉失敗不重試；不可留下 sending。日誌與 422 不得含內容或 SQL parameters。 | 必須 | [#964 負責人指示](https://github.com/speko-tw/inspect-flow/issues/964)；PDP-R40～R42 |

- 佈署待確認：告知文字；寄件主機單封至少 25 MB（15 MiB 圖片含 MIME 增量）；代理預設 32 MB，調整時必須大於應用上限。正式環境收信與垃圾信驗證另由部署端進行。
- API 受理回 202：`{number, status: queued|simulated, retry}`；off 回 503 mail.disabled；寄信配額回 429（實際剩餘秒）；暫存容量不足回通用 503、不提供猜測的 Retry-After；非法輸入回安全化 422；不透露 SMTP 主機或原因。retry 為短期憑證，不進日誌、信件、localStorage 或公開 profile。
- 範圍變更（負責人指示，[#964](https://github.com/speko-tw/inspect-flow/issues/964)，2026-12-22）：「就照現在規劃就好」，同意同一 PR 落地規格與實作；採核可原型 `report-prototype.html`。告知與 SMTP 容量採預設並待部署確認。
