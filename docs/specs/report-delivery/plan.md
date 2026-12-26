# 正式報告交付：實作計畫

**規格**：[spec.md](spec.md)

本計畫將資料模型、產製串接、轉換環境、表單與檔案 UI、公司角色映射、照片引用守門及整合驗收拆成可排程任務。T7-0 已依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)定稿，待本 PR 人工審查合併；T7-A 依本 PR 的 domain-model 新需求 DOM-R84，待 #922 資料模型／migration／GET/PUT 與 #923 專案設定頁實際落地。每個任務只對應本規格；跨規格接點以既有契約與依賴描述，不同時修改另一份規格。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T1 | Report 資料模型與 migration：列出 ReportSequence、ReportSeries、Report、ReportGenerationAttempt、ReportSnapshot、ReportTemplate、ReportTemplateVersion、ReportSelection、ReportCompanyRoleMapping、ReportPhotoReference 全部十張新表；實作狀態 service，僅用替身驗證狀態轉移 | Report model/state service、單一 Alembic migration、model/state tests | 本規格 RPT-R20 欄位與關聯定義凍結 | RPT-AC09、AC19、AC24 | #898 |
| T2 | 產製流程串接與 API：快照→View Model→DOCX→PDF→Storage→狀態；建立產製、重試、核發、作廢、下載、取代舊版端點並按 RPT-R24 實作四角色及系統管理員授權檢查；P3 切換前沿用既有報告授權、不新增舊模組權限碼；實作來源 revision/hash compare-and-swap。R2 擴充 `ReportPhotoBlob` schema；內部照片資產服務依 project+SHA 共用原始 UUID blob，並以外層 commit／rollback 管理新檔與舊檔清理。SQLite acquire 要在外層交易中呼叫，拒絕外部 nested caller；不新增公開核發／刪版端點，R4 caller 待後續接線 | Report model／additive migration、pipeline/photo asset service、Report API/router、API 與整合 tests | T1；DOCX renderer 與 PDF converter 契約完成 | RPT-AC10～AC13、AC17～AC18、AC22～AC25 | #899 |

依 #1089 的上版切片，#899 目前只交付 R2（v0.7.4）：每次請求建立新 Report 草稿與 attempt、產生固定 snapshot，以同份輸入產生 DOCX／PDF 預覽及下載；缺／壞照片失敗並列出 photo ID。本 PR 同步落實 RPT-R16：加入內部 photo asset acquire/release 契約，依專案與原始 SHA 共用平面 UUID blob，DOCX 嵌圖長邊最多 1600px 且不放大，legacy 未知檔案大小維持 NULL。這些內部契約與測試不表示公開 R2 產製端點已串接核發照片生命週期；R4 必須接入核發、刪版與正式預覽清理 caller。R2 不實作同草稿重新產製、過期提示、核發、出新版、作廢或有效版本切換；分別留待 R3／R4 切片。內建樣板首次保存若在有效 template version 建立前失敗，回安全 503，且不建立 Report、attempt 或稽核事件。API、失敗稽核及驗收依 RPT-R23、RPT-AC26；權限暫用既有 `project_inspection_item.edit`，P3 依 B4 切換，不新增舊模組權限碼。此切片來源為 #899（協調者判斷，非負責人裁定）；B1 同快照與 B2 缺／壞照片分別引用 spec 所列負責人留言。

#1119 為 R2 產製管線的規格澄清（協調者判斷）：交易切成短交易、非預期例外一律落成失敗紀錄、並行與請求大小上限、內嵌圖編碼；細節與驗收見 RPT-R23、RPT-AC26。

