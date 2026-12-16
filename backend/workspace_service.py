"""Persistence and AI orchestration for the AI study workspace.

All generated content is grounded in the teacher's own extracted syllabus. The
module reuses the existing STUDY scope resolver and the shared AI provider
pipeline; it never accepts a provider key from the browser.
"""

from __future__ import annotations

import asyncio
import re
import uuid
from collections import OrderedDict
from dataclasses import dataclass
from typing import Iterable, Sequence

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

import study_ai
import storage_service
from document_outline import build_document_outline, normalize_text
from models import (
    AudioLesson,
    Document,
    Presentation,
    TutorMessage,
    TutorThread,
    utcnow,
)
from study_schemas import StudyScope
from study_service import StudyLeaf, load_study_document, resolve_scope
from workspace_schemas import (
    AudioAIDraft,
    AudioGenerateRequest,
    AudioLessonOut,
    AudioLessonPage,
    AudioLessonSummary,
    AudioSegment,
    PresentationAIDraft,
    PresentationGenerateRequest,
    PresentationOut,
    PresentationPage,
    PresentationSlide,
    PresentationSummary,
    TutorAIDraft,
    TutorCitation,
    TutorMessageCreateRequest,
    TutorMessageOut,
    TutorThreadCreateRequest,
    TutorThreadOut,
    TutorThreadPage,
    TutorThreadSummary,
)

MAX_CONTEXT_CHARS = 12000
MAX_HISTORY_MESSAGES = 8

_STOPWORDS = {
    "a",
    "an",
    "and",
    "are",
    "as",
    "at",
    "be",
    "by",
    "can",
    "do",
    "does",
    "for",
    "from",
    "how",
    "i",
    "in",
    "is",
    "it",
    "of",
    "on",
    "or",
    "that",
    "the",
    "this",
    "to",
    "was",
    "what",
    "when",
    "where",
    "which",
    "who",
    "why",
    "with",
    "you",
    "your",
}


@dataclass(frozen=True)
class _PageRange:
    page_start: int | None
    page_end: int | None
    page_match: str = "approximate"


# ---------------------------------------------------------------------------
# Scope / context helpers
# ---------------------------------------------------------------------------


def _scope_dict(scope: StudyScope) -> dict:
    return scope.model_dump(mode="json")


def _scope_from_row(row: dict | None) -> StudyScope:
    try:
        return StudyScope.model_validate(row or {})
    except Exception:  # noqa: BLE001 - old rows must still open
        return StudyScope()


def _dedupe_leaves(leaves: Sequence[StudyLeaf]) -> list[StudyLeaf]:
    seen: OrderedDict[str, StudyLeaf] = OrderedDict()
    for leaf in leaves:
        seen.setdefault(leaf.key, leaf)
    return list(seen.values())


def _topic_names(leaves: Sequence[StudyLeaf]) -> list[str]:
    names: list[str] = []
    for leaf in leaves:
        if leaf.topic_title not in names:
            names.append(leaf.topic_title)
    return names


def _context_for_leaves(leaves: Sequence[StudyLeaf]) -> str:
    """Build a bounded, unit-deduplicated context block."""
    grouped: OrderedDict[int, dict] = OrderedDict()
    for leaf in leaves:
        bucket = grouped.setdefault(
            leaf.unit_number,
            {
                "title": leaf.unit_title,
                "content": leaf.unit_content,
                "topics": [],
            },
        )
        if leaf.topic_title not in bucket["topics"]:
            bucket["topics"].append(leaf.topic_title)

    parts: list[str] = []
    used = 0
    for number, bucket in grouped.items():
        excerpt = study_ai.select_context(bucket["content"])
        header = (
            f"UNIT {number}: {bucket['title']}\n"
            f"Selected topics: {', '.join(bucket['topics'])}"
        )
        block = f"{header}\n{excerpt}"
        if used + len(block) > MAX_CONTEXT_CHARS and parts:
            remaining = max(0, MAX_CONTEXT_CHARS - used)
            block = block[:remaining]
        parts.append(block)
        used += len(block)
        if used >= MAX_CONTEXT_CHARS:
            break
    return "\n\n---\n\n".join(parts)


