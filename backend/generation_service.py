from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ai_generator import AIConfigurationError, get_generator
from config import settings
from database import AsyncSessionLocal
from models import AnswerKey, Document, DocumentUnit, Question, QuestionPaper
from pdf_service import (
    AnswerData,
    ExamContext,
    ExamQuestionData,
    generate_answer_key_pdf,
    generate_question_paper_pdf,
    safe_pdf_filename,
)
from schemas import (
    AnswerDraft,
    AnswerKeyEntry,
    AnswerKeyResponse,
    AnswerOut,
    DraftQuestion,
    ExamPaperDraft,
    PaperProgress,
    QuestionOut,
    QuestionUpdateRequest,
    UnitGeneration,
    UnitProgress,
)

logger = logging.getLogger(__name__)


class GenerationStateError(RuntimeError):
    pass


def _now() -> datetime:
    return datetime.now(timezone.utc)


def initial_progress(units: list[DocumentUnit]) -> dict[str, Any]:
    return {
        "stage": "queued",
        "percent": 0,
        "message": "Waiting to start generation",
        "units": [
            {
                "unit": unit.unit_number,
                "title": unit.title,
                "status": "pending",
                "error": None,
            }
            for unit in sorted(units, key=lambda item: item.unit_number)
        ],
    }


def _progress(paper: QuestionPaper) -> PaperProgress:
    raw = paper.progress or {}
    if not raw.get("units"):
        raw = {
            "stage": "queued",
            "percent": 0,
            "message": None,
            "units": [
                {"unit": number, "title": None, "status": "pending", "error": None}
                for number in range(1, 6)
            ],
        }
    try:
        return PaperProgress.model_validate(raw)
    except Exception:  # noqa: BLE001
        return PaperProgress(stage="unknown", percent=0, units=[])


def _set_progress(
    paper: QuestionPaper,
    *,
    stage: str | None = None,
    percent: int | None = None,
    message: str | None = None,
    units: list[dict[str, Any]] | None = None,
) -> None:
    data = dict(paper.progress or {})
    if stage is not None:
        data["stage"] = stage
    if percent is not None:
        data["percent"] = max(0, min(100, percent))
    if message is not None:
        data["message"] = message
    if units is not None:
        data["units"] = units
    paper.progress = data


def _set_unit_status(
    paper: QuestionPaper,
    unit_number: int,
    status: str,
    *,
    error: str | None = None,
) -> None:
    data = dict(paper.progress or {})
    unit_rows = [dict(row) for row in data.get("units", [])]
    for row in unit_rows:
        if row.get("unit") == unit_number:
            row["status"] = status
            row["error"] = error
            break
    data["units"] = unit_rows
    paper.progress = data


def assemble_paper(generations: dict[int, UnitGeneration]) -> ExamPaperDraft:
    questions: list[DraftQuestion] = []
    position = 1

    for unit in range(1, 6):
        generation = generations.get(unit)
        if generation is None:
            raise GenerationStateError(f"Missing generated content for Unit {unit}")

        for index, mcq in enumerate(generation.mcqs):
            number = (unit - 1) * 3 + index + 1
            questions.append(
                DraftQuestion(
                    question_number=number,
                    part="A",
                    unit_number=unit,
                    kind="mcq",
                    variant="",
                    marks=1,
                    text=mcq.question,
                    options=mcq.options,
                    bloom_level=mcq.bloom_level,
                    course_outcome=f"CO{unit}",
                    position=position,
                    answer=AnswerDraft(
                        correct_option=mcq.correct_option,
                        explanation=mcq.explanation,
                    ),
                )
            )
            position += 1

        short_number = 15 + unit
        questions.append(
            DraftQuestion(
                question_number=short_number,
                part="B",
                unit_number=unit,
                kind="short",
                variant="",
                marks=5,
                text=generation.short_question.question,
                bloom_level=generation.short_question.bloom_level,
                course_outcome=f"CO{unit}",
                position=position,
                answer=AnswerDraft(
                    key_points=generation.short_question.answer_points,
                    rubric=generation.short_question.marking_rubric,
                ),
            )
        )
        position += 1

        essay_number = 20 + unit
        for variant, part in (
            ("a", generation.essay_pair.part_a),
            ("b", generation.essay_pair.part_b),
        ):
            questions.append(
                DraftQuestion(
                    question_number=essay_number,
                    part="C",
                    unit_number=unit,
                    kind="essay",
                    variant=variant,
                    marks=10,
                    text=part.question,
                    bloom_level=part.bloom_level,
                    course_outcome=f"CO{unit}",
                    position=position,
                    answer=AnswerDraft(
                        key_points=part.answer_outline,
                        rubric=part.marking_rubric,
                    ),
                )
            )
            position += 1

    return ExamPaperDraft(questions=questions)


