from __future__ import annotations

import uuid
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class Teacher(Base):
    """A teacher account. Teachers own every document and paper they create."""

    __tablename__ = "teachers"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(320), nullable=False, unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    full_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # Incremented on password reset / deactivation so older sessions stop working.
    auth_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    # Teacher-level defaults, editable from Settings.
    default_institution_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    default_exam_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    default_duration: Mapped[str] = mapped_column(String(100), default="3 Hours", nullable=False)
    default_difficulty: Mapped[str] = mapped_column(String(20), default="Balanced", nullable=False)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    sessions: Mapped[list[AuthSession]] = relationship(
        back_populates="teacher", cascade="all, delete-orphan"
    )
    patterns: Mapped[list[QuestionPattern]] = relationship(
        back_populates="teacher", cascade="all, delete-orphan"
    )


class AuthSession(Base):
    """An opaque, revocable server-side login session.

    Only a SHA-256 hash of the bearer token is stored, so a database leak does
    not expose usable session credentials.
    """

    __tablename__ = "auth_sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    auth_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    user_agent: Mapped[str | None] = mapped_column(String(500), nullable=True)
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    teacher: Mapped[Teacher] = relationship(back_populates="sessions")


class QuestionPattern(Base):
    """A reusable, teacher-owned question paper pattern."""

    __tablename__ = "question_patterns"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    duration: Mapped[str] = mapped_column(String(100), default="3 Hours", nullable=False)
    difficulty: Mapped[str] = mapped_column(String(20), default="Balanced", nullable=False)
    # [{unit_number, mcq_count, short_count, essay_pair_count}, ...]
    per_unit: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    teacher: Mapped[Teacher] = relationship(back_populates="patterns")


