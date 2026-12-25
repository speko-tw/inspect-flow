"""#908：建立完全合成的 Word 樣板驗收檔，輸出必須放 repo 外。"""

import argparse
from pathlib import Path

from docx import Document


def create(output: Path) -> None:
    """建立可用的兩版與有五個問題的修正情境，不帶客戶資料。"""
    output.mkdir(parents=True, exist_ok=True)
    for version in (1, 2):
        document = Document()
        document.add_heading(f"DEMO 合成查驗表 v{version}", 0)
        document.add_paragraph("工程：{{工程名稱}}")
        document.add_paragraph("編號：{{文件編號}}")
        document.add_paragraph("版次：{{版次}}")
        document.add_paragraph("分項：{{分項}}｜位置：{{查核位置}}｜")
        row = document.add_table(rows=1, cols=2).rows[0]
        row.cells[0].text = "{{#項次}}{{項次名稱}}"
        row.cells[1].text = "{{結果}}{{/項次}}"
        document.add_paragraph("檢查人員簽名：{{簽名欄}}")
        footer = document.sections[0].footer.paragraphs[0]
        footer.text = "第 {{頁碼}} 頁／共 {{總頁數}} 頁"
        document.save(output / f"report-template-v{version}.docx")
    # 五個問題：兩個認不得的欄位、少了文件編號、照片區塊沒有結尾，
    # 以及放在項次區塊外的結果。
    invalid = Document()
    invalid.add_paragraph("DEMO 有五個問題的樣板 {{工程名稱}}")
    invalid.add_paragraph("案名：{{案名}}")
    invalid.add_paragraph("日期：{{報告日}}")
    invalid.add_paragraph("判定：{{結果}}")
    photo = invalid.add_table(rows=1, cols=2).rows[0]
    photo.cells[0].text = "{{#照片}}{{照片}}"
    photo.cells[1].text = "{{照片註記}}"
    invalid.save(output / "report-template-invalid.docx")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    target = parser.parse_args().output.resolve()
    repo = Path(__file__).resolve().parents[2]
    if target == repo or repo in target.parents:
        parser.error("樣板驗收產物必須輸出至 repo 外")
    create(target)
