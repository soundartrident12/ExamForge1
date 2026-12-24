from __future__ import annotations

import math
import re
import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

UNITS = (1, 2, 3, 4, 5)
OPTION_LABELS = ("A", "B", "C", "D")
DIFFICULTIES = ("Easy", "Balanced", "Hard")

Difficulty = Literal["Easy", "Balanced", "Hard"]
BloomLevel = Literal["K1", "K2", "K3", "K4"]
CourseOutcome = Literal["CO1", "CO2", "CO3", "CO4", "CO5"]

_LEADING_QUESTION_NUMBER = re.compile(
    r"^\s*(?:Q(?:uestion)?\s*\d{1,2}|\d{1,2})\s*[.)\-:]\s+", re.IGNORECASE
)
_LEADING_OPTION_LABEL = re.compile(r"^\s*[A-Da-d]\s*[.)\-:]\s+")


def _clean_text(value: str) -> str:
    value = value.replace("\x00", " ")
    value = re.sub(r"[ \t]+", " ", value)
    value = re.sub(r"\s*\n\s*", " ", value)
    return value.strip()


def _strip_question_number(value: str) -> str:
    return _LEADING_QUESTION_NUMBER.sub("", value).strip()


def _strip_option_label(value: str) -> str:
    return _LEADING_OPTION_LABEL.sub("", value).strip()


def _clean_points(values: list[str], *, minimum: int) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for value in values:
        text = _clean_text(_strip_question_number(value)).lstrip("-•* ").strip()
        normalized = text.casefold()
        if text and normalized not in seen:
            seen.add(normalized)
            cleaned.append(text)
    if len(cleaned) < minimum:
        raise ValueError(f"At least {minimum} non-empty, unique points are required")
    return cleaned


class OptionMCQ(BaseModel):
    """Internal structured output for one MCQ."""

    model_config = ConfigDict(str_strip_whitespace=True)

    question: str = Field(min_length=8, max_length=1500)
    options: list[str] = Field(min_length=4, max_length=4)
    correct_option: Literal["A", "B", "C", "D"]
    explanation: str = Field(min_length=10, max_length=2500)
    bloom_level: BloomLevel = "K2"
    course_outcome: CourseOutcome = "CO1"

    @field_validator("question")
    @classmethod
    def _normalise_question(cls, value: str) -> str:
        value = _strip_question_number(_clean_text(value))
        if len(value) < 8:
            raise ValueError("Question is too short")
        return value

    @field_validator("options")
    @classmethod
    def _normalise_options(cls, values: list[str]) -> list[str]:
        cleaned = [_strip_option_label(_clean_text(value)) for value in values]
        if any(not value for value in cleaned):
            raise ValueError("All four MCQ options must be non-empty")
        if len({value.casefold() for value in cleaned}) != 4:
            raise ValueError("MCQ options must be unique")
        return cleaned

    @field_validator("explanation")
    @classmethod
    def _normalise_explanation(cls, value: str) -> str:
        return _clean_text(value)


class ShortQuestionItem(BaseModel):
    question: str = Field(min_length=8, max_length=1500)
    answer_points: list[str] = Field(min_length=3, max_length=8)
    marking_rubric: list[str] = Field(default_factory=list, max_length=6)
    bloom_level: BloomLevel = "K2"
    course_outcome: CourseOutcome = "CO1"

    @field_validator("question")
    @classmethod
    def _normalise_question(cls, value: str) -> str:
        value = _strip_question_number(_clean_text(value))
        if len(value) < 8:
            raise ValueError("Question is too short")
        return value

    @field_validator("answer_points")
    @classmethod
    def _normalise_points(cls, values: list[str]) -> list[str]:
        return _clean_points(values, minimum=3)

    @field_validator("marking_rubric")
    @classmethod
    def _normalise_rubric(cls, values: list[str]) -> list[str]:
        if not values:
            return []
        return _clean_points(values, minimum=1)


