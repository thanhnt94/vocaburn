from __future__ import annotations

import json
from typing import Any, Iterable
from sqlalchemy import Select, and_, func, literal_column, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.deck.models import DeckCardLink, Flashcard, FlashcardDeck


def _json_path(key: str) -> str:
    """Build a SQLite-safe JSON path for arbitrary keys (including Unicode/spaces)."""
    escaped = str(key).replace('"', '\\"')
    return f'$."{escaped}"'


def _json_extract(key: str):
    """json_extract with a literal path so SQLite can match expression indexes.

    A bound parameter for the path (`json_extract(others, ?)`) prevents the
    planner from using indexes on `json_extract(others, '$."category"')`,
    forcing a scan of every card's `others` JSON.
    """
    path = _json_path(key).replace("'", "''")
    return func.json_extract(Flashcard.others, literal_column(f"'{path}'"))


def build_dynamic_filter_clauses(filter_json: dict[str, Any] | None) -> list[Any]:
    """Translate a slave_filter_json dict into SQLAlchemy WHERE clauses on Flashcard."""
    if not filter_json or not isinstance(filter_json, dict):
        return []

    clauses: list[Any] = []

    # Direct unit shortcut (also supported inside others_filters)
    unit_val = filter_json.get("unit")
    if unit_val:
        unit_expr = _json_extract("unit")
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
            expr = _json_extract(key)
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

    # One count query per distinct dynamic definition (master + filter),
    # rather than one query per slave deck sharing that definition.
    dynamic_groups: dict[tuple[int, str], list[FlashcardDeck]] = {}
    for d in dynamic_slaves:
        key = (d.master_deck_id, json.dumps(d.slave_filter_json, sort_keys=True, ensure_ascii=False, default=str))
        dynamic_groups.setdefault(key, []).append(d)
    for group in dynamic_groups.values():
        cnt = await get_deck_card_count(db, group[0])
        for d in group:
            counts[d.id] = cnt

    return counts


async def get_slave_card_ids_map(
    db: AsyncSession, decks: Iterable[FlashcardDeck]
) -> dict[int, set[int]]:
    """Bulk-resolve effective card IDs for slave decks.

    Static slaves are resolved in a single query. Dynamic slaves sharing the
    same master deck and filter definition share a single query; only truly
    distinct dynamic definitions need separate queries.
    """
    # Dedupe by deck id: callers may pass the same deck from several lists.
    slaves = {d.id: d for d in decks if is_slave_deck(d)}
    result: dict[int, set[int]] = {deck_id: set() for deck_id in slaves}
    if not slaves:
        return result

    static_ids = [d.id for d in slaves.values() if is_static_slave(d)]
    if static_ids:
        rows = (await db.execute(
            select(DeckCardLink.deck_id, DeckCardLink.card_id)
            .where(DeckCardLink.deck_id.in_(static_ids))
        )).all()
        for deck_id, card_id in rows:
            result[deck_id].add(card_id)

    dynamic = [d for d in slaves.values() if is_dynamic_slave(d)]

    def _conditions(deck: FlashcardDeck):
        """Normalize simple JSON equality filters; None means use fallback."""
        spec = deck.slave_filter_json
        if not isinstance(spec, dict) or spec.get("search") or spec.get("question_type"):
            return None
        conditions = []
        unit_val = spec.get("unit")
        if unit_val:
            values = unit_val if isinstance(unit_val, list) else [unit_val]
            clean = tuple(str(v) for v in values if v is not None and str(v) != "")
            if clean:
                conditions.append(("unit", clean))
        others_filters = spec.get("others_filters")
        if others_filters is not None and not isinstance(others_filters, dict):
            return None
        if isinstance(others_filters, dict):
            for key, val in others_filters.items():
                if val is None or val == "" or val == []:
                    continue
                values = val if isinstance(val, list) else [val]
                clean = tuple(str(v) for v in values if v is not None and str(v) != "")
                if clean:
                    conditions.append((str(key), clean))
        return tuple(conditions)

    # Resolve all simple dynamic slaves for a master in ONE scan of that
    # master, extracting every referenced JSON key at once. The previous
    # shape ran one json_extract scan per distinct slave definition; on the
    # homepage that meant repeatedly scanning large master decks (and their
    # multi-KB `others` JSON) for every level/category slave.
    by_master: dict[int, list[tuple[FlashcardDeck, tuple]]] = {}
    fallback: list[FlashcardDeck] = []
    for deck in dynamic:
        conditions = _conditions(deck)
        if conditions is None:
            fallback.append(deck)
        else:
            by_master.setdefault(deck.master_deck_id, []).append((deck, conditions))

    # Keys with expression indexes (see migration d5e6f7a8b9c0): equality
    # lookups per slave are far cheaper than scanning the master, because
    # the index avoids reading every card's multi-KB `others` JSON.
    indexed_keys = {"category", "cấp_độ", "điểm_kết_hợp", "unit"}
    for master_id, entries in by_master.items():
        keys = sorted({key for _, conditions in entries for key, _ in conditions})
        if keys and all(key in indexed_keys for key in keys):
            for deck, conditions in entries:
                clauses = [Flashcard.deck_id == master_id]
                for key, values in conditions:
                    expr = _json_extract(key)
                    clauses.append(expr.in_(values) if len(values) > 1 else expr == values[0])
                rows = (await db.execute(select(Flashcard.id).where(and_(*clauses)))).scalars().all()
                result[deck.id] = set(rows)
            continue
        columns = [Flashcard.id] + [
            _json_extract(key).label(f"k{i}")
            for i, key in enumerate(keys)
        ]
        rows = (await db.execute(
            select(*columns).where(Flashcard.deck_id == master_id)
        )).all()
        key_index = {key: i + 1 for i, key in enumerate(keys)}
        for row in rows:
            card_id = row[0]
            for deck, conditions in entries:
                if all(
                    row[key_index[key]] is not None
                    and str(row[key_index[key]]) in values
                    for key, values in conditions
                ):
                    result[deck.id].add(card_id)

    dynamic_groups: dict[tuple[int, str], list[FlashcardDeck]] = {}
    for d in fallback:
        key = (d.master_deck_id, json.dumps(d.slave_filter_json, sort_keys=True, ensure_ascii=False, default=str))
        dynamic_groups.setdefault(key, []).append(d)
    for group in dynamic_groups.values():
        ids = set(await get_deck_card_ids(db, group[0]))
        for d in group:
            result[d.id] = set(ids)
    return result


