from fastapi import APIRouter, UploadFile, File, Form, Depends, Request, BackgroundTasks, HTTPException
from typing import Optional
import logging

logger = logging.getLogger(__name__)
from fastapi.responses import RedirectResponse, JSONResponse, FileResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete, func, Integer, or_
from sqlalchemy.orm import selectinload
from app.core.db import get_db
from app.core.upload_limits import read_upload_limited, check_card_count
from app.modules.auth.services.auth_service import AuthService
from app.modules.deck.services.excel_service import ExcelDeckService
from app.modules.deck.services.deck_service import DeckService
from app.modules.deck.services.deck_resolver import build_deck_cards_where, is_slave_deck, is_static_slave
from app.modules.deck.services.deck_version import bump_deck_content_version
from app.modules.deck.routes.deck_schema import invalidate_sub_lesson_cache
from app.modules.deck.services.ai_service import ai_service
from app.modules.deck.schemas import (
    DeckSchema,
    CardSchema,
    CreateSlaveDeckRequest,
    LinkCardsRequest,
    MergeDecksToMasterRequest,
)
from app.modules.deck.models import UserDeckSettings, FlashcardDeck, DeckCardLink
from app.modules.deck.services.mcq_engine import MCQEngine
from app.modules.deck.services.typing_engine import TypingEngine
import json
import re
import os
import asyncio
from datetime import datetime, timezone, date, timedelta

router = APIRouter(tags=["Deck"])

from app.modules.deck.services.fsrs_service import build_fsrs_card


