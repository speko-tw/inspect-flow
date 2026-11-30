# 未定案議題（Open Questions）

**這份文件回答**：哪些議題還沒有定案，以及本資料夾（尤其 [02-principles.md](02-principles.md)）為釐清這些落差暫定採用的實作基線。
**什麼時候讀**：規劃 Domain Model／API 之前；遇到「文件沒寫清楚」或「兩處說法對不上」時，先來這裡查有沒有已知的落差紀錄，不要把自己的假設當成既定事實。

本文件只列仍待決的議題；議題一經裁定，就併入對應的決策（[03-decisions-and-stack.md](03-decisions-and-stack.md)）或原則，並從這裡移除，編號不重用。「目前暫定」記錄來源傾向或本文件的暫定判讀，**均待團隊確認**。

## A. 報告與交付待決

<a id="oq-07"></a>

### OQ-07：正式報表樣板匯入格式與缺圖處理（部分裁定）

**裁定**：查驗是一套共通流程，建立查驗時**不得**選定或處理輸出報表樣板；報表是獨立功能模組並使用內業版圖片（[KD-41](03-decisions-and-stack.md#kd-41)、[KD-34](03-decisions-and-stack.md#kd-34)、[KD-35](03-decisions-and-stack.md#kd-35)）。報告範圍、選取內容、樣板與欄位帶入、文件編號及版次的一般規則已定（[KD-72](03-decisions-and-stack.md#kd-72)）。討論見 [#77](https://github.com/speko-tw/inspect-flow/issues/77)。

**未定**：具體匯入格式；報告是否呈現「照片已調整」（[OQ-19](#oq-19)）；缺圖時是否允許出報表。結果與嚴重度的呈現由樣板欄位對應決定，簽名欄空白並列印後親簽、角色由樣板決定。

**關聯註記**：報表種類由任務的檢查層級決定（自主檢查表、抽查（驗）紀錄表），表單類別（施工、材料設備、設備運轉測試）預設依查核項目帶入，已決定（[KD-51](03-decisions-and-stack.md#kd-51)）；報表樣板匯入格式仍待決；MVP 簽名欄採空白欄位、列印後親筆簽名，角色由樣板決定（依 KD-75）（[#77](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7267532159)）。

**為什麼要先決定**：影響 [KD-05](03-decisions-and-stack.md#kd-05)（DOCX/PDF 核心交付物）與 [04-glossary.md](04-glossary.md) `Report` / `Report Template` 的完整欄位設計。

**選項**：樣板匯入格式與缺圖處理有多種可能方案，留待團隊依 `report-delivery` 提案討論；MVP 樣板與簽名欄已依 KD-75 裁定，其他簽核流程另行裁定。

**目前暫定**：§30 Phase 9（路線圖的 Phase 8）要求保存文件編號、版次、報告範本版本、產製者與時間、DOCX／PDF 儲存鍵、資料快照及 SHA-256，見 [KD-05](03-decisions-and-stack.md#kd-05) 與 [PR-06](02-principles.md#pr-06)。§20.6 建議 `status` 欄位；核發不需送審已決定（[KD-57](03-decisions-and-stack.md#kd-57)），其他簽核流程另行裁定；MVP 簽名欄依 KD-75。

**誰決定、何時**：樣板匯入格式由團隊依 `report-delivery` 規格提出方案；業主／標案的其他簽核流程另行裁定。

**影響的原則**：[KD-05](03-decisions-and-stack.md#kd-05)、[PR-06](02-principles.md#pr-06)、[KD-41](03-decisions-and-stack.md#kd-41)。

**依據**：議題背景為架構基準 §0、§15、§20.3–20.12、§20.19、§20.21、§38 Report；部分裁定為負責人決定（#77，2026-09-28；[2026-11-30 裁定留言](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7267532159)）；報告範圍與選取規則依 [#871 報告通則裁定](https://github.com/speko-tw/inspect-flow/issues/871#issuecomment-7254297543)，引用照片凍結依 [#95 負責人裁定](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)。


<a id="oq-19"></a>

### OQ-19：報告是否需要在文件上標示「照片已調整」？

**為什麼要先決定**：影響報告版面設計與是否需要在 Report View Model 增加對應欄位。

**選項**：顯示／不顯示。

**目前暫定**：是否顯示由業主／標案規範決定，但系統內部至少要記錄現場版與內業版各自的建立者、時間與雜湊（[PR-08](02-principles.md#pr-08)），以及內業版的編修操作，供日後稽核需要時完整提出。

**誰決定、何時**：業主／標案規範；時間未指定。

**影響的原則**：[PR-05](02-principles.md#pr-05)、[PR-08](02-principles.md#pr-08)。

**依據**：架構基準 §13A.10

## B. 技術與維運待決

<a id="oq-18"></a>

### OQ-18：正式伺服器規格、Staging 環境是否建置、磁碟門檻告警比例、正式環境是否允許建立測試資料？

**為什麼要先決定**：影響正式部署與維運（[#109](https://github.com/speko-tw/inspect-flow/issues/109)）的具體內容；已落地的試用安裝見 [docs/deployment/pilot-install.md](../deployment/pilot-install.md)。這些待決事項不影響本資料夾所述的架構原則。

**選項**：各子題各自的方案（伺服器規格層級／是否建置 Staging／磁碟告警比例／是否允許測試資料）。

**目前暫定**：伺服器規格明言「應由 Pilot 實測資料決定，不要在尚無實測資料前過度估算」；Staging 環境為「若資源允許」的選配項；磁碟門檻僅以「例如 80% warning／90% critical」示意；正式環境是否允許建立測試資料「應由團隊定義」。

**誰決定、何時**：團隊；伺服器規格待 Pilot 實測資料，其餘未指定。

**影響的原則**：無。

**依據**：架構基準 §22.3、§22A.6、§22A.8、§22A.18

## C. 來源內部不一致與缺漏

以下議題不是「尚未討論」，而是架構基準在不同章節給出彼此對不上的說法（[G-10](#g-10) 是例外：它是來源**缺漏**——三處要求分開看都成立，只是沒有任何一處把它們寫在同一句話裡，見該則說明）。此處只並陳立場或標出缺漏，**不代為裁決**；由負責人裁定後併入對應 KD，並從本節移除。

<a id="g-07"></a>

### G-07：報告快照的草稿更新實體邊界仍待規格整合（部分裁定）

**關聯註記**：[#313](https://github.com/speko-tw/inspect-flow/issues/313) 提到簽認屬 [#77](https://github.com/speko-tw/inspect-flow/issues/77)；簽認時點與報告版次／快照的關聯由報告規格處理。這只是關聯，**不是**裁定。

**已裁定**：已核發版本所收錄的照片內容由該版報告檔與快照固定且可重現，不新增 Evidence 圖片版本；草稿不鎖照片，照片異動後標示過期並於核發前重新產生。依據：[負責人裁定（#95 留言）](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)，見 [PR-06](02-principles.md#pr-06)。

**為什麼要先決定**：仍須界定草稿重新產生時 Report 實體、文件檔與草稿快照如何更新；已核發內容的不可變邊界已定。

**待規格採納**：架構基準 §20.13、§20.16–20.18 未說明草稿重新產生是否沿用同一個 `Report` 實體，以及 DOCX、PDF 與草稿快照的更新邊界。`report-delivery` RPT-R12 提出沿用同一草稿 `Report` 實體與版次、每次重產另建產製嘗試及快照的方案；此為規格設計，仍待團隊審查採納，非負責人裁定。此處不重新開放已核發版本照片內容的凍結規則。

**目前暫定**：以 RPT-R12 提案作討論基線，合併採納前仍屬未定。

**誰決定、何時**：負責人已於 #95 裁定核發照片與草稿過期規則；草稿實體邊界由規格整合。

**影響的原則**：[KD-05](03-decisions-and-stack.md#kd-05)、[PR-06](02-principles.md#pr-06)。

**依據**：架構基準 §20.7、§20.13、§20.16–20.18；照片凍結依[負責人裁定（#95 留言）](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)。


<a id="g-10"></a>

### G-10：來源缺漏：備份範圍（並非互相矛盾，而是來源未把三者寫在同一句）

**為什麼要先決定**：[PR-12](02-principles.md#pr-12) 為此補上一個整合決策：備份範圍涵蓋 Database、範本檔案、現場版與內業版照片（依 [KD-32](03-decisions-and-stack.md#kd-32)，不另存拍攝原圖）、已核發 DOCX／PDF，並定義一致性邊界；但這是本文件的整合結果，不是來源文件單一章節的明文規定，團隊應確認此整合範圍是否即為預期範圍。

**選項**（缺漏說明，非對立立場）：§23（Backup）明確要求「照片與 Database 必須視為同一套業務資料」， 只點名這兩者需要一致對應的備份策略；§22.12（Persistent Volumes）與 §20.5／§20.15 把 Database、 Photos、Reports 三者並列為「至少需要持久化」；§22A.10（Rollback）另要求 Storage Backup Strategy。三處沒有任何一處把「資料庫＋照片＋報表必須一致備份」逐字寫在同一句話裡——這是來源**缺漏**，不是兩條互相矛盾的規則。

**目前暫定**：[PR-12](02-principles.md#pr-12) 暫採整合範圍為準，待團隊確認。

**誰決定、何時**：團隊；時間未指定。

**影響的原則**：[PR-12](02-principles.md#pr-12)。

**依據**：架構基準 §20.5、§20.15、§22.12、§22A.10、§23

<a id="gate"></a>
## D. 開工門檻（Domain Model／API 契約凍結前必須裁定）

未解除的項目仍須先有單一答案，才能讓不同實作者做出相容實作。其餘原門檻項目（原圖來源、報告選圖與核可、Result 語意、權限模型、照片流程、Evidence 刪除、照片上傳、影像編輯、Result 欄位、報告治理）都已裁定，記錄在 [KD-32](03-decisions-and-stack.md#kd-32)、[KD-34](03-decisions-and-stack.md#kd-34)、[KD-35](03-decisions-and-stack.md#kd-35)、[KD-54](03-decisions-and-stack.md#kd-54)、[KD-57](03-decisions-and-stack.md#kd-57)、[KD-61](03-decisions-and-stack.md#kd-61)～[KD-65](03-decisions-and-stack.md#kd-65)、[KD-69](03-decisions-and-stack.md#kd-69)，不再擋門檻。

**定方向、歸屬另裁，不擋 MVP 凍結**：

- interval（查核間距）的歸屬：MVP 方向已定——不設 interval，`template-system`、`domain-model` 的 MVP 凍結範圍不需要為 interval 保留欄位（[KD-36](03-decisions-and-stack.md#kd-36)）；未來若提出選用功能，其歸屬與快照規則屆時另行裁定，在那之前不擋門檻。

**仍在擋門檻**：

- **[G-07](#g-07)（部分裁定）**（報告快照與草稿更新實體邊界）：已核發照片內容固定及來源異動後草稿過期已裁定；核發、不送審與新版取代依 [KD-57](03-decisions-and-stack.md#kd-57)、[KD-74](03-decisions-and-stack.md#kd-74)。草稿重產沿用同一 Report 實體與版次是 RPT-R12 規格設計提案，仍待團隊審查採納；此待決項只限制 Report 規格，不代表其他實體一律受阻。

[README.md](README.md) 亦連結至本節；規劃 Domain Model／API Specification 前，請先確認上列項目是否已有團隊裁定的答案。本節的「凍結」對應規格文件的「已凍結」狀態，以及「部分凍結」規格標頭列出的凍結範圍（見 [docs/specs/README.md](../specs/README.md)）；門檻未裁定前，確認與門檻無關的實體得先凍結，其餘維持草稿（做法見 [docs/specs/README.md 部分凍結](../specs/README.md#partial-freeze)）。

此處「API 契約」指資源層端點契約（各功能規格與 `domain-model` 定義的資源、欄位與端點），不含只定義跨端點共用慣例（路徑前綴、內容型別、錯誤 envelope、分頁、時間格式、ID 表示法等）的 `api-conventions`（依據：負責人決定，PR #30，2026-09-26）。
