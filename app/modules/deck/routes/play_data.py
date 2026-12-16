from fastapi import APIRouter, UploadFile, File, Depends, Request, BackgroundTasks, Query, HTTPException, Response
from fastapi.responses import JSONResponse
from typing import Optional
import logging

logger = logging.getLogger(__name__)
from app.modules.auth.services.auth_service import AuthService
from app.modules.auth.services.user_settings_service import UserSettingsService
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete, func, Integer, or_, desc, case, literal, String, cast
from sqlalchemy.orm import selectinload
from app.core.db import get_db
from app.modules.deck.services.excel_service import ExcelDeckService
from app.modules.deck.services.deck_service import DeckService
from app.modules.deck.services.ai_service import ai_service
from app.modules.deck.schemas import DeckSchema, CardSchema, CardExplainRequest
from app.modules.deck.models import (
    UserDeckSettings, FlashcardDeck, Flashcard, DeckAttempt, UserAnswer,
    UserCardMastery, UserPracticeStats, UserCardNote, DeckSession
)
from app.modules.deck.services.mcq_engine import MCQEngine
from app.modules.deck.services.typing_engine import TypingEngine
from app.modules.deck.services.fsrs_service import build_fsrs_card, estimate_intervals, apply_stability_boost
from app.modules.deck.utils import (
    fix_static_urls, migrate_practice_settings,
    get_enabled_practice_modes, check_has_practice_setup, check_has_mcq_setup,
    resolve_effective_study_settings
)
from .play_utils import resolve_play_cards
from app.modules.deck.services.deck_version import compute_deck_content_version
import json
import re
import os
import asyncio
from datetime import datetime, timezone, date, timedelta

def format_utc_iso(dt):
    if not dt:
        return None
    s = dt.isoformat()
    return s if (s.endswith("Z") or "+" in s) else f"{s}Z"

router = APIRouter(tags=["Deck Play"])

