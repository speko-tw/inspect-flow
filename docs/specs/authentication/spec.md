# 認證與授權（authentication）

**代碼**：`AUT`　**Phase**：P2、P3、P4、P7（郵件、申請加入選配）　**狀態**：已凍結
**前置規格**：`domain-model`（`User`、`Company`、`Role`、`ProjectMember`、初始化指令、目前操作者入口，見 DOM-R02～DOM-R27、DOM-R45～DOM-R54）、`database-foundation`（UUID 主鍵與建立及修改紀錄，見 DBF-R11、DBF-R14）、`api-conventions`（`/api/v1`、錯誤 envelope 與 `error.code`，見 API-R01～API-R07）
**引用意圖**：[PR-01](../../intents/02-principles.md#pr-01)、[PR-08](../../intents/02-principles.md#pr-08)、[PR-18](../../intents/02-principles.md#pr-18)、[KD-17](../../intents/03-decisions-and-stack.md#kd-17)、[KD-45](../../intents/03-decisions-and-stack.md#kd-45)、[KD-20](../../intents/03-decisions-and-stack.md#kd-20)～[KD-31](../../intents/03-decisions-and-stack.md#kd-31)、[KD-43](../../intents/03-decisions-and-stack.md#kd-43)～[KD-46](../../intents/03-decisions-and-stack.md#kd-46)、[KD-78](../../intents/03-decisions-and-stack.md#kd-78)、[權限表](../../intents/07-permission-model.md#permission-table)、[KD-30](../../intents/03-decisions-and-stack.md#kd-30)
**被擋議題**：無（登入機制與密碼雜湊見 [KD-30](../../intents/03-decisions-and-stack.md#kd-30)，權限機制見 [權限表](../../intents/07-permission-model.md#permission-table)，皆已裁定）。個別數值與細節待本規格的[待釐清](#待釐清)與 `domain-model` 的裁定（DOM-Q2、DOM-Q3、DOM-Q6 皆已裁定，[#122](https://github.com/speko-tw/inspect-flow/issues/122)、[#123](https://github.com/speko-tw/inspect-flow/issues/123)、[#126](https://github.com/speko-tw/inspect-flow/issues/126)），只擋對應任務，不擋本規格

本次郵件擴充（[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）：AUT-R57～R64、AUT-AC87～AC98 與相關改寫於本 PR 合併後納入基準，合併前為草稿；#1214 申請加入選配依負責人 2026-12-24 指示提前歸 0.7.x（v0.7.8），規則為 AUT-R63、R65～R67、R69～R76、R79～R84、AUT-AC95、AC99～AC107、AC110～AC116（R68、R77、R78、AC108、AC109 已退役，見延後與移出清單）。

## 目的

使用者以帳號名稱或 email 登入後，伺服器保存登入狀態並對請求預設拒絕。專案 API 依每位成員在目標專案的單一固定角色授權；三項全域管理權與專案內容權分離。P1 導覽改名沿用舊授權，P3 才切換至 #1071 最終模型。停用人員時既有登入立即失效。

## 範圍

**包含**：

- 帳號名稱或 email＋密碼登入、登出、取得目前使用者的 API（[KD-45](../../intents/03-decisions-and-stack.md#kd-45)、[KD-30](../../intents/03-decisions-and-stack.md#kd-30)）。
- 伺服器端登入狀態（本規格稱 `AuthSession`）與 HttpOnly Cookie：產生、驗證、有效期限、登出、停用人員後立即失效（[KD-21](../../intents/03-decisions-and-stack.md#kd-21)、[KD-30](../../intents/03-decisions-and-stack.md#kd-30)）。
- 密碼以 Argon2id 雜湊與驗證，參數依 OWASP 建議值（[KD-31](../../intents/03-decisions-and-stack.md#kd-31)）。
- 權限檢查的執行方式：後端預設拒絕、Admin 系統管理例外、單一固定角色授權、三管理權與專案內容分離，以及系統管理操作與「本人或 Admin」的檢查（[KD-24](../../intents/03-decisions-and-stack.md#kd-24)～[KD-29](../../intents/03-decisions-and-stack.md#kd-29)；資料模型與有效權限的計算引用 DOM-R19～DOM-R27，不重複定義）。
- 登入後，`domain-model` 的「目前操作者」入口改回傳實際登入的人（DOM-R14；[#54](https://github.com/speko-tw/inspect-flow/issues/54) 補充裁定）。
- 首次設定與 `admin` 密碼重設（[KD-43](../../intents/03-decisions-and-stack.md#kd-43)；負責人裁定，[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：初始化指令印出的一次性首次登入碼（產生、只存雜湊、24 小時有效、重跑作廢）、首次登入碼的失敗鎖定、首次設定的公開路由與網頁流程（輸入首次登入碼、設定 `admin` 密碼、新增第一個使用者）、新增使用者時的預設邀請與後備臨時密碼及「給予 admin 權限」勾選框，以及 `admin` 忘記密碼時的伺服器端重設指令。一般使用者的設定密碼指令移除（AUT-R24 已被取代）。
- 臨時密碼與首次登入強制變更：臨時密碼標記、標記未清除前僅可使用 AUT-R33 的驗證／變更密碼允許清單、本人變更密碼的 API，以及供使用者管理 API（0.2.x）呼叫的「設定密碼（可標為臨時）」Service 入口（[AUT-Q4](#aut-q4) 裁定，[#146](https://github.com/speko-tw/inspect-flow/issues/146)）。
- 停用人員前計算他有幾個有效的登入狀態，供影響範圍顯示使用（[PR-18](../../intents/02-principles.md#pr-18)）。
- 前端登入頁（帳號名稱或 email）、未登入時導向登入頁、登出；首次設定頁；變更密碼頁，以及臨時密碼未變更時導向變更密碼頁。

- 邀請啟用、既有 email 驗證、新信箱驗證後生效、忘記密碼自助重設、現密碼加信箱確認的變更密碼，以及預設關閉的申請加入選配（專案加入連結、申請、核准與公司帳號登入的銜接）；依 KD-79、KD-82，分期見 AUT-R57～R64、AUT-R65～R84。

**不包含**（注明移到哪份規格，或屬於哪一條非目標）：

- `User`、`Company`、`Role`、`ProjectMember` 的欄位與約束、有效權限與角色影響範圍的計算、初始化指令本身：由 `domain-model` 定義（DOM-R02～DOM-R27、DOM-R45～DOM-R54），本規格只引用；初始化指令建立哪些資料由 DOM-R53 定義，本規格只定義它印出的首次登入碼與其後的流程。
- 外部身分來源（LDAP、AD、Entra ID）的登入與同步，以及本系統帳號轉成外部帳號時既有登入狀態的處理：移至 `external-identity-sync`。本規格的設計不得阻礙日後串接（AUT-R20；[KD-20](../../intents/03-decisions-and-stack.md#kd-20)、[KD-30](../../intents/03-decisions-and-stack.md#kd-30) 的理由）。
- 人員與公司的簡易管理（新增、修改、停用、連結或解除連結公司）：屬 0.2.x，API 由 [#263](https://github.com/speko-tw/inspect-flow/issues/263)、畫面由 [#265](https://github.com/speko-tw/inspect-flow/issues/265) 提供（負責人裁定 [#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29），本規格只提供它們要呼叫的權限檢查、登入狀態筆數與設定密碼入口（AUT-R16、AUT-R19、AUT-R36、AUT-R46）。進階功能（搜尋、分頁、批次操作等）以及角色、專案成員的管理 API 與畫面、停用人員前顯示影響範圍的畫面與確認流程：由 `admin-dashboard`（[#107](https://github.com/speko-tw/inspect-flow/issues/107)）等功能規格負責。「替客戶公司成員指派可修改角色的確認提示」已隨客戶公司概念取消（見 KD-23；DOM-R24 已取消）。
- 權限代碼的命名規則與可用清單：見 `domain-model` 的 DOM-R30、DOM-R35（[DOM-Q3](../domain-model/spec.md#dom-q3) 已裁定）。本規格的檢查元件以權限代碼字串為輸入，不登記任何代碼。
- 稽核紀錄：[KD-29](../../intents/03-decisions-and-stack.md#kd-29) 要求權限與角色的變更寫稽核紀錄，資料模型由 `audit-log` 定義（[DOM-Q6](../domain-model/spec.md#dom-q6) 裁定，[#203](https://github.com/speko-tw/inspect-flow/issues/203)）。本規格不新增權限或角色的寫入入口。設定或變更密碼、帳號被鎖寫稽核紀錄；登入成功、登入失敗、登出只寫應用程式日誌（AUT-R39、AUT-R40，[AUT-Q6](#aut-q6) 裁定）。
- Admin 在畫面上替他人設定臨時密碼與新增使用者的 API 與畫面：屬 0.2.x 的簡易使用者管理（API [#263](https://github.com/speko-tw/inspect-flow/issues/263)、畫面 [#265](https://github.com/speko-tw/inspect-flow/issues/265)；負責人裁定 [#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29），呼叫本規格的 Service 入口（AUT-R36）並標為臨時。原本「在那之前由部署人員以指令設定」的做法已被取代（AUT-R24），一般使用者的設定密碼指令移除。本規格只提供入口、系統臨時密碼與勾選框的規則（AUT-R46）和首次登入強制變更的機制（[AUT-Q4](#aut-q4) 裁定；[AUT-Q7](#aut-q7)）。
- SMTP 背景寄送、測試信與演練保護：由 `pilot-deployment` PDP-R39～R42 負責；本規格定義邀請、email 驗證、密碼重設／變更與共用 token 流程（AUT-R57～R64）。內建 `admin` 忘記密碼只走 AUT-R47。
- 臨時密碼的有效期限（例如 72 小時內未變更就失效）：intents 與 [AUT-Q4](#aut-q4) 裁定都沒有依據，這次不做；臨時密碼外洩或過久未用時，由 Admin 重新設定。若要加上期限，屬範圍變更。
- 外部來源帳號（`auth_source = external`）的密碼：由 AD／LDAP 驗證，本系統不保存外部密碼，也不使用本地密碼；帳號轉成外部來源時要不要刪除既有的 `UserPassword`，由 `external-identity-sync` 決定（[AUT-Q4](#aut-q4) 裁定）。
- 多因素認證、Corporate SSO：架構基準 §35 延後的能力，不在 MVP。
- 常見或已外洩密碼的黑名單檢查：這次不做，等日後改用外部身分來源（LDAP／AD）登入時，由 `external-identity-sync` 一併評估。這低於 NIST SP 800-63B（第 4 版）§3.1.1.2 的要求，是負責人接受的取捨（[AUT-Q3](#aut-q3) 裁定，[#145](https://github.com/speko-tw/inspect-flow/issues/145)）。
- 部署時的 HTTPS 終止與反向代理設定：由 `pilot-deployment` 負責；本規格只要求 Cookie 帶 `Secure`（AUT-R06）。

## 使用情境

- 部署人員執行初始化指令，終端機印出一組首次登入碼（只顯示這一次）；負責人開啟網頁，輸入首次登入碼、設定 `admin` 的密碼，接著新增自己的個人帳號：系統產生臨時密碼，畫面顯示一次；他勾選「給予 admin 權限」後，以帳號名稱與臨時密碼登入，被帶到變更密碼頁。密碼不出現在指令列參數、環境變數或 repo 裡。
- 首次登入碼超過 24 小時才用，或有人亂猜輸錯 10 次被鎖 15 分鐘；部署人員在 `admin` 還沒有密碼時重跑初始化指令，舊碼作廢、印出新碼，就能繼續。`admin` 已設定密碼後，初始化指令拒絕再執行。
- 負責人開啟 Admin Web，因為尚未登入而被導向登入頁；輸入帳號名稱（或 email）與密碼後回到原本的頁面，畫面顯示他的姓名。
- 一位工程師輸錯密碼，畫面只顯示「帳號或密碼錯誤」，不透露這個帳號名稱或 email 是否存在、帳號是否已停用。
- 使用者在專案 P 只有一個固定角色「專案查核人員」，呼叫 P 的端點時，後端依該角色及其包含的查閱能力判斷是否放行；他對不是成員的專案 Q 呼叫同一個端點，被拒絕。
- Admin 對任何專案的端點都能讀取與修改，不必先加入該專案。
- Admin 準備停用一位離職人員，畫面先顯示「此人目前有 2 個登入中的裝置」；確認停用後，那位人員下一個請求就被要求重新登入。
- 使用者按下登出，伺服器刪除他的登入狀態；即使有人留著舊的 Cookie，也無法再用。
- 管理者新增人員，PDP-R39 為 dry-run／on 時系統依模式處理邀請，本人點連結設定密碼並驗證信箱，管理者看不到密碼或連結；off 時用臨時密碼；待接受邀請期間，管理者也可確認後改用臨時密碼後備，不必等寄送失敗（AUT-R46）。臨時密碼登入一律依 AUT-R34 直接完成強制變更，不先寄信或驗證 email。
- 負責人帳號無法使用時，部署人員以保管的密碼登入內建 `admin`（緊急備援帳號），處理完再回到個人帳號。`admin` 的密碼忘記時，部署人員在伺服器上執行 `make reset-admin-password`，互動輸入兩次新密碼；這次重設會留下稽核紀錄，`admin` 既有的登入狀態全部失效。

## 需求

用「必須／應／得」，每條附依據；來源只是建議的，不得寫成「必須」。識別字（資料表、欄位、路徑、錯誤碼、Cookie 名稱）是本規格建議的名稱，強度為「應」。OWASP 的建議值查詢日期為 2026-09-26，來源為 [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)、[Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)、[Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)；以 OWASP 為依據的需求維持「應」，KD 明文要求的才是「必須」。

### 密碼

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| AUT-R01 | 密碼**必須**以 Argon2id 雜湊後儲存；**不得**儲存明文或可逆加密的密碼。每個雜湊**必須**使用各自隨機產生的 salt，雜湊值連同演算法、參數與 salt 以 PHC 字串格式（`$argon2id$v=19$m=…,t=…,p=…$…`）存放。參數**應**採 OWASP 列出、防護程度相同的其中一組完整配置（m／t／p 為 47104／1／1、19456／2／1、12288／3／1、9216／4／1、7168／5／1，單位 KiB），本規格建議 m = 19456 KiB（19 MiB）、t = 2、p = 1；實作時得依伺服器規格改選同一份清單中的另一組，並寫在計畫與程式的單一常數處 | 必須（Argon2id、不存明文、salt）；應（參數） | [KD-31](../../intents/03-decisions-and-stack.md#kd-31)；參數依 OWASP Password Storage Cheat Sheet（2026-09-26 查詢） |
| AUT-R02 | 登入時驗證成功、但雜湊的參數與目前設定不同時，**應**以目前參數重新雜湊並更新儲存值 | 應 | OWASP Password Storage Cheat Sheet「等使用者下次登入時重新雜湊」 |
| AUT-R03 | 密碼雜湊**必須**只存在本規格的 `UserPassword`（見[資料](#資料)），**不得**出現在任何 API 回應、錯誤訊息或應用程式日誌。請求中的明文密碼同樣**不得**寫入日誌 | 必須 | [KD-31](../../intents/03-decisions-and-stack.md#kd-31)（雜湊儲存的前提是雜湊與明文都不外流）；本規格推導 |
| AUT-R04 | 設定密碼時，長度**必須**介於 8～128 個字元（含兩端）才能設定，不符合時拒絕、資料不變；長度以 Unicode 字元（code point）計算，不以位元組計算。不要求大小寫、數字、符號等字元組成。不強制定期更換密碼，也不設密碼有效期限；只有在有證據顯示密碼外洩時才要求更換，更換方式是 Admin 重設（AUT-R36）、`admin` 的重設指令（AUT-R47）或本人變更密碼（AUT-R34）。本規格不檢查常見或已外洩的密碼（見[範圍](#範圍)的「不包含」）。最短 8 字元與不做黑名單都未達 NIST 對只用密碼登入的規定，是負責人接受的取捨，見 [AUT-Q3](#aut-q3) | 必須 | [AUT-Q3](#aut-q3) 裁定（負責人，[#145](https://github.com/speko-tw/inspect-flow/issues/145)，2026-09-26）；上限 128 用來防止超長輸入拖慢雜湊運算；以 code point 計算長度依 NIST SP 800-63B（第 4 版）§3.1.1.2 |

### 登入、登出與目前使用者

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| AUT-R05 | 後端**必須**提供以「帳號名稱或 email」與密碼登入的 API，請求本體為 `{"login","password"}`。`login` 含 `@` 時當 email 比對，不含 `@` 時當帳號名稱比對（帳號名稱不允許 `@`，DOM-R45，所以兩者不會混淆）。輸入與一筆 `auth_source = local`、`is_active = true`、已設定密碼的 `User` 相符，且 account_activation=ready（DOM-R97）、密碼驗證成功時，建立一筆新的 `AuthSession`，以 Cookie 回傳，並在回應本體回傳目前使用者，欄位與取得目前使用者的 API 完全相同（AUT-R08），兩者共用同一個建構函式（同 AUT-R10）。email 與帳號名稱的比對**必須**都不分大小寫（DOM-R02、DOM-R45）；比對前去除前後空白。內建 `admin` 以帳號名稱 `admin` 登入（DOM-R50，它的 email 可為空） | 必須 | [KD-45](../../intents/03-decisions-and-stack.md#kd-45)（帳號名稱或 email 登入）；[KD-44](../../intents/03-decisions-and-stack.md#kd-44)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）；`login` 欄位名稱與去除前後空白是本規格的判讀，見 [AUT-Q7](#aut-q7)；[KD-30](../../intents/03-decisions-and-stack.md#kd-30) |
| AUT-R06 | 以下情況登入**必須**失敗，而且**不得**建立 `AuthSession`：帳號名稱或 email 不存在、密碼錯誤、帳號已停用、帳號為 `auth_source = external`、帳號待接受邀請（DOM-R97）或尚未設定密碼（含首次設定前的內建 `admin`）。這幾種失敗**應**回傳完全相同的狀態碼與回應本體（401、`auth.invalid_credentials`），不透露是哪一種；帳號不存在或沒有密碼時，**應**仍執行一次同樣成本的雜湊驗證，讓回應時間不因帳號是否存在而明顯不同 | 必須（失敗、不建立）；應（回應一致、時間一致） | [KD-21](../../intents/03-decisions-and-stack.md#kd-21)（停用不能登入）；帳號名稱登入依 [KD-45](../../intents/03-decisions-and-stack.md#kd-45)；[KD-20](../../intents/03-decisions-and-stack.md#kd-20)（外部帳號由外部來源驗證，本規格判讀）；回應一致依 OWASP Authentication Cheat Sheet |
| AUT-R07 | 後端**必須**提供登出 API：刪除這個請求所帶的 `AuthSession`，並要求瀏覽器清除 Cookie。請求沒有帶有效登入狀態時，登出**應**仍回傳成功，行為冪等 | 必須（刪除）；應（冪等） | [KD-30](../../intents/03-decisions-and-stack.md#kd-30)（伺服器保存登入狀態，登出就是刪除它）；冪等依 OWASP Session Management Cheat Sheet |
| AUT-R08 | `GET /api/v1/auth/me` 與登入成功回應必須回傳相同本體，包含 `id`、`username`、`email`、`email_verified_at`、`pending_email`、`account_activation`、`name_en`、`name_zh`、`is_admin`、`is_system`、`appearance`、`must_change_password`、`company`（`{id,name}` 或 `null`）、`department`、`location`、`employee_no`、`extension_1`、`extension_2`、`mobile`、`line_id`、`wechat_id`、`responsibilities`；保留既有 nullability 與帳號資料規則。本人在所有專案持有的固定角色鍵以 `project_roles`（去重、由高到低）回傳，供登入落點依專案角色判斷（ADM-R23），舊的 `module_permissions`、`delegated_modules`、`is_external_collaborator` 與 `can_manage_project_planning_or_members` 已移除；三種 P2 管理權僅描述本人，回 `management_rights:{people,all_projects,templates}`；為相容已發布 P2 前端契約，同值再回 `management_grants:{people,all_projects,templates}`，兩者不得形成兩套授權。上述摘要僅供入口顯示，不能代替端點授權。未登入回 401 `auth.not_authenticated`。 | 必須 | KD-30；#1071；#1089；原 User 回應欄位依 AUT-R10、DOM-R46、DOM-R50 |
| AUT-R55 | 登入與 `GET /api/v1/auth/me` **必須**回必填 `appearance`，值僅為 `system`、`light`、`dark`，未設定及既有帳號預設 `system`。`PATCH /api/v1/auth/me` 本體僅接受必填 `{appearance}`，未知欄位、缺值、null、其他字串回 422 且資料不變；成功回 `{appearance}`。只從登入 session 取得本人，不接受 user_id，無需 Admin／模組權限；未登入 401。臨時密碼 gate 不增加允許項，此 PATCH 仍回 403 `auth.password_change_required`。本人設定頁在強制改密碼期間不顯示外觀操作。外觀立即預覽、保存失敗提示並回復前值；成功跨裝置沿用。前端只把三態值寫入 `localStorage` 的 `inspectflow.appearance`，不得保存識別資訊或憑證；首次繪製前驗證快取，無效或不可讀取時跟隨裝置，新帳號登入及 me 回應優先於舊快取。`system` 透過既有 media query 即時跟隨裝置。外觀不是 ALG 事件目錄中的安全／業務事件，不新增稽核事件，仍保留 PR-08 修改紀錄 | 必須 | [#515](https://github.com/speko-tw/inspect-flow/issues/515)、[最終導覽指示](https://github.com/speko-tw/inspect-flow/issues/515#issuecomment-6250057575)；範圍變更依[負責人同意](https://github.com/speko-tw/inspect-flow/issues/515#issuecomment-6370968608)於同一 PR 落地 |
| AUT-R09 | Service 從單一入口取得目前操作者：需登入請求取實際登入者；非 HTTP 指令維持內建 `admin`；未登入請求不得退回 `admin`。首次設定依 AUT-R44 宣告系統事件。公開郵件 token 成功驗證後，只可在用途限定的 Service 範圍將 token 綁定的帳號設為本人操作者（ALG-R05、R39、DOM-R14）；不得接受請求指定 user_id 或取得一般登入／Admin 權限。 | 必須 | KD-43；[KD-79](../../intents/03-decisions-and-stack.md#kd-79)；[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)；身分綁定方式為規格設計（非負責人裁定） |
| AUT-R10 | 目前使用者 API 與登入 API 的回應本體**必須**不含密碼雜湊、`AuthSession` 的 token 或其雜湊 | 必須 | [KD-30](../../intents/03-decisions-and-stack.md#kd-30)（token 只放在 HttpOnly Cookie）；AUT-R03 |

### 登入狀態（`AuthSession`）

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| AUT-R11 | 登入狀態**必須**保存在伺服器端資料庫的 `AuthSession`。Cookie 只帶一個隨機產生、不含任何個人資料的 token；token **應**至少有 256 位元的隨機性（OWASP 下限為 64 位元），資料庫**應**只存 token 的 SHA-256 雜湊，不存 token 本身 | 必須（伺服器端、token 不含個資）；應（長度、存雜湊） | [KD-30](../../intents/03-decisions-and-stack.md#kd-30)；OWASP Session Management Cheat Sheet；存雜湊是本規格的建議，理由：資料庫外洩時，外洩的內容不能直接拿來登入 |
| AUT-R12 | Cookie **必須**帶 `HttpOnly`、`Secure`、`SameSite`。`SameSite` **應**為 `Strict`；Cookie **應**命名為 `__Host-inspectflow_session`，`Path=/`、不設 `Domain` | 必須（三個屬性）；應（`Strict`、名稱、`__Host-` 前綴） | [KD-30](../../intents/03-decisions-and-stack.md#kd-30)；OWASP Session Management Cheat Sheet（`SameSite=Strict`、`__Host-` 前綴、不用框架預設名稱） |
| AUT-R56 | POST／PUT／PATCH／DELETE **必須**在執行端點前檢查來源（含登入與首次設定）。優先序：有 `Sec-Fetch-Site` 時僅 `same-origin`、`none` 放行，`same-site`、`cross-site`、未知或空值拒絕；無此標頭才檢查 `Origin`，無 `Origin` 才取 `Referer` 的 origin。來源必須與可信代理處理後的 scheme＋Host 相同（含有效 port；子路徑不屬 origin），或在 `INSPECTFLOW_ALLOWED_ORIGINS` 的額外允許清單中。`Origin: null`、畸形或重複的被檢查標頭拒絕，不得降級。三個標頭皆無時放行，以相容 CLI、示範腳本及非瀏覽器用戶端；GET／HEAD／OPTIONS 與公開健康檢查不受影響。拒絕回 403、`request.origin_forbidden` 的共用錯誤信封，不回傳允許清單。額外允許來源為逗號分隔的完整 HTTP(S) origin，預設空，錯誤設定不得啟動；允許清單不得覆蓋 `Sec-Fetch-Site` 的拒絕。 | 必須 | [負責人指示（#933）](https://github.com/speko-tw/inspect-flow/issues/933#issuecomment-7453792544)；標頭優先序、無標頭放行與設定細節為[協調者設計判斷（非負責人裁定）](https://github.com/speko-tw/inspect-flow/issues/933#issuecomment-7453803423)；[PR-01](../../intents/02-principles.md#pr-01) |
| AUT-R13 | 每次登入成功**必須**產生新的 token；後端**不得**沿用請求帶來的任何 token 作為新登入狀態 | 必須 | [KD-30](../../intents/03-decisions-and-stack.md#kd-30)（伺服器決定登入狀態）；防止 session fixation，依 OWASP Session Management Cheat Sheet |
| AUT-R14 | 每個需要登入的請求，後端**必須**確認 Cookie token 對應一筆 `AuthSession`、未超過有效期限（AUT-R15）、對應的 `User.is_active = true` 且 `User.deleted_at IS NULL`。任一不成立視為未登入（401、`auth.not_authenticated`），並刪除該筆 `AuthSession`。`is_active` 每次請求都讀取資料庫目前值；停用或刪除人員時同時刪除該人所有 `AuthSession`；已刪除者不能藉舊 Cookie、重設密碼、啟用或外部同步恢復，Admin 例外也不能繞過這項狀態守門。不得依外部協作者旗標或到期日拒絕登入。 | 必須 | [KD-21](../../intents/03-decisions-and-stack.md#kd-21)、[KD-30](../../intents/03-decisions-and-stack.md#kd-30) |
| AUT-R15 | `AuthSession` **應**有兩種有效期限，都由伺服器判斷：從登入起算的絕對期限，以及從最後一次請求起算的閒置期限。兩個值**應**可由環境變數設定；未設定時，閒置期限預設 60 分鐘、絕對期限預設 8 小時（[AUT-Q1](#aut-q1) 裁定）。從登入起算滿絕對期限（經過時間大於或等於期限）即失效；閒置時間超過閒置期限（大於期限）才失效，剛好等於時仍有效。請求成功通過 AUT-R14 時，更新最後一次請求的時間 | 應 | OWASP Session Management Cheat Sheet（伺服器端逾時）；NIST SP 800-63B §2.2.3（AAL2）；預設值依 [AUT-Q1](#aut-q1) 裁定（[#143](https://github.com/speko-tw/inspect-flow/issues/143)） |
| AUT-R16 | Service 層**應**能算出一個 `User` 目前有效（未過期）的 `AuthSession` 筆數，供停用人員前顯示影響範圍；畫面顯示與確認流程由提供停用操作的功能規格負責 | 應 | [PR-18](../../intents/02-principles.md#pr-18)（影響範圍怎麼計算留給相關規格決定）；[KD-21](../../intents/03-decisions-and-stack.md#kd-21) |
| AUT-R17 | 同一個 `User` **得**同時有多筆 `AuthSession`（例如電腦與手機）；本規格不限制筆數 | 得 | [KD-30](../../intents/03-decisions-and-stack.md#kd-30)；限制筆數沒有 intents 依據 |

### 權限檢查

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| AUT-R18 | 後端必須預設拒絕：每條業務路由明確標示公開、需登入、需 Admin／管理權、需專案固定角色或需本人／Admin。P1 僅改導覽名稱與入口並沿用舊授權；P3 才切換四固定角色與三管理權。 | 必須 | #1089 分期裁定；#1071 最終模型 |
| AUT-R19 | 專案 API 必須依登入者在目標專案唯一固定角色（DOM-R19）及動作門檻授權；不得聯集多角色。工程師與經理包含下層角色能力。Admin 依既有系統管理例外放行；全域管理權不構成專案內容權限。 | 必須 | #1071 |
| AUT-R20 | 系統管理端點只放行 `is_admin = true`。一般人員／公司管理端點放行 Admin 或人員管理權；強制更正 email、重設臨時密碼（新帳號後備除外，AUT-R46）、授予／收回 Admin、授予／收回任何管理權及帳號操作記錄只放行 Admin。P1 沿用舊授權；P3 起按上述最小權限執行。 | 必須 | KD-24；#1071、#1088、#1089；強制更正 email 為 #1208 規格設計，非負責人裁定 |
| AUT-R21 | 後端必須區分本人聯絡資料操作與管理者維護入口：本人可依欄位規則修改自己的聯絡／補充資料；一般人員管理入口由 Admin 或人員管理權持有人使用；external 身分來源保護與內建帳號限制仍依 domain-model。無權者回 403 `permission.denied`。 | 必須 | [KD-17](../../intents/03-decisions-and-stack.md#kd-17)；DOM-R04、#1071 |
| AUT-R22 | 專案成員名冊依專案成員範圍提供；加入、調整角色、移出與經理責任轉移只允許專案經理或 Admin。一般操作不得移除／降級其他經理，換人須走責任轉移；任務規劃、派出與調整指派另依工程師以上門檻。 | 必須 | #1071；DOM-R19、DOM-R67、DOM-R70 |
| AUT-R50 | P1 只更新導覽／名稱且沿用現行底層授權；P3 角色切換才部署 DOM-R19、DOM-R92 固定角色及管理權授權。不得宣稱 P1 已完成新授權。 | 必須 | #1089；#1071 |
| AUT-R51 | P3 切換後授權摘要、API 存取檢查與 `/auth/me` 必須使用同一權限來源；前端不得合併角色或管理權。 | 必須 | #1071；技術設計 |
| AUT-R52 | 登入落點與管理權摘要由 admin-dashboard／ui-design-system 定義；`/auth/me` 只回足以顯示入口的目前使用者資料，不能代替 API 授權。 | 必須 | #1071；#1089 |
| AUT-R54 | `GET /api/v1/me/projects` 必須只列登入者具有 ProjectMember 身分的專案及其唯一固定角色；跨專案管理權不得使該端點回傳所有專案內容。 | 必須 | #1071；A3 |
| AUT-R53 | 登入與強制變更密碼流程**必須**沿用使用者原本可存取的目的路徑；強制變更密碼及一般變更密碼共用 `/settings` 個人設定頁。登入落點、導覽與無權限帳號的設定說明依 `admin-dashboard` ADM-R50。 | 必須 | #705 路由與落點；[AUT-R29](#需求)、[ADM-R50](../admin-dashboard/spec.md#需求) |
| AUT-R23 | 未登入的錯誤碼 `auth.not_authenticated`、帳號密碼錯誤 `auth.invalid_credentials`、權限不足 `permission.denied` **必須**登記在共用的錯誤碼列舉，並使用共用錯誤 envelope | 必須 | API-R05、API-R07；[KD-15](../../intents/03-decisions-and-stack.md#kd-15) |

### 首次設定與 admin 重設

依 [KD-43](../../intents/03-decisions-and-stack.md#kd-43)（負責人裁定，[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：初始化指令不設任何密碼，改印一組一次性的首次登入碼；`admin` 的第一個密碼在網頁上設定，之後的重設走伺服器端指令。AUT-R42～AUT-R47 是本次新增，AUT-R24 已被取代。細節裡標「判讀」的是本規格的推導，見 [AUT-Q7](#aut-q7)。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| AUT-R24 | **已被取代**（由 AUT-R42～AUT-R47 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原規定：提供以 email 指定使用者、互動輸入兩次密碼的「設定密碼指令」，可指定內建 `admin`。改由：初始化指令印出的首次登入碼與網頁上的首次設定（AUT-R42～AUT-R44）取得 `admin` 的第一個密碼、Admin 在畫面上新增使用者並得到系統產生的臨時密碼（AUT-R46）、`admin` 忘記密碼時用 `make reset-admin-password`（AUT-R47）。一般使用者的設定密碼指令移除。 | 已取代 | 原依據：[#54](https://github.com/speko-tw/inspect-flow/issues/54) 裁定、[AUT-Q4](#aut-q4) 第二題（選項甲）；取代依據：[KD-43](../../intents/03-decisions-and-stack.md#kd-43)、負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29） |
| AUT-R25 | 設定密碼成功時，**應**刪除該 `User` 所有既有的 `AuthSession` | 應 | OWASP Session Management Cheat Sheet（權限等級改變時換發登入狀態）；本規格的建議，理由：重設密碼通常是因為密碼可能外流 |
| AUT-R26 | 初始化指令與 `admin` 重設指令（AUT-R47）寫入時，建立與修改紀錄的操作者**必須**依 DOM-R14 為內建 `admin`；首次設定路由（AUT-R44）同理 | 必須 | [#54](https://github.com/speko-tw/inspect-flow/issues/54) 補充裁定；DOM-R14；AUT-R09；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）（首次設定的操作者為 `admin`） |
| AUT-R42 | 初始化指令（DOM-R53）**必須**在建立內建 `admin` 之後產生一組**首次登入碼**，只在終端機印出這一次。首次登入碼**必須**是密碼學安全的隨機值（長度足以抵抗線上猜測，判讀：至少 128 位元的隨機量），有效期限 24 小時；資料庫**只存它的雜湊**（判讀：用 AUT-R01 的雜湊函式），**不得**存明文，也**不得**寫進 repo、設定檔、應用程式日誌或稽核紀錄。首次登入碼只能用一次：`admin` 的密碼設定成功時作廢（AUT-R44） | 必須 | [KD-43](../../intents/03-decisions-and-stack.md#kd-43)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：一次性、24 小時有效、只存雜湊；隨機量與用 AUT-R01 的雜湊函式是本規格的判讀，見 [AUT-Q7](#aut-q7) |
| AUT-R43 | 初始化指令重跑時：`admin` **尚未設定密碼**，指令**必須**作廢舊的首次登入碼、產生並印出新的（其餘資料不重複建立，DOM-R13），新碼重新計算 24 小時；`admin` **已設定密碼**，指令**必須**拒絕並回報系統已初始化，不產生首次登入碼。判讀：重跑同時清除首次登入碼的失敗鎖定（AUT-R45），讓部署人員能用新碼繼續 | 必須（作廢重印、已設定即拒絕）；應（清除鎖定） | [KD-43](../../intents/03-decisions-and-stack.md#kd-43)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：重跑會作廢舊碼並印新碼、設定密碼後拒絕；清除鎖定是判讀，見 [AUT-Q7](#aut-q7) |
| AUT-R44 | 後端**必須**提供首次設定的兩條公開路由（列入 AUT-R18 的公開清單）。（1）`GET /api/v1/setup/status`：回傳 `{"setup_required": 布林值}`，`admin` 尚未設定密碼時為 `true`；前端據此決定是否顯示首次設定頁，回應**不得**含其他資訊。（2）`POST /api/v1/setup/admin-password`，請求本體 `{"code","password"}`：首次登入碼有效、未過期、未作廢、未被鎖定，且密碼符合 AUT-R04 時，經設定密碼的 Service 入口（AUT-R36，**不標**為臨時）設定 `admin` 的密碼、把首次登入碼作廢、寫一筆 `user.password_set` 稽核（系統事件、操作者 `admin`，ALG-R18），並建立 `admin` 的 `AuthSession` 以 Cookie 回傳（判讀：設完密碼直接登入，接著新增第一個使用者）；同時寫一筆 `auth.login_succeeded` 應用程式日誌，比照 AUT-R40。首次登入碼錯誤、過期、已作廢或被鎖定時，一律回 401、`setup.invalid_code`，回應本體與狀態碼相同，不透露是哪一種；`admin` 已設定密碼時，兩條路由的第二條回 409、`setup.already_completed`，`status` 回 `false`；密碼不符 AUT-R04 時回 422、`auth.password_invalid`，**不**作廢首次登入碼、也**不**計入 AUT-R45 的失敗次數（碼是對的）。完整流程是：輸入首次登入碼、設定 `admin` 密碼（首次登入碼作廢）、新增第一個使用者（用一般的 Admin 使用者 API，AUT-R20、AUT-R46，屬 [#263](https://github.com/speko-tw/inspect-flow/issues/263)） | 必須（兩條路由、作廢、稽核、錯誤一致）；應（設完直接登入） | [KD-43](../../intents/03-decisions-and-stack.md#kd-43)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：網頁流程三步、設定密碼後碼作廢、首次設定為系統事件；錯誤碼與直接登入是本規格的判讀，見 [AUT-Q7](#aut-q7) |
| AUT-R45 | 首次登入碼的失敗**必須**鎖定：15 分鐘內輸錯 10 次，鎖定 15 分鐘，時間到自動解鎖。這個計數與密碼登入的鎖定（AUT-R28）**必須**分開，不共用計數、不互相解鎖；因為首次登入碼不屬於任何帳號，計數以整個系統為單位（判讀），實際存放在目前有效那一筆 `SetupCode` 的 `failed_attempts`、`failure_window_started_at`、`locked_until`（見[資料](#資料)）。鎖定期間輸入任何值（含正確的碼）都拒絕，回應同 AUT-R44 的 401、`setup.invalid_code`，**不得**另有錯誤碼或標頭透露被鎖。被鎖時寫**應用程式日誌**，**不寫**稽核紀錄；日誌**不得**記錄輸入的碼。門檻與期間**應**集中在一處常數、可由環境變數覆寫，比照 AUT-R28 的做法。成功設定密碼（碼作廢）後計數清零；重跑初始化指令新增一列，計數自然從 0 開始（AUT-R43） | 必須（門檻、期間、與密碼登入分開、被鎖寫日誌不寫稽核、回應不透露）；應（常數集中、可覆寫） | [KD-43](../../intents/03-decisions-and-stack.md#kd-43)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：10 次／15 分鐘、鎖 15 分鐘、計數與密碼登入分開、被鎖寫應用程式日誌不寫稽核；以系統為單位與常數做法是判讀，比照 AUT-R28，見 [AUT-Q7](#aut-q7) |
| AUT-R46 | Admin 或人員管理權持有人新增本地一般帳號，PDP-R39 為 dry-run／on 時預設處理邀請（dry-run 只記模擬），帳號待接受狀態依 DOM-R97；建立回應不得帶密碼或邀請連結。本人接受後設定密碼並驗證 email（AUT-R62）。off、首次設定精靈新增第一位人員，或 Admin／人員管理權持有人對待接受邀請的帳號明確確認改用後備時（不論寄送狀態是排隊、已寄出、不明、失敗、過期、已撤銷或模擬），保留系統產生符合 AUT-R04 的一次性臨時密碼、只在建立／後備切換的成功回應顯示一次，經 AUT-R36 設 `must_change_password=true`；切換後備立即撤銷邀請、使舊連結失效，並將帳號設為可用的後備狀態。人員管理權可處理本人可管理帳號的邀請及新帳號後備，不能替已啟用帳號重設密碼；後者仍限 Admin。給予 admin 權限預設不勾，僅 Admin 可見及操作；邀請不自動授予管理權或專案角色。 | 必須 | [KD-79](../../intents/03-decisions-and-stack.md#kd-79)；KD-43；AUT-Q7；[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| AUT-R47 | 後端**必須**提供 `admin` 的密碼重設指令（`make reset-admin-password` 呼叫它），只在伺服器端執行、不是 HTTP 路由：只能指定內建 `admin`，在終端機互動輸入兩次密碼（不回顯），兩次相同且符合 AUT-R04 才寫入；密碼**不得**從指令列參數、環境變數或設定檔讀取，repo **不得**含任何密碼或其預設值；指令**得**另提供從標準輸入讀取的方式供自動化測試使用。指令經 AUT-R36 的 Service 入口寫入（**不標**臨時），所以會刪除 `admin` 既有的 `AuthSession`、清除密碼登入的失敗計數與鎖定（AUT-R25、AUT-R28 細節 6），並**必須**寫一筆 `user.password_set` 稽核（系統事件、操作者 `admin`）。兩次輸入不同或不符合規則時指令回報失敗、資料不變。`admin` 尚未設定密碼時指令拒絕並提示改用初始化指令取得首次登入碼（判讀）。一般使用者沒有這種指令；他們忘記密碼由 Admin 重設（AUT-R36） | 必須；得（標準輸入） | [KD-43](../../intents/03-decisions-and-stack.md#kd-43)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：`admin` 重設走伺服器端 `make reset-admin-password`、互動輸入兩次、寫稽核、移除一般的設定密碼指令；拒絕未設定密碼的 `admin` 是判讀，見 [AUT-Q7](#aut-q7)；不得從參數與環境變數讀密碼沿用原 AUT-R24（[#54](https://github.com/speko-tw/inspect-flow/issues/54) 裁定） |
| AUT-R48 | **已撤回**（無取代條目，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原規定：「需模組權限」的檢查：登入者為 Admin 或具該模組權限代碼才放行，模組委派不放行，否則 403 `permission.denied`。 | 撤回 | 原依據：負責人裁定（[#538 第 20 點](https://github.com/speko-tw/inspect-flow/issues/538)，2026-10-09）；撤回依據：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071) 拿掉職務、模組權限、權限組合與委派；原驗收：AUT-AC72（舊版內容） |
| AUT-R49 | **已撤回**（無取代條目，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原規定：「需模組委派」的檢查（`MODULE_DELEGATE_REQUIRED`）：Admin 或被委派該模組者放行，用於授予與收回模組權限。 | 撤回 | 原依據：負責人裁定（[#538 第 8 點](https://github.com/speko-tw/inspect-flow/issues/538)，2026-10-09）；撤回依據：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071) 拿掉職務、模組權限、權限組合與委派；原驗收：AUT-AC73（舊版內容） |

### 臨時密碼與變更密碼

「有臨時密碼標記、標記未清除前強制變更、本人能變更密碼」依 [AUT-Q4](#aut-q4) 裁定（負責人，[#146](https://github.com/speko-tw/inspect-flow/issues/146)，2026-09-26），強度為「必須」；欄位約束、錯誤碼、狀態碼與實作方式是本規格的建議，強度為「應」。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| AUT-R32 | `UserPassword` **必須**記錄這組密碼是不是臨時密碼（本規格稱 `must_change_password`）；欄位**應**為不可空值，未指定時為 `false`。標記只對 `auth_source = local` 的帳號有作用；外部來源帳號不使用本地密碼，標記一律不影響它 | 必須（記錄標記、只對 `local` 有作用）；應（不可空值、預設 `false`） | [AUT-Q4](#aut-q4) 裁定（負責人，[#146](https://github.com/speko-tw/inspect-flow/issues/146)，2026-09-26）（選項 B：Admin 設定臨時密碼，首次登入強制變更；外部帳號不使用本地密碼） |
| AUT-R33 | `auth_source = local` 且 `must_change_password = true` 的帳號，仍可依 AUT-R05 登入並取得 `AuthSession`；但標記清除前，這個登入狀態的請求只放行一份明確的允許清單：取得目前使用者、登出、變更密碼（AUT-R34），以及 AUT-R61 的本人 email 驗證請求（可於直接改密碼後再做）；臨時密碼不要求呼叫 AUT-R59。其他需登入以上的請求（含需 Admin、需專案權限、本人或 Admin）**必須**拒絕，而且不執行路由處理函式；拒絕時**應**回傳 403、`auth.password_change_required`。允許清單**應**集中在一處，並由自動化測試斷言內容 | 必須（只放行允許清單、各存取層級都拒絕、不執行處理函式）；應（狀態碼與錯誤碼、清單集中與測試方式） | [AUT-Q4](#aut-q4) 裁定（負責人，[#146](https://github.com/speko-tw/inspect-flow/issues/146)，2026-09-26）（首次登入強制變更）；以允許清單而非封鎖清單實作，延續 AUT-R18 的預設拒絕 |
| AUT-R34 | 本人變更密碼的直接模式（現密碼＋新密碼）適用：（1）must_change_password=true 的臨時密碼，含 Admin 重設、邀請寄送失敗後備、首次設定第一位人員，無論 PDP-R39 為 off／dry-run／on 或 email 是否驗證；（2）off；（3）沒有 email 的內建 admin。直接模式不要求先寄確認信或先驗證 email，成功清強制變更標記後即可依既有權限進系統，再提示驗證 email。其他一般帳號在 dry-run／on 走 AUT-R59 確認流程；dry-run 不真寄且不得稱已寄出。兩種模式均限啟用、未刪除 local 帳號；驗現密碼與 AUT-R28 共用鎖定，新密碼符 AUT-R04，臨時密碼不得改回同一組；錯現密碼 400 auth.current_password_incorrect、不合規 422 auth.password_invalid、相同臨時密碼 422 auth.password_unchanged、external 403 permission.denied，失敗資料不變。一般帳號 SMTP 失敗不自動跳過確認；收不到信可由 Admin 強制更正 email 後重寄驗證（AUT-R60）。 | 必須；應（錯誤碼名稱） | [負責人要求寄信認證](https://github.com/speko-tw/inspect-flow/issues/1208)；臨時密碼後備例外、模式、錯誤碼與出口為協調者規格設計，非負責人裁定 |
| AUT-R35 | 本人變更密碼正式完成後才刪除所有舊 AuthSession；有本人登入上下文時依 AUT-R11～R13 換發目前裝置的一筆新 Session，其他裝置全部失效。寄送確認信或只開頁不得使既有 Session 失效。公開忘記密碼重設另依 AUT-R58，全部登出且不自動登入。 | 必須（舊登入失效）；應（本人目前裝置換發） | [KD-79](../../intents/03-decisions-and-stack.md#kd-79)；AUT-R59；[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)；換發為規格設計（非負責人裁定） |
| AUT-R36 | 後端**必須**提供可把密碼標為臨時的設定方式；Admin 重設或新增使用者採臨時密碼後備時給的密碼**必須**標為臨時（AUT-R46）。這個設定方式**應**是 Service 層的單一入口，參數含目標 `User`、新密碼與是否標為臨時，先拒絕 deleted_at 非空的目標（不得因設定臨時密碼復活），再負責 AUT-R04 的長度檢查、雜湊、寫入 `UserPassword` 與 `must_change_password`，以及 AUT-R25 的刪除登入狀態與 AUT-R28 細節（6）的解鎖；首次設定（AUT-R44）、`admin` 重設指令（AUT-R47）、臨時密碼後備、本人變更、郵件重設與接受邀請**應**都經過這個入口 | 必須（可標為臨時、Admin 設定的標為臨時）；應（單一入口，三個呼叫方共用） | [AUT-Q4](#aut-q4) 裁定（負責人，[#146](https://github.com/speko-tw/inspect-flow/issues/146)，2026-09-26）；單一入口是本規格的建議，理由：規則只寫一次，各呼叫方不會各自漏掉長度檢查或刪除登入狀態；呼叫方由指令改為首次設定與重設指令依 [KD-43](../../intents/03-decisions-and-stack.md#kd-43)（負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）） |
| AUT-R37 | 標為臨時的規則依情境決定：Admin 或人員管理權持有人新增使用者採後備、或 Admin 替他人重設的密碼標為臨時；本人經邀請設定的密碼不標臨時（AUT-R62）；後備與重設依 AUT-R46、AUT-R36；臨時密碼於本人第一次登入時變更；內建 `admin` 的密碼不標臨時：首次設定時是它本人在網頁上自己設的（AUT-R44），重設指令是部署人員自己輸入、自己保管（AUT-R47） | 應 | [AUT-Q4](#aut-q4) 裁定（一般帳號首次登入強制變更；內建 `admin` 作為緊急備援、密碼由部署人員保管）；[KD-43](../../intents/03-decisions-and-stack.md#kd-43)、[KD-44](../../intents/03-decisions-and-stack.md#kd-44)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）（原規定「設定密碼的指令依帳號決定」，指令已改為只服務 `admin`） |

### 外部身分來源與登入失敗

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| AUT-R27 | 「驗證身分」與「建立登入狀態」**應**是兩個分開的步驟：密碼驗證只負責確認一個 `User`；建立 `AuthSession`、Cookie、AUT-R14 的檢查不依賴密碼。日後外部身分來源只需新增一種驗證方式，驗證成功後沿用同一套登入狀態 | 應 | [KD-30](../../intents/03-decisions-and-stack.md#kd-30) 的理由（外部來源登入成功後一樣建立伺服器端登入狀態）、[KD-20](../../intents/03-decisions-and-stack.md#kd-20) |
| AUT-R28 | 後端**必須**依帳號（`User`）計算密碼驗證失敗：同一帳號在 15 分鐘內失敗 10 次，第 10 次失敗起鎖定 15 分鐘，時間到自動解鎖，不需 Admin 操作。所有驗現密碼入口共用同一計數：登入（AUT-R05）、直接改密碼（AUT-R34）、寄信變更密碼確認請求（AUT-R59），及 email 發起／正式確認（AUT-R60）。細節：（1）「15 分鐘內」從當下往回算，經過時間大於或等於 15 分鐘的失敗不再計入；（2）鎖定從第 10 次失敗的時間起算，經過時間大於或等於 15 分鐘即解鎖，解鎖後重新計數；（3）鎖定期間的嘗試不論密碼對錯都拒絕，不計入、不延長鎖定；（4）任一入口密碼驗證成功時，該帳號的失敗計數清零；（5）帳號不存在時不記錄；用帳號名稱或用 email 登入指向同一個帳號，計入同一個計數；（6）經設定密碼的 Service 入口（AUT-R36）重設密碼時（含 `admin` 重設指令與 Admin 設定臨時密碼），不論是否知道目前密碼、也不論是否鎖定中，都視同該帳號驗證成功：清除失敗計數並解除鎖定。鎖定期間的回應**必須**與該入口的一般失敗相同：登入回 AUT-R06 的 401 `auth.invalid_credentials`，變更密碼及 email 驗現密碼回 400 `auth.current_password_incorrect`、資料不變；**不得**另有錯誤碼、訊息或標頭透露帳號被鎖。SQLite 寫鎖等待逾時時，不論帳號已知、未知或已鎖定，登入**必須**回 503 `server.temporarily_unavailable`、`Retry-After: 5` 且不設定 Cookie；逾時不得留下登入狀態、失敗計數或 `auth.login_failed` 日誌。三個鎖定數值（10 次、15 分鐘、15 分鐘）**應**集中在一處常數，並比照 AUT-R15 可由環境變數覆寫（未設定或空值時用上述預設值）。被鎖時寫稽核紀錄，見 AUT-R39。首次登入碼的失敗鎖定另立（AUT-R45），計數與這裡分開，被鎖只寫應用程式日誌 | 必須（門檻、期間、自動解鎖、各現密碼入口共用計數、重設密碼解鎖、回應不透露、SQLite 寫鎖等待逾時回應一致）；應（常數集中、環境變數覆寫） | [AUT-Q5](#aut-q5) 裁定（負責人，[#147](https://github.com/speko-tw/inspect-flow/issues/147)，2026-09-27）；細節（1）～（5）是本規格的推導，依 OWASP Authentication Cheat Sheet（依帳號計算、成功後重設計數、鎖定可能被用來阻擋他人，因此不延長）；細節（6）為負責人裁定（[#192](https://github.com/speko-tw/inspect-flow/issues/192) 留言，2026-09-27）：重設密碼的人已確認過本人身分，繼續鎖著只會讓人乾等；SQLite 登入等待上限與逾時回應依負責人裁定（[#320](https://github.com/speko-tw/inspect-flow/issues/320)、[#321](https://github.com/speko-tw/inspect-flow/issues/321)）。落地由 T11 的 Service 入口負責清除，實際計數與解鎖由 T8 的鎖定模組實作，見計畫 T8「與 T11 的銜接」。環境變數覆寫比照 AUT-R15 的慣例；R59／R60 併入計數為規格設計，非負責人裁定 |

### 稽核紀錄與日誌

依 [AUT-Q6](#aut-q6) 裁定（負責人，[#148](https://github.com/speko-tw/inspect-flow/issues/148)，2026-09-27）：少見且重要的事件寫稽核紀錄，頻繁的事件寫應用程式日誌。請求來源（IP 等）不記，待 `audit-log` 的 [ALG-Q5](../audit-log/spec.md#alg-q5)。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| AUT-R39 | 下列事件成功時，**必須**在同一個交易裡經 `audit-log` 的寫入入口（ALG-R05）寫恰好一筆稽核紀錄，事件代碼與欄位依 `audit-log` 的[`authentication` 事件](../audit-log/spec.md#authentication-事件)：（1）設定密碼，含首次設定 `admin` 密碼（AUT-R44，系統事件，ALG-R18）、`admin` 重設指令（AUT-R47，系統事件）、Service 入口（AUT-R36，含由 Admin 或人員管理權持有人新增使用者與設定臨時密碼）、本人變更密碼（AUT-R34／R59）、寄信重設（AUT-R58）與接受邀請設定密碼（AUT-R62），寫 `user.password_set`；（2）帳號因 AUT-R28 被鎖，寫 `user.locked`。設定被拒絕、資料不變時**不得**寫；鎖定期間的嘗試不再寫。首次登入碼被鎖（AUT-R45）**不**寫稽核，只寫應用程式日誌 | 必須 | [AUT-Q6](#aut-q6) 裁定（負責人，[#148](https://github.com/speko-tw/inspect-flow/issues/148)，2026-09-27）；「同一個交易、恰好一筆」依 ALG-R06、ALG-R14 的做法；首次設定與重設的事件來源與首次登入碼被鎖不寫稽核依 [KD-43](../../intents/03-decisions-and-stack.md#kd-43)（負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）） |
| AUT-R40 | 登入成功、登入失敗（含鎖定期間被拒絕）、登出**必須**寫一筆應用程式日誌，不寫資料庫。日誌**應**用 Python `logging`、固定的 logger 名稱，並以結構化欄位記錄：事件（`auth.login_succeeded`、`auth.login_failed`、`auth.logout`）、`user_id`（帳號不存在時為空值）、失敗原因（帳密不符、帳號停用、鎖定中，只在日誌內區分，回應仍依 AUT-R06 一致） | 必須（三種事件、不寫資料庫）；應（logger 與欄位） | [AUT-Q6](#aut-q6) 裁定；OWASP Logging Cheat Sheet（登入成功與失敗都要記）；logger 與欄位是本規格的建議，理由：專案目前只有 `app.api.errors` 用 `logging.getLogger`，沒有統一的日誌設定（[#41](https://github.com/speko-tw/inspect-flow/issues/41) 仍未完成），先用標準 `logging` 最不綁實作 |
| AUT-R41 | 稽核紀錄與應用程式日誌**不得**含密碼（含錯誤的密碼）、密碼雜湊、登入 token、Cookie 值，以及首次登入碼及所有郵件 token／完整連結（含輸入與產生值，雜湊也不得寫日誌）；登入失敗與首次登入碼失敗的日誌**不得**記錄使用者輸入的帳號名稱、email 或碼的原文（使用者可能把密碼打在帳號欄） | 必須 | [AUT-Q6](#aut-q6) 裁定（任何紀錄不得含密碼或 token）；[PR-14](../../intents/02-principles.md#pr-14)；不記輸入原文依 OWASP Logging Cheat Sheet（不記錄可能誤輸入的密碼），是本規格的推導；首次登入碼比照密碼處理是 [KD-43](../../intents/03-decisions-and-stack.md#kd-43) 的落地（負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）） |

### 前端

一般管理情境的新增帳號入口依 ADM-R56 使用 `/accounts/new`，仍由 AUT-R46 的 Admin 專用 API 建立，不新增權限碼；成功結果由帳號詳情承接，臨時密碼只在記憶體保存並依 ADM-R15 保護離頁。首次設定新增第一位使用者仍留在原設定流程。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| AUT-R29 | 前端**必須**提供登入頁，欄位為「帳號名稱或 email」與密碼，送出到登入 API；認證失敗（401）時顯示 AUT-R06 的通用訊息，不得透露帳號是否存在或鎖定；503 顯示「伺服器暫時忙碌，請稍後再試。」，其他網路錯誤顯示簡短連線錯誤。登入頁密碼欄下方、登入鈕上方只提供「忘記密碼？」與「需要協助？」兩個連結；依 SUP-R13，前者依公開 deployment profile 的 `auth.password_reset_enabled` 連到 `/forgot-password` 或 `/support#contact`，profile 讀取中、失敗或無效時連到 `/support#contact`；後者連到 `/support` 並帶 `from='/login'`。錯誤框不重複顯示求助說明或連結。登入成功後的落點、登入後導回、登出與換帳號例外依 `admin-dashboard` ADM-R50；變更密碼入口依 AUT-R53。Admin Web 另**必須**提供首次設定頁：`GET /api/v1/setup/status` 回 `setup_required = true` 時，未登入的使用者被導向此頁，輸入首次登入碼與新密碼（兩次），送出到 AUT-R44 的路由；`invalid_code` 只顯示一種通用訊息，設定成功後（已登入）進入新增第一個使用者的步驟，由首次設定流程提供，呼叫新增使用者 API（[#263](https://github.com/speko-tw/inspect-flow/issues/263)）；一般的使用者與公司管理頁屬 [#265](https://github.com/speko-tw/inspect-flow/issues/265)。`setup_required = false` 時，首次設定頁不可進入。首次設定頁的「需要協助？」連到 `/support` 並帶 `from='/setup'`（SUP-R15）。未登入與 `setup_required = true` 時的導向，對公開的 `/support*` 支援頁不適用（SUP-R02） | 必須 | [KD-30](../../intents/03-decisions-and-stack.md#kd-30)；架構基準 §17；通用訊息依 AUT-R06；[KD-45](../../intents/03-decisions-and-stack.md#kd-45)、[KD-43](../../intents/03-decisions-and-stack.md#kd-43)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）；[PR #311 審查建議（規格澄清）](https://github.com/speko-tw/inspect-flow/pull/311#pullrequestreview-5393249857)；登入頁精簡為兩個入口依[負責人指示（#1235）](https://github.com/speko-tw/inspect-flow/issues/1235)，連結行為見 [support-center](../support-center/spec.md) |
| AUT-R30 | 前端**不得**讀取、儲存或自行傳送登入 token（Cookie 由瀏覽器自動帶），也**不得**把登入資訊寫入 `localStorage`、`sessionStorage`；前端**必須**提供登出操作 | 必須 | [KD-30](../../intents/03-decisions-and-stack.md#kd-30)（不把長效 token 放在 browser localStorage）、[認證與授權卡片](../../intents/03-decisions-and-stack.md#stack-auth)「不要用」 |
| AUT-R31 | 前端依目前使用者隱藏無權使用的功能，只是方便；**不得**取代 AUT-R18～AUT-R22 的後端檢查 | 必須 | [PR-01](../../intents/02-principles.md#pr-01) |
| AUT-R38 | 前端**必須**在 `/settings` 個人設定頁提供變更密碼（目前密碼、新密碼、再輸入一次新密碼），兩次新密碼不同時不送出；依 AUT-R34 的錯誤碼顯示對應訊息。非臨時密碼的一般帳號在 PDP-R39 dry-run／on 時，依 AUT-R59 顯示「驗證現密碼 → 寄確認信 → 點連結設定新密碼」；off、臨時密碼及無 email 的內建 admin 使用本條三密碼欄位。一般非臨時密碼帳號未驗證 email 時先顯示 AUT-R61 入口；臨時密碼不受此阻擋。臨時密碼必須優先用本條的三密碼欄位直接完成，不要求先寄信或驗證 email；成功清除 gate 後再提示驗證。目前使用者 API 回傳 `must_change_password = true` 時，前端**必須**導向此頁，變更成功後依 AUT-R53 回到原本仍可存取的頁面。前端**得**在個人設定頁提供主動變更入口。強制改密碼時標題為「請先設定新密碼」，說明「你用的是管理者給的臨時密碼，設定自己的密碼後才能繼續使用。」，目前密碼欄標為「臨時密碼」；一般設定維持原文案。 強制模式的必填、目前密碼錯誤與摘要連結均稱「臨時密碼」，欄位群組用「密碼資料」避免重複標題。沒有功能權限者改密碼成功後留在設定頁，立即改用一般標題、說明與目前密碼欄名。公開的 `/support*` 支援頁是例外：必須改密碼的帳號也**必須**能開啟，不被導向 `/settings`（support-center SUP-R02）。 | 必須；得（主動變更的入口） | [AUT-Q4](#aut-q4) 裁定（負責人，[#146](https://github.com/speko-tw/inspect-flow/issues/146)，2026-09-26）（變更密碼的頁面）；路徑及回程依 #705、AUT-R53；後端的強制仍以 AUT-R33 為準（[PR-01](../../intents/02-principles.md#pr-01)）；`/support*` 例外為範圍變更（負責人指示，#968），見 [support-center](../support-center/spec.md) |

### 郵件 token 與帳號流程（#1208）

此節的公開確認端點無效／過期／撤銷／跨用途 token 統一回 400 `auth.invalid_mail_token`，新密碼驗證失敗維持 AUT-R04 的 422；僅一次性重寄及送出成功才變更資料。

此節依 [KD-79](../../intents/03-decisions-and-stack.md#kd-79) 與 [#1208](https://github.com/speko-tw/inspect-flow/issues/1208)；token 期限、介面命名與限流實作為**規格設計，非負責人裁定**。30 分鐘（忘記密碼）、7 天（邀請）、15 分鐘（變更密碼確認與 email 驗證）均為專家建議預設，非負責人指定數值；期限可由部署環境覆寫並須驗證為正值。

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| AUT-R57 | 郵件 token 由安全隨機來源產生、至少 256 bit（對照 AUT-R11）、只存雜湊；綁定 user、用途、目標／目前 email、期限及已用／撤銷狀態。用途 reset_password／change_password／verify_email／change_email／invitation（R63 另有申請驗證用途）不得互用；重寄使同用途舊連結失效，email／密碼生效變更、停用／刪除／轉 external、撤銷邀請作廢相關舊 token。token 只放 URL fragment（#），不放 path／query；頁面讀入記憶體後立即以 replaceState 移除 fragment，不進持久儲存，後續明確 POST 才以本體送出。反向代理與 access log 禁止記錄 token／完整含 token URL、敏感請求本體，fragment 不會送往伺服器，代理／應用日誌還須避免回顯；連結頁 no-store、Referrer-Policy: no-referrer、無第三方資源。GET 不消耗或改資料，成功 POST 與資料變更同交易原子消耗，併發最多一次；過期／重用／錯用途／撤銷／帳號不符皆拒絕。驗證、重設、邀請等操作郵件受帳號、可信來源 IP 及收件信箱每日總量限制。已登入管理者的邀請使用獨立來源 IP 名額桶，集中預設每小時 100 次，以支援批次建帳且不占用公開忘記密碼每小時 20 次的 IP 名額。已完成安全操作所產生的安全通知（密碼已變更、信箱變更及 Admin 強制更正通知）不受每日收件總上限限制，亦不占用該名額。操作郵件的收件信箱每日總量跨用途合計、防止換帳號繞過，超限不排程且不消耗 token。門檻為集中設定的正整數、不得記限流計數到日誌；dry-run 同樣計限額，off 不觸發郵件流程。token／雜湊／完整連結不得進管理者回應、寄送／稽核／應用日誌或 Referer；狀態變更仍遵守 AUT-R56。 | 必須（用途隔離、單次與保密）；其餘為規格設計契約 | KD-79、PR-14；#966、#1210～#1214；256 bit、fragment、限流及上限為規格設計，非負責人裁定；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| AUT-R58 | 公開忘記密碼輸入帳號或 email，一律回相同狀態與「若帳號存在，已寄出重設信」，不透露存在、停用、未驗證或限流；只寄給啟用、未刪除、本地、已驗證 email、已啟用的一般帳號，排除內建 admin。依 AUT-R57 的所有寄信入口及新信箱每日總上限，並對同帳號與可信來源 IP 分別限流，有限正整數門檻集中設定並有邊界測試，超限仍同回應；不增加或清除 AUT-R28 登入失敗計數。重設連結預設 30 分鐘；成功經 AUT-R36 設新密碼、清強制變更標記、清失敗計數並解鎖，撤銷其他密碼流程 token、登出所有裝置、不自動登入，並寄密碼已變更安全通知。成功寫 user.password_set、操作者本人（ALG-R39）；請求只寫不含輸入原文的應用日誌。依 PDP-R39，off 不提供自助入口、維持 SUP-R16 後備；dry-run 使用不聲稱已寄出的固定訊息；on 使用本條固定訊息。IP 限流依 PDP-R02 可信代理取得來源，不信任未授權的轉送標頭；限流計數不寫日誌（AUT-Q6）。 | 必須；應（30 分鐘） | 負責人 2026-12-21 直接要求，[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)；#966；期限與限流細節為規格設計（非負責人裁定）；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| AUT-R59 | 依 PDP-R39，非臨時密碼的一般本地帳號在 dry-run／on 先驗現密碼，與 AUT-R28 登入失敗計數及鎖定共用；通過才排程已驗證 email 的確認連結（預設 15 分鐘、單次），此時不接收／保存新密碼，不改密碼或 Session。本人在原登入上下文點連結後設定新密碼才生效；登入逾期須重登入，token 不提供一般登入權。成功依 AUT-R35 使其他裝置失效、寫 user.password_set 並排程安全通知；重寄撤銷舊連結。一般帳號 email 未驗證先走 AUT-R61；收不到信可由 Admin 強制更正 email 後重寄驗證。must_change_password=true 的臨時密碼一律優先走 AUT-R34 直接模式，不受 SMTP／email 驗證阻擋；off 與無 email 的內建 admin 亦走直接模式。dry-run 照常處理但只記模擬，回應與提示依 SUP-R16，不能假稱已寄出。 | 必須（一般變更寄信認證）；應（15 分鐘） | [負責人 2026-12-21 要求](https://github.com/speko-tw/inspect-flow/issues/1208)；#1211；後備例外、模式、計數、時效與登入上下文為規格設計，非負責人裁定；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| AUT-R60 | 本人改 email 須登入並驗現密碼，發起及正式確認的驗現密碼都併入 AUT-R28 計數與鎖定，驗證連結寄新信箱、通知寄舊信箱；確認前只存 pending_email，登入與重設仍用舊信箱。人員管理權修改已啟用帳號同樣待本人新信箱確認，不得直接生效；尚未接受邀請可修正誤植信箱，但須撤銷舊邀請並重寄。新信箱驗證預設 15 分鐘；正式確認還須本人登入並再次驗現密碼、登入者與 token 綁定帳號相同，不能只憑新信箱持有人點連結即生效（包含人員管理者發起的變更）。成功時重新檢查 DOM-R02 唯一性、原子換 email 並設定 email_verified_at、撤銷舊 email 安全 token；只有生效時寫 user.email_changed，操作者為完成確認的本人。Admin 可明確確認後強制更正已啟用帳號，須通知新舊信箱、清驗證標記及相關 token／Session，再驗證新信箱才能寄信重設；不得把 Admin 更正視為本人已驗證。本人完成信箱變更後，須另寄完成通知至原信箱；通知中的新信箱應遮罩，不含 token 或確認連結。external 帳號基本 email 仍依同步來源，不由本地畫面修改。 | 必須；應（15 分鐘） | KD-79；#1210；Admin 強制更正為該 issue 範圍，詳細失效處理為規格設計（非負責人裁定）；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| AUT-R61 | migration 不得批次把既有 email 視為已驗證。一般本地帳號登入後提示一鍵寄驗證信；驗證 token 綁定當下 email、預設 15 分鐘，重寄限流且舊連結失效。驗證成功只設 email_verified_at，不能改密碼、解強制改密碼、授角色或開新登入。未驗證不阻擋既有帳號一般登入，但不能寄信重設與寄逾期信；臨時密碼先依 AUT-R34 直接完成改密碼並進系統，再提示一鍵驗證，不以未驗證或 SMTP 失敗擋住後備。內建 admin 無信箱不提示。 | 必須；應（15 分鐘） | KD-79；#1210；標記與時效為規格設計（非負責人裁定）；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| AUT-R62 | 邀請只由 Admin／人員管理權對可管理的一般帳號觸發，預設 7 天、單次，可重寄或撤銷；建帳者看不到密碼或連結。接受頁由本人設定符合 AUT-R04 的密碼，成功同交易消耗 token、將 account_activation 改 ready、驗證當下 email、寫 user.invitation_accepted 與 user.password_set；不自動授予任何角色或管理權。過期、重寄後舊連結、撤銷、停用、刪除、改信箱、轉 external 或後備切換後皆拒絕，併發只一次。人員清單提供待接受邀請、最後寄送時間、寄送狀態與無機密的失敗類別；待接受期間可隨時採 AUT-R46 後備，不以寄送失敗為前提；寄送狀態不明時不得顯示為成功。 | 必須；應（7 天） | KD-79；#1212；期限與狀態欄為規格設計（非負責人裁定）；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| AUT-R63 | 申請加入是獨立選配（#1214，v0.7.8 起交付），Admin 以 `JoinSettings.enabled` 控制且**預設關閉**；郵件為 off 或個資告知文字未設定時不得開啟（AUT-R76）。第一段只有一個入口：專案加入連結／QR；公司員工改走公司帳號登入（AUT-R79、AUT-R80）。總開關關閉時，所有公開申請路由與加入連結頁回 404、專案經理介面不顯示產生連結；**已待核准的申請清單保留到有權者處理完**（仍可核准、駁回，不能新增），未處理的照常依 AUT-R73 到期。核准前**不建立 User**、不進人員清單與成員候選、不授權，申請不是帳號；申請本體、核准與疑似重複規則見 AUT-R65～R84。 | 必須（選配界線） | KD-79、KD-82；負責人 2026-12-24 指示（[#1214](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8002657842)）；14 天過期與限額等細節為協調者判斷，可推翻 |
| AUT-R64 | 郵件模式唯一來源為 PDP-R39；登入頁是否顯示忘記密碼只看既有 GET /api/v1/deployment/profile 的公開 `auth.password_reset_enabled`（SUP-R33），不讀 SMTP／TOML 或另建端點。欄位缺漏、載入失敗或逾時視為 false，登入與首次設定仍可用。off 時「忘記密碼？」連 `/support#contact`；dry-run／on 時連 `/forgot-password`。登入頁依 AUT-R29／SUP-R13 只顯示兩個入口，不顯示 `mail_delivery_notice`。dry-run 以伺服器模擬紀錄代替寄出，不假稱已寄信。公開邀請、重設及 email 驗證頁不被未登入導頁攔走，讀 fragment token 後移除網址片段，僅明確 POST 完成各用途，不能取得一般登入。一般未驗證帳號提示驗證；臨時密碼優先走 AUT-R34，成功進系統後再提示驗證，不能讓 SMTP 失敗卡住後備。錯誤提供重寄／求助及 Admin 更正 email 出口。後續 #966、#1210～#1212 同步手冊、Q&A 與 DEMO。 | 必須 | KD-79；PR-19；PDP-R39；公開旗標、模式與後備流程為規格設計，非負責人裁定；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |

### 申請加入與加入連結（#1214）

本節依 [KD-82](../../intents/03-decisions-and-stack.md#kd-82) 與[負責人 2026-12-24 指示](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8002657842)。**負責人決定**只有：業主要使用者自己處理、兩種人走兩條路（公司員工用公司帳號登入，其他單位填資料申請後開通）、專案經理可核准自己專案的申請並建帳，以及申請填的欄位當更新資料、公司帳號有值的以公司帳號為準；其餘（含連結／QR 入口、預設值、界線、批次與流程細節）為**協調者判斷，可推翻**，下表「依據」欄逐條標明。第一段只做「專案連結／QR 加專案經理或 Admin 核准」；登入頁入口、貼上名單批次邀請、全站申請清單與網域白名單已移出，見本節末的[延後與移出清單](#延後與移出清單1214)。公司帳號登入（Microsoft）屬 `external-identity-sync`（EIS）規格，本節只引用其規則編號，不重複定義；EIS 規格合併前，相關引用為預留。

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| AUT-R65 | 專案經理（及 Admin）可在專案「成員」頁為該專案產生加入連結與 QR code。連結內含不可猜的隨機 token（至少 256 bit，只存雜湊，不含專案編號），以 fragment 放在 `INSPECTFLOW_PUBLIC_BASE_URL`（PDP-R39，含子路徑）之後；產生當下顯示一次連結與 QR code（QR 在前端本機產生，不呼叫外部服務），之後只顯示狀態，要再分享就重產。可設期限（1／7／30 天，預設 7）、申請上限（10／30／50／100，預設 30）與預設專案角色（查閱、查核，預設查核；只作為核准畫面的預選值，核准者可改，最高到工程師，見 AUT-R70；不得是專案經理）。同一專案同時至多一條未停用的連結（資料庫部分唯一索引）。非該專案經理與非 Admin 不得產生、查看狀態或停用，回 403。產生畫面**必須**提示「加入的人看得到本專案的照片、結果與報告；互為競爭的廠商請分開成不同專案」（已知限制：同專案成員互看與範本庫可見範圍的隔離留 #550，本規格不處理，見 AUT-Q8）。連結狀態另顯示「未確認的暫存申請數」；達每連結暫存上限的 80% 時，專案經理的連結區顯示「未確認的申請過多，建議重產連結」（AUT-R75）。 | 必須；應（預設值與可選值） | KD-82；專案經理核准並建帳為負責人 2026-12-24 同意（[#1214](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003922086)）；連結／QR 入口、期限、上限、預設角色與選項為協調者判斷（[設計題 1](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003358826)），可推翻 |
| AUT-R66 | 連結有下列失效情形，失效後外人開啟只看到同一句「這個連結已失效，請向專案經理索取新連結」，不區分不存在、過期、停用、額滿或專案已結案：過期（到期時間為準）；手動停用；重產（同交易停用舊連結）；申請數達上限；專案結案或封存（DOM-R94、STM-R19）時自動停用並寫事件，專案恢復後不自動復活，須重產。上限**只計狀態為待核准（`pending`）與已核准（`approved`）的申請**，含公司帳號登入來源（兩者都已證明身分，同一信箱只算一份）；待確認信箱（`awaiting_confirmation`）、被取代（`superseded`）、駁回與過期的申請都不佔額度，另有每連結待確認上限（AUT-R75），避免外人亂填或同一人重複送出就耗盡名額、把真正現場人員擋在門外。停用與重產不影響已送出的申請；申請人若在確認信箱前連結失效，仍可完成確認，但核准時依 AUT-R70 檢查專案狀態。 | 必須 | KD-82；威脅分析（連結外流、專案結案）；計數方式為協調者判斷 |
| AUT-R67 | 申請表單欄位：姓名（必填，DOM-R28 長度上限，寫入 `name_zh`）、信箱（必填，DOM-R02 格式與不分大小寫比對）；選填的「補充資料」：公司名稱（文字）、手機、部門、工號。專案由連結帶入，申請人不能改。申請人填的公司名稱只是給核准者看的文字，**不決定** `company_id`；部門與工號只有核准時帶有公司才寫入（DOM-R47），否則不保存。申請人**不得**填寫或影響角色、管理權、專案、所屬公司；多餘欄位 422。文字一律當純文字顯示與保存，不當 HTML。欄位錯誤就近顯示在欄位下並保留已填內容。申請頁與確認頁在送出前**必須**顯示個資蒐集告知（機關名稱、蒐集目的、個資類別、利用期間、地區、對象與方式、當事人可行使的權利、不提供的影響；個資法第 8 條），文字由使用單位法務提供、放部署設定（PDP-R43），未設定時申請功能不得開啟（AUT-R76）；告知文字不由開發商代擬。 | 必須 | KD-82；個資法第 8 條；DOM-R28、R47、R46；負責人 2026-12-24 指示（額外欄位當更新資料）；欄位清單為協調者判斷 |
| AUT-R69 | 申請流程：送出表單後申請為「待確認信箱」（`awaiting_confirmation`），系統寄一封確認信（用途 `join_request`，AUT-R57 規則，預設 24 小時，單次，token 放 fragment）；申請人點連結到確認頁，**在同一頁設定密碼**（符合 AUT-R04，兩次輸入）並確認信箱，申請才變為待核准、進入核准清單。確認完成頁**必須**寫「核准後會寄信通知；在那之前登入會顯示帳號或密碼錯誤，不是密碼設錯」。密碼只以 Argon2id 雜湊暫存在申請上，不得寫入 `UserPassword`；駁回、過期、被取代或任何終態時立即清除雜湊。待核准期間該信箱不能以此密碼登入（AUT-R06 的一致 401）。**信箱已有帳號時**：可用帳號——確認信改為「你已有帳號，不必設新密碼，核准後會出現在這個專案」，確認頁不要求設密碼；邀請中的帳號（`pending_invitation`，DOM-R97）——在確認頁確認信箱並設密碼視同**接受邀請**（走 AUT-R62 的接受流程，作廢舊邀請 token，帳號啟用，不因此新增專案或權限；先前已被加入的專案照常，DOM-R97），核准時只加入專案，不再建帳（否則違反 DOM-R02）。是否已有帳號只會顯示在寄給該信箱的信件，不會出現在公開回應。**取代規則**：同一信箱對同一連結再次送出時，只取代狀態為「待確認信箱」的舊申請（舊的標 `superseded`、舊確認連結失效）；**已待核准的申請不動**，要等新的那一份**確認完成**才取代它（舊的標 `superseded` 並清密碼雜湊）。未確認就不能取代，因此沒有信箱控制權的人不能用重送讓別人的待核准申請消失。確認信與核准、駁回通知**只能帶專案名稱與固定文字**，不得帶申請人自填的姓名、公司或任何其他文字，避免有人借業主的寄件網域把釣魚內容寄給陌生人。 | 必須；應（24 小時） | KD-82；AUT-R57、R62；KD-79；「確認信箱時順便設密碼」為協調者判斷（可推翻，退回「核准後再寄邀請信」）；取代規則與信件內容限制為協調者採納 PR 審查（可推翻） |
| AUT-R70 | **核准規則**。可核准者**只有**該申請所屬專案的專案經理與 Admin（含只由該專案加入連結送來、或公司帳號來源且帶該專案的申請）。人員管理權**不含**核准專案申請（KD-78：加成員只能由該專案經理或 Admin 做）。核准的界線，專案經理與 Admin 相同：只限該申請的專案、給的角色**一律最高到專案工程師**（要給專案經理走既有成員頁，DOM-R67）、不得新增公司（只能選既有啟用中公司或不指定）、不得授予管理權或 Admin、**不得核准自己**（申請信箱與核准者本人信箱相同者拒絕）；專案經理只看得到自己專案申請的姓名、信箱、公司與提醒標籤。核准在**單一交易**內：建立 `User`（`auth_source=local`、`username` 依 DOM-R54 的規則由信箱前段產生並避開重複與保留字、`email_verified_at`＝確認時間、`account_activation=ready`、`is_active=true`、密碼雜湊移入 `UserPassword` 且 `must_change_password=false`、不授任何管理權）、加入 `ProjectMember`（單一固定角色）、將申請標為已核准，並依 ALG-R41 寫事件；同一申請最多核准一次（以狀態比較交換保證，併發只成功一次）。信箱已有可用帳號時**不建第二個帳號**，只加入專案；**已是該專案成員者不改角色**（不得因第二份申請把人降級或升級），該筆回「已在專案中」並結案（`join_request.approved` 事件 `after.reason=already_member`，不寫角色變更）。申請所屬專案已結案或封存時不得核准至該專案。核准畫面的角色預設為專案查核人員（以連結的預選值為準，核准者可改，最高到專案工程師）；要給工程師由核准者明確選取。核准後寄一封不需動作的「已核准」通知（郵件為 off 時不寄，畫面提示核准者自行通知）。本條是 AUT-R20、AUT-R46 人員建帳權的唯一例外，不改變兩者其他規定，也不改 AUT-R62 邀請不自動授角色的規定（核准不是邀請）。 | 必須 | KD-82；專案經理核准並建帳為負責人 2026-12-24 同意（[#1214](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003922086)）；Admin 同列、角色上限與其餘界線為協調者判斷，可推翻（負責人同意的是專案經理可核准，沒有同意放寬人員管理權）；KD-78；DOM-R99 |
| AUT-R71 | 核准與駁回可**批次**處理：一次選多筆，核准時可「統一改角色」（仍受 AUT-R70 角色上限），每筆各自獨立交易，回應逐筆列出成功或失敗原因，部分失敗不回滾已成功的筆。有提醒的列（疑似重複、專案不可用、帳號已停用、需要選公司以外的必要確認）不被「全選」帶入，須逐筆處理。駁回不需填原因，申請人收到一封不含原因的「未通過」通知，並清除密碼雜湊；已核准的申請不能駁回。駁回與核准都有頁內確認，駁回的確認說明對方會收到通知。批次單次上限 100 筆。 | 必須；應（上限 100） | KD-82；批次核准為協調者安排（[#1214 設計題 3](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003358826)，可推翻）；批次上限與部分成功為協調者判斷 |
| AUT-R72 | **疑似重複與既有帳號**：核准清單每列帶出提醒：（1）信箱已有可用帳號：核准只加入專案、不建帳；（2）信箱屬已停用帳號：不能核准，提示「請洽管理者」；（3）姓名與某既有人員相同（正規化後比對）但信箱不同：列為「疑似重複」，勾選停用，須按「不是同一人，可以核准」才能核准，若是同一人請駁回並請對方用原信箱登入；（4）公司對不上或新公司：核准者只能選既有或不指定；**核准畫面對申請人填的公司文字，由伺服器去掉「股份有限公司」「有限公司」「工程」等通用詞後比對既有啟用中公司，列出最多 3 個建議供核准者預選**，建議只有核准者看得到，不自動套用；（5）公司同仁（公司帳號來源）：標「公司同仁」；（6）已是該專案成員：標「已在專案中」，核准不改角色（AUT-R70）。**不提供「合併成同一人」**，避免冒名申請取得他人帳號。專案經理看到的既有帳號資訊與成員搜尋相同（姓名、公司、角色，不含 email 與電話）。 | 必須 | KD-82；KD-78（成員名冊可見範圍）；DOM-R48；威脅分析（撞既有帳號、冒名、公司名單外流）；提醒種類與公司建議為協調者判斷 |
| AUT-R73 | 待核准申請 14 天未處理自動過期（集中設定，正整數天），過期後密碼雜湊清除、不能核准，須重新申請；待確認信箱的申請 24 小時未確認即失效。申請處於駁回、過期或被取代滿 30 天，以及核准滿 30 天，清除姓名、信箱、手機、部門、工號與公司文字等申請個資，只留編號、來源、連結、決定與時間（核准者與結果另在稽核）。過期與清除由系統背景工作執行，冪等，不得因還原備份重新寄信。 | 必須；應（14 天、30 天） | KD-82；PR-14（個資最小化）；天數為協調者判斷 |
| AUT-R74 | 公開申請端點**不洩漏**帳號是否存在：不論信箱是否已有帳號、是否被「同一信箱」限流，送出後一律回 202 與固定訊息「請到信箱確認」；dry-run 回固定「已建立申請要求；此環境不會寄出實際郵件」。**兩種例外**：（1）因「連結」或「來源 IP」被限流（AUT-R75）回 **429 `join.link_busy`**（全系統待核准滿額則是確認端點回 429 `join.system_busy`，見 AUT-R75）「這個連結目前申請太多，請稍後再試或洽專案經理」——這兩種限制與帳號存在與否無關，不必假裝成功（假成功會讓真正的現場人員永遠收不到信）；（2）信箱屬公司網域、公司帳號登入已啟用且未勾「我沒有公司帳號」時回 409 `join.use_company_login`（只揭露公開的網域，不揭露帳號，AUT-R79）。確認端點的無效、過期、已用、錯用途 token 統一回 400 `auth.invalid_mail_token`。連結查詢對失效情形一律 404 `join.unavailable`（同 AUT-R66）。登入仍依 AUT-R06 的一致 401，申請尚未核准時以信箱加申請密碼登入同樣失敗，不提示「待核准」。回應時間不應因帳號存在與否而明顯不同。 | 必須；應（時間一致） | KD-82；AUT-R58 的做法；OWASP Authentication Cheat Sheet；威脅分析；429 與兩個例外為協調者採納 PR 審查（可推翻） |
| AUT-R75 | 限流與總量（皆為集中設定的正整數、有邊界測試，不得把計數寫進日誌，dry-run 同樣計入）。**預設值**：同一可信來源 IP（PDP-R02）每小時送出申請 **100 次**（連結查詢與確認各另計每小時 300 次）；每連結「待確認信箱」暫存申請同時至多 **100 份**；同一信箱每日確認信沿用 AUT-R57 的收件信箱每日 **10 封**；全系統待核准申請總量 **500 份**（滿額時的行為見下）。**選這個數字的理由**：同一個工地的多位同仁常共用一個對外出口 IP，早會時 30～50 人會在幾分鐘內掃同一個 QR；現行公開來源 IP 門檻是每小時 20 次（`backend/app/mail/limits.py`，為忘記密碼設計），沿用會讓第 21 人被擋，所以申請另立獨立的桶，比照管理者邀請的 IP 桶（每小時 100 次）；100 份待確認暫存約為連結上限（最大 100）同等級，外人要灌滿須先過 IP 門檻。**超限行為**：因「連結」（待確認上限）或「來源 IP」超限回 429 `join.link_busy`（AUT-R74），不建立申請、不寄信，連結區顯示警示（AUT-R65）；因「同一信箱」超限仍回 202 固定訊息（不洩漏信箱狀態）。**全系統待核准滿 500 份**：送出表單照常（只建立「待確認信箱」申請，不增加待核准數）；申請人在確認頁確認信箱時回 **429 `join.system_busy`**，頁面顯示「目前待核准的申請太多，請稍後再試，或洽專案經理」，申請與確認連結維持有效（到期前可再點一次），不記計數；專案經理與 Admin 的待核准清單頂端顯示「全站待核准已滿，請先處理既有申請」。這與連結／IP 超限不同：它不是某個來源的問題，不能叫人重產連結，所以另用一個錯誤代碼。 | 必須（有限流、不記計數）；應（預設值） | KD-82；AUT-R57、R58；PDP-R02；具體數字與 429 為協調者判斷（採納 PR 審查，可推翻），非負責人裁定 |
| AUT-R76 | **郵件模式**（PDP-R39）：申請加入需要郵件啟用且已設定個資告知文字（AUT-R67、PDP-R43）才可開啟；部署端應在開啟前實際寄一封到外部網域信箱（例如個人信箱與一家協力廠商網域）確認寄得到（PDP-R44），否則申請人收不到確認信，整條路不通。`off`：Admin 無法開啟（開啟請求被拒並說明原因）；已開啟後模式改為 off，所有公開申請路由與連結頁回 404、專案經理的連結區顯示「目前無法使用，請洽管理者」、不寄任何信，既有待核准申請仍可由有權者核准（核准畫面提示郵件未啟用，請自行通知申請人），不能新增。`dry-run`：流程與限流照走但不簽確認 token、不連 SMTP（對照 AUT-R57），公開回應用 AUT-R74 的固定模擬訊息；示範與驗收以預建的已確認示範申請走核准流程（DEMO 資料）。`on`：正常寄送。 | 必須 | PDP-R39、KD-81；AUT-R57；dry-run 的示範做法為協調者判斷 |
| AUT-R79 | **公司網域信箱改走公司帳號登入（表單端）**。公司帳號登入啟用且部署設定了公司信箱網域時（`external-identity-sync` 的 EIS-R02 定義設定與網域清單），`POST /api/v1/join-requests` 對屬公司網域的信箱、且請求**未帶** `no_company_account=true` 時，**不建立申請、不寄信**，回 409 `join.use_company_login`（固定代碼，只透露這個網域屬公司網域，不透露帳號）；前端據此顯示「這是公司信箱，請用公司帳號登入」與「用公司帳號登入並繼續」按鈕，已填的姓名、公司文字、手機、部門、工號**保留**，隨按鈕以 EIS-R14 定義的一次性登入意圖（server 端保存、10 分鐘、單次、不放瀏覽器儲存）帶到登入後。登入成功後依 AUT-R80 建立申請，欄位依 EIS-R10 逐欄合併。表單不必事先知道網域清單，所以不需要任何額外公開端點，EIS-R03 的「網域清單不放公開 profile」不受影響；但**不得**回應某信箱是否真的存在於公司目錄。公司帳號登入未設定或中斷時，公司網域信箱的申請**照一般外部人員流程**走（確認信、設密碼），日後以該信箱用公司帳號登入時，依 EIS-R12 完成「綁定確認」後才併入，**不憑信箱相符自動併入**。公司網域可有多個（EIS-R02）。表單另提供「我沒有公司帳號」勾選（請求欄位 `no_company_account`）：勾選後改走一般申請（確認信、設密碼），申請標「公司信箱、無公司帳號」提醒，**專案經理與 Admin 照一般規則核准**（AUT-R70），不另設較嚴的核准者。 | 必須 | KD-82、KD-83；負責人 2026-12-24 追加決定（[申請填公司信箱也走公司帳號](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003953379)）；以網域判斷、固定代碼與勾選出口為協調者判斷（負責人原話是「信箱有跟 AD 資料庫內一樣」，網域相同但沒有公司帳號的人也會先被引導），可推翻 |
| AUT-R80 | **公司帳號來源的申請**：從加入連結經公司帳號登入回來時，EIS 先完成登入並建立或併入帳號（預設沒有專案與管理權），再在同一交易建立一筆 `source=company_login` 的申請，`user_id` 指向該帳號、不需確認信與申請密碼、不寄確認信；申請同樣計入連結上限與期限，並以連結當時的專案與預設角色進入核准清單，帶「公司同仁」標籤。核准只做加入專案（帳號已存在），**專案仍須核准、不自動給專案**；專案經理核准此類申請不屬於建帳。從登入頁或沒有連結進來的公司同仁不產生申請，直接進歡迎頁（SUP-R46）。已是該專案成員者不產生申請並直接進專案。 | 必須 | KD-82、KD-83；負責人 2026-12-24（[公司員工不必申請](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003953379)）；「專案仍須核准、不自動給專案」與實作細節為協調者判斷（可推翻） |
| AUT-R81 | **申請欄位與公司帳號資料合併**：申請人這次填的欄位當作**更新的資料**，逐欄與公司帳號（AD）的值合併，順序為 **AD 有值 → 用 AD；AD 沒值 → 用申請人這次填的值；都沒有 → 用系統既有的舊值；仍沒有 → 空**。公司帳號有值的欄位（含姓名、工號）一律採公司帳號，申請人填的值不得覆蓋。此規則**只適用已通過公司帳號登入的本人**（已證明是本人，沒有冒名問題）：申請時就以公司帳號登入、既有本機帳號綁定公司帳號（EIS-R12）、申請送出後才改用公司帳號登入。一般（非公司帳號）申請遇到既有帳號時**維持不改任何資料**（表單可能是別人代填，DOM-R99）。逐欄結果、之後 AD 補值或清空的處理、唯讀標示與稽核由 EIS-R10 及 DOM-R105～R106 定義，本規格不重複。所屬公司、角色、管理權與專案**不得**由申請人填的值決定（AUT-R67）。 | 必須 | 負責人 2026-12-24 追加決定（[「額外填寫的欄位就當更新的資料（但 AD 有的仍以 AD 為準）」](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003972516)）；欄位順序與只限登入本人為協調者對該句的解讀，可推翻；逐欄細節見 EIS-R10 |
| AUT-R82 | **前端**：申請頁（`/join`，連結 fragment）與確認頁（`/join/confirm`）為公開頁，不被未登入導頁攔走（比照 AUT-R18 的公開路由標示）；讀 fragment 後以 replaceState 移除，token 只留記憶體，重新整理須重新開連結。手機優先：360／375px 不橫向捲動、主要按鈕與可點項目至少 44px、深淺色皆可讀；欄位錯誤與送出結果顯示在操作旁；429 `join.link_busy` 顯示白話提示與「洽專案經理」。入口只有兩個：專案「成員」頁（連結區與該專案的申請清單，專案經理與 Admin）與 Admin 設定頁的總開關；每個入口都能從畫面點得到。文案用白話臺灣用語，不出現 Snapshot、Task、stale 等詞。重大新畫面依[原型關卡](../README.md#ui-prototype-gate)（原型 `proto-join` 已交負責人走查，實作前須取得核可）。 | 必須 | KD-82；PR-19；[原型關卡](../README.md#ui-prototype-gate)；AUT-R64、AUT-R30 |
| AUT-R83 | 實作同步更新使用手冊、Q&A 與 DEMO 資料（含預建的已確認示範申請與示範加入連結），並依 PDP-R43～R45 宣告新增郵件用途；示範與演練環境預設 dry-run，不真寄。 | 必須 | KD-82；PDP-R36；發版前審查包慣例 |
| AUT-R84 | 稽核事件依 ALG-R41～R43 登記於 `authentication` 事件目錄：連結產生、重產、停用，申請核准、駁回、過期，申請設定變更；同交易、恰好一筆、不含密碼雜湊、token 或完整連結。公開申請與確認本身不寫稽核，只寫不含輸入原文的應用日誌（比照 AUT-R58）。 | 必須 | KD-29；ALG-R41～R43 |


## 資料

`User`、`Company`、`Role`、`ProjectMember` 的定義見 `domain-model`（DOM-R02～DOM-R27）。`domain-model` 的資料段寫明「認證欄位歸 `authentication`」，本規格定義下列實體；皆沿用共通結構（UUID 主鍵、`created_at`、`updated_at`、`created_by`、`updated_by`，見 DBF-R11、DBF-R14、DOM-R15）。

| 實體 | 欄位（本規格定義） | 說明 | 對應需求 |
|---|---|---|---|
| `UserPassword` | `user_id`（不可空值、唯一、外鍵指向 `User`）、`password_hash`（不可空值，PHC 字串）、`must_change_password`（不可空值，未指定時為 `false`） | 一個 `User` 至多一筆；沒有這一筆就是「尚未設定密碼」，不能以密碼登入。外部帳號不需要這一筆；轉成外部帳號後留下的這一筆（含標記）不被使用 | AUT-R01～AUT-R04、AUT-R32、AUT-R36 |
| `AuthSession` | `user_id`（不可空值、外鍵指向 `User`）、`token_hash`（不可空值、唯一）、`expires_at`（絕對期限，UTC）、`last_seen_at`（最後一次請求，UTC） | 一次登入一筆；登出、過期、帳號停用時刪除。`created_by`、`updated_by` 填登入者本人 | AUT-R11～AUT-R17 |
| `SetupCode` | `code_hash`（不可空值，首次登入碼的雜湊）、`expires_at`（不可空值，建立時間加 24 小時，UTC）、`voided_at`（可空值，作廢時間，UTC；空值表示尚未作廢）、`failed_attempts`（整數，不可空值，預設 0，目前這個視窗內的失敗次數）、`failure_window_started_at`（可空值，UTC，目前計數視窗的起點；空值表示尚無失敗）、`locked_until`（可空值，UTC；空值或已過表示未鎖定） | 首次登入碼（AUT-R42）。只存雜湊，不存明文；同一時間至多一筆有效（未作廢、未過期）；重跑初始化指令時舊列填 `voided_at`、新增一列（AUT-R43）；設定 `admin` 密碼成功時填 `voided_at`（AUT-R44）。失敗計數與鎖定狀態（AUT-R45）直接存在**目前有效的那一筆** `SetupCode` 列上，不放在 `User` 或 `UserPassword` 上，也不與 AUT-R28 的計數混用；重跑初始化指令會新增一列，新列的計數從 0 開始，等同清除鎖定，不需要另建計數表。`created_by`、`updated_by` 填內建 `admin` | AUT-R42～AUT-R45 |
| `AccountMailToken` | `user_id`、`purpose`、`token_hash`（唯一）、`target_email`、`email_snapshot`、`expires_at`、`consumed_at`、`revoked_at` | AUT-R57 共用 token；時效 UTC，只有雜湊，不存信件全文；已消耗或撤銷不可再用，並發更新與帳號寫入同交易。`change_password` 綁定本人登入上下文，但不儲存明文 Session token | AUT-R57～R62 |
| `JoinSettings`（單例，#1214） | `enabled`（不可空、預設 `false`）、`updated_at`、`updated_by` | 沒有資料列等同關閉；只有 Admin 可改，不放公開 TOML 與 profile（KD-77）；不是第四種管理權 | AUT-R63 |
| `ProjectJoinLink`（#1214） | `project_id`（外鍵）、`token_hash`（唯一）、`default_role`（查閱／查核，核准畫面預選值）、`max_requests`、`expires_at`、`disabled_at`、`disabled_reason`（manual／regenerated／project_closed／project_archived）、`created_by`、`created_at` | 每專案至多一條 `disabled_at` 為空的連結（部分唯一索引）；token 只存雜湊，不存明文連結；期限到期是被動失效，不寫 `disabled_at` | AUT-R65、R66 |
| `JoinRequest`（#1214） | `source`（link／company_login）、`link_id`、`project_id`、`requested_role`、`state`（awaiting_confirmation／pending／approved／rejected／expired／superseded）、`email`、`name`、`company_text`、`phone`、`department`、`employee_no`、`no_company_account`（布林，AUT-R79）、`password_hash`（可空，只在待確認與待核准且 `source≠company_login`）、`user_id`（可空：既有或公司帳號來源，核准後填建立的帳號）、`confirm_token_hash`、`confirm_expires_at`、`confirmed_at`、`expires_at`、`decided_at`、`decided_by`、`purge_after` | **不是 User**，不進人員清單、成員候選與任何權限計算；`password_hash` 於終態立即清除，不得複製到 `UserPassword` 以外的地方；確認 token 另按 AUT-R57 規則（只存雜湊、單次、不與其他用途互用）；終態滿 30 天清除個資欄位（AUT-R73）；`state` 與時間欄位以比較交換更新，防併發重複核准；公司建議不存欄位，核准畫面即時由伺服器算（AUT-R72） | AUT-R63、R69～R73、R80 |

- **為什麼密碼放在獨立的 `UserPassword`，不放在 `User` 上**：外部帳號沒有密碼，獨立一張表就不必在 `User` 上留一個只對本系統帳號有意義、而且永遠不能出現在回應裡的欄位；`domain-model` 的 `User` 修改入口與查詢也不會意外帶出雜湊。帳號轉成外部帳號（DOM-R09）時，`UserPassword` 留著也不會被使用，AUT-R06 以 `auth_source` 擋下密碼登入；既有登入狀態是否撤銷由 `external-identity-sync` 決定。
- **為什麼 `AuthSession` 也沿用共通結構**：[#54](https://github.com/speko-tw/inspect-flow/issues/54) 補充裁定要求所有資料的 `created_by`、`updated_by` 都有值；登入狀態的操作者就是登入者本人，填起來沒有額外成本。
- **為什麼臨時密碼標記放在 `UserPassword`**：標記描述的是「這一組密碼」，換一組密碼時一起改寫；放在 `User` 上，外部帳號會多一個沒有意義的欄位，理由同上。
- **為什麼首次登入碼放在獨立的 `SetupCode`**：它不屬於任何帳號的登入憑證，而是安裝當下的一次性憑證；放進 `UserPassword` 會讓「`admin` 尚未設定密碼」與「有一組待用的首次登入碼」混在一起。（判讀，見 [AUT-Q7](#aut-q7)）
- 刪除 `User` 本來就被外鍵擋下（DOM-R10），因此 `UserPassword` 與 `AuthSession` 不需要設定連帶刪除。

## 介面

外觀偏好屬負責人直接指示的範圍變更（[負責人同意](https://github.com/speko-tw/inspect-flow/issues/515#issuecomment-6370968608)），依 [變更規則](../README.md#change) 同一 PR 落地。沿用 `/auth/me` 是因為登入與 me 已共用登入者資料；PATCH 僅修改本人外觀，避免重複偏好讀取端點或混入管理他人的入口。資料欄位由 DOM-R78 承接。

路徑、內容型別與錯誤 envelope 沿用 `api-conventions`。

| 方法 | 路徑 | 用途 | 權限 |
|---|---|---|---|
| `POST` | `/api/v1/auth/login` | 本體 `{"login": "帳號名稱或 email", "password": "…"}`；成功 200，設定 Cookie，本體與 `GET /api/v1/auth/me` 完全相同（含公司欄位）；失敗 401 `auth.invalid_credentials`；本體不合法 422（沿用共用錯誤處理） | 公開 |
| `POST` | `/api/v1/auth/logout` | 刪除登入狀態並清除 Cookie；一律 204 | 公開（沒有登入狀態也回 204） |
| `GET` | `/api/v1/auth/me` | 目前使用者的識別與顯示欄位、本人聯絡欄位、固定角色摘要、三項管理權摘要；P1 維持相容舊回應，P3 依 AUT-R08 單一來源切換；未登入 401 `auth.not_authenticated` | 需登入 |
| `PATCH` | `/api/v1/auth/me` | `{appearance: system\|light\|dark}` → 200 `{appearance}` | 需登入、只改本人；401、臨時密碼 403、輸入錯誤 422 |
| `PATCH` | `/api/v1/auth/me/contact` | 僅接收 `extension_1`、`extension_2`、`mobile`、`line_id`、`wechat_id`、`responsibilities`；成功回共用 me 本體，並可由 GET me 重新讀取 | 需登入且只修改本人；未知欄位 422；超長欄位 422 並指向欄位；更新 `updated_by`／`updated_at`，依現有 audit-log 邊界不新增成功事件 |
| `PATCH` | `/api/v1/auth/me/contact` | 只允許 `{extension_1,extension_2,mobile,line_id,wechat_id,responsibilities}`；回共用 `/auth/me` 本體；未知欄位（含 email、帳號、公司及權限欄位）拒絕 | 需登入、只改本人；401、欄位錯誤 422 並指出欄位；臨時密碼 gate 依既有允許清單 |
| `POST` | `/api/v1/auth/password` | AUT-R34 的直接模式，含所有臨時密碼、off 及無 email 的內建 admin；非臨時密碼的一般帳號在 dry-run／on 不得用此路徑繞過 AUT-R59。本人變更密碼，本體 `{"current_password": "…", "new_password": "…"}`；成功 204，並以 `Set-Cookie` 換發新的登入 Cookie；目前密碼錯誤 400 `auth.current_password_incorrect`；新密碼不符規則 422 `auth.password_invalid`；臨時密碼改成同一組 422 `auth.password_unchanged`；外部帳號 403 `permission.denied` | 需登入（臨時密碼未變更時仍放行） |
| `POST` | `/api/v1/auth/password-reset-requests` | `{login}`；一律 202 與 AUT-R58 固定訊息；受限流亦相同 | 公開；off 時登入頁連到 `/support#contact`，dry-run 固定回模擬訊息（SUP-R16） |
| `POST` | `/api/v1/auth/password-resets` | `{token,new_password}`；成功 204，不登入；無效連結統一 400 `auth.invalid_mail_token` | 公開、僅 reset_password token |
| `POST` | `/api/v1/auth/password-change-requests` | `{current_password}`；成功 202 表示排程寄信，不改密碼 | 需本人登入；臨時密碼不可用，403 `auth.password_change_required`，改走 AUT-R34 |
| `POST` | `/api/v1/auth/password-changes` | `{token,new_password}`；成功 204，依 AUT-R35 換發目前裝置 Cookie | 需本人登入及 change_password token；臨時密碼不可用，403 `auth.password_change_required`，改走 AUT-R34 |
| `POST` | `/api/v1/auth/email-verification-requests` | 本人寄驗證信，202 | 需本人登入；臨時密碼可用 |
| `POST` | `/api/v1/auth/email-verifications` | `{token}`；成功 204，只驗證信箱 | 公開、僅 verify_email token |
| `POST` | `/api/v1/auth/email-change-requests` | `{current_password,email}`，202；不改正式 email | 需本人登入 |
| `POST` | `/api/v1/auth/email-changes` | `{token,current_password}`；成功 204，唯一性競爭 409 | 需本人登入、現密碼及 change_email token |
| `POST` | `/api/v1/auth/invitation-acceptances` | `{token,password}`；成功 204，完成後至登入頁 | 公開、僅 invitation token |
| `POST` | `/api/v1/users/{user_id}/invitations` | 寄送／重寄邀請，202；回應無連結 | Admin 或人員管理權，僅可管理之待接受帳號 |
| `DELETE` | `/api/v1/users/{user_id}/invitations` | 撤銷邀請，204 | 同上 |
| `POST` | `/api/v1/users/{user_id}/invitation-fallback` | 撤銷邀請並改發臨時密碼（AUT-R46 後備）；回應同重設臨時密碼，密碼只顯示一次，帳號回到 ready 並須先改密碼 | Admin 或人員管理權，僅可管理之待接受帳號 |
| `GET` | `/api/v1/projects/{project_id}/join-link` | 目前連結的狀態（`state`、`expires_at`、`max_requests`、`received_count`、`unconfirmed_count`、`default_role`），**不含 token 或連結**；沒有連結回 404 `resource.not_found` | 該專案專案經理或 Admin；功能關閉 404 |
| `POST` | `/api/v1/projects/{project_id}/join-link` | 產生或重產（同交易停用舊連結）；本體 `{expires_in_days, max_requests, default_role}`；回 201 `{url, qr_payload, expires_at, ...}`，連結只在這次回應出現，`Cache-Control: no-store`；專案已結案或封存 409 | 同上 |
| `DELETE` | `/api/v1/projects/{project_id}/join-link` | 停用，204 | 同上 |
| `GET` | `/api/v1/join-settings` | `{enabled}`；回應本體不含任何申請資料 | Admin |
| `PUT` | `/api/v1/join-settings` | `{enabled}`；開啟時郵件模式為 off 回 409 `join.mail_disabled`、個資告知未設定回 409 `join.privacy_notice_missing`；成功寫 ALG-R43 事件 | 只限 Admin |
| `POST` | `/api/v1/join-link-lookups` | `{token}`；有效回 200 `{project_name}`（只含專案名稱）；失效一律 404 `join.unavailable` | 公開；功能關閉 404；受 AUT-R75 限流 |
| `POST` | `/api/v1/join-requests` | `{token?, name, email, company_text?, phone?, department?, employee_no?, no_company_account?}`；一般情況 202 固定訊息（AUT-R74）；連結或來源 IP 限流 429 `join.link_busy`；公司網域信箱且未帶 `no_company_account=true` 時 409 `join.use_company_login`（AUT-R79） | 公開；功能關閉 404；限流 |
| `POST` | `/api/v1/join-request-confirmations` | `{token, password?}`；成功 204；信箱已有帳號時不收 `password`；全系統待核准已滿 429 `join.system_busy`；無效 token 400 `auth.invalid_mail_token`；密碼不符規則 422 `auth.password_invalid` | 公開、僅 `join_request` 用途 token |
| `GET` | `/api/v1/join-requests?project_id=&state=&cursor=&limit=` | `{items, next_cursor}`；每列含姓名、信箱、公司文字與伺服器算出的最多 3 個建議公司（只回給核准者）、來源、提醒標籤（`existing_account`、`possible_duplicate`、`company_staff`、`no_company_account`、`already_member`、`project_unavailable`、`account_inactive`）、申請時間；專案經理只回自己專案的申請 | 專案經理（限自己專案）、Admin；功能關閉時仍可處理已待核准的申請（AUT-R63） |
| `POST` | `/api/v1/join-requests/approvals` | `{items:[{request_id, role, company_id?, ack_possible_duplicate?}]}`，至多 100 筆；200 回逐筆結果 `{request_id, ok, user_id?, error_code?}`，逐筆錯誤碼：`join.not_pending`、`join.role_not_allowed`、`join.project_unavailable`、`join.account_inactive`、`join.duplicate_not_acknowledged`、`join.self_approval`、`join.company_not_allowed`；已是成員者回 `ok=true` 並標 `already_member`、不改角色 | 依 AUT-R70；無任何可處理權限 403 |
| `POST` | `/api/v1/join-requests/rejections` | `{request_ids:[…]}`，至多 100 筆；逐筆結果 | 同上 |
| `GET` | `/api/v1/setup/status` | 回傳 `{"setup_required": true \| false}`；`admin` 尚未設定密碼時為 `true` | 公開（AUT-R44） |
| `POST` | `/api/v1/setup/admin-password` | 本體 `{"code": "…", "password": "…"}`；成功 204，設定 `admin` 密碼、作廢首次登入碼、設定登入 Cookie；碼錯誤、過期、作廢或被鎖 401 `setup.invalid_code`；已設定過密碼 409 `setup.already_completed`；密碼不符規則 422 `auth.password_invalid` | 公開（AUT-R44） |
| `GET` | `/api/v1/users?q=&cursor=&limit=` | `{items: [既有 User 欄位], next_cursor}`；依 `(username,id)` 升冪 cursor 分頁，預設 `limit=50`、範圍 1–100；`q` 省略或空白時不篩選，否則以不分大小寫子字串搜尋 `username`、`name_zh`、`name_en`、`email`、`employee_no`；無效 cursor、超長 `q` 或超出範圍的 `limit` 回 422 | Admin 或人員管理權；臨時密碼重設、Admin 權限與管理權授予／收回僅 Admin |
| `GET` | `/api/v1/companies?q=&cursor=&limit=` | `{items: [既有 Company 欄位加 report_name、tax_id、work_scope、people_count、contact_count], next_cursor}`；依 `(name,id)` 升冪 cursor 分頁，預設 `limit=50`、範圍 1–100；`q` 省略或空白時不篩選，否則以不分大小寫子字串搜尋 `name`；人員數含啟用／停用一般帳號，排除 Admin、system、已刪除者；無效 cursor、超長 `q` 或超出範圍的 `limit` 回 422 | Admin 或人員管理權；臨時密碼重設、Admin 權限與管理權授予／收回僅 Admin |

| 其他介面 | 內容 | 對應需求 |
|---|---|---|
| 程式介面 | 路由存取宣告：公開、需登入、需系統管理員、需專案固定角色、本人或 Admin；P1 保持相容既有授權，P3 切換到 AUT-R19 的固定角色與管理權檢查 | AUT-R18～AUT-R22、AUT-R50～AUT-R54 |
| 程式介面 | 目前操作者入口（改寫 `domain-model` 的入口，簽章不變） | AUT-R09 |
| 程式介面 | 一個 `User` 有效 `AuthSession` 筆數的查詢 | AUT-R16 |
| 程式介面 | 設定密碼的 Service 入口（目標 `User`、新密碼、是否標為臨時），供首次設定、`admin` 重設指令與使用者管理 API（0.2.x）呼叫 | AUT-R36、AUT-R46 |
| 程式介面 | 臨時密碼未變更時的允許清單（取得目前使用者、登出、AUT-R34 直接變更密碼，以及 AUT-R61 的 `POST /api/v1/auth/email-verification-requests`） | AUT-R33、AUT-R61 |
| 指令 | 初始化指令（`make init`）印出首次登入碼；重跑時作廢舊碼、印新碼，`admin` 已設定密碼時拒絕 | AUT-R42、AUT-R43 |
| 指令 | `make reset-admin-password`：只指定內建 `admin`，互動輸入兩次密碼，不標為臨時，寫稽核 | AUT-R47、AUT-R37 |
| 環境變數 | 登入狀態的絕對期限與閒置期限（名稱由計畫決定，並寫入 `.env.example`） | AUT-R15 |
| 環境變數 | 登入失敗鎖定的門檻、計算期間、鎖定時間（名稱由計畫決定，並寫入 `.env.example`） | AUT-R28 |
| 環境變數 | 首次登入碼的失敗鎖定門檻、計算期間、鎖定時間（名稱由計畫決定，並寫入 `.env.example`） | AUT-R45 |
| 環境變數 | `INSPECTFLOW_SQLITE_BUSY_TIMEOUT_MS`：SQLite 登入寫鎖等待上限，預設 5000 毫秒，範圍 1～60000 毫秒；非正整數或超出範圍時後端啟動必須拒絕 | #320、#321 |
| 日誌 | 登入成功、失敗、登出，以及首次登入碼被鎖的應用程式日誌：固定 logger 名稱與結構化欄位（名稱由計畫決定） | AUT-R40、AUT-R41、AUT-R45 |
| 畫面 | 前端 `/login` 登入頁（帳號名稱或 email）、`/setup` 首次設定頁；Admin Web、Field Web 的登出操作 | AUT-R29、AUT-R30 |
| 畫面 | 前端 `/settings` 個人設定頁提供一般及強制變更密碼；臨時密碼未變更時導向此頁 | AUT-R38、AUT-R53 |

具體模組、函式、指令與環境變數名稱由計畫決定，不屬於本規格的契約；上表的 HTTP 路徑、狀態碼與錯誤碼是契約。

| 方法 | 路徑 | 用途 | 權限 |
| --- | --- | --- | --- |
| POST | /api/v1/users/{user_id}/email-overrides | {email,confirm:true}；成功 200，依 AUT-R60 強制更正、清驗證與相關 token／Session、通知新舊信箱，回應不含 token；缺確認或非法 email 為 422，唯一性競爭 409 | 只限 Admin；人員管理權與本人一般變更不得使用，非 Admin 403；為規格設計，非負責人裁定 |

## 驗收條件

後端 AC 以 `make check` 內的自動化測試驗證，資料庫由 `alembic upgrade head` 建立，HTTP 請求用 FastAPI 的測試用戶端並以 `https://` 為 base URL（`Secure` Cookie 只在 HTTPS 下回傳）。前端 AC 以 Vitest 與 Testing Library 驗證，API 以測試替身回應。

### 密碼

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC01 | 一段測試用的密碼 | 以本規格的雜湊函式雜湊兩次，並檢查結果 | 兩個雜湊字串都以 `$argon2id$` 開頭，參數段等於程式設定的參數組，且該組是 AUT-R01 列出的 OWASP 配置之一，兩者不同（salt 不同），都不含明文；以正確密碼驗證成功、以錯誤密碼驗證失敗 | AUT-R01 |
| AUT-AC02 | 一個以「與程式設定不同的另一組 AUT-R01 配置」產生的密碼雜湊存在 `UserPassword`（例如程式設定為 19456／2／1 時，用 12288／3／1） | 以正確密碼登入 | 登入成功；`UserPassword.password_hash` 被改寫為程式設定的參數組，且新的雜湊仍能驗證同一個密碼 | AUT-R02 |
| AUT-AC03 | 一個已設定密碼的帳號；測試擷取應用程式日誌 | 分別呼叫登入（成功與失敗）與目前使用者 API | 每個回應本體都不含 `password_hash` 的值、明文密碼與 token；擷取到的日誌不含明文密碼與雜湊 | AUT-R03、AUT-R10 |
| AUT-AC04 | 初始化後的資料庫，內建 `admin` 已設定密碼 | 以 `admin` 重設指令（標準輸入）分別設定：7 字元的密碼；8 字元的密碼；128 字元、其中含中文字（UTF-8 編碼超過 128 個位元組）的密碼；129 字元的 ASCII 密碼；12 字元、只含小寫英文字母的密碼 | 8 字元、128 字元與只含小寫字母的三次成功，每次成功後 `UserPassword` 的雜湊都能驗證剛設定的密碼；7 字元與 129 字元的兩次失敗，`UserPassword` 不變 | AUT-R04、AUT-R47 |

### 登入、登出與目前使用者

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC05 | 一個啟用中、`local`、已設定密碼、帳號名稱為 `anna.deng`、email 為 `Anna.Deng@demo.example` 的帳號 | 分別以 `anna.deng`、`ANNA.DENG`、`anna.deng@demo.example`、` Anna.Deng@DEMO.example `（前後有空白）與正確密碼呼叫 `POST /api/v1/auth/login` | 四次都是 200；本體含該帳號的 `id`、`username`、`email`、`name_en`、`name_zh`、`is_admin`、`is_system`、`must_change_password`、`company`、`department`、`location`、`employee_no`、固定角色與三項管理權摘要，且與同一用戶端緊接著呼叫 `GET /api/v1/auth/me` 的本體逐欄相同；`Set-Cookie` 名稱為 `__Host-inspectflow_session`，帶 `HttpOnly`、`Secure`、`SameSite=Strict`、`Path=/`，沒有 `Domain`；每次資料庫多一筆該帳號的 `AuthSession`，其 `token_hash` 等於 Cookie 值的 SHA-256，且不等於 Cookie 值本身 | AUT-R05、AUT-R08、AUT-R11、AUT-R12、AUT-R52 |
| AUT-AC06 | 六個帳號情境：帳號名稱或 email 不存在；密碼錯誤；帳號已停用；`auth_source = external`；`local` 但沒有 `UserPassword`（含尚未設定密碼的內建 `admin`）；輸入含 `@` 但只符合某人的帳號名稱前段（例如 `anna.deng@x`） | 各以一組登入名稱與密碼呼叫登入 | 六次都回 401，回應本體逐位元組相同（`error.code` 為 `auth.invalid_credentials`），都沒有 `Set-Cookie`，`AuthSession` 筆數不變；帳號不存在與沒有密碼的兩種情況，密碼驗證函式仍被呼叫一次 | AUT-R06 |
| AUT-AC07 | 已登入的用戶端 | 呼叫 `POST /api/v1/auth/logout`，再以同一個 Cookie 呼叫 `GET /api/v1/auth/me`；另以沒有 Cookie 的用戶端呼叫登出 | 登出回 204，`Set-Cookie` 讓瀏覽器清除該 Cookie，該筆 `AuthSession` 已不存在；之後的 `me` 回 401 `auth.not_authenticated`；沒有 Cookie 的登出也回 204 | AUT-R07 |
| AUT-AC08 | 已登入與未登入用戶端；已登入者含內建 `admin`、一般帳號與具每專案單一固定角色及零個或多個彼此獨立管理權的帳號 | 呼叫登入與 `GET /api/v1/auth/me` | 登入與 me 回應本體完全相同；保留 `appearance`、`id`、`username`、`email`、`name_en`、`name_zh`、`is_admin`、`is_system`、`must_change_password`、`company`、`department`、`location`、`employee_no` 及其 nullability；P1 既有回應欄位保持相容；P3 回每專案恰一固定角色與分開的三管理權摘要，不回傳自訂權限集合、多角色、舊模組／委派／外部協作者欄位；`admin` 的系統管理摘要為 true；未登入 401 `auth.not_authenticated` | AUT-R08、AUT-R10、AUT-R54、DOM-R46、DOM-R50 |
| AUT-AC80 | 已登入一般、Admin、無功能權限帳號；另一帳號 B | 依序保存三態，用另一登入 session 讀取 me，重新登入 | 值持久化；B 不變；登入與 me 都回必填 appearance；未登入 401；帶 user_id、非法值、null、空 body 回 422，資料不變 | AUT-R55 |
| AUT-AC81 | 正常或強制改密碼帳號 | 從「姓名 ▾ → 設定」操作外觀；模擬保存失敗、快取存取失敗，換帳號登入 | 正常三態即時套用，保存失敗提示並回復；首次繪製前安全快取生效，換帳號服從新帳號；強制改密碼流程及允許清單不變 | AUT-R55、UDS-AC08、UDS-AC14 |
| AUT-AC82 | 已保存外觀的帳號與既有稽核紀錄 | 修改外觀並查詢 audit_logs 及修改紀錄 | 無新增稽核事件，updated_by 為本人，updated_at 更新；權限與其他帳號資料不變 | AUT-R55、ALG-R07、PR-08 |
| AUT-AC09 | 一條僅存在於測試中、需登入、會透過目前操作者入口寫入一筆 `Company` 的路由；另有一段不經過 HTTP 請求、直接呼叫同一個 Service 的測試程式 | 以已登入的帳號 U 呼叫該路由；再不帶 Cookie 呼叫；再執行那段測試程式 | 第一次寫入的 `created_by`、`updated_by` 為 U；第二次回 401 且沒有寫入；第三次寫入的 `created_by` 為內建 `admin` | AUT-R09 |

### 登入狀態

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC10 | 一個帳號 | 登入兩次（兩個不同用戶端），第二次請求時另帶上第一次取得的 Cookie | 兩次取得的 token 不同，長度至少 43 個 base64url 字元（256 位元）；第二次回應的 token 不等於請求帶來的 token；兩個 Cookie 都能呼叫 `me` 成功（同一人可有多筆） | AUT-R11、AUT-R13、AUT-R17 |
| AUT-AC11 | 帳號 U 已在兩個用戶端登入 | 直接在資料庫把 U 的 `is_active` 改為 `false`（不經過任何登出或撤銷流程），再以兩個 Cookie 各呼叫 `me` | 兩次都回 401 `auth.not_authenticated`；U 的 `AuthSession` 都已刪除 | AUT-R14 |
| AUT-AC12 | 一個啟用中的 `external` 帳號 E（沒有 `UserPassword`）；由測試直接呼叫「建立登入狀態」的函式替 E 建立登入狀態 | 以取得的 Cookie 呼叫 `me`；再以 E 的 email 與任意密碼呼叫登入 API | `me` 回 200（登入狀態的檢查不因 `auth_source` 拒絕）；密碼登入回 401 `auth.invalid_credentials` | AUT-R06、AUT-R14、AUT-R27 |
| AUT-AC13 | 以可替換的時鐘控制時間；未設定逾時相關環境變數，因此 A = 8 小時、I = 60 分鐘（AUT-R15 的預設值） | 登入後，每隔少於 I 的時間呼叫一次 `me`，在登入後 A 減 1 秒時呼叫一次，再推進到剛好 A 呼叫一次；另兩個用戶端各自登入後，一個閒置剛好 I、一個閒置 I 加 1 秒再呼叫 `me`；每次成功呼叫後檢查 `last_seen_at` | 第一個用戶端到 A 減 1 秒時都成功、剛好 A 時 401；閒置剛好 I 的用戶端成功、閒置 I 加 1 秒的用戶端 401；成功呼叫後 `last_seen_at` 等於當下時間；過期的 `AuthSession` 都已刪除 | AUT-R15 |
| AUT-AC14 | 帳號 U 有兩筆有效與一筆已過期的 `AuthSession`；帳號 V 沒有 | 計算 U、V 的有效登入狀態筆數 | U 為 2、V 為 0 | AUT-R16 |
| AUT-AC15 | 預設的環境（未設定逾時相關環境變數），以及分別設定這兩個環境變數的環境 | 讀取後端的逾時設定 | 未設定時，閒置期限為 60 分鐘、絕對期限為 8 小時；有設定時等於設定值；`.env.example` 列出這兩個變數 | AUT-R15 |

### 權限檢查

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC16 | 正式應用程式掛載的所有業務路由（範圍同 API-AC01）；另在測試中掛上一條沒有宣告存取層級的路由 | 執行路由宣告檢查 | 正式路由全部有宣告，公開路由恰為健康檢查、`GET /api/v1/version`、登入、登出、`GET /api/v1/setup/status`、`POST /api/v1/setup/admin-password`、`GET /api/v1/deployment/profile`、`GET /api/v1/deployment/logo/{variant}`；加上未宣告的路由後，檢查失敗並指出該路由 | AUT-R18、AUT-R44 |
| AUT-AC17 | 測試中的四條路由，分別宣告需登入、需 Admin、需專案權限、本人或 Admin | 不帶 Cookie 呼叫四條路由 | 都回 401 `auth.not_authenticated`，路由處理函式都沒有被執行 | AUT-R18、AUT-R23 |
| AUT-AC18 | 專案 P、Q；U 在 P 的唯一固定角色為專案查核人員，另有工程師 E、經理 M、非成員 X；Admin A | 各角色呼叫查核讀取／執行及專案內容端點 | U、E、M 依逐層包含矩陣取得相應能力；X 無專案權限；純管理權不授予專案內容；A 依系統管理例外放行 | AUT-R19 |
| AUT-AC19 | U 的 P 固定角色由查核人員升為工程師；同時驗證請求間更新 | 使用同一登入狀態再次呼叫授權端點 | 下一請求反映單一新角色；不得把舊新角色聯集 | AUT-R19、AUT-R51 |
| AUT-AC20 | 一條需 Admin 的測試路由；Admin A、非 Admin 的 U | 各呼叫一次 | A 放行；U 回 403 `permission.denied` | AUT-R20 |
| AUT-AC21 | 一條「本人或 Admin」、以路徑指定目標 `User` 的測試路由；使用者 U、V、Admin A | U 以自己為目標、U 以 V 為目標、A 以 V 為目標各呼叫一次 | 第一、三次放行；第二次 403 `permission.denied` | AUT-R21 |
| AUT-AC22 | 共用錯誤碼列舉與由它產生的對照表（API-AC10） | 檢查對照表 | 含 `auth.not_authenticated`、`auth.invalid_credentials`、`permission.denied`，且都符合 API-AC09 的 dot-namespace 格式 | AUT-R23 |
| AUT-AC71 | 具四固定角色的專案成員、具單一全域管理權但非成員者、Admin | 呼叫需專案角色及需管理權端點 | 專案端點依固定角色矩陣；管理權端點只依相應管理權；管理權不授予專案內容 | AUT-R19、AUT-R20 |
| AUT-AC72 | 查核人員、工程師、經理分別作為任務執行者；另有各角色操作者 | 查詢被指派候選／我的任務／執行查核，並嘗試派出與調整指派 | 三種角色皆可作為候選並看見/執行所屬任務；只有工程師、經理可規劃派出或調整指派 | AUT-R19、AUT-R22 |
| AUT-AC73 | P1 與 P3 的分期環境 | 比較導覽改版前後及 P3 切換前後 API 授權 | P1 導覽／名稱更新不改底層授權；P3 才切換至單一固定角色及管理權模型 | AUT-R50 |
| AUT-AC74 | 舊專案工程師、現場工程師、專案查閱人員與既有跨專案／範本管理權資料；另有自建角色、無角色及其他不明對應記錄 | 執行 P3 回填並逐項比對 | 專案工程師映射專案經理；現場工程師映射專案查核人員；專案查閱人員保留；舊看全部進度權映射跨專案管理權；舊管理範本權映射範本管理權。自建角色、無角色及其他無唯一對應記錄停止並逐人列待決（負責人），不得以權限聯集靜默擴權 | AUT-R19、AUT-R50 |
| AUT-AC75 | Admin、具三種管理權的帳號與一般成員 | 呼叫 `/api/v1/auth/me` | 回應摘要各自反映目前登入者與成員資料；不得把管理權換算為全專案內容權限 | AUT-R52 |
| AUT-AC76 | 同一批角色與管理權資料，涵蓋存取檢查、`/auth/me`、`/me/projects` 及專案 API | 逐一取得授權結果並在變更後再次請求 | 所有路徑使用一致的單一權限來源；變更立即反映；/me/projects 僅列本人專案 | AUT-R51、AUT-R54 |
| AUT-AC77 | 查核人員、工程師、經理各為至少一項任務的受指派人；經理僅有一個所屬專案 | 查詢 `/api/v1/me/projects` 及執行入口摘要 | 專案集合依本人 ProjectMember；角色摘要為單一固定角色。單一專案經理的登入落點仍依 A1 進該專案概況，由 ui-design-system 驗收 | AUT-R54 |

### 首次設定與 admin 重設

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC23 | **已被取代**（由 AUT-AC54～AUT-AC64 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗收：以設定密碼的指令替負責人帳號設定密碼。該指令已移除（AUT-R24 已被取代） | | | AUT-R24（已取代） |
| AUT-AC24 | 初始化後的資料庫，內建 `admin` 已設定密碼 | 分別執行 `admin` 重設指令：兩次輸入不同；兩次相同但只有 7 字元；另在 `admin` 尚未設定密碼的資料庫執行一次 | 三次都回報失敗；`UserPassword` 筆數與內容不變，沒有新增稽核紀錄；第三次的失敗訊息提示改用初始化指令 | AUT-R47 |
| AUT-AC25 | 初始化後的資料庫，內建 `admin` 已設定密碼；執行環境設有 `INSPECTFLOW_PASSWORD`、`PASSWORD` 兩個環境變數，值為一組有效密碼 | 以 `--help` 取得重設指令的定義；再以空的標準輸入、另在指令列多加 `--password <有效密碼>` 各執行一次 | 指令列定義沒有任何接受密碼的選項，也沒有指定帳號的參數；空輸入時指令回報失敗、沒有使用環境變數的值；多加 `--password` 時指令以「不認得的參數」失敗；兩次 `UserPassword` 都沒有變動 | AUT-R47 |
| AUT-AC32 | **已被取代**（由 AUT-AC58 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗收：以設定密碼的指令替內建 `admin` 設定密碼後可登入。改由首次設定流程取得 `admin` 的第一個密碼 | | | AUT-R24（已取代） |
| AUT-AC54 | 初始化後的空資料庫（未做過任何設定） | 執行初始化指令；查詢 `SetupCode`、`UserPassword`、稽核紀錄與指令輸出 | 輸出恰有一組首次登入碼；`SetupCode` 恰一筆，`code_hash` 不等於輸出的碼、也無法在資料庫任何欄位找到明文，`expires_at` 為建立時間加 24 小時，`voided_at` 為空；內建 `admin` 沒有 `UserPassword`；稽核紀錄 0 筆；沒有 `Company`，也沒有 `admin` 以外的 `User` | AUT-R42、DOM-R53 |
| AUT-AC55 | 初始化後、`admin` 尚未設定密碼，已有舊碼 C1 | 再執行初始化指令，得到新碼 C2；分別以 C1、C2 呼叫 `POST /api/v1/setup/admin-password`（密碼有效）；接著在 `admin` 已設定密碼後再執行初始化指令 | 第二次執行時 C1 的 `SetupCode` 已填 `voided_at`、新增一筆有效的 C2，其餘資料筆數不變；C1 回 401 `setup.invalid_code`，C2 成功；`admin` 已設定密碼後的初始化指令拒絕並回報已初始化，不產生新碼、`SetupCode` 與其他資料都不變 | AUT-R43、DOM-R13 |
| AUT-AC56 | 初始化後、`admin` 尚未設定密碼、碼 C 有效；可控時間 | 呼叫 `GET /api/v1/setup/status`；以 C 與符合 AUT-R04 的密碼呼叫 `POST /api/v1/setup/admin-password`；再呼叫 `status`；再以同一組 C 呼叫第二次 | `status` 先回 `true` 後回 `false`；第一次成功（204），`admin` 有 `UserPassword` 且 `must_change_password` 為 `false`，`SetupCode` 已填 `voided_at`，回應帶 `admin` 的登入 Cookie 且該 Cookie 可呼叫 `me`；恰有一筆 `user.password_set` 稽核，操作者為內建 `admin`（系統事件，ALG-R18）；第二次回 409 `setup.already_completed` | AUT-R44、AUT-R25、ALG-R18 |
| AUT-AC57 | 初始化後、碼 C 有效；另備：已過期的碼（時間快轉 24 小時）、已作廢的碼、隨機錯碼 | 各以一種碼與有效密碼呼叫 `POST /api/v1/setup/admin-password` | 全部回 401，回應本體逐位元組相同（`error.code` 為 `setup.invalid_code`），沒有 `Set-Cookie`；`UserPassword`、SetupCode 的碼與有效狀態、稽核紀錄都不變。為符合 AUT-R45，隨機錯碼得更新目前有效 SetupCode 的失敗計數與鎖定欄位 | AUT-R44、AUT-R42、AUT-R45 |
| AUT-AC58 | 初始化後、碼 C 有效 | 以 C 與 7 字元的密碼呼叫；再以 C 與符合規則的密碼呼叫 | 第一次回 422 `auth.password_invalid`，`SetupCode` 未作廢、失敗計數不增加、`UserPassword` 未寫入；第二次成功，`admin` 可用帳號名稱 `admin` 與該密碼登入（取代 AUT-AC32 的驗證） | AUT-R44、AUT-R04、AUT-R05 |
| AUT-AC59 | 初始化後、碼 C 有效；可控時間；設有應用程式日誌擷取；另有一般帳號 U（AUT-AC27 的情境） | 在 15 分鐘內以隨機錯碼呼叫 10 次；再以正確的 C 呼叫；快轉到第 10 次失敗起滿 15 分鐘後再以 C 呼叫；另於鎖定前後，讓 U 各做 5 次密碼登入失敗 | 前 10 次回 401；鎖定期間以正確的 C 也回 401 `setup.invalid_code`，回應與一般失敗相同、沒有額外標頭；15 分鐘後 C 成功；被鎖時應用程式日誌有一筆紀錄、稽核紀錄 0 筆；日誌不含任何輸入的碼；U 的登入失敗計數只受自己的 5 次影響，首次登入碼的失敗不計入 U，也不解除 U 的鎖定 | AUT-R45、AUT-R28、AUT-R41 |
| AUT-AC60 | 初始化後、首次登入碼被鎖定中 | 再執行初始化指令；以新碼呼叫 | 新碼成功（重跑清除鎖定，AUT-R43；判讀，見 [AUT-Q7](#aut-q7)） | AUT-R43、AUT-R45 |
| AUT-AC61 | 首次設定精靈的臨時密碼後備；`admin` 已登入（首次設定之後），呼叫 Service 入口新增使用者 T 兩次：未勾「給予 admin 權限」與勾選；可用 [#263](https://github.com/speko-tw/inspect-flow/issues/263) 的新增使用者 API 驗證時以 API 為準 | 讀取建立回應；再嘗試以任何方式再次取得 T 的臨時密碼；T 以帳號名稱與臨時密碼登入 | 回應含一組符合 AUT-R04 的臨時密碼，只出現這一次；資料庫只存雜湊；`must_change_password` 為 `true`，T 登入後被要求先變更密碼（AUT-R33）；未勾選的 `is_admin` 為 `false`，勾選的為 `true` 並多一筆 `user.admin_changed`；勾選框預設值為不勾 | AUT-R46、AUT-R36、AUT-R33 |
| AUT-AC62 | 初始化後，`admin` 已設定密碼並登入兩個用戶端，且處於密碼登入鎖定狀態 | 以標準輸入提供兩次相同的有效密碼，執行 `make reset-admin-password`；再以新密碼與帳號名稱 `admin` 登入 | 指令成功；原本兩個用戶端的 `me` 回 401；鎖定與失敗計數已清除，新密碼登入回 200 且 `must_change_password` 為 `false`；恰有一筆 `user.password_set` 稽核，操作者為內建 `admin`（系統事件）；`created_by`、`updated_by` 為內建 `admin` | AUT-R47、AUT-R25、AUT-R28、AUT-R39 |
| AUT-AC63 | 初始化後、`admin` 尚未設定密碼 | 執行重設指令 | 指令拒絕、資料不變，並提示改用初始化指令（判讀，見 [AUT-Q7](#aut-q7)） | AUT-R47 |
| AUT-AC64 | 專案的指令清單（Makefile 與後端指令入口） | 檢查是否有可用來設定「一般使用者」密碼的指令，並執行 `make help` | 沒有一般的設定密碼指令；只有初始化與 `reset-admin-password` 兩種與密碼相關的指令 | AUT-R24（已取代）、AUT-R47 |
| AUT-AC65 | 前端登入頁與首次設定頁；`setup_required` 分別為 `true`、`false` | 未登入時開啟 Admin Web 根路徑；在 `false` 時直接開啟首次設定頁；在登入頁輸入 `anna.deng` 與 `anna.deng@demo.example`；在首次設定頁輸入錯碼；再以有效碼與密碼完成設定，並在新增第一個使用者的步驟送出 | `true` 時被導向首次設定頁；`false` 時首次設定頁不可進入（導向登入頁）；登入頁兩種輸入都能登入，欄位標示為「帳號名稱或 email」；錯碼只顯示一種通用訊息；設定成功後進入新增第一個使用者的步驟，送出後顯示一次臨時密碼，「給予 admin 權限」預設不勾（AUT-R46） | AUT-R29、AUT-R44、AUT-R46 |
| AUT-AC66 | 應用程式日誌與稽核紀錄擷取；完成一次首次設定、一次失敗的首次登入碼輸入、一次把密碼打在帳號欄的登入失敗 | 全文搜尋日誌與稽核紀錄 | 找不到首次登入碼（輸入與產生的）、密碼、雜湊、token、Cookie 值，也找不到登入失敗時輸入的帳號欄原文 | AUT-R41、AUT-R42 |

### 臨時密碼與變更密碼

以下的測試帳號 T 是啟用中、`is_admin = false` 的 `local` 帳號。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC33 | 對空資料庫執行 `alembic upgrade head` 之後，以 ORM 新增一筆不指定 `must_change_password` 的 `UserPassword` | 用 SQLAlchemy inspector 檢查 `UserPassword` 資料表，讀回該筆；再新增一筆 `must_change_password` 為空值的資料 | 有 `must_change_password` 欄位且不可空值；讀回的值為 `false`；空值那一筆被資料庫拒絕，筆數不變 | AUT-R32 |
| AUT-AC34 | off 或採首次設定後備；初始化後的資料庫；`admin` 已由首次設定取得密碼；另有由 Admin 經 Service 入口新增的帳號 T | 各自登入後呼叫 `GET /api/v1/auth/me`；再以 `admin` 重設指令重設 `admin` 密碼並登入 | T 的 `UserPassword.must_change_password` 為 `true`，登入與 `me` 的本體 `must_change_password` 為 `true`；`admin` 首次設定與重設後的標記都是 `false`，本體為 `false` | AUT-R08、AUT-R37、AUT-R44、AUT-R47 |
| AUT-AC35 | T 的密碼標為臨時；一條僅存在於測試中、需登入的路由，處理函式會計數；一個 `external` 帳號 E，有一筆 `must_change_password = true` 的 `UserPassword`（模擬轉成外部帳號前留下的），由測試直接呼叫「建立登入狀態」的函式替 E 建立登入狀態 | T 登入，依序呼叫 `me`、測試路由、登出；E 以取得的 Cookie 呼叫測試路由 | T 登入 200 並取得 Cookie；`me` 200；測試路由 403 `auth.password_change_required`，處理函式計數為 0；登出 204；E 呼叫測試路由放行（標記不影響外部帳號） | AUT-R32、AUT-R33 |
| AUT-AC36 | 臨時密碼允許清單；off／dry-run／on | 比對正式路由並在臨時密碼 Session 下逐條呼叫 | 只包含 me、logout、直接變更密碼與 R61 本人驗證路由；直接完成不依賴驗證或 R59 確認；其他設定、業務與管理操作仍拒絕 | AUT-R33、AUT-R59、AUT-R61 |
| AUT-AC37 | AUT-R34 的直接模式（含三模式下所有臨時密碼）；T 的密碼標為臨時且已登入；E 同 AUT-AC35 | T 分別送出：錯誤的目前密碼；正確的目前密碼與 7 字元的新密碼；正確的目前密碼與「和目前密碼相同」的新密碼。E 以正確格式的本體呼叫變更密碼 | 依序回 400 `auth.current_password_incorrect`、422 `auth.password_invalid`、422 `auth.password_unchanged`、403 `permission.denied`；四次之後 T 的 `UserPassword`（雜湊與標記）不變，T 的登入狀態筆數不變 | AUT-R34 |
| AUT-AC38 | AUT-R34 的直接模式（含三模式下所有臨時密碼）；T 的密碼標為臨時，在三個用戶端 A、B、C 登入；記下 A 原本的 Cookie 值 | A 以正確的目前密碼與一組符合規則的新密碼呼叫變更密碼；之後 A 以回應換發的 Cookie 呼叫 AUT-AC35 的測試路由，另以 A 原本的 Cookie、B、C 呼叫 `me`；再分別以舊密碼、新密碼登入 | 變更回 204，`Set-Cookie` 帶新的 token（不等於原本的值，長度至少 43 個 base64url 字元，屬性同 AUT-AC05）；`must_change_password` 為 `false`，雜湊能驗證新密碼，`updated_by` 為 T；新 Cookie 呼叫測試路由放行；A 原本的 Cookie、B、C 都回 401，T 只剩一筆 `AuthSession`，其 `token_hash` 等於新 Cookie 值的 SHA-256；舊密碼登入 401、新密碼登入 200 | AUT-R09、AUT-R34、AUT-R35 |
| AUT-AC39 | 帳號 T 已登入兩個用戶端 | 直接呼叫設定密碼的 Service 入口：標為臨時設定一次，檢查後再不標為臨時設定一次；另以 7 字元的密碼呼叫一次 | 第一次後標記為 `true`、第二次後為 `false`，每次的雜湊都能驗證剛設定的密碼，兩個用戶端在第一次後都回 401；7 字元那一次被拒絕，`UserPassword` 不變 | AUT-R04、AUT-R25、AUT-R36 |
| AUT-AC40 | 共用錯誤碼列舉與由它產生的對照表（API-AC10） | 檢查對照表 | 含 `auth.password_change_required`、`auth.current_password_incorrect`、`auth.password_invalid`、`auth.password_unchanged`，且都符合 API-AC09 的 dot-namespace 格式 | AUT-R33、AUT-R34 |
| AUT-AC43 | 帳號 T 為 `is_admin = true`、`must_change_password = true`，已登入；T 是專案 P 的成員，角色含 `report.read`；AUT-AC17 的四條測試路由（需登入、需 Admin、需專案權限 `report.read`、本人或 Admin），處理函式會計數 | T 以 P 與自己為目標呼叫四條路由；再由測試把標記改為 `false`，重呼叫一次 | 第一次四條都回 403 `auth.password_change_required`，處理函式計數都是 0；標記清除後四條都放行 | AUT-R18、AUT-R33 |
| AUT-AC44 | 專案 P；Admin A 不是 P 的成員；非 Admin 的 U 是 P 的成員，角色只有 `report.read`；四條測試路由分別要求 `evidence.create`、`evidence.update`、`evidence.delete`、`report.approve` | A、U 各呼叫四條路由 | A：四條都放行；U：四條都回 403 `permission.denied` | AUT-R19 |

### 外部身分來源與登入失敗

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC26 | 一個 `local` 帳號，不經過登入 API，由測試直接呼叫「建立登入狀態」的函式 | 以回傳的 Cookie 呼叫 `me` | 200；建立登入狀態的函式簽章不含密碼參數 | AUT-R27 |
| AUT-AC27 | 一個 `local` 帳號 U，密碼為 P；以可控時間測試；未設定鎖定相關環境變數 | 在時間 T0 起 1 分鐘內以錯誤密碼登入 10 次（第 10 次在時間 L）；接著以 P 登入；在 L 加 14 分鐘以錯誤密碼再登入一次；在 L 加 15 分鐘減 1 秒、L 加 15 分鐘各以 P 登入一次 | 前 10 次都回 401 `auth.invalid_credentials`；L 之後、L 加 15 分鐘之前的三次（含 P）都回 401，狀態碼與回應本體和一般失敗完全相同，沒有 `Set-Cookie`；L 加 15 分鐘以 P 登入回 200 | AUT-R28 |
| AUT-AC45 | 同 AUT-AC27 的 U；可控時間 | 情境一：在時間 T0 以錯誤密碼登入 9 次，在 T0 加 15 分鐘減 1 秒再錯 1 次，接著以 P 登入。情境二（新帳號）：在 T0 錯 9 次，在 T0 加 15 分鐘再錯 1 次，接著以 P 登入 | 情境一以 P 登入回 401（第 10 次在 15 分鐘內，已鎖定）；情境二以 P 登入回 200（前 9 次經過剛好 15 分鐘，不再計入） | AUT-R28 |
| AUT-AC46 | 同 AUT-AC27 的 U；可控時間 | 在 1 分鐘內依序：錯 9 次、以 P 登入、再錯 9 次、以 P 登入、再錯 10 次、以 P 登入 | 前兩次以 P 登入都回 200（成功會清零，所以 18 次失敗沒有觸發鎖定）；連續錯 10 次後以 P 登入回 401 | AUT-R28 |
| AUT-AC47 | 同 AUT-AC27 的 U，已登入；可控時間 | 以錯誤的目前密碼呼叫變更密碼 API 5 次，再以錯誤密碼登入 5 次；接著以 P 登入，並以正確的目前密碼 P 與有效新密碼呼叫變更密碼 API | 以 P 登入回 401；變更密碼及 email 驗現密碼回 400 `auth.current_password_incorrect`，回應與一般的目前密碼錯誤相同；`UserPassword` 與登入狀態筆數不變 | AUT-R28、AUT-R34 |
| AUT-AC48 | 預設的環境（未設定鎖定相關環境變數），以及分別設定這三個環境變數的環境 | 讀取後端的鎖定設定 | 未設定時為 10 次、15 分鐘、15 分鐘；有設定時等於設定值；`.env.example` 列出這三個變數 | AUT-R28 |
| AUT-AC53 | 同 AUT-AC27 的 U；依 AUT-AC27 觸發鎖定（第 10 次在時間 L），鎖定仍在生效中 | 在鎖定期間，經設定密碼的 Service 入口（Admin 設定臨時密碼的畫面，或以測試直接呼叫入口）替 U 重設密碼 | 重設後立即以新密碼登入回 200（鎖定已解除、失敗計數已歸零）；重設前後 `AuthSession` 與 `UserPassword` 的筆數、`updated_by` 符合 AUT-R36 的一般寫入行為 | AUT-R28、AUT-R36 |
| AUT-AC67 | SQLite 資料庫；一個已知帳號（含密碼錯誤與正確密碼）、一個已鎖定帳號，以及一個未知帳號；以較短的 `INSPECTFLOW_SQLITE_BUSY_TIMEOUT_MS` 設定重現另一連線持有寫鎖 | 寫鎖仍被持有時分別呼叫三種登入情境；釋放寫鎖後再次登入未知與已鎖定帳號 | 寫鎖等待逾時的所有情境都回 503 `server.temporarily_unavailable`、`Retry-After: 5`，回應本體相同且沒有 `Set-Cookie`；逾時沒有新增或改變失敗計數、沒有建立 `AuthSession`，也沒有 `auth.login_failed` 日誌；鎖釋放後，未知與已鎖定帳號都回 401 `auth.invalid_credentials`、沒有 Cookie，且各記一筆對應的失敗日誌 | AUT-R28；`test_sqlite_write_lock_timeout_returns_retryable_error`、`test_locked_account_and_unknown_login_share_sqlite_timeout` |
| AUT-AC68 | `INSPECTFLOW_SQLITE_BUSY_TIMEOUT_MS` 分別設為 `1`、`60000`、`60001` 毫秒 | 啟動後端應用程式 | 1 與 60000 毫秒可啟動；60001 毫秒啟動失敗並指出變數名稱 | AUT-R28；`test_sqlite_busy_timeout_accepts_bounds`、`test_sqlite_busy_timeout_rejects_above_maximum` |
| AUT-AC69 | 專案 P；成員 U 為專案查閱人員；成員 F 為專案查核人員；非成員 N；Admin A 不屬於 P | U、F、N、A 讀取 `GET /api/v1/projects/{project_id}`；A 另讀取不存在的專案 | U、F 均回 200 且只含基本欄位；N 回 403 `permission.denied`；A 回完整欄位；不存在的專案回 404 `resource.not_found` | AUT-R19、DOM-R43 |
| AUT-AC70 | Admin；四種固定角色、非成員及三項管理權的測試帳號；兩個專案 | 各呼叫 `GET /api/v1/auth/me`；比較不同專案數下的查詢數 | 回應中的角色摘要只包含本人實際參與專案的單一角色，管理權摘要分欄；非成員不因管理權取得專案摘要；查詢數不隨專案數線性增加 | AUT-R08、AUT-R19、AUT-R54 |

### 稽核紀錄與日誌

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC49 | 初始化後的資料庫；一般帳號 U（由 Admin 經 Service 入口設定臨時密碼）與已設定密碼的內建 `admin`；`audit-log` 的寫入入口可用 | 以 Service 入口替 U 設定臨時密碼一次；以 `admin` 重設指令替 `admin` 重設一次；再執行一次兩次輸入不同的重設指令 | 前兩次各恰有一筆 `user.password_set`，`entity_id` 分別是 U 與內建 `admin`，`created_by` 都是內建 `admin`（Service 入口那次為實際操作的 Admin），`is_temporary` 符合 AUT-R37；失敗的那次沒有紀錄；紀錄的 `before`、`after` 序列化後不含輸入的密碼或雜湊 | AUT-R39、AUT-R41 |
| AUT-AC50 | 初始化後的資料庫；Admin A、一般帳號 U，U 已有一組非臨時的本地密碼；`audit-log` 的寫入入口可用 | A 經 Service 入口替 U 設定臨時密碼；U 登入後以變更密碼 API 改成新密碼；再以太短的新密碼、錯誤的目前密碼各呼叫一次 | 前兩次各恰有一筆 `user.password_set`，`entity_id` 是 U，`created_by` 依序是 A、U，`before.is_temporary`／`after.is_temporary` 依序為 `false`／`true`、`true`／`false`；被拒絕的兩次沒有紀錄；紀錄序列化後不含任何一組密碼、雜湊或 Cookie 值 | AUT-R39、AUT-R41 |
| AUT-AC51 | 同 AUT-AC27 的 U；可控時間 | 依 AUT-AC27 觸發鎖定（第 10 次在時間 L），鎖定期間再嘗試 2 次 | `audit_logs` 恰有一筆 `user.locked`，`entity_id` 是 U，`created_by` 是內建 `admin`，`after.locked_until` 等於 L 加 15 分鐘；鎖定期間的嘗試沒有新增紀錄；登入回應仍是 401 | AUT-R28、AUT-R39 |
| AUT-AC52 | 一個 `local` 帳號 U；測試攔截該 logger 的輸出 | 以正確密碼登入、登出；以錯誤密碼登入；以不存在的 email 登入；U 被鎖後以正確密碼登入 | 依序各有一筆 `auth.login_succeeded`、`auth.logout`、`auth.login_failed`（帳密不符）、`auth.login_failed`（`user_id` 為空值）、`auth.login_failed`（鎖定中）；`user_id` 正確；所有日誌的訊息與欄位都不含送出的密碼、Cookie 值、token 或送出的 email 原文；`audit_logs` 沒有登入、登出的紀錄 | AUT-R40、AUT-R41 |

### 前端

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC28 | 目前使用者 API 的測試替身回 401 | 分別渲染 `/tasks/123` 與 `/projects/456` | 兩者都導向 `/login`，並保留原本的路徑；登入 API 的替身回 200 後送出表單，畫面回到原本且仍可存取的路徑 | AUT-R29、AUT-R53 |
| AUT-AC29 | 公開 profile 的 `password_reset_enabled` 為 true、false 或讀取失敗；登入 API 測試替身依序回 401、503、網路錯誤 | 開啟登入頁並送出錯誤密碼 | 登入頁只有「忘記密碼？」與「需要協助？」兩個連結；忘記密碼依旗標連 `/forgot-password` 或 `/support#contact`，profile 失敗採 `/support#contact`；需要協助連 `/support` 並保留來源；401 一律顯示 AUT-R06 通用訊息，錯誤框沒有求助文字或連結；503 與網路錯誤顯示簡短狀態訊息；密碼欄位為 `type=password` | AUT-R06、AUT-R29；SUP-R13、SUP-R16 |
| AUT-AC30 | 已登入的畫面；測試監看 `localStorage`、`sessionStorage` 與 `fetch` | 完成登入、瀏覽、登出 | 登入與登出請求以 `credentials: 'same-origin'`（或預設）送出，前端沒有自行設定 Cookie 或 `Authorization` 標頭；`sessionStorage` 未被寫入，`localStorage` 只允許 AUT-R55 的外觀快取，以及 IP-R35 的兩項非登入資料：專案項目草稿（以專案與使用者隔離、24 小時到期、登出成功時清除、進頁時清掉非目前使用者的草稿；登入逾時不清）與項次輸入模式偏好（`inspect-flow:project-item-grid-mode`，只存 `table` 或 `strip`（畫面顯示表格／卡片）），皆不含登入資訊或憑證；登出後呼叫了登出 API 並導向 `/login` | AUT-R30 |
| AUT-AC41 | AUT-R34 的直接模式（含三模式下所有臨時密碼）；目前使用者 API 的測試替身回 200、`must_change_password` 為 `true` 另有 must_change_password=true 且沒有功能權限的帳號。 | 分別從 `/tasks/123` 與 `/projects/456` 進入；在 `/settings` 的變更密碼表單送出，API 替身回 204 且目前使用者的替身改回 `must_change_password` 為 `false` 先提交空白／錯誤臨時密碼，再成功設定新密碼；另在強制狀態下開啟 `/support` 與 `/support/manual`。 | 兩者都在 `/settings` 強制變更密碼，保留原目的路徑；成功後回到原本且仍可存取的路徑。強制情境使用新標題、臨時密碼說明及欄名；嘗試其他功能路由仍返回設定頁，一般設定保留原標題與欄名。 錯誤與摘要使用臨時密碼，成功後留在設定並恢復一般文案；強制狀態下開啟支援頁不被導向 `/settings`，支援頁可用（SUP-AC02）。 | AUT-R38、AUT-R53 |
| AUT-AC42 | AUT-R34 的直接模式（含三模式下所有臨時密碼）；變更密碼頁；變更密碼 API 的替身依序回 400 `auth.current_password_incorrect`、422 `auth.password_invalid`、422 `auth.password_unchanged` | 先在兩個新密碼欄位輸入不同的值送出；再輸入相同的值送出三次 | 兩次新密碼不同時沒有呼叫 API，並顯示不一致的訊息；三次錯誤各顯示一則不同的訊息；三個密碼欄位的 `type` 都是 `password` | AUT-R38 |

### 資料表

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC31 | 對空資料庫執行 `alembic upgrade head` 之後，已有一筆 `User` 與它的 `UserPassword`、`AuthSession`，以及一筆 `SetupCode` | 用 SQLAlchemy inspector 檢查 `UserPassword`、`AuthSession`、`SetupCode` 資料表；再分別新增：同一個 `User` 的第二筆 `UserPassword`；`token_hash` 與既有相同的 `AuthSession`；`user_id` 指向不存在 UUID 的兩種資料；`password_hash`、`token_hash`、`expires_at`、`created_by` 為空值的資料；`code_hash`、`expires_at`、`created_by`、`failed_attempts` 為空值的 `SetupCode` | 三張表都有 UUID 主鍵、[資料](#資料)列出的欄位（`must_change_password` 由 AUT-AC33 驗收，不在本條範圍）與建立及修改紀錄欄位，`user_id` 外鍵指向 `User`；`SetupCode` 的 `voided_at`、`failure_window_started_at`、`locked_until` 可空值，`code_hash`、`expires_at`、`failed_attempts` 不可空值，`failed_attempts` 為整數、未指定時預設 0（新增一筆沒有提供它的 `SetupCode`，讀回為 0）；每一次錯誤寫入都被資料庫拒絕，筆數不變；`User` 資料表沒有任何密碼或 token 欄位 | AUT-R01、AUT-R03、AUT-R11、AUT-R42、AUT-R45 |

AUT-R31 屬設計約束，由 AUT-AC16～AUT-AC21 的後端測試保證：前端怎麼隱藏功能，都不影響後端的判斷。

AUT-R20～AUT-R22 中「哪些端點必須使用哪一層」的部分（管理人員、公司、角色定義的端點；修改聯絡欄位的端點；指派角色的端點），本規格只驗收檢查元件本身（AUT-AC18～AUT-AC21）；端點實際使用哪一層，由提供那些端點的功能規格驗收：人員與公司的簡易管理端點屬 0.2.x（[#263](https://github.com/speko-tw/inspect-flow/issues/263)，負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）），進階功能與角色、專案成員的管理端點屬 `admin-dashboard`。

### #705 補充驗收

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC78 | Admin、專案查閱人員、專案查核人員、專案工程師、專案經理與未指派成員 | 登入並呼叫 `/api/v1/auth/me`；比較有效角色變更前後 | 每個專案只回一個角色；專案查核人員以上包含執行查核資格；工程師及經理均不被排除；無 ProjectMember 者沒有該專案角色；密碼變更路徑仍依 AUT-R33 | AUT-R08、AUT-R19、AUT-R29、AUT-R52、AUT-R53 |
| AUT-AC79 | Admin、跨專案管理者、人員管理者、範本管理者與無管理權帳號；有／無 ProjectMember 的帳號 | 呼叫 `/api/v1/auth/me` 及 `/api/v1/me/projects` | 管理權摘要彼此獨立且不構成專案內容權；`me/projects` 僅列本人 ProjectMember 專案，Admin 無成員身分時亦為空；跨專案管理者須另由管理台摘要入口取得允許內容 | AUT-R08、AUT-R19、AUT-R54 |

### #933 請求來源檢查

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| AUT-AC83 | POST／PUT／PATCH／DELETE 端點 | 依序送 same-origin、none、same-site、cross-site、未知或空的 Sec-Fetch-Site，並搭配相反的 Origin | 僅前兩者放行，不降級看 Origin；其餘 403 且業務層不執行 | AUT-R56 |
| AUT-AC84 | 缺 Sec-Fetch-Site 的請求 | 送同源／不同子網域／不同 scheme 或 port／null／畸形 Origin；僅送同源或異源 Referer；三標頭皆無；重複來源標頭 | 同源及三者皆無放行，其餘 403；Origin 存在時不退回 Referer；信封僅含錯誤碼，不洩漏設定 | AUT-R56 |
| AUT-AC85 | BASE_PATH=/inspectflow、可信代理覆寫 X-Forwarded-Proto=https 並保留 Host；另有不可信代理與額外允許清單 | 送來源匹配及不匹配的請求，並測額外允許來源與無效設定 | scheme＋Host 推得正確；不信任未授權代理標頭；清單生效但不覆蓋 Sec-Fetch-Site；錯誤設定拒絕啟動 | AUT-R56 |
| AUT-AC86 | 真實應用及 Vite dev／正式 build 子路徑環境 | GET／HEAD／OPTIONS／健康檢查帶跨站標頭；瀏覽器登入→修改資料→登出；執行不帶來源標頭的 demo seed | 安全方法與健康檢查維持原結果；正常瀏覽器流程與腳本成功；API 403 仍有 no-store | AUT-R56、AUT-R12 |

### 郵件流程驗收（#1208）

| 編號 | Given | When | Then | 對應需求 |
| --- | --- | --- | --- | --- |
| AUT-AC87 | 至少 256 bit 的各用途 token、可控時間及同帳號併發提交 | 開 GET，再以正確／錯用途／過期／用過／已撤銷 token POST，並同時提交兩次有效 token | GET 不消耗；僅正確用途且未到期的一次 POST 成功，資料與消耗同交易，回滾不消耗；到期邊界拒絕，其他不變；重寄舊連結立即失效 | AUT-R57 |
| AUT-AC88 | 存在、不存在、停用、已刪除、external、未驗證與內建 admin；同帳號／可信來源 IP／新信箱每日跨用途限額前後 | 公開請求忘記密碼 | 狀態及本體完全相同；僅符合資格者寄到已驗證信箱；限流不寄；登入鎖定計數不變；偽造轉送 IP 不改變限流主體，依 PDP-R02 取 IP；log 不含輸入原文、token 或限流計數 | AUT-R58 |
| AUT-AC89 | 啟用且已驗證帳號；多裝置登入、鎖定與重設連結 | 30 分鐘前／剛好到期提交；成功一次後再重用 | 到期拒絕；成功只一次，清鎖定與強制變更、所有舊登入失效、不建立新登入，恰一筆本人 user.password_set 並排程安全通知 | AUT-R57、AUT-R58 |
| AUT-AC90 | 非臨時密碼且 email 已驗證的一般帳號多裝置登入；dry-run／on、SMTP 失敗、off 及未驗證 email | 驗現密碼、重寄、開連結後設新密碼；測錯現密碼、到期與錯登入上下文 | dry-run／on 未確認前密碼與 Session 不變，確認後才生效、其他裝置失效；dry-run 只記模擬且不假稱已寄出；SMTP 失敗不讓一般變更繞過確認；off 走直接模式；一般未驗證先驗證，臨時密碼另依 AC97 不受阻 | AUT-R34～R35、AUT-R59、AUT-R61 |
| AUT-AC91 | 本人、人員管理權、Admin；新 email 未確認且有重複競爭 | 發起變更、確認、重寄、Admin 明確強制更正 | 新信箱收驗證、舊信箱收通知；未確認前舊登入識別與重設目的地不變；新信箱持有人無本人登入與現密碼時不得確認；生效時重驗唯一、更新驗證標記且只寫一筆 email_changed；Admin 強改通知兩邊、清驗證與相關登入／token，不得被視為驗證完成 | AUT-R60；DOM-R02、DOM-R96 |
| AUT-AC92 | migration 前既有帳號、新建待邀請及內建 admin | 升級並登入；一鍵驗證、重寄及確認；驗證途中 email 被更正 | 既有 email_verified_at 全為空，不誤標；一般帳號提示，admin 不提示；只有確認當下信箱才設標記；未驗證不能寄重設或逾期；email 改動後舊連結拒絕 | AUT-R57、AUT-R61 |
| AUT-AC93 | dry-run／on；有權建帳者建立一般帳號，另備寄送失敗及 off | 建帳、查清單、本人接受；重寄、撤銷、停用、刪除、改信箱、轉 external、由 Admin／人員管理權將待接受邀請改用後備（排隊、已寄出、不明、失敗、dry-run），以及並發接受 | 管理者看不到密碼／連結，清單有狀態、時間與安全失敗類別；未接受不能登入但可先加入專案、成員即生效；接受一次後驗證 email、設本人密碼即看到既有成員權限，不因接受再擴權；失效情境全拒絕；任何寄送狀態都可在確認後切後備，撤銷邀請、舊連結失效、排隊中的信不寄出，並將帳號轉 ready；後備只顯示一次臨時密碼，首次設定與 admin 救援仍可用 | AUT-R46、AUT-R57、AUT-R62；DOM-R97 |
| AUT-AC94 | 各郵件用途 fragment token 頁、瀏覽器歷程、反向代理及 access／應用／寄送／稽核日誌；偽造 Host／X-Forwarded-Host | 開 URL、讀片段並 replaceState 清除、GET 預取、POST 完成、錯誤／重試，檢查送往代理的請求與所有日誌 | URL 基底只用 PDP-R39 且含子路徑；token 只在 fragment，path／query 與代理收到的 URL 無 token；讀後歷程移除片段、僅記憶體保留，access log 不記敏感本體，任何日誌／儲存／Referer 無密碼、token、雜湊或全文；GET 不消耗；token 不變一般登入／admin，缺驗證上下文的稽核仍拒絕 | AUT-R09、AUT-R41、AUT-R57；ALG-R39；PDP-R39～R40 |
| AUT-AC95 | 申請加入關閉（預設）／開啟；各端點；開啟時郵件 off | 呼叫申請、確認、核准、設定各端點；嘗試開啟 | 關閉時 404、未核准不產生帳號與成員候選；開啟時郵件 off 被拒；詳細情境見 AUT-AC99～AC115 | AUT-R63 |
| AUT-AC96 | 登入頁、公開確認頁、個人設定、手冊、Q&A 與 DEMO 情境 | 檢查 off／dry-run／on、公開旗標失敗、過期連結、強制改密碼及手機操作 | 入口與 SUP-R16 一致，GET 無副作用；失敗有重寄／求助出路；驗證不代替改密碼；臨時密碼直接改成功才清 gate 並回可存取頁，之後提示驗證；後續實作同步手冊、Q&A、DEMO | AUT-R64 |

### 後備與密碼驗證補充驗收（#1208 R1）

| 編號 | Given | When | Then | 對應需求 |
| --- | --- | --- | --- | --- |
| AUT-AC97 | SMTP 失敗且 email 未驗證；Admin 重設、邀請失敗改後備、首次精靈第一位人員；off／dry-run／on 各模式 | 用臨時密碼登入、以現密碼＋新密碼完成變更，再進既有授權頁 | 三種來源／模式皆不先寄確認或驗證 email；改密碼成功清 gate、其他裝置失效，可進系統，再提示驗證；Admin 強制更正 email 後可重寄驗證；不以發信失敗回復 gate | AUT-R34、AUT-R59～R61 |
| AUT-AC98 | 同一帳號分別在登入、直接改密碼、R59、R60 發起及確認輸錯現密碼；操作郵件入口與收件信箱跨用途每日限額；安全操作完成通知 | 交替累積至 AUT-R28 門檻、鎖定中輸入正確密碼、成功後重測；逐一對 R58～R63 操作郵件寄送／重寄超限，並在每日額滿前後觸發安全操作完成通知 | 所有現密碼入口共用鎖定，鎖定不延長、回應與各入口一般密碼錯誤相同，成功清零；驗證、重設、邀請等操作郵件受帳號、可信來源 IP 與收件信箱每日總量限制，跨用途達每日上限不排程，dry-run 亦限流；密碼已變更、信箱變更及 Admin 強制更正通知不受每日收件總上限限制，亦不占用名額；不記計數到 log | AUT-R28、AUT-R57～R63 |

### 申請加入驗收（#1214）

| 編號 | Given | When | Then | 對應需求 |
| --- | --- | --- | --- | --- |
| AUT-AC99 | 功能關閉（預設）；功能開啟但郵件 off；開啟且 dry-run；開啟且 on；關閉時已有待核准申請 | 呼叫所有公開申請、連結查詢、確認、核准端點；Admin 在郵件 off 或個資告知未設定時嘗試開啟；已開啟後改為 off 或關閉總開關 | 關閉時公開路由全部 404、專案經理看不到產生連結入口；off 或未設告知時開啟被拒 409（`join.mail_disabled`、`join.privacy_notice_missing`）；開啟後改 off 或關閉時既有待核准申請清單保留，仍可核准、駁回（畫面提示郵件未啟用時請自行通知申請人），不能新增，未處理者依 AUT-R73 到期；dry-run 公開回應為固定模擬訊息、不簽確認 token、不連 SMTP | AUT-R63、R76 |
| AUT-AC100 | 專案 P 的經理 M、查核人員 F、其他專案經理 X、Admin | M 產生連結（預設、各選項、經理角色選項）；F、X 嘗試產生／查看／停用；M 重產；查詢舊連結；到期邊界（到期前一秒與到期時）；達上限；專案結案、封存、恢復 | M 成功且預設 7 天、30 份、查核角色，選項限制成立（只能選查閱或查核）；F、X 403；連結與 QR 只在產生當下回應；DB 只有雜湊；同專案只有一條未停用；重產後舊連結立即 404；到期、額滿、結案、封存後一律同一句失效訊息（不區分原因）；結案／封存自動停用並寫事件、恢復後不復活；已送出的申請不受停用影響 | AUT-R65、R66 |
| AUT-AC101 | 有效連結；信箱 A 沒有帳號；信箱 B 已有可用帳號；信箱 C 已待核准；可控時間 | 申請人送出表單；點確認信並在同頁設密碼；以 A＋該密碼登入；對 B 重複流程；**他人**對同連結用 C 的信箱再送一次（不確認）；C 本人再送一次並確認 | 送出後 202 固定訊息；確認前不在核准清單；確認完成頁有「核准後會寄信通知，在那之前登入會顯示帳號或密碼錯誤」；確認後申請待核准，`User` 筆數不變、人員清單與成員候選查不到 A；A 登入回一致 401（不提示待核准）；密碼只存雜湊於申請上，`UserPassword` 無新列；B 的確認信內容為「已有帳號」、確認頁不要求設密碼、公開回應與 A 完全相同；他人重送後 C 原待核准申請**不變**（仍待核准、密碼雜湊仍在、仍在清單），重送者的暫存申請為待確認；C 本人確認新申請的那一刻，舊的待核准才變 `superseded` 並清雜湊 | AUT-R67、R69、R74 |
| AUT-AC102 | 同一來源 IP、同一信箱、同一連結的送出；每連結待確認上限 100；全系統待核准總量 500；存在與不存在、已有帳號的信箱；可控時間 | 反覆送出至各門檻前後（IP 100 次／小時、同信箱每日 10 封）；比較各情況的回應與時間；檢查日誌 | 同一 IP 第 100 次內不被擋、第 101 次回 429 `join.link_busy`；每連結待確認第 101 份回 429；同信箱超限、已有帳號、不存在的回應狀態與本體完全相同（202 固定訊息）；超限不建立申請、不寄信；待確認暫存不吃連結的正式額度；日誌不含計數、輸入原文或 token；回應時間差異在測試容許內 | AUT-R74、R75 |
| AUT-AC103 | 專案 P 的經理 M；專案 Q 的經理 N；具人員管理權但不是 P 經理的 H；Admin A；申請 R1（P 的連結）、R2（Q 的連結）、R4（申請信箱等於 M 本人信箱） | M 核准 R1（角色工程師、經理、帶新公司）；M 核准 R2；H 核准 R1；M 核准 R4；A 核准 R1（角色工程師、經理）；兩人併發核准 R1 | M 對 R1 的工程師成功、建帳欄位符合 AUT-R70（local、username 產生、email 已驗證、ready、無管理權）；給經理角色拒 `join.role_not_allowed`（M 與 A 皆然）、新增公司拒 `join.company_not_allowed`；R2 對 M 不可見且核准 403；H 看不到也不能核准 R1（403）；R4 拒 `join.self_approval`；A 可核准 R1 的工程師；併發只成功一次、只建一個帳號與一筆成員；交易失敗全部回滾；成功後各事件恰一筆（ALG-R41）；核准通知寄出（on）或略過並提示（off） | AUT-R70 |
| AUT-AC104 | 20 筆待核准，其中含疑似重複、專案已結案、帳號已停用各一筆 | 全選並統一改角色後核准；對有提醒的列逐筆處理；批次駁回；超過 100 筆；部分筆交易失敗 | 全選不含有提醒的列；統一改角色不得超過上限；每筆獨立、回應逐筆結果，失敗不回滾已成功筆；駁回清除密碼雜湊、申請人收到不含原因的通知；已核准者不能駁回；超過 100 筆 422 | AUT-R71 |
| AUT-AC105 | 信箱已有可用帳號的申請；信箱屬已停用帳號的申請；姓名相同但信箱不同的申請；公司文字對不上與近似既有公司；信箱屬 `pending_invitation` 帳號的申請；已是專案成員者的第二份申請（連結重產後） | 核准清單檢視、確認與核准 | 已有帳號：只加入專案、不建第二個帳號、提醒標籤「已有帳號」且僅顯示姓名／公司／角色；已停用：不能核准；疑似重複：勾選停用，須「不是同一人，可以核准」才可核准；公司文字近似時核准畫面顯示最多 3 個建議且只有核准者看得到、不自動套用，對不上時只能選既有或不指定；邀請中帳號：申請人確認信箱並設密碼後帳號啟用（舊邀請連結失效，不因此新增專案或權限，先前已加入的專案照常），核准只加入專案、不因 DOM-R02 失敗；已是成員者：不改角色（第一份核准成工程師後，第二份以預設角色核准仍為工程師）、回「已在專案中」並結案；介面與 API 皆無「合併成同一人」 | AUT-R69、R70、R72 |
| AUT-AC106 | 14 天過期邊界；確認信 24 小時邊界；終態滿 30 天；還原備份情境 | 執行背景工作；到期前一秒與到期；重跑 | 過期後不能核准、密碼雜湊清除；確認逾時失效；30 天後個資欄位清除、決定與時間保留；工作冪等；還原備份後不重寄信 | AUT-R73 |
| AUT-AC107 | 連結所屬專案在申請確認後被結案；另一份被封存；之後恢復 | 專案經理與 Admin 核准；檢視連結 | 核准至該專案被拒 `join.project_unavailable`，列有提醒；可改駁回；連結已自動停用，恢復後須重產 | AUT-R66、R70 |
| AUT-AC110 | 公司帳號登入啟用且設定公司信箱網域；網域外信箱；公司帳號登入未設定；中斷 | 申請表單輸入公司網域信箱並已填其他欄位（未勾「我沒有公司帳號」）；按「用公司帳號登入並繼續」；網域外信箱；未設定或中斷時申請 | 公司網域信箱回 409 `join.use_company_login`、不建申請、不寄信，前端不需事先取得網域清單；已填欄位保留並隨一次性登入意圖帶到登入後；意圖 10 分鐘、單次、不存在瀏覽器儲存；網域外信箱走一般流程；未設定或中斷時公司網域信箱照一般外部流程；回應不透露信箱是否在公司目錄 | AUT-R79 |
| AUT-AC111 | 公司同仁經專案連結進入並完成公司帳號登入（EIS）；同仁已是該專案成員；從登入頁登入的同仁 | 登入完成；專案經理檢視並核准 | 登入後建立 `source=company_login` 申請，帳號預設無專案與管理權；申請帶「公司同仁」標籤、計入連結上限；核准只加入專案、不建帳；未核准前看不到專案；已是成員者不產生申請；登入頁來的同仁不產生申請、進歡迎頁 | AUT-R80 |
| AUT-AC112 | 申請頁、確認頁、各入口、手冊、Q&A、DEMO | 以 360 與 375 寬度、淺深色、鍵盤與觸控走完申請到核准全流程；檢查入口可點到 | 不橫向捲動、可點項目至少 44px、欄位錯誤與結果在操作旁；公開頁不被未登入導頁攔走；fragment 讀後移除；所有入口可由畫面點到；手冊、Q&A、DEMO 隨版更新；文案無 Snapshot、Task、stale | AUT-R82、R83 |
| AUT-AC113 | 部署設定個資告知文字已設定／未設定；申請頁與確認頁 | Admin 嘗試開啟；開啟後檢視申請頁、確認頁；駁回與過期後 30 天 | 未設定告知文字時無法開啟；已設定時兩頁在送出前顯示完整告知項目；駁回、過期、核准滿 30 天後申請個資清除，只留編號、來源、決定與時間 | AUT-R67、R73、R76 |
| AUT-AC114 | 公司帳號登入啟用且有兩個公司網域；某同仁沒有公司帳號；專案經理與 Admin | 申請人填第二個公司網域的信箱：先不勾、再勾「我沒有公司帳號」並完成確認；專案經理與 Admin 檢視核准清單 | 兩個網域都被辨識；不勾時 409 `join.use_company_login`；勾選後請求帶 `no_company_account=true`，改走一般申請（確認信、設密碼）並標「公司信箱、無公司帳號」提醒；專案經理與 Admin 都可依 AUT-R70 核准，沒有更嚴的核准者；回應不透露信箱是否在公司目錄 | AUT-R79 |
| AUT-AC115 | 連結上限 30；已有 29 份已確認申請；另有外人灌入 100 筆未確認信箱的申請；同一人重複送出並確認同一信箱 | 真正現場人員第 30 位送出並確認；同一出口 IP 多人於短時間內連續送出；同一人重複送出並確認 10 次 | 未確認的暫存申請不佔額度，第 30 位可完成確認；同一人重複確認後只佔一份額度（被取代者不計）；同一 IP 100 次內不被擋，超過 IP 或每連結待確認上限時回 429 `join.link_busy` 並在專案經理連結區顯示「未確認的申請過多，建議重產連結」；全系統待核准已達 500 份時，新申請仍可送出，但確認時回 429 `join.system_busy`、頁面顯示固定說明、申請維持待確認，核准清單頂端顯示全站已滿警示 | AUT-R65、R66、R75 |
| AUT-AC116 | 申請內容含網址的姓名與公司文字；on 與 dry-run | 送出、確認、核准與駁回 | 確認信、已核准與未通過通知只含專案名稱與固定文字，不含申請人姓名、公司或任何自填內容（信件原文與模擬紀錄皆然）；自填文字不出現在任何寄出內容中 | AUT-R69 |

### 延後與移出清單（#1214）

PR 審查（第 1 輪）後，下列內容不在第一段；**移出不是刪掉不管**，要做時回到規格重新評估。原編號不再重用。

| 項目 | 原編號 | 處理 | 理由與重啟條件 |
|---|---|---|---|
| 公司欄位即時比對與「我是個人」選項 | AUT-R68、`suggested_company_id`、公開查詢端點 | **砍**，改在核准畫面由伺服器算建議（AUT-R72） | 公開查詢會被外人逐字試出系統內全部公司名稱；核准者本來就要從公司清單選 |
| 登入頁「申請加入」入口與網域白名單 | AUT-R77、AUT-AC108、`login_entry_enabled`、`allowed_email_domains`、ADM-R89 對應部分 | **移出** | 負責人要的是使用者自己處理，專案連結已滿足；登入頁入口的申請沒有專案，需另設核准者與界線。重啟：業主要求不靠連結申請時 |
| 貼上名單批次邀請 | AUT-R78、AUT-AC109、ADM-R93、ADM-AC96、`mail.company_login_notice`、兩個 `batch-invitations` 端點 | **移出** | 這是管理者代打字，與「使用者自己處理」相反。重啟：業主需要大批預建帳號時 |
| 「人員與公司」全站申請清單與待核准數量提示 | ADM-R90、ADM-R92 對應部分、`account_only`、人員管理權核准 | **延後** | 第一段的申請都有專案，專案成員頁一份清單就夠；人員管理權不含核准專案申請（KD-78）。重啟：登入頁入口或沒有專案的申請出現時 |
| 個人信箱標籤 | AUT-R72 原第 4 點 | **砍** | 協力廠商多半用個人信箱，標了沒有鑑別力，還要維護網域清單 |
| 公司網域信箱「只有人員管理者可核准」 | AUT-R79 原句 | **砍** | 陌生個人信箱專案經理可核准，已確認收得到信的公司信箱反而不行，不合理；改標提醒、照一般規則核准 |

### 威脅分析（#1214）

| 威脅 | 可能後果 | 對策（依據） |
|---|---|---|
| 連結外流（貼到公開群組、被轉傳） | 陌生人大量送申請，騷擾專案經理 | 外人只能送申請、進不了系統；期限、上限、一專案一條、隨時停用／重產；頁面只顯示專案名稱；核准一律要經理（AUT-R65、R66、R70、R75） |
| 冒名（用別人信箱申請） | 專案經理誤把陌生人當成本人核准，或對方信箱收到垃圾信 | 先確認信箱才進清單（收得到信）；確認信限流並併入每日收件總量；不提供「合併成同一人」；核准清單帶出疑似重複提醒（AUT-R69、R72、R75） |
| 重複申請與重送他人信箱 | 清單被灌水、人數上限被耗盡、別人的待核准申請被擠掉 | 只取代待確認的舊申請，已待核准的要等新的確認完成才取代；被取代的不計額度；待確認暫存另有每連結上限，不吃正式額度；來源 IP／信箱／連結各有限流；全系統待核准總量上限（AUT-R66、R69、R75） |
| 撞既有帳號（信箱或姓名與現有人員相同） | 建出第二個帳號、或藉核准接管他人帳號 | 信箱已有帳號只加入專案、不建帳、也不改既有帳號的任何資料；停用帳號不可核准；姓名相同信箱不同須逐筆確認；公開回應不洩漏帳號是否存在（AUT-R72、R74；DOM-R99） |
| 申請後專案結案或封存 | 把人加進已凍結的專案；舊連結繼續收申請 | 結案／封存即自動停用連結、不能核准至該專案；恢復後須重產連結（AUT-R66、R70） |
| 申請密碼雜湊暫存被外洩或久放 | 密碼雜湊外流 | 只存 Argon2id 雜湊、終態立即清除、過期與駁回即清、不複製到其他表；核准前不能用來登入（AUT-R69、R73） |
| 以申請探測帳號或公司目錄是否存在 | 帳號與員工名單被列舉 | 同信箱限流與已有帳號的回應一律相同、時間不應有差；公司網域導引只揭露公開的網域，不揭露某信箱是否在公司目錄；不提供公開的公司名稱查詢（AUT-R68 已砍）（AUT-R72、R74、R79） |
| 借業主寄件網域寄出釣魚內容 | 外人把姓名填成網址或話術，由業主的正式寄件網域寄給陌生人 | 確認、核准與駁回信件只帶專案名稱與固定文字，不帶任何自填內容（AUT-R69） |
| 外部人員看得到的範圍（競爭廠商同專案互看、範本庫可讀） | 加入的外部人員可看到整個專案內容與公司範本庫 | **已知限制，本次不處理**：負責人 2026-12-24 決定先規劃、隔離規格後面做（[#1089](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005240711)，隔離與範本庫可見範圍留 #550）；本規格只在產生連結畫面提示競爭廠商請分開專案，並由核准者核准（AUT-R65、R70） |
| 專案經理建帳權被濫用、人員管理權繞道進專案 | 經理替不相干的人建帳、給過高角色；有人員管理權者用另一信箱掃 QR 自己核准進不屬於他的專案 | 核准者只有該專案經理與 Admin（人員管理權不含）、最高工程師、不得新增公司、不得核准自己、全部寫稽核（AUT-R70、AUT-R84、ALG-R41） |

## 待釐清

撰寫中發現、intents 沒有依據、需要負責人選定的細節。每題附選項與建議；裁定後屬規格澄清，在實作該任務的 PR 內更新本規格。

<a id="aut-q1"></a>
- **AUT-Q1：登入狀態的絕對期限與閒置期限預設值**（已裁定，[#143](https://github.com/speko-tw/inspect-flow/issues/143)；AUT-R15、AUT-AC13、AUT-AC15）。OWASP 建議一般辦公用途絕對期限 4～8 小時、低風險系統閒置期限 15～30 分鐘。選項：（A）閒置 30 分鐘、絕對 8 小時，符合 OWASP；（B）閒置 2 小時、絕對 12 小時，專案查核人員拍照、走動時不容易被登出，但超出 OWASP 範圍；（C）不設閒置期限，絕對 7 天，最方便，風險最高。**建議 A**，現場使用若反映太常被登出，再以環境變數調長。影響計畫 T3。
  - **裁定**（負責人，[#143](https://github.com/speko-tw/inspect-flow/issues/143)，2026-09-26）：閒置期限 60 分鐘、絕對期限 8 小時。裁定留言標為選項 B，但數值與上列三個選項都不同，以這裡的數值為準。依據：OWASP Session Management Cheat Sheet 對整天使用的辦公系統，絕對期限建議 4～8 小時，低風險系統閒置期限建議 15～30 分鐘；NIST SP 800-63B（第 4 版）§2.2.3 要求 AAL2 設定絕對的重新認證期限，並建議絕對期限不超過 24 小時、閒置期限不超過 1 小時（兩個數值上限都是建議，不是強制）。現場工程師在查核點之間移動時常有一段時間沒有操作，閒置期限放寬到 60 分鐘，避免在現場被登出。60 分鐘仍在 NIST AAL2 的範圍內，但高於 OWASP 對低風險系統建議的 30 分鐘，這是依使用情境接受的取捨。
  - **落地**：寫進 AUT-R15、AUT-AC13、AUT-AC15；實作由計畫 T3 負責。
<a id="aut-q2"></a>
- **AUT-Q2：Admin 是否也通過新增、刪除與特殊動作（例如簽核、匯出列印）的權限檢查**（已裁定，[#144](https://github.com/speko-tw/inspect-flow/issues/144#issuecomment-5852180954)；AUT-R19、AUT-AC44）。以下是裁定前的討論紀錄。[KD-24](../../intents/03-decisions-and-stack.md#kd-24) 寫「查看、修改所有專案」，[KD-25](../../intents/03-decisions-and-stack.md#kd-25) 把讀取、新增、修改、刪除與特殊動作分列，因此本規格只把讀取、修改視為已裁定。選項：（A）Admin 通過所有專案權限代碼，含新增、刪除與特殊動作；（B）Admin 通過讀取、新增、修改、刪除，特殊動作仍要專案角色；（C）Admin 只通過讀取、修改，其餘都要專案角色。裁定前建議 A：Admin 本來就能把自己加進專案並指派任何角色，B、C 只多一道手續，擋不住 Admin；若簽核要求「本人親自具備角色」，應在該功能規格另訂。當時寫影響計畫 T4。
  - **裁定**（負責人，[#144](https://github.com/speko-tw/inspect-flow/issues/144#issuecomment-5852180954)，2026-09-27）：選 A。Admin 通過所有專案權限代碼，含新增、刪除與特殊動作，不必是專案成員。理由：B、C 只多一道手續、擋不住 Admin，規則最簡單。簽核若要求「本人親自具備角色」，由該功能規格（例如 `report-delivery`）另訂；Admin 的角色與 `is_admin` 變更依 `audit-log` 規格寫稽核紀錄。
  - **落地**：AUT-R19 改寫為 Admin 一律放行、刪除「待裁定」的例外；AUT-R22 改引用 AUT-R19；新增 AUT-AC44。實作由計畫 T4（[#152](https://github.com/speko-tw/inspect-flow/issues/152)）負責。
<a id="aut-q3"></a>
- **AUT-Q3：密碼長度與字元規則**（已裁定，[#145](https://github.com/speko-tw/inspect-flow/issues/145)；AUT-R04、AUT-AC04）。以下是裁定前的討論紀錄。OWASP：沒有多因素認證時，短於 15 字元視為弱密碼；上限至少 64 字元；不建議強制字元組成規則。當時的選項：（A）下限 15、上限 128、不限字元組成，符合 OWASP；（B）下限 12、上限 128，較好記，但低於 OWASP 無 MFA 時的建議；（C）下限 8，另要求大小寫、數字、符號。裁定前建議 A，當時寫影響計畫 T1；裁定後長度規則併入 T6，實際影響計畫 T6。
  - **裁定**（負責人，[#145](https://github.com/speko-tw/inspect-flow/issues/145)，2026-09-26）：不採上述三個選項。最短 8 字元、最長 128 字元（只用來防止超長輸入拖慢雜湊運算）；不要求字元組成；不強制定期更換，只有在有證據顯示密碼外洩時才要求更換；常見密碼黑名單這次不做，等之後改用外部身分來源（LDAP／AD）登入時再一併評估。
  - **取捨**（照實記錄）：NIST SP 800-63B（第 4 版）§3.1.1.2 對只用密碼登入規定（SHALL）最短 15 字元，並規定（SHALL）檢查常見或已外洩的密碼；搭配多因素驗證時，最短是 8 字元。本裁定的最短 8 字元低於 NIST 對單一因素的規定，也沒有做黑名單，**不符合** NIST 對只用密碼登入的規定。負責人的考量：系統在公司內網使用；現場用手機輸入長密碼負擔大；之後會改用公司的 LDAP／AD 帳號，或加入驗證碼等多因素驗證，屆時本系統的密碼不再是主要的登入方式，因此接受這個取捨，規則以簡單為原則。加入多因素驗證後，最短 8 字元這一項就符合 NIST 的規定；黑名單仍要另外評估。
  - **落地**：寫進 AUT-R04、AUT-AC04，黑名單寫成「不包含」的排除項；長度規則由計畫 T6（[#154](https://github.com/speko-tw/inspect-flow/issues/154)）實作，T1 不受影響。
<a id="aut-q4"></a>
- **AUT-Q4：之後建立的帳號怎麼取得第一次密碼，以及內建 admin 能否登入**（已裁定 C，[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）：郵件已啟用（PDP-R39 dry-run／on）時，一般帳號預設以 email 邀請本人設定密碼（AUT-R46、R62）；off、首次精靈，或待接受邀請期間由管理者確認改用時，採臨時密碼後備。所有臨時密碼登入皆以現密碼＋新密碼直接完成（AUT-R34），不先驗 email 或要求寄信確認，成功後才引導驗證。一般非臨時密碼變更依 AUT-R59 寄信認證。內建 admin 可登入作伺服器救援，首次設定與忘記密碼分別依 AUT-R42～R44、R47，不走一般郵件重設。C 與後備細節依 #1208 的協調者決定／本輪規格設計，非逐項負責人裁定；寄信重設與一般變更密碼寄信認證為負責人 2026-12-21 要求。

<a id="aut-q5"></a>

- **AUT-Q5：登入失敗鎖定**（已裁定，[#147](https://github.com/speko-tw/inspect-flow/issues/147)；AUT-R28、AUT-AC27、AUT-AC45～AUT-AC48、AUT-AC53）。以下是裁定前的討論紀錄。OWASP 建議依帳號計算、鎖定時間可遞增，並提醒鎖定可能被用來阻擋他人登入。選項：（A）15 分鐘內失敗 10 次，鎖定 15 分鐘；（B）失敗 5 次後開始遞增延遲（1、2、4…分鐘，上限 1 小時）；（C）MVP 不做，只在內網使用。**建議 A**：規則簡單、好測試，10 次的門檻讓一般打錯密碼不會被鎖。鎖定是否要寫稽核紀錄，併入 AUT-Q6。當時寫：影響計畫 T8，裁定前 T8 不開工。
  - **裁定**（負責人，[#147](https://github.com/speko-tw/inspect-flow/issues/147)，2026-09-27）：選 A。依帳號計算，15 分鐘內失敗 10 次鎖定 15 分鐘，時間到自動解鎖；鎖定期間的回應與一般失敗相同；登入與變更密碼 API（驗證目前密碼）共用同一個失敗計數。理由：規則簡單好測；10 次門檻讓一般打錯不會被鎖；自動解鎖降低帳號被故意鎖住的影響（內網風險低）；最短 8 字元的密碼（AUT-Q3）需要限制猜測次數。鎖定是否寫稽核紀錄併入 AUT-Q6。
  - **落地**：寫進 AUT-R28、AUT-AC27、AUT-AC45～AUT-AC48；計算方式、成功清零、鎖定期間不延長等細節是本規格依 OWASP 的推導。實作由計畫 T8（[#156](https://github.com/speko-tw/inspect-flow/issues/156)）負責，變更密碼 API 的計數與 T11（[#192](https://github.com/speko-tw/inspect-flow/issues/192)）銜接，見計畫 T8。負責人後續補充裁定（[#192](https://github.com/speko-tw/inspect-flow/issues/192#issuecomment-5853201917)，2026-09-27）：經設定密碼的 Service 入口重設密碼時（指令、日後 Admin 設定臨時密碼；[#259](https://github.com/speko-tw/inspect-flow/issues/259) 之後指令只剩 `admin` 重設指令）一併清除失敗計數並解除鎖定，寫進 AUT-R28 細節（6）與新增的 AUT-AC53；測試由持有鎖定模組的 T8 實作，T11 只在 Service 入口留呼叫點，見計畫 T8、T11。
<a id="aut-q6"></a>
- **AUT-Q6：登入、登出、設定密碼、登入失敗是否寫稽核紀錄**（已裁定，[#148](https://github.com/speko-tw/inspect-flow/issues/148)；AUT-R39～AUT-R41、AUT-AC49～AUT-AC52）。以下是裁定前的討論紀錄。[KD-29](../../intents/03-decisions-and-stack.md#kd-29) 只要求權限與角色的變更寫稽核紀錄；登入事件沒有 intents 依據。稽核紀錄的資料模型由 `audit-log` 定義（[#203](https://github.com/speko-tw/inspect-flow/issues/203)）。選項：（A）不寫，只保留 `AuthSession` 與 `UserPassword` 的建立及修改紀錄；（B）設定密碼寫、登入事件不寫；（C）全部寫。當時建議 A，等 `audit-log` 定案後再評估 B。
  - **裁定**（負責人，[#148](https://github.com/speko-tw/inspect-flow/issues/148)，2026-09-27）：選 D（不在上列選項）。設定或變更密碼（含 Admin 設臨時密碼、本人變更、設定密碼指令）與帳號被鎖寫稽核紀錄；登入成功、登入失敗、登出寫應用程式日誌，不進資料庫；任何紀錄都不得含密碼（含錯誤的密碼）或 token。（[#259](https://github.com/speko-tw/inspect-flow/issues/259) 之後補充：「設定密碼指令」改為 `admin` 重設指令與首次設定，兩者都是系統事件、操作者 `admin`；首次登入碼被鎖寫應用程式日誌、不寫稽核，也不得記錄任何碼。見 AUT-R39、AUT-R41、AUT-R45。）理由：OWASP 建議這些事件都要留紀錄；少見且重要的放稽核紀錄，頻繁的放日誌，避免稽核紀錄被淹沒。IP 等來源資訊屬 ALG-Q5，另行裁定。
  - **落地**：寫進 AUT-R39～AUT-R41、AUT-AC49～AUT-AC52；`audit-log` 登記 `user.password_set`、`user.locked` 兩種事件（ALG-R15～ALG-R17）。實作：指令、Service 入口與變更密碼都由 T11（[#192](https://github.com/speko-tw/inspect-flow/issues/192)，指令經 Service 入口寫入）、鎖定由 T8（[#156](https://github.com/speko-tw/inspect-flow/issues/156)）、日誌由新增的 T12 負責；寫稽核紀錄的任務都依賴 `audit-log` T2（[#216](https://github.com/speko-tw/inspect-flow/issues/216)）。

<a id="aut-q7"></a>
- **AUT-Q7：首次設定與帳號名稱登入的判讀**（已裁定，[#259](https://github.com/speko-tw/inspect-flow/issues/259)；判讀已由負責人確認（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）；AUT-R05、AUT-R42～AUT-R47、AUT-AC54～AUT-AC66）。
  - **裁定**（負責人，[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：初始化指令建立資料庫與內建 `admin`，不預建角色（負責人裁定 #261，2026-09-29；角色由 Admin 之後在系統內新增），並印出一次性首次登入碼（24 小時有效、只存雜湊；15 分鐘內輸錯 10 次鎖 15 分鐘，計數與密碼登入分開，被鎖寫應用程式日誌、不寫稽核）；初始化不問公司與個人資料、不設密碼；`admin` 沒有密碼時重跑會作廢舊碼並印新碼，設定密碼後拒絕；網頁流程是輸入首次登入碼、設定 `admin` 密碼（碼作廢）、新增第一個使用者（系統產生臨時密碼、只顯示一次、首次登入強制變更、「給予 admin 權限」勾選框預設不勾）；`admin` 忘記密碼用伺服器端 `make reset-admin-password`（互動輸入兩次、寫稽核），一般的設定密碼指令移除；輸入含 `@` 用 email 登入，否則用帳號名稱。
  - **判讀，已確認**（裁定沒有說明，本規格自行推導，已由負責人確認（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29））：
    1. **重跑初始化是否清除首次登入碼的失敗鎖定**（AUT-R43、AUT-AC60）：本規格寫「清除」（重跑會新增一列 `SetupCode`，計數與鎖定存在該列，新列從 0 開始），理由是部署人員已能在伺服器上操作，再擋沒有意義；若要保留鎖定，改 AUT-R43 與 AUT-AC60。
    2. **首次設定成功後直接登入**（AUT-R44）：本規格讓回應帶 `admin` 的登入 Cookie，第三步才不必再登入一次；若要求重新登入，只影響 AUT-R44 與 AUT-AC56、AUT-AC65。
    3. **新增一般帳號**依 AUT-R46、AUT-R62 的邀請預設及明確後備條件；首次設定第一位人員仍走臨時密碼（KD-43）。此處歷史判讀不得覆蓋 #1208 的郵件規則。
    4. **`admin` 沒有密碼時，重設指令拒絕並提示改用初始化指令**（AUT-R47、AUT-AC63）：裁定沒有說明這種情況，避免繞過首次登入碼的流程。
    5. **首次登入碼的鎖定以整個系統為單位、門檻沿用 AUT-R28 的數值與常數做法**（AUT-R45）：裁定只給 10 次與 15 分鐘，沒有說計數的單位。密碼不符 AUT-R04 不計入失敗次數，因為碼本身是對的。
    6. **請求欄位名稱 `login`、比對前去除前後空白**（AUT-R05）；**首次登入碼至少 128 位元隨機量、用 AUT-R01 的雜湊函式儲存**（AUT-R42）；**`SetupCode` 獨立成表**（[資料](#資料)）：都是實作細節的建議，可由計畫調整，不影響裁定。
  - **落地**：新增 AUT-R42～AUT-R47、AUT-AC54～AUT-AC66；AUT-R24、AUT-AC23、AUT-AC32 已被取代；改寫 AUT-R04～AUT-R06、AUT-R08、AUT-R09、AUT-R18、AUT-R20、AUT-R26、AUT-R28、AUT-R29、AUT-R36、AUT-R37、AUT-R39、AUT-R41 與 AUT-AC04～AUT-AC06、AUT-AC08、AUT-AC16、AUT-AC24、AUT-AC25、AUT-AC34、AUT-AC49、AUT-AC53。實作由計畫「本次變更後續實作」的 C（[#261](https://github.com/speko-tw/inspect-flow/issues/261)）、D（[#262](https://github.com/speko-tw/inspect-flow/issues/262)）、E（[#263](https://github.com/speko-tw/inspect-flow/issues/263)）、F（[#264](https://github.com/speko-tw/inspect-flow/issues/264)）、H（[#266](https://github.com/speko-tw/inspect-flow/issues/266)）負責。
<a id="aut-q8"></a>
- **AUT-Q8：申請加入的設計取捨**（協調者判斷，可推翻；#1214；AUT-R65～R84）。以下項目負責人尚未逐項裁定，規格先依建議值寫定，實作前可改：
  1. **確認信箱與設密碼合成一次動作**（AUT-R69）：建議採用（申請人少收一封要動作的信）；若不同意，退回「核准後再寄邀請信設密碼」，AUT-R69、R70 與資料表的 `password_hash` 隨之刪除。
  2. **核准者與界線**（AUT-R70）：負責人同意的是專案經理可核准並建帳；Admin 同列、人員管理權**不得**核准專案申請（KD-78）、角色一律最高到專案工程師、不得新增公司、不得核准自己，皆為協調者判斷，可推翻。
  3. **預設值**（期限 7 天、上限 30 份、申請 14 天過期、30 天清除個資、批次 100 筆、IP 每小時 100 次、每連結待確認 100 份、全系統待核准 500 份）：皆為協調者判斷。
  4. **已移出與延後的項目**（登入頁入口、貼上名單批次邀請、全站申請清單、網域白名單）：見[延後與移出清單](#延後與移出清單1214)；要做時各自回到規格重新評估。
  5. **`release/overrides.json` 的新表預期筆數**（AUT-R83）：`JoinSettings`、`ProjectJoinLink`、`JoinRequest` 皆為 0；該檔以版本為鍵，本版鍵名用 `0.7.8`（協調者 2026-12-24 確認）。
  6. **外部人員可見範圍與廠商隔離**：負責人 2026-12-24 決定先規劃、隔離規格後面做（[#1089](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005240711)）；本規格只寫已知限制與產生連結畫面的提示，隔離與範本庫可見範圍的需求留 #550。
  - **落地**：確認後屬規格澄清，在實作 #1214 的 PR 內更新本規格。

本規格另依賴 `domain-model` 的下列題目；尚未裁定的，本規格不自行定案：

- [DOM-Q2](../domain-model/spec.md#dom-q2)（email 比對是否不分大小寫）：已裁定（[#122](https://github.com/speko-tw/inspect-flow/issues/122)），不分大小寫，AUT-R05 已依此寫定；計畫 T3 不再受本題擋。
- [DOM-Q3](../domain-model/spec.md#dom-q3)（權限代碼命名規則與清單）：已裁定（[#123](https://github.com/speko-tw/inspect-flow/issues/123)），代碼登記在程式內的登記表（DOM-R35）；AUT-R22 用哪個代碼，由登記它的規格決定。
- [DOM-Q6](../domain-model/spec.md#dom-q6)（稽核紀錄由哪份規格定義）：已裁定（[#126](https://github.com/speko-tw/inspect-flow/issues/126)），另開 `audit-log`（[#203](https://github.com/speko-tw/inspect-flow/issues/203)）；[AUT-Q6](#aut-q6) 也已裁定（[#148](https://github.com/speko-tw/inspect-flow/issues/148)）。
- [DOM-Q7](../domain-model/spec.md#dom-q7)（`is_active` 預設值；`Company` 停用後其人員能不能登入）：已裁定（[#127](https://github.com/speko-tw/inspect-flow/issues/127)）。人員能不能登入只看 `User.is_active`，不需要檢查公司狀態；AUT-R06、AUT-R14 維持現狀（見 DOM-R32）。
- [DOM-Q9](../domain-model/spec.md#dom-q9)（帳號名稱與公司欄位連動的判讀）：已裁定（負責人確認（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29））；本規格只用到其中「內建 `admin` 的 email 選填」與 email 前段回填兩點，都不影響 AUT-R05 的比對規則。

## 變更紀錄

- 審查修正（#1208／PR #1215 R1，協調者規格設計，非負責人裁定）：解除臨時密碼後備對 email／SMTP 的依賴，統一模式與既有公開 profile 旗標，補 Admin 強制更正、fragment token、全寄信限流及現密碼共用鎖定；AUT-Q4 僅留 C 與後備，新增 AUT-AC97～AC98；[議題依據](https://github.com/speko-tw/inspect-flow/issues/1208)。僅修文件，不宣告產品實作驗收。

- 意圖變更＋範圍變更（負責人指示，2026-12-21，[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）：新增郵件 token、邀請預設與後備、email 驗證／變更、寄信重設及變更密碼、後續申請選配；同步 AUT-R09、R33～R38、R41、R46、me 回應與介面，並補 AUT-R57～R64、AUT-AC87～AC98。本 PR 僅修改文件，後續實作依相關 issue；合併前新增條文仍為草稿。寄信重設、變更密碼寄信認證、0.7.x 排程與寄件名稱為負責人直接要求，其餘細節依 #1208 協調者決定與各條規格設計，不混作逐項負責人裁定。

- 規格澄清（#1157）：AUT-AC30 的 `localStorage` 例外補列 IP-R35 的專案項目草稿與項次輸入模式偏好；兩者不含登入資訊或憑證，草稿於登出成功時清除、換人登入進頁時清掉前一人的草稿，AUT-R30 不變 — [#1157](https://github.com/speko-tw/inspect-flow/issues/1157)
- 範圍變更（負責人裁定，#1071）：公司與人員採停用可恢復／刪除永久退場，明定清除主檔、歷史保留、引用與報告交界及驗收；來源：[公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)，由 #1077 於 v0.7.5（P2）承接程式。

- 規格澄清與路由同步（#705）：AUT-R52 擴充 AUT-R08／登入回應的 `can_inspect_tasks`；AUT-R53 統一一般與強制變更密碼入口至 `/settings`；更新 AUT-AC28、AC41，新增 AUT-AC78。
- 規格澄清（#705）：AUT-R08、AUT-R54 與 AUT-AC79 定義 `can_manage_project_planning_or_members` 的摘要契約與對應模組 `.use` 條件。
- 規格澄清（#705）：AUT-R49 與 AUT-AC73 將委派目標查詢的最小回應增列安全布林 `is_external_collaborator`，並要求授權介面隱藏外部目標不可獲授選項；後端仍以 422 拒絕不允許的授權。

凍結後的「範圍變更」以上才記；一行寫改了什麼與 issue 連結。

- 規格澄清（#433）：AUT-R08、AUT-AC05、AUT-AC08 與目前使用者 API 契約新增 `can_browse_templates`（依 `template.use`）及 `can_manage_template_library`（依 `template.manage`）；`has_template_access` 明定為管理權相容欄位，並連結 TPL-R09 的瀏覽、管理與套用規則。

- 規格澄清（#946）：AUT-R08、AUT-AC05、AUT-AC08 與目前使用者 API 契約新增布林 `is_system`（內建 `admin` 為 `true`），供前端顯示「系統管理員」，對應 field-evidence FEV-R13；不新增、刪除或重用 R／AC 編號。

- AUT-Q1 裁定：AUT-R15 寫入預設值閒置 60 分鐘、絕對 8 小時，以及邊界（絕對期限滿即失效、閒置剛好等於期限仍有效）；AUT-AC13 改用預設值，驗證絕對期限未滿（A 減 1 秒）與剛好到期（A）、閒置期限剛好到期（I）與超過（I 加 1 秒）時的結果，AUT-AC15 寫明預設值 — #143
- 依 AUT-Q3 裁定，AUT-R04 定為長度 8～128 字元、不要求字元組成、不強制定期更換，AUT-AC04 改為具體邊界值並補只含小寫字母的情境，「不包含」新增常見密碼黑名單 — [#145](https://github.com/speko-tw/inspect-flow/issues/145)
- 依 AUT-Q4 裁定，AUT-R24 可指定內建 `admin`，新增臨時密碼與首次登入強制變更（AUT-R32～AUT-R38、AUT-AC32～AUT-AC43），AUT-R08、AUT-AC08 的目前使用者回應加上 `must_change_password`，「不包含」改寫 Admin 設定臨時密碼的歸屬並排除臨時密碼的有效期限 — [#146](https://github.com/speko-tw/inspect-flow/issues/146)
- 依 AUT-Q2 裁定，AUT-R19 改為 Admin 通過所有專案權限代碼（含新增、刪除與特殊動作），AUT-R22 改引用 AUT-R19，新增 AUT-AC44 — [#144](https://github.com/speko-tw/inspect-flow/issues/144)
- 依 AUT-Q5 裁定，AUT-R28 定為依帳號 15 分鐘內失敗 10 次鎖定 15 分鐘、自動解鎖，登入與變更密碼共用計數；AUT-AC27 改為具體邊界，新增 AUT-AC45～AUT-AC48 — [#147](https://github.com/speko-tw/inspect-flow/issues/147)
- 範圍變更（負責人指示，#407）：既有使用者與公司列表加入 `q` 搜尋及 cursor 分頁，回應改為 `{items,next_cursor}`，依各自欄位與 UUID 穩定排序 — [#407 維護者留言](https://github.com/speko-tw/inspect-flow/issues/407#issuecomment-5979672050)。
- 依 AUT-Q6 裁定，新增 AUT-R39～AUT-R41（設定密碼與帳號被鎖寫稽核紀錄；登入、登出寫應用程式日誌；紀錄不得含密碼或 token）與 AUT-AC49～AUT-AC52，「範圍」的稽核紀錄段改寫 — [#148](https://github.com/speko-tw/inspect-flow/issues/148)
- 負責人裁定：AUT-R28 補上細節（6），經設定密碼的 Service 入口重設密碼（指令、Admin 設定臨時密碼）時一併清除失敗計數並解鎖；新增 AUT-AC53；落地由 T11 的 Service 入口留呼叫點，實際計數、解鎖與測試由 T8 接上 — [#192](https://github.com/speko-tw/inspect-flow/issues/192#issuecomment-5853201917) 裁定
- 範圍變更（admin 與帳號重新設計）：新增首次登入碼、首次設定公開路由、首次登入碼失敗鎖定、新增使用者的臨時密碼與勾選框、`admin` 重設指令（AUT-R42～AUT-R47、AUT-AC54～AUT-AC66、`SetupCode`、AUT-Q7）；AUT-R24、AUT-AC23、AUT-AC32 已被取代（一般使用者的設定密碼指令移除）；改寫 AUT-R04～AUT-R06、AUT-R08、AUT-R09、AUT-R18、AUT-R20、AUT-R26、AUT-R28、AUT-R29、AUT-R36、AUT-R37、AUT-R39、AUT-R41 與對應驗收；AUT-Q4 第二題標為已被取代；目的、範圍、不包含、使用情境與介面同步改寫；人員與公司的簡易管理改屬 0.2.x（#263、#265） — [#259](https://github.com/speko-tw/inspect-flow/issues/259)
- 規格澄清（審查修正）：AUT-AC31 增列 `SetupCode` 的欄位、可空性與外鍵斷言（資料表與 migration 由 #260 建立）；AUT-R29、AUT-AC65 明定首次設定後的「新增第一個使用者」步驟由首次設定流程提供、呼叫新增使用者 API（#263）；帳號名稱欄位統一稱 `username`；規格內引用 domain-model 的範圍不再含已被取代的 DOM-R01 — [#259](https://github.com/speko-tw/inspect-flow/issues/259)
- 規格澄清（審查修正，第 2 輪）：`SetupCode` 增列 `failed_attempts`、`failure_window_started_at`、`locked_until`，首次登入碼的失敗計數與鎖定存在有效那一列（AUT-R45、AUT-AC31）；AUT-R08 明定 `username` 必填、只有內建 `admin` 的 `email` 與 `name_zh` 可為 `null`；`name_en` 對所有帳號選填，AUT-AC08 對齊 — [#259](https://github.com/speko-tw/inspect-flow/issues/259)
- 規格澄清：AUT-AC57 的 SetupCode 不變不包含 AUT-R45 的失敗計數與鎖定欄位；隨機錯碼仍計入目前有效碼的鎖定計數 — [#261](https://github.com/speko-tw/inspect-flow/issues/261)
- 規格澄清：首次設定成功並建立登入狀態時，也寫 `auth.login_succeeded` 應用程式日誌，比照 AUT-R40 — [#261](https://github.com/speko-tw/inspect-flow/issues/261)
- 負責人裁定（#261，2026-09-29）：初始化不再預建三個範本角色，角色由 Admin 之後在系統內新增；更新初始化流程的裁定紀錄，權限模型與首次登入碼流程不變 — [#261](https://github.com/speko-tw/inspect-flow/issues/261)
- 規格澄清（#320、#321）：新增可設定且啟動時驗證的 SQLite 登入寫鎖等待上限；明定已知、未知與已鎖定帳號逾時都回 503、`Retry-After: 5`、不設 Cookie，且不新增登入失敗副作用 — [#320](https://github.com/speko-tw/inspect-flow/issues/320)、[#321](https://github.com/speko-tw/inspect-flow/issues/321)
- 範圍變更（負責人指示，#290）：AUT-R08、AUT-AC08 與介面表的目前使用者 API 新增 `company`（`{id, name}`，可為 `null`）、`department`、`location`、`employee_no`，供我的工作台顯示「我的公司」；登入 API 的成功回應與目前使用者 API 完全相同，也帶這四個欄位（審查第 1 輪裁定） — [#290](https://github.com/speko-tw/inspect-flow/issues/290)
- 範圍變更（負責人指示，[#480](https://github.com/speko-tw/inspect-flow/issues/480#issuecomment-6013263124)）：AUT-R08 與介面表的目前使用者 API 新增 `has_office_access`、`has_field_access`、`has_template_access`（登入 API 同步），前端依此決定登入落點與管理頁導覽；AUT-AC08 補欄位，新增 AUT-AC70；欄位與分類細節為規格設計（非負責人裁定） — [#480](https://github.com/speko-tw/inspect-flow/issues/480#issuecomment-6013263124)
- 意圖變更跟進（負責人裁定，[#538](https://github.com/speko-tw/inspect-flow/issues/538)，意圖變更見 KD-69，裁定留言：[問題 1～5](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081228914)、[補充裁定 6～9](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081327833)）：AUT-R08 加 舊模組權限與委派欄位，`has_template_access` 正式行為改為範本模組權限或委派；AUT-R18 存取層級改為「需模組權限」，系統角色層級僅過渡期保留；AUT-R19 專案內檢查改為兩層都要通過；新增 AUT-R48～AUT-R50（模組權限檢查與委派、模組權限端點的存取層級、過渡行為）與 AUT-AC71～AUT-AC75；過渡期（程式改造完成前）`template_admin` 與專案內只看角色的行為不變；欄位名稱與格式、權限組合維護限 Admin 為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 意圖變更跟進（負責人裁定，[#538 第 10～24 點](https://github.com/speko-tw/inspect-flow/issues/538)）：AUT-R48 改為委派不放行（委派不附帶編輯能力）；新增「需模組委派」存取級別與最小欄位人員查詢（AUT-R49）；AUT-R22 補 DOM-R70 的指派限制；AUT-R50 改為自動回填、只寫在 migration 並以自動化測試驗證；新增 AUT-R51（單一權限計算入口）與 AUT-AC76；AUT-AC72～AUT-AC75 同步；存取級別名稱、最小欄位人員查詢與單一入口為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 意圖變更跟進（負責人裁定，[#538 第 25 點](https://github.com/speko-tw/inspect-flow/issues/538)）：AUT-R08 加 `has_project_access`、`is_external_collaborator`；AUT-R14 停用時刪除所有登入狀態並檢查外部人員到期日；AUT-R46 新增使用者必帶外部協作人員標記；AUT-R22、AUT-R49 同步；新增 AUT-AC77；欄位名稱、到期檢查與刪除登入狀態為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 規格澄清（規格設計，非負責人裁定，[#553](https://github.com/speko-tw/inspect-flow/issues/553)，PR #544 延後項）：AUT-R49 的「用於」清單補 `GET /users/{user_id}/module-permissions` 與 `revoke-impact`；AUT-R08 補 Admin 的 `has_project_access` 與 `GET /me/projects` 的對齊說明 — [#553](https://github.com/speko-tw/inspect-flow/issues/553)
- 規格澄清（規格設計，非負責人裁定，[#553](https://github.com/speko-tw/inspect-flow/issues/553)，PR #563 第 1 輪審查）：AUT-R50、AUT-AC74 註明回填允許的唯一差異是補上 `project.read`（輕微擴權），並限定 `source = backfill` 只指模組權限；任務 P 承接 workflow-summary 與可指派成員端點的讀取碼變更 — [#553](https://github.com/speko-tw/inspect-flow/issues/553)
- 規格澄清（依負責人對 #579 的裁定）：AUT-R50、AUT-AC74 明定歷史上持有 `template_admin` 的外部協作人員僅保留 `template.use`、不取得 `template.manage`；依 [#538 規則 25.3](https://github.com/speko-tw/inspect-flow/issues/538) 與已合併 [PR #612](https://github.com/speko-tw/inspect-flow/pull/612)，此例外不適用於內部人員的無權限損失驗收 — [#579](https://github.com/speko-tw/inspect-flow/issues/579)
- 規格澄清（[#542](https://github.com/speko-tw/inspect-flow/issues/542)）：intents 整併後，已裁定的 OQ／G 與被取代的 KD 引用改指新位置，開工門檻比對改列仍擋門檻的 G-06、G-07 與已併入決策的原門檻項目；只改引用與依據欄，不改需求、驗收條件與狀態；回填補 `project.read` 改引 KD-69，標為負責人裁定（2026-10-13），移除「待負責人確認」 — [#542](https://github.com/speko-tw/inspect-flow/issues/542)
- 規格澄清（#565）：AUT-R08 的 `has_project_access` 可與 `has_field_access` 並存，唯讀專案入口不改變現場落點；AUT-R50 回填的 `project.read` 沿用此存取摘要與 ADM-R23～R25 導覽行為，不附帶內業修改權 — [#565](https://github.com/speko-tw/inspect-flow/issues/565)

- 範圍變更（負責人指示，#515）：新增本人外觀讀寫契約 AUT-R55、AUT-AC80～82，登入與目前使用者回傳 appearance，保留臨時密碼 gate — [負責人同意](https://github.com/speko-tw/inspect-flow/issues/515#issuecomment-6370968608)

- 規格澄清（負責人試用回饋 #734，W-734R）：AUT-R38、AUT-AC41 補明發版前重測行為，依 [#734](https://github.com/speko-tw/inspect-flow/issues/734) 同步實作與驗收。

- 規格澄清（#734，第 2 輪審查）：補齊強制改密碼的錯誤用詞及成功後切回一般模式的 R／AC。

- 範圍變更（負責人裁定，#534，2026-10-26）：帳號管理 UI 依 ADM-R56／ADM-AC56 改用 `/accounts/new`，成功到詳情且保留一次性密碼離頁保護；AUT-R46 的建立授權、API 與首次設定流程不變，不新增 AUT 編號 — [負責人裁定](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)。

- 範圍變更（負責人指示，#933）：新增 AUT-R56、AUT-AC83～86，補強同上層網域跨子網域的狀態變更來源防護，同一 PR 落地規格與實作；列入 0.7.x、正式部署前完成 — [負責人指示](https://github.com/speko-tw/inspect-flow/issues/933#issuecomment-7453792544)。三標頭皆無放行與優先序為[協調者設計判斷（非負責人裁定）](https://github.com/speko-tw/inspect-flow/issues/933#issuecomment-7453803423)。
- 同一 PR 落地規格與實作的[工作單依據補充記錄](https://github.com/speko-tw/inspect-flow/issues/933#issuecomment-7453881210)；原始優先順序與發布時程仍依負責人指示。

- 範圍變更（負責人指示，#968）：AUT-R18／AUT-AC16 公開路由清單補上已公開的 `GET /api/v1/version`，並新增 `GET /api/v1/deployment/profile`、`GET /api/v1/deployment/logo/{variant}`；AUT-R29／AUT-AC29 補登入頁與首次設定頁的求助入口與失敗分流連結（通用訊息與 AUT-R06 不變）；AUT-R38／AUT-AC41 補 `/support*` 公開頁例外（未登入、`setup_required` 為 `true`、必須改密碼都不導頁）。依[負責人裁定（#965：支援頁不需登入）](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516088134)與[負責人澄清（#965：使用單位設定檔）](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516299096)；實作隨 support-center T1、T4。

- 範圍變更（負責人指示，#1235）：登入頁只保留「忘記密碼？」與「需要協助？」兩個連結；忘記密碼依 `auth.password_reset_enabled` 導向 Email 重設頁或支援頁聯絡窗口，profile 讀取失敗時走支援頁；登入錯誤框不再重複求助說明，401 仍依 AUT-R06 顯示通用訊息 — [#1235](https://github.com/speko-tw/inspect-flow/issues/1235)。

- 協調者規格澄清（#1212／PR #1227 審查修正）：AUT-R57 明列管理者邀請的獨立可信來源 IP 名額與較高集中門檻，避免批次邀請耗盡全辦公室的公開重設名額；不是負責人裁定。

- 範圍變更（負責人指示，[#1212](https://github.com/speko-tw/inspect-flow/issues/1212#issuecomment-7974357394)，2026-12-23）：待接受邀請的帳號可由 Admin 或人員管理權持有人確認後直接改用臨時密碼，不再限於 off、dry-run 或確認寄送失敗；改用後邀請連結立即失效、首次登入強制變更（AUT-R46、R62、AC93）。已啟用帳號的密碼重設仍只限 Admin。

- 範圍變更（負責人指示，[#1214](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8002657842)，2026-12-24）：申請加入選配由 0.8.x 提前至 0.7.x（目標 v0.7.8）；改寫 AUT-R63，新增「申請加入與加入連結」AUT-R65～R84、AUT-AC99～AC115、威脅分析與 AUT-Q8；網域白名單不再是必要條件（審查後移出本版）；專案經理可核准自己專案的申請並同時建帳，列為 AUT-R20、AUT-R46 的唯一例外（AUT-R70）。依據：負責人 2026-12-24 指示（[業主需求](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8002657842)、[兩種人走兩條路與專案經理核准](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003922086)、[公司信箱走公司帳號](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003953379)、[額外欄位當更新資料](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003972516)）。
- PR 審查修正（第 1 輪，協調者採納，可推翻，非負責人裁定）：核准者收斂為該專案經理與 Admin、角色一律最高工程師（AUT-R70）；取代規則改為只取代待確認者、被取代者不計額度（AUT-R66、R69）；邀請中帳號與已是成員的處理（AUT-R69、R70、R72）；連結與 IP 限流回 429、寫定預設數字與理由（AUT-R74、R75）；砍除公司即時比對（AUT-R68）；登入頁入口、貼上名單批次邀請、全站申請清單與網域白名單移出（見延後與移出清單）；`no_company_account` 與 `join.use_company_login`（AUT-R79）；自填值順序改為 AD → 這次填的 → 既有 → 空（AUT-R81）；信件只帶專案名稱與固定文字（AUT-R69）；新增 AUT-AC116，退役 AUT-AC108、AC109。
- 協調者判斷（#1214，可推翻）：連結期限與上限預設值、申請 14 天過期與 30 天清除、確認信箱同頁設密碼、核准界線、疑似重複的提醒種類、限流分桶與批次上限、公開頁面文案；規格設計，非負責人裁定。
- 跨規格引用（#1214，待 #1244 合併）：AUT-R79～R81 引用 `external-identity-sync` 的 EIS-R02、EIS-R10、EIS-R12、EIS-R14、EIS-R15 與 DOM-R105～R106；該規格合併前為預留編號，兩份 PR 的編號區段已劃開（本 PR：AUT-R65～R84、AUT-AC99～AC124、DOM-R99～R101、DOM-AC113～AC115、ADM-R89～R94、ADM-AC90～AC96、ALG-R41～R43、ALG-AC44～AC46、PDP-R43～R45、PDP-AC39～AC41、KD-82、AUT-Q8）。
- 協調者規格澄清（#1214，帳號與資安專家審查採納，可推翻）：申請頁加個資告知並以部署設定為前提（AUT-R67、R76、AUT-AC113）；連結人數上限只算已確認信箱者、IP 門檻放寬（AUT-R66、R75、AUT-AC115）；核准畫面預設專案查核人員、角色上限為專案工程師（協調者界線，見 AUT-Q8；負責人同意的只是專案經理可核准並建帳，AUT-R65、R70）；公司網域信箱的既有帳號不憑信箱相符自動併入，須公司登入後完成綁定確認（AUT-R79）；多網域與「我沒有公司帳號」出口（AUT-R79、AUT-AC114）；自填值不覆蓋公司帳號已有值的欄位（AUT-R81）。
- 協調者判斷（#1214，PR 第 2 輪複查小修，可推翻）：變更紀錄與 AUT-R80 的出處標示改為協調者判斷（角色上限工程師、專案仍須核准）；邀請中帳號啟用的措辭改為「不因此新增專案或權限」；`join_settings.updated` 只剩開關；補全系統待核准滿 500 份時的 429 `join.system_busy`（AUT-R75、R74）。