async def _save_questions(
    session: AsyncSession, paper: QuestionPaper, draft: ExamPaperDraft
) -> None:
    await session.execute(delete(Question).where(Question.paper_id == paper.id))
    await session.flush()

    for item in sorted(draft.questions, key=lambda q: (q.question_number, q.variant)):
        question = Question(
            paper_id=paper.id,
            question_number=item.question_number,
            part=item.part,
            unit_number=item.unit_number,
            kind=item.kind,
            variant=item.variant,
            marks=item.marks,
            text=item.text,
            options=item.options,
            bloom_level=item.bloom_level,
            course_outcome=item.course_outcome,
            position=item.position,
        )
        question.answer = AnswerKey(
            paper_id=paper.id,
            correct_option=item.answer.correct_option,
            explanation=item.answer.explanation,
            key_points=item.answer.key_points,
            rubric=item.answer.rubric,
            answer_text=item.answer.answer_text,
        )
        session.add(question)
    await session.flush()


def _pdf_context(paper: QuestionPaper) -> ExamContext:
    return ExamContext(
        institution_name=paper.institution_name,
        exam_title=paper.exam_title,
        subject_name=paper.subject_name,
        course_code=paper.course_code,
        exam_date=paper.exam_date,
        duration=paper.duration,
        max_marks=paper.max_marks,
        difficulty=paper.difficulty,
        logo_data=paper.logo_data,
    )


def _pdf_questions(draft: ExamPaperDraft) -> list[ExamQuestionData]:
    result: list[ExamQuestionData] = []
    for item in draft.questions:
        result.append(
            ExamQuestionData(
                question_number=item.question_number,
                part=item.part,
                unit_number=item.unit_number,
                kind=item.kind,
                variant=item.variant,
                marks=item.marks,
                text=item.text,
                options=item.options,
                bloom_level=item.bloom_level,
                course_outcome=item.course_outcome,
                answer=AnswerData(
                    correct_option=item.answer.correct_option,
                    explanation=item.answer.explanation,
                    key_points=item.answer.key_points,
                    rubric=item.answer.rubric,
                    answer_text=item.answer.answer_text,
                ),
            )
        )
    return result


async def _generate_pdf_files(
    paper: QuestionPaper, questions: list[ExamQuestionData]
) -> tuple[Path, Path]:
    ctx = _pdf_context(paper)
    q_path = settings.generated_dir / safe_pdf_filename(
        paper.subject_name, "QuestionPaper", paper.id
    )
    a_path = settings.generated_dir / safe_pdf_filename(
        paper.subject_name, "AnswerKey", paper.id
    )
    await asyncio.to_thread(generate_question_paper_pdf, ctx, questions, q_path)
    await asyncio.to_thread(generate_answer_key_pdf, ctx, questions, a_path)
    return q_path, a_path


