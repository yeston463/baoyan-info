from __future__ import annotations

from datetime import UTC, datetime

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from .config import Settings, get_settings
from .db import get_db
from .models import User, UserSession
from .security import hmac_sha256


def _extract_session_token(request: Request, settings: Settings) -> str | None:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header.removeprefix("Bearer ").strip()
        if token:
            return token
    cookie_token = request.cookies.get(settings.session_cookie_name)
    return cookie_token.strip() if cookie_token else None


def get_current_user(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> User:
    token = _extract_session_token(request, settings)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_REQUIRED", "message": "请先登录后再执行此操作。"},
        )

    token_hash = hmac_sha256(settings.session_secret, token, purpose="session")
    sess = db.query(UserSession).filter(UserSession.token_hash == token_hash).first()
    now = datetime.now(UTC)
    if sess is None or sess.revoked_at is not None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "SESSION_INVALID", "message": "登录状态已失效，请重新登录。"},
        )

    expires_at = sess.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "SESSION_EXPIRED", "message": "登录状态已过期，请重新登录。"},
        )

    user = db.get(User, sess.user_id)
    if user is None or user.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "ACCOUNT_INACTIVE", "message": "账号已注销或不存在。"},
        )
    return user


def require_operator(user: User = Depends(get_current_user)) -> User:
    if user.role not in {"operator", "admin"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "FORBIDDEN", "message": "仅内容运营或管理员可访问此接口。"},
        )
    return user
