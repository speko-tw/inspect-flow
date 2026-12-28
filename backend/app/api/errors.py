"""Shared error envelope and exception handlers.

Implements the dot-namespace error codes and the single
generation function required by KD-15: ``ErrorCode`` is the only
source of truth for the code -> description mapping produced by
``build_error_code_descriptions``. No other file may hand-maintain
an equivalent table.
"""

import logging
import types
import uuid
from collections.abc import Iterable, Mapping
from enum import StrEnum
from typing import Annotated, Any, Union, get_args, get_origin

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.params import Form
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.logging_utils import safe_exception_details

logger = logging.getLogger(__name__)


class DescribedStrEnum(StrEnum):
    """A string enum whose members also carry a description.

    Subclasses pass ``description`` as the second ``__new__``
    argument (after the enum value itself). This is the shared
    base ``build_error_code_descriptions`` accepts, so pyright can
    check callers without needing ``type: ignore``.
    """

    description: str

    def __new__(cls, value: str, description: str) -> "DescribedStrEnum":
        member = str.__new__(cls, value)
        member._value_ = value
        member.description = description
        return member


class ErrorCode(DescribedStrEnum):
    """Every dot-namespace error code used across the backend
    (API-R07 / KD-15).

    ``request.*``, ``resource.*`` and ``server.*`` are the three
    shared, cross-cutting namespaces used by the handlers below for
    problems that are not tied to one feature. Each feature spec
    (for example ``authentication``'s ``auth.*`` members) adds its
    own members here rather than maintaining a separate table, so
    ``build_error_code_descriptions`` stays the single source of
    truth API-R07 requires.
    """

    MAIL_DISABLED = ("mail.disabled", "Mail delivery is disabled.")
    MAIL_ADDRESS_INVALID = (
        "mail.address_invalid",
        "A valid account email is required.",
    )
    MAIL_RATE_LIMITED = (
        "mail.rate_limited",
        "Too many test mail requests. Please retry later.",
    )
    REQUEST_VALIDATION_FAILED = (
        "request.validation_failed",
        "The request failed validation.",
    )
    REQUEST_ORIGIN_FORBIDDEN = (
        "request.origin_forbidden",
        "The request origin is not allowed.",
    )
    RESOURCE_NOT_FOUND = (
        "resource.not_found",
        "The requested resource was not found.",
    )
    REPORT_DOCUMENT_NUMBER_CONFLICT = (
        "report.document_number_conflict",
        "A reserved report document number already exists in this project.",
    )
    SERVER_BUSY = (
        "server.busy",
        "The server is busy. Please retry the request.",
    )
    SERVER_INTERNAL_ERROR = (
        "server.internal_error",
        "An unexpected server error occurred.",
    )
    SERVER_TEMPORARILY_UNAVAILABLE = (
        "server.temporarily_unavailable",
        "The server is temporarily unavailable. Please retry.",
    )
    REPORT_GENERATION_BUSY = (
        "report.generation_busy",
        "Too many report generations are in progress. Please retry later.",
    )
    REPORT_SOURCE_CHANGED = (
        "report.source_changed",
        "The report source changed while it was generating. Please retry.",
    )
    REPORT_LEVEL_MIXED = (
        "report.level_mixed",
        "Reports cannot contain inspection sheets from different levels.",
    )
    REPORT_SHEET_NOT_AVAILABLE = (
        "report.sheet_not_available",
        "One or more inspection sheets cannot be included in a report.",
    )
    REPORT_BATCH_TOO_LARGE = (
        "report.batch_too_large",
        "A report batch cannot contain more than 20 groups.",
    )
    REPORT_TEMPLATE_UNAVAILABLE = (
        "report.template_unavailable",
        "這份報告樣板無法使用。",
    )
    REPORT_IDEMPOTENCY_CONFLICT = (
        "report.idempotency_conflict",
        "This idempotency key was already used with different content.",
    )
    REPORT_PREVIEW_CHANGED = (
        "report.preview_changed",
        "The reviewed preview was replaced. Please review it again.",
    )
    REPORT_PREVIEW_OUTDATED = (
        "report.preview_outdated",
        "The system was updated after this preview was created. "
        "Please regenerate the preview.",
    )
    REPORT_ALREADY_ISSUED = (
        "report.already_issued",
        "This report was already issued. Create a revision to make changes.",
    )
    REPORT_INVALID_STATE = (
        "report.invalid_state",
        "The report state does not allow this operation.",
    )
    REPORT_EVENT_NOT_ALLOWED = (
        "report.event_not_allowed",
        "The report state does not allow this registration.",
    )
    REPORT_SEND_ALREADY_REGISTERED = (
        "report.send_already_registered",
        "This report has an active sent registration.",
    )
    REPORT_RESPONSE_ALREADY_REGISTERED = (
        "report.response_already_registered",
        "This report has an active owner response.",
    )
    REPORT_PAPER_RETURN_ALREADY_REGISTERED = (
        "report.paper_return_already_registered",
        "This report has an active paper return.",
    )
    REPORT_PRINT_READY_ALREADY_REGISTERED = (
        "report.print_ready_already_registered",
        "This report has an active print-ready mark.",
    )
    REPORT_EVENT_DATE_INVALID = (
        "report.event_date_invalid",
        "The registration date is outside the allowed range.",
    )
    REPORT_NUMBERING_CHANGED = (
        "report.numbering_changed",
        "The report numbering changed. Regenerate the preview.",
    )
    REPORT_PREVIOUS_SENT_REQUIRED = (
        "report.previous_sent_required",
        "Specify whether the previous report was sent.",
    )
    REPORT_PREVIOUS_SENT_NOT_APPLICABLE = (
        "report.previous_sent_not_applicable",
        "The previous report was already sent.",
    )
    REPORT_EVENT_NOT_VOIDABLE = (
        "report.event_not_voidable",
        "This event cannot be voided.",
    )
    REPORT_EVENT_ALREADY_VOIDED = (
        "report.event_already_voided",
        "This event was already voided.",
    )
    REPORT_VOID_BLOCKED_BY_LATER_ISSUE = (
        "report.void_blocked_by_later_issue",
        "A later report was issued after this event.",
    )
    REPORT_VOID_BLOCKED_BY_DEPENDENTS = (
        "report.void_blocked_by_dependents",
        "Void dependent registrations first.",
    )
    REPORT_REVISION_EXISTS = (
        "report.revision_exists",
        "A newer draft already exists in this report series.",
    )
    REPORT_PHOTO_RETRY = (
        "report.photo_retry",
        "A shared photo copy changed. Please retry issuance.",
    )
    REPORT_SELECTION_OUTDATED = (
        "report.selection_outdated",
        "The saved selection no longer matches the inspection data.",
    )
    REPORT_FORM_CONFLICT = (
        "report.form_conflict",
        "The report form was changed elsewhere. Reload the latest content.",
    )
    REPORT_SELECTION_CONFLICT = (
        "report.selection_conflict",
        "The report selection was changed elsewhere. Reload the latest "
        "content.",
    )
    REPORT_NUMBERING_CONFLICT = (
        "report.numbering_conflict",
        "The report changed before the numbering could be applied. "
        "Reload the latest content.",
    )
    REPORT_GENERATING = (
        "report.generating",
        "The report is being generated and cannot be changed yet.",
    )
    REPORT_DOCUMENT_NUMBER_TOO_LONG = (
        "report.document_number_too_long",
        "The document number is longer than 100 characters.",
    )
    REPORT_ATTEMPT_SUPERSEDED = (
        "report.attempt_superseded",
        "The generation attempt expired before it finished. Please retry.",
    )
    AUTH_NOT_AUTHENTICATED = (
        "auth.not_authenticated",
        "Authentication is required for this request.",
    )
    AUTH_INVALID_CREDENTIALS = (
        "auth.invalid_credentials",
        "The email or password is incorrect.",
    )
    AUTH_PASSWORD_CHANGE_REQUIRED = (
        "auth.password_change_required",
        "The temporary password must be changed before this "
        "request can proceed.",
    )
    PERMISSION_DENIED = (
        "permission.denied",
        "You do not have permission to perform this request.",
    )
    AUTH_CURRENT_PASSWORD_INCORRECT = (
        "auth.current_password_incorrect",
        "The current password is incorrect.",
    )
    AUTH_PASSWORD_INVALID = (
        "auth.password_invalid",
        "The new password does not meet the length requirement.",
    )
    AUTH_PASSWORD_UNCHANGED = (
        "auth.password_unchanged",
        "The new password must differ from the current temporary password.",
    )
    AUTH_INVALID_MAIL_TOKEN = (
        "auth.invalid_mail_token",
        "The link is invalid, expired or already used.",
    )
    AUTH_MAIL_CONFIRMATION_REQUIRED = (
        "auth.mail_confirmation_required",
        "This change must be confirmed by email.",
    )
    AUTH_EMAIL_UNVERIFIED = (
        "auth.email_unverified",
        "The account email must be verified first.",
    )
    ROLE_NOT_FOUND = (
        "role.not_found",
        "The requested role does not exist.",
    )
    ROLE_NAME_CONFLICT = (
        "role.name_conflict",
        "A role with this name already exists.",
    )
    ROLE_PERMISSION_CODE_INVALID = (
        "role.permission_code_invalid",
        "One or more permission codes are invalid or unavailable.",
    )
    ROLE_EXTERNAL_ALLOWED_INVALID = (
        "role.external_allowed_invalid",
        "This role cannot be marked for external collaborators.",
    )
    ROLE_EXTERNAL_IN_USE = (
        "role.external_in_use",
        "External collaborators currently hold this role.",
    )
    ROLE_CREATOR_ROLE_IN_USE = (
        "role.creator_role_in_use",
        "The designated creator role cannot be deleted.",
    )
    ROLE_CREATOR_ROLE_REQUIRES_PERMISSIONS = (
        "role.creator_role_requires_permissions",
        "The designated creator role must retain its required permissions.",
    )
    PROJECT_EXTERNAL_ROLE_NOT_ALLOWED = (
        "project.external_role_not_allowed",
        "This role is not allowed for external collaborators.",
    )
    USER_EXTERNAL_NOT_QUALIFIED = (
        "user.external_not_qualified",
        "This user does not qualify as an external collaborator.",
    )
    USER_EXTERNAL_CONFIRMATION_REQUIRED = (
        "user.external_confirmation_required",
        "Confirm this external-collaborator status change.",
    )
    SETUP_INVALID_CODE = (
        "setup.invalid_code",
        "The first-login code is invalid.",
    )
    SETUP_ALREADY_COMPLETED = (
        "setup.already_completed",
        "Initial setup has already been completed.",
    )
    USER_BUILTIN_PROTECTED = (
        "user.builtin_protected",
        "The built-in administrator account cannot be changed this way.",
    )
    USER_LAST_ADMIN = (
        "user.last_admin",
        "The last active administrator cannot be removed.",
    )
    USER_DELETE_BLOCKED = (
        "user.delete_blocked",
        "The account cannot be deleted in its current state.",
    )
    USER_REACTIVATION_REQUIRED = (
        "user.reactivation_required",
        "Use the restore workflow to reactivate this account.",
    )
    USER_ACCOUNT_EXPIRY_PASSED = (
        "user.account_expiry_passed",
        "Extend or clear the expiry date before reactivation.",
    )
    USER_RESTORE_SELECTION_INVALID = (
        "user.restore_selection_invalid",
        "One or more restore selections are no longer valid.",
    )
    USER_EXTERNAL_MANAGED = (
        "user.external_managed",
        "This account's basic fields are managed externally.",
    )
    COMPANY_INACTIVE = (
        "company.inactive",
        "Users cannot be assigned to an inactive company.",
    )
    USER_USERNAME_CONFLICT = (
        "user.username_conflict",
        "The username is already in use.",
    )
    USER_EMAIL_CONFLICT = (
        "user.email_conflict",
        "The email is already in use.",
    )
    USER_INVITATION_NOT_PENDING = (
        "user.invitation_not_pending",
        "The account is not waiting for an invitation to be accepted.",
    )
    USER_EMPLOYEE_NO_CONFLICT = (
        "user.employee_no_conflict",
        "The employee number is already in use at this company.",
    )
    COMPANY_DELETE_BLOCKED = (
        "company.delete_blocked",
        "The company cannot be deleted in its current state.",
    )
    COMPANY_NAME_CONFLICT = (
        "company.name_conflict",
        "The company name is already in use.",
    )
    COMPANY_VENDOR_CODE_CONFLICT = (
        "company.vendor_code_conflict",
        "The vendor code is already in use.",
    )
    PROJECT_COMPANY_ROLE_REASON_REQUIRED = (
        "project.company_role_reason_required",
        "Changing the company role requires a change reason.",
    )
    PROJECT_COMPANY_REVISION_CONFLICT = (
        "project.company_revision_conflict",
        "專案相關公司已由其他人修改，請重新載入後再儲存。",
    )
    PROJECT_MEMBER_CONFLICT = (
        "project.member_conflict",
        "The user is already a member of this project.",
    )
    PROJECT_MEMBER_COMPANY_MISMATCH = (
        "project.member_company_mismatch",
        "A non-admin can only add users of their own company.",
    )
    PROJECT_MEMBER_ROLES_REQUIRED = (
        "project.member_roles_required",
        "A project member must have at least one role.",
    )
    PROJECT_ROLE_NOT_ASSIGNABLE = (
        "project.role_not_assignable",
        "This project role is not available for assignment.",
    )
    PROJECT_MEMBER_SELF_ROLE_CHANGE = (
        "project.member_self_role_change",
        "Users cannot change their own project roles.",
    )
    PROJECT_LAST_MANAGER = (
        "project.last_manager",
        "A project must retain one active member manager.",
    )
    PROJECT_MANAGER_PROTECTED = (
        "project.manager_protected",
        "A project manager cannot be removed or demoted this way; "
        "transfer the manager role instead.",
    )
    PROJECT_MANAGER_TRANSFER_INVALID = (
        "project.manager_transfer_invalid",
        "The manager transfer target or source is invalid.",
    )
    PROJECT_MANAGER_ALREADY_ASSIGNED = (
        "project.manager_already_assigned",
        "The project already has an active manager.",
    )
    PROJECT_MANAGER_SELF_CREATED_ACCOUNT = (
        "project.manager_self_created_account",
        "A cross-project manager cannot assign an account they created "
        "as project manager.",
    )
    REPORT_BUILTIN_ADMIN_NOT_ALLOWED = (
        "report.builtin_admin_not_allowed",
        "The built-in admin account cannot issue or void reports; use a "
        "named account.",
    )
    USER_REACTIVATION_REQUIRES_ADMIN = (
        "user.reactivation_requires_admin",
        "Only an admin can reactivate a person who holds a management "
        "right or is an admin.",
    )
    USER_PENDING_MANAGEMENT_REQUIRES_ADMIN = (
        "user.pending_management_requires_admin",
        "Only an admin can switch a pending account that holds a "
        "management right to a temporary password or correct its email.",
    )
    MODULE_PERMISSION_EXTERNAL_NOT_ALLOWED = (
        "module_permission.external_not_allowed",
        "This permission cannot be granted to external collaborators.",
    )
    MODULE_PERMISSION_REQUIRED_BY_OTHER = (
        "module_permission.required_by_other",
        "This permission is required by another granted permission.",
    )
    MODULE_PERMISSION_CODE_INVALID = (
        "module_permission.code_invalid",
        "The module permission code is invalid.",
    )
    MODULE_DELEGATION_MODULE_INVALID = (
        "module_delegation.module_invalid",
        "The module identifier is invalid.",
    )
    PERMISSION_BUNDLE_NAME_CONFLICT = (
        "permission_bundle.name_conflict",
        "A permission bundle with this name already exists.",
    )
    PERMISSION_BUNDLE_NOT_FOUND = (
        "permission_bundle.not_found",
        "The permission bundle was not found.",
    )
    PERMISSION_BUNDLE_CODE_INVALID = (
        "permission_bundle.code_invalid",
        "The bundle contains an invalid module permission code.",
    )
    CREATOR_ROLE_INVALID = (
        "creator_role.invalid",
        "The creator role is invalid.",
    )
    EVIDENCE_FILE_TOO_LARGE = (
        "evidence.file_too_large",
        "The evidence image exceeds the configured size limit.",
    )
    EVIDENCE_INVALID_IMAGE = (
        "evidence.invalid_image",
        "The evidence image must be a valid JPEG within the pixel limit.",
    )
    EVIDENCE_SHA256_MISMATCH = (
        "evidence.sha256_mismatch",
        "The uploaded image does not match the supplied SHA-256 digest.",
    )
    EVIDENCE_INVALID_TARGET = (
        "evidence.invalid_target",
        "The selected item or points do not belong to this task snapshot.",
    )
    EVIDENCE_IDEMPOTENCY_CONFLICT = (
        "evidence.idempotency_conflict",
        "The idempotency key was already used for a different request.",
    )
    EVIDENCE_REQUIREMENT_CHANGED = (
        "evidence.requirement_changed",
        "The task requirement changed while the image was uploading.",
    )
    EVIDENCE_TASK_LOCKED = (
        "evidence.task_locked",
        "The task does not accept evidence uploads in its current state.",
    )
    EVIDENCE_INVALID_EDIT = (
        "evidence.invalid_edit",
        "The image edit parameters are outside the allowed range.",
    )
    EVIDENCE_INVALID_LAYER = (
        "evidence.invalid_layer",
        "The requested label layer does not fit the edited image.",
    )
    EVIDENCE_PHOTO_LOCKED = (
        "evidence.photo_locked",
        "The photo is locked against changes.",
    )
    EVIDENCE_PHOTO_DELETED = (
        "evidence.photo_deleted",
        "A deleted photo cannot be replayed with the same idempotency key.",
    )
    INSPECTION_BATCH_NAME_CONFLICT = (
        "inspection_batch.name_conflict",
        "已有相同名稱的批次。",
    )
    INSPECTION_BATCH_IN_USE = (
        "inspection_batch.in_use",
        "批次仍有查驗單使用，無法刪除。",
    )
    INSPECTION_TASK_UNDO_BLOCKED = (
        "inspection_task.undo_blocked",
        "部分查驗單無法復原，整批保留。",
    )
    INSPECTION_TASK_NOT_FOUND = (
        "inspection_task.not_found",
        "The inspection task was not found.",
    )
    INSPECTION_TASK_IN_ISSUED_REPORT = (
        "inspection_task.in_issued_report",
        "A sheet in an issued report cannot be voided.",
    )
    INSPECTION_TASK_SYSTEM_CODE_CONFLICT = (
        "inspection_task.system_code_conflict",
        "The system code belongs to a different system.",
    )
    INSPECTION_TASK_BATCH_TOO_LARGE = (
        "inspection_task.batch_too_large",
        "The sheet request violates the opening rules.",
    )
    INSPECTION_TASK_IDEMPOTENCY_CONFLICT = (
        "inspection_task.idempotency_conflict",
        "The sheet request violates the opening rules.",
    )
    INSPECTION_TASK_OPEN_REQUEST_UNDONE = (
        "inspection_task.open_request_undone",
        "The sheet request violates the opening rules.",
    )
    INSPECTION_TASK_INVALID_PROJECT_ITEM = (
        "inspection_task.invalid_project_item",
        "The sheet request violates the opening rules.",
    )
    INSPECTION_TASK_INVALID_BATCH = (
        "inspection_task.invalid_batch",
        "The sheet request violates the opening rules.",
    )
    INSPECTION_TASK_QTY_INVALID = (
        "inspection_task.qty_invalid",
        "The sheet request violates the opening rules.",
    )
    INSPECTION_TASK_FIELD_NOT_ALLOWED = (
        "inspection_task.field_not_allowed",
        "The sheet request violates the opening rules.",
    )
    INSPECTION_TASK_ZONE_REQUIRED = (
        "inspection_task.zone_required",
        "The sheet request violates the opening rules.",
    )
    DEFICIENCY_IDEMPOTENCY_CONFLICT = (
        "deficiency.idempotency_conflict",
        "The deficiency follow-up request is invalid.",
    )
    DEFICIENCY_PHOTO_REQUIRED = (
        "deficiency.photo_required",
        "The deficiency follow-up request is invalid.",
    )
    DEFICIENCY_METHOD_NOT_ALLOWED = (
        "deficiency.method_not_allowed",
        "The deficiency follow-up request is invalid.",
    )
    INSPECTION_TASK_INVALID_TRANSITION = (
        "inspection_task.invalid_transition",
        "The inspection task cannot make this transition.",
    )
    INSPECTION_TASK_LOCATION_LOCKED = (
        "inspection_task.location_locked",
        "The task location is read-only.",
    )
    INSPECTION_TASK_ITEMS_REQUIRED = (
        "inspection_task.items_required",
        "At least one project inspection item is required.",
    )
    INSPECTION_TASK_ITEM_WITHOUT_POINTS = (
        "inspection_task.item_without_points",
        "A selected project inspection item has no inspection points.",
    )
    INSPECTION_TASK_INVALID_ITEM = (
        "inspection_task.invalid_project_item",
        "A selected item does not belong to this project.",
    )
    INSPECTION_TASK_INVALID_ZONE = (
        "inspection_task.invalid_zone",
        "The selected zone is invalid for this project.",
    )
    INSPECTION_TASK_INVALID_ASSIGNEE = (
        "inspection_task.invalid_assignee",
        "The suggested assignee is not a project member.",
    )
    INSPECTION_TASK_INVALID_LOCATION = (
        "inspection_task.invalid_location",
        "The task location text is invalid.",
    )
    INSPECTION_TASK_INVALID_NAME = (
        "inspection_task.invalid_name",
        "The inspection task name must contain 1 to 128 characters.",
    )
    INSPECTION_TASK_ITEMS_INCOMPLETE = (
        "inspection_task.items_incomplete",
        "Task items have missing or invalid results, insufficient photos, "
        "or pending reinspection.",
    )
    PROJECT_GENERATION_IN_PROGRESS = (
        "project.generation_in_progress",
        "Report generation is in progress.",
    )
    PROJECT_CLOSED = ("project.closed", "The project is closed.")
    PROJECT_ARCHIVED = ("project.archived", "The project is archived.")
    PROJECT_LIFECYCLE_CONFLICT = (
        "project.lifecycle_conflict",
        "The lifecycle revision changed.",
    )
    PROJECT_INVALID_TRANSITION = (
        "project.invalid_transition",
        "The lifecycle transition is invalid.",
    )
    PROJECT_RESTORE_REASON_REQUIRED = (
        "project.restore_reason_required",
        "A restore reason is required.",
    )
    PROJECT_ZONE_NOT_FOUND = (
        "project_zone.not_found",
        "The project zone was not found.",
    )
    PROJECT_ZONE_INVALID_NAME = (
        "project_zone.invalid_name",
        "The project zone name is invalid.",
    )
    PROJECT_ZONE_NAME_CONFLICT = (
        "project_zone.name_conflict",
        "The project already has a zone with this name.",
    )
    PROJECT_ZONE_PROTECTED = (
        "project_zone.protected",
        "The built-in zone cannot be renamed, disabled or deleted.",
    )
    PROJECT_ZONE_IN_USE = (
        "project_zone.in_use",
        "The project zone is referenced by sheets; disable it instead.",
    )
    INSPECTION_TASK_REASON_REQUIRED = (
        "inspection_task.reason_required",
        "A cancellation reason is required.",
    )
    INSPECTION_TASK_VERSION_CONFLICT = (
        "inspection_task.version_conflict",
        "The inspection task changed after it was loaded.",
    )
    INSPECTION_TASK_HAS_RECORD = (
        "inspection_task.has_record",
        "The inspection task already has records and cannot be deleted.",
    )
    INSPECTION_TASK_CORRECTION_UNCHANGED = (
        "inspection_task.correction_unchanged",
        "The correction changes nothing.",
    )
    PROJECT_INSPECTION_ITEM_INACTIVE = (
        "project_inspection_item.inactive",
        "Restore the inactive inspection item before using or editing it.",
    )
    PROJECT_INSPECTION_ITEM_INACTIVE_NAME = (
        "project_inspection_item.inactive_name",
        "An inactive project inspection item already uses this name.",
    )
    PROJECT_INSPECTION_ITEM_IN_USE = (
        "project_inspection_item.in_use",
        "The inspection item is referenced by a task.",
    )
    PROJECT_ITEM_APPLY_CHOICE_REQUIRED = (
        "project_inspection_item.apply_choice_required",
        "Choose whether to apply the changes to open sheets.",
    )
    PROJECT_ITEM_REINSPECTION_CHOICE_REQUIRED = (
        "project_inspection_item.reinspection_choice_required",
        "Choose whether affected tasks must be reinspected.",
    )
    PROJECT_ITEM_PREVIEW_STALE = (
        "project_inspection_item.preview_stale",
        "The checklist or affected sheets changed. Review the impact again.",
    )
    PROJECT_ITEM_CHANGED = (
        "project_inspection_item.changed",
        "The checklist changed. Reload it before saving.",
    )
    PROJECT_INSPECTION_ITEM_STRUCTURE_LOCKED = (
        "project_inspection_item.structure_locked",
        "Changing the inspection structure requires reinspection.",
    )
    PROJECT_INSPECTION_ITEM_POINTS_REQUIRED = (
        "project_inspection_item.points_required",
        "An inspection item used by a task must have inspection points.",
    )
    TEMPLATE_SYSTEM_CODE_CONFLICT = (
        "template_system.code_conflict",
        "A template system code is already in use.",
    )
    TEMPLATE_NAME_CONFLICT = (
        "template.name_conflict",
        "A template library name is already in use at this level.",
    )
    PROJECT_INSPECTION_ITEM_DUPLICATE_NAME = (
        "project_inspection_item.duplicate_name",
        "One or more inspection item names already exist in this project.",
    )
    TEMPLATE_CATEGORY_NOT_EMPTY = (
        "template.category_not_empty",
        "The category still contains systems.",
    )
    TEMPLATE_SYSTEM_NOT_EMPTY = (
        "template.system_not_empty",
        "The system still contains template items.",
    )

    TEMPLATE_SUGGESTION_CHANGED = (
        "template_suggestion.changed",
        "The suggestion status or current revision has changed.",
    )
    TEMPLATE_SUGGESTION_INVALID_STATE = (
        "template_suggestion.invalid_state",
        "The action is not allowed in the current suggestion state.",
    )

    INSPECTION_RESULT_CORRECTION_NOT_ALLOWED = (
        "inspection_result.correction_not_allowed",
        "The correction target or field is not allowed.",
    )
    INSPECTION_RESULT_CORRECTION_UNCHANGED = (
        "inspection_result.correction_unchanged",
        "The correction does not change any value.",
    )
    RESULT_DRAFT_VERSION_CONFLICT = (
        "result_draft.version_conflict",
        "The draft version has changed.",
    )
    RESULT_DRAFT_EMPTY = (
        "result_draft.empty",
        "The draft must contain input.",
    )
    INSPECTION_RESULT_BULK_CONFLICT = (
        "inspection_result.bulk_conflict",
        "Some points already have results.",
    )
    INSPECTION_RESULT_END_BEFORE_START = (
        "inspection_result.end_before_start",
        "End must not precede start.",
    )
    INSPECTION_RESULT_INVALID = (
        "inspection_result.invalid",
        "The result violates answer rules.",
    )
    INSPECTION_RESULT_FOLLOW_UP_INVALID = (
        "inspection_result.follow_up_invalid",
        "The follow-up registration is invalid.",
    )
    INSPECTION_RESULT_FOLLOW_UP_TARGET_INVALID = (
        "inspection_result.follow_up_target_invalid",
        "The follow-up target is not a valid active failure result.",
    )
    INSPECTION_RESULT_REVISION_CONFLICT = (
        "inspection_result.revision_conflict",
        "The result revision changed.",
    )
    INSPECTION_RESULT_STANDARD_CHANGED = (
        "inspection_result.standard_changed",
        "The task requirements changed.",
    )
    INSPECTION_RESULT_TASK_LOCKED = (
        "inspection_result.task_locked",
        "The task does not allow writing.",
    )