R3 後端 API（#907）依 RPT-R01／R02／R10～R12 提供專案報告清單與單筆表單／預覽狀態、建立草稿、更新本份表單文字與初版文件編號，以及同一 Report 的預覽重產。清單分頁上限為 200；讀寫及預覽下載須同時符合專案成員與暫用 `project_inspection_item.edit`／`inspection.use` 權限。產製重用 T2 的短交易、attempt lease、來源修訂檢查與失敗復原；清單必須批次檢查本頁報告的來源 stale 狀態，查詢數不得隨報告筆數增加。無 snapshot 的新草稿依 spec 的協調者澄清維持 DRAFT，首次產製建立來源 revision/hash 基準後才判定來源或照片異動 stale。此 API 不包含前端畫面，R3 驗收依 RPT-AC01～AC05、AC12、AC22～AC23、AC28。
| T3 | Report View Model、唯一輸入、查核來源查詢、三層勾選保存及過期偵測 | View Model builder、選取/query service 與子 API、對應 tests | T1；`completion-validation`／`inspection-planning` 查詢契約 | RPT-AC01～AC05、AC12 | #900 |
| T4 | Report Template 匯入、驗證、版本保存、欄位目錄與啟用；匯入語法依 #77 負責人裁定的 RPT-R06 | `backend/app/report_template_syntax.py`、`backend/app/services/report_templates.py`、獨立 API adapter `backend/app/api/v1/report_templates.py`、`backend/pyproject.toml`／`backend/uv.lock`、合成 DOCX fixture 與 tests | T1；欄位目錄 RPT-R08；依 #77 裁定 | RPT-AC06、AC15（映射與版本資料契約；渲染由 T6 驗收） | #901 |
| T5 | Docker 內 LibreOffice Headless、中文字型與 PDF converter；用合成 DOCX 驗證轉檔，不處理 Report migration | Docker image/entrypoint/requirements 專屬檔、converter service/tests、合成 DOCX fixture、獨立 `.github/workflows/report-pdf.yml` 與 fixture 說明（含字型授權） | 規格凍結；無 T1～T4 依賴 | RPT-AC16 | #902 |
| T6 | DOCX 樣板渲染、欄位映射、頁碼／照片頁／選配頁、預覽標記與浮水印；內建自主檢查表按查核項目×任務展開，照片按項目分組且每頁最多三張，影像標示優先取拍攝時間；嵌圖驗證原始 bytes/hash 後縮至長邊最多 1600px、維持比例且不放大小圖 | `backend/app/services/report_docx.py`、`report_docx_values.py`、`report_docx_template.py`、`report_view_model.py`、相關照片標示 helper、`backend/tests/services/test_report_docx.py` 與 fixtures | T3；RPT-R08 欄位目錄；依 #903 B7 僅放行純渲染；#1151 對內建樣板版面及照片時間的澄清不改 API／model | RPT-AC03、AC07、AC15、AC30 | #903、#1151 |
| T7-0 | 依 #917 採 C 裁定定稿 ProjectCompany 與報告帶入規則；角色鍵、候選、授權與稽核為規格設計，實作分由 #922／#923 承接 | `domain-model`、`admin-dashboard`、`report-delivery` spec／plan | 依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)；本 PR 人工審查合併 | DOM-AC83、ADM-AC60、RPT-AC20 | #917 |
| T7-A | 公司角色映射、預設候選順位、報告覆寫與快照保存 | Company role mapping service/API 子模組及 `test_report_company_roles.py` | 依本 PR 的 domain-model 新需求 DOM-R84；#922 model／migration／GET/PUT 與 #923 專案設定頁完成；T1；#873 Company 欄位；RPT-R09 | RPT-AC08、AC20 | #904 |
| T7-B | 報告端照片引用註冊與守門：呼叫既有 `register_report_reference_checker`，只在已核發引用時鎖照片；核發與來源更新若共用鎖或 CAS，驗收兩端協作 | `backend/app/services/evidence_office.py` 報告引用接點、Report 引用 service 及 `test_report_evidence_references.py` | T2；`field-evidence` 既有 checker 契約；#842 現行 409 行為已釐清 | RPT-AC14、AC17、AC21 | #905 |
| T8 | 端到端快照重現、並行與失敗注入、版面與 fixture 安全檢查；驗收證據落地時只更新本計畫 Proof | 整合 tests、生成式合成 fixture、`plan.md` Proof 區 | T1～T7-B、T9-A、T9-B、T10 | RPT-AC01～AC24 | #906 |
| T9-A | 報告列表、表單與三層勾選 UI、取消草稿；先依 T1/T3 凍結的 API 契約與替身完成 UI 驗證，不等待 T2/PDF；T2 完成後的實際 API 串接由 T8 驗收 | 列表：`frontend/src/admin/reports/ReportList*`、列表路由及列表 tests；表單：`ReportForm*`、表單路由及表單 tests；兩組子檔責任互斥，均不碰 `ReportTemplate*`、`ReportVersion*`、`ReportPreview*` 或核發路由/tests | T1、T3；凍結 API 契約，先用替身驗證；重大畫面原型先依 README 核可 | RPT-AC01～AC05、AC08、AC22、AC24 | #907 |
| T9-B | 樣板匯入／啟用 UI | `frontend/src/admin/reports/ReportTemplate*`、樣板路由與 tests | T4；重大畫面原型先依 README 核可；API 契約完成 | RPT-AC06～AC07、AC22 | #908 |
| T10 | 預覽下載／列印、已核發與被取代版本下載、核發及狀態 UI | `frontend/src/admin/reports/ReportVersion*`、`ReportPreview*`、核發路由與 tests | T2、T5、T6；API 契約完成 | RPT-AC11～AC13、AC17、AC22 | #909 |
| T11 | R1 專案報告頁籤、空報告 landing、篩選、查核項目暫存選取與摘要預覽；新增 project-scoped 唯讀來源 adapter，沿用 #900 查詢及查核結果授權，不建立 Report 草稿、不持久化 ReportSelection、不產檔 | API：`backend/app/api/v1/report_preview.py`、`backend/app/main.py`、`backend/tests/api/test_report_preview.py`；UI：`frontend/src/admin/reports/ReportPreviewPage.tsx`、`ReportPreviewPage.css`、`api.ts`、`ReportPreviewPage.test.tsx`、`api.test.ts`；導覽／直接路由守門：`frontend/src/routes.ts`、`frontend/src/admin/AdminPage.tsx`、`frontend/src/terms.ts`、`frontend/src/admin/projectHome/ProjectSectionShell.tsx`、`ProjectSectionPage.tsx`、`ProjectSectionShell.test.tsx`、`ProjectHomePage.test.tsx`；UDS-R31 判定與嚴重度對照：`frontend/src/ui/statusBadge.ts`、`Badge.test.tsx` | #913（#900 selection query）；本 PR RPT-R22；R1 授權沿用現行 `inspection_result.read` 讀取守門；照片影像仍遵守 `evidence.read`；日期篩選以 Asia/Taipei 日曆日含起訖日；aware timestamp 維持 instant 相容 | RPT-AC25 | #1090 |
| T13 | R3/R4 權限、快照與封存：按 RPT-R24～R27 實作 attempt 不可變快照、雙格式同源、角色矩陣、結案允許報告操作、封存凍結報告寫入並保留讀取下載（RPT-R25）；移出系統（申請後 30 天冷靜期）與正式銷毀分開，已核發報告不連帶銷毀（RPT-R15、R25；以 KD-88／KD-89 為準，見 DOM-R94）；測試專案僅在確認從未核發報告時可直接刪除；不同切片可獨立交付 | Report pipeline/API 授權、revision 與 archive 整合測試 | R1/R2 既有報告基礎；P3 角色契約；不等待全部 P4 專案管理台 | RPT-AC27～AC29；另驗證缺損照片失敗無占位、結案後查核資料唯讀、封存後查核與報告寫入全部拒絕 | #1073 R3/R4 |
| T14 | R2 前端切片（v0.7.4）：啟用「產生報告」（只對持有 `project_inspection_item.edit` 者，Admin 同）；依唯讀來源逐層勾選（項目、全部項次、判定結果、量測、會放進報告的照片）送出產製；顯示產生中、失敗原因（429 附等待秒數、409、422 逐張列出問題照片、503 依分類）與預覽 DOCX／PDF 下載連結（補部署前綴）；來源 adapter 補 `result_id`、`measurement_ids`；摘要照片數只計會放進報告的照片；`HttpError` 帶 `Retry-After`。只呈現本次操作狀態，不做持久清單、過期標示、同報告重新產生與核發（需 R3 讀取 API，屬 T10、T13） | 前端：`frontend/src/admin/reports/generation.ts`、`generation.test.ts`、`useReportGeneration.ts`、`ReportGenerationStatus.tsx`、`api.ts`、`api.test.ts`，以及接手 T11 建立的 `ReportPreviewPage.tsx`、`ReportPreviewPage.css`、`ReportPreviewPage.test.tsx`；`frontend/src/admin/projectHome/ProjectSectionPage.tsx`（傳入 `canGenerate`）；共用 `frontend/src/http.ts`、`http.test.ts`（`Retry-After`）；後端：`backend/app/api/v1/report_preview.py`、`backend/tests/api/test_report_preview.py`（新增 id 欄位）；使用說明：`frontend/src/support/content/manual/c-pages/02-report-selection.md`、`03-report-download.md`、`faq/07-report-tab.md`、`frontend/src/support/manual/ManualPages.test.tsx`、`content.test.ts`；`demo/README.md` 報告走查段 | #1103（R2 產製 API）、#1120（429／409／nosniff 加固）、T11（R1 頁面與來源 adapter） | RPT-AC25（來源欄位與摘要）、RPT-AC26（前端：產製、下載、錯誤對應） | #1121 |
| T15 | v0.7.4 發版前審查修正（issue #1144 及追加留言）：Nginx 報告產製路徑讀取逾時至少 180 秒並同步 pilot 文件；依 RPT-R03／KD-50、KD-72 分開選取照片與註記，合格照片註記預設收錄且可獨立排除，未選或空註記不輸出；N1 嚴重度輸出中文、N2 照片時間以 Asia/Taipei `YYYY-MM-DD HH:mm` 顯示且沿用原時間來源、N3 照片與說明列不可拆頁、N4 DOCX 轉 PDF 後每頁浮水印文字可讀、C1：成員導覽暫依 GET /projects/{id}/members 既有 `project_member.manage` gate 顯示，避免無權者進入後收到 403；普通成員讀取姓名／公司／角色名冊由 [#1081](https://github.com/speko-tw/inspect-flow/issues/1081)（P3／v0.7.6）承接，完成後改為所有專案成員可見；同步 IP-R19／AC19、release migration 說明、ADM-R41、pilot-deployment 索引、主管任務文件與截圖；核對 inspection planning 單元素迴圈是否需簡化 | Nginx：`deploy/nginx/inspectflow-root.conf.example`、`inspectflow-subpath.conf.example`、`docs/deployment/pilot-install.md`；caption：`backend/app/api/v1/report_preview.py`、`backend/app/services/report_docx_values.py`、`backend/tests/api/test_report_preview.py`、`backend/tests/services/test_report_docx_values.py`、`backend/tests/services/test_report_selection.py`、`backend/tests/services/test_report_docx.py`；N3：`backend/app/services/report_docx_template.py`、`backend/tests/services/test_report_docx.py`；N4：`backend/app/services/report_docx.py`、`backend/app/services/report_pdf.py`、`backend/app/services/report_generation.py`、`backend/tests/services/test_report_pdf.py`、`backend/tests/api/test_report_generation.py`、`backend/tests/db/test_reports.py`、`backend/tests/fixtures/report_pdf/verify.py`、`backend/tests/fixtures/report_pdf/rendered.py`；C1：`frontend/src/admin/projectHome/ProjectSectionShell.tsx`、`ProjectSectionShell.test.tsx`、`ProjectHomePage.test.tsx`、`ProjectShellNavigation.test.tsx`；前端 caption：`frontend/src/admin/reports/{api.ts,generation.ts,useReportGeneration.ts,ReportPreviewPage.tsx}` 與對應 tests；另含 issue 指定文件／截圖及 `backend/app/services/inspection_planning.py` | [#1144](https://github.com/speko-tw/inspect-flow/issues/1144) 與[追加留言](https://github.com/speko-tw/inspect-flow/issues/1144#issuecomment-7771894268)；RPT-R03／KD-50／KD-72 管理 caption selection；RPT-R13 管理 PDF 每頁浮水印；ADM-R17；#1081 承接普通成員唯讀名冊。維持既有來源時間欄、權限 API gate 與報告授權 | RG-M02：逐項對照 Nginx/pilot ≥180 秒及前端 fetch timeout、caption API／selection／UI／DOCX含不含空註記、N1中文嚴重度、N2 UTC跨日台灣時間與空值、N3真 DOCX 照片列不可拆、N4 PDF文字層及實際轉圖浮水印、C1桌面／手機成員頁籤權限、其餘文件與截圖；執行對應 backend/frontend 定向測試、DEMO 輸出檢視及 `make check` | #1144 |

T1 補列 RPT-R02／RPT-R08 已定義的本報告名稱與表頭／說明文字覆寫欄位，以落實 RPT-AC05；查核結果、實測值與照片仍唯讀。此為既有行為的資料欄位澄清，由 T1 的 #898 PR 同步更新 RPT-R20，不新增需求或改變任務歸屬。

T3 透過 `report.name` 與 `report.text_fields` 將本報告文字提供給 Report View Model；覆寫鍵限定於區段前綴（表頭、表單、封面、申請單）加樣板欄位目錄的文字路徑（與 DOCX 取值共用 `TEXT_PATHS`），僅收字串，最多 100 個鍵、每值 2000 字，超過回 422；內容未變時回目前版次、不寫操作紀錄。樣板欄位映射 schema 仍待 OQ-07 團隊確認，本任務不裁定該 schema。


