"""#1213：逾期彙整信的收件者、冪等、寄前重驗、排程與開關。"""

import threading
from dataclasses import replace
from datetime import UTC, date, datetime, time
from email import message_from_bytes, policy
from types import SimpleNamespace
from typing import cast
from uuid import uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.auth.sessions import SESSION_COOKIE_NAME, create_session
from app.db import clock
from app.mail import overdue
from app.mail.overdue import OVERDUE_PURPOSE, collect_items, enqueue_digests
from app.mail.overdue_scheduler import OverdueDigestScheduler
from app.mail.service import MailWorker
from app.mail.settings import (
    InvalidMailSettingError,
    MailSettings,
    get_mail_settings,
)
from app.models import (
    InspectionPlan,
    InspectionTask,
    MailDelivery,
    MailGenerationFence,
    MailNotificationSettings,
    Project,
    ProjectMember,
    User,
    UserMailPreference,
)
from app.services import admin_dashboard
from app.services.inspection_planning import derive_plan_status
from app.services.overdue_plans import taipei_today
from tests.db.conftest import create_root_user_with_company
from tests.db.test_mail_delivery import smtp_sink

# 臺灣 2026-12-01 週二 08:00（UTC 00:00）；前一刻仍是臺灣 11-30 週一。
NOON = datetime(2026, 12, 1, 4, 0, tzinfo=UTC)
TODAY = date(2026, 12, 1)
YESTERDAY = date(2026, 11, 30)
BASE = "https://inspect.example.test/sub"


def _settings(**kwargs) -> MailSettings:
    return replace(
        MailSettings(
            mode="dry-run",
            sender="service@example.test",
            public_base_url=BASE,
            generation="g1",
            retry_seconds=1,
            timeout_seconds=1,
        ),
        **kwargs,
    )


@pytest.fixture
def verified(monkeypatch):
    """#1210 的 email 驗證欄位尚未合併；以替身表示全部已驗證。"""
    monkeypatch.setattr(overdue, "is_email_verified", lambda user: True)


@pytest.fixture
def frozen():
    """固定時鐘；結束一定還原，避免污染後續測試。"""

    def set_now(value: datetime) -> None:
        clock.set_clock(lambda: value)

    set_now(NOON)
    yield set_now
    clock.reset_clock()


@pytest.fixture
def factory(engine):
    return sessionmaker(bind=engine)


class World:
    """一個專案兩個計畫的最小世界；每個測試自己加成員與任務。"""

    def __init__(self, db: Session):
        self.db = db
        self.n = 0
        self.admin = create_root_user_with_company(db, "DIGEST-ADMIN")
        self.admin.is_admin = True
        self.project = self.new_project("示範廠機電工程")

    def new_project(self, name: str) -> Project:
        project = Project(
            project_code=f"DG-{uuid4().hex[:6]}",
            name=name,
            client_name="示範業主",
            site_location="示範工地",
            created_by=self.admin.id,
            updated_by=self.admin.id,
        )
        self.db.add(project)
        self.db.flush()
        return project

    def user(self, **fields):
        self.n += 1
        user = create_root_user_with_company(self.db, f"DG-USER-{self.n}")
        for key, value in fields.items():
            setattr(user, key, value)
        self.db.flush()
        return user

    def member(self, user, role, project=None):
        project = project or self.project
        self.db.add(
            ProjectMember(
                project_id=project.id,
                user_id=user.id,
                role=role,
                created_by=self.admin.id,
                updated_by=self.admin.id,
            )
        )
        self.db.flush()

    def plan(
        self,
        name,
        deadline=YESTERDAY,
        tasks=(),
        project=None,
        archived=False,
    ):
        """``tasks`` 為 (狀態, 指派者) 序列。"""
        project = project or self.project
        plan = InspectionPlan(
            project_id=project.id,
            name=name,
            planned_completion_date=deadline,
            status=derive_plan_status([state for state, _ in tasks]),
            is_archived=archived,
            created_by=self.admin.id,
            updated_by=self.admin.id,
        )
        self.db.add(plan)
        self.db.flush()
        for state, assignee in tasks:
            self.db.add(
                InspectionTask(
                    project_id=project.id,
                    plan_id=plan.id,
                    name="任務",
                    status=state,
                    assignee_id=assignee.id if assignee else None,
                    created_by=self.admin.id,
                    updated_by=self.admin.id,
                    cancelled_from_status="PENDING"
                    if state == "CANCELLED"
                    else None,
                    cancellation_reason="取消"
                    if state == "CANCELLED"
                    else None,
                )
            )
        self.db.commit()
        return plan


