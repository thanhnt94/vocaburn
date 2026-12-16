import random
from datetime import datetime, timezone
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, Request, Query
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete, func, case, or_
from sqlalchemy.orm import selectinload

from app.core.db import get_db
from app.modules.auth.services.auth_service import AuthService
from app.modules.deck.models import Folder, FolderDeck, FlashcardDeck, Flashcard, UserCardMastery
from app.modules.deck.routes.play import resolve_play_cards
from app.modules.deck.utils import fix_static_urls
from app.modules.deck.services.mcq_engine import MCQEngine

router = APIRouter(prefix="/folders", tags=["Folders"])
folder_play_router = APIRouter(prefix="/folder", tags=["Folders"])


class FolderCreateSchema(BaseModel):
    title: str
    description: Optional[str] = None
    cover_image: Optional[str] = None
    color: Optional[str] = "orange"
    deck_ids: Optional[List[int]] = []


class FolderUpdateSchema(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    cover_image: Optional[str] = None
    color: Optional[str] = None
    deck_ids: Optional[List[int]] = None


class AddDecksSchema(BaseModel):
    deck_ids: List[int]


# ══════════════════════════════════════════════════════════════════════════════
# FOLDER CRUD ENDPOINTS
# ══════════════════════════════════════════════════════════════════════════════

@router.get("")
async def get_user_folders(request: Request, db: AsyncSession = Depends(get_db)):
    """List all folders belonging to the authenticated user with aggregated metrics."""
    user_id = AuthService.get_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    # Fetch user's folders
    stmt = (
        select(Folder)
        .where(Folder.user_id == user_id)
        .options(selectinload(Folder.folder_decks))
        .order_by(Folder.created_at.desc())
    )
    res = await db.execute(stmt)
    folders = res.scalars().all()

    if not folders:
        return []

    # Collect all deck IDs across all user folders
    all_deck_ids = set()
    folder_deck_map = {}
    for f in folders:
        d_ids = [fd.deck_id for fd in f.folder_decks]
        folder_deck_map[f.id] = d_ids
        all_deck_ids.update(d_ids)

    # Bulk query cards count per deck
    cards_per_deck = {}
    if all_deck_ids:
        card_cnt_stmt = (
            select(Flashcard.deck_id, func.count(Flashcard.id))
            .where(Flashcard.deck_id.in_(all_deck_ids))
            .group_by(Flashcard.deck_id)
        )
        card_cnt_res = await db.execute(card_cnt_stmt)
        cards_per_deck = {row[0]: row[1] for row in card_cnt_res.all()}

    # Bulk query mastery per deck for this user
    mastery_per_deck = {}
    if all_deck_ids:
        mastery_stmt = (
            select(
                Flashcard.deck_id,
                func.count(UserCardMastery.id).label("learned"),
                func.sum(case((UserCardMastery.box_level >= 4, 1), else_=0)).label("mastered")
            )
            .join(UserCardMastery, UserCardMastery.card_id == Flashcard.id)
            .where(
                UserCardMastery.user_id == user_id,
                Flashcard.deck_id.in_(all_deck_ids),
                or_(UserCardMastery.is_ignored == False, UserCardMastery.is_ignored.is_(None))
            )
            .group_by(Flashcard.deck_id)
        )
        mastery_res = await db.execute(mastery_stmt)
        mastery_per_deck = {row[0]: {"learned": row[1] or 0, "mastered": row[2] or 0} for row in mastery_res.all()}

    # Assemble response
    result = []
    for f in folders:
        d_ids = folder_deck_map.get(f.id, [])
        total_cards = sum(cards_per_deck.get(d_id, 0) for d_id in d_ids)
        learned_count = sum(mastery_per_deck.get(d_id, {}).get("learned", 0) for d_id in d_ids)
        mastered_count = sum(mastery_per_deck.get(d_id, {}).get("mastered", 0) for d_id in d_ids)
        pct = round((learned_count / total_cards) * 100) if total_cards > 0 else 0

        result.append({
            "id": f.id,
            "title": f.title,
            "description": f.description,
            "cover_image": fix_static_urls(f.cover_image),
            "color": f.color or "orange",
            "decks_count": len(d_ids),
            "deck_ids": d_ids,
            "total_cards": total_cards,
            "cards_count": total_cards,
            "learned_count": learned_count,
            "mastered_count": mastered_count,
            "progress_percent": pct,
            "created_at": f.created_at.isoformat() if f.created_at else None,
            "updated_at": f.updated_at.isoformat() if f.updated_at else None,
        })

    return result


@router.post("")
async def create_folder(payload: FolderCreateSchema, request: Request, db: AsyncSession = Depends(get_db)):
    """Create a new folder and associate initial decks."""
    user_id = AuthService.get_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=400, detail="Folder title cannot be empty")

    new_folder = Folder(
        user_id=user_id,
        title=title,
        description=payload.description.strip() if payload.description else None,
        cover_image=payload.cover_image,
        color=payload.color or "orange",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow()
    )
    db.add(new_folder)
    await db.flush()

    if payload.deck_ids:
        # Validate that deck IDs exist
        valid_decks_stmt = select(FlashcardDeck.id).where(FlashcardDeck.id.in_(payload.deck_ids))
        valid_res = await db.execute(valid_decks_stmt)
        valid_ids = set(valid_res.scalars().all())

        for idx, d_id in enumerate(payload.deck_ids):
            if d_id in valid_ids:
                db.add(FolderDeck(
                    folder_id=new_folder.id,
                    deck_id=d_id,
                    order_index=idx,
                    added_at=datetime.utcnow()
                ))

    await db.commit()
    await db.refresh(new_folder)

    return {
        "id": new_folder.id,
        "title": new_folder.title,
        "description": new_folder.description,
        "cover_image": fix_static_urls(new_folder.cover_image),
        "color": new_folder.color,
        "decks_count": len(payload.deck_ids or []),
        "deck_ids": payload.deck_ids or [],
        "created_at": new_folder.created_at.isoformat() if new_folder.created_at else None
    }


