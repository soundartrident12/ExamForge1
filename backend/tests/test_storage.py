from __future__ import annotations

import io
import time
import uuid
from pathlib import Path

import pytest
from docx import Document as WordDocument
from sqlalchemy import select, text

from models import Document, PaperDocument, QuestionPaper
from storage_service import (
    ANSWER_KEY_DOCX,
    ANSWER_KEY_PDF,
    QUESTION_DOCX,
    QUESTION_PDF,
    StorageError,
    resolve_relative,
    storage_root,
)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _upload(client, sample_pdf_path: Path) -> dict:
    with sample_pdf_path.open("rb") as handle:
        response = client.post(
            "/api/upload",
            files={"file": ("syllabus.pdf", handle, "application/pdf")},
            data={
                "subject_name": "Storage Test Subject",
                "course_code": "ST101",
                "institution_name": "Test University",
            },
        )
    assert response.status_code == 201, response.text
    return response.json()


def _create_paper(client, document_id: str) -> str:
    created = client.post("/api/papers", json={"document_id": document_id})
    assert created.status_code == 202, created.text
    return created.json()["paper_id"]


def _wait_for_ready(client, paper_id: str, timeout: float = 90.0) -> dict:
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        response = client.get(f"/api/papers/{paper_id}/status")
        assert response.status_code == 200, response.text
        last = response.json()
        if last["status"] in ("ready", "failed"):
            return last
        time.sleep(0.2)
    raise AssertionError(f"Paper did not finish in time: {last}")


def _fetch_document(client, document_id: str) -> Document:
    from database import AsyncSessionLocal

    async def run() -> Document:
        async with AsyncSessionLocal() as session:
            return await session.get(Document, uuid.UUID(document_id))

    return client.portal.call(run)


def _fetch_paper_documents(client, paper_id: str) -> list[PaperDocument]:
    from database import AsyncSessionLocal

    async def run() -> list[PaperDocument]:
        async with AsyncSessionLocal() as session:
            rows = await session.execute(
                select(PaperDocument)
                .where(PaperDocument.paper_id == uuid.UUID(paper_id))
                .order_by(PaperDocument.document_type, PaperDocument.version)
            )
            return list(rows.scalars())

    return client.portal.call(run)


def _fetch_paper(client, paper_id: str) -> QuestionPaper:
    from database import AsyncSessionLocal

    async def run() -> QuestionPaper:
        async with AsyncSessionLocal() as session:
            return await session.get(QuestionPaper, uuid.UUID(paper_id))

    return client.portal.call(run)


def _is_absolute(value: str) -> bool:
    return Path(value).is_absolute() or (len(value) > 1 and value[1] == ":")


# ---------------------------------------------------------------------------
# Upload storage
# ---------------------------------------------------------------------------


def test_upload_saves_file_and_db_stores_relative_path(client, sample_pdf_path):
    body = _upload(client, sample_pdf_path)
    document_id = body["document_id"]

    stored = _fetch_document(client, document_id)
    assert stored is not None
    relative = stored.relative_file_path
    assert relative and not _is_absolute(relative)
    assert relative.startswith("uploads/syllabus/")
    assert stored.stored_filename and stored.stored_filename.endswith(".pdf")
    assert stored.stored_path == relative, "legacy column must stay relative"
    assert stored.mime_type == "application/pdf"

    absolute = resolve_relative(relative)
    assert absolute.is_file()
    assert absolute.parent == (storage_root() / "uploads" / "syllabus").resolve()
    assert absolute.stat().st_size == stored.file_size

    download = client.get(f"/api/syllabus/{document_id}/download")
    assert download.status_code == 200, download.text
    assert download.headers["content-type"] == "application/pdf"
    assert download.content.startswith(b"%PDF")
    assert "attachment" in download.headers["content-disposition"]
    assert "syllabus.pdf" in download.headers["content-disposition"]

    missing = client.get(f"/api/syllabus/{uuid.uuid4()}/download")
    assert missing.status_code == 404


def test_invalid_uploads_rejected(client):
    bad_extension = client.post(
        "/api/upload",
        files={"file": ("notes.txt", io.BytesIO(b"hello"), "text/plain")},
    )
    assert bad_extension.status_code == 415

    not_pdf = client.post(
        "/api/upload",
        files={"file": ("fake.pdf", io.BytesIO(b"not a pdf"), "application/pdf")},
    )
    assert not_pdf.status_code == 415

    empty = client.post(
        "/api/upload",
        files={"file": ("empty.pdf", io.BytesIO(b""), "application/pdf")},
    )
    assert empty.status_code == 422


def test_path_traversal_is_rejected():
    for hostile in ("../secret.pdf", "..\\..\\secret.pdf", "uploads/../../secret.pdf"):
        with pytest.raises(StorageError):
            resolve_relative(hostile)


