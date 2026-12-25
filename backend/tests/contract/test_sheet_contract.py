"""查驗單（SHT）API 契約：後端 schema 與前端共用同一批範例。

單一事實來源是 `app/schemas/inspection_sheet.py`。這個檔案做三件事：

1. 從 schema 產生前端的型別、驗證用形狀與端點表
   （`frontend/src/sheets/contract.generated.ts`）；已提交的檔案與
   現場產生的不同時測試失敗，所以後端改欄位卻沒更新前端會被擋下。
   更新方式：在 `backend` 目錄執行
   `PYTHONPATH=. uv run python tests/contract/test_sheet_contract.py --write`
   （輸出已符合 prettier 格式，不需再格式化）。
2. 用 schema 驗證 `frontend/src/sheets/fixtures/` 的 JSON 範例；前端
   測試用同一批範例驗證它的型別與 client，所以範例是兩邊共同的契約。
3. 守住傳輸格式（時間、日期、數量、列舉、多餘欄位）與端點覆蓋數。
"""

import json
import re
import sys
from collections.abc import Iterator
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from pydantic import BaseModel, RootModel, ValidationError

from app.schemas import inspection_sheet as sheets
from app.schemas.inspection_sheet import ENDPOINTS, ERROR_MODELS

REPO = Path(__file__).resolve().parents[3]
SHEETS_DIR = REPO / "frontend" / "src" / "sheets"
FIXTURES = SHEETS_DIR / "fixtures"
GENERATED = SHEETS_DIR / "contract.generated.ts"
SPEC = REPO / "docs" / "specs" / "inspection-sheet" / "spec.md"

BANNER = (
    "// 由 backend/tests/contract/test_sheet_contract.py 從\n"
    "// backend/app/schemas/inspection_sheet.py 產生，請勿手改。\n"
    "// 更新：在 backend 目錄執行\n"
    "// `PYTHONPATH=. uv run python "
    "tests/contract/test_sheet_contract.py --write`。\n"
)


# --------------------------------------------------------------------
# 從 schema 取得所有模型
# --------------------------------------------------------------------


def _root_models() -> list[type[BaseModel]]:
    roots: list[type[BaseModel]] = []
    for endpoint in ENDPOINTS:
        for model in (
            endpoint.query,
            endpoint.request,
            endpoint.response,
            endpoint.conflict,
        ):
            if model is not None and model not in roots:
                roots.append(model)
    for model in ERROR_MODELS:
        if model not in roots:
            roots.append(model)
    return roots


def _collect_schemas() -> dict[str, dict[str, Any]]:
    """名稱 → JSON schema（含列舉）；每個模型都只用 validation 模式。

    契約模型的回應欄位一律必填，因此兩種模式的差別（預設值）不影響
    線上形狀，單一模式即可。
    """
    collected: dict[str, dict[str, Any]] = {}
    for model in _root_models():
        schema = model.model_json_schema(
            mode="validation", ref_template="#/$defs/{model}"
        )
        defs = schema.pop("$defs", {})
        for name, definition in defs.items():
            collected.setdefault(name, definition)
        collected.setdefault(model.__name__, schema)
    return collected


def _type_string(schema: dict[str, Any], defs: dict[str, Any]) -> str:
    """把一段 JSON schema 轉成前端形狀字串（見 contract.ts 的說明）。"""
    if "$ref" in schema:
        return schema["$ref"].rsplit("/", 1)[-1]
    if "anyOf" in schema:
        return "|".join(_type_string(part, defs) for part in schema["anyOf"])
    kind = schema.get("type")
    if kind == "null":
        return "null"
    if kind == "string":
        return {
            "uuid": "uuid",
            "date": "date",
            "utc": "utc",
            "decimal": "decimal",
        }.get(schema.get("format", ""), "string")
    if kind == "integer":
        return "int"
    if kind == "number":
        return "number"
    if kind == "boolean":
        return "bool"
    if kind == "array":
        inner = _type_string(schema["items"], defs)
        if "|" in inner:
            raise AssertionError(f"union array items are unsupported: {inner}")
        return f"{inner}[]"
    if kind == "object":
        if "properties" in schema:
            raise AssertionError("inline objects are unsupported")
        return "record"
    if not schema or schema == {"title": schema.get("title")}:
        return "any"
    raise AssertionError(f"unsupported schema: {schema}")


