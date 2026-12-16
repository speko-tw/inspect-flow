"""部署設定檔測試的共用工具：固定夾具、暫存目錄與影像產生。"""

import shutil
from io import BytesIO
from pathlib import Path

from PIL import Image

FIXTURES = (
    Path(__file__).resolve().parents[1] / "fixtures" / "deployment_config"
)
CONFIG_NAME = "inspectflow.toml"


def png_bytes(
    size: tuple[int, int] = (320, 96), color: str = "navy", fmt: str = "PNG"
) -> bytes:
    """產生指定格式的純色影像；預設尺寸高於「解析度偏低」警告門檻。"""
    output = BytesIO()
    Image.new("RGB", size, color).save(output, fmt)
    return output.getvalue()


def write_config(directory: Path, text: str | bytes) -> Path:
    """在 `directory` 寫入設定檔並回傳路徑。"""
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / CONFIG_NAME
    if isinstance(text, str):
        text = text.encode("utf-8")
    path.write_bytes(text)
    return path


def copy_fixture(name: str, directory: Path) -> Path:
    """複製 empty／minimal／full 夾具到暫存目錄；full 另外補上 Logo 檔。"""
    shutil.copytree(FIXTURES / name, directory, dirs_exist_ok=True)
    if name == "full":
        (directory / "logo.png").write_bytes(png_bytes(color="navy"))
        (directory / "logo-dark.png").write_bytes(png_bytes(color="white"))
    return directory / CONFIG_NAME
