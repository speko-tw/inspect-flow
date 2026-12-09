"""部署前檢查：用與啟動相同的驗證預覽使用單位設定檔（SUP-R38）。

執行方式（部署人員的終端）：

    docker compose run --rm --no-deps app \
        python -m app.cli.validate_deployment_config [--strict]

預設有錯誤就以非零結束；`--strict` 讓警告也回傳非零。這支指令在部署
人員自己的終端執行，所以預覽可以印名稱與窗口；伺服器日誌仍然不印值
（SUP-R31）。
"""

import argparse
import os
import sys
from collections.abc import Iterator, Sequence
from pathlib import Path

from app.deployment_config import ENV_VAR, LoadedDeployment
from app.deployment_config.loader import evaluate_deployment_config


def _ok_lines(loaded: LoadedDeployment) -> Iterator[str]:
    """每個成功載入的項目一行，讓部署人員確認「有讀到」。"""
    config = loaded.config
    yield f"{loaded.source}（schema {config.schema_version}）"
    for section, model in (
        ("identity", config.identity),
        ("branding", config.branding),
    ):
        for name in type(model).model_fields:
            # Logo 檔名只代表「有寫」；有沒有讀成功看下面的處理結果。
            if name in {"logo", "logo_dark"}:
                continue
            if getattr(model, name) is not None:
                yield f"{section}.{name}"
    for variant, logo in loaded.logos.items():
        field = "logo" if variant == "light" else "logo_dark"
        yield f"branding.{field} 處理後 {logo.width}×{logo.height}"
    for contact in config.contacts:
        yield f"support.contacts：{contact.title}"


def _preview(loaded: LoadedDeployment) -> Iterator[str]:
    """「將會顯示」預覽：登入頁與支援頁實際會出現的內容。"""
    identity = loaded.config.identity
    yield f"  使用單位名稱：{identity.display_name or '（不顯示）'}"
    yield f"  環境標籤：{identity.environment_label or '（沒有徽章）'}"
    if "light" in loaded.logos:
        dark = "有深色版" if "dark" in loaded.logos else "深色主題用白底板"
        yield f"  Logo：有（{dark}）"
    else:
        yield "  Logo：沒有（改顯示文字）"
    contacts = loaded.config.contacts
    yield f"  支援窗口：{len(contacts)} 位"
    for contact in contacts:
        reach = " / ".join(v for v in (contact.phone, contact.email) if v)
        yield f"    - {contact.title}：{reach}"


def main(argv: Sequence[str] | None = None) -> int:
    """檢查設定檔並印出報告；回傳結束碼（0 通過、1 未通過）。"""
    parser = argparse.ArgumentParser(
        prog="validate_deployment_config",
        description="預覽並檢查使用單位部署設定檔。",
    )
    parser.add_argument("--strict", action="store_true", help="警告也視為失敗")
    args = parser.parse_args(argv)

    value = os.environ.get(ENV_VAR, "").strip()
    if not value:
        print(
            f"[資訊] 未設定 {ENV_VAR}，系統將以通用模式執行"
            "（沒有使用單位名稱、Logo 與支援窗口）。"
        )
        return 0

    loaded = evaluate_deployment_config(Path(value))
    if loaded.applied:
        for line in _ok_lines(loaded):
            print(f"[OK] {line}")
    for issue in loaded.issues:
        label = "錯誤" if issue.level == "error" else "警告"
        print(f"[{label}] {issue.path}：{issue.reason}")
        if issue.hint:
            print(f"       {issue.hint}")
    print("將會顯示：")
    for line in _preview(loaded):
        print(line)
    errors, warnings = len(loaded.errors), len(loaded.warnings)
    print(f"錯誤 {errors} 項，警告 {warnings} 項。")
    if errors or (args.strict and warnings):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
