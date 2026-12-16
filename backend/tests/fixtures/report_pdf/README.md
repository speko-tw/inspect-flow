# PDF converter 合成驗收

`verify.py` 以程式建立六份合成 DOCX：直式、橫式、窄邊界、多列表格、照片頁與簽名欄配置。每份都含中文、表格、合成幾何圖、頁首頁尾、PAGE 動態欄位、明確分頁及空白簽名欄；不使用真實公司、人名或客戶成品。產出的 DOCX、PDF、文字及 PNG 只作當次驗收證據，不提交 repository。

## 本機與 CI

```sh
docker build --target converter-test -t report-pdf:test .
mkdir -p /tmp/report-pdf-evidence
chmod 777 /tmp/report-pdf-evidence
docker run --rm --read-only --network none --cap-drop ALL \
  --security-opt no-new-privileges --pids-limit 256 --memory 1g \
  --tmpfs /tmp:rw,noexec,nosuid,size=512m,mode=1777 \
  -v /tmp/report-pdf-evidence:/evidence \
  report-pdf:test \
  python -m tests.fixtures.report_pdf.verify /evidence
```

`.github/workflows/report-pdf.yml` 在獨立 Docker job 執行相同驗收，不因本機缺 LibreOffice 或 Docker 就略過 CI。工具缺失、中文無法抽取、未嵌入 CJK 字型、圖消失、表格兩欄錯位、頁數／頁碼／表頭錯誤都會失敗。PNG 留供人工版面複核；自動檢查不等於正式上線前的版面核可（RPT-R17）。

CI 另以相同原始碼、相同 base image，僅移除新增的 LibreOffice/fontconfig/Noto 套件與 `fc-cache` 指令，保留既有 `tzdata` 安裝及 apt 清理步驟，重建對照 image，輸出 production image 的 `docker image inspect .Size` 回報值及差值（bytes）；不將驗收專用 Poppler 算入正式 image。第一次實測數字見 PR 與 CI artifact 的 `image-size.txt`，不預估或宣稱未執行的結果。此數值依 CI 的 Docker image store 計量，不另宣稱為未壓縮層大小或 registry 下載大小；計量定義依 [Docker ImageInspect](https://docs.docker.com/reference/api/engine/version/v1.57/schemas/ImageInspect/)。

## 契約與 #894 整合

`app.services.report_pdf.convert_docx_to_pdf(docx: bytes) -> bytes` 只接受受信任 renderer 產物，不保存 Report 或 Storage。`PdfConversionError.reason` 分辨 `workspace`、`unavailable`、`timeout`、`conversion`、`invalid_pdf`，供 T2 pipeline 留失敗狀態並安全重試；錯誤不包含文件文字、路徑或工具原始輸出。預設工具執行上限 60 秒，可由呼叫端縮短或設定；資料庫狀態由 T2 承接。

每次呼叫使用 `/tmp/report-pdf-*` 獨立目錄；輸入、輸出、HOME、XDG 及 LibreOffice `UserInstallation` profile 都在其中。profile 禁用巨集；所有退出路徑均清理程序群組與暫存目錄。不需要可寫 `/app`、全域 HOME 或持久化 profile，可直接搭配 #894 的 root-owned 程式碼、`read_only` 與 `/tmp` tmpfs。需保留 `/tmp` 可寫並按並行量配置容量；本驗收使用 512 MiB tmpfs。程序若遭宿主直接 SIGKILL，Python 的 finally 無法執行，容器重啟會清空 tmpfs；併行與 lease 回收由 T2 定義。

LibreOffice 的 profile 與 CLI 參數依 [官方說明](https://help.libreoffice.org/latest/en-US/text/shared/guide/start_parameters.html)。這是轉檔隔離，不是任意不受信任文件的安全執行沙箱；匯入格式驗證由 T4 負責。

## 字型與授權

正式 image 以 Debian `fonts-noto-cjk` 打包 Noto Sans/Serif CJK（含繁體中文 TC），保留套件內 `/usr/share/doc/fonts-noto-cjk/copyright` 與原始字型授權聲明，未重新命名或修改字型。該字型使用 SIL Open Font License 1.1，允許隨軟體打包、嵌入與再散布，須保留著作權及授權文字。依據：[Noto CJK 原始授權](https://github.com/notofonts/noto-cjk/blob/main/Sans/LICENSE)、[OFL 官方條款](https://openfontlicense.org/open-font-license-official-text/)。LibreOffice 與其相依套件亦保留 Debian 套件的 copyright/license 資料；不移除 `/usr/share/doc`。