async def get_slave_progress_map(
    db: AsyncSession,
    decks: Iterable[FlashcardDeck],
    user_id: int,
    due_before: Any = None,
) -> dict[int, dict[str, int]]:
    """Bulk total/learned/mastered(/due) counts for slave decks.

    Card IDs are resolved once via get_slave_card_ids_map and mastery is
    fetched in a single query for the union of those IDs, replacing the
    former per-slave ID query + per-slave mastery query pattern.
    """
    from app.modules.deck.models import UserCardMastery

    ids_map = await get_slave_card_ids_map(db, decks)
    progress = {
        deck_id: {"total": len(ids), "learned": 0, "mastered": 0, "due": 0}
        for deck_id, ids in ids_map.items()
    }
    all_ids: set[int] = set().union(*ids_map.values()) if ids_map else set()
    if not all_ids or not user_id:
        return progress

    rows = (await db.execute(
        select(UserCardMastery.card_id, UserCardMastery.box_level, UserCardMastery.due)
        .where(
            UserCardMastery.user_id == user_id,
            UserCardMastery.card_id.in_(all_ids),
            or_(UserCardMastery.is_ignored == False, UserCardMastery.is_ignored.is_(None)),
        )
    )).all()
    mastery = {card_id: (box_level or 0, due) for card_id, box_level, due in rows}
    for deck_id, ids in ids_map.items():
        learned = mastered = due_count = 0
        for card_id in ids:
            entry = mastery.get(card_id)
            if entry is None:
                continue
            learned += 1
            if entry[0] >= 4:
                mastered += 1
            if due_before is not None and entry[1] is not None and entry[1] <= due_before:
                due_count += 1
        progress[deck_id].update(learned=learned, mastered=mastered, due=due_count)
    return progress


def get_effective_schema_deck_id(deck: FlashcardDeck) -> int:
    """For Slave decks, column schema / formulas are inherited from the Master deck."""
    if is_slave_deck(deck) and deck.master_deck_id:
        return deck.master_deck_id
    return deck.id
