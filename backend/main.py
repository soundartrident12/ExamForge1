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
    Response,
    UploadFile,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

import document_outline
import generation_service
import storage_service
from ai_generator import AIConfigurationError, get_generator
from auth import (
    CurrentTeacher,
    bearer_token,
    clear_session_cookie,
    create_session,
    hash_password,
    normalise_email,
    resolve_session,
    revoke_all_sessions,
    revoke_session,
    set_session_cookie,
    verify_password,
)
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
    numbering_plan,
    paper_detail,
    paper_summary,
    question_out,
    regenerate_question,
    run_paper_generation,
    update_question,
)
from models import (
    AuthSession,
    Document,
    DocumentUnit,
    Question,
    QuestionPaper,
    QuestionPattern,
    Teacher,
    VideoGeneration,
)
from storage_service import (
    ANSWER_KEY_DOCX,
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
    AuthResponse,
    DocumentResponse,
    ErrorResponse,
    HealthResponse,
    LoginRequest,
    PaperCreateRequest,
    PaperCreatedOut,
    PaperDetail,
    PaperStatusOut,
    PaperSummary,
    PasswordChangeRequest,
    PatternCreateRequest,
    PatternDefinition,
    PatternOut,
    RegisterRequest,
    RegenerateRequest,
    RegenerateResponse,
    QuestionUpdateRequest,
    QuestionWithAnswerOut,
    SessionOut,
    TeacherOut,
    TeacherUpdateRequest,
    UnitPatternCounts,
    UnitSummary,
    default_pattern,
)
from unit_splitter import UnitSegmentationError, segment_units
from sse import subscribe, unsubscribe
from study_routes import router as study_router
from workspace_routes import router as workspace_router
from video_routes import router as video_router
from workspace_schemas import DocumentOutlineOut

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
            if migrated.get("missing", 0) > 0:
                db_recovered = await generation_service.recover_missing_documents(session)
                if db_recovered:
                    migrated["recovered"] = migrated.get("recovered", 0) + db_recovered
                    migrated["missing"] = max(0, migrated["missing"] - db_recovered)
            if migrated.get("missing", 0) > 0:
                logger.warning("Storage migration summary: %s", migrated)
            elif any(migrated.values()):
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
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "Content-Disposition",
        "Content-Range",
        "Accept-Ranges",
        "X-Total-Count",
    ],
)

# Additive STUDY, AI WORKSPACE, and VIDEO modules. EXAM routes above remain untouched.
app.include_router(study_router)
app.include_router(workspace_router)
app.include_router(video_router)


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


async def _load_paper(
    session: AsyncSession, paper_id: uuid.UUID, teacher_id: uuid.UUID | None = None
) -> QuestionPaper:
    statement = (
        select(QuestionPaper)
        .where(QuestionPaper.id == paper_id)
        .options(selectinload(QuestionPaper.document))
    )
    if teacher_id is not None:
        statement = statement.where(QuestionPaper.teacher_id == teacher_id)
    paper = (await session.execute(statement)).scalar_one_or_none()
    if paper is None:
        raise HTTPException(status_code=404, detail="Question paper not found")
    return paper


async def _load_document(
    session: AsyncSession, document_id: uuid.UUID, teacher_id: uuid.UUID
) -> Document:
    statement = (
        select(Document)
        .where(Document.id == document_id, Document.teacher_id == teacher_id)
        .options(selectinload(Document.units))
    )
    document = (await session.execute(statement)).scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Uploaded document not found")
    return document


def _teacher_out(teacher: Teacher) -> TeacherOut:
    return TeacherOut.model_validate(teacher)


def _pattern_out(pattern: QuestionPattern) -> PatternOut:
    rows = [UnitPatternCounts.model_validate(item) for item in (pattern.per_unit or [])]
    return PatternOut(
        id=pattern.id,
        name=pattern.name,
        duration=pattern.duration,
        difficulty=pattern.difficulty,
        per_unit=rows,
        max_marks=sum(item.total_marks for item in rows),
        is_default=pattern.is_default,
        created_at=pattern.created_at,
        updated_at=pattern.updated_at,
    )