## v0.8.0 報告線（#1302）

依 RPT-R01、R03～R04、R07～R08、R10、R22、R24 的改寫與 RPT-R31～R45 拆分。報告線（丁線）獨占 `report_*` 檔案與快照格式；格式版本只升一次，整版由報告線統一負責，其他線的 PR 不得改快照鍵、雜湊來源或版號。

### 前置與波次

- **波 0（本 PR）**：報告規格；須在意圖 PR（KD-82～KD-87）合併後、v0.7.7 發布後才可合併；查驗單總規格（`docs/specs/inspection-sheet/spec.md`）合併前，本規格只引用該路徑。
- **波 1（可與第 2 批同時進行）**：不依賴開單畫面與查驗單新資料，只依賴報告自己的表：B2、B5、F1、F3、F4 可先用契約範例檔與測試資料庫開工；B1（M3）須排在資料線 M2 之後合併，其餘後端 PR 隨 B1 合併。
- **波 2（等甲線的查驗單結構 PR 合併後）**：需要查驗單新欄位（類型、系統、時機、實際檢查日、位置樓層、進料與測試欄、缺失一處一筆）：B3、B4a～B4c、F2；B7 最後。
- **波 3（整合）**：把報告章節接上一條故事 e2e、五種身分直接打 API、手機尺寸；人工試用。

### PR 切分

| PR | 內容 | 大小 | 相依 | 對應 AC |
|---|---|---|---|---|
| B1 | 報告線 M3：`reports` 六欄、`report_events`（`kind`、`audience`、`slot` 的 CHECK 含 `PRINT_READY`、`PRINT`，RPT-R46）、`projects` 兩欄，只加欄與新表，不 drop 報告表；報告域八張表的資料列由資料線 T6（M2）先刪除，M2 並先把所有系列編號併入 `report_sequences`（RPT-R43）；保護閘門與「有資料的 v0.7.7 資料庫」升級測試由資料線 T0／T5／T6 提供，B1 補報告面的逐表核對 | M | 資料線 T6（M2，先合併）；同一升級窗口 | AC52、AC72 |
| B2 | 版次與送出：先加快照鍵 `report.letter`、`letter_index`、`send_no` 與雜湊 `numbering` 並更新 fixture（版號仍為 1，由 B4a 升）；字母與送出次數推導與重驗（以快照值比對）、預覽序號、登記事件（含 `PRINT_READY` 與回覆的選填欄）與作廢登記（含收回）API、可列印推導與 `print_action`（含過期後同交易作廢舊標示再標示）、更正流程（`previous_sent`）、事件表讀取 API、清單改每系列一列（加 `print_ready`、`print_ready_on` 與篩選，專案概況摘要加 `reports.print_ready`）、歷史 API、稽核事件（含 `report.print_ready_marked`）。`revision_label`、`revision_letter`、`is_current` 先保留為 `letter`／`lifecycle` 的過渡別名（舊報告頁還在讀），`report_references.py` 改讀 `letter`；別名到 B7 才刪 | M-L | B1 | AC38～AC43、AC54、AC62～AC72 |
| B3 | 收錄來源：來源 API 篩選與回應改為查驗單、整張展開、批次建立（依系統與類型各做一份，header `Idempotency-Key`）、重複與混類型提醒、移除計畫層欄位與篩選；來源與雜湊只收有效照片連結（`evidence_point_links.voided_at` 為空）；作廢接點三個函式 `report_refs_for_tasks`、`lock_open_reports_for_task`、`detach_task_from_open_reports`（查驗單的作廢與清單任務只呼叫，不重寫）；雜湊來源的來源面調整 | M-L | B1；甲線查驗單結構 | AC01、AC04、AC25、AC50、AC51、AC56 |
| B4a | 快照格式 2：B2 以外的 view model 鍵、`scoped_revision_hash` 輸入、fixture、版號 1→2（**唯一改版號的 PR**） | M | B1；B2；B3 | AC49 |
| B4b | 列印內容 v2：抬頭（含承包廠商與監造單位：預填、表單欄位、`company_roles` 進快照與雜湊，RPT-R44）、依類型表頭、六欄項次表、缺失與改善（含位置說明）、簽名欄、照片頁、頁尾、檔名；核發時間（`issued_at`）接線；自訂樣板相容欄位表的空值支援 | L | B4a | AC30、AC39、AC46～AC48、AC55 |
| B4c | 選配頁：送審面單、查驗申請單、空白業主查驗表；表單 `optional_pages`；整份輸出順序；預設沿用上一份 | M | B4a | AC45 |
| B5 | 專案預設樣板與編號起始號：`report-defaults` API、建立時帶入、編號下限、稽核 | S | B1 | AC44 |
| B7 | 清理：移除 `revision_label`、`revision_letter`、`is_current` 過渡別名與其測試斷言；須在 F1、F3 都合併、`report_references.py` 已讀 `letter` 之後 | S | B2、F1、F3 | AC38、AC42 |
| F1 | 報告清單（每系列一列，加「可列印」徽章、篩選與頁籤旁份數）與版次與更正紀錄頁（內部段列標示與收回、對外段列回覆人與方式）；與 F3 同一波合併，之前先讓 `ReportList`、`ReportVersionPanel`、`ReportDetailView`、`api.ts` 改讀 `letter`／`lifecycle` | M | B2（先用範例檔） | AC42、AC43、AC73 |
| F2 | 新報告流程：挑選查驗單、確認資料（選配頁、預設樣板、承包廠商與監造單位的更換與逐欄覆寫，RPT-R44）、依系統與類型各做一份；取代舊挑選器（`ReportPreviewPage.tsx` 與其測試） | L | B3、B4b、B5；範例檔 | AC01、AC25、AC45、AC50、AC55 |
| F3 | 詳情頁與五步驟、核發／更正對話框（問前版是否已送出）、「正在更正」橫幅、「可列印紙本送審」按鈕與「通知行政列印？」「收回通知？」對話框、複製通知文字、查閱人員橫幅；與 F1 同一波合併 | M-L | B2（先用範例檔） | AC41、AC73 |
| F4 | 登記 UI：送出、業主接受或不接受（含選填的回覆人與方式）、紙本退回 | S-M | B2 | AC40、AC71、AC73 |
| F5 | 專案報告設定（預設樣板、編號起始號）畫面 | S | B5 | AC44 |