class EssayPartItem(BaseModel):
    question: str = Field(min_length=8, max_length=1800)
    answer_outline: list[str] = Field(min_length=4, max_length=10)
    marking_rubric: list[str] = Field(default_factory=list, max_length=6)
    bloom_level: BloomLevel = "K3"
    course_outcome: CourseOutcome = "CO1"

    @field_validator("question")
    @classmethod
    def _normalise_question(cls, value: str) -> str:
        value = _strip_question_number(_clean_text(value))
        if len(value) < 8:
            raise ValueError("Question is too short")
        return value

    @field_validator("answer_outline")
    @classmethod
    def _normalise_outline(cls, values: list[str]) -> list[str]:
        return _clean_points(values, minimum=4)

    @field_validator("marking_rubric")
    @classmethod
    def _normalise_rubric(cls, values: list[str]) -> list[str]:
        if not values:
            return []
        return _clean_points(values, minimum=1)


class EssayPairItem(BaseModel):
    part_a: EssayPartItem
    part_b: EssayPartItem

    @model_validator(mode="after")
    def _different_choices(self) -> EssayPairItem:
        if self.part_a.question.casefold() == self.part_b.question.casefold():
            raise ValueError("The (a) and (b) essay choices must be different")
        return self


class TopicItem(BaseModel):
    title: str = Field(min_length=2, max_length=255)
    subtopics: list[str] = Field(default_factory=list, max_length=20)


class UnitTopics(BaseModel):
    unit_number: int = Field(ge=1, le=50)
    unit_title: str = Field(default="")
    topics: list[TopicItem] = Field(default_factory=list, max_length=50)


class UnitGeneration(BaseModel):
    """Validated LLM output for one unit.

    The number of MCQs, short-answer questions and either/or pairs is driven by
    the teacher's pattern. Legacy fields (``short_question`` and ``essay_pair``)
    are accepted and normalised into the list fields so older providers keep
    working.
    """

    unit_title: str = Field(default="", max_length=255)
    mcqs: list[OptionMCQ] = Field(default_factory=list, max_length=20)
    short_questions: list[ShortQuestionItem] = Field(default_factory=list, max_length=10)
    essay_pairs: list[EssayPairItem] = Field(default_factory=list, max_length=5)
    short_question: ShortQuestionItem | None = None
    essay_pair: EssayPairItem | None = None

    @field_validator("unit_title")
    @classmethod
    def _normalise_title(cls, value: str) -> str:
        return _clean_text(value)[:255]

    @model_validator(mode="after")
    def _normalise_lists(self) -> UnitGeneration:
        if self.short_question is not None and not self.short_questions:
            self.short_questions = [self.short_question]
        if self.essay_pair is not None and not self.essay_pairs:
            self.essay_pairs = [self.essay_pair]
        stems = [item.question.casefold() for item in self.mcqs]
        if len(set(stems)) != len(stems):
            raise ValueError("The MCQs in a unit must be distinct")
        if not self.mcqs and not self.short_questions and not self.essay_pairs:
            raise ValueError("A generated unit must contain at least one question")
        return self

    @property
    def item_count(self) -> int:
        return len(self.mcqs) + len(self.short_questions) + len(self.essay_pairs) * 2


class UnitPatternCounts(BaseModel):
    """Per-unit counts for one exam pattern."""

    unit_number: int = Field(ge=1, le=5)
    mcq_count: int = Field(default=3, ge=0, le=20)
    short_count: int = Field(default=1, ge=0, le=10)
    essay_pair_count: int = Field(default=1, ge=0, le=5)

    @property
    def total_marks(self) -> int:
        return (
            self.mcq_count * 1
            + self.short_count * 5
            + self.essay_pair_count * 10
        )

    @property
    def row_count(self) -> int:
        return self.mcq_count + self.short_count + self.essay_pair_count * 2


class PatternDefinition(BaseModel):
    """A complete, validated exam blueprint."""

    name: str | None = Field(default=None, max_length=120)
    duration: str | None = Field(default=None, max_length=100)
    difficulty: Difficulty | None = None
    per_unit: list[UnitPatternCounts] = Field(min_length=1, max_length=5)

    @model_validator(mode="after")
    def _validate_pattern(self) -> PatternDefinition:
        units = [item.unit_number for item in self.per_unit]
        if len(units) != len(set(units)):
            raise ValueError("Each unit may appear only once in a pattern")
        if not any(item.row_count for item in self.per_unit):
            raise ValueError("A pattern must contain at least one question")
        return self

    def counts_for(self, unit_number: int) -> UnitPatternCounts:
        for item in self.per_unit:
            if item.unit_number == unit_number:
                return item
        return UnitPatternCounts(unit_number=unit_number, mcq_count=0, short_count=0, essay_pair_count=0)

    @property
    def total_marks(self) -> int:
        return sum(item.total_marks for item in self.per_unit)


