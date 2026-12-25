# 合成報告樣板

`demo.docx` 僅含「示範公司」與欄位標記，是 RPT-AC06 的合成輸入。
檔案不含真實公司、業主、工程名稱或客戶成品。重複區塊在表格列的
第一格開始、最後一格結束；樣板輸出仍由 T6 renderer 驗收。

`libreoffice-page-break.docx` 與 `libreoffice-continuous-section.docx` 是同一份
合成檢查表經 LibreOffice 另存的結果，用來驗 RPT-R08 的分頁判斷：

- 前者的分頁符號和下一頁的標題在同一段。
- 後者的表頭與項次表分在兩節，中間不換頁。

Word 與 python-docx 不會存成第一種結構，重做時要用 LibreOffice 轉存：
`soffice --headless --convert-to docx`。