class FieldErrorCode(DescribedStrEnum):
    """Stable codes for request-body field errors (API-R12)."""

    REQUIRED = ("field.required", "A value is required.")
    INVALID = ("field.invalid", "The value is invalid.")
    TOO_LONG = ("field.too_long", "The value is too long.")
    TOO_SHORT = ("field.too_short", "The value is too short.")
    OUT_OF_RANGE = ("field.out_of_range", "The value is out of range.")
    DUPLICATE = ("field.duplicate", "The value is duplicated.")
    TEMPLATE_PHOTO_REQUIREMENT_COUNT = (
        "template.photo_requirement_count",
        "A template inspection point must have exactly one photo requirement.",
    )
    TEMPLATE_NUMERIC_FIELD_UNBOUND = (
        "template.numeric_field_unbound",
        "The numeric standard must reference one numeric measurement field.",
    )
    TEMPLATE_BOUND_FIELD_UNIT_FORBIDDEN = (
        "template.bound_field_unit_forbidden",
        "A field bound to a numeric standard cannot set its own unit.",
    )
    TEMPLATE_NUMERIC_UNIT_REQUIRED = (
        "template.numeric_unit_required",
        "A numeric measurement field requires a unit.",
    )
    TEMPLATE_TEXT_UNIT_FORBIDDEN = (
        "template.text_unit_forbidden",
        "A text measurement field cannot set a unit.",
    )
    TEMPLATE_SEQUENCE_DUPLICATE = (
        "template.sequence_duplicate",
        "Inspection point sequence values must be unique.",
    )
    TEMPLATE_CLIENT_ID_DUPLICATE = (
        "template.client_id_duplicate",
        "Measurement field client identifiers must be unique.",
    )


