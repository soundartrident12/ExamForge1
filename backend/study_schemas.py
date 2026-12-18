"""Pydantic contracts for the additive STUDY module.

The STUDY schemas deliberately sit beside the EXAM schemas. They reuse the
existing extracted syllabus structure and never modify the EXAM request or
response contracts.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


Priority = Literal["High", "Medium", "Low"]
TaskStatus = Literal["pending", "completed", "skipped"]
PlanStatus = Literal["active", "completed", "archived"]
StudyKind = Literal["study", "practice", "revision"]


class StudyScope(BaseModel):
    """A teacher-selected slice of an extracted syllabus."""

    selected_units: list[int] = Field(default_factory=list, max_length=50)
    selected_topics: dict[str, list[str]] = Field(default_factory=dict)
    selected_subtopics: dict[str, list[str]] = Field(default_factory=dict)

    @field_validator("selected_units")
    @classmethod
    def _unique_units(cls, values: list[int]) -> list[int]:
        return sorted(set(values))

    @field_validator("selected_topics", "selected_subtopics")
    @classmethod
    def _clean_map(cls, values: dict[str, list[str]]) -> dict[str, list[str]]:
        cleaned: dict[str, list[str]] = {}
        for key, items in values.items():
            text_key = str(key).strip()
            if not text_key:
                continue
            cleaned[text_key] = list(
                dict.fromkeys(item.strip() for item in items if item and item.strip())
            )
        return cleaned


# ---------------------------------------------------------------------------
# Study leaf dataclass (used by study_service and workspace_service)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class StudyLeaf:
    unit_number: int
    unit_title: str
    topic_title: str
    subtopic_title: str | None
    unit_content: str
    topic_subtopics: tuple[str, ...]

    @property
    def key(self) -> str:
        return f"{self.unit_number}:{self.topic_title}:{self.subtopic_title or ''}"


class StudyPlanGenerateRequest(BaseModel):
    document_id: uuid.UUID
    title: str = Field(min_length=1, max_length=160)
    start_date: date
    end_date: date
    daily_hours: float = Field(gt=0, le=16)
    scope: StudyScope = Field(default_factory=StudyScope)

    @model_validator(mode="after")
    def _date_window(self) -> StudyPlanGenerateRequest:
        if self.end_date < self.start_date:
            raise ValueError("End date must be on or after the start date.")
        if (self.end_date - self.start_date).days > 180:
            raise ValueError("A study plan may span at most 180 days.")
        return self


class StudyPlanUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    status: PlanStatus | None = None

    @model_validator(mode="after")
    def _at_least_one(self) -> StudyPlanUpdateRequest:
        if not self.model_fields_set:
            raise ValueError("Provide a title or status to update.")
        return self


class StudyPlanTaskOut(BaseModel):
    id: uuid.UUID
    unit_number: int
    unit_title: str | None
    topic_title: str
    subtopic_title: str | None
    scheduled_date: date
    target_minutes: int
    priority: Priority
    kind: StudyKind
    status: TaskStatus
    explanation: str | None
    notes: str | None = None
    position: int


class StudyPlanSummary(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    title: str
    start_date: date
    end_date: date
    available_hours: float
    daily_hours: float
    status: PlanStatus
    summary: dict[str, Any]
    task_count: int
    completed_count: int
    planned_minutes: int
    completed_minutes: int
    created_at: datetime
    updated_at: datetime


class StudyPlanOut(StudyPlanSummary):
    tasks: list[StudyPlanTaskOut] = Field(default_factory=list)


class StudyPlanTaskUpdate(BaseModel):
    status: TaskStatus | None = None
    scheduled_date: date | None = None
    target_minutes: int | None = Field(default=None, ge=5, le=600)
    notes: str | None = Field(default=None, max_length=1000)

    @model_validator(mode="after")
    def _at_least_one(self) -> StudyPlanTaskUpdate:
        if not self.model_fields_set:
            raise ValueError("Provide at least one task change.")
        return self


class MindMapNode(BaseModel):
    id: str = Field(min_length=1, max_length=120)
    parentId: str | None = None
    label: str = Field(min_length=1, max_length=255)
    type: Literal["unit", "topic", "subtopic"] = "topic"
    unit_number: int | None = Field(default=None, ge=1, le=50)
    topic_title: str | None = Field(default=None, max_length=255)
    position: dict[str, float] = Field(default_factory=lambda: {"x": 0, "y": 0})
    collapsed: bool = False


MindMapType = Literal["Radial", "Tree", "Hierarchical"]
MindMapDetailLevel = Literal["Basic", "Intermediate", "Advanced"]


class MindMapGenerateRequest(BaseModel):
    document_id: uuid.UUID
    title: str = Field(min_length=1, max_length=160)
    scope: StudyScope = Field(default_factory=StudyScope)
    map_type: MindMapType = "Hierarchical"
    detail_level: MindMapDetailLevel = "Intermediate"


class MindMapUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    nodes: list[MindMapNode] | None = Field(default=None, min_length=1, max_length=500)

    @model_validator(mode="after")
    def _at_least_one(self) -> MindMapUpdateRequest:
        if not self.model_fields_set:
            raise ValueError("Provide a title or nodes to update.")
        return self


class MindMapOut(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    title: str
    nodes: list[MindMapNode]
    created_at: datetime
    updated_at: datetime


class TimeAllocationItem(BaseModel):
    id: str
    unit_number: int
    unit_title: str | None = None
    topic_title: str
    subtopic_title: str | None = None
    minutes: int = Field(ge=1, le=1440)
    category: StudyKind = "study"
    priority: Priority = "Medium"
    rationale: str = Field(min_length=1, max_length=500)


class TimeAllocationGenerateRequest(BaseModel):
    document_id: uuid.UUID
    title: str = Field(min_length=1, max_length=160)
    total_hours: float = Field(gt=0, le=240)
    days: int = Field(ge=1, le=90)
    start_date: date
    scope: StudyScope = Field(default_factory=StudyScope)


class TimeAllocationUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    allocations: list[TimeAllocationItem] | None = Field(default=None, max_length=200)
    allow_overage: bool = False

    @model_validator(mode="after")
    def _at_least_one(self) -> TimeAllocationUpdateRequest:
        if not self.model_fields_set.intersection({"title", "allocations"}):
            raise ValueError("Provide a title or allocations to update.")
        return self


class TimeAllocationOut(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    title: str
    total_minutes: int
    days: int
    start_date: date
    allocations: list[TimeAllocationItem]
    allocated_minutes: int
    remaining_minutes: int
    warnings: list[str]
    created_at: datetime
    updated_at: datetime


class ScheduleGenerateRequest(BaseModel):
    document_id: uuid.UUID
    title: str = Field(min_length=1, max_length=160)
    start_date: date
    days: int = Field(ge=1, le=60)
    daily_start: str = Field(default="09:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    daily_end: str = Field(default="18:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    break_minutes: int = Field(default=10, ge=0, le=120)
    plan_id: uuid.UUID | None = None
    scope: StudyScope = Field(default_factory=StudyScope)

    @model_validator(mode="after")
    def _valid_window(self) -> ScheduleGenerateRequest:
        if self.daily_end <= self.daily_start:
            raise ValueError("The daily end time must be later than the start time.")
        return self


class ScheduleSession(BaseModel):
    id: str
    date: date
    start_time: str
    end_time: str
    unit_number: int
    unit_title: str | None = None
    topic_title: str
    kind: StudyKind = "study"
    completed: bool = False
    notes: str | None = Field(default=None, max_length=500)


class ScheduleUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    daily_start: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    daily_end: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    sessions: list[ScheduleSession] | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _at_least_one(self) -> ScheduleUpdateRequest:
        if not self.model_fields_set.intersection(
            {"title", "daily_start", "daily_end", "sessions"}
        ):
            raise ValueError("Provide a schedule field to update.")
        return self


class ScheduleSessionUpdate(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    completed: bool | None = None
    session_date: date | None = Field(default=None, alias="date")
    start_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    end_time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    notes: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _at_least_one(self) -> ScheduleSessionUpdate:
        if not self.model_fields_set:
            raise ValueError("Provide at least one session change.")
        return self


class ScheduleOut(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    plan_id: uuid.UUID | None
    title: str
    start_date: date
    days: int
    daily_start: str
    daily_end: str
    break_minutes: int
    sessions: list[ScheduleSession]
    created_at: datetime
    updated_at: datetime


class RevisionGenerateRequest(BaseModel):
    document_id: uuid.UUID
    title: str = Field(min_length=1, max_length=160)
    start_date: date
    end_date: date
    scope: StudyScope = Field(default_factory=StudyScope)

    @model_validator(mode="after")
    def _date_window(self) -> RevisionGenerateRequest:
        if self.end_date < self.start_date:
            raise ValueError("End date must be on or after the start date.")
        if (self.end_date - self.start_date).days > 120:
            raise ValueError("A revision plan may span at most 120 days.")
        return self


class RevisionItem(BaseModel):
    id: str
    unit_number: int
    unit_title: str | None = None
    topic_title: str
    subtopic_title: str | None = None
    revision_date: date
    kind: Literal["review", "practice", "recall"] = "review"
    completed: bool = False
    notes: str | None = Field(default=None, max_length=500)


class RevisionItemUpdate(BaseModel):
    completed: bool | None = None
    revision_date: date | None = None
    notes: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _at_least_one(self) -> RevisionItemUpdate:
        if not self.model_fields_set:
            raise ValueError("Provide at least one revision change.")
        return self


class RevisionPlanOut(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    title: str
    start_date: date
    end_date: date
    items: list[RevisionItem]
    completed_count: int
    total_count: int
    created_at: datetime
    updated_at: datetime


class NoteGenerateRequest(BaseModel):
    document_id: uuid.UUID
    unit_number: int = Field(ge=1, le=50)
    topic_title: str | None = Field(default=None, max_length=255)
    title: str | None = Field(default=None, max_length=200)


class NoteSection(BaseModel):
    heading: str = Field(min_length=1, max_length=200)
    points: list[str] = Field(default_factory=list, max_length=50)
    origin: Literal["source", "generated"] = "generated"


class StudyNoteUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    sections: list[NoteSection] | None = Field(default=None, min_length=1, max_length=30)
    source_excerpt: str | None = Field(default=None, max_length=20000)

    @model_validator(mode="after")
    def _at_least_one(self) -> StudyNoteUpdateRequest:
        if not self.model_fields_set:
            raise ValueError("Provide at least one note change.")
        return self


class StudyNoteOut(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    title: str
    unit_number: int
    unit_title: str | None
    topic_title: str | None
    sections: list[NoteSection]
    source_excerpt: str
    generation_source: str
    created_at: datetime
    updated_at: datetime


FlashcardDifficulty = Literal["Easy", "Medium", "Hard", "Mixed"]
FlashcardCardType = Literal["Definitions", "Concepts", "Important Questions", "Examples", "Mixed"]


class FlashcardGenerateRequest(BaseModel):
    document_id: uuid.UUID
    title: str = Field(min_length=1, max_length=160)
    scope: StudyScope = Field(default_factory=StudyScope)
    card_count: int = Field(default=12, ge=1, le=60)
    difficulty: FlashcardDifficulty = "Mixed"
    card_type: FlashcardCardType = "Mixed"


FlashcardRating = Literal["Again", "Hard", "Good", "Easy"]


class Flashcard(BaseModel):
    id: str
    front: str
    back: str
    source: str = ""
    origin: Literal["source", "generated"] = "generated"
    known: bool = False
    last_reviewed_at: datetime | None = None
    # Spaced repetition fields (SM-2 algorithm)
    ease_factor: float = Field(default=2.5, ge=1.3)
    interval: int = Field(default=0, ge=0)  # days
    due_date: date | None = None
    reviews_count: int = Field(default=0, ge=0)
    lapses: int = Field(default=0, ge=0)
    bookmarked: bool = False


class FlashcardDeckUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    cards: list[Flashcard] | None = Field(default=None, min_length=1, max_length=100)

    @model_validator(mode="after")
    def _at_least_one(self) -> FlashcardDeckUpdateRequest:
        if not self.model_fields_set:
            raise ValueError("Provide a title or cards to update.")
        return self


class FlashcardReviewRequest(BaseModel):
    rating: Optional[FlashcardRating] = None
    known: Optional[bool] = None

    @model_validator(mode="after")
    def _validate_one_present(self) -> FlashcardReviewRequest:
        if self.rating is None and self.known is None:
            raise ValueError("Provide either 'rating' (Again/Hard/Good/Easy) or 'known' (true/false).")
        if self.rating is not None and self.known is not None:
            raise ValueError("Provide only one of 'rating' or 'known', not both.")
        return self

    def get_rating(self) -> FlashcardRating:
        """Get the rating, converting from legacy 'known' if needed."""
        if self.rating is not None:
            return self.rating
        # Legacy: known=True -> "Good", known=False -> "Again"
        return "Good" if self.known else "Again"


FlashcardReviewRequest.model_rebuild()


class FlashcardDeckOut(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    title: str
    cards: list[Flashcard]
    known_count: int
    total_count: int
    generation_source: str
    created_at: datetime
    updated_at: datetime
    # Learning progress
    due_count: int = 0
    overdue_count: int = 0
    learned_count: int = 0
    learning_count: int = 0
    review_accuracy: float = 0.0
    next_review_date: date | None = None


# ---------------------------------------------------------------------------
# Quiz question type definitions (NEW - for multiple question types)
# ---------------------------------------------------------------------------


class MCQQuestion(BaseModel):
    """Multiple Choice Question with 4 options"""
    model_config = ConfigDict(str_strip_whitespace=True)

    id: str
    type: Literal["mcq"] = "mcq"
    text: str = Field(min_length=1, max_length=1000)
    options: list[str] = Field(min_length=4, max_length=4)
    correct_option: Literal["A", "B", "C", "D"]
    explanation: str = Field(min_length=1, max_length=1000)
    unit_number: int
    topic_title: str | None = None
    difficulty: Literal["easy", "medium", "hard"] = "medium"


class TrueFalseQuestion(BaseModel):
    """True or False question with 2 options"""
    model_config = ConfigDict(str_strip_whitespace=True)

    id: str
    type: Literal["true_false"] = "true_false"
    text: str = Field(min_length=1, max_length=1000)
    options: list[str] = Field(min_length=2, max_length=2)  # ["True", "False"]
    correct_option: Literal["A", "B"]  # A=True, B=False
    explanation: str = Field(min_length=1, max_length=1000)
    unit_number: int
    topic_title: str | None = None
    difficulty: Literal["easy", "medium", "hard"] = "medium"


class FillBlankQuestion(BaseModel):
    """Fill in the Blank question with text input"""
    model_config = ConfigDict(str_strip_whitespace=True)

    id: str
    type: Literal["fill_blank"] = "fill_blank"
    text: str = Field(min_length=1, max_length=1000)
    options: list[str] = Field(default_factory=list)  # Empty for fill-in-the-blank
    correct_option: str  # The correct answer text
    accepted_answers: list[str] = Field(default_factory=list)  # Alternative accepted answers
    explanation: str = Field(min_length=1, max_length=1000)
    unit_number: int
    topic_title: str | None = None
    difficulty: Literal["easy", "medium", "hard"] = "medium"


# Union type for all question types
QuizQuestion = MCQQuestion | TrueFalseQuestion | FillBlankQuestion


# ---------------------------------------------------------------------------
# Quiz generation request/response (updated for multiple question types)
# ---------------------------------------------------------------------------


QuizQuestionType = Literal["mcq", "true_false", "fill_blank", "mixed"]
QuizDifficulty = Literal["easy", "medium", "hard", "mixed"]
QuizMode = Literal["Practice Mode", "Exam Mode"]
QuizTimer = Literal["No Timer", "5 Minutes", "10 Minutes", "15 Minutes", "30 Minutes"]


class QuizGenerateRequest(BaseModel):
    document_id: uuid.UUID
    title: str = Field(min_length=1, max_length=160)
    scope: StudyScope = Field(default_factory=StudyScope)
    question_count: int = Field(default=10, ge=1, le=30)
    question_type: QuizQuestionType = "mcq"
    difficulty: QuizDifficulty = "mixed"
    quiz_mode: QuizMode = "Practice Mode"
    timer: QuizTimer = "No Timer"


class QuizQuestionStorage(BaseModel):
    """Unified quiz question for storage and API"""
    id: str
    type: Literal["mcq", "true_false", "fill_blank"]
    text: str
    options: list[str]
    correct_option: str  # For MCQ: "A"/"B"/"C"/"D", for True/False: "A"/"B", for Fill: answer text
    accepted_answers: list[str] = []  # For fill-in-the-blank
    explanation: str
    unit_number: int
    topic_title: str | None = None
    difficulty: Literal["easy", "medium", "hard"] = "medium"


class PracticeQuizOut(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    title: str
    questions: list[Any]  # Will contain mixed question types
    generation_source: str
    quiz_mode: str = "Practice Mode"
    timer_seconds: int | None = None
    created_at: datetime


class QuizAttemptCreateRequest(BaseModel):
    answers: dict[str, str] = Field(default_factory=dict)
    time_taken_seconds: int | None = None
    marked_for_review: list[str] = Field(default_factory=list)

    @field_validator("answers")
    @classmethod
    def _valid_answers(cls, values: dict[str, str]) -> dict[str, str]:
        return {
            key: value.strip().upper()
            for key, value in values.items()
            if value and value.strip()
        }


class QuizResultItem(BaseModel):
    question_id: str
    selected: str | None
    correct_option: str
    is_correct: bool
    explanation: str


class QuizAttemptOut(BaseModel):
    id: uuid.UUID
    quiz_id: uuid.UUID
    score: int
    total: int
    percentage: float
    answers: dict[str, str]
    results: list[dict[str, Any]]
    submitted_at: datetime
    time_taken_seconds: int | None = None
    marked_for_review: list[str] = Field(default_factory=list)


class StudyProgressOut(BaseModel):
    syllabus_count: int
    unit_count: int
    topic_count: int
    plan_count: int
    active_plan_count: int
    completed_plans: int
    planned_minutes: int
    completed_minutes: int
    pending_tasks: int
    completed_tasks: int
    revision_total: int
    revision_completed: int
    flashcard_total: int
    flashcard_known: int
    quiz_attempts: int
    quiz_average: float
    notes_count: int
    mind_map_count: int
    schedule_count: int
    today_tasks: list[StudyPlanTaskOut] = Field(default_factory=list)
    weekly_minutes: dict[str, int] = Field(default_factory=dict)


class StudyDashboardOut(BaseModel):
    progress: StudyProgressOut
    recent_plans: list[StudyPlanSummary] = Field(default_factory=list)
    recent_notes: list[StudyNoteOut] = Field(default_factory=list)
    recent_decks: list[FlashcardDeckOut] = Field(default_factory=list)
    recent_quizzes: list[PracticeQuizOut] = Field(default_factory=list)
    upcoming_tasks: list[StudyPlanTaskOut] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Internal AI draft models. They are intentionally separate from EXAM models.
# ---------------------------------------------------------------------------


class StudyNoteAIDraft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=200)
    overview: str = Field(min_length=1, max_length=3000)
    source_points: list[str] = Field(default_factory=list, max_length=30)
    key_points: list[str] = Field(default_factory=list, max_length=30)
    definitions: list[str] = Field(default_factory=list, max_length=20)
    explanations: list[str] = Field(default_factory=list, max_length=20)
    summary: str = Field(min_length=1, max_length=2000)


class FlashcardAIDraft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    cards: list[dict[str, str]] = Field(min_length=1, max_length=60)


class PracticeQuizAIDraft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    questions: list[dict[str, Any]] = Field(min_length=1, max_length=30)


# New AI draft models for each question type
class MCQAIDraft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    questions: list[dict[str, Any]] = Field(min_length=1, max_length=30)


class TrueFalseAIDraft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    questions: list[dict[str, Any]] = Field(min_length=1, max_length=30)


class FillBlankAIDraft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    questions: list[dict[str, Any]] = Field(min_length=1, max_length=30)


class MindMapAIDraft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    central_topic: str = Field(min_length=1, max_length=200)
    main_concepts: list[dict[str, Any]] = Field(min_length=1, max_length=20)


class FlashcardEnhancedAIDraft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    cards: list[dict[str, str]] = Field(min_length=1, max_length=60)


class QuizEnhancedAIDraft(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    questions: list[dict[str, Any]] = Field(min_length=1, max_length=30)


# ---------------------------------------------------------------------------
# Generated detail wrappers used by the dashboard
# ---------------------------------------------------------------------------


class StudyOverviewOut(BaseModel):
    """Small compatibility wrapper for clients that want a single dashboard payload."""

    progress: StudyProgressOut
    upcoming_tasks: list[StudyPlanTaskOut] = Field(default_factory=list)