async def run_paper_generation(paper_id: UUID) -> None:
    """Background generation task. Owns its own database session."""
    try:
        async with AsyncSessionLocal() as session:
            statement = (
                select(QuestionPaper)
                .where(QuestionPaper.id == paper_id)
                .options(
                    selectinload(QuestionPaper.document).selectinload(Document.units)
                )
            )
            paper = (await session.execute(statement)).scalar_one_or_none()
            if paper is None:
                logger.error("Generation requested for unknown paper %s", paper_id)
                return

            units = sorted(paper.document.units, key=lambda item: item.unit_number)
            if [unit.unit_number for unit in units] != [1, 2, 3, 4, 5]:
                paper.status = "failed"
                paper.error_message = "The syllabus does not contain all five units."
                _set_progress(paper, stage="failed", percent=0, message=paper.error_message)
                await session.commit()
                return

            paper.status = "processing"
            paper.started_at = _now()
            paper.error_message = None
            paper.model_name = (
                "mock-generator"
                if settings.ai_mode == "mock"
                else settings.openrouter_model
            )
            _set_progress(
                paper,
                stage="generating",
                percent=3,
                message="Generating questions unit by unit",
                units=initial_progress(units)["units"],
            )
            await session.commit()

            generator = get_generator()
            if generator.mode == "openrouter" and not generator.is_configured:
                paper.status = "failed"
                paper.error_message = (
                    "OPENROUTER_API_KEY is not configured. Add a free OpenRouter key "
                    "to backend/.env and retry generation."
                )
                _set_progress(
                    paper,
                    stage="failed",
                    percent=0,
                    message=paper.error_message,
                )
                paper.completed_at = _now()
                await session.commit()
                return

            metadata = {
                "institution": paper.institution_name,
                "exam_title": paper.exam_title,
                "subject": paper.subject_name,
                "course_code": paper.course_code,
                "exam_date": paper.exam_date,
                "duration": paper.duration,
                "max_marks": paper.max_marks,
                "difficulty": paper.difficulty,
            }
            generations: dict[int, UnitGeneration] = {}

            for index, unit in enumerate(units, start=1):
                _set_unit_status(paper, unit.unit_number, "generating")
                _set_progress(
                    paper,
                    stage="generating",
                    percent=3 + (index - 1) * 15,
                    message=f"Generating Unit {unit.unit_number}: {unit.title or ''}".strip(),
                )
                await session.commit()
                try:
                    generation = await generator.generate_unit(
                        unit_number=unit.unit_number,
                        unit_title=unit.title or f"Unit {unit.unit_number}",
                        content=unit.content,
                        exam_metadata=metadata,
                    )
                    generations[unit.unit_number] = generation
                    _set_unit_status(paper, unit.unit_number, "done")
                    _set_progress(
                        paper,
                        stage="generating",
                        percent=3 + index * 15,
                        message=f"Unit {unit.unit_number} complete",
                    )
                    await session.commit()
                except AIConfigurationError as exc:
                    _set_unit_status(paper, unit.unit_number, "failed", error=str(exc))
                    paper.status = "failed"
                    paper.error_message = str(exc)
                    paper.completed_at = _now()
                    _set_progress(paper, stage="failed", message=str(exc))
                    await session.commit()
                    return
                except Exception as exc:  # noqa: BLE001
                    logger.exception("Unit %s generation failed", unit.unit_number)
                    message = f"Unit {unit.unit_number} generation failed: {exc}"
                    _set_unit_status(paper, unit.unit_number, "failed", error=str(exc)[:500])
                    paper.status = "failed"
                    paper.error_message = message[:2000]
                    paper.completed_at = _now()
                    _set_progress(paper, stage="failed", message=message)
                    await session.commit()
                    return

            _set_progress(
                paper,
                stage="assembling",
                percent=85,
                message="Validating Q1-Q25 pattern and assembly",
            )
            await session.commit()

            try:
                draft = assemble_paper(generations)
            except Exception as exc:  # noqa: BLE001
                paper.status = "failed"
                paper.error_message = f"Generated content failed pattern validation: {exc}"
                paper.completed_at = _now()
                _set_progress(paper, stage="failed", message=paper.error_message)
                await session.commit()
                return

            await _save_questions(session, paper, draft)
            _set_progress(
                paper,
                stage="rendering",
                percent=93,
                message="Building question paper and answer key PDFs",
            )
            await session.commit()

            try:
                q_path, a_path = await _generate_pdf_files(paper, _pdf_questions(draft))
            except Exception as exc:  # noqa: BLE001
                logger.exception("PDF rendering failed for paper %s", paper_id)
                paper.status = "failed"
                paper.error_message = f"PDF rendering failed: {exc}"
                paper.completed_at = _now()
                _set_progress(paper, stage="failed", message=paper.error_message)
                await session.commit()
                return

            paper.question_paper_pdf_path = str(q_path)
            paper.answer_key_pdf_path = str(a_path)
            paper.status = "ready"
            paper.error_message = None
            paper.completed_at = _now()
            _set_progress(
                paper,
                stage="done",
                percent=100,
                message="Question paper and answer key are ready",
            )
            await session.commit()
            logger.info("Paper %s generated successfully", paper_id)
    except Exception:  # noqa: BLE001
        logger.exception("Unhandled paper generation failure for %s", paper_id)
        try:
            async with AsyncSessionLocal() as session:
                paper = await session.get(QuestionPaper, paper_id)
                if paper:
                    paper.status = "failed"
                    paper.error_message = "Unexpected server error during generation."
                    paper.completed_at = _now()
                    _set_progress(
                        paper,
                        stage="failed",
                        message=paper.error_message,
                    )
                    await session.commit()
        except Exception:  # noqa: BLE001
            logger.exception("Could not persist failure state for paper %s", paper_id)


