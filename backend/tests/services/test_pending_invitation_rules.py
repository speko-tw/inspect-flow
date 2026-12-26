"""DOM-R97、DOM-AC111：待接受邀請者可先加入專案，但不能履責。

待接受（``pending_invitation``）的人還不能登入，所以成員與角色加入即
生效、不必等本人接受；但新任務指派、唯一可履責的經理與經理接任候選
一律要求已接受邀請（ready）。
"""

import pytest

from app.models import Project
from app.services.inspection_planning_tasks import (
    _validate_assignee,
)
from app.services.permissions import active_project_manager_ids
from app.services.planning_common import (
    PlanningError,
)
from app.services.project_members import (
    ManagerTransferInvalidError,
    add_project_member,
    transfer_project_manager,
)
from tests.db.conftest import create_root_user_with_company


@pytest.fixture
def world(session, operator):
    project = Project(
        project_code="PI-1",
        name="示範廠機電工程",
        client_name="示範業主",
        site_location="示範工地",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(project)
    session.flush()
    people = {
        name: create_root_user_with_company(session, f"PI-{name}")
        for name in ("boss", "invitee")
    }
    people["invitee"].account_activation = "pending_invitation"
    session.commit()
    return project, people


def test_pending_person_can_join_with_a_role_that_takes_effect(session, world):
    project, people = world
    member = add_project_member(
        session,
        project_id=project.id,
        user_id=people["invitee"].id,
        role="inspector",
    )
    assert member.role == "inspector"


def test_pending_manager_is_not_an_accountable_manager(session, world):
    project, people = world
    add_project_member(
        session,
        project_id=project.id,
        user_id=people["boss"].id,
        role="manager",
    )
    add_project_member(
        session,
        project_id=project.id,
        user_id=people["invitee"].id,
        role="manager",
    )
    session.commit()
    assert active_project_manager_ids(session, project_id=project.id) == {
        people["boss"].id
    }
    people["invitee"].account_activation = "ready"
    session.commit()
    assert active_project_manager_ids(session, project_id=project.id) == {
        people["boss"].id,
        people["invitee"].id,
    }


def test_pending_person_cannot_take_over_as_manager(session, world):
    project, people = world
    add_project_member(
        session,
        project_id=project.id,
        user_id=people["boss"].id,
        role="manager",
    )
    add_project_member(
        session,
        project_id=project.id,
        user_id=people["invitee"].id,
        role="engineer",
    )
    session.commit()
    with pytest.raises(ManagerTransferInvalidError):
        transfer_project_manager(
            session,
            project_id=project.id,
            from_user_id=people["boss"].id,
            to_user_id=people["invitee"].id,
        )


def test_pending_person_cannot_be_assigned_a_new_task(session, world):
    project, people = world
    add_project_member(
        session,
        project_id=project.id,
        user_id=people["invitee"].id,
        role="inspector",
    )
    session.commit()
    with pytest.raises(PlanningError) as raised:
        _validate_assignee(
            session,
            project_id=project.id,
            assignee_id=people["invitee"].id,
        )
    assert "invalid_assignee" in str(raised.value)
    # 接受邀請後即可指派；成員與角色不必再加入一次。
    people["invitee"].account_activation = "ready"
    session.commit()
    _validate_assignee(
        session, project_id=project.id, assignee_id=people["invitee"].id
    )
