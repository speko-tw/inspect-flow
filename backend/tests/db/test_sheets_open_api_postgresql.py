"""SHT-AC59：以原生資料庫 fixtures 驗證開單 API 的冪等與外鍵錯誤。"""

from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine

from app.db.engine import get_engine
from app.main import create_app
from tests.api.test_inspection_sheets_open import world as world
from tests.api.test_sheet_open_checklist_handoff import (
    test_invalid_checklist_is_atomic_and_records_core_error_contract,
)
from tests.api.test_sheets_open_core import (
    test_http_deleted_references_return_validation,
    test_http_open_replays_original_response,
)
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
    migrated_url as migrated_url,
)

__all__ = [
    "test_http_deleted_references_return_validation",
    "test_http_open_replays_original_response",
    "test_invalid_checklist_is_atomic_and_records_core_error_contract",
]


@pytest.fixture
def make_client(engine: Engine) -> Callable[[], TestClient]:
    """防止原 API 案例在不同 fixture scope 下悄悄落到 SQLite。"""

    def create_client() -> TestClient:
        app_engine = get_engine()
        assert app_engine.url == engine.url
        assert app_engine.dialect.name == engine.dialect.name
        if engine.dialect.name == "postgresql":
            with app_engine.connect() as connection:
                database = connection.exec_driver_sql(
                    "SELECT current_database()"
                ).scalar_one()
            assert database == engine.url.database
            print(f"APP_DATABASE dialect=postgresql database={database}")
        return TestClient(create_app(), base_url="https://testserver")

    return create_client
