"""FastAPI routes for the additive STUDY module."""

from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse

from auth import CurrentTeacher, SessionDep
from study_export_service import (
    notes_docx,
    notes_pdf,
    plan_docx,
    plan_pdf,
    safe_filename,
    today_stamp,
)
from study_schemas import (
    FlashcardDeckOut,
    FlashcardDeckUpdateRequest,
    FlashcardGenerateRequest,
    FlashcardReviewRequest,
    MindMapGenerateRequest,
    MindMapOut,
    MindMapUpdateRequest,
    NoteGenerateRequest,
    PracticeQuizOut,
    QuizAttemptCreateRequest,
    QuizAttemptOut,
    QuizGenerateRequest,
    RevisionGenerateRequest,
    RevisionItemUpdate,
    RevisionPlanOut,
    ScheduleGenerateRequest,
    ScheduleOut,
    ScheduleSessionUpdate,
    ScheduleUpdateRequest,
    StudyDashboardOut,
    StudyNoteOut,
    StudyNoteUpdateRequest,
    StudyPlanGenerateRequest,
    StudyPlanOut,
    StudyPlanSummary,
    StudyPlanTaskUpdate,
    StudyPlanUpdateRequest,
    StudyProgressOut,
    TimeAllocationGenerateRequest,
    TimeAllocationOut,
    TimeAllocationUpdateRequest,
)
import study_service
from learning_service import LearningQuery, RecallInput, learning_snapshot, rate_recall

router = APIRouter(prefix="/api/study", tags=["study"])


# ---------------------------------------------------------------------------
# Dashboard and progress
# ---------------------------------------------------------------------------


@router.get("/dashboard", response_model=StudyDashboardOut)
async def get_study_dashboard(
    teacher: CurrentTeacher, session: SessionDep
) -> StudyDashboardOut:
    return await study_service.study_dashboard(session, teacher.id)


@router.get("/progress", response_model=StudyProgressOut)
async def get_study_progress(
    teacher: CurrentTeacher, session: SessionDep
) -> StudyProgressOut:
    return await study_service.build_progress(session, teacher.id)


@router.post("/learning/snapshot")
async def get_learning_snapshot(payload: LearningQuery, teacher: CurrentTeacher, session: SessionDep):
    return await learning_snapshot(session, teacher.id, payload)


@router.post("/learning/recall")
async def save_learning_recall(payload: RecallInput, teacher: CurrentTeacher, session: SessionDep):
    return await rate_recall(session, teacher.id, payload)


# ---------------------------------------------------------------------------
# Study plans
# ---------------------------------------------------------------------------


