from fastapi import APIRouter, UploadFile, File, Form, Depends, Request, BackgroundTasks, Query, HTTPException
from typing import Optional
import logging
from fastapi.responses import RedirectResponse, JSONResponse, FileResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete, func, Integer, String, or_, and_, case, not_, cast, true
from sqlalchemy.orm import selectinload
from app.core.db import get_db
from app.modules.auth.services.auth_service import AuthService
from app.modules.deck.services.excel_service import ExcelDeckService
from app.modules.deck.services.deck_service import DeckService
from app.modules.deck.services.ai_service import ai_service
from app.modules.deck.utils import clean_col_name, reconcile_column_name
from app.modules.deck.schemas import DeckSchema, CardSchema
from app.modules.deck.models import UserDeckSettings, FlashcardDeck, Flashcard
from app.modules.deck.services.mcq_engine import MCQEngine
from app.modules.deck.services.typing_engine import TypingEngine
from app.modules.deck.services.deck_version import (
    compute_deck_content_version,
    bump_deck_content_version,
)
import json
import re
import os
import time
import asyncio
from datetime import datetime, timezone, date, timedelta

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Deck Features"])

# Lightweight TTL cache for deck available_columns & sub-lesson groups (avoids re-parsing thousands of JSON blobs)
_SUB_LESSON_COLS_CACHE: dict[tuple, tuple[float, list]] = {}
_SUB_LESSON_GROUPS_CACHE: dict[tuple, tuple[float, list[tuple[str, tuple[int, ...]]]]] = {}
_SUB_LESSON_COLS_TTL = 300.0  # 5 minutes


def invalidate_sub_lesson_cache(deck_id: int | None = None) -> None:
    if deck_id is None:
        _SUB_LESSON_COLS_CACHE.clear()
        _SUB_LESSON_GROUPS_CACHE.clear()
        return
    for cache_dict in (_SUB_LESSON_COLS_CACHE, _SUB_LESSON_GROUPS_CACHE):
        stale = [k for k in cache_dict.keys() if k[0] == deck_id]
        for k in stale:
            cache_dict.pop(k, None)

