"""Single write entry point for ``AuditLog`` rows, and the event
catalog it writes against (ALG-R05~ALG-R17, plan.md T2, issue #216).

:func:`record_audit_event` is the only place in the codebase that
constructs an ``AuditLog`` (ALG-R05): a caller passes only the event
code, the entity's id, and its ``before``/``after`` content --
``created_by`` comes from
:func:`app.services.operator.get_current_operator` (or, for a
"系統事件", the same built-in-admin lookup ``get_current_operator``
itself uses outside of a request -- see :func:`_resolve_system_operator`)
and ``created_at`` from :func:`app.db.clock.utc_now`, neither of
which the caller may override (there is no ``created_by=``/
``created_at=`` parameter at all, not merely one that is ignored).
``entity_type`` is not a parameter either: it comes from whichever
catalog entry ``event_type`` names.
Callers pass ``project_id`` for events with project context (ALG-R24),
independent of fields present in ``before`` or ``after``; events without
project context leave it null. 標為 ``project_scoped`` 的專案事件缺少
``project_id`` 時會被拒絕（:class:`MissingProjectAuditEventError`），
一般寫入與延後寫入兩條路徑皆然。

The event catalog (:func:`register_audit_event`, ``_EVENT_CATALOG``)
is how ALG-R13 lets other specs (``external-identity-sync``) add new
event codes without a schema change: each entry only declares an
event code, the ``entity_type`` it records, its kind (a 新增/修改/刪除
event has a different required shape -- ALG-R09), the fields
``before``/``after`` may contain, which of those fields are "一律記錄"
(required in a 修改 event's ``before``/``after`` even when unchanged),
and two flags (ALG-R15, ALG-R16):

- ``system_event``: ``created_by`` is always the built-in ``admin``
  (``is_system = True``), regardless of request scope or who (if
  anyone) is logged in -- for an event a system process raises with
  nobody logged in (``user.locked``, AUT-R28).
- ``always_write``: skips ALG-R09's "只記有變動的欄位"/"無變動不寫" --
  every declared field must be present on both sides and is recorded
  even when unchanged (``user.password_set``: the difference is in
  the password hash, which must never be recorded at all, ALG-R08).

A third, narrower flag, ``before_optional``, only matters for a 修改
event: normally both ``before``/``after`` must be present (ALG-R09),
but spec.md's "``authentication`` 事件" table reads "之前沒有密碼時
為空值" the same way it reads a 新增 event's own "before 為空值" --
the *whole* ``before`` is ``None``, not a present dict with a
``None``-valued field (``user.password_set``: a user who never had a
password before has no prior ``is_temporary`` flag to report at
all). ``before_optional`` lets ``record_audit_event`` accept
``before=None`` for such an event while still requiring ``after``
(which must then carry every declared field, since it is the only
side with content); every other 修改 event still rejects
``before=None``. A declared field's *value* is never allowed to be
``None`` on either side, whether ``before_optional`` applies or not
-- see :func:`_validate_no_null_field_values`.

``docs/specs/audit-log/spec.md``'s "第一批事件" and "``authentication``
事件" tables are registered at the bottom of this module; a caller
elsewhere in the codebase (e.g. ``domain-model`` T7 issue #135,
``authentication`` T6/T8/T11) only ever calls
:func:`record_audit_event`, never touches ``_EVENT_CATALOG`` itself.
This module only registers the two ``authentication`` event codes
(ALG-R17) -- writing them at the actual set-password/lock-account
call sites is ``authentication``'s own T6/T8/T11 (issue #216's plan.md
explicitly excludes those call sites from this task).

Kept intentionally free of any import from ``app.api``: per
``app/services/operator.py``'s ``OperatorNotAuthenticatedError``
docstring, the Service layer must not depend on the API layer, so
:func:`_format_datetime` below duplicates (rather than imports)
``app/api/time_format.py``'s ``format_utc`` -- see that function's
docstring for why.
"""

import logging
import re
import uuid
from collections.abc import Iterable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from enum import StrEnum
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from app.db import clock
from app.db.engine import get_session_factory
from app.models import AuditLog, Company, User
from app.services.operator import (
    OperatorNotFoundError,
    get_current_operator,
    get_system_operator,
)

# ALG-R07: an event code's format, e.g. ``role.updated`` or
# ``project_member.roles_changed``. The segment before the dot is
# the "資料" segment and must equal the event's ``entity_type``
# (checked in :func:`register_audit_event`, not by this regex).
_EVENT_TYPE_RE = re.compile(r"^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$")

# ALG-R08: no event may declare a field whose name contains any of
# these (case-insensitive) -- a password, password hash, or session
# value must never reach ``before``/``after``, however it is named.
_FORBIDDEN_FIELD_SUBSTRINGS = ("password", "secret", "token", "session")


class AuditEventKind(StrEnum):
    """Which of ALG-R09's three shapes an event's ``before``/
    ``after`` must follow: 新增 (``before`` is ``None``), 修改 (both
    sides present, only changed fields plus any "一律記錄" fields),
    刪除 (``after`` is ``None``).
    """

    CREATED = "created"
    UPDATED = "updated"
    DELETED = "deleted"


@dataclass(frozen=True)
class AuditEventDefinition:
    """One event catalog entry (ALG-R11's "事件目錄"). ``fields`` is
    every field name this event's ``before``/``after`` may contain;
    ``always_recorded`` (a subset of ``fields``) lists which of them
    a 修改 event must include even when unchanged. ``system_event``
    and ``always_write`` are ALG-R15/ALG-R16's two flags;
    ``before_optional`` is a third, narrower one -- see this module's
    docstring. ``project_scoped`` 用於避免 append-only 紀錄遺失
    ALG-R24 規定的專案脈絡。
    """

    event_type: str
    entity_type: str
    kind: AuditEventKind
    fields: frozenset[str]
    always_recorded: frozenset[str] = field(default_factory=frozenset)
    optional_fields: frozenset[str] = field(default_factory=frozenset)
    system_event: bool = False
    allow_system_event: bool = False
    always_write: bool = False
    before_optional: bool = False
    project_scoped: bool = False
    nullable_fields: frozenset[str] = field(default_factory=frozenset)


_EVENT_CATALOG: dict[str, AuditEventDefinition] = {}
_PENDING_AUDIT_EVENTS_KEY = "pending_independent_audit_events"
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class _PendingAuditEvent:
    engine: Any
    event_type: str
    entity_id: uuid.UUID
    before: Mapping[str, Any] | None
    after: Mapping[str, Any] | None
    system_event: bool
    project_id: uuid.UUID | None
    audit_log_id: uuid.UUID
    operator_id: uuid.UUID | None
    actor_snapshot: str | None


def begin_pending_independent_audit_events(
    session: Session,
) -> list[_PendingAuditEvent]:
    """Create a session queue flushed after rollback by the unit of work."""
    pending: list[_PendingAuditEvent] = []
    session.info[_PENDING_AUDIT_EVENTS_KEY] = pending
    return pending


def reset_pending_independent_audit_events(session: Session) -> None:
    session.info.pop(_PENDING_AUDIT_EVENTS_KEY, None)


def flush_pending_independent_audit_events(
    pending: list[_PendingAuditEvent],
) -> None:
    """Persist queued security events in independent transactions."""
    for item in pending:
        try:
            _write_independent_audit_event(item)
        except Exception:
            # The original rejection must remain the response. A failed
            # security-event write is logged for operational follow-up.
            logger.exception(
                "Failed to write independent audit event %s",
                item.event_type,
            )


class AuditEventRegistrationError(ValueError):
    """Base class for every rejection :func:`register_audit_event`
    raises; the event is not added to the catalog.
    """


class AuditEventAlreadyRegisteredError(AuditEventRegistrationError):
    """ALG-R13: two callers tried to register the same event code."""


class InvalidAuditEventDefinitionError(AuditEventRegistrationError):
    """The event code's format (ALG-R07), its "資料" segment against
    ``entity_type``, its ``always_recorded``/``fields`` relationship,
    or one of its field names (ALG-R08) is invalid.
    """


