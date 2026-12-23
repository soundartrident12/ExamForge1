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
from docx_service import build_answer_key_docx, build_question_paper_docx
from models import (
    AnswerKey,
    Document,
    DocumentUnit,
    PaperDocument,
    Question,
    QuestionPaper,
)
from pdf_service import (
    AnswerData,
    ExamContext,
    ExamQuestionData,
    generate_answer_key_pdf,
    generate_question_paper_pdf,
)
from storage_service import (
    ANSWER_KEY_DOCX,
    ANSWER_KEY_PDF,
    QUESTION_DOCX,
    QUESTION_PDF,
    current_documents,
    new_generated_path,
    next_version,
    register_paper_document,
    remove_file,
    resolve_document_path,
    resolved_if_present,
    stat_file,
)
from schemas import (
    AnswerDraft,
    AnswerKeyEntry,
    AnswerKeyResponse,
    AnswerOut,
    DraftQuestion,
    ExamPaperDraft,
    PaperProgress,
    PatternDefinition,
    QuestionOut,
    QuestionUpdateRequest,
    UnitGeneration,
    UnitPatternCounts,
    UnitProgress,
    default_pattern,
)
from sse import publish

logger = logging.getLogger(__name__)


class GenerationStateError(RuntimeError):
    pass


DocumentRow = PaperDocument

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


def numbering_plan(
    selected_units: list[int],
    per_unit_pattern: list[UnitPatternCounts] | None = None,
) -> tuple[dict[int, dict[str, int]], PatternDefinition]:
    """Compute the start number and counts for each part of every unit.

    Part A is numbered first across all units, then Part B, then Part C. Each
    either/or pair occupies one number with two alternatives (a/b), so marks
    for a pair are counted once.
    """
    units = sorted(set(selected_units))
    if not units:
        raise GenerationStateError("At least one unit must be selected")
    if per_unit_pattern:
        pattern = PatternDefinition(per_unit=per_unit_pattern)
    else:
        pattern = default_pattern(units)

    plan: dict[int, dict[str, int]] = {}
    number = 1
    for unit in units:
        counts = pattern.counts_for(unit)
        plan[unit] = {
            "mcq_start": number,
            "mcq_count": counts.mcq_count,
            "short_start": 0,
            "short_count": counts.short_count,
            "essay_start": 0,
            "essay_pair_count": counts.essay_pair_count,
        }
        number += counts.mcq_count
    for unit in units:
        plan[unit]["short_start"] = number
        number += plan[unit]["short_count"]
    for unit in units:
        plan[unit]["essay_start"] = number
        number += plan[unit]["essay_pair_count"]
    return plan, pattern


def _unit_draft_questions(
    generation: UnitGeneration,
    unit_number: int,
    plan: dict[int, dict[str, int]],
) -> list[DraftQuestion]:
    """Build persisted rows for one unit using the teacher's pattern counts."""
    config = plan[unit_number]
    questions: list[DraftQuestion] = []
    position = 1

    mcqs = generation.mcqs[: config["mcq_count"]]
    if len(mcqs) != config["mcq_count"]:
        raise GenerationStateError(
            f"Unit {unit_number} needs {config['mcq_count']} MCQs, "
            f"got {len(generation.mcqs)}"
        )
    for index, mcq in enumerate(mcqs):
        questions.append(
            DraftQuestion(
                question_number=config["mcq_start"] + index,
                part="A",
                unit_number=unit_number,
                kind="mcq",
                marks=1,
                text=mcq.question,
                options=mcq.options,
                bloom_level=mcq.bloom_level,
                course_outcome=f"CO{unit_number}",
                position=position,
                answer=AnswerDraft(
                    correct_option=mcq.correct_option, explanation=mcq.explanation
                ),
            )
        )
        position += 1

    shorts = generation.short_questions[: config["short_count"]]
    if len(shorts) != config["short_count"]:
        raise GenerationStateError(
            f"Unit {unit_number} needs {config['short_count']} short-answer "
            f"questions, got {len(generation.short_questions)}"
        )
    for index, short in enumerate(shorts):
        questions.append(
            DraftQuestion(
                question_number=config["short_start"] + index,
                part="B",
                unit_number=unit_number,
                kind="short",
                marks=5,
                text=short.question,
                bloom_level=short.bloom_level,
                course_outcome=f"CO{unit_number}",
                position=position,
                answer=AnswerDraft(
                    key_points=short.answer_points,
                    rubric=short.marking_rubric,
                ),
            )
        )
        position += 1

    pairs = generation.essay_pairs[: config["essay_pair_count"]]
    if len(pairs) != config["essay_pair_count"]:
        raise GenerationStateError(
            f"Unit {unit_number} needs {config['essay_pair_count']} either/or "
            f"pairs, got {len(generation.essay_pairs)}"
        )
    for index, pair in enumerate(pairs):
        number = config["essay_start"] + index
        for variant, part in (("a", pair.part_a), ("b", pair.part_b)):
            questions.append(
                DraftQuestion(
                    question_number=number,
                    part="C",
                    unit_number=unit_number,
                    kind="essay",
                    variant=variant,
                    marks=10,
                    text=part.question,
                    bloom_level=part.bloom_level,
                    course_outcome=f"CO{unit_number}",
                    position=position,
                    answer=AnswerDraft(
                        key_points=part.answer_outline,
                        rubric=part.marking_rubric,
                    ),
                )
            )
            position += 1
    return questions


