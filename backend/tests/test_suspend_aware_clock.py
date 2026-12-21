"""#1203：測試時鐘扣除主機睡眠，登入狀態不因睡眠而逾時。"""

from datetime import UTC, datetime, timedelta

from app.auth.sessions import _is_expired
from app.db import clock
from app.models import AuthSession
from tests.suspend_aware_clock import SuspendAwareClock

_START = datetime(2026, 12, 20, 6, 11, 38, tzinfo=UTC)
# PR #1201 本機完整檢查期間，主機實際閒置睡眠的秒數。
_OBSERVED_SLEEP = timedelta(seconds=12729)


class _FakeHost:
    """分開控制牆上時間與單調時間，模擬主機執行與睡眠。"""

    def __init__(self) -> None:
        self.wall_time = _START
        self.monotonic_seconds = 1000.0

    def run(self, seconds: float) -> None:
        self.wall_time += timedelta(seconds=seconds)
        self.monotonic_seconds += seconds

    def sleep(self, duration: timedelta) -> None:
        self.wall_time += duration

    def wall(self) -> datetime:
        return self.wall_time

    def monotonic(self) -> float:
        return self.monotonic_seconds


def _clock(host: _FakeHost) -> SuspendAwareClock:
    return SuspendAwareClock(host.wall, host.monotonic)


def test_without_suspend_returns_wall_time_unchanged():
    host = _FakeHost()
    source = _clock(host)
    for seconds in (0.0, 0.3, 5.0, 59.0):
        host.run(seconds)
        assert source() == host.wall_time
    # 校時微調讓牆上時間略快，未達門檻時仍照實回傳。
    host.wall_time += timedelta(milliseconds=200)
    assert source() == host.wall_time


def test_session_survives_observed_host_sleep():
    host = _FakeHost()
    source = _clock(host)
    created = source()
    row = AuthSession(
        last_seen_at=created, expires_at=created + timedelta(hours=8)
    )
    host.run(0.05)
    host.sleep(_OBSERVED_SLEEP)
    host.run(0.05)
    now = source()
    assert now - created == timedelta(seconds=0.1)
    assert not _is_expired(row, now, timedelta(minutes=60))
    # 同一段時間若照牆上時間計算，就是 #1203 看到的閒置逾時。
    assert _is_expired(row, host.wall_time, timedelta(minutes=60))


def test_multiple_suspends_accumulate_and_time_keeps_moving():
    host = _FakeHost()
    source = _clock(host)
    first = source()
    host.sleep(timedelta(minutes=90))
    host.run(2)
    second = source()
    host.run(3)
    host.sleep(timedelta(hours=2))
    host.run(1)
    third = source()
    assert second - first == timedelta(seconds=2)
    assert third - second == timedelta(seconds=4)


def test_backward_clock_step_is_not_compensated():
    host = _FakeHost()
    source = _clock(host)
    host.run(10)
    source()
    host.wall_time -= timedelta(seconds=5)
    assert source() == host.wall_time


def test_autouse_fixture_installs_clock_and_reset_keeps_it():
    assert isinstance(clock._clock_source, SuspendAwareClock)
    fixed = datetime(2030, 1, 1, tzinfo=UTC)
    clock.set_clock(lambda: fixed)
    assert clock.utc_now() == fixed
    clock.reset_clock()
    assert isinstance(clock._clock_source, SuspendAwareClock)
    assert abs(clock.utc_now() - datetime.now(UTC)) < timedelta(seconds=1)