- **同一發版窗口**：B3 的雜湊來源調整、B4a、B4b、B4c 必須在 v0.8.0 發版前全部合併；格式版號只在 B4a 改（資料線與其他線都不升版號），其餘 PR 只更新 `backend/tests/fixtures/report_snapshot_format.json` 的內容。之後任何改列印或快照的 PR，都會讓所有待核發預覽再失效一次，所以要在業主開始實際使用前併完。
- **檔案責任**：B2 擁有 `report_state.py`、`report_issuance.py`、`report_numbering.py`、新增的 `report_events.py` 與其 API；B3 擁有 `report_selection.py`、`api/v1/report_preview.py` 與新增的 expand／batch 模組；`api/v1/report_records.py` 的清單與詳情函式屬 B2、建立草稿函式屬 B3，後合併者 rebase。B4a～B4c 獨占 `report_view_model.py`、`report_docx*.py`、`report_form.py` 與快照 fixture，三者依序合併；B2 例外，可改 `report_view_model.py`（只加編號鍵）、雜湊函式與 fixture。migration 同一時間只有一支在審。
- **資料線任務編號（查驗單計畫）**：T5a 零行為拆檔先於 T5（M1）、T6（M2）；作廢由 T9 呼叫 B3 的函式；T14 只把清單的 `report_refs` 改呼叫 `report_refs_for_tasks`，不重寫函式。批次建立的冪等表是 T6 建立的共用 `idempotency_requests`（`purpose = 'REPORT_BATCH_CREATE'`），B3 只使用。
- **資料線 T6 的最小調整（CI 逐張綠的前提）**：T6 拿掉計畫層時，報告端只允許改這些檔：`backend/app/api/v1/report_preview.py`（移除 `plan_id` 查詢參數）、`backend/app/api/v1/report_selection.py`、`backend/app/services/report_generation.py`、`backend/app/services/report_view_model.py`、`backend/app/services/report_selection.py`，以及它們的測試與 `report_snapshot_format.json` 的值。內容限於：停止讀取計畫表、用查驗單欄位替換 `plan_name` 等來源；快照的 `plan_id`、`plan_name` 鍵與雜湊的 `plan_name` 以固定空值保留，不增刪鍵、不改雜湊輸入結構、不升版號，鍵的移除與格式 2 由 B4a 一次完成。其餘報告檔（`report_docx*`、`report_issuance`、`report_state`、`report_form`、`report_numbering`）T6 不碰。
- **作廢接點分工**：三個報告端函式由 B3 提供；查驗單的作廢任務（T9）只呼叫它們（T9 依賴 B3，B3 依賴 T6）；`lock_open_reports_for_task` 若查驗單規格的作廢流程自己用 `lock_rows` 鎖報告列則可不呼叫，但兩者須遵守同一鎖序。
- **鎖序**：全系統依 spec 的[鎖序](spec.md#lock-order)；作廢先鎖報告再鎖單。
- **契約範例檔**：新增 `frontend/src/admin/reports/fixtures/report-v2-contract.json`，內容取自 spec 的 v0.8.0 API 契約範例；後端測試逐字比對實際回應，前端測試的資料取自它，兩邊對不上立刻失敗（沿用 `report-errors-contract.json` 的做法）。
- **刪測試要記帳**：F2 取代舊挑選器與其測試，PR 說明逐檔列出由誰承接或規則已取消。保留的：不符合未收錄提醒元件（RPT-R03 仍允許取消項次）、報告樣板管理畫面與其測試。取消的：計畫篩選與其測試、`plan_id`／`plan_name` 相關斷言、`revision_label` 相關斷言。
- **示範畫面對照（F1～F5 每張的驗收）**：每張前端 PR 都要逐頁對照示範流程的畫面（基準畫面由協調者提供，PR 只貼成品圖），在 PR 說明逐頁寫「更好／相同／較差」，不得有「較差」；依 spec 的「畫面區塊」節走查按鈕字、狀態句、對話框、空白與失敗狀態、手機版，並以真後端量測 RPT-AC57 與 RPT-AC61 的操作次數、RPT-AC59 的主按鈕數與危險區位置。F2 負責選單與確認資料，F3 負責詳情與核發／更正對話框，F4 負責登記對話框，F1 負責清單與紀錄頁。
- **手冊與示範資料（RPT-R46，計畫調整）**：使用手冊（`docs/user-guide/`）與支援頁內容的「登記送出與業主回覆」段落隨 F4 補「標示可列印」「收回通知」與回覆人、方式；示範資料（`demo/`）隨 B2 補一份已接受查驗而可列印的報告與一份因更正版核發而自動消失的報告，教學頁與截圖隨 F1、F3 更新；發版前檢查依 AGENTS.md 與 `docs/release.md`。
- **前端用詞**：報告畫面一律「報告樣板」、「檢查表範本」，由各 PR 的文案檢查承接（RPT-AC53）。
- **留給 v0.8.1 之後**：簽回掃描檔、業主線上查驗與可見範圍、附圖（#1162）、獨立缺失報告（#1170）、自訂樣板新欄位、獨立的抽查（驗）紀錄表版面。

## 並行分組

每波任務先滿足依賴；同波任務不得共用來源、migration、manifest、build 目錄或測試資料。

- **第 1 波**：T1（資料表與狀態 service）、T5（Docker/LibreOffice converter）可並行；T5 不依賴 T1～T4，僅以合成 DOCX 測試。
- **第 2 波**：T3（View Model 與勾選）及 T4（樣板管理）待 T1 完成後可並行；service/API 子模組與 tests 不重疊。T4 提供需由 T2 注入授權、Session、Storage 與操作者依賴的 API adapter；production router 註冊及依 RPT-R24 執行授權檢查由 T2 負責；T4 不設定預設授權，樣板操作只使用範本管理權且不授予報告內容存取。此 adapter 只操作全域樣板，不列出或修改 project-scoped 樣板。樣板 blob 由 T4 service 寫入 Storage；資料庫交易由 request Unit of Work 提交，rollback 時清理 blob；匯入 service 不接受 nested transaction。
- **R1 切片（v0.7.3）**：T11 依賴已合併的 #913 查詢服務與本 PR RPT-R22，獨立提供只讀來源 adapter 與前端暫存選取／摘要。權限暫用 `inspection_result.read` 是協調者判斷（非負責人裁定）；照片影像仍由 Evidence 端點另外驗 `evidence.read`。T11 不建立 Report、ReportSelection 或檔案，也不需 migration。
- **R2 前端切片（v0.7.4）**：T14 依賴已合併的 #1103（產製與下載 API）、#1120（429／409／nosniff 加固）與 T11（R1 頁面、來源 adapter）。權限暫用 `project_inspection_item.edit` 是協調者判斷（非負責人裁定），P3 再依 B4 切換。T14 接手 T11 的 `ReportPreviewPage.*`，T10 的 `ReportPreview*` 檔案責任日後再與其協調；T14 不新增 API 端點，唯一後端改動是唯讀來源 DTO 的 id 欄位。
- **第 3 波及後續**：T6（DOCX renderer）依賴 T3 與 R08 欄位目錄；T7-A（公司角色映射）依賴本 PR 定稿 DOM-R84，及 #922 schema／migration／GET/PUT、#923 專案設定頁已實際落地；T9-A（後續列表／表單與完整持久化勾選 UI）依 T1/T3 凍結 API 契約及替身先行；T9-B（樣板 UI）依賴 T4。T9-A 列表與表單子檔、T9-B 樣板子檔，以及 T6/T7-A 的責任檔案互斥；T9-A 不等待 T2/PDF。R1 T11 僅負責其表列檔案，不提前實作 R2～R5。
- **第 4 波**：T2 串接 API/pipeline，依賴 T1、T3、T5、T6；核發與來源 revision/hash 的共同鎖或 CAS 契約由 T2 與 T7-B 共同驗收，來源側參與時列入 T7-B 的工作範圍。
- **第 5 波**：僅 T7-B（照片引用守門），依賴 T2。
- **第 6 波**：T10 預覽、下載及核發 UI 等 T2/T5/T6 的 PDF/API 穩定後進行。
- **第 7 波**：T8 最後整合驗收，補寫本計畫 Proof 的實際驗收證據。

## T6 固定輸入契約

`render_report_docx(view_model, photo_bytes=..., template_docx=None, preview=True)` 是純渲染入口，不注入 Session、Storage 或授權依賴。View Model 沿用 T3 的 project／report／inspection_items／template_version；項目、項次、結果、照片與註記均已由 T3 完成選取投影。renderer 不回來源補入未收錄資料。

- `photo_bytes` 是同一快照的圖片資產，鍵為 `office_sha256`；選用的公司 Logo／改善圖片亦以其固定欄位的 hash 定址。不得傳入檔案路徑或即時 Storage callback；所有收錄照片先校驗 hash 與解碼，再渲染。
- 未提供自訂樣板時使用合成通用 MVP。`report.optional_pages` 為固定輸入內的 `cover`／`application` 選項；未給則不產生。T2 從持久化表單組成快照時承接此投影，不在 T6 增加資料表或 API。
- #1151 更新內建 MVP 版面：每個已勾選查核項目×任務各產生自主檢查表；照片按項目分組、總覽優先、每頁最多三張，顯示全報告一致的照片編號。Task `actual_inspector`、Evidence `captured_at` 與 `created_at` 由 View Model 納入固定輸入；拍攝時間優先，沒有拍攝時間時以「上傳時間」標示建立時間。日期與照片時間來自快照來源且唯讀。自訂不可變 TemplateVersion 不改寫；內建版面變更由正常內建樣板服務建立並啟用新版本。
- 自訂樣板必須附 T4 `report-template-mapping-v1` mapping，欄位與 source_path 須符合欄位目錄，依樣板位置輸出；不允許改指向未公告的個人資料。
- 報告文字覆寫以 `report.text_fields["header.<source_path>"]`、`form.*`、`cover.*`、`application.*` 提供，僅投影公司／報告文字與專案表頭；不可覆寫來源結果、照片、鎖定編號或簽認值。缺少的選填來源輸出空值，不查詢即時資料猜值。
- `ReportRenderError.code`／`photo_ids` 供 T2 記錄產製失敗、顯示問題照片與重試。T6 不寫 attempt／狀態、不產 PDF、不發布 Storage 檔案。正式版以相同固定資料重產，不能把預覽存檔直接改成已核發。

## R4 後端切片（#905）

`backend/tests/contract/test_route_access.py` 的精確路由清單同步新增核發、新版、歷史與正式下載四個端點，逐一驗證最低權限；保留完整集合相等與所有業務路由恰有一項權限宣告的檢查。

既有 `test_evidence_mutations.py` 的組合守門案例同步 RPT-R16：只將報告引用下的人工內業整理改驗成功與稽核；刪除、其他原有拒絕及拒絕後資料／檔案不變的斷言保留。不可用移除拒絕案例代替新行為驗收。

新增 migration 時同步測試 fixture 的現行完整 schema revision 清單（`backend/tests/db/conftest.py`），保持既有「現行資料表缺欄必須先拒絕」守門；`backend/tests/test_mail_release.py` 的精確 head 斷言同步新 revision，保留原有新表筆數與外呼斷言，不放寬歷史 migration 測試。

R4 後端由 #905 同一 PR 承接 #909 的 API 部分：新增 `report_issuance` service／router、`report_references` checker、版次字母 helper，為 Report 加核發姓名快照與新版修訂說明欄位。沿用 `report_state` 的核發／取代／新版轉移及 `report_generation` 鎖序、快照 hash、並行上限；檔案 I/O 與最終 metadata 交易分離。只掛接照片 blob metadata，正式核發後使用現有交易後清理入口清除無引用預覽；沒有單筆刪除已核發版 API。web 與 #842 CLI 呼叫同一 checker 註冊入口。`require_report_write_project` 已接入共用 `require_project_writable(report=True)`：結案允許核發／新版，封存拒絕寫入；最終提交重取生命週期鎖後才依既有鎖序鎖來源。不得修改 #907 獨占的 report_records、report_selection、report_docx 或 frontend。

此 PR 以 `Closes #905`、`Refs #909` 交付，不關閉 #909 或 #842。修訂說明選填、2000 字上限及終態核發 attempt 的保存為協調者判斷，可推翻；作廢缺口依 spec 的 R4 契約保留，不自行定義狀態。驗收由 `test_report_issuance.py`、`test_report_evidence_references.py` 及既有照片／狀態／稽核／路由契約測試覆蓋；真實 LibreOffice 與 UI 整合須各自留證，不能以 PDF 替身測試冒充。

共用稽核契約的必要例外：CI 的 `test_event_catalog_matches_frontend_label_contract` 要求事件目錄與前端 fixture 完全相同。依工作單「必須動到時先最小化並在回報列出」，僅同步 `frontend/src/admin/audit-log/fixtures/audit-log-contract.json` 的三個新事件，以及 `auditLabels.ts` 的對應白話標籤與下拉分組；不修改報告畫面或其他前端流程。先補 fixture 重現缺標籤／分組的兩項測試失敗，再補標籤驗綠。

## 共用檔案與責任界線

T1 實作檔案對應（#898，計畫調整）：模型為 `backend/app/models/reports.py`，
並於既有 `backend/app/models/__init__.py` 註冊十個模型；狀態與系列政策為
`backend/app/services/report_state.py`；單一 migration 為
`backend/alembic/versions/a898d1e2f3a4_add_report_delivery_models.py`；
雙資料庫驗收為 `backend/tests/db/test_reports.py`，替身狀態驗收為
`backend/tests/services/test_report_state.py`。`Report.preview_stale` 是
RPT-R11/R12 過期狀態的持久化欄位；共同稽核欄位沿用既有 mixin。
`ReportGenerationAttempt.snapshot_id` 在快照擷取完成前可空，確保
RPT-R11 的快照階段失敗也能留下 attempt；成功提交仍須關聯同份快照。
狀態 service 僅接收 T2 已驗證的雙檔結果，不負責實際 Storage I/O、
照片副本清理或來源與核發的 CAS。取消回傳預覽鍵供 T2 清理，
snapshot 及 attempt 的歷史資料保留；取消時 snapshot 中的 Storage 引用
清理仍由 T2 的復原契約負責。

- T1 負責 Report 基礎 migration 與初始資料模型；R2 對 RPT-R16 的 blob／byte-size additive migration 由 T2 同 PR 明列。T1 的狀態測試以替身涵蓋狀態轉移，不承接 DOCX/PDF/Storage 的端到端失敗驗收。
- T2 獨占共用 router，負責串接快照、View Model、DOCX、PDF、Storage 與狀態，依 RPT-R24 執行四角色及系統管理員授權檢查；P3 切換前沿用既有報告授權且不新增舊模組權限碼，並定義來源更新和核發的 revision/hash compare-and-swap 契約。RPT-AC10、RPT-AC17、RPT-AC18 由 T2/T7-B/T8 依可驗收邊界承接，不重複放在 T1。
- T7-A 與 T7-B 分別負責公司角色映射及照片引用守門；兩者不能共用實作檔。T9-A 不依賴 T4 樣板匯入 UI，T9-B 才依賴 T4；所有任務只改本規格與其程式責任範圍，不得跨改 `field-evidence` 或 `completion-validation` 規格。
- T7-B 只由報告端註冊 checker；既有 `backend/app/services/evidence_office.py` 目前對已引用照片內業版編修回 409，和 FEV-R03/R10、RPT-AC21 相反，依 #842 修正報告引用註冊範圍；不改 FEV 照片流程。
- T8 的計畫文件責任只限 `plan.md` Proof；不得更改 `spec.md` Proof 或用未實際執行的驗收宣稱 PASS。
- 真實公司、業主、人名或客戶成品不可進 repository；模板與測試資料只能用去識別或合成內容。可提交 fixture 須標明合成資料。
- 核發、取代與產製失敗的稽核事件依 `audit-log` 規則由 T2/T8 提出規格設計，事件欄位與代碼須有對應驗收。

## 風險

- 快照必須含可重現照片位元組，不能只存會被內業版編修覆蓋的 Evidence key；已核發照片副本存入報告 Storage 並保存 hash。
- PDF 轉換器獨立先行，避免核心資料模型成為環境建置的前置阻塞；實際串接與狀態仍由 T2/T8 驗收。
- Company 依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)及 RPT-R09 依序帶入：專案設定→我方公司（Project.company_role 加出報告者 User.company_id）→僅業主角色的 client_name 名稱建議→留空讓人填。client_name 不作比對鍵，不沿用上一份報告；每個公司欄位可改且只屬該報告。
- 照片引用僅已核發版本鎖定；草稿引用不鎖，來源異動標記草稿過期。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| RPT-AC01～AC05 | API/Service 驗證專案隔離、查詢、三層勾選、來源唯讀及單一 View Model 輸入。 |
| RPT-AC06～AC08 | 使用合成 DOCX/Company 驗證欄位結構、版本及角色欄位空值處理。 |
| RPT-AC09、AC19、AC24 | DB migration 與唯一性驗收，包含未釋放系列編號的部分唯一索引及 `(series_id, revision)` 永久唯一；欄位責任由 Report spec 對照 domain-model。 |
| RPT-AC10～AC13、AC17～AC18 | 待核發預覽過期後不改表單直接重產，失敗回待核發、保留過期預覽並禁止核發，重試成功才可核發；pipeline 在快照、DOCX、PDF、Storage、核發各階段注入失敗與併發，驗證重試、正式檔核發時產生、舊版原子保留、唯一 key/hash。 |
| RPT-AC14、AC21 | 呼叫既有 `register_report_reference_checker`；驗證草稿不鎖、核發引用阻止刪除／現場版替換、內業整理可行且照片 hash 副本不變。 |
| RPT-AC15～AC16、AC30 | T4 以兩種不同欄位映射的合成 DOCX 驗證欄位目錄、映射解析與版本保存；T6 以 DB-backed View Model 及多任務、多結果、多照片 DEMO 驗證內建文件內容與一致編號；LibreOffice 產 PDF 並逐頁檢查 180dpi PNG，頁數須與 PNG 數一致。另驗內建版本升級不改舊版本、不取代自訂 active version。 |
| RPT-AC20～AC21 | Company 角色候選、報告照片引用與既有守門對照 spec 驗收條件。 |
| RPT-AC38～AC44 | B2、B5 的 API 測試：字母與送出次數在更正、取消、登記事件與核發時的推導與重驗；登記事件的角色與狀態限制；每系列一列的清單與分頁；歷程頁權限與只增不改；預設樣板與起始號；契約範例檔逐字比對。 |
| RPT-AC62～AC72 | B1、B2 的 API 與 migration 測試（SQLite 與 PostgreSQL）：標示的角色與狀態限制、同字母接受判定（含更正版、較新的不接受、紙本退回後進位）、重複與並行（含與作廢接受、登記紙本退回並行）、14 天邊界與過期後重新標示（注入可控時鐘，含台北與 UTC 日界線）、更正核發與紙本退回後自動消失與恢復、收回與作廢接受的先後、查閱人員份數不含草稿（兩組資料逐位比對）、不改狀態與編號、不寄信、稽核同交易與回滾、回覆選填欄、歷程分段與 CHECK；契約範例檔逐字比對。 |
| RPT-AC45～AC48 | B4b、B4c 以合成資料產製 DOCX 並轉 PDF，逐頁核對順序、表頭、六欄項次表、缺失與改善、照片頁、頁尾與檔名；預覽與正式檔頁數相同。 |
| RPT-AC57～AC61、AC73 | F1～F5 的前端測試與真後端走查：操作次數（清單 3、概況 4、核發 2 等）、帶入與返回、主按鈕數與危險區、逐頁區塊與用詞、桌機 1440 與手機 375／360 版面量測；PR 附示範畫面對照。 |
| RPT-AC49～AC55 | B4a 的快照 fixture 比對與雜湊測試；B3 的展開、分組（含 `idempotency_requests` 冪等）與作廢接點（含並行不死結測試）；B4b 的公司角色；B1 的有資料 v0.7.7 升級測試（SQLite 與 PostgreSQL）；文案檢查。 |
| RPT-AC22 | 逐角色驗收 RPT-R24 的列表／版本讀取、草稿編修與取消、產製／重試、樣板管理、核發、作廢及建立新版門檻；確認樣板管理權不授予報告內容讀取、拒絕操作無副作用，並保留 P3 前既有授權且不新增舊模組權限碼。 |
| RPT-AC23 | 重複與並行產製注入、lease 過期回收測試；確認有效狀態轉移及失敗產物不可下載。 |
| RPT-AC24 | 初版取消後以原編號建立新 series_id 的 REV.1，舊系列 tombstone 保留且不可恢復；並行保留同編號被拒；新版取消仍於原系列從 REV.2 遞增至 REV.3，確認編號保留及照片引用分別釋放。 |
| RPT-AC25 | 後端 `tests/api/test_report_preview.py` 驗證 Admin／真實 `inspection_result.read` 成員／缺權限者、跨專案拒絕、DRAFT guard、UTC日期範圍與逆區間拒絕、唯讀 DTO 不含 storage key、Evidence URL 繼續受 `evidence.read` 守門、照片 metadata 去重；前端 `ReportPreviewPage.test.tsx`、`api.test.ts`、`ProjectSectionShell.test.tsx` 與 `ProjectHomePage.test.tsx` 驗證頁籤可見性與直接路由拒絕、空報告新增／返回、篩選競態、暫存勾選、不可選原因、RPT-R04 禁止混層級與混層全選、摘要、照片唯讀檢視、精確空狀態／停用產生按鈕；另以真實 app 375px 與 1280／1440px 淺／深色走查。 |
| RPT-AC26（前端） | 前端 `ReportPreviewPage.test.tsx`、`generation.test.ts`、`api.test.ts`、`http.test.ts` 驗證：按鈕啟用條件與權限說明、逐層勾選內容、防重複送出、產生中／成功／失敗各狀態（失敗聚焦、成功 status 不搶焦點）、429／409／422／503 文案、摘要只計會放進報告的照片、下載連結補部署前綴；在全新 DEMO 以 `demo-office` 點擊走通並開啟下載的 DOCX。PDF 實轉只由 CI `converter` job 涵蓋，本機無 LibreOffice 時該步為 NOT_RUN。 |

