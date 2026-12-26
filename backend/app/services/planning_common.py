"""規劃領域共用的錯誤型別、稽核事件登記與專案權限檢查。"""

import uuid

from sqlalchemy.orm import Session

from app.permission_codes import PermissionCode, permission_code_scope
from app.services.audit import (
    AuditEventKind,
    register_audit_event,
)
from app.services.operator import get_current_operator
from app.services.permissions import (
    calculate_effective_access,
)


class PlanningError(ValueError):
    """表示規劃操作違反權限或領域規則，供 API 轉成穩定錯誤碼。"""

    def __init__(
        self,
        code: str,
        message: str | None = None,
        *,
        fields: list[dict[str, str]] | None = None,
    ) -> None:
        self.code = code
        self.fields = fields
        super().__init__(message or code)


# ALG-R24：下列分區、Task 與查核項目各屬單一專案；即使修改內容
# 沒有 project_id，也須保留所屬專案。
for _event, _entity, _kind, _fields in (
    (
        "project_zone.created",
        "project_zone",
        AuditEventKind.CREATED,
        ("project_id", "name"),
    ),
    (
        "project_zone.updated",
        "project_zone",
        AuditEventKind.UPDATED,
        ("name",),
    ),
    (
        "project_zone.deleted",
        "project_zone",
        AuditEventKind.DELETED,
        ("project_id", "name"),
    ),
    (
        "inspection_task.deleted",
        "inspection_task",
        AuditEventKind.DELETED,
        (
            "project_id",
            "status",
            "item_count",
            "inspection_type",
            "system",
            "zone_id",
            "assignee_id",
            "started_by",
            "batch_id",
            "creation_group_id",
            "via",
        ),
    ),
    (
        "inspection_task.cancelled",
        "inspection_task",
        AuditEventKind.UPDATED,
        ("status", "cancellation_reason"),
    ),
    (
        "inspection_task.restored",
        "inspection_task",
        AuditEventKind.UPDATED,
        ("status",),
    ),
    (
        "inspection_task.location_updated",
        "inspection_task",
        AuditEventKind.UPDATED,
        ("zone_id", "location_text"),
    ),
    (
        "inspection_task.renamed",
        "inspection_task",
        AuditEventKind.UPDATED,
        ("name",),
    ),
    (
        "inspection_task.items_updated",
        "inspection_task",
        AuditEventKind.UPDATED,
        ("items",),
    ),
    (
        "project_inspection_item.deactivated",
        "project_inspection_item",
        AuditEventKind.UPDATED,
        ("title", "is_active"),
    ),
    (
        "project_inspection_item.reactivated",
        "project_inspection_item",
        AuditEventKind.UPDATED,
        ("title", "is_active"),
    ),
    (
        "project_inspection_item.deleted",
        "project_inspection_item",
        AuditEventKind.DELETED,
        ("project_id", "title"),
    ),
    (
        "project_inspection_item.created",
        "project_inspection_item",
        AuditEventKind.CREATED,
        ("project_id", "title"),
    ),
    (
        "project_inspection_item.updated",
        "project_inspection_item",
        AuditEventKind.UPDATED,
        ("title", "instruction", "reinspection_required"),
    ),
):
    register_audit_event(
        _event,
        entity_type=_entity,
        kind=_kind,
        # ALG-R22：名稱快照避免任務刪除後無法辨認；舊事件得不帶此欄。
        fields=(*_fields, "task_name")
        if _entity == "inspection_task"
        else _fields,
        optional_fields=(
            (
                "task_name",
                "inspection_type",
                "system",
                "zone_id",
                "assignee_id",
                "started_by",
                "batch_id",
                "creation_group_id",
                "via",
            )
            if _event == "inspection_task.deleted"
            else ("task_name",)
            if _entity == "inspection_task"
            else ()
        ),
        project_scoped=True,
        always_recorded=("reinspection_required",)
        if _event == "project_inspection_item.updated"
        else ("title",)
        if _event
        in {
            "project_inspection_item.deactivated",
            "project_inspection_item.reactivated",
        }
        else (),
        nullable_fields=("zone_id", "assignee_id", "started_by", "batch_id")
        if _event == "inspection_task.deleted"
        else ("reinspection_required",)
        if _event == "project_inspection_item.updated"
        else ("zone_id", "location_text")
        if _event == "inspection_task.location_updated"
        else (),
    )


def _require_permission(
    session: Session, project_id: uuid.UUID, permission: str
) -> uuid.UUID:
    operator = get_current_operator(session)
    permissions = _project_permissions(session, project_id)
    if permission not in permissions:
        raise PlanningError("authorization.forbidden")
    return operator.id


def project_permissions_for(
    session: Session, project_id: uuid.UUID
) -> frozenset[str]:
    """依 AUT-R19 回傳 Admin 全權限或固定角色持有的專案權限。"""
    operator = get_current_operator(session)
    access = calculate_effective_access(
        session, user_id=operator.id, project_id=project_id
    )
    if access.is_admin:
        return frozenset(
            code.value
            for code in PermissionCode
            if permission_code_scope(code.value) == "project"
        )
    return access.project_permissions


def _project_permissions(
    session: Session, project_id: uuid.UUID
) -> frozenset[str]:
    return project_permissions_for(session, project_id)
