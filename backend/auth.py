"""Teacher authentication: password hashing, sessions and request guards.

Teacher-only scope: there are no admin or institution roles. Every account is
a teacher, and every document, paper, answer key and saved pattern belongs to
exactly one teacher.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from config import settings
from database import get_session
from models import AuthSession, Teacher

SESSION_COOKIE = settings.auth_cookie_name

_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1
_SCRYPT_DKLEN = 64


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def normalise_email(value: str) -> str:
    return (value or "").strip().casefold()


def hash_password(password: str) -> str:
    """Hash a password with scrypt and a per-password random salt."""
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=_SCRYPT_N,
        r=_SCRYPT_R,
        p=_SCRYPT_P,
        dklen=_SCRYPT_DKLEN,
    )
    return (
        f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}"
        f"${salt.hex()}${digest.hex()}"
    )


def verify_password(password: str, stored: str | None) -> bool:
    if not stored:
        return False
    try:
        algorithm, n, r, p, salt_hex, digest_hex = stored.split("$")
        if algorithm != "scrypt":
            return False
        digest = hashlib.scrypt(
            password.encode("utf-8"),
            salt=bytes.fromhex(salt_hex),
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=len(bytes.fromhex(digest_hex)),
        )
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(digest.hex(), digest_hex)


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def session_expiry() -> datetime:
    return utcnow() + timedelta(days=max(1, settings.auth_session_days))


def client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64] or None
    return request.client.host[:64] if request.client else None


async def create_session(
    session: AsyncSession,
    teacher: Teacher,
    request: Request,
) -> tuple[str, AuthSession]:
    token = new_session_token()
    row = AuthSession(
        teacher_id=teacher.id,
        token_hash=hash_session_token(token),
        auth_version=teacher.auth_version,
        user_agent=(request.headers.get("user-agent") or "")[:500] or None,
        ip_address=client_ip(request),
        expires_at=session_expiry(),
    )
    session.add(row)
    teacher.last_login_at = utcnow()
    await session.commit()
    await session.refresh(row)
    return token, row


async def revoke_session(session: AsyncSession, row: AuthSession) -> None:
    row.revoked_at = utcnow()
    await session.commit()


async def revoke_all_sessions(
    session: AsyncSession, teacher_id: uuid.UUID, *, keep_id: uuid.UUID | None = None
) -> None:
    rows = (
        await session.execute(
            select(AuthSession).where(
                AuthSession.teacher_id == teacher_id,
                AuthSession.revoked_at.is_(None),
            )
        )
    ).scalars()
    now = utcnow()
    for row in rows:
        if keep_id is not None and row.id == keep_id:
            continue
        row.revoked_at = now
    await session.commit()


def bearer_token(request: Request) -> str | None:
    header = request.headers.get("authorization") or ""
    if header.lower().startswith("bearer "):
        return header[7:].strip() or None
    cookie = request.cookies.get(SESSION_COOKIE)
    return cookie or None


async def resolve_session(
    session: AsyncSession, token: str | None
) -> tuple[Teacher, AuthSession] | None:
    if not token:
        return None
    row = (
        await session.execute(
            select(AuthSession).where(
                AuthSession.token_hash == hash_session_token(token)
            )
        )
    ).scalar_one_or_none()
    if row is None or row.revoked_at is not None:
        return None
    if row.expires_at <= utcnow():
        return None
    teacher = await session.get(Teacher, row.teacher_id)
    if teacher is None or not teacher.is_active:
        return None
    if teacher.auth_version != row.auth_version:
        return None
    return teacher, row


async def current_teacher(
    request: Request,
    session: Annotated[AsyncSession, Depends(get_session)],
) -> Teacher:
    resolved = await resolve_session(session, bearer_token(request))
    if resolved is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sign in to continue.",
        )
    teacher, row = resolved
    request.state.auth_session = row
    request.state.teacher = teacher
    return teacher


CurrentTeacher = Annotated[Teacher, Depends(current_teacher)]
SessionDep = Annotated[AsyncSession, Depends(get_session)]


def set_session_cookie(response, token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        max_age=max(1, settings.auth_session_days) * 24 * 3600,
        httponly=True,
        secure=settings.auth_cookie_secure,
        samesite=settings.auth_cookie_samesite,
        path="/",
    )


def clear_session_cookie(response) -> None:
    response.delete_cookie(key=SESSION_COOKIE, path="/")
