# 內建報告樣板

`report_demo.docx` 由 `app.services.report_docx_template.build_mvp_template()`
產生；它只含通用頁面與欄位標記，不嵌入公司、業主、工程、人員或照片資料。
更新時以該 builder 重建 DOCX，並用 Report API 測試驗證產出內容。
