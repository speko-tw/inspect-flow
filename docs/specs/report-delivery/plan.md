# 正式報告交付：實作計畫

**規格**：[spec.md](spec.md)

本計畫把文件產製、表單體驗、照片引用與驗收分成可獨立交付的任務；任務 issue 待規格審查與依賴盤點後建立。共享的 API 註冊、權限表、Report 資料模型、migration 與 Docker image 都採序列波次，避免多任務同改。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T1 | Report／版本／產製嘗試／快照資料模型、migration、狀態 Service、文件系列與 revision 唯一性、失敗與重試；建立共用 API/router、權限及引用檢查註冊契約 | Report model 與狀態 service 專屬檔、Alembic migration、共用 API/router 與 permission registry、後端 model/state service tests、`domain-model` 專屬段落 | `domain-model` Report 實體凍結；規格凍結 | RPT-AC09、AC10、AC12、AC13、AC17、AC18 |  |
| T2 | Report View Model Builder、選取資料查詢、三層勾選儲存與過期偵測；只讀來源查核資料 | `backend/app/services/report_view_model.py`、報告 API 子模組（不含共用 router）、對應 service/API tests | T1；`completion-validation`／`inspection-planning` 完成資料查詢契約 | RPT-AC01～AC05、AC08、AC12、AC17 |  |
| T3 | Report Template 匯入、結構驗證、欄位對應及版本保存；先固定 RPT-R06 標記語法 | `backend/app/services/report_templates.py`、樣板 API 子模組（不含共用 router）、對應 tests、`docs/specs/report-delivery/spec.md`（只改 RPT-R06 區段） | T1；顧問 review 與團隊確認匯入格式 | RPT-AC06、AC15 |  |
| T4 | DOCX 產製、View Model 映射、頁碼／照片頁／選配頁、預覽標記及浮水印；同一快照產生正式去標記版本 | `backend/app/services/report_docx.py`、報告樣板資產目錄與 tests | T2、T3；欄位映射定案 | RPT-AC03、AC07、AC11、AC15、AC18 |  |
| T5 | Docker 內 LibreOffice Headless 與字型、PDF 轉換、跨檔案復原／產製失敗重試 | Docker image／entrypoint／requirements 專屬檔、converter service 與 tests | T4；六份去識別或合成版面測例；共享 image 只允一個任務改 | RPT-AC10、AC11、AC16、AC18 |  |
| T6 | 報告表單、篩選與三層勾選、文字欄及預覽／下載／列印／核發 UI | `frontend/src/admin/reports/`、路由子模組、前端測試 | T1、T2；API 契約完成；若屬重大新畫面先走 README 原型核可關卡 | RPT-AC01～AC05、AC07～AC12、AC17 |  |
| T7 | 公司角色資料映射、照片引用註冊與 `referenced_by_report` 行為，更新 FEV/CMV 接點 | `backend/app/services/evidence.py`（報告引用守門範圍）、報告引用 service 子模組及測試、`docs/specs/field-evidence/spec.md`（R03/R10/409 專屬段落）、`docs/specs/completion-validation/spec.md`（只更新引用接點段） | T2；#873 欄位模型與角色映射完成；field-evidence 現行 FEV-R03/R10/409 文字核對；既有 FEV 實作任務合併 | RPT-AC08、AC12、AC14、AC17 |  |
| T8 | 端到端版面、快照可重現、錯誤注入、六類轉換器範例及安全資料檢查 | 後端整合測試、docs/specs/report-delivery/spec.md（Proof 僅在驗收證據落地時更新）、測試專用生成 fixture | T1～T7；0.9.x 上線確認另列工作 | RPT-AC01～AC18 |  |

## 並行分組

每波責任檔案不得重疊，任務依賴須先滿足；下列波次讓互不依賴的工作並行。

