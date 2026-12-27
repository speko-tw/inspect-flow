"""各支 migration 在「有資料的 v0.7.7 資料庫」上被允許造成的差異。

每支 v0.7.7 之後的 migration 都要在這裡登記一筆，key 是該 migration
的 revision id；沒登記的 migration 一律視為「不得改變任何資料與結構」，
升級測試會在它第一次出現時失敗，提醒作者補上宣告。

登記時請對照 ``upgrade_audit.UpgradeExpectation`` 的欄位說明，並注意：

- 精確：``row_delta`` 與 ``changed_rows.count`` 是精確列數，不是上限；
  新增欄位必須在 ``added_column_values`` 宣告內容，結構項目鍵
  （``column:x``、``constraint:x``、``index:x``、``trigger:x``）要與
  實際差異完全一致。
- 保留表不得清空：``cleared`` 只能列 0.8.0「查驗域重置」的 24 張表。
- 資料變體：同一份宣告會套在每個資料變體上；變體中本來就空的表會
  自動從 ``cleared`` 剔除。
"""

import json
from collections.abc import Mapping
from dataclasses import replace
from pathlib import Path
from typing import Any

from tests.db.upgrade.harness import RESET_FLAG
from tests.db.upgrade.upgrade_audit import (
    RESETTABLE_TABLES,
    ChangedRows,
    DatabaseSnapshot,
    UpgradeExpectation,
)

M1_REVISION = "b0801c4a7e11"
SUPPORT_REVISION = "b1226a964001"
REPORT_M3_REVISION = "c1172a1b2c3d"
WHOLE_ZONE_NAME = "跨區／整棟"
RENAMED_ZONE_NAME = "跨區／整棟（原有）"
_KIND_NAME = "ck_project_zones_kind_valid"
_TYPE_NAMES = {
    "template_items": "ck_template_items_inspection_type_valid",
    "project_inspection_items": (
        "ck_project_inspection_items_inspection_type_valid"
    ),
}
_MEASUREMENT_TABLES = {
    "template_measurement_fields": "measurement",
    "project_measurement_fields": "project",
}