## 考慮過但沒採用的做法

- 以瀏覽器列印 HTML 作為正式 PDF：不採用，DOCX 與 PDF 都是正式交付物，轉換須在目標 Docker 環境驗證。
- 草稿每次重產都產生新版 Report：不採用（RPT-R12 規格設計），未核發草稿仍沿用同一 Report 與版次；嘗試和快照分開追溯。


## #1071 公司與人員生命週期（v0.7.5／P2）

依 [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)，本節是現行實作接點，不以早期歷史計畫的「User 不刪除」或舊 Company RESTRICT 作為業務拒絕。程式由 #1077 承接；同一 migration 鏈、reports model／service 等共用檔案須錯開責任，不改寫既有 migration。P2 不以整套 P3 角色切換或 R5 報告上線為前置；但唯一 PM 交接保護不能略過，前 P3 相容識別依已裁映射及技術設計，不能猜測未定資料。

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T12 | 公司／人員刪除交界：P2保留報告公司資料／Logo，mapping.company_id可空且SET NULL；報告來源區分單純停用與已刪除既有關係，歷史姓名讀快照。不得把全套R5當P2前置 | #1077 的 report company FK／保留資料 migration 接點；#904／R3～R5來源service與對應報告契約測試，與T1/T2錯開共用檔案 | 本次規格人工審查合併；#1077與#922／#923／#904必要接點協調 | RPT-AC20、AC29；DOM-AC99、AC101 | #1077 |

