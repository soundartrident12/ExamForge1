"""File-system document storage.

Actual PDF/DOCX files live under ``STORAGE_ROOT`` (``backend/storage`` by
default). PostgreSQL stores only metadata and storage-root-relative paths, so
the database never contains binary file data or absolute server paths.
"""

from __future__ import annotations

import logging
import os
import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from config import BASE_DIR, settings
from models import Document, PaperDocument, QuestionPaper

logger = logging.getLogger(__name__)

PDF_MIME = "application/pdf"
DOCX_MIME = (
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
)

QUESTION_PDF = "question_pdf"
QUESTION_DOCX = "question_docx"
ANSWER_KEY_PDF = "answer_key_pdf"
ANSWER_KEY_DOCX = "answer_key_docx"

GENERATED_DOCUMENT_TYPES = (
    QUESTION_PDF,
    QUESTION_DOCX,
    ANSWER_KEY_PDF,
    ANSWER_KEY_DOCX,
)

_EXTENSIONS = {
    QUESTION_PDF: ".pdf",
    QUESTION_DOCX: ".docx",
    ANSWER_KEY_PDF: ".pdf",
    ANSWER_KEY_DOCX: ".docx",
}

_MIME_TYPES = {
    QUESTION_PDF: PDF_MIME,
    QUESTION_DOCX: DOCX_MIME,
    ANSWER_KEY_PDF: PDF_MIME,
    ANSWER_KEY_DOCX: DOCX_MIME,
}

_KIND_LABELS = {
    QUESTION_PDF: "QuestionPaper",
    QUESTION_DOCX: "QuestionPaper",
    ANSWER_KEY_PDF: "AnswerKey",
    ANSWER_KEY_DOCX: "AnswerKey",
}

# Directory (relative to the storage root) for each generated document type.
_FOLDERS = {
    QUESTION_PDF: "generated/question_papers",
    QUESTION_DOCX: "generated/question_papers",
    ANSWER_KEY_PDF: "generated/answer_keys",
    ANSWER_KEY_DOCX: "generated/answer_keys",
}

SYLLABUS_FOLDER = "uploads/syllabus"


class StorageError(RuntimeError):
    """Raised when a path is invalid or points outside the storage root."""


@dataclass(frozen=True)
class StoredFile:
    relative_path: str
    absolute_path: Path
    stored_filename: str
    file_size: int
    mime_type: str


def storage_root() -> Path:
    settings.ensure_directories()
    return settings.storage_path.resolve()


def slugify(value: str, fallback: str = "exam", limit: int = 60) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "_", value or "").strip("_")[:limit]
    return slug or fallback


def relative_to_root(path: str | Path) -> str:
    """Return a POSIX-style path relative to the storage root."""
    root = storage_root()
    resolved = Path(path).resolve()
    if not resolved.is_relative_to(root):
        raise StorageError("File is outside the configured storage root.")
    return resolved.relative_to(root).as_posix()


def resolve_relative(relative_path: str) -> Path:
    """Resolve a DB-relative path, rejecting traversal outside the root."""
    if not relative_path or relative_path.strip() in ("", ".", ".."):
        raise StorageError("Document has no stored file path.")
    root = storage_root()
    candidate = (root / relative_path).resolve()
    if not candidate.is_relative_to(root):
        raise StorageError("Resolved path escapes the storage root.")
    return candidate


def resolve_document_path(relative_path: str | None) -> Path:
    if not relative_path:
        raise StorageError("Document has no stored file path.")
    return resolve_relative(relative_path)


def document_mime(document_type: str) -> str:
    try:
        return _MIME_TYPES[document_type]
    except KeyError as exc:
        raise StorageError(f"Unknown document type: {document_type}") from exc


def download_filename(document_type: str, subject: str, paper_id: uuid.UUID) -> str:
    """Human-friendly attachment name (never a server path)."""
    slug = slugify(subject)
    label = _KIND_LABELS.get(document_type, "Document")
    return f"{slug}_{label}_{str(paper_id)[:8]}{_EXTENSIONS.get(document_type, '.pdf')}"


def safe_upload_filename(original_filename: str | None) -> str:
    """Sanitise the original upload name for use in Content-Disposition."""
    name = Path(original_filename or "syllabus.pdf").name
    name = re.sub(r"[^A-Za-z0-9._ -]+", "_", name).strip(" .")
    return name[:200] or "syllabus.pdf"


