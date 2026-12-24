"""Regression tests for the shared Syllabus Library workflow."""

from __future__ import annotations

import base64
import time
import uuid
from pathlib import Path

from sqlalchemy import delete, func, select

from models import Document, DocumentUnit


def _unique_email(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}@example.com"


def _upload(
    client,
    pdf_path: Path,
    *,
    subject: str,
    token: str | None = None,
    review: bool = False,
    course_code: str = "LIB101",
) -> object:
    data = {
        "subject_name": subject,
        "course_code": course_code,
        "institution_name": "Library Test University",
    }
    if token:
        data["upload_token"] = token
    if review:
        data["review"] = "true"
    with pdf_path.open("rb") as handle:
        return client.post(
            "/api/upload",
            files={"file": (pdf_path.name, handle, "application/pdf")},
            data=data,
        )


def _fetch_document(client, document_id: str) -> Document | None:
    from database import AsyncSessionLocal

    async def run() -> Document | None:
        async with AsyncSessionLocal() as session:
            return await session.get(Document, uuid.UUID(document_id))

    return client.portal.call(run)


def _unit_ids(client, document_id: str) -> list[str]:
    from database import AsyncSessionLocal

    async def run() -> list[str]:
        async with AsyncSessionLocal() as session:
            rows = (
                await session.execute(
                    select(DocumentUnit.id)
                    .where(DocumentUnit.document_id == uuid.UUID(document_id))
                    .order_by(DocumentUnit.unit_number)
                )
            ).scalars()
            return [str(row) for row in rows]

    return client.portal.call(run)


def _wait_for_ready(client, paper_id: str, timeout: float = 60.0) -> dict:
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


def _find_by_subject(client, subject: str) -> list[dict]:
    rows = client.get("/api/documents", params={"limit": 200})
    assert rows.status_code == 200, rows.text
    return [row for row in rows.json() if row["subject_name"] == subject]