def register_audit_event(
    event_type: str,
    *,
    entity_type: str,
    kind: AuditEventKind,
    fields: Iterable[str],
    always_recorded: Iterable[str] = (),
    optional_fields: Iterable[str] = (),
    system_event: bool = False,
    allow_system_event: bool = False,
    always_write: bool = False,
    before_optional: bool = False,
    project_scoped: bool = False,
    nullable_fields: Iterable[str] = (),
) -> None:
    """Add one event to the catalog (ALG-R11, ALG-R13): other specs
    (``external-identity-sync``) call this to register their own
    event codes without any change to this module or a migration.
    ``system_event`` and ``always_write`` are ALG-R15/ALG-R16's two
    flags; ``before_optional`` is a third, narrower one (see this
    module's docstring); all three default to ``False``.
    ``project_scoped`` 也預設為 ``False``；具專案脈絡時應標記，
    避免 append-only 紀錄遺失 ALG-R24 規定的專案 UUID。
    ``before_optional`` is only meaningful on a 修改 (``kind=
    AuditEventKind.UPDATED``) event -- a 新增 event's ``before`` is
    already always ``None`` (ALG-R09), and a 刪除 event has no
    ``after`` to fall back on.

    Raises:
        AuditEventAlreadyRegisteredError: ``event_type`` is already
            registered.
        InvalidAuditEventDefinitionError: ``event_type`` does not
            match ALG-R07's ``^[a-z][a-z0-9_]*\\.[a-z][a-z0-9_]*$``
            format, its "資料" segment does not equal ``entity_type``,
            ``always_recorded`` is not a subset of ``fields``,
            ``before_optional`` is set on a non-修改 event, or any
            field name contains ``password``/``secret``/``token``/
            ``session`` (case-insensitive, ALG-R08).
    """
    if event_type in _EVENT_CATALOG:
        raise AuditEventAlreadyRegisteredError(
            f"{event_type!r} is already registered (ALG-R13)"
        )
    if not _EVENT_TYPE_RE.match(event_type):
        raise InvalidAuditEventDefinitionError(
            f"{event_type!r} does not match ALG-R07's "
            r"^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$ format"
        )
    data_segment = event_type.split(".", 1)[0]
    if data_segment != entity_type:
        raise InvalidAuditEventDefinitionError(
            f"{event_type!r}: the 資料 segment {data_segment!r} must "
            f"equal entity_type {entity_type!r} (ALG-R07)"
        )
    if before_optional and kind is not AuditEventKind.UPDATED:
        raise InvalidAuditEventDefinitionError(
            f"{event_type!r}: before_optional only applies to a 修改 "
            "event (kind=AuditEventKind.UPDATED)"
        )

    fields_set = frozenset(fields)
    always_recorded_set = frozenset(always_recorded)
    optional_fields_set = frozenset(optional_fields)
    nullable_fields_set = frozenset(nullable_fields)
    if not always_recorded_set <= fields_set:
        raise InvalidAuditEventDefinitionError(
            f"{event_type!r}: always_recorded {sorted(always_recorded_set)} "
            f"must be a subset of fields {sorted(fields_set)}"
        )
    if not optional_fields_set <= fields_set:
        raise InvalidAuditEventDefinitionError(
            f"{event_type!r}: optional_fields must be declared fields"
        )
    if not nullable_fields_set <= fields_set:
        raise InvalidAuditEventDefinitionError(
            f"{event_type!r}: nullable_fields must be declared fields"
        )
    for field_name in fields_set:
        lowered = field_name.lower()
        if any(bad in lowered for bad in _FORBIDDEN_FIELD_SUBSTRINGS):
            raise InvalidAuditEventDefinitionError(
                f"{event_type!r}: field {field_name!r} looks like it "
                "would hold a password/secret/token/session value "
                "(ALG-R08); it must not be declared"
            )

    _EVENT_CATALOG[event_type] = AuditEventDefinition(
        event_type=event_type,
        entity_type=entity_type,
        kind=kind,
        fields=fields_set,
        always_recorded=always_recorded_set,
        optional_fields=optional_fields_set,
        system_event=system_event,
        allow_system_event=allow_system_event,
        always_write=always_write,
        before_optional=before_optional,
        project_scoped=project_scoped,
        nullable_fields=nullable_fields_set,
    )


class AuditEventError(ValueError):
    """Base class for every rejection :func:`record_audit_event`
    raises (ALG-R05~ALG-R09, ALG-R15~ALG-R17): the write is refused
    before
    ``session.add``/``session.flush`` ever run, so no row is added
    and (ALG-R06) the surrounding transaction is free to roll back
    whatever else it was doing.
    """


class UnregisteredAuditEventError(AuditEventError):
    """ALG-R07: ``event_type`` was never registered."""


class MissingProjectAuditEventError(AuditEventError):
    """ALG-R24：``project_scoped`` 事件缺少 ``project_id``。"""


def _require_project_id(
    definition: AuditEventDefinition, project_id: uuid.UUID | None
) -> None:
    """在寫入或延後寫入前拒絕缺少的專案脈絡，避免空值紀錄無法回補。"""
    if definition.project_scoped and project_id is None:
        raise MissingProjectAuditEventError(
            f"{definition.event_type!r} requires project_id (ALG-R24)"
        )


class UndeclaredAuditFieldError(AuditEventError):
    """ALG-R08: ``before``/``after`` names a field this event's
    catalog entry did not declare.
    """


class InvalidAuditEventShapeError(AuditEventError):
    """ALG-R09: ``before``/``after``'s shape does not match the
    event's kind (新增/修改/刪除), or a 修改 event is missing one of
    its "一律記錄" fields.
    """


class UnchangedAuditFieldError(AuditEventError):
    """ALG-R09's "應不寫": a 修改 event's ``before``/``after`` are
    identical after normalization, or a field that is not "一律記錄"
    has the same value on both sides. A 修改 event must record only
    the fields that actually changed, plus whichever fields the
    catalog marks "一律記錄" -- this is a deliberately strict reading
    of ALG-R09's "應", not merely "應 not write" the whole row.
    """


def _format_datetime(value: datetime) -> str:
    """API-R09's UTC, whole-second, ``Z``-suffixed format -- see this
    module's docstring for why this duplicates rather than imports
    ``app/api/time_format.py``'s ``format_utc``.
    """
    if value.tzinfo is None:
        raise ValueError("audit event datetime values must be timezone-aware")
    truncated = value.astimezone(UTC).replace(microsecond=0)
    return truncated.strftime("%Y-%m-%dT%H:%M:%SZ")


def _normalize_value(value: Any) -> Any:
    """ALG-R10: a ``uuid.UUID`` becomes a string; a ``datetime``
    becomes an API-R09 string; a ``set``/``frozenset``/``list``/
    ``tuple`` becomes a sorted array of its (recursively normalized)
    elements. Anything else (``str``, ``bool``, ``int``, ...) passes
    through unchanged -- notably, a collection of permission codes is
    only ever sorted here, never looked up against anything (that
    check belongs to the bind layer, issue #131).
    """
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, datetime):
        return _format_datetime(value)
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, set | frozenset | list | tuple):
        return sorted(_normalize_value(item) for item in value)
    return value


def _normalize_payload(
    payload: Mapping[str, Any] | None,
) -> dict[str, Any] | None:
    if payload is None:
        return None
    return {key: _normalize_value(value) for key, value in payload.items()}


def _validate_fields(
    definition: AuditEventDefinition,
    before: dict[str, Any] | None,
    after: dict[str, Any] | None,
) -> None:
    for payload in (before, after):
        if payload is None:
            continue
        extra = set(payload) - definition.fields
        if extra:
            raise UndeclaredAuditFieldError(
                f"{definition.event_type}: field(s) {sorted(extra)} are "
                "not declared for this event (ALG-R08)"
            )


