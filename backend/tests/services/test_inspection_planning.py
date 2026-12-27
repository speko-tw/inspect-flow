"""Service behavior for inspection planning (IP-AC03--IP-AC11)."""

import uuid

import pytest
from sqlalchemy import func, select

from app.models import (
    AuditLog,
    InspectionResult,
    InspectionTask,
    ProjectInspectionItem,
    ProjectInspectionItemChange,
    ProjectInspectionPoint,
    ProjectMeasurementField,
    ProjectMember,
    ProjectTextStandard,
    ProjectZone,
    TaskInspectionItem,
    TaskRequirementSnapshot,
    TaskSnapshotMeasurementField,
    TaskSnapshotPoint,
    TaskSnapshotTextStandard,
)
from app.project_roles import ROLE_RANK
from app.services.inspection_planning_item_usage import (
    update_project_item_usage,
)
from app.services.inspection_planning_task_queries import (
    field_inspection_task_filters,
    get_inspection_task,
    inspection_task_list_filters,
)
from app.services.inspection_planning_tasks import (
    assign_inspection_task,
    complete_inspection_task,
    dispatch_inspection_task,
    rename_inspection_task,
    start_inspection_task,
    update_task_location,
)
from app.services.inspection_sheets_actions import (
    SheetActionError,
    cancel_sheet,
    delete_sheet,
    restore_sheet,
)
from app.services.permissions import EffectiveAccess
from app.services.planning_common import (
    PlanningError,
)
from app.services.project_lifecycle import LifecycleError
from app.services.project_zones import (
    create_project_zone,
    delete_project_zone,
    rename_project_zone,
)
from tests.db.conftest import create_root_user_with_company
from tests.fixed_roles import create_project, min_role_for


def _create_sheet_for_test(
    session,
    *,
    project_id,
    name,
    project_inspection_item_ids,
    zone_id=None,
    location_text=None,
    assignee_id=None,
    inspection_type="TEST",
):
    """既有有效服務斷言改由正式一單一表核心準備資料。"""
    from app.services.inspection_planning_open import create_sheets

    assert len(project_inspection_item_ids) == 1
    result, replay = create_sheets(
        session,
        project_id=project_id,
        idempotency_key=uuid.uuid4(),
        request={
            "mode": "DRAFT",
            "rows": [
                {
                    "name": name,
                    "inspection_type": inspection_type,
                    "system": {"name": "DEMO"},
                    "checklist_id": str(project_inspection_item_ids[0]),
                    "locations": [
                        {"zone_id": str(zone_id) if zone_id else None}
                    ],
                    "location_text": location_text,
                    "assignee_id": str(assignee_id) if assignee_id else None,
                }
            ],
        },
    )
    assert not replay
    return session.get(
        InspectionTask, uuid.UUID(result["items"][0]["sheet"]["id"])
    )


# 拆檔前這兩個名稱都掛在 ``app.services.inspection_planning`` 上；拆檔後
# 各模組各自匯入，替身要打到實際呼叫它們的每個模組才與原本等效。
_OPERATOR_MODULES = (
    "planning_common",
    "inspection_planning_tasks",
    "inspection_planning_task_queries",
)
_ACCESS_MODULES = (
    "planning_common",
    "inspection_planning_tasks",
    "inspection_planning_task_queries",
)


def _patch_operator(patcher, replacement):
    for module in _OPERATOR_MODULES:
        patcher.setattr(
            f"app.services.{module}.get_current_operator", replacement
        )


def _patch_access(patcher, replacement):
    for module in _ACCESS_MODULES:
        patcher.setattr(
            f"app.services.{module}.calculate_effective_access", replacement
        )


def _project(session, operator, suffix="A"):
    return create_project(
        session,
        project_code=f"PLAN-{suffix}",
        name="示範工程",
        client_name="示範業主",
        site_location="示範工地",
    )


def _grant(session, operator, project, *codes, user=None):
    """給成員涵蓋 ``codes`` 的最低固定角色（只升不降）。

    操作者可能是系統帳號，不能走正式的加入成員服務，所以直接建立成員列。
    """
    person = user or operator
    member = session.scalar(
        select(ProjectMember).where(
            ProjectMember.project_id == project.id,
            ProjectMember.user_id == person.id,
        )
    )
    wanted = min_role_for(codes)
    if member is None:
        member = ProjectMember(
            project_id=project.id,
            user_id=person.id,
            created_by=operator.id,
            updated_by=operator.id,
            role=wanted,
        )
        session.add(member)
    elif member.role is None or ROLE_RANK[wanted] > ROLE_RANK[member.role]:
        member.role = wanted
    session.flush()
    return member


