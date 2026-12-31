# 查驗單故事走查

從 repo 根目錄執行 `make setup`、`npm ci --prefix demo --offline`。
每個寬度需使用全新隔離示範資料，避免結案、刪除與角色修改影響下一輪。
先設定自己的空埠，再執行以下命令；所有環境變數需在同一個 shell 中保留：

```sh
export BACKEND_PORT=18471 FRONTEND_PORT=18472
export DEMO_BASE_URL=http://localhost:18472 DEMO_PROFILE=full
export DEMO_WORK_DIR=$(mktemp -d /private/tmp/inspectflow-story-XXXXXX)
export STORY_WIDTH=375 STORY_DIR="$DEMO_WORK_DIR/story"
trap 'bash demo/scripts/stop.sh' EXIT
bash demo/scripts/start.sh
node demo/e2e/sheets-story.mjs
```

依序以 1440、375、390 執行，各輪結束先以相同設定呼叫 `stop.sh`，
再新建自己的 `DEMO_WORK_DIR`。專案要求的重工作排程器要包住有限的整輪命令，
不可單獨包住常駐伺服器。截圖與日誌放 repo 外，保留失敗證據後清理自己的暫存資料。

375／390 使用 `isMobile`、`hasTouch`；所有操作先展開可見的收合控制，
不強制操作隱藏元素。內業 28 步也完整執行，沒有手機跳過清單。
搜尋競態仍維持輸入後立即點擊、明細內容與網址斷言。

每一步都即時寫入 `steps-<寬度>.json`；第一個錯誤留下 `FAIL-*` 並停止，
後續步驟屬未執行，不能計入通過。回應／導覽等待與觸發操作使用同一個
`Promise.all`，前置失敗不會留下未觀察的 rejection。
結案與查閱的零按鈕斷言，先確認單據內容或清單資料已載入。

截圖等載入提示消失、單據內容與照片完成，不用固定睡眠或 `networkidle`。
手機另存每張畫面的 `*-bottom.png`：實際捲到底，量測最後內容是否被固定操作列
遮住、整頁是否溢出，以及按鈕大小；結果在 `visual-<寬度>.json`。
仍須逐張目視清晰度與可操作性；量測通過不取代人工判讀。
若是產品問題，保留重現步驟與截圖並停止，不改斷言遷就，也不重試取綠。
