"""#1080：查核模組提供管理台最小投影，所有統計在資料庫完成。"""

import base64
import binascii
import json
from datetime import timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import and_, case, func, literal, or_, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.pagination import ilike_contains
from app.db.clock import utc_now
from app.models import (
    InspectionPlan,
    InspectionResult,
    InspectionTask,
    Project,
    ProjectMember,
    User,
)
from app.services.account_status import effectively_active_user_clause
from app.services.overdue_plans import (
    overdue_deadline_filter,
    taipei_today,
    unfinished_plan_filters,
)
from app.services.permissions import (
    active_project_managers_statement,
    calculate_effective_access,
)


def _project_totals():
    """單案一列；先分別彙總以免多個經理、計畫和任務互相倍增。"""
    task = InspectionTask
    plan = InspectionPlan
    active = and_(
        Project.lifecycle_state != "ARCHIVED", plan.is_archived.is_(False)
    )
    cutoff = utc_now() - timedelta(days=7)
    stalled = or_(
        and_(task.status == "PENDING", task.dispatched_at <= cutoff),
        and_(task.status == "IN_PROGRESS", task.started_at <= cutoff),
    )
    counts = (
        select(
            task.project_id,
            func.count(case((active & (task.status == "PENDING"), 1))).label(
                "pending_count"
            ),
            func.count(
                case((active & (task.status == "IN_PROGRESS"), 1))
            ).label("in_progress_count"),
            func.count(case((task.status == "COMPLETED", 1))).label(
                "completed_count"
            ),
            func.count(
                case(
                    (
                        task.status.in_(
                            ("PENDING", "IN_PROGRESS", "COMPLETED")
                        ),
                        1,
                    )
                )
            ).label("denominator"),
            func.count(case((active & stalled, 1))).label("stalled_count"),
            func.count(
                case(
                    (
                        active
                        & plan.status.not_in(("COMPLETED", "CANCELLED"))
                        & (task.status == "DRAFT"),
                        1,
                    )
                )
            ).label("draft_count"),
        )
        .join(plan, plan.id == task.plan_id)
        .join(Project, Project.id == task.project_id)
        .group_by(task.project_id)
        .subquery()
    )
    empty_plan = ~select(task.id).where(task.plan_id == plan.id).exists()
    plans = (
        select(
            plan.project_id,
            func.count(
                case((overdue_deadline_filter(taipei_today(utc_now())), 1))
            ).label("overdue_count"),
            func.count(case((empty_plan, 1))).label("empty_plan_count"),
        )
        .where(*unfinished_plan_filters())
        .group_by(plan.project_id)
        .subquery()
    )
    manager_rows = active_project_managers_statement().subquery()
    managers = (
        select(manager_rows.c.project_id, func.count().label("manager_count"))
        .group_by(manager_rows.c.project_id)
        .subquery()
    )
    members = (
        select(ProjectMember.project_id, func.count().label("member_count"))
        .join(User, User.id == ProjectMember.user_id)
        .where(effectively_active_user_clause())
        .group_by(ProjectMember.project_id)
        .subquery()
    )
    # 現場實際開始、完成與結果編修時間，不以專案基本資料更新代替。
    activity_rows = (
        select(task.project_id, task.started_at.label("occurred_at"))
        .union_all(
            select(task.project_id, task.completed_at),
            select(task.project_id, InspectionResult.updated_at).join(
                InspectionResult, InspectionResult.task_id == task.id
            ),
        )
        .subquery()
    )
    activity = (
        select(
            activity_rows.c.project_id,
            func.max(activity_rows.c.occurred_at).label("last_activity_at"),
        )
        .group_by(activity_rows.c.project_id)
        .subquery()
    )
    return (
        select(
            Project.id.label("project_id"),
            Project.name,
            Project.project_code,
            Project.lifecycle_state,
            Project.planned_completion_date,
            Project.updated_at,
            activity.c.last_activity_at,
            case(
                (
                    and_(
                        Project.lifecycle_state == "ACTIVE",
                        func.coalesce(managers.c.manager_count, 0) == 0,
                    ),
                    1,
                ),
                else_=0,
            ).label("no_manager_count"),
            *(
                func.coalesce(counts.c[key], 0).label(key)
                for key in (
                    "pending_count",
                    "in_progress_count",
                    "completed_count",
                    "denominator",
                    "stalled_count",
                )
            ),
            func.coalesce(plans.c.overdue_count, 0).label("overdue_count"),
            (
                func.coalesce(counts.c.draft_count, 0)
                + func.coalesce(plans.c.empty_plan_count, 0)
            ).label("undispatched_count"),
            func.coalesce(managers.c.manager_count, 0).label("manager_count"),
            func.coalesce(members.c.member_count, 0).label("member_count"),
        )
        .outerjoin(activity, activity.c.project_id == Project.id)
        .outerjoin(counts, counts.c.project_id == Project.id)
        .outerjoin(plans, plans.c.project_id == Project.id)
        .outerjoin(managers, managers.c.project_id == Project.id)
        .outerjoin(members, members.c.project_id == Project.id)
    ).subquery()