def _field_code(error_type: str) -> FieldErrorCode:
    if error_type == "missing":
        return FieldErrorCode.REQUIRED
    if error_type in {"string_too_long", "list_too_long", "too_long"}:
        return FieldErrorCode.TOO_LONG
    if error_type in {"string_too_short", "list_too_short", "too_short"}:
        return FieldErrorCode.TOO_SHORT
    if error_type in {
        "greater_than",
        "greater_than_equal",
        "less_than",
        "less_than_equal",
    }:
        return FieldErrorCode.OUT_OF_RANGE
    return FieldErrorCode.INVALID


def _non_null_types(annotation: Any) -> tuple[Any, ...]:
    origin = get_origin(annotation)
    if origin is Annotated:
        annotation = get_args(annotation)[0]
        origin = get_origin(annotation)
    if origin in (Union, types.UnionType):
        return tuple(
            arg for arg in get_args(annotation) if arg is not type(None)
        )
    return (annotation,)


def _json_pointer(parts: list[str | int]) -> str:
    """跳脫路徑片段，避免欄位名稱的斜線被誤認為下一層。"""
    return "".join(
        "/" + str(part).replace("~", "~0").replace("/", "~1") for part in parts
    )


def _body_field_error(
    body_model: Any, location: tuple[Any, ...], error_type: str
) -> dict[str, str] | None:
    """Resolve a Pydantic location using only declared model fields.

    Dynamic mapping keys, extra keys and ambiguous union branches stop at
    their containing field and receive the generic invalid code.
    """
    if not location or location[0] != "body":
        return None
    parts: list[str | int] = []
    annotation = body_model
    remaining = list(location[1:])
    generic = False
    while remaining:
        choices = _non_null_types(annotation)
        # API-R10：無法確定 union 分支時停在已知父欄位，不猜子欄位。
        if len(choices) > 1:
            generic = True
            break
        if not choices:
            generic = True
            break
        annotation = choices[0]
        origin = get_origin(annotation)
        if isinstance(annotation, type) and hasattr(
            annotation, "model_fields"
        ):
            part = remaining.pop(0)
            if not isinstance(part, str):
                generic = True
                break
            model_field = next(
                (
                    field
                    for name, field in annotation.model_fields.items()
                    if part in (name, field.alias, field.validation_alias)
                ),
                None,
            )
            if model_field is None:
                generic = True
                break
            parts.append(part)
            annotation = model_field.annotation
            continue
        if origin in (list, tuple):
            part = remaining.pop(0)
            if isinstance(part, int) or (
                isinstance(part, str) and part.isdecimal()
            ):
                parts.append(int(part))
                args = get_args(annotation)
                annotation = args[0] if args else Any
                continue
            generic = True
            break
        if origin in (dict, Mapping):
            generic = True
            break
        generic = True
        break
    if remaining:
        generic = True
    code = FieldErrorCode.INVALID if generic else _field_code(error_type)
    return {"path": _json_pointer(parts), "code": code.value}