async def recover_interrupted_papers() -> None:
    async with AsyncSessionLocal() as session:
        rows = (
            await session.execute(
                select(QuestionPaper).where(
                    QuestionPaper.status.in_(("queued", "processing"))
                )
            )
        ).scalars()
        changed = False
        for paper in rows:
            paper.status = "failed"
            paper.error_message = (
                "Generation was interrupted by a server restart. Use Retry generation."
            )
            paper.completed_at = _now()
            _set_progress(paper, stage="failed", message=paper.error_message)
            changed = True
        if changed:
            await session.commit()


async def ensure_pdfs(session: AsyncSession, paper: QuestionPaper) -> tuple[Path, Path]:
    if paper.status != "ready":
        raise GenerationStateError("PDFs are available only after generation completes.")
    q_path = Path(paper.question_paper_pdf_path) if paper.question_paper_pdf_path else None
    a_path = Path(paper.answer_key_pdf_path) if paper.answer_key_pdf_path else None
    if q_path and a_path and q_path.exists() and a_path.exists():
        return q_path, a_path

    statement = (
        select(Question)
        .where(Question.paper_id == paper.id)
        .options(selectinload(Question.answer))
        .order_by(Question.question_number, Question.variant)
    )
    questions = list((await session.execute(statement)).scalars())
    if not questions:
        raise GenerationStateError("No saved questions were found for this paper.")
    data = [_pdf_question_from_model(question) for question in questions]
    q_path, a_path = await _generate_pdf_files(paper, data)
    paper.question_paper_pdf_path = str(q_path)
    paper.answer_key_pdf_path = str(a_path)
    await session.commit()
    return q_path, a_path


def _pdf_question_from_model(question: Question) -> ExamQuestionData:
    answer = question.answer
    return ExamQuestionData(
        question_number=question.question_number,
        part=question.part,
        unit_number=question.unit_number,
        kind=question.kind,
        variant=question.variant,
        marks=question.marks,
        text=question.text,
        options=question.options,
        bloom_level=question.bloom_level,
        course_outcome=question.course_outcome,
        answer=AnswerData(
            correct_option=answer.correct_option if answer else None,
            explanation=answer.explanation if answer else None,
            key_points=answer.key_points if answer else [],
            rubric=answer.rubric if answer else [],
            answer_text=answer.answer_text if answer else None,
        ),
    )


def answer_out(question: Question) -> AnswerOut:
    answer = question.answer
    if answer is None:
        return AnswerOut()
    correct_text = None
    if question.options and answer.correct_option in ("A", "B", "C", "D"):
        correct_text = question.options["ABCD".index(answer.correct_option)]
    return AnswerOut(
        correct_option=answer.correct_option,
        correct_text=correct_text,
        explanation=answer.explanation,
        key_points=answer.key_points or [],
        rubric=answer.rubric or [],
        answer_text=answer.answer_text,
    )


def question_out(question: Question) -> QuestionOut:
    return QuestionOut.model_validate(question)


def paper_summary(paper: QuestionPaper):
    from schemas import PaperSummary

    return PaperSummary(
        id=paper.id,
        subject_name=paper.subject_name,
        course_code=paper.course_code,
        exam_title=paper.exam_title,
        status=paper.status,
        progress=_progress(paper),
        difficulty=paper.difficulty,
        created_at=paper.created_at,
        completed_at=paper.completed_at,
    )


def paper_detail(paper: QuestionPaper, questions: list[Question]):
    from schemas import PaperDetail

    return PaperDetail(
        id=paper.id,
        document_id=paper.document_id,
        subject_name=paper.subject_name,
        course_code=paper.course_code,
        exam_date=paper.exam_date,
        duration=paper.duration,
        max_marks=paper.max_marks,
        difficulty=paper.difficulty,
        institution_name=paper.institution_name,
        exam_title=paper.exam_title,
        logo_data=paper.logo_data,
        status=paper.status,
        progress=_progress(paper),
        error_message=paper.error_message,
        model_name=paper.model_name,
        questions=[question_out(question) for question in questions],
        created_at=paper.created_at,
        completed_at=paper.completed_at,
    )


