from fastapi import APIRouter, Request, Depends, Response, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
import httpx
import time
from app.core.db import get_db
from app.modules.auth.services.auth_service import AuthService
from app.modules.admin.interface import AdminInterface
from app.modules.admin.models import SystemConfig
from app.modules.sso_module.service import SSOService

router = APIRouter(prefix="/admin", tags=["Admin"])

@router.post("/ecosystem-sync")
async def ecosystem_sync(
    request: Request,
    data: dict,
    db: AsyncSession = Depends(get_db)
):
    sso_config = await AdminInterface.get_sso_config(db)
    
    # CentralAuth sends client_secret as hub_secret for verification
    hub_secret = data.get("hub_secret") or data.get("client_secret")
    if not hub_secret or hub_secret != sso_config.get("client_secret"):
        return Response(content="Unauthorized: Invalid Secret", status_code=401)

    # Sync users
    from app.modules.auth.models import User
    users = data.get("users", [])
    synced_count = 0
    for u_data in users:
        email = u_data.get("email")
        username = u_data.get("username")
        if not email or not username: continue
        
        # 1. Try to find by email first
        user = await AuthService.get_user_by_email(db, email)
        
        # 2. If not found by email, try to find by username (to avoid UNIQUE constraint failure)
        if not user:
            user = await AuthService.get_user_by_username(db, username)
        
        if not user:
            # 3. Create new user if not found by either email or username
            user = User(
                email=email,
                username=username,
                full_name=u_data.get("full_name") or username,
                role=u_data.get("role") or "free_user",
                hashed_password=u_data.get("password_hash")
            )
            db.add(user)
        else:
            # 4. Update existing user (found by either email or username)
            # hub is source of truth
            user.email = email 
            user.username = username
            user.full_name = u_data.get("full_name", user.full_name)
            if u_data.get("role"):
                user.role = u_data.get("role")
            
            if u_data.get("password_hash"):
                user.hashed_password = u_data.get("password_hash")
                
        synced_count += 1
    
    # Update CentralAuth URL if provided and changed
    server_address = data.get("server_address")
    if server_address:
        server_address = server_address.rstrip('/')
        if server_address != sso_config.get("central_auth_url"):
            sso_config["central_auth_url"] = server_address
            # Update config without requiring a real admin session (id=0)
            await AdminInterface.update_sso_config(db, sso_config, 0)

    await db.commit()
    return {"status": "success", "message": f"Synced {synced_count} users successfully."}

