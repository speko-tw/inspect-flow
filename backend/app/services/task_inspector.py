"""CMV-R22、RPT-R08：任務「檢查人員」的唯一判斷。

現場任務詳情與報告都經由這裡取得檢查人員，規則才不會再分歧
（#1264：報告曾只讀 ``actual_inspector``，一般完成時為空白）。

規則（KD-51）：
- 非代登：檢查人員是完成者，姓名取完成當下的 ``completed_by_snapshot``。
- 代登：檢查人員是 ``actual_inspector``（可以是外部人員），登錄者是完成者。
- 只讀任務自己保存的快照與欄位，不讀目前帳號資料；帳號日後改名、
  停用或刪除（個資清除）都不會改變這裡的結果。
- 刪除帳號時替沒有快照的舊任務補寫的「最後可得姓名」不是完成當時的
  快照（DOM-R93）：報告視同沒有記錄，只有現場詳情（沿用既有行為）
  才會採用。
"""

from __future__ import annotations

from dataclasses import dataclass

from app.models import InspectionTask

# 帳號刪除流程替沒有完成快照的舊任務補寫姓名時標記的來源（DOM-R93）。
LAST_KNOWN_NAME_SOURCE = "pre_deletion_last_known_name"


@dataclass(frozen=True)
class TaskInspector:
    """任務的檢查人員判斷結果；欄位為空代表資料沒有記錄。"""

    # 未完成的任務沒有檢查人員。
    completed: bool
    # 應印出的檢查人員姓名：代登取實際檢查人，否則取完成者。
    name: str | None
    # 是否代登。
    proxy: bool
    # 登錄者（完成者）姓名；非代登時與 ``name`` 相同。
    recorder_name: str | None
    # 代登實際檢查人的身分種類（PROJECT_MEMBER／EXTERNAL）；非代登為空。
    identity_type: str | None


def _clean(value: object) -> str | None:
    """去除前後空白；空字串視為沒有資料。"""
    if not isinstance(value, str):
        return None
    return value.strip() or None


def resolve_task_inspector(
    task: InspectionTask,
    *,
    legacy_recorder_name: str | None = None,
    include_last_known_name: bool = False,
) -> TaskInspector:
    """依任務保存的完成資料判斷檢查人員。

    ``legacy_recorder_name`` 只給現場詳情使用：舊任務沒有完成者快照時，
    現場畫面沿用目前帳號姓名（既有行為）。報告不得傳入，沒有快照就
    如實回報「沒有記錄」，不猜測、不印目前帳號的姓名。

    ``include_last_known_name`` 同樣只給現場詳情：為 False 時，刪除帳號
    補寫的最後可得姓名（``LAST_KNOWN_NAME_SOURCE``）視同沒有快照，姓名
    與登錄者都回空，由報告印「（舊資料，未記錄）」，不冒充完成當時姓名。
    """
    if task.status != "COMPLETED":
        return TaskInspector(False, None, False, None, None)
    snapshot = task.completed_by_snapshot
    if (
        snapshot
        and snapshot.get("name_source") == LAST_KNOWN_NAME_SOURCE
        and not include_last_known_name
    ):
        snapshot = None
        legacy_recorder_name = None
    recorder = _clean(snapshot.get("name_zh") if snapshot else None)
    if recorder is None and not snapshot:
        recorder = _clean(legacy_recorder_name)
    if task.proxy_entry:
        return TaskInspector(
            True,
            _clean(task.actual_inspector),
            True,
            recorder,
            task.actual_inspector_identity_type,
        )
    return TaskInspector(True, recorder, False, recorder, None)