def _event_questions(items: list[DraftQuestion]) -> list[dict[str, Any]]:
    return [
        {
            "question_number": item.question_number,
            "part": item.part,
            "unit_number": item.unit_number,
            "kind": item.kind,
            "variant": item.variant,
            "marks": item.marks,
            "text": item.text,
            "options": item.options,
            "bloom_level": item.bloom_level,
            "course_outcome": item.course_outcome,
            "answer": item.answer.model_dump(),
        }
        for item in items
    ]


def assemble_paper(
    generations: dict[int, UnitGeneration],
    selected_units: list[int] | None = None,
    per_unit_pattern: list[UnitPatternCounts] | None = None,
) -> ExamPaperDraft:
    modern = selected_units is not None
    units = sorted(selected_units or range(1, 6))
    plan, pattern = numbering_plan(units, per_unit_pattern if modern else None)

    questions: list[DraftQuestion] = []
    for unit in units:
        generation = generations.get(unit)
        if generation is None:
            raise GenerationStateError(f"Missing generated content for Unit {unit}")
        questions.extend(_unit_draft_questions(generation, unit, plan))

    if modern:
        return ExamPaperDraft(
            questions=questions,
            selected_units=units,
            per_unit_pattern=pattern.per_unit,
        )
    return ExamPaperDraft(questions=questions)


async def _save_questions(
    session: AsyncSession, paper: QuestionPaper, draft: ExamPaperDraft
) -> None:
    await session.execute(delete(Question).where(Question.paper_id == paper.id))
    await session.flush()
    await _save_question_items(session, paper, draft.questions)


async def _save_question_items(
    session: AsyncSession, paper: QuestionPaper, items: list[DraftQuestion]
) -> None:
    for item in sorted(items, key=lambda q: (q.question_number, q.variant)):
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
        selected_units=paper.selected_units or [],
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


EXPECTED_UNIT_ROWS = 6  # legacy default: 3 MCQs + 1 short answer + 1 pair × 2 variants


def _unit_rows_complete(
    questions: list[Question], counts: UnitPatternCounts | None = None
) -> bool:
    counts = counts or UnitPatternCounts(unit_number=1)
    if len(questions) != counts.row_count:
        return False
    mcqs = [item for item in questions if item.kind == "mcq"]
    shorts = [item for item in questions if item.kind == "short"]
    essays = [item for item in questions if item.kind == "essay"]
    return (
        len(mcqs) == counts.mcq_count
        and len(shorts) == counts.short_count
        and len(essays) == counts.essay_pair_count * 2
        and len({item.question_number for item in essays}) == counts.essay_pair_count
    )


async def _load_questions_with_answers(
    session: AsyncSession, paper_id: UUID
) -> list[Question]:
    statement = (
        select(Question)
        .where(Question.paper_id == paper_id)
        .options(selectinload(Question.answer))
        .order_by(Question.question_number, Question.variant)
    )
    return list((await session.execute(statement)).scalars())


