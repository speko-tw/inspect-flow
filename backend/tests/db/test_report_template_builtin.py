"""RPT-R06／AC32：內建樣板分開系統出貨版面與管理者自選版本。

以「升級到本版之後的資料」為起點，在 SQLite 與 PostgreSQL 驗證沒有自選
的站台一律用系統最新版面、選單列出每一份內建樣板，且舊報告不受影響。
"""

from __future__ import annotations

import threading
from io import BytesIO
from uuid import UUID

import pytest
from docx import Document
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models import Report, ReportTemplate, ReportTemplateVersion
from app.services import report_generation as generation
from app.services.report_templates import (
    activate_template_version,
    create_template_version,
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


def _layout(marker: str) -> bytes:
    """不同時期的內建版面；內容是合成的，只需彼此不同且可通過檢查。"""
    document = Document()
    document.add_paragraph(f"示範內建版面 {marker}")
    document.add_paragraph("{{工程名稱}} {{文件編號}}")
    output = BytesIO()
    document.save(output)
    return generation._canonicalize_demo_template(output.getvalue())


class _Site:
    """一個站台：可放入舊版留下的內建樣板，並模擬換上新程式。"""

    def __init__(self, db, make_client, root, monkeypatch) -> None:
        self.db = db
        self.storage = LocalStorage(root)
        self._monkeypatch = monkeypatch
        user = create_root_user_with_company(db, "TPLBUILTIN")
        user.is_admin = True
        db.flush()
        self.actor_id = user.id
        self.world = _world(db, user)
        db.commit()
        self.client = _make_client(make_client, db, user)
        self.project = f"/api/v1/projects/{self.world['project'].id}"

    def program_ships(self, content: bytes) -> None:
        """換上內建版面為 ``content`` 的程式，尚未執行啟動。"""
        self._monkeypatch.setattr(
            generation, "_demo_template_content", lambda: content
        )

    def start(self) -> None:
        generation.initialize_builtin_template(
            self.db, self.storage, self.actor_id
        )
        self.db.commit()

    def legacy_builtin(self, name: str, content: bytes) -> tuple[UUID, UUID]:
        """v0.7.6 以前產過報告的站台：沒有內容摘要，升級時標為系統版面。"""
        template, version = create_template_version(
            self.db,
            self.storage,
            name=name,
            content=content,
            is_builtin=True,
            actor_id=self.actor_id,
        )
        activate_template_version(
            self.db,
            template_id=template.id,
            version_id=version.id,
            actor_id=self.actor_id,
        )
        self.db.commit()
        self.db.execute(
            update(ReportTemplateVersion)
            .where(ReportTemplateVersion.id == version.id)
            .values(content_sha256=None)
        )
        self.db.commit()
        return template.id, version.id

    def upload(self, template_id: UUID, content: bytes) -> UUID:
        """管理者從畫面替內建樣板上傳新版本。"""
        uploaded = self.client.post(
            "/api/v1/reports/templates",
            data={"name": "不影響名稱", "template_id": str(template_id)},
            files={"file": ("demo.docx", content, "application/docx")},
        )
        assert uploaded.status_code == 201, uploaded.text
        return UUID(uploaded.json()["version_id"])

    def activate(self, template_id: UUID, version_id: UUID) -> None:
        activated = self.client.post(
            f"/api/v1/reports/templates/{template_id}"
            f"/versions/{version_id}:activate"
        )
        assert activated.status_code == 200, activated.text

    def choices(self) -> list[tuple[str, int, bool]]:
        listed = self.client.get(f"{self.project}/report-templates")
        assert listed.status_code == 200, listed.text
        return [
            (item["name"], item["version"], item["is_default"])
            for item in listed.json()["items"]
            if item["is_builtin"]
        ]

    def default_id(self) -> str:
        listed = self.client.get(f"{self.project}/report-templates").json()
        return next(
            item["active_version_id"]
            for item in listed["items"]
            if item["is_default"]
        )

    def create(self, version_id: str | None = None):
        body: dict = {"selections": _selections(self.world)}
        if version_id is not None:
            body["template_version_id"] = version_id
        return self.client.post(f"{self.project}/reports", json=body)

    def version_used(self, version_id: str | None = None) -> UUID:
        created = self.create(version_id)
        assert created.status_code == 201, created.text
        self.db.expire_all()
        report = self.db.get(Report, UUID(created.json()["id"]))
        assert report is not None
        return report.template_version_id


@pytest.fixture
def site(db_session, make_client, monkeypatch, tmp_path):
    root = tmp_path / "storage"
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(root))
    return _Site(db_session, make_client, root, monkeypatch)