實作時須跑所屬 API／service／migration、真後端契約與權限測試，驗失敗全回滾、並行引用、歷史姓名／報告不變、名錄排除及無法復活；本次僅更新規格，以上產品驗收一律 NOT_RUN。

## R3 實作切片（#907）

接續既有 report_records／selection／state，新增 ReportWorkspace／ReportForm 接線：報告列表、挑選後建草稿、報告文字表單、接續、同份重產及捨棄；依當時核可的原型（原型檔已隨 v0.8.0 改版移除，內容見 Git 歷史）。同步 cursor、expected_form_revision、字母版次、樣板報告日期及 UTF-8 下載檔名。新增 report_sequences.scope_key 與 reports.name_default_ack（可空）的 additive migration，接 b1108a1e0001（專案結案／封存之後），既有序號保留空 scope、既有報告的 name_default_ack 為空；無新表。R2 attempt、lease、快照、雙檔產製沿用，不承接 #905 核發／新版；專案結案／封存狀態只讀取共用狀態，不另建生命週期。

驗收包括 API 衝突／欄位／權限／cursor、來源唯讀、舊預覽固定文字、前端接續／還原／確認與錯誤、375／1280 深淺色真後端流程，另跑既有報告及全專案 gate。實際結果以工作單回報為準，不將本計畫當通過證據。

R3 第 1 輪審查修正（#907）：重產前以 `report_selection` 共用函式對回目前來源並擋下對不回去的勾選（`report.selection_outdated`）、來源修訂雜湊縮到本報告範圍（#1145）、詳情與列表補齊原型欄位、表單鍵與樣板一致、輸入驗證與唯讀成員白話說明；前端拆出列表、詳情、欄位與編號組成元件，並移除只剩測試使用的舊產生元件與 `generateReport`。規格見 spec.md 的「R3 審查修正」。

## R4 第 1 輪審查修正（#905）

先一般 merge #1240，共用來源對回、報告範圍修訂雜湊與字母版次；核發請求必填使用者核對的 `expected_snapshot_id`，不符僅回 `report.preview_changed`。新版以共用 resolver 改寫可對回的來源，失效照片等問題在回應列出，產製前仍由同一守門阻擋。兩個來源 scope 測試分別證明無關任務異動可核發、收錄內容異動必須重產。

正式檔／副本清理先查 DB 引用，涵蓋 commit 已生效但回覆中斷；孤兒檔盤點識別所有報告與樣板引用。照片副本競態只回可重試 409，不標預覽過期；遺失副本在檔案階段準備新鍵，最後 CAS 掛接。維運重產依 field-evidence D21／FEV-AC31 與 #95 裁定，不因已核發引用而跳過，保留其他既有狀態守門；#842 舊驗收矛盾於該 issue 留言說明，不代為關閉。

新增 `test_report_issuance_revision.py` 驗證複查前後出新版、失效照片阻擋、重選後正式 DOCX 判定／實測／圖片完整；既有 issuance 測試補核對識別、提交回覆中斷、共用副本競態與修復、錯誤碼、空白修訂說明及盤點正向孤兒探針。SQLite 專用 timeout 鎖探針不宣稱 PostgreSQL API 驗收；CI PostgreSQL 分片僅測 `tests/db`。

合併 main（#1239、#1243）後，migration 保留單一鏈 `b1108a1e0001 → b0907a1e0001 → b1223a0922001 → c905a1e00001`；核發／新版 router 與 service 均接共用生命週期守門。核發最終提交在來源細鎖之前取得生命週期共享交易鎖；轉檔期間可結案／封存，封存後最終提交拒絕且不另寫失敗 metadata、不標預覽過期。新增真 API 狀態切換與讀取既有正式檔回歸；所有驗收以整合後 head 重跑。

R4 收尾再合併 #1240 的 a31c88e：沿用新的來源落差判定、命名確認與報告列鎖入口。核發最終提交先取生命週期鎖，再按 UUID 排序鎖新版與前版報告列，之後才取來源／專案／系列鎖，避免新版取代與前版編修反向等待；既有檔案 I/O 仍在寫入交易外。以真 API 回歸追蹤新舊報告列皆早於來源鎖，並重驗產製／新版、schema、路由與稽核契約。

核發轉檔期間若由另一人成功重產預覽，最終取得報告列鎖後也比對核對識別，回同一 `report.preview_changed`；不將該情境當成來源過期、不寫失敗 attempt，保留另一人的新預覽及成功紀錄。以兩個真實登入使用者的 API 重現紅→綠。


### T10 核發畫面（#909）