@router.get("/template/download")
async def download_template():
    import os
    import asyncio
    path = "app/static/Vocaburn_Template.xlsx"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    from app.modules.deck.services.excel_service import ExcelDeckService
    await asyncio.to_thread(ExcelDeckService.generate_template_excel, output_path=path)
    if os.path.exists(path):
        return FileResponse(path, filename="Vocaburn_Template.xlsx", media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    return JSONResponse(status_code=404, content={"error": "Template not found"})

@router.post("/preview")
async def preview_deck(file: UploadFile = File(...)):
    try:
        import asyncio
        content = await read_upload_limited(file)
        metadata, cards = await asyncio.to_thread(ExcelDeckService.parse_deck_excel, content)
        check_card_count(cards)
        return {
            "metadata": metadata,
            "questions": cards, # keep questions key for frontend compatibility
            "cards": cards,
            "count": len(cards)
        }
    except HTTPException:
        raise
    except Exception as e:
        return JSONResponse(status_code=400, content={"error": str(e)})

@router.post("/upload")
async def upload_deck(request: Request, file: UploadFile = File(...), metadata_override: Optional[str] = Form(None), db: AsyncSession = Depends(get_db)):
    try:
        import asyncio
        content = await read_upload_limited(file)
        logger.info(f"Starting ingestion for {file.filename} ({len(content)} bytes)")
        
        # Run synchronous parsing in a thread to avoid blocking the event loop
        file_metadata, cards = await asyncio.to_thread(ExcelDeckService.parse_deck_excel, content)
        check_card_count(cards)
        
        # Apply overrides if provided
        metadata = file_metadata
        if metadata_override:
            try:
                overrides = json.loads(metadata_override)
                metadata.update(overrides)
                logger.info(f"Applied metadata overrides: {overrides}")
            except Exception as e:
                logger.error(f"Failed to parse metadata overrides: {e}")
        
        if not cards:
            logger.warning("No valid cards extracted from file.")
            return JSONResponse(status_code=400, content={"error": "No valid flashcards found in Excel file."})

        # Use category from metadata
        category_name = metadata.get("category", "General")
        from app.modules.deck.models import Category
        result = await db.execute(select(Category).filter(Category.name == category_name))
        db_cat = result.scalar_one_or_none()
        if not db_cat:
            db_cat = Category(name=category_name, description=f"Imported from {file.filename}")
            db.add(db_cat)
            await db.commit()
            await db.refresh(db_cat)

        # Create deck using Info sheet metadata
        user_id = AuthService.get_user_id(request)
        deck_data = DeckSchema(
            title=metadata.get("title", f"Import: {file.filename.split('.')[0]}"),
            description=metadata.get("description", f"Batch import with {len(cards)} cards."),
            category_id=db_cat.id,
            creator_id=user_id,
            is_active=True
        )
        db_deck = await DeckService.create_deck(db, deck_data)
        
        # Save practice settings if defined in metadata
        if "practice_settings" in metadata:
            db_deck.practice_settings = metadata["practice_settings"]
            await db.flush()
        
        logger.info(f"Deck created ID={db_deck.id}. Adding {len(cards)} cards...")
        
        card_schemas = []
        for c in cards:
            card_schemas.append(CardSchema(
                content=c["content"],
                front_audio_content=c.get("front_audio_content"),
                back_audio_content=c.get("back_audio_content"),
                front_audio_url=c.get("front_audio_url"),
                back_audio_url=c.get("back_audio_url"),
                front_img=c.get("front_img"),
                back_img=c.get("back_img"),
                question_type=c.get("question_type", "flashcard"),
                explanation=c["explanation"],
                others=c.get("others")
            ))
        await DeckService.bulk_add_cards(db, db_deck.id, card_schemas)
            
        # Add tags if present
        if metadata.get("tags"):
            await DeckService.set_deck_tags(db, db_deck.id, metadata["tags"])

        # Auto-enroll the creator so it shows in "My Collection" and "Creator Studio"
        from app.modules.deck.models import DeckAttempt
        user_id = AuthService.get_user_id(request)
        attempt = DeckAttempt(
            user_id=user_id,
            deck_id=db_deck.id,
            mode="sequential",
            score=0,
            total_cards=0,
            is_archived=False
        )
        db.add(attempt)
        await db.commit()
            
        logger.info(f"Ingestion successful for {file.filename}")
        return {
            "status": "ok",
            "message": "Deck import successfully stabilized.",
            "id": db_deck.id,
            "deck_id": db_deck.id,
            "title": db_deck.title,
            "cards_count": len(cards)
        }
        
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        err_trace = traceback.format_exc()
        print(f"CRITICAL: Upload Error: {err_trace}")
        return JSONResponse(status_code=500, content={"error": f"Internal matrix error: {str(e)}"})

@router.post("/import-text")
async def import_text(request: Request, data: dict, db: AsyncSession = Depends(get_db)):
    try:
        user_id = AuthService.get_user_id(request)
        
        title = data.get("title", "Quick Text Import")
        description = data.get("description", "Imported via copy-paste.")
        category_name = data.get("category", "General")
        tags = data.get("tags", [])
        cards = data.get("cards", [])
        
        if not cards:
            return JSONResponse(status_code=400, content={"error": "No valid cards provided."})
            
        # Get or create category
        from app.modules.deck.models import Category
        result = await db.execute(select(Category).filter(Category.name == category_name))
        db_cat = result.scalar_one_or_none()
        if not db_cat:
            db_cat = Category(name=category_name, description="Created during quick import")
            db.add(db_cat)
            await db.commit()
            await db.refresh(db_cat)
            
        deck_data = DeckSchema(
            title=title,
            description=description,
            category_id=db_cat.id,
            creator_id=user_id,
            is_active=True
        )
        db_deck = await DeckService.create_deck(db, deck_data)
        
        card_schemas = []
        for c in cards:
            card_schemas.append(CardSchema(
                content=c.get("content", "").strip(),
                front_audio_content=c.get("front_audio_content"),
                back_audio_content=c.get("back_audio_content"),
                front_audio_url=c.get("front_audio_url"),
                back_audio_url=c.get("back_audio_url"),
                front_img=c.get("front_img"),
                back_img=c.get("back_img"),
                question_type="flashcard",
                explanation=c.get("explanation", "").strip(),
                others=c.get("others", {})
            ))
        await DeckService.bulk_add_cards(db, db_deck.id, card_schemas)
        
        if tags:
            await DeckService.set_deck_tags(db, db_deck.id, tags)
            
        # Auto-enroll the creator
        from app.modules.deck.models import DeckAttempt
        attempt = DeckAttempt(
            user_id=user_id,
            deck_id=db_deck.id,
            mode="sequential",
            score=0,
            total_cards=0,
            is_archived=False
        )
        db.add(attempt)
        await db.commit()
        
        return {"status": "ok", "message": "Deck import successfully stabilized."}
    except HTTPException:
        raise
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.post("/create")
async def create_deck_endpoint(request: Request, data: dict, db: AsyncSession = Depends(get_db)):
    try:
        user_id = AuthService.get_user_id(request)
        title = (data.get("title") or "").strip()
        description = (data.get("description") or "").strip()
        from .media_resolver import unresolve_central_url
        raw_cover = data.get("cover_image")
        cover_image = unresolve_central_url(str(raw_cover).strip()) if (raw_cover and str(raw_cover).strip()) else None
        is_public = bool(data.get("is_public", True))
        
        if not title:
            return JSONResponse(status_code=400, content={"error": "Deck title cannot be empty"})
            
        # Get or create General category
        from app.modules.deck.models import Category
        result = await db.execute(select(Category).filter(Category.name == "General"))
        db_cat = result.scalar_one_or_none()
        if not db_cat:
            db_cat = Category(name="General", description="Default category for manual creations")
            db.add(db_cat)
            await db.commit()
            await db.refresh(db_cat)
            
        deck_data = DeckSchema(
            title=title,
            description=description,
            category_id=db_cat.id,
            creator_id=user_id,
            cover_image=cover_image,
            is_active=True,
            is_public=is_public
        )
        db_deck = await DeckService.create_deck(db, deck_data)
        
        # Auto-enroll the creator
        from app.modules.deck.models import DeckAttempt
        attempt = DeckAttempt(
            user_id=user_id,
            deck_id=db_deck.id,
            mode="sequential",
            score=0,
            total_cards=0,
            is_archived=False
        )
        db.add(attempt)
        await db.commit()
        
        return {"status": "ok", "id": db_deck.id}
    except HTTPException:
        raise
    except Exception as e:
        return JSONResponse(status_code=500, content={"error": str(e)})

@router.post("/validate")
async def validate_deck(file: UploadFile = File(...)):
    try:
        content = await read_upload_limited(file)
        metadata, cards = await asyncio.to_thread(ExcelDeckService.parse_deck_excel, content)
        check_card_count(cards)
        return {
            "metadata": metadata,
            "questions_count": len(cards), # keep for frontend
            "cards_count": len(cards),
            "sample": cards[:5]
        }
    except HTTPException:
        raise
    except Exception as e:
        import traceback
        error_details = traceback.format_exc()
        print(f"Validation Error: {error_details}")
        return JSONResponse(
            status_code=500,
            content={"error": str(e), "details": error_details}
        )

@router.get("/{deck_id}/questions")
@router.get("/{deck_id}/flashcards")
@router.get("/{deck_id}/cards")
async def get_deck_cards(deck_id: int, request: Request, page: int = 1, size: int = 50, limit: Optional[int] = None, search: str = "", db: AsyncSession = Depends(get_db)):
    if limit is not None:
        size = limit
    page = max(1, int(page or 1))
    size = min(200, max(1, int(size or 50)))
    from app.modules.deck.models import Flashcard
    from sqlalchemy import or_, and_, func, cast, String
    from app.modules.deck.services.deck_resolver import _json_path
    
    sort_by = request.query_params.get("sort", "id_asc")
    filter_type = request.query_params.get("filter", "all")
    filter_col = request.query_params.get("filter_col", "")
    
    search_col = request.query_params.get("search_col", "all")
    
    deck_obj = await db.get(FlashcardDeck, deck_id)
    if not deck_obj:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})

    base_where = build_deck_cards_where(deck_obj)
    filters = [base_where]

    def _others_expr(key):
        return cast(func.json_extract(Flashcard.others, _json_path(key)), String)

    if search:
        pattern = "%" + search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        if search_col == "front":
            filters.append(Flashcard.content.ilike(pattern, escape="\\"))
        elif search_col == "back":
            filters.append(Flashcard.back.ilike(pattern, escape="\\"))
        elif search_col == "all":
            # Search front/back plus the deck's known `others` columns via
            # json_extract, instead of casting the whole JSON blob to text
            # (full scan + huge string per row). Unknown ad-hoc keys are no
            # longer matched by "all"; searching a named column still works.
            ps = deck_obj.practice_settings if isinstance(deck_obj.practice_settings, dict) else {}
            known_keys: list[str] = []
            for src in (
                ps.get("custom_columns"),
                ps.get("category_columns"),
                ps.get("insight_columns"),
                ps.get("insights_columns"),
                (ps.get("sub_lesson_grouping") or {}).get("category_columns") if isinstance(ps.get("sub_lesson_grouping"), dict) else None,
            ):
                if isinstance(src, list):
                    known_keys.extend(str(k) for k in src if k)
                elif isinstance(src, str) and src:
                    known_keys.append(src)
            if isinstance(ps.get("sub_lesson_grouping"), dict) and ps["sub_lesson_grouping"].get("column"):
                known_keys.append(str(ps["sub_lesson_grouping"]["column"]))
            known_keys = list(dict.fromkeys(known_keys))[:64]
            filters.append(or_(
                Flashcard.content.ilike(pattern, escape="\\"),
                Flashcard.back.ilike(pattern, escape="\\"),
                *[_others_expr(k).ilike(pattern, escape="\\") for k in known_keys],
            ))
        else:
            if search_col in ("front_audio_content", "back_audio_content", "front_audio_url", "back_audio_url", "front_img", "back_img"):
                col_attr = getattr(Flashcard, search_col, None)
                if col_attr is not None:
                    filters.append(col_attr.ilike(pattern, escape="\\"))
            else:
                filters.append(_others_expr(search_col).ilike(pattern, escape="\\"))

    dup_sub = None
    if filter_type == "duplicate":
        dup_sub = select(Flashcard.content).where(base_where).group_by(Flashcard.content).having(func.count(Flashcard.id) > 1).subquery()
    elif filter_type == "missing_column" and filter_col:
        if filter_col == "front":
            filters.append(or_(Flashcard.content == None, Flashcard.content == ""))
        elif filter_col == "back":
            filters.append(or_(Flashcard.back == None, Flashcard.back == ""))
        elif filter_col in ("front_audio_content", "back_audio_content", "front_audio_url", "back_audio_url", "front_img", "back_img"):
            col_attr = getattr(Flashcard, filter_col, None)
            if col_attr is not None:
                filters.append(or_(col_attr == None, col_attr == ""))
        else:
            expr = _others_expr(filter_col)
            filters.append(or_(expr == None, func.trim(expr) == ""))

    sub_col = request.query_params.get("sub_col")
    sub_val = request.query_params.get("sub_val")
    if sub_col and sub_val is not None:
        expr = _others_expr(sub_col)
        if sub_val == "__empty__":
            filters.append(or_(expr == None, func.trim(expr) == ""))
        else:
            filters.append(expr == sub_val)

    # Count directly over the same filters (no subquery wrapping the full
    # ordered/projected query).
    count_query = select(func.count(Flashcard.id)).where(*filters)
    if dup_sub is not None:
        count_query = count_query.join(dup_sub, Flashcard.content == dup_sub.c.content)
    total = (await db.execute(count_query)).scalar() or 0

    # Paginated results with column projection (no ORM hydration).
    query = select(
        Flashcard.id, Flashcard.content, Flashcard.back,
        Flashcard.front_audio_content, Flashcard.back_audio_content,
        Flashcard.front_audio_url, Flashcard.back_audio_url,
        Flashcard.front_img, Flashcard.back_img, Flashcard.others,
    ).where(*filters)
    if dup_sub is not None:
        query = query.join(dup_sub, Flashcard.content == dup_sub.c.content)
    if sort_by == "az":
        query = query.order_by(Flashcard.content.asc())
    elif sort_by == "za":
        query = query.order_by(Flashcard.content.desc())
    elif sort_by == "id_desc":
        query = query.order_by(Flashcard.id.desc())
    else:
        query = query.order_by(func.coalesce(Flashcard.order_num, 2147483647).asc(), Flashcard.id.asc())
    query = query.offset((page - 1) * size).limit(size)
    cs = (await db.execute(query)).all()
    
    # Fetch stats and mastery for these cards, scoped to the current user
    # (previously stats aggregated every user's answers).
    from app.modules.deck.models import UserAnswer, UserCardMastery, DeckAttempt
    user_id = AuthService.get_user_id(request)
    c_ids = [c.id for c in cs]
    stats_map = {}
    mastery_map = {}
    if c_ids and user_id:
        stats_query = select(
            UserAnswer.card_id,
            func.count(UserAnswer.id).label("total"),
            func.coalesce(func.sum(func.cast(UserAnswer.is_correct, Integer)), 0).label("correct")
        ).join(DeckAttempt, UserAnswer.attempt_id == DeckAttempt.id).where(
            DeckAttempt.user_id == user_id,
            UserAnswer.card_id.in_(c_ids),
        ).group_by(UserAnswer.card_id)
        stats_res = await db.execute(stats_query)
        stats_map = {r.card_id: {"total": r.total, "correct": r.correct, "wrong": r.total - r.correct} for r in stats_res}

        mastery_res = await db.execute(
            select(UserCardMastery.card_id, UserCardMastery.is_ignored).where(
                UserCardMastery.user_id == user_id,
                UserCardMastery.card_id.in_(c_ids),
            )
        )
        mastery_map = {row.card_id: row.is_ignored for row in mastery_res.all()}
    
    from .media_resolver import get_sso_server_url, resolve_card_dict
    sso_url = await get_sso_server_url(db)
    
    questions_list = []
    for i, c in enumerate(cs):
        q_dict = {
            "id": c.id,
            "orig_index": (page - 1) * size + i + 1,
            "content": c.content,
            "front": c.content,
            "back": c.back,
            "explanation": c.back,
            "front_audio_content": c.front_audio_content,
            "back_audio_content": c.back_audio_content,
            "front_audio_url": c.front_audio_url,
            "audio": c.front_audio_url,
            "back_audio_url": c.back_audio_url,
            "front_img": c.front_img,
            "back_img": c.back_img,
            "others": c.others or {},
            "points": 1,
            "stats": stats_map.get(c.id, {"total": 0, "correct": 0, "wrong": 0}),
            "is_ignored": mastery_map.get(c.id, False),
            "options": []
        }
        resolve_card_dict(q_dict, sso_url)
        questions_list.append(q_dict)

    return {
        "questions": questions_list,
        "total": total,
        "page": page,
        "size": size
    }