@router.get("/{deck_id}/columns-overview")
async def get_deck_columns_overview(deck_id: int, db: AsyncSession = Depends(get_db)):
    deck = await DeckService.get_deck_by_id(db, deck_id)
    if not deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})
        
    from app.modules.deck.models import Flashcard
    from app.modules.deck.services.deck_resolver import build_deck_cards_where, _json_path
    deck_where = build_deck_cards_where(deck)

    # SQL aggregates instead of hydrating every Flashcard ORM row (incl. the
    # large back/others blobs) just to count non-empty columns.
    def _nonempty(expr):
        return func.trim(func.coalesce(cast(expr, String), "")) != ""

    def _count_if(cond):
        return func.coalesce(func.sum(case((cond, 1), else_=0)), 0)

    def _others(key):
        return func.json_extract(Flashcard.others, _json_path(key))

    agg_row = (await db.execute(
        select(
            func.count(Flashcard.id),
            _count_if(_nonempty(Flashcard.content)),
            _count_if(_nonempty(Flashcard.back)),
            _count_if(or_(_nonempty(Flashcard.front_audio_content), _nonempty(_others("front_audio_content")))),
            _count_if(or_(_nonempty(Flashcard.back_audio_content), _nonempty(_others("back_audio_content")))),
            _count_if(or_(_nonempty(Flashcard.front_audio_url), _nonempty(func.coalesce(_others("front_audio_url"), _others("audio"))))),
            _count_if(or_(_nonempty(Flashcard.back_audio_url), _nonempty(_others("back_audio_url")))),
            _count_if(or_(_nonempty(Flashcard.front_img), _nonempty(func.coalesce(_others("front_img"), _others("image"))))),
            _count_if(or_(_nonempty(Flashcard.back_img), _nonempty(_others("back_img")))),
        ).where(deck_where)
    )).one()
    total_cards = int(agg_row[0] or 0)
    col_counts = {
        "front": int(agg_row[1] or 0),
        "back": int(agg_row[2] or 0),
        "front_audio_content": int(agg_row[3] or 0),
        "back_audio_content": int(agg_row[4] or 0),
        "front_audio_url": int(agg_row[5] or 0),
        "back_audio_url": int(agg_row[6] or 0),
        "front_img": int(agg_row[7] or 0),
        "back_img": int(agg_row[8] or 0),
    }
    
    from app.modules.deck.utils import clean_col_name
    system_cols = {"front", "back", "front_audio_url", "back_audio_url", "front_audio_content", "back_audio_content", "front_img", "back_img", "audio", "image"}
    dynamic_cols = set()
    
    # Dynamic columns: let SQLite expand `others` with json_each and group by
    # key, so only one row per distinct column reaches Python.
    cards_sq = select(Flashcard.others.label("others")).where(deck_where).subquery()
    je = func.json_each(cards_sq.c.others).table_valued("key", "value", name="je")
    dynamic_rows = (await db.execute(
        select(
            je.c.key,
            func.coalesce(func.sum(case((_nonempty(je.c.value), 1), else_=0)), 0),
        )
        .select_from(cards_sq.join(je, true()))
        .group_by(je.c.key)
    )).all()
    for k, nonempty_count in dynamic_rows:
        if not isinstance(k, str):
            continue
        k_clean = clean_col_name(k)
        if (
            k_clean
            and not k_clean.startswith("_")
            and not k_clean.startswith("[")
            and k_clean not in ("id", "item_id", "order_in_container", "other_content", "content", "explanation")
            and k_clean not in system_cols
        ):
            dynamic_cols.add(k_clean)
            col_counts[k_clean] = col_counts.get(k_clean, 0) + int(nonempty_count or 0)
                        
    custom_cols = [clean_col_name(c) for c in deck.practice_settings.get("custom_columns", [])] if (deck.practice_settings and isinstance(deck.practice_settings, dict)) else []
    # Keep only custom_cols that actually exist in dynamic_cols
    custom_cols = [c for c in custom_cols if c in dynamic_cols]
    
    if deck.practice_settings and isinstance(deck.practice_settings, dict):
        for p in deck.practice_settings.get("ai_prompts", []):
            col_id = clean_col_name(p.get("column") or p.get("id"))
            if col_id and col_id in dynamic_cols:
                if col_id not in col_counts:
                    col_counts[col_id] = 0
        for ac in deck.practice_settings.get("audio_configs", []):
            for f in (ac.get("data_col"), ac.get("source_col"), ac.get("url_col")):
                f_clean = clean_col_name(f)
                if f_clean and f_clean in dynamic_cols:
                    if f_clean not in col_counts:
                        col_counts[f_clean] = 0
            
    return {
        "total_cards": total_cards,
        "custom_columns": custom_cols,
        "dynamic_columns": sorted(list(dynamic_cols)),
        "column_counts": col_counts
    }