def answer_key_response(paper: QuestionPaper, questions: list[Question]) -> AnswerKeyResponse:
    entries = [
        AnswerKeyEntry(question=question_out(question), answer=answer_out(question))
        for question in questions
    ]
    return AnswerKeyResponse(
        paper_id=paper.id,
        subject_name=paper.subject_name,
        course_code=paper.course_code,
        institution_name=paper.institution_name,
        exam_title=paper.exam_title,
        max_marks=paper.max_marks,
        logo_data=paper.logo_data,
        entries=entries,
    )


async def regenerate_question(
    session: AsyncSession, paper_id: UUID, question_number: int, variant: str | None
):
    statement = (
        select(QuestionPaper)
        .where(QuestionPaper.id == paper_id)
        .options(selectinload(QuestionPaper.document).selectinload(Document.units))
    )
    paper = (await session.execute(statement)).scalar_one_or_none()
    if paper is None:
        raise LookupError("Question paper not found")
    if paper.status != "ready":
        raise GenerationStateError("Questions can only be regenerated after the paper is ready.")

    if not 1 <= question_number <= 25:
        raise ValueError("Question number must be between 1 and 25")

    slot_variant = ""
    if question_number >= 21:
        slot_variant = (variant or "").strip().lower()
        if slot_variant not in ("a", "b"):
            raise ValueError("Essay questions require variant 'a' or 'b'")
    elif variant:
        raise ValueError("Only Q21-Q25 accept an essay variant")

    q_statement = (
        select(Question)
        .where(
            Question.paper_id == paper.id,
            Question.question_number == question_number,
            Question.variant == slot_variant,
        )
        .options(selectinload(Question.answer))
    )
    question = (await session.execute(q_statement)).scalar_one_or_none()
    if question is None:
        raise LookupError("Question slot not found")

    unit = next(
        (item for item in paper.document.units if item.unit_number == question.unit_number),
        None,
    )
    if unit is None:
        raise GenerationStateError("The source unit for this question is missing.")

    generator = get_generator()
    if generator.mode == "openrouter" and not generator.is_configured:
        raise AIConfigurationError(
            "OPENROUTER_API_KEY is not configured. Add a key to backend/.env or use AI_MODE=mock."
        )

    if question.kind == "mcq":
        siblings = (
            await session.execute(
                select(Question.text).where(
                    Question.paper_id == paper.id,
                    Question.unit_number == question.unit_number,
                    Question.kind == "mcq",
                )
            )
        ).scalars()
        replacement = await generator.regenerate_mcq(
            unit_number=question.unit_number,
            unit_title=unit.title or f"Unit {question.unit_number}",
            content=unit.content,
            previous_questions=list(siblings),
            difficulty=paper.difficulty,
        )
        question.text = replacement.question
        question.options = replacement.options
        question.bloom_level = replacement.bloom_level
        question.course_outcome = f"CO{question.unit_number}"
        question.answer.correct_option = replacement.correct_option
        question.answer.explanation = replacement.explanation
        question.answer.key_points = []
        question.answer.rubric = []
    elif question.kind == "short":
        replacement = await generator.regenerate_short(
            unit_number=question.unit_number,
            unit_title=unit.title or f"Unit {question.unit_number}",
            content=unit.content,
            previous_question=question.text,
            difficulty=paper.difficulty,
        )
        question.text = replacement.question
        question.options = None
        question.bloom_level = replacement.bloom_level
        question.course_outcome = f"CO{question.unit_number}"
        question.answer.correct_option = None
        question.answer.explanation = None
        question.answer.key_points = replacement.answer_points
        question.answer.rubric = replacement.marking_rubric
    else:
        replacement = await generator.regenerate_essay_part(
            unit_number=question.unit_number,
            unit_title=unit.title or f"Unit {question.unit_number}",
            content=unit.content,
            variant=slot_variant,
            previous_question=question.text,
            difficulty=paper.difficulty,
        )
        question.text = replacement.question
        question.options = None
        question.bloom_level = replacement.bloom_level
        question.course_outcome = f"CO{question.unit_number}"
        question.answer.correct_option = None
        question.answer.explanation = None
        question.answer.key_points = replacement.answer_outline
        question.answer.rubric = replacement.marking_rubric

    paper.question_paper_pdf_path = None
    paper.answer_key_pdf_path = None
    paper.updated_at = _now()
    await session.commit()
    await session.refresh(question)
    # The answer relationship may be expired after commit; load it explicitly.
    await session.refresh(question, attribute_names=["answer"])
    return question


