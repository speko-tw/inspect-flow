"""固定專案角色的測試輔助（DOM-R19、#1075）。

P3 起沒有自訂角色，專案授權只有四個固定角色。許多既有測試原本以
「一組權限代碼」描述某個人能做什麼；這裡把代碼集合對應到能涵蓋它的
最低固定角色，讓測試用同樣的說法準備資料，但授權仍完全走固定角色矩陣。
"""

import uuid
from collections.abc import Iterable
from types import SimpleNamespace

from sqlalchemy.orm import Session

from app.models import ProjectMember
from app.permission_codes import PERMISSION_DEFINITIONS
from app.project_roles import ROLE_ORDER, ROLE_RANK
from app.services.project_members import (
    add_project_member as _add_project_member,
)


def min_role_for(codes: Iterable[str]) -> str:
    """涵蓋 ``codes`` 的最低固定角色；空集合回傳最低角色。"""
    rank = 0
    for code in codes:
        definition = PERMISSION_DEFINITIONS[code]
        rank = max(rank, ROLE_RANK[definition.min_role])
    return ROLE_ORDER[rank].value


def highest_role(roles: Iterable[str]) -> str | None:
    """多個角色鍵中最高的一個；沒有則 ``None``。"""
    ranks = [ROLE_RANK[role] for role in roles]
    return ROLE_ORDER[max(ranks)].value if ranks else None


class FixedRoleStub:
    """以「一組權限代碼」描述的固定角色替身（測試專用，不寫入資料庫）。

    ``id`` 隨時由目前的 ``permission_codes`` 推導成能涵蓋它們的最低
    固定角色鍵；測試可在把角色交給成員之前用 ``permission_codes.append``
    補代碼。真正的授權仍完全走固定角色矩陣。
    """

    def __init__(self, name: str, codes: Iterable[str]) -> None:
        self.name = name
        self.permission_codes = [SimpleNamespace(code=code) for code in codes]

    @property
    def id(self) -> str:
        return min_role_for(item.code for item in self.permission_codes)


def create_role(
    session: Session | None,
    *,
    name: str,
    permission_codes: Iterable[str] = (),
    **_ignored: object,
) -> FixedRoleStub:
    """不建任何資料，只回傳涵蓋 ``permission_codes`` 的固定角色替身。

    替身的 ``id`` 就是角色鍵，可直接交給 :func:`add_project_member`
    的 ``role_ids``。
    """
    return FixedRoleStub(name, permission_codes)


def add_project_member(
    session: Session,
    *,
    project_id: uuid.UUID,
    user_id: uuid.UUID,
    role_ids: Iterable[str] = (),
    role: str | None = None,
    **_ignored: object,
) -> ProjectMember:
    """加入成員；``role_ids`` 取其中最高的固定角色，沒給則為查閱人員。"""
    chosen = role or highest_role(role_ids) or "viewer"
    return _add_project_member(
        session, project_id=project_id, user_id=user_id, role=chosen
    )


def grant_role(
    session: Session,
    *,
    project_id: uuid.UUID,
    user_id: uuid.UUID,
    codes: Iterable[str] = (),
    role: str | None = None,
) -> ProjectMember:
    """確保 ``user_id`` 在專案至少有涵蓋 ``codes`` 的角色（只升不降）。"""
    from sqlalchemy import select

    wanted = role or min_role_for(codes)
    member = session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == user_id,
        )
    )
    if member is None:
        return add_project_member(
            session, project_id=project_id, user_id=user_id, role=wanted
        )
    if member.role is None or ROLE_RANK[wanted] > ROLE_RANK[member.role]:
        member.role = wanted
        session.flush()
    return member


def create_project(session: Session, **fields: object):
    """建立測試專案。

    帶 ``manager_user_id`` 時走正式的 :func:`app.services.projects
    .create_project`（同交易指定經理）；沒帶時只建立專案列，讓測試自行
    決定成員與角色（DOM-R65 的經理必填由 API 與服務層另有測試覆蓋）。
    """
    from app.company_roles import DEFAULT_COMPANY_ROLE
    from app.models import Project
    from app.services.operator import get_current_operator
    from app.services.projects import create_project as _create_project

    if fields.get("manager_user_id") is not None:
        return _create_project(session, **fields)  # type: ignore[arg-type]
    fields.pop("manager_user_id", None)
    operator = get_current_operator(session)
    fields.setdefault("company_role", DEFAULT_COMPANY_ROLE)
    project = Project(
        **fields,  # type: ignore[arg-type]
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(project)
    session.flush()
    return project


def set_member_role(
    session: Session,
    *,
    project_id: uuid.UUID,
    user_id: uuid.UUID,
    role: str | None,
) -> ProjectMember:
    """直接把現有成員改成 ``role``（含降級或清空）；只給測試準備資料用。"""
    from sqlalchemy import select

    member = session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project_id,
            ProjectMember.user_id == user_id,
        )
    )
    assert member is not None
    member.role = role
    session.commit()
    return member
