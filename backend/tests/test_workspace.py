"""End-to-end tests for the additive AI STUDY WORKSPACE module."""

from __future__ import annotations

import uuid
from pathlib import Path

PASSWORD = "workspace-password-123"
PRIMARY_EMAIL = "pytest.teacher@example.com"
PRIMARY_PASSWORD = "pytest-password-123"


def _unique_email(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}@example.com"


def _upload(client, sample_pdf_path: Path, subject: str) -> dict:
    with sample_pdf_path.open("rb") as handle:
        response = client.post(
            "/api/upload",
            files={"file": ("syllabus.pdf", handle, "application/pdf")},
            data={
                "subject_name": subject,
                "course_code": "WS101",
                "institution_name": "Workspace Test University",
            },
        )
    assert response.status_code == 201, response.text
    return response.json()


def _switch_to_other_teacher(client) -> None:
    """Reuse the app's single test client while changing the session cookie."""
    client.post("/api/auth/logout")
    registered = client.post(
        "/api/auth/register",
        json={
            "email": _unique_email("workspace-other"),
            "password": PASSWORD,
            "full_name": "Other Workspace Teacher",
        },
    )
    assert registered.status_code == 201, registered.text


def _login_primary(client) -> None:
    client.post("/api/auth/logout")
    response = client.post(
        "/api/auth/login",
        json={"email": PRIMARY_EMAIL, "password": PRIMARY_PASSWORD},
    )
    assert response.status_code == 200, response.text


def test_workspace_routes_require_login() -> None:
    from fastapi.testclient import TestClient

    import main

    with TestClient(main.app) as anon:
        assert anon.get("/api/workspace/tutor/threads").status_code == 401
        assert anon.get("/api/workspace/audio").status_code == 401
        assert anon.get("/api/workspace/presentations").status_code == 401
        assert anon.post("/api/workspace/tutor/threads", json={}).status_code == 401


def test_document_outline_and_inline_file(client, sample_pdf_path: Path) -> None:
    document = _upload(
        client, sample_pdf_path, f"Outline Subject {uuid.uuid4().hex[:6]}"
    )
    document_id = document["document_id"]

    first = client.get(f"/api/documents/{document_id}/outline")
    assert first.status_code == 200, first.text
    outline = first.json()
    assert outline["document_id"] == document_id
    assert len(outline["units"]) == 5
    assert [unit["unit_number"] for unit in outline["units"]] == [1, 2, 3, 4, 5]
    for unit in outline["units"]:
        assert unit["id"] == f"u{unit['unit_number']}"
        assert 1 <= unit["page_start"] <= unit["page_end"] <= outline["page_count"]
        assert unit["topics"]
        for index, topic in enumerate(unit["topics"], start=1):
            assert topic["id"] == f"u{unit['unit_number']}-t{index}"
            assert unit["page_start"] <= topic["page_start"] <= topic["page_end"]
            assert topic["page_end"] <= unit["page_end"]
            for sub_index, subtopic in enumerate(topic["subtopics"], start=1):
                assert (
                    subtopic["id"]
                    == f"u{unit['unit_number']}-t{index}-s{sub_index}"
                )
                assert topic["page_start"] <= subtopic["page_start"]
                assert subtopic["page_end"] <= topic["page_end"]

    second = client.get(f"/api/documents/{document_id}/outline")
    assert second.status_code == 200
    assert second.json() == outline

    inline = client.get(f"/api/documents/{document_id}/file")
    assert inline.status_code == 200, inline.text
    assert inline.headers["content-type"].startswith("application/pdf")
    assert inline.headers["content-disposition"].startswith("inline;")
    assert inline.content.startswith(b"%PDF")

    ranged = client.get(
        f"/api/documents/{document_id}/file", headers={"Range": "bytes=0-99"}
    )
    assert ranged.status_code == 206, ranged.text
    assert ranged.headers["content-range"].startswith("bytes 0-99/")
    assert len(ranged.content) == 100

    _switch_to_other_teacher(client)
    assert client.get(f"/api/documents/{document_id}/file").status_code == 404
    assert client.get(f"/api/documents/{document_id}/outline").status_code == 404