def default_pattern(units: list[int]) -> PatternDefinition:
    return PatternDefinition(
        per_unit=[UnitPatternCounts(unit_number=unit) for unit in units]
    )


class ChunkAssignment(BaseModel):
    chunk_index: int = Field(ge=0)
    unit_number: int = Field(ge=0, le=5)


class ChunkAssignmentBatch(BaseModel):
    assignments: list[ChunkAssignment] = Field(min_length=1)

    @model_validator(mode="after")
    def _unique_indices(self) -> ChunkAssignmentBatch:
        indices = [item.chunk_index for item in self.assignments]
        if len(indices) != len(set(indices)):
            raise ValueError("Each chunk_index may appear only once")
        return self


# ---------------------------------------------------------------------------
# Internal paper assembly model. This is the final guard before persistence.
# ---------------------------------------------------------------------------


class AnswerDraft(BaseModel):
    correct_option: Literal["A", "B", "C", "D"] | None = None
    explanation: str | None = None
    key_points: list[str] = Field(default_factory=list)
    rubric: list[str] = Field(default_factory=list)
    answer_text: str | None = None


class DraftQuestion(BaseModel):
    question_number: int = Field(ge=1, le=500)
    part: Literal["A", "B", "C"]
    unit_number: int = Field(ge=1, le=5)
    kind: Literal["mcq", "short", "essay"]
    variant: Literal["", "a", "b"] = ""
    marks: int = Field(ge=1, le=10)
    text: str = Field(min_length=8)
    options: list[str] | None = None
    bloom_level: BloomLevel = "K2"
    course_outcome: CourseOutcome = "CO1"
    position: int = Field(ge=1)
    answer: AnswerDraft

    @model_validator(mode="after")
    def _check_slot_shape(self) -> DraftQuestion:
        expected_co = f"CO{self.unit_number}"
        if self.course_outcome != expected_co:
            raise ValueError(
                f"course_outcome must be {expected_co} for Unit {self.unit_number}"
            )
        expected_marks = {"mcq": 1, "short": 5, "essay": 10}[self.kind]
        if self.marks != expected_marks:
            raise ValueError(f"{self.kind} questions must carry {expected_marks} marks")
        if self.kind == "mcq":
            if self.variant != "":
                raise ValueError("MCQ slots cannot have an essay variant")
            if not self.options or len(self.options) != 4:
                raise ValueError("MCQ slots require exactly four options")
            if self.answer.correct_option is None or not self.answer.explanation:
                raise ValueError("MCQ slots require a correct option and explanation")
        elif self.kind == "essay":
            if self.variant not in ("a", "b"):
                raise ValueError("Essay slots require variant 'a' or 'b'")
            if len(self.answer.key_points) < 3:
                raise ValueError("Essay slots require at least three answer outline points")
        else:
            if self.variant != "":
                raise ValueError("Short-answer slots cannot have a variant")
            if len(self.answer.key_points) < 3:
                raise ValueError("Short-answer slots require at least three key points")
        return self


