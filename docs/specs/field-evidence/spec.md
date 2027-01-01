# 現場照片佐證（field-evidence）

**代碼**：`FEV`　**Phase**：P3、P6　**狀態**：部分凍結
**前置規格**：`field-ui`、`inspection-sheet`、`state-machines`、`template-system`、`authentication`、`audit-log`、`domain-model`、`api-conventions`
**用語**：v0.8.0 起畫面稱「任務」為「查驗單」、「分區」為「位置」、「查核項目」為「檢查表」、「項次」為「檢查項目」、「取消」為「作廢」；結果層級因標準變更而失效者稱「舊結果（標準已變更）」。查驗單直接屬於專案、不再有 Plan（[KD-82](../../intents/03-decisions-and-stack.md#kd-82)）。本檔既有條文的舊稱即同一物，逐條修訂時改詞。
**引用意圖**：[PR-01](../../intents/02-principles.md#pr-01)、[PR-02](../../intents/02-principles.md#pr-02)、[PR-05](../../intents/02-principles.md#pr-05)、[PR-07](../../intents/02-principles.md#pr-07)、[PR-08](../../intents/02-principles.md#pr-08)、[PR-10](../../intents/02-principles.md#pr-10)、[PR-17](../../intents/02-principles.md#pr-17)、[PR-19](../../intents/02-principles.md#pr-19)、[KD-32](../../intents/03-decisions-and-stack.md#kd-32)、[KD-34](../../intents/03-decisions-and-stack.md#kd-34)、[KD-35](../../intents/03-decisions-and-stack.md#kd-35)、[KD-38](../../intents/03-decisions-and-stack.md#kd-38)、[KD-42](../../intents/03-decisions-and-stack.md#kd-42)、[KD-50](../../intents/03-decisions-and-stack.md#kd-50)、[KD-53](../../intents/03-decisions-and-stack.md#kd-53)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-62](../../intents/03-decisions-and-stack.md#kd-62)、[KD-63](../../intents/03-decisions-and-stack.md#kd-63)、[KD-64](../../intents/03-decisions-and-stack.md#kd-64)、[KD-51](../../intents/03-decisions-and-stack.md#kd-51)、[KD-78](../../intents/03-decisions-and-stack.md#kd-78)
**被擋議題**：無。原六項待負責人裁定（[FEV-Q1](#fev-q1)、[FEV-Q6](#fev-q6)、[FEV-Q12](#fev-q12)～[FEV-Q15](#fev-q15)）已於 2026-10-10 裁定，見[裁定紀錄](#裁定紀錄)；工程標示五欄已依 [#588 修正裁定](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6231300749) 定案；已核發報告引用照片的凍結規則依 [#95 裁定](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472) 更新於 FEV-R03、R10，具體凍結方式與保存位置由 report-delivery 規格制定。[KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-62](../../intents/03-decisions-and-stack.md#kd-62)、[KD-63](../../intents/03-decisions-and-stack.md#kd-63) 已由負責人裁定（#542，2026-10-13 確認），見 [KD-61](../../intents/03-decisions-and-stack.md#kd-61)～[KD-63](../../intents/03-decisions-and-stack.md#kd-63)；[KD-32](../../intents/03-decisions-and-stack.md#kd-32)、[KD-64](../../intents/03-decisions-and-stack.md#kd-64) 亦已裁定。[KD-34](../../intents/03-decisions-and-stack.md#kd-34) 的未定餘項（缺圖能否出報表）與 [OQ-19](../../intents/05-open-questions.md#oq-19)（報告是否標示「照片已調整」）屬 0.8.x report-delivery，只寫成依賴，不擋本規格；逐項比對見[開工門檻比對](#開工門檻比對)。
**凍結範圍**：既有凍結契約（含照片雜湊、引用與保留不變式）；#1071 的有效／歷史照片可見範圍、現場寫入與工程師以上內業編修門檻分開（FEV-R12、FEV-R24）。未列入者為草稿。

## 目的

讓現場查核人員用手機拍下佐證照片，做有限度的編修後確認並上傳「現場版」；系統由現場版產生「內業版」，內業人員之後可再編修內業版。每個查核項次都能看出照片是否足夠、每張照片都能追溯到所屬的查驗單、需求快照與專案，供 0.7.x 完成驗證與 0.8.x 正式報告使用（依據：架構基準 §13A、§30 Phase 6、§35；[PR-05](../../intents/02-principles.md#pr-05)、[PR-07](../../intents/02-principles.md#pr-07)、[KD-32](../../intents/03-decisions-and-stack.md#kd-32)）。

## 範圍

**包含**：

- 現場拍照、前端有限度編修（90° 旋轉、亮度與比較（現場）；裁切、比例、拉直與精細圖層設定（內業））、前端壓縮，直接上傳現場版（編修選用）。
- 後端驗證與保存現場版，同一請求產生初版內業版；內業人員再編修內業版，直接更新內業版本身。
- `Evidence`（MVP 只收照片，一筆就是一張照片）、現場版與內業版的檔案記錄、照片與查核項目／查核項次的對應、照片註記。
- 工程標示圖層：資料另存，現場版乾淨，內業版依圖層設定合成（FEV-R22～R24）；五欄內容與來源依 [#588 修正裁定](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6231300749)，見[工程標示內容與版面](#工程標示內容與版面588)。
- 每個查核項次的照片覆蓋計算（供現場提示與 0.7.x 完成驗證共用），總覽照片選拍。
- 上傳契約：單檔大小上限、完整性雜湊、冪等鍵、前端自動重試與手動重送；Online-first。
- 照片刪除政策（軟刪除、稽核、完成後與報告引用的限制）、KD-55「舊結果（標準已變更）」的照片處理。
- 照片讀取與圖片串流 API、儲存抽象層與設定。
- 現場拍照與編修畫面、內業照片檢視與編修畫面。
- 納入 v0.3.1 走查補充的兩項驗收：「已完成」標籤顏色一致、重查說明文字（見 FEV-R19、FEV-R20）。

**不包含**（注明移到哪份規格，或屬於哪一條非目標）：

- 查核結果、實測值填寫、任務完成操作與完成時伺服器強制檢查「每個項次至少一張非總覽照片」：移至 `completion-validation`（0.7.x）；本規格只提供覆蓋計算，供該規格沿用。
- 任務完成後的現場版與照片註記更正（[KD-42](../../intents/03-decisions-and-stack.md#kd-42)）與修正紀錄：移至 `completion-validation`（0.7.x），見 [FEV-Q3](#fev-q3)。
- 報告選圖、缺圖處理、出報表、「補充文件」區、報告是否標示「照片已調整」（[OQ-19](../../intents/05-open-questions.md#oq-19)）：移至 `report-delivery`（0.8.x）。
- 離線佇列、重新連線同步、背景上傳、快取型 Service Worker：0.6.x 不做；下一版另案處理，見 [#811](https://github.com/speko-tw/inspect-flow/issues/811)（[KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-63](../../intents/03-decisions-and-stack.md#kd-63)、[FUI-R09](../field-ui/spec.md#需求)）。
- 對比調整、照片上畫標註、物件移除／新增、生成式修圖、內容替換：不做（[KD-64](../../intents/03-decisions-and-stack.md#kd-64)、[PR-05](../../intents/02-principles.md#pr-05)）。
- 非照片佐證（文字、數值、簽名、影片、文件原檔）：[KD-53](../../intents/03-decisions-and-stack.md#kd-53)。
- 報表上照片（含標示）在一側、查核項目與填寫內容在另一側的版面：移至 `report-delivery`（0.8.x）。
- 範本端的照片需求定義：[`template-system`](../template-system/spec.md) TPL-R07；內業查驗單管理頁本身：`inspection-sheet` 與 `admin-dashboard`。本規格只要求內業任務頁能進入照片頁。
- 舊模組權限、委派及內外部旗標不作照片讀寫的現行授權條件；照片各操作依 FEV-R12 門檻。
- 照片自動清除與保存期限：MVP 不做，保存期限隨專案（[KD-62](../../intents/03-decisions-and-stack.md#kd-62)）。資料庫與照片的配對備份、還原與容量規劃：移至 `pilot-deployment`（[PR-12](../../intents/02-principles.md#pr-12)）。

## 使用情境

- 現場查核人員開始查核後，在任務詳情看到每個查核項次「已有幾張／還缺幾張」，點檢查項目拍照，拍完直接進上傳佇列（編修選用）；網路不穩時畫面保留這張照片，自動重試三次，之後可手動重送。
- 同一張照片同時佐證兩個項次時，現場人員在確認時一次勾選；每個項次都有至少一張照片後，現場看得出已經齊全。
- 現場人員為查核項目選拍總覽照片，並可替任何一張照片加文字註記。
- 內業人員從任務頁進入照片頁，依查核項目看每張照片的現場版與內業版（內業版依每張圖層設定在照片內合成工程標示），必要時裁切、旋轉或調整內業版亮度，套用後直接更新內業版。
- 檢查表修改後，使用者選擇一起更新未完成的單並對標準有變的檢查項目選「要」，該項目的舊照片標示「舊結果（標準已變更）」並保留，內業找得到，現場補拍新照片。
- 任務完成前，拍照者或內業可刪除不要的照片；完成後不可刪除。

## 需求

凡下列細節未由來源直接指定者，明確標為**規格設計（非負責人裁定）**，細節整理見[規格設計清單](#規格設計清單)；這些設計不改變已凍結的領域與狀態契約。[KD-61](../../intents/03-decisions-and-stack.md#kd-61)～[KD-64](../../intents/03-decisions-and-stack.md#kd-64) 已由負責人裁定（#542，2026-10-13 確認）。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| FEV-R01 | 每筆 `Evidence` 照片**必須**最終只保存兩張圖片：現場版與內業版；**不得**保存原始拍攝檔案或編輯過程的中間圖片，也**不得**因每次內業編修新增版本。資料庫**不得**有存放圖片位元組的欄位；實際檔案經 `Storage` 抽象介面存取，儲存鍵由後端依 UUID 產生，不使用原始檔名，且**不得**出現在任何 API 回應。MVP 的 Evidence 只收照片，沒有 `TEXT` 類型。縮圖只在讀取時即時產生，**不得**落地保存。 | 必須／不得 | [PR-05](../../intents/02-principles.md#pr-05)、[PR-02](../../intents/02-principles.md#pr-02)、[KD-32](../../intents/03-decisions-and-stack.md#kd-32)、[KD-53](../../intents/03-decisions-and-stack.md#kd-53)；縮圖即時產生為規格設計 |
| FEV-R02 | 現場**必須**以「拍照」裝置相機擷取為主，另提供「從相簿選」，入口與拍攝時間依 FEV-R26；網頁 capture 只是提示，iOS 仍可能顯示相簿，不得當作即拍防線。現場編修**必須**只提供每次 90° 旋轉、亮度 −100～+100 與長按比較；**不得**提供裁切、比例、拉直、拖曳微調、圖層大小／樣式或五欄文字修改，精細編修由內業處理（FEV-R16、R25）。現場亮度 v 的倍率**必須**為 `1+v/200`（0.5～1.5），前端**必須**將旋轉與亮度結果直接烘進現場版，再壓縮上傳；上傳前**必須**剝除 JPEG 的 APP1、APP13 與 COM 段，以剝除後位元組計算 SHA-256 並上傳，其他位元組保持不變；`field_edit` 只記摘要，後端**不得**再把現場亮度套用一次。現場版**必須**壓縮為 JPEG，**不得**包含工程標示圖層。應用程式**不得**上傳原始拍攝檔，也**不得**將原始拍攝檔或待上傳照片寫入 IndexedDB、localStorage、Cache API；裝置相機與系統相簿的行為不在應用程式控制範圍。拍完後**預設直接進上傳佇列**，不需另按確認；編修（旋轉、亮度、圖層開關與四角）為**選用**，使用者點進去才出現，圖層維持預設時不需任何確認。圖層依 FEV-R23 設定與即時預覽；現場人員拍完（或選用的編修完成）即完成現場端流程，不需另一位人員核可。 | 必須／不得 | [PR-05](../../intents/02-principles.md#pr-05)、[KD-32](../../intents/03-decisions-and-stack.md#kd-32)、[KD-34](../../intents/03-decisions-and-stack.md#kd-34)、[KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-64](../../intents/03-decisions-and-stack.md#kd-64)、[#588 最終修正裁定](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6231300749)；範圍變更（負責人裁定，#795）；[圖層裁定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540663667)、[現場簡化](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540746073)、[本輪審查決定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6541659296) |
| FEV-R03 | 後端**必須**在保存現場版的同一請求內產生初版內業版，兩者同一個資料庫交易寫入，任一失敗則整筆不保存。內業版**必須**由現場版產生：先套用編修參數（預設等同重設），再依 FEV-R22 的圖層設定合成（關閉時沒有標示；合法圖層放不下依 FEV-R22 通用容納規則退讓或暫不合成）；現場版**不得**加標示，也**不得**被改動。內業人員**得**再編修內業版：前端只做預覽，後端依相對於現場版的影像參數與另存的圖層資料重產內業版並直接更新內業版本身。任務完成後取代現場版是例外，由 `completion-validation` 的更正上傳處理（[CMV-R11](../completion-validation/spec.md#需求)），現場版被取代後內業版依本條與 FEV-R22 重新產生初始內業版。依負責人 #95 裁定，被已核發報告引用照片的該版內容由報告檔與快照固定；草稿引用不新增鎖。內業版編修，以及其他照片異動，仍須通過既有權限與狀態守門；核發引用相關的刪除／現場版替換守門見 FEV-R10。草稿照片異動後標示過期並於核發前重新產生（凍結方式與保存位置依 `report-delivery` 規格）。見 FEV-R10。 | 必須／得／不得 | [KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-32](../../intents/03-decisions-and-stack.md#kd-32)、[PR-05](../../intents/02-principles.md#pr-05)、[負責人補充（FEV-Q1，2026-10-10）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093900115)；同步產生、參數表示與重新產生方式為規格設計 |
| FEV-R04 | 每張非總覽照片**必須**對應同一查核項目下一個以上的查核項次（一張照片得覆蓋多個項次）；總覽照片屬於查核項目，不對應項次。項次的照片覆蓋數是對應到該項次、未刪除且未作廢的非總覽照片數；覆蓋數達到該項次需求快照的照片需求 `min_count`（至少 1）即達標。總覽照片**得**選拍、可有多張、**不計入**覆蓋數；照片張數**不設**上限；改善照片（[CMV-R13](../completion-validation/spec.md#需求)）不對應項次、也不是總覽，是上述「非總覽照片對應一個以上項次」的例外，同樣不計入覆蓋數。系統**必須**提供覆蓋計算（以目前的 Task Requirement Snapshot 為準），並讓 0.7.x 完成驗證沿用同一計算。項次以穩定識別（`source_point_id`）對應：專案查核項目 PATCH 的點位與實測欄位帶 `id` 以保留身分（有 `id` 的更新、沒有的新增、缺席的刪除），文字更正與重排後，照片仍指到同一個項次；檢查表編輯與套用依 TPL-R37、TPL-R38 與 SHT-R48；不套用時既有單不動，套用時依變動分類保留或標示受影響結果與照片（[TPL-R38](../template-system/spec.md#sheet-intake)；負責人裁定 [FEV-Q12](#fev-q12)）。 | 必須／得／不得 | [KD-38](../../intents/03-decisions-and-stack.md#kd-38)、[KD-50](../../intents/03-decisions-and-stack.md#kd-50)、[TPL-R07](../template-system/spec.md#需求)、[#105 留言](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-5977919739)、[負責人裁定（2026-10-10，第 1 題）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6094452625)、[負責人直接指示（2026-10-10）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135)；限同一查核項目、`min_count` 達標語意為規格設計，見 [FEV-Q2](#fev-q2)、[FEV-Q4](#fev-q4) |
| FEV-R05 | 每張照片（總覽與佐證項次）**得**有文字註記；有填寫就保存，留白則不顯示。註記屬於 `Evidence` 本身，現場版與內業版共用同一份，內業編修內業版不影響註記。註記上限 500 字元。 | 得／必須 | [KD-50](../../intents/03-decisions-and-stack.md#kd-50)；「現場版與內業版之間如何沿用」依 KD-50 狀態段交由規格確認，採共用同一份為規格設計；字元上限為規格設計 |
| FEV-R06 | 上傳端點**必須**使用 `multipart/form-data`；單檔上限預設 30 MB（30 × 1024 × 1024 位元組），得由設定檔調整，超過時串流中即拒收、不保存任何檔案。後端**必須**驗證內容確為可解碼的 JPEG 並受解碼像素上限約束；新上傳的現場版長邊**不得**超過 2560 px，後端讀取檔頭尺寸後、完整解碼前即拒絕超限影像（D2），**必須**以請求帶的 SHA-256 核對收到的內容，不符則拒收；**必須**自行計算並保存現場版與內業版的 SHA-256。驗 SHA 後，新 FIELD 若含 APP1（EXIF／XMP）、APP13（IPTC／Photoshop）或 COM 段，回 422 `evidence.invalid_image`、`details: {"reason": "metadata"}`；其他 APPn（含 APP0 JFIF、APP2 ICC）一律放行，拒收時不改寫位元組。新 FIELD 的 JPEG 在 EOI（`FFD9`）之後**不得**有任何位元組（不容許結尾補零或空白），否則同樣在驗 SHA 後回 422 `evidence.invalid_image`、`details: {"reason": "trailing_data"}`（SHA 不符仍先回 `evidence.sha256_mismatch`）；此規則同樣適用現場上傳、改善上傳與完成後更正取代，已保存的舊照片不追溯。任何失敗**不得**留下 `Evidence` 記錄或孤兒檔案。 | 必須／得／不得 | [KD-63](../../intents/03-decisions-and-stack.md#kd-63)、[API-R04](../api-conventions/spec.md#需求)；JPEG 限制、像素上限、請求雜湊核對與錯誤碼為規格設計；EOI 後資料拒收與縮圖重新編碼為範圍變更（負責人指示，[#944](https://github.com/speko-tw/inspect-flow/issues/944#issuecomment-7499843104)） |
| FEV-R07 | 每次上傳**必須**帶前端產生的 UUID 冪等鍵。同一任務內同一鍵再次送達且請求指紋相同，後端**必須**回傳原結果、不建立第二筆照片；請求指紋包含現場版的 SHA-256、`item_id`、`is_overview`、`point_ids` 集合、`caption`、`captured_at`、`capture_source`、`field_edit` 與正規化後的現場 `layer` 設定。同一鍵但指紋不同（包含只改了註記、項次或 layer），**必須**拒絕，不得靜默忽略新欄位；並行的相同請求只能產生一筆照片。重放先驗證登入與權限，再比對冪等鍵，才檢查專案結案封存與查驗單狀態。 | 必須 | [KD-63](../../intents/03-decisions-and-stack.md#kd-63)；指紋範圍、比對範圍、重放順序與錯誤碼為規格設計 |
| FEV-R08 | 前端上傳失敗時，照片**必須**留在畫面上；遇可重試的失敗（網路中斷、逾時、5xx、408、429）**必須**自動重試 3 次並採指數退避，之後顯示手動重送；重試與重送一律沿用同一個冪等鍵與同一份現場版。其他 4xx 不重試，依錯誤說明處理。站內離頁（含離開填寫頁、回清單）**不詢問**：上傳佇列屬現場層級，離頁後繼續（SHT-R72），失敗待重送的照片回到填寫頁或清單時仍可重送；只有**關閉分頁或重新整理**才註冊 `beforeunload` 使用瀏覽器內建提示，文字不可自訂，行動端不保證觸發。0.6.x **不得**做離線佇列、不得把待上傳照片寫入持久儲存、不得註冊快取型 Service Worker。唯一例外是分頁內暫存固定值 `1` 的 namespaced 相機未返回記號；不包含照片或可恢復上傳資料，收到照片、取消或顯示提示後清除，不形成離線佇列。 | 必須／不得 | [KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-63](../../intents/03-decisions-and-stack.md#kd-63)、[FUI-R09](../field-ui/spec.md#需求)；相機中斷記號為規格設計（非負責人裁定）；退避時程與可重試分類為規格設計 |
| FEV-R09 | 照片寫入動作**必須**依查驗單狀態限制：上傳、修改註記與對應、刪除只在 `IN_PROGRESS` 且所屬專案未結案或封存時允許；內業版編修在 `IN_PROGRESS` 與 `COMPLETED` 允許；`DRAFT` 僅所屬專案工程師以上與 admin 可見；不具草稿可見權限者，所有端點（含內業照片）均回與不存在相同的 404（SHT-R58）；`CANCELLED`（已作廢）與結案或封存專案下一律唯讀；讀取不受狀態限制（`DRAFT` 除外）。後端**必須**覆核，不得只靠前端隱藏控制項。多個條件同時不成立時，依[檢查順序](#檢查順序)回應，每個情境只會有一個錯誤碼。改善照片是例外：它在 `COMPLETED` 的查驗單可以上傳，須具該專案查核人員以上角色並依 CMV-R13 的改善照片條件（[CMV-R13](../completion-validation/spec.md#需求)）。有照片（含軟刪除）即屬「有紀錄」，該查驗單不可刪除，只能作廢（SHT-R41、R42）。 | 必須 | [STM-R01](../state-machines/spec.md#需求)、[STM-R13](../state-machines/spec.md#需求)、[FUI-R03](../field-ui/spec.md#需求)、[KD-32](../../intents/03-decisions-and-stack.md#kd-32)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-87](../../intents/03-decisions-and-stack.md#kd-87)；各狀態的允許範圍與檢查順序為規格設計，見 [FEV-Q3](#fev-q3)、[FEV-Q5](#fev-q5) |
| FEV-R10 | 查驗單完成前，仍具該專案查核人員以上角色的拍照者，或具該專案工程師以上角色的內業**得**刪除未完成任務的照片；刪除為軟刪除並寫稽核事件，檔案與記錄保留。查驗單完成後、照片已標「舊結果（標準已變更）」，或照片已被核發報告引用時，**不得**刪除。被刪除的照片不計入覆蓋數與一般清單。MVP 不做自動清除，保存期限隨專案。「已被核發報告引用」由 `report-delivery` 提供的檢查註冊進來；該規格上線前視為未被引用。被引用照片不得刪除或替換現場版；已核發報告檔與快照固定當時照片內容。在既有權限與狀態守門下仍得整理內業版，供後續報告使用；被報告引用本身不阻擋（依負責人裁定 [#95](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)），這不改變舊版內容或新增 Evidence 圖片版本。草稿照片異動後須標示過期並於核發前重新產生；凍結方式及保存位置由 report-delivery 規格制定（依據：[負責人裁定 #95](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)）。 | 得／必須／不得 | [KD-62](../../intents/03-decisions-and-stack.md#kd-62)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)；引用檢查的接合方式為規格設計 |
| FEV-R11 | 檢查表修改後，使用者選擇「一起更新」未完成（`DRAFT`、`PENDING`、`IN_PROGRESS`）的查驗單時，被標為「舊結果（標準已變更）」（`STANDARD_CHANGED`）的檢查項目，其照片（含總覽）在同一交易內一併標示並保留檔案，該項目因而待重填；哪些變動要重新查核、哪些可選擇保留，**一律依 SHT-R48**（本條不再列舉）。同一查驗單其他檢查項目不受影響。「已有結果」是指檢查項目有有效結果**或**有效照片（未刪除、未標舊結果）：只有照片、尚無結果的檢查項目被判定重新查核時，照片同樣標舊結果並待重填；已有結果時照片隨結果標示（結果層級見 CMV-R15）。範圍判斷只看有效結果與有效照片，不看 Task 層的 `has_result`。舊結果的照片不計入覆蓋數、不得用於報告、不得刪除或再編修，現場清單不顯示，內業**必須**找得到。選擇保留者照片與其對應不變。**已完成與已作廢的查驗單任何選擇都不動**（不退回進行中；作廢單恢復時也不重算；[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、TPL-R37）。 | 必須 | [KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-56](../../intents/03-decisions-and-stack.md#kd-56)、[KD-62](../../intents/03-decisions-and-stack.md#kd-62)、[STM-R04](../state-machines/spec.md#需求)、[STM-R05](../state-machines/spec.md#需求)、TPL-R37、[負責人裁定（2026-10-10，第 2、3 題）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6094452625)、[負責人直接指示（2026-10-10）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135)；裁定 [FEV-Q6](#fev-q6)、[FEV-Q15](#fev-q15)；同一交易與現場隱藏為規格設計 |
| FEV-R12 | 後端**必須**對每個照片端點以所屬專案的固定角色覆核、預設拒絕。讀取目前有效照片（包括 FIELD／OFFICE）限專案查閱人員以上；讀取已作廢、已刪除照片與更正歷程限專案查核人員以上；現場任務入口與上傳限專案查核人員以上；內業版編修、圖層／覆寫與內業版重產限專案工程師以上。「以上」包含所有上位角色，不以角色名稱等號判斷。修改註記／對應與軟刪除，須為拍照者且仍具該專案查核人員以上角色，或具該專案工程師以上角色。Admin 依系統管理員例外放行角色檢查，但不略過狀態、版本、引用、輸入與交易守門。只有管理權而非專案成員者不取得照片或其歷程內容。上傳與內業版編修等待本文或影像名額後，實際寫入前**必須**重新查詢專案角色與帳號狀態，不沿用等待前的請求快取；等待時不得持有 DB 寫鎖。公司業務角色與人員公司歸屬不作照片授權旗標。#550 是後續角色屬性的隔離議題；本切片不恢復內外部旗標，也不據此將已定的同專案查核能力限於本人被指派任務。 | 必須 | [#1071 固定角色與管理權](https://github.com/speko-tw/inspect-flow/issues/1071)、[PR-01](../../intents/02-principles.md#pr-01)、[KD-62](../../intents/03-decisions-and-stack.md#kd-62) |
| FEV-R13 | 每張照片**必須**能追溯：內業版 → 現場版 → `Evidence` → Task 項目明細與 Snapshot 修訂 → 查驗單 → Project，並記錄拍照者（上傳者的身分快照：姓名與單位，寫入當下保存；既有快照中的歷史身分欄位原樣保留，新寫入不以內外部旗標分類或授權，日後人員資料變更不影響；上傳者是內建系統帳號時快照如實記錄沒有姓名，但標示的檢驗人員與現場、內業回應 `uploaded_by.name_zh` 的顯示名稱一律為「系統管理員」，後端以標示上的上傳者判斷：沒有更正取代時是建立者（`created_by`），更正取代後是最近一次更正的操作者（讀更正紀錄，`created_by` 的權限語意不變），其帳號為 `is_system` 就顯示「系統管理員」，否則取標示來源的姓名；舊來源缺姓名但上傳者是系統帳號時，內業編修器與編修重新合成也補同一個文字（只補回傳值與合成輸入，不改寫保存的來源、不自動重畫既有檔案），前端上傳預覽以 `GET /me` 的 `is_system` 判斷，兩邊同一規則，預覽與保存一致）、上傳時間（伺服器時間）、拍攝時間（手機提供、用戶端回報，得為空，**不一定可信**，見 [FEV-Q16](#fev-q16)）。照片只經需要登入的 API 串流，**不得**提供公開網址；現場任務端點只提供現場版；一般專案照片讀取 API 依 FEV-R12 讓專案查閱人員以上讀取有效照片的兩個版本。已刪除與已作廢照片的單張詳情與圖片（含標示）限專案查核人員以上；現場端點對這些照片一律回 404。現場端點回傳 `item_id`、`point_ids` 是對 [FUI-R08](../field-ui/spec.md#需求) 與 SHT 的 Field 詳情「不回傳其他關聯 ID」的延伸，僅限本規格的照片端點，畫面不顯示，已在 `field-ui` FUI-R08 宣告；T0 僅核對既有責任，不重做此宣告。 | 必須／不得 | [PR-07](../../intents/02-principles.md#pr-07)、[PR-02](../../intents/02-principles.md#pr-02)、[PR-08](../../intents/02-principles.md#pr-08)、[KD-51](../../intents/03-decisions-and-stack.md#kd-51)、[#1071 固定角色與管理權](https://github.com/speko-tw/inspect-flow/issues/1071)；既有身分快照歷史不得改寫，後續隔離屬 [#550](https://github.com/speko-tw/inspect-flow/issues/550)；API 形式為規格設計 |
| FEV-R14 | 照片刪除、註記與對應修改、內業版編修**必須**各寫稽核事件，與資料變更同一交易寫入，事件代碼與欄位登記到 `audit-log` 事件目錄。`evidence.photo_deleted`、`evidence.office_version_edited` 標為「每次都寫」（ALG-R16；同參數重送仍是一次操作）；`evidence.photo_updated` 只記有變動的欄位，無變動不寫（ALG-R09）。圖層實際變動另寫 `evidence.layer_updated`，完整前後值、操作者與時間依 R24；無變動不寫圖層事件。四者都**必須**填 `AuditLog.project_id`（ALG-R24）。 | 必須 | [KD-62](../../intents/03-decisions-and-stack.md#kd-62)、[PR-08](../../intents/02-principles.md#pr-08)、[ALG-R07](../audit-log/spec.md)、ALG-R09、ALG-R16、ALG-R24（同在 [audit-log](../audit-log/spec.md)）；事件代碼、欄位與標註為規格設計 |
| FEV-R15 | 現場拍照與編修畫面**必須**可在 360px、390px、768px 寬度以觸控完成，主要觸控目標至少 44×44 CSS px，內容不需水平捲動；**不得**顯示資料庫 ID、儲存鍵、雜湊、metadata 等技術資訊；並遵守 PR-19：新增與修改分開入口、對應項次這類有依賴的輸入先列出可選項再讓使用者選、必填標示且錯誤顯示在欄位旁並聚焦、刪除與捨棄上傳等破壞性操作先說明對象與後果再於頁內確認（照片刪除入口在照片修改頁底部的「危險操作」區，為外框紅觸發鈕，不放在清單列內；確認鈕為實心紅、預設焦點在取消；依 UDS-R26 危險操作矩陣）、離開有未儲存編修的畫面前提示、全部功能有鍵盤操作路徑。 手機現場編修與確認步驟的主要操作列固定於畫面底部並保留安全區（依 UDS-R24：文流內 sticky）。 | 必須／不得 | [PR-10](../../intents/02-principles.md#pr-10)、[PR-19](../../intents/02-principles.md#pr-19)、[FUI-R08](../field-ui/spec.md#需求)；畫面細節為規格設計，實作前須經原型關卡 |
| FEV-R16 | 內業照片頁**必須**依查核項目呈現照片（總覽在前），顯示現場版與內業版、註記、拍照者、時間與「舊結果（標準已變更）」「已刪除」標示，可依作廢與刪除狀態篩選；具該專案工程師以上角色者可編修內業版（旋轉、裁切、拉直、亮度、重設與圖層）並於頁內確認後套用，套用前說明「直接更新內業版、現場版不變、不保留舊內業版」；不得提供對比調整或標註。畫面同樣遵守 FEV-R15 的 PR-19 要求與 360px、觸控、鍵盤。 | 必須／不得 | [KD-32](../../intents/03-decisions-and-stack.md#kd-32)、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[KD-64](../../intents/03-decisions-and-stack.md#kd-64)、[PR-19](../../intents/02-principles.md#pr-19)；畫面細節為規格設計，實作前須經原型關卡 |
| FEV-R17 | 照片檔案**必須**經 `Storage` 抽象介面（`save`／`open`／`delete`）存取，第一版實作為本機持久化目錄；儲存位置、單檔大小上限、解碼像素上限由設定檔提供並記入 `.env.example`；服務層不得直接拼接檔案路徑。內業編修寫入新儲存鍵後才更新記錄並刪除舊檔，失敗時舊內業版保持不變。 | 必須／不得 | [PR-02](../../intents/02-principles.md#pr-02)、[PR-03](../../intents/02-principles.md#pr-03)、[KD-63](../../intents/03-decisions-and-stack.md#kd-63)、[照片儲存卡片](../../intents/03-decisions-and-stack.md#stack-photo-storage)；設定名稱與新舊檔切換順序為規格設計 |
| FEV-R18 | 系統**應**記錄編修參數供日後稽核：內業版保存後端實際套用的參數；現場版保存前端回報的編修摘要（旋轉、亮度，得為空，僅供稽核、後端無法驗證）；內業版**必須**保存實際套用的工程標示規則摘要（含欄位／字型／規則版本、時區及 `render_state`／`effective_size`／`base_size`；圖層關閉或暫未合成時仍記錄結果，不用空值混淆）。本規格只記錄，不決定報告是否標示「照片已調整」。 | 應／必須 | [OQ-19](../../intents/05-open-questions.md#oq-19) 目前暫定（內部至少記錄 operations、`created_by`、`created_at`、hash）；欄位為規格設計 |
| FEV-R19 | 查驗單「已完成」狀態標籤**必須**在現場單頁、現場清單的「已完成」區與內業單頁一致使用綠色成功樣式（`badge-success`）。「已完成」區（不限天數、可展開）的清單契約由 [FUI-R05](../field-ui/spec.md#需求) 定義（負責人裁定 [FEV-Q14](#fev-q14)，由本規格的 PR 同步修改 `field-ui`）。 | 必須 | v0.3.1 走查補充（[#105 留言](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6074723784)）、[負責人裁定（2026-10-10，第 6 題）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6094452625)、[負責人直接指示（2026-10-10）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135)；v0.3.1 現場還不能填結果，測不到已完成狀態，故列入本規格驗收 |
| FEV-R20 | 內業在檢查表修改儲存時，若有受影響的未完成查驗單且已有結果或有效照片，說明文字**必須**以白話寫出舊結果與照片如何保留（保留可查、標示「舊結果（標準已變更）」、需補查）；已完成的單明說不動；尚無結果與照片時維持「這張單尚未填寫結果，直接改用新標準」。「已有結果」把有效照片納入（[FEV-Q6](#fev-q6)，已裁定）。 | 必須 | v0.3.1 走查補充（[#105 留言](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6074723784)）、[KD-55](../../intents/03-decisions-and-stack.md#kd-55)、TPL-R37、[負責人裁定（2026-10-10，第 2 題）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6094452625)、[負責人直接指示（2026-10-10）](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135) |
| FEV-R21 | 上傳與 KD-55 作廢並行時不得留下有效照片指到舊需求：上傳交易**必須**鎖定 Task 項目明細，並重新驗證 `item_id` 的目前快照修訂與 `point_ids`；作廢交易**必須**鎖定同一筆明細。需求已在上傳過程中改變時，上傳回 409 `evidence.requirement_changed`，不留記錄與檔案，現場重新整理後再拍。 | 必須 | [KD-55](../../intents/03-decisions-and-stack.md#kd-55)、[PR-04](../../intents/02-principles.md#pr-04)；鎖定與重驗方式為規格設計 |
| FEV-R22 | 每張照片**必須**另存圖層開關、角落、正規化偏移、大小、樣式、五欄來源及三欄覆寫；預設開啟、左下。FIELD **必須**保持乾淨；OFFICE **必須**在生成／重產時依保存的圖層設定合成，關閉時**不得**加標示。OFFICE 版本檔**必須**就是下載與報告使用的影像；讀取時**不得**另外合成圖層，亦**不得**新增第三張永久圖片。圖層**必須**疊在照片內、不延伸畫布，三種樣式、短邊比例、[檢查項目文字](#label-check-items)及每格最多兩行依下節。所有自動產生內業版的路徑**必須**沿用下方[通用容納規則](#automatic-office-layer-fit)：尺寸不足改試小尺寸，仍放不下則保存兩版與圖層設定、OFFICE 暫不合成，**不得**因此擋住合法上傳、更正取代、改善上傳、未主動修改圖層的影像編修／重設或維運重產。內業主動送出相對保存設定有變動的新 `layer`，且合法圖層放不下時，**必須**回 422 `evidence.invalid_layer`。檢驗人員／時間**必須**由系統來源固定，**不得**接受覆寫；五欄、字型、缺字、時區及來源分支依下節，報告引用照片不得刪除或替換現場版；在既有權限與任務狀態限制下得整理內業版，報告引用本身不阻擋；已核發版本內容由報告檔與快照固定（協調者整理，非負責人裁定，依據 [#95 留言](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)）；作廢、刪除、取消與封存限制不變。內業清單、詳情與編修器顯示的檢驗時間**必須**採 API 提供的有效 `label_timezone`：新資料使用該照片 OFFICE 版保存的 `label_rule.timezone`，舊資料缺少時區時沿用有效部署設定；保存值或部署設定無效時使用 `Asia/Taipei`。瀏覽器無法使用指定及備援時區時，時間顯示得降級採執行環境預設時區，並省略時區尾綴，以避免中斷操作。畫面文字須標明實際採用時區；畫布預覽與影像像素只呈現轉換後的時間值，不加時區尾綴。OFFICE 下載檔名中的時間**必須**與 API 提供的上傳時間一致，使用 `labels.uploaded_at` 並依 API 回傳的有效 `label_timezone` 轉換；此規則不隨工程標示的時間來源改變。保存時區缺值時，由 API 沿用部署設定，檔名時間依相同有效時區轉換；檔名既有格式不變（#863、#848 規格澄清，非負責人裁定）。 | 必須／不得 | [KD-34](../../intents/03-decisions-and-stack.md#kd-34)、[KD-61](../../intents/03-decisions-and-stack.md#kd-61)、[KD-64](../../intents/03-decisions-and-stack.md#kd-64)、[#588 最終修正裁定](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6231300749)、[承攬／監造同欄](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6227875723)；範圍變更（負責人裁定，#795）；[圖層裁定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540663667)、[現場簡化](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540746073)、[本輪審查決定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6541659296) |
| FEV-R23 | 現場編修器**必須**僅提供圖層開關與四角位置選擇，預設開啟、左下；**不得**提供拖曳微調、大小、樣式與文字覆寫。五欄完整內容**必須**唯讀，上傳前時間**必須**顯示「上傳後以伺服器時間填入」。現場編修畫面中**必須**即時預覽圖層，現場清單縮圖亦**必須**顯示圖層預覽；兩者由乾淨 FIELD／待上傳照片與圖層資料在前端合成，**不得**取得 OFFICE 實檔、放寬 FEV-R12／R13 讀取權限或落地第三張圖片，亦**不得**因預覽放不下圖層而阻擋合法照片上傳。 | 必須／不得 | 範圍變更（負責人裁定，#795）；[圖層裁定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540663667)、[現場簡化](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540746073)、[本輪審查決定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6541659296) |
| FEV-R24 | 具該專案工程師以上角色的內業**得**修改圖層顯示設定及工程名稱、檢驗項目、檢驗位置三欄覆寫；**不得**修改檢驗人員／時間或原來源快照，覆寫**必須**另存。每次實際圖層修改**必須**寫 `evidence.layer_updated`，含操作者、UTC 伺服器時間、完整改前／改後及 `project_id`，並與資料及 OFFICE 重產同交易成功或回滾；無變動**不得**新增圖層事件，既有 `office_version_edited` 每次套用仍**必須**照寫。照片詳情 API **必須**向具該專案查核人員以上角色的人回傳此照片的圖層修改歷程；專案查閱人員仍可讀目前有效照片與目前圖層設定，但不因該讀取權取得更正歷程，供畫面顯示誰／何時／改前→改後，**不得**限 Admin 或洩漏其他專案／照片事件；這是照片詳情的一部分，不改 ALG-R22 的 Admin 全域稽核查詢權限。 | 必須／得／不得 | 範圍變更（負責人裁定，#795）；[#1071 固定角色與管理權](https://github.com/speko-tw/inspect-flow/issues/1071)；[圖層裁定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540663667)、[現場簡化](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540746073)、[本輪審查決定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6541659296) |
| FEV-R25 | 內業編修器**必須**提供底部分頁「裁切／調整／圖層」、左上取消／右上確認且按鈕至少 44px（右上單獨的「確認」是 UDS-R25 例外詞表列明的專用版型用詞例外，依 UDS-R25）。裁切**必須**提供八個角／邊、雙指縮放與拖移、原始／自由／1:1／4:3／16:9、比例鎖、90° 旋轉、±15° 拉直、重設影像與復原一步；調整**必須**只含亮度 −100～+100，倍率依下方介面契約。長按照片或比較按鈕**必須**顯示編修前、放開返回；每種拖曳**必須**有鍵盤替代。後端**必須**依固定角度單位、插值、取整及處理順序重產，在相同版本環境得到逐位元相同的輸出；前端預覽允許視覺差異，**不得**作為後端重現驗收依據。復原、比較與預覽縮放／平移**不得**建立圖片版本；現場精細工具依 FEV-R02 限制。此為**專用版型例外**：不套用 UDS-R24 的底部操作列與桌機按鈕列靠右規則，左上取消／右上確認、底部分頁維持不變。 | 必須／不得 | 範圍變更（負責人裁定，#795）；[圖層裁定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540663667)、[現場簡化](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540746073)、[本輪審查決定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6541659296) |
| FEV-R26 | 現場**必須**提供相機與相簿兩個入口，上傳 `capture_source` **必須**為 `camera` 或 `library` 且必填，記錄使用的入口而非保證真實拍攝行為；相機擷取只是提示，**不得**視為防弊機制。前端**必須**在壓縮前讀原檔 EXIF `DateTimeOriginal` 作為既有 `captured_at`，轉 UTC；讀不到或解析失敗為空，**不得**用本次時間補造。時區解析依 D22。首次上傳、更正取代與改善上傳**必須**一樣帶 `capture_source`、`captured_at`，各自記錄該次新 FIELD 的入口與拍攝時間，不沿用被取代照片的值。EXIF 與原檔仍**不得**保存；後端**必須**保存來源與時間、將來源列入冪等指紋。 | 必須／不得 | [負責人照片來源裁定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6542925874)；時區解析與資料細節為規格設計 |
| FEV-R27 | 內業清單與詳情**必須**回傳衍生 `is_non_realtime_capture`：來源為 library、captured_at 為空、或與該次上傳的伺服器時間的絕對差超過 10 分鐘，任一成立為真；首次、更正取代與改善上傳均以各自該次上傳的伺服器時間比較。相簿來源顯示「相簿匯入」，其餘真值顯示「非即時拍攝」；現場視圖**不得**回傳此衍生欄位或顯示標示。來源／缺少拍攝時間／時間差**不得**阻擋合法上傳，也**不得**改變標示板檢驗時間的來源規則（優先拍攝時間、缺少時取伺服器上傳時間並標明，見 FEV-Q16；#1151）；10 分鐘為試用後可調的設計值。 | 必須／不得 | [負責人照片來源裁定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6542925874)；精確門檻與 badge 呈現為規格設計，見 D22 |

### 工程標示內容與版面（#588）

欄位與用詞依[負責人修正裁定](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6231300749)；[承攬／監造同欄](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6227875723)不變。下列精確取值、缺值、格式與版面屬**規格設計（非負責人另行裁定）**；**原型給負責人看後可調**。這是內業版照片標示，不是工程告示牌，也不決定正式報表版面。

| 標示欄位 | 資料來源（上傳被接受時） | 缺值顯示 |
|---|---|---|
| 工程名稱 | Evidence 所屬 Project 的 `name`，不取代號、分類或公司名稱 | `未記錄` |
| 檢驗項目 | 照片所屬查驗單的分項名稱 `name`（上傳時取值，不取範本庫或檢查表的即時名稱），後接照片連到的檢查項目，文字依[檢查項目文字](#label-check-items)。完成後更正分項名稱時，已合成的照片上的字不重畫，已核發報告不變（SHT-R46） | `未記錄` |
| 檢驗位置 | 該 Task 的分區名稱與補充 `location_text`；兩者皆有時以 `／` 串接，只一者有值時只印該值 | `未填寫`（兩者皆空） |
| 檢驗人員 | FEV-R13 上傳者身分快照中的姓名，不取目前 User 名稱、不把公司或代登實際檢查人誤印為上傳者；上傳者是內建系統帳號（`is_system`，依 DOM-R50 沒有姓名也不能設定）時固定印「系統管理員」，不印 `admin` 帳號名稱（負責人指示，[#946](https://github.com/speko-tw/inspect-flow/issues/946)） | `未記錄`（只留給真的缺姓名資料的情況，系統帳號不適用） |
| 檢驗時間 | 有 `captured_at` 時以拍攝時間為準，否則使用伺服器上傳時間（`labels.uploaded_at`），OFFICE 影像與內業介面依 API 有效時區轉換；新資料取該照片保存的 `label_rule.timezone`，舊資料缺值採有效部署設定，無效保存值或部署設定回退 `Asia/Taipei`。畫布欄名隨來源顯示「拍攝時間」或「上傳時間」。西元格式 `YYYY/MM/DD HH:mm`、24 小時制、不四捨五入秒數；API／資料庫仍沿用 UTC | `未記錄`（只可能是缺少來源的舊資料，不以重產時間補造） |

<a id="label-check-items"></a>

- **檢查項目文字**（加印檢查項目為範圍變更（負責人指示，[#1269](https://github.com/speko-tw/inspect-flow/issues/1269)）；取值與省略方式為規格設計）：
  - 上傳時與五欄來源一起固定照片連到的檢查項目序號與名稱（`label_source.points`），名稱取 `item_id` 目前快照。
  - 一個：`分項名稱／檢查項目名稱`；名稱空白時印 `檢查項目 N`（N 為序號）。
  - 多個：`分項名稱／檢查項目 1、3、5`（依序號）。
  - 整體照片只印分項名稱。
  - 本規則之前上傳的舊照片沒有保存 `points`，一律視為空清單。已合成的內業版不自動重算；之後由內業重新編修或以維運指令重產時，會換成新的字級、列高與底色，文字沿用原保存值（不補檢查項目，也不改寫「檢驗項目」的原值）。
  - 併成一行放得下就印一行，否則分項名稱與檢查項目各占一行，分項名稱與單一檢查項目名稱超出時各自以「…」結尾。多個編號放不下時依完整編號逐個減少並接「 等N項」（N 為總數）；連一個完整編號加總數都放不下時改印 `檢查項目 共N項`，仍放不下只印 `共N項`；名稱空白且 `檢查項目 N` 放不下時只印 N。任何情況都不把編號切半。沒有檢查項目時分項名稱最多換兩行。
  - 上傳後改名、改照片連到的檢查項目或修改檢查表，不重畫也不改寫來源；只有「取代現場版」依取代當下重新固定。需要更正時由內業覆寫「檢驗項目」。
  - 名稱中的換行改成空白。
- 上述五個來源值（時間保留 UTC 原值）與檢查項目以 `Evidence.label_source` metadata 在接受該次現場版上傳的同一交易固定，與 FIELD／OFFICE 兩版及圖層資料一起成功或回滾；內業編修、維運重產讀此來源與另存覆寫，不回查日後改名的專案、分區、人員或範本。舊資料無來源時依各欄缺值規則，不推測歷史值。實際套用的時區納入標示規則摘要，時區設定改變視同規則變更。這是標示來源快照，不增加第三張圖片或照片版本；下列完成後更正取代則建立新照片來源，不能誤用舊上傳者／時間。
- 完成後「取代現場版」（[CMV-R11](../completion-validation/spec.md#需求)）：更正上傳時重新固定五欄來源，檢驗人員取**更正上傳者的身分快照**，檢驗時間取**該次伺服器時間**，不沿用原上傳者／時間；工程、項目與位置依同一所屬任務及項目取值，任務關聯不變；檢查項目依照片目前保留的對應與其快照修訂重新固定。**必須沿用更正前的 `label_layer` 顯示設定與三欄覆寫**，不得默默重設或清除；覆寫不改寫新 `label_source`。內業詳情若仍有有效覆寫（含明確空字串，未列出／已移除鍵除外），必須顯示「有內業覆寫」，方便確認是否仍適用。新來源、沿用設定與兩版重產依[通用容納規則](#automatic-office-layer-fit)處理合法圖層放不下的情況，同交易成功或回滾；後續一般編修／維運重產固定使用新來源及保存覆寫，不放寬 CMV-R11 的報告引用或完成後限制。
- 改善照片（[CMV-R13](../completion-validation/spec.md#需求)）：由改善照片的 `result_id` 取得目前有效的不符合結果，再以該結果的 `task_inspection_item_id` 與 `snapshot_revision` 定位其項目需求快照；工程名稱取該結果所屬 Task 的 Project，檢驗項目取該結果所屬查驗單的分項名稱 `name`，並附印該缺失的那一個檢查項目（取結果的快照修訂），檢驗位置取同一查驗單的位置／補充 `location_text`，依五欄表的格式組合。改善上傳端點帶 `point_id` 並依 CMV-R13 綁定有效結果；照片不另建項次覆蓋對應，不代表缺少結果的項目關聯。不得因照片未直接填項目識別而省略檢查項目；缺少有效結果關聯不屬於合法改善照片上傳，不補造標示。檢驗人員及時間取該次改善照片上傳者身分快照與伺服器時間；同交易固定來源；OFFICE 依[通用容納規則](#automatic-office-layer-fit)處理，不因合法圖層放不下而拒絕改善上傳。這是來源規格設計，改善照片仍不計入項次覆蓋、不另加檢驗現況欄。
- **圖層設定契約**（精確比例為規格設計，原型給負責人看後可調）：`label_layer` 保存 `enabled`（預設 true）、`corner`（`bottom_left` 預設，另有 `bottom_right`／`top_left`／`top_right`）、`offset_x`／`offset_y`（照片寬／高的正規化偏移，−1～1，預設 0）、`size`（`small`／`medium` 預設／`large`）、`style`（`dark` 預設／`outline`／`paper`）、`border`（boolean，預設 true）、`overrides`（只允許 `project_name`／`item_name`／`inspection_location`，值為字串，含明確空字串；回復來源時移除該鍵）。五欄完整來源保留在 `label_source`，覆寫不改原快照；兩個鎖定欄位永遠由來源解析，不接受用戶端覆寫。
- 以編修後照片短邊 S 計算圖層寬度：小／中／大為 0.60／0.78／0.96 × S，且限於照片內；字級為 `max(14, round(0.034 × S × m))`，m 為 0.9／1／1.2；邊距 `max(2, round(0.02 × S))`，儲存格內距 `max(2, round(0.006 × S))`，左欄占 25%，行高 1.2 倍（無條件進位），其餘正數四捨五入。每格最多兩行，超出以「…」結尾，完整內容在資料及編修畫面保留。每列高度依該列實際行數決定，不固定保留兩行；照片能否容納標示仍以五列各兩行估算，與內容無關。圖層疊在照片內，不延伸畫布或增加輸出尺寸；角落加偏移後將整塊限制於照片邊界。合法設定仍無法在照片內滿足 14px 與版面限制時，依下列通用容納與主動修改圖層分支處理，不縮到不可讀。
- **遮擋面積的限制**：框高隨內容行數增加，沒有固定上限。以 2560×1920、中尺寸、深底實算：五欄各一行約 16.3%，「檢驗項目」兩行約 18.7%（改版前不論內容固定約 19.9%）。工程名稱、檢驗項目、檢驗位置都換成兩行時約 23.4%，再加上檢驗人員兩行約 25.8%，會高於改版前；遮到查核重點時由內業調整角落、改小尺寸或關閉圖層。
<a id="automatic-office-layer-fit"></a>

- **自動產生內業版的通用容納規則**：適用首次上傳、更正取代、改善照片上傳、內業僅編修／重設影像（省略 `layer` 或未改動圖層設定）及維運重新產生。同一 FIELD 的影像編修／重設與維運先用保存的合成尺寸基準；新 FIELD（首次、改善上傳或更正取代）先用保存的 `label_layer.size`，首次／改善上傳未另設大小時採預設大小，合法圖層放不下時改試「小」；仍放不下也必須保存 FIELD、OFFICE 與原圖層設定，OFFICE 暫不合成，操作成功，不得因此回幾何錯誤或中止流程。圖層關閉時仍保存兩版且不合成。此規則只處理合法圖層的容納不足，既有權限、照片／查驗單／專案鎖定、資料驗證與交易失敗處理不變。
- **實際尺寸與可重現基準**：`label_layer` 保留原要求；OFFICE 既有 `label_rule` 摘要保存 `render_state`（`applied`／`fallback_small`／`omitted_too_small`／`disabled`）、`effective_size`（實際小中大，未合成為 `null`；實際為 small 而要求大小較大時，即使直接沿用 small 基準仍記 `fallback_small`）及 `base_size`（本 FIELD 與當前圖層設定的穩定合成尺寸基準）。新 FIELD 初版產生後，以實際採用大小初始化 `base_size`；仍放不下時以 `small` 為基準，關閉時以要求大小為基準。所以上傳時 `effective_size=small`，後續省略 `layer` 就從 small 開始，不回到原請求的 medium。僅編修影像而發生的暫時退讓／省略只改實際結果，不改此基準；重設影像在來源、圖層與規則不變時能還原初版相同像素與雜湊。內業主動修改圖層成功時才依該次明示大小更新基準；更正取代是新的 FIELD，與首次上傳相同，從保存的 `label_layer.size` 起算，放不下才退 small；依該次實際結果更新 `base_size`，不得沿用舊照片的尺寸基準。缺少基準的舊資料先取已知有效尺寸，否則依保存設定走通用規則後記錄，不補造歷史初版結果。這些欄位沿用既有 JSON，不新增圖片或 T1 migration。
- **提示與內業主動修改圖層的錯誤分支**：所有通用容納路徑的 `omitted_too_small` 均在內業詳情顯示「照片太小，標示未合成」；`fallback_small` 顯示實際以小尺寸合成。內業主動送出新的完整 `layer` 設定（正規化後相對保存設定有變動）時才不自動改大小；圖層啟用且各欄型別、列舉、數值範圍均合法，但幾何放不下，才回 422 `evidence.invalid_layer` 並保留原設定與兩版，提示改用小尺寸、放大裁切範圍或關閉圖層。未知鍵、型別錯誤、非法列舉或圖層數值超界一律為 `request.validation_failed`，不是幾何錯誤；此分界適用所有寫入。合法圖層在自動路徑放不下不得使用 `evidence.invalid_layer`。
- 外框（負責人直接指示的範圍變更，#837）：三種樣式均可切換 `border`，預設有外框；白底黑字配黑框，深色底與白字描邊配白框，粗細沿用樣式固定線寬。關閉只移除外緣，不移除儲存格分隔線。現場沿用預設，不增加樣式控制；內業預覽與保存輸出一致。舊照片設定由 migration 回填 true，不改寫歷史圖片或稽核快照；歷程缺少此鍵表示原預設有外框。
- 樣式：`dark` 半透明深底白字；`outline` 透明底白字加黑色描邊；`paper` 白底黑字。預設深底 alpha 0.57（不得低於 0.54，否則淺色背景上白字對比低於 4.5:1）、線寬 1px、描邊 3px 為規格設計；以淺／深照片驗證可讀性。使用者關閉是每張照片的資料狀態，不限相容／測試用途。維運規則更新沿用每張的開關、位置、大小、樣式與覆寫，不自動重新開啟圖層。
- 文字覆寫可空白（依原缺值規則顯示），`null`／移除覆寫回到來源；每欄上限 1000 字元，完整值不因影像省略而截斷。人員與時間不可在任何寫入端點修改。更正取代與改善照片仍依上述來源分支重新固定五欄，再套用圖層；普通內業更正前三欄只改覆寫。稽核與讀取的五欄具名為 `project_name`、`item_title`、`location`、`uploader_name`、`uploaded_at`；照片讀取回應另帶唯讀的 `labels.points`（檢查項目序號與名稱），稽核快照仍只記五欄；`item_name` 覆寫取代整格，覆寫後（含空字串）不再附檢查項目；三個覆寫鍵依序對應前三欄，姓名／時間仍取來源。`uploaded_at` 保留 API-R09 UTC 原值；影像合成與所有時間文字顯示均轉為有效時區的到分鐘值。OFFICE 使用照片保存規則，舊規則缺時區沿用部署設定；無效設定回退 `Asia/Taipei`。畫布預覽與影像像素不附時區文字，內業介面其他時間資訊標明有效時區。
- 字型固定為隨後端打包的 Noto Sans TC（上游繁中區域版）Regular，附上游授權；字型版本與繪製套件在實作時固定並寫入規則摘要。不得以作業系統 fallback 偷換字型；字型缺少字形時，以替代符號 `?`（U+003F）繪製該字，並寫應用程式 WARNING 警示紀錄，至少含 Evidence ID、字型版本及缺字 Unicode 碼位（例如 U+0378），不記整段人名或內容。**不得因缺字讓上傳失敗**；圖片與交易照常完成。替代符號、碼位記錄與不阻斷理由為規格設計：標示字型涵蓋不足不能阻擋現場保存證據；警示供後續補齊字型，不新增業務稽核事件。字型分發來源見[上游專案](https://github.com/notofonts/noto-cjk)，規格不在本單加入字型檔。
- 圖層永遠在影像編修後最後合成，不被裁切工具直接切掉；關閉只影響合成，不刪五欄資料。不加檢驗現況、實測值或公司名稱；檢查項目依上節附印。圖層可能遮住照片，位置／大小供內業調整；不再承諾「不遮照片」。

### 內業選取與下載

內業下載檔名（FEV-R16、#863 規格澄清）：清單與大圖檢視以 `<工程名稱>_<分項名稱>_項次<序號，如1或1+2>_<檢驗時間YYYYMMDD-HHmm>_<照片UUID前8碼>_<內業版或現場版>.jpg` 命名，直接下載保存版本。名稱取照片回應的 `labels.project_name`、`labels.item_title`；缺值分別用「未記錄工程」、「未記錄項目」。內業清單／詳情讀取回應的 schema 新增必填 `point_sequences: integer[]`，後端依每張照片的項目、`snapshot_revision` 與 `point_ids`，批次查詢保存快照的項次序號並依數值排序；不得取目前快照、UUID 順序或清單順序推測。總覽用「總覽」，無對應用「未對應項次」，有識別但序號無法追溯時用「項次未記錄」；現場回應不增加此內業欄位。檔名時間取工程標示使用的 `labels.uploaded_at`，以 API 回傳的有效 `label_timezone` 轉換；不使用裝置 `captured_at`。時間來源缺值或無效時，時間段為「未記錄」；不以重產時間補值。保存時區缺值時 API 沿用有效部署設定，保存值或部署設定無效時回退 `Asia/Taipei`；檔名格式維持不變（#863、#848 規格澄清，非負責人裁定）。各段正規化為 NFC，替換 `/ \ : * ? " < > |`、控制與格式字元為 `-`，收整空白並去除首尾點號及空格。工程／項目各限 48、項次段限 64 UTF-8 bytes，保留完整 Unicode 碼點；過長的多項次段保留完整前綴序號並加「等N項」，不截斷單個數字；含時間、短碼、版本與副檔名合計不超過 240 bytes。不加入完整內部識別、人員、位置或儲存路徑。

內業選取提示（FEV-R23、#855 規格澄清）：圖層可拖曳及鍵盤焦點的選取框與實際標示外框保留間距；三種樣式在選取中切換外框仍須可辨，選取提示不寫入保存影像。

## 資料

`Evidence` 的欄位與關聯由本規格定義；`domain-model` 裡的 `Evidence`、`Evidence Variant` 草稿條目待後續同步（見[待釐清](#待釐清)）。共通 UUID 主鍵與建立／修改紀錄沿用 `database-foundation`。以下欄位表示、約束與索引為**規格設計（非負責人裁定）**，原有欄位精確型別由 T1 設計並以 migration 驗收；新增 label_layer 由 T2 設計與 migration 驗收，型別只用 SQLAlchemy 內建型別。

| 實體 | 重點欄位與規則 |
|---|---|
| `Evidence`（資料表 `evidence`） | `project_id`、`task_id`、`task_inspection_item_id`（所屬查核項目，總覽與佐證照片都有）、`is_overview`、`caption`（可空，500 字元內）、`snapshot_revision`（拍攝時的需求快照修訂）、`upload_key`（冪等鍵 UUID，與 `task_id` 組成唯一約束）、`capture_source`（camera／library；新上傳必填，舊資料未記錄為空，不推定 camera）、`captured_at`（用戶端回報，可空）、上傳者與上傳時間（沿用建立者與建立時間）、上傳者身分快照（姓名、單位，寫入當下保存；歷史欄位原樣保留且不作授權條件，不為新資料新增內外部旗標；後續身分快照延伸由 [#550](https://github.com/speko-tw/inspect-flow/issues/550) 另定）、`deleted_at`／`deleted_by`、`voided_at`／`void_reason`（目前只有 `STANDARD_CHANGED`）。另有 `label_source` metadata，固定 FEV-R22 該次上傳的五個標示來源值，時間保存 UTC 原值；CMV-R11 更正取代時同交易更新為新來源，其他重產不回查即時名稱。T2 migration 新增 `capture_source` 與 `label_layer` JSON（設定與三欄覆寫）；既有照片回填預設開啟／左下／零偏移／中／深底／空覆寫，不改寫既有來源，維運重產才更新像素；五欄原始來源仍由 T1 的 `label_source` 保存，不修改 T1。沒有任何存放圖片位元組的欄位。 |
| `Evidence Variant`（資料表 `evidence_variants`） | 每張照片剛好兩列，`variant_type` 為 `FIELD` 或 `OFFICE`，`(evidence_id, variant_type)` 唯一。欄位：`storage_key`（後端依 UUID 產生）、`content_type`（`image/jpeg`）、`byte_size`、`sha256`、`width`、`height`、`edit_params`（可空；`FIELD` 為前端回報的編修摘要，`OFFICE` 為後端實際套用、相對於現場版的參數）、`OFFICE` 另記最近一次編修者與時間，以及 `label_rule` 工程標示規則摘要（含 `render_state`／`effective_size`／`base_size`，見[通用容納規則](#automatic-office-layer-fit)）；關閉與極小未合成仍保存狀態。舊資料沒有摘要時回 `null`，不推測是否已合成。內業清單、詳情與編修後的回應裡，兩版的 `edit_params` 是選填欄位：只有工程師以上（`evidence.manage`）與 Admin 會收到，查核與查閱人員的回應不含這個欄位（現場端點本來就不回兩版資料）。 |
| 照片與項次對應（資料表 `evidence_point_links`） | `evidence_id` 與項次穩定識別 `source_point_id`；非總覽照片至少一列，總覽照片沒有列。對應的項次必須屬於 `task_inspection_item_id` 的目前快照。專案查核項目 PATCH 的點位與實測欄位帶 `id` 以保留身分（[TPL-R38](../template-system/spec.md#sheet-intake)），文字更正與重排後對應不變；選「要」時被刪除的點位隨項目一併作廢。v0.5.2 的 PATCH 已依 #595 保留點位與實測欄位 `id`；本規格沿用此穩定身分，不重做結構編輯契約。T5 只接續照片對應、作廢與覆蓋計算。 |

規則：

- 「總覽」與「至少一個項次」二擇一由 Service 層覆核並以測試驗證；改善照片（[CMV-R13](../completion-validation/spec.md#需求)）不對應項次、也不是總覽，是例外，不計入覆蓋數。
- 覆蓋數只計 `deleted_at` 與 `voided_at` 皆為空的非總覽照片；達標以目前快照中該項次的照片需求 `min_count` 為準。
- 排序：同一查核項目內總覽照片在前，其餘依上傳時間、UUID；清單採 cursor 分頁（[API-R08](../api-conventions/spec.md#需求)）。
- `Storage` 介面與本機實作放在後端獨立模組；儲存鍵以 UUID 組成，不含原始檔名、專案名或使用者輸入。檔案保存位置與資料庫須能配對備份，備份與還原屬 `pilot-deployment`。
- 圖層修改歷程沿用不可變的 `AuditLog` 事件，不新增另一套稽核表。`evidence.layer_updated` 的 `entity_id` 對應照片，`project_id` 對應該照片所屬專案；保存原始設定／覆寫及解析後五欄的前後快照、操作者身分快照與 UTC 時間。照片詳情只回此照片的圖層事件；`has_layer_overrides` 由當下有效覆寫推導，供「有內業覆寫」提示使用，不改 T1 的來源欄位。
- 上傳不保存原始檔名；前端產生的現場版沒有原檔名，EXIF 不保存（見[規格設計清單](#規格設計清單)）。

### 開工門檻比對

依[部分凍結](../README.md#partial-freeze)規則逐項比對[開工門檻](../../intents/05-open-questions.md#gate)內與本規格有關的議題。本規格自己定義 `Evidence`、`Evidence Variant` 與照片對應，不依賴尚未裁定的欄位。

| 議題 | 與本規格的關係 | 結論 |
|---|---|---|
| KD-32 | 原圖建模方式；已裁定不存原圖 | 已裁定，依 [KD-32](../../intents/03-decisions-and-stack.md#kd-32)，資料模型只有兩版 |
| KD-61 | 現場編輯時序、前後端產圖分工、失敗重試 | 已決定，依 [KD-61](../../intents/03-decisions-and-stack.md#kd-61)；同步產生內業版與錯誤碼為規格設計 |
| KD-34 | 核可與報表選圖 | 不設核可已裁定（[KD-34](../../intents/03-decisions-and-stack.md#kd-34)）；缺圖能否出報表仍屬 `report-delivery`；圖片選用依 [KD-72](../../intents/03-decisions-and-stack.md#kd-72)，不影響 `Evidence` 欄位 |
| KD-62 | 刪除與保留 | 已決定，依 [KD-62](../../intents/03-decisions-and-stack.md#kd-62) |
| KD-64 | 對比與標註 | 已決定不做，依 [KD-64](../../intents/03-decisions-and-stack.md#kd-64) |
| KD-63 | 大小、重試、冪等 | 已決定，依 [KD-63](../../intents/03-decisions-and-stack.md#kd-63) |
| OQ-19 | 報告是否標示「照片已調整」 | 未裁定，屬 0.8.x；本規格只記錄編修參數（FEV-R18），不因此阻擋 |
| KD-53 | 佐證類型 | 已裁定 MVP 只收照片（[KD-53](../../intents/03-decisions-and-stack.md#kd-53)） |
| KD-75、G-07 | Report 狀態與快照 | Report 狀態依 KD-75 與 `report-delivery` 定義；G-07 剩餘的草稿快照採納議題不改變 `Evidence` 欄位，只影響報告如何引用照片 |

## 介面

路徑、欄位與錯誤碼為**規格設計（非負責人裁定）**，遵守 [api-conventions](../api-conventions/spec.md)：`/api/v1` 前綴、UUID、檔案上傳用 multipart、其餘用 JSON、cursor 分頁、時間為 UTC ISO 8601、共用錯誤格式。

現場照片清單與詳情屬於 `/tasks/:taskId` 任務詳情；內業照片入口依專案任務頁的權限導覽提供。UI 路徑依 `admin-dashboard` ADM-R50；本節列出的 `/api/v1/...` API 路徑不變。

| 方法 | 路徑 | 用途 | 權限 |
|---|---|---|---|
| POST | `/api/v1/inspection-tasks/{task_id}/photos` | 上傳現場版並同時產生初版內業版；新建回 201，冪等重放回 200 | 該專案查核人員以上；Task `IN_PROGRESS`；狀態及重驗依 FEV-R09、R12 |
| GET | `/api/v1/field/inspection-tasks/{task_id}/evidence` | 現場覆蓋狀態：每個查核項目的總覽張數、每個項次的 `min_count`、覆蓋數、是否達標，以及 `all_points_satisfied` | 該專案查核人員以上；`DRAFT`、不存在或無權限回 404 |
| GET | `/api/v1/field/inspection-tasks/{task_id}/photos` | 現場照片清單（只含有效照片，不含作廢與已刪除）；cursor 分頁，`limit` 預設 50、上限 100；可選 `item_id` | 該專案查核人員以上；只含有效照片，`DRAFT`、不存在或無權限回 404 |
| GET | `/api/v1/inspection-tasks/{task_id}/photos` | 內業照片清單，含作廢與已刪除；可選 `item_id`、`voided`、`deleted` 篩選；cursor 分頁 | 專案查閱人員以上僅列目前有效照片；專案查核人員以上可依原篩選參數讀作廢／已刪除照片，不得透過篩選讓低角色取得歷史 |
| GET | `/api/v1/inspection-tasks/{task_id}/photos/{photo_id}` | 內業單張詳情，含兩版資訊、layer 設定、合成結果、覆寫提示及此照片的圖層修改歷程 | 目前有效照片限專案查閱人員以上；作廢／已刪除照片與 layer_history 限專案查核人員以上；有效照片的查閱者回應不含 layer_history |
| GET | `/api/v1/inspection-tasks/{task_id}/photos/{photo_id}/image` | 串流圖片；`variant=field\|office`（預設 `field`），可選 `max_edge`（長邊像素，範圍 64～4096，超出回 422（欄位驗證錯誤），大於原圖長邊時不放大但仍重新編碼；即時縮放、不落地） | 一般專案圖片 API 的 FIELD／OFFICE：有效照片限專案查閱人員以上，作廢／已刪除照片限專案查核人員以上；現場入口依其獨立門檻；Admin 角色例外，其他守門不變 |
| PATCH | `/api/v1/inspection-tasks/{task_id}/photos/{photo_id}` | 修改註記與對應項次；總覽屬性與所屬項目不可改，要改就刪除重拍 | 拍照者且具該專案查核人員以上角色，或具該專案工程師以上角色；Task `IN_PROGRESS` |
| DELETE | `/api/v1/inspection-tasks/{task_id}/photos/{photo_id}` | 軟刪除 | 同 PATCH 的原上傳者／工程師門檻；Task `IN_PROGRESS`、未作廢、未被核發報告引用 |
| PUT | `/api/v1/inspection-tasks/{task_id}/photos/{photo_id}/office-version` | 內業編修：以相對於現場版的參數重新產生並更新內業版；預設參數等同重設 | 該專案工程師以上；Task `IN_PROGRESS` 或 `COMPLETED`、未作廢、未刪除 |

**影像網址版本**：現場與內業結果照片的縮圖、原尺寸連結及更正前 FIELD 雜湊讀取，帶 `v=<image_version>`，使用上傳／替換回應、現場／內業照片及改善歷程照片投影中的 FIELD 不透明內容版本（由 FIELD SHA-256 加固定用途前綴後另計 SHA-256，不直接揭露原雜湊）；同秒替換成不同位元組仍會改變版本，註記異動不變版，因此網址也更新，避免同文件的瀏覽器影像重用舊解碼內容。內業照片清單、大圖、下載及編修器已有兩版 SHA-256 版本參數，各依所讀 FIELD／OFFICE 的雜湊更新。`v` 僅供前端區分內容版本，後端忽略此額外查詢參數，仍驗證登入、權限、variant 與 max_edge，回傳目前保存版本並維持 `Cache-Control: no-store`；不是歷史版讀取、授權憑證或改變儲存檔案數。舊回應若沒有 `image_version`，僅為相容而退回 `uploaded_at`；不可把此退路當成同秒換圖保證。不得以每次 render 的隨機值取代穩定版本。

**上傳請求**：標頭 `Idempotency-Key`（UUID，必填）。表單欄位：`file`（JPEG 現場版，必填）、`sha256`（`file` 的十六進位 SHA-256，必填）、`item_id`（Task 項目明細識別，必填）、`is_overview`（布林，預設 `false`）、`point_ids`（項次識別，可重複；非總覽至少一個，總覽不得帶）、`caption`（選填）、`capture_source`（camera／library，必填；未知值、型別錯誤或缺少回 422 `request.validation_failed`）、`captured_at`（選填，可空，UTC ISO 8601；格式錯誤回 422 `request.validation_failed`，合法時間不因早晚差距被拒絕，僅依 FEV-R27 標示）、`field_edit`（選填 JSON 字串，只允許 `rotation` 為 0／90／180／270、`brightness` 為 −100～+100；屬前端回報摘要），`layer`（選填 JSON 字串，只允許 `enabled`、`corner`；省略採預設開啟／左下，其餘大小／樣式／偏移用系統預設）。現場上傳帶裁切、比例、拉直、偏移、大小、樣式、文字覆寫或其他未允許的鍵回 422；不得由前端藏控制項代替後端覆核。冪等指紋納入正規化後的現場圖層設定，改開關／角落屬不同請求。現場使用者取得 `item_id`、`point_ids` 的來源是覆蓋狀態端點；畫面不顯示這些識別。

**回應**：現場清單與內業清單、詳情均必須回 `layer`（保存的 `label_layer` 完整顯示設定及三欄覆寫），以及有效 `label_timezone`（現場視圖使用有效部署設定；內業視圖使用該照片 OFFICE `label_rule.timezone` 保存值，舊資料缺值時回退有效部署設定；無效保存值或部署設定回退 `Asia/Taipei`）、`labels`（解析後的五欄完整值）與唯讀 `layer_render`（由 OFFICE 的 `label_rule` 回傳 `render_state`／`effective_size`，舊資料未記錄時為 `null`）；現場編修與縮圖以前端合成，不取得 OFFICE 檔；檢驗標示與內業畫面依照片有效 `label_timezone` 顯示。現場預覽使用壓縮後照片尺寸與後端 `_can_fit` 相同門檻，不依文字長短判斷容納；不足時不畫標示，提示「照片太小，標示不會合成」且不擋上傳。已上傳卡片遵照 `layer_render`，`omitted_too_small` 不畫標示並顯示「照片太小，標示未合成」。現場視圖另含 `id`、`item_id`、`is_overview`、`point_ids`、`caption`、`captured_at`、`uploaded_at`、`uploaded_by: {name_zh, is_me}`、圖片寬高與大小；兩種視圖都保留原始 `capture_source`；內業視圖另含衍生 `is_non_realtime_capture`（現場回應不得含此 key），以及兩版雜湊與編修參數、`voided_at`、`void_reason`、`deleted_at` 及 `has_layer_overrides`。時間均用 API-R09 UTC；任何視圖都不含儲存鍵。`PATCH` 本文為 `{"caption": string|null, "point_ids": UUID[]}`，省略欄位不變；總覽帶非空 `point_ids` 回 422 `evidence.invalid_target`。`GET` 內業清單與詳情回應含依保存快照解析的 `point_sequences`；現場回應不含此欄。`PATCH` 與 `PUT .../office-version` 回更新後照片，具該專案照片讀取權且符合有效／歷史門檻者取得內業視圖及有效 `label_timezone`，但不回 `point_sequences`；下載所需序號由後續清單／詳情讀取取得，現場視圖只回有效部署 `label_timezone`。清單排序：Task 項目明細依 `created_at`、`id`，同項目總覽在前、其餘依上傳時間與 UUID；cursor 含這組鍵。

**照片詳情的圖層修改歷程**：`GET /api/v1/inspection-tasks/{task_id}/photos/{photo_id}` 必須向具該專案查核人員以上角色的人回 `layer_history: {items, next_cursor}`，不要求 Admin。每筆含 `id`（事件 UUID）、`actor: {id, snapshot}`（寫入當下的操作者身分快照）、`occurred_at`（事件 UTC 時間）、`before`／`after`（與事件目錄相同的具名 `layer`／`labels` 完整快照）。只讀同一 Task／照片／專案的 `evidence.layer_updated`，不得由 cursor 洩漏別件；沒有事件回空陣列。隨照片詳情分頁，`layer_history_limit` 預設 50、上限 100，`layer_history_cursor` 沿用共用不透明 cursor，依事件 `created_at`、`id` 降冪。這是照片內容的一部分，供一般專案內業顯示誰／何時／改前→改後，不呼叫或放寬 ALG-R22 的 Admin 全域 `/audit-logs`；讀取不寫事件。T3 提供回傳，T4／T5 完成寫入交易後整合驗收。

**內業編修請求**：影像參數為 `{"rotation": 0|90|180|270, "straighten": -15..15, "crop": {"x","y","width","height"}|null, "brightness": -100..100}`，另帶 `layer`（僅編修／重設影像時應省略，沿用保存設定與保存的 `base_size`，不得改用原請求大小；提供時必填 enabled／corner／offset_x／offset_y／size／style／overrides 並取代整份設定，overrides 未列鍵回到來源）。未知鍵、型別／列舉錯誤、圖層數值超界、修改姓名／時間一律回 422 `request.validation_failed`；只有主動提供相對保存設定有實際變動的新 `layer`，且合法圖層幾何放不下，才回 `evidence.invalid_layer`；省略或相同設定一律走[通用容納規則](#automatic-office-layer-fit)，不得因此回 422。影像數值範圍或裁切不合法回 `evidence.invalid_edit`。

**後端重現契約**：`straighten` 單位是**度**，順時針正值；後端先換算 `a = straighten × π / 180` 弧度。處理順序固定為 90° 旋轉、拉直、裁切、亮度、圖層。90° 旋轉先決定工作框 W／H；拉直採雙線性插值並以 `max(cos(a)+H/W×abs(sin(a)), cos(a)+W/H×abs(sin(a)))` 等比填滿該工作框，維持 W／H、不留空角。`crop` 為拉直後工作框 0～1 正規化範圍；固定取整函數 `Q(t)=floor(t+0.5)`（正數四捨五入），左／上界為 `Q(x×W)`／`Q(y×H)`，右／下界為 `Q((x+width)×W)`／`Q((y+height)×H)`，輸出寬／高為兩界之差；取整後每邊至少 64px，不得超界。亮度輸入 v 維持 −100～+100，倍率為 **`1 + v/200`（0.5～1.5）**，每個 RGB 色值乘倍率後依 Q 取整並限制 0～255，避免端點變成不可回復的全黑。OFFICE 永遠由 FIELD 重產，不反覆編碼舊 OFFICE。

同一 FIELD 位元組、影像參數、來源／覆寫、圖層設定與合成尺寸基準、規則／字型版本與時區，在同一版本影像函式庫及固定 JPEG 編碼選項下，後端重產結果**必須逐位元相同**；不得把本次處理時間等不固定值寫入影像。前端預覽與後端允許視覺差異，前端／原型像素或雜湊不是驗收基準；原型亮度倍率僅為示意，產品以本契約為準。影像參數為預設，且（圖層關閉或依通用容納規則暫不合成）時，OFFICE 複製 FIELD 位元組，仍保存獨立兩版；其他依 D5 編碼。下載與報告直接使用保存的 OFFICE 檔，不在讀取時重新合成；`max_edge` 只縮放該保存影像、不重畫圖層、不落地；帶 `max_edge` 的回應**一律重新編碼**（即使 `max_edge` 不小於原圖長邊、不需縮小），輸出不含保存檔的任何尾端資料，不串流保存檔位元組；不帶 `max_edge` 的原尺寸路徑維持回傳保存版本，位元組不變。

圖層資料更新、OFFICE 新檔切換與稽核同一 DB 交易處理；先寫妥新檔，再提交 DB 指向新鍵，最後清理舊檔。提交前失敗保留原圖層與兩版，新檔直接刪除；已嘗試提交而結果不確定時，必須以新交易確認引用，無法確認則保留候選檔供孤兒盤點。舊檔清理失敗不撤銷已提交的編修，清理可重試，且每次刪除前重新確認無引用；正常清理完成後仍只保存現場版與內業版兩檔。完成後更正現場版的兩檔替換亦同。圖層變動寫 `evidence.layer_updated`，並保留每次套用必寫的 `evidence.office_version_edited`。重設影像只還原旋轉／拉直／裁切／亮度，不清除已存圖層或文字；復原一步、比較與視窗縮放／平移不進 API、不建立影像版本。現場縮圖的前端圖層預覽不改 image API 的 FIELD／OFFICE 權限。

**錯誤**（遵守 [API-R07](../api-conventions/spec.md#需求)；以條列呈現，不另設錯誤碼對照表，錯誤碼的唯一清單是程式內的 `ErrorCode`）：

- 413 `evidence.file_too_large`：超過單檔上限
- 422 `evidence.invalid_image`：上傳不是可解碼的 JPEG，新上傳現場版超過 2560 px 長邊，或上傳／讀取超過目前解碼像素上限，`error.details` 為物件，`error.details.reason` 以 `format`／`pixels`／`decode`／`metadata`／`trailing_data` 區分
- 422 `evidence.sha256_mismatch`：請求雜湊與收到的內容不符（常見於傳輸中斷）
- 422 `evidence.invalid_target`：項目不屬於該 Task、項次不屬於該項目、非總覽未帶項次、總覽帶了項次
- 422 `evidence.invalid_edit`：編修參數超出範圍
- 422 `evidence.invalid_layer`：**僅內業主動送出新的圖層設定**，各欄型別、列舉與數值範圍皆合法，但幾何無法在照片內容納；省略／未改圖層及其他自動容納路徑不得用此碼
- 422 `request.validation_failed`：缺少／非法 `capture_source`（必填 camera／library）、缺少／非法冪等鍵、註記過長、未知鍵、型別或列舉錯誤、非法圖層數值範圍、鎖定欄位或現場不允許的設定鍵；不是圖層幾何錯誤
- 409 `evidence.idempotency_conflict`：同一冪等鍵但請求指紋不同（包含只改了 `capture_source`、註記、項次或 layer），或鍵已被其他使用者使用
- 409 `evidence.requirement_changed`：上傳過程中需求快照已變更（KD-55 重查），項次不再屬於目前快照
- 409 `evidence.photo_deleted`：以已被刪除照片的冪等鍵重放
- 409 `evidence.task_locked`：Task 狀態不允許此動作（見狀態矩陣）
- 409：所屬專案已結案或封存（沿用專案生命週期守門的既有錯誤碼，SHT-R55）
- 409 `evidence.photo_locked`：照片不允許刪除、現場版替換或已作廢照片編修；已核發報告引用照片的刪除／現場版替換之 `error.details.reason` 為 `referenced_by_report`，已作廢、已刪除分別為 `voided`、`deleted`。依權限重新產生內業版供新報告使用不因引用而拒絕；查驗單已完成、已作廢或專案結案封存不用此碼（見檢查順序）
- 403 `permission.denied`：缺少所需專案權限或不是拍照者
- 404 `resource.not_found`：Task 或照片不存在、`DRAFT` 對不具草稿可見權限者隱藏、照片不屬於該 Task

讀取縮圖與原尺寸圖片均先檢查實際 JPEG 格式、目前像素上限與完整解碼；即使上傳後調低設定，兩者也同樣回 422 `evidence.invalid_image`（`error.details.reason` 為 `pixels`）。

儲存檔毀損、截斷、格式異常或磁碟 I/O 錯誤，在回應開始前回 500 `server.internal_error`，沿用共用錯誤格式，並記錄含 evidence id 的 warning log，不含檔案內容或儲存鍵。既有遺失檔案的 404 行為不變。

2560 px 長邊限制只用於新上傳的 FIELD。升級前已保存的大圖，其讀取與內業編修維持原來的解碼像素及狀態檢查，不追溯套用新長邊限制，也不自動縮小既存檔案。

原尺寸檢查成功後仍串流保存的原位元組，不重編碼；若串流開始後才發生 I/O 錯誤，記錄同樣告警並中止串流（HTTP 標頭已送出，無法改為 500）。完整解碼增加 CPU、記憶體與首位元組延遲，以與縮圖共用的並行名額限制資源，且排隊／解碼前已釋放資料庫交易。

<a id="檢查順序"></a>
**檢查順序**（規格設計）：同一請求有多個條件不成立時，後端依下列順序回應第一個不成立者，每個情境只有一個錯誤碼：

1. 未登入 401；缺少專案權限 403（`/field/` 端點依 [FUI-R06](../field-ui/spec.md#需求) 隱藏無權限資源；不具草稿可見權限者依 SHT-R58 回 404）。
2. Task 或照片不存在、`DRAFT` 對不具草稿可見權限者隱藏 404。
3. 上傳的冪等重放（同鍵同指紋回原結果，不同指紋 409）。
4. 專案已結案或封存 409（專案守門的既有錯誤碼）。
5. Task 狀態不允許 409 `evidence.task_locked`（含 `COMPLETED` 的現場寫入與刪除）。
6. 需求已變更 409 `evidence.requirement_changed`（只有上傳）。
7. 照片層級限制 409 `evidence.photo_locked`（已作廢、已被核發報告引用而嘗試刪除或替換現場版、已刪除）；允許依權限重新產生被引用照片的內業版。
8. 欄位與內容驗證 413／422。

**狀態矩陣**（FEV-R09）：

| 動作 | `PENDING` | `IN_PROGRESS` | `COMPLETED` | `CANCELLED`／結案或封存專案 |
|---|---|---|---|---|
| 上傳、修改註記與對應、刪除 | 拒絕 | 允許 | 拒絕 | 拒絕 |
| 內業版編修 | 拒絕 | 允許 | 允許 | 拒絕 |
| 讀取 | 允許 | 允許 | 允許 | 允許 |

`DRAFT` Task 對查核與查閱人員隱藏，照片清單、詳情與影像均與不存在相同，回 404；所屬專案工程師以上與 admin 得讀取內業照片。其餘狀態依 FEV-R12 的有效／歷史門檻。

**操作與角色下限**（依 [#1071 固定角色與管理權](https://github.com/speko-tw/inspect-flow/issues/1071)）：

| 操作 | 專案角色下限／附加條件 |
|---|---|
| 目前有效照片的 FIELD／OFFICE 讀取 | 專案查閱人員以上 |
| 作廢／已刪除照片及更正歷程讀取 | 專案查核人員以上 |
| 現場任務入口、上傳 | 專案查核人員以上，另須通過原查驗單與專案狀態及所有輸入守門 |
| 註記／對應修改與軟刪除 | 拍照者且仍具專案查核人員以上角色，或專案工程師以上；原引用／鎖定條件不變 |
| 內業版編修、圖層／覆寫與內業版重產 | 專案工程師以上 |

Admin 例外只處理角色授權，其他檢查照舊。只有人員管理、跨專案管理或範本管理而非成員，不因此取得照片內容。本節不登記舊模組權限代碼，也不藉角色命名或到期旗標改變既有資料／狀態契約。

若實作為相容或內部派送而保留 evidence.read／evidence.manage 等操作識別字，它們只識別操作；授權唯一依上述固定角色下限與附加條件，不可另授予該碼、不可編輯其能力集合，也不再有第二層模組gate。

**稽核事件**（登記到 `audit-log` 事件目錄，規格設計）：`evidence.photo_deleted`（照片、Task、項目、刪除者、時間）、`evidence.photo_updated`（註記與對應的前後值）、`evidence.office_version_edited`（編修前後參數、編修者、時間）。另有 `evidence.layer_updated`（操作者、UTC 伺服器時間、具名完整 `layer`（含 `border` 與覆寫）與 `labels` 五欄改前／改後、`project_id`；一律記錄，檢驗時間為 UTC 原值，見 [`audit-log` 照片圖層事件](../audit-log/spec.md#field-evidence-事件)），圖層實際改變才寫；普通套用事件仍每次寫。作廢不另寫新事件，沿用 `project_inspection_item.updated`。

**畫面**（重大新畫面，實作前須先過[原型關卡](../README.md#ui-prototype-gate)；以下為規格設計）：

- 現場：以「拍照」相機擷取為主，另提供「從相簿選」；前端壓縮前讀取拍攝時間，讀不到為空，傳送入口來源，原 EXIF 不保存。網頁擷取只是提示，iOS 可仍出現相簿，不把它當防線；不顯示內業的「相簿匯入／非即時拍攝」badge。任務項次旁顯示張數與「拍照」，總覽選拍。相機擷取後只有 90° 旋轉、−100～+100 亮度、長按比較、圖層開關與四角選擇；編修為選用（點進去才出現），底部操作列的控制項至少 44px。五欄完整唯讀，時間上傳前顯示伺服器時間待填提示；編修畫面中必須即時預覽圖層，開關／四角改動立即反映，預覽放不下不得擋合法上傳。現場版壓縮長邊不超過 2560px、JPEG 品質 0.85，不含圖層；拍完直接進上傳佇列並自動對應目前項目，選用的編修與改項目、註記都不是必經步驟。重試與修改／刪除入口沿原契約。
- 內業：清單及詳情依 FEV-R27 顯示「相簿匯入」或「非即時拍攝」，僅作提示、不擋上傳；工程標示時間優先採拍攝時間，沒有時取伺服器上傳時間並標「上傳時間」（FEV-Q16）。照片頁依項目分組，桌面並排／手機切換比較，現場版乾淨、內業版依圖層開關合成。三個底部分頁為裁切／調整／圖層；完整影像及圖層工具依 FEV-R24／R25，前三欄文字可改，後兩欄鎖定。套用前頁內確認，成功後由照片詳情的 `layer_history` 顯示圖層異動的誰／何時／前後值，具該專案查核人員以上角色者可讀取此歷程，不限系統管理員；`omitted_too_small` 顯示「照片太小，標示未合成」；`fallback_small` 顯示「這張照片太小，已自動用小尺寸」，`has_layer_overrides` 為真顯示「有內業覆寫」。若 `effective_size` 非空且與 `layer.size` 不同，編修器必須預選實際 `effective_size`；調位置／樣式／文字時的新設定使用此預選大小，並在面板提示「這張照片太小，已自動用小尺寸」。單純開啟面板不得自動寫回；後端的通用容納與主動新設定驗證規則不變。支援觸控及鍵盤，不提供濾鏡、曲線、透視、畫筆或自動增強。

## 驗收條件

以下 AC 的 API、權限與端對端驗收**必須**以真實後端驗證；mock 只可用於單元與元件呈現測試，不得單獨作為契約或端對端證據（[PR-19](../../intents/02-principles.md#pr-19)、[RG-M22](../../review-guidelines.md)）。UI 的 360px 驗收以 SQLite 真後端、Vite 與無頭瀏覽器從登入開始只靠點擊走查，並保存桌面與 360px 淺色模式截圖。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| FEV-AC01 | `IN_PROGRESS` Task，現場使用者具 查核人員以上角色 | 上傳一張現場版 JPEG 並指定項次 | 回 201；資料庫只多一筆 `evidence` 與剛好兩筆 `evidence_variants`（`FIELD`、`OFFICE`）；儲存只多兩個檔案；回應不含儲存鍵，資料庫 schema 沒有存放圖片位元組的欄位（無 BLOB 欄位）；儲存鍵只存在於 `evidence_variants.storage_key`，由 UUID 組成、不含原始檔名；沒有第三筆原始檔或中間檔；圖層關閉且影像參數為預設時，內業版與現場版內容相同 | FEV-R01、R03、R06、R17 |
| FEV-AC02 | 已上傳照片，含初版因尺寸不足改用 small 的照片；來源、圖層設定及合成規則固定 | 具該專案工程師以上角色的內業省略 layer 編修影像（旋轉、拉直、裁切、亮度）兩次，再以預設影像參數重設 | 每次都由現場版重新產生並更新同一筆內業版記錄；檔案數維持兩個；現場版雜湊不變；輸出尺寸符合旋轉與裁切推算（依固定四捨五入規則精確一致；圖層不改變尺寸）；沿用初版實際尺寸的基準，僅編修影像的暫時退讓／未合成不改基準、不回圖層幾何錯誤；重設後內業版與初版內業版雜湊相同（含初版 small 退讓）；舊內業版檔案已移除；超出範圍的參數回 422 `evidence.invalid_edit`，內業版不變 | FEV-R03、R17、R18、R22 |
| FEV-AC03 | 現場簡化編修器 | 旋轉 90°、調亮度至 −100／+100、長按比較後放開並確認 | 預覽與旋轉／亮度正確，長按顯示編修前、放開返回；沒有裁切、比例、拉直、拖曳微調、大小／樣式、文字覆寫或畫筆等精細控制。JPEG 壓縮後 FIELD 乾淨、無圖層；前端移除 APP1／APP13／COM，並以移除後的位元組計算 SHA；原圖不傳送或持久化 | FEV-R02、R23 |
| FEV-AC04 | 一個查核項目有項次 A（`min_count` 1）、B（`min_count` 2），另有總覽照可選 | 逐步上傳：只對 A 一張；一張同時對應 A、B；再對 B 一張；最後上傳多張總覽與超過需求的多張 | 覆蓋狀態依序正確（A 達標、B 還缺 1 張、B 達標）；一張照片覆蓋多個項次可行；總覽不計入覆蓋數；張數超過 `min_count` 與一百張以上都不被拒；`all_points_satisfied` 在全部項次達標時為 `true` | FEV-R04 |
| FEV-AC05 | 上傳時 `item_id` 或 `point_ids` 不合法 | 送出：非總覽未帶項次；總覽帶項次；項次屬於另一個項目；項目屬於另一個 Task | 皆回 422 `evidence.invalid_target`，不留下記錄或檔案 | FEV-R04、R06 |
| FEV-AC06 | 照片附註記，另一張留白 | 上傳後經現場、內業兩種視圖讀取，內業再編修內業版 | 兩個視圖讀到同一份註記；留白為空；編修內業版後註記不變；註記超過 500 字元回 422；註記以文字保存，不影響圖片 | FEV-R05 |
| FEV-AC07 | 上傳檔分別為 30 MB 以內、剛好超過上限、非 JPEG（PNG 或偽裝副檔名）、毀損 JPEG、超過像素上限；另將可調上限設定調小；長邊 2560／2561 px 的橫拍與直拍 JPEG；含 APP1／APP13／COM 及其他 APPn，以及只含 JFIF／ICC 的 canvas 形狀 JPEG；EOI 之後帶 1 個位元組與大量資料的 JPEG（現場上傳與更正取代）；升級前已有長邊超過 2560 px 的兩版 | 各上傳一次；讀取及內業編修既存大圖 | 上限內且長邊至多 2560 px 成功；超過單檔上限回 413 `evidence.file_too_large` 且不保存任何檔案；其餘回 422 `evidence.invalid_image`；2561 px 兩方向均在完整解碼前拒絕、`details.reason` 為 `pixels`，2560 px 兩方向成功；APP1／APP13／COM 在驗 SHA 後回 422、`details.reason` 為 `metadata`，不重編碼；其他 APPn（含 JFIF／ICC）通過且 SHA、冪等重放及圖層關閉時兩版位元組不變；EOI 後有任何位元組在驗 SHA 後回 422、`details.reason` 為 `trailing_data`，且沒有 `Evidence` 記錄與孤兒檔；調整設定後可調上限隨之改變；每次失敗都沒有 `Evidence` 記錄與孤兒檔。既存大圖仍依原規則讀取兩版／縮圖及編修 OFFICE，不追溯拒絕，FIELD 不變且仍只留兩檔 | FEV-R06、R17；D2 |
| FEV-AC08 | 請求帶的 `sha256` 與檔案內容不符（模擬傳輸中斷） | 上傳 | 回 422 `evidence.sha256_mismatch`，不保存；內容相符時資料庫保存的現場版與內業版雜湊正確 | FEV-R06 |
| FEV-AC09 | 同一冪等鍵 | 依序：重複上傳同一份請求；用同一鍵上傳不同內容；用同一鍵但只改註記或項次；用同一鍵但只改 layer 的開關或角落；另一個使用者用同一鍵；同鍵的兩個並行請求；原照片刪除後再重放 | 重複上傳回 200 與原結果，只有一筆照片；不同內容、只改註記／項次或只改 layer（指紋不同）都回 409 `evidence.idempotency_conflict`，原照片不變；他人使用同鍵回 409；並行請求只產生一筆；已刪除者重放回 409 `evidence.photo_deleted`；重放時 Task 已不是 `IN_PROGRESS` 仍回原結果 | FEV-R07 |
| FEV-AC10 | 前端上傳時後端依序回應網路中斷（或 5xx）三次後恢復；另一情境為持續失敗 | 現場人員上傳 | 前端自動重試三次、間隔依指數退避；第四次成功時只有一筆照片；持續失敗時顯示手動重送且照片仍在畫面上；手動重送沿用同一冪等鍵與同一份內容，成功後仍只有一筆；4xx（413、422、403、409）不自動重試並顯示對應說明 | FEV-R07、R08 |
| FEV-AC11 | Online-first 的現場頁面 | 檢查前端建置產物與離線上傳情境 | 沒有註冊快取型 Service Worker、沒有離線佇列、待上傳照片沒有寫入 IndexedDB、localStorage 或 Cache API；唯一允許的 sessionStorage 記號只能是 namespaced 固定值 `1`，不含照片或可恢復上傳資料且會在提示顯示／照片回傳／取消後清除；離線時上傳失敗並顯示可理解的訊息，照片仍留在畫面；上傳中與失敗待重送時進行站內導覽，不出現任何詢問、上傳繼續（站內離頁不詢問）；驗證只有關閉分頁或重新整理才提醒：有註冊 `beforeunload`，採瀏覽器內建提示、不驗自訂文字，行動端不保證觸發 | FEV-R08 |
| FEV-AC12 | 查驗單分別為 `DRAFT`、`PENDING`、`IN_PROGRESS`、`COMPLETED`、`CANCELLED`，及專案結案或封存（含封存且單已完成的組合） | 現場上傳、修改、刪除；內業編修內業版；讀取 | 依[檢查順序](#檢查順序)：`DRAFT` 對現場回 404；結案或封存專案回 409 與專案守門的共用錯誤碼（優先於查驗單狀態，見錯誤清單）；`PENDING`、`COMPLETED`、`CANCELLED` 的現場寫入（含 `COMPLETED` 的刪除）回 409 `evidence.task_locked`；內業版編修在 `IN_PROGRESS`、`COMPLETED` 成功，其餘拒絕；各狀態的讀取皆可；這些情境都不回 `evidence.photo_locked`；被拒絕時資料不變 | FEV-R09 |
| FEV-AC13 | 該專案查閱人員 U1、查核人員 U2、工程師 U3、經理 U6、非成員 U4、原上傳者 U5、只有管理權的非成員及 Admin | 各自讀有效照片、作廢／刪除照片、圖層修改歷程，並呼叫現場入口、上傳、內業版編修及重產 | U1 可讀有效照片的兩版與目前圖層設定，不取得歷史／更正歷程，不得上傳或編修；U2、U3、U6 可讀歷史並執行現場查核，只有 U3／U6 可編修內業版及重產；U5 的註記／對應／刪除仍須為原上傳者且具查核人員以上角色。非成員及僅有管理權者回 403，Field 對無權仍按 FUI-R06 隱藏為404。Admin 角色例外不繞過狀態。上傳及內業編修等待本文／limiter 後撤專案角色或停用帳號，均回403，業務資料、稽核與檔案不變；角色仍有效才成功。任何回應不含儲存鍵；圖片只經登入API取得，沒有公開網址。 | FEV-R12、R13、R24 |
| FEV-AC14 | 照片由具該專案查核人員角色的 U1 上傳；同專案另一位查核人員 U6 並非拍照者；U4 為該專案工程師以上；Task 為 IN_PROGRESS | U6 修改或刪除 U1 照片；U1 修改註記／對應與刪除；U4 修改或刪除他人照片；另移除U1的查核角色後重試 | U6 回403；U1 角色有效時可修改註記／對應或刪除，撤除角色後回403；U4 可依狀態及引用守門修改／刪除。成功刪除為軟刪除，資料庫與檔案保留、寫 evidence.photo_deleted、不計覆蓋數與現場清單；具歷史讀取門檻者以 deleted=true 仍可查到。 | FEV-R10、R12、R14 |
| FEV-AC15 | `IN_PROGRESS` Task 有已作廢、已被核發報告引用及已刪除照片；另有 `COMPLETED` Task 的引用照片 | 進行中：嘗試刪除及依權限整理內業版；另對 `IN_PROGRESS` Task 呼叫完成後更正端點；已完成：依 CMV-AC14 嘗試取代現場版 | 作廢／已刪除照片編修回 409 `evidence.photo_locked`，`details.reason` 分別為 `voided`、`deleted`；引用照片刪除回 409 `evidence.photo_locked`、`details.reason=referenced_by_report`；在既有權限與狀態守門下整理引用照片內業版成功，舊核發內容不變。對 `IN_PROGRESS` Task 呼叫完成後更正端點，先回 409 `inspection_result.task_locked`（CMV-AC15）；已完成 Task 的引用照片現場版替換依 CMV-AC14 回 409。引用檢查未註冊時視為未被引用 | FEV-R03、R10、R11；CMV-AC14、AC15 |
| FEV-AC16 | 檢查表 X 被進行中的查驗單使用，X 的檢查項目已有照片、單尚無結果；另一檢查項目 Y 也有照片；另有已完成的單使用 X | 內業修改 X，選擇一起更新並選「要」重新查核 | 同一交易內進行中單的 X 全部照片（含總覽）標示 `STANDARD_CHANGED` 並保留檔案；X 待重填；不計入覆蓋數；現場清單看不到；內業可用 `voided=true` 找到並看到舊結果標示、能檢視兩版但不能編修或刪除；Y 的照片不變；已完成的單照片不變；請求中途失敗時標示與檢查表修改一併回滾；作廢對象是被修改的檢查項目，不是整張單 | FEV-R11 |
| FEV-AC17 | 專案查核項目 X 的已有照片；PATCH 的點位帶 `id` | 內業修改 X 的文字、調整檢查項目順序並選「不要」重新查核；另以一起更新送出增減檢查項目或實測欄位集合的請求 | 照片、對應與覆蓋數不變，原照片仍對應同一項次；增減檢查項目或改實測欄位集合的請求成功，被刪除檢查項目的照片標為舊結果並保留（[TPL-R38](../template-system/spec.md#sheet-intake)，後端以真實 PATCH 驗證）；已完成的單照片不變 | FEV-R04、R11 |
| FEV-AC18 | 任務被取消後恢復 | 取消前後檢視照片 | 取消期間照片保留、內業可讀、一律唯讀；恢復至取消前狀態後現場又可寫入 | FEV-R09 |
| FEV-AC19 | 任一張內業版照片 | 以資料庫查詢追溯 | 可由內業版找到現場版，再到 `Evidence`、Task 項目明細與快照修訂、查驗單、Project；記錄有上傳者（含寫入當下的身分快照，之後修改人員資料不影響）、上傳時間、現場版與內業版雜湊；`FIELD` 的編修摘要與 `OFFICE` 的實際參數都已保存 | FEV-R13、R18 |
| FEV-AC20 | 照片清單超過一頁 | 以 `limit` 與 cursor 取完現場與內業清單 | 排序為總覽在前、其餘依上傳時間與 UUID；無重複遺漏；`limit` 預設 50、上限 100；cursor 不透明 | FEV-R04、R13 |
| FEV-AC21 | 照片刪除、註記與對應修改、內業版編修（含同參數重送、無變動的 `PATCH`） | 檢查稽核紀錄 | 刪除與內業版編修每次都寫一筆事件（ALG-R16，同參數重送也寫）；註記與對應修改只記有變動的欄位，無變動不寫（ALG-R09）；事件含操作者、時間與前後值，且填入 `AuditLog.project_id`（ALG-R24）；與資料變更同一交易，失敗時一併回滾；圖層實際變動另寫 `evidence.layer_updated`，完整前後值與 OFFICE 重產同交易，無變動不寫圖層事件；事件已登記在 `audit-log` 目錄 | FEV-R14 |
| FEV-AC22 | 手機寬度 360px、390px 與平板 768px 的現場查驗單與拍照畫面 | 從檢查項目的本項照片入口拍照或選取相片：拍完直接進上傳佇列（自動對應目前項目）→ 選用編修、改項目、加註記 → 重送失敗 → 修改說明 → 刪除；站內離開填寫頁；檢查底部操作列 | 主要觸控目標至少 44×44 CSS px、無水平捲動；拍完不需任何「下一步」或確認就進佇列並自動對應目前檢查項目，編修、改項目、註記都是選用；畫面沒有資料庫 ID、儲存鍵、雜湊或 metadata；新增與修改入口分開；起始項目預選，使用者仍可多選同一查驗單的其他檢查項目，總覽與項目佐證二選一且總覽不計覆蓋；刪除（入口在修改頁底部的「危險操作」區，清單列沒有刪除鈕）先說明對象與後果並於頁內確認，確認鈕為全前端一致的危險樣式、預設焦點在取消；站內離頁不詢問、上傳繼續，只有關閉分頁或重新整理才提醒；全程可用鍵盤完成 | FEV-R15、R04、R05、R23、R26 |
| FEV-AC23 | 內業任務頁的照片頁籤，桌面與 360px | 檢視作廢、已刪除與有效照片，編修內業版並套用，嘗試未儲存離開 | 照片依項目分組、總覽在前；作廢與已刪除有標示與篩選；現場版與內業版可比較；套用前說明後果並於頁內確認；成功後顯示新內業版；未套用的編修離開前有提示；錯誤顯示在欄位旁；沒有對比與標註控制項 | FEV-R16 |
| FEV-AC24 | 前端與真實後端 | 以真實 API 完成上傳、讀回、修改、刪除與內業編修 | 前端送出的欄位被後端接受並能讀回；契約測試不依賴 mock 的回應 | FEV-R06、R16 |
| FEV-AC25 | 任務由 `PENDING` 開始並完成（可用後端完成端點） | 在現場任務詳情、現場清單的「已完成」區與內業單頁檢視狀態標籤 | 「已完成」在三處都使用 `badge-success` 綠色成功樣式，文字與樣式一致；「已完成」區的列表與展開行為依 FUI-R05、FUI-AC01 驗收 | FEV-R19 |
| FEV-AC26 | 檢查表 X 被已派出的未完成單使用；情境一：單尚無照片與結果；情境二：單只有照片；情境三：單已有結果與照片 | 內業在修改頁選「要」重新查核 | 情境一說明為「這張單尚未填寫結果，直接改用新標準」；情境二、三用白話說明舊結果與照片會保留可查、標示「舊結果（標準已變更）」並需補查，且已完成的單明說不動；套用預覽在有有效照片或結果時視為已有結果 | FEV-R20 |
| FEV-AC27 | 已作廢的查驗單有照片，作廢期間內業修改檢查表 X 並選一起更新、「要」 | 修改當下檢視照片與單；之後恢復該單 | 作廢單不在更新範圍：修改當下照片維持原樣並唯讀、單維持作廢；恢復後照片與結果維持作廢前內容，不因恢復而標示；恢復請求失敗時一併回滾 | FEV-R09、R11 |
| FEV-AC28 | 同一項目：一個上傳請求與一個 KD-55 一起更新並選「要」的修改並行；另有修訂已變更後才送達的上傳 | 兩者並行，並另送一個舊修訂的上傳 | 不論先後，只有兩種結果：上傳先完成則該照片隨後被作廢（FEV-R11）；修改先完成則上傳回 409 `evidence.requirement_changed` 且不留記錄與檔案；不會出現指向舊修訂卻仍有效的照片 | FEV-R21 |
| FEV-AC29 | 上傳帶格式錯誤、或格式合法但明顯早晚於伺服器的 `captured_at`；圖片請求的 `max_edge` 不同值；已刪除與已作廢的照片；`PATCH` 只送部分欄位；內業編修 | 各呼叫一次並讀取清單 | `captured_at` 格式錯誤回 422；合法時間即使早晚差超過門檻仍成功，依 AC39 回內業標示；`max_edge` 超出 64～4096 回 422、大於原圖長邊時不放大且不落地；已刪除與已作廢照片對該專案查核人員以上角色回 200 並含標示、對現場端點回 404；`PATCH` 省略的欄位不變；`PATCH` 與編修回應依呼叫者權限回內業或現場視圖；清單跨項目與項目內排序固定 | FEV-R04、R06、R13 |
| FEV-AC30 | 圖層預設及關閉兩種設定、中文字與進行中任務 | 現場確認上傳、讀 FIELD／OFFICE、內業編修及下載 | FIELD 無圖層且雜湊不變；OFFICE 在照片內合成五欄、尺寸不延伸，人物／時間依系統來源；關閉或通用容納規則暫不合成時無標示，且預設影像參數時 OFFICE 與 FIELD 位元組相同；下載／報告讀同一OFFICE檔、不讀取時另合成；始終只有兩個永久檔案 | FEV-R03、R22、R23 |
| FEV-AC31 | 已有多張照片（含一張被測試替身註冊為已被核發報告引用、一張已作廢、一張已刪除、一張在已作廢的查驗單、一張在封存專案下）；標示規則已改變 | 執行維運指令重新產生內業版；重複執行 | 其餘有效照片依通用容納規則由現場版按新規則重新產生內業版，合法圖層放不下時改試 small，仍不足則保存但不合成並顯示提示，不因容納不足中止；編修參數及每張圖層開關／位置／大小／樣式／三欄覆寫沿用，不自動開啟已關閉圖層；現場版與檔案數不變；被引用本身不阻擋依權限重新產生內業版供新報告使用；已核發報告中的照片內容與編修摘要維持原快照；已作廢、已刪除、已作廢查驗單與封存專案下的照片仍跳過且資料與檔案不變；每張重新產生的照片寫稽核事件，操作者為內建 `admin`，內容含原因與規則摘要；重複執行結果相同；舊內業版檔案已移除 | FEV-R03、R10、R22 |
| FEV-AC32 | 承攬／監造、長文字、跨日時區及缺值案例；`captured_at` 與 `labels.uploaded_at` 不同 | 上傳、讀取清單卡片／圖片替代文字／大圖標題、編修／重產、內業覆寫前三欄 | 五欄與缺值及 UTC／每照片保存時區規則保持，舊資料缺時區沿用部署設定；內業清單、替代文字、大圖標題、編修器與下載檔名維持以 `labels.uploaded_at` 和同一有效 `label_timezone` 顯示檢驗時間；OFFICE 工程標示圖層則依負責人 2026-12-17 試用回饋優先用 `captured_at`、缺值回退 `labels.uploaded_at`，並在圖層標為「拍攝時間」或「上傳時間」；每格至多兩行加省略號，資料與畫面保留完整值；後續改名不改快照，覆寫另存；姓名／時間鎖定，系統更正與改善來源仍依 AC34；上傳者是內建系統帳號時，標示的檢驗人員、現場卡片、內業卡片與替代文字、現場上傳預覽、內業編修器一律顯示「系統管理員」（不顯示 `admin`、不顯示「未記錄」），身分快照仍記錄沒有姓名，一般帳號顯示不變；更正取代後依本次更正者顯示（系統帳號更正一般帳號照片、一般帳號更正系統帳號照片，卡片與標示都對應更正者）；舊系統帳號照片的來源缺姓名時，編修器與 PUT 重新合成補「系統管理員」；已保存照片的標示影像是上傳當時合成的，不追溯重畫，需要時由內業重新編修產生新的內業版（#946） | FEV-R13、R22、R24、R27 |
| FEV-AC33 | 320×480、1200px 寬、64×64 極小 JPEG；另有 U+0378 缺字與非法圖層鍵／型別／列舉／數值範圍。另以 227×227 初版照片驗證：初版標示因太小省略，其後內業只裁切、不送 layer | 首次／改善上傳、更正取代、維運重產、內業省略／未改 layer 的旋轉與重設，再主動送出新 layer；分別製造容納不足與欄位錯誤 | 所有自動路徑共用退讓規則：新 FIELD（首次、改善、更正取代）從保存的 `label_layer.size` 起算，同一 FIELD 的編修／重設／維運從保存的 `base_size` 起算，放不下再試 small，仍不足仍成功保存兩版及原設定、OFFICE 暫不合成，詳情顯示指定提示；省略 layer 沿用上傳實際尺寸基準，初版 small 者不改用原請求大小。小圖初版省略時 `base_size=small`，之後只裁切使圖層可合成且未送 layer，保存的 `layer.size` 仍可為 medium，則記為 `fallback_small` 並回報 `effective_size=small`；FIELD 不變。重設還原初版雜湊，暫時退讓不改基準。只有內業主動送出新的合法 layer 設定且幾何放不下才回圖層幾何錯誤（422），其他非法鍵／型別／列舉／範圍回欄位驗證錯誤（422）；失敗保留原資料。已合成字級至少 14px、不延伸畫布；缺字以 ? 替代並記 Unicode 碼位警示，不含整段內容、不阻斷交易；現場預覽不足不擋上傳；`effective_size` 非空且與 `layer.size` 不同時，編修器預選 `effective_size`，只開面板不寫回 | FEV-R03、R18、R22、R23 |
| FEV-AC34 | 已完成 Task 的照片由另一人依 CMV-R11 更正取代；另有 CMV-R13 改善照片，透過 `result_id` 關聯目前有效的不符合結果，結果帶項目識別與快照修訂 | 更正／改善上傳、讀取標示，再一般內業編修與維運重產；另注入替換失敗 | 更正後人員／時間是更正上傳者身分快照與該次伺服器時間，工程／項目／位置依同一任務取值；改善照片沿 `result_id` 取得結果，以該結果的項目識別與快照修訂取得檢查項目，分項名稱與位置取同一結果所屬任務；即使照片未直接填項目識別仍附印該檢查項目，缺少有效不符合結果不得當正常改善上傳驗收；來源同交易固定，後續重產不回到舊上傳者／時間、不改用重產時間；替換失敗保留原來源與兩版，不放寬既有完成後限制；更正取代沿用原圖層顯示設定及三欄覆寫，詳情顯示「有內業覆寫」；圖層與覆寫不得改寫這份系統來源；更正取代從保存的 `layer.size` 起算並重算 `base_size`，不沿用舊基準（舊照片極小基準為 small、保存設定為 medium，換成可容納的大圖後回到 medium）；更正與改善均帶該次 `capture_source`／`captured_at`，依該次上傳的伺服器時間推導 R27 | FEV-R13、R22；CMV-R11、R13 |
| FEV-AC35 | 現場編修及惡意手改請求、現場與內業清單及詳情 | 切換圖層與四角即時預覽、上傳後讀取列表與詳情，再以同鍵只改 layer 重送 | 現場編修畫面中即時預覽圖層，只開關／四角可改，其餘系統預設、五欄唯讀、時間待伺服器填入；各清單／詳情均回 layer 設定，縮圖可前端合成而 FIELD 乾淨，不放寬 OFFICE 權限。精細鍵／覆寫回欄位驗證錯誤（422），同鍵不同 layer 回 409且原照片不變 | FEV-R02、R07、R22、R23 |
| FEV-AC36 | 該專案工程師以上角色、查核人員、查閱人員、只有管理權的非成員、其他專案使用者及鎖定照片 | 修改圖層設定與三欄覆寫、注入失敗，再讀照片詳情歷程與cursor；另嘗試改鎖定欄位 | 合法修改同交易更新圖層、重產OFFICE並寫完整before／after：layer含原始設定與overrides，labels五欄一律記錄、檢驗時間為UTC；FIELD與原來源不變。照片詳情向該專案查核人員以上角色（含非Admin）回此照片歷程的操作者快照、UTC時間及前後值；查閱人員只取得有效照片與目前設定，不回歷程；純管理權非成員不取得照片內容，不洩漏別件、不開放Admin全域稽核。無變動不新增事件；錯誤／鎖定被拒及回滾，完整文字不因省略遺失 | FEV-R22、R24、R14 |
| FEV-AC37 | 內業完整編修器；同一 FIELD位元組、影像參數、圖層／來源／覆寫及尺寸基準、規則／字型／時區與固定編碼環境 | 走八把手、雙指、比例鎖、旋轉、±15度拉直、亮度端點、重設／復原／比較與鍵盤；後端以相同輸入在同版影像函式庫重產兩次 | UI 三分頁與 44px 控制、各拖曳鍵盤替代成立；前端狀態不增版。後端依度轉弧度、雙線性插值、固定 Q 四捨五入裁切、1+v/200亮度及合成順序，兩次 JPEG逐位元相同（完整位元組／SHA-256比對）；不以與前端預覽視覺相同或像素比對驗收。FIELD不變、始終兩版 | FEV-R16、R25 |
| FEV-AC38 | 現場兩個入口與合法 JPEG；同一冪等鍵 | 分別用 camera／library 上傳，壓縮前讀有效／缺少／不可解析 EXIF 時間；另只改來源重送、缺少或偽造來源值 | 兩來源皆可接受，讀到的拍攝時間轉 UTC、讀不到為空且 EXIF 不保存；來源存入 metadata 與指紋，同鍵只改來源回冪等衝突（409），不新增照片；來源缺少／非法列舉／型別錯誤回欄位驗證錯誤（422） | FEV-R02、R07、R26 |
| FEV-AC39 | library 且時間接近、camera 且時間空、camera 且時間差 >600 秒，另有 camera／有時間／差 <=600 秒對照 | 上傳後讀內業清單／詳情與現場視圖，含前後時間差、恰 600 秒及超過一秒；檢視標示板 | 三個真值條件各自觸發 is_non_realtime_capture；相簿顯示相簿匯入，其他真值顯示非即時拍攝；對照為 false，恰 600 秒不因差距觸發。現場 JSON 無衍生 key、畫面無 badge。合法時間差不擋上傳；依負責人試用回饋（2026-12-17），標示板有拍攝時間時優先顯示拍攝時間，缺值時顯示並標示伺服器上傳時間 | FEV-R22、R26、R27 |
| FEV-AC40 | 已合法上傳的 FIELD／OFFICE；分別破壞儲存檔、截斷 JPEG、模擬 open／read I/O 錯誤，另在上傳後調低像素上限 | 讀縮圖與原尺寸（含不需縮小的 max_edge） | 毀損、截斷與回應前 I/O 錯誤均回 500 `server.internal_error` 共用格式，warning 含 evidence id、不含檔案內容與儲存鍵；像素超限均回 422 `evidence.invalid_image`、`details.reason` 為 `pixels`；失敗關閉檔案，正常原尺寸位元組不變且不留第三檔；含尾端資料的既存小圖帶 `max_edge`（含不小於原圖長邊）回重新編碼的 JPEG，大小遠小於保存檔且不含尾端位元組，原尺寸路徑仍回保存位元組 | FEV-R06、R17 |
| FEV-AC41 | 2560×1920 與 1920×2560 的淺／深背景照片；照片連到 0、1、3、5 個檢查項目、長名稱與大量項次；小圖 | 上傳、讀取、合成，開現場與內業預覽；上傳後改分項名稱；內業覆寫「檢驗項目」 | 中尺寸字級 65px、深底 alpha 0.57；單行列高一行、需要時兩行；各種數量與長名稱依檢查項目文字規則；五欄各一行時遮擋約 16.3%、「檢驗項目」兩行時約 18.7%（改版前約 19.9%；多欄同時兩行可超過，見工程標示節）；改名後標示不變；覆寫後只印覆寫文字；稽核快照不含 `points`；前後端以同一份版面案例驗證框與各列高度一致 | FEV-R22、R24 |

## 規格設計清單

下列細節沒有直接的負責人裁定，是本規格依業界常見做法先定，之後可依試用迭代。

| 編號 | 設計 | 理由 |
|---|---|---|
| D1 | 現場僅 90° 旋轉、−100～+100 亮度與比較；內業才有自由裁切、比例鎖、±15°拉直、重設與復原。後端影像順序為旋轉、拉直、裁切、亮度，再合成圖層 | 現場少操作；內業精修。負責人 #795 及追加 |
| D2 | 前端壓縮為 JPEG，長邊不超過 2560 px、品質 0.85；後端只收 JPEG，並在完整解碼前驗證新 FIELD 長邊不超過 2560 px；不保存 EXIF 與原始檔名；新 FIELD 驗 SHA 後只拒收 APP1、APP13、COM，其他 APPn（含 APP0 JFIF、APP2 ICC）一律放行，拒收時不改寫位元組 | 手機照片通常數 MB，壓縮後遠低於 30 MB 上限；伺服器同樣驗證長邊，避免直接 API 繞過前端而放大內業編修寫鎖成本（#820）。Chrome canvas 不帶 EXIF；Safari／WebKit canvas 可能加入 APP1／APP13，故前端依 R02 剝除，後端仍拒絕直接 API 傳入的 metadata；EOI 後的資料不屬任何 JPEG 段，解碼器與 metadata 檢查都會略過，只會被原樣保存下載，故一併拒收（#944） |
| D3 | 即拍相機為主，另提供相簿入口；capture 僅提示，iOS 可仍選相簿，不自建即時取景或宣稱能阻止匯入 | 相簿與缺少／差距過大的拍攝時間由內業標示，不擋證據上傳；來源欄位記錄入口，非拍攝真偽證明 |
| D4 | 兩版與圖層資料同交易；FIELD 乾淨，OFFICE 按每張開關及設定合成，不延伸畫布；原始來源固定、三欄覆寫另存 | 只存兩版，完整來源不被更正顯示內容覆蓋 |
| D5 | 內業由 FIELD 重產；旋轉→拉直→裁切→亮度→圖層；影像參數為預設，且（圖層關閉或通用容納規則暫不合成）時複製 FIELD 位元組；其他固定品質90 JPEG，後端同版函式庫逐位元重現 | 避免反覆壓縮；圖層開關是使用者資料 |
| D6 | 資料表為 `evidence`、`evidence_variants`、`evidence_point_links`；項次以穩定識別（`source_point_id`）對應，專案查核項目 PATCH 保留點位 `id`；`snapshot_revision` 記拍攝時修訂 | 兩版各一列符合 PR-05「兩筆檔案記錄」的檢查；穩定識別使文字更正不影響對應 |
| D7 | 一張照片的對應項次限同一查核項目；`min_count` 為達標數；覆蓋以目前快照計算 | 查核項目是報告分組與總覽照的單位；`min_count` 沿用範本已凍結的欄位 |
| D8 | 註記屬 `Evidence`、兩版共用、500 字元；完成後鎖定，更正移至 0.7.x | KD-50 沒說兩版如何沿用；共用最單純且「註記一律保留」自然成立 |
| D9 | 冪等指紋包含原欄位、必填 capture_source 與正規化現場layer開關／角落，同鍵不同設定拒絕；現場不接受精細設定或覆寫 | 同鍵不同請求可能是客戶端錯誤，拒絕比靜默忽略新欄位安全；正規化避免鍵序／省略預設值造成誤判，重放不因任務後續狀態改變失敗 |
| D10 | 退避為約 1 秒、2 秒、4 秒並加上隨機抖動；可重試：網路中斷、逾時、5xx、408、429；其餘 4xx 不重試；站內離頁不詢問，只有關閉分頁或重新整理才提醒 | 讓暫時性失敗自癒，永久錯誤不浪費重試 |
| D11 | 現場寫入限 `IN_PROGRESS`；內業版編修含 `COMPLETED`；取消與封存唯讀；有效照片讀取為專案查閱人員以上，歷史／更正紀錄為查核人員以上，內業版編修為工程師以上；原上傳者且具查核角色，或工程師以上可依守門改刪 | 內業整理常發生在現場完成之後；KD-62 指明「拍照者或內業」 |
| D12 | 縮圖用 `max_edge` 在讀取時即時產生、不落地，且一律重新編碼 | 不新增第三個保存的圖片，符合 PR-05；不需縮小時也重新編碼，避免縮圖請求把保存檔的尾端資料整份送出 |
| D13 | 四個稽核事件代碼（新增圖層修改）；作廢沿用 `project_inspection_item.updated` | 與 inspection-sheet 與 audit-log 已登記事件一致，不重複記錄 |
| D14 | 記錄編修參數：內業版為實際參數，現場版為前端回報摘要 | 為 OQ-19 預留稽核資料，不決定報告呈現 |
| D15 | 30 MB 以 30 × 1024 × 1024 位元組計；解碼像素上限預設 50 百萬像素，可由設定檔調整 | 擋下解碼炸彈；兩項都由設定檔提供 |
| D16 | 「已有結果」的判斷納入照片（`has_result` 在有結果或有效照片時為真） | KD-55 要求作廢舊結果與照片；照片在 0.6.x 先於結果存在，不納入會讓重查漏掉照片；負責人裁定（FEV-Q6） |
| D17 | 畫面配置、文案與互動細節 | 實作前依原型關卡由負責人核可後定案 |
| D18 | 檢查順序固定為權限、可見性、冪等重放、專案結案封存、查驗單狀態、需求變更、照片層級、欄位驗證；`evidence.photo_locked` 只用於照片本身的狀態 | 避免同一情境出現兩種錯誤碼，前端只需對應一種說明 |
| D19 | 上傳與作廢以鎖定 Task 項目明細並重驗快照修訂處理並行 | 避免上傳與重查交錯後留下指向舊需求的有效照片 |
| D20 | 固定Noto Sans TC（上游繁中區域版）Regular、字型／規則版本、時區、14px下限與缺字?／碼位警示；短邊比例、三樣式、兩行省略及完整文字另存 | 隨後端打包且固定版本可避免主機fallback差異，配合確定性輸入與編碼提供逐位元重現；完整值另存保留可追溯性，缺字不擋上傳，幾何困難按通用容納／主動新圖層分支處理 |
| D21 | 標示規則改變後的重新產生由維運指令觸發（不在 HTTP 請求中執行，操作者依 [AUT-R09](../authentication/spec.md#需求) 記為內建 `admin`）；每張寫既有的 `evidence.office_version_edited` 事件，內容記錄原因（標示規則變更）與規則摘要；已作廢、已刪除、已作廢查驗單、封存專案下的照片不重新產生；被報告引用本身不阻擋依權限重產內業版（依負責人裁定 [#95](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)）；合法圖層容納不足依通用規則改試 small，仍不足保存但暫不合成並提示，沿用原設定／基準，不因幾何中止重產 | 規則變更不常發生，指令比畫面入口單純；沿用既有事件不新增代碼；不改動唯讀或鎖定中的照片 |
| D22 | 非即時拍攝門檻為絕對時間差 >600 秒，恰好 600 秒不觸發；library／時間空值另各自觸發。門檻試用後可調。DateTimeOriginal 有原檔時區偏移則據此轉 UTC，無偏移時依目前裝置時區解讀；無法解析為空。相簿優先顯示相簿匯入，其餘真值顯示非即時拍攝。 | 來源與時間屬用戶端回報，不是防弊證明；只做內業提示，不影響上傳接受或 #588 檢驗時間。依負責人裁定，精確門檻／時區回退為規格設計 |

## 待釐清

本規格不自行拍板的問題。需要團隊裁定的，另開 `needs-decision` 議題。

### 裁定紀錄

下列六題已由負責人於 2026-10-10 裁定（依[裁定紀錄留言](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6094452625)；範圍變更依[負責人直接指示](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135)在同一 PR 落地，工程標示依[負責人補充](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093900115)）。裁定內容已寫入對應需求與驗收條件。

<a id="fev-q1"></a>
<a id="fev-q6"></a>
<a id="fev-q12"></a>
<a id="fev-q13"></a>
<a id="fev-q14"></a>
<a id="fev-q15"></a>

| 編號 | 題目 | 裁定 | 落在 |
|---|---|---|---|
| FEV-Q1 | 內業版影像要不要加資訊？ | 要：工程標示寫進內業版像素、現場版不加；五欄依 [#588 修正裁定](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6231300749)，承攬與監造相同。規則改變可由現場版重產，報表並排版面留 0.8.x；原底部延伸呈現已由 #795 改為圖層，來源規則仍保留 | FEV-R03、R22、D4、D20、AC30～AC32；`docs/intents/04-glossary.md` 內業版條目 |
| FEV-Q6 | 只有照片、尚無結果的項目被判定重新查核時，是否作廢照片並標待重填？ | 作廢並標待重填；「已有結果」納入有效照片（v0.8.0：作廢單不在更新範圍，恢復時不重算） | FEV-R11、R20、AC16、AC26；TPL-R37 |
| FEV-Q12 | 照片如何在專案查核項目修改後仍指到同一個項次？ | PATCH 的點位與實測欄位帶 `id` 保留身分：有 `id` 更新、無 `id` 新增、缺席刪除 | FEV-R04、AC17；TPL-R38 |
| FEV-Q13（2026-11-27，依據 [#95 留言](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)） | 已被核發報告引用的照片如何維持該版內容？ | 已核發內容由報告檔與快照固定；不得刪除或替換現場版。在既有權限與狀態守門下仍得整理內業版；草稿引用不新增鎖，草稿照片異動後標示過期並於核發前重產。詳見 FEV-R03、R10 | FEV-R03、R10、AC15 |
| FEV-Q14 | 現場任務清單要不要顯示近期已完成的任務？ | 要：增設「已完成」區（v0.8.0 起不限天數），可展開 | FEV-R19、AC25；`field-ui` FUI-R05、FUI-AC01 |
| FEV-Q15 | 已取消的任務遇到「要重新查核」，照片何時作廢？ | **已被取代**：v0.8.0 起已作廢的查驗單不在檢查表更新範圍，恢復時也不重算（SHT-R48；原「恢復時才作廢」撤回） | FEV-R11、AC27 |

### 其他待釐清

<a id="fev-q16"></a>
- **FEV-Q16（已裁定）**：手機回報的 `captured_at` 仍依 FEV-R13／AC29 保存與驗證，並依負責人試用回饋（2026-12-17）優先用於工程標示；缺少拍攝時間時才使用伺服器上傳時間並標示「上傳時間」。時間以有效 `label_timezone` 轉換至分鐘，既有欄位及 API 不變。這是負責人裁定；早先 #588 的上傳時間規則由本次明確更新。依 R27 的規格設計，`captured_at` 也驅動內業非即時拍攝標示，合法的未來時間不因手機時鐘差異而拒收。
<a id="fev-q17"></a>
- **FEV-Q17（已裁定，併入 FEV-Q13）**：內容見 FEV-Q13。
<a id="fev-q2"></a>
- **FEV-Q2**：一張照片能否同時對應不同查核項目的項次？KD-38 只說可覆蓋多個項次；本規格限同一查核項目（D7），因為總覽與報告分組都以查核項目為單位。
<a id="fev-q3"></a>
- **FEV-Q3**：任務完成後的更正。內業版編修在 `COMPLETED` 仍允許（KD-32 的「之後」得再編修內業版，已依 FEV-R09 定案）；現場版與註記完成後的更正範圍依 `completion-validation` CMV-R11（可改註記與換現場版，不能補拍、不能刪除）；基本資料的更正見 SHT-R46、R47。本題已定案。
<a id="fev-q4"></a>
- **FEV-Q4**：`min_count` 大於 1 時，覆蓋數須達 `min_count` 才算達標（D7）。KD-38／KD-50 只說最少一張；範本 TPL-R07 已凍結 `min_count` 可大於 1。
<a id="fev-q5"></a>
- **FEV-Q5**：已作廢查驗單的照片是否允許刪除或編修？本規格採唯讀，恢復後才可再寫（STM-R16 的精神）。KD-62 只說「未完成任務」。
<a id="fev-q7"></a>
- **FEV-Q7**：[OQ-19](../../intents/05-open-questions.md#oq-19)（#87，報告是否標示「照片已調整」）未裁定，屬 0.8.x；本規格只記錄編修參數（FEV-R18）。
<a id="fev-q8"></a>
- **FEV-Q8**：照片不設張數上限，儲存容量、配對備份與還原屬 `pilot-deployment`（[PR-12](../../intents/02-principles.md#pr-12)、[G-10](../../intents/05-open-questions.md#g-10)）。
<a id="fev-q9"></a>
- **FEV-Q9**：[KD-34](../../intents/03-decisions-and-stack.md#kd-34) 餘項（缺圖能否出報表）與「已被核發報告引用」的判斷來源屬 `report-delivery`；報告內容選取依 [KD-72](../../intents/03-decisions-and-stack.md#kd-72)，本規格定義不可刪除的守門接合點（FEV-R10）。
<a id="fev-q10"></a>
- **FEV-Q10**：同步產生內業版以單一請求完成。若試用顯示照片處理拖慢上傳，再評估非同步產製（寫入工程標示後處理變重，同樣列入評估），屆時需補「產製中／失敗」狀態並同步 `state-machines`。
<a id="fev-q11"></a>
- **FEV-Q11**：`domain-model` 的 `Evidence`、`Evidence Variant` 草稿條目，與 `audit-log`、`inspection-planning`、`field-ui` 的同步，同步方式：`domain-model`、`field-ui` 已在本規格的 PR 同步（負責人直接指示，[#105](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135)）；`inspection-planning` 隨 `completion-validation` 規格同步；`audit-log` 事件目錄依計畫 T5。

## 變更紀錄

- Issue #1307：FEV-R08／FEV-AC11 明列分頁內固定 `1` 相機未返回記號的有限例外；待上傳照片與離線佇列持久化仍禁止。

- 規格澄清（#1302）：FEV-R04 撤除已由 TPL-R38／SHT-R48 取代的增減項次限制，保留穩定識別與照片覆蓋規則。

- 規格澄清（#1042，依 UDS 危險操作分級）：照片刪除入口改到修改頁底部的「危險操作」區（FEV-R15、FEV-AC22），現場編修畫面的取消與下一步改為底部操作列；只改既有條文文字，不新增 R／AC 編號，API 與權限不變。
- 2026-11-29（意圖變更，程式行為由 [#842](https://github.com/speko-tw/inspect-flow/issues/842) 接續）：依 [#871 裁定留言](https://github.com/speko-tw/inspect-flow/issues/871#issuecomment-7254297543)與[#95 留言](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)調整 FEV-R03、R10、Q13、AC15、AC31 與引用照片維運邊界，含 409 情境；照片凍結裁定日期為 2026-11-27（[來源](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)）。

- 範圍變更（負責人指示，#837）：新增預設開啟、可切換的標示外框，連同合成、預覽、完整圖層快照及歷程在同一 PR 落地。依據：[2026-11-17 指示與同 PR 授權](https://github.com/speko-tw/inspect-flow/issues/837)。

- 規格澄清（#705）：現場照片入口更新為 `/tasks/:taskId`（v0.8.0 起改為 `/sheets/:sheetId`）；本規格 API 路徑不變，計畫同步記錄路由基準。

- 建立規格草稿：現場版與內業版、覆蓋規則、上傳契約、刪除與作廢、權限與 UI 驗收；並納入 v0.3.1 走查補充 — [#105](https://github.com/speko-tw/inspect-flow/issues/105)
- 第 1 輪審查後修訂（規格澄清與待裁定標註，行為與範圍的定案仍待負責人）：統一錯誤檢查順序並拿掉 `evidence.photo_locked` 的「已完成」；AC01 改為回應不含儲存鍵且 schema 無 BLOB；冪等納入請求指紋；新增上傳與作廢並行的鎖定與重驗（FEV-R21）；現場端 `item_id`、`point_ids` 宣告為延伸；FEV-R19 縮為現場詳情與內業計畫頁；補已取消 Task 情境；稽核標註 ALG-R16／R24；補 API 缺口；列出六項待負責人裁定（FEV-Q1、Q6、Q12～Q15）— [#105](https://github.com/speko-tw/inspect-flow/issues/105)
- 依負責人裁定定案六項待裁定（FEV-Q1、Q6、Q12～Q15），並對齊權限模型與 KD-51：新增 FEV-R22 內業版工程標示（寫進影像像素；欄位已依 #588 補齊，見本次澄清）、改寫 FEV-R03、D4、D5、D20、D21、AC30、AC31；FEV-R04、R11、R20 與 AC16、AC17、AC26、AC27 改為定案內容（點位帶 `id`、有效照片算已有結果、已取消 Task 恢復時才作廢）；FEV-R10 補報告引用先鎖定；FEV-R12 改為兩層權限（`inspection.use` 加專案動作碼）；FEV-R13 拍照者取上傳者身分快照，新增 FEV-Q16（拍攝時間不可信）；FEV-R19 納入「近期已完成」區，同步修改 `field-ui` FUI-R05、FUI-AC01。範圍變更（負責人指示，#105）— [負責人直接指示](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093842135)、[FEV-Q1 補充](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6093900115)
- 第 2 輪審查後修訂（規格澄清，行為與裁定不變）：FEV-R22、D4 改為「必須能包含工程標示，規則啟用前不加標示」；D21、AC31 寫明維運指令的操作者與範圍；FEV-R12 寫明預建角色初始內容與讀取碼的外部可用規則；FEV-R03、R04、R09 與資料規則補與 `completion-validation` 對齊的例外句；裁定依據連結改指[裁定紀錄留言](https://github.com/speko-tw/inspect-flow/issues/105#issuecomment-6094452625)；刪除不存在的 KD-60 引用；狀態改為已凍結 — [#105](https://github.com/speko-tw/inspect-flow/issues/105)
- 規格澄清（[#542](https://github.com/speko-tw/inspect-flow/issues/542)）：intents 整併後，已裁定的 OQ／G 與被取代的 KD 引用改指新位置，開工門檻比對改列仍擋門檻的 G-06、G-07 與已併入決策的原門檻項目；只改引用與依據欄，不改需求、驗收條件與狀態 — [#542](https://github.com/speko-tw/inspect-flow/issues/542)

- 範圍變更（負責人裁定，#588）：依[最終修正裁定](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6231300749)與[承攬／監造同欄裁定](https://github.com/speko-tw/inspect-flow/issues/588#issuecomment-6227875723)定案五欄、來源、到分鐘時間與同欄規則，清除待決文字；新增 FEV-AC32 及來源／版面設計。第 2 輪依負責人裁定補 CMV-R11 更正取代與 CMV-R13 改善照片來源、設定檔時區（預設 Asia/Taipei）、14 px／480 px 可讀性下限與缺字替代符號＋碼位警示，不因缺字阻斷證據上傳；新增 FEV-AC33～AC34，同步 T1／T2／T4／T6／T10 與驗收表。來源分支、字級與缺字處理屬規格設計，理由見工程標示節；原型給負責人看後可調。

- 規格澄清（#588，整合 v0.5.2 main）：保留 #765 對兩版照片、唯讀／現場導覽的最新意圖；Point／Field 穩定 ID 已由 #595 落地，唯讀碼分類已由 #576 落地，本規格只接續照片關聯與標示，不重做既有契約。#550 仍為後續依賴，未宣稱外部寫入角色範圍已完成。

- 規格澄清（#588，PR #788 第 1 輪審查）：依 CMV-R13 與改善上傳端點的 `point_id` 契約，改善照片標示沿 `result_id` 追溯有效不符合結果、其項目需求快照與所屬 Task；移除「無對應項目時印任務名稱」備援及其正常驗收情境。同步既有 FEV-AC34 與計畫，不新增、刪除或重用 R／AC 編號。依據：[審查意見](https://github.com/speko-tw/inspect-flow/pull/788#discussion_r4430631524)。

- 範圍變更（負責人裁定，#795）：FEV-R22 改為圖層資料與照片內合成；新增 R23～R25、AC35～AC37，同步 R02／R07／R14／R16／R18 及 AC02／AC03／AC21／AC30～AC34、資料／API／稽核。現場依追加指示僅旋轉、亮度、比較及圖層開關／四角，精細操作全移內業；T6 已由負責人核可（2026-10-31，[核可紀錄](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6541229921)）。[負責人裁定 #795](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540663667)、[現場簡化追加](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540746073)。

- 範圍變更（負責人裁定，#795）：同步 R02／R03／R18／R22～R25、AC01／AC02／AC09／AC30／AC33～AC37、資料／讀取歷程／錯誤邊界／上傳極小容納及拉直重現；亮度倍率為 1+v/200，OFFICE 是下載／報告的保存影像。圖層關閉時，內業版仍照常保存（內容等同套用內業影像參數的照片），不違反 PR-05。指定 intents 與稽核目錄同 PR 同步，原型 HTML保持原樣；T6 核可不撤回。依據：[本輪審查決定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6541659296)；原[圖層](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540663667)、[現場簡化](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6540746073)與[T6 核可](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6541229921)。

- 範圍變更（負責人裁定，#795）：所有自動產生內業版路徑共用容納退讓；省略或未改 layer 沿用實際尺寸基準，只有主動新圖層幾何不足才拒絕；同步重設雜湊、AC33 對應、現場亮度烘入與意圖範例／標題。R／AC 編號不新增、刪除或重用。依據：[第二輪複驗收尾決定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6542349767)。

- 範圍變更（負責人裁定，#795）：即拍為主、可用相簿並在內業標示；0.6.x 維持線上，離線下一版另案 #811。依據：[照片來源與離線裁定](https://github.com/speko-tw/inspect-flow/issues/795#issuecomment-6542925874)。

- 規格設計（非負責人裁定，試用後可調）：R26～R27、AC38～AC39 採必填 `capture_source` 與冪等指紋、壓縮前最小讀取 EXIF `DateTimeOriginal`（不保存 EXIF）、空時間或絕對差超過 10 分鐘的內業標示；上傳中也提示離頁，站內頁內確認與 `beforeunload` 分流。移除原 `captured_at` 晚於伺服器超過 5 分鐘回 422 的限制，是為了不因手機時鐘差異阻擋現場上傳，改由 R27 提示；格式錯誤仍回 422，標示板檢驗時間當時定為該次伺服器上傳時間（#588），後經 #1151 改為優先拍攝時間、缺值時取上傳時間並標明（FEV-Q16）。首次／更正／改善均使用該次來源與時間；新 FIELD 與同 FIELD 尺寸基準、預選尺寸與只開面板不寫回的驗收同步補齊。

- 規格澄清（#791）：錯誤原因沿用 APIError 的字串陣列 details，原因位於 `error.details[0]`，不另設 reason 物件；不改錯誤碼、HTTP 狀態或檢查順序。

- 規格澄清（負責人裁定，#791）：工程標示改用上游未修改的 Noto Sans TC 繁中區域版 Regular（Sans2.004），取代完整 CJK TC 字庫；字型與 OFL、來源／SHA-256 一起打包。罕用姓名字及簡體／日文專有字形若不在字庫內，仍以 `?` 替代並記缺字 Unicode 碼位警示，不阻斷上傳，完整來源文字保留；不啟用系統 fallback，不改既有缺字／隱私規則。

- 規格澄清（#820）：補讀取端儲存錯誤與目前像素上限的分界；新增 FEV-AC40，縮圖及原尺寸共用完整解碼檢查與並行名額，原尺寸檢查後仍串流保存位元組。

- 範圍變更（負責人指示，#844）：依[負責人裁定](https://github.com/speko-tw/inspect-flow/issues/844#issuecomment-6997749486)，後端驗證新 FIELD 長邊至多 2560 px，檔頭超限即於完整解碼前回 422 `evidence.invalid_image`／`pixels`；更新 FEV-R06、D2 與 FEV-AC07。既存大圖讀取及內業編修不追溯套用；不改 SQLite 鎖範圍。

- 規格澄清（#845 F01／F02／F07）：上傳與內業編修等待本文或影像名額後，實際寫入前重新查詢有效權限與帳號狀態，不沿用請求快取；依 FEV-R26／D2 明確定義新 FIELD metadata 拒收契約與 FEV-AC07；FEV-Q3 引用已定案的 FEV-R09，不新增決策。
- 規格澄清（#862）：Safari／WebKit canvas 可能輸出 APP1／APP13；FEV-R02 明定前端於 SHA-256 前移除 APP1、APP13、COM，其他 JPEG 位元組不變，D2 理由同步說明後端仍拒絕直接 API 傳入的 metadata。

- 規格澄清（#848）：內業檢驗時間依照片保存的 OFFICE 規則時區顯示；舊資料缺值沿用部署設定並標示時區。後續依 FEV-Q16 確認下載檔名時間取 `labels.uploaded_at`，並沿用 API 有效時區，與工程標示時間一致；不改檔名格式。協調者的實作判斷，非負責人裁定。

- 規格澄清（#855、#863）：依協調者依現行 FEV-Q16／FEV-AC32 所作判斷，補明無效時區回退、畫布預覽不帶時區尾綴、下載時間缺值顯示「未記錄」，並將清單／詳情項次序號、更新回應欄位差異與有效時區契約寫清楚；此為規格澄清，非負責人裁定。

- 範圍變更（負責人指示，#946）：依[負責人裁定（2026-12-07，issue 內文）](https://github.com/speko-tw/inspect-flow/issues/946)，與程式同一個 PR 落地。系統帳號（內建 `admin`）上傳的照片，標示的檢驗人員與現場、內業卡片的上傳者一律顯示「系統管理員」，「未記錄」只留給真的缺資料；同步 FEV-R13、工程標示五欄表、FEV-AC32，不新增、刪除或重用 R／AC 編號。系統帳號依 DOM-R50 沒有姓名，因此身分快照不改，由顯示層換成固定文字；`GET /me` 新增 `is_system` 讓上傳預覽與保存一致。已保存照片的標示影像不追溯重畫。
- 範圍變更（負責人指示，#944）：依[負責人指示紀錄](https://github.com/speko-tw/inspect-flow/issues/944#issuecomment-7499843104)，FEV-R06 補「EOI 之後不得有任何位元組」並新增原因碼 `trailing_data`，適用現場上傳、改善上傳與更正取代，已保存照片不追溯；縮圖規則補「帶 `max_edge` 一律重新編碼、原尺寸路徑維持保存版本（FEV-R22）」，同步 D2、D12、FEV-AC07、FEV-AC40；規格與程式在同一個 PR 落地，不新增、刪除或重用 R／AC 編號。

### 標示一致性補充驗收（#834、#829、#837）

- FEV-AC32：空字串與 null 均與後端缺值一致；驗證無效時間、歷程時間缺值、空白／拼錯部署與保存時區、合法保存時區不受部署設定覆蓋，以及非預設時區 API 讀回／畫面顯示。內業卡片、圖片替代文字、大圖標題、編修器與下載檔名均以 `labels.uploaded_at` 及每張照片有效時區顯示相同檢驗時間，舊資料缺少保存時區時沿用部署設定；`captured_at` 與 `labels.uploaded_at` 不同時，OFFICE 工程標示圖層優先顯示拍攝時間並標「拍攝時間」、缺值回退上傳時間並標「上傳時間」（#1151），其餘畫面與檔名維持上傳時間；`captured_at` 另用於 R27 非即時拍攝判斷，檔名格式不變。
- FEV-AC33／AC35：227×227 預覽與已上傳卡片不畫標示且有提示；以 215～232 短邊矩陣對齊後端非單調門檻，並保留一般照片正向案例。
- FEV-AC30／AC36：深色底、白底黑字各驗外框開／關、預覽與輸出幾何不變、FIELD 不變；歷程含外框前後值，重送相同設定不新增圖層事件。桌面與 360px 真後端截圖。

- 規格澄清（#878，CMV T3）：依既定擴充責任將照片錯誤原因改為 `error.details.reason`；原因碼、狀態碼與檢查順序不變。前端同時接受舊字串陣列。

- 規格澄清（#879，協調者判斷，非負責人裁定）：FEV-AC15 的完成後照片更正端點在非完成狀態沿用 CMV 的 `inspection_result.task_locked`，與完成驗證規格一致；一般照片上傳／刪除的既有錯誤碼不變。
- FEV-AC32（#946）：系統帳號與一般帳號各上傳一張。系統帳號的 `labels.uploader_name`、現場與內業清單／詳情的 `uploaded_by.name_zh`、現場上傳預覽（`GET /me` 的 `is_system`）、現場與內業卡片文字皆為「系統管理員」；身分快照 `name_zh` 仍為空；一般帳號維持姓名。缺姓名的非系統資料仍顯示「未記錄」。


- 範圍變更（負責人直接指示，#999）：依[核可原型與照片編修裁定](https://github.com/speko-tw/inspect-flow/issues/999#issuecomment-7556525960)，手機現場照片兩階段的主要操作列固定於底部；更新 FEV-R15／FEV-AC22，R04、R05、R23、R26 的業務規則維持不變。

- 規格澄清（#1003，全系統視覺規則）：FEV-R15 的底部操作列依 UDS-R24（文流內 sticky）；FEV-R25 明定內業編修器為專用版型、不套用 UDS-R24 與按鈕列靠右規則；FEV-R10、R23 的刪除鎖定與乾淨現場版保留，刪除確認依 UDS-R26（軟刪除，不得寫「無法復原」）。

### 改善照片的共用上傳前處理（#1009 第一批）

FEV-R02、R06、R26與CMV-R13：內業改善照片也使用現場共用前端管線，
將瀏覽器可解碼的JPEG、PNG、WebP重新編碼為JPEG、縮放到長邊不超過2560，
並移除metadata與尾端資料。captured_at於清理前讀取、capture_source為library；
後端仍只接受既有乾淨JPEG契約，不放寬中繼資料或尺寸驗證。

- 範圍變更（負責人裁定，#1071）：FEV-R09、R10、R12、R13、R16、R24 與 FEV-AC01、AC02、AC13、AC14、AC29、AC36 改依固定角色：有效照片專案查閱人員以上可讀，作廢與歷史照片查核人員以上可讀，現場寫入限查核人員以上，內業編修限工程師以上；照片雜湊、引用與保留不變式不變。來源：[#1071](https://github.com/speko-tw/inspect-flow/issues/1071)。
- 規格澄清（#1151，負責人試用回饋 2026-12-17）：工程標示時間優先採 `captured_at`，缺值時以伺服器上傳時間回退並標明「上傳時間」；時間沿用既有有效 `label_timezone` 與 API 欄位。更新 FEV-Q16、FEV-R22、FEV-AC32、FEV-AC39；既有 `captured_at` 非即時拍攝判斷與上傳驗證不變。
- 範圍變更（負責人指示，#1308）：負責人 2027-01-01 同意在 v0.8.0 發版前讓照片標示更清楚（[#1269](https://github.com/speko-tw/inspect-flow/issues/1269)、[#1308 留言](https://github.com/speko-tw/inspect-flow/issues/1308#issuecomment-8062985014)）：字級由短邊 2.2% 放大到 3.4%、深底不透明度 0.66 降到 0.57、列高隨行數、「檢驗項目」加印檢查項目名稱或編號（規則版本 `field-evidence-label-v3`）。同步 FEV-R22、工程標示節、下載檔名用語與 FEV-AC34，新增 FEV-AC41。既有照片不自動重算，已核發報告不變。取值、省略方式與精確比例為規格設計。

## #1249 操作補充

相簿多選共用設定與逐張處理（#1249，協調者判斷，可推翻）：沿用 FEV-R04 的同一項目對應規則及 FEV-R06～R08 單張 API、雜湊、冪等與重試。拍照及相簿單選維持原編修流程，多選先逐張解碼成 320px 縮圖並釋放原圖；確認共用或逐張歸屬／註記後，逐張產生現場版、至多兩個單張請求並行。張數不設上限，不新增批次 API、持久化原檔或離線／背景佇列；畫面就地說明單張預設 30 MB、格式由伺服器檢查、切換 App 可能暫停與關閉後無法接續。成功的保留，失敗的單獨重送同一請求。多選使用原始方向與亮度；需要調整時改為單選編修。


### PR #1254 第 1 輪修正

協調者判斷，可推翻，非負責人裁定：相簿個別設定逐欄覆寫，收合仍顯示每張實際對應。移除確認置於該張列內，標明序號／檔名，移除後焦點到鄰張；捨棄整批確認在 sticky 操作列前並保留捲動邊距。其餘已入上傳後移除最後壞檔直接完成，無入列則返回清單，不保留錯誤或未上傳警告。壞檔移除後改選；網路失敗可全部重送，各張仍沿原冪等鍵與同一份請求。

驗收先留各意見 RED，再以相關元件／頁面測試及真後端 Chrome 375／1280 驗證；完整 gate 交 CI，不新增 migration 或稽核事件。


- 範圍變更（意圖 #1302，v0.8.0）：FEV-R09～R11、R13、R19、R20 改為查驗單用語並對齊 KD-55／KD-87（已完成與已作廢的單不動、有照片即有紀錄）；FEV-R22 的「檢驗項目」欄改取分項名稱，已合成照片上的字不重畫；專案狀態守門的錯誤碼改為沿用專案生命週期守門；AC12、16、17、19、26～28、31 同步改寫 — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)
- 範圍變更（#1302，第 2 次示範畫面對照）：FEV-R02、R08 改為拍完直接進上傳佇列、編修選用、站內離頁不問（只有關閉分頁或重新整理才提醒） — [#1302](https://github.com/speko-tw/inspect-flow/issues/1302)

規格澄清（協調者判斷，非負責人裁定，#1307）：照片需求尚未載入時選取的相機或相簿照片及項目選擇保留在目前分頁記憶體；載入中或失敗時都可重新載入及確認捨棄；重載會取消舊讀取，過時回應不得覆蓋新結果。每次復線事件只自動重讀一次，沒有事件或使用者操作時不自行重試，成功後接回原流程。捨棄確認期間的背景重讀失敗不得移走確認框焦點。只有需求已載到但項目不存在，才提示檢查表已更新；捨棄照片須確認，離頁提示沿用原流程。不新增持久儲存或離線上傳佇列（FEV-R08、R15）。