def _validate_no_null_field_values(
    definition: AuditEventDefinition,
    before: dict[str, Any] | None,
    after: dict[str, Any] | None,
) -> None:
    """A present ``before``/``after`` dict's fields must never carry
    a Python ``None`` value: "this field has no value" is already
    spelled by omitting the whole ``before``/``after`` (a 新增/刪除
    event, or -- for ``before_optional`` -- a 修改 event with no
    prior state at all), so a ``None``-valued field would be a
    second, redundant way to say the same thing. This is what keeps
    ``user.password_set``'s ``is_temporary`` a plain ``bool`` on
    every row that has one at all, rather than sometimes a ``bool``
    and sometimes ``None``.

    The opt-in ``nullable_fields`` exception lets
    ``user.company_changed`` record unlinked company and personnel
    fields as null on either side without changing other events.
    """
    for payload in (before, after):
        if payload is None:
            continue
        for field_name, value in payload.items():
            if value is None and field_name not in definition.nullable_fields:
                raise InvalidAuditEventShapeError(
                    f"{definition.event_type}: field {field_name!r} "
                    "must not be None -- omit the whole before/after "
                    "instead of recording a null field value (ALG-R09)"
                )


def _reject_unchanged_update(
    definition: AuditEventDefinition,
    before: dict[str, Any],
    after: dict[str, Any],
) -> None:
    """拒絕沒有變動的修改事件（ALG-R09）。

    修改事件只准記有變動的欄位，所以前後完全相同、或共同欄位中有值
    沒變就拒絕；目錄標為「一律記錄」的欄位不受此限。
    「每次都寫」的事件（ALG-R16）不會呼叫這裡。
    """
    if before == after:
        raise UnchangedAuditFieldError(
            f"{definition.event_type}: before and after are identical "
            "after normalization (ALG-R09)"
        )
    for field_name in before.keys() & after.keys():
        if field_name in definition.always_recorded:
            continue
        if before[field_name] == after[field_name]:
            raise UnchangedAuditFieldError(
                f"{definition.event_type}: field {field_name!r} did not "
                "change -- a 修改 event may only record changed fields "
                "(ALG-R09)"
            )


def _validate_shape(
    definition: AuditEventDefinition,
    before: dict[str, Any] | None,
    after: dict[str, Any] | None,
) -> None:
    """依事件種類檢查 ``before`` 與 ``after`` 的形狀（ALG-R09）。

    新增事件 ``before`` 必須為空、刪除事件 ``after`` 必須為空，缺少
    目錄宣告的必要欄位就拒絕（ALG-R11）；修改事件須兩側都有，且一律
    記錄的欄位要同時出現（ALG-R16 的「每次都寫」事件則要求全部宣告
    欄位）。``before_optional`` 的事件允許沒有 ``before``，此時
    ``after`` 要帶齊所有欄位。
    """
    if definition.kind is AuditEventKind.CREATED:
        if before is not None:
            raise InvalidAuditEventShapeError(
                f"{definition.event_type}: a 新增 event's before must "
                "be None (ALG-R09)"
            )
        if after is None:
            raise InvalidAuditEventShapeError(
                f"{definition.event_type}: a 新增 event's after must "
                "not be None (ALG-R09)"
            )
        missing = definition.fields - definition.optional_fields - after.keys()
        if missing:
            raise InvalidAuditEventShapeError(
                f"{definition.event_type}: field(s) {sorted(missing)} "
                "must be present in after (ALG-R09, ALG-R11)"
            )
    elif definition.kind is AuditEventKind.DELETED:
        if after is not None:
            raise InvalidAuditEventShapeError(
                f"{definition.event_type}: a 刪除 event's after must "
                "be None (ALG-R09)"
            )
        if before is None:
            raise InvalidAuditEventShapeError(
                f"{definition.event_type}: a 刪除 event's before must "
                "not be None (ALG-R09)"
            )
        required = definition.fields - definition.optional_fields
        missing = required - before.keys()
        if missing:
            raise InvalidAuditEventShapeError(
                f"{definition.event_type}: field(s) {sorted(missing)} "
                "must be present in before (ALG-R09, ALG-R11)"
            )
    else:
        if after is None:
            raise InvalidAuditEventShapeError(
                f"{definition.event_type}: a 修改 event's after must "
                "not be None (ALG-R09)"
            )
        if before is None:
            if not definition.before_optional:
                raise InvalidAuditEventShapeError(
                    f"{definition.event_type}: a 修改 event needs both "
                    "before and after (ALG-R09)"
                )
            # before_optional: before's absence means "no prior
            # state to report" (e.g. no password set yet), not "no
            # change" -- after is the only side with content, so it
            # alone must carry every declared field.
            missing = definition.fields - after.keys()
            if missing:
                raise InvalidAuditEventShapeError(
                    f"{definition.event_type}: field(s) "
                    f"{sorted(missing)} must be present in after "
                    "when before is None (ALG-R09, before_optional)"
                )
            return
        # ALG-R16: an "每次都寫" event requires every declared field
        # present on both sides (not only its "一律記錄" subset), since
        # none of them can be dropped for being unchanged.
        required = definition.always_recorded
        if definition.always_write:
            required = required | definition.fields
        missing = required - (before.keys() & after.keys())
        if missing:
            raise InvalidAuditEventShapeError(
                f"{definition.event_type}: field(s) {sorted(missing)} "
                "must be present in both before and after (ALG-R11, "
                "ALG-R16)"
            )
        if not definition.always_write:
            _reject_unchanged_update(definition, before, after)


def _resolve_system_operator(session: Session) -> User:
    """ALG-R15's operator for a "系統事件": the built-in system
    account (``is_system = True``), resolved exactly like
    :func:`app.services.operator.get_current_operator` already does
    for its own "outside of any request" fallback -- reusing that
    function's own exceptions
    (:class:`app.services.operator.OperatorNotFoundError`,
    :class:`app.services.operator.MultipleOperatorsFoundError`)
    rather than inventing new ones, so a system event's "not found"/
    "more than one" failure looks identical to the ordinary
    fallback's.

    Deliberately does not call :func:`get_current_operator` itself:
    that function only reaches this same query when
    ``in_request_scope()`` is ``False``, but ALG-R15 requires the
    built-in ``admin`` even *inside* a request (bound to a logged-in
    user or not) -- ``user.locked`` is written while handling an
    anonymous login request.
    """
    return get_system_operator(session)


def _format_actor_snapshot(session: Session, operator: User) -> str:
    """依 ALG-R29 保存操作者當下可辨識的姓名、身分與單位。"""
    name_zh = operator.name_zh or ""
    has_name = bool(name_zh.strip())
    name = name_zh if has_name else operator.username
    company_name = None
    if operator.company_id is not None:
        company_name = session.scalar(
            select(Company.name).where(Company.id == operator.company_id)
        )

    if operator.is_external_collaborator:
        if company_name is None:
            if has_name:
                return "外部協作人員（未填單位）"
            return name
        return f"{name}．外部協作人員．{company_name}"
    if company_name is None:
        return name
    return f"{name}．{company_name}"


_BATCH_ACTOR_KEY = "batch_audit_actor_snapshots"


@contextmanager
def batch_actor_snapshots(session: Session) -> Iterator[None]:
    """同一次批次操作共用操作者快照；不快取權限，退出即清除。"""
    previous = session.info.get(_BATCH_ACTOR_KEY)
    session.info[_BATCH_ACTOR_KEY] = {}
    try:
        yield
    finally:
        if previous is None:
            session.info.pop(_BATCH_ACTOR_KEY, None)
        else:
            session.info[_BATCH_ACTOR_KEY] = previous


def record_audit_event(
    session: Session,
    event_type: str,
    *,
    entity_id: uuid.UUID,
    before: Mapping[str, Any] | None,
    after: Mapping[str, Any] | None,
    system_event: bool = False,
    project_id: uuid.UUID | None = None,
    task_id: uuid.UUID | None = None,
) -> AuditLog:
    """Write one audit event in the caller's transaction (ALG-R05).

    Raises:
        MissingProjectAuditEventError: 事件標為 ``project_scoped``
            但未提供 ``project_id``（ALG-R24）；在查找操作者與寫入
            前就拒絕，不留任何紀錄。
        AuditEventError: 其餘子類別的拋出條件見
            :func:`_record_audit_event`。
    """
    return _record_audit_event(
        session,
        event_type,
        entity_id=entity_id,
        before=before,
        after=after,
        system_event=system_event,
        project_id=project_id,
        task_id=task_id,
        audit_log_id=None,
    )


