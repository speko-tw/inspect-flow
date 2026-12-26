# 缺失與處置共用分頁（T34）

T23 內業單頁、T33 現場單頁皆從 `./index` 匯入 `DeficienciesTab`。此目錄不新增路由，掛載由兩個單頁任務處理。

```tsx
<DeficienciesTab
  sheet={sheet}
  userId={user.id}
  initialPhotos={initialPhotos}
  onChanged={reloadSheetSummary}
/>
```

- `sheet`：單的 `id`、`name`、`inspection_type`、`status`、`project_lifecycle_state` 與快照 `points`（`point_id`、`sequence`、`title`）。內業詳情若沒有專案生命週期，從既有專案資料帶入。
- `userId`：登入守衛已確認的使用者；用於記憶體草稿隔離。切頁、取消、同人重新登入保留；主動登出與切帳號清除。重新整理後不保留。
- `initialPhotos`：從單頁共用照片資料取初查照片的 `id`、`pointIds`、`src`、`alt`，排除改善照片；`src` 用既有照片網址函式，無照片時傳空陣列。未傳此資料時提示至照片分頁查看，不把未知誤報為零張。
- `onChanged`：登記成功後通知外層重讀單與缺失統計；分頁內已就地追加紀錄與更新狀態。
- `onAddPlace`：後續新增另一處缺失的入口；只有已完成單且至少一筆 `allowed_actions` 含 `add_place` 才顯示。依 R74，此新增畫面可後續補，T34 未自行擴充 API 欄位。

嚴重度使用缺失 API 的必填欄位，全類型皆顯示輕微／一般／嚴重，不設類型例外；判定與嚴重度的填寫由 T32 的結果流程負責。

## 上傳與資料保留

應用程式原有的 `UploadQueueRoot` 必須保持在兩種單頁之上。分頁預設使用 `useDeficiencyPhotoQueue` 接入原佇列，不需要另建 provider；`photoQueue` prop 是測試與嵌入時可替換的投影接點（見 `types.ts`）。

- 原佇列新增 `enqueueFollowUp`；並行上限、維護暫停、登入者守衛、401 續傳、手動重送、明確放棄與離頁提示皆沿用同一個 store。
- `sendPhoto.ts` 使用現有影像處理流程產生去除 metadata 的 JPEG，原檔不傳上伺服器；同一工作只處理一次，網路重試沿用同檔同鍵。
- 上傳經 T1 既有 `currentSheetsTransport` 的 `follow_ups.upload_photo` 契約，以支援 AbortSignal 及既有 mock，不新增 API 或改資料層。
- 改善照片不進一般查核照片的改選項目流程；成功 receipt 按單、缺失分開留在記憶體，登記成功才清理本機引用，不刪伺服器照片。
- 尚未傳完或失敗時禁止確認登記；403 等不可重送的照片保留至明確放棄。放棄照片不清空說明。
- 登記請求先同步上鎖。斷線、401 或 5xx 保留原請求鍵、內容與輸入；重試確認結果後再開放下一筆，避免回應遺失後重複登記。主動登出與切帳號會清除前人的草稿與 receipt。

## 驗證範圍

`DeficienciesTab.test.tsx` 使用 T1 的 sheets mock 驗證卡片、類型、權限、空白與錯誤狀態。`FollowUpSafety.test.tsx` 驗證原鍵重送、雙擊、401、跨頁輸入與照片接點隔離。`SharedPhotoQueue.test.tsx` 使用真的 `UploadQueueRoot` 與 T1 mock 驗證改善照片上傳、跨頁、401 同檔同鍵續傳及拒絕後明確放棄；只替換瀏覽器影像處理，真實影像處理由瀏覽器驗收補證。既有上傳佇列測試須一起重跑以確認一般照片未受影響。
