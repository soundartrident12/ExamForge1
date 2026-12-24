"""Shared syllabus readiness, structure and dependency helpers.

The helpers in this module are deliberately side-effect free (apart from the
read-only dependency query) so the upload, library, EXAM and STUDY routes all
agree on what a "ready" syllabus is.

Legacy documents predate the ``extraction_status`` column.  They were inserted
with the column default (``ready``), so readiness is also verified against the
persisted units and the stored PDF.  A legacy row with missing structure or a
missing file is surfaced as ``failed`` instead of pretending to be usable.
"""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

import storage_service
from models import (
    AnswerKey,
    AudioLesson,
    Document,
    DocumentUnit,
    FlashcardDeck,
    LearningEvent,
    MindMap,
    PracticeQuiz,
    Presentation,
    QuestionPaper,
    RevisionPlan,
    StudyNote,
    StudyPlan,
    StudySchedule,
    StudyTimeAllocation,
    TutorThread,
    VideoGeneration,
)
from storage_service import StorageError

STATUS_PROCESSING = "processing"
STATUS_READY = "ready"
STATUS_FAILED = "failed"


def document_file_path(document: Document) -> Path | None:
    """Return the stored syllabus PDF path when the file is actually present.

    ``relative_file_path`` is the canonical storage-root-relative column.  The
    legacy ``stored_path`` mirror is only checked as a fallback; both go through
    :func:`storage_service.resolve_document_path`, so traversal is still
    rejected.
    """
    for value in (document.relative_file_path, document.stored_path):
        if not value:
            continue
        try:
            path = storage_service.resolve_document_path(value)
        except StorageError:
            continue
        if path.is_file():
            return path
    return None


def ordered_units(document: Document) -> list[DocumentUnit]:
    return sorted(document.units or [], key=lambda item: item.unit_number)


def normalised_topics(unit: DocumentUnit) -> list[tuple[str, list[str]]]:
    """Return persisted topics as ``(title, subtopics)`` without fabricating rows."""
    rows: list[tuple[str, list[str]]] = []
    raw_topics = unit.topics if isinstance(unit.topics, list) else []
    for item in raw_topics:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        if not title:
            continue
        raw_subtopics = item.get("subtopics")
        subtopics: list[str] = []
        if isinstance(raw_subtopics, list):
            for value in raw_subtopics:
                if isinstance(value, str) and value.strip():
                    subtopics.append(value.strip())
        rows.append((title, subtopics))
    return rows


def structure_issues(document: Document) -> list[str]:
    """Validate the extracted structure required for a usable syllabus."""
    issues: list[str] = []
    units = ordered_units(document)
    if not units:
        return ["No units were detected in this PDF."]

    seen: set[int] = set()
    for unit in units:
        if unit.unit_number < 1 or unit.unit_number > 50:
            issues.append(f"Unit {unit.unit_number} has an invalid unit number.")
        if unit.unit_number in seen:
            issues.append(f"Unit {unit.unit_number} appears more than once.")
        seen.add(unit.unit_number)
        if not (unit.title or "").strip():
            issues.append(f"Unit {unit.unit_number} is missing a title.")
        if not normalised_topics(unit):
            issues.append(f"Unit {unit.unit_number} has no extracted topics.")
    return issues


def document_counts(document: Document) -> tuple[int, int, int]:
    units = ordered_units(document)
    topics = 0
    subtopics = 0
    for unit in units:
        rows = normalised_topics(unit)
        topics += len(rows)
        subtopics += sum(len(subtopics_row) for _, subtopics_row in rows)
    return len(units), topics, subtopics


