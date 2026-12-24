"""RPT-R06：掛載帶正式權限與 Storage 依賴的報告樣板路由。"""

import threading

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.api.v1.report_templates import (
    create_report_template_candidate_router,
    create_report_template_router,
)
from app.auth.access import (
    require_any_project_member_or_template_management,
    require_template_management,
)
from app.auth.dependencies import get_db
from app.db.unit_of_work import unit_of_work
from app.models.reports import ReportTemplate
from app.services.operator import OperatorNotFoundError, get_current_operator
from app.services.report_generation import _demo_template
from app.storage import LocalStorage, get_storage_settings

_DB = Depends(get_db, scope="function")
_BUILTIN_SETUP_LOCK = threading.Lock()


def _actor_id(db: Session = _DB):
    """由請求範圍取得目前操作者識別碼。"""
    return get_current_operator(db).id


def _ensure_builtin_template() -> None:
    """在接收請求前建立缺少的內建樣板，避免讀取路由升級交易。"""
    try:
        with _BUILTIN_SETUP_LOCK, unit_of_work() as db:
            connection = db.connection()
            if connection.dialect.name == "sqlite":
                connection.exec_driver_sql("BEGIN IMMEDIATE")
            builtin_id = db.scalar(
                select(ReportTemplate.id).where(
                    ReportTemplate.project_id.is_(None),
                    ReportTemplate.is_builtin.is_(True),
                )
            )
            if builtin_id is None:
                _demo_template(
                    db,
                    LocalStorage(get_storage_settings().root),
                    get_current_operator(db).id,
                )
    except OperationalError as exc:
        reason = str(exc.orig).lower()
        if "no such table" in reason or "does not exist" in reason:
            return
        raise
    except OperatorNotFoundError:
        # setup 尚未建立系統操作者時，不阻擋部署完成後啟動服務。
        return


def initialize_report_template_routes() -> None:
    """呼叫端有自訂 FastAPI lifespan 時的樣板初始化入口。"""
    _ensure_builtin_template()


router = APIRouter()
router.include_router(
    create_report_template_router(
        require_template_manage=require_template_management,
        read_dependency=require_any_project_member_or_template_management,
        db_dependency=get_db,
        storage_dependency=lambda: LocalStorage(get_storage_settings().root),
        actor_id_dependency=_actor_id,
    )
)
router.include_router(
    create_report_template_candidate_router(db_dependency=get_db)
)
router.add_event_handler("startup", _ensure_builtin_template)
