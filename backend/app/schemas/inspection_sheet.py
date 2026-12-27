"""查驗單（inspection-sheet，SHT）的 API 契約模型與端點登記表。

只定義線上傳輸的形狀，不含路由、服務層與資料庫：每個端點的查詢、
請求與回應（SHT「API 契約」一節的端點總表，共 53 列、54 個操作）。
後端實作任務（T6～T14）把這些模型掛上路由；前端的型別、驗證與
client 由 `tests/contract/test_sheet_contract.py` 從這裡產生，並與
`frontend/src/sheets/fixtures/` 共用的 JSON 範例互相驗證。

設計取向：

- 所有模型 `extra="forbid"`；回應欄位原則上必填（可空者明寫
  `| None`）。少數新增相容欄位個別標示選填，共用範例仍須完整覆蓋。
- 型別只放傳輸層可判斷的限制（型別、列舉、長度、筆數、Decimal 精度）；
  需要查資料庫才知道的規則（位置是否停用、檢查表是否有項目、重名等）
  由服務層以規格列出的錯誤碼回報，不在這裡重複。
- 時間為 UTC 秒精度加 `Z`（API-R09）、日期為 `YYYY-MM-DD`、數量為
  十進位字串（SHT-R07），三者在輸入端拒絕數字與其他格式。
"""

import re
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum
from typing import Annotated, Any, ClassVar, Literal
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    PlainSerializer,
    RootModel,
    StrictBool,
    StrictInt,
    StringConstraints,
    WithJsonSchema,
)

from app.api.time_format import UTC_TIMESTAMP_PATTERN, format_utc

# --------------------------------------------------------------------
# 傳輸層基本型別
# --------------------------------------------------------------------

_DATE_PATTERN = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_QTY_IN_PATTERN = re.compile(r"^\d{1,9}(\.\d{1,3})?$")
_QTY_OUT_PATTERN = re.compile(r"^(0|[1-9]\d*)(\.\d*[1-9])?$")
_CODE_PATTERN = r"^[A-Za-z0-9_-]{1,16}$"


def _text_matching(
    pattern: re.Pattern[str] | None, python_type: type | None = None
):
    """前置驗證：JSON 輸入只收字串且符合格式，不收數字與布林。

    伺服器端以 Python 物件（UUID、date、datetime、Decimal）組出回應時，
    `python_type` 的實例直接放行。
    """

    def check(value: object) -> object:
        if python_type is not None and type(value) is python_type:
            return value
        if not isinstance(value, str):
            raise ValueError("must be a JSON string")
        if pattern is not None and not pattern.match(value):
            raise ValueError("unexpected text format")
        return value

    return check


def _decimal_text(value: Decimal) -> str:
    """輸出十進位字串並去除多餘尾零（SHT-R106）。"""
    return format(value.normalize(), "f")


Uuid = Annotated[
    UUID,
    BeforeValidator(_text_matching(None, UUID)),
    WithJsonSchema({"type": "string", "format": "uuid"}),
]
WireDate = Annotated[
    date,
    BeforeValidator(_text_matching(_DATE_PATTERN, date)),
    WithJsonSchema({"type": "string", "format": "date"}),
]
WireUtc = Annotated[
    datetime,
    BeforeValidator(_text_matching(UTC_TIMESTAMP_PATTERN, datetime)),
    # 伺服端組出的時間一律輸出 UTC、秒精度、`Z` 結尾（API-R09、KD-14）。
    PlainSerializer(format_utc, return_type=str),
    WithJsonSchema({"type": "string", "format": "utc"}),
]
# 請求端的數量：大於 0、整數最多 9 位、小數最多 3 位（SHT-R07）。
QtyIn = Annotated[
    Decimal,
    BeforeValidator(_text_matching(_QTY_IN_PATTERN, Decimal)),
    Field(gt=0),
    WithJsonSchema({"type": "string", "format": "decimal"}),
]
# 回應端的數量與合計：十進位字串、不帶多餘尾零。
QtyOut = Annotated[
    Decimal,
    BeforeValidator(_text_matching(_QTY_OUT_PATTERN, Decimal)),
    PlainSerializer(_decimal_text, return_type=str),
    WithJsonSchema({"type": "string", "format": "decimal"}),
]


def _trimmed(min_length: int, max_length: int):
    """Trim 後長度受限的字串型別（空字串在 min_length=1 時視為缺值）。"""
    return StringConstraints(
        strip_whitespace=True, min_length=min_length, max_length=max_length
    )


Name128 = Annotated[str, _trimmed(1, 128)]
Name64 = Annotated[str, _trimmed(1, 64)]
Str16 = Annotated[str, _trimmed(1, 16)]
Str32 = Annotated[str, _trimmed(0, 32)]
Str64 = Annotated[str, _trimmed(0, 64)]
Str128 = Annotated[str, _trimmed(0, 128)]
Str200 = Annotated[str, _trimmed(0, 200)]
Str256 = Annotated[str, _trimmed(0, 256)]
Str400 = Annotated[str, _trimmed(0, 400)]
Req200 = Annotated[str, _trimmed(1, 200)]
Req1000 = Annotated[str, _trimmed(1, 1000)]
Cursor = Annotated[str, Field(max_length=512)]
SystemCode = Annotated[
    str, StringConstraints(strip_whitespace=True, pattern=_CODE_PATTERN)
]


class Wire(BaseModel):
    """所有契約模型的基底：拒絕多餘欄位。"""

    model_config = ConfigDict(extra="forbid")


# --------------------------------------------------------------------
# 代碼列舉（SHT「代碼列舉」）
# --------------------------------------------------------------------


class InspectionType(StrEnum):
    """查驗類型，建立後不可改。"""

    INTAKE = "INTAKE"
    BUILD = "BUILD"
    TEST = "TEST"


class Phase(StrEnum):
    """時機，只記錄與列印。"""

    BEFORE = "BEFORE"
    DURING = "DURING"
    AFTER = "AFTER"


class SheetStatus(StrEnum):
    """查驗單狀態。"""

    DRAFT = "DRAFT"
    PENDING = "PENDING"
    IN_PROGRESS = "IN_PROGRESS"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"


class Outcome(StrEnum):
    """判定。"""

    PASS = "PASS"
    FAIL = "FAIL"
    NA = "NA"


class Severity(StrEnum):
    """不符合的嚴重度。"""

    MINOR = "MINOR"
    MODERATE = "MODERATE"
    SEVERE = "SEVERE"


class NaKind(StrEnum):
    """不適用種類。"""

    NONE = "NONE"
    CANNOT_MEASURE = "CANNOT_MEASURE"


class ZoneKind(StrEnum):
    """位置種類，`WHOLE` 為內建的跨區／整棟。"""

    ZONE = "ZONE"
    WHOLE = "WHOLE"


class FieldType(StrEnum):
    """實測欄型別（API 上的值，`datetime` 於儲存時為 text 加 DATETIME）。"""

    TEXT = "text"
    NUMBER = "number"
    DATETIME = "datetime"


class TimeRole(StrEnum):
    """日期時間實測欄的起訖角色。"""

    START = "START"
    END = "END"


class FollowUpState(StrEnum):
    """改善紀錄的狀態（只增不改）。"""

    IMPROVING = "IMPROVING"
    IMPROVED = "IMPROVED"


class DeficiencyState(StrEnum):
    """缺失狀態；`OPEN` 是尚無改善紀錄。"""

    OPEN = "OPEN"
    IMPROVING = "IMPROVING"
    IMPROVED = "IMPROVED"


class Method(StrEnum):
    """處置方式，是否符合類型由服務層驗證。"""

    RETURN = "RETURN"
    EXCHANGE = "EXCHANGE"
    RECHECK = "RECHECK"
    REPAIR = "REPAIR"
    REWORK = "REWORK"
    RETEST = "RETEST"
    OTHER = "OTHER"


class DeficiencyOrigin(StrEnum):
    """缺失來源，不對外顯示。"""

    AUTO = "AUTO"
    MANUAL = "MANUAL"


class SheetAction(StrEnum):
    """`allowed_actions` 的值，只供顯示（SHT-R56）。"""

    EDIT = "edit"
    DISPATCH = "dispatch"
    ASSIGN = "assign"
    START = "start"
    FILL = "fill"
    COMPLETE = "complete"
    CANCEL = "cancel"
    RESTORE = "restore"
    DELETE = "delete"
    CORRECT_BASICS = "correct_basics"
    MAKE_REPORT = "make_report"


class ReportState(StrEnum):
    """`report_refs` 內的報告狀態。

    只含未取消、未被取代者（RPT-R42 的 `report_refs_for_tasks`），所以
    沒有 `SUPERSEDED` 與 `CANCELLED`。
    """

    DRAFT = "DRAFT"
    GENERATING = "GENERATING"
    PENDING_ISSUE = "PENDING_ISSUE"
    ISSUED = "ISSUED"


class DeficiencyAction(StrEnum):
    """缺失上可做的動作，只供顯示（SHT-R56）。"""

    REGISTER_IMPROVING = "register_improving"
    REGISTER_IMPROVED = "register_improved"
    ADD_PLACE = "add_place"


class OpenMode(StrEnum):
    """開單模式。"""

    DRAFT = "DRAFT"
    DISPATCH = "DISPATCH"


class SystemSource(StrEnum):
    """系統選單的來源。"""

    LIBRARY = "LIBRARY"
    PROJECT = "PROJECT"
    BOTH = "BOTH"


class ListView(StrEnum):
    """清單的狀態晶片。"""

    ALL = "ALL"
    DRAFT = "DRAFT"
    PENDING = "PENDING"
    IN_PROGRESS = "IN_PROGRESS"
    DEFICIENCY_OPEN = "DEFICIENCY_OPEN"
    OVERDUE = "OVERDUE"
    COMPLETED = "COMPLETED"
    COMPLETED_CLEAN = "COMPLETED_CLEAN"
    VOIDED = "VOIDED"


