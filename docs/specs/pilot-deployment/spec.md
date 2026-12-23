# 正式客戶部署與維運規格

**代碼**：`PDP`　**Phase**：P7（歸 0.7.x，排在 v0.7.0 之後的小版本；依 [#871](https://github.com/speko-tw/inspect-flow/issues/871)）　**狀態**：草稿
**前置規格**：[`pilot-install`](../pilot-install/spec.md)、[`skeleton`](../skeleton/spec.md)、[`database-foundation`](../database-foundation/spec.md)、[`authentication`](../authentication/spec.md)、[`audit-log`](../audit-log/spec.md)
**引用意圖**：[PR-12](../../intents/02-principles.md#pr-12)、[PR-13](../../intents/02-principles.md#pr-13)、[PR-14](../../intents/02-principles.md#pr-14)、[KD-08](../../intents/03-decisions-and-stack.md#kd-08)、[KD-09](../../intents/03-decisions-and-stack.md#kd-09)、[KD-30](../../intents/03-decisions-and-stack.md#kd-30)、[KD-77](../../intents/03-decisions-and-stack.md#kd-77)
**被擋議題**：[OQ-18](../../intents/05-open-questions.md#oq-18)（Staging、測試資料政策、告警推播、時間同步已裁定；伺服器規格與資料量門檻待實測數據，磁碟告警比例部分裁定）、[G-10](../../intents/05-open-questions.md#g-10)（RPO／RTO、異地備份已裁定；備份範圍其餘項目未定）。已裁定項目見[裁定紀錄](#裁定紀錄)；未定項不擋草稿，列在[待釐清](#待釐清)，每題附協調者建議；協調者建議**不是負責人裁定**。

本規格以「第一次客戶伺服器部署與 v0.6.x、v0.7.0 的實際升級」為依據（部署紀錄見 [#872](https://github.com/speko-tw/inspect-flow/issues/872)，正式機現況為部署端 2026-12-13 回報，已去除識別資訊）。需求的「依據」欄分三種：**負責人裁定**（附 issue 連結與日期）、**部署端現況**（實際做法，不等於裁定）、**協調者整理**（非負責人裁定）。需求開頭標【產品】的由本 repo 提供，【部署端】的由部署主機負責、不在本 repo，本規格只定它必須達成的結果與 app 端提供的介面，不寫腳本細節。

## 目的

維護者能在單台 Linux 主機上，讓 InspectFlow 以 HTTPS 穩定上線，並能安全地升級、備份、還原與監控；每次升級都有可重複的演練與回滾路徑，資料不會因為升級或還原而遺失或對不上（依據：現行部署需求與負責人 2026-12-13 指示；[PR-12](../../intents/02-principles.md#pr-12)、[PR-13](../../intents/02-principles.md#pr-13)、[PR-14](../../intents/02-principles.md#pr-14)）。

## 範圍

**包含**：

- 拓撲：單台 Linux、Docker Compose、反向代理、HTTPS、持久化 volume、容器硬化。
- 啟動與 migration 順序（G-09 已裁定，見 [PR-13](../../intents/02-principles.md#pr-13)）。
- 升級流程：隔離區演練、正式機只升級一次、必要時的測試後還原、回滾、維護頁契約。
- 備份與還原：範圍、RPO／RTO、驗證、保留、一致性、線上備份介面。
- 監控與健康檢查：app 提供的介面與上線前最小監控集。
- Release metadata 與公開稽核事件契約。
- 安全與驗收：免登入驗證、測試資料政策、HSTS、上線檢查清單。

**不包含**：

- 試用安裝的映像檔、Compose、首次設定碼、子路徑與 Nginx 範例：屬 [`pilot-install`](../pilot-install/spec.md)（DPL-R01～DPL-R12），本規格不重述。
- 部署設定檔（使用單位名稱、Logo、支援窗口）：屬 [`support-center`](../support-center/spec.md)。
- 維護橫幅、暫停自動上傳與恢復偵測的前端行為：屬 [#1007](https://github.com/speko-tw/inspect-flow/issues/1007)；本規格只定回應契約（PDP-R15）。
- 離線上傳佇列與重載恢復（[#811](https://github.com/speko-tw/inspect-flow/issues/811)）：版本依[版本路線圖](../../intents/06-versioning-and-milestone-governance.md#roadmap)及負責人最新裁定。
- 已核發 DOCX／PDF 的封存方式：報告能力上線後再定，見 [`report-delivery`](../report-delivery/spec.md) 與 PDP-Q4。
- 多台後端、PostgreSQL、高可用與長期 Staging 主機：不做（依 [KD-08](../../intents/03-decisions-and-stack.md#kd-08) 的重新討論條件與[負責人裁定 2026-12-08](https://github.com/speko-tw/inspect-flow/issues/86)）。
- 部署端專屬腳本的內容（備份排程、監控腳本、維護頁、還原工具）與操作人員權限：部署端自行維護。

## 使用情境

- 維護者在維護時段前一天，在同一台主機另開隔離區，還原最新備份、用新版演練 migration 與新功能；當天只在正式機升級一次，免登入驗證通過就解除維護頁。
- 資料庫在升級中途 migration 失敗，維護者依回滾規則還原升級前備份，用舊映像 digest 與舊設定啟動，舊版不會碰到已升級的資料庫。
- 部署端每 15 分鐘巡檢一次：備份新鮮、健康檢查、磁碟、憑證到期；異常時能在內網健康頁看到，也能依告警管道被通知。
- 使用者開著頁面時遇到維護，收到可辨識的維護回應，而不是一般錯誤。

## 需求

用「必須／應／得」，每條附依據；來源只是建議的，不得寫成「必須」。

### 拓撲與硬化

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| PDP-R01 | 【產品】標準部署單位是單台 Linux x86_64 主機上的 Docker Compose（Compose 2.20.0 以上）：單一 image 提供前端與 API，容器內只跑 HTTP；Compose 有 `migrate`、`initialize`、`app` 三個服務，不另設資料庫或 Storage 容器。理由：Pilot 規模小，SQLite 與單一 image 把維運面壓到最小。 | 必須 | [KD-08](../../intents/03-decisions-and-stack.md#kd-08)、[KD-09](../../intents/03-decisions-and-stack.md#kd-09)；DPL-R01、DPL-R02 |
| PDP-R02 | 【部署端】主機反向代理（例：Nginx）負責 HTTPS、網域、子路徑前綴剝除（代理與 app 不得各剝一次）、上傳大小上限（必須大於後端單檔上限，預留 multipart 欄位空間）、覆寫 `X-Forwarded-For` 與 `X-Forwarded-Proto`、保留外部 `Host`（非 443 port 也要含 port）。app 發布埠預設只綁 `127.0.0.1`；改綁其他位址時，轉送信任清單必須只列代理主機的精確 IP，不得用 `*` 或整個 Docker 子網，並在網路層只允許代理連入。理由：Docker 發布的 port 會繞過主機防火牆；Origin 檢查與來源 IP 都依賴這些標頭正確。 | 必須 | [KD-09](../../intents/03-decisions-and-stack.md#kd-09)、[PR-14](../../intents/02-principles.md#pr-14)；DPL-R09；部署端現況（子路徑、非 443 port 的 Host 標頭） |
| PDP-R03 | 【部署端】正式環境**必須**只透過 HTTPS 提供服務；憑證**必須**含完整中繼鏈。正式憑證到位前允許自簽憑證作為過渡，上線檢查清單要記錄目前的憑證類型。 | 必須 | [PR-14](../../intents/02-principles.md#pr-14)（架構基準 §22.10）；部署端現況（目前自簽、等正式憑證） |
| PDP-R04 | 【部署端】HSTS（一年期）**必須**在正式憑證與完整中繼鏈驗證通過**之後**才開啟；自簽憑證期間**不得**開啟，之後**應**開啟。理由：瀏覽器記住 HSTS 後，換證出錯會讓使用者無法連線，也無法用 HTTP 繞過；撤回必須在仍可正常驗證的 HTTPS 上回 `max-age=0`，單純刪掉標頭不會清除。產品提供的 Nginx 範例必須讓這個開關容易切換，並在註解說明過渡期。 | 必須（開啟時機）；應（開啟） | 協調者整理（非負責人裁定）；部署端現況（HSTS 關閉、等正式憑證）；[`pilot-install` 安裝說明](../../deployment/pilot-install.md)的 HSTS 警告 |
| PDP-R05 | 【產品】SQLite 與照片目錄**必須**放在持久化的**本機**磁碟（具名 volume 或本機 bind mount），不得放 NFS／CIFS；volume 名稱固定，`down -v` 不得用在有正式資料的部署。重啟、換 image 後資料必須保留。 | 必須 | [KD-08](../../intents/03-decisions-and-stack.md#kd-08)、[PR-12](../../intents/02-principles.md#pr-12)；DPL-R05、DPL-R08 |
| PDP-R06 | 【產品】容器硬化**必須**維持：三個服務 `read_only`、`cap_drop: ALL`、`no-new-privileges`、非 root（UID／GID 999）；可寫路徑只有 `/data`、`/uploads` 與有大小上限的 tmpfs `/tmp`；每份 log 上限 10 MiB、保留 3 份；`/docs`、`/redoc`、`/openapi.json` 預設關閉；資料庫不開對外埠。這些設定由 CI 靜態檢查，被拿掉時 CI 要失敗。 | 必須 | [PR-14](../../intents/02-principles.md#pr-14)；[#769](https://github.com/speko-tw/inspect-flow/issues/769)（已落地）；`scripts/check-compose-config.py` |
| PDP-R07 | 【產品＋部署端】`.env` **不得**進 Git，主機上權限 0600；repo 只留 `.env.example`。log 與 health 回應**不得**含密碼、token 或其他機密。 | 必須 | [PR-14](../../intents/02-principles.md#pr-14)（架構基準 §22.9、§24） |

### 啟動與 migration 順序

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| PDP-R08 | 【產品】初次與升級部署用同一套順序：備份 → Alembic migration → **migration 成功後**才啟動 `initialize` 與新版 `app` → 健康檢查 → 煙霧測試。Compose 以 `service_completed_successfully` 串接；migration 失敗即停止，不重試，新版 `app` 不得接受任何請求。不採用「先 `up -d` 再跑 migration」的做法。理由：避免尚未遷移的 API 先接流量，也不必維護兩份部署腳本。 | 必須 | G-09 已裁定，見 [PR-13](../../intents/02-principles.md#pr-13)（[負責人決定 #97，2026-09-26](https://github.com/speko-tw/inspect-flow/issues/97)） |
| PDP-R09 | 【產品＋部署端】升級時**必須**先隔離舊版寫入：先停 `app`（維護頁已啟，見 PDP-R15），再做備份與 migration；備份完成後維持停機，直到升級開始，避免備份後又產生未納入備份的寫入。 | 必須 | [PR-13](../../intents/02-principles.md#pr-13)；DPL-R02 |

### 升級流程

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| PDP-R10 | 【產品＋部署端】image 一律以 digest 鎖定：升級用的 `.env`、Release Notes 都附 `TAG=版本@sha256:…`；升級前先依 digest 拉好映像檔再停機（縮短停機時間）；升級前記下目前 image 的 digest，保存到備份旁。理由：同名 tag 可能被覆蓋，回滾要能指回原映像。 | 必須 | 部署端現況（已採用，v0.7.0 升級停機約 13 秒）；[#109 部署端建議第 1、3 點](https://github.com/speko-tw/inspect-flow/issues/109)（協調者整理） |
| PDP-R11 | 【部署端】每次升級前**必須**在**同一台主機**另開隔離區演練：獨立 compose project、bind mount 到暫存目錄、不同 port 與子網，**不得碰正式 volume**；把最新正式備份還原進去，用新版跑 migrate 與 initialize，完整測試新功能，記錄各階段耗時與磁碟峰值；演練後**必須**清除隔離區（容器、網路、暫存目錄與還原出來的資料）。有 migration 的版本必須演練；沒有 migration 的修補版**應**照做，作為例行練習。理由：不另設測試主機，用真實資料複本驗證 migration；volume 名稱寫死，另開 project 不會隔離。 | 必須；應（無 migration 的修補版） | [負責人裁定（#86，2026-12-08）第 1 點](https://github.com/speko-tw/inspect-flow/issues/86)；#934 |
| PDP-R12 | 【部署端】正式機升級**預設流程 B**：功能測試在隔離區做完，正式機只升級一次。步驟：公告維護時段 → 反向代理切維護頁（只放行操作者）並取得鎖（升級、備份、還原互斥）→ 停機完整備份 → **同一份**備份立即在隔離區實際還原驗證（見 PDP-R21）→ 另存 `compose.yaml`、`.env`、代理設定與目前 image digest → 升級一次 → 檢查 migrate／initialize 結束碼、revision 與資料不變量（PDP-R16）→ 免登入煙霧測試（PDP-R35）通過 → 解除維護頁、釋放鎖。 | 必須 | [負責人裁定（#86，2026-12-08 修訂版）](https://github.com/speko-tw/inspect-flow/issues/86) |
| PDP-R13 | 【部署端】**必要時流程 A**：只有需要真實環境驗證（例如手機經 VPN 拍照上傳）時，才在 PDP-R12 升級後追加：停機下取「升級後、測試前」證據並做**升級後基準備份**（驗證同 PDP-R21）→ 啟動，以專用測試帳號測試（admin 只用來建帳號）→ **還原前閘門**：唯讀檢查資料庫有無非測試帳號的寫入（`created_by`／`updated_by`、`auth_sessions.last_seen_at`）加代理的寫入請求來源，有就中止、轉人工、不動任何資料 → 停機，還原**升級後基準備份**（不再 migrate 第二次），與基準證據比對一致才啟動 → 再做 PDP-R12 的煙霧測試與解除。 | 必須（採 A 時） | [負責人裁定（#86，2026-12-08 修訂版）](https://github.com/speko-tw/inspect-flow/issues/86) |
| PDP-R14 | 【產品＋部署端】migration 失敗時：**不重試**、停機、還原升級前備份，必要時用舊 digest 與舊設定啟動；**不得**使用 alembic downgrade；舊版**不得**連到已升級過的資料庫。升級前備份保留到驗收通過後 N 天（N 見 PDP-Q3）。若設定檔 `schema_version` 也升過，連 `config/` 一起換回對應版本（DPL-R11）。 | 必須 | [負責人裁定（#86，2026-12-08 修訂版）](https://github.com/speko-tw/inspect-flow/issues/86)；[PR-13](../../intents/02-principles.md#pr-13)；DPL-R11 |
| PDP-R15 | 【部署端＋產品】維護頁回應契約；完整契約見本節下方「PDP-R15 契約」。 | 必須 | [#1007](https://github.com/speko-tw/inspect-flow/issues/1007) （協調者工作單，已與部署端確認；非負責人裁定）；[#86 維護頁另行設計](https://github.com/speko-tw/inspect-flow/issues/86) |
| PDP-R16 | 【部署端】升級後驗收**必須**至少包含：`migrate`、`initialize` 結束碼為 0；`GET /api/v1/version` 等於目標版本；alembic revision 等於 `release.json` 的 `alembic.head`（PDP-R32）；以 PDP-R18 報告前後比對，既有且持續存在的表筆數僅可依 `tables.may_change_rows` 所列原因變更；新增表依 `tables.new` 核對：有 `expected_rows` 時筆數等於該整數；有 `expected_rows_from`（筆數取決於部署資料者）時，筆數等於升級前對該來源表 `SELECT COUNT(*)` 的結果，部署端須在升級前取得，`reason` 會註明回填方式；有 `expected_rows_check: "manual"`（條件或聚合型回填）時，依 `reason` 與 Release Notes 載明的查詢與推算方式核對；移除表依 `tables.removed` 清單核對；跨多版升級逐一檢查每個中間版本的 `release.json`，其餘既有表筆數相同；`integrity_check` 通過、照片引用無缺漏且 volume 未重建。 | 必須 | 部署端現況（v0.7.0、v0.6.2 升級驗證項目）；[#109 部署端建議第 2、3 點](https://github.com/speko-tw/inspect-flow/issues/109)（協調者整理） |
| PDP-R17 | 【部署端】操作防護：腳本**必須**拒絕 `down -v`；刪除 `.pre-restore`、升級前備份等不可逆動作前**必須**雙人確認；還原各階段**必須**可安全接續（階段狀態檔放在 volume 之外並原子寫入，中斷後只能往下一個安全點或整體回退，不得重跑破壞性步驟）；需要 sudo 的步驟由管理員本人執行（政策）。 | 必須 | [負責人裁定（#86，2026-12-08 修訂版）](https://github.com/speko-tw/inspect-flow/issues/86)共通規則；部署端現況 |

**PDP-R15 契約**

維護期間，反向代理對 app 的 API 路徑（含 `GET …/api/v1/health`）必須回 JSON，不回 HTML。計畫內維護回 503，body 為下列 JSON，標頭含 `Retry-After: 120`（秒）與 `Cache-Control: no-store`：

```json
{
  "error": {
    "details": {"reason": "maintenance"},
    "code": "server.temporarily_unavailable"
  }
}
```

非預期停機回 502／504，使用相同 `code`、`reason` 為 `upstream_unavailable`，不帶 `Retry-After`，並帶 `Cache-Control: no-store`。app 自己回的 5xx 原樣傳給瀏覽器，不受此契約影響。非 API 路徑的靜態維護頁（503、每 60 秒自動重新整理）由部署端負責，本 repo 不做。理由：已開著網頁的使用者要能分辨「維護中」與「壞了」，前端才能暫停自動上傳並在恢復後繼續（[#1007](https://github.com/speko-tw/inspect-flow/issues/1007)）。


### 備份與還原

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| PDP-R18 | 【產品】提供唯讀的資料報告 CLI，可在 app 容器內以服務使用者執行，輸出 JSON：app 版本、alembic revision、`PRAGMA integrity_check`、`PRAGMA foreign_key_check`、每張表筆數、照片數與總 bytes、**資料庫引用 → 檔案**的缺漏清單（含軟刪除照片、各版本與 Logo 的 storage key），孤兒檔（檔案有、資料庫沒有）另列。結束碼：完整無缺 0；有缺漏或檢查失敗非 0；孤兒檔不影響結束碼。**不得**修改或刪除任何資料。欄位與備份 manifest（PDP-R21）一致。 | 必須 | [#955](https://github.com/speko-tw/inspect-flow/issues/955)；[#109 部署端建議第 2 點](https://github.com/speko-tw/inspect-flow/issues/109)；PR-12 怎麼檢查（協調者整理） |
| PDP-R19 | 【產品＋部署端】同一個一致備份組**必須**含：資料庫、資料庫引用的原始照片（現場版與內業版，不另存拍攝原圖，[KD-32](../../intents/03-decisions-and-stack.md#kd-32)）；範本若以檔案存放也一併納入；部署端設定（`.env`、同版 `compose.yaml`、代理設定、目前 image digest）**應**隨每份備份一起複製，其中 `.env` 權限 0600。可由原圖重新產生的衍生檔得不備份。已核發 DOCX／PDF 的封存方式見 PDP-Q4。理由：只還原資料庫或照片，會讓資料列與檔案對不上。 | 必須（資料庫＋照片）；應（設定）；得（衍生檔） | [PR-12](../../intents/02-principles.md#pr-12)（範圍屬 [G-10](../../intents/05-open-questions.md#g-10) 暫定）；部署端現況；[#98 部署端建議](https://github.com/speko-tw/inspect-flow/issues/98)（協調者整理） |
| PDP-R20 | 【產品＋部署端】備份頻率與復原目標：**試營運期間**資料最多遺失 24 小時（RPO 24 小時）；**正式大量使用後**資料庫 RPO ≤ 4 小時、RTO ≤ 4 小時。達成 4 小時 RPO 的前提是完成不停機線上備份（PDP-R27）。 | 必須 | [負責人裁定（#98，2026-12-08，部分）](https://github.com/speko-tw/inspect-flow/issues/98) |
| PDP-R21 | 【產品＋部署端】每份備份完成後**必須**立即驗證，結果寫進備份的 manifest：SQLite `integrity_check`、`foreign_key_check`、alembic revision、各表筆數與內容摘要、照片檔案對帳（資料庫引用的檔案都存在）。manifest **必填** **app 版本、alembic head、image 名稱與 sha256 digest**（備份當下運行的映像）；缺任一必填欄位（含 digest）的備份**不得**計入有效備份。驗證未通過的備份同樣不得計入。升級前的備份（PDP-R12）還要在隔離區實際還原並以新版 migrate 比對，才算驗證完成。理由：還原要能指回原映像（PDP-R25），沒有 digest 就無法保證用同一版啟動。 | 必須 | 部署端現況（每日備份後立即驗證、manifest）；[負責人裁定（#86，2026-12-08）](https://github.com/speko-tw/inspect-flow/issues/86)；[#947](https://github.com/speko-tw/inspect-flow/issues/947)；[#98 部署端建議](https://github.com/speko-tw/inspect-flow/issues/98)；digest 必填為協調者整理（PR #1035 審查意見，非負責人裁定） |
| PDP-R22 | 【產品】線上備份的一致性：備份組**不得**出現「快照中的資料庫引用、但備份裡沒有的照片檔」；備份裡**得**多出資料庫沒引用的檔案（孤兒檔，備份期間新上傳所致，列於資料報告、不影響判定）。照片檔並非只增不刪：現況內業編修（`evidence_office`）會換 OFFICE storage key 並刪舊檔、結果更正取代（`result_corrections`）與公司 Logo 更換（`company_profile`）也會在提交後刪舊檔（以程式碼為準，新增者必須納入），所以**單靠複製順序無法保證**（先快照後複製，舊檔可能已被刪；先複製後快照，快照可能引用複製之後才新建的檔）。**必須**用**互斥鎖**：（1）所有會刪除或覆寫「已提交引用之檔案」的寫入操作，從取得共用鎖開始，到交易 commit 之後才釋放；（2）線上備份從「取得資料庫快照」到「照片複製完成」整段持有排他鎖；（3）鎖放在 app 與備份 CLI 都看得到的資料 volume；（4）只新增檔案的操作（新上傳）不需要鎖；（5）刪檔操作取不到鎖時等待到逾時，逾時回可重試的 503，且**不得**已刪檔才失敗。取捨：備份複製期間，上述少數寫入最多等到鎖逾時，其餘寫入與讀取不受影響；實作比延後清理小（不新增資料表與背景清理）。另兩種機制（延後清理、先複製後快照加對帳）的比較見[計畫](plan.md#考慮過但沒採用的做法)。 | 必須 | [PR-12](../../intents/02-principles.md#pr-12)；規格設計（協調者整理，非負責人裁定；PR #1035 審查意見指出原先「照片只新增」的前提不成立；細節在 [#947](https://github.com/speko-tw/inspect-flow/issues/947) 決定） |
| PDP-R23 | 【部署端】保留與輪替：每日備份**至少**保留最新 14 組；最新一組驗證通過的備份**永不**刪除；升級前備份另外存放，不受每日輪替刪除。 | 必須 | 部署端現況（保留 14 組）；[#872 部署紀錄](https://github.com/speko-tw/inspect-flow/issues/872) |
| PDP-R24 | 【部署端】**需要**異機或異地備份，位置由使用單位 IT 提供；目前尚未規劃位置，**不是**現階段的上線阻擋條件，排在 0.10.x（試營運強化）完成。完成前維持現況（備份只在同一台主機的本機磁碟，本機保留 14 組、每次升級前還原演練），且**必須**把「備份與資料在同一顆磁碟」列在上線前的已知風險清單。理由：主機磁碟損毀會同時失去資料與全部備份。 | 必須（0.10.x 完成；完成前列風險） | [負責人裁定（#98，2026-12-13）](https://github.com/speko-tw/inspect-flow/issues/98#issuecomment-7656264579)；部署端現況 |
| PDP-R25 | 【產品＋部署端】還原程序：先驗證備份檔（gzip、tar 都通過）**才可**刪除現有資料，壞備份要保留現有資料並停止；還原後**必須**用資料報告與 manifest 比對。manifest 缺 image digest（或缺其他必填欄位，PDP-R21）的備份，還原**必須**在破壞現有資料**之前**拒絕並停止，現有資料不變；還原後以 manifest 記錄的 app 版本（digest）啟動；要用不同版本啟動時，等同升級，須走 PDP-R11～PDP-R14 並先在隔離區演練，**不使用 downgrade**。 | 必須 | DPL-AC10；[PR-12](../../intents/02-principles.md#pr-12)；[#98 部署端建議](https://github.com/speko-tw/inspect-flow/issues/98)（備份必須記錄版本與 head）；[#86](https://github.com/speko-tw/inspect-flow/issues/86) |
| PDP-R26 | 【部署端】備份、升級、還原**必須**共用鎖與維護旗標（旗標含逾時，避免卡住）；維護期間暫停備份輪替，不停用每日備份排程；撞到維護時段的每日備份，只依狀態檔清單刪除，不用 glob。 | 必須 | [負責人裁定（#86，2026-12-08 修訂版）](https://github.com/speko-tw/inspect-flow/issues/86)共通規則；部署端現況（共用鎖與維護旗標） |
| PDP-R27 | 【產品】提供不停機的線上備份 CLI：以 SQLite online backup API 產生一致的資料庫副本，照片目錄依 PDP-R22 的互斥鎖與順序（持鎖取快照、再複製照片）複製，並輸出與 PDP-R21 一致的 manifest（含 image 名稱與 digest）；備份期間 app 持續可用，僅會刪檔的少數寫入可能等到鎖逾時；還原後 `integrity_check` 通過、照片可讀。還原實測超過 2 小時即優先做這一項。 | 必須（正式大量使用前） | [#947](https://github.com/speko-tw/inspect-flow/issues/947)；[負責人裁定（#98，2026-12-08）](https://github.com/speko-tw/inspect-flow/issues/98)（RPO 4 小時的前提）；[#86](https://github.com/speko-tw/inspect-flow/issues/86)（2 小時門檻） |

### 監控與健康檢查

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| PDP-R28 | 【產品】`GET /api/v1/health` 公開、只回 `{"status":"ok"}`，不讀任何設定、不回機密；`GET /api/v1/version` 公開，只回版本與選填 commit。容器 healthcheck 直接打容器內 HTTP，不依賴反向代理與憑證。 | 必須 | [PR-14](../../intents/02-principles.md#pr-14)（架構基準 §22.14）；現行實作 |
| PDP-R29 | 【部署端】上線前最小監控集**必須**涵蓋七類，並以固定週期（現況每 15 分鐘）檢查：備份新鮮且驗證通過、維護旗標沒有卡住、health endpoint、磁碟使用率超過門檻、systemd 失敗單元、TLS 憑證剩餘不足 30 天、備份排程存在。理由：這七類各自對應「資料遺失」「卡在維護」「服務掛了」「空間耗盡」「憑證過期」其中一種真實事故。 | 必須 | 部署端現況（2026-12-13 回報）；協調者整理（非負責人裁定） |
| PDP-R30 | 【部署端】告警**必須**同時：（1）寫入主機日誌（journald）與內網健康頁，健康頁超過 30 分鐘沒更新標 STALE；（2）以 **email** 主動推播到開發方支援信箱，信箱地址放部署端設定，**不得**寫進 repo。信件主旨格式 `［Inspect Flow］<嚴重度>：<檢查項目> <狀態>（<環境>）`；內文**必須**含狀況、開始時間、影響範圍、目前數值與門檻、建議處置、檢查項目與系統版本。嚴重度：**嚴重**（服務中斷、備份失效、磁碟 >95%、憑證已過期）、**警告**（磁碟 >85%、憑證剩餘不足 30 天、排程異常、維護旗標卡住）、**已恢復**。同一狀況持續時每 6 小時最多提醒一次，恢復時寄一封「已恢復」。此為部署端監控告警，不使用 app 業務寄信佇列，服務故障時仍須可告警；app 帳號安全信與查核逾期信另依 PDP-R39～R42，不得用個人通知偏好關閉部署端告警。其餘磁碟比例見 PDP-Q1。 | 必須 | [負責人裁定（#86，2026-12-13）](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656264264)（信件範本由協調者撰寫、部署端實作，規格只定規則與欄位）；部署端現況 |
| PDP-R31 | 【部署端】主機**需要**做時間同步（NTP）：時間戳、session 時效與憑證驗證都依賴正確時間。**不列為**現階段的上線阻擋條件，排在 0.10.x（試營運強化）完成；完成前未同步屬已知風險，上線檢查清單要記錄目前狀態。 | 必須（0.10.x 完成；完成前列風險） | [負責人裁定（#86，2026-12-13）](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656264264)；部署端現況（主機尚未做時間同步） |

### Release metadata 與公開稽核事件契約

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| PDP-R32 | 【產品】每次發版**必須**自動產生機器可讀的 `release.json`，附在 GitHub Release：版本、commit、image 名稱與 sha256 digest、alembic head 與前一版 head、是否有 migration、新增表與預期筆數、可能改變筆數的表與原因、`compose.yaml` 與前一版的差異摘要（tmpfs、`read_only`、`cap_drop`、mount 等）、公開稽核事件契約清單（PDP-R34），以及新增對外呼叫／郵件用途、環境變數名稱與演練防護宣告（不含實際值，PDP-R36、R39～R41）。CI **必須**驗證 `release.json` 結構，並與實際 image、migration 一致。理由：升級最花人工、最易出錯的是收集版本資訊。 | 必須（v0.7.1 起） | [#1032](https://github.com/speko-tw/inspect-flow/issues/1032)（協調者工作單；非負責人裁定） |
| PDP-R33 | 【產品】Release Notes 與 `.env.example` **必須**附 image digest（`TAG=版本@sha256:…`），並寫明有無 migration、`compose.yaml` 與 `.env` 的增減。 | 必須 | 部署端現況（目前已做到）；[#109 部署端建議第 1 點](https://github.com/speko-tw/inspect-flow/issues/109)（協調者整理） |
| PDP-R34 | 【產品】部署端會依稽核事件判斷系統狀態（例：帳號停用或重新啟用是 `user.active_changed` 的 `after.is_active`；專案經理異動是 `project.manager_transferred`、`project.manager_assigned`）。被列入清單的事件代碼與關鍵欄位是**公開介面**：必須列在文件；改名、改欄位語意或停止寫入時，**必須**寫進 Release Notes 與 `release.json`。清單的落點與初始內容見 PDP-Q5。 | 必須 | [#1032](https://github.com/speko-tw/inspect-flow/issues/1032)；[`audit-log`](../audit-log/spec.md)（事件目錄、ALG-R25）；DOM-R75 |

### 安全與驗收

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| PDP-R35 | 【部署端】測試資料政策：正式機重置後**不登入、不寫測試資料**；驗收測試只在交付前做，驗收完以 `down -v` 重置、取得新的首次登入碼再交付；交付後的驗證只做**免登入檢查**：`version` 等於目標版本、`health`、子路徑 308／200 且轉址不跳出前綴、所有靜態資源在前綴下回 200、上傳上限（app 與代理各自回 413）、跨站寫入負面測試（403）、同源未登入寫入（401）、cookie 屬性（`__Host-`、Secure、HttpOnly、SameSite=Strict、`Path=/`）、port 只綁 loopback。需要登入測試時走 PDP-R12／PDP-R13 的維護時段，並以升級前備份或升級後基準備份還原。理由：登入、登出都會寫入只增不減的稽核紀錄；照片是軟刪除、檔案會留下，用 API 清不乾淨。 | 必須 | [負責人裁定（#86，2026-12-08）](https://github.com/speko-tw/inspect-flow/issues/86)（OQ-18 測試資料子題）；部署端現況（A1–A9、免登入驗證） |
| PDP-R36 | 【產品】新增對外郵件屬外部副作用；每次發版前須檢查新增對外呼叫，於 Release Notes 與 release.json 宣告（無新增亦明記無），同步更新演練程序。郵件底座、驗證、重設／變更密碼、邀請與逾期信首次上線及後續新增用途均列入宣告。測試、示範及演練依 PDP-R41 預設 dry-run，不因還原正式資料而外寄； | 必須 | [KD-81](../../intents/03-decisions-and-stack.md#kd-81)；[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)；#1209；#86 演練隔離原則；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| PDP-R37 | 【產品＋部署端】跨站寫入防護兩層並存：app 依 AUT-R56 檢查來源；代理**應**在子路徑範例以選用規則再擋一次（部署端現況已啟用）。 | 應 | AUT-R56；[#872 部署紀錄](https://github.com/speko-tw/inspect-flow/issues/872)；[#109 部署端建議第 8 點](https://github.com/speko-tw/inspect-flow/issues/109)（協調者整理） |
| PDP-R38 | 【產品＋部署端】每次交付前必須依本節三層檢查表逐列核對 D01～D15；每列只有一個所屬層級，並列出責任人、驗證方法、證據狀態、依據及對應 PDP-R／AC。原 DoD 不得刪減或合併；無逐項證據不得標完成。種子上線前必須項、上線後 N 週觀察項、1.0 前項分開記錄；N 與尚未裁定的新增硬門檻保留待負責人確認。 | 必須 | [#109 負責人指示](https://github.com/speko-tw/inspect-flow/issues/109#issuecomment-7657165343)；[原始 DoD（merge 前基線）](https://github.com/speko-tw/inspect-flow/blob/780e8a146c5aca824eb626bf9e5b24b965804453/docs/specs/pilot-deployment/spec.md#dod-%E5%B0%8D%E7%85%A7)；[Review #4899711775](https://github.com/speko-tw/inspect-flow/pull/1035#discussion_r4899711775)；[`intents/01-overview`](../../intents/01-overview.md)的可部署定義；[`intents/06`](../../intents/06-versioning-and-milestone-governance.md#vg-07)的 1.0.0 發布條件 |


<a id="dod-對照"></a>
### 三層上線條件對照

架構基準 §22A.20 原文已無法取得，故不作上線條件或驗收依據。以下條件依負責人 #109 指示、#86 裁定與部署端現況整理；未經裁定的硬門檻明列待確認。

本表逐項保留 merge 前基線的 15 列 Deployment DoD（D01～D15）。每列只屬於一層；驗證責任、方法、目前證據狀態與依據逐列列明。部署端 2026-12-15 v0.7.3 部署「OK」是工作單轉述，不是本次實機證據；沒有對應去識別證據的項目一律標「未驗證」。架構基準 §22A.20 原文已遺失，不作驗收依據；本表依負責人 #109 指示、#86／#98 裁定及現行 intents 規則整理。


**種子上線前必須**

| 原 DoD | 條件 | 責任人與驗證方式 | 現況與證據狀態 | 依據／需求對照 |
|---|---|---|---|---|
| D01 | HTTPS 可用；憑證類型與 HSTS 狀態記錄。 | 部署維護者檢查外部 HTTPS、憑證鏈、代理設定及 HSTS 回應標頭，保存去識別檢查紀錄。 | 2026-12-13 部署快照為自簽憑證、HSTS 關閉；12-15 v0.7.3「OK」僅為工作單轉述，沒有本項證據；本次未驗證。 | [PR-14](../../intents/02-principles.md#pr-14)；PDP-R03、R04；PDP-AC02、03；[部署快照](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656179697) |
| D02 | `down`／`up` 重啟及換 image 後，既有資料仍在且 volume 未重建。 | 部署維護者在隔離副本執行重啟與升級前後資料報告／摘要比對，記錄 volume 身分。 | 工作單轉述已升級 v0.7.3，但沒有本項前後報告；本次未驗證。 | [可部署定義](../../intents/01-overview.md#部署拓撲)；PDP-R05；DPL-AC06；PDP-AC12；[Review #4899711775](https://github.com/speko-tw/inspect-flow/pull/1035#discussion_r4899711775) |
| D03 | 備份已執行、驗證通過且可供升級使用。 | 部署維護者檢查備份組、manifest、完整性與照片對帳，保留去識別 manifest 和執行紀錄。 | #86 有每日備份及驗證的部署快照，但未提供本次版本的 manifest；本次未驗證。 | [PR-12](../../intents/02-principles.md#pr-12)、[PR-14](../../intents/02-principles.md#pr-14)；PDP-R20～R23；PDP-AC15～17；[部署快照](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656179697) |
| D04 | 還原已在隔離區演練，資料庫與照片相符。 | 部署維護者依流程 B 將最新正式備份還原至隔離區，核對 `integrity_check`、`foreign_key_check`、revision、筆數與照片引用，保存結果及清理紀錄。 | #86 已裁定流程 B；工作單未附 v0.7.3 逐項演練證據；本次未驗證。 | [#86 流程 B/A 裁定](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7509424744)；PDP-R11、R12、R21、R25；PDP-AC07、08、17、21 |
| D05 | 回滾路徑存在，舊 digest 與舊設定已保存。 | 部署維護者檢查升級前備份旁保存的 image digest、`compose.yaml`、`.env` 與代理設定；在隔離區演練回復步驟並記錄結果。 | 工作單轉述 v0.7.3 已升級，但未附可回復材料清單或回滾演練結果；本次未驗證。 | [#86 流程 B/A 裁定](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7509424744)；PDP-R10、R12、R14；PDP-AC06、10、13 |
| D06 | migration 成功後才接流量；health、version 與免登入煙霧測試通過。 | 產品 CI 驗證 migration／啟動順序；部署維護者檢查正式升級紀錄的結束碼、revision、health、version、子路徑與安全 smoke test。 | 工作單轉述 v0.7.3 回報 OK，未附本項逐項紀錄；本次未驗證。 | [PR-13](../../intents/02-principles.md#pr-13)；PDP-R08、R09、R16、R28、R35；PDP-AC05、12、24、31 |
| D07 | `.env` 不在 Git，log／health 無機密，資料庫埠不對外。 | 產品 CI 檢查追蹤檔與 Compose 設定；部署維護者檢查主機 `.env` 權限、log／health 輸出及外部連線埠，保存檢查結果。 | Repo 靜態檢查不等同主機驗收；本次未執行主機檢查，未驗證。 | [PR-14](../../intents/02-principles.md#pr-14)；PDP-R06、R07；PDP-AC01、04 |
| D08 | 七類監控運作；告警及已知風險清單更新，包含異地備份、NTP、推播狀態。 | 部署維護者逐項製造／檢視監控訊號、journald、健康頁及 email，核對已知風險；保存去識別告警與恢復證據。 | #86 有 2026-12-13 監控快照及 email 裁定，沒有 v0.7.3 逐項運作證據；本次未驗證。 | [#86 部署快照](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656179697)、[email 裁定](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656264264)、[#98 異地備份裁定](https://github.com/speko-tw/inspect-flow/issues/98#issuecomment-7656264579)；PDP-R24、R29～R31；PDP-AC20、25～27 |

**上線後 N 週（觀察項目；週數及是否構成硬門檻待負責人確認）**

| 條件 | 責任人與驗證方式 | 現況與證據狀態 | 依據／需求對照 |
|---|---|---|---|
| 彙整種子使用資料量、`/data` 與 `/uploads` 成長、備份／還原耗時、錯誤及告警結果，依觀察結果提出容量與維運門檻。 | 部署維護者提供去識別期間資料與運維紀錄；產品負責人檢視並決定是否增加正式門檻。不得自行設定 N 週、數值門檻或把觀察項改成既定阻擋條件。 | #86 的資料量與週成長為 NOT_RUN；N 週及硬門檻待確認，尚無觀察期資料。 | [OQ-18](../../intents/05-open-questions.md#oq-18)；[部署快照](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656179697)；PDP-Q2、PDP-AC14～16、23、25～27 |

**1.0 前**

| 原 DoD | 條件 | 責任人與驗證方式 | 現況與證據狀態 | 依據／需求對照 |
|---|---|---|---|---|
| D09 | 正式 DOCX／PDF 可產生。 | 產品負責人及報告維護者以代表性完整業務流程產生 DOCX 與 PDF，核對格式及內容一致，保存去識別樣本與檢查結果。 | 2026-12-15 v0.7.3 部署回報不包含此項證據；本次未驗證。 | [Overview](../../intents/01-overview.md)；[VG-07](../../intents/06-versioning-and-milestone-governance.md#vg-07)；PDP-AC34 |
| D10 | 已核發報告不可靜默覆蓋。 | 產品 CI 測試核發後內容不可變、更版須有明確版本／狀態；負責人檢視核發與更版紀錄。 | 2026-12-15 v0.7.3 部署回報不包含本項證據；本次未驗證。 | [Overview](../../intents/01-overview.md)；[VG-07](../../intents/06-versioning-and-milestone-governance.md#vg-07) |
| D11 | 備份組涵蓋已核發 DOCX／PDF；還原後，資料庫引用的報告檔逐一存在且內容相符。 | 產品／部署維護者以含已核發報告的代表性備份在隔離區還原，逐筆對照資料庫引用、檔案存在與內容摘要；記錄驗證結果。 | 原 DoD 驗收要求保留。PDP-Q4 的具體封存方案仍待裁定，不得因此刪除或視為已通過；本次未驗證。 | [PR-12](../../intents/02-principles.md#pr-12)、PDP-R19、PDP-Q4；[Review #4899711775](https://github.com/speko-tw/inspect-flow/pull/1035#discussion_r4899711775)；[VG-07](../../intents/06-versioning-and-milestone-governance.md#vg-07) |
| D12 | 完成異機或異地備份。 | 部署維護者驗證備份副本位於正式主機以外，並執行可還原性抽查，保存去識別目的地與驗證紀錄。 | 已裁定排入 0.10.x，非種子上線阻擋條件；1.0 前仍須完成。位置待 IT 提供；本次未驗證。 | [#98 異地備份裁定](https://github.com/speko-tw/inspect-flow/issues/98#issuecomment-7656264579)；PDP-R24、PDP-AC20 |
| D13 | 主機時間同步（NTP）完成。 | 部署維護者檢查設定的時間來源與同步狀態，保存去識別狀態輸出。 | 已裁定排入 0.10.x，非種子上線阻擋條件；1.0 前仍須完成。外聯網中斷後需改內部 NTP；本次未驗證。 | [#86 NTP 裁定](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656264264)、[部署端更正](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7657339154)；PDP-R31、PDP-AC27 |
| D14 | Backup／Restore 經驗證，含代表性 Pilot。 | 產品與部署維護者共同用代表性 Pilot 資料完成備份、隔離區還原、完整性／照片引用核對及升級後驗收；負責人審閱證據。 | #86 已裁定升級流程；尚無代表性 Pilot 的完整去識別證據，本次未驗證。 | [VG-07](../../intents/06-versioning-and-milestone-governance.md#vg-07)；[#86 流程 B/A 裁定](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7509424744)；PDP-R11～R16、R21、R25、PDP-AC07～13、17、21 |
| D15 | 核心流程可實際使用、重要資料可追溯、沒有阻擋正式使用的已知 Critical 問題，且 Pilot 必要修正完成。 | 產品負責人依完整業務流程與 Pilot 證據檢視各項發布條件，記錄未解 Critical 問題及修正結果；未滿足 VG-07 任一條件不得判定 1.0 通過。 | 2026-12-15 v0.7.3 部署回報不是本項驗收證據；本次未驗證。 | [VG-07](../../intents/06-versioning-and-milestone-governance.md#vg-07)；[#109 滾動上線指示](https://github.com/speko-tw/inspect-flow/issues/109#issuecomment-7657165343) |

### 業務郵件底座（#1208／#1209）

| 編號 | 需求 | 強度 | 依據 |
| --- | --- | --- | --- |
| PDP-R39 | 【產品／部署端】部署 `.env` 的 `INSPECTFLOW_MAIL_MODE` 是郵件行為唯一模式，僅 off／dry-run／on，預設 off；off 不啟用郵件流程、不連 SMTP，沿用臨時密碼；dry-run 啟用相同帳號／token 流程，但只寫安全化伺服器寄送紀錄、不連 SMTP；on 正常寄送。「郵件已啟用」專指 dry-run 或 on，不代表已實際寄出，臨時密碼的直接改密碼例外依 AUT-R34／R59 優先。模式、SMTP 主機／連接埠、TLS 模式、選填帳密、寄件／回覆位址、公開 HTTPS 基底與排程放 `.env`（0600），不放公開 TOML；Compose、.env.example 與部署檢查同步欄位。TLS 模式為 starttls-required／starttls-opportunistic／none，預設 starttls-required：required 在伺服器未提供 STARTTLS 時失敗；opportunistic 只在未提供時可使用明文、提供時須升級並驗證憑證；none 明確不啟用 TLS。前兩種在握手或憑證錯誤時都不得降級重試。支援以主機來源授權的 SMTP 轉送（25 port、免帳密），帳密選填。on 缺必要 SMTP／公開網址或任一模式值非法時阻擋啟動；dry-run 不要求可用 SMTP，但仍驗證流程需要的公開網址。INSPECTFLOW_PUBLIC_BASE_URL 為可信 HTTPS 絕對網址，可含子路徑，不含 userinfo、query、fragment；信中連結只用此基底加 AUT-R57 的 fragment token，不用 Host／X-Forwarded-Host。只在既有 GET /api/v1/deployment/profile 公開衍生的 auth.password_reset_enabled（off=false，其餘=true）與固定 mail_delivery_notice（SUP-R33），不新增公開設定端點或洩漏 SMTP。寄件名固定「InspectFlow 查核系統」，是部署端白名單指定名稱，刻意與頁面標題不同；改名須先通知部署端加白名單。實際寄件／回覆位址、網域、relay、來源授權、額度只在主機，不進 repo／issue／PR／測試。 | 必須（寄件名稱）；其餘為規格設計契約 | KD-77、KD-81；[負責人 2026-12-21 指示](https://github.com/speko-tw/inspect-flow/issues/1208) 的寄件名稱；模式、TLS、公開欄位與連線細節為規格設計，非負責人裁定；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| PDP-R40 | 【產品】同機背景寄送，交易提交後才寄，不引入 Redis／Celery。保存寄送紀錄（用途、user、收件者、狀態、次數、下次嘗試時間、安全錯誤類別），狀態至少可分排隊、寄送中、成功、失敗、dry-run、取消。有限次重試且間隔遞增；上限與退避集中為正值部署設定、在 #1209 計畫寫明預設與邊界。含連結信只在記憶體組成，不持久化明文 token 或信件全文；需重試或重啟時須產生新 token 並撤銷舊 token，不得為可重試而存明文。寄前重新驗帳號／用途與收件 email，已過期／撤銷／失去資格取消。跨程序領取、資料回滾及寄後狀態不確定須有測試；逾期彙整以 user＋臺灣日期唯一及不可重寄的派送保留策略確保至多一封，SMTP 已接收但狀態未寫回不得盲重試。安全信寄送失敗不得誤報寄送成功；已生效的帳號操作維持結果，另顯通知失敗類別與重寄／後備出路，不得洩漏秘密。 | 必須 | KD-79～KD-81；PR-11、PR-14；#1209、#1213；資料與重試機制為規格設計（非負責人裁定）；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| PDP-R41 | 【產品／部署端】模式依 PDP-R39，示範站與演練環境即使載入正式 email、SMTP 及待寄紀錄亦須由環境隔離強制 dry-run，只記安全化寄送紀錄／日誌，不連 SMTP；不得記錄密碼、token、信件全文或完整真實收件位址。自動測試只用替身。還原備份後先停 worker、保留 dry-run 並取消還原出的舊待寄／重試紀錄及未完成郵件 token，不重播舊信；由 dry-run 恢復 on 前，須建立新的寄送世代與當日彙整防重寄柵欄，當日已寄狀態無法可靠重建時略過當日彙整，以保證每人每日最多一封，不以重新開機清除冪等。只有部署端確認環境／收件來源後才可顯式改成 on；Admin 逾期開關另依 ADM-R87，不代替郵件模式；正式 SMTP 實測須獨立於演練且僅用獲授權測試信箱，證據去識別。 | 必須 | KD-81；PDP-R36；#1209、#1213；世代與柵欄為規格設計（非負責人裁定）；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |
| PDP-R42 | 【產品】提供繁中純文字與簡單 HTML 信件範本，使用固定寄件顯示名稱，頁尾保留既有開發商資訊；密碼不可放信中。CLI mail-test 與 Admin「寄測試信」共用寄送底座；Admin 端後端驗權、限速，限可控的測試收件者，非 Admin 拒絕。成功／失敗都有寄送紀錄，off 不啟用／不連網、dry-run 只記模擬而不真寄；對外回應與日誌不回傳 SMTP 憑證、token 或全文。release.json 與 docs/release.md 須宣告新表、預期筆數／變動原因、環境變數名稱與新增外呼；還原／重試與 TLS 整合測試須涵蓋 SQLite 與 PostgreSQL。 | 必須 | KD-81；PDP-R32、R36；#1209；範本與介面細節為規格設計（非負責人裁定）；除明列負責人要求外，本條細節為規格設計，非負責人裁定 |

### 公司帳號登入部署需求（#1244）

依 [KD-83](../../intents/03-decisions-and-stack.md#kd-83) 與 [`external-identity-sync`](../external-identity-sync/spec.md)；設定名稱與預設值為協調者判斷，可推翻。

| 編號 | 需求 | 強度 | 依據 |
|---|---|---|---|
| PDP-R46 | 【產品／部署端】部署 `.env` 新增（皆不進 repo，`.env.example` 只放空白範例）：`INSPECTFLOW_ENTRA_TENANT_ID`、`INSPECTFLOW_ENTRA_CLIENT_ID`、`INSPECTFLOW_ENTRA_CLIENT_SECRET`。**啟用判斷只看這三個**：全空＝功能不存在，`INSPECTFLOW_PUBLIC_BASE_URL`（郵件功能既有設定，PDP-R39）有沒有值都不影響，只開郵件的現有站台升級後照常啟動；三者任一有值，才要求三項加 `INSPECTFLOW_PUBLIC_BASE_URL` 共四項齊備，缺哪項啟動拒絕並指出變數名稱、不含任何值。選填 `INSPECTFLOW_ENTRA_SECRET_EXPIRES_ON`（日期，30 天內到期時 Admin 首頁提醒）、`INSPECTFLOW_COMPANY_LOGIN_EMAIL_DOMAINS`（逗號分隔小寫網域）、`INSPECTFLOW_COMPANY_LOGIN_HOME_COMPANY`（須與既有公司名稱完全相同）。個資告知文字放使用單位部署設定檔（KD-77 第二層，鍵名由 #1244 計畫訂定）。非法值（網域格式、日期格式）啟動拒絕並指出變數名稱。 | 必須 | KD-77；PDP-R39；EIS-R01、R02 |
| PDP-R47 | 【產品】`validate_deployment_config` 與部署前檢查納入公司登入設定：三個 `INSPECTFLOW_ENTRA_*` 全空則略過（不報錯）；任一有值時檢查四項是否齊備、網域與日期格式、對應公司是否存在（找不到只警告）、個資告知文字有無（沒有只警告）、啟用的本機命名 Admin 是否至少兩位（少於只警告，EIS-R19）；輸出只顯示有或沒有，不輸出機密值。公開 deployment profile 只新增 `auth.company_login_enabled`（SUP-R33），不得帶任何設定值。 | 必須 | SUP-R33；EIS-R03、R19；PDP-R39 的檢查做法 |
| PDP-R48 | 【產品／部署端】對外連線只有 `login.microsoftonline.com`（授權、權杖、探索文件、金鑰）與 `graph.microsoft.com`（本人資料），皆為 HTTPS、由伺服器發出；依 PDP-R36 在 `release/outbound-calls.json` 以 `entra.authorize`、`entra.token`、`entra.discovery`、`entra.jwks`、`graph.me` 登記（名稱、用途、傳輸、保護），並於 Release Notes 與 `release.json` 宣告；`docs/release.md` 的「新增對外呼叫檢查」逐項通過。部署端須確認**伺服器本身**（不只員工瀏覽器）能連出這兩個主機，防火牆與代理規則先行處理；不通時維持不啟用。啟用前另須確認業主 IT 對「使用者能否自行修改自己的 `mail`、信箱是否只由 IT 指派」的答覆（EIS-R12 的啟用條件）：IT 答覆前不得在正式站啟用；若允許自改，須先修改規格（取消免密碼的「是」）才能啟用。 | 必須；應（連線確認） | PDP-R36；docs/release.md；EIS-R20 |
| PDP-R49 | 【部署端】用戶端密碼只存主機 `.env`，不進映像檔、repo、日誌、備份 manifest 與任何 API 回應；輪替流程（新密碼上線後再作廢舊密碼）與到期提醒寫入部署文件；密碼到期前 30 天起 Admin 首頁提醒（ADM-R99）。是否改用憑證**待確認**。 | 必須 | KD-77；EIS-R01 |
| PDP-R50 | 【產品／部署端】示範與演練環境（PDP-R41）預設不啟用公司登入：從正式備份還原後，因 `.env` 不含這些變數而自動停用；若要啟用，只能使用測試租用戶，不得把正式租用戶的設定帶進演練或示範環境；暫存表（`CompanyLoginState`）隨備份還原後須清除或視為過期。自動測試以假 IdP 完成（EIS-R21），不連真實 Microsoft。 | 必須 | PDP-R41；EIS-R21 |
| PDP-R51 | 【產品】實作 PR 須在 Release Notes 與 `release.json` 宣告：新增一張暫存表（`CompanyLoginState`）、`User` 新增三個欄位（`external_provided_fields`、`company_login_allowed_until`、`external_unbound_at`）與 `AuthSession.login_method` 欄位、預期筆數（暫存表為 0；`User` 新欄位既有列為空清單與空值；`AuthSession.login_method` 既有列為 `password`）、四種新稽核事件（PDP-R34）、`release/outbound-calls.json`、`release/audit-events.json`、`release/overrides.json` 的對應條目；並附給業主 IT 的設定說明（[`docs/deployment/company-login-setup.md`](../../deployment/company-login-setup.md)）與上線前待確認項目的實測結果。 | 必須 | PDP-R32、R34、R36；EIS-Q1、Q2 |
| PDP-R52 | 【產品／部署端】回呼網址的查詢字串含一次性的 `code` 與 `state`：應用程式端遮蔽（EIS-R05），部署文件須另提供反向代理的對應設定（access log 不記回呼路徑的查詢字串，或整條路徑只記路徑），並列入啟用前檢查；日誌管線不得保存未遮蔽的回呼網址。登入與拒絕的應用程式日誌要在正式環境真的輸出，須先完成 [#1245](https://github.com/speko-tw/inspect-flow/issues/1245)（EIS-R16 的原因類別才有地方可查）。 | 必須 | EIS-R05、R16、R20；PDP-R49；協調者判斷（審查第 1 輪，可推翻） |

## 資料

本規格**不新增資料實體**，也不改資料表。

- 備份 manifest、資料報告與 `release.json` 是檔案輸出，欄位以 [#955](https://github.com/speko-tw/inspect-flow/issues/955)、[#947](https://github.com/speko-tw/inspect-flow/issues/947)、[#1032](https://github.com/speko-tw/inspect-flow/issues/1032) 的任務為準；三者共用的欄位（版本、alembic head、各表筆數、照片數與 bytes）命名一致；備份 manifest 另必填 image 名稱與 sha256 digest（PDP-R21），由先合併的任務定義，後合併者沿用。
- 稽核事件契約沿用 [`audit-log`](../audit-log/spec.md) 的事件目錄，不新增事件。

## 介面

| 類型 | 介面 | 用途 | 權限 |
|---|---|---|---|
| HTTP | `GET /api/v1/health` | 容器與外部健康檢查；只回 `status` | 公開 |
| HTTP | `GET /api/v1/version` | 回版本與選填 commit，供升級驗收 | 公開 |
| CLI（已有） | `app.cli.validate_deployment_config` | 部署前檢查設定檔（[`support-center`](../support-center/spec.md)） | 主機管理者 |
| CLI（已有） | `app.cli.init_system`、`app.cli.reset_admin_password` | 首次設定碼救援、admin 密碼救援（[`pilot-install`](../pilot-install/spec.md)） | 主機管理者 |
| CLI（待做） | 資料報告（PDP-R18，[#955](https://github.com/speko-tw/inspect-flow/issues/955)，名稱以該任務為準） | 升級與備份前後比對 | 主機管理者 |
| CLI（待做） | 線上備份（PDP-R27，[#947](https://github.com/speko-tw/inspect-flow/issues/947)，名稱以該任務為準） | 不停機備份與 manifest | 主機管理者 |
| 發版產物 | `release.json`（PDP-R32，[#1032](https://github.com/speko-tw/inspect-flow/issues/1032)） | 升級資訊的機器可讀來源 | 公開 |
| 代理回應契約 | 503／502／504 JSON（PDP-R15） | 維護與非預期停機的辨識 | 部署端產生，前端消費 |

## 驗收條件

「實機驗證」指在正式機或其隔離區執行，證據是去識別的演練紀錄；其餘可用 CI、靜態檢查或文件檢視驗證。

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| PDP-AC01 | 預設與 bind 兩種 Compose render | 執行 `python3 scripts/check-compose-config.py`；故意拿掉其中一項硬化設定 | 三個服務有 `read_only`、`cap_drop: ALL`、`no-new-privileges` 與有上限的 tmpfs `/tmp`；只有 `/data`、`/uploads`（與 app 的 `/config` 唯讀）可寫；拿掉任一項時檢查失敗；API 文件端點預設關閉 | PDP-R01、PDP-R05、PDP-R06 |
| PDP-AC02 | 正式機，另一台 VPN 用戶端 | 經 HTTPS 開啟頁面並檢視 `docker compose logs app`；檢查發布埠 | access log 是真實用戶端 IP 而非 Docker gateway；埠只綁 `127.0.0.1`（非 loopback 時轉送信任清單只有代理的精確 IP）；憑證含完整中繼鏈；上傳上限由代理與 app 各自回 413 | PDP-R02、PDP-R03 |
| PDP-AC03 | 自簽憑證期間與正式憑證驗證通過後各一次 | 檢視回應標頭 | 自簽期間**沒有** `Strict-Transport-Security`；正式憑證驗證通過後有一年期 HSTS；Nginx 範例有可切換的註解說明 | PDP-R04 |
| PDP-AC04 | 目前 repo 與一份部署 `.env` | 執行 `git ls-files \| grep '\.env$'`；檢查主機檔案權限；抽查 log 與 health 回應 | 前者無輸出；主機 `.env` 為 0600；log 與 health 沒有密碼、token 或機密 | PDP-R07 |
| PDP-AC05 | 空資料庫與一份會讓 migration 失敗的測試複本 | 以升級順序啟動；以失敗複本啟動 | 時間線顯示備份先於 migration、migration 先於 `initialize`、`initialize` 先於 `app` 接流量；migration 失敗時 `initialize` 與 `app` **未啟動**且沒有重試；停機後才備份與 migrate | PDP-R08、PDP-R09 |
| PDP-AC06 | 一個要發佈的版本 | 檢視 Release Notes、`.env.example`，並執行升級 | 都附 `TAG=版本@sha256:…`；升級紀錄顯示 `pull` 在 `down` 之前；升級前 digest 已保存在備份旁 | PDP-R10、PDP-R33 |
| PDP-AC07 | 一台有正式資料的主機 | 依 PDP-R11 開隔離區並還原最新備份、跑新版 migrate 與 initialize，演練後清除（實機驗證） | 隔離區的掛載清單**不含**正式 volume 名稱；正式 volume 的建立時間與內容摘要演練前後相同；各階段耗時與磁碟峰值已記錄；演練後容器、網路、暫存目錄與還原資料都已清除 | PDP-R11 |
| PDP-AC08 | 預設流程 B 的一次升級（實機驗證） | 依 PDP-R12 逐步執行 | 維護頁生效期間 API 路徑回 PDP-R15 的契約；鎖生效（備份、還原不能同時執行）；升級前備份在隔離區實際還原並驗證通過；`compose.yaml`、`.env`、代理設定與 digest 已另存；升級只做一次 | PDP-R12 |
| PDP-AC09 | 需要真實環境驗證的一次升級（流程 A，實機驗證） | 在測試中以非測試帳號寫入一筆資料，再進入還原前閘門 | 閘門偵測到非測試帳號寫入並**中止**，資料與基準備份都未被改動、轉人工；沒有非測試寫入時，還原升級後基準備份（不再 migrate）並與基準證據比對一致後才啟動 | PDP-R13 |
| PDP-AC10 | 一次刻意讓 migration 失敗的演練（隔離區） | 依 PDP-R14 回滾 | 沒有重試也沒有 alembic downgrade；還原升級前備份後以舊 digest 與舊設定啟動、資料與升級前一致；舊版從未連到已升級的資料庫 | PDP-R14 |
| PDP-AC11 | 維護模式的代理與一份已開啟的頁面 | 對 API 路徑（含 `health`）、非預期停機（502／504）與 app 自身 5xx 各發請求 | 維護：503＋`reason=maintenance`＋`Retry-After: 120`＋`no-store`，body 為 JSON；非預期停機：同一 `code`、`reason=upstream_unavailable`、**無** `Retry-After`；app 自身 5xx 原樣傳回；非 API 路徑由靜態維護頁回應 | PDP-R15 |
| PDP-AC12 | 一次完成的升級 | 依 PDP-R16 驗收 | `migrate`／`initialize` 結束碼 0；`version` 等於目標版本；revision 等於 `release.json` 的 `alembic.head`；持續存在表筆數僅在 `tables.may_change_rows` 列出的項目依原因有差異；新表依 `tables.new` 核對（有 `expected_rows` 比對該整數；有 `expected_rows_from` 比對該來源表升級前的 `COUNT(*)`；有 `expected_rows_check: "manual"` 依 Release Notes 載明的方式核對），移除表依 `tables.removed` 清單核對；跨多版逐一檢查中間版本的 `release.json`；`integrity_check` 通過、照片引用無缺漏；volume 建立時間不變 | PDP-R16 |
| PDP-AC13 | 操作腳本與一次中斷的還原 | 嘗試 `down -v`；在還原中途中斷後重新執行；執行不可逆刪除 | `down -v` 被拒絕；中斷後只能前進到下一個安全點或整體回退，不重跑破壞性步驟；不可逆刪除前要求雙人確認（實機驗證） | PDP-R17 |
| PDP-AC14 | 正常資料、一個被刪掉的被引用照片檔、一個孤兒檔 | 在 app 容器內執行資料報告 CLI | 正常資料結束碼 0；缺檔時結束碼非 0 並列出該 key；孤兒檔另列且不影響結束碼；執行前後資料庫檔案 sha256 不變（以停機副本驗證）；輸出含 PDP-R18 的全部欄位 | PDP-R18 |
| PDP-AC15 | 一份備份組與一個含檔案存放範本的測試資料 | 檢視備份內容 | 含資料庫與資料庫引用的全部照片（現場版、內業版）；範本檔案在內；設定（`.env`、`compose.yaml`、代理設定、digest）隨備份複製且 `.env` 為 0600；衍生檔得缺 | PDP-R19 |
| PDP-AC16 | 試營運期間的正式機；啟用線上備份後的環境 | 檢視備份間隔；模擬資料庫損毀並計時還原（實機驗證） | 試營運：最近一份備份不超過 24 小時；正式大量使用後：資料庫備份間隔不超過 4 小時、還原耗時在 4 小時內 | PDP-R20 |
| PDP-AC17 | 一份剛完成的備份 | 檢視 manifest；移除 manifest 的 digest 欄位；故意破壞備份後再驗證 | manifest 含 `integrity_check`、`foreign_key_check`、alembic revision、各表筆數與摘要、照片對帳、app 版本、alembic head、**image 名稱與 sha256 digest**；缺 digest 的備份不計入有效備份；被破壞的備份驗證失敗並**不計入**；升級前備份已在隔離區還原並用新版 migrate 比對 | PDP-R21 |
| PDP-AC18 | 線上備份進行中，同時發生：新照片上傳、內業編修（換 OFFICE storage key 並刪舊檔）、結果更正取代、公司 Logo 更換 | 完成備份並還原到隔離區；另在持鎖期間重送上述會刪檔的操作 | 還原後資料庫引用的照片檔（含 Logo）全數存在；備份複製期間的編修、更正取代與 Logo 更換等到鎖釋放後才刪舊檔並完成，逾時則回可重試的 503 且**舊檔未被刪**；新上傳不被鎖阻擋；多出的檔案只出現在資料報告的孤兒清單；還原後 `integrity_check` 通過 | PDP-R22 |
| PDP-AC19 | 已有超過 14 組備份與一組升級前備份 | 觸發輪替 | 保留最新 14 組；最新一組驗證通過者未被刪；升級前備份不受輪替影響 | PDP-R23 |
| PDP-AC20 | 上線前的風險清單 | 檢視 | 「備份與資料在同一台主機、尚無異機或異地備份」已列為已知風險並註明排在 0.10.x，且**不**阻擋上線；異地備份落地後，清單有位置與最近一次異地複本時間 | PDP-R24 |
| PDP-AC21 | 一份損壞的備份、一份缺 image digest 的 manifest 與一份正常備份 | 依 PDP-R25 還原 | 損壞備份與缺 digest 的備份都在刪除現有資料**之前**即停止並明確報錯、現有資料不變；正常備份還原後與 manifest 比對一致；以 manifest 的版本（digest）啟動；用不同版本啟動時需先走升級演練，且全程沒有 downgrade | PDP-R25 |
| PDP-AC22 | 每日備份排程與一次維護時段重疊 | 在維護期間觸發 | 備份、升級、還原互斥（鎖與維護旗標，逾時會釋放）；維護期間暫停輪替；排程未被停用；撞到維護的備份只依狀態檔清單刪除，沒有用 glob（實機驗證） | PDP-R26 |
| PDP-AC23 | 運作中的 app 與持續寫入 | 執行線上備份 CLI 並還原 | 備份期間 `health` 持續回 200，上傳等一般寫入不中斷（僅會刪檔的操作依 PDP-R22 可能等待）；manifest 與 PDP-R21 欄位一致；還原後 `integrity_check` 通過、照片可讀 | PDP-R27 |
| PDP-AC24 | 運行中的 app | 以 curl 打 `health`、`version`；檢視 healthcheck 設定與 `health` 回應 | `health` 只回 `{"status":"ok"}` 且不含機密；`version` 只回版本與選填 commit；healthcheck 直接打容器內 HTTP，反向代理停止時仍判斷為健康 | PDP-R28 |
| PDP-AC25 | 一台完成部署的主機 | 逐一製造七類異常（備份過舊、維護旗標卡住、health 失敗、磁碟 >85%、失敗的 systemd 單元、憑證剩 <30 天、備份排程缺失） | 每一類在下一個週期被偵測到並標為異常；恢復後轉為正常（實機驗證） | PDP-R29 |
| PDP-AC26 | 監控停止更新超過 30 分鐘；並分別製造警告（磁碟 >85%）、嚴重（備份失效或磁碟 >95%）與其恢復（實機驗證） | 開啟內網健康頁、檢視日誌與收件匣；異常持續超過 6 小時 | 健康頁標 STALE；異常已寫入主機日誌；每個狀況寄出一封 email，主旨符合 `［Inspect Flow］<嚴重度>：<檢查項目> <狀態>（<環境>）`，內文含狀況、開始時間、影響範圍、目前數值與門檻、建議處置；持續中每 6 小時最多再提醒一次；恢復時寄一封「已恢復」；收件地址只在部署端設定，repo 內檢索不到 | PDP-R30 |
| PDP-AC27 | 上線檢查清單 | 檢視時間同步一項 | 清單記錄主機目前的時間同步狀態；未同步時列在已知風險並註明排在 0.10.x，**不**阻擋上線 | PDP-R31 |
| PDP-AC28 | 一次發版 | 檢視 GitHub Release 與 CI | Release 附 `release.json`，含 PDP-R32 列的全部欄位；CI 驗證其結構；內容與實際 image digest、alembic head、migration 一致（故意改錯時 CI 失敗） | PDP-R32 |
| PDP-AC29 | `release.json`、Release Notes、`.env.example` | 對照 | 三處 digest 一致；Release Notes 寫明有無 migration 與 `compose.yaml`、`.env` 的增減 | PDP-R33 |
| PDP-AC30 | 公開事件清單與一次改動事件欄位的變更 | 檢視文件與 Release Notes | 清單的事件代碼與關鍵欄位有文件；改名、改欄位語意或停止寫入時，Release Notes 與 `release.json` 都有標明（以改動事件的演練 PR 驗證） | PDP-R34 |
| PDP-AC31 | 剛交付的正式機 | 依 PDP-R35 驗證 | 全程不登入、不寫測試資料；`version`、`health`、子路徑轉址與靜態資源、上傳上限、28 種以上跨站寫入負面測試（403）、同源未登入寫入（401）、cookie 屬性、loopback 綁定全部通過；稽核紀錄沒有測試痕跡 | PDP-R35 |
| PDP-AC32 | 一次發版前檢查 | 檢視 `docs/release.md` 的檢查項與 diff | 有「新增對外呼叫」檢查項；本次有新增時，Release Notes 與 `release.json` 已標明（沒有新增時寫明「無」） | PDP-R36 |
| PDP-AC33 | 啟用跨站寫入防護的 app 與代理 | 送 `same-site`、`cross-site`、未知值的寫入請求，再暫時拿掉代理規則重送 | app 單獨即擋下全部請求；代理規則存在時兩層都擋；代理規則為選用，不影響 app 單獨的結果 | PDP-R37 |
| PDP-AC34 | 一次要上線的交付 | 依三層上線條件逐項勾核 | 每條含來源、對應需求／AC、現況與證據狀態；未驗證明確標示；N 週與未裁定硬門檻不自行定值 | PDP-R38 |

## 現況對照

部署端 2026-12-13 回報（已去識別）與本規格規則的差距，供排序；現況會變，規則才是依據。

| 規則 | 正式機現況 | 差距 |
|---|---|---|
| PDP-R01、R05、R06 | 單台 Compose、單一 root 檔案系統、已硬化 | 無 |
| PDP-R03、R04 | 自簽憑證、HSTS 關閉 | 等正式憑證，屬部署端事項 |
| PDP-R10～R14 | 先依 digest 拉映像再停機；隔離演練；升級前備份在隔離區還原；v0.7.0 整體 4～5 分鐘、停機約 13 秒 | 演練、dry-run、驗收與文件仍是人工；PDP-R13 流程 A 的還原工具由部署端撰寫（[#86](https://github.com/speko-tw/inspect-flow/issues/86)） |
| PDP-R15 | 部署端已提供靜態維護頁 | 前端橫幅屬 #1007 |
| PDP-R18 | 部署端自行收集資料報告 | 官方 CLI 待 [#955](https://github.com/speko-tw/inspect-flow/issues/955) |
| PDP-R20、R21、R23、R26 | 每日停機備份並立即驗證（integrity、外鍵、筆數與摘要、照片對帳、manifest）；保留 14 組；共用鎖與維護旗標 | RPO 24 小時已達成；4 小時 RPO 待 [#947](https://github.com/speko-tw/inspect-flow/issues/947) |
| PDP-R24 | 只在同一台主機本機磁碟 | 最大風險；已裁定需要，位置待 IT 提供，排 0.10.x |
| PDP-R29、R30 | 每 15 分鐘 7 項；只寫日誌與內網健康頁（30 分鐘未更新標 STALE）；磁碟 85% | **沒有主動推播**；email 推播已裁定（PDP-R30），待部署端實作 |
| PDP-R31 | 主機尚未做時間同步 | 已裁定需要、排 0.10.x，待 IT 提供內部 NTP |
| PDP-R32 | 版本資訊靠人工收集 | 待 [#1032](https://github.com/speko-tw/inspect-flow/issues/1032) |
| PDP-R35 | 重置後不登入，只做免登入檢查，演練用備份副本 | 無 |
| 資料量 | `/data`、`/uploads` 大小與週成長：NOT_RUN（需管理員權限，部署端下次補）；資料庫不到 1 MB、照片 0，量級很小 | 待補數據（PDP-Q2） |

## 裁定紀錄

| 日期 | 裁定 | 落在 | 來源 |
|---|---|---|---|
| 2026-12-08 | 不另設測試主機，每次升級在同機隔離區演練；正式機測試資料政策（預設流程 B、必要時流程 A、正式機不寫測試資料） | PDP-R11～PDP-R13、PDP-R35 | [#86](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7509424744) |
| 2026-12-08 | RPO／RTO：試營運 RPO 24 小時；正式大量使用後資料庫 RPO ≤ 4 小時、RTO ≤ 4 小時（前提 #947） | PDP-R20、PDP-R27 | [#98](https://github.com/speko-tw/inspect-flow/issues/98) |
| 2026-12-13 | 告警推播：先用 email，寄開發方支援信箱（地址放部署端設定，不寫進 repo）；主旨加 `［Inspect Flow］`；嚴重度分嚴重、警告、已恢復，持續中每 6 小時最多提醒一次 | PDP-R30 | [#86](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656264264) |
| 2026-12-13 | 主機 NTP：需要，不列為現階段上線阻擋條件，排 0.10.x | PDP-R31 | [#86](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7656264264) |
| 2026-12-13 | 異地或異機備份：需要，尚未規劃位置、不列為現階段阻擋條件，排 0.10.x，位置由 IT 提供；之前列為已知風險 | PDP-R24 | [#98](https://github.com/speko-tw/inspect-flow/issues/98#issuecomment-7656264579) |

## 升級流程與待確認事項

升級採「演練 → 試跑 → 正式升級」：先以正式備份副本在同機隔離區演練；維護時段停機備份，並以同一份備份做隔離還原驗證；預設流程 B 在隔離區完成功能測試後，正式機只升級一次並做免登入檢查。只有需真實環境測試時才採流程 A，使用專用測試帳號與還原前閘門，再還原升級後基準備份。升級前備份保留至驗收通過後 N 天，N 待裁定。`release.json` 是版本、digest、alembic head、migration 與可能改變筆數資料表的契約；前後資料報告中，持續存在表只允許 `tables.may_change_rows` 明列的筆數變更；新增表依 `tables.new` 的 `expected_rows`（或 `expected_rows_from` 指向的來源表升級前筆數、`expected_rows_check: "manual"` 載明的方式）核對，移除表依 `tables.removed` 清單核對；跨多版逐一檢查每個中間版本的 `release.json`。依據：[負責人 #86 流程裁定](https://github.com/speko-tw/inspect-flow/issues/86#issuecomment-7509424744)、[#109 部署建議](https://github.com/speko-tw/inspect-flow/issues/109#issuecomment-7508788281)、[release.json 契約](../../release.md#releasejson)。

### 待負責人確認

- 上線後觀察期 N 的週數。
- 三層條件中，除已裁定事項外，哪些提案條件屬硬門檻、哪些可作為風險接受。
- 升級前備份於驗收通過後保留的 N 天數（#86 未指定）。

### 待部署端補證據

- v0.7.3 已成功升級的逐項驗收證據及目前條件的實際運作狀態；未提供證據者維持未驗證。

### 業務郵件驗收（#1208／#1209）

| 編號 | Given | When | Then | 對應需求 |
| --- | --- | --- | --- | --- |
| PDP-AC35 | off／dry-run／on；非法模式及 on 缺值；免帳密 port 25；三種 TLS 模式各測伺服器支援／不支援及憑證／握手錯誤；HTTPS 子路徑基底與偽造 Host | 啟動、部署檢查、寄測試信並讀既有 profile | off 無流程且不連網；dry-run 走流程但不連 SMTP、只記模擬；on 正常，缺必要值／非法值拒絕；required 缺 STARTTLS 失敗，opportunistic 僅無支援時可明文、升級失敗不降級，none 不升級；固定名稱與頁面標題不同；既有 profile 只增 SUP-R33 白名單衍生欄位，不新增公開端點，不含實際 SMTP 值 | PDP-R39 |
| PDP-AC36 | SQLite 與 PostgreSQL；交易回滾、SMTP 斷線、worker 並發／重啟、寄後未記成功的故障、token 過期／撤銷及 email 更正 | 寄送、重試至上限、重啟後重試 | 提交後才寄、失敗分類可查、退避遞增且有上限；資料不存 token／全文；重試重新發 token、舊 token 失效；失資格者取消；不確定寄送不盲重寄當日彙整，並發至多一封 | PDP-R40 |
| PDP-AC37 | 演練／示範複製正式 email、SMTP、待寄／重試及當日彙整資料 | 啟動、還原、重啟、觸發安全信／測試信／彙整，再顯式準備正式恢復 | 預設 dry-run 且 SMTP 替身呼叫為零，有安全化紀錄無 token／真實完整收件位址；舊信與 token 取消、舊佇列不重播；正式恢復需新世代與當日防重柵欄，無可靠已寄紀錄則略過當日 | PDP-R36、PDP-R41 |
| PDP-AC38 | Admin／非 Admin、CLI、測試信限流邊界與一次郵件功能發版 | 寄成功／失敗、dry-run，檢查範本與 release 產物 | 非 Admin 拒絕，超限不寄；有無機密的成功／失敗紀錄，文字／HTML 繁中、固定名稱及既有頁尾；Release Notes、release.json 與 release.md 宣告外呼、新表與筆數、環境變數且不含實際值 | PDP-R32、PDP-R36、PDP-R42 |

### 公司帳號登入部署驗收（#1244）

| 編號 | Given | When | Then | 對應需求 |
|---|---|---|---|---|
| PDP-AC42 | 三個 `INSPECTFLOW_ENTRA_*` 全空（含只設公開網址、郵件開啟）、只設部分、三個齊備但缺公開網址（郵件模式 `off`）、四項全設、非法值 | 啟動與部署檢查 | 全空（含只設公開網址）正常啟動且功能不存在；部分設定或缺公開網址啟動拒絕並指出變數名稱且不含值；非法值指出名稱；四項全設正常 | PDP-R46 |
| PDP-AC43 | 對應公司存在與不存在、有無個資告知文字、本機 Admin 兩位與不足 | 執行 `validate_deployment_config` | 只顯示有或沒有；不存在、沒有告知、Admin 不足只警告；輸出無機密；profile 只多 `auth.company_login_enabled` | PDP-R47 |
| PDP-AC44 | 發版產物與前端建置 | 檢查 `release/outbound-calls.json`、Release Notes、`release.json` | 五個 `entra.*`／`graph.me` 用途已登記並宣告；沒有其他新增對外主機；`docs/release.md` 檢查通過 | PDP-R48 |
| PDP-AC45 | 部署端伺服器可連／不可連兩個主機；IT 對信箱可否自改的答覆未取得／允許自改／不允許 | 啟用前檢查 | 文件有確認步驟；不通時維持不啟用；未取得答覆或允許自改時不得在正式站啟用（檢查清單明列） | PDP-R48 |
| PDP-AC46 | 密碼設定、輪替、到期前 30 天；日誌、備份 manifest、API 回應 | 檢查各處與 Admin 首頁 | 密碼只在 `.env`；無任何外洩；到期前有提醒；輪替文件齊備 | PDP-R49 |
| PDP-AC47 | 從正式備份還原的演練與示範環境；新表、新欄位與升級；回呼網址的日誌 | 啟動、升級、走一次登入 | 預設停用公司登入、暫存列已清除或過期；發版宣告新表、新欄位及預期筆數；附 IT 設定說明；應用程式與代理的日誌都不含 `code`、`state`，文件有代理設定 | PDP-R50、R51、R52 |

## 待釐清

以下**都未經負責人裁定**（已裁定的見上方[裁定紀錄](#裁定紀錄)），「協調者建議」只是整理來源與現況後的提案，負責人可推翻。

<a id="pdp-q1"></a>
- **PDP-Q1：備份範圍其餘項目**（[G-10](../../intents/05-open-questions.md#g-10)）。RPO／RTO 已裁定；範本檔案、衍生檔與已核發 DOCX／PDF 的處理仍待整理。**協調者建議**：資料庫與照片同一個一致備份組（必備）；範本若以檔案存放也納入；可由原圖重新產生的衍生檔得不備份；已核發 DOCX／PDF視為不可變的正式紀錄，另做只增不減的封存，保留期更長並附 sha256 清單；`.env`、`compose.yaml` 隨每份備份複製。
<a id="pdp-q2"></a>
- **PDP-Q2：資料量門檻與伺服器規格**（[OQ-18](../../intents/05-open-questions.md#oq-18)，伺服器規格依來源「應由 Pilot 實測資料決定」）。`/data`、`/uploads` 大小與週成長尚未量測（NOT_RUN）。**協調者建議**：現階段只定最低建議，2 核、4 GB、SSD，磁碟主要由照片決定（照片總量 ≈ 每次檢查照片數 × 平均大小 × 檢查次數 × 保存年限，備份若放同一顆磁碟再乘保留份數）；數值門檻等部署端補到實測資料再訂。以下訊號出現時才重新評估規格或轉 PostgreSQL（[KD-08](../../intents/03-decisions-and-stack.md#kd-08)）：還原實測超過 2 小時（已定，啟動 #947）、SQLite 寫鎖等待逾時（503）頻繁出現。
<a id="pdp-q3"></a>
- **PDP-Q3：磁碟告警的補充規則與升級前備份保留天數 N**（[OQ-18](../../intents/05-open-questions.md#oq-18)）。磁碟 >85% 警告、>95% 嚴重已隨告警嚴重度裁定（PDP-R30）；負責人 2026-12-08 對升級前備份只寫「保留到驗收通過後 N 天」，沒有訂 N。**協調者建議**：另加「存放 volume 與備份的檔案系統可用空間小於最近一份備份的 2 倍」就警告（否則下次備份會失敗），並在演練前檢查可用空間；N 取 14 天，與每日備份保留份數同量級。
<a id="pdp-q4"></a>
- **PDP-Q4：已核發 DOCX／PDF 的封存方式**。報告能力上線後才有；屬 [`report-delivery`](../report-delivery/spec.md) 與 PDP-Q1，本規格先不定。
<a id="pdp-q5"></a>
- **PDP-Q5：公開稽核事件清單的落點與初始內容**。**協調者建議**：在 [`audit-log`](../audit-log/spec.md) 的事件目錄加一欄標示「公開」，由 [#1032](https://github.com/speko-tw/inspect-flow/issues/1032) 決定初始清單（至少含帳號停用／啟用的 `user.active_changed` 與專案經理異動的 `project.manager_transferred`、`project.manager_assigned`；外部協作帳號到期已隨 P3 移除）；`audit-log` 已凍結，加欄位屬範圍變更，需先走 spec-change。
<a id="pdp-q6"></a>
- **PDP-Q6：官方隔離演練的 Compose override**（[#934](https://github.com/speko-tw/inspect-flow/issues/934)）。現況靠文件指示用 bind mount 覆寫，容易人工打錯。**協調者建議**：提供官方演練用的 override 範例（獨立 project、bind mount、另一組 port 與子網），或讓 volume 名稱可依 project 設定；列為計畫選配任務 T8，不阻擋其他任務。
<a id="pdp-q7"></a>
- **PDP-Q7：非完全確定的判定**。（1）PDP-R13 的還原前閘門只能偵測 `created_by`／`updated_by`、`auth_sessions.last_seen_at` 與代理的寫入請求來源，**非完全確定**能涵蓋所有寫入路徑，新增寫入路徑時要回頭檢查；（2）PDP-R22 的互斥鎖放在資料 volume、由 app 與備份 CLI 兩個容器共用，跨容器的 advisory lock 是否可靠**非完全確定**，由 [#947](https://github.com/speko-tw/inspect-flow/issues/947) 實作時以並行測試證明；不可靠時改由資料庫層鎖（需 migration）；（3）PDP-R15 的契約由代理產生，app 端沒有對應實作，驗收靠實機。

## 變更紀錄

- 意圖變更＋範圍變更（負責人指示，2026-12-21，[#1208](https://github.com/speko-tw/inspect-flow/issues/1208)）：新增 PDP-R39～R42、PDP-AC35～AC38 郵件底座、部署連線及演練防護；PDP-R30 區分部署告警與業務信，R32／R36 納入發版外呼宣告。本 PR 僅修改文件，後續實作依相關 issue；合併前新增條文仍為草稿。寄信重設、變更密碼寄信認證、0.7.x 排程與寄件名稱為負責人直接要求，其餘細節依 #1208 協調者決定與各條規格設計，不混作逐項負責人裁定。

- 新增本規格（#109，協調者整理，非負責人裁定）：依部署端 2026-12-13 的正式機現況，納入負責人已裁定的 [#86（2026-12-08）](https://github.com/speko-tw/inspect-flow/issues/86) 升級流程、[#98（2026-12-08，部分）](https://github.com/speko-tw/inspect-flow/issues/98) RPO／RTO 與 [PR-13](../../intents/02-principles.md#pr-13) 的部署順序；未定項列於待釐清。

- 範圍變更（負責人指示，[#1244](https://github.com/speko-tw/inspect-flow/issues/1244#issuecomment-8003922734)，2026-12-24）：新增公司帳號登入部署需求 PDP-R46～R52、PDP-AC42～AC47（環境變數、設定檢查、對外連線宣告、密碼保管與輪替、演練隔離、發版宣告）；細節為協調者判斷，可推翻。PDP-R43～R45 屬 #1214（另一個 PR）。
