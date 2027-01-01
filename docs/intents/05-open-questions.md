# 未定案議題（Open Questions）

**這份文件回答**：哪些議題還沒有定案，以及本資料夾（尤其 [02-principles.md](02-principles.md)）為釐清這些落差暫定採用的實作基線。
**什麼時候讀**：規劃 Domain Model／API 之前；遇到「文件沒寫清楚」或「兩處說法對不上」時，先來這裡查有沒有已知的落差紀錄，不要把自己的假設當成既定事實。

本文件列待決議題及因外部引用而保留錨點的已裁定結論；議題裁定後更新結論並保留原錨點，編號不重用。「目前暫定」記錄來源傾向或本文件的暫定判讀，**均待團隊確認**。

## A. 報告與交付待決

<a id="oq-07"></a>

### OQ-07：正式報表樣板與缺圖處理（已裁定本期範圍）

**已裁定**：報告範圍、選取內容、樣板欄位帶入、文件編號與版次依 [KD-72](03-decisions-and-stack.md#kd-72)；核發、不送審與出新版依 [KD-57](03-decisions-and-stack.md#kd-57)、[KD-75](03-decisions-and-stack.md#kd-75)。照片使用內業版，查驗流程與報表樣板分離，依 [KD-34](03-decisions-and-stack.md#kd-34)、[KD-35](03-decisions-and-stack.md#kd-35)、[KD-41](03-decisions-and-stack.md#kd-41)。簽名欄留白、列印親簽且角色由樣板決定依 [KD-76](03-decisions-and-stack.md#kd-76)。B1 同一報告編號重產為新 attempt、每次有不可變快照、DOCX/PDF 同快照、來源異動使草稿過期；B2 必要照片缺損時產製失敗、不輸出占位；B3 報告不標照片調整並留內部操作者、時間及原圖雜湊。

**仍未定**：受限標記匯入以外的欄位呈現或簽認延伸細節；選配頁「查驗申請單」與「送審面單」的欄位（規格註明待確認）；需要時先由負責人裁定，不自行增設電子簽署。這些細節不重開 B1、B2、B3。

**為什麼要先決定**：影響 [KD-05](03-decisions-and-stack.md#kd-05) 及 Report／Report Template 欄位設計。

**影響的原則**：[KD-05](03-decisions-and-stack.md#kd-05)、[PR-06](02-principles.md#pr-06)、[KD-41](03-decisions-and-stack.md#kd-41)。

**依據**：架構基準 §0、§15、§20.3–20.12、§20.19、§20.21、§38；[#77](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7331067154)、[#95](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7682758889)、[#77 B2](https://github.com/speko-tw/inspect-flow/issues/77#issuecomment-7682759186)、[#87 B3](https://github.com/speko-tw/inspect-flow/issues/87#issuecomment-7682759490)。

<a id="oq-19"></a>

### OQ-19：報告是否標示照片已調整？（已裁定）

**已裁定**：報告不標示照片曾裁切、轉向等調整，也不增加使用者開關；系統內保留操作者、時間與原圖雜湊供稽核。此結論依負責人 B3，見 [KD-78](03-decisions-and-stack.md#kd-78)、[#87 B3](https://github.com/speko-tw/inspect-flow/issues/87#issuecomment-7682759490)。

**影響的原則**：[PR-05](02-principles.md#pr-05)、[PR-08](02-principles.md#pr-08)。
<a id="oq-20"></a>

### OQ-20：業主線上查驗的細節（待決議）

**範圍**：v0.8.1 提供業主線上接受與查驗、成員層級的可見範圍、通知信與簽回檔（見 [版本路線圖](06-versioning-and-milestone-governance.md#roadmap)）。在那之前不開業主帳號。

**仍未定**：
- 業主帳號如何建立與驗證身分，成員層級的可見範圍要細到哪裡（只看報告、或同時看進度）。
- 業主在線上「接受／不接受」與 [KD-86](03-decisions-and-stack.md#kd-86) 的「登記送出、業主回覆」如何對應，哪些由業主自己登記、哪些仍由專案經理登記。
- 業主線上查驗發現不符合時，是否退回報告、缺失如何登記（[KD-65](03-decisions-and-stack.md#kd-65)）。
- 通知信的內容與觸發時機；簽回檔的保存方式與和「送出次數」的關係。

**為什麼要先決定**：影響 v0.8.1 的角色可見範圍、報告送出紀錄與通知設計；先不定案，才不會讓 0.8.0 的報告流程提前綁死。

**目前暫定**（協調者整理，非負責人裁定）：不新增第五種專案角色，以成員層級的可見範圍限制業主只看報告（[KD-26](03-decisions-and-stack.md#kd-26)）；登記送出與業主回覆在 0.8.0 仍由專案經理登記（[KD-86](03-decisions-and-stack.md#kd-86)）；查閱人員能力維持現況。

**誰決定、何時**：負責人，v0.8.1 開工前。

**影響的原則**：[KD-26](03-decisions-and-stack.md#kd-26)、[KD-78](03-decisions-and-stack.md#kd-78)、[KD-86](03-decisions-and-stack.md#kd-86)。

**依據**：[#1302](https://github.com/speko-tw/inspect-flow/issues/1302)；總表 [#1301](https://github.com/speko-tw/inspect-flow/issues/1301)。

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

### 郵件部署資料待提供（#1208／#1209）

此處只追蹤部署事實，不新增產品方向的待決 gate。已確認採 以主機來源授權的 SMTP 轉送、連接埠 25、免帳密且以主機來源授權；系統的 TLS 模式依 PDP-R39 設定，預設 starttls-required；另支援 starttls-opportunistic／none，升級時驗證憑證、握手錯誤不降級（規格設計，非負責人裁定）。寄件顯示名稱固定「InspectFlow 查核系統」，變更須先通知部署端加入白名單。以上連線類型與產品邊界見 [KD-81](03-decisions-and-stack.md#kd-81)、PDP-R39。

**待部署端提供／確認**：寄件位址與網域授權（含 SPF／DKIM）、relay 實際位址、允許的來源、寄件額度／限流、回覆位址、正式公開 HTTPS 網址（含子路徑）與通知開關／排程。這些值只由部署維護者填入主機 `.env`，repo、issue、PR、測試與演練證據均不得記錄真實公司、網域、主機名或人名；公開資料只記「部署端已確認」。帳密為選填，現行轉送類型不需帳密。

**影響**：缺少上述值不擋 #1209 以替身測試規格實作，但擋正式啟用寄信與真實 SMTP 驗收；不得因此把既有 email 自動標為已驗證。依據：負責人 2026-12-21 指示與工作單部署端補充（[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）；機密與部署資訊保護見 [PR-14](02-principles.md#pr-14)。

## C. 來源內部不一致與缺漏

以下議題不是「尚未討論」，而是架構基準在不同章節給出彼此對不上的說法（[G-10](#g-10) 是例外：它是來源**缺漏**——三處要求分開看都成立，只是沒有任何一處把它們寫在同一句話裡，見該則說明）。此處只並陳立場或標出缺漏，**不代為裁決**；由負責人裁定後併入對應 KD，並從本節移除。

<a id="g-07"></a>

### G-07：報告快照與草稿更新實體邊界（已裁定）

**已裁定**：同一報告編號重新產製建立同一 Report 的新 attempt；每次 attempt 留不可修改的來源快照，DOCX 與 PDF 由同一快照產生。來源查核資料或照片變更後，草稿標示過期並於核發前重新產生；已核發版維持原內容。已核發照片內容由該版報告檔與快照固定，不新增 Evidence 圖片版本。依 [KD-78](03-decisions-and-stack.md#kd-78)、[PR-06](02-principles.md#pr-06) 及負責人 [#95 B1](https://github.com/speko-tw/inspect-flow/issues/95#issuecomment-7682758889)。

此為已裁定業務邊界；實作細節依 report-delivery 規格，不沿用舊 RPT-R12 草稿作為待採納決策。

<a id="g-10"></a>

### G-10：來源缺漏：備份範圍（並非互相矛盾，而是來源未把三者寫在同一句）（部分裁定）

**已裁定**：資料庫 RPO 在試營運期間為 24 小時，正式大量使用後資料庫 RPO ≤ 4 小時、RTO ≤ 4 小時，達成 4 小時 RPO 的前提是不停機線上備份（[#98 負責人裁定，2026-12-08](https://github.com/speko-tw/inspect-flow/issues/98)）。異地或異機備份需要，位置由 IT 提供，排在 0.10.x；在那之前，v0.8.0 換站當天必須先手動複製一份完整備份到主機以外並核對完整，才可輸入真實資料（[#98 負責人裁定，2027-01-01](https://github.com/speko-tw/inspect-flow/issues/98#issuecomment-8274719395)）。規則落在 `pilot-deployment` 規格的 PDP-R20、PDP-R24、PDP-R27。

**未定**：備份範圍其餘項目（範本檔案、衍生檔、已核發 DOCX／PDF 的封存方式）；範圍仍以下方暫定的整合範圍為準。

**為什麼要先決定**：[PR-12](02-principles.md#pr-12) 為此補上一個整合決策：備份範圍涵蓋 Database、範本檔案、現場版與內業版照片（依 [KD-32](03-decisions-and-stack.md#kd-32)，不另存拍攝原圖）、已核發 DOCX／PDF，並定義一致性邊界；但這是本文件的整合結果，不是來源文件單一章節的明文規定，團隊應確認此整合範圍是否即為預期範圍。

**選項**（缺漏說明，非對立立場）：§23（Backup）明確要求「照片與 Database 必須視為同一套業務資料」， 只點名這兩者需要一致對應的備份策略；§22.12（Persistent Volumes）與 §20.5／§20.15 把 Database、 Photos、Reports 三者並列為「至少需要持久化」；§22A.10（Rollback）另要求 Storage Backup Strategy。三處沒有任何一處把「資料庫＋照片＋報表必須一致備份」逐字寫在同一句話裡——這是來源**缺漏**，不是兩條互相矛盾的規則。

**目前暫定**：[PR-12](02-principles.md#pr-12) 暫採整合範圍為準，待團隊確認。

**誰決定、何時**：團隊；時間未指定。

**影響的原則**：[PR-12](02-principles.md#pr-12)。

**依據**：架構基準 §20.5、§20.15、§22.12、§22A.10、§23

<a id="gate"></a>
## D. 開工門檻（Domain Model／API 契約凍結前必須裁定）

未解除的項目仍須先有單一答案，才能讓不同實作者做出相容實作。其餘原門檻項目（原圖來源、報告選圖與核可、Result 語意、權限模型、照片流程、Evidence 刪除、照片上傳、影像編輯、Result 欄位、報告治理）都已裁定，含報告狀態依 KD-75；記錄在 [KD-32](03-decisions-and-stack.md#kd-32)、[KD-34](03-decisions-and-stack.md#kd-34)、[KD-35](03-decisions-and-stack.md#kd-35)、[KD-54](03-decisions-and-stack.md#kd-54)、[KD-57](03-decisions-and-stack.md#kd-57)、[KD-75](03-decisions-and-stack.md#kd-75)、[KD-61](03-decisions-and-stack.md#kd-61)～[KD-65](03-decisions-and-stack.md#kd-65)、[KD-78](03-decisions-and-stack.md#kd-78)，不再擋門檻。 權限模型與報告 B1–B6 均已裁定；其餘未決項只限制各自相關範圍，不自動成為全域凍結。

**定方向、歸屬另裁，不擋 MVP 凍結**：

- interval（查核間距）的歸屬：MVP 方向已定——不設 interval，`template-system`、`domain-model` 的 MVP 凍結範圍不需要為 interval 保留欄位（[KD-36](03-decisions-and-stack.md#kd-36)）；未來若提出選用功能，其歸屬與快照規則屆時另行裁定，在那之前不擋門檻。

**仍在擋門檻**：

- G-07（見錨點）及 OQ-19 已裁定，不再阻擋報告或 Domain Model／API 契約。OQ-07 尚未定的呈現與簽認延伸細節，只在相關契約需要時先取得負責人裁定。
- [OQ-20](#oq-20) 只限制 v0.8.1 業主線上查驗相關的契約，不擋 0.8.0。
- KD-78 列出的非 Admin 公司候選是否放寬與其他具體待決事項（ProjectCompany API 門檻已依 #922 協調者判斷，可推翻）只限制各自相關範圍，不推定為其他實體的全域凍結。

[README.md](README.md) 亦連結至本節；規劃 Domain Model／API Specification 前，請先確認上列項目是否已有團隊裁定的答案。本節的「凍結」對應規格文件的「已凍結」狀態，以及「部分凍結」規格標頭列出的凍結範圍（見 [docs/specs/README.md](../specs/README.md)）；門檻未裁定前，確認與門檻無關的實體得先凍結，其餘維持草稿（做法見 [docs/specs/README.md 部分凍結](../specs/README.md#partial-freeze)）。

此處「API 契約」指資源層端點契約（各功能規格與 `domain-model` 定義的資源、欄位與端點），不含只定義跨端點共用慣例（路徑前綴、內容型別、錯誤 envelope、分頁、時間格式、ID 表示法等）的 `api-conventions`（依據：負責人決定，PR #30，2026-09-26）。