class ListSort(StrEnum):
    """清單排序。"""

    DEFAULT = "DEFAULT"
    BY_SYSTEM = "BY_SYSTEM"


class InReport(StrEnum):
    """是否已收進報告；不帶參數＝不限。"""

    NONE = "NONE"
    ANY = "ANY"


class FieldView(StrEnum):
    """我的查驗單的狀態晶片。"""

    WAITING = "WAITING"
    INCOMPLETE = "INCOMPLETE"
    DONE = "DONE"


class ChecklistSort(StrEnum):
    """檢查表清單排序；`RECENT` 供開單自動帶入。"""

    DEFAULT = "DEFAULT"
    RECENT = "RECENT"


class ChecklistInclude(StrEnum):
    """檢查表清單的附帶內容。"""

    POINTS = "points"


class ChangeKind(StrEnum):
    """預覽檢查表改動時，單一檢查項目的變動類別。"""

    TEXT_ONLY = "TEXT_ONLY"
    STANDARD = "STANDARD"
    STRUCTURAL = "STRUCTURAL"
    REMOVED = "REMOVED"
    ADDED = "ADDED"


class UndoBlockReason(StrEnum):
    """整批復原被擋下的單別原因。"""

    STARTED = "STARTED"
    HAS_RECORD = "HAS_RECORD"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    MISSING = "MISSING"


class ProblemKind(StrEnum):
    """完成前預檢列出的問題種類。"""

    RESULT_MISSING = "result_missing"
    RESULT_INVALID = "result_invalid"
    RESULT_INCOMPLETE = "result_incomplete"
    PHOTOS_INSUFFICIENT = "photos_insufficient"
    DRAFT_PENDING = "draft_pending"
    NEEDS_REFILL = "needs_refill"
    END_BEFORE_START = "end_before_start"


class CaptureSource(StrEnum):
    """照片來源，拍照與相簿兩個入口都要保留。"""

    CAMERA = "camera"
    LIBRARY = "library"


class AssigneeNone(StrEnum):
    """篩選「還沒派人」的特殊值。"""

    NONE = "NONE"


class NextStepCode(StrEnum):
    """概況的下一步代碼，依序即優先序（ADM-R89；`create_plan` 已撤回）。"""

    ADD_MEMBERS = "add_members"
    ADD_INSPECTION_ITEMS = "add_inspection_items"
    CREATE_TASKS = "create_tasks"
    DISPATCH_DRAFT_TASKS = "dispatch_draft_tasks"
    COMPLETE_REINSPECTION = "complete_reinspection"
    CREATE_REPORT = "create_report"


class LayerCorner(StrEnum):
    """照片標示圖層的角落。"""

    BOTTOM_LEFT = "bottom_left"
    BOTTOM_RIGHT = "bottom_right"
    TOP_LEFT = "top_left"
    TOP_RIGHT = "top_right"


class LayerSize(StrEnum):
    """照片標示圖層的大小。"""

    SMALL = "small"
    MEDIUM = "medium"
    LARGE = "large"


class LayerStyle(StrEnum):
    """照片標示圖層的樣式。"""

    DARK = "dark"
    OUTLINE = "outline"
    PAPER = "paper"


class RenderState(StrEnum):
    """照片標示實際合成的狀態。"""

    APPLIED = "applied"
    FALLBACK_SMALL = "fallback_small"
    OMITTED_TOO_SMALL = "omitted_too_small"
    DISABLED = "disabled"


class IntakeNote(StrEnum):
    """進貨統計的固定說明代碼。"""

    NOT_INVENTORY = "NOT_INVENTORY"


# 這個契約會回的錯誤碼（`error.code`）與欄位錯誤碼，含沿用的通用碼。
# 只列碼，不放對照表，原因見 API-AC10c。
ERROR_CODES: tuple[str, ...] = (
    "inspection_task.system_code_conflict",
    "inspection_task.batch_too_large",
    "inspection_task.idempotency_conflict",
    "inspection_task.open_request_undone",
    "inspection_task.invalid_zone",
    "inspection_task.zone_required",
    "inspection_task.invalid_assignee",
    "inspection_task.invalid_project_item",
    "project_inspection_item.inactive",
    "inspection_task.invalid_batch",
    "inspection_task.qty_invalid",
    "inspection_task.field_not_allowed",
    "inspection_task.invalid_transition",
    "inspection_task.undo_blocked",
    "inspection_task.version_conflict",
    "inspection_task.in_issued_report",
    "inspection_task.has_record",
    "inspection_task.correction_unchanged",
    "inspection_task.items_incomplete",
    "inspection_batch.name_conflict",
    "inspection_batch.in_use",
    "project_zone.name_conflict",
    "project_zone.protected",
    "project_zone.in_use",
    "inspection_result.task_locked",
    "inspection_result.revision_conflict",
    "inspection_result.bulk_conflict",
    "inspection_result.end_before_start",
    "result_draft.version_conflict",
    "result_draft.empty",
    "deficiency.photo_required",
    "deficiency.method_not_allowed",
    "deficiency.idempotency_conflict",
    "project_inspection_item.time_role_duplicate",
    "project_inspection_item.apply_choice_required",
    "project_inspection_item.reinspection_choice_required",
    "project_inspection_item.preview_stale",
    "project_inspection_item.changed",
    "project_inspection_item.in_use",
    "template_system.code_conflict",
    "request.validation_failed",
    "field.required",
    "field.invalid",
    "field.too_long",
    "resource.not_found",
    "server.busy",
)

# --------------------------------------------------------------------
# 共用物件
# --------------------------------------------------------------------


class PersonRef(Wire):
    """人員摘要。"""

    id: Uuid
    name_zh: str


class FieldPersonRef(Wire):
    """現場顯示用開始者快照，只含姓名及是否本人（FUI-R04）。"""

    name_zh: str
    is_me: StrictBool


class FieldAssigneeRef(FieldPersonRef):
    """建議人提醒沿用啟用狀態，不以建議人取代實際開始者。"""

    is_active: StrictBool


class Identity(Wire):
    """寫入當下的身分快照（CMV-R22），不回查目前帳號。"""

    name_zh: str | None
    company_name: str | None
    department: str | None
    is_external_collaborator: StrictBool


class LegacyRecordedBy(Wire):
    """舊現場頁過渡欄位；T40 移除後端相容輸出。"""

    name_zh: str | None
    is_me: StrictBool


class LegacyItemSummary(Wire):
    """舊內業頁過渡欄位：單的檢查表摘要。T40 隨舊頁移除。"""

    first_title: str | None
    count: StrictInt


class LegacyTaskItem(Wire):
    """舊內業頁過渡欄位：單上的檢查表快照（舊稱查核項目）。T40 移除。"""

    id: Uuid
    status: str
    needs_reinspection: StrictBool
    snapshots: list[dict[str, Any]]
    current_snapshot: dict[str, Any] | None


class LegacyLocation(Wire):
    """舊現場頁過渡欄位：位置摘要。T40 移除。"""

    zone_name: str | None
    location_text: str | None


class LegacyFieldItemSummary(Wire):
    """舊現場頁過渡欄位：檢查表摘要。T40 移除。"""

    first_title: str | None
    item_count: StrictInt


class LegacyFieldPerson(Wire):
    """舊現場頁過渡欄位：完成者（姓名與是否本人）。T40 移除。"""

    name_zh: str | None
    is_me: StrictBool
    name_source: str | None = None


class LegacyTaskStatus(StrEnum):
    """舊清單的狀態篩選值；對應新的 `view`。T40 移除。"""

    DRAFT = "DRAFT"
    PENDING = "PENDING"
    IN_PROGRESS = "IN_PROGRESS"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"


class SystemRef(Wire):
    """單上的系統（代碼加名稱的快照，SHT-R05）。"""

    code: str | None
    name: str


class SystemInput(Wire):
    """請求端的系統：可為清單外的新名稱，得一併填代碼。"""

    name: Name64
    code: SystemCode | None = None


class BatchRef(Wire):
    """批次標籤的引用。"""

    id: Uuid
    name: str


class ChecklistRef(Wire):
    """單所屬檢查表的引用。"""

    id: Uuid
    title: str


class ZoneRef(Wire):
    """單所在位置的引用。"""

    id: Uuid
    name: str
    kind: ZoneKind
    floor: str | None
    is_active: StrictBool


class ReportRef(Wire):
    """已收進的報告（`report_refs_for_tasks` 的輸出形狀）。"""

    id: Uuid
    number: str
    state: ReportState


class IntakeInfo(Wire):
    """進料單專用欄位（只在 INTAKE 非空）。"""

    arrival_date: WireDate | None
    delivery_no: str | None
    storage_location: str | None
    received_qty: QtyOut | None
    received_qty_unit: str | None


class TestingInfo(Wire):
    """測試單專用欄位（只在 TEST 非空）。"""

    medium: str | None
    test_pressure: str | None


class CancelledInfo(Wire):
    """作廢資訊（`CANCELLED` 才非空）。"""

    reason: str
    from_status: SheetStatus
    at: WireUtc
    by: PersonRef


class Progress(Wire):
    """生效結果計的進度；畫面的 n/m 一律用 `complete_count`。"""

    point_count: StrictInt
    judged_count: StrictInt
    complete_count: StrictInt
    # 暫存項數：查閱人員看不到暫存草稿，回 null（SHT-R58）。
    draft_count: StrictInt | None
    fail_count: StrictInt
    na_count: StrictInt


class DeficiencySummary(Wire):
    """缺失張數摘要。"""

    total: StrictInt
    open: StrictInt


class OverdueInfo(Wire):
    """逾期判定，唯一來源是 `overdue_sheets` 服務。"""

    is_overdue: StrictBool
    days: StrictInt


