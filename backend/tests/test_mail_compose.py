"""郵件部署欄位必須在四個來源保持一致，不能只維護人工清單。"""

import runpy
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize(
    "changed",
    [None, "compose", ".env.example", "deploy/.env.example", "settings"],
)
def test_mail_environment_sources_stay_in_sync(tmp_path, changed):
    module = runpy.run_path(str(ROOT / "scripts/check-compose-config.py"))
    names = module["MAIL_ENVIRONMENT_NAMES"]
    for relative in (
        ".env.example",
        "deploy/.env.example",
        "backend/app/mail/settings.py",
    ):
        path = tmp_path / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text((ROOT / relative).read_text())
    environment = dict.fromkeys(names, "")
    environment.update(
        INSPECTFLOW_MAIL_MODE="off",
        INSPECTFLOW_SMTP_TLS_MODE="starttls-required",
    )
    services = {"app": {"environment": environment}}
    check = module["check_mail_environment"]
    check(services, root=tmp_path)
    if changed is None:
        assert "INSPECTFLOW_SMTP_CA_FILE" in names
        return
    if changed == "compose":
        del environment["INSPECTFLOW_SMTP_CA_FILE"]
    else:
        relative = (
            "backend/app/mail/settings.py"
            if changed == "settings"
            else changed
        )
        path = tmp_path / relative
        path.write_text(path.read_text().replace("SMTP_CA_FILE", "SMTP_TYPO"))
    with pytest.raises(ValueError, match="郵件"):
        check(services, root=tmp_path)