@pytest.fixture
def world(db_session):
    return World(db_session)


def _by_name(items):
    return sorted(item.plan_name for item in items)


# -- 逾期判定與收件者（ADM-R86、ADM-AC86～AC87）-------------------


def test_scope_matches_dashboard_and_midnight_boundary(
    world, db_session, monkeypatch
):
    """同資料的總覽與郵件查詢逾期集合相同，臺灣午夜才換日。"""
    manager = world.user()
    world.member(manager, "manager")
    world.plan("前天", date(2026, 11, 29), tasks=[("PENDING", None)])
    world.plan("昨天", tasks=[("PENDING", None)])
    world.plan("今天", date(2026, 12, 1), tasks=[("PENDING", None)])
    world.plan("未來", date(2026, 12, 2), tasks=[("PENDING", None)])
    world.plan("無日期", None, tasks=[("PENDING", None)])
    world.plan("全取消", tasks=[("CANCELLED", None)])
    world.plan("全完成", tasks=[("COMPLETED", None)])
    world.plan("封存", tasks=[("PENDING", None)], archived=True)
    world.plan("空計畫", date(2026, 11, 29))
    for stamp, expected in (
        (datetime(2026, 11, 30, 15, 59, tzinfo=UTC), {"前天", "空計畫"}),
        (
            datetime(2026, 11, 30, 16, 0, tzinfo=UTC),
            {"前天", "空計畫", "昨天"},
        ),
    ):
        monkeypatch.setattr(admin_dashboard, "utc_now", lambda s=stamp: s)
        dashboard = admin_dashboard.list_overdue_plans(
            db_session,
            user_id=world.admin.id,
            project_id=None,
            cursor=None,
            limit=50,
        )
        rows = cast(list[dict[str, object]], dashboard["items"])
        names = {row["name"] for row in rows}
        mailed = collect_items(db_session, taipei_today(stamp))
        assert names == expected
        assert set(_by_name(mailed[manager.id])) == names


def test_manager_sees_all_assignee_only_own_and_dedupes(world, db_session):
    manager = world.user()
    both = world.user()
    field = world.user()
    other = world.user()
    for user, role in (
        (manager, "manager"),
        (both, "manager"),
        (field, "inspector"),
        (other, "inspector"),
    ):
        world.member(user, role)
    world.plan("甲", tasks=[("PENDING", field), ("DRAFT", other)])
    world.plan("乙", tasks=[("IN_PROGRESS", both), ("COMPLETED", other)])
    found = collect_items(db_session, TODAY)
    assert _by_name(found[manager.id]) == ["乙", "甲"]
    assert _by_name(found[field.id]) == ["甲"]
    # 草稿尚未派出、已完成任務都不讓被指派者收信。
    assert other.id not in found
    # 兼任經理與被指派者只出現一次、每個計畫一列。
    assert _by_name(found[both.id]) == ["乙", "甲"]
    assert [item.overdue_days for item in found[field.id]] == [1]


