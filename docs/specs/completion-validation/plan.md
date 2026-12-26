# 完成驗證（completion-validation）：實作計畫

**規格**：[spec.md](spec.md)

計畫記錄「為什麼這樣拆」。實作中發現更好的拆法就直接更新本檔（屬於「計畫調整」）；進度看 issue，不在這裡打勾。

規格由「撰寫規格」的 PR 合併後才算已凍結；本計畫隨同一個 PR 提交，供負責人審查拆法。task issue 在規格合併後依本表逐一開立，「Issue」欄先填 `#?`。原待裁定項目已全部裁定並寫入規格；`inspection-planning` 的規格修改（IP-R04、IP-R07、IP-R13～R15）已隨本 PR 依負責人直接指示完成；v0.8.0 起這些條文已移至 `inspection-sheet` 與 `template-system`（見文末對照）。其中點位與實測欄位保留 `id`、零項次擋下的實作放在 `field-evidence` 計畫 T5，本計畫只負責 Task 回應新增三個欄位與 `has_result` 納入結果。本規格依賴 `field-evidence` 的覆蓋計算、照片管線與 `has_result` 定義；下表的「FEV T<n>」指該計畫的任務。

目前現場結果頁位於 `/tasks/:taskId` 任務詳情，UI 路徑依規格 ADM-R50；本計畫與規格中的 `/api/v1/...` 端點不變。

## 任務

