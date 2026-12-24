"""STUDY service layer.

All persistence here is additive. Syllabus data is read from the existing
``documents`` / ``document_units`` tables and is only ever queried through a
teacher ownership check.
"""

from __future__ import annotations

import asyncio
import math
import logging
import re
import uuid
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Iterable, Sequence

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

import study_ai
from ai_generator import AIError

logger = logging.getLogger(__name__)
from models import (
    Document,
    DocumentUnit,
    FlashcardDeck,
    LearningEvent,
    MindMap,
    PracticeQuiz,
    QuizAttempt,
    RevisionPlan,
    StudyNote,
    StudyPlan,
    StudyPlanTask,
    StudySchedule,
    StudyTimeAllocation,
    Teacher,
)
from study_schemas import (
    Flashcard,
    FlashcardAIDraft,
    FlashcardDeckOut,
    FlashcardGenerateRequest,
    FlashcardReviewRequest,
    FlashcardEnhancedAIDraft,
    MindMapAIDraft,
    MindMapGenerateRequest,
    MindMapNode,
    MindMapOut,
    MindMapUpdateRequest,
    NoteGenerateRequest,
    NoteSection,
    PracticeQuizAIDraft,
    PracticeQuizOut,
    QuizAttemptCreateRequest,
    QuizAttemptOut,
    QuizEnhancedAIDraft,
    QuizGenerateRequest,
    QuizQuestion,
    QuizResultItem,
    RevisionGenerateRequest,
    RevisionItem,
    RevisionItemUpdate,
    RevisionPlanOut,
    ScheduleGenerateRequest,
    ScheduleOut,
    ScheduleSession,
    ScheduleSessionUpdate,
    ScheduleUpdateRequest,
    StudyDashboardOut,
    StudyNoteAIDraft,
    StudyNoteOut,
    StudyNoteUpdateRequest,
    StudyPlanGenerateRequest,
    StudyPlanOut,
    StudyPlanSummary,
    StudyPlanTaskOut,
    StudyPlanTaskUpdate,
    StudyPlanUpdateRequest,
    StudyProgressOut,
    StudyScope,
    TimeAllocationGenerateRequest,
    TimeAllocationItem,
    TimeAllocationOut,
    TimeAllocationUpdateRequest,
    QuizEnhancedAIDraft,
    FlashcardEnhancedAIDraft,
    MindMapAIDraft,
)

PRIORITY_WEIGHT = {"High": 3.0, "Medium": 2.0, "Low": 1.4}
PRIORITY_ORDER = {"High": 0, "Medium": 1, "Low": 2}
HIGH_SIGNAL_WORDS = {
    "algorithm",
    "analysis",
    "application",
    "architecture",
    "design",
    "development",
    "implementation",
    "management",
    "model",
    "optimization",
    "process",
    "programming",
    "system",
    "technique",
    "theory",
    "transaction",
}
DISCLAIMER = (
    "Priority levels are study-effort recommendations based on extracted "
    "syllabus structure and topic size. They are not examination predictions."
)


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


@dataclass(frozen=True)
class TaskSpec:
    leaf: StudyLeaf
    minutes: int
    priority: str
    kind: str
    explanation: str
    position: int


# ---------------------------------------------------------------------------
# Ownership and syllabus helpers
# ---------------------------------------------------------------------------


async def load_study_document(
    session: AsyncSession,
    document_id: uuid.UUID,
    teacher_id: uuid.UUID,
    *,
    require_ready: bool = True,
) -> Document:
    document = (
        await session.execute(
            select(Document)
            .where(Document.id == document_id, Document.teacher_id == teacher_id)
            .options(selectinload(Document.units))
        )
    ).scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Syllabus not found")
    if require_ready:
        import document_status

        status_value, error = document_status.effective_status(document)
        if status_value == document_status.STATUS_PROCESSING:
            raise HTTPException(
                status_code=409,
                detail="Confirm this syllabus in the Syllabus Library before using it in Study.",
            )
        if status_value != document_status.STATUS_READY:
            raise HTTPException(
                status_code=422,
                detail=error
                or "This syllabus has no usable extracted structure. Re-extract it before using it in Study.",
            )
    return document


def _ordered_units(document: Document) -> list[DocumentUnit]:
    return sorted(document.units or [], key=lambda item: item.unit_number)


def _topic_rows(unit: DocumentUnit) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for item in unit.topics or []:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        if not title:
            continue
        raw_subtopics = item.get("subtopics") or []
        subtopics = tuple(
            str(value).strip()
            for value in raw_subtopics
            if isinstance(value, str) and value.strip()
        )
        rows.append({"title": title, "subtopics": subtopics})
    if not rows:
        rows.append(
            {
                "title": unit.title or f"Unit {unit.unit_number}",
                "subtopics": (),
            }
        )
    return rows


def _subtopic_key(unit_number: int, topic_title: str) -> str:
    return f"{unit_number}::{topic_title}"


def resolve_scope(document: Document, scope: StudyScope | None) -> list[StudyLeaf]:
    """Resolve selected units/topics/subtopics to unique study leaves."""
    effective = scope or StudyScope()
    units = _ordered_units(document)
    available_units = {unit.unit_number: unit for unit in units}
    wanted_units = (
        set(effective.selected_units)
        if effective.selected_units
        else set(available_units)
    )
    leaves: list[StudyLeaf] = []
    for unit in units:
        if unit.unit_number not in wanted_units:
            continue
        topics = _topic_rows(unit)
        unit_key = str(unit.unit_number)
        topic_filter_present = unit_key in effective.selected_topics
        wanted_topics = (
            set(effective.selected_topics.get(unit_key, []))
            if topic_filter_present
            else {row["title"] for row in topics}
        )
        for topic in topics:
            if topic["title"] not in wanted_topics:
                continue
            sub_key = _subtopic_key(unit.unit_number, topic["title"])
            selected_subtopics = effective.selected_subtopics.get(sub_key)
            if selected_subtopics:
                for subtopic in selected_subtopics:
                    leaves.append(
                        StudyLeaf(
                            unit_number=unit.unit_number,
                            unit_title=unit.title or f"Unit {unit.unit_number}",
                            topic_title=topic["title"],
                            subtopic_title=subtopic,
                            unit_content=unit.content,
                            topic_subtopics=topic["subtopics"],
                        )
                    )
            else:
                leaves.append(
                    StudyLeaf(
                        unit_number=unit.unit_number,
                        unit_title=unit.title or f"Unit {unit.unit_number}",
                        topic_title=topic["title"],
                        subtopic_title=None,
                        unit_content=unit.content,
                        topic_subtopics=topic["subtopics"],
                    )
                )
    # Deduplicate: a subtopic list and a topic-level leaf can overlap if a client
    # sends both. Keep the most specific leaf.
    unique: dict[str, StudyLeaf] = {}
    for leaf in leaves:
        unique.setdefault(leaf.key, leaf)
    result = list(unique.values())
    if not result:
        raise HTTPException(
            status_code=422,
            detail="Select at least one syllabus topic or subtopic.",
        )
    return result


def _topic_priority(leaf: StudyLeaf) -> tuple[str, str]:
    title = leaf.topic_title.casefold()
    subtopic_count = len(leaf.topic_subtopics)
    signal = any(word in title for word in HIGH_SIGNAL_WORDS)
    if subtopic_count >= 3 or signal:
        reason = (
            f"Marked High because “{leaf.topic_title}” has "
            f"{subtopic_count} listed subtopic(s)"
            + (" and application-oriented syllabus wording" if signal else "")
            + ". This is a study-effort recommendation, not an examination prediction."
        )
        return "High", reason
    if subtopic_count:
        return (
            "Medium",
            f"Marked Medium because “{leaf.topic_title}” has {subtopic_count} "
            "listed subtopic(s). This is a study-effort recommendation, not an examination prediction.",
        )
    return (
        "Low",
        f"Marked Low because “{leaf.topic_title}” is a compact topic in the extracted "
        "syllabus. Revisit it after the larger topics. This is a study-effort recommendation.",
    )


def _chunk_minutes(minutes: int, max_chunk: int = 45) -> list[int]:
    minutes = max(1, int(minutes))
    if minutes <= max_chunk:
        return [minutes]
    chunks: list[int] = []
    remaining = minutes
    while remaining > 0:
        take = min(max_chunk, remaining)
        chunks.append(take)
        remaining -= take
    return chunks