class Sheet(Wire):
    """單摘要：清單、詳情與開單回應共用。"""

    id: Uuid
    project_id: Uuid
    name: str
    inspection_type: InspectionType
    system: SystemRef
    phase: Phase | None
    due_date: WireDate | None
    batch: BatchRef | None
    checklist: ChecklistRef
    zone: ZoneRef | None
    location_text: str | None
    intake: IntakeInfo | None
    test: TestingInfo | None
    status: SheetStatus
    assignee: PersonRef | None
    # 動作回應也能顯示真正開始者；詳情保留原有必填可空契約。
    started_by_user: PersonRef | None = None
    dispatched_at: WireUtc | None
    started_at: WireUtc | None
    completed_at: WireUtc | None
    inspection_date: WireDate | None
    cancelled: CancelledInfo | None
    progress: Progress
    deficiency: DeficiencySummary
    # 去重後的照片總數：含總覽照、不含已刪除與失效，一張照片涵蓋多項
    # 只算一張；單頁與現場頁的「照片（N）」都用它。
    photo_count: StrictInt
    has_record: StrictBool
    overdue: OverdueInfo
    report_refs: list[ReportRef]
    allowed_actions: list[SheetAction]
    creation_group_id: Uuid
    row_version: StrictInt
    created_at: WireUtc
    # ---- 舊內業頁過渡欄位（#1347 的做法）：主線舊進度頁與任務頁仍讀。
    # 移除條件：舊內業頁（admin/progress、admin/planning）移除後（T40），
    # 一併刪除這些欄位、後端輸出與測試；登記於暫存程式移除清單。
    item_summary: LegacyItemSummary | None = None
    items: list[LegacyTaskItem] | None = None
    inspection_level: str | None = None
    assignee_id: Uuid | None = None
    zone_id: Uuid | None = None
    cancellation_reason: str | None = None
    cancelled_from: str | None = None
    started_by: Uuid | None = None
    completed_by: Uuid | None = None
    completed_by_user: PersonRef | None = None
    has_defects: StrictBool | None = None
    defect_count: StrictInt | None = None
    improved_count: StrictInt | None = None
    updated_at: WireUtc | None = None


class SheetList(Wire):
    """一組單（批次派出的回應）。"""

    items: list[Sheet]


class SheetPage(Wire):
    """cursor 分頁的單清單。"""

    items: list[Sheet]
    next_cursor: str | None


class PageQuery(Wire):
    """cursor 分頁參數（API-R08）：limit 預設 50、最大 100。"""

    limit: Annotated[int, Field(ge=1, le=100)] = 50
    cursor: Cursor | None = None


# --------------------------------------------------------------------
# 位置、批次、系統（端點 1～10）
# --------------------------------------------------------------------


class ZoneListQuery(Wire):
    """位置清單查詢。"""

    include_inactive: bool = False


class ZoneItem(Wire):
    """位置清單的一筆，`WHOLE` 排第一。"""

    id: Uuid
    name: str
    floor: str | None
    kind: ZoneKind
    is_active: StrictBool
    sheet_count: StrictInt


class ZoneList(Wire):
    """位置清單（不分頁）。"""

    items: list[ZoneItem]


class ZoneCreate(Wire):
    """新增一個位置；樓層不從名稱推測。"""

    name: Name128
    floor: Str32 | None = None


class ZoneBatchCreate(Wire):
    """一次貼上多個位置，全有全無（1～100 列）。"""

    rows: Annotated[list[ZoneCreate], Field(min_length=1, max_length=100)]


class ZonePatch(Wire):
    """改名、樓層、停用或恢復；`WHOLE` 不可改名或停用。"""

    name: Name128 | None = None
    floor: Str32 | None = None
    is_active: StrictBool | None = None


class BatchItem(Wire):
    """批次清單的一筆。"""

    id: Uuid
    name: str
    sheet_count: StrictInt


class BatchList(Wire):
    """批次清單（不分頁）。"""

    items: list[BatchItem]


class BatchWrite(Wire):
    """新增或改名批次；同專案名稱不重複（trim、casefold）。"""

    name: Name64


class SystemOption(Wire):
    """系統選單的一筆。"""

    code: str | None
    name: str
    source: SystemSource


class SystemList(Wire):
    """系統選單。"""

    items: list[SystemOption]


# --------------------------------------------------------------------
# 開單（端點 11～14）
# --------------------------------------------------------------------


class LocationInput(Wire):
    """一個位置建一張單；進貨數量可每位置各填。"""

    zone_id: Uuid | None
    received_qty: QtyIn | None = None


class OpenRow(Wire):
    """開單的一列；每個位置展開成一張單。"""

    name: Name128
    inspection_type: InspectionType
    system: SystemInput
    checklist_id: Uuid
    phase: Phase | None = None
    due_date: WireDate | None = None
    batch_id: Uuid | None = None
    location_text: Str256 | None = None
    assignee_id: Uuid | None = None
    arrival_date: WireDate | None = None
    delivery_no: Str64 | None = None
    storage_location: Str128 | None = None
    received_qty_unit: Str16 | None = None
    medium: Str64 | None = None
    test_pressure: Str64 | None = None
    locations: Annotated[
        list[LocationInput], Field(min_length=1, max_length=50)
    ]
    from_task_id: Uuid | None = None


class OpenBatchRequest(Wire):
    """開單（單張與批次共用）；展開後上限 50 張由服務層檢查。"""

    mode: OpenMode
    # 一列至少展開一張，展開後上限 50 張由服務層回
    # `inspection_task.batch_too_large`；這裡只擋荒謬大的請求。
    rows: Annotated[list[OpenRow], Field(min_length=1, max_length=200)]


class OpenedSheet(Wire):
    """開單結果的一張單，帶回它來自哪一列與哪個位置。"""

    row_index: StrictInt
    location_index: StrictInt
    sheet: Sheet


class OpenBatchResponse(Wire):
    """開單回應；重送同一把鍵回 200 與同一份內容。"""

    creation_group_id: Uuid
    mode: OpenMode
    count: StrictInt
    items: list[OpenedSheet]


class DuplicateProbe(Wire):
    """要查的一組（分項名稱、位置）。"""

    name: Name128
    zone_id: Uuid | None = None


class DuplicateCheckRequest(Wire):
    """同名同位置提醒（只提醒、不擋）。"""

    items: Annotated[list[DuplicateProbe], Field(min_length=1, max_length=50)]


class DuplicateMatch(Wire):
    """一張還沒做完的同名同位置單。"""

    id: Uuid
    status: SheetStatus
    assignee_name: str | None
    created_at: WireUtc


class DuplicateResult(Wire):
    """對應請求第 `index` 筆的比對結果。"""

    index: StrictInt
    matches: list[DuplicateMatch]


class DuplicateCheckResponse(Wire):
    """同名同位置提醒的結果。"""

    items: list[DuplicateResult]


class DispatchBatchRequest(Wire):
    """批次派出草稿，全有全無（1～50 張）。"""

    task_ids: Annotated[list[Uuid], Field(min_length=1, max_length=50)]
    assignee_id: Uuid


class UndoBatchRequest(Wire):
    """復原剛建立的一批。"""

    creation_group_id: Uuid


# --------------------------------------------------------------------
# 清單與統計（端點 15、16、42、44、45）
# --------------------------------------------------------------------


def _only_true(value: bool | None) -> bool | None:
    if value is False:
        raise ValueError("only true is meaningful")
    return value


class SheetFilterQuery(Wire):
    """清單與統計共用的篩選條件（SHT「清單與統計」）。"""

    inspection_type: InspectionType | None = None
    system_name: Str64 | None = None
    # 單一 uuid，或 `NONE`＝還沒派人。
    assignee_id: Uuid | AssigneeNone | None = None
    # 只有 `true` 有意義；不帶＝不篩選。
    dispatched_by_me: Annotated[bool, AfterValidator(_only_true)] | None = None
    in_report: InReport | None = None
    batch_id: Uuid | None = None
    zone_id: Uuid | None = None
    q: Str128 | None = None
    name_exact: Str128 | None = None


class SheetListQuery(SheetFilterQuery, PageQuery):
    """查驗單清單查詢：加上狀態晶片、排序與分頁。"""

    sort: ListSort = ListSort.DEFAULT
    view: ListView = ListView.ALL
    # 舊進度頁過渡參數（T40 移除）：`status` 對應 `view`；
    # `needs_reinspection=true` 恆為空（該旗標已不對外輸出）。
    status: LegacyTaskStatus | None = None
    needs_reinspection: bool | None = None


class SheetStatsQuery(SheetFilterQuery):
    """統計查詢：同一組篩選加上狀態 `view`，不帶 `sort`、`limit`、`cursor`。

    `view` 也是一個維度：類型、系統、負責人的張數套用目前狀態，
    狀態晶片的張數排除 `view` 自己。
    """

    view: ListView = ListView.ALL


class TypeCounts(Wire):
    """依類型的張數。"""

    INTAKE: StrictInt
    BUILD: StrictInt
    TEST: StrictInt


class SystemCount(Wire):
    """依系統的張數與清單組頭所需的完成數。"""

    name: str
    count: StrictInt
    done: StrictInt
    total: StrictInt
    # 草稿張數，僅工程師以上計入，其餘回 null（SHT-R58）。
    draft: StrictInt | None


class AssigneeCount(Wire):
    """依負責人的張數；`id` 為 null＝還沒派人。"""

    id: Uuid | None
    name_zh: str | None
    count: StrictInt


class ViewCounts(Wire):
    """各狀態晶片的張數；`DRAFT` 對查閱人員回 null。"""

    DRAFT: StrictInt | None
    PENDING: StrictInt
    IN_PROGRESS: StrictInt
    DEFICIENCY_OPEN: StrictInt
    OVERDUE: StrictInt
    COMPLETED_CLEAN: StrictInt


class SheetStats(Wire):
    """清單篩選晶片的張數，依呼叫者可見的單計算。"""

    total: StrictInt
    by_type: TypeCounts
    by_system: list[SystemCount]
    by_assignee: list[AssigneeCount]
    by_view: ViewCounts
    voided_count: StrictInt


