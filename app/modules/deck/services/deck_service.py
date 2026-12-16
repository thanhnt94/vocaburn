from sqlalchemy import func, Integer, select, case, or_, delete
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from app.modules.deck.models import FlashcardDeck, Flashcard, Category, DeckCardLink
from app.modules.deck.schemas import DeckSchema, CardSchema
from app.modules.deck.services.deck_resolver import (
    get_deck_cards,
    get_deck_card_ids,
    get_deck_card_counts_map,
    is_slave_deck,
    is_static_slave,
)

class DeckService:
    @staticmethod
    async def create_deck(db: AsyncSession, deck_data: DeckSchema):
        db_deck = FlashcardDeck(
            title=deck_data.title,
            description=deck_data.description,
            category_id=deck_data.category_id,
            creator_id=deck_data.creator_id,
            cover_image=deck_data.cover_image,
            time_limit=deck_data.time_limit,
            is_active=deck_data.is_active,
            is_public=deck_data.is_public
        )
        db.add(db_deck)
        await db.commit()
        await db.refresh(db_deck)
        return db_deck

    @staticmethod
    async def add_card(db: AsyncSession, deck_id: int, card_data: CardSchema):
        db_card = Flashcard(
            deck_id=deck_id,
            content=card_data.content,
            front_audio_content=card_data.front_audio_content,
            back_audio_content=card_data.back_audio_content,
            front_audio_url=card_data.front_audio_url or card_data.audio,
            back_audio_url=card_data.back_audio_url,
            front_img=card_data.front_img,
            back_img=card_data.back_img,
            question_type=card_data.question_type,
            back=card_data.back or card_data.explanation,
            others=card_data.others
        )
        db.add(db_card)
        await db.commit()
        await db.refresh(db_card)
        return db_card

    @staticmethod
    async def bulk_add_cards(db: AsyncSession, deck_id: int, cards_data: list[CardSchema]):
        db_cards = []
        for c_data in cards_data:
            db_card = Flashcard(
                deck_id=deck_id,
                content=c_data.content,
                front_audio_content=c_data.front_audio_content,
                back_audio_content=c_data.back_audio_content,
                front_audio_url=c_data.front_audio_url or c_data.audio,
                back_audio_url=c_data.back_audio_url,
                front_img=c_data.front_img,
                back_img=c_data.back_img,
                question_type=c_data.question_type,
                back=c_data.back or c_data.explanation,
                others=c_data.others,
                formulas=getattr(c_data, "formulas", None)
            )
            db_cards.append(db_card)
            
        db.add_all(db_cards)
        await db.commit()
        return db_cards

    @staticmethod
    async def get_decks(db: AsyncSession, skip: int = 0, limit: int = 100):
        stmt = (
            select(FlashcardDeck)
            .options(selectinload(FlashcardDeck.tags), selectinload(FlashcardDeck.master_deck))
            .offset(skip)
            .limit(limit)
        )
        res = await db.execute(stmt)
        decks = list(res.scalars().all())
        counts_map = await get_deck_card_counts_map(db, decks)
        return [(d, counts_map.get(d.id, 0)) for d in decks]

    @staticmethod
    async def set_deck_tags(db: AsyncSession, deck_id: int, tag_names: list[str]):
        from app.modules.deck.models import Tag
        
        # 1. Get or create tags in a single batch query
        clean_names = list(dict.fromkeys(
            n.strip().upper() for n in tag_names if n and n.strip()
        ))
        tags = []
        if clean_names:
            existing_res = await db.execute(select(Tag).where(Tag.name.in_(clean_names)))
            existing_map = {t.name: t for t in existing_res.scalars().all()}
            new_tags = []
            for name in clean_names:
                tag = existing_map.get(name)
                if not tag:
                    tag = Tag(name=name)
                    db.add(tag)
                    new_tags.append(tag)
                tags.append(tag)
            if new_tags:
                await db.flush()
            
        # 2. Assign to deck
        result = await db.execute(select(FlashcardDeck).where(FlashcardDeck.id == deck_id).options(selectinload(FlashcardDeck.tags)))
        deck = result.scalar_one_or_none()
        if deck:
            deck.tags = tags
            await db.commit()
            return True
        return False

    @staticmethod
    async def get_deck_by_id(db: AsyncSession, deck_id: int):
        result = await db.execute(
            select(FlashcardDeck).where(FlashcardDeck.id == deck_id).options(
                selectinload(FlashcardDeck.tags),
                selectinload(FlashcardDeck.category)
            )
        )
        return result.scalar_one_or_none()

    @staticmethod
    async def get_deck_by_id_with_cards(db: AsyncSession, deck_id: int):
        result = await db.execute(
            select(FlashcardDeck).where(FlashcardDeck.id == deck_id).options(
                selectinload(FlashcardDeck.tags),
                selectinload(FlashcardDeck.category),
                selectinload(FlashcardDeck.master_deck),
            )
        )
        deck = result.scalar_one_or_none()
        if not deck:
            return None
        if is_slave_deck(deck):
            resolved_cards = await get_deck_cards(db, deck)
            deck.set_committed_cards = resolved_cards  # attach helper attribute
            from sqlalchemy.orm import attributes
            attributes.set_committed_value(deck, "cards", resolved_cards)
        else:
            await db.refresh(deck, attribute_names=["cards"])
        return deck

    @staticmethod
    async def get_deck_with_stats(db: AsyncSession, deck_id: int, user_id: int = None):
        from app.modules.deck.models import UserAnswer, Flashcard, DeckAttempt
        from sqlalchemy.orm import attributes

        result = await db.execute(
            select(FlashcardDeck).where(FlashcardDeck.id == deck_id).options(
                selectinload(FlashcardDeck.tags),
                selectinload(FlashcardDeck.master_deck),
            )
        )
        deck = result.scalar_one_or_none()
        if not deck:
            return None

        resolved_cards = await get_deck_cards(db, deck)
        attributes.set_committed_value(deck, "cards", resolved_cards)
        card_ids = [c.id for c in resolved_cards]
        if not card_ids:
            return deck

        # Get all stats for this deck's effective cards in one go
        stats_query = select(
            UserAnswer.card_id,
            func.count(UserAnswer.id).label("total"),
            func.sum(case((UserAnswer.is_correct == True, 1), else_=0)).label("correct"),
            func.avg(UserAnswer.active_time).label("avg_time"),
            func.sum(case((UserAnswer.rating == 1, 1), else_=0)).label("again_count"),
            func.sum(case((UserAnswer.rating == 2, 1), else_=0)).label("hard_count"),
            func.sum(case((UserAnswer.rating == 3, 1), else_=0)).label("good_count"),
            func.sum(case((UserAnswer.rating == 4, 1), else_=0)).label("easy_count")
        ).where(UserAnswer.card_id.in_(card_ids))
        
        if user_id:
            stats_query = stats_query.join(DeckAttempt, UserAnswer.attempt_id == DeckAttempt.id).where(DeckAttempt.user_id == user_id)
            
        stats_query = stats_query.group_by(UserAnswer.card_id)
        
        stats_results = await db.execute(stats_query)
        stats_map = {row.card_id: row for row in stats_results}
            
        # Assign stats to each card
        for q in deck.cards:
            row = stats_map.get(q.id)
            total = row.total if row else 0
            correct = row.correct if row else 0
            
            again = int(row.again_count or 0) if row else 0
            hard = int(row.hard_count or 0) if row else 0
            good = int(row.good_count or 0) if row else 0
            easy = int(row.easy_count or 0) if row else 0
            
            # Fallback for old rows lacking direct ratings
            total_rated = again + hard + good + easy
            if total > total_rated:
                missing_correct = max(0, correct - (good + easy + hard))
                missing_incorrect = max(0, (total - correct) - again)
                good += missing_correct
                again += missing_incorrect
                
            q.stats = {
                "total": total,
                "correct": correct,
                "wrong": total - correct,
                "avg_time": round(row.avg_time if row else 0, 1),
                "again_count": again,
                "hard_count": hard,
                "good_count": good,
                "easy_count": easy
            }
        
        return deck

    @staticmethod
    async def get_today_review(db: AsyncSession, user_id: int, tz_offset: int = 0):
        import math
        from datetime import datetime, timedelta
        from sqlalchemy import select, func, or_
        from app.modules.deck.models import DeckAttempt, UserDeckGoal, UserDailyProgress, UserCardMastery, Flashcard, FlashcardDeck
        from app.modules.stats.models import UserDailyStats
        
        if not user_id:
            return {
                "due_cards_count": 0,
                "decks_summary": [],
                "streak_at_risk": False,
                "estimated_minutes": 0
            }

        # 1. Get interacted deck ids (not archived)
        interaction_res = await db.execute(
            select(DeckAttempt.deck_id).where(
                DeckAttempt.user_id == user_id,
                DeckAttempt.is_archived == False
            ).distinct()
        )
        my_deck_ids = {r[0] for r in interaction_res.all()}
        
        # 2. Get active goal deck ids
        goal_res = await db.execute(
            select(UserDeckGoal).options(selectinload(UserDeckGoal.deck)).where(
                UserDeckGoal.user_id == user_id,
                UserDeckGoal.status == "active"
            )
        )
        active_goals = goal_res.scalars().all()
        goal_deck_ids = {goal.deck_id for goal in active_goals}
        
        # All active decks the user is learning/reviewing
        active_deck_ids = my_deck_ids | goal_deck_ids
        
        if not active_deck_ids:
            return {
                "due_cards_count": 0,
                "decks_summary": [],
                "streak_at_risk": False,
                "estimated_minutes": 0
            }
            
        now_utc = datetime.utcnow()
        now_local = now_utc - timedelta(minutes=tz_offset)
        today_str = now_local.strftime("%Y-%m-%d")
        
        # Fetch active goal configurations (map deck_id -> goal)
        goals_map = {goal.deck_id: goal for goal in active_goals}
        
        # Bulk query daily progress for active goals
        goal_ids = [goal.id for goal in active_goals]
        progress_map = {}
        if goal_ids:
            prog_res = await db.execute(
                select(UserDailyProgress).where(
                    UserDailyProgress.goal_id.in_(goal_ids),
                    UserDailyProgress.date == today_str
                )
            )
            progress_map = {p.goal_id: p for p in prog_res.scalars().all()}
            
        # --- BULK OPTIMIZATION QUERIES ---
        # 1. Fetch titles, covers, and deck_type metadata for all active decks
        deck_meta_res = await db.execute(
            select(FlashcardDeck).where(FlashcardDeck.id.in_(active_deck_ids))
        )
        active_decks = list(deck_meta_res.scalars().all())
        deck_titles_map = {d.id: d.title for d in active_decks}
        deck_covers_map = {d.id: d.cover_image for d in active_decks}
        regular_deck_ids = [d.id for d in active_decks if not is_slave_deck(d)]
        slave_decks_list = [d for d in active_decks if is_slave_deck(d)]

        total_cards_map = {}
        due_reviews_map = {}
        learned_map = {}

        if regular_deck_ids:
            # 2. Count total cards in regular/master decks in bulk
            total_cards_stmt = select(Flashcard.deck_id, func.count(Flashcard.id)).where(
                Flashcard.deck_id.in_(regular_deck_ids)
            ).group_by(Flashcard.deck_id)
            total_cards_res = await db.execute(total_cards_stmt)
            for did, cnt in total_cards_res.all():
                total_cards_map[did] = cnt

            # 3. Count FSRS due reviews in bulk
            due_reviews_stmt = select(Flashcard.deck_id, func.count(UserCardMastery.id)).join(
                UserCardMastery, UserCardMastery.card_id == Flashcard.id
            ).where(
                Flashcard.deck_id.in_(regular_deck_ids),
                UserCardMastery.user_id == user_id,
                or_(UserCardMastery.is_ignored == False, UserCardMastery.is_ignored.is_(None)),
                UserCardMastery.due <= now_utc
            ).group_by(Flashcard.deck_id)
            due_reviews_res = await db.execute(due_reviews_stmt)
            for did, cnt in due_reviews_res.all():
                due_reviews_map[did] = cnt

            # 4. Count total attempted/learned cards in bulk
            learned_stmt = select(Flashcard.deck_id, func.count(UserCardMastery.id)).join(
                UserCardMastery, UserCardMastery.card_id == Flashcard.id
            ).where(
                Flashcard.deck_id.in_(regular_deck_ids),
                UserCardMastery.user_id == user_id,
                or_(UserCardMastery.is_ignored == False, UserCardMastery.is_ignored.is_(None))
            ).group_by(Flashcard.deck_id)
            learned_res = await db.execute(learned_stmt)
            for did, cnt in learned_res.all():
                learned_map[did] = cnt

        if slave_decks_list:
            from app.modules.deck.models import DeckCardLink
            from app.modules.deck.services.deck_resolver import is_static_slave, get_deck_card_ids
            static_slaves = [sd for sd in slave_decks_list if is_static_slave(sd)]
            dynamic_slaves = [sd for sd in slave_decks_list if not is_static_slave(sd)]
            slave_cids_map: dict[int, set[int]] = {sd.id: set() for sd in slave_decks_list}
            if static_slaves:
                s_link_rows = (await db.execute(
                    select(DeckCardLink.deck_id, DeckCardLink.card_id)
                    .where(DeckCardLink.deck_id.in_([sd.id for sd in static_slaves]))
                )).all()
                for d_id, c_id in s_link_rows:
                    slave_cids_map[d_id].add(c_id)
            for ds in dynamic_slaves:
                slave_cids_map[ds.id] = set(await get_deck_card_ids(db, ds))

            all_slave_cids = set().union(*slave_cids_map.values())
            slave_due_cids: set[int] = set()
            slave_learned_cids: set[int] = set()
            if all_slave_cids:
                m_rows = (await db.execute(
                    select(UserCardMastery.card_id, UserCardMastery.due)
                    .where(
                        UserCardMastery.card_id.in_(all_slave_cids),
                        UserCardMastery.user_id == user_id,
                        or_(UserCardMastery.is_ignored == False, UserCardMastery.is_ignored.is_(None)),
                    )
                )).all()
                for cid, due_dt in m_rows:
                    slave_learned_cids.add(cid)
                    if due_dt is not None and due_dt <= now_utc:
                        slave_due_cids.add(cid)

            for s_deck in slave_decks_list:
                s_cids = slave_cids_map.get(s_deck.id, set())
                total_cards_map[s_deck.id] = len(s_cids)
                due_reviews_map[s_deck.id] = sum(1 for cid in s_cids if cid in slave_due_cids)
                learned_map[s_deck.id] = sum(1 for cid in s_cids if cid in slave_learned_cids)
        
        decks_summary = []
        total_due_review = 0
        total_due_new = 0
        
        for deck_id in active_deck_ids:
            deck_title = deck_titles_map.get(deck_id) or f"Deck {deck_id}"
            deck_cover = deck_covers_map.get(deck_id)
            total_cards = total_cards_map.get(deck_id, 0)
            due_reviews_count = due_reviews_map.get(deck_id, 0)
            learned_count = learned_map.get(deck_id, 0)
            unattempted_count = max(0, total_cards - learned_count)
            
            # Determine due new count under active goal
            due_new_count = 0
            goal = goals_map.get(deck_id)
            if goal:
                progress = progress_map.get(goal.id)
                done_today = progress.count_done if progress else 0
                due_new_count = max(0, goal.daily_target - done_today)
                # Cap at the actual number of unattempted cards in the deck
                due_new_count = min(due_new_count, unattempted_count)
                
            if due_reviews_count > 0 or due_new_count > 0:
                decks_summary.append({
                    "deck_id": deck_id,
                    "title": deck_title,
                    "cover_image": deck_cover,
                    "total_cards": total_cards,
                    "learned_cards": learned_count,
                    "due_count": due_reviews_count,
                    "new_count": due_new_count
                })
                total_due_review += due_reviews_count
                total_due_new += due_new_count
                
        # Check if daily activity exists for today in UserDailyStats
        today_start = datetime(now_local.year, now_local.month, now_local.day)
        today_end = today_start + timedelta(days=1)
        stat_res = await db.execute(
            select(UserDailyStats).where(
                UserDailyStats.user_id == user_id,
                UserDailyStats.date >= today_start,
                UserDailyStats.date < today_end,
                or_(UserDailyStats.questions_attempted > 0, UserDailyStats.is_frozen == True)
            )
        )
        has_activity_today = stat_res.scalars().first() is not None
        
        # Calculate estimated minutes
        estimated_minutes = math.ceil((total_due_review * 15 + total_due_new * 30) / 60)
        if (total_due_review + total_due_new) > 0 and estimated_minutes == 0:
            estimated_minutes = 1
            
        due_cards_count = total_due_review + total_due_new
        streak_at_risk = not has_activity_today and (due_cards_count > 0 or len(active_goals) > 0)
        
        return {
            "due_cards_count": due_cards_count,
            "decks_summary": decks_summary,
            "streak_at_risk": streak_at_risk,
            "estimated_minutes": estimated_minutes
        }

    @staticmethod
    async def create_slave_deck(
        db: AsyncSession,
        master_id: int,
        title: str,
        creator_id: int,
        description: str | None = None,
        mode: str = "static",
        card_ids: list[int] | None = None,
        filter_rules: dict | None = None,
        is_public: bool | None = None,
    ) -> FlashcardDeck:
        master = await db.get(FlashcardDeck, master_id)
        if not master:
            raise ValueError("Master deck not found")
        # If creating from a slave deck, resolve up to its root master
        if is_slave_deck(master) and master.master_deck_id:
            master = await db.get(FlashcardDeck, master.master_deck_id)
            if not master:
                raise ValueError("Root master deck not found")

        if master.deck_type == "standard":
            master.deck_type = "master"

        slave = FlashcardDeck(
            title=title.strip(),
            description=description if description is not None else f"Linked from {master.title}",
            category_id=master.category_id,
            creator_id=creator_id,
            cover_image=master.cover_image,
            time_limit=master.time_limit,
            is_active=True,
            is_public=master.is_public if is_public is None else is_public,
            practice_settings=master.practice_settings,
            deck_type="slave",
            master_deck_id=master.id,
            slave_filter_json=filter_rules if mode == "dynamic" else None,
        )
        db.add(slave)
        await db.flush()

        if mode == "static":
            clean_ids = list(dict.fromkeys(int(cid) for cid in (card_ids or [])))
            if clean_ids:
                # Verify cards belong to the master deck
                valid_res = await db.execute(
                    select(Flashcard.id).where(
                        Flashcard.deck_id == master.id,
                        Flashcard.id.in_(clean_ids),
                    )
                )
                valid_set = set(valid_res.scalars().all())
                links = [
                    DeckCardLink(deck_id=slave.id, card_id=cid, order_num=idx + 1)
                    for idx, cid in enumerate(clean_ids)
                    if cid in valid_set
                ]
                if links:
                    db.add_all(links)

        await db.commit()
        await db.refresh(slave)
        return slave

    @staticmethod
    async def link_cards_to_slave(db: AsyncSession, slave_id: int, card_ids: list[int]) -> int:
        slave = await db.get(FlashcardDeck, slave_id)
        if not slave or not is_static_slave(slave):
            raise ValueError("Target deck must be a static slave deck")

        clean_ids = list(dict.fromkeys(int(cid) for cid in card_ids))
        if not clean_ids:
            return 0

        valid_res = await db.execute(
            select(Flashcard.id).where(
                Flashcard.deck_id == slave.master_deck_id,
                Flashcard.id.in_(clean_ids),
            )
        )
        valid_set = set(valid_res.scalars().all())

        existing_res = await db.execute(
            select(DeckCardLink.card_id).where(DeckCardLink.deck_id == slave_id)
        )
        existing_set = set(existing_res.scalars().all())

        max_ord_res = await db.execute(
            select(func.coalesce(func.max(DeckCardLink.order_num), 0)).where(DeckCardLink.deck_id == slave_id)
        )
        next_order = int(max_ord_res.scalar() or 0) + 1

        new_links = []
        for cid in clean_ids:
            if cid in valid_set and cid not in existing_set:
                new_links.append(DeckCardLink(deck_id=slave_id, card_id=cid, order_num=next_order))
                next_order += 1

        if new_links:
            db.add_all(new_links)
            await db.commit()
        return len(new_links)

    @staticmethod
    async def unlink_card_from_slave(db: AsyncSession, slave_id: int, card_id: int) -> bool:
        slave = await db.get(FlashcardDeck, slave_id)
        if not slave or not is_static_slave(slave):
            raise ValueError("Target deck must be a static slave deck")
        res = await db.execute(
            delete(DeckCardLink).where(
                DeckCardLink.deck_id == slave_id,
                DeckCardLink.card_id == card_id,
            )
        )
        await db.commit()
        return (res.rowcount or 0) > 0

    @staticmethod
    async def merge_decks_to_master(
        db: AsyncSession,
        source_deck_ids: list[int],
        target_title: str,
        creator_id: int,
        description: str | None = None,
        keep_sources_as_slaves: bool = True,
    ) -> dict:
        clean_ids = list(dict.fromkeys(int(did) for did in source_deck_ids))
        if len(clean_ids) < 2:
            raise ValueError("Select at least 2 decks to merge into a Master deck")

        decks_res = await db.execute(
            select(FlashcardDeck).where(FlashcardDeck.id.in_(clean_ids))
        )
        decks_map = {d.id: d for d in decks_res.scalars().all()}
        if len(decks_map) != len(clean_ids):
            raise ValueError("One or more source decks were not found")

        ordered_sources = [decks_map[did] for did in clean_ids]
        for d in ordered_sources:
            if is_slave_deck(d):
                raise ValueError(f"Deck '{d.title}' is already a Slave deck and cannot be merged directly")

        # Validate schema compatibility via sample cards' `others` keys
        schema_sets: list[set[str]] = []
        for d in ordered_sources:
            sample_res = await db.execute(
                select(Flashcard.others).where(Flashcard.deck_id == d.id).limit(5)
            )
            keys: set[str] = set()
            for (oth,) in sample_res.all():
                if isinstance(oth, dict):
                    keys.update(oth.keys())
            schema_sets.append(keys)

        non_empty = [s for s in schema_sets if s]
        if len(non_empty) >= 2:
            base_keys = non_empty[0]
            for idx, s in enumerate(non_empty[1:], start=1):
                overlap = len(base_keys & s)
                union = len(base_keys | s)
                if union > 0 and (overlap / union) < 0.5:
                    raise ValueError(
                        f"Deck schemas do not match well enough to merge cleanly (overlap {overlap}/{union})"
                    )

        first_deck = ordered_sources[0]
        master = FlashcardDeck(
            title=target_title.strip(),
            description=description or f"Master deck merged from {', '.join(d.title for d in ordered_sources)}",
            category_id=first_deck.category_id,
            creator_id=creator_id,
            cover_image=first_deck.cover_image,
            time_limit=first_deck.time_limit,
            is_active=True,
            is_public=first_deck.is_public,
            practice_settings=first_deck.practice_settings,
            deck_type="master",
        )
        db.add(master)
        await db.flush()

        # Re-point flashcards.deck_id to master while preserving flashcards.id (keeps all FSRS & Notes intact)
        running_order = 1
        moved_total = 0
        for src in ordered_sources:
            cards_res = await db.execute(
                select(Flashcard)
                .where(Flashcard.deck_id == src.id)
                .order_by(func.coalesce(Flashcard.order_num, 2147483647).asc(), Flashcard.id.asc())
            )
            src_cards = list(cards_res.scalars().all())
            for idx, card in enumerate(src_cards):
                card.deck_id = master.id
                card.order_num = running_order
                running_order += 1
                moved_total += 1
                if keep_sources_as_slaves:
                    db.add(DeckCardLink(deck_id=src.id, card_id=card.id, order_num=idx + 1))

            if keep_sources_as_slaves:
                src.deck_type = "slave"
                src.master_deck_id = master.id
                src.slave_filter_json = None

        await db.commit()
        await db.refresh(master)
        return {
            "master_deck_id": master.id,
            "master_title": master.title,
            "moved_cards": moved_total,
            "slave_deck_ids": [d.id for d in ordered_sources] if keep_sources_as_slaves else [],
        }