@router.get("/{deck_id}/sub-lessons")
async def get_deck_sub_lessons(
    request: Request,
    deck_id: int,
    column: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db)
):
    user_id = AuthService.get_user_id(request)
    deck = await DeckService.get_deck_by_id(db, deck_id)
    if not deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})
        
    from app.modules.deck.models import Flashcard, UserCardMastery
    from app.modules.deck.services.deck_resolver import build_deck_cards_where, get_deck_card_count
    deck_where = build_deck_cards_where(deck)

    # 1. Fast card count & content version first (avoids loading all JSON blobs when cached)
    total_cards = await get_deck_card_count(db, deck)
    deck_cv = await compute_deck_content_version(db, deck_id, deck)

    # 2. Extract practice_settings configuration
    practice_settings = deck.practice_settings or {}
    grouping_cfg = practice_settings.get("sub_lesson_grouping", {})
    is_configured_enabled = bool(grouping_cfg.get("enabled", False))
    configured_column = grouping_cfg.get("column")

    # Category columns explicitly designated by deck creator
    raw_cat_cols = practice_settings.get("category_columns") or grouping_cfg.get("category_columns") or []
    if isinstance(raw_cat_cols, str):
        raw_cat_cols = [raw_cat_cols]
    category_columns = [clean_col_name(c) for c in raw_cat_cols if clean_col_name(c)]

    # Query user personal preference for this deck
    user_pref_col = None
    if user_id:
        from app.modules.deck.models import UserDeckSettings
        u_res = await db.execute(
            select(UserDeckSettings.settings).where(
                UserDeckSettings.user_id == user_id,
                UserDeckSettings.deck_id == deck_id
            )
        )
        u_sett = u_res.scalar_one_or_none()
        if u_sett and isinstance(u_sett, dict):
            raw_pref = u_sett.get("sub_lesson_column") or u_sett.get("selected_category_column")
            if raw_pref:
                user_pref_col = clean_col_name(str(raw_pref))

    def column_priority_key(col_key: str):
        col_lower = col_key.lower().replace(" ", "_").replace("-", "_")
        high_priority_keywords = [
            "unit", "lesson", "chapter", "bai", "bài", "nhom", "nhóm", "chuong", "chương",
            "topic", "chu_de", "chủ đề", "category", "danh_muc", "level", "cap_do", "cấp độ",
            "part_of_speech", "pos", "loai_tu", "loại từ", "type"
        ]
        for idx, kw in enumerate(high_priority_keywords):
            if kw in col_lower:
                return (0, idx, col_lower)
        return (1, 0, col_lower)

    # 3. Discover candidate columns (cached per deck + content_version + config)
    cache_key = (deck_id, deck_cv, tuple(category_columns), str(configured_column or ""))
    now_ts = time.monotonic()
    cached_entry = _SUB_LESSON_COLS_CACHE.get(cache_key)
    if cached_entry and (now_ts - cached_entry[0]) < _SUB_LESSON_COLS_TTL:
        available_columns = cached_entry[1]
    else:
        excluded_cols = {
            "id", "item_id", "order_in_container", "_formulas", "_formula",
            "front_audio_url", "back_audio_url", "front_audio_content", "back_audio_content",
            "meaning_audio_url", "meaning_audio_content", "podcast_audio_url", "podcast_audio_content",
            "front_img", "back_img"
        }

        col_distinct_map: dict[str, set[str]] = {}
        q_types: set[str] = set()

        if category_columns:
            # Fast targeted SQL extraction: only extract whitelisted columns instead of parsing full JSON blobs
            allowed_cols = list(dict.fromkeys(
                category_columns + ([clean_col_name(configured_column)] if configured_column else [])
            ))
            json_cols = [c for c in allowed_cols if c != "question_type"]
            extract_exprs = [
                func.json_extract(Flashcard.others, f'$."{c.replace(chr(34), "")}"')
                for c in json_cols
            ]
            if extract_exprs:
                t_res = await db.execute(
                    select(Flashcard.question_type, *extract_exprs).where(deck_where)
                )
                for row in t_res.all():
                    if row[0]:
                        q_types.add(str(row[0]).strip())
                    for idx_c, col_k in enumerate(json_cols):
                        raw_v = row[idx_c + 1]
                        if raw_v is not None:
                            val_str = str(raw_v).strip()
                            if val_str:
                                col_distinct_map.setdefault(col_k, set()).add(val_str)
            else:
                t_res = await db.execute(
                    select(Flashcard.question_type).where(deck_where).distinct()
                )
                for (qt,) in t_res.all():
                    if qt:
                        q_types.add(str(qt).strip())
        else:
            res = await db.execute(
                select(Flashcard.others, Flashcard.question_type)
                .where(deck_where)
            )
            for c_others, c_qtype in res.all():
                if c_qtype:
                    q_types.add(str(c_qtype).strip())
                if c_others and isinstance(c_others, dict):
                    for k, v in c_others.items():
                        k_clean = clean_col_name(k)
                        if k_clean and k_clean not in excluded_cols and not k_clean.startswith("_") and not k_clean.startswith("["):
                            val_str = str(v).strip() if v is not None else ""
                            if val_str:
                                col_distinct_map.setdefault(k_clean, set()).add(val_str)

            # Smart noise reduction for unconfigured decks
            noisy_keywords = (
                "audio", "dịch", "dich", "ví_dụ", "vi_du", "chú_ý", "chu_y",
                "sắc_thái", "sac_thai", "lưu_ý", "luu_y", "bản_chất", "ban_chat",
                "cách_kết_hợp", "cach_ket_hop", "mã", "ma_", "stt"
            )
            filtered_map = {}
            for k, v in col_distinct_map.items():
                k_lower = k.lower()
                if any(nw in k_lower for nw in noisy_keywords):
                    continue
                if total_cards > 10 and len(v) >= total_cards * 0.9:
                    continue
                avg_len = sum(len(x) for x in v) / max(len(v), 1)
                if avg_len > 35:
                    continue
                filtered_map[k] = v
            col_distinct_map = filtered_map

        available_columns = []
        for col_key, distinct_vals in sorted(col_distinct_map.items()):
            available_columns.append({
                "column": col_key,
                "label": col_key.replace("_", " ").title(),
                "distinct_count": len(distinct_vals),
                "sample_values": sorted(list(distinct_vals))[:4]
            })

        if len(q_types) > 1 and (not category_columns or "question_type" in category_columns):
            available_columns.append({
                "column": "question_type",
                "label": "Question Type",
                "distinct_count": len(q_types),
                "sample_values": sorted(list(q_types))[:4]
            })

        available_columns.sort(key=lambda x: column_priority_key(x["column"]))
        if len(_SUB_LESSON_COLS_CACHE) >= 200:
            _SUB_LESSON_COLS_CACHE.clear()
        _SUB_LESSON_COLS_CACHE[cache_key] = (now_ts, available_columns)

    valid_col_names = set(c["column"] for c in available_columns)

    # Active column resolution:
    if column and clean_col_name(column) in valid_col_names:
        active_col = clean_col_name(column)
    elif user_pref_col and user_pref_col in valid_col_names:
        active_col = user_pref_col
    elif configured_column and clean_col_name(configured_column) in valid_col_names:
        active_col = clean_col_name(configured_column)
    elif is_configured_enabled and available_columns:
        active_col = available_columns[0]["column"]
    elif available_columns and column:
        active_col = available_columns[0]["column"]
    else:
        active_col = None

    # 4. Compute static group -> card_ids mapping (cached per deck + cv + column), then aggregate user mastery in ~20ms
    groups = []
    if active_col and total_cards > 0:
        group_cache_key = (deck_id, deck_cv, active_col)
        now_ts_g = time.monotonic()
        cached_groups_entry = _SUB_LESSON_GROUPS_CACHE.get(group_cache_key)

        if cached_groups_entry and (now_ts_g - cached_groups_entry[0]) < _SUB_LESSON_COLS_TTL:
            ordered_group_cards = cached_groups_entry[1]
        else:
            if active_col == "question_type":
                group_expr = func.coalesce(
                    func.nullif(func.trim(func.cast(Flashcard.question_type, String)), ""),
                    "__empty__"
                )
            else:
                safe_col = active_col.replace('"', '')
                raw_json_val = func.json_extract(Flashcard.others, f'$."{safe_col}"')
                group_expr = func.coalesce(
                    func.nullif(func.trim(func.cast(raw_json_val, String)), ""),
                    "__empty__"
                )

            grp_rows = (await db.execute(select(Flashcard.id, group_expr).where(deck_where))).all()
            grouped_ids: dict[str, list[int]] = {}
            for cid, g_val in grp_rows:
                g_key = str(g_val) if g_val is not None else "__empty__"
                grouped_ids.setdefault(g_key, []).append(cid)

            def natural_sort_key(s):
                return [int(text) if text.isdigit() else text.lower() for text in re.split(r'(\d+)', s)]

            non_empty_keys = sorted([k for k in grouped_ids.keys() if k != "__empty__"], key=lambda k: natural_sort_key(str(k)))
            ordered_keys = non_empty_keys + (["__empty__"] if "__empty__" in grouped_ids else [])
            ordered_group_cards = [(k, tuple(grouped_ids[k])) for k in ordered_keys]

            if len(_SUB_LESSON_GROUPS_CACHE) >= 200:
                _SUB_LESSON_GROUPS_CACHE.clear()
            _SUB_LESSON_GROUPS_CACHE[group_cache_key] = (now_ts_g, ordered_group_cards)

        mastery_by_card: dict[int, tuple] = {}
        if user_id:
            from app.modules.deck.models import DeckCardLink
            from app.modules.deck.services.deck_resolver import is_static_slave
            m_select = select(
                UserCardMastery.card_id,
                UserCardMastery.state,
                UserCardMastery.box_level,
                UserCardMastery.due,
                UserCardMastery.last_review,
            )
            if is_static_slave(deck):
                m_stmt = m_select.join(
                    DeckCardLink, DeckCardLink.card_id == UserCardMastery.card_id
                ).where(
                    DeckCardLink.deck_id == deck_id,
                    UserCardMastery.user_id == user_id,
                )
            else:
                m_stmt = m_select.join(
                    Flashcard, UserCardMastery.card_id == Flashcard.id
                ).where(
                    UserCardMastery.user_id == user_id,
                    Flashcard.deck_id == (deck.master_deck_id if getattr(deck, "master_deck_id", None) and getattr(deck, "deck_type", "") == "slave" else deck_id),
                )
            for row in (await db.execute(m_stmt)).all():
                mastery_by_card[row[0]] = row

        now_utc = datetime.utcnow()
        for g_key, cids in ordered_group_cards:
            g_total = len(cids)
            if not user_id:
                new_cnt = g_total
                mastered_cnt = 0
                due_cnt = 0
            else:
                new_cnt = 0
                mastered_cnt = 0
                due_cnt = 0
                for cid in cids:
                    m_row = mastery_by_card.get(cid)
                    if m_row is None:
                        new_cnt += 1
                        continue
                    _, m_state, m_box, m_due, m_last_rev = m_row
                    if (m_state or 0) == 0 and m_last_rev is None:
                        new_cnt += 1
                    elif m_state == 2 or m_box == 5:
                        mastered_cnt += 1
                    if m_due is not None and m_due <= now_utc:
                        due_cnt += 1

            learning_cnt = max(0, g_total - new_cnt - mastered_cnt)
            pct = round((mastered_cnt / g_total) * 100) if g_total > 0 else 0
            display_name = g_key if g_key != "__empty__" else "(Uncategorized)"

            groups.append({
                "value": g_key,
                "label": display_name,
                "total_cards": g_total,
                "mastered_count": mastered_cnt,
                "learning_count": learning_cnt,
                "new_count": new_cnt,
                "due_count": due_cnt,
                "mastered_pct": pct
            })

    return {
        "enabled": is_configured_enabled,
        "is_configured": is_configured_enabled,
        "configured_column": configured_column,
        "category_columns": category_columns,
        "active_column": active_col,
        "active_column_label": active_col.replace("_", " ").title() if active_col else None,
        "total_cards": total_cards,
        "total_groups": len(groups),
        "groups": groups,
        "available_columns": available_columns
    }

