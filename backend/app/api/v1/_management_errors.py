"""Translate known management uniqueness constraints to API codes."""

from sqlalchemy.exc import IntegrityError

from app.api.errors import APIError, ErrorCode

_CONFLICT_CODES = {
    ErrorCode.USER_USERNAME_CONFLICT,
    ErrorCode.USER_EMAIL_CONFLICT,
    ErrorCode.USER_EMPLOYEE_NO_CONFLICT,
    ErrorCode.COMPANY_NAME_CONFLICT,
    ErrorCode.COMPANY_DELETE_BLOCKED,
    ErrorCode.USER_DELETE_BLOCKED,
    ErrorCode.COMPANY_VENDOR_CODE_CONFLICT,
}


def management_error_status(code: ErrorCode) -> int:
    """Return the HTTP status for a translated management error."""
    return 409 if code in _CONFLICT_CODES else 422


def integrity_error_code(exc: IntegrityError) -> ErrorCode | None:
    """Recognize input constraints; unknown database failures stay 500."""
    diagnostic = getattr(exc.orig, "diag", None)
    constraint = getattr(diagnostic, "constraint_name", None)
    details = str(exc.orig).lower()
    if constraint == "uq_users_username" or "users.username" in details:
        return ErrorCode.USER_USERNAME_CONFLICT
    if constraint == "ix_users_email_lower" or (
        "ix_users_email_lower" in details
    ):
        return ErrorCode.USER_EMAIL_CONFLICT
    if constraint == "uq_users_company_id_employee_no" or (
        "users.company_id, users.employee_no" in details
    ):
        return ErrorCode.USER_EMPLOYEE_NO_CONFLICT
    if constraint == "ix_companies_name_lower" or (
        "ix_companies_name_lower" in details
    ):
        return ErrorCode.COMPANY_NAME_CONFLICT
    if constraint == "ix_company_reservation_name_lower" or (
        "ix_company_reservation_name_lower" in details
    ):
        return ErrorCode.COMPANY_NAME_CONFLICT
    if constraint == "ix_companies_vendor_code_lower" or (
        "ix_companies_vendor_code_lower" in details
    ):
        return ErrorCode.COMPANY_VENDOR_CODE_CONFLICT
    if constraint == "ix_company_reservation_vendor_lower" or (
        "ix_company_reservation_vendor_lower" in details
    ):
        return ErrorCode.COMPANY_VENDOR_CODE_CONFLICT
    validation_constraints = (
        "ck_users_company_fields_need_company",
        "ck_users_email_and_name_zh_required",
        "ck_users_username_reserved",
        "ck_users_username_lower",
        "ck_users_system_account",
        "ck_users_external_expiry_only",
    )
    if constraint in validation_constraints or any(
        name in details for name in validation_constraints
    ):
        return ErrorCode.REQUEST_VALIDATION_FAILED
    return None


def management_api_error(exc: Exception) -> APIError | None:
    """轉譯已知管理錯誤，不回傳拒絕原因或暴露未知資料庫錯誤。"""
    if isinstance(exc, PermissionError):
        return APIError(ErrorCode.PERMISSION_DENIED, 403)
    if not isinstance(exc, IntegrityError):
        return None
    code = integrity_error_code(exc)
    if code is None:
        return None
    field = {
        ErrorCode.USER_USERNAME_CONFLICT: "username",
        ErrorCode.USER_EMAIL_CONFLICT: "email",
        ErrorCode.USER_EMPLOYEE_NO_CONFLICT: "employee_no",
        ErrorCode.COMPANY_NAME_CONFLICT: "name",
        ErrorCode.COMPANY_VENDOR_CODE_CONFLICT: "vendor_code",
    }.get(code)
    details: dict[str, object] | None = (
        {"field": f"/{field}", "reason": "conflict"}
        if field is not None
        else None
    )
    return APIError(code, management_error_status(code), details=details)