class FieldSheetQuery(PageQuery):
    """我的查驗單查詢（跨專案，沿用既有參數並新增 q、floor、view）。"""

    project_id: Uuid | None = None
    assigned_to_me: bool = True
    q: Str128 | None = None
    floor: Str32 | None = None
    view: FieldView | None = None
    # 舊現場頁過渡參數（T40 移除）：`status` 對應 `view`；
    # `completed_within_days` 只限已完成，並讓回應帶 `total_count`。
    status: Literal["PENDING", "IN_PROGRESS", "COMPLETED"] | None = None
    completed_within_days: Annotated[int, Field(ge=1, le=90)] | None = None


class FieldCounts(Wire):
    """我的查驗單三個晶片的張數。"""

    WAITING: StrictInt
    INCOMPLETE: StrictInt
    DONE: StrictInt


class FloorCount(Wire):
    """樓層鈕與各樓層張數；`floor` 為 null＝位置沒有樓層（畫面「其他」）。"""

    floor: str | None
    count: StrictInt


class FieldHeader(Wire):
    """我的查驗單頂端：晶片張數、樓層鈕、補改善後照片的缺失數。"""

    counts: FieldCounts
    floors: list[FloorCount]
    needs_after_photos: StrictInt


class FieldSheet(Wire):
    """我的查驗單的一列：`Sheet` 的現場子集加專案名稱。"""

    id: Uuid
    project_id: Uuid
    project_name: str
    project_lifecycle_state: str
    name: str
    status: SheetStatus
    inspection_type: InspectionType
    system: SystemRef
    zone: ZoneRef | None
    location_text: str | None
    assignee: PersonRef | None
    # FUI-R02／R04：補既有現場語意，保留原 assignee 以相容使用中呼叫者。
    suggested_assignee: FieldAssigneeRef | None = None
    started_by: FieldPersonRef | None = None
    dispatched_at: WireUtc | None
    completed_at: WireUtc | None
    due_date: WireDate | None
    overdue: OverdueInfo
    progress: Progress
    deficiency: DeficiencySummary
    photo_count: StrictInt
    # ---- 舊現場頁過渡欄位（移除條件：舊現場頁與 field/api.ts 移除後，
    # T40）。舊頁驗證 `location`、`item_summary`，缺一個整頁拒絕。
    location: LegacyLocation | None = None
    item_summary: LegacyFieldItemSummary | None = None
    has_defects: StrictBool | None = None


class FieldSheetPage(Wire):
    """我的查驗單分頁。"""

    items: list[FieldSheet]
    next_cursor: str | None
    header: FieldHeader
    # 舊現場頁過渡：已完成清單的總筆數（`status=COMPLETED` 時才有）。
    total_count: StrictInt | None = None


class OverdueSheetItem(Wire):
    """管理台逾期單的一筆（取代逾期計畫）。"""

    project_id: Uuid
    project_name: str
    sheet_id: Uuid
    name: str
    due_date: WireDate
    overdue_days: StrictInt
    status: SheetStatus
    assignee_name: str | None


class OverdueSheetPage(Wire):
    """管理台逾期單分頁。"""

    items: list[OverdueSheetItem]
    next_cursor: str | None


class EventActor(Wire):
    """操作者摘要。"""

    id: Uuid
    name_zh: str


class SheetEvent(Wire):
    """單的操作紀錄摘要；`summary` 只含白名單欄位。"""

    id: Uuid
    event_type: str
    occurred_at: WireUtc
    actor: EventActor
    summary: dict[str, Any]


class SheetEventPage(Wire):
    """單的操作紀錄分頁（新的在前）。"""

    items: list[SheetEvent]
    next_cursor: str | None


# --------------------------------------------------------------------
# 單頁詳情、單張動作（端點 17～26）
# --------------------------------------------------------------------


class NumericStandard(Wire):
    """數值標準（沿用範本結構的輸出）。"""

    value: str | None
    condition: str
    unit: str
    tolerance: str | None
    range_form: str | None
    lower_bound: str | None
    upper_bound: str | None
    measurement_field_id: Uuid | None


class TextStandard(Wire):
    """文字標準。"""

    text: str


class PointMeasurementField(Wire):
    """快照上的實測欄。"""

    field_id: Uuid
    name: str
    field_type: FieldType
    unit: str | None
    required: StrictBool
    time_role: TimeRole | None


class MeasurementValue(Wire):
    """已寫入的實測值；`datetime` 的值為當地時間 `YYYY-MM-DDTHH:MM`。"""

    field_id: Uuid
    value: str
    unit: str | None


class LegacyFollowUpLatest(Wire):
    """舊現場頁過渡摘要的最新改善紀錄；T40 移除。"""

    id: Uuid
    outcome: FollowUpState
    note: str
    created_at: WireUtc


class LegacyFollowUpSummary(Wire):
    """舊現場頁過渡欄位；正式改善資料由 `DeficiencyOut` 表達。"""

    status: DeficiencyState
    count: StrictInt
    latest: LegacyFollowUpLatest | None


class ResultOut(Wire):
    """一項結果；`filled_by` 與 `judged_by` 目前相同（SHT-R10）。"""

    point_id: Uuid
    outcome: Outcome
    severity: Severity | None
    comment: str | None
    na_kind: NaKind | None
    na_reason: str | None
    # 舊現場頁相容欄位；T40 移除後端過渡輸出。
    recorded_by: LegacyRecordedBy
    follow_up: LegacyFollowUpSummary | None = None
    measurements: list[MeasurementValue]
    revision: StrictInt
    filled_by: Identity
    judged_by: Identity
    # 填寫者是不是目前使用者（取代舊的 `recorded_by.is_me`）。
    filled_by_me: StrictBool
    updated_at: WireUtc
    voided_at: WireUtc | None
    void_reason: str | None


class DraftMeasurement(Wire):
    """暫存的實測值：只做長度與格式檢查，不驗標準與必填。"""

    field_id: Uuid
    value: Annotated[str, Field(max_length=500)]


class DraftOut(Wire):
    """一項暫存草稿；不是結果，統計與報告不讀它（SHT-R61）。"""

    point_id: Uuid
    version: StrictInt
    comment: str | None
    outcome: Outcome | None
    severity: Severity | None
    na_kind: NaKind | None
    na_reason: str | None
    measurements: list[DraftMeasurement]
    saved_by: PersonRef
    updated_at: WireUtc


class PhotoRef(Wire):
    """沿用上一張照片所需的最近一張照片。"""

    id: Uuid
    point_ids: list[Uuid]
    captured_at: WireUtc | None


class SheetPoint(Wire):
    """單頁的一個檢查項目：快照、結果與暫存一起回。"""

    point_id: Uuid
    sequence: StrictInt
    title: str
    instruction: str | None
    text_standard: TextStandard | None
    numeric_standard: NumericStandard | None
    measurement_fields: list[PointMeasurementField]
    min_photos: StrictInt
    result: ResultOut | None
    # 查閱人員不回暫存（SHT-R58）。
    draft: DraftOut | None
    needs_refill: StrictBool
    photo_count: StrictInt


class SheetDetail(Sheet):
    """單張詳情：`Sheet` 加快照與逐項結果。"""

    points: list[SheetPoint]
    actual_inspector: str | None
    proxy_entry: StrictBool
    started_by_user: PersonRef | None = Field(...)
    completed_by_user: PersonRef | None = Field(...)
    # 查閱人員不回（SHT-R58）。
    last_photo: PhotoRef | None


class FieldSheetDetail(FieldSheet):
    """現場單頁：現場清單列加快照、結果與動作。"""

    # 單頁標頭要顯示檢查表名稱；現場清單列不帶，省去逐列載入。
    checklist: ChecklistRef
    points: list[SheetPoint]
    started_at: WireUtc | None
    inspection_date: WireDate | None
    cancelled: CancelledInfo | None
    actual_inspector: str | None
    proxy_entry: StrictBool
    allowed_actions: list[SheetAction]
    row_version: StrictInt
    last_photo: PhotoRef | None
    # 舊現場頁過渡欄位（同 FieldSheet；T40 移除）。
    items: list[dict[str, Any]] | None = None
    cancellation_reason: str | None = None
    completed_by: LegacyFieldPerson | None = None


class SheetPatch(Wire):
    """修改內容；可改欄位依狀態而定（SHT-R54），類型與檢查表不可改。"""

    expected_row_version: Annotated[StrictInt, Field(ge=1)]
    name: Name128 | None = None
    system: SystemInput | None = None
    phase: Phase | None = None
    due_date: WireDate | None = None
    batch_id: Uuid | None = None
    location_text: Str256 | None = None
    zone_id: Uuid | None = None
    arrival_date: WireDate | None = None
    delivery_no: Str64 | None = None
    storage_location: Str128 | None = None
    received_qty: QtyIn | None = None
    received_qty_unit: Str16 | None = None
    medium: Str64 | None = None
    test_pressure: Str64 | None = None


class DispatchBody(Wire):
    """派出單張草稿；指派人可在此補上。"""

    assignee_id: Uuid | None = None


class AssignBody(Wire):
    """指派或改派；清空只限草稿。"""

    assignee_id: Uuid | None


class CompleteBody(Wire):
    """完成查驗：沿用代登欄位，新增實際檢查日。"""

    proxy_entry: StrictBool = False
    actual_inspector: Str400 | None = None
    actual_inspector_identity_type: (
        Annotated[str, Field(max_length=32)] | None
    ) = None
    actual_inspector_project_member_id: (
        Annotated[str, Field(max_length=64)] | None
    ) = None
    inspection_date: WireDate | None = None


class CancelBody(Wire):
    """作廢；原因必填（trim 後 1～200 字）。"""

    reason: Req200


class CorrectionChanges(Wire):
    """完成後可更正的基本資料；只列有變動的欄位。"""

    name: Name128 | None = None
    zone_id: Uuid | None = None
    location_text: Str256 | None = None
    arrival_date: WireDate | None = None
    delivery_no: Str64 | None = None
    received_qty: QtyIn | None = None
    received_qty_unit: Str16 | None = None
    inspection_date: WireDate | None = None


