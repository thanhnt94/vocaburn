from __future__ import annotations

from typing import Any, Iterable
from sqlalchemy import Select, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.deck.models import DeckCardLink, Flashcard, FlashcardDeck


def _json_path(key: str) -> str:
    """Build a SQLite-safe JSON path for arbitrary keys (including Unicode/spaces)."""
    escaped = str(key).replace('"', '\\"')
    return f'$."{escaped}"'


def build_dynamic_filter_clauses(filter_json: dict[str, Any] | None) -> list[Any]:
    """Translate a slave_filter_json dict into SQLAlchemy WHERE clauses on Flashcard."""
    if not filter_json or not isinstance(filter_json, dict):
        return []

    clauses: list[Any] = []

    # Direct unit shortcut (also supported inside others_filters)
    unit_val = filter_json.get("unit")
    if unit_val:
        unit_expr = func.json_extract(Flashcard.others, _json_path("unit"))
        if isinstance(unit_val, list):
            clean = [str(u) for u in unit_val if u is not None and str(u) != ""]
            if clean:
                clauses.append(unit_expr.in_(clean))
        else:
            clauses.append(unit_expr == str(unit_val))

    # Arbitrary others JSON key filters: {"cấp_độ": "N2"} or {"nguồn": ["A", "B"]}
    others_filters = filter_json.get("others_filters")
    if isinstance(others_filters, dict):
        for key, val in others_filters.items():
            if val is None or val == "" or val == []:
                continue
            expr = func.json_extract(Flashcard.others, _json_path(key))
            if isinstance(val, list):
                clean = [str(v) for v in val if v is not None and str(v) != ""]
                if clean:
                    clauses.append(expr.in_(clean))
            else:
                clauses.append(expr == str(val))

    # Optional question_type filter
    q_type = filter_json.get("question_type")
    if q_type:
        clauses.append(Flashcard.question_type == str(q_type))

    # Optional keyword search across front/back/others
    search = (filter_json.get("search") or "").strip()
    if search:
        pattern = f"%{search}%"
        clauses.append(
            or_(
                Flashcard.content.ilike(pattern),
                Flashcard.back.ilike(pattern),
                Flashcard.others.cast(Flashcard.content.type).ilike(pattern),
            )
        )

    return clauses


def is_slave_deck(deck: FlashcardDeck | None) -> bool:
    return bool(deck and getattr(deck, "deck_type", "standard") == "slave" and deck.master_deck_id)


def is_dynamic_slave(deck: FlashcardDeck | None) -> bool:
    return is_slave_deck(deck) and bool(getattr(deck, "slave_filter_json", None))


def is_static_slave(deck: FlashcardDeck | None) -> bool:
    return is_slave_deck(deck) and not getattr(deck, "slave_filter_json", None)


def build_deck_cards_where(deck: FlashcardDeck) -> Any:
    """Return a SQLAlchemy boolean filter matching all effective cards in `deck`."""
    if is_dynamic_slave(deck):
        clauses = [Flashcard.deck_id == deck.master_deck_id]
        clauses.extend(build_dynamic_filter_clauses(deck.slave_filter_json))
        return and_(*clauses)
    if is_static_slave(deck):
        return Flashcard.id.in_(
            select(DeckCardLink.card_id).where(DeckCardLink.deck_id == deck.id)
        )
    return Flashcard.deck_id == deck.id


def get_deck_cards_stmt(deck: FlashcardDeck) -> Select[tuple[Flashcard]]:
    """Return an ordered Select(Flashcard) statement for standard, master, or slave decks."""
    if is_static_slave(deck):
        return (
            select(Flashcard)
            .join(DeckCardLink, DeckCardLink.card_id == Flashcard.id)
            .where(DeckCardLink.deck_id == deck.id)
            .order_by(
                func.coalesce(DeckCardLink.order_num, 2147483647).asc(),
                DeckCardLink.id.asc(),
            )
        )
    return (
        select(Flashcard)
        .where(build_deck_cards_where(deck))
        .order_by(
            func.coalesce(Flashcard.order_num, 2147483647).asc(),
            Flashcard.id.asc(),
        )
    )


async def get_deck_cards(db: AsyncSession, deck: FlashcardDeck) -> list[Flashcard]:
    res = await db.execute(get_deck_cards_stmt(deck))
    return list(res.scalars().all())


async def get_deck_card_ids(db: AsyncSession, deck: FlashcardDeck) -> list[int]:
    if is_static_slave(deck):
        stmt = (
            select(DeckCardLink.card_id)
            .where(DeckCardLink.deck_id == deck.id)
            .order_by(
                func.coalesce(DeckCardLink.order_num, 2147483647).asc(),
                DeckCardLink.id.asc(),
            )
        )
    else:
        stmt = (
            select(Flashcard.id)
            .where(build_deck_cards_where(deck))
            .order_by(
                func.coalesce(Flashcard.order_num, 2147483647).asc(),
                Flashcard.id.asc(),
            )
        )
    res = await db.execute(stmt)
    return list(res.scalars().all())


async def get_deck_card_count(db: AsyncSession, deck: FlashcardDeck) -> int:
    if is_static_slave(deck):
        stmt = select(func.count(DeckCardLink.id)).where(DeckCardLink.deck_id == deck.id)
    else:
        stmt = select(func.count(Flashcard.id)).where(build_deck_cards_where(deck))
    res = await db.execute(stmt)
    return int(res.scalar() or 0)


async def get_deck_card_counts_map(db: AsyncSession, decks: Iterable[FlashcardDeck]) -> dict[int, int]:
    """Compute effective card counts for a collection of decks efficiently."""
    deck_list = list(decks)
    if not deck_list:
        return {}

    counts: dict[int, int] = {d.id: 0 for d in deck_list}
    regular_ids = [d.id for d in deck_list if not is_slave_deck(d)]
    static_slave_ids = [d.id for d in deck_list if is_static_slave(d)]
    dynamic_slaves = [d for d in deck_list if is_dynamic_slave(d)]

    if regular_ids:
        res = await db.execute(
            select(Flashcard.deck_id, func.count(Flashcard.id))
            .where(Flashcard.deck_id.in_(regular_ids))
            .group_by(Flashcard.deck_id)
        )
        for did, cnt in res.all():
            counts[did] = int(cnt or 0)

    if static_slave_ids:
        res = await db.execute(
            select(DeckCardLink.deck_id, func.count(DeckCardLink.id))
            .where(DeckCardLink.deck_id.in_(static_slave_ids))
            .group_by(DeckCardLink.deck_id)
        )
        for did, cnt in res.all():
            counts[did] = int(cnt or 0)

    for d in dynamic_slaves:
        counts[d.id] = await get_deck_card_count(db, d)

    return counts


def get_effective_schema_deck_id(deck: FlashcardDeck) -> int:
    """For Slave decks, column schema / formulas are inherited from the Master deck."""
    if is_slave_deck(deck) and deck.master_deck_id:
        return deck.master_deck_id
    return deck.id