def _add_member(session, operator, project, user):
    member = ProjectMember(
        project_id=project.id,
        user_id=user.id,
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(member)
    session.flush()
    return member


def _source_item(
    session,
    operator,
    project,
    title="項目 A",
    sequence=1,
    with_point=True,
):
    item = ProjectInspectionItem(
        project_id=project.id,
        sequence=sequence,
        title=title,
        instruction="檢查內容 A",
        source_template_name="示範範本",
        applied_at=operator.created_at,
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(item)
    session.flush()
    if with_point:
        # IP-R14：一般服務案例使用可建立 Task 的有效來源項目。
        session.add(
            ProjectInspectionPoint(
                project_inspection_item_id=item.id,
                sequence=1,
                title="檢查點",
                instruction="確認項目狀況",
                created_by=operator.id,
                updated_by=operator.id,
            )
        )
        session.flush()
    return item


def _planning_codes():
    return (
        "project_zone.manage",
        "inspection_task.manage",
        "inspection_task.create",
        "inspection_task.read",
        "inspection_task.assign",
        "inspection_task.dispatch",
        "inspection_task.delete",
        "inspection_task.cancel",
        "inspection_task.inspect",
        "project_inspection_item.edit",
    )


def _answer_task_not_applicable(session, task, operator):
    """以有效 NA 結果滿足完成驗證，避免測試繞過 CMV-R07。"""
    task_item = session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task.id)
    )
    assert task_item is not None
    snapshot = session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    assert snapshot is not None
    point = session.scalar(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id == snapshot.id
        )
    )
    assert point is not None
    existing = session.scalar(
        select(InspectionResult.id).where(
            InspectionResult.task_id == task.id,
            InspectionResult.source_point_id == point.source_point_id,
            InspectionResult.voided_at.is_(None),
        )
    )
    if existing is not None:
        return
    # 使用正式寫入服務，讓完成度與待重查旗標依 CMV-R15 一併維護。
    from app.services.inspection_results import write_result

    write_result(
        session,
        task.id,
        point.source_point_id,
        operator,
        {
            "outcome": "NA",
            "na_kind": "CANNOT_MEASURE",
            "na_reason": "測試資料不適用",
        },
    )


def test_unchanged_task_name_by_another_operator_changes_nothing(
    session, operator, monkeypatch
):
    """IP-R17：名稱未變時，不同操作者的空改名不改最後修改人也不寫稽核。"""
    project = _project(session, operator, "RENAMENOOP")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        project_id=project.id,
        name="原任務名稱",
        project_inspection_item_ids=[source.id],
    )
    other = create_root_user_with_company(session, "RENAMENOOP-OTHER")
    _grant(session, operator, project, "inspection_task.manage", user=other)
    pass
    session.flush()
    before_by = task.updated_by
    before_at = task.updated_at

    def audit_count() -> int:
        return session.scalar(
            select(func.count())
            .select_from(AuditLog)
            .where(
                AuditLog.entity_id == task.id,
                AuditLog.event_type == "inspection_task.renamed",
            )
        )

    with monkeypatch.context() as scoped:
        _patch_operator(scoped, lambda _: other)
        same = rename_inspection_task(session, task, name="  原任務名稱  ")
        assert same.name == "原任務名稱"
        assert same.updated_by == before_by
        assert same.updated_at == before_at
        assert audit_count() == 0

        changed = rename_inspection_task(session, task, name="新任務名稱")
        assert changed.updated_by == other.id
        assert audit_count() == 1


def test_project_zone_normalization_audit_and_referenced_delete(
    session, operator
):
    project = _project(session, operator, "ZONE")
    _grant(session, operator, project, *_planning_codes())
    zone_name = "  北側  "
    zone_args = {"project_id": project.id, "name": zone_name}
    zone = create_project_zone(session, **zone_args)
    assert zone.name == "北側"
    with pytest.raises(PlanningError) as conflict:
        create_project_zone(session, project_id=project.id, name="北側")
    assert conflict.value.code == "project_zone.name_conflict"

    rename_project_zone(session, zone, name="南側")
    item = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[item.id],
        zone_id=zone.id,
    )
    with pytest.raises(PlanningError) as in_use:
        delete_project_zone(session, zone)
    assert in_use.value.code == "project_zone.in_use"
    assert session.get(ProjectZone, zone.id) is zone
    assert task.zone_id == zone.id
    events = session.scalars(
        select(AuditLog).where(AuditLog.entity_id == zone.id)
    ).all()
    assert [event.event_type for event in events] == [
        "project_zone.created",
        "project_zone.updated",
    ]
    assert events[0].created_by == operator.id
    assert [event.project_id for event in events] == [project.id, project.id]
    assert events[0].after == {
        "project_id": str(project.id),
        "name": "北側",
        "floor": None,
        "kind": "ZONE",
    }
    assert events[1].before == {"name": "北側"}
    assert events[1].after == {"name": "南側"}