class CorrectBasicsBody(Wire):
    """更正基本資料：工程師以上、原因必填、舊值保留。"""

    expected_row_version: Annotated[StrictInt, Field(ge=1)]
    reason: Req200
    changes: CorrectionChanges


# --------------------------------------------------------------------
# 現場填寫（端點 27～33）
# --------------------------------------------------------------------


class MeasurementInput(Wire):
    """寫入結果的實測值。"""

    field_id: Uuid
    value: Annotated[str, Field(max_length=500)]


class ResultPut(Wire):
    """完整替換一項結果（沿用，加不適用種類）。"""

    outcome: Outcome
    severity: Severity | None = None
    comment: Annotated[str, Field(max_length=4000)] | None = None
    na_kind: NaKind | None = None
    na_reason: Annotated[str, Field(max_length=2000)] | None = None
    measurements: Annotated[list[MeasurementInput], Field(max_length=50)] = (
        Field(default_factory=list)
    )
    expected_revision: StrictInt | None = None


class ResultPoint(Wire):
    """一項檢查項目與它目前的結果（結果讀取用）。"""

    point_id: Uuid
    sequence: StrictInt
    title: str
    measurement_fields: list[PointMeasurementField]
    result: ResultOut | None


class ResultGroup(Wire):
    """依檢查表分組的結果（沿用既有分組結構）。"""

    item_id: Uuid
    title: str
    points: list[ResultPoint]


class ResultSheetOut(Wire):
    """讀結果的回應。"""

    items: list[ResultGroup]
    has_defects: StrictBool


class BulkNaBody(Wire):
    """一次標多項「無此項目」（1～200 項，全有全無）。"""

    point_ids: Annotated[list[Uuid], Field(min_length=1, max_length=200)]
    na_reason: Annotated[str, Field(max_length=2000)] | None = None


class ResultList(Wire):
    """一組結果。"""

    items: list[ResultOut]


class BulkNaResult(ResultList):
    """批次不適用同時回報清掉的未送出草稿項數。"""

    discarded_draft_count: Annotated[StrictInt, Field(ge=0)]


class DraftDelete(Wire):
    """以預期版本丟棄草稿，避免誤刪另一裝置的新內容。"""

    expected_version: StrictInt | None


class DraftList(Wire):
    """目前單上所有暫存。"""

    items: list[DraftOut]


class DraftPut(Wire):
    """存暫存；新建帶 `expected_version: null`，更新帶目前版本。"""

    expected_version: StrictInt | None
    comment: Annotated[str, Field(max_length=4000)] | None = None
    outcome: Outcome | None = None
    severity: Severity | None = None
    na_kind: NaKind | None = None
    na_reason: Annotated[str, Field(max_length=2000)] | None = None
    measurements: Annotated[list[DraftMeasurement], Field(max_length=50)] = (
        Field(default_factory=list)
    )


class CompletionProblem(Wire):
    """完成前預檢列出的一個問題。"""

    kind: ProblemKind
    item_id: Uuid | None
    point_id: Uuid | None
    # 以下沿用現行形狀，沒有時整個鍵省略（SHT「完成前預檢」）。
    field: str | None = None
    reason: str | None = None
    measurement_field_id: Uuid | None = None
    # 照片不足時的下限與已有張數。
    required: StrictInt | None = None
    covered: StrictInt | None = None


class CompletionSummary(Wire):
    """完成前預檢的計數。"""

    point_count: StrictInt
    answered_count: StrictInt
    pass_count: StrictInt
    fail_count: StrictInt
    na_count: StrictInt


class CompletionCheck(Wire):
    """完成前預檢；超標清單由前端自行比對（SHT-R66）。"""

    ready: StrictBool
    problems: list[CompletionProblem]
    summary: CompletionSummary


# --------------------------------------------------------------------
# 缺失與改善（端點 34～37）
# --------------------------------------------------------------------


class FollowUpOut(Wire):
    """一筆改善紀錄（只增不改）。"""

    id: Uuid
    state: FollowUpState
    method: Method | None
    note: str
    photos: list[Uuid]
    created_by: Identity
    created_at: WireUtc


class DeficiencyOut(Wire):
    """一處缺失與它的歷次改善；`state` 由最新一筆推導。"""

    id: Uuid
    result_id: Uuid
    point_id: Uuid
    seq: StrictInt
    place_note: str | None
    description: str
    severity: Severity
    origin: DeficiencyOrigin
    state: DeficiencyState
    # 新的在前。
    follow_ups: list[FollowUpOut]
    # 依角色與專案狀態：查核人員可登記改善中，工程師以上可登記已改善與
    # 新增另一處；結案或封存的專案為空。
    allowed_actions: list[DeficiencyAction]


class DeficiencyList(Wire):
    """單上所有缺失。"""

    items: list[DeficiencyOut]


class DeficiencyCreate(Wire):
    """新增另一處缺失（工程師以上，限已完成單）。"""

    place_note: Str200 | None = None
    description: Req1000
    severity: Severity


class FollowUpCreate(Wire):
    """登記改善；兩種狀態都需說明，已改善另需至少一張改善後照片。"""

    state: FollowUpState
    method: Method | None = None
    note: Req1000
    photo_ids: Annotated[list[Uuid], Field(max_length=50)] = Field(
        default_factory=list
    )


class FollowUpPhotoForm(Wire):
    """改善照片 multipart 的文字欄位（檔案另以 `file` 欄上傳）。"""

    # 檔案內容的 SHA-256（64 位十六進位），與一般照片上傳一致；不符回
    # 422 `/sha256`。
    sha256: Annotated[str, Field(pattern=r"^[0-9a-fA-F]{64}$")]
    capture_source: CaptureSource
    captured_at: WireUtc | None = None
    caption: Annotated[str, Field(max_length=500)] | None = None


class StoredLayer(Wire):
    """後端保存的完整標示圖層設定。"""

    enabled: StrictBool
    corner: LayerCorner
    offset_x: float
    offset_y: float
    size: LayerSize
    style: LayerStyle
    border: StrictBool
    overrides: dict[str, str]


class LayerLabels(Wire):
    """解析後的標示文字。"""

    project_name: str | None
    item_title: str | None
    location: str | None
    uploader_name: str | None
    uploaded_at: WireUtc | None
    captured_at: WireUtc | None


class LayerRender(Wire):
    """標示實際合成的結果摘要；舊資料可能為空。"""

    render_state: RenderState | None
    effective_size: LayerSize | None


class PhotoVariant(Wire):
    """一個版本（現場版或內業版）的影像摘要。"""

    width: StrictInt
    height: StrictInt
    byte_size: StrictInt
    sha256: str


class PhotoVariants(Wire):
    """現場版與內業版。"""

    field: PhotoVariant
    office: PhotoVariant


class FollowUpPhotoReceipt(Wire):
    """改善照片上傳收據，形狀沿用現有照片上傳的回應（FEV）。

    登記改善時以 `photo_ids`（這裡的 `id`）綁定。
    """

    id: Uuid
    task_id: Uuid
    item_id: Uuid
    is_overview: StrictBool
    point_ids: list[Uuid]
    caption: str | None
    captured_at: WireUtc | None
    uploaded_at: WireUtc
    image_version: str | None
    capture_source: CaptureSource | None
    label_timezone: str
    layer: StoredLayer
    labels: LayerLabels
    layer_render: LayerRender
    variants: PhotoVariants


# --------------------------------------------------------------------
# 檢查表（端點 38、39、46～52）
# --------------------------------------------------------------------


class TextStandardIn(Wire):
    """文字標準的輸入。"""

    text: Annotated[str, Field(min_length=1, max_length=2000)]


class NumericStandardIn(Wire):
    """數值標準的輸入（沿用範本結構，語意驗證在服務層）。"""

    value: Annotated[str, Field(max_length=64)] | None = None
    condition: str
    unit: Annotated[str, Field(min_length=1, max_length=32)]
    tolerance: Annotated[str, Field(max_length=64)] | None = None
    range_form: str | None = None
    lower_bound: Annotated[str, Field(max_length=64)] | None = None
    upper_bound: Annotated[str, Field(max_length=64)] | None = None
    measurement_field_client_id: Uuid


class MeasurementFieldIn(Wire):
    """檢查項目的實測欄；`datetime` 不收單位，起訖角色至多各一個。"""

    id: Uuid | None = None
    client_id: Uuid
    name: Annotated[str, Field(min_length=1, max_length=256)]
    field_type: FieldType
    unit: Annotated[str, Field(max_length=32)] | None = None
    required: StrictBool = True
    time_role: TimeRole | None = None


class EvidenceRequirementIn(Wire):
    """每項至少幾張照片。"""

    min_count: Annotated[StrictInt, Field(ge=1, le=1000)] = 1


class PointIn(Wire):
    """檢查項目的輸入。"""

    id: Uuid | None = None
    sequence: Annotated[StrictInt, Field(ge=1, le=32767)]
    title: Annotated[str, Field(max_length=256)]
    instruction: Annotated[str, Field(max_length=2000)]
    text_standard: TextStandardIn | None = None
    numeric_standard: NumericStandardIn | None = None
    measurement_fields: Annotated[
        list[MeasurementFieldIn], Field(max_length=50)
    ] = Field(default_factory=list)
    evidence_requirements: Annotated[
        list[EvidenceRequirementIn], Field(min_length=1, max_length=1)
    ]


class ChecklistContent(Wire):
    """檢查表內容欄位（新增、修改與預覽共用的子集，皆選填）。"""

    title: Annotated[str, Field(min_length=1, max_length=256)] | None = None
    instruction: Annotated[str, Field(max_length=2000)] | None = None
    inspection_type: InspectionType | None = None
    default_system: SystemInput | None = None
    inspection_points: (
        Annotated[list[PointIn], Field(min_length=1, max_length=200)] | None
    ) = None