# --------------------------------------------------------------------
# 產生 TypeScript（輸出刻意貼近 prettier 的格式）
# --------------------------------------------------------------------


def _quote(text: str) -> str:
    return "'" + text.replace("\\", "\\\\").replace("'", "\\'") + "'"


_IDENT = re.compile(r"^[A-Za-z_$][A-Za-z0-9_$]*$")


def _key(name: str) -> str:
    return name if _IDENT.match(name) else _quote(name)


def _array(items: list[str], indent: str, prefix: str, suffix: str) -> str:
    """陣列：放得下一行就一行，否則每個元素一行。"""
    one = f"{prefix}[{', '.join(items)}]{suffix}"
    if len(indent) + len(one) <= 79:
        return indent + one
    inner = "".join(f"{indent}  {item},\n" for item in items)
    return f"{indent}{prefix}[\n{inner}{indent}]{suffix}"


def _prop(indent: str, key: str, value: str, trailer: str = ",") -> str:
    # prettier 不會為了寬度把字串值換到下一行，所以一律單行。
    return f"{indent}{_key(key)}: {value}{trailer}\n"


def _ts_type(type_string: str) -> str:
    primitives = {
        "string": "string",
        "uuid": "string",
        "date": "string",
        "utc": "string",
        "decimal": "string",
        "int": "number",
        "number": "number",
        "bool": "boolean",
        "any": "unknown",
        "record": "Record<string, unknown>",
        "null": "null",
    }
    parts = []
    for part in type_string.split("|"):
        array = part.endswith("[]")
        base = part[:-2] if array else part
        ts = primitives.get(base, base)
        parts.append(f"{ts}[]" if array else ts)
    return " | ".join(parts)


def generate() -> str:  # noqa: C901 - 單純的串接
    schemas = _collect_schemas()
    enums = {n: s for n, s in schemas.items() if "enum" in s}
    models = {n: s for n, s in schemas.items() if "enum" not in s}
    out = [BANNER, "\nimport type { ModelShape } from './contract'\n"]

    out.append("\n// ---- 代碼列舉 ----\n")
    for name, schema in sorted(enums.items()):
        values = [_quote(v) for v in schema["enum"]]
        out.append(
            _array(values, "", f"export const {name} = ", " as const") + "\n"
        )
        out.append(f"export type {name} = (typeof {name})[number]\n\n")
    out.append("export const enums: Record<string, readonly string[]> = {\n")
    for name in sorted(enums):
        out.append(f"  {name},\n")
    out.append("}\n\n")
    out.append("// ---- 錯誤碼 ----\n")
    codes = [_quote(c) for c in sheets.ERROR_CODES]
    out.append(
        _array(codes, "", "export const SHEET_ERROR_CODES = ", " as const")
        + "\n"
    )
    out.append(
        "export type SheetErrorCode = (typeof SHEET_ERROR_CODES)[number]\n"
    )

    shapes: dict[str, str | tuple[dict[str, str], list[str]]] = {}
    out.append("\n// ---- 型別 ----\n")
    for name in sorted(models):
        schema = models[name]
        if schema.get("type") == "array":
            alias = _type_string(schema, schemas)
            shapes[name] = alias
            out.append(f"export type {name} = {_ts_type(alias)}\n\n")
            continue
        required = set(schema.get("required", []))
        fields: dict[str, str] = {}
        out.append(f"export interface {name} {{\n")
        for field, prop in schema["properties"].items():
            type_string = _type_string(prop, schemas)
            optional = field not in required
            fields[field] = type_string + ("?" if optional else "")
            mark = "?" if optional else ""
            out.append(f"  {_key(field)}{mark}: {_ts_type(type_string)}\n")
        out.append("}\n\n")
        shapes[name] = (fields, [])

    out.append("export interface Models {\n")
    for name in sorted(models):
        out.append(f"  {name}: {name}\n")
    out.append("}\n\n")

    out.append("// ---- 驗證用形狀（見 contract.ts）----\n")
    out.append("export const shapes: Record<string, ModelShape> = {\n")
    for name in sorted(shapes):
        shape = shapes[name]
        if isinstance(shape, str):
            out.append(_prop("  ", name, _quote(shape)))
            continue
        out.append(f"  {_key(name)}: {{\n")
        for field, type_string in shape[0].items():
            out.append(_prop("    ", field, _quote(type_string)))
        out.append("  },\n")
    out.append("}\n\n")

    out.append("// ---- 端點表（規格「端點總表」）----\n")
    out.append("export const endpoints = {\n")
    for endpoint in ENDPOINTS:
        out.append(f"  {_key(endpoint.id)}: {{\n")
        statuses = ", ".join(str(s) for s in endpoint.statuses)
        entries = {
            "n": str(endpoint.number),
            "method": _quote(endpoint.method),
            "path": _quote(endpoint.path),
            "permission": _quote(endpoint.permission),
            "statuses": f"[{statuses}]",
            "query": _optional_name(endpoint.query),
            "request": _optional_name(endpoint.request),
            "response": _optional_name(endpoint.response),
            "conflict": _optional_name(endpoint.conflict),
            "idempotent": "true" if endpoint.idempotent else "false",
            "multipart": "true" if endpoint.multipart else "false",
        }
        for key, value in entries.items():
            out.append(_prop("    ", key, value))
        out.append("  },\n")
    out.append("} as const\n")
    return "".join(out)