@router.get("/{folder_id}")
async def get_folder_details(folder_id: int, request: Request, db: AsyncSession = Depends(get_db)):
    """Get single folder with detailed list of member decks."""
    user_id = AuthService.get_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    stmt = (
        select(Folder)
        .where(Folder.id == folder_id)
        .options(selectinload(Folder.folder_decks))
    )
    res = await db.execute(stmt)
    folder = res.scalar_one_or_none()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")

    if folder.user_id != user_id and not folder.is_public:
        raise HTTPException(status_code=403, detail="Access denied")

    deck_ids = [fd.deck_id for fd in folder.folder_decks]

    member_decks = []
    total_cards = 0
    total_learned = 0
    total_mastered = 0

    if deck_ids:
        decks_stmt = (
            select(
                FlashcardDeck,
                select(func.count(Flashcard.id)).where(Flashcard.deck_id == FlashcardDeck.id).scalar_subquery().label("c_count")
            )
            .where(FlashcardDeck.id.in_(deck_ids))
            .options(selectinload(FlashcardDeck.tags))
        )
        decks_res = await db.execute(decks_stmt)

        mastery_stmt = (
            select(
                Flashcard.deck_id,
                func.count(UserCardMastery.id).label("learned"),
                func.sum(case((UserCardMastery.box_level >= 4, 1), else_=0)).label("mastered")
            )
            .join(UserCardMastery, UserCardMastery.card_id == Flashcard.id)
            .where(
                UserCardMastery.user_id == user_id,
                Flashcard.deck_id.in_(deck_ids),
                or_(UserCardMastery.is_ignored == False, UserCardMastery.is_ignored.is_(None))
            )
            .group_by(Flashcard.deck_id)
        )
        mastery_res = await db.execute(mastery_stmt)
        mastery_map = {row[0]: {"learned": row[1] or 0, "mastered": row[2] or 0} for row in mastery_res.all()}

        # Keep original order from folder_decks
        deck_obj_map = {row[0].id: (row[0], row[1]) for row in decks_res.all()}
        for d_id in deck_ids:
            if d_id in deck_obj_map:
                d, c_count = deck_obj_map[d_id]
                c_cnt = c_count or 0
                prog = mastery_map.get(d.id, {"learned": 0, "mastered": 0})
                learned = prog["learned"]
                mastered = prog["mastered"]
                pct = round((learned / c_cnt) * 100) if c_cnt > 0 else 0

                total_cards += c_cnt
                total_learned += learned
                total_mastered += mastered

                member_decks.append({
                    "id": d.id,
                    "title": d.title,
                    "description": d.description,
                    "cover_image": fix_static_urls(d.cover_image),
                    "cards_count": c_cnt,
                    "questions_count": c_cnt,
                    "learned_count": learned,
                    "mastered_count": mastered,
                    "progress_percent": pct,
                    "tags": [t.name for t in d.tags] if d.tags else []
                })

    overall_pct = round((total_learned / total_cards) * 100) if total_cards > 0 else 0

    return {
        "id": folder.id,
        "title": folder.title,
        "description": folder.description,
        "cover_image": fix_static_urls(folder.cover_image),
        "color": folder.color or "orange",
        "decks_count": len(member_decks),
        "deck_ids": deck_ids,
        "total_cards": total_cards,
        "learned_count": total_learned,
        "mastered_count": total_mastered,
        "progress_percent": overall_pct,
        "decks": member_decks,
        "created_at": folder.created_at.isoformat() if folder.created_at else None,
        "updated_at": folder.updated_at.isoformat() if folder.updated_at else None
    }


