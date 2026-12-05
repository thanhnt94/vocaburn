from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.modules.admin.models import SystemConfig, AdminLog

class AdminInterface:
    @staticmethod
    async def get_sso_config(db: AsyncSession):
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "sso_config"))
        config = result.scalar_one_or_none()
        if config and isinstance(config.value, dict):
            return config.value

        # Fallback to SSOConfig table if exists
        try:
            from app.modules.sso_module.models import SSOConfig
            sso_res = await db.execute(select(SSOConfig))
            sso_obj = sso_res.scalar_one_or_none()
            if sso_obj and sso_obj.server_url:
                return {
                    "central_auth_url": sso_obj.server_url,
                    "client_id": sso_obj.client_id or "",
                    "client_secret": sso_obj.client_secret or "",
                    "enabled": bool(sso_obj.is_enabled)
                }
        except Exception:
            pass

        from app.core.config import settings
        default_url = getattr(settings, "CENTRAL_AUTH_URL", "") or ""
        return {
            "central_auth_url": default_url,
            "client_id": getattr(settings, "CLIENT_ID", "") or "",
            "client_secret": getattr(settings, "CLIENT_SECRET", "") or "",
            "enabled": False
        }

    @staticmethod
    async def update_sso_config(db: AsyncSession, config_data: dict, admin_id: int):
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "sso_config"))
        config = result.scalar_one_or_none()
        if not config:
            config = SystemConfig(id="sso_config")
            db.add(config)
        
        config.value = config_data
        
        # Keep sso_settings table (SSOConfig model) in sync for auth system routes
        try:
            from app.modules.sso_module.models import SSOConfig
            sso_result = await db.execute(select(SSOConfig))
            sso_config = sso_result.scalar_one_or_none()
            if not sso_config:
                sso_config = SSOConfig()
                db.add(sso_config)
            
            sso_config.is_enabled = bool(config_data.get("enabled", False))
            sso_config.server_url = config_data.get("central_auth_url")
            sso_config.client_id = config_data.get("client_id")
            sso_config.client_secret = config_data.get("client_secret")
        except Exception as e:
            # Prevent failure if tables are migrating
            pass
        
        # Log action
        log = AdminLog(admin_id=admin_id, action="UPDATE_SSO", details="Updated CentralAuth settings")
        db.add(log)
        await db.commit()
        return True

    @staticmethod
    async def get_ai_config(db: AsyncSession):
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "google_ai_config"))
        config = result.scalar_one_or_none()
        if not config:
            return {
                "api_key": "",
                "model_id": "gemini-2.0-flash",
                "enabled": False
            }
        return config.value

    @staticmethod
    async def update_ai_config(db: AsyncSession, config_data: dict, admin_id: int):
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "google_ai_config"))
        config = result.scalar_one_or_none()
        if not config:
            config = SystemConfig(id="google_ai_config")
            db.add(config)
        
        config.value = config_data
        
        # Log action
        log = AdminLog(admin_id=admin_id, action="UPDATE_AI", details=f"Updated Google AI settings: {config_data.get('model_id')}")
        db.add(log)
        await db.commit()
        return True

    @staticmethod
    async def get_study_templates(db: AsyncSession) -> list[dict]:
        from app.modules.deck.utils import SYSTEM_STUDY_PROFILES, set_cached_system_study_profiles
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "study_templates"))
        config = result.scalar_one_or_none()
        if not config or not config.value:
            set_cached_system_study_profiles(SYSTEM_STUDY_PROFILES)
            return [dict(p) for p in SYSTEM_STUDY_PROFILES]
        set_cached_system_study_profiles(config.value)
        return [dict(p) for p in config.value]

    @staticmethod
    async def update_study_templates(db: AsyncSession, templates: list[dict], admin_id: int):
        from app.modules.deck.utils import set_cached_system_study_profiles
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "study_templates"))
        config = result.scalar_one_or_none()
        if not config:
            config = SystemConfig(id="study_templates")
            db.add(config)
        
        config.value = templates
        set_cached_system_study_profiles(templates)
        
        from sqlalchemy.orm.attributes import flag_modified
        flag_modified(config, "value")
        
        log = AdminLog(admin_id=admin_id, action="UPDATE_TEMPLATES", details=f"Updated {len(templates)} study templates")
        db.add(log)
        await db.commit()
        return True

    @staticmethod
    async def reset_study_templates(db: AsyncSession, admin_id: int):
        from app.modules.deck.utils import SYSTEM_STUDY_PROFILES, set_cached_system_study_profiles
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "study_templates"))
        config = result.scalar_one_or_none()
        if not config:
            config = SystemConfig(id="study_templates")
            db.add(config)
            
        config.value = SYSTEM_STUDY_PROFILES
        set_cached_system_study_profiles(SYSTEM_STUDY_PROFILES)
        
        from sqlalchemy.orm.attributes import flag_modified
        flag_modified(config, "value")
        
        log = AdminLog(admin_id=admin_id, action="RESET_TEMPLATES", details="Reset study templates to system defaults")
        db.add(log)
        await db.commit()
        return [dict(p) for p in SYSTEM_STUDY_PROFILES]

    DEFAULT_GLOBAL_CARD_TAGS: dict[str, str] = {
        "row": '<div style="display: flex; flex-wrap: wrap; align-items: stretch; justify-content: center; gap: 10px; width: 100%;">$1</div>',
        "box_indigo": '<div style="background: #eef2ff; border: 1px solid #c7d2fe; color: #312e81; border-radius: 12px; padding: 10px 14px; margin-bottom: 12px; font-size: 13.5px; line-height: 1.55;">$1</div>',
        "box_amber": '<div style="background: #fffbeb; border: 1px solid #fde68a; color: #92400e; border-radius: 12px; padding: 10px 14px; margin-bottom: 12px; font-size: 13.5px; line-height: 1.55;">$1</div>',
        "box_rose": '<div style="background: #fff1f2; border: 1px solid #fecdd3; color: #9f1239; border-radius: 12px; padding: 10px 14px; margin-bottom: 12px; font-size: 13.5px; line-height: 1.55;">$1</div>',
        "box_emerald": '<div style="background: #ecfdf5; border: 1px solid #a7f3d0; color: #065f46; border-radius: 12px; padding: 10px 14px; margin-bottom: 12px; font-size: 13.5px; line-height: 1.55;">$1</div>',
        "box_slate": '<div style="background: #f8fafc; border: 1px solid #e2e8f0; color: #1e293b; border-radius: 12px; padding: 10px 14px; margin-bottom: 12px; font-size: 13.5px; line-height: 1.55;">$1</div>',
        "pill_indigo": '<span style="background: #e0e7ff; color: #3730a3; border: 1px solid #c7d2fe; display: inline-block; padding: 2px 9px; border-radius: 9999px; font-weight: 800; font-size: 12px; line-height: 1.4;">$1</span>',
        "pill_amber": '<span style="background: #fef3c7; color: #92400e; border: 1px solid #fde68a; display: inline-block; padding: 2px 9px; border-radius: 9999px; font-weight: 800; font-size: 12px; line-height: 1.4;">$1</span>',
        "pill_emerald": '<span style="background: #d1fae5; color: #065f46; border: 1px solid #a7f3d0; display: inline-block; padding: 2px 9px; border-radius: 9999px; font-weight: 800; font-size: 12px; line-height: 1.4;">$1</span>',
        "ex": '<div style="background: #ffffff; border-left: 4px solid #4f46e5; border: 1px solid #e2e8f0; border-left-width: 4px; border-left-color: #4f46e5; border-radius: 0 12px 12px 0; padding: 12px 15px;"><div style="font-size: 16px; font-weight: 700; color: #0f172a; line-height: 1.65;">{{1}}</div><div style="font-size: 13.5px; color: #64748b; font-style: italic; margin-top: 6px; line-height: 1.5;">{{2}}</div></div>',
        "r": '<ruby style="ruby-align: center;">{{1}}<rt style="font-size: 0.62em; color: #64748b; font-weight: 500; user-select: none;">{{2}}</rt></ruby>',
        "hl": '<span style="color: #4f46e5; font-weight: 800;">$1</span>',
        "sub": '<div style="font-size: 13.5px; color: #64748b; font-style: italic; margin-top: 5px; line-height: 1.5;">$1</div>',
    }

    @staticmethod
    async def get_global_card_tags(db: AsyncSession) -> dict[str, str]:
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "global_card_tags"))
        config = result.scalar_one_or_none()
        if not config or not isinstance(config.value, dict):
            if not config:
                config = SystemConfig(id="global_card_tags", value=dict(AdminInterface.DEFAULT_GLOBAL_CARD_TAGS))
                db.add(config)
                await db.commit()
            return dict(AdminInterface.DEFAULT_GLOBAL_CARD_TAGS)
        return dict(config.value)

    @staticmethod
    async def update_global_card_tags(db: AsyncSession, tags: dict[str, str], admin_id: int) -> dict[str, str]:
        clean_tags = {str(k).strip(): str(v) for k, v in tags.items() if str(k).strip() and str(v).strip()}
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "global_card_tags"))
        config = result.scalar_one_or_none()
        if not config:
            config = SystemConfig(id="global_card_tags")
            db.add(config)
        config.value = clean_tags
        from sqlalchemy.orm.attributes import flag_modified
        flag_modified(config, "value")
        db.add(AdminLog(admin_id=admin_id, action="UPDATE_CARD_TAGS", details=f"Updated {len(clean_tags)} global card tags"))
        await db.commit()
        return clean_tags

    @staticmethod
    async def reset_global_card_tags(db: AsyncSession, admin_id: int) -> dict[str, str]:
        return await AdminInterface.update_global_card_tags(db, dict(AdminInterface.DEFAULT_GLOBAL_CARD_TAGS), admin_id)

    DEFAULT_MASCOTS: dict[str, list[dict[str, str]]] = {
        "active": [
            {"img": "/mascot/excited.png", "headline": "Keep your memory burning! 🔥", "alt": "Hero Flame"},
            {"img": "/mascot/ninja.png", "headline": "Fast as lightning, sharp as steel! ⚡", "alt": "Ninja Flame"},
            {"img": "/mascot/detective.png", "headline": "Investigate and discover new words! 🔍", "alt": "Detective Flame"},
            {"img": "/mascot/dj.png", "headline": "Groove to the rhythm of learning! 🎧", "alt": "DJ Flame"},
            {"img": "/mascot/reading.png", "headline": "Deep focus, unstoppable growth! 📖", "alt": "Scholar Flame"},
            {"img": "/mascot/astronaut.png", "headline": "Explore new horizons of knowledge! 🚀", "alt": "Astronaut Flame"},
            {"img": "/mascot/wizard.png", "headline": "Unlock the magic of words! ✨", "alt": "Wizard Flame"},
        ],
        "celebrating": [
            {"img": "/mascot/celebrating.png", "headline": "All caught up! Magnificent! 🎉", "alt": "Victory Flame"},
            {"img": "/mascot/dj.png", "headline": "Vibe time! Today review complete! 🎶", "alt": "Party DJ Flame"},
            {"img": "/mascot/excited.png", "headline": "High score achievement unlocked! 🌟", "alt": "Super Flame"},
        ],
        "mastered": [
            {"img": "/mascot/celebrating.png", "headline": "All Mastered! Legendary! 👑", "alt": "Crown Flame"},
            {"img": "/mascot/ninja.png", "headline": "Complete Deck Mastery achieved! ⚡", "alt": "Ninja Master Flame"},
        ],
        "sleepy": [
            {"img": "/mascot/sleepy.png", "headline": "Ready to study whenever you are! 💤", "alt": "Resting Flame"},
        ],
        "cheer_quotes": [
            "Keep it up! You're on fire with this streak! 🔥",
            "Every word learned today is a major leap forward! 🚀",
            "With dedication like this, you'll reach your goal in no time! 🌟",
            "I'm here cheering you on every single day! 💪",
            "Outstanding work! Let's conquer all your flashcards! 🎉",
            "Your brain is absorbing vocabulary at lightning speed! 🧠⚡",
        ],
    }

    @staticmethod
    def _sanitize_mascots_payload(payload: dict) -> dict:
        cleaned: dict = {}
        for category in ("active", "celebrating", "mastered", "sleepy"):
            raw_list = payload.get(category)
            items: list[dict[str, str]] = []
            if isinstance(raw_list, list):
                for item in raw_list:
                    if not isinstance(item, dict):
                        continue
                    img = str(item.get("img") or "").strip()
                    if not img:
                        continue
                    headline = str(item.get("headline") or "").strip() or "Keep your memory burning! 🔥"
                    alt = str(item.get("alt") or "").strip() or "Vocaburn Mascot"
                    items.append({"img": img, "headline": headline, "alt": alt})
            cleaned[category] = items if items else [dict(x) for x in AdminInterface.DEFAULT_MASCOTS[category]]
        raw_quotes = payload.get("cheer_quotes")
        quotes: list[str] = []
        if isinstance(raw_quotes, list):
            for q in raw_quotes:
                qs = str(q or "").strip()
                if qs:
                    quotes.append(qs)
        cleaned["cheer_quotes"] = quotes if quotes else list(AdminInterface.DEFAULT_MASCOTS["cheer_quotes"])
        return cleaned

    @staticmethod
    async def get_mascots(db: AsyncSession) -> dict[str, list[dict[str, str]]]:
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "mascot_config"))
        config = result.scalar_one_or_none()
        if not config or not isinstance(config.value, dict):
            default_copy = AdminInterface._sanitize_mascots_payload(AdminInterface.DEFAULT_MASCOTS)
            if not config:
                config = SystemConfig(id="mascot_config", value=default_copy)
                db.add(config)
                await db.commit()
            return default_copy
        return AdminInterface._sanitize_mascots_payload(config.value)

    @staticmethod
    async def update_mascots(db: AsyncSession, payload: dict, admin_id: int) -> dict[str, list[dict[str, str]]]:
        cleaned = AdminInterface._sanitize_mascots_payload(payload)
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "mascot_config"))
        config = result.scalar_one_or_none()
        if not config:
            config = SystemConfig(id="mascot_config")
            db.add(config)
        config.value = cleaned
        from sqlalchemy.orm.attributes import flag_modified
        flag_modified(config, "value")
        total = sum(len(v) for v in cleaned.values())
        db.add(AdminLog(admin_id=admin_id, action="UPDATE_MASCOTS", details=f"Updated mascot gallery ({total} items)"))
        await db.commit()
        return cleaned

    @staticmethod
    async def reset_mascots(db: AsyncSession, admin_id: int) -> dict:
        return await AdminInterface.update_mascots(db, AdminInterface.DEFAULT_MASCOTS, admin_id)

    DEFAULT_DASHBOARD_CONFIG: dict = {
        "announcement": {
            "enabled": False,
            "title": "",
            "message": "",
            "tone": "indigo",
            "cta_label": "",
            "cta_url": "",
        },
        "featured_deck_ids": [],
        "minutes_per_due_card": 0.12,
        "min_estimated_minutes": 2,
    }

    @staticmethod
    def _sanitize_dashboard_config(payload: dict) -> dict:
        raw_ann = payload.get("announcement") if isinstance(payload.get("announcement"), dict) else {}
        tone = str(raw_ann.get("tone") or "indigo").strip().lower()
        if tone not in ("indigo", "amber", "emerald", "rose"):
            tone = "indigo"
        announcement = {
            "enabled": bool(raw_ann.get("enabled", False)),
            "title": str(raw_ann.get("title") or "").strip()[:120],
            "message": str(raw_ann.get("message") or "").strip()[:500],
            "tone": tone,
            "cta_label": str(raw_ann.get("cta_label") or "").strip()[:40],
            "cta_url": str(raw_ann.get("cta_url") or "").strip()[:300],
        }

        raw_featured = payload.get("featured_deck_ids")
        featured_ids: list[int] = []
        if isinstance(raw_featured, list):
            seen = set()
            for x in raw_featured:
                try:
                    did = int(x)
                    if did > 0 and did not in seen:
                        seen.add(did)
                        featured_ids.append(did)
                except (TypeError, ValueError):
                    continue

        try:
            mpdc = float(payload.get("minutes_per_due_card", 0.12))
            mpdc = round(min(5.0, max(0.02, mpdc)), 2)
        except (TypeError, ValueError):
            mpdc = 0.12

        try:
            min_est = int(payload.get("min_estimated_minutes", 2))
            min_est = min(60, max(1, min_est))
        except (TypeError, ValueError):
            min_est = 2

        return {
            "announcement": announcement,
            "featured_deck_ids": featured_ids,
            "minutes_per_due_card": mpdc,
            "min_estimated_minutes": min_est,
        }

    @staticmethod
    async def get_dashboard_config(db: AsyncSession) -> dict:
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "dashboard_config"))
        config = result.scalar_one_or_none()
        if not config or not isinstance(config.value, dict):
            default_copy = AdminInterface._sanitize_dashboard_config(AdminInterface.DEFAULT_DASHBOARD_CONFIG)
            if not config:
                config = SystemConfig(id="dashboard_config", value=default_copy)
                db.add(config)
                await db.commit()
            return default_copy
        return AdminInterface._sanitize_dashboard_config(config.value)

    @staticmethod
    async def update_dashboard_config(db: AsyncSession, payload: dict, admin_id: int) -> dict:
        cleaned = AdminInterface._sanitize_dashboard_config(payload)
        result = await db.execute(select(SystemConfig).where(SystemConfig.id == "dashboard_config"))
        config = result.scalar_one_or_none()
        if not config:
            config = SystemConfig(id="dashboard_config")
            db.add(config)
        config.value = cleaned
        from sqlalchemy.orm.attributes import flag_modified
        flag_modified(config, "value")
        db.add(AdminLog(admin_id=admin_id, action="UPDATE_DASHBOARD_CONFIG", details="Updated dashboard announcement, featured decks & study estimation config"))
        await db.commit()
        return cleaned

    @staticmethod
    async def reset_dashboard_config(db: AsyncSession, admin_id: int) -> dict:
        return await AdminInterface.update_dashboard_config(db, AdminInterface.DEFAULT_DASHBOARD_CONFIG, admin_id)