def _optional_name(model: type[BaseModel] | None) -> str:
    return "null" if model is None else _quote(model.__name__)


# --------------------------------------------------------------------
# 範例檔
# --------------------------------------------------------------------


def _load(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _fixture_files(endpoint_id: str, kind: str) -> list[Path]:
    """`<id>.<kind>.json` 與 `<id>.<kind>.<變體>.json`。"""
    return sorted(
        path
        for path in FIXTURES.glob(f"{endpoint_id}.{kind}*.json")
        if path.name == f"{endpoint_id}.{kind}.json"
        or path.name.startswith(f"{endpoint_id}.{kind}.")
    )


def _fixture_cases() -> Iterator[tuple[str, type[BaseModel], Path]]:
    for endpoint in ENDPOINTS:
        for kind, model in (
            ("query", endpoint.query),
            ("request", endpoint.request),
            ("response", endpoint.response),
        ):
            if model is None:
                continue
            for path in _fixture_files(endpoint.id, kind):
                yield endpoint.id, model, path
        if endpoint.conflict is not None:
            for path in _fixture_files(endpoint.id, "conflict"):
                yield endpoint.id, endpoint.conflict, path


def _error_cases() -> list[tuple[type[BaseModel], Path]]:
    cases = []
    for path in sorted((FIXTURES / "errors").glob("*.json")):
        model = getattr(sheets, path.name.split(".", 1)[0])
        cases.append((model, path))
    return cases


def _case_id(case: tuple[Any, ...]) -> str:
    return case[-1].name


# --------------------------------------------------------------------
# 測試
# --------------------------------------------------------------------


def test_generated_typescript_is_current() -> None:
    """前端的型別、形狀與端點表必須與 schema 一致。"""
    assert GENERATED.exists(), "先執行 --write 產生 contract.generated.ts"
    committed = GENERATED.read_text(encoding="utf-8")
    assert committed == generate(), (
        "frontend/src/sheets/contract.generated.ts 與後端 schema 不同步："
        "在 backend 執行 `PYTHONPATH=. uv run python "
        "tests/contract/test_sheet_contract.py --write`。"
    )


def test_registry_covers_the_spec_endpoint_table() -> None:
    """規格端點總表 52 列、53 個操作，一個都不能漏。"""
    assert len(ENDPOINTS) == sheets.SPEC_OPERATIONS == 53
    assert {e.number for e in ENDPOINTS} == set(
        range(1, sheets.SPEC_ENDPOINT_ROWS + 1)
    )
    assert len({e.id for e in ENDPOINTS}) == len(ENDPOINTS)
    assert len({(e.method, e.path) for e in ENDPOINTS}) == len(ENDPOINTS)
    for endpoint in ENDPOINTS:
        assert endpoint.statuses, endpoint.id
        if endpoint.statuses[0] == 204:
            assert endpoint.response is None, endpoint.id
        else:
            assert endpoint.response is not None, endpoint.id
        if endpoint.method in {"GET", "DELETE"}:
            assert endpoint.request is None, endpoint.id
        path_params = set(re.findall(r"{(\w+)}", endpoint.path))
        assert path_params <= {
            "pid",
            "id",
            "zone_id",
            "batch_id",
            "item_id",
            "point_id",
            "deficiency_id",
        }, endpoint.id


_SPEC_ROW = re.compile(
    r"^\| (\d+) \| (GET|POST|PATCH|PUT|DELETE) \| (.+?) \|", re.MULTILINE
)


@pytest.mark.skipif(
    not SPEC.exists(), reason="inspection-sheet 規格尚未合併（#1302）"
)
def test_registry_matches_the_spec_table_when_the_spec_is_present() -> None:
    """規格合併後，登記表的方法與路徑要逐列對上規格。"""
    rows: dict[int, tuple[str, list[str]]] = {}
    for number, method, cell in _SPEC_ROW.findall(SPEC.read_text("utf-8")):
        paths = re.findall(r"`([^`]+)`", cell)
        rows[int(number)] = (method, paths)
    assert set(rows) == set(range(1, 53))
    for endpoint in ENDPOINTS:
        method, paths = rows[endpoint.number]
        assert endpoint.method == method, endpoint.id
        normalized = {
            p.replace("{pid}", "{pid}").replace("{id}", "{id}") for p in paths
        }
        tail = endpoint.path
        if endpoint.number == 48:
            # 兩個操作共用一列：`...:deactivate`、`:activate`。
            assert tail.rsplit(":", 1)[-1] in {"deactivate", "activate"}
            continue
        assert tail in normalized, (endpoint.id, normalized)


@pytest.mark.parametrize(
    "case", list(_fixture_cases()), ids=lambda case: case[2].name
)
def test_fixture_matches_schema_and_wire_format(
    case: tuple[str, type[BaseModel], Path],
) -> None:
    """共用範例通過 schema，且重新輸出後與檔案內容相同。"""
    _, model, path = case
    raw = _load(path)
    instance = model.model_validate(raw)
    dumped = json.loads(instance.model_dump_json(exclude_unset=True))
    assert dumped == raw, path.name


@pytest.mark.parametrize("case", _error_cases(), ids=lambda case: case[1].name)
def test_error_fixture_matches_schema(
    case: tuple[type[BaseModel], Path],
) -> None:
    """錯誤封包範例（欄位錯誤、409 帶目前內容）通過 schema。"""
    model, path = case
    raw = _load(path)
    instance = model.model_validate(raw)
    assert json.loads(instance.model_dump_json(exclude_unset=True)) == raw


def test_every_endpoint_has_fixtures_for_each_declared_shape() -> None:
    """每個端點的每個宣告形狀至少有一個共用範例。"""
    missing: list[str] = []
    for endpoint in ENDPOINTS:
        for kind, model in (
            ("query", endpoint.query),
            ("request", endpoint.request),
            ("response", endpoint.response),
            ("conflict", endpoint.conflict),
        ):
            if model is not None and not _fixture_files(endpoint.id, kind):
                missing.append(f"{endpoint.id}.{kind}")
    assert not missing, missing


def _walk(value: Any, seen: dict[str, set[str]]) -> None:
    if isinstance(value, RootModel):
        _walk(value.root, seen)
    elif isinstance(value, BaseModel):
        seen.setdefault(type(value).__name__, set()).update(
            value.model_fields_set
        )
        for name in value.model_fields_set:
            _walk(getattr(value, name), seen)
    elif isinstance(value, list):
        for item in value:
            _walk(item, seen)


def test_fixtures_exercise_every_field_of_every_model() -> None:
    """每個模型的每個欄位至少在一份範例中出現。

    這是漂移的另一半防線：schema 新增選填欄位但範例沒帶，前端就
    不會被迫更新，所以要求範例涵蓋所有欄位。
    """
    seen: dict[str, set[str]] = {}
    for _, model, path in _fixture_cases():
        _walk(model.model_validate(_load(path)), seen)
    for model, path in _error_cases():
        _walk(model.model_validate(_load(path)), seen)

    schemas = _collect_schemas()
    uncovered: list[str] = []
    for name, schema in schemas.items():
        if "enum" in schema or schema.get("type") == "array":
            continue
        for field in schema["properties"]:
            if field not in seen.get(name, set()):
                uncovered.append(f"{name}.{field}")
    assert not uncovered, uncovered


def test_enum_values_match_the_spec_code_table() -> None:
    """代碼列舉與規格「代碼列舉」一節逐字一致。"""
    assert [e.value for e in sheets.InspectionType] == [
        "INTAKE",
        "BUILD",
        "TEST",
    ]
    assert [e.value for e in sheets.Phase] == ["BEFORE", "DURING", "AFTER"]
    assert [e.value for e in sheets.SheetStatus] == [
        "DRAFT",
        "PENDING",
        "IN_PROGRESS",
        "COMPLETED",
        "CANCELLED",
    ]
    assert [e.value for e in sheets.Outcome] == ["PASS", "FAIL", "NA"]
    assert [e.value for e in sheets.Severity] == [
        "MINOR",
        "MODERATE",
        "SEVERE",
    ]
    assert [e.value for e in sheets.NaKind] == ["NONE", "CANNOT_MEASURE"]
    assert [e.value for e in sheets.ZoneKind] == ["ZONE", "WHOLE"]
    assert [e.value for e in sheets.FieldType] == [
        "text",
        "number",
        "datetime",
    ]
    assert [e.value for e in sheets.TimeRole] == ["START", "END"]
    assert [e.value for e in sheets.DeficiencyState] == [
        "OPEN",
        "IMPROVING",
        "IMPROVED",
    ]
    assert [e.value for e in sheets.Method] == [
        "RETURN",
        "EXCHANGE",
        "RECHECK",
        "REPAIR",
        "REWORK",
        "RETEST",
        "OTHER",
    ]
    assert [e.value for e in sheets.DeficiencyOrigin] == ["AUTO", "MANUAL"]
    assert {e.value for e in sheets.SheetAction} == {
        "edit",
        "dispatch",
        "assign",
        "start",
        "fill",
        "complete",
        "cancel",
        "restore",
        "delete",
        "correct_basics",
        "make_report",
    }
    assert [e.value for e in sheets.ListView] == [
        "ALL",
        "DRAFT",
        "PENDING",
        "IN_PROGRESS",
        "DEFICIENCY_OPEN",
        "OVERDUE",
        "COMPLETED",
        "COMPLETED_CLEAN",
        "VOIDED",
    ]


def test_error_codes_are_dot_namespaced_and_unique() -> None:
    """錯誤碼為 `<resource>.<reason>`，不重複。"""
    pattern = re.compile(r"^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$")
    assert len(set(sheets.ERROR_CODES)) == len(sheets.ERROR_CODES)
    assert all(pattern.match(code) for code in sheets.ERROR_CODES)


# ---- 傳輸格式 ----


def _sheet_raw() -> dict[str, Any]:
    return _load(FIXTURES / "sheets.get.response.json")


def test_unknown_and_missing_fields_are_rejected() -> None:
    raw = _sheet_raw()
    sheets.SheetDetail.model_validate(raw)
    with pytest.raises(ValidationError):
        sheets.SheetDetail.model_validate({**raw, "surprise": 1})
    missing = {k: v for k, v in raw.items() if k != "row_version"}
    with pytest.raises(ValidationError):
        sheets.SheetDetail.model_validate(missing)
    nested = {**raw, "progress": {**raw["progress"], "extra": 1}}
    with pytest.raises(ValidationError):
        sheets.SheetDetail.model_validate(nested)


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("created_at", "2026-12-21T02:05:00+00:00"),
        ("created_at", "2026-12-21T02:05:00.123Z"),
        ("created_at", 1766282700),
        ("due_date", "2026/12/31"),
        ("due_date", 20261231),
        ("id", 12345),
        ("row_version", "4"),
        ("has_record", "true"),
    ],
)
def test_wire_types_do_not_coerce(field: str, value: Any) -> None:
    raw = {**_sheet_raw(), field: value}
    with pytest.raises(ValidationError):
        sheets.SheetDetail.model_validate(raw)


