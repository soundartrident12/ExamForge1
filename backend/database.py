from __future__ import annotations

from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy import text

from config import settings
from models import Base

engine = create_async_engine(
    settings.database_url,
    echo=False,
    pool_pre_ping=True,
)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


async def get_session() -> AsyncIterator[AsyncSession]:
    async with AsyncSessionLocal() as session:
        yield session


async def init_db() -> None:
    settings.ensure_directories()
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
        # Lightweight forward-compatible migration for existing local databases.
        # create_all() only creates missing tables; it does not add new columns.
        statements = (
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS difficulty VARCHAR(20) NOT NULL DEFAULT 'Balanced'",
            "ALTER TABLE question_papers ADD COLUMN IF NOT EXISTS difficulty VARCHAR(20) NOT NULL DEFAULT 'Balanced'",
            "ALTER TABLE questions ADD COLUMN IF NOT EXISTS bloom_level VARCHAR(2) NOT NULL DEFAULT 'K2'",
            "ALTER TABLE questions ADD COLUMN IF NOT EXISTS course_outcome VARCHAR(5) NOT NULL DEFAULT 'CO1'",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS logo_data TEXT",
            "ALTER TABLE question_papers ADD COLUMN IF NOT EXISTS logo_data TEXT",
            "ALTER TABLE document_units ADD COLUMN IF NOT EXISTS topics JSONB NOT NULL DEFAULT '[]'::jsonb",
            "ALTER TABLE question_papers ADD COLUMN IF NOT EXISTS selected_units JSONB NOT NULL DEFAULT '[]'::jsonb",
            "ALTER TABLE question_papers ADD COLUMN IF NOT EXISTS selected_topics JSONB NOT NULL DEFAULT '{}'::jsonb",
            "ALTER TABLE question_papers ADD COLUMN IF NOT EXISTS per_unit_pattern JSONB NOT NULL DEFAULT '[]'::jsonb",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS teacher_id UUID",
            "ALTER TABLE question_papers ADD COLUMN IF NOT EXISTS teacher_id UUID",
            "ALTER TABLE question_papers ADD COLUMN IF NOT EXISTS pattern_id UUID",
            "CREATE INDEX IF NOT EXISTS ix_documents_teacher_id ON documents (teacher_id)",
            "CREATE INDEX IF NOT EXISTS ix_question_papers_teacher_id ON question_papers (teacher_id)",
            # File-system storage metadata. Only relative paths are persisted.
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS stored_filename VARCHAR(255)",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS relative_file_path TEXT",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS mime_type VARCHAR(100) NOT NULL DEFAULT 'application/pdf'",
            "ALTER TABLE documents ALTER COLUMN stored_path DROP NOT NULL",
            "CREATE INDEX IF NOT EXISTS ix_documents_relative_file_path ON documents (relative_file_path)",
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_paper_documents_current "
            "ON paper_documents (paper_id, document_type) WHERE is_current",
            "UPDATE questions SET course_outcome = 'CO' || unit_number "
            "WHERE unit_number BETWEEN 1 AND 5",
        )
        for statement in statements:
            await connection.execute(text(statement))


async def dispose_db() -> None:
    await engine.dispose()
