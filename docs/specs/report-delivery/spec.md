# 正式報告交付（Report Delivery）

**代碼**：`RPT`　**Phase**：P1、P3、P4、P8　**狀態**：部分凍結
**凍結範圍**：DOCX 渲染：RPT-R03、RPT-R05～R08 的固定輸入／樣板渲染部分、RPT-R13 的產物標記部分、RPT-R18～R19；對應 RPT-AC03、AC07、AC15 的純 DOCX 驗收；以及 #1071 的角色矩陣、封存報告例外與逐切片交付（RPT-R24～R27、RPT-AC27～AC28）。R2 產製與 R3 表單已依逐版切片交付；本 PR 放行 R4 後端核發／新版／正式下載／歷史與照片引用守門，本 PR 另由 #909 接上 R4 核發畫面。其餘未交付範圍維持草稿，不藉此裁定 OQ／G。
**前置規格**：`domain-model`、`state-machines`、`field-evidence`、`completion-validation`、`template-system`、`inspection-sheet`（查驗單總規格，位於 `docs/specs/inspection-sheet/spec.md`，本規格只引用檔案，不寫死其規則編號）
**引用意圖**：PR-01、PR-02、PR-04、PR-06、PR-07、PR-12、PR-15、PR-16、KD-05、KD-34、KD-35、KD-38、KD-41、KD-50、KD-51、KD-56、KD-57、KD-69、KD-72、KD-73、KD-75、KD-76、KD-82、KD-83、KD-86、KD-87
**被擋議題**：無。#1071 B1～B6 已由 RPT-R24～R27 定案；各報告切片在自身 PR 內驗收與放行，不等待全部 P4 規格或功能。RPT-R25／RPT-AC27 的 Project 生命週期規則依 #1076 新裁定更新，隨本 PR 合併後凍結；來源：[負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)。尚未裁定的原有報告議題依各 OQ／G 列，不影響已定切片。
**v0.8.0 改版**（#1302）：報告改以查驗單為收錄單位，加入版次字母、送出次數、登記事件、版次與更正紀錄頁、專案預設樣板、選配頁與列印內容 v2、快照格式 2。範圍變更與規則改寫見 RPT-R01、R03～R04、R07～R08、R10、R22、R24 與新增的 RPT-R31～R44；業主線上查驗、業主可見範圍與簽回掃描檔屬 v0.8.1 之後，OQ-20 保留給業主線上查驗細節。

## DOCX 渲染範圍（B7 部分定案）

