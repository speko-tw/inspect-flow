"""概況的卡片、矩陣、報告卡與進貨數量統計（SHT-R83～R85、R105）。

卡片數字與清單、統計用同一組條件函式（`sheet_queries`），所以概況的
數字等於帶同樣條件的清單載入全部後的張數（SHT-R83）。
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import and_, case, exists, func, select
from sqlalchemy.orm import Session

from app.models import (
    DeficiencyFollowUp,
    InspectionTask,
    ProjectInspectionItem,
    Report,
    ReportSeries,
    ResultDeficiency,
)
from app.services.report_print_ready import count_print_ready
from app.services.sheet_queries import (
    SheetFilters,
    filter_conditions,
    text_search,
    visible_conditions,
)
from app.services.sheet_scope import (
    ViewerScope,
    has_open_deficiency,
)
from app.services.system_names import normalize_system_name

TYPES = ("INTAKE", "BUILD", "TEST")


def _count(db: Session, scope, project_id, filters: SheetFilters) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(InspectionTask)
            .where(
                *visible_conditions(scope, project_id),
                *filter_conditions(filters, scope),
            )
        )
        or 0
    )


def summary_cards(
    db: Session, scope: ViewerScope, project_id: UUID
) -> dict[str, int]:
    """五張卡；每張等於帶同樣條件的清單張數（SHT-R83）。"""
    return {
        "waiting": _count(db, scope, project_id, SheetFilters(view="PENDING")),
        "deficiency_open": _count(
            db, scope, project_id, SheetFilters(view="DEFICIENCY_OPEN")
        ),
        "reportable": _count(
            db,
            scope,
            project_id,
            SheetFilters(view="COMPLETED", in_report="NONE"),
        ),
        "dispatched_by_me_open": _count(
            db, scope, project_id, SheetFilters(dispatched_by_me=True)
        ),
        "overdue": _count(db, scope, project_id, SheetFilters(view="OVERDUE")),
    }


def summary_matrix(
    db: Session, scope: ViewerScope, project_id: UUID
) -> tuple[dict, int | None]:
    """系統×類型矩陣與草稿數；草稿與作廢不計入 `total`（SHT-R84）。"""
    can_draft = scope.can_office(project_id)
    raw_rows = db.execute(
        select(
            InspectionTask.system_name,
            InspectionTask.inspection_type,
            func.sum(
                case(
                    (
                        and_(
                            InspectionTask.status == "COMPLETED",
                            ~has_open_deficiency(),
                        ),
                        1,
                    ),
                    else_=0,
                )
            ),
            func.sum(
                case(
                    (
                        InspectionTask.status.in_(
                            ("PENDING", "IN_PROGRESS", "COMPLETED")
                        ),
                        1,
                    ),
                    else_=0,
                )
            ),
            func.sum(case((InspectionTask.status == "DRAFT", 1), else_=0)),
            func.sum(
                case(
                    (
                        and_(
                            InspectionTask.status == "COMPLETED",
                            has_open_deficiency(),
                        ),
                        1,
                    ),
                    else_=0,
                )
            ),
        )
        .where(
            *visible_conditions(scope, project_id),
            InspectionTask.status != "CANCELLED",
        )
        .group_by(InspectionTask.system_name, InspectionTask.inspection_type)
    ).all()
    # 同一個系統的不同拼法併成一格（共用建立與篩選的正規化）。
    merged: dict[tuple[str, str], list] = {}
    for name, kind, *numbers in raw_rows:
        key = (normalize_system_name(name), kind)
        row = merged.setdefault(key, [name, kind, 0, 0, 0, 0])
        row[0] = min(row[0], name)
        for index, value in enumerate(numbers):
            row[2 + index] += int(value or 0)
    rows = [
        (key[0], row[0], row[1], *row[2:])
        for key, row in sorted(merged.items())
    ]
    systems: dict[str, dict] = defaultdict(
        lambda: {"name": "", "cells": dict.fromkeys(TYPES)}
    )
    totals = {kind: [0, 0, 0] for kind in TYPES}
    seen = set()
    draft_total = 0
    for key, name, kind, done, total, draft, open_count in rows:
        done, total, draft, open_count = (
            int(done or 0),
            int(total or 0),
            int(draft or 0),
            int(open_count or 0),
        )
        entry = systems[key]
        entry["name"] = name
        entry["cells"][kind] = {
            "done": done,
            "total": total,
            "draft": draft if can_draft else None,
            "deficiency_open": open_count,
        }
        seen.add(kind)
        totals[kind][0] += done
        totals[kind][1] += total
        totals[kind][2] += open_count
        draft_total += draft
    matrix_rows = [
        {"system": systems[key]["name"], "cells": systems[key]["cells"]}
        for key in sorted(systems)
    ]
    total_cells = {
        kind: (
            {
                "done": totals[kind][0],
                "total": totals[kind][1],
                "deficiency_open": totals[kind][2],
            }
            if kind in seen
            else None
        )
        for kind in TYPES
    }
    total_cells["all"] = {
        "done": sum(item[0] for item in totals.values()),
        "total": sum(item[1] for item in totals.values()),
        "deficiency_open": sum(item[2] for item in totals.values()),
    }
    matrix = {
        "types": list(TYPES),
        "rows": matrix_rows,
        "totals": total_cells,
    }
    return matrix, (draft_total if can_draft else None)


def summary_reports(db: Session, scope: ViewerScope, project_id: UUID) -> dict:
    """報告卡：待核發數對查閱人員不回（RPT-R24）。"""
    counts = dict(
        db.execute(
            select(Report.status, func.count(Report.id))
            .where(Report.project_id == project_id)
            .group_by(Report.status)
        ).all()
    )
    latest = db.execute(
        select(Report.id, ReportSeries.document_number, Report.issued_at)
        .join(ReportSeries, ReportSeries.id == Report.series_id)
        .where(Report.project_id == project_id, Report.status == "ISSUED")
        .order_by(Report.issued_at.desc(), Report.id.desc())
        .limit(1)
    ).first()
    return {
        "print_ready": count_print_ready(db, project_id),
        "pending_issue": (
            int(counts.get("PENDING_ISSUE", 0))
            if scope.can_inspect(project_id)
            else None
        ),
        "issued": int(counts.get("ISSUED", 0)),
        "latest": (
            {
                "id": latest[0],
                "number": latest[1],
                "issued_at": latest[2],
            }
            if latest and latest[2] is not None
            else None
        ),
    }


def has_any_sheet(db: Session, scope: ViewerScope, project_id: UUID) -> bool:
    """開始使用三步的第三步：有沒有任何看得到的單。"""
    return bool(
        db.scalar(
            select(
                exists().where(
                    *visible_conditions(scope, project_id),
                    InspectionTask.status != "CANCELLED",
                )
            )
        )
    )


def has_any_checklist(db: Session, project_id: UUID) -> bool:
    return bool(
        db.scalar(
            select(
                exists().where(
                    ProjectInspectionItem.project_id == project_id,
                    ProjectInspectionItem.is_active.is_(True),
                )
            )
        )
    )


# --------------------------------------------------------------------
# 進貨數量統計（SHT-R105、R106）
# --------------------------------------------------------------------


def intake_quantities(
    db: Session,
    scope: ViewerScope,
    project_id: UUID,
    *,
    q: str | None,
    arrival_from: date | None,
    arrival_to: date | None,
) -> dict:
    """進料單的數量加總；不是庫存，不扣領用。

    分組鍵是（`name_key`、單位）；只收非草稿、非作廢、有數量的進料單，
    加總用 Decimal。沒填數量的進料單另列 `missing_qty_sheets`。
    """
    where = [
        *visible_conditions(scope, project_id),
        InspectionTask.inspection_type == "INTAKE",
        InspectionTask.status.in_(("PENDING", "IN_PROGRESS", "COMPLETED")),
    ]
    if q:
        where.append(text_search(q))
    if arrival_from:
        where.append(InspectionTask.arrival_date >= arrival_from)
    if arrival_to:
        where.append(InspectionTask.arrival_date <= arrival_to)
    rows = db.execute(
        select(
            InspectionTask.id,
            InspectionTask.name,
            InspectionTask.name_key,
            InspectionTask.received_qty,
            InspectionTask.received_qty_unit,
            InspectionTask.status,
        )
        .where(*where)
        .order_by(InspectionTask.created_at, InspectionTask.id)
    ).all()
    returned = (
        set(
            db.scalars(
                select(ResultDeficiency.task_id)
                .join(
                    DeficiencyFollowUp,
                    DeficiencyFollowUp.deficiency_id == ResultDeficiency.id,
                )
                .where(
                    ResultDeficiency.task_id.in_([row[0] for row in rows]),
                    DeficiencyFollowUp.method.in_(("RETURN", "EXCHANGE")),
                )
                .distinct()
            )
        )
        if rows
        else set()
    )
    groups: dict[tuple[str, str], dict] = {}
    missing = []
    for task_id, name, name_key, qty, unit, status in rows:
        if qty is None:
            missing.append({"id": task_id, "name": name})
            continue
        group = groups.setdefault(
            (name_key, unit or ""),
            {
                "name": name,
                "unit": unit or "",
                "total_qty": Decimal(0),
                "sheet_count": 0,
                "unfinished_qty": Decimal(0),
                "return_or_exchange_count": 0,
            },
        )
        group["total_qty"] += qty
        group["sheet_count"] += 1
        if status != "COMPLETED":
            group["unfinished_qty"] += qty
        if task_id in returned:
            group["return_or_exchange_count"] += 1
    ordered = sorted(
        groups.values(), key=lambda g: (g["name"].casefold(), g["unit"])
    )
    return {
        "rows": ordered,
        "missing_qty_sheets": missing,
        "note": "NOT_INVENTORY",
    }
