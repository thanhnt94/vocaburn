from fastapi import APIRouter, UploadFile, File, Depends, Request, BackgroundTasks, Query, HTTPException, Response
from fastapi.responses import JSONResponse
from typing import Optional
import logging

logger = logging.getLogger(__name__)
from app.modules.auth.services.auth_service import AuthService
from app.modules.auth.services.user_settings_service import UserSettingsService
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete, func, Integer, or_, and_, desc, case, literal, String, cast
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
from types import SimpleNamespace

def format_utc_iso(dt):
    if not dt:
        return None
    s = dt.isoformat()
    return s if (s.endswith("Z") or "+" in s) else f"{s}Z"

def _prune_card_others(others_dict, needed_keys=None):
    """Drop private/empty JSON fields; optionally keep only configured columns."""
    if not others_dict or not isinstance(others_dict, dict):
        return others_dict
    pruned = {}
    for k, v in others_dict.items():
        if k.startswith('_') or v is None or v == "":
            continue
        if needed_keys is not None:
            kl = k.lower()
            if k not in needed_keys and not any(tok in kl for tok in ("audio", "sound", "img", "image", "pic")):
                continue
        pruned[k] = v
    return pruned or None

# Backwards-compatible name used by lightweight/quick responses.
def clean_card_others(others_dict, needed_keys=None):
    return _prune_card_others(others_dict, needed_keys)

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

    from app.modules.deck.models import (
        Flashcard, FlashcardDeck, DeckCollaborator, DeckAttempt,
        DeckCardLink, UserCardMastery, UserAnswer,
    )
    from app.modules.deck.services.deck_resolver import (
        build_deck_cards_where, is_slave_deck, is_static_slave, is_dynamic_slave,
    )

    attempt_sub = select(DeckAttempt.deck_id).where(DeckAttempt.user_id == user_id).scalar_subquery()
    collab_sub = select(DeckCollaborator.deck_id).where(DeckCollaborator.user_id == user_id).scalar_subquery()
    deck_cols = (
        FlashcardDeck.id,
        FlashcardDeck.deck_type,
        FlashcardDeck.master_deck_id,
        FlashcardDeck.slave_filter_json,
    )
    decks = (await db.execute(
        select(*deck_cols).where(or_(
            FlashcardDeck.creator_id == user_id,
            FlashcardDeck.id.in_(attempt_sub),
            FlashcardDeck.id.in_(collab_sub),
        ))
    )).all()
    if not decks:
        decks = (await db.execute(
            select(*deck_cols).where(FlashcardDeck.is_public == True).limit(5)
        )).all()

    empty_response = {
        "id": 0,
        "title": "Học Nhanh (Quick Play)",
        "description": "Tự động ôn tập các thẻ đến hạn và học mới ngẫu nhiên từ tất cả các bộ bài của bạn.",
        "cards": [],
        "questions": [],
        "user_total_xp": 0,
        "user_today_xp": 0,
        "user_today_time": 0,
        "user_all_time_time": 0,
    }
    if not decks:
        return empty_response

    # Build one candidate predicate instead of materialising every card.
    # Regular decks, static-slave links and dynamic-slave JSON filters are
    # all expressed in SQL; DISTINCT below also preserves master/slave dedupe.
    candidate_clauses = []
    regular_ids = [d.id for d in decks if not is_slave_deck(d)]
    static_slave_ids = [d.id for d in decks if is_static_slave(d)]
    if regular_ids:
        candidate_clauses.append(Flashcard.deck_id.in_(regular_ids))
    if static_slave_ids:
        candidate_clauses.append(Flashcard.id.in_(
            select(DeckCardLink.card_id).where(DeckCardLink.deck_id.in_(static_slave_ids))
        ))
    for deck in decks:
        if is_dynamic_slave(deck):
            candidate_clauses.append(build_deck_cards_where(deck))
    if not candidate_clauses:
        return empty_response
    candidate_where = or_(*candidate_clauses)

    has_card = (await db.execute(
        select(Flashcard.id).where(candidate_where).limit(1)
    )).scalar_one_or_none()
    if has_card is None:
        return empty_response

    now_utc_naive = datetime.utcnow()
    mastery_join = and_(
        UserCardMastery.card_id == Flashcard.id,
        UserCardMastery.user_id == user_id,
    )
    not_ignored = or_(
        UserCardMastery.is_ignored == False,
        UserCardMastery.is_ignored.is_(None),
    )

    # Due first (max 100), exactly as before.  Only IDs are selected here;
    # heavy card columns are fetched after the random SQL limit.
    selected_ids = list((await db.execute(
        select(Flashcard.id)
        .join(UserCardMastery, mastery_join)
        .where(
            candidate_where,
            not_ignored,
            or_(UserCardMastery.state != 0, UserCardMastery.last_review.isnot(None)),
            or_(UserCardMastery.due.is_(None), UserCardMastery.due <= now_utc_naive),
        )
        .distinct()
        .order_by(func.random())
        .limit(100)
    )).scalars().all())

    if not selected_ids:
        selected_ids = list((await db.execute(
            select(Flashcard.id)
            .outerjoin(UserCardMastery, mastery_join)
            .where(
                candidate_where,
                not_ignored,
                or_(
                    UserCardMastery.id.is_(None),
                    and_(UserCardMastery.state == 0, UserCardMastery.last_review.is_(None)),
                ),
            )
            .distinct()
            .order_by(func.random())
            .limit(30)
        )).scalars().all())

    selected_cards = {}
    mastery_records = {}
    review_times_map = {}
    if selected_ids:
        card_rows = (await db.execute(select(
            Flashcard.id,
            Flashcard.content,
            Flashcard.back,
            Flashcard.front_audio_content,
            Flashcard.back_audio_content,
            Flashcard.front_audio_url,
            Flashcard.back_audio_url,
            Flashcard.front_img,
            Flashcard.back_img,
            Flashcard.others,
            Flashcard.formulas,
        ).where(Flashcard.id.in_(selected_ids)))).all()
        selected_cards = {c.id: c for c in card_rows}

        mastery_rows = (await db.execute(select(
            UserCardMastery.card_id,
            UserCardMastery.state,
            UserCardMastery.stability,
            UserCardMastery.difficulty,
            UserCardMastery.due,
            UserCardMastery.last_review,
            UserCardMastery.box_level,
            UserCardMastery.is_ignored,
            UserCardMastery.is_starred,
        ).where(
            UserCardMastery.user_id == user_id,
            UserCardMastery.card_id.in_(selected_ids),
        ))).all()
        mastery_records = {m.card_id: m for m in mastery_rows}

        review_times_res = await db.execute(
            select(
                UserAnswer.card_id,
                func.min(UserAnswer.created_at),
                func.max(UserAnswer.created_at),
            )
            .join(DeckAttempt, UserAnswer.attempt_id == DeckAttempt.id)
            .where(
                DeckAttempt.user_id == user_id,
                UserAnswer.card_id.in_(selected_ids),
            )
            .group_by(UserAnswer.card_id)
        )
        review_times_map = {row[0]: (row[1], row[2]) for row in review_times_res.all()}

    from app.modules.gamification.models import UserGamification, XPTransaction
    today_start = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    user_total_xp = (await db.execute(
        select(UserGamification.xp).where(UserGamification.user_id == user_id)
    )).scalar() or 0
    user_today_xp = (await db.execute(
        select(func.sum(XPTransaction.amount)).where(
            XPTransaction.user_id == user_id,
            XPTransaction.created_at >= today_start,
        )
    )).scalar() or 0
    user_today_time = (await db.execute(
        select(func.sum(UserAnswer.active_time))
        .join(DeckAttempt, UserAnswer.attempt_id == DeckAttempt.id)
        .where(
            DeckAttempt.user_id == user_id,
            UserAnswer.created_at >= today_start,
        )
    )).scalar() or 0

    default_new_intervals = {1: "1m", 2: "5m", 3: "10m", 4: "4d"}
    cards_list = []
    for card_id in selected_ids:
        c = selected_cards.get(card_id)
        if c is None:
            continue
        m = mastery_records.get(card_id)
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
                1: "10m",
                2: f"{max(1, round(m_stability * 1.2))}d",
                3: f"{max(2, round(m_stability * 2.5))}d",
                4: f"{max(4, round(m_stability * 4.0))}d",
            }
        r_times = review_times_map.get(c.id)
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
            "stats": None,
            "box_level": m_box_level,
            "is_ignored": m.is_ignored if m else False,
            "is_starred": m.is_starred if m else False,
            "fsrs": {
                "state": m_state,
                "stability": m_stability,
                "difficulty": m_difficulty,
                "due": format_utc_iso(m_due),
                "last_review": format_utc_iso(m_last_review),
                "first_learned": format_utc_iso(r_times[0]) if r_times else None,
                "last_reviewed": format_utc_iso(r_times[1]) if r_times else None,
                "intervals": intervals,
            },
            "options": [],
            "image": fix_static_urls(c.back_img),
            "audio": fix_static_urls(c.front_audio_url),
            "others": fix_static_urls(clean_card_others(c.others)),
            "formulas": getattr(c, "formulas", None),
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
        "user_all_time_time": user_today_time,
        "practice_needs_setup": False,
        "practice_disabled": False,
        "questions": cards_list,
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
    card_id: Optional[int] = Query(None),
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

    # SQL-level sub-lesson pushdown when filtering a sub-lesson.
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

    def _ordered_id_stmt(where_clauses):
        if is_static_slave(deck):
            return (
                select(Flashcard.id)
                .join(DeckCardLink, DeckCardLink.card_id == Flashcard.id)
                .where(DeckCardLink.deck_id == deck_id, *where_clauses)
                .order_by(func.coalesce(DeckCardLink.order_num, 2147483647).asc(), DeckCardLink.id.asc())
            )
        return (
            select(Flashcard.id)
            .where(build_deck_cards_where(deck), *where_clauses)
            .order_by(func.coalesce(Flashcard.order_num, 2147483647).asc(), Flashcard.id.asc())
        )

    # Phase 1: IDs only.  Scope/order/count/pagination and the distractor
    # universe are resolved from this lightweight list; back/others/formulas
    # are not read for cards outside the selected batch.
    all_card_ids = list((await db.execute(_ordered_id_stmt([]))).scalars().all())
    card_original_index_map = {card_id: idx + 1 for idx, card_id in enumerate(all_card_ids)}
    if sub_filter_clause is not None:
        filtered_card_ids = list((await db.execute(
            _ordered_id_stmt([sub_filter_clause])
        )).scalars().all())
    else:
        filtered_card_ids = list(all_card_ids)
    deck_cards = [SimpleNamespace(id=card_id) for card_id in filtered_card_ids]

    async def _fetch_card_rows(card_ids):
        """Fetch heavy columns only for selected IDs, preserving input order."""
        if not card_ids:
            return []
        rows = (await db.execute(
            select(*card_cols).where(Flashcard.id.in_(card_ids))
        )).all()
        rows_by_id = {row.id: row for row in rows}
        return [rows_by_id[card_id] for card_id in card_ids if card_id in rows_by_id]

    is_collaborator = False
    is_admin = False
    if user_id:
        auth_row = (await db.execute(select(
            select(DeckCollaborator.user_id).where(
                DeckCollaborator.deck_id == deck_id,
                DeckCollaborator.user_id == user_id,
            ).scalar_subquery().label("collaborator_id"),
            select(UserDB.role).where(UserDB.id == user_id).scalar_subquery().label("role"),
        ))).one()
        is_collaborator = auth_row.collaborator_id is not None
        is_admin = auth_row.role == "admin"

    if not deck.is_public and deck.creator_id != user_id and user_id != 1 and not is_collaborator and not is_admin:
        return JSONResponse(status_code=403, content={"error": "This is a private deck"})

    if lightweight:
        selected_light_ids = list(filtered_card_ids)
        if limit and limit > 0:
            start_offset = max(0, offset or 0)
            selected_light_ids = selected_light_ids[start_offset:start_offset + limit]
        source_cards = await _fetch_card_rows(selected_light_ids)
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
        user_settings_value = (await db.execute(
            select(UserDeckSettings.settings).where(
                UserDeckSettings.user_id == user_id,
                UserDeckSettings.deck_id == deck_id
            ).order_by(UserDeckSettings.id.desc()).limit(1)
        )).scalar_one_or_none()
        user_sett = SimpleNamespace(settings=user_settings_value) if user_settings_value is not None else None

        # XP/time stats are deferred — frontend uses Zustand store values
        # and refreshes them lazily from /api/v1/gamification/stats
        user_xp_stmt = select(UserGamification.xp).where(UserGamification.user_id == user_id)
        user_xp_res = await db.execute(user_xp_stmt)
        user_total_xp = user_xp_res.scalar() or 0

    source_cards = list(deck_cards)

    # 3. Fetch Mastery records and Practice stats in 1 indexed query
    mastery_records = {}
    practice_records = {}
    if user_id and source_cards:
        scope_cards_base = list(source_cards)
        card_ids_set = {c.id for c in source_cards}
        mastery_stmt = select(
            UserCardMastery.card_id,
            UserCardMastery.state,
            UserCardMastery.step,
            UserCardMastery.stability,
            UserCardMastery.difficulty,
            UserCardMastery.due,
            UserCardMastery.last_review,
            UserCardMastery.box_level,
            literal(0).label("lapses"),
            UserCardMastery.is_ignored,
            UserCardMastery.is_starred,
            UserCardMastery.consecutive_correct,
            UserCardMastery.last_answered,
        ).where(
            UserCardMastery.user_id == user_id,
            UserCardMastery.card_id.in_(card_ids_set)
        )
        mastery_res = await db.execute(mastery_stmt)
        mastery_records = {m.card_id: m for m in mastery_res.all()}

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
        return _prune_card_others(others_dict, needed_others_keys)

    # Generate lightweight distractor pool across entire deck if practice, hybrid, or requested.
    # Sampling is done on IDs; only the <=150 sampled rows load back/others.
    distractor_pool = []
    if is_practice or mode in ("mcq", "listening", "hybrid", "drill") or include_distractors:
        import random
        sample_ids = (
            random.sample(all_card_ids, min(len(all_card_ids), 150))
            if len(all_card_ids) > 150 else list(all_card_ids)
        )
        sampled_cands = []
        if sample_ids:
            sampled_rows = (await db.execute(select(
                Flashcard.id,
                Flashcard.content,
                literal(None).label("back") if skip_back_blob else Flashcard.back,
                Flashcard.others,
            ).where(Flashcard.id.in_(sample_ids)))).all()
            sampled_by_id = {row.id: row for row in sampled_rows}
            sampled_cands = [sampled_by_id[cid] for cid in sample_ids if cid in sampled_by_id]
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
        if len(source_cards) > 1 and len(all_card_ids) > 0 and source_cards[0].id == all_card_ids[0]:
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

    # Pinned-card view (?card=ID): return prev/target/next in deck order,
    # regardless of scope/due state or batch pagination, so a reload always
    # lands on the same card and prev/next navigation stays in deck order.
    pinned_card = None
    if card_id is not None:
        if card_id not in card_original_index_map:
            return JSONResponse(status_code=404, content={"error": "Card not found in deck"})
        pinned_idx = card_original_index_map[card_id] - 1
        window_ids = all_card_ids[max(0, pinned_idx - 1): pinned_idx + 2]
        source_cards = [SimpleNamespace(id=cid) for cid in window_ids]
        total_matching = len(all_card_ids)
        pinned_card = {
            "card_id": card_id,
            "prev_card_id": all_card_ids[pinned_idx - 1] if pinned_idx > 0 else None,
            "next_card_id": all_card_ids[pinned_idx + 1] if pinned_idx + 1 < len(all_card_ids) else None,
            "position": pinned_idx + 1,
            "total": len(all_card_ids),
        }
        limit = None

    # Apply batch slicing / pagination across all study and practice modes
    start_offset = max(0, offset or 0)
    if limit and limit > 0:
        source_cards = source_cards[start_offset : start_offset + limit]

    active_card_ids = [c.id for c in source_cards]
    source_cards = await _fetch_card_rows(active_card_ids)
    card_ans_stats = {}
    if active_card_ids and user_id:
        p_stats_stmt = select(
            UserPracticeStats.card_id,
            UserPracticeStats.practice_mode,
            UserPracticeStats.correct_count,
            UserPracticeStats.wrong_count,
            UserPracticeStats.last_practiced,
        ).where(
            UserPracticeStats.user_id == user_id,
            UserPracticeStats.card_id.in_(active_card_ids)
        )
        p_stats_res = await db.execute(p_stats_stmt)
        for ps in p_stats_res.all():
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
        "pinned_card": pinned_card,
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

    deck = (await db.execute(select(
        FlashcardDeck.id,
        FlashcardDeck.is_public,
        FlashcardDeck.creator_id,
        FlashcardDeck.practice_settings,
        FlashcardDeck.deck_type,
        FlashcardDeck.master_deck_id,
        FlashcardDeck.slave_filter_json,
    ).where(FlashcardDeck.id == deck_id))).one_or_none()
    if not deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})

    is_collaborator = False
    is_admin = False
    if user_id and (not deck.is_public or deck.creator_id != user_id):
        auth_row = (await db.execute(select(
            select(DeckCollaborator.user_id).where(
                DeckCollaborator.deck_id == deck_id,
                DeckCollaborator.user_id == user_id,
            ).scalar_subquery().label("collaborator_id"),
            select(UserDB.role).where(UserDB.id == user_id).scalar_subquery().label("role"),
        ))).one()
        is_collaborator = auth_row.collaborator_id is not None
        is_admin = auth_row.role == "admin"

    if not deck.is_public and deck.creator_id != user_id and user_id != 1 and not is_collaborator and not is_admin:
        return JSONResponse(status_code=403, content={"error": "This is a private deck"})

    content_version = await compute_deck_content_version(db, deck_id, deck)

    user_sett = None
    user_total_xp = 0
    mastery_map = {}
    if user_id:
        settings_xp_row = (await db.execute(select(
            select(UserDeckSettings.settings).where(
                UserDeckSettings.user_id == user_id,
                UserDeckSettings.deck_id == deck_id,
            ).order_by(UserDeckSettings.id.desc()).limit(1).scalar_subquery().label("settings"),
            select(UserGamification.xp).where(
                UserGamification.user_id == user_id
            ).scalar_subquery().label("xp"),
        ))).one()
        user_sett = (
            SimpleNamespace(settings=settings_xp_row.settings)
            if settings_xp_row.settings is not None else None
        )
        user_total_xp = settings_xp_row.xp or 0

        from app.modules.deck.services.deck_resolver import build_deck_cards_where
        deck_card_where = build_deck_cards_where(deck)
        m_rows = (await db.execute(
            select(
                UserCardMastery.card_id,
                UserCardMastery.state,
                UserCardMastery.stability,
                UserCardMastery.difficulty,
                UserCardMastery.due,
                UserCardMastery.last_review,
                UserCardMastery.box_level,
                UserCardMastery.is_ignored,
                UserCardMastery.is_starred,
                UserCardMastery.consecutive_correct,
                UserCardMastery.last_answered,
            ).join(Flashcard, UserCardMastery.card_id == Flashcard.id).where(
                UserCardMastery.user_id == user_id,
                deck_card_where
            )
        )).all()
        mastery_records = {m.card_id: m for m in m_rows}

        p_rows = (await db.execute(
            select(
                UserPracticeStats.card_id,
                UserPracticeStats.practice_mode,
                UserPracticeStats.correct_count,
                UserPracticeStats.wrong_count,
                UserPracticeStats.last_practiced,
            ).join(Flashcard, UserPracticeStats.card_id == Flashcard.id).where(
                UserPracticeStats.user_id == user_id,
                deck_card_where
            )
        )).all()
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
            ).join(DeckAttempt, UserAnswer.attempt_id == DeckAttempt.id)
            .join(Flashcard, UserAnswer.card_id == Flashcard.id)
            .where(
                DeckAttempt.user_id == user_id,
                DeckAttempt.deck_id == deck_id,
                deck_card_where,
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