def _m1_structure(dialect: str) -> dict[str, dict[str, str]]:
    """M1 只加欄與建索引。

    SQLite 不能事後加約束，CHECK 內嵌在欄位定義裡，所以只有
    PostgreSQL 才有獨立的 ``constraint:`` 項目；鍵因資料庫而異，
    要依方言產生。
    """

    def _both(sqlite: str, postgresql: str) -> str:
        return sqlite if dialect == "sqlite" else postgresql

    _type_check = (
        "inspection_type IS NULL OR "
        "inspection_type IN ('INTAKE', 'BUILD', 'TEST')"
    )

    structure: dict[str, dict[str, str]] = {
        "audit_logs": {
            "column:task_id": _both("task_id CHAR(32) DEFAULT NULL", "uuid"),
            "index:ix_audit_logs_task_id_created_at": _both(
                "CREATE INDEX ix_audit_logs_task_id_created_at "
                "ON audit_logs (task_id, created_at)",
                "CREATE INDEX ix_audit_logs_task_id_created_at "
                "ON public.audit_logs USING btree (task_id, created_at)",
            ),
        },
        "project_inspection_items": {
            "column:inspection_type": _both(
                "inspection_type VARCHAR(8) DEFAULT NULL "
                f"CONSTRAINT {_TYPE_NAMES['project_inspection_items']} "
                f"CHECK ({_type_check})",
                "character varying(8) DEFAULT NULL::character varying",
            ),
            "column:default_system_name": _both(
                "default_system_name VARCHAR(64) DEFAULT NULL",
                "character varying(64) DEFAULT NULL::character varying",
            ),
            "column:default_system_code": _both(
                "default_system_code VARCHAR(16) DEFAULT NULL",
                "character varying(16) DEFAULT NULL::character varying",
            ),
        },
        "template_items": {
            "column:inspection_type": _both(
                "inspection_type VARCHAR(8) DEFAULT NULL "
                f"CONSTRAINT {_TYPE_NAMES['template_items']} "
                f"CHECK ({_type_check})",
                "character varying(8) DEFAULT NULL::character varying",
            ),
        },
        "template_systems": {
            "column:code": _both(
                "code VARCHAR(16) DEFAULT NULL",
                "character varying(16) DEFAULT NULL::character varying",
            ),
            "index:ix_template_systems_code_lower": _both(
                "CREATE UNIQUE INDEX ix_template_systems_code_lower "
                "ON template_systems (lower(trim(code))) "
                "WHERE code IS NOT NULL",
                "CREATE UNIQUE INDEX ix_template_systems_code_lower "
                "ON public.template_systems USING btree "
                "(lower(TRIM(BOTH FROM code))) WHERE (code IS NOT NULL)",
            ),
        },
        "project_zones": {
            "column:floor": _both(
                "floor VARCHAR(32) DEFAULT NULL",
                "character varying(32) DEFAULT NULL::character varying",
            ),
            "column:kind": _both(
                "kind VARCHAR(8) DEFAULT 'ZONE' NOT NULL "
                f"CONSTRAINT {_KIND_NAME} CHECK (kind IN ('ZONE', 'WHOLE'))",
                "character varying(8) NOT NULL DEFAULT "
                "'ZONE'::character varying",
            ),
            "column:is_active": _both(
                "is_active BOOLEAN DEFAULT 1 NOT NULL",
                "boolean NOT NULL DEFAULT true",
            ),
            "index:uq_project_zones_whole": _both(
                "CREATE UNIQUE INDEX uq_project_zones_whole "
                "ON project_zones (project_id) WHERE kind = 'WHOLE'",
                "CREATE UNIQUE INDEX uq_project_zones_whole "
                "ON public.project_zones USING btree (project_id) "
                "WHERE ((kind)::text = 'WHOLE'::text)",
            ),
            "index:ix_project_zones_project_id_is_active": _both(
                "CREATE INDEX ix_project_zones_project_id_is_active "
                "ON project_zones (project_id, is_active)",
                "CREATE INDEX ix_project_zones_project_id_is_active "
                "ON public.project_zones USING btree (project_id, is_active)",
            ),
        },
    }
    for table, prefix in _MEASUREMENT_TABLES.items():
        names = {
            "format": f"ck_{table}_{prefix}_value_format_valid",
            "role": f"ck_{table}_{prefix}_time_role_valid",
            "shape": f"ck_{table}_{prefix}_datetime_shape",
        }
        role_check = (
            "time_role IS NULL OR (value_format = 'DATETIME' AND "
            "time_role IN ('START', 'END'))"
        )
        shape_check = (
            "value_format <> 'DATETIME' OR "
            "(field_type = 'text' AND unit IS NULL)"
        )
        structure[table] = {
            "column:required": _both(
                "required BOOLEAN DEFAULT 1 NOT NULL",
                "boolean NOT NULL DEFAULT true",
            ),
            "column:value_format": _both(
                "value_format VARCHAR(8) DEFAULT 'PLAIN' NOT NULL "
                f"CONSTRAINT {names['format']} CHECK "
                "(value_format IN ('PLAIN', 'DATETIME')) "
                f"CONSTRAINT {names['shape']} CHECK ({shape_check})",
                "character varying(8) NOT NULL DEFAULT "
                "'PLAIN'::character varying",
            ),
            "column:time_role": _both(
                "time_role VARCHAR(8) DEFAULT NULL "
                f"CONSTRAINT {names['role']} CHECK ({role_check})",
                "character varying(8) DEFAULT NULL::character varying",
            ),
        }
        if dialect == "postgresql":
            structure[table] |= {
                f"constraint:{names['format']}": (
                    "CHECK (((value_format)::text = ANY "
                    "((ARRAY['PLAIN'::character varying, "
                    "'DATETIME'::character varying])::text[])))"
                ),
                f"constraint:{names['role']}": (
                    "CHECK (((time_role IS NULL) OR "
                    "(((value_format)::text = 'DATETIME'::text) AND "
                    "((time_role)::text = ANY ((ARRAY['START'::character "
                    "varying, 'END'::character varying])::text[])))))"
                ),
                f"constraint:{names['shape']}": (
                    "CHECK ((((value_format)::text <> 'DATETIME'::text) "
                    "OR (((field_type)::text = 'text'::text) AND "
                    "(unit IS NULL))))"
                ),
            }
    if dialect == "postgresql":
        enum = (
            "ANY ((ARRAY['INTAKE'::character varying, "
            "'BUILD'::character varying, "
            "'TEST'::character varying])::text[])"
        )
        for table, name in _TYPE_NAMES.items():
            structure[table][f"constraint:{name}"] = (
                f"CHECK (((inspection_type IS NULL) OR "
                f"((inspection_type)::text = {enum})))"
            )
        structure["project_zones"][f"constraint:{_KIND_NAME}"] = (
            "CHECK (((kind)::text = ANY ((ARRAY['ZONE'::character varying, "
            "'WHOLE'::character varying])::text[])))"
        )
    return structure


