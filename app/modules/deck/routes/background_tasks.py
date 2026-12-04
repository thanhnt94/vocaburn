from sqlalchemy import select, func, case, and_
from app.core.db import SessionLocal
from app.modules.deck.models import UserAnswer, DeckAttempt, UserDailyProgress, UserDeckGoal, UserCardMastery
from app.modules.gamification.models import UserGamification, Badge, UserBadge
from app.modules.gamification.interface import GamificationInterface
from app.modules.notification.interface import NotificationInterface

XP_BADGE_REWARDS = {
    "first_steps": 100,
    "streak_starter": 250,
    "streak_legend": 500,
    "perfect_score": 300,
    "speed_demon": 200,
    "goal_crusher": 400,
    "card_master": 500,
}

async def check_badges_async(user_id: int, time_spent: int, is_correct: bool, goal_streak: int = 0):
    async with SessionLocal() as db:
        user_gamify_res = await db.execute(select(UserGamification).where(UserGamification.user_id == user_id))
        user_gamify = user_gamify_res.scalar_one_or_none()
        if not user_gamify:
            user_gamify = UserGamification(user_id=user_id, xp=0, level=1, badges=[])
            db.add(user_gamify)
            await db.flush()

        ub_res = await db.execute(select(UserBadge.badge_id).where(UserBadge.user_id == user_id))
        already_earned = set(r[0] for r in ub_res.all()).union(set(user_gamify.badges or []))
        
        badges_res = await db.execute(select(Badge))
        all_badges = badges_res.scalars().all()
        unearned_badges = [b for b in all_badges if b.id not in already_earned]

        if not unearned_badges:
            return

        # Pre-compute needed badge metrics before loop (avoid N+1 queries)
        unearned_ids = {b.id for b in unearned_badges}
        need_ans_total = "first_steps" in unearned_ids
        need_fast = "speed_demon" in unearned_ids and time_spent > 0 and time_spent <= 5 and is_correct
        ans_total_cnt = 0
        fast_correct_cnt = 0
        if need_ans_total or need_fast:
            ans_agg = (await db.execute(
                select(
                    func.count(UserAnswer.id).label("total_ans"),
                    func.sum(case((and_(UserAnswer.is_correct == True, UserAnswer.active_time <= 5.0, UserAnswer.active_time > 0.0), 1), else_=0)).label("fast_cnt")
                )
                .join(DeckAttempt)
                .where(DeckAttempt.user_id == user_id)
            )).one_or_none()
            if ans_agg:
                ans_total_cnt = int(ans_agg.total_ans or 0)
                fast_correct_cnt = int(ans_agg.fast_cnt or 0)

        has_perfect_attempt = False
        if "perfect_score" in unearned_ids and is_correct:
            perf_attempt_res = await db.execute(
                select(DeckAttempt.id)
                .join(UserAnswer)
                .where(DeckAttempt.user_id == user_id)
                .group_by(DeckAttempt.id)
                .having(
                    and_(
                        func.count(UserAnswer.id) >= 5,
                        func.sum(case((UserAnswer.is_correct == True, 1), else_=0)) == func.count(UserAnswer.id)
                    )
                )
                .limit(1)
            )
            has_perfect_attempt = perf_attempt_res.first() is not None

        goal_completed_cnt = 0
        if "goal_crusher" in unearned_ids:
            goal_completed_res = await db.execute(
                select(func.count(UserDailyProgress.id)).where(
                    UserDailyProgress.goal_id.in_(
                        select(UserDeckGoal.id).where(UserDeckGoal.user_id == user_id)
                    ),
                    UserDailyProgress.is_target_met == True
                )
            )
            goal_completed_cnt = goal_completed_res.scalar() or 0

        mastered_cards_cnt = 0
        if "card_master" in unearned_ids and is_correct:
            mastered_cards_res = await db.execute(
                select(func.count(UserCardMastery.id)).where(
                    UserCardMastery.user_id == user_id,
                    UserCardMastery.box_level == 5
                )
            )
            mastered_cards_cnt = mastered_cards_res.scalar() or 0

        unlocked_any = False
        for badge in unearned_badges:
            should_unlock = False

            if badge.id == "first_steps":
                should_unlock = ans_total_cnt >= 1
            elif badge.id == "streak_starter":
                should_unlock = (user_gamify.streak_count or 0) >= 3 or goal_streak >= 3
            elif badge.id == "streak_legend":
                should_unlock = (user_gamify.streak_count or 0) >= 7 or goal_streak >= 7
            elif badge.id == "perfect_score":
                should_unlock = has_perfect_attempt
            elif badge.id == "speed_demon":
                should_unlock = need_fast and fast_correct_cnt >= 5
            elif badge.id == "goal_crusher":
                should_unlock = goal_completed_cnt >= 3
            elif badge.id == "card_master":
                should_unlock = is_correct and mastered_cards_cnt >= 10
            
            if should_unlock:
                unlocked_any = True
                db.add(UserBadge(user_id=user_id, badge_id=badge.id))
                new_badges = list(user_gamify.badges or [])
                if badge.id not in new_badges:
                    new_badges.append(badge.id)
                user_gamify.badges = new_badges
                
                xp_reward = XP_BADGE_REWARDS.get(badge.id, 150)
                await GamificationInterface.add_xp(db, user_id, xp_reward, source="badge_unlock")
                
                await NotificationInterface.send(
                    db, user_id,
                    f"🎉 ACHIEVEMENT UNLOCKED: {badge.name}!",
                    f"You unlocked the badge '{badge.name}' and earned +{xp_reward} XP! {badge.description}",
                    "achievement"
                )

        if unlocked_any:
            await db.commit()
