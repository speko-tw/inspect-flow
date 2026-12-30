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

80 轉 443；VPN 環境不須對網際網路開放。換證時替換 Nginx 的 fullchain 與私鑰，重新 `nginx -t` 及 reload。手機顯示不安全時，檢查完整憑證鏈、公司 CA 信任與 VPN DNS。範例上限為 32 MiB，大於後端照片單檔預設 30 MiB，預留 multipart 欄位與標頭空間；報告產製讀取逾時為 180 秒；PDF 轉換最多 60 秒，另需 DOCX 組裝時間，因此預留 180 秒。 正式機升級時務必同步調整 Nginx 逾時設定，執行 `nginx -t` 並 reload，且驗證報告產製可完成。Compose 將照片寫入已掛載的 `/uploads`，下方備份章節的停機備份會同時打包 `/data` 與 `/uploads`，線上備份也涵蓋兩者。

Nginx 範例會送出一年期 HSTS。瀏覽器記住後會強制 HTTPS，換證出錯可能讓使用者無法連線，也無法用 HTTP 暫時繞過。先修復有效憑證與完整鏈；若要撤回 HSTS，須在可正常驗證的 HTTPS 上回傳 `Strict-Transport-Security: max-age=0` 並讓用戶端成功連線，單純刪掉標頭不會清除已快取政策。

### 狀態變更請求的來源檢查

`SameSite=Strict` 以 site 判斷，同上層網域的其他子網域站仍屬 same-site，可能利用瀏覽器帶上登入 cookie 發送請求。系統依 AUT-R56 對 POST／PUT／PATCH／DELETE 先檢查 `Sec-Fetch-Site`：只放行 `same-origin`、`none`，拒絕 `same-site`、`cross-site` 及未知值；缺少時依序比對 `Origin`、`Referer` 的 origin。三者皆無的 CLI／示範腳本仍可使用；GET／HEAD／OPTIONS 與健康檢查不受影響。

對外 origin 由 Uvicorn 信任代理後的 scheme 與 Host 推得，與子路徑無關。Nginx 必須保留外部 Host（非預設 port 也要保留），覆寫 `X-Forwarded-Proto`，且 app 只信任實際代理；不可直接信任任意用戶端的轉送標頭。同源頁面的 XSS 仍可呼叫 API，因此共用主機名稱的應用必須受信任。

預設 `INSPECTFLOW_ALLOWED_ORIGINS=` 留空。確實需要額外可信來源時，設為逗號分隔的完整 origin，例如 `https://admin.example.com,https://app.example.com:8443`，再 `docker compose up -d`。只填 scheme、hostname 與選用 port，不含路徑、尾斜線或萬用字元；無效設定會使 app 啟動失敗。此清單只用於 Origin／Referer 備援，不覆蓋 Sec-Fetch-Site 的拒絕，也不自動開啟 CORS。403 `request.origin_forbidden` 時先核對瀏覽器來源與代理設定，不要為了解錯而任意擴大清單。

### 子路徑 `/inspectflow/`

優先使用專用主機名稱；與其他應用共用主機名稱時，只放受信任的應用，因為同源頁面的 XSS 可以呼叫 InspectFlow API。

改下載同版 `deploy/nginx/inspectflow-subpath.conf.example`，並在 `.env` 設 `INSPECTFLOW_BASE_PATH=/inspectflow` 後重建容器：`docker compose up -d`。若同網域已有 `server` 區塊，只複製範例中的兩個 `location` 區塊到既有 HTTPS server，不要再建重複的 server。只複製 `location` 不會帶入範例的 server 層安全標頭與 `client_max_body_size`；須將它們一併合入既有 HTTPS server，並檢查 location 自訂 `add_header` 是否影響繼承。Nginx 將 `/inspectflow` 轉至 `/inspectflow/`，再剝掉前綴轉送。不要同時由代理與 app 各剝一次。子路徑範例同樣使用 `proxy_read_timeout 180s`。正式機升級時務必同步調整 Nginx 逾時設定，執行 `nginx -t` 並 reload，且驗證報告產製可完成。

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
- 備份：執行一次線上備份（4.1）與 `integrity_report --backup`（4.3），都通過；排程已建立。

## 4. 備份

兩種備份並存，用途不同：

| | 線上備份（4.1） | 停機備份（4.2） |
|---|---|---|
| 用在 | 日常排程；app 不停機 | 升級前、搬機；停機後備份 |
| 指令 | `python -m app.cli.backup` | `docker compose down` 後同一支 `python -m app.cli.backup --keep-forever` |
| 一致性 | 資料庫為單一時間點的快照；照片在快照之後複製 | 停機，沒有寫入空窗 |
| 目標 | 試營運 RPO 24 小時；正式大量使用後資料庫 RPO ≤ 4 小時（#98） | 升級前的還原點（PR-13） |

兩者**不互相取代**：升級前一律做 4.2。

### 4.1 線上備份（不停機）

指令在 app 容器內以服務使用者執行，用 SQLite online backup API 取得資料庫快照，再複製 `/uploads` 的照片，最後驗證備份本身並寫入 `manifest.json`。

**一次性設定：** `app` 的根檔案系統是唯讀，備份需要一個可寫的備份目錄。在 `compose.yaml` 同目錄新增 `compose.override.yaml`（Compose 會自動合併，不必改官方 `compose.yaml`），把主機的備份資料夾掛進 `app`：

```yaml
services:
  app:
    volumes:
      - ./online-backups:/backups
```

使用 SELinux 的主機在路徑後加 `:z`。先建立資料夾並交付給容器使用者（UID/GID 999），再讓設定生效：

```sh
( set -eu
  sudo install -d -o 999 -g 999 -m 700 online-backups
  docker compose up -d --wait --wait-timeout 120
)
```

備份目錄必須在資料卷、照片目錄與 repo 之外；指令會拒絕寫進照片目錄、`.git` 工作樹與靜態檔路徑。備份由 UID 999 擁有、權限 0700（異地傳送前不被其他帳號讀取），主機端讀取（`sha256sum`、`rsync`、`flock`）請加 `sudo`。

**執行：** manifest 必須記錄目前 image 的名稱與 sha256 digest，由主機端查出後以參數傳入；缺 digest 不會備份。還原只接受同一個 image 的備份（v0.8.0 起的 image 內建還原指令；更舊的備份見 4.5 末段）：

```sh
( set -eu
  REF="$(docker image inspect "$(docker compose images -q app)" \
    --format '{{index .RepoDigests 0}}')"   # ghcr.io/…/inspect-flow@sha256:…
  docker compose exec -T app python -m app.cli.backup --output /backups \
    --image "${REF%@*}" --image-digest "${REF#*@}"
)
```

app 沒有在跑、或不想改 compose 時，可改用一次性容器直接掛主機資料夾（同樣不停機，`--no-deps` 不會動到其他服務；它掛同一個資料 volume，所以與 app 共用儲存鎖）：

```sh
docker compose run --rm --no-deps -T -v "$PWD/online-backups:/backups" \
  app python -m app.cli.backup --output /backups \
  --image "${REF%@*}" --image-digest "${REF#*@}"
```

| 參數／環境變數 | 說明 |
|---|---|
| `--output`／`INSPECTFLOW_BACKUP_DIR` | 備份根目錄（必填） |
| `--keep N`／`INSPECTFLOW_BACKUP_KEEP` | 保留最新 N 份（預設 14；0 表示不清理）。只清理本指令產生的輪替備份 |
| `--keep-forever` | 本份不輪替（例如升級前備份），目錄名加 `-keep` |
| `--full` | 不重用上一份的硬連結，整份重新複製並重算雜湊（建議每週一次） |
| `--lock-file`／`INSPECTFLOW_MAINTENANCE_LOCK` | 維運鎖路徑（預設 `<output>/.maintenance.lock`） |
| `--lock-timeout 秒` | 等鎖的時間（預設 0，拿不到立刻失敗） |
| `--timeout 秒` | 整體時限（預設 3600；0 不限），涵蓋等鎖、快照、複製、驗證與寫 manifest；逾時結束碼 5、清除半成品、不輪替 |
| `--image`、`--image-digest`／`INSPECTFLOW_IMAGE`、`INSPECTFLOW_IMAGE_DIGEST` | 目前 image 名稱與 `sha256:` digest（必填） |
| `--storage-lock`／`INSPECTFLOW_STORAGE_LOCK` | 儲存鎖路徑（預設資料庫檔旁，即 `/data` 內；app 與備份必須相同，通常不用改） |
| `--storage-lock-timeout 秒` | 等進行中的刪檔寫入結束的秒數（預設 60；逾時結束碼 3） |
| `--json` | stdout 輸出 manifest JSON |

**結束碼：**

| 碼 | 意思 |
|---|---|
| 0 | 成功，驗證通過（孤兒檔警告不影響） |
| 1 | 執行失敗（I/O、資料庫錯誤）；不留半成品 |
| 2 | 參數或環境錯誤（沒給 `--output`、缺 image 名稱或 digest、不是 SQLite、輸出位置不安全） |
| 3 | 升級、還原或另一個備份持有維運鎖，或進行中的刪檔寫入（內業編修等）超過等待時間未結束，本次沒有備份 |
| 4 | 備份已寫出但驗證不完整（快照引用的照片缺漏或雜湊不符）；目錄改名 `-incomplete` 保留供調查，不會輪替刪掉任何舊備份 |
| 5 | 超過時限，已清除半成品 |

排程把非 0 視為失敗並通知；4 與 5 尤其要處理，不能靠下一次成功蓋過。

**備份目錄內容：**

```text
online-backups/inspectflow-backup-20261213T020000Z/
  manifest.json        app 版本、image 名稱與 digest、alembic revision、各表筆數、照片數與位元組、每個檔案的 sha256、驗證結果
  SHA256SUMS           sha256sum -c 可直接驗證整份備份
  database/inspectflow.db   一致性快照（單一檔案，無 -wal／-shm）
  uploads/<uuid>       照片（與上一份相同的檔案用硬連結，不重複佔空間）
```

manifest 與 `integrity_report` 共用同一組欄位（`tables`、`photos`、`uploads` 等）。還原時須符合 `manifest.json` 的 `image.digest` 與 `alembic.revision`，所以備份與還原用同一個 image。

**照片與資料庫的一致性：** 刪檔依時機分三種，規則不同。(1) **提交成功後刪舊檔**：照片更正、內業編修、Logo 更換與報告預覽／核發都先提交新的資料庫引用，確定提交後才清掉被取代的舊檔，清之前在新交易鎖住擁有者資料列、重新確認所有引用。(2) **還沒發出提交就失敗**（取鎖逾時、驗證失敗、狀態衝突）：剛存的新檔不可能被任何已提交的資料引用，直接刪除，不取儲存鎖。(3) **已嘗試提交但結果不確定**（連線中斷、回覆遺失）：新檔先在新交易鎖住擁有者資料列、重新確認所有引用，沒有引用才刪。第 (1)、(3) 種遇到提交結果不確定、資料庫暫時無法查詢或列鎖逾時時會保留候選檔，不能猜測刪除。保留下來的檔案可在停止寫入後用 `check_evidence_storage` 盤點並重試清理（見下方「重試清理孤兒檔」）。所以備份與這些刪檔動作用同一把鎖互斥：

1. 備份先取得**排他儲存鎖**（鎖檔 `.storage-delete.lock` 在資料庫檔旁，也就是 `/data`，app 與備份指令共用；`docker compose run` 的一次性容器掛同一個 volume，同樣有效）。進行中的刪檔寫入會先做完。
2. 持鎖期間才取資料庫快照、複製照片並驗證，全部完成才放鎖。這段時間內想刪檔的寫入會等鎖，等超過 10 秒（`INSPECTFLOW_STORAGE_LOCK_TIMEOUT_SECONDS`，目前 `compose.yaml` 不轉送這個變數，沿用預設）就回**可重試的 503**（含 `Retry-After`），而且還沒動任何檔案；使用者稍後重試即可。備份通常只持鎖數秒到數分鐘，視照片量而定。報告只在最後「提交並刪舊預覽」這一小段取鎖，轉檔等耗時的產生過程不持鎖：核發與捨棄草稿等不到鎖時回 503，原有的預覽與正式檔都不受影響，直接再按一次即可（核發在取鎖前已存好的新檔會在失敗時直接刪除，不會留下殘檔）；重新產生等不到鎖時畫面顯示「檔案暫時存不進去」，原預覽保留但需要再按一次「重新產生」。
3. **新上傳不受影響**：上傳不刪舊檔、成功時不取這把鎖，備份期間照常；上傳在提交前失敗時，直接刪掉自己剛存的檔，不取鎖；只有已嘗試提交、結果不確定時才取鎖重新確認，取不到就保留成孤兒，之後用 `check_evidence_storage` 處理。快照之後新上傳的照片可能被一併複製，但不在快照裡，驗證時算「孤兒檔」警告（結束碼仍為 0）。還原後這些檔案不被引用，可用 `check_evidence_storage` 找出。
4. 備份最後驗證：快照引用的每個檔案都在備份裡、大小與 sha256 相符。缺任何一個就是結束碼 4。
5. 照片以 UUID 命名、寫入後不變，所以與上一份大小相同的檔案用硬連結重用，每日多份備份不會佔多倍空間。重用前會實際讀取舊檔並與來源雜湊比對，舊備份被損毀就改從來源重新複製（因此備份仍會讀一遍舊檔，只是不重寫）。硬連結的代價是各份共用同一份磁碟內容；仍建議每週加 `--full`，並定期以 4.3 驗證備份。
6. 備份與還原在同一台主機的同一個磁碟，不能防磁碟損毀；請依 4.4 異地保存。
7. 鎖靠同一個本機磁碟上的檔案鎖（`flock`），資料目錄不可放 NFS／CIFS（見文末「進階」）。鎖檔無法建立（例如資料目錄唯讀）時，app 的刪檔寫入與備份都 **fail-closed**：刪檔寫入回可重試的 503、不刪檔，備份以結束碼 1 失敗，一致性優先；先修好資料目錄權限。
8. **目前只支援 SQLite。** `compose.yaml` 與線上備份指令都只支援 SQLite。若自行把容器改接 PostgreSQL，儲存鎖檔預設會落在唯讀的根目錄，報告的核發、捨棄草稿、重新產生，以及內業編修、更正取代、Logo 更換都會一直回 503；須用 `INSPECTFLOW_STORAGE_LOCK` 指到可寫的位置（例如 `/data` 內）。這樣的部署仍須自行處理資料庫備份，本指令不會備份 PostgreSQL。

**重試清理孤兒檔：** 先停掉 app 與其他會寫照片、Logo、樣板或報告的 worker，等待進行中的交易結束，再用一次性容器盤點。確認候選 UUID 後，在仍停寫時重跑清理，並必須帶 `--services-stopped` 明示已停止 app 與所有 worker；沒帶就拒絕執行（結束碼 2）、不刪任何檔，因為尚未提交的新檔看起來也像孤兒。刪除前會先列出將刪的 UUID，刪後逐一記錄 `removed` 或 `kept`。清理會再次查所有資料庫引用並以儲存刪除鎖保護備份。鎖逾時或資料庫查詢失敗會保留檔案並回非零狀態；處理完成後再啟動 app。

```sh
docker compose stop app
docker compose run --rm --no-deps app python -m app.cli.check_evidence_storage
docker compose run --rm --no-deps app python -m app.cli.check_evidence_storage --delete-orphans --services-stopped
docker compose up -d app
```

**還原中斷後的暫存：** 先確認服務已停止。若資料庫旁仍有還原 journal，保留 journal 與它列出的 stage，依本節前述方式再次執行相同的 `restore --confirm`，讓程式完成復原。若沒有 journal，列出資料庫目錄與 uploads 目錄旁的 `.inspectflow-restore-stage-db-*`、`.inspectflow-restore-stage-uploads-*`；確認還原程序已完全停止且名稱確實屬於中斷的還原後，逐一手動移除列出的暫存目錄。不可用萬用字元直接刪除，也不可移除名稱不同或無法確認歸屬的目錄。

**排程範例**（主機 crontab，以部署目錄為工作目錄；指令內建維運鎖，上一份還沒跑完時下一份會以結束碼 3 離開，不會重疊）：

先把上節的「查 digest 並備份」包成腳本並放在實際部署目錄（正式部署範例為 `/opt/inspectflow/online-backup.sh`；使用其他目錄時，crontab 要指向該實際路徑）。腳本會切到自身所在的部署目錄，參數原樣傳給 `python -m app.cli.backup`：

```sh
#!/bin/sh
set -eu
SCRIPT_DIR=$(CDPATH= cd "$(dirname "$0")" && pwd)
cd "$SCRIPT_DIR"
REF="$(docker image inspect "$(docker compose images -q app)" \
  --format '{{index .RepoDigests 0}}')"
exec docker compose exec -T app python -m app.cli.backup --output /backups \
  --image "${REF%@*}" --image-digest "${REF#*@}" "$@"
```

```cron
# 試營運（RPO 24 小時）：每天 02:00，保留 14 份
0 2 * * *     /opt/inspectflow/online-backup.sh --keep 14
# 正式大量使用（資料庫 RPO ≤ 4 小時）：每 4 小時一份，保留 42 份（7 天），週日整份重新複製
0 */4 * * 1-6 /opt/inspectflow/online-backup.sh --keep 42
0 */4 * * 0   /opt/inspectflow/online-backup.sh --keep 42 --full
```

### 4.2 停機備份（升級前專用）

