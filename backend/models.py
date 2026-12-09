from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class Document(Base):
    """An uploaded syllabus/textbook PDF and its parsed metadata."""

    __tablename__ = "documents"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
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
