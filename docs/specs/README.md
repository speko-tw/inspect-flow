# 規格文件（Specs）

**這份文件回答**：規格（spec）與計畫（plan）怎麼寫、怎麼對應到 GitHub issue 與 PR，做到一半要改規格時怎麼處理。
**什麼時候讀**：開始一個 Phase 的工作、拆 task、寫 PR，或發現規格需要調整時。

> **用語**：本文的「任務」「計畫」「範本」「狀態」都指開發流程（GitHub task、`plan.md`、文件與 issue 範本、規格文件狀態），不是 [04-glossary.md](../intents/04-glossary.md) 裡的 `Inspection Task`、`Inspection Plan`、`Inspection Template`／`Report Template` 或實體狀態。撰寫 `inspection-planning`、`template-system` 等規格時，領域實體一律寫英文實體名。

## 四層文件

每一層都從上一層已核准的內容推導出來，只引用上一層，不重抄內容。

| 層 | 位置 | 回答什麼 | 誰同意 | 多久會變 |
|---|---|---|---|---|
| 意圖 | [`docs/intents/`](../intents/README.md) | 為什麼這樣設計、哪些規則不能違反、哪些還沒定 | 團隊 | 很少 |
| 規格 | `docs/specs/<slug>/spec.md` | 這塊能力做完是什麼樣子：範圍、需求、介面、驗收條件 | 團隊 | 發現問題才改 |
| 計畫 | `docs/specs/<slug>/plan.md` | 怎麼拆成 task：改哪些檔案、依賴、哪些可並行、風險、怎麼證明做完 | 負責工程師 | 實作中隨時調整 |
| 任務 | GitHub `Task` issue | 這一次要交付哪一小塊 | PR 審查者 | 每天 |

一份規格對應多個任務；一個任務對應一個分支、一個 PR，而且不跨兩份規格。