async def _page_ranges(document: Document) -> dict[tuple[int, str], _PageRange]:
    """Map ``(unit_number, topic)`` to extracted page ranges when available."""
    try:
        path = storage_service.resolve_document_path(document.relative_file_path)
        outline = await asyncio.to_thread(build_document_outline, document, path)
    except Exception:  # noqa: BLE001 - page hints must never block AI tools
        return {}

    ranges: dict[tuple[int, str], _PageRange] = {}
    for unit in outline.units:
        for topic in unit.topics:
            ranges[(unit.unit_number, normalize_text(topic.title))] = _PageRange(
                page_start=topic.page_start,
                page_end=topic.page_end,
                page_match=topic.page_match,
            )
    return ranges


def _citation_for_leaf(
    leaf: StudyLeaf, ranges: dict[tuple[int, str], _PageRange]
) -> TutorCitation:
    found = ranges.get((leaf.unit_number, normalize_text(leaf.topic_title)))
    return TutorCitation(
        unit_number=leaf.unit_number,
        unit_title=leaf.unit_title,
        topic_title=leaf.topic_title,
        page_start=found.page_start if found else None,
        page_end=found.page_end if found else None,
    )


def _citations_for_leaves(
    leaves: Sequence[StudyLeaf],
    ranges: dict[tuple[int, str], _PageRange],
    limit: int = 5,
) -> list[TutorCitation]:
    citations: list[TutorCitation] = []
    seen: set[tuple[int, str]] = set()
    for leaf in leaves:
        key = (leaf.unit_number, leaf.topic_title)
        if key in seen:
            continue
        seen.add(key)
        citations.append(_citation_for_leaf(leaf, ranges))
        if len(citations) >= limit:
            break
    return citations


def _sentence_candidates(content: str) -> list[str]:
    cleaned = re.sub(r"\s+", " ", content or "").strip()
    if not cleaned:
        return []
    parts = re.split(r"(?<=[.!?])\s+", cleaned)
    return [part.strip() for part in parts if 40 <= len(part.strip()) <= 500]


def _keywords(text: str) -> set[str]:
    return {
        token
        for token in re.findall(r"[a-z0-9]+", (text or "").casefold())
        if len(token) > 2 and token not in _STOPWORDS
    }


def _extractive_answer(
    leaves: Sequence[StudyLeaf], question: str
) -> tuple[str, list[TutorCitation], list[StudyLeaf]]:
    """Return a grounded answer from syllabus sentences without an AI key."""
    wanted = _keywords(question)
    scored: list[tuple[int, int, str, StudyLeaf]] = []
    for order, leaf in enumerate(leaves):
        for sentence in _sentence_candidates(leaf.unit_content):
            overlap = len(wanted & _keywords(sentence))
            if overlap:
                scored.append((overlap, -order, sentence, leaf))
    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    picked = scored[:4]
    if not picked:
        return (
            "I could not find that question in the selected syllabus topics. "
            "Select more topics in the tree, or rephrase the question with a term "
            "that appears in the syllabus.",
            [],
            [],
        )
    lines = [f"From your syllabus ({picked[0][3].topic_title}):"]
    used_leaves: list[StudyLeaf] = []
    for _, _, sentence, leaf in picked:
        lines.append(f"• {sentence}")
        if leaf not in used_leaves:
            used_leaves.append(leaf)
    lines.append(
        "\nThis answer is extracted directly from your uploaded syllabus because "
        "no AI provider is currently available."
    )
    return "\n".join(lines), [], used_leaves


# ---------------------------------------------------------------------------
# Tutor
# ---------------------------------------------------------------------------


