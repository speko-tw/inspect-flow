"""查驗單逾期彙整信（ADM-R86、ADM-R87、PDP-R40、PDP-R41）。

流程分三段，都不另寫逾期判定，統一走 ``app.services.overdue_sheets``：

1. ``enqueue_digests``：每個臺灣日期為每位收件者排一筆寄送紀錄，
   ``throttle_key`` 以「用途＋user＋日期」唯一，重跑、並發 worker 與
   重啟都只會留下一筆。
2. ``prepare``：寄前由 worker 在獨立交易重新驗證帳號、偏好與逾期項目，
   信件內容只在記憶體組成，不寫入資料庫。
3. ``build_message``：繁中純文字與簡單 HTML，只列專案／查驗單名稱、
   逾期天數與需登入的系統連結。
"""

import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime
from email.message import EmailMessage
from html import escape
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import clock
from app.mail.settings import InvalidMailSettingError, MailSettings, address
from app.mail.transport import FOOTER, new_message
from app.models import (
    InspectionTask,
    MailDelivery,
    MailGenerationFence,
    MailNotificationSettings,
    Project,
    ProjectMember,
    ProjectZone,
    User,
    UserMailPreference,
)
from app.project_roles import ProjectRole
from app.services.overdue_sheets import (
    overdue_deadline_filter,
    taipei_today,
    unfinished_sheet_filters,
)

logger = logging.getLogger(__name__)

OVERDUE_PURPOSE = "overdue_digest"
# 已派出且仍未完成的 Task 才算被指派者的逾期項目（草稿尚未派出）。
_DISPATCHED_UNFINISHED = ("PENDING", "IN_PROGRESS")
# 能被指派執行查核的固定角色；查閱人員不具查核資格（ADM-R86）。
_INSPECTION_ROLES = (
    ProjectRole.INSPECTOR.value,
    ProjectRole.ENGINEER.value,
    ProjectRole.MANAGER.value,
)


@dataclass(frozen=True)
class DigestItem:
    """彙整信的一列：只含專案與查驗單名稱、逾期天數與連結所需 ID。"""

    project_id: UUID
    project_name: str
    sheet_id: UUID
    sheet_name: str
    overdue_days: int
    due_date: date
    location: str


@dataclass(frozen=True)
class Prepared:
    """寄前重驗結果：``category`` 非空代表取消，且附固定原因類別。"""

    category: str | None
    build: Callable[[MailSettings], EmailMessage] | None = None


def digest_key(user_id: UUID, day: date) -> str:
    """每人每個臺灣日期唯一的冪等鍵（PDP-R40）。"""
    return f"{OVERDUE_PURPOSE}:{user_id}:{day.isoformat()}"


def is_email_verified(user: User) -> bool:
    """正式 email 已驗證（DOM-R96）。

    ``email_verified_at`` 由 #1210 新增；在那之前沒有任何帳號算已驗證，
    因此正式模式不會寄出逾期信。欄位上線後這個判斷不需修改。
    """
    return getattr(user, "email_verified_at", None) is not None


def global_overdue_enabled(db: Session) -> bool:
    """Admin 全站開關；單例由 migration 建立，缺列視為預設開啟。"""
    value = db.scalar(select(MailNotificationSettings.overdue_email_enabled))
    return True if value is None else bool(value)


def _personal_overdue_enabled(db: Session, user_id: UUID) -> bool:
    value = db.scalar(
        select(UserMailPreference.overdue_email_enabled).where(
            UserMailPreference.user_id == user_id
        )
    )
    return True if value is None else bool(value)


def recipient_block(db: Session, user: User | None) -> str | None:
    """收件資格；回傳不可寄的固定原因類別，可寄則為 ``None``。

    全站與個人開關只管逾期信，帳號安全信不受影響（ADM-R87）。
    """
    if (
        user is None
        or not user.is_active
        or user.deleted_at is not None
        or user.is_system
        or not user.email
    ):
        return "ineligible"
    if not is_email_verified(user):
        return "email_unverified"
    if not global_overdue_enabled(db):
        return "globally_off"
    if not _personal_overdue_enabled(db, user.id):
        return "opted_out"
    return None


def _live_user_clauses():
    """啟用、未刪除、非系統、有 email 的帳號（SQL 層先縮小候選）。"""
    return (
        User.is_active.is_(True),
        User.deleted_at.is_(None),
        User.is_system.is_(False),
        User.email.is_not(None),
    )