def _m1_adapt(
    before: DatabaseSnapshot, expectation: UpgradeExpectation
) -> UpgradeExpectation:
    """依升級前的資料補上筆數：每個專案補一筆 WHOLE，撞名者各改名一筆；
    結構鍵則依資料庫方言產生。

    專案數與撞名數每個資料變體都不同（全空庫為 0），所以不能寫成常數。
    """
    projects = before.tables["projects"].row_count
    zones = before.tables["project_zones"].rows.values()
    clashes = sum(1 for row in zones if row["name"] == WHOLE_ZONE_NAME)
    row_delta = {}
    changed_rows = {}
    if projects:
        row_delta["project_zones"] = projects
    if clashes:
        row_delta["audit_logs"] = clashes
        changed_rows["project_zones"] = ChangedRows(
            columns=frozenset(
                {"name", "name_key", "updated_by", "updated_at"}
            ),
            count=clashes,
            check=lambda old, new: (
                old["name"] == WHOLE_ZONE_NAME
                and new["name"] == RENAMED_ZONE_NAME
                and new["name_key"] == RENAMED_ZONE_NAME.casefold()
            ),
        )
    return replace(
        expectation,
        row_delta=row_delta,
        changed_rows=changed_rows,
        structure_changes=_m1_structure(before.dialect),
    )


def _system_name(row: Mapping[str, Any]) -> str | None:
    name = row["source_system_name"]
    return None if name is None else name[:64]


def _m2_adapt(before, expectation):
    """重置列與配號差異依原資料計算，結構仍比對獨立凍結檔。"""
    from tests.fixtures.upgrade.report_number_floor import required_high_water

    frozen = Path(__file__).parents[2] / "fixtures" / "upgrade"
    structure = json.loads(
        (frozen / f"m2-structure-{before.dialect}.json").read_text()
    )
    numbers = {}
    for row in before.tables["report_series"].rows.values():
        project = str(row["project_id"]).replace("-", "")
        numbers.setdefault(project, []).append(row["document_number"])
    floors = required_high_water(numbers)
    existing = {
        (str(row["project_id"]).replace("-", ""), row["scope_key"]): row
        for row in before.tables["report_sequences"].rows.values()
    }
    raised = {
        key: value
        for key, value in floors.items()
        if key in existing and existing[key]["last_sequence"] < value
    }
    created = len(set(floors) - set(existing))
    added_values = {
        name: {
            key.removeprefix("column:"): None
            for key, definition in changes.items()
            if key.startswith("column:")
            and definition is not None
            and key.removeprefix("column:") not in before.tables[name].columns
        }
        for name, changes in structure.items()
    }
    return replace(
        expectation,
        cleared=frozenset(
            name
            for name in RESETTABLE_TABLES
            if name not in expectation.dropped_tables
            and before.tables[name].row_count
        ),
        row_delta={"report_sequences": created} if created else {},
        changed_rows={
            "report_sequences": ChangedRows(
                columns=frozenset({"last_sequence"}),
                count=len(raised),
                check=lambda old, new: (
                    new["last_sequence"]
                    == raised[
                        (
                            str(old["project_id"]).replace("-", ""),
                            old["scope_key"],
                        )
                    ]
                ),
            )
        }
        if raised
        else {},
        structure_changes=structure,
        added_column_values={
            name: columns for name, columns in added_values.items() if columns
        },
    )


