from fastapi import APIRouter, Request, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
import asyncio
import copy
import time
from app.core.db import get_db
from app.modules.auth.services.auth_service import AuthService
from app.modules.stats.services.analytics_service import AnalyticsService
from app.modules.deck.services.deck_service import DeckService
from app.modules.stats.interface import StatsInterface

router = APIRouter(tags=["Stats"])

# Short per-user cache: Home/Decks/Layout overlap on dashboard/data, and the
# payload aggregates many tables. 20s bounds staleness after mutations while
# collapsing duplicate aggregate work. Keyed by user so personalized data is
# never shared across users.
_DASHBOARD_CACHE: dict[tuple, tuple[float, dict]] = {}
_DASHBOARD_CACHE_TTL = 20.0
_DASHBOARD_CACHE_MAX = 256
_DASHBOARD_LOCKS: dict[tuple, asyncio.Lock] = {}

@router.get("/stats/detailed")
async def get_detailed_stats(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthorized")
    try:
        return await AnalyticsService.get_user_detailed_stats(db, user.id)
    except Exception as e:
        return {"error": str(e)}

@router.get("/stats/leaderboard")
async def get_leaderboard(request: Request, time_filter: str = "all_time", db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthorized")
    try:
        return await AnalyticsService.get_leaderboard(db, user.id, time_filter=time_filter)
    except Exception as e:
        return {"error": str(e)}

@router.get("/stats/daily-comparison")
async def get_daily_comparison(request: Request, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthorized")
    try:
        return await AnalyticsService.get_daily_comparison_stats(db, user.id)
    except Exception as e:
        return {"error": str(e)}

@router.get("/stats/daily-summary")
async def get_daily_summary(request: Request, tz_offset: int = 0, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthorized")
    try:
        return await AnalyticsService.get_daily_summary(db, user.id, tz_offset=tz_offset)
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))


def _slim_practice_settings(ps) -> dict:
    """Only the settings homepage/deck cards read.

    Full practice_settings carry column formulas, audio/AI config and mode
    tuning (tens of KB across all decks); shipping mcq/typing/listening
    tuning in every dashboard response made the payload and JSON encoding
    needlessly heavy. Deck detail/play endpoints still serve full settings.
    """
    if not isinstance(ps, dict) or not ps:
        return {}
    slim = {}
    for key in ("disabled_modes", "roadmap_active", "default_learning_mode", "default_mode", "active_mode"):
        if key in ps:
            slim[key] = ps[key]
    defaults = ps.get("study_defaults")
    if isinstance(defaults, dict):
        slim_defaults = {
            k: defaults[k]
            for k in ("learning_mode", "quiz_learning_mode")
            if k in defaults
        }
        if slim_defaults:
            slim["study_defaults"] = slim_defaults
    return slim


@router.get("/dashboard/data")
async def get_dashboard_data(request: Request, only_created: bool = False, db: AsyncSession = Depends(get_db)):
    user = await AuthService.get_current_user(request, db)
    if not user:
        raise HTTPException(status_code=401, detail="Unauthorized")
    tz_offset = request.query_params.get("tz_offset", 0)
    try:
        tz_offset = int(tz_offset)
    except (ValueError, TypeError):
        tz_offset = 0
    cache_key = (user.id, bool(only_created), tz_offset, getattr(user, "role", None))

    def _cached_payload():
        cached = _DASHBOARD_CACHE.get(cache_key)
        if cached and (time.monotonic() - cached[0]) < _DASHBOARD_CACHE_TTL:
            return copy.deepcopy(cached[1])
        return None

    payload = _cached_payload()
    if payload is not None:
        return payload

    # Singleflight: homepage mounts (Layout + Dashboard + Decks) and browser
    # retries can otherwise run this aggregate several times concurrently in
    # one worker, multiplying SQLite/CPU work exactly when it is slowest.
    lock = _DASHBOARD_LOCKS.setdefault(cache_key, asyncio.Lock())
    async with lock:
        payload = _cached_payload()
        if payload is not None:
            return payload
        payload = await _get_dashboard_data_uncached(user, only_created, tz_offset, db)
        if len(_DASHBOARD_CACHE) >= _DASHBOARD_CACHE_MAX:
            _DASHBOARD_CACHE.clear()
        _DASHBOARD_CACHE[cache_key] = (time.monotonic(), copy.deepcopy(payload))
        return payload


async def _get_dashboard_data_uncached(user, only_created: bool, tz_offset: int, db: AsyncSession):
    user_id_int = user.id

    from sqlalchemy import func, case, or_
    from sqlalchemy.orm import selectinload
    from app.modules.deck.models import FlashcardDeck, DeckAttempt, Flashcard, UserAnswer, DeckCollaborator, UserCardMastery, UserDeckSettings
    from app.modules.auth.models import User
    from app.modules.gamification.interface import GamificationInterface
    from app.modules.notification.interface import NotificationInterface
    from app.modules.deck.utils import check_has_practice_setup
    from app.modules.deck.services.deck_resolver import get_slave_progress_map, is_slave_deck

    async def _deck_card_counts(db_session, deck_ids):
        """One GROUP BY count for all decks (was a scalar subquery per deck)."""
        unique_ids = list(dict.fromkeys(deck_ids))
        if not unique_ids:
            return {}
        res = await db_session.execute(
            select(Flashcard.deck_id, func.count(Flashcard.id))
            .where(Flashcard.deck_id.in_(unique_ids))
            .group_by(Flashcard.deck_id)
        )
        return {deck_id: int(cnt or 0) for deck_id, cnt in res.all()}

    async def enrich_slave_and_hierarchy(decks_list, counts_map, mastery_map):
        slave_decks = [d for d in decks_list if is_slave_deck(d)]
        # Bulk: static links in one query, dynamic slaves grouped by
        # definition, and one mastery query for the union of card IDs.
        progress_map = await get_slave_progress_map(db, slave_decks, user_id_int)
        for deck_id, prog in progress_map.items():
            counts_map[deck_id] = prog["total"]
            mastery_map[deck_id] = {"learned": prog["learned"], "mastered": prog["mastered"]}

        all_ids = {d.id for d in decks_list}
        master_ids = {d.master_deck_id for d in slave_decks if d.master_deck_id}
        master_titles_map = {d.id: d.title for d in decks_list if d.id in master_ids}
        missing_masters = master_ids - set(master_titles_map.keys())
        if missing_masters:
            mt_res = await db.execute(select(FlashcardDeck.id, FlashcardDeck.title).where(FlashcardDeck.id.in_(missing_masters)))
            for mid, mtitle in mt_res.all():
                master_titles_map[mid] = mtitle

        slave_counts_map = {}
        if all_ids:
            sc_res = await db.execute(
                select(FlashcardDeck.master_deck_id, func.count(FlashcardDeck.id))
                .where(FlashcardDeck.master_deck_id.in_(all_ids), FlashcardDeck.deck_type == "slave")
                .group_by(FlashcardDeck.master_deck_id)
            )
            for mid, cnt in sc_res.all():
                slave_counts_map[mid] = int(cnt or 0)
        return master_titles_map, slave_counts_map

    # Query B: Created Decks (creator_id == user_id_int)
    query_b = select(FlashcardDeck).options(
        selectinload(FlashcardDeck.tags)
    )
    if user.role != "admin":
        query_b = query_b.where(FlashcardDeck.creator_id == user_id_int)

    # Query User's Mastery progress per deck in bulk
    query_mastery = select(
        Flashcard.deck_id,
        func.count(UserCardMastery.id).label("learned_count"),
        func.sum(case((UserCardMastery.box_level >= 4, 1), else_=0)).label("mastered_count")
    ).join(
        UserCardMastery, UserCardMastery.card_id == Flashcard.id
    ).where(
        UserCardMastery.user_id == user_id_int,
        or_(UserCardMastery.is_ignored == False, UserCardMastery.is_ignored.is_(None))
    ).group_by(Flashcard.deck_id)

    # Query User Deck Settings in bulk to check roadmap_active
    query_user_settings = select(
        UserDeckSettings.deck_id,
        UserDeckSettings.settings
    ).where(UserDeckSettings.user_id == user_id_int)

    if only_created:
        res_b = await db.execute(query_b)
        res_mastery = await db.execute(query_mastery)
        res_user_settings = await db.execute(query_user_settings)
        b_rows = res_b.scalars().all()
        creator_ids = {deck.creator_id for deck in b_rows if deck.creator_id}
        creator_map = {}
        if creator_ids:
            res_users = await db.execute(select(User.id, User.username).where(User.id.in_(creator_ids)))
            creator_map = {row[0]: row[1] for row in res_users.all()}
        mastery_map = {row[0]: {"learned": row[1] or 0, "mastered": row[2] or 0} for row in res_mastery.all()}
        user_settings_map = {row[0]: row[1] for row in res_user_settings.all() if row[1]}
        b_decks = list(b_rows)
        counts_map = await _deck_card_counts(db, [deck.id for deck in b_decks])
        master_titles_map, slave_counts_map = await enrich_slave_and_hierarchy(b_decks, counts_map, mastery_map)
        
        created_decks_data = []
        for q in b_rows:
            prog = mastery_map.get(q.id, {"learned": 0, "mastered": 0})
            total_cnt = counts_map.get(q.id, 0)
            learned_cnt = prog.get("learned", 0)
            mastered_cnt = prog.get("mastered", 0)
            pct = round((learned_cnt / total_cnt) * 100) if total_cnt > 0 else 0
            c_name = creator_map.get(q.creator_id, user.username if q.creator_id == user_id_int else ("Hệ thống" if not q.creator_id else f"user_{q.creator_id}"))
            
            custom_setting = user_settings_map.get(q.id)
            settings_data = custom_setting if (custom_setting and isinstance(custom_setting, dict)) else (q.practice_settings or {})
            pipeline = settings_data.get("pipeline", [])
            has_roadmap = bool(settings_data.get("roadmap_active", False) and isinstance(pipeline, list) and len(pipeline) > 0)

            has_practice = check_has_practice_setup(q.practice_settings)
            deck_dict = {
                "id": q.id,
                "title": q.title,
                "description": q.description,
                "cover_image": q.cover_image,
                "questions_count": total_cnt,
                "cards_count": total_cnt,
                "total_cards": total_cnt,
                "learned_cards": learned_cnt,
                "tags": [t.name for t in q.tags],
                "creator_id": q.creator_id,
                "creator_name": c_name,
                "is_creator": (q.creator_id == user_id_int or user.role == "admin" or getattr(user, "is_admin", False) or user_id_int == 1),
                "is_public": q.is_public,
                "practice_settings": _slim_practice_settings(q.practice_settings),
                "has_practice_setup": has_practice,
                "practice_disabled": not has_practice,
                "has_roadmap": has_roadmap,
                "learned_count": learned_cnt,
                "mastered_count": mastered_cnt,
                "progress_percent": pct,
                "last_studied_at": None,
                "deck_type": getattr(q, "deck_type", "standard") or "standard",
                "master_deck_id": getattr(q, "master_deck_id", None),
                "master_title": master_titles_map.get(q.master_deck_id) if getattr(q, "master_deck_id", None) else None,
                "slave_count": slave_counts_map.get(q.id, 0),
                "slave_mode": ("dynamic" if getattr(q, "slave_filter_json", None) else "static") if getattr(q, "deck_type", "") == "slave" else None,
                "slave_filter_json": getattr(q, "slave_filter_json", None),
            }
            created_decks_data.append(deck_dict)
        return {
            "created_decks": created_decks_data,
            "created_quizzes": created_decks_data
        }

    # Subquery for flashcard study timestamp from mastery
    subq_mastery = select(
        Flashcard.deck_id,
        func.max(func.coalesce(UserCardMastery.last_review, UserCardMastery.last_answered)).label("last_mastery_review")
    ).join(
        Flashcard, UserCardMastery.card_id == Flashcard.id
    ).where(
        UserCardMastery.user_id == user_id_int
    ).group_by(
        Flashcard.deck_id
    ).subquery()

    # Query A: My & Archived Decks
    subq = select(
        DeckAttempt.deck_id,
        func.max(case((DeckAttempt.is_archived == True, 1), else_=0)).label("is_archived"),
        func.max(func.coalesce(UserAnswer.created_at, DeckAttempt.started_at)).label("last_studied_at")
    ).outerjoin(
        UserAnswer, DeckAttempt.id == UserAnswer.attempt_id
    ).where(
        DeckAttempt.user_id == user_id_int
    ).group_by(
        DeckAttempt.deck_id
    ).subquery()

    collab_sub = select(DeckCollaborator.deck_id).where(DeckCollaborator.user_id == user_id_int)

    query_a = select(
        FlashcardDeck,
        subq.c.is_archived,
        subq.c.last_studied_at,
        subq_mastery.c.last_mastery_review
    ).outerjoin(
        subq, FlashcardDeck.id == subq.c.deck_id
    ).outerjoin(
        subq_mastery, FlashcardDeck.id == subq_mastery.c.deck_id
    ).options(
        selectinload(FlashcardDeck.tags)
    ).where(
        or_(
            subq.c.deck_id.is_not(None),
            subq_mastery.c.deck_id.is_not(None),
            FlashcardDeck.creator_id == user_id_int,
            FlashcardDeck.id.in_(collab_sub)
        )
    )

    # Query C: Discover Decks (exclude decks already in My Decks, Archive, or with study progress)
    attempted_sub = select(DeckAttempt.deck_id).where(DeckAttempt.user_id == user_id_int)
    mastered_sub = select(Flashcard.deck_id).join(
        UserCardMastery, UserCardMastery.card_id == Flashcard.id
    ).where(UserCardMastery.user_id == user_id_int).distinct()
    created_sub = select(FlashcardDeck.id).where(FlashcardDeck.creator_id == user_id_int)
    
    is_admin_user = bool(user.role == "admin" or getattr(user, "is_admin", False) or user_id_int == 1)

    query_c = select(FlashcardDeck).options(
        selectinload(FlashcardDeck.tags)
    ).where(
        FlashcardDeck.id.not_in(attempted_sub),
        FlashcardDeck.id.not_in(mastered_sub),
        FlashcardDeck.id.not_in(created_sub),
        or_(FlashcardDeck.is_public == True, is_admin_user)
    ).order_by(
        FlashcardDeck.created_at.desc()
    ).limit(30 if is_admin_user else 12)

    # Fetch all database queries safely and sequentially
    res_a = await db.execute(query_a)
    res_b = await db.execute(query_b)
    res_c = await db.execute(query_c)
    res_mastery = await db.execute(query_mastery)
    res_user_settings = await db.execute(query_user_settings)
    gamify_data = await GamificationInterface.get_user_stats(db, user_id_int, tz_offset=tz_offset)
    stats_summary = await StatsInterface.get_user_summary(db, user_id_int)
    notifications = await NotificationInterface.get_latest(db, user_id_int)
    unread_count = await NotificationInterface.get_unread_count(db, user_id_int)

    a_rows = res_a.all()
    b_rows = res_b.scalars().all()
    c_rows = res_c.scalars().all()

    creator_ids = set()
    for deck in [row[0] for row in a_rows] + list(b_rows) + list(c_rows):
        if deck and getattr(deck, 'creator_id', None):
            creator_ids.add(deck.creator_id)

    creator_map = {}
    if creator_ids:
        res_users = await db.execute(select(User.id, User.username).where(User.id.in_(creator_ids)))
        creator_map = {row[0]: row[1] for row in res_users.all()}

    mastery_map = {row[0]: {"learned": row[1] or 0, "mastered": row[2] or 0} for row in res_mastery.all()}
    user_settings_map = {row[0]: row[1] for row in res_user_settings.all() if row[1]}
    all_deck_objs = [row[0] for row in a_rows if row[0] is not None] + list(b_rows) + list(c_rows)
    counts_map = await _deck_card_counts(db, [deck.id for deck in all_deck_objs])
    master_titles_map, slave_counts_map = await enrich_slave_and_hierarchy(all_deck_objs, counts_map, mastery_map)

    def format_deck_item(q, count, last_studied=None):
        prog = mastery_map.get(q.id, {"learned": 0, "mastered": 0})
        total_cnt = counts_map.get(q.id, count or 0)
        learned_cnt = prog.get("learned", 0)
        mastered_cnt = prog.get("mastered", 0)
        pct = round((learned_cnt / total_cnt) * 100) if total_cnt > 0 else 0
        c_name = creator_map.get(q.creator_id, user.username if q.creator_id == user_id_int else ("Hệ thống" if not q.creator_id else f"user_{q.creator_id}"))

        custom_setting = user_settings_map.get(q.id)
        settings_data = custom_setting if (custom_setting and isinstance(custom_setting, dict)) else (q.practice_settings or {})
        pipeline = settings_data.get("pipeline", [])
        has_roadmap = bool(settings_data.get("roadmap_active", False) and isinstance(pipeline, list) and len(pipeline) > 0)

        has_practice = check_has_practice_setup(q.practice_settings)
        return {
            "id": q.id,
            "title": q.title,
            "description": q.description,
            "cover_image": q.cover_image,
            "questions_count": total_cnt,
            "cards_count": total_cnt,
            "total_cards": total_cnt,
            "learned_cards": learned_cnt,
            "tags": [t.name for t in q.tags],
            "creator_id": q.creator_id,
            "creator_name": c_name,
            "is_creator": (q.creator_id == user_id_int or user.role == "admin" or getattr(user, "is_admin", False) or user_id_int == 1),
            "is_public": q.is_public,
            "practice_settings": _slim_practice_settings(q.practice_settings),
            "has_practice_setup": has_practice,
            "practice_disabled": not has_practice,
            "has_roadmap": has_roadmap,
            "learned_count": learned_cnt,
            "mastered_count": mastered_cnt,
            "progress_percent": pct,
            "created_at": q.created_at.isoformat() if q.created_at else None,
            "last_studied_at": last_studied.isoformat() if last_studied else None,
            "deck_type": getattr(q, "deck_type", "standard") or "standard",
            "master_deck_id": getattr(q, "master_deck_id", None),
            "master_title": master_titles_map.get(q.master_deck_id) if getattr(q, "master_deck_id", None) else None,
            "slave_count": slave_counts_map.get(q.id, 0),
            "slave_mode": ("dynamic" if getattr(q, "slave_filter_json", None) else "static") if getattr(q, "deck_type", "") == "slave" else None,
            "slave_filter_json": getattr(q, "slave_filter_json", None),
        }

    my_decks_data = []
    archived_decks_data = []
    created_decks_data = []
    discover_decks_data = []

    collab_ids_res = await db.execute(select(DeckCollaborator.deck_id).where(DeckCollaborator.user_id == user_id_int))
    collab_deck_ids = {r[0] for r in collab_ids_res.all()}

    # Map Query A results
    for row in a_rows:
        q, is_archived, last_studied_at, last_mastery_review = row
        count = counts_map.get(q.id, 0)
        actual_last_studied = last_studied_at
        if last_mastery_review:
            if not actual_last_studied or last_mastery_review > actual_last_studied:
                actual_last_studied = last_mastery_review
        deck_dict = format_deck_item(q, count, actual_last_studied)
        has_only_progress_not_enrolled = (
            is_archived is None
            and last_mastery_review is not None
            and q.creator_id != user_id_int
            and q.id not in collab_deck_ids
        )
        if is_archived or has_only_progress_not_enrolled:
            archived_decks_data.append(deck_dict)
        else:
            my_decks_data.append(deck_dict)

    # Sort decks by most recently studied first, fallback to created_at desc
    def deck_recency_key(d):
        return (d.get("last_studied_at") or "", d.get("created_at") or "", d.get("id") or 0)

    my_decks_data.sort(key=deck_recency_key, reverse=True)
    archived_decks_data.sort(key=deck_recency_key, reverse=True)

    # Map Query B results
    for q in b_rows:
        created_decks_data.append(format_deck_item(q, counts_map.get(q.id, 0)))

    # Map Query C results
    for q in c_rows:
        discover_decks_data.append(format_deck_item(q, counts_map.get(q.id, 0)))

    return {
        "user": {
            "id": user.id,
            "username": user.username,
            "email": user.email,
            "role": user.role
        },
        "my_decks": my_decks_data,
        "my_quizzes": my_decks_data, # compatibility
        "archived_decks": archived_decks_data,
        "archived_quizzes": archived_decks_data, # compatibility
        "discover_decks": discover_decks_data,
        "discover_quizzes": discover_decks_data, # compatibility
        "created_decks": created_decks_data,
        "created_quizzes": created_decks_data, # compatibility
        "gamify": gamify_data,
        "stats_summary": stats_summary,
        "notifications": notifications,
        "unread_count": unread_count
    }