在 #1238 核發 API 與 #1240 報告表單上，以 ReportVersionPanel 串接核發、修訂說明與版次歷史；ReportDetailView／ReportList 保留原表單與產生流程。查閱人員入口接現行核發版清單與固定詳情；照片刪除／替換旁顯示正式引用報告。同步手冊、Q&A、DEMO 核發驗收腳本，驗證建立、產生、兩次核發與舊版被取代，以及正式雙檔內容與無浮水印。360／375／1280 深淺色與結果區塊位置須另以真後端 Chrome 驗收。

## R4 第 2 輪審查修正（#905）

已合併 main 的 #1240；本輪先保留既有 migration；第 3 輪依協調者工作單整合 #1241，改接 `b0907a1e0001 → b1223a0922001 → c905a1e00001`。

1. 新版保留勾選建立時間。以真實標準編修、重查作答、照片上傳、完成及報告 API 驗收核發 A → 新增不符合項次 → 出新版後必須重新確認；並驗先出新版再重查、直接重產草稿。盤點所有 `ReportSelection` 建立點：新版複製須保留基準；使用者明確儲存挑選的重建則是新的確認基準；自然鍵 remap 就地更新、不重建時間。
2. 一般查驗報告的共用來源排除改善複查照片；以真 API 補傳後仍可核發，驗挑選、照片計數、真 DOCX 內容與正式引用；一般查驗照片異動仍標過期。此範圍澄清為協調者判斷，可推翻，#1170 另讀改善照片。
3. 核發報告列鎖後先查終態，同時核發的後者回 `report.already_issued` 且不取來源鎖。產製成功、失敗與租約回收均先鎖報告列；成功收尾再來源 → 專案 → attempt，失敗／回收為報告 → attempt。新版為報告 → 系列；捨棄為報告 → 專案 → 系列；表單、編號與挑選為報告 → 專案 → 其餘寫入。核發舊新版報告列依 UUID 排序後才鎖來源 → 專案 → 系列，生命週期寫入守門保持最外層。

驗收使用 `test_report_review_round2.py`、`test_report_issuance.py` 與既有受影響的產製、來源落差、狀態、引用和專案生命週期測試；只跑受影響測試與靜態檢查。真實 PostgreSQL 死鎖驗收需 PostgreSQL 測試網址；沒有網址時標 NOT_RUN，鎖序追蹤不能冒充 PostgreSQL 實測。推送後完整檢查由 CI 承接，本輪不等待 CI。

同輪補充：核發照片錯誤沿用產製的逐張位置說明。先重現遺失照片時的 `photos: []`，再以真 Storage 遺失與損壞兩種情境驗核發與同草稿重產的 422 完整 payload 一致，含照片 ID、查核項目與總覽位置，核發失敗不發布正式檔。


## #1259 個別項次與照片選取（協調者判斷）

- 前端 `selectionModel.ts` 分成「使用者的選擇」與「實際是否收錄」兩層，挑選頁的勾選、摘要、提醒、檢查層級限制與 `buildSelections` 都只用推導結果。判定與全部實測值作為一組。
- 報告 ID 在 URL 時，挑選頁由報告詳情還原選擇；識別對回與「刻意不收／新增／判定改變」由後端 `report_selection_review.py` 判斷，挑選提示、產製守門與變動說明共用同一份結果。
- 提醒由 `OmittedNonconforming.tsx` 共用於挑選摘要、表單、詳情與核發確認框。
- 不新增 migration：沿用 `ReportSelection`，隨上層取消的內容不寫列，`selected=false` 只表示個別取消。舊草稿與已核發版的列照原意解讀。
- 來源本來有項次時，使用者取消全部項次會解除該項目勾選並就地說明，且不可送出空範圍；來源本來沒有項次時，維持既有可選取及繼續行為。
- #1253 的概況提醒看成功快照 `inspection_items` 的項目 ID；本切片保持此口徑，部分項次仍視為該查核項目已納入。
- 驗收需包含真 DOCX/PDF 的內容／影像數量、共享照片標籤、重查新增提示及刻意排除保留；新版複製保留原 ReportSelection.created_at。
- 案例檔 `frontend/src/admin/reports/fixtures/report-selection-contract.json` 由前後端共用：`selectionModel.test.ts` 驗「畫面摘要＝送出內容」及所有取消／勾回組合，`test_report_selection_contract.py` 以同一份送出內容驗「送出內容＝快照＝DOCX＝重開後的勾選」。逐項重現在 `ReportSelectionFlow.test.tsx` 與 `test_report_partial_selection.py`。

### #909 第 1 輪驗收

協調者判斷，可推翻。先針對回應遺失三種讀回結果、錯誤分類、新版衝突與詳情工作版錯誤補失敗測試，再驗證真後端已提交後中斷核發／新版回應。#1238 的第 2 輪 `880de8e` 推送後已再次正常合併；詳情工作版與安全現行版導覽的 API 缺口在本分支修正。原型缺少的確認資訊、狀態說明、下載命名與手機集中操作一併補上。照片更正先以真畫面驗兩路：在當時 #909 第 1 輪畫面，逐張取消照片尚無入口，列為缺口；重新查核、補拍、完成後再出新版重選已走通，才同步文案。本單在挑選頁補上逐張取消照片入口，現況另見上方 #1259 節。只跑受影響測試及靜態檢查；完整 gate 與推送後 CI 交協調者追蹤。

本輪修正檔案含 `ReportVersionPanel`、`ReportDetailView`、`ReportWorkspace`、`ReportList`、`ProjectSectionShell` 的生命週期同步、`PhotoReportReferences`、詳情 DTO／`report_delivery` 與相應測試、手冊及 DEMO 驗收腳本；均為 #909 的核發／狀態／安全導覽與照片說明修正，不新增 migration 或樣板管理。

### #909 第 2 輪驗收

協調者判斷，可推翻。重新產生的進行中、成功與失敗說明移入核發操作區，成功後焦點留在訊息；封存拒絕時在原處說明這次沒有核發或建立新版。「新版草稿已建立」只在尚未產生預覽的草稿階段顯示。進行中文字依操作種類決定，「新版進行中」只認版次高於目前這一版的草稿，重新整理一併重抓歷史；重新產生以專屬旗標顯示「產生中」，核發與出新版期間不顯示。詳情與清單共用 `report.read_history` 條件決定是否帶工作版狀態（RPT-R24）。樣板名稱以共用函式顯示，內建與否讀後端旗標（#908 整合後不再比對名稱）。

## 快照格式版本（#1270）