先做後端資料與契約，再做兩個畫面。畫面屬重大新畫面，依[原型關卡](../README.md#ui-prototype-gate)，T7 的原型與試用腳本經負責人親手操作核可後，T8、T9 才開工。

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T0 | 共用規格同步（只改文件）：`error.details` 目前為字串陣列（見 [field-evidence 規格澄清](../field-evidence/spec.md#變更紀錄)）；CMV T3 負責未來將完成缺項的 `details` 擴為物件、定義 `problems` 形狀並同步 FEV 等使用者。`api-conventions` 說明現行 `error.details` 契約及未來擴充責任；`authentication` 的 AUT-R08 分類說明補列 `inspection_task.correct` 為分類例外（D14）；`state-machines` 的 STM-R10、STM-AC08 與 Task 表的完成與更正說明改為引用本規格；`audit-log` 事件目錄登記兩個事件；`admin-dashboard` 計畫 T8 的依賴欄指向本計畫 T3；`inspection-planning` 的 IP-R08／IP-AC09 的 0.7.x 說明改為引用本規格，`:complete` 介面列依協調者工作單同步選填的 `proxy_entry`、`actual_inspector`（CMV-R09、R22）；該介面同步另有負責人 2026-11-29 明確同意（[指示紀錄](https://github.com/speko-tw/inspect-flow/issues/875#issuecomment-7256076611)）。本輪只同步文件，端點實作由 T3 負責。`domain-model` 的 `Result` 條目已由 `field-evidence` 規格的同步指向本規格，`inspection-planning` 的 IP-R04、IP-R07、IP-R13～R15 已隨本 PR 完成，不再列入。各檔只改自己負責的段落。 | `docs/specs/api-conventions/spec.md`、`docs/specs/api-conventions/plan.md`、`docs/specs/authentication/spec.md`、`docs/specs/state-machines/spec.md`、`docs/specs/inspection-planning/spec.md`、`docs/specs/audit-log/spec.md`、`docs/specs/admin-dashboard/plan.md` | 本規格合併；`field-evidence` 規格合併；[#538](https://github.com/speko-tw/inspect-flow/issues/538) 的規格 PR 已合併（它改過 `authentication`、`audit-log` 等同檔，後合併者先 rebase） | 無（文件一致性；不新增 AC） | #875 |
| T1 | 結果資料表與角色授權接點：`inspection_results`、`result_measurements` 與 migration（含 `outcome`／`severity` 的 `CHECK`、同任務同項次最多一筆有效結果的唯一約束）；`inspection_tasks` 新增 `proxy_entry`、`actual_inspector`；結果寫入者的身分快照欄位（格式依 #550）；依 CMV-R16／D14 接固定角色門檻與後端逐端點覆核；P3 切換前沿用既有授權、不新增舊模組權限碼或預建舊角色；責任檔案中的既有 permission_codes、default_permissions、角色 API 與初始化測試只作 P3 移除／遷移相容接點，不負責新增舊碼或舊角色；migration 不改既有 Task 與 Plan 的狀態 | `backend/alembic/versions/c876a1b2c3d4_add_inspection_results.py`、`backend/app/models/__init__.py`、`backend/app/models/inspection_planning.py`、`backend/app/models/inspection_results.py`、`backend/app/permission_codes.json`、`backend/app/services/access_summary.py`、`backend/app/services/default_permissions.py`、`backend/tests/api/test_access_summary.py`、`backend/tests/api/test_roles_api.py`、`backend/tests/cli/test_init_system.py`、`backend/tests/contract/test_permission_codes.py`、`backend/tests/db/test_inspection_results.py`、`backend/tests/db/test_inspection_task_name_migration.py`、`backend/tests/db/test_migrations.py`、`frontend/src/admin/projectHome/ProjectHomePage.test.tsx`、`frontend/src/admin/projectHome/permissions.ts`、`docs/specs/completion-validation/plan.md` | 本規格合併；身分快照格式依 [#550](https://github.com/speko-tw/inspect-flow/issues/550)（未合併時先以同欄位結構實作並對齊）；authentication 的 P3 固定角色與 AUT-R08 摘要契約；T0 同步 D14；與 `field-evidence` T1 共改 `permission_codes.json` 與 migration 鏈，`field-evidence` T1（#790，0.6.x）先做，本任務（0.7.x）的 migration 接在其後，因 0.6.x 先發布 | CMV-AC23、AC24（遷移不改既有資料）、AC05（固定角色授權） | #876 |
| T2 | 作答寫入與讀取 API：`PUT` 結果（欄位允許矩陣與空值規則、`revision` 衝突、狀態矩陣、權限、實際操作者、寫入時確認項次仍在目前快照與固定鎖序）、現場作答表、內業結果、作廢結果清單；錯誤碼與請求上限登記；現行 `error.details` 為字串陣列；欄位錯誤採 api-conventions 的頂層 `error.fields[{path, code}]`（API-R10～API-R13），依既有 `field.*` 代碼及 JSON Pointer 規則，不暴露動態鍵或輸入值；結果寫入同交易維護 `item_status` 並在項目補查完成時清除待重查旗標 | `backend/app/api/v1/inspection_results.py`（新增）、`backend/app/services/inspection_results.py`（新增）、`backend/app/api/errors.py`（只加錯誤碼）、`backend/app/api/limits.py`（只加欄位上限）、`backend/app/main.py`（只加一行路由註冊）、`backend/tests/api/test_results_write.py`（新增）、`backend/tests/api/test_results_read.py`（新增）、`backend/tests/api/test_results_query_counts.py`（新增）、`backend/tests/db/test_results_postgresql.py`（新增；讓 CI 的 PostgreSQL gate 收集 T2 HTTP 案例，CMV-AC34）、`backend/tests/api/test_request_limits.py`、`backend/tests/contract/test_error_envelope.py`、`backend/tests/contract/test_route_access.py` | T1；T0 的 `error.details` 現行契約；T3 未來擴充不構成 T2 前置依賴；[field-ui](../field-ui/plan.md) T1（Field 安全詳情與 DRAFT 隱藏契約）；`field-evidence` T5（點位與實測欄位保留 `id`，IP-R13，否則 PATCH 後結果對不上）；api-conventions T7（`error.fields` 後端共用機制） | CMV-AC01～AC07、AC23（讀回追溯）、AC24（進行中任務補結果）、AC34（寫入端） | #877 |
| T3 | 完成驗證 service 與完成端點：未來將目前字串陣列型 `error.details` 擴為物件，定義 `details.problems` 形狀，並同步 FEV 等所有使用者；欄位錯誤維持使用頂層 `error.fields[{path, code}]`。依目前快照核實判定、欄位規則與待重查，沿用 `field-evidence` 覆蓋計算核實照片（不適用豁免）；`:complete` 失敗回全部缺項、成功同交易寫入完成者與時間並重算 Plan；完成預檢端點與完成共用同一函式；Plan 與 Task 取鎖；Task 回應新增 `has_defects`、`defect_count`（IP-R15，範圍變更已隨本規格的 PR 落地）；完成端點接收並驗證 `proxy_entry`、`actual_inspector`，檢查人員取提交者的身分快照 | `backend/app/services/completion_validation.py`（新增）、`backend/app/api/v1/completion_validation.py`（新增）、`backend/app/api/errors.py`（調整 details 型別與錯誤回應）、`backend/app/services/inspection_planning.py`（只動 `complete_inspection_task`）、`backend/app/api/v1/inspection_planning.py`（完成路由與 Task 摘要新增兩個欄位）、`backend/app/main.py`（只加一行路由註冊）、`backend/tests/api/test_completion_validation.py`（新增）、`backend/tests/api/test_inspection_planning_api.py`（補完成與旗標）、`backend/tests/api/test_planning_query_counts.py`（確認查詢數不隨任務與結果數成長）、`backend/tests/contract/test_route_access.py`、`backend/tests/db/test_evidence_mutations_postgresql.py`（照片刪除並行案例同步 details.reason 契約）、`backend/tests/db/test_planning_api_postgresql.py`（Task 回應新增兩個欄位的契約預期）、`backend/tests/services/test_inspection_planning.py`（完成案例提供合規的 NA 結果前置資料） | T2；T0；FEV T3（覆蓋計算 service 函式）；#550（完成者身分快照） | CMV-AC08～AC11、AC12（無缺失）、AC25、AC32、AC36 | #878 |
| T4 | 標準變更連動：KD-55 選「要」時同一交易作廢被修改項目的有效結果（含其改善登記）、`has_result` 納入結果、待重查標記改依 `has_result`、作廢結果不計入覆蓋與 `has_defects`；已取消任務恢復時才作廢、只有照片的項目也作廢並標待重查（與 FEV T5 共用同一套作廢函式，結果部分由本任務補）；專案查核項目修改與結果寫入並行時固定鎖序（Plan、Task）並與 T2 的標準已變更檢查配合 | `backend/app/services/inspection_planning.py`（只動作廢連動、恢復與待重查標記相關函式）、`backend/app/services/inspection_results.py`（只加作廢函式）、`backend/app/api/v1/inspection_planning.py`（`has_result` 與項目影響列表）、`backend/tests/api/test_results_voiding.py`（新增）、`backend/tests/api/test_inspection_planning_api.py`（補作廢與 `has_result`） | T3（同改 `inspection_planning.py`，須在其後）；T0；FEV T5（同改作廢連動與 `has_result`，須在其後） | CMV-AC12（作廢不計）、AC21、AC22、AC34、AC35 | #885 |
| T5 | 完成後更正：`task_corrections` 與 migration、更正結果文字與實測值（`expected_revision`）、更正照片註記（`expected_caption`）、取代現場版（`expected_sha256`，沿用 FEV 上傳驗證，並呼叫 FEV 登記的已核發報告引用檢查；更正數字實測值與取代現場版必填 `reason`）、更正者身分快照與「更正者是否為原檢查人」標示、更正無變動回拒絕、更正紀錄清單、`inspection_task.corrected` 稽核事件；更正不離開完成狀態 | `backend/app/models/task_corrections.py`（新增）、`backend/app/models/__init__.py`、新增 Alembic migration、`backend/app/api/v1/result_corrections.py`（新增）、`backend/app/services/result_corrections.py`（新增）、`backend/app/services/audit.py`（登記事件）、`backend/app/api/errors.py`（登記更正錯誤碼）、`backend/app/services/evidence_labels.py`（共用目前現場版上傳時間）、`backend/app/services/evidence.py`、`backend/app/services/evidence_queries.py`、`backend/app/services/evidence_office.py`（更正換圖後的時間與拍攝旗標讀回）、`backend/app/main.py`（只加一行路由註冊）、`backend/tests/api/test_result_corrections.py`（新增）、`backend/tests/db/test_task_corrections.py`（新增；沿用 T2 的隔離 schema 入口讓 PostgreSQL gate 重跑 HTTP 案例）、`backend/tests/services/test_audit.py`（補專案稽核事件精確集合）、`backend/tests/contract/test_route_access.py`、`backend/tests/contract/test_multipart_conventions.py`（補現場版取代端點） | T3；FEV T2、T5（上傳驗證函式、照片狀態規則與已核發報告引用檢查註冊點）；T0 已登記事件 | CMV-AC13～AC16、AC26（更正事件） | #879 |
| T6 | 簡易改善追蹤：`result_follow_ups` 與 migration（並在 `evidence` 新增可空的 `result_id`、`follow_up_id`）、改善照片兩步上傳、登記複查、歷史清單、改善狀態（已改善必附照片、說明必填、只限已完成任務）與 Task 回應新增 `improved_count`（IP-R15，範圍變更已隨本規格的 PR 落地）、照片清單預設排除改善照片、`inspection_result.follow_up_registered` 稽核事件 | `backend/app/models/result_follow_ups.py`（新增）、`backend/app/models/evidence.py`（只加兩個欄位）、`backend/app/models/__init__.py`、新增 Alembic migration、`backend/app/api/errors.py`（只新增規格要求的 `inspection_result.follow_up_invalid` 與 `inspection_result.follow_up_target_invalid` 兩個錯誤碼）、`backend/app/api/v1/result_follow_ups.py`（新增）、`backend/app/services/result_follow_ups.py`（新增）、`backend/app/services/evidence.py`（只加改善照片上傳所需的目標、冪等與已完成任務檢查，沿用既有圖片儲存管線；一般照片行為不變）、`backend/app/services/evidence_queries.py`（只加預設排除改善照片的條件）、`backend/app/services/inspection_results.py`（批次載入改善歷史供內業結果回應）、`backend/app/services/audit.py`（登記事件）、`backend/app/api/v1/inspection_planning.py`（Task 摘要新增 `improved_count`）、`backend/app/main.py`（只加一行路由註冊）、`backend/tests/api/test_result_follow_ups.py`（新增）、`backend/tests/db/test_result_follow_ups.py`（新增）、`backend/tests/api/test_planning_query_counts.py`、`backend/tests/contract/test_route_access.py`、`backend/tests/contract/test_error_envelope.py`（plan 的錯誤碼註記沿用 frozen spec 契約）、`backend/tests/db/test_evidence.py`（歷史 schema 外框 migration 保留驗證）、`backend/tests/db/test_migrations.py`（歷史 schema evidence fixture）、`backend/tests/db/test_planning_api_postgresql.py`（Task 摘要契約新增欄位）、`backend/tests/services/test_audit.py`（改善事件專案稽核分類） | T4（同改 `inspection_planning.py` API 檔）、T5（migration 鏈與 `audit.py`，須在其後）；T0；FEV T2、T3、T5 | CMV-AC17～AC20、AC19、AC21（改善登記隨作廢保留）、AC26（改善事件） | #880 |
| T7 | 【人工關卡，已被取代】現場逐項作答與內業結果檢視的原型。v0.8.0 起畫面改以 `inspection-sheet` 的新介面與其示範原型為準（見該規格計畫 T31～T34），舊的兩份原型已刪除 | — | — | — | #881 |
| T8 | 現場作答 UI：結果區與進度、一次一個項次的填寫畫面、依結果出現的欄位、欄位錯誤對應與聚焦、儲存並到下一項、離開提示、完成確認與缺項提示、完成後唯讀與更正入口（與填寫分開）、舊任務的「逐項結果上線前完成」說明、「有缺失」標示；接真實 API；更正畫面依完成回應顯示原檢查人判定 | `frontend/src/field/results/`（新增）、`frontend/src/field/TaskDetail.tsx`（加入結果區）、`frontend/src/field/api.ts`、`frontend/src/ui/statusBadge.ts`（新增「有缺失」標示）、`frontend/src/ui/ConfirmBox.tsx`（只沿用，不改）、`frontend/src/styles.css`（只加本畫面樣式）、前端測試 | T7 核可；T2、T3、T5、T11（真 API）；FEV T7（`TaskDetail.tsx` 與 `styles.css` 由其先合併）；[field-ui](../field-ui/plan.md) T3、T4 | CMV-AC24（現場畫面）、AC27～AC29、AC31（現場）、AC33、AC36 | #882 |
| T9 | 內業結果頁籤：依查核項目分組的結果與改善狀態、篩選、作廢結果、更正紀錄、登記複查（含改善照片上傳，與更正分開入口）、舊任務的「逐項結果上線前完成」說明、清單與 Plan 頁的「有缺失」與改善計數；接真實 API；更正紀錄顯示依完成身分鍵保存的原檢查人判定 | `frontend/src/admin/results/`（新增）、`frontend/src/admin/planning/PlanningPage.tsx`（只加「有缺失」標示與結果頁籤入口，依 #363 的內業任務頁檔案責任安排）、`frontend/src/App.tsx`（只加一行路由）、`frontend/src/styles.css`（只加本畫面樣式）、`frontend/src/field/FieldPage.tsx`、`frontend/src/field/TaskDetail.tsx`、`frontend/src/field/api.ts`、`frontend/src/field/field-redesign.css`（只加現場清單卡與詳情頁頭的「有缺失」標示，理由是 CMV-AC33 要求跨畫面一致，沿用 T8 的共用標示）、前端測試與對應的現場測試檔（`FieldPage.test.tsx`、`TaskDetail.test.tsx`） | T7 核可；T3、T5、T6、T11（真 API）；FEV T8（內業照片頁籤）；#363（內業任務頁）；T8 先合併 `styles.css` 與 `statusBadge.ts` 後 rebase | CMV-AC24（內業畫面）、AC30、AC31（內業）、AC33、AC36 | #883 |
| T10 | 真後端走查與示範資料：SQLite 真後端、Vite、無頭瀏覽器從登入開始只靠點擊走完「現場逐項次填寫 → 缺項被擋 → 補齊完成 → 內業登記複查 → 完成後更正 → 內業改標準選『要』重查 → 補查再完成（以代登完成並由原檢查人本人更正）」，保存桌面與 360px 淺色模式截圖；為 #381 的 demo 補結果與改善示範資料；重跑 AC01～AC36 彙整證據 | 走查腳本與截圖放置位置依 #381 實際責任區（`demo/`）；後端 seed；不改產品程式碼。截圖與 `walkthrough.json`（含走查的 commit SHA 與日期）提交進 `demo/screenshots/completion/`，是 [RG-S09](../../review-guidelines.md) 的例外：依 #381 負責人方向，demo 資料夾是給負責人展示與教學的起點；已知偏差修好後重跑更新 | T1～T9 | CMV-AC01～AC36（彙整）；重點 AC27～AC36 | #884 |
| T11 | 代登實際檢查人身分鍵：完成端點驗證 ProjectMember id 或外部人員標記與姓名，完成資料保存身分鍵；更正判定從完成紀錄取原檢查人並保存 `is_original_inspector`；補齊同名外部人員、成員本人／代登者與任務重開後歷史穩定性測試；新增現場端點 `inspector-candidates`（只回同專案有效成員的鍵與姓名，供代登選人）與前端選人欄位 | `backend/app/models/inspection_planning.py`、新增 Alembic migration、`backend/app/api/v1/inspection_planning.py`、`backend/app/api/v1/completion_validation.py`、`backend/app/services/inspection_planning.py`、`backend/app/services/completion_validation.py`、`backend/app/services/result_corrections.py`、`backend/tests/api/test_completion_validation.py`、`backend/tests/api/test_result_corrections.py`、`backend/tests/db/test_migrations.py`、PostgreSQL 對應測試、`frontend/src/field/api.ts`、`frontend/src/field/results/FieldResults.tsx` 與其測試 | #878、#879（已完成的原始 T3/T5 實作）；本任務依負責人直接指示調整完成資料契約，不變更 KD-51 | CMV-AC06、AC13、AC36 | #927 |
| T12 | P3 結果與完成權限切換：將現場結果、完成及歷史資料可見性對齊查核人員以上角色；更正、改善及內業寫入依各自門檻，不將所有照片寫入降權；移除現行舊模組／旗標授權 | completion service/API 授權、結果更正與完成測試 | domain-model／authentication P3；field-evidence 既有照片交易契約 | CMV-R04、R11、R16；涵蓋工程師被指派後完成及無權寫入不留資料 | #1073 P3 |

- 每個任務一個 PR 就能完成，並能單獨驗收；T0 與 T7 沒有產品程式碼。`inspection-planning` 的範圍變更已由負責人直接指示在本規格的 PR 落地，T3、T4、T6 涉及 Task 回應新增欄位與 `has_result` 的部分不必再等裁定；點位保留 `id` 等實作在 `field-evidence` T5，T2 以它為前置。T11 是 #888 第 32 項負責人直接指示的後端補強，須先於 T8/T9 接真實 API。
- 每個任務至少對應一條 AC；每條 AC 至少被一個任務涵蓋（AC01～AC36 的覆蓋見上表，T10 為總驗收）。
- 跨規格依賴寫 issue 編號或 PR 編號；T1～T6 的後端任務完成條件含真實後端契約測試，不以前端 mock 代替（[RG-M22](../../review-guidelines.md)）。
- 全部任務合併後，把本規格改為「已完成」並更新索引，`admin-dashboard` 計畫 T8 依 [KD-66](../../intents/03-decisions-and-stack.md#kd-66) 切換完成數與完成率（最後一個任務的 PR 內一併修改；T10 沒有產品程式碼時另開收尾 task）。

## 並行分組

依「改動的檔案」分波；同一波內的任務檔案不重疊。碰到[共用檔案](../README.md#parallel)的任務已在表中注明。

- 第 1 波：T0（文件，等 `field-evidence` 與 #538 規格 PR；只動各規格文件）、T1（資料表，待 `field-evidence` T1 #790 先合併後接續 migration 與權限目錄；新增一支 migration，需點位與實測欄位穩定身分已裁定並落地）、T7（原型，人工關卡，可與後端並行）。
- 第 2 波：T2（作答 API，需 T1 與 T0 的 `error.details` 慣例）。
- 第 3 波：T3（完成驗證，需 T2、T0 與 FEV T3；會動 `inspection_planning.py`，不與 T4 同波）。
- 第 4 波：T4（標準變更連動，需 T3 與 FEV T5）、T5（完成後更正，新增一支 migration，需 T3 與 FEV T2、T5）。兩者檔案不重疊（T5 只新增檔案與各加一行路由、登記事件）。
- 第 5 波：T6（改善追蹤，新增一支 migration，需 T4 與 T5 先合併）、T11（代登實際檢查人身分鍵，依 #881 負責人指示新增 migration 與完成／更正回歸）；後端檔案各自獨占。
- 第 6 波：T8（現場 UI，需 T7 核可、T5、T11 與 FEV T7）；T8 須顯示新的完成身分契約。
- 第 7 波：T9（內業 UI，需 T6、T8、T11 與 FEV T8）。
- 第 8 波：T10（真後端走查）。

## 風險

- **與 `field-evidence` 的接點**：T3、T5、T6 依賴 FEV 的覆蓋計算、上傳驗證函式與 `Evidence` 資料表。`field-evidence` 在審查中可能調整這些細節；CMV-Q14 列出的對齊點若有變，T3、T5、T6 與 T0 同步調整。覆蓋計算只能有一份，T3 不得複製。
- **完成與作答並行**：完成驗證與結果寫入都要取 Plan 與 Task 的鎖（沿用既有鎖定做法），否則會出現「驗證通過後才被改壞」或「完成後才有結果寫入」。T2、T3 必須有並行請求測試，SQLite 與 PostgreSQL 的鎖行為都要驗證（`make check-postgres`）。
- **預檢與完成漂移**：預檢是給畫面用的唯讀提示，完成才是權威。兩者共用同一個驗證函式並有測試斷言結果一致，避免畫面說可完成、伺服器卻拒絕。
- **點位與實測欄位穩定身分**：結果以 `source_point_id`、`source_field_id` 對應，但現行專案查核項目修改會重建點位並換發識別。負責人已裁定改為 PATCH 帶 `id` 保留身分、選「不要」不得增減項次、選「要」時被刪除的點位連同結果作廢（IP-R13）；實作在 `field-evidence` T5，本計畫 T2 以它為前置，AC22、AC34 以真後端驗證。
- **結果寫入與專案查核項目修改並行**：兩者以固定鎖序（Plan、Task）序列化；結果寫入遇標準已變更回 409，修改在後則作廢該結果，AC34 以兩種先後順序、SQLite 與 PostgreSQL 驗證。
- **上線前已完成任務遇「要」的補查範圍**：沒有結果的舊任務退回進行中後，整個任務所有項次都要補齊（已裁定，不為舊任務另設標記）；T3 的完成驗證本來就要求每個項次有結果，AC35 驗證，發布說明要提醒。
- **完成後取代現場版與已核發報告**：取代現場版必須呼叫 `field-evidence` 登記的已核發報告引用檢查，該規格上線前視為未被引用；T5 的測試以替身註冊驗證（AC14）。
- **照片足夠與否的提示來源**：畫面「已有 n／需要 m」來自 `field-evidence` 的覆蓋端點，完成預檢才是權威，兩者都用同一個覆蓋函式。
- **共用契約與存取分類**：`error.details` 現行為字串陣列，由 T3 負責擴成物件、定義 `problems` 形狀並同步 FEV 等使用者；新增三個權限代碼會使存取分類測試失敗，T1 一併歸類並更新前端現場端代碼清單。
- **對目前快照重新驗證**：完成驗證讀目前快照。API 在選「不要」時不允許增減項次與實測欄位集合（IP-R13），正常操作不會讓結果與快照不合；仍保留防禦性檢查，資料不一致（例如直接改資料庫）時以 `result_invalid` 缺項呈現，測試用資料庫直接造資料（AC08），不默默放行。
- **作廢連動漏掉結果或改善登記**：KD-55 的作廢發生在 `inspection-planning` 的同一交易；T4 必須有「中途失敗全部回滾」的測試，並確認 `has_result` 含結果與照片，否則重查說明會寫錯、待重查旗標漏標。
- **共用檔案多任務輪流改**：`inspection_planning.py`（服務與 API 兩個檔案）會被 T3、T4、T6 與 FEV T5 依序修改，只在各自的函式內動；後合併者先 rebase，不手動合併衝突。
- **migration 鏈**：T1、T5、T6 各新增一支 migration；T5 與 T6 分屬不同波，後合併者把 `down_revision` 改接到最新 head，不留多個 head。T6 修改 FEV T1 建立的 `evidence`，須在 FEV T1 合併後。
- **查詢數成長**：結果聚合、`has_defects` 與改善計數會出現在清單與 Plan 詳情，容易 N+1。T2、T3、T6 以查詢數測試確認不隨結果與任務數成長。
- **舊資料**：migration 不改既有 Task 與 Plan 的狀態；已完成任務沒有逐項結果，畫面與 API 要處理「空結果的已完成任務」（AC24）。進行中的舊任務完成時會因缺結果被擋，這是預期行為，發版前需在發布說明提醒。
- **孤兒檔案**：改善照片先上傳、後掛到登記，可能留下沒掛上的照片。MVP 以唯讀檢查指令列出，不自動清除（保存期限隨專案，[KD-62](../../intents/03-decisions-and-stack.md#kd-62)）。
- **UI 複雜度**：一次一個項次的流程在手機上容易漏存、迷路。原型關卡必須走過「漏填、離開未儲存、被擋後跳回缺項、多人同時改同一項次」；T8 在 iPhone 實機驗證（沿用 [FUI-AC11](../field-ui/spec.md#驗收條件) 的區網 HTTPS 流程）。
- **P3 權限切片**：依 CMV-R04／R11／R16，現場結果與完成涵蓋查核人員以上；更正、改善與內業照片寫入維持各自門檻。更新既有角色測試，不新增舊模組或內外部旗標案例。
- **範圍蔓延**：改善追蹤只是簡易版。審查時檢查不得出現期限、逾期、通知、自動判定的欄位或畫面控制項（AC18）。
- **零項次項目**：建立任務擋下沒有項次的項目、已被使用的項目不能改成零項次（IP-R14，已裁定，實作在 `field-evidence` T5）；本規格上線前已建立、含零項次項目的任務，完成驗證視該項目無需作答（規格設計），不另做資料修補。
- **身分快照與代登依賴 #550**：結果、更正與改善登記的寫入者快照、完成者快照格式屬 [#550](https://github.com/speko-tw/inspect-flow/issues/550)；#550 未合併前先以同欄位結構實作並對齊。外部協作人員只處理指派給自己任務的範圍限制也在 #550，在它完成前，新增的寫入類代碼（`inspection_task.correct`、`inspection_result.follow_up`）不開放給外部角色。
- **存取分類例外**：`inspection_task.correct` 現場與內業角色都持有，依 AUT-R08 現行規則會被歸為內業碼，使現場角色被判為有內業入口；T1 以分類例外處理並同步前端現場端代碼清單，T0 在 `authentication` 的 AUT-R08 補一行說明，否則分類測試或入口判斷會不一致。
- **未裁定議題**：[OQ-07](../../intents/05-open-questions.md#oq-07)（報告如何呈現結果）屬 0.8.x，本計畫不實作任何報告端行為。

## UI 原型與試用腳本

兩端沿用系統既有的分層頁面導覽：任務清單→任務詳情→項次清單→
項次作答／詳情→更正或改善登記。頁首使用「‹ 返回上一層」，主內容採
單欄卡片與直排項次清單；內業用下拉篩選，不使用橫向頁籤。互動原型只在
本頁記憶體保留示範資料，不呼叫後端或照片服務。頁面沿用系統深藍頁首、
淺灰背景、白色卡片、狀態徽章、欄位錯誤與淺深色模式。

現場七項依序為風管法蘭螺栓鎖固、風管吊架間距、消防撒水頭與樑距離、
電纜線架接地、給水管試壓、配電盤標示、防火填塞。目視項目不要求虛構
數量欄；吊架標準說明只列「吊架間距 ≤ 240 cm（依施工圖）」；撒水頭
依任務核定圖說判定；線架記錄接地電阻 Ω，門檻依核定文件；給水試壓
10 kgf/cm²、持壓 30 分鐘與壓降 ≤ 0.2 kgf/cm² 僅為示範計畫值。嚴重度
由檢查者依本案要求判定，不從量測值推導通用分類。


以下 23 步供負責人試用（手機另以 375×667 淺深色檢查）：

1. 兩份原型都在 360px、1280px 與淺色、深色模式檢查主要畫面；確認沒有水平捲動、頁面錯誤、按鈕互相貼住，返回連結格式一致。
2. 現場任務清單確認兩張任務卡都有專案／查核類型、狀態徽章及「查看任務」；完成卡顯示完成時間與完成者，代登時同時列出實際檢查人。
3. 可先用「一鍵填好示範資料」跳到後段（7 項可完成、1 項不符合、1 項不適用並附原因），或從空白逐項填寫。項次清單確認照片數用「n／m 張」呈現；照片不足時明確顯示還差幾張及需求張數。
4. 開啟作答頁確認查核結果外框與卡片一致；選中結果整顆填色並有 ✓；多個實測欄位之間有清楚間距。
5. 未儲存離開時確認同一黃底警示框含 ⚠、「留在這一項」為主要按鈕、「放棄修改」為次要按鈕。
6. 觸發版本衝突，確認警示框位於項次最上方，列出對方姓名與職稱、逐欄比較試驗壓力與 30 分鐘壓降、標示差異；合理示範資料須在有嚴重度及不符合原因時顯示「不符合」。
7. 編輯自己的內容後確認衝突框即時更新；選「用我的內容儲存」但留有必填錯誤時，提示補齊欄位並捲到第一個錯誤；錯誤文字須含欄位名稱，衝突操作列仍在視窗內；改用對方內容前須就地確認，成功後在原處顯示「已改用李大華的內容」。
8. 在只有實測欄位的情境確認錯誤寫出欄名（例如「請填寫 30 分鐘壓降」）；輸入「1.」與「.5」時分別提示補小數位與前導 0；清空必填值時錯誤顯示在該欄。多個錯誤捲到 DOM 順序第一個欄位並聚焦；各主要按鈕組之間均有足夠間距。
9. 按「檢查並完成任務」但仍有未完成項次時，確認頁首顯示「還有 N 個項次未完成」，頁面標題為「完成前檢查」，缺項依項次分兩行呈現並可跳回；重新檢查 360px 版面。
10. 完成前檢查頁的代登區確認為獨立列，勾選框與文字對齊，有「勾選後選擇實際檢查的人」說明，操作按鈕另起一列；實際檢查人選單排除目前登入者。
11. 選「其他」但未填姓名時不立即顯示錯誤；按第一個「確認完成」才驗證，失敗時不開確認框，確認錯誤明確寫「請填寫外部檢查人姓名」；空白送出時姓名欄標紅並聚焦，修正後錯誤消失。綠色摘要顯示「7 項已填，其中不符合 N 項、不適用 M 項。資料齊全，按下方「確認完成」送出。」；全填完的清單綠框直接附「檢查並完成任務」。
12. 開啟確認完成框，確認原底部列按鈕隱藏；按「返回檢查」後按鈕恢復。確認框可返回或明確完成。
13. 代登完成任務後確認任務上方顯示綠色「任務已完成」，卡片列出完成時間、完成者及「代」實際檢查人；再次開啟唯讀結果。
14. 完成後與內業清單預設依項次 1～7，可切換「不符合優先」，作廢的舊不符合不參與優先排序，重新整理後記住選擇；非不符合項次不顯示嚴重度。詳情頁確認不符合與嚴重度使用與清單相同的紅色標籤；返回連結一致為「‹ 返回＋上一層名稱」。
15. 照片區確認新增照片顯示實際加入時間；註記只在有內容時出現在該張照片說明；縮圖列標示 1、2 並框選目前照片，照片可切換；只有 1 張照片時隱藏縮圖列與前後按鈕（內業兩組照片同樣適用）。
16. 先依第 15 步檢查照片，再開啟「防火填塞」更正不適用原因並儲存，確認詳情更新。開啟更正頁：無實測欄位的項目不顯示「實測值」標題；每張照片有自己的註記欄與縮圖；「換一張照片」按下後才顯示換照片原因欄。
17. 以代登完成記錄進入更正，確認原檢查人取完成紀錄中的被代登者；更正人不同時顯示「否（原檢查人：姓名）」。每個更正欄位以一行「欄位：改前 → 改後」呈現，再分行列出原因、更正者、是否為原檢查人與時間，成功後附近短暫顯示「已儲存更正」。
18. 內業專案卡標題為「示範大樓機電工程」，舊任務另標「示範情境：舊任務」。內業任務清單確認項次編號 1～7，照片數與現場版一致；「不符合與待改善」篩選才顯示「不符合 n 項，已改善 m 項」。
19. 內業嚴重度使用黃／紅色系；詳情標題與清單在「不符合」旁顯示「改善中」或「已改善 ✓」；任務卡同時顯示不符合與已改善數；清單不符合列也顯示一般黃色／嚴重紅色標籤，淺深色對比皆至少 4.5:1。
20. 檢查作廢後資料：作廢的不符合不計入不符合與已改善數；不符合為 0 時沒有紅色標籤；待補查項次以獨立計數顯示。作廢說明位於詳情頁首提示，頁首顯示目前標準 ≤ 200，舊判定、實測值與舊標準、原因及嚴重度收進「作廢的舊結果」並標「已作廢」；任務卡分行列出「原完成時間」與「重查開始」。
21. 作廢歷史列出原因、標準變更前後內容、作廢者與時間；詳情不產生重複的無判定結果卡片。
22. 改善複查歷程合併為一區、預設展開、收合不留空白，最新在上，每筆小卡分三行顯示時間與狀態、說明、登記人與照片數，再附改善照片縮圖；兩組照片前各有「現場照片」「改善照片」小標；登記頁列出上次狀態、時間及登記者；照片標題說明已改善必填至少一張，並可移除最後一張。
23. 確認「確認重查」使用共用警示框並說明影響項數及任務狀態；確認後顯示並捲入「1 個項次改為待補查，任務回到進行中」；取消與確認後檢查項次計數、待補查狀態與任務卡同步。最後以鍵盤走查主要流程並回頭檢查兩種視窗寬度與色彩模式。

更正與改善登記的未儲存／放棄確認框出現時隱藏原操作列，取消後恢復；「留在登記頁」為主要按鈕。更正照片預覽不塌陷，註記標籤不重疊；實測值分區及欄位標籤沿用作答頁層次。符合項次以「註解」顯示有內容的列，不適用顯示「不適用原因」。

兩端共用警示框、成功確認、錯誤樣式、標籤顏色、按鈕間距、照片縮圖列與返回用語。原型的刷新／關閉頁面提示使用瀏覽器原生 beforeunload；頁內離開、放棄、完成與重新查核都使用畫面內提示框及寫明動作的按鈕。

## 驗證（Proof）

所有 API、權限與端對端 AC 以真實後端驗證；mock 限單元或元件呈現測試。UI 驗收保存桌面與 360px 淺色模式截圖。

| AC | 驗證方式 |
|---|---|
| CMV-AC01 | `backend/tests/api/test_results_write.py`：只寫一個項次，其餘為空；缺少或非法 `outcome` 回 422 且資料不變 |
| CMV-AC02 | `test_results_write.py`：結果與必填欄位的組合矩陣（符合、不符合三種嚴重度、不適用）、`field.required`（空白與空字串）、`field.invalid`（不允許欄位）、`field.too_long`（超長），與頂層 `error.fields[{path, code}]` |
| CMV-AC03 | `test_results_write.py`：實測值必填、數字格式、`unknown_field`、`duplicate`、`too_long`、單位不可帶、超出與在標準範圍內都照選；`backend/tests/db/test_inspection_results.py` 確認值以字串保存 |
| CMV-AC04 | `test_results_write.py` 與 `test_results_read.py`：各 Task 狀態與封存 Plan 的狀態矩陣；被拒絕時資料不變 |
| CMV-AC05 | `test_results_write.py`、`test_results_read.py`、`test_completion_validation.py`：U1～U4、U7（未開通查核模組）與 Admin 矩陣；`test_route_access.py` 驗證存取層級宣告；`test_permission_codes.py` 驗證三個新代碼已登記；`backend/tests/api/test_access_summary.py` 的分類測試與前端 `ProjectHomePage.test.tsx` 涵蓋新代碼 |
| CMV-AC06 | `test_results_write.py`：實際操作者、版本號衝突、並行建立（SQLite 與 PostgreSQL 各跑一次，`make check-postgres`） |
| CMV-AC07 | `test_results_read.py`：作答表與內業結構、作廢清單分頁；`test_results_query_counts.py` 驗證查詢數不隨項次數成長 |
| CMV-AC08 | `backend/tests/api/test_completion_validation.py`：缺判定、只有照片沒有結果、結果對目前快照不合法、待重查，一次回全部缺項且資料不變 |
| CMV-AC09 | `test_completion_validation.py`：`min_count` 為 1 與 2、不適用豁免、總覽、已刪除、已作廢；斷言覆蓋數與 FEV 覆蓋函式一致 |
| CMV-AC10 | `test_completion_validation.py`：帶自報欄位的完成請求無效、預檢與完成缺項一致且預檢不改資料 |
| CMV-AC11 | `test_completion_validation.py` 與 `test_inspection_planning_api.py`：含三種嚴重度仍可完成、Plan 自動完成、`has_defects` 與 `defect_count` |
| CMV-AC12 | `test_completion_validation.py`：無缺失的任務；`test_results_voiding.py`：作廢結果不計入；資料表沒有 `has_defects` 儲存欄位 |
| CMV-AC13 | `backend/tests/api/test_result_corrections.py`：更正註解、原因、文字與數字實測值（所有更正均必填原因），任務維持完成，紀錄可查並含更正者身分快照、更正時間與依完成紀錄判定的原檢查人（代登者為實際檢查人）；無變動、舊版本號、不屬該結果的欄位 |
| CMV-AC14 | `test_result_corrections.py`：註記更正、取代現場版（必填原因、儲存只有兩個檔案、內業版重設、非法與雜湊不符不留檔案、`expected_sha256` 過期）、被（測試替身註冊的）已核發報告引用的照片拒絕取代 |
| CMV-AC15 | `test_result_corrections.py`：帶結果或嚴重度被拒、無結果項次、新增刪除照片被鎖、取消被拒；`test_route_access.py` 與路由清單檢查除 KD-55 觸發外沒有重開端點；`IN_PROGRESS` 使用更正端點被拒 |
| CMV-AC16 | `test_result_corrections.py`：U1～U4 與 Admin 矩陣、已取消與封存 Plan、更正紀錄讀取 |
| CMV-AC17 | `backend/tests/api/test_result_follow_ups.py`：三次登記、只增不改、最新一筆決定狀態、原結果與完成不變 |
| CMV-AC18 | `test_result_follow_ups.py`：照片與說明規則、目標不合法、回應與資料表沒有期限或通知欄位；改善照片不計入覆蓋數 |
| CMV-AC19 | `test_result_follow_ups.py` 與 `test_planning_query_counts.py`：三個計數在 Task、清單、Plan 詳情一致，全部改善後 `has_defects` 仍為真；查詢數不隨任務數成長 |
| CMV-AC20 | `test_result_follow_ups.py`：權限與狀態矩陣 |
| CMV-AC21 | `backend/tests/api/test_results_voiding.py` 與 `test_inspection_planning_api.py`：選「要」同交易作廢結果與改善登記、Y 項目不變、Task 與 Plan 退回、補查清除旗標、中途失敗回滾；確認作廢不計入缺失／改善數、零缺失不顯示紅標籤，待補查獨立計數 |
| CMV-AC22 | `test_results_voiding.py`：選「不要」結果仍對得上同一項次與實測欄位且不接受增減項次、尚無結果也無照片直接用新快照、只有照片也作廢並標待重查、已取消任務恢復的同一交易才作廢、`has_result` 含結果與有效照片、選「要」時被刪除的點位連同結果作廢 |
| CMV-AC23 | `backend/tests/db/test_inspection_results.py`：追溯查詢、唯一約束；`test_completion_validation.py` 修改範本與專案副本後驗證結果不變 |
| CMV-AC24 | `backend/tests/db/test_migrations.py`：升級前已完成與進行中的 Task 狀態不變；`test_results_read.py` 空結構；`test_completion_validation.py` 進行中舊任務須補齊；前端測試斷言現場與內業畫面對無逐項結果的已完成任務顯示說明 |
| CMV-AC25 | `test_completion_validation.py` 與 `backend/tests/contract/test_route_access.py`：只有 `:complete` 能令 Task 成為已完成；通用更新端點拒絕寫狀態；儀表板切換由 `admin-dashboard` T8 驗收 |
| CMV-AC26 | `test_result_corrections.py`、`test_result_follow_ups.py`：兩個事件的內容與交易回滾；事件目錄測試確認已登記 |
| CMV-AC27 | 前端元件與瀏覽器驗證 360/390/768/1280px：直排清單、作答順序、條件欄位、即時錯誤、離開提示、衝突比較、代登、缺項彙總、完成狀態與手機按鈕並排；保存指定畫面淺深色截圖 |
| CMV-AC28 | 瀏覽器驗證缺項依項次去重、每項一行合併、缺項計數、全部完成成功提示與完成缺失數；真後端完成缺項 409 problems 契約沿用 API 驗證（協調者判斷，非負責人裁定；格式錯誤仍 422） |
| CMV-AC29 | 瀏覽器驗證完成後唯讀清單、缺失排序、項次詳情、更正頁、只記錄變更欄位、照片與原檢查人情境 |
| CMV-AC30 | 瀏覽器驗證內業下拉篩選、項次詳情、改善登記頁、即時欄位錯誤、複查歷程與照片對照、作廢結果待補查留在同一項次；保存桌面與手機淺深色截圖 |
| CMV-AC31 | 以真實後端的前端契約測試：填寫、讀回、預檢、完成、更正、登記複查被後端接受並能讀回，缺項與欄位錯誤正確對應；不使用 mock 回應 |
| CMV-AC32 | `test_completion_validation.py`：完成與作答並行請求序列化，SQLite 與 PostgreSQL 各跑一次 |
| CMV-AC33 | 前端測試斷言任務清單、現場詳情、內業結果頁與 Plan 頁都走 `statusBadge` 的「有缺失」標示；真後端走查截圖 |
| CMV-AC34 | `test_results_write.py` 與 `test_results_voiding.py`：KD-55 修改與結果寫入並行，兩種先後順序；SQLite 與 PostgreSQL 各跑一次（`make check-postgres`） |
| CMV-AC35 | `test_results_voiding.py` 與 `test_completion_validation.py`：升級前已完成、沒有結果的 Task 遇「要」後整個任務所有項次都須補齊；儀表板完成數照舊計入（切換由 `admin-dashboard` T8 驗收） |
| CMV-AC36 | `test_completion_validation.py` 與 `test_result_corrections.py`：代登欄位的驗證與保存、完成者身分快照、結果與更正與改善登記的寫入者快照在人員資料變更後不變 |

## 考慮過但沒採用的做法

- **完成時由前端送「結果快照」或「已齊全」給後端**：不採用，違反 [PR-01](../../intents/02-principles.md#pr-01)；前端只做提示，完成端點不讀任何自報內容。
- **把半成品直接存成結果**：不採用。每次儲存即驗證讓資料庫的結果永遠合法；v0.8.0 起未判定的輸入改存伺服器暫存草稿（SHT-R60），草稿不算結果，與結果分開。
- **把結果存成 Task 上的一個 JSON**：不採用，結果需要作廢、聚合（有缺失、改善計數）、追溯與唯一約束，用資料表才能查詢與驗證。
- **改善追蹤做成流程（指派、期限、逾期、通知、自動判定）**：不採用，[KD-65](../../intents/03-decisions-and-stack.md#kd-65) 明定只做簡易登記。
- **完成後允許更正結果與嚴重度、或重開任務**：不採用，更正結果等於推翻查核，重查一律走 KD-55；見 CMV-Q1
- **把「有缺失」存成 Task 狀態或欄位**：不採用，[STM-R10](../state-machines/spec.md#需求) 定為旗標，由有效結果即時推導才不會不同步。
- **改善照片另建獨立資料表、只存一版**：不採用，重用 `Evidence` 的兩版模型與上傳管線才符合 [PR-05](../../intents/02-principles.md#pr-05)，也少維護一套驗證。
- **不適用項次也要求照片覆蓋**：不採用，[KD-54](../../intents/03-decisions-and-stack.md#kd-54) 明定不適用時照片選填。
- **依標準值自動判定符合與否**：不採用，[KD-37](../../intents/03-decisions-and-stack.md#kd-37)、[KD-65](../../intents/03-decisions-and-stack.md#kd-65)。

## 變更紀錄

- 規格澄清（#791）：T0 明列 `error.details` 目前沿用字串陣列；CMV 日後擴成物件時須同步 API 慣例、共用錯誤封裝與相關規格／測試，不將計畫中的物件形式誤認為目前契約。

### T3 實作補充（#878）

- 完成與預檢共用 `check_completion`，沿 FEV 計算照片再套 NA 豁免。固定 Plan→Task 鎖序；SQLite 先 no-op UPDATE 取得寫鎖。
- `details` 以物件承接 `problems`（完成）與 `reason`（FEV），其他端點原字串陣列維持相容；前端解讀點同步支援兩種形狀。
- 工作單明示 #550 未定時沿用 T2 四欄快照；Task 增加 nullable `completed_by_snapshot` 與單一 migration，舊任務不回填。此為暫行實作設計，不裁定 #550；外部寫入仍關閉。
- 額外檔案：Task model／migration、limits 上限、FEV 服務與驗收、前端 details 解讀點與測試、API／FEV／TPL 共用規格、PostgreSQL DB gate 入口及既有成功案例前置資料。原因與完整清單另見工作單回報。


### T4 實作補充（#885）

- `void_item_results` 在呼叫端持有 Plan→Task 鎖的同一交易批次作廢有效結果，以 UPDATE RETURNING 回傳受影響項目，與 FEV T5 的照片／快照更新一併提交或回滾。取消任務直到恢復才呼叫；作廢結果與實測列不刪除。
- 待重查依有效結果或有效照片；CMV-AC35 舊完成任務退回時，即使無逐項結果與照片，被修改項目也標待重查。項目完成狀態重設待辦；已完成任務退回進行中時清除 `completed_by`、`completed_at`、`completed_by_snapshot`，將 `proxy_entry=false`、`actual_inspector=null`，重新完成時重寫；欄位範圍已同步 CMV-R15 的規格澄清。
- `has_result` 在項目影響列表批次納入有效結果，排除其他項目及作廢資料；與 `has_defects`、照片覆蓋、完成預檢共用既有有效資料過濾。
- 額外檔案 `backend/tests/db/test_results_postgresql.py`：沿用 T2 入口收集 T4 HTTP 案例與兩種並行鎖交錯，讓 PostgreSQL CI 實跑；本計畫補記實作與驗收邊界。
- 改善登記與改善照片欄位由後續 T6 建立（T6 依賴本任務），本任務不新增 schema。T6 必須沿保留的 `result_id` 歷史追溯作廢原因，並完成 CMV-AC21 的改善歷史整合驗收；此處不以尚無資料表的案例宣稱改善流程已驗收。
- 內業作廢歷史與 `void_reason` 沿用 T2 的 `/voided-results` 分頁 API；被刪除點位仍可從作廢結果與作答快照追溯，內業呈現由 T9 負責。

- 額外 `backend/tests/services/test_inspection_planning.py`：既有兩個 KD-55 案例改為用正式結果寫入服務備齊資料及維護旗標；已有有效結果須待重查，重新作答後清除，不再以手動 `item_status` 冒充結果。

- CMV-R22 追溯補強：結果作廢只改 void 欄位，保留最後實際填寫者、身分快照及填寫時間，避免 `recorded_by.is_me` 把作廢者冒充為填寫者；作廢操作人仍由來源修改／恢復稽核追溯。以另一位現場人員修改結果後、管理者作廢的真 API 案例驗證。

- 審查補強（#885）：HTTP 回歸涵蓋舊完成任務待重查詳情清單、未完成無資料不標記、完成任務故障回滾（含 Plan 狀態與全部完成／代登欄位）、取消後只有照片的恢復，以及鎖後狀態的回應動作（含取鎖前已刪除草稿不再列入影響清單）。恢復時結果作廢收斂為一次批次 UPDATE；來源／快照與照片仍由既有逐項刷新處理，查詢數測試明列此範圍，不宣稱整條恢復路徑為常數查詢。

### T5 實作補充（#879）

- 同步 #892、#893、#896 後，更正 migration 接 main 的 `e778a1b2c3d4`，往返測試退回同一前版。公司 migration 往返前須關閉建立者 fixture 的讀取交易，避免 PostgreSQL 移除更正表外鍵時等待仍被持有的 `users` 讀鎖；SQLite 與 PostgreSQL 均保留完整升降版驗收。

- 結果更正會覆寫結果的 `recorded_by_snapshot` 與 `updated_by`，與 T2 修改語意一致；原檢查人身分保留在任務 `completed_by_snapshot` 與更正紀錄，未變動的實測欄位保留原寫入者。
- 規格澄清（協調者判斷，非負責人裁定）：更正時保存 `is_original_inspector`，避免任務重開再完成後改寫歷史判定；FEV-AC15 的非完成狀態照片更正錯誤碼統一引用 `inspection_result.task_locked`。
- 冪等重放在權限覆核與 Plan→Task 鎖定後、可變狀態與照片現值檢查前回原結果；缺失舊現場版／內業版檔案時仍重產兩版。PostgreSQL gate 重跑照片並行更正、同鍵並行與 migration 來回測試。

- 更正錯誤碼在共用 `ErrorCode` 登記，維持單一錯誤封裝；產品範圍不變。
- FEV 的 `label_source.uploaded_at` 已保存本次照片來源時間，更正取代後的回應及非即時拍攝旗標沿用該時間；舊資料缺少合法時間時退回 `created_at`。保留原照片的 ID、建立者與排序，不增加圖片版本。
- 更正紀錄的 `before`／`after` 只保存實際差異，實測值以 `measurement:<field_id>` 對應，照片取代只記雜湊與有變動的大小。這是執行者依 CMV-R11、ALG-R09 所作的輸出形狀選擇，不是另一次負責人裁定。
- `tests/db/test_task_corrections.py` 重用 HTTP 案例與現有 PostgreSQL 隔離 schema fixture；不以 SQLite 成功代表 PostgreSQL 已驗收。

- 完整 gate 的 ALG-R24 精確事件集合需納入 T5 新增的 `inspection_task.corrected`；只補列已登記事件，保留精確相等斷言。

### #1000 試用修正驗證

T8／T10 補上兩主題選中狀態、同行必填標記、合法值即時清除錯誤及摘要、
無變動更正與完成後框移除的元件測試。更正測量欄位錯誤綁定欄位識別，
避免 PATCH 子集合索引在輸入過程變動時跳到另一欄。375px／1280px、
淺深色以隔離 demo 截圖驗證，不重排現場版面。Safari 本機登入改用
`--https-local` 的既有 HTTPS proxy，AUT-AC05 cookie 屬性測試與 WebKit
登入、重整、登出共同驗證；不更動後端 cookie 配置。

## #1004～#1006 後續驗收

既有現場任務詳情補讀完成者、實際檢查人及代登標記，沿用完成快照；
後端與前端以自己完成、代登成員、代登外部人員三情境驗證 CMV-AC37。
預檢實測錯誤依 `measurement_field_id` 定位到具體輸入框；缺少或無法對應 id 時才退回群組，不以不同來源的陣列排序推測欄名。
同文錯誤重複揭露、照片失敗列定位與逆序上傳歸屬由 vitest 回歸。

`demo/scripts/run-photo-corrections-e2e.sh` 重建隔離 demo，再執行
`demo/e2e/photo-corrections-acceptance.mjs`；CI 的獨立
`photo-corrections` job 呼叫同一腳本，覆蓋 CMV-R11、FEV-AC34：
真後端完成任務、註記更正與重新整理、兩份畫面基線衝突（409）、
相簿替換 FIELD 與縮圖像素／持久化、沒有 crypto.subtle 的雜湊退路。
loopback HTTP 以移除 subtle 重現 API 缺失，不宣稱已做真實區網 HTTP。
375px 重送按鈕與固定列的實際幾何、同文錯誤焦點由同腳本驗證。
照片編修另保存 768px 截圖與幾何；瀏海機型橫向安全區、768px 目視
仍由負責人實測，不以 jsdom 或 CI 截圖替代。


## v0.8.0 對照（#1302）

T0～T11 為已完成的歷史拆分，不改寫。v0.8.0 新增與改寫的結果驗證、暫存、不適用兩種、實際檢查日、缺失模型與舊結果規則，統一由 [`inspection-sheet` 計畫](../inspection-sheet/plan.md)的 T10（暫存與填寫）、T11（缺失與改善）、T12（檢查表套用）、T32、T33、T34 實作；對應規則為 CMV-R01～R05、R07、R09、R11～R16，驗收為 CMV-AC02、AC04、AC05、AC11、AC13、AC12、AC15～AC17、AC19～AC22、AC34。CMV-R21、CMV-AC24、AC35 隨升級重置撤回。

- 範圍變更（#1302，v0.8.0）：T7 原型關卡改由 SHT 新介面承接，刪除兩份舊原型 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)
- 規格澄清（#1302）：v0.8.0 對照補列不適用、角色與更正原因驗收；結果更正後端由 SHT T10 承接，畫面由 T33 承接。
