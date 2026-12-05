"""Add master-slave deck hierarchy and deck_card_links table

Revision ID: c4d5e6f7a8b9
Revises: 9b8c7d6e5f4a
Create Date: 2026-12-05 16:17:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = 'c4d5e6f7a8b9'
down_revision: Union[str, Sequence[str], None] = '9b8c7d6e5f4a'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('flashcard_decks') as batch_op:
        batch_op.add_column(sa.Column('deck_type', sa.String(length=20), nullable=False, server_default='standard'))
        batch_op.add_column(sa.Column('master_deck_id', sa.Integer(), nullable=True))
        batch_op.add_column(sa.Column('slave_filter_json', sa.JSON(), nullable=True))
        batch_op.create_foreign_key(
            'fk_flashcard_decks_master_deck_id',
            'flashcard_decks',
            ['master_deck_id'],
            ['id'],
            ondelete='SET NULL',
        )

    op.create_index('ix_flashcard_decks_deck_type', 'flashcard_decks', ['deck_type'], unique=False, if_not_exists=True)
    op.create_index('ix_flashcard_decks_master_deck_id', 'flashcard_decks', ['master_deck_id'], unique=False, if_not_exists=True)

    op.create_table(
        'deck_card_links',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('deck_id', sa.Integer(), nullable=False),
        sa.Column('card_id', sa.Integer(), nullable=False),
        sa.Column('order_num', sa.Integer(), nullable=True),
        sa.Column('added_at', sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['deck_id'], ['flashcard_decks.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['card_id'], ['flashcards.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('deck_id', 'card_id', name='uq_deck_card_link'),
    )
    op.create_index('ix_deck_card_links_deck_id', 'deck_card_links', ['deck_id'], unique=False, if_not_exists=True)
    op.create_index('ix_deck_card_links_card_id', 'deck_card_links', ['card_id'], unique=False, if_not_exists=True)
    op.create_index('ix_deck_card_links_deck_order', 'deck_card_links', ['deck_id', 'order_num'], unique=False, if_not_exists=True)


def downgrade() -> None:
    op.drop_index('ix_deck_card_links_deck_order', table_name='deck_card_links', if_exists=True)
    op.drop_index('ix_deck_card_links_card_id', table_name='deck_card_links', if_exists=True)
    op.drop_index('ix_deck_card_links_deck_id', table_name='deck_card_links', if_exists=True)
    op.drop_table('deck_card_links')

    op.drop_index('ix_flashcard_decks_master_deck_id', table_name='flashcard_decks', if_exists=True)
    op.drop_index('ix_flashcard_decks_deck_type', table_name='flashcard_decks', if_exists=True)

    with op.batch_alter_table('flashcard_decks') as batch_op:
        batch_op.drop_constraint('fk_flashcard_decks_master_deck_id', type_='foreignkey')
        batch_op.drop_column('slave_filter_json')
        batch_op.drop_column('master_deck_id')
        batch_op.drop_column('deck_type')
