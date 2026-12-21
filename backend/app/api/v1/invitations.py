"""接受邀請的公開入口（AUT-R57、AUT-R62）。

只憑邀請 token 完成；token 從請求本體讀取、不出現在 path 或 query。
成功不建立登入，本人之後回登入頁用新設定的密碼登入。
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.auth import invitations
from app.auth.access import PUBLIC
from app.auth.account_mail import require_enabled
from app.auth.dependencies import get_db
from app.mail.settings import get_mail_settings

router = APIRouter(prefix="/auth", tags=["auth"])


class InvitationAcceptance(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(max_length=200)
    password: str = Field(max_length=1024)


@router.post("/invitation-acceptances", status_code=204, dependencies=[PUBLIC])
def accept_invitation(
    body: InvitationAcceptance,
    db: Session = Depends(get_db, scope="function"),  # noqa
) -> None:
    """AUT-R62：只接受 invitation token；成功轉 ready 並驗證 email。"""
    require_enabled(get_mail_settings())
    invitations.accept_invitation(db, body.token, body.password)
