"""SHT T10：相同併發案例在 SQLite／PostgreSQL 真路由執行。"""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

import pytest
from alembic.config import Config
from sqlalchemy import select

from alembic import command
from app.models import InspectionResult, ResultDraft
from tests.api.conftest import db_session as db_session
from tests.api.conftest import engine as engine
from tests.api.conftest import make_client as make_client
from tests.api.test_inspection_results import result_world


@pytest.fixture
def migrated_url(db_url):
    """沿用 DB suite 的雙資料庫隔離目標，不偷換成 SQLite。"""
    command.upgrade(
        Config(str(Path(__file__).parents[2] / "alembic.ini")), "head"
    )
    return db_url


def compete(world, suffix, bodies, *, method="put"):
    """兩個已登入的獨立連線同時寫同一單，檢查鎖內 CAS。"""
    barrier = Barrier(2)

    def request(pair):
        client, body = pair
        barrier.wait(timeout=10)
        return getattr(client, method)(world["base"] + suffix, json=body)

    with ThreadPoolExecutor(max_workers=2) as pool:
        return list(
            pool.map(
                request,
                zip([world["field"], world["field_two"]], bodies, strict=True),
            )
        )


def test_draft_cas_create_and_update_one_winner(db_session, make_client):
    world = result_world(db_session, make_client)
    suffix = f"/result-drafts/{world['points'][0]}"
    expected = None
    for codes in ([201, 409], [200, 409]):
        responses = compete(
            world,
            suffix,
            [
                {"expected_version": expected, "outcome": "FAIL"},
                {"expected_version": expected, "comment": "DEMO"},
            ],
        )
        assert sorted(r.status_code for r in responses) == codes, [
            r.text for r in responses
        ]
        loser = next(r for r in responses if r.status_code == 409)
        winner = next(r for r in responses if r.status_code != 409)
        assert loser.json()["current"] == winner.json()
        expected = winner.json()["version"]
    db_session.expire_all()
    rows = db_session.scalars(select(ResultDraft)).all()
    assert len(rows) == 1 and rows[0].version == expected


def test_result_cas_and_atomic_draft_clear(db_session, make_client):
    world = result_world(db_session, make_client)
    suffix = f"/results/{world['points'][0]}"
    draft = world["field"].put(
        world["base"] + f"/result-drafts/{world['points'][0]}",
        json={"expected_version": None, "outcome": "FAIL"},
    )
    assert draft.status_code == 201, draft.text
    for revision, codes in [(None, [201, 409]), (1, [200, 409])]:
        body = {
            "outcome": "NA",
            "na_kind": "NONE",
            "expected_revision": revision,
        }
        responses = compete(world, suffix, [body, body])
        assert sorted(r.status_code for r in responses) == codes, [
            r.text for r in responses
        ]
    db_session.expire_all()
    results = db_session.scalars(select(InspectionResult)).all()
    assert len(results) == 1 and results[0].revision == 2
    assert db_session.scalar(select(ResultDraft)) is None


def test_bulk_na_competes_without_partial_overwrite(db_session, make_client):
    world = result_world(db_session, make_client)
    responses = compete(
        world,
        "/results:bulk-na",
        [{"point_ids": world["points"]}, {"point_ids": world["points"]}],
        method="post",
    )
    assert sorted(r.status_code for r in responses) == [200, 409], [
        r.text for r in responses
    ]
    db_session.expire_all()
    results = db_session.scalars(select(InspectionResult)).all()
    assert len(results) == 5 and all(r.revision == 1 for r in results)


def test_completion_and_draft_have_serial_outcome(db_session, make_client):
    world = result_world(db_session, make_client)
    accepted = world["field"].post(
        world["base"] + "/results:bulk-na", json={"point_ids": world["points"]}
    )
    assert accepted.status_code == 200, accepted.text
    barrier = Barrier(2)

    def complete():
        barrier.wait(timeout=10)
        return world["field"].post(world["base"] + ":complete")

    def draft():
        barrier.wait(timeout=10)
        return world["field_two"].put(
            world["base"] + f"/result-drafts/{world['points'][0]}",
            json={"expected_version": None, "outcome": "FAIL"},
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.submit(complete), pool.submit(draft)
        completed, saved = first.result(), second.result()
    assert (completed.status_code, saved.status_code) in {
        (200, 409),
        (409, 201),
    }, [completed.text, saved.text]
    db_session.expire_all()
    rows = db_session.scalars(select(ResultDraft)).all()
    assert len(rows) == (1 if saved.status_code == 201 else 0)


def test_half_na_reason_is_valid_but_non_na_reason_rejected(
    db_session, make_client
):
    from sqlalchemy.exc import IntegrityError

    world = result_world(db_session, make_client)
    accepted = world["field"].put(
        world["base"] + f"/result-drafts/{world['points'][0]}",
        json={
            "expected_version": None,
            "outcome": "NA",
            "na_reason": "待確認種類",
        },
    )
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["na_kind"] is None
    row = db_session.scalar(select(ResultDraft))
    row.outcome = "PASS"
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_overwrite_audit_failure_rolls_back_result_and_draft(
    db_session, make_client, monkeypatch
):
    from app.models import AuditLog
    from app.services import audit

    world = result_world(db_session, make_client, count=1)
    result_path = world["base"] + f"/results/{world['points'][0]}"
    draft_path = world["base"] + f"/result-drafts/{world['points'][0]}"
    assert (
        world["field"].put(result_path, json={"outcome": "PASS"}).status_code
        == 201
    )
    assert (
        world["field"]
        .put(draft_path, json={"expected_version": None, "outcome": "FAIL"})
        .status_code
        == 201
    )
    original = audit.record_audit_event

    def reject(db, event_type, **kwargs):
        if event_type == "inspection_result.overwritten":
            raise RuntimeError("DEMO rollback")
        return original(db, event_type, **kwargs)

    monkeypatch.setattr(audit, "record_audit_event", reject)
    with pytest.raises(RuntimeError, match="DEMO rollback"):
        world["field"].put(
            result_path,
            json={"outcome": "NA", "na_kind": "NONE", "expected_revision": 1},
        )
    db_session.expire_all()
    row = db_session.scalar(select(InspectionResult))
    assert row.revision == 1 and row.outcome == "PASS"
    assert db_session.scalar(select(ResultDraft)) is not None
    assert (
        db_session.scalar(
            select(AuditLog).where(
                AuditLog.event_type == "inspection_result.overwritten"
            )
        )
        is None
    )