def _request_body_model(request: Request) -> Any | None:
    route = request.scope.get("route")
    dependant = getattr(route, "dependant", None)
    body_params = getattr(dependant, "body_params", ())
    if len(body_params) != 1:
        return None
    body_param = body_params[0]
    return getattr(body_param, "type_", None) or getattr(
        body_param.field_info, "annotation", None
    )


def _request_field_errors(
    request: Request, exc: RequestValidationError
) -> list[dict[str, str]] | None:
    """轉換可定位的 JSON 本文錯誤，並在 API-R10 上限前先去重。"""
    route = request.scope.get("route")
    body_field = getattr(route, "body_field", None)
    # 僅 JSON 模型能安全對應本文欄位；表單與壞 JSON 不套用欄位路徑。
    if isinstance(getattr(body_field, "field_info", None), Form):
        return None
    content_type = request.headers.get("content-type", "").split(";", 1)[0]
    if not (
        content_type == "application/json" or content_type.endswith("+json")
    ):
        return None
    model = _request_body_model(request)
    if model is None:
        return None
    fields: list[dict[str, str]] = []
    for error in exc.errors():
        if error.get("type") == "json_invalid":
            return None
        item = _body_field_error(
            model,
            tuple(error.get("loc", ())),
            str(error.get("type", "")),
        )
        if item is not None:
            fields.append(item)
    return _deduplicate_field_errors(fields)[:100] or None