@router.get("/stats")
async def api_admin_stats(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    from app.modules.deck.models import FlashcardDeck, UserAnswer
    from app.modules.auth.models import User as UserDB
    
    user_count_result = await db.execute(select(func.count(UserDB.id)))
    quiz_count_result = await db.execute(select(func.count(FlashcardDeck.id)))
    total_answers_result = await db.execute(select(func.count(UserAnswer.id)))
    
    sso_config = await AdminInterface.get_sso_config(db)
    
    return {
        "user_count": user_count_result.scalar(),
        "quiz_count": quiz_count_result.scalar(),
        "deck_count": quiz_count_result.scalar(),
        "total_answers": total_answers_result.scalar(),
        "sso_config": {
            "central_auth_url": sso_config.get("central_auth_url") if isinstance(sso_config, dict) else getattr(sso_config, "central_auth_url", ""),
            "client_id": sso_config.get("client_id") if isinstance(sso_config, dict) else getattr(sso_config, "client_id", ""),
            "enabled": sso_config.get("enabled", False) if isinstance(sso_config, dict) else getattr(sso_config, "enabled", False)
        }
    }

@router.get("/sso")
async def api_admin_sso(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    sso_config = await AdminInterface.get_sso_config(db)
    return {
        "central_auth_url": sso_config.get("central_auth_url") if isinstance(sso_config, dict) else getattr(sso_config, "central_auth_url", ""),
        "client_id": sso_config.get("client_id") if isinstance(sso_config, dict) else getattr(sso_config, "client_id", ""),
        "client_secret": sso_config.get("client_secret") if isinstance(sso_config, dict) else getattr(sso_config, "client_secret", ""),
        "enabled": sso_config.get("enabled", False) if isinstance(sso_config, dict) else getattr(sso_config, "enabled", False)
    }

@router.post("/sso")
async def api_admin_sso_update(
    request: Request,
    data: dict,
    db: AsyncSession = Depends(get_db)
):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    config_data = {
        "central_auth_url": data.get("central_auth_url"),
        "client_id": data.get("client_id"),
        "client_secret": data.get("client_secret"),
        "enabled": data.get("enabled", False)
    }
    await AdminInterface.update_sso_config(db, config_data, user.id)
    return {"status": "success", "message": "SSO configuration updated successfully!"}

@router.post("/sso/test")
async def test_sso_connection(
    request: Request,
    data: dict,
    db: AsyncSession = Depends(get_db)
):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        raise HTTPException(status_code=401, detail="Unauthorized")
    
    ca_url = data.get("central_auth_url", "").rstrip('/')
    if not ca_url:
        return {"status": "error", "message": "Invalid URL"}
    
    try:
        async with httpx.AsyncClient() as client:
            resp = await client.get(f"{ca_url}/api/auth/health", timeout=5.0)
            if resp.status_code == 200:
                return {"status": "success", "message": "Connection Successful!"}
            else:
                return {"status": "error", "message": f"CentralAuth returned {resp.status_code}"}
    except Exception as e:
        return {"status": "error", "message": f"Connection Failed: {str(e)}"}

@router.get("/ai")
async def api_admin_ai(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    ai_config = await AdminInterface.get_ai_config(db)
    return {
        "api_key": ai_config.get("api_key", "") if isinstance(ai_config, dict) else getattr(ai_config, "api_key", ""),
        "model_id": ai_config.get("model_id", "gemini-2.5-flash") if isinstance(ai_config, dict) else getattr(ai_config, "model_id", "gemini-2.5-flash"),
        "enabled": ai_config.get("enabled", False) if isinstance(ai_config, dict) else getattr(ai_config, "enabled", False)
    }

@router.post("/ai")
async def api_admin_ai_update(
    request: Request,
    data: dict,
    db: AsyncSession = Depends(get_db)
):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    config_data = {
        "api_key": data.get("api_key"),
        "model_id": data.get("model_id", "gemini-2.5-flash"),
        "enabled": data.get("enabled", False)
    }
    await AdminInterface.update_ai_config(db, config_data, user.id)
    return {"status": "success", "message": "AI configuration updated successfully!"}

@router.post("/ai/list-models")
async def list_ai_models(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=403, content={"error": "Unauthorized"})
    
    data = await request.json()
    api_key = data.get("api_key")
    if not api_key:
        return JSONResponse(status_code=400, content={"error": "API Key required"})
    
    try:
        from google import genai
        client = genai.Client(api_key=api_key)
        models = []
        model_list = list(client.models.list())
        
        for m in model_list:
            methods = getattr(m, 'supported_generation_methods', [])
            is_generative = any('generateContent' in str(method) or 'generate_content' in str(method) for method in methods)
            
            if is_generative or not methods:
                model_id = m.name.split('/')[-1] if '/' in m.name else m.name
                models.append({
                    "id": model_id, 
                    "display_name": m.display_name or model_id,
                    "is_generative": is_generative
                })
        
        if not models and model_list:
            models = [{"id": m.name.split('/')[-1], "display_name": m.display_name or m.name} for m in model_list]
            
        return {"models": models}
    except Exception as e:
        error_msg = str(e)
        if "API_KEY_INVALID" in error_msg:
            error_msg = "Invalid API Key. Please check your Google AI Studio settings."
        return JSONResponse(status_code=500, content={"error": error_msg})

@router.get("/users")
async def api_admin_users(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    from app.modules.auth.models import User as UserDB
    users_result = await db.execute(select(UserDB))
    users = users_result.scalars().all()
    
    return [
        {
            "id": u.id,
            "username": u.username,
            "email": u.email,
            "role": u.role
        } for u in users
    ]

@router.post("/users/{user_id}/role")
async def api_admin_update_user_role(user_id: int, payload: dict, request: Request, db: AsyncSession = Depends(get_db)):
    current_user = await AuthService.get_current_user(request, db)
    if not current_user or current_user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    role = payload.get("role")
    if role not in ["admin", "free_user", "vip_user", "mod", "guest"]:
        return JSONResponse(status_code=400, content={"error": "Invalid role"})
        
    from app.modules.auth.models import User as UserDB
    user_result = await db.execute(select(UserDB).where(UserDB.id == user_id))
    user_to_update = user_result.scalar_one_or_none()
    if not user_to_update:
        return JSONResponse(status_code=404, content={"error": "User not found"})
        
    if user_to_update.id == current_user.id and role != "admin":
        return JSONResponse(status_code=400, content={"error": "You cannot demote yourself from Admin"})
        
    user_to_update.role = role
    await db.commit()
    return {"status": "success", "user_id": user_id, "new_role": role}

@router.get("/maintenance")
async def api_admin_maintenance(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    maintenance_config_result = await db.execute(select(SystemConfig).where(SystemConfig.id == "maintenance_mode"))
    maintenance_config = maintenance_config_result.scalar_one_or_none()
    is_enabled = maintenance_config.value.get("enabled", False) if maintenance_config else False
    return {"maintenance_enabled": is_enabled}

@router.post("/maintenance/toggle")
async def api_toggle_maintenance(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    config_result = await db.execute(select(SystemConfig).where(SystemConfig.id == "maintenance_mode"))
    config = config_result.scalar_one_or_none()
    if not config:
        config = SystemConfig(id="maintenance_mode", value={"enabled": True})
        db.add(config)
        is_enabled = True
    else:
        is_enabled = not config.value.get("enabled", False)
        config.value = {"enabled": is_enabled}
    
    await db.commit()
    return {"status": "success", "maintenance_enabled": is_enabled}

@router.get("/telegram")
async def api_admin_telegram(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    res = await db.execute(select(SystemConfig).where(SystemConfig.id == "telegram_config"))
    config = res.scalar_one_or_none()
    config_value = config.value if config and config.value else {}
    return {
        "bot_token": config_value.get("bot_token", ""),
        "bot_username": config_value.get("bot_username", ""),
        "enabled": config_value.get("enabled", False)
    }

@router.post("/telegram")
async def api_admin_telegram_update(
    request: Request,
    data: dict,
    db: AsyncSession = Depends(get_db)
):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    config_data = {
        "bot_token": data.get("bot_token"),
        "bot_username": data.get("bot_username"),
        "enabled": data.get("enabled", False)
    }
    
    res = await db.execute(select(SystemConfig).where(SystemConfig.id == "telegram_config"))
    config = res.scalar_one_or_none()
    if not config:
        config = SystemConfig(id="telegram_config", value=config_data)
        db.add(config)
    else:
        config.value = config_data
        
    await db.commit()
    
    # Restart bot with new config
    import asyncio
    from app.modules.notification.services.bot_service import init_bot_app
    asyncio.create_task(init_bot_app())
    
    return {"status": "success", "message": "Telegram configuration updated successfully!"}

@router.post("/telegram/test")
async def test_telegram_bot(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    res = await db.execute(select(SystemConfig).where(SystemConfig.id == "telegram_config"))
    config = res.scalar_one_or_none()
    if not config or not config.value or not config.value.get("bot_token"):
        return {"status": "error", "message": "Bot token not configured"}
        
    token = config.value.get("bot_token")
    try:
        async with httpx.AsyncClient() as client:
            resp = await client.get(f"https://api.telegram.org/bot{token}/getMe", timeout=10)
            data = resp.json()
            if data.get("ok"):
                bot_info = data["result"]
                return {
                    "status": "success",
                    "message": f"Connected to bot: {bot_info.get('first_name')} (@{bot_info.get('username')})"
                }
            else:
                return {"status": "error", "message": data.get("description", "Unknown error")}
    except Exception as e:
        return {"status": "error", "message": f"Connection error: {e}"}

@router.post("/telegram/broadcast")
async def broadcast_telegram_message(request: Request, data: dict, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    message = data.get("message")
    if not message or not message.strip():
        return {"status": "error", "message": "Message cannot be empty"}
        
    from app.modules.notification.models import UserTelegramConfig
    from app.modules.notification.services.telegram_service import TelegramService
    
    res = await db.execute(select(UserTelegramConfig).where(
        UserTelegramConfig.telegram_chat_id.isnot(None),
        UserTelegramConfig.is_active == True
    ))
    configs = res.scalars().all()
    
    success_count = 0
    for config in configs:
        if await TelegramService.send_message(db, config.telegram_chat_id, message):
            success_count += 1
            
    return {"status": "success", "message": f"Broadcast sent successfully to {success_count} user(s)."}

@router.get("/decks")
async def get_admin_decks(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    from app.modules.deck.models import FlashcardDeck
    res = await db.execute(select(FlashcardDeck).order_by(FlashcardDeck.title.asc()))
    decks = res.scalars().all()
    
    return [
        {
            "id": d.id,
            "title": d.title,
            "description": d.description,
            "practice_settings": d.practice_settings
        }
        for d in decks
    ]

@router.get("/templates")
async def get_admin_study_templates(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    
    templates = await AdminInterface.get_study_templates(db)
    return templates

@router.post("/templates")
async def create_admin_study_template(request: Request, data: dict, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    
    name = (data.get("name") or "").strip()
    if not name:
        return JSONResponse(status_code=400, content={"error": "Template name is required."})
    
    from app.modules.deck.utils import SYSTEM_STUDY_DEFAULTS
    templates = await AdminInterface.get_study_templates(db)
    
    template_id = data.get("id") or f"template-{int(time.time() * 1000)}"
    # Ensure ID uniqueness
    existing_ids = {t.get("id") for t in templates}
    if template_id in existing_ids:
        template_id = f"{template_id}-{int(time.time() * 1000)}"

    raw_settings = data.get("settings") or {}
    merged_settings = {**SYSTEM_STUDY_DEFAULTS, **raw_settings}

    new_template = {
        "id": template_id,
        "name": name,
        "description": (data.get("description") or "").strip(),
        "icon": data.get("icon") or "sparkles",
        "badge": (data.get("badge") or "").strip() or None,
        "is_system": True,
        "settings": merged_settings
    }
    
    updated_templates = list(templates) + [new_template]
    await AdminInterface.update_study_templates(db, updated_templates, user.id)
    return {"status": "success", "message": "Study template created successfully.", "template": new_template}

@router.put("/templates/{template_id}")
async def update_admin_study_template(template_id: str, request: Request, data: dict, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    
    templates = await AdminInterface.get_study_templates(db)
    target_idx = None
    for idx, t in enumerate(templates):
        if t.get("id") == template_id:
            target_idx = idx
            break
            
    if target_idx is None:
        return JSONResponse(status_code=404, content={"error": f"Template with id '{template_id}' not found."})
        
    current = templates[target_idx]
    name = (data.get("name") or current.get("name", "")).strip()
    if not name:
        return JSONResponse(status_code=400, content={"error": "Template name cannot be empty."})

    from app.modules.deck.utils import SYSTEM_STUDY_DEFAULTS
    current_settings = current.get("settings") or SYSTEM_STUDY_DEFAULTS
    new_settings = data.get("settings") or {}
    merged_settings = {**current_settings, **new_settings}

    updated_template = {
        **current,
        "name": name,
        "description": data.get("description", current.get("description", "")),
        "icon": data.get("icon", current.get("icon", "sparkles")),
        "badge": data.get("badge", current.get("badge")),
        "is_system": True,
        "settings": merged_settings
    }

    updated_templates = list(templates)
    updated_templates[target_idx] = updated_template
    await AdminInterface.update_study_templates(db, updated_templates, user.id)
    return {"status": "success", "message": "Study template updated successfully.", "template": updated_template}

@router.delete("/templates/{template_id}")
async def delete_admin_study_template(template_id: str, request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    templates = await AdminInterface.get_study_templates(db)
    updated_templates = [t for t in templates if t.get("id") != template_id]
    
    if len(updated_templates) == len(templates):
        return JSONResponse(status_code=404, content={"error": f"Template with id '{template_id}' not found."})
        
    await AdminInterface.update_study_templates(db, updated_templates, user.id)
    return {"status": "success", "message": f"Template '{template_id}' deleted successfully."}

@router.post("/templates/reset")
async def reset_admin_study_templates(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
        
    reset_templates = await AdminInterface.reset_study_templates(db, user.id)
    return {"status": "success", "message": "Study templates reset to system defaults.", "templates": reset_templates}


@router.get("/card-tags/public")
async def get_public_global_card_tags(response: Response, db: AsyncSession = Depends(get_db)):
    tags = await AdminInterface.get_global_card_tags(db)
    response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=600"
    return {"tags": tags}


@router.get("/card-tags")
async def get_admin_global_card_tags(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    tags = await AdminInterface.get_global_card_tags(db)
    return {"tags": tags}


@router.put("/card-tags")
async def update_admin_global_card_tags(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    data = await request.json()
    tags = data.get("tags") if isinstance(data, dict) else None
    if not isinstance(tags, dict):
        return JSONResponse(status_code=400, content={"error": "Invalid tags payload"})
    saved = await AdminInterface.update_global_card_tags(db, tags, user.id)
    return {"status": "success", "tags": saved}


@router.post("/card-tags/reset")
async def reset_admin_global_card_tags(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    tags = await AdminInterface.reset_global_card_tags(db, user.id)
    return {"status": "success", "tags": tags}


@router.get("/mascots/public")
async def get_public_mascots(response: Response, db: AsyncSession = Depends(get_db)):
    mascots = await AdminInterface.get_mascots(db)
    response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=600"
    return {"mascots": mascots}


@router.get("/mascots")
async def get_admin_mascots(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    mascots = await AdminInterface.get_mascots(db)
    return {"mascots": mascots}


@router.put("/mascots")
async def update_admin_mascots(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    data = await request.json()
    mascots = data.get("mascots") if isinstance(data, dict) else None
    if not isinstance(mascots, dict):
        return JSONResponse(status_code=400, content={"error": "Invalid mascots payload"})
    saved = await AdminInterface.update_mascots(db, mascots, user.id)
    return {"status": "success", "mascots": saved}


@router.post("/mascots/reset")
async def reset_admin_mascots(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    mascots = await AdminInterface.reset_mascots(db, user.id)
    return {"status": "success", "mascots": mascots}


@router.get("/dashboard-config/public")
async def get_public_dashboard_config(response: Response, db: AsyncSession = Depends(get_db)):
    config = await AdminInterface.get_dashboard_config(db)
    response.headers["Cache-Control"] = "public, max-age=60, stale-while-revalidate=300"
    return {"config": config}


@router.get("/dashboard-config")
async def get_admin_dashboard_config(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    config = await AdminInterface.get_dashboard_config(db)
    return {"config": config}


@router.put("/dashboard-config")
async def update_admin_dashboard_config(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    data = await request.json()
    config_payload = data.get("config") if isinstance(data, dict) else None
    if not isinstance(config_payload, dict):
        return JSONResponse(status_code=400, content={"error": "Invalid config payload"})
    saved = await AdminInterface.update_dashboard_config(db, config_payload, user.id)
    return {"status": "success", "config": saved}


@router.post("/dashboard-config/reset")
async def reset_admin_dashboard_config(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user or user.role != "admin":
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    config = await AdminInterface.reset_dashboard_config(db, user.id)
    return {"status": "success", "config": config}