def test_tutor_thread_lifecycle(client, sample_pdf_path: Path) -> None:
    document = _upload(
        client, sample_pdf_path, f"Tutor Subject {uuid.uuid4().hex[:6]}"
    )
    document_id = document["document_id"]
    unit_number = document["units"][0]["unit_number"]
    topic = document["units"][0]["topics"][0]["title"]
    scope = {
        "selected_units": [unit_number],
        "selected_topics": {str(unit_number): [topic]},
        "selected_subtopics": {},
    }

    created = client.post(
        "/api/workspace/tutor/threads",
        json={
            "document_id": document_id,
            "scope": scope,
            "question": "Explain the main idea of this topic.",
        },
    )
    assert created.status_code == 201, created.text
    thread = created.json()
    assert thread["document_id"] == document_id
    assert thread["scope"]["selected_units"] == [unit_number]
    assert len(thread["messages"]) == 2
    assert thread["messages"][0]["role"] == "user"
    assert thread["messages"][1]["role"] == "assistant"
    assert thread["messages"][1]["content"].strip()
    assert thread["messages"][1]["source"] in {"ai", "syllabus"}
    for citation in thread["messages"][1]["citations"]:
        assert citation["unit_number"] == unit_number

    thread_id = thread["id"]
    listed = client.get(
        "/api/workspace/tutor/threads", params={"document_id": document_id}
    )
    assert listed.status_code == 200, listed.text
    page = listed.json()
    assert page["total"] >= 1
    assert thread_id in {item["id"] for item in page["items"]}
    assert page["limit"] >= 1

    follow_up = client.post(
        f"/api/workspace/tutor/threads/{thread_id}/messages",
        json={"content": "Give me a one-sentence recap."},
    )
    assert follow_up.status_code == 200, follow_up.text
    updated = follow_up.json()
    assert len(updated["messages"]) == 4
    assert updated["messages"][2]["content"] == "Give me a one-sentence recap."

    detail = client.get(f"/api/workspace/tutor/threads/{thread_id}")
    assert detail.status_code == 200
    assert len(detail.json()["messages"]) == 4

    _switch_to_other_teacher(client)
    assert client.get(f"/api/workspace/tutor/threads/{thread_id}").status_code == 404
    assert (
        client.post(
            f"/api/workspace/tutor/threads/{thread_id}/messages",
            json={"content": "Steal this thread."},
        ).status_code
        == 404
    )

    _login_primary(client)
    deleted = client.delete(f"/api/workspace/tutor/threads/{thread_id}")
    assert deleted.status_code == 204
    assert client.get(f"/api/workspace/tutor/threads/{thread_id}").status_code == 404


def test_audio_lesson_lifecycle(client, sample_pdf_path: Path) -> None:
    document = _upload(
        client, sample_pdf_path, f"Audio Subject {uuid.uuid4().hex[:6]}"
    )
    document_id = document["document_id"]

    generated = client.post(
        "/api/workspace/audio/generate",
        json={"document_id": document_id, "segment_count": 4},
    )
    assert generated.status_code == 201, generated.text
    lesson = generated.json()
    assert lesson["document_id"] == document_id
    assert 2 <= len(lesson["segments"]) <= 10
    assert lesson["total_seconds"] > 0
    assert lesson["source"] in {"ai", "syllabus"}
    for segment in lesson["segments"]:
        assert segment["heading"].strip()
        assert segment["script"].strip()
        assert segment["estimated_seconds"] > 0

    lesson_id = lesson["id"]
    listed = client.get(
        "/api/workspace/audio", params={"document_id": document_id}
    )
    assert listed.status_code == 200, listed.text
    page = listed.json()
    assert page["total"] >= 1
    assert lesson_id in {item["id"] for item in page["items"]}

    detail = client.get(f"/api/workspace/audio/{lesson_id}")
    assert detail.status_code == 200
    assert detail.json()["segments"] == lesson["segments"]

    exported = client.get(f"/api/workspace/audio/{lesson_id}/export.txt")
    assert exported.status_code == 200, exported.text
    assert exported.headers["content-type"].startswith("text/plain")
    assert lesson["segments"][0]["heading"] in exported.text

    deleted = client.delete(f"/api/workspace/audio/{lesson_id}")
    assert deleted.status_code == 204
    assert client.get(f"/api/workspace/audio/{lesson_id}").status_code == 404


def test_presentation_lifecycle_and_pptx(client, sample_pdf_path: Path) -> None:
    document = _upload(
        client, sample_pdf_path, f"Slides Subject {uuid.uuid4().hex[:6]}"
    )
    document_id = document["document_id"]

    generated = client.post(
        "/api/workspace/presentations/generate",
        json={"document_id": document_id, "slide_count": 6},
    )
    assert generated.status_code == 201, generated.text
    deck = generated.json()
    assert deck["document_id"] == document_id
    assert 3 <= len(deck["slides"]) <= 20
    assert deck["source"] in {"ai", "syllabus"}
    assert deck["slides"][0]["title"].strip()

    deck_id = deck["id"]
    listed = client.get(
        "/api/workspace/presentations", params={"document_id": document_id}
    )
    assert listed.status_code == 200, listed.text
    page = listed.json()
    assert page["total"] >= 1
    assert deck_id in {item["id"] for item in page["items"]}

    download = client.get(f"/api/workspace/presentations/{deck_id}/download")
    assert download.status_code == 200, download.text
    assert download.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    )
    assert download.content.startswith(b"PK")

    deleted = client.delete(f"/api/workspace/presentations/{deck_id}")
    assert deleted.status_code == 204
    assert client.get(f"/api/workspace/presentations/{deck_id}").status_code == 404


def test_workspace_rejects_empty_or_foreign_scope(client, sample_pdf_path: Path) -> None:
    document = _upload(
        client, sample_pdf_path, f"Scope Subject {uuid.uuid4().hex[:6]}"
    )
    document_id = document["document_id"]

    empty = client.post(
        "/api/workspace/audio/generate",
        json={"document_id": document_id, "scope": {"selected_units": [99]}},
    )
    assert empty.status_code == 422, empty.text

    missing = client.post(
        "/api/workspace/presentations/generate",
        json={"document_id": str(uuid.uuid4())},
    )
    assert missing.status_code == 404, missing.text
