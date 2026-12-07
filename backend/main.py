from __future__ import annotations

import asyncio
import hashlib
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
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

import generation_service
from ai_generator import AIConfigurationError, get_generator
from config import settings
from database import AsyncSessionLocal, dispose_db, get_session, init_db
from docx_service import build_question_paper_docx, safe_docx_filename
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
from pdf_service import (
    PdfValidationError,
    extract_pdf,
    safe_pdf_filename,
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

    settings.ensure_directories()
    stored_name = f"{uuid.uuid4().hex}.pdf"
    stored_path = settings.upload_dir / stored_name
    await asyncio.to_thread(stored_path.write_bytes, contents)

    try:
        extracted = await asyncio.to_thread(extract_pdf, stored_path, settings.max_pdf_pages)
        segmentation = await segment_units(extracted)
    except (PdfValidationError, UnitSegmentationError):
        stored_path.unlink(missing_ok=True)
        raise
    except Exception as exc:  # noqa: BLE001
        stored_path.unlink(missing_ok=True)
        logger.exception("PDF ingestion failed for %s", filename)
        raise HTTPException(status_code=422, detail=f"Could not parse the PDF: {exc}") from exc

    document = Document(
        original_filename=filename[:255],
        stored_path=str(stored_path),
        sha256=hashlib.sha256(contents).hexdigest(),
        file_size=len(contents),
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

    paper = QuestionPaper(
        document_id=document.id,
        subject_name=_clean_optional(payload.subject_name)
        or document.subject_name
        or _subject_fallback(document.original_filename),
        course_code=_clean_optional(payload.course_code) or document.course_code,
        exam_date=_clean_optional(payload.exam_date) or document.exam_date,
        duration=_clean_optional(payload.duration) or document.duration or "3 Hours",
        max_marks=90,
        difficulty=payload.difficulty or document.difficulty or "Balanced",
        institution_name=_clean_optional(payload.institution_name)
        or document.institution_name
        or settings.default_institution_name,
        exam_title=_clean_optional(payload.exam_title)
        or document.exam_title
        or settings.default_exam_title,
        logo_data=document.logo_data,
        status="queued",
        progress=initial_progress(document.units),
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

    await session.execute(delete(Question).where(Question.paper_id == paper.id))
    paper.status = "queued"
    paper.error_message = None
    paper.question_paper_pdf_path = None
    paper.answer_key_pdf_path = None
    paper.started_at = None
    paper.completed_at = None
    paper.progress = initial_progress(paper.document.units)
    await session.commit()
    background_tasks.add_task(run_paper_generation, paper.id)
    return PaperCreatedOut(
        paper_id=paper.id,
        status=paper.status,
        message="Generation restarted.",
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


async def _pdf_response(
    paper_id: uuid.UUID,
    session: AsyncSession,
    *,
    answer_key: bool,
) -> FileResponse:
    paper = await _load_paper(session, paper_id)
    if paper.status != "ready":
        raise HTTPException(status_code=409, detail="The generated PDFs are not ready yet.")
    try:
        q_path, a_path = await generation_service.ensure_pdfs(session, paper)
    except GenerationStateError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    path = a_path if answer_key else q_path
    if not path.exists():
        raise HTTPException(status_code=500, detail="Generated PDF file is missing.")
    kind = "AnswerKey" if answer_key else "QuestionPaper"
    filename = safe_pdf_filename(paper.subject_name, kind, paper.id)
    return FileResponse(
        path,
        media_type="application/pdf",
        filename=filename,
        headers={"Cache-Control": "no-store"},
    )


@app.get("/api/export/{paper_id}/questions", tags=["downloads"])
@app.get("/api/papers/{paper_id}/question-paper.pdf", include_in_schema=False)
async def download_question_paper(
    paper_id: uuid.UUID, session: SessionDep
) -> FileResponse:
    return await _pdf_response(paper_id, session, answer_key=False)


@app.get("/api/export/{paper_id}/answers", tags=["downloads"])
@app.get("/api/papers/{paper_id}/answer-key.pdf", include_in_schema=False)
async def download_answer_key(
    paper_id: uuid.UUID, session: SessionDep
) -> FileResponse:
    return await _pdf_response(paper_id, session, answer_key=True)


@app.get("/api/export/{paper_id}/questions.docx", tags=["downloads"])
@app.get("/api/papers/{paper_id}/question-paper.docx", include_in_schema=False)
async def download_question_paper_docx(
    paper_id: uuid.UUID, session: SessionDep
) -> FileResponse:
    paper = await _load_paper(session, paper_id)
    if paper.status != "ready":
        raise HTTPException(
            status_code=409, detail="The editable Word paper is not ready yet."
        )
    questions = await _load_questions(session, paper_id)
    if not questions:
        raise HTTPException(status_code=409, detail="No questions are available to export.")
    path = settings.generated_dir / safe_docx_filename(paper.subject_name, paper.id)
    try:
        await asyncio.to_thread(build_question_paper_docx, paper, questions, path)
    except Exception as exc:  # noqa: BLE001
        logger.exception("Word export failed for paper %s", paper_id)
        raise HTTPException(
            status_code=500, detail=f"Could not create the Word document: {exc}"
        ) from exc
    return FileResponse(
        path,
        media_type=(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ),
        filename=safe_docx_filename(paper.subject_name, paper.id),
        headers={"Cache-Control": "no-store"},
    )


@app.delete("/api/papers/{paper_id}", status_code=204, tags=["papers"])
async def delete_paper(paper_id: uuid.UUID, session: SessionDep) -> None:
    paper = await _load_paper(session, paper_id)
    for path_str in (paper.question_paper_pdf_path, paper.answer_key_pdf_path):
        if path_str:
            Path(path_str).unlink(missing_ok=True)
    await session.delete(paper)
    await session.commit()