def _deduplicate_field_errors(
    fields: Iterable[dict[str, str]],
) -> list[dict[str, str]]:
    """保留每組 API-R10 path 與 code 的第一筆。

    union 分支可能對同一欄位重複回報安全錯誤；同一路徑的不同 code
    仍保留為不同錯誤。
    """
    unique: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for field in fields:
        key = (field["path"], field["code"])
        if key not in seen:
            seen.add(key)
            unique.append(field)
    return unique


def build_error_code_descriptions(
    enum_cls: type[DescribedStrEnum],
) -> dict[str, str]:
    """Generate a code -> description mapping from an enum.

    This is the single source of truth for error code
    descriptions (API-R07 / KD-15): no separate hand-maintained
    table exists anywhere in the repository.
    """
    return {member.value: member.description for member in enum_cls}


FIELD_ERROR_CODE_DESCRIPTIONS = build_error_code_descriptions(FieldErrorCode)


ERROR_CODE_DESCRIPTIONS: dict[str, str] = build_error_code_descriptions(
    ErrorCode
)


class APIError(Exception):
    """An application error carrying a dot-namespace error code.

    Handlers translate this into the shared JSON envelope
    ``{"error": {"code": ...}}`` with the given status code.
    """

    def __init__(
        self,
        code: ErrorCode,
        status_code: int,
        message: str = "",
        *,
        headers: dict[str, str] | None = None,
        details: dict[str, object] | list[str] | None = None,
        fields: list[dict[str, str]] | None = None,
    ) -> None:
        self.code = code
        self.status_code = status_code
        self.message = message
        self.headers = headers
        self.details = details
        self.fields = fields
        super().__init__(message or code.value)