升級前必須使用線上備份 CLI 建立帶 manifest、逐檔雜湊與版本識別的備份，並以 `--keep-forever` 保留。舊版停機 tar 僅能作舊資料封存；它沒有 restore CLI 要求的 manifest 與逐檔雜湊，不能用於本還原程序。另依本節下方的步驟保存 `.env`、`compose.yaml`、設定資料夾與代理設定的受保護副本及 SHA-256 清單。

> **注意**：若 admin 尚未設定密碼就停機（`docker compose down`），原 initialize logs 會消失，重啟也不會重印設定碼（碼只存雜湊、無法重新顯示）。此時請用第 3 節的救援指令重新簽發；舊碼會因此作廢。建議在設定 admin 密碼之後再備份。

下面區塊使用 Bash 的 `pipefail`。請存成 `backup-before-upgrade.sh`，並在部署目錄用 `bash backup-before-upgrade.sh` 執行，不要用 `sh`。

```bash
( set -euo pipefail
  SAVE_RECORD_PATH="${INSPECTFLOW_UPGRADE_SAVE_PATH_FILE:-$HOME/.inspectflow-upgrade-save-path}"
  case "$SAVE_RECORD_PATH" in
    /*) ;;
    *) echo 'SAVE 指標路徑必須是絕對路徑，停止' >&2; exit 1 ;;
  esac
  SAVE_RECORD_PARENT="$(dirname "$SAVE_RECORD_PATH")"
  test -d "$SAVE_RECORD_PARENT" && test -w "$SAVE_RECORD_PARENT" || {
    echo 'SAVE 指標所在目錄不存在或不可寫，停止備份' >&2; exit 1;
  }
  if [ -e "$SAVE_RECORD_PATH" ] || [ -L "$SAVE_RECORD_PATH" ]; then
    OLD_RECORD="$(mktemp "${SAVE_RECORD_PATH}.previous.$(date -u +%Y%m%dT%H%M%SZ).XXXXXX")"
    if ! mv -f "$SAVE_RECORD_PATH" "$OLD_RECORD"; then
      rm -f "$OLD_RECORD"
      echo '無法保留舊 SAVE 指標，停止備份' >&2
      exit 1
    fi
  fi
  test -r .env && test -r compose.yaml || {
    echo '找不到 .env 或 compose.yaml，停止備份' >&2; exit 1;
  }
  test -d config || { echo '找不到 config/，停止備份' >&2; exit 1; }
  if ! find config -print0 | while IFS= read -r -d '' config_path; do
    [ -r "$config_path" ] || exit 1
  done; then
    echo 'config/ 有無法讀取的路徑，停止備份' >&2
    exit 1
  fi
  SAVE_ROOT="${INSPECTFLOW_UPGRADE_SAVE_ROOT:-/var/lib/inspectflow/config-backups}"
  case "$SAVE_ROOT" in
    /*) ;;
    *) echo 'SAVE 根目錄必須是絕對路徑，停止' >&2; exit 1 ;;
  esac
  if [ ! -d "$SAVE_ROOT" ]; then
    SAVE_PARENT="$(dirname "$SAVE_ROOT")"
    if [ -w "$SAVE_PARENT" ]; then
      install -d -m 700 "$SAVE_ROOT"
    else
      sudo install -d -m 700 "$SAVE_ROOT"
    fi
  fi
  if [ ! -w "$SAVE_ROOT" ]; then
    sudo test -w "$SAVE_ROOT" || {
      echo '沒有權限寫入 SAVE 根目錄，停止備份' >&2; exit 1;
    }
  fi
  PROXY_CONFIG_SOURCE="${INSPECTFLOW_NGINX_CONFIG_PATH:-/etc/nginx/conf.d/inspectflow.conf}"
  if [ ! -r "$PROXY_CONFIG_SOURCE" ]; then
    sudo test -r "$PROXY_CONFIG_SOURCE" || {
      echo '找不到 Nginx 設定檔，先確認實際 include 路徑' >&2; exit 1;
    }
  fi
  PROXY_CONTAINER="${INSPECTFLOW_NGINX_CONTAINER:-}"
  if [ -n "$PROXY_CONTAINER" ]; then
    PROXY_RUNNING="$(docker inspect --format '{{.State.Running}}' \
      "$PROXY_CONTAINER")" || {
      echo '找不到指定的 Nginx 容器，停止備份' >&2; exit 1;
    }
    test "$PROXY_RUNNING" = true || {
      echo '指定的 Nginx 容器未執行，停止備份' >&2; exit 1;
    }
    PROXY_CONFIG_MOUNT="$(docker inspect "$PROXY_CONTAINER" \
      --format '{{json .Mounts}}' | jq -er \
      --arg source "$PROXY_CONFIG_SOURCE" \
      '[.[] | select(.Type == "bind" and
        .Destination == "/etc/nginx/conf.d/inspectflow.conf" and
        .Source == $source)] | length')" || {
      echo '指定容器未掛載這份 Nginx 設定，停止備份' >&2; exit 1;
    }
    test "$PROXY_CONFIG_MOUNT" = 1 || {
      echo '指定容器未掛載這份 Nginx 設定，停止備份' >&2; exit 1;
    }
    docker exec "$PROXY_CONTAINER" nginx -t || {
      echo '指定 Nginx 容器的設定檢查失敗，停止備份' >&2; exit 1;
    }
  elif command -v nginx >/dev/null 2>&1; then
    sudo nginx -t || { echo 'Nginx 設定檢查失敗，停止備份' >&2; exit 1; }
  else
    docker run --rm \
      -v "$PROXY_CONFIG_SOURCE:/etc/nginx/conf.d/inspectflow.conf:ro" \
      nginx:alpine nginx -t || {
        echo '隔離 Nginx 設定檢查失敗，停止備份' >&2; exit 1;
      }
  fi
  COMPOSE_FILE_SOURCE="${COMPOSE_FILE:-}"
  if [ -z "$COMPOSE_FILE_SOURCE" ]; then
    COMPOSE_FILE_SOURCE="$(sed -n 's/^COMPOSE_FILE=//p' .env | tail -n 1)"
  fi
  if [ -n "$COMPOSE_FILE_SOURCE" ]; then
    IFS=: read -r -a COMPOSE_FILES <<< "$COMPOSE_FILE_SOURCE"
  else
    COMPOSE_FILES=(compose.yaml)
    if [ -f compose.override.yaml ]; then
      COMPOSE_FILES+=(compose.override.yaml)
    fi
  fi
  COMPOSE_ARGS=()
  for compose_file in "${COMPOSE_FILES[@]}"; do
    test -r "$compose_file" || {
      echo 'Compose 檔案清單含不可讀檔案，停止備份' >&2; exit 1;
    }
    COMPOSE_ARGS+=(-f "$compose_file")
  done
  compose_base() { docker compose "${COMPOSE_ARGS[@]}" "$@"; }
  compose_mount_plan() {
    local compose_function="$1"
    "$compose_function" config --format json | jq -cerS '
      {
        app_data: [.services.app.volumes[]? | select(.target == "/data")
          | {type, source}],
        migrate_data: [.services.migrate.volumes[]? | select(.target == "/data")
          | {type, source}],
        initialize_data: [.services.initialize.volumes[]?
          | select(.target == "/data") | {type, source}],
        app_uploads: [.services.app.volumes[]?
          | select(.target == "/uploads") | {type, source}]
      }
      | if (.app_data | length) == 1 and
           (.migrate_data | length) == 1 and
           (.initialize_data | length) == 1 and
           (.app_uploads | length) == 1 and
           .app_data == .migrate_data and
           .app_data == .initialize_data
        then . else error("app/migrate/initialize mount 不一致") end'
  }
  BASE_MOUNT_PLAN="$(compose_mount_plan compose_base)"
  CONFIGURED_IMAGE_REF="$(compose_base config --format json | jq -er \
    '[.services.app.image, .services.migrate.image, .services.initialize.image]
     | unique | if length == 1 then .[0] else error("服務 image 不一致") end')"
  RUNNING_APP_CONTAINER="$(compose_base ps -q app)"
  test -n "$RUNNING_APP_CONTAINER" || {
    echo 'app 沒有執行中的容器，停止備份' >&2; exit 1;
  }
  RUNNING_APP_IMAGE_ID="$(docker inspect --format '{{.Image}}' \
    "$RUNNING_APP_CONTAINER")"
  CONFIGURED_APP_MOUNTS="$(compose_base config --format json | jq -cerS '
    . as $config |
    [.services.app.volumes[]? | . as $mount |
      {type: $mount.type, target: $mount.target,
       source: (if $mount.type == "bind" then $mount.source
         else ($config.volumes[$mount.source].name //
           (if ($config.volumes[$mount.source].external // false)
             then $mount.source else ($config.name + "_" + $mount.source)
            end)) end)}] | sort_by(.target)')"
  RUNNING_APP_MOUNTS="$(docker inspect "$RUNNING_APP_CONTAINER" \
    --format '{{json .Mounts}}' | jq -cerS \
    '[.[] | {type: .Type, target: .Destination,
      source: (if .Type == "bind" then .Source else .Name end)}]
      | sort_by(.target)')"
  CONFIGURED_BACKUP_ROOT="$(compose_base config --format json | jq -er '
    [.services.app.volumes[]?
      | select(.target == "/backups" and .type == "bind") | .source]
    | if length == 1 and (.[0] | startswith("/")) then .[0]
      else error("app 必須有唯一的 /backups 主機 bind mount") end')"
  test -d "$CONFIGURED_BACKUP_ROOT" || {
    echo 'Compose 的 /backups 主機目錄不存在，停止備份' >&2; exit 1;
  }
  test "$RUNNING_APP_MOUNTS" = "$CONFIGURED_APP_MOUNTS" || {
    echo '執行中 app 的 mount type/target 與 Compose 設定不符，停止備份' >&2
    exit 1
  }
  CONFIGURED_IMAGE_ID="$(docker image inspect "$CONFIGURED_IMAGE_REF" \
    --format '{{.Id}}')"
  if [ "$RUNNING_APP_IMAGE_ID" != "$CONFIGURED_IMAGE_ID" ]; then
    echo '執行中的 app image 與 app/migrate/initialize 設定不同，停止備份' >&2
    exit 1
  fi
  UPGRADE_IMAGE_REF="$(docker image inspect "$RUNNING_APP_IMAGE_ID" \
    --format '{{index .RepoDigests 0}}')"
  printf '%s\n' "$UPGRADE_IMAGE_REF" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$' || {
      echo '目前 image 沒有可用的完整 digest，停止備份' >&2; exit 1;
    }
  SERVICE_MAY_BE_STOPPED=0
  SAVE_POINTER_TMP=
  RECOVERY_DIR=
  RECOVERY_KEEP=0
  restore_before_upgrade_exit() {
    local EXIT_STATUS=$?
    trap - EXIT
    if [ -n "${SAVE_POINTER_TMP:-}" ] && [ -e "$SAVE_POINTER_TMP" ]; then
      rm -f "$SAVE_POINTER_TMP"
    fi
    if [ "$EXIT_STATUS" -ne 0 ] && [ "$SERVICE_MAY_BE_STOPPED" -eq 1 ]; then
      printf '4.2 失敗（exit %s）：站台目前停機，資料未改；以原 digest 嘗試恢復。\n' \
        "$EXIT_STATUS" >&2
      if recovery_compose up -d --wait --wait-timeout 120 && \
        recovery_compose exec -T app python -c \
          'from urllib.request import urlopen; r=urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10); assert r.status == 200'; then
        echo '原 image 的 app/migrate/initialize 已鎖定；health 與 API 檢查通過。' >&2
      else
        echo '站台仍未確認健康；保留原 digest override。依序執行：' >&2
        printf 'docker compose' >&2
        for compose_file in "${COMPOSE_FILES[@]}"; do
          printf ' -f %q' "$compose_file" >&2
        done
        printf ' -f %q up -d --wait --wait-timeout 120\n' \
          "$RECOVERY_OVERRIDE" >&2
        printf 'docker compose' >&2
        for compose_file in "${COMPOSE_FILES[@]}"; do
          printf ' -f %q' "$compose_file" >&2
        done
        printf ' -f %q exec -T app python -c %q\n' \
          "$RECOVERY_OVERRIDE" \
          'from urllib.request import urlopen; r=urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10); assert r.status == 200' >&2
        RECOVERY_KEEP=1
      fi
    fi
    if [ -n "${RECOVERY_DIR:-}" ] && [ "$RECOVERY_KEEP" -eq 0 ]; then
      rm -rf "$RECOVERY_DIR"
    fi
    exit "$EXIT_STATUS"
  }
  trap restore_before_upgrade_exit EXIT
  RECOVERY_BASE="$SAVE_ROOT"
  if [ ! -w "$RECOVERY_BASE" ]; then
    RECOVERY_BASE="${TMPDIR:-/tmp}"
  fi
  test -d "$RECOVERY_BASE" && test -w "$RECOVERY_BASE" || {
    echo '找不到可寫的臨時目錄，停止備份' >&2; exit 1;
  }
  RECOVERY_DIR="$(mktemp -d "$RECOVERY_BASE/.inspectflow-recovery.XXXXXXXX")"
  RECOVERY_OVERRIDE="$RECOVERY_DIR/compose.original-image.yaml"
  {
    printf 'services:\n'
    for service in app migrate initialize; do
      printf '  %s:\n    image: %s\n' "$service" "$UPGRADE_IMAGE_REF"
    done
  } > "$RECOVERY_OVERRIDE"
  chmod 600 "$RECOVERY_OVERRIDE"
  recovery_compose() {
    local -a recovery_args=("${COMPOSE_ARGS[@]}" -f "$RECOVERY_OVERRIDE")
    docker compose "${recovery_args[@]}" "$@"
  }
  RECOVERY_MOUNT_PLAN="$(compose_mount_plan recovery_compose)"
  test "$RECOVERY_MOUNT_PLAN" = "$BASE_MOUNT_PLAN" || {
    echo '原 digest recovery override 改變服務資料 mount，停止備份' >&2
    exit 1
  }
  RECOVERY_CONFIGURED_REF="$(recovery_compose config --format json | jq -er \
    '[.services.app.image, .services.migrate.image, .services.initialize.image]
     | unique | if length == 1 then .[0] else error("服務 image 不一致") end')"
  test "$RECOVERY_CONFIGURED_REF" = "$UPGRADE_IMAGE_REF" || {
    echo '恢復 override 未把三個服務都鎖到原 digest，停止備份' >&2; exit 1;
  }
  REF="$UPGRADE_IMAGE_REF"
  SERVICE_MAY_BE_STOPPED=1
  recovery_compose down
  BACKUP_META="$(recovery_compose run --rm --no-deps -T app \
    python -m app.cli.backup --output /backups --keep-forever \
    --image "${REF%@*}" --image-digest "${REF#*@}" --json | \
    python3 -c '
import json, sys
manifest = json.load(sys.stdin)
print(manifest["name"])
print(manifest["app"]["version"])
')"
  BACKUP_NAME="$(printf '%s\n' "$BACKUP_META" | sed -n '1p')"
  BACKUP_VERSION="$(printf '%s\n' "$BACKUP_META" | sed -n '2p')"
  case "$BACKUP_NAME" in
    inspectflow-backup-????????T??????Z-keep) ;;
    *) echo '備份名稱無效，停止' >&2; exit 1 ;;
  esac
  test -n "$BACKUP_VERSION"

  SAVE_STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
  if [ -w "$SAVE_ROOT" ]; then
    SAVE="$(mktemp -d "$SAVE_ROOT/inspectflow-$SAVE_STAMP.XXXXXXXX")"
    SAVE_NEEDS_SUDO=0
    install -m 600 .env "$SAVE/.env"
    install -m 600 compose.yaml "$SAVE/compose.yaml"
    cp -a config "$SAVE/config"
    install -m 600 "$PROXY_CONFIG_SOURCE" "$SAVE/proxy.conf"
  else
    SAVE="$(sudo mktemp -d "$SAVE_ROOT/inspectflow-$SAVE_STAMP.XXXXXXXX")"
    SAVE_NEEDS_SUDO=1
    sudo chmod 700 "$SAVE"
    sudo install -m 600 .env "$SAVE/.env"
    sudo install -m 600 compose.yaml "$SAVE/compose.yaml"
    sudo cp -a config "$SAVE/config"
    sudo install -m 600 "$PROXY_CONFIG_SOURCE" "$SAVE/proxy.conf"
  fi
  save_exec() {
    if [ "$SAVE_NEEDS_SUDO" -eq 1 ]; then sudo "$@"; else "$@"; fi
  }
  save_exec install -d -m 700 "$SAVE/compose-files"
  COMPOSE_FILE_MAP_TMP="$RECOVERY_DIR/compose-files.list"
  : > "$COMPOSE_FILE_MAP_TMP"
  COMPOSE_INDEX=0
  for compose_file in "${COMPOSE_FILES[@]}"; do
    COMPOSE_COPY_NAME="$(printf '%03d.yaml' "$COMPOSE_INDEX")"
    save_exec cp -p "$compose_file" "$SAVE/compose-files/$COMPOSE_COPY_NAME"
    printf '%s\t%s\n' "$compose_file" "compose-files/$COMPOSE_COPY_NAME" \
      >> "$COMPOSE_FILE_MAP_TMP"
    COMPOSE_INDEX=$((COMPOSE_INDEX + 1))
  done
  save_exec install -m 600 "$COMPOSE_FILE_MAP_TMP" \
    "$SAVE/upgrade-compose-files"
  save_exec sh -c '
    umask 077
    printf "%s\n" "$1" > "$2/upgrade-backup-name"
    printf "%s\n" "$3" > "$2/upgrade-backup-version"
    printf "%s\n" "$4" > "$2/upgrade-image-ref"
    printf "%s\n" "$5" > "$2/upgrade-proxy-config-path"
    printf "%s\n" "$6" > "$2/upgrade-backup-root"
  ' sh "$BACKUP_NAME" "$SAVE" "$BACKUP_VERSION" "$UPGRADE_IMAGE_REF" \
    "$PROXY_CONFIG_SOURCE" "$CONFIGURED_BACKUP_ROOT"
  save_exec sh -c 'cd "$1" && {
    sha256sum .env compose.yaml proxy.conf upgrade-backup-name \
      upgrade-backup-version upgrade-image-ref upgrade-proxy-config-path \
      upgrade-backup-root upgrade-compose-files
    find config compose-files -type f -print0 | sort -z | xargs -0 sha256sum
  } > SHA256SUMS' sh "$SAVE"
  save_exec chmod 600 "$SAVE/SHA256SUMS"
  SAVE_POINTER_TMP="$(mktemp "${SAVE_RECORD_PATH}.tmp.XXXXXX")"
  ( umask 077; printf '%s\n' "$SAVE" > "$SAVE_POINTER_TMP" )
  mv -f "$SAVE_POINTER_TMP" "$SAVE_RECORD_PATH"
  SAVE_POINTER_TMP=
  printf '升級前備份已保留：%s（v%s）\n' \
    "$BACKUP_NAME" "$BACKUP_VERSION"
)
```

