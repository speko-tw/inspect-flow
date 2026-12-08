"""把走查截圖轉成 256 色 PNG，縮小提交進 repo 的體積。

為什麼：介面截圖幾乎是純色區塊，調色盤化後文字仍清楚、檔案約縮到
三分之一；用 Pillow（後端環境已有）就不必另外安裝壓縮工具。
只處理 walkthrough.json 的 screenshots 清單，不碰目錄內其他檔案。
用法：optimize_screenshots.py <輸出目錄>
"""

import json
import sys
from pathlib import Path

from PIL import Image


def optimize(path: Path) -> None:
    """就地覆寫為最佳化的 256 色 PNG。"""
    image = Image.open(path).convert("RGB")
    image.quantize(colors=256, method=Image.Quantize.MEDIANCUT).save(
        path, optimize=True
    )


def main(directory: Path) -> None:
    """讀 walkthrough.json 列出的截圖逐張最佳化。"""
    result = json.loads((directory / "walkthrough.json").read_text())
    for name in result["screenshots"]:
        optimize(directory / name)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
