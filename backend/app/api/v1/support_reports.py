"""SUP-R49：公開回報，完全不讀 Cookie／登入狀態。"""

import time

from anyio import CapacityLimiter, to_thread
from anyio.lowlevel import RunVar
from fastapi import APIRouter, Request
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from app.api.errors import APIError, ErrorCode
from app.api.v1.deployment import get_deployment
from app.auth.access import PUBLIC
from app.db import clock
from app.db.engine import get_session_factory
from app.mail import support
from app.mail.settings import get_mail_settings
from app.mail.support_input import (
    IMAGE_CONCURRENCY,
    ReportInputError,
    encode_images,
    validate_fields,
)
from app.mail.support_multipart import read_report
from app.mail.support_settings import get_support_settings

router = APIRouter(prefix="/support", tags=["support"])

# 請求路徑的清理只做保底（worker 每分鐘清一次），避免每個請求都鎖 gate。
CLEANUP_INTERVAL_SECONDS = 60
_next_cleanup = 0.0
# 重編碼最多 2 個執行、6 個等待；其餘回 503，不讓等待者無限堆積。
# 以最壞單次約數秒估算，排隊者最久等約十來秒，仍在代理逾時之內。
IMAGE_WAITING_LIMIT = 6
IMAGE_QUEUE_LIMIT = IMAGE_CONCURRENCY + IMAGE_WAITING_LIMIT
_image_inflight = 0
_image_limiters: RunVar[CapacityLimiter] = RunVar("support_image_limiter")


def _image_limiter() -> CapacityLimiter:
    # 等待重編碼者不占用共用 worker，其他端點仍可正常使用執行緒。
    try:
        return _image_limiters.get()
    except LookupError:
        limiter = CapacityLimiter(IMAGE_CONCURRENCY)
        _image_limiters.set(limiter)
        return limiter


class ReportResponse(BaseModel):
    """只承諾受理；重送憑證不寫入寄送紀錄與日誌。"""

    number: str
    status: str
    retry: str


@router.post(
    "/reports",
    dependencies=[PUBLIC],
    status_code=202,
    response_model=ReportResponse,
)
async def report_problem(request: Request) -> dict[str, str]:
    """有界串流與逐圖處理後排程，SMTP 留在背景 worker。"""
    received_at = clock.utc_now()
    settings = get_mail_settings()
    limits = get_support_settings()
    factory = get_session_factory()
    # 清理獨立交易，off、輸入不合法或限速也不能延後既有內容刪除。
    await run_in_threadpool(_cleanup, factory, settings)
    if settings.mode == "off":
        raise APIError(ErrorCode.MAIL_DISABLED, 503)
    try:
        await run_in_threadpool(
            _preflight,
            factory,
            limits,
            request.client.host if request.client else None,
        )
    except support.SupportLimitError as error:
        raise APIError(
            ErrorCode.MAIL_RATE_LIMITED,
            429,
            headers={"Retry-After": str(error.seconds)},
        ) from None
    except SQLAlchemyError:
        raise APIError(ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE, 503) from None
    try:
        fields, files = await read_report(request, limits.image_limit)
        fields = validate_fields(fields)
        images, used = await _encode(files, limits.image_limit)
    except ReportInputError as error:
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[
                {
                    "path": f"/{error.field}" if error.field else "",
                    "code": "invalid",
                }
            ],
        ) from None
    except (ValueError, KeyError):
        raise APIError(
            ErrorCode.REQUEST_VALIDATION_FAILED,
            422,
            fields=[{"path": "", "code": "invalid"}],
        ) from None
    try:
        return await run_in_threadpool(
            _queue,
            factory,
            fields,
            images,
            used,
            settings,
            limits,
            request.client.host if request.client else None,
            request.headers.get("user-agent", ""),
            get_deployment(request).config.identity.site_code,
            received_at,
        )
    except support.SupportCapacityError:
        raise APIError(ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE, 503) from None
    except support.SupportLimitError as error:
        raise APIError(
            ErrorCode.MAIL_RATE_LIMITED,
            429,
            headers={"Retry-After": str(error.seconds)},
        ) from None
    except ValueError:
        raise APIError(ErrorCode.REQUEST_VALIDATION_FAILED, 422) from None
    except SQLAlchemyError:
        # 例外的 SQL parameters 可能帶全文，禁止往通用日誌傳遞。
        raise APIError(ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE, 503) from None


async def _encode(files: list[bytes], limit: int) -> tuple[bytes, int]:
    """只計有圖片的請求；單執行緒事件迴圈內增減，不會競爭。"""
    global _image_inflight
    if not files:
        return await to_thread.run_sync(encode_images, files, limit)
    if _image_inflight >= IMAGE_QUEUE_LIMIT:
        raise APIError(
            ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE,
            503,
            headers={"Retry-After": "10"},
        )
    _image_inflight += 1
    try:
        return await to_thread.run_sync(
            encode_images, files, limit, limiter=_image_limiter()
        )
    finally:
        _image_inflight -= 1


def _cleanup(factory, settings):
    global _next_cleanup
    if time.monotonic() < _next_cleanup:
        return
    _next_cleanup = time.monotonic() + CLEANUP_INTERVAL_SECONDS
    try:
        with factory.begin() as db:
            support.cleanup(db, settings)
    except SQLAlchemyError:
        raise APIError(ErrorCode.SERVER_TEMPORARILY_UNAVAILABLE, 503) from None


def _queue(
    factory,
    fields,
    images,
    used,
    settings,
    limits,
    ip,
    agent,
    site,
    received_at,
):
    with factory.begin() as db:
        return support.queue_report(
            db,
            fields,
            images,
            used,
            settings,
            limits,
            ip=ip,
            agent=agent,
            site_code=site,
            received_at=received_at,
        )


def _preflight(factory, limits, ip):
    with factory.begin() as db:
        support.take_attempt(db, limits, ip)
