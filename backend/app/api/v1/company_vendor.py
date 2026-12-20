"""公司廠商基本資料與聯絡窗口端點（DOM-R48、R85、R88～R91）。

沿用公司管理的 Admin 授權與子資源風格（同 ``report-profile``）：
每一塊資料各自一個子資源，聯絡窗口用 ``PUT`` 整批取代，
讓「恰好一位主要窗口」與稽核前後值都在同一個交易內完成。
"""

from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from sqlalchemy.orm import Session

from app.api.errors import APIError, ErrorCode
from app.api.pagination import write_call
from app.api.v1._management_errors import management_api_error
from app.auth.access import require_people_management
from app.auth.dependencies import get_db
from app.models import Company, CompanyContact
from app.models.company import InvalidProfileFieldError
from app.services.companies import (
    DeletedCompanyError,
    RetiredCompanyIdentifierConflictError,
    lock_company_for_mutation,
)
from app.services.company_vendor import (
    ContactInput,
    check_vendor_requirements,
    find_tax_id_duplicates,
    list_contacts,
    replace_contacts,
    update_vendor_profile,
)

router = APIRouter(
    prefix="/companies",
    tags=["companies"],
    dependencies=[Depends(require_people_management, scope="function")],
)

# 傳輸層上限：高於各欄位的領域上限，讓領域檢查自己回報超長。
_TEXT_MAX = 4096


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class VendorProfileRequest(_Body):
    """省略保留原值，null 或空白明確清空（同 DOM-R80）。"""

    vendor_code: str | None = Field(default=None, max_length=_TEXT_MAX)
    erp_vendor_code: str | None = Field(default=None, max_length=_TEXT_MAX)
    remarks: str | None = Field(default=None, max_length=_TEXT_MAX * 2)
    work_scope: str | None = Field(default=None)


class VendorProfileResponse(BaseModel):
    vendor_code: str | None
    erp_vendor_code: str | None
    remarks: str | None
    work_scope: str | None


class ContactBody(_Body):
    """一位窗口；沒有 ``id`` 代表新增，姓名與手機的必填由服務層檢查。"""

    id: UUID | None = None
    name: str | None = Field(default=None, max_length=_TEXT_MAX)
    title: str | None = Field(default=None, max_length=_TEXT_MAX)
    phone: str | None = Field(default=None, max_length=_TEXT_MAX)
    email: str | None = Field(default=None, max_length=_TEXT_MAX)
    is_primary: StrictBool = False


class ContactsRequest(_Body):
    # DOM-R85：聯絡窗口不設筆數上限，請求大小交給全域請求上限。
    items: list[ContactBody]


class ContactResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    title: str | None
    phone: str
    email: str | None
    is_primary: bool


class ContactsResponse(BaseModel):
    items: list[ContactResponse]


class CompanyRef(BaseModel):
    id: UUID
    name: str


class CompanyChecksResponse(BaseModel):
    """``missing_for_vendor`` 是加入專案作為廠商前尚缺的欄位路徑。"""

    missing_for_vendor: list[str]
    tax_id_duplicates: list[CompanyRef]


def _get_company(db: Session, company_id: UUID) -> Company:
    company = db.get(Company, company_id)
    if company is None:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404)
    return company


def _get_writable_company(db: Session, company_id: UUID) -> Company:
    """DOM-R93：拒絕對永久退場公司的子資源寫入。"""
    company = _get_company(db, company_id)
    try:
        lock_company_for_mutation(db, company)
    except DeletedCompanyError as exc:
        raise APIError(ErrorCode.RESOURCE_NOT_FOUND, 404) from exc
    return company


def _field_error(exc: InvalidProfileFieldError) -> APIError:
    return APIError(
        ErrorCode.REQUEST_VALIDATION_FAILED,
        422,
        fields=[{"path": f"/{exc.field}", "code": f"field.{exc.code}"}],
    )


def _vendor_response(company: Company) -> VendorProfileResponse:
    return VendorProfileResponse(
        vendor_code=company.vendor_code,
        erp_vendor_code=company.erp_vendor_code,
        remarks=company.remarks,
        work_scope=company.work_scope,
    )


def _contacts_response(rows: list[CompanyContact]) -> ContactsResponse:
    return ContactsResponse(
        items=[ContactResponse.model_validate(row) for row in rows]
    )


@router.get("/{company_id}/vendor-profile")
def get_vendor_profile(
    company_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> VendorProfileResponse:
    """DOM-R48：讀取廠商代碼、ERP 廠商代號與備註。"""
    return _vendor_response(_get_company(db, company_id))


@router.patch("/{company_id}/vendor-profile")
def patch_vendor_profile(
    company_id: UUID,
    body: VendorProfileRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> VendorProfileResponse:
    """DOM-R48、R49：廠商代碼不分大小寫唯一，重複回 409。"""
    company = _get_writable_company(db, company_id)
    try:
        write_call(
            lambda: update_vendor_profile(
                db, company, body.model_dump(exclude_unset=True)
            ),
            error_mapper=management_api_error,
        )
    except InvalidProfileFieldError as exc:
        raise _field_error(exc) from exc
    except RetiredCompanyIdentifierConflictError as exc:
        error_code = (
            ErrorCode.COMPANY_NAME_CONFLICT
            if exc.field == "name"
            else ErrorCode.COMPANY_VENDOR_CODE_CONFLICT
        )
        raise APIError(error_code, 409) from exc
    return _vendor_response(company)


@router.get("/{company_id}/contacts")
def get_contacts(
    company_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> ContactsResponse:
    """DOM-R85：公司聯絡窗口，依畫面順序排列。"""
    return _contacts_response(list_contacts(db, _get_company(db, company_id)))


@router.put("/{company_id}/contacts")
def put_contacts(
    company_id: UUID,
    body: ContactsRequest,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> ContactsResponse:
    """DOM-R85：整批取代；欄位錯誤以 ``/contacts/<索引>/<欄位>`` 定位。"""
    company = _get_writable_company(db, company_id)
    items = [
        ContactInput(
            id=item.id,
            name=item.name,
            title=item.title,
            phone=item.phone,
            email=item.email,
            is_primary=item.is_primary,
        )
        for item in body.items
    ]
    try:
        replace_contacts(db, company, items)
    except InvalidProfileFieldError as exc:
        raise _field_error(exc) from exc
    return _contacts_response(list_contacts(db, company))


@router.get("/{company_id}/checks")
def get_company_checks(
    company_id: UUID,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> CompanyChecksResponse:
    """DOM-R48、R80：廠商必填缺漏與同統編提示，只供畫面提醒。"""
    company = _get_company(db, company_id)
    return CompanyChecksResponse(
        missing_for_vendor=check_vendor_requirements(db, company),
        tax_id_duplicates=[
            CompanyRef(id=other.id, name=other.name)
            for other in find_tax_id_duplicates(db, company)
        ],
    )