def test_zone_without_task_can_be_deleted(session, operator):
    project = _project(session, operator, "ZONEDEL")
    _grant(session, operator, project, "project_zone.manage")
    zone_name = "待刪分區"
    zone = create_project_zone(session, project_id=project.id, name=zone_name)
    delete_project_zone(session, zone)
    assert session.get(ProjectZone, zone.id) is None
    deleted = session.scalar(
        select(AuditLog).where(
            AuditLog.event_type == "project_zone.deleted",
            AuditLog.entity_id == zone.id,
        )
    )
    assert deleted is not None
    assert deleted.project_id == project.id


def test_task_actions_lock_lifecycle_before_task(
    session, operator, monkeypatch
):
    """Plan 鎖撤回後仍須先過生命週期，再鎖單並在鎖內轉換。"""
    from app.services import inspection_planning_locks as locks

    project = _project(session, operator, "LOCK-SHEET")
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        project_id=project.id,
        name="DEMO task",
        project_inspection_item_ids=[source.id],
    )
    actual_lifecycle, actual_rows = (
        locks.require_task_writable,
        locks.lock_rows,
    )
    trace = []

    def lifecycle(db, identity):
        trace.append("lifecycle")
        return actual_lifecycle(db, identity)

    def rows(db, model, identities, *, shared=False):
        trace.append("task")
        assert model is InspectionTask and list(identities) == [task.id]
        return actual_rows(db, model, [task.id], shared=shared)

    monkeypatch.setattr(locks, "require_task_writable", lifecycle)
    monkeypatch.setattr(locks, "lock_rows", rows)
    dispatch_inspection_task(session, task)
    assert task.status == "PENDING"
    assert trace == ["lifecycle", "task"]


def test_zone_name_uses_trim_casefold_and_length_boundary(session, operator):
    project = _project(session, operator, "ZONECASE")
    _grant(session, operator, project, "project_zone.manage")
    zone = create_project_zone(session, project_id=project.id, name="  North ")
    with pytest.raises(PlanningError) as duplicate:
        create_project_zone(session, project_id=project.id, name="north")
    assert duplicate.value.code == "project_zone.name_conflict"

    max_zone = create_project_zone(
        session, project_id=project.id, name="x" * 128
    )
    assert len(max_zone.name) == 128
    with pytest.raises(PlanningError) as too_long:
        create_project_zone(session, project_id=project.id, name="x" * 129)
    assert too_long.value.code == "project_zone.invalid_name"
    assert too_long.value.fields is None
    assert zone.name == "North"


def test_get_task_hides_drafts_from_inspectors(session, operator, monkeypatch):
    project = _project(session, operator, "READ")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    draft = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    reader = create_root_user_with_company(session, "READ001")
    reader.is_system = False
    with monkeypatch.context() as scoped:
        _patch_operator(scoped, lambda _: reader)
        _grant(
            session,
            operator,
            project,
            "inspection_task.inspect",
            user=reader,
        )
        visible_tasks = session.scalars(
            select(InspectionTask).where(
                *inspection_task_list_filters(session, project_id=project.id)
            )
        ).all()
        assert visible_tasks == []
        with pytest.raises(PlanningError) as hidden:
            get_inspection_task(session, task_id=draft.id)
        assert hidden.value.code == "inspection_task.not_found"
        _patch_operator(scoped, lambda _: operator)
        dispatch_inspection_task(session, draft)
        _patch_operator(scoped, lambda _: reader)
        visible_tasks = session.scalars(
            select(InspectionTask).where(
                *inspection_task_list_filters(session, project_id=project.id)
            )
        ).all()
        assert visible_tasks == [draft]
        assert get_inspection_task(session, task_id=draft.id) == draft


def test_plan_manage_and_assignee_must_be_project_members(session, operator):
    project = _project(session, operator, "ASSIGN")
    _grant(session, operator, project, *_planning_codes())
    assignee = create_root_user_with_company(session, "ASSIGN001")
    _grant(
        session,
        operator,
        project,
        "inspection_task.inspect",
        user=assignee,
    )
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    assign_inspection_task(session, task, assignee_id=assignee.id)
    assert task.assignee_id == assignee.id
    with pytest.raises(PlanningError) as invalid:
        assign_inspection_task(session, task, assignee_id=uuid.uuid4())
    assert invalid.value.code == "inspection_task.invalid_assignee"