# ---------------------------------------------------------------------------
# Generated documents
# ---------------------------------------------------------------------------


def test_generation_registers_four_documents(client, sample_pdf_path):
    body = _upload(client, sample_pdf_path)
    paper_id = _create_paper(client, body["document_id"])
    status = _wait_for_ready(client, paper_id)
    assert status["status"] == "ready", status

    rows = _fetch_paper_documents(client, paper_id)
    current = [row for row in rows if row.is_current]
    by_type = {row.document_type: row for row in current}
    assert set(by_type) == {
        QUESTION_PDF,
        QUESTION_DOCX,
        ANSWER_KEY_PDF,
        ANSWER_KEY_DOCX,
    }
    assert all(row.version == 1 for row in current)

    expected_folders = {
        QUESTION_PDF: "generated/question_papers/",
        QUESTION_DOCX: "generated/question_papers/",
        ANSWER_KEY_PDF: "generated/answer_keys/",
        ANSWER_KEY_DOCX: "generated/answer_keys/",
    }
    for document_type, row in by_type.items():
        assert not _is_absolute(row.relative_file_path)
        assert row.relative_file_path.startswith(expected_folders[document_type])
        assert row.file_size > 0
        stored_path = resolve_relative(row.relative_file_path)
        assert stored_path.is_file()
        assert stored_path.stat().st_size == row.file_size

    paper = _fetch_paper(client, paper_id)
    assert paper.question_paper_pdf_path == by_type[QUESTION_PDF].relative_file_path
    assert paper.answer_key_pdf_path == by_type[ANSWER_KEY_PDF].relative_file_path
    assert not _is_absolute(paper.question_paper_pdf_path)

    pdf = client.get(f"/api/papers/{paper_id}/download/pdf")
    assert pdf.status_code == 200, pdf.text
    assert pdf.headers["content-type"] == "application/pdf"
    assert pdf.content.startswith(b"%PDF")

    docx = client.get(f"/api/papers/{paper_id}/download/docx")
    assert docx.status_code == 200, docx.text
    assert docx.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    assert docx.content.startswith(b"PK")
    word = WordDocument(io.BytesIO(docx.content))
    assert any("PART A" in paragraph.text for paragraph in word.paragraphs)

    answer = client.get(f"/api/papers/{paper_id}/download/answer-key")
    assert answer.status_code == 200, answer.text
    assert answer.content.startswith(b"%PDF")

    answer_docx = client.get(f"/api/papers/{paper_id}/download/answer-key-docx")
    assert answer_docx.status_code == 200, answer_docx.text
    assert answer_docx.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    assert answer_docx.content.startswith(b"PK")
    key_text = "\n".join(
        paragraph.text
        for paragraph in WordDocument(io.BytesIO(answer_docx.content)).paragraphs
    )
    assert "ANSWER KEY" in key_text
    assert "PART C" in key_text
    assert "OR" in key_text

    # Legacy export routes must keep working.
    assert client.get(f"/api/export/{paper_id}/questions").status_code == 200
    assert client.get(f"/api/export/{paper_id}/answers").status_code == 200
    assert client.get(f"/api/export/{paper_id}/questions.docx").status_code == 200
    assert client.get(f"/api/export/{paper_id}/answers.docx").status_code == 200

    unknown = client.get(f"/api/papers/{uuid.uuid4()}/download/pdf")
    assert unknown.status_code == 404


def test_edit_versions_documents_without_overwriting_old_file(client, sample_pdf_path):
    body = _upload(client, sample_pdf_path)
    paper_id = _create_paper(client, body["document_id"])
    assert _wait_for_ready(client, paper_id)["status"] == "ready"

    before = {
        row.document_type: row for row in _fetch_paper_documents(client, paper_id) if row.is_current
    }
    old_pdf = resolve_relative(before[QUESTION_PDF].relative_file_path)
    old_bytes = old_pdf.read_bytes()
    old_version = before[QUESTION_PDF].version

    edited = client.patch(
        f"/api/papers/{paper_id}/questions/1",
        json={
            "text": "Which structure stores elements in first-in-first-out order?",
            "options": ["Stack", "Queue", "Tree", "Graph"],
            "answer": {"correct_option": "B", "explanation": "Queues are FIFO."},
        },
    )
    assert edited.status_code == 200, edited.text

    after_rows = _fetch_paper_documents(client, paper_id)
    current = {row.document_type: row for row in after_rows if row.is_current}
    assert set(current) == {
        QUESTION_PDF,
        QUESTION_DOCX,
        ANSWER_KEY_PDF,
        ANSWER_KEY_DOCX,
    }
    for document_type, row in current.items():
        assert row.version == before[document_type].version + 1
        assert row.relative_file_path != before[document_type].relative_file_path

    # Old file is preserved on disk and its row is retained as history.
    assert old_pdf.is_file()
    old_row = next(
        row
        for row in after_rows
        if row.document_type == QUESTION_PDF and row.version == old_version
    )
    assert old_row.is_current is False
    assert old_row.relative_file_path == before[QUESTION_PDF].relative_file_path
    assert old_pdf.read_bytes() == old_bytes

    fresh = client.get(f"/api/papers/{paper_id}/download/pdf")
    assert fresh.status_code == 200
    assert fresh.content.startswith(b"%PDF")


