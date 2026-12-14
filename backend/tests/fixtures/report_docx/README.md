# DOCX renderer 合成 fixture

`mvp.docx` 完全以 `build_mvp_template()` 生成，只含欄位標記、通用版面、空白親簽欄與 DEMO 文件屬性，沒有真實公司、人名、客戶成品或本機路徑。圖片由測試在記憶體產生，不保存真實照片。

重建（在 backend）：

```bash
uv run --locked python -c 'from pathlib import Path; from app.services.report_docx_template import build_mvp_template; Path("tests/fixtures/report_docx/mvp.docx").write_bytes(build_mvp_template())'
```

RPT-AC03／07／15 的結果、照片順序、選配頁、兩種映射、樣式、浮水印、頁碼與缺圖失敗由 `tests/services/test_report_docx.py` 驗證。這份樣板不是客戶正式版面，也不代表 PDF 轉換／pipeline 已完成。
