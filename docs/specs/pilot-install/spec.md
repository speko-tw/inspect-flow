# 簡易試用部署規格

**代碼**：DPL　**Phase**：P6（自 P9 提前）　**狀態**：草稿

**前置規格**：`skeleton`、`authentication`

**引用意圖**：PR-13、PR-14、KD-08、KD-09、KD-30、KD-77

**被擋議題**：無

## 目的

維護者能以 Docker Compose 在單一 Linux x86_64 主機啟動試用系統，並在重啟及更新 image 後保留資料。簡易部署依負責人指示提前納入 0.6.x；正式客戶部署與上線已依 #871 移至 0.7.x（依據：架構基準 §22.1–22.20）。

## 範圍

**包含**：

- 多階段建置前端與後端 image，使用非 root 帳號執行，平台為 `linux/amd64`。
- Compose migration、首次設定、API 與 health check；SQLite 與預留的上傳目錄使用具名 volume，也可由同一份 Compose 與 `.env` 改為主機資料夾。
- 由 `.env` 設定主機 port 與綁定位址；容器 port 固定。
- FastAPI 提供 SPA 靜態檔、深層路由 fallback、PWA 快取標頭與 `/api` 路由隔離。
- 固定安全 login cookie、Nginx HTTPS 與執行期子路徑與手動 image 發布 workflow。
- 中文安裝說明及以現有可寫入資料驗證重啟、更新後持久性。
- 使用單位部署設定檔的唯讀目錄掛載、部署前檢查流程與安裝說明（DPL-R10～DPL-R12；設定檔的格式、欄位與行為屬 [`support-center`](../support-center/spec.md)）。
- 不停機的線上備份指令與唯讀資料完整性報告指令，以及對應的安裝說明（DPL-R13～DPL-R17；#947、#955）。

**不包含**：