產品備份不含主機設定資料夾、`.env`、`compose.yaml` 或代理設定：它們不在 app 的資料 volume 內；`.env` 另含機密，不能塞進產品 manifest，也不能複製到 app 輸出。上面的同一段流程另存一份到主機受保護目錄，並保存只含雜湊與相對檔名的清單。

`SAVE` 必須在產品備份與資料目錄之外，僅授權維護者可讀；`upgrade-backup-name`、`upgrade-backup-version`、`upgrade-image-ref`、`upgrade-backup-root`、`upgrade-proxy-config-path` 與 `upgrade-compose-files` 只在備份與主機設定副本都完成後建立，並列入 `SHA256SUMS`。`upgrade-backup-root` 記錄 Compose app 的 `/backups` 主機 bind 路徑，供新 shell 找回同一份 manifest；每個 Compose 檔案另存於 `compose-files/`，`upgrade-compose-files` 保留原順序與路徑對照；`upgrade-image-ref` 保存升級前完整 image digest，供回退使用。指標預設為 `$HOME/.inspectflow-upgrade-save-path`，設定保存根目錄預設為 `/var/lib/inspectflow/config-backups`。本機隔離演練可在維護 shell 覆寫 `INSPECTFLOW_UPGRADE_SAVE_PATH_FILE` 與 `INSPECTFLOW_UPGRADE_SAVE_ROOT`，兩者都不是產品 `.env` 設定；正式路徑需要 sudo，明確指定且目前帳號可寫的演練根目錄則直接使用該帳號。舊指標會先改名成帶 UTC 時間的 `.previous.*`，失敗時不會指向舊備份；新指標最後以同一目錄的暫存檔原子替換。Nginx 設定來源預設為 `/etc/nginx/conf.d/inspectflow.conf`；路徑不同時先用 `sudo nginx -T` 確認實際 include，再設定 `INSPECTFLOW_NGINX_CONFIG_PATH`。如果 Nginx 在容器中執行，另設定 `INSPECTFLOW_NGINX_CONTAINER` 為正在使用的 proxy 容器名稱或 ID；該容器必須把此設定來源以 bind mount 掛到 `/etc/nginx/conf.d/inspectflow.conf`。備份 block 會比對容器實際 mount source，再在同一容器執行 `nginx -t`。沒有 host Nginx 或 proxy 容器時，`nginx:alpine` fallback 只掛載單一設定檔，適用於不依賴外部憑證或 include 的設定；TLS 設定應以實際 proxy 容器檢查，不能省略憑證或改成範例設定。備份前先檢查 `.env`、Compose、config、SAVE 根目錄與 proxy config。不要用 `cat`、`env`、`docker compose config` 或 `set -x` 輸出 `.env`；上述清單只輸出 SHA-256 和檔名，不含設定值。還原設定時逐項比對清單，保留權限 0600。

### 4.3 驗證資料完整性（唯讀報告）

`python -m app.cli.integrity_report` 對指定的資料庫與照片目錄做**唯讀**檢查（資料庫以 `mode=ro` 開啟，不寫入、不刪除）：

- `PRAGMA integrity_check`、`PRAGMA foreign_key_check`；
- alembic revision 與 head（或 `--expect-revision`）比對；
- 各表筆數、照片數與位元組；
- 資料庫引用的檔案（照片各版本、公司 Logo、報告與範本檔）是否存在、大小與 sha256 是否相符；
- 孤兒檔（有檔案、資料庫沒有引用）與非預期的項目。

```sh
# 驗證運行中的正式資料
docker compose exec -T app python -m app.cli.integrity_report
# 輸出 JSON 供腳本比對
docker compose exec -T app python -m app.cli.integrity_report --json > report.json
# 驗證一份線上備份（資料庫、照片、manifest 都取自該目錄；備份目錄內容由 UID 999 擁有）
docker compose exec -T app python -m app.cli.integrity_report --backup /backups/inspectflow-backup-20261213T020000Z
```

| 參數 | 說明 |
|---|---|
| `--database`、`--uploads` | 指定檔案；預設用容器內的 `INSPECTFLOW_DATABASE_URL` 與照片根目錄 |
| `--backup DIR` | 驗證備份：另比對 `manifest.json` 的資料庫 sha256、各表筆數、每個照片檔；manifest 缺 image digest 視為無效 |
| `--manifest FILE` | 還原後驗證：以 manifest 比對目前的筆數與照片檔（不比資料庫檔雜湊） |
| `--expect-revision REV` | 預期的 alembic revision（預設 head；有 manifest 則用其記錄） |
| `--no-hash` | 只比大小、不重算 sha256（快速檢查；抓不到大小不變的內容損壞） |
| `--strict` | 警告也視為失敗 |
| `--json`／`--json-out FILE` | stdout 輸出 JSON／另存 JSON（權限 0600） |

**結束碼與判定規則：** 0＝沒有錯誤；1＝發現問題；2＝指令無法執行（參數錯誤、找不到資料庫）。

| 情況 | 等級 |
|---|---|
| `integrity_check` 或 `foreign_key_check` 未通過、revision 不符、資料庫損毀 | 錯誤（1） |
| **未刪除、未作廢**的照片、公司 Logo、報告與範本檔缺檔、大小或雜湊不符 | 錯誤（1） |
| **已刪除或已作廢**的照片缺檔 | 只記資訊，不影響結束碼 |
| 有檔案但資料庫沒有引用（孤兒檔，例如上傳回滾、內業版重產留下的）；照片目錄內的非預期項目 | 警告：結束碼 0，`--strict` 時為 1 |

唯讀連線對 WAL 模式的資料庫可能建立空的 `-wal`、`-shm` 輔助檔，主檔不會被改動。

### 4.4 異地保存

負責人於 2026-12-24 裁定：**輸入真實資料前**，至少有一份成功的異地備份，且用異地副本完成一次還原演練；此要求取代先前 0.10.x 排程。異地位置由使用單位 IT 提供，目前待辦，不得以本機副本代替。提供位置後，由部署端另行依該位置的存取與加密政策安排傳送，於目的地用 `SHA256SUMS` 驗證，再按 4.5 在隔離環境演練還原；本工作沒有執行傳送，也沒有宣稱已完成此門檻。在門檻完成前只可使用虛構 DEMO 資料。

### 4.5 從線上備份還原

**支援邊界（協調者判斷，可推翻）**：本 CLI 支援 Linux file-backed SQLite 的整組 DB/WAL/SHM/uploads 還原，目標必須是可改名的 host bind 子目錄。不得直接對 `/uploads` 這種容器掛載根還原；同檔案系統 bind mount 也一樣。預設 named-volume 部署採「新隔離 bind target 還原、驗收後切換」：原 named volumes 整組保留，不搬動 Docker 內部目錄、不 `down -v`。原本就是 bind layout 的部署也必須額外掛共同父目錄，讓 CLI 操作其中的子目錄。

正式機只在核准的維護時段操作，先開維護頁並確認升級前備份；演練使用獨立 Compose project 與全新資料目錄，不得連到正式資料。開始前確認 host port 未與其他服務衝突。準備完成且 manifest 驗證通過的備份。`upgrade-return` 使用 4.2 SAVE；`upgrade-copy` 使用 5.1 設定的目標新版工具；`other` 由操作者另選備份與工具 image，不需 SAVE 或舊站容器。通知停機並開維護頁。所有既有 Compose override 必須按原順序保留，下例的 `compose.override.yaml` 不存在才移除對應 `-f`。正常服務的 UID/GID999、read_only、cap_drop ALL 不變。

`upgrade-return`／`upgrade-copy` 不在這裡查目前 image：兩者沿用 4.2 SAVE 的
`upgrade-image-ref`。`other` 不需要 `image-ref.txt`；若要保留原服務 image
供失敗回退，4.5 會在停機前把目前 digest 寫入新的 restore temp。

#### 新目錄與兩種不同的 override

每次維護開始，依當次手冊原文重新抽取並保存整份 `restore-functions.sh`；重連後只 source 這份函式檔，不重跑已完成選擇或還原等有副作用區塊。只 source 此檔會定義函式，不會停站、建立目錄、改檔或呼叫 Docker；重連後可安全重複 source。若現場使用多個 Compose override，依原順序保留在 `COMPOSE_FILE`（以冒號分隔）；沒有自訂清單時沿用 `compose.yaml` 與存在的 `compose.override.yaml`。

4.2 SAVE 會記錄 Compose 中 app 的 `/backups` 主機 bind 路徑。`load_upgrade_save` 驗完 SAVE 雜湊後，會從該記錄設定 `INSPECTFLOW_RESTORE_BACKUPS`，所以 5 節或新開的 5.1 維護 shell 不必沿用舊 shell 的 export。

```bash
saved_read() {
  if [ -r "$1" ]; then sed -n '1p' "$1"; else sudo sed -n '1p' "$1"; fi
}
save_run() {
  local path="$1"
  shift
  if [ -r "$path" ]; then "$@"; else sudo "$@"; fi
}
saved_original() {
  local saved_env saved_map original_path saved_path status env_name
  local -a compose_args=()
  local -a clean_compose_env=()
  saved_env="$(mktemp "$PWD/.inspectflow-saved-env.XXXXXXXX")" || return 1
  chmod 600 "$saved_env"
  if ! save_run "$SAVE/.env" cat "$SAVE/.env" > "$saved_env"; then
    rm -f "$saved_env"
    return 1
  fi
  saved_map="$(save_run "$SAVE/upgrade-compose-files" \
    cat "$SAVE/upgrade-compose-files")" || {
    rm -f "$saved_env"
    return 1
  }
  while IFS="$(printf '\t')" read -r original_path saved_path; do
    [ -n "$original_path" ] && [ -n "$saved_path" ] || continue
    if ! save_run "$SAVE/$saved_path" test -f "$SAVE/$saved_path"; then
      rm -f "$saved_env"
      return 1
    fi
    compose_args+=(-f "$SAVE/$saved_path")
  done <<< "$saved_map"
  while IFS= read -r env_name; do
    case "$env_name" in
      COMPOSE_*|INSPECTFLOW_*) clean_compose_env+=(-u "$env_name") ;;
    esac
  done < <(compgen -e)
  if env "${clean_compose_env[@]}" \
    docker compose --project-directory "$PWD" --env-file "$saved_env" \
    "${compose_args[@]}" "$@"; then
    status=0
  else
    status=$?
  fi
  rm -f "$saved_env"
  return "$status"
}
operator_run() {
  local path="$1"
  shift
  if [ -w "$path" ]; then "$@"; else sudo "$@"; fi
}
operator_copy() {
  local source="$1" target="$2"
  if [ -r "$source" ] && { [ -w "$target" ] || \
    { [ ! -e "$target" ] && [ -w "$(dirname "$target")" ]; }; }; then
    cp -a "$source" "$target"
  else
    sudo cp -a "$source" "$target"
  fi
}
operator_install() {
  local source="$1" target="$2"
  if [ -r "$source" ] && { [ -w "$target" ] || \
    { [ ! -e "$target" ] && [ -w "$(dirname "$target")" ]; }; }; then
    install -m 600 "$source" "$target"
  else
    sudo install -m 600 -o "$(id -u)" -g "$(id -g)" "$source" "$target"
  fi
}
backup_run() {
  if [ -r "$INSPECTFLOW_RESTORE_BACKUPS" ]; then "$@"; else sudo "$@"; fi
}
save_verify() {
  if [ -r "$1/SHA256SUMS" ]; then
    ( cd "$1" && sha256sum -c SHA256SUMS )
  else
    sudo sh -c 'cd "$1" && sha256sum -c SHA256SUMS' sh "$1"
  fi
}
load_upgrade_save() {
  local save_record_path="${INSPECTFLOW_UPGRADE_SAVE_PATH_FILE:-$HOME/.inspectflow-upgrade-save-path}"
  if [ ! -r "$save_record_path" ]; then
    echo '找不到 4.2 SAVE 記錄，停止' >&2
    return 1
  fi
  SAVE="$(sed -n '1p' "$save_record_path")"
  if [ -z "$SAVE" ]; then
    echo '4.2 SAVE 記錄是空的，停止' >&2
    return 1
  fi
  save_verify "$SAVE" || { echo '4.2 SAVE checksum 驗證失敗' >&2; return 1; }
  SAVED_BACKUP_NAME="$(saved_read "$SAVE/upgrade-backup-name")"
  SAVED_BACKUP_VERSION="$(saved_read "$SAVE/upgrade-backup-version")"
  SAVED_IMAGE_REF="$(saved_read "$SAVE/upgrade-image-ref")"
  SAVED_BACKUP_ROOT="$(saved_read "$SAVE/upgrade-backup-root")"
  case "$SAVED_BACKUP_ROOT" in
    /*) ;;
    *) echo '4.2 SAVE 備份根目錄無效，停止' >&2; return 1 ;;
  esac
  INSPECTFLOW_RESTORE_BACKUPS="$SAVED_BACKUP_ROOT"
  export INSPECTFLOW_RESTORE_BACKUPS
  if ! printf '%s\n' "$SAVED_IMAGE_REF" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
    echo '4.2 SAVE image digest 無效，停止' >&2
    return 1
  fi
  case "$SAVED_BACKUP_NAME" in
    inspectflow-backup-????????T??????Z-keep) ;;
    *) echo '4.2 SAVE 備份名稱無效，停止' >&2; return 1 ;;
  esac
  SAVED_BACKUP_DIR="$INSPECTFLOW_RESTORE_BACKUPS/$SAVED_BACKUP_NAME"
  if ! backup_run test -d "$SAVED_BACKUP_DIR" || \
    ! backup_run test -f "$SAVED_BACKUP_DIR/manifest.json" || \
    ! backup_run test ! -L "$SAVED_BACKUP_DIR/manifest.json"; then
    echo 'SAVE 指向的升級前備份或 manifest 不存在，停止還原' >&2
    return 1
  fi
  SAVED_BACKUP_CREATED_AT="$(backup_run jq -er \
    '.created_at | strings' "$SAVED_BACKUP_DIR/manifest.json")"
  SAVED_MANIFEST_NAME="$(backup_run jq -er \
    '.name | strings' "$SAVED_BACKUP_DIR/manifest.json")"
  SAVED_MANIFEST_VERSION="$(backup_run jq -er \
    '.app.version | strings' "$SAVED_BACKUP_DIR/manifest.json")"
  SAVED_MANIFEST_IMAGE_NAME="$(backup_run jq -er \
    '.image.name | strings' "$SAVED_BACKUP_DIR/manifest.json")"
  SAVED_MANIFEST_IMAGE_DIGEST="$(backup_run jq -er \
    '.image.digest | strings' "$SAVED_BACKUP_DIR/manifest.json")"
  if [ -z "$SAVED_BACKUP_CREATED_AT" ] || \
    [ -z "$SAVED_BACKUP_VERSION" ] || \
    [ "$SAVED_MANIFEST_NAME" != "$SAVED_BACKUP_NAME" ] || \
    [ "$SAVED_MANIFEST_VERSION" != "$SAVED_BACKUP_VERSION" ] || \
    [ "$SAVED_MANIFEST_IMAGE_NAME@$SAVED_MANIFEST_IMAGE_DIGEST" != \
      "$SAVED_IMAGE_REF" ]; then
    echo 'SAVE 記錄與升級前備份 manifest 不符，停止還原' >&2
    return 1
  fi
}
persist_restore_compose_files() {
  local saved_compose_files compose_file_value overlay
  saved_compose_files="$(save_run "$SAVE/upgrade-compose-files" \
    awk -F '\t' '{ if (NR > 1) printf ":"; printf "%s", $1 }' \
    "$SAVE/upgrade-compose-files")" || return 1
  compose_file_value="$saved_compose_files"
  for overlay in "$@"; do
    case ":$compose_file_value:" in
      *:"$overlay":*) ;;
      *) compose_file_value="$compose_file_value:$overlay" ;;
    esac
  done
  set_env_key() {
    local key="$1" value="$2"
    if operator_run .env grep -q "^${key}=" .env; then
      case "$(uname -s)" in
        Darwin)
          operator_run .env sed -i '' "s|^${key}=.*|${key}=${value}|" .env
          ;;
        *)
          operator_run .env sed -i "s|^${key}=.*|${key}=${value}|" .env
          ;;
      esac
    else
      printf '%s=%s\n' "$key" "$value" | \
        operator_run .env tee -a .env >/dev/null
    fi
  }
  set_env_key INSPECTFLOW_RESTORE_TARGET "$INSPECTFLOW_RESTORE_TARGET"
  set_env_key COMPOSE_FILE "$compose_file_value"
  COMPOSE_FILE="$compose_file_value"
  export COMPOSE_FILE
}
write_saved_image_override() {
  local image_override="$1" service
  SAVED_IMAGE_REF="$(saved_read "$SAVE/upgrade-image-ref")" || return 1
  printf '%s\n' "$SAVED_IMAGE_REF" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$' || return 1
  {
    printf 'services:\n'
    for service in app migrate initialize; do
      printf '  %s:\n    image: %s\n' "$service" "$SAVED_IMAGE_REF"
    done
  } > "$image_override"
  chmod 600 "$image_override"
}
restore_saved_deployment_files() {
  local config_old saved_map original_path saved_path saved_proxy_path
  save_verify "$SAVE" || return 1
  saved_map="$(save_run "$SAVE/upgrade-compose-files" \
    cat "$SAVE/upgrade-compose-files")" || return 1
  saved_proxy_path="$(saved_read "$SAVE/upgrade-proxy-config-path")" || \
    return 1
  save_run "$SAVE/.env" test -f "$SAVE/.env" || return 1
  save_run "$SAVE/config" test -d "$SAVE/config" || return 1
  save_run "$SAVE/proxy.conf" test -f "$SAVE/proxy.conf" || return 1
  save_run "$SAVE/proxy.conf" test -n "$saved_proxy_path" || return 1
  while IFS="$(printf '\t')" read -r original_path saved_path; do
    [ -n "$original_path" ] && [ -n "$saved_path" ] || continue
    save_run "$SAVE/$saved_path" test -f "$SAVE/$saved_path" || {
      echo 'SAVE Compose 副本不存在，未還原部署檔' >&2
      return 1
    }
  done <<< "$saved_map"
  if [ -e config ] || [ -L config ]; then
    config_old="$(mktemp -d "$PWD/config.before-rollback.XXXXXXXX")" || \
      return 1
    rmdir "$config_old" || return 1
    operator_run . mv config "$config_old" || return 1
  fi
  operator_copy "$SAVE/config" ./config || return 1
  while IFS="$(printf '\t')" read -r original_path saved_path; do
    [ -n "$original_path" ] && [ -n "$saved_path" ] || continue
    operator_install "$SAVE/$saved_path" "$original_path" || return 1
  done <<< "$saved_map"
  operator_install "$SAVE/.env" .env || return 1
  operator_install "$SAVE/proxy.conf" "$saved_proxy_path"
}
sync_image_ref() {
  local image_ref_tmp old_image_ref
  image_ref_tmp="$(mktemp "$PWD/image-ref.txt.tmp.XXXXXXXX")"
  ( umask 077; printf '%s\n' "$SAVED_IMAGE_REF" > "$image_ref_tmp" )
  chmod 600 "$image_ref_tmp"
  if [ -e image-ref.txt ] || [ -L image-ref.txt ]; then
    if [ -L image-ref.txt ] || ! cmp -s "$image_ref_tmp" image-ref.txt; then
      old_image_ref="$(mktemp "$PWD/image-ref.txt.previous.$(date -u +%Y%m%dT%H%M%SZ).XXXXXXXX")"
      mv -f image-ref.txt "$old_image_ref"
    fi
  fi
  if [ -e image-ref.txt ] && cmp -s "$image_ref_tmp" image-ref.txt; then
    rm -f "$image_ref_tmp"
  else
    mv -f "$image_ref_tmp" image-ref.txt
  fi
}
version_needs_new_tool() {
  awk -F. '{ exit !(($1 + 0) == 0 && ($2 + 0) < 8) }' <<EOF
$1
EOF
}
compose_base() {
  local -a files=()
  local -a args=()
  local file_list="${COMPOSE_FILE:-}"
  local file
  if [ -z "$file_list" ] && [ -r .env ]; then
    file_list="$(sed -n 's/^COMPOSE_FILE=//p' .env | tail -n 1)"
  fi
  if [ -n "$file_list" ]; then
    IFS=: read -r -a files <<< "$file_list"
  else
    files=(compose.yaml)
    if [ -f compose.override.yaml ]; then
      files+=(compose.override.yaml)
    fi
  fi
  for file in "${files[@]}"; do args+=(-f "$file"); done
  docker compose "${args[@]}" "$@"
}
original() { compose_base "$@"; }
normal() { compose_base -f compose.restore-layout.yaml "$@"; }
maintenance() {
  compose_base -f compose.restore-layout.yaml \
    -f compose.restore-maintenance.yaml "$@"
}
restore_marker_state() {
  local marker_data="${1:-$INSPECTFLOW_RESTORE_TARGET/data}"
  local marker_relative="${2:-.restore-in-progress.json}"
  local volume_options=ro
  if [ "${INSPECTFLOW_SELINUX:-}" = ':z' ]; then volume_options=ro,z; fi
  docker run --rm --read-only --network none --user 999:999 \
    --volume "$marker_data:/marker:$volume_options" \
    --entrypoint python "$INSPECTFLOW_RESTORE_TOOL_IMAGE" -c \
    'import os, sys
try:
    os.stat(os.path.join("/marker", sys.argv[1]))
except FileNotFoundError:
    print("absent")
else:
    print("present")' "$marker_relative"
}
```

