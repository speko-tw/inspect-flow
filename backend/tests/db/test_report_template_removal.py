"""RPT-AC33／AC34：移除樣板版本的固定順序競態、逾時回收與原因說明。

同一組測試在 SQLite 與 PostgreSQL 都執行。正式部署的 SQLite 會忽略
``SELECT … FOR UPDATE``，只有先寫入取得的鎖才擋得住另一條連線，因此
每個競態都把第二個操作固定插在「檢查完成之後、寫入之前」。
"""

from __future__ import annotations

import threading
import time
from contextlib import contextmanager
from datetime import timedelta
from io import BytesIO
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from docx import Document
from sqlalchemy import event, select, text, update
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from app.auth.dependencies import acting_as
from app.db.clock import utc_now
from app.models import (
    AuditLog,
    ProjectMember,
    Report,
    ReportGenerationAttempt,
    ReportTemplate,
    ReportTemplateVersion,
    User,
)
from app.services import report_generation as generation
from app.services import report_issuance as issuance
from app.services import report_state, report_templates
from app.services.report_templates import (
    ReportTemplateError,
    acquire_template_lease,
    activate_template_version,
    create_template_version,
    release_template_lease,
    remove_template_version,
)
from app.storage import LocalStorage
from tests.api.test_report_generation import _make_client, _selections
from tests.db.conftest import create_root_user_with_company
from tests.db.test_evidence_upload_postgresql import (
    _dispose_shared_engine,
    db_session,
    engine,
    make_client,
    migrated_url,
)
from tests.services.test_report_selection import _world

__all__ = [
    "_dispose_shared_engine",
    "db_session",
    "engine",
    "make_client",
    "migrated_url",
]


def _docx(marker: str) -> bytes:
    document = Document()
    document.add_paragraph(f"示範查驗表 {marker}")
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    output = BytesIO()
    document.save(output)
    return output.getvalue()


def _pdf(_docx_bytes: bytes, *, preview: bool) -> bytes:
    return b"%PDF-1.7\nsynthetic\n%%EOF"


class _TemplateWorld:
    """一份自訂樣板：v1 使用中，另有 v2 已上傳未啟用。"""

    def __init__(self, db, make_client, root: Path) -> None:
        self.db = db
        self.storage = LocalStorage(root)
        user = create_root_user_with_company(db, "TPLREMOVE")
        user.is_admin = True
        db.flush()
        self.actor_id = user.id
        self.world = _world(db, user)
        self.project_id = self.world["project"].id
        template, first = create_template_version(
            db,
            self.storage,
            name="示範查驗表",
            content=_docx("一"),
            actor_id=user.id,
        )
        self.template_id, self.v1 = template.id, first.id
        activate_template_version(
            db, template_id=template.id, version_id=first.id, actor_id=user.id
        )
        db.commit()
        _, second = create_template_version(
            db,
            self.storage,
            name=template.name,
            content=_docx("二"),
            template_id=template.id,
            actor_id=user.id,
        )
        self.v2 = second.id
        db.commit()
        self.client = _make_client(make_client, db, user)
        self.reports = f"/api/v1/projects/{self.project_id}/reports"
        self.removal = (
            f"/api/v1/reports/templates/{self.template_id}/versions/{self.v1}"
        )

    def activate(self, version_id: UUID) -> None:
        activate_template_version(
            self.db,
            template_id=self.template_id,
            version_id=version_id,
            actor_id=self.actor_id,
        )
        self.db.commit()

    def pending_report(self) -> str:
        """用 v1 建立並產出一份待核發報告。"""
        created = self.client.post(
            self.reports,
            json={
                "template_version_id": str(self.v1),
                "selections": _selections(self.world),
            },
        )
        assert created.status_code == 201, created.text
        report_id = created.json()["id"]
        generated = self.client.post(f"{self.reports}/{report_id}:generate")
        assert generated.status_code == 200, generated.text
        assert generated.json()["status"] == "PENDING_ISSUE"
        return report_id

    def post_activate(self, version_id: UUID):
        """由另一個請求（獨立連線）啟用版本。"""
        return self.client.post(
            f"/api/v1/reports/templates/{self.template_id}"
            f"/versions/{version_id}:activate"
        )

    def remove_first(self, *, pending: int | None = None):
        """由獨立請求移除 v1；給份數時比照畫面送出確認內容。"""
        return self.client.request(
            "DELETE",
            self.removal,
            json=None
            if pending is None
            else {
                "expected_pending_report_count": pending,
                "expected_replacement_version": 2,
            },
        )

    def remove_in_service(self, *, pending: int) -> dict:
        """直接呼叫服務移除 v1，不經過登入。

        登入檢查會更新最後使用時間，在 SQLite 上等於整個請求都先握著
        寫鎖，會遮住服務本身有沒有上鎖。中途提交過的請求與命令列沒有
        這層保護，所以競態一律從服務入口驗證。
        """
        user = self.db.get(User, self.actor_id)
        assert user is not None
        with acting_as(user):
            result = remove_template_version(
                self.db,
                self.storage,
                template_id=self.template_id,
                version_id=self.v1,
                actor_id=self.actor_id,
                expected_pending_report_count=pending,
                expected_replacement_version=2,
                expected_replacement_version_provided=True,
            )
            self.db.commit()
        return result

    def report(self, report_id: str) -> Report:
        self.db.expire_all()
        row = self.db.get(Report, UUID(report_id))
        assert row is not None
        return row


