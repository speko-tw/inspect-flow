# 簡易試用部署：實作計畫

**規格**：[spec.md](spec.md)

## 任務

| ID | 內容 | 改動的檔案 | 依賴 | 對應 AC | Issue |
|---|---|---|---|---|---|
| T1 | 打包靜態服務與 login cookie 設定 | `backend/app/main.py`、`backend/app/static_files.py`、`backend/app/api/no_store.py`、`backend/app/auth/`、`backend/tests/` | — | DPL-AC04、DPL-AC05 | #758 |
| T2 | 建立 image、Compose storage、首次設定流程、發布 workflow 與不啟動 daemon 的 Compose config 檢查 | `Dockerfile`、`.dockerignore`、`compose.yaml`、`deploy/.env.example`、`backend/app/cli/ensure_initial_setup.py`、`.github/workflows/publish-image.yml`、`scripts/check-compose-config.py`、`.github/workflows/ci.yml` | T1 | DPL-AC01～DPL-AC03、DPL-AC07、DPL-AC08 | #758 |
| T3 | 撰寫安裝手冊、精簡規格與版本治理同步 | `docs/deployment/pilot-install.md`、`docs/specs/pilot-install/`、`docs/specs/README.md`、`docs/intents/06-versioning-and-milestone-governance.md`、`README.md`、`README.zh-TW.md`、`.env.example` | T1、T2 | DPL-AC06、DPL-AC07、DPL-AC08 | #758 |
| T4 | 執行期路徑與 Nginx HTTPS、停機備份及安全回滾驗收 | `deploy/nginx/*`、`frontend/index.html`、`frontend/src/**`、`frontend/vite.config.ts`、`scripts/check-pilot-browser.mjs`、`docs/deployment/pilot-install.md` | T1、T2、T3 | DPL-AC09、DPL-AC10 | #758 |
| T5 | 設定碼被保留而略過簽發時輸出救援提示，並補手冊的停機與備份注意事項（規格澄清，無新增 AC；行為關聯 DPL-AC03） | `backend/app/cli/ensure_initial_setup.py`、`backend/tests/cli/test_ensure_initial_setup.py`、`docs/deployment/pilot-install.md`（第 3、4 節）、`docs/specs/pilot-install/spec.md`（變更紀錄） | T2、T3 | DPL-AC03（驗證：`test_initialize_only_when_needed` 驗有效舊碼時輸出提示、其餘狀態無提示且未簽發；`test_notice_skips_write_and_rescue_voids_old_code` 驗略過時不寫資料、救援後舊碼作廢新碼可用） | #939 |
| T6 | 使用單位部署設定檔的掛載、部署前檢查流程與安裝說明（DPL-R10～DPL-R12）：由 `support-center` T3（#969）落地，不另開 PR | `compose.yaml`、`deploy/.env.example`、`scripts/check-compose-config.py`、`docs/deployment/pilot-install.md`、`deploy/inspectflow.toml.example` | T2、T3（已完成）；`support-center` T1、T2 的驗證與 Logo 處理 | DPL-AC11～DPL-AC13 | #969 |
| T7 | 唯讀資料完整性報告（DPL-R15）：新增 CLI、與備份共用的維運工具、測試 | `backend/app/cli/integrity_report.py`、`backend/app/cli/ops_common.py`、`backend/tests/cli/test_integrity_report.py`、`backend/tests/cli/ops_support.py` | T2 | DPL-AC16 | #955 |
| T8 | 不停機線上備份（DPL-R13、DPL-R14）、安裝說明對應（DPL-R16）與規格同步；與 T7 同一個 PR | `backend/app/cli/backup.py`、`backend/tests/cli/test_backup.py`、`docs/deployment/pilot-install.md`、`docs/specs/pilot-install/` | T7、T9 | DPL-AC14、DPL-AC15、DPL-AC17 | #947 |
| T9 | 儲存鎖（DPL-R17）：共用鎖原語、會刪檔的三個寫入套用、備份持排他鎖；與 T7、T8 同一個 PR | `backend/app/storage/lock.py`、`backend/app/services/storage_guard.py`、`backend/app/services/evidence_office.py`、`backend/app/services/result_corrections.py`、`backend/app/services/company_profile.py`、`backend/tests/cli/test_storage_lock.py`、`backend/tests/api/test_backup_storage_lock.py` | T2 | DPL-AC18 | #947 |
| T10 | 報告核發、捨棄草稿、重新產生套用儲存鎖（DPL-R17，只包最後提交與刪舊預覽那一段，捨棄草稿與 Logo 更換進鎖前先提交）；基底映像更新；升級到 v0.7.7 的部署手冊注意事項 | `backend/app/services/report_generation.py`、`backend/app/services/report_issuance.py`、`backend/app/api/v1/report_records.py`、`backend/app/services/storage_guard.py`、`backend/app/services/company_profile.py`、`backend/tests/api/test_backup_report_files.py`、`Dockerfile`、`docs/deployment/pilot-install.md` | T9 | DPL-AC18 | #1271 |