def _encode(payload: list[Any]) -> str:
    return (
        base64.urlsafe_b64encode(
            json.dumps(payload, separators=(",", ":")).encode()
        )
        .decode()
        .rstrip("=")
    )


def _page(session, statement, *, cursor, limit, context, score, name, key):
    """游標含完整排序鍵和查詢條件；條件改變不能沿用上一頁。"""
    if cursor:
        try:
            payload = json.loads(
                base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4))
            )
            ctx, rank, title, identifier = payload
            if (
                ctx != context
                or type(rank) is not int
                # 排序值在資料庫是 32 位元整數，超出會在 PostgreSQL 變成 500。
                or not 0 <= rank <= 2**31 - 1
                or not isinstance(title, str)
                or "\x00" in title
                or not isinstance(identifier, str)
                or _encode(payload) != cursor
            ):
                raise ValueError("invalid cursor")
            # 不成對的代理字元無法編成 UTF-8，交給資料庫會變成 500。
            title.encode("utf-8")
            if identifier != "none" or context[0] != "managers":
                UUID(identifier)
        except (
            ValueError,
            TypeError,
            binascii.Error,
            UnicodeError,
            RecursionError,
        ) as exc:
            raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from exc
        statement = statement.where(
            or_(
                score < rank,
                and_(score == rank, name > title),
                and_(score == rank, name == title, key > identifier),
            )
        )
    rows = (
        session.execute(
            statement.order_by(score.desc(), name, key).limit(limit + 1)
        )
        .mappings()
        .all()
    )
    more = len(rows) > limit
    items = [dict(row) for row in rows[:limit]]
    next_cursor = None
    if more:
        last = items[-1]
        next_cursor = _encode(
            [
                context,
                last["rank"],
                last["sort_name"],
                last["sort_id"],
            ]
        )
    for item in items:
        for field in ("rank", "sort_name", "sort_id"):
            item.pop(field, None)
        denominator = item.pop("denominator", 0)
        item["completion_denominator_count"] = denominator
        item["completion_rate"] = (
            item.get("completed_count", 0) / denominator if denominator else 0
        )
    return {"items": items, "next_cursor": next_cursor}


def get_console(
    session: Session,
    *,
    user_id: UUID,
    view: str = "projects",
    lifecycle: str = "current",
    anomaly: str | None = None,
    sort: str = "anomalies",
    query: str | None = None,
    manager_id: str | None = None,
    project_id: UUID | None = None,
    cursor: str | None = None,
    limit: int = 10,
) -> dict[str, Any]:
    """ADM-R06：只允許跨專案管理；查詢不載入照片、結果或報告。"""
    access = calculate_effective_access(session, user_id=user_id)
    if not access.is_active or not access.has_all_projects_management:
        raise APIError(ErrorCode.PERMISSION_DENIED, 403)
    if query and "\x00" in query:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422)
    totals = _project_totals()
    filters = []
    if lifecycle == "current":
        filters.append(totals.c.lifecycle_state != "ARCHIVED")
    elif lifecycle != "all":
        filters.append(totals.c.lifecycle_state == lifecycle)
    if project_id:
        filters.append(totals.c.project_id == project_id)
    if query and view == "projects":
        filters.append(
            or_(
                ilike_contains(totals.c.name, query),
                ilike_contains(totals.c.project_code, query),
            )
        )
    if manager_id:
        manager_rows = active_project_managers_statement().subquery()
        has_manager = select(manager_rows.c.user_id).where(
            manager_rows.c.project_id == totals.c.project_id
        )
        if manager_id == "none":
            filters.append(~has_manager.exists())
        else:
            filters.append(
                has_manager.where(
                    manager_rows.c.user_id == UUID(manager_id)
                ).exists()
            )
    anomalies = {
        "overdue": totals.c.overdue_count > 0,
        "stalled": totals.c.stalled_count > 0,
        "undispatched": totals.c.undispatched_count > 0,
        "no_manager": totals.c.no_manager_count > 0,
    }
    # 單選晶片只篩清單；概況一律排除封存，且不跟著晶片縮小。
    overview = (
        select(totals)
        .where(*filters, totals.c.lifecycle_state != "ARCHIVED")
        .subquery()
    )
    scoped = (
        select(totals)
        .where(*filters, *([anomalies[anomaly]] if anomaly else []))
        .subquery()
    )
    summary = dict(
        session.execute(
            select(
                func.count().label("project_count"),
                func.count(
                    case((overview.c.lifecycle_state == "ACTIVE", 1))
                ).label("active_project_count"),
                *(
                    func.coalesce(func.sum(overview.c[k]), 0).label(k)
                    for k in (
                        "pending_count",
                        "in_progress_count",
                        "completed_count",
                        "denominator",
                        "overdue_count",
                        "stalled_count",
                        "undispatched_count",
                    )
                ),
                func.coalesce(func.sum(overview.c.no_manager_count), 0).label(
                    "no_manager_count"
                ),
                select(func.count())
                .select_from(scoped)
                .scalar_subquery()
                .label("filtered_project_count"),
            )
        )
        .mappings()
        .one()
    )
    denominator = summary.pop("denominator")
    summary["completion_rate"] = (
        summary["completed_count"] / denominator if denominator else 0
    )
    context = [
        view,
        lifecycle,
        anomaly,
        sort,
        query,
        manager_id,
        str(project_id) if project_id else None,
    ]
    if view == "projects":
        data = _projects(session, scoped, access, sort, cursor, limit, context)
    elif view == "managers":
        data = _managers(session, scoped, sort, query, cursor, limit, context)
    else:
        data = _people(session, scoped, sort, query, cursor, limit, context)
    filtered = summary.pop("filtered_project_count")
    return {**data, "summary": summary, "filtered_project_count": filtered}