class Document(Base):
    """An uploaded syllabus/textbook PDF and its parsed metadata."""

    __tablename__ = "documents"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=True, index=True
    )
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    # Files live on disk; the database stores only a storage-root-relative path.
    # ``stored_path`` is kept as a legacy mirror and is always relative too.
    stored_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    relative_file_path: Mapped[str | None] = mapped_column(Text, nullable=True, index=True)
    stored_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    mime_type: Mapped[str] = mapped_column(
        String(100), default="application/pdf", nullable=False
    )
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    page_count: Mapped[int] = mapped_column(Integer, nullable=False)

    subject_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    course_code: Mapped[str | None] = mapped_column(String(100), nullable=True)
    exam_date: Mapped[str | None] = mapped_column(String(100), nullable=True)
    duration: Mapped[str | None] = mapped_column(String(100), nullable=True)
    max_marks: Mapped[int] = mapped_column(Integer, default=90, nullable=False)
    difficulty: Mapped[str] = mapped_column(
        String(20), default="Balanced", nullable=False
    )
    institution_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    exam_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    logo_data: Mapped[str | None] = mapped_column(Text, nullable=True)

    raw_text: Mapped[str] = mapped_column(Text, nullable=False)
    segmentation_method: Mapped[str] = mapped_column(String(20), default="regex")
    warnings: Mapped[list[str]] = mapped_column(JSONB, default=list)
    # Shared syllabus extraction lifecycle. Legacy rows default to ready and are
    # additionally validated against their stored units/file by document_status.
    extraction_status: Mapped[str] = mapped_column(
        String(20), default="ready", server_default="ready", nullable=False
    )
    extraction_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    upload_token: Mapped[str | None] = mapped_column(String(100), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    units: Mapped[list[DocumentUnit]] = relationship(
        back_populates="document",
        cascade="all, delete-orphan",
        order_by="DocumentUnit.unit_number",
    )
    papers: Mapped[list[QuestionPaper]] = relationship(
        back_populates="document",
        cascade="all, delete-orphan",
    )


class DocumentUnit(Base):
    __tablename__ = "document_units"
    __table_args__ = (
        UniqueConstraint("document_id", "unit_number", name="uq_document_unit_number"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    unit_number: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    page_start: Mapped[int] = mapped_column(Integer, nullable=False)
    page_end: Mapped[int] = mapped_column(Integer, nullable=False)
    char_count: Mapped[int] = mapped_column(Integer, nullable=False)
    topics: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    document: Mapped[Document] = relationship(back_populates="units")


class QuestionPaper(Base):
    __tablename__ = "question_papers"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    teacher_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=True, index=True
    )
    pattern_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("question_patterns.id", ondelete="SET NULL"), nullable=True
    )

    subject_name: Mapped[str] = mapped_column(String(255), nullable=False)
    course_code: Mapped[str | None] = mapped_column(String(100), nullable=True)
    exam_date: Mapped[str | None] = mapped_column(String(100), nullable=True)
    duration: Mapped[str] = mapped_column(String(100), default="3 Hours")
    max_marks: Mapped[int] = mapped_column(Integer, default=90)
    difficulty: Mapped[str] = mapped_column(
        String(20), default="Balanced", nullable=False
    )
    institution_name: Mapped[str] = mapped_column(String(255), nullable=False)
    exam_title: Mapped[str] = mapped_column(String(255), nullable=False)
    logo_data: Mapped[str | None] = mapped_column(Text, nullable=True)
    selected_units: Mapped[list[int]] = mapped_column(JSONB, default=list)
    selected_topics: Mapped[dict[str, list[str]]] = mapped_column(JSONB, default=dict)
    # Snapshot of the pattern used for this paper, so later pattern edits or
    # reuse never change an already-generated paper.
    per_unit_pattern: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)

    status: Mapped[str] = mapped_column(
        String(20), default="queued", nullable=False, index=True
    )
    progress: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    model_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)

    question_paper_pdf_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    answer_key_pdf_path: Mapped[str | None] = mapped_column(Text, nullable=True)

    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    document: Mapped[Document] = relationship(back_populates="papers")
    questions: Mapped[list[Question]] = relationship(
        back_populates="paper",
        cascade="all, delete-orphan",
        order_by=lambda: [Question.question_number, Question.variant],
    )
    documents: Mapped[list[PaperDocument]] = relationship(
        back_populates="paper",
        cascade="all, delete-orphan",
        order_by=lambda: [PaperDocument.document_type, PaperDocument.version],
    )