def test_field_task_filters_use_central_permission_calculation(
    session, monkeypatch
):
    user_id = uuid.uuid4()
    allowed_project_id = uuid.uuid4()
    denied_project_id = uuid.uuid4()
    access = EffectiveAccess(
        is_active=True,
        is_admin=False,
        project_permissions=frozenset(),
        project_permissions_by_project={
            allowed_project_id: frozenset({"inspection_task.inspect"}),
            denied_project_id: frozenset({"inspection_task.read"}),
        },
    )
    calls = []

    def calculate_effective_access(
        session, *, user_id: uuid.UUID, project_id: uuid.UUID | None = None
    ):
        calls.append((user_id, project_id))
        return access

    _patch_access(monkeypatch, calculate_effective_access)

    filters = field_inspection_task_filters(
        session, user_id=user_id, is_admin=False, assigned_to_me=False
    )

    assert calls == [(user_id, None)]
    project_filter = filters[1]
    assert set(project_filter.right.value) == {allowed_project_id}

    denied_access = EffectiveAccess(
        is_active=True,
        is_admin=False,
        project_permissions=frozenset(),
        project_permissions_by_project={
            allowed_project_id: frozenset({"inspection_task.read"}),
        },
    )
    _patch_access(monkeypatch, lambda session, **kwargs: denied_access)
    with pytest.raises(PlanningError, match="authorization.forbidden"):
        field_inspection_task_filters(
            session,
            user_id=user_id,
            is_admin=False,
            assigned_to_me=False,
        )


def test_non_assignee_with_inspection_permission_can_start_task(
    session, operator, monkeypatch
):
    project = _project(session, operator, "NONASSIGNEE")
    _grant(session, operator, project, *_planning_codes())
    inspector = create_root_user_with_company(session, "INSPECT01")
    assignee = create_root_user_with_company(session, "ASSIGNED01")
    _grant(
        session,
        operator,
        project,
        "inspection_task.inspect",
        user=inspector,
    )
    _grant(
        session,
        operator,
        project,
        "inspection_task.inspect",
        user=assignee,
    )
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    assign_inspection_task(session, task, assignee_id=assignee.id)
    dispatch_inspection_task(session, task)

    _patch_operator(monkeypatch, lambda _: inspector)
    start_inspection_task(session, task)

    assert task.status == "IN_PROGRESS"
    assert task.assignee_id == assignee.id
    assert task.started_by == inspector.id
    assert task.started_at is not None
    assert task.started_by_snapshot == {
        "name_zh": inspector.name_zh,
        "source": "event_time",
    }


def test_snapshot_child_rows_copy_source_and_remain_immutable(
    session, operator
):
    project = _project(session, operator, "SNAPCHILD")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project, with_point=False)
    point = ProjectInspectionPoint(
        project_inspection_item_id=source.id,
        sequence=1,
        title="測點原名",
        instruction="測點原說明",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(point)
    session.flush()
    session.add_all(
        [
            ProjectMeasurementField(
                inspection_point_id=point.id,
                project_inspection_item_id=source.id,
                name=name,
                field_type="text",
                sort_order=sort_order,
                created_by=operator.id,
                updated_by=operator.id,
            )
            for sort_order, name in enumerate(("第一欄", "第二欄", "第三欄"))
        ]
    )
    session.flush()
    standard = ProjectTextStandard(
        inspection_point_id=point.id,
        project_inspection_item_id=source.id,
        text="文字標準原文",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(standard)
    session.flush()
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    task_item = session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task.id)
    )
    assert task_item is not None
    snapshot = session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item.id
        )
    )
    assert snapshot is not None
    snapshot_point = session.scalar(
        select(TaskSnapshotPoint).where(
            TaskSnapshotPoint.snapshot_id == snapshot.id
        )
    )
    assert snapshot_point is not None
    snapshot_text = session.scalar(
        select(TaskSnapshotTextStandard).where(
            TaskSnapshotTextStandard.point_id == snapshot_point.id
        )
    )
    assert snapshot_text is not None
    assert snapshot_point.title == "測點原名"
    assert snapshot_text.text == "文字標準原文"
    snapshot_fields = session.scalars(
        select(TaskSnapshotMeasurementField)
        .where(TaskSnapshotMeasurementField.point_id == snapshot_point.id)
        .order_by(TaskSnapshotMeasurementField.sort_order)
    ).all()
    assert [field.name for field in snapshot_fields] == [
        "第一欄",
        "第二欄",
        "第三欄",
    ]

    dispatch_inspection_task(session, task)
    point.title = "測點新名"
    standard.text = "文字標準新文"
    source.standard_revision = 2
    update_project_item_usage(
        session,
        item_id=source.id,
        before_data={"standard_revision": 1},
        reinspection_required=False,
    )
    assert snapshot_point.title == "測點原名"
    assert snapshot_text.text == "文字標準原文"


