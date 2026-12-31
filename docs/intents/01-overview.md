# 系統總覽（Overview）

**這份文件回答**：InspectFlow 要解決什麼問題、服務誰、第一階段做到哪裡、整體架構長什麼樣子？
**什麼時候讀**：第一次接觸系統，或規劃功能與確認範圍時。

## 目的

InspectFlow 要避免照片、檢查表與說明分散，造成證據難核對、進度難掌握、報告難產出的問題。來源沒有調查現行流程，本段描述的是系統要解決的風險。系統串起規劃、現場查核、後端完成驗證、儀表板與正式報告（依據：架構基準 §1）。

`InspectFlow` 這個名稱由 `Inspection`（查核）與 `Flow`（流程）組合而成，代表本系統管理的是完整的工程查核流程，而非單純的拍照工具（依據：架構基準 §0.1）。

### 系統定位與使用對象

InspectFlow 是**工程查核系統**，涵蓋施工查驗、材料設備（進料）查驗等（依據：負責人裁定（[#313](https://github.com/speko-tw/inspect-flow/issues/313) 追加裁定第 15～18 題，2026-10-02），見 [KD-51](03-decisions-and-stack.md#kd-51)）。公共工程三級品管中，本系統涵蓋第一級與第二級；私人工程借用公共工程的品管用語。系統不綁定某一級，檢查層級由專案開案時設定的「本公司在這個案子的角色」決定（必填，預設承攬施工方；一個專案只有一種角色），查驗單建立時固定當時的檢查層級（依據：負責人裁定（[#551](https://github.com/speko-tw/inspect-flow/issues/551)、[#559](https://github.com/speko-tw/inspect-flow/issues/559)，2026-10-10），見 [KD-51](03-decisions-and-stack.md#kd-51)）：

| 本公司在專案的角色 | 本公司人員做的檢查 | 報表 | 本系統的位置 |
|---|---|---|---|
| 承攬施工方 | 一級：自主檢查 | 自主檢查表 | 近期以這類案子居多；試營運先用它驗證，報表格式先做自主檢查表。 |
| 監造方 | 二級：抽查（驗），主體包含主辦機關、PCM 與監造單位 | 抽查（驗）紀錄表 | 用同一套範本機制，之後補。 |

MVP 核心是本公司人員自己的查核流程（內業開查驗單、現場查核、拍照、出報表），與層級無關。其他公司的人員以成員身分加入專案：承攬案由主辦機關、PCM 或監造單位的人員進來抽查（驗）；監造案由廠商進來填自主檢查（見 [權限模型](07-permission-model.md)）。報表的層級依查驗單的檢查層級決定，查驗單的類型（進料、施工、測試）與預設系統由檢查表帶入、可在單上修改（[KD-83](03-decisions-and-stack.md#kd-83)）。

檢查時機（施工前、中、後）只記錄在查驗單上並印在報告，不做停留點；缺失登記見 [KD-65](03-decisions-and-stack.md#kd-65)，簽名欄留白、列印後親簽見 [KD-76](03-decisions-and-stack.md#kd-76)。

專案概況與跨專案管理台顯示逾期的查驗單：預定完成日選填，早於今天且仍待填或進行中者算逾期；跨專案管理台另**必須**顯示未設預定完成日者，未填日期不得被視為正常；日期不從專案工期推算，不表示施工進度；逾期郵件以查驗單計、每人每日最多一封彙整、每個專案一段，見 [KD-80](03-decisions-and-stack.md#kd-80)、[KD-74](03-decisions-and-stack.md#kd-74)（依據：[#1302](https://github.com/speko-tw/inspect-flow/issues/1302)）。

`Dashboard` 用來監控；DOCX／PDF 才是正式交付產物，交給使用單位歸檔（依據：架構基準 §20.1、§20.22）。Pilot 還要驗證現場操作、排程、網路、容量、備份與報告產製時間（依據：架構基準 §31）。

### 產品定位：查核工具，不是文件保管系統

InspectFlow 是查核工具，並提供報告與檢查表範本；**不是**文件保管或紀錄保存系統。查核資料與報告的存查責任在使用單位。系統只負責三件事：專案刪除前能完整匯出、防止誤刪，以及留下後果聲明與同意紀錄；並防止已核發的成果被誤刪或改寫（[KD-88](03-decisions-and-stack.md#kd-88)、[KD-89](03-decisions-and-stack.md#kd-89)；依據：[#1302](https://github.com/speko-tw/inspect-flow/issues/1302)）。

**理由**：把保存責任講清楚，才不會讓使用單位誤以為刪除專案後仍可向系統取回資料。

現場流程**應**在手機與平板上容易操作；Pilot 要實測現場裝置與網路（依據：架構基準 §5.3、§13A.13、§31）。

一般帳號採邀請制，由管理者建帳、本人接受邀請設定密碼；支援已驗證信箱的忘記密碼自助重設、變更密碼寄信認證與 email 變更驗證。PDP-R39 off 時使用一次性臨時密碼；待接受邀請期間，管理者也可確認後直接改用，不必等寄送失敗（[負責人指示，2026-12-23](https://github.com/speko-tw/inspect-flow/issues/1212#issuecomment-7974357394)）；所有臨時密碼以現密碼＋新密碼直接完成首次變更，成功後才引導驗證 email（規格設計，非負責人裁定）；首次設定精靈與內建 `admin` 伺服器救援維持原邊界。公開申請加入於 v0.8.0 之後交付，預設關閉，不開放直接註冊（依據：負責人 2026-12-21 指示與 [#1208](https://github.com/speko-tw/inspect-flow/issues/1208) 協調者決定；[KD-79](03-decisions-and-stack.md#kd-79)～[KD-81](03-decisions-and-stack.md#kd-81)）。郵件底座、邀請、驗證、密碼與逾期彙整歸 0.7.x；實際完成狀態以程式碼與 issue 為準。

### 核心價值

架構基準文件列出的核心價值（依據：架構基準 §1）：

1. 降低現場工程師的操作負擔。
2. 統一查核與照片蒐集格式。
3. 讓照片與檢查表建立明確關聯。
4. 讓後台可以即時掌握完成度。
5. 保存可追溯的歷史查核資料。
6. 為未來 PostgreSQL、NAS／MinIO／S3、離線上傳佇列及完整 Offline Sync 與更完整的工程生命週期系統保留演進空間。

## 服務對象

人員加入專案、取得一個角色，就決定能看與能做什麼。管理權分開授予，只處理管理事務，不給專案照片與查核結果；系統管理員例外（依據：負責人 2026-12-13 指示，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)、[KD-78](03-decisions-and-stack.md#kd-78)）。

| 身分或能力 | 職責 |
|---|---|
| 專案查閱人員 | 看專案進度、查驗單、檢查表、成員、範本、目前有效的照片與結果與已核發報告。 |
| 專案查核人員 | 包含查閱能力，並可拍照、填結果、更正及查看歷次紀錄；可處理同專案任何查驗單。 |
| 專案工程師 | 包含查核能力，並可規劃檢查表與位置、開查驗單並派出、內業編修、修改專案資料、套用範本及提出範本建議。 |
| 專案經理 | 包含工程師能力，並可管理成員、交接經理、結案封存與恢復專案、作廢已完成的查驗單，以及依規則刪除專案。畫面顯示為「專案經理（工地經理）」。 |
| 人員管理、跨專案管理、範本管理 | 系統管理員分別授予的管理權，可多項；只處理各自事務，不取得專案內容。 |
| 系統管理員 | 可管理全系統並查看所有專案內容；重設臨時密碼、授予管理權及查看操作紀錄只限此身分。 |

完整邊界見 [權限模型](07-permission-model.md)；用語依 [用詞表](04-glossary.md#terminology)。

### 人員、公司與成員的關係

```mermaid
flowchart LR
  Company["公司"] -.->|可選，最多一家| Person["人員"]
  Person -->|加入專案| Member["成員"]
  Project["專案"] --> Member
  Role["四個固定角色"] -->|每位成員一個| Member
  Person -.->|系統管理員分別授予| Management["三種管理權：管事務，不給內容"]
  Person -.->|全系統例外| Admin["系統管理員"]
```

公司供辨識與提醒，不阻擋加入；新進人員在加入專案或獲管理權前看不到工作資料。加入成員直接生效，每個專案至少保留一位啟用中的專案經理；交接使用「轉移專案經理」（依據：[KD-78](03-decisions-and-stack.md#kd-78)）。

除了系統內部角色之外，正式報告（DOCX／PDF）另有一群**文件收受方**：業主、監造單位、品管、政府標案審查方，以及文件歸檔／管理系統，他們不一定是系統的登入人員，而是報告的閱讀與簽核對象 （依據：架構基準 §20.1、§20.12–20.13）。設計現場與後台流程時，需要區分「誰是系統人員」與「誰只是最終文件的收受者」。

InspectFlow 的管理介面與現場介面共用單一 React application，依路由群組拆分程式碼，且入口與登入落點依帳號有效權限決定；人員畫面不以 `/admin/*` 或 `/field/*` 網址前綴區分（路由方向見 [KD-12](03-decisions-and-stack.md#kd-12) 與 [ADM-R50](../specs/admin-dashboard/spec.md#需求)）。

## 查核生命週期

系統圍繞以下生命週期建構（依據：架構基準 §0.1、§20.1；專案直接開查驗單，不設中間層，見 [KD-82](03-decisions-and-stack.md#kd-82)）：

```mermaid
flowchart LR
  A["Project（專案）"] --> B["Inspection Task（查驗單）"]
  B --> C["Field Inspection（現場查核）"]
  C --> D["Evidence（證據）"]
  D --> E["Completion（完成確認）"]
  E --> F["Dashboard（儀表板）"]
  F --> G["Report（正式報告）"]
```

依據：架構基準 §0.1、§1；[#1302](https://github.com/speko-tw/inspect-flow/issues/1302)

- 生命週期的起點是專案內的查驗單，終點是正式 `Report`，不是 `Dashboard`。
- `Dashboard` 只是監控介面；`Report`（DOCX／PDF）才是對業主、監造與政府機關具有正式意義的產出。
- 圖中混合流程步驟與資料實體；主要名詞見 [04-glossary.md](04-glossary.md)。

## 第一階段（MVP）範圍

第一階段的目標是完成一個完整閉環，不是打造大平台（依據：架構基準 §1）。下列 Phase 1～10 依 Milestone 路線圖與負責人裁定對齊；架構基準 §30 提供 MVP 功能範圍與原開發階段的參考：

- **Phase 1 — Core Foundation（核心基礎）**：Repository 骨架、健康檢查、CI、後端／前端基礎、API 慣例、SQLAlchemy + Alembic + SQLite、`User`、`Company`、`Project` 與共用基礎。
- **Phase 2 — Identity & Access（身分與存取）**：登入 / 登出 / 目前人員、角色、權限與存取檢查。
- **Phase 3 — Template System**：範本庫（獨立於專案、套用即複製、範本不版本化，見 [KD-03](03-decisions-and-stack.md#kd-03)、[KD-47](03-decisions-and-stack.md#kd-47)）、`Template`、`TemplateItem`、`EvidenceRequirement`；範本只存結構、分類固定兩層（[KD-48](03-decisions-and-stack.md#kd-48)）、檢查標準分文字與數值兩種（[KD-52](03-decisions-and-stack.md#kd-52)）。
- **Phase 4 — Inspection Sheets（查驗單規劃）**：`InspectionTask`（查驗單）、需求快照；專案直接開查驗單、不設中間層（[KD-82](03-decisions-and-stack.md#kd-82)）；查驗項目與查驗點由內業事先給定，MVP 不以間距（interval）自動切分查驗單為必要流程（見 [KD-36](03-decisions-and-stack.md#kd-36)）。
- **Phase 5 — Field UI & Admin Dashboard（現場介面與管理後台）**：今日查驗單、查驗單詳情、證據檢查清單、狀態；後台交付原定的今日工作量、完成數、完成率、專案進度、工程師進度、唯讀總覽、管理畫面及 Dashboard 查詢 API。完成數與完成率於 0.5.x 依 Task 狀態計算，0.7.x 完成驗證上線後，同一指標改採伺服器驗證結果（依 [KD-66](03-decisions-and-stack.md#kd-66)）；沒有其他需依證據或伺服器完成驗證才得出的指標。
- **Phase 6 — Evidence（證據）**：拍照、現場編修並確認產生現場版、上傳、內業加工產生內業版（內業之後編修直接更新內業版本身，不另存新版本）、儲存、Evidence 紀錄（見 [KD-32](03-decisions-and-stack.md#kd-32)、[KD-61](03-decisions-and-stack.md#kd-61)）。
- **Phase 7 — Completion Validation、權限改版與報告交付**：必要證據 vs. 已上傳證據的伺服器端驗證；檢查項目結果分符合、不符合、不適用，各結果的必填內容見 [KD-54](03-decisions-and-stack.md#kd-54)。完成驗證上線後，管理後台完成數與完成率改採伺服器驗證結果（依 [KD-66](03-decisions-and-stack.md#kd-66)），不因完成驗證另拆儀表板指標；另依 [KD-74](03-decisions-and-stack.md#kd-74) 顯示查驗單逾期資訊，不碰施工進度，逾期彙整依 [KD-80](03-decisions-and-stack.md#kd-80)；客戶伺服器部署與上線依負責人指示移至 0.7.x（見 [版本路線圖](06-versioning-and-milestone-governance.md#roadmap)）。 權限改版（[KD-78](03-decisions-and-stack.md#kd-78)）與專案報告產生並列近期最優先，依 [負責人指示](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7675303946)。

  報告交付包含 Report View Model、DOCX 範本、DOCX／PDF 與版次資料。MVP **必須**保存報告範本（報告版面）版本、文件編號、版次、產製者與時間、兩種檔案鍵、資料快照與 SHA-256；已核發檔案**不得**覆蓋（依據：架構基準 §20.22、§30 Phase 9）。MVP 簽名欄留白並列印後親筆簽名，角色由樣板決定（[KD-76](03-decisions-and-stack.md#kd-76)；其他簽核流程仍待另行裁定）（依據：架構基準 §15、§20.12）。
- **Phase 8 — 查驗單工作流程與新介面（0.8.x）**：以查驗單為中心的新介面：類型、系統、時機與位置在單上，單張或多位置批次開單、逐項填寫與暫存、缺失登記、報告版次字母與送出次數；站內問題回報於 v0.8.0 提供。v0.8.1 起提供業主線上接受與查驗、成員可見範圍、通知信與簽回檔。監工分工、缺失報告、離線、留白檢查表、範本 Excel 匯入、編號代碼設定、申請加入（[KD-79](03-decisions-and-stack.md#kd-79)）與公司帳號登入，在 0.8.x 系列內、v0.8.0 之後逐版交付（見 [版本路線圖](06-versioning-and-milestone-governance.md#roadmap)）。

- **Phase 9 — 專案退場與稽核保護（0.9.x）**：專案完整匯出、刪除精靈、練習專案與稽核保護（[KD-89](03-decisions-and-stack.md#kd-89)）。客戶伺服器部署與上線已在 0.7.x 落地；Docker 試用部署已提前在 0.6.x（#758）落地：單一 Linux 主機、Docker Compose、持久化儲存；瀏覽器經主機反向代理 HTTPS 連入，代理以 HTTP 轉送同時提供前端與 API 的單一容器（見 [KD-09](03-decisions-and-stack.md#kd-09)）。
- **Phase 10 — Pilot Hardening & Release Readiness（試營運強化與發布整備）**：依試營運回饋修正問題，強化效能、資安與維運，驗證相容性、備份／還原及報告正確性，完成發布整備。

各 Phase 對應哪份規格、目前狀態與被擋議題，見 [docs/specs/README.md 規格索引](../specs/README.md#index)。

Phase N 對應哪個 Milestone、各 Phase 的能力範圍，以[版本路線圖](06-versioning-and-milestone-governance.md#roadmap)為準。

部署策略依負責人指示近期先讓種子使用者上線，並採滾動式更新；分階段上線條件由 [`pilot-deployment`](../specs/pilot-deployment/spec.md#三層上線條件對照) 規格列明。尚未裁定的觀察期及硬門檻待負責人確認；已裁定的升級與備份規則仍依原裁定執行。架構基準 §22A.20 原文已遺失，不作驗收依據；完成條件改以 0.7.x 階段檢查與 `pilot-deployment` 的 D01～D15 依版本驗證（[KD-90](03-decisions-and-stack.md#kd-90)；依據：[負責人 #109 指示（2026-12-13）](https://github.com/speko-tw/inspect-flow/issues/109#issuecomment-7657165343)）。

### MVP 的證據類型邊界

MVP 的佐證**只收照片**；額外文件拍照並以照片註記說明，報告功能（0.7.x）再提供「補充文件」區；文件、量測數值、簽名、影片等類型未來可能擴充，由負責人在有需要時裁定（依據：負責人裁定（[#88 留言](https://github.com/speko-tw/inspect-flow/issues/88#issuecomment-5956040233)，2026-10-02），見 [KD-53](03-decisions-and-stack.md#kd-53)；架構基準 §12.6 暫定的 `PHOTO`／`TEXT` 不採用）。不建立 `TEXT` 類型是規格設計（TPL-Q4，非負責人裁定），見 KD-53。

### 目前的運作前提（屬第一階段基準，非永久限制）

0.6.x 採 Online-first、單一後端 host、SQLite、本機持久化儲存與 Linux／Docker Compose（依據：架構基準 §3、§9、§22.1–22.7）。SQLite 的 WAL 設定是建議，見 [KD-08](03-decisions-and-stack.md#kd-08)；Admin／Field 共用同一個 React 專案，見 [KD-12](03-decisions-and-stack.md#kd-12)。

## 明確排除的非目標（第一階段）

架構基準文件明確指出第一階段**不是**：

- 一套龐大的工程 ERP，也不是一次到位的完整工程生命週期管理平台（依據：架構基準 §1）。
- 文件保管或紀錄保存系統，也不是庫存管理系統：進料單的進貨數量只供統計，不管庫存（[KD-84](03-decisions-and-stack.md#kd-84)、[KD-88](03-decisions-and-stack.md#kd-88)；依據：[#1302](https://github.com/speko-tw/inspect-flow/issues/1302)）。

為避免過度工程化，第一階段明確不做以下項目（依據：架構基準 §34）：

```text
Microservices                    Data Warehouse
Kubernetes                       Elasticsearch
Kafka                            Advanced BI
Redis Cluster                    多區域 HA
GraphQL                          自動 AI 圖像判定
Complex Event Sourcing           複雜 Workflow BPM
Distributed Transaction          完整 Offline Sync Engine
```

清單只限第一階段；未來是否採用，仍要看實際需求（依據：架構基準 §34）。

## 延後但不排除的能力

架構刻意保留以下能力的擴充空間；它們是被排序延後的能力，不是被否決的能力 （依據：架構基準 §35、§1、§10、§22.7、§33）：

```text
離線上傳佇列（0.8.x 系列內、v0.8.0 之後）            缺失報告與進階改善流程
完整 Offline Sync（仍延後）
QR Code 掃描                             Re-inspection（複查）
GPS                                      Approval Workflow（簽核流程）
EXIF 完整解析／保存                       Push Notification
數位簽章 / Electronic Approval            Audit Trail（完整事件記錄）
Voice Note（語音備註）                    WBS 整合
文件上傳                                  Drawing Linkage（圖說關聯）
影片                                      Material / Equipment Linkage
PostgreSQL（取代 SQLite）                 MinIO / S3 / NAS（取代本機儲存）
Corporate SSO                            停留點
                                         串接文件管理系統
```

照片在 0.6.x **得**於壓縮前只讀取拍攝時間，原 EXIF **不得**保存；完整解析與保存 EXIF 仍為延後能力（依據：架構基準 §35；[負責人照片來源裁定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6542925874)）。理由是內業需要辨識照片來源與時間差，只讀拍攝時間即可提供提示，無須提前引入完整 EXIF 能力。

資料庫與儲存體遷移**應**維持 API 契約，見 [KD-08](03-decisions-and-stack.md#kd-08)、[KD-02](03-decisions-and-stack.md#kd-02)（依據：架構基準 §10、§32–33）。

## 架構占位（placeholder）與業務決策的界線

專案欄位（[KD-39](03-decisions-and-stack.md#kd-39)）、人員欄位（[KD-45](03-decisions-and-stack.md#kd-45)、[KD-46](03-decisions-and-stack.md#kd-46)）、地點與工項（[KD-40](03-decisions-and-stack.md#kd-40)、[KD-58](03-decisions-and-stack.md#kd-58)）、查核規則（[KD-36](03-decisions-and-stack.md#kd-36)）與 Result 的三種結果及必填內容（[KD-54](03-decisions-and-stack.md#kd-54)）都已裁定；不符合後的缺失登記依 [KD-65](03-decisions-and-stack.md#kd-65)（不做限期提醒與自動通知，也不依標準值自動判定，嚴重度不阻擋查驗單完成），完整缺失（Defect）管理與更進階的改善流程不在 KD-65 範圍；報表版面與 MVP 範圍依 [KD-76](03-decisions-and-stack.md#kd-76)；仍待決議的是樣板匯入格式與缺圖處理，見 [OQ-07](05-open-questions.md#oq-07)。來源範例不是定案規格；完整清單見 [05-open-questions.md](05-open-questions.md)（依據：架構基準 §0、§12、§38–39）。

## 架構總圖

以下 7 張圖搭配上方的查核生命週期圖，構成本資料夾的完整架構視圖。來源尚未拍板的部分一律用虛線標 「待定」，並指向對應的待決議條目；圖本身不代為裁決。

### 第一版總體架構

```mermaid
flowchart TB
  AdminUI["Admin UI（管理介面）"] -->|HTTPS/REST| API["Backend API"]
  FieldUI["Field Web/PWA（現場）"] -->|HTTPS/REST| API
  API --> DB[("SQLite")]
  API --> Storage["Photo Storage（本機資料夾）"]
```

依據：架構基準 §3

- 前端（Admin、Field）一律經 HTTPS/REST 呼叫 Backend API，不直接碰資料庫或檔案儲存（見 [PR-01](02-principles.md#pr-01)）。
- 第一版資料庫是 SQLite、照片存本機資料夾；兩者的演進路徑見下方「儲存與資料庫演進路徑」。
- Admin 與 Field 共用同一個前端專案，以路由區分並依路由拆分程式碼（見 [KD-12](03-decisions-and-stack.md#kd-12)）。

### Backend 分層與存取邊界

```mermaid
flowchart TB
  Client["Field/Admin 前端"] --> APILayer["API Layer"]
  APILayer --> ServiceLayer["Service Layer（Business Logic）"]
  ServiceLayer --> Persistence["Persistence Layer（SQLAlchemy）"]
  ServiceLayer --> StorageSvc["Storage Service"]
  Persistence --> DB[("SQLite")]
  StorageSvc --> LocalFS["Local Storage"]
  Client -.->|禁止直接存取| DB
  Client -.->|禁止直接存取| LocalFS
```

依據：架構基準 §2.2、§7

- 前端只能打 API Layer；資料庫與檔案儲存一律經 Service → Persistence／Storage，不得繞過（見 [PR-01](02-principles.md#pr-01)、[PR-02](02-principles.md#pr-02)）。
- Service Layer 是唯一放業務邏輯的地方；API Layer 不做「是否完成」這類判斷。
- 後端內部服務（例如 Report Service）走同一條 Service → Persistence／Storage 路徑，不必自我呼叫 API（見 [PR-01](02-principles.md#pr-01)）。

### 檔案與資料庫分離

```mermaid
flowchart LR
  Evidence["Evidence 上傳"] --> DBMeta["Database（metadata：storage_key、SHA-256……）"]
  Evidence --> FileStore["File/Object Storage（實體檔案）"]
  DBMeta -.->|storage_key 指向| FileStore
```

依據：架構基準 §2.3、§13.1–13.3

- 照片實體檔案永遠不進關聯式資料庫；資料庫只存 metadata 與 `storage_key`（見 [PR-02](02-principles.md#pr-02)）。
- `storage_key` 由後端以 Evidence 的 UUID 產生，不用人員原始檔名。
- 具體儲存鍵路徑格式尚未統一，見 [04-glossary.md](04-glossary.md) `storage_key` 條目。

### 報表產製管線

```mermaid
flowchart LR
  DB[("Database")] --> ReportSvc["Report Service"]
  ReportSvc --> RVM["Report View Model"]
  RVM --> Engine["Report Template Engine"]
  Engine --> DOCX["DOCX"]
  Engine --> HTML["HTML Preview"]
  DOCX --> PDF["PDF"]
```

依據：架構基準 §20.2

- 報表資料由後端重新組裝，前端不拼正式文件（見 [PR-06](02-principles.md#pr-06)）。
- DOCX 與 PDF 共用同一份 Report View Model，確保兩種格式內容一致。
- 正式環境採用 LibreOffice Headless 並隨 Docker 部署，隨 0.7.x 報告功能實測、上線前複核（[PDF 轉換](03-decisions-and-stack.md#stack-report-pdf)）。

### 主要實體關係

```mermaid
flowchart TB
  Project["Project（專案）"] --> Task["Inspection Task（查驗單）"]
  Task --> Batch["批次（專案內可管理的清單，選填）"]
  Task --> Zone["位置（ProjectZone，至多一個）"]
  Task --> Snapshot["Task Requirement Snapshot（需求快照）"]
  Snapshot --> SnapshotPoint["檢查項目快照"]
  SnapshotPoint --> Evidence["Evidence（證據）"]
  Project --> ProjectItem["專案檢查表"]
  ProjectItem --> ProjectPoint["檢查項目"]
  ProjectPoint --> ProjectRequirement["Evidence Requirement（證據需求）"]
  Template["Inspection Template（範本庫的範本）"] --> Item["Template Item（範本項目）"]
  Item --> Point["檢查項目"]
  Point --> Requirement["Evidence Requirement（證據需求）"]
  Template -.->|套用即複製，記錄來源名稱與時間| Project
  ProjectRequirement -.->|建立查驗單時產生；派出後固定| Snapshot
```

依據：架構基準 §12；查驗單快照時間點依負責人裁定（#760，2026-10-28）；範本不版本化、套用即複製依負責人裁定（[#78 留言](https://github.com/speko-tw/inspect-flow/issues/78#issuecomment-5956039701)，2026-10-02），見 [KD-03](03-decisions-and-stack.md#kd-03)、[KD-47](03-decisions-and-stack.md#kd-47)

- 範本庫獨立於專案；範本修改時直接覆蓋，沒有 `Template Version`。專案套用範本時複製成自己的檢查表，並記錄來源範本名稱與套用時間，之後範本改動不影響已套用的專案。
- 開 `Inspection Task`（查驗單）時，依所選的一張專案檢查表產生自己的 `Task Requirement Snapshot`；草稿查驗單可隨來源檢查表同步或重建，派出後固定（見 [PR-04](02-principles.md#pr-04)）；檢查表修改後，已完成的查驗單一律不動，未完成的查驗單由使用者選擇是否一起更新（見 [KD-55](03-decisions-and-stack.md#kd-55)）。
- 完成度檢查與報告都應讀 `Task` 自己的 Snapshot，不直接查目前的 `Template Item` / `Evidence Requirement`。
- `Evidence` 隸屬於某個 `Task` 與其 `Task Requirement Snapshot`，可再往上追溯到 `Project`（見 [PR-07](02-principles.md#pr-07)）。

### 儲存與資料庫演進路徑

```mermaid
flowchart LR
  subgraph MVP[第一階段]
    API1["Backend API"] --> SQLiteDB[("SQLite")]
    API1 --> LocalFS["本機檔案儲存"]
  end
  subgraph FUT[未來規模擴大後]
    API2["Backend API"] --> PG[("PostgreSQL")]
    API2 --> ObjStore["MinIO/S3/NAS"]
  end
  SQLiteDB -.->|觸發條件| PG
  LocalFS -.->|觸發條件| ObjStore
```

依據：架構基準 §10、§33

- 兩條演進路徑都設計成不需改變 API contract（見 [PR-02](02-principles.md#pr-02)、 [PR-03](02-principles.md#pr-03)）。
- SQLite → PostgreSQL 的觸發條件見 [03-decisions-and-stack.md](03-decisions-and-stack.md)（[KD-08](03-decisions-and-stack.md#kd-08)）； 本機儲存 → 物件儲存的觸發條件見（[KD-02](03-decisions-and-stack.md#kd-02)）。
- MVP 階段兩者都只由單一 Backend Host 存取，不透過 network filesystem 共用。

### 部署拓撲

```mermaid
flowchart TB
  Client["Client 瀏覽器"] -->|HTTPS| Proxy["主機反向代理（例：Nginx）"]
  Proxy -->|HTTP，主機 127.0.0.1 發布埠| API["單一容器：FastAPI 前端靜態檔與 API"]
  API --> DB[("SQLite")]
  API --> Storage["本機 Storage"]
```

依據：架構基準 §22.5–22.7；[pilot-install](../specs/pilot-install/spec.md)、#758／#759 實作

- 第一階段標準部署單位是 Docker Compose；單一 `python:3.12-slim` image 提供前端與 API，容器內只跑 HTTP。HTTPS、網域與子路徑分流由主機反向代理負責；同一 image 以執行期 `INSPECTFLOW_BASE_PATH` 支援根目錄與子路徑。SQLite 與 Storage 用 persistent volume／bind mount 掛載到 Backend，不是獨立 container（見 [KD-09](03-decisions-and-stack.md#kd-09)）。
- 升級到 PostgreSQL 後，Compose 會多一個 db service；API 對外呼叫路徑不變。
- 部署基準見 [03-decisions-and-stack.md](03-decisions-and-stack.md) （[KD-09](03-decisions-and-stack.md#kd-09)）；環境細節與待決事項見 [OQ-18](05-open-questions.md#oq-18)。

## 相關文件

- 每一張圖背後的規則與理由，見 [02-principles.md](02-principles.md)；決策與技術棧見 [03-decisions-and-stack.md](03-decisions-and-stack.md)。
- 名詞定義見 [04-glossary.md](04-glossary.md)。
- 遇到看似未定案或前後矛盾的地方，先查 [05-open-questions.md](05-open-questions.md)，不要把自己的假設 當成定案。
