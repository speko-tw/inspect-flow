# 未定案議題（Open Questions）

**這份文件回答**：哪些議題還沒有定案，以及本資料夾（尤其 [02-principles.md](02-principles.md)）為釐清這些落差暫定採用的實作基線。
**什麼時候讀**：規劃 Domain Model／API 之前；遇到「文件沒寫清楚」或「兩處說法對不上」時，先來這裡查有沒有已知的落差紀錄，不要把自己的假設當成既定事實。

本文件只列仍待決的議題；議題一經裁定，就併入對應的決策（[03-decisions-and-stack.md](03-decisions-and-stack.md)）或原則，並從這裡移除，編號不重用。「目前暫定」記錄來源傾向或本文件的暫定判讀，**均待團隊確認**。

## A. 報告與交付待決

<a id="oq-07"></a>

### OQ-07：正式報表樣板匯入格式與缺圖處理（部分裁定）

**裁定**：報告以單一專案查核紀錄為範圍；選取內容、樣板及欄位帶入、文件編號與版次依 [KD-72](03-decisions-and-stack.md#kd-72)。核發、不送審及錯誤時以新版取代舊版依 [KD-57](03-decisions-and-stack.md#kd-57)、[KD-75](03-decisions-and-stack.md#kd-75)。照片使用內業版，查驗流程與報表樣板分離，依 [KD-34](03-decisions-and-stack.md#kd-34)、[KD-35](03-decisions-and-stack.md#kd-35)、[KD-41](03-decisions-and-stack.md#kd-41)。簽名欄留白、列印後親簽且角色由樣板決定，依 [KD-76](03-decisions-and-stack.md#kd-76) 與 [#77 負責人裁定](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7267532159)。結果與嚴重度呈現依據見 [KD-72](03-decisions-and-stack.md#kd-72)。

**部分裁定**：樣板匯入格式依負責人於 [#77 留言](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7331067154) 裁定採選項 A「受限文字標記」；具體語法契約見 `report-delivery` RPT-R06。**未定**：缺圖時是否允許出報表；報告是否標示「照片已調整」（[OQ-19](#oq-19)）。

**為什麼要先決定**：影響 [KD-05](03-decisions-and-stack.md#kd-05)（DOCX/PDF 核心交付物）與 [04-glossary.md](04-glossary.md) 中 `Report`／`Report Template` 的完整欄位設計。

**誰決定、何時**：樣板匯入語法由負責人於 2026-12-02 裁定；缺圖規則由團隊決定，時間未指定。

**影響的原則**：[KD-05](03-decisions-and-stack.md#kd-05)、[PR-06](02-principles.md#pr-06)、[KD-41](03-decisions-and-stack.md#kd-41)。

**依據**：架構基準 §0、§15、§20.3–20.12、§20.19、§20.21、§38；負責人裁定 [#77 留言](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7267532159)、[#94 留言](https://github.com/speko-tw/inspect-flow/issues/94#issuecomment-7267531825)、[#871 報告通則](https://github.com/speko-tw/inspect-flow/issues/871#issuecomment-7254297543)、[#95 照片凍結](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)。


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

### OQ-18：正式伺服器規格、Staging 環境是否建置、磁碟門檻告警比例、正式環境是否允許建立測試資料？（部分裁定）

**已裁定**：不另設測試主機，每次升級在同一台主機的隔離區演練，正式機只升級一次；正式機不寫測試資料，需要登入測試時只在維護時段進行（[#86 負責人裁定，2026-12-08](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7509424744)）。告警推播先用 email，磁碟 >85% 為警告、>95% 為嚴重；主機時間同步（NTP）需要，但不列為現階段上線阻擋條件，排在 0.10.x（[#86 負責人裁定，2026-12-13](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656264264)）。規則落在 `pilot-deployment` 規格的 PDP-R11～PDP-R13、PDP-R30、PDP-R31、PDP-R35。

**未定**：伺服器規格與資料量門檻（待部署端補 `/data`、`/uploads` 的大小與週成長實測數據）；磁碟告警的其餘補充規則。

**為什麼要先決定**：影響正式部署與維運（[#109](https://github.com/speko-tw/inspect-flow/issues/109)）的具體內容；已落地的試用安裝見 [docs/deployment/pilot-install.md](../deployment/pilot-install.md)。這些待決事項不影響本資料夾所述的架構原則。

**選項**：各子題各自的方案（伺服器規格層級／是否建置 Staging／磁碟告警比例／是否允許測試資料）。

**目前暫定**（僅未定部分）：伺服器規格明言「應由 Pilot 實測資料決定，不要在尚無實測資料前過度估算」，暫以 2 核、4 GB、SSD 為最低建議（協調者整理，非負責人裁定）。

**誰決定、何時**：團隊；伺服器規格待 Pilot 實測資料，其餘未指定。

**影響的原則**：無。

**依據**：架構基準 §22.3、§22A.6、§22A.8、§22A.18

## C. 來源內部不一致與缺漏

以下議題不是「尚未討論」，而是架構基準在不同章節給出彼此對不上的說法（[G-10](#g-10) 是例外：它是來源**缺漏**——三處要求分開看都成立，只是沒有任何一處把它們寫在同一句話裡，見該則說明）。此處只並陳立場或標出缺漏，**不代為裁決**；由負責人裁定後併入對應 KD，並從本節移除。

<a id="g-07"></a>

### G-07：報告快照的草稿更新實體邊界仍待規格整合（部分裁定）

**關聯註記**：[#313](https://github.com/speko-tw/inspect-flow/issues/313) 提到簽認屬 [#77](https://github.com/speko-tw/inspect-flow/issues/77)；簽認時點與報告版次／快照的關聯由報告規格處理。這只是關聯，**不是**裁定。

**已裁定**：已核發版本所收錄的照片內容由該版報告檔與快照固定且可重現，不新增 Evidence 圖片版本；草稿不鎖照片，照片異動後標示過期並於核發前重新產生。依據：[負責人裁定（#95 留言）](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)，見 [PR-06](02-principles.md#pr-06)。

**為什麼要先決定**：已核發內容的不可變邊界已定；草稿重產實體與快照邊界已在 RPT-R12 提案，待團隊審查採納。

**待規格採納**：架構基準 §20.13、§20.16–20.18 未說明草稿重新產生是否沿用同一個 `Report` 實體，以及 DOCX、PDF 與草稿快照的更新邊界。`report-delivery` RPT-R12 提出沿用同一草稿 `Report` 實體與版次、每次重產另建產製嘗試及快照的方案；此為規格設計，仍待團隊審查採納，非負責人裁定。此處不重新開放已核發版本照片內容的凍結規則。

**目前暫定**：以 RPT-R12 提案作討論基線，合併採納前仍屬未定。

**誰決定、何時**：負責人已於 #95 裁定核發照片與草稿過期規則；草稿實體邊界由規格整合。

**影響的原則**：[KD-05](03-decisions-and-stack.md#kd-05)、[PR-06](02-principles.md#pr-06)。

**依據**：架構基準 §20.7、§20.13、§20.16–20.18；草稿實體方案為 RPT-R12 規格設計；照片凍結依[負責人裁定（#95 留言）](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7220686472)。


<a id="g-10"></a>

### G-10：來源缺漏：備份範圍（並非互相矛盾，而是來源未把三者寫在同一句）（部分裁定）

**已裁定**：資料庫 RPO 在試營運期間為 24 小時，正式大量使用後資料庫 RPO ≤ 4 小時、RTO ≤ 4 小時，達成 4 小時 RPO 的前提是不停機線上備份（[#98 負責人裁定，2026-12-08](https://github.com/speko-tw/inspect-flow/issues/98)）。異地或異機備份需要，位置由 IT 提供，不列為現階段阻擋條件，排在 0.10.x（[#98 負責人裁定，2026-12-13](https://github.com/speko-tw/inspect-flow/issues/98#issuecomment-7656264579)）。規則落在 `pilot-deployment` 規格的 PDP-R20、PDP-R24、PDP-R27。

**未定**：備份範圍其餘項目（範本檔案、衍生檔、已核發 DOCX／PDF 的封存方式）；範圍仍以下方暫定的整合範圍為準。

**為什麼要先決定**：[PR-12](02-principles.md#pr-12) 為此補上一個整合決策：備份範圍涵蓋 Database、範本檔案、現場版與內業版照片（依 [KD-32](03-decisions-and-stack.md#kd-32)，不另存拍攝原圖）、已核發 DOCX／PDF，並定義一致性邊界；但這是本文件的整合結果，不是來源文件單一章節的明文規定，團隊應確認此整合範圍是否即為預期範圍。

**選項**（缺漏說明，非對立立場）：§23（Backup）明確要求「照片與 Database 必須視為同一套業務資料」， 只點名這兩者需要一致對應的備份策略；§22.12（Persistent Volumes）與 §20.5／§20.15 把 Database、 Photos、Reports 三者並列為「至少需要持久化」；§22A.10（Rollback）另要求 Storage Backup Strategy。三處沒有任何一處把「資料庫＋照片＋報表必須一致備份」逐字寫在同一句話裡——這是來源**缺漏**，不是兩條互相矛盾的規則。

**目前暫定**：[PR-12](02-principles.md#pr-12) 暫採整合範圍為準，待團隊確認。

**誰決定、何時**：團隊；時間未指定。

**影響的原則**：[PR-12](02-principles.md#pr-12)。

**依據**：架構基準 §20.5、§20.15、§22.12、§22A.10、§23

<a id="gate"></a>
## D. 開工門檻（Domain Model／API 契約凍結前必須裁定）

未解除的項目仍須先有單一答案，才能讓不同實作者做出相容實作。其餘原門檻項目（原圖來源、報告選圖與核可、Result 語意、權限模型、照片流程、Evidence 刪除、照片上傳、影像編輯、Result 欄位、報告治理）都已裁定，含報告狀態依 KD-75；記錄在 [KD-32](03-decisions-and-stack.md#kd-32)、[KD-34](03-decisions-and-stack.md#kd-34)、[KD-35](03-decisions-and-stack.md#kd-35)、[KD-54](03-decisions-and-stack.md#kd-54)、[KD-57](03-decisions-and-stack.md#kd-57)、[KD-75](03-decisions-and-stack.md#kd-75)、[KD-61](03-decisions-and-stack.md#kd-61)～[KD-65](03-decisions-and-stack.md#kd-65)、[KD-69](03-decisions-and-stack.md#kd-69)，不再擋門檻。

**定方向、歸屬另裁，不擋 MVP 凍結**：

- interval（查核間距）的歸屬：MVP 方向已定——不設 interval，`template-system`、`domain-model` 的 MVP 凍結範圍不需要為 interval 保留欄位（[KD-36](03-decisions-and-stack.md#kd-36)）；未來若提出選用功能，其歸屬與快照規則屆時另行裁定，在那之前不擋門檻。

**仍在擋門檻**：

- **[G-07](#g-07)（部分裁定）**（報告快照與草稿更新實體邊界）：已核發照片內容固定及來源異動後草稿過期已裁定；核發、不送審與新版取代依 [KD-57](03-decisions-and-stack.md#kd-57)、[KD-75](03-decisions-and-stack.md#kd-75)。草稿重產沿用同一 Report 實體與版次是 RPT-R12 規格設計提案，仍待團隊審查採納；此待決項只限制 Report 規格，不代表其他實體一律受阻。

[README.md](README.md) 亦連結至本節；規劃 Domain Model／API Specification 前，請先確認上列項目是否已有團隊裁定的答案。本節的「凍結」對應規格文件的「已凍結」狀態，以及「部分凍結」規格標頭列出的凍結範圍（見 [docs/specs/README.md](../specs/README.md)）；門檻未裁定前，確認與門檻無關的實體得先凍結，其餘維持草稿（做法見 [docs/specs/README.md 部分凍結](../specs/README.md#partial-freeze)）。

此處「API 契約」指資源層端點契約（各功能規格與 `domain-model` 定義的資源、欄位與端點），不含只定義跨端點共用慣例（路徑前綴、內容型別、錯誤 envelope、分頁、時間格式、ID 表示法等）的 `api-conventions`（依據：負責人決定，PR #30，2026-09-26）。
