from __future__ import annotations

import hashlib
import time
from typing import Any

import orjson
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

# In-process LRU cache keyed by (deck_id, schema_deck_id, data_version, ps_hash)
_CONTENT_VERSION_CACHE: dict[int, tuple[int, str, str]] = {}
_MAX_CACHE_ENTRIES = 500


def _compute_ps_hash(practice_settings: Any) -> str:
    if not practice_settings:
        return "0"
    try:
        raw = orjson.dumps(practice_settings, option=orjson.OPT_SORT_KEYS)
        return hashlib.md5(raw).hexdigest()[:10]
    except Exception:
        return str(len(str(practice_settings)))


def invalidate_deck_content_version_cache(deck_id: int | None = None) -> None:
    if deck_id is None:
        _CONTENT_VERSION_CACHE.clear()
    else:
        _CONTENT_VERSION_CACHE.pop(int(deck_id), None)


async def bump_deck_content_version(db: AsyncSession, deck_or_id: Any) -> None:
    """Bump per-deck `_content_rev` inside practice_settings so all workers & clients invalidate immediately."""
    from app.modules.deck.models import FlashcardDeck

    deck = deck_or_id
    if isinstance(deck_or_id, int):
        deck = (await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_or_id))).scalar_one_or_none()
    if not deck:
        return

    ps = dict(deck.practice_settings) if isinstance(deck.practice_settings, dict) else {}
    ps["_content_rev"] = int(time.time() * 1000)
    deck.practice_settings = ps
    flag_modified(deck, "practice_settings")
    invalidate_deck_content_version_cache(deck.id)


async def compute_deck_content_version(db: AsyncSession, deck_id: int, deck: Any) -> str:
    """
    Compute deck content fingerprint in ~1-5ms without scanning multi-MB text overflow pages.
    Uses SQLite `PRAGMA data_version` for O(1) cross-connection invalidation and B-tree inline stats
    (`count`, `max_id`, `order_sum`, `SUM(LENGTH(front))`) + `practice_settings` hash (`_content_rev`).
    """
    from app.modules.deck.models import DeckCardLink, Flashcard
    from app.modules.deck.services.deck_resolver import build_deck_cards_where, is_static_slave

    ps_hash = _compute_ps_hash(getattr(deck, "practice_settings", None))
    data_ver = 0
    try:
        dv_res = await db.execute(text("PRAGMA data_version"))
        data_ver = int(dv_res.scalar() or 0)
    except Exception:
        data_ver = 0

    cached = _CONTENT_VERSION_CACHE.get(deck_id)
    if cached and cached[0] == data_ver and cached[1] == ps_hash and data_ver > 0:
        return cached[2]

    if deck is not None and is_static_slave(deck):
        res = await db.execute(
            select(
                func.count(DeckCardLink.id),
                func.coalesce(func.max(DeckCardLink.card_id), 0),
                func.coalesce(func.sum(func.coalesce(DeckCardLink.order_num, 0)), 0),
                func.coalesce(func.sum(func.length(Flashcard.content)), 0),
            )
            .select_from(DeckCardLink)
            .join(Flashcard, DeckCardLink.card_id == Flashcard.id)
            .where(DeckCardLink.deck_id == deck_id)
        )
    else:
        where_clause = build_deck_cards_where(deck) if deck is not None else (Flashcard.deck_id == deck_id)
        res = await db.execute(
            select(
                func.count(Flashcard.id),
                func.coalesce(func.max(Flashcard.id), 0),
                func.coalesce(func.sum(func.coalesce(Flashcard.order_num, 0)), 0),
                func.coalesce(func.sum(func.length(Flashcard.content)), 0),
            ).where(where_clause)
        )

    cnt, max_id, order_sum, front_len = res.one()
    ver = f"v3:{cnt}:{max_id}:{order_sum}:{front_len}:{ps_hash}"

    if len(_CONTENT_VERSION_CACHE) >= _MAX_CACHE_ENTRIES:
        _CONTENT_VERSION_CACHE.clear()
    _CONTENT_VERSION_CACHE[deck_id] = (data_ver, ps_hash, ver)
    return ver
