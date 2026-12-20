"""ALG-AC11: write-timing acceptance test for the audit-log events
DOM-R22 requires (audit-log plan.md T4, issue #218).

This module owns no Service code: DOM-R22's write entry points
(``ProjectMember`` fixed-role assignment and removal,
``User.is_admin``) are ``domain-model`` T7's own implementation
(issue #135, ``app/services/project_members.py``,
``app/services/users.py``); P3 (#1075) removed custom roles.
This file only drives ALG-AC11's operation sequence through those
Service-layer entry points and checks the resulting ``AuditLog``
rows -- per plan.md's note under audit-log's T4/T7 division of
labor, a mismatch found here is a Bug against ``domain-model``, not
something this file fixes itself.

Every other requirement the event catalog and its shapes must
satisfy (ALG-R07~ALG-R10, the event catalog itself) is already
covered by ``tests/db/test_audit_events.py`` and
``tests/services/test_audit.py``; this file only exercises ALG-R14's
"恰好一筆" timing through the real call sequence ALG-AC11 spells out.

Fixtures (``session``, ``operator``) come from this directory's
``conftest.py``.
"""

import uuid
from typing import Any

import pytest
from sqlalchemy import select

from app.models import AuditLog, Project, ProjectMember
from app.services.project_members import (
    add_project_member,
    remove_project_member,
    set_project_member_role,
)
from app.services.users import (
    LastActiveAdminRemovalError,
    set_is_active,
    set_is_admin,
)
from tests.db.conftest import create_root_user_with_company


def _new_project(creator, code: str) -> Project:
    return Project(
        project_code=code,
        name="示範廠機電工程",
        client_name="示範業主",
        site_location="示範工地",
        created_by=creator.id,
        updated_by=creator.id,
    )


def _field(payload: object, key: str) -> Any:
    """Read one field out of an ``AuditLog.before``/``after`` value
    (typed ``dict | list | None`` at the model level) -- every
    payload this module reads is a ``dict``, so this both narrows
    that for type-checking and gives a clear failure if it were not.
    """
    assert isinstance(payload, dict)
    return payload[key]


class _NewRowTracker:
    """Isolates the ``AuditLog`` rows one Service call writes from
    everything already in the table, without relying on
    ``created_at``/``id`` ordering across rows that may land in the
    same millisecond (``app/db/base.py``'s ``uuid7`` only embeds a
    millisecond timestamp, and the real clock's resolution is not
    guaranteed either). Each call to :meth:`diff` returns exactly the
    rows added since the previous call (or since construction), by
    excluding every id already seen.
    """

    def __init__(self, session) -> None:
        self._session = session
        # ``_excluded_ids`` starts as every row already in the table
        # (the Given setup's own writes) purely so :meth:`diff` never
        # reports them; it grows to also cover each row already
        # returned by a previous :meth:`diff` call. ``_new_ids`` only
        # ever collects rows this tracker itself reported as new, for
        # :attr:`all_ids`'s final "nothing else landed" check.
        self._excluded_ids: set[uuid.UUID] = set(
            session.scalars(select(AuditLog.id)).all()
        )
        self._new_ids: list[uuid.UUID] = []

    def diff(self) -> list[AuditLog]:
        rows = list(
            self._session.scalars(
                select(AuditLog).where(AuditLog.id.notin_(self._excluded_ids))
            ).all()
        )
        self._excluded_ids.update(row.id for row in rows)
        self._new_ids.extend(row.id for row in rows)
        return rows

    @property
    def all_ids(self) -> frozenset[uuid.UUID]:
        return frozenset(self._new_ids)

    def assert_one(self, event_type: str) -> AuditLog:
        rows = self.diff()
        assert len(rows) == 1, (
            f"expected exactly one new AuditLog row for {event_type!r}, "
            f"got {[r.event_type for r in rows]}"
        )
        assert rows[0].event_type == event_type
        return rows[0]

    def assert_none(self) -> None:
        assert self.diff() == []