def _record_audit_event(
    session: Session,
    event_type: str,
    *,
    entity_id: uuid.UUID,
    before: Mapping[str, Any] | None,
    after: Mapping[str, Any] | None,
    system_event: bool = False,
    project_id: uuid.UUID | None = None,
    task_id: uuid.UUID | None = None,
    audit_log_id: uuid.UUID | None = None,
    operator_id: uuid.UUID | None = None,
    actor_snapshot: str | None = None,
) -> AuditLog:
    """依 ALG-R05 單一入口寫入 AuditLog 紀錄。

    entity_type 由 event_type 的目錄定義，不接受呼叫端傳入。
    created_by 取自目前操作者或系統事件的內建管理者；
    created_at 取自 app.db.clock.utc_now；
    actor_snapshot 依 ALG-R29 擷取同一操作者的當下資料。
    呼叫端不得覆寫這些欄位。

    project_id 記錄事件發生當下的專案（ALG-R24），即使 before 或
    after 沒有該欄位；沒有專案脈絡時留為 None。

    本函式只呼叫 session.flush()（ALG-R06）。是否提交或回滾，
    由呼叫端的交易 app.db.unit_of_work 決定，並與其他變更一起處理。

    Raises:
        UnregisteredAuditEventError: event_type 未登記於事件目錄
            （ALG-R07）。
        UndeclaredAuditFieldError: before 或 after 使用事件未宣告的
            欄位（ALG-R08）。
        MissingProjectAuditEventError: 事件標為 project_scoped，但
            project_id 為 None（ALG-R24）；會在查找操作者或修改
            session 前拒絕。
        InvalidAuditEventShapeError: before 或 after 的形狀不符事件
            種類、缺少「一律記錄」欄位，或已宣告欄位值為 None
            （ALG-R09）。
        UnchangedAuditFieldError: 修改事件的前後值相同，或一般欄位
            沒有變動（ALG-R09）。
        app.services.operator.OperatorNotAuthenticatedError: HTTP 請求
            中沒有登入操作者（ALG-R05、AUT-R09）。
        app.services.operator.OperatorNotFoundError:
        app.services.operator.MultipleOperatorsFoundError: 目前操作者
            查找失敗，詳見
            app.services.operator.get_current_operator。
    """
    definition = _EVENT_CATALOG.get(event_type)
    if definition is None:
        raise UnregisteredAuditEventError(
            f"{event_type!r} is not a registered audit event (ALG-R07)"
        )

    # ALG-R24：在查找操作者或變更 session 前拒絕，避免留下副作用。
    _require_project_id(definition, project_id)

    normalized_before = _normalize_payload(before)
    normalized_after = _normalize_payload(after)

    _validate_fields(definition, normalized_before, normalized_after)
    _validate_no_null_field_values(
        definition, normalized_before, normalized_after
    )
    _validate_shape(definition, normalized_before, normalized_after)

    if system_event and not (
        definition.system_event or definition.allow_system_event
    ):
        raise InvalidAuditEventDefinitionError(
            f"{event_type!r} cannot be declared as a system event"
        )

    operator = (
        session.get(User, operator_id)
        if operator_id is not None
        else (
            _resolve_system_operator(session)
            if definition.system_event or system_event
            else get_current_operator(session)
        )
    )
    if operator is None:
        raise OperatorNotFoundError(
            f"Audit operator {operator_id} does not exist"
        )
    if actor_snapshot is None:
        snapshots = session.info.get(_BATCH_ACTOR_KEY)
        if snapshots is None:
            actor_snapshot = _format_actor_snapshot(session, operator)
        else:
            if operator.id not in snapshots:
                snapshots[operator.id] = _format_actor_snapshot(
                    session, operator
                )
            actor_snapshot = snapshots[operator.id]
    log_values = dict(
        created_at=clock.utc_now(),
        created_by=operator.id,
        actor_snapshot=actor_snapshot,
        project_id=project_id,
        task_id=task_id,
        event_type=event_type,
        entity_type=definition.entity_type,
        entity_id=entity_id,
        before=normalized_before,
        after=normalized_after,
    )
    if audit_log_id is not None:
        log_values["id"] = audit_log_id
    log = AuditLog(**log_values)
    session.add(log)
    session.flush()
    return log


def record_audit_event_in_independent_transaction(
    session: Session,
    event_type: str,
    *,
    entity_id: uuid.UUID,
    before: Mapping[str, Any] | None,
    after: Mapping[str, Any] | None,
    system_event: bool = False,
    project_id: uuid.UUID | None = None,
) -> uuid.UUID:
    """Write a security event independently of the caller's transaction.

    In a request unit of work, validate and queue the event immediately;
    it is written only if the request fails, after the unit of work rolls
    back. A successful request discards the queue. Outside that queue, the
    event is written immediately using an independent session. On SQLite,
    an already-flushed non-unit-of-work session can still hold the write
    lock and self-block that immediate path; use the request unit of work
    for denied writes. The passed session supplies the target engine only;
    its pending writes and transaction are untouched.
    ALG-R24 要求延後寫入前先驗證專案脈絡，避免請求失敗後才在 flush
    階段靜默丟棄無效的安全事件。

    Raises:
        UnregisteredAuditEventError: ``event_type`` 未登記（ALG-R07）。
        MissingProjectAuditEventError: 事件標為 ``project_scoped`` 但
            ``project_id`` 為 ``None``（ALG-R24）；無論有無延後寫入
            佇列都在寫入與入佇列之前拒絕。
        AuditEventError: 欄位與形狀驗證失敗時的其餘子類別，見
            :func:`_record_audit_event`。
    """
    bind = session.get_bind()
    engine = bind.engine if isinstance(bind, Connection) else bind
    pending = session.info.get(_PENDING_AUDIT_EVENTS_KEY)
    audit_log_id = uuid.uuid4()
    definition = _EVENT_CATALOG.get(event_type)
    if definition is None:
        raise UnregisteredAuditEventError(
            f"{event_type!r} is not a registered audit event (ALG-R07)"
        )
    # ALG-R24：拒絕事件須在回滾前通過驗證，不能延後寫入缺值事件。
    _require_project_id(definition, project_id)
    normalized_before = _normalize_payload(before)
    normalized_after = _normalize_payload(after)
    _validate_fields(definition, normalized_before, normalized_after)
    _validate_no_null_field_values(
        definition, normalized_before, normalized_after
    )
    _validate_shape(definition, normalized_before, normalized_after)
    if system_event and not (
        definition.system_event or definition.allow_system_event
    ):
        raise InvalidAuditEventDefinitionError(
            f"{event_type!r} cannot be declared as a system event"
        )
    if pending is not None:
        operator = (
            _resolve_system_operator(session)
            if definition.system_event or system_event
            else get_current_operator(session)
        )
        pending.append(
            _PendingAuditEvent(
                engine=engine,
                event_type=event_type,
                entity_id=entity_id,
                before=normalized_before,
                after=normalized_after,
                system_event=system_event,
                project_id=project_id,
                audit_log_id=audit_log_id,
                operator_id=operator.id,
                actor_snapshot=_format_actor_snapshot(session, operator),
            )
        )
        return audit_log_id
    item = _PendingAuditEvent(
        engine=engine,
        event_type=event_type,
        entity_id=entity_id,
        before=normalized_before,
        after=normalized_after,
        system_event=system_event,
        project_id=project_id,
        audit_log_id=audit_log_id,
        operator_id=None,
        actor_snapshot=None,
    )
    return _write_independent_audit_event(item)


def _write_independent_audit_event(item: _PendingAuditEvent) -> uuid.UUID:
    """以獨立的資料庫連線與自己的交易寫入一筆已驗證的安全事件。

    與呼叫端的交易無關：呼叫端回滾後事件仍保留（DOM-R22 的安全事件，
    例如被拒絕的授權）。``item`` 已在入口完成驗證與正規化。
    """
    factory = get_session_factory(item.engine)
    with factory.begin() as independent_session:
        log = _record_audit_event(
            independent_session,
            item.event_type,
            entity_id=item.entity_id,
            before=item.before,
            after=item.after,
            system_event=item.system_event,
            project_id=item.project_id,
            audit_log_id=item.audit_log_id,
            operator_id=item.operator_id,
            actor_snapshot=item.actor_snapshot,
        )
        event_id = log.id
    return event_id