@router.put("/{folder_id}")
async def update_folder(folder_id: int, payload: FolderUpdateSchema, request: Request, db: AsyncSession = Depends(get_db)):
    """Update folder metadata and member decks."""
    user_id = AuthService.get_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    stmt = select(Folder).where(Folder.id == folder_id)
    res = await db.execute(stmt)
    folder = res.scalar_one_or_none()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    if folder.user_id != user_id:
        raise HTTPException(status_code=403, detail="Access denied")

    if payload.title is not None:
        title = payload.title.strip()
        if not title:
            raise HTTPException(status_code=400, detail="Folder title cannot be empty")
        folder.title = title

    if payload.description is not None:
        folder.description = payload.description.strip() if payload.description else None

    if payload.cover_image is not None:
        folder.cover_image = payload.cover_image

    if payload.color is not None:
        folder.color = payload.color

    folder.updated_at = datetime.utcnow()

    # Sync member decks if provided
    if payload.deck_ids is not None:
        await db.execute(delete(FolderDeck).where(FolderDeck.folder_id == folder.id))
        if payload.deck_ids:
            valid_decks_stmt = select(FlashcardDeck.id).where(FlashcardDeck.id.in_(payload.deck_ids))
            valid_res = await db.execute(valid_decks_stmt)
            valid_ids = set(valid_res.scalars().all())

            for idx, d_id in enumerate(payload.deck_ids):
                if d_id in valid_ids:
                    db.add(FolderDeck(
                        folder_id=folder.id,
                        deck_id=d_id,
                        order_index=idx,
                        added_at=datetime.utcnow()
                    ))

    await db.commit()
    await db.refresh(folder)

    return {
        "status": "success",
        "id": folder.id,
        "title": folder.title,
        "description": folder.description,
        "cover_image": fix_static_urls(folder.cover_image),
        "color": folder.color,
        "updated_at": folder.updated_at.isoformat() if folder.updated_at else None
    }


@router.delete("/{folder_id}")
async def delete_folder(folder_id: int, request: Request, db: AsyncSession = Depends(get_db)):
    """Delete a folder. Underlying decks and cards remain completely untouched."""
    user_id = AuthService.get_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    stmt = select(Folder).where(Folder.id == folder_id)
    res = await db.execute(stmt)
    folder = res.scalar_one_or_none()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    if folder.user_id != user_id:
        raise HTTPException(status_code=403, detail="Access denied")

    await db.delete(folder)
    await db.commit()

    return {"status": "success", "message": f"Folder '{folder.title}' deleted"}


@router.post("/{folder_id}/decks")
async def add_decks_to_folder(folder_id: int, payload: AddDecksSchema, request: Request, db: AsyncSession = Depends(get_db)):
    """Add decks to an existing folder."""
    user_id = AuthService.get_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    stmt = select(Folder).where(Folder.id == folder_id)
    res = await db.execute(stmt)
    folder = res.scalar_one_or_none()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    if folder.user_id != user_id:
        raise HTTPException(status_code=403, detail="Access denied")

    # Get existing deck IDs in folder
    existing_stmt = select(FolderDeck.deck_id).where(FolderDeck.folder_id == folder_id)
    existing_res = await db.execute(existing_stmt)
    existing_ids = set(existing_res.scalars().all())

    # Get current max order_index
    max_idx_stmt = select(func.coalesce(func.max(FolderDeck.order_index), 0)).where(FolderDeck.folder_id == folder_id)
    max_idx = (await db.execute(max_idx_stmt)).scalar() or 0

    added_count = 0
    for d_id in payload.deck_ids:
        if d_id not in existing_ids:
            max_idx += 1
            db.add(FolderDeck(
                folder_id=folder_id,
                deck_id=d_id,
                order_index=max_idx,
                added_at=datetime.utcnow()
            ))
            existing_ids.add(d_id)
            added_count += 1

    await db.commit()
    return {"status": "success", "added_count": added_count}