def test_review_edit_confirm_preserves_ids_and_gates_use(
    client, sample_pdf_path: Path
) -> None:
    token = uuid.uuid4().hex
    subject = f"Review Subject {token[:6]}"
    uploaded = _upload(
        client, sample_pdf_path, subject=subject, token=token, review=True
    )
    assert uploaded.status_code == 201, uploaded.text
    document = uploaded.json()
    document_id = document["document_id"]
    assert document["extraction_status"] == "processing"
    assert document["extraction_error"] is None
    assert document["file_available"] is True
    assert document["unit_count"] == 5
    assert document["topic_count"] > 0
    assert document["subtopic_count"] > 0
    assert len(document["units"]) == 5

    # A draft awaiting confirmation cannot create papers or Study content.
    blocked_paper = client.post("/api/papers", json={"document_id": document_id})
    assert blocked_paper.status_code == 409, blocked_paper.text
    blocked_study = client.post(
        "/api/study/mind-maps/generate",
        json={
            "document_id": document_id,
            "title": "Blocked draft map",
            "scope": {"selected_units": [1]},
        },
    )
    assert blocked_study.status_code == 409, blocked_study.text

    outline_before = client.get(f"/api/documents/{document_id}/outline")
    assert outline_before.status_code == 200, outline_before.text
    ids_before = _unit_ids(client, document_id)
    assert len(ids_before) == 5

    unit_one = document["units"][0]
    original_topics = unit_one["topics"]
    edited_topics = [
        {"title": f"Edited {topic['title']}", "subtopics": topic["subtopics"]}
        for topic in original_topics
    ]
    edited = client.patch(
        f"/api/syllabus/{document_id}",
        json={
            "subject_name": subject + " Renamed",
            "course_code": "LIB202",
            "units": [
                {
                    "unit_number": unit_one["unit_number"],
                    "title": "Edited Unit One",
                    "topics": edited_topics,
                }
            ],
        },
    )
    assert edited.status_code == 200, edited.text
    edited_body = edited.json()
    assert edited_body["subject_name"] == subject + " Renamed"
    assert edited_body["course_code"] == "LIB202"
    assert edited_body["extraction_status"] == "processing"
    assert edited_body["units"][0]["title"] == "Edited Unit One"
    assert edited_body["units"][0]["topics"][0]["title"] == edited_topics[0]["title"]
    assert _unit_ids(client, document_id) == ids_before

    outline_after = client.get(f"/api/documents/{document_id}/outline")
    assert outline_after.status_code == 200, outline_after.text
    before_units = outline_before.json()["units"]
    after_units = outline_after.json()["units"]
    assert [unit["id"] for unit in after_units] == [unit["id"] for unit in before_units]
    assert [topic["id"] for topic in after_units[0]["topics"]] == [
        topic["id"] for topic in before_units[0]["topics"]
    ]
    assert [
        subtopic["id"] for subtopic in after_units[0]["topics"][0]["subtopics"]
    ] == [
        subtopic["id"] for subtopic in before_units[0]["topics"][0]["subtopics"]
    ]

    # Structure edits cannot add/remove topics or subtopics.
    mismatch = client.patch(
        f"/api/syllabus/{document_id}",
        json={
            "units": [
                {
                    "unit_number": unit_one["unit_number"],
                    "topics": edited_topics[:-1],
                }
            ]
        },
    )
    assert mismatch.status_code == 422, mismatch.text

    confirmed = client.post(f"/api/syllabus/{document_id}/confirm")
    assert confirmed.status_code == 200, confirmed.text
    ready = confirmed.json()
    assert ready["extraction_status"] == "ready"
    assert ready["extraction_error"] is None
    assert ready["subject_name"] == subject + " Renamed"

    # Ready structure is locked; metadata rename is still supported.
    locked = client.patch(
        f"/api/syllabus/{document_id}",
        json={
            "units": [
                {
                    "unit_number": unit_one["unit_number"],
                    "title": "Too late",
                }
            ]
        },
    )
    assert locked.status_code == 409, locked.text
    renamed = client.patch(
        f"/api/syllabus/{document_id}", json={"subject_name": subject}
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["extraction_status"] == "ready"

    # Replaying the same upload token returns the same row, never a duplicate.
    replay = _upload(
        client, sample_pdf_path, subject=subject, token=token, review=True
    )
    assert replay.status_code == 201, replay.text
    assert replay.json()["document_id"] == document_id
    assert replay.json()["extraction_status"] == "ready"
    assert len(_find_by_subject(client, subject)) == 1

    # Study content can now be created against the shared ready syllabus.
    map_response = client.post(
        "/api/study/mind-maps/generate",
        json={
            "document_id": document_id,
            "title": "Ready map",
            "scope": {"selected_units": [1]},
        },
    )
    assert map_response.status_code == 201, map_response.text
    map_id = map_response.json()["id"]
    assert client.delete(f"/api/study/mind-maps/{map_id}").status_code == 204


def test_failed_extraction_retry_reuses_row_and_recovers(
    client, tmp_path: Path, sample_pdf_path: Path
) -> None:
    from reportlab.pdfgen import canvas

    blank = tmp_path / "scanned.pdf"
    pdf = canvas.Canvas(str(blank))
    pdf.showPage()
    pdf.save()

    token = uuid.uuid4().hex
    subject = f"Retry Subject {token[:6]}"
    failed = _upload(client, blank, subject=subject, token=token, review=True)
    assert failed.status_code == 422, failed.text
    assert "selectable text" in failed.json()["detail"]

    rows = _find_by_subject(client, subject)
    assert len(rows) == 1
    failed_doc = rows[0]
    assert failed_doc["extraction_status"] == "failed"
    assert failed_doc["extraction_error"]
    assert failed_doc["file_available"] is True
    assert failed_doc["unit_count"] == 0
    failed_id = failed_doc["document_id"]

    # Retry with the same upload token replaces the PDF in the same DB row.
    retried = _upload(
        client, sample_pdf_path, subject=subject, token=token, review=False
    )
    assert retried.status_code == 201, retried.text
    retried_doc = retried.json()
    assert retried_doc["document_id"] == failed_id
    assert retried_doc["extraction_status"] == "ready"
    assert retried_doc["extraction_error"] is None
    assert retried_doc["unit_count"] == 5
    assert len(_find_by_subject(client, subject)) == 1


def test_legacy_missing_structure_and_missing_file_are_surfaced(
    client, sample_pdf_path: Path
) -> None:
    from database import AsyncSessionLocal

    missing_structure = _upload(
        client,
        sample_pdf_path,
        subject=f"Legacy Structure {uuid.uuid4().hex[:6]}",
        review=False,
    )
    assert missing_structure.status_code == 201, missing_structure.text
    structure_id = missing_structure.json()["document_id"]

    async def remove_units() -> None:
        async with AsyncSessionLocal() as session:
            await session.execute(
                delete(DocumentUnit).where(
                    DocumentUnit.document_id == uuid.UUID(structure_id)
                )
            )
            await session.commit()

    client.portal.call(remove_units)
    listed = client.get("/api/documents", params={"limit": 200}).json()
    row = next(item for item in listed if item["document_id"] == structure_id)
    assert row["extraction_status"] == "failed"
    assert "No units" in (row["extraction_error"] or "")
    assert row["unit_count"] == 0

    # The legacy row is recoverable in place from its stored PDF.
    recovered = client.post(f"/api/syllabus/{structure_id}/extract")
    assert recovered.status_code == 200, recovered.text
    assert recovered.json()["extraction_status"] == "ready"
    assert recovered.json()["unit_count"] == 5

    # A legacy row whose file vanished is reported clearly and cannot extract.
    missing_file = _upload(
        client,
        sample_pdf_path,
        subject=f"Legacy File {uuid.uuid4().hex[:6]}",
    )
    assert missing_file.status_code == 201, missing_file.text
    file_id = missing_file.json()["document_id"]
    stored = _fetch_document(client, file_id)
    assert stored is not None
    path = Path(client.portal.call(lambda: None) or "") if False else None
    from storage_service import resolve_relative

    stored_path = resolve_relative(stored.relative_file_path)
    stored_path.unlink()

    rows = client.get("/api/documents", params={"limit": 200}).json()
    missing_row = next(item for item in rows if item["document_id"] == file_id)
    assert missing_row["file_available"] is False
    assert missing_row["extraction_status"] == "failed"
    assert "missing from storage" in (missing_row["extraction_error"] or "")
    attempt = client.post(f"/api/syllabus/{file_id}/extract")
    assert attempt.status_code == 409, attempt.text
    assert "missing" in attempt.json()["detail"].lower()


def test_safe_delete_blocks_dependencies_and_deletes_unused(
    client, sample_pdf_path: Path
) -> None:
    from database import AsyncSessionLocal
    from storage_service import resolve_relative

    subject = f"Safe Delete {uuid.uuid4().hex[:6]}"
    uploaded = _upload(client, sample_pdf_path, subject=subject)
    assert uploaded.status_code == 201, uploaded.text
    document_id = uploaded.json()["document_id"]
    stored = _fetch_document(client, document_id)
    assert stored is not None
    stored_path = resolve_relative(stored.relative_file_path)

    map_response = client.post(
        "/api/study/mind-maps/generate",
        json={
            "document_id": document_id,
            "title": "Dependency map",
            "scope": {"selected_units": [1]},
        },
    )
    assert map_response.status_code == 201, map_response.text
    map_id = map_response.json()["id"]

    blocked = client.delete(f"/api/syllabus/{document_id}")
    assert blocked.status_code == 409, blocked.text
    payload = blocked.json()
    assert "cannot be deleted" in payload["detail"]
    assert "mind maps" in payload["detail"]
    assert any(item["key"] == "mind_maps" and item["count"] == 1 for item in payload["dependencies"])
    assert stored_path.is_file()
    assert client.get(f"/api/documents/{document_id}/file").status_code == 200
    assert client.delete(f"/api/study/mind-maps/{map_id}").status_code == 204

    paper = client.post("/api/papers", json={"document_id": document_id})
    assert paper.status_code == 202, paper.text
    paper_id = paper.json()["paper_id"]
    assert _wait_for_ready(client, paper_id)["status"] == "ready"
    blocked_paper = client.delete(f"/api/syllabus/{document_id}")
    assert blocked_paper.status_code == 409, blocked_paper.text
    keys = {item["key"] for item in blocked_paper.json()["dependencies"]}
    assert "question_papers" in keys
    assert "answer_keys" in keys
    assert client.get(f"/api/papers/{paper_id}").status_code == 200

    # Remove the paper, then the orphaned syllabus deletes cleanly.
    assert client.delete(f"/api/papers/{paper_id}").status_code == 204
    deleted = client.delete(f"/api/syllabus/{document_id}")
    assert deleted.status_code == 204, deleted.text
    assert not stored_path.exists()
    assert document_id not in {
        row["document_id"] for row in client.get("/api/documents", params={"limit": 200}).json()
    }
    assert client.delete(f"/api/syllabus/{document_id}").status_code == 404

    # Unused uploads delete immediately and remove their stored file.
    unused = _upload(client, sample_pdf_path, subject=f"Unused {uuid.uuid4().hex[:6]}")
    assert unused.status_code == 201, unused.text
    unused_id = unused.json()["document_id"]
    unused_doc = _fetch_document(client, unused_id)
    assert unused_doc is not None
    unused_path = resolve_relative(unused_doc.relative_file_path)
    assert unused_path.is_file()
    assert client.delete(f"/api/syllabus/{unused_id}").status_code == 204
    assert not unused_path.exists()


def test_library_routes_enforce_ownership_and_upload_limit(
    client, sample_pdf_path: Path, monkeypatch
) -> None:
    subject = f"Owned Library {uuid.uuid4().hex[:6]}"
    uploaded = _upload(
        client, sample_pdf_path, subject=subject, token=uuid.uuid4().hex, review=True
    )
    assert uploaded.status_code == 201, uploaded.text
    document_id = uploaded.json()["document_id"]

    # Reject oversize uploads on the server before storing anything.
    import main
    from config import settings

    monkeypatch.setattr(settings, "max_upload_mb", 0)
    too_large = client.post(
        "/api/upload",
        files={
            "file": (
                "large.pdf",
                b"%PDF-1.4" + b"0" * 300,
                "application/pdf",
            )
        },
        data={"subject_name": "Oversize subject"},
    )
    assert too_large.status_code == 413, too_large.text
    monkeypatch.undo()

    saved_cookies = dict(client.cookies)
    client.cookies.clear()
    registered = client.post(
        "/api/auth/register",
        json={
            "email": _unique_email("library-intruder"),
            "password": "library-password-123",
        },
    )
    assert registered.status_code == 201, registered.text
    assert client.patch(f"/api/syllabus/{document_id}", json={"subject_name": "Steal"}).status_code == 404
    assert client.post(f"/api/syllabus/{document_id}/confirm").status_code == 404
    assert client.post(f"/api/syllabus/{document_id}/extract").status_code == 404
    assert client.delete(f"/api/syllabus/{document_id}").status_code == 404
    assert client.get(f"/api/documents/{document_id}/outline").status_code == 404
    assert document_id not in {
        row["document_id"] for row in client.get("/api/documents").json()
    }
    client.cookies.clear()
    client.cookies.update(saved_cookies)

    async def count_subject_rows() -> int:
        from database import AsyncSessionLocal

        async with AsyncSessionLocal() as session:
            return int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(Document)
                        .where(Document.subject_name == subject)
                    )
                ).scalar_one()
            )

    assert client.portal.call(count_subject_rows) == 1
    assert client.delete(f"/api/syllabus/{document_id}").status_code == 204


def test_create_paper_accepts_validated_logo_override(
    client, sample_pdf_path: Path
) -> None:
    subject = f"Logo Override {uuid.uuid4().hex[:6]}"
    uploaded = _upload(client, sample_pdf_path, subject=subject)
    assert uploaded.status_code == 201, uploaded.text
    document_id = uploaded.json()["document_id"]

    png_bytes = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    )
    logo_data = "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")

    invalid = client.post(
        "/api/papers",
        json={
            "document_id": document_id,
            "selected_units": [1],
            "logo_data": "data:image/png;base64,bm90IGFuIGltYWdl",
        },
    )
    assert invalid.status_code == 422, invalid.text

    created = client.post(
        "/api/papers",
        json={
            "document_id": document_id,
            "selected_units": [1],
            "logo_data": logo_data,
        },
    )
    assert created.status_code == 202, created.text
    paper_id = created.json()["paper_id"]
    assert _wait_for_ready(client, paper_id)["status"] == "ready"
    paper = client.get(f"/api/papers/{paper_id}")
    assert paper.status_code == 200, paper.text
    assert paper.json()["logo_data"] == logo_data
