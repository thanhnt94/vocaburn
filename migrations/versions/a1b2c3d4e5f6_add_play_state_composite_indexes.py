"""Add composite indexes for play-state and play-data queries

Revision ID: a1b2c3d4e5f6
Revises: f7a8b9c0d1e2
Create Date: 2026-12-03 23:58:00.000000

"""
from typing import Sequence, Union
from alembic import op

# revision identifiers, used by Alembic.
revision: str = 'a1b2c3d4e5f6'
down_revision: Union[str, Sequence[str], None] = 'f7a8b9c0d1e2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_index('ix_deck_attempts_user_deck', 'deck_attempts', ['user_id', 'deck_id'], unique=False, if_not_exists=True)
    op.create_index('ix_card_answers_attempt_card', 'card_answers', ['attempt_id', 'card_id'], unique=False, if_not_exists=True)
    op.create_index('ix_user_card_mastery_user_card', 'user_card_mastery', ['user_id', 'card_id'], unique=False, if_not_exists=True)
    op.create_index('ix_user_practice_stats_user_card', 'user_practice_stats', ['user_id', 'card_id'], unique=False, if_not_exists=True)


def downgrade() -> None:
    op.drop_index('ix_user_practice_stats_user_card', table_name='user_practice_stats', if_exists=True)
    op.drop_index('ix_user_card_mastery_user_card', table_name='user_card_mastery', if_exists=True)
    op.drop_index('ix_card_answers_attempt_card', table_name='card_answers', if_exists=True)
    op.drop_index('ix_deck_attempts_user_deck', table_name='deck_attempts', if_exists=True)