def _m3_structure(dialect: str) -> dict[str, dict[str, str]]:
    """RPT-R43：M3 僅新增明列欄位、CHECK 與索引。"""
    if dialect == "sqlite":
        return {
            "projects": {
                "column:default_report_template_id": (
                    "default_report_template_id CHAR(32) DEFAULT NULL "
                    "REFERENCES report_templates(id) ON DELETE RESTRICT"
                ),
                "column:report_number_start": (
                    "report_number_start INTEGER DEFAULT NULL "
                    "CONSTRAINT ck_projects_report_number_start_positive "
                    "CHECK (report_number_start IS NULL OR "
                    "report_number_start >= 1)"
                ),
            },
            "reports": {
                "column:letter_index": (
                    "letter_index INTEGER DEFAULT '1' NOT NULL "
                    "CONSTRAINT ck_reports_letter_index_positive "
                    "CHECK (letter_index >= 1)"
                ),
                "column:optional_pages": (
                    "optional_pages JSON DEFAULT '[]' NOT NULL "
                    "CONSTRAINT ck_reports_sent_consistent CHECK "
                    "((sent_on IS NULL) = (sent_by IS NULL) AND "
                    "(sent_on IS NULL) = (sent_by_name IS NULL) AND "
                    "(sent_on IS NULL OR status IN "
                    "('ISSUED', 'SUPERSEDED')))"
                ),
                "column:send_no": (
                    "send_no INTEGER DEFAULT '1' NOT NULL "
                    "CONSTRAINT ck_reports_send_no_positive "
                    "CHECK (send_no >= 1)"
                ),
                "column:sent_by": (
                    "sent_by CHAR(32) DEFAULT NULL REFERENCES users(id) "
                    "ON DELETE RESTRICT"
                ),
                "column:sent_by_name": (
                    "sent_by_name VARCHAR(200) DEFAULT NULL"
                ),
                "column:sent_on": "sent_on DATE DEFAULT NULL",
                "index:ix_reports_series_letter": (
                    "CREATE INDEX ix_reports_series_letter "
                    "ON reports (series_id, letter_index)"
                ),
            },
        }
    if dialect != "postgresql":
        raise AssertionError(f"不支援 M3 的 {dialect} 結構差異")
    return {
        "projects": {
            "column:default_report_template_id": "uuid",
            "column:report_number_start": "integer",
            (
                "constraint:ck_projects_ck_projects_"
                "report_number_start_positive"
            ): (
                "CHECK(((report_number_start IS NULL)OR"
                "(report_number_start >= 1)))"
            ),
            (
                "constraint:fk_projects_default_report_template_id_"
                "report_templates"
            ): (
                "FOREIGN KEY(default_report_template_id)"
                "REFERENCES report_templates(id)ON DELETE RESTRICT"
            ),
        },
        "reports": {
            "column:letter_index": "integer NOT NULL DEFAULT 1",
            "column:optional_pages": "json NOT NULL DEFAULT '[]'::json",
            "column:send_no": "integer NOT NULL DEFAULT 1",
            "column:sent_by": "uuid",
            "column:sent_by_name": (
                "character varying(200)DEFAULT NULL::character varying"
            ),
            "column:sent_on": "date",
            "constraint:ck_reports_ck_reports_letter_index_positive": (
                "CHECK((letter_index >= 1))"
            ),
            "constraint:ck_reports_ck_reports_send_no_positive": (
                "CHECK((send_no >= 1))"
            ),
            "constraint:ck_reports_ck_reports_sent_consistent": (
                "CHECK((((sent_on IS NULL)=(sent_by IS NULL))AND"
                "((sent_on IS NULL)=(sent_by_name IS NULL))AND"
                "((sent_on IS NULL)OR((status)::text = ANY((ARRAY["
                "'ISSUED'::character varying,'SUPERSEDED'::character varying]"
                ")::text[])))))"
            ),
            "constraint:fk_reports_sent_by_users": (
                "FOREIGN KEY(sent_by)REFERENCES users(id)ON DELETE RESTRICT"
            ),
            "index:ix_reports_series_letter": (
                "CREATE INDEX ix_reports_series_letter ON public.reports "
                "USING btree(series_id,letter_index)"
            ),
        },
    }