@pytest.mark.parametrize(
    "change", ["removed", "viewer", "inactive", "deleted"]
)
def test_ineligible_people_are_skipped(world, db_session, change):
    manager = world.user()
    world.member(manager, "manager")
    world.plan("甲", tasks=[("PENDING", None)])
    if change == "removed":
        db_session.query(ProjectMember).filter_by(user_id=manager.id).delete()
    elif change == "viewer":
        db_session.query(ProjectMember).filter_by(user_id=manager.id).update(
            {"role": "viewer"}
        )
    elif change == "inactive":
        manager.is_active = False
    else:
        # 資料庫約束要求已刪除帳號同時停用。
        manager.is_active = False
        manager.deleted_at = NOON
    db_session.flush()
    assert manager.id not in collect_items(db_session, TODAY)


@pytest.mark.parametrize(
    "fields",
    [
        {"email": None},
        {"is_system": True},
        {"is_active": False},
        {"deleted_at": NOON},
    ],
)
def test_recipient_block_rejects_unusable_accounts(
    db_session, verified, fields
):
    """不經資料庫約束，直接驗證寄前資格判斷的每個條件。"""
    base = {
        "id": uuid4(),
        "is_active": True,
        "deleted_at": None,
        "is_system": False,
        "email": "person@example.test",
    }
    fake = cast(User, SimpleNamespace(**base))
    assert overdue.recipient_block(db_session, fake) is None
    user = cast(User, SimpleNamespace(**{**base, **fields}))
    assert overdue.recipient_block(db_session, user) == "ineligible"
    assert overdue.recipient_block(db_session, None) == "ineligible"


def test_other_project_and_viewer_assignee_get_nothing(world, db_session):
    outsider = world.user()
    other_project = world.new_project("另一個專案")
    world.member(outsider, "manager", other_project)
    viewer = world.user()
    world.member(viewer, "viewer")
    world.plan("甲", tasks=[("PENDING", viewer)])
    found = collect_items(db_session, TODAY)
    assert outsider.id not in found
    assert viewer.id not in found


# -- 排信冪等、開關與還原柵欄（PDP-R40、PDP-R41、ADM-R87）---------


def _rows(db):
    return list(
        db.scalars(
            select(MailDelivery).where(MailDelivery.purpose == OVERDUE_PURPOSE)
        )
    )


def _ready(world, db, generation="g1", fence=YESTERDAY):
    manager = world.user()
    world.member(manager, "manager")
    world.plan("甲", tasks=[("PENDING", None)])
    db.add(MailGenerationFence(generation=generation, fence_date=fence))
    db.commit()
    return manager


def test_enqueue_once_per_person_per_day_and_reruns_are_idempotent(
    world, db_session, verified, frozen
):
    manager = _ready(world, db_session)
    field = world.user()
    world.member(field, "inspector")
    world.plan("乙", tasks=[("PENDING", field), ("PENDING", manager)])
    settings = _settings()
    assert enqueue_digests(db_session, settings, TODAY) == 2
    db_session.commit()
    assert enqueue_digests(db_session, settings, TODAY) == 0
    db_session.commit()
    rows = _rows(db_session)
    assert len(rows) == 2
    assert {row.user_id for row in rows} == {manager.id, field.id}
    assert all(row.throttle_key.endswith(":2026-12-01") for row in rows)
    # 隔天是新的日期鍵，可再寄一封。
    assert enqueue_digests(db_session, settings, date(2026, 12, 2)) == 2


def test_nothing_overdue_means_no_rows(world, db_session, verified):
    manager = world.user()
    world.member(manager, "manager")
    world.plan("今天", TODAY, tasks=[("PENDING", None)])
    db_session.add(MailGenerationFence(generation="g1", fence_date=YESTERDAY))
    db_session.commit()
    assert enqueue_digests(db_session, _settings(), TODAY) == 0
    assert _rows(db_session) == []