def test_task_snapshot_location_state_and_restore_audit(session, operator):
    project = _project(session, operator, "TASK")
    _grant(session, operator, project, *_planning_codes())
    zone_name = "第一區"
    zone = create_project_zone(session, project_id=project.id, name=zone_name)
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
        zone_id=zone.id,
        location_text="  樁號 10  ",
    )
    snapshot = session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == session.scalar(
                select(TaskInspectionItem.id).where(
                    TaskInspectionItem.task_id == task.id
                )
            )
        )
    )
    assert snapshot is not None
    assert snapshot.title == "項目 A"
    assert task.location_text == "樁號 10"

    update_task_location(
        session, task, zone_id=zone.id, location_text="樁號 11"
    )
    dispatch_inspection_task(session, task)
    assert task.status == "PENDING"
    start_inspection_task(session, task)
    assert task.status == "IN_PROGRESS"
    cancel_sheet(session, task.id, reason="天候因素")
    assert task.status == "CANCELLED"
    restore_sheet(session, task.id)
    assert task.status == "IN_PROGRESS"
    assert task.cancellation_reason is None
    events = session.scalars(
        select(AuditLog).where(AuditLog.entity_id == task.id)
    ).all()
    event_types = [event.event_type for event in events]
    assert "inspection_task.location_updated" in event_types
    assert "inspection_task.cancelled" in event_types
    assert "inspection_task.restored" in event_types
    for event in events:
        if event.event_type in {
            "inspection_task.location_updated",
            "inspection_task.restored",
        }:
            assert event.after["task_name"] == "示範任務"
    assert all(event.project_id == project.id for event in events)
    assert all(
        "project_id" not in (payload or {})
        for event in events
        for payload in (event.before, event.after)
    )


def test_task_creation_zone_requirement_depends_on_type(session, operator):
    project = _project(session, operator, "LOC")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
        location_text="補充位置",
    )
    assert task.zone_id is None
    assert task.location_text == "補充位置"

    create_project_zone(session, project_id=project.id, name="已有分區")
    with pytest.raises(PlanningError) as required:
        _create_sheet_for_test(
            session,
            name="示範任務",
            project_id=project.id,
            project_inspection_item_ids=[source.id],
            inspection_type="BUILD",
        )
    assert required.value.code == "inspection_task.zone_required"


def test_location_and_cancellation_guards_cover_terminal_and_archived_states(
    session, operator
):
    project = _project(session, operator, "LOCLOCK")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    completed = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
        location_text="  ",
    )
    assert completed.location_text is None
    with pytest.raises(SheetActionError) as draft_cancel:
        cancel_sheet(session, completed.id, reason="草稿不可取消")
    assert draft_cancel.value.code == "inspection_task.invalid_transition"
    with pytest.raises(SheetActionError) as empty_reason:
        cancel_sheet(session, completed.id, reason="   ")
    assert empty_reason.value.code == "inspection_task.invalid_transition"

    dispatch_inspection_task(session, completed)
    start_inspection_task(session, completed)
    _answer_task_not_applicable(session, completed, operator)
    complete_inspection_task(session, completed)
    with pytest.raises(PlanningError) as completed_location:
        update_task_location(
            session,
            completed,
            zone_id=None,
            location_text="完成後不可改",
        )
    assert completed_location.value.code == "inspection_task.location_locked"
    # SHT-R43：經理現在可作廢完成單；恢復仍是原本的完成狀態。
    _grant(session, operator, project, "inspection_task.void_completed")
    cancel_sheet(session, completed.id, reason="DEMO 完成後作廢")
    assert completed.status == "CANCELLED"
    assert completed.cancelled_from_status == "COMPLETED"
    restore_sheet(session, completed.id)
    assert completed.status == "COMPLETED"

    cancelled = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    dispatch_inspection_task(session, cancelled)
    cancel_sheet(session, cancelled.id, reason="取消驗證")
    with pytest.raises(PlanningError) as cancelled_location:
        update_task_location(
            session,
            cancelled,
            zone_id=None,
            location_text="取消後不可改",
        )
    assert cancelled_location.value.code == "inspection_task.location_locked"
    restore_sheet(session, cancelled.id)

    archived = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    project.lifecycle_state = "ARCHIVED"
    project.archived_at = project.created_at
    with pytest.raises(LifecycleError) as archived_location:
        update_task_location(
            session, archived, zone_id=None, location_text="封存後不可改"
        )
    assert archived_location.value.code == "project.archived"


def test_cross_project_zone_is_rejected(session, operator):
    project_a = _project(session, operator, "CROSSA")
    project_b = _project(session, operator, "CROSSB")
    _grant(session, operator, project_a, *_planning_codes())
    item = _source_item(session, operator, project_a)
    zone_b = ProjectZone(
        project_id=project_b.id,
        name="外部區",
        created_by=operator.id,
        updated_by=operator.id,
    )
    session.add(zone_b)
    session.flush()
    with pytest.raises(PlanningError) as invalid:
        _create_sheet_for_test(
            session,
            name="示範任務",
            project_id=project_a.id,
            project_inspection_item_ids=[item.id],
            zone_id=zone_b.id,
        )
    assert invalid.value.code == "field.invalid"
    assert invalid.value.fields == [
        {"path": "/rows/0/locations/0/zone_id", "code": "field.invalid"}
    ]