async def _pattern_for_units(
    session: AsyncSession,
    teacher: Teacher,
    payload: PaperCreateRequest,
    units: list[int],
) -> tuple[PatternDefinition, uuid.UUID | None]:
    """Resolve the effective pattern, then restrict it to selected units."""
    pattern_id: uuid.UUID | None = None
    if payload.pattern_id is not None:
        stored = await session.get(QuestionPattern, payload.pattern_id)
        if stored is None or stored.teacher_id != teacher.id:
            raise HTTPException(status_code=404, detail="Saved pattern not found")
        pattern = PatternDefinition(
            name=stored.name,
            duration=stored.duration,
            difficulty=stored.difficulty,
            per_unit=[UnitPatternCounts.model_validate(item) for item in stored.per_unit],
        )
        pattern_id = stored.id
    elif payload.pattern is not None:
        pattern = payload.pattern
    else:
        pattern = default_pattern(units)

    wanted = set(units)
    selected_rows = [item for item in pattern.per_unit if item.unit_number in wanted]
    missing = wanted - {item.unit_number for item in selected_rows}
    if missing:
        raise HTTPException(
            status_code=422,
            detail=(
                "The selected pattern does not define every chosen unit. "
                f"Missing units: {sorted(missing)}"
            ),
        )
    selected_rows.sort(key=lambda item: item.unit_number)
    if not any(item.row_count for item in selected_rows):
        raise HTTPException(
            status_code=422, detail="The pattern must contain at least one question."
        )
    return (
        PatternDefinition(
            name=pattern.name,
            duration=pattern.duration,
            difficulty=pattern.difficulty,
            per_unit=selected_rows,
        ),
        pattern_id,
    )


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


@app.get("/health", response_model=HealthResponse, tags=["meta"])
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