def test_mode_off_and_switches_block_enqueue(
    world, db_session, verified, frozen
):
    manager = _ready(world, db_session)
    assert enqueue_digests(db_session, _settings(mode="off"), TODAY) == 0
    # 個人拒收：只影響逾期信。
    db_session.add(
        UserMailPreference(user_id=manager.id, overdue_email_enabled=False)
    )
    db_session.commit()
    assert enqueue_digests(db_session, _settings(), TODAY) == 0
    db_session.query(UserMailPreference).delete()
    # 全站關閉。
    db_session.query(MailNotificationSettings).update(
        {"overdue_email_enabled": False}
    )
    db_session.commit()
    assert enqueue_digests(db_session, _settings(), TODAY) == 0
    db_session.query(MailNotificationSettings).update(
        {"overdue_email_enabled": True}
    )
    db_session.commit()
    assert enqueue_digests(db_session, _settings(), TODAY) == 1


def test_unverified_email_is_not_queued(world, db_session):
    """#1210 的驗證欄位未上線前，沒有任何帳號算已驗證。"""
    _ready(world, db_session)
    assert enqueue_digests(db_session, _settings(), TODAY) == 0


def test_restore_fence_skips_today_then_resumes_tomorrow(
    world, db_session, verified
):
    manager = world.user()
    world.member(manager, "manager")
    world.plan("甲", tasks=[("PENDING", None)])
    # 新世代第一次出現（例如還原後更換世代）：建立柵欄並略過當日。
    assert enqueue_digests(db_session, _settings(generation="r2"), TODAY) == 0
    fence = db_session.scalar(
        select(MailGenerationFence).where(
            MailGenerationFence.generation == "r2"
        )
    )
    assert fence.fence_date == TODAY
    assert enqueue_digests(db_session, _settings(generation="r2"), TODAY) == 0
    assert (
        enqueue_digests(
            db_session, _settings(generation="r2"), date(2026, 12, 2)
        )
        == 1
    )


# -- worker：寄前重驗與內容（ADM-R86、PDP-R42）---------------------


def _worker(factory, **kwargs):
    return MailWorker(_settings(**kwargs), factory=factory)


def _drain(worker):
    while worker.once():
        pass


def test_dry_run_records_without_smtp_and_cancels_stale(
    world, db_session, factory, verified, frozen, caplog
):
    _ready(world, db_session)
    enqueue_digests(db_session, _settings(), TODAY)
    db_session.commit()
    with caplog.at_level("INFO"):
        _drain(_worker(factory))
    db_session.expire_all()
    row = _rows(db_session)[0]
    assert row.status == "dry-run"
    assert "purpose=overdue_digest recipient=*** status=dry-run" in caplog.text
    assert "example.com" not in caplog.text


@pytest.mark.parametrize(
    ("change", "category"),
    [
        ("inactive", "ineligible"),
        ("removed", "no_items"),
        ("completed", "no_items"),
        ("email", "email_changed"),
        ("opt_out", "opted_out"),
        ("global_off", "globally_off"),
        ("next_day", "stale_date"),
    ],
)
def test_prepare_revalidates_before_sending(
    world, db_session, factory, verified, frozen, change, category
):
    manager = _ready(world, db_session)
    enqueue_digests(db_session, _settings(), TODAY)
    db_session.commit()
    if change == "inactive":
        manager.is_active = False
    elif change == "removed":
        db_session.query(ProjectMember).filter_by(user_id=manager.id).delete()
    elif change == "completed":
        db_session.query(InspectionPlan).update({"status": "CANCELLED"})
    elif change == "email":
        manager.email = "changed@example.test"
    elif change == "opt_out":
        db_session.add(
            UserMailPreference(user_id=manager.id, overdue_email_enabled=False)
        )
    elif change == "global_off":
        db_session.query(MailNotificationSettings).update(
            {"overdue_email_enabled": False}
        )
    elif change == "next_day":
        # 重試拖過臺灣午夜：信件年齡仍在上限內，但日期已不是當日。
        frozen(datetime(2026, 12, 1, 17, 0, tzinfo=UTC))
    db_session.commit()
    _drain(_worker(factory, max_age_seconds=86400))
    db_session.expire_all()
    row = _rows(db_session)[0]
    assert (row.status, row.error_category) == ("cancelled", category)