@pytest.fixture
def templates(db_session, make_client, monkeypatch, tmp_path):
    root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(root))
    monkeypatch.setattr(generation, "convert_docx_to_pdf", _pdf)
    monkeypatch.setattr(issuance, "convert_docx_to_pdf", _pdf)
    return _TemplateWorld(db_session, make_client, root)


# 等某個狀態出現的上限；正常不到 1 秒，遠端機器慢時也不該誤判。
_WAIT_SECONDS = 15


def _wait_until(condition, message: str) -> None:
    """反覆檢查到條件成立；只有一直不成立才失敗，不猜固定要等多久。"""
    deadline = time.monotonic() + _WAIT_SECONDS
    while not condition():
        assert time.monotonic() < deadline, message
        time.sleep(0.02)


def _sessions_waiting_for(engine, holder_pid: int | None = None) -> int:
    """PostgreSQL 目前卡在別人鎖上的連線數；可指定只算某條連線擋住的。"""
    with engine.connect() as observer:
        return observer.scalar(
            text(
                "SELECT count(*) FROM pg_stat_activity "
                "WHERE datname = current_database() "
                "AND cardinality(pg_blocking_pids(pid)) > 0 "
                "AND (CAST(:holder AS integer) IS NULL "
                "OR :holder = ANY(pg_blocking_pids(pid)))"
            ),
            {"holder": holder_pid},
        )


class _RunningStatement:
    """SQLite 看不到誰在等鎖；改看插隊請求是不是停在同一句 SQL。

    測試資料很小，正常一句只要幾毫秒，停住就是在等寫鎖。
    """

    def __init__(self) -> None:
        self._started: float | None = None

    def __enter__(self) -> _RunningStatement:
        event.listen(Engine, "before_cursor_execute", self._before)
        event.listen(Engine, "after_cursor_execute", self._after)
        return self

    def __exit__(self, *_: object) -> None:
        event.remove(Engine, "before_cursor_execute", self._before)
        event.remove(Engine, "after_cursor_execute", self._after)

    def _before(self, *_: object) -> None:
        self._started = time.monotonic()

    def _after(self, *_: object) -> None:
        self._started = None

    def stuck(self) -> bool:
        started = self._started
        return started is not None and time.monotonic() - started > 0.5


class _Interleave:
    """在第一次呼叫某函式時，讓另一個請求插隊執行並觀察有沒有被擋。

    「被擋」要看到插隊請求真的停在等鎖。只等固定秒數的話，機器慢時請求
    還沒走到那一步也會被當成擋住，測試就驗不到東西。
    """

    def __init__(self, world: _TemplateWorld, action) -> None:
        self._engine: Any = world.db.get_bind()
        self.finished_early: bool | None = None
        self.response: Any = None
        self._fired = False
        self._action = action
        self._thread = threading.Thread(target=self._run)

    def _run(self) -> None:
        self.response = self._action()

    def fire_once(self) -> None:
        # 插隊的請求自己也會走到同一個函式，只有第一次要觸發。
        if self._fired:
            return
        self._fired = True
        with _RunningStatement() as statement:

            def waiting() -> bool:
                if self._engine.dialect.name == "postgresql":
                    return _sessions_waiting_for(self._engine) > 0
                return statement.stuck()

            self._thread.start()
            _wait_until(
                lambda: not self._thread.is_alive() or waiting(),
                "插隊的請求沒有做完，也沒有在等鎖",
            )
        self.finished_early = not self._thread.is_alive()

    def join(self) -> None:
        self._thread.join(30)
        assert not self._thread.is_alive()

    @property
    def code(self) -> str | None:
        """插隊請求被拒絕時的樣板錯誤代碼。"""
        assert self.response is not None
        if self.response.status_code < 400:
            return None
        return self.response.json()["error"]["details"]["code"]