def _draft_from_models(
    questions: list[Question],
    selected_units: list[int] | None,
    per_unit_pattern: list[UnitPatternCounts] | None = None,
) -> ExamPaperDraft:
    return ExamPaperDraft(
        questions=[
            DraftQuestion(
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
                answer=AnswerDraft(
                    correct_option=item.answer.correct_option if item.answer else None,
                    explanation=item.answer.explanation if item.answer else None,
                    key_points=item.answer.key_points if item.answer else [],
                    rubric=item.answer.rubric if item.answer else [],
                    answer_text=item.answer.answer_text if item.answer else None,
                ),
            )
            for item in questions
        ],
        selected_units=selected_units,
        per_unit_pattern=per_unit_pattern,
    )


async def run_paper_generation(
    paper_id: UUID, force_units: set[int] | None = None
) -> None:
    """Background generation task. Owns its own database session.

    Units that already have a complete set of persisted questions are skipped,
    so a retry only regenerates failed or pending units. ``force_units`` forces
    specific units to be regenerated.
    """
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
            selected_units = sorted(paper.selected_units or [unit.unit_number for unit in units])
            selected_unit_rows = [unit for unit in units if unit.unit_number in selected_units]
            # Legacy papers (created before flexible patterns) keep the original
            # 90-mark, 3/1/1-per-unit layout unless a pattern snapshot exists.
            legacy_layout = not paper.selected_units
            pattern_rows = paper.per_unit_pattern or []
            plan, pattern = numbering_plan(
                selected_units,
                None if legacy_layout or not pattern_rows else pattern_rows,
            )
            force_units = set(force_units or set())

            # Resume support: keep already-complete units from a previous run and
            # only regenerate units that are missing questions or explicitly forced.
            existing_questions = await _load_questions_with_answers(session, paper.id)
            questions_by_unit: dict[int, list[Question]] = {}
            for question in existing_questions:
                questions_by_unit.setdefault(question.unit_number, []).append(question)
            completed_units = {
                unit_number
                for unit_number in selected_units
                if unit_number not in force_units
                and _unit_rows_complete(
                    questions_by_unit.get(unit_number, []),
                    pattern.counts_for(unit_number),
                )
            }

            paper.status = "processing"
            paper.started_at = paper.started_at or _now()
            paper.error_message = None
            paper.completed_at = None
            paper.model_name = (
                "mock-generator"
                if settings.ai_mode == "mock"
                else settings.openrouter_model
            )
            initial = initial_progress(selected_unit_rows)
            for row in initial["units"]:
                if row["unit"] in completed_units:
                    row["status"] = "done"
            _set_progress(
                paper,
                stage="generating",
                percent=3,
                message=(
                    "Resuming generation for failed or pending units"
                    if completed_units
                    else "Generating questions unit by unit"
                ),
                units=initial["units"],
            )
            await session.commit()

            generator = get_generator()
            if generator.mode == "openrouter" and not generator.is_configured:
                paper.status = "failed"
                paper.error_message = (
                    "No AI provider is configured. Add OPENROUTER_API_KEY (primary) "
                    "or GROQ_API_KEY (fallback) to backend/.env and retry generation."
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
                "selected_units": selected_units,
            }
            failed_units: dict[int, str] = {}
            completed_count = len(completed_units)
            total_units = max(len(selected_units), 1)

            for unit in selected_unit_rows:
                if unit.unit_number in completed_units:
                    continue
                selected_topics = (paper.selected_topics or {}).get(str(unit.unit_number), [])
                _set_unit_status(paper, unit.unit_number, "generating")
                _set_progress(
                    paper,
                    stage="generating",
                    percent=3 + int((completed_count / total_units) * 80),
                    message=f"Generating Unit {unit.unit_number}: {unit.title or ''}".strip(),
                )
                await session.commit()
                await publish(
                    paper.id,
                    "unit_started",
                    {
                        "unit_number": unit.unit_number,
                        "selected_topic_count": len(selected_topics),
                        "message": f"Generating Unit {unit.unit_number}",
                    },
                )
                try:
                    counts = pattern.counts_for(unit.unit_number)
                    generation = await generator.generate_unit(
                        unit_number=unit.unit_number,
                        unit_title=unit.title or f"Unit {unit.unit_number}",
                        content=unit.content,
                        exam_metadata=metadata,
                        selected_topics=selected_topics,
                        mcq_count=counts.mcq_count,
                        short_count=counts.short_count,
                        essay_pair_count=counts.essay_pair_count,
                    )
                    unit_items = _unit_draft_questions(
                        generation,
                        unit.unit_number,
                        plan,
                    )
                    # Replace any partial rows from an earlier failed attempt only
                    # after the new generation has succeeded.
                    await session.execute(
                        delete(Question).where(
                            Question.paper_id == paper.id,
                            Question.unit_number == unit.unit_number,
                        )
                    )
                    await session.flush()
                    await _save_question_items(session, paper, unit_items)
                    completed_count += 1
                    _set_unit_status(paper, unit.unit_number, "done")
                    _set_progress(
                        paper,
                        stage="generating",
                        percent=3 + int((completed_count / total_units) * 80),
                        message=f"Unit {unit.unit_number} complete",
                    )
                    await session.commit()
                    await publish(
                        paper.id,
                        "unit_completed",
                        {
                            "unit_number": unit.unit_number,
                            "questions": _event_questions(unit_items),
                            "message": f"Unit {unit.unit_number} complete",
                        },
                    )
                except AIConfigurationError as exc:
                    _set_unit_status(
                        paper, unit.unit_number, "failed", error=str(exc)[:500]
                    )
                    failed_units[unit.unit_number] = str(exc)
                    await session.commit()
                    # A bad key affects every provider, so stop immediately.
                    break
                except Exception as exc:  # noqa: BLE001
                    logger.exception("Unit %s generation failed", unit.unit_number)
                    message = f"Unit {unit.unit_number} generation failed: {exc}"
                    _set_unit_status(
                        paper, unit.unit_number, "failed", error=str(exc)[:500]
                    )
                    failed_units[unit.unit_number] = message
                    await session.commit()
                    # Keep generating the remaining units so the teacher can see
                    # exactly which units succeeded and retry only the failures.
                    continue

            if failed_units:
                summary = " | ".join(
                    f"Unit {unit}: {error}"
                    for unit, error in sorted(failed_units.items())
                )
                paper.status = "failed"
                paper.error_message = summary[:2000]
                paper.completed_at = _now()
                _set_progress(
                    paper,
                    stage="failed",
                    message=(
                        f"{len(failed_units)} unit(s) failed. Retry only the failed "
                        "units from the progress panel."
                    ),
                )
                await session.commit()
                await publish(
                    paper.id,
                    "paper_failed",
                    {
                        "paper_id": str(paper.id),
                        "message": paper.error_message,
                        "failed_units": sorted(failed_units),
                    },
                )
                return

            _set_progress(
                paper,
                stage="assembling",
                percent=85,
                message="Validating selected-unit pattern and assembly",
            )
            await session.commit()

            all_questions = await _load_questions_with_answers(session, paper.id)
            try:
                draft = _draft_from_models(
                    all_questions,
                    None if legacy_layout else selected_units,
                    None if legacy_layout else pattern.per_unit,
                )
            except Exception as exc:  # noqa: BLE001
                paper.status = "failed"
                paper.error_message = f"Generated content failed pattern validation: {exc}"
                paper.completed_at = _now()
                _set_progress(paper, stage="failed", message=paper.error_message)
                await session.commit()
                await publish(
                    paper.id,
                    "paper_failed",
                    {"paper_id": str(paper.id), "message": paper.error_message},
                )
                return

            _set_progress(
                paper,
                stage="rendering",
                percent=93,
                message="Building question paper PDF, Word document and answer key",
            )
            await session.commit()

            try:
                await ensure_documents(session, paper, questions=all_questions)
            except Exception as exc:  # noqa: BLE001
                logger.exception("Document rendering failed for paper %s", paper_id)
                paper.status = "failed"
                paper.error_message = f"Document rendering failed: {exc}"
                paper.completed_at = _now()
                _set_progress(paper, stage="failed", message=paper.error_message)
                await session.commit()
                return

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
            await publish(
                paper.id,
                "paper_completed",
                {"paper_id": str(paper.id), "max_marks": paper.max_marks},
            )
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
                    await publish(
                        paper_id,
                        "paper_failed",
                        {"paper_id": str(paper_id), "message": paper.error_message},
                    )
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


