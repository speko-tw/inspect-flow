# 公司帳號登入設定說明（給公司 IT）

> 草稿，隨 [#1244](https://github.com/speko-tw/inspect-flow/issues/1244) 的規格先行；實作完成並於測試租用戶實測後定稿。標示「待確認」的項目尚未在實際租用戶驗證，請 IT 照做時一併回報結果。本文件的網址以示範站 `https://inspect.example.test` 為例，正式站請換成實際網址。**任何密碼、金鑰都不要寫進本文件、issue 或通訊軟體群組。**

## 1. 這個設定在做什麼

InspectFlow 提供「公司同仁：用公司帳號登入」。同仁用 Microsoft 帳號登入後，系統自動建立他的人員資料（姓名、信箱、部門、工號、電話），**預設沒有任何專案與權限**，之後由專案經理或管理者開通。

- 只收**這一個租用戶**的成員，來賓帳號會被擋下。
- 系統只讀取登入者**本人**的基本資料，不讀別人的資料、不寫入任何資料、不保存 Microsoft 的存取權杖。
- 密碼不經過 InspectFlow。多因素驗證、停用離職帳號由公司端控制。

## 2. 請先回答的問題

| 編號 | 問題 | 為什麼要問 |
| --- | --- | --- |
| 1 | InspectFlow 的**伺服器本身**能否連出 `login.microsoftonline.com` 與 `graph.microsoft.com`（HTTPS）？ | 授權碼與個人資料由伺服器向 Microsoft 換取，不是員工的瀏覽器 |
| 2 | 員工的瀏覽器能否開啟 InspectFlow 的 HTTPS 網址（內網即可，不必對外公開）？ | 登入後 Microsoft 會把瀏覽器導回 InspectFlow |
| 3 | 伺服器對外寄信是否允許？寄給外部網域（例如 Gmail）是否允許？ | 外部廠商申請加入需要收確認信；Microsoft 365 的 Direct Send 不能寄給外部收件者，SMTP relay 可以（[官方說明](https://learn.microsoft.com/en-us/exchange/mail-flow-best-practices/how-to-set-up-a-multifunction-device-or-application-to-send-email-using-microsoft-365-or-office-365)） |
| 4 | 公司信箱網域有哪些（含別名網域與子公司網域）？ | 申請表單遇到這些網域的信箱，會引導用公司帳號登入 |
| 5 | AD 的部門、工號、手機、辦公室欄位大多有填嗎？ | 沒填的欄位會留空，由本人或管理者補 |
| 6 | 公司帳號是否已強制多因素驗證？ | 本系統不重複做公司帳號的多因素，請 IT 以書面確認 |
| 7 | 是否有其他租用戶（子公司）的同仁也要登入？ | 第一段只支援單一租用戶 |
| 8 | 使用者能否自行修改自己的「電子郵件（mail）」屬性？信箱是否只由 IT 指派？離職者的信箱會不會重新配發給新同仁？ | 系統用「公司帳號的信箱」比對既有帳號；Entra 預設不讓一般使用者改 `mail`。**在您答覆前，我們不會在正式站啟用**；若貴公司允許使用者自改信箱，我們須先修改規格再啟用（[官方說明](https://learn.microsoft.com/en-us/entra/fundamentals/users-default-permissions)）。另請避免多人共用同一組公司帳號，否則紀錄會分不出是誰 |

## 3. 設定步驟（Microsoft Entra 管理中心）

1. **註冊應用程式**：應用程式註冊 → 新增註冊。名稱 `InspectFlow`；支援的帳戶類型選「僅此組織目錄中的帳戶（單一租用戶）」；重新導向 URI 平台選 **Web**，填
   `https://inspect.example.test/api/v1/auth/company-login/callback`（若系統部署在子路徑，如 `https://example.test/inspectflow`，則為 `https://example.test/inspectflow/api/v1/auth/company-login/callback`）。
2. **記下兩個編號**：總覽頁的「應用程式（用戶端）識別碼」與「目錄（租用戶）識別碼」。兩者不是機密，但請只交給負責部署的人。
3. **建立用戶端密碼**：憑證與祕密 → 新增用戶端密碼，到期時間請選 24 個月以內，**建立後立刻複製「值」**（只顯示一次），透過安全管道交給部署人員，並把**到期日**告訴他（系統會在到期前 30 天提醒）。微軟建議用憑證取代密碼；是否支援憑證登入「待確認」。
4. **API 權限**：新增 Microsoft Graph 的**委派**權限 `User.Read`（預設已有）；另需 `openid`、`profile`、`email`。**不需要任何應用程式權限**，也不需要讀取全部使用者。若租用戶不允許使用者自行同意，請按「授與管理員同意」。
5. **選用宣告**：權杖設定 → 新增選用宣告 → 權杖類型選 **識別碼（ID）** → 勾選 `acct`（用來分辨成員與來賓，系統用它擋掉來賓帳號）。`acct` 是否確實出現在權杖中「待確認」，實測時請回報。
6. **企業應用程式設定**：企業應用程式 → InspectFlow → 屬性。「需要指派」請維持**否**（全公司成員都可登入；登入後沒有任何專案資料，不開放權限）。若貴公司要限制可登入的人，請先與我們討論：設為「是」時使用者無法自行同意，須管理員同意，且只有被指派的人與群組可登入；群組指派需要 P1／P2 授權（授權需求我們未能確認）。
7. **交付給部署人員的資料**：租用戶識別碼、用戶端識別碼、用戶端密碼與到期日、第 2 節問題 4 的網域清單，以及 InspectFlow 內與租用戶對應的公司名稱。部署人員只會把它們放進主機的 `.env`（連同系統對外的公開網址 `INSPECTFLOW_PUBLIC_BASE_URL`；三個 Entra 變數全空代表不啟用，任一有值則四項缺一不能啟動，公開網址若已為郵件功能設好就不必重複），不會進程式碼或文件。
8. **反向代理的日誌設定**（部署人員處理）：登入回呼網址 `…/api/v1/auth/company-login/callback` 的查詢字串含一次性授權碼，代理的 access log 不得記錄該查詢字串（只記路徑）；應用程式端也會遮蔽，兩邊都要做。

## 4. 驗證

1. 用一位**測試同仁帳號**在登入頁按「公司同仁：用公司帳號登入」。預期：到 Microsoft 登入，回來後進入歡迎頁，人員資料已帶入姓名、信箱與有填的部門、工號、電話。
2. 用一個**來賓帳號**嘗試登入。預期：被拒絕並顯示通用訊息。
3. 在 Entra 停用該測試帳號後再登入。預期：不能登入。
4. 檢查代理與應用程式的日誌：完成一次登入後，日誌中找不到回呼網址的查詢字串（`code=`、`state=`）。
5. 請把第 3 節標示「待確認」的項目（`acct`、`User.Read` 能否讀到部門與工號）與第 2 節問題 8 的結果回報給我們。

## 5. 上線後須知

- 公司端停用的帳號不能再登入，但已登入的人最長可再用 8 小時（系統登入狀態期限）；本系統內停用則立即失效。
- 用戶端密碼到期前請先建立新密碼並交給部署人員更換，再作廢舊密碼。
- 系統至少保留兩位**不併入公司帳號**的本機管理員，公司登入中斷時由他們處理；個別同仁需要暫時回到一般帳號時，管理員可在人員頁逐人「改回一般帳號」。
- 本機已有帳號、信箱相同的同仁，第一次用公司帳號登入時，系統會問「這是你原本的帳號嗎？」，按「是」即合併；信箱沒在系統驗證過的人要輸入原密碼；忘記密碼者由管理員在人員頁先允許一次。
- 公司帳號有值的欄位在系統內唯讀；沒有值的欄位（部門、工號、地點等）由本人或管理者補，不會被同步清空。

## 6. 官方文件

- 授權碼流程與 PKCE：https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow
- ID token 宣告：https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference
- 選用宣告（`acct`）：https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference
- Graph 取得使用者：https://learn.microsoft.com/en-us/graph/api/user-get
- 同意與指派：https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/user-admin-consent-overview