class ChecklistCreate(Wire):
    """新增檢查表：名稱、說明與至少一個檢查項目必填。"""

    title: Annotated[str, Field(min_length=1, max_length=256)]
    instruction: Annotated[str, Field(max_length=2000)]
    inspection_type: InspectionType | None = None
    default_system: SystemInput | None = None
    inspection_points: Annotated[
        list[PointIn], Field(min_length=1, max_length=200)
    ]


class ChecklistPreviewBody(ChecklistContent):
    """預覽檢查表改動的影響；內容同修改但不寫入。"""

    content_version: str


class ChecklistPatch(ChecklistContent):
    """修改檢查表，另帶套用到未完成單的選擇（SHT-R48）。"""

    content_version: str
    preview_token: str | None = None
    apply_to_open_sheets: StrictBool | None = None
    reinspect: StrictBool | None = None


class PointFieldOut(Wire):
    """檢查表上的實測欄。"""

    id: Uuid
    name: str
    field_type: FieldType
    unit: str | None
    required: StrictBool
    time_role: TimeRole | None


class EvidenceRequirementOut(Wire):
    """檢查表上的照片需求。"""

    id: Uuid
    evidence_type: str
    required: StrictBool
    min_count: StrictInt
    max_count: StrictInt | None


class ChecklistPointOut(Wire):
    """檢查表上的一個檢查項目。"""

    id: Uuid
    sequence: StrictInt
    title: str
    instruction: str
    text_standard: TextStandard | None
    numeric_standard: NumericStandard | None
    measurement_fields: list[PointFieldOut]
    evidence_requirements: list[EvidenceRequirementOut]


class ChecklistSource(Wire):
    """檢查表來自哪個範本。"""

    template_name: str
    category_name: str | None
    system_name: str | None


class ChecklistOut(Wire):
    """檢查表。`last_used_at` 等四欄對工程師以下回 null（SHT-R58）。"""

    id: Uuid
    title: str
    instruction: str
    last_used_at: WireUtc | None
    last_system: SystemRef | None
    inspection_type: InspectionType | None
    default_system: SystemRef | None
    is_active: StrictBool
    standard_revision: StrictInt
    content_version: str
    point_count: StrictInt
    used_sheet_count: StrictInt | None
    open_sheet_count: StrictInt | None
    source: ChecklistSource | None
    # 只有 `include=points` 與單筆回應才帶，其餘為 null。
    inspection_points: list[ChecklistPointOut] | None


class ChecklistListQuery(PageQuery):
    """檢查表清單查詢。"""

    is_active: bool | None = None
    inspection_type: InspectionType | None = None
    q: Str128 | None = None
    include: ChecklistInclude | None = None
    sort: ChecklistSort = ChecklistSort.DEFAULT


class RecentInfo(Wire):
    """專案最近一張單的類型，供開單預設類型。"""

    inspection_type: InspectionType | None


class ChecklistPage(Wire):
    """檢查表清單；`recent` 對工程師以下回 null。"""

    items: list[ChecklistOut]
    next_cursor: str | None
    recent: RecentInfo | None


class PointChange(Wire):
    """預覽中一個檢查項目的變動。"""

    point_id: str
    change: ChangeKind
    has_result: StrictBool
    # 舊預覽沒有草稿統計；預設零以相容既有讀取端。
    draft_count: Annotated[StrictInt, Field(ge=0)] = 0


class OpenSheetImpact(Wire):
    """會被影響的一張未完成單。"""

    id: Uuid
    name: str
    status: SheetStatus
    points: list[PointChange]


class ChecklistPreview(Wire):
    """檢查表改動的影響預覽（已完成的單一律不動）。"""

    preview_token: str
    completed_sheet_count: StrictInt
    open_sheets: list[OpenSheetImpact]
    draft_count: Annotated[StrictInt, Field(ge=0)] = 0


class ChecklistSheet(Wire):
    """使用某檢查表的一張單（擋下刪除與停用時的說明）。"""

    id: Uuid
    name: str
    status: SheetStatus
    has_record: StrictBool
    zone_name: str | None


class ChecklistSheetPage(Wire):
    """使用某檢查表的單，分頁。"""

    items: list[ChecklistSheet]
    next_cursor: str | None


class ApplyTemplateBody(Wire):
    """從範本或整個系統加入專案，兩者擇一（由服務層檢查）。"""

    template_id: Uuid | None = None
    system_id: Uuid | None = None


class AppliedChecklist(Wire):
    """加入專案後的檢查表副本與來源。"""

    id: Uuid
    project_id: Uuid
    source_template_name: str
    source_category_name: str | None
    source_system_name: str | None
    applied_at: WireUtc


class AppliedChecklistList(RootModel[list[AppliedChecklist]]):
    """加入專案的結果（頂層為陣列，沿用既有形狀）。"""


class TemplateListQuery(PageQuery):
    """檢查表範本清單查詢：只列該類型與未設類型者。"""

    inspection_type: InspectionType | None = None
    include: ChecklistInclude | None = None


class TemplateOption(Wire):
    """供挑選的一份檢查表範本。"""

    id: Uuid
    name: str
    category_name: str | None
    system: SystemRef | None
    inspection_type: InspectionType | None
    point_count: StrictInt
    # 沿用檢查表的展開規則；選填以相容既有只讀摘要的呼叫者。
    instruction: str | None = None
    inspection_points: list[ChecklistPointOut] | None = None


class TemplateOptionPage(Wire):
    """檢查表範本清單分頁。"""

    items: list[TemplateOption]
    next_cursor: str | None


# --------------------------------------------------------------------
# 概況、進貨統計（端點 40、41）
# --------------------------------------------------------------------


class SummaryProject(Wire):
    """讓只有摘要讀取權限的成員仍可辨認目前專案。"""

    id: Uuid
    lifecycle_state: str
    project_code: str
    name: str
    company_role: str


class SummaryCards(Wire):
    """五張可點卡片；數字與帶同條件的清單張數一致（SHT-R83）。"""

    waiting: StrictInt
    deficiency_open: StrictInt
    reportable: StrictInt
    dispatched_by_me_open: StrictInt
    overdue: StrictInt


class MatrixCell(Wire):
    """系統×類型矩陣的一格；格內完全沒有單時整格為 null。"""

    done: StrictInt
    total: StrictInt
    # 草稿張數，僅工程師以上計入，其餘回 null。
    draft: StrictInt | None
    deficiency_open: StrictInt


class MatrixTotal(Wire):
    """矩陣合計列的一格。"""

    done: StrictInt
    total: StrictInt
    deficiency_open: StrictInt


class MatrixCells(Wire):
    """一個系統在三種類型上的格子。"""

    INTAKE: MatrixCell | None
    BUILD: MatrixCell | None
    TEST: MatrixCell | None


class MatrixRow(Wire):
    """矩陣的一列（一個系統）。"""

    system: str
    cells: MatrixCells


class MatrixTotals(Wire):
    """矩陣的合計列。"""

    INTAKE: MatrixTotal | None
    BUILD: MatrixTotal | None
    TEST: MatrixTotal | None
    all: MatrixTotal


class SummaryMatrix(Wire):
    """系統×類型矩陣；草稿不計入、作廢不計。"""

    types: list[InspectionType]
    rows: list[MatrixRow]
    totals: MatrixTotals


class LatestReport(Wire):
    """最近核發的報告。"""

    id: Uuid
    number: str
    issued_at: WireUtc


class SummaryReports(Wire):
    """報告卡；`pending_issue` 對查閱人員回 null（RPT-R24）。"""

    pending_issue: StrictInt | None
    issued: StrictInt
    latest: LatestReport | None


class NextStep(Wire):
    """概況的一個下一步；`pending` 與計數規則見 ADM-R89。"""

    code: NextStepCode
    count: StrictInt
    pending: StrictBool


class Onboarding(Wire):
    """沒有檢查表也沒有單時的「開始使用」三步。"""

    has_members: StrictBool
    has_checklists: StrictBool
    has_sheets: StrictBool


class TaskCounts(Wire):
    """各狀態的查驗單數（ADM-R89）；沒有內容讀取授權時回 0。"""

    DRAFT: StrictInt
    PENDING: StrictInt
    IN_PROGRESS: StrictInt
    COMPLETED: StrictInt
    CANCELLED: StrictInt


class ProjectRoleKey(StrEnum):
    """專案的四個固定角色鍵（DOM-R19）。"""

    VIEWER = "viewer"
    INSPECTOR = "inspector"
    ENGINEER = "engineer"
    MANAGER = "manager"


class WorkflowSummary(Wire):
    """專案概況（重寫）；撤回 `plan_count` 與 `create_plan` 步驟，
    保留 `next_steps` 與 `primary_step`（ADM-R89）。"""

    project: SummaryProject
    can_update_companies: StrictBool
    can_manage_lifecycle: StrictBool
    can_apply_templates: StrictBool
    can_view_intake_quantities: StrictBool
    # 呼叫者在本專案的原始固定角色；不受結案、封存遮蔽（Admin 非成員為
    # null）。現場單張頁依它決定要不要顯示內業入口。
    viewer_project_role: ProjectRoleKey | None
    viewer_permission_codes: list[str]
    member_count: StrictInt
    inspection_item_count: StrictInt
    zone_count: StrictInt
    task_counts: TaskCounts
    task_counts_visible: StrictBool
    # 有待重填檢查項目的未完成（待填、進行中）單數。
    pending_reinspection_task_count: StrictInt
    # 缺少建議指派人的草稿數（只計可見的草稿）。
    draft_tasks_missing_assignee: StrictInt
    cards: SummaryCards
    matrix: SummaryMatrix
    draft_count: StrictInt | None
    reports: SummaryReports
    onboarding: Onboarding
    # ADM-R89：依序列出六個下一步；`primary_step` 是第一個 pending，
    # 全部完成時為 null（畫面顯示「等現場填寫」）。
    next_steps: list[NextStep]
    primary_step: NextStepCode | None


