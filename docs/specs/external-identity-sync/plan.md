# 外部身分同步（external-identity-sync）：實作計畫

**規格**：[spec.md](spec.md)

計畫記錄「為什麼這樣拆」。實作中發現更好的拆法就直接更新本檔（屬於「計畫調整」）；進度看 issue，不在這裡打勾。本計畫只拆**第一段**（公司帳號登入，[#1244](https://github.com/speko-tw/inspect-flow/issues/1244)）；第二段（通訊錄搜尋、離職同步）負責人 2026-12-24 決定有需要才做、不排日期，不拆任務。

每個任務的實際來源檔、migration 與測試分工，由各任務開工時依當下 `main` 補入，不在此猜測路徑；重大畫面先走[原型與試用關卡](../README.md#ui-prototype-gate)。任務拆分與依賴為協調者判斷，可推翻。

## 任務

| 任務 | 內容 | 規格／驗收 | 前置 |
| --- | --- | --- | --- |
| E1 | 資料表與 migration：暫存表 `CompanyLoginState`、`User.external_provided_fields`、`User.company_login_allowed_until`、`User.external_unbound_at`、`AuthSession.login_method`；一支 migration | EIS 資料表、DOM-R105／DOM-AC119 | — |
| E2 | 部署設定與檢查：環境變數解析與啟動驗證（啟用只看三個 `INSPECTFLOW_ENTRA_*`，任一有值才要求四項齊備；只設公開網址須正常啟動）、`validate_deployment_config`、公開 profile 旗標、`.env.example` | EIS-R01～R03、PDP-R46～R47／EIS-AC01、PDP-AC42～AC43 | E1 |
| E3 | OIDC 核心與假 IdP：`start`／`callback`、`state`／`nonce`／PKCE、ID token 驗證、Graph 讀取、拒絕情形與日誌；**應用程式端遮蔽回呼查詢字串**；假 IdP 測試工具 | EIS-R04～R07、R16、R20～R22／EIS-AC02～AC05、AC18、AC19、AC22 | E1、E2；**[#1245](https://github.com/speko-tw/inspect-flow/issues/1245)（正式環境輸出認證日誌，EIS-R16 的原因類別與 EIS-AC22 才驗得到）** |
| E4 | 建帳與逐欄合併：帳號名稱產生、欄位對照、`external_provided_fields`、每次登入校正公司、AD 補值與變空、AD 換信箱衝突、稽核、`user.created` 與 `user.external_synced`、公司登入本人上下文 | EIS-R08～R11／EIS-AC06～AC10、DOM-R105～R108、R111～R112、ALG-R44～R46／DOM-AC121～AC123、AC125、AC128、ALG-AC47～AC49 | E3 |
| E5 | 綁定確認與 Admin 動作：既有帳號綁定（按「是」與輸入原密碼兩種情形）、綁定後效果、Admin 的「允許改用公司帳號登入」與「改回一般帳號」、不能綁定時的出路說明 | EIS-R12、R13、R24／EIS-AC11、AC12、AC21、AUT-R88、DOM-R108、DOM-AC124、AC130、AC131、ALG-R44 | E4 |
| E6 | 登入端與管理畫面：登入頁按鈕、錯誤導向、綁定確認頁、歡迎頁與個資告知、人員詳情唯讀標示與本人補欄位、Admin 人員頁兩個動作、Admin 首頁兩則警告 | AUT-R85～R88、R91～R92、ADM-R97～R99、R101／AUT-AC125～AC128、AC131～AC132、AC135、ADM-AC100～AC102、AC104 | E4、E5（畫面可先用假資料開工，但先過原型關卡） |
| E7 | 公司登入完成後的整合任務，與申請加入銜接：登入意圖、公司網域辨識、「我沒有公司帳號」出口、公司帳號來源的加入申請（與 #1214 的 J10 同步） | EIS-R14～R15／EIS-AC13～AC14、AC20；#1214 的 AUT-R79～R81 | E4、E5，且 #1214 的 J5、J6 完成 |
| E8 | 文件與發版：`docs/deployment/company-login-setup.md` 定稿、使用手冊、Q&A、DEMO（假 IdP 或預建帳號）、對外呼叫與稽核事件宣告、`release/*.json` | AUT-R94、PDP-R48～R51／AUT-AC134、PDP-AC44～AC47 | 隨各任務，最後收斂 |
| E9 | 測試租用戶實測：`acct` 宣告、`User.Read` 能否讀到部門與工號等欄位、`mail` 為空的處理、**租用戶是否允許使用者自改 `mail`（決定 EIS-R12 免密碼路徑成不成立）**；結果寫回規格的「待確認」 | EIS-Q2、EIS-R06～R07、R12 | E3，且業主 IT 完成應用程式註冊（或自備測試租用戶） |

### 並行與共用檔案

- 第 1 波：E1。第 2 波：E2、E3（檔案可分開，E3 依賴 E2 的設定解析，必要時 E3 在 E2 合併後再開）。第 3 波：E4。第 4 波：E5、E6（E6 只改 `frontend/` 與少量路由，需與 E5 協調錯誤碼）。第 5 波：E7（等 #1214 的對應任務）。E8、E9 貫穿。
- 同時只有一個寫入任務持有 Alembic 鏈與 `backend/app/models/__init__.py`；#1214 也會新增 migration 與 model，兩邊後合併的一方 rebase 並改接 `down_revision`（目前最新 head 為 `b1212a1e0003`，開工時以 `main` 為準）。
- `backend/app/api/errors.py`、`ErrorCode`、郵件用途列舉、`release/outbound-calls.json`、`release/audit-events.json`、`release/overrides.json` 是共用檔案，各任務依序加入。
- 與 #811（離線佇列）等進行中 PR 若改到同一批前端檔案，後合併者 rebase。

### 建議的實作順序

**先後關係（協調者 2026-12-24，可推翻）**：#1214 申請加入先做，不必等業主 IT。本計畫的開發與測試**不必等業主 IT**（全部以假 IdP 完成）；等業主 IT 回覆（應用程式註冊、伺服器可連 Microsoft、公司網域清單等）的只有 E9 實測、正式環境驗證與實際啟用。E7（#1214 的 J10）是公司登入完成後的整合任務。

E1 → E2 → E3（先用假 IdP 跑通全流程；需 #1245 先合併）→ E4（建帳與逐欄合併）→ E5／E6 → E9（有測試租用戶就盡早，避免「待確認」項目卡到最後）→ E7（公司登入完成後，與 #1214 的 J10 整合）→ E8。業主 IT 的應用程式註冊時程不在我們手上：**做完、預設關閉即可發版**；等業主 IT 的只有正式環境驗證與實際啟用，不讓整版卡住。

## 風險

| 風險 | 對策 |
| --- | --- |
| 業主 IT 的應用程式註冊與同意拖延 | 預設關閉、先交付；設定說明與問題清單提早給 IT（EIS-Q1） |
| `acct` 宣告沒出現、`User.Read` 讀不到部門與工號 | E9 提早實測；`acct` 缺值一律拒絕（寧可擋掉）；欄位讀不到時該欄位留空、其餘照常 |
| 伺服器連不到 Microsoft | PDP-R48 啟用前確認；不通就維持不啟用 |
| 信箱重新配發造成誤綁 | 一般帳號按「是」須信箱已驗證且相同、頁面顯示前人姓名、按「不是」有出路；有管理權或專案經理的帳號一律輸入原密碼；「改回一般帳號」清除信箱已驗證、重新綁定須 Admin 允許；稽核；離職時先停用或刪除舊帳號；IT 答覆「使用者能否自改 `mail`」前不在正式站啟用（不再把「通知原信箱」列為緩解，它會寄給接手的人）；殘餘風險見 EIS-Q5 |
| 與 #1214 同時改 authentication 等規格與 migration | 編號區段已劃開；合併順序見 PR 說明 |
| 逐欄來源讓人員編輯畫面變複雜 | 只在外部帳號顯示「由公司帳號提供」；本機帳號畫面不變；先過原型關卡 |

## 驗證（Proof）

規格與驗收以 EIS-AC01～AC22、AUT-AC125～AC135（AC129 退場）、DOM-AC119～AC131（AC127 退場）、ALG-AC47～AC50、ADM-AC100～AC104（AC103 退場）、PDP-AC42～AC47 為準。全部自動測試以假 IdP 完成、零次呼叫 Microsoft（EIS-R21）；後端以 SQLite 與 PostgreSQL 各跑一次涵蓋綁定交易的回滾；前端以 360／375 寬度與淺深色走完登入、綁定確認與歡迎頁；真實租用戶只做 E9 的待確認項目實測與上線前驗收。

## 考慮過但沒採用

- **信箱相符就自動併入既有帳號**：信箱可能被重新配發或從未驗證；改為本人完成綁定確認後才併入（EIS-R12）。
- **LDAPS 直接驗密碼**：密碼會經過本系統，也繞過公司的多因素驗證與停用。
- **SCIM 帶入**：需要授權（P1／P2，授權需求未能確認）與地端代理，單一客戶不划算；只有 IT 主動要求才評估。
- **為公司同仁預先準備臨時本機密碼**：繞過公司的多因素驗證與停用；中斷時由備援 Admin 處理，需要時逐人「改回一般帳號」（EIS-R19、R24）。
- **寄確認信到原信箱完成綁定、待處理公司登入清單**：審查指出期限與換裝置矛盾、清單等於讓管理者能替別人綁定；改為本人按「是」或輸入原密碼，忘記密碼者由 Admin 允許一次（EIS-R12、R13）。
- **`response_mode=form_post` 回呼**：會被 AUT-R56 擋掉，且需要例外；改為 `GET` 加 PKCE（EIS-R05）。
- **公司登入工作階段 12 小時**：比現行 8 小時寬；改為沿用 8 小時（EIS-R17）。
- **以輸入的信箱查公司目錄**：未登入的人就能探測通訊錄；一律只在本人完成公司登入後帶入（EIS-R23）。