@router.post("/{deck_id}/sub-lessons/preference")
async def save_sub_lessons_user_preference(
    request: Request,
    deck_id: int,
    payload: dict,
    db: AsyncSession = Depends(get_db)
):
    user_id = AuthService.get_user_id(request)
    if not user_id:
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})

    col = payload.get("column")
    if col:
        col = clean_col_name(col)

    from app.modules.deck.models import UserDeckSettings
    from sqlalchemy.orm.attributes import flag_modified

    u_res = await db.execute(
        select(UserDeckSettings).where(
            UserDeckSettings.user_id == user_id,
            UserDeckSettings.deck_id == deck_id
        )
    )
    user_sett = u_res.scalar_one_or_none()
    if not user_sett:
        user_sett = UserDeckSettings(
            user_id=user_id,
            deck_id=deck_id,
            settings={"sub_lesson_column": col}
        )
        db.add(user_sett)
    else:
        current_settings = dict(user_sett.settings) if isinstance(user_sett.settings, dict) else {}
        current_settings["sub_lesson_column"] = col
        user_sett.settings = current_settings
        flag_modified(user_sett, "settings")

    await db.commit()
    return {"status": "ok", "sub_lesson_column": col}


@router.get("/{deck_id}/sub-lessons/card-values")
async def get_sub_lesson_card_values(
    request: Request,
    deck_id: int,
    column: str = Query(...),
    db: AsyncSession = Depends(get_db)
):
    """Return lightweight {card_id: group_value} map for dynamic CardMap grouping."""
    col = clean_col_name(column)
    if not col:
        return {"column": column, "values": {}}

    from app.modules.deck.models import Flashcard, FlashcardDeck
    from app.modules.deck.services.deck_resolver import build_deck_cards_where
    deck_obj = await db.get(FlashcardDeck, deck_id)
    deck_where = build_deck_cards_where(deck_obj) if deck_obj else (Flashcard.deck_id == deck_id)
    rows = (await db.execute(
        select(Flashcard.id, Flashcard.content, Flashcard.back, Flashcard.others)
        .where(deck_where)
    )).all()

    values = {}
    for cid, content, back, others in rows:
        val = ""
        if col in ("front", "content"):
            val = str(content or "").strip()
        elif col in ("back", "explanation"):
            val = str(back or "").strip()
        elif isinstance(others, dict):
            raw = others.get(col)
            if raw is None:
                # Case-insensitive fallback
                col_l = col.lower()
                for ok, ov in others.items():
                    if str(ok).lower() == col_l:
                        raw = ov
                        break
            val = str(raw or "").strip()
        if val:
            values[str(cid)] = val
    return {"column": col, "values": values}

