"""Contract tests for the shared error envelope (API-AC02, API-AC03,
API-AC07, API-AC09, API-AC10).
"""

import logging
import re
import subprocess
from collections.abc import Iterable, Mapping
from pathlib import Path

import pytest
from fastapi import APIRouter, FastAPI, Request
from fastapi.testclient import TestClient
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api.errors import (
    ERROR_CODE_DESCRIPTIONS,
    APIError,
    DescribedStrEnum,
    ErrorCode,
    build_error_code_descriptions,
    register_error_handlers,
)
from app.main import create_app

DOT_NAMESPACE_RE = re.compile(r"^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$")

# Files that legitimately mention every error code because they
# *define* or *test* the dot-namespace convention itself -- they
# are not a separate hand-maintained lookup table competing with
# ``build_error_code_descriptions`` (API-AC10c). Python source is
# no longer excluded from the scan (see ``_TABLE_LIKE_EXTENSIONS``
# below): a hand-written table can just as easily live in a ``.py``
# module as in a document, so it must be caught there too. That
# means the two Python files that legitimately name every code need
# an explicit exemption instead of a blanket extension exclusion:
#
# - ``backend/app/api/errors.py`` defines ``ErrorCode`` and
#   ``build_error_code_descriptions`` -- the single source of
#   truth the scan is protecting, not a competing table.
# - This test file deliberately writes error-code strings shaped
#   like table rows to exercise the scanner's own counter-example
#   cases; those are fixtures, not a real lookup table.
#
# If a future document or module wants to list error codes as a
# table, it must either be added here after explicit review, or
# link to ``build_error_code_descriptions`` instead of restating
# the codes.
ALLOWED_CODE_MENTIONS: frozenset[str] = frozenset(
    {
        "docs/specs/api-conventions/spec.md",
        "docs/specs/authentication/spec.md",
        "docs/specs/api-conventions/plan.md",
        # T4 (#152) registers ``permission.denied``; plan.md's own
        # task row and its AUT-AC44 verification-table row both
        # mention it in passing (describing the task and the
        # assertion, not a competing lookup table) inside a
        # pipe-table-formatted row, which otherwise trips this
        # scan's table-row heuristic.
        "docs/specs/authentication/plan.md",
        # Frozen specifications and their plans state the required
        # template error responses in requirement/verification tables.
        # They describe the contract, not a second code lookup table.
        "docs/specs/inspection-sheet/spec.md",
        "docs/specs/report-delivery/spec.md",
        "docs/specs/database-foundation/spec.md",
        # T6 的 plan row 複述 frozen API 錯誤契約，不是程式查表。
        "docs/specs/completion-validation/plan.md",
        # #559：專案管理 API 表以表格列寫出 PATCH 的專用錯誤碼
        # `project.company_role_reason_required`（DOM-R76）。
        "docs/specs/domain-model/spec.md",
        "docs/specs/template-system/spec.md",
        "docs/specs/template-system/plan.md",
        # FEV-R06／R07 的上傳錯誤碼列在凍結契約中。
        "docs/specs/field-evidence/spec.md",
        "docs/specs/field-evidence/plan.md",
        # IP-R18／IP-AC18 的需求表列出 422 回應；這是驗收契約，
        # 並非與 build_error_code_descriptions 競爭的錯誤碼對照表。
        "docs/specs/inspection-planning/spec.md",
        "docs/intents/03-decisions-and-stack.md",
        "backend/app/api/errors.py",
        "backend/tests/contract/test_error_envelope.py",
        # Shared API response fixtures contain error.code values,
        # not a second hand-maintained error-code lookup table.
        "frontend/src/admin/projectItems/fixtures/project-patch-bound-unit.json",
        "frontend/src/admin/templates/fixtures/template-write-field-error.json",
        # #451 規劃區段：前端測試重播這些 API 422 回應，並由後端契約
        # 測試對照真實輸出。
        "frontend/src/admin/planning/fixtures/name-too-long-422.json",
        "frontend/src/admin/planning/fixtures/task-create-validation-422.json",
        "frontend/src/admin/planning/fixtures/task-location-validation-422.json",
        "frontend/src/admin/planning/fixtures/task-assignee-validation-422.json",
        "frontend/src/admin/planning/fixtures/task-cancel-validation-422.json",
        (
            "frontend/src/admin/planning/fixtures/"
            "inspection-planning-boundary.json"
        ),
    }
)