@pytest.mark.parametrize("qty", ["24", "1.5", "0.001", "999999999.999"])
def test_received_qty_accepts_the_spec_precision(qty: str) -> None:
    model = sheets.LocationInput.model_validate(
        {"zone_id": None, "received_qty": qty}
    )
    assert model.received_qty == Decimal(qty)


@pytest.mark.parametrize(
    "qty",
    [
        "0",
        "-1",
        "0.0",
        "1.2345",
        "1234567890",
        "1e3",
        " 5",
        "",
        24,
        1.5,
    ],
)
def test_received_qty_rejects_out_of_spec_values(qty: Any) -> None:
    with pytest.raises(ValidationError):
        sheets.LocationInput.model_validate(
            {"zone_id": None, "received_qty": qty}
        )


def test_decimal_output_has_no_trailing_zeros() -> None:
    row = sheets.IntakeQuantityRow(
        name="避震器",
        unit="組",
        total_qty=Decimal("48.000"),
        sheet_count=3,
        unfinished_qty=Decimal("12.50"),
        return_or_exchange_count=1,
    )
    dumped = row.model_dump(mode="json")
    assert dumped["total_qty"] == "48"
    assert dumped["unfinished_qty"] == "12.5"
    with pytest.raises(ValidationError):
        sheets.IntakeQuantityRow.model_validate(
            {**dumped, "total_qty": "48.0"}
        )


