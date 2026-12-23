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
- 既有本機帳號的綁定確認（按「是」或輸入原密碼）、綁不進去的出路（Admin 在人員頁處理，沒有待處理清單）、Admin 的「改回一般帳號」。
- 與申請加入的銜接：公司網域信箱改走公司登入、登入意圖、「我沒有公司帳號」出口。
- 停用與工作階段、共用手機換人、公司登入中斷時的備援。
- 部署設定、對外連線宣告、稽核、拒絕情形與測試方式（以假 IdP，不連外）。
- 給業主 IT 的設定說明草稿（[`docs/deployment/company-login-setup.md`](../../deployment/company-login-setup.md)）。

**不包含**：

- 第二段（通訊錄搜尋、離職同步停用）：負責人 2026-12-24 決定**有需要才做、不排日期**（[#1089](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005240711)），本規格只畫邊界（EIS-R23）。
- LDAPS 直接驗密碼、SCIM／地端代理佈建、Microsoft 以外的身分服務、群組授權、多租用戶。
- 多因素驗證與密碼規則（公司帳號的多因素由 Entra 負責；本機帳號的密碼規則與管理者多因素驗證維持現行，日後需符合規範時再議，見 AUT-Q9）。
- 「一併登出 Microsoft」、Admin 設定頁的公司登入狀態區、Admin 首頁除密碼到期與對應公司找不到以外的警告、待處理公司登入清單、寄信確認綁定：審查後延後或砍除，見[延後與移出清單](#延後與移出清單)。
- 專案與管理權的自動授予；任何由 AD 值或申請填寫值決定角色、公司、專案的做法。

## 使用情境

- 同仁在登入頁按「公司同仁：用公司帳號登入」，到 Microsoft 登入後回來；第一次登入時系統建好他的人員資料，他看到歡迎頁與聯絡窗口，專案經理之後把他加入專案。
- 同仁掃專案加入連結的 QR，填信箱時發現是公司信箱，系統引導他用公司帳號登入；登入完成後專案的加入申請已自動送出，專案經理核准後才進專案。
- 去年管理者用同仁的公司信箱建過本機帳號，且該信箱在本系統驗證過。他第一次用公司帳號登入時，系統顯示他的姓名並問「這是你原本的帳號嗎？」，按「是」兩個帳號就合而為一，原本的專案與紀錄都在；信箱沒驗證過的人則要輸入一次原密碼。
- 現場共用手機：甲登出後，乙再按公司登入時一定會出現挑選帳號的畫面，不會直接沿用甲的帳號。
- 公司登入服務中斷時，沒有綁定公司帳號的人仍可用一般帳號登入；兩位本機 Admin 可處理緊急事項；已綁定的人由 Admin 逐人把帳號「改回一般帳號」（功能有沒有啟用都能做）。

## 需求

規範用語依 [docs/intents/README.md](../../intents/README.md#用語)。除標明「負責人決定」者外，本規格的設定名稱、預設值、畫面與流程細節為**協調者判斷，可推翻**，不是負責人裁定；「依據」欄逐條標明。Microsoft 行為以官方文件為準，無法確認者標「待確認」，不猜測。

### 開關與設定

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R01 | 公司帳號登入**預設不存在**。「有沒有要用」**只看三個** `INSPECTFLOW_ENTRA_TENANT_ID`、`INSPECTFLOW_ENTRA_CLIENT_ID`、`INSPECTFLOW_ENTRA_CLIENT_SECRET`：三者全空＝未啟用，所有 `company-login` 路由回 404、登入頁不顯示按鈕，`INSPECTFLOW_PUBLIC_BASE_URL` 有沒有值都不影響（它是郵件功能早就在用的設定，PDP-R39；只開郵件、沒有要用公司登入的站台升級後必須照常啟動）。三者**任一有值**，才要求這三項與 `INSPECTFLOW_PUBLIC_BASE_URL` 四者全部齊備，缺哪個就啟動拒絕並指出變數名稱（錯誤訊息不含任何已設值）。公開網址是重新導向位址的唯一來源（EIS-R04、R22），現行規則在郵件模式 `off` 時允許它為空，所以啟用公司登入時才額外要求它。機密值只放主機 `.env`，不進 repo、不進公開 TOML、不進日誌與任何 API 回應（KD-77）。選填 `INSPECTFLOW_ENTRA_SECRET_EXPIRES_ON`（日期），到期前 30 天起 Admin 首頁顯示提醒（ADM-R99）；改用憑證取代用戶端密碼是否採用**待確認**（微軟建議憑證，見[官方文件](#官方文件與待確認)）。 | 必須 | KD-77；PDP-R39 的部署設定做法；「沒設就不顯示」是協調者的設計（可推翻），不是負責人留言；審查修正（第 1 輪補公開網址、第 2 輪改為只看三個 ENTRA 變數） |
| EIS-R02 | 另有兩個選填設定，都在 `.env`：`INSPECTFLOW_COMPANY_LOGIN_EMAIL_DOMAINS`（公司信箱網域清單，逗號分隔、小寫，可多個；由**伺服器**在申請送出時辨識公司信箱，EIS-R14，不提供給前端）、`INSPECTFLOW_COMPANY_LOGIN_HOME_COMPANY`（本系統內與租用戶對應的公司，須與既有 `Company.name` 完全相同，EIS-R11）。個資告知文字（EIS-R18）放使用單位部署設定檔。「是否允許綁定既有帳號」的開關已砍（沒有人會去關，且關了就沒有出路）。 | 必須（變數位置）；應（預設值） | KD-77；協調者判斷，可推翻 |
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
| EIS-R05 | 回呼**必須是 `GET`、`response_mode=query`**，不使用 `form_post`：AUT-R56 會拒絕跨站的狀態變更 `POST`，本規格**不在來源檢查開任何例外**，回呼靠單次 `state`、綁定 Cookie、`nonce` 與 PKCE 防護。回呼回應固定 `Referrer-Policy: no-referrer`、`Cache-Control: no-store`；回呼的查詢字串（`code`、`state`）不得寫入 access log、應用程式日誌或錯誤追蹤。**由程式負責遮蔽**：正式站以 uvicorn 預設設定啟動，其 access log 會記下完整網址（含 `code`、`state`），所以實作要在應用程式端把回呼路徑的查詢字串遮蔽（例如自訂 access log 過濾器）；前面的反向代理同樣預設記完整網址，部署文件須補上代理的遮蔽設定（PDP-R52）。回呼成功或失敗都先清除綁定 Cookie 與暫存列。 | 必須 | AUT-R56；OWASP OAuth／OIDC 實務；實測：帶 `Sec-Fetch-Site: cross-site` 的 `POST` 被 AUT-R56 回 403，`GET` 不受影響（資安專家審查） |
| EIS-R06 | ID token 驗證，任一不成立即拒絕：簽章（以租用戶探索文件的 `jwks_uri` 取得金鑰並快取，金鑰輪替時重取）、`iss`（含設定的租用戶編號）、`aud`＝設定的用戶端編號、`exp`／`nbf`、`nonce` 與暫存列相同、`tid`＝設定的租用戶編號、必須有 `oid`；**身分只用 `oid`**，`email`、`preferred_username`、`name`、UPN 都可能被改、不保證存在，不得用來決定身分或授權。**只收租用戶成員**：選用宣告 `acct` 須存在且為 `0`（成員）；為 `1`（來賓）或缺值一律拒絕（寧可擋掉也不放行）。`acct` 是否會出現在我們的 ID token（需在應用程式註冊加選用宣告）**待確認**，上線前以測試租用戶驗證；驗證不過時，改用其他方式判斷成員與來賓須先在測試租用戶驗證並更新本規格才可採用。 | 必須 | 官方文件（宣告驗證、ID token 宣告：`oid` 不可變、`email`／`preferred_username` 可變且不可用於授權；選用宣告 `acct`） |
| EIS-R07 | 讀取本人資料：以授權碼換得的存取權杖呼叫 Graph `GET /v1.0/me` 並以 `$select` 指定欄位：`id`、`displayName`、`mail`、`userPrincipalName`、`department`、`employeeId`、`mobilePhone`、`businessPhones`、`officeLocation`；只用最小委派權限 `User.Read`（`accountEnabled`、`userType` 後面用不到，且前者需要較高權限，不讀；讀不到的欄位不得讓整個登入失敗）。取得後**立即丟棄**所有 Microsoft 權杖，不寫入資料庫、日誌或 Cookie。`department`、`employeeId` 不在預設回傳欄位，必須用 `$select` 指定；`User.Read` 能否讀到這些欄位、手機與辦公室**待確認**（上線前測試租用戶實測）。Graph 呼叫整體失敗或逾時時登入失敗（通用訊息，記錄原因），不以不完整資料建帳；個別選填欄位讀不到（空值或無權限）只留空。 | 必須 | 官方文件（Graph 取得使用者：預設屬性與 `$select`、`User.Read` 為最小權限） |

### 身分與帳號

身分比對決策表（EIS-R08～R13 的總覽；每次登入另依 EIS-R11 校正所屬公司、依 EIS-R10 合併欄位）：

| 順序 | 條件 | 結果 |
| --- | --- | --- |
| 1 | 已有帳號綁定此 `oid`（`entra`＋`oid`），且帳號啟用、未刪除 | 更新資料（EIS-R10）→ 建立登入狀態 |
| 2 | 已綁定此 `oid`，但帳號已停用 | 拒絕登入（EIS-R17），不自動啟用 |
| 2b | 曾綁定此 `oid` 的帳號已永久刪除 | 刪除時外部識別與欄位來源已一併清除（DOM-R93 的退場清單與 DOM-R105），視為未綁定，依第 3、4 列處理，只能得到新 UUID，不接回舊紀錄 |
| 3 | 未綁定，AD 帶回的信箱（非空）與一個本機帳號信箱相同（不分大小寫） | 綁定確認（EIS-R12）；不符條件（Admin 身分、已停用、已綁他人、被改回一般帳號而無允許等）或按「不是」，依 EIS-R13 顯示出路說明，不綁定、不建帳 |
| 4 | 未綁定，AD 信箱非空且沒有對應帳號 | 首次登入自動建帳（EIS-R08）；若有同信箱的待核准申請則一併處理（EIS-R14） |
| 5 | AD 沒有帶信箱 | **不進確認頁**；EIS-R08 要求信箱，無法建帳，固定顯示「你的公司帳號還沒有信箱，請聯絡公司 IT 補上後再登入」（EIS-R13 第 6 項） |

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R08 | 首次登入自動建立人員資料：`auth_source=external`、`external_source=entra`、`external_id=oid`、`external_synced_at`＝當下（DOM-R08）。必要條件：**姓名**取 AD `displayName`，AD 沒有時依 EIS-R10 的順序採登入意圖帶來的姓名（申請人這次填的），仍沒有就拒絕建立；**信箱**只取 AD 的 `mail`（信箱是比對與寄信的依據，不能由未驗證的自填值補位；缺值時改用 UPN 的政策**待確認**），沒有就拒絕建立，固定顯示「你的公司帳號還沒有信箱，請聯絡公司 IT 補上後再登入」（EIS-R13 第 6 項，不是 EIS-R16 的通用訊息，也不提一般登入）。其餘欄位見下表與 EIS-R10。`email_verified_at` 設為建立當下（登入已由公司帳號證明，協調者判斷）。不建立 `UserPassword`，不授任何管理權，不加入任何專案，`is_admin=false`。`created_by`、`updated_by` 為這位新人員自己預先產生的 UUID（DOM-R14 的第三個例外：公司登入已驗證本人的上下文；不退回內建 `admin`）。建立後導向 `/welcome`（SUP-R46）並顯示個資告知（EIS-R18）。 | 必須 | 負責人決定（預設沒有專案與管理權、員工自動帶入）；DOM-R14、DOM-R46；協調者判斷（email 視為已驗證；信箱只取 AD） |
| EIS-R09 | **欄位對照與帳號名稱**。帳號名稱由系統產生，不用工號與整個 UPN：取 UPN `@` 前的部分，轉小寫、非 `[a-z0-9._-]` 的字元換成 `.`；不符 DOM-R45（3～32 字、字母開頭）時，以固定前綴 `u` 加序號補成合格值；與既有帳號名稱重複（含保留字 `admin`、`system`、`root`）時加數字尾碼（DOM-R54 的做法）。使用者辨識以信箱為主，帳號名稱僅作後備；外部帳號的帳號名稱不可人工修改（KD-45）。 | 必須 | DOM-R45、R54；KD-45；資安專家審查（工號可能數字開頭、UPN 含 `@`） |

欄位對照（AD 有值就用 AD；AD 無值時依 EIS-R10 補位）：

| 本系統欄位 | AD（Graph）屬性 | 沒有值時 | 備註 |
| --- | --- | --- | --- |
| `name_zh` | `displayName` | 依 EIS-R10 補位；仍沒有則拒絕建立 | 必填（DOM-R46）；超過長度上限截斷並記錄 |
| `email` | `mail`（缺值用 UPN，待確認） | 拒絕建立（不由自填值補位） | 必填（DOM-R46）；與既有帳號重複走 EIS-R12；已綁定者 AD 換信箱的衝突處理見 EIS-R10 補充（5） |
| `department` | `department` | 空 | 只在有公司時保存（DOM-R47） |
| `employee_no` | `employeeId` | 空 | 只在有公司時保存；同公司內不得重複（DOM-R47），衝突時留空並寫應用程式日誌 |
| `location` | `officeLocation` | 空 | 只在有公司時保存 |
| `mobile` | `mobilePhone` | 空 | |
| `extension_1` | `businessPhones` 第一筆 | 空 | |
| 職稱 | `jobTitle` | — | **不匯入**（KD-46 職稱不列入人員欄位） |
| `name_en`、LINE 等 | — | 空 | 不由 AD 提供，維持本人與管理者維護 |
| `company_id` | 不來自 AD 屬性 | 空 | 依 EIS-R11 的「所屬公司」規則，每次公司登入校正 |

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R10 | **資料合併（逐欄）**。每個欄位的優先順序：**AD 有值 → 用 AD；AD 沒值 → 用本人這次填的值（登入意圖帶來的申請欄位）；仍沒值 → 保留系統既有的舊值；都沒有 → 空。** 此規則**只適用已通過公司帳號登入的本人**（已證明是本人、沒有冒名問題）：首次登入建帳、既有帳號綁定、申請送出後才改用公司登入，以及每次登入的刷新（刷新時沒有「這次填的值」，順序縮成 AD → 既有舊值）。結果見下方結果表。補充：（1）AD 之後才有值：下次登入以 AD 覆蓋並寫稽核；（2）AD 之後變空：**不清除**系統內的值，該欄位的來源改為本機、可編輯；（3）以 `external_provided_fields` 記錄哪些欄位目前由公司帳號提供（DOM-R105）；來源為 AD 的欄位在系統內**唯讀**並標示「由公司帳號提供」，來源為本機的欄位本人與具人員管理權者仍可編輯，外部帳號本人另可補 AD 沒有值的欄位（AUT-R21、DOM-R04）；（4）本人填的值**不得覆蓋 AD 已有的任何欄位**（含姓名、工號）；（5）**AD 換信箱**：已綁定者的 AD 信箱改變時，新信箱若沒有被另一個帳號使用，就以新信箱更新並把 `email_verified_at` 設為當下（登入已由公司帳號證明）；**新信箱已被另一個帳號使用**（DOM-R02）時，保留原信箱、照常登入、其他欄位照常更新，並寫一則應用程式日誌與在 `user.external_synced` 事件記 `email_kept=true`（不記信箱），不使登入失敗；（6）公司、角色、管理權、專案**永不**由 AD 屬性或申請填寫值決定。 | 必須 | 負責人決定（[額外填寫的欄位當更新資料，AD 有的仍以 AD 為準](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003973069)）；欄位順序（AD → 本人這次填的 → 既有舊值）是協調者對該句的解讀，可推翻；逐欄來源、AD 變空不清除、AD 換信箱處理為協調者判斷 |

結果表（以「電話」為例，所有可帶入欄位同理；表中「既有舊值」指系統內原有的值）：

| AD 有值 | 本人這次填的 | 既有舊值 | 結果 | 來源 | 系統內可否編輯 |
| --- | --- | --- | --- | --- | --- |
| 有 | 有或無 | 有或無 | AD 值 | 公司帳號 | 唯讀（由公司帳號提供） |
| 無 | 有 | 有或無 | 本人這次填的值（當作更新） | 本機 | 可 |
| 無 | 無 | 有 | 保留既有舊值 | 本機 | 可 |
| 無 | 無 | 無 | 空 | 本機 | 可 |
| 後來 AD 補上值 | — | — | 下次登入以 AD 覆蓋並寫稽核 | 公司帳號 | 唯讀 |
| 後來 AD 變空 | — | — | 保留系統內現有值，不清除 | 本機 | 可 |

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R11 | **所屬公司**由部署設定決定，**每次公司登入與綁定時都校正**：只要 `INSPECTFLOW_COMPANY_LOGIN_HOME_COMPANY` 對應的既有公司存在，就把該帳號的 `company_id` 設成它，並依 EIS-R10 補上 `department`、`employee_no`、`location`。這涵蓋三種情形：新帳號；**公司設定晚一步才改對**（先登入的人下次登入就補齊，不會永久空白）；**綁定的既有帳號原本沒有公司或選錯公司**（綁定後以設定公司為準，公司被改變時原有的部門、工號、地點先清空，DOM-R47，再依 AD → 本人這次填的補入）。找不到對應公司時 `company_id` 保持原狀（新帳號為空，`department`、`employee_no`、`location` 因 DOM-R47 不保存），並在 Admin 首頁顯示一則警告（ADM-R99）。外部帳號的公司不可人工修改（DOM-Q8）；申請人填的公司文字不影響此決定。 | 必須 | DOM-Q8、DOM-R47；KD-46；協調者判斷（登入資料不含公司，不補此規則公司欄會是空白；審查第 1 輪補「每次校正」） |

### 既有帳號的綁定確認

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R12 | **既有本機帳號的綁定確認**（不憑信箱相符自動併入，因為信箱可能被重新配發給新同仁）。**只有**「AD 帶回的信箱（非空）」恰好與一個本機帳號的信箱相同（不分大小寫）時才出現確認頁；信箱空白或沒有相同帳號時**不進確認頁**，依決策表照新同仁處理（信箱空白時依 EIS-R08 無法建帳，見 EIS-R13 第 6 項）。進入確認頁的條件還包括：該帳號 `auth_source=local`、啟用、未刪除；**不是 Admin 身分帳號**（`is_admin=true`，含內建 `admin`，EIS-R19）；尚未綁定其他 `oid`；不處於「已被改回一般帳號」狀態（`external_unbound_at` 有值者須有效的 Admin 允許，見下）；本次公司登入通過 EIS-R06。進入後，伺服器把已驗證的身分快照與登入意圖**一併**存入暫存表（`CompanyLoginState`，15 分鐘、單次、與瀏覽器的綁定 Cookie 綁定），再依下列情形處理，全部由**本人**完成，**人員管理者不得替別人綁定**：（A）**按「是」**：只限同時符合——該帳號 `email_verified_at` 有值（信箱在本系統驗證過，AUT-R57）、**沒有任何全域管理權**（人員管理、跨專案管理、範本管理）、**不是任何專案的專案經理（含進行中、已結案與已封存的專案；封存可恢復，從嚴認定，協調者判斷）**；頁面顯示姓名與公司，問「這是你原本的帳號嗎？」，按「是」即綁定，不必輸入原密碼；（B）**輸入原密碼**：信箱未驗證，或帳號有任何管理權，或是任一專案的專案經理（含進行中、已結案與已封存的專案）（與 AUT-R28 共用失敗計數與鎖定）——這類帳號被接手信箱的人誤按「是」的代價是直接取得管理或專案經理權限，所以不開免密碼；忘記密碼者可先用現有忘記密碼流程（信箱已驗證時），或走（C）；（C）**Admin 允許一次**：忘記密碼、待接受邀請沒有密碼、已被改回一般帳號者，由 **Admin** 在該人員頁按「允許改用公司帳號登入」（24 小時、單次、信箱須相同，ADM-R97），之後本人按「是」；這是 Admin 知情後的處理，所以對（B）類帳號也適用。**按「不是」**：不綁定、不建帳、不登入前人的帳號，顯示「請聯絡系統管理員」與聯絡窗口，並說明管理者要做什麼（EIS-R13 第 1 項：停用或刪除舊帳號，或更正其信箱），處理後本人再登入即可；日誌記 `bind_declined`。證明成功才在**單一交易**內：把該帳號轉為外部帳號（原地更新、保留 UUID，DOM-R09）、刪除 `UserPassword`、**`account_activation` 設為 `ready`**（待接受邀請的帳號邀請已作廢，不設則不能被指派任務，DOM-R97）、**`email_verified_at` 設為綁定當下**（公司帳號的信箱已與本機信箱相同，採用 AD 信箱，由公司登入證明）、登出該帳號**所有裝置**的登入狀態、作廢所有未用的郵件 token 與待確認信箱與邀請、清除 `external_unbound_at` 與 `company_login_allowed_until`、依 EIS-R10 合併欄位並依 EIS-R11 校正公司、寄通知到原信箱（郵件 off 時略過並寫入日誌）、寫稽核 `user.external_bound`。綁定完成後才建立這次的登入狀態，登入意圖（專案申請與填過的資料）照 EIS-R14 繼續處理，不會因綁定而遺失。**「AD 帶回的信箱」是哪個欄位、為何可信**：取自 Graph `GET /v1.0/me` 的 `mail`（EIS-R07），**不是** ID token 的 `email` 宣告（微軟明載該宣告「不保證正確、隨時間可變、不得用於授權」）。（A）成立的理由：①只接受單一租用戶並驗證 `tid`；②身分只認不可變的 `oid`，信箱只用於**首次**比對，綁定後不再用信箱認人；③Entra 預設權限下，成員只能自行管理手機、相片與密碼，不含 `mail`（[官方文件](#官方文件與待確認)）；④本系統的「已驗證」是可靠紀錄：只有 AUT-R57 的信箱 token 驗證成功才會設 `email_verified_at`，migration 不批次標記（AUT-R61）。**啟用條件**：業主租用戶是否放寬使用者自改 `mail`、是否有非 IT 人員可指派信箱，**IT 答覆前不得在正式站啟用**；若 IT 答覆允許自改，須先修改本規格（把（A）取消、一律走（B）或（C））才能啟用；此項列入啟用前檢查（PDP-R48）與 E9 實測。殘餘風險（離職者的信箱重新配發給新同仁，而舊帳號是一般人員）：新同仁會看到前人姓名，按「不是」有出路（上述），見 EIS-Q5。 | 必須 | 微軟安全研究與 NIST SP 800-63C 的帳號預先劫持防護；管理權與專案經理帳號一律輸入原密碼為審查第 2 輪建議，協調者判斷（可推翻）；免密碼路徑為協調者對「系統已驗證且與 AD 信箱相同」的處理（可推翻）；其餘協調者判斷 |
| EIS-R13 | **綁不進去的人要有出路，不能卡死**（DOM-R02：信箱全站唯一，不能另建同信箱帳號）。下列情形不綁定、不建帳，顯示說明「你的帳號需要由管理者處理」加聯絡窗口與錯誤代碼（原因只寫日誌，EIS-R16；**AD 沒有帶信箱**與按「不是」各用自己的說明，見第 6 項與 EIS-R12）：對應帳號是 Admin 身分、已停用或已刪除、多個本機帳號信箱相同、已綁定另一個 `oid`、（B）密碼連續失敗被鎖定、已被改回一般帳號而尚無 Admin 允許、按了「不是」（說明見 EIS-R12）、AD 沒有帶信箱（固定說明見第 6 項）。**沒有待處理清單**，管理者依下列出路處理：（1）**信箱已換人使用**（例如離職者的舊帳號，新同仁繼承信箱，本人按「不是」）：Admin 先停用並刪除舊帳號（DOM-R93 會釋出信箱並保留紀錄），或把舊帳號的信箱更正為正確的信箱；處理後新同仁再登入一次，即被當作新人建帳（得到新 UUID），不會登入前人的帳號；（2）本人忘記密碼且信箱未驗證，或待接受邀請沒有密碼：Admin 在該人員頁按「允許改用公司帳號登入」（ADM-R97）；（3）已停用的帳號要回來：Admin 先啟用，再由本人登入；（4）Admin 身分帳號不併入公司帳號（EIS-R19）；（5）**本人有「不同信箱」的舊帳號**（例如舊帳號用個人信箱建立）：系統比對不到，會當新同仁建一個新帳號，之後兩個帳號並存。要避免，Admin 在**他第一次公司登入前**把舊帳號的信箱更正為公司信箱，再請他登入並走綁定確認；若已多建了空帳號，先刪除空帳號（DOM-R93 釋出信箱），再更正舊帳號信箱，再請他重新登入；（6）**AD 沒有帶信箱**：EIS-R08 不能建帳，**固定顯示「你的公司帳號還沒有信箱，請聯絡公司 IT 補上後再登入」**，不提一般登入（他通常沒有一般帳號，系統管理員也處理不了，要公司 IT 補 `mail`）；他已通過公司登入、這是他自己的資料，沒有洩漏問題；是否改用 UPN 的政策見 EIS-Q2。 | 必須 | DOM-R02、R93；資安專家審查（死角：離職者信箱重新配發）；審查第 1 輪砍除待處理清單，第 2 輪補「不是」與不同信箱的出路；協調者判斷，可推翻 |

### 與申請加入的銜接

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R14 | **公司信箱網域與登入意圖**。已設 `INSPECTFLOW_COMPANY_LOGIN_EMAIL_DOMAINS` 時，申請表單送出（`POST /api/v1/join-requests`，AUT-R79）遇到公司網域信箱且未勾「我沒有公司帳號」，**伺服器**回固定代碼 `join.use_company_login`，不建申請、不寄信（前端不需要事先取得網域清單）；表單據此顯示「用公司帳號登入並繼續」，並呼叫 `POST /api/v1/auth/company-login/intents`（公開、限流）建立**登入意圖**：伺服器暫存（`CompanyLoginState`，10 分鐘、單次、不放瀏覽器儲存）已填的姓名、公司文字、手機、部門、工號與連結 token（驗證連結有效，無效回通用錯誤），回傳 `start` 的位址；意圖編號是不可猜的隨機值並只在該瀏覽器的綁定 Cookie 有效。登入完成後：依 EIS-R10 合併欄位（意圖欄位即「本人這次填的值」）；若意圖帶有效連結，同交易建立一筆 `source=company_login` 的加入申請（AUT-R80），**專案仍須核准、不自動給專案**；**回來時連結剛好失效、額滿，或全站待核准已滿（AUT-R75）**：照常登入（或建帳、綁定），**不建申請**，登入後在歡迎頁或落點頁告知「加入申請沒有送出（連結已失效／名額已滿／目前待核准的人太多），請洽專案經理」，不因此拒絕登入；若同信箱已有待核准的一般申請（尚無帳號可被接管），該申請轉為公司帳號來源並丟棄其密碼雜湊。若這次登入同時需要綁定確認（EIS-R12），意圖隨綁定暫存保留，綁定完成後才建立申請。網域清單是部署設定、屬公開資訊；**不得**以輸入的信箱查詢公司目錄，也不得讓任何公開回應透露某信箱是否存在於公司目錄。 | 必須 | 負責人決定（[申請填公司信箱也帶入 AD 並走 AD 認證](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003954028)，負責人原話是「信箱有跟 AD 資料庫內一樣」）；**以網域判斷是協調者的做法**（網域相同但沒有公司帳號的人也會先被引導，所以有 EIS-R15 的出口），可推翻；資安專家審查（未登入的人輸入信箱就能探測公司通訊錄） |
| EIS-R15 | **「我沒有公司帳號」的出口**。公司網域的信箱未必有公司帳號（派遣、共用信箱、別名網域）。表單提供「我沒有公司帳號」勾選（`no_company_account=true`），改走一般申請流程（`authentication` 的 AUT-R79：確認信、設密碼、標「公司信箱、無公司帳號」提醒，**專案經理與 Admin 照一般規則核准**）；公司登入未設定或中斷時，公司網域信箱同樣照一般外部流程。日後該人以公司帳號登入時，依 EIS-R12 完成綁定確認後併入。別名網域的同仁（信箱不在網域清單但有公司帳號）：首次公司登入若信箱與既有帳號或待核准申請相同，同樣走 EIS-R12／R14。 | 必須 | 協調者判斷（承 EIS-R14），可推翻；資安專家審查（多網域、無公司帳號者永遠登不進） |

### 停用、工作階段與備援

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R16 | **拒絕情形與訊息**。**登入驗證失敗**（授權、權杖、租用戶、來賓、同意、Graph 失敗等，下列原因類別中除 `bind_blocked`、`bind_declined`、`email_missing` 以外者）對使用者顯示同一則通用訊息「無法使用公司帳號登入，請改用一般登入或洽管理者」加一個短錯誤代碼與聯絡窗口，不透露具體原因；**EIS-R13 列出的情形各用自己的說明**（綁不進去：「你的帳號需要由管理者處理」；按「不是」：EIS-R12 的說明頁；AD 沒有帶信箱：「你的公司帳號還沒有信箱，請聯絡公司 IT 補上後再登入」，不提一般登入），因為通用訊息叫人去用一般登入，而這些人通常沒有一般帳號；具體原因類別只寫應用程式日誌（不含個資、權杖、`code`、`state`）：`state_invalid`、`nonce_invalid`、`pkce_failed`、`token_invalid`、`tenant_mismatch`、`guest_blocked`、`acct_missing`、`oid_missing`、`not_assigned`（微軟端錯誤）、`consent_required`、`account_disabled`、`bind_blocked`、`bind_declined`、`email_missing`、`profile_incomplete`、`graph_failed`、`idp_error`。拒絕時不建立登入狀態，並清除暫存列與綁定 Cookie。 | 必須 | AUT-R06 的一致訊息做法；ASVS 認證日誌；協調者判斷 |
| EIS-R17 | **工作階段與停用**：公司登入成功後建立與本機登入相同的伺服器端登入狀態（AUT-R27），期限沿用 AUT-R15（絕對 8 小時、閒置 60 分鐘），**不因公司登入而延長**（取代設計草稿的 12 小時）。本系統停用（`is_active=false`）的人立即不能再登入，既有登入狀態依 AUT-R14 立即失效；公司端停用的帳號不能再通過 Microsoft 登入，已建立的登入狀態最長撐到 8 小時絕對期限（第二段的離職同步才會縮短，EIS-R23）。外部帳號不能以本機密碼登入（AUT-R06）、也沒有本機忘記密碼流程。 | 必須 | AUT-R14、R15、R27、R06；KD-30；協調者判斷 |
| EIS-R18 | **共用手機**：登入一律帶 `prompt=select_account`（只強制挑帳號，**不要求輸入密碼**，所以已登入公司帳號的裝置不一定要重新輸入密碼）；已登入畫面固定顯示目前使用者姓名與「登出／換人」入口（ADM-R50），登出後再按公司登入必定出現挑選帳號畫面。**「一併登出 Microsoft」延後**（審查指出預設勾選會讓在辦公室電腦登出的人連信箱網頁一起被登出）；需要時另行評估。個資告知（個資法第 9 條，資料來自公司目錄）：首次公司登入建立帳號時，在歡迎頁顯示一段由使用單位部署設定提供的告知文字；未設定時只在部署檢查警告、不阻擋登入（是否阻擋待使用單位法務判斷，見[待釐清](#待釐清)）。 | 必須（`select_account`、換人入口）；應（告知警告） | 官方文件（OIDC：`select_account` 只挑帳號）；個資法第 9 條；資安專家審查（共用手機會把紀錄掛錯人）；協調者判斷 |
| EIS-R19 | **備援**：登入頁永遠同時提供「公司同仁：用公司帳號登入」與本機登入表單，公司登入中斷或失敗不影響本機登入。系統應保有**至少兩位**啟用的本機命名 Admin，**這兩位不併入公司帳號**（Admin 身分的帳號不進綁定確認，EIS-R12）；少於兩位時部署檢查顯示警告（Admin 首頁警告延後）。**不提供給一般同仁的備用本機密碼**（會繞過公司的多因素驗證與停用）；公司登入長時間中斷由備援 Admin 處理，個別同仁需要回到本機帳號時，由 Admin 逐人「改回一般帳號」（EIS-R24）。應用程式密碼到期前 30 天起於 Admin 首頁提醒（EIS-R01）。 | 必須（保留本機登入、兩位 Admin 不併入）；應（警告） | 微軟緊急存取帳號建議；協調者判斷（登入頁保留兩種的說法見設計草稿，草稿註明非負責人裁定） |
| EIS-R24 | **Admin 逐人「改回一般帳號」**（人員詳情頁，僅 Admin）：**只要帳號 `auth_source=external` 就顯示，不受公司登入是否啟用影響**（演練環境依 PDP-R50 自動停用、或業主決定不用時，已綁定的人仍要有人能救回）。同交易內清除 `external_source`、`external_id`、`external_synced_at`、`external_provided_fields`、`company_login_allowed_until`，`auth_source` 改回 `local`、**清除 `email_verified_at`**、設定 `external_unbound_at`（當下）、產生一組**一次性臨時密碼**（沿用 AUT-R36、R37 的臨時密碼規則：寫入 `UserPassword`、首次登入必須變更；依 ADM-R15 只顯示一次，不寄信、不進稽核）、登出該帳號全部裝置、作廢未用的郵件 token、寫稽核 `user.external_unbound`（`after` 只記 `sessions_revoked`、`password_issued`、`email_verified_cleared`，不含密碼）。操作須有確認、須輸入原因、就近顯示結果；**確認框須提醒**：綁定時姓名、部門等欄位已被公司帳號的值覆蓋，改回後保留現值，若是綁錯人，請逐欄檢查並改回。**清除「信箱已驗證」的理由**：綁錯人時（例如新同仁接手離職者的信箱），還原後若信箱仍是已驗證，對方再用公司帳號登入按一次「是」或用忘記密碼就又進來；清除後，**之後若要重新綁定，一律由 Admin 先「允許改用公司帳號登入」一次**（`external_unbound_at` 有值者，EIS-R12），與 EIS-R12 的（A）不再矛盾。改回後欄位保留現值、來源改為本機、可編輯。用途：公司登入長時間中斷時個別同仁暫時回到本機帳號；或綁錯帳號時還原。這個動作同時回答「是否提供少數人的臨時本機密碼」：不預先發給任何人，只在需要時由 Admin 逐人處理。 | 必須 | 協調者判斷（審查第 1、2 輪：公司登入中斷時的出路與綁定還原），可推翻；沿用 DOM-R93 的退場清單做法；臨時密碼沿用 AUT-R36、R37 |

### 安全與測試

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R20 | **對外連線與機密**：登入流程只連 `login.microsoftonline.com`（授權、權杖、探索文件、金鑰）與 `graph.microsoft.com`（本人資料），其他一律不連；兩者依 PDP-R36 登記於對外呼叫清單（用途名稱以 `entra.*` 為前綴）並於 Release Notes 與 `release.json` 宣告，連線由**伺服器**發出，伺服器本身須能連出（業主需確認，見 IT 設定說明）。用戶端密碼只存 `.env`；日誌、錯誤回應與稽核不得含密碼、`code`、`state`、PKCE 驗證碼、ID token 或存取權杖。 | 必須 | PDP-R36；docs/release.md「新增對外呼叫檢查」；KD-77 |
| EIS-R21 | **測試不連外**：自動測試以本機假 IdP（自簽金鑰的 OIDC 伺服器替身）驗證全流程，涵蓋 EIS-AC 所列情境，**不得**呼叫 Microsoft。授權端點僅得由測試程式碼注入，正式組態沒有任何可改授權端點、金鑰來源的設定項目；真實租用戶只用於上線前的「待確認」項目實測與驗收。 | 必須 | 測試慣例（PDP-R41 的替身原則）；協調者判斷 |
| EIS-R22 | **子路徑與瀏覽器相容**：重新導向位址、綁定 Cookie 的 `Path`、登入後落點都須在 `INSPECTFLOW_PUBLIC_BASE_URL` 含子路徑時正確；回呼完成後的導向只允許站內相對位址，忽略任何外部傳入的 `next`。 | 必須 | PDP-R39；AUT-R52（登入後導回僅站內） |

### 第二段邊界

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| EIS-R23 | **第二段不在本規格定案，也不排日期**（負責人 2026-12-24 決定有需要才做，[#1089](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005240711)）：通訊錄搜尋（若做，只用不需管理員同意的委派權限 `User.ReadBasic.All`，不用應用程式權限）與離職同步停用（需 `User.Read.All` 並需管理員同意、主機須保存能讀全公司資料的憑證；停用同步必須尊重唯一專案經理守衛 DOM-R67）。無論做不做，硬規則不變：**AD 資料只在本人完成公司登入後帶入**，任何公開或未登入的畫面都不得以輸入的信箱查詢公司目錄。 | 必須（硬規則）；其餘有需要才做 | 負責人 2026-12-24 決定（有需要才做）；硬規則為協調者判斷（採資安專家審查；「逐筆比對」是協調者對負責人追加決定的寫法，若要改回目錄查詢須負責人重新決定） |

## 延後與移出清單

第 1 輪規格審查後砍除或延後的內容，不是消失：下表列出去向，要重做時從這裡接回（編號已退場，不重複使用）。

| 項目 | 原編號 | 處理 | 原因 |
| --- | --- | --- | --- |
| 寄確認信到原信箱完成綁定 | EIS-R12 的寄信方式、AUT-R89、AUT-AC129、`company_login_bind` 用途 token、`bind-mail`／`bind-confirmations` 介面 | 砍除 | 15 與 30 分鐘期限、換裝置、意圖與身分快照三處矛盾難以收斂；忘記密碼者改由 Admin「允許改用公司帳號登入」處理 |
| 待處理公司登入清單與管理者綁定／略過 | EIS-R13 舊清單、`CompanyLoginHold`、ADM-R97 舊內容、`company_login_hold.dismissed`、DOM-R110、DOM-AC127（DOM-R109 的清除要求併入 DOM-R93 的退場清單，同為退場） | 砍除 | 管理者在清單上替別人綁定等於可接管他人帳號；出路改為 Admin 人員頁動作（EIS-R13） |
| 「是否允許綁定既有帳號」開關 | `INSPECTFLOW_COMPANY_LOGIN_BIND_EXISTING`、`BIND_EXISTING` | 砍除 | 關閉後沒有出路，也沒有人會去關 |
| 一併登出 Microsoft | AUT-R87 的 `also_sign_out_microsoft`、AUT-AC127 部分、EIS-R18 部分、EIS-AC16 部分 | 延後 | 預設勾選會連辦公室電腦的信箱網頁一併登出；共用手機的風險已由 `prompt=select_account` 與換人入口處理 |
| Admin 設定頁的公司登入狀態區 | ADM-R100、ADM-AC103 | 延後 | 設定只在 `.env`，狀態可由部署檢查看到；日後需要再加 |
| Admin 首頁多數警告 | ADM-R99 部分 | 延後 | 只保留「應用程式密碼 30 天內到期」與「對應公司找不到」；本機 Admin 少於兩位改為部署檢查警告；待處理清單與告知文字警告隨功能砍除或延後 |
| 獨立的逐欄來源資料表 | `UserFieldSource`、DOM-R105 舊內容 | 簡化 | 改為 `User` 上的 `external_provided_fields` 一個欄位（DOM-R105）；日後需要逐欄時間戳再拆表 |

## 資料

| 實體 | 欄位 | 約束 | 對應 |
| --- | --- | --- | --- |
| `User`（既有） | `auth_source`、`external_source`（`entra`）、`external_id`（`oid`）、`external_synced_at`；新增 `external_provided_fields`（公司帳號目前提供的欄位名稱陣列）、`company_login_allowed_until`（UTC，可空；Admin 按「允許改用公司帳號登入」時設為當下加 24 小時，用掉、逾期、信箱變更或改回一般帳號時清除）與 `external_unbound_at`（UTC，可空；Admin 改回一般帳號的時間，有值表示重新綁定須先有 Admin 允許；綁定完成時清除）（DOM-R105） | 沿用 DOM-R08，`(external_source, external_id)` 組合唯一；永久刪除或改回一般帳號時一併清除 | EIS-R08、R10、R12、R24 |
| `CompanyLoginState`（新，暫存） | `id`、`kind`（`login`／`bind`）、`state_hash`、`nonce`、`code_verifier`、`browser_binding_hash`、`payload`（登入意圖欄位**與**已驗證身分快照，兩者綁定同一列）、`target_user_id`（bind）、`expires_at`、`used_at` | 10 分鐘（login）或 15 分鐘（bind）過期、單次；不得寫入日誌；到期即清除；備份還原後視為過期 | EIS-R04、R12、R14 |

新表預期筆數皆為 0（升級時不帶入資料）。欄位與約束為協調者設計。

## 介面

| 類型 | 介面 | 說明 | 權限 |
| --- | --- | --- | --- |
| `GET` | `/api/v1/auth/company-login/start?intent=` | 產生 `state`／`nonce`／PKCE，設綁定 Cookie，302 到 Microsoft；未啟用 404 | 公開，限流 |
| `GET` | `/api/v1/auth/company-login/callback` | 驗證、建立或更新人員、建立登入狀態並 302；成功與失敗都 `no-referrer`、`no-store` | 公開（`state` 驗證） |
| `POST` | `/api/v1/auth/company-login/intents` | 本體 `{join_token?, name?, company_text?, phone?, department?, employee_no?}`，回 `{start_url}`；連結無效回通用錯誤 | 公開，限流 |
| `GET` | `/api/v1/auth/company-login/bind` | 回綁定確認所需提示：姓名、公司、情形（`confirm`＝按「是」／`password`＝輸入原密碼），不含信箱；無有效暫存回 404 | 綁定 Cookie |
| `POST` | `/api/v1/auth/company-login/bind` | 情形 `confirm`：`{confirm: true}`；情形 `password`：`{password}`。成功完成 EIS-R12 並建立登入狀態；失敗回一致 401 | 綁定 Cookie；密碼情形與 AUT-R28 共用鎖定 |
| `POST` | `/api/v1/users/{id}/company-login-allowances` | Admin 允許該帳號改用公司帳號登入一次（EIS-R12 的 C）；`{reason}`；回到期時間 | 僅 Admin；稽核 `user.company_login_allowed` |
| `POST` | `/api/v1/users/{id}/revert-to-local` | Admin 改回一般帳號（EIS-R24）；`{reason}`；回一次性臨時密碼（只此一次） | 僅 Admin；稽核 `user.external_unbound` |
| `GET` | `/api/v1/deployment/profile` | 新增公開旗標 `auth.company_login_enabled`（EIS-R03） | 公開 |

## 驗收條件

| 編號 | Given | When | Then | 對應需求 |
| --- | --- | --- | --- | --- |
| EIS-AC01 | 三個 `INSPECTFLOW_ENTRA_*` 全空（含**只設公開網址、郵件開啟**）、只設其中一或兩個、三個齊備但缺公開網址（郵件模式 `off`）、四項全設；起停與 profile | 啟動、呼叫各 `company-login` 路由、讀 profile | 全空：**正常啟動**、404、無按鈕、`auth.company_login_enabled=false`（只設公開網址的現有站台升級後照常運作）；三個之中只設部分或缺公開網址：啟動拒絕並指出缺哪個變數且不含任何值；四項全設：旗標 `true`；profile 不含租用戶／用戶端編號與網域；機密不出現在任何回應與日誌 | EIS-R01、R03 |
| EIS-AC02 | 假 IdP；正常與各種錯誤參數 | 走 `start` 與 `callback` | `state`、`nonce`、PKCE 正確才通過；`state` 單次、過期、缺綁定 Cookie、被替換都拒絕；授權請求含 `prompt=select_account`、`code_challenge_method=S256`、`response_mode=query`、無 `offline_access`；重新導向位址由公開基底（含子路徑）組成；綁定 Cookie 為 Lax | EIS-R04、R22 |
| EIS-AC03 | 帶 `Sec-Fetch-Site: cross-site` 的 `GET` 回呼與 `POST` 回呼 | 呼叫回呼 | `GET` 正常處理且不要求 AUT-R56 例外；跨站 `POST` 仍被 AUT-R56 拒絕；回應含 `Referrer-Policy: no-referrer`、`Cache-Control: no-store`；日誌無 `code`、`state` | EIS-R05 |
| EIS-AC04 | 假 IdP 回傳簽章錯、`iss` 錯、`aud` 錯、過期、`nonce` 錯、`tid` 不符、缺 `oid`、`acct=1`、缺 `acct` | 各登入一次 | 全部拒絕、不建立登入狀態、不建帳，使用者看到同一則通用訊息與錯誤代碼，日誌有各自原因類別且無個資 | EIS-R06、R16 |
| EIS-AC05 | 假 Graph 回傳完整資料、缺 `displayName`、缺信箱、選填欄位讀不到、呼叫逾時 | 首次登入 | 完整資料建帳；缺信箱拒絕且不建帳，**固定顯示「你的公司帳號還沒有信箱，請聯絡公司 IT 補上後再登入」**（不提一般登入、日誌記 `email_missing`）；（也沒有自填姓名時的）缺姓名拒絕且不建帳；選填欄位讀不到只留空；逾時拒絕並顯示 EIS-R16 通用訊息；權杖不被寫入資料庫、日誌或 Cookie；呼叫只用 `User.Read` 與 `$select` 所列欄位 | EIS-R07、R08、R13、R16 |
| EIS-AC06 | 第一次以新 `oid` 登入、信箱無對應帳號 | 登入 | 建立 `auth_source=external` 的帳號、`email_verified_at` 為當下、無 `UserPassword`、無管理權與專案；`created_by`／`updated_by` 為自己的 UUID；落在 `/welcome` 並顯示個資告知（有設定時）；稽核一筆 `user.created` | EIS-R08、R18 |
| EIS-AC07 | UPN 含特殊字元、數字開頭、過短、與既有帳號名稱或保留字相同 | 首次登入 | 產生的帳號名稱符合 DOM-R45、全站唯一；不使用工號；可重複登入沿用同一帳號 | EIS-R09 |
| EIS-AC08 | 逐欄矩陣：AD 有／無 × 本人這次填的有／無 × 系統既有舊值有／無（各欄位，涵蓋首次登入、綁定、申請送出後改用公司登入、刷新） | 登入 | 結果符合結果表與順序（AD → 本人這次填的 → 既有舊值 → 空）：AD 有值用 AD 並唯讀「由公司帳號提供」；本人這次填的不覆蓋 AD、可覆蓋系統舊值；刷新時沒有「這次填的」；公司、角色、管理權、專案不被任何值決定；職稱不匯入 | EIS-R10 |
| EIS-AC09 | 已有帳號：AD 之後補上或清空某欄位；AD 把信箱換成**另一個帳號正在使用**的信箱；AD 換成沒人使用的信箱 | 再次登入 | 補上：以 AD 覆蓋並寫稽核、欄位轉唯讀；清空：保留系統內現有值、來源轉本機、可編輯，不寫「被清空」覆蓋；信箱衝突：保留原信箱、照常登入、其他欄位照常更新、事件記 `email_kept=true` 且日誌有一則、不含信箱；沒人使用：更新信箱並設 `email_verified_at` 為當下 | EIS-R10 |
| EIS-AC10 | 設定公司存在、設定公司不存在、未設定；**先登入後補設定**：公司晚一步改對；**綁定既有帳號**（原本無公司或選錯公司） | 首次登入、再次登入、綁定 | 存在：`company_id` 正確、部門／工號／地點依 EIS-R10 保存；不存在或未設定：`company_id` 保持原狀、三欄不保存且 Admin 首頁警告；公司設定補好後下次登入即補齊；綁定後公司以設定公司為準、被改變時原部門／工號／地點先清空再補入；外部帳號的公司不可人工改 | EIS-R11 |
| EIS-AC11 | 同信箱本機帳號：信箱已驗證的一般帳號；信箱未驗證；有人員管理等任一管理權的帳號；任一專案的專案經理；待接受邀請（無密碼）；AD 沒帶信箱；AD 信箱與任何帳號都不同 | 公司登入後走綁定確認：按「是」、輸入正確／錯誤密碼、按「不是」；Admin 允許一次後再登入 | 不憑信箱自動併入；**只有**信箱已驗證、無管理權、不是專案經理的一般帳號出現「這是你原本的帳號嗎？」，按「是」即綁定、不要密碼；未驗證、有管理權、專案經理三類**一律輸入原密碼**，錯誤回一致 401 且共用鎖定；忘記密碼與待接受邀請：非 Admin 不能自行綁定，Admin 允許一次（24 小時、單次、信箱須相同）後本人可按「是」；綁定同交易完成：UUID 不變、本機密碼刪除、`account_activation=ready`、`email_verified_at` 為綁定當下、全部裝置登出、未用 token 與待確認信箱與邀請作廢、通知寄到原信箱、稽核 `user.external_bound`；意圖與身分快照都保留；人員管理者不能替別人綁；**AD 沒帶信箱或與任何帳號都不同：不進確認頁**（沒帶信箱拒絕建帳並顯示說明，不同則當新同仁建帳）；**按「不是」**：不綁定、不建帳、不登入前人帳號，顯示「請聯絡系統管理員」與聯絡窗口及管理者要做什麼，日誌 `bind_declined` | EIS-R12 |
| EIS-AC12 | 同信箱帳號為 Admin、已停用、已刪除、已綁其他 `oid`、多個同信箱；密碼情形連續失敗被鎖；離職者舊帳號占用信箱（新同仁按「不是」）；本人舊帳號用不同信箱；已被改回一般帳號而無允許 | 公司登入 | 不綁定不建帳（不同信箱的舊帳號例外：視為新同仁建新帳）；顯示通用說明、聯絡窗口與錯誤代碼；原因只在日誌；沒有待處理清單；依 EIS-R13 的出路處理：Admin 刪除或更正舊帳號後新同仁再登入即建新帳（得到新 UUID）；先更正舊帳號信箱再登入即走綁定確認；已多建空帳號先刪除；Admin 允許一次；停用者先啟用 | EIS-R13 |
| EIS-AC13 | 申請表單輸入公司網域信箱（未勾「我沒有公司帳號」），已填其他欄位；連結有效與無效 | 送出申請（伺服器回 `join.use_company_login`）、建登入意圖、登入、回來 | 欄位保留並隨意圖帶到登入後；意圖 10 分鐘、單次、只在該瀏覽器有效；登入後依 EIS-R10 合併欄位並建立 `source=company_login` 申請，專案仍須核准；連結回來時失效、額滿或全站待核准已滿：照常登入、不建申請並告知；同信箱待核准的一般申請轉為公司帳號來源並丟棄密碼雜湊；回應不透露信箱是否在公司目錄 | EIS-R14 |
| EIS-AC14 | 公司網域信箱的人沒有公司帳號；公司登入未設定／中斷；別名網域同仁；已在專案中的人再申請 | 按「我沒有公司帳號」、申請、日後公司登入 | 改走一般申請，專案經理與 Admin 可核准（人員管理權不含）；未設定與中斷時同樣走一般流程；日後公司登入依綁定確認併入；別名網域同仁走綁定確認 | EIS-R15 |
| EIS-AC15 | 登入狀態期限邊界；本系統停用者、公司端停用者；外部帳號嘗試本機登入與忘記密碼 | 登入並等待、停用後再登入 | 期限為 8 小時／60 分鐘不因公司登入延長；系統停用立即失效；停用者不能登入；外部帳號本機登入回一致 401，沒有本機忘記密碼流程 | EIS-R17 |
| EIS-AC16 | 共用手機：甲登入後登出 | 乙按公司登入 | 一律出現挑選帳號；不要求重新輸入密碼只挑帳號；畫面固定顯示目前使用者姓名與換人入口；沒有「一併登出 Microsoft」選項（延後） | EIS-R18 |
| EIS-AC17 | 公司登入中斷（假 IdP 逾時）、本機 Admin 少於兩位；應用程式密碼 30 天內到期 | 登入頁、部署檢查、Admin 首頁 | 本機登入不受影響；少於兩位本機 Admin 時部署檢查警告；兩位本機 Admin 不進綁定確認；密碼到期前 30 天起 Admin 首頁有提醒 | EIS-R19、R01 |
| EIS-AC18 | 組態與測試程式；前端建置 | 檢查對外請求、測試是否連外、設定項目 | 只連 `login.microsoftonline.com` 與 `graph.microsoft.com` 且已登記宣告；自動測試以假 IdP 完成、零次呼叫 Microsoft；正式組態沒有可改授權端點的設定 | EIS-R20、R21 |
| EIS-AC19 | `INSPECTFLOW_PUBLIC_BASE_URL` 含子路徑；外部傳入 `next` | 完整登入流程 | 重新導向位址、Cookie `Path`、落點在子路徑下正確；外部 `next` 被忽略，只導站內位址 | EIS-R22 |
| EIS-AC20 | 任何未登入的畫面與 API | 嘗試以輸入的信箱查詢公司目錄或其資料 | 不存在這樣的入口；公開回應不因信箱是否在公司目錄而不同 | EIS-R14、R23 |
| EIS-AC21 | 外部帳號、Admin 操作「改回一般帳號」（公司登入已啟用與**未啟用**兩種環境）；非 Admin 操作；本機帳號 | 執行並再登入 | 僅 Admin 可執行且對象為外部帳號，未啟用時按鈕照樣顯示；同交易清除外部識別與欄位來源、`auth_source=local`、**`email_verified_at` 清空**、`external_unbound_at` 設值、發一次性臨時密碼（只顯示一次，不進稽核與日誌）、全部裝置登出；確認框提醒逐欄檢查；首次登入必須改密碼；欄位保留現值並轉本機可編輯；稽核 `user.external_unbound`；改回後再用公司帳號登入：不出現「是」按鈕、顯示 EIS-R13 說明，Admin 先「允許一次」後才可綁定；不具權限回 403 | EIS-R24、R12 |
| EIS-AC22 | 回呼網址含 `code`、`state`；啟動時以預設設定啟動的伺服器 | 走完登入並檢視 access log 與應用程式日誌 | 回呼路徑的查詢字串在應用程式端被遮蔽；日誌與錯誤追蹤沒有 `code`、`state`；（先決條件：[#1245](https://github.com/speko-tw/inspect-flow/issues/1245) 讓正式環境真的輸出認證日誌，否則本條與 EIS-R16 的原因類別無處可驗） | EIS-R05、R16、R20 |

## 待釐清

- **EIS-Q1：業主 IT 的前置條件**（上線前須取得，不擋規格）：應用程式註冊與租用戶同意由 IT 辦理；伺服器本身能否連出 `login.microsoftonline.com` 與 `graph.microsoft.com`；對外寄信（含寄給 Gmail 等外部網域）是否允許；公司信箱網域清單（含別名與子公司網域）；AD 的部門、工號、電話欄位填寫情況；是否已對公司帳號強制多因素驗證。清單與設定步驟見 [`company-login-setup.md`](../../deployment/company-login-setup.md)。
- **EIS-Q2：官方文件待確認項目**（見[官方文件與待確認](#官方文件與待確認)）：`acct` 宣告是否出現、`User.Read` 能否讀到部門與工號等欄位、`mail` 為空時改用 UPN 的政策、租用戶是否允許使用者自改 `mail`（影響 EIS-R12 的免密碼路徑）、改用憑證、金鑰輪替細節。上線前以測試租用戶實測（E9）。
- **EIS-Q3：個資告知是否阻擋登入**：EIS-R18 目前只警告、不阻擋（員工資料來自公司自己的目錄），是否須比照申請加入「未設定不可開啟」由使用單位法務判斷。
- **EIS-Q4：仍待負責人決定的事項**：（a）上線後是否在一段期間後停用公司網域信箱的本機密碼。**已決定、不列需求**：公司端沒有值的欄位可由本人自填補位（負責人 2026-12-24 規則涵蓋，姓名與工號也一樣，AD 有值的仍以 AD 為準）；是否提供少數人的臨時本機密碼：不預先發給任何人，由 Admin 逐人「改回一般帳號」（EIS-R24）；通訊錄搜尋與離職同步有需要才做、不排日期；密碼規則與管理者多因素驗證維持現行（最短 8 字元、不加黑名單、不做管理者多因素），日後需符合規範時再議（[#1089](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005240711)，見 AUT-Q9）。
- **EIS-Q5：離職者信箱重新配發**的殘餘風險：離職者已驗證信箱被重新配發給新同仁時，舊帳號若是**一般人員**，新同仁會在確認頁看到前人姓名，按「不是」即停在說明頁，由 Admin 停用／刪除舊帳號或更正其信箱（EIS-R13 第 1 項）；舊帳號若有**管理權或是專案經理**，一律要輸入原密碼，新同仁無法繞過。**不再把「通知寄原信箱」當成這個情況的緩解**：它會寄給接手信箱的新同仁自己。離職同步不排日期，所以離職時請 Admin 先停用或刪除舊帳號。**非完全確定**的部分：業主租用戶是否允許使用者自改 `mail`、是否有非 IT 人員可指派信箱；IT 答覆前不得在正式站啟用（EIS-R12 的啟用條件）。

## 官方文件與待確認

Microsoft 行為以下列官方文件為準（本規格撰寫時查閱）；其他細節不在此宣稱。

| 主題 | 官方文件 | 本規格採用的結論 | 待確認 |
| --- | --- | --- | --- |
| ID token 宣告 | https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference | `oid` 在租用戶內不可變，適合認人；`sub` 每個應用程式不同；`tid` 為租用戶；`email`、`preferred_username`、`name` 可變且不保證存在，不可用於身分或授權；須驗 `aud`、`iss`、`nonce` | — |
| 授權碼流程 | https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow | 建議所有用戶端用 PKCE（含機密用戶端）；`state` 建議使用且不放敏感資料；授權碼約 1 分鐘有效；機密用戶端用用戶端密碼，微軟建議憑證；`response_mode` 預設 `query`；沒有 `offline_access` 不發 refresh token | 憑證取代密碼是否採用 |
| OIDC 與探索文件 | https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc | 以探索文件的 `jwks_uri` 驗簽章；`prompt=select_account` 只挑帳號；登出須同時清本機並導向登出端點 | 登出端點與回登入頁位址的註冊細節；金鑰輪替與快取策略細節 |
| Graph 取得使用者 | https://learn.microsoft.com/en-us/graph/api/user-get | 讀自己資料最小委派權限為 `User.Read`；預設屬性含 `displayName`、`mail`、`jobTitle`、`mobilePhone`、`officeLocation`、`businessPhones`、`userPrincipalName`；其他屬性（如 `department`、`employeeId`）須 `$select` | `User.Read` 下能否讀到部門、工號；`mail` 為空時的政策 |
| 信箱來源與可信度（EIS-R12） | https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference 、https://learn.microsoft.com/en-us/entra/fundamentals/users-default-permissions 、https://learn.microsoft.com/en-us/graph/api/user-update | ID token 的 `email` 宣告不保證正確、可變，不得用於授權，故改用 Graph `/me` 的 `mail` 並以不可變的 `oid` 認人；Entra 預設權限下成員只能自行管理手機、相片與密碼，不含 `mail`；同步自地端的帳號，可更新的屬性取決於權威來源 | 業主租用戶是否放寬使用者自改 `mail`、`mail` 是否由 IT 以外的人指派 |
| 選用宣告 `acct` | https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference 與 https://learn.microsoft.com/en-gb/security/zero-trust/develop/zero-trust-token-customization | `acct` 0＝成員、1＝來賓，須在應用程式註冊加為選用宣告才會出現；缺值時依本規格一律拒絕 | 我們的 ID token 是否確實帶 `acct` |
| 同意與指派 | https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/user-admin-consent-overview 、https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent 、https://learn.microsoft.com/en-us/troubleshoot/entra/entra-id/app-integration/troubleshoot-consent-issues | 設定「需要指派」時使用者無法自行同意，須管理員同意，且只有被指派的人與群組可登入；本規格預設**不**限制特定群組（群組指派需 P1／P2 授權，授權需求未能確認） | 租用戶是否限制使用者同意；是否採指派 |
| 應用程式與權限 | https://learn.microsoft.com/en-us/entra/identity-platform/permissions-consent-overview 、https://learn.microsoft.com/en-us/entra/identity-platform/scopes-oidc 、https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/assign-user-or-group-access-portal | 範圍 `openid profile email User.Read` | — |
| 條件式存取與多因素 | https://learn.microsoft.com/en-us/entra/identity/conditional-access/overview | 多因素由公司端強制，本系統不重複 | 業主是否已強制 |

## 變更紀錄

- 範圍變更（負責人指示，[#1244](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003922734)，2026-12-24）：新增規格 `external-identity-sync`（EIS-R01～R24、EIS-AC01～AC22）；Microsoft 單一租用戶登入、首次登入自動建帳、預設沒有專案與管理權；規格索引由「延後」改為草稿；改寫 KD-20、KD-30、KD-17、KD-46 的相關敘述並新增 KD-83。
- 範圍變更（負責人指示，2026-12-24）：申請填公司信箱改走公司帳號登入並帶入 AD 資料（EIS-R14、R15；[決定](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003954028)）；額外填寫欄位當更新資料、AD 有值的以 AD 為準（EIS-R10 與結果表；[決定](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003973069)）；KD-17「同步不覆蓋」依此調整。
- 協調者判斷（可推翻）：以「綁定確認」取代信箱相符自動併入；工作階段維持 8 小時；擋來賓（`acct`）；`prompt=select_account` 與換人入口；逐欄來源記錄（`User` 上的一個欄位）；設定變數名稱；個資告知僅警告；第二段畫邊界；以網域辨識公司信箱；Admin 的「允許改用公司帳號登入」與「改回一般帳號」。依據：帳號與資安專家審查；與負責人決定衝突處不自行改，列於 PR 說明。
- PR 審查修正（第 1 輪，協調者判斷，可推翻）：欄位合併順序統一為 AD → 本人這次填的 → 系統舊值 → 空（對「額外填寫的欄位就當更新的資料（但 AD 有的仍以 AD 為準）」的解讀）；砍除寄信確認綁定、待處理清單（`CompanyLoginHold`）、`BIND_EXISTING`、一併登出 Microsoft、設定頁狀態區（見[延後與移出清單](#延後與移出清單)）；綁定改為本人按「是」（信箱已驗證且與 AD 的 `mail` 相同）或輸入原密碼，忘記密碼由 Admin 允許一次；公司與部門／工號／地點每次登入校正；AD 換信箱衝突處理；`INSPECTFLOW_PUBLIC_BASE_URL` 列為第四個必要設定；回呼查詢字串由程式遮蔽；新增 EIS-R24、EIS-AC21～AC22；負責人決定的出處標示改為只標確有留言者。
- PR 審查修正（第 2 輪，協調者判斷，可推翻）：啟用判斷只看三個 `INSPECTFLOW_ENTRA_*`，只設公開網址的站台正常啟動（EIS-R01、EIS-AC01）；「改回一般帳號」不受啟用影響、清除信箱已驗證並記 `external_unbound_at`，重新綁定須 Admin 允許（EIS-R24、R12）；有管理權或專案經理的帳號一律輸入原密碼，按「是」只給其餘信箱已驗證的一般帳號（EIS-R12）；確認頁只在信箱相同時出現，按「不是」與不同信箱的舊帳號有出路（EIS-R13）；綁定交易補 `account_activation=ready` 與 `email_verified_at`（EIS-R12、DOM-R108）；IT 答覆信箱可否自改前不得在正式站啟用（EIS-R12、PDP-R48）；`employee_no` 衝突改為寫日誌。
- PR 審查修正（第 3 輪，協調者判斷，可推翻）：AD 沒有帶信箱固定顯示「你的公司帳號還沒有信箱，請聯絡公司 IT 補上後再登入」，通用訊息只用於登入驗證失敗，EIS-R13 各情形用各自的說明（EIS-R08、R13、R16、決策表第 5 列、EIS-AC05）；「任一專案的專案經理」含進行中、已結案與已封存的專案（EIS-R12）；Admin 身分帳號不顯示「允許改用公司帳號登入」（ADM-R97）；公司登入回來時連結失效、額滿或全站待核准已滿，照常登入、不建申請並告知（EIS-R14、EIS-AC13）。
- 跨規格預留（#1244）：本 PR 新增 AUT-R85～R94、AUT-AC125～AC134、AUT-Q9、DOM-R105～R112、DOM-AC119～AC130、ALG-R44～R47、ALG-AC47～AC50、ADM-R97～R101、ADM-AC100～AC104、PDP-R46～R52、PDP-AC42～AC47、KD-83（EIS 本身為 EIS-R01～R24、EIS-AC01～AC22）；#1214（另一個 PR）使用 AUT-R65～R84、AUT-AC99～AC124、DOM-R99～R101、DOM-AC113～AC115、ADM-R89～R94、ADM-AC90～AC96、ALG-R41～R43、ALG-AC44～AC46、PDP-R43～R45、PDP-AC39～AC41、KD-82，編號區段已劃開。本規格引用 #1214 的 AUT-R79～R81 時為預留編號。
