# 送出登記與專案報告設定

F4／F5 的可掛入元件；正式路由、報告清單與歷程頁由 F1／F3 負責。容器跨報告時以 report ID 作為元件 key，跨專案時以 project ID 作為設定元件 key，避免沿用另一份文件的未送出輸入。

- `ReportDeliveryPanel`：放在報告詳情的檔案卡上方。傳入 `report`、`canManage`、`canReadHistory`、`historyHref` 與 `onRegister`。`canManage` 只給專案經理或系統管理員，`canReadHistory` 只給有歷程權限者。`report.is_current` 不取代 `report.status`；草稿不提供送出入口。`is_latest_sent` 由同系列最新有效送出報告判定，不是現行版判定。`next_letter` 由後端推導，不在畫面自己推算。
- `ReportEventDialog`：可直接掛入 F3 操作區；`action` 為 `sent`／`response`／`paper`。`onSave` 成功後由呼叫端關閉。日期為台北日曆日。
- `ReportEventVoid`：放在 F1 的有效登記事件旁。只傳四種可作廢事件。`onVoid(eventId, {note})` 成功後重新讀取歷程，保留原事件及 `EVENT_VOIDED` 事件；原事件刪除線與作廢列的呈現由 F1 負責。伺服器的後續核發與依附事件守門不可由前端取代。
- `ReportDefaultsPanel`：放入專案報告設定容器。`templates` 僅傳全域及本專案候選樣板；保留失效項目以顯示提示。`highestAssigned` 由 B5 資料取得，不得猜測或從當頁清單取最大值。`onDirtyChange` 供容器的站內離開確認使用；重新整理或關閉分頁由元件的 beforeunload 保護。`onSave` 以 B5 PATCH 儲存並重讀設定，再更新 `value`。

B2 adapter 將 `onRegister` 接到 `POST …/reports/{id}/events`，`onVoid` 接到 `POST …/reports/{id}/events/{eventId}:void`；B5 adapter 接到 `GET/PATCH …/report-defaults`。所有 callback 必須等待儲存與重讀成功後才 resolve，讓畫面狀態與歷程即時同步。失敗 adapter 將規格錯誤碼／reason 轉成 `Error` 的 message，畫面以 `deliveryError` 換成白話訊息；不得把原始伺服器例外顯示給使用者。

`ReportDefaultsPanel` 自帶底部操作列，容器不要重複加；F3 的「更正這份報告」由 F3 接線，不在此元件建立新版。

## 過渡範例

`examples.ts` 是集中合成資料，`showcase/` 是純開發驗收入口，不在正式路由或正式 build 入口。B2／B5 完成時，由報告前端整合任務移除這兩處，並以 API fixtures 取代單元測試的範例引用；此頁不是後端狀態機、稽核或正式整合驗收。