def test_open_row_limits_follow_the_spec() -> None:
    zone = "6c1f0e0a-0000-4000-8000-000000000c01"
    base = _load(FIXTURES / "sheets.create_batch.request.json")["rows"][0]
    sheets.OpenRow.model_validate(base)
    too_long = {**base, "name": "水" * 129}
    with pytest.raises(ValidationError):
        sheets.OpenRow.model_validate(too_long)
    blank = {**base, "name": "   "}
    with pytest.raises(ValidationError):
        sheets.OpenRow.model_validate(blank)
    with pytest.raises(ValidationError):
        sheets.OpenRow.model_validate({**base, "locations": []})
    fifty_one = [{"zone_id": zone, "received_qty": None}] * 51
    with pytest.raises(ValidationError):
        sheets.OpenRow.model_validate({**base, "locations": fifty_one})
    with pytest.raises(ValidationError):
        sheets.OpenRow.model_validate({**base, "inspection_type": "OTHER"})
    with pytest.raises(ValidationError):
        sheets.OpenRow.model_validate({**base, "system": {"name": "x" * 65}})
    with pytest.raises(ValidationError):
        sheets.OpenRow.model_validate(
            {**base, "system": {"name": "空調", "code": "bad code!"}}
        )


def test_draft_put_requires_an_explicit_expected_version() -> None:
    sheets.DraftPut.model_validate({"expected_version": None})
    with pytest.raises(ValidationError):
        sheets.DraftPut.model_validate({"comment": "x"})
    with pytest.raises(ValidationError):
        sheets.DraftPut.model_validate(
            {"expected_version": None, "outcome": "MAYBE"}
        )


def test_zone_batch_is_limited_to_one_hundred_rows() -> None:
    rows = [{"name": f"位置{i}", "floor": None} for i in range(100)]
    sheets.ZoneBatchCreate.model_validate({"rows": rows})
    with pytest.raises(ValidationError):
        sheets.ZoneBatchCreate.model_validate(
            {"rows": [*rows, {"name": "多一個", "floor": None}]}
        )
    with pytest.raises(ValidationError):
        sheets.ZoneBatchCreate.model_validate({"rows": []})


def test_list_query_defaults_and_bounds() -> None:
    query = sheets.SheetListQuery.model_validate({})
    assert query.limit == 50
    assert query.view == sheets.ListView.ALL
    assert query.sort == sheets.ListSort.DEFAULT
    with pytest.raises(ValidationError):
        sheets.SheetListQuery.model_validate({"limit": 101})
    with pytest.raises(ValidationError):
        sheets.SheetListQuery.model_validate({"view": "EVERYTHING"})


if __name__ == "__main__":
    if "--write" in sys.argv:
        GENERATED.write_text(generate(), encoding="utf-8")
        print(f"wrote {GENERATED}")
    else:
        sys.stdout.write(generate())