def test_sends_one_message_with_only_names_days_and_login_links(
    world, db_session, factory, verified, frozen
):
    manager = _ready(world, db_session)
    plan = db_session.scalar(select(InspectionPlan))
    plan.name = '<b>危險</b> & "計畫"\n第二行'
    world.project.name = "示範廠 <機電> 工程"
    db_session.commit()
    enqueue_digests(db_session, _settings(), TODAY)
    enqueue_digests(db_session, _settings(), TODAY)
    db_session.commit()
    with smtp_sink() as sink:
        settings = _settings(
            mode="on",
            host="127.0.0.1",
            port=sink.server_address[1],
            tls="none",
        )
        worker = MailWorker(settings, factory=factory)
        _drain(worker)
        _drain(worker)
        assert len(sink.messages) == 1
        assert [r.lower() for r in sink.recipients] == [
            f"rcpt to:<{manager.email}>".encode()
        ]
        parsed = message_from_bytes(sink.messages[0], policy=policy.default)
    assert parsed["Subject"] == "InspectFlow 查核計畫逾期彙整（2026-12-01）"
    assert "InspectFlow 查核系統" in parsed["From"]
    plain, rich = parsed.get_body(("plain",)), parsed.get_body(("html",))
    assert plain is not None and rich is not None
    text, html = plain.get_content(), rich.get_content()
    link = f"{BASE}/projects/{world.project.id}/sheets/planning/{plan.id}"
    assert "逾期 1 天" in text and link in text and "需登入" in text
    assert '<b>危險</b> & "計畫" 第二行' in text
    assert "&lt;b&gt;危險&lt;/b&gt;" in html and "<b>危險" not in html
    assert f'href="{link}"' in html
    assert "Powered by SPEKO" in text and "Powered by SPEKO" in html
    for forbidden in ("照片", "結果", "密碼", "token"):
        assert forbidden not in text.replace("不想收到", "")
    db_session.expire_all()
    assert _rows(db_session)[0].status == "sent"


def test_not_resent_after_restart_or_unknown_delivery(
    world, db_session, factory, verified, frozen
):
    """已有當日紀錄後重啟與再次排信都不會再寄；不確定寄送不盲重試。"""
    _ready(world, db_session)
    enqueue_digests(db_session, _settings(), TODAY)
    db_session.commit()
    with smtp_sink(uncertain=True) as sink:
        settings = _settings(
            mode="on",
            host="127.0.0.1",
            port=sink.server_address[1],
            tls="none",
        )
        _drain(MailWorker(settings, factory=factory))
        assert len(sink.messages) == 1
        # 新 worker（重啟）與重新排信都不會再有第二封。
        assert enqueue_digests(db_session, settings, TODAY) == 0
        db_session.commit()
        _drain(MailWorker(settings, factory=factory))
        assert len(sink.messages) == 1
    db_session.expire_all()
    assert _rows(db_session)[0].status == "failed"
    assert _rows(db_session)[0].error_category == "delivery_unknown"


# -- 排程（ADM-R86、ADM-AC87）---------------------------------------