def _http_exception_code(exc: StarletteHTTPException) -> ErrorCode:
    """Map a Starlette/FastAPI HTTPException to an error code.

    Only three formal codes exist. A 404 maps to
    ``resource.not_found`` and any 5xx maps to
    ``server.internal_error``; every other 4xx (framework-raised,
    e.g. 405/406/415) is not tied to one resource so it is folded
    into the ``request.*`` namespace as
    ``request.validation_failed``.
    """
    if exc.status_code == 404:
        return ErrorCode.RESOURCE_NOT_FOUND
    if exc.status_code >= 500:
        return ErrorCode.SERVER_INTERNAL_ERROR
    return ErrorCode.REQUEST_VALIDATION_FAILED


def register_error_handlers(app: FastAPI) -> None:
    """在 app 註冊共用例外處理器。

    所有回應都帶 error.code；APIError 明確提供 details，或套用批次
    清單上限的驗證錯誤，才帶 error.details 的白話提示。
    不回傳原始驗證訊息或例外資料。
    """

    from app.services.project_lifecycle import LifecycleError

    @app.exception_handler(LifecycleError)
    async def handle_lifecycle_error(
        request: Request, exc: LifecycleError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status,
            content={"error": {"code": exc.code}},
        )

    @app.exception_handler(APIError)
    async def handle_api_error(
        request: Request, exc: APIError
    ) -> JSONResponse:
        error: dict[str, object] = {"code": exc.code.value}
        if exc.details is not None:
            error["details"] = exc.details
        if exc.status_code == 422 and exc.fields:
            # API-R10 限制不同錯誤的數量；重複項不能先占用 100 筆額度。
            error["fields"] = [
                {"path": field["path"], "code": field["code"]}
                for field in _deduplicate_field_errors(exc.fields)[:100]
            ]
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": error},
            headers=exc.headers,
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        error: dict[str, object] = {
            "code": ErrorCode.REQUEST_VALIDATION_FAILED.value
        }
        # 批次清單改由 Pydantic 擋下，仍保留 ADM-R13 的白話提示。
        # 延後匯入，避免 batch.py 引用本模組的 APIError 時產生循環。
        from app.api.batch import MAX_BATCH_ITEMS, BatchLimitedRequest

        model = _request_body_model(request)
        if (
            isinstance(model, type)
            and issubclass(model, BatchLimitedRequest)
            and any(
                item.get("type") == "too_long"
                and item.get("ctx", {}).get("max_length") == MAX_BATCH_ITEMS
                and isinstance(item.get("input"), list)
                for item in exc.errors()
            )
        ):
            error["details"] = [
                f"一次最多選取 {MAX_BATCH_ITEMS} 筆，請減少數量後再試。"
            ]
        fields = _request_field_errors(request, exc)
        if fields is not None:
            error["fields"] = fields
        return JSONResponse(
            status_code=422,
            content={"error": error},
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        code = _http_exception_code(exc)
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": code.value}},
            headers=exc.headers,
        )

    @app.exception_handler(Exception)
    async def handle_unhandled_exception(
        request: Request, exc: Exception
    ) -> JSONResponse:
        # Do not format the exception, traceback source lines, locals,
        # request path, headers, or body: any can contain credentials.
        # Frame metadata provides actionable stack locations without
        # serializing application data (RG-M17).
        route = request.scope.get("route")
        template = getattr(route, "path", None)
        if not isinstance(template, str):
            template = "<unmatched>"
        request_id = uuid.uuid4().hex
        exception_type, safe_traceback = safe_exception_details(exc)
        logger.error(
            "Unhandled exception request_id=%s method=%s type=%s "
            "route=%s traceback=%s",
            request_id,
            request.method,
            exception_type,
            template,
            safe_traceback,
        )
        return JSONResponse(
            status_code=500,
            content={"error": {"code": ErrorCode.SERVER_INTERNAL_ERROR.value}},
            headers={"X-Request-ID": request_id},
        )