def collect_items(
    db: Session, today: date, *, only_user: UUID | None = None
) -> dict[UUID, list[DigestItem]]:
    """每位收件者的逾期項目；經理看自己專案全部逾期查驗單，被指派者
    只看自己仍有未完成已派出任務的單（ADM-R86）。
    """
    sheets = db.execute(
        select(InspectionTask, Project.name, ProjectZone.name)
        .join(Project, Project.id == InspectionTask.project_id)
        .outerjoin(ProjectZone, ProjectZone.id == InspectionTask.zone_id)
        .where(*unfinished_sheet_filters(), overdue_deadline_filter(today))
        .order_by(
            Project.name,
            InspectionTask.due_date,
            InspectionTask.name,
            InspectionTask.id,
        )
    ).all()
    if not sheets:
        return {}
    items: dict[UUID, DigestItem] = {}
    for sheet, project_name, zone_name in sheets:
        deadline = sheet.due_date
        # 逾期條件已排除無日期；這裡只是讓型別檢查知道。
        assert deadline is not None
        items[sheet.id] = DigestItem(
            project_id=sheet.project_id,
            project_name=project_name,
            sheet_id=sheet.id,
            sheet_name=sheet.name,
            overdue_days=(today - deadline).days,
            due_date=deadline,
            location="／".join(filter(None, (zone_name, sheet.location_text))),
        )
    sheet_ids = list(items)
    project_ids = {item.project_id for item in items.values()}
    managers = (
        select(ProjectMember.project_id, ProjectMember.user_id)
        .join(User, User.id == ProjectMember.user_id)
        .where(
            ProjectMember.project_id.in_(project_ids),
            ProjectMember.role == ProjectRole.MANAGER.value,
            *_live_user_clauses(),
        )
        .order_by(ProjectMember.user_id)
    )
    assignees = (
        select(InspectionTask.id, InspectionTask.assignee_id)
        .join(
            ProjectMember,
            (ProjectMember.project_id == InspectionTask.project_id)
            & (ProjectMember.user_id == InspectionTask.assignee_id),
        )
        .join(User, User.id == InspectionTask.assignee_id)
        .where(
            InspectionTask.id.in_(sheet_ids),
            InspectionTask.status.in_(_DISPATCHED_UNFINISHED),
            ProjectMember.role.in_(_INSPECTION_ROLES),
            *_live_user_clauses(),
        )
        .distinct()
        .order_by(InspectionTask.assignee_id)
    )
    if only_user is not None:
        managers = managers.where(ProjectMember.user_id == only_user)
        assignees = assignees.where(InspectionTask.assignee_id == only_user)
    by_user: dict[UUID, dict[UUID, DigestItem]] = {}
    project_sheets: dict[UUID, list[UUID]] = {}
    for sheet_id, item in items.items():
        project_sheets.setdefault(item.project_id, []).append(sheet_id)
    for project_id, user_id in db.execute(managers).all():
        for sheet_id in project_sheets.get(project_id, ()):
            by_user.setdefault(user_id, {})[sheet_id] = items[sheet_id]
    for sheet_id, user_id in db.execute(assignees).all():
        if user_id is not None:
            by_user.setdefault(user_id, {})[sheet_id] = items[sheet_id]
    order = {sheet_id: index for index, sheet_id in enumerate(items)}
    return {
        user_id: sorted(found.values(), key=lambda i: order[i.sheet_id])
        for user_id, found in by_user.items()
    }


def ensure_fence(db: Session, generation: str, today: date) -> date:
    """世代第一次出現時建立柵欄並回傳其日期（PDP-R41）。

    只寄比柵欄日期晚的臺灣日期；還原後更換世代即失去「當日已寄」
    紀錄，此時略過當日而不是賭它沒寄過。
    """
    found = db.scalar(
        select(MailGenerationFence.fence_date).where(
            MailGenerationFence.generation == generation
        )
    )
    if found is not None:
        return found
    try:
        with db.begin_nested():
            db.add(
                MailGenerationFence(generation=generation, fence_date=today)
            )
            db.flush()
    except IntegrityError:
        # 另一個程序剛建立；以資料庫內的日期為準。
        return (
            db.scalar(
                select(MailGenerationFence.fence_date).where(
                    MailGenerationFence.generation == generation
                )
            )
            or today
        )
    return today


