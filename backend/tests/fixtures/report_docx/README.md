# DOCX renderer 合成 fixture

樣板由 `build_mvp_template()` 在測試時產生，pytest fixture 將 `mvp.docx` 寫入 `tmp_path`，不提交二進位檔。審查需要可閱讀的文字 diff，程式化建立也讓內容可重現；預設範本本來就由同一函式建立。

內容只含欄位標記、通用版面、空白親簽欄與 DEMO 文件屬性，沒有真實公司、人名、客戶成品或本機路徑。圖片同樣由測試在記憶體產生，不保存真實照片。

重現樣板與原驗證（在 backend）：

```bash
uv run --locked pytest tests/services/test_report_docx.py::test_synthetic_fixture_is_accepted_by_t4
```

測試保留 T4 接受 mapping、DEMO 文件屬性及預設樣板標記驗證的原斷言。RPT-AC03／07／15 的結果、照片順序、選配頁、兩種映射、樣式、浮水印、頁碼與缺圖失敗仍由同檔其他案例驗證。這份樣板不是客戶正式版面，也不代表 PDF 轉換／pipeline 已完成。