def _gate_clock(monkeypatch, interleave: _Interleave) -> None:
    """檢查狀態之後、寫入之前都會取得目前時間，用它固定插隊的位置。"""

    def gated():
        interleave.fire_once()
        return utc_now()

    monkeypatch.setattr(report_templates, "utc_now", gated)


def test_activation_cannot_slip_between_removal_check_and_write(
    templates, monkeypatch
):
    """使用中的版本不得變成已移除、檔案已刪的版本。"""
    world = templates
    world.activate(world.v2)
    interleave = _Interleave(world, lambda: world.post_activate(world.v1))
    _gate_clock(monkeypatch, interleave)

    removed = world.remove_in_service(pending=0)
    interleave.join()

    assert interleave.finished_early is False
    assert removed["version"] == 1
    assert interleave.code == "TEMPLATE_VERSION_REMOVED"
    world.db.expire_all()
    template = world.db.get(ReportTemplate, world.template_id)
    assert template.active_version_id == world.v2
    active = world.db.get(ReportTemplateVersion, template.active_version_id)
    assert active.removed_at is None


def test_issuance_cannot_slip_between_removal_check_and_write(
    templates, monkeypatch
):
    """移除途中核發要排在後面；已核發報告記錄的樣板版本不得被改掉。"""
    world = templates
    report_id = world.pending_report()
    world.activate(world.v2)
    snapshot_id = str(world.report(report_id).snapshot_id)
    world.db.commit()
    interleave = _Interleave(
        world,
        lambda: world.client.post(
            f"{world.reports}/{report_id}:issue",
            json={"expected_snapshot_id": snapshot_id},
        ),
    )
    _gate_clock(monkeypatch, interleave)

    removed = world.remove_in_service(pending=1)
    interleave.join()

    assert interleave.finished_early is False
    assert removed["affected_report_count"] == 1
    assert interleave.response.status_code == 409, interleave.response.text
    report = world.report(report_id)
    assert report.status == "DRAFT"
    assert report.issued_at is None
    assert report.template_version_id == world.v2


def test_issued_report_keeps_its_version_when_removal_follows(templates):
    """核發先完成：移除只算未核發的，核發紀錄與正式檔都不變。"""
    world = templates
    report_id = world.pending_report()
    world.activate(world.v2)
    issued = world.client.post(
        f"{world.reports}/{report_id}:issue",
        json={
            "expected_snapshot_id": str(world.report(report_id).snapshot_id)
        },
    )
    assert issued.status_code == 200, issued.text
    before = world.report(report_id)
    frozen = (
        before.template_version_id,
        before.form_revision,
        before.issued_docx_sha256,
        before.updated_at,
    )
    stale = world.remove_first(pending=1)
    assert stale.status_code == 409
    assert (
        stale.json()["error"]["details"]["code"]
        == "TEMPLATE_VERSION_IMPACT_CHANGED"
    )
    removed = world.remove_first(pending=0)
    assert removed.status_code == 200, removed.text
    after = world.report(report_id)
    assert after.status == "ISSUED"
    assert after.preview_stale is False
    assert (
        after.template_version_id,
        after.form_revision,
        after.issued_docx_sha256,
        after.updated_at,
    ) == frozen
    detail = world.client.get(f"{world.reports}/{report_id}").json()
    assert (detail["template_name"], detail["template_version"]) == (
        "示範查驗表",
        1,
    )


def _member_client(world, make_client, role: str):
    user = create_root_user_with_company(world.db, f"TPL{role}")
    world.db.add(
        ProjectMember(
            project_id=world.project_id,
            user_id=user.id,
            role=role,
            created_by=world.actor_id,
            updated_by=world.actor_id,
        )
    )
    world.db.commit()
    return _make_client(make_client, world.db, user)


