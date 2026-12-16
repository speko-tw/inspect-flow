# 內建報告樣板

此目錄不保存 DOCX binary。R2 首次產製時呼叫
`app.services.report_docx_template.build_mvp_template()`，在記憶體生成
內建示範樣板並快取。ZIP entry 使用固定時間戳，避免封裝時間 metadata
改變內容身份；重啟後仍可依生成內容辨認並重用同一內建樣板版本。

樣板只含通用頁面、欄位標記與 DEMO 文件屬性，不嵌入公司、業主、工程、
人員或照片資料。程式化生成保留可審查的文字 diff 與可重現來源，不把生成的
binary 提交至 repo。

`backend/tests/api/test_report_generation.py` 驗證生成樣板的欄位與頁面語意、
同內容版本重用，以及實際報告的選取項目、結果、測值與內嵌照片。DOCX renderer
專屬的生成式 fixture 與測試列於
[`backend/tests/fixtures/report_docx/README.md`](../../tests/fixtures/report_docx/README.md)。