@router.get("/{deck_id}/data")
async def get_deck_data(request: Request, deck_id: int, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.models import DeckCollaborator
    
    deck = await DeckService.get_deck_by_id(db, deck_id)
    if not deck: return JSONResponse(status_code=404, content={"error": "Deck not found"})
    
    # Check if user is collaborator
    collab_res = await db.execute(select(DeckCollaborator).where(DeckCollaborator.deck_id == deck_id, DeckCollaborator.user_id == user_id))
    is_collaborator = collab_res.scalar() is not None

    from app.modules.auth.models import User as UserDB
    user_res = await db.execute(select(UserDB).where(UserDB.id == user_id))
    user_obj = user_res.scalar_one_or_none()
    is_admin = user_obj and user_obj.role == "admin"

    if not deck.is_public and deck.creator_id != user_id and user_id != 1 and not is_collaborator and not is_admin:
        return JSONResponse(status_code=403, content={"error": "This is a private deck"})
    
    from app.modules.deck.models import Flashcard, FlashcardDeck, UserDeckSettings
    from app.modules.deck.services.deck_resolver import get_deck_card_count, is_slave_deck
    c_count = await get_deck_card_count(db, deck)

    master_title = None
    if getattr(deck, "master_deck_id", None):
        master_title = (await db.execute(select(FlashcardDeck.title).where(FlashcardDeck.id == deck.master_deck_id))).scalar_one_or_none()
    slave_count = int((await db.execute(
        select(func.count(FlashcardDeck.id)).where(FlashcardDeck.master_deck_id == deck_id, FlashcardDeck.deck_type == "slave")
    )).scalar() or 0)

    user_settings_res = await db.execute(
        select(UserDeckSettings.settings).where(
            UserDeckSettings.user_id == user_id,
            UserDeckSettings.deck_id == deck_id
        ).order_by(UserDeckSettings.id.desc()).limit(1)
    )
    user_custom_settings = user_settings_res.scalar_one_or_none()
    settings_data = user_custom_settings if (user_custom_settings and isinstance(user_custom_settings, dict)) else (deck.practice_settings or {})
    pipeline = settings_data.get("pipeline", [])
    has_roadmap = bool(settings_data.get("roadmap_active", False) and isinstance(pipeline, list) and len(pipeline) > 0)
    
    # Get creator username
    creator_name = "Hệ thống"
    if deck.creator_id:
        c_user_res = await db.execute(select(UserDB.username).where(UserDB.id == deck.creator_id))
        c_name_val = c_user_res.scalar()
        if c_name_val:
            creator_name = c_name_val
        else:
            creator_name = f"user_{deck.creator_id}"

    is_creator = bool(deck.creator_id == user_id or user_id == 1 or is_admin)
    can_edit = bool(is_creator or is_collaborator)

    # Fetch recent study/practice attempts for this user on this deck
    from app.modules.deck.models import DeckAttempt, UserAnswer
    from sqlalchemy import case, or_

    is_enrolled = bool(is_creator or is_collaborator)
    recent_attempts = []
    if user_id:
        attempts_q = await db.execute(
            select(DeckAttempt)
            .where(
                DeckAttempt.deck_id == deck_id,
                DeckAttempt.user_id == user_id
            )
            .order_by(DeckAttempt.id.desc())
            .limit(15)
        )
        db_attempts = attempts_q.scalars().all()
        if any(not att.is_archived for att in db_attempts):
            is_enrolled = True
        if db_attempts:
            attempt_ids = [att.id for att in db_attempts]
            stats_q = await db.execute(
                select(
                    UserAnswer.attempt_id,
                    func.count(UserAnswer.id).label("total"),
                    func.sum(case((or_(UserAnswer.is_correct == True, UserAnswer.rating >= 3), 1), else_=0)).label("correct"),
                    func.min(UserAnswer.created_at).label("first_answer"),
                    func.max(UserAnswer.created_at).label("last_answer")
                )
                .where(UserAnswer.attempt_id.in_(attempt_ids))
                .group_by(UserAnswer.attempt_id)
            )
            stats_by_att = {row.attempt_id: row for row in stats_q.all()}

            for att in db_attempts:
                row = stats_by_att.get(att.id)
                total = (row.total if row and row.total else 0) or (att.total_cards or 0)
                correct = (row.correct if row and row.correct else 0) or (att.score or 0)

                # Skip empty auto-enrolled attempts with 0 answers
                if total == 0:
                    continue

                started = (row.first_answer if row and row.first_answer else None) or att.started_at
                completed = (row.last_answer if row and row.last_answer else None) or att.completed_at

                recent_attempts.append({
                    "id": att.id,
                    "mode": att.mode or "play",
                    "score": int(correct),
                    "total_cards": int(total),
                    "accuracy": round((correct / total) * 100) if total > 0 else 0,
                    "started_at": started.isoformat() if started else "",
                    "completed_at": completed.isoformat() if completed else None
                })

                if len(recent_attempts) >= 5:
                    break

    return {
        "id": deck.id,
        "title": deck.title,
        "description": deck.description,
        "instruction": deck.instruction,
        "creator_id": deck.creator_id,
        "owner_id": deck.creator_id,
        "creator_name": creator_name,
        "is_creator": is_creator,
        "is_collaborator": is_collaborator,
        "is_enrolled": is_enrolled,
        "can_edit": can_edit,
        "is_admin": is_admin,
        "is_public": deck.is_public,
        "cards_count": c_count,
        "questions_count": c_count, # compatibility
        "tags": [t.name for t in deck.tags],
        "cover_image": deck.cover_image,
        "has_roadmap": has_roadmap,
        "category_name": deck.category.name if deck.category else "General",
        "practice_settings": deck.practice_settings or {},
        "study_defaults": (deck.practice_settings or {}).get("study_defaults", {}),
        "default_mode": (deck.practice_settings or {}).get("study_defaults", {}).get("learning_mode", "fsrs"),
        "recent_attempts": recent_attempts,
        "deck_type": getattr(deck, "deck_type", "standard") or "standard",
        "master_deck_id": getattr(deck, "master_deck_id", None),
        "master_title": master_title,
        "slave_count": slave_count,
        "slave_mode": ("dynamic" if getattr(deck, "slave_filter_json", None) else "static") if is_slave_deck(deck) else None,
        "slave_filter_json": getattr(deck, "slave_filter_json", None),
    }

def migrate_practice_settings(settings: Optional[dict]) -> dict:
    if not settings:
        return {}
    if any(k in settings for k in ("mcq", "typing", "listening")):
        return settings
    
    active_pairs = settings.get("active_pairs", [])
    num_choices = settings.get("num_choices", 4)
    
    new_settings = dict(settings)
    new_settings["mcq"] = {"active_pairs": active_pairs, "num_choices": num_choices}
    new_settings["typing"] = {"active_pairs": active_pairs}
    new_settings["listening"] = {"active_pairs": active_pairs, "num_choices": num_choices}
    return new_settings

@router.get("/quick-play-data")
async def get_quick_play_data(request: Request, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    
    # 1. Fetch all decks connected to this user
    from app.modules.deck.models import FlashcardDeck, DeckCollaborator, DeckAttempt
    
    attempt_sub = select(DeckAttempt.deck_id).where(DeckAttempt.user_id == user_id).scalar_subquery()
    collab_sub = select(DeckCollaborator.deck_id).where(DeckCollaborator.user_id == user_id).scalar_subquery()
    
    deck_stmt = select(FlashcardDeck).where(
        or_(
            FlashcardDeck.creator_id == user_id,
            FlashcardDeck.id.in_(attempt_sub),
            FlashcardDeck.id.in_(collab_sub)
        )
    )
    deck_res = await db.execute(deck_stmt)
    decks = deck_res.scalars().all()
    
    if not decks:
        # Load active public decks if user has no decks
        public_deck_stmt = select(FlashcardDeck).where(FlashcardDeck.is_public == True).limit(5)
        public_deck_res = await db.execute(public_deck_stmt)
        decks = public_deck_res.scalars().all()
        
    deck_ids = [d.id for d in decks]
    if not deck_ids:
        return {
            "id": 0,
            "title": "Học Nhanh (Quick Play)",
            "description": "Tự động ôn tập các thẻ đến hạn và học mới ngẫu nhiên từ tất cả các bộ bài của bạn.",
            "cards": [],
            "questions": [],
            "user_total_xp": 0,
            "user_today_xp": 0,
            "user_today_time": 0,
            "user_all_time_time": 0
        }
        
    # 2. Fetch all cards of these decks (resolving both standard/master and slave decks in bulk)
    from app.modules.deck.models import Flashcard, FlashcardDeck, DeckCardLink
    from app.modules.deck.services.deck_resolver import get_deck_cards, is_slave_deck, is_static_slave, is_dynamic_slave
    deck_objs = (await db.execute(select(FlashcardDeck).where(FlashcardDeck.id.in_(deck_ids)))).scalars().all()
    reg_ids = [d.id for d in deck_objs if not is_slave_deck(d)]
    static_slave_ids = [d.id for d in deck_objs if is_static_slave(d)]
    dynamic_slaves = [d for d in deck_objs if is_dynamic_slave(d)]
    cards = []
    if reg_ids:
        card_res = await db.execute(select(Flashcard).where(Flashcard.deck_id.in_(reg_ids)))
        cards.extend(card_res.scalars().all())
    if static_slave_ids:
        linked_res = await db.execute(
            select(Flashcard)
            .join(DeckCardLink, DeckCardLink.card_id == Flashcard.id)
            .where(DeckCardLink.deck_id.in_(static_slave_ids))
        )
        cards.extend(linked_res.scalars().all())
    for sd in dynamic_slaves:
        cards.extend(await get_deck_cards(db, sd))
    # Deduplicate by card.id in case both master and slave are active
    seen_cids = set()
    unique_cards = []
    for c in cards:
        if c.id not in seen_cids:
            seen_cids.add(c.id)
            unique_cards.append(c)
    cards = unique_cards
    
    if not cards:
        return {
            "id": 0,
            "title": "Học Nhanh (Quick Play)",
            "description": "Tự động ôn tập các thẻ đến hạn và học mới ngẫu nhiên từ tất cả các bộ bài của bạn.",
            "cards": [],
            "questions": [],
            "user_total_xp": 0,
            "user_today_xp": 0,
            "user_today_time": 0,
            "user_all_time_time": 0
        }
        
    # 3. Load user card mastery
    from app.modules.deck.models import UserCardMastery
    mastery_stmt = select(UserCardMastery).where(
        UserCardMastery.user_id == user_id,
        UserCardMastery.card_id.in_([c.id for c in cards])
    )
    mastery_res = await db.execute(mastery_stmt)
    mastery_records = {m.card_id: m for m in mastery_res.scalars().all()}
    
    # 4. Group into due and new
    now_utc = datetime.utcnow().replace(tzinfo=timezone.utc)
    due_cards = []
    new_cards = []
    
    for c in cards:
        m = mastery_records.get(c.id)
        if m:
            if m.is_ignored:
                continue
            if m.state == 0 and m.last_review is None:
                new_cards.append(c)
            else:
                m_due = m.due.replace(tzinfo=timezone.utc) if m.due else now_utc
                if m_due <= now_utc:
                    due_cards.append((c, m))
        else:
            new_cards.append(c)
            
    import random
    selected_items = []
    if due_cards:
        random.shuffle(due_cards)
        selected_items = due_cards[:100]
    else:
        random.shuffle(new_cards)
        selected_items = [(c, None) for c in new_cards[:30]]
        
    # 5. Fetch review times
    from app.modules.deck.models import UserAnswer
    selected_card_ids = [item[0].id for item in selected_items]
    
    review_times_stmt = select(
        UserAnswer.card_id,
        func.min(UserAnswer.created_at),
        func.max(UserAnswer.created_at)
    ).join(DeckAttempt, UserAnswer.attempt_id == DeckAttempt.id)\
     .where(
         DeckAttempt.user_id == user_id,
         UserAnswer.card_id.in_(selected_card_ids)
     ).group_by(UserAnswer.card_id)
     
    review_times_res = await db.execute(review_times_stmt)
    review_times_map = {row[0]: (row[1], row[2]) for row in review_times_res.all()}
    
    # 6. Fetch XP directly — no streak update cascade on card load
    from app.modules.gamification.models import UserGamification
    user_xp_res = await db.execute(select(UserGamification.xp).where(UserGamification.user_id == user_id))
    user_total_xp = user_xp_res.scalar() or 0
    
    from app.modules.gamification.models import XPTransaction
    today_start = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    today_xp_stmt = select(func.sum(XPTransaction.amount)).where(
        XPTransaction.user_id == user_id,
        XPTransaction.created_at >= today_start
    )
    today_time_stmt = select(func.sum(UserAnswer.active_time)).join(DeckAttempt, UserAnswer.attempt_id == DeckAttempt.id).where(
        DeckAttempt.user_id == user_id,
        UserAnswer.created_at >= today_start
    )
    
    today_xp_res = await db.execute(today_xp_stmt)
    today_time_res = await db.execute(today_time_stmt)
    
    user_today_xp = today_xp_res.scalar() or 0
    user_today_time = today_time_res.scalar() or 0
    user_all_time_time = user_today_time  # All-time deferred to dashboard
    
    default_new_intervals = {1: "1m", 2: "5m", 3: "10m", 4: "4d"}
    
    cards_list = []
    for c, m in selected_items:
        m_state = m.state if m else 0
        m_stability = m.stability if m else None
        m_difficulty = m.difficulty if m else None
        m_due = m.due if m else datetime.utcnow()
        m_last_review = m.last_review if m else None
        m_box_level = m.box_level if m else 1
        
        is_new = (m is None) or (m_state == 0 and m_last_review is None)
        if is_new:
            intervals = default_new_intervals
        elif m_stability and m_stability > 0:
            hard_days = max(1, round(m_stability * 1.2))
            good_days = max(2, round(m_stability * 2.5))
            easy_days = max(4, round(m_stability * 4.0))
            intervals = {1: "10m", 2: f"{hard_days}d", 3: f"{good_days}d", 4: f"{easy_days}d"}
        else:
            intervals = default_new_intervals
            
        r_times = review_times_map.get(c.id)
        first_learned = r_times[0] if r_times else None
        last_reviewed = r_times[1] if r_times else None
        
        cards_list.append({
            "id": c.id,
            "content": c.content,
            "front": c.content,
            "back": c.back,
            "front_audio_content": c.front_audio_content,
            "back_audio_content": c.back_audio_content,
            "front_audio_url": c.front_audio_url,
            "back_audio_url": c.back_audio_url,
            "front_img": c.front_img,
            "back_img": c.back_img,
            "stats": getattr(c, 'stats', None),
            "box_level": m_box_level,
            "is_ignored": m.is_ignored if m else False,
            "is_starred": m.is_starred if m else False,
            "fsrs": {
                "state": m_state,
                "stability": m_stability,
                "difficulty": m_difficulty,
                "due": format_utc_iso(m_due),
                "last_review": format_utc_iso(m_last_review),
                "first_learned": format_utc_iso(first_learned),
                "last_reviewed": format_utc_iso(last_reviewed),
                "intervals": intervals
            },
            "options": [],
            "image": fix_static_urls(c.back_img),
            "audio": fix_static_urls(c.front_audio_url),
            "others": fix_static_urls(clean_card_others(c.others)),
            "formulas": getattr(c, "formulas", None)
        })
        
    await resolve_play_cards(cards_list, db)
    return {
        "id": 0,
        "title": "Học Nhanh (Quick Play)",
        "description": "Tự động ôn tập các thẻ đến hạn và học mới ngẫu nhiên từ tất cả các bộ bài của bạn.",
        "ai_prompts": [],
        "instruction": "",
        "category_id": 0,
        "creator_id": 0,
        "is_collaborator": False,
        "user_total_xp": user_total_xp,
        "user_today_xp": user_today_xp,
        "user_today_time": user_today_time,
        "user_all_time_time": user_all_time_time,
        "practice_needs_setup": False,
        "practice_disabled": False,
        "questions": cards_list
    }

@router.get("/{deck_id}/play-data")
async def get_deck_play_data(
    request: Request,
    deck_id: int,
    mode: Optional[str] = None,
    scope: Optional[str] = Query(None),
    limit: Optional[int] = Query(None),
    offset: Optional[int] = Query(0),
    order: Optional[str] = Query(None),
    seed: Optional[int] = Query(None),
    lightweight: Optional[bool] = None,
    sub_col: Optional[str] = Query(None),
    sub_val: Optional[str] = Query(None),
    include_distractors: Optional[bool] = Query(None),
    include_map_skeleton: Optional[bool] = Query(None),
    db: AsyncSession = Depends(get_db)
):
    user_id = AuthService.get_user_id(request)
    
    from app.modules.deck.models import (
        FlashcardDeck, Flashcard, Tag, DeckCollaborator, UserCardMastery, UserDeckSettings
    )
    from app.modules.auth.models import User as UserDB
    from app.modules.gamification.models import XPTransaction, UserGamification
    from app.modules.deck.models import UserAnswer, DeckAttempt

    # 1. Fetch deck with tags (skip selectinload on cards to avoid heavy relationship overhead)
    deck_query = select(FlashcardDeck).where(FlashcardDeck.id == deck_id).options(
        selectinload(FlashcardDeck.tags)
    )
    deck_res = await db.execute(deck_query)
    deck = deck_res.scalar_one_or_none()
    if not deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})

    valid_sub_col = str(sub_col).strip() if (sub_col and isinstance(sub_col, str) and not hasattr(sub_col, 'default')) else None
    valid_sub_val = str(sub_val).strip() if (sub_val is not None and isinstance(sub_val, (str, int, float)) and not hasattr(sub_val, 'default')) else None

    # Fetch cards directly via lightweight column projection (10x faster and 80% less memory than ORM hydration)
    from app.modules.deck.models import DeckCardLink
    from app.modules.deck.services.deck_resolver import build_deck_cards_where, is_static_slave, _json_path

    # Omit redundant heavy `back` HTML (often 10-15MB on 5k-card decks) when deck uses a back formula
    # and no active practice pair reads raw `back` directly.
    deck_ps_check = deck.practice_settings if isinstance(deck.practice_settings, dict) else {}
    col_formulas_check = deck_ps_check.get("column_formulas") if isinstance(deck_ps_check.get("column_formulas"), dict) else {}
    back_formula_str = (
        (col_formulas_check.get("back") if isinstance(col_formulas_check.get("back"), str) else "")
        or (deck_ps_check.get("back_template") if isinstance(deck_ps_check.get("back_template"), str) else "")
    ).strip()
    has_back_formula = bool(back_formula_str)
    needs_raw_back = "{{back}}" in back_formula_str.lower() or "{{explanation}}" in back_formula_str.lower()
    if has_back_formula and not lightweight and not needs_raw_back:
        pair_groups = [deck_ps_check.get("active_pairs") or []]
        for mk in ("mcq", "typing", "listening", "hybrid", "listening_mcq", "listening_typing"):
            m_cfg = deck_ps_check.get(mk)
            if isinstance(m_cfg, dict):
                pair_groups.append(m_cfg.get("active_pairs") or [])
        for pairs in pair_groups:
            for pr in pairs:
                if not isinstance(pr, dict):
                    continue
                for pk in ("q", "a", "prompt_col", "answer_col"):
                    pv = pr.get(pk)
                    if pv in ("back", "explanation") or (isinstance(pv, list) and any(x in ("back", "explanation") for x in pv)):
                        needs_raw_back = True
                        break

    skip_back_blob = bool(not lightweight and has_back_formula and not needs_raw_back)

    card_cols = (
        Flashcard.id,
        Flashcard.content,
        literal(None).label("back") if skip_back_blob else Flashcard.back,
        Flashcard.front_audio_content,
        Flashcard.back_audio_content,
        Flashcard.front_audio_url,
        Flashcard.back_audio_url,
        Flashcard.front_img,
        Flashcard.back_img,
        Flashcard.others,
        Flashcard.formulas,
    )

    # SQL-level sub-lesson pushdown when filtering a sub-lesson: build lightweight ID->index map first (~5ms)
    sub_filter_clause = None
    if valid_sub_col and valid_sub_val is not None:
        if valid_sub_col in ("question_type", "front_audio_content", "back_audio_content", "front_audio_url", "back_audio_url", "front_img", "back_img"):
            col_attr = getattr(Flashcard, valid_sub_col)
            expr = func.coalesce(func.trim(cast(col_attr, String)), "")
        else:
            expr = func.coalesce(func.trim(cast(func.json_extract(Flashcard.others, _json_path(valid_sub_col)), String)), "")
        if valid_sub_val == "__empty__":
            sub_filter_clause = (expr == "")
        else:
            clean_sub = valid_sub_val.strip() if hasattr(valid_sub_val, "strip") else str(valid_sub_val or "").strip()
            sub_filter_clause = (expr == clean_sub)

    if is_static_slave(deck):
        if sub_filter_clause is not None:
            idx_rows = (await db.execute(
                select(Flashcard.id)
                .join(DeckCardLink, DeckCardLink.card_id == Flashcard.id)
                .where(DeckCardLink.deck_id == deck_id)
                .order_by(func.coalesce(DeckCardLink.order_num, 2147483647).asc(), DeckCardLink.id.asc())
            )).all()
            card_original_index_map = {r[0]: idx + 1 for idx, r in enumerate(idx_rows)}
        card_stmt = (
            select(*card_cols)
            .join(DeckCardLink, DeckCardLink.card_id == Flashcard.id)
            .where(DeckCardLink.deck_id == deck_id, *([sub_filter_clause] if sub_filter_clause is not None else []))
            .order_by(func.coalesce(DeckCardLink.order_num, 2147483647).asc(), DeckCardLink.id.asc())
        )
    else:
        base_where = build_deck_cards_where(deck)
        if sub_filter_clause is not None:
            idx_rows = (await db.execute(
                select(Flashcard.id)
                .where(base_where)
                .order_by(func.coalesce(Flashcard.order_num, 2147483647).asc(), Flashcard.id.asc())
            )).all()
            card_original_index_map = {r[0]: idx + 1 for idx, r in enumerate(idx_rows)}
        card_stmt = (
            select(*card_cols)
            .where(base_where, *([sub_filter_clause] if sub_filter_clause is not None else []))
            .order_by(func.coalesce(Flashcard.order_num, 2147483647).asc(), Flashcard.id.asc())
        )
    card_res = await db.execute(card_stmt)
    deck_cards = list(card_res.all())
    if sub_filter_clause is None:
        card_original_index_map = {c.id: idx + 1 for idx, c in enumerate(deck_cards)}

    is_collaborator = False
    is_admin = False
    if user_id:
        collab_res = await db.execute(
            select(DeckCollaborator).where(
                DeckCollaborator.deck_id == deck_id,
                DeckCollaborator.user_id == user_id
            )
        )
        is_collaborator = collab_res.scalar() is not None
        user_res = await db.execute(select(UserDB.role).where(UserDB.id == user_id))
        user_role = user_res.scalar_one_or_none()
        is_admin = (user_role == "admin")

    if not deck.is_public and deck.creator_id != user_id and user_id != 1 and not is_collaborator and not is_admin:
        return JSONResponse(status_code=403, content={"error": "This is a private deck"})

    # valid_sub_col / valid_sub_val already parsed above before SQL query

    if lightweight:
        source_cards = deck_cards
        if valid_sub_col and valid_sub_val is not None:
            def matches_sub_light(c):
                val = ""
                if c.others and isinstance(c.others, dict):
                    val = str(c.others.get(valid_sub_col, "") or "").strip()
                elif hasattr(c, valid_sub_col):
                    val = str(getattr(c, valid_sub_col) or "").strip()
                if valid_sub_val == "__empty__":
                    return not val
                clean_sub = valid_sub_val.strip() if hasattr(valid_sub_val, "strip") else str(valid_sub_val or "").strip()
                return val == clean_sub
            source_cards = [c for c in source_cards if matches_sub_light(c)]

        cards_list = [{
            "id": c.id,
            "original_index": card_original_index_map.get(c.id, i + 1),
            "content": c.content,
            "front": c.content,
            "back": c.back,
            "front_audio_content": c.front_audio_content,
            "back_audio_content": c.back_audio_content,
            "front_audio_url": c.front_audio_url,
            "back_audio_url": c.back_audio_url,
            "front_img": c.front_img,
            "back_img": c.back_img,
            "image": fix_static_urls(c.back_img),
            "audio": fix_static_urls(c.front_audio_url),
            "others": fix_static_urls(clean_card_others(c.others)),
            "formulas": getattr(c, "formulas", None)
        } for i, c in enumerate(source_cards)]
        
        await resolve_play_cards(cards_list, db)
        return {
            "id": deck.id,
            "title": deck.title,
            "description": deck.description,
            "cover_image": fix_static_urls(deck.cover_image),
            "tags": [t.name for t in deck.tags] if deck.tags else [],
            "ai_prompts": deck.practice_settings.get("ai_prompts", []) if (deck.practice_settings and isinstance(deck.practice_settings, dict)) else [],
            "instruction": deck.instruction,
            "category_id": deck.category_id,
            "creator_id": deck.creator_id,
                "questions": cards_list,
            "sub_group": {
                "column": valid_sub_col,
                "value": valid_sub_val,
                "total_cards": len(cards_list)
            } if valid_sub_col and valid_sub_val is not None else None
        }

    is_practice = mode in ("mcq", "typing", "listening")

    user_sett = None
    user_total_xp = 0
    user_today_xp = 0
    user_today_time = 0
    user_all_time_time = 0

    if user_id:
        # Only fetch user deck settings — critical for card filtering/display
        user_sett_stmt = select(UserDeckSettings).where(
            UserDeckSettings.user_id == user_id,
            UserDeckSettings.deck_id == deck_id
        ).order_by(UserDeckSettings.id.desc()).limit(1)
        user_sett_res = await db.execute(user_sett_stmt)
        user_sett = user_sett_res.scalar_one_or_none()

        # XP/time stats are deferred — frontend uses Zustand store values
        # and refreshes them lazily from /api/v1/gamification/stats
        user_xp_stmt = select(UserGamification.xp).where(UserGamification.user_id == user_id)
        user_xp_res = await db.execute(user_xp_stmt)
        user_total_xp = user_xp_res.scalar() or 0

    source_cards = deck_cards
    if valid_sub_col and valid_sub_val is not None:
        def matches_sub(c):
            val = ""
            if c.others and isinstance(c.others, dict):
                val = str(c.others.get(valid_sub_col, "") or "").strip()
            elif hasattr(c, valid_sub_col):
                val = str(getattr(c, valid_sub_col) or "").strip()
            if valid_sub_val == "__empty__":
                return not val
            clean_sub = valid_sub_val.strip() if hasattr(valid_sub_val, "strip") else str(valid_sub_val or "").strip()
            return val == clean_sub
        source_cards = [c for c in source_cards if matches_sub(c)]

    # 3. Fetch Mastery records and Practice stats in 1 indexed query
    mastery_records = {}
    practice_records = {}
    if user_id and source_cards:
        scope_cards_base = list(source_cards)
        card_ids_set = {c.id for c in source_cards}
        mastery_stmt = select(UserCardMastery).where(
            UserCardMastery.user_id == user_id,
            UserCardMastery.card_id.in_(card_ids_set)
        )
        mastery_res = await db.execute(mastery_stmt)
        mastery_records = {m.card_id: m for m in mastery_res.scalars().all()}

        # Query cards already drilled in hybrid mode (drill_correct >= 1)
        drilled_card_ids = set()
        if card_ids_set:
            p_stats_stmt = select(UserPracticeStats.card_id).where(
                UserPracticeStats.user_id == user_id,
                UserPracticeStats.card_id.in_(card_ids_set),
                UserPracticeStats.practice_mode == "hybrid_drill",
                UserPracticeStats.correct_count >= 1
            )
            p_stats_res = await db.execute(p_stats_stmt)
            drilled_card_ids = set(p_stats_res.scalars().all())

        effective_scope = scope
        if not effective_scope and mode == "hybrid":
            user_ps = None
            if user_sett and getattr(user_sett, "settings", None):
                if isinstance(user_sett.settings, dict):
                    user_ps = user_sett.settings
                elif isinstance(user_sett.settings, str):
                    try:
                        import json
                        user_ps = json.loads(user_sett.settings)
                    except Exception:
                        user_ps = {}
            deck_ps = deck.practice_settings if (deck and isinstance(deck.practice_settings, dict)) else {}
            effective_scope = (user_ps or {}).get("hybrid", {}).get("scope") or (deck_ps or {}).get("hybrid", {}).get("scope")

        # Server-side Scope Filtering & Slicing for fast mobile loading
        now_utc_naive = datetime.utcnow()
        if effective_scope == "due":
            def is_card_due(c):
                m = mastery_records.get(c.id)
                if not m or m.is_ignored:
                    return False
                if m.state == 0 and not m.last_review:
                    return False
                if m.due:
                    return m.due <= now_utc_naive
                return m.state > 0
            source_cards = [c for c in source_cards if is_card_due(c)]
        elif effective_scope == "review":
            def is_card_review(c):
                m = mastery_records.get(c.id)
                if not m or m.is_ignored:
                    return False
                return (m.state > 0 or m.last_review is not None) or (c.id in drilled_card_ids)
            source_cards = [c for c in source_cards if is_card_review(c)]
        elif effective_scope in ("new", "undrilled"):
            def is_card_undrilled(c):
                m = mastery_records.get(c.id)
                if m and m.is_ignored:
                    return False
                # If card has entered FSRS (reviewed or state > 0), it is strictly NOT new/undrilled
                if m and (m.state > 0 or m.last_review is not None):
                    return False
                # If card has already been drilled in Hybrid, exclude from new/undrilled pool
                if c.id in drilled_card_ids:
                    return False
                return True
            source_cards = [c for c in source_cards if is_card_undrilled(c)]
        elif effective_scope == "hard":
            def is_card_hard(c):
                m = mastery_records.get(c.id)
                if not m or m.is_ignored:
                    return False
                return (m.difficulty and m.difficulty >= 6.0) or (m.lapses and m.lapses > 0) or m.is_starred
            source_cards = [c for c in source_cards if is_card_hard(c)]
        elif (mode in ("fsrs", "review", "roadmap") or (not is_practice and mode != "hybrid" and effective_scope in (None, "all"))) and mastery_records:
            def get_card_sort_key(c):
                m = mastery_records.get(c.id)
                if not m or m.is_ignored:
                    # New card -> Priority 1
                    return (1, 0, c.id)
                is_reviewed = (m.state > 0 or m.last_review is not None)
                if is_reviewed:
                    # Due card -> Priority 0 (earliest due first)
                    if m.due and m.due <= now_utc_naive:
                        due_ts = m.due.timestamp() if m.due else 0
                        return (0, due_ts, c.id)
                    # Retained card (in FSRS, but not due yet) -> Priority 2
                    due_ts = m.due.timestamp() if m.due else 0
                    return (2, due_ts, c.id)
                # Unreviewed card (e.g. only skimmed or practiced) -> Priority 1
                return (1, 0, c.id)

            source_cards.sort(key=get_card_sort_key)

    now_utc_naive = datetime.utcnow()
    # Compute live scope counts across deck
    scope_counts = None
    if mastery_records and 'scope_cards_base' in locals():
        drilled_set = drilled_card_ids if 'drilled_card_ids' in locals() else set()
        new_cnt = sum(1 for c in scope_cards_base if (mastery_records.get(c.id) is None or (mastery_records.get(c.id).state == 0 and mastery_records.get(c.id).last_review is None)) and c.id not in drilled_set)
        due_cnt = sum(1 for c in scope_cards_base if (mastery_records.get(c.id) and mastery_records.get(c.id).due and mastery_records.get(c.id).due <= now_utc_naive and (mastery_records.get(c.id).state > 0 or mastery_records.get(c.id).last_review is not None)))
        rev_cnt = sum(1 for c in scope_cards_base if (mastery_records.get(c.id) and (mastery_records.get(c.id).state > 0 or mastery_records.get(c.id).last_review is not None)) or c.id in drilled_set)
        undrilled_cnt = new_cnt
        scope_counts = {
            "all": len(scope_cards_base),
            "new": new_cnt,
            "due": due_cnt,
            "review": rev_cnt,
            "learned": rev_cnt,
            "undrilled": undrilled_cnt
        }
    else:
        base_cnt = len(scope_cards_base) if 'scope_cards_base' in locals() else len(source_cards)
        scope_counts = {
            "all": base_cnt,
            "new": base_cnt,
            "due": 0,
            "review": 0,
            "learned": 0,
            "undrilled": base_cnt
        }

    if user_id:
        user_global_sett_obj = await UserSettingsService.get_or_create_settings(db, user_id)
        user_global_sett_dict = UserSettingsService.to_dict(user_global_sett_obj)
    else:
        user_global_sett_dict = {}

    study_resolved = resolve_effective_study_settings(
        deck.practice_settings,
        user_sett.settings if user_sett else None,
        user_global_sett_dict
    )

    # Smart Mode-Aware Column Projection: dynamically read deck/user config for the active mode (zero hardcoded columns)
    def _extract_col_names(val, out_set):
        if isinstance(val, str) and val.strip():
            out_set.add(val.strip())
        elif isinstance(val, list):
            for item in val:
                if isinstance(item, str) and item.strip():
                    out_set.add(item.strip())
                elif isinstance(item, dict):
                    for dk in ("key", "column", "col", "name", "field"):
                        if isinstance(item.get(dk), str) and item.get(dk).strip():
                            out_set.add(item.get(dk).strip())

    def _collect_config_columns(obj, out_set):
        if isinstance(obj, dict):
            for ck, cv in obj.items():
                ckl = str(ck).lower()
                if ckl in ("q", "a", "column", "columns", "field", "fields") or ckl.endswith(("_col", "_cols", "_key", "_keys", "_column", "_columns")):
                    _extract_col_names(cv, out_set)
                elif isinstance(cv, (dict, list)):
                    _collect_config_columns(cv, out_set)
        elif isinstance(obj, list):
            for item in obj:
                if isinstance(item, (dict, list)):
                    _collect_config_columns(item, out_set)

    needed_others_keys: set[str] = {
        "ai_explanation", "ai_responses", "explain", "explanation", "hint", "mnemonic"
    }
    if valid_sub_col:
        needed_others_keys.add(valid_sub_col)

    deck_ps_raw = deck.practice_settings if isinstance(deck.practice_settings, dict) else {}
    user_ps_raw = user_sett.settings if (user_sett and isinstance(user_sett.settings, dict)) else {}
    for ps_src in (deck_ps_raw, user_ps_raw):
        _collect_config_columns(ps_src.get("sub_lesson_grouping"), needed_others_keys)
        _extract_col_names(ps_src.get("sub_lesson_column"), needed_others_keys)

    if is_practice or mode in ("mcq", "typing", "listening", "hybrid", "drill") or include_distractors:
        migrated_ps = migrate_practice_settings(deck_ps_raw)
        user_migrated_ps = migrate_practice_settings(user_ps_raw) if user_ps_raw else {}
        check_modes = [mode] if mode in ("mcq", "typing", "listening", "hybrid") else ["mcq", "typing", "listening", "hybrid"]
        if mode == "hybrid":
            check_modes = ["hybrid", "mcq", "typing", "listening"]
        for m_name in check_modes:
            _collect_config_columns(migrated_ps.get(m_name), needed_others_keys)
            _collect_config_columns(user_migrated_ps.get(m_name), needed_others_keys)
    else:
        for ps_src in (deck_ps_raw, user_ps_raw):
            if not isinstance(ps_src, dict):
                continue
            _extract_col_names(ps_src.get("insight_columns"), needed_others_keys)
            _extract_col_names(ps_src.get("insights_columns"), needed_others_keys)
            for tpl_key in ("front_template", "back_template"):
                tpl_str = ps_src.get(tpl_key)
                if isinstance(tpl_str, str) and tpl_str:
                    for m_col in re.findall(r'\{\{#?([^#/}][^}]*)\}\}', tpl_str):
                        needed_others_keys.add(m_col.strip())
            col_formulas = ps_src.get("column_formulas")
            if isinstance(col_formulas, dict):
                for f_str in col_formulas.values():
                    if isinstance(f_str, str) and f_str:
                        for m_col in re.findall(r'\{\{#?([^#/}][^}]*)\}\}', f_str):
                            needed_others_keys.add(m_col.strip())
        _collect_config_columns(study_resolved.get("effective_study_settings"), needed_others_keys)

    def clean_card_others(others_dict):
        if not others_dict or not isinstance(others_dict, dict):
            return others_dict
        pruned = {}
        for k, v in others_dict.items():
            if k.startswith('_') or v is None or v == "":
                continue
            kl = k.lower()
            if k in needed_others_keys or any(tok in kl for tok in ("audio", "sound", "img", "image", "pic")):
                pruned[k] = v
        return pruned or None

    # Generate lightweight distractor pool across entire deck if practice, hybrid, or requested
    distractor_pool = []
    if is_practice or mode in ("mcq", "listening", "hybrid", "drill") or include_distractors:
        import random
        if sub_filter_clause is not None and 'idx_rows' in locals() and len(idx_rows) > len(deck_cards):
            all_ids = [r[0] for r in idx_rows]
            sample_ids = random.sample(all_ids, min(len(all_ids), 150))
            d_stmt = select(
                Flashcard.id,
                Flashcard.content,
                literal(None).label("back") if skip_back_blob else Flashcard.back,
                Flashcard.others,
            ).where(Flashcard.id.in_(sample_ids))
            sampled_cands = (await db.execute(d_stmt)).all()
        else:
            all_deck_cards = deck_cards
            sample_size = min(len(all_deck_cards), 150)
            sampled_cands = random.sample(all_deck_cards, sample_size) if len(all_deck_cards) > sample_size else all_deck_cards
        for sc in sampled_cands:
            sc_others = clean_card_others(sc.others) if isinstance(sc.others, dict) else {}
            distractor_pool.append({
                "id": sc.id,
                "front": sc.content,
                "back": sc.back,
                "others": fix_static_urls(sc_others) if sc_others else None
            })

    effective_order = order
    if not effective_order:
        user_ps = user_sett.settings if (user_sett and user_sett.settings) else {}
        if isinstance(user_ps, str):
            try:
                import json
                user_ps = json.loads(user_ps)
            except Exception:
                user_ps = {}
        deck_ps = deck.practice_settings if (deck and isinstance(deck.practice_settings, dict)) else {}

        if user_ps.get("random_enabled") is not None:
            effective_order = "random" if user_ps.get("random_enabled") else "sequential"
        elif (user_ps.get("study_settings") or {}).get("random_enabled") is not None:
            effective_order = "random" if (user_ps.get("study_settings") or {}).get("random_enabled") else "sequential"
        elif deck_ps.get("random_enabled") is not None:
            effective_order = "random" if deck_ps.get("random_enabled") else "sequential"
        elif is_practice:
            effective_order = "random"

    if effective_order in ("random", "rand"):
        import random
        if seed is not None:
            rng = random.Random(seed)
            rng.shuffle(source_cards)
        else:
            random.shuffle(source_cards)

        # If multiple cards exist, ensure card at index 0 is not the deck's card #1
        if len(source_cards) > 1 and len(deck_cards) > 0 and source_cards[0].id == deck_cards[0].id:
            swap_idx = random.randint(1, len(source_cards) - 1)
            source_cards[0], source_cards[swap_idx] = source_cards[swap_idx], source_cards[0]

    total_matching = len(source_cards)

    # Optional map skeleton (only IDs and status markers for high-speed map modal)
    map_skeleton = None
    if include_map_skeleton:
        map_skeleton = []
        for idx, sc in enumerate(source_cards):
            m_sc = mastery_records.get(sc.id) if mastery_records else None
            map_skeleton.append({
                "id": sc.id,
                "original_index": card_original_index_map.get(sc.id, idx + 1),
                "state": m_sc.state if m_sc else 0,
                "is_due": bool(m_sc and m_sc.due and m_sc.due <= now_utc_naive),
                "is_starred": bool(m_sc and m_sc.is_starred)
            })

    # Apply batch slicing / pagination across all study and practice modes
    start_offset = max(0, offset or 0)
    if limit and limit > 0:
        source_cards = source_cards[start_offset : start_offset + limit]

    active_card_ids = [c.id for c in source_cards]
    card_ans_stats = {}
    if active_card_ids and user_id:
        p_stats_stmt = select(UserPracticeStats).where(
            UserPracticeStats.user_id == user_id,
            UserPracticeStats.card_id.in_(active_card_ids)
        )
        p_stats_res = await db.execute(p_stats_stmt)
        for ps in p_stats_res.scalars().all():
            if ps.card_id not in practice_records:
                practice_records[ps.card_id] = []
            practice_records[ps.card_id].append(ps)

        ans_query = select(
            UserAnswer.card_id,
            func.count(UserAnswer.id).label("total_answers"),
            func.sum(case((or_(UserAnswer.is_correct == True, UserAnswer.rating >= 3), 1), else_=0)).label("correct_answers"),
            func.sum(case((or_(
                UserAnswer.rating.isnot(None),
                DeckAttempt.mode.in_(["play", "fsrs", "sequential", "random", "review", "new", "flip", "speed_skim", "skim", "mastery"])
            ), 1), else_=0)).label("card_study_answers")
        ).join(DeckAttempt, UserAnswer.attempt_id == DeckAttempt.id).where(
            DeckAttempt.user_id == user_id,
            UserAnswer.card_id.in_(active_card_ids)
        ).group_by(UserAnswer.card_id)
        
        ans_res = await db.execute(ans_query)
        for r in ans_res.all():
            card_ans_stats[r.card_id] = {
                "total": r.total_answers or 0,
                "correct": r.correct_answers or 0,
                "card_study": getattr(r, "card_study_answers", 0) or 0
            }

    # Check settings if practice mode
    practice_needs_setup = False
    practice_disabled = False
    active_pairs = []
    num_choices = 4
    
    if is_practice:
        raw_settings = deck.practice_settings
        settings = migrate_practice_settings(raw_settings)
        mode_settings = settings.get(mode, {})
        
        if not mode_settings or not mode_settings.get("active_pairs"):
            creator_settings = migrate_practice_settings(deck.practice_settings)
            creator_mode_settings = creator_settings.get(mode, {})
            
            creator_has_settings = creator_mode_settings and creator_mode_settings.get("active_pairs")
            if not creator_has_settings:
                is_owner = deck.creator_id == user_id
                if not (is_owner or is_collaborator or user_id == 1):
                    practice_disabled = True
                else:
                    practice_needs_setup = True
            else:
                active_pairs = creator_mode_settings.get("active_pairs", [])
                num_choices = creator_mode_settings.get("num_choices", 4)
        else:
            active_pairs = mode_settings.get("active_pairs", [])
            num_choices = mode_settings.get("num_choices", 4)

    cards_list = []
    
    # Predefined static default intervals for new cards (Zero CPU cost)
    default_new_intervals = {"1": "1m", "2": "5m", "3": "10m", "4": "4d"}
    
    for idx, c in enumerate(source_cards):
        m = mastery_records.get(c.id)
        
        m_state = m.state if m else 0
        m_step = m.step if m else 0
        m_stability = m.stability if m else None
        m_difficulty = m.difficulty if m else None
        m_due = m.due if m else datetime.utcnow()
        m_last_review = m.last_review if m else None
        m_box_level = m.box_level if m else 1
        
        is_new = (m is None) or (m_state == 0 and m_last_review is None)
        
        if is_new:
            intervals = default_new_intervals
        elif m_stability and m_stability > 0:
            hard_days = max(1, round(m_stability * 1.2))
            good_days = max(2, round(m_stability * 2.5))
            easy_days = max(4, round(m_stability * 4.0))
            intervals = {
                "1": "10m",
                "2": f"{hard_days}d",
                "3": f"{good_days}d",
                "4": f"{easy_days}d"
            }
        else:
            intervals = default_new_intervals
                    
        card_p_stats = practice_records.get(c.id, [])
        mcq_stat = next((ps for ps in card_p_stats if ps.practice_mode in ("mcq", "roadmap_mcq")), None)
        typing_stat = next((ps for ps in card_p_stats if ps.practice_mode in ("typing", "roadmap_typing")), None)
        listening_stat = next((ps for ps in card_p_stats if ps.practice_mode == "listening"), None)
        hybrid_stat = next((ps for ps in card_p_stats if ps.practice_mode in ("hybrid_drill", "hybrid")), None)

        mcq_count = ((mcq_stat.correct_count or 0) + (mcq_stat.wrong_count or 0)) if mcq_stat else 0
        mcq_correct = (mcq_stat.correct_count or 0) if mcq_stat else 0
        typing_count = ((typing_stat.correct_count or 0) + (typing_stat.wrong_count or 0)) if typing_stat else 0
        typing_correct = (typing_stat.correct_count or 0) if typing_stat else 0
        listening_count = ((listening_stat.correct_count or 0) + (listening_stat.wrong_count or 0)) if listening_stat else 0
        listening_correct = (listening_stat.correct_count or 0) if listening_stat else 0

        total_attempts = sum((ps.correct_count or 0) + (ps.wrong_count or 0) for ps in card_p_stats)
        drill_correct = sum((ps.correct_count or 0) for ps in card_p_stats if ps.practice_mode == "hybrid_drill")
        has_hybrid_drill = any(ps.practice_mode == "hybrid_drill" for ps in card_p_stats)
        has_practice = any(ps.practice_mode != "hybrid_drill" for ps in card_p_stats)
        p_dates = [ps.last_practiced for ps in card_p_stats if ps.last_practiced]
        last_practiced_dt = max(p_dates) if p_dates else None
        
        practice_summary = {
            "total_attempts": total_attempts,
            "drill_correct": drill_correct,
            "mcq_count": mcq_count,
            "mcq_correct": mcq_correct,
            "typing_count": typing_count,
            "typing_correct": typing_correct,
            "listening_count": listening_count,
            "listening_correct": listening_correct,
            "has_hybrid_drill": has_hybrid_drill,
            "has_practice": has_practice,
            "last_practiced": last_practiced_dt.isoformat() if last_practiced_dt else None
        }

        ans_row = card_ans_stats.get(c.id)
        raw_card_study = ans_row["card_study"] if ans_row else 0
        if raw_card_study == 0 and m and (m.last_review is not None or (m.state or 0) > 0):
            raw_card_study = max(1, m.consecutive_correct or 1)
        card_study_count = raw_card_study

        total_encounters = card_study_count + mcq_count + typing_count + listening_count
        if ans_row and ans_row.get("total", 0) > total_encounters:
            card_study_count += (ans_row["total"] - total_encounters)
            total_encounters = ans_row["total"]

        correct_ans = ans_row["correct"] if ans_row else (m.consecutive_correct if m and m.consecutive_correct else 0)

        card_dict = {
            "id": c.id,
            "original_index": card_original_index_map.get(c.id, idx + 1),
            "content": c.content,
            "back": c.back,
        }
        ai_exp = c.others.get("ai_explanation") if isinstance(c.others, dict) else None
        hint_val = c.others.get("hint") if isinstance(c.others, dict) else None
        mnem_val = c.others.get("mnemonic") if isinstance(c.others, dict) else None
        if ai_exp:
            card_dict["ai_explanation"] = ai_exp
        if hint_val:
            card_dict["hint"] = hint_val
        if mnem_val:
            card_dict["mnemonic"] = mnem_val
        if c.front_audio_content:
            card_dict["front_audio_content"] = c.front_audio_content
        if c.back_audio_content:
            card_dict["back_audio_content"] = c.back_audio_content
        if c.front_audio_url:
            card_dict["front_audio_url"] = fix_static_urls(c.front_audio_url)
        if c.back_audio_url:
            card_dict["back_audio_url"] = fix_static_urls(c.back_audio_url)
        if c.front_img:
            card_dict["front_img"] = fix_static_urls(c.front_img)
        if c.back_img:
            card_dict["back_img"] = fix_static_urls(c.back_img)

        if total_attempts > 0 or drill_correct > 0 or has_hybrid_drill or has_practice:
            card_dict["practice_summary"] = practice_summary
        if total_encounters > 0 or correct_ans > 0 or card_study_count > 0 or m is not None:
            card_dict["stats"] = {
                "total": total_encounters,
                "correct": correct_ans,
                "wrong": max(0, total_encounters - correct_ans),
                "encounter_count": total_encounters,
                "card_count": card_study_count,
                "flashcard_count": card_study_count,
                "mcq_count": mcq_count,
                "mcq_correct": mcq_correct,
                "typing_count": typing_count,
                "typing_correct": typing_correct,
                "listening_count": listening_count,
                "listening_correct": listening_correct,
                "total_practice": total_attempts,
                "consecutive_correct": m.consecutive_correct if m else 0,
                "last_answered": m.last_answered.isoformat() if (m and m.last_answered) else None
            }
        if m_box_level != 1:
            card_dict["box_level"] = m_box_level
        if m and m.is_ignored:
            card_dict["is_ignored"] = True
        if m and m.is_starred:
            card_dict["is_starred"] = True
        if m is not None:
            card_dict["fsrs"] = {
                "state": m_state,
                "stability": m_stability,
                "difficulty": m_difficulty,
                "due": format_utc_iso(m_due),
                "last_review": format_utc_iso(m_last_review),
                "first_learned": format_utc_iso(m.last_answered) if m.state > 0 else None,
                "last_reviewed": format_utc_iso(m_last_review),
                "intervals": intervals
            }
        cleaned_others = fix_static_urls(clean_card_others(c.others))
        if isinstance(cleaned_others, dict):
            cleaned_others = {
                k: v for k, v in cleaned_others.items()
                if k not in ("ai_explanation", "hint", "mnemonic")
            }
        if cleaned_others:
            card_dict["others"] = cleaned_others
        formulas_val = getattr(c, "formulas", None)
        if formulas_val:
            card_dict["formulas"] = formulas_val

        cards_list.append(card_dict)
        
    await resolve_play_cards(cards_list, db)
    content_version = await compute_deck_content_version(db, deck_id, deck)
    final_result = {
        "id": deck.id,
        "content_version": content_version,
        "title": deck.title,
        "description": deck.description,
        "ai_prompts": deck.practice_settings.get("ai_prompts", []) if (deck.practice_settings and isinstance(deck.practice_settings, dict)) else [],
        "instruction": deck.instruction,
        "category_id": deck.category_id,
        "creator_id": deck.creator_id,
        "is_collaborator": is_collaborator,
        "user_total_xp": user_total_xp,
        "user_today_xp": user_today_xp,
        "user_today_time": user_today_time,
        "user_all_time_time": user_all_time_time,
        "enabled_practice_modes": get_enabled_practice_modes(deck.practice_settings),
        "has_practice_setup": check_has_practice_setup(deck.practice_settings),
        "has_mcq_setup": check_has_mcq_setup(deck.practice_settings),
        "practice_needs_setup": practice_needs_setup,
        "practice_disabled": not check_has_practice_setup(deck.practice_settings),
        "total_cards": total_matching,
        "questions": cards_list, # compatibility
        "distractor_pool": distractor_pool,
        "map_skeleton": map_skeleton,
        "scope_counts": scope_counts,
        "pagination": {
            "total": total_matching,
            "offset": start_offset,
            "limit": limit,
            "has_more": (start_offset + len(cards_list)) < total_matching if limit else False,
            "next_offset": (start_offset + len(cards_list)) if (limit and ((start_offset + len(cards_list)) < total_matching)) else None
        } if limit else None,
        "practice_settings": deck.practice_settings,
        "insight_columns": (deck.practice_settings or {}).get("insight_columns") or (deck.practice_settings or {}).get("insights_columns"),
        "insights_columns": (deck.practice_settings or {}).get("insight_columns") or (deck.practice_settings or {}).get("insights_columns"),
        "user_settings": user_sett.settings if user_sett else None,
        "study_defaults": study_resolved["creator_study_defaults"],
        "creator_study_defaults": study_resolved["creator_study_defaults"],
        "user_study_settings": study_resolved["user_study_settings"],
        "user_global_settings": study_resolved["user_global_settings"],
        "study_profiles": study_resolved["study_profiles"],
        "active_profile_id": study_resolved["active_profile_id"],
        "effective_study_settings": study_resolved["effective_study_settings"],
        "setting_origin": study_resolved["setting_origin"],
        "is_study_customized": study_resolved["is_customized"],
        "others_pruned": True,
        "sub_group": {
            "column": valid_sub_col,
            "value": valid_sub_val,
            "total_cards": len(cards_list)
        } if valid_sub_col and valid_sub_val is not None else None
    }

    try:
        import orjson
        content_bytes = orjson.dumps(final_result, option=orjson.OPT_NON_STR_KEYS, default=str)
        resp_headers = {
            "X-Total-Bytes": str(len(content_bytes)),
            "X-Total-Cards": str(total_matching),
            "Access-Control-Expose-Headers": "X-Total-Bytes, X-Total-Cards, Content-Length"
        }
        return Response(content=content_bytes, media_type="application/json", headers=resp_headers)
    except Exception as e:
        logger.warning(f"orjson dump fallback in play_data: {e}")
        return final_result