async def ensure_documents(
    session: AsyncSession,
    paper: QuestionPaper,
    *,
    force: bool = False,
    questions: list[Question] | None = None,
) -> dict[str, DocumentRow]:
    """Generate every missing export file and register it in PostgreSQL.

    Files are written to a new unique name and only then inserted as the
    current version, so an existing valid document is never overwritten.
    """
    if questions is None:
        questions = await _load_questions_with_answers(session, paper.id)
    if not questions:
        raise GenerationStateError("No saved questions were found for this paper.")

    pdf_questions = [_pdf_question_from_model(question) for question in questions]
    ctx = _pdf_context(paper)
    existing = await current_documents(session, paper.id)
    result: dict[str, DocumentRow] = dict(existing)

    for document_type in (QUESTION_PDF, QUESTION_DOCX, ANSWER_KEY_PDF, ANSWER_KEY_DOCX):
        current = existing.get(document_type)
        if not force and resolved_if_present(current) is not None:
            continue

        version = await next_version(session, paper.id, document_type)
        path = new_generated_path(
            document_type, paper.subject_name, paper.id, version
        )
        try:
            if document_type == QUESTION_PDF:
                await asyncio.to_thread(
                    generate_question_paper_pdf, ctx, pdf_questions, path
                )
            elif document_type == ANSWER_KEY_PDF:
                await asyncio.to_thread(
                    generate_answer_key_pdf, ctx, pdf_questions, path
                )
            elif document_type == ANSWER_KEY_DOCX:
                await asyncio.to_thread(
                    build_answer_key_docx, paper, questions, path
                )
            else:
                await asyncio.to_thread(
                    build_question_paper_docx, paper, questions, path
                )
            stored = stat_file(path, document_type)
            result[document_type] = await register_paper_document(
                session,
                paper,
                document_type=document_type,
                stored=stored,
                version=version,
            )
        except Exception as exc:  # noqa: BLE001
            remove_file(path)
            logger.exception(
                "Could not build %s for paper %s", document_type, paper.id
            )
            if resolved_if_present(current) is None:
                raise GenerationStateError(
                    f"Could not generate {document_type}: {exc}"
                ) from exc

    question_pdf = result.get(QUESTION_PDF)
    answer_pdf = result.get(ANSWER_KEY_PDF)
    # Legacy mirrors keep relative paths only; the registry is authoritative.
    if question_pdf is not None:
        paper.question_paper_pdf_path = question_pdf.relative_file_path
    if answer_pdf is not None:
        paper.answer_key_pdf_path = answer_pdf.relative_file_path
    paper.updated_at = _now()
    await session.commit()
    return result