# Documents, data files and Python source can all hold a competing
# hand-written table -- a plain dict literal or a CSV/YAML-shaped
# block reads the same way regardless of extension. The two Python
# files that legitimately name every code are exempted individually
# via ``ALLOWED_CODE_MENTIONS`` instead of excluding ``.py``
# outright.
_TABLE_LIKE_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".md",
        ".markdown",
        ".rst",
        ".txt",
        ".json",
        ".yaml",
        ".yml",
        ".csv",
        ".tsv",
        ".toml",
        ".html",
        ".py",
    }
)


def _is_table_like_line(line: str, code: str) -> bool:
    """辨識 Markdown 表格、對應鍵及帶值 CSV 列。

    API-AC10c：呼叫參數或集合尾逗號不構成錯誤碼對照；CSV 需有值。
    一般內文提及錯誤碼不屬於另行維護的查找表。
    """
    if line.lstrip().startswith("|") and code in line:
        return True

    pattern = (
        r'(?:^|[\s"\'])' + re.escape(code) + r'[\'"]?\s*(?:[:=\t]|,\s*\S)'
    )
    return re.search(pattern, line) is not None


def _find_hand_written_tables(
    files: Mapping[str, str], codes: Iterable[str]
) -> list[str]:
    """Return the paths (sorted) that look like a hand-written
    error-code table kept separate from
    ``build_error_code_descriptions`` (API-AC10c).

    Documents, data files and Python source are all scanned (see
    ``_TABLE_LIKE_EXTENSIONS``, matched case-insensitively): a
    hand-written lookup table can be a Python dict literal just as
    easily as a Markdown table or a YAML mapping, so restricting
    the scan to non-code extensions would let a duplicated table
    hide in a ``.py`` module. The two Python files that
    legitimately name every code (the formal definition and this
    test file's own fixtures) are excluded by path via
    ``ALLOWED_CODE_MENTIONS`` instead.

    A file not on ``ALLOWED_CODE_MENTIONS`` is flagged when any
    single line looks like a table or lookup structure (see
    ``_is_table_like_line``) and names one of ``codes``. A single
    such line is enough -- the file need not mention every code, so
    a table listing just one code still counts as a duplicated
    mapping.
    """
    code_list = list(codes)
    offending: list[str] = []
    for path, text in files.items():
        if path in ALLOWED_CODE_MENTIONS:
            continue
        if Path(path).suffix.lower() not in _TABLE_LIKE_EXTENSIONS:
            continue
        for line in text.splitlines():
            # FEV-R14：此同名列是稽核事件，不是 API 錯誤碼對照。
            # 僅辨識具名照片事件列，不豁免整檔；真錯誤表仍需攔下。
            if path == "docs/specs/audit-log/spec.md" and re.match(
                r"^\|\s*`evidence\.photo_deleted`\s*\|[^|]*\|"
                r"\s*`evidence`／照片 UUID\s*\|",
                line,
            ):
                continue
            if any(_is_table_like_line(line, code) for code in code_list):
                offending.append(path)
                break
    return sorted(offending)


class SupersetCode(DescribedStrEnum):
    """A test-only enum with an extra member (API-AC10b)."""

    REQUEST_VALIDATION_FAILED = (
        "request.validation_failed",
        "test",
    )
    RESOURCE_NOT_FOUND = ("resource.not_found", "test")
    SERVER_INTERNAL_ERROR = ("server.internal_error", "test")
    RESOURCE_CONFLICT = ("resource.conflict", "test extra member")


class SwappedCode(DescribedStrEnum):
    """A test-only enum missing one member and adding another
    (API-AC10b).
    """

    REQUEST_VALIDATION_FAILED = (
        "request.validation_failed",
        "test",
    )
    RESOURCE_NOT_FOUND = ("resource.not_found", "test")
    SERVER_CONFIG_ERROR = ("server.config_error", "swapped-in member")