def _audit_event_filters(
    *,
    project_id: uuid.UUID | None,
    actor_id: uuid.UUID | None,
    from_time: datetime | None,
    to_time: datetime | None,
    event_type: str | None,
) -> list[Any]:
    """讓紀錄清單與操作者彙總共用同一組篩選條件。"""
    filters = []
    if project_id is not None:
        filters.append(AuditLog.project_id == project_id)
    if actor_id is not None:
        filters.append(AuditLog.created_by == actor_id)
    if from_time is not None:
        filters.append(AuditLog.created_at >= from_time)
    if to_time is not None:
        filters.append(AuditLog.created_at < to_time)
    if event_type is not None:
        filters.append(AuditLog.event_type == event_type)
    return filters


@dataclass(frozen=True)
class AuditActorSummary:
    """操作紀錄依穩定操作者 UUID 彙總後的唯讀資料。"""

    actor_id: uuid.UUID
    actor_snapshot: str
    username: str | None
    is_deleted: bool
    count: int
    last_at: datetime


def query_audit_actors(
    session: Session,
    *,
    project_id: uuid.UUID | None,
    actor_id: uuid.UUID | None,
    from_time: datetime | None,
    to_time: datetime | None,
    event_type: str | None,
    cursor_key: tuple[datetime, uuid.UUID] | None,
    limit: int,
) -> tuple[list[AuditActorSummary], bool]:
    """回傳符合篩選的操作者摘要與最新快照。

    兩個容易被誤改的地方：

    - 筆數用視窗函式 ``count() over (partition by created_by)`` 在
      cursor 過濾**之前**算好。cursor 只決定「這一頁從哪個操作者
      開始」，若先套 cursor 再數，翻到後面頁的操作者筆數會被截斷，
      和同篩選下的紀錄清單總數對不上（ALG-R37）。
    - 姓名快照取 ``row_number() = 1``（依 ``created_at, id`` 降冪的
      最新一筆），而不是 ``max(actor_snapshot)``：操作者改名後舊事件
      保留當時姓名，要顯示的是符合篩選的「最新」事件所記的姓名。
    """
    filters = _audit_event_filters(
        project_id=project_id,
        actor_id=actor_id,
        from_time=from_time,
        to_time=to_time,
        event_type=event_type,
    )
    ranked = (
        select(
            AuditLog.created_by.label("actor_id"),
            AuditLog.actor_snapshot.label("actor_snapshot"),
            AuditLog.created_at.label("last_at"),
            func.count()
            .over(partition_by=AuditLog.created_by)
            .label("event_count"),
            func.row_number()
            .over(
                partition_by=AuditLog.created_by,
                order_by=(AuditLog.created_at.desc(), AuditLog.id.desc()),
            )
            .label("actor_rank"),
        )
        .where(*filters)
        .subquery()
    )
    statement = (
        select(
            ranked.c.actor_id,
            ranked.c.actor_snapshot,
            User.username,
            User.deleted_at,
            ranked.c.event_count,
            ranked.c.last_at,
        )
        .join(User, User.id == ranked.c.actor_id)
        .where(ranked.c.actor_rank == 1)
    )
    if cursor_key is not None:
        statement = statement.where(
            or_(
                ranked.c.last_at < cursor_key[0],
                and_(
                    ranked.c.last_at == cursor_key[0],
                    ranked.c.actor_id < cursor_key[1],
                ),
            )
        )
    statement = statement.order_by(
        ranked.c.last_at.desc(), ranked.c.actor_id.desc()
    ).limit(limit + 1)
    rows = list(session.execute(statement))
    summaries = [
        AuditActorSummary(
            actor_id=row.actor_id,
            actor_snapshot=row.actor_snapshot,
            username=row.username if row.deleted_at is None else None,
            is_deleted=row.deleted_at is not None,
            count=row.event_count,
            last_at=row.last_at,
        )
        for row in rows[:limit]
    ]
    return summaries, len(rows) > limit


def query_audit_events(
    session: Session,
    *,
    project_id: uuid.UUID | None,
    actor_id: uuid.UUID | None,
    from_time: datetime | None,
    to_time: datetime | None,
    event_type: str | None,
    cursor_key: tuple[datetime, uuid.UUID] | None,
    limit: int,
) -> tuple[list[AuditLog], bool]:
    """Read one stable, descending page without changing audit rows."""
    filters = _audit_event_filters(
        project_id=project_id,
        actor_id=actor_id,
        from_time=from_time,
        to_time=to_time,
        event_type=event_type,
    )
    if cursor_key is not None:
        filters.append(
            or_(
                AuditLog.created_at < cursor_key[0],
                and_(
                    AuditLog.created_at == cursor_key[0],
                    AuditLog.id < cursor_key[1],
                ),
            )
        )
    statement = (
        select(AuditLog)
        .where(*filters)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .limit(limit + 1)
    )
    rows = list(session.scalars(statement))
    return rows[:limit], len(rows) > limit


# 第一批事件 (docs/specs/audit-log/spec.md#第一批事件, ALG-R11).
register_audit_event(
    "role.created",
    entity_type="role",
    kind=AuditEventKind.CREATED,
    fields=("name", "permission_codes"),
)
register_audit_event(
    "role.updated",
    entity_type="role",
    kind=AuditEventKind.UPDATED,
    fields=(
        "name",
        "permission_codes",
        "is_assignable",
        "is_external_allowed",
    ),
)
register_audit_event(
    "role.deleted",
    entity_type="role",
    kind=AuditEventKind.DELETED,
    fields=("name", "permission_codes", "project_member_ids"),
)
# ALG-R24：成員角色變更與移除後，仍須保留其所屬專案。
register_audit_event(
    "project_member.roles_changed",
    entity_type="project_member",
    kind=AuditEventKind.UPDATED,
    # P3（#1075）起每位成員只有一個固定角色，新事件寫 ``role``（首次
    # 加入時 before 為空值）；舊事件的 ``role_ids`` 陣列保留原樣可讀。
    fields=("role_ids", "role", "project_id", "user_id", "reason"),
    always_recorded=("project_id", "user_id"),
    optional_fields=("role_ids", "role", "reason"),
    nullable_fields=("role",),
    project_scoped=True,
)
register_audit_event(
    "project_member.removed",
    entity_type="project_member",
    kind=AuditEventKind.DELETED,
    fields=("project_id", "user_id", "role_ids", "role", "reason"),
    optional_fields=("role_ids", "role", "reason"),
    nullable_fields=("role",),
    project_scoped=True,
)
# 負責人裁定 1：補指定經理，記錄指定者；非成員自動加入。
register_audit_event(
    "project.manager_assigned",
    entity_type="project",
    kind=AuditEventKind.CREATED,
    fields=("user_id", "assigned_by", "was_member", "previous_role"),
    optional_fields=("previous_role",),
    nullable_fields=("previous_role",),
    project_scoped=True,
)
# ALG-R26：專案經理責任轉移，與兩位成員的角色變更同一交易。
register_audit_event(
    "project.manager_transferred",
    entity_type="project",
    kind=AuditEventKind.UPDATED,
    fields=("from_user_id", "to_user_id", "from_role", "to_role", "reason"),
    always_recorded=("from_user_id", "to_user_id", "from_role", "to_role"),
    optional_fields=("reason",),
    nullable_fields=("from_role", "to_role"),
    project_scoped=True,
)
register_audit_event(
    "user.deleted",
    entity_type="user",
    kind=AuditEventKind.DELETED,
    fields=(
        "username",
        "name_zh",
        "branch",
        "company_id",
        "deleted_at",
        "cleared_fields",
    ),
    nullable_fields=("company_id",),
)
register_audit_event(
    "company.deleted",
    entity_type="company",
    kind=AuditEventKind.DELETED,
    fields=(
        "name",
        "vendor_code",
        "branch",
        "deleted_at",
        "reference_count",
        "contact_count",
    ),
    nullable_fields=("vendor_code",),
)
register_audit_event(
    "company.active_changed",
    entity_type="company",
    kind=AuditEventKind.UPDATED,
    fields=("is_active", "name", "vendor_code"),
    always_recorded=("name", "vendor_code"),
    nullable_fields=("vendor_code",),
)
register_audit_event(
    "user.management_right_changed",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=("management_rights",),
)
register_audit_event(
    "user.admin_changed",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=("is_admin",),
)
register_audit_event(
    "user.username_changed",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=("username",),
)
register_audit_event(
    "user.email_changed",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=("email",),
)
register_audit_event(
    "user.account_expiry_changed",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=("account_expires_on",),
    nullable_fields=("account_expires_on",),
)
register_audit_event(
    "user.created",
    entity_type="user",
    kind=AuditEventKind.CREATED,
    fields=(
        "username",
        "name_zh",
        "email",
        # 舊事件保留此欄；P3（#1075）起新事件不再寫外部協作旗標。
        "is_external_collaborator",
        "auth_source",
    ),
    optional_fields=("is_external_collaborator",),
)
register_audit_event(
    "user.company_changed",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=("company_id", "employee_no", "department", "location"),
    always_recorded=("company_id", "employee_no", "department", "location"),
    nullable_fields=("company_id", "employee_no", "department", "location"),
)
# ALG-R24：由專案項目建立範本時，須保留來源專案。
register_audit_event(
    "template_item.created_from_project",
    entity_type="template_item",
    kind=AuditEventKind.CREATED,
    fields=("project_id", "project_inspection_item_id", "system_id", "title"),
    project_scoped=True,
)