def test_issued_report_shows_the_template_name_it_was_issued_with(
    templates, make_client
):
    """核發確認看到的名稱就是會記下的名稱；之後改名、換版都不影響。"""
    world = templates
    report_id = world.pending_report()
    url = f"{world.reports}/{report_id}"
    fields = ("template_name", "template_version", "template_is_builtin")
    frozen = ("示範查驗表", 1, False)

    def shown(client) -> tuple:
        detail = client.get(url)
        assert detail.status_code == 200, detail.text
        return tuple(detail.json()[field] for field in fields)

    def rename(name: str, revision: int) -> None:
        renamed = world.client.patch(
            f"/api/v1/reports/templates/{world.template_id}",
            json={
                "name": name,
                "description": "",
                "expected_revision": revision,
            },
        )
        assert renamed.status_code == 200, renamed.text

    rename("核發前改名", 1)
    assert shown(world.client) == frozen
    issued = world.client.post(
        f"{url}:issue",
        json={
            "expected_snapshot_id": str(world.report(report_id).snapshot_id)
        },
    )
    assert issued.status_code == 200, issued.text
    rename("核發後又改名", 2)
    world.activate(world.v2)
    assert world.remove_first(pending=0).status_code == 200

    assert shown(world.client) == frozen
    assert shown(_member_client(world, make_client, "inspector")) == frozen
    # 查閱人員只看正式檔，不因此多看到樣板資訊。
    assert shown(_member_client(world, make_client, "viewer")) == (
        None,
        None,
        False,
    )


def test_draft_shows_the_current_template_name(templates):
    """還要重新產生的報告，顯示下一次會用的名稱與版次。"""
    world = templates
    report_id = world.pending_report()
    world.activate(world.v2)
    assert world.remove_first(pending=1).status_code == 200
    renamed = world.client.patch(
        f"/api/v1/reports/templates/{world.template_id}",
        json={"name": "新名稱", "description": "", "expected_revision": 1},
    )
    assert renamed.status_code == 200, renamed.text
    detail = world.client.get(f"{world.reports}/{report_id}").json()
    assert (detail["template_name"], detail["template_version"]) == (
        "新名稱",
        2,
    )


def test_removal_cannot_slip_between_lease_check_and_write(
    templates, monkeypatch
):
    """取得讀檔租約途中不得移除該版，否則讀檔會變成找不到檔案。"""
    world = templates
    world.activate(world.v2)
    interleave = _Interleave(world, world.remove_first)
    _gate_clock(monkeypatch, interleave)

    lease_id = acquire_template_lease(world.db, world.v1)
    interleave.join()

    assert interleave.finished_early is False
    assert interleave.code == "TEMPLATE_VERSION_BUSY"
    world.db.expire_all()
    version = world.db.get(ReportTemplateVersion, world.v1)
    assert version.removed_at is None
    release_template_lease(world.db, lease_id)


def test_new_report_cannot_be_bound_to_a_version_removed_meanwhile(
    templates, monkeypatch
):
    """建立報告確認版本後，換版與移除要等報告建立完成。"""
    world = templates

    def replace_and_remove():
        activated = world.post_activate(world.v2)
        assert activated.status_code == 200, activated.text
        return world.remove_first()

    interleave = _Interleave(world, replace_and_remove)
    lock_project = report_state._lock_project

    def gated(session, project_id) -> None:
        # 樣板已確認、報告還沒寫入。
        interleave.fire_once()
        lock_project(session, project_id)

    monkeypatch.setattr(report_state, "_lock_project", gated)
    created = world.client.post(
        world.reports,
        json={
            "template_version_id": str(world.v1),
            "selections": _selections(world.world),
        },
    )
    interleave.join()

    assert interleave.finished_early is False
    assert created.status_code == 201, created.text
    assert interleave.response.status_code == 200, interleave.response.text
    assert interleave.response.json()["affected_report_count"] == 1
    report = world.report(created.json()["id"])
    assert report.template_version_id == world.v2


def _start_generation(world, report_id: str, *, expired: bool) -> UUID:
    """留下程序中斷後的狀態：報告停在產生中、產製紀錄仍在進行。"""
    now = utc_now()
    attempt = ReportGenerationAttempt(
        report_id=UUID(report_id),
        idempotency_key=str(uuid4()),
        status="RUNNING",
        origin_status="PENDING_ISSUE",
        started_at=now - timedelta(minutes=20 if expired else 4),
        lease_expires_at=now + timedelta(minutes=-1 if expired else 6),
        worker_heartbeat_at=now,
        created_by=world.actor_id,
        updated_by=world.actor_id,
    )
    world.db.add(attempt)
    world.db.execute(
        update(Report)
        .where(Report.id == UUID(report_id))
        .values(status="GENERATING")
    )
    world.db.commit()
    return attempt.id


