from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, update, case, and_, or_
from .models import UserDailyStats
from datetime import datetime, date, timedelta
from typing import Optional

class StatsInterface:
    @staticmethod
    async def record_activity(
        db: AsyncSession, 
        user_id: int, 
        is_correct: bool, 
        time_spent: int, 
        local_date_str: Optional[str] = None, 
        tz_offset: Optional[int] = None,
        commit: bool = True
    ):
        if local_date_str:
            try:
                local_dt = date.fromisoformat(str(local_date_str)[:10])
            except ValueError:
                local_dt = datetime.utcnow().date()
        else:
            if tz_offset is None:
                tz_offset = 0
            now_utc = datetime.utcnow()
            now_local = now_utc - timedelta(minutes=tz_offset)
            local_dt = now_local.date()
            
        today = datetime.combine(local_dt, datetime.min.time())

        # Atomic increment of today's row. There is no unique constraint on
        # (user_id, date), so target a single row id and insert only when the
        # update matched nothing.
        correct_delta = 1 if is_correct else 0
        attempted_expr = func.coalesce(UserDailyStats.questions_attempted, 0) + 1
        correct_expr = func.coalesce(UserDailyStats.correct_answers, 0) + correct_delta
        target_id = (
            select(UserDailyStats.id)
            .where(UserDailyStats.user_id == user_id, UserDailyStats.date == today)
            .order_by(UserDailyStats.id.asc())
            .limit(1)
            .scalar_subquery()
        )
        stats = (await db.execute(
            update(UserDailyStats)
            .where(UserDailyStats.id == target_id)
            .values(
                questions_attempted=attempted_expr,
                correct_answers=correct_expr,
                total_time_seconds=func.coalesce(UserDailyStats.total_time_seconds, 0) + time_spent,
                accuracy=correct_expr * 100.0 / attempted_expr,
                is_active=True,
            )
            .returning(UserDailyStats)
        )).scalars().first()

        if stats is None:
            stats = UserDailyStats(
                user_id=user_id,
                date=today,
                questions_attempted=1,
                correct_answers=correct_delta,
                total_time_seconds=time_spent,
                accuracy=correct_delta * 100.0,
                is_active=True
            )
            db.add(stats)

        if commit:
            await db.commit()
        else:
            await db.flush()
        return stats

    @staticmethod
    async def revert_activity(
        db: AsyncSession, 
        user_id: int, 
        is_correct: bool, 
        time_spent: int, 
        local_date_str: Optional[str] = None, 
        tz_offset: Optional[int] = None,
        commit: bool = True
    ):
        if local_date_str:
            try:
                local_dt = date.fromisoformat(str(local_date_str)[:10])
            except ValueError:
                local_dt = datetime.utcnow().date()
        else:
            if tz_offset is None:
                tz_offset = 0
            now_utc = datetime.utcnow()
            now_local = now_utc - timedelta(minutes=tz_offset)
            local_dt = now_local.date()
            
        today = datetime.combine(local_dt, datetime.min.time())

        correct_delta = 1 if is_correct else 0
        attempted_expr = func.max(0, func.coalesce(UserDailyStats.questions_attempted, 0) - 1)
        correct_expr = func.max(0, func.coalesce(UserDailyStats.correct_answers, 0) - correct_delta)
        target_id = (
            select(UserDailyStats.id)
            .where(UserDailyStats.user_id == user_id, UserDailyStats.date == today)
            .order_by(UserDailyStats.id.asc())
            .limit(1)
            .scalar_subquery()
        )
        stats = (await db.execute(
            update(UserDailyStats)
            .where(UserDailyStats.id == target_id)
            .values(
                questions_attempted=attempted_expr,
                correct_answers=correct_expr,
                total_time_seconds=func.max(0, func.coalesce(UserDailyStats.total_time_seconds, 0) - time_spent),
                accuracy=case((attempted_expr > 0, correct_expr * 100.0 / attempted_expr), else_=0.0),
                is_active=case(
                    (and_(attempted_expr == 0, or_(UserDailyStats.is_frozen == False, UserDailyStats.is_frozen.is_(None))), False),
                    else_=UserDailyStats.is_active,
                ),
            )
            .returning(UserDailyStats)
        )).scalars().first()
        if stats is not None:
            if commit:
                await db.commit()
            else:
                await db.flush()
            return stats
        return None

    @staticmethod
    async def get_user_summary(db: AsyncSession, user_id: int):
        # Aggregate all-time stats
        result = await db.execute(
            select(
                func.sum(UserDailyStats.questions_attempted).label("total_questions"),
                func.avg(UserDailyStats.accuracy).label("avg_accuracy"),
                func.sum(UserDailyStats.total_time_seconds).label("total_time")
            ).where(UserDailyStats.user_id == user_id)
        )
        summary = result.first()
        
        return {
            "total_questions": summary.total_questions or 0,
            "avg_accuracy": round(summary.avg_accuracy or 0, 1),
            "total_time_hours": round((summary.total_time or 0) / 3600, 1)
        }