def test_completed_task_is_unchanged_by_checklist_changes(session, operator):
    project = _project(session, operator, "KD55")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    dispatch_inspection_task(session, task)
    start_inspection_task(session, task)
    _answer_task_not_applicable(session, task, operator)
    complete_inspection_task(session, task)
    assert task.started_by == operator.id
    assert task.completed_by == operator.id
    task_item = session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task.id)
    )
    assert task_item is not None
    assert task_item.item_status == "COMPLETED"

    source.title = "項目 A 修改"
    source.standard_revision = 2
    update_project_item_usage(
        session,
        item_id=source.id,
        before_data={"title": "項目 A", "instruction": "檢查內容 A"},
        reinspection_required=True,
    )
    assert task.status == "COMPLETED"
    assert task.completed_by == operator.id
    assert task_item.needs_reinspection is False


def test_cancelled_task_keeps_dispatched_snapshot_on_restore(
    session, operator
):
    project = _project(session, operator, "CANCELKD55")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    task_item = session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task.id)
    )
    assert task_item is not None
    original = session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item.id
        )
    )
    assert original is not None
    dispatch_inspection_task(session, task)
    cancel_sheet(session, task.id, reason="等待修訂標準")
    source.instruction = "取消期間的新標準"
    source.standard_revision = 2
    update_project_item_usage(
        session,
        item_id=source.id,
        before_data={"instruction": "檢查內容 A"},
        reinspection_required=True,
    )
    assert task.status == "CANCELLED"
    assert task_item.needs_reinspection is False
    assert original.is_current is True

    restore_sheet(session, task.id)
    snapshots = session.scalars(
        select(TaskRequirementSnapshot)
        .where(TaskRequirementSnapshot.task_inspection_item_id == task_item.id)
        .order_by(TaskRequirementSnapshot.revision)
    ).all()
    assert task.status == "PENDING"
    # SHT-R43：恢復只回原狀態，不把作廢期間的新來源套進已派快照。
    assert len(snapshots) == 1
    assert snapshots[0].is_current is True
    assert snapshots[0].instruction == "檢查內容 A"
    assert source.instruction == "取消期間的新標準"
    assert task_item.needs_reinspection is False


def test_cancelled_answered_item_keeps_history_on_restore(session, operator):
    project = _project(session, operator, "CANCELRESULT")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    task_item = session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task.id)
    )
    assert task_item is not None
    dispatch_inspection_task(session, task)
    start_inspection_task(session, task)
    _answer_task_not_applicable(session, task, operator)
    assert task_item.item_status == "COMPLETED"
    active_before = set(
        session.scalars(
            select(InspectionResult.id).where(
                InspectionResult.task_id == task.id,
                InspectionResult.voided_at.is_(None),
            )
        )
    )
    assert active_before
    cancel_sheet(session, task.id, reason="補充測試")
    source.instruction = "更新後的查核標準"
    source.standard_revision = 2
    update_project_item_usage(
        session,
        item_id=source.id,
        before_data={"instruction": "檢查內容 A"},
        reinspection_required=True,
    )
    assert task.status == "CANCELLED"
    assert task_item.needs_reinspection is False
    restore_sheet(session, task.id)
    assert task.status == "IN_PROGRESS"
    assert task_item.needs_reinspection is False
    # SHT-R43：恢復保留結果身分與有效狀態，不能趁恢復重設查核結果。
    assert (
        set(
            session.scalars(
                select(InspectionResult.id).where(
                    InspectionResult.task_id == task.id,
                    InspectionResult.voided_at.is_(None),
                )
            )
        )
        == active_before
    )


def test_no_reinspection_updates_snapshot_without_task_status_change(
    session, operator
):
    project = _project(session, operator, "TEXTFIX")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    dispatch_inspection_task(session, task)
    start_inspection_task(session, task)
    source.instruction = "更新內容"
    source.standard_revision = 2
    update_project_item_usage(
        session,
        item_id=source.id,
        before_data={"title": "項目 A", "instruction": "檢查內容 A"},
        reinspection_required=False,
    )
    assert task.status == "IN_PROGRESS"
    task_item = session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task.id)
    )
    assert task_item is not None
    assert task_item.needs_reinspection is False
    snapshots = session.scalars(
        select(TaskRequirementSnapshot)
        .where(TaskRequirementSnapshot.task_inspection_item_id == task_item.id)
        .order_by(TaskRequirementSnapshot.revision)
    ).all()
    assert len(snapshots) == 2
    assert snapshots[0].is_current is False
    assert snapshots[0].superseded_reason == "TEXT_CORRECTED"
    assert snapshots[1].is_current is True
    assert snapshots[1].instruction == "更新內容"