class TestAlgAc11WriteTimingSequence:
    """ALG-AC11: given two enabled Admins and a ``Project`` P, run
    DOM-R22's full change sequence through the service entry points.
    Each successful change writes exactly one audit event, in order;
    a change the Service layer rejects (taking away the last active
    Admin) writes none. ``created_by`` is the current operator on
    every row written.
    """

    def test_full_sequence(self, session, operator):
        # The built-in ``admin`` is always an active Admin (DOM-R50), which
        # would keep DOM-R07 from ever triggering, so this test data
        # disables it directly; it stays the operator that
        # get_current_operator() returns.
        operator.is_active = False
        session.flush()
        admin_1 = create_root_user_with_company(session, "ADM11-1")
        admin_1.is_admin = True
        admin_2 = create_root_user_with_company(session, "ADM11-2")
        admin_2.is_admin = True

        project = _new_project(operator, "P-AC11")
        user_u = create_root_user_with_company(session, "U-AC11")
        user_v = create_root_user_with_company(session, "V-AC11")
        session.add(project)
        session.flush()
        session.commit()

        tracker = _NewRowTracker(session)

        # 1. 把 U 加入 P 並指定查閱人員 -> project_member.roles_changed
        member_u = add_project_member(
            session,
            project_id=project.id,
            user_id=user_u.id,
            role="viewer",
        )
        session.commit()
        row = tracker.assert_one("project_member.roles_changed")
        assert row.entity_id == member_u.id
        assert row.before == {
            "role": None,
            "project_id": str(project.id),
            "user_id": str(user_u.id),
        }
        assert row.after == {
            "role": "viewer",
            "project_id": str(project.id),
            "user_id": str(user_u.id),
        }

        # 2. 把 U 改為專案工程師 -> project_member.roles_changed
        set_project_member_role(session, member_u, "engineer")
        session.commit()
        row = tracker.assert_one("project_member.roles_changed")
        assert row.entity_id == member_u.id
        assert _field(row.before, "role") == "viewer"
        assert _field(row.after, "role") == "engineer"

        # 3. 同值不寫紀錄
        set_project_member_role(session, member_u, "engineer")
        session.commit()
        tracker.assert_none()

        # 4. 把 V 加入 P 後移出 -> 各一筆，移出只寫 removed
        member_v = add_project_member(
            session,
            project_id=project.id,
            user_id=user_v.id,
            role="inspector",
        )
        session.commit()
        tracker.assert_one("project_member.roles_changed")
        member_v_id = member_v.id
        remove_project_member(session, member_v)
        session.commit()
        row = tracker.assert_one("project_member.removed")
        assert row.entity_id == member_v_id
        assert row.after is None
        assert row.before == {
            "project_id": str(project.id),
            "user_id": str(user_v.id),
            "role": "inspector",
        }

        # 5. 取消一位 Admin 的 is_admin -> user.admin_changed
        set_is_admin(session, admin_1, False)
        session.commit()
        row = tracker.assert_one("user.admin_changed")
        assert row.entity_id == admin_1.id
        assert row.before == {"is_admin": True}
        assert row.after == {"is_admin": False}

        # 6. 嘗試取消最後一位 Admin 的 is_admin -> 被拒絕，不寫紀錄
        with pytest.raises(LastActiveAdminRemovalError):
            set_is_admin(session, admin_2, False)
        session.commit()
        tracker.assert_none()

        # 7. 停用帳號依 DOM-R67 寫一筆狀態稽核。
        set_is_active(session, user_u, False)
        session.commit()
        row = tracker.assert_one("user.active_changed")
        assert row.entity_id == user_u.id
        assert row.before == {"is_active": True}
        assert row.after == {"is_active": False}

        assert (
            session.scalars(
                select(AuditLog.created_by).where(
                    AuditLog.id.in_(tracker.all_ids)
                )
            ).all()
            == [operator.id] * 6
        )
        assert tracker.diff() == []
        assert session.get(ProjectMember, member_u.id) is not None
