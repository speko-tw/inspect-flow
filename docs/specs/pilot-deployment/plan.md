# 正式客戶部署與維運：實作計畫

**規格**：[spec.md](spec.md)

計畫記錄「為什麼這樣拆」。實作中發現更好的拆法就直接更新本檔（屬於「計畫調整」）；進度看 issue，不在這裡打勾。部署主機上的腳本（備份排程、監控、維護頁、還原工具）由部署端維護，不在本計畫的任務裡；本計畫只拆 repo 內要做的東西，以及部署端要拿來對照的文件與實機驗收。

## 現況盤點

以下是 repo 來源快照，不代表正式部署端驗收通過：

- T0 容器硬化與部署順序已有 `compose.yaml`、`scripts/check-compose-config.py`、health/version 程式碼。
- T1 資料報告 CLI 已有 `backend/app/cli/integrity_report.py`；實際執行與部署端比對證據仍待 T9。
- T2 備份 CLI 已有 `backend/app/cli/backup.py` 與 manifest／鎖測試；正式機排程與還原證據待部署端驗收。
- T3 release metadata 已有 `scripts/generate-release-metadata.py`、`release/release.schema.json`、`release/overrides.json` 及 `docs/release.md` 的 `release.json` 契約；正式 Release 實測證據依 AC28～30 補齊。
- T4 maintenance UI 與契約程式碼已有 `frontend/src/maintenance/`；代理實機契約與正式端驗收仍待 T9。
- T1～T4 的既有程式與 CI／文件需依 AC 做差距驗收，不應重做已存在功能；T5～T7 的部署操作文件與三層上線檢查清單仍待本計畫任務落地；部署端專屬工具仍由部署端維護。
- 工作單轉述部署端 2026-12-15 已升級至 v0.7.3 且回報 OK；這不是本次獨立實測或逐項 AC 驗證。

## 郵件系列銜接（#1208）