def _allocate_minutes(
    keys: Sequence[str], budget: int, weights: dict[str, float] | None = None
) -> dict[str, int]:
    keys = list(keys)
    if not keys:
        return {}
    budget = max(0, int(budget))
    if budget <= 0:
        return {key: 0 for key in keys}
    base = min(5, budget // len(keys))
    remaining = budget - base * len(keys)
    result = {key: base for key in keys}
    if remaining <= 0:
        return result
    total_weight = sum((weights or {}).get(key, 1.0) for key in keys) or float(len(keys))
    allocated = 0
    for index, key in enumerate(keys):
        if index == len(keys) - 1:
            amount = remaining - allocated
        else:
            share = (weights or {}).get(key, 1.0) / total_weight
            amount = int((remaining * share) // 5) * 5
            amount = max(0, min(amount, remaining - allocated))
        result[key] += amount
        allocated += amount
    return result


def _build_task_specs(
    leaves: Sequence[StudyLeaf], available_minutes: int
) -> tuple[list[TaskSpec], dict[str, Any]]:
    """Create study, practice and revision chunks within the time budget."""
    capacity = max(1, int(available_minutes))
    study_budget = max(1, int(capacity * 0.75))
    practice_budget = max(1, int(capacity * 0.14))
    revision_budget = max(1, capacity - study_budget - practice_budget)

    leaf_weights: dict[str, float] = {}
    leaf_priority: dict[str, tuple[str, str]] = {}
    for leaf in leaves:
        priority, reason = _topic_priority(leaf)
        leaf_priority[leaf.key] = (priority, reason)
        leaf_weights[leaf.key] = PRIORITY_WEIGHT[priority]

    study_minutes = _allocate_minutes(
        [leaf.key for leaf in leaves], study_budget, leaf_weights
    )
    specs: list[TaskSpec] = []
    position = 0
    for leaf in leaves:
        priority, reason = leaf_priority[leaf.key]
        for minutes in _chunk_minutes(study_minutes.get(leaf.key, 0)):
            if minutes <= 0:
                continue
            specs.append(
                TaskSpec(
                    leaf=leaf,
                    minutes=minutes,
                    priority=priority,
                    kind="study",
                    explanation=reason,
                    position=position,
                )
            )
            position += 1

    units: dict[int, StudyLeaf] = {}
    for leaf in leaves:
        units.setdefault(leaf.unit_number, leaf)
    unit_keys = [str(number) for number in units]
    practice_minutes = _allocate_minutes(unit_keys, practice_budget)
    revision_minutes = _allocate_minutes(unit_keys, revision_budget)
    for unit_number, leaf in units.items():
        for minutes in _chunk_minutes(practice_minutes.get(str(unit_number), 0), 40):
            if minutes <= 0:
                continue
            specs.append(
                TaskSpec(
                    leaf=leaf,
                    minutes=minutes,
                    priority=leaf_priority[leaf.key][0],
                    kind="practice",
                    explanation=(
                        f"Practice and application for Unit {unit_number}. "
                        "Use active recall and attempt problems without notes."
                    ),
                    position=position,
                )
            )
            position += 1
        for minutes in _chunk_minutes(revision_minutes.get(str(unit_number), 0), 40):
            if minutes <= 0:
                continue
            specs.append(
                TaskSpec(
                    leaf=leaf,
                    minutes=minutes,
                    priority=leaf_priority[leaf.key][0],
                    kind="revision",
                    explanation=(
                        f"Spaced revision for Unit {unit_number}. Revisit summaries, "
                        "then test yourself from memory."
                    ),
                    position=position,
                )
            )
            position += 1

    specs.sort(
        key=lambda item: (
            PRIORITY_ORDER.get(item.priority, 1),
            0 if item.kind == "study" else 1 if item.kind == "practice" else 2,
            item.leaf.unit_number,
            item.leaf.topic_title.casefold(),
            item.position,
        )
    )
    summary = {
        "disclaimer": DISCLAIMER,
        "available_minutes": capacity,
        "study_minutes": study_budget,
        "practice_minutes": practice_budget,
        "revision_minutes": revision_budget,
        "unit_priorities": [
            {
                "unit_number": number,
                "unit_title": leaf.unit_title,
                "priority": leaf_priority[leaf.key][0],
                "reason": leaf_priority[leaf.key][1],
            }
            for number, leaf in sorted(units.items())
        ],
    }
    return specs, summary


def _assign_tasks_to_days(
    specs: Sequence[TaskSpec],
    start_date: date,
    days: int,
    daily_minutes: int,
) -> list[tuple[TaskSpec, date, int]]:
    """Pack chunks into daily capacity without exceeding the plan budget."""
    capacities = [max(1, int(daily_minutes)) for _ in range(max(1, days))]
    assigned: list[tuple[TaskSpec, date, int]] = []
    day_index = 0
    for spec in specs:
        remaining = spec.minutes
        while remaining > 0 and day_index < len(capacities):
            available = capacities[day_index]
            if available <= 0:
                day_index += 1
                continue
            take = min(remaining, available)
            assigned.append((spec, start_date + timedelta(days=day_index), take))
            capacities[day_index] -= take
            remaining -= take
            if capacities[day_index] <= 0:
                day_index += 1
        if day_index >= len(capacities):
            break
    return assigned


def _plan_task_out(task: StudyPlanTask) -> StudyPlanTaskOut:
    return StudyPlanTaskOut(
        id=task.id,
        unit_number=task.unit_number,
        unit_title=task.unit_title,
        topic_title=task.topic_title,
        subtopic_title=task.subtopic_title,
        scheduled_date=task.scheduled_date,
        target_minutes=task.target_minutes,
        priority=task.priority,  # type: ignore[arg-type]
        kind=task.kind,  # type: ignore[arg-type]
        status=task.status,  # type: ignore[arg-type]
        explanation=task.explanation,
        notes=task.notes,
        position=task.position,
        start_minute=task.start_minute,
        started_at=task.started_at,
    )


def _plan_summary(plan: StudyPlan) -> StudyPlanSummary:
    tasks = list(plan.tasks or [])
    return StudyPlanSummary(
        id=plan.id,
        document_id=plan.document_id,
        title=plan.title,
        start_date=plan.start_date,
        end_date=plan.end_date,
        available_hours=plan.available_hours,
        daily_hours=plan.daily_hours,
        status=plan.status,  # type: ignore[arg-type]
        summary=plan.summary or {},
        task_count=len(tasks),
        completed_count=len([task for task in tasks if task.status == "completed"]),
        planned_minutes=sum(task.target_minutes for task in tasks),
        completed_minutes=sum(
            task.target_minutes for task in tasks if task.status == "completed"
        ),
        created_at=plan.created_at,
        updated_at=plan.updated_at,
    )


def _plan_out(plan: StudyPlan) -> StudyPlanOut:
    summary = _plan_summary(plan)
    return StudyPlanOut(
        **summary.model_dump(),
        tasks=[_plan_task_out(task) for task in plan.tasks or []],
    )


async def _load_plan(
    session: AsyncSession, plan_id: uuid.UUID, teacher_id: uuid.UUID
) -> StudyPlan:
    plan = (
        await session.execute(
            select(StudyPlan)
            .where(StudyPlan.id == plan_id, StudyPlan.teacher_id == teacher_id)
            .options(selectinload(StudyPlan.tasks))
        )
    ).scalar_one_or_none()
    if plan is None:
        raise HTTPException(status_code=404, detail="Study plan not found")
    return plan


async def _load_owned(
    session: AsyncSession,
    model: Any,
    row_id: uuid.UUID,
    teacher_id: uuid.UUID,
    detail: str,
):
    row = await session.get(model, row_id)
    if row is None or getattr(row, "teacher_id", None) != teacher_id:
        raise HTTPException(status_code=404, detail=detail)
    return row


# ---------------------------------------------------------------------------
# Plans
# ---------------------------------------------------------------------------

def focus_slots(start: int, daily_minutes: int, break_minutes: int) -> list[tuple[int, int]]:
    """Return non-overlapping focus windows inside the availability window."""
    slots = []
    end = start + daily_minutes
    while start < end:
        length = min(45, end - start)
        slots.append((start, length))
        start += length + break_minutes
    return slots


async def lock_learning_owner(session: AsyncSession, teacher_id: uuid.UUID) -> None:
    await session.execute(select(Teacher.id).where(Teacher.id == teacher_id).with_for_update())


async def create_study_plan(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: StudyPlanGenerateRequest,
) -> StudyPlanOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = _exact_note_leaves(document, payload.scope) if payload.preferred_start else resolve_scope(document, payload.scope)
    days = (payload.end_date - payload.start_date).days + 1
    daily_minutes = max(5, int(round(payload.daily_hours * 60)))
    available_minutes = days * daily_minutes
    timings: list[int | None] = []
    if payload.preferred_start:
        try:
            exam = date.fromisoformat(document.exam_date or "")
        except ValueError:
            exam = None
        if exam is not None and payload.end_date > exam:
            raise HTTPException(422, "The plan must end on or before the syllabus exam date.")
        hour, minute = map(int, payload.preferred_start.split(":"))
        start_minute = hour * 60 + minute
        if start_minute + daily_minutes > 1440:
            raise HTTPException(422, "Daily availability extends past midnight. Start earlier or reduce the hours.")
        slots = focus_slots(start_minute, daily_minutes, payload.break_minutes)
        per_day = sum(length for _, length in slots)
        if per_day * days * 0.75 < len(leaves) * 5:
            raise HTTPException(422, "There is insufficient focus time for the selection. Allow at least five study minutes per topic plus practice, revision and breaks.")
        specs, summary = _build_task_specs(leaves, per_day * days)
        assigned = _assign_tasks_to_days(specs, payload.start_date, days, per_day)
        timed = []
        active_date = None
        for spec, scheduled_date, minutes in assigned:
            if scheduled_date != active_date:
                active_date = scheduled_date
                slot_index = 0
                consumed = 0
            while minutes:
                slot_start, slot_length = slots[slot_index]
                take = min(minutes, slot_length - consumed)
                timed.append((spec, scheduled_date, take))
                timings.append(slot_start + consumed)
                consumed += take
                minutes -= take
                if consumed == slot_length:
                    slot_index += 1
                    consumed = 0
        assigned = timed
        summary.update(preferred_start=payload.preferred_start, break_minutes=payload.break_minutes, daily_minutes=daily_minutes)
    else:
        specs, summary = _build_task_specs(leaves, available_minutes)
        assigned = _assign_tasks_to_days(specs, payload.start_date, days, daily_minutes)
        timings = [None] * len(assigned)
    if not assigned:
        raise HTTPException(
            status_code=422,
            detail="The selected date range is too short to schedule this syllabus.",
        )
    plan = StudyPlan(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip(),
        start_date=payload.start_date,
        end_date=payload.end_date,
        available_hours=round(available_minutes / 60, 2),
        daily_hours=round(daily_minutes / 60, 2),
        status="active",
        summary=summary,
        generation_source="study-engine",
    )
    position = 0
    plan_tasks: list[StudyPlanTask] = []
    for (spec, scheduled_date, minutes), start_minute in zip(assigned, timings, strict=True):
        position += 1
        plan_tasks.append(
            StudyPlanTask(
                unit_number=spec.leaf.unit_number,
                unit_title=spec.leaf.unit_title,
                topic_title=spec.leaf.topic_title,
                subtopic_title=spec.leaf.subtopic_title,
                scheduled_date=scheduled_date,
                target_minutes=minutes,
                start_minute=start_minute,
                priority=spec.priority,
                kind=spec.kind,
                status="pending",
                explanation=spec.explanation,
                position=position,
            )
        )
    plan.tasks = plan_tasks
    session.add(plan)
    await session.commit()
    await session.refresh(plan, attribute_names=["tasks"])
    return _plan_out(plan)


async def list_study_plans(
    session: AsyncSession, teacher_id: uuid.UUID, limit: int = 50
) -> list[StudyPlanSummary]:
    rows = (
        await session.execute(
            select(StudyPlan)
            .where(StudyPlan.teacher_id == teacher_id)
            .options(selectinload(StudyPlan.tasks))
            .order_by(StudyPlan.updated_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [_plan_summary(row) for row in rows]


async def get_study_plan(
    session: AsyncSession, plan_id: uuid.UUID, teacher_id: uuid.UUID
) -> StudyPlanOut:
    return _plan_out(await _load_plan(session, plan_id, teacher_id))


async def update_study_plan(
    session: AsyncSession,
    plan_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: StudyPlanUpdateRequest,
) -> StudyPlanOut:
    plan = await _load_plan(session, plan_id, teacher_id)
    if "title" in payload.model_fields_set and payload.title:
        plan.title = payload.title.strip()
    if "status" in payload.model_fields_set and payload.status:
        plan.status = payload.status
    await session.commit()
    await session.refresh(plan, attribute_names=["tasks"])
    return _plan_out(plan)


async def update_study_task(
    session: AsyncSession,
    plan_id: uuid.UUID,
    task_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: StudyPlanTaskUpdate,
) -> StudyPlanOut:
    await lock_learning_owner(session, teacher_id)
    plan = await _load_plan(session, plan_id, teacher_id)
    task = next((item for item in plan.tasks if item.id == task_id), None)
    if task is None:
        raise HTTPException(status_code=404, detail="Study task not found")
    changes_time = any(value is not None for value in (payload.scheduled_date, payload.start_minute, payload.target_minutes))
    if changes_time:
        if task.started_at:
            raise HTTPException(409, "Finish or stop the session before changing its time.")
        new_date = payload.scheduled_date or task.scheduled_date
        if not plan.start_date <= new_date <= plan.end_date:
            raise HTTPException(
                status_code=422,
                detail="The new task date must fall inside the plan window.",
            )
        new_start = payload.start_minute if payload.start_minute is not None else task.start_minute
        new_minutes = payload.target_minutes or task.target_minutes
        if new_start is not None:
            preferred = (plan.summary or {}).get("preferred_start")
            lower = sum(int(part) * factor for part, factor in zip(preferred.split(":"), (60, 1))) if preferred else 0
            upper = lower + (plan.summary or {}).get("daily_minutes", round(plan.daily_hours * 60)) if preferred else 1440
            end = new_start + new_minutes
            others = [item for item in plan.tasks if item.id != task.id and item.scheduled_date == new_date and item.status != "skipped"]
            overlaps = any(item.start_minute is not None and new_start < item.start_minute + item.target_minutes and item.start_minute < end for item in others)
            if new_start < lower or end > upper or overlaps or (preferred and new_minutes + sum(item.target_minutes for item in others) > upper - lower):
                raise HTTPException(422, "This time is outside your availability or overlaps another session.")
        task.scheduled_date = new_date
        task.start_minute = new_start
        task.target_minutes = new_minutes
    now = datetime.now(timezone.utc)
    if payload.start_session:
        if task.status != "pending" or payload.status is not None or changes_time:
            raise HTTPException(422, "Start a pending session before changing its status or time.")
        other = await session.scalar(
            select(StudyPlanTask.id).join(StudyPlan)
            .where(StudyPlan.teacher_id == teacher_id, StudyPlanTask.id != task.id, StudyPlanTask.started_at.is_not(None))
            .limit(1)
        )
        if other:
            raise HTTPException(409, "Complete or stop your running session first.")
        task.started_at = task.started_at or now
    if payload.status == "completed" and task.status != "completed":
        event_id = uuid.uuid5(uuid.NAMESPACE_URL, f"examforge:study-task:{task.id}")
        if await session.get(LearningEvent, event_id) is None:
            seconds = max(0, min(task.target_minutes * 60, int((now - task.started_at).total_seconds()))) if task.started_at else 0
            session.add(LearningEvent(
                id=event_id, teacher_id=teacher_id, document_id=plan.document_id, kind="study",
                unit_number=task.unit_number, topic_title=task.topic_title, subtopic_title=task.subtopic_title,
                occurred_at=now, details={"seconds": seconds, "started_at": task.started_at.isoformat() if task.started_at else None},
            ))
    if payload.status is not None:
        task.status = payload.status
        task.started_at = None
    if "notes" in payload.model_fields_set:
        task.notes = payload.notes
    await session.commit()
    await session.refresh(plan, attribute_names=["tasks"])
    return _plan_out(plan)


async def delete_study_plan(
    session: AsyncSession, plan_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    plan = await _load_plan(session, plan_id, teacher_id)
    await session.delete(plan)
    await session.commit()


# ---------------------------------------------------------------------------
# Mind maps
# ---------------------------------------------------------------------------


def _node_id(prefix: str, *parts: str) -> str:
    raw = "-".join([prefix, *parts])
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", raw).strip("-")
    return cleaned[:120] or prefix


def _safe_label(value: object, fallback: str, limit: int = 120) -> str:
    text = str(value or "").strip()
    text = re.sub(r"\s+", " ", text)
    return (text[:limit].strip() or fallback)


def _mind_map_nodes(leaves: Sequence[StudyLeaf], *, subject_name: str = "Syllabus") -> list[MindMapNode]:
    """Deterministic, syllabus-grounded fallback mind map (single central root)."""
    grouped: dict[int, dict[str, list[StudyLeaf]]] = {}
    unit_titles: dict[int, str] = {}
    for leaf in leaves:
        grouped.setdefault(leaf.unit_number, {}).setdefault(leaf.topic_title, []).append(leaf)
        unit_titles[leaf.unit_number] = leaf.unit_title

    root_id = "root-subject"
    nodes: list[MindMapNode] = [
        MindMapNode(
            id=root_id,
            parentId=None,
            label=_safe_label(subject_name, "Syllabus", 120),
            type="root",
            position={"x": 0, "y": 0},
        )
    ]

    unit_numbers = sorted(grouped)
    for unit_index, unit_number in enumerate(unit_numbers):
        unit_node_id = _node_id("unit", str(unit_number))
        y = (unit_index - max(0, len(unit_numbers) - 1) / 2) * 220
        nodes.append(
            MindMapNode(
                id=unit_node_id,
                parentId=root_id,
                label=_safe_label(unit_titles.get(unit_number) or f"Unit {unit_number}", f"Unit {unit_number}"),
                type="topic",
                unit_number=unit_number,
                position={"x": 340, "y": float(y)},
            )
        )
        topics = grouped[unit_number]
        topic_items = list(topics.items())
        for topic_index, (topic_title, topic_leaves) in enumerate(topic_items):
            topic_node_id = _node_id("topic", str(unit_number), str(topic_index), topic_title)
            ty = y + (topic_index - max(0, len(topic_items) - 1) / 2) * 90
            nodes.append(
                MindMapNode(
                    id=topic_node_id,
                    parentId=unit_node_id,
                    label=_safe_label(topic_title, "Topic"),
                    type="subtopic",
                    unit_number=unit_number,
                    topic_title=_safe_label(topic_title, "Topic"),
                    position={"x": 700, "y": float(ty)},
                )
            )
            subtopic_titles = list(dict.fromkeys(
                leaf.subtopic_title for leaf in topic_leaves if leaf.subtopic_title
            ))
            if not subtopic_titles:
                subtopic_titles = [s for s in topic_leaves[0].topic_subtopics if str(s).strip()][:6]
            for sub_index, subtopic in enumerate(subtopic_titles[:8]):
                nodes.append(
                    MindMapNode(
                        id=_node_id("subtopic", str(unit_number), str(topic_index), str(sub_index), subtopic),
                        parentId=topic_node_id,
                        label=_safe_label(subtopic, "Subtopic"),
                        type="subtopic",
                        unit_number=unit_number,
                        topic_title=_safe_label(topic_title, "Topic"),
                        position={"x": 1040, "y": float(ty - 40 + sub_index * 34)},
                    )
                )
    return nodes


def _validate_mind_map_nodes(nodes: list[MindMapNode]) -> list[MindMapNode]:
    if not nodes:
        raise HTTPException(status_code=422, detail="Generated mind map was empty.")
    if len(nodes) > 500:
        nodes = nodes[:500]
    ids: set[str] = set()
    for node in nodes:
        if node.id in ids:
            raise HTTPException(status_code=422, detail="Generated mind map contains duplicate node IDs.")
        ids.add(node.id)
    by_id = {n.id: n for n in nodes}
    roots = [n for n in nodes if not n.parentId]
    if len(roots) != 1:
        # keep first root, attach other roots to it
        if not roots:
            raise HTTPException(status_code=422, detail="Generated mind map is missing a central topic.")
        primary = roots[0]
        for n in nodes:
            if n is not primary and not n.parentId:
                n.parentId = primary.id
                n.type = "topic" if n.type == "root" else n.type
    for node in nodes:
        if node.parentId and node.parentId not in by_id:
            node.parentId = roots[0].id if roots else None
        if node.parentId == node.id:
            node.parentId = None
        node.label = _safe_label(node.label, "Topic", 255)
    # cycle check
    for node in nodes:
        seen: set[str] = set()
        cur = node
        guard = 0
        while cur.parentId and guard < 600:
            if cur.parentId in seen:
                cur.parentId = roots[0].id if roots else None
                break
            seen.add(cur.parentId)
            parent = by_id.get(cur.parentId)
            if parent is None:
                cur.parentId = roots[0].id if roots else None
                break
            cur = parent
            guard += 1
    # normalize root type
    for n in nodes:
        if not n.parentId:
            n.type = "root"
    return nodes


def _convert_ai_mindmap_to_nodes(
    draft: MindMapAIDraft, leaves: Sequence[StudyLeaf], *, subject_name: str = "Syllabus"
) -> list[MindMapNode]:
    """Convert AI mind map draft to a validated single-root node tree."""
    nodes: list[MindMapNode] = []
    counter = 0

    def next_id(prefix: str) -> str:
        nonlocal counter
        counter += 1
        return f"{prefix}-{counter}"

    root_label = _safe_label(getattr(draft, "central_topic", None), subject_name, 120)
    root_id = next_id("root")
    nodes.append(MindMapNode(id=root_id, parentId=None, label=root_label, type="root", position={"x": 0, "y": 0}))

    concepts = list(getattr(draft, "main_concepts", []) or [])[:20]
    if not concepts:
        concepts = [{"label": leaf.topic_title, "children": [{"label": s} for s in leaf.topic_subtopics[:5]]} for leaf in leaves[:8]]

    total = len(concepts)
    for i, concept in enumerate(concepts):
        if not isinstance(concept, dict):
            concept = {"label": str(concept)}
        label = _safe_label(concept.get("label") or concept.get("topic") or concept.get("name"), f"Concept {i+1}")
        concept_id = next_id("topic")
        side = -1 if i % 2 == 0 else 1
        row = i // 2
        y = (row - max(0, (total + 1) // 2 - 1) / 2) * 170 + (30 if side > 0 else 0)
        x = 360 * side
        nodes.append(MindMapNode(
            id=concept_id,
            parentId=root_id,
            label=label,
            type="topic",
            unit_number=concept.get("unit_number") if isinstance(concept.get("unit_number"), int) else None,
            topic_title=_safe_label(concept.get("topic_title"), label) if concept.get("topic_title") else label,
            position={"x": float(x), "y": float(y)},
        ))

        children = concept.get("children") or concept.get("subtopics") or concept.get("points") or []
        if not isinstance(children, list):
            children = []
        clean_children = []
        for child in children[:12]:
            if isinstance(child, dict):
                child_label = child.get("label") or child.get("name") or child.get("title") or child.get("text")
                grandchildren = child.get("children") or child.get("subtopics") or []
            else:
                child_label = str(child)
                grandchildren = []
            child_label = _safe_label(child_label, "", 120)
            if not child_label:
                continue
            clean_children.append((child_label, grandchildren if isinstance(grandchildren, list) else []))

        # Ensure some detail exists
        if not clean_children:
            for leaf in leaves:
                if leaf.topic_title.lower() in label.lower() or label.lower() in leaf.topic_title.lower():
                    clean_children = [(s, []) for s in leaf.topic_subtopics[:6]]
                    break

        for j, (child_label, grandchildren) in enumerate(clean_children[:10]):
            child_id = next_id("sub")
            cy = y + (j - max(0, len(clean_children[:10]) - 1) / 2) * 58
            cx = x + (320 if x >= 0 else -320)
            nodes.append(MindMapNode(
                id=child_id,
                parentId=concept_id,
                label=child_label,
                type="subtopic",
                unit_number=concept.get("unit_number") if isinstance(concept.get("unit_number"), int) else None,
                topic_title=label,
                position={"x": float(cx), "y": float(cy)},
            ))
            for k, gc in enumerate((grandchildren or [])[:5]):
                if isinstance(gc, dict):
                    gc_label = gc.get("label") or gc.get("name") or gc.get("title") or gc.get("text")
                else:
                    gc_label = str(gc)
                gc_label = _safe_label(gc_label, "", 120)
                if not gc_label:
                    continue
                nodes.append(MindMapNode(
                    id=next_id("leaf"),
                    parentId=child_id,
                    label=gc_label,
                    type="subtopic",
                    topic_title=label,
                    position={"x": float(cx + (260 if x >= 0 else -260)), "y": float(cy + (k - 1) * 42)},
                ))

    return _validate_mind_map_nodes(nodes)


async def create_mind_map(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: MindMapGenerateRequest,
) -> MindMapOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    if not leaves:
        raise HTTPException(status_code=422, detail="No syllabus content found for the selected scope.")

    subject_name = document.subject_name or document.original_filename.rsplit(".", 1)[0] or "Syllabus"
    topic_summaries = "\n".join(
        f"Unit {leaf.unit_number} ({leaf.unit_title}): {leaf.topic_title}"
        + (f" ? subtopics: {', '.join(leaf.topic_subtopics[:8])}" if leaf.topic_subtopics else "")
        for leaf in leaves[:40]
    )
    source_excerpts = study_ai.select_context("\n\n".join(leaf.unit_content for leaf in leaves[:6])[:12000])

    generator = study_ai.get_generator()
    use_ai = generator.mode != "mock" and generator.is_configured
    nodes: list[MindMapNode] | None = None
    if use_ai:
        try:
            draft = await generator._invoke_with_retries(  # noqa: SLF001 - STUDY adapter needs real error surfacing
                schema=MindMapAIDraft,
                system=(
                    "You are an expert educational mind-map designer. "
                    "Create a clear hierarchical mind map from syllabus content only. "
                    "Return strict JSON with: central_topic (string) and main_concepts (array). "
                    "Each main concept must have: label (string), optional unit_number (int), optional topic_title (string), "
                    "and children (array). Each child may have label and optional children. "
                    "Rules: no markdown, no explanations, no duplicate labels in same branch, no empty labels, "
                    "keep labels concise (max 8 words where possible), cover the selected syllabus topics, "
                    "and produce a meaningful educational hierarchy. "
                    f"Map type: {payload.map_type}. Detail level: {payload.detail_level}. "
                    "For Basic include main concepts and key subtopics. "
                    "For Intermediate include subtopics and important concepts. "
                    "For Advanced include deeper subtopics/examples where present in syllabus."
                ),
                human=(
                    f"Subject: {subject_name}\n"
                    f"Create a {payload.map_type} mind map ({payload.detail_level} detail) for this selected syllabus scope.\n\n"
                    f"TOPICS:\n{topic_summaries}\n\n"
                    f"SOURCE EXCERPTS:\n<source>\n{source_excerpts}\n</source>\n\n"
                    "Return only JSON."
                ),
                purpose=f"STUDY mind map generation ({payload.map_type}, {payload.detail_level})",
                max_attempts=2,
            )
            nodes = _convert_ai_mindmap_to_nodes(draft, leaves, subject_name=subject_name)
        except AIError as exc:
            logger.warning("Mind map AI generation failed: %s", exc)
            raise HTTPException(
                status_code=503,
                detail=f"AI mind map generation failed: {exc}. Please try again.",
            ) from exc
        except Exception as exc:  # noqa: BLE001
            logger.exception("Unexpected mind map AI failure")
            raise HTTPException(
                status_code=503,
                detail="AI mind map generation failed unexpectedly. Please try again.",
            ) from exc
    else:
        # No AI configured/mock mode: deterministic syllabus-grounded map.
        nodes = _validate_mind_map_nodes(_mind_map_nodes(leaves, subject_name=subject_name))

    mind_map = MindMap(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip(),
        nodes=[node.model_dump(mode="json") for node in nodes],
    )
    session.add(mind_map)
    await session.commit()
    await session.refresh(mind_map)
    return _mind_map_out(mind_map)


def _mind_map_out(mind_map: MindMap) -> MindMapOut:
    return MindMapOut(
        id=mind_map.id,
        document_id=mind_map.document_id,
        title=mind_map.title,
        nodes=[MindMapNode.model_validate(node) for node in mind_map.nodes or []],
        created_at=mind_map.created_at,
        updated_at=mind_map.updated_at,
    )


async def list_mind_maps(
    session: AsyncSession, teacher_id: uuid.UUID, limit: int = 50
) -> list[MindMapOut]:
    rows = (
        await session.execute(
            select(MindMap)
            .where(MindMap.teacher_id == teacher_id)
            .order_by(MindMap.updated_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [_mind_map_out(row) for row in rows]


async def get_mind_map(
    session: AsyncSession, map_id: uuid.UUID, teacher_id: uuid.UUID
) -> MindMapOut:
    return _mind_map_out(
        await _load_owned(session, MindMap, map_id, teacher_id, "Mind map not found")
    )


async def update_mind_map(
    session: AsyncSession,
    map_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: MindMapUpdateRequest,
) -> MindMapOut:
    mind_map = await _load_owned(
        session, MindMap, map_id, teacher_id, "Mind map not found"
    )
    if payload.title:
        mind_map.title = payload.title.strip()
    if payload.nodes is not None:
        validated = _validate_mind_map_nodes(list(payload.nodes))
        mind_map.nodes = [node.model_dump(mode="json") for node in validated]
    await session.commit()
    await session.refresh(mind_map)
    return _mind_map_out(mind_map)


async def delete_mind_map(
    session: AsyncSession, map_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    mind_map = await _load_owned(
        session, MindMap, map_id, teacher_id, "Mind map not found"
    )
    try:
        await session.delete(mind_map)
        await session.commit()
    except Exception:
        await session.rollback()
        raise



# ---------------------------------------------------------------------------
# Time allocation
# ---------------------------------------------------------------------------


def _time_allocation_out(row: StudyTimeAllocation) -> TimeAllocationOut:
    allocations = [TimeAllocationItem.model_validate(item) for item in row.allocations or []]
    allocated = sum(item.minutes for item in allocations)
    warnings = list(row.warnings or [])
    if allocated > row.total_minutes:
        warnings.append("Allocated time exceeds the available total.")
    elif allocated < row.total_minutes:
        warnings.append(
            f"{row.total_minutes - allocated} minute(s) remain unallocated."
        )
    return TimeAllocationOut(
        id=row.id,
        document_id=row.document_id,
        title=row.title,
        total_minutes=row.total_minutes,
        days=row.days,
        start_date=row.start_date,
        allocations=allocations,
        allocated_minutes=allocated,
        remaining_minutes=max(0, row.total_minutes - allocated),
        warnings=list(dict.fromkeys(warnings)),
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _allocation_items(
    leaves: Sequence[StudyLeaf], total_minutes: int
) -> tuple[list[TimeAllocationItem], list[str]]:
    study_budget = max(1, int(total_minutes * 0.8))
    practice_budget = max(1, int(total_minutes * 0.1))
    revision_budget = max(0, total_minutes - study_budget - practice_budget)
    weights = {
        leaf.key: PRIORITY_WEIGHT[_topic_priority(leaf)[0]] for leaf in leaves
    }
    minutes = _allocate_minutes([leaf.key for leaf in leaves], study_budget, weights)
    items: list[TimeAllocationItem] = []
    for leaf in leaves:
        priority, reason = _topic_priority(leaf)
        value = minutes.get(leaf.key, 0)
        if value > 0:
            items.append(
                TimeAllocationItem(
                    id=str(uuid.uuid4()),
                    unit_number=leaf.unit_number,
                    unit_title=leaf.unit_title,
                    topic_title=leaf.topic_title,
                    subtopic_title=leaf.subtopic_title,
                    minutes=value,
                    category="study",
                    priority=priority,
                    rationale=reason,
                )
            )
    units: dict[int, StudyLeaf] = {}
    for leaf in leaves:
        units.setdefault(leaf.unit_number, leaf)
    unit_keys = [str(number) for number in units]
    practice = _allocate_minutes(unit_keys, practice_budget)
    revision = _allocate_minutes(unit_keys, revision_budget)
    for number, leaf in units.items():
        if practice.get(str(number), 0) > 0:
            items.append(
                TimeAllocationItem(
                    id=str(uuid.uuid4()),
                    unit_number=number,
                    unit_title=leaf.unit_title,
                    topic_title=leaf.topic_title,
                    subtopic_title=None,
                    minutes=practice[str(number)],
                    category="practice",
                    priority=_topic_priority(leaf)[0],
                    rationale="Practice and application time is included for this unit.",
                )
            )
        if revision.get(str(number), 0) > 0:
            items.append(
                TimeAllocationItem(
                    id=str(uuid.uuid4()),
                    unit_number=number,
                    unit_title=leaf.unit_title,
                    topic_title=leaf.topic_title,
                    subtopic_title=None,
                    minutes=revision[str(number)],
                    category="revision",
                    priority=_topic_priority(leaf)[0],
                    rationale="Spaced revision time is included for this unit.",
                )
            )
    warnings = [DISCLAIMER]
    allocated = sum(item.minutes for item in items)
    if allocated > total_minutes:
        warnings.append("The study engine trimmed allocations to the available time.")
        excess = allocated - total_minutes
        for item in reversed(items):
            if excess <= 0:
                break
            reduction = min(excess, max(0, item.minutes - 1))
            item.minutes -= reduction
            excess -= reduction
        items = [item for item in items if item.minutes > 0]
    if sum(item.minutes for item in items) < total_minutes:
        warnings.append("Some available time remains unallocated by choice.")
    return items, warnings


async def create_time_allocation(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: TimeAllocationGenerateRequest,
) -> TimeAllocationOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    total_minutes = max(1, int(round(payload.total_hours * 60)))
    items, warnings = _allocation_items(leaves, total_minutes)
    row = StudyTimeAllocation(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip(),
        total_minutes=total_minutes,
        days=payload.days,
        start_date=payload.start_date,
        allocations=[item.model_dump(mode="json") for item in items],
        warnings=warnings,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return _time_allocation_out(row)


async def list_time_allocations(
    session: AsyncSession, teacher_id: uuid.UUID, limit: int = 50
) -> list[TimeAllocationOut]:
    rows = (
        await session.execute(
            select(StudyTimeAllocation)
            .where(StudyTimeAllocation.teacher_id == teacher_id)
            .order_by(StudyTimeAllocation.updated_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [_time_allocation_out(row) for row in rows]


async def get_time_allocation(
    session: AsyncSession, row_id: uuid.UUID, teacher_id: uuid.UUID
) -> TimeAllocationOut:
    return _time_allocation_out(
        await _load_owned(
            session,
            StudyTimeAllocation,
            row_id,
            teacher_id,
            "Time allocation not found",
        )
    )


async def update_time_allocation(
    session: AsyncSession,
    row_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: TimeAllocationUpdateRequest,
) -> TimeAllocationOut:
    row = await _load_owned(
        session,
        StudyTimeAllocation,
        row_id,
        teacher_id,
        "Time allocation not found",
    )
    if payload.title:
        row.title = payload.title.strip()
    if payload.allocations is not None:
        allocated = sum(item.minutes for item in payload.allocations)
        if allocated > row.total_minutes and not payload.allow_overage:
            raise HTTPException(
                status_code=422,
                detail=(
                    f"Allocated time ({allocated} min) exceeds the available "
                    f"{row.total_minutes} minutes. Enable overage explicitly or "
                    "reduce an allocation."
                ),
            )
        row.allocations = [
            item.model_dump(mode="json") for item in payload.allocations
        ]
        warnings = list(row.warnings or [])
        if allocated > row.total_minutes:
            warnings.append("Manual overage was explicitly allowed.")
        row.warnings = list(dict.fromkeys(warnings))
    await session.commit()
    await session.refresh(row)
    return _time_allocation_out(row)


async def delete_time_allocation(
    session: AsyncSession, row_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    row = await _load_owned(
        session,
        StudyTimeAllocation,
        row_id,
        teacher_id,
        "Time allocation not found",
    )
    await session.delete(row)
    await session.commit()


# ---------------------------------------------------------------------------
# Schedules
# ---------------------------------------------------------------------------


def _parse_clock(value: str) -> time:
    hour, minute = (int(part) for part in value.split(":", 1))
    return time(hour=hour, minute=minute)


def _clock(value: time) -> str:
    return value.strftime("%H:%M")


def _schedule_out(row: StudySchedule) -> ScheduleOut:
    return ScheduleOut(
        id=row.id,
        document_id=row.document_id,
        plan_id=row.plan_id,
        title=row.title,
        start_date=row.start_date,
        days=row.days,
        daily_start=row.daily_start,
        daily_end=row.daily_end,
        break_minutes=row.break_minutes,
        sessions=[ScheduleSession.model_validate(item) for item in row.sessions or []],
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def create_schedule(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: ScheduleGenerateRequest,
) -> ScheduleOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    if payload.plan_id is not None:
        plan = await _load_plan(session, payload.plan_id, teacher_id)
        if plan.document_id != payload.document_id:
            raise HTTPException(status_code=422, detail="Choose a plan from the selected syllabus.")
        specs = [
            TaskSpec(
                leaf=StudyLeaf(
                    unit_number=task.unit_number,
                    unit_title=task.unit_title or f"Unit {task.unit_number}",
                    topic_title=task.topic_title,
                    subtopic_title=task.subtopic_title,
                    unit_content="",
                    topic_subtopics=(),
                ),
                minutes=task.target_minutes,
                priority=task.priority,
                kind=task.kind,
                explanation=task.explanation or "",
                position=task.position,
            )
            for task in plan.tasks
            if task.status != "skipped"
        ]
        if not specs:
            raise HTTPException(status_code=422, detail="The selected plan has no tasks.")
    else:
        leaves = resolve_scope(document, payload.scope)
        start = _parse_clock(payload.daily_start)
        end = _parse_clock(payload.daily_end)
        window_minutes = (end.hour * 60 + end.minute) - (
            start.hour * 60 + start.minute
        )
        usable = max(30, window_minutes - ((window_minutes // 60) + 1) * payload.break_minutes)
        specs, _ = _build_task_specs(leaves, usable * payload.days)

    start_clock = _parse_clock(payload.daily_start)
    end_clock = _parse_clock(payload.daily_end)
    sessions: list[ScheduleSession] = []
    spec_index = 0
    remaining = list(specs)
    for day_index in range(payload.days):
        current = datetime.combine(
            payload.start_date + timedelta(days=day_index), start_clock
        )
        day_end = datetime.combine(
            payload.start_date + timedelta(days=day_index), end_clock
        )
        while remaining and current < day_end:
            spec = remaining[0]
            chunk = min(45, spec.minutes, int((day_end - current).total_seconds() // 60))
            # A plan may contain short remainder tasks (including 1-4 minutes).
            # Schedule those too, otherwise they block every following session.
            if chunk <= 0:
                break
            session_end = current + timedelta(minutes=chunk)
            sessions.append(
                ScheduleSession(
                    id=str(uuid.uuid4()),
                    date=payload.start_date + timedelta(days=day_index),
                    start_time=_clock(current.time()),
                    end_time=_clock(session_end.time()),
                    unit_number=spec.leaf.unit_number,
                    unit_title=spec.leaf.unit_title,
                    topic_title=spec.leaf.topic_title,
                    kind=spec.kind,  # type: ignore[arg-type]
                    completed=False,
                    notes=spec.explanation[:500] if spec.explanation else None,
                )
            )
            current = session_end + timedelta(minutes=payload.break_minutes)
            if chunk >= spec.minutes:
                remaining.pop(0)
            else:
                remaining[0] = TaskSpec(
                    leaf=spec.leaf,
                    minutes=spec.minutes - chunk,
                    priority=spec.priority,
                    kind=spec.kind,
                    explanation=spec.explanation,
                    position=spec.position,
                )
            spec_index += 1
        if not remaining:
            break
    if not sessions:
        raise HTTPException(
            status_code=422,
            detail="The selected timetable does not fit any study sessions.",
        )
    if payload.plan_id is not None and remaining:
        raise HTTPException(
            status_code=422,
            detail="The timetable cannot fit all plan tasks. Add more days, extend the daily study window, or shorten breaks.",
        )
    row = StudySchedule(
        teacher_id=teacher_id,
        document_id=document.id,
        plan_id=payload.plan_id,
        title=payload.title.strip(),
        start_date=payload.start_date,
        days=payload.days,
        daily_start=payload.daily_start,
        daily_end=payload.daily_end,
        break_minutes=payload.break_minutes,
        sessions=[item.model_dump(mode="json") for item in sessions],
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return _schedule_out(row)


async def list_schedules(
    session: AsyncSession, teacher_id: uuid.UUID, limit: int = 50
) -> list[ScheduleOut]:
    rows = (
        await session.execute(
            select(StudySchedule)
            .where(StudySchedule.teacher_id == teacher_id)
            .order_by(StudySchedule.updated_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [_schedule_out(row) for row in rows]


async def get_schedule(
    session: AsyncSession, row_id: uuid.UUID, teacher_id: uuid.UUID
) -> ScheduleOut:
    return _schedule_out(
        await _load_owned(
            session, StudySchedule, row_id, teacher_id, "Study schedule not found"
        )
    )


async def update_schedule(
    session: AsyncSession,
    row_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: ScheduleUpdateRequest,
) -> ScheduleOut:
    row = await _load_owned(
        session, StudySchedule, row_id, teacher_id, "Study schedule not found"
    )
    if payload.title:
        row.title = payload.title.strip()
    if payload.daily_start:
        row.daily_start = payload.daily_start
    if payload.daily_end:
        row.daily_end = payload.daily_end
    if row.daily_end <= row.daily_start:
        raise HTTPException(status_code=422, detail="End time must be after start time.")
    if payload.sessions is not None:
        row.sessions = [item.model_dump(mode="json") for item in payload.sessions]
    await session.commit()
    await session.refresh(row)
    return _schedule_out(row)


async def update_schedule_session(
    session: AsyncSession,
    row_id: uuid.UUID,
    session_id: str,
    teacher_id: uuid.UUID,
    payload: ScheduleSessionUpdate,
) -> ScheduleOut:
    row = await _load_owned(
        session, StudySchedule, row_id, teacher_id, "Study schedule not found"
    )
    sessions = [ScheduleSession.model_validate(item) for item in row.sessions or []]
    target = next((item for item in sessions if item.id == session_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail="Schedule session not found")
    if payload.completed is not None:
        target.completed = payload.completed
    if payload.session_date is not None:
        target.date = payload.session_date
    if payload.start_time is not None:
        target.start_time = payload.start_time
    if payload.end_time is not None:
        target.end_time = payload.end_time
    if target.end_time <= target.start_time:
        raise HTTPException(status_code=422, detail="Session end must be after its start.")
    if "notes" in payload.model_fields_set:
        target.notes = payload.notes
    row.sessions = [item.model_dump(mode="json") for item in sessions]
    await session.commit()
    await session.refresh(row)
    return _schedule_out(row)


async def delete_schedule(
    session: AsyncSession, row_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    row = await _load_owned(
        session, StudySchedule, row_id, teacher_id, "Study schedule not found"
    )
    await session.delete(row)
    await session.commit()


# ---------------------------------------------------------------------------
# Revision plans
# ---------------------------------------------------------------------------


def _revision_out(row: RevisionPlan) -> RevisionPlanOut:
    items = [RevisionItem.model_validate(item) for item in row.items or []]
    return RevisionPlanOut(
        id=row.id,
        document_id=row.document_id,
        title=row.title,
        start_date=row.start_date,
        end_date=row.end_date,
        items=items,
        completed_count=len([item for item in items if item.completed]),
        total_count=len(items),
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


async def create_revision_plan(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: RevisionGenerateRequest,
) -> RevisionPlanOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    span = (payload.end_date - payload.start_date).days + 1
    items: list[RevisionItem] = []
    seen_topics: set[tuple[int, str, str | None]] = set()
    for index, leaf in enumerate(leaves):
        key = (leaf.unit_number, leaf.topic_title, leaf.subtopic_title)
        if key in seen_topics:
            continue
        seen_topics.add(key)
        review_date = payload.start_date + timedelta(days=index % span)
        practice_date = payload.start_date + timedelta(
            days=(index + max(1, span // 2)) % span
        )
        items.append(
            RevisionItem(
                id=str(uuid.uuid4()),
                unit_number=leaf.unit_number,
                unit_title=leaf.unit_title,
                topic_title=leaf.topic_title,
                subtopic_title=leaf.subtopic_title,
                revision_date=review_date,
                kind="review",
                completed=False,
                notes="Review the source summary before attempting recall.",
            )
        )
        if len(items) < 220:
            items.append(
                RevisionItem(
                    id=str(uuid.uuid4()),
                    unit_number=leaf.unit_number,
                    unit_title=leaf.unit_title,
                    topic_title=leaf.topic_title,
                    subtopic_title=leaf.subtopic_title,
                    revision_date=practice_date,
                    kind="practice",
                    completed=False,
                    notes="Practice questions and explain the idea without notes.",
                )
            )
    if not items:
        raise HTTPException(status_code=422, detail="No revision topics were selected.")
    row = RevisionPlan(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip(),
        start_date=payload.start_date,
        end_date=payload.end_date,
        items=[item.model_dump(mode="json") for item in items],
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return _revision_out(row)


async def list_revision_plans(
    session: AsyncSession, teacher_id: uuid.UUID, limit: int = 50
) -> list[RevisionPlanOut]:
    rows = (
        await session.execute(
            select(RevisionPlan)
            .where(RevisionPlan.teacher_id == teacher_id)
            .order_by(RevisionPlan.updated_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [_revision_out(row) for row in rows]


async def get_revision_plan(
    session: AsyncSession, row_id: uuid.UUID, teacher_id: uuid.UUID
) -> RevisionPlanOut:
    return _revision_out(
        await _load_owned(
            session, RevisionPlan, row_id, teacher_id, "Revision plan not found"
        )
    )


async def update_revision_item(
    session: AsyncSession,
    plan_id: uuid.UUID,
    item_id: str,
    teacher_id: uuid.UUID,
    payload: RevisionItemUpdate,
) -> RevisionPlanOut:
    row = await _load_owned(
        session, RevisionPlan, plan_id, teacher_id, "Revision plan not found"
    )
    items = [RevisionItem.model_validate(item) for item in row.items or []]
    target = next((item for item in items if item.id == item_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail="Revision item not found")
    if payload.completed is not None:
        target.completed = payload.completed
    if payload.revision_date is not None:
        if not row.start_date <= payload.revision_date <= row.end_date:
            raise HTTPException(
                status_code=422,
                detail="The revision date must fall inside the plan window.",
            )
        target.revision_date = payload.revision_date
    if "notes" in payload.model_fields_set:
        target.notes = payload.notes
    row.items = [item.model_dump(mode="json") for item in items]
    await session.commit()
    await session.refresh(row)
    return _revision_out(row)


async def delete_revision_plan(
    session: AsyncSession, row_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    row = await _load_owned(
        session, RevisionPlan, row_id, teacher_id, "Revision plan not found"
    )
    await session.delete(row)
    await session.commit()


# ---------------------------------------------------------------------------
# Notes
# ---------------------------------------------------------------------------


def _clean_source_text(content: str) -> str:
    text = re.sub(r"\[Page\s*\d+\]", " ", content or "")
    text = re.sub(r"\s+", " ", text)
    return text.strip()


def _sentences(content: str) -> list[str]:
    text = _clean_source_text(content)
    parts = re.split(r"(?<=[.!?])\s+", text)
    return [part.strip() for part in parts if 24 <= len(part.strip()) <= 420]


def _source_excerpt(content: str, topic: str, limit: int = 5000) -> tuple[str, list[str]]:
    sentences = _sentences(content)
    relevant = [
        sentence
        for sentence in sentences
        if topic.casefold() in sentence.casefold()
    ]
    chosen = list(dict.fromkeys([*relevant[:8], *sentences[:8]]))[:12]
    excerpt = " ".join(chosen)[:limit]
    return excerpt, chosen


def _note_out(row: StudyNote) -> StudyNoteOut:
    return StudyNoteOut(
        id=row.id,
        document_id=row.document_id,
        title=row.title,
        unit_number=row.unit_number,
        unit_title=row.unit_title,
        topic_title=row.topic_title,
        sections=[NoteSection.model_validate(item) for item in row.sections or []],
        source_excerpt=row.source_excerpt,
        generation_source=row.generation_source,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _deterministic_note_sections(
    leaf: StudyLeaf, source_points: Sequence[str]
) -> list[NoteSection]:
    subtopics = (
        list(leaf.topic_subtopics)
        if leaf.topic_subtopics
        else [leaf.topic_title]
    )
    definition_points = [
        point
        for point in source_points
        if re.search(r"\b(is|are|refers to|means|defined as)\b", point, re.I)
    ][:6]
    return [
        NoteSection(
            heading="Syllabus coverage",
            points=[
                f"Unit {leaf.unit_number}: {leaf.unit_title}",
                f"Topic: {leaf.topic_title}",
                *[f"Listed subtopic: {subtopic}" for subtopic in subtopics],
                *source_points[:6],
            ],
            origin="source",
        ),
        NoteSection(
            heading="Key learning points",
            points=[
                f"Explain {leaf.topic_title} in your own words, then compare with the source excerpt.",
                *[
                    f"Connect the subtopic “{subtopic}” to a worked example or diagram."
                    for subtopic in subtopics[:6]
                ],
            ],
            origin="generated",
        ),
        NoteSection(
            heading="Definitions and terminology",
            points=definition_points
            or [
                "No explicit definition sentence was detected in the extracted text. "
                "Use the syllabus excerpt and your course textbook to confirm terminology."
            ],
            origin="source" if definition_points else "generated",
        ),
        NoteSection(
            heading="Study guidance",
            points=[
                "Read the source excerpt once without highlighting.",
                "Close the source and write down the main ideas from memory.",
                "Return to the excerpt and correct gaps before attempting practice questions.",
            ],
            origin="generated",
        ),
        NoteSection(
            heading="Summary",
            points=[
                f"This note covers {leaf.topic_title} from Unit {leaf.unit_number}. "
                "Source facts are separated from generated study guidance so you can "
                "verify the original syllabus before teaching."
            ],
            origin="generated",
        ),
    ]


def _exact_note_leaves(document: Document, scope: StudyScope) -> list[StudyLeaf]:
    """Validate the exact selection and preserve extracted syllabus order."""
    units = _ordered_units(document)
    available = {unit.unit_number: unit for unit in units}
    selected = set(scope.selected_units)
    if not selected or not selected <= available.keys():
        raise HTTPException(422, "Select valid syllabus units before generating notes.")
    if not set(scope.selected_topics) <= {str(number) for number in selected}:
        raise HTTPException(422, "The selected topics belong to another unit.")

    leaves = []
    valid_subkeys = set()
    for unit in units:
        if unit.unit_number not in selected:
            continue
        rows = _topic_rows(unit)
        wanted = set(scope.selected_topics.get(str(unit.unit_number), [row["title"] for row in rows]))
        if not wanted or not wanted <= {row["title"] for row in rows}:
            raise HTTPException(422, "The selected topics no longer exist in this syllabus.")
        for row in rows:
            if row["title"] not in wanted:
                continue
            key = _subtopic_key(unit.unit_number, row["title"])
            valid_subkeys.add(key)
            subtopics = tuple(row["subtopics"])
            requested = scope.selected_subtopics.get(key)
            if requested is not None and (not requested or not set(requested) <= set(subtopics)):
                raise HTTPException(422, "The selected subtopics no longer exist in this topic.")
            selections = [subtopic for subtopic in subtopics if subtopic in requested] if requested is not None else [None]
            for subtopic in selections:
                leaves.append(StudyLeaf(
                    unit_number=unit.unit_number, unit_title=unit.title or f"Unit {unit.unit_number}",
                    topic_title=row["title"], subtopic_title=subtopic, unit_content=unit.content,
                    topic_subtopics=(subtopic,) if subtopic is not None else subtopics,
                ))
    if set(scope.selected_subtopics) - valid_subkeys:
        raise HTTPException(422, "The selected subtopics belong to another topic.")
    if not leaves:
        raise HTTPException(422, "Select at least one topic or subtopic.")
    return list({leaf.key: leaf for leaf in leaves}.values())


def _scoped_note_excerpt(leaf: StudyLeaf, unit: DocumentUnit, limit: int = 5000) -> str:
    """Extract bounded text belonging to the selected heading only."""
    target = leaf.subtopic_title or leaf.topic_title
    if leaf.subtopic_title:
        parent = StudyLeaf(
            leaf.unit_number, leaf.unit_title, leaf.topic_title, None,
            leaf.unit_content, (),
        )
        content = _scoped_note_excerpt(parent, unit, limit=20000)
    else:
        content = _clean_source_text(unit.content)
    headings = set()
    for row in _topic_rows(unit):
        if row["title"] != leaf.topic_title:
            headings.add(row["title"])
        elif leaf.subtopic_title:
            headings.update(row["subtopics"])
    headings.discard(target)
    # Avoid returning the remainder of an unrelated unit when a heading is missing.
    pattern = re.compile(r"(?<!\w)" + re.escape(target) + r"(?!\w)", re.I)
    boundaries = sorted(
        (match.start() for heading in headings if heading
         for match in re.finditer(r"(?<!\w)" + re.escape(heading) + r"(?!\w)", content, re.I))
    )
    candidates = []
    for match in pattern.finditer(content):
        end = next((point for point in boundaries if point >= match.end()), len(content))
        candidates.append(content[match.start():min(end, match.start() + limit)].strip())
    exact = max(candidates, key=len, default="")
    if exact:
        return exact
    # Extracted labels sometimes paraphrase a heading. For subtopics, search
    # only within the selected parent topic and require distinctive keywords.
    words = {
        word.casefold() for word in re.findall(r"\b[a-zA-Z0-9-]{4,}\b", target)
        if word.casefold() not in {"with", "from", "that", "this", "types", "overview", "introduction"}
    }
    if not words:
        return ""
    minimum = min(2, len(words))
    relevant = [
        sentence for sentence in _sentences(content)
        if len(words & {word.casefold() for word in re.findall(r"\b[a-zA-Z0-9-]{4,}\b", sentence)}) >= minimum
        and not any(re.search(r"(?<!\w)" + re.escape(heading) + r"(?!\w)", sentence, re.I) for heading in headings if heading)
    ]
    return " ".join(relevant[:8])[:limit]


async def _generate_scoped_leaf_note(leaf: StudyLeaf, unit: DocumentUnit) -> tuple[list[NoteSection], str, bool]:
    target = leaf.subtopic_title or leaf.topic_title
    label = f"Unit {leaf.unit_number} / {leaf.topic_title}"
    if leaf.subtopic_title:
        label += f" / {leaf.subtopic_title}"
    excerpt = _scoped_note_excerpt(leaf, unit)
    source_points = _sentences(excerpt)[:12]
    if excerpt and not source_points:
        source_points = [excerpt[:1000]]
    # A missing source never authorizes filling the gap with other topics.
    if not excerpt:
        return [NoteSection(heading=label[:200], points=[
            f"Selected material: {target}.",
            "No matching explanatory text was found in the extracted source. Review this topic in the original syllabus.",
        ], origin="generated")], "", False
    draft = await study_ai.generate_structured(
        schema=StudyNoteAIDraft,
        system=(
            "Write detailed, source-grounded study notes for only the named selected material. "
            "Do not explain other topics or subtopics, invent facts, or infer missing definitions. "
            "Separate directly supported source facts from explanations. Return JSON."
        ),
        human=(
            f"Selected topic: {leaf.topic_title}\n"
            f"Selected subtopic: {leaf.subtopic_title or 'Entire selected topic'}\n"
            f"Allowed subtopics: {', '.join(leaf.topic_subtopics) or 'none listed'}\n"
            "Explain the selected material in detail, including relevant definitions, concepts, "
            "examples from the excerpt, key learning points and a concluding summary. "
            "Do not include information outside the supplied excerpt.\n"
            f"<source>\n{excerpt}\n</source>"
        ),
        purpose=f"Scoped study notes for Unit {leaf.unit_number}",
    )
    sections = [NoteSection(
        heading=(label + " — source")[:200], points=source_points, origin="source",
    )]
    if draft:
        allowed = {leaf.topic_title.casefold(), target.casefold(), *(title.casefold() for title in leaf.topic_subtopics)}
        excluded = {
            title.casefold()
            for row in _topic_rows(unit) for title in [row["title"], *row["subtopics"]]
            if len(title) >= 5 and title.casefold() not in allowed
        }
        points = [
            point for point in [draft.overview, *draft.key_points, *draft.definitions, *draft.explanations, draft.summary]
            if not any(re.search(r"(?<!\w)" + re.escape(title) + r"(?!\w)", point.casefold()) for title in excluded)
        ]
        if points:
            sections.append(NoteSection(heading=(label + " — explanation")[:200], points=points[:50], origin="generated"))
            return sections, excerpt, True
    sections.append(NoteSection(
        heading=(label + " — study guidance")[:200],
        points=[f"Review the source for {target}, summarize its key ideas, and recall them without looking at the source."],
        origin="generated",
    ))
    return sections, excerpt, False


async def _create_scoped_note(
    session: AsyncSession, teacher_id: uuid.UUID, document: Document, payload: NoteGenerateRequest,
) -> StudyNoteOut:
    assert payload.scope is not None
    leaves = _exact_note_leaves(document, payload.scope)
    units = {unit.unit_number: unit for unit in _ordered_units(document)}
    sections: list[NoteSection] = []
    excerpts = []
    ai_used = False
    # Bound concurrency and assemble results in the original syllabus order.
    for offset in range(0, len(leaves), 3):
        batch = leaves[offset:offset + 3]
        results = await asyncio.gather(*(_generate_scoped_leaf_note(leaf, units[leaf.unit_number]) for leaf in batch))
        for leaf_sections, excerpt, assisted in results:
            sections.extend(leaf_sections)
            if excerpt:
                excerpts.append(excerpt)
            ai_used = ai_used or assisted
    unit_numbers = list(dict.fromkeys(leaf.unit_number for leaf in leaves))
    first = leaves[0]
    topic_title = (first.subtopic_title or first.topic_title) if len(leaves) == 1 else f"{len(leaves)} selected topics or subtopics"
    unit_title = first.unit_title if len(unit_numbers) == 1 else "Units " + ", ".join(map(str, unit_numbers))
    note = StudyNote(
        teacher_id=teacher_id, document_id=document.id,
        title=(payload.title or f"{topic_title} — study notes").strip()[:200],
        unit_number=first.unit_number, unit_title=unit_title[:255], topic_title=topic_title[:255],
        sections=[section.model_dump(mode="json") for section in sections],
        source_excerpt="\n\n".join(excerpts)[:20000],
        generation_source="ai-assisted" if ai_used else "study-engine",
    )
    session.add(note)
    await session.commit()
    await session.refresh(note)
    return _note_out(note)


async def create_note(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: NoteGenerateRequest,
) -> StudyNoteOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    if payload.scope is not None:
        return await _create_scoped_note(session, teacher_id, document, payload)
    unit = next(
        (item for item in _ordered_units(document) if item.unit_number == payload.unit_number),
        None,
    )
    if unit is None:
        raise HTTPException(status_code=404, detail="Unit not found in this syllabus")
    topics = _topic_rows(unit)
    topic_title = payload.topic_title or (
        topics[0]["title"] if topics else unit.title or f"Unit {unit.unit_number}"
    )
    if payload.topic_title and not any(
        topic["title"] == payload.topic_title for topic in topics
    ):
        raise HTTPException(status_code=404, detail="Topic not found in this unit")
    subtopics = next(
        (list(topic["subtopics"]) for topic in topics if topic["title"] == topic_title),
        [],
    )
    leaf = StudyLeaf(
        unit_number=unit.unit_number,
        unit_title=unit.title or f"Unit {unit.unit_number}",
        topic_title=topic_title,
        subtopic_title=None,
        unit_content=unit.content,
        topic_subtopics=tuple(subtopics),
    )
    excerpt, sentences = _source_excerpt(unit.content, topic_title)
    sections = _deterministic_note_sections(leaf, sentences)
    source = "study-engine"
    draft = await study_ai.generate_structured(
        schema=StudyNoteAIDraft,
        system=(
            "You are a study-notes assistant for a university teacher. Use the "
            "supplied syllabus text as the only source of factual claims. Never invent "
            "definitions, authors, formulas or syllabus topics. Separate copied source "
            "facts from helpful explanations. Return JSON only."
        ),
        human=(
            f"Create structured study notes for Unit {unit.unit_number} "
            f"({unit.title}) and topic “{topic_title}”. The notes should contain an "
            "overview, source_points copied or closely paraphrased from the supplied "
            "text, key_points, definitions only when present, explanations generated "
            "by you, and a short summary. Explicitly avoid pretending generated "
            "explanations are source facts.\n\n"
            f"SYLLABUS TOPICS: {topic_title} :: {', '.join(subtopics) or 'not listed'}\n\n"
            f"SOURCE EXCERPT:\n<source>\n{study_ai.select_context(unit.content[:12000])}\n</source>"
        ),
        purpose=f"STUDY notes for Unit {unit.unit_number}",
    )
    if draft is not None:
        ai_source_points = [
            point
            for point in draft.source_points
            if _clean_source_text(point).casefold()[:80]
            in _clean_source_text(unit.content).casefold()
        ]
        sections = [
            NoteSection(heading="Overview", points=[draft.overview], origin="generated"),
            NoteSection(
                heading="Source facts",
                points=ai_source_points or sentences[:8] or [excerpt[:1000]],
                origin="source",
            ),
            NoteSection(
                heading="Key learning points",
                points=draft.key_points or ["Review the source excerpt and summarise it."],
                origin="generated",
            ),
            NoteSection(
                heading="Definitions and terminology",
                points=draft.definitions
                or [
                    "No explicit definitions were verified in the extracted source. "
                    "Check the source text before teaching a definition."
                ],
                origin="generated" if not draft.definitions else "source",
            ),
            NoteSection(
                heading="Generated explanations",
                points=draft.explanations or ["Explain the topic using the source excerpt."],
                origin="generated",
            ),
            NoteSection(heading="Summary", points=[draft.summary], origin="generated"),
        ]
        source = "ai-assisted"
    note = StudyNote(
        teacher_id=teacher_id,
        document_id=document.id,
        title=(payload.title or f"{topic_title} — study notes").strip(),
        unit_number=unit.unit_number,
        unit_title=unit.title or f"Unit {unit.unit_number}",
        topic_title=topic_title,
        sections=[section.model_dump(mode="json") for section in sections],
        source_excerpt=excerpt,
        generation_source=source,
    )
    session.add(note)
    await session.commit()
    await session.refresh(note)
    return _note_out(note)


async def list_notes(
    session: AsyncSession, teacher_id: uuid.UUID, limit: int = 50
) -> list[StudyNoteOut]:
    rows = (
        await session.execute(
            select(StudyNote)
            .where(StudyNote.teacher_id == teacher_id)
            .order_by(StudyNote.updated_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [_note_out(row) for row in rows]


async def get_note(
    session: AsyncSession, note_id: uuid.UUID, teacher_id: uuid.UUID
) -> StudyNoteOut:
    return _note_out(
        await _load_owned(session, StudyNote, note_id, teacher_id, "Study note not found")
    )


async def update_note(
    session: AsyncSession,
    note_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: StudyNoteUpdateRequest,
) -> StudyNoteOut:
    note = await _load_owned(
        session, StudyNote, note_id, teacher_id, "Study note not found"
    )
    if payload.title:
        note.title = payload.title.strip()
    if payload.sections is not None:
        note.sections = [section.model_dump(mode="json") for section in payload.sections]
    if payload.source_excerpt is not None:
        note.source_excerpt = payload.source_excerpt
    await session.commit()
    await session.refresh(note)
    return _note_out(note)


async def delete_note(
    session: AsyncSession, note_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    note = await _load_owned(
        session, StudyNote, note_id, teacher_id, "Study note not found"
    )
    try:
        await session.delete(note)
        await session.commit()
    except Exception:
        await session.rollback()
        raise


# ---------------------------------------------------------------------------
# Flashcards
# ---------------------------------------------------------------------------


def _sm2_update(card: Flashcard, rating: str) -> Flashcard:
    """Update card using SM-2 algorithm based on rating (Again, Hard, Good, Easy)."""
    now = datetime.now(timezone.utc).date()
    
    if rating == "Again":
        # Reset: card was forgotten
        card.ease_factor = max(1.3, card.ease_factor - 0.2)
        card.interval = 0
        card.lapses += 1
        card.due_date = now
        card.known = False
    elif rating == "Hard":
        # Hard: slightly increase ease factor, short interval
        card.ease_factor = max(1.3, card.ease_factor - 0.15)
        if card.interval == 0:
            card.interval = 1
        elif card.interval == 1:
            card.interval = 6
        else:
            card.interval = max(1, int(card.interval * 1.2))
        card.due_date = now + timedelta(days=card.interval)
        card.known = False
    elif rating == "Good":
        # Good: normal progression
        if card.interval == 0:
            card.interval = 1
        elif card.interval == 1:
            card.interval = 6
        else:
            card.interval = max(1, int(card.interval * card.ease_factor))
        card.due_date = now + timedelta(days=card.interval)
        card.known = True
    elif rating == "Easy":
        # Easy: bigger interval jump
        card.ease_factor = card.ease_factor + 0.15
        if card.interval == 0:
            card.interval = 4
        elif card.interval == 1:
            card.interval = 10
        else:
            card.interval = max(1, int(card.interval * card.ease_factor * 1.3))
        card.due_date = now + timedelta(days=card.interval)
        card.known = True
    
    card.reviews_count += 1
    card.last_reviewed_at = datetime.now(timezone.utc)
    return card


def _compute_learning_progress(cards: list[Flashcard]) -> dict:
    """Compute learning progress statistics for a deck."""
    if not cards:
        return {
            "due_count": 0,
            "overdue_count": 0,
            "learned_count": 0,
            "learning_count": 0,
            "review_accuracy": 0.0,
            "next_review_date": None,
        }
    
    now = datetime.now(timezone.utc).date()
    due_count = 0
    overdue_count = 0
    learned_count = 0
    learning_count = 0
    total_reviews = 0
    correct_reviews = 0
    
    next_due = None
    
    for card in cards:
        if card.due_date is None:
            # New card, never reviewed
            learning_count += 1
            if next_due is None or (next_due is not None and now < next_due):
                next_due = now
        elif card.due_date <= now:
            if card.known:
                due_count += 1
            else:
                overdue_count += 1
            if next_due is None or card.due_date < next_due:
                next_due = card.due_date
        else:
            # Future due date
            if card.known:
                learned_count += 1
            else:
                learning_count += 1
            if next_due is None or card.due_date < next_due:
                next_due = card.due_date
        
        # Accuracy calculation (Good + Easy ratings are "correct")
        if card.reviews_count > 0:
            # Estimate: known cards after review = correct, lapses = incorrect
            total_reviews += card.reviews_count
            correct_reviews += card.reviews_count - card.lapses
    
    review_accuracy = (correct_reviews / total_reviews * 100) if total_reviews > 0 else 0.0
    
    return {
        "due_count": due_count,
        "overdue_count": overdue_count,
        "learned_count": learned_count,
        "learning_count": learning_count,
        "review_accuracy": round(review_accuracy, 1),
        "next_review_date": next_due,
    }


def _flashcard_out(row: FlashcardDeck) -> FlashcardDeckOut:
    cards = [Flashcard.model_validate(card) for card in row.cards or []]
    progress = _compute_learning_progress(cards)
    return FlashcardDeckOut(
        id=row.id,
        document_id=row.document_id,
        title=row.title,
        cards=cards,
        known_count=len([card for card in cards if card.known]),
        total_count=len(cards),
        generation_source=row.generation_source,
        created_at=row.created_at,
        updated_at=row.updated_at,
        due_count=progress["due_count"],
        overdue_count=progress["overdue_count"],
        learned_count=progress["learned_count"],
        learning_count=progress["learning_count"],
        review_accuracy=progress["review_accuracy"],
        next_review_date=progress["next_review_date"],
    )


def _deterministic_flashcards(
    leaves: Sequence[StudyLeaf], count: int
) -> list[Flashcard]:
    unique_topics: dict[tuple[int, str], StudyLeaf] = {}
    for leaf in leaves:
        unique_topics.setdefault((leaf.unit_number, leaf.topic_title), leaf)
    cards: list[Flashcard] = []
    for leaf in unique_topics.values():
        subtopics = list(leaf.topic_subtopics)
        source_line = _sentences(leaf.unit_content)
        back_parts = (
            [f"Listed subtopics: {', '.join(subtopics)}"]
            if subtopics
            else [source_line[0] if source_line else "Review the extracted syllabus section."]
        )
        cards.append(
            Flashcard(
                id=str(uuid.uuid4()),
                front=f"What does the syllabus cover under “{leaf.topic_title}”?",
                back=" ".join(back_parts),
                source=f"Unit {leaf.unit_number} · {leaf.unit_title}",
                origin="source",
            )
        )
        if len(cards) >= count:
            break
        cards.append(
            Flashcard(
                id=str(uuid.uuid4()),
                front=f"Which unit contains the topic “{leaf.topic_title}”?",
                back=f"Unit {leaf.unit_number} — {leaf.unit_title}",
                source="Extracted unit and topic mapping",
                origin="source",
            )
        )
        if len(cards) >= count:
            break
    return cards[:count]


async def create_flashcards(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: FlashcardGenerateRequest,
) -> FlashcardDeckOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    cards = _deterministic_flashcards(leaves, payload.card_count)
    generation_source = "study-engine"

    # Build enhanced prompt based on difficulty and card type
    difficulty_guidance = {
        "Easy": "Focus on basic definitions, simple recall, and fundamental concepts.",
        "Medium": "Mix of definitions, concept explanations, and application questions.",
        "Hard": "Complex analysis, synthesis, evaluation questions, and multi-step reasoning.",
        "Mixed": "Balanced mix of easy, medium, and hard questions.",
    }
    card_type_guidance = {
        "Definitions": "Create flashcards asking for precise definitions of key terms.",
        "Concepts": "Create flashcards testing understanding of core concepts and principles.",
        "Important Questions": "Create flashcards with important exam-style questions and answers.",
        "Examples": "Create flashcards asking for examples, applications, or illustrations of concepts.",
        "Mixed": "Create a varied mix of definition, concept, question, and example cards.",
    }

    draft = await study_ai.generate_structured(
        schema=FlashcardEnhancedAIDraft,
        system=(
            "Create high-quality study flashcards from a university syllabus. "
            f"Difficulty: {payload.difficulty} - {difficulty_guidance.get(payload.difficulty, '')} "
            f"Card type: {payload.card_type} - {card_type_guidance.get(payload.card_type, '')} "
            "Use only the supplied unit/topic structure and source excerpts. Do not invent facts. "
            "Return JSON with a cards array of objects containing front, back, and source. "
            "Keep fronts as one clear, unambiguous question. Ensure backs are comprehensive but concise. "
            "Avoid duplicate questions. Vary question styles based on card type."
        ),
        human=(
            f"Create {payload.card_count} flashcards for these selected topics:\n"
            + "\n".join(
                f"Unit {leaf.unit_number} ({leaf.unit_title}) · {leaf.topic_title}"
                for leaf in leaves[:30]
            )
            + f"\n\nDifficulty: {payload.difficulty}\nCard Type: {payload.card_type}\n\n"
            + "SOURCE EXCERPTS:\n"
            + study_ai.select_context("\n\n".join(leaf.unit_content for leaf in leaves[:5])[:12000])
        ),
        purpose=f"STUDY flashcard generation ({payload.difficulty}, {payload.card_type})",
    )
    if draft is not None:
        ai_cards: list[Flashcard] = []
        for item in draft.cards[: payload.card_count]:
            front = str(item.get("front") or "").strip()
            back = str(item.get("back") or "").strip()
            if not front or not back:
                continue
            ai_cards.append(
                Flashcard(
                    id=str(uuid.uuid4()),
                    front=front[:500],
                    back=back[:1500],
                    source=str(item.get("source") or "AI-assisted · verify with syllabus")[:300],
                    origin="generated",
                )
            )
        if ai_cards:
            cards = ai_cards
            generation_source = "ai-assisted"
    deck = FlashcardDeck(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip(),
        cards=[card.model_dump(mode="json") for card in cards],
        generation_source=generation_source,
    )
    session.add(deck)
    await session.commit()
    await session.refresh(deck)
    return _flashcard_out(deck)


async def list_flashcards(
    session: AsyncSession, teacher_id: uuid.UUID, limit: int = 50
) -> list[FlashcardDeckOut]:
    rows = (
        await session.execute(
            select(FlashcardDeck)
            .where(FlashcardDeck.teacher_id == teacher_id)
            .order_by(FlashcardDeck.updated_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [_flashcard_out(row) for row in rows]


async def get_flashcards(
    session: AsyncSession, deck_id: uuid.UUID, teacher_id: uuid.UUID
) -> FlashcardDeckOut:
    return _flashcard_out(
        await _load_owned(
            session, FlashcardDeck, deck_id, teacher_id, "Flashcard deck not found"
        )
    )


async def update_flashcards(
    session: AsyncSession,
    deck_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: FlashcardDeckUpdateRequest,
) -> FlashcardDeckOut:
    deck = await _load_owned(
        session, FlashcardDeck, deck_id, teacher_id, "Flashcard deck not found"
    )
    if payload.title:
        deck.title = payload.title.strip()
    if payload.cards is not None:
        if len({card.id for card in payload.cards}) != len(payload.cards):
            raise HTTPException(status_code=422, detail="Flashcard ids must be unique")
        deck.cards = [card.model_dump(mode="json") for card in payload.cards]
    await session.commit()
    await session.refresh(deck)
    return _flashcard_out(deck)


async def review_flashcard(
    session: AsyncSession,
    deck_id: uuid.UUID,
    card_id: str,
    teacher_id: uuid.UUID,
    payload: FlashcardReviewRequest,
) -> FlashcardDeckOut:
    await lock_learning_owner(session, teacher_id)
    deck = await _load_owned(
        session, FlashcardDeck, deck_id, teacher_id, "Flashcard deck not found"
    )
    cards = [Flashcard.model_validate(card) for card in deck.cards or []]
    target = next((card for card in cards if card.id == card_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail="Flashcard not found")
    event_id = uuid.uuid5(uuid.NAMESPACE_URL, f"examforge:flashcard:{deck_id}:{card_id}:{payload.request_id}") if payload.request_id else uuid.uuid4()
    if await session.get(LearningEvent, event_id) is not None:
        return _flashcard_out(deck)
    
    # Apply SM-2 algorithm based on rating (handles legacy 'known' field)
    rating = payload.get_rating()
    _sm2_update(target, rating)
    document = await load_study_document(
        session, deck.document_id, teacher_id, require_ready=False
    )
    reference = flashcard_reference(document, target)
    number, topic, subtopic = reference or (0, "", None)
    session.add(LearningEvent(
        id=event_id, teacher_id=teacher_id, document_id=deck.document_id, kind="flashcard",
        unit_number=number, topic_title=topic, subtopic_title=subtopic,
        details={"rating": rating, "card": f"{deck.id}:{card_id}"},
    ))
    
    deck.cards = [card.model_dump(mode="json") for card in cards]
    await session.commit()
    await session.refresh(deck)
    return _flashcard_out(deck)


def flashcard_reference(document: Document, card: Flashcard) -> tuple[int, str, str | None] | None:
    text = f"{card.source} {card.front}".casefold()
    unit_match = re.search(r"\bunit\s+(\d+)\b", card.source, re.I)
    matches = [
        (unit.unit_number, row)
        for unit in _ordered_units(document)
        if not unit_match or unit.unit_number == int(unit_match[1])
        for row in _topic_rows(unit)
        if re.search(r"(?<!\w)" + re.escape(row["title"].casefold()) + r"(?!\w)", text)
    ]
    if len(matches) != 1:
        return None
    number, row = matches[0]
    subs = [title for title in row["subtopics"] if re.search(r"(?<!\w)" + re.escape(title.casefold()) + r"(?!\w)", text)]
    return number, row["title"], subs[0] if len(subs) == 1 else None


async def delete_flashcards(
    session: AsyncSession, deck_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    deck = await _load_owned(
        session, FlashcardDeck, deck_id, teacher_id, "Flashcard deck not found"
    )
    try:
        await session.delete(deck)
        await session.commit()
    except Exception:
        await session.rollback()
        raise


# ---------------------------------------------------------------------------
# Practice quizzes
# ---------------------------------------------------------------------------


def _coerce_saved_question(item: Any) -> QuizQuestion | None:
    """Normalise a stored question, including legacy rows saved by older builds.

    Historical quizzes may contain two-option True/False questions, free-text
    answers or unusable entries. Unusable entries are skipped instead of
    failing the whole quiz list; nothing is written back to the database.
    """
    if not isinstance(item, dict):
        return None
    text = str(item.get("text") or "").strip()
    if not text:
        return None
    raw_options = item.get("options")
    options = (
        [str(value).strip() for value in raw_options if str(value).strip()]
        if isinstance(raw_options, list)
        else []
    )
    if not options:
        return None
    answer = str(item.get("correct_option") or item.get("answer") or "").strip()
    correct_option = answer.upper() if answer.upper() in set("ABCD") and len(answer) == 1 else ""
    if not correct_option:
        for index, option in enumerate(options[:4]):
            if answer and option.casefold() == answer.casefold():
                correct_option = "ABCD"[index]
                break
    if len(options) == 2 and {value.casefold() for value in options} == {"true", "false"}:
        options = ["True", "False", "Cannot be determined", "Not in syllabus"]
    while len(options) < 4:
        options.append(f"None of the above (option {len(options)})")
    options = options[:4]
    if not correct_option:
        correct_option = "A"
    declared_type = str(item.get("question_type") or "").strip()
    if declared_type not in {
        "Multiple Choice Questions",
        "True or False",
        "Fill in the Blanks",
    }:
        legacy_type = str(item.get("type") or "").strip().casefold()
        if legacy_type in {"true_false", "true or false", "tf"}:
            declared_type = "True or False"
        elif "fill" in legacy_type:
            declared_type = "Fill in the Blanks"
        else:
            declared_type = "Multiple Choice Questions"
    try:
        unit_number = int(item.get("unit_number") or 1)
    except (TypeError, ValueError):
        unit_number = 1
    topic_title = item.get("topic_title")
    return QuizQuestion(
        id=str(item.get("id") or uuid.uuid4()),
        text=text[:1000],
        options=[option[:300] for option in options],
        correct_option=correct_option,  # type: ignore[arg-type]
        explanation=str(item.get("explanation") or "Check the source syllabus.")[:1000],
        unit_number=unit_number,
        topic_title=str(topic_title)[:255] if topic_title else None,
        subtopic_title=str(item["subtopic_title"])[:255] if item.get("subtopic_title") else None,
        question_type=declared_type,  # type: ignore[arg-type]
    )


def _saved_questions(items: Any) -> list[QuizQuestion]:
    questions: list[QuizQuestion] = []
    for item in items or []:
        question = _coerce_saved_question(item)
        if question is not None:
            questions.append(question)
    return questions


def _quiz_out(row: PracticeQuiz) -> PracticeQuizOut:
    return PracticeQuizOut(
        id=row.id,
        document_id=row.document_id,
        title=row.title,
        questions=_saved_questions(row.questions),
        generation_source=row.generation_source,
        quiz_mode=row.quiz_mode,
        timer_seconds=row.timer_seconds,
        created_at=row.created_at,
    )


def _build_quiz_options(
    correct: str, candidates: Iterable[str], seed: int
) -> tuple[list[str], str]:
    options: list[str] = [correct]
    for value in candidates:
        cleaned = value.strip()
        if cleaned and cleaned.casefold() not in {item.casefold() for item in options}:
            options.append(cleaned)
        if len(options) == 4:
            break
    while len(options) < 4:
        options.append(f"None of the above (option {len(options)})")
    options = options[:4]
    shift = seed % 4
    options = options[shift:] + options[:shift]
    correct_index = next(
        index for index, value in enumerate(options) if value == correct
    )
    return options, "ABCD"[correct_index]


def _balanced_question_types(count: int) -> list[str]:
    """Interleave MCQ, True/False and Fill-in-the-blank for a Mixed quiz."""
    base, remainder = divmod(count, 3)
    remaining = {
        "Multiple Choice Questions": base + (1 if remainder >= 1 else 0),
        "True or False": base + (1 if remainder >= 2 else 0),
        "Fill in the Blanks": base,
    }
    order = ["Multiple Choice Questions", "True or False", "Fill in the Blanks"]
    sequence: list[str] = []
    while len(sequence) < count:
        for question_type in order:
            if remaining[question_type] > 0:
                sequence.append(question_type)
                remaining[question_type] -= 1
                if len(sequence) == count:
                    break
    return sequence


def _question_types_for(requested: str, count: int) -> list[str]:
    if requested == "Mixed":
        return _balanced_question_types(count)
    if requested == "True or False":
        return ["True or False"] * count
    if requested == "Fill in the Blanks":
        return ["Fill in the Blanks"] * count
    return ["Multiple Choice Questions"] * count


def _unique_question_text(base: str, seen: set[str]) -> str:
    candidate = base
    variant = 2
    while candidate.casefold() in seen:
        candidate = f"{base} (variant {variant})"
        variant += 1
    seen.add(candidate.casefold())
    return candidate


def _deterministic_quiz(
    document: Document,
    leaves: Sequence[StudyLeaf],
    count: int,
    question_types: Sequence[str] | None = None,
    existing_texts: set[str] | None = None,
) -> list[QuizQuestion]:
    all_topics: list[tuple[int, str]] = []
    all_subtopics: list[str] = []
    unit_titles: dict[int, str] = {}
    topic_units: dict[str, set[int]] = {}
    for unit in _ordered_units(document):
        unit_titles[unit.unit_number] = unit.title or f"Unit {unit.unit_number}"
        for topic in _topic_rows(unit):
            all_topics.append((unit.unit_number, topic["title"]))
            topic_units.setdefault(topic["title"], set()).add(unit.unit_number)
            all_subtopics.extend(topic["subtopics"])

    seen = set(existing_texts or ())
    types = list(question_types or [])
    questions: list[QuizQuestion] = []
    for index in range(count):
        leaf = leaves[index % len(leaves)]
        question_type = (
            types[index % len(types)] if types else "Multiple Choice Questions"
        )
        if question_type == "True or False":
            false_candidates = [
                title
                for number, title in all_topics
                if number != leaf.unit_number
                and leaf.unit_number not in topic_units.get(title, set())
            ]
            if index % 2 == 1 and false_candidates:
                wrong_topic = false_candidates[index % len(false_candidates)]
                text = (
                    f"True or False: “{wrong_topic}” is a topic in "
                    f"Unit {leaf.unit_number}."
                )
                correct_option = "B"
                explanation = (
                    f"“{wrong_topic}” does not belong to Unit {leaf.unit_number} "
                    f"in the extracted syllabus."
                )
            else:
                text = (
                    f"True or False: “{leaf.topic_title}” is a topic in "
                    f"Unit {leaf.unit_number}."
                )
                correct_option = "A"
                explanation = (
                    f"“{leaf.topic_title}” is listed under Unit {leaf.unit_number} "
                    f"({leaf.unit_title})."
                )
            options = ["True", "False", "Cannot be determined", "Not in syllabus"]
        elif question_type == "Fill in the Blanks":
            correct = leaf.topic_title
            candidates = [title for _, title in all_topics if title != correct]
            options, correct_option = _build_quiz_options(correct, candidates, index)
            text = (
                f"Fill in the blank: “____” is a topic listed under "
                f"Unit {leaf.unit_number}."
            )
            explanation = (
                f"“{correct}” is a topic extracted from Unit {leaf.unit_number} "
                f"({leaf.unit_title})."
            )
        elif leaf.topic_subtopics and len(all_subtopics) >= 4:
            correct = leaf.topic_subtopics[index % len(leaf.topic_subtopics)]
            candidates = [value for value in all_subtopics if value != correct]
            text = (
                f"Which subtopic is listed under “{leaf.topic_title}” "
                f"in Unit {leaf.unit_number}?"
            )
            explanation = (
                f"“{correct}” is listed under “{leaf.topic_title}” in the extracted "
                f"Unit {leaf.unit_number} syllabus."
            )
            options, correct_option = _build_quiz_options(correct, candidates, index)
        else:
            correct = leaf.topic_title
            candidates = [title for _, title in all_topics if title != correct]
            text = f"Which of these is a listed topic in Unit {leaf.unit_number}?"
            explanation = (
                f"“{correct}” is a topic extracted from Unit {leaf.unit_number} "
                f"({leaf.unit_title})."
            )
            options, correct_option = _build_quiz_options(correct, candidates, index)
        questions.append(
            QuizQuestion(
                id=str(uuid.uuid4()),
                text=_unique_question_text(text, seen)[:1000],
                options=options,
                correct_option=correct_option,  # type: ignore[arg-type]
                explanation=explanation,
                unit_number=leaf.unit_number,
                topic_title=leaf.topic_title,
                question_type=question_type,  # type: ignore[arg-type]
            )
        )
    return questions


async def create_quiz(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: QuizGenerateRequest,
) -> PracticeQuizOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    expected_types = _question_types_for(payload.question_type, payload.question_count)
    target_counts = Counter(expected_types)
    questions: list[QuizQuestion] = []
    generation_source = "study-engine"

    # Build enhanced prompt based on question type, difficulty, quiz mode
    question_type_guidance = {
        "Multiple Choice Questions": "Create multiple choice questions with exactly 4 options (A, B, C, D).",
        "True or False": "Create true/false questions with options ['True', 'False', 'Cannot be determined', 'Not in syllabus'].",
        "Fill in the Blanks": "Create fill-in-the-blank questions with 4 completion options.",
        "Mixed": "Create a varied mix of MCQ, true/false, and fill-in-the-blank questions.",
    }
    difficulty_guidance = {
        "Easy": "Focus on basic recall, definitions, and straightforward facts.",
        "Medium": "Mix of recall, comprehension, and application questions.",
        "Hard": "Complex analysis, synthesis, evaluation, and multi-step reasoning.",
        "Mixed": "Balanced mix of easy, medium, and hard questions.",
    }
    quiz_mode_guidance = {
        "Practice Mode": "Questions should include detailed explanations for learning.",
        "Exam Mode": "Questions should be exam-standard with concise explanations.",
    }

    draft = await study_ai.generate_structured(
        schema=QuizEnhancedAIDraft,
        system=(
            "Create a high-quality practice quiz from a university syllabus. "
            f"Question type: {payload.question_type} - {question_type_guidance.get(payload.question_type, '')} "
            f"Difficulty: {payload.difficulty} - {difficulty_guidance.get(payload.difficulty, '')} "
            f"Quiz mode: {payload.quiz_mode} - {quiz_mode_guidance.get(payload.quiz_mode, '')} "
            "Every question must have exactly four distinct options, one correct option A/B/C/D, "
            "a short explanation, and the source unit number. "
            "For True/False: use options like ['True', 'False', 'Cannot be determined', 'Not in syllabus']. "
            "For Fill in the Blanks: provide 4 completion options. "
            "Do not invent facts. Use only supplied syllabus content. Return valid JSON only."
        ),
        human=(
            f"Create {payload.question_count} questions for these topics:\n"
            + "\n".join(
                f"Unit {leaf.unit_number} · {leaf.topic_title}"
                for leaf in leaves[:40]
            )
            + f"\n\nQuestion Type: {payload.question_type}\nDifficulty: {payload.difficulty}\nQuiz Mode: {payload.quiz_mode}\n\n"
            + "SOURCE:\n"
            + study_ai.select_context("\n\n".join(leaf.unit_content for leaf in leaves[:4])[:12000])
        ),
        purpose=f"STUDY quiz generation ({payload.question_type}, {payload.difficulty}, {payload.quiz_mode})",
    )
    if draft is not None:
        seen_texts: set[str] = set()
        accepted_counts: Counter[str] = Counter()
        concrete_types = {
            "Multiple Choice Questions",
            "True or False",
            "Fill in the Blanks",
        }
        for item in draft.questions:
            if len(questions) >= payload.question_count:
                break
            if not isinstance(item, dict):
                continue
            text = str(item.get("text") or "").strip()
            options = item.get("options")
            correct_option = str(item.get("correct_option") or item.get("answer") or "").upper()
            if (
                not text
                or not isinstance(options, list)
                or len(options) != 4
                or any(not str(option).strip() for option in options)
                or len({str(option).strip().casefold() for option in options}) != 4
                or correct_option not in {"A", "B", "C", "D"}
            ):
                continue
            if text.casefold() in seen_texts:
                continue
            option_texts = {str(option).strip().casefold() for option in options}
            declared_type = str(item.get("question_type") or "").strip()
            if {"true", "false"} <= option_texts:
                question_type = "True or False"
                chosen = str(options["ABCD".index(correct_option)])
                looks_true = chosen.strip().casefold() in {"true", "yes", "correct", "t"}
                options = ["True", "False", "Cannot be determined", "Not in syllabus"]
                correct_option = "A" if looks_true else "B"
            elif declared_type == "Fill in the Blanks":
                question_type = "Fill in the Blanks"
            elif declared_type in concrete_types:
                question_type = declared_type
            else:
                question_type = "Multiple Choice Questions"
            if accepted_counts[question_type] >= target_counts[question_type]:
                continue
            unit_value = item.get("unit_number")
            try:
                unit_number = int(unit_value)
            except (TypeError, ValueError):
                unit_number = leaves[0].unit_number
            if unit_number not in {leaf.unit_number for leaf in leaves}:
                unit_number = leaves[0].unit_number
            seen_texts.add(text.casefold())
            accepted_counts[question_type] += 1
            questions.append(
                QuizQuestion(
                    id=str(uuid.uuid4()),
                    text=text[:1000],
                    options=[str(option)[:300] for option in options],
                    correct_option=correct_option,  # type: ignore[arg-type]
                    explanation=str(item.get("explanation") or "Check the source syllabus.")[:1000],
                    unit_number=unit_number,
                    topic_title=str(item.get("topic_title") or "")[:255] or None,
                    question_type=question_type,  # type: ignore[arg-type]
                )
            )
        if questions:
            generation_source = "ai-assisted"
    if len(questions) < payload.question_count:
        current_counts = Counter(question.question_type for question in questions)
        top_up_types: list[str] = []
        for question_type in expected_types:
            if current_counts[question_type] < target_counts[question_type]:
                top_up_types.append(question_type)
                current_counts[question_type] += 1
        questions.extend(
            _deterministic_quiz(
                document,
                leaves,
                payload.question_count - len(questions),
                top_up_types,
                existing_texts={question.text.casefold() for question in questions},
            )
        )
    questions = questions[: payload.question_count]
    # Convert timer string to seconds
    timer_map = {
        "No Timer": None,
        "5 Minutes": 300,
        "10 Minutes": 600,
        "15 Minutes": 900,
        "30 Minutes": 1800,
    }
    timer_seconds = timer_map.get(payload.timer)

    row = PracticeQuiz(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip(),
        questions=[question.model_dump(mode="json") for question in questions],
        generation_source=generation_source,
        quiz_mode=payload.quiz_mode,
        timer_seconds=timer_seconds,
    )
    session.add(row)
    try:
        await session.commit()
    except Exception:
        await session.rollback()
        raise
    await session.refresh(row)
    return _quiz_out(row)


async def list_quizzes(
    session: AsyncSession, teacher_id: uuid.UUID, limit: int = 50
) -> list[PracticeQuizOut]:
    rows = (
        await session.execute(
            select(PracticeQuiz)
            .where(PracticeQuiz.teacher_id == teacher_id)
            .order_by(PracticeQuiz.created_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [_quiz_out(row) for row in rows]


async def get_quiz(
    session: AsyncSession, quiz_id: uuid.UUID, teacher_id: uuid.UUID
) -> PracticeQuizOut:
    return _quiz_out(
        await _load_owned(
            session, PracticeQuiz, quiz_id, teacher_id, "Practice quiz not found"
        )
    )


async def delete_quiz(
    session: AsyncSession, quiz_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    row = await _load_owned(
        session, PracticeQuiz, quiz_id, teacher_id, "Practice quiz not found"
    )
    try:
        await session.delete(row)
        await session.commit()
    except Exception:
        await session.rollback()
        raise


async def submit_quiz_attempt(
    session: AsyncSession,
    quiz_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: QuizAttemptCreateRequest,
) -> QuizAttemptOut:
    quiz = await _load_owned(
        session, PracticeQuiz, quiz_id, teacher_id, "Practice quiz not found"
    )
    questions = _saved_questions(quiz.questions)
    answers = {key: value for key, value in payload.answers.items()}
    marked_for_review = payload.marked_for_review or []
    time_taken = payload.time_taken_seconds
    results: list[QuizResultItem] = []
    score = 0
    for question in questions:
        selected = answers.get(question.id)
        is_correct = selected == question.correct_option
        if is_correct:
            score += 1
        results.append(
            QuizResultItem(
                question_id=question.id,
                selected=selected,
                correct_option=question.correct_option,
                is_correct=is_correct,
                explanation=question.explanation,
            )
        )
    total = len(questions)
    attempt = QuizAttempt(
        quiz_id=quiz.id,
        teacher_id=teacher_id,
        answers=answers,
        score=score,
        total=total,
        time_taken_seconds=time_taken,
        marked_for_review=marked_for_review,
    )
    session.add(attempt)
    await session.commit()
    await session.refresh(attempt)
    return QuizAttemptOut(
        id=attempt.id,
        quiz_id=quiz.id,
        score=score,
        total=total,
        percentage=round((score / total) * 100, 1) if total else 0.0,
        answers=answers,
        results=results,
        submitted_at=attempt.submitted_at,
        time_taken_seconds=attempt.time_taken_seconds,
        marked_for_review=attempt.marked_for_review,
    )


async def list_quiz_attempts(
    session: AsyncSession, quiz_id: uuid.UUID, teacher_id: uuid.UUID
) -> list[QuizAttemptOut]:
    quiz = await _load_owned(
        session, PracticeQuiz, quiz_id, teacher_id, "Practice quiz not found"
    )
    questions = _saved_questions(quiz.questions)
    rows = (
        await session.execute(
            select(QuizAttempt)
            .where(QuizAttempt.quiz_id == quiz.id, QuizAttempt.teacher_id == teacher_id)
            .order_by(QuizAttempt.submitted_at.desc())
        )
    ).scalars()
    output: list[QuizAttemptOut] = []
    for row in rows:
        results: list[QuizResultItem] = []
        for question in questions:
            selected = (row.answers or {}).get(question.id)
            results.append(
                QuizResultItem(
                    question_id=question.id,
                    selected=selected,
                    correct_option=question.correct_option,
                    is_correct=selected == question.correct_option,
                    explanation=question.explanation,
                )
            )
        total = row.total or len(questions)
        output.append(
            QuizAttemptOut(
                id=row.id,
                quiz_id=row.quiz_id,
                score=row.score,
                total=total,
                percentage=round((row.score / total) * 100, 1) if total else 0.0,
                answers=row.answers or {},
                results=results,
                submitted_at=row.submitted_at,
                time_taken_seconds=row.time_taken_seconds,
                marked_for_review=row.marked_for_review,
            )
        )
    return output


# ---------------------------------------------------------------------------
# Progress and dashboard
# ---------------------------------------------------------------------------


async def build_progress(
    session: AsyncSession, teacher_id: uuid.UUID
) -> StudyProgressOut:
    documents = list(
        (
            await session.execute(
                select(Document)
                .where(Document.teacher_id == teacher_id)
                .options(selectinload(Document.units))
            )
        ).scalars()
    )
    plans = list(
        (
            await session.execute(
                select(StudyPlan)
                .where(StudyPlan.teacher_id == teacher_id)
                .options(selectinload(StudyPlan.tasks))
            )
        ).scalars()
    )
    notes = list(
        (
            await session.execute(
                select(StudyNote).where(StudyNote.teacher_id == teacher_id)
            )
        ).scalars()
    )
    decks = list(
        (
            await session.execute(
                select(FlashcardDeck).where(FlashcardDeck.teacher_id == teacher_id)
            )
        ).scalars()
    )
    revisions = list(
        (
            await session.execute(
                select(RevisionPlan).where(RevisionPlan.teacher_id == teacher_id)
            )
        ).scalars()
    )
    schedules = list(
        (
            await session.execute(
                select(StudySchedule).where(StudySchedule.teacher_id == teacher_id)
            )
        ).scalars()
    )
    mind_maps = list(
        (
            await session.execute(
                select(MindMap).where(MindMap.teacher_id == teacher_id)
            )
        ).scalars()
    )
    attempts = list(
        (
            await session.execute(
                select(QuizAttempt)
                .where(QuizAttempt.teacher_id == teacher_id)
                .order_by(QuizAttempt.submitted_at.desc())
            )
        ).scalars()
    )
    tasks = [task for plan in plans for task in plan.tasks or []]
    today = date.today()
    today_tasks = [
        _plan_task_out(task)
        for task in tasks
        if task.scheduled_date == today and task.status == "pending"
    ][:12]
    week_start = today - timedelta(days=today.weekday())
    weekly_minutes: dict[str, int] = {}
    for offset in range(7):
        day = week_start + timedelta(days=offset)
        weekly_minutes[day.isoformat()] = sum(
            task.target_minutes
            for task in tasks
            if task.scheduled_date == day
        )
    revision_items = [item for plan in revisions for item in plan.items or []]
    flashcard_cards = [card for deck in decks for card in deck.cards or []]
    quiz_average = (
        round(
            sum(
                (attempt.score / attempt.total) * 100
                for attempt in attempts
                if attempt.total
            )
            / len(attempts),
            1,
        )
        if attempts
        else 0.0
    )
    total_topics = sum(
        len(_topic_rows(unit)) for document in documents for unit in document.units or []
    )
    total_units = sum(len(document.units or []) for document in documents)
    completed_tasks = len([task for task in tasks if task.status == "completed"])
    planned = sum(task.target_minutes for task in tasks)
    completed = sum(
        task.target_minutes for task in tasks if task.status == "completed"
    )
    return StudyProgressOut(
        syllabus_count=len(documents),
        unit_count=total_units,
        topic_count=total_topics,
        plan_count=len(plans),
        active_plan_count=len([plan for plan in plans if plan.status == "active"]),
        completed_plans=len([plan for plan in plans if plan.status == "completed"]),
        planned_minutes=planned,
        completed_minutes=completed,
        pending_tasks=len([task for task in tasks if task.status == "pending"]),
        completed_tasks=completed_tasks,
        revision_total=len(revision_items),
        revision_completed=len([item for item in revision_items if item.get("completed")]),
        flashcard_total=len(flashcard_cards),
        flashcard_known=len([card for card in flashcard_cards if card.get("known")]),
        quiz_attempts=len(attempts),
        quiz_average=quiz_average,
        notes_count=len(notes),
        mind_map_count=len(mind_maps),
        schedule_count=len(schedules),
        today_tasks=today_tasks,
        weekly_minutes=weekly_minutes,
    )


async def study_dashboard(
    session: AsyncSession, teacher_id: uuid.UUID
) -> StudyDashboardOut:
    progress = await build_progress(session, teacher_id)
    plans = list(
        (
            await session.execute(
                select(StudyPlan)
                .where(StudyPlan.teacher_id == teacher_id)
                .options(selectinload(StudyPlan.tasks))
                .order_by(StudyPlan.updated_at.desc())
                .limit(5)
            )
        ).scalars()
    )
    notes = await list_notes(session, teacher_id, limit=3)
    decks = await list_flashcards(session, teacher_id, limit=3)
    quizzes = await list_quizzes(session, teacher_id, limit=3)
    active_plans = list(
        (
            await session.execute(
                select(StudyPlan)
                .where(StudyPlan.teacher_id == teacher_id, StudyPlan.status == "active")
                .options(selectinload(StudyPlan.tasks))
                .order_by(StudyPlan.updated_at.desc())
            )
        ).scalars()
    )
    today = date.today()
    active_plan = next(
        (
            plan
            for plan in active_plans
            if any(task.scheduled_date == today for task in plan.tasks or [])
        ),
        active_plans[0] if active_plans else None,
    )
    today_tasks: list[StudyPlanTaskOut] = []
    if active_plan is not None:
        today_tasks = [
            _plan_task_out(task)
            for task in sorted(
                (
                    task
                    for task in active_plan.tasks or []
                    if task.scheduled_date == today
                ),
                key=lambda task: (
                    task.start_minute if task.start_minute is not None else 1440,
                    task.position,
                ),
            )
        ]
    return StudyDashboardOut(
        progress=progress,
        recent_plans=[_plan_summary(plan) for plan in plans],
        recent_notes=notes,
        recent_decks=decks,
        recent_quizzes=quizzes,
        upcoming_tasks=progress.today_tasks,
        active_plan=_plan_summary(active_plan) if active_plan is not None else None,
        today_tasks=today_tasks,
    )
