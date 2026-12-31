# 用詞與領域名詞（Glossary）

**這份文件回答**：畫面、手冊與規格該用哪個詞？領域名詞對應哪個系統實體？
**什麼時候讀**：命名新欄位、討論資料模型，或看到「work order」這類非正式用語時，先查這裡再自創新名詞。

畫面、手冊與規格的中文用字以本文件〈用詞表〉為準。領域名詞另保留英文系統實體名（例如 `Inspection Task`、`Evidence`），供查閱資料模型；實際欄位與契約由規格制定，不由名詞表新增。

## 「work order」對照說明

GitHub Issue 上使用的非正式用語 **work order**，在架構基準文件中沒有獨立的實體對應；它實際指的是
**`Inspection Task`（查驗單）**——後台建立、指派給現場工程師執行的最小可執行工作單位 （依據：架構基準 §12.8）。撰寫規格或程式碼時請一律使用 `Inspection Task`，不要另外引入 "work order" 作為系統實體名稱，以免與 `Inspection Task` 產生兩套平行詞彙。

## 開發流程用語對照

[docs/specs/README.md](../specs/README.md) 描述開發流程時使用的「任務」「計畫」「範本」「狀態」，分別指 GitHub 上的開發工作（task）、`plan.md`、文件與 issue 範本、規格文件狀態，與本表的 `Inspection Task`、`Inspection Template`／`Report Template` 及實體狀態無關。規格或程式碼提到領域實體時，一律寫英文實體名。

## 名詞總表