# `authentication` 事件 (docs/specs/audit-log/spec.md#authentication-事件,
# ALG-R17). Registered here per ALG-R13; written at the actual
# set-password/lock-account call sites by `authentication`'s own
# T6/T8/T11 (issue #216's plan.md excludes those call sites from this
# task).
register_audit_event(
    "user.password_set",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    # "之前沒有密碼時為空值" (spec.md) reads the same way a 新增 event's
    # own "before 為空值" does elsewhere in this same table: the
    # *whole* before is None (before_optional), not a present dict
    # with a None-valued is_temporary -- see this module's docstring
    # and _validate_no_null_field_values.
    fields=("is_temporary",),
    always_write=True,
    before_optional=True,
    allow_system_event=True,
)
register_audit_event(
    "user.locked",
    entity_type="user",
    kind=AuditEventKind.CREATED,
    fields=("locked_until",),
    system_event=True,
)
# 邀請事件（ALG-R40、AUT-R62）：sent／revoked 由管理者的 HTTP 請求
# 寫入；accepted 由 token 證明的本人寫入。欄位只有 ID、狀態與時間。
register_audit_event(
    "user.invitation_sent",
    entity_type="user",
    kind=AuditEventKind.CREATED,
    fields=("invitation_id", "delivery_id", "state", "requested_at"),
)
register_audit_event(
    "user.invitation_accepted",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=("invitation_id", "account_activation", "accepted_at"),
    always_recorded=("invitation_id",),
)
register_audit_event(
    "user.invitation_revoked",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=("invitation_id", "revoked_at"),
    always_recorded=("invitation_id",),
    nullable_fields=("revoked_at",),
)

# Two-layer permission and project events (ALG-R25~ALG-R28, plan.md T6).
# 刻意不標 project_scoped：停用或啟用牽動的專案不只一個
# （restored／removed／demoted_project_ids），沒有單一 project_id。
register_audit_event(
    "user.active_changed",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=(
        "is_active",
        "reason",
        "restored_permission_codes",
        "removed_permission_codes",
        "restored_delegated_modules",
        "removed_delegated_modules",
        "restored_project_ids",
        "removed_project_ids",
        "demoted_project_ids",
        "cleared_task_ids",
    ),
    always_recorded=("is_active",),
    optional_fields=(
        "reason",
        "restored_permission_codes",
        "removed_permission_codes",
        "restored_delegated_modules",
        "removed_delegated_modules",
        "restored_project_ids",
        "removed_project_ids",
        "demoted_project_ids",
        "cleared_task_ids",
    ),
    allow_system_event=True,
)
register_audit_event(
    "user.external_flag_changed",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=("is_external_collaborator",),
)

for _event_type, _entity_type, _kind, _fields, _always in (
    (
        "module_permission.granted",
        "module_permission",
        AuditEventKind.CREATED,
        ("user_id", "permission_code", "module", "source"),
        (),
    ),
    (
        "module_permission.revoked",
        "module_permission",
        AuditEventKind.DELETED,
        ("user_id", "permission_code", "module", "source"),
        (),
    ),
    (
        "module_delegation.granted",
        "module_delegation",
        AuditEventKind.CREATED,
        ("user_id", "module"),
        (),
    ),
    (
        "module_delegation.revoked",
        "module_delegation",
        AuditEventKind.DELETED,
        ("user_id", "module"),
        (),
    ),
    (
        "permission_bundle.created",
        "permission_bundle",
        AuditEventKind.CREATED,
        ("name", "permission_codes"),
        (),
    ),
    (
        "permission_bundle.updated",
        "permission_bundle",
        AuditEventKind.UPDATED,
        ("name", "permission_codes"),
        (),
    ),
    (
        "permission_bundle.deleted",
        "permission_bundle",
        AuditEventKind.DELETED,
        ("name", "permission_codes"),
        (),
    ),
    (
        "permission_bundle.applied",
        "permission_bundle",
        AuditEventKind.CREATED,
        ("user_id", "bundle_id", "bundle_name", "permission_codes"),
        (),
    ),
    (
        "creator_role.changed",
        "creator_role",
        AuditEventKind.UPDATED,
        ("creator_role_id",),
        ("creator_role_id",),
    ),
):
    register_audit_event(
        _event_type,
        entity_type=_entity_type,
        kind=_kind,
        fields=_fields,
        always_recorded=_always,
    )

# ALG-R24：專案建立與修改事件，以專案本身的 UUID 作為脈絡。
register_audit_event(
    "project.created",
    entity_type="project",
    kind=AuditEventKind.CREATED,
    # company_role：開案時選定的本公司角色（DOM-R76）。
    fields=(
        "project_code",
        "name",
        "company_role",
        "creator_role_user_id",
        "manager_user_id",
    ),
    optional_fields=("creator_role_user_id", "manager_user_id"),
    project_scoped=True,
)
register_audit_event(
    "project.updated",
    entity_type="project",
    kind=AuditEventKind.UPDATED,
    fields=(
        "project_code",
        "name",
        "client_name",
        "site_location",
        "company_role",
        # 改本公司角色沿用本事件（DOM-R76）；原因只出現在 after，
        # 因為它是這次修改的說明，不是專案上會保存的欄位。
        "company_role_change_reason",
        "planned_start_date",
        "planned_completion_date",
        "companies",
        "company_revision",
        "company_names",
    ),
    nullable_fields=("planned_start_date", "planned_completion_date"),
    project_scoped=True,
)
# ALG-R24：指派遭拒並回滾後，仍須記錄該事件所屬專案。
register_audit_event(
    "project_member.assignment_denied",
    entity_type="project_member",
    kind=AuditEventKind.CREATED,
    fields=("project_id", "user_id", "role_ids", "role", "reason"),
    optional_fields=("role_ids", "role"),
    # 移出成員被拒絕時沒有「企圖指定的角色」，role 為空值。
    nullable_fields=("role",),
    project_scoped=True,
)
# 刻意不標 project_scoped：授權拒絕是全域事件，沒有專案脈絡（ALG-R24）。
register_audit_event(
    "module_permission.grant_denied",
    entity_type="module_permission",
    kind=AuditEventKind.CREATED,
    fields=("user_id", "permission_codes", "bundle_id", "reason"),
    optional_fields=("bundle_id",),
)

