from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.db import get_db
from .service import SSOService
from fastapi.responses import RedirectResponse
from typing import Optional
import logging

logger = logging.getLogger(__name__)

router = APIRouter(tags=["SSO Integration"])

# NOTE: NO /login route here. The /login route in main.py handles
# SSO redirect logic directly to avoid route conflicts.

@router.get("/api/sso/config")
async def get_sso_config(db: AsyncSession = Depends(get_db)):
    """API for the sub-project's Admin Panel to show current settings."""
    config = await SSOService.get_config(db)
    return config.to_dict()

import time
import asyncio

_HEALTH_CACHE = {"status": False, "ts": 0}

def _check_host(host: str, port: int) -> bool:
    import socket
    try:
        with socket.create_connection((host, port), timeout=0.5):
            return True
    except Exception:
        return False

@router.get("/api/v1/auth/config")
async def get_auth_config(response: Response, db: AsyncSession = Depends(get_db)):
    """Public authentication configuration endpoint for pure SPA."""
    from app.modules.deck.routes.media_resolver import get_sso_server_url
    central_url = await get_sso_server_url(db)

    config = await SSOService.get_config(db)
    server_url = central_url or (config.server_url.rstrip("/") if config and config.server_url else "")
    
    sso_active = config.is_enabled
    if sso_active and server_url:
        now = time.time()
        if now - _HEALTH_CACHE["ts"] < 30:
            sso_active = _HEALTH_CACHE["status"]
        else:
            import urllib.parse
            try:
                parsed = urllib.parse.urlparse(server_url)
                host = parsed.hostname
                port = parsed.port or (443 if parsed.scheme == "https" else 80)
                if not host:
                    sso_active = False
                else:
                    sso_active = await asyncio.to_thread(_check_host, host, port)
            except Exception:
                sso_active = False
            _HEALTH_CACHE["status"] = sso_active
            _HEALTH_CACHE["ts"] = now
            
    response.headers["Cache-Control"] = "public, max-age=60, stale-while-revalidate=300"
    return {
        "auth_provider": "central" if sso_active else "local",
        "sso_enabled": sso_active,
        "central_auth_url": server_url,
        "jump_url": f"{server_url}/api/auth/jump/{config.client_id}" if sso_active and server_url else None
    }


@router.post("/api/sso/config")
async def update_sso_config(data: dict, db: AsyncSession = Depends(get_db)):
    """API for the sub-project's Admin Panel to toggle SSO and update settings."""
    config = await SSOService.get_config(db)
    config.is_enabled = data.get("is_enabled", config.is_enabled)
    config.server_url = data.get("server_url", config.server_url)
    config.client_id = data.get("client_id", config.client_id)
    config.client_secret = data.get("client_secret", config.client_secret)
    await db.commit()
    return {"success": True}

@router.get("/auth-center/callback")
async def sso_callback(request: Request, code: Optional[str] = None, db: AsyncSession = Depends(get_db)):
    """Standardized callback for CentralAuth SSO."""
    if not code:
        logger.error("SSO callback called without code parameter. Gracefully redirecting to /login to trigger automatic SSO flow.")
        return RedirectResponse(url="/login", status_code=303)
    
    try:
        user_data, error = await SSOService.verify_sso_code(db, code)
    except Exception as e:
        logger.error(f"SSO verification exception: {e}")
        return RedirectResponse(url="/login?backdoor=1&error=SSO+service+error", status_code=303)
    
    if error:
        logger.error(f"SSO verification error: {error}")
        return RedirectResponse(url=f"/login?backdoor=1&error={error}", status_code=303)
    
    if not user_data:
        return RedirectResponse(url="/login?backdoor=1&error=No+user+data+returned", status_code=303)
    
    # Sync or Find user in local DB
    from app.modules.auth.models import User
    from sqlalchemy import select
    
    sso_id = str(user_data.get("id"))
    username = user_data.get("username")
    email = user_data.get("email")
    role = user_data.get("role")
    
    # 1. Try to find by sso_id
    result = await db.execute(select(User).where(User.sso_id == sso_id))
    user = result.scalar_one_or_none()
    
    if not user and email:
        # 2. Try to find by email
        result = await db.execute(select(User).where(User.email == email))
        user = result.scalar_one_or_none()

    if not user and username:
        # 3. Try to find by username
        result = await db.execute(select(User).where(User.username == username))
        user = result.scalar_one_or_none()

    if user:
        # Link or sync account to SSO
        user.sso_id = sso_id
        if username:
            uname_dup = await db.execute(select(User).where(User.username == username, User.id != user.id))
            if uname_dup.scalar_one_or_none() is None:
                user.username = username
        if email:
            email_dup = await db.execute(select(User).where(User.email == email, User.id != user.id))
            if email_dup.scalar_one_or_none() is None:
                user.email = email
    else:
        # 4. Create new user with collision guards
        target_username = username or f"user_{sso_id}"
        uname_dup = await db.execute(select(User).where(User.username == target_username))
        if uname_dup.scalar_one_or_none() is not None:
            target_username = f"{target_username}_{sso_id[-4:]}"

        target_email = email
        if target_email:
            email_dup = await db.execute(select(User).where(User.email == target_email))
            if email_dup.scalar_one_or_none() is not None:
                target_email = None

        user = User(
            username=target_username,
            email=target_email,
            full_name=username or target_username,
            sso_id=sso_id
        )
        db.add(user)
    
    if role:
        user.role = role
    
    try:
        await db.commit()
        await db.refresh(user)
    except Exception as commit_err:
        await db.rollback()
        logger.error(f"Failed to persist SSO user: {commit_err}")
        return RedirectResponse(url="/login?backdoor=1&error=User+sync+failed", status_code=303)
    
    logger.info(f"SSO login success for user: {user.username} (id={user.id})")
    
    res = RedirectResponse(url="/", status_code=303)
    from app.modules.sso_module.cookie_signer import sign_cookie
    from app.core.config import settings
    signed_id = sign_cookie(str(user.id), settings.SECRET_KEY)
    res.set_cookie(key="user_id", value=signed_id, httponly=True, path="/", samesite="lax", max_age=2592000)
    return res

from pydantic import BaseModel
from fastapi import HTTPException

class HandshakeRequest(BaseModel):
    client_id: str
    client_secret: str

@router.post("/api/admin/sso/handshake")
async def sso_handshake(req: HandshakeRequest, db: AsyncSession = Depends(get_db)):
    """Dynamic DB discovery endpoint for CentralAuth Hub."""
    config = await SSOService.get_config(db)
    
    # If config not in DB yet, fallback to environment settings
    from app.core.config import settings
    expected_client_id = config.client_id or settings.CLIENT_ID
    expected_client_secret = config.client_secret or settings.CLIENT_SECRET
    
    if expected_client_id != req.client_id:
        raise HTTPException(status_code=401, detail="Client ID mismatch")
        
    if expected_client_secret != req.client_secret:
        raise HTTPException(status_code=401, detail="Client Secret mismatch")
        
    # Get absolute DB path
    db_url = settings.DATABASE_URL
    # Remove sqlite+aiosqlite:/// prefix
    import os
    db_path = db_url.split("///")[-1] if "///" in db_url else db_url
    if not os.path.isabs(db_path):
        # Resolve against project directory if relative
        project_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        db_path = os.path.abspath(os.path.join(project_root, db_path))
        
    return {
        "success": True,
        "db_path": db_path
    }