@router.post("/{deck_id}/add-column")
async def add_deck_column(request: Request, deck_id: int, payload: dict, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.interface import DeckInterface
    has_permission = await DeckInterface.check_user_deck_permission(db, deck_id, user_id, allow_collaborator=True)
    if not has_permission:
        return JSONResponse(status_code=403, content={"error": "No permission to edit columns in this deck"})

    col_name = payload.get("column_name", "").strip().lower().replace(" ", "_")
    if not col_name:
        return JSONResponse(status_code=400, content={"error": "Tên cột không hợp lệ"})
        
    deck = await DeckService.get_deck_by_id(db, deck_id)
    if not deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})
        
    from sqlalchemy.orm.attributes import flag_modified
    if not deck.practice_settings or not isinstance(deck.practice_settings, dict):
        deck.practice_settings = {}
        
    custom_cols = list(deck.practice_settings.get("custom_columns", []))
    if col_name in custom_cols or col_name in ["front", "back"]:
        return JSONResponse(status_code=400, content={"error": "Cột này đã tồn tại trong bộ thẻ"})
        
    custom_cols.append(col_name)
    deck.practice_settings["custom_columns"] = custom_cols
    
    order = list(deck.practice_settings.get("column_order", []))
    if col_name not in order:
        order.append(col_name)
        deck.practice_settings["column_order"] = order
        
    flag_modified(deck, "practice_settings")
    await bump_deck_content_version(db, deck)
    invalidate_sub_lesson_cache(deck_id)
    await db.commit()
    return {"status": "ok", "column_name": col_name}

