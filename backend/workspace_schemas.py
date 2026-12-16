"""Pydantic contracts for the AI study workspace.

These schemas are additive. They reuse :class:`study_schemas.StudyScope` so the
workspace and the existing STUDY pages resolve syllabus selections identically.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from study_schemas import StudyScope


# ---------------------------------------------------------------------------
# Document outline
# ---------------------------------------------------------------------------


class OutlineSubtopic(BaseModel):
    id: str
    title: str
    page_start: int
    page_end: int
    page_match: Literal["exact", "approximate"] = "approximate"


class OutlineTopic(BaseModel):
    id: str
    title: str
    page_start: int
    page_end: int
    page_match: Literal["exact", "approximate"] = "approximate"
    subtopics: list[OutlineSubtopic] = Field(default_factory=list)


class OutlineUnit(BaseModel):
    id: str
    unit_number: int
    title: str
    page_start: int
    page_end: int
    topics: list[OutlineTopic] = Field(default_factory=list)


class DocumentOutlineOut(BaseModel):
    document_id: uuid.UUID
    page_count: int
    units: list[OutlineUnit]


# ---------------------------------------------------------------------------
# AI tutor
# ---------------------------------------------------------------------------


class TutorCitation(BaseModel):
    unit_number: int = Field(ge=1, le=50)
    unit_title: str | None = None
    topic_title: str | None = None
    page_start: int | None = Field(default=None, ge=1)
    page_end: int | None = Field(default=None, ge=1)


class TutorMessageOut(BaseModel):
    id: uuid.UUID
    role: Literal["user", "assistant"]
    content: str
    citations: list[TutorCitation] = Field(default_factory=list)
    source: Literal["ai", "syllabus"] = "ai"
    created_at: datetime


class TutorThreadSummary(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    title: str
    message_count: int
    created_at: datetime
    updated_at: datetime


class TutorThreadOut(TutorThreadSummary):
    scope: StudyScope
    messages: list[TutorMessageOut] = Field(default_factory=list)


class TutorThreadCreateRequest(BaseModel):
    document_id: uuid.UUID
    scope: StudyScope = Field(default_factory=StudyScope)
    title: str | None = Field(default=None, max_length=200)
    question: str | None = Field(default=None, min_length=1, max_length=4000)

    @field_validator("question")
    @classmethod
    def _strip_question(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Question cannot be blank.")
        return cleaned


class TutorMessageCreateRequest(BaseModel):
    content: str = Field(min_length=1, max_length=4000)

    @field_validator("content")
    @classmethod
    def _strip_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Message cannot be blank.")
        return cleaned


class TutorThreadPage(BaseModel):
    items: list[TutorThreadSummary]
    total: int
    limit: int
    offset: int


# ---------------------------------------------------------------------------
# Audio lessons
# ---------------------------------------------------------------------------


class AudioSegment(BaseModel):
    heading: str = Field(min_length=1, max_length=200)
    script: str = Field(min_length=1, max_length=8000)
    estimated_seconds: int = Field(default=60, ge=1, le=3600)


class AudioGenerateRequest(BaseModel):
    document_id: uuid.UUID
    scope: StudyScope = Field(default_factory=StudyScope)
    title: str | None = Field(default=None, max_length=200)
    segment_count: int = Field(default=5, ge=2, le=10)


class AudioLessonSummary(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    title: str
    segment_count: int
    total_seconds: int
    source: Literal["ai", "syllabus"]
    created_at: datetime


class AudioLessonOut(AudioLessonSummary):
    scope: StudyScope
    segments: list[AudioSegment]


class AudioLessonPage(BaseModel):
    items: list[AudioLessonSummary]
    total: int
    limit: int
    offset: int


# ---------------------------------------------------------------------------
# Presentation decks
# ---------------------------------------------------------------------------


class PresentationSlide(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    bullets: list[str] = Field(default_factory=list, max_length=12)
    speaker_notes: str = Field(default="", max_length=4000)


class PresentationGenerateRequest(BaseModel):
    document_id: uuid.UUID
    scope: StudyScope = Field(default_factory=StudyScope)
    title: str | None = Field(default=None, max_length=200)
    slide_count: int = Field(default=8, ge=3, le=20)


class PresentationSummary(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    title: str
    slide_count: int
    source: Literal["ai", "syllabus"]
    created_at: datetime


class PresentationOut(PresentationSummary):
    scope: StudyScope
    slides: list[PresentationSlide]


class PresentationPage(BaseModel):
    items: list[PresentationSummary]
    total: int
    limit: int
    offset: int


# ---------------------------------------------------------------------------
# AI draft payloads (validated provider output)
# ---------------------------------------------------------------------------


class TutorAIDraft(BaseModel):
    answer: str = Field(min_length=1, max_length=12000)
    citations: list[TutorCitation] = Field(default_factory=list, max_length=8)


class AudioAIDraft(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    segments: list[AudioSegment] = Field(min_length=2, max_length=10)


class PresentationAIDraft(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    slides: list[PresentationSlide] = Field(min_length=3, max_length=20)

    @model_validator(mode="after")
    def _at_least_one_bullet(self) -> PresentationAIDraft:
        if not any(slide.bullets for slide in self.slides):
            raise ValueError("At least one slide needs a bullet point.")
        return self
