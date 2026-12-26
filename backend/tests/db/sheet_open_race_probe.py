"""T8 競爭測試的實際 SQL 等待探針，不代替產品鎖入口。"""

import re
from threading import Event, local
from time import monotonic

from sqlalchemy import event, text


def _normalized_sql(sql):
    """DBAPI具名參數與PG伺服器位置參數只統一表示，不放寬查詢目標。"""
    sql = re.sub(r"%\([^)]+\)s|%s|\$[0-9]*", "?", sql)
    return " ".join(sql.split())


class LockRace:
    """第一交易持有實際鎖後，確認第二交易的 SQL 真正被阻擋。"""

    def __init__(self, engine, first, lead_sql, trail_sql):
        self.engine = engine
        self.first = first
        self.lead_sql = lead_sql
        self.trail_sql = trail_sql
        self.role = local()
        self.held = Event()
        self.competing = Event()
        self.returned = Event()
        self.release = Event()
        self.trace = {}

    def before(self, conn, cursor, sql, params, context, many):
        """記錄即將進入DBAPI的競爭SQL，PG另保存連線pid。"""
        if (
            self.held.is_set()
            and getattr(self.role, "name", None) != self.first
            and not self.competing.is_set()
            and (
                self.trail_sql(sql)
                if self.engine.dialect.name == "postgresql"
                else sql.lstrip().startswith(("UPDATE ", "DELETE ", "INSERT "))
            )
        ):
            self.trace["sql"] = sql
            if self.engine.dialect.name == "postgresql":
                self.trace["waiter"] = cursor.connection.info.backend_pid
            self.competing.set()

    def after(self, conn, cursor, sql, params, context, many):
        """第一交易已取得真實資料鎖才暫停，競爭交易不得提早返回。"""
        role = getattr(self.role, "name", None)
        if (
            role == self.first
            and not self.held.is_set()
            and self.lead_sql(sql)
        ):
            if self.engine.dialect.name == "postgresql":
                self.trace["holder"] = cursor.connection.info.backend_pid
            self.held.set()
            assert self.release.wait(20), "第一交易未被釋放"
        if role != self.first and sql == self.trace.get("sql"):
            self.returned.set()

    def confirm_wait(self):
        """PG驗blocker PID，SQLite驗實際寫入呼叫在持鎖期間無法返回。"""
        assert self.competing.wait(10), "沒有觀察到競爭SQL"
        assert not self.returned.wait(0.05), "競爭SQL未被第一交易阻擋"
        if self.engine.dialect.name != "postgresql":
            return
        deadline = monotonic() + 10
        with self.engine.connect().execution_options(
            isolation_level="AUTOCOMMIT",
        ) as probe:
            assert probe.exec_driver_sql("SELECT current_database()").scalar()
            observed = None
            while monotonic() < deadline:
                observed = probe.execute(
                    text(
                        "SELECT wait_event_type, query, "
                        "pg_blocking_pids(pid) AS blockers "
                        "FROM pg_stat_activity WHERE pid=:pid"
                    ),
                    {"pid": self.trace["waiter"]},
                ).one_or_none()
                if (
                    observed is not None
                    and observed.wait_event_type == "Lock"
                    and self.trace["holder"] in observed.blockers
                    and _normalized_sql(self.trace["sql"]).startswith(
                        _normalized_sql(observed.query)
                    )
                ):
                    print("DEMO PostgreSQL blocking PID verified")
                    return
                self.release.wait(0.01)
        raise AssertionError(f"未驗到PG真實鎖等待：{observed}")

    def __enter__(self):
        event.listen(self.engine, "before_cursor_execute", self.before)
        event.listen(self.engine, "after_cursor_execute", self.after)
        return self

    def __exit__(self, *_):
        self.release.set()
        event.remove(self.engine, "before_cursor_execute", self.before)
        event.remove(self.engine, "after_cursor_execute", self.after)