**規格記在文件，issue 一律是任務**：不為規格另開追蹤 issue。規格的目標、範圍、狀態與被擋議題寫在 `spec.md` 與本檔[規格索引](#index)；issue 只記錄一次要交付的工作。這樣規格的全貌都在版控裡，不會分散在 issue 內文與文件兩處。

## 目錄

```text
docs/specs/
├── README.md              本檔：流程、規格索引、共用檔案規則
├── _templates/
│   ├── spec.md
│   └── plan.md
└── <slug>/                一份規格一個資料夾，開始寫時才建立
    ├── spec.md
    └── plan.md
```

- 資料夾以能力命名（例如 `skeleton`、`template-system`），不放 Phase 編號。Phase 與 Milestone 的對應及能力範圍以[版本路線圖](../intents/06-versioning-and-milestone-governance.md#vg-05)為準；Phase N 對應 Milestone 0.N.x，Phase 5 同時包含 Field UI 與 Admin Dashboard；實際能力分期依路線圖，規格索引列出各規格涵蓋的 Phase。資料夾名稱不必跟著 Phase 改，規格對應關係記在下方索引。
- 共用規格（`api-conventions`、`domain-model`、`state-machines`）也是一般規格，只是會被多份規格引用。

<a id="index"></a>
## 規格索引

索引是全貌規劃，不代表現在就要寫。「被擋議題」裁定前，該規格只能寫到草稿；依[部分凍結](#partial-freeze)確認與門檻無關的實體例外。

| 規格 | Phase | 類型 | 狀態 | 被擋議題 |
|---|---|---|---|---|
| [`skeleton`](skeleton/spec.md) | P1 | 功能 | 已完成 | — |
| [`api-conventions`](api-conventions/spec.md) | 全部 | 共用 | 已凍結 | 無；#968 新增 API-R16、API-AC20（公開端點共用契約，實作隨 `support-center` T1），T9 完成後改回已完成 |
| [`database-foundation`](database-foundation/spec.md) | P1、P3 | 功能 | 已凍結 | 無；範本與最小專案副本 schema 依 `template-system` 凍結，P4 擴充副本欄位及流程；MVP 不設 interval，未來選用功能依 [KD-36](../intents/03-decisions-and-stack.md#kd-36) 另行處理 |
| [`domain-model`](domain-model/spec.md) | P1、P3、P4、P6、P8 | 共用 | 部分凍結 | 凍結範圍含專案相關公司 ProjectCompany／ProjectCompanySet（DOM-R84、DOM-AC83；依 [#917 採 C 裁定](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)定稿，隨本 PR 合併納入），以及既有 User／Company／Role／ProjectMember／Project 與初始化、角色 API，以及 `ProjectZone`、`Inspection Plan`、`Inspection Task`、Task 地點、Task 項目關聯、`Task Requirement Snapshot`（DOM-R56～R58、DOM-AC51～AC53），Plan 選填預定查完日（#778，DOM-R83、DOM-AC82），專案成員數口徑（DOM-R77、DOM-AC76；負責人裁定 #286，2026-10-22），以及固定四角色、三項全域管理權、專案經理保護與專案生命週期（DOM-R19～R22、R59～R70、R75、R92～R93；DOM-AC92～AC96；依 [#1071](https://github.com/speko-tw/inspect-flow/issues/1071) 逐層包含裁定）；本 PR 新增的 DOM-R43、DOM-R94～R95、DOM-AC106～AC107 依 [#1076 負責人裁定](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)，本 PR 合併後納入凍結範圍；原人員模組權限、模組委派、權限組合、建立者角色、外部協作人員與工項類別條目（DOM-R23、R71～R73、R86、R87；DOM-AC17、AC48、AC49、AC55～AC72、AC75）已撤回，保留編號、不再驗收；公司廠商基本資料、聯絡窗口與承接工項純文字 `Company.work_scope`（DOM-R85、R88～R91、DOM-AC84～AC91；負責人指示，#1023 第一階段、#1034，工項類別依 [#1088](https://github.com/speko-tw/inspect-flow/issues/1088) 改為純文字）；ProjectCompany 的讀寫／候選 API 門檻仍待負責人裁定，承接工項為選填（[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/1088#issuecomment-7702731583)，#1111／#1112 已實作）；公司／人員停用與刪除生命週期依 DOM-R10、R75、R93／DOM-AC98～AC105 及 [#1071 刪除裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)已定；一般 CompanyContact 規則維持既定；其餘 Evidence／Result／Report 實體依各自門檻維持草稿，詳見[逐項比對](domain-model/spec.md#projectzone-plan-task-門檻比對)。照片流程與刪除政策已由負責人裁定（#542，2026-10-13 確認），見 [KD-61](../intents/03-decisions-and-stack.md#kd-61)、[KD-62](../intents/03-decisions-and-stack.md#kd-62) |
| [`state-machines`](state-machines/spec.md) | P4、P6、P7、P8 | 共用 | 部分凍結 | Plan／Task 狀態轉換維持原契約；專案結案／封存、恢復、移出及正式銷毀依 STM-R19、DOM-R94～R95 與 report-delivery RPT-R25，於本 PR 合併後凍結；Plan 封存仍為 STM-R16。 |
| [`authentication`](authentication/spec.md) | P2、P3、P4、P7（郵件、申請加入選配） | 功能 | 已凍結 | 登入與停用立即失效依現行契約；專案權限使用單一固定角色逐層包含，另有三種全域管理權，依 [#1071](https://github.com/speko-tw/inspect-flow/issues/1071)；歷史 KD-69 模組權限規則不作現行授權依據；首次登入碼與帳號名稱登入依 [#259](https://github.com/speko-tw/inspect-flow/issues/259)，[AUT-Q7](authentication/spec.md#aut-q7) 已裁定 |
| [`audit-log`](audit-log/spec.md) | P2、P3、P4 | 共用 | 部分凍結 | 管理權、角色、經理轉移與專案生命週期稽核依 ALG-R26；既有事件與歷史資料保留。其餘待決項目依各 Q 列，不阻擋逐切片交付。 |
| `external-identity-sync`（外部身分同步） | 延後 | 功能 | 未開始 | — |
| [`template-system`](template-system/spec.md) | P1、P3、P6 | 功能 | 部分凍結 | 範本讀取、導覽、套用、建議審核及 DOCX 樣板管理依 TPL-R09、[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)；僅封存專案成員範本讀取細節待決（負責人）。 |
| [`inspection-planning`](inspection-planning/spec.md) | P1、P3、P4 | 功能 | 部分凍結 | 候選資格、規劃操作者及查核執行權分離依 IP-R05、R09、R12；Plan／Task 資料與狀態維持既有凍結契約，依 #1071 逐切片實作。 |
| [`field-ui`](field-ui/spec.md) | P1、P3 | 功能 | 部分凍結 | 我的任務與查核入口涵蓋查核人員以上，工程師被指派後可見並完成查核（FUI-AC17）；分頁、排序、草稿安全依既有契約。 |
| [`field-evidence`](field-evidence/spec.md) | P3、P6 | 功能 | 部分凍結 | 有效／歷史照片可見範圍、現場寫入與工程師以上內業編修門檻分開（FEV-R12、R24）；照片雜湊、引用與保留不變式沿用。 |
| [`pilot-install`](pilot-install/spec.md) | P6（自 P9 提前） | 功能 | 草稿 | 無；`pilot-deployment` 的精簡子集，依負責人指示提前至 0.6.x；完整客戶部署 `pilot-deployment` 已依 #871 歸 0.7.x，排在 v0.7.0 之後的小版本，由負責人主導（依 [#884 的 v0.7.0 發版範圍決定](https://github.com/speko-tw/inspect-flow/issues/884)） |
| [`support-center`](support-center/spec.md) | P7 | 功能 | 草稿 | 無；SUP-D1～SUP-D5 為協調者暫定、待負責人確認（見[待釐清](support-center/spec.md#待釐清)）；忘記密碼自助方案屬 [#966](https://github.com/speko-tw/inspect-flow/issues/966)、系統內回報頁屬 [#964](https://github.com/speko-tw/inspect-flow/issues/964)，不擋；公開支援頁、部署設定檔（[KD-77](../intents/03-decisions-and-stack.md#kd-77)）與手冊分批（#971～#978，不限 0.7.x）；第一批隨 v0.7.0 上線（負責人指示，2026-12-11，#965） |
| [`completion-validation`](completion-validation/spec.md) | P3、P7 | 功能 | 部分凍結 | 現場結果與完成權限依查核人員以上角色；完成後更正及改善、內業照片寫入依各自門檻（CMV-R04、R11、R16）。 |
| [`admin-dashboard`](admin-dashboard/spec.md) | P1、P2、P3、P4、P5 | 功能 | 草稿 | 依 [#1089](https://github.com/speko-tw/inspect-flow/issues/1089) 分批：P1 全站導覽與落點、P2 人員／公司與三管理權、P3 專案成員固定角色與經理保護、P4 全部專案及封存／恢復／刪除。登入落點依[#1071 固定優先序裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689)及 ADM-R23／ADM-AC67～AC74 已定；P1 先修範本先於人員與公司，P3 改以固定角色判斷 PM，封存上線時會員專案 API 帶生命週期狀態。ProjectCompany API 門檻依 domain-model 待決，承接工項已裁定為選填；公司／人員刪除依 ADM-R61／ADM-AC75～AC79 已定，由 #1077 在 v0.7.5（P2）承接；一般 CompanyContact 規則不待決。稽核唯讀查詢依 ALG-Q2／ADM-R08 |
| [`ui-design-system`](ui-design-system/spec.md) | P1、P4–P7 | 共用 | 草稿 | 共用導覽名稱、入口及登入落點依 UDS-R19／AC18 與 [#1071 A1–A3](https://github.com/speko-tw/inspect-flow/issues/1071)；低角色隱藏導航不撤回 API 讀取權，入口依既定管理能力。所有登入落點組合依[固定優先序裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7704163689)與 ADM-R23 已定；唯一專案需完整使用中會員集合，深連結與切換帳號保護維持。B3 原型關卡尚未解除 |
| [`report-delivery`](report-delivery/spec.md) | P1、P3、P4、P8 | 功能 | 部分凍結 | main 已由 #903／B7 部分凍結 DOCX 渲染（RPT-AC03／07／15），其餘報告任務仍逐項放行；#1071 的 B1～B4、角色矩陣與逐切片交付依 RPT-R24～R27、AC27～AC28；#1076 新裁定已取代舊封存／刪除門檻，RPT-R25／RPT-AC27 於本 PR 合併後凍結；R3～R4 不等待所有 P4 功能完成。 |
| [`pilot-deployment`](pilot-deployment/spec.md) | P7 | 功能 | 草稿 | [OQ-18](../intents/05-open-questions.md#oq-18)；歸 0.7.x，排在 v0.7.0 之後的小版本（#109 撰寫規格與計畫），不在 v0.7.0 範圍 |
| （尚無專屬規格） | P10 | 功能 | 未開始 | — |

**本 PR 凍結狀態**：依 [#1076 負責人裁定](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)新增的 Project 生命週期條文（DOM-R43、DOM-R94～R95、DOM-AC106～AC107、STM-R19／STM-AC16、RPT-R25／RPT-AC27，以及相應稽核條文）於本 PR 合併後納入各規格凍結範圍；合併前仍屬本 PR 草稿。未來實作需新增 migration。

### 郵件系列規格增量（#1208）

[#1208](https://github.com/speko-tw/inspect-flow/issues/1208) 為同一 PR 的意圖變更＋範圍變更文件工作；新增契約合併前為草稿，PR 合併後僅下表範圍納入實作基準，不改其他實體／議題的凍結門檻，也不代表產品已實作。郵件系列歸 0.7.x，依負責人 2026-12-21 指示；#1214 申請加入依負責人 2026-12-24 指示提前至 0.7.x，見下方「申請加入規格增量」；任務與依賴見 [郵件系列計畫](authentication/plan.md#郵件系列後續實作1208)。

| 規格 | 郵件契約及驗收 |
| --- | --- |
| authentication | AUT-R57～R64、AUT-AC87～AC98；相關 R09、R33～R38、R41、R46 與介面改寫；R63／AC95 已改寫為申請加入選配（見下方 #1214 增量） |
| domain-model | DOM-R96～R98、DOM-AC110～AC112；R04／R14 的 email 及本人上下文邊界 |
| audit-log | ALG-R39～R40、ALG-AC42～AC43；R05／R15／R18／R31 與事件目錄同步 |
| support-center | SUP-R13／R16、SUP-AC14 |
| admin-dashboard | ADM-R86～R88、ADM-AC86～AC89；R15／R56 的邀請及後備分支 |
| pilot-deployment | PDP-R39～R42、PDP-AC35～AC38；R30／R32／R36 的外呼與演練邊界 |
| inspection-planning | IP-R33／IP-AC31 日期說明改引逾期彙整，不宣稱永不通知 |

### 申請加入規格增量（#1214）

[#1214](https://github.com/speko-tw/inspect-flow/issues/1214) 依負責人 2026-12-24 指示（[指示](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8002657842)、[兩種人走兩條路](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003922086)、[公司信箱走公司帳號](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003953379)、[額外欄位當更新資料](https://github.com/speko-tw/inspect-flow/issues/1214#issuecomment-8003972516)）提前至 0.7.x（目標 v0.7.8）；本 PR 只改文件，規格先行、實作接續。公司帳號登入屬 `external-identity-sync`（#1244，另一個 PR），兩份規格互相引用編號、不重複定義；該規格合併前，引用的 EIS 編號為預留。任務與依賴見[申請加入計畫](authentication/plan.md#申請加入後續實作1214)。

| 規格 | 申請加入契約及驗收 |
| --- | --- |
| authentication | AUT-R63 改寫、AUT-R65～R67、R69～R76、R79～R84（R68、R77、R78 退役）、AUT-AC95 改寫與 AUT-AC99～AC107、AC110～AC116（AC108、AC109 退役）、延後與移出清單、威脅分析、AUT-Q8 |
| domain-model | DOM-R99～R101、DOM-AC113～AC115 |
| audit-log | ALG-R41～R43、ALG-AC44～AC46；七種申請加入事件（`join_request.approved` 的 `reason` 含 `already_member`） |
| admin-dashboard | ADM-R89、R91、R92、R94、ADM-AC90～AC95（ADM-R90、R93 延後或移出，ADM-AC96 退役） |
| pilot-deployment | PDP-R43～R45、PDP-AC39～AC41 |

## 狀態

| 狀態 | 意思 | 什麼時候改 |
|---|---|---|
| 未開始 | 只在索引上，還沒有資料夾 | — |
| 草稿 | 正在寫，或被議題擋住 | 撰寫規格的 PR 開出時 |
| 部分凍結 | 標頭「凍結範圍」列出的實體已凍結，其餘仍是草稿；見[部分凍結](#partial-freeze) | 撰寫規格或擴大凍結範圍的 PR 合併時 |
| 已凍結 | 可以據此寫計畫、拆任務的基準；**不是不能改**，改動依[變更規則](#change) | 撰寫規格的 PR 合併時；部分凍結的規格，在最後一批實體凍結的 PR 合併時 |
| 已完成 | 所有任務都已合併，驗收條件都有對應的測試或驗證 | 最後一個任務的 PR 內一併修改；最後一個任務沒有 PR（例如人工步驟）時，另開收尾 task 修改 |
| 已取代 | 被拆分、合併或重寫，內容改由其他規格負責 | 取代它的規格合併時 |

狀態只在 PR 裡改，並同步更新本檔索引。「實作中」不另設狀態；要看某份規格還有哪些任務，搜尋「規格」欄指向它的 issue 即可，例如 `is:issue is:open "docs/specs/skeleton/"`。

<a id="partial-freeze"></a>
### 部分凍結

[開工門檻](../intents/05-open-questions.md#gate)未全部裁定前，規格裡確認與門檻無關的實體得先凍結，其餘維持草稿。理由：開工門檻只擋與它有關的實體，其他實體一併等待只會讓資料表不必要地延後。依據：負責人決定（#46，2026-09-26）；架構基準無對應章節。

1. **確認無關**：逐條比對門檻內每一個 G／OQ 的「為什麼要先決定」與選項原文。只要有一條點名該實體，或字面可能指到它，就算有關，該實體不先凍結。比對結果寫在規格的「資料」段，每個實體一列：比對過哪些議題、結論、理由。理由：誤判無關的代價是凍結後返工資料表，多等一次裁定的代價通常較小（例如 interval 歸屬議題提到的 `Template` 字面有歧義，`Inspection Template` 當時因此延後）。
   - **例外：只用 ID 引用**：議題原文只是用 ID 引用該實體（例如記錄「是哪個人」「是哪個專案」），不會影響該實體本身的欄位，就不算有關。仍須在「資料」段寫明判讀理由，審查時照常檢查。議題可能影響該實體本身的欄位、狀態或規則時，仍算有關，不適用這個例外。先例：[`database-foundation`](database-foundation/spec.md#資料) 對 `User`、`Project` 的判讀。依據：負責人決定（#55，2026-09-26）；架構基準無對應章節。理由：引用端要加的是自己那一側的外鍵欄位，被引用的實體結構不變，凍結後不會因此返工。
2. **規格內標示**：標頭「狀態」寫「部分凍結」，並填寫範本標頭的「凍結範圍」行，列出已凍結的實體與涵蓋它們的需求、驗收條件編號；沒列到的都是草稿。計畫與任務只能涵蓋凍結範圍內的部分。擴大凍結範圍時，在同一份規格的 PR 裡更新這一行與比對結果；全部凍結後改為「已凍結」並刪掉這一行。理由：標示集中在標頭一行，讀規格的人一眼就知道哪些能拆任務。
3. **已凍結的實體被裁定牽動**：依[意圖變更](#change)處理：先改 `docs/intents/`，再改規格，並加一支新的 migration 調整資料表。理由：已凍結的實體可能已經有資料表，改動要留在 migration 鏈裡才能一致地套用到每個環境（見 [PR-03](../intents/02-principles.md#pr-03)）。

## 流程與 GitHub 對應

```mermaid
flowchart TD
  B["task：撰寫 spec.md"] -->|"PR 合併 → 已凍結／部分凍結"| C["task：撰寫 plan.md"]
  C -->|"PR 合併"| D["依 plan 開 task（T1、T2…）"]
  D --> E["每個 task：分支＋PR<br/>PR 標明滿足哪些 AC、規格影響"]
  E -->|"發現要調整"| F{"變更等級"}
  F -->|"計畫調整／規格澄清"| E
  F -->|"負責人直接指示的範圍變更"| E
  F -->|"其他範圍變更／意圖變更"| G["spec-change issue＋PR<br/>合併後再繼續"]
  G --> D
  E -->|"全部合併"| H["規格改為已完成"]
```

1. **撰寫規格**：開一個 `Task` issue，「規格」欄填 `docs/specs/<slug>/spec.md`、「計畫項目」填 `spec`，掛 milestone。規格用 plan mode 或對談整理，只寫「做完長什麼樣子」，不寫怎麼做。
2. **撰寫計畫**：規格凍結後才寫，從規格推導；部分凍結的規格只為凍結範圍寫計畫，「計畫項目」填 `plan`。小規格（例如 `skeleton`）可以和上一步用同一個 task、同一個 PR 完成。
3. **開任務**：依 plan 的 T 編號逐一開 `Task` issue，填寫規格、計畫項目（T 編號）、涵蓋的驗收條件與「依賴」。
4. **實作**：一個任務一個 worktree 與分支，命名見 [AGENTS.md 的 Git 段落](../../AGENTS.md#git)。PR 用範本填寫滿足的 AC 與規格影響，`Closes #<task issue>`。
5. **收尾**：最後一個任務的 PR 把規格改為「已完成」並更新索引；最後一個任務沒有 PR 時，另開收尾 task 修改。

計畫只記「為什麼這樣拆」；進度只看 issue，不回頭在計畫裡打勾。

<a id="ui-prototype-gate"></a>
### 重大畫面的實作前原型關卡

重大新畫面或既有畫面改版，**必須**先由維護者與顧問討論設計方案，以「好用、業界常見、不易犯錯」評選，再提供可點的互動原型與具體試用腳本；**必須**由負責人親手操作並核可，才開始實作。原型與腳本應涵蓋主要任務、錯誤修正與手機操作，讓使用者能在投入程式碼前發現難用處。一般小型文案或欄位修正不屬於重大新畫面或改版；介面共同要求見 [PR-19](../intents/02-principles.md#pr-19)。

理由：v0.3.0 範本頁在實機試用時才暴露誤改與無法儲存問題；先核可原型可在投入實作前修正操作流程。依據：架構基準 §5.3、§6.1–6.2、§31（介面與行動操作）；具體關卡為[負責人指示（2026-10-04，#431）](https://github.com/speko-tw/inspect-flow/issues/431)。發版前的實機試用另見[發布流程](../release.md#步驟)。

### 不屬於任何規格的工作

流程、工具、文件整理這類工作（例如建立本流程的 #3）不產生產品行為，不必寫規格和計畫：直接開 `Task` issue，「規格」欄與 PR 範本的「規格」段都寫 `N/A`。做著做著發現它其實會改變產品行為，就改走規格流程。

<a id="human-gates"></a>
## 自動化與人的關卡

判斷與實作由 agent 自動推進；決定與核准留給人。

**agent 自動做**：挑下一個可開工的任務（依本檔索引與 issue 的「依賴」欄，跳過 `blocked`）→ 讀規格與計畫 → 在自己的 worktree 實作 → 跑驗證、失敗自行修正 → 判斷變更等級 → 依 PR 範本開 PR → 依審查準則自審並在 PR 留言 → PR 合併後更新規格狀態與索引。

**留給人的關卡**：

| 關卡 | 人做什麼 | agent 在等待時 |
|---|---|---|
| 合併 PR | 審查後合併到 `main`（[低風險 PR 試行](#auto-merge-trial)除外）。規格 PR 合併即「凍結」：確認這份規格可以作為拆任務與驗收的基準 | 改做不依賴該 PR 的其他任務，不停下來等 |
| `needs-decision` | 團隊討論範圍變更、意圖變更、OQ／G 裁定 | 在 issue 整理選項與影響；受影響的任務標 `blocked`，改做其他任務。負責人已直接指示的範圍變更不必走這一格，依[變更規則](#change)在當前任務 PR 落地 |
| 破壞性或全域操作 | 核准 force push、刪除、新增 label、repo 設定 | 先詢問，不自行執行 |
| 建立 tag 與 GitHub Release | 依 [發布流程](../release.md) 建立 tag 與 Release | 準備 Release Notes 草稿，貼在 Release 追蹤 issue |

<a id="auto-merge-trial"></a>
### 低風險 PR 自動合併（試行）

依據：負責人決定（2026-12-24，[#1089 留言](https://github.com/speko-tw/inspect-flow/issues/1089#issuecomment-8005240711)）：先試用，不好或有危險再調整。範圍與條件的細節是協調者整理，負責人可推翻。

agent **得**把符合下列全部條件的 PR 加入合併佇列；有任何一項不符或拿不準，就交給負責人合併。

| 項目 | 條件 |
|---|---|
| 只改使用文件 | `docs/user-guide/`、`frontend/src/support/content/`、`demo/README.md` 的文字與圖片 |
| 或只改測試 | `backend/tests/`、前端 `*.test.ts(x)`、`demo/e2e/`；**不得**刪除測試、略過測試、放寬斷言或調高逾時 |
| 審查 | 由作者以外的人審查，未解決的審查對話為 0，PR 上有審查結果留言 |
| 檢查 | 必要檢查全部通過，並包含最新 `main` |

- **一律由負責人合併**：產品程式、migration、權限、對外連線、`docs/intents/`、`docs/specs/`、`docs/deployment/`、`docs/release.md`、`docs/review-guidelines.md`、`AGENTS.md`、CI 與建置設定、相依套件、版號，以及混有上述任何一項的 PR。
- agent 只透過合併佇列，**不得**略過佇列或必要檢查，也不得核准 PR。
- 每次合併後，在下一次回報列出 PR 編號與內容。
- 負責人說停就停。自動合併的 PR 若造成 `main` 檢查失敗或需要還原，立即暫停試行並回報。
- 2027-01-24 前後檢討是否繼續、調整範圍或取消。

人每天只需要看兩處：待審查的 PR，以及 `label:needs-decision` 的 issue。

**閉環前提**：agent 要能自行證明「做完了」，人也要能有效率地審查，因此 `skeleton` 規格**必須**建立：

- CI：每個 PR 跑格式檢查、lint、型別檢查、測試與 build；失敗不得合併。
- 統一的測試指令：本機與 CI 用同一個入口。
- 程式碼格式規範：formatter 與 linter 設定進版控，行寬上限 79 字元（見 [程式品質工具](../intents/03-decisions-and-stack.md#stack-code-quality)）。
- 程式碼審查：有一份審查準則（`docs/review-guidelines.md`）說明查什麼、哪些算必修。agent 開出 PR 後依準則自審並在 PR 留言；人開的 PR 由人或 agent 依同一份準則審查；最後仍由人核准合併。
- `main` 的分支保護：需審查、CI 通過才能合併。

**規範怎麼長出來**：`skeleton` 只放最小可用的格式與審查規則；之後在審查中發現值得固定的規則，由發現的 PR 直接補進準則。會引起爭議或影響既有程式碼的規則（例如換 formatter、改命名慣例），開 issue 標 `needs-decision` 討論。

<a id="change"></a>
## 變更規則（保留彈性）

規格和計畫是**目前最好的理解，不是合約**。做到一半發現更好的做法就改，但改動必須留在 Git 裡，並讓該同意的人看到。

| 等級 | 例子 | 怎麼改 | 誰同意 |
|---|---|---|---|
| **計畫調整** | 拆分或合併任務、改順序、改動的檔案不同、換實作方式 | 在當下任務的 PR 裡更新 `plan.md`，並調整對應的 task issue | 負責工程師 |
| **規格澄清** | 補細節、修措辭、讓 AC 更精確；行為與範圍不變 | 在當下任務的 PR 裡更新 `spec.md`，PR 範本的規格影響填「規格澄清」 | PR 審查者 |
| **範圍變更** | 增刪需求或 AC、改 API 契約、需求移到其他規格 | 先開 `Spec change` issue 與 PR，合併後再改程式碼；受影響的規格一起更新。負責人直接指示的範圍變更依下方例外，得在任務 PR 內落地 | 團隊（例外：負責人） |
| **意圖變更** | 牴觸「必須」原則、新增或修改 KD、裁定 OQ／G | 依 [AGENTS.md](../../AGENTS.md)：先改 `docs/intents/`，再回頭更新受影響的規格 | 團隊 |

- **拿不準等級時，往高一級處理。**
- **負責人直接指示的範圍變更**：負責人（repo 擁有者，範圍變更的裁定人）在實機操作、驗收或審查中直接指示的範圍變更（例如發版前實機操作的回饋），得在同一個任務 PR 內同時更新規格與實作，不另開 `Spec change` PR；這一步的「團隊同意」由負責人的指示代表。條件：
  - 對應 issue 的內文或留言記下負責人的指示：寫明指示日期、要變更的內容，以及「同意在同一個 PR 落地規格與實作」；由 agent 代為記錄時，要引用負責人的原話。
  - 規格「變更紀錄」標「範圍變更（負責人指示，#issue）」，並附**可直達該指示的永久連結**（留言連結或 issue 內文連結）。
  - PR 範本的規格影響填「範圍變更」，附同一連結。

  負責人與 agent 共用同一個 GitHub 帳號時，留言作者無法區分是誰寫的，因此以 issue 內負責人的指示記錄為準；有疑問時，審查者請負責人在該 PR 留言確認。審查者只核對三件事：連結可直達、內容涵蓋本 PR 的變更、規格變更紀錄與 PR 都已標明；符合就不再要求另開規格 PR（RG-M03）。內容不清楚或與指示不符時，回報給負責人確認，不自行放行或擋下。意圖變更不適用這條例外。
- **不默默刪除**：撤回的需求或 AC 保留編號，標「撤回」並附原因與連結；移到其他規格的標「移至 `<slug>`」。編號不重複使用。
- **變更紀錄**：範圍變更以上，在規格末尾「變更紀錄」加一行「改了什麼 — #issue」。細節以 Git 為準，不標版本號。
- **方向整個錯了**：規格退回「草稿」；未開始的任務 issue 以 *not planned* 關閉並說明原因。已合併的程式碼不回滾，由新的計畫處理。
- **拆分或合併規格**：建立新資料夾，舊規格改為「已取代」並指向新規格，同步更新索引。
- **議題被裁定**：這屬於意圖變更。`05-open-questions.md` 更新後，把索引中被它擋住的規格逐一檢查、更新。

<a id="parallel"></a>
## 並行開發

**同一份規格內**：計畫依「改動的檔案」分波。檔案不重疊的任務可以同一波並行；會碰到同一批檔案的任務依序做。

**跨規格**：任務之間的依賴寫在 issue 的「依賴」欄，不看 Phase 編號。例如 `database-foundation` 的 Alembic 初始化只依賴 `skeleton` 的後端骨架，不必等 `skeleton` 的 CI。

**共用檔案規則**：以下檔案全專案只有一份，任何計畫列出改動檔案時都要檢查是否碰到：

| 共用檔案 | 規則 |
|---|---|
| Alembic migration 鏈 | 每個 PR 最多新增一支 migration；後合併的一方先 rebase，並把 `down_revision` 改接到最新 head，不留多個 head；型別只用 SQLAlchemy 內建型別，見 [database-foundation 計畫](database-foundation/plan.md#風險)（#139） |
| lockfile（Python、前端） | 新增或升級套件的 PR 先合併，其他分支再 rebase 並重新產生 lockfile，不手動合併衝突 |
| 共用規格（`api-conventions`、`domain-model`、`state-machines`） | 各規格只改自己負責的段落；新增共用慣例要開獨立任務 |
| 應用程式入口、router 註冊、設定檔 | 每個模組自己一個檔案，入口只加一行註冊 |

<a id="github-taxonomy"></a>
## GitHub 分類

原則：GitHub 已有原生功能的就用原生功能，label 只表達原生功能做不到的「改動範圍」與「例外狀態」。GitHub 上的 label 必須與本節一致。

**原生功能負責的事**：

| 要表達什麼 | 用什麼 |
|---|---|
| 類型 | Issue Type：`Task`＝任務（含撰寫規格、計畫與不屬於規格的工作）、`Bug`＝缺陷。規格本身不開 issue，不使用 `Feature` |
| 屬於哪份規格、哪個 Phase | `Task` 範本的「規格」欄，以及本檔[規格索引](#index) |
| 版本 | Milestone；判斷規則見 [版本與 Milestone 治理](../intents/06-versioning-and-milestone-governance.md)（例如 `0.1.x`） |
| 進度 | open／closed 與關聯的 PR；需要看板時再用 Projects |
| 重複、不做 | 關閉原因：duplicate、not planned |
| 優先順序、工作量 | 組織 issue 欄位 Priority、Effort（見下方[欄位設定](#issue-pr-fields)），不用 label |

**Label（固定 7 個）**：

| Label | 用途 | 規則 |
|---|---|---|
| `area: intents` | `docs/intents/` | 可複選，依實際改動範圍標記 |
| `area: specs` | `docs/specs/` | 同上 |
| `area: backend` | 後端程式碼 | 同上 |
| `area: frontend` | 前端程式碼 | 同上 |
| `area: infra` | CI、Docker、部署、repo 設定與範本 | 同上 |
| `blocked` | 在等 OQ／G 裁定或其他 issue | 內文寫明原因；解除後移除 |
| `needs-decision` | 需要團隊拍板（範圍變更、意圖變更；負責人已直接指示的範圍變更除外，見[變更規則](#change)） | 拍板後移除 |

**範本預設**：

| 範本 | Issue Type | 預設 label |
|---|---|---|
| Task | `Task` | 無（開單者依範圍選 area） |
| Spec change | `Task` | `area: specs`、`needs-decision` |
| Bug | `Bug` | 無（開單者依範圍選 area） |

**新增 label** 只限兩種情況：出現新的程式碼範圍（例如新的頂層目錄），或出現原生功能做不到的例外狀態。新增前先開 issue 說明理由，並在同一個 PR 更新本節。

GitHub Project 的用法見 [`docs/github-project.md`](../github-project.md)。

<a id="issue-pr-fields"></a>
**Issue 與 PR 欄位**：

| 對象 | 欄位 | 規則 |
|---|---|---|
| Issue | Assignee | 指派負責人（目前是 `kavy7884`） |
| Issue | Issue Type | `Task` 或 `Bug`；`gh issue create` 不一定會套用範本的類型，開完要確認，沒有就補上 |
| Issue | area label、Milestone | 依實際改動範圍選 area label；Milestone 依 [版本與 Milestone 治理](../intents/06-versioning-and-milestone-governance.md#issue-ownership-table) 判斷所屬版本系列（例如 `0.1.x`） |
| Issue | Priority、Effort | 一律填寫；`gh issue create` 沒有對應的旗標，要用 GraphQL 設定 |
| PR | Assignee、area label、Milestone | 與它關閉的 issue 相同（見 [版本與 Milestone 治理](../intents/06-versioning-and-milestone-governance.md#pr-ownership-table)） |
| PR | Priority、Effort | 不適用，PR 沒有這兩個欄位 |

Priority、Effort 是組織層級的 issue 欄位，不是 Projects 欄位，不需要 `read:project` scope。以下的 `<I_…>` 是 issue 的 node id（`gh issue view <編號> --json id -q .id`）。

補 Issue Type（開完查 `issueType` 是 `null` 時）：

```bash
gh api graphql -f query='mutation{updateIssue(input:{id:"<I_…>",
  issueTypeId:"<IT_…>"}){issue{issueType{name}}}}'
```

設定 Priority、Effort：

```bash
gh api graphql -f query='mutation{setIssueFieldValue(input:{
  issueId:"<I_…>",issueFields:[
  {fieldId:"IFSS_kgDOAtKknA",singleSelectOptionId:"<Priority 選項>"},
  {fieldId:"IFSS_kgDOAtKknw",singleSelectOptionId:"<Effort 選項>"}
  ]}){clientMutationId}}'
```

| 欄位 | 欄位 id | 選項 id |
|---|---|---|
| Issue Type | — | `Task`＝`IT_kwDOE9-yRc40f_VH`、`Bug`＝`IT_kwDOE9-yRc40f_VI` |
| Priority | `IFSS_kgDOAtKknA` | `Urgent`＝`IFSSO_kgDOBPEBzg`、`High`＝`IFSSO_kgDOBPEBzw`、`Medium`＝`IFSSO_kgDOBPEB0A`、`Low`＝`IFSSO_kgDOBPEB0Q` |
| Effort | `IFSS_kgDOAtKknw` | `High`＝`IFSSO_kgDOBPEB0g`、`Medium`＝`IFSSO_kgDOBPEB0w`、`Low`＝`IFSSO_kgDOBPEB1A` |

id 變動或設定失敗時，重查類型、欄位與選項：

```bash
gh api graphql -f query='{organization(login:"speko-tw"){
  issueTypes(first:10){nodes{id name}}
  issueFields(first:20){nodes{... on IssueFieldSingleSelect{
  id name options{id name}}}}}}'
```

確認某個 issue 的欄位值：

```bash
gh api graphql -f query='{repository(owner:"speko-tw",
  name:"inspect-flow"){issue(number:<編號>){issueType{name}
  assignees(first:5){nodes{login}}
  issueFieldValues(first:10){nodes{
  ... on IssueFieldSingleSelectValue{name
  field{... on IssueFieldSingleSelect{name}}}}}}}}'
```

## 編號

| 對象 | 格式 | 範例 | 說明 |
|---|---|---|---|
| 需求 | `<代碼>-R<nn>` | `SKL-R01` | 代碼是 3 個大寫英文字母，寫在規格標頭，全專案唯一 |
| 驗收條件 | `<代碼>-AC<nn>` | `SKL-AC01` | PR 說明與測試引用這個編號 |
| 任務 | `T<n>` | `T3` | 只在同一份計畫內唯一；對應的 issue 編號寫在 issue 內 |

## 範本

- [`_templates/spec.md`](_templates/spec.md)
- [`_templates/plan.md`](_templates/plan.md)
- GitHub issue 範本：`.github/ISSUE_TEMPLATE/`（Task、Spec change、Bug）
- PR 範本：`.github/pull_request_template.md`