- 照片上傳 API／畫面：待 0.6.x `field-evidence` 功能完成後另驗收，見 [field-evidence 規格](../field-evidence/spec.md)。
- 正式客戶部署與上線依 #871 移至 0.7.x（#109）。
- 備份檔的異地傳送與加密由部署端負責；v0.8.0 換站當天須先手動複製一份完整備份到主機以外，並以 `SHA256SUMS` 核對完整，才可輸入真實資料，正式異地備份排在 0.10.x（[#98 裁定，2027-01-01](https://github.com/speko-tw/inspect-flow/issues/98#issuecomment-8274719395)）；已核發 DOCX／PDF 的封存屬 0.8.x 報告上線後另定。

## 使用情境

- 維護者依安裝說明在 Linux x86_64 主機啟動系統、設定首次 admin 密碼、建立資料並更新版本。
- 試用人員經公司 VPN 以 Nginx HTTPS 登入，可掛在網域根目錄或子路徑。

## 需求

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| DPL-R01 | image 必須以多階段建置，並以非 root 使用者提供 API 與前端靜態檔。 | 必須 | #758、KD-09 |
| DPL-R02 | 更新前必須備份並停止舊版寫入；Compose 必須先成功套用 migration，再初始化及啟動 API；失敗須停機還原備份與舊版。資料預設存於具名 volume。 | 必須 | PR-13、KD-08、#758 |
| DPL-R03 | 有效首次設定碼必須跨一般重啟保留；設定完成後不得再次簽發設定碼。 | 必須 | #758、authentication AUT-R42～AUT-R45 |
| DPL-R04 | login cookie 必須永遠維持 `Secure`、`HttpOnly`、`SameSite=Strict`、`__Host-` 與 `Path=/`；不得提供關閉設定。 | 必須 | KD-30、#758 |
| DPL-R05 | 主機 port 與綁定位址必須由 `.env` 設定；資料目錄可選具名 volume 或 bind mount，bind mount 由同一 Compose 讀取 `.env` 的主機路徑。 | 必須 | #758、負責人指示（2026-10-27） |
| DPL-R06 | SPA 深層路由必須提供 `index.html`；未知 `/api` 路徑不得回傳前端頁面；`index.html` 與 `sw.js` 不得長期快取。 | 必須 | #758 |
| DPL-R07 | 發布 workflow 必須只建置 `linux/amd64`；v-tag push 發布去除 `v` 的版本標籤，只有完整 `vX.Y.Z` 更新 `latest`；push tag 去除 `v` 後不得為 `latest`，以數字三段版本開頭者必須是完整 `vX.Y.Z`，且版號必須等於根目錄 `VERSION`（去除前後空白），否則須先合併版號 PR；手動發布只允許從 `refs/heads/main` 執行，tag 不得為 `latest` 或以數字三段版本開頭。 | 必須 | #758 |
| DPL-R08 | SQLite 與預留的上傳路徑必須在 down/up、換 image 與 bind mount 重啟後保留資料。照片上傳功能尚未提供時另列未驗收。 | 必須 | KD-08、#758、負責人指示（2026-10-27） |
| DPL-R09 | 同一 image 必須由執行期 `INSPECTFLOW_BASE_PATH` 支援根目錄及子路徑；Nginx 剝除前綴，入口資源、Router、API 與 manifest 必須一致。靜態 fallback 只處理 GET／HEAD，保留 API 405。 | 必須 | #758、負責人指示（2026-10-28） |
| DPL-R10 | `compose.yaml` **必須**讓提供 HTTP 的 `app` 服務以環境變數 `INSPECTFLOW_DEPLOYMENT_CONFIG` 與唯讀目錄掛載讀入部署設定檔：`${INSPECTFLOW_CONFIG_DIR:-./config}:/config:ro${INSPECTFLOW_CONFIG_SELINUX:-}`。掛**目錄**而非單檔（Docker 對不存在的單檔會建成同名資料夾，路徑打錯時錯誤難懂）；SELinux 用獨立變數 `INSPECTFLOW_CONFIG_SELINUX`（需要時填 `,z`），與資料目錄的 `INSPECTFLOW_SELINUX` 分開；`migrate` 與初始化服務不掛。`deploy/.env.example` 預設填 `INSPECTFLOW_DEPLOYMENT_CONFIG=/config/inspectflow.toml` 並以註解說明三個變數；`scripts/check-compose-config.py` **必須**放行 `app` 服務的 `/config`（bind、唯讀），並斷言路徑、唯讀、只出現在 HTTP 服務。 | 必須 | [KD-77](../../intents/03-decisions-and-stack.md#kd-77)；[負責人裁定（#965：部署時從設定檔讀取）](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516299096)；support-center SUP-R40；掛目錄與 SELinux 變數為專家設計（非負責人裁定） |
| DPL-R11 | 初次安裝與每次升級流程**必須**含部署前檢查 `docker compose run --rm --no-deps app python -m app.cli.validate_deployment_config`（`--no-deps` 避免啟動資料庫與 migration 服務）；修改設定檔後以 `docker compose restart <服務名>` 重啟生效，不需重建 image（掛的是目錄）。失敗還原步驟**應**寫明連設定檔一起換回對應版本。上線後檢查清單**必須**加「確認支援頁的窗口正確、登入頁的使用單位名稱與 Logo 正確（淺色與深色主題各看一次）」。 | 必須；應（還原步驟） | support-center SUP-R38、SUP-R41；[KD-77](../../intents/03-decisions-and-stack.md#kd-77)；[PR-13](../../intents/02-principles.md#pr-13) |
| DPL-R12 | 安裝說明（`docs/deployment/pilot-install.md`）**必須**新增「複製範例設定檔並填寫」：從與映像同一個 Git ref 下載 `deploy/inspectflow.toml.example` 存成 `config/inspectflow.toml`；說明格式（TOML，文字用雙引號）、內容一律視為公開、窗口欄位填職稱與共用信箱或總機（不填個人手機與私人信箱）、Logo 放同一資料夾與格式限制（PNG／WebP／JPEG，不收 SVG）、檔案 644 與目錄 755 的權限、SELinux 變數、降級行為與錯誤範例、`INSPECTFLOW_CONFIG_DIR` 打錯時系統會靜默進入通用模式、只靠日誌與核對發現。 | 必須 | support-center SUP-R39～SUP-R41；[PR-14](../../intents/02-principles.md#pr-14)；[KD-77](../../intents/03-decisions-and-stack.md#kd-77) |
| DPL-R13 | 系統**必須**提供不停機的線上備份指令 `python -m app.cli.backup`，可在 app 容器內以服務使用者執行：在持有排他儲存鎖（DPL-R17）期間，以 SQLite online backup API 取得資料庫快照（分段複製並檢查時限；app 持續寫入時 API 會自動重來，結果仍是單一時間點的一致快照），**之後**才複製 `/uploads` 的照片，驗證完成才放鎖；備份目錄含 `database/inspectflow.db`（單一檔案）、`uploads/`、`manifest.json` 與可供 `sha256sum -c` 的 `SHA256SUMS`。manifest **必須**記錄 app 版本、alembic revision 與 head、資料庫 sha256、`integrity_check`／`foreign_key_check` 結果、各表筆數、照片數與總位元組、每個照片檔的路徑／大小／sha256、驗證結果，以及 app image 名稱與 sha256 digest（`--image`／`--image-digest` 或同名環境變數傳入）；缺 digest 不備份（結束碼 2），`integrity_report --backup` 也把缺 digest 的 manifest 視為無效。快照引用的每個檔案**必須**存在於備份且大小、sha256 相符，否則備份視為不完整；快照之後新上傳而多出的檔案可接受（記為警告）。與上一份備份大小相同的照片**應**以硬連結重用，但重用前**必須**實際計算舊檔 sha256 並與來源雜湊（資料庫記錄，沒有記錄者用來源檔）比對，不符就從來源重新複製，仍不符則備份不完整；驗證階段**必須**重新計算每個檔案的雜湊，不得沿用複製時的值；並提供 `--full` 整份重新複製。 | 必須；應（硬連結） | 負責人裁定（[#98](https://github.com/speko-tw/inspect-flow/issues/98#issuecomment-7508906035)：資料庫 RPO ≤ 4 小時須有不停機線上備份）；[#947](https://github.com/speko-tw/inspect-flow/issues/947)；[PR-13](../../intents/02-principles.md#pr-13) |
| DPL-R14 | 備份指令**必須**取得可設定路徑（`--lock-file`／`INSPECTFLOW_MAINTENANCE_LOCK`，預設在備份目錄內）的排他檔案鎖（`flock`），與升級、還原及另一個備份互斥，拿不到鎖時不備份並以專屬結束碼離開；保留份數**必須**可設定（預設 14），只清理本指令產生的輪替備份，且僅在本次備份成功後才清理，`--keep-forever` 與驗證不完整的備份不得被輪替刪除；備份目錄**不得**位於照片目錄、git 工作樹或靜態檔路徑內，目錄權限 0700、檔案 0600；**必須**有整體時限（預設 3600 秒），涵蓋等鎖、資料庫快照、照片複製、驗證（含 `integrity_check`、計數與雜湊）與寫 manifest，到輪替之前；逾時中止、清除半成品、釋放鎖、結束碼 5、不輪替。結束碼：0 成功、1 執行失敗、2 參數或環境錯誤、3 維運鎖被持有或進行中的刪檔寫入遲遲未結束、4 備份不完整、5 逾時；失敗不得留下半成品。 | 必須 | [#86 裁定](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7509424744)（升級、備份、還原互斥；備份保留與升級前備份另存）；#947 |
| DPL-R15 | 系統**必須**提供唯讀資料完整性報告 `python -m app.cli.integrity_report`，對指定資料庫（正式或備份副本）與照片目錄檢查：`PRAGMA integrity_check`、`foreign_key_check`、alembic revision（預設與 head 比對，可指定預期值）、各表筆數、照片數與位元組，以及資料庫引用的檔案（照片各版本、公司 Logo、報告與範本檔）是否存在且大小、sha256 相符，並分開列出孤兒檔。判定：**未刪除且未作廢**的引用缺檔或不符為錯誤；已刪除或已作廢的照片缺檔只記資訊；孤兒檔與照片目錄內的非預期項目為警告（`--strict` 時視為失敗）。輸出人可讀摘要與 JSON；資料庫**必須**以 `mode=ro` 開啟，不得寫入或刪除任何資料；`--backup` 與 `--manifest` 以備份 manifest 比對資料庫檔、筆數與照片檔。結束碼：0 無錯誤、1 發現問題、2 無法執行。 | 必須 | [#86 裁定](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7509424744)（還原驗證含 integrity_check、foreign_key_check、alembic、筆數、照片引用完整性）；[#955](https://github.com/speko-tw/inspect-flow/issues/955)；缺檔分級為部署端建議（#955 留言），非負責人裁定 |
| DPL-R16 | 安裝說明**必須**對應新指令：備份章節寫出線上備份（含 `docker compose exec` 用法、備份目錄掛載、結束碼、排程範例與 RPO 對應）與停機備份的分工；升級章節寫出停機後的基準報告、同一份備份在隔離區還原驗證並比對報告、回滾後的檢查；並寫出完整性報告的判定規則與從線上備份還原的步驟。 | 必須 | #86、#98、#947、#955 |
| DPL-R17 | 會刪除**已提交資料庫仍可能引用**之檔案的寫入——內業編修（`edit_office`）、更正取代（`replace_field`）、Logo 更換（`replace_logo`），報告的核發、捨棄草稿與重新產生（提交後刪除被取代的舊預覽檔；#1271），以及移除報告樣板版本（提交後刪除該版 Word 檔；#908）——**必須**在整個動作外層持**共用儲存鎖**：取鎖在任何檔案或資料動作之前，交易提交或回滾後才釋放（Logo 的提交後清舊檔也在鎖內）；報告只包住最後「取報告列鎖、提交、提交後刪舊預覽」這一段，**不得**包住轉檔等耗時的產製過程，取鎖前**必須**已提交或結束請求交易（捨棄草稿、Logo 更換與移除樣板版本進鎖前先提交，進鎖後重新檢查專案可寫、草稿狀態或樣板版本與影響份數；核發與重新產生取鎖前本來就沒有未提交的寫入），不得帶著 SQLite 寫入交易等鎖，否則等鎖期間全系統的寫入都被擋住；線上備份持**排他儲存鎖**（DPL-R13）。鎖用 `flock`，鎖檔預設在資料庫檔旁的資料 volume（`INSPECTFLOW_STORAGE_LOCK` 可改），app 與備份指令共用。新上傳不刪舊檔、不取鎖，備份期間照常。刪檔端等鎖上限由 `INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS` 設定（預設 10 秒），逾時回可重試的 503（沿用「伺服器暫時無法服務」的標準錯誤，含 `Retry-After`），且**不得**先刪檔後失敗（報告核發、捨棄草稿與移除樣板版本直接回 503，不寫失敗紀錄；重新產生則記為「檔案暫時存不進去」的失敗嘗試，原預覽保留、需再按一次）；鎖檔無法建立（例如資料目錄唯讀）時同樣 fail-closed（回可重試的 503、不刪檔），一致性優先；備份端等鎖逾時（`--storage-lock-timeout`，預設 60 秒）以結束碼 3 離開。程式碼中新增其他會刪除已提交資料所引用檔案的寫入時，**必須**套用同一個鎖。 | 必須 | 協調者指示（與部署規格 PDP-R22 一致）；[#947](https://github.com/speko-tw/inspect-flow/issues/947)；內業編修與更正取代是「先刪舊檔、後提交」，不能只靠先快照再複製的順序 |

## 資料

本規格不新增資料實體。SQLite 預設檔案位置為 `/data/inspectflow.db`；預留的上傳 volume 掛載至 `/uploads`，待 `field-evidence` 啟用實際儲存路徑。

## 介面

| 方法 | 路徑 | 用途 | 權限 |
|---|---|---|---|
| GET | `/`、SPA client routes | 靜態前端；未命中的 client route 回傳 `index.html` | 公開 |
| GET | `/api/v1/health` | Compose 健康檢查 | 公開 |
| Compose | 根目錄 `compose.yaml` | migration、初始化與 API 服務 | 主機管理者 |
| CLI | `python -m app.cli.backup` | 不停機線上備份（DPL-R13、DPL-R14） | 主機管理者 |
| CLI | `python -m app.cli.integrity_report` | 唯讀資料完整性報告（DPL-R15） | 主機管理者 |

## 驗收條件

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| DPL-AC01 | 乾淨建置環境 | 建置 image 並檢查執行身份 | image 含前端 build、API 依賴，程序非 root | DPL-R01 |
| DPL-AC02 | 空資料 volume | 執行 Compose 啟動 | migration 成功後才啟動初始化與 API；healthcheck healthy | DPL-R02 |
| DPL-AC03 | 初次啟動尚未設定 admin | 讀取初始化服務 logs，再重啟 | 顯示一次設定碼；有效設定碼不因重啟而被替換；設定完成後不再簽發 | DPL-R03 |
| DPL-AC04 | 已建置前端 | 開啟首頁、`/projects/new` 與未知 `/api` 路徑 | SPA 頁面可重新整理；未知 API 回 404；`index.html`、`sw.js` 不可長期快取 | DPL-R06 |
| DPL-AC05 | 根目錄及子路徑 HTTPS 設定 | 分別登入與登出 | cookie 固定為 Secure、HttpOnly、SameSite Strict、__Host-、Path=/，登出可清除 | DPL-R04 |
| DPL-AC06 | 已建立專案等資料 | `down`/`up` 並更換 image tag | migration 自動執行，API 可讀回原資料，具名 volume 持續存在 | DPL-R02、DPL-R08 |
| DPL-AC07 | 主機資料夾已設為容器 UID/GID 可寫 | 以 bind 模式在非預設 port 啟動、寫入資料，再 `down`/`up` | 服務健康、資料仍可讀，容器仍以非 root 身份執行 | DPL-R05、DPL-R08 |
| DPL-AC08 | workflow 定義完成 | 靜態檢查 workflow | v-tag/manual tag 驗證正確，只有完整穩定版 v-tag 更新 `latest`，平台限定 amd64；不觸發發布 | DPL-R07 |
| DPL-AC09 | 同一 image | 以 Nginx HTTPS 分別代理根目錄及 `/inspectflow/` | 首頁、深層網址、設定、登入、登出、建立專案及資源載入成功；cookie Secure；manifest 前綴一致 | DPL-R04、DPL-R09 |
| DPL-AC10 | 已建資料 | 停機備份、變更資料、再還原 | 備份經 gzip 驗證後原子改名；還原前 gzip 與 tar 檢查均通過才刪除舊資料，壞備份須保留現有資料；還原後可讀回原資料，更新先停舊版，migration 成功才啟動 | DPL-R02、DPL-R08 |
| DPL-AC11 | 預設與 bind 兩種 Compose render；`deploy/.env.example` | 執行 `python3 scripts/check-compose-config.py`；故意移除 `:ro`、把掛載加到 `migrate` 服務 | `app` 服務有 `/config` 唯讀 bind 與 `INSPECTFLOW_DEPLOYMENT_CONFIG`，其他服務沒有；後兩種錯誤讓檢查失敗；`.env.example` 含 `INSPECTFLOW_DEPLOYMENT_CONFIG`、`INSPECTFLOW_CONFIG_DIR`、`INSPECTFLOW_CONFIG_SELINUX` 與註解 | DPL-R10 |
| DPL-AC12 | 安裝說明 | 檢視初次安裝、升級、失敗還原與上線後檢查清單 | 含部署前檢查指令（含 `--no-deps`）、重啟指令、連設定檔一起換回的還原說明，以及窗口與使用單位識別的核對項；實機以 `docker compose run --rm --no-deps` 執行檢查指令成功（`read_only` 與 tmpfs 下，實機驗證） | DPL-R11 |
| DPL-AC13 | 安裝說明；一份乾淨的設定目錄 | 照說明複製範例檔並填寫，再啟動 | 說明涵蓋 DPL-R12 列的每一項；照做後登入頁與支援頁顯示填寫的使用單位資料 | DPL-R12 |
| DPL-AC14 | 有照片與公開資料的 SQLite（WAL）資料庫，app 持續寫入 | 執行 `python -m app.cli.backup`；另在快照後新上傳照片；另讓快照引用的照片缺檔；缺少 image digest | 快照 `integrity_check` 通過且是單一時間點（並行寫入下同交易的兩列不被拆開）；manifest 欄位（含 image 名稱與 digest）、筆數與每個檔案 sha256 正確，`SHA256SUMS` 可驗證；快照後的新資料不在快照，新上傳不受影響，備份仍無缺檔；快照引用的照片缺檔時結束碼 4 並保留 `-incomplete` 目錄；缺 image 名稱或 digest 時結束碼 2、不產生備份；舊備份的檔案同大小但內容損毀時，不硬連結重用而從來源重新複製，備份仍為 ok，獨立的 `integrity_report --backup` 通過；來源檔與資料庫雜湊不符時結束碼 4；與上一份相同的照片為硬連結，`--full` 則否 | DPL-R13 |
| DPL-AC15 | 備份目錄與維運鎖 | 鎖被另一個程序持有時執行備份；連續備份超過保留份數；含 `-keep`、`-incomplete` 與無關目錄；輸出位置在照片目錄、git 工作樹、靜態檔路徑內；設定極短時限，或時限在快照階段、驗證階段、等鎖時到期；殘留 `.part` | 鎖被持有結束碼 3 且不產生備份，自訂鎖路徑互不影響；只保留最新 N 份輪替備份，`-keep`、`-incomplete` 與無關目錄不受影響，`--keep 0` 不清理；不安全位置結束碼 2；逾時結束碼 5、無半成品、鎖已釋放、不輪替舊備份；殘留 `.part` 被清除 | DPL-R14 |
| DPL-AC16 | 有照片、公司 Logo 引用的資料庫與照片目錄 | 執行 `python -m app.cli.integrity_report`；分別製造：未刪除照片缺檔、已刪除或作廢照片缺檔、Logo 缺檔、大小或 sha256 不符、孤兒檔、外鍵違規、revision 不符、損毀資料庫；以 `--backup` 驗證備份並竄改備份內檔案 | 正常資料結束碼 0；未刪除照片與 Logo 缺檔、不符、外鍵違規、revision 不符、損毀為結束碼 1 並列出儲存鍵；已刪除或作廢的缺檔只記資訊（0）；孤兒檔為警告（0，`--strict` 為 1）；`--expect-revision` 可覆寫預期；備份被竄改為 1；執行前後資料庫檔 sha256 與修改時間不變，連線嘗試寫入失敗 | DPL-R15 |
| DPL-AC17 | 安裝說明 | 檢視備份、升級與失敗還原章節 | 含 DPL-R16 列的每一項，指令與參數和本規格一致；實機以 `docker compose exec` 執行備份與報告（含 compose override 掛載、`read_only` 下）為 NOT_RUN，待部署端驗證 | DPL-R16 |
| DPL-AC18 | 真後端與真檔案的內業編修、更正取代、Logo 更換，報告核發、捨棄草稿、重新產生，以及移除樣板版本；進行中的備份 | (a) 備份持排他鎖時送出各個刪檔寫入；(b) 刪檔寫入進行中（持共用鎖、正在刪舊檔）時啟動備份；(c) 不同行程競爭鎖、持有者被強制結束 | (a) 回 503（含 `Retry-After`）、舊檔與資料庫引用都沒動、備份完整無缺檔，備份結束後同一請求重試成功；(b) 備份以結束碼 3 離開、不取快照、不留半成品，寫入完成後備份成功且無缺檔；(c) 排他與共用互斥、多個共用可並存、持有者結束後鎖自動釋放；拿掉鎖時 (a)(b) 的測試會失敗 | DPL-R13、DPL-R17 |

目前不註冊 service worker；沿用既有停用策略，不宣稱離線可用。cookie 維持 Path=/ 以符合 __Host- 限制；同一網域僅部署一份。優先使用專用主機名稱；與其他應用共用主機名稱時，只放受信任的應用，因為同源頁面的 XSS 可以呼叫 InspectFlow API。完整 `pilot-deployment` 已依 #871 移至 0.7.x，本規格僅為精簡子集。

## 待釐清

- 無。照片上傳依賴 `field-evidence`，不是本規格的驗收條件。

## 變更紀錄

- 規格澄清（#939，協調者判斷，非負責人裁定）：admin 尚未設密碼且因有效設定碼而略過簽發時，初始化服務輸出救援提示（不印碼、不寫資料）；不改 DPL-R03 的需求強度。

- 規格澄清（#768）：補明正式 tag 與 `VERSION` 比對、拒絕保留標籤與預發版覆蓋、手動發布僅限 main，以及共用主機名稱的同源信任邊界。

- 範圍變更（負責人指示，2026-10-27，[#758](https://github.com/speko-tw/inspect-flow/issues/758)）：簡易部署提前至 0.6.x；照片 AC 改以其他產品資料寫入與重啟／換版持久性驗證，照片功能完成後另驗收；新增可設定主機連接埠、綁定位址與 bind mount。

- 負責人 2026-10-28 裁定（#758）：移除不安全 cookie 開關、採既有 Nginx 處理公司憑證、加入執行期子路徑與停機備份還原。作廢 Caddy 與 uvicorn TLS 方案。

- 範圍變更（負責人指示，#968）：新增 DPL-R10～DPL-R12、DPL-AC11～DPL-AC13，納入使用單位部署設定檔的唯讀目錄掛載、部署前檢查與安裝說明；依[負責人裁定（#965：部署時從設定檔讀取）](https://github.com/speko-tw/inspect-flow/issues/965#issuecomment-7516299096)與 [KD-77](../../intents/03-decisions-and-stack.md#kd-77)，設定檔本身的格式與行為屬 `support-center`；實作隨 support-center T3。

- 範圍變更（負責人指示：營運相關工作現在就做；依 [#98 裁定](https://github.com/speko-tw/inspect-flow/issues/98#issuecomment-7508906035)資料庫 RPO ≤ 4 小時須有不停機備份，及 [#86 裁定](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7509424744)升級流程，#947、#955）：新增 DPL-R13～DPL-R17、DPL-AC14～DPL-AC18，納入線上備份指令、唯讀資料完整性報告、儲存鎖與安裝說明；實作見計畫 T7～T9。
- 規格澄清（#908，協調者判斷，可推翻）：移除報告樣板版本會刪除該版 Word 檔，套用同一把鎖；備份與盤點不把已移除版本的檔案當成缺檔，沒有移除欄位的舊資料庫照舊核對。
- 規格澄清（#1271，協調者判斷，可推翻）：DPL-R17 的鎖也涵蓋報告核發、捨棄草稿與重新產生（提交後刪除舊預覽檔），只包最後的提交與刪檔段；驗收併入 DPL-AC18。
