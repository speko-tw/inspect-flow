"""#1264、CMV-R22：任務檢查人員判斷（現場與報告共用）。"""

from app.models import InspectionTask
from app.services.task_inspector import resolve_task_inspector


def _task(**changes) -> InspectionTask:
    values = {
        "status": "COMPLETED",
        "proxy_entry": False,
        "actual_inspector": None,
        "actual_inspector_identity_type": None,
        "completed_by_snapshot": {"name_zh": "示範甲"},
    }
    values.update(changes)
    # 不寫入資料庫的暫時物件；判斷只讀任務自己的欄位。
    return InspectionTask(**values)


def test_unfinished_task_has_no_inspector():
    result = resolve_task_inspector(_task(status="IN_PROGRESS"))
    assert (result.completed, result.name, result.proxy) == (
        False,
        None,
        False,
    )


def test_regular_completion_uses_the_completer_snapshot():
    result = resolve_task_inspector(_task())
    assert (result.name, result.proxy, result.recorder_name) == (
        "示範甲",
        False,
        "示範甲",
    )


def test_proxy_uses_actual_inspector_and_records_the_recorder():
    result = resolve_task_inspector(
        _task(
            proxy_entry=True,
            actual_inspector=" 外部乙 ",
            actual_inspector_identity_type="EXTERNAL",
        )
    )
    assert (result.name, result.proxy, result.recorder_name) == (
        "外部乙",
        True,
        "示範甲",
    )
    assert result.identity_type == "EXTERNAL"


def test_no_snapshot_is_not_guessed_unless_the_caller_opts_in():
    task = _task(completed_by_snapshot=None)
    assert resolve_task_inspector(task).name is None
    # 現場畫面沿用既有行為：舊任務顯示目前帳號姓名。
    legacy = resolve_task_inspector(task, legacy_recorder_name="目前姓名")
    assert legacy.name == "目前姓名"


def test_snapshot_without_name_never_falls_back_to_the_account():
    task = _task(completed_by_snapshot={"name_zh": None})
    result = resolve_task_inspector(task, legacy_recorder_name="目前姓名")
    assert result.name is None