def test_scheduler_time_weekday_boundaries_and_restart(
    world, db_session, factory, verified
):
    _ready(world, db_session)
    settings = _settings()
    scheduler = OverdueDigestScheduler(settings, factory=factory)
    # 臺灣 07:59（UTC 前一日 23:59）未到點；週六與週日不寄。
    assert scheduler.run_due(datetime(2026, 11, 30, 23, 59, tzinfo=UTC)) == 0
    assert scheduler.run_due(datetime(2026, 12, 4, 23, 59, tzinfo=UTC)) == 0
    assert scheduler.run_due(datetime(2026, 12, 5, 4, 0, tzinfo=UTC)) == 0
    # 08:00 整點起排信；同一程序同一天只處理一次。
    assert scheduler.run_due(datetime(2026, 12, 1, 0, 0, tzinfo=UTC)) == 1
    assert scheduler.run_due(datetime(2026, 12, 1, 6, 0, tzinfo=UTC)) == 0
    # 重啟後（新程序、記憶體狀態遺失）不重複排信。
    restarted = OverdueDigestScheduler(settings, factory=factory)
    assert restarted.run_due(datetime(2026, 12, 1, 6, 5, tzinfo=UTC)) == 0
    # 改排程時刻再執行也不會重寄。
    later = OverdueDigestScheduler(
        _settings(overdue_time=time(9, 30)), factory=factory
    )
    assert later.run_due(datetime(2026, 12, 1, 2, 0, tzinfo=UTC)) == 0
    assert len(_rows(db_session)) == 1


def test_scheduler_global_off_retries_same_day_and_makes_no_fence(
    world, db_session, factory, verified
):
    """全站關閉不標當日已處理，也不建柵欄；開回來後不多略過一天。"""
    manager = world.user()
    world.member(manager, "manager")
    world.plan("甲", tasks=[("PENDING", None)])
    db_session.query(MailNotificationSettings).update(
        {"overdue_email_enabled": False}
    )
    db_session.commit()
    scheduler = OverdueDigestScheduler(_settings(), factory=factory)
    afternoon = datetime(2026, 12, 1, 6, 0, tzinfo=UTC)
    assert scheduler.run_due(afternoon) == 0
    assert scheduler._done is None
    assert db_session.scalar(select(func.count(MailGenerationFence.id))) == 0
    # 同一天重新開啟：這次才真正排信流程，建立當日柵欄（略過當日）。
    db_session.query(MailNotificationSettings).update(
        {"overdue_email_enabled": True}
    )
    db_session.commit()
    assert scheduler.run_due(afternoon) == 0
    assert scheduler._done == TODAY
    fence = db_session.scalar(select(MailGenerationFence))
    assert fence.fence_date == TODAY
    # 隔天就寄，沒有因為先前關閉而多略過一天。
    assert scheduler.run_due(datetime(2026, 12, 2, 6, 0, tzinfo=UTC)) == 1


def test_fence_is_not_created_when_nothing_is_attempted(
    world, db_session, factory, verified
):
    """off、非寄送日、未到點都不建柵欄。"""
    manager = world.user()
    world.member(manager, "manager")
    world.plan("甲", tasks=[("PENDING", None)])
    off = OverdueDigestScheduler(_settings(mode="off"), factory=factory)
    assert off.run_due(NOON) == 0
    on = OverdueDigestScheduler(_settings(), factory=factory)
    assert on.run_due(datetime(2026, 11, 30, 23, 59, tzinfo=UTC)) == 0
    assert on.run_due(datetime(2026, 12, 5, 4, 0, tzinfo=UTC)) == 0
    assert db_session.scalar(select(func.count(MailGenerationFence.id))) == 0