## 並行分組

- 第 1 波：T1。
- 第 2 波：T2。
- 第 3 波：T3。
- 第 4 波：T4；沿用前波文件與程式進行驗收。
- 第 5 波：T5（#939）；在 T2、T3 已落地的首次設定流程與手冊上做小幅修正。
- 第 6 波：T6（#969）；隨 `support-center` T3 的 PR 落地，改 `compose.yaml`、`.env.example` 等共用檔案，與其他修改這些檔案的 PR 錯開。
- 第 7 波：T7、T9、T8（#955、#947）；同一個 PR，依序做 T7、T9（儲存鎖）、T8。不改 `compose.yaml`：備份目錄由部署端以 `compose.override.yaml` 掛載，避免牽動 `check-compose-config.py` 的掛載斷言。

## 風險

- 首次設定服務需避免一般重啟時廢止尚未使用的有效設定碼；以現有 `SetupCode` 到期與 `UserPassword` 狀態判斷。
- `/` 的靜態 fallback 必須讓未知 `/api` 與不存在的檔案維持 404。
- 綁定主機資料夾時，容器以 UID/GID 999 執行；主機目錄須先授予該 UID/GID 存取權。
- 照片上傳功能尚未在來源分支實作；`/uploads` 只預留具名 volume，不聲稱完成照片持久化。

## 驗證（Proof）

| AC | 驗證方式 |
|---|---|
| DPL-AC01 | `docker build`；`docker image inspect` 與容器內 `id`。 |
| DPL-AC02 | `docker compose up -d`、migration/init/app logs、healthcheck 狀態。 |
| DPL-AC03 | 檢查首次設定碼、重啟確認碼未替換、設定 admin 密碼及登入。 |
| DPL-AC04 | curl 首頁、SPA 深路由、未知 API、`sw.js`；檢查 Cache-Control。 |
| DPL-AC05 | 既有 `backend/tests/auth/test_setup_api.py` 的 AUT-R12 安全屬性測試、完整後端測試與兩種 HTTPS 模式的 cookie 驗收。 |
| DPL-AC06 | 建立專案，確認資料在 down/up 及換 image tag 後仍可讀。 |
| DPL-AC07 | bind 模式對指定 worktree 的 `.pilot-test/bind/`，用 `127.0.0.1` 非預設 port 驗證寫入、權限與重啟讀回。 |
| DPL-AC08 | `actionlint`（若可用）或 workflow 靜態設定檢查；不觸發 workflow。 |
| DPL-AC09 | 同一 image 以 `scripts/check-pilot-browser.mjs` 驗根目錄與子路徑 HTTPS；檢查代理 IP、Secure cookie、UI 與資源。 |
| DPL-AC10 | 停機備份先寫 `.part` 並驗 gzip；以截斷檔確認還原在刪除前停止，正常還原後切回舊 image 才啟動。 |
| Compose config | `python3 scripts/check-compose-config.py` 驗證 default/bind render JSON；不需要 Docker daemon。 |
| DPL-AC11 | `python3 scripts/check-compose-config.py` 驗證預設與 bind render：`app` 服務有 `/config` 唯讀 bind 與環境變數、其他服務沒有；負向案例（移除 `:ro`、掛到 `migrate`）讓檢查失敗；`.env.example` 內容檢視。 |
| DPL-AC12 | 安裝說明逐項檢視；實機執行 `docker compose run --rm --no-deps app python -m app.cli.validate_deployment_config`（`read_only` 與 tmpfs 下），**實機前標 NOT_RUN**。 |
| DPL-AC13 | 安裝說明逐項檢視（對照 DPL-R12 清單）；照說明在乾淨目錄走一遍並啟動，確認登入頁與支援頁顯示填寫的資料。 |
| DPL-AC14 | `backend/tests/cli/test_backup.py`：manifest 欄位與 image digest、快照後新上傳、並行寫入執行緒下的快照一致性、缺檔結束碼 4、硬連結與 `--full`、舊備份同大小損毀時重新複製、來源與資料庫雜湊不符結束碼 4；本機 demo 資料庫（埠 18498／18499）實跑一次備份。 |
| DPL-AC15 | 同檔：維運鎖（以 `flock` 模擬升級腳本）、自訂鎖路徑、保留份數與 `-keep`／`-incomplete`、不安全輸出位置、逾時（上傳複製、快照階段、驗證階段與等鎖，以可快轉的時鐘測試）、殘留 `.part`。 |
| DPL-AC16 | `backend/tests/cli/test_integrity_report.py`：各檢查的正反案例、唯讀保證（執行前後 sha256 與 mtime、寫入嘗試失敗）；`--backup` 驗證見 `test_backup.py`；demo 資料庫實跑報告。 |
| DPL-AC18 | `backend/tests/api/test_backup_storage_lock.py`：內業編修、更正取代、Logo 更換各兩個情境（備份持鎖時寫入回 503 且檔案不動；寫入刪檔中備份不快照）；`backend/tests/cli/test_storage_lock.py`：跨行程互斥與持有者被結束後釋放；已驗證拿掉鎖後這些測試會失敗；`backend/tests/api/test_backup_report_files.py`：報告核發、捨棄草稿、重新產生各三個情境（備份持鎖時回 503 且預覽檔與新產物都沒動、備份結束後重試成功並清掉舊預覽、刪舊預覽進行中備份不快照），並確認核發因鎖忙碌回 503 時不寫失敗紀錄、三種動作與 Logo 更換等鎖期間另一個連線仍可寫入 SQLite、捨棄等鎖後專案若已封存會被拒；未修正前三種動作都會讓備份多缺兩個預覽檔。跨容器（同一資料 volume）實機驗證 **NOT_RUN**。 |
| DPL-AC17 | 安裝說明逐項檢視；`docker compose exec` 實機驗證 **NOT_RUN**（需部署端環境）。 |