def test_site_with_only_old_layout_moves_to_the_new_one(site):
    """只在 v0.7.4 產過報告：升級後預設與選單都是新版面，舊報告不變。"""
    old = _layout("舊")
    template_id, old_version = site.legacy_builtin("通用自主檢查表", old)
    site.program_ships(old)
    earlier = site.version_used()
    assert earlier == old_version

    site.program_ships(_layout("新"))
    site.start()

    assert site.choices() == [("通用自主檢查表", 2, True)]
    used = site.version_used(site.default_id())
    assert used != old_version
    assert site.version_used() == used
    kept = site.db.scalars(
        select(Report.template_version_id).where(
            Report.template_version_id == old_version
        )
    ).all()
    assert kept == [old_version]
    template = site.db.get(ReportTemplate, template_id)
    assert template.active_version_id == used
    assert site.db.get(ReportTemplateVersion, old_version).removed_at is None


def test_site_with_two_builtin_templates_defaults_to_the_latest(site):
    """v0.7.4 與 v0.7.6 都產過報告：兩份都列出，預設是新版面那一份。"""
    site.legacy_builtin("通用自主檢查表", _layout("舊"))
    current = _layout("新")
    _, latest = site.legacy_builtin("通用自主檢查表（系統內建 2）", current)
    site.program_ships(current)
    site.start()

    assert site.choices() == [
        ("通用自主檢查表（系統內建 2）", 1, True),
        ("通用自主檢查表", 1, False),
    ]
    assert site.default_id() == str(latest)
    assert site.version_used() == latest


def test_admin_choice_outlives_upgrades_until_given_up(site):
    """管理者自選優先；選回系統最新版面後，又會跟著之後的更新。"""
    first = _layout("一")
    template_id, _ = site.legacy_builtin("通用自主檢查表", first)
    site.program_ships(first)
    site.start()
    chosen = site.upload(template_id, _layout("自訂"))
    site.activate(template_id, chosen)
    assert site.version_used() == chosen

    second = _layout("二")
    site.program_ships(second)
    site.start()
    site.start()

    # 新版面有登錄、看得到，但不搶走管理者的選擇，重複啟動也不重複加。
    assert site.version_used() == chosen
    listed = site.client.get("/api/v1/reports/templates").json()["items"]
    builtin = next(item for item in listed if item["is_builtin"])
    assert builtin["follows_system"] is False
    assert [
        (v["version"], v["is_system"], v["active"])
        for v in builtin["versions"]
    ] == [(1, True, False), (2, False, True), (3, True, False)]

    site.activate(template_id, UUID(builtin["versions"][2]["id"]))
    site.program_ships(_layout("三"))
    site.start()
    assert site.choices() == [("通用自主檢查表", 4, True)]


def test_admin_can_stay_on_an_older_system_layout(site):
    first = _layout("一")
    template_id, old_version = site.legacy_builtin("通用自主檢查表", first)
    site.program_ships(_layout("二"))
    site.start()
    site.activate(template_id, old_version)
    site.program_ships(_layout("三"))
    site.start()
    assert site.version_used() == old_version


def test_removed_system_layout_is_not_added_back_while_choice_stands(site):
    layout = _layout("一")
    template_id, _ = site.legacy_builtin("通用自主檢查表", _layout("舊"))
    site.program_ships(layout)
    site.start()
    chosen = site.upload(template_id, _layout("自訂"))
    shipped = site.default_id()
    site.activate(template_id, chosen)
    removed = site.client.request(
        "DELETE",
        f"/api/v1/reports/templates/{template_id}/versions/{shipped}",
    )
    assert removed.status_code == 200, removed.text
    site.start()
    listed = site.client.get(
        f"/api/v1/reports/templates/{template_id}/versions"
    ).json()["items"]
    assert [item["version"] for item in listed] == [1, 2, 3]


def test_removed_layout_from_an_older_release_is_not_added_back(site):
    """v0.7.6 以前留下的系統版面沒有內容摘要，移除後同樣不得再加回。"""
    layout = _layout("一")
    template_id, shipped = site.legacy_builtin("通用自主檢查表", layout)
    site.program_ships(layout)
    site.start()
    chosen = site.upload(template_id, _layout("自訂"))
    site.activate(template_id, chosen)
    removed = site.client.request(
        "DELETE",
        f"/api/v1/reports/templates/{template_id}/versions/{shipped}",
    )
    assert removed.status_code == 200, removed.text
    site.start()
    listed = site.client.get(
        f"/api/v1/reports/templates/{template_id}/versions"
    ).json()["items"]
    assert [item["version"] for item in listed] == [1, 2]