@router.get("/{deck_id}/play-state")
async def get_deck_play_state(
    request: Request,
    deck_id: int,
    db: AsyncSession = Depends(get_db)
):
    """Lightweight delta sync endpoint returning deck content_version, settings, and active user mastery/stats."""
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.models import (
        FlashcardDeck, Flashcard, DeckCollaborator, UserCardMastery, UserDeckSettings,
        UserPracticeStats, UserAnswer, DeckAttempt
    )
    from app.modules.auth.models import User as UserDB
    from app.modules.gamification.models import UserGamification

    deck = (await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))).scalar_one_or_none()
    if not deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})

    is_collaborator = False
    is_admin = False
    if user_id and (not deck.is_public or deck.creator_id != user_id):
        collab_res = await db.execute(
            select(DeckCollaborator.user_id).where(
                DeckCollaborator.deck_id == deck_id,
                DeckCollaborator.user_id == user_id
            )
        )
        is_collaborator = collab_res.scalar() is not None
        if not deck.is_public and deck.creator_id != user_id and user_id != 1 and not is_collaborator:
            user_role = (await db.execute(select(UserDB.role).where(UserDB.id == user_id))).scalar_one_or_none()
            is_admin = (user_role == "admin")

    if not deck.is_public and deck.creator_id != user_id and user_id != 1 and not is_collaborator and not is_admin:
        return JSONResponse(status_code=403, content={"error": "This is a private deck"})

    content_version = await compute_deck_content_version(db, deck_id, deck)

    user_sett = None
    user_total_xp = 0
    mastery_map = {}
    if user_id:
        user_sett = (await db.execute(
            select(UserDeckSettings).where(
                UserDeckSettings.user_id == user_id,
                UserDeckSettings.deck_id == deck_id
            ).order_by(UserDeckSettings.id.desc()).limit(1)
        )).scalar_one_or_none()
        user_total_xp = (await db.execute(
            select(UserGamification.xp).where(UserGamification.user_id == user_id)
        )).scalar() or 0

        from app.modules.deck.services.deck_resolver import build_deck_cards_where
        deck_card_where = build_deck_cards_where(deck)
        m_rows = (await db.execute(
            select(UserCardMastery).join(Flashcard, UserCardMastery.card_id == Flashcard.id).where(
                UserCardMastery.user_id == user_id,
                deck_card_where
            )
        )).scalars().all()
        mastery_records = {m.card_id: m for m in m_rows}

        p_rows = (await db.execute(
            select(UserPracticeStats).join(Flashcard, UserPracticeStats.card_id == Flashcard.id).where(
                UserPracticeStats.user_id == user_id,
                deck_card_where
            )
        )).scalars().all()
        practice_records = {}
        for ps in p_rows:
            practice_records.setdefault(ps.card_id, []).append(ps)

        ans_res = await db.execute(
            select(
                UserAnswer.card_id,
                func.count(UserAnswer.id).label("total_answers"),
                func.sum(case((or_(UserAnswer.is_correct == True, UserAnswer.rating >= 3), 1), else_=0)).label("correct_answers"),
                func.sum(case((or_(
                    UserAnswer.rating.isnot(None),
                    DeckAttempt.mode.in_(["play", "fsrs", "sequential", "random", "review", "new", "flip", "speed_skim", "skim", "mastery"])
                ), 1), else_=0)).label("card_study_answers")
            ).join(DeckAttempt, UserAnswer.attempt_id == DeckAttempt.id).where(
                DeckAttempt.user_id == user_id,
                DeckAttempt.deck_id == deck_id
            ).group_by(UserAnswer.card_id)
        )
        card_ans_stats = {
            r.card_id: {
                "total": r.total_answers or 0,
                "correct": r.correct_answers or 0,
                "card_study": getattr(r, "card_study_answers", 0) or 0
            }
            for r in ans_res.all()
        }

        default_new_intervals = {"1": "1m", "2": "5m", "3": "10m", "4": "4d"}
        active_ids = set(mastery_records.keys()) | set(practice_records.keys()) | set(card_ans_stats.keys())
        for cid in active_ids:
            m = mastery_records.get(cid)
            m_state = m.state if m else 0
            m_stability = m.stability if m else None
            m_difficulty = m.difficulty if m else None
            m_due = m.due if m else datetime.utcnow()
            m_last_review = m.last_review if m else None
            m_box_level = m.box_level if m else 1
            is_new = (m is None) or (m_state == 0 and m_last_review is None)
            if is_new or not (m_stability and m_stability > 0):
                intervals = default_new_intervals
            else:
                intervals = {
                    "1": "10m",
                    "2": f"{max(1, round(m_stability * 1.2))}d",
                    "3": f"{max(2, round(m_stability * 2.5))}d",
                    "4": f"{max(4, round(m_stability * 4.0))}d"
                }

            card_p_stats = practice_records.get(cid, [])
            mcq_stat = next((ps for ps in card_p_stats if ps.practice_mode in ("mcq", "roadmap_mcq")), None)
            typing_stat = next((ps for ps in card_p_stats if ps.practice_mode in ("typing", "roadmap_typing")), None)
            listening_stat = next((ps for ps in card_p_stats if ps.practice_mode == "listening"), None)
            mcq_count = ((mcq_stat.correct_count or 0) + (mcq_stat.wrong_count or 0)) if mcq_stat else 0
            mcq_correct = (mcq_stat.correct_count or 0) if mcq_stat else 0
            typing_count = ((typing_stat.correct_count or 0) + (typing_stat.wrong_count or 0)) if typing_stat else 0
            typing_correct = (typing_stat.correct_count or 0) if typing_stat else 0
            listening_count = ((listening_stat.correct_count or 0) + (listening_stat.wrong_count or 0)) if listening_stat else 0
            listening_correct = (listening_stat.correct_count or 0) if listening_stat else 0
            total_attempts = sum((ps.correct_count or 0) + (ps.wrong_count or 0) for ps in card_p_stats)
            drill_correct = sum((ps.correct_count or 0) for ps in card_p_stats if ps.practice_mode == "hybrid_drill")
            has_hybrid_drill = any(ps.practice_mode == "hybrid_drill" for ps in card_p_stats)
            has_practice = any(ps.practice_mode != "hybrid_drill" for ps in card_p_stats)
            p_dates = [ps.last_practiced for ps in card_p_stats if ps.last_practiced]
            last_practiced_dt = max(p_dates) if p_dates else None

            ans_row = card_ans_stats.get(cid)
            raw_card_study = ans_row["card_study"] if ans_row else 0
            if raw_card_study == 0 and m and (m.last_review is not None or (m.state or 0) > 0):
                raw_card_study = max(1, m.consecutive_correct or 1)
            card_study_count = raw_card_study
            total_encounters = card_study_count + mcq_count + typing_count + listening_count
            if ans_row and ans_row.get("total", 0) > total_encounters:
                card_study_count += (ans_row["total"] - total_encounters)
                total_encounters = ans_row["total"]
            correct_ans = ans_row["correct"] if ans_row else (m.consecutive_correct if m and m.consecutive_correct else 0)

            entry: dict = {
                "box_level": m_box_level,
                "is_ignored": bool(m.is_ignored) if m else False,
                "is_starred": bool(m.is_starred) if m else False,
                "stats": {
                    "total": total_encounters,
                    "correct": correct_ans,
                    "wrong": max(0, total_encounters - correct_ans),
                    "encounter_count": total_encounters,
                    "card_count": card_study_count,
                    "flashcard_count": card_study_count,
                    "mcq_count": mcq_count,
                    "mcq_correct": mcq_correct,
                    "typing_count": typing_count,
                    "typing_correct": typing_correct,
                    "listening_count": listening_count,
                    "listening_correct": listening_correct,
                    "total_practice": total_attempts,
                    "consecutive_correct": m.consecutive_correct if m else 0,
                    "last_answered": m.last_answered.isoformat() if (m and m.last_answered) else None
                },
                "practice_summary": {
                    "total_attempts": total_attempts,
                    "drill_correct": drill_correct,
                    "mcq_count": mcq_count,
                    "mcq_correct": mcq_correct,
                    "typing_count": typing_count,
                    "typing_correct": typing_correct,
                    "listening_count": listening_count,
                    "listening_correct": listening_correct,
                    "has_hybrid_drill": has_hybrid_drill,
                    "has_practice": has_practice,
                    "last_practiced": last_practiced_dt.isoformat() if last_practiced_dt else None
                },
            }
            if m:
                entry["fsrs"] = {
                    "state": m_state,
                    "stability": m_stability,
                    "difficulty": m_difficulty,
                    "due": format_utc_iso(m_due),
                    "last_review": format_utc_iso(m_last_review),
                    "first_learned": format_utc_iso(m.last_answered) if m.state > 0 else None,
                    "last_reviewed": format_utc_iso(m_last_review),
                    "intervals": intervals
                }
            mastery_map[str(cid)] = entry

    user_global_sett_dict = UserSettingsService.to_dict(
        await UserSettingsService.get_or_create_settings(db, user_id)
    ) if user_id else {}
    study_resolved = resolve_effective_study_settings(
        deck.practice_settings,
        user_sett.settings if user_sett else None,
        user_global_sett_dict
    )

    result_payload = {
        "id": deck.id,
        "content_version": content_version,
        "is_collaborator": is_collaborator,
        "user_total_xp": user_total_xp,
        "enabled_practice_modes": get_enabled_practice_modes(deck.practice_settings),
        "has_practice_setup": check_has_practice_setup(deck.practice_settings),
        "has_mcq_setup": check_has_mcq_setup(deck.practice_settings),
        "practice_settings": deck.practice_settings,
        "insight_columns": (deck.practice_settings or {}).get("insight_columns") or (deck.practice_settings or {}).get("insights_columns"),
        "insights_columns": (deck.practice_settings or {}).get("insight_columns") or (deck.practice_settings or {}).get("insights_columns"),
        "ai_prompts": deck.practice_settings.get("ai_prompts", []) if (deck.practice_settings and isinstance(deck.practice_settings, dict)) else [],
        "user_settings": user_sett.settings if user_sett else None,
        "study_defaults": study_resolved["creator_study_defaults"],
        "creator_study_defaults": study_resolved["creator_study_defaults"],
        "user_study_settings": study_resolved["user_study_settings"],
        "user_global_settings": study_resolved["user_global_settings"],
        "study_profiles": study_resolved["study_profiles"],
        "active_profile_id": study_resolved["active_profile_id"],
        "effective_study_settings": study_resolved["effective_study_settings"],
        "setting_origin": study_resolved["setting_origin"],
        "is_study_customized": study_resolved["is_customized"],
        "mastery_map": mastery_map
    }
    try:
        import orjson
        content_bytes = orjson.dumps(result_payload, option=orjson.OPT_NON_STR_KEYS, default=str)
        return Response(content=content_bytes, media_type="application/json")
    except Exception as e:
        logger.warning(f"orjson dump fallback in play_state: {e}")
        return result_payload


