# 領域模型（domain-model）

**代碼**：`DOM`　**Phase**：P1、P3、P4、P6、P8　**狀態**：部分凍結
**前置規格**：`database-foundation`（UUID 主鍵、業務編號、建立與修改紀錄等共通結構，見 DBF-R11～DBF-R14）、`api-conventions`（UUID 字串 ID、UTC 時間格式）
**引用意圖**：[PR-01](../../intents/02-principles.md#pr-01)、[PR-08](../../intents/02-principles.md#pr-08)、[PR-18](../../intents/02-principles.md#pr-18)、[KD-07](../../intents/03-decisions-and-stack.md#kd-07)、[KD-15](../../intents/03-decisions-and-stack.md#kd-15)、[KD-17](../../intents/03-decisions-and-stack.md#kd-17)、[KD-19](../../intents/03-decisions-and-stack.md#kd-19)～[KD-29](../../intents/03-decisions-and-stack.md#kd-29)、[KD-43](../../intents/03-decisions-and-stack.md#kd-43)～[KD-46](../../intents/03-decisions-and-stack.md#kd-46)、[KD-78](../../intents/03-decisions-and-stack.md#kd-78)、[權限表](../../intents/07-permission-model.md#permission-table)、[部分凍結](../../specs/README.md#partial-freeze)
**被擋議題**：本次新增的 ProjectZone／Plan／Task 凍結範圍無開工門檻阻擋；KD-61、KD-62 已依負責人裁定（#542，2026-10-13 確認）分別記錄於 KD-61、KD-62。其他仍為草稿的實體依其責任範圍受 KD-75、G-07 等未決議題影響，見[其他實體](#draft-others)與下方門檻比對表；本次不判定 Evidence 是否可凍結。
**凍結範圍**：`ProjectCompany`／`ProjectCompanySet`（DOM-R84、DOM-AC83；依 #917 定稿，隨本 PR 合併納入），`InspectionPlan.planned_completion_date`（DOM-R83、DOM-AC82；依 #778），`ProjectInspectionItem.is_active`（DOM-R79、DOM-AC78；只改來源項目的新選用旗標，不涉及 Evidence／Report 門檻）、`User`（業務欄位、帳號名稱、`is_admin`、`is_system`、身分同步來源預留欄位（供既有外部認證整合及歷史／遷移相容，不代表本系統內外部人員分類或現行授權旗標））、`Company`（名稱、啟用狀態及 DOM-R80～R82 的選填報告資料／Logo，以及 DOM-R48、R80 的廠商代碼、ERP 廠商代號、備註）、`CompanyContact`、`Company.work_scope` 承接工項純文字（DOM-R85～R91、DOM-AC84～AC91；依 #1023 第一階段，#1034、#1088）、`Role`、`ProjectMember`、`Project` 業務欄位，以及初始化指令、認證前的操作者、字串欄位的長度及格式、稽核紀錄的寫入範圍、固定角色指派介面、`ProjectZone`、`Inspection Plan`、`Inspection Task`、Task 地點、Task 項目關聯與 `Task Requirement Snapshot`（DOM-R01～DOM-R36、DOM-R40～DOM-R77、DOM-R92～DOM-R94、DOM-AC01～DOM-AC76、DOM-AC92～DOM-AC105（固定角色、三管理權及 P1／P3 分期，見 DOM-R19～DOM-R22、DOM-R92；專案成員數口徑依 #286 見 DOM-R77）；其中已被取代或已撤回的條目見各條，不在凍結範圍）。`Evidence`、`Evidence Variant`、`Result`、`Report` 等其餘實體依各自門檻維持草稿

**本 PR 生命週期條文**：DOM-R43、DOM-R94～R95、DOM-AC106～AC107 依 [#1076 負責人裁定](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)，本 PR 合併後納入凍結範圍；未來實作須新增 migration。

## 目的

人員、公司、專案與成員採固定資料模型。每位使用者在每個專案成員關係中恰有一個固定角色，專案查閱人員、專案查核人員、專案工程師、專案經理依序逐層包含，不得多角色並存或取權限聯集。人員管理、跨專案管理、範本管理三項全域管理權與專案角色分離，不授予專案內容權限；Admin 依系統管理員既有例外處理。依負責人 #1071 裁定（https://github.com/speko-tw/inspect-flow/issues/1071）；上游意圖 #1085 尚待同步。

## 範圍

**包含**：

- 凍結：
  - `User` 的業務欄位（帳號名稱、基本欄位、聯絡與補充欄位）、系統欄位 `is_admin`、`is_system`，以及外部身分來源的預留欄位。
  - `Company`、`Role`、`ProjectMember` 的資料模型。
  - 四個固定專案角色、三項全域管理權及專案經理保護（DOM-R19～DOM-R22、DOM-R59～DOM-R70；依 #1071）。
  - 這些實體的資料規則：字串欄位的長度上限與格式、帳號名稱的規則、可修改性、內建帳號的欄位與保護、最後一個 Admin、指派與收回他人的 Admin 權限、公司連結與工號、部門、地點的清空、公司名稱的唯一性、停用公司的限制與影響範圍、固定角色的單一指派及逐層包含、專案成員管理權限、專案經理保護與移出方式（沒有公司的人也能加入專案），以及哪些變更要寫稽核紀錄。
  - 建立內建 `admin` 的初始化指令，以及既有資料的回填規則。
  - 登入功能完成前，Service 層取得「目前操作者」的規則。
  - `Project` 的業務欄位：依 [KD-39](../../intents/03-decisions-and-stack.md#kd-39)，見 [`Project` 業務欄位](#project-business-fields)。
  - `ProjectZone`、`Inspection Plan`、`Inspection Task`、Task 地點、Task 項目關聯與 `Task Requirement Snapshot`（DOM-R56～DOM-R58、DOM-AC51～DOM-AC53）。
- 草稿（本次不凍結，不拆任務）：
  - `Template Item`、`Evidence Requirement`、`Evidence`、`Evidence Variant`、`Result`、`Report` 等其餘實體依各自開工門檻維持草稿，見[其他實體](#draft-others)（`Evidence`、`Evidence Variant` 的欄位由 [`field-evidence`](../field-evidence/spec.md) 定義，`Result` 由 `completion-validation` 定義）；`Inspection Template` 由 `template-system` 定義。0.6.x `Template Suggestion` 及其不可變修訂／審核／狀態歷程由 [template-system 專節](../template-system/spec.md#template-suggestions)定義，與正式範本分離，不新增 Template Version；只引用既有 User／Project／專案項目識別，不改本規格其他實體或凍結範圍。依據：[負責人 #314 版本留存裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)。

**不包含**（注明移到哪份規格，或屬於哪一條非目標）：

- UUID 主鍵、業務編號 `employee_no` 與 `project_code` 的定義與唯一性、`created_at`／`updated_at`／`created_by`／`updated_by` 的欄位與約束：由 `database-foundation` 定義（DBF-R11～DBF-R14），本規格只引用。兩個業務編號的長度上限例外，由本規格定義（`employee_no` 見 DOM-R28，`project_code` 見 DOM-R40），`database-foundation` 引用。
- 密碼與其雜湊（Argon2id）、登入流程（含以帳號名稱或 email 登入）、首次登入碼與首次設定流程、`admin` 密碼重設指令、伺服器端 Session 與 HttpOnly Cookie 的實作、「目前使用者」的辨識、API 權限檢查的執行方式（含後端預設拒絕、Admin 可存取所有專案、誰可以建立帳號與指派角色）：移至 `authentication`（登入機制與密碼雜湊已裁定，見 [KD-30](../../intents/03-decisions-and-stack.md#kd-30)、[KD-31](../../intents/03-decisions-and-stack.md#kd-31)）。本規格只定義資料與規則，`authentication` 依此執行。
- 外部身分來源的串接與同步流程（比對、轉換、覆蓋基本欄位）：移至 `external-identity-sync`；本規格只預留欄位與約束（DOM-R08）。
- 管理操作前的影響提示由對應管理功能規格定義；本規格提供人員、公司及專案成員資料。
- 稽核紀錄的資料模型（欄位、只能新增不能修改）與各事件的驗收：移至 `audit-log`（[#203](https://github.com/speko-tw/inspect-flow/issues/203) 撰寫；[DOM-Q6](#dom-q6) 裁定）。本規格只定義哪些變更要寫（DOM-R22）。
- 人員、公司與角色管理 API 及各管理畫面由功能規格負責。0.2.x 簡便版管理 API 包含使用者與公司管理（[#263](https://github.com/speko-tw/inspect-flow/issues/263)）、角色定義 API（DOM-R55；[#274](https://github.com/speko-tw/inspect-flow/issues/274)）及專案與專案成員管理（[#275](https://github.com/speko-tw/inspect-flow/issues/275)，介面見本規格「專案管理 API」）；使用者與公司管理頁面見 [#265](https://github.com/speko-tw/inspect-flow/issues/265)。搜尋、分頁、批次等進階管理功能與管理畫面仍屬 `admin-dashboard`（[#107](https://github.com/speko-tw/inspect-flow/issues/107)）。依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）。
- 職稱、承包商歸屬：不列入人員欄位（[KD-46](../../intents/03-decisions-and-stack.md#kd-46) 裁定，#63）。
- 替客戶公司成員指派可修改角色時的確認提示：已取消（公司不再有類型，見 [KD-23](../../intents/03-decisions-and-stack.md#kd-23)），見 DOM-R24。
- `Project` 的其他參與單位（承攬／送審等）：不列為建立 `Project` 的必填欄位，待上線後依需求調整（見 DOM-R43）。文件編號、查驗日期、送審版次、查驗結果與會簽等資訊：屬單次文件／查驗／報表層級資料，不放進 `Project`，由之後處理文件與報表的功能規格負責（[KD-39](../../intents/03-decisions-and-stack.md#kd-39) 裁定，負責人，#71，2026-09-28）。工項分類與分區：依 [KD-40](../../intents/03-decisions-and-stack.md#kd-40) 屬另外的實體，皆依專案需求選用，不放進 `Project`；分區實體與任務地點由 `inspection-planning` 定義並在本規格 DOM-R58 凍結。

## 使用情境

- 使用者加入專案時恰有一個固定角色；專案查閱人員、專案查核人員、專案工程師、專案經理依序逐層包含，不以多角色聯集計算權限。
- 專案管理員建立專案時必須同時指定一位專案經理並建立其成員關係；管理員可指定自己。既有專案沒有經理時，必須先補指定經理才可完成需要經理的管理操作。
- 全體專案成員可讀成員名冊（姓名、公司、角色，不含 email 與電話）；加入、調整、移出一般成員及轉移經理責任限專案經理或 Admin；一般移出或降級不得移除其他經理。管理成員責任須透過轉移操作換人。
- 專案工程師、專案經理或 Admin 可修改專案資料。只有 Admin 或具有跨專案管理權者可建立專案；跨專案管理權本身不授予專案成員身分或專案內容權限，建立時仍須指定經理。
- `/api/v1/me/projects` 只列登入者實際參與的專案。Admin 沒有 ProjectMember 時也得到空列表；固定顯示「我的專案」入口不代表可讀取全部專案內容。全部專案管理入口另依 Admin 或跨專案管理權顯示。
- 跨專案管理者可查看管理台允許的進度數字、異常與任務清單，不可因此讀取照片、查核結果或加入他人專案。人員／公司管理由 Admin 或人員管理權執行；重設臨時密碼、授予／收回 Admin、授予／收回管理權及帳號操作紀錄僅 Admin 可執行。
- 專案工程師被指派任務後，能在「我的任務」看到任務並完成查核；候選資格與建立／修改指派的操作者權限分開判斷。

## 需求

用「必須／應／得」，每條附依據；來源只是建議的，不得寫成「必須」。欄位名稱是本規格建議的識別字（強度為「應」）；字串欄位的長度上限與格式見 DOM-R28～DOM-R31、DOM-R45、DOM-R49。已被取代的條目保留編號、標示「已被取代」並連到取代它的新條目與 [#259](https://github.com/speko-tw/inspect-flow/issues/259)，編號不重用；新條目從 DOM-R45（需求）、DOM-AC33（驗收）接續。「驗收」欄寫明在本規格驗收，或由哪份規格驗收。

### `User`（凍結）

一般帳號管理的新增精靈依 ADM-R56／ADM-AC56 使用 `/accounts/new`，成功進入帳號詳情；首次設定新增第一位使用者仍由 AUT-R29／AUT-R46 的原流程提供。此為 UI 路由調整，不改本節欄位、建立授權或資料規則；詳情中的修改資料、公司連結與授權操作維持原地。

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| DOM-R01 | **已被取代**（由 DOM-R46 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原規定：`User` 必須具備公司、部門、地點、工號、英文姓名、中文姓名、email、`is_active`，且都不得為空值（`is_active` 預設 `true`）；改由 DOM-R46 依「公司可選、內建 admin 例外」重新定義。 | 已取代 | 原依據：負責人決定（#63，2026-09-26）；[KD-23](../../intents/03-decisions-and-stack.md#kd-23)（人員屬於一個 `Company`）；`is_active` 預設啟用為負責人裁定（[DOM-Q7](#dom-q7)，[#127](https://github.com/speko-tw/inspect-flow/issues/127)，2026-09-26）；取代依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29） | 原驗收：DOM-AC01（已隨取代條文改寫） |
| DOM-R02 | `email` 是登入識別之一（另一個是帳號名稱，DOM-R45），有值時在所有 `User`（含已停用）之間**必須**唯一，由資料庫約束保證；`email` 只有內建 `admin` 得為空值（DOM-R50），空值不參與唯一比對。email 的比對與唯一性**必須**不分大小寫：`Anna.Deng@company.com` 與 `anna.deng@company.com` 是同一個 email，已有其中一個時，另一個新增會被擋下。`email` **必須**保留輸入的原樣存放，只在比對與唯一約束時轉成小寫；唯一約束的寫法（以小寫比對的唯一索引，或另存正規化欄位並加唯一約束）由實作任務選擇，並寫在計畫。其他以 email 找帳號的地方（`authentication` 的登入、`external-identity-sync` 的帳號對應）也**必須**不分大小寫 | 必須 | [KD-45](../../intents/03-decisions-and-stack.md#kd-45)（登入帳號為帳號名稱或 email，見 DOM-R45）、[KD-20](../../intents/03-decisions-and-stack.md#kd-20)（同步以 email 找本系統帳號）、[KD-21](../../intents/03-decisions-and-stack.md#kd-21)（停用後資料保留）；唯一（含已停用帳號）為負責人決定（[#70 留言](https://github.com/speko-tw/inspect-flow/issues/70#issuecomment-5844708436)，2026-09-26）；不分大小寫與原樣存放為負責人決定（[#122 裁定](https://github.com/speko-tw/inspect-flow/issues/122#issuecomment-5845418601)，2026-09-26；[DOM-Q2](#dom-q2)）；刪除「不另設帳號名稱欄位」並允許內建 `admin` 的 email 空值：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29），[KD-45](../../intents/03-decisions-and-stack.md#kd-45)、[KD-44](../../intents/03-decisions-and-stack.md#kd-44) | DOM-AC02 |
| DOM-R03 | `User` **必須**具備聯絡與補充欄位：分機1 `extension_1`、分機2 `extension_2`、手機 `mobile`、Line ID `line_id`、WeChat `wechat_id`、負責事務 `responsibilities`；皆為選填（允許空值） | 必須；應（欄位名） | [KD-17](../../intents/03-decisions-and-stack.md#kd-17) | DOM-AC01 |
| DOM-R04 | 基本欄位（DOM-R46 列出的欄位，含帳號名稱、公司、部門、地點、工號、姓名、email）的可修改性依帳號來源決定：local 帳號由 Admin 或具人員管理權者修改；email 另允許本人依 AUT-R60 驗現密碼發起，所有 email 變更須遵守 DOM-R96，不能以一般欄位修改繞過確認；external 帳號的基本欄位依「逐欄來源」（DOM-R105）決定：來源為公司帳號的欄位只由外部身分同步覆蓋，Service 必須拒絕人工修改（畫面標示「由公司帳號提供」）；來源為本機的欄位（公司帳號沒有值者）仍由本人、Admin 或具人員管理權者修改；帳號名稱與公司對 external 帳號一律不可人工修改（KD-45、DOM-Q8）。聯絡與補充欄位由本人、Admin 或具人員管理權者依本人資料政策修改；公司帳號有值時以公司帳號為準，沒有值時不被同步清空（DOM-R106）。Service 區分人工修改與同步來源，操作者認證及個人欄位門檻由 authentication 定義。 | 必須 | KD-46、KD-17、KD-83；#259；#1071；負責人 2026-12-24 指示（額外欄位當更新資料，AD 有的以 AD 為準，[#1244](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003973069)） | DOM-AC04、DOM-AC120；驗權由 authentication 驗收；同步由 external-identity-sync 驗收 |
| DOM-R05 | `User` **必須**具備系統欄位 `is_admin`（系統管理者）、`is_system`（內建帳號），皆為不可空值的布林值，未指定時為 `false`。系統管理者是 `User` 身上的開關，**不得**以 `Role` 或 `ProjectMember` 表示。內建帳號的欄位規則見 DOM-R50 | 必須 | [KD-19](../../intents/03-decisions-and-stack.md#kd-19)、[KD-24](../../intents/03-decisions-and-stack.md#kd-24) | DOM-AC01 |
| DOM-R06 | `is_system = true` 的帳號，Service 層**必須**拒絕將其停用（`is_active` 改為 `false`）或拿掉 Admin（`is_admin` 改為 `false`），資料不變；操作者是誰都一樣，包含具 Admin 權限的其他人與內建 `admin` 本人 | 必須 | [KD-19](../../intents/03-decisions-and-stack.md#kd-19)、[KD-44](../../intents/03-decisions-and-stack.md#kd-44)；「任何人都不能收回」：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29） | DOM-AC05 |
| DOM-R07 | 一次修改若會讓「啟用中且 `is_admin = true`」的 `User` 數量變成 0，Service 層**必須**拒絕，資料不變。「拿掉 Admin」包含取消 `is_admin` 與停用帳號兩種情況。內建 `admin` 永遠是啟用中的 Admin（DOM-R06），所以資料庫裡有內建帳號時，這條規則不會被觸發；保留它作為防線，擋住沒有內建帳號的資料（例如測試資料）與日後規則變動 | 必須 | [KD-29](../../intents/03-decisions-and-stack.md#kd-29)；「停用也算拿掉」是本規格的判讀，理由：停用後不能登入（[KD-21](../../intents/03-decisions-and-stack.md#kd-21)），實際上就沒有人能行使 Admin | DOM-AC06 |
| DOM-R08 | `User` **必須**預留外部身分來源欄位：`auth_source`（只允許 `local`、`external`，不可空值，未指定時為 `local`）、`external_source`（文字，例如 `ldap`、`ad`、`entra`、`erp`）、`external_id`（文字）、`external_synced_at`（UTC 時間）；後三者允許空值。`auth_source = external` 時，`external_source`、`external_id` **必須**有值；`external_source` 與 `external_id` 的組合在有值時**必須**唯一。以上由資料庫約束保證 | 必須 | [KD-20](../../intents/03-decisions-and-stack.md#kd-20)（欄位；同步先以「來源＋`external_id`」找人，組合必須能唯一指到一個人） | DOM-AC03 |
| DOM-R09 | 本系統帳號轉為外部帳號時，**必須**原地更新同一筆 `User`，UUID 不變，不得刪除重建；轉換須先完成 EIS-R12 的綁定確認，不得只憑 email 相符（DOM-R108） | 必須 | [KD-20](../../intents/03-decisions-and-stack.md#kd-20) | 由 `external-identity-sync` 驗收 |
| DOM-R10 | 人員停用為 `is_active=false`、不能登入或新指派，保留成員身分並可啟用。刪除須先停用與輸入名稱確認；曾被紀錄引用的 User 保留原 UUID／FK，依 DOM-R93 清除帳號主檔個資並永久退場，不能以普通啟用、重設密碼或外部同步恢復；名冊顯示「已刪除人員」，歷史顯示依原姓名快照。從未被任何紀錄引用者才實體刪除。FK 防止非法直接刪除，但不得把 FK 阻擋誤作業務刪除失敗；既有工程與報告不得 cascade 或改寫操作者。 | 必須 | [KD-21](../../intents/03-decisions-and-stack.md#kd-21)；[公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623) | DOM-AC07、AC100～AC103 |
| DOM-R28 | `User` 字串欄位的長度上限：`username` 32（最少 3 個字元，格式見 DOM-R45）、`email` 254、`employee_no` 16、`name_en` 128、`name_zh` 64、`department` 與 `location` 各 64、`extension_1`、`extension_2`、`mobile` 各 64、`line_id` 與 `wechat_id` 各 64、`responsibilities` 2000；超過上限的值**必須**被拒絕。`email` 只檢查基本格式：**必須**含 `@`，且**不得**含任何空白字元（例如空格、Tab、換行）。其餘欄位不限格式，例如分機得含地點文字（「新竹3875」）。長度的算法與檢查方式見 DOM-R31 | 必須 | [#121 裁定](https://github.com/speko-tw/inspect-flow/issues/121#issuecomment-5845332305)（負責人，2026-09-26；`username` 的長度：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29））：上限不短於將來外部身分來源（AD、Entra ID）的上限，避免同步時截斷或寫入失敗（[KD-20](../../intents/03-decisions-and-stack.md#kd-20)）；`employee_no` 的定義與唯一性見 DBF-R12、DBF-R13 | DOM-AC19 |
| DOM-R45 | `User` **必須**具備帳號名稱 `username`：3～32 個字元，第一個字元是英文字母，其餘只能是英文字母、數字、`.`、`_`、`-`（不可中文、不可 `@`、不可空白）；`admin`、`system`、`root` 是保留字，只有內建 `admin` 能使用 `admin`，其餘帳號**不得**使用這三個字。輸入時接受任意大小寫，**必須**一律轉成小寫後存放與比對；在所有 `User`（含已停用及保留的刪除佔位帳號）之間**必須**唯一，由資料庫約束保證。具 Admin 權限或人員管理權的人能修改帳號名稱；`auth_source = external` 的帳號以外部來源為準，Service 層**必須**拒絕人工修改，只有外部身分同步流程得覆蓋。帳號名稱的修改**必須**寫稽核紀錄（DOM-R22）。永久退場的內部佔位值與原識別釋放依 DOM-R93；不得藉改名或同 email 恢復被刪除的 UUID。長度與格式的檢查方式見 DOM-R31 | 必須 | [KD-45](../../intents/03-decisions-and-stack.md#kd-45)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：格式、保留字、小寫存放、修改權限與外部帳號以外部來源為準 | DOM-AC34（格式、保留字、唯一）；DOM-AC35（修改權限、外部帳號）；改名稽核由 `audit-log` 驗收 |
| DOM-R46 | `User` **必須**具備基本欄位：帳號名稱 `username`（DOM-R45）、email `email`、中文姓名 `name_zh`、英文姓名 `name_en`、公司 `company_id`（外鍵指向 `Company`）、部門 `department`、地點 `location`、工號 `employee_no`（定義見 DBF-R12，唯一性見 DBF-R13、DOM-R47）、啟用狀態 `is_active`。`username`、`is_active` 在資料庫層不可空值（NOT NULL）；`email`、`name_zh` 在資料庫層**允許**空值，另加 CHECK：`is_system = true`、`deleted_at IS NOT NULL`，或 email 與 name_zh 都不為空值；只有內建帳號或已刪除識別列可空值，普通未刪除帳號仍不可空。刪除列另須 `is_active=false`；`name_en`、`company_id`、`department`、`location`、`employee_no` 允許空值，其中後三者只有在 `company_id` 有值時才能有值（DOM-R47）。內建帳號（`is_system = true`）是例外：`email` 允許空值，且公司、部門、地點、工號、中文姓名、英文姓名都必須為空值（DOM-R50）。NOT NULL 與上述 CHECK 由資料庫約束保證；其餘跨欄位的約束（沒有公司就不能填三個欄位、內建帳號公司與姓名為空）用資料庫 CHECK 或寫入前檢查，由計畫選擇，但**必須**涵蓋所有經 ORM model 的寫入（比照 DOM-R31）。`is_active` 未指定時為 `true`；建立時 `username`、`email`、`name_zh` 都**必須**由呼叫端提供（內建帳號除外） | 必須；應（欄位名） | [KD-46](../../intents/03-decisions-and-stack.md#kd-46)、[KD-45](../../intents/03-decisions-and-stack.md#kd-45)；`is_active` 預設啟用為負責人裁定（[DOM-Q7](#dom-q7)，[#127](https://github.com/speko-tw/inspect-flow/issues/127)，2026-09-26）；公司可選、英文姓名選填、工號與部門與地點跟著公司：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）；跨欄位約束的寫法交計畫選擇是本規格的推導，理由同 DOM-R31 | DOM-AC33、DOM-AC40 |
| DOM-R47 | 人員最多連結一家公司，得沒有；`employee_no`、`department`、`location` 在 `company_id` 為空值時**必須**為空值。本系統帳號換公司或解除連結（`company_id` 改為空值）時，Service 層**必須**在同一次修改內清空這三個欄位，並寫稽核紀錄（DOM-R22）；同一次修改若明確提供新的值，則保留新值。`employee_no` 在同一家公司內**必須**唯一，不同公司得相同；沒有公司的人沒有工號，不受這條約束；由資料庫約束保證。外部帳號的公司不能人工修改（由部署設定決定，DOM-R112）；這三個欄位依 DOM-R04、DOM-R111：公司帳號有值者唯讀，沒有值者本人可補 | 必須 | [KD-46](../../intents/03-decisions-and-stack.md#kd-46)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：不一定屬於公司、連結前不能填、換公司或解除時清空並寫稽核、工號同公司內唯一；「同一次修改提供新值則保留」是本規格的判讀，已由負責人確認（見 [DOM-Q9](#dom-q9)） | DOM-AC38、DOM-AC39；清空的稽核由 `audit-log` 驗收 |
| DOM-R78 | `User.appearance` **必須**為不可空值字串，僅允許 `system`、`light`、`dark`，ORM 與資料庫預設 `system`。migration 回填所有既有帳號為 `system`，保留原資料與外鍵；DB CHECK 拒絕 null 以外的非法值，NOT NULL 拒絕 null。此欄位是本人偏好，不加入管理他人帳號的寫入欄位，讀寫 API 依 AUT-R55；修改紀錄依 PR-08，不新增 audit event | 必須 | [#515](https://github.com/speko-tw/inspect-flow/issues/515)、[最終導覽指示](https://github.com/speko-tw/inspect-flow/issues/515#issuecomment-6250057575)；範圍變更依[負責人同意](https://github.com/speko-tw/inspect-flow/issues/515#issuecomment-6370968608)於同一 PR 落地 | DOM-AC77 |
| DOM-R79 | `ProjectInspectionItem.is_active` 為不可空 Boolean，ORM／資料庫預設 true；既有項目由一支 migration 全部啟用，不重建項目、不更動任務、Snapshot 或其外鍵。旗標僅控制新選用與編輯，狀態操作、保留與稽核依 IP-R23～IP-R26。 | 必須 | [負責人指示（#717）](https://github.com/speko-tw/inspect-flow/issues/717)；[實作細節](https://github.com/speko-tw/inspect-flow/issues/717#issuecomment-6397735011)，細節為規格設計（非負責人裁定）；PR-03、PR-04 | DOM-AC78 |

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| DOM-R50 | 內建 `admin`（`is_system = true`）代表系統本身：`username` 固定為 `admin`；**不得**屬於任何公司，`company_id`、`department`、`location`、`employee_no`、`name_zh`、`name_en` 都**必須**為空值；`email` 選填；`is_admin` 永遠為 `true`；`created_by`、`updated_by` 指向自己；不可停用或刪除，任何人（含它自己）都不得收回它的 Admin 權限（DOM-R06）。系統自動觸發、沒有實際操作者的事件，操作者記為內建 `admin`（DOM-R14）。初始化指令不重複建立（DOM-R13） | 必須 | [KD-44](../../intents/03-decisions-and-stack.md#kd-44)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：不屬公司、沒有部門與地點與工號與姓名、帳號名稱固定 `admin`、email 選填；`is_admin` 永遠為 `true` 由「不可收回」推得 | DOM-AC40、DOM-AC05 |
| DOM-R51 | 具備 Admin 權限（`is_admin = true`）的人，Service 層**必須**允許他指派或收回**其他人**的 人員管理權或 Admin 權限；內建 `admin` 的 Admin 權限不能被任何人收回（DOM-R06）。收回仍受 DOM-R07 保護。指派與收回都**必須**寫稽核紀錄（DOM-R22）。判斷操作者是不是 Admin，由 `authentication` 執行 | 必須 | [KD-24](../../intents/03-decisions-and-stack.md#kd-24)（已補充）；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：Admin 可指派、收回他人的 Admin 權限，內建 `admin` 除外；本人收回自己的 Admin 權限，裁定沒有說明，見 [DOM-Q9](#dom-q9) | DOM-AC41；操作者身分由 `authentication` 驗收 |


### 初始化指令與操作者（凍結）

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| DOM-R11 | **已被取代**（由 DOM-R53 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)；預建範本角色部分再由負責人裁定（#261，2026-09-29）取代）。原規定：初始化指令在同一個交易裡建立本公司（`kind = internal`）、內建 `admin`、負責人個人帳號與三個範本角色（權限為空集合），任何一步失敗整批不生效，初始化不寫稽核；改由 DOM-R53 定義（不再建立公司、個人帳號或範本角色）。 | 已取代 | 原依據：[KD-26](../../intents/03-decisions-and-stack.md#kd-26)；[#54](https://github.com/speko-tw/inspect-flow/issues/54) 兩則裁定（`created_by` 規則；認證前資料的操作者為 `admin`）；權限為空集合為負責人裁定（[DOM-Q4](#dom-q4)，[#124](https://github.com/speko-tw/inspect-flow/issues/124)，2026-09-27）；取代依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)、#261，2026-09-29） | 原驗收：DOM-AC08（已被 DOM-AC43 與 #261 裁定取代） |
| DOM-R12 | **已被取代**（由 DOM-R53 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原規定：公司的代碼、名稱與兩個帳號的必填基本欄位必須在執行指令時輸入，repo 內不得寫入這些值或預設值；初始化指令不再詢問任何公司或個人資料，改由 DOM-R53 定義。 | 已取代 | 原依據：負責人決定（[#70 留言](https://github.com/speko-tw/inspect-flow/issues/70#issuecomment-5844531219)，2026-09-26：詢問全部必填欄位與本公司）；取代依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29） | 原驗收：DOM-AC08（已隨取代條文改寫） |
| DOM-R13 | 資料庫已有 `is_system = true` 的 `User` 時，初始化指令**必須**不重複建立內建 `admin`，也不寫入任何其他資料。`admin` 已設定密碼時，指令**必須**拒絕並回報系統已初始化；`admin` 尚未設定密碼時的處理（作廢舊首次登入碼、印出新碼）由 `authentication` 定義（AUT-R43） | 必須 | [KD-43](../../intents/03-decisions-and-stack.md#kd-43)、[KD-44](../../intents/03-decisions-and-stack.md#kd-44)；「不重複建立」是本規格的推導；已設定密碼即拒絕、未設定密碼時可重跑：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29） | DOM-AC44；作廢舊碼與印新碼由 `authentication` 驗收 |
| DOM-R14 | Service 從單一入口取得目前操作者填 created_by／updated_by。認證後需登入請求取實際登入者；未登入請求不得退回 admin。首次設定與非 HTTP 指令依 KD-43 記內建 admin。公開郵件流程只可在 AUT-R57 驗證 token 及帳號狀態成功後，建立限定該用途的本人上下文，由入口讀取 token 綁定的 User；不得相信請求傳入的操作者或把 token 當一般登入（ALG-R05、R39）。公司帳號登入（`external-identity-sync`）是第三個例外：回呼通過 EIS-R06 驗證後，只在該流程的 Service 範圍建立「已驗證公司登入」的本人上下文；自動建立的新帳號，`created_by`、`updated_by` 為事先產生的該帳號自己的 UUID，既有帳號更新時為該帳號本人，不得退回內建 `admin`，也不得相信請求傳入的操作者（ALG-R45）。 | 必須 | #54、#259；[KD-79](../../intents/03-decisions-and-stack.md#kd-79)；[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)；郵件上下文為規格設計（非負責人裁定）；公司帳號登入上下文見 [#1244](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003922734) 與 KD-83（協調者規格設計，非負責人裁定） | DOM-AC10、DOM-AC46、DOM-AC110 |
| DOM-R53 | 初始化指令必須在單一交易建立內建 `admin` 及四個固定專案角色（專案查閱人員、專案查核人員、專案工程師、專案經理），並保證四者存在且不重複；不得建立自訂角色、權限組合或公司／一般人員資料。任何一步失敗全數回滾，不寫稽核；內建 admin 欄位依 DOM-R50。 | 必須 | KD-43、KD-44；#1071；初始化依 #259/#538 | DOM-AC43 |
| DOM-R54 | 既有資料的 migration **必須**：為每個既有 `User` 回填 `username`——內建 `admin` 填 `admin`，其他人取 `email` 的 `@` 前段轉小寫，重複時加數字，使回填後的值在所有 `User` 之間唯一；內建 `admin` 的公司、姓名、部門、地點、工號清空（DOM-R50）；移除 `Company` 的 `code`、`kind`、`parent_id`，並建立 DOM-R80 的選填報告欄位，`tax_id` 初始為空值。`email` 前段不符 DOM-R45 格式（過短、非字母開頭、含不允許的字元、是保留字）時的處理，以及既有公司名稱重複時的處理，裁定沒有涵蓋，見 [DOM-Q9](#dom-q9) | 必須 | [KD-45](../../intents/03-decisions-and-stack.md#kd-45)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：回填規則（內建 `admin` 填 `admin`、其他人取 email 前段轉小寫、重複加數字）；清空內建 `admin` 的欄位與移除公司欄位是為了符合 DOM-R48、DOM-R50 的推導 | DOM-AC45 |

### `Company`（凍結）

管理 UI 依 ADM-R55：清單、詳情與新增各有網址；公司名稱於詳情原地修改，報告用資料與 Logo 有獨立編輯區，啟用／停用先確認。既有 DOM-R32／R33、DOM-AC23 與 API 契約不變。#1034 起公司詳情頁改版（DOM-R90）：基本資料區合併名稱、報告用資料、廠商代碼與備註，另有聯絡窗口區；#1088 將承接工項改為基本資料區的純文字欄位。

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| DOM-R15 | `Company` **必須**沿用 `User`、`Project` 的共通結構：UUID 主鍵，以及 `created_at`、`updated_at`、`created_by`、`updated_by`（不可空值、外鍵指向 `User`）。`Role`、`ProjectMember` 同樣適用 | 必須 | [KD-07](../../intents/03-decisions-and-stack.md#kd-07)、[PR-08](../../intents/02-principles.md#pr-08)；做法同 DBF-R11、DBF-R14；[#54](https://github.com/speko-tw/inspect-flow/issues/54) 補充裁定（所有資料的 `created_by` 都有值） | DOM-AC36、DOM-AC14、DOM-AC18 |
| DOM-R16 | **已被取代**（由 DOM-R48 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原規定：`Company` 具備 `code`（唯一）、`name`、`tax_id`（有值時唯一）、`kind`（`internal`／`customer`）、`parent_id`、`is_active`；公司只保留名稱與啟用狀態，改由 DOM-R48 定義。 | 已取代 | 原依據：[KD-23](../../intents/03-decisions-and-stack.md#kd-23)；`is_active` 預設啟用為負責人裁定（[DOM-Q7](#dom-q7)，[#127](https://github.com/speko-tw/inspect-flow/issues/127)，2026-09-26）；取代依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29） | 原驗收：DOM-AC11（已隨取代條文改寫） |
| DOM-R17 | **已被取代**（由 DOM-R48 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原規定：`parent_id` 不得指向自己，不檢查多層循環；公司不再有母公司，這條隨 `parent_id` 一併移除。 | 已取代 | 原依據：[KD-23](../../intents/03-decisions-and-stack.md#kd-23)；不做循環檢查為負責人決定（[#70 留言](https://github.com/speko-tw/inspect-flow/issues/70#issuecomment-5844742074)，2026-09-26）；取代依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29） | 原驗收：DOM-AC12（已隨取代條文改寫） |
| DOM-R18 | 本系統帳號（`auth_source = local`）所屬的 `Company` 得隨時修改，也得解除（`company_id` 改為空值）；新公司須為啟用中，見 DOM-R32；換公司或解除時清空工號、部門、地點，見 DOM-R47 | 得 | [KD-23](../../intents/03-decisions-and-stack.md#kd-23)（已改寫）；公司改為可選、原「不受 `kind` 限制」隨 `kind` 移除：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）；外部帳號依 DOM-R04 不能人工修改，見 [DOM-Q8](#dom-q8)（已裁定） | DOM-AC13 |
| DOM-R29 | **已被取代**（由 DOM-R48、DOM-R49 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原規定：`Company.code` 最多 32 字元且限英數字、`-`、`_`；`name` 最多 128 字元；`tax_id` 選填、有值時恰為 8 位數字；`code` 與 `tax_id` 已隨欄位移除，`name` 的長度改由 DOM-R49 定義。 | 已取代 | 原依據：[#121 裁定](https://github.com/speko-tw/inspect-flow/issues/121#issuecomment-5845332305)（負責人，2026-09-26）；[KD-23](../../intents/03-decisions-and-stack.md#kd-23)；取代依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29） | 原驗收：DOM-AC20（已隨取代條文改寫） |
| DOM-R32 | Company 停用可恢復，不能被新專案或新人員選用；既有專案保留關係並顯示「（已停用）」。停用不自動改變旗下 User 的資料、登入或專案身分；只有操作者明確勾選連帶停用人員時，才逐人依既有守門停用。修改旗下人員其他欄位不受限。人員登入依 User 自己的有效／刪除狀態，不因 Company 狀態自動拒絕。永久退場依 DOM-R75，不得重新啟用或供任何新選用。一般人員／公司欄位由 Admin 或人員管理權持有人維護；外部同步也不得復活已刪除主檔。 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)；KD-21 | DOM-AC22、AC23、AC100 |
| DOM-R33 | Admin 或人員管理權持有人停用一般 User 前，呈現未完成指派及專案責任影響，沿用既有條件重驗；停用保留 ProjectMember，不把停用當成移出成員。停用、刪除全部 AuthSession 與 user.active_changed 同交易，未完成任務可另依原授權交接，歷史完成者不改派。重新啟用僅適用未刪除帳號，依當下固定角色／管理權及保留會員恢復；Admin 與人員管理權持有人都可重新啟用一般人員，啟用前預覽須列出將恢復的專案角色（含擔任經理的專案數）與管理權；要啟用的人具任一管理權或為 Admin 時僅 Admin 可啟用（人員管理者得到「此人具有管理權，請洽系統管理員恢復」）；人員管理者看不到逐項內容，只能全部還原或全部不還原，對在任一專案擔任經理的人只能全部還原（不還原等於移出經理，只有 Admin 能處理，DOM-R67）（[負責人 2026-12-19 裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7859733886)）；還原到某專案時，原為經理而該專案已有其他啟用中專案經理者，以專案工程師回去（之後由現任經理視需要調整角色），沒有其他經理則仍是經理，預覽在送出前逐專案列出「回去後的角色」，降級寫入 `user.active_changed` 的 `demoted_project_ids` 與該專案的 `project_member.roles_changed`（[負責人 2026-12-19 裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7865674836)）；專案結案或封存後預設不還原（待結案功能 #1108 實作）；刪除前唯一 PM 須先依 DOM-R67 轉移，與一般可恢復停用分開。內建 admin、最後 Admin 等既有保護不變。 | 必須 | KD-21；[公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)；AUT-R14 | DOM-AC100～AC103、ADM-AC84 |
| DOM-R48 | `Company` **必須**具備基本業務欄位 `name`（不可空值）與 `is_active`（不可空值的布林值，未指定時為 `true`），加上共通結構（DOM-R15）、DOM-R80～R82 的選填報告資料及 Logo，以及選填的廠商代碼 `vendor_code` 與 ERP 廠商代號 `erp_vendor_code`；不可空與預設值由資料庫約束保證。`vendor_code` 最多 32 字元，存放前去除前後空白、空白視為未填；有值時在所有 `Company`（含已停用、已刪除與刪除識別保留資料）之間**必須**唯一，比對不分大小寫、保留輸入原樣（寫法比照 DOM-R49），空值之間不互相衝突；由使用者填寫或匯入時帶入，系統**不得**自動編號。`erp_vendor_code` 最多 32 字元，選填，不設唯一限制。`Company` **不得**有系統編的代碼（`code`）、公司類型（`kind`）與母公司（`parent_id`）；廠商與本公司、業主同為 `Company`，沒有階層與類型；有獨立營業登記的分公司、子公司各自是獨立的 `Company`。[KD-51](../../intents/03-decisions-and-stack.md#kd-51) 的「不拆主承包商與協力廠商」只限檢查流程與表單，**不**限制廠商資料。作為廠商所需的必填資料只在公司被加入專案作為廠商時檢查（DOM-R88），建立與修改公司不強制，既有公司 migration 後新欄位為空。停用公司的效果見 DOM-R32、DOM-R33 | 必須；不得（系統編代碼、類型、母公司） | [KD-23](../../intents/03-decisions-and-stack.md#kd-23)（已改寫）；`is_active` 預設啟用為負責人裁定（[DOM-Q7](#dom-q7)，[#127](https://github.com/speko-tw/inspect-flow/issues/127)，2026-09-26）；基本欄位：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）；選填統一編號由[2026-11-30 裁定](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264571526)取代 #259 禁止該欄的部分；廠商代碼、ERP 廠商代號與必填檢查時機：[負責人指示（2026-12-13，#1023）](https://github.com/speko-tw/inspect-flow/issues/1023#issuecomment-7656302400)與 #1023 暫定決議 1、2、5（暫定，之後仍可討論）；長度、唯一比對方式為規格設計（非負責人裁定） | DOM-AC36、AC79、AC80、AC84、AC85、AC88 |
| DOM-R49 | `Company.name` 最多 128 個字元，不限格式；存放前**必須**去除前後空白，去除後不得為空字串。名稱在所有 `Company`（含已停用、已刪除與刪除識別保留資料）之間**必須**唯一，比對不分大小寫：已有 `Demo Co` 時，新增或改名為 `demo co` 會被擋下。`name` **必須**保留輸入的原樣（去除前後空白之後）存放，只在比對與唯一約束時轉成小寫；寫法比照 DOM-R34，由計畫選擇。長度的算法與檢查方式見 DOM-R31 | 必須 | 負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：名稱去前後空白、不分大小寫比對、含已停用公司；長度上限 128 沿用原 DOM-R29 | DOM-AC36、DOM-AC37 |
| DOM-R80 | `Company` **得**保存報告用完整名稱 `report_name`（與管理名稱 `name` 分開，最多 256 字元）、英文名稱 `report_name_en`（256）、地址 `address`（512）、電話 `phone`（64）、傳真 `fax`（64）、`email`（254）、網站 `website`（512）；全部選填、可清空，省略欄位保留原值，空白去除前後空格後轉空值。Service 與 ORM **必須**共用逐欄長度／格式驗證（DOM-R31），錯誤回 422 並指到該欄位；不要求 email／網站格式、不自動連成外部連結。統一編號 `tax_id` 選填；空字串視為未填，有值時恰為 8 位 ASCII 數字、不設唯一限制（協調者判斷，沿用 #121 舊格式，非負責人裁定）；多家公司填同一統編時，畫面提示重複的公司但**不得**阻擋儲存（#1023，同 `project_code` 的重複警告做法）。另得保存備註 `remarks`（最多 2000 字元，選填、可清空，空白規則同上；不屬報告資料、不帶入報告，由 DOM-R89 的 `vendor-profile` API 讀寫）。畫面欄位標示：`name` 標「簡稱」、`report_name` 標「全名」，資料欄位名稱與既有 API 契約不變。欄位是否存在、沒填不擋操作、報告有填才印出由[負責人 2026-11-30 裁定](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264571526)；報告輸出屬 0.8.x #108，所有公司（含業主、承包商）使用同一組報告用公司資料，報告依角色帶入對應公司，未填不擋操作、報告不印；角色帶入與輸出細節由 0.8.x #108 定義。依據：[2026-11-30 追加裁定](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264660671)；欄位清單由協調者整理。備註、欄位標示與統編重複提示：[負責人指示（2026-12-13，#1023）](https://github.com/speko-tw/inspect-flow/issues/1023#issuecomment-7656302400)。長度與空白語意為規格設計（非負責人裁定）。 | 得／必須／不得 | [負責人直接指示（2026-11-29，#873）](https://github.com/speko-tw/inspect-flow/issues/873)；[KD-23](../../intents/03-decisions-and-stack.md#kd-23) | DOM-AC79、AC80、AC85 |
| DOM-R81 | 公司管理頁**必須**可上傳、更換、移除與預覽選填 Logo；上傳使用 `multipart/form-data`；只接受實際可解碼的單張 PNG／JPEG／WebP，MPO 多圖 JPEG 接受第一張；SVG、動畫（MPO 除外）、毀損、超過 2 MiB 或 400 萬像素的檔案回 422 `/logo` 欄位錯誤；**不得**信任副檔名或 Content-Type。串流讀取在檔案超過 2 MiB 時停止；依 EXIF 方向校正後轉為 RGBA PNG，縮放至最長邊不超過 1600 像素以降低照片式影像的重編輸出體積，去除附加內容；處理後檔案仍超過 2 MiB 時回明確欄位錯誤。圖片**必須**沿用照片的 Storage／UUID 鍵與設定根目錄，與資料庫納入同一備份範圍；API 不回儲存鍵、沒有公開網址，讀取禁止快取。更換先存新檔、提交資料與稽核後才清舊檔；失敗保留原 Logo、清除未提交新檔；孤兒盤點必須包含有效公司 Logo。格式、大小、像素與正規化方式為規格設計（非負責人裁定）。 | 必須／不得 | [負責人指示 #873](https://github.com/speko-tw/inspect-flow/issues/873)；[PR-12](../../intents/02-principles.md#pr-12)、FEV-R17 | DOM-AC80、AC81 |
| DOM-R82 | 報告資料與 Logo 的讀寫由 Admin 或人員管理權持有人執行。變更必須記錄 `company.report_profile_updated` 稽核前後值；Logo 記內容摘要而非影像或儲存鍵；無變動不寫事件。頁面須有獨立「修改報告用公司資料」入口，欄位錯誤顯示於欄位旁並聚焦、保留未存內容；移除 Logo 須先確認；360px 與鍵盤可操作，淺深色可讀。報告依角色帶入對應公司的方向見 DOM-R80；實際角色對應與報告產出由 0.8.x #108 定義。 | 必須 | #873、#1071；PR-19、DOM-R15；報告輸出依 #108 | DOM-AC80、AC81 |
| DOM-R85 | `CompanyContact` 表示公司的一位聯絡窗口，**必須**具備：`company_id`（外鍵指向 `Company`，公司實體刪除或永久退場時清除窗口；不得連帶刪除工程紀錄）、姓名 `name`（必填，最多 128 字元）、職稱 `title`（選填，128）、手機 `phone`（必填，32）、Email `email`（選填，254，一筆一個信箱，不要求格式，同 DOM-R80）、`is_primary`、畫面順序 `position`，加上共通結構（DOM-R15）；字串存放前去除前後空白，必填欄位空白視為缺漏、選填空白轉空值（DOM-R31）。每家公司可有零或多位窗口、不設上限；有窗口時**必須**恰好一位主要窗口：資料庫以部分唯一索引保證至多一位，Service 整批替換時保證恰好一位（只有一位時自動設為主要窗口；兩位以上卻沒有或有多位主要時拒絕）。表單預設顯示 3 列、可再新增。聯絡窗口只是資料，**不得**是系統帳號、**不得**授權或改變 `ProjectMember` 與任何權限（DOM-R52）。「至少一位窗口」只在公司被加入專案作為廠商時檢查（DOM-R88） | 必須／不得 | [負責人指示（2026-12-13，#1023）](https://github.com/speko-tw/inspect-flow/issues/1023#issuecomment-7656302400)（#1023「公司聯絡窗口」）；ProjectCompany 不觸發加入廠商檢查依 [#1049 第 2 點裁定](https://github.com/speko-tw/inspect-flow/issues/1049)；欄位長度為規格設計（非負責人裁定） | DOM-AC84、AC86、AC89 |
| DOM-R86 | **已撤回**（由 #1088 取代為公司純文字承接工項，見 DOM-R90）。原規定：`WorkCategory`（工項類別）是 Admin 維護的獨立清單（名稱、代碼、英文名稱、排序；仍被公司使用不得刪除），且與範本庫工程類別分開。公司改為保存純文字承接工項，不再有工項類別清單，現行規則見 DOM-R90。 | 撤回 | 原依據：負責人指示（2026-12-13，[#1023](https://github.com/speko-tw/inspect-flow/issues/1023#issuecomment-7656302400)）；撤回依據：[#1088](https://github.com/speko-tw/inspect-flow/issues/1088) | 原驗收：DOM-AC84、DOM-AC87、DOM-AC89（已隨取代條文改寫） |
| DOM-R87 | **已撤回**（由 #1088 取代為公司純文字承接工項，見 DOM-R90）。原規定：公司與工項類別為多對多，以 `(company_id, work_category_id)` 連結表保存；Admin 以完整集合取代某公司的工項類別。公司改為保存純文字承接工項，不再有連結表，現行規則見 DOM-R90。 | 撤回 | 原依據：負責人指示（2026-12-13，[#1023](https://github.com/speko-tw/inspect-flow/issues/1023#issuecomment-7656302400)）；撤回依據：[#1088](https://github.com/speko-tw/inspect-flow/issues/1088) | 原驗收：DOM-AC84、DOM-AC87（已隨取代條文改寫） |
| DOM-R88 | 公司被加入專案作為廠商時，**必須**已具備：全名 `report_name`、廠商代碼 `vendor_code`、至少一位聯絡窗口（姓名與手機必填、恰好一位主要）；既有的本公司、業主等公司**不**因此被要求補填，建立與修改公司時也不強制這些欄位。加入專案作為廠商的入口屬第二階段（`ProjectVendor`，0.8.x），本批**必須**提供可重用的檢查：Service 函式 `check_vendor_requirements(session, company)` 回傳缺漏的欄位路徑清單（`/report_name`、`/vendor_code`、`/contacts`，空清單代表可加入），`require_vendor_ready` 在有缺漏時拋出 `VendorRequirementsError`（帶缺漏清單）；第二階段的加入入口**必須**呼叫它。承接工項純文字為選填（負責人裁定），空白、清空或有值都不列為缺漏，也不是加入 ProjectVendor 的必填條件；Company 可輸入、修改及清空，不新增拒絕儲存 gate。ProjectCompany 關係不構成 ProjectVendor 加入，不執行本條檢查（#1049 採用第 2 點） | 必須 | [負責人指示（2026-12-13，#1023）](https://github.com/speko-tw/inspect-flow/issues/1023#issuecomment-7656302400)（vendor_code、report_name 與至少一位聯絡窗口只在加入 ProjectVendor 時檢查）；ProjectCompany 不觸發該檢查依 [#1049 第 2 點裁定](https://github.com/speko-tw/inspect-flow/issues/1049)及 #904 第 4 點；承接工項選填為[負責人裁定（2026-12-14，#1088）](https://github.com/speko-tw/inspect-flow/issues/1088#issuecomment-7702731583)，廠商檢查不列 `/work_scope`；函式與缺漏路徑為規格設計（非負責人裁定） | DOM-AC88 |
| DOM-R89 | 公司廠商資料與聯絡窗口 API 沿用公司管理的 Admin 或人員管理權授權，未登入 401、無人員管理權且非 Admin 403。變更**必須**與資料同交易寫稽核，無變動不寫：`company.vendor_profile_updated`（`vendor_code`、`erp_vendor_code`、`remarks`、`work_scope` 的前後值）、`company.contacts_updated`；不再產生工項類別清單的事件。聯絡窗口手機與 Email 屬個資，稽核**不得**記完整值：手機只留最後三碼、Email 只留第一個字元與網域，姓名與職稱照記；窗口順序是保存資料，只換順序也要寫稽核；遮罩後前後看不出差異時，該窗口記為「聯絡方式已變更」。承接工項沿用廠商資料稽核規則，記錄實際變動的前後文字，清空以 `null` 記錄 | 必須／不得 | [#1088](https://github.com/speko-tw/inspect-flow/issues/1088)；DOM-R22、DOM-R82、ALG-R07～R09；窗口遮罩為既有規格 | DOM-AC89、DOM-AC91 |
| DOM-R90 | 公司詳情頁**必須**包含基本資料區（簡稱、全名、廠商代碼、ERP 廠商代號、統一編號、地址、電話、傳真、Email、英文名稱、網站、備註、承接工項）、聯絡窗口區（預設顯示 3 列、可新增、可選主要窗口）與既有 Logo 區；**不得**提供工項類別管理頁、入口或路由。承接工項在基本資料區以可清空的多行文字欄位編輯，與基本資料一起儲存，不設字數上限；範本庫工程類別不共用此欄位。畫面**必須**使用共用元件（`DataTable`、`EmptyState`、Button 四層）與按鈕用詞（新增、修改、捨棄變更、繼續編輯，UDS-R23～R40），欄位錯誤顯示在欄位旁並聚焦，結果訊息靠近觸發的操作、套用訊息前綴；有未儲存變更時離開須確認；同統編重複與尚缺的廠商必填項目以提示呈現、不阻擋儲存；360px～1280px 與淺深色都可操作 | 必須／不得 | [#1088](https://github.com/speko-tw/inspect-flow/issues/1088)；DOM-R82、PR-19、UDS-R23～R40 | DOM-AC90、DOM-AC91 |
| DOM-R91 | `Company.work_scope` 表示公司承接的工程項目，為可空值 SQL `Text` 欄位，透過 `vendor-profile` 讀取與修改，並顯示在公司詳情頁基本資料區。本文省略時保留原值；傳入 `null`、空字串或純空白字串時清空為資料庫 `null`；儲存前移除整段文字外側空白，保留內部文字原樣。不另設字數上限。它是單一自由文字欄位，不拆分、解析、去重或與範本庫工程類別連結 | 必須 | [負責人直接指示（#1088）](https://github.com/speko-tw/inspect-flow/issues/1088)；欄位 key、型別與正規化為本規格設計；其文字欄位與可清空要求依負責人指示。正規化沿用既有公司選填文字慣例 | DOM-AC84、DOM-AC85、DOM-AC88～AC91 |

### 專案固定角色與管理權（凍結，#1071）

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| DOM-R19 | 專案成員每個專案恰有一個固定角色：專案查閱人員、專案查核人員、專案工程師或專案經理。角色依此順序逐層包含；高階角色包含低階角色能力，不得多角色並存、合併權限或以權限聯集授權。 | 必須 | #1071 | DOM-AC14 |
| DOM-R20 | 固定角色定義只讀，系統提供上述四個角色；不得提供自訂角色新增、改名、刪除、權限集合或角色範本管理。 | 必須／不得 | #1071 | DOM-AC14、DOM-AC47 |
| DOM-R21 | 單一專案角色決定該專案權限；專案查核人員以上（含工程師、經理）具有被指派候選、我的任務可見與執行查核資格。規劃、派出及調整指派的操作者須為專案工程師以上。 | 必須 | #1071 四角色逐層包含；候選資格含專案工程師與經理、工程師完成查核：負責人裁定（2026-12-15，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7720731381)；[KD-78](../../intents/03-decisions-and-stack.md#kd-78)） | 由 inspection-planning、field-ui 驗收 |
| DOM-R22 | 權限與角色變更必須寫稽核紀錄；包括固定角色指派、專案成員新增／移除、全域管理權授予／收回及專案生命週期操作。稽核資料模型及事件內容由 audit-log 定義。 | 必須 | KD-29；#1071；事件細節由 audit-log 驗收 | 由 audit-log 驗收 |
| DOM-R23 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限）。原規定：Service 層應能算出一個 `Role` 的影響範圍（持有它的 `ProjectMember` 筆數與涉及的不重複 `User` 人數），供修改或刪除前顯示。四個固定角色唯讀，不再有角色的修改或刪除，這條隨之撤回。 | 撤回 | 原依據：[PR-18](../../intents/02-principles.md#pr-18)、[KD-26](../../intents/03-decisions-and-stack.md#kd-26)；撤回依據：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071) | 原驗收：DOM-AC17（同樣撤回） |
| DOM-R24 | **已被取代**（已取消，沒有取代條目，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原規定：替 `kind = customer` 的 `Company` 所屬人員指派「有修改能力」的角色時，功能規格必須顯示確認提示、但不阻擋，Service 層提供「有修改能力」的判斷（角色的權限代碼中只要有一個動作不是 `read` 就算）；公司不再有類型，這個提示與判斷一併取消，沒有取代條目。 | 已取代 | 原依據（已取消）：負責人決定（#63，2026-09-26）；判斷規則為負責人裁定（[DOM-Q3](#dom-q3)，[#123](https://github.com/speko-tw/inspect-flow/issues/123)，2026-09-27）：規則簡單，寧可多提醒一次；讀取的動作一律寫成 `read` 為負責人裁定（[PR #205](https://github.com/speko-tw/inspect-flow/pull/205#issuecomment-5851837293)，2026-09-27），見 DOM-R35；取代依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29） | 原驗收：DOM-AC26（判斷）；確認提示由提供指派操作的功能規格驗收（已隨取代條文改寫） |
| DOM-R25 | `ProjectMember` 表示一個 `User` 參與一個 `Project`：**必須**具備 `project_id`（外鍵指向 `Project`）與 `user_id`（外鍵指向 `User`），皆不可空值；同一個 `Project` 與 `User` 的組合**必須**唯一。每筆 `ProjectMember` **必須**恰有一個 DOM-R19 定義的固定角色，不得有零個或多個角色。以上由資料庫約束保證。成員的角色下限與移出方式見 DOM-R36 | 必須 | [KD-27](../../intents/03-decisions-and-stack.md#kd-27)；成員不依賴公司見 DOM-R52 | DOM-AC18 |
| DOM-R26 | 一人在一專案的權限完全由其唯一固定角色依 DOM-R19 逐層包含決定，不使用多角色聯集；非成員無專案權限。 | 必須 | #1071 | DOM-AC15 |
| DOM-R27 | Admin 的系統管理例外來自 `is_admin`，不需要、也不透過 `ProjectMember`；授權檢查如何套用 Admin 與固定角色，由 `authentication` 執行。 | 必須 | [KD-24](../../intents/03-decisions-and-stack.md#kd-24)；#1071 | 由 authentication 驗收 |
| DOM-R34 | 四個固定角色的名稱必須彼此唯一且唯讀；角色值與名稱映射由程式集中維護，不提供自訂角色 CRUD。 | 必須 | #1071 | DOM-AC24 |
| DOM-R36 | 有效的 `ProjectMember` 必須恰有一個 DOM-R19 固定角色。把人移出專案時**必須**刪除該筆 `ProjectMember`，不保留「已移除」的紀錄；它的角色指派**必須**一併刪除，由資料庫外鍵的連帶刪除保證。其他成員的指派與 `Role` 本身不受影響；成員在專案中建立的其他資料不因移出而改變 | 必須 | 負責人裁定（[DOM-Q5](#dom-q5)，[#125](https://github.com/speko-tw/inspect-flow/issues/125)，2026-09-27）；[KD-21](../../intents/03-decisions-and-stack.md#kd-21) 只規範人員停用；移出專案的稽核紀錄見 DOM-R22 | DOM-AC27 |
| DOM-R35 | 專案固定角色所需的權限動作碼必須集中登記於程式內一份登記表，不另建可由使用者編輯的權限代碼資料表。所有功能規格登記使用的代碼及其所屬功能；代碼在登記表中唯一，寫入未登記代碼必須拒絕，檢查涵蓋所有 ORM 寫入。格式須符合 `<資料>.<動作>`、ASCII 小寫 snake_case，動作讀取一律命名 `read`；代碼長度最多 64 字元，見 DOM-R31。固定角色授權矩陣只引用已登記代碼，不得新增自訂 Role 權限集合。 | 必須 | DOM-Q3、#121、PR-03；固定角色依 #1071 | DOM-AC25 |
| DOM-R92 | 三項全域管理權為人員管理、跨專案管理、範本管理，逐人授予或收回；不得表示為專案角色或使持有人取得任何專案內容權限。管理權實體及 API 表示屬規格設計。登入落點依 [ADM-R23 固定優先序](../admin-dashboard/spec.md#landing-priority)；全查閱成員不論另有範本／人員管理，仍採我的專案分支；無專案角色而兼具範本與人員管理權者到範本。角色判斷計入封存會員；唯一使用中專案依完整本人會員集合排除封存後判定，清單失敗／唯一性不明留在我的專案。落點不增加內容權限。 | 必須 | [#1071 多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689) | DOM-AC92；ADM-AC67～AC74 |
| DOM-R55 | 系統提供四個固定角色的唯讀定義；ProjectMember 建立或變更只接受一個固定角色，不提供 Role CRUD 或任意權限集合 API。 | 必須／不得 | #1071 | DOM-AC47 |
| DOM-R52 | 專案成員只依 `user_id` 關聯人員，**不得**要求人員有所屬公司：沒有公司的人（獨立或外部人員）也**必須**能加入專案、被指派角色。專案角色跟著人，不跟著公司：人員換公司、解除連結或所屬公司被停用，都**不得**改變他的 `ProjectMember` 與角色指派；DOM-R84 的公司關係不得改變此權限規則 | 必須 | [KD-46](../../intents/03-decisions-and-stack.md#kd-46)；負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：沒有公司的人也可加入專案，專案角色跟著人 | DOM-AC42 |


### 專案生命週期及人員管理（凍結／待決）

現行契約依固定四角色及三項全域管理權定義；歷史外部身分旗標不作授權來源。既有專案工程師／現場工程師與「看全部專案進度」／「管理範本」依 #1071 裁定映射至專案經理／查核人員／跨專案管理／範本管理；其他無唯一對應資料才逐人待決。

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| DOM-R59 | P3 切換後，取得專案內容權限必須由單一授權入口依 User 有效狀態、該專案 ProjectMember 的唯一固定角色及 DOM-R19 階層矩陣判斷。端點、`/auth/me` 與 `/me/projects` 不得各自以多角色聯集或舊模組權限重算。 | 必須 | #1071；集中計算為規格設計 | AUT-R19、AUT-R51 |
| DOM-R60 | 三項全域管理權（人員管理、跨專案管理、範本管理）必須與專案內容授權分離；持有者只有對應管理功能，不因該權限成為專案成員或取得專案資料。具體權限實體及 API 欄位屬技術設計。 | 必須 | #1071 | DOM-R92、ADM-R09、ADM-R10、ADM-R46 |
| DOM-R61 | 三項管理權（人員管理、跨專案管理、範本管理）的授予與收回只由 Admin 執行；不得以專案角色或權限組合表達。 | 必須 | #1071 | ADM-R09 |
| DOM-R62 | 全域管理權只授予對應管理範圍；跨專案管理權可存取的摘要欄位依 admin-dashboard 白名單，範本管理權只管理範本庫，均不得授予 Project 的讀寫內容權。 | 必須 | #1071 A1～A3 | DOM-AC92 |
| DOM-R63 | 專案固定角色及三項全域管理權不得經由可組合、可套用的權限組合授權；使用者每專案只有 DOM-R19 的一個角色。 | 必須 | #1071 | DOM-AC47、DOM-AC92 |
| DOM-R64 | 已不使用獨立建立者角色。建立或轉移專案管理責任由專案經理固定角色承接；每個有效專案須維持至少一位專案經理，依 DOM-R65～R67。 | 必須 | #1071 | DOM-AC93 |
| DOM-R65 | 建立專案者須為 Admin 或具有跨專案管理權者，建立時必須在同一交易指定一位啟用中的專案經理並建立其 ProjectMember；可指定建立者本人。交易失敗時 Project 與 ProjectMember 均不得部分提交。 | 必須 | #1071 | DOM-AC94、DOM-AC108 |
| DOM-R66 | 專案基本資料只有專案工程師、專案經理或 Admin 可建立／修改；跨專案管理權不授予專案內容修改權。 | 必須 | #1071 | DOM-AC96（一般欄位授權）；DOM-AC74（company_role 變更） |
| DOM-R67 | 每個專案至少須有一位專案經理。經理責任須以明確轉移操作交給另一位成員；經理之間不得互相移出或降級；只有 Admin 可移出或降級任一經理，且須填原因並寫稽核（例外：Admin 重新啟用人員時選擇不還原其經理身分不需原因，因停用期間他已不是有效經理，重新啟用確認即為交接，操作紀錄照常記錄移出的專案；重新啟用時專案已有其他啟用中經理者以專案工程師回去，不會出現兩位經理，見 DOM-R33；[負責人 2026-12-19 裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7865674836)）；每個專案仍須至少一位啟用中的經理，移出或降級最後一位前須先指定接手者。轉移時原經理預設改為專案工程師，轉移請求可改選其他角色或讓原經理退出專案，目標須為啟用中人員；轉移前後狀態須在同一交易更新（[負責人 2026-12-19 裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7859733886)）。帳號停用仍依 DOM-R06、DOM-R07、AUT-R14。刪除人員前，若其仍是任一專案唯一 PM，須先完成原子轉移；不能因其已停用、專案已封存或保留刪除識別列，就略過交接。 | 必須 | #1071；既有停用契約 | DOM-AC95、DOM-AC109、ADM-AC84 |
| DOM-R68 | P3 遷移保留已裁定映射：舊專案工程師→專案經理、舊現場工程師→專案查核人員、舊專案查閱人員→專案查閱人員；「看全部專案進度」→跨專案管理、「管理範本」→範本管理。自建角色、無角色及其他無唯一對應資料逐筆待決（負責人）。 **P3 切換前的 #1064 歷史 migration** 與上述 P3 固定角色映射分開：只接受 `c13b5e7a9d20` 與 0.6.x `make init` 的兩種已知完整舊快照；名稱不分大小寫、`is_assignable`、`is_external_allowed` 及完整舊權限集合均須匹配，六種已知集合只補缺碼到固定目標，自訂或任何未知集合不動。固定目標與屬性沿用 #1064 原契約：「專案工程師」＝固定 24 個專案範圍代碼，含 `project.read`、`project.update`、`project_member.manage`、建立計畫、派出任務、查核項目讀取與編輯、`evidence.manage`、`evidence.read`、`inspection_result.read`、`inspection_result.follow_up`、`inspection_task.correct`，不含 `inspection_task.inspect`；「現場工程師」＝七碼：`project.read`、`project_inspection_item.read`、`project_zone.read`、`inspection_plan.read`、`inspection_task.read`、`inspection_task.inspect`、`inspection_task.correct`，不含 `evidence.read` 與 `inspection_result.read`；「專案查閱人員」＝七個唯讀碼：`project.read`、`project_inspection_item.read`、`project_zone.read`、`inspection_plan.read`、`inspection_task.read`、`evidence.read`、`inspection_result.read`；`is_assignable` 預設「現場工程師」「專案查閱人員」為 `true`、「專案工程師」為 `false`；`is_external_allowed` 預設只有「專案查閱人員」為 `true`（不預建外部寫入角色）；初始化與一般資料回填遇同名角色不覆蓋其內容與兩個屬性；#1064 migration 僅修復 DOM-AC63 列明的完整舊版快照。每個被修改角色恰一筆 `role.updated`，before／after 是完整排序集合，actor 為 `is_system = true` 的系統使用者，角色修改與事件同交易；有待補角色卻無系統使用者時全數回滾，沒有待補角色則可前進；重跑不再修改或重複稽核。DOM-AC63 原文只驗收此歷史升級路徑；其「初始化／一般回填」指 #1064 當時的舊模型，不要求 P3 新安裝建立三個舊角色、建立者角色設定或權限組合。P3 新安裝與四固定角色初始化仍依 DOM-R53／DOM-AC43。 | 必須；待決（負責人） | #1071；[#1064 第一批決定](https://github.com/speko-tw/inspect-flow/issues/1064#issuecomment-7672221489)、[第二批決定](https://github.com/speko-tw/inspect-flow/issues/1064#issuecomment-7675190809) | AUT-AC74；DOM-AC63；ALG-R27、ALG-AC33 |
| DOM-R69 | `GET /api/v1/me/projects` 只回傳登入者具有 ProjectMember 身分的專案及其單一角色；Admin 或跨專案管理權不擴大列表範圍。 | 必須 | #1071 A3 | DOM-AC50、ADM-AC65 |
| DOM-R70 | 專案成員名冊全體專案成員可讀（姓名、公司、角色，不含 email 與電話）；寫入限專案經理或 Admin：加入、一般角色調整、移出及經理責任轉移。經理之間不得互相移出或降級，Admin 移出／降級經理須填原因；名冊以獨立的回應模型輸出，欄位僅 `id`、`user_id`、`username`、角色、`name_zh`、公司與狀態欄位，不得含 email 與電話；候選資格與指派操作者權限分離。成員 API 精確路徑、回應及錯誤契約依介面表保留。 | 必須 | [#1071 已定案的模型](https://github.com/speko-tw/inspect-flow/issues/1071)（負責人 2026-12-13 指示：「成員名冊人人可看（姓名、公司、角色），不顯示 email 與電話」）；ADM-R27；[權限模型](../../intents/07-permission-model.md) | DOM-AC27、ADM-AC64、DOM-AC108、DOM-AC109 |
| DOM-R71 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限）。原規定：`User.is_external_collaborator` 外部協作人員標記（Admin 建立帳號時必選、沒有預設值；外部身分只看標記、不看所屬公司，與 `auth_source = external` 是兩件事）。「不分內部外部，只看公司」後，外部協作人員概念整個拿掉。 | 撤回 | 原依據：負責人裁定（[#538 第 25 點](https://github.com/speko-tw/inspect-flow/issues/538)，2026-10-10）；撤回依據：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071) | 原驗收：DOM-AC67、DOM-AC69（同樣撤回） |
| DOM-R72 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限）。原規定：外部可用角色與寫入口檢查：`Role.is_external_allowed`、權限代碼登記表的 `external_allowed`，外部協作人員只能被指派外部可用的角色，Admin 也不得破例。 | 撤回 | 原依據：負責人裁定（[#538 第 25 點](https://github.com/speko-tw/inspect-flow/issues/538)，2026-10-10）；撤回依據：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071) | 原驗收：DOM-AC68、DOM-AC69（同樣撤回） |
| DOM-R73 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限）。原規定：改標記或改角色：外部協作標記任一方向變更都須以 `confirm_external_transition` 明確確認；內部改外部、或角色取消「外部可用」時，不合格者須擋下並列出角色與人員（`user.external_not_qualified`），外部改內部確認後放行並寫稽核。專案封存、恢復及刪除的現行規則改由 DOM-R94 承接。 | 撤回 | 原依據：負責人裁定（[#538 第 25 點](https://github.com/speko-tw/inspect-flow/issues/538)，2026-10-10）；撤回依據：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071) | 原驗收：DOM-AC70（同樣撤回） |
| DOM-R94 | Project 狀態為進行中、結案或封存；結案鎖定查核資料寫入，報告仍依 RPT-R25 及既有角色／快照檢查；封存凍結所有寫入，只能查看、下載及重新打包既有成果。專案經理、跨專案管理者或 Admin 得結案、封存與恢復；封存恢復至結案，結案重新開案至進行中，兩種操作均須填原因。人員管理權與範本管理權不授予專案生命週期操作權。 | 必須 | [負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)；權限沿用 #1071 | DOM-AC106；STM-R19；RPT-R25 |
| DOM-R74 | **已撤回並由 DOM-R95 取代**：原規定以封存滿 30 日作為整案刪除條件並連帶刪除報告的部分已撤回。刪除前顯示報告數量及輸入專案代號確認的防誤操作保護，改由 DOM-R95 保留並適用於移出與正式銷毀；本編號只保留供既有引用追蹤，不得重用。 | 撤回／由 DOM-R95 取代 | 原依據：舊 #1071 B5；取代依據：[負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040) | DOM-AC107 改驗 DOM-R95 |
| DOM-R95 | 一般移出申請提出後 30 天才可執行；恢復或任何內容變動即取消。移出前必須產生並驗證完整封存包、交給指定保管人並登記位置；#1105 上線前以紅字及另存確認提醒但不硬擋，上線後須先匯出已核發報告，Admin 得填理由作匯出例外並留紀錄，此例外不得豁免完整包與交接。移出或正式銷毀執行前，管理介面必須提供影響摘要（含已核發報告數量），並要求輸入專案代號確認；提交時重驗條件，取消或失敗不得部分變更。移出後保留目錄卡（專案識別、已核發報告編號與版次、保管人、位置）、不可重用 Project UUID、各核發報告 hash、封存包 ID；移出不等於正式銷毀。測試／示範專案僅於提交時確認從未核發報告才得直接刪除，並沿用影響摘要及專案代號確認。正式銷毀另須保存期滿、無保全且經核可；保存期未明不得銷毀。還原備份後須先重套移出／刪除與退場台帳再上線；既有備份可能仍含已移出或刪除資料，不得宣稱固定天數後所有副本消失。 | 必須 | [負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040) | DOM-AC107；RPT-R25；audit-log |
| DOM-R75 | 公司刪除須先停用、輸入名稱確認且旗下沒有 User（含停用但未刪除者）；刪除 User 同時清 company_id。公司曾被任何紀錄引用時，不 DELETE 主檔，改永久退場：原 UUID／既有工程關係保留、名錄與候選永久排除、既有專案標「（已刪除）」，保留最小歷史識別及報告需要的公司資料／Logo，清除 CompanyContact，後續報告仍可帶入。從未引用者才實體刪除；名稱及 vendor_code 仍在同一唯一命名空間保留，不能釋放給新公司。刪除不得 cascade 報告或改歷史操作者，永久退場不得啟用；目前引用歸零不等於從未引用，也不觸發自動實體清除。引用、資料、FK 與 revision 技術契約見[生命週期資料契約](#deletion-contract)。 | 必須 | [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)；KD-21 | DOM-AC98～AC105；RPT-AC29 |
| DOM-R76 | **本公司角色**：`Project` **必須**具備 `company_role`（本公司在這個案子的角色），資料庫不可空值，一個專案只有一個值。值取自程式內登記的列舉（比照 DOM-R35 的登記表，不用資料庫 enum，新增角色不需改資料表）：目前只有 `contractor`（承攬施工方）與 `supervisor`（監造方）。每個角色值在登記表中對應一個檢查層級：`contractor` 對應 `self_inspection`（一級自主檢查）、`supervisor` 對應 `spot_check`（二級抽查（驗））；角色標籤與檢查層級分開登記，之後新增角色（例如 PCM 屬二級）只加標籤並指定其層級，其他角色（例如第三方檢驗）加入時再決定它屬哪一級、要出哪種報表（[KD-51](../../intents/03-decisions-and-stack.md#kd-51)）。建立 `Project` 時呼叫端得省略，省略時為 `contractor`；帶 `null` 或未登記的值回 422（共用驗證錯誤，資料不變），前端**必須**明確送出選取值、不依賴後端預設（`admin-dashboard` ADM-R40），選項由唯讀端點 `GET /api/v1/project-company-roles` 提供（專案管理 API 表）。登記表**必須**在 ORM model 寫入前檢查並拒絕未登記的值（比照 DOM-R35，涵蓋所有經 ORM model 的寫入）。既有專案由 migration 一律回填 `contractor`；migration 只新增欄位與更新資料、不重建資料表，回填寫字面值 `contractor`，不 import app 內的登記表或 model。**修改**：專案工程師、專案經理或 Admin 得修改；修改時**必須**同時提供 `company_role_change_reason`（原因，去除前後空白後 1～256 字元），缺少或去除前後空白後為空回 422 專用錯誤碼（改角色需填原因），超過上限回共用驗證錯誤；`company_role` 沒有變動時不需要原因、也不寫稽核。修改只影響之後新建的 `Inspection Task`（檢查層級於建立時帶入、派出時固定，`inspection-planning` IP-R16）；已建立的任務與已核發的報表不變；改角色後重新產生的報表若層級不同，視為新文件，不接續舊版次（適用情境與版次邊界隨報表規格與 [G-07](../../intents/05-open-questions.md#g-07)）。修改成功**必須**在同一交易寫 `project.updated`，記下 `company_role` 的前後值與 `company_role_change_reason`（`audit-log`）。畫面規則（開案欄位、專案頁顯示與改角色確認框）見 `admin-dashboard` ADM-R40～ADM-R42 | 必須／得 | 負責人裁定（[#559 六題裁定](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093033801)、[#559 專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)、[#559 最後一題](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093217072)，2026-10-10；衝突處以修正為準）：必填、預設承攬施工方、既有專案補承攬施工方、一案一角色、角色先兩種且標籤與層級分開存、開案後可改且限專案工程師以上或系統管理者、改角色寫稽核（舊值、新值、原因）、只影響新建任務、已核發報表不變（「修改原因必填」是規格設計（非負責人裁定），#1071 的最終角色門檻為專案工程師以上或 Admin）；[KD-51](../../intents/03-decisions-and-stack.md#kd-51)、[KD-39](../../intents/03-decisions-and-stack.md#kd-39)；欄位名、列舉值、migration 回填寫法、原因長度、確認框文字與專用錯誤碼為規格設計（非負責人裁定） | DOM-AC73、DOM-AC74 |
| DOM-R77 | 專案成員人數必須計算 `User.is_active = true` 的 ProjectMember；具體有效成員統計在專案清單、首頁摘要及成員數摘要間共用同一口徑。不依舊協作者標記或到期日判斷有效成員。 | 必須 | #286；固定角色模型依 #1071 | DOM-AC76 |

### 字串長度與格式的檢查方式（凍結）

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| DOM-R30 | 固定 `Role` 定義的名稱欄位最多 64 個字元，資料庫欄位長度為 64；角色名稱由程式集中定義，不提供使用者任意新增或改名。固定權限動作碼依 DOM-R35 的程式登記表，不另設可編輯權限代碼資料表。長度的算法與檢查方式見 DOM-R31 | 必須／不得 | [#121](https://github.com/speko-tw/inspect-flow/issues/121) 的既有長度契約；#1071 固定角色 | DOM-AC21、DOM-R35 |
| DOM-R31 | DOM-R28、DOM-R29、DOM-R35、DOM-R45、DOM-R49、DOM-R80 的長度以字元數計，不是位元組數。長度上限必須落在資料庫型別；PostgreSQL 直接拒絕超長值。SQLite 不強制 VARCHAR 長度，後端因此必須在寫入前檢查長度與格式，涵蓋所有 ORM 寫入（含初始化與 migration），不能只檢查 Service 層。 | 必須 | DOM-Q1；PR-03；跨 ORM 入口為本規格推導 | DOM-AC19、DOM-AC21、DOM-AC34、DOM-AC37 |

<a id="project-business-fields"></a>
### `Project` 業務欄位（凍結）

本段依 [KD-39](../../intents/03-decisions-and-stack.md#kd-39)（[#71 留言](https://github.com/speko-tw/inspect-flow/issues/71#issuecomment-5870105643)、[#71 補充](https://github.com/speko-tw/inspect-flow/issues/71#issuecomment-5872016815)，2026-09-28） 由草稿轉為正式並納入凍結範圍。UUID 主鍵、`project_code` 與建立及修改紀錄已由 DBF-R11～DBF-R14 凍結；`project_code` **得**與其他 `Project` 重複，見 DBF-R13。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| DOM-R40 | `Project` **必須**具備必填業務欄位：`project_code`（專案編號／代號，定義見 DBF-R12，得重複見 DBF-R13）、`name`（工程名稱）、`client_name`（業主／委託單位）、`site_location`（整體工程地點）。以上四個欄位**不得**為空值，由資料庫約束保證，建立時**必須**由呼叫端提供；另有必填欄位 `company_role`（本公司在這個案子的角色），不得為空值，但建立時得省略並取預設值（定義見 DOM-R76） | 必須 | [KD-39](../../intents/03-decisions-and-stack.md#kd-39)（依據：架構基準 §12.2、§38 Project）；「業主／委託單位」是介面建議用語，公共工程等契約文件的正式稱謂於報表規格另行調整（負責人決定，[#71 留言](https://github.com/speko-tw/inspect-flow/issues/71#issuecomment-5870105643)，2026-09-28）；`company_role` 為必填的依據見 DOM-R76 |
| DOM-R41 | `Project` **得**具備選填業務欄位：`planned_start_date`（預計開工日）、`planned_completion_date`（預計完工日），皆允許空值 | 得 | [KD-39](../../intents/03-decisions-and-stack.md#kd-39) |
| DOM-R42 | `project_code` 與既有 `Project` 重複時**不得**阻擋建立或儲存，由 DBF-R13 的資料庫規則保證。Service 層**必須**提供依 `project_code` 查出既有 `Project` 的介面，供新建或修改 `Project` 時判斷是否重複並提示警告；警告畫面與提示時機由使用這個介面的功能規格負責 | 必須 | [KD-39](../../intents/03-decisions-and-stack.md#kd-39)；重複時提示警告但不阻擋為負責人補充裁定（[#71 留言](https://github.com/speko-tw/inspect-flow/issues/71#issuecomment-5872016815)，2026-09-28） |
| DOM-R43 | `Project` 建立後**必須**直接可用，供內業建立查核工項，**不要求**額外的啟用步驟；`Project` **必須**有生命週期狀態，依序為進行中、結案、封存，建立時為進行中，既有專案由 migration 回填為進行中。其他參與單位（承攬／送審等）**不**列為建立 `Project` 的必填欄位，待上線後依需求調整；選填專案相關公司依 DOM-R84 管理，不改變建立時可留空的規則；`company_role` 是本公司自己在專案的角色，不屬於「其他參與單位」，不受此限（DOM-R76）。驗收依 DOM-AC31、DOM-AC106。 | 必須 | [負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)；[KD-39](../../intents/03-decisions-and-stack.md#kd-39) |
| DOM-R44 | `Project` 字串欄位的長度上限：`project_code` 32（沿用 DOM-Q1 的暫定值，[#121](https://github.com/speko-tw/inspect-flow/issues/121#issuecomment-5845332305)，**待確認**）、`name` 128、`client_name` 128、`site_location` 256；超過上限的值**必須**被拒絕。`name`、`client_name`、`site_location` 不限格式；長度的算法與檢查方式見 DOM-R31 | 必須 | `project_code` 依 [DOM-Q1](#dom-q1)（[#121](https://github.com/speko-tw/inspect-flow/issues/121)）暫定、待確認；`name`、`client_name`、`site_location` 是本規格依 DOM-R28（`User`）、DOM-R29（`Company`）的既有長度慣例推導的暫定值，intents 未定，見 PR 說明 |

### Plan／Task 與需求快照（部分凍結）

本次凍結 Plan、Task、Task 項目關聯及 Task Requirement Snapshot 的資料模型基線。業務狀態與行為依 `state-machines` 的凍結範圍；本節只定義領域關聯與歷史資料責任。未明確由意圖裁定的欄位結構均為**規格設計（非負責人裁定）**。

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| DOM-R56 | `Inspection Plan` **必須**關聯一個 `Project`；`Inspection Task` **必須**關聯一個 Plan。Plan 與 Task 各自以 UUID 識別並沿用 `database-foundation` 的共通建立、修改欄位。Task 另有可空、含時區的 `dispatched_at`；首次由 `DRAFT` 派送時記錄伺服器時間，之後狀態轉換不得變更。新建 `DRAFT` 的值為空。新增欄位的 migration 對既有非 `DRAFT` Task 以 `created_at` 近似回填，既有 `DRAFT` 保持空值。Task 的狀態與 Plan 衍生狀態依 [state-machines](../state-machines/spec.md#凍結範圍與阻擋議題)；關聯欄位、外鍵、時間回填及刪除約束為規格設計（非負責人裁定） | 必須 | [PR-01](../../intents/02-principles.md#pr-01)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)；`dispatched_at` 與歷史回填依 #416 維護者裁定；欄位與約束為規格設計（非負責人裁定） | DOM-AC51、DOM-AC54 |
| DOM-R57 | 一筆 Task **得**包含一筆以上的專案查核項目；系統**必須**以明確的 Task 項目關聯保存每筆項目對應的 `ProjectInspectionItem`，並為每筆關聯保存建立任務當時的 `Task Requirement Snapshot`。Snapshot 必須能保留當時需求並可追溯標準變更；KD-55 的作廢與文字更正依 `inspection-planning`，不得以目前項目內容靜默覆寫既有歷史。關聯與 Snapshot 的表格／子表及精確欄位為規格設計（非負責人裁定） | 必須；得（多項目） | [PR-04](../../intents/02-principles.md#pr-04)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)；表示法為規格設計（非負責人裁定） | DOM-AC52 |
| DOM-R58 | `ProjectZone` **必須**屬於一個 `Project`，名稱最多 128 字元（沿用 `Project.name` 的暫定上限），先去除名稱前後空白並保存，trim 後不得為空，再以 Unicode casefold 比對，於專案內唯一；空名稱拒絕、名稱長度與正規化算法是**規格設計（非負責人裁定）**。`Inspection Task` **得**關聯一個 `ProjectZone` 並**得**保存補充地點文字；分區與 Task 所屬 Project 必須相同。專案已有分區時建立 Task 必須選一區；無分區時 Task 不得有 `zone_id`。Task 引用中的分區不得刪除。名稱的資料庫唯一約束作法由 T1 選擇，並受 DOM-R34 的 SQLite ASCII 限制；Service 層仍**必須**執行名稱正規化及唯一性檢查。分區管理 API 與細節由 `inspection-planning` 定義。 | 必須／得／不得 | [KD-40](../../intents/03-decisions-and-stack.md#kd-40)、[KD-58](../../intents/03-decisions-and-stack.md#kd-58)；技術細節為規格設計（非負責人裁定） | DOM-AC53 |

<a id="draft-others"></a>
### 其他實體（草稿）

`ProjectZone`、`Inspection Plan`、`Inspection Task`、Task 地點、Task 項目關聯及 `Task Requirement Snapshot` 由本次加入凍結範圍（DOM-R56～DOM-R58、DOM-AC51～DOM-AC53）；`Evidence`、`Evidence Variant` 與照片的項次對應由 [`field-evidence`](../field-evidence/spec.md) 定義（草稿，欄位與關聯以該規格為準）；`Result` 與改善登記由 `completion-validation` 規格定義（草稿）；`Report`、版本、產製嘗試、快照、樣板、樣板版本、勾選保存、公司角色映射與照片引用的欄位一律由 [`report-delivery`](../report-delivery/spec.md) 定義，本規格只保留交接引用；其餘 `Template Item`、`Evidence Requirement` 依各自門檻維持草稿。`Inspection Template` 由 `template-system` 定義且不版本化（KD-03）。

### 預定查完日（#778）

| 編號 | 需求 | 等級 | 依據 | 驗收 |
|---|---|---|---|---|
| DOM-R83 | `InspectionPlan.planned_completion_date` **必須**為可空的 DATE；預設及既有資料為空，不從 Project 日期或建立時間推算。只保存人工日期，不保存逾期旗標或天數；Plan 狀態仍依 DOM-R56／IP-R06 衍生。 | 必須 | KD-74；#778 | DOM-AC82 |
| DOM-R84 | ProjectCompany／ProjectCompanySet 保存專案與公司角色集合、唯一角色鍵及 revision CAS；GET／PUT／候選精確角色門檻仍待決（負責人），不從公司關係推得授權。公司停用／永久退場不移除或改寫既有 ProjectCompany，不遞增其集合 revision；公司自己的來源版本依實際生命週期變更更新，草稿仍依既有 revision／stale 守門。GET 保留已停用／已刪除公司的既有關係、狀態與必要報告欄位。整批 PUT 只對新增或改變的 (role_key, company_id) 檢查公司是否啟用且未刪除；原對應未變者允許保留，不因既有公司已停用／已刪除而使保存失敗，不得藉原引用把公司新增到其他角色。移除關係或真正改值才沿 CAS 遞增集合 revision 並同交易稽核；無變更不遞增。Company 實體刪除只限從未引用分支，ProjectCompany FK 保留引用安全，不作拒絕永久退場的業務門檻；不得 cascade 工程關係。 | 必須；API 門檻待決（負責人） | #917；[公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623) | DOM-AC83、AC99、AC105 |

<a id="deletion-contract"></a>
### 公司與人員的刪除資料契約

以下欄位與資料表示為完成 [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623) 的**規格技術設計**，不宣稱已實作；#1077 須以新 migration 與測試承接，不能只將 is_active 改為 false。

| 編號 | 需求 | 強度 | 依據 | 驗收 |
|---|---|---|---|---|
| DOM-R93 | User 永久退場保留原 UUID、建立／修改識別與必要 FK，新增唯讀 deleted_at；其一經設值不得清回空值，並強制 is_active=false。清除下表帳號主檔個資、公司連結與認證資料，不能靠一般啟用、重設密碼、批次更新或外部同步復活。名冊顯示已刪除人員；工程與報告從必要歷史姓名快照顯示，不再讀被清空的個資。Task 開始者新紀錄在開始當下保存姓名；刪除前只為舊列補寫的姓名標記為刪除前最後可得姓名，不宣稱為事件當下快照。導入生命週期旗標前的既存 User／Company 引用來源無法完整重建，migration 一律保守標為曾引用；新列才依同交易追蹤維護。原帳號名稱／email 清除後不再占用其唯一值；重新建立只能得到新 UUID 與新授權，不能接回舊會員或歷史操作者。 | 必須 | KD-21；[公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)；欄位／佔位值為技術設計 | DOM-AC07、AC101～AC103 |

| 資料 | 永久退場處理 |
|---|---|
| User 主檔 | email、name_en、extension_1、extension_2、mobile、line_id、wechat_id、responsibilities、employee_no、department、location、company_id 清為 NULL；name_zh 改為固定非個資標記「已刪除人員」，不保留原姓名於主檔；其他既有個人聯絡欄位一併清除。external_source、external_id、external_synced_at、external_provided_fields、company_login_allowed_until、external_unbound_at 清空，auth_source 置 local，避免同步匹配復活；同一個公司帳號再次登入時視為未綁定、只能得到新 UUID。
| 帳號／認證 | username 改為不含原個資的唯一內部佔位值；本次技術設計採 `deleted-` 加 UUID 前 24 位小寫十六進位字元，總長 32，符合 username 格式及唯一約束。不得由佔位值推導狀態，以 deleted_at 為準。原 username／email 不保留占用；刪除 UserPassword 及全部 AuthSession，任何既有憑證均不能使用。普通未刪除帳號仍遵守原必填、格式與唯一約束。 |
| 歷史顯示 | 已保存的姓名／actor／uploader／recorded_by／completed_by 快照不改寫。只有 User FK 而無姓名快照的顯示，刪除前保存其原有必要顯示資料並標明來源；最後可得姓名不得冒稱事件當時姓名。不把接任者回填為歷史操作者，也不為清除證明再複製 email、手機、LINE。 |
| Company 主檔 | 有引用者保留原 UUID、deleted_at、名稱與廠商識別，以及 RPT-R09 需要的 report_name／report_name_en、tax_id、address、phone、fax、email、website、Logo／雜湊等公司資料。清除所有聯絡窗口資料，不再提供一般名錄／候選或啟用／編修入口。Logo 不得因主檔退場而被檔案清理移除。 |
| 刪除狀態與引用 | User／Company 的 deleted_at 為唯讀且單向；is_active=false 不足以表示已刪除。has_ever_been_referenced 為單調歷史引用標記，引用建立須同交易記錄；不能因移除現行 FK／專案關係而清回 false。既有資料須盤點各 FK、無 FK 的業務識別與歷史快照，不只查 ProjectCompany；無法證明從未引用時採保留識別的永久退場，不猜成零引用。引用盤點涵蓋任何既存紀錄中的對象／操作者識別（含附屬資料與稽核），不能僅因紀錄自足或無 FK 就忽略；刪除本次新增的結果事件不倒推改變提交前已驗證的分支。 |
| 名稱／代碼保留 | Company 名稱及 vendor_code 的唯一範圍含啟用、停用、永久退場與實體刪除留下的識別保留資料。零引用實體刪除時以不含窗口個資的識別保留簿保存原 UUID、正規化名稱／廠商代碼；保留簿不以 FK 阻止刪 Company。建立／改名／刪除使用同一唯一命名空間並同交易防競態，不自動合併同名公司。report_name、tax_id 不因此新增唯一限制。 |
| 確認、交易與保存 | 刪除前先停用、重查引用／旗下人員／唯一 PM 與名稱，須在同一交易內再次驗證，不能只靠確認畫面的舊數量。未完成指派顯示影響並提供合法交接入口，不改寫完成者。唯一 PM 未完成轉移、公司尚有人員、名稱不符或交易失敗均不留下部分清除／成功事件；重送已完成刪除不重複寫成功事件。零引用主檔刪除後仍保留必要稽核與公司識別保留簿，不承諾所有資料消失。 |

個資清除範圍為帳號主檔與本裁定指定的公司聯絡窗口；必要歷史姓名／合法既有快照依工程保存需要保留，期限由使用單位確認。自動實體清除已永久退場公司不在本次範圍。P2 的刪除保護不得因 P3 尚未切換而略過，既有角色相容表示依 DOM-R68 已裁映射及 #1077 技術設計承接，不自行猜測未裁定資料。

### 郵件帳號資料（#1208）

此擴充於本 PR 合併後納入 User 基準；其餘實體凍結狀態不變。欄位命名與約束為規格設計（非負責人裁定），依 [KD-79](../../intents/03-decisions-and-stack.md#kd-79)～[KD-81](../../intents/03-decisions-and-stack.md#kd-81)。

| 編號 | 需求 | 強度 | 依據 | 驗收 |
| --- | --- | --- | --- | --- |
| DOM-R96 | User 新增 email_verified_at（UTC、可空）及 pending_email（可空）；email_verified_at 只證明目前正式 email。既有帳號 migration 一律留空，不批次認證。本人與人員管理者改已啟用帳號時，先存待確認資料，正式 email 與其驗證標記不變；確認須新信箱 token 加本人登入與現密碼（AUT-R60），不得由人員管理者或新信箱持有人單憑連結取代本人；成功才依 DOM-R02 不分大小寫唯一性原子換值並驗證、清 pending。Admin 強制更正需明確確認、清驗證標記與舊 token／Session、新舊信箱通知。未接受邀請改信箱可直接修正，但清標記與舊邀請並重寄；舊地址不再具安全憑證效力。驗證狀態及 pending 只提供本人與可管理帳號者，不擴張專案名冊欄位。 | 必須 | KD-79；AUT-R60～R61；#1210 | DOM-AC110 |
| DOM-R97 | 一般 local 帳號以 account_activation=pending_invitation／ready 區分待接受與可登入，與 is_active 分開；既有帳號預設 ready。待接受者不能密碼登入，但可以被先加入專案，ProjectMember 與指定角色依 KD-78 加入即生效；接受邀請、可登入後即能看到這些既有專案，不再要求接受專案加入，不因邀請接受額外授權。新任務指派及唯一可履責的啟用經理候選仍須 ready，避免尚不能登入者成為唯一負責人；此限制不阻擋一般成員的預先加入。本人接受邀請或切臨時密碼後備才轉 ready，is_active=false／deleted_at 非空仍不可登入或接受。token／邀請明細由 authentication 定義，不存明文連結於 User。 | 必須 | KD-78、KD-79；#1212；帳號狀態、預先加入及候選細節為規格設計，非負責人裁定；除明列負責人要求外，本條細節為規格設計，非負責人裁定 | DOM-AC111 |
| DOM-R98 | 本人維護個人 overdue_email_enabled（布林、預設 true），Admin 全站逾期開關由獨立單例 MailNotificationSettings 保存：overdue_email_enabled（不可空、預設 true）、updated_at／updated_by，部署初始化／升級建立唯一一列，僅 Admin 可改，不放公開 TOML／profile。這是系統設定資料，不是第四種管理權。個人與全站只管逾期信，不能關帳號安全信；PDP-R39 的 off／dry-run／on 始終優先，預設 off 保證不外寄，不靠全站關閉保護演練。寄送紀錄／每日冪等資料依 PDP-R40／ADM-R86，不存密碼、token 或全文。 | 必須；應（資料名稱及偏好預設） | KD-80、KD-81；#1213；設定實體、初始化與預設為規格設計，非負責人裁定；除明列負責人要求外，本條細節為規格設計，非負責人裁定 | DOM-AC112 |

### 外部身分帳號資料（#1244）

依 [KD-83](../../intents/03-decisions-and-stack.md#kd-83) 與 [`external-identity-sync`](../external-identity-sync/spec.md)；欄位與約束為協調者設計，除標明者外非負責人裁定。暫存表 `CompanyLoginState` 的欄位在 `external-identity-sync` 的資料表。

| 編號 | 需求 | 強度 | 依據 | 驗收 |
| --- | --- | --- | --- | --- |
| DOM-R105 | `User` 新增三個欄位：`external_provided_fields`（JSON 字串陣列，預設空；列出目前由公司帳號提供的欄位名稱，只限 `name_zh`、`email`、`department`、`employee_no`、`location`、`mobile`、`extension_1`）、`company_login_allowed_until`（UTC，可空；Admin 允許改用公司帳號登入的到期時間，EIS-R12）與 `external_unbound_at`（UTC，可空；Admin 把外部帳號改回一般帳號的時間，有值表示重新綁定須先有 Admin 的允許，EIS-R24）。只有 `auth_source=external` 的帳號會有非空的 `external_provided_fields`；清單中的欄位在 Service 層拒絕人工修改（DOM-R04）。審查前的設計是獨立的 `UserFieldSource` 資料表，審查認為只為記錄「哪些欄位來自公司帳號」多一張表過重，簡化為 `User` 上的一個欄位（協調者判斷，可推翻；若日後需要逐欄時間戳再拆表）。 | 必須 | KD-83；負責人 2026-12-24 指示（AD 有的以 AD 為準）；協調者判斷 | DOM-AC119、AC120 |
| DOM-R106 | 逐欄合併優先順序（只適用已通過公司帳號登入的本人）：**公司帳號有值 → 用公司帳號；沒值 → 本人這次填的值（申請或登入意圖）；仍沒值 → 保留系統既有的舊值；都沒有 → 空**。公司帳號之後補上值，下次登入覆蓋並寫稽核（ALG-R44）；公司帳號之後變空，**不清除**系統內現有值，該欄位自 `external_provided_fields` 移除而改為本機可編輯。本人填的值**不得覆蓋**公司帳號有值的欄位；所屬公司、角色、管理權與專案**不得**由公司帳號屬性或申請填寫值決定（公司由部署設定決定，DOM-R112）。順序與 `external-identity-sync` 的 EIS-R10 一致（協調者對負責人「額外填寫的欄位當更新資料，AD 有的仍以 AD 為準」的解讀，可推翻）。 | 必須 | 負責人 2026-12-24 指示；KD-83；EIS-R10 | DOM-AC121 |
| DOM-R107 | 公司帳號首次登入建立的 `User`：`auth_source=external`、`external_source=entra`、`external_id` 為不可變使用者編號、`external_synced_at` 為當下；`username` 由系統產生並符合 DOM-R45（取 UPN 前段轉小寫、非法字元換 `.`、不合格時以 `u` 加序號補足、重複與保留字加數字尾碼，DOM-R54 的做法），不使用工號；`name_zh`、`email` 必有值（姓名可由本人這次填的值補位，信箱只取公司帳號，缺任一拒絕建立）；`email_verified_at` 為建立當下；不建立 `UserPassword`；`is_admin=false`、無任何管理權、無任何 `ProjectMember`；`created_by`、`updated_by` 見 DOM-R14。 | 必須 | KD-83；DOM-R45、R46、R54；EIS-R08、R09 | DOM-AC122、AC123 |
| DOM-R108 | 既有本機帳號綁定公司帳號（EIS-R12）同一交易內：原地更新（UUID 不變）、`auth_source=external`、設定 `external_source`／`external_id`／`external_synced_at`、刪除 `UserPassword`、**`account_activation` 設為 `ready`**（待接受邀請的帳號邀請已作廢，不設則不能被指派任務，DOM-R97）、**`email_verified_at` 設為綁定當下**（採用公司帳號的信箱，且該信箱已與本機信箱相同）、刪除該帳號全部 `AuthSession`、作廢未用的郵件 token、待確認信箱與邀請、清除 `company_login_allowed_until` 與 `external_unbound_at`、依 DOM-R106 合併並寫入 `external_provided_fields`、依 DOM-R112 校正公司、寫稽核。任一步失敗全部回滾，帳號維持原狀。**反向**：Admin「改回一般帳號」（EIS-R24）同交易內清除 `external_source`、`external_id`、`external_synced_at`、`external_provided_fields`、`company_login_allowed_until`，**清除 `email_verified_at`**，設定 `external_unbound_at`，`auth_source=local`，依 AUT-R36 建立一次性臨時密碼，刪除全部 `AuthSession`，寫稽核；欄位值保留、改為本機可編輯。 | 必須 | KD-20；EIS-R12、R24；資安專家審查（併入前證明擁有兩個帳號、併入後登出全部裝置；還原後信箱不得仍是已驗證） | DOM-AC124、AC131 |
| DOM-R111 | 外部帳號已有的帳號名稱、公司不可人工修改；公司帳號有值的欄位（`external_provided_fields`）唯讀並在介面標示「由公司帳號提供」，其餘欄位仍可編輯：**外部帳號本人可補公司帳號沒有值的部門、工號、地點**（工號須有公司且同公司內唯一，DOM-R47），手機與分機若由公司帳號提供則唯讀；換公司清空工號、部門、地點的規則（KD-46）不適用於 external 帳號，因其公司不可人工修改。 | 必須 | KD-45、KD-46、DOM-Q8；KD-83；EIS-R10 | DOM-AC120、AUT-AC135 |
| DOM-R112 | 外部帳號的 `company_id` 取部署設定 `INSPECTFLOW_COMPANY_LOGIN_HOME_COMPANY` 對應的既有 `Company.name`（完全相同），**每次公司登入與綁定都校正**（新帳號、公司設定晚一步才改對、綁定的既有帳號原本沒公司或選錯公司都涵蓋）；公司因此改變時，原有的部門、工號、地點先清空（DOM-R47）再依 DOM-R106 補入。找不到對應公司時 `company_id` 保持原狀（新帳號為空），`department`、`employee_no`、`location` 依 DOM-R47 不保存。`employee_no` 與同公司內既有人員衝突（DOM-R47 唯一約束）時，該欄位留空並寫應用程式日誌，不使整個登入失敗。 | 必須 | DOM-R47、DOM-Q8；EIS-R11；協調者判斷 | DOM-AC128 |

## 資料

本規格定義下列實體的完整欄位；共通結構（UUID 主鍵、業務編號、建立與修改紀錄）由 `database-foundation` 定義，這裡只引用。以下逐一比對 KD-75、G-07 及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-56、KD-61、KD-62）的理由和選項；各表列一個實體，避免以門檻總表取代實體相關性判讀。

| 實體 | 共通結構（`database-foundation`） | 本規格定義 | 狀態 |
|---|---|---|---|
| `User` | UUID 主鍵、`employee_no`（同一家公司內唯一，DBF-R13）、`created_at`、`updated_at`、`created_by`、`updated_by`（DBF-R11～DBF-R14） | deleted_at、has_ever_been_referenced（唯讀／單向，DOM-R93）；帳號名稱、基本欄位、聯絡與補充欄位、`is_admin`、`is_system`、外觀偏好 `appearance`（DOM-R78）、身分同步來源預留欄位（供既有外部認證整合及歷史／遷移相容，不代表本系統內外部人員分類或現行授權旗標）（DOM-R02～DOM-R10、DOM-R45～DOM-R47、DOM-R50、DOM-R51；DOM-R01 已被取代）；字串欄位的長度與格式，含 `employee_no` 的長度（DOM-R28）；認證欄位歸 `authentication` | 凍結 |
| `Company` | 沿用同一套共通結構（DOM-R15） | `name`、`is_active`（DOM-R48、DOM-R49）；deleted_at、has_ever_been_referenced（DOM-R75）；選填報告資料與 Logo（DOM-R80～R82）；選填廠商代碼 `vendor_code`、ERP 廠商代號 `erp_vendor_code`、備註 `remarks`（DOM-R48、DOM-R80）；公司連結的規則（DOM-R18）；DOM-R16、DOM-R17、DOM-R29 已被取代 | 凍結 |
| `CompanyContact` | 沿用同一套共通結構（DOM-R15） | `company_id`、`name`、`title`、`phone`、`email`、`is_primary`、`position`；每家公司至多一位主要窗口（DOM-R85） | 凍結（依 #1023 第一階段，#1034） |
| `Company.work_scope` | 沿用 `Company` 共通結構；可空值 SQL `Text`，沒有字數上限 | 單一承接工項純文字欄位（DOM-R91） | 凍結（#1088）；承接工項選填（[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/1088#issuecomment-7702731583)） |
| 固定專案角色 | 程式定義，不設資料表 | 四個固定角色的識別、階層及授權矩陣；不設使用者可編輯的 Role、權限組合或委派實體（DOM-R19、DOM-R20、DOM-R35、DOM-R68） | 凍結 |
| `ProjectMember` | 沿用同一套共通結構（DOM-R15） | `project_id`、`user_id` 非空外鍵及組合唯一；恰有一個固定角色；移出時角色關聯隨成員刪除（DOM-R25、DOM-R36） | 凍結 |
| 全域管理權 | 具體儲存表示由技術設計決定 | 人員管理、跨專案管理、範本管理三項獨立管理權的授予狀態（DOM-R92） | 凍結業務語意；表示待設計 |
| 專案經理設定 | 不另設資料表，技術表示待設計 | 每專案需有一位專案經理成員；最後一位經理保護（DOM-R65、DOM-R67） | 凍結業務契約 |
| `Project` | UUID 主鍵、`project_code`（得重複，DBF-R13）、建立與修改紀錄（DBF-R11～DBF-R14） | 必填業務欄位（含 `company_role`）、選填業務欄位、重複查詢介面、字串長度（`project_code` 暫定 32、待確認）（DOM-R40～DOM-R44、DOM-R76） | 凍結 |
| `ProjectCompanySet`／`ProjectCompany` | `ProjectCompanySet.project_id` 同時為 PK/FK、保存 revision（初值 0）；`ProjectCompany` UUID、`project_id`、`role_key`、`company_id` 與建立／修改紀錄 | 每專案關係集合版本及公司角色關係；`UNIQUE(project_id, role_key)`；Company 永久退場保留引用、不 cascade；整案刪除沿專案既定策略；僅集合真正變更交易遞增 revision（DOM-R84） | 定稿（#917；隨本 PR 合併凍結） |
| `Inspection Plan` | UUID 主鍵與建立／修改紀錄（database-foundation） | 與 Project 的關聯（DOM-R56） | 凍結 |
| `Inspection Task` | UUID 主鍵與建立／修改紀錄（database-foundation） | 與 Plan 的關聯及選填地點（DOM-R56、DOM-R58） | 凍結 |
| `ProjectZone` | UUID 主鍵與建立／修改紀錄（database-foundation） | 所屬 Project、專案內名稱唯一性（DOM-R58） | 凍結 |
| Task 項目關聯 | — | Task 與 `ProjectInspectionItem` 多項目關聯（DOM-R57） | 凍結 |
| Task 地點 | — | 選用分區及補充文字（DOM-R58） | 凍結 |
| `Task Requirement Snapshot` | — | 每項 Task 項目的建立時需求及歷史責任（DOM-R57） | 凍結 |
| Report 及交付實體 | — | 欄位與關聯由 [`report-delivery`](../report-delivery/spec.md) RPT-R20 定義；本規格不重複定義 | 草稿（G-07 部分裁定） |
| 其他實體 | — | 見[其他實體](#draft-others) | 草稿 |

關聯：`Company` 1—多 `User`（每位 `User` 至多連結一家，得沒有）；公司之間沒有階層；`User` 1—多 `ProjectMember`；`Project` 1—多 `ProjectMember`；`ProjectMember` 一對一固定角色（DOM-R25）；使用者的三管理權與 ProjectMember 固定角色分離（DOM-R60、DOM-R92）（見 [01-overview 實體關係](../../intents/01-overview.md#人員公司與成員的關係)）。內建 `admin` 不屬於任何公司（DOM-R50），`Company.created_by` 指向 `admin`，所以原本「`User.company_id` 與 `Company.created_by` 互相引用、必須在同一個交易建立」的限制不再成立（原 DOM-R11 已被取代）。

**門檻比對**（依[部分凍結](../README.md#partial-freeze)規則 1，含其中的「例外：只用 ID 引用」）：逐條比對[開工門檻](../../intents/05-open-questions.md#gate)的 KD-75、G-07 及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-61、KD-62）的「為什麼要先決定」、選項原文與門檻摘要，搜尋人員、使用者、管理者、核可者、角色、權限、公司、成員、客戶、帳號、專案等字面。

| 實體 | 比對過的議題 | 字面命中 | 結論 | 理由 |
|---|---|---|---|---|
| `User` | KD-75、G-07 及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-61、KD-62） | interval 歸屬（KD-36）提到輸入 `Inspection Plan` 參數的**管理者**；報告選圖與核可（KD-34）涉及是否需要**核可者**（KD-34 已定不設獨立核可） | 無關，凍結 | KD-36 的「管理者」指輸入 `Inspection Plan` 參數的人，議題只在問 interval 放在哪一張表，不涉及 `User` 欄位。KD-61 的照片流程由負責人裁定（#542，2026-10-13 確認），見 KD-61，未改變 `User` 欄位、狀態或規則。KD-34 由負責人依 #92 裁定不設獨立核可，該決定未改變 `User` 欄位、狀態或規則。 |
| `Company` | KD-75、G-07 及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-61、KD-62） | 無 | 無關，凍結 | 門檻內沒有任何議題提到公司、客戶或組織 |
| `ProjectCompany`／`ProjectCompanySet` | G-07；並核對 OQ-07、OQ-19、G-10 與 KD-36 的未定餘項 | G-07 僅點名 Report／ReportSnapshot；OQ-07 為樣板／缺圖，OQ-19 為照片標示，G-10 為備份整合，KD-36 為未來 interval 歸屬 | 無關，依 #917 定稿，隨本 PR 合併凍結 | 各選項均不改專案公司關係、角色唯一性或集合 revision；Report 只引用公司 ID、欄值與來源 revision，其草稿更新實體邊界仍留在 report-delivery，本次不凍結 Report。 |
| 固定專案角色 | KD-75、G-07 及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-61、KD-62） | 無直接命中；報告選圖與核可（KD-34）涉及的核可者與核可流程可能延伸到「誰有權核可」 | 無關，凍結 | KD-34 已由負責人依 #92 裁定不設獨立核可，故固定角色不需新增核可權限；四個角色的識別、階層與授權矩陣由程式定義（KD-78） |
| `ProjectMember` | KD-75、G-07 及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-61、KD-62） | 架構基準 §13.1 的儲存鍵範例路徑（KD-32、PR-02）以 `Project` UUID 組成 | 無關，凍結 | 路徑裡的是 `Project` 的 UUID，不是 `ProjectMember`，本身就不算命中 `ProjectMember`；`ProjectMember` 只以 UUID 外鍵引用 `Project`、`User`，不依賴 `Project` 的業務欄位 |
| `Project`（業務欄位） | KD-75、G-07 及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-61、KD-62） | 架構基準 §13.1 的儲存鍵範例路徑（KD-32、PR-02；同 `database-foundation` 的比對） | 無關，凍結 | 路徑只以 UUID 引用 `Project`，適用規則 1 的「只用 ID 引用」例外，結論同 `database-foundation`；門檻外的 [KD-39](../../intents/03-decisions-and-stack.md#kd-39) 已裁定（負責人，#71，2026-09-28），因此擴大凍結範圍，不再維持草稿 |

`User` 的命中屬於規則 1 的「只用 ID 引用」例外（不影響 `User` 本身），或只是泛稱。KD-34 已由負責人依 #92 裁定不設獨立核可，因此不要求新增 `User` 核可者欄位或 `Role` 核可權限；此決定不改變兩者的欄位、狀態或規則。

上述 #538 的模組權限、委派、權限組合及僅屬歷史模型，不屬本規格現行實體或 P3 授權契約；本次依 #1071 固定角色與三管理權重建，不以這些歷史資料新增現行資料表。

<a id="projectzone-plan-task-門檻比對"></a>
### ProjectZone、Plan／Task 開工門檻比對

| 實體 | 門檻與原文理由／選項比對 | 結論與理由 |
|---|---|---|
| `Inspection Plan` | interval 歸屬（KD-36）涉及 Plan：A 將未來 interval 放 Template，B 放 Plan 輸入；KD-36 已裁定 MVP 無 interval，故不納入 Plan 欄位。架構基準 §13.1 的儲存鍵範例路徑（KD-32、PR-02）含 `project_id` UUID，僅引用 Project，不改 Plan 欄位或規則；Task 儲存鍵路徑中的 `task_id` UUID 僅引用 Task，也不改 Plan。KD-61 的照片流程由負責人裁定（#542，2026-10-13 確認），見 KD-61；KD-34 由負責人依 #92 裁定不設獨立核可且報表一律使用內業版（KD-34、KD-35），當時比對：缺圖時能否出報表及圖片選用細節仍未定；現況：圖片選用依 [KD-72](../../intents/03-decisions-and-stack.md#kd-72)，缺圖時能否出報表仍未定；KD-62 的刪除與保留政策另依負責人裁定（#542，2026-10-13 確認），見 KD-62；KD-75 是 Report 狀態；G-07 是 Report Snapshot 時點及版次；KD-54 是 Result 欄位，均未要求改 Plan 本身。KD-56 明列 Plan 狀態；已裁定規則依 KD-42／KD-56，剩餘狀態表示依 state-machines 規格設計明示。 | KD-36 的 MVP interval 欄位被明確排除；KD-32 的 `project_id`／`task_id` 只作 ID 引用，其餘門檻沒有改 Plan 欄位的選項。KD-56 有關，業務裁定與技術設計分開列明，不宣稱未裁定為負責人裁定。 |
| `ProjectZone` | KD-75、G-07 及已裁定或已定方向的原門檻項目（KD-32、KD-34、KD-36、KD-54、KD-56、KD-61、KD-62）都未涉及分區欄位；KD-58 已裁定專案可選分區及名稱唯一規則。 | 凍結 `ProjectZone` 的 Project 關聯、專案內名稱唯一性及 Task 引用限制；名稱長度與 trim/casefold 算法為規格設計（非負責人裁定）。 |
| `Inspection Task` | interval 歸屬議題（KD-36）原文點名 Task，討論未來 interval 的歸屬／快照，但 KD-36 排除 MVP interval。架構基準 §13.1 的儲存鍵範例路徑（KD-32、PR-02）含 `<task_id>`；此 UUID 外鍵只引用 Task，依 README 規則 1「只用 ID 引用」例外，不改 Task 本身欄位或約束。KD-61 照片流程由負責人裁定（#542，2026-10-13 確認），見 KD-61；KD-34 由負責人依 #92 裁定不設獨立核可、報表一律使用內業版（KD-34、KD-35），當時比對：缺圖與圖片選用細節仍未定；現況：圖片選用依 [KD-72](../../intents/03-decisions-and-stack.md#kd-72)，缺圖時能否出報表仍未定；KD-62 刪除／保留政策另依負責人裁定（#542，2026-10-13 確認），見 KD-62。以上均未要求 Task 欄位或狀態改動；KD-75／G-07 僅 Report 狀態與 Report Snapshot。任務完成判定依賴 Result 資料（KD-54）與伺服器端覆核（PR-01、PR-16）；Result 與完成所需資料已由 KD-54 裁定，狀態轉換及伺服器覆核由 state-machines 負責。KD-56 明列 Task 狀態與更正例外；KD-58 裁定 Task 地點由選用分區與補充文字組成，MVP 有分區時必選、無分區時只填補充文字。 | 凍結 Task 對 Plan 關聯、地點欄位及需求 IP-R02～R10；KD-58 對分區及地點已有依據，分區／Task 同專案約束及欄位表示由規格設計收斂。KD-32 的 `task_id` 僅為 UUID 引用；完成所需資料依 KD-54，Task 狀態行為另由 state-machines 定義。其他 Evidence／Report／Result 門檻不改 Task 定義。 |
| Task 項目關聯 | interval 歸屬議題（KD-36）：未來 interval 可能進 Snapshot，但不裁定關聯方式；MVP 不設 interval。KD-32 的照片版本模型由負責人依 #90 裁定（KD-32）；KD-61 的現場編輯與上傳流程、KD-62 的刪除與保留政策分別由負責人裁定（#542，2026-10-13 確認），見 KD-61、KD-62；KD-34 由負責人依 #92 裁定不設獨立核可、報表一律用內業版，當時比對：缺圖能否出報表與每項圖片選用細節仍未定；現況：圖片選用依 [KD-72](../../intents/03-decisions-and-stack.md#kd-72)，缺圖能否出報表仍未定。上述議題均未要求 Task 項目關聯。KD-75／G-07 與 KD-54 分別處理 Report 狀態／快照與 Result 欄位；沒有要求關聯表改動。KD-56／KD-55 明確要求標準變更影響特定項目，且負責人已裁定一個 Task 得含多項目。 | 凍結以明細關聯表達多項目與項目級變更的資料責任；表／子表表示法為規格設計。門檻其他選項不要求 Task 項目關聯變更。 |
| `Task Requirement Snapshot` | interval 歸屬議題（KD-36）原文直接問 interval 要不要快照、兩種歸屬立場尚有未來分歧；KD-36 排除 MVP interval。KD-32 的照片版本模型由負責人依 #90 裁定（KD-32）；KD-61 的上傳與編輯流程及 KD-62 的刪除與保留政策分別由負責人裁定（#542，2026-10-13 確認）（KD-61、KD-62），影響 Snapshot 所參照的 Evidence 歷史，不改 Snapshot 建立時需求。KD-34 由負責人依 #92 裁定不設獨立核可、報表一律使用內業版（KD-34、KD-35）；當時比對：缺圖能否出報表與每項圖片選用細節仍未定；現況：圖片選用依 [KD-72](../../intents/03-decisions-and-stack.md#kd-72)，缺圖能否出報表仍未定。KD-75／G-07 的「為什麼要先決定」與選項原文限於 Report 狀態及 Report 自己的快照時點／DRAFT 覆寫；KD-54 是 Result 欄位。KD-03、PR-04 規定建立 Task 時必須有需求快照，KD-55 的修改、更正及作廢歷史依其裁定；新舊標準資料表示列規格設計。 | 凍結建立 Task 時保存需求與不靜默改寫歷史；interval 不進 MVP Snapshot。KD-32、KD-61、KD-34、KD-62、KD-54 與 KD-75、G-07 不改 Snapshot 業務欄位；KD-56 沒有涵蓋的資料表示維持規格設計（非負責人裁定）。 |

### Plan／Task 開工門檻逐項比對

| 門檻項 | 狀態 | 依據 | 是否阻擋本凍結範圍 |
|---|---|---|---|
| KD-36：Interval 歸屬 | 方向已定；MVP 不需要 interval 欄位，歸屬另裁 | [KD-36](../../intents/03-decisions-and-stack.md#kd-36) | 否；未來選用功能另行裁定 |
| KD-32：Original Evidence | 負責人依 #90 裁定 | [KD-32](../../intents/03-decisions-and-stack.md#kd-32) | 否；不影響 Plan／Task 關聯 |
| KD-61：Evidence 編輯時序 | 已決定；負責人裁定（#542，2026-10-13 確認） | [KD-61](../../intents/03-decisions-and-stack.md#kd-61) | 否；不影響 Plan／Task，本單不判定 Evidence 凍結 |
| KD-34：Evidence 核可與報表選圖 | 負責人依 #92 部分裁定：不設獨立核可，報表一律使用內業版；當時比對：缺圖時能否出報表及每項圖片選用細節仍未定；現況：圖片選用依 [KD-72](../../intents/03-decisions-and-stack.md#kd-72)，缺圖時能否出報表仍未定 | [KD-34](../../intents/03-decisions-and-stack.md#kd-34)、[KD-35](../../intents/03-decisions-and-stack.md#kd-35) | 否；未定餘項屬 Evidence／Report，不凍結該等實體 |
| KD-62：Evidence 刪除與保留 | 已決定；負責人裁定（#542，2026-10-13 確認） | [KD-62](../../intents/03-decisions-and-stack.md#kd-62) | 否；不影響 Plan／Task，本單不判定 Evidence 凍結 |
| KD-75：Report 狀態 | 已由 report-delivery 定義 | [KD-75](../../intents/03-decisions-and-stack.md#kd-75) | 否；不凍結 Report 實體 |
| G-07：Report Snapshot 與版次 | 已部分裁定；RPT-R12 草稿更新方案待團隊審查採納，僅限制 report-delivery | [G-07](../../intents/05-open-questions.md#g-07) | 否；不凍結 Report 實體 |
| KD-54：Result 語意與任務完成判定 | 已裁定；KD-54 已解除 Result 必要資料門檻 | [KD-54](../../intents/03-decisions-and-stack.md#kd-54) | 否；不凍結 Result 實體，Task 狀態行為由 state-machines 定義 |
| KD-56：Plan／Task 狀態例外 | 已裁定行為依 KD-42、KD-55～KD-57；其餘表示細節在本規格明標為規格設計（非負責人裁定） | [KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-42](../../intents/03-decisions-and-stack.md#kd-42)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55) | 否；僅凍結本規格列出的資料關聯與歷史責任，不宣稱未裁定業務規則已裁定 |

## 介面

本規格定義固定角色與ProjectMember資料契約（DOM-R19～R27、DOM-R55）、專案管理 API（#275）、我的專案 API（#290），以及依 #917 定稿的 ProjectCompany GET／PUT（DOM-R84）。對開發者的程式介面如下；具體模組、函式與指令名稱由計畫決定。

| 介面 | 內容 | 對應需求 |
|---|---|---|
| 指令 | 初始化指令：不詢問任何資料，建立內建 `admin`，並交由 `authentication` 印出首次登入碼；已初始化時不重複建立 | DOM-R13、DOM-R53 |
| 程式介面 | 取得「目前操作者」的單一入口 | DOM-R14 |
| 程式介面 | `User` 修改入口（區分人工修改與同步；內建帳號與最後一個 Admin 的保護；帳號名稱修改；換公司或解除連結時清空欄位；Admin 專屬的 Admin／管理權授予與收回） | DOM-R04、DOM-R06、DOM-R07、DOM-R45、DOM-R47、DOM-R51 |
| 程式介面 | `User` 新增入口（拒絕停用中的公司；帳號名稱、公司連結的檢查） | DOM-R32、DOM-R45～DOM-R47 |
| 程式介面 | `Company` 新增與修改入口（填建立與修改紀錄；名稱去空白與不分大小寫唯一）；列出公司啟用中的人員與人數 | DOM-R14、DOM-R33、DOM-R49 |
| API | `GET /api/v1/projects/{project_id}/companies` 回 `{items: [{role_key, company_id, company_name, company_is_active}], revision, candidates}`；Admin 及具跨專案管理權者可讀；其他角色門檻待決（負責人），僅回專案既有關係及自身啟用公司，停用既有關係可檢視但不列候選。`PUT /api/v1/projects/{project_id}/companies` body `{expected_revision, items: [{role_key, company_id}]}` 完整替換，空 `items` 移除全部；revision 衝突 409；伺服器重驗 scope、候選與啟用狀態。契約依 DOM-R84 定稿，由 #922 實作 | DOM-R84 |
| 程式介面 | 唯讀固定角色定義；建立／修改 ProjectMember 唯一角色與移出成員；單一權限計算依 DOM-R26 | DOM-R19～DOM-R27、DOM-R36 |
| 程式碼 | 固定角色權限動作碼登記表；各功能模組只登記被固定角色矩陣使用的代碼 | DOM-R35 |
| 程式介面 | `Project` 新增、修改入口；依 `project_code` 查出既有 `Project` 的介面（供重複警告） | DOM-R40、DOM-R42 |

### 公司與人員生命週期 API（#1077）

沿用人員管理權／Admin 的目標範圍，P2 API 對照與三管理權欄位見 `admin-dashboard` 介面表。人員清單的 `counts` 為完整篩選範圍總數，保留 `q`、`company_id`、`without_projects`，不套 `is_active`、`cursor` 或 `limit`；刪除影響只回目前可盤點的引用數量與唯一 PM 布林值。零個目前引用不等於已證明從未引用：生命週期欄位導入前的既存 User／Company 來源無法完整證明，migration 保守標為曾引用，需永久退場；UI 以 DELETE 回應的實際分支呈現，不得只憑計數承諾實體刪除。`DELETE /users/{id}` 本體 `{confirmation_name}` 必須等於目標 `username`；公司刪除仍確認完整公司名稱。確認值錯誤及可修正狀態條件用 422 欄位錯誤；唯一 PM 與並行狀態衝突用 409。人員刪除拒絕以 `user.delete_blocked` 的 `details.reason` 回傳穩定原因碼，不得回傳私有專案名稱。人員／公司刪除和成功事件同一交易。ProjectCompany 尚由 #922 負責；本次 `report_project_count` 只描述已存在且可實際查詢的 ReportCompanyRoleMapping 專案引用，不代表 ProjectCompany 整合。

| 方法與路徑 | 回應及邊界 | 權限 |
|---|---|---|
| `GET /api/v1/users?q=&company_id=&is_active=&without_projects=&cursor=&limit=` | `{items:[UserListItemResponse],next_cursor,counts:{all,active,inactive,deleted}}`；UserListItemResponse 沿用 UserResponse 並含 `company_name`；未刪除人員保留原狀態，刪除識別不回個資 | Admin 或人員管理權；非 Admin 不得查 Admin／system 帳號 |
| `GET /api/v1/users/{id}/delete-impact` | `{referenced_project_count,incomplete_assignment_count,sole_project_manager}`；不洩漏專案名稱或工作內容 | Admin 或人員管理權 |
| `DELETE /api/v1/users/{id}` | `{confirmation_name}`（必須等於 `username`）→ `{id,deleted,permanently_disabled,display_name,physically_deleted}`；按已驗證歷史引用選實體刪除或保留原 UUID 永久退場；可修正條件錯誤 422，刪除拒絕 409 `user.delete_blocked` 並帶安全 `details.reason` | Admin 或人員管理權 |
| `GET /api/v1/companies/{id}/delete-impact` | `{employee_count,report_project_count,unfinished_assignments,sole_project_manager,reference_count}`；只包含真實存在且掃描到的關聯 | Admin 或人員管理權 |
| `DELETE /api/v1/companies/{id}` | `{confirmation_name}` → `{id,deleted,permanently_retired,physically_deleted}`；被引用公司保留必要報告資料，清除 CompanyContact；零引用公司以識別保留簿防止重用原名稱／廠商代碼 | Admin 或人員管理權 |
| `GET /api/v1/users/{id}/management-rights`、`PUT /api/v1/users/{id}/management-rights` | `management_rights:{people,all_projects,templates}`；三項獨立授權，目標已刪除時不可讀寫 | 僅 Admin |

錯誤使用 API-R05 envelope；欄位錯誤必須附 JSON Pointer。`/api/v1/auth/me` 本人管理權摘要與 `/auth/me/contact` 本人欄位另見 authentication AUT-R08、介面表。

### 公司報告資料與 Logo API（#873）

以下端點均在 `/api/v1` 下，沿用人員／公司管理權（Admin 或人員管理權）與登入限制。JSON 回應包含 DOM-R80 八個選填文字欄位（未填為 `null`）及 `has_logo: boolean`，不含儲存鍵；既有公司清單／改名回應不變。此介面為規格設計，依上述 #873 指示在同一 PR 落地。

| 方法與路徑 | 本文 | 成功／錯誤 |
|---|---|---|
| `GET /companies/{id}/report-profile` | 無 | 200 報告資料與 `has_logo` |
| `PATCH /companies/{id}/report-profile` | DOM-R80 欄位的 JSON 物件；省略保留、`null`／空白清空，未知欄位拒絕 | 200 更新後資料；422 `request.validation_failed`，`error.fields` 指到 `/欄位名` |
| `PUT /companies/{id}/logo` | `multipart/form-data`，檔案欄位名稱為 `file`；不以宣稱的 Content-Type 判定格式 | 200 更新後資料；格式／大小／像素／動畫錯誤 422，位置 `/logo`；相同正規化內容不重複寫稽核 |
| `DELETE /companies/{id}/logo` | 無 | 200 更新後資料；原本未設定時同樣成功 |
| `GET /companies/{id}/logo` | 無 | 200 `image/png`、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`；公司或 Logo 不存在回 404 |

未登入沿用 401，無人員管理權或 Admin 權限回 403；上傳等待本文後重新檢查帳號啟用與有效人員管理權／Admin 權限，提交資料前權限已撤銷時拒絕。Logo 更新的交易／檔案順序依 DOM-R81。

<a id="company-vendor-api"></a>
### 公司廠商資料、聯絡窗口與承接工項 API（#1034、#1088）

端點均在 `/api/v1` 下，沿用公司管理的 Admin 或人員管理權與登入限制；永久退場公司只讀，不提供重填個資／聯絡窗口或改寫公司報告資料／Logo 的入口；廠商資料沿用 `vendor-profile` 子資源，聯絡窗口以 `PUT` 整批取代，讓「恰好一位主要窗口」與稽核前後值在同一交易完成。欄位錯誤回 422 `request.validation_failed`，`error.fields` 的 `path` 指到出錯欄位（聯絡窗口為 `/contacts/<列索引>/<欄位>`）。範圍依 #1088 負責人指示於同一 PR 更新規格與實作。

| 方法與路徑 | 本文 | 成功／錯誤 |
|---|---|---|
| `GET`、`PATCH /companies/{id}/vendor-profile` | `vendor_code`、`erp_vendor_code`、`remarks`、`work_scope`；省略保留，選填欄位 `null`／空白清空，未知欄位拒絕 | 200 四欄；其他欄位超長 422；廠商代碼重複 409 `company.vendor_code_conflict`；承接工項不設字數上限 |
| `GET`、`PUT /companies/{id}/contacts` | `{items: [{id?, name, title?, phone, email?, is_primary}]}` 完整取代，沒有 `id` 為新增、未列出者刪除，空陣列清空 | 200 `{items: [{id, name, title, phone, email, is_primary}]}`；缺姓名或手機、超長、主要窗口不是恰好一位（`/contacts`）、`id` 不屬於該公司 422 |
| `GET /companies/{id}/checks` | 無 | 200 `{missing_for_vendor: [路徑], tax_id_duplicates: [{id, name}]}`，只供提醒（DOM-R88、DOM-R80）；承接工項選填，不含 `/work_scope`（[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/1088#issuecomment-7702731583)，見 DOM-R88） |


### 專案管理 API（#275）

以下端點是 0.2.x 的簡便版管理 API，不包含搜尋、分頁或批次操作。
專案欄位與行為仍以 DOM-R40～DOM-R44 為準。

| 方法與路徑 | 行為 | 存取層級 |
|---|---|---|
| `GET /api/v1/projects/{project_id}` | 專案成員依既有回應格式讀取專案基本欄位（含 `company_role` 與生命週期狀態）；專案工程師、專案經理與 Admin 可取得可修改欄位；狀態與操作依 DOM-R43、DOM-R94 | 專案成員；Admin 僅依固定系統管理例外，管理權不授予專案內容讀取 |
| `GET /api/v1/projects/{project_id}/companies`、`PUT /api/v1/projects/{project_id}/companies` | GET 回關係、Company 啟用狀態與 revision；PUT 以 `expected_revision` 完整替換，伺服器重驗候選及授權，成功與稽核同交易 | GET／PUT／候選 API 精確角色門檻待決（負責人）；保留 `expected_revision`、完整替換與候選／scope 驗證契約。其他 scope 403、停用／不合資格 Company 422、revision 衝突 409；依 DOM-R84 |
| `GET /api/v1/projects?q=&cursor=&limit=` | `{items: [{id, project_code, name, client_name, site_location, company_role, planned_start_date, planned_completion_date, warnings, member_count}], next_cursor}`；`client_name`（客戶名稱）與 `site_location`（地點）屬專案基本資料，依跨專案摘要白名單提供；`warnings` 為 `[{code: "project_code.duplicate"}]` 或空陣列；`member_count` 依 DOM-R77 計算有效啟用成員；依 `(name,id)` 升冪 cursor 分頁，預設 `limit=50`、範圍 1–100；`q` 省略或空白時不篩選，否則以不分大小寫子字串搜尋 `name`、`project_code`；無效 cursor、超長 `q` 或超出範圍的 `limit` 回 422 | Admin 或跨專案管理權可進入跨專案摘要；僅提供核准的進度數字、異常與任務清單，不含照片或查核結果；`GET /me/projects` 僅本人 ProjectMember 範圍（DOM-R69） |
| `POST /api/v1/projects` | 新增專案；本文必填 `manager_user_id`，同一交易必須指定一位啟用、非系統帳號的專案經理並建立其 ProjectMember（DOM-R65）；建立者可指定自己；缺少或不合格的人選回 422（`/manager_user_id`），專案與成員不得部分提交；不得使用獨立建立者角色或自動套用建立者角色。可帶 `company_role`，省略為 `contractor`（DOM-R76）；寫 `project.created`（含 `manager_user_id`）與經理加入事件 | Admin 或跨專案管理權 |
| `PATCH /api/v1/projects/{project_id}` | 修改專案；可帶 `company_role` 與 `company_role_change_reason`，改角色時缺原因或原因為空白回 422 專用錯誤碼 `project.company_role_reason_required`，原因超過上限回共用驗證錯誤（DOM-R76） | 專案工程師、專案經理或 Admin；成功寫 `project.updated` |
| `GET /api/v1/project-company-roles` | 回 `{items: [{value, label, inspection_level}]}`：登記表中的本公司角色，依登記順序（`contractor` 承攬施工方、`supervisor` 監造方），`label` 為中文標籤、`inspection_level` 為 `self_inspection` 或 `spot_check`；唯讀、不分頁，供開案與設定畫面取得選項（DOM-R76、`admin-dashboard` ADM-R40）。端點路徑與回應形狀為規格設計（非負責人裁定） | 需登入（AUT-R18）；未登入回 401 |
| `GET /api/v1/projects/{project_id}/members` | 列出全體專案成員，依加入時間排序，不分頁；回傳原始 `is_active` 與依 DOM-R77 計算的唯讀 `is_effectively_active`；專案不存在回 404 | 專案成員；Admin 依系統管理例外 |
| `GET /api/v1/projects/{project_id}/member-candidates?cursor=&limit=&q=` | `{items: [{id, username, name_zh, company_name}], next_cursor}`；`company_name` 無公司時為空值；`q` 必填，依帳號名稱或姓名篩選，去頭尾空白後至少 2 字、最多 128 字，沒給、不足或過長回 422 指到 `/q`（不提供列出全部人員）；依 `(username,id)` 升冪 cursor 分頁，`limit` 預設與上限 20；無效 cursor 或超出範圍 `limit` 回 422；專案不存在回 404 | 專案經理或 Admin；不放寬全域 `GET /api/v1/users` |
| `GET /api/v1/projects/{project_id}/roles` | `{items: [{id, name, role_key, description}], next_cursor}`；回傳四個固定角色（`id` 即角色鍵 `viewer`／`inspector`／`engineer`／`manager`），依固定層級由低到高排序，白話 `description` 不含權限碼；固定四筆、`next_cursor` 恆為 `null`；專案不存在回 404 | 專案成員或 Admin；僅唯讀四固定角色，不提供全域或專案 Role CRUD |
| `POST /api/v1/projects/{project_id}/members` | 本文 `{user_id, role_id}`，加入一位人員並指定恰一個固定角色（`role_id` 為角色鍵；舊的 `role_ids` 陣列不再接受）；候選資格依 DOM-R21；資源不存在回 404、未授權回 403、角色不合法回 422（`/role_id`）；成功回 HTTP 201 與 `{id, user_id, username, role_id, role_name}`，並依 DOM-R22 寫稽核 | 專案經理或 Admin |
| `PUT /api/v1/projects/{project_id}/members/{user_id}/roles` | 本文 `{role_id, reason?}`，以一個固定角色更新成員角色；拒絕空值或多角色集合；不能改自己的角色（422 `project.member_self_role_change`）；降級經理只有 Admin 可以：須帶 `reason`（缺少回 422 指到 `/reason`）、專案須仍有另一位啟用中經理（否則 422 `project.last_manager`），經理間互相降級回 422 `project.manager_protected`，經理責任換人使用轉移操作；成功回 HTTP 200 並依 DOM-R22 寫稽核 | 專案經理或 Admin |
| `DELETE /api/v1/projects/{project_id}/members/{user_id}?reason=` | 移出成員；經理之間不得互相移出，只有 Admin 可移出經理（`reason` 必填，缺少回 422 指到 `/reason`），且專案須仍有另一位啟用中經理（否則 422 `project.last_manager`）；成功回 HTTP 204 並依 DOM-R22 寫稽核（Admin 移出經理時 `before.reason` 記原因）[負責人 2026-12-19 裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7859733886) | 專案經理或 Admin |
| `POST /api/v1/projects/{project_id}/manager-transfer` | 本文 `{to_user_id, from_user_id?, previous_manager_role?, leave_project?, reason?}`：同一交易把專案經理責任由現任經理轉給一位啟用中、目前不是經理的現有成員；現任經理操作時交棒者是本人（帶別人的 `from_user_id` 回 403），Admin 必須帶 `from_user_id`，且代別人轉移時 `reason` 必填（缺少回 422 指到 `/reason`，過長回 `field.too_long`，寫入 `after.reason`）；交棒者之後的角色預設專案工程師（`previous_manager_role`，不得為經理），`leave_project=true` 時原經理退出專案。回 `{items: [仍在專案內的成員]}`；來源不是經理或對象不合格回 422 `project.manager_transfer_invalid`，皆不改資料；成功只寫一筆 `project.manager_transferred`（退出時 `after.from_role` 為空值）（[負責人 2026-12-19 裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7859733886)） | 專案經理或 Admin |
| `POST /api/v1/projects/{project_id}/manager-assignment` | 本文 `{user_id}`：專案沒有啟用中的經理時，由 Admin 或跨專案管理者指定任何啟用中人員（現有成員升為經理，非成員自動加入）；不能指定操作者自己（403）；跨專案管理者不能指定自己建立的帳號（`users.created_by`，403 `project.manager_self_created_account`），Admin 不受此限；已有啟用中經理回 409 `project.manager_already_assigned`；成功只寫一筆含指定者的 `project.manager_assigned`；被拒絕的指定另寫獨立交易的 `project_member.assignment_denied`。此權限只放行這個動作，不使操作者成為成員（[負責人 2026-12-19 裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7859733886)） | Admin 或跨專案管理權 |
| `GET /api/v1/projects/manager-candidates?cursor=&limit=&q=` | 開專案與代為指定經理的候選人：`{items:[{id,username,name_zh,company_name}], next_cursor}`；限啟用、非系統、未刪除人員，只回名冊欄位；`q` 必填且至少 2 字（同上，422 指到 `/q`），`limit` 上限 20；讓沒有人員管理權的跨專案管理者也能挑經理 | Admin 或跨專案管理權（[負責人 2026-12-19 裁定 1](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7859733886)） |

新增與修改專案的回應**必須**在 `warnings` 陣列中指出重複的
`project_code`（警告代碼 `project_code.duplicate`），但仍成功儲存；此警告
不屬於錯誤碼。專案回應包含 UUID、業務欄位與選填日期。
ProjectMember 回應包含成員 UUID、`user_id`、`username` 與唯一固定角色欄位。成員列表的每一筆另含 `name_zh`、`company_id`、
`company_name`（沒有公司時為空值）、原始 `is_active`、唯讀 `is_effectively_active` ，供管理頁區分停用與停用帳號。有效狀態依 DOM-R77。加入成功回 HTTP 201，單一角色更新回 HTTP 200，移出成功
回 HTTP 204。重複加入同一人回 HTTP 409、`project.member_conflict`；缺少專案或人員回 HTTP 404、`resource.not_found`；不合法角色回 HTTP 422、`request.validation_failed`；其餘無效輸入回 HTTP
422、`request.validation_failed`。

HTTP 存取層級依上表及 DOM-R65～R70。未登入一律依 AUT-R18 回 HTTP 401、`auth.not_authenticated`；已登入但無該操作權限回 HTTP 403。ProjectCompany 的 GET／PUT／候選 API 精確角色門檻仍為待決（負責人）；其路徑、revision、成功回應、交易及錯誤格式照本節既有契約，待裁定前不將舊 `project.update` gate 宣稱為最終規則。

### 我的專案 API（#290）

供「我的工作台」顯示目前使用者參與的專案與自己的角色。

| 方法與路徑 | 行為 | 存取層級 |
|---|---|---|
| `GET /api/v1/me/projects` | 回傳屬於目前使用者的 ProjectMember 專案陣列，不分頁，依 `project_code`、`name`、`id` 排序。每筆含 `id`、`project_code`、`name`、`client_name`、`site_location`、選填 `planned_start_date`、`planned_completion_date`、本人唯一固定角色鍵 `role_id`（尚未轉換的舊資料為空值）與白話名稱 `role_name`，另有 `has_office_access`（工程師以上）與 `can_apply_templates`；專案封存功能上線時，每筆另帶足以區分使用中／已封存的生命週期狀態，具體欄位表示由該功能技術設計承接。完整本人會員集合保留封存專案的角色資訊供 ADM-R23 判斷角色，唯一使用中專案只在完整集合排除封存後計數，不以 PM 角色或管理權再過濾；不含他人專案或角色。Admin 也只看到自己參與的專案，未參與任何專案時回空陣列。 | 需登入；未登入 401（AUT-R18） |

固定角色讀取 API 不提供寫入操作；專案成員加入、角色更新、移出及經理轉移沿用共用錯誤 envelope，未登入 401、未授權 403、無效輸入 422。ProjectCompany API 的 GET／PUT／候選權限門檻仍待決（負責人），revision 衝突維持 409。

### 管理介面錯誤

管理 `User` 與 `Company` 的 API 使用共用錯誤 envelope。下列錯誤碼由 API 登記表提供；重複資料回 HTTP 409，其餘業務規則拒絕回 HTTP 422。

- `user.builtin_protected` — HTTP 422：嘗試透過一般管理操作修改內建 `admin` 的受保護欄位、公司連結或狀態。
- `user.last_admin` — HTTP 422：停用或移除最後一位啟用中的 Admin。
- `company.inactive` — HTTP 422：新增帳號或變更公司連結時指定已停用公司。
- `user.username_conflict` — HTTP 409：新增或修改帳號名稱時，名稱已被其他帳號使用（不分大小寫）。
- `user.email_conflict` — HTTP 409：新增或修改 email 時，email 已被其他帳號使用（不分大小寫）。
- `user.employee_no_conflict` — HTTP 409：指派或變更公司連結時，同一家公司已有相同工號。
- `company.name_conflict` — HTTP 409：新增或修改公司名稱時，名稱已被其他公司使用（不分大小寫）。
- `company.vendor_code_conflict` — HTTP 409：儲存廠商代碼時，代碼已被其他公司使用（不分大小寫，DOM-R48；#1034，規格設計）。
- `project.member_conflict` — HTTP 409：同一人已是該專案成員。

- `user.reactivation_requires_admin` — HTTP 403：要啟用的人是 Admin 或持有任一管理權，只有 Admin 能啟用（DOM-R33）。
- `user.reactivation_required` — HTTP 422：停用帳號不可略過預覽與恢復選項直接啟用（DOM-R67）。
- `user.restore_selection_invalid` — HTTP 422：恢復選項不屬預覽內容或預覽後條件已改變，或人員管理者對擔任經理的人選了全部不還原（只能全部還原，DOM-R33、DOM-R67）；`details` 帶白話原因。
- `project.manager_transfer_invalid` — HTTP 422：經理責任轉移目標不是本專案現有成員或不符合單一經理不變式。
- `project.company_role_reason_required` — HTTP 422：修改專案的 `company_role` 但沒有提供 `company_role_change_reason`，或原因去除前後空白後為空（DOM-R76；#559，規格設計）；原因超過 256 字元用共用驗證錯誤，不用此錯誤碼。

## 驗收條件

每條至少對應一個需求；皆以 `make check` 內的自動化測試驗證，資料庫由 `alembic upgrade head` 建立。已被取代的驗收條件保留編號並連到取代它的新條目；新條目從 DOM-AC33 接續。權限登記表由各功能規格新增正式代碼；測試另以暫時登記的代碼驗證通用規則（DOM-R35）。

### `User`

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| DOM-AC01 | **已被取代**（由 DOM-AC33 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗收：建立公司與作為操作者的 `User` 後，檢查 `User` 資料表；只提供必填基本欄位（含公司、部門、地點、工號、英文姓名）新增成功，缺任一必填欄位被拒絕。 | — | — | DOM-R01、DOM-R03、DOM-R05 |
| DOM-AC02 | 與 DOM-AC33 相同的前置資料（各筆 `User` 另給互不相同的帳號名稱、中文姓名），並已有一筆 `email = "a@example.com"` 的 `User`，並已停用 | 依序新增三筆 `User`：`email` 相同（`a@example.com`）；`email` 只差大小寫（`A@Example.COM`）；`email` 為 `Anna.Deng@Example.com`，新增後重新查詢讀回 | 前兩次都因唯一約束被資料庫拒絕，不分大小寫等於 `a@example.com` 的 `User` 仍只有一筆，`User` 總筆數與新增前相同；第三次成功，讀回的 `email` 逐字等於 `Anna.Deng@Example.com`（大小寫不變） | DOM-R02 |
| DOM-AC03 | 與 DOM-AC33 相同的前置資料，並已有一筆 `auth_source = local`、外部欄位皆為空值的 `User` | 另新增一筆同樣外部欄位皆為空值的 `local` 帳號；新增一筆 `auth_source = external` 且 `external_source`、`external_id` 有值的帳號；再分別嘗試：`auth_source` 為 `local`、`external` 以外的值；`external` 但 `external_id` 為空值；`external` 但 `external_source` 為空值；`external_source` 與 `external_id` 都和前一筆相同的帳號 | 前兩次新增成功；後四次都被資料庫拒絕，筆數不變 | DOM-R08 |
| DOM-AC04 | 各屬於一家公司的一筆 `external` 帳號、一筆 `local` 帳號 | 透過 Service 層的人工修改入口，分別修改兩者的 `department` 與 `mobile` | `external` 帳號的 `department` 修改被拒絕、值不變，`mobile` 修改成功；`local` 帳號兩者都修改成功 | DOM-R04 |
| DOM-AC05 | 初始化後的資料庫（內建 `admin`），另由測試新增一位 Admin | 以那位 Admin 為操作者，透過 Service 層嘗試把 `admin` 的 `is_active` 改為 `false`，以及把 `is_admin` 改為 `false`；再以 `admin` 本人為操作者各試一次 | 四次都被拒絕，`admin` 的資料不變 | DOM-R06、DOM-R50 |
| DOM-AC06 | 一個只有一位啟用中 Admin（`is_system = false`）的測試資料庫（不含內建帳號；正式資料庫有內建 `admin`，不會觸發本規則，見 DOM-R07） | 透過 Service 層取消他的 `is_admin`，以及停用他；再新增第二位啟用中的 Admin 後，重做一次取消 `is_admin` | 前兩次都被拒絕、資料不變；有第二位 Admin 時修改成功 | DOM-R07 |
| DOM-AC07 | 已停用的 User 被 created_by／updated_by、ProjectMember、查核／照片／稽核等紀錄引用；另有從未被引用者 | 經業務刪除入口刪除，另試圖對被引用者直接 SQL DELETE | 業務刪除保留被引用 UUID 與 FK，清主檔個資並永久停用，不因 FK 報刪除失敗；名冊為已刪除人員，歷史姓名及操作者不變；非法直接實體刪除仍受 FK 保護；未曾引用者走實體刪除，兩分支均須先停用及名稱確認 | DOM-R10、DOM-R93 |
| DOM-AC19 | 與 DOM-AC33 相同的前置資料，另有一家 `Company`（供 `department`、`location`、`employee_no` 有值） | 用 inspector 檢查 `User` 資料表的字串欄位；以 ORM 新增一筆 DOM-R28 列出的欄位都恰為上限字元數的 `User`（`name_zh` 用中文字，`email` 符合格式）；再逐欄各新增一筆只有該欄比上限多 1 個字元的 `User`；再分別新增 `email` 不含 `@`、`email` 含空格、`email` 含 Tab 的 `User`；最後以 ORM 把恰為上限的那筆的 `name_en` 改為 129 個字元、`email` 改為不含 `@` 的值（各一次） | inspector 顯示每個欄位的字串長度等於 DOM-R28 的上限；恰為上限的那筆成功；其餘每一次新增都被拒絕，`User` 筆數不變；兩次修改都被拒絕，該筆資料不變 | DOM-R28、DOM-R31 |
| DOM-AC21 | 空資料庫執行 migration 後，檢查固定 `Role` 定義 | 以 inspector 檢查 `Role.name` 長度；讀取四個固定角色；嘗試透過一般寫入建立或改名角色 | `Role.name` 欄位上限為 64 字元，四個固定角色名稱均可讀取且不超過上限；角色集合恰為四個固定角色，新增／改名操作不存在；不建立可編輯的權限代碼資料表，動作碼由 DOM-R35 程式登記表提供 | DOM-R30、DOM-R31、DOM-R35、DOM-R55 |
| DOM-AC33 | 對空資料庫執行 `alembic upgrade head` 之後，由測試在同一個交易裡建立一筆作為操作者的內建帳號（`is_system = true`、`username = admin`，`created_by`、`updated_by` 以預先產生的 UUID 指向自己，沒有公司、email 與姓名），以及一家 `Company` | 用 SQLAlchemy inspector 檢查 `User` 資料表；以該帳號為操作者，新增一筆只提供 `username`、`email`、`name_zh` 的 `User`；再分別嘗試新增缺少 `username`、缺少 `email`、缺少 `name_zh` 的 `is_system = false` 的 `User`；最後新增一筆提供 `name_en`、`company_id`（指向那家公司）、`department`、`location`、`employee_no` 的 `User` | DOM-R46 列出的欄位都存在；欄位可空性：`username`、`is_active`、`is_admin`、`is_system`、`auth_source` 不可空值，`email`、`name_zh` 資料庫層可空值（另有 CHECK：`is_system = true`、`deleted_at IS NOT NULL`，或兩者都不為空值；刪除列須 `is_active=false`），`name_en`、`company_id`、`department`、`location`、`employee_no` 可空值；`company_id` 外鍵指向 `Company`；內建帳號（沒有 email 與姓名）建立成功；只提供必填欄位的那筆成功，`is_active` 為 `true`、`is_admin`、`is_system` 為 `false`、`auth_source` 為 `local`、公司與相關欄位為空值；缺 `username`、缺 `email`、缺 `name_zh` 的一般帳號每一次都被拒絕，筆數不變；有公司的那筆成功，讀回的欄位等於輸入值 | DOM-R46、DOM-R50、DOM-R03、DOM-R05 |
| DOM-AC34 | 與 DOM-AC33 相同的前置資料，並已有一筆 `username = "anna.deng"` 的 `User`，並已停用 | 依序新增：`username` 恰為 3 個字元與恰為 32 個字元（以英文字母開頭）的 `User`；再分別嘗試新增 2 個字元、33 個字元、以數字開頭、含中文、含 `@`、含空白、含 `+` 的 `username`；`username` 為 `Admin`、`SYSTEM`、`root` 的非內建 `User`；`username` 為 `ANNA.DENG` 的 `User`；最後新增 `username` 為 `Bob.Lee_2-x` 的 `User`，重新查詢讀回，再把它改為 `a` | 兩筆邊界值成功；其餘各次新增都被拒絕（含與已停用帳號只差大小寫的 `ANNA.DENG`），`User` 筆數不變；`Bob.Lee_2-x` 成功，讀回的 `username` 逐字等於 `bob.lee_2-x`（存成小寫）；改為 `a` 被拒絕，資料不變 | DOM-R45、DOM-R31 |
| DOM-AC35 | 本系統帳號 U（`local`）、外部帳號 X（`external`）；具 Admin 權限的操作者 A；不具 Admin 權限的操作者 B（U 本人） | 透過 Service 層：以 A 把 U 的 `username` 改為 `new.name`；以 B 把 U 的 `username` 改為 `other.name`；以 A 人工修改 X 的 `username` | 第一次成功，讀回 `new.name`；第二次被拒絕，值不變；第三次被拒絕，值不變（外部身分同步覆蓋帳號名稱由 `external-identity-sync` 驗收；操作者是不是 Admin 由 `authentication` 判斷，本條以傳入的身分驗證） | DOM-R45、DOM-R04 |
| DOM-AC38 | 啟用中的公司 A、B；`local` 帳號 U 屬於 A，`department`、`location`、`employee_no` 都有值；沒有公司的 `local` 帳號 V | 依序：以 ORM 與 Service 層各試一次為 V 寫入 `department`；透過 Service 層把 U 的 `company_id` 改為 B；為 U 重新填入三個欄位後，把 U 的 `company_id` 改為空值；再以同一次修改把 U 的 `company_id` 改為 A 並同時提供新的 `department` | 第一步兩次都被拒絕，V 的資料不變；第二步成功，U 的 `department`、`location`、`employee_no` 都為空值，並產生公司連結變更的稽核紀錄（事件內容由 `audit-log` 驗收）；第三步成功，`company_id` 為空值、三個欄位為空值；第四步成功，`department` 為新提供的值，`location`、`employee_no` 為空值 | DOM-R18、DOM-R46、DOM-R47 |
| DOM-AC39 | 公司 A、B；A 已有一筆 `employee_no = "E001"` 的 `User`；沒有公司的兩筆 `User` | 依序：在 A 新增一筆 `employee_no = "E001"` 的 `User`；在 B 新增一筆 `employee_no = "E001"` 的 `User`；新增兩筆沒有公司、沒有工號的 `User`（若上一步的兩筆不足以驗證，再各新增一筆）；把 B 的那筆改到 A，並同時提供 `employee_no = "E001"` | 第一次被資料庫拒絕，筆數不變；第二次成功；沒有公司、沒有工號的多筆都成功；最後一次被拒絕，資料不變 | DOM-R47、DBF-R13 |
| DOM-AC40 | 與 DOM-AC33 相同的前置資料 | 分別嘗試：把內建 `admin` 的 `company_id` 設為那家公司；為內建 `admin` 填入 `name_zh`；把內建 `admin` 的 `username` 改為 `root`；新增 `is_system = false` 且 `username = "Admin"` 的 `User`；新增 `is_system = false` 但 `email` 為空值的 `User` | 每一次都被拒絕，`User` 資料不變；（內建 `admin` 沒有 email 與姓名，這在 DOM-AC33 已成功建立） | DOM-R46、DOM-R50、DOM-R45 |
| DOM-AC41 | 具 Admin 權限的操作者 A、一般帳號 U、內建 `admin` | 以 A 為操作者，透過 Service 層：把 U 的 `is_admin` 設為 `true`；再設為 `false`；把內建 `admin` 的 `is_admin` 設為 `false` | 前兩次成功，各產生一筆 `user.admin_changed` 稽核紀錄（內容由 `audit-log` 驗收）；第三次被拒絕，資料不變；操作者是不是 Admin 由 `authentication` 驗收 | DOM-R51、DOM-R06 |
| DOM-AC77 | SQLite 與 PostgreSQL；migration 前已存在帳號 | 執行 upgrade、讀舊資料，透過 ORM 與 SQL 寫入三態、非法值與 null；降版再升版 | 舊帳號 system；三態持久化、其他值及 null 遭拒；單一線性 migration，降升版保留原帳號資料與外鍵；模型與 migration 一致 | DOM-R78 |
| DOM-AC78 | SQLite 與 PostgreSQL，既有項目與 Task／Snapshot | migration 降至父版再升版、讀既有項目、寫入 false 與 null | 舊項目全為 true，false 可持久化、null 被拒；來源與 Task／Snapshot 識別及內容保留；model 與 migration 一致，單一 head | DOM-R79 |


### 初始化指令與操作者

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| DOM-AC08 | **已被取代**（由 DOM-AC43 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)；預建範本角色部分再由負責人裁定（#261，2026-09-29）取代）。原驗收：執行初始化指令並提供輸入值，建立一筆內部公司、兩筆 `User`（`admin` 與個人帳號）、三筆範本角色；第二個帳號寫入失敗或 `email` 不含 `@` 時整批不生效。 | — | — | DOM-R11、DOM-R12、DOM-R31 |
| DOM-AC09 | **已被取代**（由 DOM-AC44 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗收：已初始化的資料庫以另一組輸入再執行一次，回報已初始化，`Company`、`User`、`Role` 不變。 | — | — | DOM-R13 |
| DOM-AC10 | 初始化後的資料庫，尚未有 `authentication` | 透過 Service 層新增一筆 `Company`，之後修改它 | 新增後 `created_by`、`updated_by` 都等於 `admin` 的 UUID；修改後 `updated_by` 仍為 `admin` | DOM-R14 |
| DOM-AC43 | 對空資料庫執行 `alembic upgrade head` 之後 | 執行初始化指令（不提供任何輸入）；另在一個新的空資料庫，讓產生首次登入碼時拋出錯誤（測試用替身）後執行一次 | 第一次：指令沒有詢問任何輸入；恰有一筆 `User`、零筆 `Company`、四筆固定專案 `Role`（DOM-R53：專案查閱人員、專案查核人員、專案工程師、專案經理）、零筆建立者角色設定與零組權限組合；那筆 `User` 是內建 `admin`：`username = admin`、`is_admin`、`is_system`、沒有公司、沒有姓名、沒有密碼，`created_by`、`updated_by` 指向自己；沒有任何稽核紀錄。第二次：指令回報失敗，資料庫沒有任何 `User`、`Role`、權限組合或 `SetupCode`。首次登入碼的產生與印出由 `authentication` 驗收 | DOM-R53、DOM-R50、DOM-R31 |
| DOM-AC44 | 兩個已執行過一次初始化指令的資料庫：甲的 `admin` 尚未設定密碼，乙的 `admin` 已設定密碼 | 各再執行一次初始化指令 | 兩個資料庫的 `User`、`Company`、`Role` 筆數與內容都不變（不重複建立內建 `admin`，預建角色、建立者角色設定與預設組合也不重複建立、不被覆寫）；乙的指令回報已初始化並拒絕；甲的指令不重複建立資料，作廢舊首次登入碼與印出新碼由 `authentication` 驗收 | DOM-R13 |
| DOM-AC45 | 停在本次變更前一版的舊結構資料庫：內建 `admin`（有公司與姓名）、幾家有 `code`、`tax_id`、`kind`、`parent_id` 的公司、三位 `User`，`email` 依序為 `Anna.Deng@x.example`、`anna.deng@y.example`、`bob@x.example` | 執行 `alembic upgrade head` | 內建 `admin` 的 `username` 為 `admin`，公司與姓名相關欄位為空值；三位人員的 `username` 為 `anna.deng`、`anna.deng` 加數字的唯一值、`bob`，都符合 DOM-R45；`Company` 資料表沒有 `code`、`kind`、`parent_id`，新增的報告資料欄位均為空值（包含 `tax_id`），公司的 `name` 與 `is_active` 保留 | DOM-R54 |
| DOM-AC46 | 初始化後的資料庫，`admin` 尚未設定密碼，測試以首次登入碼進入首次設定流程 | 流程新增第一個使用者 | 該使用者的 `created_by`、`updated_by` 都等於內建 `admin` 的 UUID | DOM-R14、DOM-R50 |

### `Company`

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| DOM-AC11 | **已被取代**（由 DOM-AC36 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗收：檢查 `Company` 資料表的 `code`、`tax_id`、`kind`、`parent_id` 與 `is_active` 約束：`code`、`tax_id` 重複被拒絕，`kind` 只允許兩種值，`parent_id` 必須指向存在的公司。 | — | — | DOM-R15、DOM-R16 |
| DOM-AC12 | **已被取代**（由 DOM-AC36 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗收：把公司的 `parent_id` 設為自己被資料庫拒絕，設為另一家公司成功；公司不再有 `parent_id`，這條隨欄位移除。 | — | — | DOM-R17 |
| DOM-AC13 | **已被取代**（由 DOM-AC38 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗收：屬於客戶公司的 `local` 帳號改到內部公司，修改成功；公司不再有類型，改由 DOM-AC38 驗收換公司與解除連結。 | — | — | DOM-R18 |
| DOM-AC20 | **已被取代**（由 DOM-AC37 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗收：`Company` 的 `code`（32 字元、限英數字與 `-`、`_`）、`name`（128 字元）、`tax_id`（8 位數字）的長度與格式邊界；`code`、`tax_id` 已移除，`name` 的長度邊界改由 DOM-AC37 驗收。 | — | — | DOM-R29、DOM-R31 |
| DOM-AC22 | 啟用中的公司 A、停用中的公司 B；`local` 帳號 U 屬於 A；`local` 帳號 V 屬於 B（B 啟用時建立，之後才停用），`is_active = true` | 透過 Service 層：新增一筆 `company_id` 為 B 的 `User`；把 U 的 `company_id` 改為 B；修改 V 的 `department` 與 `mobile`；把 V 的 `company_id` 改為 A | 前兩次都被拒絕，`User` 筆數與 U 的資料不變；V 的兩個欄位修改成功，`is_active` 仍為 `true`；V 改到 A 成功（V 的 `department` 依 DOM-R47 清空） | DOM-R18、DOM-R32、DOM-R47 |
| DOM-AC23 | 公司 C 有三筆 `User`：兩筆啟用中、一筆已停用；公司 D 沒有啟用中的人員 | 列出 C、D 啟用中的人員與人數；再透過 Service 層把 C 的 `is_active` 改為 `false` | C 為 2 人，名單恰為那兩筆啟用中的 `User`；D 為 0 人、名單為空；C 停用成功，三筆 `User` 的 `is_active` 與 `company_id` 都和停用前相同 | DOM-R32、DOM-R33 |
| DOM-AC36 | 對空資料庫執行 `alembic upgrade head` 之後，已有 `name = "Demo Co"` 的 `Company`，以及一家已停用、`name = "Old Co"` 的 `Company` | 用 inspector 檢查 `Company` 資料表；再分別新增：`name` 為 `Demo Co`；`name` 為 `DEMO CO`；`name` 為 ` Demo Co `（前後有空白）；`name` 為 `old co`；`name` 為空值；`name` 為只有空白的字串；`is_active` 為空值；`created_by` 為空值；最後新增未指定 `is_active`、`name` 為 `  New Co  ` 的公司，重新查詢讀回 | 資料表有 UUID 主鍵、`name`、`is_active` 與建立及修改紀錄欄位，沒有 `code`、`kind`、`parent_id`；除最後一次外每一次都被拒絕，`Company` 筆數不變；最後一次成功，`is_active` 為 `true`，讀回的 `name` 逐字等於 `New Co`（去除前後空白，大小寫不變） | DOM-R15、DOM-R48、DOM-R49 |
| DOM-AC37 | 與 DOM-AC36 相同的前置資料 | 用 inspector 檢查 `Company.name` 的字串長度；以 ORM 新增 `name` 恰為 128 個字元（含中文字）的公司；再新增 `name` 為 129 個字元的公司；最後以 ORM 把恰為 128 個字元的那筆改名為 129 個字元 | inspector 顯示 `name` 的字串長度為 128；128 個字元的成功；129 個字元的被拒絕，`Company` 筆數不變；改名被拒絕，資料不變 | DOM-R49、DOM-R31 |

#### 報告用公司資料與 Logo（#873）

| 編號 | 前置 | 操作 | 預期 | 對應需求 |
|---|---|---|---|---|
| DOM-AC79 | SQLite 與 PostgreSQL，既有公司及人員 | migration 升版、降版再升版；檢查選填欄位與舊資料 | 舊名稱、狀態、人員關聯保留；新欄位預設空；新資料可讀回 | DOM-R48、R80 |
| DOM-AC80 | Admin 公司詳情與非 Admin 帳號 | 修改、清空各欄；逐欄試長度邊界；上傳三種圖片後重載、更換、移除；手機／鍵盤與淺深色走查 | 正確資料持久保存；超長／非法圖片 422 指欄位且保留草稿；非 Admin 讀寫 403；有稽核前後值；未存離開提示、移除先確認 | DOM-R80～R82 |
| DOM-AC81 | 程式產生的測試圖及隔離共用儲存區 | 備份根目錄還原後讀取；模擬提交失敗；試 SVG、截斷圖、偽 Content-Type、過大／過多像素與動畫 | Logo 位於照片同一根目錄，還原副本配對 DB 可讀；有效 Logo 非孤兒；錯誤不更動原圖／資料／稽核且不殘留新檔；不洩漏鍵 | DOM-R81、R82 |

#### 廠商基本資料、聯絡窗口與承接工項（#1034、#1088）

| 編號 | 前置 | 操作 | 預期 | 對應需求 |
|---|---|---|---|---|
| DOM-AC84 | SQLite 與 PostgreSQL，從 #1034 後的結構升級 | 建立既有公司與聯絡窗口，準備有類別關聯及無關聯的公司；跑 #1088 upgrade、downgrade、再 upgrade；用 inspector 檢查表、欄位、索引及約束 | 公司資料保留；`work_scope` 依 DOM-AC91 回填；只剩 `company_contacts`，兩張舊表及其索引消失；downgrade 恢復舊表結構/約束/索引但不從文字重建關聯 | DOM-R85、R91 |
| DOM-AC85 | Admin／人員管理權；兩家公司 | 對 `vendor_code`、`erp_vendor_code` 試 32／33 字元邊界，對 `remarks` 試 2000／2001 字元邊界；另測前後空白與空白清空；一家填 `Demo-01` 後另一家填 `DEMO-01`；兩家都不填；兩家填同一統編後讀 `checks` | 三個既有欄位在邊界內成功，超長回 422 `field.too_long` 並指到該欄；空白清空為空值；大小寫重複回 409 `company.vendor_code_conflict`，空值不衝突；統編重複兩家都儲存成功，`checks` 的 `tax_id_duplicates` 列出對方；未知欄位回 422；`work_scope` 依 DOM-AC89 驗證超過 2000 字元仍保存 | DOM-R48、R80、R91 |
| DOM-AC86 | Admin 或人員管理權持有人；一家沒有窗口的公司 | 整批替換聯絡窗口：一位（未標主要）、三位（標第二位為主要）、換主要、只換順序、刪除一位、清空、一次送 201 位；另送缺姓名、缺手機、姓名 129 字元、手機 33 字元、Email 255 字元、沒有或兩位主要窗口、他家公司的 `id`、重複的 `id` | 一位時自動為主要；三位時順序與主要窗口正確保存；換主要不撞唯一索引；只換順序時順序保存且寫稽核；201 位可保存（不設筆數上限）；清空後為零位；錯誤 422 且資料不變，`path` 指到 `/contacts/<列>/<欄位>` 或 `/contacts`；刪除公司時窗口連帶刪除 | DOM-R85 |
| DOM-AC87 | Admin 或人員管理權持有人之公司詳情含空承接工項及已有文字 | 新增、修改承接工項文字，再清空並重新讀取；檢查 API 與資料庫實際表示 | 純文字新增、修改與清空成功並持久保存；不出現 WorkCategory 字典、CRUD 或公司多對多連結；承接工項保持選填（[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/1088#issuecomment-7702731583)），ProjectVendor 不要求，不形成拒絕儲存 gate | #1088、DOM-R90、R91 |
| DOM-AC88 | 僅有公司簡稱、缺少 `report_name`、`vendor_code` 或聯絡窗口的公司；承接工項可為空 | 呼叫 `check_vendor_requirements`、`require_vendor_ready` 與 `GET /companies/{id}/checks`；將公司加入 ProjectCompany，再嘗試加入 ProjectVendor | ProjectCompany 對任何角色均不執行本條檢查（#1049 採用第 2 點、#904 第 4 點）；ProjectVendor 檢查 `report_name`、`vendor_code`、至少一位主要聯絡窗口，缺少時拒絕並回缺漏路徑；承接工項選填（[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/1088#issuecomment-7702731583)），不列入缺漏路徑，不得新增空值儲存 gate | DOM-R88 |
| DOM-AC89 | Admin／人員管理權與稽核紀錄；廠商資料及聯絡窗口 | 修改 `work_scope`、清空、只送其他欄位與重送相同內容；只改聯絡方式中間碼；無權者與未登入呼叫 | `company.vendor_profile_updated` 記錄 `work_scope` 有變動的前後值，清空記為 null；省略與 no-op 不寫事件；各事件與資料同交易；聯絡窗口遮罩規則維持；舊類別 audit rows仍可讀，事件標籤走 unknown fallback；無權者 403、未登入 401 | DOM-R85、R89、R91 |
| DOM-AC90 | Admin 或人員管理權持有人使用真實後端與瀏覽器 | 走查公司詳情頁基本資料（含承接工項）、3 列聯絡窗口並選主要、Logo；修改與清空承接工項並同其他基本欄位儲存；375 與 1280 寬度、淺深色 | 欄位錯誤顯示在欄位旁並聚焦；未存離開有確認；承接工項可編輯、清空且持久保存；沒有類別管理入口或路由；兩種寬度與淺深色無截斷或重疊 | DOM-R90、R91 |
| DOM-AC91 | SQLite／PostgreSQL migration fixture；一家公司連結多個類別並含 null/non-null sort_order、相同排序與 code tie-break；另一家公司無關聯；另有未被公司關聯的類別 | 升級時檢查各公司轉換與兩舊表 | 只拼公司既有關聯的 name，排序為 sort_order null 最後、sort_order、code；名稱以「、」連接，名稱內容不修剪、不解析、不去重；無關聯公司 work_scope 為 null；未關聯類別不影響文字；兩舊表皆空時升級仍成功且公司資料不受損 | DOM-R91 |
### 固定角色與 `ProjectMember`

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| DOM-AC14 | 對空資料庫執行 `alembic upgrade head` 之後，一個含 `report.read` 的 `Role` | 用 inspector 檢查 `Role` 資料表；在同一個 `Role` 再加一次 `report.read`；在另一個 `Role` 加 `report.read`；以可控時間在建立至少一秒後，透過 Service 層改名並加入 `report.approve` | 資料表有 UUID 主鍵與建立及修改紀錄欄位；同一角色重複的代碼被資料庫拒絕；另一角色加入成功；改名與新增代碼成功，`updated_at` 晚於修改前，`updated_by` 為目前操作者 | DOM-R15、DOM-R19、DOM-R20 |
| DOM-AC15 | U 在 P 的唯一固定角色為專案查核人員；E 為工程師；M 為經理；X 非成員 | 計算固定角色有效能力 | E、M 依階層包含查核人員能力；U 只具查核人員能力；X 無權限；不得聯集多角色 | DOM-R19、DOM-R26 |
| DOM-AC16 | 兩筆 `ProjectMember` 都持有角色 R1，其中一筆另持有 R2 | 透過 Service 層刪除 R1 | R1 不存在；兩筆 `ProjectMember` 仍存在；沒有任何指派指向 R1；持有 R2 的那筆仍持有 R2；刪除目前的建立者角色被拒絕 | DOM-R21 |
| DOM-AC18 | 專案 P、使用者 U 已有一筆 ProjectMember 且固定角色為查核人員 | 直接嘗試重複建立 P/U 成員、再為同一成員同時指派工程師與經理；另測外鍵與唯一鍵錯誤 | 重複成員與雙角色都被拒絕；ProjectMember 只保存一個有效固定角色；外鍵及唯一約束錯誤不改資料 | DOM-R25 |
| DOM-AC24 | 四個固定角色定義與初始化資料 | 比對角色顯示名稱與角色 key，再嘗試新增或改名 | 四個唯一固定角色名稱完整、彼此不重複；新增或改名請求不存在／被拒絕；層級不變 | DOM-R19、DOM-R20、DOM-R34 |
| DOM-AC25 | 對空資料庫執行 `alembic upgrade head` 之後，一個 `Role`；測試暫時登記 `report.read`，`reprot.read` 未登記 | 以 ORM 在該角色加入 `report.read`；加入 `reprot.read`；再把 `report.read` 那筆改為 `reprot.read` | 第一次成功；第二次被拒絕，權限代碼筆數不變；修改被拒絕，資料不變 | DOM-R35 |
| DOM-AC26 | **已被取代**（已取消，沒有取代條目，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗收：四個 `Role` 是否「有修改能力」的判斷（沒有代碼、只有 `report.read` 為否；含 `report.approve` 或 `evidence.delete` 為是）；判斷已隨 DOM-R24 取消。 | — | — | DOM-R24 |
| DOM-AC27 | P 有成員 M，且 M 有一個固定角色；另有其他成員及關聯資料 | 移除 M，再查成員與其他資料 | M 的 ProjectMember 及角色關聯刪除；其他成員角色與既有查核資料依各自保存契約保留 | DOM-R25、DOM-R36 |
| DOM-AC42 | 專案 P；沒有公司的帳號 V；公司 A；V 是 P 的查核人員成員 | 新增／更換／解除 V 的公司連結，再停用 A | V 的 ProjectMember 與唯一固定角色不變；V 仍依其角色取得專案權限 | DOM-R52、DOM-R26 |

### 固定角色、管理權與專案生命週期

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| DOM-AC73 | 對空資料庫執行 `alembic upgrade head`；另有舊結構資料庫，含兩筆沒有 `company_role` 的既有專案 | 用 inspector 檢查 `Project` 資料表；新增專案不帶 `company_role`；新增專案帶 `supervisor`；帶未登記的值與 `null`；直接以 ORM 寫入未登記的值；對舊結構資料庫執行 upgrade head；檢查登記表 | `company_role` 欄位存在且不可空值；省略者為 `contractor`、帶 `supervisor` 者保存 `supervisor`；未登記的值回 422、資料不變；既有兩筆專案回填為 `contractor`；登記表每個角色值都對應一個檢查層級（`contractor` 為 `self_inspection`、`supervisor` 為 `spot_check`），測試另登記一個臨時角色值時不需要改資料表；帶 `null` 回 422；直接以 ORM model 寫入未登記的值被拒絕（model 寫入前檢查）；migration 只新增欄位與更新資料，不重建資料表；`GET /api/v1/project-company-roles` 登入後回兩筆（`contractor`／`self_inspection`、`supervisor`／`spot_check`，含中文標籤），未登入回 401，測試另登記的臨時角色值也出現在回應 | DOM-R76 |
| DOM-AC74 | 專案 P（`contractor`）已有一筆 Task（層級 `self_inspection`）；Admin A、專案工程師 E、專案經理 M、專案查核人員 C、專案查閱人員 V | E、M 及 A 依序修改 `company_role` 並提供原因；C、V 嘗試修改；比較原因 256／257 字元；修改後新建 Task | E、M、A 可修改並依原原因格式與交易規則寫稽核；C、V 回 403；原有 Task 層級不變，新 Task 使用新層級；原因 256 字元成功、257 字元回共用驗證錯誤、空白回專用錯誤；保留原欄位、revision、錯誤格式及交易契約 | DOM-R76、DOM-R66 |
| DOM-AC76 | 專案 P 有兩位 `User.is_active = true` 成員及一位停用成員；成員可有任一固定角色 | 分別取得專案清單、專案首頁與成員人數摘要 | 三處都只計兩位啟用成員；不以角色、外部標記或帳號到期狀態改變計數 | DOM-R77 |

### 已撤回的驗收條件（#1071）

以下驗收條件原驗收模組權限、權限組合、委派、外部協作人員與可編輯角色；#1071 改為固定四角色與三項管理權後撤回，保留編號不重複使用。現行驗收見上方各節與 DOM-AC92～DOM-AC105。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| DOM-AC17 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：角色被三筆 `ProjectMember` 持有、分屬兩個 `User` 時，計算角色的影響範圍。 | — | — | 原對應：DOM-R23 |
| DOM-AC48 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：角色名稱重複（不分大小寫）、未登記或格式錯誤的權限代碼、空更新與重複代碼清單的拒絕與去重規則。 | — | — | 原對應：DOM-R30、R34、R35、R55 |
| DOM-AC49 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：權限代碼清單端點在空表與測試登記後的回應，且只允許 Admin。 | — | — | 原對應：DOM-R35、R55、AUT-R20 |
| DOM-AC55 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：權限代碼登記表的範圍（專案範圍可放進 `Role`、模組範圍只能逐人授予）與所屬模組。 | — | — | 原對應：DOM-R19、R35、R59 |
| DOM-AC56 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：`UserModulePermission` 資料表的欄位、唯一性與外鍵約束。 | — | — | 原對應：DOM-R59 |
| DOM-AC57 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：專案模組與人員模組之間的 Service 介面邊界（授權檢查不得直接引用 `User`、`Company`、`UserModulePermission`）。 | — | — | 原對應：DOM-R60 |
| DOM-AC58 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：模組委派者授予與收回模組權限的範圍，以及越權、自我授權的拒絕。 | — | — | 原對應：DOM-R61、R62 |
| DOM-AC59 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：權限組合的套用、修改，以及被委派者逐項驗權。 | — | — | 原對應：DOM-R63 |
| DOM-AC60 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：建立者角色須保留三項權限，不得刪除或改設缺項的角色。 | — | — | 原對應：DOM-R64 |
| DOM-AC61 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：具 `project.create` 者開設專案時，同一交易成為建立者角色成員；Admin 開設不自動成為成員。 | — | — | 原對應：DOM-R65 |
| DOM-AC62 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：停用人員前的提醒、`AuthSession` 清除、權限與委派保留但不生效，以及重新啟用預覽。 | — | — | 原對應：DOM-R67 |
| DOM-AC64 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：有效權限在存取檢查、`/auth/me`、`GET /me/projects` 與專案端點之間一致，沒有其他路徑重算。 | — | — | 原對應：DOM-R69 |
| DOM-AC65 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：非管理者指派專案角色的限制：只能指派可指派角色、不能改自己、不能移除最後一位持管理成員權限者。 | — | — | 原對應：DOM-R70（舊版內容） |
| DOM-AC66 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：專案修改權限：含 `project.update` 的角色可改，其他角色與看全部專案進度者被拒絕。 | — | — | 原對應：DOM-R66（舊版內容；現行驗收見 DOM-AC96） |
| DOM-AC67 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：外部協作人員標記：建立時必選、資料庫無預設值、外部身分同步不覆蓋、換公司後不變。 | — | — | 原對應：DOM-R71 |
| DOM-AC68 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：外部可用角色的標記規則，以及外部人員只能被指派外部可用角色。 | — | — | 原對應：DOM-R72、R20 |
| DOM-AC69 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：外部協作人員的各寫入口一律拒絕（含 Admin）。 | — | — | 原對應：DOM-R71、R72 |
| DOM-AC70 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：外部協作標記轉換須確認，不合格時擋下並列出角色、委派等項目。 | — | — | 原對應：DOM-R73（舊版內容） |
| DOM-AC71 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：稽核紀錄的操作者身分快照（姓名．外部協作人員．單位）。 | — | — | 原對應：舊版 DOM-R74（專案移出規則已由 DOM-R95 承接；DOM-R74 保留撤回紀錄） |
| DOM-AC72 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：外部協作人員在無專案或帳號到期後的自動停用與重新啟用。 | — | — | 原對應：舊版 DOM-R75（現行 DOM-R75 已是公司刪除規則） |
| DOM-AC75 | **已撤回**（無取代條目；固定四角色與三管理權，不再有自訂角色、外部協作人員與模組權限，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)）。原驗收：模組委派不得授予 Admin 目標，且錯誤與模組權限授予拒絕 Admin 相同。 | — | — | 原對應：DOM-R61 |

### 角色管理 API

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| DOM-AC47 | 已登入的 Admin、專案經理與一般專案成員；系統初始化後四個固定角色已存在 | 各呼叫固定角色列表／單筆讀取端點；嘗試建立、改名、刪除角色或修改權限集合；未登入與無權限者呼叫列表 | 已登入且具專案存取者只讀取得四個固定角色；建立／改名／刪除／修改權限集合的操作不存在且不得提供；未登入 401、無權限 403；回應不含自訂權限集合 | DOM-R20、DOM-R34、DOM-R55、AUT-R18 |
| DOM-AC50 | 使用者 A、B 為一般成員；Admin 未參與任何專案；跨專案管理者 C 未參與專案；均已登入 | 各呼叫 `GET /api/v1/me/projects` | A、B 僅取得各自具有 ProjectMember 的專案與唯一固定角色；Admin、C 均為空陣列；全案摘要需另呼叫管理台受權端點；未登入回 401；原有回應排序、分頁及欄位格式維持介面契約 | DOM-R69、AUT-R54 |
| DOM-AC51 | 專案 P1、P2；Plan PL1 關聯 P1；Plan PL2 關聯 P2；Task T1、T2 | 建立 PL1、PL2，分別建立 T1、T2；再嘗試以不存在的 Plan UUID 建立另一筆 Task | T1 關聯 PL1，T2 關聯 PL2；無效 Plan 外鍵遭拒絕；Plan／Task 狀態依 state-machines 規則保存 | DOM-R56 |
| DOM-AC52 | 專案項目 I1、I2 有各自有效需求；Plan PL1、Task T1 | 建立 T1 並明確選取 I1、I2；之後修改 I1 的來源需求，分別選 KD-55「要」及「不要」重新查核，再讀取 T1 的項目關聯與 Snapshot | T1 有兩筆獨立項目關聯；每筆快照保留建立時需求；選「要」保留並標記受影響舊需求歷史，選「不要」只更正 Snapshot 文字且記錄變更，兩者皆不影響 I2 歷史 | DOM-R57 |
| DOM-AC53 | 專案 P 有分區 Z1、專案 Q 有分區 Z2、專案 R 無分區；P、R 各有一筆尚無 Task 的 Plan；具／不具 `project_zone.manage` 權限的成員 | 以 Service/API 新增 P 的未引用分區 Z3、修改 Z3 名稱並刪除 Z3；嘗試新增同名分區與只含空白的分區；建立 P 的 T1 並分別提供同專案 Z1、Q 的 Z2、未提供分區；在 R 的 Plan 建立 T2 且不提供分區；最後嘗試刪除被 T1 引用的 Z1 | Z3 新增、修改與未引用刪除成功；同專案重名、trim 後空白及無權限操作拒絕；P 有分區時建立 Task 必須指定 Z1，且不得引用 Q 的 Z2；R 無分區時不得指定 `zone_id`；Task 引用時 Z1 不得刪除。名稱 Unicode casefold/trim 與長度依 inspection-planning 規則驗收 | DOM-R58 |
| DOM-AC54 | 資料庫有一筆 `DRAFT` Task 與一筆非 `DRAFT` Task，並各自保留原始 `created_at` | 執行派送時間 migration；新建 Task 後首次派送，再執行開始、取消及恢復 | migration 只新增可空的 timezone-aware `dispatched_at` 欄位並以 `created_at` 回填既有非 `DRAFT` Task，`DRAFT` 為空；首次派送記錄伺服器 UTC 時間，Task 後續狀態轉換不更改該值；migration 不重建資料表 | DOM-R56 |

### `Project`

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| DOM-AC28 | 對空資料庫執行 `alembic upgrade head` 之後 | 用 SQLAlchemy inspector 檢查 `Project` 資料表；新增一筆只提供 `project_code`、`name`、`client_name`、`site_location` 的 `Project`；再分別嘗試新增缺少其中任一欄位的 `Project` | `name`、`client_name`、`site_location` 欄位存在且不可空值；第一筆成功；缺欄位的每一次都被資料庫拒絕，`Project` 筆數不變 | DOM-R40 |
| DOM-AC29 | 與 DOM-AC28 相同的前置資料 | 新增一筆不提供 `planned_start_date`、`planned_completion_date` 的 `Project`；再新增一筆兩者皆有值的 `Project` | 兩次都成功；前者兩欄皆為空值，後者兩欄等於輸入值 | DOM-R41 |
| DOM-AC30 | 已有一筆 `project_code = "P001"` 的 `Project` | 新增第二筆 `project_code = "P001"` 的 `Project`；呼叫 Service 層依 `project_code` 查出既有 `Project` 的介面，查詢 `"P001"` | 新增成功，資料庫有兩筆 `project_code = "P001"` 的 `Project`，UUID 不同；查詢介面回傳這兩筆 `Project` | DOM-R42 |
| DOM-AC31 | 對空資料庫執行 `alembic upgrade head` 之後 | 用 inspector 檢查 `Project` 資料表的欄位清單；新增一筆 `Project` 後立即查詢它 | 欄位包含 DBF-R11～DBF-R14 共通結構及 DOM-R40、DOM-R41、DOM-R43、DOM-R76 業務欄位；生命週期狀態建立時為進行中，新增後直接可用，不需另外啟用；migration 不重建既有資料表 | DOM-R43 |
| DOM-AC32 | 與 DOM-AC28 相同的前置資料 | 用 inspector 檢查 `Project` 字串欄位的長度；以 ORM 新增一筆 `project_code`、`name`、`client_name`、`site_location` 皆恰為上限字元數的 `Project`；再逐欄各新增一筆只有該欄比上限多 1 個字元的 `Project`；最後以 ORM 把恰為上限的那筆的 `name` 改為 129 個字元 | inspector 顯示 `project_code`、`name`、`client_name`、`site_location` 的字串長度依序為 32、128、128、256；恰為上限的那筆成功；其餘每一次新增都被拒絕，`Project` 筆數不變；修改被拒絕，資料不變 | DOM-R44、DOM-R31 |

### #778 預定查完日驗收

| 編號 | 條件與操作 | 預期結果 | 需求 |
|---|---|---|---|
| DOM-AC82 | 舊 schema 含 Plan／Task／Snapshot；升版、設定日期、降版並再次升版 | 日期可空、以 DATE 儲存；既有 Plan 不推算日期；升降版保留既有 Plan、Task 與 Snapshot，重新升版日期為空。 | DOM-R83 |
| DOM-AC83 | 公司角色集合、相同 revision 並行 PUT、既有已停用／已刪除公司引用與新增不可選公司；操作：驗唯一鍵與 CAS，僅修改其他角色、保存未變引用，再嘗試新選停用／刪除公司；變更公司生命週期 | 未變 (role_key, company_id) 可原樣保留，不因公司狀態使保存失敗；新增／變更選用不可選公司被拒絕且全交易不變；真關係修改才遞增集合 revision、同交易稽核，單純公司停用／退場不動集合 revision 或移除引用 | DOM-R84、DOM-R75 |

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| DOM-AC63 | 空資料庫與停在 `c13b5e7a9d20`、0.6.x `make init` 後的舊資料庫（含示範與試用資料） | 分別執行初始化指令與改造 migration；舊資料庫中的三個角色分別置為兩種已知舊版完整權限集合，並各自重跑 migration；另測試管理員已修改權限、名稱或旗標、角色名稱大小寫、缺少系統使用者時的待補角色與空資料庫 | 初始化與一般資料回填維持冪等且不覆寫；migration 只修改名稱（不分大小寫）、兩個旗標及完整權限集合都符合已知舊版快照的角色，補齊後精確等於固定目標集合；自訂或任何未知集合不動。每個補權角色恰有一筆 `role.updated`。有待補角色卻無 `is_system` 使用者時，migration 失敗並回滾，不留下權限或稽核部分寫入；沒有待補角色的空資料庫可正常前進。 | DOM-R68、DOM-R53、ALG-R27、ALG-AC33 |
| DOM-AC97 | 專案 P 有查核人員、工程師與經理各一位成員；另有一人企圖同時指派兩個角色 | 查詢有效角色並提交雙角色指派 | 每個成員只有一個角色；工程師與經理分別沿階層包含查核人員能力；雙角色指派拒絕，不得聯集 | DOM-R19～R21 |
| DOM-AC98 | 已停用、旗下無人員、從未被任何紀錄引用，且有附屬聯絡窗口的公司（可有主檔 Logo 欄值） | 輸入正確名稱刪除，另試名稱錯誤與未先停用 | 零引用主檔實體移除，附屬聯絡窗口一併清除；保留必要稽核與名稱／廠商代碼保留鍵；失敗不部分刪除或占用新鍵 | DOM-R10、R67、R75、R84、R93 |
| DOM-AC99 | 公司被使用中／封存專案、報告或其他工程紀錄引用；目前無 User；另有現行引用歸零但曾被引用者 | 先停用後刪除，再移除最後現行引用、重送刪除與嘗試啟用 | 均永久退場且原 UUID／關係、報告資料／Logo保留；窗口清除、名錄候選排除、既有專案標已刪除；引用歸零不變實體刪除，不重複事件、不可恢復 | DOM-R10、R67、R75、R84、R93 |
| DOM-AC100 | 啟用／停用／已刪除的公司與人員，含公司旗下仍有啟用人員 | 比較停用、啟用、刪除與連帶停用確認 | 停用公司不自動停用人員，只有明確勾選才逐人停用；人員停用保留成員。停用可恢復，刪除不可恢復；新專案／新人員不能選停用或刪除公司，已刪除人員不能登入或新指派 | DOM-R10、R67、R75、R84、R93 |
| DOM-AC101 | 已有工程／會員引用且已停用的 User，含完整帳號聯絡／公司／外部來源資料及舊 AuthSession | 刪除並查主檔、名冊、工程顯示，再試啟用、密碼重設、批次更新與外部同步 | 原 UUID／FK 保留，DOM-R93 個資清空、內部佔位帳號合格式且唯一、deleted_at不可回空；全部憑證失效。名冊為已刪除人員，既有當時姓名與操作者不變；缺快照來源如實標示，不復活 | DOM-R10、R67、R75、R84、R93 |
| DOM-AC102 | 已停用人員仍是使用中或封存專案唯一 PM；另有可交接人選 | 直接刪除，再依 DOM-R67 完成轉移後重試；注入轉移／刪除交易失敗 | 未轉移前拒絕刪除；成功交接後才可依其他條件刪除，失敗不產生部分個資清除或沒有經理的中間狀態 | DOM-R10、R67、R75、R84、R93 |
| DOM-AC103 | 人員仍連結公司，該公司另有啟用／停用人員的變體；另有從未被引用 User | 先嘗試刪公司，再刪人員並重查；對未引用 User 執行刪除 | 公司有任何未刪 User 仍不可刪；刪人員同交易清 company_id、部門／地點／工號，刪除識別列不占公司人數；從未引用者實體刪除；既有公司歷史引用仍決定永久退場分支 | DOM-R10、R67、R75、R84、R93 |
| DOM-AC104 | 已停用、永久退場與零引用已實體刪除公司的名稱／vendor_code；另有同報告全名或統編的不同公司 | 建立或改名成相同識別，含前後空白／大小寫，再測一般 User 原 username／email 重用 | 公司管理名稱與廠商代碼不釋放且提示重名／代碼衝突；不新增 report_name／tax_id 唯一。原 User 帳號個資清除後可建立新 UUID，但不接回舊身分、成員或授權 | DOM-R10、R67、R75、R84、R93 |
| DOM-AC105 | 不同專案多角色引用同公司；人員管理權者未加入其中私有專案；確認後又新增引用或人員 | 讀刪除預覽、直接呼叫刪除與 ProjectCompany 整批 PUT，注入稽核失敗 | 專案數按不同專案計，僅具人員管理權者只收數量，專案名稱／內容須另依原授權；提交重新驗證、與刪除／清理／事件同交易，失敗全回滾；未變的停用／刪除關係可保存，新選用仍拒絕 | DOM-R10、R67、R75、R84、R93 |
| DOM-AC106 | 新專案、既有專案資料庫、專案經理／跨專案管理者／Admin及無權成員 | 建立新專案並升級舊資料庫；依序結案、封存、恢復；嘗試非法狀態及無權操作 | 新專案狀態為進行中且立即可用；migration 保留既有專案並給有效狀態；合法生命週期操作依權限成功，恢復需原因；無權及非法狀態操作被拒絕且資料不變 | DOM-R43、R94 |
| DOM-AC107 | 一般專案有已核發報告；另有從未核發報告的測試／示範專案；#1105 上線前後兩種部署 | 嘗試移出與正式銷毀；檢查影響摘要、報告數及專案代號確認；經過冷靜期後重試；重開或修改內容後重試；測試未驗證／完整包錯誤／缺保管人或位置／Admin 未匯出理由；在提交時重查測試專案是否已有核發報告；還原舊備份後查台帳 | 執行前顯示報告數與影響摘要，錯誤專案代號拒絕、正確代號確認後才提交；30 天自申請日起算且重開／修改取消；一般移出只有完整封存包驗證並交接後成功；#1105 上線前未匯出提示不硬擋，上線後必須匯出或由 Admin 留理由，理由例外仍不得略過完整包和交接；移出後保留目錄卡、UUID、報告 hash 與封存包 ID；測試／示範直接刪除在提交時確認無已核發報告，且經報告數與專案代號確認；失敗無部分變更；既有備份可有資料殘留，服務上線前已重套台帳紀錄 | DOM-R95、RPT-R25 |
| DOM-AC108 | 專案 P 無啟用中經理（另有經理已停用的專案）；跨專案管理者 X、Admin A；X 自己建立的帳號 U、非成員 V、停用人員、內建 admin | X 與 A 分別代為指定 V 與 U 為經理，再指定自己、U（X 操作）、停用人員、內建 admin、已有經理的專案 | X、A 皆可指定 V（自動加入成員）並寫含指定者的 `project.manager_assigned`；指定自己 403；X 指定 U 回 403 `project.manager_self_created_account`，A 指定 U 成功；停用人員與內建 admin 422；已有啟用經理 409；失敗不留成員列 | 必須 | [負責人 2026-12-19 裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7859733886)（裁定 1） | DOM-R65、R67、R70 |
| DOM-AC109 | 專案有兩位以上啟用中經理 M1、M2 與成員 E；Admin A | M1 轉移給 E（預設、改選角色、退出專案三種）；M1 試圖降級或移出 M2；A 不帶／帶原因降級、移出 M2，再試圖移出最後一位經理；A 代 M1 轉移不帶／帶原因 | 預設原經理改為專案工程師，可改選其他角色或退出；經理間互相降級／移出 422；A 必須帶原因並寫稽核，缺原因 422 指到 `/reason`；最後一位（或其餘經理已停用）422 `project.last_manager`；A 代為轉移須帶原因並寫入事件；目標須啟用中 | 必須 | [負責人 2026-12-19 裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7859733886)（裁定 2） | DOM-R67、R70 |
| DOM-AC92 | 人員管理權、跨專案管理權、範本管理權各持有者；均非專案 P 成員 | 分別查詢三管理功能及專案內容 API | 對應管理功能允許；專案內容一律不因管理權放行；專案列表僅回本人 ProjectMember 範圍 | DOM-R92 |
| DOM-AC93 | 專案 P 有唯一經理 M；另有工程師 E | 嘗試移除／降級 M、先提升 E 再移除 M | 未先指定替代經理不得讓專案失去經理；替代經理生效後才允許轉移 | DOM-R65～R67 |
| DOM-AC94 | Admin 或跨專案管理者建立新專案；其中一位候選經理亦可為建立者 | 分別成功建立並省略經理、指定經理、指定建立者自己；再於建立 Project 或新增 ProjectMember 的交易中注入失敗 | 未指定經理的建立被拒且不留資料；兩種合法指定均成功；任一步失敗 Project 與 ProjectMember 全部回滾；保留既有 Project 欄位、警告與錯誤契約 | DOM-R65 |
| DOM-AC95 | 專案 P 有現任經理 M 與成員 E；另有專案查核人員 C、專案查閱人員 V | 經理責任由 M 轉給 E；以一般降級／移出試圖移除 M；以 C、V 呼叫轉移；注入交易失敗 | 合法轉移以單一交易更新兩筆 ProjectMember 並寫既有稽核；一般操作不得移除／降級其他經理；C、V 拒絕；交易失敗時原角色完整保留；回應／錯誤沿用既定 envelope | DOM-R67、DOM-R70 |
| DOM-AC96 | 專案 P 的專案查閱人員 V、查核人員 C、工程師 E、經理 M、Admin A、跨專案管理者 X；Project 既有欄位含選填日期與 `company_role` | V、C、X 嘗試修改專案；E、M、A 以有效與無效欄位修改；比較 omission、null、原因邊界與 revision 衝突 | 僅 E、M、A 可修改專案資料；其餘 403；原有非政策欄位格式、nullability、revision、交易、錯誤與警告回應保持；非法輸入 422、revision 衝突 409 | DOM-R40～R44、R66、R76 |


### 郵件資料驗收（#1208）

| 編號 | Given | When | Then | 對應需求 |
| --- | --- | --- | --- | --- |
| DOM-AC110 | 既有 User、已驗證／未驗證帳號，email 唯一性競爭；公開有效／無效 token | migration、待確認變更、本人確認與 Admin 強制更正；嘗試請求指定 actor | 既有標記留空，pending 不影響舊登入識別；確認才原子換值與寫本人稽核，競爭失敗不消耗；Admin 強改清標記、撤舊憑證且兩邊通知；無效 token／任意 actor 拒絕 | DOM-R14、DOM-R96；AUT-R57、R60 |
| DOM-AC111 | 舊帳號、待接受／已接受、停用／刪除；有權專案管理者先將待接受者加入成員 | 升級、查成員／指派／經理候選、登入、接受邀請及改後備 | 舊帳號仍可用；待接受可先入成員且角色即生效，不能登入或成為新任務指派／唯一履責經理候選；接受／切後備才可登入並依已存在成員關係看到專案，無二次加入同意或額外擴權；停用／刪除不復活 | DOM-R97 |
| DOM-AC112 | 單例 MailNotificationSettings 初始化及升級預設開；個人與全站逾期開關、三郵件模式各組合 | 保存偏好並寄逾期／安全信；讀取寄送資料 | 本人偏好可跨裝置讀回，其他人不可代改；單例僅一列、全站及個人預設開；全站關閉不寄逾期，個人拒收不影響安全信；off／dry-run 不真寄，資料不含密碼、token 或全文 | DOM-R98 |

### 外部身分帳號資料驗收（#1244）

| 編號 | Given | When | Then | 對應需求 |
| --- | --- | --- | --- | --- |
| DOM-AC119 | 外部帳號與本機帳號；七個可帶入欄位 | 查 `external_provided_fields`、嘗試寫入白名單外的名稱 | 只有外部帳號有非空清單；本機帳號清單為空；清單只能含七個白名單欄位，白名單外的名稱被拒 | DOM-R105 |
| DOM-AC120 | 外部帳號，部分欄位由公司帳號提供、部分為本機；人員管理者與本人 | 修改各欄位、帳號名稱、公司 | 公司帳號提供的欄位被拒（資料不變）；其餘欄位可改，本人可補公司帳號沒有值的部門、工號、地點；帳號名稱與公司一律被拒；本機帳號行為不變（DOM-AC04）；介面標示「由公司帳號提供」 | DOM-R04、R111 |
| DOM-AC121 | 欄位矩陣：公司帳號有／無 × 本人這次填的有／無 × 既有本機值有／無；之後補上與變空 | 首次登入、綁定、再次登入 | 結果依 DOM-R106（公司帳號 > 本人這次填的 > 既有舊值 > 空）；本人填的值不覆蓋公司帳號有值的欄位；補上時覆蓋並寫稽核；變空時保留值並自清單移除；公司、角色、管理權、專案不受任何值影響 | DOM-R106 |
| DOM-AC122 | 新同仁首次公司登入 | 建帳 | 欄位符合 DOM-R107（external、`email_verified_at` 為當下、無 `UserPassword`、無管理權與成員、`created_by` 為自己的 UUID）；缺姓名或信箱時不建帳 | DOM-R107 |
| DOM-AC123 | UPN 前段含大寫與特殊字元、過短、數字開頭、與既有帳號名稱或保留字相同 | 產生帳號名稱 | 結果符合 DOM-R45 且全站唯一；不使用工號 | DOM-R107 |
| DOM-AC124 | 同信箱本機帳號（有密碼、**待接受邀請**、有未用 token 與多個登入狀態、設有 `company_login_allowed_until`、設有 `external_unbound_at`）；中途故障注入 | 綁定 | 同交易完成：UUID 不變、`UserPassword` 刪除、**`account_activation=ready`（之後可被指派任務）**、**`email_verified_at` 為綁定當下**、全部登入狀態刪除、token 與邀請作廢、允許時間與 `external_unbound_at` 清除、`external_provided_fields` 建立、公司校正、稽核一筆；故障時全部回滾 | DOM-R108 |
| DOM-AC125 | 公司登入本人上下文；請求夾帶指定操作者 | 建帳與更新 | 建帳時 `created_by`／`updated_by` 為新帳號自己的 UUID，更新為本人；不退回 `admin`；忽略請求傳入的操作者 | DOM-R14 |
| DOM-AC126 | 已綁定的帳號被停用、被永久刪除；同一 `oid` 再次登入 | 登入 | 停用者被拒絕且不自動啟用；刪除時外部識別、欄位清單與允許時間被清除（DOM-R93 的退場清單），再次登入得到新 UUID、不接回舊成員 | DOM-R93、R105 |
| DOM-AC128 | 設定公司存在、不存在；先登入後補設定；綁定既有帳號（原無公司、選錯公司）；工號與同公司既有人員衝突 | 建帳、再次登入、綁定 | 存在時 `company_id` 正確並保存三欄；不存在時保持原狀、三欄不保存；先登入後補設定者下次登入補齊；綁定後公司以設定為準、被改變時舊三欄先清空；工號衝突時欄位留空且登入成功並寫日誌 | DOM-R112 |
| DOM-AC129 | 本機帳號轉外部帳號前後 | 轉換 | 同一 UUID；成員、任務與稽核引用完整；不得刪除重建 | DOM-R09 |
| DOM-AC130 | 兩個 Admin 帳號；有人員管理等任一管理權的一般帳號；任一專案的專案經理；沒有管理權也不是專案經理的一般帳號 | 公司登入遇到相同信箱 | Admin 帳號不進綁定確認、不被自動綁定；有管理權與專案經理的帳號只能輸入原密碼（或 Admin 允許後），不出現免密碼的「是」；其他一般帳號（信箱已驗證）可按「是」；人員管理者不能替別人綁定 | DOM-R108；EIS-R12、R13 |
| DOM-AC131 | 外部帳號被 Admin 改回一般帳號（公司登入啟用與未啟用）；再次公司登入 | 改回、登入 | 同交易：外部識別與欄位清單清除、`auth_source=local`、**`email_verified_at` 清空**、`external_unbound_at` 設值、持一次性臨時密碼、全部登入狀態刪除；欄位值保留且可編輯；UUID 不變；再用公司帳號登入不出現「是」，須 Admin 先允許一次才可依 EIS-R12 重新綁定 | DOM-R108；EIS-R24 |

## 待釐清

撰寫中發現、本規格不自行拍板的問題。若負責人判定需要團隊裁定，另開 issue 移到 `05-open-questions.md`，並在此留連結。

<a id="dom-q1"></a>
- **DOM-Q1：字串欄位的長度上限與格式**（已裁定，[#121](https://github.com/speko-tw/inspect-flow/issues/121)）。#63 只定了欄位，沒有定長度（例如 `email`、`employee_no`、`Company.code`、`name_en`、`name_zh`、權限代碼）與格式（例如 `tax_id` 是否限定 8 位數字、`email` 是否檢查格式）。SQLite 不強制 `VARCHAR` 長度，PostgreSQL 會；之後再加上限需要新的 migration。影響計畫 T1～T3。
  - **後續變更**：`Company.code`、`tax_id` 已隨欄位移除（DOM-R29 已被取代），`Company.name` 的上限改由 DOM-R49 定義，`User` 新增 `username`（DOM-R45、DOM-R28），見 [DOM-Q9](#dom-q9)。其餘裁定不變。
  - **裁定**（負責人，[#121](https://github.com/speko-tw/inspect-flow/issues/121#issuecomment-5845332305)，2026-09-26）：欄位上限不短於將來外部身分來源（AD、Entra ID）的上限，避免同步時截斷或寫入失敗；各欄位的上限與格式依裁定表。`email` 只檢查有 `@`、沒有空白；`Company.code` 限英數字、`-`、`_`；`tax_id` 選填，有填時必須是 8 位數字；權限代碼採 `<資料>.<動作>`，與錯誤碼的格式一致（[KD-15](../../intents/03-decisions-and-stack.md#kd-15)）。`project_code` 當時不在裁定表內，因為 `Project` 的業務欄位還在等 KD-39 裁定（現已裁定）；長度上限暫定 32，仍標為待確認。
  - **落地**：寫進 DOM-R28～DOM-R31、DOM-AC19～DOM-AC21；`project_code` 的暫定值寫在 DOM-R40（草稿），不是定案；`database-foundation` 的 DBF-R12 引用本規格的上限，不另外定義。#59 建立 `employee_no`、`project_code` 時沒有設長度，收緊由 [#140](https://github.com/speko-tw/inspect-flow/issues/140) 新增 migration 負責。權限代碼的格式一併定案，DOM-Q3 其餘部分仍待裁定。`external_source`、`external_id` 不在裁定表內，仍未定上限。
<a id="dom-q2"></a>
- **DOM-Q2：email 比對是否不分大小寫**（已裁定，[#122](https://github.com/speko-tw/inspect-flow/issues/122)）。DOM-R02 要求 email 唯一；`A@example.com` 與 `a@example.com` 算不算同一個人，會影響唯一約束的寫法（另存正規化欄位並加唯一約束，或以小寫比對的唯一索引），以及 `external-identity-sync` 以 email 比對時的結果。影響計畫 T2。
  - **裁定**（負責人，[#122](https://github.com/speko-tw/inspect-flow/issues/122#issuecomment-5845418601)，2026-09-26）：不分大小寫，唯一性也不分大小寫（含已停用帳號）；保留輸入的原樣存放，只在比對與唯一約束時轉成小寫，寫法由計畫 T2 選擇；登入與外部身分同步的比對同樣不分大小寫。已寫入 DOM-R02、DOM-AC02。
<a id="dom-q3"></a>
- **DOM-Q3：權限代碼的命名規則、可用清單與「有修改能力」的判斷**（已裁定，[#123](https://github.com/speko-tw/inspect-flow/issues/123)）。當時 [KD-25](../../intents/03-decisions-and-stack.md#kd-25) 只給出 `report.read`、`report.approve` 的例子，並寫明命名規則待相關規格定案。權限代碼的格式與長度已由 [#121](https://github.com/speko-tw/inspect-flow/issues/121) 裁定（DOM-R30）。當時尚待定的有：可用的權限代碼清單放在哪裡（程式內的登記表或資料表），`Role` 能不能存清單以外的代碼（現由 DOM-R35 的程式內登記表定案）；清單的初始範圍（當時還沒有任何功能規格登記代碼）；原確認提示（DOM-R24，已取消）的「有修改能力」是否等於含 `create`、`update`、`delete` 或特殊動作任一者。原計畫 T6 建立範本角色的工作已由 #261 負責人裁定取消。
  - **裁定**（負責人，[#123](https://github.com/speko-tw/inspect-flow/issues/123)，2026-09-27）：清單放程式內的登記表（比照 `ErrorCode`）；`Role` 寫入清單外的代碼要拒絕；清單先空著，由各功能規格登記；角色含任何一個讀取以外的動作，就算有修改能力。
  - **理由**：代碼對應檢查程式，清單應和程式放一起；拒絕未登記代碼可擋打錯字；每個代碼都要有規格依據；判斷規則簡單，寧可多提醒一次。
  - **落地**：新增 DOM-R35、DOM-AC25（登記表、拒絕未登記代碼）；DOM-R24 寫明判斷規則並新增 DOM-AC26；DOM-R19、DOM-R30 改引用 DOM-R35、DOM-R24。
  - **後續變更**：「有修改能力」的判斷（DOM-R24、DOM-AC26）已取消，見 [DOM-Q9](#dom-q9)；登記表與拒絕未登記代碼（DOM-R35、DOM-AC25）不變。
<a id="dom-q4"></a>
- **DOM-Q4：範本角色的初始權限內容與角色名稱是否唯一**（已裁定，[#124](https://github.com/speko-tw/inspect-flow/issues/124)；範本角色部分已由 #261 負責人裁定取代）。原題問首次安裝預建角色的初始權限；負責人裁定（#261，2026-09-29）已取消初始化四個固定專案角色，這部分不再適用。`Role.name` 唯一性仍適用於 Admin 建立的角色，因名稱重複時指派畫面會難以分辨。
  - **裁定**（負責人，[#124](https://github.com/speko-tw/inspect-flow/issues/124)，2026-09-27）：原裁定：範本角色的初始權限是空集合，由 Admin 在畫面上勾選；負責人裁定（#261，2026-09-29）已取消預建範本角色，該初始權限規則不再適用；`Role.name` 唯一、不分大小寫。
  - **理由**：原裁定考量目前沒有任何權限代碼（登記表先空著，由功能規格登記，DOM-R35），且預設拒絕最安全（[KD-29](../../intents/03-decisions-and-stack.md#kd-29)）；名稱重複時指派畫面分辨不出來。之後要不要替範本角色補預設權限，等功能規格登記權限代碼時再決定，用 migration 補上；此範本權限裁定已由 #261 取消預建角色而不再適用。
  - **落地**：原 DOM-R11、DOM-AC08 曾補上預建範本角色權限為空集合；負責人裁定（#261，2026-09-29）已取消預建角色，此部分不再適用。DOM-R34、DOM-AC24（名稱不分大小寫唯一）仍適用。
  - **後續變更**：DOM-R11、DOM-AC08 已被 DOM-R53、DOM-AC43 取代（初始化不再建立公司與個人帳號）；負責人裁定（#261，2026-09-29）另取消初始化預建範本角色，原空權限規則不再適用；`Role.name` 唯一仍適用於 Admin 建立的角色，見 [DOM-Q9](#dom-q9)。
<a id="dom-q5"></a>
- **DOM-Q5：專案成員的角色下限與移除方式**（已裁定，[#125](https://github.com/speko-tw/inspect-flow/issues/125)）。`ProjectMember` 得不得沒有任何角色（沒有角色時有效權限為空集合，依預設拒絕仍然安全）；把人移出專案時是刪除 `ProjectMember`，還是保留紀錄並標記移除（[KD-21](../../intents/03-decisions-and-stack.md#kd-21) 只規定人員停用時保留資料）。影響計畫 T3。
  - **裁定**（負責人，[#125](https://github.com/speko-tw/inspect-flow/issues/125)，2026-09-27）：成員可以沒有角色，有效權限為空集合；移出專案時直接刪除 `ProjectMember`，角色指派一併刪除，由稽核紀錄記錄誰、何時移出。
  - **理由**：預設拒絕，沒有角色也安全；刪除 `Role` 本來就會讓成員變成零個角色。保留並標記「已移除」的話，每個查詢都要記得排除，漏掉就是權限漏洞。KD-21 的保留資料講的是人員停用，不是移出專案；成員在專案留下的資料不受影響。
  - **落地**：新增 DOM-R36、DOM-AC27；DOM-R25 改引用 DOM-R36；DOM-R26、DOM-AC15 補上沒有角色的成員；DOM-R22 補上移出專案要寫稽核紀錄。
<a id="dom-q6"></a>
- **DOM-Q6：稽核紀錄的資料模型由哪份規格定義**（已裁定，[#126](https://github.com/speko-tw/inspect-flow/issues/126)）。[KD-20](../../intents/03-decisions-and-stack.md#kd-20)（外部值覆蓋基本欄位）與 [KD-29](../../intents/03-decisions-and-stack.md#kd-29)（權限與角色變更）都要求寫稽核紀錄，[04-glossary](../../intents/04-glossary.md)「稽核紀錄」只是概念，目前沒有規格定義它的欄位。可以放在本規格擴大凍結範圍，或另開規格。另外原題曾問初始化建立的帳號與範本角色是否要寫稽核紀錄；#261 裁定取消預建角色後，不再有該角色建立情境。`is_admin` 的變更是否算「權限變更」由本規格依字面視為是。DOM-R22 在此之前無法驗收，計畫 T6、T7 依賴本題裁定。
  - **裁定**（負責人，[#126](https://github.com/speko-tw/inspect-flow/issues/126)，2026-09-27）：另開 `audit-log` 規格（[#203](https://github.com/speko-tw/inspect-flow/issues/203)，`0.2.x`）；初始化指令不寫稽核紀錄；`is_admin` 的變更算權限變更，要寫。
  - **理由**：稽核紀錄是跨功能的共用機制（KD-29、[KD-20](../../intents/03-decisions-and-stack.md#kd-20)，以及之後的報告）；初始化是系統安裝不是權限變更，資料本身已記錄由 `admin` 建立與時間；Admin 是權限最大的身分，提升或取消是最重要的稽核事件。
  - **落地**：DOM-R22 寫明事件範圍與由 `audit-log` 定義資料模型、由 `audit-log` 驗收，並納入凍結範圍（理由見變更紀錄）；計畫 T6 不再依賴本題，T7 改依賴 `audit-log` 的實作任務。
<a id="dom-q7"></a>
- **DOM-Q7：`is_active` 的預設值，以及停用公司的影響**（已裁定，[#127](https://github.com/speko-tw/inspect-flow/issues/127)）。原人員欄位決定（#63）說啟用狀態不是必填，但沒說未提供時是啟用還是停用；`Company.is_active` 同樣沒有預設值。另外 `Company` 停用後，其人員能不能登入、能不能再被加入專案，#63 沒有寫。影響計畫 T1、T2。
  - **裁定**（負責人，[#127](https://github.com/speko-tw/inspect-flow/issues/127)，2026-09-26）：`User.is_active`、`Company.is_active` 未指定時都是啟用。公司停用不影響旗下人員（選項 A）：停用只代表新建或修改人員時不能再選這家公司；人員能不能登入只看自己的 `is_active`，`authentication` 不需要增加公司狀態的檢查。停用公司時依 [PR-18](../../intents/02-principles.md#pr-18) 顯示「這家公司還有 N 位啟用中的人員」，並提供一併停用的選擇，實際停用哪些人由操作者決定。
  - **落地**：預設值寫進 DOM-R01、DOM-R16、DOM-AC01、DOM-AC11；停用公司的效果與影響範圍寫進 DOM-R32、DOM-R33、DOM-AC22、DOM-AC23，DOM-R18 加上新公司須為啟用中的引用。
  - **後續變更**：預設值已改由 DOM-R46、DOM-R48、DOM-AC33、DOM-AC36 承接（原 DOM-R01、DOM-R16、DOM-AC01、DOM-AC11 已被取代），裁定內容不變，見 [DOM-Q9](#dom-q9)。
<a id="dom-q8"></a>
- **DOM-Q8：外部帳號能不能修改所屬公司**（已裁定，[#128](https://github.com/speko-tw/inspect-flow/issues/128)）。裁定前，[KD-23](../../intents/03-decisions-and-stack.md#kd-23) 寫人員所屬公司可以隨時修改，原人員欄位決定寫外部帳號的基本欄位（含公司）任何人都不能修改，兩者對外部帳號的說法相反；當時本規格只凍結本系統帳號的部分（DOM-R18），外部帳號依 DOM-R04 以 KD-46 為準，並等負責人裁定意圖層的衝突。
  - **裁定**（負責人，[#128](https://github.com/speko-tw/inspect-flow/issues/128)，2026-09-27）：外部帳號（`auth_source = external`）的所屬公司不能在系統內人工修改，以外部來源（AD／LDAP）為準，由外部身分同步更新；本系統帳號照 DOM-R18，可以隨時修改。
  - **理由**：外部來源是基本欄位的權威來源；在本地手動改的值，下次同步會被蓋掉，反而造成混亂。
  - **落地**：KD-23 補上「適用於本系統帳號；外部帳號依 KD-46」，[01-overview](../../intents/01-overview.md)、[04-glossary](../../intents/04-glossary.md) 的「公司可隨時修改」同步限定。規格行為不變：DOM-R04 本來就拒絕外部帳號人工修改基本欄位（含公司），只在 DOM-R04、DOM-R18 的依據欄改成引用本裁定。同步流程怎麼更新公司，留給延後的 `external-identity-sync`。
  - **後續變更**：公司改為可選，外部帳號的公司連結與工號、部門、地點仍以外部來源為準（DOM-R04、DOM-R47），見 [DOM-Q9](#dom-q9)。

<a id="dom-q9"></a>
- **DOM-Q9：帳號、公司與初始化模型重新設計**（已裁定，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。負責人驗收 [#210](https://github.com/speko-tw/inspect-flow/issues/210) 後重新設計初始化、內建 `admin` 與帳號模型，推翻本規格原有的必填公司、公司類型與階層、初始化指令詢問並建立兩個帳號等規則。本次是範圍變更，決策見 [KD-43](../../intents/03-decisions-and-stack.md#kd-43)～[KD-46](../../intents/03-decisions-and-stack.md#kd-46)。
  - **裁定**（負責人，[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）：初始化只建系統資料（內建 `admin`；負責人裁定 #261，2026-09-29：不預建角色）；內建 `admin` 代表系統，不屬公司、沒有姓名；`User` 新增必填的帳號名稱，帳號名稱與 email 都能登入；公司可選，工號、部門、地點跟著公司，換公司或解除連結時清空；工號在公司內唯一；具 Admin 權限者可指派、收回他人的 人員管理權或 Admin 權限；沒有公司的人也可加入專案；`Company` 只留名稱與啟用狀態，名稱不重複；取消客戶公司的確認提示。
  - **理由**：見 [KD-43](../../intents/03-decisions-and-stack.md#kd-43)～[KD-46](../../intents/03-decisions-and-stack.md#kd-46)。
  - **落地**：新增 DOM-R45～DOM-R54、DOM-AC33～DOM-AC46；DOM-R01、DOM-R11、DOM-R12、DOM-R16、DOM-R17、DOM-R24、DOM-R29 與 DOM-AC01、DOM-AC08、DOM-AC09、DOM-AC11～DOM-AC13、DOM-AC20、DOM-AC26 已被取代；DOM-R02、DOM-R04、DOM-R05～DOM-R07、DOM-R13、DOM-R14、DOM-R18、DOM-R22、DOM-R28、DOM-R31～DOM-R33 就地改寫。
  - **裁定沒有說明、本規格先自行判讀的地方（已由負責人確認（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29））**：
    1. 換公司時，同一次修改若同時提供新的工號、部門或地點，保留新值、只清空沒提供的（DOM-R47、DOM-AC38）。
    2. 具 Admin 權限的人收回自己的 Admin 權限：本規格沒有另設限制，只受 DOM-R07 保護（DOM-R51）。
    3. migration 回填帳號名稱時，`email` 前段不符格式（過短、非字母開頭、含不允許的字元、是保留字）怎麼處理，以及既有公司名稱重複時怎麼處理，裁定沒有涵蓋；由 #260 的計畫提出做法並附驗證（DOM-R54）。
    4. 「有修改能力」的判斷（DOM-R24、DOM-AC26）本來只服務客戶公司提示，隨提示一併取消；`read` 命名規則（DOM-R35）沒有被裁定取消，保留。
    5. 內建 `admin` 的 `email` 選填，但仍受 DOM-R02 的唯一與不分大小寫規則（有值時）。

<a id="dom-q10"></a>
- **DOM-Q10：固定角色與開案時的專案經理**（已裁定）：系統提供專案查閱人員、專案查核人員、專案工程師、專案經理四個固定角色，同專案每人恰一角色、逐層包含。開專案時必須指定經理，可指定自己，不使用可編輯的建立者角色設定。依據：[#1071 定案模型](https://github.com/speko-tw/inspect-flow/issues/1071)。
<a id="dom-q11"></a>
- **DOM-Q11：誰能管理專案成員**（已裁定）：加入成員、修改角色、移出與轉移專案經理限專案經理或系統管理員；工程師具規劃與查核能力，不因此取得成員管理權。一般操作不得移出或降級其他經理，換人使用轉移專案經理。依據：[#1071 定案模型](https://github.com/speko-tw/inspect-flow/issues/1071)。
<a id="dom-q12"></a>
- **DOM-Q12：開設專案的授權**（已裁定）：系統管理員或具跨專案管理權者可開專案，並依 DOM-Q10 指定經理；不另設專案模組「可使用」門檻。跨專案管理權不因此取得照片、查核結果或報告內容。依據：[#1071 定案模型](https://github.com/speko-tw/inspect-flow/issues/1071)。
<a id="dom-q13"></a>
- **DOM-Q13：逐步上版與既有資料轉換**（已裁定）：依 [#1089](https://github.com/speko-tw/inspect-flow/issues/1089) 逐版交付，只有 P3 集中切換底層角色授權。轉換前產出每人權限增減清單供負責人確認，以正式資料副本演練並備份；已定角色對應照 #1071，不明、自建或無角色等資料逐人確認，操作紀錄不改寫。依據：[#1071 定案模型與轉換規則](https://github.com/speko-tw/inspect-flow/issues/1071)、[逐步上版裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7684214583)。
<a id="dom-q14"></a>
- **DOM-Q14：跨專案管理能讀取的內容**（已裁定）：管理台提供數字、進度、異常與任務清單；不授予照片、查核結果或報告內容讀取權。若同時具有某專案成員身分，該專案內容另依其固定角色判斷；系統管理員保留既定例外。依據：[#1071 定案模型](https://github.com/speko-tw/inspect-flow/issues/1071)、[B4 報告權限](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7682924878)。
<a id="dom-q15"></a>
- **DOM-Q15：管理權的授予與收回**（已裁定）：人員管理、跨專案管理、範本管理三種管理權僅由系統管理員授予或收回，不提供轉委派；管理權不附帶專案內容權，專案角色也不自動授予管理權。依據：[#1071 定案模型](https://github.com/speko-tw/inspect-flow/issues/1071)。
<a id="dom-q16"></a>
- **DOM-Q16：檢查人員身分快照與代登**（已裁定，落地在 `completion-validation`）。裁定：不設必填的「由誰檢查」欄位，檢查人員取提交者的身分快照；代登時必須勾選「代登」並以文字填寫實際檢查人（不必是系統帳號），印在報表檢查人員欄旁，不得只放在一般備註（[#559 專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)、[KD-51](../../intents/03-decisions-and-stack.md#kd-51)）。落地：`completion-validation` 的 CMV-R22、CMV-AC36、D23（#546）已把提交者身分快照與代登欄位寫成需求，本規格不重複；任務開始者與完成者的身分快照屬 #550（0.7.x）；只剩報表如何呈現（0.8.x 報表規格）待處理，追蹤在 [#559](https://github.com/speko-tw/inspect-flow/issues/559)。

## 變更紀錄

- 審查修正（#1208／PR #1215 R1，協調者規格設計，非負責人裁定）：DOM-R97 允許待接受人員預先加入專案；R98 定義單例郵件通知設定與預設開，補相應資料驗收；[議題依據](https://github.com/speko-tw/inspect-flow/issues/1208)。僅修文件，不宣告產品實作驗收。

- 意圖變更＋範圍變更（負責人指示，2026-12-21，[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）：新增 DOM-R96～R98、DOM-AC110～AC112，定義 email 驗證／待確認、邀請啟用與通知偏好，更新 DOM-R04、R14 的修改與操作者邊界。本 PR 僅修改文件，後續實作依相關 issue；合併前新增條文仍為草稿。寄信重設、變更密碼寄信認證、0.7.x 排程與寄件名稱為負責人直接要求，其餘細節依 #1208 協調者決定與各條規格設計，不混作逐項負責人裁定。

- 範圍／意圖變更（負責人直接指示，#1076）：Project 新增生命週期狀態，明定結案、封存、恢復、移出、保全與正式銷毀規則及驗收；DOM-R43、DOM-R94～R95、DOM-AC106～AC107 於本 PR 合併後凍結。來源：[負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)；追蹤：[issue #1076](https://github.com/speko-tw/inspect-flow/issues/1076)。未來實作須新增 migration。

- 範圍變更（負責人裁定，#1071）：公司與人員採停用可恢復／刪除永久退場，明定清除主檔、歷史保留、引用與報告交界及驗收；來源：[公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)，由 #1077 於 v0.7.5（P2）承接程式。

- 範圍變更（負責人裁定，#1071）：寫入固定登入落點優先序、完整使用中會員專案唯一判定、深連結／切換帳號保護與 P1／P3／封存分期；來源：[多重角色登入落點裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689)。

- 範圍變更（負責人指示，#1064）：已知舊版預建角色權限修補列為一般不覆寫規則的特例，只接受固定舊快照、補到固定目標，並逐角色寫入稽核；依 [第一批決定](https://github.com/speko-tw/inspect-flow/issues/1064#issuecomment-7672221489)與[第二批決定](https://github.com/speko-tw/inspect-flow/issues/1064#issuecomment-7675190809)。

- 範圍變更（負責人指示，#917）：依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)定稿 ProjectCompany 每專案角色唯一關係（DOM-R84、DOM-AC83），保留選填與成員權限界線；角色鍵、候選、revision、GET/PUT 與稽核為規格設計。#922 實作後端，#923 實作設定頁。
- 編號同步（#778）：#893 合併後保留公司資料的 DOM-R80～R82／DOM-AC79～AC81，預定查完日改用 DOM-R83／DOM-AC82；需求與驗收內容不變。
- 範圍變更（負責人指示，#778）：新增選填預定查完日、查核逾期與改期軌跡，依 [負責人裁定（#778，2026-10-29）](https://github.com/speko-tw/inspect-flow/issues/778)；意圖依 KD-74。介面、事件碼與測試細節為規格設計（非負責人裁定）。

- 規格澄清（#768）：逐欄列出跨專案清單的實際回傳欄位，明定客戶名稱與地點屬專案基本資料、持 `all_project_progress.read` 者可見；授權條件不變。

- 維護者決定（#624，2026-10-16）：外部協作標記轉換須確認，並禁止授予 Admin 模組委派。

- 同步 KD-61、KD-62 的授權來源與引用；補明報告選圖（KD-34）的負責人裁定及未決餘項；補列權限模型意圖引用（現為 KD-69），不改需求與 AC — [#404](https://github.com/speko-tw/inspect-flow/issues/404)

- 對齊 #375 路線圖，將本規格涵蓋的報表 Phase 由 P9 更新為 P8 — [#375](https://github.com/speko-tw/inspect-flow/issues/375)

凍結後的「範圍變更」以上才記；一行寫改了什麼與 issue 連結。

- 規格澄清（#433）：`GET /api/v1/me/projects` 每筆回應新增 `can_apply_templates`，明定依 TPL-R09 檢查 `template.use`、`inspection.use` 與專案 `project_inspection_item.edit`；Admin 為 `true`。

- 新增 Plan／Task、Task 項目關聯及 Task Requirement Snapshot 的凍結資料基線 DOM-R56～DOM-R57、DOM-AC51～DOM-AC52，並逐項比對開工門檻 — #358
- 範圍變更（負責人指示，#369）：新增 `ProjectZone`、Task 地點欄位、同專案關聯與分區刪除限制 DOM-R58／DOM-AC53，並納入凍結範圍；名稱 trim/casefold 算法標示為規格設計 — [#73 裁定](https://github.com/speko-tw/inspect-flow/issues/73#issuecomment-5976192382)、[#369](https://github.com/speko-tw/inspect-flow/issues/369)

- DOM-R28～DOM-R31、DOM-AC19～DOM-AC21：依 DOM-Q1 裁定，新增 `User`、`Company`、`Role` 與權限代碼的字串長度上限及格式，並擴大凍結範圍；`project_code` 的長度暫定、待確認（DOM-R40，草稿） — [#121](https://github.com/speko-tw/inspect-flow/issues/121)
- DOM-Q7 裁定：DOM-R01、DOM-R16 補上 `is_active` 預設啟用；新增 DOM-R32（停用公司不能再被選用、不影響旗下人員）、DOM-R33（停用前列出啟用中人員與人數），以及 DOM-AC22、DOM-AC23；DOM-AC01、DOM-AC11 補上預設值的斷言 — [#127](https://github.com/speko-tw/inspect-flow/issues/127)
- DOM-R02、DOM-AC02：依 DOM-Q2 裁定，email 的比對與唯一性改為不分大小寫、保留原樣存放，並在驗收條件補上大小寫不同被擋下與原樣讀回的檢查 — [#122](https://github.com/speko-tw/inspect-flow/issues/122)
- DOM-Q8 裁定：外部帳號的公司不能人工修改，依 DOM-R04；KD-23 限定為本系統帳號，DOM-R04、DOM-R18 的依據改引用本裁定，需求與驗收條件不變 — [#128](https://github.com/speko-tw/inspect-flow/issues/128)
- DOM-Q4 裁定：DOM-R11、DOM-AC08 補上範本角色的權限為空集合；新增 DOM-R34、DOM-AC24（`Role.name` 不分大小寫唯一），DOM-R19 改引用 DOM-R34 — [#124](https://github.com/speko-tw/inspect-flow/issues/124)
- DOM-Q6 裁定：DOM-R22 補上 `is_admin` 變更、初始化不寫，資料模型與驗收移至 `audit-log`（[#203](https://github.com/speko-tw/inspect-flow/issues/203)）；DOM-R22 沒有待決議題、也與開工門檻無關，比照 DOM-R09 由其他規格驗收的做法納入凍結範圍 — [#126](https://github.com/speko-tw/inspect-flow/issues/126)
- DOM-Q3 裁定：新增 DOM-R35、DOM-AC25（權限代碼登記表，拒絕未登記代碼，初始為空）；DOM-R24 寫明「有修改能力」的判斷並新增 DOM-AC26；DOM-R19、DOM-R30 改引用新條文 — [#123](https://github.com/speko-tw/inspect-flow/issues/123)
- DOM-Q5 裁定：新增 DOM-R36、DOM-AC27（成員可沒有角色；移出專案即刪除成員，指派連帶刪除）；DOM-R26、DOM-AC15 補上沒有角色的成員；DOM-R22 補上移出專案；DOM-R25 改引用 DOM-R36 — [#125](https://github.com/speko-tw/inspect-flow/issues/125)
- DOM-R40～DOM-R44、DOM-AC28～DOM-AC32：依 [KD-39](../../intents/03-decisions-and-stack.md#kd-39)，`Project` 業務欄位由草稿轉為正式並納入凍結範圍：必填 `project_code`（得重複）、`name`（工程名稱）、`client_name`（業主／委託單位）、`site_location`（整體工程地點）；選填 `planned_start_date`、`planned_completion_date`；新增依 `project_code` 查重複的 Service 層介面供建立時警告；不設啟用或狀態欄位；`name`、`client_name`、`site_location` 的長度上限為本規格依既有慣例推導的暫定值 — [#246](https://github.com/speko-tw/inspect-flow/issues/246)
- DOM-Q9 裁定（範圍變更；含 [KD-46](../../intents/03-decisions-and-stack.md#kd-46)、[KD-45](../../intents/03-decisions-and-stack.md#kd-45)、[KD-43](../../intents/03-decisions-and-stack.md#kd-43)、[KD-23](../../intents/03-decisions-and-stack.md#kd-23) 的意圖變更）：新增 DOM-R45～DOM-R54、DOM-AC33～DOM-AC46（帳號名稱、`User` 基本欄位改寫、公司連結與工號的清空與同公司內唯一、`Company` 只留名稱與啟用狀態且名稱不重複、內建 `admin` 的欄位、Admin 指派與收回、沒有公司的人加入專案、初始化指令改寫為只建 admin、不預建角色（負責人裁定 #261，2026-09-29）、既有資料回填）；DOM-R01、DOM-R11、DOM-R12、DOM-R16、DOM-R17、DOM-R24、DOM-R29 與 DOM-AC01、DOM-AC08、DOM-AC09、DOM-AC11～DOM-AC13、DOM-AC20、DOM-AC26 標示為已被取代；DOM-R02、DOM-R04～DOM-R07、DOM-R13、DOM-R14、DOM-R18、DOM-R22、DOM-R28、DOM-R31～DOM-R33 與相關驗收就地改寫 — [#259](https://github.com/speko-tw/inspect-flow/issues/259)
- 規格澄清（#275）：新增 0.2.x 專案管理 API 介面契約；專案 CRUD 使用 Admin 存取層級，ProjectMember 加入、角色設定與移出使用 AUT-R22 專案權限；登記 `project_member.manage`；更新範圍說明，將此 API 從未來工作改為已由 #275 負責 — [#275](https://github.com/speko-tw/inspect-flow/issues/275)
- 規格澄清（審查修正）：DOM-R46 明定 `email`、`name_zh` 在資料庫層可空並加 CHECK（`is_system = true`，或兩者都不為空值）；DOM-AC33 改為分開驗證可空性與條件式約束，需求欄改指 DOM-R46、DOM-R50；帳號名稱欄位統一稱 `username` — [#259](https://github.com/speko-tw/inspect-flow/issues/259)
- 依 #274 新增凍結的角色管理 API 契約 DOM-R55、DOM-AC47～DOM-AC49：Admin 角色 CRUD、已登記權限代碼清單、cursor 分頁、錯誤狀態與稽核驗收；刪除沿用 DOM-R21 的既定連帶移除角色指派規則 — [#274](https://github.com/speko-tw/inspect-flow/issues/274)
- 負責人裁定（#261，2026-09-29）：`make init` 不再建立三個範本角色，只建立內建 `admin`；同步改寫 DOM-R13、DOM-R53、DOM-AC43～DOM-AC44、DOM-Q4、KD-26 與權限表對應段，並更新初始化測試 — [#261](https://github.com/speko-tw/inspect-flow/issues/261)
- 規格澄清（審查修正）：補列帳號與公司管理 API 的錯誤碼、HTTP 狀態及觸發條件；四種重複資料回 409，其餘列出的業務規則拒絕回 422 — [#263](https://github.com/speko-tw/inspect-flow/issues/263)
- 範圍變更（負責人裁定）：DOM-R55 的角色回應新增 `user_count`（不重複使用者數）、`project_count`，供角色管理頁在修改與刪除前顯示影響範圍（PR-18）；不改既有欄位與錯誤碼 — [#276](https://github.com/speko-tw/inspect-flow/issues/276)；裁定紀錄：[#276 留言](https://github.com/speko-tw/inspect-flow/issues/276#issuecomment-5932231697)
- 範圍變更（負責人裁定）：專案管理 API 介面表新增 `GET /api/v1/projects/{project_id}/members`（成員列表，權限同其他成員端點），回應含使用者顯示欄位；供專案與成員管理頁顯示現有成員；裁定原文：[#277 留言](https://github.com/speko-tw/inspect-flow/issues/277#issuecomment-5932232205) — [#277](https://github.com/speko-tw/inspect-flow/issues/277)
- 範圍變更（負責人指示，#290）：介面新增 `GET /api/v1/me/projects`（我的專案 API）與 DOM-AC50，回傳目前使用者參與的專案與自己的角色名稱，供我的工作台使用；不改既有欄位與錯誤碼 — [#290](https://github.com/speko-tw/inspect-flow/issues/290)
- 規格設計（非負責人裁定，#416）：Task 新增可空、timezone-aware 的 `dispatched_at`；首次派送記錄伺服器時間，既有非 DRAFT 以 `created_at` 近似回填，DRAFT 保持空值 — [#416 維護者裁定](https://github.com/speko-tw/inspect-flow/issues/416#issuecomment-5987138346)
- 範圍變更（負責人指示，#407）：既有專案列表加入 `q` 搜尋及 cursor 分頁，回應改為 `{items,next_cursor}`，依 `(name,id)` 穩定排序 — [#407 維護者留言](https://github.com/speko-tw/inspect-flow/issues/407#issuecomment-5979672050)。
- 範圍變更（負責人核可 #445 原型，#449）：專案管理 API 的成員加入與角色集合取代必須至少一個角色，零角色回 422 `project.member_roles_required`；DOM-R36「成員得沒有角色」仍指資料層與 service 層（舊資料、移除角色的內部流程），不改需求與 AC — [#445 負責人指示](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988461779)、[原型核可](https://github.com/speko-tw/inspect-flow/issues/445#issuecomment-5988590932)、[#449](https://github.com/speko-tw/inspect-flow/issues/449)
- 範圍變更（負責人指示，#480）：`GET /api/v1/me/projects` 每筆新增 `has_office_access`，供內業專案清單只列有內業權限的專案；DOM-AC50 補欄位；欄位細節為規格設計（非負責人裁定） — [#480](https://github.com/speko-tw/inspect-flow/issues/480#issuecomment-6013263124)
- 範圍變更（負責人指示，#481）：專案管理 API 介面表新增 `GET /api/v1/projects/{project_id}/member-candidates`（可加入的使用者）與 `GET /api/v1/projects/{project_id}/assignable-roles`（可指派的角色），權限同其他成員端點，只回傳顯示需要的欄位；`POST /api/v1/projects/{project_id}/members` 對非 Admin 呼叫者加入同公司檢查，錯誤碼 `project.member_company_mismatch`。讓只有 `project_member.manage`、不是 Admin 的內業使用成員頁，不放寬全域 `/users`、`/roles`。同公司的判讀、路徑與伺服器端檢查為規格設計（非負責人裁定）；不新增 migration — [負責人指示](https://github.com/speko-tw/inspect-flow/issues/481#issuecomment-6013263458)、[#481](https://github.com/speko-tw/inspect-flow/issues/481)
- 意圖變更跟進（負責人裁定，[#538](https://github.com/speko-tw/inspect-flow/issues/538)，意圖變更見 KD-69，裁定留言：[問題 1～5](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081228914)、[補充裁定 6～9](https://github.com/speko-tw/inspect-flow/issues/538#issuecomment-6081327833)）：角色只存在專案內（DOM-R19），權限代碼登記表加範圍與模組欄位並登記模組權限與 `project.update`（DOM-R35、DOM-R30 補充）；新增人員模組權限、模組邊界單向與新模組接入規則、模組委派、授予與收回、權限組合、建立者角色、開設專案同一交易加入建立者、修改專案限制、停用與啟用（DOM-R59～DOM-R67、DOM-AC55～DOM-AC62）；DOM-R22 稽核範圍補模組權限、委派、組合、建立者角色與停用／啟用；專案管理 API 的專案新增、修改與列表存取層級標明過渡期與正式行為；過渡期（程式完成前）`template_admin` 與 Admin 才能開設專案的行為不變；權限代碼名稱、組合維護限 Admin、建立者角色空值處理為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 意圖變更跟進（負責人裁定，[#538 第 10～24 點](https://github.com/speko-tw/inspect-flow/issues/538)）：預建三個專案角色、建立者角色與預設權限組合（DOM-R53、DOM-R64、DOM-R68；推翻 #261 的不預建角色）；Admin 開專案不自動成為成員並可選填專案工程師（DOM-R65）；開設專案蘊含「可使用」（DOM-R62）；上線自動回填（DOM-Q13）；委派不附帶編輯能力、不得自授、`all_project_progress.read` 限 Admin、套用組合逐項驗權（DOM-R61～DOM-R63）；可指派角色白名單、不能改自己的角色、外部人員唯讀、取消同公司限制（DOM-R70）；停用與重新啟用流程（DOM-R67）；DOM-Q10～DOM-Q15 改已裁定；規格設計（非負責人裁定）：單一權限計算入口、`project.read` 等補登讀取碼、`project.created`／`project.updated`、授權來源標示、最後一位管理成員保護、專案模組不直接讀查核表（DOM-R35、DOM-R59、DOM-R60、DOM-R66、DOM-R69、DOM-R70） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 意圖變更跟進（負責人裁定，[#538 第 22、25 點](https://github.com/speko-tw/inspect-flow/issues/538)，2026-10-10）：外部協作人員標記、外部可用角色與寫入口檢查、改標記與改角色、紀錄身分快照、帳號到期與無專案的外部人員（DOM-R71～DOM-R75、DOM-AC67～DOM-AC72）；DOM-R20、DOM-R21 改寫為與新模型一致的最終內容；DOM-R70 白名單涵蓋移除與替換並以有效權限計算「持有管理成員權限」；DOM-R61、DOM-R62 被委派者可收回但不能授予 `all_project_progress.read`，`template.manage` 蘊含 `template.use`；DOM-R67 重新啟用含模組委派；`GET /me/projects` 只列具 `project.read` 的專案；角色 API 補 `is_external_allowed`；細節為規格設計（非負責人裁定） — [#538](https://github.com/speko-tw/inspect-flow/issues/538)
- 範圍變更（意圖變更跟進，負責人裁定，走標準路徑、未使用負責人直接指示的例外，[#559](https://github.com/speko-tw/inspect-flow/issues/559)）：`Project` 新增必填欄位 `company_role`（DOM-R76），預設承攬施工方、既有專案回填；DOM-R40、DOM-R43、專案管理 API 表與 DOM-AC31 同步，新增 DOM-AC73、DOM-AC74、專用錯誤碼 `project.company_role_reason_required`、唯讀端點 `GET /api/v1/project-company-roles`，待釐清新增 DOM-Q16（檢查人員身分快照與代登已由 `completion-validation` 落地，只留報表呈現待處理）。裁定留言：[六題裁定](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093033801)、[專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)、[最後一題](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093217072)；欄位名、列舉值、回填寫法、原因長度、確認框文字與錯誤碼為規格設計（非負責人裁定） — [#559](https://github.com/speko-tw/inspect-flow/issues/559)
- 規格澄清（規格設計，非負責人裁定，[#553](https://github.com/speko-tw/inspect-flow/issues/553)，PR #544 延後項）：DOM-R64、DOM-R20、DOM-AC60 建立者角色一律保留 `project.read`（實作前必修，否則建立者看不到自己開的專案），錯誤碼說明改「須保留三項」；DOM-R73、DOM-AC70 補內部改外部通過後也寫稽核；`GET /me/projects` 對 Admin 與 `has_project_access` 的對齊說明，並寫明每專案 `has_office_access` 依 AUT-R19 計有效權限 — [#553](https://github.com/speko-tw/inspect-flow/issues/553)
- 規格澄清（規格設計，非負責人裁定，[#553](https://github.com/speko-tw/inspect-flow/issues/553)，PR #563 第 1 輪審查）：DOM-AC50 的每專案 `has_office_access` 改依 AUT-R19 以有效權限計；DOM-R20、DOM-R64 依據欄註明「檢視專案」第三項為規格設計並引 07 圖 3 — [#553](https://github.com/speko-tw/inspect-flow/issues/553)
- 規格澄清（負責人指示，#105）：「其他實體（草稿）」改指向 `field-evidence` 與 `completion-validation` 的實體定義；不改凍結範圍與既有需求 — [負責人直接指示](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135)
- 規格澄清（[#542](https://github.com/speko-tw/inspect-flow/issues/542)）：intents 整併後，已裁定的 OQ／G 與被取代的 KD 引用改指新位置，開工門檻比對改列仍擋門檻的 G-07 與已併入決策的原門檻項目；只改引用與依據欄，不改需求、驗收條件與狀態；建立者角色三項下限（含 `project.read`）改引 KD-69，標為負責人裁定（2026-10-13） — [#542](https://github.com/speko-tw/inspect-flow/issues/542)

- 範圍變更（負責人指示，#515）：新增 User.appearance 三態欄位、預設與資料庫約束，單一 migration 回填與降升版驗收 DOM-AC77 — [負責人同意](https://github.com/speko-tw/inspect-flow/issues/515#issuecomment-6370968608)

- 範圍變更（負責人指示，#734）：角色 API 新增 `inactive_user_count`，`user_count` 維持總人數；不新增 migration，於 #735 同步落地。依[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/734#issuecomment-6385278650)及第二輪追加工作單。

- 規格澄清（#735、PR #740 審查）：補齊角色 API 欄位與 DOM-AC47；停用持有人採共用有效啟用條件的否定，包含到期但尚未寫回的外部帳號，總人數口徑不變。

- 範圍變更（負責人指示，#717）：新增來源項目 `is_active` 欄位 DOM-R79、DOM-AC78；細節為規格設計（非負責人裁定）。來源：[負責人指示（#717）](https://github.com/speko-tw/inspect-flow/issues/717)；[實作細節](https://github.com/speko-tw/inspect-flow/issues/717#issuecomment-6397735011)，細節為規格設計（非負責人裁定）。

- 範圍變更（負責人裁定，#534，2026-10-26）：#635 第 5 批的角色／公司管理路徑與確認依 ADM-R55／ADM-AC55；沿用 DOM-R32／R33／R55 及既有角色保護，不新增 DOM 編號 — [負責人裁定](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)。

- 範圍變更（負責人裁定，#534，2026-10-26）：`User` 管理 UI 依 ADM-R56／ADM-AC56 改用新增帳號獨立頁並於詳情承接結果；沿用既有欄位、API、授權與首次設定，不新增 DOM 編號 — [負責人裁定](https://github.com/speko-tw/inspect-flow/issues/534#issuecomment-6410354308)。

- 規格澄清（#728）：`GET /projects` 移除已結束的系統角色過渡描述；Admin、`all_project_progress.read` 或 `template.manage` 可列全部專案基本欄位，其他人回 403 並使用 `GET /me/projects`，不附帶專案詳情、成員或修改權限 — [#728](https://github.com/speko-tw/inspect-flow/issues/728)



- 範圍變更（負責人指示，2026-11-29，#873）：DOM-R48 放寬為可保存報告公司資料及 Logo，新增 DOM-R80～R82、DOM-AC79～AC81。欄位上限、影像限制、API 與交易處理為規格設計（非負責人裁定）。來源：[負責人指示 #873](https://github.com/speko-tw/inspect-flow/issues/873)。統一編號選填依[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264571526)；格式與不設唯一限制由協調者判斷；報告「本公司」來源留待 0.8.x。

- 範圍追加（負責人指示，2026-11-30，#873）：報告需要的公司資訊統一在公司頁設定，所有公司均有同一組選填欄位，新增英文名稱；報告依角色帶入、未填不印，報告流程留給 #108。欄位清單為協調者整理。[追加裁定](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264660671)。

- 範圍變更（負責人指示，2026-12-14，#1088）：公司承接工項改為 `Company.work_scope` 純文字；新 migration 依既有排序以「、」轉換舊關聯後移除兩張資料表，退役類別管理頁/API/服務與事件。新增 DOM-R91、DOM-AC91，更新 DOM-R88～R90、AC84～AC90、API 與錯誤碼契約；既有稽核資料維持 append-only，舊事件使用既有未知事件顯示「其他操作」。來源：[Issue #1088](https://github.com/speko-tw/inspect-flow/issues/1088)。

- 規格澄清（負責人裁定，2026-12-14，#1111）：承接工項 `work_scope` 是選填，不屬廠商必填資料。DOM-R88、DOM-AC88 與 `GET /companies/{id}/checks` 的缺漏路徑移除 `/work_scope`，廠商檢查與 `require_vendor_ready` 不因它回報缺漏；DOM-R90 的欄位與 DOM-R91 的儲存規則不變。依據：[#1088 留言](https://github.com/speko-tw/inspect-flow/issues/1088#issuecomment-7702731583)。

- 範圍變更（負責人指示，2026-12-13，#1034）：依 [#1023 負責人指示與暫定決議 1～5](https://github.com/speko-tw/inspect-flow/issues/1023#issuecomment-7656302400)，第一階段提前到 0.7.x。DOM-R48 新增選填廠商代碼（32 字元、不分大小寫全系統唯一、使用者填或匯入、系統不自動編）與 ERP 廠商代號（32 字元），並註明 KD-51 不限制廠商資料；DOM-R80 新增備註（2000 字元）、畫面標示「簡稱」「全名」與統編重複只提示；新增 DOM-R85（`CompanyContact`）、DOM-R88（加入專案作為廠商時才檢查必填，提供可重用檢查函式）、DOM-R89（API、授權與稽核）、DOM-R90（畫面），驗收 DOM-AC84～AC90。必填檢查的加入入口（`ProjectVendor`）與 Excel 匯入屬第二、三階段（0.8.x），不在本批。欄位上限、API 形狀、稽核事件與個資遮罩為規格設計與協調者判斷（非負責人裁定）。

### #1108 可逆生命週期 API（協調者判斷，可推翻）

本節是 DOM-R94 的實作細節，不改負責人裁定。刪除、移出及其後續裁定不在 #1108 範圍。

- `Project.lifecycle_state` 為 `ACTIVE`（進行中）、`CLOSED`（結案）、`ARCHIVED`（封存）；新增與既有資料預設 `ACTIVE`。`lifecycle_revision` 初值 0，生命週期每次成功轉換加 1；`archived_at` 只在封存時保存 UTC 時間，恢復即清空。
- `GET /projects/{project_id}/lifecycle` 供專案經理、跨專案管理者及 Admin 讀取狀態、版本、未完成任務數與成員數。跨專案管理權僅取得操作所需計數，不因此取得查核內容。
- `POST /projects/{project_id}/lifecycle` 本文為 `{state, expected_revision, reason}`。合法路徑為 `ACTIVE → CLOSED → ARCHIVED → CLOSED → ACTIVE`；兩種恢復均須去空白後 1～1000 字元的原因。人員管理與範本管理權不放行。
- 狀態變動與內容寫入共用專案交易鎖；提交時比較版本，重送或競爭回 409 `project.lifecycle_conflict`。非法轉換回 409 `project.invalid_transition`；缺恢復原因回 422 `project.restore_reason_required`，欄位為 `/reason`。
- 結案查核資料寫入回 409 `project.closed`；封存所有內容寫入回 409 `project.archived`。報告維持原角色與快照條件；封存期間保留讀取、下載。報告產製採分段提交，因此存在進行中的產製時暫拒封存，回 409 `project.generation_in_progress`，待既有產製或逾時復原完成再操作。
- 專案與會員專案清單帶 `lifecycle_state`；封存會員仍保留，不變更角色。登入的唯一專案判定排除封存，結案仍屬可進入的專案。清單預設不展開封存，可手動顯示。
- 管理總覽的統計口徑依 ADM-R57、R62 與 ADM-AC80、AC86：只排除封存專案，結案專案仍計入逾期計畫、逾期信、目前待開始／進行中工作量與完成率；明細與歷史查詢仍可查看。
- CLI OFFICE 重產同樣排除結案與封存專案；系統層帳號安全、退場與權限治理沿用既有規則，不由生命週期撤回登入安全能力。範本建議已複製成獨立審核資料後的退回／送審不改來源專案，沿用原規則。
- 恢復與內容修改預留 `cancel_pending_removal` 單一接點；#1109 尚無資料表，本切片不建立申請、移出或刪除功能，也不顯示刪除等待期。

稽核新增 `project.closed`、`project.archived`、`project.restored`，保存前後狀態與恢復原因；和狀態同交易提交，拒絕、版本衝突與回滾均不留下成功事件。公開事件目錄同步於 `release/audit-events.json`。

- 範圍變更（負責人指示，[#1244](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003973069)，2026-12-24）：新增外部身分帳號資料契約 DOM-R105～R112（R109、R110 審查後退場）、DOM-AC119～AC131（AC127 已退場）；DOM-R04 改為依逐欄來源決定可否人工修改（公司帳號有值的唯讀，其餘仍可編輯），原「外部帳號基本欄位任何人都不能改」不再適用；DOM-R09、DOM-R14 補綁定確認與公司登入上下文。逐欄來源表、綁定、刪除時清除外部識別為協調者判斷，可推翻。DOM-R99～R101 以內的編號屬 #1214（另一個 PR）。
