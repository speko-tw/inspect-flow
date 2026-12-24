"""#908：建立完全合成的 Word 樣板驗收檔，輸出必須放 repo 外。"""

import argparse
from pathlib import Path

from docx import Document


def create(output: Path) -> None:
    """建立可用的兩版與缺必要標記的修正情境，不帶客戶資料。"""
    output.mkdir(parents=True, exist_ok=True)
    for version in (1, 2):
        document = Document()
        document.add_heading(f"DEMO 合成查驗表 v{version}", 0)
        document.add_paragraph("工程：{{工程名稱}}")
        document.add_paragraph("編號：{{文件編號}}")
        document.add_paragraph("版次：{{版次}}")
        row = document.add_table(rows=1, cols=2).rows[0]
        row.cells[0].text = "{{#項次}}{{項次名稱}}"
        row.cells[1].text = "{{結果}}{{/項次}}"
        document.add_paragraph("檢查人員簽名：________________")
        document.save(output / f"report-template-v{version}.docx")
    invalid = Document()
    invalid.add_paragraph("DEMO 缺少必要文件編號")
    invalid.add_paragraph("{{工程名稱}}")
    invalid.save(output / "report-template-invalid.docx")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    target = parser.parse_args().output.resolve()
    repo = Path(__file__).resolve().parents[2]
    if target == repo or repo in target.parents:
        parser.error("樣板驗收產物必須輸出至 repo 外")
    create(target)
