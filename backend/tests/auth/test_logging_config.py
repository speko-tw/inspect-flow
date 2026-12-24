"""#1253 R1：七個例外呼叫點共用安全型別與位置，不輸出訊息。"""

import json
import subprocess
import sys


def test_all_exception_logging_sites_keep_safe_diagnostics():
    code = r"""import logging
from app.logging_config import configure_application_logging
configure_application_logging()
sites = [
    ("app.services.audit", False),
    ("app.services.project_members", False),
    ("app.services.report_generation", True),
    ("app.services.report_generation", False),
    ("app.services.report_photo_assets", True),
    ("app.services.report_templates", False),
    ("app.report_template_syntax", False),
]
def emit_case(name, warning):
    secret = "DEMO-EXCEPTION-SECRET"
    try:
        raise RuntimeError(secret)
    except RuntimeError:
        logger = logging.getLogger(name)
        if warning:
            logger.warning("DEMO operation failed", exc_info=True)
        else:
            logger.exception("DEMO operation failed")
for name, warning in sites:
    emit_case(name, warning)
"""
    result = subprocess.run(
        [sys.executable, "-c", code],
        capture_output=True,
        text=True,
        check=True,
    )
    records = [json.loads(line) for line in result.stdout.splitlines()]
    assert len(records) == 7
    assert result.stderr == ""
    assert "DEMO-EXCEPTION-SECRET" not in result.stdout
    for record in records:
        assert record["exception_type"] == "RuntimeError"
        assert "<string>:" in record["traceback"]
        assert " in emit_case" in record["traceback"]
        assert "raise RuntimeError" not in record["traceback"]