class ExamPaperDraft(BaseModel):
    questions: list[DraftQuestion]
    selected_units: list[int] | None = None
    per_unit_pattern: list[UnitPatternCounts] | None = None

    @model_validator(mode="after")
    def _strict_pattern(self) -> ExamPaperDraft:
        units = sorted(set(self.selected_units)) if self.selected_units is not None else None
        pattern: PatternDefinition | None = None
        if self.per_unit_pattern:
            pattern = PatternDefinition(per_unit=self.per_unit_pattern)
            if units is None:
                units = sorted(item.unit_number for item in self.per_unit_pattern)
            else:
                available = {item.unit_number for item in self.per_unit_pattern}
                if not set(units).issubset(available):
                    raise ValueError("The pattern does not cover every selected unit")
        elif units is not None:
            pattern = default_pattern(units)

        if units is None:
            return self._validate_legacy_layout()

        assert pattern is not None
        expected: dict[tuple[int, str], tuple[str, str, int, int]] = {}
        question_number = 1
        for unit in units:
            counts = pattern.counts_for(unit)
            for _ in range(counts.mcq_count):
                expected[(question_number, "")] = ("A", "mcq", unit, 1)
                question_number += 1
        for unit in units:
            counts = pattern.counts_for(unit)
            for _ in range(counts.short_count):
                expected[(question_number, "")] = ("B", "short", unit, 5)
                question_number += 1
        for unit in units:
            counts = pattern.counts_for(unit)
            for _ in range(counts.essay_pair_count):
                # Both alternatives share one numbered question; marks count once.
                expected[(question_number, "a")] = ("C", "essay", unit, 10)
                expected[(question_number, "b")] = ("C", "essay", unit, 10)
                question_number += 1

        actual = {(q.question_number, q.variant): q for q in self.questions}
        if len(actual) != len(self.questions):
            raise ValueError("Duplicate question slots detected")
        if set(actual) != set(expected):
            missing = sorted(set(expected) - set(actual))
            extra = sorted(set(actual) - set(expected))
            raise ValueError(
                "Paper does not match the selected-unit question pattern. "
                f"Missing={missing[:6]}, extra={extra[:6]}"
            )
        for key, (part, kind, unit, marks) in expected.items():
            question = actual[key]
            if (question.part, question.kind, question.unit_number, question.marks) != (
                part,
                kind,
                unit,
                marks,
            ):
                raise ValueError(f"Invalid slot metadata for Q{key[0]}{key[1]}")

        expected_total = sum(pattern.counts_for(unit).total_marks for unit in units)
        total = sum(
            next(q.marks for q in self.questions if q.question_number == number)
            for number in sorted({q.question_number for q in self.questions})
        )
        if total != expected_total:
            raise ValueError(f"Paper must total {expected_total} marks, got {total}")
        return self

    def _validate_legacy_layout(self) -> ExamPaperDraft:
        expected: dict[tuple[int, str], tuple[str, str, int, int]] = {}
        for number in range(1, 16):
            expected[(number, "")] = ("A", "mcq", math.ceil(number / 3), 1)
        for number in range(16, 21):
            expected[(number, "")] = ("B", "short", number - 15, 5)
        for number in range(21, 26):
            expected[(number, "a")] = ("C", "essay", number - 20, 10)
            expected[(number, "b")] = ("C", "essay", number - 20, 10)

        actual: dict[tuple[int, str], DraftQuestion] = {}
        for question in self.questions:
            key = (question.question_number, question.variant)
            if key in actual:
                raise ValueError(
                    f"Duplicate question slot: Q{question.question_number}{question.variant}"
                )
            actual[key] = question

        missing = sorted(set(expected) - set(actual))
        extra = sorted(set(actual) - set(expected))
        if missing or extra:
            raise ValueError(
                "Paper does not match the required Q1-Q25 pattern. "
                f"Missing={missing[:6]}, extra={extra[:6]}"
            )

        for key, (part, kind, unit, marks) in expected.items():
            question = actual[key]
            if (question.part, question.kind, question.unit_number, question.marks) != (
                part,
                kind,
                unit,
                marks,
            ):
                raise ValueError(f"Invalid slot metadata for Q{key[0]}{key[1]}")

        total = sum(
            next(q.marks for q in self.questions if q.question_number == number)
            for number in range(1, 26)
        )
        if total != 90:
            raise ValueError(f"Paper must total 90 marks, got {total}")
        return self


# ---------------------------------------------------------------------------
# API request / response models
# ---------------------------------------------------------------------------


class UnitSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    unit_number: int
    title: str | None
    char_count: int
    page_start: int
    page_end: int
    topics: list[dict[str, Any]] = Field(default_factory=list)


ExtractionStatus = Literal["processing", "ready", "failed"]


class DocumentResponse(BaseModel):
    document_id: uuid.UUID
    original_filename: str
    page_count: int
    subject_name: str | None
    course_code: str | None
    exam_date: str | None
    duration: str | None
    max_marks: int
    difficulty: Difficulty = "Balanced"
    institution_name: str | None
    exam_title: str | None
    logo_data: str | None = None
    segmentation_method: str
    warnings: list[str]
    units: list[UnitSummary]
    created_at: datetime
    extraction_status: ExtractionStatus = "ready"
    extraction_error: str | None = None
    file_available: bool = True
    unit_count: int = 0
    topic_count: int = 0
    subtopic_count: int = 0


class DocumentTopicUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    subtopics: list[str] = Field(default_factory=list, max_length=50)


class DocumentUnitUpdate(BaseModel):
    unit_number: int = Field(ge=1, le=50)
    title: str | None = Field(default=None, max_length=255)
    topics: list[DocumentTopicUpdate] | None = None