@router.post("/plans/generate", response_model=StudyPlanOut, status_code=201)
async def generate_study_plan(
    payload: StudyPlanGenerateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> StudyPlanOut:
    return await study_service.create_study_plan(session, teacher.id, payload)


@router.get("/plans", response_model=list[StudyPlanSummary])
async def list_study_plans(
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[StudyPlanSummary]:
    return await study_service.list_study_plans(session, teacher.id, limit)


@router.get("/plans/{plan_id}", response_model=StudyPlanOut)
async def get_study_plan(
    plan_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> StudyPlanOut:
    return await study_service.get_study_plan(session, plan_id, teacher.id)


@router.patch("/plans/{plan_id}", response_model=StudyPlanOut)
async def patch_study_plan(
    plan_id: uuid.UUID,
    payload: StudyPlanUpdateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> StudyPlanOut:
    return await study_service.update_study_plan(
        session, plan_id, teacher.id, payload
    )


@router.patch("/plans/{plan_id}/tasks/{task_id}", response_model=StudyPlanOut)
async def patch_study_task(
    plan_id: uuid.UUID,
    task_id: uuid.UUID,
    payload: StudyPlanTaskUpdate,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> StudyPlanOut:
    return await study_service.update_study_task(
        session, plan_id, task_id, teacher.id, payload
    )


@router.delete("/plans/{plan_id}", status_code=204)
async def remove_study_plan(
    plan_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await study_service.delete_study_plan(session, plan_id, teacher.id)


@router.get("/plans/{plan_id}/export/pdf")
async def export_study_plan_pdf(
    plan_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> StreamingResponse:
    plan = await study_service.get_study_plan(session, plan_id, teacher.id)
    payload = plan_pdf(plan)
    filename = f"{safe_filename(plan.title, 'study-plan')}-{today_stamp()}.pdf"
    return StreamingResponse(
        iter([payload]),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/plans/{plan_id}/export/docx")
async def export_study_plan_docx(
    plan_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> StreamingResponse:
    plan = await study_service.get_study_plan(session, plan_id, teacher.id)
    payload = plan_docx(plan)
    filename = f"{safe_filename(plan.title, 'study-plan')}-{today_stamp()}.docx"
    return StreamingResponse(
        iter([payload]),
        media_type=(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ),
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# Mind maps
# ---------------------------------------------------------------------------


@router.post("/mind-maps/generate", response_model=MindMapOut, status_code=201)
async def generate_mind_map(
    payload: MindMapGenerateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> MindMapOut:
    return await study_service.create_mind_map(session, teacher.id, payload)


@router.get("/mind-maps", response_model=list[MindMapOut])
async def list_mind_maps(
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[MindMapOut]:
    return await study_service.list_mind_maps(session, teacher.id, limit)


@router.get("/mind-maps/{map_id}", response_model=MindMapOut)
async def get_mind_map(
    map_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> MindMapOut:
    return await study_service.get_mind_map(session, map_id, teacher.id)


@router.put("/mind-maps/{map_id}", response_model=MindMapOut)
async def put_mind_map(
    map_id: uuid.UUID,
    payload: MindMapUpdateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> MindMapOut:
    return await study_service.update_mind_map(
        session, map_id, teacher.id, payload
    )


@router.delete("/mind-maps/{map_id}", status_code=204)
async def remove_mind_map(
    map_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await study_service.delete_mind_map(session, map_id, teacher.id)


@router.get("/mind-maps/{map_id}/export")
async def export_mind_map_json(
    map_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> StreamingResponse:
    mind_map = await study_service.get_mind_map(session, map_id, teacher.id)
    payload = mind_map.model_dump_json(indent=2).encode("utf-8")
    filename = f"{safe_filename(mind_map.title, 'mind-map')}-{today_stamp()}.json"
    return StreamingResponse(
        iter([payload]),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# Time allocation
# ---------------------------------------------------------------------------


@router.post(
    "/time-allocations/generate", response_model=TimeAllocationOut, status_code=201
)
async def generate_time_allocation(
    payload: TimeAllocationGenerateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> TimeAllocationOut:
    return await study_service.create_time_allocation(session, teacher.id, payload)


@router.get("/time-allocations", response_model=list[TimeAllocationOut])
async def list_time_allocations(
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[TimeAllocationOut]:
    return await study_service.list_time_allocations(session, teacher.id, limit)


@router.get("/time-allocations/{allocation_id}", response_model=TimeAllocationOut)
async def get_time_allocation(
    allocation_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> TimeAllocationOut:
    return await study_service.get_time_allocation(
        session, allocation_id, teacher.id
    )


@router.put("/time-allocations/{allocation_id}", response_model=TimeAllocationOut)
async def put_time_allocation(
    allocation_id: uuid.UUID,
    payload: TimeAllocationUpdateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> TimeAllocationOut:
    return await study_service.update_time_allocation(
        session, allocation_id, teacher.id, payload
    )


@router.delete("/time-allocations/{allocation_id}", status_code=204)
async def remove_time_allocation(
    allocation_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await study_service.delete_time_allocation(session, allocation_id, teacher.id)


# ---------------------------------------------------------------------------
# Schedules
# ---------------------------------------------------------------------------


@router.post("/schedules/generate", response_model=ScheduleOut, status_code=201)
async def generate_schedule(
    payload: ScheduleGenerateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> ScheduleOut:
    return await study_service.create_schedule(session, teacher.id, payload)


@router.get("/schedules", response_model=list[ScheduleOut])
async def list_schedules(
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[ScheduleOut]:
    return await study_service.list_schedules(session, teacher.id, limit)


@router.get("/schedules/{schedule_id}", response_model=ScheduleOut)
async def get_schedule(
    schedule_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> ScheduleOut:
    return await study_service.get_schedule(session, schedule_id, teacher.id)


@router.put("/schedules/{schedule_id}", response_model=ScheduleOut)
async def put_schedule(
    schedule_id: uuid.UUID,
    payload: ScheduleUpdateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> ScheduleOut:
    return await study_service.update_schedule(
        session, schedule_id, teacher.id, payload
    )


@router.patch(
    "/schedules/{schedule_id}/sessions/{session_id}", response_model=ScheduleOut
)
async def patch_schedule_session(
    schedule_id: uuid.UUID,
    session_id: str,
    payload: ScheduleSessionUpdate,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> ScheduleOut:
    return await study_service.update_schedule_session(
        session, schedule_id, session_id, teacher.id, payload
    )


@router.delete("/schedules/{schedule_id}", status_code=204)
async def remove_schedule(
    schedule_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await study_service.delete_schedule(session, schedule_id, teacher.id)


# ---------------------------------------------------------------------------
# Revision
# ---------------------------------------------------------------------------


@router.post(
    "/revision-plans/generate", response_model=RevisionPlanOut, status_code=201
)
async def generate_revision_plan(
    payload: RevisionGenerateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> RevisionPlanOut:
    return await study_service.create_revision_plan(session, teacher.id, payload)


@router.get("/revision-plans", response_model=list[RevisionPlanOut])
async def list_revision_plans(
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[RevisionPlanOut]:
    return await study_service.list_revision_plans(session, teacher.id, limit)


@router.get("/revision-plans/{plan_id}", response_model=RevisionPlanOut)
async def get_revision_plan(
    plan_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> RevisionPlanOut:
    return await study_service.get_revision_plan(session, plan_id, teacher.id)


@router.patch(
    "/revision-plans/{plan_id}/items/{item_id}", response_model=RevisionPlanOut
)
async def patch_revision_item(
    plan_id: uuid.UUID,
    item_id: str,
    payload: RevisionItemUpdate,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> RevisionPlanOut:
    return await study_service.update_revision_item(
        session, plan_id, item_id, teacher.id, payload
    )


@router.delete("/revision-plans/{plan_id}", status_code=204)
async def remove_revision_plan(
    plan_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await study_service.delete_revision_plan(session, plan_id, teacher.id)


# ---------------------------------------------------------------------------
# Notes
# ---------------------------------------------------------------------------


@router.post("/notes/generate", response_model=StudyNoteOut, status_code=201)
async def generate_note(
    payload: NoteGenerateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> StudyNoteOut:
    return await study_service.create_note(session, teacher.id, payload)


@router.get("/notes", response_model=list[StudyNoteOut])
async def list_notes(
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[StudyNoteOut]:
    return await study_service.list_notes(session, teacher.id, limit)


@router.get("/notes/{note_id}", response_model=StudyNoteOut)
async def get_note(
    note_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> StudyNoteOut:
    return await study_service.get_note(session, note_id, teacher.id)


@router.patch("/notes/{note_id}", response_model=StudyNoteOut)
async def patch_note(
    note_id: uuid.UUID,
    payload: StudyNoteUpdateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> StudyNoteOut:
    return await study_service.update_note(session, note_id, teacher.id, payload)


@router.delete("/notes/{note_id}", status_code=204)
async def remove_note(
    note_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await study_service.delete_note(session, note_id, teacher.id)


@router.get("/notes/{note_id}/export/pdf")
async def export_note_pdf(
    note_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> StreamingResponse:
    note = await study_service.get_note(session, note_id, teacher.id)
    payload = notes_pdf(note)
    filename = f"{safe_filename(note.title, 'study-note')}-{today_stamp()}.pdf"
    return StreamingResponse(
        iter([payload]),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/notes/{note_id}/export/docx")
async def export_note_docx(
    note_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> StreamingResponse:
    note = await study_service.get_note(session, note_id, teacher.id)
    payload = notes_docx(note)
    filename = f"{safe_filename(note.title, 'study-note')}-{today_stamp()}.docx"
    return StreamingResponse(
        iter([payload]),
        media_type=(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ),
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------------------------------------------------------------------------
# Flashcards
# ---------------------------------------------------------------------------


@router.post(
    "/flashcard-decks/generate", response_model=FlashcardDeckOut, status_code=201
)
async def generate_flashcards(
    payload: FlashcardGenerateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> FlashcardDeckOut:
    return await study_service.create_flashcards(session, teacher.id, payload)


@router.get("/flashcard-decks", response_model=list[FlashcardDeckOut])
async def list_flashcard_decks(
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[FlashcardDeckOut]:
    return await study_service.list_flashcards(session, teacher.id, limit)


@router.get("/flashcard-decks/{deck_id}", response_model=FlashcardDeckOut)
async def get_flashcard_deck(
    deck_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> FlashcardDeckOut:
    return await study_service.get_flashcards(session, deck_id, teacher.id)


@router.patch("/flashcard-decks/{deck_id}", response_model=FlashcardDeckOut)
async def patch_flashcard_deck(
    deck_id: uuid.UUID,
    payload: FlashcardDeckUpdateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> FlashcardDeckOut:
    return await study_service.update_flashcards(
        session, deck_id, teacher.id, payload
    )


@router.patch(
    "/flashcard-decks/{deck_id}/cards/{card_id}", response_model=FlashcardDeckOut
)
async def review_flashcard(
    deck_id: uuid.UUID,
    card_id: str,
    payload: FlashcardReviewRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> FlashcardDeckOut:
    return await study_service.review_flashcard(
        session, deck_id, card_id, teacher.id, payload
    )


@router.delete("/flashcard-decks/{deck_id}", status_code=204)
async def remove_flashcard_deck(
    deck_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await study_service.delete_flashcards(session, deck_id, teacher.id)


# ---------------------------------------------------------------------------
# Practice quizzes
# ---------------------------------------------------------------------------


@router.post("/quizzes/generate", response_model=PracticeQuizOut, status_code=201)
async def generate_quiz(
    payload: QuizGenerateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> PracticeQuizOut:
    return await study_service.create_quiz(session, teacher.id, payload)


@router.get("/quizzes", response_model=list[PracticeQuizOut])
async def list_quizzes(
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[PracticeQuizOut]:
    return await study_service.list_quizzes(session, teacher.id, limit)


@router.get("/quizzes/{quiz_id}", response_model=PracticeQuizOut)
async def get_quiz(
    quiz_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> PracticeQuizOut:
    return await study_service.get_quiz(session, quiz_id, teacher.id)


@router.delete("/quizzes/{quiz_id}", status_code=204)
async def remove_quiz(
    quiz_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> None:
    await study_service.delete_quiz(session, quiz_id, teacher.id)


@router.post("/quizzes/{quiz_id}/attempts", response_model=QuizAttemptOut, status_code=201)
async def create_quiz_attempt(
    quiz_id: uuid.UUID,
    payload: QuizAttemptCreateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> QuizAttemptOut:
    return await study_service.submit_quiz_attempt(
        session, quiz_id, teacher.id, payload
    )


@router.get("/quizzes/{quiz_id}/attempts", response_model=list[QuizAttemptOut])
async def get_quiz_attempts(
    quiz_id: uuid.UUID, teacher: CurrentTeacher, session: SessionDep
) -> list[QuizAttemptOut]:
    return await study_service.list_quiz_attempts(session, quiz_id, teacher.id)