每次新開 maintenance shell，先 `source ./restore-functions.sh`，並設定主機上的線上備份根目錄，例如 `export INSPECTFLOW_RESTORE_BACKUPS=/srv/inspectflow/online-backups`。接著把下列有副作用區塊存成 `select-restore.sh`，在部署目錄用 `bash select-restore.sh` 執行；不要把含 `read`／`exit` 的區塊貼進互動 shell。成功後在原 maintenance shell source 輸出的 state 檔。

```bash
set -euo pipefail
source ./restore-functions.sh
# 兩個 mktemp 都建立全新目錄；target 底下再建空的 data、uploads。
export INSPECTFLOW_RESTORE_TARGET="$(mktemp -d "$PWD/restore-target.XXXXXXXX")"
export INSPECTFLOW_RESTORE_TEMP="$(mktemp -d "$PWD/restore-tmp.XXXXXXXX")"
: "${INSPECTFLOW_RESTORE_BACKUPS:?先設定實際線上備份根目錄}"
printf '可用備份（含 -keep；逐筆顯示時間與版本）：\n'
BACKUP_CANDIDATES="$(backup_run find "$INSPECTFLOW_RESTORE_BACKUPS" \
  -mindepth 1 -maxdepth 1 -type d -name 'inspectflow-backup-*' -print)"
while IFS= read -r candidate; do
  [ -n "$candidate" ] || continue
  candidate_name="${candidate##*/}"
  if printf '%s\n' "$candidate_name" | grep -Eq \
    '^inspectflow-backup-[0-9]{8}T[0-9]{6}Z(-keep)?$' && \
    backup_run test -f "$candidate/manifest.json" && \
    backup_run test ! -L "$candidate/manifest.json"; then
    candidate_version="$(backup_run jq -er --arg name "$candidate_name" \
      'select(.name == $name) | .app.version | strings' \
      "$candidate/manifest.json")"
    candidate_created_at="$(backup_run jq -er --arg name "$candidate_name" \
      'select(.name == $name) | .created_at | strings' \
      "$candidate/manifest.json")"
    printf '%s\t%s\tv%s\n' \
      "$candidate_name" "$candidate_created_at" "$candidate_version"
  fi
done <<EOF
$BACKUP_CANDIDATES
EOF
# 正式複本切換沿用原 Compose 專案識別，不改名。
# 另資料夾演練只在該資料夾的 .env 設唯一 COMPOSE_PROJECT_NAME，所有函式沿用同值。
# -p 不會隔離固定名稱的 named volume；啟動前載入 restore-layout 並確認
# config 的 /data 與 /uploads 都指向新 target，否則停止。
mkdir "$INSPECTFLOW_RESTORE_TARGET/data" "$INSPECTFLOW_RESTORE_TARGET/uploads"
# 三個用途互斥；只有兩種升級用途會讀 SAVE。
printf '還原用途（upgrade-return / upgrade-copy / other）：'
IFS= read -r RESTORE_PURPOSE
case "$RESTORE_PURPOSE" in
  upgrade-return|upgrade-copy)
    load_upgrade_save
    NAME="$SAVED_BACKUP_NAME"
    printf '升級前備份：%s\n備份時間（UTC）：%s\n備份版本：v%s\n' \
      "$NAME" "$SAVED_BACKUP_CREATED_AT" "$SAVED_BACKUP_VERSION"
    printf '請再次輸入完整 NAME：'
    IFS= read -r CONFIRM_NAME
    if [ "$CONFIRM_NAME" != "$NAME" ]; then
      echo '未確認或名稱不符，停止還原' >&2
      exit 1
    fi
    ;;
  other)
    printf '請從上表手動輸入要還原的完整 NAME（不會自動選最新）：'
    IFS= read -r NAME
    ;;
  *) echo '還原用途無效，停止' >&2; exit 1 ;;
esac

if ! printf '%s\n' "$NAME" | grep -Eq \
  '^inspectflow-backup-[0-9]{8}T[0-9]{6}Z(-keep)?$'; then
  echo '備份 NAME 格式無效，停止' >&2
  exit 1
fi
BACKUP_DIR="$INSPECTFLOW_RESTORE_BACKUPS/$NAME"
if ! backup_run test -d "$BACKUP_DIR"; then
  echo '找不到指定的備份目錄，停止' >&2
  exit 1
fi
if ! backup_run test -f "$BACKUP_DIR/manifest.json"; then
  echo '指定的備份缺少 manifest.json，停止' >&2
  exit 1
fi
if ! backup_run test ! -L "$BACKUP_DIR/manifest.json"; then
  echo 'manifest.json 是符號連結，停止還原' >&2
  exit 1
fi
BACKUP_VERSION="$(backup_run jq -er --arg name "$NAME" \
  'select(.name == $name) | .app.version | strings' \
  "$BACKUP_DIR/manifest.json")"
BACKUP_CREATED_AT="$(backup_run jq -er --arg name "$NAME" \
  'select(.name == $name) | .created_at | strings' \
  "$BACKUP_DIR/manifest.json")"
test -n "$BACKUP_VERSION"
test -n "$BACKUP_CREATED_AT"
printf '%s\n' "$BACKUP_VERSION" | \
  grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || {
    echo '備份版本格式無效，停止還原' >&2; exit 1;
  }
BACKUP_IMAGE_NAME="$(backup_run jq -er --arg name "$NAME" \
  'select(.name == $name) | .image.name | strings' \
  "$BACKUP_DIR/manifest.json")"
BACKUP_IMAGE_DIGEST="$(backup_run jq -er --arg name "$NAME" \
  'select(.name == $name) | .image.digest | strings' \
  "$BACKUP_DIR/manifest.json")"
printf '%s\n' "$BACKUP_IMAGE_DIGEST" | \
  grep -Eq '^sha256:[0-9a-f]{64}$' || {
    echo 'manifest image digest 格式無效，停止還原' >&2; exit 1;
  }
BACKUP_IMAGE_REF="$BACKUP_IMAGE_NAME@$BACKUP_IMAGE_DIGEST"
if [ "$RESTORE_PURPOSE" != 'other' ] && \
  [ "$BACKUP_VERSION" != "$SAVED_BACKUP_VERSION" ]; then
  echo '備份版本與升級前記錄不符，停止還原' >&2
  exit 1
fi
printf '選定備份：%s\n備份時間（UTC）：%s\n備份版本：v%s\n' \
  "$NAME" "$BACKUP_CREATED_AT" "$BACKUP_VERSION"
RESTORE_ALLOW=
if [ "$RESTORE_PURPOSE" = 'other' ]; then
  printf '核對以上資訊；若同意繼續，請再次輸入完整 NAME：'
  IFS= read -r CONFIRM_NAME
  if [ "$CONFIRM_NAME" != "$NAME" ]; then
    echo '未確認或名稱不符，停止還原' >&2
    exit 1
  fi
  printf 'manifest 記錄的 image：%s@%s\n' \
    "$BACKUP_IMAGE_NAME" "$BACKUP_IMAGE_DIGEST"
  printf '請輸入可用的還原工具 image 完整 digest reference：'
  export INSPECTFLOW_RESTORE_TOOL_IMAGE
  IFS= read -r INSPECTFLOW_RESTORE_TOOL_IMAGE
  test -n "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
  if ! printf '%s\n' "$INSPECTFLOW_RESTORE_TOOL_IMAGE" | grep -Eq \
    '^.+@sha256:[0-9a-f]{64}$'; then
    echo '工具 image 必須使用完整 sha256 digest reference，停止' >&2
    exit 1
  fi
  if ! docker image inspect "$INSPECTFLOW_RESTORE_TOOL_IMAGE" \
    >/dev/null 2>&1; then
    docker pull "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
  fi
elif [ "$RESTORE_PURPOSE" = 'upgrade-copy' ]; then
  INSPECTFLOW_RESTORE_TOOL_IMAGE="${INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF:-}"
  if ! printf '%s\n' "$INSPECTFLOW_RESTORE_TOOL_IMAGE" | \
    grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
    echo '5.1 目標 image 必須是完整 digest reference，停止' >&2
    exit 1
  fi
  if version_needs_new_tool "$BACKUP_VERSION"; then
    RESTORE_ALLOW=--allow-upgrade
  fi
elif [ "$RESTORE_PURPOSE" = 'upgrade-return' ]; then
  if version_needs_new_tool "$BACKUP_VERSION"; then
    printf '請輸入可用的新版本還原工具 image 完整 digest：'
    IFS= read -r INSPECTFLOW_RESTORE_TOOL_IMAGE
    if ! printf '%s\n' "$INSPECTFLOW_RESTORE_TOOL_IMAGE" | \
      grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
      echo '工具 image 必須使用完整 sha256 digest reference，停止' >&2
      exit 1
    fi
    RESTORE_ALLOW=--allow-upgrade
  else
    INSPECTFLOW_RESTORE_TOOL_IMAGE="$(backup_run jq -er --arg name "$NAME" \
      'select(.name == $name) | .image.name + "@" + .image.digest' \
      "$BACKUP_DIR/manifest.json")"
  fi
fi
RESTORE_ALLOW="${RESTORE_ALLOW:-}"
if ! printf '%s\n' "$INSPECTFLOW_RESTORE_TOOL_IMAGE" | \
  grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
  echo '還原工具 image 必須使用完整 digest reference，停止' >&2
  exit 1
fi
TOOL_IMAGE_DIGEST="${INSPECTFLOW_RESTORE_TOOL_IMAGE##*@}"
if version_needs_new_tool "$BACKUP_VERSION" && \
  [ "$TOOL_IMAGE_DIGEST" = "$BACKUP_IMAGE_DIGEST" ]; then
  echo '舊版備份必須用含 restore CLI 的較新工具 image，停止' >&2
  exit 1
fi
if [ "$RESTORE_PURPOSE" = 'upgrade-copy' ] && \
  [ "$TOOL_IMAGE_DIGEST" = "$BACKUP_IMAGE_DIGEST" ]; then
  echo 'upgrade-copy 必須使用目標新版 image，不能沿用備份 image' >&2
  exit 1
fi
if [ "$TOOL_IMAGE_DIGEST" = "$BACKUP_IMAGE_DIGEST" ]; then
  RESTORE_ALLOW=
else
  RESTORE_ALLOW=--allow-upgrade
fi
if ! docker image inspect "$INSPECTFLOW_RESTORE_TOOL_IMAGE" \
  >/dev/null 2>&1; then
  docker pull "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
fi
export INSPECTFLOW_RESTORE_TOOL_IMAGE RESTORE_ALLOW
RESTORE_STATE="$INSPECTFLOW_RESTORE_TEMP/restore-selection.env"
{
  printf 'export INSPECTFLOW_RESTORE_TARGET=%q\n' "$INSPECTFLOW_RESTORE_TARGET"
  printf 'export INSPECTFLOW_RESTORE_TEMP=%q\n' "$INSPECTFLOW_RESTORE_TEMP"
  printf 'export INSPECTFLOW_RESTORE_BACKUPS=%q\n' "$INSPECTFLOW_RESTORE_BACKUPS"
  printf 'export SAVE=%q\n' "${SAVE:-}"
  printf 'export SAVE_RECORD_PATH=%q\n' "${SAVE_RECORD_PATH:-}"
  printf 'export SAVED_IMAGE_REF=%q\n' "${SAVED_IMAGE_REF:-}"
  printf 'export NAME=%q\n' "$NAME"
  printf 'export BACKUP_DIR=%q\n' "$BACKUP_DIR"
  printf 'export BACKUP_VERSION=%q\n' "$BACKUP_VERSION"
  printf 'export BACKUP_CREATED_AT=%q\n' "$BACKUP_CREATED_AT"
  printf 'export RESTORE_PURPOSE=%q\n' "$RESTORE_PURPOSE"
  printf 'export RESTORE_ALLOW=%q\n' "$RESTORE_ALLOW"
  printf 'export INSPECTFLOW_RESTORE_TOOL_IMAGE=%q\n' \
    "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
  if [ "$RESTORE_PURPOSE" = 'upgrade-copy' ]; then
    printf 'export INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF=%q\n' \
      "$INSPECTFLOW_RESTORE_TOOL_IMAGE"
  fi
} > "$RESTORE_STATE"
chmod 600 "$RESTORE_STATE"
printf '選擇已保存；在原維護 shell 執行：source %q\n' "$RESTORE_STATE"
```

