# 簡易試用安裝（Docker Compose）

適用 Linux x86_64，使用 SQLite，客戶既有 Nginx 以公司 fullchain 憑證處理 HTTPS。手機經公司 VPN 連線，VPN DNS 必須能解析憑證上的網域。本系統只能透過 HTTPS 使用；容器內仍用 HTTP，由本機 Nginx 轉送。

安裝 [Docker Engine](https://docs.docker.com/engine/install/) 與 **[Docker Compose plugin 2.20.0](https://github.com/docker/compose/releases/tag/v2.20.0) 或更新版本**（本文使用 `up --wait --wait-timeout`；舊版須先升級）。執行者須在 docker 群組，或在本文所有 docker 指令前加 sudo。docker 群組具有主機管理權限。

## 1. 取得同版設定

先由負責人完成首次發布（見文末），公開的 GHCR package 不需要 `docker login`。首次試用 image tag 是 `pilot-test`。image 與設定必須取自同一份來源，避免新版 Compose 搭配舊 image。

在專用目錄執行；首次發布時 `SOURCE_REF=main` 是發布該 image 的 default branch。正式版本改成對應 Git tag（例如 `v0.6.0`，發布的 image tag 是 `0.6.0`，不含 `v`）；若 main 已前進，使用 workflow 發布時的完整 commit SHA 下載。

```sh
( set -eu
  mkdir -p inspectflow
  cd inspectflow
  SOURCE_REF=main
  SOURCE="https://raw.githubusercontent.com/speko-tw/inspect-flow/$SOURCE_REF"
  curl -fL "$SOURCE/compose.yaml" -o compose.yaml
  curl -fL "$SOURCE/deploy/.env.example" -o .env
  curl -fL "$SOURCE/deploy/nginx/inspectflow-root.conf.example" \
    -o inspectflow.conf
)
```

下載區塊在子 shell 執行；接著切換目前終端的工作目錄：

```sh
cd inspectflow
```

後續指令均在 `inspectflow` 目錄執行。編輯 `.env`：

- `INSPECTFLOW_IMAGE_TAG=pilot-test`：映像標籤，不使用開發用的 `INSPECTFLOW_VERSION`。
- `INSPECTFLOW_HOST_PORT=8080`、`INSPECTFLOW_BIND_ADDRESS=127.0.0.1`：主機 `127.0.0.1:8080` 對應容器 `8000`。Docker 發布的 port 會繞過 ufw，因此建議只綁 loopback。Nginx 在另一台主機時，才綁指定內網位址，並在網路層限制來源。
- `INSPECTFLOW_BASE_PATH=`：根目錄留空；子路徑填 `/inspectflow`，無結尾斜線。只接受英數字、底線、連字號的路徑片段。
- `INSPECTFLOW_ENABLE_API_DOCS=false`：正式環境預設關閉 `/docs`、`/redoc` 與 `/openapi.json`；只有維護時需要時才設為 `true`，並限制存取來源。
- 資料路徑先留空，使用固定具名 volumes `inspectflow-data`、`inspectflow-uploads`。不用 Python 3。

只支援部署範本列出的調校變數；Compose 明列轉送項目，不整份載入 `.env`。登入驗證採 DB 內的 opaque token hash，不需要 SECRET_KEY。登入 cookie 永遠是 Secure、HttpOnly、SameSite Strict、`__Host-`，無關閉設定。

Compose 以唯讀根檔案系統啟動服務，程式碼由 root 擁有；資料庫與照片仍分別寫入 `/data`、`/uploads`，暫存檔寫入容器重啟即清除的 `/tmp`。這些設定不改變本文件的 Compose 指令或主機路徑。

app 的 `/tmp` tmpfs 上限為 512 MiB：以單檔 30 MiB ×（預設 2 個處理中＋14 個排隊請求）= 480 MiB，另留 32 MiB 給其他暫存作容量估算。multipart 解析先於上傳並行限制，排隊數只是容量預算，並非伺服器保證的入站上限；多用戶、大量並行或調高單檔上限時，管理者須一起評估主機 RAM、調整 tmpfs 並在代理限制流量。tmpfs 按實際使用耗用記憶體；寫滿仍可能回 500，須監看用量並在容量耗盡前減少並行或擴容。migrate／initialize 不接收上傳，資料庫與 migration 重建檔寫入 `/data`，保留各 16 MiB 暫存；大型資料庫升級仍須在備份副本預演並監看空間。

### 複製範例設定檔並填寫（使用單位名稱、Logo、支援窗口）

同一個 image 靠一份設定檔變成特定使用單位的樣貌：登入頁與支援頁的使用單位名稱、環境標籤、Logo 與支援窗口。**不放設定檔也能正常使用**，只是登入頁顯示通用的「InspectFlow 工程查核系統」、支援頁沒有聯絡窗口。

在 `inspectflow` 目錄，從與 image 同一個 Git ref 下載範例（`SOURCE_REF` 與上節相同），存成 `config/inspectflow.toml`：

```sh
( set -eu
  SOURCE_REF=main # 與上節相同；正式版本用對應 Git tag
  SOURCE="https://raw.githubusercontent.com/speko-tw/inspect-flow/$SOURCE_REF"
  mkdir -p config
  curl -fL "$SOURCE/deploy/inspectflow.toml.example" \
    -o config/inspectflow.toml
)
```

用文字編輯器修改範例裡的示範資料。幾個重點：

- **格式是 TOML，所有文字都要用雙引號包起來**，例如 `title = "系統管理組"`。電話尤其要小心：寫成 `phone = 0212345678`（沒有引號、0 開頭）在 TOML 是語法錯誤，**整份設定檔會退回通用模式**（不只是丟掉那個欄位），要寫 `phone = "0212345678"`。檔案請存成 UTF-8（Windows 記事本的 BOM 沒問題）。
- **檔案裡寫的所有內容，都視為沒登入的人也看得到。** 不要放密碼、金鑰、內部分機、VPN 資訊；專案、人員、公司資料也不放這裡。
- 支援窗口請填**職稱與共用信箱或總機**，不要填個人手機與私人信箱。`phone` 是畫面上顯示的字，`tel` 是撥號用（只能有 `+`、數字、逗號），省略 `tel` 就只顯示電話、沒有撥號按鈕；每位窗口至少要有 `phone` 或 `email`，最多 10 位。
- `environment_label`（例如「試用環境」）只在非正式環境填；正式環境請不要填。
- **Logo 放在同一個資料夾**（`config/`），設定檔裡只寫檔名。格式只收 PNG、WebP、JPEG，**不收 SVG**；原檔不超過 1 MiB、不超過 400 萬像素。系統啟動時會轉成 PNG（最長邊 800 像素內）。最長邊低於 200 像素時檢查指令會警告（高解析螢幕上會模糊）；建議寬度 400 像素以上。可另外提供 `logo_dark` 給深色主題；沒有的話，深色主題會把同一張圖放在白色底板上。
- **三個 Logo 互不相干、不會同步**：頁尾的 SPEKO 標誌內建在 image 裡、不能關閉；這份設定檔的 Logo 只用在登入頁、首次設定頁與支援頁；管理員在「公司」頁上傳的公司 Logo 只用於公司頁與報告。管理員改了公司 Logo，登入頁不會變；設定檔的 Logo 也不會出現在報告或信件裡。
- **檔案權限**：設定檔與 Logo 為 644、資料夾為 755，容器內的服務帳號才讀得到：

  ```sh
  chmod 755 config && chmod 644 config/*
  ```

- 使用 SELinux 的主機，在 `.env` 設 `INSPECTFLOW_CONFIG_SELINUX=,z`（開頭是逗號）；這個變數與資料目錄用的 `INSPECTFLOW_SELINUX` 分開，互不影響。
- `.env` 的 `INSPECTFLOW_DEPLOYMENT_CONFIG=/config/inspectflow.toml` 是**容器內**的路徑，通常不用改；`INSPECTFLOW_CONFIG_DIR` 是主機上的資料夾（留空就是 `./config`），以**唯讀**掛到容器的 `/config`，只掛給提供網頁的 `app` 服務。

> **注意：`INSPECTFLOW_CONFIG_DIR` 打錯路徑時，系統不會啟動失敗，而是靜默進入通用模式**（Docker 對不存在的資料夾會建一個 root 擁有的空資料夾）。這時登入頁會變回通用版，只能靠啟動日誌與上線後核對發現，所以每次修改後都要執行下面的部署前檢查，並看日誌。

#### 部署前檢查

每次初次安裝、修改設定檔與升級前後都執行：

```sh
docker compose run --rm --no-deps app \
  python -m app.cli.validate_deployment_config
```

`--no-deps` 避免為了檢查而啟動資料庫與 migration 服務。指令用與正式啟動完全相同的規則檢查，逐項印出 `[OK]`、`[錯誤]`、`[警告]`，附欄位路徑與原因（例如 `[錯誤] support.contacts[0].phone：必須是文字，請用雙引號包起來`），最後印出「將會顯示」的預覽與錯誤、警告數量。常見提示：Logo 檔名大小寫不符（「找不到 `logo.png`，但有 `Logo.png`」）、欄位拼錯（「是否要寫 `support.contacts`？」）、檔案權限不足、SVG、檔案太大或解析度太低。有錯誤時結束碼非零；加 `--strict` 連警告也視為失敗，適合放進自動化流程。

#### 設定檔內容有誤時的降級行為

設定檔只是顯示用的背景資訊，內容有誤**不會讓系統無法啟動**，而是記錄 ERROR 日誌（只寫欄位路徑與原因，不寫內容）並降級：

| 情況 | 行為 |
|---|---|
| 沒設定、沒掛載資料夾、檔案不存在或讀不到、整個檔案不是合法 TOML、版本號缺少或不支援 | 整份設定視為無效，使用通用模式 |
| `identity` 或 `branding` 的某個欄位不合法（例如名稱太長、Logo 檔不合格） | 只丟掉那個欄位，其他照常 |
| 某位窗口不合法（例如沒填 `phone` 與 `email`） | 只丟掉那一位，其他窗口照常 |
| 未知欄位（例如拼錯） | 警告並忽略 |

#### 修改設定檔後的流程

設定檔修改後**必須重啟才會生效**，不做熱載入：

1. 修改 `config/` 內的檔案。
2. 執行上面的部署前檢查，修到沒有錯誤。
3. 重啟：`docker compose restart app`（掛的是資料夾，不必重建 image）。
4. 看日誌：`docker compose logs app`，找到「部署設定檔已載入（schema 1，N 位窗口，略過 M）」；`略過` 是被丟掉的欄位、區段、窗口或 Logo 的數量，不是 0 就要回頭看上面的 ERROR。日誌不會記錄聯絡內容。
5. 開登入頁與支援頁核對名稱、Logo 與窗口，**淺色與深色主題各看一次**。

設定檔的變更沒有系統內稽核，建議把 `config/` 放進維運用的版本庫，並以 PR 審查。

## 2. 啟動與設定 Nginx

```sh
( set -eu
  docker compose pull
  docker compose up -d --wait --wait-timeout 120
  docker compose ps -a
  docker compose logs initialize
)
```

預設固定 Docker 子網 `172.31.250.0/24`，信任 `127.0.0.1` 加上整個該子網，涵蓋不同 Docker 實作的本機 port 轉送來源，省去首次安裝手動查 gateway。port 只綁 `127.0.0.1`，遠端無法直接連入；此私有 bridge 子網只供本機 Docker 服務使用。因此只有本機程序及同網路的容器能提供受信任標頭；不要將不受信任的容器加入此網路。Nginx 範例覆寫用戶端提供的 X-Forwarded-For。

> **警告：若將 `INSPECTFLOW_BIND_ADDRESS` 改成任何非 `127.0.0.1` 位址，必須將 `INSPECTFLOW_FORWARDED_ALLOW_IPS` 改成只信任 Nginx 主機的精確 IP，不可再信任整個 Docker 子網，也不可用 `*`。** 同時限制只有 Nginx 能連入發布 port；以 app logs 確認轉送來源，不能直接沿用同機預設。

若子網和公司 VPN／既有 Docker 網路重疊，先 `docker compose down`，在 `.env` 將 `INSPECTFLOW_NETWORK_SUBNET` 改成經網管確認未使用的私網 /24（例如 `172.30.249.0/24`），讓 `INSPECTFLOW_FORWARDED_ALLOW_IPS` 留空以同步套用新子網，再 `docker compose up -d --wait --wait-timeout 120`。若自行填寫信任清單，也須同步修改。

**安裝後必驗：** 從另一台 VPN 用戶端透過 Nginx HTTPS 開啟頁面，再執行 `docker compose logs app`。access log 必須顯示真實用戶端 IP，不能是 Docker gateway。Docker Desktop 的轉送可能使用 VM 內部位址，不能代替客戶 Linux 主機的這項驗證；若出現 gateway，核對 Nginx 覆寫標頭及實際代理來源後調整精確信任 IP。

將下載的 `inspectflow.conf` 中的網域、port 與公司憑證路徑改成實際值，放到 Nginx 的設定目錄（例如 `/etc/nginx/conf.d/inspectflow.conf`）。`ssl_certificate` 必須包含完整中繼鏈，私鑰權限僅給 Nginx 管理者與程序讀取。依主機管理方式執行：

```sh
( set -eu
  sudo nginx -t
  sudo systemctl reload nginx
)
```

80 轉 443；VPN 環境不須對網際網路開放。換證時替換 Nginx 的 fullchain 與私鑰，重新 `nginx -t` 及 reload。手機顯示不安全時，檢查完整憑證鏈、公司 CA 信任與 VPN DNS。範例上限為 32 MiB，大於後端照片單檔預設 30 MiB，預留 multipart 欄位與標頭空間；讀取逾時為 60 秒。Compose 將照片寫入已掛載的 `/uploads`，下方手動備份會同時打包 `/data` 與 `/uploads`。

Nginx 範例會送出一年期 HSTS。瀏覽器記住後會強制 HTTPS，換證出錯可能讓使用者無法連線，也無法用 HTTP 暫時繞過。先修復有效憑證與完整鏈；若要撤回 HSTS，須在可正常驗證的 HTTPS 上回傳 `Strict-Transport-Security: max-age=0` 並讓用戶端成功連線，單純刪掉標頭不會清除已快取政策。

### 狀態變更請求的來源檢查

`SameSite=Strict` 以 site 判斷，同上層網域的其他子網域站仍屬 same-site，可能利用瀏覽器帶上登入 cookie 發送請求。系統依 AUT-R56 對 POST／PUT／PATCH／DELETE 先檢查 `Sec-Fetch-Site`：只放行 `same-origin`、`none`，拒絕 `same-site`、`cross-site` 及未知值；缺少時依序比對 `Origin`、`Referer` 的 origin。三者皆無的 CLI／示範腳本仍可使用；GET／HEAD／OPTIONS 與健康檢查不受影響。

對外 origin 由 Uvicorn 信任代理後的 scheme 與 Host 推得，與子路徑無關。Nginx 必須保留外部 Host（非預設 port 也要保留），覆寫 `X-Forwarded-Proto`，且 app 只信任實際代理；不可直接信任任意用戶端的轉送標頭。同源頁面的 XSS 仍可呼叫 API，因此共用主機名稱的應用必須受信任。

預設 `INSPECTFLOW_ALLOWED_ORIGINS=` 留空。確實需要額外可信來源時，設為逗號分隔的完整 origin，例如 `https://admin.example.com,https://app.example.com:8443`，再 `docker compose up -d`。只填 scheme、hostname 與選用 port，不含路徑、尾斜線或萬用字元；無效設定會使 app 啟動失敗。此清單只用於 Origin／Referer 備援，不覆蓋 Sec-Fetch-Site 的拒絕，也不自動開啟 CORS。403 `request.origin_forbidden` 時先核對瀏覽器來源與代理設定，不要為了解錯而任意擴大清單。

### 子路徑 `/inspectflow/`

優先使用專用主機名稱；與其他應用共用主機名稱時，只放受信任的應用，因為同源頁面的 XSS 可以呼叫 InspectFlow API。

改下載同版 `deploy/nginx/inspectflow-subpath.conf.example`，並在 `.env` 設 `INSPECTFLOW_BASE_PATH=/inspectflow` 後重建容器：`docker compose up -d`。若同網域已有 `server` 區塊，只複製範例中的兩個 `location` 區塊到既有 HTTPS server，不要再建重複的 server。只複製 `location` 不會帶入範例的 server 層安全標頭與 `client_max_body_size`；須將它們一併合入既有 HTTPS server，並檢查 location 自訂 `add_header` 是否影響繼承。Nginx 將 `/inspectflow` 轉至 `/inspectflow/`，再剝掉前綴轉送。不要同時由代理與 app 各剝一次。

同一個 image 在執行期注入入口資源、React Router basename、API 前綴與 manifest 的 start_url、scope、icons。深層網址重新整理也會使用絕對的部署前綴。因 `__Host-` 規則要求 Path=/，cookie 維持整個主機的 `/`，登出以同一路徑清除；同網域只部署一份 InspectFlow。現階段產品未註冊 service worker，沒有離線功能；本次保持停用，日後啟用時須一起驗證 scope。

## 3. 首次設定與登入

開啟 `https://公司網域/`（或 `/inspectflow/`），從 `docker compose logs initialize` 取得 `First-login code`，在首次設定頁設定密碼。設定碼有效 **24 小時**；一般重啟不會換掉有效碼。完成後登入帳號是 **admin**。設定 admin 密碼前，不要 `docker compose down` 或做備份（見第 4 節）；已有未使用的有效碼時，重啟只會在 `docker compose logs initialize` 顯示救援提示、不會重印碼。

尚未設定密碼時，`docker compose down` 或還原會使原初始化 logs 消失；logs 遺失或設定碼過期，須用下列救援指令重新產生：

```sh
docker compose run --rm --no-deps -T initialize python -m app.cli.init_system
```

這會廢止舊碼。已完成設定時不能重做；忘記 admin 密碼用互動救援：

```sh
docker compose run --rm --no-deps app python -m app.cli.reset_admin_password
```

以首頁、深層網址、建立專案及登出確認部署。主機本機 `http://localhost:8080` 測試時，支援 localhost Secure cookie 例外的瀏覽器可以登入；Safari 等瀏覽器行為可能不同，正式驗收用 HTTPS。`http://<IP>:8080` 不會送出 Secure cookie，無法維持登入是預期行為。

### 上線後檢查清單

- 首頁、深層網址、建立專案與登出都正常（見上）。
- 日誌有「部署設定檔已載入」一行，且 `略過` 為 0（有放設定檔時）。
- 開啟登入頁與支援頁，**確認支援頁的窗口正確、登入頁的使用單位名稱與 Logo 正確**，淺色與深色主題各看一次；非正式環境另確認有環境標籤徽章，正式環境沒有。
- 從另一台 VPN 用戶端用 HTTPS 開啟（見第 2 節「安裝後必驗」）。

## 4. 手動備份

> **注意**：若 admin 尚未設定密碼就停機（`docker compose down`），原 initialize logs 會消失，重啟也不會重印設定碼（碼只存雜湊、無法重新顯示）。此時請用第 3 節的救援指令重新簽發；舊碼會因此作廢。建議在設定 admin 密碼之後再備份。

先停止所有寫入，再由容器 tar 將資料庫與照片上傳目錄打包到主機，不需要 sudo 或查 volume 名稱。具名與 bind 模式使用完全相同的指令。保留原本 `.env` 及相同版本的 Compose（另行安全備份）。

```sh
( set -eu
  docker compose down
  mkdir -p backups
  BACKUP="backups/inspectflow-$(date +%Y%m%d-%H%M%S).tar.gz"
  docker compose run --rm --no-deps -T --entrypoint tar app \
    -czf - /data /uploads > "$BACKUP.part"
  gzip -t "$BACKUP.part"
  mv "$BACKUP.part" "$BACKUP"
  docker compose up -d --wait --wait-timeout 120
)
```

## 5. 更新與失敗還原

更新前先記下目前 image 的 digest，保存到備份旁：

```sh
docker image inspect "$(docker compose images -q app)" \
  --format '{{json .RepoDigests}}'
```

記下 `ghcr.io/speko-tw/inspect-flow@sha256:...` 的 digest；回滾時 `.env` 可填 `INSPECTFLOW_IMAGE_TAG=pilot-test@sha256:...`，鎖定原 image，避免同名 tag 已被覆蓋。

更新專用的備份流程如下；完成後維持停機，避免備份後又產生未納入備份的寫入（PR-13）。

```sh
( set -eu
  docker compose down
  mkdir -p backups
  BACKUP="backups/inspectflow-$(date +%Y%m%d-%H%M%S).tar.gz"
  docker compose run --rm --no-deps -T --entrypoint tar app \
    -czf - /data /uploads > "$BACKUP.part"
  gzip -t "$BACKUP.part"
  mv "$BACKUP.part" "$BACKUP"
)
```

既有客戶升級時，建議重新下載同版根目錄或子路徑 Nginx 範例另存比較，將 HSTS、nosniff、CSP、X-Frame-Options 與 Referrer-Policy 等安全標頭合入自己的設定；保留網域、憑證路徑與代理位址，執行 `nginx -t` 後才 reload。

升級後的 `compose.yaml` 可能新增設定項；`config/` 目錄裡的設定檔與 Logo 不會被覆蓋。若新版範例檔（`deploy/inspectflow.toml.example`）有新增欄位，另存比較後再決定是否加入（新增的選填欄位不影響舊設定檔）。

接著依備份 → `down` → 改 tag → `pull` → `up -d` → healthy 的順序，將 `.env` 中 `INSPECTFLOW_IMAGE_TAG` 改為目標版本，並從新 image 的來源 tag/SHA **只下載 `compose.yaml`**。部署範本另存為 `.env.example` 以供比對，逐項合入新增設定，**不得覆蓋自己的 `.env`**：

```sh
( set -eu
  SOURCE_REF=v0.6.0 # 改成新 image 的來源 tag 或完整 SHA
  SOURCE="https://raw.githubusercontent.com/speko-tw/inspect-flow/$SOURCE_REF"
  curl -fL "$SOURCE/compose.yaml" -o compose.yaml
  curl -fL "$SOURCE/deploy/.env.example" -o .env.example
)
```

再執行：

```sh
( set -eu
  docker compose pull
  docker compose run --rm --no-deps app \
    python -m app.cli.validate_deployment_config
  docker compose down
  docker compose up -d --wait --wait-timeout 120
  docker compose ps -a
)
```

第二步是部署前檢查，放在 `down` 之前：設定有錯時指令會在這裡中止，服務還在跑，不會因為設定檔問題而停機。檢查用的是剛 `pull` 下來的新 image，所以也能抓到新版對舊設定的不相容。結束碼依 `.env` 而定：`INSPECTFLOW_DEPLOYMENT_CONFIG` 留空時印出「通用模式」並以 0 結束；有值（`.env.example` 預設是 `/config/inspectflow.toml`）但檔案不存在時，會印出「找不到設定檔」並以 1 結束。**不打算使用設定檔的既有安裝**，請把 `.env` 的 `INSPECTFLOW_DEPLOYMENT_CONFIG` 留空，或先建立 `config/inspectflow.toml`，否則這一步會失敗。

migration 失敗先看 `docker compose logs migrate`，再 `down`，還原完整備份，將 `.env` image tag 改回舊版後才 `up -d`。不得讓舊版直接連到已升級的資料庫。

還原會取代目前資料；先在主機以 `gzip -t` 與 `tar -tzf` 驗證，**兩者都通過才可刪除舊資料**。失敗立即停止，先找出有效備份；不可跳過檢查。下列區塊只還原，不啟動 app：

```sh
( set -eu
  docker compose down
  BACKUP=backups/inspectflow-YYYYmmdd-HHMMSS.tar.gz
  gzip -t "$BACKUP"
  tar -tzf "$BACKUP" >/dev/null
  docker compose run --rm --no-deps -T --entrypoint /bin/sh app \
    -ec 'find /data /uploads -mindepth 1 -maxdepth 1 -exec rm -rf {} +'
  docker compose run --rm --no-deps -T --entrypoint tar app \
    -xzf - -C / < "$BACKUP"
)
```

回滾依序操作：

1. 依上列區塊停機、驗證並還原備份。
2. 將 `.env` 的 `INSPECTFLOW_IMAGE_TAG` 改回備份時的舊版 tag 或先前記下的 `pilot-test@sha256:...`。若升級時設定檔的 `schema_version` 也升過版，**連 `config/` 裡的設定檔一起換回舊版對應的內容**（舊 image 讀到較新的版本號會降級成通用模式）。
3. 執行 `docker compose up -d --wait --wait-timeout 120`，確認 healthy 與原資料後才恢復使用。

一般停止用 `docker compose down`。**不要加 `-v`**，那會刪除具名資料 volume。

## 6. 排錯

- 空白頁或資源 404：檢查 `INSPECTFLOW_BASE_PATH` 與 Nginx location／前綴剝除設定是否一致。
- port 衝突：改 `.env` 主機 port，Nginx upstream 一起調整。
- app 一直重啟：`docker compose logs app`；檢查調校值是否為正整數。
- migration 失敗：`docker compose logs migrate`，依前節還原。
- 初始化失敗：`docker compose logs initialize`；檢查資料目錄寫入權限。
- 登入頁沒有使用單位名稱或 Logo、支援頁沒有窗口：先看 `docker compose logs app` 的「部署設定檔」ERROR 行，再執行部署前檢查；最常見的是 `INSPECTFLOW_CONFIG_DIR` 打錯路徑、檔案權限不是 644、Logo 檔名大小寫不符、文字沒加雙引號。
- 健康檢查：`docker compose ps -a`；容器內 HTTP healthcheck 不依賴 Nginx 憑證。
- Compose 已設定每份 log 上限 10 MiB、保留 3 份；設定碼 logs 可能輪替，使用上述救援指令。
- 代理 IP：目前登入鎖定以帳號為準，認證與稽核紀錄沒有記錄來源 IP；可由 Uvicorn access log 驗證實際解析 IP。Nginx 覆寫 X-Forwarded-For，避免信任用戶端偽造的值。

## 進階：主機資料夾與搬機

SQLite 與上傳資料必須放在**本機磁碟，不可用 NFS／CIFS**。容器固定 UID/GID 999，先建立資料夾並交付權限，避免 Docker 用 root 自動建立：

```sh
( set -eu
  sudo install -d -o 999 -g 999 -m 750 \
    /var/lib/inspectflow/data /var/lib/inspectflow/uploads
)
```

在 `.env` 填 `INSPECTFLOW_DATA_DIR=/var/lib/inspectflow/data`、`INSPECTFLOW_UPLOADS_DIR=/var/lib/inspectflow/uploads`，所有 Compose 指令不變。預設具名 volume 不附加 SELinux bind 標記。只有啟用 SELinux 的主機使用 bind mount 時，才在 `.env` 設 `INSPECTFLOW_SELINUX=:z`，讓三個服務可共享目錄；不要指向系統目錄，以免重標籤影響其他服務。確定 UID/GID 999 對應的本機帳號存取權符合主機政策。

由具名 volume 切到 bind、換資料夾或搬機：先在舊設定停寫並備份；建立新目錄、修改 `.env`，再在新設定下依上節還原。直接改路徑不會搬資料，會看到空資料庫。搬機也要保留版本對應、`.env` 及公司 Nginx 設定。

### 暫時驗收環境與驗收資料清除（#934）

Compose 的 named volume 名稱固定為 `inspectflow-data`、`inspectflow-uploads`，**不會因 `docker compose -p <其他名稱>` 而隔離**。另一組 project 仍會掛到同一組資料，還原演練或驗收可能污染正式環境。不要只換 project 名稱就啟動暫時環境。

另建專用 Compose 目錄、保存同版 compose.yaml 與獨立 `.env`，沿用上節 UID/GID 999 的建目錄方式，使用全新的驗收 bind mount：

```sh
sudo install -d -o 999 -g 999 -m 750 \
  /var/lib/inspectflow-trial/data /var/lib/inspectflow-trial/uploads
```

在這份獨立 `.env` 設定：

```dotenv
INSPECTFLOW_DATA_DIR=/var/lib/inspectflow-trial/data
INSPECTFLOW_UPLOADS_DIR=/var/lib/inspectflow-trial/uploads
INSPECTFLOW_HOST_PORT=8081
INSPECTFLOW_NETWORK_SUBNET=172.30.248.0/24
```

確認兩個目錄都是新建且無正式資料、port 未占用、子網未與正式環境或 VPN 重疊，再從專用目錄執行 `docker compose -p inspectflow-trial config` 核對 app、migrate、initialize 的掛載與 port，才 `docker compose -p inspectflow-trial up -d --wait --wait-timeout 120`。同機正式環境使用不同子網；代理測試時也須指向驗收 port。

系統刻意不提供完整刪除：照片採軟刪除，稽核紀錄只增不刪。**正式使用前須整個重建含驗收資料的環境**，不能只在 UI 刪掉測試資料。對只有可丟棄驗收資料的 named volume 部署，確認沒有其他 project 共用後才用 `docker compose down -v`；這會刪除固定名稱 volume，不能對仍有正式資料的部署執行。bind mount 部署先 `docker compose -p inspectflow-trial down`，核對專用路徑後清空兩個驗收資料夾（包含隱藏檔），再以 UID/GID 999、權限 750 重建空資料夾。重新啟動後套用 migration、初始化並重新設定 admin；要保留的正式資料應先依備份流程另行保存。

## 負責人首次發布順序

1. 人工 merge 本 PR 到 default branch。
2. 在 default branch 手動執行 Publish Docker image workflow，tag 輸入 `pilot-test`。
3. 首次發布後在 GHCR package 設定把 visibility 改成 **public**。
4. 確認匿名 pull 成功，記錄發布來源 SHA，再交安裝者下載同版設定與安裝。

手動 tag 禁止 `latest` 或以數字三段版本開頭；只有完整 `vX.Y.Z` Git tag 更新 latest，rc 等預發布不更新。本工作不建立 tag、不觸發 workflow、不推送 image。正式客戶部署與上線已依 #871 移至 0.7.x 的 `pilot-deployment`。
