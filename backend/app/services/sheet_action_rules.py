"""查驗單動作的唯一判斷（SHT-R42、R53、R54、R56）。

`allowed_actions`（給畫面的提示）與各動作端點用同一組規則，畫面給什麼
按鈕，端點就真的做得到，反過來也一樣；表驅動測試逐狀態、逐角色比對。
每個規則回傳「需要的權限碼」：`None` 代表這個狀態沒有人可以做（端點回
409），其餘代表持有該碼才可做（端點回 403）。
"""

from __future__ import annotations

from app.models import InspectionTask

OPEN_STATUSES = ("DRAFT", "PENDING", "IN_PROGRESS")


def delete_requirement(
    status: str, cancelled_from: str | None, has_record: bool
) -> str | None:
    """動作矩陣的「刪除」欄；有紀錄一律不可刪（SHT-R41）。"""
    if has_record:
        return None
    if status in ("DRAFT", "PENDING"):
        return "inspection_task.delete"
    if status == "IN_PROGRESS":
        return "inspection_task.delete_started"
    if status == "CANCELLED":
        return (
            "inspection_task.delete"
            if cancelled_from == "PENDING"
            else "inspection_task.delete_started"
        )
    return None


def cancel_requirement(status: str) -> str | None:
    """動作矩陣的「作廢」欄；草稿只能刪除，不能作廢（SHT-R43）。"""
    if status in ("PENDING", "IN_PROGRESS"):
        return "inspection_task.cancel"
    if status == "COMPLETED":
        return "inspection_task.void_completed"
    return None


def restore_requirement(status: str, cancelled_from: str | None) -> str | None:
    """動作矩陣的「恢復」欄。"""
    if status != "CANCELLED":
        return None
    if cancelled_from == "COMPLETED":
        return "inspection_task.void_completed"
    return "inspection_task.cancel"


def allowed_actions(
    task: InspectionTask,
    permissions: frozenset[str],
    lifecycle_state: str,
    *,
    has_record: bool,
) -> list[str]:
    """本次請求者在目前狀態可做的動作；只供顯示（SHT-R56）。"""
    if lifecycle_state == "ARCHIVED":
        return []
    status = task.status
    can_report = status == "COMPLETED" and "report.generate" in permissions
    if lifecycle_state == "CLOSED":
        return ["make_report"] if can_report else []

    def has(code: str | None) -> bool:
        return code is not None and code in permissions

    actions: list[str] = []
    if status in OPEN_STATUSES:
        if has("inspection_task.manage"):
            actions.append("edit")
        if has("inspection_task.assign"):
            actions.append("assign")
    if status == "DRAFT" and has("inspection_task.dispatch"):
        actions.append("dispatch")
    if status == "PENDING" and has("inspection_task.inspect"):
        actions.append("start")
    if status == "IN_PROGRESS" and has("inspection_task.inspect"):
        actions.extend(("fill", "complete"))
    if has(cancel_requirement(status)):
        actions.append("cancel")
    if status == "COMPLETED" and has("inspection_task.manage"):
        actions.append("correct_basics")
    if has(restore_requirement(status, task.cancelled_from_status)):
        actions.append("restore")
    if has(delete_requirement(status, task.cancelled_from_status, has_record)):
        actions.append("delete")
    if can_report:
        actions.append("make_report")
    return actions
