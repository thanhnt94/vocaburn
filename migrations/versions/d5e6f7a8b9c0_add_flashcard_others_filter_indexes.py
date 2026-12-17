"""Add expression indexes for dynamic slave-deck JSON filters.

Homepage/dashboard resolves every dynamic slave deck (grammar by cấp_độ /
điểm_kết_hợp, listening/reading by category, lessons by unit). Without
these indexes each resolution scans the master deck and json_extracts the
multi-KB `others` column of every card, which on the small production VPS
could block a worker past the Gunicorn timeout.

Revision ID: d5e6f7a8b9c0
Revises: c4d5e6f7a8b9
Create Date: 2026-12-17
"""
from alembic import op

revision = "d5e6f7a8b9c0"
down_revision = "c4d5e6f7a8b9"
branch_labels = None
depends_on = None

_INDEXES = [
    ("ix_flashcards_deck_others_category", "category"),
    ("ix_flashcards_deck_others_cap_do", "cấp_độ"),
    ("ix_flashcards_deck_others_diem_ket_hop", "điểm_kết_hợp"),
    ("ix_flashcards_deck_others_unit", "unit"),
]


def upgrade() -> None:
    for name, key in _INDEXES:
        op.execute(
            f"CREATE INDEX IF NOT EXISTS {name} "
            f"ON flashcards (deck_id, json_extract(others, '$.\"{key}\"'))"
        )


def downgrade() -> None:
    for name, _key in _INDEXES:
        op.execute(f"DROP INDEX IF EXISTS {name}")
