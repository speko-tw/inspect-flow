"""查驗單清單、統計與現場清單的資料庫查詢（SHT-R80～R83、R88）。

篩選、排序與分頁全在資料庫執行；清單、統計與概況共用同一組條件函式，
數字才會逐一相等（SHT-R83）。
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    and_,
    case,
    exists,
    false,
    func,
    or_,
    select,
)
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.api.errors import APIError, ErrorCode
from app.models import (
    Evidence,
    InspectionResult,
    InspectionTask,
    Project,
    ProjectZone,
    ResultDeficiency,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    User,
)
from app.services.sheet_scope import (
    ViewerScope,
    has_open_deficiency,
    in_report_condition,
    latest_follow_up_state,
    overdue_condition,
    today_taipei,
    valid_fail_results,
)

STATE_RANK = case(
    (InspectionTask.status == "PENDING", 1),
    (InspectionTask.status == "IN_PROGRESS", 2),
    (InspectionTask.status == "DRAFT", 2),
    (InspectionTask.status == "COMPLETED", 3),
    else_=4,
)


@dataclass(frozen=True)
class SheetFilters:
    """清單與統計共用的篩選條件（已驗證過的查詢參數）。"""

    inspection_type: str | None = None
    system_name: str | None = None
    # UUID、字串 `NONE`（還沒派人）或 None（不限）。
    assignee_id: UUID | str | None = None
    dispatched_by_me: bool = False
    in_report: str | None = None
    batch_id: UUID | None = None
    zone_id: UUID | None = None
    q: str | None = None
    name_exact: str | None = None
    view: str = "ALL"

    def fingerprint(self, *extra: object) -> str:
        """cursor 綁定當時的篩選組合，換篩選拿舊 cursor 回 422。"""
        raw = json.dumps(
            [
                self.inspection_type,
                self.system_name,
                str(self.assignee_id) if self.assignee_id else None,
                self.dispatched_by_me,
                self.in_report,
                str(self.batch_id) if self.batch_id else None,
                str(self.zone_id) if self.zone_id else None,
                self.q,
                self.name_exact,
                self.view,
                *map(str, extra),
            ],
            ensure_ascii=False,
        ).encode()
        return hashlib.sha256(raw).hexdigest()[:16]


def _like(column, text: str) -> ColumnElement[bool]:
    escaped = (
        text.casefold()
        .replace("\\", "\\\\")
        .replace("%", "\\%")
        .replace("_", "\\_")
    )
    return func.lower(column).like(f"%{escaped}%", escape="\\")


def text_search(q: str, *, project_name: bool = False) -> ColumnElement[bool]:
    """分項名稱、檢查表名稱、位置名稱、位置補充、送貨單號的子字串比對。"""
    checklist = exists(
        select(1)
        .select_from(TaskInspectionItem)
        .join(
            TaskRequirementSnapshot,
            TaskRequirementSnapshot.task_inspection_item_id
            == TaskInspectionItem.id,
        )
        .where(
            TaskInspectionItem.task_id == InspectionTask.id,
            TaskRequirementSnapshot.is_current.is_(True),
            _like(TaskRequirementSnapshot.title, q),
        )
    )
    zone = exists(
        select(1).where(
            ProjectZone.id == InspectionTask.zone_id,
            _like(ProjectZone.name, q),
        )
    )
    parts = [
        _like(InspectionTask.name, q),
        _like(func.coalesce(InspectionTask.location_text, ""), q),
        _like(func.coalesce(InspectionTask.delivery_no, ""), q),
        checklist,
        zone,
    ]
    if project_name:
        parts.append(
            exists(
                select(1).where(
                    Project.id == InspectionTask.project_id,
                    _like(Project.name, q),
                )
            )
        )
    return or_(*parts)


def view_condition(view: str, user_id: UUID | None = None):
    """狀態晶片對應的條件（SHT-R80）。"""
    open_deficiency = and_(
        InspectionTask.status == "COMPLETED", has_open_deficiency()
    )
    if view == "ALL":
        return InspectionTask.status != "CANCELLED"
    if view in {"DRAFT", "PENDING", "IN_PROGRESS"}:
        return InspectionTask.status == view
    if view == "DEFICIENCY_OPEN":
        return open_deficiency
    if view == "OVERDUE":
        return overdue_condition(today_taipei())
    if view == "COMPLETED":
        return InspectionTask.status == "COMPLETED"
    if view == "COMPLETED_CLEAN":
        return and_(
            InspectionTask.status == "COMPLETED", ~has_open_deficiency()
        )
    if view == "VOIDED":
        return InspectionTask.status == "CANCELLED"
    raise ValueError(view)


def visible_conditions(
    scope: ViewerScope, project_id: UUID
) -> list[ColumnElement[bool]]:
    """專案內呼叫者看得到的單；草稿只有工程師以上（SHT-R58）。"""
    conditions: list[ColumnElement[bool]] = [
        InspectionTask.project_id == project_id
    ]
    if not scope.can_office(project_id):
        conditions.append(InspectionTask.status != "DRAFT")
    return conditions


def filter_conditions(
    filters: SheetFilters,
    scope: ViewerScope,
    *,
    skip: frozenset[str] = frozenset(),
) -> list[ColumnElement[bool]]:
    """各維度的篩選；`skip` 內的維度不套用（統計排除自己）。"""
    conditions: list[ColumnElement[bool]] = []
    if filters.inspection_type and "type" not in skip:
        conditions.append(
            InspectionTask.inspection_type == filters.inspection_type
        )
    if filters.system_name and "system" not in skip:
        conditions.append(
            func.lower(InspectionTask.system_name)
            == filters.system_name.casefold()
        )
    if filters.assignee_id is not None and "assignee" not in skip:
        if filters.assignee_id == "NONE":
            conditions.append(InspectionTask.assignee_id.is_(None))
        else:
            conditions.append(
                InspectionTask.assignee_id == filters.assignee_id
            )
    if filters.dispatched_by_me:
        conditions.extend(
            (
                InspectionTask.dispatched_by == scope.user_id,
                InspectionTask.status.in_(("PENDING", "IN_PROGRESS")),
            )
        )
    if filters.in_report:
        conditions.append(in_report_condition(filters.in_report))
    if filters.batch_id:
        conditions.append(InspectionTask.batch_id == filters.batch_id)
    if filters.zone_id:
        conditions.append(InspectionTask.zone_id == filters.zone_id)
    if filters.q:
        conditions.append(text_search(filters.q))
    if filters.name_exact is not None:
        conditions.append(
            InspectionTask.name_key == filters.name_exact.strip().casefold()
        )
    if "view" not in skip:
        conditions.append(view_condition(filters.view, scope.user_id))
    return conditions


# --------------------------------------------------------------------
# cursor
# --------------------------------------------------------------------


def encode_cursor(fingerprint: str, key: list) -> str:
    raw = json.dumps({"f": fingerprint, "k": key}, ensure_ascii=False)
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def decode_cursor(cursor: str | None, fingerprint: str) -> list | None:
    """換篩選的舊 cursor、毀損的 cursor 一律 422。"""
    if cursor is None:
        return None
    try:
        payload = json.loads(
            base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
        )
        if payload["f"] != fingerprint or not isinstance(payload["k"], list):
            raise ValueError("cursor filter mismatch")
        return payload["k"]
    except (
        ValueError,
        KeyError,
        TypeError,
        binascii.Error,
        json.JSONDecodeError,
    ) as exc:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc


def keyset_after(
    columns: list[tuple[ColumnElement, bool]], values: list
) -> ColumnElement[bool]:
    """依 `(欄位, 是否遞增)` 組出「排在這組值之後」的條件。"""
    clauses: list[ColumnElement[bool]] = []
    for index, (column, ascending) in enumerate(columns):
        equal = [columns[i][0] == values[i] for i in range(index)]
        after = column > values[index] if ascending else column < values[index]
        clauses.append(and_(*equal, after))
    return or_(*clauses)


# --------------------------------------------------------------------
# 清單
# --------------------------------------------------------------------


def list_sheets(
    db: Session,
    scope: ViewerScope,
    project_id: UUID,
    filters: SheetFilters,
    *,
    sort: str,
    limit: int,
    cursor: str | None,
) -> tuple[list[InspectionTask], str | None]:
    """R81 排序：缺失待處理、狀態序、建立時間、UUID；cursor 綁篩選。"""
    open_rank = case(
        (
            and_(InspectionTask.status == "COMPLETED", has_open_deficiency()),
            0,
        ),
        else_=1,
    )
    columns: list[tuple[Any, bool]] = [
        (open_rank, True),
        (STATE_RANK, True),
        (InspectionTask.created_at, True),
        (InspectionTask.id, True),
    ]
    if sort == "BY_SYSTEM":
        columns.insert(0, (func.lower(InspectionTask.system_name), True))
    fingerprint = filters.fingerprint(project_id, sort)
    key = decode_cursor(cursor, fingerprint)
    where = [
        *visible_conditions(scope, project_id),
        *filter_conditions(filters, scope),
    ]
    if key is not None:
        if len(key) != len(columns):
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
        values = list(key)
        # created_at 在 cursor 內是 ISO 字串。
        created_index = [c for c, _ in columns].index(
            InspectionTask.created_at
        )
        try:
            values[created_index] = datetime.fromisoformat(
                values[created_index]
            )
            values[-1] = UUID(values[-1])
        except (ValueError, TypeError) as exc:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
        where.append(keyset_after(columns, values))
    rows = db.execute(
        select(
            InspectionTask,
            open_rank,
            STATE_RANK,
            func.lower(InspectionTask.system_name),
        )
        .where(*where)
        .order_by(*(column for column, _ in columns))
        .limit(limit + 1)
    ).all()
    tasks = [row[0] for row in rows[:limit]]
    next_cursor = None
    if len(rows) > limit:
        last = rows[limit - 1]
        task, rank, state, system = last
        values = [rank, state, task.created_at.isoformat(), str(task.id)]
        if sort == "BY_SYSTEM":
            values.insert(0, system)
        next_cursor = encode_cursor(fingerprint, values)
    return tasks, next_cursor


# --------------------------------------------------------------------
# 統計
# --------------------------------------------------------------------

_VIEW_KEYS = (
    "DRAFT",
    "PENDING",
    "IN_PROGRESS",
    "DEFICIENCY_OPEN",
    "OVERDUE",
    "COMPLETED_CLEAN",
)


def sheet_stats(
    db: Session,
    scope: ViewerScope,
    project_id: UUID,
    filters: SheetFilters,
) -> dict:
    """每個維度的張數套用其他維度、排除自己；依可見的單計算（R58）。"""
    base = visible_conditions(scope, project_id)

    def count(skip: frozenset[str], *extra) -> int:
        return int(
            db.scalar(
                select(func.count())
                .select_from(InspectionTask)
                .where(
                    *base,
                    *filter_conditions(filters, scope, skip=skip),
                    *extra,
                )
            )
            or 0
        )

    total = count(frozenset())
    by_type = {"INTAKE": 0, "BUILD": 0, "TEST": 0}
    by_type.update(
        dict(
            db.execute(
                select(InspectionTask.inspection_type, func.count())
                .where(
                    *base,
                    *filter_conditions(
                        filters, scope, skip=frozenset({"type"})
                    ),
                )
                .group_by(InspectionTask.inspection_type)
            ).all()
        )
    )
    system_key = func.lower(InspectionTask.system_name)
    counted = {
        key: (name, number)
        for key, name, number in db.execute(
            select(
                system_key, func.min(InspectionTask.system_name), func.count()
            )
            .where(
                *base,
                *filter_conditions(filters, scope, skip=frozenset({"system"})),
            )
            .group_by(system_key)
        ).all()
    }
    can_draft = scope.can_office(project_id)
    done_expr = case(
        (
            and_(InspectionTask.status == "COMPLETED", ~has_open_deficiency()),
            1,
        ),
        else_=0,
    )
    scoped = {
        key: (name, done, total_n, draft)
        for key, name, done, total_n, draft in db.execute(
            select(
                system_key,
                func.min(InspectionTask.system_name),
                func.sum(done_expr),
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
            )
            .where(
                *base,
                *filter_conditions(
                    filters, scope, skip=frozenset({"system", "view"})
                ),
            )
            .group_by(system_key)
        ).all()
    }
    systems = []
    for key in sorted(set(counted) | set(scoped)):
        name = (counted.get(key) or scoped[key])[0]
        _, done, total_n, draft = scoped.get(key, (name, 0, 0, 0))
        systems.append(
            {
                "name": name,
                "count": counted.get(key, (name, 0))[1],
                "done": int(done or 0),
                "total": int(total_n or 0),
                "draft": int(draft or 0) if can_draft else None,
            }
        )
    assignee_rows = db.execute(
        select(InspectionTask.assignee_id, func.count())
        .where(
            *base,
            *filter_conditions(filters, scope, skip=frozenset({"assignee"})),
        )
        .group_by(InspectionTask.assignee_id)
    ).all()
    people = {
        user.id: user
        for user in db.scalars(
            select(User).where(
                User.id.in_([row[0] for row in assignee_rows if row[0]])
            )
        )
    }
    assignees = sorted(
        (
            {
                "id": person_id,
                "name_zh": (
                    (people[person_id].name_zh or people[person_id].username)
                    if person_id is not None and person_id in people
                    else None
                ),
                "count": number,
            }
            for person_id, number in assignee_rows
        ),
        key=lambda row: (row["id"] is None, row["name_zh"] or ""),
    )
    view_columns = [
        func.sum(case((view_condition(view, scope.user_id), 1), else_=0))
        for view in _VIEW_KEYS
    ]
    view_row = db.execute(
        select(*view_columns).where(
            *base, *filter_conditions(filters, scope, skip=frozenset({"view"}))
        )
    ).one()
    by_view = {
        view: int(number or 0)
        for view, number in zip(_VIEW_KEYS, view_row, strict=True)
    }
    if not can_draft:
        by_view["DRAFT"] = None  # type: ignore[assignment]
    return {
        "total": total,
        "by_type": by_type,
        "by_system": systems,
        "by_assignee": assignees,
        "by_view": by_view,
        "voided_count": count(
            frozenset({"view"}), InspectionTask.status == "CANCELLED"
        ),
    }


# --------------------------------------------------------------------
# 現場「我的查驗單」
# --------------------------------------------------------------------

FIELD_STATUS = {
    "WAITING": "PENDING",
    "INCOMPLETE": "IN_PROGRESS",
    "DONE": "COMPLETED",
}


def floor_sort_key(floor: str | None) -> tuple:
    """由下往上：地下層、地上層、屋頂、其他字串、無樓層（R88）。"""
    if floor is None:
        return (4, 0, "")
    text = floor.strip().upper()
    if text.startswith("B") and text[1:].isdigit():
        return (0, -int(text[1:]), "")
    if text.endswith("F") and text[:-1].isdigit():
        return (1, int(text[:-1]), "")
    if text in {"RF", "R", "PH", "屋頂"}:
        return (2, 0, text)
    return (3, 0, floor)


def field_base(
    scope: ViewerScope,
    *,
    assigned_to_me: bool,
    project_id: UUID | None,
) -> list[ColumnElement[bool]]:
    """我的查驗單的範圍：有現場權限的專案、已派出、非草稿非作廢。"""
    conditions: list[ColumnElement[bool]]
    if project_id is not None:
        conditions = [
            InspectionTask.project_id == project_id
            if scope.can_inspect(project_id)
            else false()
        ]
    elif scope.is_admin:
        conditions = []
    else:
        conditions = [
            InspectionTask.project_id.in_(
                [pid for pid in scope.by_project if scope.can_inspect(pid)]
            )
        ]
    conditions.extend(
        (
            InspectionTask.status.in_(("PENDING", "IN_PROGRESS", "COMPLETED")),
            InspectionTask.dispatched_at.is_not(None),
        )
    )
    if assigned_to_me:
        conditions.append(InspectionTask.assignee_id == scope.user_id)
    return conditions


def floor_condition(floor: str) -> ColumnElement[bool]:
    """`NONE`＝位置沒有樓層（含沒有位置）。"""
    zone_floor = select(ProjectZone.floor).where(
        ProjectZone.id == InspectionTask.zone_id
    )
    if floor == "NONE":
        return or_(
            InspectionTask.zone_id.is_(None),
            exists(
                select(1).where(
                    ProjectZone.id == InspectionTask.zone_id,
                    ProjectZone.floor.is_(None),
                )
            ),
        )
    return zone_floor.scalar_subquery() == floor


def field_sheets(
    db: Session,
    scope: ViewerScope,
    *,
    assigned_to_me: bool,
    project_id: UUID | None,
    q: str | None,
    floor: str | None,
    view: str | None,
    limit: int,
    cursor: str | None,
) -> tuple[list[InspectionTask], str | None, dict]:
    """列、下一頁 cursor 與頂端 `header`（晶片張數、樓層鈕、補照片數）。"""
    base = field_base(
        scope, assigned_to_me=assigned_to_me, project_id=project_id
    )
    search = [text_search(q, project_name=True)] if q else []
    floor_filter = [floor_condition(floor)] if floor else []
    view_filter = [InspectionTask.status == FIELD_STATUS[view]] if view else []
    fingerprint = hashlib.sha256(
        json.dumps([assigned_to_me, str(project_id), q, floor, view]).encode()
    ).hexdigest()[:16]
    sort_time = func.coalesce(
        InspectionTask.completed_at,
        InspectionTask.dispatched_at,
        InspectionTask.created_at,
    )
    where = [*base, *search, *floor_filter, *view_filter]
    key = decode_cursor(cursor, fingerprint)
    if key is not None:
        try:
            moment = datetime.fromisoformat(key[0])
            identifier = UUID(key[1])
        except (ValueError, TypeError, IndexError) as exc:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
        where.append(
            or_(
                sort_time < moment,
                and_(sort_time == moment, InspectionTask.id < identifier),
            )
        )
    rows = db.execute(
        select(InspectionTask, sort_time)
        .where(*where)
        .order_by(sort_time.desc(), InspectionTask.id.desc())
        .limit(limit + 1)
    ).all()
    tasks = [row[0] for row in rows[:limit]]
    next_cursor = None
    if len(rows) > limit:
        task, moment = rows[limit - 1]
        stamp = moment if isinstance(moment, datetime) else task.created_at
        next_cursor = encode_cursor(
            fingerprint, [stamp.isoformat(), str(task.id)]
        )
    counts = dict(
        db.execute(
            select(InspectionTask.status, func.count())
            .where(*base, *search, *floor_filter)
            .group_by(InspectionTask.status)
        ).all()
    )
    zone_floor = (
        select(ProjectZone.floor)
        .where(ProjectZone.id == InspectionTask.zone_id)
        .scalar_subquery()
    )
    floors: dict[str | None, int] = {}
    for value, number in db.execute(
        select(zone_floor, func.count())
        .where(*base, *search, *view_filter)
        .group_by(zone_floor)
    ).all():
        floors[value] = floors.get(value, 0) + number
    header = {
        "counts": {
            name: int(counts.get(status, 0))
            for name, status in FIELD_STATUS.items()
        },
        "floors": [
            {"floor": name, "count": floors[name]}
            for name in sorted(floors, key=floor_sort_key)
        ],
        "needs_after_photos": needs_after_photos(db, base, search),
    }
    return tasks, next_cursor, header


def needs_after_photos(
    db: Session,
    base: list[ColumnElement[bool]],
    search: list[ColumnElement[bool]],
) -> int:
    """最新紀錄是「改善中」、還沒有任何改善後照片的缺失數。

    範圍是「我的／全部」、專案、搜尋篩出的單，不受狀態晶片與樓層影響。
    """
    photo = exists(
        select(1).where(
            Evidence.deficiency_id == ResultDeficiency.id,
            Evidence.deleted_at.is_(None),
            Evidence.voided_at.is_(None),
        )
    )
    return int(
        db.scalar(
            select(func.count(ResultDeficiency.id))
            .select_from(ResultDeficiency)
            .join(
                InspectionResult,
                InspectionResult.id == ResultDeficiency.result_id,
            )
            .join(
                InspectionTask, InspectionTask.id == ResultDeficiency.task_id
            )
            .where(
                *base,
                *search,
                valid_fail_results(),
                latest_follow_up_state(ResultDeficiency.id) == "IMPROVING",
                ~photo,
            )
        )
        or 0
    )