@router.post("/{deck_id}/rename-column")
async def rename_deck_column(request: Request, deck_id: int, payload: dict, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.interface import DeckInterface
    has_permission = await DeckInterface.check_user_deck_permission(db, deck_id, user_id, allow_collaborator=True)
    if not has_permission:
        return JSONResponse(status_code=403, content={"error": "No permission to rename columns in this deck"})

    old_name = payload.get("old_name", "").strip()
    new_name = payload.get("new_name", "").strip().lower().replace(" ", "_")
    if not old_name or not new_name:
        return JSONResponse(status_code=400, content={"error": "Tên cột cũ và mới không được để trống"})
    if old_name == new_name:
        return {"status": "ok"}
        
    deck = await DeckService.get_deck_by_id(db, deck_id)
    if not deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})
        
    from sqlalchemy.orm.attributes import flag_modified
    if deck.practice_settings and isinstance(deck.practice_settings, dict):
        custom_cols = list(deck.practice_settings.get("custom_columns", []))
        if old_name in custom_cols:
            idx = custom_cols.index(old_name)
            custom_cols[idx] = new_name
            deck.practice_settings["custom_columns"] = custom_cols
            
        order = list(deck.practice_settings.get("column_order", []))
        if old_name in order:
            idx = order.index(old_name)
            order[idx] = new_name
            deck.practice_settings["column_order"] = order
            
        prompts = deck.practice_settings.get("ai_prompts", [])
        for p in prompts:
            if p.get("column") == old_name:
                p["column"] = new_name
                p["id"] = new_name
                p["title"] = new_name.upper().replace("_", " ")
        deck.practice_settings["ai_prompts"] = prompts
        
        audio_configs = deck.practice_settings.get("audio_configs", [])
        for ac in audio_configs:
            if ac.get("source_col") == old_name:
                ac["source_col"] = new_name
            if ac.get("url_col") == old_name:
                ac["url_col"] = new_name
        deck.practice_settings["audio_configs"] = audio_configs
        
        flag_modified(deck, "practice_settings")
        
    from app.modules.deck.models import Flashcard
    from app.modules.deck.services.deck_resolver import build_deck_cards_where
    res = await db.execute(select(Flashcard).where(build_deck_cards_where(deck)))
    cards = res.scalars().all()
    for c in cards:
        if c.others and isinstance(c.others, dict) and old_name in c.others:
            c.others[new_name] = c.others.pop(old_name)
            flag_modified(c, "others")
            
    await bump_deck_content_version(db, deck)
    invalidate_sub_lesson_cache(deck_id)
    await db.commit()
    return {"status": "ok"}

