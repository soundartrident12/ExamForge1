"""FastAPI routes for the AI study workspace.

Every record is teacher-owned and document-scoped. List endpoints paginate and
all writes resolve the selected syllabus through the existing STUDY resolver.
"""

from __future__ import annotations

import uuid
from io import BytesIO
from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, Query
from fastapi.responses import StreamingResponse

from auth import CurrentTeacher, SessionDep
import workspace_service
from presentation_export import presentation_pptx, safe_deck_filename
from workspace_schemas import (
    AudioGenerateRequest,
    AudioLessonOut,
    AudioLessonPage,
    PresentationGenerateRequest,
    PresentationOut,
    PresentationPage,
    TutorMessageCreateRequest,
    TutorThreadCreateRequest,
    TutorThreadOut,
    TutorThreadPage,
)

router = APIRouter(prefix="/api/workspace", tags=["workspace"])


# ---------------------------------------------------------------------------
# AI tutor
# ---------------------------------------------------------------------------


@router.post("/tutor/threads", response_model=TutorThreadOut, status_code=201)
async def create_tutor_thread(
    payload: TutorThreadCreateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> TutorThreadOut:
    return await workspace_service.create_thread(session, teacher.id, payload)


@router.get("/tutor/threads", response_model=TutorThreadPage)
async def list_tutor_threads(
    teacher: CurrentTeacher,
    session: SessionDep,
    document_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> TutorThreadPage:
    return await workspace_service.list_threads(
        session, teacher.id, document_id, limit, offset
    )


@router.get("/tutor/threads/{thread_id}", response_model=TutorThreadOut)
async def get_tutor_thread(
    thread_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> TutorThreadOut:
    return await workspace_service.get_tutor_thread(session, thread_id, teacher.id)


@router.post(
    "/tutor/threads/{thread_id}/messages", response_model=TutorThreadOut
)
async def post_tutor_message(
    thread_id: uuid.UUID,
    payload: TutorMessageCreateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> TutorThreadOut:
    return await workspace_service.send_tutor_message(
        session, thread_id, teacher.id, payload
    )


@router.delete("/tutor/threads/{thread_id}", status_code=204)
async def delete_tutor_thread(
    thread_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await workspace_service.delete_tutor_thread(session, thread_id, teacher.id)


# ---------------------------------------------------------------------------
# Audio lessons
# ---------------------------------------------------------------------------


@router.post("/audio/generate", response_model=AudioLessonOut, status_code=201)
async def generate_audio_lesson(
    payload: AudioGenerateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> AudioLessonOut:
    return await workspace_service.generate_audio_lesson(session, teacher.id, payload)


@router.get("/audio", response_model=AudioLessonPage)
async def list_audio_lessons(
    teacher: CurrentTeacher,
    session: SessionDep,
    document_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> AudioLessonPage:
    return await workspace_service.list_audio_lessons(
        session, teacher.id, document_id, limit, offset
    )


@router.get("/audio/{lesson_id}", response_model=AudioLessonOut)
async def get_audio_lesson(
    lesson_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> AudioLessonOut:
    return await workspace_service.get_audio_lesson(session, lesson_id, teacher.id)


@router.get("/audio/{lesson_id}/export.txt")
async def export_audio_lesson(
    lesson_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> StreamingResponse:
    title, text = await workspace_service.audio_lesson_text(
        session, lesson_id, teacher.id
    )
    filename = f"{safe_deck_filename(title, 'audio-lesson')}.txt"
    return StreamingResponse(
        BytesIO(text.encode("utf-8")),
        media_type="text/plain; charset=utf-8",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}",
            "Cache-Control": "no-store",
        },
    )


@router.delete("/audio/{lesson_id}", status_code=204)
async def delete_audio_lesson(
    lesson_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await workspace_service.delete_audio_lesson(session, lesson_id, teacher.id)


# ---------------------------------------------------------------------------
# Presentations
# ---------------------------------------------------------------------------


@router.post(
    "/presentations/generate", response_model=PresentationOut, status_code=201
)
async def generate_presentation(
    payload: PresentationGenerateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> PresentationOut:
    return await workspace_service.generate_presentation(
        session, teacher.id, payload
    )


@router.get("/presentations", response_model=PresentationPage)
async def list_presentations(
    teacher: CurrentTeacher,
    session: SessionDep,
    document_id: uuid.UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> PresentationPage:
    return await workspace_service.list_presentations(
        session, teacher.id, document_id, limit, offset
    )


@router.get("/presentations/{presentation_id}", response_model=PresentationOut)
async def get_presentation(
    presentation_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> PresentationOut:
    return await workspace_service.get_presentation(
        session, presentation_id, teacher.id
    )


@router.get("/presentations/{presentation_id}/download")
async def download_presentation(
    presentation_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> StreamingResponse:
    deck = await workspace_service.get_presentation(
        session, presentation_id, teacher.id
    )
    contents = presentation_pptx(
        deck.title,
        f"{deck.slide_count} slides · generated from your syllabus",
        deck.slides,
    )
    filename = f"{safe_deck_filename(deck.title, 'study-deck')}.pptx"
    return StreamingResponse(
        BytesIO(contents),
        media_type=(
            "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        ),
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}",
            "Cache-Control": "no-store",
        },
    )


@router.delete("/presentations/{presentation_id}", status_code=204)
async def delete_presentation(
    presentation_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await workspace_service.delete_presentation(
        session, presentation_id, teacher.id
    )
