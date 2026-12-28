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
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Any, get_args

import pytest
from fastapi import FastAPI, Query
from fastapi.testclient import TestClient
from pydantic import BaseModel, RootModel, ValidationError

from app.api.errors import ErrorCode
from app.schemas import inspection_sheet as sheets
from app.schemas.inspection_sheet import (
    ENDPOINTS,
    ERROR_DETAILS,
    ERROR_MODELS,
)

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
    for model in (*ERROR_MODELS, *ERROR_DETAILS):
        if model not in roots:
            roots.append(model)
    return roots


def _collect_schemas() -> dict[str, dict[str, Any]]:
    """名稱 → JSON schema（含列舉）；每個模型都只用 validation 模式。

    保留新增選填欄位的相容語意；範例另以 exclude_unset 往返，明確區分
    省略與 null，不讓回應的預設值掩蓋欄位缺漏。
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
    line = f"{indent}{_key(key)}: {value}{trailer}"
    # prettier 對太長的「帶引號的鍵」會把值換到下一行；一般的鍵與字串值不會。
    if len(line) > 79 and not _IDENT.match(key):
        return f"{indent}{_key(key)}:\n{indent}  {value}{trailer}\n"
    return line + "\n"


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


def _input_constraints() -> dict[str, dict[str, dict[str, Any]]]:
    """把請求限制一併產生，避免 mock 手抄長度與數量限制後漂移。"""
    found: dict[str, dict[str, dict[str, Any]]] = {}
    keys = {
        "minLength",
        "maxLength",
        "minItems",
        "maxItems",
        "minimum",
        "maximum",
        "exclusiveMinimum",
        "exclusiveMaximum",
        "pattern",
    }

    def metadata_parts(annotation: Any) -> Iterator[Any]:
        yield annotation
        for part in get_args(annotation):
            yield from metadata_parts(part)

    def visit(annotation: Any) -> None:
        if not isinstance(annotation, type) or not issubclass(
            annotation, BaseModel
        ):
            for part in get_args(annotation):
                visit(part)
            return
        name = annotation.__name__
        if name in found:
            return
        found[name] = {}
        properties = annotation.model_json_schema().get("properties", {})
        for field_name, field in annotation.model_fields.items():
            schema = properties.get(field_name, {})
            variants = schema.get("anyOf", [schema])
            constraints = {
                key: value
                for variant in variants
                for key, value in variant.items()
                if key in keys
            }
            metadata = [*field.metadata, *metadata_parts(field.annotation)]
            if any(getattr(m, "strip_whitespace", False) for m in metadata):
                constraints["trim"] = True
            if constraints:
                found[name][field_name] = constraints
            visit(field.annotation)

    for endpoint in ENDPOINTS:
        for model in (endpoint.query, endpoint.request):
            if model is not None:
                visit(model)
    return {name: fields for name, fields in found.items() if fields}


def generate() -> str:  # noqa: C901 - 單純的串接
    schemas = _collect_schemas()
    enums = {n: s for n, s in schemas.items() if "enum" in s}
    models = {n: s for n, s in schemas.items() if "enum" not in s}
    out = [
        BANNER,
        "\nimport type { InputConstraint, ModelShape } from './contract'\n",
    ]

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

    out.append("// ---- 請求限制（與後端 schema 同源）----\n")
    out.append("export const inputConstraints: Record<\n")
    out.append("  string,\n  Record<string, InputConstraint>\n> = {\n")
    for name, model_constraints in sorted(_input_constraints().items()):
        out.append(f"  {name}: {{\n")
        for field, constraints in model_constraints.items():
            out.append(f"    {field}: {{\n")
            for key, value in sorted(constraints.items()):
                literal = (
                    _quote(value)
                    if isinstance(value, str)
                    else json.dumps(value)
                )
                out.append(_prop("      ", key, literal))
            out.append("    },\n")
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
    out.append("} as const\n\n")
    out.append("// ---- 有型別的 error.details（錯誤碼 → 模型）----\n")
    out.append("export const errorDetails: Record<string, string> = {\n")
    for model in ERROR_DETAILS:
        endpoints = getattr(
            model,
            "error_endpoints",
            (model.error_endpoint,),  # type: ignore[attr-defined]
        )
        for endpoint_id in endpoints:
            key = f"{endpoint_id}|{model.error_code}"  # type: ignore[attr-defined]
            out.append(_prop("  ", key, _quote(model.__name__)))
    out.append("}\n")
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


@pytest.mark.parametrize("level", ["row", "location", "system"])
@pytest.mark.parametrize(
    "field", ["status", "plan_id", "row_version", "completed_by"]
)
def test_open_contract_rejects_unknown_nested_fields(level, field) -> None:
    """開單三層模型皆為封閉白名單，不能自報狀態與完成資訊。"""
    body = json.loads(
        (FIXTURES / "sheets.create_batch.request.json").read_text()
    )
    row = body["rows"][0]
    target = {
        "row": row,
        "location": row["locations"][0],
        "system": row["system"],
    }[level]
    target[field] = "COMPLETED"
    with pytest.raises(ValidationError) as caught:
        sheets.OpenBatchRequest.model_validate(body)
    errors = caught.value.errors()
    assert len(errors) == 1
    assert errors[0]["type"] == "extra_forbidden"
    assert errors[0]["loc"][-1] == field


def test_generated_typescript_is_current() -> None:
    """前端的型別、形狀與端點表必須與 schema 一致。"""
    assert GENERATED.exists(), "先執行 --write 產生 contract.generated.ts"
    committed = GENERATED.read_text(encoding="utf-8")
    assert committed == generate(), (
        "frontend/src/sheets/contract.generated.ts 與後端 schema 不同步："
        "在 backend 執行 `PYTHONPATH=. uv run python "
        "tests/contract/test_sheet_contract.py --write`。"
    )


def test_template_preview_contract() -> None:
    """加入前能讀完整內容；未要求內容時仍可只回摘要。"""
    query = sheets.TemplateListQuery.model_validate({"include": "points"})
    assert query.model_dump(mode="json")["include"] == "points"
    with pytest.raises(ValidationError):
        sheets.TemplateListQuery.model_validate({"include": "unknown"})
    point = _load(FIXTURES / "checklists.create.response.json")[
        "inspection_points"
    ][0]
    raw = _load(FIXTURES / "templates.list.response.json")
    raw["items"][0].update(
        instruction="DEMO", inspection_points=[point], point_count=1
    )
    parsed = sheets.TemplateOptionPage.model_validate(raw)
    preview = parsed.items[0].inspection_points
    assert preview is not None
    assert preview[0].title == point["title"]
    assert parsed.items[0].instruction == "DEMO"


def test_input_constraints_include_nested_and_nullable_limits() -> None:
    """mock 的限制含子模型與可空分支，且保留 trim 後再驗證語意。"""
    constraints = _input_constraints()
    assert constraints["ZoneCreate"]["name"] == {
        "minLength": 1,
        "maxLength": 128,
        "trim": True,
    }
    assert constraints["SheetPatch"]["name"]["trim"] is True
    assert constraints["OpenBatchRequest"]["rows"]["maxItems"] == 200
    assert constraints["OpenRow"]["locations"]["minItems"] == 1
    assert constraints["DraftMeasurement"]["value"]["maxLength"] == 500


def test_point_and_field_identity_is_optional_but_typed() -> None:
    """建立省略 id；編輯可帶回穩定識別，非法 UUID 不可送入。"""
    raw = _load(FIXTURES / "checklists.update.request.identity.json")
    parsed = sheets.ChecklistPatch.model_validate(raw)
    assert parsed.inspection_points is not None
    assert parsed.inspection_points[0].id is not None
    for field in parsed.inspection_points[0].measurement_fields:
        assert field.id is not None
    raw["inspection_points"][0]["id"] = "invalid"
    with pytest.raises(ValidationError):
        sheets.ChecklistPatch.model_validate(raw)


def test_field_people_contract_preserves_activity_and_actual_starter() -> None:
    """FUI-R02／R04：現場顯示物件不含 ID，動作回應可讀開始者快照。"""
    raw = _load(FIXTURES / "field.sheets.get.response.json")
    detail = sheets.FieldSheetDetail.model_validate(raw)
    assert detail.suggested_assignee is not None
    assert detail.suggested_assignee.is_active is False
    assert detail.started_by is not None
    assert detail.started_by.name_zh == "DEMO 開始者"
    raw["started_by"]["id"] = raw["id"]
    with pytest.raises(ValidationError):
        sheets.FieldSheetDetail.model_validate(raw)
    started = sheets.Sheet.model_validate(
        _load(FIXTURES / "sheets.start.response.json")
    )
    assert started.started_by_user is not None
    assert started.started_by_user.name_zh == "DEMO 開始者"


def _spec() -> str:
    """規格全文。規格是錨點：檔案不存在時測試失敗，不跳過。"""
    assert SPEC.exists(), f"找不到規格 {SPEC.relative_to(REPO)}"
    return SPEC.read_text(encoding="utf-8")


def _section(text: str, start: str, end: str) -> str:
    assert start in text, f"規格缺少段落「{start}」"
    first = text.index(start)
    assert end in text[first:], f"規格缺少段落「{end}」"
    return text[first : text.index(end, first + len(start))]


# 規格端點總表現有 53 列；低於這個數字代表解析壞了或規格被刪減。
MIN_SPEC_ROWS = 50
MIN_SPEC_ERROR_CODES = 30
REQUIRED_SPEC_ERROR_CODES = frozenset(
    {
        "inspection_task.version_conflict",
        "inspection_task.undo_blocked",
        "inspection_task.batch_too_large",
        "project_zone.in_use",
        "request.validation_failed",
    }
)

_SPEC_ROW = re.compile(
    r"^\| (\d+) \| (GET|POST|PATCH|PUT|DELETE) \| (.+?) \| (.+?) \| (.+?) \|$",
    re.MULTILINE,
)


def _parse_rows(text: str) -> dict[int, tuple[str, list[str], str]]:
    """解析端點總表；解析不出足夠的列就失敗，不當成「沒有要求」。"""
    rows: dict[int, tuple[str, list[str], str]] = {}
    for number, method, path, _, permission in _SPEC_ROW.findall(text):
        rows[int(number)] = (
            method,
            re.findall(r"`([^`]+)`", path),
            permission,
        )
    assert len(rows) >= MIN_SPEC_ROWS, f"只解析到 {len(rows)} 列端點"
    assert set(rows) == set(range(1, max(rows) + 1)), "端點列號不連續"
    return rows


def _spec_rows() -> dict[int, tuple[str, list[str], str]]:
    return _parse_rows(_spec())


def test_registry_matches_the_spec_endpoint_table() -> None:
    """登記表逐列對上規格端點總表：方法、路徑、列數與操作數。"""
    rows = _spec_rows()
    assert set(rows) == set(range(1, len(rows) + 1))
    assert {e.number for e in ENDPOINTS} == set(rows)
    expected_operations = sum(
        max(len(paths), 1) for _, paths, _ in rows.values()
    )
    # 第 48 列把停用與恢復寫在同一列的兩個路徑。
    assert len(ENDPOINTS) == expected_operations
    assert len({e.id for e in ENDPOINTS}) == len(ENDPOINTS)
    assert len({(e.method, e.path) for e in ENDPOINTS}) == len(ENDPOINTS)
    for endpoint in ENDPOINTS:
        method, paths, permission = rows[endpoint.number]
        assert endpoint.method == method, endpoint.id
        # 第 48 列把「:deactivate」與「:activate」寫在同一格。
        suffix = ":" + endpoint.path.rsplit(":", 1)[-1]
        assert any(
            endpoint.path == path
            or (endpoint.number == 48 and path.endswith(suffix))
            for path in paths
        ), (endpoint.id, paths)
        if not endpoint.permission.startswith(("role:", "admin_")):
            # 只寫角色或「同上」的列不重複寫碼；寫了碼的就要對得上。
            if "`" in permission and not permission.startswith("同上"):
                assert endpoint.permission in permission, (
                    endpoint.id,
                    permission,
                )
        assert endpoint.statuses, endpoint.id
        if endpoint.statuses[0] == 204:
            assert endpoint.response is None, endpoint.id
        else:
            assert endpoint.response is not None, endpoint.id
        if endpoint.id == "drafts.delete":
            # 丟棄暫存也必須做 CAS，其餘 DELETE 仍維持無本文契約。
            assert endpoint.request is sheets.DraftDelete
            assert endpoint.conflict is sheets.DraftConflict
        elif endpoint.method in {"GET", "DELETE"}:
            assert endpoint.request is None, endpoint.id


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
    _check_details(raw)


def _details_models() -> dict[str, type[BaseModel]]:
    """錯誤碼 → details 模型；每個錯誤碼只綁定一個端點。"""
    return {model.error_code: model for model in ERROR_DETAILS}  # type: ignore[attr-defined]


def test_details_models_are_bound_to_one_endpoint_each() -> None:
    """details 以唯一錯誤碼綁定；端點可明列共用同一 shape。"""
    endpoint_ids = {endpoint.id for endpoint in ENDPOINTS}
    codes = [model.error_code for model in ERROR_DETAILS]  # type: ignore[attr-defined]
    assert len(set(codes)) == len(codes)
    for model in ERROR_DETAILS:
        endpoints = getattr(
            model,
            "error_endpoints",
            (model.error_endpoint,),  # type: ignore[attr-defined]
        )
        assert set(endpoints) <= endpoint_ids, model
    generated = generate()
    assert (
        "checklists.preview_change|project_inspection_item.changed"
        in generated
    )
    assert "checklists.update|project_inspection_item.changed" in generated
    # 單張動作的 invalid_transition 沒有 details，只有批次派出有。
    bound = _details_models()["inspection_task.invalid_transition"]
    assert getattr(bound, "error_endpoint") == "sheets.dispatch_batch"  # noqa: B009


def _check_details(raw: dict[str, Any]) -> None:
    """有型別的 details 必須通過各自的模型。"""
    error = raw.get("error", {})
    model = _details_models().get(error.get("code", ""))
    if model is not None:
        model.model_validate(error["details"])


def test_every_typed_details_model_has_an_error_fixture() -> None:
    """規格有帶 details 的錯誤碼，每一個都有範例。"""
    seen = {_load(path)["error"]["code"] for _, path in _error_cases()}
    missing = set(_details_models()) - seen
    assert not missing, missing
    spec = _spec()
    for code in _details_models():
        assert code in spec, code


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
        raw = _load(path)
        _walk(model.model_validate(raw), seen)
        details = _details_models().get(raw["error"]["code"])
        if details is not None:
            _walk(details.model_validate(raw["error"]["details"]), seen)

    schemas = _collect_schemas()
    uncovered: list[str] = []
    for name, schema in schemas.items():
        if "enum" in schema or schema.get("type") == "array":
            continue
        for field in schema["properties"]:
            if field not in seen.get(name, set()):
                uncovered.append(f"{name}.{field}")
    assert not uncovered, uncovered


_SPEC_ENUMS: dict[str, type] = {
    "inspection_type": sheets.InspectionType,
    "phase": sheets.Phase,
    "status": sheets.SheetStatus,
    "outcome": sheets.Outcome,
    "severity": sheets.Severity,
    "na_kind": sheets.NaKind,
    "kind": sheets.ZoneKind,
    "field_type": sheets.FieldType,
    "time_role": sheets.TimeRole,
    "state": sheets.FollowUpState,
    "method": sheets.Method,
    "origin": sheets.DeficiencyOrigin,
}


def _parse_enums(text: str) -> dict[str, list[str]]:
    """解析「代碼列舉」表；缺任何一個要比對的列舉或值是空的都失敗。"""
    table = _section(text, "### 代碼列舉", "### 升級與保護")
    parsed: dict[str, list[str]] = {}
    for _, name, cell in re.findall(
        r"^\| (.+?) `(\w+)` \| (.+?) \|", table, re.M
    ):
        parsed[name] = re.findall(r"`([^`]+)`", cell.split("（")[0])
    assert len(parsed) >= len(_SPEC_ENUMS), f"只解析到 {sorted(parsed)}"
    missing = set(_SPEC_ENUMS) - set(parsed)
    assert not missing, f"規格列舉表缺少 {sorted(missing)}"
    empty = [name for name in _SPEC_ENUMS if not parsed[name]]
    assert not empty, f"列舉值解析為空：{empty}"
    return parsed


def test_enum_values_match_the_spec_code_table() -> None:
    """代碼列舉由規格「代碼列舉」表解析，不在測試內寫第二份。"""
    parsed = _parse_enums(_spec())
    for name, enum in _SPEC_ENUMS.items():
        assert [e.value for e in enum] == parsed[name], name  # type: ignore[attr-defined]
    # 缺失狀態另有「無紀錄＝OPEN」。
    assert [e.value for e in sheets.DeficiencyState] == [
        "OPEN",
        *parsed["state"],
    ]


def _spec_error_codes(text: str) -> set[str]:
    """規格 API 契約一節裡，緊接在狀態碼或「＝」後面的錯誤碼。"""
    api = _section(text, "## API 契約", "## 貼上格式")
    first = api.index("### 端點總表")
    api = api[:first] + api[api.index("沿用不改的端點") :]
    codes = set(
        re.findall(
            r"\b(?:403|404|409|422|503)\b[^`\n]{0,6}`([a-z_]+\.[a-z_]+)`", api
        )
    )
    for line in api.splitlines():
        if "常見欄位錯誤碼" in line:
            codes |= set(re.findall(r"`([a-z_]+\.[a-z_]+)`", line))
        codes |= set(re.findall(r"`/[^`]+`＝`([a-z_]+\.[a-z_]+)`", line))
    codes = {code for code in codes if not code.startswith("error.")}
    assert len(codes) >= MIN_SPEC_ERROR_CODES, (
        f"只解析到 {len(codes)} 個錯誤碼"
    )
    absent = REQUIRED_SPEC_ERROR_CODES - codes
    assert not absent, f"解析不到必含的錯誤碼 {sorted(absent)}"
    return codes


def test_error_codes_are_dot_namespaced_and_match_the_spec() -> None:
    """錯誤碼為 `<resource>.<reason>`、不重複，並與規格雙向對得上。"""
    pattern = re.compile(r"^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$")
    assert len(set(sheets.ERROR_CODES)) == len(sheets.ERROR_CODES)
    assert all(pattern.match(code) for code in sheets.ERROR_CODES)
    text = _spec()
    # 規格寫了的錯誤碼，契約都要有。
    missing = _spec_error_codes(text) - set(sheets.ERROR_CODES)
    assert not missing, missing
    # 契約有的錯誤碼，規格裡都要提到（沿用的舊碼只寫短名）。
    unmentioned = {
        code
        for code in sheets.ERROR_CODES
        if code not in text and code.split(".", 1)[1] not in text
    }
    assert not unmentioned, unmentioned


@pytest.mark.parametrize(
    "parse",
    [_parse_rows, _parse_enums, _spec_error_codes],
    ids=["端點表", "列舉表", "錯誤碼"],
)
def test_spec_parsers_fail_instead_of_returning_nothing(parse: Any) -> None:
    """反例：空字串、無關文字與被截斷的規格都必須讓解析失敗。"""
    text = _spec()
    for broken in ("", "沒有任何表格的文字", text[: len(text) // 4]):
        with pytest.raises(AssertionError):
            parse(broken)


def test_spec_parsers_notice_a_table_that_lost_rows() -> None:
    """反例：把規格的表格列刪掉，對應的解析要失敗。"""
    text = _spec()
    no_rows = re.sub(_SPEC_ROW, "", text)
    with pytest.raises(AssertionError):
        _parse_rows(no_rows)
    no_state = re.sub(r"^\| 改善狀態 `state`.*$", "", text, flags=re.M)
    with pytest.raises(AssertionError):
        _parse_enums(no_state)
    no_codes = text.replace(
        ErrorCode.INSPECTION_TASK_UNDO_BLOCKED.value, "removed.code"
    )
    with pytest.raises(AssertionError):
        _spec_error_codes(no_codes)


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


# ---- 掛上 FastAPI 實跑：查詢字串與回應序列化 ----


def _client_query_string(query: dict[str, Any]) -> dict[str, str]:
    """與前端 client 相同的編碼：略過 null，布林寫成 true／false。"""
    return {
        key: (str(value).lower() if isinstance(value, bool) else str(value))
        for key, value in query.items()
        if value is not None
    }


def _query_app() -> FastAPI:
    app = FastAPI()
    for endpoint in ENDPOINTS:
        model = endpoint.query
        if model is None:
            continue

        def handler(
            q: Annotated[model, Query()],  # pyright: ignore[reportInvalidTypeForm]
        ) -> dict[str, Any]:
            return q.model_dump(mode="json", exclude_unset=True)

        app.get(f"/q/{endpoint.id}")(handler)
    return app


@pytest.mark.parametrize(
    "case",
    [case for case in _fixture_cases() if case[2].name.count(".query") == 1],
    ids=lambda case: case[2].name,
)
def test_query_models_parse_a_real_query_string(
    case: tuple[str, type[BaseModel], Path],
) -> None:
    """query string 一律是字串：數字與布林要能解析（不能被 Strict 擋下）。"""
    endpoint_id, _, path = case
    fixture = _load(path)
    response = TestClient(_query_app()).get(
        f"/q/{endpoint_id}", params=_client_query_string(fixture)
    )
    assert response.status_code == 200, response.text
    expected = {k: v for k, v in fixture.items() if v is not None}
    assert response.json() == expected


def test_list_query_rejects_values_the_spec_does_not_allow() -> None:
    client = TestClient(_query_app())
    url = "/q/sheets.list"
    assert (
        client.get(url, params={"dispatched_by_me": "false"}).status_code
        == 422
    )
    assert (
        client.get(url, params={"assignee_id": "someone"}).status_code == 422
    )
    assert client.get(url, params={"assignee_id": "NONE"}).status_code == 200
    assert client.get(url, params={"limit": "101"}).status_code == 422
    assert client.get(url, params={"limit": "abc"}).status_code == 422
    assert client.get(url, params={"surprise": "1"}).status_code == 422
    stats = "/q/sheets.stats"
    assert client.get(stats, params={"limit": "10"}).status_code == 422
    assert client.get(stats, params={"cursor": "x"}).status_code == 422
    # `view` 是統計的一個維度：合法值收、未知值拒。
    assert client.get(stats, params={"view": "PENDING"}).status_code == 200
    assert client.get(stats, params={"view": "NOPE"}).status_code == 422


def _response_app() -> tuple[FastAPI, list[tuple[str, Path]]]:
    app = FastAPI()
    routes: list[tuple[str, Path]] = []
    for index, (_, model, path) in enumerate(_fixture_cases()):
        if ".response" not in path.name:
            continue
        instance = model.model_validate(_load(path))

        def handler(value: BaseModel = instance) -> BaseModel:
            return value

        url = f"/r/{index}"
        app.get(url, response_model=model, response_model_exclude_unset=True)(
            handler
        )
        routes.append((url, path))
    return app, routes


def test_responses_leave_a_real_fastapi_route_as_the_fixture() -> None:
    """用 response_model 實跑：輸出與共用範例逐值相同。"""
    app, routes = _response_app()
    client = TestClient(app)
    expected = [c for c in _fixture_cases() if ".response" in c[2].name]
    assert len(routes) == len(expected) > 0
    for url, path in routes:
        response = client.get(url)
        assert response.status_code == 200, (path.name, response.text)
        assert response.json() == _load(path), path.name


def test_server_built_values_use_the_wire_format() -> None:
    """伺服端用 Python 物件組出的時間與數量，輸出仍是規格的格式。"""
    app = FastAPI()
    zone = timezone(timedelta(hours=8))

    @app.get("/match", response_model=sheets.DuplicateMatch)
    def match() -> sheets.DuplicateMatch:
        return sheets.DuplicateMatch(
            id=sheets.UUID("6c1f0e0a-0000-4000-8000-000000000001"),
            status=sheets.SheetStatus.DRAFT,
            assignee_name=None,
            created_at=datetime(2026, 12, 21, 10, 5, 0, 987654, tzinfo=zone),
        )

    @app.get("/qty", response_model=sheets.IntakeQuantityRow)
    def qty() -> sheets.IntakeQuantityRow:
        return sheets.IntakeQuantityRow(
            name="避震器",
            unit="組",
            total_qty=Decimal("48.000"),
            sheet_count=3,
            unfinished_qty=Decimal("12.50"),
            return_or_exchange_count=1,
        )

    client = TestClient(app)
    assert client.get("/match").json()["created_at"] == "2026-12-21T02:05:00Z"
    body = client.get("/qty").json()
    assert (body["total_qty"], body["unfinished_qty"]) == ("48", "12.5")
    # 沒有時區的時間不得默默當成 UTC。
    with pytest.raises(ValueError, match="aware"):
        sheets.DuplicateMatch(
            id=sheets.UUID("6c1f0e0a-0000-4000-8000-000000000001"),
            status=sheets.SheetStatus.DRAFT,
            assignee_name=None,
            created_at=datetime(2026, 12, 21, 2, 5, 0),
        ).model_dump(mode="json")


if __name__ == "__main__":
    if "--write" in sys.argv:
        GENERATED.write_text(generate(), encoding="utf-8")
        print(f"wrote {GENERATED}")
    else:
        sys.stdout.write(generate())


def test_draft_conflict_current_accepts_null_but_remains_required():
    """草稿已消失的衝突必須明確帶 null，不能假裝仍有伺服器草稿。"""
    payload = {
        "error": {"code": "result_draft.version_conflict"},
        "current": None,
    }
    assert sheets.DraftConflict.model_validate(payload).current is None
    with pytest.raises(ValidationError, match="current"):
        sheets.DraftConflict.model_validate({"error": payload["error"]})
    with pytest.raises(ValidationError):
        sheets.DraftConflict.model_validate({**payload, "current": {}})
