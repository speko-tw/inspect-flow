# 稽核紀錄（audit-log）

**代碼**：`ALG`　**Phase**：P2、P3、P4　**狀態**：部分凍結
**前置規格**：`database-foundation`（UUID 主鍵、UTC 時間、`created_by` 外鍵，見 DBF-R08、DBF-R11、DBF-R14）、`domain-model`（`User`、`Role`、`ProjectMember`、目前操作者，見 DOM-R05、DOM-R14、DOM-R19～DOM-R25；帳號名稱與公司連結見 DOM-R45、DOM-R47、DOM-R53）、`api-conventions`（UUID 字串、時間格式，見 API-R06、API-R09）
**引用意圖**：[PR-03](../../intents/02-principles.md#pr-03)、[PR-08](../../intents/02-principles.md#pr-08)、[PR-14](../../intents/02-principles.md#pr-14)、[KD-07](../../intents/03-decisions-and-stack.md#kd-07)、[KD-14](../../intents/03-decisions-and-stack.md#kd-14)、[KD-20](../../intents/03-decisions-and-stack.md#kd-20)、[KD-24](../../intents/03-decisions-and-stack.md#kd-24)、[KD-43](../../intents/03-decisions-and-stack.md#kd-43)、[KD-45](../../intents/03-decisions-and-stack.md#kd-45)、[KD-46](../../intents/03-decisions-and-stack.md#kd-46)、[KD-29](../../intents/03-decisions-and-stack.md#kd-29)、[04-glossary](../../intents/04-glossary.md)「稽核紀錄」
**被擋議題**：無（[ALG-Q1](#alg-q1)、[ALG-Q3](#alg-q3)、[ALG-Q5](#alg-q5) 不擋凍結：Q1、Q3 不影響資料表；Q5 若選 B，另加一支 migration 新增可空值欄位，已凍結的欄位不變；[ALG-Q2](#alg-q2)、[ALG-Q4](#alg-q4)、[ALG-Q6](#alg-q6) 已裁定）
**凍結範圍**：既有資料模型、事件目錄與歷史資料保留；#1071 的管理權、角色、經理轉移與專案生命週期稽核（ALG-R25～R28、R35、R36，ALG-AC19～AC22、AC26、AC33、AC35～AC37）。未列入者為草稿，其餘待決項目依各 Q 列，不阻擋逐切片交付。

## 目的

權限與角色每一次變更都留下一筆不能修改、不能刪除的紀錄，事後能回答「誰、何時、對哪一筆資料、做了什麼、改之前與改之後是什麼」。這份規格定義紀錄的資料模型、寫入方式與第一批事件，之後外部身分同步覆蓋基本欄位時沿用同一套（依據：[KD-29](../../intents/03-decisions-and-stack.md#kd-29)、[KD-20](../../intents/03-decisions-and-stack.md#kd-20)、[04-glossary](../../intents/04-glossary.md)「稽核紀錄」（架構基準 §19）；由本規格定義為負責人裁定，[#126](https://github.com/speko-tw/inspect-flow/issues/126)，2026-09-27）。

## 範圍

**包含**：

- `AuditLog` 的資料模型與「只能新增」的保護。
- Service 層寫入稽核紀錄的單一入口，以及事件目錄（每種事件記哪些欄位）。
- 第一批事件：`Role` 的新增、修改、刪除；`ProjectMember` 的角色指派；把人移出專案；`User.is_admin` 的變更（[KD-29](../../intents/03-decisions-and-stack.md#kd-29)、DOM-R22、[#126](https://github.com/speko-tw/inspect-flow/issues/126)、[#125](https://github.com/speko-tw/inspect-flow/issues/125)）。
- `authentication` 的兩種事件：設定密碼、帳號被鎖（[AUT-Q6](../authentication/spec.md#aut-q6) 裁定，[#148](https://github.com/speko-tw/inspect-flow/issues/148)），見 [`authentication` 事件](#authentication-事件)；首次設定 `admin` 密碼與 `admin` 重設指令沿用 `user.password_set`（ALG-R18、ALG-R21）。
- 帳號名稱修改與公司連結變更（含因此清空的欄位）兩種事件（DOM-R22；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）），見[帳號與公司連結事件](#帳號與公司連結事件)。
- 帳號停用與啟用、專案成員固定角色變更、經理轉移、管理權授予／收回、專案生命週期及資料轉換事件；範本與查核資料事件依各功能規格。
- `ProjectZone` 新增、改名與刪除事件，依 `inspection-planning` IP-R10 登記，見[`inspection-planning` 事件](#inspection-planning-事件)。
- 寫入時機的驗收：DOM-R22 列出的每一種變更是否寫出正確的紀錄（DOM-R22 寫明由本規格驗收）。
- 預留：外部身分同步覆蓋基本欄位的事件（[KD-20](../../intents/03-decisions-and-stack.md#kd-20)），只保證之後不用改資料表就能套用。
- 0.5.x 的 Admin 唯讀稽核查詢 API 與管理後台頁面，依[ALG-Q2](#alg-q2) 裁定及 [admin-dashboard](../admin-dashboard/spec.md#介面)契約實作。

**不包含**：

- 寫入入口本身（`Role`、角色指派、移出專案、`is_admin` 的 Service 層入口）與在其中呼叫本規格的寫入入口：由 `domain-model` 實作（DOM-R22；計畫 T7，[#135](https://github.com/speko-tw/inspect-flow/issues/135)），本規格只驗收，見[寫入時機](#寫入時機)。
- 初始化指令建立的資料：不寫稽核紀錄（[#126](https://github.com/speko-tw/inspect-flow/issues/126) 裁定），見 ALG-R12；首次設定流程的事件是系統事件，見 ALG-R18。首次登入碼被鎖只寫應用程式日誌，不寫稽核紀錄（[AUT-R45](../authentication/spec.md)）。
- 外部身分同步的事件代碼與欄位：由 `external-identity-sync` 登記（ALG-R13）。
- 登入成功、登入失敗、登出：只寫應用程式日誌，不寫稽核紀錄（AUT-R40，[AUT-Q6](../authentication/spec.md#aut-q6) 裁定）。
- `authentication` 事件的寫入入口與寫入時機的驗收：由 `authentication` 實作與驗收（AUT-R39、AUT-AC49～AUT-AC51、AUT-AC62）。
- 保存期限、讀取紀錄是否另寫稽核、請求來源資訊：見[待釐清](#待釐清)；查詢 API 與畫面已依 [ALG-Q2](#alg-q2) 裁定納入範圍。
- 其他資料（`Company`、`User` 基本欄位的人工修改等）的完整操作歷史：屬「延後但不排除」的 Audit Trail（[01-overview](../../intents/01-overview.md#延後但不排除的能力)，架構基準 §35）；這些資料目前只靠 [PR-08](../../intents/02-principles.md#pr-08) 的建立與修改紀錄。
  - **部分已被取代**（負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29））：「`User` 基本欄位的修改不寫稽核」這一部分不再成立，帳號名稱修改與公司連結變更（含清空的工號、部門與地點）改為要寫，見 ALG-R19、ALG-R20；之後依 #712 補上 email 與到期日變更及建立帳號事件（ALG-R31），姓名與 `Company` 的修改、單獨修改工號、部門、地點仍不寫；`User.is_active` 的變更依 ALG-R25 寫入。
- 資料庫層的防竄改（trigger、權限控管、雜湊鏈）：見[考慮過但沒採用的做法](plan.md#考慮過但沒採用的做法)。

本人外觀 `User.appearance` 是非敏感呈現偏好，不屬事件目錄的帳號安全或業務變更；依 ALG-R07 不新增稽核事件，仍由 PR-08 的修改者與修改時間記錄變更。API 與驗收見 AUT-R55／AUT-AC82（範圍變更，依[負責人同意](https://github.com/speko-tw/inspect-flow/issues/515#issuecomment-6370968608)）。

## 使用情境

- Admin 把「現場查核」角色的權限加上 `report.approve`；系統同時寫一筆 `role.updated`，記下改前、改後的權限代碼清單與操作者。
- Admin 刪除「唯讀」角色；三位成員的這個角色指派一併被移除（DOM-R21），紀錄保留角色原本的名稱、權限與受影響的成員。角色刪掉後，紀錄仍查得到。
- Admin 把一位同事設為 Admin；寫一筆 `user.admin_changed`。
- 負責人首次登入設定 `admin` 密碼；寫一筆 `user.password_set`，操作者記為內建 `admin`（系統事件）。
- Admin 把一位同事的帳號名稱從 `anna.deng` 改成 `anna.d`；寫一筆 `user.username_changed`。Admin 把同事從甲公司改到乙公司；寫一筆 `user.company_changed`，連同被清空的工號、部門與地點一起記下。
- 修改在寫稽核紀錄時失敗，整筆修改一起回滾，不會出現「改了但沒紀錄」。
- 工程師想改掉一筆寫錯的稽核紀錄，程式會拒絕。

## 需求

欄位名稱是本規格建議的識別字（強度為「應」）。

### 資料模型

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| ALG-R01 | `AuditLog`（資料表 `audit_logs`）**必須**具備：`id`（UUID 主鍵）、`created_at`（事件時間，含時區的 UTC）、`created_by`（操作者，外鍵指向 `User`）、`event_type`（事件代碼）、`entity_type`（被記錄的資料種類，例如 `role`）、`entity_id`（被記錄那一筆的 UUID）、`before`、`after`（改前、改後的內容，JSON），以及可空值、有索引的 `project_id`（事件所屬專案 UUID，不設外鍵）。`before`、`after`、`project_id` 允許空值，其餘不可空值，由資料庫約束保證；新增 `project_id` 以後續 migration 落地，既有紀錄不回填 | 必須；應（欄位名） | [04-glossary](../../intents/04-glossary.md)「稽核紀錄」（誰、何時、哪個 entity、做了什麼、前後內容，架構基準 §19）；[KD-07](../../intents/03-decisions-and-stack.md#kd-07)；[PR-08](../../intents/02-principles.md#pr-08)；UUID 與時間依 DBF-R08、DBF-R14；稽核事件識別依 KD-07；`project_id` 為規格設計（非負責人裁定），依 [ALG-Q2](#alg-q2) 專案篩選需求保留事件當下脈絡 | ALG-AC01、ALG-AC18 |
| ALG-R02 | `AuditLog` **不得**有 `updated_at`、`updated_by` | 必須 | 本規格推導：紀錄不會被修改（ALG-R04），PR-08 的「最後修改」不適用，留著欄位會讓人以為可以改 | ALG-AC01 |
| ALG-R03 | `entity_id` **不得**是外鍵；被記錄的資料刪除後，紀錄**必須**保留 | 必須 | [#126](https://github.com/speko-tw/inspect-flow/issues/126)（只能新增、不能刪除）；`Role` 可刪除（DOM-R21），外鍵會擋下刪除或連帶刪掉紀錄 | ALG-AC02 |
| ALG-R04 | 稽核紀錄只能新增：Service 層只提供新增入口；後端經 SQLAlchemy 對 `audit_logs` 執行的任何修改或刪除（ORM flush、ORM 批次 `update`／`delete`、Core 語句、`text()` 原始 SQL）**必須**被拒絕，資料不變。後端以外直接連資料庫不在本條範圍：後端程式不得直接用資料庫驅動（DBF-R01），資料庫層保護見[計畫](plan.md#考慮過但沒採用的做法) | 必須 | [#126](https://github.com/speko-tw/inspect-flow/issues/126) 裁定（依 OWASP：只能新增，不能修改或刪除）；不要求資料庫層保護，理由：要寫資料庫專用 SQL（[PR-03](../../intents/02-principles.md#pr-03)） | ALG-AC03 |

### 寫入

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| ALG-R05 | Service 從單一入口寫稽核；created_by 由目前操作者入口（DOM-R14、AUT-R09）取得，時間由後端填，呼叫端不得任意指定。已登入操作記登入者；系統事件依 ALG-R15、R18。公開郵件 token 流程只在 ALG-R39 驗證成功並建立用途限定的本人上下文後，記 token 綁定的帳號本人，不記內建 admin；其他未登入請求仍拒絕。 | 必須 | KD-29；DOM-R14；[KD-79](../../intents/03-decisions-and-stack.md#kd-79)；[#1208](https://github.com/speko-tw/inspect-flow/issues/1208) | ALG-AC04、ALG-AC42 |
| ALG-R06 | 稽核紀錄**必須**和它記錄的變更在同一個交易（DBF-R09）寫入：變更回滾時紀錄一起回滾；寫紀錄失敗時變更也不生效 | 必須 | 本規格推導：[KD-29](../../intents/03-decisions-and-stack.md#kd-29) 要求所有變更都有紀錄，分開提交會留下「改了但沒紀錄」 | ALG-AC05 |
| ALG-R07 | `event_type` **必須**是事件目錄（ALG-R11）登記過的代碼，否則拒絕寫入。代碼**應**採 `<資料>.<動作>`，符合 `^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$` | 必須（登記）；應（格式） | [KD-29](../../intents/03-decisions-and-stack.md#kd-29)；格式沿用 API-R07、DOM-R30 的 dot-namespace（[KD-15](../../intents/03-decisions-and-stack.md#kd-15)），理由：同一套命名好辨認 | ALG-AC06、ALG-AC10 |
| ALG-R08 | `before`、`after` **必須**只含事件目錄為該事件宣告的欄位，多出的欄位拒絕寫入；密碼、密碼雜湊、Session 值**不得**出現在任何事件的宣告欄位裡 | 必須 | [PR-14](../../intents/02-principles.md#pr-14)（log 不得記錄密碼、Session secret）；稽核紀錄也是一種 log，本規格從嚴判讀 | ALG-AC06 |
| ALG-R09 | 內容的形狀：新增事件 `before` 為空值；刪除事件 `after` 為空值；修改事件只記有變動的欄位，目錄另有標明「一律記錄」的欄位，以及供辨認對象的快照欄位（如 task_name）除外；名稱快照得只附於修改後內容，不視為業務變更，仍不得只因附加快照而寫入沒有業務變更的事件。修改前後完全相同時**應**不寫紀錄，寫入入口拒絕；每次都寫的事件依 ALG-R16 | 必須（形狀）；應（無變動不寫） | [04-glossary](../../intents/04-glossary.md)「稽核紀錄」（修改前後內容）；形狀是本規格的定義，理由：讀紀錄的人一眼看出改了什麼 | ALG-AC06、ALG-AC07 |
| ALG-R10 | JSON 內的值**應**統一表示：UUID 為字串（API-R06）；時間為 API-R09 格式；權限代碼、角色 ID 等集合為排序後的陣列 | 應 | API-R06、API-R09；排序是本規格的推導，理由：同樣的內容永遠寫成同樣的 JSON，比對前後才不會誤判 | ALG-AC07 |

### 事件

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| ALG-R11 | 事件目錄**必須**至少包含[第一批事件](#第一批事件)，欄位依該表 | 必須 | [KD-29](../../intents/03-decisions-and-stack.md#kd-29)（權限與角色的變更）；DOM-R22（事件範圍，含移出專案，[#125](https://github.com/speko-tw/inspect-flow/issues/125)）；[#126](https://github.com/speko-tw/inspect-flow/issues/126)（`is_admin` 的變更算權限變更） | ALG-AC07 |
| ALG-R12 | 初始化指令（DOM-R53）**不得**寫稽核紀錄。初始化建立內建 `admin`、首次登入碼（AUT-R42）與四個固定專案角色；不建立舊權限組合、建立者角色設定或委派。這些是系統安裝資料，不含任何人工操作；之後由首次設定流程產生的事件依 ALG-R18 | 必須 | [#126](https://github.com/speko-tw/inspect-flow/issues/126) 裁定（初始化是系統安裝，不是權限變更；資料本身已有建立紀錄）；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：初始化指令改寫為 DOM-R53，首次設定另算系統事件 | ALG-AC08 |
| ALG-R13 | 外部來源的值覆蓋 `User` 基本欄位時，每次覆蓋**必須**寫一筆稽核紀錄；事件代碼與欄位由 `external-identity-sync` 登記進事件目錄（`user.external_synced`、`user.external_bound` 等，見 ALG-R44～R47 與 `authentication` 事件目錄）。本規格的資料表與寫入入口**必須**不改 schema 就能登記新事件 | 必須 | [KD-20](../../intents/03-decisions-and-stack.md#kd-20)；「不改 schema」是本規格為預留所做的推導 | ALG-AC09（新增事件不需 migration）；覆蓋時寫紀錄由 `external-identity-sync` 驗收 |
| ALG-R14 | DOM-R22 列出的每一種變更成功時，**必須**在同一個交易裡寫恰好一筆對應事件的紀錄，內容依[第一批事件](#第一批事件)與[帳號與公司連結事件](#帳號與公司連結事件)；變更被拒絕或回滾時**不得**留下紀錄（記錄被拒絕安全嘗試的獨立事件例外見 ALG-R28，不視為成功變更事件）；加入專案須指定一個固定角色並依成員事件記錄，不建立新的無角色成員契約 | 必須 | [KD-29](../../intents/03-decisions-and-stack.md#kd-29)；DOM-R22（由本規格驗收，範圍含帳號名稱修改與公司連結變更：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29））；「恰好一筆」是本規格推導，理由：同一次變更寫多筆或漏寫都會讓紀錄對不上 | ALG-AC11；帳號名稱與公司連結的變更由 ALG-AC14、ALG-AC15 |
| ALG-R15 | 事件目錄**得**把事件標為「系統事件」：由系統自動觸發、沒有登入者的事件（例如帳號被鎖）。系統事件的 `created_by` **必須**是內建 `admin`（`is_system = true`），不論是否在請求中、有沒有登入者；未標為系統事件的事件照 ALG-R05；未登入的郵件本人操作僅依 ALG-R39 的受驗證上下文放行，其餘仍拒絕 | 得（標記）；必須（操作者） | [AUT-Q6](../authentication/spec.md#aut-q6) 裁定（帳號被鎖寫稽核紀錄，[#148](https://github.com/speko-tw/inspect-flow/issues/148)）；鎖定發生在未登入的登入請求裡，照 ALG-R05 會被拒絕。用內建 `admin` 是本規格的推導，理由：它本來就是「不在請求中」時的系統操作者（DOM-R14）；只開放給標記的事件，漏掛需登入的一般寫入仍會被擋 | ALG-AC12 |
| ALG-R16 | 事件目錄**得**把事件標為「每次都寫」：宣告的欄位一律記錄，`before`、`after` 相同也照寫，不適用 ALG-R09 的「只記有變動的欄位」與「無變動不寫」 | 得 | 本規格推導：設定密碼時旗標可能不變（例如本人把非臨時密碼換成另一組），但這仍是一次要留紀錄的事件，差別在雜湊，而雜湊不得記錄（ALG-R08） | ALG-AC12 |
| ALG-R17 | 事件目錄**必須**包含 [`authentication` 事件](#authentication-事件)，欄位依該表 | 必須 | [AUT-Q6](../authentication/spec.md#aut-q6) 裁定；依 ALG-R13 只登記事件，不改資料表 | ALG-AC12 |
| ALG-R18 | 首次設定 `admin` 密碼（[AUT-R44](../authentication/spec.md)）**必須**寫一筆 `user.password_set`，並視為系統事件：操作者是內建 `admin`（`is_system = true`），即使該次請求沒有登入者。事件目錄把 `user.password_set` 標為「得為系統事件」，由呼叫端明確宣告；只有首次設定的公開路由這樣呼叫，本人變更密碼、Service 入口等其他來源照 ALG-R05；公開郵件本人流程依 ALG-R39，不能宣告為 admin 系統事件 | 必須（首次設定的事件與操作者）；得（標記） | 負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：首次設定當系統事件、操作者 `admin`，比照 ALG-R15；「由呼叫端宣告、其他來源不受影響」是本規格的判讀（見 [ALG-Q6](#alg-q6)），理由：`user.password_set` 也有需要登入者的來源，不能像 `user.locked` 一樣整個事件都固定成系統事件 | ALG-AC13 |
| ALG-R19 | 事件目錄**必須**包含[帳號與公司連結事件](#帳號與公司連結事件)，欄位依該表 | 必須 | 負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）（帳號名稱修改與公司連結變更要寫稽核，DOM-R22）；依 ALG-R13 只登記事件，不改資料表 | ALG-AC14、ALG-AC15 |
| ALG-R20 | `user.company_changed` 只在 `User.company_id` 改變（換公司、連結、解除連結）時寫；`before`、`after` **必須**一律記錄 `company_id`、`employee_no`、`department`、`location` 四個欄位，讓被清空與被重新填入的值看得出來。單獨修改工號、部門或地點（`company_id` 不變）不寫 | 必須（欄位與觸發）；應（一律記錄四欄） | 負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：換公司或解除連結時清空欄位要寫稽核；「四欄一律記錄」與「單獨改工號不寫」是本規格的判讀（見 [ALG-Q6](#alg-q6)），理由：讀紀錄的人一眼看出清掉了什麼；沿用專案成員事件一律記錄專案／人員識別的做法；舊事件的 role_ids 仍按原形狀讀取 | ALG-AC15 |
| ALG-R21 | `admin` 重設指令（[AUT-R47](../authentication/spec.md)）沿用 `user.password_set`，**不得**新增事件代碼；因為指令不在 HTTP 請求中，操作者依 DOM-R14 是內建 `admin`，`is_temporary` 記為 `false`（重設後的密碼不是臨時密碼） | 必須 | 負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：重設指令沿用 `user.password_set`；`is_temporary` 為 `false` 依 AUT-R47 重設後不標臨時 | ALG-AC16 |

### 查詢

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| ALG-R22 | 0.5.x 管理後台**必須**提供 Admin 專用的稽核紀錄查詢頁與唯讀 API；未登入者與非 Admin 不得取得紀錄，查詢不得新增、修改或刪除紀錄。操作者顯示事件寫入時的 `actor_snapshot`（姓名、身分、單位），不隨人員資料變動；副行顯示目前登入名，帳號查不到時省略副行。新固定角色事件依 before／after.role 呈現固定角色名稱。歷史 role_ids（P3 前的舊制預建與自訂角色，目前已不存在角色目錄）一律顯示「舊制角色」並保留事件原樣，不重寫、不標成「自訂」，也不得顯示 UUID；user.password_set 依 is_temporary 以「已重設臨時密碼（不記錄密碼內容）」或「已變更密碼（不記錄密碼內容）」說明。對象優先取快照名稱；目前只有 `user.created` 這類帶 `name_zh` 的事件有對象快照；其他事件用目前名稱，查不到時只顯示類型；新寫入的任務取消、刪除、恢復、地點與項目變更附 task_name 快照（可選欄位以相容舊紀錄）。 | 必須 | [ALG-Q2](#alg-q2) 負責人裁定（[#107 留言](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977843511)）；[負責人裁定 B（#728）](https://github.com/speko-tw/inspect-flow/issues/728#issuecomment-6416038172)；[ADM-R07](../admin-dashboard/spec.md#需求)、ALG-R04 | ALG-AC17；ADM-AC06 |
| ALG-R23 | 查詢**必須**支援專案、操作者、時間範圍、事件類型的多條件篩選與穩定 cursor 分頁；具體參數、排序、回應與錯誤契約依[查詢 API](#查詢-api)及 [ADM-R08](../admin-dashboard/spec.md#需求)。project_id只作AuditLog已保存UUID的篩選值，不以當前Project仍存在作前置條件；已刪專案仍須回傳符合該UUID及其他篩選條件的保留紀錄。只有合法UUID沒有任何匹配歷史時才回200空頁 | 必須 | [ALG-Q2](#alg-q2) 負責人裁定了篩選與唯讀畫面；[ADM-R08](../admin-dashboard/spec.md#需求)、[KD-13](../../intents/03-decisions-and-stack.md#kd-13)、API-R08；查詢 API 的具體比對、時間邊界、排序、page size、錯誤與不存在專案空頁均為規格設計（非負責人裁定），細節見[查詢 API](#查詢-api) | ALG-AC18；ADM-AC07、ADM-AC13 |
| ALG-R24 | 事件目錄**必須**以 `project_scoped` 標記具專案脈絡的事件（包含 `project.*`）；一般與獨立交易寫入入口收到這類事件但未提供 `project_id` 時**必須**在寫入或延後寫入前拒絕。寫入時**必須**將事件當下的專案 UUID 寫入 `AuditLog.project_id`：`project.*` 取該專案本身的 UUID；已登記的 `project_member.*`、`project_zone.*`、`inspection_task.*`、`project_inspection_item.*` 取其所屬專案，`template_item.created_from_project` 取來源專案，`report.generation_failed` 取新草稿 Report 所屬專案；日後登記的 Plan／Task 事件若具專案脈絡，須標 `project_scoped` 並填入。無專案脈絡的 `role.*`、`user.*` 等寫空值。刪除或修改事件即使 `before`／`after` 未列 `project_id`，仍須從被操作資料的所屬專案取得。帶 `project_id` 篩選只回AuditLog已保存欄位相符的紀錄，排除空值；不帶時回全部。查詢不得先要求當前Project存在或以Project存活資料作INNER JOIN；專案刪除後，保留紀錄的非空project_id及事件快照仍按原UUID查詢，不改寫或cascade刪除舊AuditLog。新增此欄位以前原本未保存project_id的紀錄維持null且不猜測回填，這些空值紀錄無法用project_id篩選；已保存非空project_id的舊事件不在此例外 | 必須 | 規格設計（非負責人裁定）：為 [ALG-Q2](#alg-q2) 的專案篩選建立明確、可索引且不依賴已刪除 entity 的依據；不回填避免猜測歷史事件的專案歸屬 | ALG-AC18 |
| ALG-R25 | `User.is_active` 停用或啟用成功時，必須在同一交易寫恰好一筆 `user.active_changed`；無變化或被拒絕不得寫入。公司停用連帶停用帳號時逐人記錄。已刪除人員不得啟用，拒絕不寫成功事件；僅可恢復停用者啟用後依當下固定專案角色與管理權狀態授權，不保存或恢復舊模組權限／委派清單；公司業務角色不代表人員角色。既有外部身分欄位若出現在歷史紀錄，只保留作歷史資料，不作現行授權依據。 | 必須 | ALG-R14、[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)；帳號狀態轉換同交易 | ALG-AC19 |
| ALG-R26 | 稽核事件目錄**必須**涵蓋三種管理權的授予／收回、專案成員單一固定角色變更、經理轉移、專案建立／結案／封存／恢復／移出申請／申請取消／線上移出／正式銷毀／測試示範專案直接刪除、公司停用／啟用、人員與公司刪除，以及權限轉換。每項成功業務操作與其事件在同一交易提交，保留操作者、UTC時間、對象及必要前後值；具專案脈絡者填 project_id，移出記錄包 ID、報告 hash、保管人與位置，銷毀記錄保存期滿、無保全及核可依據；測試／示範專案直接刪除（DOM-R22、DOM-R95）是獨立動作，不是移出也不是正式銷毀，記錄原 Project UUID、專案代號與名稱、提交時「從未核發報告」的重驗結果（已核發報告數為 0）、操作者與刪除原因，不要求也不記錄封存包、保管人、保存期或核可，並與刪除在同一交易提交；刪除後仍可依原 UUID 追溯，且可供備份還原後重套台帳。無變更、拒絕或回滾不新增成功事件；安全拒絕事件另依 ALG-R28 的獨立交易契約。新寫入事件依現行目錄，舊事件僅保留歷史讀取，不改寫、刪除或重新歸因。 | 必須 | [#1071 固定角色與管理權](https://github.com/speko-tw/inspect-flow/issues/1071)、[負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)、KD-29；具體事件碼／欄位為規格設計 | ALG-AC20、ALG-AC35、ALG-AC37、ALG-AC39 |
| ALG-R27 | #1064 既有資料遷移相容性（不定義 P3 runtime）：初始化指令的預建資料（三個專案角色、建立者角色設定、三組預設權限組合，DOM-AC63）與一般改造 migration 資料轉換（`template_admin` 轉為 `template.manage`、既有成員回填「可使用」，`source = backfill`）**不寫**稽核紀錄，與初始化指令同樣屬於系統搬遷、不含任何人工授權（ALG-R12）；但 #1064 依負責人決定，僅對名稱、`is_assignable`、`is_external_allowed` 與完整舊版權限集合完全相符的三個舊版預設角色補權時，每個被修改角色**必須**寫一筆 `role.updated`，`before`／`after` 各記完整 `permission_codes` 集合，操作者為 `is_system = true` 的系統使用者；若存在待補角色但找不到系統使用者，migration 必須失敗且回滾，不可留下無稽核的權限修改；沒有待補角色時不需系統使用者。其他回填仍不寫稽核；其授權靠 `source` 欄位追溯 | 必須 | 一般初始化與回填依負責人裁定（[#538 第 14 點](https://github.com/speko-tw/inspect-flow/issues/538)，2026-10-09）；預建角色補權及逐角色稽核依[負責人決定第一批](https://github.com/speko-tw/inspect-flow/issues/1064#issuecomment-7672221489)與[第二批](https://github.com/speko-tw/inspect-flow/issues/1064#issuecomment-7675190809)；見 [KD-78](../../intents/03-decisions-and-stack.md#kd-78) | ALG-AC22、ALG-AC33 |
| ALG-R35 | P3 權限資料轉換不得仿造逐項人工授權／收回操作；對每位實際轉換的人員，以 user.permission_migrated 保存其轉換前後的固定角色／管理權映射與轉換識別，與該人員的轉換資料同交易。未變更者不產生轉換成功事件，失敗則資料與事件一起回滾。既有稽核事件與 actor_snapshot 原樣保留，不因新模型重新回填、刪除或改歸因。轉換前須依 #1083 產生影響清單、取得負責人確認並演練；未裁定的個別映射不得由轉換器猜測。 | 必須 | [#1071 固定角色與管理權](https://github.com/speko-tw/inspect-flow/issues/1071)、[#1083](https://github.com/speko-tw/inspect-flow/issues/1083)、ALG-R26；轉換事件形狀為規格設計 | ALG-AC22、ALG-AC26、ALG-AC35 |
| ALG-R36 | 公司 is_active 真實變更各寫一筆 company.active_changed；人員／公司實體刪除與永久退場分別使用 user.deleted／company.deleted，payload 含處理分支、原識別、刪除標記與清理欄位／數量，與業務資料同交易。公司連帶停用人員另逐人寫 user.active_changed。清理窗口不假裝逐筆人工編修；新日誌不複製被清除的 email、手機、LINE 或窗口完整聯絡資料，必要姓名快照與原 actor_snapshot 保留。拒絕、no-op、重送已完成刪除與回滾不新增成功事件，不以解除引用或 cascade 假造刪除結果。 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)；ALG-R14、R25～R26；事件碼／欄位為技術設計 | ALG-AC36 |
| ALG-R37 | Admin 稽核查詢頁**必須**可依「全部紀錄」與「依操作者」切換。操作者彙總是唯讀查詢：以 `created_by` 分組，套用與紀錄清單相同的專案、操作者、時間及事件類型 AND 篩選；筆數須等於相同篩選下該操作者的紀錄筆數。每組以符合篩選條件中 `(created_at,id)` 最新紀錄的 `actor_snapshot` 作為姓名快照，依最新時間及 actor UUID 降冪穩定 cursor 分頁；超過一頁時以「載入更多」追加資料，不顯示頁碼。URL 按順序保存已載入的 cursor 鏈，重新開啟或返回時從首頁依序查詢，還原累積列表；點選操作者切至其全部紀錄並保留其他篩選，瀏覽器返回須還原摘要及已載入列。已刪除帳號不回傳目前登入名或已刪個資，僅回報刪除狀態。操作者名單、下拉與紀錄表的操作者顯示一致，主行為「姓名．單位」，登入帳號名稱放次要文字；舊式外部協作類別快照依 ALG-R29 的展示例外處理。全部紀錄以時間、事件、操作者、對象、專案精簡呈現，前後內容與技術原文預設收合；手機版不得橫向捲動或以巢狀框線包覆內容。 | 必須 | #1132 範圍；[ALG-Q2](#alg-q2)、ALG-R22～R23；手機語意與版面依 [UDS-R33～R34](../ui-design-system/spec.md#需求) | ALG-AC40 |
| ALG-R38 | Admin 稽核查詢頁的「改了什麼」白話區**必須**列出事件內「已登記白話標籤的業務欄位」，並以白話標籤與白話值呈現（例如改善複查結果 `IMPROVED` 顯示「已改善」、`NOT_IMPROVED` 顯示「改善中」，`reinspection_required` 顯示「需要重新查核」：是／否，照片數顯示「N 張」，管理權清單 `["people","templates"]` 顯示「人員管理、範本管理」；範本建議狀態沿用 TPL-R31 用語：待審、退回、已核准、已撤回）。識別碼（欄位名以 `_id`、`_ids` 結尾者，統一編號 `tax_id` 除外）、雜湊與內部狀態欄位不在白話區顯示，只留在「技術細節」；認得名稱的專案、人員以名稱呈現，查不到名稱的識別碼不顯示。值是不認得的代碼時**不得**外露：改前與改後都不認得時整欄不列，只有一邊不認得時該邊顯示「—」。事件新增欄位時，白話標籤與值轉換須一併補上並附測試。目前沒有白話標籤、只在技術細節呈現的欄位：`company.contacts_updated` 的 `contacts`、`report.form_updated` 的 `text_fields`、`evidence.layer_updated` 的 `layer`、`labels`、`evidence.office_version_edited` 的 `edit_params`、`rule`、`creator_role.changed` 的 `creator_role_id`，以及各事件的識別碼與雜湊。「對象」欄只使用事件內既有的名稱快照或已載入的專案、人員、角色清單，補成「類型：名稱」；事件沒有名稱快照時只顯示類型，不為此新增稽核欄位 | 必須 | [#1196](https://github.com/speko-tw/inspect-flow/issues/1196) 負責人走查（2026-12-19）；沿用 ALG-R22 不外露內部編號的規則；欄位範圍為協調者決定（非負責人裁定） | ALG-AC41 |
| ALG-R28 | 專案新增／修改依 project.created／project.updated 同交易留紀錄；成員加入、角色更改、移出與經理轉移依現行事件目錄。被拒絕的角色指派／改自己角色／違反經理保護，以及非系統管理員企圖授予管理權，分別以 project_member.assignment_denied／user.management_right_grant_denied 記錄安全拒絕嘗試，在獨立交易保存，不隨被拒絕的業務交易回滾；這不是成功授權事件。其他格式／狀態／最後一位啟用經理等一般業務拒絕，不因本條新增成功事件。拒絕事件僅記對象識別、企圖選的固定角色或三管理權與原因，不保存密碼或內容。 | 必須 | ALG-R14、ALG-R26、#1071；沿用獨立交易安全拒絕紀錄不變式，事件形狀為規格設計 | ALG-AC23、ALG-AC24、ALG-AC28 |
| ALG-R29 | 每筆新稽核紀錄**必須**保存寫入當下的 actor_snapshot（沿用既有不可空值文字欄位）：有 name_zh 時保存姓名及有值的單位，沒有單位只保存姓名；沒有 name_zh 時以 username 作快照姓名，單位存在才附加。新快照不依內外部旗標分類或授權。人員日後改名、換公司、停用或刪除都不改寫已保存文字。歷史快照中原有的「外部協作人員」等文字仍如實讀取，不重算、不移除，亦不成為現行授權條件。**展示例外**：Admin 稽核查詢頁讀取歷史快照時，舊式外部協作類別文字不當作人名顯示：「姓名．外部協作人員．單位」顯示為「姓名．單位」並以次要文字標註外部協作人員；沒有姓名的「外部協作人員（未填單位）」改用目前人員名單的「姓名（有單位時附單位）」顯示，原類別文字留作次要說明，名單查不到時維持原文。這只影響畫面，不改寫已保存的快照。本次轉換不新增快照欄位、不重新執行已完成的歷史回填。 | 必須 | [#1071 固定角色與管理權](https://github.com/speko-tw/inspect-flow/issues/1071)；既有不可變身分快照原則依 #538、#580；新快照組成為規格設計 | ALG-AC25 |
| ALG-R30 | 稽核查詢以 `created_at DESC, id DESC` 穩定分頁；為操作者與事件類型篩選，資料庫**必須**分別建立 `(created_by, created_at, id)` 與 `(event_type, created_at, id)` 複合索引。索引依實際查詢條件及排序設計；只新增或移除索引的 migration 不得重建 `audit_logs` | 必須 | 維護者決定（#624，2026-10-16）：依 `query_audit_events` 的篩選欄位與分頁排序新增複合索引 | ALG-AC29 |
| ALG-R31 | 帳號管理 API 成功建立帳號時**必須**在建立帳號的同一交易寫一筆 `user.created`；成功修改 email 時，只在 AUT-R60 正式生效且值確實改變時寫一筆 user.email_changed；僅發起、寄驗證或 pending 變動不寫 email_changed；本切片不提供到期日設定或寫入新到期事件，既有到期事件僅為歷史可讀。拒絕、回滾或值未變時不得留下這些事件。事件內容依[帳號與公司連結事件](#帳號與公司連結事件)，不得包含密碼、密碼雜湊、臨時密碼或 Session 值 | 必須 | #712（評估補 email 變更、帳號到期日變更、建立帳號稽核事件）；事件代碼與欄位為規格設計，依 ALG-R07～ALG-R09、ALG-R14 | ALG-AC30 |
| ALG-R32 | 範本庫分類、系統與查核項目的成功新增、修改及刪除，**必須**依[範本庫事件](#範本庫事件)在相同交易寫入恰好一筆紀錄；整系統覆蓋依其實際新增、修改、刪除的項目各寫一筆，無變更不寫。套用範本時單項與整系統各以一筆 `project.template_applied` 記錄目標專案、來源種類／ID／名稱與實際副本數；空系統不寫。稽核寫入失敗時業務變更與事件一起回滾 | 必須 | 範圍依負責人指示（[#382](https://github.com/speko-tw/inspect-flow/issues/382)）；事件代碼、欄位及套用每次一筆為規格設計，依 ALG-R06、ALG-R09、ALG-R14 的同交易與單筆事件原則 | ALG-AC31 |

## Issue #580 維護者決定（2026-10-16）

維護者決定（#580，2026-10-16）：操作者快照 migration 在同一個
Alembic 交易內，於原表新增可空值欄位、回填後設為不可空值。回填
僅使用 migration 專用的 audit_log_snapshot_backfill_allowed 連線
選項；guard 只放行 UPDATE audit_logs 且 SET 子句僅更新
actor_snapshot 的語句。此選項不放行其他欄位更新、DELETE、
TRUNCATE 或一般連線；migration 失敗時由交易回滾。

PostgreSQL 在原表執行 ALTER COLUMN SET NOT NULL，升級與降級都不
重建 audit_logs。SQLite 為了設置 NOT NULL 及移除欄位，得使用
Alembic batch migration。ALG-R30 的「不得重建」只約束新增或移除
索引的 migration，不限制必要的欄位 migration。

### 計畫改期（#778）

| 編號 | 需求 | 等級 | 依據 |
|---|---|---|---|
| ALG-R33 | 預定查完日變更**必須**在相同交易透過既有單一入口寫 `inspection_plan.completion_date_changed`（entity_type=`inspection_plan`，project_scoped）；`entity_id` 為 Plan，`before`／`after` 各包含 `planned_completion_date`，以 ISO 日期或 JSON null 表示。操作者與時間由既有入口取得。從空設定、更換及清空都記一次，相同值、失敗、回滾與建立時設定不寫改期事件；查詢事件筆數作為改期次數，不提供任何修改或刪除稽核的路徑。 | 必須 | KD-74、#778；事件碼、形狀及計數為規格設計（非負責人裁定） |
| ALG-R34 | Report 產製 attempt 失敗時，必須在同一交易以既有單一入口寫恰好一筆 `report.generation_failed`（entity_type=`report`，`entity_id` 為新草稿 Report ID，`project_scoped=true`，`project_id` 為所屬專案）。`before` 為空；`after` 僅含 attempt ID、安全 error code，及非空時的問題 photo IDs。操作者與時間沿用共用入口；事件不得包含文件內容、儲存鍵、路徑或敏感錯誤。稽核寫入失敗時 Report、attempt 與產物同交易回滾。事件使用 `CREATED` kind 代表新增失敗紀錄，不表示 Report 產製成功。 | 必須 | RPT-R23（範圍依 #899 R2；事件欄位與 kind 為規格設計，非負責人裁定），ALG-R07～ALG-R09、ALG-R14 |

## 第一批事件

entity_type 與事件碼的資料段一致；一律記錄的識別欄位即使未變仍保存。成員當前只有一個固定角色，歷史集合欄位的相容讀取另見下文。

| 事件代碼 | 什麼時候寫 | entity_type | before | after |
|---|---|---|---|---|
| `project_member.roles_changed` | 新加入成員即指定固定角色，或修改該單一角色；同值不寫 | `project_member` | `project_id`、`user_id`、`role`（首次加入為null） | 同樣識別及新的固定 `role`；Admin 降級經理時另記必填原因 `after.reason`；帳號重新啟用時系統自動由經理改為工程師的這筆沒有 `reason`（見 `user.active_changed.demoted_project_ids`） |
| `project_member.removed` | 依經理保護規則將成員移出，刪除該ProjectMember | `project_member` | `project_id`、`user_id`、`role` | 空值；Admin 移出經理時另記必填原因 `before.reason` |
| `user.admin_changed` | `User.is_admin` 實際改變 | `user` | `is_admin` | `is_admin` |

移出只寫一筆 project_member.removed，不另寫同人的 roles_changed。固定四角色不提供角色定義CRUD，因此不新增 role.created／updated／deleted；既有這些事件及其 permission_codes／role_ids／project_member_ids 陣列保留原樣可讀，不能套用新單一role形狀去重寫。新事件的集合值（例如多項管理權）依ALG-R09／R10正規化，UUID仍使用字串。

<a id="template-system-事件"></a>
## `template-system` 事件

範本管理權的授予／收回依 user.management_right_changed，不再提供全系統 template_admin 角色指派路由或新增 system_role_assignment 事件。既有 system_role_assignment.created／deleted 仍能由 Admin 按原資料唯讀查詢，沒有轉換時補寫或重新歸因。

範本頁任選專案存為範本入口已移除。既有 template_item.created_from_project 事件保留歷史讀取；該後端操作是否保留供專案內入口使用及其具體授權，為 TPL-R09 的待決（負責人），本規格不依舊範本管理權授權新跨專案讀取或新事件寫入。一般範本建議的 submitted／approved 與範本庫建立事件依下節既有契約，並未移除。

<a id="範本庫事件"></a>
### 範本庫寫入與套用（#382）

範本庫的分類、系統與查核項目有效寫入均在變更所在交易寫稽核事件。整系統覆蓋沿用逐項新增、修改、刪除事件；沒有實際差異的更新不留紀錄。單項或非空整系統套用各只寫一筆專案事件，`item_count` 是同次實際建立的專案查核項目數；空系統不寫事件。稽核寫入失敗時範本或專案副本與紀錄一併回滾。此範圍不包含對人員授予／收回範本管理權，其事件依 ALG-R26。

| 事件代碼 | 什麼時候寫 | `entity_type` | `before` | `after` |
|---|---|---|---|---|
| `template_category.created` | 新增工程類別 | `template_category` | 空值 | `name` |
| `template_category.updated` | 改名工程類別 | `template_category` | 變更前的 `name` | 變更後的 `name` |
| `template_category.deleted` | 刪除空工程類別 | `template_category` | `name` | 空值 |
| `template_system.created` | 新增系統 | `template_system` | 空值 | `category_id`、`name` |
| `template_system.updated` | 改名系統 | `template_system` | 變更前的 `name` | 變更後的 `name` |
| `template_system.deleted` | 刪除空系統 | `template_system` | `category_id`、`name` | 空值 |
| `template_item.created` | 新增範本項目 | `template_item` | 空值 | `system_id`、`sequence`、`title`、`instruction`、`inspection_points` |
| `template_item.updated` | 覆蓋範本項目 | `template_item` | 僅包含變更欄位 | 僅包含變更欄位 |
| `template_item.deleted` | 刪除範本項目 | `template_item` | `system_id`、`sequence`、`title`、`instruction`、`inspection_points` | 空值 |
| `project.template_applied` | 單項或整系統套用至專案；每次非空套用恰一筆 | `project` | 空值 | `source_type`（`item`／`system`）、`source_id`、`source_name`、`item_count` |

`template_item.inspection_points` 以順序保存各查核項次、檢查標準、實測欄位與照片需求；不含資料庫主鍵或稽核欄位。`project.template_applied` 的 `entity_id` 與 `project_id` 都是目標專案 UUID。

<a id="template-suggestion-事件"></a>
### 0.6.x 範本建議事件（#314）

依 [TPL-R35](../template-system/spec.md#template-suggestions)及[版本與審核留存裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)登記；建立即為首次送審，不另設 created 事件。entity_type 為 template_suggestion、entity_id 為建議 ID；共用 actor／時間欄位照舊，不覆寫歷次事件。五種新事件都具來源專案脈絡，因此依 ALG-R24 標 `project_scoped=true`，`AuditLog.project_id` 必填來源專案 UUID；即使跨專案審核，仍須能以來源專案篩選找回提議歷程。完整內容讀不可變修訂與審核紀錄，不在事件重複整份結構。

| 事件代碼 | 什麼時候寫 | entity_type | project_scoped | before | after |
|---|---|---|---|---|---|
| `template_suggestion.revised` | 保存不同內容修訂 | `template_suggestion` | true | 原 revision_id、content_sha256 | 新 revision_id、content_sha256 |
| `template_suggestion.submitted` | 首次提出或退回後重送 | `template_suggestion` | true | 首次空值；重送只記 status=RETURNED | 首次記 proposer_id、來源專案／項目 ID、revision_id、content_sha256、status=PENDING；重送只記 status=PENDING |
| `template_suggestion.returned` | 管理者附原因退回 | `template_suggestion` | true | status=PENDING | status=RETURNED、review_id、reviewed_revision_id、reviewer_id、reason |
| `template_suggestion.approved` | 核准並建立新範本 | `template_suggestion` | true | status=PENDING | status=APPROVED、review_id、reviewed_revision_id、reviewer_id、template_id、category_id、system_id |
| `template_suggestion.withdrawn` | 本人撤回未核准件 | `template_suggestion` | true | status=PENDING／RETURNED | status=WITHDRAWN |

`revised` 只記修訂 ID／雜湊的變更；重送的 `submitted` 只記 RETURNED → PENDING，不重複未變的修訂或來源欄位，符合 ALG-R09。首次 `submitted` 是新件，before 空值、after 記新增欄位；不再另寫一筆 created。重送版本的精確關聯由狀態歷程（revision_id、對應 AuditLog.id）追溯。

核准同交易另寫既有 `template_item.created`（TPL-R25／ALG-R32），entity_id 是新範本；它是全域範本庫事件，`project_scoped=false`、`project_id` 為空，before／after 形狀完全沿用既有目錄，**不新增** suggestion_id、revision_id 或 project_id。關聯只放在 template_suggestion.approved 的 template_id 與受審版本／審核 ID；不寫 created_from_project。理由：範本獨立於來源專案，建議的來源脈絡由 approved 保存，不能因新功能改動既有建庫事件契約。失敗、非法轉換、過期 expected 欄位與無變更保存不寫成功事件；任一稽核失敗即與業務變更回滾。驗收依 TPL-AC39、AC42 與 T16／T17，未宣稱已實作。

<a id="專案權限與生命週期事件"></a>
<a id="模組權限事件"></a>
## 管理權與生命週期事件

以下事件碼／欄位是依 [#1071 固定角色與管理權](https://github.com/speko-tw/inspect-flow/issues/1071)、[負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040) 的規格設計；沿用ALG-R05～R10與R14的操作者、UTC時間、欄位保護及交易規則。不得把三種全域管理權建成專案內第四種管理權。事件中的role使用本工作固定角色契約，不新增自訂權限碼。

| 事件代碼 | 觸發／對象 | 必要before／after及專案脈絡 |
|---|---|---|
| `user.management_right_changed` | 系統管理員對目標人員授予／收回人員管理、跨專案管理、範本管理；entity_type=user | `before={management_rights:[...已授權key...]}`、`after={management_rights:[...已授權key...]}`；key 僅 people、all_projects、templates 並排序；project_id 為空；無變化不寫 |
| `user.management_right_grant_denied` | 非系統管理員嘗試授予／收回管理權；entity_type=user | after包含目標user_id、企圖變更的三管理權、reason；獨立交易的安全拒絕事件，不冒充成功事件；project_id為空 |
| `project.manager_transferred` | 執行專案經理轉移；entity_type=project | project_id、from_user_id／to_user_id及兩人成員角色的完整前後值；與兩人變更同一交易，任何失敗全部回滾；不另仿造一般角色變更成功事件；原經理退出專案時 `after.from_role` 為空值；Admin 代為轉移時 `after.reason` 記必填原因 |
| `project.manager_assigned` | 專案沒有啟用中經理時，Admin 或跨專案管理者指定經理（非成員自動加入）；entity_type=project | project_id、`user_id`（被指定者）、`assigned_by`（指定者）、`was_member`，原本已是成員時另記 `previous_role`（指定前的固定角色）；同一交易，不另寫一般角色變更事件（[負責人 2026-12-19 裁定 1](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7859733886)） |
| `project.lifecycle_changed` | 專案結案、封存、恢復、提出／取消移出申請、線上移出、正式銷毀、測試／示範專案直接刪除（action=`direct_deleted`）；entity_type=project | project_id、project_code／name快照、action、狀態前後值；恢復含原因；移出含目錄卡、封存包ID、報告編號／版次與hash、保管人及位置；Admin報告匯出例外含理由；銷毀含保存期滿、無保全與核可依據；直接刪除含原 UUID、專案代號與名稱快照、`issued_report_count=0` 的提交時驗證結果、操作者及刪除原因（操作介面有填寫時記錄；DOM-R95 未規定必填），不含封存包、保管人、保存期或核可欄位，且不得與移出／銷毀的 action 混用；事件保留且可查，不改寫既有稽核 |
| `company.active_changed` | 公司停用／啟用；entity_type=company | is_active 前後值、原識別、操作者與 UTC 時間；僅未刪除公司可啟用；明確連帶停用者逐人另記 user.active_changed，不把公司停用當成人員自動停用 |
| `user.deleted` | 人員刪除；entity_type=user | `before={username,name_zh,branch,company_id,deleted_at,cleared_fields}`、`after=null`；branch 為 physical／retired；company_id 可為 null；只留必要姓名快照與欄位名稱，不留被清除值；與主檔清除／憑證撤銷／永久停用同交易，歷史 actor_snapshot 不變 |
| `company.deleted` | 公司刪除；entity_type=company | `before={name,vendor_code,branch,deleted_at,reference_count,contact_count}`、`after=null`；vendor_code 可為 null；保留必要公司識別與清除／引用數量，不留窗口完整聯絡值；旗下無人員；識別保留或公司退場與事件同交易，不 cascade 報告或 ProjectCompany |
| `user.permission_migrated` | P3經確認清單轉換目標人員；entity_type=user；操作者為內建 admin（系統事件） | entity_id 為被轉換人員；`before`／`after` 兩側都有 `conversion_id`（同一次轉換共用）、`plan_digest`（轉換計畫的 sha256）、`confirmed_by`（負責人確認者），另只記有變動的 `management_rights`（已授權 key 的排序清單）與 `project_roles`（`{project_id: 固定角色}`，before 為 null）；與該人員轉換資料同交易；保留舊權限事實但不重新生成人工授予事件；project_id為空，跨專案角色映射保存在事件前後值（欄位形狀為 #1083 實作時的規格設計）|

新事件不得包含報告正文、照片內容、密碼或token。公司業務角色contractor／supervisor與人員固定角色是不同資料；業務角色變更仍用project.updated，不因本節轉成管理權事件。

## 專案事件

本節依 [#1071 固定角色與管理權](https://github.com/speko-tw/inspect-flow/issues/1071) 的專案及成員操作範圍登記；事件碼沿用既有識別，觸發與欄位以本節固定角色契約為準。歷史事件不重新歸因，不能再以舊任務N／建立者角色設定作新流程前置。

| 事件代碼 | 什麼時候寫 | `entity_type` | `before` | `after` |
|---|---|---|---|---|
| `project.created` | 新增專案且指定啟用中的專案經理，與該初始成員加入事件在同一交易；任一失敗全回滾 | `project` | 空值 | `project_code`、`name`、`company_role`、`manager_user_id` |
| `project.updated` | 修改專案基本欄位（DOM-R66）；沒有變動不寫；改本公司角色（DOM-R76）沿用此事件，不另登記 | `project` | 有變動的欄位（含 `company_role`） | 同左；`company_role` 有變動時另含 `company_role_change_reason`（原因） |
| `project_member.assignment_denied` | 未符合固定角色／經理保護而被拒絕的角色指派或修改，依ALG-R28記錄獨立交易安全事件；不使用外部可用／可指派旗標 | `project_member` | 空值 | `project_id`、`user_id`、企圖指定的固定 `role`、`reason`（`self_role_change`、`manager_protected`、`self_assignment`、`self_created_account`）；移出被拒時 `role` 為空值 |

- project_member.assignment_denied 與 user.management_right_grant_denied 是 ALG-R14「拒絕不留成功紀錄」的安全事件例外，依ALG-R28獨立交易保存；一般狀態／輸入拒絕不變造為成功事件。舊 module_permission.grant_denied 只保留歷史讀取。
- `project.created`、`project.updated` 與事件目錄其他事件一樣不得含密碼或 token（ALG-R08）。

<a id="inspection-planning-事件"></a>
## `inspection-planning` 事件

依 `inspection-planning` IP-R03、IP-R04、IP-R10、IP-R17、IP-R20、IP-R26、IP-R34 登記 Plan／Task 與專案查核項目變更事件，包括 ProjectZone 管理、Task 地點、Task 名稱、草稿 Task 查核項目替換、刪除、取消、恢復、專案查核項目停用與恢復，以及 KD-55 選擇與修改內容。每次成功變更依下表記錄；失敗或回滾不得留紀錄，且事件須與領域變更在同一交易內寫入。欄位依 ALG-R07～ALG-R10，刪除事件保存分區名稱與所屬 Project ID，避免依賴已刪除實體。

| 事件代碼 | 什麼時候寫 | `entity_type` | `before` | `after` |
|---|---|---|---|---|
| `inspection_plan.completion_date_changed` | 修改預定查完日（ALG-R33） | `inspection_plan` | `planned_completion_date`，日期字串或 JSON null | 修改後的日期字串或 JSON null；與 Plan 寫入同交易 |
| `project_zone.created` | 新增專案分區 | `project_zone` | 空值 | `project_id`、`name` |
| `project_zone.updated` | 修改分區名稱 | `project_zone` | 有變動的 `name` | 同左 |
| `project_zone.deleted` | 刪除未被 Task 引用的專案分區 | `project_zone` | `project_id`、`name` | 空值 |
| `inspection_task.deleted` | 硬刪除 DRAFT Task | `inspection_task` | `project_id`、`status`、`item_count`；可選 task_name 保存事件當下任務名稱 | 空值 |
| `inspection_task.cancelled` | 取消 PENDING／IN_PROGRESS Task | `inspection_task` | 變更前 `status` | `CANCELLED`、取消原因；可選 task_name 保存事件當下任務名稱 |
| `inspection_task.restored` | 恢復已取消 Task | `inspection_task` | `CANCELLED` | 恢復後 `status`；可選 task_name 保存事件當下任務名稱 |
| `inspection_task.location_updated` | 修改 Task 地點 | `inspection_task` | 有變動的 `zone_id`、`location_text` | 同左；可選 task_name 保存事件當下任務名稱 |
| `inspection_task.renamed` | 修改 Task 名稱且新舊名稱不同（名稱未變不寫） | `inspection_task` | 修改前的 `name` | 修改後的 `name` |
| `inspection_task.items_updated` | 替換 DRAFT Task 的查核項目集合（新集合與目前相同時不寫） | `inspection_task` | 修改前的項目，格式為 `items`：`{項目 ID: 名稱}` 對照 | 修改後的項目，格式同左；可選 task_name 保存事件當下任務名稱 |
| `project_inspection_item.created` | 依 IP-R34 直接建立專案查核項目 | `project_inspection_item` | 空值 | `project_id`、`title`；與項目及全部子結構同交易，失敗回滾 |
| `project_inspection_item.updated` | 修改專案查核項目並選擇是否重新查核 | `project_inspection_item` | 有變動的 `title`／`instruction`，以及重新查核選擇 | 修改後欄位與重新查核選擇 |
| `project_inspection_item.deleted` | 刪除未被任何 Task 明細引用的專案查核項目（IP-R21）；含草稿與已取消的引用一律拒絕 | `project_inspection_item` | `project_id`、`title` | 空值 |
| `project_inspection_item.deactivated` | 停用來源項目（IP-R26）；同狀態不寫 | `project_inspection_item` | `is_active=true`、一律保留 `title` | `is_active=false`、`title` |
| `project_inspection_item.reactivated` | 恢復來源項目（IP-R26）；同狀態不寫 | `project_inspection_item` | `is_active=false`、一律保留 `title` | `is_active=true`、`title` |

`inspection_task.location_updated` 的 `zone_id` 與 `location_text` 可為空值，以表達移除分區或補充文字。`inspection_task.items_updated` 的 `items` 用 `{項目 ID: 名稱}` 對照而非陣列，因為 ALG-R10 會把陣列排序，元素為物件時無法比較；對照表同時保留 ID 與名稱且不依賴順序。Task 刪除、取消、恢復、地點修改、名稱修改、草稿 Task 查核項目替換及專案查核項目修改、刪除、停用與恢復事件，均須與對應資料變更在同一交易內寫入；草稿 Task 查核項目替換失敗或回滾時不留事件。`project_inspection_item.updated` 每次都記錄重新查核選擇；未改變的標準文字欄位不重複記錄。

<a id="completion-validation-事件"></a>
## `completion-validation` 事件

依 [CMV-R17、CMV-AC26](../completion-validation/spec.md#需求) 登記完成後更正與改善複查事件。兩者都帶專案脈絡，依 ALG-R24 標記 `project_scoped` 並填 `project_id`；與各自的資料變更在同一交易寫入，更正無變動時不寫事件。

| 事件代碼 | 什麼時候寫 | `entity_type` | `entity_id` | `project_scoped` | `before` | `after` |
|---|---|---|---|---|---|---|
| `inspection_task.corrected` | 完成後更正結果或照片資料 | `inspection_task` | Task ID | `true` | 更正前的目標與欄位值 | `project_id`、更正目標、變更後欄位值及原因（若有） |
| `inspection_result.follow_up_registered` | 登記改善複查 | `inspection_result` | Result ID | `true` | 空值 | `project_id`、Task、項次、複查結果、說明、照片數 |

<a id="field-evidence-事件"></a>
## `field-evidence` 照片圖層事件

由 [FEV-R14／R24、AC21／AC36](../field-evidence/spec.md#需求) 的 T5 登記與實作；四個事件均與照片變更同交易寫入，必填照片所屬 `project_id`。

| 事件代碼 | 什麼時候寫 | `entity_type`／`entity_id` | 標記 | `before` | `after` |
|---|---|---|---|---|---|
| `evidence.photo_deleted` | 每次成功軟刪除；每次都寫（ALG-R16） | `evidence`／照片 UUID | `always_write`、`project_scoped` | `task_id`、`item_id`、`caption`（可空）、`point_ids` | 空值 |
| `evidence.photo_updated` | 註記或對應實際變動；無變動不寫 | `evidence`／照片 UUID | `project_scoped` | 只有變動的 `caption`（可空）、`point_ids` | 同名欄位新值 |
| `evidence.office_version_edited` | 每次套用或維運重產，同參數重送也寫 | `evidence`／照片 UUID | `always_write`、`project_scoped`，允許系統維運 | `edit_params`、`rule`（舊資料可空）、`reason=null`（非前次原因快照） | 本次 `edit_params`、`rule`、`reason`（`edit`／`label_rule_change`） |
| `evidence.layer_updated` | 實際圖層顯示設定或三欄覆寫變動時；無變動不寫 | `evidence`／照片 UUID | `project_scoped`；`project_id` 取照片所屬專案 | `layer: {enabled, corner, offset_x, offset_y, size, style, overrides: {project_name, item_name, inspection_location}}`；`labels: {project_name, item_title, location, uploader_name, uploaded_at}`，保存修改前完整值 | 同名 `layer` 與 `labels`，保存修改後完整值 |

- 操作者、UTC 伺服器時間與身分快照由共用入口保存；維運依 FEV-D21 記內建 admin。所有拒絕或回滾不留照片事件；已刪除照片重送依 FEV-AC15 拒絕，不是另一次成功刪除。
- 依 ALG-R09 的事件欄位例外，實際圖層異動事件的 `before`／`after` **一律記錄**完整 `layer`（含三欄覆寫）與解析後五欄 `labels`，即使其中個別欄位未改也保留，不只記影像顯示文字或取整後數值。未覆寫的鍵依 FEV 契約省略，明確空字串保留；不改來源快照，姓名／時間不可覆寫。
- `labels.uploaded_at` **必須**是原始 UTC ISO 8601 時間（舊資料無來源為 `null`），遵守 API-R09，**不得**存照片上的時區／分鐘顯示字串。事件時間沿用 `AuditLog.created_at`，照片詳情的 `occurred_at` 亦回 UTC；操作者及寫入當下身分快照沿用共用入口與 ALG-R29。
- 與圖層資料及 OFFICE 重產同一交易；失敗回滾。既有 `evidence.office_version_edited` 每次套用仍寫入，不因 layer 無變動而省略。依 ALG-R24 必填 `project_id`。
- 專案內照片詳情依 FEV-R24，向具該專案查核人員以上角色者回傳此照片的圖層歷程，系統管理員保留既定例外；這不放寬 ALG-R22 的 Admin 全域稽核查詢。詳情 API 的分頁與照片／Task／專案隔離由 FEV 規格定義。

<a id="authentication-事件"></a>
## `authentication` 事件

依 [AUT-Q6](../authentication/spec.md#aut-q6) 裁定登記；只記旗標與時間，不記密碼、雜湊或 token（ALG-R08、AUT-R41）。欄位名稱不含 `password`，ALG-AC06 的掃描照常適用。

| 事件代碼 | 什麼時候寫 | `entity_type` | 標記 | `before` | `after` |
|---|---|---|---|---|---|
| `user.password_set` | 設定或變更本地密碼：首次設定 `admin` 密碼（系統事件，ALG-R18）、`admin` 重設指令（ALG-R21）、Service 入口（含 Admin 新增使用者時設的臨時密碼）、本人變更密碼、寄信重設、接受邀請設定密碼（AUT-R39、R58、R62、ALG-R39） | `user` | 每次都寫；得為系統事件 | `is_temporary`（設定前的 `must_change_password`）；之前沒有密碼時為空值 | `is_temporary`（設定後的 `must_change_password`） |
| `user.invitation_sent` | 管理者 HTTP 寄送／重寄請求成功排程，與邀請及待寄寫入同交易；不表示送達，actor=目前管理者 | `user` | 一般請求事件 | null | invitation_id、delivery_id、state（queued 或 dry-run）、requested_at |
| `user.invitation_accepted` | 本人成功接受，與消耗 token 及設密碼同交易；actor=該帳號本人（ALG-R05／R39） | `user` | 郵件本人事件 | invitation_id、account_activation（pending_invitation） | invitation_id、account_activation（ready）、accepted_at |
| `user.invitation_revoked` | 管理者 HTTP 成功撤銷，與作廢邀請同交易；actor=目前管理者 | `user` | 一般請求事件 | invitation_id、revoked_at（null） | invitation_id、revoked_at |
| `user.locked` | 帳號因連續登入失敗被鎖（AUT-R28） | `user` | 系統事件 | 空值 | `locked_until`（解鎖時間，API-R09 格式） |

寫入時機由 `authentication` 驗收（AUT-AC49～AUT-AC51、AUT-AC62）。

公司帳號登入事件（#1244，欄位白名單見 ALG-R46）：

| 事件代碼 | 什麼時候寫 | `entity_type` | 標記 | `before` | `after` |
|---|---|---|---|---|---|
| `user.external_synced` | 公司登入時有欄位被公司帳號的值寫入或覆蓋 | `user` | 公司登入本人事件 | 變動欄位的舊值（遮蔽） | 變動欄位的新值（遮蔽）、`source_changed`（來源改變的欄位）、`email_kept`（AD 換信箱但新信箱已被占用而保留原信箱，只記旗標、不記信箱） |
| `user.external_bound` | 既有本機帳號綁定公司帳號，與轉換、刪除密碼、登出裝置同交易 | `user` | 公司登入本人事件 | `auth_source`（local） | `auth_source`（external）、`method`（confirm／password）、`sessions_revoked`、`password_removed` |
| `user.company_login_allowed` | Admin 允許該帳號改用公司帳號登入一次 | `user` | 一般請求事件 | `company_login_allowed_until`（空） | `company_login_allowed_until`、`reason` |
| `user.external_unbound` | Admin 把外部帳號改回一般帳號，與清除外部識別、清除信箱已驗證、發臨時密碼、登出裝置同交易 | `user` | 一般請求事件 | `auth_source`（external） | `auth_source`（local）、`sessions_revoked`、`password_issued`（不含密碼）、`email_verified_cleared`、`reason` |

<a id="帳號與公司連結事件"></a>
## 帳號與公司連結事件

依 DOM-R22（負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29））登記。入口由 `domain-model` 的使用者 Service 實作，寫入時機由本規格驗收（ALG-R14、ALG-AC14、ALG-AC15）。

| 事件代碼 | 什麼時候寫 | `entity_type` | `before` | `after` |
|---|---|---|---|---|
| `user.username_changed` | `User.username` 被修改（DOM-R45）；只有具 Admin 權限的人能改，改前改後相同不寫 | `user` | `username` | `username` |
| `user.email_changed` | AUT-R60 正式生效的 `User.email` 修改且新舊值不同；本人公開確認記本人，Admin 強制更正記該 Admin；未接受邀請的誤植更正記管理者 | `user` | `email` | `email` |
| `user.created` | 帳號管理 API 成功建立帳號；只記錄必要識別資訊，不記錄密碼或聯絡方式 | `user` | 空值 | `username`、`name_zh`、`email`、`auth_source` |
| `user.company_changed` | `User.company_id` 改變：換公司、連結公司、解除連結（DOM-R47）；因此被清空的工號、部門、地點一併記下（ALG-R20） | `user` | `company_id`、`employee_no`、`department`、`location` | 同左 |
| `user.active_changed` | User.is_active 實際變更：停用／啟用；公司停用時選中的人員逐人記錄。重新啟用依當前固定角色與成員關係恢復，不提供舊模組／委派恢復清單；無專案或舊到期日不自動停用 | `user` | `is_active` | `is_active`；重新啟用時另記 `restored_project_ids`（保留成員身分的專案）、`removed_project_ids`（被移出的專案）、`demoted_project_ids`（原為經理、因專案已有其他啟用中經理而以工程師回去的專案；該專案另寫一筆 `project_member.roles_changed`，負責人裁定 2026-12-19，#1071）與 `cleared_task_ids`（被清空建議指派的任務），集合排序後保存，不清除未授權的歷史事實 |

- 值用 `username` 存放的小寫（DOM-R45）；`company_id` 沒有公司時是空值；欄位沒有值時記空值，不省略。
- 本系統人員一律依姓名、公司與固定角色／管理權處理；外部身分同步的資料覆蓋仍依ALG-R13記錄，與已移除的內外部授權分類不同。
- 歷史 user.account_expiry_changed 的YYYY-MM-DD／JSON null、user.external_flag_changed、module_permission.*、delegation／permission_bundle／creator_role、role.*及system_role_assignment.*等事件，以原事件碼、原before／after及actor_snapshot可供Admin唯讀查詢與篩選；保留歷史解碼／標籤支援但不提供這些舊機制的新寫入入口。本次不刪紀錄、不重寫欄位、不將舊role_ids套成新role。user.created仍不含is_admin，其變更由user.admin_changed記錄。歷史唯讀相容型別明列：`company.work_categories_updated`、`creator_role.changed`、`module_delegation.granted`、`module_delegation.revoked`、`module_permission.grant_denied`、`module_permission.granted`、`module_permission.revoked`、`permission_bundle.applied`、`permission_bundle.created`、`permission_bundle.deleted`、`permission_bundle.updated`、`role.created`、`role.deleted`、`role.updated`、`system_role_assignment.created`、`system_role_assignment.deleted`、`user.account_expiry_changed`、`user.external_flag_changed`、`work_category.created`、`work_category.deleted`、`work_category.updated`。

<a id="寫入時機"></a>
### 寫入時機

入口由 `domain-model` 實作，本規格驗收（DOM-R22、ALG-R14、ALG-AC11）：

| 事件 | 入口（`domain-model`） |
|---|---|
| `role.created`、`role.updated`、`role.deleted` | `Role` 新增、改名與修改權限、刪除（DOM-R20、DOM-R21；T7，[#135](https://github.com/speko-tw/inspect-flow/issues/135)） |
| `project_member.roles_changed` | 替 `ProjectMember` 指派與移除 `Role`（T7，#135） |
| `project_member.removed` | 把人移出專案（DOM-R36；T7，#135） |
| `user.admin_changed` | `User.is_admin` 修改（DOM-R06、DOM-R07；T7，#135） |

## 公司報告資料事件（#873）

`company.report_profile_updated`（修改，entity_type `company`）與公司資料同交易；可記欄位：`tax_id`、`report_name`、`report_name_en`、`address`、`phone`、`fax`、`email`、`website`、`logo_digest`，皆可清空，依既有規則只記有變動欄位。Logo 摘要用於辨識更換，不含影像、儲存鍵或公開網址。操作者與時間沿用既有單一入口。範圍變更（負責人指示，2026-11-29，[#873](https://github.com/speko-tw/inspect-flow/issues/873)），同 PR 配合 domain-model DOM-R82。

## Report 產製事件（#899 R2）

依 report-delivery RPT-R23 登記一筆產製失敗事件。該事件用 `CREATED` kind 表示新增失敗紀錄；不表示 Report 產製成功。attempt 與事件同交易，事件寫入失敗則 Report、attempt 及產物一併回滾。

| 事件代碼 | 什麼時候寫 | `entity_type` | `entity_id` | `project_scoped` | `before` | `after` |
|---|---|---|---|---|---|---|
| `report.generation_failed` | 新草稿的產製 attempt 失敗；每個失敗 attempt 恰一筆 | `report` | 新草稿 Report ID | `true` | 空值 | `attempt_id`、安全 `error_code`；B2 照片失敗時另有非空 `photo_ids` |

事件不含文件內容、儲存鍵、路徑或 converter／renderer 原始錯誤。操作者與時間由既有單一入口取得，`project_id` 必填；對應 ALG-R34。欄位形狀與 `CREATED` kind 是規格設計（非負責人裁定）。

## Report 表單與編號事件（#907 R3）

表單或文件編號成功修改時，與 Report 更新在同一交易寫一筆修改事件；無變動不寫。事件只記錄報告名稱、文字欄位與文件編號前後值，不記查核來源或產物內容。

| 事件代碼 | 什麼時候寫 | `entity_type` | `entity_id` | `project_scoped` | `before`／`after` |
|---|---|---|---|---|---|
| `report.form_updated` | 報告名稱或文字覆寫成功變更 | `report` | Report ID | `true` | `name`、`text_fields` |
| `report.document_number_updated` | 文件編號成功變更 | `report` | Report ID | `true` | `document_number` |

操作者、時間及專案脈絡由既有單一入口取得。事件欄位與同交易時點為規格設計（非負責人裁定），依 ALG-R05～R09、R24。


## 公司廠商資料事件（#1034、#1088）

依 domain-model DOM-R89 登記，與資料同交易、無變動不寫（ALG-R09）。範圍變更（負責人指示，2026-12-13，[#1023](https://github.com/speko-tw/inspect-flow/issues/1023#issuecomment-7656302400)），同 PR 配合 domain-model DOM-AC89。

| 事件代碼 | 什麼時候寫 | `entity_type` | `before`／`after` 欄位 |
|---|---|---|---|
| `company.vendor_profile_updated` | 廠商代碼、ERP 廠商代號、備註或承接工項有變動（修改；選填欄位可清空，只記有變動者） | `company` | `vendor_code`、`erp_vendor_code`、`remarks`、`work_scope` |
| `company.contacts_updated` | 公司聯絡窗口整批替換後內容改變（修改） | `company` | `contacts`（每位窗口一行文字：第幾位、姓名、職稱、遮罩後的手機與 Email、是否主要窗口；窗口順序是保存資料，只換順序也算變動） |

聯絡窗口的手機與 Email 屬個資，`company.contacts_updated` **不得**記完整值：手機只留最後三碼、Email 只留第一個字元與網域；只改了遮罩看不出的部分時，該窗口那一行附「聯絡方式已變更」。此遮罩是協調者判斷（現行規格沒有個資稽核規則），非負責人裁定。

### 公開郵件流程稽核（#1208）

| 編號 | 需求 | 強度 | 依據 | 驗收 |
| --- | --- | --- | --- | --- |
| ALG-R39 | 公開郵件 token 先驗證用途、期限、未消耗／未撤銷、綁定帳號與 email 及啟用狀態，成功後在該用途的 Service 內建立本人上下文；目前操作者入口據此填 token 所屬帳號，不能由 HTTP 參數指定 actor，不能沿用任意登入者或退回 admin。重設密碼、邀請設定密碼沿用 user.password_set；email 正式變更沿用 user.email_changed；確認／驗證完成與 token 消耗、資料修改、對應事件同交易。請求重設只寫不含輸入原文的應用日誌；無效或僅開頁不寫成功稽核。未驗證請求及非該用途寫入仍拒絕。 | 必須 | KD-79；AUT-R09、R57～R62；[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)；上下文機制為規格設計（非負責人裁定） | ALG-AC42 |
| ALG-R40 | 邀請事件 user.invitation_sent／user.invitation_accepted／user.invitation_revoked 必須登記於 authentication 事件目錄。管理者發起寄送／重寄或撤銷時，在該 HTTP 請求交易中與邀請／待寄紀錄更新一起寫入，actor 為目前管理者；sent 表示管理者的寄送請求已接受排程，不表示 SMTP 已送達。背景 worker 只更新寄送紀錄，不寫稽核、不保留或重建管理者 actor 上下文。接受時 actor=經 token 驗證的帳號本人（ALG-R05／R39），與 token 消耗及密碼設定同交易；另依 ALG-R39 寫 user.password_set。後備切換時，同交易寫 user.invitation_revoked 與 user.password_set，actor＝該管理者。各成功業務動作一筆事件，拒絕／回滾不寫，不因 worker 重試多寫。欄位只記目錄白名單 ID／狀態／時間，不含 token、雜湊、全文或 SMTP 憑證。 | 必須 | KD-79；#1212；事件碼、時點、actor 與欄位為協調者規格設計，非負責人裁定 | ALG-AC43 |

### 公司帳號登入稽核（#1244）

依 [KD-83](../../intents/03-decisions-and-stack.md#kd-83) 與 [`external-identity-sync`](../external-identity-sync/spec.md)；事件欄位為協調者設計，非負責人裁定。

| 編號 | 需求 | 強度 | 依據 | 驗收 |
| --- | --- | --- | --- | --- |
| ALG-R44 | 下列事件必須登記於 `authentication` 事件目錄：`user.external_synced`（登入時公司帳號的值寫入或覆蓋欄位，`before`／`after` 為有變動的欄位名稱與值）、`user.external_bound`（既有本機帳號綁定公司帳號，含 `method`：confirm＝按「是」或 Admin 允許後按「是」、password＝輸入原密碼，以及 `activation_ready`）、`user.company_login_allowed`（Admin 允許改用公司帳號登入一次）、`user.external_unbound`（Admin 改回一般帳號）。公司登入自動建帳沿用 `user.created`（ALG-R31），`after` 另記 `created_via=company_login`。每次登入至多一筆 `user.external_synced`，沒有任何欄位變動時不寫；公司帳號欄位變空而系統保留現值時，不寫「清除」事件，只在該欄位來源改為本機時併入同一筆事件的 `source_changed` 清單。 | 必須 | ALG-R13、R31；KD-20；EIS-R10、R12、R24 | ALG-AC47 |
| ALG-R45 | actor：公司登入通過驗證後建立「已驗證公司登入」的本人上下文（DOM-R14 的第三個例外）：自動建帳的 `user.created` 與其後的 `user.external_synced`，actor 為該新帳號自己；既有帳號的刷新與綁定（本人完成綁定確認）actor 為該帳號本人；Admin 的允許與改回一般帳號，actor 為該 Admin 並記原因。不得相信請求傳入的操作者，不得退回內建 `admin`（ALG-R05、R39）。與建帳、更新、綁定的資料變動同交易、全成功或全回滾。 | 必須 | ALG-R05、R39；DOM-R14 | ALG-AC48 |
| ALG-R46 | `before`／`after` 白名單：欄位名稱與值只限 `name_zh`、`department`、`employee_no`、`location`；`email` 與電話（`mobile`、`extension_1`）依 DOM-R89 的遮蔽樣式（電話後三碼、信箱首字元加網域），不記完整值；**不得**含權杖、`code`、`state`、PKCE 驗證碼、ID token、密碼或其雜湊。ALG-AC06 的欄位名稱掃描照常適用。 | 必須 | ALG-R08；DOM-R89 | ALG-AC49 |
| ALG-R47 | 登入成功與失敗、回呼驗證錯誤、拒絕原因只寫應用程式日誌（AUT-R40、AUT-Q6），不寫資料庫稽核；管理者的處理（允許、改回）才寫稽核。`user.external_bound`、`user.external_unbound` 與其他本機帳號資料異動（刪除密碼、登出裝置）不另寫事件，併入該事件的 `after` 摘要（`sessions_revoked`、`password_removed`、`password_issued`）。 | 必須 | AUT-Q6；ALG-R14 | ALG-AC50 |

## 資料

| 實體 | 共通結構（`database-foundation`） | 本規格定義 | 狀態 |
|---|---|---|---|
| `AuditLog` | UUID 主鍵、`created_at`、`created_by`（依 DBF-R14；稽核事件 ID 使用 uuid4，見 KD-07）；不含 `updated_at`、`updated_by` | `event_type`、`entity_type`、`entity_id`、`before`、`after`；新增可空值且有索引的 `project_id`（ALG-R01、ALG-R24），既有資料不回填 | 已凍結；`project_id` 待 #412 migration |

關聯：`User` 1—多 `AuditLog`（`created_by`）。`entity_id` 只存 UUID，不是外鍵（ALG-R03）。

**門檻比對**（參照[部分凍結](../README.md#partial-freeze)規則 1）：比對[開工門檻](../../intents/05-open-questions.md#gate)的 G-07 部分裁定及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-61、KD-62）；Report 狀態已由 [KD-75](../../intents/03-decisions-and-stack.md#kd-75) 與 `report-delivery` 定義。此處搜尋稽核、紀錄、歷程、刪除、保留、核可等字面。

| 實體 | 字面命中 | 結論 | 理由 |
|---|---|---|---|
| `AuditLog` | 報告選圖與核可（KD-34）涉及核可紀錄；Evidence 刪除與保留（KD-62） | 無關 | KD-34 已定不設獨立核可，核可紀錄若日後要有，是 Evidence 那一側的欄位；日後若要把核可寫進稽核紀錄，只是在事件目錄多登記一種事件，不改資料表（ALG-R13）。Evidence 刪除與保留政策已由負責人裁定（#542，2026-10-13 確認），見 [KD-62](../../intents/03-decisions-and-stack.md#kd-62)；這項政策與稽核紀錄的保留無關 |

## 介面

本規格的寫入部分不新增 API 端點；依 [ALG-Q2](#alg-q2) 裁定，查詢部分新增下列唯讀 API 與 Admin 頁面。對開發者的寫入介面如下；模組與函式名稱由計畫決定。

| 介面 | 內容 | 對應需求 |
|---|---|---|
| 程式介面 | 寫入稽核紀錄的單一入口：傳入事件代碼、被記錄的資料與 `before`、`after`；操作者與時間由入口填寫 | ALG-R05～ALG-R10 |
| 程式介面 | 事件目錄：事件代碼與各自宣告的欄位；其他規格在這裡登記自己的事件 | ALG-R07、ALG-R08、ALG-R11、ALG-R13 |

### 查詢 API

**已刪專案的查詢澄清（[負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)；規格澄清）**：project_id精確比對AuditLog已保存的project_id，不是要求目標Project仍存在。Project移出線上系統、正式銷毀或測試／示範專案直接刪除後，Admin仍可用原UUID檢索其已保存紀錄與事件快照；不得先查Project存在、INNER JOIN存活專案、cascade刪AuditLog，或為刪除Project重寫舊log。只有合法UUID在AuditLog中沒有符合全部篩選的保留紀錄時，才回200空頁。原先project_id為null的歷史不猜測回填。Admin限定、401／403、AND篩選、UTC邊界、cursor／limit、排序與共用錯誤契約全部不變。

| 介面 | 契約 | 權限與錯誤 | 對應需求 |
|---|---|---|---|
| `GET /api/v1/audit-logs?project_id=&actor_id=&from=&to=&event_type=&cursor=&limit=` | 回 `{items:[AuditLog 欄位（含 project_id、actor_snapshot）],next_cursor}`；依 `(created_at,id)` 降冪；`project_id` 精確比對 `AuditLog.project_id`，不提供時含所有紀錄；`actor_id` 精確比對 `created_by`，`event_type` 完全相符；`from`、`to` 為 UTC ISO-8601，含起不含迄；多條件 AND 篩選。`cursor` 為不透明字串，`limit` 預設 50、範圍 1–100。合法但不存在的 `project_id` 回 `{items:[],next_cursor:null}` | Admin 專用；未登入 401、非 Admin 403；格式錯誤、無效 cursor／limit 或 `from` 大於 `to` 回 422；不存在專案為 200 空頁；錯誤 envelope 與代碼依 API-R05、API-R07 | ALG-R22～ALG-R24 |
| `GET /api/v1/audit-logs/operators?project_id=&actor_id=&from=&to=&event_type=&cursor=&limit=` | 回 `{items:[{actor_id,actor_snapshot,username,is_deleted,count,last_at}],next_cursor}`；篩選與紀錄清單相同且以 AND 組合；`actor_snapshot` 取該操作者最新符合紀錄的快照，依 `(last_at,actor_id)` 降冪穩定分頁；刪除帳號的 `username` 為 null，僅提供刪除狀態，不以事件 payload 還原個資；`count` 等於同篩選與 actor_id 的紀錄清單總數 | Admin 專用、唯讀；未登入 401、非 Admin 403；篩選、cursor、limit 與時間錯誤沿用紀錄清單的 422 契約 | ALG-R22～ALG-R23、ALG-R37 |
| Admin 稽核查詢頁 | 呈現上述紀錄與專案、操作者、時間、事件類型篩選及 cursor 翻頁；只讀 | 僅 Admin 可進入 | ALG-R22、ALG-R23 |
| Admin 稽核查詢頁「依操作者」檢視 | 呈現操作者快照、符合條件的紀錄數與最近操作時間；可點入同篩選下該操作者的紀錄。檢視、篩選與已載入游標鏈由 URL 保存；使用載入更多追加資料，不顯示頁碼；手機以單層卡片呈現，不橫向捲動 | 僅 Admin 可進入；唯讀 | ALG-R37、UDS-R33～R34 |

以上查詢契約與 [admin-dashboard 介面](../admin-dashboard/spec.md#介面)一致；`project_id` 欄位及各篩選的比對依本規格 ALG-R24 與本表為準，該規格的 ADM-R07、ADM-R08 與 ADM-AC06、ADM-AC07、ADM-AC13 共同約束實作。`cursor` 不透明、`limit` 預設 50 且範圍 1–100、`from`／`to` 含起不含迄、`(created_at,id)` 降冪、`from` 大於 `to` 回 422，均為規格設計（非負責人裁定）；分頁鍵包含 UUID 依 API-R08，時間欄位輸出依 API-R09。錯誤代碼沿用 API-R07 的命名慣例，由共用 ErrorCode 列舉提供，不另在本規格指定代碼。

## 驗收條件

皆以 `make check` 內的自動化測試驗證，資料庫由 `alembic upgrade head` 建立；ALG-AC01～ALG-AC03、ALG-AC07 的測試放在 `backend/tests/db/`，CI 也對 PostgreSQL 執行（DBF-R10）。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| ALG-AC01 | 對空資料庫執行 `alembic upgrade head` 之後，一筆作為操作者的 `User` | 用 SQLAlchemy inspector 檢查 `audit_logs`；新增一筆欄位齊全的紀錄；再分別嘗試新增 `created_by`、`event_type`、`entity_type`、`entity_id` 各為空值的紀錄，以及 `created_by` 指向不存在 UUID 的紀錄 | 有 ALG-R01 的所有欄位，主鍵是 UUID；`before`、`after`、`project_id` 可空值，其餘不可空值；`project_id` 有索引且沒有外鍵；`created_by` 外鍵指向 `users.id`；沒有 `updated_at`、`updated_by`；第一筆成功，其餘每一次都被資料庫拒絕，筆數不變 | ALG-R01、ALG-R02 |
| ALG-AC02 | 同 ALG-AC01 | 用 inspector 列出 `audit_logs` 的外鍵；新增一筆 `entity_id` 為任何資料表都不存在的 UUID 的紀錄 | 唯一的外鍵是 `created_by`；新增成功 | ALG-R03 |
| ALG-AC03 | 已有一筆紀錄 | 以 ORM 修改它的 `after` 後 flush；以 ORM 刪除它後 flush；以 `session.execute` 對 `AuditLog` 執行 ORM 批次 `update`、`delete`；以 `connection.execute` 執行 Core 的 `update(audit_logs)`、`delete(audit_logs)`；以 `text()` 執行 `UPDATE`、`DELETE FROM` 各一組寫法：不加引號、表名加雙引號（`"audit_logs"`）、加 schema 前綴（SQLite 用 `main.audit_logs`，PostgreSQL 用 `public.audit_logs`）、關鍵字與表名大小寫混用（`uPdAtE AUDIT_LOGS`）、前面有空白與換行；再以 `text()` 執行 `INSERT INTO audit_logs ...` 與 `SELECT ... FROM audit_logs`；（issue #233，兩輪審查後改採保守判斷）另以 `text()` 驗證：只要敘述中任何位置同時出現修改動作關鍵字（`UPDATE`、`DELETE`、`REPLACE`、`MERGE`——涵蓋 `REPLACE INTO`、`INSERT OR REPLACE`、`INSERT ... ON CONFLICT ... DO UPDATE`、`MERGE`，以及以上任一種包在 `WITH`／CTE 裡，不論修改在 CTE 本身或 CTE 之後、CTE 之間夾 PostgreSQL 的 `SEARCH`／`CYCLE` 子句）與 `audit_logs` 識別字（不分大小寫、可加引號與 schema 前綴），無論兩者實際語法位置關係、也無論關鍵字之間或關鍵字與表名之間是否夾 `/* */`、`--` 註解，都拒絕；`TRUNCATE` 敘述只要出現 `audit_logs` 識別字（不論在表清單第幾個、`*`／逗號前後是否有空白），或帶 `CASCADE`（不論對哪個資料表），也都拒絕；再驗證 `ON CONFLICT DO NOTHING`、SQLite 的 `INSERT OR IGNORE`、純新增（含值或 `RETURNING` 子句的字面文字恰好含關鍵字字樣者）、純讀取，以及不含 `audit_logs` 的其他敘述；`audit_logs` 識別字判斷改用 ASCII-only 不分大小寫（避免 Unicode 大小寫折疊，例如 `İ` 被誤判為 `i`）；再以 `text()` 驗證：PostgreSQL 的 `E'...'` 逸出字串（SQLite 不支援此語法，此處只驗證攔截器在送到資料庫前就先行判斷、與資料庫本身是否支援語法無關）內含反斜線跳脫引號（`E'\''`）的 upsert 仍被拒絕（正規化不會把跳脫的引號誤判成字串結尾而漏看後面的修改動作）；雙引號識別字內容經去除跳脫後完全等於 `audit_logs`（ASCII-only 不分大小寫）才視為 `audit_logs`，否則視為不相關的識別字（佔位處理，內容不再被當成一般 SQL 掃描），因此 `"audit_logs archive"`、`SELECT "UPDATE audit_logs" FROM other`、以及使用外觀相似字元（如 `İ`）的 `"audİt_logs"` 都不被誤判為 `audit_logs` 或修改動作關鍵字；反引號與 `[ ]` 識別字**不**做內容解析（PostgreSQL 的 `[` 是陣列／下標語法，不是識別字引號，嘗試比對配對括號曾經吞掉後面真正的修改動作，改採不吞內容的保守做法）：SQLite 的 `` `audit_logs` ``／`[audit_logs]` 精確引用因此仍會被偵測到，但 `` `audit_logs archive` ``／`[audit_logs archive]` 之類名稱裡剛好含 `audit_logs` 或關鍵字字樣的不同資料表會被誤擋（已知限制）；`ARRAY[[1, 2], [3, 4]]`、`ARRAY[(SELECT count(*) FROM audit_logs)]` 之後接 `UPDATE audit_logs` 的敘述驗證陣列語法不會吞掉後面的修改動作；PostgreSQL 的 `U&"..."` Unicode 逸出識別字（含 `UESCAPE`）不解碼跳脫序列，只要敘述同時出現修改動作與 `U&"` 識別字就一律保守視為可能指向 `audit_logs` 而拒絕（含與 `audit_logs` 無關的識別字，已知限制）；PostgreSQL 的 dollar-quoted 字串（`$$...$$`）與 `standard_conforming_strings = off` 的非 `E` 前綴逸出字串無法用字串比對可靠辨識，不在本條驗收範圍，改由 [#232](https://github.com/speko-tw/inspect-flow/issues/232) 的資料庫層保護涵蓋；再以 `text()` 驗證：不帶 `audit_log_ddl_allowed` 執行選項的一般連線上，`DROP TABLE audit_logs`（含 `IF EXISTS`、加引號、schema 前綴）、`ALTER TABLE audit_logs`（`RENAME`、`DROP COLUMN`、`ADD COLUMN` 一視同仁，不分是否具破壞性）、以及 `DROP TABLE` 其他資料表帶 `CASCADE`（比照 `TRUNCATE ... CASCADE` 的理由）都被拒絕；帶 `audit_log_ddl_allowed=True` 執行選項的連線上，前述 DDL 都成功執行，但 `UPDATE`／`DELETE`／`TRUNCATE audit_logs` 仍被拒絕（此選項只豁免 DDL 檢查）；以 `alembic upgrade`／`downgrade` 執行 T1 的 migration（往返 upgrade→downgrade→upgrade）在 `backend/alembic/env.py` 設定該執行選項後照常成功 | ORM 的四次、Core 的兩次與 `text()` 的十次修改、刪除（共 16 次）都被拒絕；重新讀取時，筆數與內容都和操作前相同；`text()` 的新增與讀取、ORM 新增紀錄、讀取其他資料表都成功，不被誤擋；issue #233 保守規則涵蓋的每種寫法都同樣被拒絕，資料不變；`ON CONFLICT DO NOTHING`、`INSERT OR IGNORE`、字面文字恰好含關鍵字字樣的純新增、純讀取都成功執行，不被誤擋；帶跳脫引號的 `E'...'` upsert 仍被拒絕；雙引號識別字內容不等於 `audit_logs` 的敘述都成功執行、內容等於的則被拒絕；陣列語法之後的 `UPDATE audit_logs` 都被拒絕；`U&"..."` 識別字搭配修改動作的敘述都被拒絕；一般連線上的 `DROP TABLE`／`ALTER TABLE audit_logs` 與帶 `CASCADE` 的 `DROP TABLE` 都被拒絕，資料與 schema 不變；帶執行選項的連線可以成功執行這些 DDL，但仍無法 `UPDATE`／`DELETE`／`TRUNCATE`；一律拒絕修改動作與 `TRUNCATE`、完全不看執行選項（因此帶執行選項的連線上，`UPDATE`／`DELETE`／`INSERT ... ON CONFLICT ... DO UPDATE` 即使敘述裡別處出現 `DROP`／`ALTER` 字樣，例如 `AS [DROP]` 別名，也被拒絕；`Connection` 與 `Session.connection(execution_options=...)` 兩種取得連線的方式都驗證）；關鍵字與引號識別字、字面值之間不夾空白的寫法（`DELETE FROM"audit_logs"`、`DROP TABLE"audit_logs"`、`main."audit_logs"`、`"x"."audit_logs"`）都被拒絕；migration 往返正常完成；保守規則已知會誤擋部分同時修改別的資料表又讀取 `audit_logs` 的敘述、帶 `CASCADE` 卻與 `audit_logs` 無關的 `TRUNCATE`／`DROP`、名稱含 `audit_logs`／關鍵字字樣的反引號或 `[ ]` 識別字、與 `audit_logs` 無關的 `U&"..."` 識別字，以及一般連線上對 `audit_logs` 做的任何 `ALTER TABLE`（即使只是新增欄位），記在 `app/models/audit_log.py` 模組說明的「已知限制」 | ALG-R04 |
| ALG-AC04 | 初始化後的資料庫（有內建 `admin`）與另一位已登入的 `User` U；以可控時間固定現在時刻 | 不在 HTTP 請求中寫一筆紀錄；在已綁定 U 的請求範圍內寫一筆；在沒有登入者的請求範圍內寫一筆；呼叫端試圖自行指定操作者或時間 | 第一筆的 `created_by` 是 `admin`，第二筆是 U，兩筆的 `created_at` 都等於固定的時刻；第三次被拒絕、不寫入；入口不接受操作者與時間參數 | ALG-R05 |
| ALG-AC05 | 一個交易單位（DBF-R09） | 在同一個交易裡修改一筆 `Company`、寫一筆紀錄，然後拋出例外；另一個交易裡修改同一筆 `Company` 後，用未登記的事件代碼寫紀錄 | 兩次都回滾：`Company` 不變，`audit_logs` 沒有新紀錄 | ALG-R06 |
| ALG-AC06 | 事件目錄已登記user.admin_changed；另有歷史role.updated紀錄 | 寫未登記碼、向user.admin_changed多送password_hash、送before／after相同的is_admin；掃描事件宣告；Admin讀原歷史紀錄 | 三種非法寫入均拒絕且筆數不變；事件宣告沒有password／secret／token／session欄位；歷史紀錄可按原碼及原欄位讀取，但不因此放行新role.updated寫入 | ALG-R07、R08、R09 |
| ALG-AC07 | 初始化後的資料庫，固定角色成員及三種管理權事件目錄 | 逐一寫入現行第一批事件，管理權集合故意未排序、UUID使用uuid.UUID物件；再讀資料庫及一筆舊集合角色事件 | 現行事件成功；event_type／entity_type／entity_id與輸入一致；UUID正規化字串、管理權集合排序；新加入成員before.role為null、角色變更前後一律保留project_id／user_id；移出after為null。歷史role_ids等集合原樣讀取不被重寫 | ALG-R09、R10、R11 |
| ALG-AC08 | 對空資料庫執行 `alembic upgrade head` 之後 | 執行初始化指令（DOM-AC43 的成功案例）；再重跑一次（`admin` 尚未設定密碼，DOM-AC44 的甲案例） | 兩次都成功，`audit_logs` 都是 0 筆 | ALG-R12 |
| ALG-AC09 | 事件目錄；測試結束後還原 | 在測試中登記一個測試用事件（`entity_type = user`，三個欄位），寫入一筆再讀回；比對寫入前後的 `alembic heads` 與 `audit_logs` 欄位 | 寫入與讀回成功；migration head 與欄位都沒有變 | ALG-R13 |
| ALG-AC10 | 事件目錄 | 逐一檢查所有已登記的事件代碼 | 每個代碼都符合 ALG-R07 的格式，且「資料」段等於該事件的 `entity_type` | ALG-R07 |
| ALG-AC11 | 兩位啟用Admin、專案經理、普通成員及專案P；業務Service可用 | 加入成員並指定固定角色、改為另一固定角色、移出成員、轉移經理、收回一位Admin的is_admin、嘗試收回最後Admin、停用非Admin；各操作注入稽核失敗 | 每次成功操作同交易恰一筆對應成功事件，created_by均為目前操作者；新加入不允許無角色、固定角色定義不能改名／新增／刪除；轉移兩人成員變更與事件全成功或全回滾；最後Admin被拒無成功事件；稽核失敗不留業務資料變更 | ALG-R14、R26、R28 |
| ALG-AC12 | 初始化後的資料庫（有內建 `admin`）；事件目錄已登記 `authentication` 事件 | 在沒有登入者的請求範圍內寫一筆 `user.locked`、一筆 `user.password_set`；在已綁定 U 的請求範圍內寫一筆 `user.locked`、兩筆 `before`、`after` 相同的 `user.password_set`；另在沒有登入者的請求範圍內寫一筆 `user.admin_changed`（`user.password_set` 未宣告為系統事件） | 兩筆 `user.locked` 都寫入成功，`created_by` 都是內建 `admin`（含已綁定 U 的那筆）；沒有登入者的 `user.password_set` 與 `user.admin_changed` 都被拒絕；U 的兩筆都寫入成功，`created_by` 是 U | ALG-R15、ALG-R16、ALG-R17 |
| ALG-AC13 | 初始化後的資料庫（有內建 `admin`，尚未設定密碼）；事件目錄已登記 `user.password_set`；以可控時間固定現在時刻 | 在沒有登入者的請求範圍內，以首次設定的公開路由的方式（宣告為系統事件）寫一筆 `user.password_set`；在同樣沒有登入者的請求範圍內，不宣告為系統事件再寫一筆；在已綁定 U 的請求範圍內，不宣告再寫一筆 | 第一筆寫入成功，`created_by` 是內建 `admin`，`before` 為空值、`after.is_temporary` 為 `false`；第二筆被拒絕，筆數不變；第三筆寫入成功，`created_by` 是 U；宣告為系統事件的呼叫對其他事件（例如 `user.admin_changed`）仍被拒絕 | ALG-R18 |
| ALG-AC14 | 初始化後的資料庫；具 Admin 權限的操作者 A、本系統帳號 U（`username = anna.deng`）；`domain-model` 的使用者 Service 可用 | 以 A 把 U 的 `username` 改為 `Anna.D`；再改為 `anna.d`（與上一次存放的值相同）；以 A 嘗試改成已被使用的名稱；掃描事件目錄中這兩種事件的宣告欄位 | 第一次恰有一筆 `user.username_changed`，`entity_id` 是 U，`created_by` 是 A，`before.username` 為 `anna.deng`、`after.username` 為 `anna.d`（小寫）；第二次、被拒絕的那次都沒有紀錄；事件代碼符合 ALG-R07 格式，宣告欄位沒有 `password`、`secret`、`token`、`session` 字樣 | ALG-R14、ALG-R19 |
| ALG-AC15 | 公司 A、B；具 Admin 權限的操作者 A0；本系統帳號 U 屬於公司 A，`employee_no`、`department`、`location` 都有值；沒有公司的帳號 V | 以 A0 依序：把 U 的 `company_id` 改為 B；把 U 的 `department` 單獨改成新值（`company_id` 不變）；為 U 重新填入三個欄位後把 `company_id` 改為空值；把 V 的 `company_id` 設為 A；以會使工號重複的值把 U 改到 A（被資料庫拒絕） | 第一次恰有一筆 `user.company_changed`，`before` 是 A 與三個欄位的原值，`after` 是 B 與三個空值；第二次沒有紀錄；第三次一筆，`after.company_id` 為空值、三欄為空值；第四次一筆，`before.company_id` 為空值；被拒絕的那次沒有紀錄；`created_by` 都是 A0 | ALG-R14、ALG-R19、ALG-R20 |
| ALG-AC16 | 初始化後的資料庫；`admin` 已設定過一次密碼 | 執行 `admin` 重設指令一次（兩次輸入相同的有效密碼）；再執行一次兩次輸入不同的指令 | 第一次恰有一筆 `user.password_set`，`entity_id` 是內建 `admin`，`created_by` 是內建 `admin`，`after.is_temporary` 為 `false`；事件目錄沒有為重設指令新增的事件代碼；第二次沒有紀錄 | ALG-R21 |
| ALG-AC17 | 已有稽核紀錄；Admin、非 Admin 及未登入者。另備改名或換公司的操作者、帳號目錄載入失敗、固定角色與舊制角色事件、臨時／一般密碼事件與帶名稱的任務事件。 | 分別開啟稽核查詢頁並呼叫查詢 API，再比對查詢前後的紀錄；改名及換公司後重新讀取舊紀錄，並模擬人員清單載入失敗。分別開啟固定角色變更、舊制角色事件、密碼與任務事件摘要，再比對角色名稱、「舊制角色」標示與 task_name。 | Admin 可唯讀查詢；未登入回 401、非 Admin 回 403，均不回稽核內容；查詢不新增、修改或刪除紀錄。舊紀錄的操作者仍顯示當時 `actor_snapshot`，帳號目錄載入失敗不影響該主行，帳號查不到時只省略帳號副行；驗證固定角色名稱與舊制角色標示、密碼事件白話及任務名稱快照；歷史紀錄沒有名稱時保留類型，不猜測。 | ALG-R22；ADM-AC06 |
| ALG-AC18 | 多筆跨專案、不同操作者與事件類型的紀錄，含相同事件時間；混入 `role.*`／`user.*` 無專案事件與 migration 前既有的歷史紀錄；另有已刪除Project但AuditLog保留原UUID及事件快照的紀錄，以及完全沒有匹配歷史的合法專案UUID | 組合專案、操作者、時間、事件類型篩選並跨 cursor 翻頁；以Admin分別按已刪專案原UUID及無匹配歷史的UUID查詢；不帶專案篩選再查；送無效篩選、cursor／limit 及 `from` 大於 `to`；遍歷事件目錄檢查 `project_scoped` 標記；以一般與延後寫入兩種方式寫入缺少 `project_id` 的專案事件 | 遍歷事件目錄，全部具專案脈絡的事件均標為 `project_scoped`；一般與獨立交易寫入缺少 `project_id` 時拒絕且不留紀錄或延後寫入項目；新的有專案事件寫入正確 `project_id`，無專案事件及未回填的歷史紀錄為空值；帶專案篩選只回欄位相符的紀錄，排除project_id為空的無專案事件及從未保存UUID的歷史紀錄，不排除已保存同一專案UUID的舊事件，不帶時均可查到；`actor_id` 精確比對 `created_by`、`event_type` 完全相符；結果符合 AND 篩選、`(created_at,id)` 降冪且跨頁無重複遺漏；已刪Project原UUID仍回傳符合AuditLog.project_id及其他條件的保留事件，包含刪除事件及原快照；不能先查Project存在或join存活Project而漏掉。只有沒有匹配歷史的合法UUID才回200、items: []、next_cursor: null；不重寫舊project_id或快照、不cascade刪除稽核。這些結果僅供Admin，非Admin仍依ALG-AC17回403且無紀錄內容；無效格式與反向時間範圍回 422 且符合 API-R05 錯誤 envelope | ALG-R01、ALG-R23、ALG-R24；ADM-AC07、ADM-AC13 |
| ALG-AC19 | 非Admin使用者U、被停用公司選中的兩位人員、固定角色成員關係與未完成任務 | 停用U、重送同狀態、啟用U、嘗試停用最後Admin；停用公司並一併停用兩人 | 真實停用／啟用各恰一筆user.active_changed，before／after為is_active前後值；重複、被拒與交易回滾無成功事件；重新啟用依原成員身分恢復，不選擇舊模組／委派清單；公司選中的兩人各一筆 | ALG-R25 |
| ALG-AC20 | 系統管理員、只有管理權的非Admin、專案經理、工程師與一般成員 | 分別授予／收回管理權、變更固定角色、轉移經理，重送同值並注入稽核失敗 | 只有系統管理員能授予／收回三管理權；經理成員操作依固定角色保護；成功同交易恰一筆正確事件，含必要前後值、操作者及UTC時間，具專案脈絡者帶project_id；非Admin授權嘗試依安全拒絕事件保存，不產生成功授權事件；no-op／回滾無成功事件；只有管理權不取得全域稽核讀取 | ALG-R14、R26、R28 |
| ALG-AC21 | 專案含查核資料及已核發報告；一般移出申請、測試／示範專案；另有多筆歷史稽核 | 結案、封存、恢復、提出及取消移出申請、符合條件後移出；對從未核發報告的測試專案直接刪除；檢查稽核與目錄卡 | 各生命週期事件可查且帶專案脈絡；直接刪除另有獨立 `direct_deleted` 事件（見 ALG-AC39）；30天從申請起算且取消有獨立事件；線上移出須有完整包、保管人與位置並留目錄卡；不 cascade 銷毀核發報告；歷史稽核不改寫 | ALG-R26、R28；RPT-R25 |
| ALG-AC22 | 舊角色／模組資料及歷史稽核，另有全新安裝資料庫；P3轉換映射清單已確認 | 執行初始化，另執行一次轉換與同映射重跑、注入失敗，再由Admin讀舊事件 | 初始化不寫事件；實際轉換的人員各有一筆user.permission_migrated，before／after映射及轉換識別正確且同交易；不逐項偽造人工授權事件；同映射無變更不寫、失敗全回滾；原稽核內容／筆數不被刪改，新增筆數只來自真實轉換事件 | ALG-R12、R35 |
| ALG-AC23 | 有跨專案管理權的 U；Admin A；專案 P 與該專案工程師以上的 M | U 新增專案；A 新增專案；M 修改 P 的名稱與預計日期，再以相同內容修改一次；新增時讓成員寫入失敗（故障注入） | `project.created` 各恰有一筆且與成員加入事件同一交易；`project.updated` 只記有變動的欄位，無變動不寫；故障注入時專案、成員與事件全數回滾 | ALG-R28 |
| ALG-AC24 | 專案經理M、其他經理N、非Admin管理權使用者U、目標人員Y及無權使用者 | M企圖改自己角色／移出或降級N；U企圖授予管理權；另測普通無效輸入／最後經理保護及一次合法角色變更 | 前述安全拒絕依ALG-R28各保留獨立交易拒絕事件與reason，即使業務請求失敗仍可由Admin查詢；一般輸入／狀態拒絕不被記成成功事件；合法角色變更只寫成功事件而不寫denied；沒有外部可用或可指派旗標的新門檻 | ALG-R28 |
| ALG-AC25 | 有姓名及公司的人員、有姓名無公司人員、無姓名的系統帳號，以及保存舊內外身分文字的歷史事件 | 新寫事件，之後改姓名／公司、停用或刪人，再讀新舊事件 | 新actor_snapshot依ALG-R29保存姓名及有值單位，缺姓名以username作快照姓名；不使用內外旗標組成新授權分類；欄位不可空；新舊快照皆不隨人員資料改變，既有外部身分文字不刪改、不重新回填 | ALG-R29 |
| ALG-AC26 | 三種全域管理權、固定角色與經理資料轉換；另含轉換前歷史稽核 | 執行轉換，逐人比對有效角色與管理權，讀取既有事件 | 新權限符合四角色逐層包含；轉換不偽造逐項人工授權事件，只依 ALG-R35 產生實際轉換事件；不改寫或刪除任何歷史稽核 | ALG-R26、R35 |
| ALG-AC27 | 公司業務角色（contractor／supervisor）與人員專案固定角色各一組 | 改變公司業務角色、改變人員固定角色，再查詢事件 | 公司業務角色不會改變人員角色；人員角色改變記錄於成員事件；公司欄位只由其既有業務事件保存，不產生舊外部旗標授權事件 | ALG-R20、R26、R28 |
| ALG-AC28 | 專案 P；該專案工程師以上角色的成員 M | M 把 `company_role` 由 `contractor` 改為 `supervisor` 並帶原因；再只改專案名稱；再以相同的 `company_role` 重送 | 改角色一筆 `project.updated`：前後值含 `company_role`，後值另含 `company_role_change_reason`；只改名稱的 `project.updated` 不含原因欄；沒有變動不寫 | ALG-R28、DOM-R76 |
| ALG-AC29 | 已有多筆稽核紀錄的資料庫 | 執行新增複合索引 migration，檢視查詢及 downgrade | `created_by, created_at, id` 與 `event_type, created_at, id` 索引存在且順序正確；既有資料不變；downgrade 移除兩索引且不重建資料表 | ALG-R30 |
| ALG-AC30 | Admin或人員管理者建立帳號，修改email並重送相同值；另有舊到期事件 | 執行成功、拒絕、no-op及回滾，Admin讀歷史到期事件 | 建帳同交易恰一筆user.created，created_by／entity_id／before／after正確，不含密碼／雜湊／臨時密碼／Session；email只在實際改變時一筆；失敗與no-op無成功事件；新流程沒有到期日控制項／寫入事件，原YYYY-MM-DD與null歷史事件仍按原值可讀及呈現 | ALG-R31 |
| ALG-AC31 | 管理範本者、具專案編輯權限者；可新增／修改／刪除的分類、系統與查核項目；有項目的系統及空系統 | 執行各項成功寫入、無變更覆蓋、單項套用、整系統套用及空系統套用；注入稽核寫入失敗 | 事件碼、對象、前後內容及套用筆數符合範本庫事件表；整系統套用一次只寫一筆；無變更與空套用不寫；稽核失敗時範本／專案資料與稽核事件均不留變更 | ALG-R06、ALG-R32；TPL-AC28 |

### #778 改期稽核驗收

| 編號 | 條件與操作 | 預期結果 | 需求 |
|---|---|---|---|
| ALG-AC32 | 建立日期、空轉日期、改期、相同值重送、清空、無權限／封存失敗、注入稽核失敗或 rollback | 僅三次成功變更各一筆，保留前後日期／操作者／時間／專案；回滾不留主資料或稽核；主管改期數一致，前端白話呈現日期前後值。 | ALG-R33 |
| ALG-AC34 | 產製 attempt 分別因 View Model、快照序列化／保存、缺／壞照片、PDF 轉換或 Storage 失敗；另注入 AuditLog 寫入失敗 | 每個產製失敗且 AuditLog 可寫時恰有一筆 project-scoped `report.generation_failed`，Report entity ID、操作者、project ID、空 `before` 及安全 `after` 欄位正確，無文件內容或路徑；失敗 attempt 同時持久存在，且沒有可下載或被預覽欄位引用的半成品。若 Storage 清理失敗，須記錄可診斷 UUID，並由 `integrity_report` 辨識孤兒檔。AuditLog 寫入失敗時 Report、attempt、事件及產物皆回滾 | ALG-R34、RPT-R23、RPT-AC26 |

### 專案直接建立稽核驗收（#1065）

| ID | 前提 | 操作 | 預期 | 對應需求 |
|---|---|---|---|---|
| ALG-AC38 | 可直接建立專案項目的內業；可注入稽核失敗 | 直接建立一次，再於另一請求注入稽核失敗 | 成功恰一筆 `project_inspection_item.created`，`entity_type`、項目 UUID、專案 UUID、操作者正確，`before=null`，`after` 僅含 `project_id`、`title`；失敗請求不留下項目、子結構或建立事件；事件目錄標為 `project_scoped` | ALG-R06、ALG-R07～ALG-R09、ALG-R24；IP-R34 |

### 固定角色與生命週期追加驗收

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| ALG-AC33 | SQLite 與可用的 PostgreSQL 資料庫；三個預設角色分別處於 `c13b5e7a9d20` 快照與 0.6.x `make init` 快照；另有自訂角色、未知權限集合及無 `is_system` 使用者的待補角色 | 執行 #1064 migration；記錄遷移前後角色權限集合、角色欄位及 `audit_logs` | 六種已知舊集合只補缺碼到固定目標；自訂與未知集合完全不變；每個被補角色恰有一筆 `role.updated`，before／after 是完整排序權限碼集合，`created_by` 指向系統使用者；重跑不再修改或重複稽核；若有待補角色但無系統使用者則 migration 失敗且所有角色／稽核寫入回滾；若沒有待補角色則可無系統使用者前進 | ALG-R27、DOM-AC63 |
| ALG-AC35 | 管理權授予／收回、專案成員角色變更、經理轉移、封存／恢復／刪除及轉換各一例，並含無權、重複值、交易失敗 | 執行成功、拒絕、no-op與回滾，再查詢事件及舊歷史 | 每個成功變更與稽核同交易恰一筆並含操作者、時間、前後值及專案脈絡；拒絕、no-op與回滾無成功事件；既有歷史紀錄位元與語意不變 | ALG-R14、R26、R35 |
| ALG-AC36 | 公司停用／啟用、零引用實體刪除、有引用永久退場、人員個資清除及公司連帶停用；含失敗、no-op與重送 | 執行各操作並讀取稽核／舊工程快照，注入事件寫入失敗 | 各成功變更各一筆對應事件且同交易；分支／原識別／欄位清理數量正確，未複製刪除聯絡值；重送／拒絕／回滾無成功事件，失敗無部分主檔清除；既有事件與操作者／姓名快照不改寫 | ALG-R14、R25、R26、R36；DOM-R75、R93 |
| ALG-AC37 | 專案包含查核資料與已核發報告，另有多筆歷史稽核；包含結案、封存、恢復、移出申請、申請取消、線上移出、正式銷毀及測試／示範專案直接刪除 | 執行生命週期操作，檢查移出／銷毀確認、目錄卡與稽核查詢 | 每一成功生命週期動作（含直接刪除）可查且帶專案脈絡；移出紀錄可追到封存包、報告 hash、保管人與位置；銷毀另記錄保存期滿、無保全及核可依據；失敗不得記為成功；成功取消申請須記取消事件，不得記為已移出或已銷毀；直接刪除不得記成移出或正式銷毀；仍保留的歷史事件不被改寫 | DOM-R43、DOM-R94～R95、STM-R19、RPT-R25 |
| ALG-AC39 | 從未核發報告的測試／示範專案；另有已核發報告的專案、提交前才核發報告的競爭情境，及備份還原前後兩種狀態 | 對測試專案輸入專案代號確認並直接刪除；對有已核發報告者嘗試直接刪除；提交時並行核發報告；注入稽核寫入失敗；之後以原 UUID 查詢稽核，並模擬還原備份後重套台帳 | 成功時恰一筆 `project.lifecycle_changed`（action=`direct_deleted`）與刪除在同一交易，含原 UUID、專案代號與名稱、已核發報告數 0 的驗證結果、操作者、時間與刪除原因（若有），沒有封存包、保管人、保存期或核可欄位；有已核發報告或提交時重驗失敗則拒絕、不寫成功事件、專案不變；稽核寫入失敗整筆回滾；刪除後 Admin 仍可用原 UUID 查到該事件；還原備份後重套台帳能依原 UUID 辨識並重套此刪除；不誤記為線上移出或正式銷毀 | ALG-R26、R28；DOM-R22、DOM-R95 |
| ALG-AC40 | 多位操作者各有跨專案、時間及事件類型的紀錄，其中包含同一時間、停用帳號與已刪除帳號；Admin、非 Admin 與未登入者 | 以組合篩選查操作者摘要及紀錄清單，遍歷 cursor（含相同時間）；比對摘要筆數與明細筆數；載入至少兩頁、點擊操作者後瀏覽器返回；檢查刪除對象名稱快照與 1280px／375px 版面 | 彙總與明細使用完全相同的 AND 篩選，筆數一致；摘要以最新符合紀錄的 `actor_snapshot` 顯示，cursor 穩定且無重複遺漏；載入更多追加新列並保留先前列，不顯示頁碼；已載入 cursor 鏈保存在 URL，返回恢復摘要列與篩選；停用帳號仍顯示目前登入名，已刪除帳號不顯示登入名或 UUID；`user.deleted` 對象使用事件內 `name_zh` 快照；未登入 401、非 Admin 403；GET 不新增、修改或刪除 audit row；桌面精簡列、手機單層卡片且無水平溢出 | ALG-R22、R23、R37；UDS-R33～R34、UDS-AC32 |
| ALG-AC41 | 已有登記改善複查（結果、說明、照片數）、修改查核項目（`reinspection_required` 由空改為 true）、修改任務的查核項目、重新啟用人員（未勾選恢復的專案被移出，`removed_project_ids`）、管理權變更（`management_rights` 為已授權 key 清單）、只修改統一編號的公司報告資料各一筆紀錄；其中一筆帶不認得的結果代碼與內部識別碼 | 展開各筆的「查看改前與改後內容」，對照白話區與技術細節 | 白話區列出結果（已改善）、說明、照片數量（N 張）、需要重新查核（未設定→是）、查核項目名稱、移出的專案名稱、管理權項目（全收回顯示「無」，兩邊相同不列）與統一編號；不認得的代碼與所有 UUID 不出現在白話區，只出現在技術細節；沒有名稱快照的事件「對象」欄只顯示類型 | ALG-R38 |

### 郵件稽核驗收（#1208）

| 編號 | Given | When | Then | 對應需求 |
| --- | --- | --- | --- | --- |
| ALG-AC42 | 有效／無效／過期／跨用途 token；不同本人登入、無登入、任意 actor 參數及可注入交易失敗 | 重設密碼、確認 email／邀請，另嘗試無上下文直接寫入或用 token 寫無關事件 | 成功者 token 與更新及既定事件同交易，actor 為綁定本人；錯 actor 不可指定，無關事件／未驗證均拒絕；失敗全部回滾；GET／請求重設無成功稽核，不含輸入原文、密碼或 token | ALG-R05、ALG-R39 |
| ALG-AC43 | 管理者 HTTP 寄送／重寄／撤銷邀請，含 dry-run；worker SMTP 成功／失敗／重試／狀態不確定；本人接受及交易失敗注入 | 逐次檢查稽核事件目錄、請求交易與背景更新 | 三事件皆有 when／entity／before／after 白名單；寄送請求及撤銷只在 HTTP 成功交易各一筆、actor=該管理者，背景 worker 無新增稽核；送達／失敗只更新寄送紀錄；接受各一筆本人 invitation_accepted／password_set；回滾無事件，無 token／雜湊／全文／SMTP 憑證 | ALG-R40 |

### 公司帳號登入稽核驗收（#1244）

| 編號 | Given | When | Then | 對應需求 |
| --- | --- | --- | --- | --- |
| ALG-AC47 | 事件目錄；自動建帳；欄位被公司帳號覆蓋、無變動、公司帳號變空；AD 換信箱衝突 | 登入 | 四種事件已登記；建帳寫 `user.created`（`created_via=company_login`）；覆蓋寫一筆 `user.external_synced`；無變動不寫；變空不寫清除事件、只在來源改變時記 `source_changed`；信箱衝突記 `email_kept` 且不含信箱 | ALG-R44 |
| ALG-AC48 | 自動建帳、刷新、綁定、Admin 允許與改回一般帳號；請求夾帶指定 actor；故障注入 | 逐一操作 | actor 依 ALG-R45（本人或 Admin）；忽略請求傳入的操作者、不退回 `admin`；與資料變動同交易，失敗全部回滾 | ALG-R45 |
| ALG-AC49 | 含電話與信箱的欄位變動；掃描所有新事件 | 檢查 `before`／`after` | 電話與信箱遮蔽；無權杖、`code`、`state`、驗證碼、ID token、密碼；欄位名稱掃描通過 | ALG-R46 |
| ALG-AC50 | 公司登入成功、各種失敗；Admin 允許與改回 | 檢查資料庫稽核與應用程式日誌 | 成功與失敗只在應用程式日誌；Admin 的處理才有稽核；`user.external_bound` 含 `sessions_revoked` 與 `password_removed`；`user.external_unbound` 含 `password_issued` 但不含密碼 | ALG-R47 |

## 待釐清

以下未裁定議題沒有 intents 依據，本規格不自行拍板；需要團隊裁定時另開 issue 移到 `05-open-questions.md`。ALG-Q1、Q3、Q4 不影響資料表；ALG-Q5 若選 B，要另加一支 migration 新增可空值的來源欄位，本規格已凍結的欄位不變。ALG-Q2、Q6 已裁定；都不擋凍結。

<a id="alg-q1"></a>
- **ALG-Q1：保存期限**。選項：（A）永久保存，不提供清除；（B）保存固定年限後清除或封存；（C）可設定。業界：OWASP Logging Cheat Sheet 要求依法規與內部政策訂保存期限；ISO 27001、SOC 2 的稽核常見要求至少保存一年。**建議 A**：第一批事件只有權限變更，量很小，也和「不能刪除」一致；真要清除時另開規格。
<a id="alg-q2"></a>
- **ALG-Q2：查詢介面（已裁定）**。負責人於 2026-10-04 [裁定選 C](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977843511)：0.5.x 管理後台提供 Admin 專用、唯讀的稽核紀錄查詢頁，可依專案、操作者、時間與事件類型篩選；查詢 API 與 cursor 契約見 [ALG-R22～ALG-R23](#查詢)、[查詢 API](#查詢-api)，由 [admin-dashboard](../admin-dashboard/spec.md#介面) 的 T5b（[#412](https://github.com/speko-tw/inspect-flow/issues/412)）實作。
<a id="alg-q3"></a>
- **ALG-Q3：要不要記錄讀取**。選項：（A）不記錄；（B）只記錄敏感資料的讀取或匯出（例如報告匯出）。業界：OWASP 建議視需要記錄敏感資料的存取，但讀取量大，一般不全記。**建議 A**：intents 沒有敏感讀取的要求；日後報告匯出若要記錄，再登記事件（ALG-R13）。
<a id="alg-q4"></a>
- **ALG-Q4：`User.is_active`（停用、啟用帳號）要不要記錄**（已裁定，負責人裁定（[#538](https://github.com/speko-tw/inspect-flow/issues/538)，2026-10-09）第 5 項：停用和啟用都留下稽核紀錄）。選 A：記錄，新增 `user.active_changed`，由 DOM-R67 的入口寫入；事件做法見 ALG-R25。
<a id="alg-q5"></a>
- **ALG-Q5：要不要記錄請求來源（IP、User-Agent、Session）**。選項：（A）不記錄；（B）新增可空值的來源欄位。業界：OWASP 建議記錄「何時、何處、誰、做什麼」，「何處」通常包含 IP。**建議 A**：第一階段是單機、內網，操作者已記在 `created_by`；之後要加，只需一支新增可空值欄位的 migration。

<a id="alg-q6"></a>
- **ALG-Q6：本次變更（[#259](https://github.com/speko-tw/inspect-flow/issues/259)）的判讀**（已裁定，負責人確認（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29））。負責人裁定了「哪些事要寫稽核」，事件的做法是本規格的判讀，已由負責人確認：（1）`user.password_set` 標為「得為系統事件」由呼叫端宣告，而不是整個事件固定為系統事件，理由是它另有需要登入者的來源（本人變更、Admin 設臨時密碼）；（2）`user.company_changed` 只在 `company_id` 改變時寫，並一律記錄四個欄位；（3）事件代碼取名 `user.username_changed`、`user.company_changed`，沿用 `user.admin_changed` 的形式；（4）首次設定與 `admin` 重設指令共用 `user.password_set`，紀錄本身分不出兩者，只看得出操作者是系統事件的 `admin`，需要區分時再加欄位。都不影響資料表。


## 變更紀錄

- 審查修正（#1208／PR #1215 R1，協調者規格設計，非負責人裁定）：登記三種邀請事件的時點、entity 及 before／after；管理者請求與撤銷在 HTTP 交易記當事人，worker 只更新寄送紀錄，不寫稽核；[議題依據](https://github.com/speko-tw/inspect-flow/issues/1208)。僅修文件，不宣告產品實作驗收。

- 意圖變更＋範圍變更（負責人指示，2026-12-21，[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）：調整 ALG-R05／R15／R18／R31 與事件目錄，公開郵件成功操作記帳號本人；新增 ALG-R39～R40、ALG-AC42～AC43，涵蓋邀請事件與 email 僅生效時稽核。本 PR 僅修改文件，後續實作依相關 issue；合併前新增條文仍為草稿。寄信重設、變更密碼寄信認證、0.7.x 排程與寄件名稱為負責人直接要求，其餘細節依 #1208 協調者決定與各條規格設計，不混作逐項負責人裁定。

- 規格澄清（#1132 PR 審查）：ALG-R29 補「舊式外部協作類別快照的展示例外」、ALG-R37 補操作者顯示一致；只影響查詢頁畫面，不改寫快照，不改需求強度與驗收條件 — [#1132](https://github.com/speko-tw/inspect-flow/issues/1132)

- 範圍變更（負責人指示，#1132；含 #1156 第 6、7 項）：Admin 稽核查詢頁新增「依操作者」檢視與唯讀操作者彙總 API（`GET /api/v1/audit-logs/operators`），全部紀錄改為精簡列並收合前後內容；新增 ALG-R37、ALG-AC40，頁面版型依 UDS-R33～R34；#1156 第 6 項（對象顯示名稱）與第 7 項（手機不巢狀框）併入同一 PR。依 [`docs/specs/README.md`](../README.md#change) 的例外在同一 PR 落地 — [#1132](https://github.com/speko-tw/inspect-flow/issues/1132)

- 範圍變更（負責人指示，#1065）：事件目錄新增 `project_inspection_item.created` 及 ALG-AC38，同交易建立與回滾依 IP-R34。依 [#1065 內文](https://github.com/speko-tw/inspect-flow/issues/1065) 在同一 PR 先提交規格再實作。

- 範圍／意圖變更（負責人直接指示，#1076）：補齊專案生命週期事件（含測試／示範專案直接刪除，ALG-AC39）、移出目錄卡／封存包／保管資訊及正式銷毀稽核要求；依 [負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)，並追蹤於 [issue #1076](https://github.com/speko-tw/inspect-flow/issues/1076)。

- 範圍變更（負責人裁定，#1071）：公司與人員採停用可恢復／刪除永久退場，明定清除主檔、歷史保留、引用與報告交界及驗收；來源：[公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)，由 #1077 於 v0.7.5（P2）承接程式。

- 範圍變更（負責人指示，#778）：新增選填預定查完日、查核逾期與改期軌跡，依 [負責人裁定（#778，2026-10-29）](https://github.com/speko-tw/inspect-flow/issues/778)；意圖依 KD-74。介面、事件碼與測試細節為規格設計（非負責人裁定）。

- 維護者決定（#624，2026-10-16）：新增操作者與事件類型複合索引及 migration 驗收。

- 範圍變更（負責人指示，#411）：依 ALG-Q2 選項 C 納入 Admin 唯讀稽核查詢頁、API、需求與驗收；`project_id` 可空欄位、索引及篩選語意為規格設計（非負責人裁定） — [#107 裁定](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977843511)、[#411](https://github.com/speko-tw/inspect-flow/issues/411)
- 同步 KD-62 已決定狀態與引用；不影響本規格或稽核紀錄保留範圍 — [#404](https://github.com/speko-tw/inspect-flow/issues/404)
- 對齊 #375 路線圖，將 Admin Dashboard 的 milestone 引用更新為 0.5.x — [#375](https://github.com/speko-tw/inspect-flow/issues/375)

凍結後的「範圍變更」以上才記；一行寫改了什麼與 issue 連結。

- 範圍變更（負責人指示，#369）：登記 `ProjectZone` 新增、改名與刪除事件，依 IP-R10 同一交易寫入 — [#73 裁定](https://github.com/speko-tw/inspect-flow/issues/73#issuecomment-5976192382)、[#369](https://github.com/speko-tw/inspect-flow/issues/369)

- 依 AUT-Q6 裁定，新增 ALG-R15～ALG-R17（系統事件、每次都寫、`authentication` 事件）與 ALG-AC12，登記 `user.password_set`、`user.locked`，ALG-R05、ALG-R09 補上對應的例外 — [#148](https://github.com/speko-tw/inspect-flow/issues/148)
- 負責人裁定（#261，2026-09-29）：初始化不再預建三個範本角色；ALG-R12 僅描述內建 `admin` 與首次登入碼，初始化仍不寫稽核紀錄 — [#261](https://github.com/speko-tw/inspect-flow/issues/261)
- 範圍變更（admin 與帳號重新設計）：改寫 ALG-R05、ALG-R12、ALG-R14、ALG-AC08，新增 ALG-R18～ALG-R21（首次設定為系統事件、帳號名稱與公司連結事件、`admin` 重設沿用 `user.password_set`）與 ALG-AC13～ALG-AC16、ALG-Q6，「`User` 基本欄位修改不寫稽核」的非目標部分已被取代 — [#259](https://github.com/speko-tw/inspect-flow/issues/259)
- 登記 `template-system` 的固定範本管理員角色指派／收回事件及其稽核欄位 — [#325](https://github.com/speko-tw/inspect-flow/issues/325)
- 澄清存成範本事件與範本建立同交易，並列明其來源與目標識別欄位 — [PR #370 第 1 輪審查](https://github.com/speko-tw/inspect-flow/pull/370#pullrequestreview-5404213410)
- 意圖變更跟進（負責人裁定，[#538](https://github.com/speko-tw/inspect-flow/issues/538)，意圖變更見 KD-69，裁定留言：[問題 1～5](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081228914)、[補充裁定 6～9](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081327833)）：新增停用與啟用事件 `user.active_changed`（ALG-Q4 已裁定、ALG-R25）、模組權限事件（授予與收回、委派、權限組合、建立者角色，ALG-R26）與過渡期轉換不寫稽核（ALG-R27）；`system_role_assignment.*` 事件僅過渡期使用；ALG-R14、ALG-AC11 同步；新增 ALG-AC19～ALG-AC22；權限組合與建立者角色設定的事件為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 意圖變更跟進（負責人裁定，[#538 第 10～24 點](https://github.com/speko-tw/inspect-flow/issues/538)）：授權事件加 `source`、`role.updated` 加 `is_assignable`、`user.active_changed` 加重新啟用的恢復與移除項目；新增「專案事件」（`project.created`、`project.updated`、`project_member.assignment_denied`）與 ALG-R28、ALG-AC23、ALG-AC24；ALG-R14 註明唯一例外；ALG-R25～R27 與 ALG-AC19～AC22 同步；`creator_role.changed` 不再有角色被刪除而回到空值；專案事件與 `source` 標示為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 意圖變更跟進（負責人裁定，[#538 第 25 點](https://github.com/speko-tw/inspect-flow/issues/538)）：新增 `module_permission.grant_denied`、`user.external_flag_changed` 事件，`user.active_changed` 加自動停用的原因；新增 ALG-R29（操作者身分快照 `actor_snapshot`）、ALG-AC25～ALG-AC27；ALG-R28 擴及授權拒絕；`project_member.assignment_denied` 涵蓋移除與替換及外部可用檢查；欄位名稱與快照組成為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 規格澄清（規格設計，非負責人裁定，[#553](https://github.com/speko-tw/inspect-flow/issues/553)，PR #544 延後項）：`role.updated` 觸發條件補 `is_external_allowed`；第 25 點變更紀錄補 ALG-AC27 — [#553](https://github.com/speko-tw/inspect-flow/issues/553)
- 規格澄清（規格設計，非負責人裁定，[#553](https://github.com/speko-tw/inspect-flow/issues/553)，PR #563 第 1 輪審查）：`role.updated` 引用的 DOM-R73 改為 DOM-R72、DOM-R73 — [#553](https://github.com/speko-tw/inspect-flow/issues/553)
- 範圍變更（意圖變更跟進，負責人裁定，走標準路徑、未使用負責人直接指示的例外，[#559](https://github.com/speko-tw/inspect-flow/issues/559)）：`project.created` 加 `company_role`，`project.updated` 沿用於改本公司角色並於後值加 `company_role_change_reason`；新增 ALG-AC28。裁定留言：[六題裁定](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093033801)、[專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)、[最後一題](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093217072)；欄位名為規格設計（非負責人裁定） — [#559](https://github.com/speko-tw/inspect-flow/issues/559)
- 規格澄清（規格設計，非負責人裁定，[#572](https://github.com/speko-tw/inspect-flow/issues/572)）：ALG-R24 列舉補 `project.*` 取該專案本身的 UUID，日後 Plan／Task 事件須標 `project_scoped`，「排隊」改稱「延後寫入」；ALG-AC18 補遍歷事件目錄與兩種寫入路徑拒絕缺少 `project_id` 的操作；行為與範圍不變，只為既有必須填值的規則加上拒絕守門 — [#572](https://github.com/speko-tw/inspect-flow/issues/572)
- 規格澄清（[#542](https://github.com/speko-tw/inspect-flow/issues/542)）：intents 整併後，已裁定的 OQ／G 與被取代的 KD 引用改指新位置，開工門檻比對改列仍擋門檻的 G-06、G-07 與已併入決策的原門檻項目；只改引用與依據欄，不改需求、驗收條件與狀態 — [#542](https://github.com/speko-tw/inspect-flow/issues/542)
- 範圍變更（負責人指示，[#615](https://github.com/speko-tw/inspect-flow/issues/615)，依 [`docs/specs/README.md`](../README.md#change) 的例外在同一 PR 落地）：`inspection-planning` 新增 IP-R20，事件目錄新增 `inspection_task.items_updated`（草稿 Task 查核項目替換，記修改前後項目 ID 與名稱） — [負責人裁定（2026-10-12）](https://github.com/speko-tw/inspect-flow/issues/615#issuecomment-6127145609)
- 範圍變更（負責人指示，[#497](https://github.com/speko-tw/inspect-flow/issues/497)，依 [`docs/specs/README.md`](../README.md#change) 的例外在同一 PR 落地）：`inspection-planning` 事件新增 `inspection_task.renamed`（IP-R17）；事件代碼與欄位為規格設計（非負責人裁定） — [負責人裁定（2026-10-10）](https://github.com/speko-tw/inspect-flow/issues/497#issuecomment-6092949322)

- 規格澄清（#435，W-P1c）：事件目錄補齊 `project_inspection_item.deleted`（`before.project_id`、`before.title`，`after=null`），以及 `template_item.created_from_project` 的 `after.title`；與既有事件登記及實作對齊，不改變事件行為。來源：[協調者更正與補充（#435，2026-10-22）](https://github.com/speko-tw/inspect-flow/issues/435)。

- 整合 main（#622）：為保留 #712 帳號稽核的 ALG-R31／ALG-AC30，將 #382 範本稽核改編 ALG-R32／ALG-AC31，並同步範本規格與計畫引用；行為與驗收內容不變。
- 規格同步（completion-validation T0）：新增登記 `inspection_task.corrected`（`entity_id` 為 Task ID）及 `inspection_result.follow_up_registered`（`entity_id` 為 Result ID）兩個事件目錄項目。

- 範圍變更（負責人指示，#515）：納入本人外觀偏好的稽核邊界，保存修改紀錄但不新增稽核事件 — [負責人同意](https://github.com/speko-tw/inspect-flow/issues/515#issuecomment-6370968608)

- 規格澄清（負責人試用回饋 #734，W-734R）：ALG-R22、ALG-AC17 補明發版前重測行為，依 [#734](https://github.com/speko-tw/inspect-flow/issues/734) 同步實作與驗收。

- 規格澄清（#734，第 2 輪審查）：釐清目前角色名稱、載入失敗退化與名稱快照例外，補齊驗收情境。

- 範圍變更（負責人指示，#717）：事件目錄新增專案查核項目停用及恢復；與來源項目狀態同交易，before／after 記錄 is_active、title，帶 project_id 與操作者，紀錄頁顯示白話名稱；細節為規格設計（非負責人裁定）。來源：[負責人指示（#717）](https://github.com/speko-tw/inspect-flow/issues/717)；[實作細節](https://github.com/speko-tw/inspect-flow/issues/717#issuecomment-6397735011)，細節為規格設計（非負責人裁定）。

- 規格澄清（#728）：ALG-R22、ALG-AC17 與查詢 API 契約補上操作者快照及帳號副行規則，並明定舊紀錄在改名、換公司及人員清單載入失敗時仍呈現寫入當時的操作者資訊；對象僅有帶 `name_zh` 的事件使用快照，其他查目前名稱。依[負責人裁定 B（#728）](https://github.com/speko-tw/inspect-flow/issues/728#issuecomment-6416038172)。

- 規格澄清（[#760](https://github.com/speko-tw/inspect-flow/issues/760)）：資料模型補明稽核事件 ID 現行實作使用 UUIDv4（`uuid4`），與 KD-07 的主要實體 UUIDv7 分開描述。

- 範圍變更跟進（負責人既有裁定，#314）：在 template-system 事件目錄增列五種建議／審核專屬事件，核准串接既有 template_item.created；沿用共用同交易與回滾規則，驗收由 TPL-AC39、AC42 承接，未新增跨模組慣例。依據：[版本與審核留存裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)。

- 第 2 輪 #314 審查修正：建立即送審、移除 created；五種建議事件補 entity_type／project_scoped 與 ALG-R24 分類理由，revised／submitted 只列變更；既有 template_item.created 形狀與空 project_id 保持不變，關聯只記 approved。依據：[負責人版本留存裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)及本輪定案。

- 範圍變更（負責人裁定，#795）：登記照片圖層實際變更事件與完整前後值，同交易與權限沿用既有規則。[負責人裁定 #795](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540663667)、[現場簡化追加](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540746073)。

- 規格澄清（#795）：照片圖層事件移至事件區；具名完整 layer／labels 一律記錄、檢驗時間保存 UTC；其餘三事件由 T5 登記，專案內照片歷程與 Admin 全域查詢分開。依據：[#795 審查決定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6541659296)。

- 範圍變更（負責人指示，#873）：登記公司報告資料修改事件，配合 domain-model DOM-R82；來源：[原始指示](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264543452)、[報告用欄位追加](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264660671)。


#1088 退役工項類別事件產生器與事件目錄登記（`company.work_categories_updated`、`work_category.created`、`work_category.updated`、`work_category.deleted`），不修改或刪除既有 audit rows（AuditLog 仍為 append-only）。歷史 `event_type` 仍由 API 作字串讀取；前端對沒有事件標籤的舊事件沿既有未知事件 fallback 顯示「其他操作」，未登記的 payload 欄位沿既有行為不顯示。承接工項的變更沿用 `company.vendor_profile_updated`，同交易記錄有變動的 `work_scope` 前後值，清空值為 null，無變更不寫。來源：[Issue #1088](https://github.com/speko-tw/inspect-flow/issues/1088)。

- 規格澄清（[#1196](https://github.com/speko-tw/inspect-flow/issues/1196)）：新增 ALG-R38、ALG-AC41，明定稽核查詢頁白話區須列出每種事件的業務欄位並轉成白話值，不認得的代碼與識別碼不外露，「對象」欄只在有名稱快照時補名稱；不新增事件、不改後端欄位。

- 範圍變更（負責人指示，[#1244](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003922734)，2026-12-24）：新增公司帳號登入事件 ALG-R44～R47、ALG-AC47～AC50（`user.external_synced`、`user.external_bound`、`user.company_login_allowed`、`user.external_unbound`；審查後砍除 `company_login_hold.dismissed`），ALG-R13 指向這些事件；公司登入本人上下文為 DOM-R14 的第三個例外。事件欄位為協調者判斷，可推翻。ALG-R41～R43 屬 #1214（另一個 PR）。
