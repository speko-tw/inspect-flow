"""#778：make check-postgres 的逾期日期／跨專案驗收入口。"""

from tests.db.test_planning_api_postgresql import (
    _dispose_shared_engine as _dispose_shared_engine,
)
from tests.db.test_planning_api_postgresql import (
    db_session as db_session,
)
from tests.db.test_planning_api_postgresql import (
    engine as engine,
)
from tests.db.test_planning_api_postgresql import (
    make_client as make_client,
)
from tests.db.test_planning_api_postgresql import (
    migrated_url as migrated_url,
)


def test_overdue_boundaries_and_projection_on_database(
    db_session, make_client, monkeypatch
):
    """ADM-AC57：CI 的真 PostgreSQL 入口實跑日期與聚合投影。"""
    from tests.api.test_overdue_plans import (
        test_overdue_boundaries_states_and_projection as assert_boundaries,
    )

    assert_boundaries(db_session, make_client, monkeypatch)


def test_overdue_cross_project_isolation_on_database(
    db_session, make_client, monkeypatch
):
    """ADM-AC58：CI 的真 PostgreSQL 入口實跑跨專案計數及授權。"""
    from tests.api.test_overdue_plans import (
        test_overdue_cross_project_isolation as assert_isolation,
    )

    assert_isolation(db_session, make_client, monkeypatch)
