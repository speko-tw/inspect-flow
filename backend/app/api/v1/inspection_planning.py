"""規劃 API 的相容匯出入口，由 T6 移除。

原本集中在此檔的路由已依責任拆到各自的模組，並共用
``inspection_planning_common.router``；本檔只依原本的路由順序匯入它們。
路由註冊順序就是 OpenAPI 的路徑順序，也是
``app.auth.access`` 盤點路由時的順序，所以下面的匯入順序不得調整，
也不得改成巢狀 ``include_router``（盤點只走一層，會漏掉巢狀路由）。
不得在此新增路由或邏輯。
"""

# isort: off
from app.api.v1.inspection_planning_common import router

# 順序即原檔的路由順序：Plan 清單與建立、分區、Plan 詳情與修改、
# Task、Plan 封存與取消封存、專案查核項目寫入。
from app.api.v1 import inspection_planning_plans  # noqa: F401
from app.api.v1 import project_zones  # noqa: F401
from app.api.v1 import inspection_planning_plan_detail  # noqa: F401
from app.api.v1 import inspection_planning_tasks  # noqa: F401
from app.api.v1 import inspection_planning_plan_lifecycle  # noqa: F401
from app.api.v1 import project_inspection_items_write  # noqa: F401

# isort: on

__all__ = ["router"]