## 範圍調整紀錄

- 負責人 2026-10-27 指示：簡易 Docker 試用部署提前至 0.6.x；照片上傳改以現有資料寫入驗證持久性，照片 API 待 field-evidence 完成後驗收；新增主機 port、bind address 與 bind mount 驗收。

## 考慮過但沒採用的做法

- 單一 image 由 FastAPI 提供前端，避免另維護 proxy 服務與跨服務 `/api` 路由設定；正式客戶部署與上線已依 #871 移至 0.7.x。

## 第 2 輪補強（負責人 2026-10-28 指示）

- 靜態掛載集中於 static_files.py，GET／HEAD fallback 避開 API，保留 405。
- Runtime base path 注入 HTML meta 及資源網址；Router basename、三個 API 入口與 manifest 共用部署前綴。cookie Path=/ 遵守 AUT-R12；service worker 維持停用。
- 單一 compose.yaml 切換 storage；預設固定具名 volume；bind 先建目錄；停機 tar 備份及還原同時涵蓋 /data、/uploads。
- 新增根目錄／子路徑 Nginx 範例與 `scripts/check-pilot-browser.mjs` HTTPS 瀏覽器驗收。
- DPL-AC09：同 image 的兩種 Nginx HTTPS 模式，含 UI 與資源狀態。
- DPL-AC10：備份前資料、變更後資料、還原後資料三階段實測。
- 首次設定補四分支單元測試；CI 驗 Compose 並 build image、health smoke，不 push。
- 完整驗收及實際證據路徑：`<handoff-artifacts>/codex-reports/w-758-r3.md`；原始 log 放同目錄的 `w-758-r3-evidence/`。`<handoff-artifacts>` 指 repo 外部的驗收產物根目錄。

- 第 3 輪依負責人指示將原 AC09～AC11 重編為 AC08～AC10，消除缺號；T4 與 Proof 涵蓋原 AC10／AC11。

- 範圍變更（負責人指示，#968）：新增 T6 與 DPL-AC11～DPL-AC13，納入部署設定檔掛載、部署前檢查與安裝說明；格式與行為見 `support-center`。

- 範圍變更（負責人指示，#947、#955）：新增 T7～T9 與 DPL-AC14～DPL-AC18，見規格變更紀錄。
- 計畫調整（#1271，協調者判斷，可推翻）：新增 T10；報告的核發、捨棄草稿與重新產生也會在提交後刪舊預覽檔，納入 DPL-R17 的鎖，沿用 DPL-AC18 驗收，不新增編號。
- 備份目錄掛載不改 `compose.yaml`：app 根檔案系統唯讀，需要可寫的備份目錄，但 `check-compose-config.py` 對 `app` 掛載有明確斷言；改由安裝說明教部署端用 `compose.override.yaml` 掛載，也可用 `docker compose run -v` 一次性掛載。若日後要內建，另開任務連同檢查腳本一起改。
- 照片一致性採互斥鎖（與部署規格 PDP-R22 一致）：內業編修與更正取代「先刪舊檔、後提交資料庫」，更換 Logo 在提交後刪舊檔，因此只靠「先快照再複製」或「先複製再快照再對帳重試」都有空窗；改為會刪檔的寫入持共用鎖到交易結束，備份持排他鎖做完快照與複製。新上傳不刪舊檔、不取鎖。曾做過「先複製、再快照、再對帳重試」的版本，已移除。