async def ensure_pdfs(session: AsyncSession, paper: QuestionPaper) -> tuple[Path, Path]:
    if paper.status != "ready":
        raise GenerationStateError("PDFs are available only after generation completes.")
    documents = await ensure_documents(session, paper)
    q_row = documents.get(QUESTION_PDF)
    a_row = documents.get(ANSWER_KEY_PDF)
    q_path = resolve_document_path(q_row.relative_file_path) if q_row else None
    a_path = resolve_document_path(a_row.relative_file_path) if a_row else None
    if q_path is None or a_path is None:
        raise GenerationStateError("Generated PDF files are missing.")
    return q_path, a_path


async def recover_missing_documents(session: AsyncSession) -> int:
    """Regenerate missing PDF/DOCX files for ready papers from saved DB questions."""
    papers = (
        await session.execute(
            select(QuestionPaper).where(QuestionPaper.status == "ready")
        )
    ).scalars().all()
    recovered = 0
    for paper in papers:
        existing = await current_documents(session, paper.id)
        missing_pdf_slots = sum(
            1
            for doc_type in (QUESTION_PDF, ANSWER_KEY_PDF)
            if resolved_if_present(existing.get(doc_type)) is None
        )
        if missing_pdf_slots == 0:
            continue
        try:
            await ensure_documents(session, paper)
            recovered += missing_pdf_slots
        except GenerationStateError:
            continue
    return recovered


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
        max_marks=paper.max_marks,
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
        selected_units=paper.selected_units or [],
        selected_topics=paper.selected_topics or {},
        per_unit_pattern=[
            UnitPatternCounts.model_validate(item)
            for item in (paper.per_unit_pattern or [])
        ],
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
        selected_units=paper.selected_units or [],
        selected_topics=paper.selected_topics or {},
        entries=entries,
    )