@router.post("/{deck_id}/enroll")
async def enroll_deck(request: Request, deck_id: int, db: AsyncSession = Depends(get_db)):
    from app.modules.deck.models import DeckAttempt
    user_id = AuthService.get_user_id(request)
    
    # Check if already enrolled
    result = await db.execute(
        select(DeckAttempt).where(DeckAttempt.user_id == user_id, DeckAttempt.deck_id == deck_id)
    )
    existing_attempts = result.scalars().all()
    
    if not existing_attempts:
        attempt = DeckAttempt(
            user_id=user_id,
            deck_id=deck_id,
            mode="sequential",
            score=0,
            total_cards=0,
            is_archived=False
        )
        db.add(attempt)
    else:
        for att in existing_attempts:
            att.is_archived = False
    
    await db.commit()
    return {"status": "ok"}

@router.post("/{deck_id}/archive")
async def archive_deck(request: Request, deck_id: int, db: AsyncSession = Depends(get_db)):
    from app.modules.deck.models import DeckAttempt, Flashcard, FlashcardDeck, DeckCollaborator, UserCardMastery, UserAnswer
    user_id = AuthService.get_user_id(request)
    result = await db.execute(select(DeckAttempt).where(DeckAttempt.user_id == user_id, DeckAttempt.deck_id == deck_id))
    attempts = result.scalars().all()

    # Check if user has any real study progress on this deck
    deck_for_archive = await db.get(FlashcardDeck, deck_id)
    card_id_subq = (
        select(Flashcard.id).where(build_deck_cards_where(deck_for_archive))
        if deck_for_archive
        else select(Flashcard.id).where(Flashcard.deck_id == deck_id)
    )
    has_mastery = (await db.execute(
        select(UserCardMastery.id).where(
            UserCardMastery.user_id == user_id,
            UserCardMastery.card_id.in_(card_id_subq)
        ).limit(1)
    )).first() is not None
    has_answers = False
    if attempts and not has_mastery:
        has_answers = (await db.execute(
            select(UserAnswer.id).where(
                UserAnswer.attempt_id.in_([a.id for a in attempts])
            ).limit(1)
        )).first() is not None

    deck_row = (await db.execute(select(FlashcardDeck.creator_id).where(FlashcardDeck.id == deck_id))).first()
    is_creator = bool(deck_row and deck_row[0] == user_id)
    is_collab = (await db.execute(
        select(DeckCollaborator.deck_id).where(DeckCollaborator.deck_id == deck_id, DeckCollaborator.user_id == user_id).limit(1)
    )).first() is not None

    has_progress = has_mastery or has_answers

    if attempts:
        new_status = not attempts[0].is_archived
        if new_status and not has_progress and not is_creator and not is_collab:
            # Unstudied Discover deck removed from My Decks -> clean up empty attempt so it returns to Discover
            await db.execute(delete(DeckAttempt).where(DeckAttempt.user_id == user_id, DeckAttempt.deck_id == deck_id))
            await db.commit()
            return {"status": "ok", "archived": False, "moved_to": "discover"}
        for attempt in attempts:
            attempt.is_archived = new_status
        await db.commit()
        return {"status": "ok", "archived": new_status, "moved_to": "archive" if new_status else "my"}
    else:
        # No DeckAttempt yet (e.g., deck has mastery progress without an attempt -> archive it, or restore it)
        att = DeckAttempt(user_id=user_id, deck_id=deck_id, is_archived=True, mode="sequential")
        db.add(att)
        await db.commit()
        return {"status": "ok", "archived": True, "moved_to": "archive"}