`upgrade-return` 和 `upgrade-copy` 都只讀取 4.2 的 SAVE 備份名稱、版本與原 image digest，並核對 manifest。記錄缺少、名稱無效、備份或 manifest 不存在、版本不符時都停止，不改選其他備份；兩種用途都會顯示記錄的備份時間與版本，並要求再次輸入完整 NAME。若尚未升級，缺少記錄時可回到 4.2 重新完成備份與保存；若已升級則必須停止，請維護者找回並核對原升級前備份，不得用升級後備份補造記錄。`other` 不需要 SAVE 或 `image-ref.txt`；若沒有正在執行的原 app，還原仍可在新 target 繼續，但沒有原 image 的快速回退記錄，不得把 `original` 當成可用舊站。

`other` 不讀取 `$HOME/.inspectflow-upgrade-save-path`。清單依 backup CLI 的完成目錄格式列出全部帶 manifest 的備份，包括一般輪替備份與 `-keep`；操作者自己填清單中的完整 NAME。必須核對 manifest 的名稱、`created_at`（UTC）與 `app.version`；第二次輸入完整 NAME 才繼續。缺 NAME、格式不符、目錄／manifest 不存在或取消確認都停止，不會選最新備份。一般還原須由操作者提供可用工具 image 的完整 digest reference；manifest image 名稱與 digest 會先列出供核對。來源版本沒有 restore CLI 時，需改用較新工具並按本節末段明確加 `--allow-upgrade`。

持久 layout 檔只替換 data/uploads 掛載。`migrate`、`initialize`、`app` 必須使用同一份 data；不要把下面維護檔的 user/capabilities/pid 帶入平常 `up`。

```yaml
# compose.restore-layout.yaml：切換後每次正常操作都保留
# INSPECTFLOW_SELINUX 與 compose.yaml 相同（SELinux 主機填 :z，否則留空）。
services:
  migrate:
    volumes:
      - "${INSPECTFLOW_RESTORE_TARGET:?設定新target}/data:/data${INSPECTFLOW_SELINUX:-}"
  initialize:
    volumes:
      - "${INSPECTFLOW_RESTORE_TARGET:?設定新target}/data:/data${INSPECTFLOW_SELINUX:-}"
  app:
    volumes:
      - "${INSPECTFLOW_RESTORE_TARGET:?設定新target}/data:/data${INSPECTFLOW_SELINUX:-}"
      - "${INSPECTFLOW_RESTORE_TARGET:?設定新target}/uploads:/uploads${INSPECTFLOW_SELINUX:-}"
```

```yaml
# compose.restore-maintenance.yaml：只供一次性停機維護，不用於正常up
services:
  app:
    image: "${INSPECTFLOW_RESTORE_TOOL_IMAGE:?設定工具image完整digest}"
    user: "0:0"
    pid: host
    cap_add:
      - SYS_PTRACE
      - DAC_OVERRIDE
      - CHOWN
      - FOWNER
    # 只放寬這個一次性維護容器：Docker 預設的 AppArmor 規則只准讀同
    # profile 的行程、SELinux 也會擋，離線探針會讀不到主機行程而拒絕。
    # 兩項在沒有 AppArmor／SELinux 的主機上不會有作用。
    security_opt:
      - apparmor=unconfined
      - label=disable
    environment:
      TMPDIR: /restore-tmp
    volumes:
      - "${INSPECTFLOW_RESTORE_TARGET:?設定新target}:/restore-target"
      - "${INSPECTFLOW_RESTORE_TEMP:?設定專用temp}:/restore-tmp"
      - "${INSPECTFLOW_RESTORE_BACKUPS:?設定備份根目錄}:/backups:ro"
```