- **第 1 波**：T1 建立 Report 核心模型、共用註冊點與權限契約；此波不與其他 Report 實作任務並行。
- **第 2 波**：T2、T3 均待 T1 完成後，可在互不重疊的 service/API 子模組與測試責任區並行。共用 router、permission registry、migration 僅由 T1 修改；T2 與 T3 不修改這些共用檔。
- **第 3 波**：T7 待 T2 與角色映射所需 domain-model 依賴完成後執行；不得與任何修改 `evidence.py`、`field-evidence/spec.md` 的任務同波。
- **第 4 波**：T4 須待 T2、T3 完成；T5 須待 T4 完成。
- **第 5 波**：T6 須待 T1、T2 完成及 API 契約穩定；若屬重大新畫面先走 README 原型關卡。
- **第 6 波**：T8 待 T1～T7 完成；任何共用規格收尾只由 T8 串行處理。

## 共用檔案與責任界線

- Alembic migration 鏈、lockfile、Docker image、共用 API/router 註冊、permission registry、`domain-model`／`state-machines` 等共用規格每波只由一個任務處理；新增 migration 每 PR 一支並接最新 head。T1 獨占 Report 核心 model/state service、migration、共用註冊點；T2、T3 僅改各自的 service 與 API 子模組，不得改共用註冊檔。
- `field-evidence/spec.md`、`completion-validation/spec.md` 已有照片鎖定接點。T7 只改已核發報告引用的守門句與引用註冊契約，不改 FEV 圖片流程、版型或其他需求。
- `docs/intents/03-decisions-and-stack.md` 與 `docs/specs/README.md` 是全域共享文件，若後續發現需更新，排進單一串行文件任務，不與其他規格文件改動並行。
- 真實公司、業主、人名或客戶檔不可進 repo；樣板與測試資料均使用示範公司、DEMO 與程式產生的圖片。

## 風險

- **快照只存 ID 而不能重現**：已核發版本必須能固定當時照片可見內容、欄位、公司資料與樣板版次；用檔案與雜湊驗證重現，不能只靠讀取當前 Evidence。
- **草稿過期競態**：產製期間來源變動時，不得把舊快照產物標成新鮮或允許核發；產製前後檢查 revision/hash，必要時丟棄未提交產物並標記過期。
- **DOCX/PDF 不一致**：兩個檔案必須從同一 View Model 與快照產生；任一轉換失敗不得有可核發的部分成功狀態。
- **Word 樣板功能不支援**：匯入時明確列出不支援標記並拒絕啟用，不得默默移除欄位或重複區塊。
- **公司的角色來源不一致**：按 #873 讓每家公司具相同資料欄，報告按角色帶入；若資料模型尚不能識別業主／承包商 Company，先提出前置規格變更，不用報告表單隱藏不一致。
- **共用照片引用接點**：`referenced_by_report` 只擋刪除與現場版替換，不擋符合權限與狀態的內業版整理；需用既有 field-evidence 實際守門測試證明。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| RPT-AC01～AC05 | API/Service 測試涵蓋專案隔離、篩選、不可選原因、三層勾選、來源唯讀與不同檢查層級拒絕。 |
| RPT-AC06～AC08 | DOCX fixture 的欄位結構驗證與輸出檢查；測試資料只用虛構公司及生成圖。 |
| RPT-AC09～AC10、AC18 | SQLite／PostgreSQL 文件系列與 revision 唯一性測試；在 DOCX、PDF、Storage 失敗點故障注入，驗證重試、唯一 key、清理及資料／檔案一致性。 |
| RPT-AC11～AC12 | 解析預覽與正式 DOCX/PDF 的頁面文字／樣式；來源異動後核發被拒，重產後快照與產物一致。 |
| RPT-AC13～AC14、AC17 | 比對原版在新版本各失敗階段維持現行；並行核發／來源更新時驗證原子提交與 409；實際呼叫 field-evidence 檢查，測試刪除／現場版替換拒絕、內業版整理允許。 |
| RPT-AC15～AC16、AC18 | 以六份樣板 fixture 驗證中文、表格、圖片、頁首頁尾、頁碼、分頁及空白簽名欄；注入存檔失敗確認唯一 key、半成品清理及不覆寫核發檔。 |

## 考慮過但沒採用的做法

- 以瀏覽器列印 HTML 作為正式 PDF：不採用，DOCX 與 PDF 都是正式交付物，轉換須在目標環境驗證。
- 草稿每次重產都產生新版 Report：不採用（規格設計），尚未核發的草稿更新不代表交付版次；但每次嘗試及快照仍保留追溯資料。