def _build_test_router() -> APIRouter:
    router = APIRouter()

    @router.get("/validate/{item_id}")
    def validate(item_id: int) -> dict[str, int]:
        return {"item_id": item_id}

    @router.get("/missing")
    def missing() -> None:
        raise APIError(
            ErrorCode.RESOURCE_NOT_FOUND,
            404,
            "the requested item does not exist",
        )

    @router.get("/boom")
    def boom() -> None:
        raise RuntimeError("boom")

    @router.get("/get-only")
    def get_only() -> dict[str, str]:
        return {"status": "ok"}

    return router


@pytest.fixture
def error_app() -> FastAPI:
    app = FastAPI()
    register_error_handlers(app)
    app.include_router(_build_test_router())
    return app


@pytest.fixture
def error_client(error_app: FastAPI) -> TestClient:
    return TestClient(error_app, raise_server_exceptions=False)


def test_unmounted_path_returns_404_with_resource_not_found_code() -> None:
    """API-AC02: an unmounted path on the real app returns 404 with
    the shared ``resource.not_found`` code.
    """
    client = TestClient(create_app())

    response = client.get("/api/v1/does-not-exist")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == ErrorCode.RESOURCE_NOT_FOUND


def test_unhandled_exception_returns_json_envelope(
    error_client: TestClient,
) -> None:
    """API-AC03: a route that raises an uncaught exception returns
    500 with a JSON envelope, not a plain-text response.
    """
    response = error_client.get("/boom")

    assert response.status_code == 500
    assert response.headers["content-type"] == "application/json"
    body = response.json()
    assert body["error"]["code"] == ErrorCode.SERVER_INTERNAL_ERROR


