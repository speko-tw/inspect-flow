# 版本與 Milestone 治理（Versioning and Milestone Governance）

**這份文件回答**：InspectFlow 的版本號、GitHub Milestone、Issue 與 Pull Request 的版本歸屬規則是什麼？
**什麼時候讀**：規劃版本／Roadmap、建立或修改 Issue／PR 的 Milestone、或判斷一項工作該歸屬哪個版本系列時。

InspectFlow 在正式發布 `1.0.0` 前持續以 `0.x.x` 系列發展。版本號、Milestone、Issue、PR 各自回答不同問題：

| 項目 | 回答什麼問題 |
|---|---|
| 版本號 | 這個版本已經具備哪些產品能力？ |
| Milestone | 這項工作最晚應該在哪個產品能力版本完成？ |
| Issue | 這次要完成哪一件事？ |
| PR | 這次實際改了什麼，並完成哪個 Issue？ |

追溯鏈：Intent → Spec → Plan → Issue → PR → Milestone → Release。

**依據**：負責人決定（2026-09-26）；路線圖調整依負責人裁定（[#375](https://github.com/speko-tw/inspect-flow/issues/375)，2026-10-04）。

---

## 1. 版本號

<a id="vg-01"></a>
**VG-01：版本號代表產品能力，不代表時間**

版本號**不得**依開發週次、Sprint、Issue、PR 或 Commit 數量決定，**應**表示已達成的產品能力。

**理由**：看版本號就知道產品能做什麼。（依據：負責人決定（2026-09-26））

<a id="vg-02"></a>
**VG-02：`0.MINOR.PATCH`，`0.10` 是下一個系列不是小數**

1.0 前採 `0.MINOR.PATCH`（例：`0.9.2`、`0.10.0`）；`0.10.0` 是 `0.9.x` 之後的下一個 MINOR 系列，不是小數點意義上的 0.10。

**理由**：避免把版號當十進位小數比大小，讀錯發展順序。（依據：負責人決定（2026-09-26））

<a id="vg-03"></a>
**VG-03：MINOR／PATCH 分工，PATCH 不夾帶新能力**

| 位數 | 用途 |
|---|---|
| MINOR | 新的主要產品能力階段；新能力形成時升 MINOR，不靠累加 PATCH |
| PATCH | 同一能力階段內的 bug fix、validation 補強、安全性、文件、相容性、小型 UX、不改能力範圍的重構 |

新的主要能力**應**進下一個 MINOR，**不應**以 PATCH 發布；已發布外部契約的重大行為改變也**不應**當成一般 PATCH。

**理由**：同一系列的 PATCH 都要能放心升級。（依據：負責人決定（2026-09-26））

<a id="vg-04"></a>
**VG-04：GitHub Milestone 與 Release Tag 分離**

Milestone 用 `0.MINOR.x`（`x` 是系列 wildcard，例：`0.2.x`）；Git tag／GitHub Release 用完整版號 `v0.MINOR.PATCH`（例：`v0.2.0`、`v0.2.1`）。能力完成才發 Release，之後以 PATCH 修正。正式 Milestone 名稱為 `0.1.x`～`0.10.x`；暫不設 Due Date，有交付日期承諾才設。

**理由**：Milestone 是版本系列的規劃單位，Release 才是實際發布的版本。（依據：負責人決定（2026-09-26））

發布步驟（發版前檢查、建立 tag 與 Release、Release Notes）見 [`docs/release.md`](../release.md)。

---

## 2. Phase 與 Milestone

<a id="vg-05"></a>
**VG-05：Phase 與 Milestone 使用同一套編號**

Phase N 對應 Milestone 0.N.x；Phase 與能力的對應以本文件路線圖為準（Phase 5 包含 Field UI 與 Admin Dashboard）。Issue 仍**必須**依「主要交付什麼能力」判斷 Milestone 歸屬；跨能力的共用規格或工作依第 5 節的 Issue 歸屬規則判斷，涵蓋多個版本時另依 VG-09 處理。

**理由**：Phase 與 Milestone 用同一套分段，避免同一件事各說各話。（依據：[負責人裁定（#178，issuecomment-5881714101）](https://github.com/speko-tw/inspect-flow/issues/178#issuecomment-5881714101)）

---

<a id="roadmap"></a>
## 3. Pre-1.0 路線圖

**依據**：負責人決定（2026-09-26）；權限改版與專案報告產生的 0.7.x 範圍及最優先排程依負責人 2026-12-13 指示（[負責人優先順序指示](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7675303946)）；本路線圖依負責人裁定（[#375](https://github.com/speko-tw/inspect-flow/issues/375)，2026-10-04）；簡易部署提前依 [#758](https://github.com/speko-tw/inspect-flow/issues/758)（2026-10-27）；離線上傳佇列與重載恢復歸 0.8.x 依 [#811](https://github.com/speko-tw/inspect-flow/issues/811)（負責人 2026-12-13）；申請加入選配提前至 0.7.x、0.8.x 主題改為現場查核加強與缺失流程，依負責人 2026-12-24 指示（[#1214](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8002657842)）；客戶伺服器部署與上線移至 0.7.x 依負責人指示（2026-11-29，[#871](https://github.com/speko-tw/inspect-flow/issues/871)）；支援中心第一批納入 0.7.x 依負責人指示（2026-12-11，[#965](https://github.com/speko-tw/inspect-flow/issues/965)）。

| Milestone | 能力 | 目標 | 主要範圍 | 不包含／備註 | 對應 Phase |
|---|---|---|---|---|---|
| 0.1.x | Core Foundation（核心基礎） | 打好能安心持續開發下去的基礎 | Repository skeleton、Agent／Git／PR 工作流程、CI、後端／前端基礎、API 慣例、資料庫基礎、SQLAlchemy、Alembic、SQLite／PostgreSQL 相容性、UUID／UTC／錯誤回應格式等共用規則、`User`、`Company`、`Project`、共用的稽核與時間戳記基礎、Repository 治理、文件治理 | 不包含完整的登入驗證（Authentication）、角色與權限（Role／Permission） | Phase 1 |
| 0.2.x | Identity & Access（身分與存取） | 能登入，也能判斷「誰可以做什麼」 | 登入、登出、目前人員、伺服器端管理的登入狀態、HttpOnly Cookie、密碼雜湊、密碼管理、帳號啟用、Role、`ProjectMember`、Permission、存取權限檢查、目前操作者、管理員規則、初始化帳號、登入鎖定與登入驗證強化、簡便版人員與公司管理（進階功能仍屬 admin-dashboard） | Domain Model 裡，只要是直接用來做登入驗證或授權判斷（Authentication／Authorization）的部分，就算原本寫在共用的 Domain Model 規格裡，也**應**歸在這個版本 | Phase 2 |
| 0.3.x | Template System（範本系統） | 打造獨立於專案、能重複使用並套用到專案的查核範本庫 | Inspection Template、Template Item、Evidence Requirement、範本庫與套用到專案、Template CRUD、Admin 可管理範本、Evidence Requirement 與檢查標準的定義、與 Template 直接相關的決策 | 目前授權方向依 [KD-78](03-decisions-and-stack.md#kd-78)，改版列入 0.7.x | Phase 3 |
| 0.4.x | Inspection Planning（查核規劃） | 能建立真正可用的查核計畫與任務 | Inspection Plan、Inspection Task、Assignment、查驗項目／查驗點由內業事先給定、Task 產生、Task Requirement Snapshot、Plan／Task 狀態、任務指派、專案查核項目修改後被修改項目的作廢與補查（見 [KD-55](03-decisions-and-stack.md#kd-55)；查核範本不版本化，見 [KD-03](03-decisions-and-stack.md#kd-03)） | 不以間距（interval）自動切分任務為 MVP 必要流程；interval 若日後作為選用功能，其歸屬（`Template` 或 `Inspection Plan`）與快照規則屆時另行裁定（見 [KD-36](03-decisions-and-stack.md#kd-36)） | Phase 4 |
| 0.5.x | Field UI & Admin Dashboard（現場介面與管理後台） | 現場人員能用手機或平板做基本操作；讓內勤人員能管理、監看查核工作；先做出現場介面與管理後台的雛形，能實際走過「內業派任務 → 現場看任務、開始查核 → 後台看進度與工作量」，細節依試用回饋迭代 | Field UI：`/tasks`、`/tasks/:id`、任務詳情、證據檢查清單、手機／平板操作、登入驗證及 PWA-ready 結構。Admin Dashboard：`/overview`、`/projects/...`、`/templates`、`/accounts`、`/companies`、`/roles`、`/logs`、`/settings`；今日工作量、完成數、完成率、專案與工程師進度、管理介面及 Dashboard 查詢 API；後續導覽與授權改版依 [KD-78](03-decisions-and-stack.md#kd-78)，列入 0.7.x；完成數與完成率依 Task 狀態計算（見 [KD-66](03-decisions-and-stack.md#kd-66)） | Field UI 不要求做到完整的 Evidence 上傳與影像編輯；完成驗證上線後，同一完成數與完成率指標改採伺服器驗證結果（見 [KD-66](03-decisions-and-stack.md#kd-66)）；Dashboard 是管理工具，不是正式交付物（見 [01-overview.md](01-overview.md)）；路由群組與網址方向見 [KD-12](03-decisions-and-stack.md#kd-12) | Phase 5 |
| 0.6.x | Evidence（證據） | 能建立、保存、追溯證據，並產生現場版與內業版兩階段照片 | 照片上傳、現場版、內業版、儲存抽象層、裁切、旋轉、亮度、縮放／平移預覽、內業版編修（直接更新內業版本身，不另存新版本）、Hash、上傳重試、Idempotency、檔案大小限制、Evidence 刪除與保留政策；另含範本建議與人工審核（獨立結構快照、歷次退回重送、撤回、待審數量與個人結果清單，不另通知）；Docker 試用部署（Docker image、Compose、安裝說明；負責人指示（2026-10-27，[#758](https://github.com/speko-tw/inspect-flow/issues/758)）） | MVP 佐證只收照片，不建立 `TEXT` 證據類型（規格設計，非負責人裁定，見 [KD-53](03-decisions-and-stack.md#kd-53)）；範本建議排程依 [#314 版本裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-5977799701)，流程依[最終裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231392325)與[版本留存裁定](https://github.com/speko-tw/inspect-flow/issues/314#issuecomment-6231403803)；簡易 Docker 部署先供試用；完整客戶伺服器部署與上線排入 0.7.x（見下列範圍） | Phase 6 |
| 0.7.x | Completion Validation、專案權限改版與報告產生 | 完成驗證並優先交付以專案為中心的權限與正式報告 | 必要 Evidence 驗證、Task Requirement Snapshot 驗證、Result（符合／不符合／不適用，見 [KD-54](03-decisions-and-stack.md#kd-54)）、簡易的不符合改善追蹤（見 [KD-65](03-decisions-and-stack.md#kd-65)）、Completion、更正的語意（已完成任務不開放重新打開，見 [KD-56](03-decisions-and-stack.md#kd-56)）、伺服器端完成條件強制檢查、缺少證據的處理方式、同專案任務範圍與廠商間隔離（[#550](https://github.com/speko-tw/inspect-flow/issues/550)）；完成數與完成率同一指標改採伺服器驗證結果（見 [KD-66](03-decisions-and-stack.md#kd-66)）；客戶伺服器部署與上線：Linux 伺服器、Docker Engine、Docker Compose、反向代理、正式 HTTPS、持久化儲存、資料庫遷移部署流程、自動備份與還原、健康檢查、上線 Smoke Test、伺服器規格評估、磁碟監控、完整部署文件（pilot-deployment #109、部署硬化 #769、OQ-18 #86、G-10 #98、#220、#872；依負責人指示（2026-11-29，[#871](https://github.com/speko-tw/inspect-flow/issues/871)））；支援中心第一批：公開支援頁、登入頁求助入口、系統內使用手冊第一批章節（負責人指示，2026-12-11，[#965](https://github.com/speko-tw/inspect-flow/issues/965)）；權限改版（#1071～#1084，見 [KD-78](03-decisions-and-stack.md#kd-78)）；專案報告產生：Report View Model、有版本控管的報告範本（Report Template，報告版面）、DOCX、PDF、文件編號、Revision、報告範本版本（Report Template Version）、Generated By、產生時間、Data Snapshot、SHA-256、Report 狀態機、Report 版面、核發／核准的語意、簽認與簽名欄（[#77](https://github.com/speko-tw/inspect-flow/issues/77)）、已核發文件不可變更、DOCX → PDF 轉換器（LibreOffice Headless；上線前複核）；權限改版與專案報告產生為近期最優先兩件事（依負責人 2026-12-13 指示，[負責人優先順序指示](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7675303946)）；郵件能力：郵件底座、email 驗證、寄信重設／變更密碼、邀請及查核計畫逾期彙整（#1208～#1213、#966）；申請加入選配：專案加入連結、申請與核准（核准者為專案經理與 Admin，專案經理可核准自己專案並建帳；登入頁入口與貼上名單批次邀請已移出）（#1214，依 [KD-82](03-decisions-and-stack.md#kd-82)，排進 v0.7.8） | 郵件依負責人 2026-12-21 指示（[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）排入 0.7.x；模式與細節為規格設計，非負責人裁定。申請加入依負責人 2026-12-24 指示（[#1214](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8002657842)）提前；連結期限、上限、白名單與核准界線為協調者設計，非負責人裁定。 | Phase 7 |
| 0.8.x | 現場查核加強與缺失流程 | 補強現場查核的使用體驗與缺失處理流程 | 離線上傳佇列與頁面重載後恢復未上傳照片及編修設定（[#811 更正留言](https://github.com/speko-tw/inspect-flow/issues/811#issuecomment-7656184792)，負責人 2026-12-13）；缺失流程與現場查核加強的其他項目於開工前由負責人與協調者盤點後補列；封存包、移出系統等專案收尾能力（#1104、#1106、#1107、#1109）已改歸 0.9.x | 主題依負責人 2026-12-24 決定（[#1089](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005240711)）；專案結案、封存與移出的規則已由 [KD-78](03-decisions-and-stack.md#kd-78) 定案，不在此重複；申請加入已提前至 0.7.x | Phase 8 |
| 0.9.x | Pilot Deployment（正式部署與維運，#109） | 能在真實試營運環境上線、重啟、備份與還原 | 部署與上線已依負責人指示移至 0.7.x（#871），本列不新增部署能力；專案收尾能力（封存包、移出系統，#1104、#1106、#1107、#1109）依負責人 2026-12-24 補充歸此版（[#1089](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005432788)），第一個專案若要提前結案就提前處理 | 簡易 Docker image、Compose 與試用安裝說明依 #758 提前至 0.6.x | Phase 9 |
| 0.10.x | Pilot Hardening & Release Readiness（試營運強化與發布整備） | 把「做完功能」變成「真的能交付」 | 試營運回饋、修 bug、效能調校、資安強化、維運強化、瀏覽器／手機相容性、備份／還原驗證、Report 正確性驗證、部署穩定性、PostgreSQL 查詢次數驗證（#322）、UX 修正、文件補齊、發布整備 | MVP 與試營運採 SQLite（[KD-08](03-decisions-and-stack.md#kd-08)）；PostgreSQL 查詢次數驗證屬試營運強化（#322；維護者依負責人授權決定（2026-10-04，#388），負責人可推翻）；**不應**刻意新增大型產品能力 | Phase 10 |

### 0.7.3–0.7.7 權限與報告滾動切片（#1089）

權限改版與報告逐步交付、交錯排入五版；每版提供可見能力，業主回饋排入下一版。每個切片在自己的 PR 寫回並放行該切片所需規格，不等待全套完成。手冊 #1084、#977 每版跟進。P1 只改導覽與名稱；P2 人員與公司管理獨立交付；P3 一次切換至四角色授權；P4 提供全部專案管理台及專案生命週期。P3 前報告沿用既有授權、不新增舊模組權限碼；P3 後採 [KD-78](03-decisions-and-stack.md#kd-78) 報告角色矩陣。

| 版本 | 報告（R） | 權限（P） | 交付邊界 |
|---|---|---|---|
| v0.7.3 | R1：專案報告頁、查核項目選取及內容預覽 | — | 不產生檔案。 |
| v0.7.4 | R2：以內建示範樣板產生 DOCX／PDF、預覽及下載 | P1：新頁籤與用詞 | P1 不改底層授權。 |
| v0.7.5 | R3：報告表單、文件編號、草稿過期提示與重新產生（B1、B2）；本版為 API 先行，畫面在 v0.7.6（依據：#1089 排程） | P2：人員與公司模組 | 管理能力可獨立交付。 |
| v0.7.6 | R3 報告畫面；R4：核發、出新版、作廢及有效版本讀取（B4、B5） | P3：角色授權切換、經理成員管理及範本讀取 | 一次切換角色授權；本版前報告仍用既有授權。 |
| v0.7.7 | R5：匯入業主 DOCX 樣板及依公司角色帶入表頭 | P4：全部專案管理台、封存／恢復／刪除 | 依 B6 履行整案刪除確認與稽核。 |

依負責人逐步上版指示與 [#1089](https://github.com/speko-tw/inspect-flow/issues/1089)。表中切片不表示已開工或已發布；不另訂固定發版日期或每兩天一次的節奏。
架構基準 §30 的 Phase 編號與本路線圖不同；例如架構基準的 Phase 9 報告交付，依負責人 2026-12-13 指示提前至本路線圖的 Phase 7／0.7.x。引用架構基準章節時仍保留原編號，Phase 與 Milestone 的排程對應一律以本表為準。

v0.7.8（協調者安排，負責人可推翻；不另訂固定發版日期）：#1214 專案加入連結與申請核准第一段（核准者為專案經理與 Admin）；登入頁申請入口、貼上名單批次邀請與全站申請清單已移出，視業主回饋再評估（見 authentication 規格的延後與移出清單）。申請加入不必等業主 IT 回覆即可先做；公司帳號登入（#1244）等 IT 回覆後進行。

<a id="vg-06"></a>
**VG-06：新增系列要說明新能力，不是因為編號用完**

路線圖**得**新增 0.11.x 以後的系列，但**必須**先說明是什麼新能力階段，**不得**只因「0.10 用完了」。

**理由**：版本號代表能力階段，新增系列也要維持這個對應。（依據：負責人決定（2026-09-26））

---

## 4. 1.0.0 的定義

<a id="vg-07"></a>
**VG-07：1.0.0 靠業務閉環，不靠時間到了**

`1.0.0` 不因開發時間到了而發布；**必須**完成完整業務閉環：Project／User／Permission → Inspection Template → Inspection Plan → Inspection Task → Field Inspection → Evidence → Completion Validation → Dashboard → Report Snapshot → DOCX／PDF → Pilot Deployment → Backup／Restore，並完成至少一次代表性 Pilot 驗證。

發布條件（全部成立）：

- 核心流程可實際使用
- 正式 DOCX／PDF 可產生
- 重要資料可追溯
- 已核發報告不可靜默覆蓋
- Deployment Definition of Done 通過
- Backup／Restore 經驗證
- 沒有阻擋正式使用的已知 Critical 問題
- Pilot 必要修正已完成

`0.10.x` 結束仍未達成時，**得**繼續 `0.11.x`……；**不得**為版號好看強迫發布 `1.0.0`。

**理由**：`1.0.0` 代表對外可信賴的完整能力，不是排程節點。（依據：負責人決定（2026-09-26））

---

## 5. Milestone 歸屬

**依據**：負責人決定（2026-09-26）。

<a id="vg-08"></a>
**VG-08：Milestone 表示「最晚在哪個版本完成」，與 Priority／Effort 分離；整理既有 Milestone 時先 dry-run、分批、不確定就列 `NEEDS_REVIEW`**

Milestone 不代表 Sprint、開發者、Priority、Effort 或 Issue 狀態；**不得**因 Priority 高就把 Issue 移到較早的 Milestone。Priority、Effort 的定義與填寫見 [`docs/specs/README.md` 欄位設定](../specs/README.md#issue-pr-fields)。

**理由**：這些資訊已有別的欄位，混用會讓路線圖失真。（依據：負責人決定（2026-09-26））

日後整理既有 Issue／PR 的 Milestone（含已關閉、已合併者，不因已關閉就保留錯誤 Milestone）時：

- **必須**只改 Milestone；除非另有 Issue 指示，**不得**改 title、body、state、assignee、labels、Priority、Effort、commit、branch、code，**不得**為改 Milestone 而 reopen／close。
- **必須**先做 dry-run 分類；Current＝Proposed 時**不得**產生無意義的更新。
- **必須**分批進行，每批重讀確認結果與預期相符；有失敗**必須**先查明原因再繼續。
- 無法可靠判斷的**不得**猜測，列入 `NEEDS_REVIEW` 交負責人決定；沒有 Issue 的歷史 PR，依 title、body、changed files、相關 Spec、commit 與最接近的能力判斷，仍無法判斷同樣列 `NEEDS_REVIEW`。
- 已存在的 Milestone **不得**重複建立；未知或其他既有的 Milestone **不得**直接刪除。

**理由**：Migration 是 metadata 整理，不是內容審查或狀態變更；一次性大規模修改難以驗證與回滾，不確定時列清單交給人判斷，比自行猜測安全。（依據：負責人決定（2026-09-26））

<a id="issue-ownership-table"></a>
### Issue 歸屬

權限改版與專案報告產生歸 0.7.x，並列近期最優先；排程優先於其他 0.7.x 工作，檔案範圍不重疊時可並行（依負責人 2026-12-13 指示，[負責人優先順序指示](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7675303946)）。

| Issue 類型 | 歸到 | 例 |
|---|---|---|
| 實作 | 主要交付能力所屬版本；新增 Issue 時**不得**因「目前在做 0.2.x」就全放 0.2.x | 登入 API → 0.2.x |
| `needs-decision` | **必須**有 Milestone；歸「最早因這個決策未完成而無法完成」的版本 | 報告快照時機 → 0.7.x |
| `blocked` | 維持真正所屬的 Milestone，**不得**因暫時無法實作而放錯版本 | — |
| Spec／Plan | 跟著該能力的 Milestone | 撰寫 template-system spec → 0.3.x |
| 開發基礎治理（AGENTS.md、metadata 規則、CI、審查準則、版本治理） | 歸 0.1.x | — |
| 離線上傳佇列與重載恢復（#811） | 0.8.x | 依負責人指示（[#811 更正留言](https://github.com/speko-tw/inspect-flow/issues/811#issuecomment-7656184792)，2026-12-13）歸 0.8.x；未上傳照片與編修設定在重載後恢復，含有網路時遭系統重載 |
| 權限改版（#1071～#1084）與專案報告產生 | 依 #1089 分別為 v0.7.3～v0.7.7 | P1～P4 與 R1～R5 按本節切片交付；B1～B6 已裁定並寫回 intents，不把已裁事項列為待決 gate；各版自己的 PR 寫回並放行相關規格 |
| 支援中心第一批（#965） | 0.7.x | 依負責人指示（2026-12-11，[#965](https://github.com/speko-tw/inspect-flow/issues/965)）排入 0.7.x |
| 郵件能力（#1208～#1213、#966）與申請加入選配（#1214） | 郵件底座、email 驗證、密碼重設／變更、邀請及逾期彙整歸 0.7.x；#1214 依負責人 2026-12-24 指示提前歸 0.7.x（目標 v0.7.8） | 依負責人 2026-12-21 指示（[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）與 2026-12-24 指示（[#1214](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8002657842)）；選配申請預設關閉，不代表公開註冊 |
| Docker 試用部署（#758）與客戶伺服器部署上線（#109、#769、#86、#98、#220、#872） | Docker image、Compose、試用安裝說明依負責人指示（2026-10-27，[#758](https://github.com/speko-tw/inspect-flow/issues/758)）歸 0.6.x；客戶伺服器部署與上線依負責人指示（2026-11-29，[#871](https://github.com/speko-tw/inspect-flow/issues/871)）歸 0.7.x；客戶伺服器正式部署與上線範圍見上列 0.7.x 路線圖 | 試用 Docker 安裝見 [安裝說明](../deployment/pilot-install.md) |

規格索引標為「延後」的能力（例如 `external-identity-sync`）排進路線圖前**不**開 Issue，因此不需要 Milestone；決定要做時，再依 [VG-06](#vg-06)（新增系列的條件）或排入 1.0 之後的版本。（依據：負責人決定（2026-09-27））

<a id="vg-09"></a>
**VG-09：Issue 跨多個版本先判斷能否拆分**

Issue 涵蓋多個版本系列時，先判斷能否作為單一工作完成；不能就**應**拆分。無法拆分時暫用「最早需要它的版本」，並**應**列入 audit 由人確認。Milestone 模糊通常代表範圍模糊。

**理由**：硬塞進一個 Milestone 只是把範圍模糊藏起來，而不是解決它。（依據：負責人決定（2026-09-26））

<a id="pr-ownership-table"></a>
### PR 歸屬

| 情況 | 規則 |
|---|---|
| 關閉一個 Issue | **必須**與該 Issue 同一 Milestone；Issue 的 Milestone 在合併前改了，PR **必須**同步 |
| 關閉多個 Issue，同一 Milestone | 用該 Milestone |
| 關閉多個 Issue，跨 Milestone | 先檢查 PR 是否過大；歷史資料無法拆分則依主要交付能力；仍無法判定**不得**猜測，列人工檢查 |

---

## 6. 何時修改本文件

<a id="vg-13"></a>
**VG-13：改規則才改本文件，例行工作不用**

以下情況要修改本文件：改變 MINOR／PATCH 定義、Milestone 與 Release 的關係、`1.0.0` 定義、新增或重新切分主要產品能力階段、Issue／PR Milestone 歸屬規則。單純新增／完成 Issue、發 PATCH、bug fix 不需要修改本文件；變更等級與流程見 [`docs/specs/README.md` 變更等級](../specs/README.md#change)。

**理由**：讓治理規則本身穩定，不因日常工作而頻繁改版。（依據：負責人決定（2026-09-26））

---

## 7. 與其他文件的分工

| 文件 | 負責 |
|---|---|
| 本文件 | 版本、Release 系列、Milestone、Issue／PR 版本歸屬 |
| [`docs/specs/README.md`](../specs/README.md) | Spec、Plan、Task、Phase、Issue／PR 流程；[重大畫面的實作前原型關卡](../specs/README.md#ui-prototype-gate) |
| [`docs/release.md`](../release.md) | 發版前實機試用、發版前檢查、tag 與 Release 步驟 |
| [`AGENTS.md`](../../AGENTS.md) | Agent 操作規則、Git workflow、人的關卡 |

各文件**不得**重複定義彼此的完整規則；其他文件需要使用版本治理時，**應**連結本文件，而不是複製一份規則。

**依據**：負責人決定（2026-09-26）。