def test_draft_kd55_replaces_snapshot_without_retaining_history(
    session, operator
):
    project = _project(session, operator, "DRAFTFIX")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    task_item = session.scalar(
        select(TaskInspectionItem).where(TaskInspectionItem.task_id == task.id)
    )
    assert task_item is not None
    source.title = "草稿新項目"
    source.standard_revision = 2
    update_project_item_usage(
        session,
        item_id=source.id,
        before_data={"title": "項目 A", "instruction": "檢查內容 A"},
        reinspection_required=True,
    )
    snapshots = session.scalars(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id == task_item.id
        )
    ).all()
    assert len(snapshots) == 1
    assert snapshots[0].is_current is True
    assert snapshots[0].title == "草稿新項目"
    assert task.status == "DRAFT"
    assert task_item.needs_reinspection is False


def test_archived_project_locks_task_actions_until_restored(session, operator):
    project = _project(session, operator, "ARCHIVE")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    dispatch_inspection_task(session, task)
    project.lifecycle_state = "ARCHIVED"
    project.archived_at = project.created_at
    with pytest.raises(LifecycleError) as locked:
        dispatch_inspection_task(session, task)
    assert locked.value.code == "project.archived"
    assert task.status == "PENDING"
    project.lifecycle_state = "ACTIVE"
    project.archived_at = None
    start_inspection_task(session, task)
    assert task.status == "IN_PROGRESS"


def test_draft_task_hard_delete_is_audited(session, operator):
    project = _project(session, operator, "DELETE")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    task_id = task.id
    delete_sheet(session, task.id)
    assert session.get(InspectionTask, task_id) is None
    event = session.scalar(
        select(AuditLog).where(
            AuditLog.entity_id == task_id,
            AuditLog.event_type == "inspection_task.deleted",
        )
    )
    assert event is not None
    assert event.project_id == project.id
    assert event.before["task_name"] == "示範任務"


def test_new_draft_does_not_mutate_existing_cancelled_task(session, operator):
    project = _project(session, operator, "CANCELPLAN")
    _grant(session, operator, project, *_planning_codes())
    source = _source_item(session, operator, project)
    task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    dispatch_inspection_task(session, task)
    cancel_sheet(session, task.id, reason="結束當前批次")
    assert task.status == "CANCELLED"

    _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[source.id],
    )
    assert task.status == "CANCELLED"
    assert (
        session.scalar(select(func.count()).select_from(InspectionTask)) == 2
    )