R1 契約同步：郵件模式只依 [PDP-R39](../pilot-deployment/spec.md#業務郵件底座12081209) 的 off／dry-run／on；登入頁旗標及不真寄提示由既有 profile 的 SUP-R33 白名單提供，不新增公開端點。所有臨時密碼均可直接改密碼後進系統，再驗 email；邀請未接受者可先加入專案；寄送／撤銷稽核在管理者 HTTP 交易，worker 不寫稽核。上述協調者細節為規格設計，非負責人裁定；驗收含 AUT-AC97～AC98。

PDP-R39～R42、PDP-AC35～AC38 由 #1209 承接，共用底座先於各信件用途；先確認乾淨的 dry-run 與還原停寄，再獨立測真實 SMTP，測試證據必須去識別。SQLite／PostgreSQL、TLS 失敗、worker 重啟與還原均需實測。

依賴、Issue-to-AC 對照與共用檔案責任見 [郵件系列後續實作](../authentication/plan.md#郵件系列後續實作1208)。本次只改文件，新增／改寫郵件契約待 [#1208](https://github.com/speko-tw/inspect-flow/issues/1208) 的 PR 合併後作基準，不宣告已實作或已通過畫面原型關卡。

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T0 | **已落地，不開任務**：容器硬化與 CI 靜態檢查、部署順序（migrate → initialize → app）、health／version、Origin 檢查、digest 與 `.env.example` 的做法 | `compose.yaml`、`scripts/check-compose-config.py`、`backend/app/api/v1/health.py`、`backend/app/api/v1/version.py` | — | PDP-AC01、PDP-AC04、PDP-AC05、PDP-AC24、PDP-AC33 | #758、#769、#933 |
| T1 | 唯讀資料報告 CLI：版本、alembic revision、`integrity_check`、`foreign_key_check`、各表筆數、照片數與 bytes、資料庫引用→檔案缺漏與孤兒檔分列、結束碼規則。**不改** `pilot-install.md`：備份驗證與升級步驟改引用此 CLI，由 T5、T6 完成（對 #955 範圍的計畫調整，避免同檔並行） | `backend/app/cli/`（新增，名稱以任務為準）、`backend/tests/cli/` | — | PDP-AC14 | #955 |
| T2 | 不停機線上備份 CLI：SQLite online backup API；互斥鎖（PDP-R22）：共用鎖 helper 放資料 volume，備份持鎖取快照並複製照片，會刪檔的寫入（內業編修、結果更正取代、公司 Logo 更換，以程式碼為準）持共用鎖到 commit 之後；manifest 欄位與 T1 共用，**必填 image 名稱與 sha256 digest**（digest 由部署設定傳入，缺則備份不計有效）；還原在 manifest 缺 digest 時於破壞現有資料前拒絕；排程範例 | `backend/app/cli/`（新增，名稱以任務為準）、`backend/app/storage/`（鎖 helper）、`backend/app/services/evidence_office.py`、`backend/app/services/result_corrections.py`、`backend/app/services/company_profile.py`、`backend/tests/`、`docs/deployment/pilot-install.md`（排程範例） | T1（manifest 欄位共用） | PDP-AC17、PDP-AC18、PDP-AC21（還原拒絕的程式部分）、PDP-AC23 | #947 |
| T3 | 發版產生 `release.json` 並由 CI 驗證結構與一致性；Release Notes 與 `.env.example` 附 digest；發版前檢查加「新增對外呼叫」；公開稽核事件契約清單與變更須進 Release Notes 的規則（清單落點見 spec PDP-Q5） | `.github/workflows/`、`scripts/`（新增產生與驗證腳本）、`docs/release.md`、`deploy/.env.example`；若在 `audit-log` 事件目錄加「公開」欄，另開 spec-change（範圍變更） | — | PDP-AC06、PDP-AC28、PDP-AC29、PDP-AC30、PDP-AC32 | #1032 |
| T4 | 前端消費維護契約：503 `maintenance`、502／504 `upstream_unavailable` 的橫幅、暫停自動送出、依 `Retry-After` 輪詢 `health` 恢復；契約本身以 spec PDP-R15 為準，不另寫第二份 | `frontend/src/`（網路層與全域橫幅）、對應測試 | 本規格 | PDP-AC11 | #1007 |
| T5 | 升級流程文件：隔離區演練（含開／清隔離區步驟與記錄項目）、預設流程 B、必要時流程 A、失敗回滾、維護頁契約、升級驗收清單；把現行 §5 重寫成與 spec 一致 | `docs/deployment/pilot-install.md`（第 5 節與相關排錯） | T1（引用資料報告 CLI，並接手 #955 要求的備份驗證與升級步驟改寫）、T3（引用 `release.json`） | PDP-AC07、PDP-AC08、PDP-AC09、PDP-AC10、PDP-AC12、PDP-AC13 | 待開 task |
| T6 | 備份與還原文件：備份組範圍、RPO／RTO、驗證與 manifest、保留與輪替、既有 backup CLI 的備份程序 | `docs/deployment/pilot-install.md`（第 4 節；還原細節由 T10 接手） | T2、T5（同檔，排在 T5 之後） | PDP-AC15、PDP-AC16、PDP-AC17、PDP-AC19、PDP-AC22 | 待開 task |
| T7 | 監控與上線檢查清單：七類最小監控集、告警 email 欄位與嚴重度規則、憑證與 HSTS 過渡說明、時間同步狀態及已知風險；清單逐項保留 D01～D15，分配到種子上線前、上線後 N 週、1.0 前且每項具責任人、驗證方法、證據狀態、依據與 PDP-R／AC 對照。N 與新增硬門檻待負責人確認；未附證據不得勾為通過 | `docs/deployment/go-live-checklist.md`（新增，暫定檔名）、`deploy/nginx/*.example`（HSTS 註解）、`docs/deployment/pilot-install.md`（上線後檢查清單加一行連結） | T3、T5、T6 | PDP-AC02、PDP-AC03、PDP-AC25、PDP-AC26、PDP-AC27、PDP-AC31、PDP-AC34 | 待開 task |
| T8 | **選配**：官方隔離演練的 Compose override 範例（獨立 project、bind mount、另一組 port 與子網），或讓 volume 名稱可依 project 設定；取決於 spec PDP-Q6 | `deploy/`（新增範例）、`scripts/check-compose-config.py`、`docs/deployment/pilot-install.md`（演練段改引用） | T7（同檔，排在 T7 之後） | 支援 PDP-AC07（不新增 AC） | #934（待裁定是否開 task） |
| T9 | 實機驗收與去識別紀錄（無 PR）：依 spec 逐條在正式機與隔離區驗證；紀錄貼在 #109 留言，不含主機名、網域、IP 或聯絡資料。最後一個任務沒有 PR，所以另開收尾 task 把規格改為「已完成」 | 無（證據貼 issue 留言）；收尾時改 `docs/specs/pilot-deployment/spec.md` 與 `docs/specs/README.md` 索引 | T1～T8、T10 | PDP-AC02、PDP-AC03、PDP-AC07～PDP-AC10、PDP-AC12、PDP-AC13、PDP-AC16、PDP-AC20～PDP-AC22、PDP-AC25、PDP-AC26、PDP-AC31、PDP-AC39 | 待開 task |
| T10 | SQLite 還原 CLI、備份還原到新資料夾與資料複本升級程序：唯讀預檢及明確確認、manifest／逐檔 hash／revision／image／空間／離線檢查、完整 DB/WAL/SHM/uploads 交換與恢復、外部還原紀錄、舊 tar 拒絕、設定檔另存與 hash、strict integrity、DEMO 登入／照片驗收與退回舊資料夾 | `backend/app/cli/restore.py`、`backend/app/main.py`、`backend/app/storage/lock.py`、`backend/tests/cli/`、`backend/tests/storage/`、`docs/deployment/pilot-install.md`、本規格與計畫 | T1、T2、T3 | PDP-AC21、PDP-AC39；並補足 PDP-AC15／20 | #1191 |

- 每個任務一個 PR 就能完成，並能單獨驗收（T9 除外，證據是留言）。
- 每個任務至少對應一條 AC；每條 AC 至少被一個任務涵蓋（PDP-AC01～AC39 全部出現在上表）。
- 跨規格的依賴寫 issue 編號。
- 部署端要做的事（流程 A 的還原工具、監控腳本的 email 推播、維護頁、備份排程）**不開 repo 任務**；它們的驗收證據走 T9。
- 異地備份最新裁定為換站當天手動複製一份完整備份到主機以外並核對完整，正式異地備份排在 0.10.x。T10 不負責傳送，證據尚缺時不得把真實資料放入部署。主機時間同步仍依 PDP-R31 排在 0.10.x。

## 並行分組

依「改動的檔案」與完整依賴分波；同一波內的任務檔案不重疊。**所有改 `docs/deployment/pilot-install.md` 的任務（T2、T5、T6、T7、T8、T10）不得同波，逐一循序**，後續變更先 `git merge origin/main`，每個任務只改自己的段落。

- 第 1 波：T1（`backend/app/cli/`）、T3（`.github/`、`scripts/`、`docs/release.md`、`deploy/.env.example`）、T4（`frontend/`）。三者檔案不重疊，也都不碰 `pilot-install.md`。
- 第 2 波：T2（依 T1；`backend/`、`pilot-install.md` 排程範例）。
- 第 3 波：T5（依 T1、T3；`pilot-install.md` 第 5 節）。
- 第 4 波：T6（依 T2、T5；`pilot-install.md` 第 4 節）。
- 第 5 波：T10（依 T1、T2、T3、T6；`backend/`、spec／plan、`pilot-install.md` 還原及升級段）。
- 第 6 波：T7（依 T3、T5、T6、T10；新增檢查清單、Nginx 範例註解、`pilot-install.md` 加一行連結）。
- 第 7 波：T8（選配，依 T7；`deploy/`、`pilot-install.md` 演練段）。
- 第 8 波：T9（實機驗收，依 T1～T8、T10）。

碰到[共用檔案](../README.md#parallel)的任務：lockfile（T1、T2 預期不新增相依；若有，先合併者先動）、`backend/app/main.py`（預期不動）、`compose.yaml`（T2 若要把 image digest 傳給備份 CLI、T8 若改 volume 名稱才會碰；兩者不同波）。

## 風險

- **本規格是整理，不是裁定**：升級流程與 RPO／RTO 來自負責人 2026-12-08 裁定，告警與 NTP 來自 2026-12-13 裁定，異地備份先決門檻來自 2027-01-01 裁定；其餘（需求措辭、強度、驗收條件）是協調者整理，負責人可推翻。規格 PR 合併才凍結，任務不得在凍結前開工。
- **部署端與 app 端契約漂移**：維護契約（PDP-R15）由代理產生、前端消費，app 端沒有程式能驗證；稽核事件契約（PDP-R34）也是跨界面。降低方式：`release.json` 把公開事件清單列出並由 CI 檢查，T4 的測試用固定 JSON 夾具，T9 實機對照。
- **演練佔用磁碟**：同機隔離區會再還原一份資料複本，加上備份與正式資料，磁碟峰值可能到平常的三倍，並觸發 85% 警告。演練前必須檢查可用空間（PDP-Q3 的建議規則），並記錄峰值。目前資料量很小（資料庫不到 1 MB、照片 0），但照片上線後會變；資料量實測見 PDP-Q2。
- **備份一致性鎖的跨容器行為**：互斥鎖放資料 volume，由 app 與備份 CLI 兩個容器共用，advisory lock 在共用 volume 上是否可靠**非完全確定**；T2 必須有並行測試（備份進行中編修、更正取代、Logo 更換），不可靠時改用資料庫層鎖（需 migration，屬計畫調整）。
- **正式異地備份未完成**：換站當天只有一份手動複製的副本，之後新增的資料只有本機備份，磁碟損壞時可能無法救回；正式異地備份排在 0.10.x，位置待 IT 提供。T10 不做傳送，部署端補足換站當天的副本證據前只能使用 DEMO 資料。
- **流程 A 的還原前閘門不一定抓得到全部寫入**：只看 `created_by`／`updated_by`、`auth_sessions.last_seen_at` 與代理寫入請求來源（PDP-Q7）；新增寫入路徑時要回頭檢查。**非完全確定**。
- **HSTS 與範例衝突**：Nginx 範例預設送一年期 HSTS，與 PDP-R04（正式憑證前不得開）不一致；T7 要在範例加註解說明過渡期並讓開關容易切換，否則自簽期間照抄範例會被瀏覽器記住 HSTS。
- **`pilot-install.md` 的一檔多手**：T2、T5、T6、T7、T8 都改這一份；以「逐一循序（見並行分組）、後續變更先 `git merge origin/main`」處理，每個任務只改自己的段落。
- **並行 PR 的編號衝突**：本規格新增 PDP-R01～R38、PDP-AC01～AC34。其他 PR 若同時搶同一批編號，後合併者改號並同步 PR 說明；以合併時的 `main` 為準。
- **現況會變**：規格的「現況對照」是 2026-12-13 的快照；不要因為現況改變而改規則，現況變了更新對照表即可。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| PDP-AC01 | CI 與本機 `python3 scripts/check-compose-config.py`（預設與 bind 兩種 render），含故意拿掉硬化設定的負向案例。 |
| PDP-AC02 | 實機：另一台 VPN 用戶端經 HTTPS 開啟，檢視 `docker compose logs app` 的來源 IP、發布埠綁定與憑證鏈、上傳上限的兩種 413；證據記在 T9。 |
| PDP-AC03 | 實機：自簽與正式憑證兩階段各抓一次回應標頭；Nginx 範例註解以文件檢視。 |
| PDP-AC04 | `git ls-files \| grep '\.env$'` 為空（`make check-env` 已涵蓋）；主機 `.env` 權限、log 與 health 內容抽查。 |
| PDP-AC05 | 隔離區用空資料庫與會讓 migration 失敗的測試複本各跑一次，對照 `docker compose` 事件時間線與 logs。 |
| PDP-AC06 | 檢視 Release Notes、`.env.example` 與升級紀錄中 `pull` 與 `down` 的先後；CI 比對三處 digest。 |
| PDP-AC07 | 隔離區 `docker compose -p … config` 的掛載清單、正式 volume 建立時間與內容摘要前後比對、演練紀錄（耗時、磁碟峰值）、清除後檢查容器、網路與暫存目錄。 |
| PDP-AC08 | 正式機升級演練紀錄：維護頁回應、鎖互斥、備份在隔離區的還原驗證結果、另存的設定與 digest。 |
| PDP-AC09 | 隔離區：以非測試帳號寫入後走還原前閘門，確認中止與資料未動；再走正常路徑確認基準比對。 |
| PDP-AC10 | 隔離區：用刻意失敗的 migration，確認不重試、無 downgrade、舊 digest 與舊設定啟動後資料與升級前一致。 |
| PDP-AC11 | 對維護模式代理以 curl 驗 503／502／504 的狀態碼、JSON、標頭；T4 的前端測試以同一份 JSON 夾具驗橫幅、暫停與恢復。 |
| PDP-AC12 | 升級後執行資料報告前後比對，加上 `version` 與 revision 對照 `release.json`。 |
| PDP-AC13 | 腳本層：嘗試 `down -v`、中途中斷後重跑、不可逆刪除的雙人確認；證據記在 T9。 |
| PDP-AC14 | `backend/tests/cli/` 的測試：正常、缺檔、孤兒檔三種資料；停機副本的 sha256 前後相同。 |
| PDP-AC15 | 檢視一份實際備份的內容清單與檔案權限。 |
| PDP-AC16 | 試營運：檢視最近備份時間；正式大量使用後：線上備份間隔與一次計時還原演練。 |
| PDP-AC17 | 檢視 manifest 欄位（含 image 名稱與 digest）；移除 digest 後確認不計入有效備份；故意破壞備份確認驗證失敗並不計入；升級前備份在隔離區還原。測試放 `backend/tests/`。 |
| PDP-AC18 | 並行測試：備份進行中同時執行新上傳、內業編修、結果更正取代與公司 Logo 更換，還原後驗資料庫引用的檔案都存在；持鎖期間編修被延後或逾時回 503 且舊檔仍在；多出的檔案只在孤兒清單。 |
| PDP-AC19 | 在測試目錄放超過 14 組備份與一組升級前備份，觸發輪替後檢視結果。 |
| PDP-AC20 | 檢視本機備份風險，以及輸入真實資料前主機外副本與 `SHA256SUMS` 核對的去識別證據；缺任一項不得標通過。 |
| PDP-AC21 | 隔離區：損壞備份與缺 digest 的 manifest 都在刪除現有資料前停止、現有資料不變；正常備份還原後與 manifest 比對；用不同版本啟動時確認走升級演練。 |
| PDP-AC22 | 實機：在維護期間觸發每日備份，檢視鎖、旗標、輪替暫停與清單式刪除。 |
| PDP-AC23 | 測試：備份期間持續打 `health` 與寫入，還原後驗 `integrity_check` 與照片可讀。 |
| PDP-AC24 | 後端既有 health／version 測試；以 curl 驗回應內容；停掉代理後確認容器 healthcheck 仍為健康。 |
| PDP-AC25 | 實機：逐一製造七類異常並檢視偵測與恢復。 |
| PDP-AC26 | 實機：製造警告與嚴重各一次，檢視健康頁 STALE、日誌、email 主旨與內文欄位、6 小時重複規則與「已恢復」信；`git grep` 確認信箱地址不在 repo。 |
| PDP-AC27 | 檢視上線檢查清單的時間同步一項與已知風險註記。 |
| PDP-AC28 | CI：`release.json` 結構驗證與一致性檢查，含故意改錯的負向案例。 |
| PDP-AC29 | 對照 `release.json`、Release Notes 與 `.env.example`。 |
| PDP-AC30 | 檢視公開事件清單文件，並以一個改動事件欄位的演練 PR 確認 Release Notes 與 `release.json` 都有標明。 |
| PDP-AC31 | 實機：交付後依 PDP-R35 清單做免登入驗證；檢查稽核紀錄沒有測試痕跡。 |
| PDP-AC32 | 檢視 `docs/release.md` 的檢查項，以及一次實際發版的檢查紀錄。 |
| PDP-AC33 | 既有 `backend/tests/` 的 AUT-AC83 測試；再用 curl 對有、無代理規則的環境各送請求。 |
| PDP-AC34 | 結構檢查 D01～D15 恰各出現一次且每項只映射到一層；逐列檢視責任人、可重現驗證方法、證據狀態、來源 permalink 與 PDP-R／AC 對照。以原始 DoD 逐列核對，不以清單存在或 v0.7.3 部署端概括回報當作通過證據；無實機證據保持未驗證，N／未裁定硬門檻保持待確認；1.0 只在 VG-07 全部發布條件都有證據並由負責人驗收後通過。文件結構檢查不替代部署端 T9 驗收。 |

## 考慮過但沒採用的做法

- **另設長期 Staging 主機**：負責人 2026-12-08 裁定不設；每次升級在同機隔離區用最新正式備份演練，成本低而且用的是真實資料複本。
- **預設走「還原升級前備份再 migrate」的流程**：已被負責人 2026-12-08 修訂版取代；預設改為功能測試在隔離區、正式機只升級一次，必要時才走流程 A。
- **用 alembic downgrade 當回滾**：不採用；回滾一律是還原升級前備份加舊 digest 與舊設定，避免 downgrade 本身出錯或遺失資料。
- **由 app 業務郵件佇列承擔主機告警**：不採用；PDP-R30 的部署端告警由部署監控腳本獨立寄送。app 的帳號安全與逾期查驗單信依 PDP-R39～R42 實作，測試與演練以 dry-run 及還原柵欄避免外部副作用。
- **在每份備份只存資料庫、照片另外備份**：不採用；只還原其中一邊會讓資料列與檔案對不上（[PR-12](../../intents/02-principles.md#pr-12)）。
- **停用每日備份排程來避開維護時段**：不採用；改用鎖與維護旗標（含逾時）與清單式刪除，避免忘記重新啟用。
- **把部署端腳本放進本 repo**：不採用；腳本含主機專屬設定與操作權限政策，本規格只定 app 端介面與驗收契約。
- **備份一致性：延後清理**（刪檔改為先標記，超過保留期且不在任何進行中備份時才實刪）：不採用為必須。可避免寫入等待，但要新增標記資料（migration）與背景清理工作，並改動所有刪檔路徑的語意；目前備份複製時間短、受影響的寫入少，互斥鎖的成本較小。若實測鎖等待造成使用者可感知的延遲，改採此做法屬計畫調整。
- **備份一致性：先複製照片、後取資料庫快照，再以 manifest 對帳**：不採用為保證機制。先複製後快照時，快照可能引用複製之後才新建的檔（例如內業編修換出的新 key），對帳只能偵測缺檔、不能防止；仍保留對帳（PDP-R21）作為驗證層。
- **「照片只新增與軟刪除」當一致性前提**：不成立（內業編修、結果更正取代、公司 Logo 更換都會刪舊檔），已於 PR #1035 審查中修正。


## 郵件底座預設與責任（#1209）

本節依 PR #1215（`bea0a3b`）PDP-R39～R42 預先實作，合併前保持 draft。

負責人本輪確認：「profile 欄位留後續流程任務；本單只做寄信底座」。
因此 PDP-R39／SUP-R33 的公開衍生 auth 欄位與不真寄提示由後續流程任務銜接，
本單不新增相關旗標，PDP-AC35～38 僅驗收底座適用部分。


- 同程序 thread 每秒巡檢；資料庫條件 UPDATE 領取並提交 lease 後才連 SMTP。
  不共享 Session，不持有 SMTP 網路期間的 DB transaction。
- 預設最多嘗試 3 次（1～10），退避起點 60 秒（1～3600），指數增加。
  預設 900 秒以上的待寄取消（1～86400）。SMTP timeout 10 秒（1～60），
  lease 為 timeout × 10 + 60 秒；逾期 sending 標不確定失敗，不重新領取。
- demo／rehearsal／test 環境強制 dry-run，還原先停 worker 並取消所有未完成信，
  更換寄送世代後再啟動。提供固定 dry-run Compose override，示範啟動腳本
  也覆寫繼承的正式 on。不引入 Redis／Celery。
- 本次只接受測試信用途，不建立 token 或各業務流程；未來用途須獨立加入寄前
  資格與收件者重驗、重新發 token／撤銷舊 token、彙整每日柵欄，不能直接套用
  測試信當作上述流程。SMTP 已可能接收、未收到確認時，不自動重試。
- Admin 測試每帳號每個固定時窗一封，預設時窗 60 秒（1～86400），DB 唯一鍵
  跨程序保證，換收件地址不增加額度。依協調者補充（KD-44），Admin 輸入
  單一測試收件地址，有登入者信箱時預填；內建 admin 無 email 也可使用。
  後端驗證地址，只寫寄送紀錄，日誌遮罩收件者；CLI 維持 `--to`。
- 負責人本輪確認：測試信只記寄送紀錄、不新增稽核事件，頁尾沿用既有開發商品牌。
- `mail_deliveries` 新表預期零筆；新環境欄位與新增 SMTP 外呼同時納入發版契約。


### 逾期彙整信的部署設定（#1213；v0.8.0 起彙整改以查驗單計，設定與冪等鍵不變）

- 新增 `INSPECTFLOW_MAIL_OVERDUE_TIME`（預設 `08:00`）與 `INSPECTFLOW_MAIL_OVERDUE_WEEKDAYS`
  （預設 `1,2,3,4,5`），與其他郵件欄位一起進 Compose、兩份 `.env.example` 與部署檢查；
  非法值阻擋啟動，`off` 不啟動排程。這是規格設計，非負責人裁定。
- 排程與 worker 共用 `mail_deliveries`；用途 `overdue_digest` 以 `user＋臺灣日期` 唯一鍵冪等。
  新表 `mail_generation_fences` 記每個寄送世代第一次排信的日期，當日略過、隔日起才寄；
  還原後依 PDP-R41 更換世代即得到新柵欄。操作步驟見 `docs/deployment/pilot-install.md`。
- 新表預期筆數：`mail_notification_settings` 1、`user_mail_preferences` 0、`mail_generation_fences` 0；
  外呼目錄新增 `mail.overdue_digest`。

### 郵件審查第 1 輪的設計值（#1209）

- 測試信寄前只重驗發起帳號啟用、未刪除且仍為 Admin，不要求該帳號的
  email 等於測試收件者；內建 admin 無 email。未來各用途另定收件重驗。
- Admin API 除每帳號固定時窗外，全系統每 UTC 固定小時最多 20 封；
  20 個全域名額唯一鍵與寄送紀錄同交易占用，回滾不占額度。CLI 不受
  Admin API 限額影響。這是本單規格設計值，不標為負責人裁定。
- `INSPECTFLOW_SMTP_CA_FILE` 選填 PEM CA bundle；未設時用系統信任庫，
  有設時使用指定信任來源並維持憑證與主機名驗證，不接受跳過驗證。
- worker 閒置先唯讀預檢，每 60 秒執行過期清理；領取 UPDATE 仍重驗資格，
  並包含信件年齡限制。關閉最多 join 5 秒，不改 sending lease 的安全處理。
- worker 捕捉一般例外只記類別名並繼續迴圈；失去 lease 時不宣告 sent。
  SMTP 已接受但寫回失敗，維持 sending，lease 逾期記 delivery_unknown，
  不自動再寄。DATA 命令明確 4xx 拒絕可重試，失去確認則不可重試。
- 郵件有 Date、寄件網域 Message-ID，文字與 HTML 皆 quoted-printable，
  不要求 relay 支援 8BITMIME。已驗證收件者直接用於 SMTP envelope。
- CLI 最多輪詢 60 秒至 sent／dry-run／failed／cancelled；其他 worker
  先領走時持續等待。逾時印當前狀態與 timeout、回非零，不冒稱已交付。

- #1191 維護權限補充（協調者判斷，可推翻）：一次性 root 維護容器使用 host PID 與 SYS_PTRACE／DAC_OVERRIDE／CHOWN／FOWNER；正常 app 的 UID/GID999 與 cap_drop ALL 不變。root CLI 必填正常執行身分，新資料及安全 fd 活動鎖交付該身分；原件 archive／rollback metadata 保留。專用 verification TMPDIR 掛載不在來源備份／uploads 內，容量另計，不依賴512MiB tmpfs。Linux root 能力與實機演練沒有證據時仍標 NOT_RUN。

- #1191 mount layout（協調者判斷，可推翻）：還原僅在可rename的host bind共同父目錄操作data/uploads子項。預設named卷保留不動，先還原新隔離bind target再以persistent掛載override切換；root/hostPID/caps只用temporary maintenance override，正常服務硬化不變。CLI preflight以Linux mountinfo拒絕mountroot（含同FSbind）及不可stage的parent。切回原image/config與原named卷是退回方式，不刪卷或混資料。實際mount/UID999/Linuxroot演練沒有證據仍NOT_RUN。
- #1191 驗收範圍縮小（協調者判斷，可推翻）：不演練 v0.7.4 基準加最新 image 的長鏈升級，改驗「目前發布版的基準備份 → 還原到空的新資料夾 → 啟動 → 核對 → 退回舊資料夾」，並支援 v0.8.0 之後的基準；升級改走資料複本流程（`pilot-install.md` 5.1），升級前須先備份並在複本上演練。
- #1191 第 1 輪審查修正（協調者判斷，可推翻）：啟動防護先解析路徑，只在還原記錄存在或排他鎖被持有時拒絕，其餘錯誤只警告；migrate、initialize 同樣檢查，更舊的 image 沒有這層防護，手冊要求 `up` 前先確認沒有未完成的還原。維護用 Compose 檔只對一次性容器加 `apparmor=unconfined` 與 `label=disable`，正式服務不變；首次在目標 Linux 主機使用前須演練（Docker Desktop 測不出這兩層）。

- 規格澄清（#1302，v0.8.0）：逾期信字眼改為逾期查驗單信，部署設定與新表預期筆數不變 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)