# #382：範本庫寫入與套用的事件由 template-system 登記；
# 大量套用以一筆專案事件記錄來源與實際項目數。
for _event_type, _entity_type, _kind, _fields in (
    (
        "template_category.created",
        "template_category",
        AuditEventKind.CREATED,
        ("name",),
    ),
    (
        "template_category.updated",
        "template_category",
        AuditEventKind.UPDATED,
        ("name",),
    ),
    (
        "template_category.deleted",
        "template_category",
        AuditEventKind.DELETED,
        ("name",),
    ),
    (
        "template_system.created",
        "template_system",
        AuditEventKind.CREATED,
        ("category_id", "name", "code"),
    ),
    (
        "template_system.updated",
        "template_system",
        AuditEventKind.UPDATED,
        ("name", "code"),
    ),
    (
        "template_system.deleted",
        "template_system",
        AuditEventKind.DELETED,
        ("category_id", "name"),
    ),
    (
        "template_item.created",
        "template_item",
        AuditEventKind.CREATED,
        ("system_id", "sequence", "title", "instruction", "inspection_points"),
    ),
    (
        "template_item.updated",
        "template_item",
        AuditEventKind.UPDATED,
        ("system_id", "sequence", "title", "instruction", "inspection_points"),
    ),
    (
        "template_item.deleted",
        "template_item",
        AuditEventKind.DELETED,
        ("system_id", "sequence", "title", "instruction", "inspection_points"),
    ),
):
    register_audit_event(
        _event_type,
        entity_type=_entity_type,
        kind=_kind,
        fields=_fields,
        nullable_fields=("code",)
        if _event_type
        in {"template_system.created", "template_system.updated"}
        else (),
    )

register_audit_event(
    "project.template_applied",
    entity_type="project",
    kind=AuditEventKind.CREATED,
    fields=("source_type", "source_id", "source_name", "item_count"),
    project_scoped=True,
)


# TPL-R35、ALG-R24：五種事件一次登記，T17 僅接續寫審核事件。
for _suggestion_event, _suggestion_fields in (
    ("revised", ("revision_id", "content_sha256")),
    (
        "submitted",
        (
            "proposer_id",
            "source_project_id",
            "source_item_id",
            "revision_id",
            "content_sha256",
            "status",
        ),
    ),
    (
        "returned",
        (
            "status",
            "review_id",
            "reviewed_revision_id",
            "reviewer_id",
            "reason",
        ),
    ),
    (
        "approved",
        (
            "status",
            "review_id",
            "reviewed_revision_id",
            "reviewer_id",
            "template_id",
            "category_id",
            "system_id",
        ),
    ),
    ("withdrawn", ("status",)),
):
    register_audit_event(
        f"template_suggestion.{_suggestion_event}",
        entity_type="template_suggestion",
        kind=AuditEventKind.UPDATED,
        fields=_suggestion_fields,
        before_optional=_suggestion_event == "submitted",
        project_scoped=True,
    )


# FEV-R14／R24：照片事件沿用同交易入口，專案脈絡不可遺漏。
register_audit_event(
    "evidence.photo_deleted",
    entity_type="evidence",
    kind=AuditEventKind.DELETED,
    fields=("task_id", "item_id", "caption", "point_ids"),
    nullable_fields=("caption",),
    always_write=True,
    project_scoped=True,
)
register_audit_event(
    "evidence.photo_updated",
    entity_type="evidence",
    kind=AuditEventKind.UPDATED,
    fields=("caption", "point_ids"),
    nullable_fields=("caption",),
    project_scoped=True,
)
register_audit_event(
    "evidence.office_version_edited",
    entity_type="evidence",
    kind=AuditEventKind.UPDATED,
    fields=("edit_params", "rule", "reason"),
    nullable_fields=("edit_params", "rule", "reason"),
    always_write=True,
    allow_system_event=True,
    project_scoped=True,
)
register_audit_event(
    "evidence.layer_updated",
    entity_type="evidence",
    kind=AuditEventKind.UPDATED,
    fields=("layer", "labels"),
    always_recorded=("layer", "labels"),
    project_scoped=True,
)

# DOM-R82：欄位允許清空；只記錄資料與摘要，不記儲存鍵或影像位元組。
register_audit_event(
    "company.report_profile_updated",
    entity_type="company",
    kind=AuditEventKind.UPDATED,
    fields=(
        "tax_id",
        "report_name",
        "report_name_en",
        "address",
        "phone",
        "fax",
        "email",
        "website",
        "logo_digest",
    ),
    nullable_fields=(
        "tax_id",
        "report_name",
        "report_name_en",
        "address",
        "phone",
        "fax",
        "email",
        "website",
        "logo_digest",
    ),
)


# DOM-R85、R89、R91（#1034、#1088）：廠商基本資料與聯絡窗口。聯絡窗口
# 的手機與 Email 屬個資，稽核只記遮罩後的值（見 company_vendor.py），
# 其餘事件沿用公司報告資料的做法，變更前後的完整值都記錄。
register_audit_event(
    "company.vendor_profile_updated",
    entity_type="company",
    kind=AuditEventKind.UPDATED,
    fields=("vendor_code", "erp_vendor_code", "remarks", "work_scope"),
    nullable_fields=(
        "vendor_code",
        "erp_vendor_code",
        "remarks",
        "work_scope",
    ),
)
register_audit_event(
    "company.contacts_updated",
    entity_type="company",
    kind=AuditEventKind.UPDATED,
    fields=("contacts",),
)


# CMV-R11、R17：目標固定，值只帶實際差異，與更正資料同交易。
register_audit_event(
    "inspection_task.corrected",
    entity_type="inspection_task",
    kind=AuditEventKind.UPDATED,
    fields=("project_id", "target_type", "target_id", "values", "reason"),
    always_recorded=("project_id", "target_type", "target_id", "reason"),
    nullable_fields=("reason",),
    project_scoped=True,
)

register_audit_event(
    "inspection_result.deficiency_registered",
    entity_type="inspection_result",
    kind=AuditEventKind.CREATED,
    fields=(
        "project_id",
        "task_id",
        "point_id",
        "deficiency_id",
        "place_note",
        "description",
        "severity",
    ),
    nullable_fields=("place_note",),
    project_scoped=True,
)

register_audit_event(
    "inspection_result.follow_up_registered",
    entity_type="inspection_result",
    kind=AuditEventKind.CREATED,
    fields=(
        "project_id",
        "task_id",
        "point_id",
        "deficiency_id",
        "state",
        "method",
        "note",
        "photo_count",
    ),
    nullable_fields=("method",),
    project_scoped=True,
)

# RPT-R02／RPT-R10：表單及文件編號異動只記錄報告專屬值。
register_audit_event(
    "report.form_updated",
    entity_type="report",
    kind=AuditEventKind.UPDATED,
    fields=("name", "text_fields", "company_roles", "optional_pages"),
    always_recorded=("name", "text_fields"),
    nullable_fields=("name",),
    project_scoped=True,
)
register_audit_event(
    "report.document_number_updated",
    entity_type="report",
    kind=AuditEventKind.UPDATED,
    fields=("document_number",),
    always_recorded=("document_number",),
    project_scoped=True,
)

# RPT-R14／R15：公開核發契約不依賴 router 匯入順序才完成註冊。
register_audit_event(
    "report.issued",
    entity_type="report",
    kind=AuditEventKind.UPDATED,
    fields=("status",),
    project_scoped=True,
)
register_audit_event(
    "report.superseded",
    entity_type="report",
    kind=AuditEventKind.UPDATED,
    fields=("status",),
    project_scoped=True,
)
register_audit_event(
    "report.revision_created",
    entity_type="report",
    kind=AuditEventKind.CREATED,
    fields=("predecessor_id", "revision", "letter", "send_no"),
    project_scoped=True,
)
register_audit_event(
    "report.template_updated",
    entity_type="report",
    kind=AuditEventKind.UPDATED,
    fields=("name", "description", "changed_fields"),
)
register_audit_event(
    "report.template_version_removed",
    entity_type="report",
    kind=AuditEventKind.CREATED,
    fields=(
        "template_id",
        "template_name",
        "version",
        "replacement_version_id",
        "affected_report_count",
    ),
    nullable_fields=("replacement_version_id",),
)

# ALG-R35／#1083：P3 轉換對每位實際轉換的人員寫一筆，不仿造逐項人工授權
# 事件。同一次轉換的各筆以 conversion_id 串起；只記有變動的欄位，
# 轉換識別、計畫 digest 與確認者兩側都保留。
register_audit_event(
    "user.permission_migrated",
    entity_type="user",
    kind=AuditEventKind.UPDATED,
    fields=(
        "management_rights",
        "project_roles",
        "conversion_id",
        "plan_digest",
        "confirmed_by",
    ),
    always_recorded=("conversion_id", "plan_digest", "confirmed_by"),
    system_event=True,
)