class PaperDocument(Base):
    """A generated export file (PDF/DOCX) stored on the file system.

    Only metadata and a storage-root-relative path are persisted. Every
    regeneration inserts a new row with an incremented ``version`` so older
    files are never overwritten before a replacement exists.
    """

    __tablename__ = "paper_documents"
    __table_args__ = (
        UniqueConstraint(
            "paper_id",
            "document_type",
            "version",
            name="uq_paper_document_version",
        ),
        Index("ix_paper_documents_lookup", "paper_id", "document_type"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    paper_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("question_papers.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    document_type: Mapped[str] = mapped_column(String(30), nullable=False)
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    stored_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    relative_file_path: Mapped[str] = mapped_column(Text, nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    is_current: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, index=True
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    paper: Mapped[QuestionPaper] = relationship(back_populates="documents")


class Question(Base):
    __tablename__ = "questions"
    __table_args__ = (
        UniqueConstraint(
            "paper_id",
            "question_number",
            "variant",
            name="uq_paper_question_slot",
        ),
        Index("ix_questions_paper_number", "paper_id", "question_number"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    paper_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("question_papers.id", ondelete="CASCADE"), nullable=False
    )
    question_number: Mapped[int] = mapped_column(Integer, nullable=False)
    part: Mapped[str] = mapped_column(String(1), nullable=False)
    unit_number: Mapped[int] = mapped_column(Integer, nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    variant: Mapped[str] = mapped_column(String(1), default="", nullable=False)
    marks: Mapped[int] = mapped_column(Integer, nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    options: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    bloom_level: Mapped[str] = mapped_column(String(2), default="K2", nullable=False)
    course_outcome: Mapped[str] = mapped_column(
        String(5), default="CO1", nullable=False
    )
    position: Mapped[int] = mapped_column(Integer, nullable=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    paper: Mapped[QuestionPaper] = relationship(back_populates="questions")
    answer: Mapped[AnswerKey | None] = relationship(
        back_populates="question",
        cascade="all, delete-orphan",
        uselist=False,
    )


class AnswerKey(Base):
    __tablename__ = "answer_keys"
    __table_args__ = (
        UniqueConstraint("question_id", name="uq_answer_key_question"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    question_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("questions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    paper_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("question_papers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    correct_option: Mapped[str | None] = mapped_column(String(1), nullable=True)
    explanation: Mapped[str | None] = mapped_column(Text, nullable=True)
    key_points: Mapped[list[str]] = mapped_column(JSONB, default=list)
    rubric: Mapped[list[str]] = mapped_column(JSONB, default=list)
    answer_text: Mapped[str | None] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    question: Mapped[Question] = relationship(back_populates="answer")


# ---------------------------------------------------------------------------
# STUDY module — additive tables. EXAM tables above are unchanged.
# ---------------------------------------------------------------------------


class StudyPlan(Base):
    """A teacher-owned, syllabus-derived study plan."""

    __tablename__ = "study_plans"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    available_hours: Mapped[float] = mapped_column(Float, nullable=False)
    daily_hours: Mapped[float] = mapped_column(Float, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="active", nullable=False, index=True)
    summary: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    generation_source: Mapped[str] = mapped_column(
        String(30), default="study-engine", nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    tasks: Mapped[list[StudyPlanTask]] = relationship(
        back_populates="plan",
        cascade="all, delete-orphan",
        order_by=lambda: [StudyPlanTask.scheduled_date, StudyPlanTask.position],
    )


class StudyPlanTask(Base):
    __tablename__ = "study_plan_tasks"
    __table_args__ = (
        Index("ix_study_plan_tasks_plan_date", "plan_id", "scheduled_date"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    plan_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("study_plans.id", ondelete="CASCADE"), nullable=False, index=True
    )
    unit_number: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    topic_title: Mapped[str] = mapped_column(String(255), nullable=False)
    subtopic_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    scheduled_date: Mapped[date] = mapped_column(Date, nullable=False)
    target_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    start_minute: Mapped[int | None] = mapped_column(Integer, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    priority: Mapped[str] = mapped_column(String(10), default="Medium", nullable=False)
    kind: Mapped[str] = mapped_column(String(20), default="study", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False)
    explanation: Mapped[str | None] = mapped_column(Text, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    plan: Mapped[StudyPlan] = relationship(back_populates="tasks")


class LearningEvent(Base):
    """Recorded learning activity, independent of editable planner records."""

    __tablename__ = "learning_events"
    __table_args__ = (
        Index("ix_learning_events_owner_document_date", "teacher_id", "document_id", "occurred_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False)
    document_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("documents.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    unit_number: Mapped[int] = mapped_column(Integer, nullable=False)
    topic_title: Mapped[str] = mapped_column(String(255), nullable=False)
    subtopic_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    details: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, nullable=False)


class MindMap(Base):
    __tablename__ = "mind_maps"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    nodes: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class StudyTimeAllocation(Base):
    __tablename__ = "study_time_allocations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    total_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    days: Mapped[int] = mapped_column(Integer, nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    allocations: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    warnings: Mapped[list[str]] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class StudySchedule(Base):
    __tablename__ = "study_schedules"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    plan_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("study_plans.id", ondelete="SET NULL"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    days: Mapped[int] = mapped_column(Integer, nullable=False)
    daily_start: Mapped[str] = mapped_column(String(5), default="09:00", nullable=False)
    daily_end: Mapped[str] = mapped_column(String(5), default="18:00", nullable=False)
    break_minutes: Mapped[int] = mapped_column(Integer, default=10, nullable=False)
    sessions: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class RevisionPlan(Base):
    __tablename__ = "revision_plans"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    items: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class StudyNote(Base):
    __tablename__ = "study_notes"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    unit_number: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    topic_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    sections: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    source_excerpt: Mapped[str] = mapped_column(Text, default="", nullable=False)
    generation_source: Mapped[str] = mapped_column(
        String(30), default="study-engine", nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class FlashcardDeck(Base):
    __tablename__ = "flashcard_decks"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    cards: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    generation_source: Mapped[str] = mapped_column(
        String(30), default="study-engine", nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )


class PracticeQuiz(Base):
    __tablename__ = "practice_quizzes"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    questions: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    generation_source: Mapped[str] = mapped_column(
        String(30), default="study-engine", nullable=False
    )
    # Quiz settings
    quiz_mode: Mapped[str] = mapped_column(String(20), default="Practice Mode", nullable=False)
    timer_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    attempts: Mapped[list[QuizAttempt]] = relationship(
        back_populates="quiz",
        cascade="all, delete-orphan",
        order_by="QuizAttempt.submitted_at.desc()",
    )


class QuizAttempt(Base):
    __tablename__ = "quiz_attempts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    quiz_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("practice_quizzes.id", ondelete="CASCADE"), nullable=False, index=True
    )
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    answers: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    score: Mapped[int] = mapped_column(Integer, nullable=False)
    total: Mapped[int] = mapped_column(Integer, nullable=False)
    # Exam mode fields
    time_taken_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    marked_for_review: Mapped[list[str]] = mapped_column(JSONB, default=list)
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    quiz: Mapped[PracticeQuiz] = relationship(back_populates="attempts")


# ---------------------------------------------------------------------------
# AI WORKSPACE — tutor, audio lessons and presentation decks.
# ---------------------------------------------------------------------------


class TutorThread(Base):
    """A teacher-owned AI tutor conversation grounded in one syllabus."""

    __tablename__ = "tutor_threads"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    scope: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )

    messages: Mapped[list[TutorMessage]] = relationship(
        back_populates="thread",
        cascade="all, delete-orphan",
        order_by="TutorMessage.created_at",
    )


class TutorMessage(Base):
    __tablename__ = "tutor_messages"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    thread_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("tutor_threads.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    citations: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    source: Mapped[str] = mapped_column(String(20), default="ai", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    thread: Mapped[TutorThread] = relationship(back_populates="messages")


class AudioLesson(Base):
    """A syllabus-grounded lesson script played with the browser voice."""

    __tablename__ = "audio_lessons"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    scope: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    segments: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    source: Mapped[str] = mapped_column(String(20), default="ai", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


class Presentation(Base):
    """A syllabus-grounded slide deck exported as PPTX."""

    __tablename__ = "presentations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    scope: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    slides: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    source: Mapped[str] = mapped_column(String(20), default="ai", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )


# ---------------------------------------------------------------------------
# VIDEO GENERATION — AI Animated Teaching Videos
# ---------------------------------------------------------------------------


class VideoGeneration(Base):
    """An AI-generated animated teaching video for a syllabus topic."""

    __tablename__ = "video_generations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    teacher_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("teachers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    scope: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)

    # Video settings
    duration_seconds: Mapped[int] = mapped_column(Integer, default=120, nullable=False)
    language: Mapped[str] = mapped_column(String(20), default="English", nullable=False)
    voice_gender: Mapped[str] = mapped_column(String(10), default="Male", nullable=False)
    animation_style: Mapped[str] = mapped_column(String(30), default="Animated Classroom", nullable=False)

    # Generation status
    status: Mapped[str] = mapped_column(
        String(30), default="queued", nullable=False, index=True
    )
    progress: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    current_stage: Mapped[str] = mapped_column(String(100), default="Initializing...", nullable=False)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)

    # Output
    video_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    video_duration: Mapped[int | None] = mapped_column(Integer, nullable=True)
    video_file_size: Mapped[int | None] = mapped_column(Integer, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