class DocumentUpdateRequest(BaseModel):
    """Supported preview/library edits.

    Metadata edits are always safe.  Structure edits keep unit positions and
    topic indices intact (they only rename in place) so deterministic outline
    IDs and existing references stay stable; the route additionally restricts
    structure edits to unconfirmed drafts/failed extractions.
    """

    subject_name: str | None = Field(default=None, max_length=255)
    course_code: str | None = Field(default=None, max_length=100)
    units: list[DocumentUnitUpdate] | None = None

    @model_validator(mode="after")
    def _at_least_one_change(self) -> DocumentUpdateRequest:
        if not self.model_fields_set.intersection({"subject_name", "course_code", "units"}):
            raise ValueError("Provide at least one field to update")
        return self


class PaperCreateRequest(BaseModel):
    document_id: uuid.UUID
    subject_name: str | None = Field(default=None, max_length=255)
    course_code: str | None = Field(default=None, max_length=100)
    exam_date: str | None = Field(default=None, max_length=100)
    duration: str | None = Field(default=None, max_length=100)
    difficulty: Difficulty | None = None
    institution_name: str | None = Field(default=None, max_length=255)
    exam_title: str | None = Field(default=None, max_length=255)
    logo_data: str | None = Field(default=None, max_length=3_000_000)
    selected_units: list[int] | None = None
    selected_topics: dict[str, list[str]] | None = None
    pattern: PatternDefinition | None = None
    pattern_id: uuid.UUID | None = None


class UnitProgress(BaseModel):
    unit: int
    title: str | None = None
    status: Literal["pending", "generating", "done", "failed"] = "pending"
    error: str | None = None


class PaperProgress(BaseModel):
    stage: str = "queued"
    percent: int = 0
    message: str | None = None
    units: list[UnitProgress] = Field(default_factory=list)


class QuestionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    question_number: int
    part: str
    unit_number: int
    kind: str
    variant: str
    marks: int
    text: str
    options: list[str] | None = None
    bloom_level: BloomLevel = "K2"
    course_outcome: CourseOutcome = "CO1"
    position: int

    @model_validator(mode="after")
    def _course_outcome_matches_unit(self) -> QuestionOut:
        expected = f"CO{self.unit_number}"
        if self.course_outcome != expected:
            raise ValueError(
                f"course_outcome must be {expected} for Unit {self.unit_number}"
            )
        return self


class AnswerOut(BaseModel):
    correct_option: str | None = None
    correct_text: str | None = None
    explanation: str | None = None
    key_points: list[str] = Field(default_factory=list)
    rubric: list[str] = Field(default_factory=list)
    answer_text: str | None = None


class QuestionWithAnswerOut(BaseModel):
    question: QuestionOut
    answer: AnswerOut


class PaperCreatedOut(BaseModel):
    paper_id: uuid.UUID
    status: str
    message: str


class PaperSummary(BaseModel):
    id: uuid.UUID
    subject_name: str
    course_code: str | None
    exam_title: str
    status: str
    progress: PaperProgress
    difficulty: Difficulty = "Balanced"
    max_marks: int = 0
    created_at: datetime
    completed_at: datetime | None