@router.post("/{deck_id}/delete-column")
async def delete_deck_column(request: Request, deck_id: int, payload: dict, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.interface import DeckInterface
    has_permission = await DeckInterface.check_user_deck_permission(db, deck_id, user_id, allow_collaborator=True)
    if not has_permission:
        return JSONResponse(status_code=403, content={"error": "No permission to delete columns in this deck"})

    col_name = payload.get("column_name", "").strip()
    if not col_name:
        return JSONResponse(status_code=400, content={"error": "column_name is required"})
        
    if col_name in ["front", "back"]:
        return JSONResponse(status_code=400, content={"error": "Không thể xóa cột mặc định cơ bản (front/back)"})
        
    deck = await DeckService.get_deck_by_id(db, deck_id)
    if not deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})
        
    from sqlalchemy.orm.attributes import flag_modified
    if deck.practice_settings and isinstance(deck.practice_settings, dict):
        custom_cols = list(deck.practice_settings.get("custom_columns", []))
        if col_name in custom_cols:
            custom_cols.remove(col_name)
            deck.practice_settings["custom_columns"] = custom_cols
            
        order = list(deck.practice_settings.get("column_order", []))
        if col_name in order:
            order.remove(col_name)
            deck.practice_settings["column_order"] = order
            
        prompts = deck.practice_settings.get("ai_prompts", [])
        deck.practice_settings["ai_prompts"] = [p for p in prompts if p.get("column") != col_name and p.get("id") != col_name]
        
        audio_configs = deck.practice_settings.get("audio_configs", [])
        deck.practice_settings["audio_configs"] = [ac for ac in audio_configs if ac.get("source_col") != col_name and ac.get("url_col") != col_name]
        
        flag_modified(deck, "practice_settings")
        
    from app.modules.deck.models import Flashcard
    from app.modules.deck.services.deck_resolver import build_deck_cards_where
    res = await db.execute(select(Flashcard).where(build_deck_cards_where(deck)))
    cards = res.scalars().all()
    for c in cards:
        if c.others and isinstance(c.others, dict) and col_name in c.others:
            c.others.pop(col_name)
            flag_modified(c, "others")
            
    await bump_deck_content_version(db, deck)
    invalidate_sub_lesson_cache(deck_id)
    await db.commit()
    return {"status": "ok"}