def test_interrupted_generation_past_its_lease_does_not_block_removal(
    templates,
):
    """範本管理者看不到是哪份報告，不能要求有人先去打開它。"""
    world = templates
    report_id = world.pending_report()
    attempt_id = _start_generation(world, report_id, expired=True)
    world.activate(world.v2)

    removed = world.remove_first(pending=1)

    assert removed.status_code == 200, removed.text
    report = world.report(report_id)
    assert (report.status, report.preview_stale) == ("DRAFT", True)
    assert report.template_version_id == world.v2
    attempt = world.db.get(ReportGenerationAttempt, attempt_id)
    assert (attempt.status, attempt.error_code) == ("FAILED", "LEASE_EXPIRED")
    audit = world.db.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "report.template_version_removed"
        )
    )
    assert audit.after["template_name"] == "示範查驗表"
    assert audit.after["version"] == 1


def test_running_generation_blocks_removal_and_says_when_to_retry(templates):
    world = templates
    report_id = world.pending_report()
    _start_generation(world, report_id, expired=False)
    world.activate(world.v2)

    blocked = world.remove_first()

    assert blocked.status_code == 409, blocked.text
    details = blocked.json()["error"]["details"]
    assert details["code"] == "TEMPLATE_VERSION_BUSY"
    assert "產生" in details["hint"] and "最晚 6 分鐘" in details["hint"]
    assert 300 < int(blocked.headers["Retry-After"]) <= 360
    # 只說樣板被占用；不得帶出是哪個專案或哪份報告。
    assert set(details) == {"code", "hint", "retry_at"}
    assert report_id not in blocked.text
    assert str(world.project_id) not in blocked.text
    assert world.report(report_id).status == "GENERATING"


def test_affected_report_says_template_was_removed_until_regenerated(
    templates,
):
    """清單與詳情說明真正的原因，不得說成表單內容已修改。"""
    world = templates
    report_id = world.pending_report()
    form_revision = world.report(report_id).form_revision
    world.activate(world.v2)
    removed = world.remove_first()
    assert removed.status_code == 200, removed.text

    reason = "使用的樣板版本 v1 已移除，改用 v2，需重新產生"
    row = next(
        item
        for item in world.client.get(world.reports).json()["items"]
        if item["id"] == report_id
    )
    assert row["change_summary"] == reason
    assert row["status"] == "EXPIRED"
    detail = world.client.get(f"{world.reports}/{report_id}").json()
    assert detail["status"] == "EXPIRED"
    assert detail["changes"][0] == f"{reason}。"
    assert not any("表單" in line for line in detail["changes"])
    assert (detail["template_name"], detail["template_version"]) == (
        "示範查驗表",
        2,
    )
    # 沒有人改過表單：修訂不變，正在填表的人也不會因此存不進去。
    assert detail["form_revision"] == form_revision

    saved = world.client.patch(
        f"{world.reports}/{report_id}/form",
        json={"name": "改過的名稱", "expected_form_revision": form_revision},
    )
    assert saved.status_code == 200, saved.text
    both = world.client.get(f"{world.reports}/{report_id}").json()
    assert both["changes"][:2] == [f"{reason}。", "報告名稱已修改。"]
    assert both["change_summary"].startswith(reason)

    again = world.client.post(f"{world.reports}/{report_id}:generate")
    assert again.status_code == 200, again.text
    done = world.client.get(f"{world.reports}/{report_id}").json()
    assert done["status"] == "PENDING_ISSUE"
    assert done["change_summary"] is None
    assert done["changes"] == []


def _continuous_section() -> bytes:
    """表頭與項次表分在同一頁的兩節，逐項目列印會對錯項目。"""
    path = Path(__file__).parents[1] / "fixtures/report_templates"
    return (path / "libreoffice-continuous-section.docx").read_bytes()