class PaperDetail(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    subject_name: str
    course_code: str | None
    exam_date: str | None
    duration: str
    max_marks: int
    difficulty: Difficulty = "Balanced"
    institution_name: str
    exam_title: str
    logo_data: str | None = None
    status: str
    progress: PaperProgress
    error_message: str | None
    model_name: str | None
    questions: list[QuestionOut]
    created_at: datetime
    completed_at: datetime | None
    selected_units: list[int] = Field(default_factory=list)
    selected_topics: dict[str, list[str]] = Field(default_factory=dict)
    per_unit_pattern: list[UnitPatternCounts] = Field(default_factory=list)


class PaperStatusOut(BaseModel):
    id: uuid.UUID
    status: str
    progress: PaperProgress
    error_message: str | None


class AnswerKeyEntry(BaseModel):
    question: QuestionOut
    answer: AnswerOut


class AnswerKeyResponse(BaseModel):
    paper_id: uuid.UUID
    subject_name: str
    course_code: str | None
    institution_name: str
    exam_title: str
    max_marks: int
    logo_data: str | None = None
    entries: list[AnswerKeyEntry]
    selected_units: list[int] = Field(default_factory=list)
    selected_topics: dict[str, list[str]] = Field(default_factory=dict)


class RegenerateRequest(BaseModel):
    variant: Literal["a", "b"] | None = None


class AnswerUpdate(BaseModel):
    correct_option: Literal["A", "B", "C", "D"] | None = None
    explanation: str | None = Field(default=None, max_length=3000)
    key_points: list[str] | None = None
    rubric: list[str] | None = None
    answer_text: str | None = Field(default=None, max_length=6000)


class QuestionUpdateRequest(BaseModel):
    variant: Literal["a", "b"] | None = None
    text: str | None = Field(default=None, min_length=8, max_length=2500)
    options: list[str] | None = None
    bloom_level: BloomLevel | None = None
    course_outcome: CourseOutcome | None = None
    answer: AnswerUpdate | None = None

    @model_validator(mode="after")
    def _at_least_one_change(self) -> QuestionUpdateRequest:
        if not self.model_fields_set.intersection(
            {"text", "options", "bloom_level", "course_outcome", "answer"}
        ):
            raise ValueError("Provide at least one field to update")
        return self


class RegenerateResponse(BaseModel):
    question: QuestionOut
    answer: AnswerOut
    message: str


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    database: bool
    openrouter_configured: bool
    groq_configured: bool = False
    provider_configured: bool = False
    ai_mode: str
    model: str
    version: str


class ErrorResponse(BaseModel):
    detail: str
    context: dict[str, Any] | None = None


# ---------------------------------------------------------------------------
# Teacher authentication
# ---------------------------------------------------------------------------

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class TeacherOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    full_name: str | None = None
    default_institution_name: str | None = None
    default_exam_title: str | None = None
    default_duration: str = "3 Hours"
    default_difficulty: Difficulty = "Balanced"
    created_at: datetime
    last_login_at: datetime | None = None


class RegisterRequest(BaseModel):
    email: str = Field(min_length=5, max_length=320)
    password: str = Field(min_length=8, max_length=200)
    full_name: str | None = Field(default=None, max_length=255)

    @field_validator("email")
    @classmethod
    def _valid_email(cls, value: str) -> str:
        cleaned = value.strip().casefold()
        if not _EMAIL_RE.match(cleaned):
            raise ValueError("Enter a valid email address")
        return cleaned


class LoginRequest(BaseModel):
    email: str = Field(min_length=5, max_length=320)
    password: str = Field(min_length=1, max_length=200)

    @field_validator("email")
    @classmethod
    def _normalise_email(cls, value: str) -> str:
        return value.strip().casefold()


class TeacherUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, max_length=255)
    email: str | None = Field(default=None, max_length=320)
    default_institution_name: str | None = Field(default=None, max_length=255)
    default_exam_title: str | None = Field(default=None, max_length=255)
    default_duration: str | None = Field(default=None, max_length=100)
    default_difficulty: Difficulty | None = None

    @field_validator("email")
    @classmethod
    def _valid_email(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().casefold()
        if not _EMAIL_RE.match(cleaned):
            raise ValueError("Enter a valid email address")
        return cleaned


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=8, max_length=200)


class SessionOut(BaseModel):
    id: uuid.UUID
    created_at: datetime
    expires_at: datetime
    last_used_at: datetime | None = None
    user_agent: str | None = None
    ip_address: str | None = None
    current: bool = False


class AuthResponse(BaseModel):
    teacher: TeacherOut


# ---------------------------------------------------------------------------
# Saved question paper patterns
# ---------------------------------------------------------------------------


class PatternOut(BaseModel):
    id: uuid.UUID
    name: str
    duration: str
    difficulty: Difficulty
    per_unit: list[UnitPatternCounts]
    max_marks: int
    is_default: bool
    created_at: datetime
    updated_at: datetime


class PatternCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    duration: str | None = Field(default=None, max_length=100)
    difficulty: Difficulty | None = None
    per_unit: list[UnitPatternCounts] = Field(min_length=1, max_length=5)
    is_default: bool = False

    @model_validator(mode="after")
    def _validate_pattern(self) -> PatternCreateRequest:
        units = [item.unit_number for item in self.per_unit]
        if len(units) != len(set(units)):
            raise ValueError("Each unit may appear only once in a pattern")
        if not any(item.row_count for item in self.per_unit):
            raise ValueError("A pattern must contain at least one question")
        return self