def _rank(table):
    return sum(
        (
            case((table.c[k] > 0, 1), else_=0)
            for k in (
                "overdue_count",
                "stalled_count",
                "undispatched_count",
            )
        ),
        case((table.c.no_manager_count > 0, 1), else_=0),
    )


def _projects(session, scoped, access, sort, cursor, limit, context):
    score = _rank(scoped) if sort == "anomalies" else literal(0)
    # DOM-R69：入口可見性也使用單一授權入口的結果，不再讀角色重算。
    readable = {
        pid
        for pid, codes in access.project_permissions_by_project.items()
        if "inspection_task.read" in codes
    }
    member = scoped.c.project_id.in_(readable)
    from sqlalchemy import String, cast

    key = cast(scoped.c.project_id, String)
    result = _page(
        session,
        select(
            scoped,
            (literal(access.is_admin) | member).label("can_open_project"),
            score.label("rank"),
            scoped.c.name.label("sort_name"),
            key.label("sort_id"),
        ),
        cursor=cursor,
        limit=limit,
        context=context,
        score=score,
        name=scoped.c.name,
        key=key,
    )
    ids = [row["project_id"] for row in result["items"]]
    managers: dict[UUID, list[dict[str, Any]]] = {}
    if ids:
        for pid, uid, name, username in session.execute(
            active_project_managers_statement()
            .where(ProjectMember.project_id.in_(ids))
            .order_by(User.username, User.id)
        ):
            managers.setdefault(pid, []).append(
                {
                    "user_id": uid,
                    "name": name or username,
                }
            )
    for row in result["items"]:
        row["managers"] = managers.get(row["project_id"], [])
    return result


def _managers(session, scoped, sort, query, cursor, limit, context):
    from sqlalchemy import String, cast

    manager = active_project_managers_statement().subquery()
    identity = func.coalesce(cast(manager.c.user_id, String), "none")
    title = func.coalesce(
        manager.c.name_zh, manager.c.username, "沒有專案經理"
    )
    grouped = (
        select(
            identity.label("manager_id"),
            title.label("name"),
            func.count().label("project_count"),
            *(
                func.sum(scoped.c[k]).label(k)
                for k in (
                    "pending_count",
                    "in_progress_count",
                    "completed_count",
                    "denominator",
                    "overdue_count",
                    "stalled_count",
                    "undispatched_count",
                    "manager_count",
                    "no_manager_count",
                )
            ),
        )
        .select_from(scoped)
        .outerjoin(manager, manager.c.project_id == scoped.c.project_id)
        .group_by(identity, title)
    )
    if query:
        grouped = grouped.having(ilike_contains(title, query))
    rows = grouped.subquery()
    score = _rank(rows) if sort == "anomalies" else literal(0)
    return _page(
        session,
        select(
            rows,
            score.label("rank"),
            rows.c.name.label("sort_name"),
            rows.c.manager_id.label("sort_id"),
        ),
        cursor=cursor,
        limit=limit,
        context=context,
        score=score,
        name=rows.c.name,
        key=rows.c.manager_id,
    )


