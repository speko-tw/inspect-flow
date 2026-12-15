"""F3：報告產製並行名額的取得、拒絕與歸還。"""

import threading
from uuid import uuid4

import pytest

from app.services import report_generation_limits as limits


@pytest.fixture(autouse=True)
def _small_limits(monkeypatch):
    monkeypatch.setattr(limits, "MAX_CONCURRENT_GENERATIONS", 2)
    monkeypatch.setattr(limits, "MAX_GENERATIONS_PER_USER", 1)


def test_same_user_is_limited_before_server_capacity():
    user = uuid4()
    with limits.generation_slot(user):
        with pytest.raises(limits.GenerationBusyError) as caught:
            with limits.generation_slot(user):
                pytest.fail("同一使用者不得同時取得第二個名額")
        assert caught.value.scope == "user"


def test_server_capacity_rejects_a_different_user():
    with limits.generation_slot(uuid4()), limits.generation_slot(uuid4()):
        with pytest.raises(limits.GenerationBusyError) as caught:
            with limits.generation_slot(uuid4()):
                pytest.fail("全站名額用盡後不得再取得")
        assert caught.value.scope == "server"


def test_slot_is_released_after_success_and_after_error():
    user = uuid4()
    with limits.generation_slot(user):
        pass
    with pytest.raises(RuntimeError):
        with limits.generation_slot(user):
            raise RuntimeError("synthetic failure")
    # 兩次都歸還後，名額計數回到零，下一次可再取得。
    with limits.generation_slot(user):
        assert limits._active_total == 1
    assert limits._active_total == 0
    assert limits._active_by_user == {}


def test_concurrent_requests_never_exceed_capacity():
    barrier = threading.Barrier(8)
    held = 0
    peak = 0
    guard = threading.Lock()
    rejected = 0

    def worker():
        nonlocal held, peak, rejected
        barrier.wait()
        try:
            with limits.generation_slot(uuid4()):
                with guard:
                    held += 1
                    peak = max(peak, held)
                threading.Event().wait(0.05)
                with guard:
                    held -= 1
        except limits.GenerationBusyError:
            with guard:
                rejected += 1

    threads = [threading.Thread(target=worker) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert peak <= 2
    assert rejected >= 6
    assert limits._active_total == 0