@router.delete("/{deck_id}")
async def delete_deck(request: Request, deck_id: int, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.interface import DeckInterface
    has_permission = await DeckInterface.check_user_deck_permission(db, deck_id, user_id, allow_collaborator=False)
    if not has_permission:
        return JSONResponse(status_code=403, content={"error": "Only deck creator or admin can delete this deck"})

    from app.modules.deck.models import (
        FlashcardDeck, Flashcard, DeckAttempt, 
        UserDeckGoal, UserDailyProgress,
        UserDeckSettings, DeckCollaborator, UserCardMastery, UserPracticeStats,
        UserCardNote, UserAnswer, CardContribution, ContributionLike,
        FolderDeck, DeckTag, RoadmapPipelineHistory, DeckSession
    )
    
    target_deck = await db.get(FlashcardDeck, deck_id)
    if not target_deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})

    # If deleting a Slave deck, only delete its link rows & deck-level metadata (preserve Master cards & FSRS)
    if is_slave_deck(target_deck):
        await db.execute(delete(DeckCardLink).where(DeckCardLink.deck_id == deck_id))
    else:
        # 1. Get all card IDs belonging to this deck
        card_ids_res = await db.execute(select(Flashcard.id).where(Flashcard.deck_id == deck_id))
        card_ids = [r[0] for r in card_ids_res.all()]
        
        if card_ids:
            # Remove any DeckCardLink references pointing to these cards
            await db.execute(delete(DeckCardLink).where(DeckCardLink.card_id.in_(card_ids)))

            # Delete contributions and likes referencing flashcards
            contrib_ids_res = await db.execute(select(CardContribution.id).where(CardContribution.card_id.in_(card_ids)))
            contrib_ids = [r[0] for r in contrib_ids_res.all()]
            if contrib_ids:
                await db.execute(delete(ContributionLike).where(ContributionLike.contribution_id.in_(contrib_ids)))
                await db.execute(delete(CardContribution).where(CardContribution.card_id.in_(card_ids)))

            # Delete child records referencing flashcards
            await db.execute(delete(UserCardMastery).where(UserCardMastery.card_id.in_(card_ids)))
            await db.execute(delete(UserPracticeStats).where(UserPracticeStats.card_id.in_(card_ids)))
            await db.execute(delete(UserCardNote).where(UserCardNote.card_id.in_(card_ids)))
            await db.execute(delete(UserAnswer).where(UserAnswer.card_id.in_(card_ids)))
            
            # Delete flashcards
            await db.execute(delete(Flashcard).where(Flashcard.id.in_(card_ids)))

        # Detach any slave decks pointing to this master
        child_slaves_res = await db.execute(select(FlashcardDeck).where(FlashcardDeck.master_deck_id == deck_id))
        for child_slave in child_slaves_res.scalars().all():
            child_slave.master_deck_id = None
            child_slave.deck_type = "standard"
        
    # 2. Delete goal progress before deleting goals
    goal_ids_res = await db.execute(select(UserDeckGoal.id).where(UserDeckGoal.deck_id == deck_id))
    goal_ids = [r[0] for r in goal_ids_res.all()]
    if goal_ids:
        await db.execute(delete(UserDailyProgress).where(UserDailyProgress.goal_id.in_(goal_ids)))
        await db.execute(delete(UserDeckGoal).where(UserDeckGoal.id.in_(goal_ids)))

    # 3. Delete answers and attempts
    attempt_ids_res = await db.execute(select(DeckAttempt.id).where(DeckAttempt.deck_id == deck_id))
    attempt_ids = [r[0] for r in attempt_ids_res.all()]
    if attempt_ids:
        await db.execute(delete(UserAnswer).where(UserAnswer.attempt_id.in_(attempt_ids)))
        await db.execute(delete(DeckAttempt).where(DeckAttempt.id.in_(attempt_ids)))

    # 4. Delete other deck references
    await db.execute(delete(UserDeckSettings).where(UserDeckSettings.deck_id == deck_id))
    await db.execute(delete(DeckCollaborator).where(DeckCollaborator.deck_id == deck_id))
    await db.execute(delete(FolderDeck).where(FolderDeck.deck_id == deck_id))
    await db.execute(delete(DeckTag).where(DeckTag.deck_id == deck_id))
    await db.execute(delete(RoadmapPipelineHistory).where(RoadmapPipelineHistory.deck_id == deck_id))
    await db.execute(delete(DeckSession).where(DeckSession.deck_id == deck_id))
    
    # 6. Delete the deck
    await db.execute(delete(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    await db.commit()
    return {"status": "ok"}

@router.patch("/{deck_id}")
async def update_deck(request: Request, deck_id: int, data: dict, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.models import FlashcardDeck, DeckCollaborator
    
    result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = result.scalar_one_or_none()
    if not deck: return JSONResponse(status_code=404, content={"error": "Deck not found"})
    
    # Permission Check: Creator, Admin, or Collaborator
    from app.modules.auth.models import User as UserDB
    user_res = await db.execute(select(UserDB).where(UserDB.id == user_id))
    user_obj = user_res.scalar_one_or_none()
    is_admin = user_obj and (user_obj.role == "admin" or getattr(user_obj, "is_admin", False))
    
    if deck.creator_id != user_id and user_id != 1 and not is_admin:
        collab_res = await db.execute(select(DeckCollaborator).where(DeckCollaborator.deck_id == deck_id, DeckCollaborator.user_id == user_id))
        if not collab_res.scalar():
            return JSONResponse(status_code=403, content={"error": "Permission denied"})
    
    if "title" in data: deck.title = data["title"]
    if "description" in data: deck.description = data["description"]
    if "category_id" in data: deck.category_id = data["category_id"]
    if "instruction" in data: deck.instruction = data["instruction"]
    if "is_public" in data: deck.is_public = data["is_public"]
    if "slave_filter_json" in data and getattr(deck, "deck_type", None) == "slave":
        from sqlalchemy.orm.attributes import flag_modified
        deck.slave_filter_json = data["slave_filter_json"]
        flag_modified(deck, "slave_filter_json")
    if data.get("detach_from_master") and getattr(deck, "deck_type", None) == "slave":
        deck.master_deck_id = None
        deck.deck_type = "standard"
        deck.slave_filter_json = None
    if "cover_image" in data:
        from .media_resolver import unresolve_central_url
        deck.cover_image = unresolve_central_url(str(data["cover_image"]).strip()) if data["cover_image"] else None
    
    if "tags" in data:
        await DeckService.set_deck_tags(db, deck_id, data["tags"])
    
    if "study_defaults" in data or "practice_settings" in data:
        from sqlalchemy.orm.attributes import flag_modified
        merged = dict(deck.practice_settings) if isinstance(deck.practice_settings, dict) else {}
        if "practice_settings" in data and isinstance(data["practice_settings"], dict):
            merged.update(data["practice_settings"])
        if "study_defaults" in data and isinstance(data["study_defaults"], dict):
            existing_sd = dict(merged.get("study_defaults", {})) if isinstance(merged.get("study_defaults"), dict) else {}
            existing_sd.update(data["study_defaults"])
            merged["study_defaults"] = existing_sd
        deck.practice_settings = merged
        flag_modified(deck, "practice_settings")
        
        # When creator updates deck study defaults, clear any conflicting overrides in their UserDeckSettings
        from app.modules.deck.models import UserDeckSettings
        from app.modules.deck.utils import STUDY_SETTINGS_KEYS
        user_sett_res = await db.execute(
            select(UserDeckSettings).where(
                UserDeckSettings.user_id == user_id,
                UserDeckSettings.deck_id == deck_id
            )
        )
        creator_user_sett = user_sett_res.scalar_one_or_none()
        if creator_user_sett and isinstance(creator_user_sett.settings, dict):
            modified_user_sett = False
            for k in STUDY_SETTINGS_KEYS:
                if k in creator_user_sett.settings:
                    creator_user_sett.settings.pop(k, None)
                    modified_user_sett = True
            if "study_settings" in creator_user_sett.settings and isinstance(creator_user_sett.settings["study_settings"], dict):
                for k in STUDY_SETTINGS_KEYS:
                    if k in creator_user_sett.settings["study_settings"]:
                        creator_user_sett.settings["study_settings"].pop(k, None)
                        modified_user_sett = True
            if modified_user_sett:
                flag_modified(creator_user_sett, "settings")
    
    await bump_deck_content_version(db, deck)
    invalidate_sub_lesson_cache(deck_id)
    await db.commit()
    return {"status": "ok"}

# --- Collaborator Endpoints ---

@router.get("/users/search")
async def search_users(q: str, db: AsyncSession = Depends(get_db)):
    from app.modules.auth.models import User
    result = await db.execute(
        select(User).filter(or_(User.username.ilike(f"%{q}%"), User.full_name.ilike(f"%{q}%"))).limit(10)
    )
    users = result.scalars().all()
    return [{"id": u.id, "username": u.username, "full_name": u.full_name} for u in users]

@router.get("/{deck_id}/collaborators")
async def get_collaborators(deck_id: int, db: AsyncSession = Depends(get_db)):
    from app.modules.deck.models import DeckCollaborator
    from app.modules.auth.models import User
    result = await db.execute(
        select(User).join(DeckCollaborator).where(DeckCollaborator.deck_id == deck_id)
    )
    collabs = result.scalars().all()
    return [{"id": u.id, "username": u.username, "full_name": u.full_name} for u in collabs]

@router.post("/{deck_id}/collaborators")
async def add_collaborator(request: Request, deck_id: int, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    
    try:
        data = await request.json()
    except Exception:
        data = {}
        
    target_user_id = data.get("user_id")
    
    from app.modules.deck.models import FlashcardDeck, DeckCollaborator
    from app.modules.auth.models import User as UserDB
    deck_res = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = deck_res.scalar_one_or_none()
    
    user_res = await db.execute(select(UserDB).where(UserDB.id == user_id))
    user_obj = user_res.scalar_one_or_none()
    is_admin = user_obj and (user_obj.role == "admin" or getattr(user_obj, "is_admin", False))
    
    if not deck or (deck.creator_id != user_id and user_id != 1 and not is_admin):
        return JSONResponse(status_code=403, content={"error": "Only creator or admin can add collaborators"})
        
    existing = await db.execute(select(DeckCollaborator).where(DeckCollaborator.deck_id == deck_id, DeckCollaborator.user_id == target_user_id))
    if existing.scalar():
        return {"status": "ok", "message": "Already a collaborator"}
        
    new_collab = DeckCollaborator(deck_id=deck_id, user_id=target_user_id)
    db.add(new_collab)
    await db.commit()
    return {"status": "ok"}

@router.delete("/{deck_id}/collaborators/{collab_user_id}")
async def remove_collaborator(request: Request, deck_id: int, collab_user_id: int, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    
    from app.modules.deck.models import FlashcardDeck, DeckCollaborator
    from app.modules.auth.models import User as UserDB
    deck_res = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = deck_res.scalar_one_or_none()
    
    user_res = await db.execute(select(UserDB).where(UserDB.id == user_id))
    user_obj = user_res.scalar_one_or_none()
    is_admin = user_obj and (user_obj.role == "admin" or getattr(user_obj, "is_admin", False))
    
    if not deck or (deck.creator_id != user_id and user_id != 1 and not is_admin):
        return JSONResponse(status_code=403, content={"error": "Only creator or admin can remove collaborators"})
        
    await db.execute(delete(DeckCollaborator).where(DeckCollaborator.deck_id == deck_id, DeckCollaborator.user_id == collab_user_id))
    await db.commit()
    return {"status": "ok"}

@router.post("/{deck_id}/transfer-ownership")
async def transfer_ownership(request: Request, deck_id: int, data: dict, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    target_user_id = data.get("user_id")
    
    from app.modules.deck.models import FlashcardDeck
    from app.modules.auth.models import User as UserDB
    deck_res = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = deck_res.scalar_one_or_none()
    
    user_res = await db.execute(select(UserDB).where(UserDB.id == user_id))
    user_obj = user_res.scalar_one_or_none()
    is_admin = user_obj and (user_obj.role == "admin" or getattr(user_obj, "is_admin", False))
    
    if not deck or (deck.creator_id != user_id and user_id != 1 and not is_admin):
        return JSONResponse(status_code=403, content={"error": "Only current creator or admin can transfer ownership"})
        
    deck.creator_id = target_user_id
    await db.commit()
    return {"status": "ok"}

@router.post("/{deck_id}/flashcard")
@router.post("/{deck_id}/card")
async def create_card(request: Request, deck_id: int, data: dict, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    
    deck = await DeckService.get_deck_by_id(db, deck_id)
    if not deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})
        
    from app.modules.deck.models import DeckCollaborator
    from app.modules.auth.models import User as UserDB
    is_owner = deck.creator_id == user_id
    collab_res = await db.execute(select(DeckCollaborator).where(DeckCollaborator.deck_id == deck_id, DeckCollaborator.user_id == user_id))
    is_collaborator = collab_res.scalar() is not None
    
    user_res = await db.execute(select(UserDB).where(UserDB.id == user_id))
    user_obj = user_res.scalar_one_or_none()
    is_admin = user_obj and (user_obj.role == "admin" or getattr(user_obj, "is_admin", False))
    
    if not (is_owner or is_collaborator or user_id == 1 or is_admin):
        return JSONResponse(status_code=403, content={"error": "No permission to add cards to this deck"})
        
    from .media_resolver import get_sso_server_url, unresolve_card_dict
    sso_url = await get_sso_server_url(db)
    unresolve_card_dict(data, sso_url)

    content = data.get("content", "").strip()
    explanation = data.get("explanation", "").strip()
    if not content:
        return JSONResponse(status_code=400, content={"error": "Card content cannot be empty"})
        
    from app.modules.deck.models import Flashcard
    db_c = Flashcard(
        deck_id=deck_id,
        content=content,
        explanation=explanation,
        front_audio_content=data.get("front_audio_content"),
        back_audio_content=data.get("back_audio_content"),
        front_audio_url=data.get("front_audio_url") or data.get("audio"),
        back_audio_url=data.get("back_audio_url"),
        front_img=data.get("front_img"),
        back_img=data.get("back_img"),
        question_type=data.get("question_type", "flashcard"),
        others=data.get("others") or {}
    )
    db.add(db_c)
    await bump_deck_content_version(db, deck)
    invalidate_sub_lesson_cache(deck_id)
    await db.commit()
    await db.refresh(db_c)
    
    from .media_resolver import get_sso_server_url, resolve_card_dict
    sso_url = await get_sso_server_url(db)
    
    card_dict = {
        "id": db_c.id,
        "content": db_c.content,
        "front": db_c.content,
        "back": db_c.back,
        "explanation": db_c.back,
        "front_audio_content": db_c.front_audio_content,
        "back_audio_content": db_c.back_audio_content,
        "front_audio_url": db_c.front_audio_url,
        "audio": db_c.audio,
        "back_audio_url": db_c.back_audio_url,
        "front_img": db_c.front_img,
        "back_img": db_c.back_img,
        "others": db_c.others,
        "options": []
    }
    resolve_card_dict(card_dict, sso_url)
    if "audio" in card_dict:
        card_dict["audio"] = card_dict["front_audio_url"]

    return {
        "status": "ok",
        "id": db_c.id,
        "card": card_dict
    }

@router.patch("/question/{card_id}")
@router.put("/question/{card_id}")
@router.patch("/flashcard/{card_id}")
@router.put("/flashcard/{card_id}")
@router.patch("/card/{card_id}")
@router.put("/card/{card_id}")
async def update_card(request: Request, card_id: int, data: dict, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.interface import DeckInterface
    has_permission = await DeckInterface.check_card_permission(db, card_id, user_id)
    if not has_permission:
        return JSONResponse(status_code=403, content={"error": "No permission to edit this card"})

    from app.modules.deck.models import Flashcard
    result = await db.execute(select(Flashcard).where(Flashcard.id == card_id))
    card = result.scalar_one_or_none()
    if not card: return JSONResponse(status_code=404, content={"error": "Card not found"})
    
    from .media_resolver import get_sso_server_url, unresolve_card_dict
    sso_url = await get_sso_server_url(db)
    unresolve_card_dict(data, sso_url)
    
    if "content" in data: card.content = data["content"]
    elif "front" in data: card.content = data["front"]
    if "back" in data: card.back = data["back"]
    elif "explanation" in data: card.back = data["explanation"]
    if "front_audio_content" in data: card.front_audio_content = data["front_audio_content"]
    if "back_audio_content" in data: card.back_audio_content = data["back_audio_content"]
    if "front_audio_url" in data and data["front_audio_url"]:
        card.front_audio_url = data["front_audio_url"]
    elif "audio" in data and data["audio"]:
        card.audio = data["audio"]
    elif "front_audio_url" in data or "audio" in data:
        card.front_audio_url = data.get("front_audio_url") or data.get("audio")
    if "back_audio_url" in data: card.back_audio_url = data["back_audio_url"]
    if "front_img" in data: card.front_img = data["front_img"]
    if "back_img" in data: card.back_img = data["back_img"]
    if "others" in data:
        if not card.others:
            card.others = {}
        # Merge or overwrite others dict
        card.others = {**card.others, **data["others"]}
        from sqlalchemy.orm.attributes import flag_modified
        flag_modified(card, "others")
    
    await bump_deck_content_version(db, card.deck_id)
    invalidate_sub_lesson_cache(card.deck_id)
    await db.commit()
    return {"status": "ok"}

@router.delete("/question/{card_id}")
@router.delete("/flashcard/{card_id}")
@router.delete("/card/{card_id}")
async def delete_card(request: Request, card_id: int, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.interface import DeckInterface
    has_permission = await DeckInterface.check_card_permission(db, card_id, user_id)
    if not has_permission:
        return JSONResponse(status_code=403, content={"error": "No permission to delete this card"})

    from app.modules.deck.models import (
        Flashcard, UserCardMastery, UserPracticeStats, 
        UserCardNote, UserAnswer, CardContribution, ContributionLike
    )
    contrib_ids_res = await db.execute(select(CardContribution.id).where(CardContribution.card_id == card_id))
    contrib_ids = [r[0] for r in contrib_ids_res.all()]
    if contrib_ids:
        await db.execute(delete(ContributionLike).where(ContributionLike.contribution_id.in_(contrib_ids)))
        await db.execute(delete(CardContribution).where(CardContribution.card_id == card_id))

    card_deck_res = await db.execute(select(Flashcard.deck_id).where(Flashcard.id == card_id))
    target_deck_id = card_deck_res.scalar_one_or_none()
    await db.execute(delete(UserCardMastery).where(UserCardMastery.card_id == card_id))
    await db.execute(delete(UserPracticeStats).where(UserPracticeStats.card_id == card_id))
    await db.execute(delete(UserCardNote).where(UserCardNote.card_id == card_id))
    await db.execute(delete(UserAnswer).where(UserAnswer.card_id == card_id))
    await db.execute(delete(Flashcard).where(Flashcard.id == card_id))
    if target_deck_id:
        await bump_deck_content_version(db, target_deck_id)
        invalidate_sub_lesson_cache(target_deck_id)
    await db.commit()
    return {"status": "ok"}

@router.delete("/{deck_id}/flashcards/duplicates")
async def delete_duplicates(request: Request, deck_id: int, db: AsyncSession = Depends(get_db)):
    user_id = AuthService.get_user_id(request)
    
    from app.modules.deck.models import FlashcardDeck, Flashcard, UserCardMastery, UserPracticeStats, UserCardNote, UserAnswer
    from app.modules.auth.models import User as UserDB
    
    deck_res = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id))
    deck = deck_res.scalar_one_or_none()
    if not deck:
        return JSONResponse(status_code=404, content={"error": "Deck not found"})
        
    user_res = await db.execute(select(UserDB).where(UserDB.id == user_id))
    user_obj = user_res.scalar_one_or_none()
    is_admin = user_obj and getattr(user_obj, "role", "") == "admin"
    
    if deck.creator_id != user_id and not is_admin:
        return JSONResponse(status_code=403, content={"error": "Not authorized"})
        
    cards_res = await db.execute(
        select(Flashcard).where(Flashcard.deck_id == deck_id).order_by(func.coalesce(Flashcard.order_num, 2147483647).asc(), Flashcard.id.asc())
    )
    cards = cards_res.scalars().all()
    
    seen = set()
    duplicates = []
    for card in cards:
        text = (card.content or "").strip().lower()
        if not text:
            continue
        if text in seen:
            duplicates.append(card.id)
        else:
            seen.add(text)
            
    if not duplicates:
        return {"status": "ok", "deleted_count": 0}
        
    # Delete related data first
    await db.execute(delete(UserCardMastery).where(UserCardMastery.card_id.in_(duplicates)))
    await db.execute(delete(UserPracticeStats).where(UserPracticeStats.card_id.in_(duplicates)))
    await db.execute(delete(UserCardNote).where(UserCardNote.card_id.in_(duplicates)))
    await db.execute(delete(UserAnswer).where(UserAnswer.card_id.in_(duplicates)))
    await db.execute(delete(Flashcard).where(Flashcard.id.in_(duplicates)))
    
    # Update deck item count / version
    await bump_deck_content_version(db, deck)
    invalidate_sub_lesson_cache(deck_id)
    await db.commit()
    
    return {"status": "ok", "deleted_count": len(duplicates)}


# ==========================================
# Master / Slave Deck Management Endpoints
# ==========================================

@router.get("/{master_id}/slaves")
async def list_master_slaves_endpoint(
    request: Request,
    master_id: int,
    db: AsyncSession = Depends(get_db),
):
    from datetime import datetime, timezone
    from sqlalchemy import or_
    from app.modules.deck.models import Flashcard, FlashcardDeck, UserCardMastery

    user_id = AuthService.get_user_id(request)
    master_res = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == master_id))
    master_deck = master_res.scalar_one_or_none()
    if not master_deck:
        return JSONResponse(status_code=404, content={"error": "Master deck not found"})

    master_cards_count = (await db.execute(
        select(func.count(Flashcard.id)).where(Flashcard.deck_id == master_id)
    )).scalar() or 0

    slaves_res = await db.execute(
        select(FlashcardDeck)
        .where(FlashcardDeck.master_deck_id == master_id, FlashcardDeck.deck_type == "slave")
        .order_by(FlashcardDeck.id.asc())
    )
    slaves = slaves_res.scalars().all()
    now_utc = datetime.now(timezone.utc).replace(tzinfo=None)

    static_slaves = [s for s in slaves if is_static_slave(s)]
    dynamic_slaves = [s for s in slaves if not is_static_slave(s)]

    slave_card_ids_map: dict[int, set[int]] = {s.id: set() for s in slaves}
    if static_slaves:
        static_ids = [s.id for s in static_slaves]
        link_rows = (await db.execute(
            select(DeckCardLink.deck_id, DeckCardLink.card_id).where(DeckCardLink.deck_id.in_(static_ids))
        )).all()
        for d_id, c_id in link_rows:
            slave_card_ids_map[d_id].add(c_id)
    for ds in dynamic_slaves:
        c_rows = (await db.execute(select(Flashcard.id).where(build_deck_cards_where(ds)))).scalars().all()
        slave_card_ids_map[ds.id] = set(c_rows)

    all_slave_cids = set().union(*slave_card_ids_map.values()) if slaves else set()
    mastered_card_ids: set[int] = set()
    due_card_ids: set[int] = set()
    if user_id and all_slave_cids:
        m_rows = (await db.execute(
            select(UserCardMastery.card_id, UserCardMastery.box_level, UserCardMastery.state, UserCardMastery.due)
            .where(
                UserCardMastery.user_id == user_id,
                UserCardMastery.card_id.in_(all_slave_cids),
                or_(UserCardMastery.is_ignored == False, UserCardMastery.is_ignored.is_(None)),
            )
        )).all()
        for cid, box_lvl, state, due_dt in m_rows:
            if box_lvl == 5:
                mastered_card_ids.add(cid)
            if (state or 0) > 0 and due_dt is not None and due_dt <= now_utc:
                due_card_ids.add(cid)

    slave_items = []
    for s in slaves:
        s_cids = slave_card_ids_map.get(s.id, set())
        c_count = len(s_cids)
        mastered_count = sum(1 for cid in s_cids if cid in mastered_card_ids) if user_id and c_count else 0
        due_count = sum(1 for cid in s_cids if cid in due_card_ids) if user_id and c_count else 0

        slave_items.append({
            "id": s.id,
            "title": s.title,
            "description": s.description,
            "is_public": bool(s.is_public),
            "slave_mode": "dynamic" if getattr(s, "slave_filter_json", None) else "static",
            "slave_filter_json": getattr(s, "slave_filter_json", None),
            "cards_count": c_count,
            "mastered_count": mastered_count,
            "due_count": due_count,
            "created_at": s.created_at.isoformat() if s.created_at else None,
        })

    # Collect lightweight filter facets from Master cards' `others` JSON for quick filter picker
    facets: dict[str, set[str]] = {}
    others_rows = (await db.execute(
        select(Flashcard.others).where(Flashcard.deck_id == master_id)
    )).scalars().all()
    for raw_others in others_rows:
        if not isinstance(raw_others, dict):
            continue
        for k, v in raw_others.items():
            if not isinstance(v, (str, int, float)):
                continue
            sv = str(v).strip()
            if not sv or len(sv) > 60 or "<" in sv:
                continue
            bucket = facets.setdefault(k, set())
            if len(bucket) < 30:
                bucket.add(sv)

    clean_facets = {
        k: sorted(list(vals))
        for k, vals in facets.items()
        if 1 < len(vals) <= 30
    }

    return {
        "master": {
            "id": master_deck.id,
            "title": master_deck.title,
            "deck_type": getattr(master_deck, "deck_type", "standard") or "standard",
            "cards_count": master_cards_count,
        },
        "slaves": slave_items,
        "facets": clean_facets,
    }


@router.post("/{master_id}/slaves")
async def create_slave_deck_endpoint(
    request: Request,
    master_id: int,
    payload: CreateSlaveDeckRequest,
    db: AsyncSession = Depends(get_db),
):
    user_id = AuthService.get_user_id(request)
    if not user_id:
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    if not payload.title or not payload.title.strip():
        return JSONResponse(status_code=400, content={"error": "Title cannot be empty"})

    try:
        slave = await DeckService.create_slave_deck(
            db=db,
            master_id=master_id,
            title=payload.title,
            creator_id=user_id,
            description=payload.description,
            mode=payload.mode,
            card_ids=payload.card_ids,
            filter_rules=payload.filter_rules,
            is_public=payload.is_public,
        )
        return {
            "status": "ok",
            "id": slave.id,
            "title": slave.title,
            "deck_type": slave.deck_type,
            "master_deck_id": slave.master_deck_id,
        }
    except ValueError as ve:
        return JSONResponse(status_code=400, content={"error": str(ve)})
    except Exception as e:
        logger.exception("Error creating slave deck")
        return JSONResponse(status_code=500, content={"error": str(e)})


@router.post("/{slave_id}/cards/link")
async def link_cards_to_slave_endpoint(
    request: Request,
    slave_id: int,
    payload: LinkCardsRequest,
    db: AsyncSession = Depends(get_db),
):
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.interface import DeckInterface
    if not await DeckInterface.check_user_deck_permission(db, slave_id, user_id):
        return JSONResponse(status_code=403, content={"error": "No permission to edit this slave deck"})
    try:
        added = await DeckService.link_cards_to_slave(db, slave_id, payload.card_ids)
        return {"status": "ok", "added": added}
    except ValueError as ve:
        return JSONResponse(status_code=400, content={"error": str(ve)})


@router.delete("/{slave_id}/cards/{card_id}/unlink")
async def unlink_card_from_slave_endpoint(
    request: Request,
    slave_id: int,
    card_id: int,
    db: AsyncSession = Depends(get_db),
):
    user_id = AuthService.get_user_id(request)
    from app.modules.deck.interface import DeckInterface
    if not await DeckInterface.check_user_deck_permission(db, slave_id, user_id):
        return JSONResponse(status_code=403, content={"error": "No permission to edit this slave deck"})
    try:
        removed = await DeckService.unlink_card_from_slave(db, slave_id, card_id)
        return {"status": "ok", "removed": removed}
    except ValueError as ve:
        return JSONResponse(status_code=400, content={"error": str(ve)})


@router.post("/merge-to-master")
async def merge_decks_to_master_endpoint(
    request: Request,
    payload: MergeDecksToMasterRequest,
    db: AsyncSession = Depends(get_db),
):
    user_id = AuthService.get_user_id(request)
    if not user_id:
        return JSONResponse(status_code=401, content={"error": "Unauthorized"})
    if not payload.target_title or not payload.target_title.strip():
        return JSONResponse(status_code=400, content={"error": "Target title cannot be empty"})

    from app.modules.deck.interface import DeckInterface
    for did in payload.source_deck_ids:
        if not await DeckInterface.check_user_deck_permission(db, did, user_id, allow_collaborator=False):
            return JSONResponse(status_code=403, content={"error": f"No permission to merge deck {did}"})

    try:
        result = await DeckService.merge_decks_to_master(
            db=db,
            source_deck_ids=payload.source_deck_ids,
            target_title=payload.target_title,
            creator_id=user_id,
            description=payload.description,
            keep_sources_as_slaves=payload.keep_sources_as_slaves,
        )
        return {"status": "ok", **result}
    except ValueError as ve:
        return JSONResponse(status_code=400, content={"error": str(ve)})
    except Exception as e:
        logger.exception("Error merging decks to master")
        return JSONResponse(status_code=500, content={"error": str(e)})