規格見 [spec.md 的「快照格式版本」](spec.md#snapshot-format)。不需要 migration。

- 新增 `report_snapshot_format`：版本常數、何時提升的說明與唯一判斷放在同一處。`report_view_model` 蓋版本；`report_selection`（清單、詳情、預覽下載）與 `report_issuance`（轉檔前、鎖內各一次）共用判斷。
- `report_changes` 補上照片註記的比對；`errors.py` 新增 `report.preview_outdated`；`report_records` 多回 `system_updated`。
- 前端以 `format.ts` 的 `statusLabel` 分開兩種過期，用在 `ReportList`、`ReportDetailView`；`ReportVersionPanel` 說明核發被拒的原因。同步手冊、Q&A 與 `docs/release.md`。
- 測試的手寫快照改用 `backend/tests/report_snapshots.py`；`report_snapshot_format.json` 記錄目前格式。
- 同樣還沒發布的報告改動共用版本 1，合併時更新紀錄檔即可：#1260 併入後快照內容不變；#1264 把 `actual_inspector` 換成 `inspector`、#1261 加上樣板識別碼、名稱、說明與內建旗標，紀錄檔都已更新。
- 驗收以 v0.7.6 真實程式建立四種舊預覽（部分勾選、另一專案部分勾選、全部勾選、含改善照片），在 SQLite 與 PostgreSQL 升級後各走一次。

## R4 第 3 輪整合（#905，協調者工作安排）

一般 merge main 與 #1241 專案公司分支，保留兩邊 router、公開稽核事件與 schema 守門。migration 單鏈為 `b1108a1e0001 → b0907a1e0001 → b1223a0922001 → c905a1e00001`；郵件發版測試採固定已發布 v0.7.6 基準，不以開發 HEAD 改寫歷史。核發／新版／來源雜湊與過期判定沿用既有契約，逐項整合回歸；本輪不新增功能。

## #1264 檢查人員與檔案屬性（協調者判斷，可推翻，非負責人裁定）

規格影響：**規格澄清**。KD-51 與既有欄位目錄本來就要求自主檢查表印檢查人員，本張修正的是「沒有印出」與檔案屬性殘留產生工具預設字樣與 2013 年日期；新增的 RPT-R28～R30、RPT-AC31、「代登資訊」欄位、報告快照的 `inspector` 欄與詳情 API 的 `coverage[].inspection_level`，都是把既有要求寫成可驗收的條文。二級提示只是說明文字，不改產製行為。沒有新增資料表、權限或範圍。

| 項目 | 做法 |
|---|---|
| 共用判斷 | `task_inspector.resolve_task_inspector` 是現場詳情與報告的唯一判斷，只讀任務完成當時的快照；報告不傳目前帳號姓名，刪除帳號補寫的最後可得姓名（DOM-R93）視同沒有記錄 |
| 快照 | View Model 每個項目新增 `inspector`（姓名、是否代登、登錄者）；沒有此欄的舊快照改讀 `actual_inspector`，輸出不變；來源修訂雜湊不含檢查人員 |
| 輸出 | 內建版面的檢查人員欄印姓名，代登換行標「（代登：登錄者）」；自訂樣板 `{{檢查人員}}` 只印姓名，新增 `{{代登資訊}}`（RPT-R08 欄位目錄） |
| 檔案屬性 | 內建版面標題、作者、說明、時間依 RPT-R29；輸出前固定 ZIP 封裝時間，Word 重試位元組相同；PDF 時間為轉檔時間 |
| 二級提示 | 報告表單常駐、核發確認再顯示一次（RPT-R30） |
| 不做 | 抽查紀錄表版面（#1265）、舊預覽過期機制（#1270）、實際查驗日期、電子簽章 |

驗證：真端點測試涵蓋承攬／監造 × 本人／代登 × 內部／外部、改名／停用／刪除帳號、單報告多位檢查人員、舊任務；真轉檔（LibreOffice）核對 PDF 文字與標題。
## R5 樣板管理切片（#908）

基底為 #1238 的 880de8e 並含最新 origin/main；#1238 合併後依工作單改以 main 更新。範圍依 #908 2026-12-24 三則負責人核可與補充，T9-B 同 PR 承接必要的後端管理接線、可編文字與可移除版本，逐條驗收 RPT-AC32～AC36，不沿舊 T9-A 邊界排除本次明示要求。

後端由 report_templates service 與獨立路由組裝承接檢查、合成預覽、改名、移除、影響範圍與短期使用保護；沿用現有範本讀寫守門及專案報告選版權限。單一 additive migration 接 c905a1e00001，宣告既有資料變動與新增表，#1241 合併後由 #1238 把 c905a1e00001 接到 b1223a0922001，本支不必改鏈。新增 description／is_builtin、版本移除與冪等欄位、report_template_leases；既有精確舊系統預設名稱轉為繁中並加上穩定內建旗標；名稱碰撞保留他列、不覆蓋自訂文字，報告快照不回填；舊內建樣板的既有版本標為系統出貨（is_system）。既有檔案及狀態守門由受影響測試回歸。公開稽核事件在 backend/app/services/audit.py 中央登錄，不依賴 router 匯入順序；release/audit-events.json 同步實際可空欄位說明。試印由 report_template_preview 以固定虛構資料走 report_docx 正式產製程式，保留原 run 樣式與靜態圖片。

前端新增 ReportTemplate* 元件，沿核可原型提供清單、上傳檢查、版本與影響確認、合成預覽及說明；TemplateTabs、routes、AdminPage 只增加入口與既有管理資格。為「建立報告選用」的必要最小接點，ReportSourcePicker 增加獨立 ReportTemplateChoice，ReportWorkspace 只傳可選 templateVersionId 給 createReportDraft、標示是否為新建；不改核發畫面及 ReportVersionPanel。此共用檔改動於交付回報列明，避免與 #1257 衝突。

驗收先有 tabs／API 失敗基線，再跑受影響 SQLite（專用 PostgreSQL 網址存在才加跑）、ruff、pyright；完整前端 format/lint/type/test/build。真 Chrome channel:'chrome' 連隔離後端於 375／1280、深淺色完成指定流程並截圖。新增焦點斷言依 testing/focus.ts 的 waitForFocus 等待實際焦點，不在 await 後立即同步斷言；#1257 合併後移除 format.ts 舊名稱比對，改讀正式旗標。只在可審查完整版本時分段 commit、一次 push、開 draft PR 與自審留言，不等 CI，不 approve／merge／ready。

第 1 輪審查修正：內建樣板分開系統出貨版面與管理者自選，兩條真實升級路徑（v0.7.4 → v0.7.6 → 本切片、只有 v0.7.4）在 SQLite 與 PostgreSQL 驗證；移除前回收逾時產製並說明何時可再試；移除後由後端回傳樣板原因；樣板列先寫入取鎖，固定順序競態測試兩種資料庫都跑；啟動初始化失敗不阻擋服務；選樣板移到「下一步」之前；檢查一次列全部問題；試印放在該版本區塊。協調者決定同輪補做原型已有的清單版次／份數／日期、每版上傳者／日期／改了什麼／份數，以及接近正式報告的試印。新欄位（version_chosen_at、metadata_revision、is_system、change_note、reports.replaced_template_version）直接併入尚未合併的 d8f914a7c201。共用檔改動：ReportSourcePicker 移動選版位置、ReportDetailView 增加一行使用樣板；ReportWorkspace 與 ReportVersionPanel 本輪未改。

後續清單：空白業主查驗表、結果符號映射、核取方塊群組、固定照片格、版型分組與缺失報告 #1170；逾時租約清除、未宣告類型的巨集檔、降版再升版後的內建標示、主要按鈕樣式與欄位清單展開記號（第 1 輪審查列為可延後）；本輪不默默擴張或縮減。

第 2 輪審查與 #1257 整合：檢查加入「照片欄位只能在照片區塊、項次欄位只能在項次區塊」；樣板造成的產製失敗改為請使用者找範本管理者。報告詳情與核發確認框由 `report_delivery.template_label` 提供同一份樣板名稱與版次，已核發與預覽有效的待核發報告讀快照；「使用樣板」在詳情只顯示一處。`format.ts` 移除英文名稱比對，改用 `template_is_builtin`。查閱人員的詳情不帶樣板資訊。

協調者補充（實際產檔回饋）：採「逐項目列印」而非擋下。report_docx 以作者的分頁切開主文件，含查核項目欄位的範圍逐項目各印一份；頁首頁尾與沒有資料來源的欄位改在檢查時拒絕；放寬同一欄位只能放一次；補 `照片結果`、`查核日期` 與分項目時的照片編號。示範樣板由 report_template_example 產生。檢查人員取值依 #1264。

第 3 輪審查修正：分頁範圍的判斷獨立成 `report_template_pages`，檢查與產製共用；補上分頁符號和下一頁標題同段、分節看下一節類型兩種寫法，測試檔用 LibreOffice 實際存出。逐項目列印的頁面有連續分節時檢查退回、產製明確失敗；填好的成品在存檔前核對表頭與項次是否同一項目、列數是否一致。複製的頁面不再疊加兩次分頁。一併清除樣板檔案的其他屬性，示範樣板的照片頁加上位置。

與 #1279、#1282、#1286、#1287 整合：移除樣板版本改在儲存鎖內自行提交並刪檔（`storage_guard.deletion_guard`）；自訂樣板的檔案屬性與內建版面共用 `_set_report_properties`；示範資料與示範樣板改用 `inspector`，其中一項示範代登；沒有任何列的表格改成空段落。快照格式版本維持 1。

## v0.7.7 發版前檢查修正（#1294）

- `_watermarks` 改用頁首既有的第一個段落；`tests/fixtures/report_pdf/verify.py` 在 Docker 內比對 3 張與 7 張照片的預覽與正式頁數。
- 新增 `report_template_contents`：允許清單依 Word 附的範本與 LibreOffice 實際存出的檔案訂定，同時看關聯、宣告的內容類型與內文元素；由 `_validate_package` 呼叫，上傳、試印、產製與核發共用。試印把樣板檢查的失敗轉成可說明的回應。
- 加強樣板欄位檢查：同一次掃描把拆成多段的欄位指令合併後判斷種類，允許清單依實際使用的 Word 檔統計訂定。`tests/api/test_report_template_stored_checks.py` 逐一驗上傳、試印、重新產生與核發。
- 檢查表的照片編號由 `report_docx_values.number_ranges` 縮寫連號，內建與自訂樣板共用；一個項次 30 張照片時，簽名欄仍在第一頁。
- 樣板試印的「另開預覽 PDF」改開已經印好的那一份，試印中與失敗時不提供連結。原本會再要求試印一次，撞到同時只能印一份的限制時，新分頁只看到錯誤代碼。
- 逾時改用 `PDF_CONVERSION_TIMEOUT`；核發畫面改讀 `generation.ts` 的同一份失敗清單，不另列代碼。
- 內建版面「結果」欄三行改為同一種對齊。內建樣板檔案與快照不變，格式版本維持 1（還沒發布）。