依[負責人 B7 裁定（2026-12-14）](https://github.com/speko-tw/inspect-flow/issues/903#issuecomment-7682975348)，#903 可先實作以下範圍；不將其他報告任務一起凍結或放行：

- 只讀固定 Report View Model，輸出 DOCX；不得查詢資料庫、即時 UI 或 Storage。照片位元組由同份快照提供，以 View Model 的 SHA-256 定址並校驗，不接受可重新讀取即時來源的 callback。
- 照片遺失、損壞或與快照雜湊不符時，渲染失敗並列出問題照片 ID，不回傳半成品，不放替代圖／空白框。依[負責人 B2 裁定](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7682759186)；狀態與修復後重試由 T2 承接。
- 報告不標示照片曾調整，不新增使用者開關。依[負責人 B3 裁定](https://github.com/speko-tw/inspect-flow/issues/87#issuecomment-7682759490)；調整紀錄仍由既有來源保存，renderer 不改動。
- 簽名欄留白，角色由樣板靜態定義，不帶入操作者／人員姓名或假簽核值；延續 RPT-R18。
- 通用 MVP 產生自主檢查表及照片頁；封面、申請單依固定輸入選擇；有收錄且不符合的缺失在檢查表內印「缺失與改善」區塊，不另設複查頁（RPT-R07、R39）。自訂樣板沿用 T4 的受限文字標記與 mapping，不新增任意程式語法。
- DOCX 預覽含版次旁標記與每頁淡斜浮水印；正式產物從原樣板與相同固定資料重新渲染去除標記，不以修改已存在的預覽檔取代正式核發流程。

本段是 #903 的開工邊界澄清。B1～B6 的全規格同步、Report 狀態、授權、封存／刪除、快照持久化、PDF／Storage 串接及核發仍由各自任務承接；既有章節尚待同步的「未定」文字不推翻本段已明示的 B2／B3 渲染規則。

## 目的

讓具報告權限的專案成員依已完成的查驗單選取呈現內容，產出可追溯的 DOCX／PDF 預覽，確認後核發為不可覆蓋的正式文件（依據：架構基準 §20.1、§20.22；[KD-05](../../intents/03-decisions-and-stack.md#kd-05)、[KD-72](../../intents/03-decisions-and-stack.md#kd-72)）。

## 範圍

**包含**：Report 表單與三層內容勾選（以查驗單為單位整張展開）、Report View Model、版本化 DOCX 報告樣板與專案預設樣板、DOCX／PDF 產製、預覽浮水印、狀態與重試、資料與照片快照、核發與替代版、版次字母與送出次數、送出／業主回覆／紙本退回登記與版次及更正紀錄頁、選配頁、列印內容目錄、公司資料套用、引用照片鎖定接點。

**不包含**：現場查核與完成驗證、Evidence 圖片版本管理、正式送審或電子簽章、獨立的抽查（驗）紀錄表版面（內建版面只依層級切換標題與簽名欄，RPT-R30）、缺失改善資料維護、文件管理系統整合；業主簽回的掃描檔（之後處理）、業主線上查驗與業主可見範圍（v0.8.1）、附圖與附件（#1162，延後）、獨立缺失報告（#1170，延後）。照片是否可在缺圖情況出報表仍待 OQ-07；「照片已調整」標記依 OQ-19。

## 使用情境

- 報告人從專案已完成的查驗單篩選、勾選輸出範圍（整張查驗單展開，必要時再取消個別項次或照片），編輯本次報告文字後檢視預覽。
- 報告人下載或列印預覽版，核對後直接核發；不經送審。專案經理把檔案送出去之後，在系統登記送出、業主接受或不接受與原因、業主高層退回紙本；這些只是紀錄，不是送審狀態。
- 報告人發現已核發文件錯誤，或業主要求補件時，從該文件建立新版；舊版在新版核發前維持現行，之後仍可查閱與下載。只有業主高層退回紙本重新進件，才進下一個版次字母。
- 報告人選用報告樣板（專案可設預設樣板）並對映資料欄位；系統只在報告輸出中呈現所選資料，不回寫查核來源。

## 需求

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| RPT-R01 | `Report` 必須屬於單一 Project。收錄單位是整張查驗單（一張檢查表加至多一個位置，總規格見 `docs/specs/inspection-sheet/spec.md`；內部節點沿用 `TaskInspectionItem`）。來源只包括已完成且未作廢的查驗單；不可選者仍可見並說明原因。報告人可用查驗單類型（進料、施工、測試）、系統、位置（分區）、檢查表、批次標籤與實際檢查日區間篩選並全選（日期為台北日曆日、起訖兩日皆包含），也可切換「只看還沒收進報告的」。同一張查驗單可出現在多份 Report；已被其他未取消報告收錄時，來源清單標示該報告編號並提醒，不阻擋。可混合不同類型與系統，只提醒不阻擋；不得混合檢查層級（RPT-R04）。整張展開與「依系統與類型各做一份」見 RPT-R41。 | 必須 | KD-72、KD-82 |
| RPT-R02 | Report 表單必須選定一個啟用中的 Report Template（建立時自動帶入專案預設樣板，沒有則帶系統最新內建版面，可更換，RPT-R37）；可修改本份報告名稱、表頭與說明，僅影響本份 Report；文字覆寫鍵須是報告可編輯的欄位：區段前綴（`header.`、`form.`、`cover.`、`application.`）加樣板欄位目錄（RPT-R08）中的文字路徑，目錄外的鍵一律拒絕；只接受字串值，最多 100 個鍵、每個值最多 2000 字，超過回 422，`fields` 為 `[{"path": "/text_fields", "code": "field.invalid"}]`。查核結果、實測值與照片位元組不可編修；修正回來源查核資料並留下歷程，再重新產製。 | 必須 | KD-72、PR-04、PR-06 |
| RPT-R03 | 收錄選擇必須支援查驗單→項次→項次內容三層（以查驗單為單位選取時預設整張展開並全選，可再取消個別項次、判定與實測值、照片與註記）；可分別挑選結果、照片及照片註記。總覽照片亦可選；已收錄的總覽照片必須排在所屬查驗單的最前面（KD-38、KD-50）。未勾選內容不輸出；排除不符合項次不得額外輸出部分報告或缺失警示，但畫面必須持續提醒哪些不符合沒有收錄，不阻擋（規格澄清，#1259，見[收錄範圍的判定](#收錄範圍的判定1259協調者判斷可推翻非負責人裁定)）。 | 必須 | KD-72、KD-38、KD-50、KD-56 |
| RPT-R04 | 同一報告可混合不同查驗單類型（進料、施工、測試）與系統，只提醒不阻擋，不得混合檢查層級。使用者嘗試選取不同層級時，系統必須阻止並說明須另建報告（422 `report.level_mixed`）。 | 必須 | KD-51、KD-72 |
| RPT-R05 | `Report View Model` 必須是文件產製的唯一輸入，包含 Project、公司角色資料、查核紀錄與所選呈現內容、樣板版本、編號與版次、操作者及時間。本報告名稱與文字覆寫分別以 `report.name`、`report.text_fields` 提供；查核結果、實測值與照片維持來源欄位，不接受表單覆寫。樣板只能讀取模型欄位；不可直接查詢資料庫或即時讀取 UI state。唯一例外是正式檔的 `issued_at`（頁尾核發時間）：它不在快照內，由核發請求傳給 renderer，預覽沒有這個輸入。 | 必須 | KD-05、KD-72、PR-01 |
| RPT-R06 | `Report Template` 必須為具版本的 DOCX 版面與欄位對應；每個版本的 DOCX 內容與 mapping 不可覆寫；依 #908 的移除規則可標記移除並保留版次與稽核紀錄，Report 記錄實際使用的 template version。文字欄位錨點採 `{{欄位}}`，欄位名稱必須逐字符合 RPT-R08 目錄，不設別名；必要欄位為 `工程名稱` 與 `文件編號`。重複區塊僅允許 `項次` 與 `照片`，採成對 `{{#區塊}}`／`{{/區塊}}` 標記；開啟標記須位於該列第一格文字起始處，關閉標記須位於最後一格文字結尾處，完整包住單一表格列；可在同一列內巢狀，最多 3 層。協調者實作選擇：巢狀起始標記須在首格第一段開頭連續出現，關閉標記須在末格最後一段結尾連續出現，標記之間只允許空白，且內外層須正確配對。mapping 保存為 `report-template-mapping-v1`，欄位項含錨點名、對應目錄 `source_path` 與文件位置；T6 以 `source_path` 讀取 View Model。驗證須先合併同一段落的文字 runs，再正規化智慧引號；跨儲存格、修訂或超連結邊界的標記一律拒絕。錯誤須指出「主文件／頁首／頁尾＋表 N 列 M 或段落 K＋附近文字」。同一欄位可放在多處，每處都帶入（規格澄清，協調者判斷：重複不影響產製，原限制只增加製作困難）。匯入驗證拒絕未知欄位、未配對區塊、缺少必要欄位及不支援結構；上傳大小上限為 10 MiB。上述語法選項 A 依負責人裁定（#77 留言）；區塊形式、巢狀上限、python-docx 解析方式與引號正規化細節屬協調者實作判斷，未列為負責人裁定。 | 必須 | KD-05、KD-41；負責人裁定 [#77 留言](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7331067154) |
| RPT-R07 | 內建版面必須提供通用的查驗報告：每張收錄的查驗單一份自主檢查表（標題為該查驗單的檢查表名稱，不再寫死「自主檢查表」）與查驗照片頁為必要頁；送審面單、查驗申請單、空白業主查驗表為選配頁（RPT-R38）；有收錄且不符合的缺失在檢查表內印「缺失與改善」區塊（RPT-R39），不再另設複查頁。欄位須支援樣板映射，不把特定公司、業主或工程寫進 repository。 | 必須 | KD-76、KD-72、KD-73 |
| RPT-R08 | 樣板欄位須依欄位目錄映射。目錄必須定義頁面／區塊、欄位、資料來源、報告表單可否修改、重複單位及空值處理；涵蓋共用表頭與報告抬頭、依查驗單類型的表頭、項次表、缺失與改善、簽名欄、查驗照片頁、頁尾、檔名及選配頁，同一張表也是內建版面的列印內容目錄（印出什麼以它為準）。報告樣板保留：既有自訂樣板的欄位名稱不改，來源改對照為 `分項`、`任務名稱`→查驗單的分項名稱，`查核位置`→位置（含樓層與補充），`查核日期`→實際檢查日；本版新增的欄位（類型、進場日、送貨單號、介質、測試壓力、施工階段、第 N 次送出）只提供內建版面，自訂樣板開放另案（協調者判斷，可推翻）。不得固定特定工程類別的實測欄位，實測內容由來源資料提供。來源標記〔範〕為負責人提供範例、〔規〕為規範或公開表單、〔慣〕為業界慣例、〔系〕為系統既有資料；多來源並列表示共同參考，非負責人裁定。 | 必須 | KD-51、KD-72、KD-76；欄位目錄為規格設計 |

RPT-R08 欄位目錄即內建版面的列印內容目錄（可修改範圍只限本報告表單值；查核來源結果、實測值與 Evidence 不可改）。同一份報告的每張查驗單依自己的類型印自己的表頭，所以一份報告可混合類型：

| 頁面／區塊 | 欄位 | 來源 | 表單可改 | 重複單位 | 空值處理 | 依據 |
|---|---|---|---|---|---|---|
| 每頁共用表頭 | 公司 Logo／名稱、工程名稱、業務編號、業主、地點、文件編號、版次（字母，只寫字母）、表單編號、頁碼 | Company／Project／Report／Template | 公司角色資料、文字與文件編號可改；版次、頁碼唯讀 | 公司角色／每份 Report／每頁 | 空 Company 欄位不輸出欄位及標籤；必要識別缺值依樣板驗證拒絕 | 〔範〕〔規〕〔系〕 |
| 每頁共用表頭 | 列印日期（`{{報告日期}}`） | Report 表單 `header.report.date`，預設產製當天（Asia/Taipei） | 核發前可改，只影響本報告；核發後由既有 Report 狀態守門鎖定 | 每份 Report／每頁 | 畫面顯示今天；未改時於產製取當天並固定入快照；舊快照不回填 | #907 2026-12-18 澄清；RPT-R02／R12／R14 |
| 報告抬頭（首頁） | 標題、報告名稱（小字）、工程名稱、業主、承包廠商、監造單位、檢查人員、報告編號與版次（字母）、工程地點、列印日期 | 標題＝收錄查驗單共同的檢查表名稱，名稱不一致時為「查驗報告（N 張檢查表）」；承包廠商與監造單位取 RPT-R09 的公司角色映射；其餘取 Project／Report | 報告名稱、工程名稱、業主、地點、公司角色欄值、列印日期可改；檢查人員、版次唯讀 | 每份 Report | 空欄位不輸出欄位及標籤，不印「未填」 | v0.8.0 總計畫（#1302）（抬頭帶業主、承包廠商、監造、標題＝檢查表名稱）；#904 |
| 自主檢查表表頭：進料 | 材料／設備名稱（＝分項名稱）、進場日、送貨單號、檢查日期（＝實際檢查日）、檢查位置（位置、樓層、位置補充）、檢查人員、代登資訊（`{{代登資訊}}`，非代登為空） | 查驗單、位置、完成時保存的檢查人員（RPT-R28） | 唯讀（更正依查驗單規格的更正流程） | 每張進料查驗單 | 空選填欄略過；進貨數量、單位、存放位置不印 | v0.8.0 總計畫（#1302）；#1151、#1264 |
| 自主檢查表表頭：施工 | 分項工程名稱、檢查位置（位置、樓層、位置補充）、檢查日期、施工階段（時機，未設不印）、檢查人員、代登資訊 | 同上 | 唯讀 | 每張施工查驗單 | 同上 | 同上 |
| 自主檢查表表頭：測試 | 測試對象（＝分項名稱）、檢查位置、測試日期、介質、測試壓力（文字原樣印出）、檢查人員、代登資訊 | 同上 | 唯讀 | 每張測試查驗單 | 介質、測試壓力有填才印；不自動計算持壓時間、壓力降，也不另印試壓起訖列 | v0.8.0 總計畫（#1302） |
| 自主檢查表：項次表 | 六欄：項次、檢查項目（名稱與說明）、標準、實際情形（含單位的實測值；日期時間型印原值）、結果（符合／不符合／不適用）、備註（嚴重度、說明、不適用原因與種類、照片編號） | 已勾選項次及 Result／Evidence；照片編號依被勾照片，三個以上的連號縮寫為「7～30」（#1294） | 只可勾選是否呈現；來源值唯讀 | 每個已勾選項次 | 未勾選不輸出；文字型與日期時間型項次、沒有判定者的結果印「—」；不適用印「不適用（無此項目）」或「不適用（無法量測）」並附原因；結果統計（`{{統計}}`）照舊 | 〔規〕〔範〕〔系〕；#1151 |
| 自主檢查表：缺失與改善 | 每處缺失一列：項次、位置說明（`place_note`，同項次多處時用來分辨）、不符合說明、嚴重度（初查）；狀態（待處理／改善中／已改善）、登記日、登記人、改善說明、改善照片張數（最新一次）；複查日期、複查人員、簽名（留白）；表尾固定說明 | 缺失與其最新一次改善紀錄（RPT-R39） | 只可選擇呈現；不得改結果或改善資料 | 每處有收錄的缺失 | 沒有缺失不產生該區塊；沒有改善紀錄印「待處理」；預定改善日、改善照片本身不印 | KD-65；#1274；#1140 |
| 自主檢查表：簽名欄 | 一級：現場檢查人員、品管或工地負責人；二級：現場檢查人員、監造單位代表（待確認） | 樣板列舉的簽名角色（RPT-R18），依檢查層級切換（RPT-R30） | 角色由樣板決定；簽名保持空白 | 每張查驗單 | 不得輸出假簽核值 | 〔範〕〔規〕 |
| 查驗照片頁 | 照片、編號、查驗單、涵蓋項次、位置、拍攝／上傳時間、註記、結果 | 已勾選 Evidence 與來源 Result；群組依查驗單、總覽優先；照片時間取 captured_at，測試單的照片若涵蓋日期時間型項次，改取該項實填的日期（隔夜試壓的結束照片是隔天） | 可勾照片／註記是否呈現；不可改位元組或來源註記 | 每張查驗單每頁最多 3 張已勾 Evidence；照片編號全報告一致 | 無拍攝時間時使用 created_at 並標示「上傳時間」；空註記略過；只有總覽照片的結果寫「總覽」，項次照片依項次順序列出判定，沒有收錄判定的寫「—」；必要照片缺失依 OQ-07 | 〔範〕〔規〕〔系〕；#1151、#1259 |
| 頁尾（每頁） | 第 k 頁／共 n 頁、第 N 次送出、核發時間（台北時間，到分鐘） | Report `send_no`、`issued_at`；預覽的核發時間欄印「未核發」 | 唯讀 | 每頁 | 預覽與正式檔頁數必須相同（RPT-R13） | KD-86；RPT-R32 |
| 檔名 | 預覽 `{文件編號}_{字母}_預覽`；正式 `{文件編號}_{字母}_第{N}次送出`，副檔名 `.docx`／`.pdf` | Report | 唯讀 | 每個檔案 | UTF-8 `filename*`；預覽序號不入檔名 | v0.8.0 總計畫（#1302） |
| 送審面單（選配，**待確認，版面可更換**） | 文件名稱（報告名稱）、文件編號、版次（字母）、工程名稱、承包廠商、業主、監造單位、涵蓋類型、收錄查驗單數、日期、會簽意見／空白簽名欄 | Report 欄位、Project、公司角色映射、已勾選查驗單 | 報告文字可改；簽名留白 | 每份 Report | 空欄位略過；專業別、種類暫無資料來源，不印 | 〔範〕〔規〕；欄位待確認 |
| 查驗申請單（選配，**待確認，版面可更換**） | 填表日期、工程名稱、承包廠商、業主、檢查類別（所收錄的類型）、檢查地點、自主查驗結果（符合、不符合、不適用的項數與查驗單數）、業主審核欄（合格／不合格／改正後複查、意見）、承辦與業主審核簽名 | Project／Company／Report 表單／已勾選查驗單／樣板常值 | 報告專屬欄可改；簽名與業主審核留白 | 每份 Report | 空值略過或保留空白簽名框，不得輸出假資料 | 〔範〕〔系〕；欄位待確認 |
| 空白業主查驗表（選配） | 每張查驗單一個區塊，逐檢查項目一列：項次、查驗項目、標準、位置（與自主檢查表同一來源）；業主查驗結果、簽名、日期、備註留白 | 已勾選查驗單與其項次 | 只可選擇是否附上（RPT-R38） | 每個已勾選項次 | 不印任何查核結果、嚴重度、缺失、不符合底色、合計或改善狀態；系統不記錄業主結果 | #1285；v0.8.0 總計畫（#1302） |
| 附圖／附件（延後） | 報告最後附的圖片 | #1162 | — | — | 本版不做；排在整份輸出最後 | v0.8.0 總計畫（#1302） |

整份輸出順序（內建版面，RPT-R38）：送審面單、業主查驗表、查驗照片（業主查驗用，v0.8.0 無資料，略過）、查驗申請單、自主檢查表（每張查驗單一份，含缺失與改善、簽名欄）、查驗照片，最後才是附圖。未選的頁略過。

**自訂樣板相容欄位**：既有樣板可用的欄位全部保留支援，下列是內建版面不印、或來源改變的欄位；沒有來源者產製時給空值，不拒絕樣板（升級保留的自訂樣板須仍能通過檢查與產製）：

| 欄位 | 來源 | 內建版面 | 說明 |
|---|---|---|---|
| `版次` | `report.letter`（字母） | 印字母 | 舊樣板的 `{{版次}}` 改印字母，不再是 REV 序號 |
| `流程` | 報告表單單選（施工前、施工中、施工完成） | 不印，改印查驗單的施工階段 | 未選則空白 |
| `規範圖號`、`查驗類別`、`申請填表日期`、`會簽意見` | 報告表單文字（`report.specification_reference`、`report.inspection_category`、`report.application_date`、`report.review_note`） | 查驗類別改印所收錄的類型，其餘不印 | 未填則空白 |
| `專業別`、`表單編號` | 樣板常值（`template.discipline`、`template.form_number`） | 不印 | 沒有值為空白 |
| `簽名欄`、`業主審核欄` | 樣板列舉的簽名角色，留白（RPT-R18） | 依層級印簽名欄 | 簽名保持空白 |
| `自主查驗結果` | 由已收錄項次計算的符合、不符合、不適用項數 | 查驗申請單印 | 不需表單輸入 |
| `缺失項次`、`缺失說明` | 缺失的項次編號與 `description`（含 `place_note`） | 在檢查表內印缺失與改善 | 無缺失則該區塊無列 |
| `改善前照片`、`改善中照片`、`改善後照片`、`複查日期`、`複查人員` | 沒有來源（改善照片留給 #1170） | 不印 | 空值，不拒絕 |
| `公司*`、`業主`、`承包商`、`承商` | 公司角色映射（RPT-R09、R44）與專案業主 | 抬頭 | 空則略過 |
| `分項`、`任務名稱`、`查核位置`、`查核日期`、`項次`、`照片` 等其餘目錄欄位 | 依欄位目錄與 RPT-R08 的來源對照 | 依列印內容目錄 | 不變 |

〔範〕＝負責人提供的 6 份成品範例；〔規〕＝官方規範或公開表單；〔慣〕＝業界慣例；〔系〕＝系統已有資料。圖例只標示來源類別，不表示來源中的建議已成裁定。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| RPT-R09 | 公司角色 Company **必須**依專案既有設定建立預設帶入；報告人得在本份 Report 為每個角色選擇一個符合 DOM-R84 候選範圍的 Company，或只覆寫本份報告公司欄值，此選擇與覆寫不回寫 Project、ProjectCompany 或 Company。角色無預設時，報告人得明確選擇或留空；每個角色在單一 Report 至多一家公司，同一家公司可對應多角色。Company 的 Logo、完整名稱、英文名稱、統一編號、地址、電話、傳真、email、網站均為選填；有值才輸出，未填不印。Report 快照**必須**保存通用角色鍵、Company ID、預填與覆寫欄值及來源修訂；既有快照不可變，來源變更依 RPT-R12、RPT-R14 標示過期並守住重產／核發檢查。既裁定部分依[負責人裁定 #873](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264571526)及[負責人追加裁定 #873](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264660671)。依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)定稿：專案設定為首順位；第二順位只以啟用中的出報告者 `User.company_id` 作「本公司」候選，`Project.company_role` 現行只將 `contractor`→`contractor`、`supervisor`→`supervisor`，未知值不猜，報告人可更改。第三順位僅對 `owner` 顯示 `Project.client_name` 名稱建議；不以 client_name 比對 Company 或寫關係。都沒有則留空讓人填；不得沿用上一份報告的公司。每個公司欄位皆可修改，修改只屬該份報告。新草稿對單純停用的關係／公司維持跳過、繼續順位並提示；公司已刪除但既有啟用 ProjectCompany 關係仍在時，須由其保留的歷史識別與報告公司資料帶入，不因該公司 is_active=false 而套用停用跳過分支或換成另一家公司。已刪除公司不因此回到一般名錄／新選候選；原本已停用的關係也不因公司刪除而重新生效。既有草稿的預填只在建立時執行；來源變更不靜默覆蓋表單選擇。報告人明確要求刷新時才重新計算預填，保留已有人工選擇；新表單修訂使舊產製快照保持不可變並標 stale，核發仍須通過 RPT-R12／RPT-R14 的來源 revision 檢查。非 Admin 新選候選限專案既有可選關係及本人啟用且未刪除公司；既有已刪除公司僅以原關係保留資料帶入，不授新選用能力；Admin 沿用既有公司管理授權挑選啟用且未刪除公司。ProjectCompany 依 DOM-R84；角色鍵、候選/API 契約及並行更新細節為規格設計；公司關係不授予存取權。 | 必須 | 負責人裁定 [#873 留言](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264571526)、[#873 追加留言](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264660671)、KD-73、KD-72；ProjectCompany 與順位依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565) |
| RPT-R10 | 規格設計：文件系列以不可變的 `ReportSeries.id`（`series_id`）識別；`(project_id, document_number)` 僅在未釋放的系列間唯一，同一 `series_id` 的每個 revision 唯一。初版取消並釋放編號後，使用原編號建立的是新 `series_id`，revision 從 1 起，與舊系列 tombstone 分開。R3 預設格式為 `{前綴}-{樓層範圍}-{系統代碼}-{文件類型}-{流水號:03d}`，空段整段略過，序號按專案及「系統代碼＋文件類型」分開；前綴與樓層範圍不屬於流水號範圍，手填的號碼（含已核發與已捨棄）只要代碼與類型相同就推進已用最大號，換樓層或改過前綴仍接續。代碼或類型空白時，自動配的號碼仍接續；手填的號碼因無法從整串文字分辨各段，只有前面各段完全相同才算（規格澄清，#1281）；版次字母與送出次數依 RPT-R31、R32；內部 `revision` 只是系列內的流水序，不顯示給使用者。舊 R2／顯式樣板 API 未指定組成時保留原 `RPT-{sequence:06d}` 相容入口。預設序號不因取消倒退；專案設有編號起始號時，自動序號不低於起始號（RPT-R37）；已釋放編號可由使用者明確指定重用。自動配號、同專案不重號、使用者可手改。文件編號由 Report 模組產生、使用者可修改且在同專案未釋放系列間唯一；核發時鎖定。revision≥2 的新版草稿文件編號唯讀並沿用原系列編號（KD-57）。錯誤更正沿用同一 `series_id` 並建立下一版；不同檢查層級屬不同文件系列。 | 必須 | KD-57、KD-72；系列識別、編號保留與唯一約束為規格設計 |
| RPT-R11 | 狀態流程必須為草稿（表單）→ 產出中 → 待核發（預覽）→ 核發；舊核發版只在新版成功核發後轉為已被取代。規格設計：待核發可直接重新產製預覽，不要求先修改表單；每個預覽 attempt 保存起始狀態。預覽產製失敗須可辨識並可重試：從草稿開始者回草稿；從待核發開始者回待核發並標過期，不得核發。正式檔產製失敗依 RPT-R13 留在待核發並可重試。預覽重試必須使用單一快照產出 DOCX 與 PDF。 | 必須 | KD-75、PR-15；重產與失敗返回規則為規格設計 |
| RPT-R12 | 規格設計：草稿或待核發重新產製沿用同一 Report 實體與版次序號；每次嘗試有獨立識別、起始狀態、開始／結束時間與結果。來源異動後可從待核發直接重產，不修改表單或增加 form revision。產製開始時凍結新的輸入快照，DOCX、PDF 共用該快照；只有全數成功才可切換待核發並清除過期標記，提交時仍須符合來源／表單 revision。失敗時依 RPT-R11 返回起始狀態，保留失敗紀錄與前次預覽供下載檢視，但明確標示過期且禁止核發；無前次成功預覽時沒有可下載預覽。 | 必須 | PR-06、PR-15；規格設計 |
| RPT-R13 | 待核發版本僅可下載 DOCX／PDF 預覽與列印；每頁有淡斜向「預覽 PREVIEW」浮水印。正式 DOCX 與 PDF 僅於核發請求時，以同一凍結快照重新產生去標記 DOCX 並轉換 PDF；兩檔完成儲存、可讀性與 SHA-256 驗證後才可核發。轉換或驗證失敗維持待核發，可重試，不得標已核發。核發前不可下載正式檔；預覽與正式檔使用各自唯一儲存鍵。浮水印放在頁首既有的段落，不得增加頁首高度：同一份快照的預覽與正式檔頁數必須相同（#1294）；預覽與正式檔唯一允許的內容差異是浮水印與頁尾的核發時間欄（預覽印「未核發」）。 | 必須 | 負責人裁定 [#94 留言](https://github.com/speko-tw/inspect-flow/issues/94#issuecomment-7267531825)；同快照雙產物為規格設計 |
| RPT-R14 | 核發必須記錄操作者與時間，不需送審。核發交易必須在來源修訂、報告表單修訂、文件編號、快照 SHA-256、正式 DOCX/PDF 可讀性與檔案 SHA-256 皆通過檢查後，原子提交核發狀態並將前一核發版標為取代；來源或表單修訂、編號、任一檔案檢查不符時不得核發，回 409 並標示草稿過期。來源更新與核發須以共同鎖或等價 compare-and-swap 協定序列化。 | 必須 | KD-57、KD-75、PR-06；原子提交協定為規格設計 |
| RPT-R15 | 已核發的 DOCX、PDF、快照、SHA-256 與版次不可覆蓋或個別刪除；專案移出線上系統不會連帶銷毀已核發成果，完整封存包必須保存核發成果及其引用照片。只有 RPT-R25 所定保存期滿、無保全且經核可的正式銷毀得清除。系統須能依 Report 及來源 Evidence 找回當時輸出內容。已核發檔不加任何浮水印或標示，包含被取代後的舊檔；「已被取代」「更正中」「未送出」只用畫面橫幅與標籤呈現。只有新版成功核發時，才在同一交易將前一核發版標示「已被新版取代」；新版草稿、產製失敗、預覽過期或核發檢查失敗時，舊核發版維持現行。 | 必須 | PR-06、PR-07、KD-57；負責人裁定 #1076 |
| RPT-R16 | 已核發版照片內容由報告檔與快照固定，可重現，不得新增 Evidence 圖片版本。報告端必須註冊既有 `register_report_reference_checker`（`backend/app/services/evidence_office.py`）。草稿引用不新增照片鎖；照片異動仍依 `field-evidence`／`completion-validation` 的既有權限與狀態守門。已核發 Report 引用才額外阻止刪除或現場版替換。建立照片快照前先驗原始位元組與來源 SHA-256；以 `(project_id, sha256)` 唯一的 `ReportPhotoBlob` 在同專案跨 Report／revision 共用一份原始 bytes，`storage_key` 維持平面 UUID，跨專案不得共用。引用以 `blob_id` 指向共用副本；實際引用列數是唯一引用計數，最後引用釋放並成功提交後才清除實體 UUID，rollback 不得刪除舊副本。DOCX 嵌圖階段按比例將長邊縮至最多 1600px，不放大小圖；來源快照、原始 bytes 與 SHA-256 不改成縮圖內容。新 blob 與 DOCX／PDF 檔案保存實際 byte size；無法從既有 hash 推導的舊資料允許 `NULL`，讀取並驗證後才可補值。預覽被替換時，舊檔僅在外層交易成功後且無其他引用才清除。R2 只提供內部 blob acquire／release 契約，不新增公開核發或版本刪除 API；R4 公開 lifecycle caller 仍須接線，正式核發後的預覽清理亦待該 caller。SQLite acquire 必須在擁有外層交易的 UOW 呼叫，不接受已建立的外部 nested transaction，避免 SAVEPOINT-only 被當成完整交易。照片副本與共用 SHA 的裁定依[負責人 #1076 留言](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7707357628)；checker、既有照片異動守門依 #95 留言、FEV-R03、FEV-R10、PR-06、PR-07。 | 必須 | 負責人 #1076 留言、#95 留言、FEV-R03、FEV-R10、PR-06、PR-07 |
| RPT-R17 | 轉換 DOCX→PDF 採 Docker 內 LibreOffice Headless，於客戶主機處理並打包中文字型。轉換或字型失敗須留產製失敗狀態且可重試，不可核發半成品。轉換超過時間上限（60 秒）時以專屬原因 `PDF_CONVERSION_TIMEOUT` 說明「照片較多或系統忙碌」並請使用者減少照片或分成幾份，日誌記錄逾時、上限與檔案大小，不記內容（#1294）。以 0.8.x 六份合成範例驗證中文、表格、圖片、頁首頁尾、頁碼、分頁、簽名欄；正式上線前再確認。 | 必須 | 負責人裁定（[#84](https://github.com/speko-tw/inspect-flow/issues/84)）、PR-15 |
| RPT-R18 | 簽名欄必須留白供列印後親筆簽名，角色由樣板設定（負責人裁定 [#77 留言](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7267532159)）。符合／不符合／不適用與嚴重度呈現依 [KD-72](../../intents/03-decisions-and-stack.md#kd-72)。 | 必須 | #77 負責人裁定；KD-72 |
| RPT-R19 | 樣板 sample 只能使用「示範公司」「DEMO」等虛構資料；不得納入任何真實公司、人名、業主資訊、本機路徑或客戶成品。 | 必須 | KD-73、#108 工作單 |
| RPT-R20 | ReportSeries、ReportSequence、Report、revision、產製嘗試、快照、樣板、樣板版本、勾選保存、公司角色映射、照片引用與報告事件（`report_events`）之資料表欄位及關聯，以及 Project 上與報告相關的兩個新增欄（預設樣板、編號起始號）由本規格定義，其他規格只引用本規格，不得重複定義。ReportSeries 的系列識別、編號保留／釋放與部分唯一索引、ReportSequence 的專案配號高水位，以及 Report 的 `(series_id, revision)` 唯一約束屬規格設計，詳見資料章節。 | 必須 | 開工門檻 G-07；本規格資料章節；系列資料模型為規格設計 |
| RPT-R21 | 草稿取消時必須釋放該草稿的勾選照片引用。規格設計：初版尚無已核發 revision 時，在同一交易將 Report 留作已取消 tombstone，並設定所屬 ReportSeries.released_at 以釋放編號；已釋放系列不可恢復或再建 revision。以原編號重建時建立新 series_id 與 REV.1，舊系列及 tombstone 仍保存。新版草稿沿用既有系列，不釋放該編號；已取消 revision 在同一 series_id 內永不重用，下一份草稿 revision 取該系列最高已核發或已取消 revision 加一。已核發版不得取消。取消的草稿不占版次字母（RPT-R31）。本規格的 REV.n 一律指內部流水序 `revision`＝n，不是版次字母。 | 必須 | KD-57、KD-75；取消保留規則為規格設計 |
| RPT-R22 | 報告頁籤與挑選頁：專案的「報告」頁籤與挑選頁依 RPT-R24 的角色門檻開放（挑選與建立限工程師以上；查閱人員只見已核發現行版，沒有可看的報告時顯示「目前還沒有可看的正式報告」，不顯示權限錯誤）。挑選頁以查驗單為列（RPT-R01、R41），顯示名稱、類型、系統、位置、實際檢查日、符合／不符合／不適用數、尚未改善完成的缺失數與已被哪些報告收錄；篩選條件見 RPT-R01，起日晚於迄日拒絕套用並保留目前選取。選取只存在目前畫面，不建立 Report、ReportSelection 或檔案，按「下一步」才原子建立草稿（見 R3 表單契約）。未完成、已作廢與不同檢查層級的查驗單仍可見但不可選並說明原因；全選只作用於目前篩選結果中的可選項目，層級衝突時全選停用並說明。即時摘要顯示查驗單數、項次數、判定數及依照片 ID 去重後會放進報告的照片數（總覽照片，或連到已收錄項次的照片；沒連到項次的非總覽照片不計，並逐張標示「未連結到已選項次，不會放進報告」）。展開查驗單可唯讀檢視項次與照片，縮圖可開啟原比例檢視；照片影像仍走受保護的 Evidence 讀取 URL 與既有授權，不得暴露 storage key，載入失敗顯示佔位且不重複自動請求。桌機摘要置右、手機置於內容下方，依 UDS-R06、R11、R27、R38、R39 於 375px 與 1280／1440px、淺色與深色主題可讀可操作。空報告頁顯示「還沒有報告。先勾選要放進報告的查驗單。」。來源每個項次帶判定結果 id（`result_id`，未判定為 null）與量測 id 清單（`measurement_ids`），供產製請求逐層勾選。「產生報告」對沒有權限或未勾選者停用，並以 `aria-describedby` 關聯原因說明。 | 必須 | 範圍：負責人直接指示（#1089、#1090）；UDS-R06、R11、R27、R38、R39；v0.8.0 總計畫（#1302） |
| RPT-R23 | R2 初次產製請求必須建立新的 Report 草稿、獨立 attempt 與不可變 View Model snapshot；同一 snapshot 必須同時作為 DOCX renderer 的輸入，並由該 DOCX 位元組轉換 PDF。兩檔必須各自保存 storage key 與 SHA-256，僅兩檔完成後才轉為待核發並可下載。Report／attempt 建立後的產製失敗（含選用照片缺檔、損壞或 hash 不符）必須列出問題 photo ID（若有）、不提供半成品，並在同交易留下失敗 attempt 與 `report.generation_failed` 稽核事件。規格澄清（#1119，協調者判斷，非負責人裁定）：產製交易切成短交易，不得讓寫入交易跨越檔案 I/O——Report、RUNNING attempt 與快照先提交；DOCX 渲染、PDF 轉換與 Storage 寫入在無開啟寫入交易下進行；完成預覽另以新的短交易提交：先鎖報告列，再依鎖序（見[鎖序](#lock-order)）鎖來源檢查表與單，之後以條件式更新搶占仍為 RUNNING 的 attempt（已被 lease 回收者回 409，錯誤碼為 `ErrorCode.REPORT_ATTEMPT_SUPERSEDED`，不補寫失敗紀錄），再重算目前來源修訂（PostgreSQL 上先鎖報告列，再以共享鎖依鎖序鎖住雜湊讀到的檢查表與單，沿用來源寫入者的鎖序，使修訂檢查到提交之間來源寫入者需等待；SQLite 由全域寫鎖涵蓋），與快照不符即視為來源已變，依 RPT-R11／R12 記失敗並回 409（`ErrorCode.REPORT_SOURCE_CHANGED`），清除新檔，且標過期、禁止核發；鎖持有到提交為止，失敗時清除未發布檔案，並以新的短交易同成同敗地提交失敗 attempt 與稽核事件。renderer 的任何非預期例外同樣記為 `GENERATION_FAILED`；輸出 DOCX 時移除 XML 1.0 不合法字元（來源紀錄不改）。失敗紀錄本身寫入失敗或程序中斷時，已提交的 attempt 維持 RUNNING，於 lease 到期後回收：沒有背景排程，改在同專案發起產製與讀取報告預覽時，先以條件式更新搶占並呼叫既有的 `expire_preview`，依 RPT-R11／R12 回起始狀態、保留舊預覽並標過期、attempt 記 `LEASE_EXPIRED`，並寫一筆 `report.generation_failed` 稽核；重複或並行呼叫只回收一次，未過 lease 的 RUNNING 不動（RPT-AC23）。為保護 LibreOffice 與主機資源，每個應用程式行程同時進行的產製上限 2 個、單一使用者 1 個，超過即回 429（錯誤碼為 `ErrorCode.REPORT_GENERATION_BUSY`，附 `Retry-After`，不建立草稿）；單次請求的 `selections` 上限 10,000 筆，超過回 422。預覽下載回應附 `X-Content-Type-Options: nosniff`。DOCX 內嵌圖縮小後，無透明度者以 JPEG（品質 88）編碼，有透明度者維持 PNG；快照位元組與 SHA-256 仍不改（RPT-R16）。內建樣板初始化若在有效 template version 建立前失敗，回安全服務錯誤，不建立 Report、attempt 或事件。每次 R2 請求建立新草稿；同一草稿重產與已核發生命週期不屬 R2。依負責人 B1 裁定，後續 R3 的同報告重新產製沿用報告編號並建立新 attempt 與 snapshot。權限暫用既有 `project_inspection_item.edit`，Admin 沿用既有通行規則；不得新增權限碼。前端（#1121，協調者判斷）：為每個勾選項目送出項目、全部項次、各項次的判定結果與量測，以及可用照片（總覽照片，或連到已勾選項次的照片；未連到項次的非總覽照片不送）；進度、失敗原因（429 附等待秒數、409、422 逐張列出問題照片、503 依失敗分類）與預覽下載連結只呈現本次操作的狀態，不顯示持久清單或過期標示，這需要 R3 的讀取 API；下載連結為一般連結並補部署前綴（DPL-R09）。 | 必須 | R2 切片依 #899（2026-12-14）；同快照依[負責人 B1 裁定（#95）](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7682758889)；缺／壞照片依[負責人 B2 裁定（#77）](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7682759186)；暫用權限與切片範圍依 #899（協調者判斷，非負責人裁定） |
| RPT-R24 | 報告存取與操作依專案四角色及系統管理例外分權：已核發現行版本查閱限查閱人員以上；歷史、草稿、被取代版本及版次與更正紀錄查閱限查核人員以上；草稿產製、編修及重產限工程師以上；核發、作廢、建立新版、登記送出／業主回覆／紙本退回，以及設定專案預設樣板與編號起始號限專案經理。報告樣板的上傳與管理依樣板管理權（沿用 `template-system` 既有的「範本管理權」，對象是報告樣板），該權限本身不授予報告內容讀取；Admin 例外依系統管理規則。權限碼沿用 `report.read`、`report.read_history`、`report.generate`、`report.issue`，不新增。 | 必須 | [#1071 B4](https://github.com/speko-tw/inspect-flow/issues/1071)、[#1089](https://github.com/speko-tw/inspect-flow/issues/1089)；#1172 |
| RPT-R25 | Project 結案時查核資料唯讀，報告仍可新增草稿、重產、核發、建立新版及作廢，且沿用 RPT-R24 角色門檻與 RPT-R12／RPT-R14 快照檢查；Project 封存時報告與查核資料全部凍結，只能查看、下載及重新打包既有成果。移出線上系統前，#1105 上線前顯示未匯出紅字與另存確認但不硬擋；#1105 上線後必須先匯出已核發報告，Admin 得填理由例外並留紀錄。該例外不豁免完整封存包驗證、交付指定保管人及存放位置登記。一般移出申請自提出日起 30 天冷靜期，重開或內容變動取消；測試／示範專案僅在提交時確認從未核發報告得直接刪除。移出不刪除已核發報告，只移除線上副本並留目錄卡；正式銷毀另須保存期滿、無保全且經核可，無保存期限依據時不得銷毀。公司刪除政策依 DOM-R75／R93，不 cascade 報告。 | 必須 | [負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)、RPT-R24；[#903](https://github.com/speko-tw/inspect-flow/issues/903) |
| RPT-R26 | 每次產製必須建立同一報告編號下的新產製 attempt，保存不可變來源快照及其雜湊；DOCX 與 PDF 必須由同一快照產生。來源或表單修訂改變時，既有草稿標示過期；過期草稿不得核發，須以新 attempt 重新產製並通過現有來源 revision 檢查。 | 必須 | [#95](https://github.com/speko-tw/inspect-flow/issues/95)、PR-06、PR-15 |
| RPT-R27 | 產製遇到缺失或毀損的必要照片時必須失敗，列出每張缺損照片及所屬項目；不得以空白圖、占位圖或略過照片繼續產製。報告不得新增「照片已調整」標示或使用者開關。 | 必須／不得 | [#77](https://github.com/speko-tw/inspect-flow/issues/77)、[#87](https://github.com/speko-tw/inspect-flow/issues/87) |
| RPT-R28 | 報告「檢查人員」必須取任務完成當時保存的資料，與現場任務詳情共用同一個判斷（KD-51、CMV-R22）：非代登印完成者的完成當時姓名快照；代登印實際檢查人，並在同一欄標明「代登：登錄者姓名」（登錄者即完成者的快照姓名），兩者都放在既有的檢查人員欄，長姓名與外部單位名稱在欄內換行，不得破版。不得讀目前帳號資料：之後改名、停用或刪除（個資清除）都不改變已保存的結果，也不把已清除的個資印回來。舊任務沒有完成者快照時不得猜測或印錯人，固定印「（舊資料，未記錄）」；刪除帳號流程替沒有快照的舊任務補寫的「最後可得姓名」（`name_source` 為 `pre_deletion_last_known_name`）不是完成當時的快照（DOM-R93），報告視同沒有記錄：檢查人員印「（舊資料，未記錄）」，代登任務的登錄者標「登錄者未記錄」；現場任務詳情維持既有行為，沿用補寫的姓名。自訂樣板的 `{{檢查人員}}` 維持只印姓名，代登資訊由新欄位 `{{代登資訊}}`（非代登為空）另行提供。這項規則不納入來源修訂雜湊，不會讓已核發報告的檔案或狀態改變；修正前產生的預覽快照維持當時內容，改版後舊預覽是否一律過期、須重新產生，由 #1270 的格式版本機制決定，本規則不自行實作。 | 必須／不得 | [KD-51](../../intents/03-decisions-and-stack.md#kd-51)、[KD-76](../../intents/03-decisions-and-stack.md#kd-76)；欄位格式、舊資料文字與新欄位為協調者判斷，可推翻（#1264，非負責人裁定） |
| RPT-R29 | 內建版面產出的 Word 與 PDF 檔案屬性：標題用報告名稱，沒有名稱用「文件編號 工程名稱」，先去除控制字元、收斂空白並限 200 字；作者與最後修改者留空；說明不得留產生工具的預設字樣；Word 的建立與修改時間取快照的 `generated_at`，同一快照重試必須得到位元組相同的檔案（輸出前固定 ZIP 封裝時間）；正式檔另有 `issued_at` 這個快照外輸入，同一快照且 `issued_at` 相同才保證位元組相同，核發重試取新的 `issued_at`；PDF 由轉檔程式寫入，標題與作者同上，但建立與修改時間是轉檔當下，不承諾取快照時間，重試也不承諾位元組相同。內建樣板的內容不得為此更動（以 SHA-256 辨識）。自訂樣板的產出套用相同規則，並清除樣板檔案自己的其他屬性，見 R5。 | 必須／不得 | 協調者判斷，可推翻（#1264，非負責人裁定） |
| RPT-R30 | 報告的標題一律是每張查驗單的檢查表名稱，簽名欄依該查驗單的檢查層級顯示，不再把二級印成自主檢查：一級（自主檢查）印「現場檢查人員」「品管或工地負責人」；二級（抽查（驗），監造方專案）印「現場檢查人員」「監造單位代表」（角色名稱待確認，仍由樣板列舉並留白，RPT-R18）。內建版面依 `inspection_level` 切換簽名欄，自訂樣板可取得檢查層級欄位。不再顯示「沿用承攬方格式」的提示，一份報告不得混合檢查層級（RPT-R04），所以同份報告簽名欄一致。 | 必須 | 協調者判斷，可推翻（#1265 已併入 #1308；非負責人裁定）；KD-51 |
| RPT-R31 | 版次字母：`Report.letter_index`（1＝A、26＝Z、27＝AA，畫面、表頭、頁尾、檔名只出現字母）只有在業主高層退回紙本後才進位。新版草稿的 `letter_index` ＝ 前版 `letter_index`＋（同系列、與前版同字母的任一份 Report 有未作廢的紙本退回登記 ? 1 : 0）；前版指同系列最近一份已核發或已被取代的 Report，初版為 1。其他更正（送出前更正、業主不接受查驗申請後補件、送出後發現錯誤）一律同字母。取消的草稿不占字母，也不影響下一份草稿的字母。字母與送出次數合稱「編號推導值」，在建立新版草稿與每次產製快照時推導並寫入快照；登記或作廢事件時，同交易重算進行中的工作版欄位，值有變就標預覽過期並記原因 `numbering_changed`（清單與詳情說「版次或送出次數已更新，請重新產生預覽」，不得說成查核資料有修改）。核發時在鎖內以「快照內的字母與送出次數」對照當下推導值，這個比對先於一般過期判斷；不符回 409 `report.numbering_changed`、標預覽過期，重新產生預覽後才可核發。核發後固定。內部 `revision` 保留為同系列的流水序（RPT-R10、R21），不印也不顯示。 | 必須 | KD-86；#1172 v0.8.0 範圍補充；字母推導與重驗時點為規格設計 |
| RPT-R32 | 送出次數：`Report.send_no` ＝ 同系列、同字母中，其他已登記送出（`sent_on` 非空；登記被作廢者已清空，不算）的 Report 份數＋1。與字母同屬編號推導值：建立草稿時暫算，每次產製快照時重算並納入快照與來源修訂雜湊；登記或作廢事件時同交易重算進行中的工作版；核發時依 RPT-R31 以快照值重驗；核發後固定，之後的登記不改它。預覽與正式檔的頁尾都印「第 N 次送出」，正式檔檔名帶 `_第N次送出`，版次欄只寫字母。系統看不到紙本是否寄出，只依登記計算；未登記視為沒送出，漏登會讓兩份印成同一次，更正對話框（RPT-R34）必須明寫此限制。 | 必須 | KD-86；#1172 v0.8.0 範圍補充；固定時點為規格設計 |
| RPT-R33 | 登記事件：登記送出、業主接受／不接受（原因必填）、紙本退回，由專案經理（Admin 例外）登記，寫入只增不改的 `report_events`，送出另記在 Report 的送出資訊（`sent_on`、`sent_by`、`sent_by_name`）。這些是紀錄事件，不是 Report 狀態：不改狀態、不擋核發、更正與下載。規則：(1) 送出只能登記在同系列現行已核發版，一份同時至多一筆有效登記，被取代的舊版不可事後補登（補登時機是更正開始時的詢問，RPT-R34）；(2) 業主接受或不接受登記在同系列「最近一份已送出且未作廢登記」的 Report（內部流水序最大且 `sent_on` 非空者，不要求是現行版：例如第 1 次已送出、第 2 次已核發未送出時，第 1 份的回覆仍登記在第 1 份），一份同時至多一筆有效登記（兩者擇一），不接受的原因必填、上限 2000 字；(3) 紙本退回登記在同一份對象，一份同時至多一筆有效登記，意見選填；同字母任一份有有效退回，下一版就進位（RPT-R31）；(4) 發生日 `occurred_on` 為台北日曆日，預設今天，不得晚於今天；送出日不得早於該份的核發日，回覆與退回不得早於該份的送出日，違反回 422 `report.event_date_invalid`（更正時的 `previous_sent_on` 同樣檢查）；(5) 操作者姓名於登記時存入，不隨帳號更名改變；(6) 誤登記的出口：專案經理可作廢自己專案的登記事件（送出、接受、不接受、紙本退回），原因必填；作廢以追加一筆 `EVENT_VOIDED` 事件表示，不改不刪原事件；作廢送出時同交易清空該份的送出資訊，次數與字母的推導排除已作廢者，並重算進行中的工作版（RPT-R31、R32）；同系列之後已有新版核發（`ISSUED` 或 `SUPERSEDED`）時不可作廢，回 409 並指出原因；已有依附的有效登記（回覆或退回依附於送出）時須先作廢依附者；作廢後可重新登記（唯一性見資料章節）；(7) 業主簽回的掃描檔不在本版，之後處理。 | 必須 | KD-86；#1172；登記限制為規格設計 |
| RPT-R34 | 更正流程：只有現行已核發版可建立新版。新版沿用文件編號，字母與送出次數依 RPT-R31、R32 推導。開始更正時，若前版尚未登記送出，請求必須帶 `previous_sent`：`true` 時同交易補登前版送出（發生日可指定、預設今天）；`false` 時前版事後在歷程與清單顯示「未送出，已換掉」。前版已登記送出時不得帶 `previous_sent`（422）。新版成功核發前，舊版維持現行且可下載（RPT-R15 不變），報告詳情與清單顯示「正在更正」橫幅；新版核發後舊版轉為已被取代，仍可依 RPT-R24 下載。已核發檔的位元組不改、不加浮水印或標示，「已被取代」「更正中」「未送出」只用畫面橫幅與標籤呈現。修訂說明畫面必填（API 選填，沿用 #909）。開始更正、取消草稿、核發各寫一筆事件。 | 必須 | KD-86、KD-57；#1172；舊版不加浮水印為v0.8.0 總計畫（#1302） |
| RPT-R35 | 清單一份一列：報告清單每個文件系列只占一列，列出代表版本——有現行已核發版就是它，否則是最新的草稿或待核發版；已取消的 tombstone 不列。同列顯示字母、送出狀態（還沒送出／第 N 次送出與日期）、最近一次業主回覆或紙本退回；有進行中的工作版時顯示「新版編輯中」與工作版字母，查閱人員只看得到已核發版，不顯示草稿與工作版。具查核人員以上資格者同列有「紀錄 n 筆」入口（RPT-R36）。排序依系列建立時間與系列 ID 降冪，cursor 沿用 API-R08。 | 必須 | KD-86；#1172 |
| RPT-R36 | 版次與更正紀錄頁：獨立一頁，由清單與詳情進入，限查核人員以上（`report.read_history`）；查閱人員與無權者看不到入口，API 回 403。頁面分兩段：「對外版次」列送出、業主接受或不接受與原因、紙本退回與其作廢（原事件保留並標「已作廢」，作廢事件列出原因）；「內部更正與送出次數」列建立、開始更正、取消草稿、核發與換掉的舊檔。每列顯示時間、事件、操作者、原因或業主意見、對應檔案的下載入口。預覽序號（預覽 1、2、3）以同系列、快照內字母相同的「不重複 `snapshot_id`」（取自成功的產製嘗試，依完成時間排序）的名次推得；核發產製的嘗試沿用預覽的快照，不另計，所以更正後不會跳號；只在內部段與詳情顯示，不寫成事件、不印在任何檔案或檔名，查閱人員看不到。紀錄只增不改。 | 必須 | KD-86；#1172；預覽序號只供內部（v0.8.0 總計畫，#1302） |
| RPT-R37 | 專案預設樣板與編號起始號：專案可設預設報告樣板（`projects.default_report_template_id`，限全域樣板或本專案樣板，可為空），建立報告時自動帶入其使用中版本並可更換；預設樣板被移除或無使用中版本時，退回系統最新內建版面並提示，不默默改用別版。專案可設編號起始號（`projects.report_number_start`，正整數，可空）：預設序號不低於起始號，起始號只能往上調，不回收已配發的號碼（RPT-R10）。兩項由專案經理設定並寫稽核。 | 必須 | v0.8.0 總計畫（#1302）（樣板保留、編號組合沿用並可設起始號）；欄位為規格設計 |
| RPT-R38 | 選配頁與整份輸出順序：選配頁為送審面單（`cover`）、查驗申請單（`application`）、空白業主查驗表（`owner_form`），記在 `Report.optional_pages`（JSON 字串陣列），改動屬表單修訂（`form_revision`＋1、預覽過期）並進快照。新草稿預設沿用同專案上一份未取消報告的勾選，沒有上一份就不附。內建版面的整份輸出順序固定為：送審面單、業主查驗表、查驗照片、查驗申請單、自主檢查表、查驗照片，未選的頁略過；其中第一組查驗照片屬業主查驗用，v0.8.0 沒有資料來源，本版略過（定案），業主線上查驗（v0.8.1）才會出現。附圖（#1162）排最後，可延後。空白業主查驗表每張收錄的查驗單一個區塊，逐檢查項目一列（項次、查驗項目、標準、位置，與自主檢查表同一來源），結果、簽名、日期、備註留白，不印任何查核結果、不記錄業主結果。送審面單與查驗申請單的欄位待確認，版面可更換。自訂樣板沿用樣板自己的版面，不因這些選項增頁，報告表單須如實提示。 | 必須 | v0.8.0 總計畫（#1302）；#1285；欄位待確認 |
| RPT-R39 | 缺失與改善的列印與提醒：內建版面對每一處有收錄、且其不符合判定也有收錄的缺失印一列（依缺失模型一處一筆、一個項次可多筆），顯示最新一次改善紀錄的狀態（待處理、改善中、已改善，沒有改善紀錄印待處理）、登記日、登記人、改善說明與改善照片張數，改善照片本身不印，預定改善日不印；初查欄（項次、說明、嚴重度）永遠照印不符合；複查日期、複查人員、簽名留白；表尾固定「登記日為系統登記時間；是否改善完成以複查人員簽名與業主確認為準。」。最新一次的識別、狀態、說明、時間與登記人納入來源修訂雜湊（只計該項次與其判定都有收錄者），因此登記改善會讓待核發預覽過期，說明寫「改善狀態有更新」並指出項次；只上傳改善照片、尚未登記時不過期。有尚未改善完成（待處理或改善中）的缺失時，產生與核發前提醒件數，只提醒不阻擋。已核發檔不變，要更新就出新版。 | 必須 | KD-65；#1274；#1140；缺失欄位名稱以缺失規格為準 |
| RPT-R40 | 快照格式 2：v0.8.0 的報告快照與雜湊格式整版只升一次（1→2），由報告線統一負責，其他規格與 PR 不自行改版號；改動項目見[快照格式版本](#snapshot-format)的格式 2 清單。格式 1 的預覽升級後一律依既有規則顯示「系統已更新，請重新產生預覽」。 | 必須 | KD-86；#1270 機制 |
| RPT-R41 | 從查驗單產生收錄：(1) 整張展開——以查驗單為單位選取時，伺服器展開成該查驗單的全部節點（項次、判定、實測、照片、註記）並預設全選，可再展開取消個別項次與照片，取消的選擇沿用 RPT-R03 的兩層判定；(2) 依系統與類型各做一份——所選查驗單依（系統名稱，類型）分組，每組一份報告草稿，一次最多 20 組，全部成功或全部不建立；(3) 可混合類型與系統、重複收錄已在其他報告的查驗單，只提醒不阻擋；不同檢查層級（RPT-R04）一律阻止。 | 必須 | v0.8.0 總計畫（#1302）；KD-72 |
| RPT-R42 | 作廢與報告的互動：被現行已核發報告收錄的查驗單不可作廢，查驗單端回 409 `inspection_task.in_issued_report`（`details` 為 `{report_id, report_number}`）；只被草稿、產出中或待核發報告收錄時，作廢同交易把它移出這些報告的收錄、預覽標過期並說明「收錄的查驗單已作廢」，移出後恢復查驗單不會自動加回；移出後報告沒有任何查驗單時不得產生。產出中的報告被移出後，其收尾提交依來源修訂不符回 409 `report.source_changed`。已被取代的歷史版不擋也不改。鎖序依[鎖序](#lock-order)：作廢必須先鎖報告、再鎖單。報告端提供三個服務函式（由報告線 B3 實作），查驗單的作廢任務只呼叫：(1) `report_refs_for_tasks(db, task_ids, *, include_unissued: bool)` 回傳每張查驗單的 `{task_id: [{id, number, state}]}`（只含未取消且未被取代者）；`include_unissued=False`（查閱人員的清單，只含已核發的現行版，RPT-R24）或 `True`（查核人員以上的清單與作廢守門，含草稿、產出中、待核發）；(2) `lock_open_reports_for_task(db, task_id)` 在鎖單之前呼叫，查出收錄該單的草稿、產出中與待核發報告，依 id 升冪鎖住並回傳 ID；(3) `detach_task_from_open_reports(db, task_id, report_ids, actor)` 在已鎖單之後呼叫，鎖後重查收錄集合，若與 (2) 不同（有報告新增或移除收錄）就丟出可重試例外，呼叫端整筆回滾並最多重試 2 次，仍失敗回 503 `server.busy`；成功則移出並標預覽過期。 | 必須 | KD-87；v0.8.0 總計畫（#1302） |
| RPT-R43 | 升級（v0.7.7→v0.8.0）：報告資料清空、結構原地加欄，不寫回填與相容程式。分工：查驗域 migration（M2，資料線）先依外鍵順序刪除報告域八張表（`report_photo_references`、`report_photo_blobs`、`report_selections`、`report_company_role_mappings`、`report_generation_attempts`、`report_snapshots`、`reports`、`report_series`）的資料列，再重建任務域；循環外鍵 `reports.snapshot_id` 與自我外鍵 `supersedes_report_id` 先清空再刪，報告表結構不 drop。報告線的 M3 只加欄（`reports` 六欄、`projects` 兩欄）與新表 `report_events`，依賴 M2，兩者同一升級窗口、不單獨部署。保留報告樣板與其版本、樣板租約、`report_sequences` 編號高水位、稽核紀錄與其他保留表。新欄一律有伺服器預設值，使 SQLite 與 PostgreSQL 的 ADD COLUMN 都能執行。保護閘門依查驗單總規格：第一支 0.8.0 migration（M1）開頭與 M2 開頭各查一次，查驗單或報告域八張表任一有資料列、又沒有設定 `INSPECTFLOW_ALLOW_DOMAIN_RESET=1` 時中止並要求先備份，中止時資料庫版本與資料維持升級前。M2 刪除報告資料列之前，由資料線在同一支 migration 內先把所有系列的文件編號（含已釋放、手改過者）依 RPT-R10 的結尾三段規則解析，把各專案、各「系統代碼＋文件類型」範圍的 `report_sequences` 高水位推到已出現的最大流水號（解析不出或超過上限者略過），使升級後的自動配號不再發出已出現過的號碼（例如手改成 -050 後清空系列，不會再配出 050）；解析規則以純 SQL／Python 實作、不依賴應用程式模型。migration 只處理資料列，不刪 Storage 檔案；孤兒檔由維運盤點處理。這是 RPT-R15 唯一的一次性例外，0.8.0 之後的升級一律保留資料。 | 必須 | v0.8.0 總計畫（#1302）（升級）；孤兒檔處置為規格設計 |
| RPT-R44 | 承包廠商與監造單位：建立草稿時依 RPT-R09 的順位預填 `contractor`、`supervisor` 兩個角色（專案相關公司設定→報告人所屬公司映射→留空），寫入 `ReportCompanyRoleMapping`；報告人可在表單更換公司或逐欄覆寫（不回寫專案或公司）。兩個角色的公司與覆寫欄值進快照的 `company_roles`，並納入來源修訂雜湊，所以改專案相關公司或公司資料會讓待核發預覽過期（RPT-R12）。詳情回傳 `company_roles`，表單 PATCH 可整包取代這兩個角色（API 契約第六項）。自訂樣板的 `承包商`、`承商` 欄位沿用同一個承包廠商來源；協力廠商欄不在本版。 | 必須 | #904（已併入 #1308）；RPT-R09 |

## 資料

`report-delivery` 是下列資料表欄位與關聯的唯一來源；`domain-model` 與 `state-machines` 只引用本節，不重複定義欄位或狀態。所有 ID 欄位皆為 UUID；`created_at`、`updated_at` 等共用稽核欄位依 `domain-model` 規則。

| 實體／資料表 | 欄位 | 關聯及唯一約束 |
|---|---|---|
| ReportSeries | `id`、`project_id`、`document_number`、`released_at`（nullable） | 屬於一個 Project；`id` 為不可變系列識別，`(id, project_id)` 為複合外鍵的唯一目標；部分唯一索引 `(project_id, document_number) WHERE released_at IS NULL` 僅保留未釋放系列的編號。已釋放系列保留歷史編號與 tombstone，不可恢復或新增 revision；已有已核發版的系列不得釋放或改號。初版表單改號時原子更新系列編號並檢查此索引；Report 不另存可分歧的編號副本。 |
| ReportSequence | `id`、`project_id`、`last_sequence` | 每個 Project 至多一列；`project_id` 外鍵指向 Project 且唯一。`last_sequence` 保存已配發序號高水位，範圍為 0～2,147,483,647，採 SQLAlchemy `Integer`；超出此範圍的數字文件標籤仍依 RPT-R10 作為自訂文件編號，不參與高水位。預設序號到達上限後，後續自動配號回傳受控的 `NUMBER_SEQUENCE_EXHAUSTED`。 |
| Report | `id`、`series_id`、`project_id`、`revision`、`status`、`template_version_id`、`snapshot_id`、`form_revision`、`name_override`、`text_overrides_json`、`replaced_template_version`（nullable）、`preview_docx_storage_key`、`preview_pdf_storage_key`、`issued_docx_storage_key`、`issued_pdf_storage_key`、各檔 `sha256` 與 nullable `byte_size`、`created_by`、`issued_by`、`issued_at`、`supersedes_report_id` | `name_override` 保存本報告名稱文字；`text_overrides_json` 僅保存本報告表頭、說明及其他表單文字欄位的字串覆寫，不得包含查核結果、實測值或照片；未覆寫欄位依樣板及來源產生。屬於一個 ReportSeries 與 Project；`(series_id, project_id)` 外鍵指向 ReportSeries 的 `(id, project_id)`，禁止跨專案；文件編號由系列讀取。引用一個樣板版本及快照；`(series_id, revision)` 永久唯一（含已取消 tombstone），不設 `(project_id, document_number, revision)` 全域唯一；每個 storage key 唯一；`supersedes_report_id` 自我關聯至同一系列前版 Report；每系列至多一個現行已核發版本。 |
| ReportGenerationAttempt | `id`、`report_id`、`idempotency_key`、`snapshot_id`、`status`、`origin_status`、`started_at`、`finished_at`、`error_code`、`lease_expires_at`、`worker_heartbeat_at` | 多筆 attempt 屬於一個 Report；引用一個快照；`(report_id, idempotency_key)` 唯一；預覽產製的 `origin_status` 保存開始時的草稿或待核發狀態，失敗、取消執行或 lease 逾時時據此返回；與取消整份草稿分開。 |
| ReportSnapshot | `id`、`report_id`、`form_revision`、`source_revision_hash`、`data_snapshot_json`、`snapshot_sha256`、`created_at` | 多筆不可變快照屬於一個 Report；`report_id` 引用 Report；`(report_id, form_revision, snapshot_sha256)` 唯一。 |
| ReportTemplate | `id`、`project_id`（nullable）、`name`、`description`、`metadata_revision`、`is_builtin`、`version_chosen_at`（nullable）、`active_version_id`、`created_by` | 全域或屬於一個 Project；`(project_id, name)` 於相同作用域唯一（全域與 Project 範圍分別維持唯一）。 |
| ReportTemplateVersion | `id`、`template_id`、`version`、`docx_storage_key`、`mapping_json`、`is_system`、`change_note`、`removed_at`、`upload_request_id`、`content_sha256`、`created_at`、`created_by` | 多版本屬於一個 Template；`(template_id, version)` 唯一；檔案與 mapping 不可變；移除只加 tombstone，版次不重用。 |
| ReportTemplateLease | `id`、`version_id`、`expires_at`、`created_at`、`updated_at` | 短交易取得／釋放使用租約；檔案 I/O 期間不持資料庫寫鎖，有效租約阻擋版本移除。 |
| ReportSelection | `id`、`report_id`、`source_record_id`、`selection_type`、`selected`、`display_order` | 多筆選擇屬於一個 Report；`(report_id, source_record_id, selection_type)` 唯一；來源 ID 指向所選查核項目、項次、內容、照片或註記。 |
| ReportCompanyRoleMapping | `id`、`report_id`、`role_key`、`company_id`（nullable）、`field_overrides_json`、`source_revision` | 多個角色映射屬於一個 Report；`(report_id, role_key)` 唯一；Company 可供多個 Report／角色引用。 ReportCompanyRoleMapping.company_id 採可空 FK／ON DELETE SET NULL，替換現有 RESTRICT 的阻擋；原 Company UUID 與報告欄值仍由快照保存，FK 不是唯一顯示來源。有引用公司依 DOM-R75 只永久退場，保留該 FK／關係，不改已核發檔案或快照；實體刪除分支不得連帶刪除 mapping／報告。 |
| ReportPhotoBlob | `id`、`project_id`、`sha256`、`storage_key`（UUID）、`byte_size`（nullable） | `(project_id, sha256)` 與 `storage_key` 各自唯一；同專案相同原始內容只保存一份，跨專案隔離。legacy size 未驗證前為 `NULL`；`storage_key` 維持 Storage 平面 UUID。 |
| ReportPhotoReference | `id`、`report_id`、`evidence_id`、`source_sha256`、`blob_id`（nullable）、`report_storage_key`（nullable legacy key）、`issued` | 多筆照片引用屬於一個 Report 並連結 Evidence；`(report_id, evidence_id)` 唯一；新引用指向共享 blob，保留 legacy key 供安全回填／相容，該欄不再唯一。引用數以實際 reference 列計算。 |

Report 檔案為預覽與正式 DOCX/PDF storage key、各自 SHA-256 與實際 byte size（舊資料未知時允許 `NULL`）；只有核發版本可有正式檔案。Snapshot 保存所選內容、欄位值、公司資料與照片位元組及 SHA-256；檔案保存於 Storage，不把二進位內容放入關聯式資料庫（PR-02）。以上欄位及唯一約束均屬本規格設計，實作不得把資料表歸屬交由 `domain-model` 裁定。

### v0.8.0 新增欄位與資料表

報告表的資料在升級時由 M2 清空、M3 原地加欄（RPT-R43）；以下欄位與表由本規格定義，`domain-model` 只引用。所有新增的 NOT NULL 欄都有伺服器預設值，使 SQLite 與 PostgreSQL 的 ADD COLUMN 都能執行。

**`reports` 新增欄**

| 欄位 | 型別 | 可空 | 預設 | 約束與說明 |
|---|---|---|---|---|
| `letter_index` | integer | 否 | 1 | `>= 1`；版次字母序（RPT-R31）；字母由它推導 |
| `send_no` | integer | 否 | 1 | `>= 1`；第 N 次送出（RPT-R32）；草稿與待核發為暫定值，核發後固定 |
| `sent_on` | date | 是 | — | 送出日（台北日曆日）；只有 `ISSUED`、`SUPERSEDED` 可有值；登記後不可改 |
| `sent_by` | UUID，FK `users.id` RESTRICT | 是 | — | 與 `sent_on` 同空同有 |
| `sent_by_name` | varchar(200) | 是 | — | 登記當時的姓名快照；與 `sent_on` 同空同有 |
| `optional_pages` | JSON（字串陣列） | 否 | `[]` | 元素限 `cover`、`application`、`owner_form`，不重複（服務層驗證）；改動屬表單修訂（RPT-R38） |

- CHECK `sent_consistent`：`(sent_on IS NULL) = (sent_by IS NULL)` 且 `(sent_on IS NULL) = (sent_by_name IS NULL)`，且 `sent_on IS NULL OR status IN ('ISSUED','SUPERSEDED')`。
- `(series_id, revision)` 唯一約束、每系列至多一個 `ISSUED` 的部分唯一索引、已核發檔不可覆寫都不變；同一字母可以有多份已核發檔。
- 新增索引 `ix_reports_series_letter (series_id, letter_index)`，供送出次數與字母推導。
- `revision_label` 不再由 `revision` 推導：畫面與快照的字母一律取 `letter_index`。

**`report_events`（新表，只增不改）**

| 欄位 | 型別 | 可空 | 約束與說明 |
|---|---|---|---|
| `id` | UUID | 否 | 主鍵 |
| `project_id` | UUID | 否 | FK `projects.id` RESTRICT |
| `series_id` | UUID | 否 | `(series_id, project_id)` 複合 FK 指向 `report_series(id, project_id)` |
| `report_id` | UUID | 否 | `(report_id, series_id)` 複合 FK 指向 `reports(id, series_id)`；事件所屬的那一份 Report |
| `kind` | varchar(30) | 否 | CHECK 限 `CREATED`、`REVISION_STARTED`、`REVISION_CANCELLED`、`ISSUED`、`SENT`、`OWNER_ACCEPTED`、`OWNER_REJECTED`、`PAPER_RETURNED`、`EVENT_VOIDED` |
| `audience` | varchar(8) | 否 | `EXTERNAL`／`INTERNAL`；CHECK：`SENT`、`OWNER_ACCEPTED`、`OWNER_REJECTED`、`PAPER_RETURNED`、`EVENT_VOIDED` 為 `EXTERNAL`，其餘為 `INTERNAL` |
| `occurred_on` | date | 否 | 事件發生日（台北日曆日）；內部事件取登記當天 |
| `note` | varchar(2000) | 是 | 原因、意見或修訂說明；CHECK：`kind NOT IN ('OWNER_REJECTED','EVENT_VOIDED') OR note IS NOT NULL` |
| `slot` | varchar(16) | 是 | 登記槽：`SENT`→`SENT`、`OWNER_ACCEPTED` 與 `OWNER_REJECTED`→`RESPONSE`、`PAPER_RETURNED`→`PAPER_RETURN`，其餘為空（CHECK） |
| `slot_no` | integer | 是 | 該 Report 在該槽的第幾次登記（含已作廢者）；`slot` 非空時必填且 `>= 1` |
| `void_of_event_id` | UUID，FK `report_events.id` RESTRICT | 是 | 只有 `EVENT_VOIDED` 有值，指向被作廢的登記事件；CHECK：`(kind = 'EVENT_VOIDED') = (void_of_event_id IS NOT NULL)` |
| `actor_id` | UUID，FK `users.id` RESTRICT | 否 | 操作者 |
| `actor_name` | varchar(200) | 否 | 登記當時的姓名快照，不隨帳號更名改變 |
| `payload_json` | JSON | 否 | 預設 `{}`；依 kind：`SENT`、`ISSUED` 為 `{"letter","send_no"}`；`REVISION_STARTED` 為 `{"letter","from_report_id","previous_sent"}`（`previous_sent` 為 true／false／null＝前版本來就已登記）；`REVISION_CANCELLED`、`CREATED` 為 `{"letter"}`；`EVENT_VOIDED` 為 `{"voided_kind"}` |
| `created_at` | timestamp | 否 | 登記時間（UTC） |

- 唯一索引：`uq_report_events_slot (report_id, slot, slot_no) WHERE slot IS NOT NULL`（部分唯一，SQLite 與 PostgreSQL 皆支援）擋掉並行重複登記；`uq_report_events_void (void_of_event_id) WHERE void_of_event_id IS NOT NULL` 使一筆登記至多被作廢一次。作廢後重新登記取下一個 `slot_no`，所以不被舊登記擋住；「同時至多一筆有效登記」由服務層在報告列鎖內檢查（有效＝沒有 `EVENT_VOIDED` 指向它）。
- 索引 `ix_report_events_series (series_id, created_at, id)`。
- 服務層與 API 沒有更新或刪除路徑（作廢是追加一筆新事件）；測試須證明這一點。事件與其來源動作（核發、更正、登記）同交易寫入，並與稽核事件同交易。
- 預覽序號不是事件，不入此表（RPT-R36）。

**`projects` 新增欄**

| 欄位 | 型別 | 可空 | 約束與說明 |
|---|---|---|---|
| `default_report_template_id` | UUID，FK `report_templates.id` RESTRICT | 是 | 專案預設報告樣板；服務層限全域或本專案樣板（RPT-R37） |
| `report_number_start` | integer | 是 | CHECK `>= 1`；預設序號的下限，只能往上調 |

**批次建立的冪等紀錄**：使用查驗單總規格的共用表 `idempotency_requests`（由資料線 M2 建立），以 `purpose = 'REPORT_BATCH_CREATE'` 區分；欄位為 `project_id`、`created_by`、`purpose`、`idempotency_key`、`request_fingerprint`、`response`、`resource_group_id`（本用途為空）、`undone_at`（本用途為空），`(project_id, created_by, purpose, idempotency_key)` 唯一，保留期限依該規格。報告線不另建請求表。

**資料清除與保留（RPT-R43）**：升級時由查驗域 M2 依外鍵順序刪除 `reports`、`report_series`、`report_snapshots`、`report_generation_attempts`、`report_selections`、`report_company_role_mappings`、`report_photo_references`、`report_photo_blobs` 的資料列（表結構保留，不 drop）；報告線的 M3 只加欄與建 `report_events`、`report_batch_requests`，依賴 M2；保留 `report_templates`、`report_template_versions`、`report_template_leases`、`report_sequences` 與稽核紀錄。


照片引用關係以報告與來源 Evidence ID 連結；只有已核發版本的照片引用註冊至 `field-evidence` checker，草稿引用不新增鎖。已核發版本的視覺內容以檔案及快照封存；已核發引用額外拒絕刪除與替換現場版。所有照片異動仍須通過 `field-evidence`／`completion-validation` 的既有權限與狀態守門，不能因報告引用而放寬或繞過。

## R4 後端核發契約（#905、#909）

後端切片提供核發、出新版、正式檔下載、歷史及照片守門；本 PR 另由 #909 串接核發畫面，介面契約見文末核發畫面切片。下列 API 與欄位為協調者實作判斷，可推翻；不新增已核發版作廢狀態，也不解除其他 OQ／G。

- 核發與新版共用 `require_project_writable(report=True)` 與交易鎖；結案保留報告操作，封存拒絕寫入但可讀取既有正式檔。核發在檔案階段後、來源細鎖前重新檢查，轉檔期間封存不得提交核發。
- `POST /projects/{project_id}/reports/{report_id}:issue`：請求必填 `expected_snapshot_id`（UUID），由使用者核對預覽時取得；缺少回 422，與目前快照不符回 409 `report.preview_changed`，不改資料、不標過期。經理或 Admin 將待核發版的同一不可變快照重產為無預覽標記的 DOCX／PDF。先在無寫入交易下轉檔、存檔並讀回校驗，再取得生命週期鎖、按 UUID 排序鎖報告列（新版與前版），檢查狀態後才依鎖序（見[鎖序](#lock-order)）鎖來源檢查表與單與系列，以來源／表單 revision、編號、快照 ID／SHA 與狀態 CAS 提交。失敗維持待核發、保留預覽及重試能力，清理新檔前重新確認資料庫未引用（含提交已生效但回覆中斷）；引用查詢失敗則保留供維運盤點。來源／表單異動標過期並回 409。重送或競態僅一方可成功；受既有產製上限限制的請求回 429。正式檔發布後清除已無引用的預覽。
- 照片先在檔案階段準備原始 bytes 副本，提交交易只掛接同專案 SHA blob 與已核發引用。既有共用 blob 的 ID／鍵必須仍與讀回校驗時相同；並行建立者若尚未驗證彼此副本，回 409 後重試，不在交易內讀檔。並行副本競爭回 `report.photo_retry`，不標過期；副本遺失則從已驗證來源準備新 UUID，提交時 CAS 更新 metadata。一般內業整理與維運重產均允許已核發引用（field-evidence D21／FEV-AC31、負責人 #95 裁定），已核發內容由快照保存；刪除與現場版替換仍被 checker 拒絕。
- `POST .../{report_id}:revise`：僅現行核發版可建立下一草稿，複製前版表單、公司欄位，並以 `resolve_report_selection` 將前版勾選對回目前有效來源；可對回的判定／量測改用目前 ID。對不回的勾選保留並在 `selection_issues` 列出，草稿仍可建立，產製前必須處理 blocking 問題，缺少判定不得產出空白正式報告。開始更正時依 RPT-R34 處理前版的送出登記與字母、送出次數推導。依 [#909 負責人留言](https://github.com/speko-tw/inspect-flow/issues/909#issuecomment-7802636266) 保存 `revision_note` 並於歷史回傳；選填、上限 2000 字為協調者判斷，可推翻；首尾去空白後為空存 null。已有未完成新版回 `report.revision_exists`；已核發版再次核發回 `report.already_issued`，草稿核發或其他核發／新版狀態不符回 `report.invalid_state`，與來源異動分開。取消版次不重用；新版核發成功才原子取代前版。
- `GET .../{report_id}/issued.docx`、`issued.pdf`：只提供已提交正式檔並檢查 SHA；現行版限查閱人員以上，被取代版限查核人員以上。檔名為 `{document_number}_{字母}_第{N}次送出.docx/.pdf`，使用 UTF-8 Content-Disposition 編碼（v0.8.0 API 契約第十二項）。
- `GET .../{report_id}/history`：限查核人員以上，同系列依內部流水序與 UUID 倒序，每份 Report 一列，欄位見 v0.8.0 API 契約第十一項。依 API-R08 使用不透明 `cursor`，`limit` 預設 50、範圍 1～200，回傳 `items` 與 `next_cursor`；游標只續接同系列不可變的版次列，錯誤或外系列游標回 422。依 API-R09，`issued_at` 一律 UTC、秒精度、`Z` 後綴。姓名於核發時存入 Report；既有未知姓名保留 null，不以現名冒充歷史快照。
- Report 新增 nullable `issued_by_name`（200 字）與 `revision_note`（2000 字），不回填舊列。核發完成／失敗沿用 ReportGenerationAttempt 保存終態與同一快照；核發失敗沿用 `report.generation_failed` 事件，不更動前版。
- 同交易登記 `report.issued`（狀態待核發→已核發）、`report.superseded`（已核發→被取代）、`report.revision_created`（前版 ID 與新版字母）。不將修訂說明或文件內容寫入稽核。

作廢仍缺少明確的合法轉移、已核發成果效力與現行版／照片引用處理契約；RPT-R24 的權限列不能推導出可執行行為。KD-57 已選擇出新版取代、RPT-R21 禁止取消已核發版，因此本切片不提供已核發作廢端點。

## 狀態轉移

協調者澄清（非負責人裁定，依常見做法先定，可推翻）：新草稿在首次產製前維持草稿狀態，不判為過期；草稿表單即時讀取最新來源，因此尚無預覽內容落差。首次產製建立 snapshot 時保存來源 revision/hash，此後才以該基準判定來源或照片異動造成的過期狀態。

| 目前狀態 | 動作／條件 | 結果狀態與副作用 |
|---|---|---|
| 草稿（表單） | 開始產製 | 產出中；保存 origin_status 為草稿，建立唯一 attempt 與不可變 snapshot，擷取表單及來源 revision/hash |
| 產出中 | snapshot、DOCX、PDF 或預覽 Storage 任一失敗 | 依 attempt.origin_status 返回：從草稿開始者回草稿，從待核發重產者回待核發；記錄失敗 attempt。前次成功預覽保留供檢視／下載並標為過期；若無前次預覽，不提供預覽下載。兩者均不可核發 |
| 產出中 | 同一 snapshot 的預覽 DOCX/PDF 均完成、可讀且 hash 已保存，提交時來源／表單 revision 仍一致 | 待核發；兩份預覽同一 snapshot hash，可下載／列印，清除過期標記 |
| 產出中 | 使用者取消工作且 worker 尚未成功提交 | 依 attempt.origin_status 回草稿或待核發；記錄取消 attempt，清理由該 attempt 產生且尚未提交的唯一 key；前次成功預覽依 RPT-R12 保留並標過期，禁止核發 |
| 待核發 | 重新產製預覽（含來源資料／照片異動後過期） | 產出中；不要求先改表單或增加 form revision，保存 origin_status 為待核發；建立唯一 attempt 與新的不可變 snapshot，擷取目前來源／表單 revision/hash；前次預覽依 RPT-R12 保留並標過期，重產中不得核發 |
| 待核發 | 編輯表單或勾選內容 | 草稿；增加 form revision，舊預覽保留但標過期，不得核發 |
| 待核發 | 來源資料／照片 hash 異動 | 保持待核發並標示過期；禁止核發；重產前舊預覽僅供檢視 |
| 待核發 | 核發請求開始正式檔產製 | 保持待核發；以同一 snapshot 產生去標記 DOCX/PDF，正式檔尚不可下載 |
| 待核發 | 正式 DOCX/PDF 產生、轉換、儲存、讀取或 hash 驗證失敗 | 保持待核發且可重試；記錄失敗 attempt，不登記核發，正式檔不可下載 |
| 待核發 | 正式兩檔及來源／表單 revision、文件編號、hash 驗證成功 | 核發；記錄操作者／時間；同交易將前一核發版標為已被新版取代並更新照片引用鎖 |
| 初版草稿（系列無已核發 revision） | 使用者取消／捨棄草稿 | 已取消 tombstone；禁止再編輯或核發，同交易設定 ReportSeries.released_at 以釋放文件編號保留，並釋放草稿照片引用；刪除草稿預覽及 snapshot key，保留稽核紀錄與失敗 attempt；舊 series_id 及已取消 revision 不重用，原編號可供新 series_id 的 REV.1 使用 |
| 新版草稿（系列已有已核發 revision） | 使用者取消／捨棄草稿 | 已取消 tombstone；禁止再編輯或核發，保留由既有核發版佔用的文件編號，釋放該草稿照片引用；刪除草稿預覽及 snapshot key，保留稽核紀錄與失敗 attempt；後續 revision 取最高已核發或已取消 revision 加一 |
| 已核發 | 建立新版 | 新 revision 草稿；沿用同一文件編號且唯讀，舊版仍為現行且引用仍鎖定 |
| 已核發 | 新版核發成功 | 舊版轉已被新版取代；仍可讀取與下載，照片位元組副本及 hash 保留 |

送出、業主接受或不接受、紙本退回的登記（RPT-R33）不是狀態轉移：它們不改變任何 Report 的狀態，只寫事件與送出資訊，並可能因 RPT-R31、R32 讓進行中的工作版預覽過期。

併發相同產製請求以 idempotency key 保證同一 Report revision 只建立一個有效執行；不同請求同時產製時以 compare-and-swap 檢查 draft revision，僅一個可提交，其他回 409，不得回寫或改變勝出 attempt 的狀態。產製卡死依 heartbeat/lease 到期由回收程序標記失敗，依 attempt.origin_status 回草稿或待核發；前次成功預覽保留但標過期且禁止核發，半成品依 Storage 復原契約清理或標為不可下載。上述重產與返回規則屬規格設計。文件編號只在核發時正式鎖定；未釋放系列仍透過部分唯一索引保留編號。初版草稿取消會在同交易釋放系列編號，舊 series_id 永久封存；以原編號重建時使用新 series_id 並從 REV.1 開始。新版草稿取消時保留已核發系列編號，該 revision 留 tombstone 且在同一 series_id 內不重用，後續 revision 取該系列最高已核發或已取消序號加一。所有草稿照片引用均於取消時釋放；已核發版本不得取消或釋放編號／引用。

<a id="lock-order"></a>
### 鎖序

全系統固定順序（與查驗單總規格一致，不得反向）：生命週期鎖 → 報告列（依 id 升冪）→ 檢查表列（依 id 升冪）→ 查驗單列（依 id 升冪）→ 子列（結果、草稿、缺失，以及報告的勾選與序列列）。專案列與位置只讀、不另鎖，沿用 `guard_project_write` 的讀取（非完全確定，需實作時以併發測試確認）。取鎖方式、死結重試與併發測試位置依查驗單總規格。產製收尾、核發、新版、捨棄、表單編修、登記與作廢事件都先鎖報告列；作廢查驗單的流程是先鎖報告（RPT-R42）再鎖單，鎖後重查。

## 介面

API 路徑與 schema 由 T2 實作並依本表驗收。以下 P3 角色門檻依 RPT-R24；「工程師以上」與「查核人員以上」依 #1071 四角色逐層包含。系統管理員例外依系統管理規則。DOCX 樣板管理權與報告內容讀取分開判斷。P3 切換前，各操作維持既有報告授權，不新增舊模組權限碼。

| 操作 | 用途 | P3 角色門檻／管理權 | P3 切換前授權 |
|---|---|---|---|
| 列出 Report 與版本 | 依專案列出報告，每個文件系列一列（RPT-R35），並依版本狀態及呼叫者角色顯示可讀版本 | 已核發現行版本限查閱人員以上；草稿、歷史及被取代版本限查核人員以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 列出可選查驗單 | 依 Project 與篩選條件回傳建立報告可選／不可選狀態（RPT-R01） | 專案工程師以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 匯入／啟用樣板 | 建立報告樣板版本、驗證並切換啟用版本 | 樣板管理權；系統管理員例外依系統管理規則；此權限不授予報告內容讀取 | 維持既有樣板管理授權 |
| 建立／更新草稿表單 | 儲存樣板、公司角色資料、文字欄位、文件編號及三層勾選 | 專案工程師以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 產製／重試 | 建立一次性快照並產生 DOCX/PDF 預覽 | 專案工程師以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 下載／列印預覽 | 取得含 PREVIEW 標記與浮水印的檔案 | 對應草稿及預覽限查核人員以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 核發 | 驗證檔案與來源未過期並正式封存 | 專案經理；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 作廢 | 作廢已核發 Report | 專案經理；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 下載正式版與被取代舊版 | 取得指定已核發版本 DOCX/PDF | 現行已核發版本限查閱人員以上；被取代舊版限查核人員以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 取消草稿 | 捨棄尚未核發的草稿並依系列狀態處理文件編號保留 | 專案工程師以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 建立新版 | 複製已核發 Report 的表單與收錄選擇為新版本草稿 | 專案經理；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 登記送出、業主回覆、紙本退回 | 寫入版次與更正紀錄（RPT-R33） | 專案經理；系統管理員例外依系統管理規則 | v0.8.0 新增，無切換前授權 |
| 讀取版次與更正紀錄 | 對外與內部兩段（RPT-R36） | 查核人員以上；系統管理員例外依系統管理規則 | v0.8.0 新增，無切換前授權 |
| 整張展開、依系統與類型各做一份 | 從查驗單產生收錄與批次草稿（RPT-R41） | 專案工程師以上；系統管理員例外依系統管理規則 | v0.8.0 新增，無切換前授權 |
| 設定專案預設樣板與編號起始號 | RPT-R37 | 專案經理；系統管理員例外依系統管理規則 | v0.8.0 新增，無切換前授權 |

### v0.8.0 API 契約

本節定義 v0.8.0 新增或改變的端點；未列出的報告端點維持現行契約（R2～R5 切片與 R4 核發契約）。路徑前綴 `/api/v1`，錯誤封包、`fields` 與 cursor 分頁依 `api-conventions`；時間一律 UTC、秒精度、`Z` 後綴，日期為 `YYYY-MM-DD`（台北日曆日）。範例資料皆為虛構。權限碼沿用 `report.read`（查閱人員以上）、`report.read_history`（查核人員以上）、`report.generate`（工程師以上）、`report.issue`（專案經理），Admin 例外依系統管理規則；專案封存時寫入端點回 `project.archived`（RPT-R25）。

| 端點 | 權限 | 新增／改變 |
|---|---|---|
| `GET /projects/{project_id}/report-preview/sources` | `report.generate` | 改變：以查驗單為列；篩選條件換新；回應加查驗單欄位與被收錄狀態 |
| `POST /projects/{project_id}/reports:expand` | `report.generate` | 新增：整張展開成勾選清單（不寫入） |
| `POST /projects/{project_id}/reports:batch-create` | `report.generate` | 新增：依系統與類型各做一份，或一次建立多份草稿（header `Idempotency-Key`） |
| `POST /projects/{project_id}/reports` | `report.generate` | 改變：可帶 `task_ids`、`optional_pages`；樣板預設取專案預設樣板 |
| `GET /projects/{project_id}/reports` | `report.read` | 改變：每個文件系列一列 |
| `GET /projects/{project_id}/reports/{report_id}` | `report.read` | 改變：回應加字母、送出次數、送出資訊、警告 |
| `PATCH /projects/{project_id}/reports/{report_id}/form` | `report.generate` | 改變：`optional_pages` |
| `POST /projects/{project_id}/reports/{report_id}:revise` | `report.issue` | 改變：`previous_sent` |
| `POST /projects/{project_id}/reports/{report_id}:issue` | `report.issue` | 改變：新錯誤碼、檔名 |
| `POST /projects/{project_id}/reports/{report_id}/events` | `report.issue` | 新增：登記送出、業主回覆、紙本退回 |
| `POST /projects/{project_id}/reports/{report_id}/events/{event_id}:void` | `report.issue` | 新增：作廢誤登記（追加事件） |
| `GET /projects/{project_id}/reports/{report_id}/events` | `report.read_history` | 新增：版次與更正紀錄（同系列） |
| `GET /projects/{project_id}/reports/{report_id}/history` | `report.read_history` | 改變：每份檔案一列，加字母與送出資訊 |
| `GET /projects/{project_id}/reports/{report_id}/preview.{ext}`、`issued.{ext}` | 沿用 RPT-R24 | 改變：下載檔名 |
| `GET /projects/{project_id}/report-defaults` | `report.generate` | 新增：讀專案預設樣板與編號起始號 |
| `PATCH /projects/{project_id}/report-defaults` | `report.issue` | 新增：設定上述兩項 |

**一、可選來源**（`report-preview/sources`）。查詢參數：`inspection_type`（`INTAKE`／`BUILD`／`TEST`）、`system_name`、`zone_id`、`checklist_id`（檢查表）、`batch_id`、`inspection_date_from`／`inspection_date_to`（實際檢查日 `inspection_date`，含兩端）、`in_report`（不帶＝不限；`NONE`＝只看還沒收進任何有效報告的，`ANY`＝只看已收進的，與查驗單清單同名同義）。起日晚於迄日回 422。不分頁（沿用現況）。`plan_id`、`work_item_id`、`completed_from`、`completed_to` 移除。

```json
{
  "items": [
    {
      "id": "6c1f0e0a-0000-4000-8000-000000000a01",
      "task_id": "6c1f0e0a-0000-4000-8000-000000000b01",
      "name": "冷水管路耐壓測試",
      "checklist_name": "管路耐壓測試檢查表",
      "inspection_type": "TEST",
      "system": {"name": "空調水系統", "code": "HV"},
      "batch": {"id": "6c1f0e0a-0000-4000-8000-000000000c09", "name": "示範一期"},
      "location": {"zone_id": "6c1f0e0a-0000-4000-8000-000000000c01", "name": "機房", "floor": "B1", "text": "東側"},
      "inspection_level": 1,
      "inspection_date": "2026-12-20",
      "eligible": true,
      "ineligible_reason": null,
      "result_summary": {"conforming": 5, "nonconforming": 1, "not_applicable": 0},
      "open_defects": 1,
      "report_refs": [
        {"id": "6c1f0e0a-0000-4000-8000-000000000d01", "number": "DEMO-RPT-001", "state": "ISSUED"}
      ],
      "points": [],
      "photos": []
    }
  ]
}
```

`points`、`photos` 沿用現行形狀（含 `result_id`、`measurement_ids`、`point_ids`，不含 storage key）；`report_refs` 與查驗單清單同形（`[{id, number, state}]`），只含未取消且未被取代的報告，由報告端函式 `report_refs_for_tasks` 提供；`eligible=false` 的 `ineligible_reason` 為 `NOT_COMPLETED`、`VOIDED`、`LEVEL_MISMATCH` 之一（`LEVEL_MISMATCH` 只在已選取其他層級時出現）。

**二、整張展開**（`POST …/reports:expand`）。純計算、不寫入；每張查驗單展開成現行 `SelectionEntry` 形狀的全選清單，並回傳提醒。請求至多 200 張查驗單，超過回 422。

```json
{"task_ids": ["6c1f0e0a-0000-4000-8000-000000000b01", "6c1f0e0a-0000-4000-8000-000000000b02"]}
```

```json
{
  "selections": [
    {"selection_type": "inspection_item", "source_record_id": "6c1f0e0a-0000-4000-8000-000000000a01", "selected": true},
    {"selection_type": "inspection_point", "source_record_id": "6c1f0e0a-0000-4000-8000-000000000e01", "selected": true}
  ],
  "warnings": [
    {"code": "mixed_types", "types": ["INTAKE", "TEST"]},
    {"code": "already_in_report", "task_id": "6c1f0e0a-0000-4000-8000-000000000b02", "document_numbers": ["DEMO-RPT-001"]},
    {"code": "open_defects", "count": 2}
  ]
}
```

錯誤：不同檢查層級 422 `report.level_mixed`（`details.task_ids` 列出衝突者）；查驗單未完成、已作廢或不屬於本專案 422 `report.sheet_not_available`（`details` 逐張列原因）。

**三、依系統與類型各做一份／批次建立**（`POST …/reports:batch-create`）。`group_by` 為 `["system","type"]` 時，所選查驗單依（系統名稱，類型）分組，每組一份草稿；`group_by` 為空陣列時整批只建一份。`dry_run=true` 只回分組預覽、不寫入（不需 header）。實際建立必須帶 header `Idempotency-Key`（UUID，與開單同一慣例）。單一交易、全部成功或全部不建立；一次最多 20 組。每份草稿的名稱依 R3 預設名稱規則產生，文件編號依 RPT-R10 逐份自動配號。

```json
{
  "task_ids": ["6c1f0e0a-0000-4000-8000-000000000b01", "6c1f0e0a-0000-4000-8000-000000000b02", "6c1f0e0a-0000-4000-8000-000000000b03"],
  "group_by": ["system", "type"],
  "template_version_id": null,
  "dry_run": false
}
```

```json
{
  "groups": [
    {
      "system": {"name": "空調水系統", "code": "HV"},
      "inspection_type": "TEST",
      "task_ids": ["6c1f0e0a-0000-4000-8000-000000000b01"],
      "report_id": "6c1f0e0a-0000-4000-8000-000000000d02",
      "document_number": "DEMO-RPT-002"
    },
    {
      "system": {"name": "空調水系統", "code": "HV"},
      "inspection_type": "INTAKE",
      "task_ids": ["6c1f0e0a-0000-4000-8000-000000000b02", "6c1f0e0a-0000-4000-8000-000000000b03"],
      "report_id": "6c1f0e0a-0000-4000-8000-000000000d03",
      "document_number": "DEMO-RPT-003"
    }
  ]
}
```

`dry_run=true` 時 `report_id`、`document_number` 為 null、回 200；否則回 201。同鍵同內容重送回原回應且不重建，同鍵不同內容回 409 `report.idempotency_conflict`，缺 header 回 422 `request.validation_failed`；紀錄存在共用的 `idempotency_requests`（`purpose` 為 `REPORT_BATCH_CREATE`，見資料章節），保留期限依查驗單總規格。超過 20 組回 422 `report.batch_too_large`；層級衝突同上。建立後每份草稿仍須個別產生預覽（RPT-R23 的產製上限不變）。

**四、建立草稿**（`POST …/reports`）。新增選填 `task_ids`（伺服器整張展開，與 `selections` 擇一，同時帶回 422）與 `optional_pages`；`template_version_id` 省略時依序取專案預設樣板（RPT-R37）、系統最新內建版面；`optional_pages` 省略時沿用同專案上一份未取消報告的勾選。回應為 `ReportSummary`（下節欄位）。

**五、清單與詳情欄位**（`GET …/reports`、`GET …/reports/{report_id}`）。清單每個文件系列一列（RPT-R35），`items[]` 沿用 `ReportSummary` 並新增：

```json
{
  "items": [
    {
      "id": "6c1f0e0a-0000-4000-8000-000000000d01",
      "series_id": "6c1f0e0a-0000-4000-8000-000000000f01",
      "document_number": "DEMO-RPT-001",
      "name": "冷水管路耐壓測試",
      "status": "ISSUED",
      "revision": 2,
      "letter": "A",
      "send_no": 2,
      "sent_on": "2026-12-22",
      "owner_response": {"kind": "OWNER_REJECTED", "occurred_on": "2026-12-23"},
      "paper_returned_on": null,
      "working": {"report_id": "6c1f0e0a-0000-4000-8000-000000000d04", "status": "PENDING_ISSUE", "letter": "A", "send_no": 3},
      "event_count": 6,
      "can_read_history": true
    }
  ],
  "next_cursor": null
}
```

`revision_label` 欄位由 `letter` 取代，`revision` 保留為流水序；v0.8.0 發版時不再提供 `revision_label`、`revision_letter`（過渡期怎麼保留見 `plan.md`）。`owner_response` 為最近一筆未作廢的接受或不接受，沒有為 null；`working` 對查閱人員一律為 null；`paper_returned_on` 為未作廢的紙本退回發生日；`event_count` 與 `can_read_history` 只有具查核人員以上資格者有值。詳情另回 `sent_on`、`sent_by_name`、`optional_pages`、`company_roles`（每個角色 `role_key`、`company_id`、`company_name`、`source`：`PROJECT`／`OWN_COMPANY`／`MANUAL`／`EMPTY`、`field_overrides`）、`warnings[]`（`mixed_types`、`duplicate_sheets`、`open_defects`、`nonconforming_omitted`，只提醒）與 `numbering`（`letter`、`send_no`、`provisional`，未核發為 true）。

**六、表單**（`PATCH …/form`）。新增選填 `optional_pages`（子集於 `cover`、`application`、`owner_form`，整包取代，重複或未知值 422，`fields` 指到 `/optional_pages`）與 `company_roles`（整包取代 `contractor`、`supervisor` 兩個角色，例：`[{"role_key": "contractor", "company_id": "6c1f0e0a-0000-4000-8000-000000000301", "field_overrides": {}}]`；公司必須在 RPT-R09 的候選範圍內，否則 422，`fields` 指 `/company_roles/0/company_id`）；內容改變時依既有規則 `form_revision`＋1、預覽過期，未變更不增版。

**七、更正**（`POST …/reports/{report_id}:revise`）。

```json
{"revision_note": "更正第 3 項實測值", "previous_sent": true, "previous_sent_on": "2026-12-22"}
```

`previous_sent` 僅在前版尚未登記送出時必填：缺少回 422 `report.previous_sent_required`（`fields` 指 `/previous_sent`）；前版已登記送出時帶了回 422 `report.previous_sent_not_applicable`。`previous_sent_on` 選填，預設今天，只在 `previous_sent=true` 時有意義。回應新增 `letter`、`send_no`；其餘錯誤碼不變（`report.revision_exists`、`report.invalid_state`）。

**八、核發**（`POST …/reports/{report_id}:issue`）。請求不變。鎖內重驗版次字母與送出次數，不符回 409 `report.numbering_changed`，`details` 為 `{"letter": "B", "send_no": 1}`（正確值），工作版已改正並標預覽過期。核發請求開始產製正式檔的時間即為 `issued_at`，同一值印在頁尾並寫入紀錄（協調者判斷，可推翻）。回應新增 `file_names`：`{"docx": "DEMO-RPT-001_A_第2次送出.docx", "pdf": "DEMO-RPT-001_A_第2次送出.pdf"}`。

**九、登記事件**（`POST …/reports/{report_id}/events`）。

```json
{"kind": "OWNER_REJECTED", "occurred_on": "2026-12-23", "note": "少了位置圖，請補上"}
```

`kind` 為 `SENT`、`OWNER_ACCEPTED`、`OWNER_REJECTED`、`PAPER_RETURNED`（作廢走專屬端點）；`occurred_on` 預設今天；`note` 上限 2000 字，`OWNER_REJECTED` 必填。回應 201：

```json
{
  "event": {
    "id": "6c1f0e0a-0000-4000-8000-000000000101",
    "kind": "OWNER_REJECTED",
    "audience": "EXTERNAL",
    "occurred_on": "2026-12-23",
    "note": "少了位置圖，請補上",
    "actor_name": "示範經理",
    "created_at": "2026-12-23T02:10:00Z"
  },
  "report": {"id": "6c1f0e0a-0000-4000-8000-000000000d01", "sent_on": "2026-12-22", "send_no": 2}
}
```

錯誤碼：

| 錯誤碼 | HTTP | 情境 |
|---|---|---|
| `report.event_not_allowed` | 409 | 狀態不符；`details.reason` 為 `NOT_CURRENT`（登記送出時，不是現行已核發版）、`NOT_LATEST_SENT`（回覆或退回時，不是最近一份已送出且未作廢登記的 Report）、`NOT_SENT`（同系列還沒有任何有效的送出登記） |
| `report.send_already_registered` | 409 | 這份已登記過送出 |
| `report.response_already_registered` | 409 | 這份已有業主接受或不接受 |
| `report.paper_return_already_registered` | 409 | 這份已登記紙本退回 |
| `report.event_date_invalid` | 422 | `occurred_on` 晚於今天，送出早於核發日，或回覆、退回早於送出日（`fields` 指 `/occurred_on`；更正時指 `/previous_sent_on`） |
| `report.numbering_changed` | 409 | 核發時字母或送出次數與工作版不符 |
| `report.previous_sent_required`、`report.previous_sent_not_applicable` | 422 | 見上節 |
| `report.level_mixed`、`report.sheet_not_available` | 422 | 見第二節 |
| `report.batch_too_large`、`report.idempotency_conflict` | 422、409 | 見第三節 |

登記成功同交易重算進行中的工作版（RPT-R31、R32）並寫稽核事件（見稽核事件）。

**九之一、作廢登記**（`POST …/reports/{report_id}/events/{event_id}:void`）。body 為 `{"note": "誤按，實際尚未送出"}`（必填，1～2000 字）。成功回 201，回傳新追加的 `EVENT_VOIDED` 事件與更新後的 `report`（作廢送出時 `sent_on` 為 null）。只有 `SENT`、`OWNER_ACCEPTED`、`OWNER_REJECTED`、`PAPER_RETURNED` 可作廢；事件必須屬於本專案的這個系列。錯誤碼：

| 錯誤碼 | HTTP | 情境 |
|---|---|---|
| `report.event_not_voidable` | 409 | 事件種類不可作廢（內部事件、`EVENT_VOIDED` 本身） |
| `report.event_already_voided` | 409 | 這筆已被作廢 |
| `report.void_blocked_by_later_issue` | 409 | 同系列之後已有新版核發；`details` 為 `{"report_id", "letter"}` |
| `report.void_blocked_by_dependents` | 409 | 還有依附的有效登記（先作廢回覆或退回，再作廢送出）；`details.event_ids` 列出 |

作廢後同交易重算進行中的工作版（值有變就標預覽過期）並寫稽核 `report.event_voided`。

**十、版次與更正紀錄**（`GET …/reports/{report_id}/events?audience=EXTERNAL|INTERNAL`）。同系列、依 `(created_at, id)` 降冪、cursor 分頁（`limit` 預設 50、1～200）；`audience` 省略時兩段都回。查閱人員 403。每列帶 `voided`（是否已被作廢）；`EVENT_VOIDED` 列帶 `void_of_event_id` 與作廢原因（`note`），畫面把兩者並列顯示。

```json
{
  "items": [
    {
      "id": "6c1f0e0a-0000-4000-8000-000000000101",
      "kind": "OWNER_REJECTED",
      "audience": "EXTERNAL",
      "occurred_on": "2026-12-23",
      "note": "少了位置圖，請補上",
      "actor_name": "示範經理",
      "created_at": "2026-12-23T02:10:00Z",
      "voided": false,
      "report_id": "6c1f0e0a-0000-4000-8000-000000000d01",
      "letter": "A",
      "send_no": 2,
      "file": {"downloadable": true, "name": "DEMO-RPT-001_A_第2次送出.pdf"}
    },
    {
      "id": "6c1f0e0a-0000-4000-8000-000000000102",
      "kind": "REVISION_STARTED",
      "audience": "INTERNAL",
      "occurred_on": "2026-12-23",
      "note": "更正第 3 項實測值",
      "actor_name": "示範經理",
      "created_at": "2026-12-23T03:00:00Z",
      "report_id": "6c1f0e0a-0000-4000-8000-000000000d04",
      "letter": "A",
      "send_no": 3,
      "preview_no": 1,
      "file": {"downloadable": false, "name": null}
    }
  ],
  "next_cursor": null
}
```

`kind` 全集與對外／內部歸屬見資料章節的 `report_events`；`preview_no` 只在內部段與詳情的產製嘗試出現，推導方式見 RPT-R36。

**十一、檔案歷史**（`GET …/reports/{report_id}/history`）。每份 Report 一列，依內部流水序降冪，欄位改為：

```json
{
  "items": [
    {
      "report_id": "6c1f0e0a-0000-4000-8000-000000000d01",
      "revision": 2,
      "letter": "A",
      "send_no": 2,
      "status": "ISSUED",
      "lifecycle": "CURRENT",
      "issued_by_name": "示範經理",
      "issued_at": "2026-12-22T01:30:00Z",
      "sent_on": "2026-12-22",
      "revision_note": "更正第 3 項實測值",
      "file_names": {"docx": "DEMO-RPT-001_A_第2次送出.docx", "pdf": "DEMO-RPT-001_A_第2次送出.pdf"}
    }
  ],
  "next_cursor": null
}
```

`lifecycle` 為 `CURRENT`（現行）、`SUPERSEDED_SENT`（已被取代、曾送出）、`SUPERSEDED_UNSENT`（未送出，已換掉）、`WORKING`（草稿或待核發）、`GENERATING`（產出中）、`CANCELLED`（已取消的 tombstone，只出現在查核人員以上的歷史）；`is_current`、`revision_letter` 於 v0.8.0 發版時移除。

**十二、下載檔名**。預覽：`{文件編號}_{字母}_預覽.docx／.pdf`；正式：`{文件編號}_{字母}_第{N}次送出.docx／.pdf`；一律以 UTF-8 `filename*` 傳送，預覽檔名不含預覽序號。

**十三、專案報告設定**（`GET／PATCH …/report-defaults`）。

```json
{"default_template_id": "6c1f0e0a-0000-4000-8000-000000000201", "default_template_name": "通用自主檢查表", "report_number_start": 101}
```

PATCH 兩欄皆選填，`null` 代表清除預設樣板；樣板不存在、已無使用中版本或屬其他專案回 422 `report.template_unavailable`（`fields` 指 `/default_template_id`）；`report_number_start` 低於目前已配發的最高序號或低於現值回 422 `field.invalid`（`fields` 指 `/report_number_start`，說明只能往上調）。


## 驗收條件

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| RPT-AC01 | 同專案有已完成、未完成及已作廢的查驗單，類型、系統、位置、檢查表、批次標籤與實際檢查日各不相同，其中部分已被其他報告收錄 | 依各條件與日期區間篩選，並切換「只看還沒收進報告的」 | 全選只選已完成可用的查驗單；其餘可見、不可選並說明原因；篩選結果與條件一致；已被其他報告收錄者標示報告編號 | RPT-R01 |
| RPT-AC02 | 一筆查核紀錄可供多份報告選用 | 分別在兩份報告收錄並產製 | 兩份報告皆保留該來源關聯；來源不被修改 | RPT-R01、RPT-R02 |
| RPT-AC03 | 一查核項目含多項次、多張總覽照片及項次照片／註記 | 分別取消一個項次、一組判定與量測、一張照片及一則註記後產製；另測共用照片只取消其中一個關聯項次 | 摘要與 DOCX/PDF 只含已選內容；共用照片保留且只標收錄項次；照片編號連續；取消不符合項次不額外標記，畫面（收合的列、摘要、表單、詳情、核發確認）持續提醒「另有 N 個不符合沒有收錄」與項次；只取消判定時，項次照片的結果寫「—」；取消再勾回上層、存檔重開與出新版後，下層的選擇都不變，重新查核後刻意取消的仍是取消；來源本有項次但未選任何項次的項目不收錄；來源本來沒有項次時維持可選取與繼續行為 | RPT-R03 |
| RPT-AC04 | 來源含不同類型與系統的查驗單，以及另一檢查層級的查驗單 | 選取組合 | 混合類型與系統被允許並顯示提醒；不同檢查層級被拒（422 `report.level_mixed`）並提示另建報告 | RPT-R04 |
| RPT-AC05 | 同一表單含文字欄及查核數值 | 修改文字並嘗試修改結果、實測值、照片，或送目錄外的鍵、超過 100 個鍵、超過 2000 字的值 | 文字僅更新本報告；不可變更查核來源數值與照片；目錄外鍵與超限一律回 422（`fields` 指到 `/text_fields`），內容未變時回目前版次、不寫操作紀錄 | RPT-R02、RPT-R05 |
| RPT-AC06 | 匯入含合法欄位標記、拆分 runs 與智慧引號，以及未知欄位、重複欄位、未配對區塊、跨列區塊、跨儲存格／修訂／超連結標記的 DOCX | 驗證／啟用樣板 | 合法樣板保存不可變版本；各錯誤樣板拒絕並指出欄位／區塊、文件位置與附近文字 | RPT-R06 |
| RPT-AC07 | 內建版面的查驗單含符合與不符合的項次，不符合的缺失分屬已勾選與未勾選的項次 | 產製查驗報告 | 必要兩頁（自主檢查表、查驗照片）產生，選配頁遵守選擇；缺失與改善區塊只含已勾選項次的缺失，未勾選者不出現；樣板與輸出無真實資料或路徑 | RPT-R07、RPT-R19、RPT-R39 |
| RPT-AC08 | 公司角色資料部分欄位空白 | 填入或修改公司資訊並產製 | 有值欄位可輸出；空值不阻擋且不留空白欄位 | RPT-R09 |
| RPT-AC09 | 同專案已有未釋放文件系列與多個 Report revision | 建立另一文件系列、同系列新版並並行建立重複 revision | series_id 識別文件系列，`(project_id, document_number)` 在未釋放系列間唯一；`(series_id, revision)` 永久唯一；revision≥2 新版草稿沿用同一系列與文件編號且欄位唯讀、版次字母依 RPT-R31 顯示；新版內部 revision 遞增；重複保留編號或同系列 revision 被拒，已核發版編號鎖定 | RPT-R10、RPT-R20 |
| RPT-AC10 | 草稿無成功預覽；另有一個帶可下載預覽的既有草稿 | 分別在快照、DOCX、PDF、Storage 階段注入失敗，再重試 | 狀態回到草稿且保留失敗 attempt；前者無可下載預覽，後者保留前次預覽但標過期、不可核發；重試成功才成待核發，兩檔使用相同 snapshot hash | RPT-R11、RPT-R12、RPT-R17 |
| RPT-AC11 | Report 已有待核發預覽 | 核發、並分別注入正式 DOCX 產生、PDF 轉換、Storage 寫入／讀取／SHA-256 驗證失敗 | 核發前正式檔無下載端點；每種失敗均維持待核發且保留可重試，核發時間點才產生同快照的去標記 DOCX/PDF；成功驗證兩檔後才成已核發，正式檔無 PREVIEW 標記 | RPT-R13、RPT-R14 |
| RPT-AC12 | Report 處於待核發且已有成功預覽，來源查核資料或照片內業版異動 | 先嘗試核發，再不修改表單或勾選直接重新產製；分別驗證重產成功、失敗及失敗後重試 | 預覽標示過期且核發被拒；可直接待核發→產出中，form revision 不變；失敗回待核發並標過期，前次預覽仍可下載檢視且不可核發；重試成功回待核發，DOCX/PDF 共用目前來源的新快照且 hash 一致，清除過期標記後才可核發 | RPT-R11、RPT-R12、RPT-R14、RPT-R16 |
| RPT-AC13 | Report 已核發，後續更新來源；新版草稿／產製失敗／過期預覽及成功新版各一情境 | 讀取舊版、產製與核發新版 | 舊版於新版核發前始終為現行且檔案、快照、hash 不變；只有新版核發交易成功才原子標示舊版已取代並更新現行版；其他情境舊版狀態不變 | RPT-R14、RPT-R15、RPT-R16 |
| RPT-AC14 | 照片分別只被草稿引用及被已核發 Report 引用；各自的既有權限與狀態守門均符合前置條件 | 執行可允許的照片異動及已核發引用下的刪除／現場版替換 | 草稿引用不新增鎖，照片異動結果仍由既有權限與狀態規則決定，草稿標過期；已核發引用將原位元組封存至報告 Storage 並記 SHA-256，額外拒絕刪除及現場版替換；內業整理仍依既有守門；封存檔重算 hash 相同 | RPT-R16 |
| RPT-AC15 | 兩份 Report Template 使用不同欄位映射；輸入相同 Report View Model，內含符合／不符合／不適用、實測值與嚴重度 | 分別產製兩份文件 | 兩份文件依各自 mapping 將相同資料輸出至不同欄位位置或欄位名；來源 View Model 不變；簽名角色只由樣板定義且簽名欄留白，無系統產生的簽名、人名或簽核值 | RPT-R08、RPT-R18 |
| RPT-AC16 | 六份版面驗收案例 | 以 Docker 內 LibreOffice Headless 轉換 | 中文、表格、圖片、頁首頁尾、頁碼、分頁、簽名欄均可核對；錯誤定位到樣板或轉換 | RPT-R17 |
| RPT-AC17 | 兩個核發請求與來源／表單更新並行，或正式 DOCX/PDF 任一檔案不可讀、hash 不符 | 執行核發提交 | 只有仍符合來源 revision、表單 revision、編號、雙檔可讀/hash 與版本狀態檢查的單一請求原子成功；競態輸者回 409／過期，舊核發版不被替代 | RPT-R14、RPT-R15 |
| RPT-AC18 | 快照建立、預覽 DOCX、預覽 PDF、正式 DOCX、正式 PDF、Storage 寫入、檔案讀取及 hash 驗證各有可注入失敗點 | 逐一注入失敗後重試 | 每次寫入使用唯一 storage key；失敗半成品一律標記不可下載且不可核發，由後續 Storage 保留政策清除；重試建立新 attempt 與新 key，不覆蓋預覽或任何已核發檔 | RPT-R11～RPT-R15 |
| RPT-AC19 | 空資料庫已套用 Report migration | 檢視資料表及欄位責任對照 | 本規格列出的所有 Report 相關表與欄位均由 report-delivery 定義；domain-model/state-machines 只有引用且無循環引用 | RPT-R20 |
| RPT-AC20 | Company 有選填報告欄位；同公司多角色；同報告全名／多候選 Company 以 Company ID 區別；含已刪除與單純停用公司；ProjectCompany 有明確／停用關係，報告人 `User.company_id` 有啟用與停用案例；`Project.company_role` 有支援／未知值 | 建立新草稿、編輯及明確刷新草稿、覆寫欄值、修改 Company／關係後嘗試核發 | 欄位有值才輸出、覆寫不回寫、快照不變。依 #917 定稿順位：專案設定→啟用的本公司 User.company_id（contractor／supervisor 僅同名映射，可改）→僅 owner 顯示 client_name 名稱建議（不比對 Company）→留空；未知值不猜。不同 Company 報告全名相同時以 ID 作識別，可輔以管理名稱、統編或短 ID 區別；report_name／tax_id 不新增唯一限制，但 Company.name／vendor_code 依 DOM-R48／R49／R75 含已刪除唯一，新增重名提示。單純停用關係／公司與停用 User.company_id 仍跳過並提示；既有啟用關係中的已刪除公司以保留資料帶入，不另列新候選，也不因刪除復活停用關係；建立時自動預填，之後僅明確刷新未人工覆寫欄位；非 Admin 不可用越權 ID 繞過候選，無候選可覆寫／留空。舊快照不可變且 stale 核發受現行 revision 守門；都沒有留空讓人填，不沿用上一份報告；每個公司欄位皆可修改且只屬該報告 | RPT-R09、RPT-R12、RPT-R14 |
| RPT-AC21 | Evidence 分別只被草稿引用、已核發 Report 引用，並為每種異動設定既有權限／狀態允許與拒絕案例 | 執行刪除、現場版替換、內業版整理 | 草稿引用不新增鎖，允許／拒絕依既有守門結果；已核發引用透過 `register_report_reference_checker` 額外拒絕刪除及現場版替換，內業版整理依既有守門結果 | RPT-R16 |
| RPT-AC22 | 專案查閱人員、查核人員、工程師、經理；另含樣板管理權持有人與系統管理員；有草稿、核發版及被取代舊版 | 各角色分別操作列表與版本下載、建立／更新／產製／取消草稿、匯入／啟用樣板、核發、作廢及建立新版 | 已核發現行版本限查閱人員以上；草稿、歷史及被取代版本限查核人員以上；草稿建立／編修／產製／重試／取消限工程師以上；核發／作廢／建立新版限經理；樣板操作只需範本管理權且不因此讀取報告內容；系統管理員例外依系統管理規則。拒絕操作不改資料。取消草稿釋放草稿照片引用並刪除草稿產物；初版取消釋放文件編號保留，新版取消保留仍屬已核發系列的文件編號；取消的 revision 在同一 series_id 內永不重用 | RPT-R24、介面契約、狀態轉移、RPT-R10～R16 |
| RPT-AC23 | Report 有多個同一 idempotency key 觸發的並行請求、不同 key 競爭、或已過 lease 的產製中 attempt | 併發觸發產製；或由回收程序處理過期 lease | 同 key 僅一個 attempt；不同 key 僅單一符合 draft revision 的結果可提交，其餘回 409；卡死 attempt 記失敗並依 origin_status 回草稿或待核發，前次預覽仍可檢視但標過期且不可核發，半成品不可下載 | 狀態轉移、RPT-R11、RPT-R12、RPT-R20 |
| RPT-AC24 | 同專案有未核發系列 A 的 RPT-000001／REV.1，另有系列 C 的已核發 REV.1 及新版草稿 REV.2 | 取消 A 的初版後，明確以原文件編號 RPT-000001 建立新系列 B 的 REV.1；並行嘗試建立另一未釋放同編號系列；取消 C 的 REV.2 後再建新版 | A 的 released_at 已設定且 tombstone 保留，B.series_id ≠ A.series_id；B 的同編號 REV.1 成功且與 A 不撞唯一鍵，另一未釋放同編號系列被拒；A 不可恢復或新增 revision。C 不釋放既有編號，取消 REV.2 留 tombstone，重建仍屬 C 且使用 REV.3，文件編號與其 REV.1 相同；同一 series_id 的已取消 revision 不可重用。兩草稿照片引用皆釋放，C 的已核發 REV.1 引用仍鎖定 | RPT-R10、RPT-R20、RPT-R21 |
| RPT-AC25 | 專案來源含已完成、未完成與已作廢的查驗單、多個項次及跨多個項次關聯的照片；使用者分別具查閱、查核、工程師、經理角色或 Admin | 開啟報告頁、進入挑選、套用篩選、展開查驗單、全選目前結果、切換專案與篩選並快速觸發不同查詢 | 各角色看到的入口與資料符合 RPT-R22、RPT-R24；篩選結果與回應 project scope 一致；未完成與已作廢仍可見但停用並有原因；全選只選可選的當前結果；展開可唯讀檢視項次與照片，照片摘要以唯一 Evidence ID 計數且只計會放進報告的照片，未連結項次的非總覽照片標示不放進報告；photo URL 依既有 Evidence 授權，回應不含 storage key；換專案或篩選後不殘留前一查詢的資料或選取；產生報告按鈕在未勾選或無權限時 disabled 並以 `aria-describedby` 說明；375px、1280／1440px 淺／深色可讀可操作；挑選與預覽全流程不建立 Report、ReportSelection 或檔案；來源每個項次帶 `result_id`／`measurement_ids` | RPT-R22 |
| RPT-AC26 | 專案 Admin 與具／不具暫用產製權限者；有效與缺／壞的已選照片；可注入 PDF 與 Storage 失敗 | 分別呼叫 R2 產製、取得 DOCX／PDF、跨專案下載，並注入各種產製失敗 | 未登入為 401、未授權為 403、錯專案下載為 404；Admin 每次成功呼叫各建立新 Report／attempt，待核發草稿使用同一 snapshot，renderer 的 DOCX bytes 原樣送入 PDF converter，兩檔保存各自 SHA-256 並可下載。DOCX 含選取的項目、結果、量測與照片；缺／壞照片回傳問題 photo IDs。attempt 建立後的 PDF／產物 Storage 失敗留下 FAILED attempt 與事件，草稿不可下載且沒有半成品；內建樣板首次儲存失敗則回安全 503、不留下 Report／attempt／事件／樣板檔或列。稽核寫入失敗時，失敗 attempt 與稽核事件一併回滾、未發布產物清除，已提交的 Report 與 RUNNING attempt 維持原狀待 lease 回收，不留預覽檔。產製進行中其他寫入（含每個已認證請求的 `last_seen_at`）不得因資料庫鎖而失敗；超過並行或 `selections` 上限分別回 429、422 且不建立草稿；來源文字含 XML 不合法控制字元仍可產出。已過 lease 的 RUNNING 於下次產製或讀取預覽時被回收且可重新產製，未過 lease 者不受影響。產製進行中來源被修改，提交時回 409 並留下失敗 attempt，不得得到待核發預覽；已被回收的 attempt 不會被晚到的 worker 改寫成成功。 | RPT-R23；B1、B2；ALG-R34 |
| RPT-AC27 | 四角色、樣板管理者、Admin；Project 分別處於進行中、結案、封存；含現行核發、草稿、歷史版及移出申請 | 逐角色讀取、產製、編修、重產、核發、作廢、新版、樣板管理；嘗試封存後寫入及移出門檻 | 權限矩陣依 RPT-R24；結案仍允許報告五項操作並執行原角色／快照檢查；封存阻擋全部報告寫入但允許讀取、下載、重新打包；#1105 上線前未匯出警示不硬擋，上線後須匯出，Admin 例外要求理由及稽核；該例外不豁免完整封存包與保管交接；移出不連帶銷毀核發版；正式銷毀只在保存期滿、無保全且核可後可執行 | RPT-R24～R25、RPT-R12、RPT-R14 |
| RPT-AC28 | 同一報告有來源未變、來源已變、產製失敗及缺損必要照片的情境 | 產製兩次並比較快照、DOCX/PDF來源；修改來源後重產；注入缺圖及毀損圖片 | 每次建立新attempt且不可覆寫舊快照；DOCX/PDF源自同一快照；來源變更使草稿過期並阻止核發；缺損或毀損圖片使產製失敗並逐張列明，沒有占位圖 | RPT-R11～R14、R26、R27 |
| RPT-AC29 | 使用中與結案專案仍引用公司 C；另有封存專案；C 停用、永久退場的變體，既有草稿與已核發版各一；歷史查核／拍照人也已刪除 | 在使用中／結案專案刪除 C 與人員後建立／刷新草稿、產製與補發／出新版，嘗試新選退場公司；在封存專案嘗試新建／刷新／產製報告並下載既有成果 | C 單純停用維持 RPT-R09 原跳過／提示；已刪除則原啟用關係仍帶必要名稱、統編、地址及 Logo，不換新公司、不恢復名錄候選；公司 FK 不阻擋業務刪除。已核發檔與快照不變、不 cascade；新報告的歷史姓名依原快照，不拿接任者替換；既有 revision／stale 守門與人工覆寫保留。使用中／結案可依原權限建立與管理報告；封存阻擋報告寫入，仍可讀取與下載既有成果 | RPT-R09、R15、R20、R25；DOM-R75、R93 |
| RPT-AC30 | 內建樣板資料含同一檢查表的不同查驗單、另一張全符合的查驗單、符合／不符合／不適用結果、0 與含單位實測值、總覽與項次照片、拍攝及僅上傳時間，且一張查驗單有超過 3 張照片 | 以正常 app 內建樣板選版入口產製 DOCX，並用 LibreOffice 轉成 PDF 逐頁檢視 | 每張查驗單各有獨立檢查表；表頭來源值、結果文字、嚴重度中文、照片編號與照片群組一致；照片每頁至多 3 張、總覽在前，缺拍攝時間時明示上傳時間；頁首版次（字母）與預覽標記、頁尾頁碼／總頁數可見；來源 View Model 不變；舊版與自訂 TemplateVersion bytes/hash 不被改寫 | RPT-R05～R08、R13、R18；#1151 負責人試用回饋 2026-12-17（照片時間以拍攝時間為準） |
| RPT-AC31 | 承攬與監造專案各有本人完成、代登專案成員、代登外部人員的任務，另有一份含多位檢查人員的報告，以及沒有完成者快照的舊任務 | 走真實現場端點完成、報告端點產生；完成後改名、停用、刪除帳號再重新產生；真轉檔取 PDF 文字與標題 | DOCX 與 PDF 都印出各任務對應的檢查人員，代登標明登錄者，帳號異動後不變；舊任務印「（舊資料，未記錄）」，刪除帳號補寫的最後可得姓名同樣不印；已核發檔案與狀態不變；檔案標題為報告名稱、作者留空；Word 時間取快照且跨過 2 秒重試位元組相同；二級專案的報告標題為檢查表名稱、簽名欄為二級角色，不印「自主檢查表」 | RPT-R28、RPT-R29、RPT-R30 |
| RPT-AC38 | 一個系列：版次 A 第 1 份已核發並登記送出；另一系列：版次 A 第 1 份已核發但未送出；第三個系列：A 第 1 份已送出、第 2 份已核發但未送出 | 依序：更正並核發（未登記紙本退回）、取消一份草稿後再建新版、登記紙本退回後再更正；工作版存在時才登記紙本退回；第三個系列把紙本退回登記在第 1 份；核發時快照字母與當下推導值不符 | 未登記紙本退回的更正，新版字母仍為 A；登記紙本退回後新版為 B 且送出次數重算為 1；取消的草稿不占字母；工作版存在時登記紙本退回，工作版欄位同交易改為 B 並標預覽過期，說明為「版次或送出次數已更新，請重新產生預覽」而不是查核資料有修改；第三個系列的下一版為 B（同字母任一份有有效退回即進位）；核發時以快照值比對，不符回 409 `report.numbering_changed`，重新產生後可核發；核發後字母固定；頁尾與檔名只寫字母，內部 `revision` 不出現在畫面、頁尾與檔名 | RPT-R31、RPT-R33 |
| RPT-AC39 | 同系列同字母已登記送出 0、1、2 份 | 建立工作版、產製預覽、登記送出後核發 | 送出次數分別為 1、2、3；預覽與正式檔頁尾印同一個 N、正式檔檔名帶 `_第N次送出`；漏登送出時兩份印同一次且不阻擋；核發後登記其他事件不改該份送出次數；預覽與正式檔只差浮水印與核發時間欄（預覽印「未核發」），頁數相同；登記送出使進行中的工作版預覽過期 | RPT-R32、RPT-R13 |
| RPT-AC40 | 專案經理、工程師、查核人員；現行已核發版、被取代版、草稿；第 1 份已送出、第 2 份已核發未送出的系列 | 登記送出、業主不接受（有原因與無原因）、接受、紙本退回；重複登記；送出登記在非現行版；回覆登記在較舊的已送出版與最近一份已送出版；日期晚於今天、送出早於核發日、回覆早於送出日 | 只有經理可登記，其他角色 403 且不改資料；送出一份同時一筆有效登記；回覆一份同時一筆；不接受無原因 422；同系列沒有有效送出登記時回覆或退回 409 `NOT_SENT`；送出登記在非現行版 409 `NOT_CURRENT`；回覆登記在最近一份已送出者成功，登記在更早者 409 `NOT_LATEST_SENT`；日期錯誤 422 `report.event_date_invalid`；事件不改 Report 狀態，不擋核發、更正與下載；操作者姓名不隨帳號更名改變；每筆事件同交易寫稽核 | RPT-R33、RPT-R24 |
| RPT-AC41 | 現行已核發版，分別為未登記送出與已登記送出 | 開始更正（帶或不帶 `previous_sent`）並核發新版 | 未登記送出時缺 `previous_sent` 回 422；`true` 同交易補登前版送出，新版送出次數因此加 1；`false` 時前版事後顯示「未送出，已換掉」；已登記送出時帶 `previous_sent` 回 422；新版核發前舊版仍為現行且可下載，清單與詳情顯示「正在更正」；舊版檔案位元組與 SHA-256 不變、無浮水印；新版核發後舊版為被取代，仍依權限下載 | RPT-R34、RPT-R15 |
| RPT-AC42 | 一個系列有現行已核發版加工作版；另一個系列只有草稿；一份已取消的 tombstone；查閱人員與查核人員各自查看 | 取得清單並分頁 | 每個系列一列，代表版本與「新版編輯中」徽章正確；tombstone 不列；查閱人員看不到草稿與工作版；查核人員看到紀錄筆數；cursor 分頁無重複與遺漏 | RPT-R35 |
| RPT-AC43 | 查閱人員、查核人員、經理；有送出、回覆、紙本退回、開始更正、取消、核發事件與多次預覽 | 讀取版次與更正紀錄頁及其 API；嘗試更新或刪除事件 | 查閱人員 403；查核人員以上看到對外與內部兩段，歸屬正確、依時間降冪；預覽序號只出現在內部段與詳情，任何下載檔的內容與檔名都沒有；服務層與 API 沒有更新或刪除路徑；舊版檔案依 RPT-R24 可下載 | RPT-R36、RPT-R24 |
| RPT-AC44 | 專案有或沒有預設樣板；預設樣板的版本被移除；起始號 100 | 建立報告、更換樣板、改預設樣板、調降起始號 | 建立時自動帶入預設樣板的使用中版本且可更換；預設不可用時退回系統最新內建版面並提示；自動序號不低於起始號、不與同專案未釋放編號重複、使用者可手改；起始號調降被拒；只有經理能設定，設定寫稽核 | RPT-R37、RPT-R10 |
| RPT-AC45 | 內建版面；選配頁全選、部分選、不選；同專案上一份報告的勾選；自訂樣板 | 產生預覽 | 輸出順序為送審面單、業主查驗表、（業主查驗照片略過）、查驗申請單、自主檢查表、查驗照片，未選的頁略過；都不勾時與只含必要頁的輸出逐頁一致；新草稿預設沿用上一份的勾選，沒有上一份就不附，改勾只影響本份；選項進快照，同一快照產生兩次 Word 內容相同；空白業主查驗表只有項次、查驗項目、標準與位置，結果與簽名留白，不出現任何查核結果；系統沒有儲存業主結果的欄位或 API；自訂樣板不因選項增頁且表單有提示 | RPT-R38 |
| RPT-AC46 | 進料、施工、測試查驗單各一張混在同一份報告；進料單有進貨數量、單位與存放位置；測試單有介質與壓力；施工單有時機 | 產生 Word 與 PDF | 各張依自己類型印表頭欄位；進貨數量、單位與存放位置不出現在檔案內容；標題為檢查表名稱；抬頭含業主、承包廠商、監造單位與列印日期；項次表六欄，文字型與日期時間型項次的結果印「—」；兩種不適用分別標示並附原因；簽名欄留白；修改進貨數量不使預覽過期 | RPT-R08 |
| RPT-AC47 | 不符合項次含 0、1、多處缺失（同項次多處各有位置說明），各種改善狀態；含未收錄的不符合項次 | 產生預覽、登記改善、只上傳改善照片 | 每處有收錄的缺失一列且印位置說明，初查欄不因改善而變；狀態印最新一次（沒有改善紀錄印待處理）；登記改善使預覽過期，說明「改善狀態有更新」並指出項次；只上傳改善照片不過期；未收錄項次的缺失不出現、登記改善不使預覽過期；尚未改善完成者在產生與核發前提醒件數但不阻擋；表尾說明逐字相符；預定改善日與改善照片不印；已核發檔位元組不變 | RPT-R39 |
| RPT-AC48 | 一張查驗單含 7 張照片；另一張含總覽照片；測試單的照片涵蓋日期時間型項次 | 產生 Word 與 PDF | 每頁最多 3 張；每張印編號、涵蓋項次、位置、日期、檢查人員與查驗結果；總覽照片的結果寫「總覽」；照片編號全報告連續一致；測試單照片日期取該日期時間項的實填日期 | RPT-R08 |
| RPT-AC49 | 固定資料的完整快照與雜湊輸入 | 與 `backend/tests/fixtures/report_snapshot_format.json` 逐項比對；改變各欄位後比對來源修訂雜湊；用格式 1 預覽嘗試核發 | 格式版本為 2；沒有 `plan_id`、`plan_name`、`revision_label`；有 `letter`、`send_no`、`optional_pages`、`sheet`、`na_kind`、`defects`；修改進貨數量、系統、批次標籤不改變雜湊；修改實際檢查日、類型、位置名稱或送出次數會改變；格式 1 預覽顯示「系統已更新，請重新產生預覽」且不可核發，重新產生後可核發 | RPT-R40 |
| RPT-AC50 | 三張查驗單跨兩種類型與系統，其中一張已在其他報告，另有已作廢與不同檢查層級者 | 呼叫整張展開、批次建立（預覽與實際）與建立草稿 | 展開結果與逐項全選等價，提醒含 `mixed_types`、`already_in_report`、`open_defects`；分組依（系統名稱，類型），每組一份，全部成功或全部不建立；超過 20 組 422；同 `Idempotency-Key` 重送回相同結果、內容不同 409，缺 header 422；已作廢或層級衝突被拒並列出原因；混類型與重複收錄不阻擋 | RPT-R41、RPT-R01、RPT-R04 |
| RPT-AC51 | 查驗單分別被現行已核發報告、僅草稿或待核發報告、產出中報告、歷史被取代報告收錄；作廢與報告的新增收錄並行 | 嘗試作廢（含並行情境），之後恢復 | 被現行已核發報告收錄者不可作廢並回報告編號；僅草稿、產出中或待核發者作廢後被移出、預覽標過期並說明原因；產出中的報告收尾回 409 `report.source_changed`；恢復不自動加回；歷史版不擋也不變；移出後沒有查驗單的報告不能產生預覽；作廢與產製收尾、核發並行不死結（先鎖報告再鎖單，鎖後重查，重試至多 2 次後 503）；三個服務函式回傳符合契約 | RPT-R42 |
| RPT-AC52 | 有資料的 v0.7.7 資料庫（報告、系列、快照、樣板、編號高水位、稽核；其中一個專案有手改成「-050」後已清空或已釋放的系列） | 未設定與設定 `INSPECTFLOW_ALLOW_DOMAIN_RESET=1` 各執行升級（M2、M3） | 未設定時 M2 中止且不改資料；設定後報告相關八張表為空但表結構仍在，樣板、樣板版本、`report_sequences`（高水位只增不減）、稽核筆數不變；升級後自動配號不再發出 050 或更小的已出現號碼；M3 只加欄與建 `report_events`，新欄存在且預設值有效；M3 依賴 M2；SQLite 與 PostgreSQL 都通過；之後新配的編號不與已發出的紙本撞號；migration 不刪 Storage 檔案 | RPT-R43 |
| RPT-AC53 | 報告相關畫面、錯誤訊息與手冊 | 逐頁檢查用詞 | Word 樣板一律稱「報告樣板」，檢查表範本庫一律稱「檢查表範本」，兩詞不混稱「範本」；權限名稱沿用既有「範本管理權」處須註明對象是報告樣板 | RPT-R08、RPT-R24 |
| RPT-AC54 | 現行已核發版已登記送出，且有回覆與紙本退回；另一系列在登記後已核發同系列新版；工程師與經理各自操作 | 作廢登記（無原因、有原因）、依附未清先作廢送出、依序作廢退回與送出、作廢後重新登記、對已有後續核發的登記作廢、重複作廢、作廢內部事件 | 只有專案經理可作廢，其他角色 403；原因必填 422；依附未清回 `report.void_blocked_by_dependents`；依序作廢成功，原事件仍在且標已作廢、追加一筆 `EVENT_VOIDED`，沒有任何更新或刪除；作廢送出清空送出資訊，進行中的工作版送出次數與字母重算並標預覽過期；作廢後重新登記取得下一個 `slot_no` 且不被舊登記擋住；後續已核發時回 `report.void_blocked_by_later_issue` 並指出版次；重複作廢與作廢內部事件 409；每筆作廢同交易寫稽核 | RPT-R33、RPT-R31、RPT-R32 |
| RPT-AC55 | 專案相關公司設有承包廠商與監造單位；另一專案沒有設定；報告人所屬公司為承攬方 | 建立草稿、更換公司與逐欄覆寫、產生預覽、改專案相關公司後再看預覽 | 兩個角色依順位預填，沒有來源者為空；覆寫與更換只屬本報告；內建版面抬頭印承包廠商與監造單位，空者不印欄位；`company_roles` 進快照，改專案相關公司使待核發預覽過期；超出候選範圍的公司 422 | RPT-R44、RPT-R09 |

## 待釐清

- OQ-07：樣板匯入語法依負責人裁定 [#77 留言](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7331067154) 已採受限文字標記；缺圖出報表規則仍未定。
- OQ-19：是否標示照片已調整未定。
- RPT-R09 的 ProjectCompany 依本 PR 定稿的 domain-model DOM-R84；#904 待 #922 後端與 #923 設定頁落地，不另行決定角色映射模型。
- 檔案儲存保留期、錯誤細節揭露與產製並行上限由實作任務具體化。
- OQ-20：業主線上查驗細節（v0.8.1），本規格不涵蓋。
- 簽回掃描檔不在 v0.8.0，之後處理；屆時另開議題，不在此預先定義欄位。
- 非完全確定，待負責人或實作確認：(1) 核發時間取「核發請求開始產製正式檔」的時間；(2) 送審面單、查驗申請單欄位待確認；(3) 二級（抽查（驗））專案的簽名欄角色名稱暫定為「現場檢查人員」「監造單位代表」，待確認；(4) 缺失狀態的畫面用詞依查驗單總規格（待處理、改善中、已改善），#1274 原稿寫「待處理」，以總規格為準。

## 稽核事件

核發、成功取代舊版及產製失敗須依 [`audit-log`](../audit-log/spec.md) 規則提出事件登記，事件欄位與觸發時點為本規格設計，於 T2/T8 對應驗收；不得記錄文件內容或敏感錯誤細節。v0.8.0 新增 `report.sent`、`report.event_voided`、`report.owner_responded`（`after` 含接受或不接受，不含原因全文）、`report.paper_returned`、`report.default_template_changed`、`report.number_start_changed`，皆為專案範圍、與來源動作同交易提交；`report.revision_created` 的 `after` 帶新版字母與送出次數。事件欄位形狀為規格設計。

R2 依既有稽核單一入口只登記產製失敗事件 `report.generation_failed`：專案範圍為 `report` entity，`entity_id` 是新草稿 Report ID，`project_id` 與目前操作者由共用入口取得，`before` 為空；`after` 僅含 attempt ID、安全 error code，及 B2 發生時的問題 photo IDs。每個失敗 attempt 恰一筆；事件與失敗 attempt 同交易提交，稽核寫入失敗則整筆產製回滾。此事件用 `CREATED` kind 表示新增一筆失敗紀錄，不代表 Report 產製成功。此欄位形狀為規格設計（非負責人裁定），依 ALG-R07～R09、R14；不新增核發、取代或成功事件。

## 變更紀錄

- 範圍變更（負責人同意 v0.8.0 總計畫，#1302）：報告以查驗單為收錄單位；新增版次字母、送出次數、登記事件、版次與更正紀錄頁、專案預設樣板、選配頁、列印內容目錄與快照格式 2（RPT-R31～R44、RPT-AC38～AC55）；改寫 RPT-R01、R03、R04、R07、R08、R10、R22、R24；移除 R1 暫行切片敘述與 Plan 篩選；升級時報告資料一次性清空。逐條規則以意圖與規格 PR 合併為確認；追蹤：[issue #1302](https://github.com/speko-tw/inspect-flow/issues/1302)。
- 範圍變更（負責人直接指示，#908）：依[核可原型與版本移除](https://github.com/speko-tw/inspect-flow/issues/908#issuecomment-8006520062)、[子頁籤命名](https://github.com/speko-tw/inspect-flow/issues/908#issuecomment-8006551436)、[名稱與說明](https://github.com/speko-tw/inspect-flow/issues/908#issuecomment-8006652453)，新增 R5 管理切片與 RPT-AC32～AC36；技術細節依 R5 標為協調者判斷，同 PR 更新計畫與實作，不改其他未定案範圍。

- 範圍／意圖變更（負責人直接指示，#1076）：更新結案、封存、報告匯出例外、完整封存包、移出與正式銷毀的報告門檻；RPT-R25／RPT-AC27 於本 PR 合併後凍結。來源：[負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)；追蹤：[issue #1076](https://github.com/speko-tw/inspect-flow/issues/1076)。
- 範圍變更（負責人直接指示，#1089、#1090）：加入 v0.7.3 R1 頁籤、暫存挑選與摘要預覽切片；R1 權限暫用 `inspection_result.read` 為協調者判斷（非負責人裁定），P3（v0.7.6）改為 B4 四角色規則。R1 不建立 Report、持久化選取或產生檔案；R2～R5 與 OQ/G 維持草稿及待決狀態。
- 範圍變更（負責人裁定，#1071）：公司與人員採停用可恢復／刪除永久退場，明定清除主檔、歷史保留、引用與報告交界及驗收；來源：[公司與人員生命週期裁定](https://github.com/speko-tw/inspect-flow/issues/1071#issuecomment-7706533623)，由 #1077 於 v0.7.5（P2）承接程式。

- 範圍變更（負責人指示，#917）：依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)定稿公司來源順序、client_name 僅名稱建議、報告逐欄可改且不回寫及不沿用上份報告（RPT-R09、RPT-AC20）。保留 #873 公司欄位與快照規則；候選與刷新／並行處理為規格設計。
- 規格澄清（協調者判斷，非負責人裁定，可推翻，#1270）：補充 RPT-R12、RPT-R14 對舊格式快照的過期判斷與核發守門，見[快照格式版本](#snapshot-format)。原先「升級後各顯示資料已變動一次」的說法作廢。
- 初版依 #108 工作單建立，引用 #94、#95、#77、#80、#84、#871、#873 的裁定及來源；依審查意見重整資料歸屬、狀態、API、AC 與任務計畫。

- 範圍變更（負責人指示，#1136）：RPT-R22 完成日期篩選改用 Asia/Taipei 日曆日，起訖日皆包含；API 的 aware timestamp 仍按 instant 篩選。依據：[負責人指示記錄](https://github.com/speko-tw/inspect-flow/issues/1136)。

## R3 表單契約（#907）

依 issue 2026-12-18 澄清與 2026-12-20 協調者定案（非負責人裁定，可推翻）：

- 挑選 → 填寫 → 產生與下載。按下一步才原子建立草稿、編號與選取；報告列表及詳情可接續草稿。新增不直接重做 R2 pipeline。
- 工程名稱、業務編號、業主與工程地點可還原且只影響本報告；修改工程名稱／業主時提示改專案資料的入口。分項、逐筆檢查位置／日期、查核結果、實測值與照片只讀。欄位旁如實說明目前內建樣板實際印出位置。
- 報告日期預設產製當天（Asia/Taipei），可改，使用 `header.report.date` 及 `{{報告日期}}`；核發後沿用既有不可編輯守門。它與查核日期分開，舊快照不補寫。
- GET 列表改 cursor；依 `(created_at, id)` 降冪，回 `items`／`next_cursor`。GET 詳情濾掉舊無效覆寫鍵，另回 `defaults`、`editable_fields`、唯讀 `coverage` 與產製當時的 `preview_form`。
- PATCH `/form` 必帶 `expected_form_revision`，在專案鎖內比對，不符 409；省略 name 或 text_fields 保留原值，明示 text_fields 代表整包取代（空物件可還原）。未變更不增版或記稽核。舊 `/text` 入口轉入同一表單稽核實作，新畫面只走 `/form`。
- 文件編號比較在前後端採 trim、NFKC 及不分大小寫；後端在專案鎖內檢查所有未釋放系列，避免併發占號。顯示值保留大小寫；使用者手改的流水號遠大於已儲存的號碼時提示，系統配出的號碼不提示；手填號碼與別份未釋放編號的結尾「代碼－類型－流水號」相同時，在編號欄旁提醒但不阻擋，文字不斷言哪一段不同（#1281）。
- 列表提供原地確認的捨棄草稿。確認文字「編號不回收」指系統預設序號不倒退；初版取消後明示重用仍沿用 RPT-R21，系列 tombstone 保留。
- 資料異動顯示「資料已變動」，系統更新造成的過期顯示「需重新產生」（[快照格式版本](#snapshot-format)）；舊預覽取不可變快照文字，下載註明「過期・僅供核對」。下載檔名依 RPT-R32 與 v0.8.0 API 契約第十二項（預覽 `{文件編號}_{字母}_預覽`、正式 `{文件編號}_{字母}_第{N}次送出`），以 UTF-8 filename* 傳送。
- 產製沿用 R2 的同步請求、10 分鐘 lease 與回收；不保證離開後持續運作，文案提醒保留頁面，連線中斷可由列表回查，GET 回收過期 attempt 後可重試。

協調者判斷，可推翻：前綴預設採既有 Project.project_code，文件類型採 RPT；系統代碼與樓層範圍留空供本報告文字輸入，不新增專案設定。預設名稱用查驗單的分項名稱：只有一個分項時用該名稱，多個時為「首個分項名稱等 N 項」。未提供自訂樣板時使用現有內建樣板服務，不修改舊版本。

## R3 審查修正（#907，協調者判斷，非負責人裁定，可推翻）

- **重產前把已存勾選對回目前來源**：複查會換掉項次、結果與照片的 id，更正結果會換掉量測列。重產前由 `report_selection` 的單一共用函式，以「項目＋來源項次（＋欄位）」對回目前有效的紀錄並就地更新勾選列；之後的「出新版」沿用同一函式。對不回去的（作廢或刪除的照片、查無有效結果的已選項次、複查後新增而未被勾選的項次、結果或量測）不得產出缺漏的報告：回 409 `report.selection_outdated`，列出項目名稱與原因，請使用者回「挑選」重新確認。複查後新增的照片只提示，不擋產生（可選照片，由使用者決定是否收錄）。
- **來源修訂雜湊只涵蓋本報告**（RPT-R12，#1145）：只算已勾選的項目、項次、結果、量測、這些項目底下的全部照片，以及印在報告上的專案表頭；其他任務或專案欄位異動不讓這份預覽過期。鎖序不變。舊快照的雜湊不相容，過期說明依[快照格式版本](#snapshot-format)，不說成資料變動。
- **詳情與列表補齊原型**：列表回 `content`（項目數、照片數）、`updated_at`、`change_summary`；詳情回 `generated_at`、`preview_counts`、`selection_issues`、`changes`（後端能可靠算出的才列，否則寫「查核資料有修改」）、最近 20 筆 `attempts`（失敗原因與建議為白話，重整後仍在）以及目前預覽的 `snapshot_id`、`snapshot_sha256`。列表查詢數不隨筆數增加。
- **欄位鍵與樣板一致**：「自主檢查表」區段的欄位鍵為 `form.*`（流程為 `form.report.workflow`，單選：施工前、施工中、施工完成，空白則三項都不勾），其餘表頭欄位為 `header.*`；每欄回 `where`（印在哪裡，目前樣板不印者明說）。自訂樣板的 `{{業主}}` 未覆寫時印專案業主。
- **輸入驗證**：文件編號拒絕零寬、方向控制、控制字元（含 NUL）；報告名稱與文字欄位拒絕 NUL 與控制字元（保留換行、跳格）；報告日期須是有效的 `YYYY-MM-DD`；沒有任何勾選項目不得產生；產生中改挑選範圍回 409 並說明。
- **產生失敗的分類**：產製期間來源改變回 409 `report.source_changed`、被回收回 409 `report.attempt_superseded`，畫面說「表單已保存，再按一次」，與表單存檔衝突（別處已改，提供「載入最新內容」）分開；照片讀不到時逐張列出所屬項目與項次。
- **唯讀成員**：沒有 `report.read_history` 者仍看得到「報告」頁籤，列表以白話說明「目前還沒有可看的正式報告」，不顯示權限錯誤；正式報告核發功能上線後由核發報告接手。有讀取、無修改資格者，列表與詳情標明只能查看。
- **回饋與離開**：結果與錯誤訊息貼近觸發的按鈕（UDS-R18、RG-M25）；捨棄成功訊息在列表上方，按鈕為「確認捨棄」；產生成功寫「預覽已產生」並把焦點移到預覽區；挑選頁與表單頁有未存內容時離開先確認；套用編號組成不算「未儲存」，編號欄位按 Enter 不送出整份表單。

捨棄新增稽核 `report.draft_discarded`，project-scoped，before／after 只記 status；不記檔案內容。編號與表單沿用既有兩項事件。

## R3 第 2 輪審查修正（#907，協調者判斷，非負責人裁定，可推翻）

- **新預設名稱由詳情推導且記得住**：報告記住「使用者最後看過並決定的預設名稱」（`name_default_ack`，可空，既有報告為空值）。挑選範圍改變後，預設名稱與它不同、也與目前名稱不同，詳情就回 `name_proposal`；重新整理或從列表接續都還在。選「套用新預設」只是把名稱換成新預設；選「保留目前填寫」或自己改了名稱，記在報告上、不再追問同一個預設（保留不增加表單版次，預覽也不因此過期）。沒有記錄的舊報告，改範圍前先記下當時的預設名稱。只有名稱依挑選範圍而變，其餘欄位的預設來自專案資料，不提示。
- **專用錯誤碼**：表單或編號被別處改過回 409 `report.form_conflict`；兩個分頁改挑選範圍回 409 `report.selection_conflict`；套用編號組成時報告已被改過回 409 `report.numbering_conflict`；產生中改範圍、表單、編號或捨棄回 409 `report.generating`；編號（含組成後）超過 100 字回 422 `report.document_number_too_long`（欄位 `/document_number`）。畫面依代碼說明原因與下一步（載入最新內容、等產生完成、縮短哪些欄位）。契約檔 `frontend/src/admin/reports/fixtures/report-errors-contract.json` 由後端測試逐字比對實際回應，畫面測試的錯誤取自它，兩邊對不上會立刻失敗。
- **先鎖報告列再讀狀態**：儲存表單、改編號、套用編號組成、改挑選範圍、捨棄草稿，都先鎖報告列（PostgreSQL `FOR UPDATE`；SQLite 以不改內容的 UPDATE 先取得寫鎖）再讀狀態。避免「重新產生」與儲存同時發生時，表單把「產生中」改回草稿、產製紀錄卻停在進行中而永久卡住，以及改範圍與重新產生因順序相反而死結。鎖序統一依[鎖序](#lock-order)。
- **沒收的內容不算「新增」**：新增的項次、結果、實測值要先看自然鍵（項目＋來源項次＋來源欄位）在勾選儲存當時有沒有出現過，不是看新列的建立時間；複查換了新列，使用者先前沒收的仍不算新增，也不擋重產。真的新增的（先前沒有的項次或欄位）仍要使用者確認。照片沒有自然鍵，仍只提示。
- **同一項目用在多個任務**：錯誤與變動說明在標題相同時加上「（任務：…）」，單一任務不加。
- **專案狀態**：報告頁讀共用的專案狀態。結案：可新增、改挑選範圍、填表單、產生與捨棄；封存：唯讀並說明「專案已封存，要修改請先恢復專案」，後端以 `project.archived` 拒絕，查看與下載照舊。


<a id="snapshot-format"></a>
## 快照格式版本（#1270，協調者判斷，非負責人裁定，可推翻）

快照記錄自己的格式版本，讓系統分得出「系統更新」與「有人改過資料」。補充 RPT-R12（過期）與 RPT-R14（核發檢查），不新增狀態或 migration。

**格式紀錄**

| 版本 | 起始版本 | 說明 |
|---|---|---|
| 無 | v0.7.6 以前 | 快照沒有版本，一律視為舊格式 |
| 1 | v0.7.7 | 第一個有版本的格式 |
| 2 | v0.8.0 | 查驗單取代計畫層；字母與送出次數；列印內容 v2；缺失與改善；選配頁。整版只升一次，格式 2 的清單見下 |


**格式 2 的快照鍵**（相對於格式 1；`backend/tests/fixtures/report_snapshot_format.json` 同步更新，整版只由報告線的 B4a 把版本號改為 2；其他線的 PR 不改版號、不改快照鍵與雜湊來源，只在查驗域重置時做計畫引用移除與欄位來源替換的最小調整，見 `plan.md`，期間 `plan_id`、`plan_name` 以固定空值保留到 B4a 才移除）

| 位置 | 變動 | 說明 |
|---|---|---|
| `report.letter`、`report.letter_index` | 新增 | 版次字母與其序號（RPT-R31） |
| `report.send_no` | 新增 | 第 N 次送出（RPT-R32）；預覽為暫定值 |
| `report.optional_pages` | 新增 | 字串陣列，內建版面據此輸出選配頁（RPT-R38） |
| `report.revision_label` | 移除 | 由 `report.letter` 取代；`report.revision` 保留，只當流水序 |
| `inspection_items[].plan_id`、`plan_name` | 移除 | 計畫層已拿掉；批次標籤不印，不進快照 |
| `inspection_items[].sheet` | 新增 | `name`（分項名稱）、`checklist_name`（檢查表名稱，作標題）、`inspection_type`、`phase`、`inspection_date`、`location`（`text`、`zone_name`、`floor`）；進料另有 `intake`（`arrival_date`、`delivery_no`），測試另有 `test`（`medium`、`test_pressure`），非該類型時省略該物件 |
| `inspection_items[].points[].result.na_kind` | 新增 | `NONE`、`CANNOT_MEASURE` 或 null |
| `inspection_items[].points[].defects[]` | 新增 | 每處缺失一筆（`result_deficiencies`）：`id`、`seq`、`place_note`、`description`、`severity`、`latest_follow_up`（`deficiency_follow_ups` 最新一筆：`id`、`state`（`IMPROVING`／`IMPROVED`）、`method`、`note`、`created_at`、`created_by_name`、`photo_count`；沒有改善紀錄為 null，印「待處理」）；只含項次與其不符合判定都有收錄者（RPT-R39） |

刻意不進快照也不進雜湊的資料：進貨數量與單位、存放位置、系統、批次標籤、預定完成日、預定改善日（這些不印；改它們不使預覽過期）。查驗單狀態（`task_status`）與項目狀態（`item_status`）仍留在雜湊來源：並行作廢漏移出的查驗單會因狀態改變而讓預覽過期、不能核發。

**格式 2 的雜湊來源**（`scoped_revision_hash` 的輸入）

| 變動 | 內容 |
|---|---|
| 加 | `sources[].sheet`（與快照同一組印出欄位）、`points[].result.na_kind`、`points[].defects[]`（只計項次與其不符合判定都有收錄者）、頂層 `numbering`（`letter_index`、`send_no`） |
| 加 | `zone_name` 之外的位置樓層 `zone_floor`；兩個公司角色（承包廠商、監造單位）的 `company_roles`（`role_key`、`company_id`、`field_overrides`、`source_revision`，RPT-R44） |
| 減 | `sources[].plan_name`；`sources[].needs_reinspection`（已完成的單不再因檢查表修改而變動，查驗單總規格已撤回該欄；未完成的單仍不可選，RPT-R01） |
| 不變 | 專案表頭、項次與結果、量測、照片集合、`task_location_text`、`completed_at`、`task_status`、`item_status` |

統一由報告線負責：以上全部（含 `report_view_model`、`report_selection` 的雜湊來源、內建樣板新版面與 `mapping_json`、核發檔頁尾）由報告線在同一發版窗口內合併；其他規格的 PR 不得單獨改動快照或雜湊。

**規則**

- 快照頂層**必須**有 `format_version`，並納入快照 SHA-256。
- 沒有版本，或版本與目前程式不同（較舊、較新都算），預覽一律過期、不得核發。產生時蓋版本，清單、詳情、預覽下載與核發共用同一個判斷（`report_snapshot_format`）。
- 核發在轉檔前先檢查，取得報告列與來源鎖後再檢查一次；以鎖內結果為準。不符回 409 `report.preview_outdated`，標過期但不改版次、編號與表單；重新產生後即可核發。
- 說明一律為「系統已更新，請重新產生預覽」。舊格式的雜湊無法比較，**不得**據此說資料有修改；清單與詳情另回 `system_updated`，畫面狀態顯示「需重新產生」。
- 詳情仍以快照內容比對，真的有人改過時照樣列出具體變動；比對不出來就不提查核資料。
- 變動說明包含照片註記的改寫、補上與清空。使用者只是改變要不要收錄註記，不算註記被修改。
- 已核發與已被取代的報告不做這項判斷，狀態與檔案不變。

**什麼時候提升版本**

- 快照欄位新增、移除、改名或意義改變。
- 來源修訂雜湊的輸入或範圍改變。
- 同一份快照印出來的正式檔會不同：核對過的預覽必須與核發的檔案一致。

只跟已發布的版本比。尚未發布的多項改動共用同一個版本號（v0.7.7 的報告改動都屬版本 1；v0.7.8 不再發布報告改動，v0.8.0 的全部改動共用版本 2）；已隨正式版發布的版本號不得沿用。

**防呆**：後端測試以固定資料產生完整快照與雜湊輸入，和 `backend/tests/fixtures/report_snapshot_format.json` 逐項比對，不同就失敗並說明處理步驟。比對完整內容而不只是欄位名稱，因為只改收錄範圍時欄位名稱不會變。測試無法得知版本號是否已發布、也看不到版面改動，這兩項由[發版檢查](../../release.md#report-snapshot-format)確認。

**驗收**

- v0.7.6 產生的預覽升級後都不能直接核發，說明為系統已更新；重新產生後核發，版次與日期正確。
- 舊格式之後真的有人改表單、結果或註記，仍列出具體變動。
- 轉檔期間格式才變成不符，由鎖內檢查擋下，不留檔案。
- 已核發報告的狀態、檔案與下載不變。

## 核發畫面切片（#909）

依 [負責人核可原型](https://github.com/speko-tw/inspect-flow/issues/909#issuecomment-8006519389) 實作核發按鈕先於進度圖、不符合提醒、核發後下一步、工程師聯絡經理與單版不顯示歷史。核發 POST 必帶詳情提供的 `snapshot_id` 作 `expected_snapshot_id`；409 載入最新並要求重新核對。正式詳情僅取既存報告與固定快照，不以目前來源資料重建內容。GET 清單與詳情最低權限為 `report.read`，查閱人員清單只列 ISSUED、詳情拒絕其他狀態；歷史與預覽維持 `report.read_history`。

修訂說明畫面依已核可原型列為必填，空白不得建立新版，最多 2000 字；既有後端 API 的選填相容契約維持。協調者判斷，可推翻：版次歷史保留 API 有界分頁。封存遵循 RPT-R25 的現行唯讀規則，結案仍可依角色操作；不採 issue 舊內文的封存可寫敘述。作廢與業主簽回不在本切片。

### R4 第 2 輪來源與鎖序澄清（#905，協調者判斷，可推翻）

- 專案概況「可以出報告了」依成功產製快照內的查驗單（查核項目節點）ID 判斷；只要該查驗單有部分內容列入快照就算已納入，不要求項次全選。依 #1253 的既有實作語意，協調者判斷，可推翻。
- RPT-R03／R12：查驗報告只使用一般查驗照片；`Evidence.result_id` 不為空的改善複查照片排除於來源、挑選、照片計數、內容、引用與來源修訂雜湊。日後缺失報告（#1170）另行讀取改善照片，不沿用此來源集合。
- 出新版複製勾選時保留原 `created_at`，以原使用者確認時間辨認真正新增的項次；只有使用者重新儲存挑選才更新此基準，重查換列與新增內容仍依自然鍵區分。
- 核發鎖到報告列後，先判斷已核發／已取代並回 `report.already_issued`，再核對預覽識別及取得來源／專案鎖。產製成功收尾先鎖報告列，再鎖來源與專案、搶占 attempt；失敗收尾與租約回收也先鎖報告列再搶占 attempt。出新版先鎖前版報告列再鎖系列，避免前版外鍵鎖與核發取代反向等待；捨棄、表單編修沿用報告列優先順序。
- RPT-R27：核發遇到照片讀取或影像損壞而回 422 時，沿用產製的 `PHOTO_UNAVAILABLE` 契約，回傳 `photo_ids` 及 `photos`（逐張 `id`、項目與總覽／項次位置 `label`），保留待核發預覽供修復後重試。


### #1264 檢查人員（協調者判斷，可推翻，非負責人裁定）

- 取值與格式見 RPT-R28。內建樣板的檢查人員欄：非代登「姓名」；代登「實際檢查人」換行「（代登：登錄者）」。自訂樣板新增欄位目錄項「代登資訊」（`inspection_item.proxy_note`），不改 `{{檢查人員}}` 的意義。
- 來源雜湊不含檢查人員。這項修正之前產生的預覽，檢查人員欄仍是舊結果；舊預覽是否過期與說明文字，由 #1270 的格式版本機制統一處理（不得說成「有人改過資料」），本張不自行實作版本機制。
- 檔案屬性（RPT-R29）與二級專案提示（RPT-R30）同在這一張。
- 舊快照（沒有 `inspector` 欄）核發時照舊快照內容輸出，不因新規則悄悄改變。

### #909 第 1 輪修正（協調者判斷，可推翻，非負責人裁定）

核發或建立新版遇到斷線、逾時或未分類閘道失敗，先重讀報告；核發已提交就切換正式結果與下載，新版則重讀歷史找工作版，不能以回應遺失宣稱交易未完成。讀不到時明說無法確認並提供重新整理。明確拒絕依照片、存檔、等待秒數、來源變動或封存個別說明；封存同步外殼與子頁唯讀狀態。核發錯誤綁定畫面所核對的快照與狀態，新快照或新狀態不保留舊錯誤。

詳情沿用清單的同系列現行版／工作版查詢，不以 DTO 預設 false 代替事實。已有工作版時顯示實際字母的「看新版」入口；並行新版衝突重抓歷史，只顯示一次錯誤。查閱人員的非現行版 403 僅得附同一已授權專案、同系列現行版 ID，供安全導覽，不附被拒版本名稱、狀態或內容；無現行版則返回清單。核發確認補使用樣板、預覽時間、取代目標及醒目不符合警示；核發、預覽雙檔與重產集中在同一操作區，手機以實際幾何量測驗收。

正式引用照片的更正依 CMV-R11、KD-55、KD-62 分兩路。若照片放錯但查核判定與實測值正確，專案經理出新版並在挑選時取消該照片，不必重新查核；若查核判定、實測值或現場查核也要更正，則由內業依既有重新查核流程處理，現場補查補拍並完成後，再出新版挑選正確內容。兩路都不改寫舊正式檔。

### 收錄範圍的判定（#1259，協調者判斷，可推翻，非負責人裁定）

**兩層**：第一層是使用者的選擇（項目、項次、判定與實測值、照片、註記各自勾或不勾），第二層是實際是否收錄，由選擇、上層狀態、共用照片與來源推導。取消上層只影響第二層。摘要、提醒、檢查層級限制（RPT-R04）與送出內容都只用推導結果。

| 情況 | 規則 |
|---|---|
| 取消項目、項次或照片後再勾回 | 下層恢復原本的選擇；「全選目前結果」也一樣。 |
| 項次逐一取消到不剩 | 項目不收錄並說明；再勾項目時恢復全部項次，其他個別取消照舊。 |
| 未勾選的項目 | 下層停用，不能由下層把項目選進報告。 |
| 勾回項次讓項目變成收錄 | 與勾選項目相同，先檢查檢查層級。 |

**勾選紀錄的意思**：`ReportSelection.selected=true` 是有收錄；`false` 是使用者個別取消；沒有紀錄是跟著上層不收。上層有收錄卻沒有紀錄時，上次確認當時就有的視為刻意不收（舊資料的註記以此表示取消），之後才出現的是新增。未收錄的項目得保留個別取消的紀錄。

- **沒有收錄的不符合**：依目前判定與勾選計算，項次或判定任一沒有收錄就列出；取消當時符合、重新查核後改判的也算。整個項目沒勾的不提醒，但收合時的展開按鈕寫出不符合的項次數。位置：挑選頁的項目列（收合時也在）、項次與摘要，表單的「本報告涵蓋」，詳情的操作區與核發確認框。只提醒、不阻擋，成品不印。
- **重新查核後**：詳情的 `selections` 回傳對回目前來源的識別；另回 `selection_review`，列出刻意不收（`not_collected`）、新增（`new_sources`）與判定改變（`judgment_changes`）。重開挑選與出新版使用同一份結果：刻意取消的保持取消，新增的預設勾選並標「新增」，改判的項次寫出前後判定。`selection_issues` 增加不阻擋的 `judgment_changed`、`nonconforming_omitted`。新增項次、結果或實測值仍須重新確認。
- **變動說明**：`changes` 只比對前後都收錄的來源內容；使用者改了取捨時寫「收錄範圍已修改。」；「新增了 N 張照片」只算 `new_sources`。
- **照片頁的結果**：只有總覽照片寫「總覽」。項次照片依項次順序列出判定，沒有收錄判定的寫「—」，例如項次「1、3」、結果「符合、—」。
- **註記**：每張收錄的照片都記錄註記的選擇，不看目前有沒有文字；之後補上的文字，沒有取消過就收錄。

## R5 報告樣板管理（#908）

範圍變更依[負責人核可原型](https://github.com/speko-tw/inspect-flow/issues/908#issuecomment-8006520062)、[子頁籤補充](https://github.com/speko-tw/inspect-flow/issues/908#issuecomment-8006551436)、[名稱與說明補充](https://github.com/speko-tw/inspect-flow/issues/908#issuecomment-8006652453)，在 #908 同一 PR 寫回規格與實作；本切片待人工審查合併後放行，不替未完成的報告能力定稿。

- 「範本」子頁籤依序為「檢查表範本｜報告樣板｜建議」，頁外保留「檢查表範本」全稱。既有可讀報告樣板的成員可以唯讀查看；上傳、改名、改說明、啟用、移除只用現有樣板管理權，系統管理員例外沿用現制。管理權不開放專案報告與照片。
- 清單顯示名稱、說明、使用中的版次、使用這版的報告份數與最後更新日期，可搜尋名稱與說明；詳情每一版列上傳者、日期、「這版改了什麼」與使用份數。份數是全系統資料，只給有樣板管理權的人，其他人的回應為空值、畫面不顯示。「這版改了什麼」在上傳新版本時選填，上限 500 字（協調者判斷，可推翻），附在該版本、不可再改。
- 新增填自訂名稱與說明、選 Word，先檢查，再保存為未啟用版本。檢查一次列出全部問題，每項附標記、位置、修法，認不得的欄位附相近名稱；只有表格結構讀不下去時才提早停，一次最多列 50 項。相近名稱只是提示，不當別名接受；有任何問題仍一律拒絕。照片欄位必須放在 `照片` 區塊內，項次欄位必須放在 `項次` 區塊內：放在外面時照片會讓每次產製失敗，其他欄位一律印成空白，因此檢查即拒絕（協調者判斷，可推翻）。目錄內的欄位一律接受：沒有資料來源的欄位（改善前／中／後照片、複查日期、複查人員）產製時給空值，不拒絕樣板，也不從欄位清單隱藏（來源見 RPT-R08 的相容欄位表）。
- 查核項目層級的欄位（分項、任務名稱、檢查人員、代登資訊、查核位置、查核日期）放在主文件的重複列之外時，該欄位所在的分頁範圍依查核項目各印一份，從新的一頁開始；分頁範圍以作者放的手動分頁、段落前分頁或分節符號切開，不含這類欄位的範圍（例如封面、共用照片頁）整份報告只印一次。這類欄位不得放在頁首頁尾，因為頁首頁尾每頁相同。逐項目列印的頁面，`統計` 只計該項目，照片編號仍以整份報告連續計算（協調者判斷，可推翻）。
- 分頁範圍的判斷依 Word 的換頁規則：同一段裡分頁符號後面的文字算下一頁的開頭，前後都有文字就從分頁處拆成兩段（LibreOffice 會把分頁和下一頁標題存在同一段）；段落前分頁也看樣式的設定；分節換不換頁由下一節的類型決定；表格裡的分頁符號不換頁。
- 逐項目列印的分頁範圍中間不支援不換頁的分節（連續分節，繁中版 Word 標示為「接續本頁」）：表頭與項次表會對錯項目，檢查時退回並說明位置與改法；不逐項目列印的頁面可以用（協調者判斷，可推翻）。
- 逐項目列印的成品，存檔前必須核對每一頁範圍：只能有一個查核項目的表頭，項次與照片列都屬於同一項目，項次數與該項目收錄的一致；不一致就失敗，不輸出檔案。分頁範圍與列印共用同一個判斷，擋得住的是表頭與項次不符，不是分頁判斷本身出錯。
- `照片結果` 印照片所連項次的結果，沒有收錄判定的項次印「—」（與內建版面相同，#1259）；沒有連到項次的總覽照片印「總覽」。`查核日期` 印日曆日。
- 自訂樣板產出的檔案不帶出樣板檔案自己的屬性：作者、最後修改者、公司、主管、主旨、關鍵字、註解、類別、狀態、識別碼、文件範本屬性、自訂屬性與檔案縮圖；標題與時間依 RPT-R29。
- 重複列一列都沒有時（例如沒有照片或沒有缺失），該表若沒有其他列就改成空段落，不留下沒有任何列的表格，避免 Word 判定檔案損壞。
- 提供可下載的示範樣板（`GET /reports/templates/example`），由程式產生、內容完全虛構、原檔可通過檢查；手冊以它教學。
- 位置檢查只在檢查與匯入時套用；更早存入的樣板若因此產製失敗（照片欄位放錯位置、逐項目列印的頁面有連續分節，或成品核對不一致），說明請使用者找樣板管理者修正樣板，不叫人重試。通過後逐項列標記與位置。
- 試印用固定虛構資料走與正式報告相同的產製程式：頁碼、簽名留白、重複列與浮水印都和報告預覽一致；示範資料有四列項次與三張圖形照片。正式報告目前沒有資料來源的欄位照樣留白（協調者判斷，可推翻）。結果顯示在該版本的區塊內並捲入視窗，按鈕旁有進度；不能取真實專案資料。另有 Word 下載。確認後才啟用，之後建立報告可選啟用版本，顯示名稱與說明。
- 名稱 1～200 字，不得含換行或控制字元，也不得整串都是看不見的字元；同名先提醒並由後端覆核；儲存時帶修訂號，別人先改過就拒絕並請使用者載入最新內容。說明選填、上限 2000 字（協調者判斷，可推翻）。名稱與說明可改且留下操作紀錄，內建樣板亦可改（協調者判斷，可推翻）；內建身分採正式 `is_builtin` 欄位提供前後端使用，不依可改名稱判斷；預設名稱為「通用自主檢查表」，不覆蓋管理員自訂名稱。
- 內建樣板分開記錄「系統出貨的版面」（`is_system`）與「管理者自選的版本」（`version_chosen_at`）。沒有自選時一律用系統最新版面：程式帶來新版面時，啟動即在同一份內建樣板加一版並啟用，舊版本與已採用它的報告都保留。管理者啟用系統最新版面以外的版本就是自選，之後系統仍會登錄新版面但不啟用；選回系統最新版面即恢復自動跟著更新（協調者判斷，可推翻）。v0.7.4 與 v0.7.6 都產過報告的站台會有兩份內建樣板，不合併，預設指向版面最新的那一份。
- 啟動時登錄內建版面失敗只記警告（不含路徑或連線字串），不阻擋服務；之後建立報告時補建，若因此換版，回應請使用者確認目前的樣板後再送出，不默默改用別版。
- 建立報告的選單列出全部可用樣板，包含每一份內建樣板，一律送出畫面顯示的實際版本；位置在「下一步」之前，摘要也列出目前的樣板。選了哪份樣板不影響文件編號的預設格式。報告詳情與核發確認框列出同一份樣板名稱與版次：已核發，以及預覽有效的待核發報告以快照為準，還要重新產生的報告顯示下一次會用的名稱與版次。查閱人員只看正式檔，不提供樣板資訊（協調者判斷，可推翻）。
- 報告快照記錄當時樣板名稱與版本，改名不回填已核發資料。
- 已上傳版本內容不可覆寫；上傳新版本後再明確啟用。啟用別版不改既有草稿或核發成果；舊版本尚未移除時，原本採用它的草稿仍可重產。新增版本的同一次上傳重試沿用識別，避免回覆中斷而重複建立。
- 已移除版本讀檔回 409 `TEMPLATE_VERSION_REMOVED`，回應只含狀態說明、不提供檔案；不存在或不屬於指定樣板的版本回 404 `TEMPLATE_VERSION_NOT_FOUND`（協調者判斷，可推翻）。
- 使用中的版本不能移除。移除前伺服器計算未核發報告份數，畫面說明會改用哪個使用中版本、需要重新產生，並提供先下載 Word；確認後不可復原，只留版次與稽核，不留檔案。移除的版次不重用，不能再下載、預覽或啟用。
- 移除同交易把未核發報告改接啟用版、退回草稿並標示過期，舊預覽保留供核對；表單修訂不變，清單與詳情由後端回傳原因「使用的樣板版本 v1 已移除，改用 v2，需重新產生」，還沒產生過預覽的草稿則為「原本選的樣板版本 v1 已移除，會改用 v2 產生」，不得說成表單內容已修改；原版次記在報告的 `replaced_template_version`，重新產生後清空；已核發／被取代版的正式檔、快照與名稱紀錄不變，詳情及下載不得依賴已移除的 Word。之後出新版採同一樣板當時啟用版。檢查與最終寫入皆須處理並行變更，不用過時影響份數默默改動額外報告（協調者判斷，可推翻）。
- 產製、核發與移除須共同保護樣板檔案；移除前先回收使用該版、已過租約的產製，程序中斷不得讓版本永遠移除不掉。仍被占用時拒絕移除，回應說明原因與最晚何時可再試（`retry_at`、`Retry-After`），不帶專案或報告內容；不得缺檔、錯版或 500。
- 啟用、移除、上傳新版、取得讀檔租約與建立報告都先鎖樣板列再讀狀態；SQLite 會忽略 `FOR UPDATE`，以不改內容的 UPDATE 取得寫鎖。鎖序為樣板列 → 報告列 → 樣板版本列（樣板列在報告鎖序之前取得，不與查驗單鎖交叉）。改接報告的更新條件含樣板版本與狀態，筆數不符即拒絕。
- 移除樣板版本的提交與刪檔須持 DPL-R17 的儲存鎖；備份進行中回可重試的 503，版本與檔案都不動。等鎖前先結束交易。
- 不持有資料庫寫交易跨檔案 I/O。上傳檢查沿用 10 MiB、巨集、外部連結、損壞與壓縮內容限制；失敗指出位置與修正方式，不放寬受限文字語法。
- 樣板檔案採允許清單：只收文字、表格、圖片、圖表、流程圖、字型、註解與版面設定所需的內容；巨集、內嵌的其他檔案或物件、控制項、影音，以及清單外的內容一律拒絕，並用白話說明怎麼移除。早期存入的樣板在試印與產製時同樣檢查，不通過就不輸出檔案。一般 Word 與 LibreOffice 存出的檔案，含公司敏感度標籤與增益集面板等常見殘留，不得誤擋；增益集面板不帶進正式檔（#1294，協調者判斷，可推翻）。
- 樣板裡的 Word 欄位同樣採允許清單：頁碼、日期、文件屬性、目錄與索引、交互參照、編號、算式、條件與表單欄位可以用，內容都來自文件自己；其他種類，以及結構不完整、無法確定種類的欄位一律拒絕。用欄位寫的超連結與一般超連結規則相同。主文件、頁首頁尾、註腳、註解與文字方塊都檢查，上傳、試印、產製與核發共用（#1294，協調者判斷，可推翻）。
- R5 切片當時不做的結果符號映射、核取方塊群組、固定照片格與版型分組，仍不在本規格範圍；空白業主查驗表與缺失與改善區塊由 RPT-R38、R39 提供（內建版面），獨立缺失報告（#1170）延後。核發畫面由 #909／#1257 接續。

版本移除的使用中限制、影響確認、未核發重綁、之後新版選用與檔案保留細節，依 #908 核可留言中的協調者整理實作，屬協調者判斷，可推翻；不宣稱負責人逐項裁定這些技術細節。

### R5 驗收

| 編號 | 情境與要求 | 對應 |
|---|---|---|
| RPT-AC32 | 建立後改名稱與說明（含內建），同名與長度覆核，稽核有紀錄；兩人同時改名時後存者被拒絕；已核發報告名稱、版次及檔案不變。從 v0.7.4、以及 v0.7.4 再到 v0.7.6 升級的站台，沒有自選時預設與選單都是系統最新版面，舊報告版本不變；管理者自選優先。 | RPT-R06、R14 |
| RPT-AC33 | 上傳第二版啟用後移除第一版，事前顯示未核發影響份數與先下載；使用中版不可移除。未核發改接啟用版並需重產，清單與詳情說明是樣板版本移除；產製中斷且租約逾時後可以移除，稽核紀錄帶樣板名稱與版次。舊核發詳情、下載、新版正常；已移除檔案不保留、版次不重用。 | RPT-R06、R12、R14 |
| RPT-AC34 | 移除與產製／核發同時發生，返回可解釋衝突或安全完成，無缺檔、錯版或 500；巨集、外部連結、內嵌的其他檔案、壓縮炸彈、損壞與過大 DOCX 不得通過。 | RPT-R06、R23 |
| RPT-AC35 | 只有樣板管理權可管理但不能讀專案報告；無管理權可讀報告樣板但寫入拒絕；專案工程師以既有專案授權選啟用樣板，沒有第四種管理權。 | RPT-R24 |
| RPT-AC36 | 375／1280 深淺色由真後端走上傳錯檔 → 依檢查修正 → 保存 → 合成預覽 → 啟用 → 建報告選用；三個子頁籤名稱、入口、觸控與無橫捲符合 UDS；未存離開有確認，重複送出不重建版本。 | RPT-R02、R06、R08 |
| RPT-AC37 | 三個查核項目用表頭放分項與檢查人員的樣板產製：每項各一份，表頭、項次與項次數都對得上，封面與共用照片頁只印一次；含 LibreOffice 存出的「分頁與標題同一段」、段落前分頁、下一頁分節。逐項目列印的頁面有連續分節時檢查退回；早期存入者產製失敗並說明原因，不輸出檔案。 | RPT-R06、R08、R23 |