async def update_question(
    session: AsyncSession,
    paper_id: UUID,
    question_number: int,
    payload: QuestionUpdateRequest,
    variant: str | None,
):
    """Apply a teacher edit without rebuilding the whole paper."""
    statement = select(QuestionPaper).where(QuestionPaper.id == paper_id)
    paper = (await session.execute(statement)).scalar_one_or_none()
    if paper is None:
        raise LookupError("Question paper not found")
    if paper.status != "ready":
        raise GenerationStateError("Questions can only be edited after the paper is ready.")
    if not 1 <= question_number <= 25:
        raise ValueError("Question number must be between 1 and 25")

    slot_variant = ""
    if question_number >= 21:
        slot_variant = (variant or "").strip().lower()
        if slot_variant not in ("a", "b"):
            raise ValueError("Essay questions require variant 'a' or 'b'")
    elif variant:
        raise ValueError("Only Q21-Q25 accept an essay variant")

    q_statement = (
        select(Question)
        .where(
            Question.paper_id == paper.id,
            Question.question_number == question_number,
            Question.variant == slot_variant,
        )
        .options(selectinload(Question.answer))
    )
    question = (await session.execute(q_statement)).scalar_one_or_none()
    if question is None:
        raise LookupError("Question slot not found")

    fields = payload.model_fields_set

    if "text" in fields:
        text = (payload.text or "").strip()
        if len(text) < 8:
            raise ValueError("Question text must be at least 8 characters")
        question.text = text

    if "options" in fields:
        if question.kind != "mcq":
            raise ValueError("Only MCQ questions have options")
        cleaned = [str(item).strip() for item in (payload.options or []) if str(item).strip()]
        if len(cleaned) != 4:
            raise ValueError("MCQ questions require exactly four non-empty options")
        if len({item.casefold() for item in cleaned}) != 4:
            raise ValueError("MCQ options must be unique")
        question.options = cleaned

    if "bloom_level" in fields:
        if payload.bloom_level is None:
            raise ValueError("bloom_level cannot be null")
        question.bloom_level = payload.bloom_level

    if "course_outcome" in fields:
        expected = f"CO{question.unit_number}"
        if payload.course_outcome is not None and payload.course_outcome != expected:
            raise ValueError(
                f"{expected} is the course outcome mapped to Unit {question.unit_number}"
            )
        question.course_outcome = expected

    if payload.answer is not None:
        answer = question.answer
        if answer is None:
            answer = AnswerKey(paper_id=paper.id)
            question.answer = answer
        answer_fields = payload.answer.model_fields_set

        if "correct_option" in answer_fields:
            if question.kind != "mcq":
                raise ValueError("Only MCQ questions have a correct option")
            answer.correct_option = payload.answer.correct_option

        if "explanation" in answer_fields:
            if question.kind != "mcq":
                raise ValueError("Only MCQ questions have an explanation")
            explanation = (payload.answer.explanation or "").strip()
            answer.explanation = explanation or None

        if "key_points" in answer_fields:
            points = [
                str(item).strip()
                for item in (payload.answer.key_points or [])
                if str(item).strip()
            ]
            if len(points) < 3:
                raise ValueError("Provide at least three answer key points")
            answer.key_points = points

        if "rubric" in answer_fields:
            answer.rubric = [
                str(item).strip()
                for item in (payload.answer.rubric or [])
                if str(item).strip()
            ]

        if "answer_text" in answer_fields:
            answer_text = (payload.answer.answer_text or "").strip()
            answer.answer_text = answer_text or None

    paper.question_paper_pdf_path = None
    paper.answer_key_pdf_path = None
    paper.updated_at = _now()
    await session.commit()
    await session.refresh(question)
    await session.refresh(question, attribute_names=["answer"])
    return question