def _paper_essay_numbers(
    units: list[int], plan: dict[int, dict[str, int]]
) -> set[int]:
    numbers: set[int] = set()
    for unit in units:
        start = plan[unit]["essay_start"]
        numbers.update(
            range(start, start + plan[unit]["essay_pair_count"])
        )
    return numbers


def _paper_pattern_context(paper: QuestionPaper):
    units = sorted(paper.selected_units or [1, 2, 3, 4, 5])
    rows = paper.per_unit_pattern or []
    plan, pattern = numbering_plan(units, None if not rows else rows)
    max_number = sum(
        plan[unit]["mcq_count"]
        + plan[unit]["short_count"]
        + plan[unit]["essay_pair_count"]
        for unit in units
    )
    return units, plan, pattern, max_number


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

    units, plan, pattern, max_number = _paper_pattern_context(paper)
    if not 1 <= question_number <= max_number:
        raise ValueError(f"Question number must be between 1 and {max_number}")

    essay_numbers = _paper_essay_numbers(units, plan)
    slot_variant = ""
    if question_number in essay_numbers:
        slot_variant = (variant or "").strip().lower()
        if slot_variant not in ("a", "b"):
            raise ValueError("Essay questions require variant 'a' or 'b'")
    elif variant:
        raise ValueError("Only Part C questions accept an essay variant")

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
            selected_topics=(paper.selected_topics or {}).get(str(question.unit_number), []),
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
            selected_topics=(paper.selected_topics or {}).get(str(question.unit_number), []),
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
            selected_topics=(paper.selected_topics or {}).get(str(question.unit_number), []),
        )
        question.text = replacement.question
        question.options = None
        question.bloom_level = replacement.bloom_level
        question.course_outcome = f"CO{question.unit_number}"
        question.answer.correct_option = None
        question.answer.explanation = None
        question.answer.key_points = replacement.answer_outline
        question.answer.rubric = replacement.marking_rubric

    paper.updated_at = _now()
    await session.commit()
    # Rebuild the exports into new versioned files. A failure here must not
    # invalidate the successful edit; the previous valid documents remain.
    try:
        await ensure_documents(session, paper, force=True)
    except Exception:  # noqa: BLE001
        logger.exception(
            "Could not refresh export documents for paper %s after edit", paper.id
        )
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
    units, plan, pattern, max_number = _paper_pattern_context(paper)
    if not 1 <= question_number <= max_number:
        raise ValueError(f"Question number must be between 1 and {max_number}")

    essay_numbers = _paper_essay_numbers(units, plan)
    slot_variant = ""
    if question_number in essay_numbers:
        slot_variant = (variant or "").strip().lower()
        if slot_variant not in ("a", "b"):
            raise ValueError("Essay questions require variant 'a' or 'b'")
    elif variant:
        raise ValueError("Only Part C questions accept an essay variant")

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

    paper.updated_at = _now()
    await session.commit()
    # Rebuild the exports into new versioned files. A failure here must not
    # invalidate the successful edit; the previous valid documents remain.
    try:
        await ensure_documents(session, paper, force=True)
    except Exception:  # noqa: BLE001
        logger.exception(
            "Could not refresh export documents for paper %s after edit", paper.id
        )
    await session.refresh(question)
    await session.refresh(question, attribute_names=["answer"])
    return question
