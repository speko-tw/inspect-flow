# 查驗單（inspection-sheet）

**代碼**：`SHT`　**Phase**：P4、P6、P7、P8（v0.8.0 起）　**狀態**：草稿
**前置規格**：`api-conventions`、`database-foundation`、`domain-model`、`state-machines`、`template-system`、`audit-log`、`authentication`
**取代**：[`inspection-planning`](../inspection-planning/spec.md)（條文移往處見該規格的「移往對照」）
**引用意圖**：[PR-01](../../intents/02-principles.md#pr-01)、[PR-06](../../intents/02-principles.md#pr-06)、[PR-19](../../intents/02-principles.md#pr-19)、[KD-40](../../intents/03-decisions-and-stack.md#kd-40)、[KD-54](../../intents/03-decisions-and-stack.md#kd-54)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-72](../../intents/03-decisions-and-stack.md#kd-72)、[KD-74](../../intents/03-decisions-and-stack.md#kd-74)、[KD-78](../../intents/03-decisions-and-stack.md#kd-78)、[KD-80](../../intents/03-decisions-and-stack.md#kd-80)、[KD-82](../../intents/03-decisions-and-stack.md#kd-82)、[KD-83](../../intents/03-decisions-and-stack.md#kd-83)、[KD-84](../../intents/03-decisions-and-stack.md#kd-84)、[KD-85](../../intents/03-decisions-and-stack.md#kd-85)、[KD-86](../../intents/03-decisions-and-stack.md#kd-86)、[KD-87](../../intents/03-decisions-and-stack.md#kd-87)、[OQ-20](../../intents/05-open-questions.md#oq-20)
**被擋議題**：目前缺少依 [部分凍結規則](../README.md#partial-freeze)完成的逐實體開工門檻比對，因此尚不能列出凍結範圍；補齊比對前，本規格維持草稿。報告接點的函式簽章仍由 `report-delivery` 逐項確認，效能冗餘計數依實測再決定。OQ-20 的業主線上查驗不在本規格範圍。
**用語**：本檔的「查驗單」是領域實體 `InspectionTask`（技術名稱不改）。開發流程的「計畫」「任務」見 [README 用語說明](../README.md)

## 目的

取消「查核計畫」這一層，讓專案直接開查驗單；一張查驗單＝一張檢查表加至多一個位置。本規格整理 v0.8.0 資料、API、內業前端與現場前端的欄位、端點、狀態、鎖序、路由及驗收條件（依據：`KD-82`～`KD-87`）；完成部分凍結所需的門檻比對前，不作為已凍結的任務拆分基準。

## 範圍

**包含**：

- 查驗單的資料、狀態、動作、開單（單張與批次）、位置、批次標籤、進料數量統計、逾期。
- 現場填寫的伺服器契約：暫存草稿、不適用兩種、實際檢查日、缺失與改善、完成。
- 檢查表在本版新增的欄位、貼上格式與「套用到未完成的單」。
- 概況、清單、我的查驗單的資料契約；專案頁籤、路由、名詞與各頁區塊。
- 升級：查驗域重置、保護閘門、升級測試。

**不包含**：

- 報告的收錄、版次字母、送出次數、紙本退回、業主回覆與檔案產製：屬 [`report-delivery`](../report-delivery/spec.md)。本規格只定義兩者的接點（作廢守門、清單的「已收進報告」、快照鍵）。
- 照片的拍攝、編修、雜湊與保留規則：屬 [`field-evidence`](../field-evidence/spec.md)；本規格只引用其端點。
- 檢查表範本庫的維護與建議審核：屬 [`template-system`](../template-system/spec.md)。
- 業主線上查驗與業主帳號（`OQ-20`、v0.8.1）、離線（#811、#891）、簽回掃描檔、缺失報告、監工分工。
- 超標提醒（#1276）：只在前端比對，不屬資料契約；見 [SHT-R66](#需求)。

## 名詞

畫面一律用右欄；程式識別字、API 路徑、資料表、事件與權限碼沿用左欄，不改名（除非本檔明列）。

| 技術名稱 | 畫面用語 | 說明 |
|---|---|---|
| `InspectionTask`、`inspection_tasks`、`/inspection-tasks` | 查驗單 | 一張單＝一張檢查表加至多一個位置 |
| `ProjectInspectionItem`、`/inspection-items` | 檢查表 | 專案內可重複使用的表 |
| `ProjectInspectionPoint`、`point_id` | 檢查項目 | 表上的一列，現場逐項判定 |
| `TaskInspectionItem` | （不對外） | 單與檢查表的內部關聯，一張單恆有一筆 |
| `name` | 分項名稱 | 這次查什麼 |
| `ProjectZone`、`zones` | 位置 | 不再稱分區 |
| `:cancel`、`inspection_task.cancelled` | 作廢 | API 與事件沿用舊名，畫面一律「作廢」 |
| `voided_at`、`void_reason=STANDARD_CHANGED`（結果層級） | 舊結果（標準已變更） | 與「作廢」分開 |
| 範本庫、`template_*` | 檢查表範本 | 全公司共用；與「報告樣板」（DOCX）分開，不混稱「範本」 |
| `report_templates` | 報告樣板 | |
| `inspection_batches` | 批次 | 專案內的標籤清單，不是計畫層 |
| `creation_group_id` | （不對外命名） | 同一次開單建出的單，供復原與稽核；與批次無關 |

## 需求

用「必須／應／得」。以下編號區段已預留：R01～R19 模型、R20～R39 開單、R40～R59 狀態與動作、R60～R79 暫存與填寫、R80～R99 清單、概況、逾期與前端、R100～R119 位置與進貨。技術欄位與端點屬規格設計（非負責人裁定），業務規則依 `KD-82`～`KD-87` 與負責人定案。

### 模型（R01～R19）

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SHT-R01 | 查驗單**必須**直接屬於專案，不再有查核計畫；`InspectionPlan` 資料表、端點、權限碼、狀態推導、封存、錯誤碼與計畫事件全部撤回（編號保留，見 `inspection-planning` 移往對照）。 | 必須 | `KD-82` |
| SHT-R02 | 一張查驗單**必須**恰有一張檢查表（`TaskInspectionItem` 單層保留為內部結構）與至多一個位置；API 只收一張檢查表，建立後不得更換檢查表或類型。 | 必須／不得 | `KD-82` |
| SHT-R03 | 查驗單欄位依[資料](#inspection_tasks)定義。分項名稱 `name` 必填；類型 `inspection_type` 與系統必填；時機、預定完成日、批次、位置補充選填。 | 必須 | `KD-83` |
| SHT-R04 | 類型為 `INTAKE`、`BUILD`、`TEST`，建立後不可改。時機 `phase` 只記錄與列印：`BUILD` 預設 `DURING`、`TEST` 預設空、`INTAKE` 不適用（必須為空）；不得用於篩選或統計。 | 必須／不得 | `KD-83` |
| SHT-R05 | 系統以「代碼加中文名稱」存在單上（快照，之後範本庫改名不回改）。可選值＝範本庫系統加本專案已用過的值。範本庫系統（`template_systems`）新增選填的代碼欄 `code`：不重複（忽略大小寫與前後空白）、可在範本庫維護。自由輸入的系統得一併填代碼；代碼不可與範本庫其他系統的代碼相同（422 `inspection_task.system_code_conflict`），名稱與範本庫系統相同而沒填代碼時沿用範本庫的代碼。 | 必須 | `KD-83` |
| SHT-R06 | 批次是專案內可管理的清單 `inspection_batches`（id、名稱）：同專案名稱不重複（trim、casefold）、可改名；不帶狀態、日期或封存。單以 `batch_id` 指向它，選填，可篩選。刪除批次僅限沒有單使用時。 | 必須 | `KD-82` |
| SHT-R07 | 進料單專用欄位：進場日、送貨單號、存放位置、進貨數量（Decimal，必須大於 0，整數最多 9 位、小數最多 3 位）與單位；數量與單位**必須**同空或同有。測試單專用：介質、測試壓力（皆為文字）。其他類型不得帶對方的專用欄位。 | 必須／不得 | `KD-83`、`KD-84` |
| SHT-R08 | 檢查表 `ProjectInspectionItem` 新增預設類型 `inspection_type`（可空）與預設系統（名稱、代碼，可空）；範本庫項目新增預設類型。預設值只在開單時帶入，開單時可改。 | 必須 | `KD-83` |
| SHT-R09 | 檢查項目得有多個實測欄；欄位型別為 `text`、`number`、`datetime`；每欄得標示選填（`required=false`，預設必填）；`datetime` 欄得標示起訖角色 `time_role`（`START`／`END`），一張檢查表至多各一個，供測試單整張單檢核（R69）。標準維持結構化，不改純文字。 | 必須／得 | `KD-83`、[KD-54](../../intents/03-decisions-and-stack.md#kd-54) |
| SHT-R10 | 結果**必須**同時保存填寫者 `filled_by` 與判定者 `judged_by`（身分快照）；目前兩者相同，介面不分開顯示。 | 必須 | `KD-85` |
| SHT-R11 | `InspectionTask` 的識別字、`inspection_level`、`proxy_entry`、`actual_inspector*` 等既有欄位沿用；新增 `row_version` 作樂觀鎖，每次欄位或狀態變更加 1；草稿保存、丟棄與轉正式也推進單的版本高水位，防止草稿版本重用。 | 必須 | 沿用 |

### 升級（R12～R19）

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SHT-R12 | 0.8.0 的 migration**必須**以「查驗域重置」處理：任務域 16 張表丟棄並重建；報告域 8 張表只刪除資料列、結構原樣保留（有外鍵指向被重建表者，先移除再原樣建回，前後結構相同，`alembic check` 無差異；清單見[升級與保護](#升級與保護)）；帳號、公司、專案、位置、檢查表、範本庫、報告樣板、操作紀錄、報告編號高水位**必須**保留。M2 刪報告資料列之前，**必須**先把所有報告系列的編號（含已釋放、被手改過者）併入 `report_sequences`，使之後的自動配號不會撞到已發出的編號。 | 必須 | `KD-82` |
| SHT-R13 | 保護閘門**必須**在第一支 0.8.0 migration（M1）的開頭先檢查，M2 再查一次：將被清空的 24 張表（任務域 16 張與報告域 8 張，見〈升級與保護〉）任一張的資料列數大於 0，又沒有明確設定 `INSPECTFLOW_ALLOW_DOMAIN_RESET=1` 時中止並說明原因與備份提醒；設了才繼續。因為 SQLite 逐支提交，閘門若只在 M2，M2 中止時 M1 已生效，舊版再也無法啟動；所以中止時 0.8.0 的升級**必須**沒有做任何變更：資料庫停在 v0.7.7 的版本與資料，v0.7.7 程式仍可啟動；若是從更早版本直接升級，更早版本的升級已先生效，原本的舊版可能已無法啟動，回舊版須還原升級前的備份。 | 必須 | PR-03 精神：查驗紀錄不可默默消失 |
| SHT-R14 | SQLite 的重建與放寬 CHECK 不得觸發連鎖刪除：凡對保留表（`project_zones`、檢查表與範本庫各表）做表重建者，必須先關外鍵、重建、再開並驗證；每支 migration 的測試**必須**逐表核對保留表的筆數與子表筆數升級前後相同；合法增量除外，見 SHT-AC09。 | 必須／不得 | 既有前例（`ProjectZone` 註解） |
| SHT-R15 | 第一支 0.8.0 migration 合併**之前**，**必須**先有「有資料的 v0.7.7 資料庫」升級測試（SQLite 與 PostgreSQL 各一），逐表依 SHT-AC09／AC10 核對保留表筆數及合法差額、被重置表為空；既有 `audit_logs` 不改不刪，允許撞名改名新增 K 筆；既有 `report_sequences` 不刪且高水位不倒退，併入舊系列編號後涵蓋已用最大值。 | 必須 | 升級要求 |
| SHT-R16 | 0.8.0 之後的任何升級**必須**保留資料；不得再使用重置。 | 必須 | 升級要求 |
| SHT-R17 | 每支 migration 型別只用 SQLAlchemy 內建型別，PostgreSQL 與 SQLite 都能跑；重置 migration 逐表宣告「0.8.0 查驗域重置」的 `MAY_CHANGE_ROWS` 寫在該 migration 檔內，並同步 `release/` 的對應宣告。 | 必須 | [README 共用檔案規則](../README.md#parallel) |
| SHT-R18 | 重置後照片檔會成為孤兒；上線前**必須**先備份，並以 `check_evidence_storage` 找出孤兒檔，是否刪除由維運決定，不在 migration 內刪檔。 | 必須 | 上線要求 |
| SHT-R19 | 所有 API 時間欄位為 UTC `Z`（API-R09）；日期欄位為 `YYYY-MM-DD`；實測欄的 `datetime` 值為使用者輸入的當地時間字串 `YYYY-MM-DDTHH:MM`，不換算時區、不補秒。 | 必須 | API-R09 |

### 開單（R20～R39）

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SHT-R20 | 開單（單張與批次共用同一端點）**必須**在單一交易內完成：全部成功或全部不建立；失敗時以 `error.fields` 指出是第幾列、哪個欄位。 | 必須 | `KD-82` |
| SHT-R21 | 一次請求展開後最多 50 張單（每個位置算一張）；超過回 422 `inspection_task.batch_too_large`。 | 必須 | `KD-82`（每次上限 50 張）；展開計數與錯誤碼為規格設計 |
| SHT-R22 | 開單請求**必須**帶 `Idempotency-Key`；伺服器**先**以（專案、操作者、用途、鍵）查冪等表，查得就依內容指紋判斷：同內容回原結果且不重建、不再驗證，不同內容回 409 `inspection_task.idempotency_conflict`；查不到才驗證與建立。冪等表唯一鍵或外鍵的衝突要轉成 409／422，不得回 500。冪等表是共用表（見[其他重建表](#其他重建表)），報告批次建立也使用。 | 必須 | `KD-82`（帶冪等鍵）；其餘為規格設計 |
| SHT-R22a | 開單頁在結果未知（逾時、斷線、伺服器錯誤、成功回應讀不出來、登入逾時、408、429）時，**必須**保留原內容與原冪等鍵、鎖住表單，只提供「再確認一次」（原內容、原鍵重送，伺服器回放同一批）；本分頁的 sessionStorage 暫存這筆送出（綁登入者，成功、明確被拒絕或使用者確認丟棄時清除，超過 24 小時不用，登出不清除）。**已知限制**：不做跨分頁協調，也不做伺服器端自動復原；使用者丟棄、換分頁、暫存失效或超過期限後重填同名稱同位置時，由開單頁的重複提醒（列出既有單的狀態、開單時間、派給的人與連結）與檢查失敗提示（「沒辦法確認有沒有重複」）當最後一道防線，仍可能開出重複的單，事後可在該單復原或刪除草稿。理由：重複單可復原、可刪草稿，成本低於跨分頁鎖與自動復原帶來的新失敗模式。 | 必須 | 協調者停損（非負責人裁定） |
| SHT-R23 | 開單模式 `DRAFT` 只建草稿、不需指派人，不通知任何人；模式 `DISPATCH` 建立並派出，**必須**有指派人。 | 必須 | `KD-82`（可存草稿；派出須有指派人）；模式值與通知規則為規格設計 |
| SHT-R24 | 既有草稿得批次派出：全有全無、**必須**有指派人、只收 `DRAFT`。 | 必須 | `KD-82`（批次派出須有指派人）；其餘為規格設計 |
| SHT-R25 | 剛建立的一批（同一個 `creation_group_id`）得整批復原：全部仍為 `DRAFT` 或 `PENDING` 且無紀錄才執行，任一張不符整批拒絕並列出原因；復原是刪除，依 R41 在鎖內重判；不設時間限制，只看狀態與有無紀錄。 | 必須 | `KD-82`（復原剛建立且無紀錄的一次開單）；其餘為規格設計 |
| SHT-R26 | 同名同位置、還沒做完（`DRAFT`、`PENDING`、`IN_PROGRESS`）的單只提醒、不擋；以獨立端點查詢，伺服器建立時不拒絕。 | 必須／不得 | `KD-82`（同名同位置只提醒、不擋）；適用狀態與端點為規格設計 |
| SHT-R27 | 位置規則依類型：`BUILD` 每列至少一個位置；`INTAKE`、`TEST` 位置選填。一列可有多個位置，每個位置建一張單；進貨數量可每位置各填。不需位置時該列只有一筆「無位置」。 | 必須 | `KD-82`（修改 KD-40／KD-58） |
| SHT-R28 | 派出時指派人**必須**是同專案、啟用、具查核人員以上角色的成員（沿用可指派成員端點）；不合格整批失敗，`error.fields` 指到 `assignee_id`。 | 必須 | IP-R12 移入 |
| SHT-R29 | 開單時檢查表必須為同專案、啟用且至少有一個檢查項目；類型與檢查表預設類型不同時允許（預設只是預設）。 | 必須 | IP-R14、R24 移入 |
| SHT-R30 | 單上的資料（類型、系統、時機、批次、日期、進貨與測試欄位）是開單當下的值；之後改檢查表預設不回改。 | 必須 | `KD-83` |
| SHT-R31 | 「照這張再開」只帶基本資料（分項名稱、類型、系統、時機、批次、位置、補充、預定完成日、進貨與測試欄位、檢查表），不帶結果、照片、缺失與指派；請求以 `from_task_id` 帶入來源，只寫進操作紀錄。 | 必須／不得 | 負責人定案 |
| SHT-R32 | 檢查表需求快照於開單時建立（沿用 `Task Requirement Snapshot` 結構）；完成的單永不更新（R48）。 | 必須 | KD-55 修訂 |
| SHT-R33 | 開單在單一交易內為每張單寫 `inspection_task.created`（帶 `creation_group_id`、批次、類型、系統、位置）；`DISPATCH` 另寫 `inspection_task.dispatched` 與 `inspection_task.assigned`。稽核失敗整筆回滾。 | 必須 | ALG-R06 |
| SHT-R34 | 開單的取鎖對象見[鎖序](#鎖序)：先鎖所選檢查表列，再於全域鎖序末端對所選位置與專案列取共享鎖；不鎖批次。 | 必須 | 鎖序 |
| SHT-R35 | 「一次開多張」貼上格式固定為[開單貼上欄位](#一次開多張的貼上欄位)；貼上後先預覽、可逐格修改，沒問題才帶入表格。貼上只在前端解析，後端只收結構化列；貼上的批次名稱在專案內找不到時預覽標「將新增批次」，確認後前端先建立批次再開單，開單失敗時批次保留（批次只是標籤）。 | 必須 | 負責人定案 |
| SHT-R36 | 「檢查表」貼上格式固定為[檢查表貼上欄位](#檢查表的貼上欄位)，沿用既有貼上功能的六欄並新增兩欄（第 7、8 欄）；後端只收結構化的檢查項目。 | 必須 | 規格設計 |

### 狀態與動作（R40～R59）

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SHT-R40 | 狀態為 `DRAFT`、`PENDING`、`IN_PROGRESS`、`COMPLETED`、`CANCELLED`；轉換見[狀態與動作](#狀態與動作)。畫面「已作廢」對應 `CANCELLED`。 | 必須 | `KD-87` |
| SHT-R41 | 「有沒有紀錄」**必須**由伺服器在鎖內重新判斷：該單有任何結果（含已失效者）、暫存草稿、照片（含軟刪除）、缺失與改善、更正，任一即有；只按過「開始」不算。用戶端傳來的判斷一律不採信。 | 必須 | `KD-87` |
| SHT-R42 | 刪除、作廢、恢復的權限與條件依[動作矩陣](#動作矩陣)。 | 必須 | `KD-87` |
| SHT-R43 | 作廢原因必填（trim 後 1～200 字）；恢復回到作廢前狀態，結果與照片不變，不要求原因。草稿不可作廢（只能刪除）。作廢框得勾選「作廢後照這張再開」：作廢成功後直接進 `/projects/:projectId/sheets/new?from=:sheetId`（只帶基本資料，R31），用於判定判錯的補救。 | 必須 | `KD-87` |
| SHT-R44 | 新權限碼 `inspection_task.delete_started`、`inspection_task.void_completed`（專案經理）；`inspection_task.delete_draft` 改名 `inspection_task.delete`（專案工程師）；5 個 `inspection_plan.*` 撤回。舊 alembic 版本檔不改。 | 必須 | `KD-87` |
| SHT-R45 | 被「現行已核發」報告收錄的單不可作廢，回 409 `inspection_task.in_issued_report` 與報告編號；只被待核發、產出中或草稿報告收錄時，作廢**必須**在同交易把該單移出收錄並標示預覽過期；歷史版（已被取代）不擋。查詢、鎖定與移出只呼叫報告線（`report-delivery` B3）依 RPT-R42 提供的 `report_refs_for_tasks(db, task_ids, *, include_unissued)`、`lock_open_reports_for_task(db, task_id)`、`detach_task_from_open_reports(db, task_id, report_ids, actor)`，本規格不重複實作；作廢任務依賴該任務。 | 必須 | `KD-87` |
| SHT-R46 | 完成後得更正基本資料（分項名稱、位置與位置補充、進場日、送貨單號、進貨數量與單位、實際檢查日）：工程師以上、原因必填、舊值保留；照片上的字不重畫；已核發報告不變。 | 必須 | 負責人定案 |
| SHT-R47 | 完成後判定與嚴重度不得更正；要改就作廢後「照這張再開」（R31）。備註、不適用原因、實測值與照片說明的更正沿用現有端點。 | 不得／必須 | 負責人定案 |
| SHT-R48 | 修改檢查表時，已完成的單一律不動（依 `KD-55` 的重新查核原則）；未完成的單（`DRAFT`、`PENDING`、`IN_PROGRESS`）由使用者選擇是否一起更新。一起更新時，比較基準是**該單目前的快照**：只改文字（名稱、說明、排序）的檢查項目保留已填結果與照片；**標準值**（數值或文字標準）有變時可選「重新查核」或「不重新查核」（沿用既有確認流程）；**增減實測欄、改單位、型別、日期時間格式、必填、起訖角色或照片張數**一律重新查核該項，不可選保留（同時有標準值與結構變動的項目，標準值項保留、結構變動項仍強制重填，不因此回 422）。重新查核時，該項舊結果標為「舊結果（標準已變更）」，其照片與暫存草稿同樣標為歷史（保留紀錄與檔案、不刪檔，不計入覆蓋與進度）並要重填；只有草稿、尚無正式結果的項目也必須納入重查選擇，影響預覽逐項與總計回傳 `draft_count`；被移除項目的結果、照片、草稿同樣留為歷史，不可默默消失。 | 必須 | `KD-55`；結構變動強制重查較嚴，為規格設計 |
| SHT-R49 | 位置、檢查表與檢查項目的名稱、標準改動不得改變已完成單的快照或結果。 | 不得 | R48 |
| SHT-R50 | 取鎖順序固定（見[鎖序](#鎖序)），與報告線的「生命週期 → 報告 → 單」相容；SQLite 與 PostgreSQL 都必須能序列化「先鎖再判斷」的寫入，並各有併發測試（含作廢對報告產製、核發）；重試必須重跑守門與授權。 | 必須 | #555 系列、#770 |
| SHT-R51 | 刪除與現場寫入競爭時，後取得鎖者在鎖內重判；結果衝突回 409，不得出現「刪掉了卻剛寫入」或「寫入後被刪」。 | 必須 | R41 |
| SHT-R52 | 操作紀錄事件依[事件表](#操作紀錄事件)；與資料變更同交易（ALG-R06）。舊事件名保留並標停用，不刪。 | 必須 | ALG-R06 |
| SHT-R53 | 改派得用於 `DRAFT`、`PENDING`、`IN_PROGRESS`；`COMPLETED`、`CANCELLED` 不可。清空指派僅 `DRAFT`。 | 必須／不得 | 沿用並收斂 |
| SHT-R54 | 修改（PATCH）的可改欄位依狀態：`DRAFT` 與 `PENDING`、`IN_PROGRESS` 可改[欄位表](#可修改欄位)所列者；`COMPLETED` 只能走更正基本資料；`CANCELLED` 不可改。請求須帶 `expected_row_version`，不符回 409 `inspection_task.version_conflict` 並帶目前內容。 | 必須 | 規格設計 |
| SHT-R55 | 專案結案或封存後，查驗資料唯讀，報告仍可操作；沿用 `guard_project_write` 與 `require_project_writable`，本規格不改。 | 必須 | KD-78 |
| SHT-R56 | 所有要求權限的端點**必須**在伺服器重新判斷；`allowed_actions` 只是顯示用的提示，不是授權。 | 必須 | PR-01 |
| SHT-R57 | 指派只是建議：同專案查核人員、工程師與經理都得開始與完成已派出的單；實際開始與完成的操作者**必須**記在單的欄位（`started_by`、`completed_by` 與快照），不得以指派人或操作紀錄取代。 | 必須 | IP-R05 移入 |
| SHT-R58 | 資訊可見範圍依角色：草稿單工程師以上才看得到（詳情對工程師以下回 404）；暫存草稿的內容查核人員以上才看得到；未核發的報告（待核發、產出中、草稿）查核人員以上才看得到。查閱人員看不到的東西，**所有數量一律排除**：清單、統計、概況、位置與批次的張數、進貨統計都用「依呼叫者角色可見的單」計算，`draft_count`、`by_view.DRAFT`、`reports.pending_issue`、`progress.draft_count`、`points[].draft` 對查閱人員不回傳或為空，`report_refs` 只含已核發的現行版（RPT-R24）。 | 必須 | PR-01、RPT-R24 |

### 暫存與填寫（R60～R79）

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SHT-R60 | 檢查項目尚未填齊時，得把已輸入的實測值、備註，以及已選的判定（`PASS`／`FAIL`／`NA`）、嚴重度、不適用種類與原因存成伺服器草稿 `result_drafts`（單、檢查項目、版本號、最後儲存者）；草稿可以是半填狀態（例如選了「不符合」還沒填嚴重度），重新進入時完整帶回。每單每檢查項目至多一筆。 | 得 | `KD-85` |
| SHT-R61 | 草稿不是結果：統計、報告、已判定數與缺失判斷**一律不讀**草稿；有效結果仍是目前的結果。有兩個例外：①「有沒有紀錄」（R41）把草稿算進去；②已有結果的項目被改判到一半時，草稿可與舊結果並存、填齊才取代——草稿存在期間該項計為**未填齊**（不計入 `complete_count`，完成預檢列 `draft_pending` 並擋下完成），舊結果在被取代前仍是目前結果（統計與報告照舊）。判定成功寫入結果的同交易**必須**刪除該項草稿。 | 不得／必須 | `KD-85` |
| SHT-R62 | 草稿以 `expected_version` 檢查衝突（新建帶空值），不符回 409 `result_draft.version_conflict` 並帶目前草稿；單不是 `IN_PROGRESS` 回 409 `inspection_result.task_locked`。 | 必須 | `KD-85` |
| SHT-R63 | 有草稿時單視為有紀錄，不可刪除（R41）；仍可作廢。 | 必須／不得 | `KD-85` |
| SHT-R64 | 不適用分兩種：`NONE` 無此項目（原因選填，可一次標多項）、`CANNOT_MEASURE` 應查但無法量測（原因必填）；不適用的項目免照片。 | 必須 | `KD-54` 修訂 |
| SHT-R65 | 不符合時嚴重度（`MINOR`、`MODERATE`、`SEVERE`）與說明必填，維持現行；判定值仍為 `PASS`、`FAIL`、`NA`。 | 必須 | 維持 |
| SHT-R66 | 超標提醒只在選「符合」後於前端就地提醒，不擋、不代判、不寫入任何資料、報告不印；伺服器不比對實測值與標準。 | 必須／不得 | #1276 |
| SHT-R67 | 每個檢查項目至少一張照片（不適用除外），一張照片得涵蓋多項；整體（總覽）照片選拍、不計覆蓋；覆蓋只算有效的照片與連結；完成檢查由伺服器判定。 | 必須 | KD-50、CMV-R08 |
| SHT-R68 | 實際檢查日 `inspection_date`：完成時填，預設今天（臺灣日期），可改為過去，不可晚於今天；報告印這個日期；系統另留登錄時間 `completed_at`，兩者不互相覆蓋；完成後修改實際檢查日走[更正基本資料](#單張動作)（工程師以上、原因必填、舊值保留、不得晚於今天）。 | 必須 | #1268 |
| SHT-R69 | 測試單只擋「結束早於開始」，以**整張單**比對：一張檢查表至多一個 `time_role=START` 與一個 `END` 的 `datetime` 欄（編輯器儲存時檢查，重複回 422 `project_inspection_item.time_role_duplicate`；兩欄可在不同檢查項目，因為開始與結束常是兩個項目）；寫入其中一欄時，若同一張單的另一欄已有值，結束不得早於開始（422 `inspection_result.end_before_start`，路徑指向正在寫入的欄）。完成預檢同樣檢查整張單，違規列為 `end_before_start` 問題；完成後更正日期時間實測值亦適用同一檢查，422 指向正在更正的欄位。持壓時間、壓力降不自動計算或換算。 | 必須／不得 | `KD-83`；整張單比對與錯誤碼為規格設計 |
| SHT-R70 | 代登維持現行（`proxy_entry`、可選實際檢查人，含外部姓名）。 | 必須 | CMV-R22 |
| SHT-R71 | 完成前修改判定、不適用種類／原因、不符合說明、嚴重度或實測值，**必須**在操作紀錄留前一版（`inspection_result.overwritten`）；首次填寫、內容相同的重送、符合項只改說明不記。 | 必須 | #1277 B |
| SHT-R72 | 照片尚未傳完時，畫面不得顯示「已暫存」，要顯示尚有幾張未上傳；照片上傳佇列屬現場層級，離開填寫頁後仍繼續；重新整理後的保留不在本版（#811）。 | 不得／必須 | 負責人定案 |
| SHT-R73 | 現場得從相簿一次選多張；拍照與相簿兩個入口都要保留（`capture_source` 必填）。 | 必須 | FEV-R26 |
| SHT-R74 | 缺失一處一筆（`result_deficiencies`），一個檢查項目可多筆；完成單時，伺服器為每個有效的 `FAIL` 結果自動建立第一筆。只在 `COMPLETED` 的單登記。每筆缺失都必須有嚴重度，含代業主登記；自動建立取自結果，「新增另一處」由登記人必選，不沿用預設。「新增另一處」的 API 於 0.8.0 提供，畫面可後續版本補。完成後更正不符合說明時，仍等於更正前文字、且未被報告選取或快照收錄的 AUTO 缺失說明，在同一交易同步並納入更正稽核；人工改過或已收錄者不動。 | 必須 | #1140 |
| SHT-R75 | 改善紀錄 `deficiency_follow_ups` 只增不改；狀態為 `IMPROVING` 改善中、`IMPROVED` 已改善；說明不論「改善中」或「已改善」都必填（沿用 CMV-R13，不弱化），`IMPROVED` 另須至少一張改善後照片；未通過＝再登記一筆 `IMPROVING`。缺失狀態由最新一筆推導（無紀錄＝待處理）。 | 必須 | #1140 |
| SHT-R76 | 查核人員以上得登記 `IMPROVING` 與補照片；`IMPROVED` 限工程師以上；新增另一處缺失限工程師以上。 | 必須 | CMV-R16 |
| SHT-R77 | 處置方式 `method` 選填單選：`INTAKE`＝`RETURN` 退貨、`EXCHANGE` 換貨、`RECHECK` 複驗；`BUILD`＝`REPAIR` 修復、`REWORK` 拆除重做；`TEST`＝`RETEST` 修復後重測；各類型另可選 `OTHER`。 | 必須 | 負責人定案 |

### 清單、概況、逾期與前端（R80～R99）

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SHT-R80 | 專案查驗單清單以資料庫篩選與排序、cursor 分頁；篩選見[清單與統計](#清單與統計)；不得取回後在程式內過濾。 | 必須 | API-R08 |
| SHT-R81 | 清單排序固定：有缺失待處理者在前，再依狀態（待填、進行中、草稿、已完成），再依建立時間與 UUID；已作廢單不在主清單，另在收合區按需讀取。 | 必須 | 規格設計 |
| SHT-R82 | 清單每列回傳顯示所需的事實（類型、系統、進度、缺失數、逾期、報告引用、`allowed_actions`）；「下一步」文字由前端依事實推導，後端不回文案。 | 必須／不得 | 規格設計 |
| SHT-R83 | 清單與概況的數字**必須**同一個判定來源：概況的卡片數字等於帶同樣條件的清單載入全部後的張數。 | 必須 | IP-R18、#1275 |
| SHT-R84 | 概況回傳五張卡（現場待填、缺失待處理、可出報告、我派的未完成、逾期）、系統×類型矩陣、報告卡與開始使用步驟；草稿不計入矩陣，作廢不計。 | 必須 | 規格設計 |
| SHT-R85 | 缺失待處理＝已完成單且至少一筆缺失尚未 `IMPROVED`（含改善中）；**完成＝已完成且沒有未改善缺失**（缺失全部已改善，或本來就沒有缺失）。已完成但有未改善缺失者不算完成，也不在「完成」晶片。 | 必須 | #1275 |
| SHT-R86 | 逾期＝`due_date` 早於臺灣今天，且狀態為 `PENDING` 或 `IN_PROGRESS`；唯一判定入口為 `overdue_sheets` 服務，概況、清單、郵件與管理台都使用它，前端不自行計算。預定完成日只做固定日期，不做「某事之後 N 天」。 | 必須／不得 | KD-74、KD-80（改以單計） |
| SHT-R87 | 逾期彙整信改以單計、每專案一段；收件人與開關沿用 ADM-R86；不因改日期即時寄信。 | 必須 | KD-80 |
| SHT-R88 | 「我的查驗單」跨專案、預設「派給我」，可切「全部」；回傳進度（含 `complete_count`）、類型、系統、位置與樓層、預定完成日；已完成不限 14 天；補改善後照片的單在頂端提示。清單上方有一排樓層鈕，附各樓層張數，可與狀態晶片、搜尋並用；API 支援 `floor` 篩選與各樓層張數（見[清單與統計](#清單與統計)）。卡片上直接有「開始填寫」「繼續填寫」，進到第一個沒填齊的項目；只有別人的單才先問一次。 | 必須 | 規格設計 |
| SHT-R89 | 專案頁籤依序為：概況、查驗單、檢查表、報告、成員。全站導覽為：我的查驗單、我的專案、檢查表範本；登入落點維持現行。路由見[前端](#前端)。 | 必須 | `KD-82` |
| SHT-R90 | 角色顯示名稱：專案查閱人員、專案查核人員、專案工程師、專案經理（工地經理）。權限仍為四層逐層包含。 | 必須 | KD-78 |
| SHT-R91 | 名詞以[名詞常數表](#名詞常數表)為準，前端字串集中一處，不在各頁散寫。 | 必須 | 規格設計 |
| SHT-R92 | 狀態句分兩種：查驗單清單、我的查驗單、概況、逐項填寫、完成前檢視與管理頁用**一行**（「現在」加「下一步」）；單頁（內業與現場）與報告頁才用「這是／現在／下一步」三句（見[各頁區塊與狀態句](#各頁區塊與狀態句)）。教學導覽與限時消失的提示不做，結果一律用就近的 `Notice`（UDS-R18）。 | 必須／不得 | UDS |
| SHT-R93 | 新外殼**必須**保留的既有功能，逐項驗收（SHT-AC93）。 | 必須 | 負責人定案 |
| SHT-R94 | 查閱人員能力維持現況（看進度、結果、已核發報告）；本版不收窄，業主只看報告的限制隨 v0.8.1 與業主帳號一起做，之前不開業主帳號。 | 必須 | 負責人定案 |
| SHT-R95 | 舊頁面與舊路由全部移除、不轉址、不並存。 | 必須 | 規格治理 |
| SHT-R96 | **示範畫面是最低標準**：流程、位置、用語與操作步驟數都不得比示範畫面差，只可更好；各畫面任務在合併前逐項對照（見計畫的「示範畫面對照」驗收），有較差不得合併。版面可量測的規則（文字不重疊、按鈕不直排、日期不斷行、欄位對齊、手機第一筆資料起點）由 `ui-design-system` 的 UDS-R42 定義，本規格各頁的版面條件是它的具體化。 | 必須 | 負責人定案 |
| SHT-R97 | 開單流程：「建立並派出」不再跳確認框，靠預覽與「復原這批」；初次進入自動帶入最近用過的類型與檢查表、及其系統（檢查表沒設預設系統時帶上一張單的系統）；後續自動帶入只補尚未選的欄位，不覆蓋既有類型、檢查表或系統；切換類型及單張／多張頁仍保留各列已選的檢查表，類型不同就在欄位旁說明，由使用者確認或改選；就地新增位置、就地從檢查表範本挑選，都不離開頁面；「一張」與「一次多張」可切換且不丟已填內容；完成後同頁顯示已派出幾張、逐張清單、「再開一張同樣的」「復原這批」。一次多張的共用設定含進場日，每列可另選派給與檢查表，位置選單在該列下方展開、不擠開旁邊的欄位。 | 必須 | 負責人定案；自動帶入及保留選擇段落為協調者澄清（#1305），非負責人裁定 |
| SHT-R98 | 填寫頁固定底列［暫存離開］與依目前項狀態切換的［下一項］／［完成查驗］／缺項導引；照片與必填值填齊後立即更新輸入預覽，但須明示未確認項數與正式進度。只有目前項的明確確認或本次已確認的同內容、同版次才可轉正式；其他項、重開或其他裝置的草稿保留，完成前逐項看過，不因導覽或整張暫存默默升格。正常最後一項確認後可直接完成，不需回上一項。暫存離開回「我的查驗單」並保留篩選，未傳照片依 R72 顯示；沿用上一張照片與每項照片規則不變。 | 必須 | 原流程依負責人定案；確認時點與範圍依 #1305 協調者判斷 |
| SHT-R99 | 操作次數不得多於示範畫面，點、選、輸入各算 1 次：開一張 5、一次三張 9（貼上 8）、填三項並完成 11、拍一張並暫存回總表 3、從清單勾一張做報告 3；以 E2E 腳本計數作為驗收（SHT-AC96）。 | 必須 | 負責人定案 |

### 位置與進貨（R100～R119）

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| SHT-R100 | `ProjectZone` 新增樓層 `floor`（選填，不從名稱推測）、種類 `kind`（`ZONE`、`WHOLE`）、`is_active`；名稱同專案不重複（沿用）。 | 必須 | `KD-82` |
| SHT-R101 | 每個專案恰有一個內建 `WHOLE` 位置「跨區／整棟」：專案建立時產生、升級時為既有專案補上；不可改名、停用或刪除。 | 必須／不得 | `KD-82` |
| SHT-R102 | 位置可改名；改名後所有單的顯示隨之改變（單以 id 引用）。 | 必須 | 規格設計 |
| SHT-R103 | 位置可停用與恢復：停用後新開單選不到；已有單不受影響；停用寫 `project_zone.active_changed`。被單引用的位置不可刪除，回 409 `project_zone.in_use` 並建議停用。 | 必須／不得 | 規格設計 |
| SHT-R104 | 位置可一次貼上多個，格式見[位置貼上欄位](#位置貼上欄位)；全有全無。 | 得 | 負責人定案 |
| SHT-R105 | 進貨數量統計：只有專案經理與專案查閱人員兩種角色可看，以**明確角色清單**判斷、不用四層逐層包含（Admin 放行）；專案工程師與查核人員 API 回 403，畫面不出現入口；依「名稱＋單位」加總（名稱 trim、casefold 比對）；草稿與已作廢不計；用 Decimal 在程式內加總，不用 SQL `SUM`；不是庫存，不扣領用，也不印在報告上。 | 必須／不得 | `KD-84` |
| SHT-R106 | 統計另列：其中還沒查完的數量、含退貨或換貨處置的單數、沒填數量的進料單；退換貨只標示，不自動扣。 | 必須 | `KD-84` |

## 資料

型別以「邏輯型別」寫（`uuid`、`str(n)`、`date`、`utc`、`bool`、`int`、`dec(12,3)`、`json`）；實作用 SQLAlchemy 內建型別。每張表沿用 `AuditMixin`／`TimestampedBase`（`id`、`created_at`、`updated_at`、`created_by`、`updated_by`），下表不再重列。可空欄位標「空」。

### inspection_tasks

保留既有欄位：`id`、`project_id`、`zone_id`、`name`、`location_text`、`status`、`dispatched_at`、`cancelled_from_status`、`cancellation_reason`、`assignee_id`、`started_by`、`started_by_snapshot`、`started_at`、`completed_by`、`completed_at`、`completed_by_snapshot`、`proxy_entry`、`actual_inspector`、`actual_inspector_identity_type`、`actual_inspector_project_member_id`、`actual_inspector_user_id`、`inspection_level`。撤回：`plan_id` 與其複合外鍵、`name` 的 `server_default`、`eager_defaults=False`。

| 欄位 | 型別 | 可空 | 限制 | 說明 |
|---|---|---|---|---|
| `name` | str(128) | 否 | trim 後 1～128 | 分項名稱；可重複，不加唯一限制 |
| `name_key` | str(512) | 否 | `name` trim 後 casefold，由伺服器維護 | 進貨統計分組、同名查詢、`name_exact` 篩選一律用它（同一個正規化） |
| `inspection_type` | str(8) | 否 | `INTAKE`／`BUILD`／`TEST` | 建立後不可改 |
| `system_name` | str(64) | 否 | trim 後 1～64 | 系統中文名稱快照 |
| `system_code` | str(16) | 空 | `[A-Za-z0-9_-]{1,16}`，trim 後存放 | 系統代碼快照（R05） |
| `phase` | str(8) | 空 | `BEFORE`／`DURING`／`AFTER`；`INTAKE` 必須為空 | 時機（R04） |
| `due_date` | date | 空 | — | 預定完成日，固定日期 |
| `batch_id` | uuid | 空 | 與 `project_id` 複合 FK → `inspection_batches`，`RESTRICT` | 批次標籤 |
| `zone_id` | uuid | 空 | `BUILD` 必須非空；複合 FK → `project_zones`，`RESTRICT`（沿用） | 位置 |
| `location_text` | str(256) | 空 | 沿用 | 位置補充 |
| `arrival_date` | date | 空 | 只限 `INTAKE` | 進場日 |
| `delivery_no` | str(64) | 空 | 只限 `INTAKE` | 送貨單號 |
| `storage_location` | str(128) | 空 | 只限 `INTAKE` | 存放位置 |
| `received_qty` | dec(12,3) | 空 | `> 0` 且 `<= 999999999.999`；只限 `INTAKE`；與單位同空或同有 | 進貨數量（SQLite 對大數會失真，故縮位數；統計以 Decimal 加總） |
| `received_qty_unit` | str(16) | 空 | trim 後 1～16 | 單位 |
| `medium` | str(64) | 空 | 只限 `TEST` | 介質 |
| `test_pressure` | str(64) | 空 | 只限 `TEST` | 測試壓力（文字） |
| `inspection_date` | date | 空 | 完成時必填；不晚於臺灣今天 | 實際檢查日（R68） |
| `status` | str(16) | 否 | `DRAFT`／`PENDING`／`IN_PROGRESS`／`COMPLETED`／`CANCELLED` | 沿用 |
| `cancelled_from_status` | str(16) | 空 | `PENDING`／`IN_PROGRESS`／`COMPLETED`（原只有前兩者，放寬） | 作廢前狀態 |
| `cancelled_at`、`cancelled_by` | utc、uuid | 空 | 與 `CANCELLED` 同空同有 | 作廢時間與操作者 |
| `dispatched_by` | uuid | 空 | FK → `users` | 派出人（原只在 `updated_by`，會被蓋掉） |
| `creation_group_id` | uuid | 否 | — | 同一次開單；單張開單也有 |
| `row_version` | int | 否 | `>= 1`，預設 1 | 樂觀鎖（R54） |

索引與約束：

- 唯一：`(id, project_id)`（沿用）。
- 索引：`(project_id, status, created_at, id)`、`(project_id, inspection_type, system_name)`、`(assignee_id)`、`(batch_id)`、`(creation_group_id)`、`(dispatched_by)`；進貨統計與同名查詢 `(project_id, inspection_type, name_key, received_qty_unit)`；逾期 `(project_id, due_date)` 部分索引，條件 `status IN ('PENDING','IN_PROGRESS')`（SQLite 與 PostgreSQL 都用部分索引，前例見報告表的單一現行版索引）。
- CHECK（名稱以 `inspection_task_` 開頭）：`status` 列舉；`inspection_type` 列舉；`phase` 列舉且 `INTAKE` 時為空；`BUILD` 時 `zone_id` 非空；進料欄位（`arrival_date`、`delivery_no`、`storage_location`、`received_qty`、`received_qty_unit`）非 `INTAKE` 時全空；`medium`、`test_pressure` 非 `TEST` 時全空；`received_qty > 0`；數量與單位同空同有；作廢一致性（`CANCELLED` 時 `cancelled_from_status`、`cancellation_reason`（trim 非空）、`cancelled_at`、`cancelled_by` 皆非空，否則皆空）。
- 「`inspection_level`」沿用建立時依專案本公司角色帶入的規則。

### inspection_batches（新）

| 欄位 | 型別 | 可空 | 限制 |
|---|---|---|---|
| `project_id` | uuid | 否 | FK → `projects`，`CASCADE` |
| `name` | str(64) | 否 | trim 後 1～64 |
| `name_key` | str(256) | 否 | `name` 的 casefold；`(project_id, name_key)` 唯一 |

另有唯一 `(project_id, id)` 供單的複合 FK。無狀態、日期或封存欄位。

### project_zones（保留表加欄）

| 欄位 | 型別 | 可空 | 限制 |
|---|---|---|---|
| `floor` | str(32) | 空 | 樓層，使用者填寫，不從名稱推測 |
| `kind` | str(8) | 否 | `ZONE`／`WHOLE`，預設 `ZONE`；CHECK 只允許這兩個值 |
| `is_active` | bool | 否 | 預設 true |

另加：部分唯一索引「每專案至多一個 `kind='WHOLE'`」、索引 `(project_id, is_active)`。升級時為每個既有專案補一筆內建 `WHOLE`（名稱「跨區／整棟」）；專案已有同名位置時，把該位置改名為「跨區／整棟（原有）」再補，改名寫 `project_zone.updated`；「（原有）」名稱也被該專案占用時，依序改成「跨區／整棟（原有 2）」「（原有 3）」…，直到不撞名。補列與改名事件的操作者是內建系統帳號；找不到唯一的系統帳號時（不完整的資料庫）改用該專案的建立者，不中止升級。

### 檢查表與範本庫（保留表加欄）

| 表 | 新欄位 |
|---|---|
| `project_inspection_items` | `inspection_type` str(8) 空（列舉同上；CHECK 只允許空或 `INTAKE`／`BUILD`／`TEST`）、`default_system_name` str(64) 空、`default_system_code` str(16) 空；`default_system_name` 由 `source_system_name` 回填（超過 64 字截斷） |
| `template_items` | `inspection_type` str(8) 空（CHECK 同上） |
| `template_systems` | `code` str(16) 空：`[A-Za-z0-9_-]{1,16}`，trim 後存放；唯一索引 `(lower(trim(code)))`（只對非空值），全庫不重複。範本庫維護的 API 與畫面接受與回傳 `code`，重複回 409 `template_system.code_conflict`（由 `template-system` 的下一批修訂接收條文） |
| `template_measurement_fields`、`project_measurement_fields`、`task_snapshot_measurement_fields`（**M1 只加前兩張**；`task_snapshot_measurement_fields` 屬任務域，M2 重建時直接帶入同樣三欄與約束） | `required` bool 否預設 true；`value_format` str(8) 否預設 `PLAIN`，CHECK `PLAIN`／`DATETIME`；`time_role` str(8) 空；`field_type` 的 CHECK **不改**（維持 `text`／`number`）；CHECK：`time_role` 非空時 `value_format='DATETIME'` 且值為 `START`／`END`；`DATETIME` 時 `field_type='text'` 且 `unit` 為空 |

- 既有檢查表的 `inspection_type` 回填為空：它們在各類型的挑選清單都出現，並標「請補類型」，補上後才只在該類型出現。
- 日期時間不放寬 `field_type`，改以 `value_format='DATETIME'`（搭配 `field_type='text'`）表示，所以 M1 只用 ADD COLUMN，不重建任何保留表。**API 的 `field_type` 仍是 `text`／`number`／`datetime`**：讀出時 `DATETIME` 輸出為 `datetime`，寫入時 `datetime` 存為 `text`＋`DATETIME`。
- 專案內檢查表名稱不可重複（trim、casefold；沿用 IP-R22、R25 的服務層檢查，移至 `template-system`）；得另加資料庫唯一索引 `(project_id, lower(trim(title)))`，與 #384 併案評估。

### inspection_results（重建）

沿用既有欄位與「每個 `(task_id, source_point_id)` 至多一筆有效結果」約束，變更如下。

| 欄位 | 型別 | 可空 | 限制 | 說明 |
|---|---|---|---|---|
| `outcome` | str(4) | 否 | `PASS`／`FAIL`／`NA` | 沿用 |
| `severity` | str(8) | 空 | `FAIL` 必填；`MINOR`／`MODERATE`／`SEVERE` | 沿用 |
| `na_kind` | str(16) | 空 | `outcome='NA'` 時必填：`NONE`／`CANNOT_MEASURE`；否則為空 | 新 |
| `na_reason` | str(500) | 空 | `CANNOT_MEASURE` 時 trim 後非空；`NONE` 選填；非 `NA` 為空 | 放寬 |
| `filled_by_snapshot`、`judged_by_snapshot` | json | 否 | 身分快照（姓名、公司、部門、是否外部協力） | 取代 `recorded_by_snapshot`；目前兩者相同 |
| `voided_at`、`void_reason` | utc、str(32) | 空 | `void_reason='STANDARD_CHANGED'`（沿用） | 舊結果（標準已變更） |

`result_measurements` 沿用（`value` 最長 500 字）；`datetime` 欄的值格式見 R19，由服務層驗證。

### result_drafts（新）

| 欄位 | 型別 | 可空 | 限制 |
|---|---|---|---|
| `project_id`、`task_id` | uuid | 否 | 與單的複合 FK，`RESTRICT` |
| `source_point_id` | uuid | 否 | 檢查項目；有效草稿（`voided_at` 為空）每 `(task_id, source_point_id)` 至多一筆（部分唯一索引） |
| `version` | int | 否 | `>= 1`，每次儲存加 1 |
| `comment` | str(1000) | 空 | 備註 |
| `outcome` | str(4) | 空 | `PASS`／`FAIL`／`NA`；已選的判定，仍不算結果 |
| `severity` | str(8) | 空 | `MINOR`／`MODERATE`／`SEVERE`；非空時 `outcome` 必須是 `FAIL` |
| `na_kind` | str(16) | 空 | `NONE`／`CANNOT_MEASURE`；非空時 `outcome` 必須是 `NA` |
| `na_reason` | str(500) | 空 | 不適用原因；`na_kind` 為空時必須為空 |
| `measurements` | json | 否 | `[{field_id, value}]`，最多 50 欄、每欄 500 字；預設空陣列 |
| `saved_by`、`saved_by_snapshot` | uuid、json | 否 | 最後儲存者 |
| `voided_at`、`void_reason` | utc、str(32) | 空 | 檢查表套用使該項重新查核或被移除時，草稿標為歷史（`void_reason='STANDARD_CHANGED'`），不刪除、不再算有效草稿；仍算「有紀錄」（R41） |

### result_deficiencies 與 deficiency_follow_ups（新，取代 `result_follow_ups`）

`result_deficiencies`：

| 欄位 | 型別 | 可空 | 限制 |
|---|---|---|---|
| `project_id`、`task_id` | uuid | 否 | 與單的複合 FK，`RESTRICT` |
| `result_id` | uuid | 否 | FK → `inspection_results`，`RESTRICT`；必須是 `FAIL` 結果 |
| `source_point_id` | uuid | 否 | 冗餘，供查詢 |
| `seq` | int | 否 | 同一結果內從 1 起；`(result_id, seq)` 唯一 |
| `place_note` | str(200) | 空 | 這一處在哪裡 |
| `description` | str(1000) | 否 | trim 非空；自動建立者取結果的說明 |
| `severity` | str(8) | 否 | 每筆必填；自動缺失取自結果當時嚴重度，手動缺失由登記人選擇 |
| `origin` | str(8) | 否 | `AUTO`（完成時建立）／`MANUAL` |
| `created_by_snapshot` | json | 否 | `AUTO` 為完成者 |

`deficiency_follow_ups`（只增不改，禁止 UPDATE 與 DELETE；重送同鍵回放 `response`）：

| 欄位 | 型別 | 可空 | 限制 |
|---|---|---|---|
| `deficiency_id` | uuid | 否 | FK → `result_deficiencies`，`RESTRICT` |
| `state` | str(16) | 否 | `IMPROVING`／`IMPROVED` |
| `method` | str(16) | 空 | 列舉見[代碼](#代碼列舉)；是否符合類型由服務層驗證 |
| `note` | str(1000) | 否 | trim 後非空 |
| `upload_key` | uuid | 否 | 冪等鍵；`(deficiency_id, upload_key)` 唯一 |
| `request_fingerprint` | str(64) | 否 | 內容指紋（狀態、處置方式、說明、照片識別） |
| `response` | json | 否 | 原回應（重送時回放） |
| `created_by_snapshot` | json | 否 | |

照片沿用 `evidence.follow_up_id`，其 FK 改指 `deficiency_follow_ups`。「`IMPROVED` 須至少一張照片」在同交易內以 `follow_up_id` 計數驗證。

### 其他重建表

- `idempotency_requests`（新，共用）：`project_id`、`created_by`、`purpose`（str(32)，例如 `SHEET_OPEN`、`REPORT_BATCH_CREATE`）、`idempotency_key`（uuid）、`request_fingerprint`（str(64)，SHA-256 十六進位）、`response`（json，原回應）、`resource_group_id`（uuid，空；開單時為 `creation_group_id`）、`undone_at`（utc，空）；`(project_id, created_by, purpose, idempotency_key)` 唯一。保留至少 24 小時，超過 30 天得清除。
- `task_corrections`：`target_type` 加 `TASK_META`（更正基本資料；`before`／`after` 只放有變動的欄位，`reason` 必填）。其餘沿用。
- `task_requirement_snapshots` 與 5 張 `task_snapshot_*`：結構沿用，measurement field 表加欄如上；快照以 `source_point_id`、`source_field_id` 對回檢查表。
- `audit_logs` 新增 `task_id`（uuid，空，索引 `(task_id, created_at)`，M1 以 ADD COLUMN 加上；舊事件為空）：所有主體屬於某張單的事件寫入時一併帶 `task_id`，供 `GET …/events` 查詢；不設外鍵（稽核紀錄須在單被刪除後仍保留），舊事件的 `task_id` 保持空值、不回填；不改既有欄位與不可變規則。
- `evidence`：結構沿用，新增 `deficiency_id`（uuid，空，FK → `result_deficiencies`，`RESTRICT`；改善照片必填、其他照片必須為空），且 `follow_up_id` 非空時 `deficiency_id` 必須非空；`request_fingerprint` 的計算納入 `deficiency_id`；`follow_up_id` 的 FK 改指 `deficiency_follow_ups`。`evidence_variants`、`task_inspection_items`：結構沿用；`task_inspection_items.needs_reinspection` 本版暫留、恆為 false 且不對外輸出，待報告線 B4a 不再讀取後移除，「待重填」由「該項無有效結果且有 `STANDARD_CHANGED` 舊結果」推導。`evidence_point_links` 新增 `voided_at`（utc，空）、`void_reason`（str(32)，空，值 `STANDARD_CHANGED`，兩欄同空同有）：檢查表套用使某項重新查核或被移除時，只把該項的連結標為歷史；照片覆蓋、`photo_count`、完成預檢、報告只算**有效連結**（`voided_at` 為空）；整張照片（`evidence.voided_at`）只有在它沒有任何有效連結時才標為歷史。

### 代碼列舉

| 欄位 | 值 | 畫面 |
|---|---|---|
| 類型 `inspection_type` | `INTAKE`／`BUILD`／`TEST` | 進料／施工／測試 |
| 時機 `phase` | `BEFORE`／`DURING`／`AFTER` | 施工前／施工中／施工完成 |
| 狀態 `status` | `DRAFT`／`PENDING`／`IN_PROGRESS`／`COMPLETED`／`CANCELLED` | 草稿（還沒派出）／待填／進行中／已完成／已作廢 |
| 判定 `outcome` | `PASS`／`FAIL`／`NA` | 符合／不符合／不適用 |
| 嚴重度 `severity` | `MINOR`／`MODERATE`／`SEVERE` | 輕微／一般／嚴重 |
| 不適用種類 `na_kind` | `NONE`／`CANNOT_MEASURE` | 無此項目／應查但無法量測 |
| 位置種類 `kind` | `ZONE`／`WHOLE` | 位置／跨區／整棟 |
| 實測欄型別 `field_type` | `text`／`number`／`datetime` | 填文字／填數值／填日期與時間（不選＝只判符合或不符合） |
| 起訖角色 `time_role` | `START`／`END` | 開始／結束 |
| 改善狀態 `state` | `IMPROVING`／`IMPROVED`（無紀錄＝待處理，API 以 `OPEN` 表示） | 待處理／改善中／已改善 |
| 處置方式 `method` | `RETURN`／`EXCHANGE`／`RECHECK`／`REPAIR`／`REWORK`／`RETEST`／`OTHER` | 退貨／換貨／複驗／修復／拆除重做／修復後重測／其他 |
| 缺失來源 `origin` | `AUTO`／`MANUAL` | （不對外） |

### 升級與保護

**重置範圍**（SHT-R12）：

- 任務域 16 張：`inspection_plans`、`inspection_tasks`、`task_inspection_items`、`task_requirement_snapshots`、`task_snapshot_points`、`task_snapshot_text_standards`、`task_snapshot_numeric_standards`、`task_snapshot_measurement_fields`、`task_snapshot_evidence_requirements`、`inspection_results`、`result_measurements`、`result_follow_ups`、`task_corrections`、`evidence`、`evidence_variants`、`evidence_point_links`。
- 報告域 8 張（只刪資料列，結構保留；有外鍵指向被重建表者先移除再原樣建回）：`reports`、`report_series`、`report_snapshots`、`report_generation_attempts`、`report_selections`、`report_company_role_mappings`、`report_photo_blobs`、`report_photo_references`。
- 保留：`users`、公司、專案與成員、`project_zones`、`project_inspection_*`、`project_*_standards`、`project_measurement_fields`、`project_evidence_requirements`、`project_inspection_item_changes`、`template_*`、`report_templates` 與其版本／租約、`audit_logs`、`report_sequences`（M2 先併入所有系列的編號高水位，見 R12）、郵件與認證各表。
- 重建後新增：`inspection_batches`、`result_drafts`、`result_deficiencies`、`deficiency_follow_ups`、共用的 `idempotency_requests`；報告域新增欄位與新表（含 `report_events`）由 `report-delivery` 的 M3 定義。

**migration 切法**（每個 PR 至多一支，依序接 head）：

| 代號 | 內容 | SQLite 重建 |
|---|---|---|
| M0 | 不是 migration：先合併「有資料的 v0.7.7 資料庫」升級測試（R15） | — |
| M1 | 先過保護閘門（R13）；保留表加欄：`project_zones`（`floor`、`kind`、`is_active`、`WHOLE` 部分唯一索引與補列）、`template_systems.code` 與其唯一索引、檢查表與範本庫項目（類型、預設系統）、兩張保留的 measurement field 表（範本、專案；`required`、`value_format`、`time_role`；快照表的同樣三欄由 M2 重建時帶入）、各列舉欄位的 CHECK（以 ADD COLUMN 內嵌，SQLite 不重建表）、`audit_logs.task_id` 與其索引 | 無（只 ADD COLUMN 與建索引） |
| M2 | 任務域重置，動作順序固定：①（SQLite）第一個動作就 `PRAGMA foreign_keys=OFF`，必須在任何資料變更之前；②再查一次保護閘門（R13）；③依 RPT-R43 把所有報告系列編號併入 `report_sequences`；④刪報告域 8 張表的資料列——**先拆除** `reports.snapshot_id` 與 `reports` 自我外鍵（PostgreSQL 為 drop constraint，SQLite 因關了外鍵直接刪），**不用**清空 `snapshot_id` 的做法（會撞已核發 CHECK），刪完原樣建回，前後結構相同；⑤依外鍵反序 drop 任務域 16 張，建新結構（含 `task_snapshot_measurement_fields` 的 `required`、`value_format`、`time_role` 三欄與約束，M1 沒有加）與 `idempotency_requests`；有外鍵指向被重建表的報告表先移除再原樣建回，`alembic check` 無差異；⑥SQLite 在提交前先跑 `PRAGMA foreign_key_check`（有違規就中止回滾），提交後才 `PRAGMA foreign_keys=ON`（同一交易內開回外鍵無效） | 無（只 drop／create） |
| M3 | 報告域只加欄與建新表（`report-delivery` 負責，如 `report_events`）；依賴 M2，兩者同屬 0.8.0，不單獨部署 | 無（只 ADD COLUMN 與 create） |

**保護閘門**（R13）：M1 開頭與 M2 開頭各查一次——將被清空的 24 張表（任務域 16 張，含計畫與所有從屬表；報告域 8 張）逐張檢查，任一張有資料列，且沒設 `INSPECTFLOW_ALLOW_DOMAIN_RESET=1` 就丟錯，訊息寫明「會刪除所有查驗單與報告」「請先備份」。閘門失敗時 0.8.0 的升級沒有做任何變更：`alembic_version` 停在 v0.7.7 的版本、全部資料不變，v0.7.7 程式仍可啟動（只靠閘門在第一支 migration 做到）；從更早版本直接升級時，更早版本的升級已先生效，原本的舊版可能已無法啟動，要回舊版須還原升級前的備份，訊息要這樣說，不得宣稱「舊版可照常啟動」。訊息同時給出明確同意的做法：容器部署 `docker compose run --rm --no-deps -e INSPECTFLOW_ALLOW_DOMAIN_RESET=1 migrate`（旗標必須以 `-e` 傳進容器，放在 compose 指令前面傳不進去），直接執行 alembic 則 `INSPECTFLOW_ALLOW_DOMAIN_RESET=1 alembic upgrade head`。環境變數只在升級當次設定，不進 compose 預設值。M1 的 downgrade 同樣先檢查：已有資料引用內建 `WHOLE` 位置時，在任何變更之前中止並請還原備份。

## 狀態與動作

### 轉換

| 動作 | 從 | 到 | 條件 |
|---|---|---|---|
| 派出 `:dispatch` | `DRAFT` | `PENDING` | 必須有指派人；寫 `dispatched_at`、`dispatched_by` |
| 開始 `:start` | `PENDING` | `IN_PROGRESS` | 查核人員以上；寫 `started_by`、`started_at` |
| 完成 `:complete` | `IN_PROGRESS` | `COMPLETED` | 伺服器預檢全過（CMV-R09）；寫 `inspection_date`；建立自動缺失（R74） |
| 作廢 `:cancel` | `PENDING`、`IN_PROGRESS`、`COMPLETED` | `CANCELLED` | 原因必填；記 `cancelled_from_status`；報告守門（R45） |
| 恢復 `:restore` | `CANCELLED` | 作廢前狀態 | 結果、照片不變；不重算快照 |
| 刪除 `DELETE` | 見矩陣 | （硬刪除） | 鎖內重判有無紀錄 |

`COMPLETED` 不可回到 `IN_PROGRESS`（撤回 KD-55 的「完成單退回進行中」）。

### 動作矩陣

| 單的狀態 | 刪除 | 作廢 | 恢復 |
|---|---|---|---|
| 草稿 | 工程師 | — | — |
| 待填（未開始） | 工程師 | 工程師 | — |
| 進行中、無紀錄 | 經理 | 工程師 | — |
| 進行中、有紀錄 | 不可 | 工程師 | — |
| 已完成 | 不可 | 經理 | — |
| 已作廢、無紀錄 | 作廢前未開始：工程師；其餘：經理 | — | 工程師 |
| 已作廢、有紀錄 | 不可 | — | 作廢前已完成：經理；其餘：工程師 |

- 「工程師」＝專案工程師以上（碼 `inspection_task.delete`、`inspection_task.cancel`）；「經理」＝專案經理（碼 `inspection_task.delete_started`、`inspection_task.void_completed`）。四層逐層包含，經理自然也能做工程師的事。
- 「作廢前未開始」＝ `cancelled_from_status = 'PENDING'`。
- Admin 依現行規則放行。結案或封存的專案一律唯讀（R55）。
- 刪除成功時，`inspection_task.deleted` 事件的 `before` 帶 `status`、類型、系統、位置、指派人、`started_by`、批次與 `creation_group_id`。

### 可修改欄位

`PATCH /inspection-tasks/{id}`（碼 `inspection_task.manage`）：

| 欄位 | `DRAFT` | `PENDING`／`IN_PROGRESS` | `COMPLETED` | `CANCELLED` |
|---|---|---|---|---|
| `name`、`system`、`phase`、`due_date`、`batch_id`、`location_text` | 可 | 可 | 否（走更正） | 否 |
| `zone_id` | 可 | 可 | 否（走更正） | 否 |
| 進料與測試專用欄位 | 可 | 可 | 否（走更正；僅進場日、送貨單號、數量與單位） | 否 |
| 指派人 | 走 `:assign` | 走 `:assign` | 否 | 否 |
| 類型、檢查表 | 否 | 否 | 否 | 否 |

可改欄位依類型檢查；改位置時 `BUILD` 仍須有位置。已派出的單改完後現場看到新內容；位置只改這一張。

### 鎖序

目的：計畫鎖拿掉後，SQLite 與 PostgreSQL 都要能序列化「先鎖、再判斷、再寫」，並與報告線既有的鎖序相容（`report_state.py` 的 `lock_report_row`：生命週期 → 報告 → 單）。

1. **取鎖順序（全域固定，由上到下，與報告線與現有程式一致）**：⓪專案生命週期（沿用 `guard_project_write`／`require_project_writable`，持有到提交）→ 報告樣板列 → ①所涉的報告列（依 `id` 升冪）→ ②所涉的 `project_inspection_items` 列（依 `id` 升冪）→ ③所涉的 `inspection_tasks` 列（依 `id` 升冪）→ ④該單底下的子列（`result_drafts`、`inspection_results`、`result_deficiencies`，依 `(task_id, source_point_id)` 升冪）→ 位置列（共享鎖）→ 專案列（共享鎖）→ 報告系列與編號序列。不得反向取鎖；持有後面一層時不得再取前面一層。專案列與位置**放在最後**，這是現有程式的順序；報告收尾持檢查表與單之後才等專案列，若把專案列提前會與之死結。
2. **作廢與報告**：只呼叫報告線的三個函式（簽章以 RPT-R42 為準）：`lock_open_reports_for_task(db, task_id)` 在鎖單之前呼叫，查出收錄該單的草稿、產出中與待核發報告並依 `id` 升冪鎖住（①）；再鎖單（③）；然後 `detach_task_from_open_reports(db, task_id, report_ids, actor)` 在鎖後重查收錄集合，與先前不同就丟可重試例外，整筆回滾重來（最多重試 2 次，仍失敗回 503 `server.busy`）。作廢守門與清單用 `report_refs_for_tasks(db, task_ids, *, include_unissued)`（`include_unissued` 必填：查閱人員的清單 `False`，查核人員以上與作廢守門 `True`）。不得先鎖單再鎖報告。
3. **位置與專案列的共享鎖**：開單驗證位置時對所選位置列取共享鎖、為帶入 `inspection_level`（依專案本公司角色）而對專案列取的共享鎖維持不變；兩者都排在檢查表、單與子列之後（位置 → 專案列）。
4. **不額外取排他鎖的對象**：`inspection_batches`（靠唯一索引與外鍵 `RESTRICT` 序列化）；開單所選 `project_zones` 與專案列仍依第 3、7 點取共享鎖。
5. **取鎖方式**：PostgreSQL 排他鎖用 `SELECT … FOR UPDATE`，位置與專案的共享鎖用 `SELECT … FOR SHARE`；SQLite 沒有列鎖，在讀取判斷前先對同一列做 no-op `UPDATE`（`SET updated_at = updated_at`）取得寫鎖。SQLite 的 `BEGIN IMMEDIATE` 只能在**尚未開始交易**時執行，所以必須在守門（⓪）與授權之前；已在交易中就不再發 `BEGIN IMMEDIATE`。統一以一個輔助函式（`lock_rows`）實作，服務層不得自行寫 `with_for_update`。
6. **哪些寫入要先鎖單（③）**：開始、完成、作廢、恢復、刪除、修改、改派、更正基本資料、結果寫入、草稿存取、照片上傳／修改／刪除、更正、缺失與改善登記、檢查表套用。
7. **開單**依序鎖 ② 所選檢查表（防止同時停用或刪除）→ 位置（共享）→ 專案列（共享）；新單尚不存在，不需 ③。冪等靠 `idempotency_requests` 唯一鍵序列化：同鍵併發時後到者等前者提交後讀回原回應。
8. **批次動作**（批次派出、復原）一次鎖多列時依 `id` 升冪取鎖，避免交叉死結。
9. **死結重試**：偵測到死結或 SQLite busy 時，交易整筆回滾並最多重試 2 次，仍失敗回 503 `server.busy`（不寫入任何東西）。**每次重試都要從守門（生命週期檢查）與授權重新開始**，因為回滾已放掉生命週期鎖。
10. 併發測試放 `backend/tests/db/`，SQLite 與 PostgreSQL 各一組：刪除 vs 結果寫入、刪除 vs 草稿存檔、批次復原 vs 開始、檢查表停用 vs 開單、同鍵併發開單、位置改名／停用 vs 開單（共享鎖序列化，鎖序末端位置 → 專案）、作廢 vs 報告產製、作廢 vs 報告核發。

## API 契約

### 慣例

- 路徑前綴 `/api/v1`（API-R01）；ID 為 UUID；欄位名稱為 `snake_case`；日期 `YYYY-MM-DD`；時間 UTC `Z`；數量為十進位字串（例 `"24"`、`"1.5"`），不用浮點數。
- 錯誤沿用共用封包：`{"error": {"code": "...", "fields": [{"path", "code"}], "details": ...}}`；欄位錯誤路徑為 JSON Pointer（API-R10～R13），例如 `/rows/2/name`、`/rows/0/locations/1/zone_id`。`error.code` 為 `<resource>.<reason>`。
- **版本衝突**一律 409，回 `{"error": {"code": "..."}, "current": {…目前內容…}}`（沿用結果寫入的做法）。
- **冪等**：開單、照片上傳（含改善照片）、手動新增另一處缺失與改善登記需要 `Idempotency-Key`（UUID，header）；其他端點靠狀態前置條件（重送會得到 `invalid_transition` 409）。
- **分頁**：cursor 分頁（API-R08）。查詢 `limit`（預設 50、最大 100）與 `cursor`；回應 `{"items": […], "next_cursor": string 或 null}`。cursor 綁定當時的篩選組合，換篩選拿舊 cursor 回 422 `request.validation_failed`。
- **權限**：專案範圍端點由後端依 `calculate_effective_access` 判斷；非成員或不存在回 404，無權限回 403（沿用）。每個端點都要有路由存取宣告與契約測試（`test_route_access.py`、`project_write_routes.json`）。
- 草稿單只有工程師以上看得到，其餘回 404；其他可見範圍見 R58，計數一律依呼叫者可見的單計算。

### 端點總表

| # | 方法 | 路徑 | 用途 | 權限碼（最低角色） |
|---|---|---|---|---|
| 1 | GET | `/projects/{pid}/zones` | 位置清單 | `project_zone.read`（查閱） |
| 2 | POST | `/projects/{pid}/zones` | 新增位置 | `project_zone.manage`（工程師） |
| 3 | POST | `/projects/{pid}/zones:batch-create` | 一次貼上多個位置 | `project_zone.manage` |
| 4 | PATCH | `/projects/{pid}/zones/{zone_id}` | 改名、樓層、停用／恢復 | `project_zone.manage` |
| 5 | DELETE | `/projects/{pid}/zones/{zone_id}` | 刪除未被引用的位置 | `project_zone.manage` |
| 6 | GET | `/projects/{pid}/inspection-batches` | 批次清單 | `inspection_task.read`（查閱） |
| 7 | POST | `/projects/{pid}/inspection-batches` | 新增批次 | `inspection_task.manage`（工程師） |
| 8 | PATCH | `/projects/{pid}/inspection-batches/{batch_id}` | 批次改名 | `inspection_task.manage` |
| 9 | DELETE | `/projects/{pid}/inspection-batches/{batch_id}` | 刪除未使用的批次 | `inspection_task.manage` |
| 10 | GET | `/projects/{pid}/inspection-systems` | 系統選單 | `project_inspection_item.read`（查閱） |
| 11 | POST | `/projects/{pid}/inspection-tasks:create-batch` | 開單（單張與批次共用） | `inspection_task.create`（工程師）；`DISPATCH` 另需 `inspection_task.dispatch`、`inspection_task.assign` |
| 12 | POST | `/projects/{pid}/inspection-tasks:check-duplicates` | 同名同位置提醒 | `inspection_task.create` |
| 13 | POST | `/projects/{pid}/inspection-tasks:dispatch-batch` | 批次派出草稿 | `inspection_task.dispatch`、`inspection_task.assign` |
| 14 | POST | `/projects/{pid}/inspection-tasks:undo-batch` | 復原剛建立的一批 | `inspection_task.delete`（工程師） |
| 15 | GET | `/projects/{pid}/inspection-tasks` | 查驗單清單 | `inspection_task.read`（查閱；草稿另依工程師以上） |
| 16 | GET | `/projects/{pid}/inspection-task-stats` | 清單篩選晶片的張數 | `inspection_task.read` |
| 17 | GET | `/inspection-tasks/{id}` | 單張詳情 | `inspection_task.read` |
| 18 | PATCH | `/inspection-tasks/{id}` | 修改內容 | `inspection_task.manage`（工程師） |
| 19 | POST | `/inspection-tasks/{id}:dispatch` | 派出單張草稿 | `inspection_task.dispatch` |
| 20 | POST | `/inspection-tasks/{id}:assign` | 指派／改派 | `inspection_task.assign` |
| 21 | POST | `/inspection-tasks/{id}:start` | 開始填寫 | `inspection_task.inspect`（查核人員） |
| 22 | POST | `/inspection-tasks/{id}:complete` | 完成查驗 | `inspection_task.inspect` |
| 23 | POST | `/inspection-tasks/{id}:cancel` | 作廢 | `inspection_task.cancel`（工程師）；已完成另需 `inspection_task.void_completed`（經理） |
| 24 | POST | `/inspection-tasks/{id}:restore` | 恢復 | 同上；作廢前已完成者需 `void_completed` |
| 25 | DELETE | `/inspection-tasks/{id}` | 刪除 | `inspection_task.delete`；進行中或作廢前已開始者需 `inspection_task.delete_started`（經理） |
| 26 | POST | `/inspection-tasks/{id}:correct-basics` | 完成後更正基本資料 | `inspection_task.manage` |
| 27 | GET | `/inspection-tasks/{id}/results` | 讀結果（沿用） | `inspection_result.read` |
| 28 | PUT | `/inspection-tasks/{id}/results/{point_id}` | 寫一項結果（沿用，加不適用種類） | `inspection_task.inspect` |
| 29 | POST | `/inspection-tasks/{id}/results:bulk-na` | 一次標多項「無此項目」 | `inspection_task.inspect` |
| 30 | GET | `/inspection-tasks/{id}/result-drafts` | 讀暫存 | `inspection_task.inspect` |
| 31 | PUT | `/inspection-tasks/{id}/result-drafts/{point_id}` | 存暫存 | `inspection_task.inspect` |
| 32 | DELETE | `/inspection-tasks/{id}/result-drafts/{point_id}` | 丟棄暫存 | `inspection_task.inspect` |
| 33 | GET | `/field/inspection-tasks/{id}/completion-check` | 完成前預檢（沿用） | `inspection_task.inspect` |
| 34 | GET | `/inspection-tasks/{id}/deficiencies` | 缺失與改善紀錄 | `inspection_result.read` |
| 35 | POST | `/inspection-tasks/{id}/results/{point_id}/deficiencies` | 新增另一處缺失 | `inspection_result.follow_up`（工程師） |
| 36 | POST | `/inspection-tasks/{id}/deficiencies/{deficiency_id}/follow-ups` | 登記改善 | 改善中 `inspection_task.inspect`；已改善 `inspection_result.follow_up` |
| 37 | POST | `/inspection-tasks/{id}/deficiencies/{deficiency_id}/follow-up-photos` | 上傳改善照片 | `inspection_task.inspect` |
| 38 | POST | `/projects/{pid}/inspection-items/{item_id}:preview-change` | 預覽檢查表改動的影響 | `project_inspection_item.edit`（工程師） |
| 39 | PATCH | `/projects/{pid}/inspection-items/{item_id}` | 修改檢查表（沿用，加套用選擇） | `project_inspection_item.edit` |
| 40 | GET | `/projects/{pid}/workflow-summary` | 概況（重寫） | `project.read`（查閱） |
| 41 | GET | `/projects/{pid}/intake-quantities` | 進貨數量統計 | 明確角色清單：專案經理、專案查閱人員（Admin 放行）；工程師與查核人員 403，不用逐層包含 |
| 42 | GET | `/field/inspection-tasks` | 我的查驗單（沿用，加欄位） | 查核人員以上 |
| 43 | GET | `/field/inspection-tasks/{id}` | 現場單頁（沿用） | 查核人員以上 |
| 44 | GET | `/admin/dashboard/overdue-sheets` | 管理台逾期單（取代 `overdue-plans`） | 沿用管理台權限（ADM-R59） |
| 45 | GET | `/inspection-tasks/{id}/events` | 單的操作紀錄摘要 | `inspection_result.read_history`（查核人員） |
| 46 | GET | `/projects/{pid}/inspection-items` | 檢查表清單 | `project_inspection_item.read`（查閱） |
| 47 | POST | `/projects/{pid}/inspection-items` | 新增檢查表 | `project_inspection_item.edit`（工程師） |
| 48 | POST | `/projects/{pid}/inspection-items/{item_id}:deactivate`、`:activate` | 停用、恢復檢查表 | `project_inspection_item.edit` |
| 49 | DELETE | `/projects/{pid}/inspection-items/{item_id}` | 刪除未被使用的檢查表 | `project_inspection_item.edit` |
| 50 | POST | `/projects/{pid}/inspection-items:apply-template` | 從檢查表範本加入專案 | `template.apply`（工程師） |
| 51 | GET | `/projects/{pid}/templates` | 檢查表範本清單（供挑選） | `template.apply` |
| 52 | GET | `/projects/{pid}/inspection-items/{item_id}/tasks` | 使用此檢查表的查驗單（刪除與停用的擋下說明） | `project_inspection_item.read` |
| 53 | GET | `/projects/{pid}/lifecycle` | 既有結案影響摘要（補計數） | `project_member.manage`（經理；跨專案管理者與 Admin 沿用原規則） |

沿用不改的端點：照片（`/inspection-tasks/{id}/photos*`）、更正（`/results/{point_id}` PATCH、`/photos/{id}/caption`、`/corrections`）、可指派成員（`/projects/{pid}/inspection-task-assignees`）、`/inspection-tasks/{id}/results/{point_id}/follow-up-photos` 的上傳機制（總表第 37 列的新路徑沿用同一實作）。撤回：全部 `inspection-plans` 端點（7 個）、`PUT /inspection-tasks/{id}/items`、舊的 `.../results/{point_id}/follow-ups`（由總表第 36 列取代）。

### 共用物件

**單摘要 `Sheet`**（清單、詳情、開單回應共用；詳情另帶快照與逐項結果，見總表第 17 列）：

```json
{
  "id": "5b8f…c1",
  "project_id": "0d2e…77",
  "name": "避震器",
  "inspection_type": "INTAKE",
  "system": {"code": "HVAC", "name": "空調系統"},
  "phase": null,
  "due_date": "2026-12-31",
  "batch": {"id": "a3c1…09", "name": "第二批進場"},
  "checklist": {"id": "e1f0…4d", "title": "材料進場檢查表"},
  "zone": {"id": "77aa…12", "name": "3F 東區", "kind": "ZONE",
           "floor": "3F", "is_active": true},
  "location_text": "機房北側",
  "intake": {"arrival_date": "2026-12-20", "delivery_no": "D-2301",
             "storage_location": "B1 倉庫", "received_qty": "24",
             "received_qty_unit": "組"},
  "test": null,
  "status": "IN_PROGRESS",
  "assignee": {"id": "9c3d…e8", "name_zh": "王小明"},
  "dispatched_at": "2026-12-21T02:10:00Z",
  "started_at": "2026-12-22T01:00:00Z",
  "completed_at": null,
  "inspection_date": null,
  "cancelled": null,
  "progress": {"point_count": 5, "judged_count": 3, "complete_count": 2,
               "draft_count": 1,
               "fail_count": 1, "na_count": 0},
  "deficiency": {"total": 0, "open": 0},
  "photo_count": 4,
  "has_record": true,
  "overdue": {"is_overdue": false, "days": 0},
  "report_refs": [],
  "allowed_actions": ["edit", "assign", "cancel"],
  "creation_group_id": "f410…2b",
  "row_version": 4,
  "created_at": "2026-12-21T02:05:00Z"
}
```

- `photo_count` 為去重後的照片總數：含總覽照、不含已刪除與已失效、不含缺失的改善後照片；一張照片涵蓋多項只算一張。單頁與現場頁的「照片（N）」都用它。
- `intake` 只在 `INTAKE`、`test`（`{"medium", "test_pressure"}`）只在 `TEST` 時非空。`cancelled` 非空時為 `{"reason", "from_status", "at", "by": {"id","name_zh"}}`。
- `progress` 為生效結果計：`judged_count`（已判定項數，不含草稿）、`complete_count`（有效結果、必填實測值、照片覆蓋都齊，且沒有暫存草稿的項數，與完成預檢一致：`point_count - complete_count` 等於預檢列出問題的項數）、`draft_count`（暫存項數）。正式畫面的 n/m、「還剩 N 項」用 `complete_count`，不用 `judged_count`。填寫頁另即時預覽本機輸入填齊數：尚未送達時標示未存，正式統計與報告仍只讀伺服器結果。
- `report_refs` 為 `[{"id", "number", "state"}]`，由 `report-delivery` 提供，只含未被取代的報告。
- `allowed_actions` 為本次請求者在目前狀態下可做的動作集合（值：`edit`、`dispatch`、`assign`、`start`、`fill`、`complete`、`cancel`、`restore`、`delete`、`correct_basics`、`make_report`）；僅供顯示（R56）；專案結案時只剩 `make_report`（報告仍可操作，R55），封存時為空。

### 位置、批次、系統

- `GET zones`：`include_inactive`（預設 `false`）。回應 `{"items": [{id, name, floor, kind, is_active, sheet_count}]}`，`WHOLE` 排第一、其餘依名稱。
- `POST zones` body `{"name": "3F 東區", "floor": "3F"}` → 201 回單筆。`:batch-create` body `{"rows": [{"name", "floor"}]}`（1～100 列，全有全無）→ 201 `{"items": […]}`；欄位錯誤如 `/rows/3/name`＝`project_zone.name_conflict`；同一請求內重名也算衝突。
- `PATCH zones/{id}` body 任一組 `name`、`floor`、`is_active`（沿用名稱規則）。`WHOLE` 不可改名或停用：409 `project_zone.protected`。
- `DELETE zones/{id}`：被單引用 409 `project_zone.in_use`（`details: {"sheet_count": n}`）；`WHOLE` 409 `project_zone.protected`。
- 批次：`GET` 回 `{"items": [{id, name, sheet_count}]}`；`POST`／`PATCH` body `{"name"}`，重名 409 `inspection_batch.name_conflict`；`DELETE` 被使用 409 `inspection_batch.in_use`。
- `GET inspection-systems` 回 `{"items": [{"code": "HVAC", "name": "空調系統", "source": "LIBRARY"}]}`；`code` 可為 null；`source` 為 `LIBRARY`、`PROJECT`（本專案單或檢查表用過）、`BOTH`；依名稱排序；同名只出現一筆（範本庫的代碼優先，否則取本專案最近一次有填的代碼，空值不覆蓋較舊的非空代碼）。單上的 `system` 為 `{name, code?}`：可以是清單外的新名稱（trim 後 1～64 字，與清單以 casefold 比對，已存在則沿用清單的寫法與代碼），自由輸入時得一併填 `code`（R05）。

### 開單

`POST /projects/{pid}/inspection-tasks:create-batch`，header `Idempotency-Key`。

```json
{
  "mode": "DISPATCH",
  "rows": [
    {
      "name": "避震器",
      "inspection_type": "INTAKE",
      "system": {"name": "空調系統", "code": "HVAC"},
      "checklist_id": "e1f0…4d",
      "assignee_id": "9c3d…e8",
      "due_date": "2026-12-31",
      "batch_id": null,
      "arrival_date": "2026-12-20",
      "delivery_no": "D-2301",
      "storage_location": "B1 倉庫",
      "received_qty_unit": "組",
      "locations": [
        {"zone_id": "77aa…12", "received_qty": "12"},
        {"zone_id": "88bb…34", "received_qty": "12"}
      ]
    }
  ]
}
```

| 列欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| `name` | str | 是 | R03 |
| `inspection_type` | enum | 是 | 建立後不可改 |
| `system` | `{name, code?}` | 是 | R05 |
| `checklist_id` | uuid | 是 | R29 |
| `phase` | enum 或 null | 否 | `BUILD` 預設 `DURING`、`TEST` 預設空、`INTAKE` 不得有 |
| `due_date`、`batch_id`、`location_text` | | 否 | |
| `assignee_id` | uuid | `DISPATCH` 必填 | R28；`DRAFT` 得帶得不帶 |
| `locations` | 陣列 1～50 | 是 | 每筆建一張單：`{"zone_id": uuid 或 null, "received_qty": str 或 null}`；`BUILD` 的 `zone_id` 不可為 null；`zone_id` 為 null 時陣列只能一筆；同一列內位置不可重複；位置必須啟用 |
| 進料欄位 | | 否 | `arrival_date`、`delivery_no`、`storage_location`、`received_qty_unit`（每筆 `received_qty` 在 `locations` 內） |
| 測試欄位 | | 否 | `medium`、`test_pressure` |
| `from_task_id` | uuid | 否 | R31，只寫進稽核 |

- 全部列展開後的張數必須 ≤ 50，否則 422 `inspection_task.batch_too_large`（`details: {"limit": 50, "requested": n}`）。
- 成功 201（重送回 200，header `Idempotent-Replay: true`）：

```json
{
  "creation_group_id": "f410…2b",
  "mode": "DISPATCH",
  "count": 2,
  "items": [
    {"row_index": 0, "location_index": 0, "sheet": {"id": "5b8f…c1"}},
    {"row_index": 0, "location_index": 1, "sheet": {"id": "6c90…d2"}}
  ]
}
```

（`sheet` 為完整 `Sheet`；此處省略。）
- 失敗一律全部不建立。用到已停用的檢查表回 409 `project_inspection_item.inactive`；其餘回 422 與 `error.fields`，常見欄位錯誤碼：`field.required`、`field.invalid`、`field.too_long`、`inspection_task.invalid_zone`（位置不屬本專案或已停用）、`inspection_task.zone_required`（`BUILD` 缺位置）、`inspection_task.invalid_assignee`、`inspection_task.invalid_project_item`（跨專案或沒有檢查項目）、`inspection_task.invalid_batch`、`inspection_task.qty_invalid`（數量非正數、或數量與單位未同有）、`inspection_task.field_not_allowed`（類型不允許的專用欄位）。
- 同鍵不同內容 409 `inspection_task.idempotency_conflict`；同鍵但該批已復原 409 `inspection_task.open_request_undone`；缺 header 422 `request.validation_failed`。

`POST …:check-duplicates` body `{"items": [{"name": "避震器", "zone_id": "77aa…12"}]}`（≤50）→ 200 `{"items": [{"index": 0, "matches": [{"id", "status", "assignee_name", "created_at"}]}]}`。比對：trim、casefold 的名稱相同、`zone_id` 相同（兩者皆空也算相同）、狀態為 `DRAFT`／`PENDING`／`IN_PROGRESS`。只提醒。

`POST …:dispatch-batch` body `{"task_ids": [uuid…], "assignee_id": uuid}`（1～50，全有全無）→ 200 `{"items": [Sheet…]}`。任一張不是同專案的 `DRAFT`：409 `inspection_task.invalid_transition`，`details: {"task_ids": […]}`；指派人不合格 422 欄位 `/assignee_id`。

`POST …:undo-batch` body `{"creation_group_id": uuid}` → 204。條件見 R25；不符 409 `inspection_task.undo_blocked`，`details: {"blocked": [{"task_id", "reason": "STARTED"｜"HAS_RECORD"｜"COMPLETED"｜"CANCELLED"｜"MISSING"}]}`，所有單都不動。已成功復原的同批重送同樣回 204，不重複刪除或寫入稽核。成功時標記該次請求 `undone_at`，每張單寫 `inspection_task.deleted`（`before` 帶 `via: "undo_batch"`）。

### 清單與統計

`GET …/inspection-tasks` 查詢參數（可組合）：

| 參數 | 值 | 說明 |
|---|---|---|
| `sort` | `DEFAULT`（預設）／`BY_SYSTEM` | `BY_SYSTEM`＝先依系統名稱（casefold）再依 R81 的順序，供清單依系統分組；cursor 帶 `sort` |
| `view` | `ALL`（預設）／`DRAFT`／`PENDING`／`IN_PROGRESS`／`DEFICIENCY_OPEN`／`OVERDUE`／`COMPLETED`／`COMPLETED_CLEAN`／`VOIDED` | 對應畫面晶片；`ALL` 不含已作廢；`DEFICIENCY_OPEN`＝已完成且有缺失未改善；`COMPLETED`＝已完成（不論缺失，概況「可出報告」卡用）；`COMPLETED_CLEAN`＝已完成且沒有未改善缺失（缺失全部已改善或本來沒有） |
| `inspection_type` | 列舉 | |
| `system_name` | 字串（精確，casefold） | |
| `assignee_id` | uuid 或 `NONE` | `NONE`＝還沒派人 |
| `dispatched_by_me` | `true` | 我派的未完成（`PENDING`、`IN_PROGRESS`） |
| `in_report` | `NONE`／`ANY` | 帶值才篩選：`NONE`＝已完成且還沒收進任何報告（未取消、未被取代者）、`ANY`＝已完成且已收進報告；「不限」＝不帶此參數（供「做成報告」挑選） |
| `batch_id`、`zone_id` | uuid | |
| `q` | 字串 | 比對分項名稱、檢查表名稱、位置名稱、位置補充、送貨單號（不分大小寫、子字串） |
| `name_exact` | 字串 | 同名查詢：以 `name_key` 比對（trim、casefold），與進貨統計的分組、重複提醒相同的正規化 |
| `limit`、`cursor` | | 分頁 |

回應 `{"items": [Sheet…], "next_cursor": …}`。排序見 R81：`(有缺失待處理 desc, 狀態序, created_at asc, id asc)`，狀態序為 `PENDING`=1、`IN_PROGRESS`=2、`DRAFT`=2、`COMPLETED`=3；cursor 帶這組鍵。缺失待處理在 SQL 以 `EXISTS` 子查詢計算，並以 `(task_id)` 索引支援；資料量到數百張以上要量測，不合格才改冗餘計數欄（寫進 PR）。

`GET …/inspection-task-stats`（同一組篩選參數與 `view`，除 `sort`、`limit`、`cursor`）→ 每個維度的張數都「套用其他維度的篩選、排除自己」，且依呼叫者可見的單計算（R58）；`view`（狀態）也是一個維度：類型、系統、負責人的張數套用目前的 `view`，`by_view` 各狀態晶片的張數排除 `view` 自己，`total` 與組頭用的 `done`、`total`、`draft` 是整體進度，不隨 `view` 變動；`by_system` 同時提供清單組頭所需的 `done`（已完成且沒有未改善缺失）、`total`（非草稿非作廢）、`draft`（草稿，僅工程師以上）：

```json
{
  "total": 42,
  "by_type": {"INTAKE": 10, "BUILD": 28, "TEST": 4},
  "by_system": [{"name": "空調系統", "count": 20, "done": 12,
                 "total": 18, "draft": 2}],
  "by_assignee": [{"id": "9c3d…e8", "name_zh": "王小明", "count": 8},
                  {"id": null, "name_zh": null, "count": 2}],
  "by_view": {"DRAFT": 3, "PENDING": 9, "IN_PROGRESS": 6,
              "DEFICIENCY_OPEN": 2, "OVERDUE": 1, "COMPLETED_CLEAN": 20},
  "voided_count": 4
}
```

`GET /field/inspection-tasks` 沿用既有參數（`project_id`、`assigned_to_me`、cursor），新增 `q`、`floor`（樓層字串，`NONE`＝位置沒有樓層；可與 `view`、`q` 並用）、`view`（`WAITING`＝待填 `PENDING`、`INCOMPLETE`＝所有進行中 `IN_PROGRESS`（不論是否已全部判定，全部判定但未按完成者也在此，列上以 `progress` 呈現）、`DONE`＝已完成）；回應每列為 `Sheet` 的現場子集（含 `progress`、`inspection_type`、`system`、`zone`、`due_date`、`overdue`、`deficiency`），已完成不再限制 14 天；額外 `header`：`counts`（`{WAITING, INCOMPLETE, DONE}`，供晶片張數，依「我的／全部」範圍、`q`、`floor`、`project_id` 計算）、`floors`（`[{floor, count}]`，供樓層鈕與各樓層張數，套用 `view`、`q`、範圍與專案、不套用自己的 `floor`；位置沒有樓層者合併為 `floor: null`，排最後（畫面「其他」）；排序固定為由下往上：地下層（`B3`、`B2`、`B1`，數字大者在前）→ 地上層（`1F`、`2F`…`10F`，依數字）→ 屋頂（`RF`、`R`、`屋頂`、`PH`）→ 其他字串（自然序）→ 無樓層；「全部」鈕由前端加在最前）、`needs_after_photos`（需補改善後照片的缺失數，供頂端提示；範圍是「我的／全部」、`project_id`、`q` 篩出的單，不受 `view` 與 `floor` 影響）。

現場清單與詳情保留 FUI-R02／R04 的 `suggested_assignee: {name_zh, is_me, is_active} | null` 與 `started_by: {name_zh, is_me} | null`；建議人啟用狀態取目前狀態，實際開始者姓名取開始快照，未開始回 null，不以建議人推測。新增的現場顯示物件不帶使用者 ID／帳號，既有欄位名稱維持相容。`:start` 回應另保留現有名稱 `started_by_user`，以便成功後顯示真正開始者；冪等重送不得覆寫原開始者或開始時間（R57）。

### 單張動作

- `GET /inspection-tasks/{id}`：回 `Sheet` 加 `points[]` 與現行單頁欄位。每個 `points[]` 為 `{point_id, sequence, title, instruction, standard（numeric_standard／text_standard）, measurement_fields: [{field_id, name, field_type（text／number／datetime）, unit, required, time_role}], min_photos, result|null, draft|null, needs_refill, photo_count}`；另有 `actual_inspector`、`proxy_entry`、`started_by_user`、`completed_by_user`。草稿單對工程師以下 404；`points[].draft` 與 `progress.draft_count` 對查閱人員不回。
- `PATCH`：body 為[可修改欄位](#可修改欄位)的任意子集加 `expected_row_version`；成功回 `Sheet`；版本不符 409 `inspection_task.version_conflict`（帶 `current`）；欄位或狀態不允許 409 `inspection_task.invalid_transition` 或 422 欄位錯誤；省略的鍵不動，傳 `null` 代表清空，只適用可空欄位（數量與單位須一起清空），`name`、`system` 與 `BUILD` 的 `zone_id` 傳 `null` 回 422 欄位錯誤。
- `:dispatch`：body 空或 `{"assignee_id"}`；無指派人 422 `/assignee_id`；非 `DRAFT` 409 `inspection_task.invalid_transition`。
- `:assign`：body `{"assignee_id": uuid 或 null}`；`COMPLETED`、`CANCELLED` 409；清空只限 `DRAFT`。
- `:start`：冪等於 `IN_PROGRESS`（重送回目前單，不報錯）。
- `:cancel`：body `{"reason": "…"}`（1～200）。守門：已完成且呼叫者無 `void_completed` 403；現行已核發報告收錄 409 `inspection_task.in_issued_report`，`details: {"report_id", "report_number"}`；待核發報告收錄則同交易移出並標預覽過期。
- `:restore`：body 空；作廢前已完成者需經理；專案已結案 409。
- `DELETE`：成功 204；矩陣不允許或鎖內判到有紀錄 409 `inspection_task.has_record`（`details: {"results": n, "drafts": n, "photos": n, "deficiencies": n, "corrections": n}`）；缺權限 403。
- `:correct-basics`：僅 `COMPLETED`。
- `GET /inspection-tasks/{id}/events`：該單的操作紀錄摘要，供單頁「紀錄」分頁；碼 `inspection_result.read_history`（查核人員以上，限該專案成員；草稿單依工程師以上）。只回事件主體屬於這張單的事件（單本身、結果、缺失與改善、照片、更正、批次動作），不放寬整站操作紀錄（仍限 Admin）的權限。依賴 `audit_logs.task_id`（見資料）。回 `{"items": [{"id", "event_type", "occurred_at", "actor": {"id", "name_zh"}, "summary": {…}}], "next_cursor"}`；`summary` 只含事件表標明的白名單欄位（例如指派人姓名、前後狀態、原因、項目名稱），不回原始 `before`／`after`。cursor 排序 `(occurred_at desc, id desc)`。

```json
{
  "expected_row_version": 7,
  "reason": "送貨單號抄錯",
  "changes": {"delivery_no": "D-2310", "zone_id": "88bb…34"}
}
```

  `changes` 只收 `name`、`zone_id`、`location_text`、`arrival_date`、`delivery_no`、`received_qty`、`received_qty_unit`、`inspection_date`（類型不符的欄位 422；`inspection_date` 不得晚於臺灣今天）；至少一項且與現值不同，否則 422 `inspection_task.correction_unchanged`；`reason` 1～200 字必填；寫一筆 `TASK_META` 更正（舊值與新值只列有變動者）與事件 `inspection_task.basics_corrected`；回 `Sheet`。已核發報告與既有照片標示不變。
- `:complete`：body 沿用 `proxy_entry`、`actual_inspector*`，新增 `inspection_date`（選填，預設臺灣今天，不得晚於今天，格式錯誤或未來日 422 `/inspection_date`）；預檢未過 409 `inspection_task.items_incomplete`（沿用，`details.problems`）。成功回 `Sheet`，同交易建立自動缺失（R74）；開始與完成的人與時間已在單上，不另寫完成事件。

### 現場填寫

`PUT …/results/{point_id}`（沿用）。body 新增 `na_kind`：

```json
{
  "outcome": "NA",
  "na_kind": "CANNOT_MEASURE",
  "na_reason": "管段被保溫層包覆，無法量測",
  "measurements": [],
  "expected_revision": 2
}
```

- `outcome=NA` 必須帶 `na_kind`；`CANNOT_MEASURE` 的 `na_reason` 必填（trim 非空），`NONE` 選填；非 `NA` 帶 `na_kind` 422。`FAIL` 必須帶 `severity` 與 `comment`。實測欄：`required=true` 的欄在 `PASS`、`FAIL` 時必填；`required=false` 可空；`datetime` 欄值須符合 R19；`time_role` 檢核見 R69。`NA` 不收實測值。
- 成功同交易：刪除該項草稿；若為覆寫（R71）寫 `inspection_result.overwritten`；回 201（新增）或 200，內容沿用結果輸出並加 `filled_by`、`judged_by`、`na_kind`。
- 衝突：409 `inspection_result.revision_conflict` 與 `current`（沿用）；單不是 `IN_PROGRESS` 409 `inspection_result.task_locked`。

`POST …/results:bulk-na` body `{"point_ids": [uuid…], "na_reason": null}`（1～200 項，全有全無）：每項寫 `outcome=NA`、`na_kind=NONE`；已有有效結果的項目不覆寫，整批回 409 `inspection_result.bulk_conflict`（`details.point_ids`）。→ 200 `{"items": [result…], "discarded_draft_count": N}`，`N` 是同交易清掉的未送出草稿項數（沒有為 0）。

暫存：

- `GET …/result-drafts` → `{"items": [{"point_id", "version", "comment", "outcome", "severity", "na_kind", "na_reason", "measurements": [{"field_id", "value"}], "saved_by": {"id", "name_zh"}, "updated_at"}]}`。
- `PUT …/result-drafts/{point_id}`：

```json
{
  "expected_version": null,
  "comment": "待廠商補證明文件",
  "outcome": "FAIL",
  "severity": null,
  "na_kind": null,
  "na_reason": null,
  "measurements": [{"field_id": "3a1c…90", "value": "24"}]
}
```

  新建帶 `expected_version: null`，回 201 與新的 `version`（正整數）；更新帶目前版本，回 200 與較大的新版本（不保證連號）。同一張單同一項的版本在草稿送出正式或刪除後也不可重用；版本由伺服器遞增配置，呼叫端不得假設從 1 開始。已有同項草稿卻帶 null，或版本不符：409 `result_draft.version_conflict` 與 `current`（草稿已刪除或轉正式時為 null；不得以 null 蓋掉本機未送出的輸入）。`outcome`、`severity`、`na_kind`、`na_reason` 只檢查列舉與長度及彼此相容（嚴重度只能配 `FAIL`、不適用種類與原因只能配 `NA`），不要求齊全（例如 `FAIL` 可沒有嚴重度）；全部欄位都空的請求回 422 `result_draft.empty`。實測值只做長度與型別格式檢查，不驗標準、不驗必填（草稿本來就未完成）。`measurements` 的 `field_id` 必須屬於該項。
- `DELETE …/result-drafts/{point_id}` → 204；body 必須帶 `{"expected_version": 目前版本或 null}`，與目前草稿不符回 409 `result_draft.version_conflict` 與 `current`；不存在且預期為 null 回 204。

`GET /field/inspection-tasks/{id}/completion-check`（沿用現行形狀，只列變動）：回 `{"ready": bool, "problems": […], "summary": {"point_count", "answered_count", "pass_count", "fail_count", "na_count"}}`；`problems[]` 每筆 `{kind, item_id, point_id, field?, reason?, measurement_field_id?}`，`kind` 為 `result_missing`、`result_invalid`、`result_incomplete`、`photos_insufficient`、`draft_pending`（該項有暫存草稿尚未填齊，含改判到一半）、`needs_refill`（原 `needs_reinspection`，該項舊結果已因標準變更標為歷史、尚未重填）、`end_before_start`（R69，新）。未判定的項目有草稿時照樣算未判定；超標清單由前端自行比對、不來自伺服器（R66）。

現場單頁詳情（`GET /field/inspection-tasks/{id}`）另帶 `checklist`（`{id, title}`，標頭顯示檢查表名稱用；現場清單列不帶）。

`GET /inspection-tasks/{id}` 與現場單頁詳情另帶 `last_photo`（沒有 `evidence.manage` 者只取自己上傳的照片；該單最近一張有效、非總覽的照片：`{id, point_ids, captured_at}`，沒有為 null；查閱人員不回），供「沿用上一張照片」。

**沿用上一張照片（R98）**：目前項目沒有照片、且單上有 `last_photo` 時，逐項頁顯示「沿用上一張照片」；一按即呼叫既有的 `PATCH /inspection-tasks/{id}/photos/{photo_id}`，把目前項目的 `point_id` 加進 `point_ids`（沿用 FEV-R09 的進行中修改對應與 FEV-R04 的同一檢查表限制，不新增端點）。成功後該照片同時涵蓋原有項目與目前項目，目前項目的覆蓋即時 +1；每項至少一張照片的規則不變。失敗：照片已被刪除或作廢 404 `resource.not_found`；單不是 `IN_PROGRESS` 409 `inspection_result.task_locked`。前端按下前不需確認，按下後在照片區出現共用標示與「取消沿用」（再 PATCH 移回）。

**缺失**

- `GET …/deficiencies` → `{"items": [{"id", "result_id", "point_id", "seq", "place_note", "description", "severity", "origin", "state": "OPEN"｜"IMPROVING"｜"IMPROVED", "follow_ups": [{"id", "state", "method", "note", "photos": [photo_id…], "created_by", "created_at"}]}]}`；`state` 由最新改善紀錄推導；`follow_ups` 新的在前；每筆缺失另帶 `allowed_actions`（值：`register_improving`、`register_improved`、`add_place`），僅供顯示（R56），結案或封存的專案為空。
- `POST …/results/{point_id}/deficiencies` body `{"place_note": "東側第 2 跨", "description": "吊架鬆脫", "severity": "MODERATE"}` → 201；僅 `COMPLETED`、該結果為有效 `FAIL`。`severity` 必填且為 `MINOR`／`MODERATE`／`SEVERE`，含代業主登記，缺漏或非法值回 422。必須帶 `Idempotency-Key`，沿用共用冪等表，以操作者、專案與 `DEFICIENCY_CREATE` 用途隔離；同鍵同內容回原結果（200 與 `Idempotent-Replay: true`），不同內容回 409 `deficiency.idempotency_conflict`。
- `POST …/follow-ups`：

```json
{
  "state": "IMPROVED",
  "method": "REPAIR",
  "note": "已重新鎖固並複查",
  "photo_ids": ["c4d5…aa"]
}
```

  兩種 `state` 都需 `note` 非空（缺少 422 `/note`＝`field.required`）；`IMPROVED` 另需至少一個 `photo_ids`（須是本缺失、`evidence.deficiency_id` 相符且尚未綁定的改善照片），缺少 422 `deficiency.photo_required`，`fields` 以 `/photo_ids`＝`field.required` 定位；`method` 不符類型 422 `deficiency.method_not_allowed`，以 `/method`＝`field.invalid` 定位；單不是 `COMPLETED` 409 `inspection_result.task_locked`；呼叫者只有查核人員權限卻送 `IMPROVED` 403。成功 201 回新增的紀錄；**必須**帶 `Idempotency-Key`：同鍵同內容且同一登入者回 200 與原回應（不重複登記），同鍵不同內容或不同登入者 409 `deficiency.idempotency_conflict`（協調者判斷，非負責人裁定，與照片上傳入口一致）；`(deficiency_id, upload_key)` 唯一鍵的衝突在鎖內轉為上述回放，不得 500。
- `POST …/follow-up-photos`：沿用現有 multipart 照片上傳契約與冪等（`capture_source`、`Idempotency-Key`）；照片存入時寫 `evidence.deficiency_id`（`follow_up_id` 尚空），登記改善時以 `photo_ids` 綁到新的 `follow_up_id`；`photo_ids` 必須是本缺失的、尚未綁定的照片。未完成登記而留下的未綁定改善照片依 FEV-R10 保留，不做自動清除；由既有唯讀盤點列出。

### 檢查表套用

`POST …/inspection-items/{item_id}:preview-change` body 同 PATCH 的內容欄位（`title`、`instruction`、`inspection_points`、類型與預設系統）→ 200：

```json
{
  "completed_sheet_count": 3,
  "open_sheets": [
    {
      "id": "5b8f…c1", "name": "避震器", "status": "IN_PROGRESS",
      "points": [
        {"point_id": "p1", "change": "TEXT_ONLY", "has_result": true},
        {"point_id": "p2", "change": "STANDARD", "has_result": true},
        {"point_id": "p4", "change": "STRUCTURAL", "has_result": true},
        {"point_id": "p3", "change": "REMOVED", "has_result": true},
        {"point_id": "p9", "change": "ADDED", "has_result": false}
      ]
    }
  ]
}
```

`change` 判定（比較基準＝該單目前的快照）：`TEXT_ONLY`＝只改項目名稱、說明或排序；`STANDARD`＝只有標準值（數值或文字標準）有變，可選是否重新查核；`STRUCTURAL`＝實測欄增減、型別、單位、日期時間格式、`required`、`time_role`、照片張數任一有變，一律重新查核；`REMOVED`；`ADDED`。一個項目同時有 `STANDARD` 與 `STRUCTURAL` 變動時算 `STRUCTURAL`。

`PATCH …/inspection-items/{item_id}` 在既有欄位外新增：

| 欄位 | 說明 |
|---|---|
| `content_version` | **必填**；檢查表讀取與清單列都回傳由名稱、說明、類型、預設系統、完整項目結構及啟用狀態計算的內容摘要。預覽與修改都帶表單開啟時讀到的摘要；若與目前不同，回 409 `project_inspection_item.changed`，`details` 帶目前的 `content_version`、最後修改人及時間，不寫入。順序為權限、結案、內容版本、`preview_token`；PATCH 在檢查表列鎖內比對。查驗單、結果、草稿及照片變動不改此摘要。 |
| `preview_token` | **必填**；必須使用最近一次預覽回傳值。token 摘要檢查表目前內容與 `updated_at`、正規化後的提案內容（`title`、`instruction`、`inspection_type`、`default_system`、`inspection_points`），以及受影響未完成單的 id、`row_version`、結果 revision、草稿 version 與受影響項目的有效照片連結。`apply_to_open_sheets` 與 `reinspect` 是 PATCH 確認階段的控制選擇，不屬於提案內容。任何提案、來源或受影響單資料在預覽後改變都回 409 `project_inspection_item.preview_stale`，`details` 回傳新的影響摘要及 token，且不得寫入；非空但不相符的 token 一律按此處理，不另限制字串格式。無受影響單時仍必填；缺少或空字串回 422，`fields` 指向 `/preview_token`。PATCH 在同交易重算並比對。 |
| `apply_to_open_sheets` | 有受影響的未完成單時**必填**，否則 409 `project_inspection_item.apply_choice_required`（`details.open_sheet_count`）；`false`＝只改檢查表，所有單不動 |
| `reinspect` | `apply_to_open_sheets=true` 且有 `STANDARD` 變動且該項已有結果時**必填**（沿用 `reinspection_choice_required`）；`true`＝該項舊結果、照片與草稿標為歷史、該項待重填；`false`＝結果保留，快照更新；`false` 只對標準值變動的項目有效；有 `STRUCTURAL` 變動的項目不受此值影響，一律重新查核（不回 422） |
| `inspection_type`、`default_system` | 新的預設值，只影響之後開的單 |

行為：已完成的單一律不動；套用只影響 `DRAFT`、`PENDING`、`IN_PROGRESS` 的單；`TEXT_ONLY` 項保留結果與照片並更新快照文字；`STANDARD` 項依 `reinspect` 處理；`STRUCTURAL` 與 `REMOVED` 項的結果、草稿與該項的照片連結標為歷史（保留檔案；共用照片只作廢對該項的連結，見資料）；快照以 `source_point_id` 對回。每張被更新的單寫 `inspection_task.checklist_applied`，內容含 `change` 摘要與選擇。改動一律依鎖序「檢查表（②）→ 單（③）」進行，單數多時逐張在同一交易完成；PostgreSQL 鎖等待超時回 503 `server.busy`。

### 檢查表與範本端點

以下沿用現有端點的路徑與慣例（IP-R21～R25、R34 的行為移至 `template-system`），列出本版的欄位契約；「新」＝本版新增。

- `GET …/inspection-items`：查詢 `is_active`（`true`／`false`，不帶＝全部）、`inspection_type`（也回該類型與「尚未設類型」者）、`q`、`include=points`、`sort`（`DEFAULT`＝名稱；`RECENT`＝最近被單使用者在前，供開單自動帶入）。回 `{"items": [{id, title, instruction, last_used_at（新，最近一張使用它的單的建立時間，未用過為 null）, last_system（新，該檢查表最近一張單的 {code, name}，沒有為 null）, inspection_type（新）, default_system: {code, name} 或 null（新）, is_active, standard_revision, content_version（由目前內容與啟用狀態計算）, point_count, used_sheet_count（新）, open_sheet_count（新）, source: {template_name, category_name, system_name} 或 null}]}`；加 `include=points` 時每筆帶 `inspection_points`。目前沒有單筆檢查表讀取路由，編輯器從清單列取得 `content_version`，需要點位內容時帶 `include=points`；建立與修改回應也帶更新後的 `content_version`。回應另有頂層 `recent`：`{"inspection_type"}`（專案最近一張單的類型，沒有為 null），供開單預設類型。查閱人員也可讀；`last_used_at`、`last_system`、`used_sheet_count`、`open_sheet_count` 與 `recent` 對**工程師以下回 null**（避免透露草稿單存在，R58）；未設類型者標 `inspection_type: null`（畫面標「請補類型」）。
- `POST …/inspection-items` body：`{"title", "instruction", "inspection_type"（新，可空）, "default_system"（新，`{name, code?}`，可空）, "inspection_points": [{"title", "instruction", "text_standard", "numeric_standard", "measurement_fields": [{"name", "field_type": "text"｜"number"｜"datetime", "unit", "required"（新，預設 true）, "time_role"（新，`START`／`END`／null）}], "evidence_requirements": [{"min_count"}]}]}`；`measurement_fields` 的 `datetime` 不收 `unit`，`time_role` 只用在 `datetime`，同一張檢查表至多各一個 `START`、`END`（R69）；其餘沿用 IP-R34 的長度與結構驗證。→ 201 回完整檢查表。
- `PATCH` 同上結構，另有 `preview_token` 與套用選擇（見[檢查表套用](#檢查表套用)）。
  `inspection_points[].id` 與 `measurement_fields[].id` 為既有項目／實測欄的穩定識別：帶 id 保留身分，省略或 null 建立新項，不得以 sequence 或名稱猜測舊身分。id 必須屬於本檢查表及該項，不得重複，否則 422 欄位錯誤；排序變動不改 id。預覽與套用皆逐張依目前快照比較，不以最新檢查表取代各單的比較基準（沿用 TPL-R38 的身分規則）。
- `:deactivate`、`:activate`：無 body，回檢查表；已啟用／已停用重送回 200 且不寫稽核。
- `DELETE`：未被任何單（含草稿、作廢）使用才可刪，成功 204；被使用 409 `project_inspection_item.in_use`，`details: {"sheet_count": n, "draft_count": n, "with_record_count": n}`（畫面據此寫「改按停用」的說明）。
- `GET …/inspection-items/{item_id}/tasks`：`{"items": [{id, name, status, has_record, zone_name}], "next_cursor"}`，供擋下說明列出使用中的單。
- `POST …/inspection-items:apply-template` 與 `GET …/templates`：沿用現行請求與分頁；範本項目回應新增 `inspection_type`、`system: {code, name}`；`GET …/templates` 新增查詢 `inspection_type`（只列該類型與未設類型者）。套用時範本項目的 `inspection_type` 帶入檢查表的預設類型，系統帶入預設系統（含代碼）；範本的實測欄一併複製 `required`、`value_format`、`time_role`（複製邏輯由 T12 負責，見計畫）。
  `GET …/templates` 另接受 `include=points`，與檢查表清單一致：每筆加回範本的 `instruction` 與完整 `inspection_points`（形狀與檢查表項目相同，含指引、文字／數值標準、實測欄及佐證需求），供加入前預覽；未帶時兩欄得省略或為 null。預覽與套用必須使用同一份範本內容；套用仍複製成專案自己的檢查表。

### 專案生命週期

`GET …/lifecycle` 沿用狀態、revision、archived_at、unfinished_task_count、member_count，補 `completed_unreported_task_count`（已完成且未被任何現行草稿／產出中／待核發／已核發報告收錄的單數）與 `pending_issue_report_count`（同專案 PENDING_ISSUE 報告份數，去重計數）；被作廢或取代的報告不算現行收錄。只回計數，權限沿用生命週期端點，不擴大內容讀取權；POST 生命週期操作的回應同樣帶這兩個數字。

### 概況、統計、逾期

位置管理的權限摘要使用正式 `project_zone.manage`，結案／封存時不回寫入權限碼。

`GET …/workflow-summary` 保留既有欄位 `can_apply_templates`、`can_update_companies`、`viewer_permission_codes`、`project`、`members` 計數，並新增 `viewer_project_role`（呼叫者在本專案的原始固定角色 `viewer`、`inspector`、`engineer`、`manager`，不受結案、封存遮蔽；Admin 非成員為 null，現場單張頁依它決定是否顯示內業入口），撤回 `plan_count` 與 `create_plan` 步驟，新增 `can_view_intake_quantities`（布林，依 R105 的角色清單；false 時畫面不顯示入口），以及：

```json
{
  "cards": {"waiting": 9, "deficiency_open": 2, "reportable": 5,
            "dispatched_by_me_open": 3, "overdue": 1},
  "matrix": {
    "types": ["INTAKE", "BUILD", "TEST"],
    "rows": [
      {"system": "空調系統",
       "cells": {"INTAKE": {"done": 6, "total": 8, "draft": 0,
                          "deficiency_open": 1},
                 "BUILD": {"done": 4, "total": 4, "deficiency_open": 0},
                 "TEST": null}}
    ],
    "totals": {"INTAKE": {"done": 6, "total": 8, "deficiency_open": 1},
               "BUILD": {"done": 4, "total": 4, "deficiency_open": 0},
               "TEST": null, "all": {"done": 10, "total": 12,
                                     "deficiency_open": 1}}
  },
  "draft_count": 3,
  "reports": {"pending_issue": 1, "issued": 2, "print_ready": 1, "latest": null},
  "onboarding": {"has_members": true, "has_checklists": false,
                 "has_sheets": false}
}
```

- 卡片與矩陣的定義見 R84～R85；`done`＝已完成且沒有未改善缺失；`total`＝非草稿非作廢；`draft`＝草稿張數（僅工程師以上計入，見 R58）；`cell` 只有在該格完全沒有單（含草稿）時才是 `null`，畫面顯示「—」；只有草稿時 `total=0`、`draft=n`，畫面顯示「草稿 n」。
- 卡片「可出報告」＝已完成且 `in_report=NONE`。
- `reports.print_ready`＝現行已核發版目前可列印的報告份數（判定見 `report-delivery` RPT-R46）；只計已核發的現行版，不含草稿、待核發與工作版，所以查閱人員看到的數字與草稿有無無關（SHT-R58）；欄位與份數定義由報告規格負責，本規格只帶出。
- `cards`、`matrix` 在 `task_counts_visible` 為 false 時不顯示 0（沿用 ADM-R16）。

`GET …/intake-quantities`（查詢 `q`、`arrival_from`、`arrival_to`）：

```json
{
  "rows": [
    {"name": "避震器", "unit": "組", "total_qty": "48", "sheet_count": 3,
     "unfinished_qty": "12", "return_or_exchange_count": 1}
  ],
  "missing_qty_sheets": [{"id": "5b8f…c1", "name": "水管 200A"}],
  "note": "NOT_INVENTORY"
}
```

分組鍵＝（`name_key`、單位；顯示用該組最早一張單的名稱）；`return_or_exchange_count` 為含 `RETURN`、`EXCHANGE` 處置紀錄的單數；`unfinished_qty`＝尚未完成單的數量；只收 `INTAKE`、非草稿、非作廢、有數量者；加總用 Decimal，輸出十進位字串並去除多餘尾零。

`GET /admin/dashboard/overdue-sheets` 取代 `overdue-plans`：回 `{"items": [{"project_id", "project_name", "sheet_id", "name", "due_date", "overdue_days", "status", "assignee_name"}], "next_cursor"}`，判定只用 `overdue_sheets` 服務；計畫的「改期次數」撤回。

## 貼上格式

貼上只在前端解析（TSV 優先，其次 CSV；規則沿用既有貼上功能：先略過表名、辨識表頭別名、合併儲存格、引號換行、全半形正規化）。解析結果一律先預覽、可逐格修改，有錯誤的列標紅、全部沒有錯誤才能帶入；後端只收結構化資料。第一列若是表頭會自動辨識並略過。

### 檢查表的貼上欄位

以既有六欄為基礎（順序不變，只貼六欄仍然有效），新增第 7、8 欄。每一列＝一個檢查項目。

| 欄 | 欄名（表頭別名） | 必填 | 格式 | 說明 |
|---|---|---|---|---|
| 1 | 項次名稱（名稱、檢查項目、查核項目、項目名稱…） | 是 | 1～256 字 | 檢查項目名稱 |
| 2 | 判定（type） | 是 | `無`／`文字`／`數值` | 標準類型：`無`＝沒有標準；`文字`＝文字標準；`數值`＝數值標準，並自動建一個數值實測欄 |
| 3 | 標準內容（標準、檢查標準、允收標準…） | 判定為文字或數值時 | 文字標準：任意文字；數值標準：`≥ 1`、`≤ 1`、`> 1`、`< 1`、`= 1`、`5～10`、`10 ± 0.5` | 數值文法沿用現有解析（全形與 `>=`、`<=`、`+/-` 會正規化；區間只認 `～`，不認連字號） |
| 4 | 單位 | 判定為數值時 | 文字，結尾單位可省略 | 例 `m`、`mm`、`MPa` |
| 5 | 照片至少 | 否 | 1～20 的整數；空白＝1 | 至少照片張數 |
| 6 | 說明（備註、檢查方法…） | 否 | ≤ 2000 字 | |
| 7 | 實測欄（記錄方式） | 否 | `文字`／`日期時間`／`數值`；空白＝不另設實測欄 | 判定為`無`或`文字`時，建一個該型別的實測欄，名稱同項次名稱；判定為`數值`時只能空白或`數值` |
| 8 | 選填 | 否 | `是`／`否`；空白＝`否` | 該實測欄是否選填（`required=false`）；沒有實測欄時此欄無效 |

- 一列只建一個實測欄；同一個檢查項目要多個實測欄、或要設開始／結束角色（`time_role`），在編輯器內設定。
- 數值標準以外的欄位錯誤以列與欄定位提示；無法辨識的判定值不猜，要求改為「無、文字、數值」。
- 範例（虛構）：

| 項次名稱 | 判定 | 標準內容 | 單位 | 照片至少 | 說明 | 實測欄 | 選填 |
|---|---|---|---|---|---|---|---|
| 外觀無變形、損傷 | 無 | | | 1 | 目視檢查 | | |
| 吊架間距 | 數值 | ≤ 3 | m | 1 | 以捲尺量 | | |
| 證明文件批號 | 文字 | 與送貨單相符 | | 1 | | 文字 | 否 |
| 試驗開始時間 | 無 | | | 1 | | 日期時間 | 是 |

### 一次開多張的貼上欄位

類型、系統、檢查表、派給誰與其他共用設定在頁面上選，不在貼上資料內。每一列貼上＝表格的一列；一列含多個位置時，每個位置開一張單。

| 欄 | 欄名（表頭別名） | 必填 | 格式 | 說明 |
|---|---|---|---|---|
| 1 | 分項名稱（名稱、材料、設備） | 是 | 1～128 字 | 此欄空白、其餘欄有值的列視為合併儲存格，沿用上一列的名稱並標「沿用上一列」 |
| 2 | 位置 | 施工必填；進料、測試選填 | 位置名稱，多個用「、」「，」「;」或「/」分隔 | 與啟用中的位置名稱比對（忽略大小寫與空白）；比對不到標紅，要使用者選，不自動猜；可寫 `跨區／整棟` |
| 3 | 批次或送貨單號（批次、送貨單號） | 否 | 進料：送貨單號 ≤ 64 字；施工、測試：批次名稱 ≤ 64 字 | 批次名稱在專案內找不到時預覽標「將新增批次」，確認後先建立批次再開單 |
| 4 | 預定完成日（完成日） | 否 | `YYYY-MM-DD`，也接受 `YYYY/M/D` | 固定日期 |
| 5 | 進貨數量（數量） | 否，限進料 | 大於 0 的十進位數，整數最多 9 位、小數最多 3 位 | 一列有多個位置時不可填，整列標錯，請拆成多列（每位置數量不同） |
| 6 | 單位 | 有數量時必填，限進料 | ≤ 16 字 | 例 `組`、`支` |
| 7 | 位置補充 | 否 | ≤ 256 字 | |

範例（虛構；進料單）：

| 分項名稱 | 位置 | 批次或送貨單號 | 預定完成日 | 進貨數量 | 單位 | 位置補充 |
|---|---|---|---|---|---|---|
| 避震器 | 3F 東區、3F 西區 | D-2301 | 2026-12-31 | | | |
| 水管 200A | B1 機房 | D-2302 | 2026-12-31 | 12.5 | 支 | 北側牆邊 |
| （空白） | B2 機房 | D-2302 | | 8 | 支 | |

第三列沿用「水管 200A」；施工單的範例相同，只是第 3 欄放批次名稱，第 5、6 欄不填。

### 位置貼上欄位

| 欄 | 欄名（表頭別名） | 必填 | 格式 |
|---|---|---|---|
| 1 | 位置名稱（位置、名稱） | 是 | 1～128 字；同專案不重複（casefold），貼上內重複也算 |
| 2 | 樓層 | 否 | ≤ 32 字；不從名稱推測 |

範例：`1F 大廳`／`1F`、`2F 東區`／`2F`、`4F 機房`／`4F`（兩欄以 Tab 分隔）。一次最多 100 列，全有全無；`跨區／整棟` 為內建，貼上時視為重名。

## 操作紀錄事件

所有事件與資料變更同交易（ALG-R06）。每個新事件**必須**四處同步，且由實際寫入該事件的任務在同一個 PR 加入（契約測試要求程式已使用該事件字串，不能預先整批登記）：`services/audit.py`、`release/audit-events.json`、`frontend/src/admin/audit-log/auditLabels.ts`、契約 fixture。

| 事件 | 狀態 | 帶什麼（`before`／`after` 重點） |
|---|---|---|
| `inspection_task.created` | 新 | `creation_group_id`、批次、類型、系統、位置、狀態、`from_task_id`（有的話） |
| `inspection_task.dispatched` | 新 | 派出人、指派人 |
| `inspection_task.assigned` | 新 | 前後指派人（清空為空值，事件須宣告該欄可空） |
| `inspection_task.updated` | 新（取代 `renamed`、`location_updated`） | 變動欄位的前後值 |
| `inspection_task.basics_corrected` | 新 | 變動欄位前後值、原因 |
| `inspection_task.checklist_applied` | 新 | 檢查表、`apply_to_open_sheets`、`reinspect`、每項 `change` 摘要 |
| `inspection_task.cancelled` | 補欄位 | 作廢前狀態（可為 `COMPLETED`）、原因 |
| `inspection_task.restored` | 補欄位 | 恢復後狀態 |
| `inspection_task.deleted` | 補欄位 | 狀態、類型、系統、位置、指派人、`started_by`、批次、`creation_group_id`、`via`（`delete`／`undo_batch`） |
| `inspection_task.corrected` | 沿用 | 結果層級更正（備註、實測值、不適用原因、照片說明） |
| `inspection_result.overwritten` | 新 | 檢查項目、前一版的判定、嚴重度、實測值、說明、前一版填寫者與時間；只列有變動者 |
| `inspection_result.deficiency_registered` | 新 | 缺失、檢查項目、`place_note`、說明、嚴重度 |
| `inspection_result.follow_up_registered` | 改 | 加缺失識別、`state`、`method`、照片數 |
| `inspection_batch.created`、`.updated`、`.deleted` | 新 | 批次名稱（改名帶前後） |
| `project_zone.active_changed` | 新 | 位置、`is_active` 前後 |
| `project_zone.created`、`.updated`、`.deleted` | 沿用 | `updated` 另含樓層 |
| `report.sent`、`report.owner_responded`、`report.paper_returned`、`report.print_ready_marked` | 新（`report-delivery` 定義） | 本規格只要求同交易與四處同步 |
| `inspection_plan.completion_date_changed`、`inspection_task.items_updated`、`inspection_task.renamed`、`inspection_task.location_updated` | **停用** | 保留在目錄標「停用」，不再產生；歷史資料仍可顯示 |

不記：開始與完成（人與時間已在單上）、首次填寫、內容相同的結果重送、符合項只改說明。

## 權限碼

| 碼 | 最低角色 | 變更 |
|---|---|---|
| `inspection_task.read` | 查閱人員 | 沿用；草稿另依工程師以上 |
| `inspection_task.create`、`.dispatch`、`.assign`、`.manage`、`.cancel` | 工程師 | 沿用（`.cancel` 的畫面用語是作廢） |
| `inspection_task.inspect` | 查核人員 | 沿用（填寫、開始、完成、暫存、改善中、補照片） |
| `inspection_task.correct` | 查核人員 | 沿用（完成後更正單項） |
| `inspection_task.delete` | 工程師 | 由 `inspection_task.delete_draft` 改名並擴大適用範圍 |
| `inspection_task.delete_started` | 經理 | **新**：刪除進行中無紀錄、作廢前已開始且無紀錄的單 |
| `inspection_task.void_completed` | 經理 | **新**：作廢與恢復已完成單 |
| `inspection_result.read`、`.follow_up` | 查閱人員、工程師 | 沿用（`.follow_up`＝登記已改善與新增缺失處） |
| `project_zone.read`、`.manage` | 查閱人員、工程師 | 沿用 |
| `project_inspection_item.read`、`.edit` | 查閱人員、工程師 | 沿用 |
| `inspection_plan.read`、`.create`、`.manage`、`.archive`、`.unarchive` | — | **撤回**（5 個） |

批次與系統選單不另設碼。進貨統計不用權限碼，由服務層依明確角色清單判斷（專案經理、專案查閱人員；Admin 放行），每個端點與路由守衛共用同一個判斷函式。每個新碼與改名要同步：`permission_codes.json`、`services/access_summary.py`、前端權限契約檔與 `planningPermissions` 對應、`tests/services/test_permissions.py`、`tests/api/test_permission_matrix.py`、`tests/permission_conversion_fixtures.py`、`docs/intents/07-permission-model.md`（意圖 PR 負責）。舊 alembic 版本檔不改。查閱人員的讀取範圍不收窄（R94）。

## 逾期與通知

- 唯一判定入口：`overdue_sheets` 服務（取代 `overdue_plans`）：`due_date < 臺灣今天` 且 `status IN ('PENDING','IN_PROGRESS')`；`overdue_days` ＝今天減 `due_date` 的日數。清單、概況卡、管理台逾期頁、逾期彙整信共用，並提供批次函式（一頁清單的查詢數不隨張數增加，有測試）。
- 逾期彙整信：沿用 ADM-R86 的開關、收件人（專案經理與被指派人）與每日彙整；單位由計畫改為單，每專案一段、段內列單（分項名稱、位置、預定完成日、逾期天數、連結 `/projects/{id}/sheets/{sheetId}`）。信件量會比以前多，只列未完成的逾期單。
- 修改預定完成日不即時寄信（原 IP-R33 的說明移入本條）。不新增其他郵件（無派出信、無業主通知信）。

## 前端

### 名詞常數表

前端文字集中在一個詞庫檔（`terms.ts`），各頁只引用鍵。

| 鍵 | 用語 | 備註 |
|---|---|---|
| `sheet` | 查驗單 | 舊稱「任務」「查核任務」不再出現 |
| `checklist` | 檢查表 | 舊稱「查核項目」 |
| `item` | 檢查項目 | 舊稱「查核項次」「項次」 |
| `itemName` | 分項名稱 | |
| `loc` | 檢查位置（簡稱「位置」） | 不再稱「分區」 |
| `open` | 開查驗單 | |
| `void` | 作廢 | 不再用「取消任務」；結果層級稱「舊結果（標準已變更）」 |
| `del`、`disable`、`restore` | 刪除、停用、恢復 | |
| `system`、`type`、`phase` | 系統、類型、時機 | 時機只記錄與列印 |
| `batch` | 批次 | |
| `report`、`issue` | 報告、核發 | |
| `mySheets` | 我的查驗單 | |
| `library` | 檢查表範本 | 與「報告樣板」分開，不單稱「範本」 |
| `reportTemplate` | 報告樣板 | |
| `roleManager` | 專案經理（工地經理） | 其餘角色：專案工程師、專案查核人員、專案查閱人員 |
| `btnCreateDispatch`、`btnConfirmDone` | 建立並派出、確認完成 | 按鈕用詞例外：完成的確認鈕固定「確認完成」；「建立並派出」是 `check-button-copy` 的例外詞，兩者列進詞庫 |

狀態與列舉的顯示字見[代碼列舉](#代碼列舉)；缺失衍生狀態「已查完，缺失待處理」；逾期標籤「逾期 N 天」。

### 路由

新外殼的完整路由表；舊路由（`/projects/:projectId/planning*`、`/progress*`、`/inspection-items*`、`/tasks*`、`/overview/projects/:projectId/tasks*`）全部移除、不轉址（R95）。所有帶 ID 的路由先過 UUID 守衛與動作權限守衛，直接輸入網址不得繞過權限或狀態限制；重新整理停在同一資源。

**全站**

| 路徑 | 頁面 | 最低角色 |
|---|---|---|
| `/login`、`/forgot-password`、`/reset-password`、`/verify-email`、`/accept-invitation`、`/confirm-email-change`、`/confirm-password-change`、`/setup`、`/welcome`、`/settings`、`/support*` | 帳號與支援（不變） | 依現行 |
| `/` | 登入落點（維持現行規則） | — |
| `/sheets` | 我的查驗單（現場殼） | 查核人員 |
| `/sheets/:sheetId` | 現場單頁（分頁：項目、照片、缺失與處置） | 查核人員 |
| `/sheets/:sheetId/photos`、`/sheets/:sheetId/deficiencies` | 現場單頁的照片、缺失分頁 | 查核人員 |
| `/sheets/:sheetId/fill/:pointId` | 逐項填寫 | 查核人員 |
| `/sheets/:sheetId/review` | 完成前檢視 | 查核人員 |
| `/projects` | 我的專案 | 專案成員 |
| `/projects/new`、`/projects/manage` | 建立專案、全部專案管理 | Admin 或專案建立權 |
| `/overview`、`/overview/projects/:projectId/sheets`、`/overview/projects/:projectId/sheets/:sheetId` | 全部專案總覽（管理台） | 管理權 |
| `/templates` | 檢查表範本（維護） | 範本管理權 |
| `/templates/report*` | 報告樣板 | 範本管理權 |
| `/templates/suggestions/*` | 範本建議審核 | 範本管理權 |
| `/accounts*`、`/companies*`、`/logs` | 人員、公司、操作紀錄 | 管理權 |

**專案內**（共用外殼，頁籤＝概況、查驗單、檢查表、報告、成員）

| 路徑 | 頁面 | 頁籤 | 最低角色 |
|---|---|---|---|
| `/projects/:projectId` | 概況 | 概況 | 查閱 |
| `/projects/:projectId/edit` | 修改專案、結案、封存、轉移經理 | （概況內「管理」） | 工程師／經理 |
| `/projects/:projectId/sheets` | 查驗單清單 | 查驗單 | 查閱 |
| `/projects/:projectId/sheets/new` | 開查驗單（單張，一頁三段） | 查驗單 | 工程師 |
| `/projects/:projectId/sheets/new/many` | 一次開多張 | 查驗單 | 工程師 |
| `/projects/:projectId/sheets/:sheetId` | 單頁（項目）；「修改內容」在單張頁內修改；`/photos`、`/deficiencies`、`/log` 為其分頁（`/log` 讀 `GET /inspection-tasks/{id}/events`） | 查驗單 | 查閱／工程師（修改） |
| `/projects/:projectId/checklists` | 檢查表清單 | 檢查表 | 查閱 |
| `/projects/:projectId/checklists/new` | 新增檢查表（可貼上） | 檢查表 | 工程師 |
| `/projects/:projectId/checklists/library` | 從檢查表範本挑選加入 | 檢查表 | 工程師 |
| `/projects/:projectId/checklists/:checklistId` | 修改檢查表（含套用選擇） | 檢查表 | 工程師 |
| `/projects/:projectId/reports`、`/new`、`/:reportId`、`/:reportId/history` | 報告清單、新增、詳情、版次與更正紀錄 | 報告 | 由 `report-delivery` 定義 |
| `/projects/:projectId/members`、`/new`、`/:userId/edit` | 成員 | 成員 | 查閱／經理 |
| `/projects/:projectId/zones` | 位置管理 | （概況內「管理」） | 工程師 |
| `/projects/:projectId/batches` | 批次管理 | （概況內「管理」） | 工程師 |
| `/projects/:projectId/intake-quantities` | 進貨數量統計 | （概況內，只有經理與查閱人員看得到入口） | 專案經理、專案查閱人員（明確清單） |

「照這張再開」＝ `/projects/:projectId/sheets/new?from=:sheetId`（預填基本資料）。清單的篩選條件以查詢參數保存在網址（`view`、`type`、`system`、`assignee`、`q`、`in_report`、`dispatched_by_me`、`batch`、`zone`），從概況卡進入時帶入並顯示可一鍵移除的條件列。

### 各頁區塊與狀態句

#### 狀態句

句子是純文字，放在標題下方；`{}` 為動態值；缺資料時只留可做的動作。**一行**（「現在」加「下一步」，手機不再占三行）用於概況、查驗單清單、我的查驗單、逐項填寫、完成前檢視與各管理頁；**三句**（這是／現在／下一步）只用於單頁（內業與現場）與報告頁。

| 頁 | 形式 | 句子 |
|---|---|---|
| 概況 | 一行 | 共 {n} 張，{d} 張完成（已完成且沒有未改善缺失）；{k} 張有缺失，等處置。下一步：有缺失→「按缺失待處理」；有可出報告→「按可出報告」；否則「等現場填寫」 |
| 查驗單清單 | 一行 | 共 {n} 張，{w} 張等現場填。下一步點名稱進到那一張 |
| 我的查驗單 | 一行 | 有 {n} 張待填。點第一張開始填寫；沒待辦就休息 |
| 開查驗單 | 一行 | 共三段，你在第 {k} 段。下一步：選檢查表／填分項名稱與位置／選誰去查 |
| 一次開多張 | 一行 | 將建立 {n} 張（{k} 種）。填列或貼上；沒問題按「全部建立並派出」 |
| 逐項填寫 | 一行 | 第 {i}／{n} 項，本項還差 {k} 張照片 |
| 完成前檢視 | 一行 | 符合 {a}、不符合 {b}、不適用 {c}、未填 {d}。沒問題確認完成 |
| 單頁（內業、現場） | 三句 | 這是：{類型}查驗單／現在：已填齊 {f}/{n} 項，{x} 項不符合／下一步：依狀態——先派出、等現場開始、現場補完 {m} 項後完成查驗、可以做成報告、有不符合先登記處置 |

#### 各頁版面與流程

每頁寫明：區塊由上到下的順序、按鈕字、對話框、空白狀態、手機版、完成後的畫面與去向。以下是**最低標準**（R96）；「更好」之處以★標示，是對示範畫面的改進，位置與流程不變。

**概況**

- 順序：標題列（「＋ 開查驗單」主按鈕，僅工程師以上）→ 管理列（修改專案、位置管理、批次管理、進貨數量統計；進貨統計入口只有 `can_view_intake_quantities` 為 true 者看得到）→ 五張可點卡片 → 系統×類型矩陣（圖例「格子寫法：6/8＝8 張裡完成 6 張；紅字是有缺失的張數；點格子看那一類」）→ 報告卡（待核發 n 份、已核發 n 份、最近核發、「前往報告」）→ 專案生命週期面板。
- 卡片去向：現場待填→清單 `view=PENDING`；缺失待處理→`view=DEFICIENCY_OPEN`；可出報告→`view=COMPLETED&in_report=NONE`；我派的未完成→`dispatched_by_me=true`；逾期→`view=OVERDUE`；矩陣格子→帶 `inspection_type` 與 `system_name`。清單上顯示可一鍵移除的條件列。
- 概況總張數排除草稿時，在同一數字旁補「另有 N 張草稿」；清單總張數含草稿時在旁補「含 N 張草稿」，只顯示目前角色可見的數量。兩邊算法不變。「可出報告」卡旁明示包含有缺失的單，不代表無缺失（#1305，協調者判斷）。
- 空白狀態（沒有檢查表也沒有單）：隱藏卡片與矩陣，改顯示「開始使用」三步：①加入成員（到成員頁）②準備檢查表（到檢查表頁）③「＋ 開第一張查驗單」；已完成的步驟打勾。
- 手機：五張卡上二下三、格線不斷開★；矩陣改為每個系統一張列卡（列出進料、施工、測試三格），不橫捲。

**查驗單清單**

- 順序：標題列（「＋ 開查驗單」）→ 一句說明（「查驗單＝這一次要查的一張單；檢查表＝事先印好的表」）→ 篩選區（類型晶片帶張數；系統、負責人下拉；狀態晶片帶張數：全部、草稿、待填、進行中、已查完缺失待處理、逾期、已完成；搜尋「分項名稱、檢查表、位置、送貨單號」；「只看我派的」）→ 條件列（從概況帶入時）→ 依系統分組的清單（組頭：系統名、「{done}/{total} 完成」、有草稿時「另有 {draft} 張草稿，還沒派出」）→ 勾選批次列 →「已作廢（{n}）」收合區（預設收起，展開才讀）。
- 桌機用表格，欄：分項名稱（副行「檢查表｜位置」，進料另顯送貨單號）、類型、負責人、狀態（逾期另加「逾期 N 天」標籤）、下一步。手機用列卡（名稱、副行、類型／系統／負責人三枚標籤、狀態、下一步）。
- 「下一步」用語（**唯一來源**，`admin-dashboard` 等其他規格引用本表、不另列）：草稿「還沒派出」（按鈕「派出」「刪除草稿」，兩鈕間距 ≥ 8px★）；待填「等現場開始」；進行中「現場還有 {m} 項沒填齊」；已完成無未改善缺失「可以做成報告」；已收進報告「已收進報告 {編號}」；有未改善缺失「有不符合，待處理」；已作廢「不算進度」。
- 勾選：草稿可勾，出現「一起派出（{n} 張）」；已完成且未收進報告者可勾，出現「做成報告（{n} 張）」；另有「全選這 {n} 張」「取消全選」；顯示「已選 {n} 張（其中 {h} 張被篩選隱藏）」。「一起派出」開對話框「派給誰？」，按鈕「確認派出」；「做成報告」帶入已選的單進報告新增，已選的單即報告的收錄範圍，可直接「產生報告」（確認資料步驟可略過，見 `report-delivery`）。
- 空白：「還沒有查驗單。」加「＋ 開第一張查驗單」；篩選後沒有「這個範圍沒有查驗單。」加「清除篩選」。
- 手機★：篩選收成「篩選（{n}）」按鈕（展開面板，n 是已套用條件數），第一筆資料起點 ≤ 400px；負責人下拉與其標籤同列。

**開查驗單（單張）**

- 順序：標題列（「開查驗單」與「一張／一次多張」切換，切換不丟已填內容）→ ①查什麼（類型晶片；系統；檢查表挑選）→ ②這次查的是（分項名稱；位置多選，可「新增位置」就地加入；時機；預定完成日；批次；進料的進場日、送貨單號、存放位置、數量與單位；測試的介質、測試壓力）→ ③誰去查（派給；「稍後再指派（存成草稿）」）→ 預覽（「將建立 {n} 張查驗單」，與「派出後，{名} 的手機會看到這張單」或「存成草稿後不會通知任何人」）→ 底部：［建立並派出］［先存草稿］［取消］。
- 空日期欄在未聚焦且沒有值時明確顯示「未設定」（篩選顯示「不限」），聚焦後使用同一個原生 date／datetime-local 輸入，不補今天或改資料格式。保留原有進場日與實際檢查日預設；使用者清空選填日期時仍存空值。系統提示依所選檢查表的 default_system、last_system 與無預設三種情形說明，不宣稱一定有檢查表預設系統（#1305，協調者判斷）。
- 自動帶入：進頁時依 `GET …/inspection-items?sort=RECENT` 帶入預設類型（`recent.inspection_type`）、該類型最近用過的檢查表，系統取該檢查表的預設系統，**沒有預設系統時帶它的 `last_system`**（系統仍可改）；分項名稱旁顯示範例提示（例：避震器、水管 200A）。沒有該類型的檢查表時顯示「這個專案還沒有『{類型}』的檢查表」，並提供「從檢查表範本挑一份」（對話框就地加入並自動選好）與「自己建立新的檢查表」。
- 檢查表欄完整呈現「目前選用」、名稱與檢查項目數；［換一張］才開共用選擇框。單張與多張沿用同一欄。從範本挑選與新增位置使用中央 modal，背景不可操作，搜尋、類型與可捲動清單留在框內；選了才可按［用這份］，關閉回原觸發鈕。範本與新建檢查表入口集中在選擇框內；自行新建檢查表仍走原新建頁與離頁保護（範本挑選位置為負責人試用回饋；選中摘要為協調者判斷）。
- 從查驗單清單派出時，確認框顯示本次張數與每張單名、位置，只處理既有可派範圍，不改混選規則（#1305，協調者判斷）。
- **「建立並派出」不跳確認框**，按下就送出（R97）；補救靠預覽與完成後的「復原這批」。
- 失敗：整批不建立，頁頂 `Notice`「沒有建立任何一張單：{原因}。你填的內容還在」，錯誤欄位旁標紅並聚焦第一個錯誤。
- 手機★：預覽收在底部固定列上方；底部固定列主按鈕「建立並派出」自成一行，張數說明另放一行，不折行；固定列不蓋住輸入中的欄位。

**開單結果（同頁，不跳轉）**

- 顯示：「已建立並派出 {n} 張。下一步：由 {名} 現場填寫。」（草稿顯示已存成草稿，並提供就地選人與［派出這 {n} 張］主動作；［再開一張同樣的］為次要，復原入口不占手機固定底列）；逐張清單（分項名稱｜位置，點開進單頁）；按鈕：［再開一張同樣的］（帶 `from`）、［回查驗單清單］、［復原這批］（只有這批仍全是草稿或待填且無紀錄時顯示；復原是刪除，會開確認對話框「復原這批 {n} 張？」，按鈕「確認復原」）。
- 部分失敗不存在（整批原子）；冪等重送時顯示同一份結果。

**一次開多張**

- 建立張數旁用「N 個分項名稱」說明不同名稱數，沿用原計數；空白列明示「新增查驗單／新增」，不當成已開的下一張（#1305，協調者判斷）。

- 順序：標題列（同上切換）→ 共用設定（類型、系統、檢查表（自動帶入）、位置（共用，列內可另選）、預定完成日、派給、進料的進場日）→ 工具列（「要開的單」、表格／卡片切換、「貼上 Excel 資料」）→ 貼上區（展開時：貼上框［對照］→ 預覽表，「沿用上一列」標示、位置對不上以該列下拉選；預覽時只有「帶入 {n} 列」是主按鈕★）→ 表格（欄：#、分項名稱、位置、批次或送貨單號、派給、檢查表、刪除；最下面永遠有空白列；進料時列下方展開進貨數量與單位）→ 底部：「將建立 {n} 張查驗單（{k} 種）」、［取消］、［全部建立並派出］。
- 每列的派給與檢查表預設「沿用（{共用值}）」，可另選；位置選單在該列下方展開，不擠開旁邊欄位。不確認，直接送出；失敗保留輸入並標紅有問題的列，頁頂「有 {n} 列要補」。完成後顯示開單結果（逐列）。
- 空白：表格有三個空白列（手機一張空白卡）；「還沒有資料：在表格輸入，或貼上 Excel」。
- 桌機★：同列控制項高度一律 44px 且上下緣對齊。手機★：改卡片（「第 {i} 張」）、貼上預覽改列卡（單號不斷行、「對不上」的下拉全寬）；底部固定列張數一行、［全部建立並派出］一行不折行。

**單頁（內業）**

- 順序（桌機）：返回連結 → 標頭（分項名稱、狀態標籤、逾期標籤）→ 三句狀態與動作列（主按鈕：草稿「派出」；已完成且有未改善缺失「處理缺失」（到缺失分頁）；已完成其餘「做成報告」或「已收進報告 {編號} →」；其餘無主按鈕。次要動作依狀態與角色：「改派」（草稿、待填、進行中）、「代填」（待填或進行中，工程師以上，開現場單頁 `/sheets/:sheetId?proxy=1`，完成前檢視的代登預設勾選）、「照這張再開」（任何狀態，帶基本資料開新單）、「更正基本資料」（已完成））→ 資料區（檢查表、位置與補充、時機、批次、進場日、送貨單號、預定完成日、派給）→ 分頁（檢查項目、照片、缺失與處置、紀錄）→ 頁底「弄錯了？」區。
- 查閱人員，或專案已結案／封存時，未改善缺失的入口改為外框「看缺失」，仍切到缺失分頁；具處理權限且專案使用中者維持主按鈕「處理缺失」。狀態句「有不符合，待處理」維持原文，僅陳述目前狀態。
- 手機★：狀態句與主按鈕提前到標頭下第一屏，資料區收合成「詳細資料」；分頁籤不超過四個、不折行、末頁籤不被切；「登記處置」一行不折行。
- 「弄錯了？」說明（依狀態與角色，不顯示做不到的動作；刪除、作廢放此區，不與一般按鈕並排）：草稿「這張單還沒派出。」；待填「這張單已派出，但現場還沒有人開始填。」；進行中無紀錄「現場已按『開始』，但還沒有任何結果、照片或登記。」；有紀錄「這張單已有 {r} 項結果、{p} 張照片，不能刪除。進行中填錯某一項，直接改那一項。整張弄錯，可以作廢：紀錄保留，不算進度、不進報告。」；已完成「這張單已完成，不能刪除。整張弄錯，可以作廢；只是資料寫錯（分項名稱、位置、進場日、送貨單號、數量、實際檢查日），可以『更正基本資料』（舊值會保留）。」；已作廢「這張單已作廢（{階段}；原因：{原因}）。不算進度、不進報告，紀錄還在。」。按鈕字：「修改內容」「刪除這張單」「作廢這張單」「恢復」「更正基本資料」。權限不足時改顯示「要刪除這張單，請找專案經理。」等指引。
- 對話框：作廢（「作廢這張查驗單？」，原因必填，勾「作廢後照這張再開」，［確認作廢］［取消］）；刪除（「紀錄：這張單沒有任何紀錄。刪除後無法復原，操作紀錄會保留。」［確認刪除］）；恢復（「恢復後回到作廢前的狀態，重新計入進度。」［確認恢復］）；更正基本資料（欄位：分項名稱、位置、位置補充、進場日、送貨單號、進貨數量與單位、實際檢查日，只列該類型有的欄；原因必填，「舊的值會保留在紀錄裡」，［確認更正］）；改派；更正這一項。被報告擋下時：「不能作廢：這張單已收進已核發的報告 {編號}。請專案經理到報告頁按『更正這份報告』……」，按鈕「前往報告 {編號}」。
- 空白狀態：檢查項目分頁沒有項目不可能（至少一項）；照片分頁「這張單還沒有照片」；缺失與處置分頁「沒有缺失」；紀錄分頁「還沒有紀錄」。

**缺失與處置分頁、「登記處置」對話框**（內業單頁與現場單頁共用）

- 分頁順序：標題列（「缺失與處置」，工程師以上有「新增另一處缺失」，限已完成的單）→ 依檢查項目順序、同項依第 {seq} 處排列的缺失卡，未改善的排在已改善之前。
- 每張缺失卡由上到下：「{檢查項目名稱}（第 {seq} 處）」＋嚴重度標籤（輕微／一般／嚴重）＋狀態標籤（待處理／改善中／已改善）→ 位置說明（`place_note`，沒有不顯示）→ 不符合說明 → 初查照片縮圖 → 歷次改善紀錄（新的在上：日期、登記人、狀態、處置方式、說明、改善照片縮圖與張數）。按鈕為［處理缺失］（工程師以上；缺失已是「已改善」時改為［再登記一次］；查核人員為［登記改善中／補拍照片］）：卡片夠寬時在標題列右側，窄卡片在不符合說明之後、滿版。卡片夠寬時初查照片與歷次改善紀錄左右並排，窄卡片單欄。已完成但專案已結案的單不顯示按鈕。
- 空白：「沒有缺失。」（已完成且沒有不符合）；單尚未完成：「完成查驗後，不符合的項目會在這裡登記處置。」
- 對話框「登記處置：{檢查項目名稱}（第 {seq} 處）」，欄位順序：①結果（單選：改善中、已改善；查核人員只看到「改善中」，旁註「已改善要由工程師確認」）②處置方式（選填單選，依單的類型，含「其他」）③說明（必填）④改善後照片（［拍照 +］［從相簿選］並排全寬，附縮圖；選「已改善」時至少一張，缺少時欄旁顯示「請至少附一張改善後照片」）。按鈕［確認登記］［取消］；成功後關閉對話框、卡片即時出現新紀錄與新狀態標籤，並以 `Notice` 顯示「已登記：{狀態}」。照片未傳完時［確認登記］停用並顯示「還有 {u} 張照片上傳中」。

**我的查驗單（現場）**

- 順序：標題 → 頂端提示列（「補改善後照片」的缺失數；從填寫頁暫存回來時的 `Notice`「{單名} 已暫存，還要補 {N} 項」）→ 一列：範圍切換（我的／全部人員）與狀態晶片（待填、進行中、已完成，附張數）→ 搜尋 → 樓層鈕列（「全部樓層」加各樓層，附張數；點一下就切，不需確認；與狀態晶片並用；位置沒有樓層者歸「未設定樓層」，排最後；樓層排序由下往上：地下、地上（1F、2F…10F 依數字）、屋頂）→ 卡片清單（依專案分段）→ 「已完成」收合區。
- 卡片：分項名稱、副行「類型｜系統｜位置」、「已填 {complete}/{n} 項」、預定日與逾期標籤。**單一主按鈕**「開始填寫」或「繼續填寫」，其餘按鈕為外框鈕★；點卡片本體進現場單頁。按主按鈕：若單派給別人，先問一次「這張派給 {名}，要由你來填嗎？」［取消］［確認開始］；否則（待填時先呼叫 `:start`）直接進**第一個沒填齊的項目**，不經確認框、不經項目清單。
- 空白：「目前沒有要填的單。」；該樓層沒有單時顯示「這個樓層沒有符合的單」加「看全部樓層」。
- 手機★：範圍切換與狀態晶片併成一列；第一張卡起點 ≤ 400px；每張卡只有一顆實心主按鈕。
- 暫存或完成後回到此頁：保留樓層、晶片、搜尋與捲動位置（條件放在網址）。

**現場單頁**

- 順序：返回「我的查驗單」→ 標頭與三句狀態 →「開始填寫／繼續填寫」（同卡片行為）→ 分頁：項目（逐項結果列，點一項進該項）、照片、缺失與處置。已作廢：「這張單已作廢，不用填了（原因：{原因}）。」

**逐項填寫**

- 順序（由上到下，固定為：照片、實測、判定、備註）：頂列（「第 {i}／{n} 項」與「項目清單」）→ 項目名稱、標準與說明 → 就近顯示「已暫存」或「這一項還沒存」→ **照片區置前**：［拍照 +］［從相簿選］並排全寬★；有可沿用時再加［沿用上一張照片］；縮圖列（點縮圖進照片詳情，含「這張也適用於…」）；覆蓋提示「本項還差 {k} 張」；整體照片「加整體照片」在項目清單頁 → 實測欄（有的話）→ 判定三顆大鈕（符合、不符合、不適用，≥ 56px、符號加文字、初始皆未選）；選不符合顯示嚴重度與說明；選不適用顯示二選一「無此項目」「應查但無法量測」與原因（後者必填）；選符合且實測超標時在選項下方就地提醒（前端比對，R66）→ 備註 → ［上一項］［下一項］→ **固定底部列**［暫存離開］（次要）與前進主動作：目前項填齊且還有下一項時為［下一項］，最後一項填齊時為［完成查驗］；未填齊時保留［完成查驗（還剩 {N} 項）］缺項導引。
- ［暫存離開］：把目前項目未判定的輸入存成草稿（有輸入才存），已選的照片留在佇列繼續上傳，回「我的查驗單」並保留樓層與篩選，頂端 `Notice`「{單名} 已暫存，還要補 {N} 項」；若仍有照片未傳完，改顯示「{單名} 還有 {u} 張照片上傳中，還要補 {N} 項」，不出現「已暫存」（R72）。N＝`point_count - complete_count`。
- 現場完成後提示其他待查驗單：沿用現場清單 API 的待填與進行中狀態摘要，保留我的／全部與專案範圍，清除搜尋與樓層限制後取得張數及下一張入口；不得以已載入的分頁列數代替摘要，0 張時不指示點第一張（#1305，協調者判斷）。
- 完成前檢視先呈現實際檢查日、檢查人及代登欄位；現有最後確認框沿用同一份可修改的日期、檢查人，再列總照片數與不符合項數，不增減兩次確認。確認框開啟後預設日期固定，送出採畫面所見的日期；昨天查、今天登不改成登錄日，跨臺灣午夜也不暗換日期（#1305，協調者判斷）。
- 填齊預覽與確認分開：判定、必填值及已成功上傳照片都齊（不適用依 R68 免照片）時，立即更新填寫頁計數與前進／完成入口。文字、數字、日期欄聚焦或組字中只能存草稿，不因停筆時間升格。按判定、照片到位、離開輸入欄、下一項、暫存離開或完成查驗，只確認目前項目已看過的內容與版次，其他草稿不得跟著升格；清單及完成前檢視列未確認項數與逐項入口，仍有未確認草稿不能直接完成；輸入又有變動時前一次確認不得套用到新一版。已有正式結果改為不適用時，只先暫存，待下一項、暫存離開或完成等明確操作才覆寫；切回原判定保留先前輸入，回復原結果不新增多餘版次。慢回應保留新輸入，單項自動暫存失敗不阻擋其他項目，未知寫入不盲目重送。App 切走只保留草稿，重開後仍標示尚未確認；備份限原帳號與原查驗單，完成整張單或載入已非進行中的單時清除免填欄位的保留值。正式統計、報告與完成覆核維持 R60～R62 的資料來源。
- ［完成查驗（還剩 N 項）］：N > 0 時帶到第一個沒填齊的項目並說明還差幾項：「還有 {N} 項要補，已帶你到第一項」（`CMV`、`UDS` 引用本條，不另寫版本）；全部填齊（N = 0）才進完成前檢視。
- 項目清單頁：每項顯示狀態（符合、不符合、不適用、未填、待重填）、可勾選多項「把勾選的 {n} 項標成『無此項目』」，「只看不符合」晶片。
- 手機★：拍照與相簿鈕是第一屏最顯眼的操作；底部固定列不蓋住輸入中的欄位（鍵盤出現時上移）；判定鈕全寬。

**完成前檢視**

- 順序：計數列（「符合 {a}　不符合 {b}　不適用 {c}　未填 {d}」）→ 超標清單（前端比對，只提醒）→ 未填清單（「去填」）→ 實際檢查日（預設今天）→ 代登（預設不勾，勾了才選實際檢查人）→ ［確認完成］［回去改］。
- 去向：現場回「我的查驗單」，頂端 `Notice`「已完成查驗：{單名}」，保留樓層與篩選；內業回單頁。有不符合時 `Notice` 加「有 {k} 項不符合，已登記為缺失，請工程師處理」。

**其他頁（簡）**

| 頁 | 主要區塊 | 空白狀態 |
|---|---|---|
| 檢查表清單 | 依系統分組（預設類型與用過張數）、停用區、「從檢查表範本挑」「自己建立」；舊檢查表未設類型標「請補類型」 | 「還沒有檢查表。先從檢查表範本挑一份，或自己建立。」 |
| 檢查表編輯 | 名稱、預設類型與系統、檢查項目表格或卡片（可貼上、上移下移、帶入常用項目）、實測欄（型別、選填、起訖）、儲存；有受影響的未完成單時彈出套用選擇，已完成單不動 | 至少要有一個檢查項目 |
| 位置管理 | 位置清單（樓層、停用／恢復、改名）、新增、一次貼上；內建「跨區／整棟」唯讀 | 「還沒有位置，新增後開單就選得到」 |
| 批次管理 | 批次清單（改名、張數、刪除未使用者）、新增 | 「還沒有批次」 |
| 進貨數量統計 | 材料加總表（合計、其中還沒查完、退換貨標示）、沒填數量的進料單、說明「不是庫存」 | 「還沒有填過進貨數量的單。」 |

共通：結果與錯誤一律就近顯示在觸發操作的位置（`Notice` 或欄位旁），不用會自動消失的提示；表單離頁有未儲存內容時確認；按鈕字不得單獨用「完成」「確認」（`check-button-copy`）；例外詞「建立並派出」與完成確認鈕「確認完成」列進詞庫；畫面上「項次」一律稱「檢查項目」；360px 不橫向捲動、觸控區 44px。

### 新外殼必須保留的既有功能

逐項驗收見 SHT-AC93。範圍：個人設定、忘記密碼、支援與回報、人員與公司、操作紀錄、檢查表範本庫維護、範本建議審核、報告樣板、全部專案管理、邀請信、信箱驗證、深淺色、維護橫幅、版本頁尾、建立專案與本公司角色、轉移專案經理、專案封存與恢復；現場相簿多選；照片旋轉、亮度、註記、刪除、重送；內業照片編修與原圖對照；完成後換照片。

## 驗收條件

編號沿用預留區段：AC01～19 模型與升級、AC20～39 開單、AC40～59 狀態與動作、AC60～79 暫存與填寫、AC80～99 清單／概況／逾期／前端、AC100～119 位置與進貨。凡涉及鎖、遷移與資料庫行為的條件，SQLite 與 PostgreSQL 各跑一次。

### 模型與升級（AC01～AC19）

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| SHT-AC01 | 升級後的系統 | 呼叫任何 `inspection-plans` 端點；列出資料表、權限碼、錯誤碼、事件目錄 | 端點 404；`inspection_plans` 表、`plan_id` 欄與 5 個 `inspection_plan.*` 碼不存在；錯誤碼 `INSPECTION_PLAN_*` 不存在；計畫事件在目錄標停用 | R01 |
| SHT-AC02 | 專案有啟用的檢查表 | 開一張單；嘗試改檢查表或類型；少填必填欄位 | 一張單恰一個檢查表；PATCH 帶 `inspection_type` 或檢查表被拒絕；缺 `name`、類型、系統回欄位錯誤 | R02、R03 |
| SHT-AC03 | 三種類型各一張 | 開單時不帶 `phase`、帶 `phase`、`INTAKE` 帶 `phase` | `BUILD` 預設 `DURING`、`TEST` 為空、`INTAKE` 帶值 422；資料庫 CHECK 同樣擋 | R04 |
| SHT-AC04 | 範本庫系統「空調系統」，單 A 已選用 | 範本庫把系統改名；再列系統選單 | A 的 `system.name` 與 `system.code` 不變；選單含範本庫值與專案用過的值（`source` 正確）並回代碼 | R05 |
| SHT-AC05 | 專案有批次「第二批」 | 新增同名（含大小寫、空白差異）；改名；刪除使用中與未使用的批次 | 重名 409 `inspection_batch.name_conflict`；改名後單顯示新名；使用中 409 `in_use`；未使用 204；批次無狀態、日期欄位 | R06 |
| SHT-AC06 | 進料單與測試單 | 寫入數量 0、負數、4 位小數、有數量缺單位、施工單帶進場日、進料單帶介質 | 皆被拒（欄位錯誤或 `inspection_task.field_not_allowed`／`qty_invalid`）；資料庫 CHECK 同樣擋；合法值以十進位字串往返不失真 | R07 |
| SHT-AC07 | 專案檢查表 | 設預設類型與系統；加三種型別實測欄（含 `required=false`、`time_role`）；選填欄留空後完成 | 預設值只在開單時帶入；`datetime` 欄寫入與讀回；選填欄空白不擋完成；`time_role` 只允許用在 `datetime` | R08、R09 |
| SHT-AC08 | 一筆結果 | 查詢結果與資料列 | 同時有 `filled_by` 與 `judged_by`，目前相同；畫面不分開顯示 | R10 |
| SHT-AC09 | 「有資料的 v0.7.7 資料庫」（SQLite、PostgreSQL 各一）含 P 個專案（其中 K 個已有名為「跨區／整棟」的位置）、帳號、公司、位置、檢查表、範本、報告樣板、操作紀錄、報告系列編號（含已釋放與手改過者）與若干查驗單與報告 | 分別：不設旗標升級（24 張將被清空的表，逐張測「只有這張有資料」的庫，都要中止）；設 `INSPECTFLOW_ALLOW_DOMAIN_RESET=1` 升級 | 前者中止：訊息提及備份與明確同意的做法，`alembic_version` 仍是 v0.7.7 的版本、所有資料不變、v0.7.7 程式仍可啟動；後者成功，預期差額明確：`project_zones` ＝ 升級前加 P（每專案一個 `WHOLE`）、`audit_logs` ＝ 升級前加 K（撞名改名各一筆）、`report_sequences` 各系列高水位 ≥ 升級前已用的最大序號（含已釋放與手改者）、其他保留表逐表筆數相同；任務域各表為空，報告域 8 張表資料列為空但結構與升級前相同（`alembic check` 無差異）；既有專案各有一個 `WHOLE` 位置；之後自動配號不與已發出編號相同 | R12、R13、R15 |
| SHT-AC10 | 同上資料庫另含檢查表與位置 | 升級；核對保留表的子表筆數 | M1 沒有重建任何保留表（只 ADD COLUMN 與建索引）；所有保留表與其子表（數值標準、照片需求等）筆數升級前後相同；合法增量除外，見 SHT-AC09；外鍵檢查通過 | R14 |
| SHT-AC11 | repo 的 CI | 檢視第一支 0.8.0 migration 的合併順序 | 升級測試先於它合併，且在 CI 兩種資料庫都執行 | R15 |
| SHT-AC12 | 0.8.0 之後新增 migration 的 PR | 靜態檢查 | 無 drop 資料表／清空資料的語句；只用內建型別；重置 migration 的 `MAY_CHANGE_ROWS` 逐表宣告 | R16、R17 |
| SHT-AC13 | 重置後的儲存目錄 | 執行 `check_evidence_storage` | 列出孤兒照片檔；migration 本身未刪檔 | R18 |
| SHT-AC14 | 實測欄 `datetime` | 寫入 `2026-12-24T09:30`、`2026-12-24 09:30`、含秒或時區的值 | 第一種接受並原樣讀回；其餘 422 欄位錯誤；時間欄位 API 輸出為 UTC `Z` | R19 |
| SHT-AC16 | 範本庫系統 X（代碼 `HVAC`）；另一系統 Y | 把 Y 的代碼設成 ` hvac `；設成空白；開單時自由輸入新系統並填 `HVAC`；自由輸入新系統填 `PIPE`；名稱同 X 不填代碼 | Y 設 ` hvac ` 409 `template_system.code_conflict`（忽略大小寫與前後空白）；空白視為未設；自由輸入填 `HVAC` 422 `system_code_conflict`；填 `PIPE` 成功並存於單上；同名不填代碼沿用 X 的 `HVAC`；單上的代碼與名稱之後不隨範本庫改動 | R05 |
| SHT-AC15 | 單 A | 連續兩次 PATCH，第二次帶舊 `expected_row_version` | 第二次 409 `inspection_task.version_conflict` 並帶目前內容；每次變更 `row_version` 加 1 | R11、R54 |

### 開單（AC20～AC39）

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| SHT-AC20 | 一列 25 個位置的兩列（共 50 張）；另一請求 51 張 | 開單 | 50 張全部建立；51 張 422 `inspection_task.batch_too_large` 且一張不建 | R20、R21 |
| SHT-AC21 | 三列，第 2 列缺 `name`、第 3 列位置已停用 | 開單 | 422，`error.fields` 含 `/rows/1/name`、`/rows/2/locations/0/zone_id`；資料庫沒有任何新單、批次與稽核 | R20 |
| SHT-AC22 | 同一 `Idempotency-Key` | 同內容重送；不同內容重送；兩個請求併發送出 | 同內容回 200 與原回應、不重建；不同內容 409 `idempotency_conflict`；併發只建一組 | R22 |
| SHT-AC59 | 共用冪等表；同一鍵分別用於開單（`SHEET_OPEN`）與報告批次建立（`REPORT_BATCH_CREATE`）；冪等表唯一鍵衝突與已被刪除的外鍵 | 兩種用途各送；先送同鍵再送錯誤內容；觸發衝突 | 不同用途互不影響；同鍵同內容先查鍵就回放、不重新驗證；衝突轉成 409／422，沒有 500；`purpose` 欄不同的列可共存 | R22 |
| SHT-AC23 | `mode=DRAFT` 不帶指派人；`mode=DISPATCH` 不帶指派人 | 開單 | 前者建立草稿且沒有通知；後者 422 `/rows/0/assignee_id`，不建任何單 | R23 |
| SHT-AC24 | 3 張草稿，其中 1 張已被他人刪除 | 批次派出 | 整批 409 `invalid_transition` 並列出 `task_ids`；其餘 2 張仍是草稿；指派人不合格時 422 | R24、R28 |
| SHT-AC25 | 剛建立的一批：A、B 為 `PENDING`，C 為 `PENDING` | 復原；改成 C 已開始且有一筆草稿再復原；復原後以原鍵重送開單 | 第一次全部刪除並各寫 `deleted`；第二次 409 `undo_blocked` 列出 C 的原因 `HAS_RECORD`，三張都不動；原鍵重送 409 `open_request_undone` | R25 |
| SHT-AC26 | 已有同名同位置的 `PENDING` 單 | 查重複；再開單 | 查詢列出該單；開單仍成功（不擋） | R26 |
| SHT-AC27 | 施工、進料、測試各一列 | 施工不帶位置；進料與測試不帶位置；一列 3 個位置；位置為 `WHOLE` | 施工 422 `zone_required`；另兩者成功；3 位置建 3 張；`WHOLE` 可用 | R27 |
| SHT-AC28 | 指派人為查閱人員、已停用成員、他專案成員；檢查表已停用／零項目／他專案 | 開單 | 已停用檢查表回 409 `project_inspection_item.inactive`；其餘 422 並指到對應欄位 | R28、R29、TPL-R43 |
| SHT-AC29 | 開單後檢查表改預設類型與標準；範本庫改名 | 讀單 | 單上的類型、系統、快照維持開單當時的值 | R30、R32 |
| SHT-AC30 | 來源單 S 有結果、照片與缺失 | 以 `from_task_id=S` 開單 | 新單只帶基本資料，沒有結果、照片、缺失與指派；稽核 `created` 記 `from_task_id` | R31 |
| SHT-AC31 | `DISPATCH` 開 2 張 | 讀稽核；再注入稽核寫入失敗重做 | 每張單 `created`、`dispatched`、`assigned` 各一筆且帶 `creation_group_id`；失敗時單、批次與稽核皆不存在 | R33 |
| SHT-AC32 | 開單同時有人停用所選檢查表 | 併發執行（兩種資料庫） | 結果只有兩種：開單成功且停用在後；或停用在先、開單 409 `project_inspection_item.inactive`；不出現開成功卻用到已停用的檢查表 | R34、R50、TPL-R43 |
| SHT-AC33 | 貼上範例（含沿用上一列、多位置、數量與多位置並存、位置比對不到、批次不存在） | 預覽 | 逐列標示沿用、錯誤與「將新增批次」；有錯誤時不能帶入；第 3 欄對進料當送貨單號、其他類型當批次 | R35 |
| SHT-AC34 | 只貼六欄的舊格式、八欄新格式、含表名與表頭的檢查表資料 | 預覽 | 皆正確對應；數值標準文法與錯誤訊息沿用；`實測欄` 與 `選填` 轉成實測欄；一列只建一個實測欄；無法辨識的判定不被猜測 | R36 |

### 狀態與動作（AC40～AC59）

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| SHT-AC40 | 各狀態的單 | 逐一嘗試每個動作 | 只有[轉換表](#轉換)允許的轉換成功；其餘 409 `inspection_task.invalid_transition`；`COMPLETED` 不可回 `IN_PROGRESS`；草稿不可作廢 | R40、R43 |
| SHT-AC41 | 單分別只有：一筆已失效結果／一筆草稿／一張軟刪除照片／一筆缺失與改善／一筆更正；另一張只按過「開始」 | 刪除 | 前五者 409 `has_record`（`details` 數量正確）；只按過開始的由經理刪除成功；用戶端傳「無紀錄」的假旗標無效 | R41、R63 |
| SHT-AC42 | 7 種單狀態 × 查閱、查核、工程師、經理 | 刪除、作廢、恢復 | 與[動作矩陣](#動作矩陣)逐格一致（表驅動測試，含作廢前未開始／已開始／已完成三種來源）；權限不足 403 | R42、R44 |
| SHT-AC43 | 作廢流程 | 不填原因、填 201 字、填 1～200 字；恢復 | 前兩者 422；成功後記 `cancelled_*` 欄位；恢復回作廢前狀態且結果、照片不變 | R43 |
| SHT-AC44 | `permission_codes.json` | 載入 | 有 `delete_started`、`void_completed`、`delete`；無 `delete_draft` 與 5 個 `inspection_plan.*`；角色對照測試通過 | R44 |
| SHT-AC45 | 單 A 同時被現行已核發報告、另一份草稿報告與一份已被取代的舊版收錄 | 作廢 A；改只被草稿與舊版收錄再作廢 | 第一次 409 `in_issued_report` 並帶報告編號；第二次成功，草稿報告同交易移出 A 並標預覽過期，舊版不擋 | R45 |
| SHT-AC46 | 已完成單，工程師與查核人員 | 更正基本資料與送貨單號；不帶原因；沒有變動；改類型欄位不符的欄 | 工程師成功，寫 `TASK_META` 更正與 `basics_corrected`，舊值保留，已核發報告與照片不變；查核人員 403；不帶原因、無變動、類型不符 422 | R46 |
| SHT-AC47 | 已完成單 | 更正判定或嚴重度；更正備註、實測值、不適用原因、照片說明 | 前者被拒；後者成功並留紀錄；「照這張再開」可走 | R47 |
| SHT-AC48 | 檢查表被 3 張已完成單、2 張進行中單（有結果、照片、草稿）、1 張草稿使用；改動含只改文字、改標準值、加減實測欄、改單位、改照片張數、刪項目、加項目；另有一張單的快照與檢查表不同步；預覽提案 A 後送提案 B；預覽後新增有效照片連結 | 預覽；PATCH 不帶選擇；`apply=false`；`apply=true` 且 `reinspect=true`；另一檢查表 `reinspect=false`；對含結構變動的項目送 `reinspect=false`；分別改變草稿、結果或照片連結 | 預覽分類以「該單目前快照」為基準且正確；不帶選擇 409 `apply_choice_required`；提案 B 與提案 A 不同或有效照片連結在預覽後改變時回 409 `preview_stale`，不寫入；`apply=false` 所有單不動；`true`＋`true`：文字項保留結果與照片、標準有變項與結構有變項的舊結果、照片、草稿標為歷史（檔案仍在）且待重填、被刪項留歷史、新項空白；`true`＋`false`：只有標準值變動的項保留結果並更新快照，結構有變動的項仍被重新查核；結構變動項送 `false` 不回 422、照樣被重新查核（只有標準值變動的項保留）；一張照片同時涵蓋文字項與要重填的項時，該照片對重填項的連結標為歷史、對文字項的連結仍有效，照片本身不作廢；已完成單永遠不動；每張被更新的單有 `checklist_applied`；新增的必填實測欄不會讓舊結果直接通過完成檢查 | R48、R49 |
| SHT-AC49 | 單 A 無紀錄；刪除與「現場結果寫入」「草稿存檔」「開始」同時送出 | 併發（兩種資料庫，各重複多次） | 只有兩種結局：刪除成功且寫入被拒（404 或 409），或寫入成功且刪除 409 `has_record`；沒有孤兒結果；沒有死結（死結重試後仍失敗回 503，不留半套資料） | R50、R51 |
| SHT-AC56 | 單 A 同時被一份報告選取；報告正在產製、或正在核發 | 同時作廢 A（兩種資料庫，各重複多次） | 只有兩種結局：作廢先完成（A 被移出待核發報告，或因已核發而 409）且報告端看到一致的收錄；或報告動作先完成且作廢隨後依最新狀態判斷；沒有死結；沒有「已作廢的單仍留在待核發報告」；重試後守門與授權有重新執行 | R45、R50 |
| SHT-AC57 | 同一專案有草稿單、有暫存草稿的進行中單、待核發與已核發報告；查閱人員、查核人員、工程師各一 | 讀清單、統計、概況、位置與批次張數、進貨統計、單詳情、暫存、報告引用 | 查閱人員：草稿單 404、所有張數不含草稿單、暫存內容與計數不回、`report_refs` 只含已核發、`pending_issue` 為空、進貨統計不含草稿；查核人員：看得到暫存內容與待核發報告引用，仍看不到草稿單；工程師：全部看得到；各角色的數字在清單與概況間一致 | R58 |
| SHT-AC50 | 事件目錄 | 比對 `audit.py`、`audit-events.json`、`auditLabels.ts`、契約 fixture | 事件表的新事件四處皆有；停用事件仍在目錄、不再被產生；稽核失敗會回滾資料變更 | R52 |
| SHT-AC51 | 各狀態的單 | 改派、清空指派 | 草稿、待填、進行中可改派；清空只限草稿；已完成與已作廢 409 | R53 |
| SHT-AC52 | 各狀態的單 | PATCH 各欄位 | 結果與[可修改欄位](#可修改欄位)表逐格一致；已完成的單 PATCH 被拒並提示走更正 | R54 |
| SHT-AC53 | 已結案專案 | 對單做任何寫入；產生報告 | 單的寫入被擋（沿用結案唯讀錯誤）；報告仍可操作 | R55 |
| SHT-AC54 | `allowed_actions` 不含 `delete` 的單 | 直接呼叫刪除；以 Admin 之外的低權限帳號偽造 | 伺服器依角色與狀態拒絕；`allowed_actions` 與伺服器實際判斷一致（表驅動） | R56 |
| SHT-AC55 | 單指派給 X，同專案另有查核人員 Y | Y 開始並完成 | 成功；`started_by`、`completed_by` 為 Y 而不是 X | R57 |

### 暫存與填寫（AC60～AC79）

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| SHT-AC60 | 進行中單、尚未判定的項目 | 存草稿（新建）；以對的版本更新；以舊版本更新；對 `PENDING` 與已完成單存草稿 | 201 回傳新的正整數版本（不保證為 1）；200 版本大於舊值（不保證連號）；409 `result_draft.version_conflict` 帶目前草稿（已消失時為 null）；後兩者 409 `inspection_result.task_locked` | R60、R62 |
| SHT-AC61 | 有草稿的單；其中一項已有結果、被改判到一半（草稿存在） | 讀完成預檢、進度、清單統計、概況、報告來源；按完成；把草稿填齊判定 | 草稿不影響統計、報告與 `judged_count`；舊結果在被取代前仍是目前結果；草稿項不計入 `complete_count`，預檢列 `draft_pending` 並擋下完成；判定成功後同交易草稿被刪除、新結果取代舊結果，草稿存取回 404／空 | R61 |
| SHT-AC62 | 單只有一筆草稿 | 刪除；作廢 | 刪除 409 `has_record`；作廢成功；丟棄草稿後（無其他紀錄）可刪除 | R63 |
| SHT-AC58 | 單 A（進行中）有結果、照片、暫存、缺失與更正事件，另有他單事件；查核人員、查閱人員、Admin | 讀 `GET /inspection-tasks/{id}/events`；讀整站操作紀錄 | 查核人員以上只看到 A 的事件摘要（白名單欄位、無原始 before／after）、查閱人員 403、草稿單依工程師以上；整站操作紀錄仍只有 Admin；舊事件（無 `task_id`）不出現 | R52 |
| SHT-AC63 | 三項檢查項目 | 標「無此項目」不帶原因；標「應查但無法量測」不帶原因；批次標 5 項無此項目；批次中含已有結果的項目 | 第一個成功；第二個 422；批次全有全無，含已有結果者整批 409；不適用項免照片；資料庫 CHECK 同樣擋不一致組合 | R64 |
| SHT-AC64 | 項目選不符合 | 不帶嚴重度或說明；帶齊 | 前者 422；後者成功；嚴重度為 `MINOR`／`MODERATE`／`SEVERE` | R65 |
| SHT-AC65 | 標準 `≤ 200`、實測 250 選符合 | 儲存 | 伺服器 201 且不產生警告、資料庫與報告沒有提醒內容；前端在選項下方就地顯示提醒且仍可儲存（邊界案例依 #1276） | R66 |
| SHT-AC66 | 5 項檢查項目，一張照片涵蓋 3 項，另有一張整體照片 | 完成預檢 | 涵蓋的 3 項算有照片；整體照片不計覆蓋；不適用項免照片；其餘缺照片列入 `photo_missing` | R67 |
| SHT-AC67 | 完成單 | 完成不帶日期；帶昨天；帶明天；完成後修改實際檢查日 | 預設臺灣今天；昨天成功；明天 422；`completed_at` 仍為登錄時間；完成後只能經 `:correct-basics` 修改（工程師以上、原因必填、舊值保留、未來日 422）；報告用 `inspection_date` | R68 |
| SHT-AC68 | 測試單：開始時間與結束時間是兩個不同的檢查項目（各一個 `datetime` 欄，標 `START`、`END`）；另有持壓時間與壓力降欄 | 先寫開始再寫結束且結束早於開始；等於；只填其一；先寫結束再寫開始（反序）；改檢查表使既有值矛盾後完成；持壓與壓力降任意值；檢查表標兩個 `START` | 前者與反序都 422 `end_before_start`（指向正在寫入的欄）；等於與只填其一成功；完成預檢列出 `end_before_start`；持壓與壓力降不被計算或換算；兩個 `START` 儲存時 422 `time_role_duplicate` | R69 |
| SHT-AC69 | 代登 | 選外部姓名為實際檢查人完成 | 沿用現行：`proxy_entry` 與 `actual_inspector*` 正確保存並印在結果 | R70 |
| SHT-AC70 | 項目已判定，完成前改判定、改嚴重度、改實測值、只改說明（符合）、內容相同重送；首次填寫 | 各送一次 | 前三者各寫 `overwritten` 並帶前一版；後三者不寫 | R71 |
| SHT-AC71 | 逐項頁已輸入且有 2 張照片還在上傳 | 按「下一項」；離開頁面；照片傳完 | 顯示「還有 2 張照片未上傳」，不顯示「已暫存」；離開後佇列繼續上傳；傳完才顯示已暫存；重新整理後的保留不在本版 | R72 |
| SHT-AC72 | 現場逐項頁 | 從相簿一次選 5 張；拍照 1 張 | 5 張一次進佇列並逐張上傳，`capture_source` 正確；兩個入口都在 | R73 |
| SHT-AC73 | 進行中單與已完成單；2 項不符合 | 對進行中單登記缺失；完成；對已完成單新增另一處缺失 | 進行中 409 `task_locked`；完成後自動各建一筆 `origin=AUTO`（說明與嚴重度取自結果）；新增另一處後該項有 2 筆 | R74 |
| SHT-AC74 | 缺失 D1、D2（同一檢查項目）各有改善照片 | 登記 `IMPROVING` 不帶說明；登記 `IMPROVING` 帶說明（可不帶照片）；`IMPROVED` 不帶說明或照片；帶齊；把 D2 的照片綁到 D1 的改善；嘗試修改或刪除既有紀錄；同鍵重送、同鍵改內容重送 | 改善中缺說明 422、帶說明成功（照片可無）；已改善缺說明或照片 422；帶齊成功並使缺失狀態為已改善；他筆缺失的照片被拒；紀錄表拒絕 UPDATE／DELETE；未通過＝再登記 `IMPROVING`；同鍵同內容回放 200、不重複登記，改內容 409 `deficiency.idempotency_conflict`；照片指紋含 `deficiency_id` | R75 |
| SHT-AC75 | 查核人員與工程師 | 登記改善中、補照片、已改善、新增缺失處 | 查核人員前兩者成功，後兩者 403；工程師全部成功 | R76 |
| SHT-AC76 | 進料、施工、測試缺失 | 各選合法與不合法的 `method`；`OTHER`；不選 | 依類型限制（進料不可 `REPAIR`、測試只可 `RETEST`、施工不可 `RETURN`）；`OTHER` 任何類型可；不選允許；缺失分頁與「登記處置」對話框依[區塊表](#各頁區塊與狀態句)：欄位順序（結果、處置方式、說明、改善後照片）與按鈕字正確，查核人員看不到「已改善」選項，已改善缺照片欄旁提示，照片未傳完時確認鈕停用 | R77 |

### 清單、概況、逾期與前端（AC80～AC99）

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| SHT-AC80 | 各種狀態、類型、系統、負責人的單 | 逐一與組合使用 `view`、`inspection_type`、`system_name`、`assignee_id`（含 `NONE`）、`dispatched_by_me`、`in_report`（`NONE`、`ANY`、不帶＝不限）、`sort=BY_SYSTEM`、`batch_id`、`zone_id`、`q`、`name_exact`（含全形與大小寫差異）；用舊 cursor 換篩選 | 結果正確；`name_exact` 與進貨統計、重複提醒用同一正規化；`BY_SYSTEM` 時同系統連在一起且與統計的組頭數字一致；篩選由資料庫執行；換篩選的 cursor 422；`q` 能比對分項名稱、檢查表、位置、送貨單號 | R80 |
| SHT-AC81 | 有缺失待處理的完成單、待填、進行中、草稿、已完成無缺失 | 讀清單 | 順序為缺失待處理、待填、進行中與草稿、已完成；同組內依建立時間與 UUID；已作廢只在 `view=VOIDED` 出現 | R81 |
| SHT-AC82 | 10 張與 200 張兩組資料 | 讀清單一頁 | 每列含 R82 所列事實；查詢次數不隨張數增加（有測試）；回應沒有「下一步」文案 | R82 |
| SHT-AC83 | 同一份資料 | 比對概況各卡數字與帶同條件的清單載入全部後的張數；比對統計晶片 | 完全相等 | R83 |
| SHT-AC84 | 有草稿、作廢、缺失、已收進報告的各種單 | 讀概況 | 卡片與矩陣符合定義：草稿與作廢不計入矩陣、`done` 為已完成且沒有未改善缺失（全部改善後的單算完成）、全無單的格為 `null`、只有草稿的格為 `total=0`＋`draft=n`；空專案回 `onboarding` 三步；沿用欄位仍在 | R84、R85 |
| SHT-AC85 | 預定完成日為今天、昨天、明天、未設；狀態各種；跨臺灣午夜 | 判定逾期 | 只有昨天以前且 `PENDING`／`IN_PROGRESS` 為逾期；今天、未設、草稿、已完成、已作廢皆否；清單、概況、管理台、郵件結果一致；預定日只接受固定日期 | R86 |
| SHT-AC86 | 兩個專案各有逾期單；專案經理與被指派人 | 觸發逾期彙整 | 每專案一段、列單；收件人與開關沿用 ADM-R86；改日期不即時寄信 | R87 |
| SHT-AC87 | 查核人員有跨專案的單 | 讀我的查驗單 | 預設派給我，可切全部；含進度（`complete_count`）與樓層；已完成不限 14 天；有需補改善後照片的缺失時 `header.needs_after_photos` 大於 0 | R88 |
| SHT-AC88 | 四種角色 | 登入並檢視導覽 | 專案頁籤依序為概況、查驗單、檢查表、報告、成員；全站為我的查驗單、我的專案、檢查表範本；登入落點與現行一致；經理顯示「專案經理（工地經理）」 | R89、R90 |
| SHT-AC89 | 全部畫面 | 搜尋舊詞「任務」「查核項目」「查核項次」「分區」「取消任務」；檢視各頁頂端 | 使用者可見字串全部來自詞庫且不含舊詞（技術識別字除外）；各主要頁依 R92 有一行或三句狀態句（單頁與報告頁三句，其餘一行）；沒有教學導覽與自動消失的提示 | R91、R92 |
| SHT-AC90 | 查閱人員 | 讀進度、結果、已核發報告 | 能力與升級前一致、沒有被收窄；沒有任何寫入入口 | R94 |
| SHT-AC91 | 舊路由 | 直接開 `/planning`、`/progress`、`/inspection-items`、`/tasks` 等 | 404 頁，不轉址；程式庫中舊頁面檔與其測試已刪除，測試去向表逐檔交代 | R95 |
| SHT-AC92 | 進行中單 S（5 項），第 3 項選了「不符合」尚未填嚴重度，並有 2 張照片正在上傳；另一單 T 已填齊；樓層與篩選已選好 | 在 S 按［暫存離開］；等照片傳完；重新開 S；再按［完成查驗（還剩 N 項）］；在 T 按它 | 暫存離開回我的查驗單並保留樓層、晶片與搜尋；上傳未完成時頂端顯示「還有 2 張照片上傳中，還要補 N 項」、不出現「已暫存」，傳完才顯示「S 已暫存，還要補 N 項」；重新開 S 時第 3 項的「不符合」選擇與其他輸入原樣帶回（草稿，不算結果、不影響進度）；N＝`point_count - complete_count`，點了帶到第一個沒填齊的項並提示；T 的 N=0 進完成前檢視 | R60、R72、R98 |
| SHT-AC94 | 專案有三張檢查表、最近用過的是 X；單張與一次多張兩種開單 | 進開查驗單；按「建立並派出」；成功後看結果；按「復原這批」；作廢框勾「作廢後照這張再開」 | 預設帶入最近用過的類型與檢查表 X；系統取 X 的預設系統，X 沒設時帶 X 上一張單的系統；就地新增位置與挑檢查表範本不離頁；「建立並派出」沒有確認框；同頁顯示已派出幾張、逐張清單、［再開一張同樣的］［復原這批］；復原需確認對話框；作廢後直接進預填的開單頁（只帶基本資料）；一張與一次多張切換不丟已填內容；一次多張每列可另選派給與檢查表、共用設定含進場日 | R43、R97 |
| SHT-AC95 | 進行中單；項目 1 已有一張照片，項目 2 沒有照片 | 在項目 2 按「沿用上一張照片」；刪除該照片；再試一次 | 一次 PATCH 使該照片同時涵蓋項目 1 與 2，項目 2 覆蓋立即滿足、無新增檔案；只有目前項沒照片且有 `last_photo` 時才顯示該鈕；總覽照片不被沿用；照片已刪除時失敗並提示；單不是進行中 409；「取消沿用」可移回；每項至少一張的完成檢查仍由伺服器判定 | R67、R98 |
| SHT-AC96 | 乾淨的測試專案（含最近用過的檢查表、一位現場人員、一個位置，進料類型） | 以 E2E 腳本走：開一張；一次三張（表格）與（貼上）；填三項並完成；拍一張並暫存回總表；從清單勾一張做報告 | 點、選、輸入各算一次，次數依序不超過 5、9、8、11、3、3（做報告含報告線的「產生報告」）；腳本把實際次數寫入測試輸出，超過即失敗 | R99 |
| SHT-AC97 | 現場人員有跨專案、位置樓層不同（含無樓層）的單 | 看樓層鈕；點一個樓層；與「未完整」並用；暫存回來；搜尋；傳 `floor=NONE` | 樓層鈕附張數且「全部」在最前；一點即切，不需確認；與狀態晶片、搜尋並用；張數依其他條件計算、排除自己；暫存回來保留樓層；無樓層者歸「其他」排最後，其餘依地下（B2、B1）、地上（1F、2F…10F 依數字）、屋頂由下往上排序；卡片按「開始填寫／繼續填寫」直接進第一個沒填齊的項目（別人的單先問一次、待填時先 `:start`） | R88、R98 |
| SHT-AC98 | 單有 5 項：A 完全填齊；B 已判定但照片不足；C 只有草稿（已選判定、必填實測未填，尚未成為結果）；D 已有結果、被改判到一半（草稿存在）；E 未判定也無草稿 | 讀 `progress`、完成預檢與卡片 | `complete_count`＝1（只有 A）、`judged_count`＝3（A、B、D）、`draft_count`＝2（C、D）；`point_count - complete_count`＝4，等於預檢列出問題的項數（B `photos_insufficient`、C 與 D `draft_pending`、E `result_missing`）；畫面 n/m 與「還剩 N 項」都用 `complete_count`，不會出現 5/5 卻不能完成 | R61、R98 |
| SHT-AC99 | 1440、375、360 寬與深色；長分項名稱、50 張單、20 個位置的資料 | 依[各頁版面與流程](#各頁區塊與狀態句)檢視開單、清單、單頁、我的查驗單、逐項填寫、概況；以 UDS-R42 的量測腳本跑 | 文字與控制項不相交、底部列不蓋住輸入中的欄位；小按鈕不直排且間距 ≥ 8px、10 字內按鈕不折行；日期、編號、n/m、數量加單位不斷行；同列控制項上下緣差 ≤ 1px；40rem 以下無橫捲表格；手機清單與我的查驗單第一筆起點 ≤ 400px；概況五格上二下三；清單的「派出」「刪除草稿」間距 ≥ 8px；一次多張桌機同列高度 44px；逐項頁手機拍照與相簿鈕並排全寬 | R96 |

**SHT-AC93　新外殼保留既有功能（R93）**：每列各需一個測試或一段操作證明，全部通過才算通過。

| 編號 | 功能 | 通過標準 |
|---|---|---|
| SHT-AC93.01 | 個人設定 | `/settings` 可改個人資料與通知偏好，行為與升級前相同 |
| SHT-AC93.02 | 忘記密碼 | 申請、收信、重設密碼流程可完成 |
| SHT-AC93.03 | 邀請信 | 以邀請信接受邀請、設定密碼並登入 |
| SHT-AC93.04 | 信箱驗證 | 驗證信連結可完成驗證；換信箱確認連結可用 |
| SHT-AC93.05 | 深淺色 | 切換後所有新頁面可讀、對比符合規範，偏好被記住 |
| SHT-AC93.06 | 維護橫幅 | 維護模式時各頁顯示橫幅且寫入被擋 |
| SHT-AC93.07 | 版本頁尾 | 頁尾顯示版本與部署識別 |
| SHT-AC93.08 | 支援與回報 | `/support*`（手冊、Q&A、回報入口）可開，手冊內容已改用新用詞 |
| SHT-AC93.09 | 人員與公司 | 建立、停用、改角色、公司維護可用 |
| SHT-AC93.10 | 操作紀錄 | 可查詢，新事件有白話名稱，停用事件的歷史資料仍可顯示 |
| SHT-AC93.11 | 檢查表範本庫維護 | 範本的新增、修改、匯入專案可用（範本庫不設停用狀態，依 TPL-R44），名稱為「檢查表範本」 |
| SHT-AC93.12 | 範本建議審核 | 建議、審核、入庫流程可用 |
| SHT-AC93.13 | 報告樣板 | 上傳、版本、設為專案預設樣板可用，名稱為「報告樣板」 |
| SHT-AC93.14 | 全部專案管理 | 專案總表、封存、恢復與逾期單頁可用（逾期單頁改以單計） |
| SHT-AC93.15 | 建立專案與本公司角色 | 建立專案並設定本公司在專案中的角色，`inspection_level` 依此帶入 |
| SHT-AC93.16 | 轉移專案經理 | 經理轉移與稽核紀錄可用 |
| SHT-AC93.17 | 專案封存與恢復 | 封存後唯讀、恢復後可寫；封存時報告僅可查看、下載及重新打包既有成果，報告寫入只在結案時保留（依 RPT-R25） |
| SHT-AC93.18 | 現場相簿多選 | 一次選多張並逐張上傳 |
| SHT-AC93.19 | 照片旋轉、亮度、註記 | 現場編修頁可旋轉、調亮度、開關標示與角落；長按比較原圖 |
| SHT-AC93.20 | 照片刪除、重送 | 進行中可刪除照片；上傳失敗可重送，不重複建立（冪等） |
| SHT-AC93.21 | 內業照片編修與原圖對照 | 工程師以上可編修內業版；現場版與內業版並排對照 |
| SHT-AC93.22 | 完成後換照片 | 完成後以更正原因替換現場版照片並留紀錄 |

### 位置與進貨（AC100～AC119）

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| SHT-AC100 | 新建專案；既有專案升級後 | 讀位置清單；嘗試改名、停用、刪除內建位置 | 各有恰一個 `WHOLE`「跨區／整棟」；改名、停用、刪除 409 `project_zone.protected`；既有專案已有同名位置時被改名並留紀錄；樓層可空，不從名稱推測 | R100、R101 |
| SHT-AC101 | 被 10 張單使用的位置 | 改名 | 所有單的 `zone.name` 立即是新名；已核發報告不變 | R102 |
| SHT-AC102 | 被單使用與未使用的位置 | 停用、恢復、刪除 | 停用後新開單選不到、既有單不受影響、寫 `active_changed`；恢復後可選；被使用者刪除 409 `in_use` 帶張數；未使用者可刪除 | R103 |
| SHT-AC103 | 位置貼上範例 | 預覽並帶入；含重名列 | 全有全無；貼上內重名、與既有重名、與內建重名皆標錯；一次最多 100 列 | R104 |
| SHT-AC104 | 進料單：同名同單位多張、同名不同單位、含草稿與作廢、含退貨與換貨處置、有未完成與未填數量 | 讀進貨統計 | 同名同單位加總；不同單位分列；草稿與作廢不計；`unfinished_qty`、`return_or_exchange_count`、`missing_qty_sheets` 正確；小數以 Decimal 加總無誤差；查閱人員可讀；畫面標明不是庫存 | R105、R106 |
| SHT-AC105 | 專案經理、專案查閱人員、工程師、查核人員、Admin、非成員各一 | 讀進貨統計；讀概況 | 經理、查閱人員、Admin 200；工程師與查核人員 403；非成員 404；概況的 `can_view_intake_quantities` 對經理、查閱人員與 Admin 為 true、其餘 false；工程師與查核人員的畫面沒有入口、直接輸入網址得到無權限頁 | R105 |

## 待釐清

撰寫時發現、尚未決定的事項；其餘設計點已由協調者依定案表裁量並寫入正文（非負責人裁定）。

- **報告接點**：作廢守門、移出待核發報告、清單的 `report_refs`、快照鍵與雜湊來源（含類型、系統、時機、進場日、送貨單號、介質、測試壓力、不適用種類、處置、位置改名與停用）由 `report-delivery` 實作；兩份規格的函式簽章在後端契約 PR 一併確認。
- **缺失待處理排序的效能**：資料量大時是否需冗餘計數欄，待實測。

## 變更紀錄

- 規格澄清（#1309）：依 `docs/specs/README.md` 部分凍結規則，現有資料段缺逐實體開工門檻比對，故本規格退回草稿並同步索引；R21～R26、R48、R69 的依據標示改為 KD 原文可支持的子項與其餘規格設計範圍，不改需求行為。
- 規格澄清（#1305，協調者要求，非負責人裁定）：SHT-R97 的自動帶入只補尚未選的檢查表與系統；切換類型、檢查表或單張／多張頁不撤回既有選擇，也不改回使用者已選的類型。類型不同時保留檢查表並就近提示，讓使用者確認或改選。

- 規格澄清（#1305，協調者判斷，非負責人裁定）：統計查詢新增 `view`，類型、系統、負責人的張數套用目前狀態（原本排除 `view`，選了狀態晶片後類型張數與清單對不上）；`by_view` 排除自己，組頭的完成進度不變。契約 schema、前端產生檔與假資料已同步，後端統計由 T14 實作。
- 範圍變更（負責人指示，#1172）：概況摘要 `reports` 新增 `print_ready`，新稽核事件表補 `report.print_ready_marked`；定義在 `report-delivery` RPT-R46。依據：[負責人指示記錄](https://github.com/speko-tw/inspect-flow/issues/1172#issuecomment-8086530027)。
- 規格澄清（#1302，協調者判斷，非負責人裁定）：同步完成缺項 409／格式 422、確認詞庫、停用檢查表具名 409、報告短交易例外、開單位置與專案共享鎖及 T12 保留有效重查選擇中與本規格相關的條文與驗收。

- 規格澄清（#1302）：升級保護的合法增量依 AC09／AC10，範本庫與封存驗收依 TPL-R44／RPT-R25 同步，不新增狀態或放寬寫入。

- 新增本規格，取代 `inspection-planning`（#1302）。
- 契約 PR（#1303）的澄清：`needs_after_photos` 的範圍、缺失 `follow_ups` 的排序與 `allowed_actions`、PATCH 的 `null` 語意、結案與封存時的 `allowed_actions`。
- 規格澄清（#1303）：同步 DOM-R94 的完成未收錄單數與待核發報告數契約，整理生命週期與位置權限摘要段落，並將穩定身分及停用檢查表的依據指向 TPL-R38、TPL-R43。
- 規格澄清（#1303）：批次不適用成功回應另含 `discarded_draft_count`，表示同交易清掉的未送出草稿項數，並寫入 `inspection_task.bulk_na` 稽核事件；前端確認框由 T32 顯示件數。覆寫結果的前一版包含不適用種類／原因與不符合說明。
- 規格澄清（#1307）：下一項按鈕不標示暫存動作；逐項頁就近顯示目前草稿已暫存或尚未存。

- 範圍變更（#1305）：負責人試用回饋為最後一項填完計數未更新；即時計數預覽與底列前進／完成入口為協調者判斷。輸入先暫存、明確確認才寫正式結果，不能把停筆當成確認；正式統計、報告與完成覆核不讀半填輸入。

- 範圍變更（#1305；範本挑選位置為負責人試用回饋，其餘為協調者判斷）：開單選擇框、完整選中摘要、草稿結果頁就地派出、具名批次派出、完成後下一張與日期／檢查人確認。既有 API、資料規則與兩次完成確認不變。

- 規格澄清（#1305，協調者判斷）：統計數旁補草稿與缺失範圍說明，日期空值不冒充今天，系統提示依真實預設，空白新增列與樓層／狀態用字具體化；原計數、查詢值及資料預設不變。

- 來源註記（#1305）：負責人試用回饋限貼上視窗、範本挑選位置及最後一項計數未更新；其餘本輪調整為協調者判斷。貼上視窗的產品修改仍待負責人看圖同意。

- 協調者澄清：查驗單「修改內容」使用單張頁內面板，不是獨立路由。

### 第二批顯示與操作澄清

以下為協調者依示範資料走查後提出的判斷，不改資料規則、可選範圍或已核發報告。

- 混選維持既有 `allowed_actions` 範圍：派出只處理已選草稿，報告只收錄已選可收錄的已完成單；選取列各列出實際會處理的非零張數。全為草稿時不列報告零張。清單下一步依選取與本頁可做動作說明；只有草稿的系統不顯示 0/0 完成。協調者判斷（#1305），非負責人裁定。
- 各系統表格採同一套欄寬與圓角裁切；原生選取框仍保留鍵盤、焦點與語意，深色顯示使用既有語意色。底列沿用共用底列的 sticky 行為與內距；列選取是檢視頁動作，僅補內距。協調者判斷（#1305），非負責人裁定。
- 儲存檢查表後以伺服器回應識別碼帶回清單，只在本次回清單時將該表優先呈現並定位，提供返回連結；後續回到一般排序。結果不明仍先查證，不藉此重複建立。協調者判斷（#1305），非負責人裁定。
- 檢查表列的實測編輯入口保留，次要列操作收在原生「更多操作」；名稱與欄位值不因選單收合而改寫。尚未核可的共用貼上視窗與共用元件不修改。協調者判斷（#1305），非負責人裁定。
- 一次多張在 64rem 以下使用卡片，避免窄畫面擠壓七欄。進貨數量與單位由寬畫面每列「數量」或卡片「其他設定」展開；數量或單位已有值、或有相關錯誤時都持續展開。多位置的各別數量不合併、不省略。既有貼上預覽只調欄寬，不改解析與資料格式。協調者判斷（#1305），非負責人裁定。
- 現場清單引導使用者自行選一張，不要求照第一張順序；排序不變。手機篩選預設收合，收合時列出已套用條件並可清除；清除狀態、樓層與搜尋條件時保留「我的／全部人員」範圍。進入查驗單再返回時保留展開狀態與捲動位置。照片修改入口有可見文字；完成前一覽補整張照片數，仍保留原有兩次確認。協調者判斷（#1305），非負責人裁定。
- 缺失卡的按鈕在缺失已是「已改善」時改為「再登記一次」，避免像還沒處理完；其餘狀態維持「處理缺失」。卡片版面與處理視窗的必填標記（紅色 `*` 加隱藏的「必填」文字）依既有慣例統一；不改權限與 API。協調者判斷（#1305），非負責人裁定。

規格澄清（協調者判斷，非負責人裁定，#1305）：查驗單「紀錄」依事件白名單組成中文摘要，內業與現場使用相同規則；列舉沿用既有用語，識別碼與未知代碼不顯示。未知事件只顯示「更新查驗單」，已知的名稱與原因保留使用者原文，長內容換行（SHT-R52、SHT-AC58）。
