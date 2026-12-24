"""RPT-R06：掛載帶正式權限與 Storage 依賴的報告樣板路由。"""

import logging
import threading

from fastapi import APIRouter, Depends
from sqlalchemy.exc import SQLAlchemyError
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
from app.models import User
from app.services.operator import OperatorNotFoundError, get_current_operator
from app.services.report_generation import initialize_builtin_template
from app.services.report_templates import ReportTemplateError
from app.storage import LocalStorage, get_storage_settings

logger = logging.getLogger(__name__)

_DB = Depends(get_db, scope="function")
_READER = Depends(
    require_any_project_member_or_template_management, scope="function"
)
_BUILTIN_SETUP_LOCK = threading.Lock()


def _actor_id(db: Session = _DB):
    """由請求範圍取得目前操作者識別碼。"""
    return get_current_operator(db).id


def _can_manage(user: User = _READER) -> bool:
    """份數是全系統資料，只給有範本管理權的人看。"""
    return bool(user.is_admin or user.can_manage_templates)


def _ensure_builtin_template() -> None:
    """在接收請求前登錄內建版面，避免讀取路由升級交易。

    失敗只記警告、不阻擋啟動：其他功能不該因為樣板暫時存不進去而全部
    停擺；之後建立報告時會再補建。
    """
    try:
        with _BUILTIN_SETUP_LOCK, unit_of_work() as db:
            connection = db.connection()
            if connection.dialect.name == "sqlite":
                connection.exec_driver_sql("BEGIN IMMEDIATE")
            initialize_builtin_template(
                db,
                LocalStorage(get_storage_settings().root),
                get_current_operator(db).id,
            )
    except OperatorNotFoundError:
        # 尚未完成系統初始化，還沒有可記為建立者的帳號；不是異常。
        return
    except (OSError, SQLAlchemyError, ReportTemplateError, ValueError) as exc:
        # 只記例外型別：訊息可能夾帶路徑、連線字串或參數。
        logger.warning(
            "內建報告樣板初始化未完成，建立報告時會再補建 error_type=%s",
            type(exc).__name__,
        )


def initialize_report_template_routes() -> None:
    """應用程式 lifespan 的樣板初始化入口。"""
    _ensure_builtin_template()


router = APIRouter()
router.include_router(
    create_report_template_router(
        require_template_manage=require_template_management,
        read_dependency=require_any_project_member_or_template_management,
        db_dependency=get_db,
        storage_dependency=lambda: LocalStorage(get_storage_settings().root),
        actor_id_dependency=_actor_id,
        can_manage_dependency=_can_manage,
    )
)
router.include_router(
    create_report_template_candidate_router(db_dependency=get_db)
)