| 中文名稱 | 英文名稱（系統實體名） | 定義 | 關聯 |
|---|---|---|---|
| 專案 | `Project` | 一項工程查核工作所屬的專案；必填欄位為業務編號 `project_code`（可與其他 `Project` 重複，不加資料庫唯一約束）、工程名稱、業主／委託單位、整體工程地點，以及「本公司在這個案子的角色」（承攬施工方或監造方，決定檢查層級與報表種類，見「檢查層級」）（依據：負責人決定，#71，2026-09-28，見 [KD-39](03-decisions-and-stack.md#kd-39)；本公司角色見 [KD-51](03-decisions-and-stack.md#kd-51)；架構基準 §12.2 只給最小佔位欄位）。 | 查驗單與 `Report` 都歸屬於某個 `Project`；專案內管理位置與批次，可依需要選用工項分類（見 [KD-40](03-decisions-and-stack.md#kd-40)、[KD-58](03-decisions-and-stack.md#kd-58)）。 |
| 範本庫 | `template-system` 規格 | 獨立於專案的檢查表範本集合，所有專案都能從中挑項目套用（複製）到自己的檢查表；選用，專案也可從零建立（依據：負責人裁定（[#74 留言](https://github.com/speko-tw/inspect-flow/issues/74#issuecomment-5956038822)，2026-10-02），見 [KD-47](03-decisions-and-stack.md#kd-47)）。 | 由具範本管理權者與系統管理員維護（[KD-49](03-decisions-and-stack.md#kd-49)）；套用後專案那份與範本各自獨立；只存結構，不存現場結果與照片（[KD-48](03-decisions-and-stack.md#kd-48)）。 |
| 檢查表範本 | `Inspection Template` | 範本庫中可套用的一份查核結構（單一檢查表或整個系統）：歸在「工程類別 → 系統」兩層分類下，內含檢查表、檢查項目、檢查標準與照片要求；修改時直接覆蓋，只保留最新內容，不版本化（依據：負責人裁定（[#78 留言](https://github.com/speko-tw/inspect-flow/issues/78#issuecomment-5956039701)，2026-10-02），見 [KD-03](03-decisions-and-stack.md#kd-03)、[KD-48](03-decisions-and-stack.md#kd-48)；架構基準 §12.3「邏輯名稱、底下有版本」的設計不採用）。檢查表範本的單位有兩種：單一檢查表，或整個系統（含其下所有檢查表），套用時也一樣（依據：[負責人裁定（#313，2026-10-02）](https://github.com/speko-tw/inspect-flow/issues/313)，見 [KD-47](03-decisions-and-stack.md#kd-47)）。**檢查表範本不等於報告範本**：前者是範本庫裡用來建立檢查表的結構，後者是正式報告的版面（見「報告範本」）（依據：[負責人確認（#313，2026-10-02）](https://github.com/speko-tw/inspect-flow/issues/313)）。 | 底下直接有 `Template Item`；套用到專案時複製，專案記錄來源檢查表範本名稱與套用時間；與報告範本（`Report Template`）無關，不可混淆。 |
| 套用範本 | `template-system` 規格 | 把範本庫的項目複製成專案自己的檢查表，並記錄來源範本名稱與套用時間；由有權限編輯該專案檢查表的人進行；專案已有同名檢查表時拒絕套用並提示哪些項目已存在，需要第二份時先改名再套用（依據：負責人裁定（[#74 留言](https://github.com/speko-tw/inspect-flow/issues/74#issuecomment-5956038822)，2026-10-02；重複套用見[#313 留言](https://github.com/speko-tw/inspect-flow/issues/313#issuecomment-5974836112)，2026-10-04），見 [KD-47](03-decisions-and-stack.md#kd-47)、[KD-49](03-decisions-and-stack.md#kd-49)）。 | 套用後修改範本，不回頭改動已套用的專案；範本被覆蓋後不保證能回看套用當時的內容。 |
| 工程類別、系統 | `template-system` 規格 | 範本分類先固定的兩層：「工程類別 → 系統」，其下為檢查表；試做，日後調整另開 issue；同一層之下名稱不得重複，不同層可重複，目前只用名稱、不設代號（依據：負責人裁定（[#74 留言](https://github.com/speko-tw/inspect-flow/issues/74#issuecomment-5956038822)，2026-10-02），見 [KD-48](03-decisions-and-stack.md#kd-48)）。 | 專案內是否使用分類與位置仍依 [KD-40](03-decisions-and-stack.md#kd-40) 選用；位置不是分類的子層。 |
| 範本項目 — 檢查表 | `Template Item` | 範本底下的一個檢查表（有 `sequence`、`title`、`instruction`）；由內業事先設定，底下包含一或多個檢查項目，各檢查項目各自判定結果（符合／不符合／不適用，見「查核結果」條目）（依據：架構基準 §12.5；檢查項目的業務語意依負責人決定，#75、#76，2026-09-28，見 [KD-37](03-decisions-and-stack.md#kd-37)、[KD-38](03-decisions-and-stack.md#kd-38)）。檢查項目的資料模型由 `template-system` 規格制定，不在此預先假設。 | 底下掛著一或多個檢查項目，各檢查項目有自己的 `Evidence Requirement`；檢查項目與照片的覆蓋規則見 [KD-38](03-decisions-and-stack.md#kd-38)、[KD-50](03-decisions-and-stack.md#kd-50)；每個檢查項目的檢查標準見「檢查標準」條目。 |
| 證據需求 | `Evidence Requirement` | 某個檢查項目要求提供的一項證據定義，例如「PHOTO / LENGTH / required」，含 `type`、`required`、`min_count`、`max_count`（依據：架構基準 §12.6）。 | 每個檢查項目可掛一或多筆證據需求，是「查核規則即資料」原則（見 [PR-09](02-principles.md#pr-09)）的具體落實；`Inspection Task` 建立時被複製為 `Task Requirement Snapshot`。照片的張數規則（至少 1 張、無上限）見 [KD-50](03-decisions-and-stack.md#kd-50)。 |
| 批次 | `inspection_batches`（查驗單的 `batch_id`） | 專案內可管理的清單：id 與名稱（同專案名稱不重複、可改名）；不帶狀態、日期與封存。查驗單以選填的批次指向它，可依批次篩選（依據：[KD-82](03-decisions-and-stack.md#kd-82)、[#1302](https://github.com/speko-tw/inspect-flow/issues/1302)）。 | 不是計畫層，也不影響查驗單狀態或逾期。 |
| 查驗單 | `Inspection Task` | 專案直接開立的可執行工作單位：一張檢查表加至多一個位置，有分項名稱、類型、系統、時機、預定完成日等欄位，並有建議指派人（依據：[KD-82](03-decisions-and-stack.md#kd-82)、[KD-83](03-decisions-and-stack.md#kd-83)；指派資格見 [KD-78](03-decisions-and-stack.md#kd-78)）。**Issue 上俗稱的「work order」即指此實體**，見上方對照說明。 | 隸屬於某個 `Project`；依 [PR-04](02-principles.md#pr-04)，草稿的需求可同步或重建，派出後快照固定；完成後可作為 `Report` 的資料來源。被指派候選資格自專案查核人員以上，含工程師與經理；建立、派出及調整指派的操作者須專案工程師以上。 |
| 分項名稱 | `name` | 查驗單必填的名稱，說明這張單查的是什麼（依據：[KD-83](03-decisions-and-stack.md#kd-83)）。 | 完成後得更正，原因必填、舊值保留（[KD-42](03-decisions-and-stack.md#kd-42)）。 |
| 類型 | `inspection_type` | 查驗單的種類：進料（`INTAKE`）、施工（`BUILD`）、測試（`TEST`），必填；檢查表只提供預設類型（依據：[KD-83](03-decisions-and-stack.md#kd-83)）。 | 決定報告表頭與專用欄位：進料有進場日、送貨單號、存放位置、進貨數量與單位；測試有介質與測試壓力。 |
| 系統（查驗單上） | 代碼與名稱快照 | 查驗單所屬的系統，單上存代碼與名稱的快照；來源是範本庫的系統加專案用過的值（依據：[KD-83](03-decisions-and-stack.md#kd-83)）。 | 範本庫的「工程類別 → 系統」見「工程類別、系統」。 |
| 時機 | `phase` | 施工前（`BEFORE`）、施工中（`DURING`）、施工後（`AFTER`）；施工預設施工中、測試預設空白、進料不適用；只記錄與列印，不篩選也不擋流程（依據：[KD-83](03-decisions-and-stack.md#kd-83)）。 | 不等於停留點，停留點不做。 |
| 位置 | `ProjectZone` | 專案內集中管理的查驗地點：名稱、選填樓層、種類（`ZONE`、`WHOLE` 跨區／整棟）與停用旗標；一張查驗單至多一個位置，施工必選、進料與測試選填（依據：[KD-58](03-decisions-and-stack.md#kd-58)）。 | 開單時可多選位置，每個位置一張單；位置不是分類的子層。 |
| 草稿（查驗單） | 查驗單狀態 | 查驗單建立後的起始狀態；現場看不到，內業按「派出」後現場才看得到（依據：架構基準 §18；[KD-56](03-decisions-and-stack.md#kd-56)）。 | 未派出的草稿得直接刪除；草稿還沒有結果與照片，不涉及舊結果。 |
| 派出（查驗單） | 查驗單動作 | 內業按「派出」，查驗單離開草稿、現場才看得到；派出必須有指派人，得批次派出（依據：[KD-56](03-decisions-and-stack.md#kd-56)、[KD-82](03-decisions-and-stack.md#kd-82)）。 | 派出後進入「待填」。 |
| 待填 | 查驗單狀態 | 已派出、尚未開始查核的查驗單；只按過「開始」不算有紀錄（依據：[KD-56](03-decisions-and-stack.md#kd-56)、[KD-87](03-decisions-and-stack.md#kd-87)）。 | 逾期判定的對象之一（待填或進行中）。 |
| 作廢（查驗單） | 查驗單動作 | 保留紀錄、不再視為有效的查驗單；必須填原因，得恢復，恢復後回到作廢前的狀態、結果不變。誰能作廢、恢復與刪除依 [KD-87](03-decisions-and-stack.md#kd-87) 的矩陣（依據：[#1302](https://github.com/speko-tw/inspect-flow/issues/1302)）。 | 畫面只用「作廢」，不用「取消」；與「舊結果（標準已變更）」是兩件事。 |
| 恢復（查驗單） | 查驗單動作 | 把已作廢的查驗單恢復到作廢前的狀態，已記錄的照片與結果仍在；恢復不要求原因（依據：[KD-56](03-decisions-and-stack.md#kd-56)、[KD-87](03-decisions-and-stack.md#kd-87)）。 | 已作廢且有紀錄的單不可刪除，只能恢復。 |
| 暫存 | 伺服器端草稿 | 檢查項目尚未填齊時，把已輸入的內容與已選的判定存到伺服器；不算結果，該項目視為未填齊（依據：[KD-85](03-decisions-and-stack.md#kd-85)）。 | 有暫存即視為有紀錄，查驗單不可刪除；填齊並存成結果後清除。 |
| 查驗單需求快照 | `Task Requirement Snapshot`（資料表：`task_requirement_snapshots`） | 開查驗單時依所選的專案檢查表產生需求快照，派出後固定，含來源範本名稱、標準版次與各檢查項目的來源識別（依據：`inspection-sheet`、`domain-model` 規格）。 | 是 [PR-04](02-principles.md#pr-04) 的核心資料結構；草稿查驗單可同步或重建，派出後固定；完成度檢查與報告都應讀這張快照，不直接查目前的範本項目或證據需求；檢查表修改後依 [KD-55](03-decisions-and-stack.md#kd-55) 處理。 |
| 舊結果（標準已變更） | `completion-validation` 規格 | 未完成的查驗單選擇一起更新檢查表、且標準或記錄方式有變的檢查項目經「重新查核」確認後，原本已填的結果、照片與當時標準；不刪除，標示「舊結果（標準已變更）」存檔；被移除檢查項目的結果同樣留為歷史（依據：[KD-55](03-decisions-and-stack.md#kd-55)）。 | 內業人員必須找得到，報告不使用舊結果；已完成的查驗單不產生舊結果；資料不刪除，見 [KD-62](03-decisions-and-stack.md#kd-62)。 |
| 有缺失 | 具體資料表／欄位由 `inspection-sheet` 規格制定 | 查驗單有「不符合」的檢查項目但資料齊全、已完成時，查驗單清單明顯標示的記號；不擋查驗單完成；規格設計定為旗標、不是狀態值（依據：負責人裁定（[#78 留言](https://github.com/speko-tw/inspect-flow/issues/78#issuecomment-5967467998)，2026-10-03）；報告僅對收錄內容呈現，排除不符合項目時不加標示（[#871 留言](https://github.com/speko-tw/inspect-flow/issues/871#issuecomment-7254297543)）；見 [KD-56](03-decisions-and-stack.md#kd-56)、[KD-54](03-decisions-and-stack.md#kd-54)、[KD-72](03-decisions-and-stack.md#kd-72)）。 | 缺失的登記與改善追蹤見「缺失」。 |
| 缺失 | 具體資料表／欄位由 `inspection-sheet` 規格制定 | 已完成的查驗單上，針對不符合的一處登記的一筆紀錄；一個檢查項目可有多筆；改善紀錄只增不改，「已改善」須有說明與至少一張照片；處置方式選填單選（依據：[KD-65](03-decisions-and-stack.md#kd-65)）。 | 不做限期提醒與自動通知，也不依標準值自動判定（[KD-65](03-decisions-and-stack.md#kd-65)）。 |
| 待核發 | `Report` 狀態 | DOCX／PDF 已成功產製、尚未由有權限者核發的預覽版本；可下載與列印，版次旁有 PREVIEW 標記且每頁有預覽浮水印（依據：負責人裁定 [#94](https://github.com/speko-tw/inspect-flow/issues/94#issuecomment-7267531825)，見 [KD-75](03-decisions-and-stack.md#kd-75)）。 | 核發後成為正式交付版本；核發前來源資料異動時標示過期並重新產製，草稿引用不鎖照片。 |
| 預覽版 | `Report` 產製物 | 待核發狀態下的 DOCX 與 PDF；不可視為已核發文件，兩種格式共用同一次產製快照（依據：KD-75；欄位由 `report-delivery` 規格定義，資料模型由該規格制定）。 | 版次旁標示「（預覽）／PREVIEW」，每頁加淡斜向預覽浮水印；核發後移除。 |
| 報告範本 | `Report Template` | 版本化的 DOCX 報告版面與欄位對應；系統資料由欄位鍵帶入，不等於檢查表範本 `Inspection Template`（依據：KD-05、KD-41、KD-76）。 | 版本固定於產製的 Report；MVP 提供通用自主檢查表樣板。 |
| 已被新版取代 | 具體資料表／欄位由 `report-delivery` 規格制定 | 已核發的報告有錯、出新版取代後，舊版的標示；舊版保留、不覆蓋、不刪除；與原 §20.6 列舉的 `SUPERSEDED` 是否為同一狀態，裁定沒有說明（依據：負責人裁定（[#94 留言](https://github.com/speko-tw/inspect-flow/issues/94#issuecomment-5967468330)，2026-10-03）；見 [KD-57](03-decisions-and-stack.md#kd-57)）。 | 與「版次」（`revision`）、[PR-06](02-principles.md#pr-06) 對應；核發不需送審。 |
| 證據 | `Evidence` | 現場工程師針對某個 `Task Requirement Snapshot` 提交的一筆記錄（依據：架構基準 §12.10）；MVP 佐證只收照片，不建立 `TEXT` 類型（規格設計，非負責人裁定，見 [KD-53](03-decisions-and-stack.md#kd-53)）。 | 屬於某個 `Inspection Task` 與某個 `Task Requirement Snapshot`；照片類型依「現場版」「內業版」兩階段保存（見下方條目，依負責人決定 #90～#92，2026-09-28），日後新增的其他佐證類型不適用此兩階段模型。 |
| 現場版 | 具體資料表／欄位由 `field-evidence` 規格制定 | 現場人員拍照、編修並確認後保存的照片版本，是每筆證據照片的第一個保存版本（依據：負責人決定，#90～#92，2026-09-28，見 [KD-32](03-decisions-and-stack.md#kd-32)）；不另外保存拍攝原圖或編輯中間版本。 | 由現場人員產生並傳送至內業；內業系統據此加工產生內業版。 |
| 內業版 | 具體資料表／欄位由 `field-evidence` 規格制定 | 內業系統取得現場版、套用內業影像參數並依每張圖層設定合成後保存的照片版本；圖層關閉仍保存內業版，照片內容等同套用影像參數的結果；內業人員之後得再編修；正式報表一律使用內業版（依據：負責人決定，#90～#92，2026-09-28，見 [KD-32](03-decisions-and-stack.md#kd-32)、[KD-34](03-decisions-and-stack.md#kd-34)、[KD-35](03-decisions-and-stack.md#kd-35)）。 | 由現場版加工衍生；是報表產製的唯一圖片來源（見 [PR-07](02-principles.md#pr-07) 端到端可追溯性）；內業版依圖層設定把工程名稱、檢驗項目、檢驗位置、檢驗人員與檢驗時間合成至照片內，關閉時不加標示；極小照片依 field-evidence 的容納規則保存但暫不合成；下載與報告使用保存的內業版，讀取時不另行合成；檢驗人員取上傳者身分快照，檢驗時間優先取拍攝時間、沒有拍攝時間時取伺服器上傳時間並標「上傳時間」，到分鐘，承攬與監造同欄（[#588 修正裁定](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6231300749)；時間來源依 [#1151](https://github.com/speko-tw/inspect-flow/issues/1151) 負責人試用回饋（2026-12-17）更新；版面、前三欄覆寫及姓名／時間鎖定由 field-evidence 定義；圖層依 [#795 裁定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540663667)及[本輪審查決定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6541659296)）；現場版不加標示。 |
| 照片註記 | 具體資料表／欄位由 `field-evidence` 規格制定 | 現場工程師為照片加的文字註記；也用來說明拍照留存的補充文件（例如出廠證明）；查核資料保留註記，報告是否收錄由出報告者決定（補充文件照片與註記依據：負責人裁定（[#75 留言](https://github.com/speko-tw/inspect-flow/issues/75#issuecomment-5956039268)）；收錄裁定：負責人裁定（[#871 留言](https://github.com/speko-tw/inspect-flow/issues/871#issuecomment-7254297543)），見 [KD-50](03-decisions-and-stack.md#kd-50)、[KD-72](03-decisions-and-stack.md#kd-72)）。 | 與 [KD-64](03-decisions-and-stack.md#kd-64) 不提供的「在照片上畫標註」是兩件事；註記是文字，不改動照片本身。 |
| 總覽照片 | 具體資料表／欄位由 `field-evidence` 規格制定 | 檢查表的選拍照片，可多張，不計入各檢查項目最低覆蓋（依據：負責人裁定（[#75 留言](https://github.com/speko-tw/inspect-flow/issues/75#issuecomment-5956039268)，2026-10-02），見 [KD-38](03-decisions-and-stack.md#kd-38)、[KD-50](03-decisions-and-stack.md#kd-50)）。 | 出報告者決定是否收錄；收錄的總覽照片依 [KD-38](03-decisions-and-stack.md#kd-38)、[KD-50](03-decisions-and-stack.md#kd-50) 排在該檢查表最前面。每張同樣可加照片註記（[KD-72](03-decisions-and-stack.md#kd-72)）。 |
| 檢查標準 | 具體資料表／欄位由 `template-system` 規格制定 | 每個檢查項目可選「文字標準」（按計畫書原文記錄、系統不解析）或「數值標準」（標準值、條件 `≤`／`≥`／`<`／`>`／`＝`／範圍、單位、容許誤差；條件為範圍時有兩種形式，內業擇一：下限與上限的區間形式，或標準值 ± 容許誤差的形式）；範本先定義這兩種欄位，實測值由現場填寫，系統不依標準值自動判定（[KD-37](03-decisions-and-stack.md#kd-37)、[KD-65](03-decisions-and-stack.md#kd-65)）（依據：負責人決定（#76，2026-09-28）、負責人裁定（[#313](https://github.com/speko-tw/inspect-flow/issues/313) 追加裁定，2026-10-02；範圍條件的兩種形式見[#313 留言](https://github.com/speko-tw/inspect-flow/issues/313#issuecomment-5974836112)，2026-10-04），見 [KD-37](03-decisions-and-stack.md#kd-37)、[KD-52](03-decisions-and-stack.md#kd-52)）。 | 屬範本結構的一部分（[KD-48](03-decisions-and-stack.md#kd-48)）；與現場填的實測值、符合／不符合／不適用的結果是不同東西。 |
| 查驗單紀錄 | `inspection-sheet` 規格 | 已完成的查驗單及其內容構成一筆紀錄；已完成的紀錄可供報告選取，未完成者可見但不可選；整張單預設收錄，檢查項目與照片可再個別選取，選擇只影響報告、不改變查核資料（依據：負責人裁定（[#871 留言](https://github.com/speko-tw/inspect-flow/issues/871#issuecomment-7254297543)）；以查驗單為單位見 [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)）。 | 一張單可收錄於多份報告，重複收錄只提醒不擋（[KD-72](03-decisions-and-stack.md#kd-72)）。 |
| 查核結果 | `completion-validation` 規格 | 現場人員對每個檢查項目選的結果，三種：符合、不符合、不適用（N/A）；不得只替整個檢查表選一個，也不得預設符合；系統不自動判定。選「不符合」必須選嚴重度並填註解；檢查項目設有實測欄位時，必須全部填寫才能選符合或不符合（依據：負責人決定（#76，2026-09-28）、負責人裁定（[#76 留言](https://github.com/speko-tw/inspect-flow/issues/76#issuecomment-5965076758)，2026-10-03），見 [KD-37](03-decisions-and-stack.md#kd-37)、[KD-54](03-decisions-and-stack.md#kd-54)）。 | 對應來源文件的 `Result`、PASS／FAIL／N/A 措辭；介面與文件用中文「符合／不符合／不適用」。不符合後以缺失登記追蹤（[KD-65](03-decisions-and-stack.md#kd-65)）；不做限期提醒與自動通知，也不依標準值自動判定（[KD-65](03-decisions-and-stack.md#kd-65)）。 |
| 不適用 | 具體資料表／欄位由 `completion-validation` 規格制定 | 檢查項目的第三種結果（N/A），分兩種：`NONE` 無此項目（原因選填，可一次標多項）、`CANNOT_MEASURE` 應查但無法量測（原因必填）；照片選填（依據：[KD-54](03-decisions-and-stack.md#kd-54)、[#1302](https://github.com/speko-tw/inspect-flow/issues/1302)）。 | 設有實測欄位但量不到時，不能選符合或不符合，改選「應查但無法量測」並寫原因；標為不適用的檢查項目不要求照片覆蓋。 |
| 嚴重度 | 具體資料表／欄位由 `completion-validation` 規格制定 | 檢查項目選「不符合」時**必須**選的等級：輕微、一般、嚴重；同時必須填註解說明問題（依據：負責人裁定（[#76 留言](https://github.com/speko-tw/inspect-flow/issues/76#issuecomment-5965076758)，2026-10-03），見 [KD-54](03-decisions-and-stack.md#kd-54)）。 | 嚴重度不阻擋查驗單完成（[KD-65](03-decisions-and-stack.md#kd-65)），報告結果與嚴重度依 [KD-72](03-decisions-and-stack.md#kd-72)；不符合後以缺失登記追蹤（[KD-65](03-decisions-and-stack.md#kd-65)），不做限期提醒與自動通知（[KD-65](03-decisions-and-stack.md#kd-65)）。 |
| 實測欄位 | 具體資料表／欄位由 `completion-validation` 規格制定 | 檢查項目上要現場填寫的實際量測或記錄欄位（例如長、寬、高）；欄位與型別由內業事先設定，型別有三種：數字（必須設單位，只接受數字）、文字（自由填寫）、日期時間；欄位得標示為選填，未標示選填者必須全部填寫才能選符合或不符合（依據：負責人決定（#76，2026-09-28）、負責人裁定（[#76 留言](https://github.com/speko-tw/inspect-flow/issues/76#issuecomment-5965076758)，2026-10-03）；日期時間與選填見 [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)，見 [KD-37](03-decisions-and-stack.md#kd-37)、[KD-54](03-decisions-and-stack.md#kd-54)）。 | 與「檢查標準」（內業設定的要求）是不同東西；檢查項目設有數值標準時，實測欄位的單位必須與數值標準單位相同（[KD-54](03-decisions-and-stack.md#kd-54)）。 |
| 儲存鍵 | `storage_key` | 後端以 Evidence／檔案的 UUID 產生、指向實際檔案儲存位置的物件定位符（依據：架構基準 §13.1–13.2）；現場版與內業版各自有自己的 `storage_key`（見「現場版」「內業版」條目）；具體路徑格式尚未定案。 | 只是「檔案在哪」的內部定位符，**不是**授權憑證，也不是原始檔名或業務編號；系統不存原圖，只存現場版與內業版（[KD-32](03-decisions-and-stack.md#kd-32)）；路徑格式本身仍待技術規格定案。 |
| 原始檔名 | `original_filename` | 使用者裝置上傳照片時的原始檔名（例如 `IMG_1234.jpg`），僅作為附帶 metadata 保存，不作為識別依據（依據：架構基準 §13.2）。 | 與 `storage_key` 是兩個不同欄位，不可混用。 |
| 業務編號 | 例如 `project_code`、`employee_no`、`document_no` | 給人看、可讀的業務識別碼，與系統內部的 `UUID` 是兩件不同的事（依據：架構基準 §11）。 | 一個實體（如 `Project`）同時擁有內部 `UUID` 與對外業務編號；兩者用途不可互相取代。 |
| SHA-256 | `sha256` / `content_sha256` | 檔案或文件內容的雜湊值，用於完整性檢查、重複檔案偵測、備份驗證與歷史追蹤，**不用於**授權判斷（依據：架構基準 §13.3、§20.14）。 | 出現在 `Evidence`（現場版、內業版）、`Report` 等多處實體上。 |
| 報告 | `Report` | 一份依出報告者所選查驗單紀錄與內容產生的正式、持久化文件；有文件編號、版次與產生當下的資料快照（依據：負責人裁定（[#871 留言](https://github.com/speko-tw/inspect-flow/issues/871#issuecomment-7254297543)），見 [KD-72](03-decisions-and-stack.md#kd-72)）。 | 一次勾選產生一份文件；同一張查驗單可收錄於多份報告；其各版為不同 Report 實體（[PR-06](02-principles.md#pr-06)、[KD-57](03-decisions-and-stack.md#kd-57)）。 |
| 報告範本 | `Report Template` | 報告模組中的版面與欄位對應設定；公司、使用者、專案、業主及查核內容由系統資料帶入報告表單（依據：負責人裁定（[#871 留言](https://github.com/speko-tw/inspect-flow/issues/871#issuecomment-7254297543)），見 [KD-72](03-decisions-and-stack.md#kd-72)）。**報告範本不等於檢查表範本**：前者控制正式報告呈現，不用來建立檢查表；報告模組獨立於查驗流程（[KD-41](03-decisions-and-stack.md#kd-41)）。 | 版本與快照規則維持原設計（[#313](https://github.com/speko-tw/inspect-flow/issues/313)；見 [PR-06](02-principles.md#pr-06)）；具體欄位與版面由報告規格制定。 |
| 報告範本版本 | `Report Template Version` | `Report Template` 在特定時間點的固定版面／樣板檔案版本（依據：架構基準 §20.5）。 | 每一份 `Report` 都必須記錄自己使用的是哪一個 `Report Template Version`，確保舊文件不因樣板更新而被重新解釋；版本與快照規則維持原設計（#313）。 |
| 報告資料快照 | `Data Snapshot`（`data_snapshot_json`） | 產生 `Report` 當下，把所用到的核心查核資料固定下來的紀錄；即使之後現場資料變動，已核發的版次也不受影響（依據：架構基準 §20.7）。 | 是 [PR-06](02-principles.md#pr-06)（報告即快照實體）的核心資料結構。 |
| Report View Model | `Report View Model` | Report Service 從資料庫組裝出的渲染資料模型，介於原始資料與 DOCX／HTML 輸出之間（依據：架構基準 §20.2、§20.21）。 | 分別供 DOCX Template Engine 與 HTML Preview 使用；收錄哪些查核資料依 [KD-72](03-decisions-and-stack.md#kd-72)，草稿快照邊界依 `report-delivery` RPT-R12 規格設計。 |
| 文件編號 | `document_no` | 正式文件的對外編號（例如 `IF-P001-MEP-INS-00023`），命名規則抽象為「Document Number Policy」，具體規則待定（依據：架構基準 §20.8）。 | 與版次字母、送出次數搭配識別同一份文件；編號與版次規則見 [KD-72](03-decisions-and-stack.md#kd-72)、[KD-57](03-decisions-and-stack.md#kd-57)、[KD-86](03-decisions-and-stack.md#kd-86)；格式由報告規格制定。 |
| 版次（字母） | 報告的對外版次，A、B、C…… | 只有登記「業主高層退回紙本」後，新版才進下一個字母；其他任何更正與重送都維持同一字母（依據：[KD-86](03-decisions-and-stack.md#kd-86)）。內部 `revision` 保留作流水序，不對外顯示。 | 對外版次欄只寫字母；不覆蓋已核發檔，見 [PR-06](02-principles.md#pr-06)。 |
| 送出次數 | 報告的對外次數 | 同一系列、同一字母中已登記送出的份數加一；產製時算出、核發時重驗、核發後固定；印在頁尾與檔名（`{編號}_{字母}_第N次送出`）（依據：[KD-86](03-decisions-and-stack.md#kd-86)）。 | 登記送出、業主接受或不接受、紙本退回是紀錄事件，不是報告狀態，由專案經理登記，不擋流程。 |
| 稽核紀錄 | `audit_logs`（既有資料表；事件範圍與形狀見 [`audit-log` 規格](../specs/audit-log/spec.md)） | 記錄「誰、何時、對哪個 entity、做了什麼、修改前後內容」的完整事件記錄，MVP 不強制要求完整事件溯源，但重要資料至少要有 `created_at`／`created_by` 等欄位（依據：架構基準 §19）。 | 與 [PR-08](02-principles.md#pr-08)（最低限度稽核）對應；是 §35 列出「延後但不排除」的完整能力之一。 |
| 公司 | `Company` | 人員可選擇連結的組織，基本欄位為名稱與啟用狀態，另可選填報告用公司資料（含統一編號）、Logo 及承接工項純文字 `work_scope`（#1088）（[負責人指示 #873](https://github.com/speko-tw/inspect-flow/issues/873)；報告用公司資料依[追加裁定](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264660671)，統一編號選填依[裁定](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264571526)；domain-model DOM-R80～R82）；名稱不能重複（去前後空白、不分大小寫，含已停用及已刪除的公司）（依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29），見 [KD-23](03-decisions-and-stack.md#kd-23)）。 | 一個 `User` 最多連結一個 `Company`，也可以不連結；本系統帳號可隨時修改，外部帳號以外部來源為準、不能在系統內修改；有獨立營業登記的分公司、子公司都算獨立的 `Company`，彼此沒有階層。公司承接工項為純文字，可輸入、修改與清空；不另設工項清單或頁面、不連結範本工程類別、不提供依工項篩選廠商（#1088）。停用可恢復，不能被新專案／新人員選用，既有專案顯示「（已停用）」。刪除須先停用、旗下無人員；曾被引用則永久退場，保留歷史識別與報告所需資料、清除聯絡窗口，既有專案顯示「（已刪除）」且後續報告仍可帶入；從未引用才實體刪除。名稱與廠商代碼不釋放，新增同名提示；依 [公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)。 |
| 使用單位 | （無實體；部署設定檔 `[identity]`） | 付費使用、部署這套系統的公司；文件與設定檔一律用「使用單位」，不用「業主」，因為「業主」在專案裡指工程的業主（`Project` 的業主／委託單位、DOM-R80 的「業主、承包商」）。使用單位自己的背景資訊放部署設定檔，不放資料庫（依據：[KD-77](03-decisions-and-stack.md#kd-77)；詞義衝突為協調者決定，非負責人裁定）。 | 與 `Company` 不同層：`Company` 是專案裡的公司，存資料庫（[KD-73](03-decisions-and-stack.md#kd-73)）；使用單位在系統裡沒有對應資料列。 |
| 部署設定檔 | `inspectflow.toml`（路徑由 `INSPECTFLOW_DEPLOYMENT_CONFIG` 指定） | 部署時唯讀掛載的 TOML 檔，放使用單位的顯示名稱、部署 Logo、環境標籤、現場代號與支援窗口；內容一律視為公開，不放機密（依據：[KD-77](03-decisions-and-stack.md#kd-77)；欄位與降級行為見 `support-center` 規格）。 | 換一份設定檔就換一個使用單位；改了要重啟才生效；錯誤時降級不拒絕啟動。 |
| 帳號名稱 | `User.username` | 人員登入用的名稱，3～32 字元、英文字母開頭、只能用英文字母、數字與 `.`、`_`、`-`；不分大小寫、存成小寫；保留字為 `admin`、`system`、`root`（依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29），見 [KD-45](03-decisions-and-stack.md#kd-45)）。欄位名稱是建議的識別字，以 `domain-model` 規格為準。 | 與 email 都能登入，輸入含 `@` 視為 email、否則視為帳號名稱；具人員管理權者或系統管理員可修改（依 [KD-78](03-decisions-and-stack.md#kd-78)），外部帳號以外部來源為準。 |
| 首次登入碼 | 由初始化指令產生（資料庫只存雜湊） | 初始化指令印在終端機的一次性字串，24 小時有效，用來在網頁上完成 `admin` 的首次密碼設定（依據：負責人裁定（[#259](https://github.com/speko-tw/inspect-flow/issues/259)，2026-09-29），見 [KD-43](03-decisions-and-stack.md#kd-43)）。 | 設好 `admin` 密碼後即作廢；`admin` 尚未設密碼時重跑初始化指令會作廢舊碼、印出新碼。 |
| 系統管理員 | `Admin`（既有 `User.is_admin`） | 管理全系統且可查看所有專案內容的系統身分；僅系統管理員可授予管理權、重設臨時密碼及查看操作紀錄（依據：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)、[KD-24](03-decisions-and-stack.md#kd-24)）。 | 與專案角色及一般管理權分開。 |
| 角色 | 專案成員的固定角色 | 四層由低至高為專案查閱人員、專案查核人員、專案工程師、專案經理；高一層包含低一層（依據：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)、[KD-26](03-decisions-and-stack.md#kd-26)）。 | 一位成員在同一專案只有一個角色。 |
| 管理權 | 人員管理、跨專案管理、範本管理 | 系統管理員分別授予，可多項；管理事務不給專案內容（依據：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)、[KD-78](03-decisions-and-stack.md#kd-78)）。 | 專案內容仍由成員角色決定。 |
| 查驗單指派候選 | 符合被指派資格的專案成員 | 專案查核人員以上（含工程師、經理）；不代表可建立、派出或調整指派（[KD-78](03-decisions-and-stack.md#kd-78)；含工程師與經理依負責人裁定（2026-12-15，[#1071](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7720731381)））。 | 操作者資格另依角色、業務狀態判定。 |
| 承接工項 | 公司純文字欄位 | 可輸入、修改與清空；不設獨立清單／頁面、不連結範本工程類別、不作廠商篩選；為選填，供應商也不必填（負責人裁定，[#1088](https://github.com/speko-tw/inspect-flow/issues/1088#issuecomment-7702731583)；已由 #1111／#1112 實作；[KD-78](03-decisions-and-stack.md#kd-78)）。 | 公司資料，不是 Role 或 Template Category。 |
| 成員 | `ProjectMember` | 人員加入某專案後的身分；該專案給予一個角色，加入即生效（依據：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)、[KD-27](03-decisions-and-stack.md#kd-27)）。 | 不同專案可有不同角色，公司只供提醒。 |
| 範本管理 | 三種管理權之一 | 可維護範本、審核建議副本及管理 DOCX 報告樣板；不取得專案內容，DOCX 樣板管理不構成第四權（[KD-78](03-decisions-and-stack.md#kd-78)）。 | 工程師以上可套用及提出建議；範本導覽隱藏不收回讀取權。 |
| 檢查層級（一級自主檢查、二級抽查（驗）） | 專案的「本公司角色」（必填，預設承攬施工方）決定；查驗單建立時固定當時的層級；具體欄位由規格制定（[#559](https://github.com/speko-tw/inspect-flow/issues/559)） | 一級：承攬施工方的本公司人員做的自主檢查，報表是自主檢查表；二級：監造方的本公司人員做的抽查（驗），報表統稱抽查（驗）紀錄表，主體包含主辦機關、PCM 與監造單位。系統不綁定某一級，一個專案只有一種角色；其他公司的人員以成員身分加入；跨公司查核的查驗單層級見 KD-51；查驗單另有「類型」（進料、施工、測試），預設依檢查表帶入（依據：負責人裁定（[#551](https://github.com/speko-tw/inspect-flow/issues/551)、[#559](https://github.com/speko-tw/inspect-flow/issues/559)，2026-10-10），見 [KD-51](03-decisions-and-stack.md#kd-51)）。 | 試營運先做自主檢查表，抽查（驗）紀錄表之後補；檢查時機與停留點 MVP 不做；缺失改善追蹤屬 #76（0.7.x）、簽認屬 #77（0.7.x）。 |
| 外部身分來源 | `User.auth_source`（`local`／`external`）、`external_source`、`external_id`、`external_synced_at` | 人員帳號是本系統建立還是由外部身分來源（例如 ldap、ad、entra、erp）匯入的標記欄位與同步比對鍵；外部來源怎麼串接屬另開的規格，人員新增與修改能力依 [KD-78](03-decisions-and-stack.md#kd-78)（依據：負責人決定（#63，2026-09-26）；架構基準無對應章節，見 [KD-20](03-decisions-and-stack.md#kd-20)）。 | 同步時先用「來源＋`external_id`」比對，找不到再用 email 比對本系統建立的帳號並轉換身分來源，保留原本 UUID；外部值覆蓋基本欄位時寫稽核紀錄。 |

<a id="terminology"></a>
## 用詞表

畫面、手冊與規格的唯一用字來源。標準詞與業務語意依負責人 2026-12-13 的 [#1071](https://github.com/speko-tw/inspect-flow/issues/1071) 決定；「不要用」欄是依標準詞整理的同義詞與易混用詞，不新增功能或權限。技術實體名與已保存的歷史文字不因改名重寫。

### 名詞

| 標準詞 | 定義 | 不要用 | 場合 |
|---|---|---|---|
| 人員 | 可以登入系統的人，具帳號名稱、密碼與個人基本資料，可連結一家公司。 | 帳號、使用者（用作人員名詞） | 人員管理、手冊與規格；登入欄位仍叫帳號名稱。 |
| 成員 | 人員加入某專案後的身分，在該專案有一個角色。 | 帳號、使用者（指專案內身分時） | 專案成員名冊及角色調整。 |
| 公司 | 人員可連結的公司；資料範圍依 #1023，供辨識與提醒。 | 使用單位（泛指資料庫內公司時） | 公司管理、加入成員提醒、報告資料。 |
| 聯絡人 | 公司下的聯絡資料，不能登入系統。 | 人員、成員（只是聯絡資料時） | 公司資料與聯絡窗口。 |
| 使用單位 | 部署並使用這套系統的組織。 | 業主（指系統使用方時） | 部署、支援、手冊及規格。 |
| 業主 | 工程專案的業主或委託單位。 | 使用單位（指工程委託方時） | 專案資料與報告。 |
| 角色 | 一位成員在某專案的能力層級，固定四層且逐層包含。 | 職稱、權限套餐 | 加入成員、修改角色。 |
| 管理權 | 系統管理員對人員個別授予的三種管理能力，可多項，不給專案內容。 | 全專案讀取權（僅因有管理權時） | 人員管理、跨專案管理、範本管理。 |
| 系統管理員 | 管理全系統且可查看所有專案內容的系統身分。 | 管理員（指涉不清時）、系統管理者 | 系統管理與授權。 |
| 專案 | 一個工程查核工作空間，依成員角色決定內容存取。 | 工程（泛指系統工作空間時） | 導覽、專案資料與規格。 |
| 查驗單 | 專案直接開立的可執行工作單位：一張檢查表加至多一個位置，有分項名稱、類型、系統與時機。 | 工作單、工單、work order（產品用語）、查核任務、任務 | 開單、派出與查核；上下文明確時可簡稱「單」。 |
| 一次開單 | 一次從多個位置各開一張查驗單的動作；全部成功或全部不建立。 | 批次（指這個動作時） | 開單。 |
| 批次 | 專案內可管理的清單，名稱可改、不帶狀態與日期；查驗單可選填歸屬的批次。 | 計畫、查核計畫 | 篩選與整理查驗單。 |
| 分項名稱 | 查驗單必填的名稱，說明這張單查的是什麼。 | 任務名稱、計畫名稱 | 開單、清單與報告。 |
| 類型 | 查驗單的種類：進料、施工、測試。 | 表單類別 | 開單、篩選、報告表頭。 |
| 時機 | 施工前、施工中、施工後；只記錄與列印。 | 檢查時機（指篩選或停留點時） | 施工與測試查驗單。 |
| 系統 | 查驗單所屬的系統，存代碼與名稱快照。 | 工項（作為同義詞） | 開單、篩選與報告。 |
| 檢查表 | 專案或範本內給查驗單使用的一組檢查項目。 | 查核項目、查核表單（指整組內容時）、項次（指整組內容時） | 檢查表清單與範本結構。 |
| 檢查項目 | 檢查表底下逐一判定結果的內容。 | 項次、查核項次、檢查表（指單一檢查項目時） | 檢查表、現場逐項填寫、結果及照片要求。 |
| 位置 | 專案內集中管理的查驗地點，可有樓層，含內建「跨區／整棟」。 | 分區、工項分類（作為同義詞） | 開單、篩選與位置管理。 |
| 查核結果 | 對檢查項目填寫的符合、不符合或不適用及其說明。 | 檢查結果（同一產品概念） | 現場查核、更正與報告；上下文明確時可簡稱結果。 |
| 照片 | 佐證查核內容的影像，現場版與內業版語意依既有照片規則。 | 附件、證據（畫面只收照片時） | 上傳、查看與報告選圖。 |
| 報告 | 由專案查核紀錄產生的正式交付文件。 | 報表（同一交付文件的畫面名稱） | 產生、預覽、核發與下載。 |
| 範本 | 可重複使用的查核結構；報告版面另明稱報告樣板。 | 模板（同一產品概念） | 範本入口、套用與建議。 |
| 範本庫 | 可讀取與挑選套用的檢查表範本集合。 | 範本建議（指已入庫內容時） | 範本頁子頁籤。 |
| 檢查表範本 | 範本庫中供套用的檢查表結構；在「範本」子頁籤內簡稱「檢查表」，頁面外保留全稱。 | 報告樣板（指查核結構時） | 依 #1082 的[試營運回饋](https://github.com/speko-tw/inspect-flow/issues/1082#issuecomment-7758421974)，與範本建議分頁。 |
| 報告樣板 | 版本化的 DOCX 報告版面及欄位對應，即 Report Template；畫面統一使用本詞。 | 檢查表範本（指報告版面時） | 與檢查表範本分開清單與操作；「範本」子頁籤依序為「檢查表｜報告樣板｜建議」，依 #908 負責人 2026-12-24 補充。依據：[#1082 試營運回饋](https://github.com/speko-tw/inspect-flow/issues/1082#issuecomment-7758421974)、KD-76。 |
| 範本建議 | 由專案工程師以上提出、交範本管理權者審核的內容副本。 | 申請（指範本建議時） | 提出、審核、退回及重送；「範本」子頁籤內簡稱「建議」。 |
| 操作紀錄 | 保留重要操作的時間、對象、操作者與變更內容的紀錄。 | 稽核紀錄（畫面名稱） | 全站導覽、手冊與規格；技術識別仍可用 audit_logs。 |

四個角色固定用「專案查閱人員、專案查核人員、專案工程師、專案經理」；管理權固定用「人員管理、跨專案管理、範本管理」。頁籤名稱依 [KD-71](03-decisions-and-stack.md#kd-71) 與 [導覽](07-permission-model.md#navigation)。

### 動作

動作語意依下表；按鈕組句、確認框、載入文字及例外沿用 [UDS〈用詞〉的全站詞庫](../specs/ui-design-system/spec.md#用詞)，不在此重複建立按鈕樣式規則。下表與現行 UDS 尚未對齊的內容由 #1073 更新規格。

| 標準詞 | 定義 | 不要用 | 場合 |
|---|---|---|---|
| 新增 | 產生一筆新資料，例如新增人員或公司。 | 建立、加入（新資料） | 新增入口及新增表單。 |
| 產生 | 依查核內容產出報告。 | 新增報告、出報表 | 報告產製。 |
| 加入 | 將已存在的人員放入專案。 | 新增成員 | 成員管理。 |
| 移出 | 解除人員與某專案的成員關係。 | 刪除人員（只解除成員時） | 成員管理。 |
| 修改 | 調整既有資料。 | 編輯（同一動作的入口） | 一般資料；表單提交按鈕依 UDS 用「儲存＋對象」。 |
| 更正 | 依更正規則修正已完成查驗單的基本資料，原因必填、舊值保留。 | 修改（指更正流程時）、改判 | 查驗單基本資料；完成後判定不更正，改走作廢後重開。 |
| 作廢 | 保留紀錄，但查驗單不再視為有效，原因必填，可恢復。 | 取消、刪除（指保留紀錄時） | 查驗單；因標準變更失效的結果稱「舊結果」，不稱作廢。 |
| 派出 | 讓查驗單離開草稿、現場才看得到；必須有指派人，得批次派出。 | 發布、派工（同一狀態動作） | 查驗單。 |
| 開單 | 建立一張或多張查驗單。 | 建立任務、新增查驗單 | 一次開單、草稿與派出。 |
| 恢復（查驗單） | 把已作廢的查驗單恢復到作廢前的狀態。 | 取消作廢、還原 | 查驗單。 |
| 建議指派 | 建議由誰執行，不限制同專案其他查核人員處理。 | 限定指派 | 查驗單規劃與清單。 |
| 開始查核 | 開始執行查驗單。 | 開始查驗單（同一動作） | 查驗單操作。 |
| 完成查驗單 | 依完成規則提交查驗單完成。 | 完成（單獨用作按鈕） | 查驗單操作。 |
| 結案（專案） | 鎖住專案查核資料，但仍依報告角色門檻產生、核發與管理報告。 | 停用專案 | 專案生命週期。 |
| 封存（專案） | 凍結專案與報告寫入，只能查看與下載既有成果。 | 結案（指專案時） | 專案生命週期。 |
| 恢復專案 | 填寫原因後恢復已結案或封存的專案；有資料專案的 7 天等待重新計算。 | 恢復計畫 | 專案生命週期。 |
| 刪除專案 | 空專案立即刪；有資料的專案封存滿 7 天後，經完整匯出、聲明與雙重驗證永久刪除，無救回期（[KD-89](03-decisions-and-stack.md#kd-89)）。 | 移出系統、正式銷毀、停用專案 | 專案生命週期。 |
| 空專案 | 從未派出過查驗單、無結果、從未有照片（含已刪除）、從未有任何報告的專案。 | 測試專案、示範專案（指空專案時） | 專案生命週期。 |
| 停用 | 公司或人員暫停使用、可重新啟用。公司排除新專案／新人員選用；人員不能登入／新指派，成員身分保留。 | 刪除（指可再啟用時） | 公司、人員；既有工程保留並標示停用。 |
| 啟用 | 恢復已停用但未刪除的公司或人員；人員依當下授權與保留成員身分恢復。 | 新增、復活已刪除主檔 | 公司、人員。 |
| 刪除 | 公司／人員先停用並確認名稱；曾被引用者永久退場且不可恢復，從未引用者實體刪除。人員清帳號主檔個資與 company_id，歷史當時姓名保留；公司保留報告資料、清聯絡窗口。專案另依 [KD-89](03-decisions-and-stack.md#kd-89)。 | 移出、可恢復停用、保證所有資料消失 | 公司、人員；兩者刪除不 cascade 工程紀錄或報告。 |
| 授予 | 由系統管理員給予人員管理權。 | 開通（同一授權動作） | 管理權。 |
| 收回 | 由系統管理員移除人員的管理權。 | 停用（只移除管理權時） | 管理權。 |
| 轉移專案經理 | 依交接流程更換專案經理。 | 互相降級、互相移出（作為交接） | 專案經理交接。 |
| 重設臨時密碼 | 由系統管理員替人員重設臨時密碼。 | 重設密碼（對象不明時） | 系統管理員的人員操作。 |
| 查看 | 開啟有權讀取的資料。 | 檢視、瀏覽（同一入口） | 唯讀入口。 |

## 相關文件

- 這些名詞在什麼規則下必須／應／得如何處理，見 [02-principles.md](02-principles.md)；決策脈絡見
  [03-decisions-and-stack.md](03-decisions-and-stack.md)。
- 名詞背後仍未拍板或來源自相矛盾的部分，見 [05-open-questions.md](05-open-questions.md)。
- 系統整體生命週期與各名詞在流程中的位置，見 [01-overview.md](01-overview.md)。

#908 子頁籤簡稱依[負責人補充](https://github.com/speko-tw/inspect-flow/issues/908#issuecomment-8006551436)；頁外保留完整「檢查表範本」為協調者判斷，可推翻。
