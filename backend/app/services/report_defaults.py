"""RPT-R37：專案報告預設值與只讀配號高水位。"""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode, FieldErrorCode
from app.models import Project, ReportSequence, ReportTemplate, User
from app.services.audit import record_audit_event
from app.services.project_lifecycle import (
    LifecycleError,
    require_project_writable,
)
from app.services.report_state import (
    ReportStateError,
    _check_template,
    _lock_project,
)


def highest_assigned_number(db: Session, project_id: UUID) -> int:
    """配號序列包含釋放歷史；不因取消草稿把高水位倒退。"""
    return (
        db.scalar(
            select(func.max(ReportSequence.last_sequence)).where(
                ReportSequence.project_id == project_id,
            )
        )
        or 0
    )


def read_defaults(db: Session, project: Project, *, can_manage: bool) -> dict:
    """工程師可讀預設值，高水位僅設定管理者可見。"""
    template = (
        db.get(ReportTemplate, project.default_report_template_id)
        if project.default_report_template_id
        else None
    )
    result = {
        "default_template_id": str(project.default_report_template_id)
        if project.default_report_template_id
        else None,
        "default_template_name": template.name if template else None,
        "report_number_start": project.report_number_start or 1,
    }
    if can_manage:
        result["highest_assigned_number"] = highest_assigned_number(
            db, project.id
        )
    return result


def write_defaults(db: Session, project_id: UUID, actor: User, changes: dict):
    """只驗證並寫入有變動的欄位；候選樣板鎖先於專案配號鎖。"""
    try:
        require_project_writable(db, project_id, report=True)
    except LifecycleError as exc:
        raise APIError(ErrorCode(exc.code), exc.status) from exc
    template_id = changes.get("default_template_id")
    if "default_template_id" in changes and template_id is not None:
        template = db.get(ReportTemplate, template_id)
        if template is None or template.active_version_id is None:
            raise APIError(
                ErrorCode.REPORT_TEMPLATE_UNAVAILABLE,
                422,
                fields=[
                    {
                        "path": "/default_template_id",
                        "code": FieldErrorCode.INVALID.value,
                    }
                ],
            )
        try:
            _check_template(db, template.active_version_id, project_id)
        except ReportStateError as exc:
            raise APIError(
                ErrorCode.REPORT_TEMPLATE_UNAVAILABLE,
                422,
                fields=[
                    {
                        "path": "/default_template_id",
                        "code": FieldErrorCode.INVALID.value,
                    }
                ],
            ) from exc
    _lock_project(db, project_id)
    project = db.get(Project, project_id, populate_existing=True)
    assert project is not None
    changed = False
    if "report_number_start" in changes:
        value = changes["report_number_start"]
        if value != (project.report_number_start or 1):
            floor = max(
                1,
                project.report_number_start or 1,
                highest_assigned_number(db, project_id),
            )
            if value is None or isinstance(value, bool) or value < floor:
                raise APIError(
                    ErrorCode.REQUEST_VALIDATION_FAILED,
                    422,
                    fields=[
                        {
                            "path": "/report_number_start",
                            "code": FieldErrorCode.INVALID.value,
                            "message": "起始號只能往上調。",
                        }
                    ],
                )
            record_audit_event(
                db,
                "report.number_start_changed",
                entity_id=project_id,
                project_id=project_id,
                before={"report_number_start": project.report_number_start},
                after={"report_number_start": value},
            )
            project.report_number_start = value
            changed = True
    if (
        "default_template_id" in changes
        and template_id != project.default_report_template_id
    ):
        record_audit_event(
            db,
            "report.default_template_changed",
            entity_id=project_id,
            project_id=project_id,
            before={
                "default_template_id": str(project.default_report_template_id)
                if project.default_report_template_id
                else None
            },
            after={
                "default_template_id": str(template_id)
                if template_id
                else None
            },
        )
        project.default_report_template_id = template_id
        changed = True
    if changed:
        project.updated_by = actor.id
        db.flush()
    return project