@app.post("/api/auth/register", response_model=AuthResponse, tags=["auth"], status_code=201)
async def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    session: SessionDep,
) -> AuthResponse:
    existing = (
        await session.execute(
            select(Teacher).where(Teacher.email == normalise_email(payload.email))
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    teacher_count = (await session.execute(select(Teacher.id).limit(1))).first()
    first_account = teacher_count is None

    teacher = Teacher(
        email=normalise_email(payload.email),
        password_hash=hash_password(payload.password),
        full_name=_clean_optional(payload.full_name),
        default_institution_name=settings.default_institution_name,
        default_exam_title=settings.default_exam_title,
        default_duration="3 Hours",
        default_difficulty="Balanced",
    )
    session.add(teacher)
    await session.flush()

    # Preserve pre-authentication local data for the first teacher account.
    if first_account:
        for model in (Document, QuestionPaper):
            rows = (await session.execute(select(model).where(model.teacher_id.is_(None)))).scalars()
            for row in rows:
                row.teacher_id = teacher.id

    await session.commit()
    await session.refresh(teacher)
    token, _ = await create_session(session, teacher, request)
    set_session_cookie(response, token)
    return AuthResponse(teacher=_teacher_out(teacher))


@app.post("/api/auth/login", response_model=AuthResponse, tags=["auth"])
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    session: SessionDep,
) -> AuthResponse:
    teacher = (
        await session.execute(
            select(Teacher).where(Teacher.email == normalise_email(payload.email))
        )
    ).scalar_one_or_none()
    if teacher is None or not verify_password(payload.password, teacher.password_hash):
        raise HTTPException(status_code=401, detail="Incorrect email or password.")
    if not teacher.is_active:
        raise HTTPException(status_code=403, detail="This account has been deactivated.")
    token, _ = await create_session(session, teacher, request)
    set_session_cookie(response, token)
    return AuthResponse(teacher=_teacher_out(teacher))


@app.post("/api/auth/logout", status_code=204, tags=["auth"])
async def logout(
    request: Request,
    response: Response,
    session: SessionDep,
) -> Response:
    row = getattr(request.state, "auth_session", None)
    if row is not None:
        await revoke_session(session, row)
    clear_session_cookie(response)
    response.status_code = 204
    return response


@app.get("/api/auth/me", response_model=AuthResponse, tags=["auth"])
async def me(teacher: CurrentTeacher) -> AuthResponse:
    return AuthResponse(teacher=_teacher_out(teacher))


@app.patch("/api/auth/profile", response_model=AuthResponse, tags=["auth"])
async def update_profile(
    payload: TeacherUpdateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> AuthResponse:
    fields = payload.model_fields_set
    if "email" in fields and payload.email:
        clash = (
            await session.execute(
                select(Teacher).where(
                    Teacher.email == normalise_email(payload.email),
                    Teacher.id != teacher.id,
                )
            )
        ).scalar_one_or_none()
        if clash is not None:
            raise HTTPException(status_code=409, detail="That email is already in use.")
        teacher.email = normalise_email(payload.email)
    if "full_name" in fields:
        teacher.full_name = _clean_optional(payload.full_name)
    if "default_institution_name" in fields:
        teacher.default_institution_name = _clean_optional(payload.default_institution_name)
    if "default_exam_title" in fields:
        teacher.default_exam_title = _clean_optional(payload.default_exam_title)
    if "default_duration" in fields and payload.default_duration:
        teacher.default_duration = payload.default_duration
    if "default_difficulty" in fields and payload.default_difficulty:
        teacher.default_difficulty = payload.default_difficulty
    await session.commit()
    await session.refresh(teacher)
    return AuthResponse(teacher=_teacher_out(teacher))


@app.post("/api/auth/password", status_code=204, tags=["auth"])
async def change_password(
    payload: PasswordChangeRequest,
    request: Request,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> Response:
    if not verify_password(payload.current_password, teacher.password_hash):
        raise HTTPException(status_code=400, detail="The current password is incorrect.")
    teacher.password_hash = hash_password(payload.new_password)
    teacher.auth_version += 1
    current = getattr(request.state, "auth_session", None)
    if current is not None:
        current.auth_version = teacher.auth_version
    await session.flush()
    await revoke_all_sessions(
        session, teacher.id, keep_id=current.id if current else None
    )
    return Response(status_code=204)


@app.get("/api/auth/sessions", response_model=list[SessionOut], tags=["auth"])
async def list_sessions(
    request: Request, teacher: CurrentTeacher, session: SessionDep
) -> list[SessionOut]:
    current = getattr(request.state, "auth_session", None)
    rows = (
        await session.execute(
            select(AuthSession)
            .where(
                AuthSession.teacher_id == teacher.id,
                AuthSession.revoked_at.is_(None),
            )
            .order_by(AuthSession.created_at.desc())
        )
    ).scalars()
    return [
        SessionOut(
            id=row.id,
            created_at=row.created_at,
            expires_at=row.expires_at,
            last_used_at=row.last_used_at,
            user_agent=row.user_agent,
            ip_address=row.ip_address,
            current=current is not None and row.id == current.id,
        )
        for row in rows
    ]


@app.delete("/api/auth/sessions/{session_id}", status_code=204, tags=["auth"])
async def revoke_teacher_session(
    session_id: uuid.UUID,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> None:
    row = await session.get(AuthSession, session_id)
    if row is None or row.teacher_id != teacher.id:
        raise HTTPException(status_code=404, detail="Session not found")
    if row.revoked_at is None:
        await revoke_session(session, row)


@app.get("/api/patterns", response_model=list[PatternOut], tags=["patterns"])
async def list_patterns(
    teacher: CurrentTeacher, session: SessionDep
) -> list[PatternOut]:
    rows = (
        await session.execute(
            select(QuestionPattern)
            .where(QuestionPattern.teacher_id == teacher.id)
            .order_by(QuestionPattern.is_default.desc(), QuestionPattern.updated_at.desc())
        )
    ).scalars()
    return [_pattern_out(row) for row in rows]


@app.post("/api/patterns", response_model=PatternOut, tags=["patterns"], status_code=201)
async def create_pattern(
    payload: PatternCreateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> PatternOut:
    if payload.is_default:
        rows = (
            await session.execute(
                select(QuestionPattern).where(
                    QuestionPattern.teacher_id == teacher.id,
                    QuestionPattern.is_default.is_(True),
                )
            )
        ).scalars()
        for row in rows:
            row.is_default = False
    pattern = QuestionPattern(
        teacher_id=teacher.id,
        name=payload.name.strip(),
        duration=_clean_optional(payload.duration) or teacher.default_duration,
        difficulty=payload.difficulty or teacher.default_difficulty,
        per_unit=[item.model_dump() for item in payload.per_unit],
        is_default=payload.is_default,
    )
    session.add(pattern)
    await session.commit()
    await session.refresh(pattern)
    return _pattern_out(pattern)


@app.put("/api/patterns/{pattern_id}", response_model=PatternOut, tags=["patterns"])
async def update_pattern(
    pattern_id: uuid.UUID,
    payload: PatternCreateRequest,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> PatternOut:
    pattern = await session.get(QuestionPattern, pattern_id)
    if pattern is None or pattern.teacher_id != teacher.id:
        raise HTTPException(status_code=404, detail="Saved pattern not found")
    if payload.is_default:
        rows = (
            await session.execute(
                select(QuestionPattern).where(
                    QuestionPattern.teacher_id == teacher.id,
                    QuestionPattern.is_default.is_(True),
                    QuestionPattern.id != pattern.id,
                )
            )
        ).scalars()
        for row in rows:
            row.is_default = False
    pattern.name = payload.name.strip()
    pattern.duration = _clean_optional(payload.duration) or pattern.duration
    pattern.difficulty = payload.difficulty or pattern.difficulty
    pattern.per_unit = [item.model_dump() for item in payload.per_unit]
    pattern.is_default = payload.is_default
    await session.commit()
    await session.refresh(pattern)
    return _pattern_out(pattern)


@app.delete("/api/patterns/{pattern_id}", status_code=204, tags=["patterns"])
async def delete_pattern(
    pattern_id: uuid.UUID,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> None:
    pattern = await session.get(QuestionPattern, pattern_id)
    if pattern is None or pattern.teacher_id != teacher.id:
        raise HTTPException(status_code=404, detail="Saved pattern not found")
    await session.delete(pattern)
    await session.commit()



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
    teacher: CurrentTeacher,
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
    if max_marks < 1 or max_marks > 1000:
        raise HTTPException(status_code=422, detail="Max marks must be between 1 and 1000.")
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
        teacher_id=teacher.id,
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
        duration=_clean_optional(duration) or teacher.default_duration or "3 Hours",
        max_marks=max_marks,
        difficulty=selected_difficulty,
        institution_name=_clean_optional(institution_name)
        or teacher.default_institution_name
        or settings.default_institution_name,
        exam_title=_clean_optional(exam_title)
        or teacher.default_exam_title
        or settings.default_exam_title,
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


@app.get("/api/documents", response_model=list[DocumentResponse], tags=["documents"])
async def list_documents(
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: int = Query(default=50, ge=1, le=200),
) -> list[DocumentResponse]:
    rows = (
        await session.execute(
            select(Document)
            .where(Document.teacher_id == teacher.id)
            .options(selectinload(Document.units))
            .order_by(Document.created_at.desc())
            .limit(limit)
        )
    ).scalars()
    return [
        DocumentResponse(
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
        for document in rows
    ]


@app.get(
    "/api/documents/{document_id}/outline",
    response_model=DocumentOutlineOut,
    tags=["documents"],
)
async def get_document_outline(
    document_id: uuid.UUID,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> DocumentOutlineOut:
    document = await _load_document(session, document_id, teacher.id)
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
    return await asyncio.to_thread(
        document_outline.build_document_outline, document, path
    )


@app.delete("/api/syllabus/{syllabus_id}", status_code=204, tags=["documents"])
async def delete_syllabus(
    syllabus_id: uuid.UUID,
    teacher: CurrentTeacher,
    session: SessionDep,
) -> None:
    document = await _load_document(session, syllabus_id, teacher.id)
    try:
        path = storage_service.resolve_document_path(document.relative_file_path)
        storage_service.remove_file(path)
    except StorageError:
        pass
    await session.delete(document)
    await session.commit()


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
    teacher: CurrentTeacher,
) -> PaperCreatedOut:
    document = await _load_document(session, payload.document_id, teacher.id)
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

    pattern, pattern_id = await _pattern_for_units(
        session, teacher, payload, selected_units
    )
    max_marks = pattern.total_marks

    paper = QuestionPaper(
        document_id=document.id,
        teacher_id=teacher.id,
        pattern_id=pattern_id,
        subject_name=_clean_optional(payload.subject_name)
        or document.subject_name
        or _subject_fallback(document.original_filename),
        course_code=_clean_optional(payload.course_code) or document.course_code,
        exam_date=_clean_optional(payload.exam_date) or document.exam_date,
        duration=(
            _clean_optional(payload.duration)
            or pattern.duration
            or document.duration
            or teacher.default_duration
            or "3 Hours"
        ),
        max_marks=max_marks,
        difficulty=(
            payload.difficulty
            or pattern.difficulty
            or document.difficulty
            or teacher.default_difficulty
            or "Balanced"
        ),
        institution_name=_clean_optional(payload.institution_name)
        or document.institution_name
        or teacher.default_institution_name
        or settings.default_institution_name,
        exam_title=_clean_optional(payload.exam_title)
        or document.exam_title
        or teacher.default_exam_title
        or settings.default_exam_title,
        logo_data=document.logo_data,
        selected_units=selected_units,
        selected_topics=selected_topics,
        per_unit_pattern=[item.model_dump() for item in pattern.per_unit],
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
    teacher: CurrentTeacher,
    session: SessionDep,
    limit: int = Query(default=20, ge=1, le=100),
    q: str | None = Query(default=None, max_length=120),
    paper_status: str | None = Query(default=None, alias="status", max_length=20),
) -> list[PaperSummary]:
    statement = select(QuestionPaper).where(QuestionPaper.teacher_id == teacher.id)
    if paper_status:
        statement = statement.where(QuestionPaper.status == paper_status)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        statement = statement.where(
            QuestionPaper.subject_name.ilike(pattern)
            | QuestionPaper.course_code.ilike(pattern)
            | QuestionPaper.exam_title.ilike(pattern)
        )
    rows = (
        await session.execute(
            statement.order_by(QuestionPaper.created_at.desc()).limit(limit)
        )
    ).scalars()
    return [paper_summary(paper) for paper in rows]


@app.post(
    "/api/papers/{paper_id}/duplicate",
    response_model=PaperCreatedOut,
    tags=["papers"],
    status_code=status.HTTP_202_ACCEPTED,
)
async def duplicate_paper(
    paper_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    session: SessionDep,
    teacher: CurrentTeacher,
) -> PaperCreatedOut:
    source = await _load_paper(session, paper_id, teacher.id)
    statement = (
        select(Document)
        .where(Document.id == source.document_id)
        .options(selectinload(Document.units))
    )
    document = (await session.execute(statement)).scalar_one_or_none()
    if document is None:
        raise HTTPException(status_code=404, detail="Source syllabus not found")
    selected_units = source.selected_units or [unit.unit_number for unit in document.units]
    copy = QuestionPaper(
        document_id=document.id,
        teacher_id=teacher.id,
        pattern_id=source.pattern_id,
        subject_name=source.subject_name,
        course_code=source.course_code,
        exam_date=source.exam_date,
        duration=source.duration,
        max_marks=source.max_marks,
        difficulty=source.difficulty,
        institution_name=source.institution_name,
        exam_title=source.exam_title,
        logo_data=source.logo_data,
        selected_units=list(selected_units),
        selected_topics=dict(source.selected_topics or {}),
        per_unit_pattern=list(source.per_unit_pattern or []),
        status="queued",
        progress=initial_progress(
            [unit for unit in document.units if unit.unit_number in selected_units]
        ),
        model_name="mock-generator" if settings.ai_mode == "mock" else settings.openrouter_model,
    )
    session.add(copy)
    await session.commit()
    await session.refresh(copy)
    background_tasks.add_task(run_paper_generation, copy.id)
    return PaperCreatedOut(
        paper_id=copy.id,
        status=copy.status,
        message="Duplicate queued for generation.",
    )


@app.get("/api/papers/{paper_id}", response_model=PaperDetail, tags=["papers"])
async def get_paper(
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> PaperDetail:
    paper = await _load_paper(session, paper_id, teacher.id)
    questions = await _load_questions(session, paper_id)
    return paper_detail(paper, questions)


@app.get(
    "/api/papers/{paper_id}/status",
    response_model=PaperStatusOut,
    tags=["papers"],
)
async def get_paper_status(
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> PaperStatusOut:
    paper = await _load_paper(session, paper_id, teacher.id)
    return PaperStatusOut(
        id=paper.id,
        status=paper.status,
        progress=paper_detail(paper, []).progress,
        error_message=paper.error_message,
    )


@app.get("/api/papers/{paper_id}/stream", tags=["papers"])
async def stream_paper(
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> StreamingResponse:
    paper = await _load_paper(session, paper_id, teacher.id)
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
async def get_answer_key(
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> AnswerKeyResponse:
    paper = await _load_paper(session, paper_id, teacher.id)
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
    teacher: CurrentTeacher,
) -> PaperCreatedOut:
    statement = (
        select(QuestionPaper)
        .where(
            QuestionPaper.id == paper_id,
            QuestionPaper.teacher_id == teacher.id,
        )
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
    teacher: CurrentTeacher,
) -> RegenerateResponse:
    await _load_paper(session, paper_id, teacher.id)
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
    teacher: CurrentTeacher,
) -> RegenerateResponse:
    await _load_paper(session, paper_id, teacher.id)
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
    teacher: CurrentTeacher,
) -> RegenerateResponse:
    await _load_paper(session, paper_id, teacher.id)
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
    teacher: Teacher,
) -> FileResponse:
    paper = await _load_paper(session, paper_id, teacher.id)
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
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, QUESTION_PDF, teacher)


@app.get("/api/papers/{paper_id}/download/docx", tags=["downloads"])
async def download_paper_docx(
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, QUESTION_DOCX, teacher)


@app.get("/api/papers/{paper_id}/download/answer-key", tags=["downloads"])
async def download_paper_answer_key(
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, ANSWER_KEY_PDF, teacher)


@app.get("/api/papers/{paper_id}/download/answer-key-docx", tags=["downloads"])
@app.get("/api/export/{paper_id}/answers.docx", tags=["downloads"])
@app.get(
    "/api/papers/{paper_id}/answer-key.docx",
    include_in_schema=False,
    tags=["downloads"],
)
async def download_paper_answer_key_docx(
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, ANSWER_KEY_DOCX, teacher)


@app.get("/api/documents/{document_id}/file", tags=["documents"])
async def stream_document_file(
    document_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> FileResponse:
    """Serve the original syllabus inline for the authorised PDF viewer."""
    document = await _load_document(session, document_id, teacher.id)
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
        content_disposition_type="inline",
        headers={"Cache-Control": "private, no-store"},
    )


@app.get("/api/syllabus/{syllabus_id}/download", tags=["downloads"])
async def download_syllabus(
    syllabus_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> FileResponse:
    document = await _load_document(session, syllabus_id, teacher.id)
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
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, QUESTION_PDF, teacher)


@app.get("/api/export/{paper_id}/answers", tags=["downloads"])
@app.get("/api/papers/{paper_id}/answer-key.pdf", include_in_schema=False)
async def download_answer_key(
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, ANSWER_KEY_PDF, teacher)


@app.get("/api/export/{paper_id}/questions.docx", tags=["downloads"])
@app.get("/api/papers/{paper_id}/question-paper.docx", include_in_schema=False)
async def download_question_paper_docx(
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> FileResponse:
    return await _serve_paper_document(paper_id, session, QUESTION_DOCX, teacher)


@app.delete("/api/papers/{paper_id}", status_code=204, tags=["papers"])
async def delete_paper(
    paper_id: uuid.UUID, session: SessionDep, teacher: CurrentTeacher
) -> None:
    paper = await _load_paper(session, paper_id, teacher.id)
    await storage_service.delete_paper_files(session, paper)
    await session.delete(paper)
    await session.commit()