class IntakeQuantityQuery(Wire):
    """進貨數量統計查詢。"""

    q: Str128 | None = None
    arrival_from: WireDate | None = None
    arrival_to: WireDate | None = None


class LifecycleImpact(Wire):
    """結案確認只含計數；沿用管理者權限，不因此授予內容讀取權。"""

    state: str
    revision: StrictInt
    archived_at: WireUtc | None
    unfinished_task_count: StrictInt
    member_count: StrictInt
    completed_unreported_task_count: StrictInt
    pending_issue_report_count: StrictInt


class IntakeQuantityRow(Wire):
    """一組（名稱、單位）的進貨合計。"""

    name: str
    unit: str
    total_qty: QtyOut
    sheet_count: StrictInt
    unfinished_qty: QtyOut
    return_or_exchange_count: StrictInt


class MissingQtySheet(Wire):
    """沒填進貨數量的進料單。"""

    id: Uuid
    name: str


class IntakeQuantities(Wire):
    """進貨數量統計；不是庫存，不扣領用，也不印在報告上。"""

    rows: list[IntakeQuantityRow]
    missing_qty_sheets: list[MissingQtySheet]
    note: IntakeNote


# --------------------------------------------------------------------
# 錯誤封包（API-R10～R14）
# --------------------------------------------------------------------


class ZoneInUseDetails(Wire):
    """位置被單引用而不能刪除。"""

    error_code: ClassVar[str] = "project_zone.in_use"
    error_endpoint: ClassVar[str] = "zones.delete"
    sheet_count: StrictInt


class BatchTooLargeDetails(Wire):
    """開單展開後超過上限。"""

    error_code: ClassVar[str] = "inspection_task.batch_too_large"
    error_endpoint: ClassVar[str] = "sheets.create_batch"
    limit: StrictInt
    requested: StrictInt


class InvalidTransitionDetails(Wire):
    """批次派出時不是草稿的單；單張動作的同名錯誤不帶 details。"""

    error_code: ClassVar[str] = "inspection_task.invalid_transition"
    error_endpoint: ClassVar[str] = "sheets.dispatch_batch"
    task_ids: list[Uuid]


class UndoBlockedItem(Wire):
    """整批復原被擋下的一張單與原因。"""

    task_id: Uuid
    reason: UndoBlockReason


class UndoBlockedDetails(Wire):
    """整批復原被擋下：所有單都不動。"""

    error_code: ClassVar[str] = "inspection_task.undo_blocked"
    error_endpoint: ClassVar[str] = "sheets.undo_batch"
    blocked: list[UndoBlockedItem]


class InIssuedReportDetails(Wire):
    """單被現行已核發報告收錄而不能作廢。"""

    error_code: ClassVar[str] = "inspection_task.in_issued_report"
    error_endpoint: ClassVar[str] = "sheets.cancel"
    report_id: Uuid
    report_number: str


class HasRecordDetails(Wire):
    """單有紀錄而不能刪除；各類紀錄的張數。"""

    error_code: ClassVar[str] = "inspection_task.has_record"
    error_endpoint: ClassVar[str] = "sheets.delete"
    results: StrictInt
    drafts: StrictInt
    photos: StrictInt
    deficiencies: StrictInt
    corrections: StrictInt


class ItemsIncompleteDetails(Wire):
    """完成前預檢未過：與 completion-check 同一份問題清單。"""

    error_code: ClassVar[str] = "inspection_task.items_incomplete"
    error_endpoint: ClassVar[str] = "sheets.complete"
    problems: list[CompletionProblem]


class BulkConflictDetails(Wire):
    """一次標不適用時已有結果的項目。"""

    error_code: ClassVar[str] = "inspection_result.bulk_conflict"
    error_endpoint: ClassVar[str] = "results.bulk_na"
    point_ids: list[Uuid]


class ApplyChoiceDetails(Wire):
    """修改檢查表時必須先選是否套用到未完成的單。"""

    error_code: ClassVar[str] = "project_inspection_item.apply_choice_required"
    error_endpoint: ClassVar[str] = "checklists.update"
    open_sheet_count: StrictInt


class ChecklistPreviewStaleDetails(Wire):
    """預覽失效時回傳重新計算的完整影響摘要。"""

    error_code: ClassVar[str] = "project_inspection_item.preview_stale"
    error_endpoint: ClassVar[str] = "checklists.update"
    preview_token: str
    completed_sheet_count: StrictInt
    open_sheets: list[OpenSheetImpact]
    draft_count: Annotated[StrictInt, Field(ge=0)] = 0


class ChecklistChangedDetails(Wire):
    """表單開啟後檢查表內容已變更，提供重新載入所需資訊。"""

    error_code: ClassVar[str] = "project_inspection_item.changed"
    error_endpoint: ClassVar[str] = "checklists.update"
    error_endpoints: ClassVar[tuple[str, ...]] = (
        "checklists.preview_change",
        "checklists.update",
    )
    content_version: str
    updated_by: PersonRef | None
    updated_at: WireUtc


class ChecklistInUseDetails(Wire):
    """檢查表已被單使用而不能刪除。"""

    error_code: ClassVar[str] = "project_inspection_item.in_use"
    error_endpoint: ClassVar[str] = "checklists.delete"
    sheet_count: StrictInt
    draft_count: StrictInt
    with_record_count: StrictInt


# 有型別的 `error.details`：依「端點＋錯誤碼」（`error_endpoint`、
# `error_code`）對到各自的模型；其他端點的同名錯誤碼與沒列的錯誤碼
# 不帶 details，或沿用既有形狀（字串陣列）。
ERROR_DETAILS: tuple[type[BaseModel], ...] = (
    ZoneInUseDetails,
    BatchTooLargeDetails,
    InvalidTransitionDetails,
    UndoBlockedDetails,
    InIssuedReportDetails,
    HasRecordDetails,
    ItemsIncompleteDetails,
    BulkConflictDetails,
    ApplyChoiceDetails,
    ChecklistPreviewStaleDetails,
    ChecklistChangedDetails,
    ChecklistInUseDetails,
)


class FieldError(Wire):
    """欄位錯誤：JSON Pointer 路徑加碼。"""

    path: str
    code: str


class ErrorBody(Wire):
    """共用錯誤封包的 `error` 成員。"""

    code: str
    fields: list[FieldError] | None = None
    details: dict[str, Any] | list[str] | None = None


class ErrorEnvelope(Wire):
    """一般錯誤回應。"""

    error: ErrorBody


class SheetConflict(Wire):
    """409 版本衝突：帶目前的單。"""

    error: ErrorBody
    current: Sheet


class ResultConflict(Wire):
    """409 結果版本衝突：帶目前的結果。"""

    error: ErrorBody
    current: ResultOut


class DraftConflict(Wire):
    """409 暫存版本衝突；草稿已刪除或轉正式時 current 為 null。"""

    error: ErrorBody
    current: DraftOut | None


# --------------------------------------------------------------------
# 端點登記表（SHT 端點總表）
# --------------------------------------------------------------------


@dataclass(frozen=True)
class Endpoint:
    """一個 HTTP 操作的契約。

    `number` 對應規格端點總表的列號（第 48 列拆成兩個操作）；
    `statuses` 第一個是主要成功碼，其餘是同一操作的其他成功碼
    （例如重送冪等請求回 200）。
    """

    id: str
    number: int
    method: str
    path: str
    permission: str
    statuses: tuple[int, ...]
    query: type[BaseModel] | None = None
    request: type[BaseModel] | None = None
    response: type[BaseModel] | None = None
    # 版本衝突（409）時回應的形狀，無則為 None。
    conflict: type[BaseModel] | None = None
    idempotent: bool = False
    multipart: bool = False


def _e(*args, **kwargs) -> Endpoint:
    return Endpoint(*args, **kwargs)


_P = "/projects/{pid}"
_T = "/inspection-tasks/{id}"

