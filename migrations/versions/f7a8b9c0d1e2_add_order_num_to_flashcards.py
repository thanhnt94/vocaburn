"""Add order_num column to flashcards for custom card ordering

Revision ID: f7a8b9c0d1e2
Revises: c2d3e4f5a6b7
Create Date: 2026-12-01 23:55:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = 'f7a8b9c0d1e2'
down_revision: Union[str, Sequence[str], None] = 'c2d3e4f5a6b7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    cols = [c['name'] for c in inspector.get_columns('flashcards')]

    if 'order_num' not in cols:
        with op.batch_alter_table('flashcards') as batch_op:
            batch_op.add_column(sa.Column('order_num', sa.Integer(), nullable=True))
            batch_op.create_index('ix_flashcards_order_num', ['order_num'], unique=False)


def downgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    cols = [c['name'] for c in inspector.get_columns('flashcards')]

    if 'order_num' in cols:
        with op.batch_alter_table('flashcards') as batch_op:
            batch_op.drop_index('ix_flashcards_order_num')
            batch_op.drop_column('order_num')
