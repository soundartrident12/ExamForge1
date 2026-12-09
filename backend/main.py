from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

from fastapi import (
    BackgroundTasks,
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

import generation_service
import storage_service
from ai_generator import AIConfigurationError, get_generator
from config import settings
from database import AsyncSessionLocal, dispose_db, get_session, init_db
from logo_service import (
    MAX_LOGO_BYTES,
    detect_logo_mime,
    encode_logo_data,
)
from generation_service import (
    GenerationStateError,
    answer_key_response,
    answer_out,
    initial_progress,
    paper_detail,
    paper_summary,
    question_out,
    regenerate_question,
    run_paper_generation,
    update_question,
)
from models import Document, DocumentUnit, Question, QuestionPaper
from storage_service import (
    ANSWER_KEY_PDF,
    QUESTION_DOCX,
    QUESTION_PDF,
    StorageError,
)
from pdf_service import (
    PdfValidationError,
    extract_pdf,
)
from schemas import (
    AnswerKeyResponse,
    DocumentResponse,
    ErrorResponse,
    HealthResponse,
    PaperCreateRequest,
    PaperCreatedOut,
    PaperDetail,
    PaperStatusOut,
    PaperSummary,
    RegenerateRequest,
    RegenerateResponse,
    QuestionUpdateRequest,
    QuestionWithAnswerOut,
    UnitSummary,
)
from unit_splitter import UnitSegmentationError, segment_units
from sse import subscribe, unsubscribe

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger(__name__)

APP_VERSION = "1.0.0"


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.ensure_directories()
    await init_db()
    async with AsyncSessionLocal() as session:
        try:
            migrated = await storage_service.migrate_legacy_documents(session)
            if any(migrated.values()):
                logger.info("Storage migration summary: %s", migrated)
        except Exception:  # noqa: BLE001 - never block startup on a migration
            logger.exception("Legacy storage migration failed; data preserved")
    await generation_service.recover_interrupted_papers()
    logger.info(
        "Application started | AI mode=%s | model=%s | OpenRouter configured=%s",
        settings.ai_mode,
        settings.openrouter_model,
        settings.openrouter_configured,
    )
    yield
    await dispose_db()


app = FastAPI(
    title=settings.app_name,
    version=APP_VERSION,
    description=(
        "Upload a Units 1-5 syllabus PDF and generate a 90-mark university-style "
        "question paper plus a complete answer key."
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)


@app.exception_handler(PdfValidationError)
async def pdf_validation_handler(_: Request, exc: PdfValidationError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": str(exc)})


@app.exception_handler(UnitSegmentationError)
async def unit_segmentation_handler(_: Request, exc: UnitSegmentationError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": str(exc)})


@app.exception_handler(GenerationStateError)
async def generation_state_handler(_: Request, exc: GenerationStateError) -> JSONResponse:
    return JSONResponse(status_code=409, content={"detail": str(exc)})


SessionDep = Annotated[AsyncSession, Depends(get_session)]


def _clean_optional(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


async def _read_logo(logo: UploadFile | None) -> str | None:
    """Validate an optional logo upload and return a persisted data URL."""
    if logo is None:
        return None

    contents = await logo.read()
    await logo.close()
    if not contents:
        return None
    if len(contents) > MAX_LOGO_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Logo exceeds the 2 MB limit. Choose a smaller image.",
        )
    mime_type = detect_logo_mime(contents)
    if mime_type is None:
        raise HTTPException(
            status_code=415,
            detail="Logo must be a PNG, JPG/JPEG, or WEBP image.",
        )
    return encode_logo_data(contents, mime_type)


_DIFFICULTIES = {"easy": "Easy", "balanced": "Balanced", "hard": "Hard"}


def _normalise_difficulty(value: str | None) -> str:
    cleaned = _clean_optional(value)
    if cleaned is None:
        return "Balanced"
    normalised = _DIFFICULTIES.get(cleaned.casefold())
    if normalised is None:
        raise HTTPException(
            status_code=422,
            detail="Difficulty must be Easy, Balanced, or Hard.",
        )
    return normalised


def _subject_fallback(filename: str) -> str:
    stem = Path(filename).stem
    stem = re.sub(r"[_-]+", " ", stem).strip()
    return stem[:200] or "Examination Subject"


async def _load_paper(session: AsyncSession, paper_id: uuid.UUID) -> QuestionPaper:
    statement = (
        select(QuestionPaper)
        .where(QuestionPaper.id == paper_id)
        .options(selectinload(QuestionPaper.document))
    )
    paper = (await session.execute(statement)).scalar_one_or_none()
    if paper is None:
        raise HTTPException(status_code=404, detail="Question paper not found")
    return paper


async def _load_questions(
    session: AsyncSession, paper_id: uuid.UUID, *, with_answers: bool = False
) -> list[Question]:
    statement = select(Question).where(Question.paper_id == paper_id)
    if with_answers:
        statement = statement.options(selectinload(Question.answer))
    statement = statement.order_by(Question.question_number, Question.variant)
    return list((await session.execute(statement)).scalars())


@app.get("/", tags=["meta"])
async def root() -> dict[str, str]:
    return {
        "name": settings.app_name,
        "version": APP_VERSION,
        "docs": "/docs",
        "health": "/api/health",
    }


@app.get("/api/health", response_model=HealthResponse, tags=["meta"])
async def health() -> HealthResponse:
    database_ok = True
    try:
        async with AsyncSessionLocal() as session:
            await session.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001
        logger.exception("Database health check failed")
        database_ok = False
    return HealthResponse(
        status="ok" if database_ok else "degraded",
        database=database_ok,
        openrouter_configured=settings.openrouter_configured,
        groq_configured=settings.groq_configured,
        provider_configured=settings.any_provider_configured,
        ai_mode=settings.ai_mode,
        model=settings.openrouter_model,
        version=APP_VERSION,
    )


@app.post(
    "/api/upload",
    response_model=DocumentResponse,
    tags=["documents"],
    status_code=status.HTTP_201_CREATED,
)
@app.post(
    "/api/documents",
    response_model=DocumentResponse,
    include_in_schema=False,
    status_code=status.HTTP_201_CREATED,
)
async def upload_document(
    session: SessionDep,
    file: Annotated[UploadFile, File(description="Text-based PDF syllabus")],
    subject_name: Annotated[str | None, Form()] = None,
    course_code: Annotated[str | None, Form()] = None,
    exam_date: Annotated[str | None, Form()] = None,
    duration: Annotated[str | None, Form()] = None,
    max_marks: Annotated[int, Form()] = 90,
    difficulty: Annotated[str | None, Form()] = None,
    institution_name: Annotated[str | None, Form()] = None,
    exam_title: Annotated[str | None, Form()] = None,
    logo: Annotated[
        UploadFile | None,
        File(description="Optional institution logo (PNG, JPG/JPEG or WEBP; max 2 MB)"),
    ] = None,
) -> DocumentResponse:
    filename = file.filename or "syllabus.pdf"
    if not filename.casefold().endswith(".pdf"):
        raise HTTPException(status_code=415, detail="Only PDF files are accepted.")
    if max_marks != 90:
        raise HTTPException(status_code=422, detail="This question paper pattern is fixed at 90 marks.")
    selected_difficulty = _normalise_difficulty(difficulty)
    logo_data = await _read_logo(logo)

    contents = await file.read()
    await file.close()
    if not contents:
        raise HTTPException(status_code=422, detail="The uploaded file is empty.")
    if len(contents) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"PDF exceeds the {settings.max_upload_mb} MB upload limit.",
        )
    if not contents.startswith(b"%PDF"):
        raise HTTPException(status_code=415, detail="The file is not a valid PDF.")

    stored = await asyncio.to_thread(storage_service.save_syllabus_pdf, contents)

    try:
        extracted = await asyncio.to_thread(
            extract_pdf, stored.absolute_path, settings.max_pdf_pages
        )
        segmentation = await segment_units(extracted)
        generator = get_generator()
        topic_results = {}
        for detected_unit in segmentation.units:
            topic_results[detected_unit.unit_number] = await generator.extract_topics(
                detected_unit.unit_number,
                detected_unit.title or f"Unit {detected_unit.unit_number}",
                detected_unit.content,
            )
    except (PdfValidationError, UnitSegmentationError):
        storage_service.remove_file(stored.absolute_path)
        raise
    except Exception as exc:  # noqa: BLE001
        storage_service.remove_file(stored.absolute_path)
        logger.exception("PDF ingestion failed for %s", filename)
        raise HTTPException(status_code=422, detail=f"Could not parse the PDF: {exc}") from exc

    document = Document(
        original_filename=filename[:255],
        stored_path=stored.relative_path,
        relative_file_path=stored.relative_path,
        stored_filename=stored.stored_filename,
        mime_type=stored.mime_type,
        sha256=hashlib.sha256(contents).hexdigest(),
        file_size=stored.file_size,
        page_count=extracted.page_count,
        subject_name=_clean_optional(subject_name) or _subject_fallback(filename),
        course_code=_clean_optional(course_code),
        exam_date=_clean_optional(exam_date),
        duration=_clean_optional(duration) or "3 Hours",
        max_marks=90,
        difficulty=selected_difficulty,
        institution_name=_clean_optional(institution_name) or settings.default_institution_name,
        exam_title=_clean_optional(exam_title) or settings.default_exam_title,
        logo_data=logo_data,
        raw_text=extracted.full_text,
        segmentation_method=segmentation.method,
        warnings=segmentation.warnings,
    )
    for unit in sorted(segmentation.units, key=lambda item: item.unit_number):
        document.units.append(
            DocumentUnit(
                unit_number=unit.unit_number,
                title=unit.title or f"Unit {unit.unit_number}",
                content=unit.content,
                page_start=unit.page_start,
                page_end=unit.page_end,
                char_count=unit.char_count,
                topics=[
                    {
                        "title": topic.title,
                        "subtopics": topic.subtopics,
                    }
                    for topic in topic_results[unit.unit_number].topics
                ],
            )
        )
    session.add(document)
    await session.commit()
    await session.refresh(document, attribute_names=["units"])
    logger.info(
        "Uploaded %s | pages=%s | units=%s | method=%s",
        filename,
        extracted.page_count,
        [unit.unit_number for unit in document.units],
        segmentation.method,
    )
    return DocumentResponse(
        document_id=document.id,
        original_filename=document.original_filename,
        page_count=document.page_count,
        subject_name=document.subject_name,
        course_code=document.course_code,
        exam_date=document.exam_date,
        duration=document.duration,
        max_marks=document.max_marks,
        difficulty=document.difficulty,
        institution_name=document.institution_name,
        exam_title=document.exam_title,
        logo_data=document.logo_data,
        segmentation_method=document.segmentation_method,
        warnings=document.warnings or [],
        units=[
            UnitSummary(
                unit_number=unit.unit_number,
                title=unit.title,
                char_count=unit.char_count,
                page_start=unit.page_start,
                page_end=unit.page_end,
                topics=unit.topics or [],
            )
            for unit in sorted(document.units, key=lambda item: item.unit_number)
        ],
        created_at=document.created_at,
    )


@app.post(
    "/api/papers",
    response_model=PaperCreatedOut,
    tags=["papers"],
    status_code=status.HTTP_202_ACCEPTED,
)
async def create_paper(
    payload: PaperCreateRequest,
    background_tasks: BackgroundTasks,
    session: SessionDep,
) -> PaperCreatedOut:
    statement = (
        select(Document)
        .where(Document.id == payload.document_id)
        .options(selectinload(Document.units))
    )
    document = (await session.execute(statement)).scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Uploaded document not found")
    if sorted(unit.unit_number for unit in document.units) != [1, 2, 3, 4, 5]:
        raise HTTPException(
            status_code=422,
            detail="The document must contain detectable Units 1 through 5.",
        )
    available_units = {unit.unit_number: unit for unit in document.units}
    selected_units = sorted(set(payload.selected_units or available_units))
    if not selected_units or not set(selected_units).issubset(available_units):
        raise HTTPException(status_code=422, detail="Select at least one detected unit.")
    selected_unit_rows = [available_units[number] for number in selected_units]
    selected_topics = {
        str(unit): list(dict.fromkeys(topics))
        for unit, topics in (payload.selected_topics or {}).items()
        if int(unit) in selected_units
    }
    if payload.selected_topics is None:
        selected_topics = {
            str(unit.unit_number): [
                topic["title"]
                for topic in (unit.topics or [])
            ]
            for unit in selected_unit_rows
        }
    selected_topics = {
        str(unit): topics
        for unit, topics in selected_topics.items()
        if topics
    }
    if not selected_topics:
        raise HTTPException(status_code=422, detail="Select at least one topic or subtopic.")
    max_marks = 18 * len(selected_units)

    paper = QuestionPaper(
        document_id=document.id,
        subject_name=_clean_optional(payload.subject_name)
        or document.subject_name
        or _subject_fallback(document.original_filename),
        course_code=_clean_optional(payload.course_code) or document.course_code,
        exam_date=_clean_optional(payload.exam_date) or document.exam_date,
        duration=_clean_optional(payload.duration) or document.duration or "3 Hours",
        max_marks=max_marks,
        difficulty=payload.difficulty or document.difficulty or "Balanced",
        institution_name=_clean_optional(payload.institution_name)
        or document.institution_name
        or settings.default_institution_name,
        exam_title=_clean_optional(payload.exam_title)
        or document.exam_title
        or settings.default_exam_title,
        logo_data=document.logo_data,
        selected_units=selected_units,
        selected_topics=selected_topics,
        status="queued",
        progress=initial_progress(
            [unit for unit in document.units if unit.unit_number in selected_units]
        ),
        model_name="mock-generator" if settings.ai_mode == "mock" else settings.openrouter_model,
    )
    session.add(paper)
    await session.commit()
    await session.refresh(paper)
    background_tasks.add_task(run_paper_generation, paper.id)
    return PaperCreatedOut(
        paper_id=paper.id,
        status=paper.status,
        message="Generation queued. Poll /api/papers/{paper_id}/status for progress.",
    )


@app.get("/api/papers", response_model=list[PaperSummary], tags=["papers"])
async def list_papers(
    session: SessionDep,
    limit: int = Query(default=20, ge=1, le=100),
) -> list[PaperSummary]:
    rows = (
        await session.execute(
            select(QuestionPaper)
            .order_by(QuestionPaper.created_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [paper_summary(paper) for paper in rows]


@app.get("/api/papers/{paper_id}", response_model=PaperDetail, tags=["papers"])
async def get_paper(paper_id: uuid.UUID, session: SessionDep) -> PaperDetail:
    paper = await _load_paper(session, paper_id)
    questions = await _load_questions(session, paper_id)
    return paper_detail(paper, questions)


@app.get(
    "/api/papers/{paper_id}/status",
    response_model=PaperStatusOut,
    tags=["papers"],
)
async def get_paper_status(paper_id: uuid.UUID, session: SessionDep) -> PaperStatusOut:
    paper = await _load_paper(session, paper_id)
    return PaperStatusOut(
        id=paper.id,
        status=paper.status,
        progress=paper_detail(paper, []).progress,
        error_message=paper.error_message,
    )


@app.get("/api/papers/{paper_id}/stream", tags=["papers"])
async def stream_paper(paper_id: uuid.UUID, session: SessionDep) -> StreamingResponse:
    paper = await _load_paper(session, paper_id)
    queue = subscribe(paper_id)
    questions = await _load_questions(session, paper_id, with_answers=True)

    def question_payload(question: Question) -> dict:
        return {
            "question": question_out(question).model_dump(mode="json"),
            "answer": answer_out(question).model_dump(mode="json"),
        }

    completed_units: dict[int, list[dict]] = {}
    for question in questions:
        completed_units.setdefault(question.unit_number, []).append(question_payload(question))

    async def events():
        try:
            for unit_number in sorted(completed_units):
                yield (
                    "event: unit_completed\n"
                    f"data: {json.dumps({'unit_number': unit_number, 'questions': completed_units[unit_number], 'replay': True})}\n\n"
                ).encode()
            if paper.status == "ready":
                yield (
                    "event: paper_completed\n"
                    f"data: {json.dumps({'paper_id': str(paper.id), 'max_marks': paper.max_marks, 'replay': True})}\n\n"
                ).encode()
            elif paper.status == "failed":
                yield (
                    "event: paper_failed\n"
                    f"data: {json.dumps({'paper_id': str(paper.id), 'message': paper.error_message or 'Generation failed', 'replay': True})}\n\n"
                ).encode()
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15)
                except asyncio.TimeoutError:
                    yield b": keep-alive\n\n"
                    continue
                yield (
                    f"event: {event['event']}\n"
                    f"data: {json.dumps(event['data'])}\n\n"
                ).encode()
                if event["event"] in ("paper_completed", "paper_failed"):
                    break
        finally:
            unsubscribe(paper_id, queue)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get(
    "/api/papers/{paper_id}/answer-key",
    response_model=AnswerKeyResponse,
    tags=["papers"],
)
async def get_answer_key(paper_id: uuid.UUID, session: SessionDep) -> AnswerKeyResponse:
    paper = await _load_paper(session, paper_id)
    if paper.status != "ready":
        raise HTTPException(status_code=409, detail="The answer key is not ready yet.")
    questions = await _load_questions(session, paper_id, with_answers=True)
    return answer_key_response(paper, questions)


@app.post(
    "/api/papers/{paper_id}/retry",
    response_model=PaperCreatedOut,
    tags=["papers"],
    status_code=status.HTTP_202_ACCEPTED,
)
async def retry_paper(
    paper_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: SessionDep,
) -> PaperCreatedOut:
    statement = (
        select(QuestionPaper)
        .where(QuestionPaper.id == paper_id)
        .options(selectinload(QuestionPaper.document).selectinload(Document.units))
    )
    paper = (await session.execute(statement)).scalar_one_or_none()
    if paper is None:
        raise HTTPException(status_code=404, detail="Question paper not found")
    if paper.status == "processing":
        raise HTTPException(status_code=409, detail="Generation is already running.")
    if paper.status != "failed":
        raise HTTPException(
            status_code=409,
            detail="Only failed papers can be retried. Ready papers can be edited question by question.",
        )

    selected_units = paper.selected_units or [
        unit.unit_number for unit in paper.document.units
    ]
    progress = dict(paper.progress or {})
    unit_rows = [dict(row) for row in progress.get("units", [])]
    seen = {row.get("unit") for row in unit_rows}
    for unit in paper.document.units:
        if unit.unit_number in selected_units and unit.unit_number not in seen:
            unit_rows.append(
                {
                    "unit": unit.unit_number,
                    "title": unit.title,
                    "status": "pending",
                    "error": None,
                }
            )
    unit_rows.sort(key=lambda row: row.get("unit") or 0)
    for row in unit_rows:
        if row.get("unit") in selected_units:
            # Completed units keep their "done" status; failed/pending retry.
            if row.get("status") != "done":
                row["status"] = "pending"
                row["error"] = None

    paper.status = "queued"
    paper.error_message = None
    paper.question_paper_pdf_path = None
    paper.answer_key_pdf_path = None
    paper.started_at = None
    paper.completed_at = None
    paper.progress = {
        "stage": "queued",
        "percent": 0,
        "message": "Retrying failed units only",
        "units": unit_rows,
    }
    await session.commit()
    background_tasks.add_task(run_paper_generation, paper.id)
    return PaperCreatedOut(
        paper_id=paper.id,
        status=paper.status,
        message="Retrying failed units. Completed units are kept.",
    )


@app.post(
    "/api/papers/{paper_id}/questions/{question_number}/regenerate",
    response_model=RegenerateResponse,
    tags=["papers"],
)
async def regenerate_endpoint(
    paper_id: uuid.UUID,
    question_number: int,
    payload: RegenerateRequest,
    session: SessionDep,
) -> RegenerateResponse:
    try:
        question = await regenerate_question(
            session, paper_id, question_number, payload.variant
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except AIConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        logger.exception("Question regeneration failed")
        raise HTTPException(status_code=502, detail=f"Regeneration failed: {exc}") from exc
    return RegenerateResponse(
        question=question_out(question),
        answer=answer_out(question),
        message="Question and answer key updated.",
    )


@app.patch(
    "/api/papers/{paper_id}/questions/{question_number}",
    response_model=RegenerateResponse,
    tags=["papers"],
)
async def edit_question_endpoint(
    paper_id: uuid.UUID,
    question_number: int,
    payload: QuestionUpdateRequest,
    session: SessionDep,
) -> RegenerateResponse:
    try:
        question = await update_question(
            session, paper_id, question_number, payload, payload.variant
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except GenerationStateError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return RegenerateResponse(
        question=question_out(question),
        answer=answer_out(question),
        message="Question updated.",
    )


@app.patch(
    "/api/papers/{paper_id}/answer-key/{question_number}",
    response_model=RegenerateResponse,
    tags=["papers"],
)
async def edit_answer_key_endpoint(
    paper_id: uuid.UUID,
    question_number: int,
    payload: QuestionUpdateRequest,
    session: SessionDep,
) -> RegenerateResponse:
    if payload.answer is None:
        raise HTTPException(status_code=422, detail="Answer-key changes require an answer object.")
    try:
        question = await update_question(
            session, paper_id, question_number, payload, payload.variant
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except GenerationStateError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return RegenerateResponse(
        question=question_out(question),
        answer=answer_out(question),
        message="Answer key updated.",
    )


async def _serve_paper_document(
    paper_id: uuid.UUID,
    session: AsyncSession,
    document_type: str,
) -> FileResponse:
    paper = await _load_paper(session, paper_id)
    if paper.status != "ready":
        raise HTTPException(
            status_code=409, detail="The generated documents are not ready yet."
        )
    try:
        documents = await generation_service.ensure_documents(session, paper)
    except GenerationStateError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    row = documents.get(document_type)
    path = storage_service.resolved_if_present(row)
    if row is None or path is None:
        raise HTTPException(
            status_code=404, detail="The requested document file is missing."
        )
    return FileResponse(
        path,
        media_type=row.mime_type,
        filename=row.original_filename,
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/papers/{paper_id}/download/pdf", tags=["downloads"])
async def download_paper_pdf(
    paper_id: uuid.UUID, session: SessionDep
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, QUESTION_PDF)


@app.get("/api/papers/{paper_id}/download/docx", tags=["downloads"])
async def download_paper_docx(
    paper_id: uuid.UUID, session: SessionDep
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, QUESTION_DOCX)


@app.get("/api/papers/{paper_id}/download/answer-key", tags=["downloads"])
async def download_paper_answer_key(
    paper_id: uuid.UUID, session: SessionDep
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, ANSWER_KEY_PDF)


@app.get("/api/syllabus/{syllabus_id}/download", tags=["downloads"])
async def download_syllabus(
    syllabus_id: uuid.UUID, session: SessionDep
) -> FileResponse:
    document = await session.get(Document, syllabus_id)
    if document is None:
        raise HTTPException(status_code=404, detail="Syllabus document not found")
    try:
        path = storage_service.resolve_document_path(document.relative_file_path)
    except StorageError as exc:
        raise HTTPException(
            status_code=404, detail="Syllabus file is not available."
        ) from exc
    if not path.is_file():
        raise HTTPException(
            status_code=404, detail="Syllabus file is missing from storage."
        )
    return FileResponse(
        path,
        media_type=document.mime_type or "application/pdf",
        filename=storage_service.safe_upload_filename(document.original_filename),
        headers={"Cache-Control": "no-store"},
    )


# Backward-compatible export routes (older frontend builds still use them).
@app.get("/api/export/{paper_id}/questions", tags=["downloads"])
@app.get("/api/papers/{paper_id}/question-paper.pdf", include_in_schema=False)
async def download_question_paper(
    paper_id: uuid.UUID, session: SessionDep
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, QUESTION_PDF)


@app.get("/api/export/{paper_id}/answers", tags=["downloads"])
@app.get("/api/papers/{paper_id}/answer-key.pdf", include_in_schema=False)
async def download_answer_key(
    paper_id: uuid.UUID, session: SessionDep
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, ANSWER_KEY_PDF)


@app.get("/api/export/{paper_id}/questions.docx", tags=["downloads"])
@app.get("/api/papers/{paper_id}/question-paper.docx", include_in_schema=False)
async def download_question_paper_docx(
    paper_id: uuid.UUID, session: SessionDep
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, QUESTION_DOCX)


@app.delete("/api/papers/{paper_id}", status_code=204, tags=["papers"])
async def delete_paper(paper_id: uuid.UUID, session: SessionDep) -> None:
    paper = await _load_paper(session, paper_id)
    await storage_service.delete_paper_files(session, paper)
    await session.delete(paper)
    await session.commit()