def effective_status(document: Document) -> tuple[str, str | None]:
    """Return the *effective* status and an actionable error if not ready."""
    stored = (getattr(document, "extraction_status", None) or STATUS_READY).strip().lower()
    file_path = document_file_path(document)

    if stored == STATUS_FAILED:
        return (
            STATUS_FAILED,
            (document.extraction_error or "").strip()
            or "Extraction failed. Try extracting the PDF again.",
        )

    if file_path is None:
        return (
            STATUS_FAILED,
            (document.extraction_error or "").strip()
            or "Original PDF file is missing from storage.",
        )

    if stored == STATUS_PROCESSING:
        return STATUS_PROCESSING, None

    issues = structure_issues(document)
    if issues:
        return STATUS_FAILED, " ".join(issues)

    return STATUS_READY, None


async def document_dependencies(
    session: AsyncSession, document_id: uuid.UUID
) -> list[dict[str, Any]]:
    """Count every record that references this syllabus.

    These are the same tables that would otherwise be cascade-deleted by the
    database foreign keys.  Returning counts lets the API block destructive
    deletion with a precise explanation instead of silently removing content.
    """
    checks: list[tuple[str, str, Any]] = [
        ("question_papers", "Question papers", select(func.count()).select_from(QuestionPaper).where(QuestionPaper.document_id == document_id)),
        (
            "answer_keys",
            "Answer keys",
            select(func.count())
            .select_from(AnswerKey)
            .join(QuestionPaper, AnswerKey.paper_id == QuestionPaper.id)
            .where(QuestionPaper.document_id == document_id),
        ),
        ("study_plans", "Study plans", select(func.count()).select_from(StudyPlan).where(StudyPlan.document_id == document_id)),
        ("study_schedules", "Study schedules & sessions", select(func.count()).select_from(StudySchedule).where(StudySchedule.document_id == document_id)),
        ("mind_maps", "Mind maps", select(func.count()).select_from(MindMap).where(MindMap.document_id == document_id)),
        ("study_notes", "Study notes", select(func.count()).select_from(StudyNote).where(StudyNote.document_id == document_id)),
        ("flashcard_decks", "Flashcard decks", select(func.count()).select_from(FlashcardDeck).where(FlashcardDeck.document_id == document_id)),
        ("practice_quizzes", "Practice quizzes", select(func.count()).select_from(PracticeQuiz).where(PracticeQuiz.document_id == document_id)),
        ("learning_events", "Learning progress records", select(func.count()).select_from(LearningEvent).where(LearningEvent.document_id == document_id)),
        ("revision_plans", "Revision plans", select(func.count()).select_from(RevisionPlan).where(RevisionPlan.document_id == document_id)),
        ("time_allocations", "Time allocations", select(func.count()).select_from(StudyTimeAllocation).where(StudyTimeAllocation.document_id == document_id)),
        ("tutor_threads", "AI tutor threads", select(func.count()).select_from(TutorThread).where(TutorThread.document_id == document_id)),
        ("audio_lessons", "Audio lessons", select(func.count()).select_from(AudioLesson).where(AudioLesson.document_id == document_id)),
        ("presentations", "Presentation decks", select(func.count()).select_from(Presentation).where(Presentation.document_id == document_id)),
        ("video_generations", "Teaching videos", select(func.count()).select_from(VideoGeneration).where(VideoGeneration.document_id == document_id)),
    ]

    dependencies: list[dict[str, Any]] = []
    for key, label, statement in checks:
        count = int((await session.execute(statement)).scalar_one() or 0)
        if count > 0:
            dependencies.append({"key": key, "label": label, "count": count})
    return dependencies


def dependency_message(dependencies: list[dict[str, Any]]) -> str:
    parts = [f"{item['count']} {item['label'].lower()}" for item in dependencies]
    if len(parts) == 1:
        detail = parts[0]
    elif len(parts) == 2:
        detail = f"{parts[0]} and {parts[1]}"
    else:
        detail = ", ".join(parts[:-1]) + f", and {parts[-1]}"
    return (
        "This syllabus cannot be deleted because it is still used by "
        f"{detail}. Remove or reassign those items first; nothing was deleted."
    )