def _message_out(row: TutorMessage) -> TutorMessageOut:
    return TutorMessageOut(
        id=row.id,
        role=row.role,  # type: ignore[arg-type]
        content=row.content,
        citations=[TutorCitation.model_validate(item) for item in row.citations or []],
        source=row.source,  # type: ignore[arg-type]
        created_at=row.created_at,
    )


def _thread_summary(row: TutorThread, message_count: int) -> TutorThreadSummary:
    return TutorThreadSummary(
        id=row.id,
        document_id=row.document_id,
        title=row.title,
        message_count=message_count,
        created_at=row.created_at,
        updated_at=row.updated_at,
    )


def _thread_out(row: TutorThread) -> TutorThreadOut:
    messages = sorted(row.messages or [], key=lambda item: item.created_at)
    return TutorThreadOut(
        id=row.id,
        document_id=row.document_id,
        title=row.title,
        message_count=len(messages),
        created_at=row.created_at,
        updated_at=row.updated_at,
        scope=_scope_from_row(row.scope),
        messages=[_message_out(item) for item in messages],
    )


async def _load_thread(
    session: AsyncSession, thread_id: uuid.UUID, teacher_id: uuid.UUID
) -> TutorThread:
    row = (
        await session.execute(
            select(TutorThread)
            .where(TutorThread.id == thread_id, TutorThread.teacher_id == teacher_id)
            .options(selectinload(TutorThread.messages))
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Tutor session not found")
    return row


async def _answer_question(
    document: Document,
    leaves: Sequence[StudyLeaf],
    question: str,
    history: Sequence[TutorMessage],
) -> tuple[str, list[dict], str]:
    ranges = await _page_ranges(document)
    citations = _citations_for_leaves(leaves, ranges)
    citation_payload = [item.model_dump(mode="json") for item in citations]
    context = _context_for_leaves(leaves)

    history_text = "\n".join(
        f"{item.role.upper()}: {item.content[:1200]}"
        for item in list(history)[-MAX_HISTORY_MESSAGES:]
    )

    draft = await study_ai.generate_structured(
        schema=TutorAIDraft,
        system=(
            "You are a patient subject tutor. Answer only from the supplied "
            "syllabus context. If the context is insufficient, say what is missing. "
            "Use short paragraphs or bullet points and finish with a check-your-"
            "understanding question. Never invent sources or page numbers."
        ),
        human=(
            f"SYLLABUS CONTEXT:\n{context}\n\n"
            f"CONVERSATION SO FAR:\n{history_text or '(new session)'}\n\n"
            f"STUDENT QUESTION:\n{question}\n\n"
            "Return a clear answer and up to five citations using the unit and "
            "topic labels that appear in the context."
        ),
        purpose="workspace-tutor",
    )

    if draft is not None and draft.answer.strip():
        # Pages are always taken from the extracted outline, never from the model.
        return draft.answer.strip(), citation_payload, "ai"

    answer, _, used_leaves = _extractive_answer(leaves, question)
    fallback_citations = _citations_for_leaves(
        used_leaves or leaves, ranges, limit=3
    )
    return answer, [item.model_dump(mode="json") for item in fallback_citations], "syllabus"


async def create_thread(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: TutorThreadCreateRequest,
) -> TutorThreadOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = _dedupe_leaves(resolve_scope(document, payload.scope))
    title = (payload.title or "").strip()
    if not title:
        title = (payload.question or "New tutor session")[:90]

    thread = TutorThread(
        teacher_id=teacher_id,
        document_id=document.id,
        title=title,
        scope=_scope_dict(payload.scope),
        messages=[],
    )
    session.add(thread)
    await session.flush()

    if payload.question:
        thread.messages.append(
            TutorMessage(
                thread_id=thread.id,
                role="user",
                content=payload.question,
                citations=[],
                source="ai",
            )
        )
        answer, citations, source = await _answer_question(
            document, leaves, payload.question, []
        )
        thread.messages.append(
            TutorMessage(
                thread_id=thread.id,
                role="assistant",
                content=answer,
                citations=citations,
                source=source,
            )
        )
        thread.updated_at = utcnow()

    await session.commit()
    return _thread_out(await _load_thread(session, thread.id, teacher_id))


async def send_tutor_message(
    session: AsyncSession,
    thread_id: uuid.UUID,
    teacher_id: uuid.UUID,
    payload: TutorMessageCreateRequest,
) -> TutorThreadOut:
    thread = await _load_thread(session, thread_id, teacher_id)
    document = await load_study_document(session, thread.document_id, teacher_id)
    scope = _scope_from_row(thread.scope)
    leaves = _dedupe_leaves(resolve_scope(document, scope))

    previous = sorted(thread.messages or [], key=lambda item: item.created_at)
    thread.messages.append(
        TutorMessage(
            thread_id=thread.id,
            role="user",
            content=payload.content,
            citations=[],
            source="ai",
        )
    )
    if thread.title.startswith("New tutor session") or not thread.title.strip():
        thread.title = payload.content[:90]

    answer, citations, source = await _answer_question(
        document, leaves, payload.content, previous
    )
    thread.messages.append(
        TutorMessage(
            thread_id=thread.id,
            role="assistant",
            content=answer,
            citations=citations,
            source=source,
        )
    )
    thread.updated_at = utcnow()
    await session.commit()
    return _thread_out(await _load_thread(session, thread.id, teacher_id))


async def list_threads(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    document_id: uuid.UUID | None,
    limit: int,
    offset: int,
) -> TutorThreadPage:
    conditions = [TutorThread.teacher_id == teacher_id]
    if document_id is not None:
        conditions.append(TutorThread.document_id == document_id)
    total = int(
        (
            await session.execute(
                select(func.count()).select_from(TutorThread).where(*conditions)
            )
        ).scalar_one()
    )
    rows = (
        await session.execute(
            select(TutorThread)
            .where(*conditions)
            .options(selectinload(TutorThread.messages))
            .order_by(TutorThread.updated_at.desc())
            .offset(offset)
            .limit(limit)
        )
    ).scalars()
    return TutorThreadPage(
        items=[
            _thread_summary(row, len(row.messages or []))
            for row in rows
        ],
        total=total,
        limit=limit,
        offset=offset,
    )


async def get_tutor_thread(
    session: AsyncSession, thread_id: uuid.UUID, teacher_id: uuid.UUID
) -> TutorThreadOut:
    return _thread_out(await _load_thread(session, thread_id, teacher_id))


async def delete_tutor_thread(
    session: AsyncSession, thread_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    thread = await _load_thread(session, thread_id, teacher_id)
    await session.delete(thread)
    await session.commit()


# ---------------------------------------------------------------------------
# Audio lessons
# ---------------------------------------------------------------------------


def _estimated_seconds(script: str) -> int:
    words = len(re.findall(r"\S+", script or ""))
    return max(20, round(words / 2.5)) if words else 30


def _normalise_segments(segments: Iterable[AudioSegment]) -> list[AudioSegment]:
    result: list[AudioSegment] = []
    for segment in segments:
        heading = segment.heading.strip()
        script = segment.script.strip()
        if not heading or not script:
            continue
        seconds = segment.estimated_seconds
        if seconds <= 1:
            seconds = _estimated_seconds(script)
        result.append(
            AudioSegment(
                heading=heading,
                script=script,
                estimated_seconds=min(3600, seconds),
            )
        )
        if len(result) >= 10:
            break
    return result


def _fallback_audio(
    document: Document, leaves: Sequence[StudyLeaf], segment_count: int
) -> tuple[str, list[AudioSegment]]:
    title = f"{document.subject_name or 'Syllabus'} — audio lesson"
    grouped: OrderedDict[int, dict] = OrderedDict()
    for leaf in leaves:
        bucket = grouped.setdefault(
            leaf.unit_number,
            {"title": leaf.unit_title, "content": leaf.unit_content, "topics": []},
        )
        if leaf.topic_title not in bucket["topics"]:
            bucket["topics"].append(leaf.topic_title)

    segments: list[AudioSegment] = []
    for number, bucket in grouped.items():
        topics = ", ".join(bucket["topics"][:6])
        sentences = _sentence_candidates(bucket["content"])[:3]
        body = " ".join(sentences) if sentences else (
            f"This unit covers {topics}."
        )
        script = (
            f"Welcome to Unit {number}, {bucket['title']}. "
            f"In this lesson we focus on {topics}. {body} "
            "Pause here and explain the main idea in your own words before moving on."
        )
        segments.append(
            AudioSegment(
                heading=f"Unit {number}: {bucket['title']}",
                script=script,
                estimated_seconds=_estimated_seconds(script),
            )
        )
        if len(segments) >= segment_count:
            break

    if not segments:
        segments.append(
            AudioSegment(
                heading="Syllabus overview",
                script=(
                    "No topic content was available. Select at least one topic in "
                    "the outline and generate the lesson again."
                ),
                estimated_seconds=20,
            )
        )
    return title, segments


def _audio_summary(row: AudioLesson) -> AudioLessonSummary:
    segments = [AudioSegment.model_validate(item) for item in row.segments or []]
    return AudioLessonSummary(
        id=row.id,
        document_id=row.document_id,
        title=row.title,
        segment_count=len(segments),
        total_seconds=sum(item.estimated_seconds for item in segments),
        source=row.source,  # type: ignore[arg-type]
        created_at=row.created_at,
    )


def _audio_out(row: AudioLesson) -> AudioLessonOut:
    summary = _audio_summary(row)
    return AudioLessonOut(
        **summary.model_dump(),
        scope=_scope_from_row(row.scope),
        segments=[AudioSegment.model_validate(item) for item in row.segments or []],
    )


async def generate_audio_lesson(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: AudioGenerateRequest,
) -> AudioLessonOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = _dedupe_leaves(resolve_scope(document, payload.scope))
    context = _context_for_leaves(leaves)
    topics = ", ".join(_topic_names(leaves)[:10])

    draft = await study_ai.generate_structured(
        schema=AudioAIDraft,
        system=(
            "You write concise audio lessons for students. Use only the supplied "
            "syllabus. Each segment is one spoken section with a short heading, "
            "plain-language explanation, and one active-recall prompt. No stage "
            "directions, no markdown tables, and no invented facts."
        ),
        human=(
            f"SYLLABUS CONTEXT:\n{context}\n\n"
            f"Selected topics: {topics}\n"
            f"Write {payload.segment_count} segments. Keep each segment under 180 words."
        ),
        purpose="workspace-audio",
    )

    if draft is not None:
        segments = _normalise_segments(draft.segments)
        source = "ai"
        title = (payload.title or draft.title or "").strip()
    else:
        fallback_title, segments = _fallback_audio(
            document, leaves, payload.segment_count
        )
        source = "syllabus"
        title = (payload.title or fallback_title).strip()

    if not segments:
        raise HTTPException(
            status_code=502,
            detail="The audio lesson could not be generated. Try a narrower topic selection.",
        )

    row = AudioLesson(
        teacher_id=teacher_id,
        document_id=document.id,
        title=(title or f"{document.subject_name or 'Syllabus'} — audio lesson")[:200],
        scope=_scope_dict(payload.scope),
        segments=[item.model_dump(mode="json") for item in segments],
        source=source,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return _audio_out(row)


async def list_audio_lessons(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    document_id: uuid.UUID | None,
    limit: int,
    offset: int,
) -> AudioLessonPage:
    conditions = [AudioLesson.teacher_id == teacher_id]
    if document_id is not None:
        conditions.append(AudioLesson.document_id == document_id)
    total = int(
        (
            await session.execute(
                select(func.count()).select_from(AudioLesson).where(*conditions)
            )
        ).scalar_one()
    )
    rows = (
        await session.execute(
            select(AudioLesson)
            .where(*conditions)
            .order_by(AudioLesson.created_at.desc())
            .offset(offset)
            .limit(limit)
        )
    ).scalars()
    return AudioLessonPage(
        items=[_audio_summary(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


async def _load_audio(
    session: AsyncSession, lesson_id: uuid.UUID, teacher_id: uuid.UUID
) -> AudioLesson:
    row = (
        await session.execute(
            select(AudioLesson).where(
                AudioLesson.id == lesson_id, AudioLesson.teacher_id == teacher_id
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Audio lesson not found")
    return row


async def get_audio_lesson(
    session: AsyncSession, lesson_id: uuid.UUID, teacher_id: uuid.UUID
) -> AudioLessonOut:
    return _audio_out(await _load_audio(session, lesson_id, teacher_id))


async def audio_lesson_text(
    session: AsyncSession, lesson_id: uuid.UUID, teacher_id: uuid.UUID
) -> tuple[str, str]:
    row = await _load_audio(session, lesson_id, teacher_id)
    lines = [row.title, ""]
    for segment in row.segments or []:
        data = AudioSegment.model_validate(segment)
        lines.extend([data.heading, data.script, ""])
    return row.title, "\n".join(lines)


async def delete_audio_lesson(
    session: AsyncSession, lesson_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    row = await _load_audio(session, lesson_id, teacher_id)
    await session.delete(row)
    await session.commit()


# ---------------------------------------------------------------------------
# Presentations
# ---------------------------------------------------------------------------


def _fallback_presentation(
    document: Document, leaves: Sequence[StudyLeaf], slide_count: int
) -> tuple[str, list[PresentationSlide]]:
    subject = document.subject_name or document.original_filename
    title = f"{subject} — study deck"
    slides: list[PresentationSlide] = [
        PresentationSlide(
            title=subject,
            bullets=[
                value
                for value in [
                    document.course_code,
                    f"{len(leaves)} selected topic(s)",
                    "Generated from the uploaded syllabus",
                ]
                if value
            ],
            speaker_notes="Introduce the syllabus scope covered by this deck.",
        )
    ]
    by_topic: OrderedDict[tuple[int, str], StudyLeaf] = OrderedDict()
    for leaf in leaves:
        by_topic.setdefault((leaf.unit_number, leaf.topic_title), leaf)

    for (number, topic), leaf in by_topic.items():
        sentences = _sentence_candidates(leaf.unit_content)[:4]
        bullets = [value for value in leaf.topic_subtopics[:5] if value]
        if not bullets:
            bullets = sentences[:4] or [f"Unit {number}: {leaf.unit_title}"]
        slides.append(
            PresentationSlide(
                title=topic,
                bullets=[bullet[:180] for bullet in bullets[:6]],
                speaker_notes=(
                    f"Unit {number}. Explain the topic, then ask students to "
                    "connect it to one example from the syllabus."
                ),
            )
        )
        if len(slides) >= slide_count:
            break

    if len(slides) < slide_count:
        slides.append(
            PresentationSlide(
                title="Recap and self-check",
                bullets=[
                    "Summarise each selected topic in one sentence.",
                    "List two terms that need revision.",
                    "Attempt one exam-style question from the paper tab.",
                ],
                speaker_notes="Close the deck with an active-recall check.",
            )
        )
    return title, slides[:slide_count]


def _presentation_summary(row: Presentation) -> PresentationSummary:
    return PresentationSummary(
        id=row.id,
        document_id=row.document_id,
        title=row.title,
        slide_count=len(row.slides or []),
        source=row.source,  # type: ignore[arg-type]
        created_at=row.created_at,
    )


def _presentation_out(row: Presentation) -> PresentationOut:
    summary = _presentation_summary(row)
    return PresentationOut(
        **summary.model_dump(),
        scope=_scope_from_row(row.scope),
        slides=[
            PresentationSlide.model_validate(item) for item in row.slides or []
        ],
    )


async def generate_presentation(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    payload: PresentationGenerateRequest,
) -> PresentationOut:
    document = await load_study_document(session, payload.document_id, teacher_id)
    leaves = _dedupe_leaves(resolve_scope(document, payload.scope))
    context = _context_for_leaves(leaves)
    topics = ", ".join(_topic_names(leaves)[:12])

    draft = await study_ai.generate_structured(
        schema=PresentationAIDraft,
        system=(
            "You design concise teaching slide decks. Use only the supplied "
            "syllabus. Each slide needs a short title, 3–6 short bullets and brief "
            "speaker notes. Do not invent facts. The first slide introduces the "
            "subject; the last slide is a recap or self-check."
        ),
        human=(
            f"SYLLABUS CONTEXT:\n{context}\n\n"
            f"Selected topics: {topics}\n"
            f"Create {payload.slide_count} slides."
        ),
        purpose="workspace-presentation",
    )

    if draft is not None:
        slides = [
            PresentationSlide(
                title=item.title.strip(),
                bullets=[bullet.strip() for bullet in item.bullets if bullet.strip()][
                    :8
                ],
                speaker_notes=item.speaker_notes.strip(),
            )
            for item in draft.slides
            if item.title.strip() and item.bullets
        ][:20]
        source = "ai"
        title = (payload.title or draft.title or "").strip()
    else:
        slides = []
        source = "syllabus"
        title = ""

    if not slides:
        fallback_title, slides = _fallback_presentation(
            document, leaves, payload.slide_count
        )
        source = "syllabus"
        title = (payload.title or fallback_title).strip()

    row = Presentation(
        teacher_id=teacher_id,
        document_id=document.id,
        title=(title or f"{document.subject_name or 'Syllabus'} — study deck")[:200],
        scope=_scope_dict(payload.scope),
        slides=[item.model_dump(mode="json") for item in slides],
        source=source,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return _presentation_out(row)


async def list_presentations(
    session: AsyncSession,
    teacher_id: uuid.UUID,
    document_id: uuid.UUID | None,
    limit: int,
    offset: int,
) -> PresentationPage:
    conditions = [Presentation.teacher_id == teacher_id]
    if document_id is not None:
        conditions.append(Presentation.document_id == document_id)
    total = int(
        (
            await session.execute(
                select(func.count()).select_from(Presentation).where(*conditions)
            )
        ).scalar_one()
    )
    rows = (
        await session.execute(
            select(Presentation)
            .where(*conditions)
            .order_by(Presentation.created_at.desc())
            .offset(offset)
            .limit(limit)
        )
    ).scalars()
    return PresentationPage(
        items=[_presentation_summary(row) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )


async def _load_presentation(
    session: AsyncSession, presentation_id: uuid.UUID, teacher_id: uuid.UUID
) -> Presentation:
    row = (
        await session.execute(
            select(Presentation).where(
                Presentation.id == presentation_id,
                Presentation.teacher_id == teacher_id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Presentation not found")
    return row


async def get_presentation(
    session: AsyncSession, presentation_id: uuid.UUID, teacher_id: uuid.UUID
) -> PresentationOut:
    return _presentation_out(
        await _load_presentation(session, presentation_id, teacher_id)
    )


async def delete_presentation(
    session: AsyncSession, presentation_id: uuid.UUID, teacher_id: uuid.UUID
) -> None:
    row = await _load_presentation(session, presentation_id, teacher_id)
    await session.delete(row)
    await session.commit()