ENDPOINTS: tuple[Endpoint, ...] = (
    _e(
        "lifecycle.get",
        53,
        "GET",
        f"{_P}/lifecycle",
        "project_member.manage",
        (200,),
        response=LifecycleImpact,
    ),
    _e(
        "zones.list",
        1,
        "GET",
        f"{_P}/zones",
        "project_zone.read",
        (200,),
        query=ZoneListQuery,
        response=ZoneList,
    ),
    _e(
        "zones.create",
        2,
        "POST",
        f"{_P}/zones",
        "project_zone.manage",
        (201,),
        request=ZoneCreate,
        response=ZoneItem,
    ),
    _e(
        "zones.batch_create",
        3,
        "POST",
        f"{_P}/zones:batch-create",
        "project_zone.manage",
        (201,),
        request=ZoneBatchCreate,
        response=ZoneList,
    ),
    _e(
        "zones.update",
        4,
        "PATCH",
        f"{_P}/zones/{{zone_id}}",
        "project_zone.manage",
        (200,),
        request=ZonePatch,
        response=ZoneItem,
    ),
    _e(
        "zones.delete",
        5,
        "DELETE",
        f"{_P}/zones/{{zone_id}}",
        "project_zone.manage",
        (204,),
    ),
    _e(
        "batches.list",
        6,
        "GET",
        f"{_P}/inspection-batches",
        "inspection_task.read",
        (200,),
        response=BatchList,
    ),
    _e(
        "batches.create",
        7,
        "POST",
        f"{_P}/inspection-batches",
        "inspection_task.manage",
        (201,),
        request=BatchWrite,
        response=BatchItem,
    ),
    _e(
        "batches.rename",
        8,
        "PATCH",
        f"{_P}/inspection-batches/{{batch_id}}",
        "inspection_task.manage",
        (200,),
        request=BatchWrite,
        response=BatchItem,
    ),
    _e(
        "batches.delete",
        9,
        "DELETE",
        f"{_P}/inspection-batches/{{batch_id}}",
        "inspection_task.manage",
        (204,),
    ),
    _e(
        "systems.list",
        10,
        "GET",
        f"{_P}/inspection-systems",
        "project_inspection_item.read",
        (200,),
        response=SystemList,
    ),
    _e(
        "sheets.create_batch",
        11,
        "POST",
        f"{_P}/inspection-tasks:create-batch",
        "inspection_task.create",
        (201, 200),
        request=OpenBatchRequest,
        response=OpenBatchResponse,
        idempotent=True,
    ),
    _e(
        "sheets.check_duplicates",
        12,
        "POST",
        f"{_P}/inspection-tasks:check-duplicates",
        "inspection_task.create",
        (200,),
        request=DuplicateCheckRequest,
        response=DuplicateCheckResponse,
    ),
    _e(
        "sheets.dispatch_batch",
        13,
        "POST",
        f"{_P}/inspection-tasks:dispatch-batch",
        "inspection_task.dispatch",
        (200,),
        request=DispatchBatchRequest,
        response=SheetList,
    ),
    _e(
        "sheets.undo_batch",
        14,
        "POST",
        f"{_P}/inspection-tasks:undo-batch",
        "inspection_task.delete",
        (204,),
        request=UndoBatchRequest,
    ),
    _e(
        "sheets.list",
        15,
        "GET",
        f"{_P}/inspection-tasks",
        "inspection_task.read",
        (200,),
        query=SheetListQuery,
        response=SheetPage,
    ),
    _e(
        "sheets.stats",
        16,
        "GET",
        f"{_P}/inspection-task-stats",
        "inspection_task.read",
        (200,),
        query=SheetStatsQuery,
        response=SheetStats,
    ),
    _e(
        "sheets.get",
        17,
        "GET",
        _T,
        "inspection_task.read",
        (200,),
        response=SheetDetail,
    ),
    _e(
        "sheets.update",
        18,
        "PATCH",
        _T,
        "inspection_task.manage",
        (200,),
        request=SheetPatch,
        response=Sheet,
        conflict=SheetConflict,
    ),
    _e(
        "sheets.dispatch",
        19,
        "POST",
        f"{_T}:dispatch",
        "inspection_task.dispatch",
        (200,),
        request=DispatchBody,
        response=Sheet,
    ),
    _e(
        "sheets.assign",
        20,
        "POST",
        f"{_T}:assign",
        "inspection_task.assign",
        (200,),
        request=AssignBody,
        response=Sheet,
    ),
    _e(
        "sheets.start",
        21,
        "POST",
        f"{_T}:start",
        "inspection_task.inspect",
        (200,),
        response=Sheet,
    ),
    _e(
        "sheets.complete",
        22,
        "POST",
        f"{_T}:complete",
        "inspection_task.inspect",
        (200,),
        request=CompleteBody,
        response=Sheet,
    ),
    _e(
        "sheets.cancel",
        23,
        "POST",
        f"{_T}:cancel",
        "inspection_task.cancel",
        (200,),
        request=CancelBody,
        response=Sheet,
    ),
    _e(
        "sheets.restore",
        24,
        "POST",
        f"{_T}:restore",
        "inspection_task.cancel",
        (200,),
        response=Sheet,
    ),
    _e("sheets.delete", 25, "DELETE", _T, "inspection_task.delete", (204,)),
    _e(
        "sheets.correct_basics",
        26,
        "POST",
        f"{_T}:correct-basics",
        "inspection_task.manage",
        (200,),
        request=CorrectBasicsBody,
        response=Sheet,
        conflict=SheetConflict,
    ),
    _e(
        "results.list",
        27,
        "GET",
        f"{_T}/results",
        "inspection_result.read",
        (200,),
        response=ResultSheetOut,
    ),
    _e(
        "results.put",
        28,
        "PUT",
        f"{_T}/results/{{point_id}}",
        "inspection_task.inspect",
        (200, 201),
        request=ResultPut,
        response=ResultOut,
        conflict=ResultConflict,
    ),
    _e(
        "results.bulk_na",
        29,
        "POST",
        f"{_T}/results:bulk-na",
        "inspection_task.inspect",
        (200,),
        request=BulkNaBody,
        response=BulkNaResult,
    ),
    _e(
        "drafts.list",
        30,
        "GET",
        f"{_T}/result-drafts",
        "inspection_task.inspect",
        (200,),
        response=DraftList,
    ),
    _e(
        "drafts.put",
        31,
        "PUT",
        f"{_T}/result-drafts/{{point_id}}",
        "inspection_task.inspect",
        (200, 201),
        request=DraftPut,
        response=DraftOut,
        conflict=DraftConflict,
    ),
    _e(
        "drafts.delete",
        32,
        "DELETE",
        f"{_T}/result-drafts/{{point_id}}",
        "inspection_task.inspect",
        (204,),
        request=DraftDelete,
        conflict=DraftConflict,
    ),
    _e(
        "completion_check.get",
        33,
        "GET",
        "/field/inspection-tasks/{id}/completion-check",
        "inspection_task.inspect",
        (200,),
        response=CompletionCheck,
    ),
    _e(
        "deficiencies.list",
        34,
        "GET",
        f"{_T}/deficiencies",
        "inspection_result.read",
        (200,),
        response=DeficiencyList,
    ),
    _e(
        "deficiencies.create",
        35,
        "POST",
        f"{_T}/results/{{point_id}}/deficiencies",
        "inspection_result.follow_up",
        (201, 200),
        request=DeficiencyCreate,
        response=DeficiencyOut,
        idempotent=True,
    ),
    _e(
        "follow_ups.create",
        36,
        "POST",
        f"{_T}/deficiencies/{{deficiency_id}}/follow-ups",
        "inspection_task.inspect",
        (201, 200),
        request=FollowUpCreate,
        response=FollowUpOut,
        idempotent=True,
    ),
    _e(
        "follow_ups.upload_photo",
        37,
        "POST",
        f"{_T}/deficiencies/{{deficiency_id}}/follow-up-photos",
        "inspection_task.inspect",
        (201, 200),
        request=FollowUpPhotoForm,
        response=FollowUpPhotoReceipt,
        idempotent=True,
        multipart=True,
    ),
    _e(
        "checklists.preview_change",
        38,
        "POST",
        f"{_P}/inspection-items/{{item_id}}:preview-change",
        "project_inspection_item.edit",
        (200,),
        request=ChecklistPreviewBody,
        response=ChecklistPreview,
    ),
    _e(
        "checklists.update",
        39,
        "PATCH",
        f"{_P}/inspection-items/{{item_id}}",
        "project_inspection_item.edit",
        (200,),
        request=ChecklistPatch,
        response=ChecklistOut,
    ),
    _e(
        "summary.get",
        40,
        "GET",
        f"{_P}/workflow-summary",
        "project.read",
        (200,),
        response=WorkflowSummary,
    ),
    _e(
        "intake_quantities.get",
        41,
        "GET",
        f"{_P}/intake-quantities",
        "role:manager|viewer",
        (200,),
        query=IntakeQuantityQuery,
        response=IntakeQuantities,
    ),
    _e(
        "field.sheets.list",
        42,
        "GET",
        "/field/inspection-tasks",
        "inspection_task.inspect",
        (200,),
        query=FieldSheetQuery,
        response=FieldSheetPage,
    ),
    _e(
        "field.sheets.get",
        43,
        "GET",
        "/field/inspection-tasks/{id}",
        "inspection_task.inspect",
        (200,),
        response=FieldSheetDetail,
    ),
    _e(
        "overdue_sheets.list",
        44,
        "GET",
        "/admin/dashboard/overdue-sheets",
        "admin_dashboard.read",
        (200,),
        query=PageQuery,
        response=OverdueSheetPage,
    ),
    _e(
        "sheets.events",
        45,
        "GET",
        f"{_T}/events",
        "inspection_result.read_history",
        (200,),
        query=PageQuery,
        response=SheetEventPage,
    ),
    _e(
        "checklists.list",
        46,
        "GET",
        f"{_P}/inspection-items",
        "project_inspection_item.read",
        (200,),
        query=ChecklistListQuery,
        response=ChecklistPage,
    ),
    _e(
        "checklists.create",
        47,
        "POST",
        f"{_P}/inspection-items",
        "project_inspection_item.edit",
        (201,),
        request=ChecklistCreate,
        response=ChecklistOut,
    ),
    _e(
        "checklists.deactivate",
        48,
        "POST",
        f"{_P}/inspection-items/{{item_id}}:deactivate",
        "project_inspection_item.edit",
        (200,),
        response=ChecklistOut,
    ),
    _e(
        "checklists.activate",
        48,
        "POST",
        f"{_P}/inspection-items/{{item_id}}:activate",
        "project_inspection_item.edit",
        (200,),
        response=ChecklistOut,
    ),
    _e(
        "checklists.delete",
        49,
        "DELETE",
        f"{_P}/inspection-items/{{item_id}}",
        "project_inspection_item.edit",
        (204,),
    ),
    _e(
        "checklists.apply_template",
        50,
        "POST",
        f"{_P}/inspection-items:apply-template",
        "template.apply",
        (201,),
        request=ApplyTemplateBody,
        response=AppliedChecklistList,
    ),
    _e(
        "templates.list",
        51,
        "GET",
        f"{_P}/templates",
        "template.apply",
        (200,),
        query=TemplateListQuery,
        response=TemplateOptionPage,
    ),
    _e(
        "checklists.sheets",
        52,
        "GET",
        f"{_P}/inspection-items/{{item_id}}/tasks",
        "project_inspection_item.read",
        (200,),
        query=PageQuery,
        response=ChecklistSheetPage,
    ),
)

# 傳輸層的錯誤封包，供契約測試與前端驗證錯誤回應的形狀。
ERROR_MODELS: tuple[type[BaseModel], ...] = (
    ErrorEnvelope,
    SheetConflict,
    ResultConflict,
    DraftConflict,
)
