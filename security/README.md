# 依賴弱點警示與例外

`dependency-audit.yml` 每日 03:23 UTC 掃描，也可手動執行。前後端 manifest／lockfile、例外或掃描程式異動會觸發 PR 檢查。掃描不安裝專案套件、不執行專案安裝腳本；工具裝在獨立環境，不加入後端開發依賴。

- 前端：`npm audit --omit=dev --audit-level=high --json --package-lock-only`；只對執行期套件的 high／critical 阻擋。間接弱點會展開至實際套件與 GHSA 編號。
- 後端：`uv export --frozen --no-dev --no-emit-project --no-hashes` 匯出鎖定的執行期依賴，以 `pip-audit --no-deps --disable-pip --strict` 掃描。pip-audit 的 JSON 沒有嚴重度，因此用公告的 GHSA 別名向 OSV 查詢 `database_specific.severity`。high／critical 阻擋；無分級也阻擋，避免把資料缺漏當成低風險。
- 前後端掃描套件數必須大於零。後端逐筆比對匯出清單與掃描結果的套件名稱及版本；只有平台標記不符的缺席套件可略過，並逐筆列入摘要，其他漏掃皆失敗。
- 網路、掃描工具、格式錯誤、非平台限定的漏掃、例外過期都會失敗，結果寫入工作摘要。OSV 網路或回應 JSON 錯誤最多查詢三次，兩次重試前分別等待一、二秒；耗盡仍失敗。前端失敗仍會掃描後端。
- 目前不掃描映像內的系統套件，也不自動合併更新。

## 新增例外

先取得負責人核准，再在 `vulnerability-exceptions.yml` 的 `exceptions` 加一筆。不得只有套件名稱而省略公告編號；每個套件、公告與範圍各自核准，不可使用萬用字元。以下只示範格式，不代表已核准：

```yaml
version: 1
exceptions:
  - id: GHSA-wp8c-jm64-5g84
    package: parse5
    scope: frontend
    reason: DEMO：說明不可利用的依據、緩解措施與預計修正方式
    approved_by: DEMO
    expires: "2099-01-01"
```

欄位必須齊全且不得重複；`id` 接受 GHSA、CVE、PYSEC。前端使用 npm 輸出的 GHSA；後端接受 pip-audit 輸出的主編號或別名。`scope` 為 `frontend`、`backend` 或預留給映像掃描的 `image`；映像例外不會套用到應用程式依賴。後端套件名稱依 Python 發行名稱規則比對大小寫及 `-_.`，其他範圍採完整名稱比對。

`expires` 用 YYYY-MM-DD，UTC 當日結束前有效；過期後整份檢查失敗，包括其他範圍的例外。新增例外的 PR 應寫核准依據、風險、緩解措施與移除時程。修正版可用時更新 lockfile 並移除例外，不得為了綠燈延長到期日。

使用 workflow 相同的工具環境執行：

```sh
python scripts/check-vulnerability-exceptions.py
python -m pytest -q scripts/tests/test_dependency_audit.py
python scripts/dependency-audit.py
```

## 負責人於合併後確認

1. Settings → Code security：確認 dependency graph、Dependabot alerts 與 Dependabot security updates 已啟用。這些設定不由此變更自動調整。
2. Dependabot 更新狀態頁：五組設定均被接受，沒有 cooldown 或群組設定警告。minor／patch 合併一組，major 保持各自 PR；Docker 不設 cooldown，因為沒有獨立的安全更新通道。其餘設定維持七天 cooldown，支援的安全性更新不受此等待期延遲。
3. 確認 `main` 的每日 Dependency audit 排程至少成功一次，保留 run 連結。
4. 若要把此 workflow 納入分支保護，須另行決定；其 PR 路徑過濾會讓無關變更略過整個 workflow。

## 來源

- [Dependabot 選項與 cooldown／groups](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference)
- [pip-audit 介面與輸出](https://github.com/pypa/pip-audit)
- [OSV 公告查詢](https://google.github.io/osv.dev/get-v1-vulns/)