register_audit_event(
    "report.draft_discarded",
    entity_type="report",
    kind=AuditEventKind.UPDATED,
    fields=("status",),
    always_recorded=("status",),
    project_scoped=True,
)
# ALG-AC37：所有可逆生命週期動作與專案狀態同交易提交。
for _lifecycle_event in (
    "project.closed",
    "project.archived",
    "project.restored",
):
    register_audit_event(
        _lifecycle_event,
        entity_type="project",
        kind=AuditEventKind.UPDATED,
        fields=("state", "reason"),
        optional_fields=("reason",),
        project_scoped=True,
    )

# SHT-R52：已停用的計畫事件保留歷史定義，供舊紀錄與篩選契約使用。
register_audit_event(
    "inspection_plan.completion_date_changed",
    entity_type="inspection_plan",
    kind=AuditEventKind.UPDATED,
    fields=("planned_completion_date",),
    nullable_fields=("planned_completion_date",),
    project_scoped=True,
)

# SHT-R33：建立、派出與指派各自有事件，全部與新單同交易。
register_audit_event(
    "inspection_task.created",
    entity_type="inspection_task",
    kind=AuditEventKind.CREATED,
    fields=(
        "creation_group_id",
        "batch_id",
        "inspection_type",
        "system",
        "zone_id",
        "status",
        "from_task_id",
    ),
    optional_fields=("from_task_id",),
    nullable_fields=("batch_id", "zone_id"),
    project_scoped=True,
)
register_audit_event(
    "inspection_task.dispatched",
    entity_type="inspection_task",
    kind=AuditEventKind.UPDATED,
    fields=("status", "dispatched_by", "assignee_id", "creation_group_id"),
    always_recorded=("creation_group_id",),
    project_scoped=True,
)
register_audit_event(
    "inspection_task.assigned",
    entity_type="inspection_task",
    kind=AuditEventKind.UPDATED,
    fields=("assignee_id", "creation_group_id"),
    always_recorded=("creation_group_id",),
    nullable_fields=("assignee_id",),
    project_scoped=True,
)


# SHT-R71：完整前後版保留在覆寫事件，與結果在同交易寫入。
register_audit_event(
    "inspection_result.overwritten",
    entity_type="inspection_result",
    kind=AuditEventKind.UPDATED,
    fields=("point_id", "result"),
    always_recorded=("point_id",),
    project_scoped=True,
)
# SHT-R06：標籤異動與業務交易一併留下名稱快照。
for _batch_event, _batch_kind in (
    ("inspection_batch.created", AuditEventKind.CREATED),
    ("inspection_batch.updated", AuditEventKind.UPDATED),
    ("inspection_batch.deleted", AuditEventKind.DELETED),
):
    register_audit_event(
        _batch_event,
        entity_type="inspection_batch",
        kind=_batch_kind,
        fields=("name",),
        project_scoped=True,
    )


# SHT-R52：修改與完成後更正基本資料；只列有變動的欄位前後值。
_SHEET_EDIT_FIELDS = (
    "name",
    "system",
    "phase",
    "due_date",
    "batch_id",
    "zone_id",
    "location_text",
    "arrival_date",
    "delivery_no",
    "storage_location",
    "received_qty",
    "received_qty_unit",
    "medium",
    "test_pressure",
)
_SHEET_EDIT_NULLABLE = (
    "phase",
    "due_date",
    "batch_id",
    "zone_id",
    "location_text",
    "arrival_date",
    "delivery_no",
    "storage_location",
    "received_qty",
    "received_qty_unit",
    "medium",
    "test_pressure",
)
register_audit_event(
    "inspection_task.updated",
    entity_type="inspection_task",
    kind=AuditEventKind.UPDATED,
    fields=_SHEET_EDIT_FIELDS,
    optional_fields=_SHEET_EDIT_FIELDS,
    nullable_fields=_SHEET_EDIT_NULLABLE,
    project_scoped=True,
)
_CORRECTED_FIELDS = (
    "name",
    "zone_id",
    "location_text",
    "arrival_date",
    "delivery_no",
    "received_qty",
    "received_qty_unit",
    "inspection_date",
)
register_audit_event(
    "inspection_task.basics_corrected",
    entity_type="inspection_task",
    kind=AuditEventKind.UPDATED,
    fields=(*_CORRECTED_FIELDS, "reason"),
    optional_fields=_CORRECTED_FIELDS,
    nullable_fields=(
        *(name for name in _CORRECTED_FIELDS if name not in ("name",)),
        "reason",
    ),
    always_recorded=("reason",),
    project_scoped=True,
)


# 批次不適用會清掉尚未送出的草稿，件數必須與同筆交易一起留存。
register_audit_event(
    "inspection_task.bulk_na",
    entity_type="inspection_task",
    kind=AuditEventKind.UPDATED,
    fields=("point_ids", "discarded_draft_count"),
    always_recorded=("discarded_draft_count",),
    project_scoped=True,
)


# SHT-R103：停用與恢復必須記錄前後狀態。
register_audit_event(
    "project_zone.active_changed",
    entity_type="project_zone",
    kind=AuditEventKind.UPDATED,
    fields=("is_active",),
    project_scoped=True,
)

# SHT-R100/R102：位置事件集中於目錄，獨立載入也能驗證公開契約。
register_audit_event(
    "project_zone.created",
    entity_type="project_zone",
    kind=AuditEventKind.CREATED,
    fields=("project_id", "name", "floor", "kind"),
    optional_fields=("floor", "kind"),
    nullable_fields=("floor",),
    project_scoped=True,
)
register_audit_event(
    "project_zone.updated",
    entity_type="project_zone",
    kind=AuditEventKind.UPDATED,
    fields=("name", "floor"),
    nullable_fields=("floor",),
    project_scoped=True,
)
register_audit_event(
    "project_zone.deleted",
    entity_type="project_zone",
    kind=AuditEventKind.DELETED,
    fields=("project_id", "name"),
    project_scoped=True,
)


# SHT-R48：每張實際更新的單保留套用摘要與使用者選擇。
register_audit_event(
    "inspection_task.checklist_applied",
    entity_type="inspection_task",
    kind=AuditEventKind.UPDATED,
    fields=(
        "standard_revision",
        "changes",
        "apply_to_open_sheets",
        "reinspect",
    ),
    always_recorded=(
        "standard_revision",
        "changes",
        "apply_to_open_sheets",
        "reinspect",
    ),
    nullable_fields=("reinspect",),
    project_scoped=True,
)

register_audit_event(
    "report.sent",
    entity_type="report",
    kind=AuditEventKind.CREATED,
    fields=("letter", "send_no"),
    project_scoped=True,
)

register_audit_event(
    "report.owner_responded",
    entity_type="report",
    kind=AuditEventKind.CREATED,
    fields=("letter", "send_no", "response", "reply_channel"),
    nullable_fields=("reply_channel",),
    project_scoped=True,
)

register_audit_event(
    "report.paper_returned",
    entity_type="report",
    kind=AuditEventKind.CREATED,
    fields=("letter", "send_no"),
    project_scoped=True,
)

register_audit_event(
    "report.print_ready_marked",
    entity_type="report",
    kind=AuditEventKind.CREATED,
    fields=("letter", "send_no"),
    project_scoped=True,
)

register_audit_event(
    "report.event_voided",
    entity_type="report",
    kind=AuditEventKind.CREATED,
    fields=("letter", "send_no", "voided_kind"),
    project_scoped=True,
)

register_audit_event(
    "report.default_template_changed",
    entity_type="report",
    kind=AuditEventKind.UPDATED,
    fields=("default_template_id",),
    nullable_fields=("default_template_id",),
    project_scoped=True,
)

register_audit_event(
    "report.number_start_changed",
    entity_type="report",
    kind=AuditEventKind.UPDATED,
    fields=("report_number_start",),
    nullable_fields=("report_number_start",),
    project_scoped=True,
)