def _people(session, scoped, sort, query, cursor, limit, context):
    from sqlalchemy import String, cast

    task, plan = InspectionTask, InspectionPlan
    current = and_(
        scoped.c.lifecycle_state != "ARCHIVED", plan.is_archived.is_(False)
    )
    cutoff = utc_now() - timedelta(days=7)
    stalled = or_(
        and_(task.status == "PENDING", task.dispatched_at <= cutoff),
        and_(task.status == "IN_PROGRESS", task.started_at <= cutoff),
    )
    overdue = and_(
        current,
        task.status.in_(("PENDING", "IN_PROGRESS")),
        plan.status.not_in(("COMPLETED", "CANCELLED")),
        overdue_deadline_filter(taipei_today(utc_now())),
    )
    pieces = []
    for attribution in (task.assignee_id, task.started_by, task.completed_by):
        pieces.append(
            select(
                task.id.label("task_id"),
                attribution.label("user_id"),
                task.project_id,
                case(
                    (
                        current
                        & (attribution == task.assignee_id)
                        & (task.status == "PENDING"),
                        1,
                    ),
                    else_=0,
                ).label("assigned_pending_count"),
                case(
                    (
                        current
                        & (attribution == task.assignee_id)
                        & (task.status == "IN_PROGRESS"),
                        1,
                    ),
                    else_=0,
                ).label("assigned_in_progress_count"),
                case(
                    (
                        current
                        & (attribution == task.started_by)
                        & (task.status == "IN_PROGRESS"),
                        1,
                    ),
                    else_=0,
                ).label("started_in_progress_count"),
                case(
                    (
                        (attribution == task.completed_by)
                        & (task.status == "COMPLETED"),
                        1,
                    ),
                    else_=0,
                ).label("completed_by_count"),
                case(
                    (current & (attribution == task.assignee_id) & stalled, 1),
                    else_=0,
                ).label("stalled_count"),
                case(
                    (overdue & (attribution == task.assignee_id), 1), else_=0
                ).label("overdue_count"),
                case(
                    (
                        (attribution == task.completed_by)
                        & (task.status == "COMPLETED")
                        & (
                            task.completed_at >= utc_now() - timedelta(days=30)
                        ),
                        1,
                    ),
                    else_=0,
                ).label("recent_completed_count"),
            )
            .join(plan, plan.id == task.plan_id)
            .join(scoped, scoped.c.project_id == task.project_id)
            .where(
                attribution.is_not(None),
                or_(
                    current
                    & task.status.in_(("PENDING", "IN_PROGRESS"))
                    & (attribution == task.assignee_id),
                    current
                    & (task.status == "IN_PROGRESS")
                    & (attribution == task.started_by),
                    (task.status == "COMPLETED")
                    & (attribution == task.completed_by),
                ),
            )
        )
    # 同一任務同一人可能同時是指派／開始／完成者；UNION 去重後再加總。
    work = pieces[0].union(*pieces[1:]).subquery()
    fields = (
        "assigned_pending_count",
        "assigned_in_progress_count",
        "started_in_progress_count",
        "completed_by_count",
        "stalled_count",
        "overdue_count",
        "recent_completed_count",
    )
    title = func.coalesce(User.name_zh, User.username)
    statement = (
        select(
            User.id.label("user_id"),
            title.label("name"),
            User.username,
            *(func.sum(work.c[k]).label(k) for k in fields),
            func.count(func.distinct(work.c.project_id)).label(
                "project_count"
            ),
        )
        .join(work, work.c.user_id == User.id)
        .group_by(User.id, User.name_zh, User.username)
    )
    if query:
        statement = statement.where(
            or_(
                ilike_contains(User.username, query),
                ilike_contains(User.name_zh, query),
            )
        )
    rows = statement.subquery()
    score = (
        rows.c.stalled_count + rows.c.overdue_count
        if sort == "anomalies"
        else literal(0)
    )
    key = cast(rows.c.user_id, String)
    return _page(
        session,
        select(
            rows,
            score.label("rank"),
            rows.c.name.label("sort_name"),
            key.label("sort_id"),
        ),
        cursor=cursor,
        limit=limit,
        context=context,
        score=score,
        name=rows.c.name,
        key=key,
    )
