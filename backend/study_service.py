"""STUDY service layer.

All persistence here is additive. Syllabus data is read from the existing
``documents`` / ``document_units`` tables and is only ever queried through a
teacher ownership check.
"""

from __future__ import annotations

import logging
import math
import re
import uuid
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Iterable, Sequence

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.orm.attributes import flag_modified

import study_ai
from models import (
    Document,
    DocumentUnit,
    FlashcardDeck,
    MindMap,
    PracticeQuiz,
    QuizAttempt,
    RevisionPlan,
    StudyNote,
    StudyPlan,
    StudyPlanTask,
    StudySchedule,
    StudyTimeAllocation,
)
from study_schemas import (
    Flashcard,
    FlashcardAIDraft,
    FlashcardDeckOut,
    FlashcardGenerateRequest,
    FlashcardReviewRequest,
    FlashcardEnhancedAIDraft,
    MCQQuestion,
    TrueFalseQuestion,
    FillBlankQuestion,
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
    StudyLeaf,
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
    TimeAllocationOut,
    TimeAllocationUpdateRequest,
    TimeAllocationItem,
    QuizEnhancedAIDraft,
    MCQAIDraft,
    TrueFalseAIDraft,
    FillBlankAIDraft,
)
from config import settings
from ai_generator import AIError

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Constants and configuration
# ---------------------------------------------------------------------------

DISCLAIMER = (
    "Priority levels are study-effort recommendations based on extracted "
    "syllabus structure and topic size. They are not examination predictions."
)

PRIORITY_WEIGHT = {"High": 1.0, "Medium": 0.6, "Low": 0.3}
PRIORITY_ORDER = {"High": 0, "Medium": 1, "Low": 2}


# ---------------------------------------------------------------------------
# Study leaf dataclass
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


# ---------------------------------------------------------------------------
# Ownership and syllabus helpers (exported for workspace_service)
# ---------------------------------------------------------------------------