def enqueue_digests(db: Session, settings: MailSettings, today: date) -> int:
    """為今日每位有資格且有逾期項目的人排一筆寄送；回傳新排入筆數。

    重複呼叫安全：唯一鍵已存在者（不論狀態）一律跳過。
    """
    if settings.mode == "off" or not global_overdue_enabled(db):
        return 0
    if today <= ensure_fence(db, settings.generation, today):
        return 0
    queued = 0
    candidates = collect_items(db, today)
    users = {
        user.id: user
        for user in db.scalars(
            select(User).where(User.id.in_(list(candidates)))
        )
    }
    # 固定以 user_id 排序插入：多個程序同時排信時以相同順序取鎖，
    # 讓後到者等待而不是互鎖（PostgreSQL 唯一鍵）。
    for user_id in sorted(candidates):
        user = users.get(user_id)
        if recipient_block(db, user) is not None:
            continue
        assert user is not None and user.email is not None
        try:
            recipient = address(user.email)
        except InvalidMailSettingError:
            continue
        try:
            with db.begin_nested():
                db.add(
                    MailDelivery(
                        purpose=OVERDUE_PURPOSE,
                        recipient=recipient,
                        user_id=user.id,
                        status="queued",
                        attempts=0,
                        next_attempt_at=clock.utc_now(),
                        generation=settings.generation,
                        throttle_key=digest_key(user.id, today),
                    )
                )
                db.flush()
        except IntegrityError:
            continue
        queued += 1
    return queued


def _clean(text: str) -> str:
    """名稱進純文字前壓成單行，避免偽造版面。"""
    return " ".join(text.split())


def _link(settings: MailSettings, item: DigestItem) -> str:
    base = settings.public_base_url
    return f"{base}/projects/{item.project_id}/sheets/{item.sheet_id}"


def build_message(
    recipient: str,
    settings: MailSettings,
    person: str | None,
    items: list[DigestItem],
    today: date,
) -> EmailMessage:
    """繁中純文字加簡單 HTML；不含照片、查核結果或密碼（PDP-R42）。"""
    greeting = f"{_clean(person)} 您好：" if person else "您好："
    intro = "以下查驗單已超過預定查完日，請登入系統查看並處理："
    note = (
        "連結需登入後才能開啟。逾期通知每人每天最多一封；"
        "不想收到時，可在系統「設定」關閉逾期通知。"
    )
    groups: dict[UUID, list[DigestItem]] = {}
    for item in items:
        groups.setdefault(item.project_id, []).append(item)
    text = [greeting, "", intro]
    html = [f"<p>{escape(greeting)}</p>", f"<p>{escape(intro)}</p>"]
    for group in groups.values():
        text += ["", f"【{_clean(group[0].project_name)}】"]
        html.append(f"<h3>{escape(_clean(group[0].project_name))}</h3><ul>")
        for item in group:
            url = _link(settings, item)
            text += [
                f"- {_clean(item.sheet_name)}：逾期 {item.overdue_days} 天",
                f"  位置：{_clean(item.location)}；"
                f"預定完成日：{item.due_date}",
                f"  {url}",
            ]
            html.append(
                f'<li><a href="{escape(url)}">'
                f"{escape(_clean(item.sheet_name))}</a>"
                f"：逾期 {item.overdue_days} 天；"
                f"位置：{escape(_clean(item.location))}；"
                f"預定完成日：{item.due_date}</li>"
            )
        html.append("</ul>")
    text += ["", note, "", FOOTER, ""]
    html += [f"<p>{escape(note)}</p>", f"<footer>{FOOTER}</footer>"]
    message = new_message(
        recipient,
        f"InspectFlow 查驗單逾期彙整（{today.isoformat()}）",
        settings,
    )
    message.set_content("\n".join(text), cte="quoted-printable")
    message.add_alternative(
        "".join(html), subtype="html", cte="quoted-printable"
    )
    return message


def prepare(db: Session, row: MailDelivery, now: datetime) -> Prepared:
    """寄前重驗（PDP-R40）：帳號、email、偏好、日期與逾期項目。"""
    today = taipei_today(now)
    if row.user_id is None:
        return Prepared("ineligible")
    if row.throttle_key != digest_key(row.user_id, today):
        # 隔日才輪到的重試不再寄昨天的彙整。
        return Prepared("stale_date")
    user = db.get(User, row.user_id)
    block = recipient_block(db, user)
    if block is not None:
        return Prepared(block)
    assert user is not None
    if (user.email or "").casefold() != row.recipient.casefold():
        # 收件人在排程後改了 email；舊地址不再具效力。
        return Prepared("email_changed")
    items = collect_items(db, today, only_user=user.id).get(user.id)
    if not items:
        return Prepared("no_items")
    recipient, person = row.recipient, user.name_zh

    def build(settings: MailSettings) -> EmailMessage:
        return build_message(recipient, settings, person, items, today)

    return Prepared(None, build)