def test_report_creation_fills_in_a_layout_missed_at_startup(site):
    """啟動時沒登錄成功：建立報告時補上，並請使用者確認換版後的樣板。"""
    old = _layout("舊")
    _, old_version = site.legacy_builtin("通用自主檢查表", old)
    site.program_ships(old)
    site.start()
    site.program_ships(_layout("新"))
    seen = site.default_id()
    assert seen == str(old_version)

    refused = site.create(seen)

    assert refused.status_code == 422, refused.text
    error = refused.json()["error"]
    assert error["fields"] == [
        {"path": "/template_version_id", "code": "TEMPLATE_NOT_ACTIVE"}
    ]
    assert "剛換了使用中的版本" in error["details"][0]
    assert site.choices() == [("通用自主檢查表", 2, True)]
    assert site.version_used(site.default_id()) != old_version


def test_fresh_site_ships_layout_when_first_report_is_created(site):
    layout = _layout("一")
    site.program_ships(layout)
    assert site.choices() == []
    used = site.version_used()
    assert site.choices() == [("通用自主檢查表", 1, True)]
    assert site.default_id() == str(used)


def test_storage_failure_while_filling_in_is_retryable(
    site, monkeypatch, tmp_path
):
    """補建時仍存不進去：回可重試的錯誤，不是 500，也不留下報告。"""
    site.program_ships(_layout("一"))
    blocker = tmp_path / "blocked"
    blocker.write_text("這是檔案，不能當資料夾", encoding="utf-8")
    good = str(tmp_path / "storage")
    monkeypatch.setenv(
        "INSPECTFLOW_EVIDENCE_STORAGE_ROOT", str(blocker / "photos")
    )
    failed = site.create()
    assert failed.status_code == 503, failed.text
    assert failed.json()["error"]["details"] == {"code": "STORAGE_UNAVAILABLE"}
    assert str(blocker) not in failed.text
    monkeypatch.setenv("INSPECTFLOW_EVIDENCE_STORAGE_ROOT", good)
    assert site.create().json()["document_number"] == "RPT900-RPT-001"


def test_numbering_does_not_depend_on_the_selected_template(site):
    """選單送出實際版本後，文件編號仍用專案的預設格式。"""
    site.program_ships(_layout("一"))
    site.start()
    implicit = site.create().json()["document_number"]
    explicit = site.create(site.default_id()).json()["document_number"]
    assert implicit == "RPT900-RPT-001"
    assert explicit == "RPT900-RPT-002"


def test_parallel_startup_registers_the_new_layout_once(site, engine):
    template_id, _ = site.legacy_builtin("通用自主檢查表", _layout("舊"))
    site.program_ships(_layout("新"))
    barrier = threading.Barrier(2)
    errors: list[Exception] = []

    def start() -> None:
        try:
            with Session(engine) as session:
                barrier.wait(5)
                generation.initialize_builtin_template(
                    session, site.storage, site.actor_id
                )
                session.commit()
        except Exception as exc:  # noqa: BLE001 - 測試收集任何失敗
            errors.append(exc)

    threads = [threading.Thread(target=start) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(30)
    assert errors == []
    versions = site.db.scalars(
        select(ReportTemplateVersion.version)
        .where(ReportTemplateVersion.template_id == template_id)
        .order_by(ReportTemplateVersion.version)
    ).all()
    assert versions == [1, 2]


def test_layout_registered_during_the_search_is_reused(
    site, engine, monkeypatch
):
    """找不到之後、登錄之前，另一個程序剛好登錄完成：沿用它那一版。"""
    old = _layout("舊")
    template_id, _ = site.legacy_builtin("通用自主檢查表", old)
    site.program_ships(old)
    site.start()
    site.program_ships(_layout("新"))
    search = generation._shipped_builtin_version
    calls = []

    def interrupted(db, storage, content_sha256):
        found = search(db, storage, content_sha256)
        calls.append(found)
        if len(calls) == 1:
            with Session(engine) as other:
                generation.initialize_builtin_template(
                    other, storage, site.actor_id
                )
                other.commit()
        return found

    monkeypatch.setattr(generation, "_shipped_builtin_version", interrupted)
    site.start()

    assert calls[0] is None
    versions = site.db.scalars(
        select(ReportTemplateVersion.version)
        .where(ReportTemplateVersion.template_id == template_id)
        .order_by(ReportTemplateVersion.version)
    ).all()
    assert versions == [1, 2]