def test_unhandled_exception_does_not_log_secret_message(
    error_app: FastAPI,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """Traceback frame metadata is logged without secret-bearing data.

    A path *parameter's value* can be just as sensitive as the
    exception message, so the log must record the route template
    (``/leaky/{token}``) rather than the resolved path
    (``/leaky/path-secret-value``).
    """
    secrets = {
        "synthetic-bearer-token",
        "synthetic-cookie-session-secret",
        "synthetic-password-value",
        "synthetic-token-shaped-value-1234567890abcdef",
    }
    path_secret = "path-secret-value"

    router = APIRouter()

    @router.post("/leaky/{token}")
    async def leaky(token: str, request: Request) -> None:
        payload = await request.json()
        raise RuntimeError(
            "Bearer synthetic-bearer-token "
            f"cookie=synthetic-cookie-session-secret "
            f"password={payload['password']} "
            "synthetic-token-shaped-value-1234567890abcdef"
        )

    error_app.include_router(router)
    client = TestClient(error_app, raise_server_exceptions=False)

    with caplog.at_level(logging.ERROR, logger="app.api.errors"):
        response = client.post(
            f"/leaky/{path_secret}",
            headers={
                "Authorization": "Bearer synthetic-bearer-token",
                "Cookie": "session=synthetic-cookie-session-secret",
                "X-Request-ID": "untrusted-request-id-sentinel",
            },
            json={"password": "synthetic-password-value"},
        )

    assert response.status_code == 500
    assert path_secret not in response.text
    assert all(secret not in response.text for secret in secrets)
    assert "X-Request-ID" in response.headers
    request_id = response.headers["X-Request-ID"]
    assert re.fullmatch(r"[0-9a-f]{32}", request_id)
    assert request_id != "untrusted-request-id-sentinel"

    app_records = [
        record for record in caplog.records if record.name == "app.api.errors"
    ]
    assert len(app_records) >= 1
    for record in app_records:
        message = record.getMessage()
        assert path_secret not in message
        assert request_id in message
        assert "method=POST" in message
        assert "traceback=" in message
        assert record.exc_info is None
        assert not record.exc_text

    assert all(
        secret not in record.getMessage()
        for secret in secrets
        for record in caplog.records
    )
    assert all(secret not in caplog.text for secret in secrets)
    assert path_secret not in caplog.text
    assert "untrusted-request-id-sentinel" not in caplog.text

    assert "RuntimeError" in caplog.text
    assert any(
        "/leaky/{token}" in record.getMessage() for record in app_records
    )
    assert any(
        "test_error_envelope.py" in record.getMessage()
        for record in app_records
    )
    traceback_summary = next(
        record.getMessage().split("traceback=", 1)[1] for record in app_records
    )
    assert " -> " in traceback_summary
    assert traceback_summary.index("errors.py:") < traceback_summary.index(
        "test_error_envelope.py:"
    )


def test_three_error_codes_are_distinct_non_empty_strings(
    error_client: TestClient,
) -> None:
    """API-AC07: validation (422), not-found (404) and unhandled
    (500) errors each carry a distinct, non-empty ``error.code``.
    """
    validation_response = error_client.get("/validate/not-an-int")
    missing_response = error_client.get("/missing")
    boom_response = error_client.get("/boom")

    assert validation_response.status_code == 422
    assert missing_response.status_code == 404
    assert boom_response.status_code == 500

    validation_code = validation_response.json()["error"]["code"]
    missing_code = missing_response.json()["error"]["code"]
    boom_code = boom_response.json()["error"]["code"]

    for code in (validation_code, missing_code, boom_code):
        assert isinstance(code, str)
        assert code != ""

    assert len({validation_code, missing_code, boom_code}) == 3
    assert validation_code == ErrorCode.REQUEST_VALIDATION_FAILED
    assert missing_code == ErrorCode.RESOURCE_NOT_FOUND
    assert boom_code == ErrorCode.SERVER_INTERNAL_ERROR


def test_error_codes_follow_dot_namespace_pattern(
    error_client: TestClient,
) -> None:
    """API-AC09: the three codes triggered above, and every
    ``ErrorCode`` member, match the dot-namespace regex.
    """
    validation_code = error_client.get("/validate/not-an-int").json()["error"][
        "code"
    ]
    missing_code = error_client.get("/missing").json()["error"]["code"]
    boom_code = error_client.get("/boom").json()["error"]["code"]

    for code in (validation_code, missing_code, boom_code):
        assert DOT_NAMESPACE_RE.match(code)

    for member in ErrorCode:
        assert DOT_NAMESPACE_RE.match(member.value)


def test_http_exception_preserves_status_and_headers(
    error_client: TestClient,
) -> None:
    """The StarletteHTTPException handler keeps the framework's
    status code and headers (e.g. 405 Allow) while still emitting
    the shared envelope with a ``request.*`` code, since 405 is
    not one of the three formal codes.
    """
    response = error_client.post("/get-only")

    assert response.status_code == 405
    assert "allow" in {k.lower() for k in response.headers}
    assert (
        response.json()["error"]["code"] == ErrorCode.REQUEST_VALIDATION_FAILED
    )


def test_explicit_http_exception_404_maps_to_resource_not_found() -> None:
    """A directly raised StarletteHTTPException(404) also maps to
    ``resource.not_found``, matching the framework-raised case.
    """
    router = APIRouter()

    @router.get("/explicit-404")
    def explicit_404() -> None:
        raise StarletteHTTPException(status_code=404)

    app = FastAPI()
    register_error_handlers(app)
    app.include_router(router)
    client = TestClient(app)

    response = client.get("/explicit-404")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == ErrorCode.RESOURCE_NOT_FOUND


def test_description_mapping_matches_error_code_members() -> None:
    """API-AC10a: ``build_error_code_descriptions`` is the single
    source of truth for ``ERROR_CODE_DESCRIPTIONS``; its keys match
    ``ErrorCode`` exactly.
    """
    produced = build_error_code_descriptions(ErrorCode)

    assert set(produced) == {member.value for member in ErrorCode}
    assert produced == ERROR_CODE_DESCRIPTIONS


def test_description_mapping_tracks_test_only_enum_changes() -> None:
    """API-AC10b: adding or removing a member from a test-only
    enum changes the generation function's output accordingly,
    proving the mapping is not a separately hand-maintained table.
    """
    superset = build_error_code_descriptions(SupersetCode)
    swapped = build_error_code_descriptions(SwappedCode)

    assert set(superset) == {member.value for member in SupersetCode}
    assert "resource.conflict" in superset
    assert "resource.conflict" not in ERROR_CODE_DESCRIPTIONS

    assert set(swapped) == {member.value for member in SwappedCode}
    assert "server.config_error" in swapped
    assert "server.internal_error" not in swapped


def test_no_hand_written_error_code_table_exists() -> None:
    """API-AC10c: no file in the repository looks like a
    hand-maintained error-code table kept separate from the
    generation function. Judged by content (does the file mention
    every code?), not by filename, so a table such as
    ``docs/api-error-reference.md`` cannot slip past a filename-only
    check.
    """
    repo_root = Path(__file__).resolve().parents[3]

    result = subprocess.run(
        ["git", "ls-files"],
        cwd=repo_root,
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, f"git ls-files failed: {result.stderr}"

    tracked_paths = [p for p in result.stdout.splitlines() if p]

    files: dict[str, str] = {}
    for rel_path in tracked_paths:
        abs_path = repo_root / rel_path
        try:
            files[rel_path] = abs_path.read_text(errors="ignore")
        except (OSError, UnicodeDecodeError):
            # Unreadable or binary files cannot contain a
            # hand-written error-code table; skip them.
            continue

    # RG-S03: prove the scan actually looked at files, so a scan
    # that silently finds nothing cannot masquerade as a pass.
    assert len(files) > 0

    codes = {member.value for member in ErrorCode}
    offending = _find_hand_written_tables(files, codes)

    assert offending == []


def test_find_hand_written_tables_flags_content_based_table() -> None:
    """A file outside the exemption list is flagged when its
    content mentions every error code, regardless of its filename.
    """
    codes = {member.value for member in ErrorCode}
    files = {
        "docs/api-error-reference.md": (
            "| code | meaning |\n"
            "| request.validation_failed | invalid request |\n"
            "| resource.not_found | missing resource |\n"
            "| server.internal_error | server failure |\n"
        )
    }

    assert _find_hand_written_tables(files, codes) == [
        "docs/api-error-reference.md"
    ]


def test_find_hand_written_tables_ignores_partial_mentions() -> None:
    """A file mentioning only one of the three codes in passing is
    not a table and must not be flagged.
    """
    codes = {member.value for member in ErrorCode}
    files = {"docs/other.md": "See resource.not_found for details."}

    assert _find_hand_written_tables(files, codes) == []


def test_find_hand_written_tables_exempts_allowed_files() -> None:
    """Every exempted path is skipped even when its content
    mentions all three codes, since these files define or verify
    the convention rather than duplicate it.
    """
    codes = {member.value for member in ErrorCode}
    files = {
        path: (
            "request.validation_failed resource.not_found "
            "server.internal_error"
        )
        for path in ALLOWED_CODE_MENTIONS
    }

    assert _find_hand_written_tables(files, codes) == []


def test_find_hand_written_tables_detects_single_code_data_formats() -> None:
    """API-AC10c regression: a table naming even a single code is
    still a duplicated mapping, and Markdown is not the only shape
    a hand-written table can take -- key/value and CSV-shaped rows
    in other document/data formats, and in Python source itself,
    must be caught too. Checked against representative positive
    and negative cases in one place, each asserted individually.
    """
    codes = {member.value for member in ErrorCode}

    # (1) A single-row Markdown table naming only one code.
    assert _find_hand_written_tables(
        {"docs/api-error-reference.md": "| resource.not_found | x |\n"},
        codes,
    ) == ["docs/api-error-reference.md"]

    # (2) A YAML key/value lookup.
    assert _find_hand_written_tables(
        {"config/errors.yaml": "resource.not_found: Not found\n"},
        codes,
    ) == ["config/errors.yaml"]

    # (3) A JSON object.
    assert _find_hand_written_tables(
        {"docs/errors.json": '{"server.internal_error": "x"}'},
        codes,
    ) == ["docs/errors.json"]

    # (4) A CSV row.
    assert _find_hand_written_tables(
        {"docs/errors.csv": "request.validation_failed,bad"},
        codes,
    ) == ["docs/errors.csv"]

    # (5) Plain prose mentioning a code -- not a table.
    assert (
        _find_hand_written_tables(
            {"docs/guide.md": "失敗時回傳 `resource.not_found`。"},
            codes,
        )
        == []
    )

    # (6) An exempted document containing a real table row.
    assert (
        _find_hand_written_tables(
            {
                "docs/specs/api-conventions/plan.md": (
                    "| resource.not_found | plan table |\n"
                )
            },
            codes,
        )
        == []
    )

    # (7) A hand-written table hiding in Python source (a plain
    # dict literal) is now caught, not blanket-excluded by
    # extension.
    assert _find_hand_written_tables(
        {"backend/app/foo.py": '{"resource.not_found": "x"}'},
        codes,
    ) == ["backend/app/foo.py"]

    # (8) A separate Python module keeping its own hand-written
    # code -> description mapping is exactly the duplicated table
    # this check exists to catch.
    assert _find_hand_written_tables(
        {
            "backend/app/duplicate_error_codes.py": (
                "ERROR_CODE_DESCRIPTIONS = "
                '{"request.validation_failed": "..."}'
            )
        },
        codes,
    ) == ["backend/app/duplicate_error_codes.py"]

    # (9) An ordinary test assertion that merely checks a response
    # body's code is not a lookup table -- the code is followed by
    # a closing quote and braces (``"}}``), not ``:``, ``=`` or
    # ``,``.
    assert (
        _find_hand_written_tables(
            {
                "backend/tests/contract/test_other.py": (
                    'assert body == {"error": {"code": "resource.not_found"}}'
                )
            },
            codes,
        )
        == []
    )

    # (10) The formal definition itself contains lines shaped like
    # a lookup table (each enum member is a quoted code followed by
    # a comma) but is exempted by path, not by extension.
    assert (
        _find_hand_written_tables(
            {
                "backend/app/api/errors.py": (
                    '"request.validation_failed",\n'
                    '"resource.not_found",\n'
                    '"server.internal_error",\n'
                )
            },
            codes,
        )
        == []
    )


def test_audit_event_mentions_are_not_error_code_tables() -> None:
    """FEV-R14：同名事件的呼叫、集合與事件目錄不是錯誤碼表。"""
    files = {
        "backend/app/services/audit.py": '    "evidence.photo_deleted",',
        "backend/app/services/evidence.py": '    "evidence.photo_deleted",',
        "backend/tests/api/test_evidence_mutations.py": (
            '    "delete": "evidence.photo_deleted",'
        ),
        "backend/tests/services/test_audit.py": (
            '    "evidence.photo_deleted",'
        ),
        "docs/specs/audit-log/spec.md": (
            "| `evidence.photo_deleted` | 成功刪除 | "
            "`evidence`／照片 UUID | always_write | 舊值 | 空值 |"
        ),
    }
    assert _find_hand_written_tables(files, ErrorCode) == []


def test_audit_paths_still_reject_real_error_code_tables() -> None:
    """API-AC10c：事件例外不可掩蓋同檔真正的錯誤碼對照表。"""
    paths = (
        "backend/app/services/audit.py",
        "backend/app/services/evidence.py",
        "backend/tests/api/test_evidence_mutations.py",
        "backend/tests/services/test_audit.py",
        "docs/specs/audit-log/spec.md",
    )
    for path in paths:
        for row in (
            '{"evidence.photo_deleted": "deleted error"}',
            "| `evidence.photo_deleted` | deleted error |",
            "evidence.photo_deleted,deleted error",
            "| resource.not_found | missing |",
        ):
            assert _find_hand_written_tables({path: row}, ErrorCode) == [path]


def test_result_rule_errors_preserve_details_and_safe_field_contract():
    """CMV-D18：欄位錯誤維持頂層 fields，不混入 details 物件。"""
    from fastapi.testclient import TestClient

    from app.api.errors import FieldErrorCode
    from app.services.inspection_results import validate_result

    probe = FastAPI()
    register_error_handlers(probe)

    @probe.post("/result-probe")
    def invalid_result():
        return validate_result({"outcome": "FAIL"}, [])

    response = TestClient(probe).post("/result-probe")
    assert response.status_code == 422
    assert response.json() == {
        "error": {
            "code": ErrorCode.INSPECTION_RESULT_INVALID.value,
            "fields": [
                {"path": "/severity", "code": FieldErrorCode.REQUIRED.value},
                {"path": "/comment", "code": FieldErrorCode.REQUIRED.value},
            ],
        }
    }