def test_item_change_locks_and_refreshes_only_its_open_tasks(
    session, operator, monkeypatch
):
    project = _project(session, operator, "MULTIPLAN")
    _grant(session, operator, project, *_planning_codes())
    shared = _source_item(session, operator, project, title="共用項次")
    unrelated = _source_item(
        session, operator, project, title="不相關項次", sequence=2
    )
    first_task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[shared.id],
    )
    second_task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[shared.id],
    )
    completed_task = _create_sheet_for_test(
        session,
        name="示範已完成任務",
        project_id=project.id,
        project_inspection_item_ids=[shared.id],
    )
    unrelated_task = _create_sheet_for_test(
        session,
        name="示範任務",
        project_id=project.id,
        project_inspection_item_ids=[unrelated.id],
    )
    for task in (first_task, second_task, completed_task, unrelated_task):
        dispatch_inspection_task(session, task)
    start_inspection_task(session, second_task)
    _answer_task_not_applicable(session, second_task, operator)
    start_inspection_task(session, completed_task)
    _answer_task_not_applicable(session, completed_task, operator)
    complete_inspection_task(session, completed_task)

    completed_link = session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == completed_task.id
        )
    )
    assert completed_link is not None
    completed_snapshots = session.scalars(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == completed_link.id
        )
    ).all()
    completed_snapshot_state = [
        (
            s.id,
            s.revision,
            s.is_current,
            s.instruction,
            s.source_standard_revision,
        )
        for s in completed_snapshots
    ]
    completed_result_state = [
        (
            r.id,
            r.outcome,
            r.voided_at,
            r.comment,
            r.na_reason,
            r.filled_by_snapshot,
            r.judged_by_snapshot,
        )
        for r in session.scalars(
            select(InspectionResult).where(
                InspectionResult.task_id == completed_task.id
            )
        ).all()
    ]
    completed_metadata = {
        column.name: getattr(completed_task, column.name)
        for column in InspectionTask.__table__.columns
    }

    shared_links = session.scalars(
        select(TaskInspectionItem).where(
            TaskInspectionItem.project_inspection_item_id == shared.id
        )
    ).all()
    open_link_ids = {
        link.id
        for link in shared_links
        if link.task_id in {first_task.id, second_task.id}
    }
    shared_link_ids = {link.id for link in shared_links}
    old_snapshot_ids = set(
        session.scalars(
            select(TaskRequirementSnapshot.id).where(
                TaskRequirementSnapshot.task_inspection_item_id.in_(
                    open_link_ids
                )
            )
        ).all()
    )
    unrelated_link = session.scalar(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id == unrelated_task.id
        )
    )
    assert unrelated_link is not None
    unrelated_snapshot = session.scalar(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id
            == unrelated_link.id,
            TaskRequirementSnapshot.is_current.is_(True),
        )
    )
    assert unrelated_snapshot is not None
    unrelated_snapshot_state = (
        unrelated_snapshot.id,
        unrelated_snapshot.revision,
        unrelated_snapshot.instruction,
        unrelated_snapshot.source_standard_revision,
    )

    shared.instruction = "跨計畫更新後的標準"
    shared.standard_revision = 2
    from app.services import lock_rows as row_locks

    locked_task_ids = []
    actual_lock = row_locks.lock_rows

    def record_task_locks(db, model, identities, *, shared=False):
        identities = list(identities)
        if model is InspectionTask:
            locked_task_ids.append(sorted(identities))
        return actual_lock(db, model, identities, shared=shared)

    monkeypatch.setattr(row_locks, "lock_rows", record_task_locks)
    update_project_item_usage(
        session,
        item_id=shared.id,
        before_data={"instruction": "檢查內容 A"},
        reinspection_required=True,
    )

    assert locked_task_ids == [
        sorted([first_task.id, second_task.id, completed_task.id])
    ]

    refreshed = session.scalars(
        select(TaskRequirementSnapshot).where(
            TaskRequirementSnapshot.task_inspection_item_id.in_(
                shared_link_ids
            )
        )
    ).all()
    open_refreshed = [
        snapshot
        for snapshot in refreshed
        if snapshot.task_inspection_item_id in open_link_ids
    ]
    assert len(open_refreshed) == 4
    current = [snapshot for snapshot in open_refreshed if snapshot.is_current]
    assert len(current) == 2
    assert {
        (snapshot.instruction, snapshot.source_standard_revision)
        for snapshot in current
    } == {("跨計畫更新後的標準", 2)}
    assert old_snapshot_ids <= {
        snapshot.id for snapshot in open_refreshed if not snapshot.is_current
    }
    session.flush()
    session.expire_all()
    completed_task = session.get(InspectionTask, completed_task.id)
    assert completed_task is not None
    assert [
        (
            s.id,
            s.revision,
            s.is_current,
            s.instruction,
            s.source_standard_revision,
        )
        for s in session.scalars(
            select(TaskRequirementSnapshot).where(
                TaskRequirementSnapshot.task_inspection_item_id
                == completed_link.id
            )
        ).all()
    ] == completed_snapshot_state
    assert [
        (
            r.id,
            r.outcome,
            r.voided_at,
            r.comment,
            r.na_reason,
            r.filled_by_snapshot,
            r.judged_by_snapshot,
        )
        for r in session.scalars(
            select(InspectionResult).where(
                InspectionResult.task_id == completed_task.id
            )
        ).all()
    ] == completed_result_state
    assert {
        column.name: getattr(completed_task, column.name)
        for column in InspectionTask.__table__.columns
    } == completed_metadata
    open_links = session.scalars(
        select(TaskInspectionItem).where(
            TaskInspectionItem.task_id.in_([first_task.id, second_task.id])
        )
    ).all()
    assert len(open_links) == 2
    assert all(link.needs_reinspection is False for link in open_links)
    assert first_task.status == "PENDING"
    assert second_task.status == "IN_PROGRESS"
    assert (
        unrelated_task.status,
        unrelated_snapshot.id,
        unrelated_snapshot.revision,
        unrelated_snapshot.instruction,
        unrelated_snapshot.source_standard_revision,
    ) == ("PENDING", *unrelated_snapshot_state)
    assert unrelated_snapshot.is_current is True
    change_count = session.scalar(
        select(func.count())
        .select_from(ProjectInspectionItemChange)
        .where(
            ProjectInspectionItemChange.project_inspection_item_id == shared.id
        )
    )
    assert change_count == 1
    audit_events = session.scalars(
        select(AuditLog).where(
            AuditLog.entity_id == shared.id,
            AuditLog.event_type == "project_inspection_item.updated",
        )
    ).all()
    assert len(audit_events) == 1
    assert audit_events[0].after["instruction"] == "跨計畫更新後的標準"
    assert audit_events[0].after["reinspection_required"] is True