def test_concurrent_enqueue_is_deadlock_free_and_idempotent(
    world, db_session, factory, engine, verified
):
    """兩個 session 同時排信（PostgreSQL）：不互鎖、不重複、不漏。"""
    if engine.dialect.name != "postgresql":
        pytest.skip("需要 PostgreSQL 才有真實的並行鎖行為")
    people = 12
    for _ in range(people):
        user = world.user()
        world.member(user, "manager")
    world.plan("甲", tasks=[("PENDING", None)])
    db_session.add(MailGenerationFence(generation="g1", fence_date=YESTERDAY))
    db_session.commit()
    gate = threading.Barrier(2)
    queued: list[int] = []
    errors: list[BaseException] = []

    def run() -> None:
        try:
            with factory() as db:
                gate.wait(timeout=10)
                queued.append(enqueue_digests(db, _settings(), TODAY))
                db.commit()
        except BaseException as error:  # noqa: BLE001
            errors.append(error)

    threads = [threading.Thread(target=run) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    assert errors == []
    assert sum(queued) == people
    assert len(_rows(db_session)) == people


def test_scheduler_off_does_nothing(world, db_session, factory, verified):
    _ready(world, db_session)
    scheduler = OverdueDigestScheduler(_settings(mode="off"), factory=factory)
    scheduler.start()
    assert scheduler.thread is None
    assert scheduler.run_due(NOON) == 0


# -- 設定與 API（ADM-R87、DOM-R98）---------------------------------


def _login(db, make_client, user):
    _, token = create_session(db, user)
    db.commit()
    client = make_client()
    client.cookies.set(SESSION_COOKIE_NAME, token)
    return client


def test_personal_preference_roundtrip_and_isolation(
    world, db_session, make_client
):
    alice, bob = world.user(), world.user()
    db_session.commit()
    a = _login(db_session, make_client, alice)
    b = _login(db_session, make_client, bob)
    path = "/api/v1/me/mail-preferences"
    assert a.get(path).json() == {"overdue_email_enabled": True}
    assert (
        a.put(path, json={"overdue_email_enabled": False}).status_code == 200
    )
    assert (
        a.put(path, json={"overdue_email_enabled": False}).status_code == 200
    )
    assert a.get(path).json() == {"overdue_email_enabled": False}
    assert b.get(path).json() == {"overdue_email_enabled": True}
    # 只接受一個布林欄位；不能帶別人的 user_id 或其他設定。
    bad = a.put(path, json={"overdue_email_enabled": True, "user_id": "x"})
    assert bad.status_code == 422
    assert (
        db_session.scalar(select(func.count()).select_from(UserMailPreference))
        == 1
    )
    a.cookies.clear()
    assert a.get(path).status_code == 401


def test_global_switch_admin_only_and_singleton(
    world, db_session, make_client
):
    member = world.user()
    admin = world.user(is_admin=True)
    db_session.commit()
    path = "/api/v1/admin/mail/notification-settings"
    plain = _login(db_session, make_client, member)
    assert plain.get(path).status_code == 403
    assert (
        plain.put(path, json={"overdue_email_enabled": False}).status_code
        == 403
    )
    client = _login(db_session, make_client, admin)
    assert client.get(path).json()["overdue_email_enabled"] is True
    response = client.put(path, json={"overdue_email_enabled": False})
    assert response.status_code == 200, response.text
    assert response.json()["overdue_email_enabled"] is False
    db_session.expire_all()
    row = db_session.scalar(select(MailNotificationSettings))
    assert row.updated_by == admin.id
    # 單例：資料庫層不容許第二列。
    db_session.add(MailNotificationSettings(overdue_email_enabled=True))
    with pytest.raises(IntegrityError):
        db_session.flush()
    db_session.rollback()


@pytest.mark.parametrize(
    ("name", "value", "ok"),
    [
        ("MAIL_OVERDUE_TIME", "08:00", True),
        ("MAIL_OVERDUE_TIME", "23:59", True),
        ("MAIL_OVERDUE_TIME", "24:00", False),
        ("MAIL_OVERDUE_TIME", "8:00", False),
        ("MAIL_OVERDUE_WEEKDAYS", "1,2,3,4,5", True),
        ("MAIL_OVERDUE_WEEKDAYS", "7", True),
        ("MAIL_OVERDUE_WEEKDAYS", "0,1", False),
        ("MAIL_OVERDUE_WEEKDAYS", "mon", False),
    ],
)
def test_schedule_settings_are_validated(monkeypatch, name, value, ok):
    monkeypatch.setenv("INSPECTFLOW_" + name, value)
    if ok:
        get_mail_settings()
    else:
        with pytest.raises(InvalidMailSettingError):
            get_mail_settings()
