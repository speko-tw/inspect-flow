# 簡易試用安裝（Docker Compose）

適用 Linux x86_64，使用 SQLite，客戶既有 Nginx 以公司 fullchain 憑證處理 HTTPS。手機經公司 VPN 連線，VPN DNS 必須能解析憑證上的網域。本系統只能透過 HTTPS 使用；容器內仍用 HTTP，由本機 Nginx 轉送。

安裝 [Docker Engine](https://docs.docker.com/engine/install/) 與 **[Docker Compose plugin 2.20.0](https://github.com/docker/compose/releases/tag/v2.20.0) 或更新版本**（本文使用 `up --wait --wait-timeout`；舊版須先升級）。執行者須在 docker 群組，或在本文所有 docker 指令前加 sudo。docker 群組具有主機管理權限。

主機另須有 `jq`、**Python 3.6 或更新版本**（`python3`）、`sha256sum`、`curl` 與 `tar`；部署腳本會在停站前檢查維護所需工具，缺少就停止。以一般維護帳號執行，並具備必要的 sudo 權限。

部署設定檔（含 `.env`、Compose 與 Nginx）可使用符號連結：備份讀取實體內容，還原寫入實體檔並保留連結；斷鏈、迴圈或指向目錄會在停站前拒絕。`config/` 本身必須是實體目錄，不能使用符號連結。`.env` 還原保留既有 owner／group 權限並移除 other 權限，新建才用 600；若移除 other 後維護者將無法讀取，先設定維護群組的讀權限再重跑。

## 1. 取得同版設定

本文之後所有 `v0.X.Y` 都代表本次要安裝或升級的目標穩定版。部署腳本、Compose 與該版資產使用同一個 tag。選定 `v0.X.Y` 後，`compose.yaml`、範例設定與映像都取自該 tag；image tag 是去掉開頭 `v` 的 `0.X.Y`。手動測試建置（例如 `pilot-test`）沒有穩定版 Release 部署腳本資產，不用於本文件的正式升級流程。不得以 `main` 或另一版本的檔案替代缺少的資產。

在專用目錄下載 tag 內的 Compose 與範例設定，再從同一 tag 的 GitHub Release「Assets」下載部署腳本壓縮檔與校驗檔：

```sh
( set -eu
  mkdir -p inspectflow
  cd inspectflow
  SOURCE_REF=v0.X.Y
  SOURCE="https://raw.githubusercontent.com/speko-tw/inspect-flow/$SOURCE_REF"
  curl -fL "$SOURCE/compose.yaml" -o compose.yaml
  curl -fL "$SOURCE/deploy/.env.example" -o .env
  curl -fL "$SOURCE/deploy/nginx/inspectflow-root.conf.example" \
    -o inspectflow.conf
  curl -fL "https://github.com/speko-tw/inspect-flow/releases/download/$SOURCE_REF/deploy-scripts.tar.gz" \
    -o deploy-scripts.tar.gz
  curl -fL "https://github.com/speko-tw/inspect-flow/releases/download/$SOURCE_REF/deploy-scripts.tar.gz.sha256" \
    -o deploy-scripts.tar.gz.sha256
  sha256sum -c deploy-scripts.tar.gz.sha256
  sudo install -d -m 755 "/opt/inspectflow-tools/$SOURCE_REF"
  sudo tar -xzf deploy-scripts.tar.gz \
    -C "/opt/inspectflow-tools/$SOURCE_REF"
)
```

校驗失敗、下載失敗，或該 Release 沒有部署腳本資產時就停止；不可從 `main` 或其他 tag 補檔。解開後的腳本路徑為 `/opt/inspectflow-tools/v0.X.Y/scripts/deploy/`。後續 `--project-dir` 指向實際部署目錄，不是工具目錄。

下載區塊在子 shell 執行；接著切換目前終端的工作目錄：

```sh
cd inspectflow
```

後續指令均在 `inspectflow` 目錄執行。編輯 `.env`：

- `INSPECTFLOW_IMAGE_TAG=pilot-test`：映像標籤，不使用開發用的 `INSPECTFLOW_VERSION`。
- `INSPECTFLOW_HOST_PORT=8080`、`INSPECTFLOW_BIND_ADDRESS=127.0.0.1`：主機 `127.0.0.1:8080` 對應容器 `8000`。Docker 發布的 port 會繞過 ufw，因此建議只綁 loopback。Nginx 在另一台主機時，才綁指定內網位址，並在網路層限制來源。
- `INSPECTFLOW_BASE_PATH=`：根目錄留空；子路徑填 `/inspectflow`，無結尾斜線。只接受英數字、底線、連字號的路徑片段。
- `INSPECTFLOW_ENABLE_API_DOCS=false`：正式環境預設關閉 `/docs`、`/redoc` 與 `/openapi.json`；只有維護時需要時才設為 `true`，並限制存取來源。
- 資料路徑先留空，使用固定具名 volumes `inspectflow-data`、`inspectflow-uploads`。服務執行於容器；主機維護指令仍需上述 Python 3 與 jq。

只支援部署範本列出的調校變數；Compose 明列轉送項目，不整份載入 `.env`。登入驗證採 DB 內的 opaque token hash，不需要 SECRET_KEY。登入 cookie 永遠是 Secure、HttpOnly、SameSite Strict、`__Host-`，無關閉設定。

Compose 以唯讀根檔案系統啟動服務，程式碼由 root 擁有；資料庫與照片仍分別寫入 `/data`、`/uploads`，暫存檔寫入容器重啟即清除的 `/tmp`。這些設定不改變本文件的 Compose 指令或主機路徑。

app 的 `/tmp` tmpfs 上限為 512 MiB：以單檔 30 MiB ×（預設 2 個處理中＋14 個排隊請求）= 480 MiB，另留 32 MiB 給其他暫存作容量估算。multipart 解析先於上傳並行限制，排隊數只是容量預算，並非伺服器保證的入站上限；多用戶、大量並行或調高單檔上限時，管理者須一起評估主機 RAM、調整 tmpfs 並在代理限制流量。tmpfs 按實際使用耗用記憶體；寫滿仍可能回 500，須監看用量並在容量耗盡前減少並行或擴容。migrate／initialize 不接收上傳，資料庫與 migration 重建檔寫入 `/data`，保留各 16 MiB 暫存；大型資料庫升級仍須在備份副本預演並監看空間。

### 複製範例設定檔並填寫（使用單位名稱、Logo、支援窗口）

同一個 image 靠一份設定檔變成特定使用單位的樣貌：登入頁與支援頁的使用單位名稱、環境標籤、Logo 與支援窗口。**不放設定檔也能正常使用**，只是登入頁顯示通用的「InspectFlow 工程查核系統」、支援頁沒有聯絡窗口。

在 `inspectflow` 目錄，從與 image 同一個 Git ref 下載範例（`SOURCE_REF` 與上節相同），存成 `config/inspectflow.toml`：

```sh
( set -eu
  SOURCE_REF=v0.X.Y # 與上節選定 tag 相同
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

將下載的 `inspectflow.conf` 中的網域、port 與公司憑證路徑改成實際值，放到 Nginx 的設定目錄（例如 `/etc/nginx/conf.d/inspectflow.conf`）。`ssl_certificate` 必須包含完整中繼鏈，私鑰權限僅給 Nginx 管理者與程序讀取。同一台主機的兩個站若共用 Nginx，範例中的 `map` 只能宣告一次，各站僅保留自己的 `server` 區塊。依主機管理方式執行：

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

### 升級前先下載並驗證目標版工具（尚未停站）

v0.7.x 既有站第一次升級，也先在實際部署目錄執行本段。將 `v0.X.Y` 換成目標 tag；下載與驗證成功前不要停站。本段只建立工具與待合併設定副本，不會覆蓋原站 Compose 或 `.env`。

```sh
(
  set -eu
  SOURCE_REF='v0.X.Y'
  SOURCE="https://raw.githubusercontent.com/speko-tw/inspect-flow/$SOURCE_REF"
  RELEASE="https://github.com/speko-tw/inspect-flow/releases/download/$SOURCE_REF"
  STAGE="$(mktemp -d ".upgrade-$SOURCE_REF.XXXXXXXX")"
  curl -fL "$SOURCE/compose.yaml" -o "$STAGE/compose.yaml"
  curl -fL "$SOURCE/deploy/.env.example" -o "$STAGE/.env.example"
  curl -fL "$RELEASE/release.json" -o "$STAGE/release.json"
  curl -fL "$RELEASE/deploy-scripts.tar.gz" \
    -o "$STAGE/deploy-scripts.tar.gz"
  curl -fL "$RELEASE/deploy-scripts.tar.gz.sha256" \
    -o "$STAGE/deploy-scripts.tar.gz.sha256"
  (cd "$STAGE" && sha256sum -c deploy-scripts.tar.gz.sha256)
  sudo install -d -m 755 "/opt/inspectflow-tools/$SOURCE_REF"
  sudo tar -xzf "$STAGE/deploy-scripts.tar.gz" \
    -C "/opt/inspectflow-tools/$SOURCE_REF"
  sudo install -m 644 "$STAGE/compose.yaml" "$STAGE/.env.example" \
    "$STAGE/release.json" \
    "/opt/inspectflow-tools/$SOURCE_REF/"
)
```

成功徵象：checksum 顯示 `OK`，工具、目標 Compose、`.env.example` 與 `release.json` 都在 `/opt/inspectflow-tools/v0.X.Y/`。失敗時原站仍在線；修正下載或校驗問題後重跑本段，禁止改用 `main` 或其他 tag 補檔。**此時不要合併目標 Compose，先做 4.2 保存原部署。**

從同一 Release 的 `release.json` 取得 `image.name` 與 `image.digest`，合成完整 image ref（一行）：

```sh
FULL_REF="$(jq -er '.image | select(.name | type == "string") | select(.digest | type == "string") | select(.digest | test("^sha256:[0-9a-f]{64}$")) | .name + "@" + .digest' /opt/inspectflow-tools/v0.X.Y/release.json)"
```

成功時 `FULL_REF` 是 `映像名稱@sha256:完整雜湊`，可帶入 5.1 的命令。此值只取自本次目標 Release；命令失敗或空白時停止，不可用 tag 代替 digest。欄位與發版產生程式 `scripts/generate-release-metadata.py` 的 `image.name`、`image.digest` 相同。

### 4.2 停機備份（升級前專用）

升級前必須先取得帶 manifest 與逐檔 SHA-256 的線上備份，並保存部署設定副本。舊版停機 tar 沒有還原 CLI 要求的 manifest 與逐檔校驗資料，不可用於 4.5。

**執行前**：通知使用者並開維護頁；確認沒有報告產生工作，且目前部署目錄、Nginx 設定來源與線上備份掛載都正確。先設定管理員密碼再停機；若尚未設定，停機會移除原 initialize log，設定碼不能重新顯示，只能由第 3 節重新簽發，舊碼會作廢。命令會自行停站，不要先手動執行 `docker compose down`。

在部署主機執行一行：

```sh
bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/backup-before-upgrade.sh --project-dir /opt/inspectflow
```

Nginx 設定不在預設路徑時，將同一命令改成下列形式；先以 `sudo nginx -T` 查明實際 include，不要猜路徑：

```sh
INSPECTFLOW_NGINX_CONFIG_PATH='/實際路徑/inspectflow.conf' bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/backup-before-upgrade.sh --project-dir /opt/inspectflow
```

若目前沒有 tmux 或 screen，腳本會要求輸入 `continue` 確認 SSH 中斷風險；只有已接受風險時才在同一命令加 `--ack-no-session`。腳本檢查與備份設定、停站、寫入 `-keep` 備份及 SAVE，成功時列出備份名稱與版本，並顯示下一步 `upgrade-site.sh baseline` 命令。站台在此步成功後保持停機。

**成功**：確認輸出為成功並記下完整備份 NAME 與版本；再依 4.3 核對備份。SAVE 已保存舊版完整 image digest 與部署設定，供取消升級或 4.5／5 的回退使用。

**失敗**：停止後續流程，不要手動刪除備份、SAVE 或 recovery state。先依錯誤訊息與 `docker compose ps -a` 確認服務狀態。若停機備份已成功、尚未開始 prepare-copy，且要取消升級，可執行：

```sh
bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/backup-before-upgrade.sh --project-dir /opt/inspectflow --resume
```

`--resume` 會以 SAVE 中原 image digest 重開原部署並檢查 health 與 API；它不是續跑或重做備份。只有備份完成且 prepare-copy 尚未開始時才能用。prepare-copy 開始後，依 5.1 的 `rollback` 還原 SAVE 中原部署並切回未修改的原資料；不得只切回舊 image 連到已升級 target。

**SAVE 位置與內容**：SAVE 在產品資料與線上備份目錄之外，只有維護者可讀。SAVE 內保存 `.env`、Compose 檔與原順序、`config/`、Nginx 設定、備份 NAME／版本、完整 image digest，以及實際使用的五支部署腳本：`scripts/deploy/restore-functions.sh`、`backup-before-upgrade.sh`、`select-restore.sh`、`return-to-old-site.sh`、`upgrade-site.sh`。腳本副本權限為 0600，且所有 SAVE 檔案都列在 `SHA256SUMS`；指標與其他檔案權限為 0600，SAVE 目錄為 0700。不要用 `cat`、`env`、`docker compose config` 或 `set -x` 輸出 `.env`。

| 項目 | 預設位置／設定 | 用途 |
|---|---|---|
| SAVE 指標 | 預設 `$HOME/.inspectflow-upgrade-save-path`；同一維護者管理兩站時，各站必須將 `INSPECTFLOW_UPGRADE_SAVE_PATH_FILE` 設成不同的絕對路徑 | 指向本次 SAVE；新 SAVE 成功後才原子更新，舊指標另行封存 |
| SAVE 根目錄 | `/var/lib/inspectflow/config-backups`；隔離演練可覆寫 `INSPECTFLOW_UPGRADE_SAVE_ROOT` | 保存受保護的部署設定與 digest |
| Nginx 設定來源 | `/etc/nginx/conf.d/inspectflow.conf`；非預設 host 路徑用 `INSPECTFLOW_NGINX_CONFIG_PATH`；容器 proxy 另指定 `INSPECTFLOW_NGINX_CONTAINER` | 腳本驗證實際 mount source 並執行 `nginx -t`；路徑不同先以 `sudo nginx -T` 查實際 include |
| 資料備份根目錄 | 由部署的 app `/backups` bind mount 取得 | 保存 manifest、database、uploads 與 `SHA256SUMS` |

兩站例如分別使用 `export INSPECTFLOW_UPGRADE_SAVE_PATH_FILE="$HOME/.inspectflow-site-a-save-path"` 與 `export INSPECTFLOW_UPGRADE_SAVE_PATH_FILE="$HOME/.inspectflow-site-b-save-path"`；各站每次執行備份、升級或回退前，都要載入對應設定。

本機隔離演練的 SAVE 設定不寫入產品 `.env`。預設 SAVE 根目錄不存在時，腳本以 sudo 建立、設目前維護者為擁有者及權限 0700，後續 SAVE 讀寫不提權。既有根目錄不可寫或擁有者不同時，會在停站前停止；照輸出的一行 chown／chmod 指令修復後重跑。特殊演練目錄也須獨立、由維護者擁有，且不在資料或備份目錄內。若 proxy 服務在容器內，該容器必須將實際 Nginx 設定 bind mount 到 `/etc/nginx/conf.d/inspectflow.conf`；TLS 設定要由實際 proxy 容器驗證，不可用不含憑證的範例取代。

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
# 驗證一份線上備份（4.2 後 app 已停機；將 NAME 換成完整備份名稱）
docker compose run --rm --no-deps -T app python -m app.cli.integrity_report --backup /backups/NAME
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

輸入真實資料前，部署端必須把一份完整備份手動複製到主機以外的地方，不得以同一台主機上的副本代替。做法：

1. 依目的地的存取與加密政策保存備份；備份含正式資料，不得放到公開或多人可讀的位置。
2. 在目的地切到該份備份的目錄，執行 `sha256sum -c SHA256SUMS`（macOS 用 `shasum -a 256 -c SHA256SUMS`），全部通過才算完成。主機上的備份一般帳號讀不到，複製時要用 `sudo`。
3. 在維護紀錄寫下存放位置、備份時間與核對結果。

未完成前只可使用虛構 DEMO 資料。

正式的異地備份（自動執行、位置由使用單位 IT 提供、含還原演練）排在 0.10.x。在那之前，換站後新增的資料只有本機備份，主機硬碟損壞時可能無法救回；建議每週再手動複製一次。

### 4.5 從線上備份還原

**支援範圍**：只支援 Linux 上 file-backed SQLite 的整組資料庫與 `/uploads` 還原；不支援 PostgreSQL。目標必須是新的 host bind 子目錄，不能直接用掛載根目錄（例如 `/uploads`）。原部署使用 named volumes 時，保留整組原卷；不得搬動 Docker 內部目錄或執行 `docker compose down -v`。原本使用 bind mounts 時，也要先掛載共同父目錄，再讓 CLI 操作其中的新子目錄。正常服務仍維持 UID/GID 999、`read_only` 與 `cap_drop: ALL`。

此流程使用停機前已驗證的目標版部署腳本，並依 manifest 配對備份與 image；維護時保留所有 Compose override 的原順序。正式機只在核准維護時段操作並先開維護頁。演練使用獨立 Compose project、全新資料目錄與隔離 DEMO 資料，不連正式資料；開始前確認 host ports 沒有與其他服務衝突。

| 用途 | 備份與 image 來源 | 使用時機 |
|---|---|---|
| `upgrade-copy` | 必須有 4.2 SAVE，並以第 5.1 選定的新 image 完整 digest 作 restore tool | 把升級前備份還原到新 target，供資料複本升級；原 named volumes 或原資料夾保留不動 |
| `other` | 不需要 SAVE；操作者從清單選完整 NAME，確認顯示的時間與版本，再提供可用工具 image 的完整 digest | 一般還原或異地備份還原；不會自動選最新備份，也不表示新 target 已切成正式站台 |

**隔離演練準備**：先在獨立資料夾放同一 Release 的 `compose.yaml`、自建且權限 `0600` 的 `.env`，以及已通過[部署前檢查](#部署前檢查)的 `config/`（含設定引用的 Logo）；`.env` 設獨立 `COMPOSE_PROJECT_NAME`、未占用的埠與子網、全新 data/uploads bind 資料夾及正確的 `INSPECTFLOW_CONFIG_DIR`、`INSPECTFLOW_DEPLOYMENT_CONFIG`（容器內的設定檔路徑）。另備一份線上備份複本並用 override 掛到 `app` 的 `/backups`，將 `INSPECTFLOW_RESTORE_BACKUPS` 指向這份複本；不要直接沿用正式站 `.env`、named volumes 或掛載路徑。

**執行**：先確認備份根目錄對目前維護帳號可讀。升級用途會從 SAVE 讀取備份 NAME；`other` 會列出所有有效備份（含 `-keep`），由操作者輸入完整 NAME，並再次確認清單顯示的建立時間與版本。不得只憑排序選最新項目。工具 image 一律使用完整 `@sha256:` digest；較舊備份若沒有還原 CLI，須用含還原 CLI 的較新工具 image。selector 會依用途、備份版本與工具 image 決定是否讓容器內還原 CLI 讀舊格式；操作者不手動提供 `--allow-upgrade`。資料仍是舊版，後續 migration 必須依各中間版本的 `release.json` 順序執行。

SAVE 由目前維護者擁有，不以 sudo 讀寫。若資料備份檔案／目錄需要管理員權限，腳本只用 `sudo -n` 讀取，不會等待密碼輸入。開始維護前先執行 `sudo -v`；若命令仍失敗，核對 SAVE 記錄的備份路徑與檔案是否存在，保留原檔停止，不要刪改 SAVE。

先將以下路徑改為 Compose `app` 的 `/backups` 實際主機絕對路徑；未設定時腳本會停止，且不建立 target／tmp：

```sh
export INSPECTFLOW_RESTORE_BACKUPS='/opt/inspectflow/online-backups'
```

在部署目錄執行以下單行命令建立新 target 並開始互動選擇：

```sh
bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/select-restore.sh --project-dir /opt/inspectflow --new
```

命令會列出備份 NAME、建立時間及版本，核對 manifest 與 image digest，先執行唯讀 check-only；檢查通過後才停止原服務並執行完整還原。target 會是部署目錄內新建的子目錄；不得把它改指到既有資料或掛載根目錄。若已有中斷的還原 state，使用 `--reuse` 續用同一 state，不要建立第二個 target 或刪除暫存。

**先隔離郵件，再啟用（只適用 `other`）**：備份裡可能有還沒寄出的舊信。還原完成後、執行下方 `activate-target` 之前，先在部署目錄的 `.env` 設定這三項：

```dotenv
INSPECTFLOW_MAIL_MODE=dry-run
INSPECTFLOW_MAIL_ENVIRONMENT=rehearsal
INSPECTFLOW_MAIL_GENERATION=restore_002
```

同時確認 `INSPECTFLOW_PUBLIC_BASE_URL` 已填這個站的 HTTPS 網址，否則啟用會因設定錯誤停下。`INSPECTFLOW_MAIL_GENERATION` 必須是沒用過的新值。這樣啟用後不會外寄，舊世代的信也不會再被領取。隔離演練全程保留這組設定。

**成功**：確認輸出明確顯示還原完成及 target 路徑；保留 target、state、SAVE 和原資料。升級用途接續第 5 節或 5.1；`other` 完成資料還原後，還須持久化 target layout、執行 migration 與 health/API 檢查，不能直接開放流量：

```sh
bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh activate-target --project-dir /opt/inspectflow
```

v0.8.0 以前的備份啟用時，必須明確加上 `--allow-domain-reset`；這會依第 5 節既有清單清空還原複本的查驗單、照片紀錄與報告，不會自動允許，也不能用於保留這些舊領域資料：

```sh
bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh activate-target --allow-domain-reset --project-dir /opt/inspectflow
```

命令成功才代表目標站已啟用。`other` 啟用失敗時維持維護頁、保留 state、備份與 target，修正原因後重跑本次使用的 `activate-target` 命令，只有舊版備份才明確加重設旗標；第 5 節 `rollback` 只適用升級複本。

成功後在目前 shell 執行下列命令，避免先前匯出的清單蓋過工具持久化的 `.env`：

```sh
unset COMPOSE_FILE
```

啟用後，舊世代的待寄信已先標為過期取消；仍須執行 `mail-reset`，補清其餘待寄紀錄與問題回報暫存。`mail-reset` 需要目標版的資料表，所以一定要在啟用成功之後才執行：

```sh
docker compose stop app
docker compose run --rm --no-deps -T app python -m app mail-reset
docker compose up -d --wait
```

輸出 `mail-reset cancelled pending deliveries` 才算完成。一般還原要恢復寄信時，確認環境與收件來源後，才把 `INSPECTFLOW_MAIL_MODE`、`INSPECTFLOW_MAIL_ENVIRONMENT` 改回正式值並重新啟動；新的 `INSPECTFLOW_MAIL_GENERATION` 保留。

**失敗**：停止操作並保留 target、state、備份和 SAVE。若失敗發生在唯讀檢查階段，修正原因後仍須重新確認同一份 NAME；若已停原站或建立 restore marker，不得手動刪除或改用新 target，使用同一 state 重入：

```sh
bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/select-restore.sh --reuse --project-dir /opt/inspectflow
```

migration 已開始或資料庫已升級時，`other` 依上段修正後重跑 `activate-target`；只有升級複本依第 5 節執行 `rollback`。不得只把 `.env` 或 image tag 改回舊版，也不得執行 `alembic downgrade`。

隔離驗收需使用 DEMO 帳號確認照片與報告檔案可讀；此登入與資料寫入只在隔離環境進行。正式機依 PDP-R35 只做免登入檢查。複製到主機以外的備份要在目的地以 `SHA256SUMS` 驗證；未完成第 4.4 節前只使用 DEMO 資料。

## 5. 更新與失敗還原

### 升級前共通檢查

1. **確認可以停站**：維護頁已開、沒有報告正在產生，且排程中的線上備份已完成。報告尚在產生就等它完成再查；不要用 `docker compose down` 中斷。核發、捨棄草稿與重新產生可能在備份期間暫時回「稍後再試」，把排程移到較少人使用的時段。
2. **完成 4.2 停機備份**：必須使用 `--keep-forever` 的完整 manifest 與逐檔 SHA-256 備份，另保存 `.env`、所有 Compose 檔、`config/`、Nginx 設定與舊 image 完整 digest。先在隔離區用同一份備份還原、以 strict integrity、DEMO 登入、照片與報告下載驗收；未通過不得升級。維護 shell 要保留 SAVE 中的唯一舊 image digest，不能在 `down` 後從原容器查找或用候選新版覆寫。
3. **依序核對版本鏈**：下載每一個中間版與目標版的 `release.json`。前一版 `alembic.head` 必須等於下一版 `alembic.previous_head`；目前 revision 必須接上第一版。逐版檢查 migration 宣告、`tables.new`、`tables.removed` 與 `tables.may_change_rows`。缺一版、版本鏈不連續或資料筆數差異無法解釋就停下，不可跳版。
4. **保護部署設定**：`compose.yaml`、`.env`、`config/`、Logo 與 Nginx 設定都先留在 SAVE；只從目標版 tag 取新版 `compose.yaml`，逐項合併新增 `.env.example` 設定，不覆蓋自己的 `.env`。Nginx 安全標頭與網域、憑證路徑、代理位址要保留，`nginx -t` 通過後才能 reload。

**v0.8.0 領域資料重設**：M1、M2 先檢查 24 張資料表；明確允許時，清空 16 張任務領域表與 8 張報告領域表。帳號、公司、專案、專案成員與設定、檢查表與範本、報告樣板及版本租約、稽核、報告編號 sequence、郵件認證資料保留。已辨認的報告編號高水位先合併後才清空系列；配號避免重用已辨認的編號，但可能跳號。Storage 檔案不由 migration 刪除；被清除的資料列與舊關聯不再保證可用。從更早版本直升時，前序 migration 可能已先套用，不能保證整個升級流程沒有任何資料變更。

**v0.8.0 必須使用 5.1 的複本升級**，不能在舊資料上直接 `up`，也不支援 migration 降版。migration guard 擋下時不要照錯誤訊息重跑；保留目前 revision、備份、SAVE 與舊資料，先查明原因。更早版本的前序 migration 可能已套用，不能保證整個流程完全沒有資料變更。舊版 image 不可連到已升級的資料庫。

**所有版本都只走 5.1 資料複本升級**，小版本也相同。

**較早版本的特殊注意事項**：升到 v0.7.6 前，先在隔離複本演練 [權限切換](permission-cutover.md)，由負責人確認逐人清單，再於正式機備份後執行與比對；不要直接套用通用升級。v0.7.7 的 migration 依序為 `b1212a1e0003`、`b1108a1e0001`、`b0907a1e0001`、`b1223a0922001`、`c905a1e00001`、`d8f914a7c201`；從 v0.7.6 開始逐版核對，不可跳過。升級前以 v0.7.6 產生、尚未核發的預覽必須在新版重新產生，已核發報告與正式檔不受影響。新版 image base 已更新，照目標 tag／digest pull 即可。

**容量與報告限制**：一份報告建議不超過約 40 張照片；兩位使用者同時各產生 60 張照片報告時，app 記憶體尖峰約 2 GB。PDF 轉檔逾 60 秒會停止；Nginx 讀取逾時不得低於 180 秒。主機剩餘空間至少大於資料與照片目前用量的 3 倍再加新 image；另保留停機備份、隔離還原複本與新 image，升級成功且確認不回滾後才清理舊 image。不要用 `docker image prune` 代替按標籤確認。

### 5.1 以資料複本升級（可直接切回舊站）

需要 sudo 才能讀備份或寫 Nginx 設定時，各入口會先執行一次互動認證；出現「需要 sudo」就先修正權限或完成認證，再重跑原命令，不要略過。

每次升級都在另一份資料複本執行；原資料與 named volumes 保持不動。目標 image 使用同一 Release 的完整 digest。正式站仍依 PDP-R35 只做免登入檢查；登入、寫入、照片與報告驗收只在隔離 DEMO 執行。

1. **確認停機備份已完成。** 確認 4.2 已成功並保留 SAVE、備份與舊 image digest，原站維持停機；不要重做已完成的備份。尚未完成才回到 4.2 執行。

   成功徵象：輸出 SAVE、備份名稱與舊 digest，服務已停。停站前失敗不需恢復；停站後失敗時保留輸出並執行下列原站恢復命令，不要開始還原或升級：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/backup-before-upgrade.sh --resume --project-dir /opt/inspectflow
   ```

2. **保存停機基準。** 備份成功、原站已停止後執行；此命令以 SAVE 中原 Compose 與 digest 唯讀產生 `baseline.json`。

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh baseline --project-dir /opt/inspectflow
   ```

   成功徵象：本次命令沒有錯誤訊息且結束碼為 0，並產生權限 `0600` 且非空的 `baseline.json`。重升級或重試時舊檔可能還在，不能只憑檔案存在判定成功；失敗不會覆寫原檔，勿啟動 migration，執行：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/backup-before-upgrade.sh --resume --project-dir /opt/inspectflow
   ```

3. **建立升級複本。** 將 `FULL_REF` 換成同一 Release 的完整 image digest，再執行以下命令；工具會讀取 4.2 記錄的 SAVE 與備份 NAME；核對顯示的時間與來源版本，再輸入完整備份名稱確認。此操作完成還原但不啟動目標站。

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/select-restore.sh --new --project-dir /opt/inspectflow --upgrade-copy 'FULL_REF'
   ```

   成功徵象：還原完成並保留新 target，原資料未變。失敗或名稱、時間、版本、digest 不符時保留 SAVE，恢復原站，不可改選最新備份猜測：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/backup-before-upgrade.sh --resume --project-dir /opt/inspectflow
   ```

4. **處理舊版權限。** 來源早於 v0.7.6 時，在複本上先完成[權限切換](permission-cutover.md)；其他來源跳過。成功徵象是該手冊檢查全數通過；失敗不在原站切換，執行：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/backup-before-upgrade.sh --resume --project-dir /opt/inspectflow
   ```

   **合併目標版部署設定。** 複本還原與前述權限處理完成後、prepare-copy 之前，檢閱先前下載的 `/opt/inspectflow-tools/v0.X.Y/compose.yaml` 與 `.env.example`，逐項合併到實際部署檔；保留 SAVE 記錄的 override 順序、自己的 `.env`、Nginx 網域與憑證，不要直接覆寫 `.env`。

   ```sh
   docker compose config --quiet
   ```

   prepare-copy 前先依[部署前檢查](#部署前檢查)執行設定驗證，確認包含 Logo 在內的檔案存在且容器可讀；該段提供可直接執行的一行命令，錯誤未修好不要開始 migration。

   成功徵象：Compose 可解析，服務 image 與設定變更符合本次目標 Release；prepare-copy 會再設定並核對複本掛載。合併失敗或放棄時，保留 target 與 SAVE，執行：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh rollback --project-dir /opt/inspectflow
   ```

5. **在複本執行 migration 與啟動檢查。** 只在 SAVE 完成、上一步同版 Compose 已檢閱並合入、target 與完整 digest 都已核對後執行。來源早於 v0.8.0 且目標為 v0.8.0 時，才加 `--allow-domain-reset`；這會授權本次複本 migration 清除舊領域資料。不要把旗標寫入 `.env` 或常駐環境。

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh prepare-copy 'FULL_REF' --project-dir /opt/inspectflow
   ```

   v0.8.0 領域重設才使用：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh prepare-copy 'FULL_REF' --allow-domain-reset --project-dir /opt/inspectflow
   ```

   成功徵象：工具確認目標 digest、資料掛載、migration、API 與完整性檢查成功，並保存 `migrated.json`（啟動前）及 `after.json`（啟動後）。失敗就保留所有輸出並切回原站；prepare-copy 成功或 migration 開始後，`--resume` 會拒絕，請執行：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh rollback --project-dir /opt/inspectflow
   ```

6. **核對資料差異。** 比較 `baseline.json`、`migrated.json`、`after.json` 與該版 Release metadata 的 `may_change_rows`、`new`、`removed` 和 revision。完整性檢查中的孤兒檔警告可能是預期結果，但缺檔、雜湊不符或未列明的筆數差異都要先查明。v0.8.0 另外逐項核對：

   | 項目 | v0.8.0 預期結果 |
   |---|---|
   | 保留資料 | 公司、人員、專案、成員、設定、檢查表與報告樣板版本租約、稽核紀錄、編號序列、郵件驗證資料保留；新增欄位可依 migration 回填。 |
   | 專案位置 | 每個專案（含結案、封存）有一筆內建「跨區／整棟」位置；同名舊一般位置改名並保留，對應改名操作各新增一筆紀錄。 |
   | 報告編號 | 舊系列先合併到高水位，再清空舊系列；已識別的高水位不得降低，編號可以跳號。 |
   | 查驗與報告 | M1、M2 檢查 24 張資料表；明確授權後清空 16 張任務領域表與 8 張報告領域表。舊排程及追蹤資料移除，舊結果不視為已轉換。 |
   | 照片與檔案 | 照片紀錄、版本及關聯清空；檔案本身由 migration 保留，但失去關聯後不可在新系統使用。比對前後上傳檔數、位元組及原檔雜湊。 |
   | 啟動後 | `support_gate` 預期 1 列；內建報告樣板新增 1 筆版本、1 個 DOCX，既有版本與內容雜湊保留。通常 `report_templates` 筆數不變；只有原內建樣板從未成功登錄時才可能新增 1 列。 |

   成功徵象：每個差異都能由同版 metadata 或上表解釋，原檔案雜湊一致。失敗保持維護狀態，不清預期孤兒檔或以 `--strict` 代替差異核對；執行：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh rollback --project-dir /opt/inspectflow
   ```

7. **在隔離環境做功能驗收。** 只在 DEMO 建立測試查驗單、上傳合成照片、完成查驗並產生／下載報告；不要拿預覽當已核發檔。DEMO 驗收記錄另存，不覆寫部署腳本已原子保存的 `after.json`；登入造成的 `auth_sessions`、`audit_logs` 等差異須另行解釋。

   成功徵象：DEMO 操作符合現行流程，差異可解釋。正式資料不可用登入或寫入代替 PDP-R35 免登入檢查；失敗執行：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh rollback --project-dir /opt/inspectflow
   ```

8. **核對新 shell 的正式設定。** 不帶舊匯出變數，在部署目錄執行：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh verify --project-dir /opt/inspectflow
   ```

   成功徵象：Compose 三服務完整 digest、app 實際 image、資料掛載與 HTTP health 都指向本次 target。失敗保持維護頁並執行：

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh rollback --project-dir /opt/inspectflow
   ```

9. **失敗時切回。** 這是 `upgrade-copy` 路徑：原資料庫與 uploads 從未被 migration 改動。rollback 會停止候選 target、還原 SAVE 中的原部署設定與 Compose，再用 SAVE 中舊 digest 啟動原站；不可只改 tag、把舊 image 接到升級後資料庫或執行 `alembic downgrade`。

   ```sh
   bash /opt/inspectflow-tools/v0.X.Y/scripts/deploy/upgrade-site.sh rollback --project-dir /opt/inspectflow
   ```

   成功徵象：命令 exit 0、原站 health/API 通過，並與 `baseline.json` 比較無差異。失敗維持維護頁，不刪原資料、target、備份或 named volumes；修正原因後重跑上方同一條 rollback。切回舊站後，新站期間輸入的資料不會帶回舊站，須另行保存。要重新升級，必須從 4.2 重做一次停機備份，再依序執行本節，不能沿用上次的備份或略過 baseline。

本流程不刪除舊 named volumes；不得使用 `docker compose down -v`。未確認複本穩定前保留原資料、SAVE、備份與舊 image。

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

用 4.5 的工具做一般還原時，照 4.5 的順序做：先換世代並設 dry-run，啟用成功後才執行 `mail-reset`。以下適用已經是目標版資料表的手動還原。

演練啟動時必須把固定防護 override 放在最後，避免 `.env` 的正式 on 被帶入：

```bash
docker compose -f compose.yaml -f deploy/compose.mail-dry-run.yaml config
```

部署主機預設沒有這個檔；先從同一版 tag 下載 `deploy/compose.mail-dry-run.yaml` 到部署資料夾的 `deploy/`，再執行。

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