`apparmor=unconfined`（Ubuntu 類主機）與 `label=disable`（RHEL 類主機）只放寬這支一次性維護容器，正式服務的設定不變。**首次在目標 Linux 主機使用前，必須先在隔離區演練一次**（Docker Desktop 沒有這兩層，演練不出來）。`SYS_PTRACE` 用於檢查其他 UID 的程序fd，`DAC_OVERRIDE` 用於維護存取，`CHOWN`／`FOWNER` 僅交付新資料及活動鎖。若 user namespace、LSM 或 `/proc` 權限仍不能確認離線，必須停下，不得放寬探針。專用 verification temp 必須足夠容納完整 DB 副本及餘裕，不能依賴 app 的 512MiB `/tmp`。temp／外部紀錄不得位於 backup 或將交換的 uploads。依據：[Docker capabilities](https://docs.docker.com/engine/containers/run/)、[Compose 合併依掛載target取代](https://docs.docker.com/reference/compose-file/merge/)。

```bash
(
set -euo pipefail
source ./restore-functions.sh
source "$INSPECTFLOW_RESTORE_TEMP/restore-selection.env"
if [ "$RESTORE_PURPOSE" = 'other' ]; then
  CURRENT_IMAGE_ID="$(docker compose images -q app)"
  if [ -n "$CURRENT_IMAGE_ID" ]; then
    CURRENT_IMAGE_REF="$(docker image inspect "$CURRENT_IMAGE_ID" \
      --format '{{index .RepoDigests 0}}')"
    if printf '%s\n' "$CURRENT_IMAGE_REF" | \
      grep -Eq '^.+@sha256:[0-9a-f]{64}$'; then
      printf '%s\n' "$CURRENT_IMAGE_REF" \
        > "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt"
    else
      echo '目前 image 沒有 RepoDigest；other 還原仍可繼續，但沒有原 image 回退記錄' >&2
    fi
  else
    echo '沒有正在執行的原 app；other 還原仍可繼續，且不建立原 image 回退記錄'
  fi
else
  if [ -f image-ref.txt ]; then
    if [ "$(cat image-ref.txt)" != "$SAVED_IMAGE_REF" ]; then
      echo 'image-ref.txt 與升級前 SAVE 不符，停止' >&2
      exit 1
    fi
    cp image-ref.txt "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt"
  else
    printf '%s\n' "$SAVED_IMAGE_REF" \
      > "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt"
  fi
fi
if [ -f "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt" ]; then
  chmod 600 "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt"
fi
original down   # 沒有-v；原named卷完整保留；已停機時重跑無妨
# Docker建立的新bind子目錄可能是root owner，只允許初始化新空目錄。
maintenance run --rm --no-deps -T app python - <<'PY'
import os
parent = os.open('/restore-target', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
try:
    for name in ('data', 'uploads'):
        fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
        try:
            if os.listdir(fd):
                raise SystemExit('target不是新空目錄，停止；不得chown既有data')
            os.fchmod(fd, 0o700)
            os.fchown(fd, 999, 999)
        finally:
            os.close(fd)
finally:
    os.close(parent)
PY
)
```

#### 檢查、完整還原與首次啟動

```sh
maintenance run --rm --no-deps -T app python -m app.cli.restore \
  --backup "/backups/$NAME" --current-image-ref "$INSPECTFLOW_RESTORE_TOOL_IMAGE" \
  --database /restore-target/data/inspectflow.db --uploads /restore-target/uploads \
  --runtime-owner 999:999 --record-dir /restore-tmp/records $RESTORE_ALLOW
# 僅上項成功才執行；參數完全相同，只多--confirm。
maintenance run --rm --no-deps -T app python -m app.cli.restore \
  --backup "/backups/$NAME" --current-image-ref "$INSPECTFLOW_RESTORE_TOOL_IMAGE" \
  --database /restore-target/data/inspectflow.db --uploads /restore-target/uploads \
  --runtime-owner 999:999 --record-dir /restore-tmp/records $RESTORE_ALLOW --confirm
```

同樣參數的 `--confirm` 也是中斷後重入命令；不得換 record-dir／runtime-owner 或手動改 journal。root 必填正常執行身分。CLI 將新staging交付999的file0600/dir0700，原件archive及rollback metadata保留；活動鎖只對安全fd操作。`/restore-target/data/.restore-in-progress.json` 與正常app `/data/.restore-in-progress.json` 是同一host inode；未完成時 v0.8.0 起的 app、migrate、initialize 都拒絕啟動。**更舊的 image 沒有這層防護**，所以每次 `up` 之前都要執行 `restore_marker_state`。它以 UID 999 在一次性唯讀 maintenance container 中檢查 target；輸出 `present` 時必須停止並先重跑 `--confirm`，只有 `absent` 才能啟動。此檢查不用假設主機帳號能穿越 UID 999 的 0700 目錄，也不會修改 target。以下含 `exit` 的區塊各自放在子 shell 執行；失敗只結束該區塊，不會關掉載入 4.5 state 的維護 shell。修正原因後重跑失敗區塊前，先確認 target 與 restore journal 狀態。

非零一律維持停機：2是參數／前置拒絕，1是I/O／執行失敗，0才可繼續。**中斷後重跑 `--confirm` 若印出「尚未還原」並回 1，表示中斷的還原已復原到還原前狀態、資料還沒還原**；此時新資料夾仍是空的，絕不可 `up`，再執行一次相同的 `--confirm` 才會完成還原。備份檢查的警告（例如備份時多出的孤兒檔）只會列出，不阻擋；錯誤才會拒絕。保留專用temp中的外部紀錄，不要在檢查前刪除。檢查 mountroot、空間、symlink、backup、revision、image、服務fd任一不通過都不得改現有業務資料。PostgreSQL、memory、無manifest tar不支援。

確認一般 `.env` 的 `INSPECTFLOW_IMAGE_TAG` 與備份的 image digest 相同（例如 `pilot-test@sha256:...`），先用同一版啟動並核對，確認設定碼／admin密碼狀態。要換新版 image 是另一次升級，見第 5 節，不要和還原同時做。

   ```bash
   (
     set -euo pipefail
     RESTORE_MARKER_STATE="$(restore_marker_state)"
     test "$RESTORE_MARKER_STATE" = absent || {
       echo 'target 有未完成的還原標記，不能啟動' >&2; exit 1;
     }
     normal up -d --wait --wait-timeout 120
     normal logs --tail 100 initialize
     normal exec -T app python -m app.cli.integrity_report --json \
       > "$INSPECTFLOW_RESTORE_TEMP/baseline-integrity.json"
   )
```

這些完整性檢查刻意不加 `--strict`：警告（例如孤兒檔）要看、但不擋；`--strict` 遇警告會回 1，在 `set -eu` 的維護 shell 會直接結束。逐項看輸出的 `[警告]`，與備份前的基準報告相同即可，錯誤（結束碼 1）才停下。以DEMO帳號登入、開照片、下載已核發報告，確認資料與備份一致。先核對baseline時的admin密碼；若未設定密碼或設定碼已失效，依第3節在這個layout的initialize日誌／`reset_admin_password`流程處理，不印出或傳送密碼。所有後續 `logs`、`exec`、`up`、`down` 都經 `normal` 或等價persistent layout；唯護時才額外加 maintenance。

驗收後才持久切換：將這兩個**非機密設定**記入部署 `.env`（有同名欄位先人工更新，不重複新增；其他原有Compose檔案順序保留），使重新登入shell後也不會默默切回named卷：

```sh
printf '\nINSPECTFLOW_RESTORE_TARGET=%s\nCOMPOSE_FILE=compose.yaml:compose.override.yaml:compose.restore-layout.yaml\n' \
  "$INSPECTFLOW_RESTORE_TARGET" >> .env
```

此命令不輸出`.env`內容。平常 `docker compose up`／`logs`／`exec` 會沿用persistent layout，`COMPOSE_FILE` 絕不可包含 maintenance 檔；沒有 `compose.override.yaml` 時從持久值移除它。所有正常服務仍用非 root、無新增能力的 image。

#### 失敗退回

named→bind切換前，原named DB/uploads未被動過；切換後若需退回，先用新layout完成另一份完整備份並保存測試期資料／稽核，再：

```sh
normal down    # 不加-v，保留新bind target與原named卷
```

**先停止在這裡**：依 4.2 另存的副本恢復切換前的`.env`／設定，移除新增layout設定；不輸出`.env`。確認完成後才執行下一段。原image從停機前保存的digest取得，不能用目前新版tag啟動原named資料：

```sh
ORIGINAL_IMAGE_REF="$(cat "$INSPECTFLOW_RESTORE_TEMP/original-image-ref.txt")"
export INSPECTFLOW_IMAGE_TAG="pilot-test@${ORIGINAL_IMAGE_REF##*@}"
original up -d --wait --wait-timeout 120
original exec -T app python -m app.cli.integrity_report --json \
  > "$INSPECTFLOW_RESTORE_TEMP/original-integrity.json"
```

確認原image、原設定與原named DB/uploads同組，再登入／看照片／下載報告驗收；不得刪原卷或把新舊資料合併。原本已用bind layout者，在同一父目錄維護路徑還原前保留完整backup與CLI archives，回退時同樣整組還原並使用其配對image/config。

還原會使帳號、專案、照片、報告、稽核、設定碼、admin密碼及號碼高水位回到備份當時；備份後資料可能消失、號碼可能重用。測試期稽核／已核發檔案須另存，不能將新資料拼回舊DB。基準image的登入碼／密碼狀態隨備份回復，依第3節重新簽發或重設，不將密碼放CLI參數／log。

**較舊版本的備份**（v0.8.0 之前的 image 沒有還原指令）：用較新、含本指令的 image 當工具，兩段指令都加 `--allow-upgrade`（`RESTORE_ALLOW=--allow-upgrade`）。這只代表資料能放回去；還原後仍是舊版資料，要升到新版請另走第 5 節，並依各版 `release.json` 確認 migration 鏈接得起來。同版備份不可加 `--allow-upgrade`。

**驗收狀態（2026-12-25）：** 已在本機 Docker（Docker Desktop，Linux 容器）用 repo 的 Dockerfile 建出的 image 演練一次：目前版本的線上備份 → 還原到全空的新 bind 資料夾 → 以 persistent layout 啟動 → 完整性檢查通過且各表筆數、照片數、revision 與備份前一致 → 用 DEMO 帳號登入並讀到照片（位元組與雜湊與備份前相同）→ 停掉新站、用原 named volume 啟動舊站，資料完整。另外實測：服務仍在執行時還原被拒絕；備份內照片被改一個位元組或缺檔時，還原被拒絕且目標資料不變。這是 Docker Desktop 環境，不是目標 Linux 主機；正式主機的 UID／SELinux／檔案系統行為仍須在隔離區再演練一次才算部署驗收。

## 5. 更新與失敗還原

> **升級到 v0.8.0 會清空查驗與報告資料，且不支援降版。** 必須先完成本節的完整停機備份及隔離還原驗證，再依 **5.1 在新資料夾的複本升級**。有查驗單或報告等待重設資料時，直接 `up` 會被 migration 防護擋下；不要在原資料上重試。
>
> 清空範圍包含排程、查驗單、標準快照、檢查結果、量測、追蹤、缺失改善、更正、照片紀錄／版本／連結，以及報告草稿、已核發報告、系列、快照、產生紀錄、收錄選擇、報告公司對應與報告照片資料。原照片及報告實體檔仍保留，但清空的紀錄不會在新版畫面繼續提供查閱。公司、人員、專案、成員、檢查表、報告樣板、操作紀錄與編號高水位保留；預期筆數例外見 5.1 第 6 步。
>
> 切回只能使用**未升級的舊資料夾**，或以升級前完整備份還原資料庫、上傳檔與相符的舊版設定、image。不可只換舊 image 連已升級資料庫，也不可執行 `alembic downgrade`。升級成功前不得刪除備份、舊資料或孤兒檔。

更新前（服務還在跑時）從 4.2 SAVE 讀取唯一權威的原 image digest；`down` 之後無法再從原容器取得它。`image-ref.txt` 是相容既有回滾指令的副本，不是第二個權威來源。若它與 SAVE 不同，先以唯一名稱保留舊檔，再原子寫入 SAVE 的 digest；不得用目前候選 image 覆蓋 SAVE。若 4.2 使用 `INSPECTFLOW_UPGRADE_SAVE_PATH_FILE` 覆寫 SAVE 指標位置，新開 shell 時也要用相同值重新設定。

```bash
( set -euo pipefail
  source ./restore-functions.sh
  load_upgrade_save
  sync_image_ref
)
```

`image-ref.txt` 內是 `ghcr.io/speko-tw/inspect-flow@sha256:...`；回滾時 `.env` 可填 `INSPECTFLOW_IMAGE_TAG=pilot-test@sha256:...`（同一個 digest），鎖定原 image，避免同名 tag 已被覆蓋。

更新專用備份依 4.2 使用 `backup` CLI 的 manifest 格式並加 `--keep-forever`；完成後維持停機，避免備份後又產生未納入備份的寫入（PR-13）。保存 image digest 與部署設定雜湊，並把 `.env`、`compose.yaml`、設定資料夾與代理設定另存至權限受控位置。維護時段若有排程中的線上備份，等它結束再開始，不要用 `flock` 把備份指令包起來（備份指令自己會取同一把維運鎖，被包住會必定結束碼 3）；升級前備份不受每日輪替影響。備份完成、仍停機時取基準報告：`docker compose run --rm --no-deps -T app python -m app.cli.integrity_report --json > baseline.json`（服務還在跑時取，登入失敗等小寫入就會讓筆數不同）。

**同一份備份立即在隔離區還原驗證**（#86）：依 4.5 還原到全新的資料夾，用備份當時的 image 啟動，以 strict integrity、DEMO 登入、照片與報告下載驗收；沒驗通不得升級。

**升級到 v0.7.6（權限改為固定角色與管理權）時，資料庫有一步一次性的權限轉換**：舊資料的專案成員在轉換前沒有固定角色，等於沒有專案權限。不要直接升級上線；先依 [權限切換](permission-cutover.md) 在隔離區副本演練、由負責人確認逐人清單，再於正式機備份後 apply 並比對（順序：隔離區副本演練 → 負責人確認清單 → 備份 → apply → 比對）。

**升級到 v0.7.7 的注意事項**（v0.7.6 以上的安裝適用；跨多版升級仍須先讀途中各版的說明）：

1. **停機前確認沒有報告正在產生。** 產生中的預覽被 `down` 打斷會留下「產生中」狀態與未引用的暫存檔，雖然 10 分鐘後系統會自動回收，仍會讓使用者看到失敗。在主機執行下面的唯讀查詢，結果為 `0` 才停機；不是 0 就等幾分鐘再查（超過 10 分鐘仍未結束的，升級後會自動標為失敗，可直接再按「重新產生」）：

   ```sh
   docker compose exec -T app python -c "import sqlite3; c = sqlite3.connect('file:/data/inspectflow.db?mode=ro', uri=True); print(c.execute(\"select count(*) from report_generation_attempts where status = 'RUNNING'\").fetchone()[0])"
   ```

2. **升級前一定先做 4.2 停機備份並在隔離區還原驗證**（上面的流程）。v0.7.7 有 5 支新的資料庫轉換（migration），版本鏈是 `b1212a1e0003`（v0.7.6）→ `b1108a1e0001`（專案結案與封存）→ `b0907a1e0001`（報告編號範圍）→ `b1223a0922001`（專案相關公司）→ `c905a1e00001`（核發紀錄）→ `d8f914a7c201`（報告樣板管理，會把系統內建樣板改名為「通用自主檢查表」）；升級後的版本應為 `d8f914a7c201`，`up` 時由 `migrate` 服務自動執行，不像 v0.7.6 有人工步驟。轉換完成後**不能降版**：只把 `.env` 換回舊 image **不能回滾**：`migrate` 會失敗、服務不會啟動，舊版也不得連到已升級的資料庫。回滾一律是「停機、還原升級前備份、`.env` 改回舊版 tag 或記下的 digest」，**不要**對資料庫執行 `alembic downgrade`。
3. **升級前（v0.7.6）產生、尚未核發的預覽，升級後要重新產生。** 新版印出來的內容與舊版不同，舊預覽會顯示「系統已更新，請重新產生預覽」，不能直接核發；這不代表有人改過資料。請對每份待核發的報告按「重新產生」，確認新預覽後再核發。已核發的報告與正式檔不受影響。
4. **映像基底已更新**：新版 image 的 Python 與建置用 Node 基底改為較新的固定版本，排除了可修正的高風險套件漏洞。升級照一般流程 `pull` 即可，不需要額外動作。
5. **備份與報告動作會短暫互斥**：線上備份進行時，核發、捨棄草稿、重新產生可能回「稍後再試」，見 4.1。排程備份避開上班時間可減少打擾。
6. **照片多的報告要留記憶體與時間**：一份報告建議不超過約 40 張照片，再多就分成幾份。產生報告時 app 的記憶體尖峰約 2 GB（實測兩人同時各產生一份 60 張照片的報告），主機請預留這個量。PDF 轉檔超過 60 秒會停止，畫面會請使用者減少照片或分成幾份，app 日誌會有一行「PDF 轉檔逾時」；Nginx 的 180 秒讀取逾時不要調低。
7. **磁碟用量估算**（升級前先確認主機有足夠空間，不足就先清再升級）：

   | 項目 | 估算 | 說明 |
   |---|---|---|
   | 停機備份 | 約 `/data` 加 `/uploads` 目前用量 | 用量在服務還在跑時查：`docker compose exec -T app du -sh /data /uploads`；保留到確認升級成功後 |
   | 隔離區還原驗證 | 再加一份同樣大小 | 驗證完清除隔離區即歸還 |
   | 新 image | 約 0.9 GB（本次建置實測 874,665,596 B，約 875 MB，含 LibreOffice 與中文字型） | 與舊 image 並存到舊的被清除；`docker system df` 查目前用量。升級成功、確認不回滾後，用 `docker image ls` 找出舊版標籤並 `docker image rm <舊標籤>`；**`docker image prune` 不會清掉仍有標籤的舊 image**，只清沒有標籤的懸空層 |
   | 線上備份 | 第一份約等於資料與照片用量；之後同樣大小的檔案以硬連結重用，只多出新增或變動的檔案 | 預設保留 14 份，每週加 `--full` 那一份會重新佔滿一份 |
   | 報告預覽與正式檔 | 每份報告約 2 個檔（DOCX 與 PDF），重新產生後舊預覽被刪除，不累積 | 含照片的報告以照片大小為主 |

   主機剩餘空間至少應大於「資料與照片用量的 3 倍加新 image 大小」。

既有客戶升級時，建議重新下載同版根目錄或子路徑 Nginx 範例另存比較，將 HSTS、nosniff、CSP、X-Frame-Options 與 Referrer-Policy 等安全標頭合入自己的設定；保留網域、憑證路徑與代理位址，執行 `nginx -t` 後才 reload。

升級後的 `compose.yaml` 可能新增設定項；`config/` 目錄裡的設定檔與 Logo 不會被覆蓋。若新版範例檔（`deploy/inspectflow.toml.example`）有新增欄位，另存比較後再決定是否加入（新增的選填欄位不影響舊設定檔）。

> **v0.8.0 必須改走 5.1 的複本升級與一次性 migrate，不能使用下面直接 `up` 的通用流程。**

> **v0.7.6 不適用下面這組通用升級步驟**（它在 `down` 後直接 `up`，而權限轉換必須在 `up` 之前完成）；升到 v0.7.6 請改走 [權限切換](permission-cutover.md) 第 5 節。

接著依備份 → `down` → 改 tag → `pull` → `up -d` → healthy 的順序，將 `.env` 中 `INSPECTFLOW_IMAGE_TAG` 改為目標版本，並從新 image 的來源 tag/SHA 下載新版 `compose.yaml` 與 `deploy/.env.example`。先另存舊 compose 設定，再用新版 compose；逐項將 `.env.example` 的新增設定合入自己的 `.env`，**不得覆蓋自己的 `.env`**：

```sh
( set -eu
  SOURCE_REF=v0.6.0 # 改成新 image 的來源 tag 或完整 SHA
  SOURCE="https://raw.githubusercontent.com/speko-tw/inspect-flow/$SOURCE_REF"
  curl -fL "$SOURCE/compose.yaml" -o compose.yaml
  curl -fL "$SOURCE/deploy/.env.example" -o .env.example
)
```

下載每一個中間版本與目標版的 Release `release.json`，依版本先後逐份檢查 `version`、`alembic.previous_head`、`alembic.head`、migration 宣告、`tables.new`、`tables.removed` 與 `tables.may_change_rows`。目前資料庫 revision 必須符合第一份檔案的 `previous_head`，每份 `head` 必須接到下一版的 `previous_head`；不連續、缺檔或無法解釋的資料筆數變動都要停止升級並先釐清。保存這些 JSON 與比對紀錄，不要跳版。

```sh
for FILE in release-v0.7.5.json release-v0.7.6.json release-target.json; do
  jq '{version, alembic, tables}' "$FILE"
done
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
  docker compose exec -T app \
    python -m app.cli.integrity_report
)
```

第二步是部署前檢查，放在 `down` 之前：設定有錯時指令會在這裡中止，服務還在跑，不會因為設定檔問題而停機。檢查用的是剛 `pull` 下來的新 image，所以也能抓到新版對舊設定的不相容。結束碼依 `.env` 而定：`INSPECTFLOW_DEPLOYMENT_CONFIG` 留空時印出「通用模式」並以 0 結束；有值（`.env.example` 預設是 `/config/inspectflow.toml`）但檔案不存在時，會印出「找不到設定檔」並以 1 結束。**不打算使用設定檔的既有安裝**，請把 `.env` 的 `INSPECTFLOW_DEPLOYMENT_CONFIG` 留空，或先建立 `config/inspectflow.toml`，否則這一步會失敗。啟動後必須先執行 `integrity_report`（有 `[警告]` 要逐項看，與升級前相同即可；錯誤才停下）；再用隔離環境的 DEMO 帳號登入，開啟代表性照片並下載一份已核發報告，確認實體檔案可讀。這些登入與資料寫入驗收只在隔離區執行，正式機依 PDP-R35 只做免登入檢查。

`migration` 失敗先看 `docker compose logs migrate`。不得只把 tag 改回舊版再啟動，也不得讓舊版連到已升級的資料庫。先在同一部署目錄載入純函式並驗證本次 4.2 SAVE，再停止目前專案；**不要加 `-v`**，並確認 app 已不在執行中。接著才按 4.5 原文選 `upgrade-return`，把升級前備份 check-only 並完整還原到全新的 target；原已升級的資料 volume 保持不動且離線。還原成功後，重新 source 4.5 純函式檔、載入本次 SAVE 與 restore state，並用 `restore_saved_deployment_files` 還原 `.env`、Compose、`config/` 與代理設定。保留新 target，使用 SAVE 的完整 image reference 固定 app、migrate、initialize；核對三服務 digest 與新 target mounts 後才啟動。此流程恢復的是新 target 上的升級前資料，不是切回舊 named volume：

```bash
(
  set -euo pipefail
  unset COMPOSE_FILE INSPECTFLOW_IMAGE_TAG INSPECTFLOW_RESTORE_TARGET
  source ./restore-functions.sh
  load_upgrade_save
  normal down              # 不加 -v；保留升級複本及 named volume
  test -z "$(normal ps -q app)"
)
```

```bash
(
  set -euo pipefail
  source ./restore-functions.sh
  load_upgrade_save
  restore_saved_deployment_files
  write_saved_image_override compose.rollback-image.yaml
  persist_restore_compose_files \
    compose.restore-layout.yaml compose.rollback-image.yaml
  unset COMPOSE_FILE INSPECTFLOW_IMAGE_TAG
  IMAGE_SET="$(normal config --images | sort -u)"
  test "$IMAGE_SET" = "$SAVED_IMAGE_REF"
  CONFIG_JSON="$(normal config --format json)"
  for service in app migrate initialize; do
    DATA_SOURCE="$(printf '%s\n' "$CONFIG_JSON" | jq -er \
      --arg service "$service" \
      '.services[$service].volumes[]? |
       select(.target == "/data") | .source')"
    test "$DATA_SOURCE" = "$INSPECTFLOW_RESTORE_TARGET/data"
  done
  UPLOAD_SOURCE="$(printf '%s\n' "$CONFIG_JSON" | jq -er \
    '.services.app.volumes[]? |
     select(.target == "/uploads") | .source')"
  test "$UPLOAD_SOURCE" = "$INSPECTFLOW_RESTORE_TARGET/uploads"
  normal up -d --wait --wait-timeout 120
  normal exec -T app python -c \
    'from urllib.request import urlopen; r=urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10); assert r.status == 200'
  normal exec -T app python -m app.cli.integrity_report --json \
    > rollback.json
)
```

以下 5.1 第 8 步只適用於 `upgrade-copy`：原資料夾全程未改動，因此可切回原部署；一般升級則必須維持剛才 4.5 建立的新 target。

### 5.1 以資料複本升級（可直接切回舊站）

升級風險較高時（跨多版、migration 多），不在舊資料上升級，改在**複本**上升級。舊資料全程不動，驗收沒過就切回，不必還原。複本用 4.5 的還原指令建立，每個檔案都經雜湊驗證。先在部署目錄開專用 Bash 維護 shell，source 4.5 的純函式檔；依下列 1、2 完成停機備份與 baseline，再執行 4.5 `upgrade-copy` selection。selection 成功後才有 restore state；之後若重開 shell，重新 source 函式檔、4.5 輸出的 state 檔，並重新載入經驗證的 4.2 SAVE。`load_upgrade_save` 會從 SAVE 重設 `INSPECTFLOW_RESTORE_BACKUPS`。**`normal` 才會連到新資料夾，升級期間不要裸用 `docker compose`。**

`upgrade-copy` 一律使用本次目標新版 image 的完整 digest，填入 `INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF`；先 `docker pull`，再用 `docker image inspect --format '{{index .RepoDigests 0}}'` 取得 digest。即使新舊 image 的版本字串相同，只要 digest 不同，4.5 也會明確使用 `--allow-upgrade`。來源早於 v0.8.0、備份 image 沒有 restore CLI 時，同樣使用此目標新版工具；還原後資料仍是舊版，由第 5 步的 `migrate` 升級。若驗收失敗且舊資料夾仍保留，切回舊資料夾（第 8 步）。若舊資料夾已不存在，使用新版 image 工具依 4.5 還原升級前備份，再以備份當時的舊版 image 啟動；不要對資料庫執行 `alembic downgrade`。

複本和舊資料各佔一份磁碟，空間依本節上方的估算表再加一份。

1. **確認工作可停並完成 4.2 備份。** 服務仍在跑時先查詢產生中的報告，結果必須為 0；否則等它結束再查。只有查詢為 0 才照 4.2 完成停站、`--keep-forever` 備份並保存 `.env`、Compose、設定與代理檔。若本次 4.2 已完整完成且站台維持停機，可直接接第 2 步，不要再做第二份停機備份。

   ```bash
   (
     set -euo pipefail
     RUNNING="$(docker compose exec -T app python -c \
       "import sqlite3; c=sqlite3.connect('file:/data/inspectflow.db?mode=ro', uri=True); print(c.execute(\"select count(*) from report_generation_attempts where status = 'RUNNING'\").fetchone()[0])")"
     test "$RUNNING" = 0 || {
       echo '仍有報告正在產生，保持服務運作並稍後重查' >&2; exit 1;
     }
   )
   ```

2. **讀取本次 SAVE 並取得停機 baseline。** 4.2 備份已成功且站台已停機後，依序驗證 SAVE、同步 `image-ref.txt`，再取完整性報告。不要使用其他工作或舊升級的 SAVE：

   ```bash
   source ./restore-functions.sh
   load_upgrade_save
   sync_image_ref
   (
     set -euo pipefail
     IMAGE_OVERRIDE="$(mktemp "$PWD/.baseline-image.XXXXXXXX")"
     trap 'rm -f "$IMAGE_OVERRIDE"' EXIT
     printf 'services:\n  app:\n    image: %s\n' "$SAVED_IMAGE_REF" \
       > "$IMAGE_OVERRIDE"
     saved_original -f "$IMAGE_OVERRIDE" run --rm --no-deps -T app \
       python -m app.cli.integrity_report --json > baseline.json
   )
   ```

3. **固定目標 image 並複製到新資料夾。** 先用下列互動輸入在同一 Bash 維護 shell 設定 `INSPECTFLOW_UPGRADE_TARGET_IMAGE`，取得完整 RepoDigest 並匯出；然後執行 4.5 原文 selection，選 `upgrade-copy`，依序 check-only、`--confirm`。不得選 `upgrade-return`。原 named volume 或舊資料夾完全不動。來源版本不影響工具選擇：`upgrade-copy` 一律用目標新版完整 digest，4.5 依備份與工具 digest 決定 `--allow-upgrade`。

   ```bash
   set -euo pipefail
   read -r -p '目標新版 image tag: ' INSPECTFLOW_UPGRADE_TARGET_IMAGE
   test -n "$INSPECTFLOW_UPGRADE_TARGET_IMAGE"
   export INSPECTFLOW_UPGRADE_TARGET_IMAGE
   docker pull "$INSPECTFLOW_UPGRADE_TARGET_IMAGE"
   INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF="$(docker image inspect \
     "$INSPECTFLOW_UPGRADE_TARGET_IMAGE" --format '{{index .RepoDigests 0}}')"
   printf '%s\n' "$INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF" | \
     grep -Eq '^.+@sha256:[0-9a-f]{64}$'
   export INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF
   ```

   接著 source 4.5 functions，執行原文 `select-restore.sh`，選 `upgrade-copy`。若來源早於 v0.8.0、備份 image 沒有 restore CLI，4.5 會以該目標新版工具並加 `--allow-upgrade`；還原後資料仍是舊版，由第 5 步的 `migrate` 升級。選擇、target 權限準備與 restore 都必須照 4.5 原文完成，先不要啟動服務。
4. **權限轉換（來源版本早於 v0.7.6 才需要）。** 在這份複本上先完成 [權限切換](permission-cutover.md)，再往下；不要在舊資料上做，也不要略過。
5. **在新資料夾升級。** 先從目標新版 tag/SHA 下載 `compose.yaml` 與 `deploy/.env.example`，將舊 compose 留在第 2 步的 `SAVE`，再把新版 compose 放進複本。逐項比對 `.env.example`，只把新增設定合入自己的 `.env`，不得覆蓋；以 `normal config --quiet` 驗證設定有效，再只列出 app 內這五個設定的鍵名（不輸出 `.env` 值），確認它們都有出現：

   ```sh
   SUPPORT_KEYS="$(normal config --format json | jq -r \
     '.services.app.environment // {} | keys[] | select(startswith("INSPECTFLOW_SUPPORT_"))' | sort)"
   printf '%s\n' "$SUPPORT_KEYS"
   test "$(printf '%s\n' "$SUPPORT_KEYS" | wc -l)" -eq 5
   ```

   Compose 把 image tag 拼在固定 registry 前綴上，不能用 tag 欄位表示其他 registry 的完整 digest。先建立只含三個服務 full reference 的 image override：

   ```bash
   (
     set -euo pipefail
     IMAGE_OVERRIDE=compose.upgrade-image.yaml
     {
       printf 'services:\n'
       for service in app migrate initialize; do
         printf '  %s:\n    image: %s\n' \
           "$service" "$INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF"
       done
     } > "$IMAGE_OVERRIDE"
     chmod 600 "$IMAGE_OVERRIDE"
     source ./restore-functions.sh
     load_upgrade_save
     persist_restore_compose_files \
       compose.restore-layout.yaml compose.upgrade-image.yaml
   )
   ```

   這一步會更新 `.env` 的 `COMPOSE_FILE`：依序保留原 Compose 檔，再載入 `compose.restore-layout.yaml` 和 `compose.upgrade-image.yaml`；更新既有欄位，不重複新增。`INSPECTFLOW_IMAGE_TAG` 保留原設定，完整 digest 由 override 指定。從這一步起 `normal` 指向新複本，但服務仍在維護狀態；若檢查或 migrate 失敗，依第 8 步以 SAVE 回復。若重開 shell，source 4.5 functions 與 state。

   ```bash
   (
     set -euo pipefail
     unset COMPOSE_FILE
     RESTORE_MARKER_STATE="$(restore_marker_state)"
     test "$RESTORE_MARKER_STATE" = absent || {
       echo 'target 有未完成的還原標記，不能啟動' >&2; exit 1;
     }
     # 確認 image 與三個服務的 /data、/uploads 來源都指向本次選定值。
     IMAGE_SET="$(normal config --format json | jq -er \
       '[.services.app.image, .services.migrate.image,
         .services.initialize.image] | unique |
        if length == 1 then .[0] else error("image 不一致") end')"
     test "$IMAGE_SET" = "$INSPECTFLOW_UPGRADE_TARGET_IMAGE_REF"
     CONFIG_JSON="$(normal config --format json)"
     for service in app migrate initialize; do
       DATA_SOURCE="$(printf '%s\n' "$CONFIG_JSON" | jq -er \
         --arg service "$service" \
         '.services[$service].volumes[]? |
          select(.target == "/data") | .source')"
       test "$DATA_SOURCE" = "$INSPECTFLOW_RESTORE_TARGET/data"
     done
     UPLOAD_SOURCE="$(printf '%s\n' "$CONFIG_JSON" | jq -er \
       '.services.app.volumes[]? |
        select(.target == "/uploads") | .source')"
     test "$UPLOAD_SOURCE" = "$INSPECTFLOW_RESTORE_TARGET/uploads"
     normal pull
     normal run --rm --no-deps app python -m app.cli.validate_deployment_config
   )
   ```

   `normal config --format json` 必須證明 app、migrate、initialize 都載入目標 full reference，且三服務的 `/data` 指向新 target；app 的 `/uploads` 也必須指向新 target。`migrate` 只會動到複本。務必先看上面列出的來源路徑，若出現舊的 named volume 名稱就停下，不要繼續。若 migrate 被保護閘門擋下，**不要照錯誤訊息重跑**；停在目前 revision，依本節流程在資料複本上檢查，不要在舊資料夾貼指令。

   **從 v0.7.7 以前升到 v0.8.0 時**，確認第 2、3 步的完整備份與新資料夾均已驗證，才單獨執行下列破壞性轉換；清空範圍見第 5 節警告。旗標**只傳給這一次的 migrate 容器**，不得寫入 `.env`、`compose.yaml` 或匯出成常駐環境變數：

   ```sh
   normal run --rm --no-deps -T -e INSPECTFLOW_ALLOW_DOMAIN_RESET=1 migrate
   ```

   必須確認上一個指令成功（結束碼 0），失敗就停下查明原因，不可接著啟動。**先不要 `up`**，在服務尚未啟動時取轉換後報告：

   ```sh
   normal run --rm --no-deps -T app \
     python -m app.cli.integrity_report --json > migrated.json
   ```

   升級操作應只連到新 target。再用 4.2 保存的原 image 對原 named volume 做唯讀完整性回讀，確認 SQL、照片參照與上傳檔數量／位元組仍與備份後基準相同；這同時驗證舊資料沒有被候選站改寫：

   ```bash
   (
     set -euo pipefail
     SAVED_IMAGE_REF="$(saved_read "$SAVE/upgrade-image-ref")"
     ORIGINAL_IMAGE_OVERRIDE="$INSPECTFLOW_RESTORE_TEMP/original-image.yaml"
     READ_ONLY_OVERRIDE="$INSPECTFLOW_RESTORE_TEMP/original-readonly.yaml"
     {
       printf 'services:\n'
       for service in app migrate initialize; do
         printf '  %s:\n    image: %s\n' "$service" "$SAVED_IMAGE_REF"
       done
     } > "$ORIGINAL_IMAGE_OVERRIDE"
     chmod 600 "$ORIGINAL_IMAGE_OVERRIDE"
     SAVED_CONFIG="$(saved_original -f "$ORIGINAL_IMAGE_OVERRIDE" \
       config --format json)"
     printf '%s\n' "$SAVED_CONFIG" | jq -e \
       --arg target "$INSPECTFLOW_RESTORE_TARGET" \
       --arg image "$SAVED_IMAGE_REF" '
       [.services.app.volumes[]? |
         select(.target == "/data" or .target == "/uploads")]
         as $mounts |
       if ([ $mounts[].target ] | sort) != ["/data", "/uploads"] then
         error("原站資料掛載不完整")
       elif any($mounts[]; .source == ($target + "/data") or
         .source == ($target + "/uploads")) then
         error("原站設定已指向新 target")
       else
         {services: {app: {image: $image,
           volumes: [$mounts[] | {type, source, target, read_only: true}]}}}
       end' > "$READ_ONLY_OVERRIDE"
     chmod 600 "$READ_ONLY_OVERRIDE"
     READ_ONLY_CONFIG="$(saved_original -f "$ORIGINAL_IMAGE_OVERRIDE" \
       -f "$READ_ONLY_OVERRIDE" config --format json)"
     for target in /data /uploads; do
       EXPECTED_SOURCE="$(printf '%s\n' "$SAVED_CONFIG" | jq -er \
         --arg target "$target" \
         '.services.app.volumes[]? |
          select(.target == $target) | .source')"
       ACTUAL_MOUNT="$(printf '%s\n' "$READ_ONLY_CONFIG" | jq -er \
         --arg target "$target" \
         '.services.app.volumes[]? | select(.target == $target) |
          "\(.source)|\(.read_only)"')"
       test "$ACTUAL_MOUNT" = "$EXPECTED_SOURCE|true"
     done
     saved_original -f "$ORIGINAL_IMAGE_OVERRIDE" \
       -f "$READ_ONLY_OVERRIDE" run --rm --no-deps -T app \
       python -m app.cli.integrity_report --json \
       > original-named-after-migrate.json
     KEEP='{alembic: .alembic.revisions, tables, photos, files: .uploads.file_count, bytes: .uploads.total_bytes}'
     diff <(jq -S "$KEEP" baseline.json) \
       <(jq -S "$KEEP" original-named-after-migrate.json)
   )
   ```

   依第 6 步核對 `migrated.json` 的筆數與原上傳檔清單／雜湊；完成後才啟動。其他版本依各版 migration 說明，不要沿用這個重設旗標。

   ```sh
   normal up -d --wait --wait-timeout 120
   normal ps -a
   ```
6. **核對筆數。** 與第 2 步的基準比對（警告如孤兒檔要看、但不擋，所以不加 `--strict`）：

   ```sh
   normal exec -T app python -m app.cli.integrity_report --json > after-startup.json
   KEEP='{alembic: .alembic.revisions, tables, photos, files: .uploads.file_count, bytes: .uploads.total_bytes}'
   diff <(jq -S "$KEEP" baseline.json) <(jq -S "$KEEP" after-startup.json) || true   # 有差異是預期的；不加 || true 維護 shell 會結束
   ```

   差異只能是該版 `release.json` 的 `tables.may_change_rows`、`tables.new`、`tables.removed` 與新的 revision 所解釋的項目。一般升級的照片數與位元組要相同；**v0.8.0 的領域重設改依下列規則逐項核對**，不可把照片紀錄歸零當成遺失實體檔，也不能只看總筆數相同就放行：

   | 核對項目 | v0.8.0 預期差異 |
   |---|---|
   | 保留的主檔 | 公司、人員、專案、成員、檢查表與樣板的既有資料保留；新增欄位依 migration 回填，不代表所有欄位都逐字不變 |
   | 專案位置 | 每個專案（含結案、封存）新增一筆內建「跨區／整棟」位置；已有內建位置時不重複新增。原同名一般位置保留並改名，不能少一筆舊位置 |
   | 操作紀錄 | 既有紀錄保留；每個因同名而改名的位置多一筆操作紀錄，不能一律要求筆數不變 |
   | 報告編號高水位 | 舊系列編號先合併到高水位，再清空系列；可能新增編號範圍，每個既有範圍的高水位不得降低，避免重用舊編號 |
   | 查驗與報告 | 第 5 節列出的領域紀錄歸零；舊排程及舊追蹤表移除，新領域表為空，不能把舊結果當作已轉換成功 |
   | 照片與上傳檔 | 照片紀錄／版本／連結歸零，**原實體檔保留**。在 migration 完成、服務尚未啟動時，比對 `migrated.json` 與基準的上傳檔總數、位元組及原檔清單／雜湊，應一致 |
   | 服務啟動後 | `support_gate` 由 MailWorker 啟動後第一輪清理建立，預期 1 列；內建報告樣板初始化在內建樣板加 1 筆版本紀錄（`report_template_versions` 恰好 +1，既有版本與內容雜湊保留；新版會啟用，管理者自選過版本時只登記、不啟用）與 1 個 DOCX 檔，`report_templates` 通常不變（升級前內建樣板從未登錄成功才會另增 1 份）。須與啟動前的 `migrated.json` 分開核對，逐筆確認新增來源；原檔雜湊仍須一致，不能用新增檔案抵銷原檔遺失 |

   照片紀錄清空後，完整性檢查的**孤兒檔警告是預期的**；保留警告與檔案，這個階段不要清理，也不要加 `--strict` 把預期警告當成失敗。其他缺檔、雜湊或筆數異常仍須查明，不可一概忽略。

   核對項目多，換站當天由執行升級的人用另備的核對工具。再於隔離環境用 DEMO 帳號驗收：一般升級可開既有照片、下載報告；v0.8.0 重設後改為建立 DEMO 查驗單、上傳 DEMO 照片、產生及下載 DEMO 報告，既有清空資料不應出現在新版。登入會新增 `auth_sessions` 與 `audit_logs`，屬正常變動。驗收完成後重新取 `after.json`，再核對差異；不能沿用驗收前快照：

   ```sh
   normal exec -T app python -m app.cli.integrity_report --json > after.json
   ```

   正式資料依 PDP-R35 只做免登入檢查。任一項不符就停在這裡，改走第 8 步。
7. **開放前確認持久設定。** 第 5 步已把新 target、layout 與完整 image digest 寫入 `.env`；`INSPECTFLOW_IMAGE_TAG` 保留原設定。開一個新的 shell（不帶舊匯出變數），驗證三服務 image 與掛載都指向本次複本；任一檢查失敗就停止：

   ```bash
   set -euo pipefail
   unset INSPECTFLOW_IMAGE_TAG INSPECTFLOW_RESTORE_TARGET COMPOSE_FILE
   IMAGE_SET="$(docker compose config --images | sort -u)"
   CONFIG_IMAGE_SET="$(docker compose config --format json | jq -er \
     '[.services.app.image, .services.migrate.image, .services.initialize.image]
      | unique | if length == 1 then .[0] else error("image 不一致") end')"
   test "$IMAGE_SET" = "$CONFIG_IMAGE_SET"
   printf '%s\n' "$IMAGE_SET" | grep -Eq '^.+@sha256:[0-9a-f]{64}$'
   TARGET_DIR="$(sed -n 's/^INSPECTFLOW_RESTORE_TARGET=//p' .env | tail -n 1)"
   test -n "$TARGET_DIR"
   CONFIG_JSON="$(docker compose config --format json)"
   for service in app migrate initialize; do
     DATA_SOURCE="$(printf '%s\n' "$CONFIG_JSON" | jq -er --arg service "$service" \
       '.services[$service].volumes[]? | select(.target == "/data") | .source')"
     test "$DATA_SOURCE" = "$TARGET_DIR/data"
   done
   UPLOAD_SOURCE="$(printf '%s\n' "$CONFIG_JSON" | jq -er \
     '.services.app.volumes[]? | select(.target == "/uploads") | .source')"
   test "$UPLOAD_SOURCE" = "$TARGET_DIR/uploads"
   APP_CONTAINER="$(docker compose ps -q app)"
   test -n "$APP_CONTAINER"
   test "$(docker inspect "$APP_CONTAINER" --format \
     '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}')" = "$TARGET_DIR/data"
   test "$(docker inspect "$APP_CONTAINER" --format \
     '{{range .Mounts}}{{if eq .Destination "/uploads"}}{{.Source}}{{end}}{{end}}')" = "$TARGET_DIR/uploads"
   ```

   **每日備份的來源要一起確認**：排程腳本在部署目錄裡用 `docker compose exec` 備份容器內的 `/data`、`/uploads`，來源由 Compose 的掛載決定。切換後立刻驗證：

    ```bash
    (
      set -euo pipefail
      docker inspect "$(docker compose ps -q app)" \
        --format '{{range .Mounts}}{{.Destination}} <- {{.Source}}{{"\n"}}{{end}}' \
        | grep -E '^/(data|uploads) '       # 來源必須是新資料夾
      ./online-backup.sh --keep 14
      BACKUPS="$(docker compose exec -T app sh -c \
        'ls -1td /backups/inspectflow-backup-*')"
      LATEST="${BACKUPS%%$'\n'*}"
      test -n "$LATEST"
      docker compose exec -T app python -m app.cli.integrity_report \
        --backup "$LATEST"
    )
    ```

    `integrity_report --backup` 須通過，且該備份 manifest 的各表筆數等於 `after.json`。腳本會從自身所在目錄執行；若改了部署目錄，crontab 的腳本絕對路徑也要同步調整。
8. **切回舊站。** `upgrade-copy` 原資料夾與舊 volume 從頭到尾沒被改動，所以不需要還原。用 4.5 輸出的專用暫存路徑與 4.2 SAVE pointer path 做以下兩個操作輸入；重開 shell 時也照此重新設定：

   ```bash
   export INSPECTFLOW_RESTORE_TEMP='/4.5 輸出的專用暫存路徑'
   export INSPECTFLOW_UPGRADE_SAVE_PATH_FILE='/4.2 SAVE pointer 路徑'
   ```

   下列區塊會在部署目錄產生私有的 `rollback-step8.sh`，把兩個路徑寫進檔案，並以子 shell 執行，錯誤不會關閉互動 shell。失敗提示會列出階段與可直接照抄的重入命令；先修正錯誤，再執行該命令：

   ```bash
   (
     set -euo pipefail
     umask 077
     : "${INSPECTFLOW_RESTORE_TEMP:?先設定 4.5 暫存路徑}"
     : "${INSPECTFLOW_UPGRADE_SAVE_PATH_FILE:?先設定 4.2 SAVE pointer 路徑}"
     STEP8_STATE_FILE="$INSPECTFLOW_RESTORE_TEMP/restore-selection.env"
     STEP8_SAVE_POINTER="$INSPECTFLOW_UPGRADE_SAVE_PATH_FILE"
     test -f "$STEP8_STATE_FILE"
     STEP8_SCRIPT="$PWD/rollback-step8.sh"
     {
       printf '%s\n' '#!/bin/bash'
       printf 'STEP8_STATE_FILE=%q\n' "$STEP8_STATE_FILE"
       printf 'STEP8_SAVE_POINTER=%q\n' "$STEP8_SAVE_POINTER"
       cat <<'STEP8'
   set -euo pipefail
   if [ ! -r ./restore-functions.sh ]; then
     printf '純函式檔 ./restore-functions.sh 不存在或不可讀；尚未開始停止站台。\n' >&2
     docker compose ps -a >&2 || true
     printf '依 §4.5 重新抽取並保存整份 restore-functions.sh，再執行 bash ./rollback-step8.sh。\n' >&2
     exit 2
   fi
   if [ ! -r "$STEP8_STATE_FILE" ]; then
     printf '4.5 state 檔不存在或不可讀：%s；尚未開始停止站台。\n' "$STEP8_STATE_FILE" >&2
     docker compose ps -a >&2 || true
     printf '先核對 4.5 輸出的專用暫存路徑與原選擇。不要改選 upgrade-return，也不要刪除現有 target。若 state 確實遺失，依 §4.5 以同一份備份重做 upgrade-copy 的 check-only 與確認，使用新輸出的 state/temp 路徑，再重新產生此執行器。\n' >&2
     exit 2
   fi
   source ./restore-functions.sh
   source "$STEP8_STATE_FILE"
   export INSPECTFLOW_UPGRADE_SAVE_PATH_FILE="$STEP8_SAVE_POINTER"
   rollback_saved_site() (
     set -euo pipefail
     local step8_stage='讀取 4.2 SAVE'
     step8_failure() {
       local status=$?
       local site_state='站台狀態尚未確認'
       trap - ERR
       case "$step8_stage" in
         '讀取 4.2 SAVE')
           site_state='尚未開始停止；SAVE 載入失敗，請執行 docker compose ps -a 查目前容器狀態'
           if ! docker compose ps -a >&2; then
             printf '狀態查詢未成功；請手動執行 docker compose ps -a。\n' >&2
           fi
           ;;
         '以 SAVE Compose 停止目前站台')
           site_state='停止命令未確認完成；請看下方 Compose ps -a 結果'
           if ! saved_original ps -a >&2; then
             printf 'SAVE Compose 狀態查詢失敗；請手動執行 docker compose ps -a。\n' >&2
           fi
           ;;
         '還原部署檔與設定'|'核對 SAVE digest')
           site_state='停止命令已成功，站台已停止'
           ;;
         '啟動 SAVE 站台並等待健康檢查')
           site_state='已送出啟動，健康檢查尚未完成；請看下方 Compose ps -a 結果'
           if ! rollback ps -a >&2; then
             printf 'SAVE Compose 狀態查詢失敗；請手動執行 docker compose ps -a。\n' >&2
           fi
           ;;
         '驗證 API 與資料完整性')
           site_state='啟動命令已完成，但 API 或資料驗證未通過；服務可能仍在執行，請看下方 Compose ps -a 結果'
           if ! rollback ps -a >&2; then
             printf 'SAVE Compose 狀態查詢失敗；請手動執行 docker compose ps -a。\n' >&2
           fi
           ;;
       esac
       printf '第 8 步在「%s」失敗（exit %s）；%s。修正原因後可照抄重入：bash ./rollback-step8.sh\n' \
         "$step8_stage" "$status" "$site_state" >&2
       exit "$status"
     }
     trap step8_failure ERR
     load_upgrade_save
     step8_stage='以 SAVE Compose 停止目前站台'
     saved_original down             # 不加 -v
     step8_stage='還原部署檔與設定'
     restore_saved_deployment_files
     ROLLBACK_OVERRIDE="$INSPECTFLOW_RESTORE_TEMP/original-image.yaml"
     write_saved_image_override "$ROLLBACK_OVERRIDE"
     unset COMPOSE_FILE INSPECTFLOW_RESTORE_TARGET INSPECTFLOW_IMAGE_TAG
     rollback() { original -f "$ROLLBACK_OVERRIDE" "$@"; }
     step8_stage='核對 SAVE digest'
     EXPECTED_ROLLBACK_IMAGE="$SAVED_IMAGE_REF"
     ROLLBACK_IMAGES="$(rollback config --images | sort -u)"
     if [ "$ROLLBACK_IMAGES" != "$EXPECTED_ROLLBACK_IMAGE" ]; then
       echo 'Compose 未鎖定 app/migrate/initialize 到 SAVE digest' >&2
       false
     fi
     step8_stage='啟動 SAVE 站台並等待健康檢查'
     rollback up -d --wait --wait-timeout 120
     step8_stage='驗證 API 與資料完整性'
     rollback exec -T app python -c \
       'from urllib.request import urlopen; r=urlopen("http://127.0.0.1:8000/api/v1/version", timeout=10); assert r.status == 200'
     rollback exec -T app python -m app.cli.integrity_report --json > back.json
     KEEP='{alembic: .alembic.revisions, tables, photos, files: .uploads.file_count, bytes: .uploads.total_bytes}'
     diff <(jq -S "$KEEP" baseline.json) <(jq -S "$KEEP" back.json)
     trap - ERR
   )
   rollback_saved_site
   STEP8
     } > "$STEP8_SCRIPT"
     chmod 700 "$STEP8_SCRIPT"
     if bash ./rollback-step8.sh; then
       printf '已恢復 SAVE 站台並通過 API 與資料比對。\n'
     else
       status=$?
       printf '第 8 步執行器 exit %s。若上方沒有階段失敗訊息，錯誤發生在載入函式或 restore state 之前。\n' "$status" >&2
       printf '先在部署目錄執行 docker compose ps -a 查站台狀態。\n' >&2
       printf '核對函式檔 %s 與 state 檔 %s。若函式檔缺失，依 §4.5 重新抽取；若 state 遺失，依 §4.5 以同一份備份重做 upgrade-copy 的 check-only 與確認，不要改選 upgrade-return 或刪除現有 target。\n' \
         "$PWD/restore-functions.sh" "$STEP8_STATE_FILE" >&2
       if [ -r "$STEP8_STATE_FILE" ]; then
         printf '修正後可照抄重入：bash ./rollback-step8.sh\n' >&2
       else
         printf 'state 路徑更換後，重新設定 INSPECTFLOW_RESTORE_TEMP 與 INSPECTFLOW_UPGRADE_SAVE_PATH_FILE，再執行本區產生新的 rollback-step8.sh。\n' >&2
       fi
       exit "$status"
     fi
   )
   ```

   `.env` 還原後舊站會用舊的 image tag 與舊資料；新站期間寫入的資料不會回到舊站，要保留就先在新站備份另存。舊資料保留到負責人確認穩定後才清理，不自行刪除。

## 6. 排錯

- 空白頁或資源 404：檢查 `INSPECTFLOW_BASE_PATH` 與 Nginx location／前綴剝除設定是否一致。
- port 衝突：改 `.env` 主機 port，Nginx upstream 一起調整。
- app 一直重啟：`docker compose logs app`；檢查調校值是否為正整數。
- migration 失敗：`docker compose logs migrate`，依前節還原。
- 初始化失敗：`docker compose logs initialize`；檢查資料目錄寫入權限。
- 登入頁沒有使用單位名稱或 Logo、支援頁沒有窗口：先看 `docker compose logs app` 的「部署設定檔」ERROR 行，再執行部署前檢查；最常見的是 `INSPECTFLOW_CONFIG_DIR` 打錯路徑、檔案權限不是 644、Logo 檔名大小寫不符、文字沒加雙引號。
- 健康檢查：`docker compose ps -a`；容器內 HTTP healthcheck 不依賴 Nginx 憑證。
- Compose 已設定每份 log 上限 10 MiB、保留 3 份；設定碼 logs 可能輪替，使用上述救援指令。
- 代理 IP：登入鎖定仍以帳號為準；認證應用日誌的 `source_ip` 沿用 Uvicorn 依 `INSPECTFLOW_FORWARDED_ALLOW_IPS` 解析的來源，不自行相信標頭。稽核資料庫事件不新增來源 IP。Nginx 覆寫 X-Forwarded-For，避免信任用戶端偽造的值。

### 查看應用日誌

執行 `docker compose logs --since 24h app`，或用 `docker compose logs -f app` 持續查看。`app` 家族以 INFO 為門檻輸出到 stdout，每行 JSON 包含 `timestamp`（UTC）、`level`、`logger`、`message`。認證事件另含 `event`、`user_id`、`reason`、`source_ip`；不存在的帳號或未知 IP 為 null，不記登入輸入、密碼、Cookie 或 token。`auth.login_failed` 的 `reason=locked` 表示鎖定期間被拒絕。

郵件 worker 每次實際處理郵件記一筆遮罩後結果；排程器只在當日實際排程時記彙總，不記空輪詢。權限轉換提醒維持 WARNING，部署設定與版本只在啟動載入時記錄；不開啟第三方套件 DEBUG。事件輸出不改變資料庫稽核事件目錄。

保存天數由部署端依存取需求與主機容量決定；Compose 現有 10 MiB × 3 份是容量輪替，**不保證保留幾天**。需要固定天數時由部署端日誌收集器設定保存及存取權限。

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


## 郵件設定與測試（PDP-R39～R42）

SMTP 等行為設定只放主機 `.env`（權限 0600），不放公開 TOML。
預設 `INSPECTFLOW_MAIL_MODE=off`，不建立郵件流程、不連 SMTP。
先用 `dry-run` 演練；`on` 才外寄。設定錯誤會阻擋啟動，訊息只指出欄位。

```dotenv
INSPECTFLOW_MAIL_MODE=dry-run
INSPECTFLOW_MAIL_ENVIRONMENT=rehearsal
INSPECTFLOW_MAIL_GENERATION=rehearsal_001
INSPECTFLOW_PUBLIC_BASE_URL=https://inspect.example.test/inspection
INSPECTFLOW_SMTP_HOST=smtp.example.test
INSPECTFLOW_SMTP_PORT=25
INSPECTFLOW_SMTP_TLS_MODE=starttls-required
INSPECTFLOW_SMTP_USERNAME=
INSPECTFLOW_SMTP_PASSWORD=
INSPECTFLOW_SMTP_FROM_ADDRESS=service@example.test
INSPECTFLOW_SMTP_FROM_NAME=InspectFlow 查核系統
INSPECTFLOW_SMTP_REPLY_TO=support@example.test
```

支援來源授權的 port 25 免帳密 relay。帳密須同填或同留空；有帳密時
必須 `starttls-required`。TLS 可為 required／opportunistic／none
（完整值見範例檔）；opportunistic 僅在伺服器未提供 STARTTLS 時可用明文，
若提供則必須驗證憑證，握手失敗不得降級。none 只適用明確允許明文的環境。
寄件名稱為部署端白名單指定，不得自行更改。
公開網址必須 HTTPS，可含子路徑，不可含 userinfo、query 或 fragment。

私有 CA 環境可選填 `INSPECTFLOW_SMTP_CA_FILE=/config/smtp-ca.pem`，
把 CA PEM bundle 放在既有唯讀 `/config` 掛載來源；這是容器內路徑，
啟動時必須可讀且能載入。未設定則使用系統信任庫，設定後仍驗證主機名，
不可用停用 TLS 或略過憑證驗證來替代。CLI 直接在主機執行時改用主機檔案路徑。

CLI 最多等候 60 秒（包括其他 worker 先領走的情況），列印最終狀態；
逾時會列當前狀態與 timeout 並回非零。CLI 回報 `sent` 才代表 SMTP 接受（不保證收件匣最終送達）；`dry-run`
只模擬；失敗或已排程待重試回非零。Admin 可在「設定」的
「郵件測試」輸入單一收件地址；有登入者信箱時預填，可自行修改。
內建 admin 沒有 email，仍可輸入測試收件地址使用，不必修改帳號。按鈕旁的
「已排程」不代表已送達。測試信依負責人確認只寫寄送紀錄、不另寫稽核事件。

`MAIL_MAX_ATTEMPTS` 預設 3（1～10），`MAIL_RETRY_SECONDS` 預設 60
（1～3600），第 n 次失敗等待 `60 × 2^(n-1)` 秒；超過上限標失敗。
`MAIL_MAX_AGE_SECONDS` 預設 900（1～86400），過舊待寄取消；SMTP 已可能
收到或 lease 到期者標 `delivery_unknown` 並停止重試，必須人工判斷。
`SMTP_TIMEOUT_SECONDS` 預設 10（1～60）。Admin 測試依
`MAIL_TEST_INTERVAL_SECONDS`（預設 60，1～86400）的固定時窗限每帳號一封。
另有全系統每固定 UTC 小時 20 封的 Admin API 上限，換帳號／收件地址不增加
全域額度；額滿回 429 與 Retry-After，CLI 不計入此 Admin API 限額。
只記用途、user、收件地址、狀態／嘗試時間及安全錯誤類別，本文不落地；
應用日誌完全遮罩收件地址。不要開啟 SMTP debug log。

### 還原與隔離

演練啟動時必須把固定防護 override 放在最後，避免 `.env` 的正式 on 被帶入：

```bash
docker compose -f compose.yaml -f deploy/compose.mail-dry-run.yaml config
```

接下來的 `run`／`up` 同樣帶這兩個 `-f`。override 固定 dry-run＋rehearsal，
不依賴還原出的 `.env`；示範啟動腳本也固定 dry-run＋demo。

1. 停 app／worker，再還原備份；保持 `MAIL_MODE=dry-run`、
   `MAIL_ENVIRONMENT=rehearsal`，不得讓正式模式先啟動。
2. 用相同 `.env` 及 volume 執行取消指令：
   `docker compose run --rm --no-deps app python -m app mail-reset`。此步會清空問題回報的文字、圖片及重送收據，請確認專用暫存表為空，不能重播還原前回報。
   所有 queued／sending 舊紀錄均取消。
3. 更換 `MAIL_GENERATION`（1～64 英數、底線或連字號；不得重用舊世代），
   例如 `restore_002`。啟動後不同世代或過舊待寄不重播。
4. 以 dry-run 測試無 SMTP 連線。demo／rehearsal／test 的
   `MAIL_ENVIRONMENT` 無論原始模式都強制 dry-run。
5. 只有部署端確認環境及收件來源後，才明確設為 production＋on。
   逾期彙整的當日柵欄見下節；尚未上線的 token 用途須各自實作撤銷，
   不得用本指令聲稱已處理。

### 查驗單逾期彙整信（ADM-R86、PDP-R40～R41）

app 內背景排程在臺灣時間每日指定時刻，為每位有逾期項目的人排一封
跨專案查驗單彙整信，沿用同一個寄送佇列與 worker；`MAIL_MODE=off` 時排程不啟動。

```dotenv
INSPECTFLOW_MAIL_OVERDUE_TIME=08:00
INSPECTFLOW_MAIL_OVERDUE_WEEKDAYS=1,2,3,4,5
```

- `MAIL_OVERDUE_TIME` 為 `HH:MM`（臺灣時間，預設 08:00）；`MAIL_OVERDUE_WEEKDAYS`
  為 1（週一）到 7（週日）的逗號清單，預設週一到週五。非法值阻擋啟動。
  逾期日期與每日彙整一律以 `Asia/Taipei` 判定，不另設時區。
- 每人每個臺灣日期最多一封：以 `purpose + user + 日期` 的資料庫唯一鍵保證，
  重啟、改排程時刻、多個程序同時執行都不會重寄；SMTP 已可能收到但狀態未寫回時
  標 `delivery_unknown`，不自動重試。
- 收件資格在排程與寄前各驗一次：帳號啟用未刪除、仍是該專案經理或被指派人、
  email 已驗證、個人與全站開關允許、當下仍有逾期項目；不符就取消，
  原因類別寫在寄送紀錄的 `error_category`。
- email 驗證由 #1210 提供；在它上線前沒有任何帳號算已驗證，`on` 不會寄出逾期信。
- 全站開關在「設定」由 Admin 操作（預設開啟），不放 `.env`。
- 每個寄送世代**第一次排信時**建立當日柵欄（資料表 `mail_generation_fences`）：
  **當日略過、隔日起才寄**。郵件模式為 off、全站開關關閉、未到寄送時間或非寄送星期時
  都不會建立柵欄，所以不會因為這些情況多略過一天。
- **還原備份後**：照上節第 1～3 步更換 `MAIL_GENERATION`。新世代在還原資料中沒有
  柵欄，第一次排信時會建立並略過當日彙整，因此無法重建「當日是否已寄」時，
  仍保證每人每日最多一封。不要沿用舊世代名稱，否則不會建立柵欄。
- 示範與演練環境強制 dry-run：只寫寄送紀錄（`status=dry-run`）與遮罩日誌，
  不連 SMTP。

### 問題回報郵件（#964）

新用途 `mail.support_report` 只寄固定支援信箱；部署前確認寄件主機單封至少 25 MB、告知文字經負責人確認。預設圖片合計 15 MiB、待寄圖片 150 MiB（單一來源每小時圖片容量為其三分之一）、每 IP 每小時 10 次、全站每天 50 次，另有含失敗與重放的嘗試額度（每 IP 每小時預設 30 次）；可設 `INSPECTFLOW_SUPPORT_IMAGE_BYTES`、`INSPECTFLOW_SUPPORT_PENDING_BYTES`、`INSPECTFLOW_SUPPORT_IP_PER_HOUR`、`INSPECTFLOW_SUPPORT_GLOBAL_PER_DAY`、`INSPECTFLOW_SUPPORT_ATTEMPT_PER_HOUR`，更改圖片上限需同步前端建置設定 `VITE_SUPPORT_IMAGE_BYTES` 與代理容量。代理 32 MB 必須大於請求限制。正式啟用須獨立實寄驗證收件及垃圾信，測試與演練只用替身。

回報附圖存於專用 Storage 目錄：`INSPECTFLOW_SUPPORT_STORAGE_ROOT`，預設 SQLite 資料庫同層的 `support-reports`；PostgreSQL 部署預設 `/data/support-reports`（無 `/data` 時為 `backend/data`），應明確掛載持久卷。請納入持久卷；成功／取消提交後刪檔，回滾刪新檔，啟動、worker 與新回報持全域 gate 補刪孤兒。還原清理也包含此目錄。


問題回報的未寄出文字、回信信箱與代收姓名保存在專用資料表，因此線上資料庫備份也會包含這些內容。備份應依個資存取權限與保存政策保護；執行中的短期清理不會回溯刪除既有備份。附圖位於上述專用目錄；備份與還原須一併處理，還原後先執行 `mail-reset`，避免重新寄送舊回報。