@router.delete("/{folder_id}/decks/{deck_id}")
async def remove_deck_from_folder(folder_id: int, deck_id: int, request: Request, db: AsyncSession = Depends(get_db)):
    """Remove a deck from a folder. Deck itself remains intact."""
    user_id = AuthService.get_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    stmt = select(Folder).where(Folder.id == folder_id)
    res = await db.execute(stmt)
    folder = res.scalar_one_or_none()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    if folder.user_id != user_id:
        raise HTTPException(status_code=403, detail="Access denied")

    await db.execute(delete(FolderDeck).where(FolderDeck.folder_id == folder_id, FolderDeck.deck_id == deck_id))
    await db.commit()

    return {"status": "success", "message": "Deck removed from folder"}


# ══════════════════════════════════════════════════════════════════════════════
# FOLDER MULTI-DECK PLAY & PRACTICE DATA ENDPOINT
# ══════════════════════════════════════════════════════════════════════════════

@folder_play_router.get("/{folder_id}/play-data")
async def get_folder_play_data(
    folder_id: int,
    request: Request,
    mode: Optional[str] = None,
    shuffle: Optional[bool] = False,
    limit: Optional[int] = Query(None, ge=1),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db)
):
    """
    Combined study data across all member decks of a folder.
    Supports FSRS, Flip, Review, New, MCQ, Typing, Listening with full shuffle support.
    Optional limit/offset select a batch after mode filtering/shuffling;
    omitting limit preserves the previous full-folder response.
    """
    user_id = AuthService.get_user_id(request)
    if not user_id:
        raise HTTPException(status_code=401, detail="Authentication required")

    folder = (await db.execute(select(
        Folder.id,
        Folder.user_id,
        Folder.title,
        Folder.description,
        Folder.cover_image,
        Folder.is_public,
    ).where(Folder.id == folder_id))).one_or_none()
    if not folder:
        raise HTTPException(status_code=404, detail="Folder not found")
    if folder.user_id != user_id and not folder.is_public:
        raise HTTPException(status_code=403, detail="Access denied")

    deck_ids = list((await db.execute(
        select(FolderDeck.deck_id)
        .where(FolderDeck.folder_id == folder_id)
        .order_by(FolderDeck.order_index.asc(), FolderDeck.id.asc())
    )).scalars().all())

    def _empty_folder():
        return {
            "id": f"folder_{folder.id}",
            "folder_id": folder.id,
            "title": folder.title,
            "description": folder.description,
            "cover_image": fix_static_urls(folder.cover_image),
            "is_folder": True,
            "total_decks": len(deck_ids),
            "cards": [],
            "questions": [],
            "user_total_xp": 0,
            "user_today_xp": 0,
            "user_today_time": 0,
            "user_all_time_time": 0,
        }

    if not deck_ids:
        return _empty_folder()

    # Phase 1: card IDs + mastery state only.  This preserves folder deck
    # order (including a deck listed twice) without hydrating Flashcard ORM
    # objects or reading back/others for cards outside the selected batch.
    id_rows = (await db.execute(
        select(Flashcard.id, Flashcard.deck_id)
        .where(Flashcard.deck_id.in_(deck_ids))
        .order_by(
            Flashcard.deck_id.asc(),
            func.coalesce(Flashcard.order_num, 2147483647).asc(),
            Flashcard.id.asc(),
        )
    )).all()
    ids_by_deck = {}
    for row in id_rows:
        ids_by_deck.setdefault(row.deck_id, []).append(row.id)
    ordered_entries = []  # (original_index, card_id, deck_id)
    original_index = 0
    for deck_id in deck_ids:
        for card_id in ids_by_deck.get(deck_id, []):
            original_index += 1
            ordered_entries.append((original_index, card_id, deck_id))
    if not ordered_entries:
        return _empty_folder()

    unique_card_ids = list(dict.fromkeys(card_id for _, card_id, _ in ordered_entries))
    mastery_rows = (await db.execute(select(
        UserCardMastery.card_id,
        UserCardMastery.state,
        UserCardMastery.stability,
        UserCardMastery.last_review,
        UserCardMastery.box_level,
        UserCardMastery.due,
        UserCardMastery.is_ignored,
        UserCardMastery.is_starred,
    ).where(
        UserCardMastery.user_id == user_id,
        UserCardMastery.card_id.in_(unique_card_ids),
    ))).all()
    mastery_map = {m.card_id: m for m in mastery_rows}

    selected_entries = []
    for entry in ordered_entries:
        mastery = mastery_map.get(entry[1])
        if mastery and mastery.is_ignored:
            continue
        state_val = mastery.state if mastery else 0
        if mode == "new" and state_val != 0:
            continue
        if mode == "review" and state_val not in (1, 2, 3):
            continue
        selected_entries.append(entry)

    is_practice = mode in ("mcq", "typing", "listening")
    if shuffle or is_practice:
        random.shuffle(selected_entries)
    total_matching = len(selected_entries)
    if limit is not None:
        selected_entries = selected_entries[offset:offset + limit]

    # Phase 2: heavy columns only for selected cards.
    selected_ids = list(dict.fromkeys(card_id for _, card_id, _ in selected_entries))
    card_rows_by_id = {}
    if selected_ids:
        card_rows = (await db.execute(select(
            Flashcard.id,
            Flashcard.deck_id,
            Flashcard.content,
            Flashcard.back,
            Flashcard.front_audio_content,
            Flashcard.back_audio_content,
            Flashcard.front_audio_url,
            Flashcard.back_audio_url,
            Flashcard.front_img,
            Flashcard.back_img,
            Flashcard.others,
        ).where(Flashcard.id.in_(selected_ids)))).all()
        card_rows_by_id = {row.id: row for row in card_rows}

    def _prune_others(others):
        if not isinstance(others, dict):
            return others
        pruned = {
            k: v for k, v in others.items()
            if not k.startswith('_') and v is not None and v != ""
        }
        return pruned or None

    default_new_intervals = {1: "1m", 2: "5m", 3: "10m", 4: "4d"}
    cards_list = []
    for entry_index, card_id, entry_deck_id in selected_entries:
        c = card_rows_by_id.get(card_id)
        if c is None:
            continue
        m = mastery_map.get(card_id)
        state_val = m.state if m else 0
        is_new = (m is None) or (state_val == 0 and not m.last_review)
        if is_new or not (m.stability and m.stability > 0):
            intervals = default_new_intervals
        else:
            # Cheap approximation already used by play-data; avoids running
            # the FSRS scheduler four times for every learned folder card.
            intervals = {
                1: "10m",
                2: f"{max(1, round(m.stability * 1.2))}d",
                3: f"{max(2, round(m.stability * 2.5))}d",
                4: f"{max(4, round(m.stability * 4.0))}d",
            }
        cards_list.append({
            "id": c.id,
            "deck_id": entry_deck_id,
            "original_index": entry_index,
            "content": c.content,
            "front": c.content,
            "back": c.back,
            "explanation": c.back,
            "front_audio_content": c.front_audio_content,
            "back_audio_content": c.back_audio_content,
            "front_audio_url": c.front_audio_url,
            "back_audio_url": c.back_audio_url,
            "front_img": c.front_img,
            "back_img": c.back_img,
            "image": fix_static_urls(c.back_img),
            "audio": fix_static_urls(c.front_audio_url),
            "others": fix_static_urls(_prune_others(c.others)),
            "state": state_val,
            "box_level": m.box_level if m else 1,
            "due": m.due.isoformat() if (m and m.due) else None,
            "is_starred": m.is_starred if m else False,
            "intervals": intervals,
        })

    await resolve_play_cards(cards_list, db)

    questions_list = cards_list
    if is_practice:
        questions_list = MCQEngine.generate_distractors_for_cards(cards_list, num_choices=4)

    today_start = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    from app.modules.gamification.models import XPTransaction
    from app.modules.deck.models import UserAnswer, DeckAttempt
    xp_row = (await db.execute(select(
        func.coalesce(func.sum(case(
            (XPTransaction.created_at >= today_start, XPTransaction.amount), else_=0
        )), 0).label("today_xp"),
        func.coalesce(func.sum(XPTransaction.amount), 0).label("total_xp"),
    ).where(XPTransaction.user_id == user_id))).one()
    user_today_time = (await db.execute(
        select(func.sum(UserAnswer.active_time))
        .join(DeckAttempt, UserAnswer.attempt_id == DeckAttempt.id)
        .where(
            DeckAttempt.user_id == user_id,
            UserAnswer.created_at >= today_start,
        )
    )).scalar() or 0.0

    response = {
        "id": f"folder_{folder.id}",
        "folder_id": folder.id,
        "title": folder.title,
        "description": folder.description or f"Folder containing {len(deck_ids)} decks",
        "cover_image": fix_static_urls(folder.cover_image),
        "is_folder": True,
        "total_decks": len(deck_ids),
        "cards": cards_list,
        "questions": questions_list,
        "user_total_xp": xp_row.total_xp or 0,
        "user_today_xp": xp_row.today_xp or 0,
        "user_today_time": round(user_today_time, 1),
        "user_all_time_time": 0,
    }
    if limit is not None:
        response["pagination"] = {
            "total": total_matching,
            "offset": offset,
            "limit": limit,
            "has_more": offset + len(cards_list) < total_matching,
            "next_offset": offset + len(cards_list) if offset + len(cards_list) < total_matching else None,
        }
    return response