async def load_study_document(
    session: AsyncSession, document_id: uuid.UUID, teacher_id: uuid.UUID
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
    # Deduplicate by key
    seen: set[str] = set()
    unique_leaves: list[StudyLeaf] = []
    for leaf in leaves:
        if leaf.key not in seen:
            seen.add(leaf.key)
            unique_leaves.append(leaf)
    return unique_leaves


# ---------------------------------------------------------------------------
# Priority and time allocation helpers
# ---------------------------------------------------------------------------


def _topic_priority(leaf: StudyLeaf) -> tuple[str, str]:
    subtopic_count = len(leaf.topic_subtopics)
    content_words = len(leaf.unit_content.split())
    if subtopic_count >= 4 or content_words >= 500:
        return (
            "High",
            f"Marked High because \"{leaf.topic_title}\" has {subtopic_count} "
            "listed subtopic(s) and substantial content. This is a study-effort recommendation, not an examination prediction.",
        )
    if subtopic_count >= 2 or content_words >= 200:
        return (
            "Medium",
            f"Marked Medium because \"{leaf.topic_title}\" has {subtopic_count} "
            "listed subtopic(s). This is a study-effort recommendation, not an examination prediction.",
        )
    return (
        "Low",
        f"Marked Low because \"{leaf.topic_title}\" is a compact topic in the extracted "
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
    end_date: date,
    daily_minutes: int,
) -> list[tuple[TaskSpec, date, int]]:
    """Distribute task chunks across calendar days."""
    if daily_minutes <= 0:
        return [(spec, start_date, spec.minutes) for spec in specs]
    total_days = (end_date - start_date).days + 1
    day_buckets: list[list[tuple[TaskSpec, int]]] = [[] for _ in range(total_days)]
    day_totals = [0] * total_days
    for spec in specs:
        remaining = spec.minutes
        best_day = 0
        for day_index in range(total_days):
            if day_totals[day_index] + remaining <= daily_minutes:
                best_day = day_index
                break
        else:
            best_day = min(range(total_days), key=lambda i: day_totals[i])
        chunk = remaining
        while chunk > 0:
            take = min(chunk, daily_minutes - day_totals[best_day])
            if take <= 0:
                best_day = min(range(total_days), key=lambda i: day_totals[i])
                continue
            day_buckets[best_day].append((spec, take))
            day_totals[best_day] += take
            chunk -= take
            if chunk > 0:
                best_day = min(range(total_days), key=lambda i: day_totals[i])
    result: list[tuple[TaskSpec, date, int]] = []
    for day_index, bucket in enumerate(day_buckets):
        day = start_date + timedelta(days=day_index)
        for spec, minutes in bucket:
            result.append((spec, day, minutes))
    return result


# ---------------------------------------------------------------------------
# Study plan models and helpers
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class TaskSpec:
    leaf: StudyLeaf
    minutes: int
    priority: str
    kind: str
    explanation: str
    position: int


def _plan_task_out(task: StudyPlanTask) -> StudyPlanTaskOut:
    return StudyPlanTaskOut(
        id=task.id,
        unit_number=task.unit_number,
        unit_title=task.unit_title,
        topic_title=task.topic_title,
        subtopic_title=task.subtopic_title,
        scheduled_date=task.scheduled_date,
        target_minutes=task.target_minutes,
        priority=task.priority,
        kind=task.kind,
        status=task.status,
        explanation=task.explanation,
        notes=task.notes,
        position=task.position,
    )


def _plan_summary(plan: StudyPlan) -> StudyPlanSummary:
    return StudyPlanSummary(
        id=plan.id,
        document_id=plan.document_id,
        title=plan.title,
        start_date=plan.start_date,
        end_date=plan.end_date,
        available_hours=plan.available_hours,
        daily_hours=plan.daily_hours,
        status=plan.status,
        summary=plan.summary or {},
        task_count=len(plan.tasks or []),
        completed_count=len([t for t in plan.tasks or [] if t.status == "completed"]),
        planned_minutes=sum(t.target_minutes for t in plan.tasks or []),
        completed_minutes=sum(
            t.target_minutes for t in plan.tasks or [] if t.status == "completed"
        ),
        created_at=plan.created_at,
        updated_at=plan.updated_at,
    )


def _plan_out(plan: StudyPlan) -> StudyPlanOut:
    return StudyPlanOut(
        **_plan_summary(plan).model_dump(),
        tasks=[_plan_task_out(t) for t in plan.tasks or []],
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
    session: AsyncSession, model: type, obj_id: uuid.UUID, teacher_id: uuid.UUID
):
    obj = await session.get(model, obj_id)
    if obj is None or obj.teacher_id != teacher_id:
        raise HTTPException(status_code=404, detail=f"{model.__name__} not found")
    return obj


# ---------------------------------------------------------------------------
# Study plans
# ---------------------------------------------------------------------------


async def create_study_plan(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: StudyPlanGenerateRequest,
) -> StudyPlanOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    if not leaves:
        raise HTTPException(status_code=422, detail="Scope contains no topics")

    total_days = (payload.end_date - payload.start_date).days + 1
    available_minutes = int(total_days * payload.daily_hours * 60)
    daily_minutes = int(payload.daily_hours * 60)

    specs, summary = _build_task_specs(leaves, available_minutes)
    assigned = _assign_tasks_to_days(specs, payload.start_date, payload.end_date, daily_minutes)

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
    for spec, scheduled_date, minutes in assigned:
        position += 1
        plan_tasks.append(
            StudyPlanTask(
                unit_number=spec.leaf.unit_number,
                unit_title=spec.leaf.unit_title,
                topic_title=spec.leaf.topic_title,
                subtopic_title=spec.leaf.subtopic_title,
                scheduled_date=scheduled_date,
                target_minutes=minutes,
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
    plan = await _load_plan(session, plan_id, teacher_id)
    task = next((item for item in plan.tasks if item.id == task_id), None)
    if task is None:
        raise HTTPException(status_code=404, detail="Study task not found")
    if payload.status is not None:
        task.status = payload.status
    if payload.scheduled_date is not None:
        if not plan.start_date <= payload.scheduled_date <= plan.end_date:
            raise HTTPException(
                status_code=422,
                detail="The new task date must fall inside the plan window.",
            )
        task.scheduled_date = payload.scheduled_date
    if payload.target_minutes is not None:
        task.target_minutes = payload.target_minutes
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
    return re.sub(r"[^a-zA-Z0-9_-]+", "-", raw).strip("-")[:120] or prefix


def _mind_map_nodes(leaves: Sequence[StudyLeaf]) -> list[MindMapNode]:
    grouped: dict[int, dict[str, list[StudyLeaf]]] = {}
    unit_titles: dict[int, str] = {}
    for leaf in leaves:
        grouped.setdefault(leaf.unit_number, {}).setdefault(
            leaf.topic_title, []
        ).append(leaf)
        unit_titles[leaf.unit_number] = leaf.unit_title
    nodes: list[MindMapNode] = []
    vertical = 40.0
    for unit_number in sorted(grouped):
        unit_node_id = _node_id("unit", str(unit_number))
        nodes.append(
            MindMapNode(
                id=unit_node_id,
                parentId=None,
                label=unit_titles[unit_number] or f"Unit {unit_number}",
                type="unit",
                unit_number=unit_number,
                position={"x": 40, "y": vertical},
            )
        )
        topics = grouped[unit_number]
        topic_start = vertical - max(0, (len(topics) - 1) * 45)
        for topic_index, (topic_title, topic_leaves) in enumerate(topics.items()):
            topic_node_id = _node_id("topic", str(unit_number), str(topic_index))
            topic_y = topic_start + topic_index * 150
            nodes.append(
                MindMapNode(
                    id=topic_node_id,
                    parentId=unit_node_id,
                    label=topic_title,
                    type="topic",
                    unit_number=unit_number,
                    topic_title=topic_title,
                    position={"x": 390, "y": topic_y},
                )
            )
            subtopic_titles = list(
                dict.fromkeys(
                    leaf.subtopic_title
                    for leaf in topic_leaves
                    if leaf.subtopic_title
                )
            )
            if not subtopic_titles:
                subtopic_titles = list(topic_leaves[0].topic_subtopics)
            for sub_index, subtopic in enumerate(subtopic_titles[:10]):
                nodes.append(
                    MindMapNode(
                        id=_node_id(
                            "subtopic", str(unit_number), str(topic_index), str(sub_index)
                        ),
                        parentId=topic_node_id,
                        label=subtopic,
                        type="subtopic",
                        unit_number=unit_number,
                        topic_title=topic_title,
                        position={"x": 740, "y": topic_y - 60 + sub_index * 34},
                    )
                )
        vertical += max(220.0, len(topics) * 150 + 80)
    return nodes


def _convert_ai_mindmap_to_nodes(
    draft: MindMapAIDraft, leaves: Sequence[StudyLeaf]
) -> list[MindMapNode]:
    """Convert AI mind map draft to MindMapNode list with positions."""
    nodes: list[MindMapNode] = []
    node_id_counter = 0

    def next_id(prefix: str) -> str:
        nonlocal node_id_counter
        node_id_counter += 1
        return f"{prefix}-{node_id_counter}"

    # Central topic node
    central_id = next_id("central")
    nodes.append(
        MindMapNode(
            id=central_id,
            parentId=None,
            label=draft.central_topic,
            type="unit",
            position={"x": 400, "y": 80},
        )
    )

    # Main concepts
    for idx, concept in enumerate(draft.main_concepts):
        concept_id = next_id("concept")
        nodes.append(
            MindMapNode(
                id=concept_id,
                parentId=central_id,
                label=concept.get("label", f"Concept {idx + 1}"),
                type="topic",
                position={"x": 200 + (idx % 3) * 250, "y": 220 + (idx // 3) * 180},
            )
        )
        for sub_idx, detail in enumerate(concept.get("details", [])[:5]):
            nodes.append(
                MindMapNode(
                    id=next_id("detail"),
                    parentId=concept_id,
                    label=detail.get("label", f"Detail {sub_idx + 1}"),
                    type="subtopic",
                    position={
                        "x": 200 + (idx % 3) * 250 + (sub_idx % 2) * 120,
                        "y": 220 + (idx // 3) * 180 + 40 + (sub_idx // 2) * 40,
                    },
                )
            )
    return nodes


async def create_mind_map(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: MindMapGenerateRequest,
) -> MindMapOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    if not leaves:
        raise HTTPException(status_code=422, detail="Scope contains no topics")

    # Deterministic nodes
    nodes = _mind_map_nodes(leaves)
    generation_source = "study-engine"

    # Try AI enhancement
    try:
        context = study_ai.select_context(
            "\n\n".join(leaf.unit_content for leaf in leaves[:4])[:12000]
        )
        prompt = study_ai.MIND_MAP_PROMPT.format(
            central_topic=document.title or "Syllabus",
            syllabus_context=context,
            map_type=payload.map_type,
            detail_level=payload.detail_level,
        )
        draft = await study_ai.generate_structured(
            MindMapAIDraft, prompt, system=study_ai.STUDY_SYSTEM_PROMPT
        )
        if draft and draft.main_concepts:
            nodes = _convert_ai_mindmap_to_nodes(draft, leaves)
            generation_source = "ai-assisted"
    except Exception as e:
        logger.warning(f"AI mind map generation failed, using deterministic: {e}")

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
    session: AsyncSession, mind_map_id: uuid.UUID, teacher_id: uuid.UUID
) -> MindMapOut:
    mind_map = await _load_owned(session, MindMap, mind_map_id, teacher_id)
    return _mind_map_out(mind_map)


async def update_mind_map(
    session: AsyncSession,
    mind_map_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: MindMapUpdateRequest,
) -> MindMapOut:
    mind_map = await _load_owned(session, MindMap, mind_map_id, teacher_id)
    if "title" in payload.model_fields_set and payload.title:
        mind_map.title = payload.title.strip()
    if "nodes" in payload.model_fields_set and payload.nodes:
        # Validate unique node IDs
        node_ids = [node.id for node in payload.nodes]
        if len(node_ids) != len(set(node_ids)):
            raise HTTPException(status_code=422, detail="Duplicate node IDs are not allowed")
        mind_map.nodes = [node.model_dump(mode="json") for node in payload.nodes]
    await session.commit()
    await session.refresh(mind_map)
    return _mind_map_out(mind_map)


async def delete_mind_map(
    session: AsyncSession, mind_map_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    mind_map = await _load_owned(session, MindMap, mind_map_id, teacher_id)
    await session.delete(mind_map)
    await session.commit()


# ---------------------------------------------------------------------------
# Time allocations
# ---------------------------------------------------------------------------


def _allocation_items(
    leaves: Sequence[StudyLeaf], total_minutes: int
) -> list[TimeAllocationItem]:
    """Create allocation items from study leaves."""
    items: list[TimeAllocationItem] = []
    unit_groups: dict[int, list[StudyLeaf]] = {}
    for leaf in leaves:
        unit_groups.setdefault(leaf.unit_number, []).append(leaf)

    for unit_number, unit_leaves in sorted(unit_groups.items()):
        topic_groups: dict[str, list[StudyLeaf]] = {}
        for leaf in unit_leaves:
            topic_groups.setdefault(leaf.topic_title, []).append(leaf)

        unit_minutes = total_minutes // len(unit_groups) if unit_groups else total_minutes
        topic_count = len(topic_groups)
        topic_minutes = unit_minutes // topic_count if topic_count else unit_minutes

        for topic_title, topic_leaves in topic_groups.items():
            subtopic_titles = list(
                dict.fromkeys(
                    leaf.subtopic_title
                    for leaf in topic_leaves
                    if leaf.subtopic_title
                )
            )
            if not subtopic_titles:
                subtopic_titles = list(topic_leaves[0].topic_subtopics)
            for subtopic in subtopic_titles:
                items.append(
                    TimeAllocationItem(
                        id=f"alloc-{uuid.uuid4().hex[:8]}",
                        unit_number=unit_number,
                        unit_title=topic_leaves[0].unit_title,
                        topic_title=topic_title,
                        subtopic_title=subtopic,
                        minutes=max(5, topic_minutes // max(1, len(subtopic_titles))),
                        category="study",
                        priority="Medium",
                        rationale=f"Allocated time for {subtopic} under {topic_title}",
                    )
                )
    return items


def _time_allocation_out(alloc: StudyTimeAllocation) -> TimeAllocationOut:
    allocated = sum(item.get("minutes", 0) for item in alloc.allocations or [])
    return TimeAllocationOut(
        id=alloc.id,
        document_id=alloc.document_id,
        title=alloc.title,
        total_minutes=alloc.total_minutes,
        days=alloc.days,
        start_date=alloc.start_date,
        allocations=[
            TimeAllocationItem.model_validate(item) for item in alloc.allocations or []
        ],
        allocated_minutes=allocated,
        remaining_minutes=max(0, alloc.total_minutes - allocated),
        warnings=[],
        created_at=alloc.created_at,
        updated_at=alloc.updated_at,
    )


async def create_time_allocation(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: TimeAllocationGenerateRequest,
) -> TimeAllocationOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    if not leaves:
        raise HTTPException(status_code=422, detail="Scope contains no topics")

    total_minutes = int(payload.total_hours * 60)
    items = _allocation_items(leaves, total_minutes)

    alloc = StudyTimeAllocation(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip(),
        total_minutes=total_minutes,
        days=payload.days,
        start_date=payload.start_date,
        allocations=[item.model_dump() for item in items],
    )
    session.add(alloc)
    await session.commit()
    await session.refresh(alloc)
    return _time_allocation_out(alloc)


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
    session: AsyncSession, alloc_id: uuid.UUID, teacher_id: uuid.UUID
) -> TimeAllocationOut:
    alloc = await _load_owned(session, StudyTimeAllocation, alloc_id, teacher_id)
    return _time_allocation_out(alloc)


async def update_time_allocation(
    session: AsyncSession,
    alloc_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: TimeAllocationUpdateRequest,
) -> TimeAllocationOut:
    alloc = await _load_owned(session, StudyTimeAllocation, alloc_id, teacher_id)
    if "title" in payload.model_fields_set and payload.title:
        alloc.title = payload.title.strip()
    if "allocations" in payload.model_fields_set and payload.allocations:
        new_allocated = sum(item.minutes for item in payload.allocations)
        if new_allocated > alloc.total_minutes and not payload.allow_overage:
            raise HTTPException(
                status_code=422,
                detail=f"Allocated minutes ({new_allocated}) exceed total minutes ({alloc.total_minutes}). Set allow_overage=true to permit this.",
            )
        alloc.allocations = [item.model_dump() for item in payload.allocations]
    await session.commit()
    await session.refresh(alloc)
    return _time_allocation_out(alloc)


async def delete_time_allocation(
    session: AsyncSession, alloc_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    alloc = await _load_owned(session, StudyTimeAllocation, alloc_id, teacher_id)
    await session.delete(alloc)
    await session.commit()


# ---------------------------------------------------------------------------
# Schedules
# ---------------------------------------------------------------------------


def _parse_clock(value: str) -> time:
    hour, minute = map(int, value.split(":"))
    return time(hour, minute)


def _clock(value: time | str) -> str:
    if isinstance(value, str):
        return value
    return value.strftime("%H:%M")


def _schedule_out(schedule: StudySchedule) -> ScheduleOut:
    return ScheduleOut(
        id=schedule.id,
        document_id=schedule.document_id,
        plan_id=schedule.plan_id,
        title=schedule.title,
        start_date=schedule.start_date,
        days=schedule.days,
        daily_start=_clock(schedule.daily_start),
        daily_end=_clock(schedule.daily_end),
        break_minutes=schedule.break_minutes,
        sessions=[
            ScheduleSession.model_validate(s) for s in schedule.sessions or []
        ],
        created_at=schedule.created_at,
        updated_at=schedule.updated_at,
    )


async def create_schedule(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: ScheduleGenerateRequest,
) -> ScheduleOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    if payload.plan_id is not None:
        plan = await _load_plan(session, payload.plan_id, teacher_id)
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
            if chunk < 5:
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
    session: AsyncSession, schedule_id: uuid.UUID, teacher_id: uuid.UUID
) -> ScheduleOut:
    schedule = await _load_owned(session, StudySchedule, schedule_id, teacher_id)
    return _schedule_out(schedule)


async def update_schedule(
    session: AsyncSession,
    schedule_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: ScheduleUpdateRequest,
) -> ScheduleOut:
    schedule = await _load_owned(session, StudySchedule, schedule_id, teacher_id)
    if "title" in payload.model_fields_set and payload.title:
        schedule.title = payload.title.strip()
    if "daily_start" in payload.model_fields_set and payload.daily_start:
        schedule.daily_start = _parse_clock(payload.daily_start)
    if "daily_end" in payload.model_fields_set and payload.daily_end:
        schedule.daily_end = _parse_clock(payload.daily_end)
    if "sessions" in payload.model_fields_set and payload.sessions:
        schedule.sessions = [s.model_dump() for s in payload.sessions]
    await session.commit()
    await session.refresh(schedule)
    return _schedule_out(schedule)


async def update_schedule_session(
    session: AsyncSession,
    schedule_id: uuid.UUID,
    session_id: str,
    teacher_id: uuid.UUID,
    payload: ScheduleSessionUpdate,
) -> ScheduleOut:
    schedule = await _load_owned(session, StudySchedule, schedule_id, teacher_id)
    sess = next((s for s in schedule.sessions or [] if s["id"] == session_id), None)
    if sess is None:
        raise HTTPException(status_code=404, detail="Session not found")
    if payload.completed is not None:
        sess["completed"] = payload.completed
    if payload.session_date is not None:
        sess["date"] = payload.session_date.isoformat()
    if payload.start_time is not None:
        sess["start_time"] = payload.start_time
    if payload.end_time is not None:
        sess["end_time"] = payload.end_time
    if "notes" in payload.model_fields_set:
        sess["notes"] = payload.notes
    # Mark the sessions field as modified for SQLAlchemy
    flag_modified(schedule, "sessions")
    await session.commit()
    await session.refresh(schedule)
    return _schedule_out(schedule)


async def delete_schedule(
    session: AsyncSession, schedule_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    schedule = await _load_owned(session, StudySchedule, schedule_id, teacher_id)
    await session.delete(schedule)
    await session.commit()


# ---------------------------------------------------------------------------
# Revision plans
# ---------------------------------------------------------------------------


def _revision_out(plan: RevisionPlan) -> RevisionPlanOut:
    items = [RevisionItem.model_validate(i) for i in plan.items or []]
    return RevisionPlanOut(
        id=plan.id,
        document_id=plan.document_id,
        title=plan.title,
        start_date=plan.start_date,
        end_date=plan.end_date,
        items=items,
        completed_count=len([i for i in items if i.completed]),
        total_count=len(items),
        created_at=plan.created_at,
        updated_at=plan.updated_at,
    )


async def create_revision_plan(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: RevisionGenerateRequest,
) -> RevisionPlanOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    if not leaves:
        raise HTTPException(status_code=422, detail="Scope contains no topics")

    total_days = (payload.end_date - payload.start_date).days + 1
    items: list[RevisionItem] = []
    leaf_list = list(leaves)
    for day_offset in range(total_days):
        day = payload.start_date + timedelta(days=day_offset)
        leaf = leaf_list[day_offset % len(leaf_list)]
        kind = "review" if day_offset % 3 == 0 else ("practice" if day_offset % 3 == 1 else "recall")
        items.append(
            RevisionItem(
                id=f"rev-{uuid.uuid4().hex[:8]}",
                unit_number=leaf.unit_number,
                unit_title=leaf.unit_title,
                topic_title=leaf.topic_title,
                subtopic_title=leaf.subtopic_title,
                revision_date=day,
                kind=kind,
            )
        )

    plan = RevisionPlan(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip(),
        start_date=payload.start_date,
        end_date=payload.end_date,
        items=[item.model_dump(mode="json") for item in items],
    )
    session.add(plan)
    await session.commit()
    await session.refresh(plan)
    return _revision_out(plan)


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
    session: AsyncSession, plan_id: uuid.UUID, teacher_id: uuid.UUID
) -> RevisionPlanOut:
    plan = await _load_owned(session, RevisionPlan, plan_id, teacher_id)
    return _revision_out(plan)


async def update_revision_item(
    session: AsyncSession,
    plan_id: uuid.UUID,
    item_id: str,
    teacher_id: uuid.UUID,
    payload: RevisionItemUpdate,
) -> RevisionPlanOut:
    plan = await _load_owned(session, RevisionPlan, plan_id, teacher_id)
    item = next((i for i in plan.items or [] if i["id"] == item_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail="Revision item not found")
    if payload.completed is not None:
        item["completed"] = payload.completed
    if payload.revision_date is not None:
        if not plan.start_date <= payload.revision_date <= plan.end_date:
            raise HTTPException(
                status_code=422,
                detail="The new revision date must fall inside the plan window.",
            )
        item["revision_date"] = payload.revision_date.isoformat()
    if "notes" in payload.model_fields_set:
        item["notes"] = payload.notes
    # Mark the items field as modified for SQLAlchemy
    flag_modified(plan, "items")
    await session.commit()
    await session.refresh(plan)
    return _revision_out(plan)


async def delete_revision_plan(
    session: AsyncSession, plan_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    plan = await _load_owned(session, RevisionPlan, plan_id, teacher_id)
    await session.delete(plan)
    await session.commit()


# ---------------------------------------------------------------------------
# Study notes
# ---------------------------------------------------------------------------


def _clean_source_text(text: str) -> str:
    text = re.sub(r"\s+", " ", text)
    text = re.sub(r"[^\w\s.,;:!?()\-]", "", text)
    return text.strip()


def _sentences(text: str, max_sentences: int = 8) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+", text)
    return [p.strip() for p in parts if p.strip()][:max_sentences]


def _source_excerpt(text: str, max_chars: int = 2000) -> str:
    cleaned = _clean_source_text(text)
    if len(cleaned) <= max_chars:
        return cleaned
    return cleaned[:max_chars].rsplit(" ", 1)[0] + "…"


def _note_out(note: StudyNote) -> StudyNoteOut:
    return StudyNoteOut(
        id=note.id,
        document_id=note.document_id,
        title=note.title,
        unit_number=note.unit_number,
        unit_title=note.unit_title,
        topic_title=note.topic_title,
        sections=[NoteSection.model_validate(s) for s in note.sections or []],
        source_excerpt=note.source_excerpt,
        generation_source=note.generation_source,
        created_at=note.created_at,
        updated_at=note.updated_at,
    )


def _deterministic_note_sections(
    leaf: StudyLeaf, unit_title: str | None
) -> list[NoteSection]:
    sections: list[NoteSection] = []
    overview = leaf.unit_content[:500] if leaf.unit_content else ""
    if overview:
        sections.append(
            NoteSection(
                heading=f"Overview of {leaf.topic_title}",
                points=_sentences(overview),
                origin="source",
            )
        )
    if leaf.topic_subtopics:
        sections.append(
            NoteSection(
                heading="Key Subtopics",
                points=list(leaf.topic_subtopics)[:10],
                origin="source",
            )
        )
    if leaf.unit_content:
        remaining = leaf.unit_content[500:1500]
        if remaining:
            sections.append(
                NoteSection(
                    heading="Detailed Notes",
                    points=_sentences(remaining),
                    origin="source",
                )
            )
    if not sections:
        sections.append(
            NoteSection(
                heading=leaf.topic_title,
                points=["No content extracted for this topic."],
                origin="generated",
            )
        )
    return sections


async def create_note(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: NoteGenerateRequest,
) -> StudyNoteOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    unit = next(
        (u for u in document.units or [] if u.unit_number == payload.unit_number), None
    )
    if unit is None:
        raise HTTPException(status_code=404, detail="Unit not found")
    topics = _topic_rows(unit)
    topic = next(
        (t for t in topics if t["title"] == payload.topic_title), None
    )
    leaf = StudyLeaf(
        unit_number=unit.unit_number,
        unit_title=unit.title or f"Unit {unit.unit_number}",
        topic_title=payload.topic_title,
        subtopic_title=None,
        unit_content=unit.content,
        topic_subtopics=topic["subtopics"] if topic else (),
    )

    sections = _deterministic_note_sections(leaf, unit.title)
    generation_source = "study-engine"
    source_excerpt = _source_excerpt(unit.content)

    try:
        context = study_ai.select_context(unit.content[:12000])
        prompt = study_ai.NOTE_PROMPT.format(
            topic_title=payload.topic_title,
            unit_title=unit.title or f"Unit {unit.unit_number}",
            syllabus_context=context,
        )
        draft = await study_ai.generate_structured(
            StudyNoteAIDraft, prompt, system=study_ai.STUDY_SYSTEM_PROMPT
        )
        if draft and draft.sections:
            sections = [NoteSection.model_validate(s) for s in draft.sections]
            generation_source = "ai-assisted"
    except Exception as e:
        logger.warning(f"AI note generation failed, using deterministic: {e}")

    note = StudyNote(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip() if payload.title else leaf.topic_title,
        unit_number=leaf.unit_number,
        unit_title=leaf.unit_title,
        topic_title=leaf.topic_title,
        sections=[s.model_dump() for s in sections],
        source_excerpt=source_excerpt,
        generation_source=generation_source,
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
    note = await _load_owned(session, StudyNote, note_id, teacher_id)
    return _note_out(note)


async def update_note(
    session: AsyncSession,
    note_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: StudyNoteUpdateRequest,
) -> StudyNoteOut:
    note = await _load_owned(session, StudyNote, note_id, teacher_id)
    if "title" in payload.model_fields_set and payload.title:
        note.title = payload.title.strip()
    if "sections" in payload.model_fields_set and payload.sections:
        note.sections = [s.model_dump() for s in payload.sections]
    if "source_excerpt" in payload.model_fields_set and payload.source_excerpt:
        note.source_excerpt = payload.source_excerpt
    await session.commit()
    await session.refresh(note)
    return _note_out(note)


async def delete_note(
    session: AsyncSession, note_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    note = await _load_owned(session, StudyNote, note_id, teacher_id)
    await session.delete(note)
    await session.commit()


# ---------------------------------------------------------------------------
# Flashcards
# ---------------------------------------------------------------------------


def _sm2_update(
    ease: float, interval: int, repetitions: int, rating: str
) -> tuple[float, int, int, date | None]:
    """Update SM-2 spaced repetition parameters."""
    if rating == "Again":
        return max(1.3, ease - 0.2), 0, 0, date.today()
    if rating == "Hard":
        new_interval = max(1, interval * 1.2)
        return max(1.3, ease - 0.15), int(new_interval), repetitions + 1, date.today() + timedelta(days=int(new_interval))
    if rating == "Good":
        if repetitions == 0:
            new_interval = 1
        elif repetitions == 1:
            new_interval = 6
        else:
            new_interval = int(interval * ease)
        return ease, new_interval, repetitions + 1, date.today() + timedelta(days=new_interval)
    if rating == "Easy":
        if repetitions == 0:
            new_interval = 1
        elif repetitions == 1:
            new_interval = 6
        else:
            new_interval = int(interval * ease * 1.3)
        return ease + 0.15, new_interval, repetitions + 1, date.today() + timedelta(days=new_interval)
    return ease, interval, repetitions, None


def _compute_learning_progress(cards: list[Flashcard]) -> dict:
    today = date.today()
    due = overdue = learned = learning = 0
    correct = total = 0
    next_review: date | None = None
    for card in cards:
        if card.due_date:
            if card.due_date < today:
                overdue += 1
            elif card.due_date == today:
                due += 1
            if next_review is None or card.due_date < next_review:
                next_review = card.due_date
        if card.known:
            learned += 1
        elif card.reviews_count > 0:
            learning += 1
        total += 1
        correct += card.reviews_count - card.lapses
    accuracy = (correct / total * 100) if total else 0.0
    return {
        "due_count": due,
        "overdue_count": overdue,
        "learned_count": learned,
        "learning_count": learning,
        "review_accuracy": round(accuracy, 1),
        "next_review_date": next_review,
    }


def _flashcard_out(deck: FlashcardDeck) -> FlashcardDeckOut:
    cards = [Flashcard.model_validate(c) for c in deck.cards or []]
    progress = _compute_learning_progress(cards)
    return FlashcardDeckOut(
        id=deck.id,
        document_id=deck.document_id,
        title=deck.title,
        cards=cards,
        known_count=len([c for c in cards if c.known]),
        total_count=len(cards),
        generation_source=deck.generation_source,
        created_at=deck.created_at,
        updated_at=deck.updated_at,
        **progress,
    )


def _deterministic_flashcards(
    leaves: Sequence[StudyLeaf], count: int
) -> list[Flashcard]:
    cards: list[Flashcard] = []
    leaf_list = list(leaves)
    for index in range(count):
        leaf = leaf_list[index % len(leaf_list)]
        if leaf.topic_subtopics:
            front = f"What are the key subtopics of “{leaf.topic_title}” (Unit {leaf.unit_number})?"
            back = "; ".join(leaf.topic_subtopics[:5])
        else:
            front = f"Summarize the topic “{leaf.topic_title}” from Unit {leaf.unit_number}."
            back = leaf.unit_content[:500] if leaf.unit_content else "No content available."
        cards.append(
            Flashcard(
                id=f"fc-{uuid.uuid4().hex[:8]}",
                front=front,
                back=back,
                source=f"Unit {leaf.unit_number}: {leaf.topic_title}",
            )
        )
    return cards


async def create_flashcards(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: FlashcardGenerateRequest,
) -> FlashcardDeckOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    if not leaves:
        raise HTTPException(status_code=422, detail="Scope contains no topics")

    cards = _deterministic_flashcards(leaves, payload.card_count)
    generation_source = "study-engine"

    try:
        context = study_ai.select_context(
            "\n\n".join(leaf.unit_content for leaf in leaves[:4])[:12000]
        )
        prompt = study_ai.FLASHCARD_PROMPT.format(
            syllabus_context=context,
            card_count=payload.card_count,
            difficulty=payload.difficulty,
            card_type=payload.card_type,
        )
        draft = await study_ai.generate_structured(
            FlashcardAIDraft, prompt, system=study_ai.STUDY_SYSTEM_PROMPT
        )
        if draft and draft.cards:
            cards = [
                Flashcard(
                    id=f"fc-{uuid.uuid4().hex[:8]}",
                    front=c.get("front", ""),
                    back=c.get("back", ""),
                    source=c.get("source", ""),
                )
                for c in draft.cards
            ]
            generation_source = "ai-assisted"
    except Exception as e:
        logger.warning(f"AI flashcard generation failed, using deterministic: {e}")

    deck = FlashcardDeck(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip(),
        cards=[c.model_dump() for c in cards],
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
    deck = await _load_owned(session, FlashcardDeck, deck_id, teacher_id)
    return _flashcard_out(deck)


async def update_flashcards(
    session: AsyncSession,
    deck_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: FlashcardDeckUpdateRequest,
) -> FlashcardDeckOut:
    deck = await _load_owned(session, FlashcardDeck, deck_id, teacher_id)
    if "title" in payload.model_fields_set and payload.title:
        deck.title = payload.title.strip()
    if "cards" in payload.model_fields_set and payload.cards:
        deck.cards = [c.model_dump(mode="json") for c in payload.cards]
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
    deck = await _load_owned(session, FlashcardDeck, deck_id, teacher_id)
    card = next((c for c in deck.cards or [] if c["id"] == card_id), None)
    if card is None:
        raise HTTPException(status_code=404, detail="Flashcard not found")

    rating = payload.get_rating()
    ease, interval, reps, due = _sm2_update(
        card.get("ease_factor", 2.5),
        card.get("interval", 0),
        card.get("reviews_count", 0),
        rating,
    )
    card["ease_factor"] = ease
    card["interval"] = interval
    card["reviews_count"] = reps
    card["due_date"] = due.isoformat() if due else None
    card["last_reviewed_at"] = datetime.now(timezone.utc).isoformat()
    if rating in ("Good", "Easy"):
        card["known"] = True
    elif rating == "Again":
        card["lapses"] = card.get("lapses", 0) + 1
        card["known"] = False

    # Ensure datetime objects are converted to ISO format strings for JSONB
    for c in deck.cards or []:
        if isinstance(c.get("last_reviewed_at"), datetime):
            c["last_reviewed_at"] = c["last_reviewed_at"].isoformat()
        if isinstance(c.get("due_date"), date) and not isinstance(c.get("due_date"), str):
            c["due_date"] = c["due_date"].isoformat()

    # Mark the cards field as modified for SQLAlchemy
    flag_modified(deck, "cards")
    await session.commit()
    await session.refresh(deck)
    return _flashcard_out(deck)


async def delete_flashcards(
    session: AsyncSession, deck_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    deck = await _load_owned(session, FlashcardDeck, deck_id, teacher_id)
    await session.delete(deck)
    await session.commit()


# ---------------------------------------------------------------------------
# Quiz question type definitions (NEW - for multiple question types)
# ---------------------------------------------------------------------------


def _build_quiz_options(
    correct: str, candidates: list[str], seed: int
) -> tuple[list[str], str]:
    """Build MCQ options with correct answer and distractors."""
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


def _build_true_false_options(correct: bool) -> tuple[list[str], str]:
    """Build True/False options."""
    options = ["True", "False"]
    correct_option = "A" if correct else "B"
    return options, correct_option


def _build_fill_blank_answer(correct: str, accepted: list[str]) -> dict:
    """Build fill-in-the-blank answer structure."""
    accepted = [correct] + [a for a in accepted if a.lower() != correct.lower()]
    return {
        "correct_answer": correct,
        "accepted_answers": accepted[:5],  # Limit to 5 alternatives
    }


def _normalize_answer(text: str) -> str:
    """Normalize answer for comparison."""
    return re.sub(r"\s+", " ", text.strip().lower())


def _build_deterministic_mcq(
    document, leaves: Sequence, count: int
) -> list[dict]:
    """Generate deterministic MCQ questions."""
    
    all_topics: list[tuple[int, str]] = []
    all_subtopics: list[str] = []
    for unit in _ordered_units(document):
        for topic in _topic_rows(unit):
            all_topics.append((unit.unit_number, topic["title"]))
            all_subtopics.extend(topic["subtopics"])
    
    questions: list[dict] = []
    for index in range(count):
        leaf = leaves[index % len(leaves)]
        if leaf.topic_subtopics and len(all_subtopics) >= 4:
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
        else:
            correct = leaf.topic_title
            candidates = [
                title for _, title in all_topics if title != correct
            ]
            text = (
                f"Which of these is a listed topic in Unit {leaf.unit_number}?"
            )
            explanation = (
                f"“{correct}” is a topic extracted from Unit {leaf.unit_number} "
                f"({leaf.unit_title})."
            )
        options, correct_option = _build_quiz_options(correct, candidates, index)
        questions.append({
            "type": "mcq",
            "text": text,
            "options": options,
            "correct_option": correct_option,
            "explanation": explanation,
            "unit_number": leaf.unit_number,
            "topic_title": leaf.topic_title,
            "difficulty": "medium",
        })
    return questions


def _build_deterministic_true_false(
    document, leaves: Sequence, count: int
) -> list[dict]:
    """Generate deterministic True/False questions."""
    
    all_topics: list[tuple[int, str]] = []
    all_subtopics: list[str] = []
    for unit in _ordered_units(document):
        for topic in _topic_rows(unit):
            all_topics.append((unit.unit_number, topic["title"]))
            all_subtopics.extend(topic["subtopics"])
    
    questions: list[dict] = []
    for index in range(count):
        leaf = leaves[index % len(leaves)]
        if leaf.topic_subtopics:
            correct = True
            subtopic = leaf.topic_subtopics[index % len(leaf.topic_subtopics)]
            text = f"“{subtopic}” is a subtopic of “{leaf.topic_title}” in Unit {leaf.unit_number}."
            explanation = (
                f"“{subtopic}” is listed as a subtopic under “{leaf.topic_title}” "
                f"in Unit {leaf.unit_number} of the syllabus."
            )
        else:
            correct = index % 2 == 0
            if correct:
                text = f"Unit {leaf.unit_number} covers the topic “{leaf.topic_title}.”"
                explanation = (
                    f"“{leaf.topic_title}” is indeed a topic in Unit {leaf.unit_number}."
                )
            else:
                other_topics = [t for _, t in all_topics if t != leaf.topic_title]
                other = other_topics[index % len(other_topics)] if other_topics else "Memory Management"
                text = f"Unit {leaf.unit_number} covers the topic “{other}.”"
                explanation = (
                    f"“{other}” is not a topic in Unit {leaf.unit_number}; "
                    f"the correct topic is “{leaf.topic_title}.”"
                )
        options, correct_option = _build_true_false_options(correct)
        questions.append({
            "type": "true_false",
            "text": text,
            "options": options,
            "correct_option": correct_option,
            "explanation": explanation,
            "unit_number": leaf.unit_number,
            "topic_title": leaf.topic_title,
            "difficulty": "medium",
        })
    return questions


def _build_deterministic_fill_blank(
    document, leaves: Sequence, count: int
) -> list[dict]:
    """Generate deterministic Fill in the Blank questions."""
    
    questions: list[dict] = []
    for index in range(count):
        leaf = leaves[index % len(leaves)]
        if leaf.topic_subtopics:
            # Create a fill-in-the-blank from subtopics
            correct = leaf.topic_subtopics[index % len(leaf.topic_subtopics)]
            text = f"One of the subtopics under “{leaf.topic_title}” in Unit {leaf.unit_number} is _____."
            accepted = list(leaf.topic_subtopics)
        else:
            # Create a fill-in-the-blank from topic title
            correct = leaf.topic_title
            text = f"The topic “_____” is covered in Unit {leaf.unit_number} ({leaf.unit_title})."
            accepted = [leaf.topic_title]
        
        questions.append({
            "type": "fill_blank",
            "text": text,
            "options": [],
            "correct_option": correct,
            "accepted_answers": accepted[:5],
            "explanation": f"“{correct}” is part of the extracted syllabus for Unit {leaf.unit_number}.",
            "unit_number": leaf.unit_number,
            "topic_title": leaf.topic_title,
            "difficulty": "medium",
        })
    return questions


def _get_difficulty_guidance(difficulty: str) -> str:
    """Get difficulty guidance for AI prompts."""
    if difficulty == "easy":
        return "Generate straightforward questions testing basic recall and understanding."
    elif difficulty == "medium":
        return "Generate questions requiring application of concepts and analysis."
    elif difficulty == "hard":
        return "Generate challenging questions requiring synthesis, evaluation, and complex problem-solving."
    return "Generate a balanced mix of easy, medium, and hard questions."


def _get_quiz_mode_guidance(quiz_mode: str) -> str:
    """Get quiz mode guidance for AI prompts."""
    if quiz_mode == "Practice Mode":
        return "Focus on learning reinforcement. Include helpful explanations."
    return "Focus on assessment. Questions should be rigorous and test deep understanding."


def _build_deterministic_mixed(
    document, leaves: Sequence, count: int
) -> list[dict]:
    """Generate deterministic mixed question types."""
    questions: list[dict] = []
    per_type = count // 3
    remainder = count % 3
    
    mcq_count = per_type + (1 if remainder > 0 else 0)
    tf_count = per_type + (1 if remainder > 1 else 0)
    fill_count = per_type
    
    if mcq_count > 0:
        questions.extend(_build_deterministic_mcq(document, leaves, mcq_count))
    if tf_count > 0:
        questions.extend(_build_deterministic_true_false(document, leaves, tf_count))
    if fill_count > 0:
        questions.extend(_build_deterministic_fill_blank(document, leaves, fill_count))
    
    return questions[:count]


def _deterministic_quiz(
    document, leaves: Sequence, count: int, question_type: str
) -> list[dict]:
    """Generate deterministic quiz based on question type."""
    if question_type == "mcq":
        return _build_deterministic_mcq(document, leaves, count)
    elif question_type == "true_false":
        return _build_deterministic_true_false(document, leaves, count)
    elif question_type == "fill_blank":
        return _build_deterministic_fill_blank(document, leaves, count)
    elif question_type == "mixed":
        return _build_deterministic_mixed(document, leaves, count)
    else:
        return _build_deterministic_mcq(document, leaves, count)


async def _generate_ai_questions(
    leaves: Sequence[StudyLeaf], payload: QuizGenerateRequest, context: str
) -> list[dict] | None:
    """Generate AI questions based on question type."""
    if payload.question_type == "mcq":
        return await _generate_ai_mcq(leaves, payload, context)
    elif payload.question_type == "true_false":
        return await _generate_ai_true_false(leaves, payload, context)
    elif payload.question_type == "fill_blank":
        return await _generate_ai_fill_blank(leaves, payload, context)
    elif payload.question_type == "mixed":
        return await _generate_ai_mixed(leaves, payload, context)
    return None


async def _generate_ai_mcq(
    leaves: Sequence[StudyLeaf], payload: QuizGenerateRequest, context: str
) -> list[dict] | None:
    """Generate AI MCQ questions."""
    try:
        difficulty_guidance = _get_difficulty_guidance(payload.difficulty)
        quiz_mode_guidance = _get_quiz_mode_guidance(payload.quiz_mode)
        prompt = study_ai.QUIZ_PROMPT.format(
            question_count=payload.question_count,
            question_type="Multiple Choice Questions (4 options each)",
            difficulty_guidance=difficulty_guidance,
            quiz_mode_guidance=quiz_mode_guidance,
            syllabus_context=context,
        )
        draft = await study_ai.generate_structured(
            MCQAIDraft, prompt, system=study_ai.STUDY_SYSTEM_PROMPT
        )
        if draft and draft.questions:
            return draft.questions
    except Exception as e:
        logger.warning(f"AI MCQ generation failed: {e}")
    return None


async def _generate_ai_true_false(
    leaves: Sequence[StudyLeaf], payload: QuizGenerateRequest, context: str
) -> list[dict] | None:
    """Generate AI True/False questions."""
    try:
        difficulty_guidance = _get_difficulty_guidance(payload.difficulty)
        quiz_mode_guidance = _get_quiz_mode_guidance(payload.quiz_mode)
        prompt = study_ai.QUIZ_PROMPT.format(
            question_count=payload.question_count,
            question_type="True or False Questions (2 options: True/False)",
            difficulty_guidance=difficulty_guidance,
            quiz_mode_guidance=quiz_mode_guidance,
            syllabus_context=context,
        )
        draft = await study_ai.generate_structured(
            TrueFalseAIDraft, prompt, system=study_ai.STUDY_SYSTEM_PROMPT
        )
        if draft and draft.questions:
            return draft.questions
    except Exception as e:
        logger.warning(f"AI True/False generation failed: {e}")
    return None


async def _generate_ai_fill_blank(
    leaves: Sequence[StudyLeaf], payload: QuizGenerateRequest, context: str
) -> list[dict] | None:
    """Generate AI Fill in the Blank questions."""
    try:
        difficulty_guidance = _get_difficulty_guidance(payload.difficulty)
        quiz_mode_guidance = _get_quiz_mode_guidance(payload.quiz_mode)
        prompt = study_ai.QUIZ_PROMPT.format(
            question_count=payload.question_count,
            question_type="Fill in the Blank Questions (text input with accepted answers)",
            difficulty_guidance=difficulty_guidance,
            quiz_mode_guidance=quiz_mode_guidance,
            syllabus_context=context,
        )
        draft = await study_ai.generate_structured(
            FillBlankAIDraft, prompt, system=study_ai.STUDY_SYSTEM_PROMPT
        )
        if draft and draft.questions:
            return draft.questions
    except Exception as e:
        logger.warning(f"AI Fill in the Blank generation failed: {e}")
    return None


async def _generate_ai_mixed(
    leaves: Sequence[StudyLeaf], payload: QuizGenerateRequest, context: str
) -> list[dict] | None:
    """Generate AI mixed question types."""
    try:
        difficulty_guidance = _get_difficulty_guidance(payload.difficulty)
        quiz_mode_guidance = _get_quiz_mode_guidance(payload.quiz_mode)
        prompt = study_ai.QUIZ_PROMPT.format(
            question_count=payload.question_count,
            question_type="Mixed: Multiple Choice, True/False, and Fill in the Blank",
            difficulty_guidance=difficulty_guidance,
            quiz_mode_guidance=quiz_mode_guidance,
            syllabus_context=context,
        )
        draft = await study_ai.generate_structured(
            QuizEnhancedAIDraft, prompt, system=study_ai.STUDY_SYSTEM_PROMPT
        )
        if draft and draft.questions:
            return draft.questions
    except Exception as e:
        logger.warning(f"AI Mixed generation failed: {e}")
    return None


def _quiz_out(row: PracticeQuiz) -> PracticeQuizOut:
    def validate_question(item: dict) -> QuizQuestion:
        q_type = item.get("type")
        if q_type == "mcq":
            return MCQQuestion.model_validate(item)
        elif q_type == "true_false":
            return TrueFalseQuestion.model_validate(item)
        elif q_type == "fill_blank":
            return FillBlankQuestion.model_validate(item)
        return MCQQuestion.model_validate(item)  # fallback
    
    return PracticeQuizOut(
        id=row.id,
        document_id=row.document_id,
        title=row.title,
        questions=[validate_question(item) for item in row.questions or []],
        generation_source=row.generation_source,
        quiz_mode=row.quiz_mode,
        timer_seconds=row.timer_seconds,
        created_at=row.created_at,
    )


async def create_quiz(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: QuizGenerateRequest,
) -> PracticeQuizOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = resolve_scope(document, payload.scope)
    if not leaves:
        raise HTTPException(status_code=422, detail="Scope contains no topics")

    questions = _deterministic_quiz(document, leaves, payload.question_count, payload.question_type)
    generation_source = "study-engine"

    # Try AI generation
    try:
        context = study_ai.select_context(
            "\n\n".join(leaf.unit_content for leaf in leaves[:4])[:12000]
        )
        ai_questions = await _generate_ai_questions(leaves, payload, context)
        if ai_questions:
            questions = ai_questions
            generation_source = "ai-assisted"
    except Exception as e:
        logger.warning(f"AI generation failed, using deterministic: {e}")

    # Convert timer string to seconds
    timer_map = {
        "No Timer": None,
        "5 Minutes": 300,
        "10 Minutes": 600,
        "15 Minutes": 900,
        "30 Minutes": 1800,
    }
    timer_seconds = timer_map.get(payload.timer)

    # Convert questions to QuizQuestion objects for storage
    question_objects = []
    for q in questions:
        if q["type"] == "mcq":
            question_objects.append(
                MCQQuestion(
                    id=str(uuid.uuid4()),
                    text=q["text"],
                    options=q["options"],
                    correct_option=q["correct_option"],
                    explanation=q["explanation"],
                    unit_number=q["unit_number"],
                    topic_title=q.get("topic_title"),
                    difficulty=q.get("difficulty", "medium"),
                )
            )
        elif q["type"] == "true_false":
            question_objects.append(
                TrueFalseQuestion(
                    id=str(uuid.uuid4()),
                    text=q["text"],
                    options=q["options"],
                    correct_option=q["correct_option"],
                    explanation=q["explanation"],
                    unit_number=q["unit_number"],
                    topic_title=q.get("topic_title"),
                    difficulty=q.get("difficulty", "medium"),
                )
            )
        elif q["type"] == "fill_blank":
            question_objects.append(
                FillBlankQuestion(
                    id=str(uuid.uuid4()),
                    text=q["text"],
                    options=q.get("options", []),
                    correct_option=q["correct_option"],
                    accepted_answers=q.get("accepted_answers", []),
                    explanation=q["explanation"],
                    unit_number=q["unit_number"],
                    topic_title=q.get("topic_title"),
                    difficulty=q.get("difficulty", "medium"),
                )
            )

    quiz = PracticeQuiz(
        teacher_id=teacher_id,
        document_id=document.id,
        title=payload.title.strip(),
        questions=[q.model_dump() for q in question_objects],
        generation_source=generation_source,
        quiz_mode=payload.quiz_mode,
        timer_seconds=timer_seconds,
    )
    session.add(quiz)
    await session.commit()
    await session.refresh(quiz)
    return _quiz_out(quiz)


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
    quiz = await _load_owned(session, PracticeQuiz, quiz_id, teacher_id)
    return _quiz_out(quiz)


async def delete_quiz(
    session: AsyncSession, quiz_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    quiz = await _load_owned(session, PracticeQuiz, quiz_id, teacher_id)
    await session.delete(quiz)
    await session.commit()


async def submit_quiz_attempt(
    session: AsyncSession,
    quiz_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: QuizAttemptCreateRequest,
) -> QuizAttemptOut:
    quiz = await _load_owned(session, PracticeQuiz, quiz_id, teacher_id)
    
    def validate_question(item: dict):
        q_type = item.get("type")
        if q_type == "mcq":
            return MCQQuestion.model_validate(item)
        elif q_type == "true_false":
            return TrueFalseQuestion.model_validate(item)
        elif q_type == "fill_blank":
            return FillBlankQuestion.model_validate(item)
        return MCQQuestion.model_validate(item)  # fallback
    
    questions = [validate_question(q) for q in quiz.questions or []]
    question_map = {q.id: q for q in questions}

    score = 0
    results: list[dict[str, Any]] = []
    for q in questions:
        selected = payload.answers.get(q.id, "").strip()
        is_correct = False
        
        if q.type == "mcq":
            is_correct = selected.upper() == q.correct_option
        elif q.type == "true_false":
            is_correct = selected.upper() == q.correct_option
        elif q.type == "fill_blank":
            normalized_selected = _normalize_answer(selected)
            normalized_correct = _normalize_answer(q.correct_option)
            is_correct = normalized_selected == normalized_correct
            if not is_correct and q.accepted_answers:
                for accepted in q.accepted_answers:
                    if normalized_selected == _normalize_answer(accepted):
                        is_correct = True
                        break
        
        if is_correct:
            score += 1
        results.append({
            "question_id": q.id,
            "selected": selected or None,
            "correct_option": q.correct_option,
            "is_correct": is_correct,
            "explanation": q.explanation,
        })

    total = len(questions)
    percentage = round((score / total * 100) if total else 0, 1)

    attempt = QuizAttempt(
        teacher_id=teacher_id,
        quiz_id=quiz_id,
        score=score,
        total=total,
        answers=payload.answers,
        time_taken_seconds=payload.time_taken_seconds,
        marked_for_review=payload.marked_for_review,
    )
    session.add(attempt)
    await session.commit()
    await session.refresh(attempt)
    return QuizAttemptOut(
        id=attempt.id,
        quiz_id=attempt.quiz_id,
        score=attempt.score,
        total=attempt.total,
        percentage=percentage,
        answers=attempt.answers,
        results=results,
        submitted_at=attempt.submitted_at,
        time_taken_seconds=attempt.time_taken_seconds,
        marked_for_review=attempt.marked_for_review,
    )


async def list_quiz_attempts(
    session: AsyncSession, quiz_id: uuid.UUID, teacher_id: uuid.UUID, limit: int = 50
) -> list[QuizAttemptOut]:
    rows = (
        await session.execute(
            select(QuizAttempt)
            .where(QuizAttempt.quiz_id == quiz_id, QuizAttempt.teacher_id == teacher_id)
            .order_by(QuizAttempt.submitted_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [
        QuizAttemptOut(
            id=row.id,
            quiz_id=row.quiz_id,
            score=row.score,
            total=row.total,
            percentage=round((row.score / row.total * 100) if row.total else 0, 1),
            answers=row.answers,
            results=row.results if hasattr(row, 'results') else [],
            submitted_at=row.submitted_at,
            time_taken_seconds=row.time_taken_seconds,
            marked_for_review=row.marked_for_review,
        )
        for row in rows
    ]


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
    revisions = list(
        (
            await session.execute(
                select(RevisionPlan).where(RevisionPlan.teacher_id == teacher_id)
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
    quizzes = list(
        (
            await session.execute(
                select(PracticeQuiz).where(PracticeQuiz.teacher_id == teacher_id)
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
    notes = await list_notes(session, teacher_id, limit=1000)
    mind_maps = await list_mind_maps(session, teacher_id, limit=1000)
    schedules = await list_schedules(session, teacher_id, limit=1000)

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
    return StudyDashboardOut(
        progress=progress,
        recent_plans=[_plan_summary(plan) for plan in plans],
        recent_notes=notes,
        recent_decks=decks,
        recent_quizzes=quizzes,
        upcoming_tasks=progress.today_tasks,
    )