@pytest.mark.parametrize(
    ("rules", "content", "code", "reason"),
    [
        (
            {"BLOCK_FIELDS": {}},
            _docx("照片：{{照片}}"),
            "PHOTO_FIELD_OUTSIDE_BLOCK",
            "樣板的照片標記放錯位置",
        ),
        (
            {"ITEM_FIELDS": frozenset()},
            _continuous_section(),
            "CONTINUOUS_SECTION_ON_ITEM_PAGE",
            "樣板的檢查表中間有不換頁的分節，表頭和檢查項次會對不上",
        ),
    ],
)
def test_broken_template_failure_points_to_the_template_manager(
    templates, monkeypatch, rules, content, code, reason
):
    """樣板造成的失敗重試不會好；修好並移除舊版後，同一份報告就能產生。"""
    world = templates
    with monkeypatch.context() as earlier:
        # 這項檢查上線前就存入並啟用的樣板。
        for name, value in rules.items():
            earlier.setattr(report_templates, name, value)
        template, broken = create_template_version(
            world.db,
            world.storage,
            name="早期存入的樣板",
            content=content,
            actor_id=world.actor_id,
        )
    world.template_id, world.v1 = template.id, broken.id
    world.activate(broken.id)
    created = world.client.post(
        world.reports,
        json={
            "template_version_id": str(broken.id),
            "selections": _selections(world.world),
        },
    )
    assert created.status_code == 201, created.text
    report_url = f"{world.reports}/{created.json()['id']}"

    failed = world.client.post(f"{report_url}:generate")

    assert failed.status_code == 503, failed.text
    assert failed.json()["error"]["details"] == {"code": code}
    attempt = world.client.get(report_url).json()["last_attempt"]
    assert attempt["reason"] == reason
    assert "請找範本管理者修正樣板" in attempt["advice"]
    assert "可以再試" not in attempt["advice"]

    fixed = create_template_version(
        world.db,
        world.storage,
        name=template.name,
        content=_docx("修正版"),
        template_id=template.id,
        actor_id=world.actor_id,
    )[1]
    world.activate(fixed.id)
    removed = world.client.request(
        "DELETE",
        f"/api/v1/reports/templates/{template.id}/versions/{broken.id}",
    )
    assert removed.status_code == 200, removed.text
    again = world.client.post(f"{report_url}:generate")
    assert again.status_code == 200, again.text


def test_draft_without_preview_explains_the_new_template_version(templates):
    """還沒產生過的草稿沒有快照可比對，仍要說明換過樣板版本。"""
    world = templates
    created = world.client.post(
        world.reports,
        json={
            "template_version_id": str(world.v1),
            "selections": _selections(world.world),
        },
    )
    report_id = created.json()["id"]
    world.activate(world.v2)
    assert world.remove_first().status_code == 200

    reason = "原本選的樣板版本 v1 已移除，會改用 v2 產生"
    listed = world.client.get(world.reports).json()["items"]
    row = next(item for item in listed if item["id"] == report_id)
    assert (row["status"], row["change_summary"]) == ("DRAFT", reason)
    detail = world.client.get(f"{world.reports}/{report_id}").json()
    assert detail["change_summary"] == reason

    done = world.client.post(f"{world.reports}/{report_id}:generate")
    assert done.status_code == 200, done.text
    after = world.client.get(f"{world.reports}/{report_id}").json()
    assert after["change_summary"] is None


def test_creating_a_report_locks_the_template_before_the_project(
    templates, engine
):
    """建立報告先鎖樣板再鎖專案，與移除、改表單合在一起不會互等。"""
    world = templates
    if engine.dialect.name != "postgresql":
        pytest.skip("列鎖順序只有 PostgreSQL 能觀察")
    body = {
        "template_version_id": str(world.v1),
        "selections": _selections(world.world),
    }
    world.db.commit()
    created = []
    thread = threading.Thread(
        target=lambda: created.append(
            world.client.post(world.reports, json=body)
        )
    )
    with Session(engine) as holder:
        # 有人握著專案鎖時，建立報告應先取得樣板鎖才等專案。
        holder.execute(
            text("SELECT id FROM projects WHERE id = :id FOR UPDATE"),
            {"id": world.project_id},
        )
        pid = holder.scalar(text("SELECT pg_backend_pid()"))

        def template_locked() -> bool:
            with Session(engine) as probe:
                free = probe.scalar(
                    select(ReportTemplate.id)
                    .where(ReportTemplate.id == world.template_id)
                    .with_for_update(skip_locked=True)
                )
            return free is None

        thread.start()
        try:
            _wait_until(template_locked, "建立報告沒有先鎖住樣板")
            _wait_until(
                lambda: _sessions_waiting_for(engine, pid) == 1,
                "鎖住樣板之後沒有停在專案列",
            )
            # 停在專案列時樣板仍鎖著，移除與啟用都要排在後面。
            assert template_locked()
            assert thread.is_alive()
        finally:
            holder.rollback()
            thread.join(30)
    assert created[0].status_code == 201, created[0].text


