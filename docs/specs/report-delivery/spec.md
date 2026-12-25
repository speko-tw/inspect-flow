# 正式報告交付（Report Delivery）

**代碼**：`RPT`　**Phase**：P1、P3、P4、P8　**狀態**：部分凍結
**凍結範圍**：DOCX 渲染：RPT-R03、RPT-R05～R08 的固定輸入／樣板渲染部分、RPT-R13 的產物標記部分、RPT-R18～R19；對應 RPT-AC03、AC07、AC15 的純 DOCX 驗收；以及 #1071 的角色矩陣、封存報告例外與逐切片交付（RPT-R24～R27、RPT-AC27～AC28）。R2 產製與 R3 表單已依逐版切片交付；本 PR 放行 R4 後端核發／新版／正式下載／歷史與照片引用守門，本 PR 另由 #909 接上 R4 核發畫面。其餘未交付範圍維持草稿，不藉此裁定 OQ／G。
**前置規格**：`domain-model`、`state-machines`、`field-evidence`、`completion-validation`、`template-system`
**引用意圖**：PR-01、PR-02、PR-04、PR-06、PR-07、PR-12、PR-15、PR-16、KD-05、KD-34、KD-35、KD-38、KD-41、KD-50、KD-51、KD-56、KD-57、KD-69、KD-72、KD-73、KD-75、KD-76
**被擋議題**：無。#1071 B1～B6 已由 RPT-R24～R27 定案；各報告切片在自身 PR 內驗收與放行，不等待全部 P4 規格或功能。RPT-R25／RPT-AC27 的 Project 生命週期規則依 #1076 新裁定更新，隨本 PR 合併後凍結；來源：[負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)。尚未裁定的原有報告議題依各 OQ／G 列，不影響已定切片。

## DOCX 渲染範圍（B7 部分定案）