def _m3_adapt(before, expectation):
    """只接受從實際升級核對得到的 M3 結構宣告。"""
    return replace(
        expectation,
        structure_changes=_m3_structure(before.dialect),
    )


# revision id -> 該支 migration 的預期差異。
EXPECTATIONS: dict[str, UpgradeExpectation] = {
    "b0802d6f9a31": UpgradeExpectation(
        env={RESET_FLAG: "1"},
        dropped_tables=frozenset({"inspection_plans", "result_follow_ups"}),
        created_tables={
            "inspection_batches": 0,
            "result_drafts": 0,
            "result_deficiencies": 0,
            "deficiency_follow_ups": 0,
            "idempotency_requests": 0,
        },
        adapt=_m2_adapt,
        reason="SHT-R12～R15、RPT-R43：M2 重置查驗域並保留配號高水位",
    ),
    M1_REVISION: UpgradeExpectation(
        env={RESET_FLAG: "1"},
        added_column_values={
            "audit_logs": {"task_id": None},
            "project_inspection_items": {
                "inspection_type": None,
                "default_system_name": _system_name,
                "default_system_code": None,
            },
            "template_items": {"inspection_type": None},
            "template_systems": {"code": None},
            "project_zones": {
                "floor": None,
                "kind": lambda row: (
                    "WHOLE" if row["name"] == WHOLE_ZONE_NAME else "ZONE"
                ),
                "is_active": True,
            },
            **{
                table: {
                    "required": True,
                    "value_format": "PLAIN",
                    "time_role": None,
                }
                for table in _MEASUREMENT_TABLES
            },
        },
        adapt=_m1_adapt,
        reason="SHT-R12～R15：M1 只加欄與補列，先過保護閘門",
    ),
    SUPPORT_REVISION: UpgradeExpectation(
        # SUP-R49：只新增三張回報專用表，皆空；不動既有表與資料。
        created_tables={
            "support_gate": 0,
            "support_receipts": 0,
            "support_contents": 0,
        },
        reason="SUP-R49：公開回報專用暫存與收據，新表初始為空",
    ),
    REPORT_M3_REVISION: UpgradeExpectation(
        created_tables={"report_events": 0},
        added_column_values={
            "reports": {
                "letter_index": 1,
                "send_no": 1,
                "sent_on": None,
                "sent_by": None,
                "sent_by_name": None,
                "optional_pages": [],
            },
            "projects": {
                "default_report_template_id": None,
                "report_number_start": None,
            },
        },
        adapt=_m3_adapt,
        reason="RPT-R37/R43/R46：M3 只增欄與新增空的 append-only 事件表",
    ),
}