def _before_the_storage_lock(monkeypatch, action) -> list:
    """移除已結束前一個交易、還沒拿到儲存鎖時，讓別人先做完一件事。

    這段空檔沒有任何列鎖（等備份時最長可達等鎖上限），所以別人一定做得
    完；移除拿到鎖後要看到的是這時的狀態，不是等鎖之前的。
    """
    real = report_templates.deletion_guard
    responses: list = []

    @contextmanager
    def gated():
        responses.append(action())
        with real():
            yield

    monkeypatch.setattr(report_templates, "deletion_guard", gated)
    return responses


def _rename(world, report_id: str, name: str):
    return world.client.patch(
        f"{world.reports}/{report_id}/form",
        json={
            "name": name,
            "expected_form_revision": world.report(report_id).form_revision,
        },
    )


@pytest.mark.parametrize("action", ["edit", "generate"])
def test_report_changed_while_removal_waits_still_moves_to_the_new_version(
    templates, monkeypatch, action
):
    """等儲存鎖時有人改表單或重新產生：改動保留，報告一樣改接新版。"""
    world = templates
    report_id = world.pending_report()
    world.activate(world.v2)
    responses = _before_the_storage_lock(
        monkeypatch,
        lambda: (
            _rename(world, report_id, "等鎖時改的名稱")
            if action == "edit"
            else world.client.post(f"{world.reports}/{report_id}:generate")
        ),
    )

    removed = world.remove_in_service(pending=1)

    assert responses[0].status_code == 200, responses[0].text
    assert removed["affected_report_count"] == 1
    report = world.report(report_id)
    assert report.template_version_id == world.v2
    assert report.replaced_template_version == 1
    assert (report.status, report.preview_stale) == ("DRAFT", True)
    if action == "edit":
        assert report.name_override == "等鎖時改的名稱"
    version = world.db.get(ReportTemplateVersion, world.v1)
    assert version.removed_at is not None
    again = world.client.post(f"{world.reports}/{report_id}:generate")
    assert again.status_code == 200, again.text


@pytest.mark.parametrize(
    ("action", "code"),
    [
        ("issue", "TEMPLATE_VERSION_IMPACT_CHANGED"),
        ("activate", "TEMPLATE_VERSION_ACTIVE"),
    ],
)
def test_removal_rechecks_everything_after_waiting_for_the_lock(
    templates, monkeypatch, action, code
):
    """等儲存鎖時報告已核發，或這一版被重新啟用：移除要拒絕，檔案還在。"""
    world = templates
    report_id = world.pending_report()
    world.activate(world.v2)
    snapshot_id = str(world.report(report_id).snapshot_id)
    responses = _before_the_storage_lock(
        monkeypatch,
        lambda: (
            world.client.post(
                f"{world.reports}/{report_id}:issue",
                json={"expected_snapshot_id": snapshot_id},
            )
            if action == "issue"
            else world.post_activate(world.v1)
        ),
    )

    with pytest.raises(ReportTemplateError) as error:
        world.remove_in_service(pending=1)
    world.db.rollback()

    assert responses[0].status_code == 200, responses[0].text
    assert error.value.code == code
    assert world.report(report_id).template_version_id == world.v1
    version = world.db.get(ReportTemplateVersion, world.v1)
    assert version.removed_at is None
    with world.storage.open(UUID(version.docx_storage_key)) as stream:
        assert stream.read()


def test_form_editing_cannot_restore_the_removed_version(
    templates, monkeypatch
):
    """移除寫入途中有人改表單：要排在後面，不得把舊版本寫回報告。"""
    world = templates
    report_id = world.pending_report()
    world.activate(world.v2)
    revision = world.report(report_id).form_revision
    world.db.commit()
    interleave = _Interleave(
        world,
        lambda: world.client.patch(
            f"{world.reports}/{report_id}/form",
            json={"name": "移除途中改的", "expected_form_revision": revision},
        ),
    )
    _gate_clock(monkeypatch, interleave)

    world.remove_in_service(pending=1)
    interleave.join()

    assert interleave.finished_early is False
    assert interleave.response.status_code == 200, interleave.response.text
    report = world.report(report_id)
    assert report.template_version_id == world.v2
    assert report.name_override == "移除途中改的"
