from __future__ import annotations

import re
from collections.abc import AsyncIterator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy import text

from config import settings
from models import Base

_SCHEMA_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_connect_args: dict[str, object] = {}
if settings.database_schema:
    if not _SCHEMA_RE.match(settings.database_schema):
        raise ValueError(f"Invalid database_schema: {settings.database_schema!r}")
    _connect_args["server_settings"] = {"search_path": settings.database_schema}

engine = create_async_engine(
    settings.database_url,
    echo=False,
    pool_pre_ping=True,
    connect_args=_connect_args,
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
        if settings.database_schema:
            await connection.execute(
                text(f'CREATE SCHEMA IF NOT EXISTS "{settings.database_schema}"')
            )
            await connection.execute(
                text(f'SET LOCAL search_path TO "{settings.database_schema}"')
            )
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
            # Shared Syllabus Library lifecycle (additive, existing rows stay ready).
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS extraction_status VARCHAR(20) NOT NULL DEFAULT 'ready'",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS extraction_error TEXT",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS upload_token VARCHAR(100)",
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_documents_teacher_upload_token "
            "ON documents (teacher_id, upload_token) WHERE upload_token IS NOT NULL",
            "ALTER TABLE documents ALTER COLUMN stored_path DROP NOT NULL",
            "CREATE INDEX IF NOT EXISTS ix_documents_relative_file_path ON documents (relative_file_path)",
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_paper_documents_current "
            "ON paper_documents (paper_id, document_type) WHERE is_current",
            "UPDATE questions SET course_outcome = 'CO' || unit_number "
            "WHERE unit_number BETWEEN 1 AND 5",
            # PRACTICE QUIZ TABLES
            "ALTER TABLE practice_quizzes ADD COLUMN IF NOT EXISTS quiz_mode VARCHAR(20) NOT NULL DEFAULT 'Practice Mode'",
            "ALTER TABLE practice_quizzes ADD COLUMN IF NOT EXISTS timer_seconds INTEGER",
            "ALTER TABLE quiz_attempts ADD COLUMN IF NOT EXISTS time_taken_seconds INTEGER",
            "ALTER TABLE quiz_attempts ADD COLUMN IF NOT EXISTS marked_for_review JSONB NOT NULL DEFAULT '[]'::jsonb",
            "ALTER TABLE study_plan_tasks ADD COLUMN IF NOT EXISTS start_minute INTEGER",
            "ALTER TABLE study_plan_tasks ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ",
            # VIDEO GENERATION TABLE
            """CREATE TABLE IF NOT EXISTS video_generations (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
                document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                title VARCHAR(200) NOT NULL,
                scope JSONB NOT NULL DEFAULT '{}',
                duration_seconds INTEGER NOT NULL DEFAULT 120,
                language VARCHAR(20) NOT NULL DEFAULT 'English',
                voice_gender VARCHAR(10) NOT NULL DEFAULT 'Male',
                animation_style VARCHAR(30) NOT NULL DEFAULT 'Animated Classroom',
                subtitles_enabled BOOLEAN NOT NULL DEFAULT TRUE,
                status VARCHAR(30) NOT NULL DEFAULT 'queued',
                progress INTEGER NOT NULL DEFAULT 0,
                current_stage VARCHAR(100) NOT NULL DEFAULT 'Initializing...',
                error_message TEXT,
                video_path TEXT,
                video_duration INTEGER,
                video_file_size INTEGER,
                created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                completed_at TIMESTAMPTZ
            )""",
            "CREATE INDEX IF NOT EXISTS ix_video_generations_teacher_id ON video_generations (teacher_id)",
            "CREATE INDEX IF NOT EXISTS ix_video_generations_document_id ON video_generations (document_id)",
            "CREATE INDEX IF NOT EXISTS ix_video_generations_status ON video_generations (status)",
        )
        for statement in statements:
            await connection.execute(text(statement))


async def dispose_db() -> None:
    await engine.dispose()
