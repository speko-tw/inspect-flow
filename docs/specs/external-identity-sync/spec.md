# 外部身分同步（external-identity-sync）

**代碼**：`EIS`　**Phase**：P7（歸 0.7.x，第一段；依 [#1244](https://github.com/speko-tw/inspect-flow/issues/1244)）　**狀態**：草稿
**前置規格**：`authentication`（登入狀態 AUT-R14／R15／R27、來源檢查 AUT-R56、郵件 token AUT-R57）、`domain-model`（`User` 外部欄位 DOM-R08／R09、基本欄位 DOM-R04／R46／R47、帳號名稱 DOM-R45／R54）、`audit-log`（ALG-R13）、`pilot-deployment`（PDP-R02、R36、R39）、`support-center`（SUP-R33、SUP-R46）
**引用意圖**：[KD-17](../../intents/03-decisions-and-stack.md#kd-17)、[KD-20](../../intents/03-decisions-and-stack.md#kd-20)、[KD-30](../../intents/03-decisions-and-stack.md#kd-30)、[KD-45](../../intents/03-decisions-and-stack.md#kd-45)、[KD-46](../../intents/03-decisions-and-stack.md#kd-46)、[KD-77](../../intents/03-decisions-and-stack.md#kd-77)、[KD-78](../../intents/03-decisions-and-stack.md#kd-78)、[KD-83](../../intents/03-decisions-and-stack.md#kd-83)
**被擋議題**：無（第一段的負責人決定已齊；業主 IT 的應用程式註冊與同意是上線前置，不擋規格，見[待釐清](#待釐清)）

## 目的

公司同仁用公司 Microsoft 帳號登入，首次登入自動建立人員資料並帶入 AD 資料，管理者不必再逐人輸入既有同仁。認證與離職停用交給公司帳號，本系統只管專案內的權限；新同仁預設沒有專案與管理權，開通由專案經理或人員管理者負責。

本規格與申請加入（`authentication`，#1214）互相引用編號、不重複定義：**身分、帶入與合併規則定義在本規格**，申請端的表單與核准規則定義在 `authentication`（AUT-R65～R84）。

## 範圍

**包含（第一段，#1244）**：

- Microsoft Entra ID **單一租用戶**登入：授權碼流程加 PKCE，只讀本人基本資料，不保存 Microsoft 的 token。
- 以不可變的使用者編號認人；首次登入自動建帳與欄位對照、帳號名稱產生規則、所屬公司的決定方式。
- AD 與申請填寫或本機原有資料的逐欄合併（含結果表與逐欄來源記錄）。
- 既有本機帳號的綁定確認、綁不進去的出路（待處理清單）。
- 與申請加入的銜接：公司網域信箱改走公司登入、登入意圖、「我沒有公司帳號」出口。
- 停用與工作階段、共用手機登出、公司登入中斷時的備援。
- 部署設定、對外連線宣告、稽核、拒絕情形與測試方式（以假 IdP，不連外）。
- 給業主 IT 的設定說明草稿（[`docs/deployment/company-login-setup.md`](../../deployment/company-login-setup.md)）。

**不包含**：

- 第二段（通訊錄搜尋、離職同步停用）：負責人 2026-12-24 決定**有需要才做、不排日期**（[#1089](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005240711)），本規格只畫邊界（EIS-R23）。
- LDAPS 直接驗密碼、SCIM／地端代理佈建、Microsoft 以外的身分服務、群組授權、多租用戶。
- 多因素驗證與密碼規則（公司帳號的多因素由 Entra 負責；本機帳號的密碼規則與管理者多因素驗證維持現行，日後需符合規範時再議，見 AUT-Q9）。
- 專案與管理權的自動授予；任何由 AD 值或申請填寫值決定角色、公司、專案的做法。

## 使用情境

- 同仁在登入頁按「公司同仁：用公司帳號登入」，到 Microsoft 登入後回來；第一次登入時系統建好他的人員資料，他看到歡迎頁與聯絡窗口，專案經理之後把他加入專案。
- 同仁掃專案加入連結的 QR，填信箱時發現是公司信箱，系統引導他用公司帳號登入；登入完成後專案的加入申請已自動送出，專案經理核准後才進專案。
- 去年管理者用同仁的公司信箱建過本機帳號。他第一次用公司帳號登入時，系統請他再輸入一次原密碼（或確認寄到原信箱的信），確認後兩個帳號合而為一，原本的專案與紀錄都在。
- 現場共用手機：甲登出時勾選「一併登出 Microsoft」，乙再按公司登入時必須自己選帳號並通過 Microsoft 驗證。
- 公司登入服務中斷時，同仁仍可用本機帳號登入；兩位本機 Admin 可處理緊急事項。

## 需求

規範用語依 [docs/intents/README.md](../../intents/README.md#用語)。除標明「負責人決定」者外，本規格的設定名稱、預設值、畫面與流程細節為**協調者判斷，可推翻**，不是負責人裁定；「依據」欄逐條標明。Microsoft 行為以官方文件為準，無法確認者標「待確認」，不猜測。

### 開關與設定

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R01 | 公司帳號登入**預設不存在**：部署 `.env` 的 `INSPECTFLOW_ENTRA_TENANT_ID`、`INSPECTFLOW_ENTRA_CLIENT_ID`、`INSPECTFLOW_ENTRA_CLIENT_SECRET` 三者都有值才啟用；只設部分時啟動即拒絕並指出缺哪個變數（錯誤訊息不含任何已設值）；全沒設則所有 `company-login` 路由回 404、登入頁不顯示按鈕。機密值只放主機 `.env`，不進 repo、不進公開 TOML、不進日誌與任何 API 回應（KD-77）。選填 `INSPECTFLOW_ENTRA_SECRET_EXPIRES_ON`（日期），到期前 30 天起 Admin 首頁顯示提醒（ADM-R99）；改用憑證取代用戶端密碼是否採用**待確認**（微軟建議憑證，見[官方文件](#官方文件與待確認)）。 | 必須 | KD-77；PDP-R39 的部署設定做法；負責人決定（沒設就不顯示）見 [#1244](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003922734) |
| EIS-R02 | 另有三個選填設定，都在 `.env`：`INSPECTFLOW_COMPANY_LOGIN_EMAIL_DOMAINS`（公司信箱網域清單，逗號分隔、小寫，可多個；供申請表單與貼上名單辨識公司信箱，EIS-R14）、`INSPECTFLOW_COMPANY_LOGIN_HOME_COMPANY`（本系統內與租用戶對應的公司，須與既有 `Company.name` 完全相同，EIS-R11）、`INSPECTFLOW_COMPANY_LOGIN_BIND_EXISTING`（`on`／`off`，預設 `on`，是否允許既有本機帳號綁定，EIS-R12）。個資告知文字（EIS-R18）放使用單位部署設定檔。 | 必須（變數位置）；應（預設值） | KD-77；協調者判斷，可推翻 |
| EIS-R03 | 登入頁是否顯示公司登入按鈕，只看既有 `GET /api/v1/deployment/profile` 新增的公開旗標 `auth.company_login_enabled`（SUP-R33 的又一個窄例外，與 `auth.password_reset_enabled` 同類）；欄位缺漏、載入失敗或逾時視為 `false`，不影響本機登入。不得在 profile 中放租用戶編號、用戶端編號、網域清單或任何設定值。 | 必須 | KD-77；SUP-R33；AUT-R64 的做法 |

### 登入流程

流程總覽：

```text
登入頁「公司同仁：用公司帳號登入」
  → GET /api/v1/auth/company-login/start（可帶登入意圖）
     伺服器產生 state、nonce、PKCE 驗證碼，存入暫存表；寫一個 SameSite=Lax 的綁定 Cookie
  → 302 Microsoft 授權端點（單一租用戶、prompt=select_account、response_mode=query）
  → 同仁在 Microsoft 登入
  → 302 回 GET /api/v1/auth/company-login/callback?code&state
     驗 state（單次、10 分鐘、綁定 Cookie）→ 換取 token → 驗 ID token → 讀 /me 本人資料 → 丟棄 token
  → 依「身分比對決策表」建立或更新人員 → 建立一般登入狀態（AUT-R27）→ 302 到登入後落點
```

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R04 | 授權碼流程加 PKCE：伺服器產生至少 256 bit 隨機的 `state` 與 `nonce`、PKCE `code_verifier`，`code_challenge_method=S256`；它們存放在伺服器暫存表（`CompanyLoginState`），`state` 只存雜湊，10 分鐘過期、單次使用，並以一個 `HttpOnly`、`Secure`、**`SameSite=Lax`** 的短期 Cookie 綁定發起的瀏覽器（登入 Cookie 是 Strict，從 Microsoft 跨站返回時不會被帶上，因此不能用）。請求參數：租用戶專用授權端點、`response_type=code`、`scope=openid profile email User.Read`、`response_mode=query`、`prompt=select_account`；不要求 `offline_access`，因此不會取得 refresh token。`state` 不放網址、機密或可還原的個資。重新導向位址一律由 `INSPECTFLOW_PUBLIC_BASE_URL`（PDP-R39，可含子路徑）組成為 `{基底}/api/v1/auth/company-login/callback`，不得由請求標頭推導。 | 必須 | 官方文件（授權碼流程：建議 PKCE、`state`、授權碼約 1 分鐘有效）；AUT-R56；PDP-R39 |
| EIS-R05 | 回呼**必須是 `GET`、`response_mode=query`**，不使用 `form_post`：AUT-R56 會拒絕跨站的狀態變更 `POST`，本規格**不在來源檢查開任何例外**，回呼靠單次 `state`、綁定 Cookie、`nonce` 與 PKCE 防護。回呼回應固定 `Referrer-Policy: no-referrer`、`Cache-Control: no-store`；回呼的查詢字串（`code`、`state`）不得寫入 access log、應用程式日誌或錯誤追蹤，代理設定須遮蔽。回呼成功或失敗都先清除綁定 Cookie 與暫存列。 | 必須 | AUT-R56；OWASP OAuth／OIDC 實務；實測：帶 `Sec-Fetch-Site: cross-site` 的 `POST` 被 AUT-R56 回 403，`GET` 不受影響（資安專家審查） |
| EIS-R06 | ID token 驗證，任一不成立即拒絕：簽章（以租用戶探索文件的 `jwks_uri` 取得金鑰並快取，金鑰輪替時重取）、`iss`（含設定的租用戶編號）、`aud`＝設定的用戶端編號、`exp`／`nbf`、`nonce` 與暫存列相同、`tid`＝設定的租用戶編號、必須有 `oid`；**身分只用 `oid`**，`email`、`preferred_username`、`name`、UPN 都可能被改、不保證存在，不得用來決定身分或授權。**只收租用戶成員**：選用宣告 `acct` 須存在且為 `0`（成員）；為 `1`（來賓）或缺值一律拒絕（寧可擋掉也不放行）。`acct` 是否會出現在我們的 ID token（需在應用程式註冊加選用宣告）**待確認**，上線前以測試租用戶驗證；驗證不過時，改以 Graph 的 `userType` 判斷的做法也須先驗證才可採用。 | 必須 | 官方文件（宣告驗證、ID token 宣告：`oid` 不可變、`email`／`preferred_username` 可變且不可用於授權；選用宣告 `acct`） |
| EIS-R07 | 讀取本人資料：以授權碼換得的存取權杖呼叫 Graph `GET /v1.0/me` 並以 `$select` 指定欄位：`id`、`displayName`、`mail`、`userPrincipalName`、`department`、`employeeId`、`mobilePhone`、`businessPhones`、`officeLocation`、`accountEnabled`、`userType`；只用最小委派權限 `User.Read`。取得後**立即丟棄**所有 Microsoft 權杖，不寫入資料庫、日誌或 Cookie。`department`、`employeeId` 不在預設回傳欄位，必須用 `$select` 指定；`User.Read` 能否讀到這些欄位、手機與辦公室**待確認**（上線前測試租用戶實測）。Graph 呼叫失敗或逾時時登入失敗（通用訊息，記錄原因），不以不完整資料建帳。 | 必須 | 官方文件（Graph 取得使用者：預設屬性與 `$select`、`User.Read` 為最小權限） |

### 身分與帳號

身分比對決策表（EIS-R08～R13 的總覽）：

| 順序 | 條件 | 結果 |
| --- | --- | --- |
| 1 | 已有帳號綁定此 `oid`（`entra`＋`oid`），且帳號啟用、未刪除 | 更新資料（EIS-R10）→ 建立登入狀態 |
| 2 | 已綁定此 `oid`，但帳號已停用 | 拒絕登入（EIS-R17），不自動啟用 |
| 2b | 曾綁定此 `oid` 的帳號已永久刪除 | 刪除時已清除外部識別（DOM-R109），視為未綁定，依第 3、4 列處理，只能得到新 UUID，不接回舊紀錄（DOM-R93） |
| 3 | 未綁定，且有一個本機帳號信箱相同（不分大小寫） | 綁定路徑（EIS-R11）；不符條件則進待處理清單 |
| 4 | 未綁定，信箱沒有對應帳號 | 首次登入自動建帳（EIS-R08）；若有同信箱的待核准申請則一併處理（EIS-R12） |

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R08 | 首次登入自動建立人員資料：`auth_source=external`、`external_source=entra`、`external_id=oid`、`external_synced_at`＝當下（DOM-R08）。必填條件：`displayName` 與可用信箱（`mail`，缺值時改用 UPN 的政策**待確認**）都有值，缺任一項拒絕建立並顯示通用訊息（EIS-R16）。欄位對照見下表。`email_verified_at` 設為建立當下（登入已由公司帳號證明，協調者判斷）。不建立 `UserPassword`，不授任何管理權，不加入任何專案，`is_admin=false`。`created_by`、`updated_by` 為這位新人員自己預先產生的 UUID（DOM-R14 的第三個例外：公司登入已驗證本人的上下文；不退回內建 `admin`）。建立後導向 `/welcome`（SUP-R46）並顯示個資告知（EIS-R18）。 | 必須 | 負責人決定（預設沒有專案與管理權、員工自動帶入）；DOM-R14、DOM-R46；協調者判斷（email 視為已驗證） |
| EIS-R09 | **欄位對照與帳號名稱**。帳號名稱由系統產生，不用工號與整個 UPN：取 UPN `@` 前的部分，轉小寫、非 `[a-z0-9._-]` 的字元換成 `.`；不符 DOM-R45（3～32 字、字母開頭）時，以固定前綴 `u` 加序號補成合格值；與既有帳號名稱重複（含保留字 `admin`、`system`、`root`）時加數字尾碼（DOM-R54 的做法）。使用者辨識以信箱為主，帳號名稱僅作後備；外部帳號的帳號名稱不可人工修改（KD-45）。 | 必須 | DOM-R45、R54；KD-45；資安專家審查（工號可能數字開頭、UPN 含 `@`） |

欄位對照（單一來源在 AD，申請填寫值僅在 AD 無值時補位，見 EIS-R10）：

| 本系統欄位 | AD（Graph）屬性 | 沒有值時 | 備註 |
| --- | --- | --- | --- |
| `name_zh` | `displayName` | 拒絕建立 | 必填（DOM-R46）；超過長度上限截斷並記錄 |
| `email` | `mail`（缺值用 UPN，待確認） | 拒絕建立 | 必填（DOM-R46）；與既有帳號重複走 EIS-R11 |
| `department` | `department` | 空 | 只在有公司時保存（DOM-R47） |
| `employee_no` | `employeeId` | 空 | 只在有公司時保存；同公司內不得重複（DOM-R47），衝突時留空並寫入待處理提醒 |
| `location` | `officeLocation` | 空 | 只在有公司時保存 |
| `mobile` | `mobilePhone` | 空 | |
| `extension_1` | `businessPhones` 第一筆 | 空 | |
| 職稱 | `jobTitle` | — | **不匯入**（KD-46 職稱不列入人員欄位） |
| `name_en`、LINE 等 | — | 空 | 不由 AD 提供，維持本人與管理者維護 |
| `company_id` | 不來自 AD 屬性 | 空 | 依 EIS-R11 的「所屬公司」規則 |

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R10 | **資料合併（逐欄）**。每個欄位的優先順序：**AD 有值 → 用 AD；AD 沒值 → 保留既有本機值；仍沒值 → 用申請時填的值；都沒有 → 空。** 此規則適用於：首次登入建帳（申請值來自登入意圖，EIS-R12）、既有帳號綁定（原有資料即既有本機值）、申請送出後才改用公司登入、以及每次登入的刷新。結果見下方結果表。補充：（1）AD 之後才有值：下次登入以 AD 覆蓋並寫稽核；（2）AD 之後變空：**不清除**系統內的值，該欄位的來源改為本機、可編輯；（3）每個欄位逐欄記錄來源（DOM-R105）；來源為 AD 的欄位在系統內**唯讀**並標示「由公司帳號提供」，來源為本機的欄位本人與具人員管理權者仍可編輯；（4）申請人填寫的值**不得覆蓋 AD 已有的任何欄位**（含姓名、工號）；（5）公司、角色、管理權、專案**永不**由 AD 屬性或申請填寫值決定。 | 必須 | 負責人決定（[額外填寫的欄位當更新資料，AD 有的仍以 AD 為準](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003973069)）；逐欄來源、AD 變空不清除、本機值優先於申請值為協調者判斷，可推翻 |

結果表（以「電話」為例，所有可帶入欄位同理；表中「原有」指既有本機帳號已有的值）：

| AD 有值 | 既有本機值 | 申請有填 | 結果 | 來源 | 系統內可否編輯 |
| --- | --- | --- | --- | --- | --- |
| 有 | 有或無 | 有或無 | AD 值 | 公司帳號 | 唯讀（由公司帳號提供） |
| 無 | 有 | 有或無 | 保留本機原值 | 本機 | 可 |
| 無 | 無 | 有 | 申請填的值 | 本機 | 可 |
| 無 | 無 | 無 | 空 | 本機 | 可 |
| 後來 AD 補上值 | — | — | 下次登入以 AD 覆蓋並寫稽核 | 公司帳號 | 唯讀 |
| 後來 AD 變空 | — | — | 保留系統內現有值，不清除 | 本機 | 可 |

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R11 | **所屬公司**由部署設定決定：新帳號的 `company_id` 取 `INSPECTFLOW_COMPANY_LOGIN_HOME_COMPANY` 對應的既有公司；找不到對應公司時 `company_id` 留空，`department`、`employee_no`、`location` 因 DOM-R47 不保存，並在 Admin 首頁顯示一則警告（指出設定值找不到對應公司）。外部帳號的公司不可人工修改（DOM-Q8）。申請人填的公司文字不影響此決定。 | 必須 | DOM-Q8、DOM-R47；KD-46；協調者判斷（登入資料不含公司，不補此規則公司欄會是空白） |

### 既有帳號的綁定確認

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R12 | **不憑信箱相符自動併入**既有本機帳號（信箱可能被重新配發給新同仁、或從未驗證）。符合下列**全部**條件才進綁定確認：恰好一個本機帳號信箱相同（不分大小寫）；該帳號 `auth_source=local`、啟用、未刪除；沒有 Admin 身分也沒有任何管理權；尚未綁定其他 `oid`；`INSPECTFLOW_COMPANY_LOGIN_BIND_EXISTING=on`；本次公司登入通過 EIS-R06。進入綁定確認時，伺服器把已驗證的身分資料存入暫存表（`CompanyLoginState`，15 分鐘、單次），顯示「這是你原本的帳號嗎？」頁，本人用**其中一種方式**證明同時擁有兩個帳號：（1）輸入一次原本機密碼（與 AUT-R28 共用失敗計數與鎖定）；（2）選「我忘記密碼」，系統寄確認信到**原帳號信箱**（用途 `company_login_bind`，AUT-R57 規則：至少 256 bit、只存雜湊、單次、30 分鐘、放 URL fragment），點信中連結後完成。待接受邀請的帳號沒有密碼，只能走（2）。證明成功才在**單一交易**內：把該帳號轉為外部帳號（原地更新、保留 UUID，DOM-R09）、刪除 `UserPassword`、登出該帳號**所有裝置**的登入狀態、作廢所有未用的郵件 token 與待確認信箱與邀請、依 EIS-R10 合併欄位、寄通知到原信箱（郵件 off 時略過並寫入日誌）、寫稽核 `user.external_bound`。綁定完成後才建立這次的登入狀態。 | 必須 | 微軟安全研究與 NIST SP 800-63C 的帳號預先劫持防護：併入前須證明同時控制兩個帳號；既有帳號 `email_verified_at` 多為空（DOM-R96），故以密碼或寄信證明而不以「信箱已驗證」為條件；協調者判斷，可推翻 |
| EIS-R13 | **綁不進去的人要有出路，不能卡死**（DOM-R02：信箱全站唯一，不能另建同信箱帳號）。下列情形不綁定、不建帳，顯示通用說明「你的帳號需要由管理者處理」加聯絡窗口與錯誤代碼，並在 Admin 的「待處理公司登入」清單新增或更新一筆（`CompanyLoginHold`，記 `oid`、信箱、姓名、原因類別、次數與最後出現時間）：信箱對應的是 Admin 或有任何管理權的帳號；信箱對應的帳號已停用或已刪除；多個本機帳號信箱相同；該帳號已綁定另一個 `oid`；`BIND_EXISTING=off`；綁定確認連續失敗被鎖定。管理者在清單可：把這次登入綁定到指定帳號（人員管理權可處理一般帳號；**Admin 或有管理權的帳號只能由另一位 Admin 處理**，須再次輸入自己的密碼並填原因，執行與 EIS-R12 相同的綁定後效果）、或標記為略過。清單列在人員頁並有數量提示；已處理的列 30 天後清除，未處理的列 90 天無更新後清除（個資最小化）。本人可自行回登入頁改用本機登入。 | 必須；應（清除天數） | DOM-R02、R93；ADM-R97；資安專家審查（死角：既有帳號多數未驗證信箱、離職者信箱重新配發）；Admin 人工綁定為 design 草稿既有做法；協調者判斷，可推翻 |

### 與申請加入的銜接

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R14 | **公司信箱網域與登入意圖**。已設 `INSPECTFLOW_COMPANY_LOGIN_EMAIL_DOMAINS` 時，申請表單（AUT-R79）可辨識公司信箱，改引導「用公司帳號登入並繼續」。表單端呼叫 `POST /api/v1/auth/company-login/intents`（公開、限流）建立**登入意圖**：伺服器暫存（`CompanyLoginState`，10 分鐘、單次、不放瀏覽器儲存）已填的姓名、公司文字、手機、部門、工號與連結 token（驗證連結有效，無效回通用錯誤），回傳 `start` 的位址；意圖編號是不可猜的隨機值並只在該瀏覽器的綁定 Cookie 有效。登入完成後：依 EIS-R10 合併欄位（意圖欄位即「申請填的值」）；若意圖帶有效連結，同交易建立一筆 `source=company_login` 的加入申請（AUT-R80），**專案仍須核准、不自動給專案**；若同信箱已有待核准的一般申請（尚無帳號可被接管），該申請轉為公司帳號來源並丟棄其密碼雜湊。網域清單是部署設定、屬公開資訊；**不得**以輸入的信箱查詢公司目錄，也不得讓任何公開回應透露某信箱是否存在於公司目錄。 | 必須 | 負責人決定（[申請填公司信箱也帶入 AD 並走 AD 認證](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003954028)）；資安專家審查（未登入的人輸入信箱就能探測公司通訊錄）；做法為協調者判斷，可推翻 |
| EIS-R15 | **「我沒有公司帳號」的出口**。公司網域的信箱未必有公司帳號（派遣、共用信箱、別名網域）。表單提供「我沒有公司帳號」，改走一般申請流程（`authentication` 的 AUT-R79：確認信、設密碼，只有人員管理權持有人與 Admin 可核准）；公司登入未設定或中斷時，公司網域信箱同樣照一般外部流程。日後該人以公司帳號登入時，依 EIS-R12 完成綁定確認後併入。別名網域的同仁（信箱不在網域清單但有公司帳號）：首次公司登入若信箱與既有帳號或待核准申請相同，同樣走 EIS-R12／R14。 | 必須 | 負責人決定（同 EIS-R14）；資安專家審查（多網域、無公司帳號者永遠登不進）；協調者判斷，可推翻 |

### 停用、工作階段與備援

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R16 | **拒絕情形與訊息**。所有拒絕對使用者顯示同一則通用訊息「無法使用公司帳號登入，請改用一般登入或洽管理者」加一個短錯誤代碼與聯絡窗口，不透露具體原因；具體原因類別只寫應用程式日誌（不含個資、權杖、`code`、`state`）：`state_invalid`、`nonce_invalid`、`pkce_failed`、`token_invalid`、`tenant_mismatch`、`guest_blocked`、`acct_missing`、`oid_missing`、`not_assigned`（微軟端錯誤）、`consent_required`、`account_disabled`、`hold`、`profile_incomplete`、`graph_failed`、`idp_error`。拒絕時不建立登入狀態，並清除暫存列與綁定 Cookie。 | 必須 | AUT-R06 的一致訊息做法；ASVS 認證日誌；協調者判斷 |
| EIS-R17 | **工作階段與停用**：公司登入成功後建立與本機登入相同的伺服器端登入狀態（AUT-R27），期限沿用 AUT-R15（絕對 8 小時、閒置 60 分鐘），**不因公司登入而延長**（取代設計草稿的 12 小時）。本系統停用（`is_active=false`）的人立即不能再登入，既有登入狀態依 AUT-R14 立即失效；公司端停用的帳號不能再通過 Microsoft 登入，已建立的登入狀態最長撐到 8 小時絕對期限（第二段的離職同步才會縮短，EIS-R23）。外部帳號不能以本機密碼登入（AUT-R06）、也沒有本機忘記密碼流程。 | 必須 | AUT-R14、R15、R27、R06；KD-30；協調者判斷 |
| EIS-R18 | **共用手機**：登入一律帶 `prompt=select_account`（只強制挑帳號，**不要求輸入密碼**）；已登入畫面固定顯示目前使用者姓名與「登出／換人」入口（ADM-R50）；登出對話在公司登入建立的登入狀態上多一個「這是共用手機，一併登出 Microsoft」選項（預設勾選，協調者判斷），勾選時本系統登出後導向 Microsoft 的登出端點並回到登入頁（登出端點與回登入頁的位址須在應用程式註冊登錄，**待確認**）。個資告知（個資法第 9 條，資料來自公司目錄）：首次公司登入建立帳號時，在歡迎頁顯示一段由使用單位部署設定提供的告知文字；未設定時 Admin 首頁顯示警告但不阻擋登入（是否阻擋待使用單位法務判斷，見[待釐清](#待釐清)）。 | 必須（登出選項、select_account）；應（預設勾選、告知警告） | 官方文件（OIDC 登出：須同時清本機與導向 Microsoft 登出端點；`select_account`）；個資法第 9 條；資安專家審查（共用手機會把紀錄掛錯人） |
| EIS-R19 | **備援與告警**：登入頁永遠同時提供「公司同仁：用公司帳號登入」與本機登入表單，公司登入中斷或失敗不影響本機登入。系統應保有**至少兩位**啟用的本機命名 Admin，**這兩位不併入公司帳號**（Admin 身分的帳號不進綁定確認，EIS-R12）；少於兩位時 Admin 首頁與部署檢查顯示警告。本規格**不**提供給一般同仁的臨時本機密碼（會繞過公司的多因素驗證與停用）；公司登入長時間中斷由備援 Admin 處理，是否需要「少數人的臨時本機密碼」待負責人決定（資安專家不建議）。應用程式密碼到期前 30 天起於 Admin 首頁提醒（EIS-R01）。 | 必須（保留本機登入、兩位 Admin 不併入）；應（警告） | 負責人決定（登入頁保留兩種）見 design 草稿；微軟緊急存取帳號建議；協調者判斷 |

### 安全與測試

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R20 | **對外連線與機密**：登入流程只連 `login.microsoftonline.com`（授權、權杖、探索文件、金鑰）與 `graph.microsoft.com`（本人資料），其他一律不連；兩者依 PDP-R36 登記於對外呼叫清單（用途名稱以 `entra.*` 為前綴）並於 Release Notes 與 `release.json` 宣告，連線由**伺服器**發出，伺服器本身須能連出（業主需確認，見 IT 設定說明）。用戶端密碼只存 `.env`；日誌、錯誤回應與稽核不得含密碼、`code`、`state`、PKCE 驗證碼、ID token 或存取權杖。 | 必須 | PDP-R36；docs/release.md「新增對外呼叫檢查」；KD-77 |
| EIS-R21 | **測試不連外**：自動測試以本機假 IdP（自簽金鑰的 OIDC 伺服器替身）驗證全流程，涵蓋 EIS-AC 所列情境，**不得**呼叫 Microsoft。授權端點僅得由測試程式碼注入，正式組態沒有任何可改授權端點、金鑰來源的設定項目；真實租用戶只用於上線前的「待確認」項目實測與驗收。 | 必須 | 測試慣例（PDP-R41 的替身原則）；協調者判斷 |
| EIS-R22 | **子路徑與瀏覽器相容**：重新導向位址、綁定 Cookie 的 `Path`、登入後落點都須在 `INSPECTFLOW_PUBLIC_BASE_URL` 含子路徑時正確；回呼完成後的導向只允許站內相對位址，忽略任何外部傳入的 `next`。 | 必須 | PDP-R39；AUT-R52（登入後導回僅站內） |

### 第二段邊界

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R23 | **第二段不在本規格定案，也不排日期**（負責人 2026-12-24 決定有需要才做，[#1089](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005240711)）：通訊錄搜尋（若做，只用不需管理員同意的委派權限 `User.ReadBasic.All`，不用應用程式權限）與離職同步停用（需 `User.Read.All` 並需管理員同意、主機須保存能讀全公司資料的憑證；停用同步必須尊重唯一專案經理守衛 DOM-R67）。無論做不做，硬規則不變：**AD 資料只在本人完成公司登入後帶入**，任何公開或未登入的畫面都不得以輸入的信箱查詢公司目錄。 | 必須（硬規則）；其餘有需要才做 | 負責人 2026-12-24 決定；資安專家審查；負責人 2026-12-24 追加決定的「逐筆比對」原意為本人登入後帶入（協調者判斷，若要改回目錄查詢須負責人重新決定） |

## 資料

| 實體 | 欄位 | 約束 | 對應 |
| --- | --- | --- | --- |
| `User`（既有） | `auth_source`、`external_source`（`entra`）、`external_id`（`oid`）、`external_synced_at` | 沿用 DOM-R08，`(external_source, external_id)` 組合唯一 | EIS-R08 |
| `UserFieldSource`（新，DOM-R105） | `user_id`、`field_name`、`source`（`external`／`local`）、`synced_at` | `(user_id, field_name)` 唯一；只記可由 AD 帶入的欄位 | EIS-R10 |
| `CompanyLoginState`（新，暫存） | `id`、`kind`（`login`／`bind`）、`state_hash`、`nonce`、`code_verifier`、`browser_binding_hash`、`payload`（登入意圖欄位或已驗證身分快照）、`target_user_id`（bind）、`expires_at`、`used_at` | 10 分鐘（login）或 15 分鐘（bind）過期、單次；不得寫入日誌；到期即清除 | EIS-R04、R12、R14 |
| `CompanyLoginHold`（新） | `id`、`external_id`（`oid`）、`email`、`display_name`、`reason`、`attempts`、`first_seen_at`、`last_seen_at`、`resolved_at`、`resolved_by`、`resolution` | 同 `oid` 同原因一列；已處理 30 天、未處理 90 天無更新後清除 | EIS-R13 |

新表預期筆數皆為 0（升級時不帶入資料）。欄位與約束為協調者設計。

## 介面

| 類型 | 介面 | 說明 | 權限 |
| --- | --- | --- | --- |
| `GET` | `/api/v1/auth/company-login/start?intent=` | 產生 `state`／`nonce`／PKCE，設綁定 Cookie，302 到 Microsoft；未啟用 404 | 公開，限流 |
| `GET` | `/api/v1/auth/company-login/callback` | 驗證、建立或更新人員、建立登入狀態並 302；成功與失敗都 `no-referrer`、`no-store` | 公開（`state` 驗證） |
| `POST` | `/api/v1/auth/company-login/intents` | 本體 `{join_token?, name?, company_text?, phone?, department?, employee_no?}`，回 `{start_url}`；連結無效回通用錯誤 | 公開，限流 |
| `GET` | `/api/v1/auth/company-login/bind` | 回綁定確認所需的提示（遮蔽的原信箱），無有效暫存回 404 | 綁定 Cookie |
| `POST` | `/api/v1/auth/company-login/bind` | `{password}`；成功完成 EIS-R12 並建立登入狀態；失敗回一致 401 | 綁定 Cookie；與 AUT-R28 共用鎖定 |
| `POST` | `/api/v1/auth/company-login/bind-mail` | 寄確認信到原信箱（一律 202，不透露任何帳號資訊） | 綁定 Cookie；限流 |
| `POST` | `/api/v1/auth/company-login/bind-confirmations` | `{token}`；完成綁定 | 公開，僅 `company_login_bind` 用途 token |
| `GET` | `/api/v1/company-login-holds` | 待處理清單，含原因與次數 | 人員管理權、Admin |
| `POST` | `/api/v1/company-login-holds/{id}/bindings` | `{user_id, reason, password?}` 綁定到指定帳號；Admin 或有管理權的帳號僅限 Admin，並須本人密碼 | 同上 |
| `POST` | `/api/v1/company-login-holds/{id}/dismissals` | 標記略過 | 同上 |
| `GET` | `/api/v1/deployment/profile` | 新增公開旗標 `auth.company_login_enabled`（EIS-R03） | 公開 |

## 驗收條件

| 編號 | Given | When | Then | 對應需求 |
| --- | --- | --- | --- | --- |
| EIS-AC01 | 變數全無、只設部分、全設；起停與 profile | 啟動、呼叫各 `company-login` 路由、讀 profile | 全無：404、無按鈕、`auth.company_login_enabled=false`；部分：啟動拒絕並指出缺哪個變數且不含任何值；全設：旗標 `true`；profile 不含租用戶／用戶端編號與網域；機密不出現在任何回應與日誌 | EIS-R01、R03 |
| EIS-AC02 | 假 IdP；正常與各種錯誤參數 | 走 `start` 與 `callback` | `state`、`nonce`、PKCE 正確才通過；`state` 單次、過期、缺綁定 Cookie、被替換都拒絕；授權請求含 `prompt=select_account`、`code_challenge_method=S256`、`response_mode=query`、無 `offline_access`；重新導向位址由公開基底（含子路徑）組成；綁定 Cookie 為 Lax | EIS-R04、R22 |
| EIS-AC03 | 帶 `Sec-Fetch-Site: cross-site` 的 `GET` 回呼與 `POST` 回呼 | 呼叫回呼 | `GET` 正常處理且不要求 AUT-R56 例外；跨站 `POST` 仍被 AUT-R56 拒絕；回應含 `Referrer-Policy: no-referrer`、`Cache-Control: no-store`；日誌無 `code`、`state` | EIS-R05 |
| EIS-AC04 | 假 IdP 回傳簽章錯、`iss` 錯、`aud` 錯、過期、`nonce` 錯、`tid` 不符、缺 `oid`、`acct=1`、缺 `acct` | 各登入一次 | 全部拒絕、不建立登入狀態、不建帳，使用者看到同一則通用訊息與錯誤代碼，日誌有各自原因類別且無個資 | EIS-R06、R16 |
| EIS-AC05 | 假 Graph 回傳完整資料、缺 `displayName`、缺信箱、呼叫逾時 | 首次登入 | 完整資料建帳；缺必要欄位或逾時拒絕且不建帳；權杖不被寫入資料庫、日誌或 Cookie；呼叫的欄位含 `$select` 清單 | EIS-R07、R08 |
| EIS-AC06 | 第一次以新 `oid` 登入、信箱無對應帳號 | 登入 | 建立 `auth_source=external` 的帳號、`email_verified_at` 為當下、無 `UserPassword`、無管理權與專案；`created_by`／`updated_by` 為自己的 UUID；落在 `/welcome` 並顯示個資告知（有設定時）；稽核一筆 `user.created` | EIS-R08、R18 |
| EIS-AC07 | UPN 含特殊字元、數字開頭、過短、與既有帳號名稱或保留字相同 | 首次登入 | 產生的帳號名稱符合 DOM-R45、全站唯一；不使用工號；可重複登入沿用同一帳號 | EIS-R09 |
| EIS-AC08 | 逐欄矩陣：AD 有／無 × 既有本機值有／無 × 申請有填／沒填（各欄位） | 首次登入、綁定、刷新 | 結果符合結果表：AD 有值用 AD 並唯讀「由公司帳號提供」；AD 無值保留本機原值；再無值用申請值；都無為空；申請值不覆蓋 AD；公司、角色、管理權、專案不被任何值決定；職稱不匯入 | EIS-R10 |
| EIS-AC09 | 已有帳號，AD 之後補上或清空某欄位 | 再次登入 | 補上：以 AD 覆蓋並寫稽核、欄位轉唯讀；清空：保留系統內現有值、來源轉本機、可編輯，不寫「被清空」覆蓋 | EIS-R10 |
| EIS-AC10 | 設定公司存在、設定公司不存在、未設定 | 首次登入 | 存在：`company_id` 正確、部門／工號／地點保存；不存在或未設定：`company_id` 空、三欄不保存且 Admin 首頁警告；外部帳號的公司不可人工改 | EIS-R11 |
| EIS-AC11 | 同信箱本機帳號（信箱已驗證與未驗證兩種）；`BIND_EXISTING` on／off | 公司登入後走綁定確認：輸入正確密碼、錯誤密碼、忘記密碼寄信 | 不憑信箱自動併入；正確密碼或確認信後同交易完成：UUID 不變、本機密碼刪除、全部裝置登出、未用 token 與待確認信箱作廢、通知寄到原信箱、稽核 `user.external_bound`；錯誤密碼與一致 401 且共用鎖定；`off` 時進待處理清單 | EIS-R12 |
| EIS-AC12 | 同信箱帳號為 Admin、有管理權、已停用、已刪除、已綁其他 `oid`、多個同信箱；綁定確認連續失敗被鎖 | 公司登入 | 不綁定不建帳；顯示通用說明與聯絡窗口；待處理清單新增或更新一列；管理者可綁定或略過，Admin／管理權帳號僅限另一位 Admin 並須再輸入自己的密碼與原因；已處理與逾期的列依天數清除 | EIS-R13 |
| EIS-AC13 | 申請表單輸入公司網域信箱，已填其他欄位；連結有效與無效 | 建登入意圖、登入、回來 | 欄位保留並隨意圖帶到登入後；意圖 10 分鐘、單次、只在該瀏覽器有效；登入後依 EIS-R10 合併欄位並建立 `source=company_login` 申請，專案仍須核准；同信箱待核准的一般申請轉為公司帳號來源並丟棄密碼雜湊；回應不透露信箱是否在公司目錄 | EIS-R14 |
| EIS-AC14 | 公司網域信箱的人沒有公司帳號；公司登入未設定／中斷；別名網域同仁 | 按「我沒有公司帳號」、申請、日後公司登入 | 改走一般申請，只有人員管理權持有人與 Admin 可核准；未設定與中斷時同樣走一般流程；日後公司登入依綁定確認併入；別名網域同仁走綁定確認 | EIS-R15 |
| EIS-AC15 | 登入狀態期限邊界；本系統停用者、公司端停用者；外部帳號嘗試本機登入與忘記密碼 | 登入並等待、停用後再登入 | 期限為 8 小時／60 分鐘不因公司登入延長；系統停用立即失效；停用者不能登入；外部帳號本機登入回一致 401，沒有本機忘記密碼流程 | EIS-R17 |
| EIS-AC16 | 共用手機：甲登入後登出（勾與不勾「一併登出 Microsoft」） | 乙按公司登入 | 一律出現挑選帳號；勾選時導向 Microsoft 登出端點並回登入頁；不勾時行為與文件說明一致；畫面固定顯示目前使用者姓名與換人入口 | EIS-R18 |
| EIS-AC17 | 公司登入中斷（假 IdP 逾時）、本機 Admin 少於兩位 | 登入頁、Admin 首頁 | 本機登入不受影響；少於兩位本機 Admin 時有警告；兩位本機 Admin 不進綁定確認；應用程式密碼 30 天內到期有提醒 | EIS-R19、R01 |
| EIS-AC18 | 組態與測試程式；前端建置 | 檢查對外請求、測試是否連外、設定項目 | 只連 `login.microsoftonline.com` 與 `graph.microsoft.com` 且已登記宣告；自動測試以假 IdP 完成、零次呼叫 Microsoft；正式組態沒有可改授權端點的設定 | EIS-R20、R21 |
| EIS-AC19 | `INSPECTFLOW_PUBLIC_BASE_URL` 含子路徑；外部傳入 `next` | 完整登入流程 | 重新導向位址、Cookie `Path`、落點在子路徑下正確；外部 `next` 被忽略，只導站內位址 | EIS-R22 |
| EIS-AC20 | 任何未登入的畫面與 API | 嘗試以輸入的信箱查詢公司目錄或其資料 | 不存在這樣的入口；公開回應不因信箱是否在公司目錄而不同 | EIS-R14、R23 |

## 待釐清

- **EIS-Q1：業主 IT 的前置條件**（上線前須取得，不擋規格）：應用程式註冊與租用戶同意由 IT 辦理；伺服器本身能否連出 `login.microsoftonline.com` 與 `graph.microsoft.com`；對外寄信（含寄給 Gmail 等外部網域）是否允許；公司信箱網域清單（含別名與子公司網域）；AD 的部門、工號、電話欄位填寫情況；是否已對公司帳號強制多因素驗證。清單與設定步驟見 [`company-login-setup.md`](../../deployment/company-login-setup.md)。
- **EIS-Q2：官方文件待確認項目**（見[官方文件與待確認](#官方文件與待確認)）：`acct` 宣告是否出現、`User.Read` 能否讀到部門與工號等欄位、`mail` 為空時改用 UPN 的政策、登出端點與回登入頁位址、改用憑證、金鑰輪替細節。上線前以測試租用戶實測。
- **EIS-Q3：個資告知是否阻擋登入**：EIS-R18 目前只警告、不阻擋（員工資料來自公司自己的目錄），是否須比照申請加入「未設定不可開啟」由使用單位法務判斷。
- **EIS-Q4：仍待負責人決定的事項**：（a）公司端沒有值的欄位，姓名與工號是否也可由本人自填補位（本規格依負責人 2026-12-24 的規則「AD 沒有的就用填的」；資安專家建議姓名、信箱、工號只取 AD，與負責人規則不同，未自行更改）；（b）是否提供少數人的臨時本機密碼（資安專家不建議，本規格不含）；（c）上線後是否在一段期間後停用公司網域信箱的本機密碼。**已決定、不列需求**：通訊錄搜尋與離職同步有需要才做、不排日期；密碼規則與管理者多因素驗證維持現行（最短 8 字元、不加黑名單、不做管理者多因素），日後需符合規範時再議（[#1089](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005240711)，見 AUT-Q9）。
- **EIS-Q5：離職者信箱重新配發**的殘餘風險：綁定確認已要求證明擁有原帳號，但離職者在系統內的舊帳號仍可能被繼承信箱的新同仁以「忘記密碼寄信」方式證明；緩解為通知寄原信箱、稽核與 `BIND_EXISTING` 開關；是否需要額外限制，待負責人與業主 IT 討論。

## 官方文件與待確認

Microsoft 行為以下列官方文件為準（本規格撰寫時查閱）；其他細節不在此宣稱。

| 主題 | 官方文件 | 本規格採用的結論 | 待確認 |
| --- | --- | --- | --- |
| ID token 宣告 | https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference | `oid` 在租用戶內不可變，適合認人；`sub` 每個應用程式不同；`tid` 為租用戶；`email`、`preferred_username`、`name` 可變且不保證存在，不可用於身分或授權；須驗 `aud`、`iss`、`nonce` | — |
| 授權碼流程 | https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow | 建議所有用戶端用 PKCE（含機密用戶端）；`state` 建議使用且不放敏感資料；授權碼約 1 分鐘有效；機密用戶端用用戶端密碼，微軟建議憑證；`response_mode` 預設 `query`；沒有 `offline_access` 不發 refresh token | 憑證取代密碼是否採用 |
| OIDC 與探索文件 | https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc | 以探索文件的 `jwks_uri` 驗簽章；`prompt=select_account` 只挑帳號；登出須同時清本機並導向登出端點 | 登出端點與回登入頁位址的註冊細節；金鑰輪替與快取策略細節 |
| Graph 取得使用者 | https://learn.microsoft.com/en-us/graph/api/user-get | 讀自己資料最小委派權限為 `User.Read`；預設屬性含 `displayName`、`mail`、`jobTitle`、`mobilePhone`、`officeLocation`、`businessPhones`、`userPrincipalName`；其他屬性（如 `department`、`employeeId`）須 `$select` | `User.Read` 下能否讀到部門、工號；`mail` 為空時的政策 |
| 選用宣告 `acct` | https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference 與 https://learn.microsoft.com/en-gb/security/zero-trust/develop/zero-trust-token-customization | `acct` 0＝成員、1＝來賓，須在應用程式註冊加為選用宣告才會出現；缺值時依本規格一律拒絕 | 我們的 ID token 是否確實帶 `acct` |
| 同意與指派 | https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/user-admin-consent-overview 、https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent 、https://learn.microsoft.com/en-us/troubleshoot/entra/entra-id/app-integration/troubleshoot-consent-issues | 設定「需要指派」時使用者無法自行同意，須管理員同意，且只有被指派的人與群組可登入；本規格預設**不**限制特定群組（群組指派需 P1／P2 授權，授權需求未能確認） | 租用戶是否限制使用者同意；是否採指派 |
| 應用程式與權限 | https://learn.microsoft.com/en-us/entra/identity-platform/permissions-consent-overview 、https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc 、https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal | 範圍 `openid profile email User.Read` | — |
| 條件式存取與多因素 | https://learn.microsoft.com/en-us/entra/identity/conditional-access/overview | 多因素由公司端強制，本系統不重複 | 業主是否已強制 |

## 變更紀錄

- 範圍變更（負責人指示，[#1244](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003922734)，2026-12-24）：新增規格 `external-identity-sync`（EIS-R01～R23、EIS-AC01～AC20）；Microsoft 單一租用戶登入、首次登入自動建帳、預設沒有專案與管理權；規格索引由「延後」改為草稿；改寫 KD-20、KD-30、KD-17、KD-46 的相關敘述並新增 KD-83。
- 範圍變更（負責人指示，2026-12-24）：申請填公司信箱改走公司帳號登入並帶入 AD 資料（EIS-R14、R15；[決定](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003954028)）；額外填寫欄位當更新資料、AD 有值的以 AD 為準（EIS-R10 與結果表；[決定](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003973069)）；KD-17「同步不覆蓋」依此調整。
- 協調者判斷（可推翻）：以「綁定確認」取代信箱相符自動併入；工作階段維持 8 小時；擋來賓（`acct`）；`prompt=select_account` 與共用手機登出選項；待處理清單與 Admin 人工綁定；逐欄來源表；設定變數名稱；個資告知僅警告；第二段畫邊界。依據：帳號與資安專家審查；與負責人決定衝突處不自行改，列於 PR 說明。
- 跨規格預留（#1244）：本 PR 新增 AUT-R85～R94、AUT-AC125～AC134、AUT-Q9、DOM-R105～R112、DOM-AC119～AC130、ALG-R44～R47、ALG-AC47～AC50、ADM-R97～R101、ADM-AC100～AC104、PDP-R46～R51、PDP-AC42～AC47、KD-83；#1214（另一個 PR）使用 AUT-R65～R84、AUT-AC99～AC124、DOM-R99～R101、DOM-AC113～AC115、ADM-R89～R94、ADM-AC90～AC96、ALG-R41～R43、ALG-AC44～AC46、PDP-R43～R45、PDP-AC39～AC41、KD-82，編號區段已劃開。本規格引用 #1214 的 AUT-R79～R81 時為預留編號。