def test_answer_key_edit_regenerates_documents(client, sample_pdf_path):
    body = _upload(client, sample_pdf_path)
    paper_id = _create_paper(client, body["document_id"])
    assert _wait_for_ready(client, paper_id)["status"] == "ready"

    before = {
        row.document_type: row.version
        for row in _fetch_paper_documents(client, paper_id)
        if row.is_current
    }

    edited = client.patch(
        f"/api/papers/{paper_id}/answer-key/1",
        json={"answer": {"correct_option": "C", "explanation": "Updated explanation."}},
    )
    assert edited.status_code == 200, edited.text

    after = {
        row.document_type: row.version
        for row in _fetch_paper_documents(client, paper_id)
        if row.is_current
    }
    assert after[ANSWER_KEY_PDF] == before[ANSWER_KEY_PDF] + 1
    assert client.get(f"/api/papers/{paper_id}/download/answer-key").status_code == 200


# ---------------------------------------------------------------------------
# Reliability / safety
# ---------------------------------------------------------------------------


def test_missing_syllabus_file_returns_404(client, sample_pdf_path):
    body = _upload(client, sample_pdf_path)
    document = _fetch_document(client, body["document_id"])
    path = resolve_relative(document.relative_file_path)
    path.unlink()

    response = client.get(f"/api/syllabus/{body['document_id']}/download")
    assert response.status_code == 404


def test_documents_persist_across_app_restart(sample_pdf_path):
    from fastapi.testclient import TestClient

    import main
    from conftest import _authenticate

    with TestClient(main.app) as first:
        _authenticate(first)
        body = _upload(first, sample_pdf_path)
        paper_id = _create_paper(first, body["document_id"])
        assert _wait_for_ready(first, paper_id)["status"] == "ready"
        pdf_path = first.get(f"/api/papers/{paper_id}/download/pdf")
        assert pdf_path.status_code == 200
        syllabus_id = body["document_id"]

    # A fresh app instance (new lifespan) must serve the same files.
    with TestClient(main.app) as second:
        _authenticate(second)
        pdf = second.get(f"/api/papers/{paper_id}/download/pdf")
        assert pdf.status_code == 200
        assert pdf.content.startswith(b"%PDF")
        syllabus = second.get(f"/api/syllabus/{syllabus_id}/download")
        assert syllabus.status_code == 200
        assert syllabus.content.startswith(b"%PDF")


def test_no_binary_columns_in_document_tables(client):
    from database import AsyncSessionLocal

    async def run() -> list[tuple[str, str]]:
        async with AsyncSessionLocal() as session:
            rows = await session.execute(
                text(
                    "SELECT table_name, column_name FROM information_schema.columns "
                    "WHERE table_name IN ('documents', 'question_papers', 'paper_documents') "
                    "AND data_type = 'bytea'"
                )
            )
            return list(rows.all())

    assert client.portal.call(run) == []


def test_storage_migration_is_idempotent_and_recovers_missing_files(client, sample_pdf_path):
    from database import AsyncSessionLocal
    from storage_service import migrate_legacy_documents

    body = _upload(client, sample_pdf_path)
    paper_id = _create_paper(client, body["document_id"])
    assert _wait_for_ready(client, paper_id)["status"] == "ready"

    async def run_migration() -> dict[str, int]:
        async with AsyncSessionLocal() as session:
            return await migrate_legacy_documents(session)

    # Already-migrated papers must produce zero work and zero missing warnings.
    first = client.portal.call(run_migration)
    assert first == {"documents": 0, "papers": 0, "recovered": 0, "missing": 0}

    # Remove the generated PDF from disk and verify DB-content recovery restores it.
    rows = {
        row.document_type: row
        for row in _fetch_paper_documents(client, paper_id)
        if row.is_current
    }
    pdf_path = resolve_relative(rows[QUESTION_PDF].relative_file_path)
    pdf_path.unlink()
    assert not pdf_path.exists()

    second = client.portal.call(run_migration)
    assert second["missing"] == 1

    # Serving the PDF (or startup recovery) regenerates it from DB questions.
    download = client.get(f"/api/papers/{paper_id}/download/pdf")
    assert download.status_code == 200
    assert download.content.startswith(b"%PDF")