依[負責人 B7 裁定（2026-12-14）](https://github.com/speko-tw/inspect-flow/issues/903#issuecomment-7682975348)，#903 可先實作以下範圍；不將其他報告任務一起凍結或放行：

- 只讀固定 Report View Model，輸出 DOCX；不得查詢資料庫、即時 UI 或 Storage。照片位元組由同份快照提供，以 View Model 的 SHA-256 定址並校驗，不接受可重新讀取即時來源的 callback。
- 照片遺失、損壞或與快照雜湊不符時，渲染失敗並列出問題照片 ID，不回傳半成品，不放替代圖／空白框。依[負責人 B2 裁定](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7682759186)；狀態與修復後重試由 T2 承接。
- 報告不標示照片曾調整，不新增使用者開關。依[負責人 B3 裁定](https://github.com/speko-tw/inspect-flow/issues/87#issuecomment-7682759490)；調整紀錄仍由既有來源保存，renderer 不改動。
- 簽名欄留白，角色由樣板靜態定義，不帶入操作者／人員姓名或假簽核值；延續 RPT-R18。
- 通用 MVP 產生自主檢查表及照片頁；封面、申請單依固定輸入選擇，缺失複查頁僅由已收錄且結果不符合的項次觸發。自訂樣板沿用 T4 的受限文字標記與 mapping，不新增任意程式語法。
- DOCX 預覽含版次旁標記與每頁淡斜浮水印；正式產物從原樣板與相同固定資料重新渲染去除標記，不以修改已存在的預覽檔取代正式核發流程。

本段是 #903 的開工邊界澄清。B1～B6 的全規格同步、Report 狀態、授權、封存／刪除、快照持久化、PDF／Storage 串接及核發仍由各自任務承接；既有章節尚待同步的「未定」文字不推翻本段已明示的 B2／B3 渲染規則。

## 目的

讓具報告權限的專案成員依已完成查核紀錄選取呈現內容，產出可追溯的 DOCX／PDF 預覽，確認後核發為不可覆蓋的正式文件（依據：架構基準 §20.1、§20.22；[KD-05](../../intents/03-decisions-and-stack.md#kd-05)、[KD-72](../../intents/03-decisions-and-stack.md#kd-72)）。

## 範圍

**包含**：Report 表單與三層內容勾選、Report View Model、版本化 DOCX 樣板、DOCX／PDF 產製、預覽浮水印、狀態與重試、資料與照片快照、核發與替代版、公司資料套用、引用照片鎖定接點。

**不包含**：現場查核與完成驗證、Evidence 圖片版本管理、正式送審或電子簽章、抽查（驗）報告樣板、缺失改善資料維護、文件管理系統整合。照片是否可在缺圖情況出報表仍待 OQ-07；「照片已調整」標記依 OQ-19。

## 使用情境

- 報告人從專案已完成的查核紀錄篩選、勾選輸出範圍，編輯本次報告文字後檢視預覽。
- 報告人下載或列印預覽版，核對後直接核發；不經送審。
- 報告人發現已核發文件錯誤時，從該文件建立新版；舊版保留且可查閱。
- 報告人選用樣板並對映資料欄位；系統只在報告輸出中呈現所選資料，不回寫查核來源。

## 需求

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| RPT-R01 | `Report` 必須屬於單一 Project；報告人可用分區、工項、日期區間、Inspection Plan 篩選並全選。來源只包括已完成且未待重查的查核項目紀錄；不可選項仍可見並說明原因。同一紀錄可出現在多份 Report。 | 必須 | KD-72 |
| RPT-R02 | Report 表單必須先選一個啟用中的 Report Template；可修改本份報告名稱、表頭與說明，僅影響本份 Report；文字覆寫鍵須是報告可編輯的欄位：區段前綴（`header.`、`form.`、`cover.`、`application.`）加樣板欄位目錄（RPT-R08）中的文字路徑，目錄外的鍵一律拒絕；只接受字串值，最多 100 個鍵、每個值最多 2000 字，超過回 422，`fields` 為 `[{"path": "/text_fields", "code": "field.invalid"}]`。查核結果、實測值與照片位元組不可編修；修正回來源查核資料並留下歷程，再重新產製。 | 必須 | KD-72、PR-04、PR-06 |
| RPT-R03 | 收錄選擇必須支援查核項目→項次→項次內容三層；可分別挑選結果、照片及照片註記。總覽照片亦可選；已收錄的總覽照片必須排在所屬查核項目的最前面（KD-38、KD-50）。未勾選內容不輸出；排除不符合項次不得額外輸出部分報告或缺失警示，但畫面必須持續提醒哪些不符合沒有收錄，不阻擋（規格澄清，#1259，見[收錄範圍的判定](#收錄範圍的判定1259協調者判斷可推翻非負責人裁定)）。 | 必須 | KD-72、KD-38、KD-50、KD-56 |
| RPT-R04 | 同一報告可混合不同表單類別，但不得混合檢查層級。使用者嘗試選取不同層級時，系統必須阻止並說明須另建報告。 | 必須 | KD-51、KD-72 |
| RPT-R05 | `Report View Model` 必須是文件產製的唯一輸入，包含 Project、公司角色資料、查核紀錄與所選呈現內容、樣板版本、編號與版次、操作者及時間。本報告名稱與文字覆寫分別以 `report.name`、`report.text_fields` 提供；查核結果、實測值與照片維持來源欄位，不接受表單覆寫。樣板只能讀取模型欄位；不可直接查詢資料庫或即時讀取 UI state。 | 必須 | KD-05、KD-72、PR-01 |
| RPT-R06 | `Report Template` 必須為具版本的 DOCX 版面與欄位對應；每個版本的 DOCX 內容與 mapping 不可覆寫；依 #908 的移除規則可標記移除並保留版次與稽核紀錄，Report 記錄實際使用的 template version。文字欄位錨點採 `{{欄位}}`，欄位名稱必須逐字符合 RPT-R08 目錄，不設別名；必要欄位為 `工程名稱` 與 `文件編號`。重複區塊僅允許 `項次` 與 `照片`，採成對 `{{#區塊}}`／`{{/區塊}}` 標記；開啟標記須位於該列第一格文字起始處，關閉標記須位於最後一格文字結尾處，完整包住單一表格列；可在同一列內巢狀，最多 3 層。協調者實作選擇：巢狀起始標記須在首格第一段開頭連續出現，關閉標記須在末格最後一段結尾連續出現，標記之間只允許空白，且內外層須正確配對。mapping 保存為 `report-template-mapping-v1`，欄位項含錨點名、對應目錄 `source_path` 與文件位置；T6 以 `source_path` 讀取 View Model。驗證須先合併同一段落的文字 runs，再正規化智慧引號；跨儲存格、修訂或超連結邊界的標記一律拒絕。錯誤須指出「主文件／頁首／頁尾＋表 N 列 M 或段落 K＋附近文字」。同一欄位可放在多處，每處都帶入（規格澄清，協調者判斷：重複不影響產製，原限制只增加製作困難）。匯入驗證拒絕未知欄位、未配對區塊、缺少必要欄位及不支援結構；上傳大小上限為 10 MiB。上述語法選項 A 依負責人裁定（#77 留言）；區塊形式、巢狀上限、python-docx 解析方式與引號正規化細節屬協調者實作判斷，未列為負責人裁定。 | 必須 | KD-05、KD-41；負責人裁定 [#77 留言](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7331067154) |
| RPT-R07 | MVP 必須提供單一通用自主檢查表樣板：自主檢查表與查驗照片頁為必要頁；封面送審表、查驗申請單可選；缺失複查頁只列本報告已勾選且結果為「不符合」的項次，不符合項次未勾選時不得因此產生該頁。欄位須支援樣板映射，不把特定公司、業主或工程寫進 repository。 | 必須 | KD-76、KD-72、KD-73 |
| RPT-R08 | 樣板欄位須依欄位目錄映射。目錄必須定義頁面／區塊、欄位、資料來源、報告表單可否修改、重複單位及空值處理；涵蓋共用頁首、自主檢查表、查驗照片頁及選配封面、申請與缺失複查頁。不得固定特定工程類別的實測欄位，實測內容由來源資料提供。來源標記〔範〕為負責人提供範例、〔規〕為規範或公開表單、〔慣〕為業界慣例、〔系〕為系統既有資料；多來源並列表示共同參考，非負責人裁定。 | 必須 | KD-51、KD-72、KD-76；欄位目錄為規格設計 |

RPT-R08 欄位目錄（可修改範圍只限本報告表單值；查核來源結果、實測值與 Evidence 不可改）：

| 頁面／區塊 | 欄位 | 來源 | 表單可改 | 重複單位 | 空值處理 | 依據 |
|---|---|---|---|---|---|---|
| 每頁共用表頭 | 公司 Logo／名稱、工程名稱、業務編號、業主、地點、文件編號、版次、表單編號、頁碼 | Company／Project／Report／Template | 公司角色資料、文字與文件編號可改；版次、頁碼唯讀 | 公司角色／每份 Report／每頁 | 空 Company 欄位不輸出欄位及標籤；必要識別缺值依樣板驗證拒絕 | 〔範〕〔規〕〔系〕 |
| 每頁共用表頭 | 報告日期（`{{報告日期}}`） | Report 表單 `header.report.date`，預設產製當天（Asia/Taipei） | 未核發可改，只影響本報告；核發後由既有 Report 狀態守門鎖定 | 每份 Report／每頁 | 畫面顯示今天；未改時於產製取當天並固定入快照；舊快照不回填 | #907 2026-12-18 澄清；RPT-R02／R12／R14 |
| 自主檢查表 | 分項、任務名稱、承包商、位置、日期、檢查人員、代登資訊（`{{代登資訊}}`，非代登為空）、流程 | Project／Company／Task／報告表單；檢查人員依 RPT-R28 取任務完成時保存的資料 | 報告文字欄可改；查核來源值唯讀；流程可填報告專屬值；簽名保持空白 | 每個已勾選查核項目×任務 | 空選填欄位略過；代登資訊非代登略過；位置合併分區與補充位置 | 〔規〕〔範〕〔系〕；依 #1151 負責人試用回饋 2026-12-17；代登資訊依 RPT-R28（#1264，協調者判斷） |
| 自主檢查表 | 項次、名稱與說明、標準、含單位實測值、符合／不符合／不適用勾選、備註、照片編號、結果統計 | 已勾選項次及 Result／Evidence | 只可勾選是否呈現；來源值唯讀；備註依結果顯示嚴重度或不適用原因 | 每個已勾選項次；照片編號依被勾照片，三個以上的連號縮寫為「7～30」（#1294，協調者判斷，可推翻） | 未勾選不輸出；空來源欄依 mapping 略過；缺失複查只在有不符合項次時出現 | 〔規〕〔範〕〔系〕；依 #1151 負責人試用回饋 2026-12-17 |
| 查驗照片頁 | 照片、編號、項目、項次、位置、拍攝／上傳時間、註記、結果 | 已勾選 Evidence 與來源 Result；照片群組依項目、總覽優先，照片時間取 captured_at | 可勾照片／註記是否呈現；不可改位元組或來源註記 | 每個項目每頁最多 3 張已勾 Evidence；照片編號全報告一致 | 無拍攝時間時使用 created_at 並標示「上傳時間」；空註記略過；必要照片缺失依 OQ-07 | 〔範〕〔規〕〔系〕；照片時間依 #1151 負責人試用回饋 2026-12-17 裁定 |
| 封面／送審表（選配） | 文件名稱、版次、專業別、種類、項次與查驗內容、會簽意見／空白簽名欄 | Report 欄位、樣板常值、已勾項次 | 報告文字可改；來源結果唯讀；簽名留白 | 每個已勾項次；簽名角色由樣板列舉 | 空選填欄位略過；版次由系統帶入 | 〔範〕〔規〕 |
| 查驗申請單（選配） | 填表日期、工程、承商、業主、類別、地點、規範／圖號、自主查驗結果、業主審核欄 | Project／Company／Report 表單／樣板常值 | 報告專屬欄可改；來源結果唯讀；簽名／業主結果留空 | 每份 Report；簽名角色由樣板列舉 | 空值略過或保留空白簽名框，不得輸出假資料 | 〔範〕〔系〕 |
| 缺失複查（條件頁） | 缺失項次、說明、改善前／中／後照片、複查日期／人員 | 僅本 Report 已勾選且結果不符合的項次；改善資料依可用來源 | 只可選擇呈現；不得改結果或 Evidence | 每個符合條件且已勾選的項次 | 無符合項次時不產生頁；空改善欄略過 | 〔規〕〔慣〕〔系〕 |

〔範〕＝負責人提供的 6 份成品範例；〔規〕＝官方規範或公開表單；〔慣〕＝業界慣例；〔系〕＝系統已有資料。圖例只標示來源類別，不表示來源中的建議已成裁定。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| RPT-R09 | 公司角色 Company **必須**依專案既有設定建立預設帶入；報告人得在本份 Report 為每個角色選擇一個符合 DOM-R84 候選範圍的 Company，或只覆寫本份報告公司欄值，此選擇與覆寫不回寫 Project、ProjectCompany 或 Company。角色無預設時，報告人得明確選擇或留空；每個角色在單一 Report 至多一家公司，同一家公司可對應多角色。Company 的 Logo、完整名稱、英文名稱、統一編號、地址、電話、傳真、email、網站均為選填；有值才輸出，未填不印。Report 快照**必須**保存通用角色鍵、Company ID、預填與覆寫欄值及來源修訂；既有快照不可變，來源變更依 RPT-R12、RPT-R14 標示過期並守住重產／核發檢查。既裁定部分依[負責人裁定 #873](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264571526)及[負責人追加裁定 #873](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264660671)。依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565)定稿：專案設定為首順位；第二順位只以啟用中的出報告者 `User.company_id` 作「本公司」候選，`Project.company_role` 現行只將 `contractor`→`contractor`、`supervisor`→`supervisor`，未知值不猜，報告人可更改。第三順位僅對 `owner` 顯示 `Project.client_name` 名稱建議；不以 client_name 比對 Company 或寫關係。都沒有則留空讓人填；不得沿用上一份報告的公司。每個公司欄位皆可修改，修改只屬該份報告。新草稿對單純停用的關係／公司維持跳過、繼續順位並提示；公司已刪除但既有啟用 ProjectCompany 關係仍在時，須由其保留的歷史識別與報告公司資料帶入，不因該公司 is_active=false 而套用停用跳過分支或換成另一家公司。已刪除公司不因此回到一般名錄／新選候選；原本已停用的關係也不因公司刪除而重新生效。既有草稿的預填只在建立時執行；來源變更不靜默覆蓋表單選擇。報告人明確要求刷新時才重新計算預填，保留已有人工選擇；新表單修訂使舊產製快照保持不可變並標 stale，核發仍須通過 RPT-R12／RPT-R14 的來源 revision 檢查。非 Admin 新選候選限專案既有可選關係及本人啟用且未刪除公司；既有已刪除公司僅以原關係保留資料帶入，不授新選用能力；Admin 沿用既有公司管理授權挑選啟用且未刪除公司。ProjectCompany 依 DOM-R84；角色鍵、候選/API 契約及並行更新細節為規格設計；公司關係不授予存取權。 | 必須 | 負責人裁定 [#873 留言](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264571526)、[#873 追加留言](https://github.com/speko-tw/inspect-flow/issues/873#issuecomment-7264660671)、KD-73、KD-72；ProjectCompany 與順位依[負責人裁定（#917，採 C）](https://github.com/speko-tw/inspect-flow/issues/917#issuecomment-7331070565) |
| RPT-R10 | 規格設計：文件系列以不可變的 `ReportSeries.id`（`series_id`）識別；`(project_id, document_number)` 僅在未釋放的系列間唯一，同一 `series_id` 的每個 revision 唯一。初版取消並釋放編號後，使用原編號建立的是新 `series_id`，revision 從 1 起，與舊系列 tombstone 分開。R3 預設格式為 `{前綴}-{樓層範圍}-{系統代碼}-{文件類型}-{流水號:03d}`，空段整段略過，序號按專案及「系統代碼＋文件類型」分開；前綴與樓層範圍不屬於流水號範圍，手填的號碼（含已核發與已捨棄）只要代碼與類型相同就推進已用最大號，換樓層或改過前綴仍接續。代碼或類型空白時，自動配的號碼仍接續；手填的號碼因無法從整串文字分辨各段，只有前面各段完全相同才算（規格澄清，#1281）；畫面、表頭與下載檔名使用 A、B、…、Z、AA，內部 revision 不變。舊 R2／顯式樣板 API 未指定組成時保留原 `RPT-{sequence:06d}` 相容入口。預設序號不因取消倒退；已釋放編號可由使用者明確指定重用。文件編號由 Report 模組產生、使用者可修改且在同專案未釋放系列間唯一；核發時鎖定。revision≥2 的新版草稿文件編號唯讀並沿用原系列編號（KD-57）。錯誤更正沿用同一 `series_id` 並建立下一版；不同檢查層級屬不同文件系列。 | 必須 | KD-57、KD-72；系列識別、編號保留與唯一約束為規格設計 |
| RPT-R11 | 狀態流程必須為草稿（表單）→ 產出中 → 待核發（預覽）→ 核發；舊核發版只在新版成功核發後轉為已被取代。規格設計：待核發可直接重新產製預覽，不要求先修改表單；每個預覽 attempt 保存起始狀態。預覽產製失敗須可辨識並可重試：從草稿開始者回草稿；從待核發開始者回待核發並標過期，不得核發。正式檔產製失敗依 RPT-R13 留在待核發並可重試。預覽重試必須使用單一快照產出 DOCX 與 PDF。 | 必須 | KD-75、PR-15；重產與失敗返回規則為規格設計 |
| RPT-R12 | 規格設計：草稿或待核發重新產製沿用同一 Report 實體與版次序號；每次嘗試有獨立識別、起始狀態、開始／結束時間與結果。來源異動後可從待核發直接重產，不修改表單或增加 form revision。產製開始時凍結新的輸入快照，DOCX、PDF 共用該快照；只有全數成功才可切換待核發並清除過期標記，提交時仍須符合來源／表單 revision。失敗時依 RPT-R11 返回起始狀態，保留失敗紀錄與前次預覽供下載檢視，但明確標示過期且禁止核發；無前次成功預覽時沒有可下載預覽。 | 必須 | PR-06、PR-15；規格設計 |
| RPT-R13 | 待核發版本僅可下載 DOCX／PDF 預覽與列印；每頁有淡斜向「預覽 PREVIEW」浮水印。正式 DOCX 與 PDF 僅於核發請求時，以同一凍結快照重新產生去標記 DOCX 並轉換 PDF；兩檔完成儲存、可讀性與 SHA-256 驗證後才可核發。轉換或驗證失敗維持待核發，可重試，不得標已核發。核發前不可下載正式檔；預覽與正式檔使用各自唯一儲存鍵。浮水印放在頁首既有的段落，不得增加頁首高度：同一份快照的預覽與正式檔頁數必須相同（#1294）。 | 必須 | 負責人裁定 [#94 留言](https://github.com/speko-tw/inspect-flow/issues/94#issuecomment-7267531825)；同快照雙產物為規格設計 |
| RPT-R14 | 核發必須記錄操作者與時間，不需送審。核發交易必須在來源修訂、報告表單修訂、文件編號、快照 SHA-256、正式 DOCX/PDF 可讀性與檔案 SHA-256 皆通過檢查後，原子提交核發狀態並將前一核發版標為取代；來源或表單修訂、編號、任一檔案檢查不符時不得核發，回 409 並標示草稿過期。來源更新與核發須以共同鎖或等價 compare-and-swap 協定序列化。 | 必須 | KD-57、KD-75、PR-06；原子提交協定為規格設計 |
| RPT-R15 | 已核發的 DOCX、PDF、快照、SHA-256 與版次不可覆蓋或個別刪除；專案移出線上系統不會連帶銷毀已核發成果，完整封存包必須保存核發成果及其引用照片。只有 RPT-R25 所定保存期滿、無保全且經核可的正式銷毀得清除。系統須能依 Report 及來源 Evidence 找回當時輸出內容。只有新版成功核發時，才在同一交易將前一核發版標示「已被新版取代」；新版草稿、產製失敗、預覽過期或核發檢查失敗時，舊核發版維持現行。 | 必須 | PR-06、PR-07、KD-57；負責人裁定 #1076 |
| RPT-R16 | 已核發版照片內容由報告檔與快照固定，可重現，不得新增 Evidence 圖片版本。報告端必須註冊既有 `register_report_reference_checker`（`backend/app/services/evidence_office.py`）。草稿引用不新增照片鎖；照片異動仍依 `field-evidence`／`completion-validation` 的既有權限與狀態守門。已核發 Report 引用才額外阻止刪除或現場版替換。建立照片快照前先驗原始位元組與來源 SHA-256；以 `(project_id, sha256)` 唯一的 `ReportPhotoBlob` 在同專案跨 Report／revision 共用一份原始 bytes，`storage_key` 維持平面 UUID，跨專案不得共用。引用以 `blob_id` 指向共用副本；實際引用列數是唯一引用計數，最後引用釋放並成功提交後才清除實體 UUID，rollback 不得刪除舊副本。DOCX 嵌圖階段按比例將長邊縮至最多 1600px，不放大小圖；來源快照、原始 bytes 與 SHA-256 不改成縮圖內容。新 blob 與 DOCX／PDF 檔案保存實際 byte size；無法從既有 hash 推導的舊資料允許 `NULL`，讀取並驗證後才可補值。預覽被替換時，舊檔僅在外層交易成功後且無其他引用才清除。R2 只提供內部 blob acquire／release 契約，不新增公開核發或版本刪除 API；R4 公開 lifecycle caller 仍須接線，正式核發後的預覽清理亦待該 caller。SQLite acquire 必須在擁有外層交易的 UOW 呼叫，不接受已建立的外部 nested transaction，避免 SAVEPOINT-only 被當成完整交易。照片副本與共用 SHA 的裁定依[負責人 #1076 留言](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7707357628)；checker、既有照片異動守門依 #95 留言、FEV-R03、FEV-R10、PR-06、PR-07。 | 必須 | 負責人 #1076 留言、#95 留言、FEV-R03、FEV-R10、PR-06、PR-07 |
| RPT-R17 | 轉換 DOCX→PDF 採 Docker 內 LibreOffice Headless，於客戶主機處理並打包中文字型。轉換或字型失敗須留產製失敗狀態且可重試，不可核發半成品。轉換超過時間上限（60 秒）時以專屬原因 `PDF_CONVERSION_TIMEOUT` 說明「照片較多或系統忙碌」並請使用者減少照片或分成幾份，日誌記錄逾時、上限與檔案大小，不記內容（#1294）。以 0.8.x 六份合成範例驗證中文、表格、圖片、頁首頁尾、頁碼、分頁、簽名欄；正式上線前再確認。 | 必須 | 負責人裁定（[#84](https://github.com/speko-tw/inspect-flow/issues/84)）、PR-15 |
| RPT-R18 | 簽名欄必須留白供列印後親筆簽名，角色由樣板設定（負責人裁定 [#77 留言](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7267532159)）。符合／不符合／不適用與嚴重度呈現依 [KD-72](../../intents/03-decisions-and-stack.md#kd-72)。 | 必須 | #77 負責人裁定；KD-72 |
| RPT-R19 | 樣板 sample 只能使用「示範公司」「DEMO」等虛構資料；不得納入任何真實公司、人名、業主資訊、本機路徑或客戶成品。 | 必須 | KD-73、#108 工作單 |
| RPT-R20 | ReportSeries、ReportSequence、Report、revision、產製嘗試、快照、樣板、樣板版本、勾選保存、公司角色映射與照片引用之資料表欄位及關聯由本規格定義，其他規格只引用本規格，不得重複定義。ReportSeries 的系列識別、編號保留／釋放與部分唯一索引、ReportSequence 的專案配號高水位，以及 Report 的 `(series_id, revision)` 唯一約束屬規格設計，詳見資料章節。 | 必須 | 開工門檻 G-07；本規格資料章節；系列資料模型為規格設計 |
| RPT-R21 | 草稿取消時必須釋放該草稿的勾選照片引用。規格設計：初版尚無已核發 revision 時，在同一交易將 Report 留作已取消 tombstone，並設定所屬 ReportSeries.released_at 以釋放編號；已釋放系列不可恢復或再建 revision。以原編號重建時建立新 series_id 與 REV.1，舊系列及 tombstone 仍保存。新版草稿沿用既有系列，不釋放該編號；已取消 revision 在同一 series_id 內永不重用，下一份草稿 revision 取該系列最高已核發或已取消 revision 加一。已核發版不得取消。 | 必須 | KD-57、KD-75；取消保留規則為規格設計 |
| RPT-R22 | **R1（v0.7.3）暫行切片**：Project 的「報告」頁籤與挑選／摘要預覽只對 Admin 或符合現行查核結果讀取授權的專案成員開放；非 Admin 沿用 `inspection_result.read` 專案權限、`inspection.use` 模組權限、有效專案成員與查核結果 API 的 DRAFT 可見性守門，不另創權限碼。此為協調者暫行判斷，非負責人權限裁定；P3（v0.7.6）改依 B4 四角色規則。空報告頁顯示「還沒有報告。先勾選要放進報告的查核項目。」；「新增報告」只進入本次暫存挑選畫面，不建立草稿，並提供返回報告頁入口。R1 以分區、工項、查核完成日期區間與查核計畫篩選；日期欄位以 Asia/Taipei 日曆日判定且起訖兩日皆包含；API 接收 YYYY-MM-DD 時將台灣日初／日末轉為 UTC inclusive 邊界，並保留既有帶時區 timestamp 參數的 instant 篩選相容性；起日晚於迄日須拒絕套用並保留目前選取。只在套用實際變更的篩選時清除暫存選取，並於篩選區說明此行為。R1（RPT-AC25）暫行以查核項目為唯一勾選單位，展開後唯讀檢視項次與照片；R2 起（RPT-AC03）挑選頁支援查核項目、個別項次、該項次的判定及其全部實測值、個別照片（含總覽）與照片註記的獨立勾選，預設全選；判定與其量測作為一組，不提供單一量測欄位編輯。判定遵循 UDS-R31 的唯一對照表顯示，未完成或待重查項目仍顯示但不可選並說明原因；全選只作用於目前篩選結果中的可選項目。所有暫存選取仍須遵守 RPT-R04：不得混合不同檢查層級；使用者逐項嘗試混選時須阻止並說明需另建報告，若目前結果含多個檢查層級，全選須停用並說明逐項選取時仍會遵守層級限制。即時摘要顯示查核項目數、項次數、判定數及依照片 ID 去重後、會放進報告的照片數（總覽照片，或連到該項目項次的照片；沒連到項次的非總覽照片不計，並於清單逐張標示「未連結到已選項次，不會放進報告」，規格澄清，#1121，協調者判斷），桌機置右、手機置於內容下方。R1 暫行切片的選取只保存在目前前端操作狀態，不建立 Report 草稿、不寫入 ReportSelection、不寫入檔案；唯讀來源的每個項次另帶判定結果 id（`result_id`，未判定為 null）與量測 id 清單（`measurement_ids`），供 R2 產製請求逐層勾選，不含任何 Storage 位址（規格澄清，#1121，協調者判斷）。「產生報告」在 R1 一律停用；R2 起只對持有 `project_inspection_item.edit` 且至少一個已選查核項目來源本來無項次，或含至少一個已選項次者啟用，其餘維持停用並以 `aria-describedby` 關聯原因說明。照片依總覽優先、再依關聯項次顯示；縮圖可開啟原比例檢視。照片數量與來源 metadata 依 `inspection_result.read` 讀取；照片影像仍走受保護的 Evidence 讀取 URL，並另外遵守既有 `evidence.read`／`inspection.use` 規則，不得由 R1 adapter 暴露 storage key 或繞過既有照片授權；缺少影像子權限或載入失敗時顯示可理解的佔位，不得使整頁失敗或重複自動請求。R1 依 UDS-R06、R11、R27、R38、R39，於 375px 與 1280／1440px、淺色與深色主題可讀可操作。RPT-R03 的持久化勾選在 R2 落地；取消項次時，它的判定與只關聯該項次的照片跟著不收，但不改變使用者對這些內容的選擇，勾回項次就恢復；共用照片只標示仍收錄的項次。未勾選的查核項目，下層停用並說明先勾選項目。來源本有項次但全部未選時不得送出空範圍，該查核項目視為未選並在畫面說明；來源本來沒有項次時維持可選取與繼續行為。RPT-R02 的樣板先選屬後續切片；本 R1 暫行選取不改變其後續契約。 | 必須 | 範圍：負責人直接指示（#1089、#1090）；暫行授權：協調者判斷（非負責人權限裁定）；P3：#1089；UDS-R06、R11、R27、R38、R39 |
| RPT-R23 | R2 初次產製請求必須建立新的 Report 草稿、獨立 attempt 與不可變 View Model snapshot；同一 snapshot 必須同時作為 DOCX renderer 的輸入，並由該 DOCX 位元組轉換 PDF。兩檔必須各自保存 storage key 與 SHA-256，僅兩檔完成後才轉為待核發並可下載。Report／attempt 建立後的產製失敗（含選用照片缺檔、損壞或 hash 不符）必須列出問題 photo ID（若有）、不提供半成品，並在同交易留下失敗 attempt 與 `report.generation_failed` 稽核事件。規格澄清（#1119，協調者判斷，非負責人裁定）：產製交易切成短交易，不得讓寫入交易跨越檔案 I/O——Report、RUNNING attempt 與快照先提交；DOCX 渲染、PDF 轉換與 Storage 寫入在無開啟寫入交易下進行；完成預覽另以新的短交易提交：先鎖報告列，再依序鎖來源 Plan／Task／分區與專案列，之後以條件式更新搶占仍為 RUNNING 的 attempt（已被 lease 回收者回 409，錯誤碼為 `ErrorCode.REPORT_ATTEMPT_SUPERSEDED`，不補寫失敗紀錄），再重算目前來源修訂（PostgreSQL 上先鎖報告列，再以共享鎖依序鎖住同專案全部 Plan、Task 與分區列（雜湊讀到的來源列），再鎖專案列，沿用來源寫入者既有的來源項目→Plan→Task→專案鎖序，使修訂檢查到提交之間來源寫入者需等待；SQLite 由全域寫鎖涵蓋），與快照不符即視為來源已變，依 RPT-R11／R12 記失敗並回 409（`ErrorCode.REPORT_SOURCE_CHANGED`），清除新檔，且標過期、禁止核發；鎖持有到提交為止，失敗時清除未發布檔案，並以新的短交易同成同敗地提交失敗 attempt 與稽核事件。renderer 的任何非預期例外同樣記為 `GENERATION_FAILED`；輸出 DOCX 時移除 XML 1.0 不合法字元（來源紀錄不改）。失敗紀錄本身寫入失敗或程序中斷時，已提交的 attempt 維持 RUNNING，於 lease 到期後回收：沒有背景排程，改在同專案發起產製與讀取報告預覽時，先以條件式更新搶占並呼叫既有的 `expire_preview`，依 RPT-R11／R12 回起始狀態、保留舊預覽並標過期、attempt 記 `LEASE_EXPIRED`，並寫一筆 `report.generation_failed` 稽核；重複或並行呼叫只回收一次，未過 lease 的 RUNNING 不動（RPT-AC23）。為保護 LibreOffice 與主機資源，每個應用程式行程同時進行的產製上限 2 個、單一使用者 1 個，超過即回 429（錯誤碼為 `ErrorCode.REPORT_GENERATION_BUSY`，附 `Retry-After`，不建立草稿）；單次請求的 `selections` 上限 10,000 筆，超過回 422。預覽下載回應附 `X-Content-Type-Options: nosniff`。DOCX 內嵌圖縮小後，無透明度者以 JPEG（品質 88）編碼，有透明度者維持 PNG；快照位元組與 SHA-256 仍不改（RPT-R16）。內建樣板初始化若在有效 template version 建立前失敗，回安全服務錯誤，不建立 Report、attempt 或事件。每次 R2 請求建立新草稿；同一草稿重產與已核發生命週期不屬 R2。依負責人 B1 裁定，後續 R3 的同報告重新產製沿用報告編號並建立新 attempt 與 snapshot。權限暫用既有 `project_inspection_item.edit`，Admin 沿用既有通行規則；不得新增權限碼。前端（#1121，協調者判斷）：為每個勾選項目送出項目、全部項次、各項次的判定結果與量測，以及可用照片（總覽照片，或連到已勾選項次的照片；未連到項次的非總覽照片不送）；進度、失敗原因（429 附等待秒數、409、422 逐張列出問題照片、503 依失敗分類）與預覽下載連結只呈現本次操作的狀態，不顯示持久清單或過期標示，這需要 R3 的讀取 API；下載連結為一般連結並補部署前綴（DPL-R09）。 | 必須 | R2 切片依 #899（2026-12-14）；同快照依[負責人 B1 裁定（#95）](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7682758889)；缺／壞照片依[負責人 B2 裁定（#77）](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7682759186)；暫用權限與切片範圍依 #899（協調者判斷，非負責人裁定） |
| RPT-R24 | 報告存取與操作依專案四角色及系統管理例外分權：已核發現行版本查閱限查閱人員以上；歷史、草稿及被取代版本查閱限查核人員以上；草稿產製、編修及重產限工程師以上；核發、作廢及建立新版限專案經理。DOCX 樣板管理依範本管理權，該權限本身不授予報告內容讀取；Admin 例外依系統管理規則。P3 切換前維持既有報告授權，不新增舊模組權限碼。 | 必須 | [#1071 B4](https://github.com/speko-tw/inspect-flow/issues/1071)、[#1089](https://github.com/speko-tw/inspect-flow/issues/1089) |
| RPT-R25 | Project 結案時查核資料唯讀，報告仍可新增草稿、重產、核發、建立新版及作廢，且沿用 RPT-R24 角色門檻與 RPT-R12／RPT-R14 快照檢查；Project 封存時報告與查核資料全部凍結，只能查看、下載及重新打包既有成果。移出線上系統前，#1105 上線前顯示未匯出紅字與另存確認但不硬擋；#1105 上線後必須先匯出已核發報告，Admin 得填理由例外並留紀錄。該例外不豁免完整封存包驗證、交付指定保管人及存放位置登記。一般移出申請自提出日起 30 天冷靜期，重開或內容變動取消；測試／示範專案僅在提交時確認從未核發報告得直接刪除。移出不刪除已核發報告，只移除線上副本並留目錄卡；正式銷毀另須保存期滿、無保全且經核可，無保存期限依據時不得銷毀。公司刪除政策依 DOM-R75／R93，不 cascade 報告。 | 必須 | [負責人裁定 #1076](https://github.com/speko-tw/inspect-flow/issues/1076#issuecomment-7716924040)、RPT-R24；[#903](https://github.com/speko-tw/inspect-flow/issues/903) |
| RPT-R26 | 每次產製必須建立同一報告編號下的新產製 attempt，保存不可變來源快照及其雜湊；DOCX 與 PDF 必須由同一快照產生。來源或表單修訂改變時，既有草稿標示過期；過期草稿不得核發，須以新 attempt 重新產製並通過現有來源 revision 檢查。 | 必須 | [#95](https://github.com/speko-tw/inspect-flow/issues/95)、PR-06、PR-15 |
| RPT-R27 | 產製遇到缺失或毀損的必要照片時必須失敗，列出每張缺損照片及所屬項目；不得以空白圖、占位圖或略過照片繼續產製。報告不得新增「照片已調整」標示或使用者開關。 | 必須／不得 | [#77](https://github.com/speko-tw/inspect-flow/issues/77)、[#87](https://github.com/speko-tw/inspect-flow/issues/87) |
| RPT-R28 | 報告「檢查人員」必須取任務完成當時保存的資料，與現場任務詳情共用同一個判斷（KD-51、CMV-R22）：非代登印完成者的完成當時姓名快照；代登印實際檢查人，並在同一欄標明「代登：登錄者姓名」（登錄者即完成者的快照姓名），兩者都放在既有的檢查人員欄，長姓名與外部單位名稱在欄內換行，不得破版。不得讀目前帳號資料：之後改名、停用或刪除（個資清除）都不改變已保存的結果，也不把已清除的個資印回來。舊任務沒有完成者快照時不得猜測或印錯人，固定印「（舊資料，未記錄）」；刪除帳號流程替沒有快照的舊任務補寫的「最後可得姓名」（`name_source` 為 `pre_deletion_last_known_name`）不是完成當時的快照（DOM-R93），報告視同沒有記錄：檢查人員印「（舊資料，未記錄）」，代登任務的登錄者標「登錄者未記錄」；現場任務詳情維持既有行為，沿用補寫的姓名。自訂樣板的 `{{檢查人員}}` 維持只印姓名，代登資訊由新欄位 `{{代登資訊}}`（非代登為空）另行提供。這項規則不納入來源修訂雜湊，不會讓已核發報告的檔案或狀態改變；修正前產生的預覽快照維持當時內容，改版後舊預覽是否一律過期、須重新產生，由 #1270 的格式版本機制決定，本規則不自行實作。 | 必須／不得 | [KD-51](../../intents/03-decisions-and-stack.md#kd-51)、[KD-76](../../intents/03-decisions-and-stack.md#kd-76)；欄位格式、舊資料文字與新欄位為協調者判斷，可推翻（#1264，非負責人裁定） |
| RPT-R29 | 內建版面產出的 Word 與 PDF 檔案屬性：標題用報告名稱，沒有名稱用「文件編號 工程名稱」，先去除控制字元、收斂空白並限 200 字；作者與最後修改者留空；說明不得留產生工具的預設字樣；Word 的建立與修改時間取快照的 `generated_at`，同一快照重試必須得到位元組相同的檔案（輸出前固定 ZIP 封裝時間）；PDF 由轉檔程式寫入，標題與作者同上，但建立與修改時間是轉檔當下，不承諾取快照時間，重試也不承諾位元組相同。內建樣板的內容不得為此更動（以 SHA-256 辨識）。自訂樣板的產出套用相同規則，並清除樣板檔案自己的其他屬性，見 R5。 | 必須／不得 | 協調者判斷，可推翻（#1264，非負責人裁定） |
| RPT-R30 | 檢查層級為二級（抽查驗，監造方專案）的報告，目前仍沿用承攬方的自主檢查表格式；報告表單必須就地常駐提示「這份報告會用承攬方的自主檢查表格式；監造用的抽查紀錄表尚未提供。」，只在二級顯示、不阻擋產生與核發；核發確認旁也顯示一次，因為核發後不能改。抽查紀錄表樣式由 #1265 處理。 | 必須 | 協調者判斷，可推翻（#1264，非負責人裁定）；KD-51 |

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

照片引用關係以報告與來源 Evidence ID 連結；只有已核發版本的照片引用註冊至 `field-evidence` checker，草稿引用不新增鎖。已核發版本的視覺內容以檔案及快照封存；已核發引用額外拒絕刪除與替換現場版。所有照片異動仍須通過 `field-evidence`／`completion-validation` 的既有權限與狀態守門，不能因報告引用而放寬或繞過。

## R4 後端核發契約（#905、#909）

後端切片提供核發、出新版、正式檔下載、歷史及照片守門；本 PR 另由 #909 串接核發畫面，介面契約見文末核發畫面切片。下列 API 與欄位為協調者實作判斷，可推翻；不新增已核發版作廢狀態，也不解除其他 OQ／G。

- 核發與新版共用 `require_project_writable(report=True)` 與交易鎖；結案保留報告操作，封存拒絕寫入但可讀取既有正式檔。核發在檔案階段後、來源細鎖前重新檢查，轉檔期間封存不得提交核發。
- `POST /projects/{project_id}/reports/{report_id}:issue`：請求必填 `expected_snapshot_id`（UUID），由使用者核對預覽時取得；缺少回 422，與目前快照不符回 409 `report.preview_changed`，不改資料、不標過期。經理或 Admin 將待核發版的同一不可變快照重產為無預覽標記的 DOCX／PDF。先在無寫入交易下轉檔、存檔並讀回校驗，再取得生命週期鎖、按 UUID 排序鎖報告列（新版與前版），檢查狀態後才依來源 Plan→Task→分區→專案→系列鎖序，以來源／表單 revision、編號、快照 ID／SHA 與狀態 CAS 提交。失敗維持待核發、保留預覽及重試能力，清理新檔前重新確認資料庫未引用（含提交已生效但回覆中斷）；引用查詢失敗則保留供維運盤點。來源／表單異動標過期並回 409。重送或競態僅一方可成功；受既有產製上限限制的請求回 429。正式檔發布後清除已無引用的預覽。
- 照片先在檔案階段準備原始 bytes 副本，提交交易只掛接同專案 SHA blob 與已核發引用。既有共用 blob 的 ID／鍵必須仍與讀回校驗時相同；並行建立者若尚未驗證彼此副本，回 409 後重試，不在交易內讀檔。並行副本競爭回 `report.photo_retry`，不標過期；副本遺失則從已驗證來源準備新 UUID，提交時 CAS 更新 metadata。一般內業整理與維運重產均允許已核發引用（field-evidence D21／FEV-AC31、負責人 #95 裁定），已核發內容由快照保存；刪除與現場版替換仍被 checker 拒絕。
- `POST .../{report_id}:revise`：僅現行核發版可建立下一草稿，複製前版表單、公司欄位，並以 `resolve_report_selection` 將前版勾選對回目前有效來源；可對回的判定／量測改用目前 ID。對不回的勾選保留並在 `selection_issues` 列出，草稿仍可建立，產製前必須處理 blocking 問題，缺少判定不得產出空白正式報告。依 [#909 負責人留言](https://github.com/speko-tw/inspect-flow/issues/909#issuecomment-7802636266) 保存 `revision_note` 並於歷史回傳；選填、上限 2000 字為協調者判斷，可推翻；首尾去空白後為空存 null。已有未完成新版回 `report.revision_exists`；已核發版再次核發回 `report.already_issued`，草稿核發或其他核發／新版狀態不符回 `report.invalid_state`，與來源異動分開。取消版次不重用；新版核發成功才原子取代前版。
- `GET .../{report_id}/issued.docx`、`issued.pdf`：只提供已提交正式檔並檢查 SHA；現行版限查閱人員以上，被取代版限查核人員以上。檔名為 `{document_number}_{revision_letter}.docx/.pdf`，字母由 A～Z、AA 遞增，使用 UTF-8 Content-Disposition 編碼。
- `GET .../{report_id}/history`：限查核人員以上，同系列依版次與 UUID 倒序回傳 `report_id`、`revision`、`revision_letter`、`status`、`issued_by_name`、`issued_at`、`revision_note`、`is_current`。依 API-R08 使用不透明 `cursor`，`limit` 預設 50、範圍 1～200，回傳 `items` 與 `next_cursor`；游標只續接同系列不可變的版次列，錯誤或外系列游標回 422。依 API-R09，`issued_at` 一律 UTC、秒精度、`Z` 後綴。姓名於核發時存入 Report；既有未知姓名保留 null，不以現名冒充歷史快照。
- Report 新增 nullable `issued_by_name`（200 字）與 `revision_note`（2000 字），不回填舊列。核發完成／失敗沿用 ReportGenerationAttempt 保存終態與同一快照；核發失敗沿用 `report.generation_failed` 事件，不更動前版。
- 同交易登記 `report.issued`（狀態待核發→已核發）、`report.superseded`（已核發→被取代）、`report.revision_created`（前版 ID 與新版次）。不將修訂說明或文件內容寫入稽核。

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

併發相同產製請求以 idempotency key 保證同一 Report revision 只建立一個有效執行；不同請求同時產製時以 compare-and-swap 檢查 draft revision，僅一個可提交，其他回 409，不得回寫或改變勝出 attempt 的狀態。產製卡死依 heartbeat/lease 到期由回收程序標記失敗，依 attempt.origin_status 回草稿或待核發；前次成功預覽保留但標過期且禁止核發，半成品依 Storage 復原契約清理或標為不可下載。上述重產與返回規則屬規格設計。文件編號只在核發時正式鎖定；未釋放系列仍透過部分唯一索引保留編號。初版草稿取消會在同交易釋放系列編號，舊 series_id 永久封存；以原編號重建時使用新 series_id 並從 REV.1 開始。新版草稿取消時保留已核發系列編號，該 revision 留 tombstone 且在同一 series_id 內不重用，後續 revision 取該系列最高已核發或已取消序號加一。所有草稿照片引用均於取消時釋放；已核發版本不得取消或釋放編號／引用。

## 介面

API 路徑與 schema 由 T2 實作並依本表驗收。以下 P3 角色門檻依 RPT-R24；「工程師以上」與「查核人員以上」依 #1071 四角色逐層包含。系統管理員例外依系統管理規則。DOCX 樣板管理權與報告內容讀取分開判斷。P3 切換前，各操作維持既有報告授權，不新增舊模組權限碼。

| 操作 | 用途 | P3 角色門檻／管理權 | P3 切換前授權 |
|---|---|---|---|
| 列出 Report 與版本 | 依專案列出 Report，並依版本狀態及呼叫者角色顯示可讀版本 | 已核發現行版本限查閱人員以上；草稿、歷史及被取代版本限查核人員以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 列出可選查核紀錄 | 依 Project 與篩選條件回傳建立報告可選／不可選狀態 | 專案工程師以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 匯入／啟用樣板 | 建立樣板版本、驗證並切換啟用版本 | 範本管理權；系統管理員例外依系統管理規則；此權限不授予報告內容讀取 | 維持既有樣板管理授權 |
| 建立／更新草稿表單 | 儲存樣板、公司角色資料、文字欄位、文件編號及三層勾選 | 專案工程師以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 產製／重試 | 建立一次性快照並產生 DOCX/PDF 預覽 | 專案工程師以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 下載／列印預覽 | 取得含 PREVIEW 標記與浮水印的檔案 | 對應草稿及預覽限查核人員以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 核發 | 驗證檔案與來源未過期並正式封存 | 專案經理；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 作廢 | 作廢已核發 Report | 專案經理；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 下載正式版與被取代舊版 | 取得指定已核發版本 DOCX/PDF | 現行已核發版本限查閱人員以上；被取代舊版限查核人員以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 取消草稿 | 捨棄尚未核發的草稿並依系列狀態處理文件編號保留 | 專案工程師以上；系統管理員例外依系統管理規則 | 維持既有報告授權 |
| 建立新版 | 複製已核發 Report 的表單與收錄選擇為新版本草稿 | 專案經理；系統管理員例外依系統管理規則 | 維持既有報告授權 |


## 驗收條件

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| RPT-AC01 | 同專案有已完成、未完成及待重查紀錄 | 依日期、分區、工項或計畫篩選 | 全選只選已完成可用紀錄；其餘可見且不可選 | RPT-R01 |
| RPT-AC02 | 一筆查核紀錄可供多份報告選用 | 分別在兩份報告收錄並產製 | 兩份報告皆保留該來源關聯；來源不被修改 | RPT-R01、RPT-R02 |
| RPT-AC03 | 一查核項目含多項次、多張總覽照片及項次照片／註記 | 分別取消一個項次、一組判定與量測、一張照片及一則註記後產製；另測共用照片只取消其中一個關聯項次 | 摘要與 DOCX/PDF 只含已選內容；共用照片保留且只標收錄項次；照片編號連續；取消不符合項次不額外標記，畫面（收合的列、摘要、表單、詳情、核發確認）持續提醒「另有 N 個不符合沒有收錄」與項次；只取消判定時，項次照片的結果寫「—」；取消再勾回上層、存檔重開與出新版後，下層的選擇都不變，重新查核後刻意取消的仍是取消；來源本有項次但未選任何項次的項目不收錄；來源本來沒有項次時維持可選取與繼續行為 | RPT-R03 |
| RPT-AC04 | 來源含同一檢查層級的不同表單類別，以及另一檢查層級的紀錄 | 選取組合 | 同一檢查層級可混合不同表單類別；不同層級選取被拒並提示另建報告 | RPT-R04 |
| RPT-AC05 | 同一表單含文字欄及查核數值 | 修改文字並嘗試修改結果、實測值、照片，或送目錄外的鍵、超過 100 個鍵、超過 2000 字的值 | 文字僅更新本報告；不可變更查核來源數值與照片；目錄外鍵與超限一律回 422（`fields` 指到 `/text_fields`），內容未變時回目前版次、不寫操作紀錄 | RPT-R02、RPT-R05 |
| RPT-AC06 | 匯入含合法欄位標記、拆分 runs 與智慧引號，以及未知欄位、重複欄位、未配對區塊、跨列區塊、跨儲存格／修訂／超連結標記的 DOCX | 驗證／啟用樣板 | 合法樣板保存不可變版本；各錯誤樣板拒絕並指出欄位／區塊、文件位置與附近文字 | RPT-R06 |
| RPT-AC07 | MVP 樣板含已勾選與未勾選的不符合項次，另有符合項次 | 產製自主檢查報告 | 必要兩頁產生，選配頁遵守選擇；複查頁只含已勾選的不符合項次，未勾選的不符合項次不出現亦不觸發複查頁；樣板與輸出無真實資料或路徑 | RPT-R07、RPT-R19 |
| RPT-AC08 | 公司角色資料部分欄位空白 | 填入或修改公司資訊並產製 | 有值欄位可輸出；空值不阻擋且不留空白欄位 | RPT-R09 |
| RPT-AC09 | 同專案已有未釋放文件系列與多個 Report revision | 建立另一文件系列、同系列新版並並行建立重複 revision | series_id 識別文件系列，`(project_id, document_number)` 在未釋放系列間唯一；`(series_id, revision)` 永久唯一；revision≥2 新版草稿沿用同一系列與文件編號且欄位唯讀、revision 顯示格式符合本規格；新版 revision 遞增；重複保留編號或同系列 revision 被拒，已核發版編號鎖定 | RPT-R10、RPT-R20 |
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
| RPT-AC22 | 專案查閱人員、查核人員、工程師、經理；另含範本管理權持有人與系統管理員；有草稿、核發版及被取代舊版 | 各角色分別操作列表與版本下載、建立／更新／產製／取消草稿、匯入／啟用樣板、核發、作廢及建立新版 | 已核發現行版本限查閱人員以上；草稿、歷史及被取代版本限查核人員以上；草稿建立／編修／產製／重試／取消限工程師以上；核發／作廢／建立新版限經理；樣板操作只需範本管理權且不因此讀取報告內容；系統管理員例外依系統管理規則。拒絕操作不改資料。取消草稿釋放草稿照片引用並刪除草稿產物；初版取消釋放文件編號保留，新版取消保留仍屬已核發系列的文件編號；取消的 revision 在同一 series_id 內永不重用 | RPT-R24、介面契約、狀態轉移、RPT-R10～R16 |
| RPT-AC23 | Report 有多個同一 idempotency key 觸發的並行請求、不同 key 競爭、或已過 lease 的產製中 attempt | 併發觸發產製；或由回收程序處理過期 lease | 同 key 僅一個 attempt；不同 key 僅單一符合 draft revision 的結果可提交，其餘回 409；卡死 attempt 記失敗並依 origin_status 回草稿或待核發，前次預覽仍可檢視但標過期且不可核發，半成品不可下載 | 狀態轉移、RPT-R11、RPT-R12、RPT-R20 |
| RPT-AC24 | 同專案有未核發系列 A 的 RPT-000001／REV.1，另有系列 C 的已核發 REV.1 及新版草稿 REV.2 | 取消 A 的初版後，明確以原文件編號 RPT-000001 建立新系列 B 的 REV.1；並行嘗試建立另一未釋放同編號系列；取消 C 的 REV.2 後再建新版 | A 的 released_at 已設定且 tombstone 保留，B.series_id ≠ A.series_id；B 的同編號 REV.1 成功且與 A 不撞唯一鍵，另一未釋放同編號系列被拒；A 不可恢復或新增 revision。C 不釋放既有編號，取消 REV.2 留 tombstone，重建仍屬 C 且使用 REV.3，文件編號與其 REV.1 相同；同一 series_id 的已取消 revision 不可重用。兩草稿照片引用皆釋放，C 的已核發 REV.1 引用仍鎖定 | RPT-R10、RPT-R20、RPT-R21 |
| RPT-AC25 | 專案來源含已完成、未完成、待重查項目、多個項次及跨多個項次關聯的照片；使用者分別具 Admin、`inspection_result.read` 並符合現行查核讀取守門、或缺少其中任一讀取條件 | 開啟報告頁、進入挑選、套用四種篩選、展開查核項目、全選目前結果、切換專案與篩選並快速觸發不同查詢 | 有權者看到報告入口與其專案來源；無權者看不到頁籤且唯讀 API 回拒絕。篩選結果與回應 project scope 一致；未完成／待重查仍可見但停用並有原因；全選只選可選的當前結果；項目可展開唯讀項次／照片，照片摘要以唯一 Evidence ID 計數且只計會放進報告的照片，同一照片連多項次不重複，未連結項次的非總覽照片標示不放進報告且不計；photo URL 依既有 Evidence 讀取授權，回應不包含 storage key。摘要即時且數值正確；換專案／篩選後不殘留前一查詢的資料或選取。新報告空狀態與入口文字符合 RPT-R22；產生報告按鈕在未勾選或無產製權限時 disabled 並以 `aria-describedby` 關聯說明。375px、1280／1440px 淺／深色均可讀可操作；挑選與預覽全流程不建立 Report、ReportSelection 或檔案（按下「產生報告」後的產製屬 RPT-R23）；來源每個項次帶 `result_id`／`measurement_ids` | RPT-R22 |
| RPT-AC26 | 專案 Admin 與具／不具暫用產製權限者；有效與缺／壞的已選照片；可注入 PDF 與 Storage 失敗 | 分別呼叫 R2 產製、取得 DOCX／PDF、跨專案下載，並注入各種產製失敗 | 未登入為 401、未授權為 403、錯專案下載為 404；Admin 每次成功呼叫各建立新 Report／attempt，待核發草稿使用同一 snapshot，renderer 的 DOCX bytes 原樣送入 PDF converter，兩檔保存各自 SHA-256 並可下載。DOCX 含選取的項目、結果、量測與照片；缺／壞照片回傳問題 photo IDs。attempt 建立後的 PDF／產物 Storage 失敗留下 FAILED attempt 與事件，草稿不可下載且沒有半成品；內建樣板首次儲存失敗則回安全 503、不留下 Report／attempt／事件／樣板檔或列。稽核寫入失敗時，失敗 attempt 與稽核事件一併回滾、未發布產物清除，已提交的 Report 與 RUNNING attempt 維持原狀待 lease 回收，不留預覽檔。產製進行中其他寫入（含每個已認證請求的 `last_seen_at`）不得因資料庫鎖而失敗；超過並行或 `selections` 上限分別回 429、422 且不建立草稿；來源文字含 XML 不合法控制字元仍可產出。已過 lease 的 RUNNING 於下次產製或讀取預覽時被回收且可重新產製，未過 lease 者不受影響。產製進行中來源被修改，提交時回 409 並留下失敗 attempt，不得得到待核發預覽；已被回收的 attempt 不會被晚到的 worker 改寫成成功。 | RPT-R23；B1、B2；ALG-R34 |
| RPT-AC27 | 四角色、範本管理者、Admin；Project 分別處於進行中、結案、封存；含現行核發、草稿、歷史版及移出申請 | 逐角色讀取、產製、編修、重產、核發、作廢、新版、範本管理；嘗試封存後寫入及移出門檻 | 權限矩陣依 RPT-R24；結案仍允許報告五項操作並執行原角色／快照檢查；封存阻擋全部報告寫入但允許讀取、下載、重新打包；#1105 上線前未匯出警示不硬擋，上線後須匯出，Admin 例外要求理由及稽核；該例外不豁免完整封存包與保管交接；移出不連帶銷毀核發版；正式銷毀只在保存期滿、無保全且核可後可執行 | RPT-R24～R25、RPT-R12、RPT-R14 |
| RPT-AC28 | 同一報告有來源未變、來源已變、產製失敗及缺損必要照片的情境 | 產製兩次並比較快照、DOCX/PDF來源；修改來源後重產；注入缺圖及毀損圖片 | 每次建立新attempt且不可覆寫舊快照；DOCX/PDF源自同一快照；來源變更使草稿過期並阻止核發；缺損或毀損圖片使產製失敗並逐張列明，沒有占位圖 | RPT-R11～R14、R26、R27 |
| RPT-AC29 | 使用中與結案專案仍引用公司 C；另有封存專案；C 停用、永久退場的變體，既有草稿與已核發版各一；歷史查核／拍照人也已刪除 | 在使用中／結案專案刪除 C 與人員後建立／刷新草稿、產製與補發／出新版，嘗試新選退場公司；在封存專案嘗試新建／刷新／產製報告並下載既有成果 | C 單純停用維持 RPT-R09 原跳過／提示；已刪除則原啟用關係仍帶必要名稱、統編、地址及 Logo，不換新公司、不恢復名錄候選；公司 FK 不阻擋業務刪除。已核發檔與快照不變、不 cascade；新報告的歷史姓名依原快照，不拿接任者替換；既有 revision／stale 守門與人工覆寫保留。使用中／結案可依原權限建立與管理報告；封存阻擋報告寫入，仍可讀取與下載既有成果 | RPT-R09、R15、R20、R25；DOM-R75、R93 |
| RPT-AC30 | 內建樣板資料含同一查核項目的不同任務、另一全符合項目、符合／不符合／不適用結果、0 與含單位實測值、總覽與項次照片、拍攝及僅上傳時間，且一項目有超過 3 張照片 | 以正常 app 內建樣板選版入口產製 DOCX，並用 LibreOffice 轉成 PDF 逐頁檢視 | 每個查核項目×任務各有獨立檢查表；表頭來源值、結果勾選、嚴重度中文、照片編號與照片群組一致；照片每頁至多 3 張、總覽在前，缺拍攝時間時明示上傳時間；頁首版次與預覽標記、頁碼／總頁數可見；來源 View Model 不變；舊版與自訂 TemplateVersion bytes/hash 不被改寫 | RPT-R05～R08、R13、R18；#1151 負責人試用回饋 2026-12-17（照片時間以拍攝時間為準） |
| RPT-AC31 | 承攬與監造專案各有本人完成、代登專案成員、代登外部人員的任務，另有一份含多位檢查人員的報告，以及沒有完成者快照的舊任務 | 走真實現場端點完成、報告端點產生；完成後改名、停用、刪除帳號再重新產生；真轉檔取 PDF 文字與標題 | DOCX 與 PDF 都印出各任務對應的檢查人員，代登標明登錄者，帳號異動後不變；舊任務印「（舊資料，未記錄）」，刪除帳號補寫的最後可得姓名同樣不印；已核發檔案與狀態不變；檔案標題為報告名稱、作者留空；Word 時間取快照且跨過 2 秒重試位元組相同；二級專案的報告表單與核發確認都有提示 | RPT-R28、RPT-R29、RPT-R30 |

## 待釐清

- OQ-07：樣板匯入語法依負責人裁定 [#77 留言](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7331067154) 已採受限文字標記；缺圖出報表規則仍未定。
- OQ-19：是否標示照片已調整未定。
- RPT-R09 的 ProjectCompany 依本 PR 定稿的 domain-model DOM-R84；#904 待 #922 後端與 #923 設定頁落地，不另行決定角色映射模型。
- 檔案儲存保留期、錯誤細節揭露與產製並行上限由實作任務具體化。

## 稽核事件

核發、成功取代舊版及產製失敗須依 [`audit-log`](../audit-log/spec.md) 規則提出事件登記，事件欄位與觸發時點為本規格設計，於 T2/T8 對應驗收；不得記錄文件內容或敏感錯誤細節。

R2 依既有稽核單一入口只登記產製失敗事件 `report.generation_failed`：專案範圍為 `report` entity，`entity_id` 是新草稿 Report ID，`project_id` 與目前操作者由共用入口取得，`before` 為空；`after` 僅含 attempt ID、安全 error code，及 B2 發生時的問題 photo IDs。每個失敗 attempt 恰一筆；事件與失敗 attempt 同交易提交，稽核寫入失敗則整筆產製回滾。此事件用 `CREATED` kind 表示新增一筆失敗紀錄，不代表 Report 產製成功。此欄位形狀為規格設計（非負責人裁定），依 ALG-R07～R09、R14；不新增核發、取代或成功事件。

## 變更紀錄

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
- 資料異動顯示「資料已變動」，系統更新造成的過期顯示「需重新產生」（[快照格式版本](#snapshot-format)）；舊預覽取不可變快照文字，下載註明「過期・僅供核對」。下載檔名為 `{文件編號}_{字母版次}.docx`／`.pdf`，以 UTF-8 filename* 傳送。
- 產製沿用 R2 的同步請求、10 分鐘 lease 與回收；不保證離開後持續運作，文案提醒保留頁面，連線中斷可由列表回查，GET 回收過期 attempt 後可重試。

協調者判斷，可推翻：前綴預設採既有 Project.project_code，文件類型採 RPT；系統代碼與樓層範圍留空供本報告文字輸入，不新增專案設定。名稱使用首個分區加「等 N 區」及完成日期區間；日期採既有完成時間的台北日曆日。未提供自訂樣板時使用現有內建樣板服務，不修改舊版本。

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
- **先鎖報告列再讀狀態**：儲存表單、改編號、套用編號組成、改挑選範圍、捨棄草稿，都先鎖報告列（PostgreSQL `FOR UPDATE`；SQLite 以不改內容的 UPDATE 先取得寫鎖）再讀狀態。避免「重新產生」與儲存同時發生時，表單把「產生中」改回草稿、產製紀錄卻停在進行中而永久卡住，以及改範圍與重新產生因順序相反而死結。鎖序：生命週期鎖 → 報告列 → 來源 Plan／Task／分區（共享）→ 專案列 → 序列與勾選列。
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

只跟已發布的版本比。尚未發布的多項改動共用同一個版本號（v0.7.7 的報告改動都屬版本 1；v0.7.8 若再改，整版共用一次升版）；已隨正式版發布的版本號不得沿用。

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

- RPT-R22／RPT-AC25：R1 暫行唯讀展開仍只勾選查核項目；R2 以 RPT-R03／RPT-AC03 實作項次、判定與量測、照片及註記細選，更新摘要並保留既有 R1 授權與資料邊界。專案概況「可以出報告了」依成功產製快照內的查核項目 ID 判斷；只要該項目有部分內容列入快照就算已納入，不要求項次全選。依 #1253 的既有實作語意，協調者判斷，可推翻。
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

- 「範本」子頁籤依序為「查核項目｜報告樣板｜建議」；頁外保留「查核項目範本」全稱。既有可讀範本的成員可以唯讀查看；上傳、改名、改說明、啟用、移除只用現有範本管理權，系統管理員例外沿用現制。管理權不開放專案報告與照片。
- 清單顯示名稱、說明、使用中的版次、使用這版的報告份數與最後更新日期，可搜尋名稱與說明；詳情每一版列上傳者、日期、「這版改了什麼」與使用份數。份數是全系統資料，只給有範本管理權的人，其他人的回應為空值、畫面不顯示。「這版改了什麼」在上傳新版本時選填，上限 500 字（協調者判斷，可推翻），附在該版本、不可再改。
- 新增填自訂名稱與說明、選 Word，先檢查，再保存為未啟用版本。檢查一次列出全部問題，每項附標記、位置、修法，認不得的欄位附相近名稱；只有表格結構讀不下去時才提早停，一次最多列 50 項。相近名稱只是提示，不當別名接受；有任何問題仍一律拒絕。照片欄位必須放在 `照片` 區塊內，項次欄位必須放在 `項次` 區塊內：放在外面時照片會讓每次產製失敗，其他欄位一律印成空白，因此檢查即拒絕（協調者判斷，可推翻）。還沒有資料來源的欄位（公司Logo、表單編號、專業別、種類、自主查驗結果、改善前／中／後照片、複查日期、複查人員）也在檢查時拒絕，並從頁面的欄位清單隱藏；欄位目錄保留，待資料來源完成再開放。
- 查核項目層級的欄位（分項、任務名稱、檢查人員、代登資訊、查核位置、查核日期）放在主文件的重複列之外時，該欄位所在的分頁範圍依查核項目各印一份，從新的一頁開始；分頁範圍以作者放的手動分頁、段落前分頁或分節符號切開，不含這類欄位的範圍（例如封面、共用照片頁）整份報告只印一次。這類欄位不得放在頁首頁尾，因為頁首頁尾每頁相同。逐項目列印的頁面，`統計` 只計該項目，照片編號仍以整份報告連續計算（協調者判斷，可推翻）。
- 分頁範圍的判斷依 Word 的換頁規則：同一段裡分頁符號後面的文字算下一頁的開頭，前後都有文字就從分頁處拆成兩段（LibreOffice 會把分頁和下一頁標題存在同一段）；段落前分頁也看樣式的設定；分節換不換頁由下一節的類型決定；表格裡的分頁符號不換頁。
- 逐項目列印的分頁範圍中間不支援不換頁的分節（連續分節，繁中版 Word 標示為「接續本頁」）：表頭與項次表會對錯項目，檢查時退回並說明位置與改法；不逐項目列印的頁面可以用（協調者判斷，可推翻）。
- 逐項目列印的成品，存檔前必須核對每一頁範圍：只能有一個查核項目的表頭，項次與照片列都屬於同一項目，項次數與該項目收錄的一致；不一致就失敗，不輸出檔案。分頁範圍與列印共用同一個判斷，擋得住的是表頭與項次不符，不是分頁判斷本身出錯。
- `照片結果` 印照片所連項次的結果，沒有收錄判定的項次印「—」（與內建版面相同，#1259）；沒有連到項次的總覽照片印「總覽」。`查核日期` 印日曆日。
- 自訂樣板產出的檔案不帶出樣板檔案自己的屬性：作者、最後修改者、公司、主管、主旨、關鍵字、註解、類別、狀態、識別碼、範本名稱、自訂屬性與檔案縮圖；標題與時間依 RPT-R29。
- 重複列一列都沒有時（例如沒有照片或沒有缺失），該表若沒有其他列就改成空段落，不留下沒有任何列的表格，避免 Word 判定檔案損壞。
- 提供可下載的示範樣板（`GET /reports/templates/example`），由程式產生、內容完全虛構、原檔可通過檢查；手冊以它教學。
- 位置檢查只在檢查與匯入時套用；更早存入的樣板若因此產製失敗（照片欄位放錯位置、逐項目列印的頁面有連續分節，或成品核對不一致），說明請使用者找範本管理者修正樣板，不叫人重試。通過後逐項列標記與位置。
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
- 啟用、移除、上傳新版、取得讀檔租約與建立報告都先鎖樣板列再讀狀態；SQLite 會忽略 `FOR UPDATE`，以不改內容的 UPDATE 取得寫鎖。鎖序為樣板列 → 報告列 → 樣板版本列 → 專案列。改接報告的更新條件含樣板版本與狀態，筆數不符即拒絕。
- 移除樣板版本的提交與刪檔須持 DPL-R17 的儲存鎖；備份進行中回可重試的 503，版本與檔案都不動。等鎖前先結束交易。
- 不持有資料庫寫交易跨檔案 I/O。上傳檢查沿用 10 MiB、巨集、外部連結、損壞與壓縮內容限制；失敗指出位置與修正方式，不放寬受限文字語法。
- 樣板檔案採允許清單：只收文字、表格、圖片、圖表、流程圖、字型、註解與版面設定所需的內容；巨集、內嵌的其他檔案或物件、控制項、影音，以及清單外的內容一律拒絕，並用白話說明怎麼移除。早期存入的樣板在試印與產製時同樣檢查，不通過就不輸出檔案。一般 Word 與 LibreOffice 存出的檔案，含公司敏感度標籤與增益集面板等常見殘留，不得誤擋；增益集面板不帶進正式檔（#1294，協調者判斷，可推翻）。
- 樣板裡的 Word 欄位同樣採允許清單：頁碼、日期、文件屬性、目錄與索引、交互參照、編號、算式、條件與表單欄位可以用，內容都來自文件自己；其他種類，以及結構不完整、無法確定種類的欄位一律拒絕。用欄位寫的超連結與一般超連結規則相同。主文件、頁首頁尾、註腳、註解與文字方塊都檢查，上傳、試印、產製與核發共用（#1294，協調者判斷，可推翻）。
- 本輪不做空白業主查驗表、結果符號映射、核取方塊群組、固定照片格、版型分組、缺失報告（#1170）或缺失區塊。核發畫面由 #909／#1257 接續，本輪不修改其操作流程。

版本移除的使用中限制、影響確認、未核發重綁、之後新版選用與檔案保留細節，依 #908 核可留言中的協調者整理實作，屬協調者判斷，可推翻；不宣稱負責人逐項裁定這些技術細節。

### R5 驗收

| 編號 | 情境與要求 | 對應 |
|---|---|---|
| RPT-AC32 | 建立後改名稱與說明（含內建），同名與長度覆核，稽核有紀錄；兩人同時改名時後存者被拒絕；已核發報告名稱、版次及檔案不變。從 v0.7.4、以及 v0.7.4 再到 v0.7.6 升級的站台，沒有自選時預設與選單都是系統最新版面，舊報告版本不變；管理者自選優先。 | RPT-R06、R14 |
| RPT-AC33 | 上傳第二版啟用後移除第一版，事前顯示未核發影響份數與先下載；使用中版不可移除。未核發改接啟用版並需重產，清單與詳情說明是樣板版本移除；產製中斷且租約逾時後可以移除，稽核紀錄帶樣板名稱與版次。舊核發詳情、下載、新版正常；已移除檔案不保留、版次不重用。 | RPT-R06、R12、R14 |
| RPT-AC34 | 移除與產製／核發同時發生，返回可解釋衝突或安全完成，無缺檔、錯版或 500；巨集、外部連結、內嵌的其他檔案、壓縮炸彈、損壞與過大 DOCX 不得通過。 | RPT-R06、R23 |
| RPT-AC35 | 只有範本管理權可管理但不能讀專案報告；無管理權可讀範本但寫入拒絕；專案工程師以既有專案授權選啟用樣板，沒有第四種管理權。 | RPT-R24 |
| RPT-AC36 | 375／1280 深淺色由真後端走上傳錯檔 → 依檢查修正 → 保存 → 合成預覽 → 啟用 → 建報告選用；三個子頁籤名稱、入口、觸控與無橫捲符合 UDS；未存離開有確認，重複送出不重建版本。 | RPT-R02、R06、R08 |
| RPT-AC37 | 三個查核項目用表頭放分項與檢查人員的樣板產製：每項各一份，表頭、項次與項次數都對得上，封面與共用照片頁只印一次；含 LibreOffice 存出的「分頁與標題同一段」、段落前分頁、下一頁分節。逐項目列印的頁面有連續分節時檢查退回；早期存入者產製失敗並說明原因，不輸出檔案。 | RPT-R06、R08、R23 |
