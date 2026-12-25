# 稽核紀錄（audit-log）：實作計畫

**規格**：[spec.md](spec.md)

計畫記錄「為什麼這樣拆」。實作中發現更好的拆法就直接更新本檔（屬於「計畫調整」）；進度看 issue，不在這裡打勾。

## 郵件系列銜接（#1208）

R1 契約同步：郵件模式只依 [PDP-R39](../pilot-deployment/spec.md#業務郵件底座12081209) 的 off／dry-run／on；登入頁旗標及不真寄提示由既有 profile 的 SUP-R33 白名單提供，不新增公開端點。所有臨時密碼均可直接改密碼後進系統，再驗 email；邀請未接受者可先加入專案；寄送／撤銷稽核在管理者 HTTP 交易，worker 不寫稽核。上述協調者細節為規格設計，非負責人裁定；驗收含 AUT-AC97～AC98。

ALG-R39～R40、ALG-AC42～AC43，配合 #1210 共用本人上下文、#966 密碼重設、#1212 邀請事件；交易及 token 消耗與事件同時驗收，不以靜態事件目錄代替整合測試。

依賴、Issue-to-AC 對照與共用檔案責任見 [郵件系列後續實作](../authentication/plan.md#郵件系列後續實作1208)。本次只改文件，新增／改寫郵件契約待 [#1208](https://github.com/speko-tw/inspect-flow/issues/1208) 的 PR 合併後作基準，不宣告已實作或已通過畫面原型關卡。

## 任務

T1～T8 與下列早期切片記錄各自當時的已完成工作；現行授權事件以 P2／P3／P4 T9 及 ALG-R25～R28、R35 為準。舊事件目錄供歷史紀錄讀取、標籤與篩選，不再作為現行機制新增事件。

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T1 | `AuditLog` 資料表與「只能新增」的保護：model 用 `Base` 加 `id`、`created_at`、`created_by`，不繼承 `TimestampedBase`（它帶 `updated_at`）；`before`、`after` 用 `sa.JSON`；`entity_id` 用 `Uuid`、不設外鍵；在 SQLAlchemy 的 `before_cursor_execute` 事件統一攔截：送往資料庫的 SQL 若是對 `audit_logs` 的 `UPDATE` 或 `DELETE` 就拋錯，ORM、Core、`text()` 都走這一層，一處就涵蓋（掛在 `Engine` 類別上，測試自建的 engine 也適用）；新增一支 migration | `backend/app/models/audit_log.py`（新增）、`backend/app/models/__init__.py`（加一行 import）、`backend/alembic/versions/`（新增一支）、`backend/tests/db/test_audit_log.py`（新增） | — | ALG-AC01、ALG-AC02、ALG-AC03 | #215 |
| T2 | 寫入入口與事件目錄：單一入口從 `get_current_operator` 取操作者、從 `app.db.clock` 取時間；事件目錄登記第一批六種事件與 `authentication` 的兩種事件（`user.password_set`、`user.locked`）及宣告欄位；支援「系統事件」（操作者固定為內建 `admin`）與「每次都寫」兩個標記；拒絕未登記代碼、未宣告欄位、前後相同的修改；把 UUID 轉字串、集合排序 | `backend/app/services/audit.py`（新增）、`backend/tests/services/test_audit.py`（新增）、`backend/tests/db/test_audit_events.py`（新增，ALG-AC07 要在 PostgreSQL 上跑） | T1 | ALG-AC04、ALG-AC05、ALG-AC06、ALG-AC07、ALG-AC09、ALG-AC10、ALG-AC12 | #216 |
| T3 | 初始化指令不寫稽核紀錄的測試 | `backend/tests/cli/test_init_system_audit.py`（新增） | T1；[#134](https://github.com/speko-tw/inspect-flow/issues/134)（初始化指令，會建立 `backend/tests/cli/`） | ALG-AC08 | #217 |
| T4 | 寫入時機的驗收測試：只寫測試，透過 `domain-model` T7 的入口做 ALG-AC11 的操作序列，檢查紀錄 | `backend/tests/services/test_audit_write_timing.py`（新增） | T2；[#135](https://github.com/speko-tw/inspect-flow/issues/135)（DOM T7） | ALG-AC11 | #218 |

- 每個任務一個 PR 就能完成，並能單獨驗收；ALG-AC01～ALG-AC12 每條都被一個任務涵蓋。本次變更（[#259](https://github.com/speko-tw/inspect-flow/issues/259)）新增的 ALG-AC13～ALG-AC16 由下方[本次變更後續實作](#本次變更後續實作)涵蓋；ALG-AC17、ALG-AC18 與 `project_id` 擴充由 [Admin 唯讀查詢後續實作](#admin-唯讀查詢後續實作)涵蓋；ALG-AC30 的帳號事件覆蓋由 [#712 稽核覆蓋補充](#issue-712-稽核覆蓋補充2026-10-20) 涵蓋；T1～T4 的內容保持當時的樣子。
- 規格凍結後才依本表開 task issue；本 PR 只寫文件。
- T3 開工時若 T2 還沒合併，也可以併進 T2（只要 #134 已合併），在 T2 的 PR 更新本表。
- **和 `domain-model` T7（[#135](https://github.com/speko-tw/inspect-flow/issues/135)）的分工**：T7 依賴本計畫 T2，在 `Role`、角色指派、移出專案、`is_admin` 的入口呼叫寫入入口；DOM-R22 寫明由本規格驗收，所以驗收測試放在本計畫 T4，排在 #135 之後。T4 若發現 T7 漏寫或寫錯，開 `Bug` 修 `domain-model` 的 Service 檔，T4 本身不改 Service 檔（一個任務不跨兩份規格）。
- **和 `authentication` 的分工**：`user.password_set`、`user.locked` 由本計畫 T2 登記進目錄；實際寫入與寫入時機的驗收在 `authentication` 計畫的 T8、T11（AUT-AC49～AUT-AC51），它們都依賴 T2；本次變更後首次設定與 `admin` 重設指令的驗收在 AUT-AC62、AUT-AC56，見下方後續實作。

## 本次變更後續實作

依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29）。範圍變更；已完成的 T1～T4 不改寫，變動由下列任務在既有程式上處理。每個任務一個 PR，先開 issue 再動工。

| 任務 | 稽核相關的內容 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|
| C | 事件目錄登記 `user.username_changed`、`user.company_changed`（ALG-R19），並把 `user.password_set` 標為「得為系統事件」，寫入入口支援由呼叫端宣告系統事件（ALG-R18）；首次設定路由以系統事件寫 `user.password_set`，`admin` 重設指令沿用同一事件（ALG-R21）；改寫 T3 的測試（初始化與重跑都不寫稽核，ALG-AC08） | T2、`authentication` 計畫的 C | ALG-AC08、ALG-AC13、ALG-AC16 | [#261](https://github.com/speko-tw/inspect-flow/issues/261) |
| E | 使用者 Service（帳號名稱修改、公司連結變更）在同一個交易寫 `user.username_changed`、`user.company_changed`；換公司或解除連結時清空的欄位一併記下（ALG-R20） | C、`domain-model` 計畫的 E | ALG-AC14、ALG-AC15 | [#263](https://github.com/speko-tw/inspect-flow/issues/263) |
| H | 端到端：首次設定的系統事件、新增使用者、改帳號名稱、換公司，最後讀稽核紀錄核對筆數與操作者 | C、E | 上列各 AC 的端到端串接 | [#266](https://github.com/speko-tw/inspect-flow/issues/266) |

**對既有任務的影響**：

| 既有任務 | 影響 | 由誰接手 |
|---|---|---|
| T2（寫入入口與事件目錄） | 入口新增「呼叫端宣告系統事件」的路徑，只限目錄標為「得為系統事件」的事件；`user.locked` 的固定系統事件做法不變 | C |
| T3（初始化指令不寫稽核） | 測試改為對新的初始化指令（不詢問輸入、不設密碼）與重跑各驗一次 | C |
| T4（寫入時機驗收） | ALG-AC11 的操作序列不變；帳號名稱與公司連結另由 ALG-AC14、ALG-AC15 驗收，不併進 T4 | E |

- 這些任務的檔案清單，開 issue 時依當時的程式碼盤點，不在這裡預先寫死。
- 事件目錄 `backend/app/services/audit.py` 是共用檔案：C 只加 `user.*` 的兩個新條目與標記，E 不改目錄，只呼叫；兩者不同時進行。

## Admin 唯讀查詢後續實作

依據：[ALG-Q2 負責人裁定](https://github.com/speko-tw/inspect-flow/issues/107#issuecomment-5977843511)。本次 #411 只同步規格與計畫，不實作 API 或畫面；待 #411 合併後，由下列任務依 [admin-dashboard 計畫 T5b](../admin-dashboard/plan.md#任務) 落地，避免兩份計畫定出不同契約。

| 任務 | 稽核相關的內容 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|
| T5b | 新增 `AuditLog.project_id` 可空值欄位與索引的 migration（既有資料不回填）；寫入入口及各專案事件呼叫端依 ALG-R24 填值，無專案事件留空；事件目錄以 `project_scoped` 標示所有專案事件，兩種寫入路徑對缺少 `project_id` 的專案事件立即拒絕，並以遍歷目錄的測試守門；實作 Admin 唯讀稽核查詢 API 與管理後台頁面，依專案、操作者、時間及事件類型篩選，採穩定 cursor 分頁，合法但不存在的 `project_id` 回 200 空頁。原列檔案範圍依 [admin-dashboard T5b](../admin-dashboard/plan.md#任務)，另需 `backend/app/models/audit_log.py`、`backend/alembic/versions/`、稽核寫入入口及對應測試；#412 開工時依規格流程同步其 issue／plan 檔案清單 | #411 合併；`authentication` Admin 存取檢查 | ALG-AC01（新增欄位）、ALG-AC17、ALG-AC18；ADM-AC06、ADM-AC07、ADM-AC13 | [#412](https://github.com/speko-tw/inspect-flow/issues/412) |

## P2／P3／P4 管理與生命週期稽核

本切片依固定專案角色與三種全域管理權契約實作稽核事件，不建立模組權限、權限組合、委派或外部旗標等現行授權事件。舊目錄與紀錄保留歷史讀取、標籤及篩選；新寫入依 ALG-R25～R28、R35，涵蓋管理權、成員固定角色、經理移轉、專案生命週期、人員／公司刪除與資料轉換。管理權授撤是全域 user 事件；專案事件依 ALG-R24 帶專案脈絡；轉換事件只記實際轉換，不改寫舊紀錄。

| 任務 | 內容 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|
| T9 | 依 ALG-R25～R28 對齊現行目錄：`user.management_right_changed`／`user.management_right_grant_denied`、`project.manager_transferred`、`project.lifecycle_changed`、`user.deleted`、`company.deleted`、`user.permission_migrated`；管理權事件屬全域 user 事件，經理轉移保留兩位成員前後值，專案生命週期含封存／恢復／刪除及報告筆數。一般成功事件與業務操作同交易；安全拒絕依獨立交易保存；無變更不寫成功事件；P3 轉換記錄實際轉換而不仿造人工授撤權。舊 module／role／delegation／external flag 等事件保留可讀與篩選，但不再以舊機制新增 | domain-model、authentication P2/P3/P4 固定角色、三管理權與生命週期契約；#1083 轉換清單與負責人確認 | ALG-AC19～AC22、AC26、AC33、AC37 | #1073 P2/P3/P4 |

## 本公司角色後續實作

依據：[#559](https://github.com/speko-tw/inspect-flow/issues/559) 的負責人裁定。`project.updated` 與 `project.created` 沿用，不新增事件，只補欄位。

| 任務 | 內容 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|
| T8 | 事件目錄補 `project.created` 的 `company_role`，以及 `project.updated` 的 `company_role`、`company_role_change_reason` 欄位；端到端驗收由 `domain-model` 任務 R 承接 | T6 | ALG-AC28 | [#559](https://github.com/speko-tw/inspect-flow/issues/559) |

## 範本庫寫入與套用（#382）

依據：負責人指示補齊發版前檢查 #377 的 S1、S2、Q3；分類、系統、範本寫入與套用事件契約依 ALG-R32。模組權限授予與收回由 #538／ALG-R26 負責，本任務不重複登記。

| 任務 | 內容 | 主要檔案 | 驗收 | Issue |
|---|---|---|---|---|
| 範本稽核 | 登記事件目錄並由範本庫與套用 Service 在同一交易寫入；整系統套用一筆帶實際項目數的事件；補 auditLabels 白話標籤。整系統覆蓋由逐項事件呈現，無差異與空系統不留事件 | `backend/app/services/audit.py`、`template_library.py`、`project_templates.py`、範本與套用 API 測試、`frontend/src/admin/audit-log/auditLabels.ts` 及測試、兩份規格 | ALG-AC31、TPL-AC28 | [#382](https://github.com/speko-tw/inspect-flow/issues/382) |


## 並行分組

- 第 1 波：T1。
- 第 2 波：T2（依賴 T1）；T3（依賴 T1、#134）。兩者檔案不重疊，可並行。
- 第 3 波：T4（依賴 T2 與 #135；#135 本身依賴 T2）。

碰到[共用檔案](../README.md#parallel)的地方：

- Alembic migration 鏈：只有 T1 新增一支。migration 只用 SQLAlchemy 內建型別（`sa.Uuid`、`sa.DateTime(timezone=True)`、`sa.String`、`sa.JSON`），不 import `app`（#139）；合併前若 head 已變，rebase 後改接 `down_revision`。
- `backend/app/models/__init__.py`：T1 加一行 import；和同時期的 `domain-model` T3（`Role`、`ProjectMember`）會碰同一個檔案，後合併的一方 rebase。
- 事件目錄（`backend/app/services/audit.py`）：之後其他規格登記事件時各自只加自己的條目，不改別人的。

## Issue #624 維護者決定（2026-10-16）

- 新增 `created_by, created_at, id` 與 `event_type, created_at, id` 索引，不重建表；migration 含 downgrade。
- `backend/tests/db/test_audit_query_indexes_migration.py` 驗證索引欄位順序與回退。
- 依據：維護者決定（#624，2026-10-16）；`query_audit_events` 以 `created_at DESC, id DESC` 分頁。

## Issue #580 維護者決定（2026-10-16）

維護者決定（#580，2026-10-16）：migration 於單一交易內新增
actor_snapshot 可空值欄位並回填；回填使用 migration 專用
audit_log_snapshot_backfill_allowed execution option。此選項僅允許
更新 audit_logs.actor_snapshot 單一欄位，其他 UPDATE、DELETE 與
TRUNCATE 仍由 append-only guard 拒絕。PostgreSQL 原表設 NOT NULL；
SQLite 得以 batch migration 設 NOT NULL 或移除欄位。交易失敗即
回滾。ALG-R30 禁止重建表的範圍限定為建立或移除索引的 migration。

## Issue #712 稽核覆蓋補充（2026-10-20）

依 #712 評估補齊三類帳號事件：帳號管理 API 建立帳號時寫
`user.created`；email 與帳號到期日只有在值改變時才各寫一筆事件。
新增事件沿用現有 `AuditLog` schema，不需 migration。`user.created`
只保存 username、中文姓名、email、外部協作標記與 auth source；不得
保存密碼或臨時密碼。事件欄位與 no-op、拒絕及交易回滾行為見
[ALG-R31、ALG-AC30](spec.md#帳號與公司連結事件)。

實作與驗收檔案：`backend/app/services/audit.py`、
`backend/app/services/users.py`、`backend/app/api/v1/users.py`、
`backend/tests/services/test_users.py`、
`backend/tests/services/test_audit.py`、
`backend/tests/api/test_management.py`、
`frontend/src/admin/audit-log/auditLabels.ts` 與其測試。

## 風險

- **攔截靠比對 SQL 文字**：`before_cursor_execute` 拿到的是最後的 SQL 字串，要能辨認帶引號的表名（`"audit_logs"`）、`DELETE FROM`、大小寫與前置空白，也不能誤擋 `INSERT` 或 `SELECT`。ALG-AC03 在 SQLite 與 PostgreSQL 都跑 ORM、Core 與 `text()` 的各種寫法（引號、schema 前綴、大小寫、前置空白），並確認新增與讀取照常。後端以外直接連資料庫（例如 `sqlite3` 指令）仍改得動，要防這條需要資料庫層保護，本規格不要求（PR-03）。
- **名稱混淆**：既有的 `backend/app/models/_audit.py` 是 `created_by`／`updated_by` 的 `AuditMixin`，和稽核紀錄無關。新檔案用 `audit_log.py`、`services/audit.py`，T1 在 docstring 註明兩者的差別；`AuditLog` 不套用 `AuditMixin`（它帶 `updated_by`）。
- **JSON 在兩種資料庫的行為不同**：SQLite 存成文字，PostgreSQL 是 `JSON` 型別。只用 `sa.JSON`，不用 PostgreSQL 的 `JSONB`；不在 SQL 裡查 JSON 內容。ALG-AC07 放在 `backend/tests/db/`，CI 會在 PostgreSQL 上讀回比對。
- **請求中沒有登入者**：`get_current_operator` 會拋錯，整個交易回滾（AUT-R09），不會寫出操作者錯誤的紀錄。ALG-AC04 守這一點。
- **資料量**：沒有保存期限（待 [ALG-Q1](spec.md#alg-q1)），紀錄會一直增加。第一批事件只有權限變更，量很小；[PR-12](../../intents/02-principles.md#pr-12) 的資料庫備份自然涵蓋這張表。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| ALG-AC01 | `backend/tests/db/test_audit_log.py`：inspector 檢查欄位、可空值、外鍵；逐欄空值與外鍵不存在的新增被拒絕 |
| ALG-AC02 | 同上：外鍵只有 `created_by`；`entity_id` 指向不存在 UUID 仍可新增 |
| ALG-AC03 | 同上：ORM 四種、Core 兩種與 `text()` 五種寫法 × `UPDATE`／`DELETE`，共 16 次都拋錯，重讀資料不變；`text()` 的 `INSERT`、`SELECT` 與 ORM 新增成功（CI 也在 PostgreSQL 跑） |
| ALG-AC04 | `backend/tests/services/test_audit.py`：以 `set_clock` 固定時間；請求範圍外、綁定 U、無登入者三種情況；檢查入口函式的參數沒有操作者與時間 |
| ALG-AC05 | 同上：用 `unit_of_work` 包住 `Company` 修改與寫紀錄，兩種失敗後重讀 |
| ALG-AC06 | 同上：三種錯誤寫入都拋錯、筆數不變；掃描目錄的宣告欄位名稱 |
| ALG-AC07 | `backend/tests/db/test_audit_events.py`：六種事件寫入後讀回比對（CI 也在 PostgreSQL 跑） |
| ALG-AC08 | `backend/tests/cli/test_init_system_audit.py`：執行初始化指令與重跑後 `audit_logs` 為 0 筆（本次變更後改測新的初始化指令，C） |
| ALG-AC09 | `backend/tests/services/test_audit.py`：測試內登記事件、寫入讀回，比對 `alembic heads` 與 inspector 欄位；fixture 還原目錄 |
| ALG-AC10 | 同上：所有代碼符合格式，「資料」段等於 `entity_type` |
| ALG-AC11 | `backend/tests/services/test_audit_write_timing.py`：依序操作後比對紀錄的筆數、代碼順序與內容；被拒絕與範圍外的操作沒有紀錄 |
| ALG-AC12 | `backend/tests/services/test_audit.py`（T2）：以沒有登入者與已綁定 U 的請求範圍各寫入，斷言兩種範圍的 `user.locked` 操作者都是內建 `admin`、其他事件在沒有登入者時被拒絕、`user.password_set` 前後相同仍寫入 |
| ALG-AC13 | `backend/tests/services/test_audit.py`（C）：以 `set_clock` 固定時間；三種請求範圍 × 是否宣告系統事件；斷言宣告只對目錄標記的事件有效 |
| ALG-AC14 | `backend/tests/services/test_audit_user_events.py`（E，新增）：改名（含大小寫）、相同值、重名被拒絕三種，斷言筆數、`created_by` 與小寫的 `before`、`after`；掃描目錄的宣告欄位 |
| ALG-AC15 | 同上：換公司、單獨改部門、清空後解除連結、連結公司、工號重複被拒絕，斷言筆數與四欄內容 |
| ALG-AC16 | `backend/tests/cli/test_reset_admin_password_audit.py`（C，新增）：執行重設指令兩次（一次成功、一次輸入不同），斷言一筆 `user.password_set` 與目錄沒有新增事件代碼 |
| ALG-AC17 | #412（T5b）：以未登入、非 Admin、Admin 呼叫查詢 API 並操作頁面；核對 401／403 與成功查詢前後 `audit_logs` 不變 |
| ALG-AC18 | #412（T5b）：以 migration 前歷史事件、新的有專案與無專案事件（含刪除／修改時 `before`／`after` 無 `project_id`）驗證欄位填值、空值及索引；組合 `project_id`、`actor_id`、`event_type`、時間範圍並跨 cursor 翻頁，核對 AND、精確比對、降冪排序、無重複遺漏、無專案事件及歷史事件在專案篩選時被排除、不帶專案時仍可查、不存在專案 200 空頁、反向時間範圍與無效輸入 422；與 ADM-AC07、ADM-AC13 共用驗證。專案事件守門證據（#572）：`backend/tests/services/test_audit.py` 的 `test_project_scoped_catalog_covers_all_project_event_families`、`test_events_declaring_project_id_field_are_project_scoped`（遍歷事件目錄）、`test_project_event_without_project_id_is_rejected_before_write`（一般寫入）、`test_project_denial_without_project_id_is_rejected_before_queue`（延後寫入）、`test_project_event_without_project_id_is_rejected_without_queue`（無佇列的即時獨立寫入） |
| ALG-AC30 | `backend/tests/services/test_users.py` 與 `backend/tests/api/test_management.py`：email、到期日變更前後值、created_by、entity_id、no-op 與建立帳號；建立事件不含密碼；`frontend/src/admin/audit-log/auditLabels.test.ts` 驗證三個新事件均有白話標籤 |

## 考慮過但沒採用的做法

| 做法 | 沒採用的理由 |
|---|---|
| 資料庫 trigger 或權限（`REVOKE UPDATE`）擋修改 | 要寫資料庫專用 SQL（PR-03 應避免），SQLite 也沒有權限控管 |
| 雜湊鏈等防竄改設計 | intents 與 #126 都沒有要求；之後要加可以新增欄位，不影響現有紀錄 |
| 每張表一份歷史表，或事件溯源 | 第一階段非目標（Complex Event Sourcing，架構基準 §34）；完整 Audit Trail 屬延後能力（§35） |
| 只存一個 `changes` 差異欄位 | 04-glossary 寫的是「修改前後內容」；分開 `before`、`after` 讀起來直接 |
| `entity_id` 設外鍵 | 被記錄的資料刪除時會被擋下或連帶刪掉紀錄（ALG-R03） |
| 刪除角色時替每位成員各寫一筆 | 一次刪除可能寫出大量紀錄；`role.deleted` 的 `project_member_ids` 已能還原 |
| 事件代碼存成資料表 | 事件由程式寫入，放程式裡的目錄就能在測試中檢查；存資料表還要多一支 migration 與管理入口 |


## W-P1c 事件目錄對齊（#435）

- spec 事件目錄補 `project_inspection_item.deleted`，保留刪除前 `project_id`、`title`，`after` 為空；與項目及變更紀錄刪除同交易。
- `template_item.created_from_project` 的 `after` 補最終保存名稱 `title`，與 #434 實作及 TPL-R26 一致。
- 依既有 `test_delete_unused_item_clears_changes_and_records_audit`、`test_save_as_template_uses_optional_trimmed_name_and_audits_it` 與完整 `make check` 驗收；不新增事件碼或 migration。

## #735 第二輪查詢呈現澄清

T13 純前端沿用事件目錄：只列變動且認得的欄位，既有帳號／專案對照換名稱，未知 ID 不顯示；查核項次以數量摘要，新增／刪除另列內容，原始 JSON 收進「技術細節（工程人員用）」。窄螢幕每欄位一張卡片；不增加後端快照資料。

## #717 專案查核項目停用與恢復

事件目錄補 `project_inspection_item.deactivated`、`project_inspection_item.reactivated`（TPL-R45，原 IP-R26）；與來源項目 `is_active` 轉換同交易，before／after 含 `is_active` 與 `title`，同狀態重送不寫事件，稽核失敗連同旗標回滾。

- 前端 `auditLabels` 補兩個事件的白話名稱，並由 `auditLabels.test.ts` 驗證。
- 依 `backend/tests/api/test_project_item_activation.py` 與完整 `make check` 驗收（IP-AC26）；不新增 migration。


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

## 專案直接建立查核項目（#1065）

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T15 | 登記專案範圍的 `project_inspection_item.created`；僅宣告 `project_id`、`title`，建立前為 null，與項目及子結構同交易；注入失敗驗證全數回滾 | `backend/app/services/inspection_planning.py`；`backend/tests/services/test_audit.py`、`backend/tests/api/test_project_item_creation.py` 及事件目錄守門測試；不新增稽核資料表 migration | IP T17；既有稽核入口及 ALG-R24 | ALG-AC38、IP-AC36 | #1065 |

API 成功後查驗事件恰一筆、對象及操作者／專案皆正確；失敗後以新交易確認項目、全部子結構及建立事件均不存在。純服務目錄測試不代替 API 回滾證據。

## #1071 公司與人員生命週期（v0.7.5／P2）

依 [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)，本節是現行實作接點，不以早期歷史計畫的「User 不刪除」或舊 Company RESTRICT 作為業務拒絕。程式由 #1077 承接；同一 migration 鏈、reports model／service 等共用檔案須錯開責任，不改寫既有 migration。P2 不以整套 P3 角色切換或 R5 報告上線為前置；但唯一 PM 交接保護不能略過，前 P3 相容識別依已裁映射及技術設計，不能猜測未定資料。

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T14 | P2 登記 company.active_changed、user.deleted、company.deleted 的分支與最小payload，與資料清理同交易；窗口清理不偽造成逐筆人工變更；不複製刪除聯絡個資、歷史事件不改 | 既有 audit 單一入口／事件目錄、生命週期 service、標籤、transaction／privacy tests | 本次規格人工審查合併；#1077與#922／#923／#904必要接點協調 | ALG-AC19、AC36；DOM-AC101～AC105 | #1077 |

實作時須跑所屬 API／service／migration、真後端契約與權限測試，驗失敗全回滾、並行引用、歷史姓名／報告不變、名錄排除及無法復活；本次僅更新規格，以上產品驗收一律 NOT_RUN。

## #1132 依操作者查詢稽核紀錄

本項新增唯讀摘要查詢與頁面檢視，不變更事件目錄、寫入流程、資料表或保存政策。保留事件當時的 `actor_snapshot`；帳號停用和永久退場依現有使用者狀態分開顯示。#1156 第 6 項對象名稱快照與第 7 項手機單層框一併驗收。

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T16 | 增加 Admin 唯讀操作者彙總 API；摘要與明細共用 AND 篩選、以最新匹配紀錄快照排序並穩定 cursor；操作者頁以載入更多追加列、URL 保存已載入 cursor 鏈，點選操作者進入其全部紀錄並可由瀏覽器返回還原；手機卡片不橫捲；保留 `user.deleted` 名稱快照 | `backend/app/api/v1/audit_logs.py`、`backend/app/services/audit.py`、`backend/tests/api/test_audit_logs.py`、`backend/tests/contract/test_route_access.py`；`frontend/src/admin/audit-log/api.ts`、`AuditLogPage.tsx`、`AuditLogPage.css`、`AuditLogPage.test.tsx`、`api.test.ts`、`auditLabels.test.ts`、`fixtures/audit-log-contract.json`；`frontend/src/testing/contractFixtures.ts`、`contractFixtures.test.ts`；`frontend/src/ui/feedbackPolicies.json`；本規格 | ALG-R22、R23、R37；現有 AuditLog 與 Admin 權限 | ALG-AC40；RG-M02：規格 ALG-R37、滿足 AC ALG-AC40、規格影響為唯讀查詢擴充、驗證為列示 API／頁面測試與完整 gate | #1132 |

驗收需以摘要與明細 API 對照每位操作者筆數，覆蓋同時間游標、AND 篩選、Admin-only 與 GET 無寫入；前端驗證篩選／返回 URL 狀態、刪除狀態不洩露 UUID、對象快照與桌面／手機版面。此計畫列出規格要求與 AC 映射，不代表尚未執行的視覺檢查或完整 gate 已通過。

#922 R1：`project.updated` 公司設定前後保留 `companies`、`company_names` 與 `company_revision`，名稱採事件發生當時快照；公開目錄與 service 白名單同步。UI 差異表逐角色顯示當時名稱，不以現存公司查詢覆蓋歷史，修訂不作主要摘要。


## v0.8.0 對照（#1302）

歷史任務與 #778 的 InspectionPlan 日期工作不改寫。v0.8.0 的事件目錄調整（新增查驗單事件、位置停用、批次事件，停用四個舊事件，預定完成日改記 `inspection_task.updated`）由 [`inspection-sheet` 計畫](../inspection-sheet/plan.md)承接：權限碼由 T7 一次定義，每個新事件由實際寫入它的任務在同一個 PR 登記並四處同步（契約測試要求程式已使用該事件字串），`audit_logs.task_id` 由 M1（T5）加欄；對應規則為 ALG-R33 與「查驗單與檢查表事件」表，驗收為 ALG-AC32。

- 範圍變更（#1302，v0.8.0）：新增本節 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)