def _atomic_write(path: Path, contents: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp_path = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    try:
        temp_path.write_bytes(contents)
        os.replace(temp_path, path)
    finally:
        temp_path.unlink(missing_ok=True)


def _unique_destination(directory: Path, filename: str) -> Path:
    """Pick a free filename inside ``directory``; never overwrite a file."""
    directory.mkdir(parents=True, exist_ok=True)
    candidate = directory / filename
    if not candidate.exists():
        return candidate
    stem, suffix = os.path.splitext(filename)
    return directory / f"{stem}_{uuid.uuid4().hex[:8]}{suffix}"


def save_syllabus_pdf(contents: bytes) -> StoredFile:
    """Persist an uploaded syllabus PDF and return its relative path."""
    filename = f"{uuid.uuid4().hex}.pdf"
    path = _unique_destination(settings.syllabus_upload_dir, filename)
    _atomic_write(path, contents)
    return StoredFile(
        relative_path=relative_to_root(path),
        absolute_path=path,
        stored_filename=path.name,
        file_size=len(contents),
        mime_type=PDF_MIME,
    )


def new_generated_path(
    document_type: str,
    subject: str,
    paper_id: uuid.UUID,
    version: int,
) -> Path:
    """Collision-resistant path for a generated export file."""
    if document_type not in _FOLDERS:
        raise StorageError(f"Unknown document type: {document_type}")
    folder = storage_root() / _FOLDERS[document_type]
    folder.mkdir(parents=True, exist_ok=True)
    label = _KIND_LABELS[document_type]
    slug = slugify(subject)
    extension = _EXTENSIONS[document_type]
    token = uuid.uuid4().hex[:8]
    filename = f"{slug}_{label}_{str(paper_id)[:8]}_v{version}_{token}{extension}"
    return _unique_destination(folder, filename)


def stat_file(path: Path, document_type: str) -> StoredFile:
    resolved = path.resolve()
    return StoredFile(
        relative_path=relative_to_root(resolved),
        absolute_path=resolved,
        stored_filename=resolved.name,
        file_size=resolved.stat().st_size,
        mime_type=document_mime(document_type),
    )


def remove_file(path: str | Path) -> None:
    """Best-effort deletion; never raises for missing files."""
    try:
        Path(path).unlink(missing_ok=True)
    except OSError:  # pragma: no cover - permissions/race on Windows
        logger.warning("Could not remove stored file %s", path, exc_info=True)


async def next_version(
    session: AsyncSession, paper_id: uuid.UUID, document_type: str
) -> int:
    highest = (
        await session.execute(
            select(func.max(PaperDocument.version)).where(
                PaperDocument.paper_id == paper_id,
                PaperDocument.document_type == document_type,
            )
        )
    ).scalar()
    return int(highest or 0) + 1


async def register_paper_document(
    session: AsyncSession,
    paper: QuestionPaper,
    *,
    document_type: str,
    stored: StoredFile,
    version: int | None = None,
) -> PaperDocument:
    """Insert a new document version and mark the previous one non-current."""
    if document_type not in GENERATED_DOCUMENT_TYPES:
        raise StorageError(f"Unknown document type: {document_type}")
    if version is None:
        version = await next_version(session, paper.id, document_type)

    await session.execute(
        update(PaperDocument)
        .where(
            PaperDocument.paper_id == paper.id,
            PaperDocument.document_type == document_type,
            PaperDocument.is_current.is_(True),
        )
        .values(is_current=False)
    )
    await session.flush()

    row = PaperDocument(
        paper_id=paper.id,
        document_type=document_type,
        original_filename=download_filename(
            document_type, paper.subject_name, paper.id
        ),
        stored_filename=stored.stored_filename,
        relative_file_path=stored.relative_path,
        mime_type=stored.mime_type,
        file_size=stored.file_size,
        version=version,
        is_current=True,
    )
    session.add(row)
    await session.flush()
    return row


async def current_document(
    session: AsyncSession, paper_id: uuid.UUID, document_type: str
) -> PaperDocument | None:
    statement = (
        select(PaperDocument)
        .where(
            PaperDocument.paper_id == paper_id,
            PaperDocument.document_type == document_type,
            PaperDocument.is_current.is_(True),
        )
        .order_by(PaperDocument.version.desc())
        .limit(1)
    )
    return (await session.execute(statement)).scalar_one_or_none()


async def current_documents(
    session: AsyncSession, paper_id: uuid.UUID
) -> dict[str, PaperDocument]:
    statement = (
        select(PaperDocument)
        .where(
            PaperDocument.paper_id == paper_id,
            PaperDocument.is_current.is_(True),
        )
        .order_by(PaperDocument.document_type, PaperDocument.version.desc())
    )
    result: dict[str, PaperDocument] = {}
    for row in (await session.execute(statement)).scalars():
        result.setdefault(row.document_type, row)
    return result


def resolved_if_present(row: PaperDocument | None) -> Path | None:
    """Return the file path for a document row, or None if it is missing."""
    if row is None:
        return None
    try:
        path = resolve_document_path(row.relative_file_path)
    except StorageError:
        return None
    return path if path.is_file() else None


async def delete_paper_files(session: AsyncSession, paper: QuestionPaper) -> None:
    """Delete every stored file owned by a paper (called on paper deletion)."""
    rows = (
        await session.execute(
            select(PaperDocument).where(PaperDocument.paper_id == paper.id)
        )
    ).scalars()
    for row in rows:
        try:
            remove_file(resolve_relative(row.relative_file_path))
        except StorageError:
            logger.warning("Skipping unsafe stored path for paper %s", paper.id)
    for legacy_path in (paper.question_paper_pdf_path, paper.answer_key_pdf_path):
        if not legacy_path:
            continue
        try:
            remove_file(resolve_relative(legacy_path))
        except StorageError:
            logger.warning("Skipping unsafe legacy path for paper %s", paper.id)


# ---------------------------------------------------------------------------
# Legacy migration: absolute paths -> relative paths and new layout
# ---------------------------------------------------------------------------


def _test_artifacts_root() -> Path:
    return (BASE_DIR / "test_artifacts" / "storage").resolve()


def _is_test_artifact(path: Path) -> bool:
    try:
        return path.resolve().is_relative_to(_test_artifacts_root())
    except OSError:
        return False


def _legacy_source(path_value: str | None) -> Path | None:
    if not path_value:
        return None
    candidate = Path(path_value)
    if candidate.is_absolute():
        return candidate if candidate.is_file() else None
    # New-style path recorded relative to the storage root.
    rooted = storage_root() / candidate
    if rooted.is_file():
        return rooted.resolve()
    # Older rows may hold a path relative to the backend directory.
    legacy = (BASE_DIR / candidate).resolve()
    if legacy.is_file():
        return legacy
    # Recover files that were written under test_artifacts/storage when tests
    # previously shared the development database.
    test_rooted = (_test_artifacts_root() / candidate).resolve()
    return test_rooted if test_rooted.is_file() else None


def _place_into(source: Path, target_dir: Path) -> Path:
    target_dir.mkdir(parents=True, exist_ok=True)
    if source.parent.resolve() == target_dir.resolve():
        return source
    destination = _unique_destination(target_dir, source.name)
    if _is_test_artifact(source):
        _atomic_write(destination, source.read_bytes())
        return destination
    try:
        source.replace(destination)
        return destination
    except OSError:
        logger.warning("Could not move %s; copying instead", source, exc_info=True)
        contents = source.read_bytes()
        _atomic_write(destination, contents)
        remove_file(source)
        return destination


def _restore_to_path(source: Path, destination: Path) -> Path:
    if source.resolve() == destination.resolve():
        return destination
    destination.parent.mkdir(parents=True, exist_ok=True)
    if _is_test_artifact(source):
        _atomic_write(destination, source.read_bytes())
        return destination
    try:
        source.replace(destination)
        return destination
    except OSError:
        _atomic_write(destination, source.read_bytes())
        remove_file(source)
        return destination


async def migrate_legacy_documents(session: AsyncSession) -> dict[str, int]:
    """Rewrite absolute paths and move existing files into the new layout.

    Idempotent: rows that already have a valid relative path and file on disk
    are skipped without warnings. Missing files are recovered from legacy
    locations when available, and reported once in the returned summary.
    """
    summary = {"documents": 0, "papers": 0, "recovered": 0, "missing": 0}

    documents = (
        await session.execute(
            select(Document).where(Document.relative_file_path.is_(None))
        )
    ).scalars()
    for document in documents:
        source = _legacy_source(document.stored_path)
        if source is None:
            summary["missing"] += 1
            continue
        moved = _place_into(source, settings.syllabus_upload_dir)
        document.stored_filename = moved.name
        document.relative_file_path = relative_to_root(moved)
        # Legacy mirror stays relative; never store absolute server paths.
        document.stored_path = document.relative_file_path
        document.mime_type = document.mime_type or PDF_MIME
        summary["documents"] += 1

    current_rows = (
        await session.execute(
            select(PaperDocument)
            .where(PaperDocument.is_current.is_(True))
            .order_by(PaperDocument.version.desc())
        )
    ).scalars()
    current_map: dict[tuple[uuid.UUID, str], PaperDocument] = {}
    for row in current_rows:
        current_map.setdefault((row.paper_id, row.document_type), row)

    papers = (
        await session.execute(
            select(QuestionPaper).where(
                (QuestionPaper.question_paper_pdf_path.is_not(None))
                | (QuestionPaper.answer_key_pdf_path.is_not(None))
            )
        )
    ).scalars()
    for paper in papers:
        legacy_map = (
            (QUESTION_PDF, paper.question_paper_pdf_path),
            (ANSWER_KEY_PDF, paper.answer_key_pdf_path),
        )
        changed = False
        for document_type, path_value in legacy_map:
            existing = current_map.get((paper.id, document_type))
            if existing is not None and resolved_if_present(existing) is not None:
                # Already registered and present on disk; ensure legacy column matches.
                if document_type == QUESTION_PDF:
                    if paper.question_paper_pdf_path != existing.relative_file_path:
                        paper.question_paper_pdf_path = existing.relative_file_path
                elif paper.answer_key_pdf_path != existing.relative_file_path:
                    paper.answer_key_pdf_path = existing.relative_file_path
                continue

            source = _legacy_source(path_value) or (
                _legacy_source(existing.relative_file_path) if existing else None
            )
            if source is None:
                if path_value or existing is not None:
                    summary["missing"] += 1
                continue

            if existing is not None:
                try:
                    destination = resolve_document_path(existing.relative_file_path)
                except StorageError:
                    summary["missing"] += 1
                    continue
                _restore_to_path(source, destination)
                existing.file_size = destination.stat().st_size
                if document_type == QUESTION_PDF:
                    paper.question_paper_pdf_path = existing.relative_file_path
                else:
                    paper.answer_key_pdf_path = existing.relative_file_path
                summary["recovered"] += 1
                continue

            target_dir = (
                settings.question_paper_dir
                if document_type == QUESTION_PDF
                else settings.answer_key_dir
            )
            moved = _place_into(source, target_dir)
            stored = stat_file(moved, document_type)
            await register_paper_document(
                session,
                paper,
                document_type=document_type,
                stored=stored,
            )
            if document_type == QUESTION_PDF:
                paper.question_paper_pdf_path = stored.relative_path
            else:
                paper.answer_key_pdf_path = stored.relative_path
            changed = True
        if changed:
            summary["papers"] += 1

    await session.commit()
    return summary


# ---------------------------------------------------------------------------
# Orphan detection (manual, never automatic)
# ---------------------------------------------------------------------------


def iter_stored_files() -> list[Path]:
    root = storage_root()
    files: list[Path] = []
    for directory in settings.storage_subdirectories:
        if directory.exists():
            files.extend(path for path in directory.rglob("*") if path.is_file())
    return files


async def orphan_files(session: AsyncSession) -> list[Path]:
    """Files on disk that no database record references."""
    referenced: set[str] = set()
    for row in (await session.execute(select(Document.relative_file_path))).scalars():
        if row:
            referenced.add(row)
    for row in (
        await session.execute(select(PaperDocument.relative_file_path))
    ).scalars():
        if row:
            referenced.add(row)
    return [
        path
        for path in iter_stored_files()
        if relative_to_root(path) not in referenced
    ]


async def prune_orphan_files(
    session: AsyncSession, *, dry_run: bool = True, min_age_hours: int = 24
) -> list[Path]:
    """Remove unreferenced files older than ``min_age_hours``.

    Disabled by default (``dry_run=True``) and never invoked automatically.
    Referenced files are never touched.
    """
    cutoff = datetime.now(timezone.utc) - timedelta(hours=min_age_hours)
    candidates = []
    for path in await orphan_files(session):
        mtime = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc)
        if mtime <= cutoff:
            candidates.append(path)
    if not dry_run:
        for path in candidates:
            remove_file(path)
        await session.commit()
    return candidates
