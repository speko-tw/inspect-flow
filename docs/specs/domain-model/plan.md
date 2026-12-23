# 領域模型（domain-model）：實作計畫

**規格**：[spec.md](spec.md)

計畫記錄「為什麼這樣拆」。實作中發現更好的拆法就直接更新本檔（屬於「計畫調整」）；進度看 issue，不在這裡打勾。

本計畫涵蓋 spec 標頭「凍結範圍」內的部分（DOM-R01～DOM-R36、DOM-R40～DOM-R55、DOM-R59～DOM-R75、DOM-AC01～DOM-AC50、DOM-AC55～DOM-AC72，已被取代或撤回的條目除外（DOM-R23、R71～R73、R86、R87 與 DOM-AC17、AC48、AC49、AC55～AC62、AC64～AC72、AC75 已撤回，現行驗收見 DOM-AC92～AC105）；DOM-R59～DOM-R75 由[兩層權限模型後續實作](#1073-固定角色及管理權分期實作)涵蓋；DOM-R76、DOM-AC73～DOM-AC74 由[本公司角色後續實作](#本公司角色後續實作)涵蓋）。T1～T8 是本次變更（[#259](https://github.com/speko-tw/inspect-flow/issues/259)）之前完成的任務，內容保持當時的樣子；本次變更對 `User`、`Company`、初始化的改寫，由[本次變更後續實作](#本次變更後續實作)的 B～H 接手。DOM-R22（稽核紀錄）的資料模型與驗收由 `audit-log` 規格定義（[#203](https://github.com/speko-tw/inspect-flow/issues/203)），本計畫不建稽核紀錄的資料表。會寫入權限與角色變更的入口集中在 T7，T7 等 `audit-log` T2（[#216](https://github.com/speko-tw/inspect-flow/issues/216)）建好稽核紀錄的寫入入口後才開工；其餘任務只建資料表、只做讀取，或依 DOM-R22 不寫稽核紀錄（T6 初始化）。`Project` 業務欄位（DOM-R40～DOM-R44）由 T8 負責，依 [KD-39](../../intents/03-decisions-and-stack.md#kd-39) 裁定（[#246](https://github.com/speko-tw/inspect-flow/issues/246)）從草稿轉為正式後才開工。其他實體在擴大凍結範圍後，再於同一份計畫補任務。

## 郵件系列銜接（#1208）

R1 契約同步：郵件模式只依 [PDP-R39](../pilot-deployment/spec.md#業務郵件底座12081209) 的 off／dry-run／on；登入頁旗標及不真寄提示由既有 profile 的 SUP-R33 白名單提供，不新增公開端點。所有臨時密碼均可直接改密碼後進系統，再驗 email；邀請未接受者可先加入專案；寄送／撤銷稽核在管理者 HTTP 交易，worker 不寫稽核。上述協調者細節為規格設計，非負責人裁定；驗收含 AUT-AC97～AC98。

DOM-R96～R98、DOM-AC110～AC112，由 #1210／#1212／#1213 分波承接 email 驗證欄位、邀請啟用及通知偏好；操作者入口須先支援經驗證的用途限定本人上下文，未登入不得退回 admin。

#1213 實作時，個人 `overdue_email_enabled` 另存 `user_mail_preferences`（無列＝預設允許、`user_id` 唯一），不新增 `User` 欄位，避免與 #1210 的 email 驗證欄位同時改同一個 model；全站開關為單例 `mail_notification_settings`（`singleton` 固定 true 並唯一，migration 建立一列）。這是規格設計，非負責人裁定。

依賴、Issue-to-AC 對照與共用檔案責任見 [郵件系列後續實作](../authentication/plan.md#郵件系列後續實作1208)。本次只改文件，新增／改寫郵件契約待 [#1208](https://github.com/speko-tw/inspect-flow/issues/1208) 的 PR 合併後作基準，不宣告已實作或已通過畫面原型關卡。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T1 | （本次變更後部分改寫，見[本次變更後續實作](#本次變更後續實作)；下列是當時完成的內容，不改寫歷史） `Company` 資料表：model 繼承 `database-foundation` 的共用基底（UUID 主鍵、建立與修改紀錄），`created_by`、`updated_by` 為不可空值、指向 `User` 的外鍵；`code` 唯一、`tax_id` 可空值且有值時唯一、`kind` 以 CHECK 約束限定 `internal`、`customer`、`parent_id` 自參照外鍵並以 CHECK 約束禁止指向自己；`code`、`name`、`tax_id` 依 DOM-R29 設長度上限，並在 model 寫入前檢查長度與格式（DOM-R31）；新增一支 migration | `backend/app/models/company.py`（新增）、`backend/app/models/__init__.py`（加一行 import，讓 `Company` 登記到 `Base.metadata`；檔案由 #59 建立）、`backend/alembic/versions/`（新增一支）、`backend/tests/db/test_company.py`（新增）、`backend/tests/db/test_narrow_business_number_lengths.py`（修改，檔案由 #140 建立：round-trip 測試的 downgrade 改用明確的 revision，本任務的 migration 成為 head 後，相對的 `"-1"` 就不再退到 #140 的 migration） | #59（`User` 資料表）；[DOM-Q7](spec.md#dom-q7) 裁定 | DOM-AC11、DOM-AC12、DOM-AC20 | #129 |
| T2 | （本次變更後部分改寫，見[本次變更後續實作](#本次變更後續實作)；下列是當時完成的內容，不改寫歷史） `User` 業務欄位：在 #59 建好的 `User` 資料表加上基本欄位（`company_id` 為不可空值、指向 `Company` 的外鍵）、聯絡與補充欄位、`is_admin`、`is_system`、外部身分預留欄位；`email` 不分大小寫的唯一約束（依 DOM-R02，採 `lower(email)` 的唯一索引，`email` 原樣存放、不另設正規化欄位；理由見[風險](#風險)）；`auth_source` 的 CHECK 約束、`external` 時外部欄位必填的 CHECK 約束、`external_source` 與 `external_id` 組合的唯一約束；`company_id` 與 `Company.created_by` 互相引用，外鍵設為可延後到提交時才檢查（見[風險](#風險)）；新增的字串欄位依 DOM-R28 設長度上限；DOM-R28 列出的所有欄位，含 #59 建立的 `employee_no`，都在 model 寫入前檢查長度，`email` 另檢查格式（DOM-R31），並有對應測試；`employee_no` 的欄位型別由 #140 的 migration 收緊（或依 #140 併入本任務的 migration）；新增一支 migration | `backend/app/models/user.py`（修改，檔案由 #59 建立）、`backend/alembic/versions/`（新增一支）、`backend/tests/db/test_user_fields.py`（新增）、`backend/tests/db/conftest.py`（修改：加共用的「同一交易建立帳號與公司」helper，T3、T4 沿用）、`backend/tests/db/test_user_project.py`、`backend/tests/db/test_auth_tables.py`、`backend/tests/db/test_company.py`、`backend/tests/db/test_narrow_business_number_lengths.py`（修改：`User` 新增必填欄位後，改用共用 helper 建立帳號；#140 的往返測試改為只往返到 `22bfdd8a72a4`，因為 head 的 `company_id` 沒有預設值，既有資料列無法跨越本任務的 migration 重建） | T1；[#140](https://github.com/speko-tw/inspect-flow/issues/140)（`employee_no` 收緊到 16；若本任務先動工，依 #140 併入本任務的 migration）；[DOM-Q2](spec.md#dom-q2)、[DOM-Q7](spec.md#dom-q7) 裁定 | DOM-AC01、DOM-AC02、DOM-AC03、DOM-AC07、DOM-AC19 | #130 |
| T3 | `Role`、`ProjectMember` 資料表：`Role` 與 `ProjectMember` 繼承共用基底；`Role` 的權限代碼存在子表（`role_id`、權限代碼，組合唯一，刪除 `Role` 時一併刪除）；`ProjectMember` 的 `project_id`、`user_id` 為不可空值外鍵、組合唯一；角色指派存在關聯表（`project_member_id`、`role_id`，組合唯一；刪除 `Role` 或 `ProjectMember` 時都由資料庫外鍵的 `ON DELETE CASCADE` 刪除指派，ORM 關聯設 `passive_deletes`，不由 ORM 自行刪除；成員可以沒有指派，DOM-R36）；權限代碼登記表 `PermissionCode`（比照 `ErrorCode` 的列舉；T3 建立時初始沒有成員，DOM-R35），model 寫入前拒絕未登記的代碼；`Role.name` 不分大小寫的唯一約束（依 DOM-R34，比照 T2 的 `email` 採 `lower(name)` 的唯一索引，`name` 原樣存放）；`Role.name` 與權限代碼依 DOM-R30 設長度上限，並在 model 寫入前檢查長度與權限代碼格式（DOM-R31）；新增一支 migration | `backend/app/permission_codes.py`（新增：登記表）、`backend/app/models/role.py`、`backend/app/models/project_member.py`（新增）、`backend/app/models/__init__.py`（加 import）、`backend/alembic/versions/`（新增一支）、`backend/tests/db/test_role_member.py`（新增）、`backend/tests/conftest.py`（新增：測試用登記表 fixture，T5、T7 沿用） | #59（`User`、`Project` 資料表） | DOM-AC18、DOM-AC21、DOM-AC24、DOM-AC25、DOM-AC27 | #131 |
| T4 | （本次變更後部分改寫，見[本次變更後續實作](#本次變更後續實作)；下列是當時完成的內容，不改寫歷史） 目前操作者與 `User`、`Company` 的 Service 層規則（不含權限變更）：取得目前操作者的單一入口（認證前回傳 `is_system` 的 `User`）；`Company` 新增與修改（填 `created_by`、`updated_by`，可改 `is_active`）、列出一個公司啟用中的人員與人數；`User` 新增入口（拒絕停用中的公司）與人工修改入口（外部帳號拒絕修改基本欄位、本系統帳號改公司時新公司須啟用中）。本任務不提供 `is_admin`、`is_active` 的修改，也不做授權檢查 | `backend/app/services/__init__.py`、`backend/app/services/operator.py`、`backend/app/services/companies.py`、`backend/app/services/users.py`（新增）、`backend/tests/services/__init__.py`、`backend/tests/services/conftest.py`、`backend/tests/services/test_users.py`、`backend/tests/services/test_companies.py`（新增）、`backend/tests/services/test_operator.py`（新增） | T2 | DOM-AC04、DOM-AC10、DOM-AC13、DOM-AC22、DOM-AC23 | #132 |
| T5 | （本次變更後補：「有修改能力」的判斷隨 DOM-R24 取消，該部分與 DOM-AC26 不再需要，有效權限與影響範圍的計算不變。）權限的唯讀計算：有效權限（從 `Role` 目前內容取聯集，非成員與沒有角色的成員為空集合）、角色影響範圍，以及角色是否「有修改能力」（任一代碼的動作不是 `read`，DOM-R24）。只讀取，不修改任何資料；測試資料直接以 ORM 建立與修改 | `backend/app/services/permissions.py`（新增）、`backend/tests/services/test_permissions.py`（新增） | T3、T4（`backend/app/services/` 套件由 T4 建立） | DOM-AC15、DOM-AC17、DOM-AC26 | #133 |
| T6 | （本次變更後部分改寫，見[本次變更後續實作](#本次變更後續實作)；下列是當時完成的內容，不改寫歷史；其中預建範本角色要求已由負責人裁定（#261，2026-09-29）取代） 初始化指令：互動式詢問本公司的 `code`、`name` 與兩個帳號的必填基本欄位，也接受測試用的非互動輸入（例如從標準輸入讀取），但原始碼不含任何預設值；在同一個交易裡建立本公司、內建 `admin`（UUID 在寫入前由應用端產生，`created_by`、`updated_by` 指向自己）、個人帳號與三個範本角色（不含任何權限代碼，DOM-R11）；不寫稽核紀錄（DOM-R22）；已有 `is_system` 帳號時不寫入並回報已初始化；在 `Makefile` 加一個執行入口 | `backend/app/cli/__init__.py`、`backend/app/cli/init_system.py`（新增）、`Makefile`（加一個 target）、`backend/tests/cli/__init__.py`（新增）、`backend/tests/cli/test_init_system.py`（新增） | T2、T3 | DOM-AC08、DOM-AC09 | #134 |
| T7 | （本次變更後補：`is_admin` 的指派與收回開放給具 Admin 權限的人、保護內建 `admin`，見 DOM-R51；帳號名稱修改與公司連結變更也走寫入入口並寫稽核，由 E 接手。）權限與角色的寫入入口：`User` 的 `is_admin`、`is_active` 修改（內建帳號保護、最後一個 Admin 保護）；`Role` 新增、改名、修改權限內容（更新修改紀錄）、刪除（連同指派）；替 `ProjectMember` 指派與移除 `Role`；把人移出專案（刪除 `ProjectMember`，DOM-R36）。`Role`、角色指派、移出專案與 `is_admin` 的每一次成功變更，都依 DOM-R22 寫稽核紀錄；`is_active` 的修改不在 DOM-R22 的事件範圍內，不寫 | `backend/app/services/users.py`（加入口，檔案由 T4 建立）、`backend/app/services/roles.py`、`backend/app/services/project_members.py`（新增）、`backend/tests/services/test_users.py`（加案例）、`backend/tests/services/test_roles.py`、`backend/tests/services/test_project_members.py`（新增） | T3、T4；`audit-log` T2（寫入入口，[#216](https://github.com/speko-tw/inspect-flow/issues/216)；DOM-R22 由 `audit-log` 驗收） | DOM-AC05、DOM-AC06、DOM-AC14、DOM-AC16 | #135 |
| T8 | `Project` 業務欄位（依 [KD-39](../../intents/03-decisions-and-stack.md#kd-39) 裁定，[KD-39](../../intents/03-decisions-and-stack.md#kd-39)，DOM-R40～DOM-R44 從草稿轉正式）：`project.py` 加上必填欄位 `name`、`client_name`、`site_location`（不可空值），選填欄位 `planned_start_date`、`planned_completion_date`；三個新字串欄位依 DOM-R44 設長度上限，並在 model 寫入前檢查長度（DOM-R31 的兩層模式，比照既有 `project_code` 的 `BoundedString` 寫法）；新增依 `project_code` 查出既有 `Project` 的 Service 層唯讀介面（DOM-R42，供建立或修改時的重複警告，本任務不做警告畫面）。與 `database-foundation` T5（拿掉 `project_code` 唯一約束，同一個 issue）合併為同一個 PR，兩者的變更合併成同一支 migration | `backend/app/models/project.py`（修改，檔案由 #59 建立；本任務與 `database-foundation` T5 一起改）、`backend/alembic/versions/`（新增一支，與 T5 共用）、`backend/app/services/projects.py`（新增：依 `project_code` 查詢的唯讀介面）、`backend/tests/db/test_user_project.py`（修改：新增業務欄位與長度的斷言）、`backend/tests/services/test_projects.py`（新增）；既有 Project 建立資料需補齊必填欄位：`backend/tests/auth/test_access.py`、`backend/tests/db/test_narrow_business_number_lengths.py`、`backend/tests/db/test_project_code_length.py`、`backend/tests/db/test_role_member.py`、`backend/tests/services/test_permissions.py`、`backend/tests/services/test_project_members.py`、`backend/tests/services/test_roles.py`；`backend/tests/services/test_audit.py` 改為檢查單一 head，避免新增 migration 後的固定 revision 假設 | #59（`Project` 共通結構）；`database-foundation` T5（同一個 PR，[#247](https://github.com/speko-tw/inspect-flow/issues/247)） | DOM-AC28、DOM-AC29、DOM-AC30、DOM-AC31、DOM-AC32 | #247 |
| T9 | 0.2.x Project 與 ProjectMember 管理 API：專案列表、取得、新增、修改與重複 `project_code` 警告；成員加入、以完整集合指派角色、移出、稽核與 AUT-R19／R20／R22 存取規則；登記 `project_member.manage` | `backend/app/api/v1/projects.py`（新增）；`backend/app/api/errors.py`、`backend/app/permission_codes.py`、`backend/app/main.py`、`backend/app/services/projects.py`、`backend/app/services/project_members.py`；`backend/tests/api/test_projects.py`（新增）、`backend/tests/services/test_projects.py`、`backend/tests/services/test_project_members.py`、`backend/tests/db/test_role_member.py`、`backend/tests/db/test_management_error_constraints.py`、`backend/tests/contract/test_route_access.py`、`backend/tests/conftest.py`；本規格的專案管理 API 介面段與本計畫 | T3（#131）、T4（#132）、T7（#135）、T8（#247）、`audit-log` T2（#216）；依 AUT-R19、AUT-R20、AUT-R22 | DOM-AC15、DOM-AC18、DOM-AC27、DOM-AC28、DOM-AC29、DOM-AC30、DOM-AC31、DOM-AC32、DOM-AC42 | [#275](https://github.com/speko-tw/inspect-flow/issues/275) |
| T10 | 0.2.x #277：專案成員列表 API 與前端專案與成員管理頁。後端新增 `GET /api/v1/projects/{project_id}/members`（權限同其他成員端點，供管理頁顯示現有成員）；前端 admin 的專案列表、新增、編輯（`project_code` 重複時顯示警告但仍儲存），專案成員頁列出成員、從使用者清單加入（排除內建 admin、停用中與已加入者）、勾選角色、調整角色、移出（確認）；錯誤碼對應訊息；使用 T9 的專案與成員 API 與角色 API | 後端（只新增成員列表）：`backend/app/api/v1/projects.py`、`backend/app/services/project_members.py`、`backend/tests/api/test_projects.py`、`backend/tests/contract/test_route_access.py`；前端：`frontend/src/admin/projects/`（新增：`api.ts`、`ProjectsPage.tsx`、`ProjectDetailPage.tsx`、`ProjectsAdmin.test.tsx`）、共用檔只新增條目：`frontend/src/admin/api.ts`、`frontend/src/admin/AdminPage.tsx`；本規格的專案管理 API 介面段與本計畫 | T9（#275）、角色管理 API（#274）、前端管理頁基礎（#265） | 沒有新增 AC；前端呈現並沿用 DOM-AC15、DOM-AC27、DOM-AC30 的既有行為，成員列表端點與前端以新增測試驗證 | [#277](https://github.com/speko-tw/inspect-flow/issues/277) |
| T11 | 移除專案列表與成員列表的逐筆查詢；重複專案代號以批次計數判斷，成員關聯資料批次取得；以查詢數測試守住兩條列表路徑 | `backend/app/api/v1/projects.py`、`backend/tests/api/test_projects.py`、本計畫 | T9（#275）、T10（#277） | DOM-AC30；成員列表沿用 T10 介面，另以查詢數測試驗證 | [#299](https://github.com/speko-tw/inspect-flow/issues/299) |

- 每個任務一個 PR 就能完成，並能單獨驗收。
- 每個任務至少對應一條 AC；DOM-AC01～DOM-AC32 每條都被一個任務涵蓋。本次變更後，已被取代的 AC 由新條目接手，DOM-AC33～DOM-AC46 由[本次變更後續實作](#本次變更後續實作)涵蓋。
- T1～T8 與 B～H 的 issue 編號依各該計畫建立；T9 對應已建立的 [#275](https://github.com/speko-tw/inspect-flow/issues/275)，T10 對應 [#277](https://github.com/speko-tw/inspect-flow/issues/277)，T11 對應 [#299](https://github.com/speko-tw/inspect-flow/issues/299)。新開任務 issue 時，若依賴的裁定尚未完成，issue 標 `blocked` 並寫明原因。
- **與 `database-foundation` T4（#59）的分工**：本計畫假設 #59 只建 `User`、`Project` 的共通結構（UUID 主鍵、業務編號、建立與修改紀錄），`User` 業務欄位由本計畫 T2 以另一支 migration 加上。這樣 #59 不必跨兩份規格，也不必等 `Project` 的 [KD-39](../../intents/03-decisions-and-stack.md#kd-39)。`database-foundation` 計畫 T4 目前寫「業務欄位依 `domain-model` 已凍結的定義」，要不要改成這個分工由負責人決定；若改，屬 `database-foundation` 的計畫調整，在 #59 的 PR 內更新。若負責人決定 #59 一起建 `User` 業務欄位，T2 併入 #59，T1 改為 #59 的前置任務（`company_id` 要指向 `Company`），而 `Company.created_by` 指向 `User` 的外鍵要由 T1 之後的 migration 補上。
- 本規格其餘實體仍是草稿，凍結範圍的任務全部合併後，規格仍是「部分凍結」，不改為「已完成」。

## 本次變更後續實作

依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）。本次是範圍變更（帳號名稱、公司改為可選、`Company` 只留名稱與啟用狀態、初始化改為只建系統資料、內建 `admin` 不屬於公司），對應的實作由下列任務接手；每個任務一個 PR，先開 issue 再動工。T1～T8 已完成的部分不重做，B 在既有資料表上以新的 migration 修改。

| 任務 | 內容 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|
| B | 模型與 migration：`User` 加 `username`（小寫存放、格式與保留字檢查、唯一）、`company_id` 改可空值、`department`、`location`、`employee_no` 在沒有公司時必須為空值、`employee_no` 同公司內唯一、`name_en` 選填、內建 `admin` 欄位限制；`Company` 移除 `code`、`tax_id`、`kind`、`parent_id`，`name` 存放前去前後空白且不分大小寫唯一；既有資料回填帳號名稱、清空內建 `admin` 的公司與姓名 | 本計畫 T1～T8；`database-foundation` DBF-R12、DBF-R13 的改寫 | DOM-AC33、DOM-AC34、DOM-AC36、DOM-AC37、DOM-AC39、DOM-AC40、DOM-AC45 | [#260](https://github.com/speko-tw/inspect-flow/issues/260) |
| C | 初始化與首次設定 API：初始化指令改為只建內建 `admin`，不預建角色（`make init`）；重跑規則（登入碼與網頁流程由 `authentication` 定義；本任務不建立使用者的端點） | B | DOM-AC43、DOM-AC44 | [#261](https://github.com/speko-tw/inspect-flow/issues/261) |
| D | 帳號名稱或 email 登入（`authentication` AUT-R05、AUT-R06；本規格只提供 `username` 欄位與唯一性） | B | （`authentication` 驗收） | [#262](https://github.com/speko-tw/inspect-flow/issues/262) |
| E | 使用者與公司 API：帳號名稱的修改權限與稽核、換公司或解除連結時清空並寫稽核、`is_admin` 指派與收回、沒有公司的人加入專案、公司列表／新增／改名／停用；首次設定成功後 `admin` 已登入，以新增使用者 API 建立第一個使用者，`created_by`、`updated_by` 為內建 `admin` | B、C | DOM-AC35、DOM-AC38、DOM-AC41、DOM-AC42、DOM-AC46 | [#263](https://github.com/speko-tw/inspect-flow/issues/263) |
| F | 前端登入與首次設定頁；驗收涵蓋「設定密碼 → 新增第一個使用者」整段流程（呼叫 E 的 API）；一般管理頁屬 G | C、D、E | （`authentication` 驗收） | [#264](https://github.com/speko-tw/inspect-flow/issues/264) |
| G | 前端管理頁（簡便版：使用者與公司的列表、新增、修改、停用、連結或解除公司） | E | （前端驗收） | [#265](https://github.com/speko-tw/inspect-flow/issues/265) |
| H | 端到端驗收：從 `make init` 到首次設定、登入、新增使用者與公司的完整流程 | C～G | 上列各 AC 的端到端串接 | [#266](https://github.com/speko-tw/inspect-flow/issues/266) |
| I | 角色管理 API：Admin 專用的角色列表、單筆、建立、修改、刪除與權限代碼清單；沿用 T7 的 Service 寫入入口及 audit-log 寫入入口，依 AUT-R20 檢查 Admin，包含游標排序與錯誤碼契約 | T3、T7、`authentication` 的 Admin 驗證（AUT-R20）；`audit-log` T2 已由 T7 依賴 | DOM-AC47～DOM-AC49 | [#274](https://github.com/speko-tw/inspect-flow/issues/274) |
| J | 角色管理頁（簡便版）：Admin 的角色列表、新增、改名、改權限、刪除；權限勾選區用權限代碼清單；修改與刪除前顯示影響範圍並確認（PR-18）；為此角色回應加 `user_count`、`project_count`（DOM-R55 範圍變更，負責人裁定：[#276 留言](https://github.com/speko-tw/inspect-flow/issues/276#issuecomment-5932231697)） | I、G（沿用其管理頁版面與 API 慣例） | DOM-AC47（`user_count`、`project_count`）；其餘為前端驗收 | [#276](https://github.com/speko-tw/inspect-flow/issues/276) |
| K | 我的專案 API 與我的工作台：後端新增 `GET /api/v1/me/projects`（需登入、不分頁，只回目前使用者參與的專案與自己的角色名稱，沒有角色時為空陣列）；前端 `/field` 改為「我的工作台」，顯示我的資料、我的公司、參與的專案與角色，保留變更密碼與登出，admin 另有「進入管理頁」連結（`/auth/me` 增加公司欄位屬 `authentication` 的任務 I）；範圍變更（負責人指示，#290） | T3（`Role`、`ProjectMember`）、T9（#275，專案資料與 `ProjectMember` 查詢慣例）；`authentication` 任務 I（`/auth/me` 的公司欄位） | DOM-AC50；其餘為前端驗收 | [#290](https://github.com/speko-tw/inspect-flow/issues/290) |

角色管理 API（I）的改動檔案：`backend/app/api/v1/roles.py`、`backend/app/main.py`（註冊 router）、`backend/app/api/errors.py`（錯誤碼）、`backend/app/models/role.py`（權限代碼驗證例外）、`backend/tests/api/test_roles_api.py`；驗證執行 `make check`。

角色管理頁（J）的改動檔案：`frontend/src/admin/roles/api.ts`、`frontend/src/admin/roles/RolesPage.tsx`、`frontend/src/admin/roles/RolesPage.test.tsx`（均新增）、`frontend/src/admin/AdminPage.tsx`（只加導覽連結與路由）；後端為影響範圍補欄位：`backend/app/api/v1/roles.py`、`backend/app/services/roles.py`（只新增查詢）、`backend/tests/api/test_roles_api.py`；驗證執行 `make check`。

我的工作台（K）的改動檔案：後端 `backend/app/api/v1/me.py`（新增）、`backend/app/main.py`（只加一行 router 註冊）、`backend/tests/api/test_me.py`（新增）、`backend/tests/contract/test_route_access.py`（只新增一個測試）；前端 `frontend/src/field/api.ts`、`frontend/src/field/FieldPage.test.tsx`（均新增）、`frontend/src/field/FieldPage.tsx`（改寫）、`frontend/src/styles.css`（只新增 `table.key-value`）；頁面標題由 `Field` 改為「我的工作台」，因此既有測試的標題斷言一併更新：`frontend/src/App.test.tsx`、`frontend/src/App.navigation.test.tsx`、`frontend/src/auth/RequireAuth.test.tsx`（只改斷言文字）；本規格的「我的專案 API」介面段、DOM-AC50 與本計畫；驗證執行 `make check`。

- 簡便版的管理功能屬 0.2.x（E 的 API、G 的頁面）；搜尋、分頁、批次等進階功能仍屬 `admin-dashboard`（[#107](https://github.com/speko-tw/inspect-flow/issues/107)）。
- B 與 E 都改 `backend/app/services/users.py`、`backend/app/services/companies.py` 與 migration 鏈，不同波；C 改初始化指令與 `Makefile`，與 E 檔案不重疊，B 完成後可並行。
- 這些任務的檔案清單，開 issue 時依當時的程式碼盤點，不在這裡預先寫死。

## #1073 固定角色及管理權分期實作

依 #1089 分片交付，P1 導覽不等待 P3 授權。角色遷移採已裁定映射；僅自建角色、無角色及其他無唯一映射資料逐筆待決（負責人）。P2 可先落地人員／公司模型與管理權資料結構，P3 再切換授權，P4 最後處理專案生命週期。

| 切片 | 實際任務 | 改動範圍與保留契約 | 依賴 | 對應規格／AC |
|---|---|---|---|---|
| P1 | 導覽名稱與入口相容 | 只調整名稱及導覽；沿用當前授權與 API，不能宣稱四角色已生效 | 可與 P2、P3 並行 | #1089 v0.7.4；ADM／UDS 導覽 AC |
| P2 | 人員與公司單頁資料 | 保留 User、Company、CompanyContact 原欄位約束、FK、長度、唯一性、稽核與 API 回應；新增三項管理權資料接點；CompanyContact 不可登入；承接工項純文字且可清空。ProjectCompany 公司刪除引用依 DOM-R75／R84／R93 | #1088；P1 可並行，不依賴 P3 | DOM-R46～R52、R85～R90；DOM-AC84～90；ADM P2 AC |
| P3 | 固定角色與授權切換 | 保留 ProjectMember 非空 FK、唯一約束及原非授權資料行為；四角色單一指派、逐層包含；保留已裁定遷移映射；三管理權與專案內容隔離；建立專案必指定經理、專案修改工程師以上、成員管理經理/Admin、Admin 專屬管理操作；同步 auth/me 與 me/projects。候選資格查核人員以上，不能推出候選可操作指派 | P2 資料模型；#1071；身份映射只有未知項待決；auth/admin UI 可並行準備 | DOM-R19～R27、R34～R36、R59～R70；DOM-AC14～27、47、50；AUT R18～22、51、54；對應 AC |
| P4 | 專案封存、恢復與刪除 | 實作 Project 生命周期、Report 筆數摘要、經理/跨專案管理/Admin 恢復及原因；不改 Plan／Task 歷史資料契約；ProjectCompany FK/revision/稽核與公司刪除引用依 DOM-R75／R84／R93；門檻依 #922 協調者判斷，可推翻；僅非 Admin 候選是否放寬待負責人決定 | P3 授權切換；state-machines、audit-log、report-delivery | DOM-R94、R74、R75、R84；DOM-AC83；相關 lifecycle AC |

**非授權契約檢查點**：所有階段沿用 baseline 的 API 路徑、參數、排序／分頁、回應資料、錯誤狀態、資料庫非空／FK／唯一約束、revision CAS、同交易及既有狀態語意；變更只限本表列出的授權或政策。Proof 歷史保留原文，不代表本輪產品 AC 已實作。

## 本公司角色後續實作

依據：負責人裁定（[#559 六題裁定](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093033801)、[#559 專家審視後修正](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093171971)、[#559 最後一題](https://github.com/speko-tw/inspect-flow/issues/559#issuecomment-6093217072)，2026-10-10；衝突處以修正為準），意圖見 [KD-51](../../intents/03-decisions-and-stack.md#kd-51)。本次是範圍變更；規格合併後才開任務，先開 issue 再動工，檔案清單開 issue 時依當時程式碼盤點。

| 任務 | 內容 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|
| R | `Project.company_role`：新增不可空欄位與程式內角色／檢查層級登記表；一支 migration 新增欄位並把既有專案回填 `contractor`（回填寫字面值、不 import app 內的登記表或 model，只新增欄位與更新資料、不重建資料表）；登記表在 model 寫入前檢查（比照 DOM-R35）；唯讀端點 `GET /api/v1/project-company-roles`（需登入）、專案新增與修改 API 帶 `company_role` 與 `company_role_change_reason`、改角色需填原因、專用錯誤碼；`project.created`／`project.updated` 寫入前後值與原因（事件目錄欄位由 `audit-log` T8 登記）；過渡期只有 Admin 能修改，`project.update` 持有者隨任務 N 生效 | `audit-log` T6、T8；修改權限依任務 N | DOM-AC73、DOM-AC74 | [#559](https://github.com/speko-tw/inspect-flow/issues/559) |

R 新增一支 migration；與其他新增 migration 的任務不同波（共用 migration 鏈規則見 [README](../README.md#parallel)）。畫面（開案欄位、專案頁顯示、改角色確認框）由 `admin-dashboard` 任務 T18 承接；workflow summary 的 `project` 物件加 `company_role` 由 `inspection-planning` 任務 T11 承接。

## 角色與人員併發寫入

| 任務 | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| PostgreSQL 鎖定順序 | （歷史任務，已完成；對應的 DOM-R72、DOM-R73 已於 #1071 撤回，不再新增實作）依 DOM-R72、DOM-R73，角色指派、角色限制修改、外部協作標記轉換與建立者角色更新都先依 Role UUID 升冪鎖角色，再依 User UUID 升冪鎖人員並重讀判斷；SQLite 的列鎖為 no-op，既有行為不變。以 PostgreSQL T1/T2 併發測試驗證互斥寫入，另測過期 ORM 人員物件不會繞過外部角色限制 | `backend/app/services/module_permissions.py`、`backend/app/services/roles.py`、`backend/app/services/users.py`、`backend/tests/db/test_role_user_lock_order.py`（新增）、`backend/tests/services/test_module_permissions.py` | DOM-R72、DOM-R73 | DOM-AC68～DOM-AC70 | #621 |

## 並行分組

依「改動的檔案」與「依賴」分波；同一波內的任務檔案不重疊，也互不依賴。

- 第 1 波：T1（依賴 #59）。
- 第 2 波：T2（依賴 T1 的 `Company`）、T3（依賴 #59）。T2 改 `user.py`，T3 改 `role.py`、`project_member.py`、`models/__init__.py`，檔案不重疊，但都新增 migration。T3 排在 T1 之後，是因為兩者都要改 `backend/app/models/__init__.py`。
- 第 3 波：T4（依賴 T2）、T6（依賴 T2、T3）；T4 改 `backend/app/services/`，T6 改 `backend/app/cli/`、`Makefile`，檔案不重疊。
- 第 4 波：T5（依賴 T3、T4）。
- 第 5 波：T7（依賴 T3、T4 與 `audit-log` T2 [#216](https://github.com/speko-tw/inspect-flow/issues/216)；改 T4 建立的 `users.py`，因此排在 T4 之後）。
- 第 6 波：T8（依賴 #59；與 `database-foundation` T5 合併為同一個 PR，不依賴本計畫其他任務，可與前面幾波併行，這裡排在最後只是文件順序）。
- 第 7 波：I（依賴 T3、T7 與 `authentication` 的 Admin 驗證；只改 API、註冊、錯誤碼與 API 測試，不與 E 的使用者／公司 API 檔案重疊）。

碰到[共用檔案](../README.md#parallel)的地方：

- Alembic migration 鏈：T1、T2、T3 各新增一支，每個 PR 最多一支。T2、T3 同一波並行，後合併的一方先 rebase，並把 `down_revision` 改接到最新 head，不留多個 head。驗證特定 migration 的 upgrade／downgrade 往返時，downgrade **應**指定該 migration 的上一個 revision，不用相對的 `"-1"`：之後有新 migration 疊上去，`"-1"` 只會退掉最新的那一支，測試仍會通過，卻不再驗證原本的 migration。T8 與 `database-foundation` T5 合併為同一個 PR，兩者的變更（拿掉 `project_code` 唯一約束、加 `Project` 業務欄位）合併成同一支 migration，接在當時的最新 head 之後。
- `backend/app/models/__init__.py`：`backend/alembic/env.py` 只 import `app.models`，新 model 要在這個檔案 import 才會進入 `Base.metadata`。T1、T3 都要改，所以不同波；T1、T3 的測試都要斷言 upgrade head 後新資料表存在，確認註冊沒有漏掉。
- `backend/pyproject.toml`：T6 實作時發現 `[tool.uv] package = false` 會讓 `uv sync` 略過安裝 `[project.scripts]` 入口（`uv sync` 印出「Skipping installation of entry points」），因此改為計畫調整：T6 不改 `pyproject.toml`，`Makefile` 的 `init` target 改用 `uv run --locked python -m app.cli.init_system` 直接執行模組，不新增指令入口、不動依賴與 lockfile；若之後要新增依賴，仍改為先開獨立任務。
- `Makefile`：只有 T6 加一個 target。
- `backend/app/main.py`：本計畫不改；Service 層由之後的功能規格在 API 層取用。

## Issue #624 維護者決定（2026-10-16）

- 外部協作標記任一方向轉換均要求明確確認；缺確認用 `user.external_confirmation_required` 與 details，資格不合格維持 `user.external_not_qualified`。
- `grant_module_delegation` 拒絕 Admin target，沿用模組權限的授權錯誤；前端目前無標記轉換呼叫處。
- 依據：維護者決定（#624，2026-10-16）。

## 風險

- **`User.company_id` 與 `Company.created_by` 互相引用**（本次變更後不再成立：`company_id` 改為可空值，內建 `admin` 不屬於任何公司，初始化也不建公司，`Company.created_by` 之後永遠指向已存在的人員；B 的 migration 可一併移除「可延後檢查」的外鍵設定，是否移除由 B 決定；下列是當時的風險紀錄）：兩者都不可空值，初始化時不論先寫哪張表，當下都會違反外鍵。降低方式：T2 把 `User.company_id` 設為 `DEFERRABLE INITIALLY DEFERRED`（SQLite 與 PostgreSQL 都支援），`Company.created_by` 維持立即檢查，不改 T1 的資料表與共用的建立及修改紀錄欄位。因此同一個交易的寫入順序是：先寫帳號（`company_id` 指向由應用端預先產生 UUID、尚未寫入的公司），再寫公司（`created_by` 指向該帳號），外鍵在提交時才檢查。T6 照這個順序寫入；T2 的測試要包含這個情境，以及提交時公司仍不存在會被拒絕的反向情境，並由 `database-foundation` T3 的 CI 在 PostgreSQL 上補驗。
- **`email` 不分大小寫的唯一約束**：採 `lower(email)` 的唯一索引，SQLite 與 PostgreSQL 都支援運算式索引，而且唯一性由資料庫保證，任何寫入路徑都擋得下。不採正規化欄位，因為以 Core `update()` 只改 `email` 時，正規化欄位可能沒有同步更新，唯一性就出現漏洞。已知差異：SQLite 的 `lower()` 只轉換 ASCII 字母，PostgreSQL 依資料庫語系也會轉換非 ASCII 字母，所以只差非 ASCII 大小寫的兩個 email，在 SQLite 會被當成不同；DOM-AC02 只用 ASCII，兩種資料庫結果一致。T3 的 `Role.name`（DOM-R34）用同樣做法，差異相同；DOM-AC24 也只用 ASCII。負責人已接受這個差異，正式環境的 PostgreSQL 不受影響，不改用正規化欄位（[PR #205 裁定](https://github.com/speko-tw/inspect-flow/pull/205#issuecomment-5851795833)，2026-09-27）。
- **對既有資料表加不可空值欄位**：SQLite 的 `ALTER TABLE ADD COLUMN` 不能直接加沒有預設值的不可空值欄位，也不能事後加外鍵與 CHECK 約束。T2 的 migration 用 Alembic 的 batch 模式重建資料表；因為這時 `User` 資料表還沒有正式資料，重建不需要資料轉換。
- **內建 `admin` 的自我參照**：`created_by` 要在同一筆 INSERT 裡指向自己，主鍵必須在寫入前由應用端產生（同 `database-foundation` 計畫的風險段）。T6 照這個方式建立 `admin`；C 改寫初始化後仍是這個做法。
- **既有資料回填帳號名稱（B）**：DOM-R54 的回填規則沒有涵蓋 `email` 前段不合格式、既有公司名稱重複的情況，見 [DOM-Q9](spec.md#dom-q9) 的第 3 點。降低方式：B 在計畫階段先提出處理做法並附驗證，再動工；目前專案還在開發前期，正式資料很少；負責人已確認由 B 的計畫提出做法（DOM-Q9）。
- **清空欄位與稽核要同一次修改完成（B、E）**：換公司或解除連結時，清空 `department`、`location`、`employee_no` 與稽核紀錄必須在同一個交易內，否則會出現「公司已換、舊部門還在」的中間狀態。降低方式：E 只提供單一入口做這件事，並用 DOM-AC38 驗收；資料庫另以 CHECK 保證沒有公司就不能有這三個欄位（B）。
- **裁定未完成就開工**：T1～T3 的唯一約束與預設值依 DOM-Q2～DOM-Q7（欄位長度與格式已由 DOM-Q1 裁定，見 DOM-R28～DOM-R31）。任一裁定未完成時，對應任務標 `blocked`；不要先用猜的長度或預設值建表，事後改約束要多一支 migration。
- **權限代碼由功能規格登記**：DOM-R35 要求各功能規格登記所需代碼；目前 `project_member.manage` 已由 #275 登記。T3 讓 model 的檢查經由單一查詢函式讀取登記表，通用註冊／拒絕規則的測試以 fixture 暫時換成含 `report.read` 等代碼的測試用列舉（做法同 API-AC10 的測試專用列舉）；T5、T7 的測試沿用同一個 fixture。
- **Service 層規則被繞過**：DOM-R04、DOM-R06、DOM-R07 的保護只在 Service 層，直接用 ORM 寫入可以繞過。T4 的模組說明寫明修改 `User` 必須經 Service 層；之後的 API 規格只能呼叫 Service 層，這一點由 [PR-01](../../intents/02-principles.md#pr-01) 與 Backend 分層約束。
- **T8 跨兩份規格、合併為同一個 PR**：`database-foundation` T5 拿掉唯一約束、T8 加業務欄位，兩者改同一張 `projects` 資料表，若分成兩個 PR 會產生兩支互相依賴的 migration、也難以各自單獨驗收 DBF-AC10（允許重複）與 DOM-AC28～DOM-AC32（新欄位）。降低方式：兩個 task issue 都指向 [#247](https://github.com/speko-tw/inspect-flow/issues/247)、在同一個分支與 PR 一起實作，PR 說明同時列出兩份規格的規格影響與驗收條件。
- **`name`、`client_name`、`site_location` 的長度是本規格推導的暫定值**：intents 沒有明文，DOM-R44 依 `Company.name`（DOM-R29，128）與既有欄位慣例訂出 128、128、256。降低方式：欄位型別集中在 `_PROJECT_XXX_MAX_LENGTH` 這類單一常數（比照既有 `project_code` 的 `_PROJECT_CODE_MAX_LENGTH` 寫法），之後負責人若裁定不同長度，只改常數並新增一支 migration。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| DOM-AC01 | **已被取代**（由 DOM-AC33 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗證的必填欄位與預設值改由 DOM-AC33 驗收。 |
| DOM-AC02 | `backend/tests/db/test_user_fields.py`：已停用帳號的 email 原樣與只差大小寫各寫入一次，斷言都是 `IntegrityError`，且不分大小寫相同的 `User` 仍只有一筆、`User` 總筆數與寫入前相同；另寫入一筆大小寫混合的 email，重新查詢後斷言字串逐字相同；`make check` |
| DOM-AC03 | `backend/tests/db/test_user_fields.py`：依 AC 列出的六種寫入，斷言前兩種成功、後四種 `IntegrityError`；`make check` |
| DOM-AC04 | `backend/tests/services/test_users.py`：呼叫人工修改入口，斷言外部帳號的基本欄位被拒絕且值不變、聯絡欄位成功；`make check` |
| DOM-AC05 | `backend/tests/services/test_users.py`（T7）：對 `is_system` 帳號停用與取消 Admin，斷言被拒絕且資料不變；`make check`；本次變更後的前置資料與操作者（內建 `admin` 加另一位 Admin，本人與他人各試一次）依 DOM-AC05 更新 |
| DOM-AC06 | `backend/tests/services/test_users.py`（T7）：只有一位 Admin 時取消與停用都被拒絕；新增第二位後取消成功；`make check` |
| DOM-AC07 | #1077：業務刪除的永久退場與零引用實體刪除、姓名快照／個資清除／憑證撤銷／FK保留／失敗回滾；既有直接 SQL DELETE 的 FK 防護測試仍可保留，但不能單獨當新版業務刪除驗收通過 |
| DOM-AC08 | **已被取代**（由 DOM-AC43 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗證（互動輸入公司與兩個帳號）隨初始化改寫作廢。 |
| DOM-AC09 | **已被取代**（由 DOM-AC44 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗證的重跑規則改由 DOM-AC44 驗收。 |
| DOM-AC10 | `backend/tests/services/test_companies.py`：初始化後以 Service 層新增與修改 `Company`，斷言 `created_by`、`updated_by` 等於 `admin` 的 UUID；`make check` |
| DOM-AC11 | **已被取代**（由 DOM-AC36 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。原驗證的 `code`、`tax_id`、`kind`、`parent_id` 隨欄位移除。 |
| DOM-AC12 | **已被取代**（由 DOM-AC36 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。`parent_id` 已移除。 |
| DOM-AC13 | **已被取代**（由 DOM-AC38 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。公司類型已移除，換公司與解除連結改由 DOM-AC38 驗收。 |
| DOM-AC14 | `backend/tests/services/test_roles.py`（T7）：inspector 檢查 `Role` 資料表、重複代碼斷言 `IntegrityError`，再以可控時間斷言改名與新增代碼後的修改紀錄；`make check` |
| DOM-AC15 | `backend/tests/services/test_permissions.py`（T5）：依 AC 建立資料，斷言兩個專案與沒有角色的成員 V 的有效權限集合，修改 R1 後再斷言一次，並以 inspector 確認 `ProjectMember` 相關資料表沒有權限代碼欄位；`make check` |
| DOM-AC16 | `backend/tests/services/test_roles.py`（T7）：刪除 R1 後斷言成員仍在、R1 的指派為零、R2 的指派仍在；`make check` |
| DOM-AC17 | `backend/tests/services/test_permissions.py`（T5）：斷言兩個角色的影響範圍數字；`make check` |
| DOM-AC18 | `backend/tests/db/test_role_member.py`：inspector 檢查資料表；依 AC 的寫入斷言 `IntegrityError` 或成功；`make check` |
| DOM-AC19 | `backend/tests/db/test_user_fields.py`（T2）：inspector 斷言各字串欄位的長度；以 ORM 寫入恰為上限的值斷言成功，逐欄超過上限與 `email` 格式不符斷言被拒絕且筆數不變；再以 ORM 修改既有資料為無效值，斷言被拒絕且資料不變；`make check`，PostgreSQL 由 `database-foundation` T3 的 CI 補驗 |
| DOM-AC20 | **已被取代**（由 DOM-AC37 取代，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。`code`、`tax_id` 已移除，`name` 的長度改由 DOM-AC37 驗收。 |
| DOM-AC21 | `backend/tests/db/test_role_member.py`（T3）：同 DOM-AC19 的做法，涵蓋 `Role.name` 的長度與權限代碼的長度及格式；`make check`，PostgreSQL 由 CI 補驗 |
| DOM-AC22 | `backend/tests/services/test_users.py`：以 Service 層對停用中的公司分別嘗試新增 `User`、把本系統帳號的 `company_id` 改過去，斷言都被拒絕且資料不變；改其他欄位、改到啟用中的公司斷言成功；`make check`；本次變更後，換公司同時清空 `department`（DOM-R47）的斷言一併補上 |
| DOM-AC23 | `backend/tests/services/test_companies.py`：列出一個公司啟用中的人員與人數，斷言名單與人數；透過 Service 層停用該公司後，斷言旗下 `User` 的 `is_active`、`company_id` 都不變；`make check` |
| DOM-AC24 | `backend/tests/db/test_role_member.py`（T3）：以 ORM 依 AC 新增與改名，斷言前兩次新增與改名都是 `IntegrityError`、筆數與資料不變，第三次讀回的 `name` 逐字相同；`make check`，PostgreSQL 由 CI 補驗 |
| DOM-AC25 | `backend/tests/db/test_role_member.py`（T3）：以測試用登記表 fixture 登記 `report.read`，依 AC 新增與修改，斷言未登記的代碼被拒絕、筆數與資料不變；`make check` |
| DOM-AC26 | **已被取代**（已取消，沒有取代條目，[#259](https://github.com/speko-tw/inspect-flow/issues/259)）。「有修改能力」的判斷隨 DOM-R24 取消。 |
| DOM-AC27 | `backend/tests/db/test_role_member.py`（T3）：依 AC 建立資料，以 Core 的 `delete()` 直接對資料表刪除 M1（不經 ORM 關聯），斷言 M3 存在、M1 的指派為零、R1、R2 與 M2 的指派仍在，證明指派由資料庫外鍵連帶刪除；`make check`，PostgreSQL 由 CI 補驗 |
| DOM-AC28 | `backend/tests/db/test_user_project.py`（T8）：inspector 檢查新欄位不可空值；新增只含必填業務欄位的 `Project`，再逐一省略必填欄位斷言 `IntegrityError` 且筆數不變；`make check` |
| DOM-AC29 | `backend/tests/db/test_user_project.py`（T8）：分別新增不含與含兩個日期欄位的 `Project`，斷言前者為空值、後者等於輸入值；`make check` |
| DOM-AC30 | `backend/tests/services/test_projects.py`（T8）：新增兩筆相同 `project_code` 的 `Project`，斷言都成功、UUID 不同；呼叫查詢介面，斷言回傳這兩筆；`make check` |
| DOM-AC31 | `backend/tests/db/test_user_project.py`（T8）：inspector 列出 `Project` 資料表欄位，斷言只有共通結構加 DOM-R40、DOM-R41 的欄位；新增後立即查詢成功；`make check` |
| DOM-AC32 | `backend/tests/db/test_user_project.py`（T8）：同 DOM-AC19／DOM-AC20 的做法，涵蓋 `project_code`、`name`、`client_name`、`site_location` 的長度；`make check`，PostgreSQL 由 `database-foundation` T3 的 CI 補驗 |
| DOM-AC33 | `backend/tests/db/test_user_fields.py`（B）：upgrade head 後，以 inspector 檢查欄位與可空性（`email`、`name_zh` 可空，並確認 CHECK 存在）；內建帳號無 email 與姓名可建立；只含必填欄位的一般 `User` 斷言預設值；逐一省略 `username`、`email`、`name_zh` 斷言一般帳號 `IntegrityError`；`make check` |
| DOM-AC34 | `backend/tests/db/test_user_fields.py`（B）：邊界長度、各種不合格式與保留字、大小寫重複（含已停用帳號）逐項斷言，讀回小寫；`make check` |
| DOM-AC35 | `backend/tests/services/test_users.py`（E）：Admin 與非 Admin 各改一次、外部帳號人工修改被拒絕；`make check` |
| DOM-AC36 | `backend/tests/db/test_company.py`（B）：inspector 檢查欄位已移除；名稱重複、大小寫不同、前後空白、與已停用公司同名逐項斷言；`make check`，PostgreSQL 由 CI 補驗 |
| DOM-AC37 | `backend/tests/db/test_company.py`（B）：128 與 129 個字元的新增與改名；`make check`，PostgreSQL 由 CI 補驗 |
| DOM-AC38 | `backend/tests/services/test_users.py`（E）與 `backend/tests/db/test_user_fields.py`（B）：沒有公司寫入三個欄位被拒絕；換公司、解除連結清空並確認產生稽核紀錄；`make check` |
| DOM-AC39 | `backend/tests/db/test_user_fields.py`（B）：同公司重複工號被拒絕、跨公司相同與沒有公司的人不受限；`make check`，PostgreSQL 由 CI 補驗 |
| DOM-AC40 | `backend/tests/db/test_user_fields.py`（B）：依 AC 列出的五種寫入逐項斷言被拒絕；`make check` |
| DOM-AC41 | `backend/tests/services/test_users.py`（E）：Admin 指派與收回他人成功並有稽核紀錄，收回內建 `admin` 被拒絕；`make check` |
| DOM-AC42 | `backend/tests/services/test_permissions.py`（B 或 E）：沒有公司的人加入專案、換公司與停用公司後有效權限不變；`make check` |
| DOM-AC43 | `backend/tests/cli/test_init_system.py`（C）：不提供輸入執行指令，逐欄斷言內建 `admin`、零筆公司與角色及沒有稽核紀錄；讓產生首次登入碼中途失敗，斷言整批不生效；`make check`，PostgreSQL 由 CI 補驗 |
| DOM-AC44 | `backend/tests/cli/test_init_system.py`（C）：兩種狀態各重跑一次，斷言資料不變、已設密碼者被拒絕；`make check` |
| DOM-AC45 | `backend/tests/db/test_migration_backfill.py`（B）：建立舊結構資料庫與資料、執行 upgrade head，斷言回填與欄位移除；`make check` |
| DOM-AC46 | `backend/tests/api/`（E）：以首次登入碼完成首次設定後，用登入狀態呼叫新增使用者 API 建立第一個使用者，斷言 `created_by`、`updated_by` 是內建 `admin`；`make check` |
| DOM-AC47～DOM-AC49 | `backend/tests/api/test_roles_api.py`（I）：驗證 Admin 角色 CRUD、一般與未登入者對所有角色端點皆被拒絕、錯誤碼、稽核、cursor 與權限代碼清單；`make check` |
| DOM-AC47（`user_count`、`project_count`） | `backend/tests/api/test_roles_api.py`（J）：三筆成員指派分屬兩個專案、其中一人跨兩專案持有同一角色，斷言單筆、列表與修改回應皆為 2 位不重複使用者、2 個專案，無人持有的角色為 0、0；前端 `frontend/src/admin/roles/RolesPage.test.tsx` 斷言修改與刪除前顯示影響範圍（同一人跨兩專案只算 1 位使用者）並確認；`make check` |
| DOM-AC50 | `backend/tests/api/test_me.py`（K）：兩個使用者、三個專案與各自的角色，斷言只回自己的專案與自己的角色名稱、沒有角色為空陣列、Admin 沒參與專案時為空陣列、未登入 401；`backend/tests/contract/test_route_access.py` 斷言該路由宣告為需登入；`frontend/src/field/FieldPage.test.tsx`；`make check` |

## 考慮過但沒採用的做法

- **`Company`、`User` 業務欄位與 `Role`、`ProjectMember` 一次建表**：少兩個 PR，但一個 PR 會同時處理四個實體、互相引用的外鍵與初始化問題，審查範圍太大；而且每個 PR 最多一支 migration，合在一起只能寫成一支很大的 migration。
- **`Company.created_by` 允許空值，避開互相引用**：最簡單，但違反 #54 的裁定（所有資料的 `created_by` 都有值）。
- **把權限代碼存成 `Role` 上的一個 JSON 欄位**：少一張子表，但資料庫無法保證同一角色內不重複，SQLite 與 PostgreSQL 的 JSON 查詢方式也不同，違反 [PR-03](../../intents/02-principles.md#pr-03) 盡量不依賴資料庫專屬功能的方向。
- **把有效權限預先存到 `ProjectMember`**：查詢較快，但修改角色時要同步更新所有持有者，違反 DOM-R26「修改角色立即影響所有持有者」的簡單語意；等效能出現問題再評估快取。
- **範本角色用資料 migration 建立**：migration 在每個環境都會跑，但原裁定曾要求範本角色以內建 `admin` 為 `created_by`；負責人裁定（#261，2026-09-29）已取消預建角色，因此不適用。

## #515 本人外觀偏好

依負責人直接指示的範圍變更（[負責人同意](https://github.com/speko-tw/inspect-flow/issues/515#issuecomment-6370968608)），同一 PR 同步規格與實作：AUT-R55／DOM-R78；API 使用 PATCH `/auth/me`，資料增加一支接最新 head 的 migration。驗收 AUT-AC80～82、DOM-AC77、UDS-AC04／08／14，測試涵蓋 SQLite／PostgreSQL、跨裝置登入、本人限制、失敗回復與首次繪製快取。不改臨時密碼允許清單、不新增稽核事件。

## #734 第二輪角色持有人數

#735 於既有角色分組查詢加入已停用持有人不重複計數，角色列表／單筆／寫入回應一律帶 `inactive_user_count`；總人數與影響範圍口徑保留。驗證跨專案同一停用者只算一次、無持有人為零，並涵蓋列表／單筆／改名回應；不新增 migration。


### PR #740 第一輪審查修正（#735）

角色 API 停用統計納入到期未寫回帳號，API 檔案以 SQLite 與明確選用 PostgreSQL 雙路實跑。

## #717 專案項目啟用旗標

DOM-R79、DOM-AC78 由 inspection-planning #717 實作；一支 migration 附加 is_active，既有項目 true，驗證 SQLite／PostgreSQL 非空、預設與保留關聯的升降版。

## #717 第 1 輪審查修正

依負責人工作單修正既有停用範圍的規格澄清與驗收：錯誤優先序、啟用同名優先、摘要只計啟用項目、選單重載裁除、草稿停用標示、兩個存為範本入口過濾、錯誤聚焦，以及 PostgreSQL 雙連線鎖等待。不新增或重用 R／AC 編號；仍為規格設計（非負責人裁定），沿用 #717 的負責人指示範圍。

## #635 第 5 批管理 UI

依據：負責人裁定（#534，2026-10-26）。公司與角色管理 UI 的路由分工依 ADM-R55／ADM-AC55；沿用 DOM-R32／R33／R55 與既有 API。角色影響範圍與公司啟停用、使用者選取及原子批次操作維持原規則；前端路由／欄位錯誤測試及真後端 Chrome 流程驗收，不新增 schema、migration 或 DOM 編號。

## #635 第 6 批帳號 UI 路由同步

一般新增帳號精靈與建立成功的詳情結果依 admin-dashboard ADM-R56／ADM-AC56 及其計畫驗收。本計畫只同步 `User` 的 UI 入口說明，不改資料模型、API、欄位約束、首次設定或現有帳號詳情的原地操作；與 #756 的 Company／Role 區段分開。


## 公司報告資料與 Logo（#873）

負責人 2026-11-29 直接指示，於同一 PR 更新規格與實作（[來源](https://github.com/speko-tw/inspect-flow/issues/873)）。沿用公司 Admin 權限、現有表單與共用 Storage，不做報告產出或報告角色與實際公司的對應流程。新增獨立報告資料／Logo 區塊，屬既有公司詳情的選填欄位擴充，不新增操作流程或重大改版。

1. `Company` 與可逆 migration 加可空欄位；API 提供 `GET/PATCH /companies/{id}/report-profile`、`PUT/GET/DELETE /companies/{id}/logo`。Logo PUT 使用 `multipart/form-data` 上傳名為 `file` 的圖片，服務層依內容驗證與正規化；不改既有清單／改名 API。
2. 報告資料 service 一次驗完才寫入；Logo 更換自行完成提交，失敗清理新鍵，成功後清理舊鍵；沿用照片設定根目錄，孤兒盤點加入公司鍵；事件目錄同步 audit-log；同步 KD-23、glossary 及 admin-dashboard ADM-R55 的公司欄位描述。
3. 公司詳情沿用頁內表單、危險操作確認、未存導覽保護、共用 token；錯誤依後端欄位位置定位，未知位置保留一般錯誤。
4. DOM-AC79 由 tests/db/test_company.py 在 SQLite／CI PostgreSQL 跑 migration；AC80／81 由真實 API、服務失敗與備份根目錄還原測試，加前端元件與真後端瀏覽器走查。整體 `make check`。

統一編號依[追加裁定](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264571526)選填加入；8 位 ASCII 數字、不設唯一限制是協調者判斷，非負責人裁定。Logo／文字由使用單位自行設定，測試僅示範資料與產生的圖片。報告依角色帶入對應公司的方向已定；實際對應流程、帶入與表單覆寫由 0.8.x #108 落地。

報告用公司資料依[第二次追加指示](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264660671)補上英文名稱（256 字元），公司頁分基本資料、聯絡資料與 Logo，白話說明未填不印；所有公司共用同一組欄位，報告角色對應與產出留給 #108。


本任務改動路徑：

- 規格與意圖：`docs/specs/domain-model/spec.md`、本計畫、`docs/intents/03-decisions-and-stack.md`、`docs/intents/04-glossary.md`、`docs/specs/admin-dashboard/spec.md`、`docs/specs/audit-log/spec.md`。
- 後端：`backend/app/models/company.py`、`backend/app/services/company_profile.py`、`backend/app/services/audit.py`、`backend/app/api/v1/companies.py`、`backend/app/cli/check_evidence_storage.py`、單一新增 migration `backend/alembic/versions/c873a1b2c3d4_company_report_profile.py`。
- 前端：`frontend/src/admin/CompaniesPage.tsx`、`frontend/src/admin/CompanyReportProfile.tsx`、`frontend/src/admin/company-report-profile.css`。
- 驗收：`backend/tests/api/test_company_profile.py`、`backend/tests/db/test_company.py`、`backend/tests/db/conftest.py`（舊 schema 的公司資料僅用當時欄位與 UUID 型別，現行 head 仍檢查完整 schema）、`backend/tests/db/test_account_redesign_migration.py`（DOM-R80 之後更新 head 欄位等值）、`frontend/src/admin/CompanyReportProfile.test.tsx`、`frontend/src/admin/AdminPage.test.tsx`（共用讀取 fixture）、`frontend/src/admin/ManagementRoutes.test.tsx`（補上公司報告資料讀取成功回應，讓重試失敗測試聚焦於公司 API）。真實瀏覽器、截圖與 log 留於 repo 外。


## #778 查核逾期

依據：[負責人裁定（#778，2026-10-29）](https://github.com/speko-tw/inspect-flow/issues/778)；意圖 KD-74，於本任務同一 PR 同步規格與實作。

| 工作 | 範圍與依賴 | 驗收 |
|---|---|---|
| 日期資料 | InspectionPlan 新增可空 DATE；migration 接最新 main head，升降版不重建父表或影響 Task／Snapshot；合併前 main 新增 migration 時調整 down_revision | DOM-AC82 |
| 設定與稽核 | 計畫 create／patch／read；沿用建立與管理權限、封存守門、同交易單一稽核入口；日期清空與 no-op | IP-AC30、ALG-AC32 |
| 主管總覽 | 查核模組提供受限投影與固定數量批次查詢，主管只讀；日期採 Asia/Taipei，未派出阻止完成；分頁與完整範圍計數 | ADM-AC57～ADM-AC59 |
| 前端 | 沿用既有計畫表單加選填日期與離頁保護；總覽獨立區塊，展開明細與分頁／重試；日期前後值白話稽核 | IP-AC31、ADM-AC59、ALG-AC32 |

以 API／service／migration／前端測試驗收，補真瀏覽器 1280px／360px 淺深色視覺檢查，執行完整 make check。未設定 PostgreSQL 時列 SKIPPED，不冒充實跑。責任檔案為兩個 planning／dashboard model-service-router、單一新 migration、planning／dashboard 前端、稽核標籤與其測試；其他同時進行中的規格與 CMV-* 編號不修改。本次同步 #893 後保留 main 的公司資料編號，預定查完日使用 DOM-R83／DOM-AC82；需求與驗收內容不變。

本工作單完整檔案責任見 [inspection-planning 的 #778 檔案清單](../inspection-planning/plan.md#issue-778-files)，各規格只修改本單所需條目。


## 專案相關公司（#917）

依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)定稿 DOM-R84／DOM-AC83，待本 PR 人工審查合併後實作。ProjectCompany 只保存專案選填公司關係；不改 ProjectMember 授權，不以 client_name 比對公司。Report 的來源順位、逐欄覆寫與快照由 report-delivery T7-A（#904）承接。

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| PC1 | ProjectCompany／ProjectCompanySet model、單一可逆 migration、GET/PUT、候選與授權、revision CAS 及同交易稽核 | backend 的 project_companies model／service／router、必要註冊、單一 Alembic migration 及 model／service／API／migration tests | 本 PR 合併；#873 公司資料 | DOM-AC83 | #922 |

專案設定頁由 admin-dashboard T25（#923）獨立承接，依賴 PC1；#904 等 PC1 與設定頁完成後接續。後端、UI、Report 檔案責任互斥，不同波修改共用 router／API client。PC1 以 SQLite／PostgreSQL migration、唯一鍵、固定角色與專案 scope gate、停用候選、空集合、並行更新及失敗回滾驗收，執行 make check；未實跑項明列。


## 公司廠商基本資料、聯絡窗口與承接工項（#1034、#1088）

| 任務 | 內容 | 改動檔案 | 依賴 | 對應驗收 |
|---|---|---|---|---|
| V1 | `Company` 新增 `vendor_code`／`erp_vendor_code`／`remarks`；`CompanyContact`；原始工項類別模型與關聯由 #1034 建立、#1088 以後續 migration 轉換並移除 | `backend/app/models/company.py`、`company_contact.py`、原始 migration（不修改）及 #1088 單一新 migration | #1034 migration | DOM-AC84、AC91 |
| V2 | 服務、API、稽核：`vendor-profile`（含 `work_scope`）、`contacts`、`checks`；保留 `check_vendor_requirements`（承接工項選填，不列入缺漏，#1111）；移除類別 CRUD、公司關聯子資源及類別稽核事件 | `backend/app/services/company_vendor.py`、`audit.py`、`backend/app/api/v1/company_vendor.py`、移除類別 router 註冊與相關錯誤碼 | V1 | DOM-AC85、AC88、AC89、AC91 |
| V3 | 前端：公司基本資料區加入承接工項 textarea 並隨基本資料儲存；移除工項類別頁、選單入口、路由、元件、樣式與舊事件標籤 | `frontend/src/admin/` 公司詳情相關檔案、`audit-log/auditLabels.ts`、`terms.ts` | V2 | DOM-AC90、AC91 |

驗證：SQLite migration 覆蓋有關聯與空關聯兩種情境，檢查排序、頓號回填、無關聯為 null、兩張舊表消失，downgrade 恢復結構且不反向重建文字；API、公司詳情、稽核及退役頁面測試；完整 `make check`。PostgreSQL migration 若無環境只標 SKIPPED。

## 承接工項純文字欄位（#1088）

依負責人 2026-12-14 指示，同一 PR 更新規格與實作。V1 新增 nullable `Company.work_scope`（SQL `Text`，無額外字數上限），沿用 `vendor-profile` GET/PATCH 和公司基本資料儲存流程；省略保留、null／空字串／純空白清空為 null，外側 trim、內部原樣。V2 以既有 `sort_order`（null 最後）、`sort_order`、`code` 順序把已關聯名稱以「、」串接回填，然後刪除 join/category 表；無關聯回填 null。Downgrade 恢復兩表結構、索引與約束，但不從純文字反向重建對應。公司必填檢查保留原時機，承接工項後經[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/1088#issuecomment-7702731583)為選填，缺漏檢查不列 `/work_scope`，實作由 #1111 修正。

責任檔案集中在公司 model/service/router、單一新 Alembic migration、公司 API/DB migration tests、CompanyBasics／CompanyDetail、移除工項類別專用頁/API/服務與測試、audit registry/labels、詞彙表及 `terms.ts`。不修改 #1034 舊 migration，不碰 ProjectCompany／#922 或權限服務。migration 基線 main 完整 SHA `0f8c8d5be9ec652fd1a14756d576c833c587641e`、Alembic revision `b1034c0a1d2e`；#1087、#922 也新增 migration，合併時須接當時最新 head 並重驗。

## #1071 公司與人員生命週期（v0.7.5／P2）

依 [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)，本節是現行實作接點，不以早期歷史計畫的「User 不刪除」或舊 Company RESTRICT 作為業務拒絕。程式由 #1077 承接；同一 migration 鏈、reports model／service 等共用檔案須錯開責任，不改寫既有 migration。P2 不以整套 P3 角色切換或 R5 報告上線為前置；但唯一 PM 交接保護不能略過，前 P3 相容識別依已裁映射及技術設計，不能猜測未定資料。

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T12 | P2 公司／人員生命週期：deleted_at、歷史引用標記、個資清除與佔位值、User CHECK／唯一性、公司名稱代碼保留、FK／CAS與報告資料；盤點舊資料並保留可追溯姓名，不自動合併或偽造歷史 | User／Company model-service-API、認證清理、單一新 migration、API／service／SQLite／PostgreSQL tests；必要報告 FK 接點 | 本次規格人工審查合併；#1077與#922／#923／#904必要接點協調 | DOM-AC07、AC83、AC98～AC105；RPT-AC29 | #1077 |

實作時須跑所屬 API／service／migration、真後端契約與權限測試，驗失敗全回滾、並行引用、歷史姓名／報告不變、名錄排除及無法復活；本次僅更新規格，以上產品驗收一律 NOT_RUN。

## #1200 權限轉換唯讀預覽（#1083 前置）

依 #1200／#1083 的協調者工作單，本項只交付確認材料，不執行轉換或新增稽核事件，不代負責人裁定個別映射。

| 工作 | 責任檔案 | 驗收 |
|---|---|---|
| 純函式重建舊有效授權、固定角色映射與未決分類；CLI 在同一唯讀快照輸出 Markdown／JSON | `backend/app/services/permission_conversion.py`、`backend/app/cli/permission_preview.py`、`backend/app/cli/__main__.py` | DOM-R19～R22、R25～R26；ALG-R35 的影響清單前置；每條映射及分類的測試、雙資料庫全表列數與內容雜湊不變、重跑一致 |
| 共用唯讀驗收與維運說明 | `backend/tests/services/test_permission_conversion.py`、`backend/tests/permission_conversion_fixtures.py`、`backend/tests/cli/test_permission_preview.py`、`backend/tests/cli/permission_preview_support.py`、`backend/tests/db/test_permission_preview.py`、`backend/tests/contract/test_permission_service_boundaries.py`、`docs/deployment/permission-preview.md`、本段 | `make check`、既有 PostgreSQL 測試入口；實際轉換及負責人確認留給 #1083 |

## #1083 權限正式轉換（P3 切換）

依 #1083／#1071 已裁定映射與 ALG-R35，在 #1200 的唯讀預覽之上新增正式轉換指令；仍只新增資料、不改寫既有稽核與舊制資料表，不重新裁定個別映射。

| 工作 | 責任檔案 | 驗收 |
|---|---|---|
| 預覽加「要你決定」欄與管理權兩種來源說明；`decisions-template` 輸出待填決定檔 | `backend/app/cli/permission_preview.py`、`backend/app/services/permission_conversion.py` | 每個待確認項目都有問句；說明同段寫清「映射來的跨專案管理」與「未自動授予的可開專案」 |
| 決定檔解析與寫入計畫（純計算，`digest` 為寫入內容的 sha256）；已刪除帳號不套用管理權映射 | `backend/app/services/permission_conversion.py` | 格式錯誤一次列完；未決定者列出且 apply 拒絕；`none`（維持無角色）與 `null`（未決定）分開 |
| `permission-apply`：dry-run（預設）與 `--apply --confirm-backup --expect-digest`；單一交易、寫入不重複（已有轉換紀錄時預設拒絕重跑，須 `--allow-rerun`）、提交前後逐帳號比對、提交後不一致以結束碼 3 要求還原 | `backend/app/cli/permission_apply.py`、`backend/app/cli/__main__.py` | dry-run 與 apply 計畫一致；全表指紋只有 `project_members`、`users`、`audit_logs` 變動；提交前比對失敗或中途失敗全回滾；已有轉換紀錄時重跑被拒；已刪除帳號不自動映射；SQLite 與 PostgreSQL 皆通過 |
| 稽核事件 `user.permission_migrated`（ALG-R35）：每位實際轉換的人員一筆，同次共用 `conversion_id` | `backend/app/services/audit.py`、`frontend/src/admin/audit-log/`（標籤、契約清單、欄位顯示） | 事件目錄與前端標籤契約一致；轉換前的稽核列內容與筆數不變，新增筆數＝實際轉換人數 |
| 責任邊界與維運說明 | `backend/tests/contract/test_permission_service_boundaries.py`、`docs/deployment/permission-cutover.md`、`docs/deployment/permission-preview.md`、`docs/deployment/pilot-install.md` 第 5 節 | 靜態確認 apply 不用原始 SQL（僅 SQLite 取寫入鎖）、不碰操作紀錄表與舊制資料表；文件列出隔離區演練 → 負責人確認 → 備份 → apply → 比對 |

測試：`backend/tests/services/test_permission_conversion_apply.py`（純計算）、`backend/tests/cli/test_permission_apply.py` 與 `backend/tests/db/test_permission_apply.py`（共用 `backend/tests/cli/permission_apply_support.py`，後者隨 `make check-postgres` 在 PostgreSQL 執行）。

範圍外：實際正式資料的轉換與負責人確認清單（等負責人確認後執行）；舊制資料表與外部協作欄位的移除（切換穩定後另開 migration）。

### PC1／#922 與 #923 整合交付

依 #922 最新留言，以同一 PR 交付後端、設定頁、公司刪除預覽、引用追蹤與驗收。GET 為查閱人員以上／Admin，PUT 與候選為工程師以上／Admin；三管理權不另授內容權。以上屬協調者判斷，可推翻。公司退場與差異保存依已定 DOM-R84／R93，不再列待決。候選範圍集中於 `candidate_scope`，非 Admin 暫維持既有關係及本人公司。#770 共用 helper 尚未落地，本次條件式 UPDATE 驗 revision，另以專案無值異動 UPDATE 序列化首次建集合，並測兩請求競爭。migration 接已合併的專案生命週期 head b1108a1e0001；兩張新表為空，首次真變更建立修訂列。公司引用 trigger 覆蓋 Core 批次寫入，並驗回滾及升降版。專案範圍 PUT 及 `replace_company_set` 已接專案生命週期共用交易守門，結案可改、封存不可改；不處理 #904 報告映射。

PC1 的必要共用測試接點含固定路由／權限完整盤點、現行 schema revision 的 fixture 清單，以及發版 metadata：郵件 0.7.6 契約固定驗已發布 tag；0.7.7 另以 v0.7.6 為基線驗兩張專案公司新空表的明確筆數；只驗這兩張在新表清單內，不寫死新表總數，同版另有新表時不必連動修改。
### #1108 可逆生命週期交付與盤點

P4 的結案／封存／恢復由 #1108 單一前後端 PR 承接，不包含 #1109 移出或刪除。共用交易守門掛入應用的專案／計畫／任務／照片／結果／報告 router；串流本文或影像排隊後的照片與更正 service 必須重新守門。報告檔案由報告切片獨占，不修改其業務流程；前端報告唯讀由整合工作補入。

PostgreSQL 的內容寫入取得共用交易 advisory lock，生命週期轉換獨占同一把專案鎖，取得鎖後重讀狀態；既有項目／任務／照片維持原本細粒度鎖序，不能在其前方加入專案列排他鎖。SQLite 沿用 no-op UPDATE 取得交易寫鎖。雙資料庫驗收均保留，PostgreSQL 另證明內容並行、雙向等待及相同版本僅一筆轉換稽核。

`backend/tests/api/project_write_routes.json` 是全部已掛載寫入端點足跡，明列全域入口與專案寫入政策；新增任何寫入路由（即使改用新的 ID 參數名稱）都會因足跡不符而失敗，必須先明確分類；測試從實際應用列舉方法與路徑，新增端點需更新盤點且含共用守門，並逐一發送結案／封存請求驗證拒絕。全域樣板 router 與尚未掛載的歷史 report_selection／report_templates API 不屬目前專案寫入入口；若日後掛載專案報告寫入，須納入守門與盤點。CLI 盤點含 OFFICE 重產；其他備份、完整性檢查、初始化及權限轉換維持既有系統維運邊界。

驗收涵蓋 migration 回填及約束、固定角色／管理權矩陣、合法／非法轉換、恢復原因、獨立連線競爭、同交易稽核、每條寫入拒絕、結案報告放行至既有規則、唯讀讀取、落點與封存篩選，以及真實後端 Chrome 流程。未實跑項目於 PR 明列。
