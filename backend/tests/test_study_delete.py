"""Regression tests for individual STUDY DELETE endpoints and ownership."""

from __future__ import annotations

import uuid
from pathlib import Path

from fastapi.testclient import TestClient

import main

PASSWORD = "delete-test-password-123"


def _unique_email(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}@example.com"


def _upload(client: TestClient, sample_pdf_path: Path, subject: str) -> dict:
    with sample_pdf_path.open("rb") as handle:
        response = client.post(
            "/api/upload",
            files={"file": ("syllabus.pdf", handle, "application/pdf")},
            data={
                "subject_name": subject,
                "course_code": "DEL101",
                "institution_name": "Delete Test University",
            },
        )
    assert response.status_code == 201, response.text
    return response.json()


def test_study_delete_endpoints_require_authentication() -> None:
    fake_id = str(uuid.uuid4())
    with TestClient(main.app) as anon:
        assert anon.delete(f"/api/study/mind-maps/{fake_id}").status_code == 401
        assert anon.delete(f"/api/study/notes/{fake_id}").status_code == 401
        assert anon.delete(f"/api/study/flashcard-decks/{fake_id}").status_code == 401
        assert anon.delete(f"/api/study/quizzes/{fake_id}").status_code == 401


def test_individual_study_deletes_and_ownership_isolation(
    client: TestClient, sample_pdf_path: Path
) -> None:
    document = _upload(client, sample_pdf_path, f"Delete Scope {uuid.uuid4().hex[:6]}")
    document_id = document["document_id"]
    scope = {"selected_units": [1], "selected_topics": {}, "selected_subtopics": {}}

    # Create two of each so we verify only the requested record is deleted
    mm_a = client.post(
        "/api/study/mind-maps/generate",
        json={"document_id": document_id, "title": "MM Keep", "scope": scope},
    )
    mm_b = client.post(
        "/api/study/mind-maps/generate",
        json={"document_id": document_id, "title": "MM Delete", "scope": scope},
    )
    assert mm_a.status_code == 201 and mm_b.status_code == 201
    mm_keep_id, mm_del_id = mm_a.json()["id"], mm_b.json()["id"]

    note_a = client.post(
        "/api/study/notes/generate",
        json={"document_id": document_id, "unit_number": 1, "title": "Note Keep"},
    )
    note_b = client.post(
        "/api/study/notes/generate",
        json={"document_id": document_id, "unit_number": 1, "title": "Note Delete"},
    )
    assert note_a.status_code == 201 and note_b.status_code == 201
    note_keep_id, note_del_id = note_a.json()["id"], note_b.json()["id"]

    deck_a = client.post(
        "/api/study/flashcard-decks/generate",
        json={"document_id": document_id, "title": "Deck Keep", "scope": scope, "card_count": 4},
    )
    deck_b = client.post(
        "/api/study/flashcard-decks/generate",
        json={"document_id": document_id, "title": "Deck Delete", "scope": scope, "card_count": 4},
    )
    assert deck_a.status_code == 201 and deck_b.status_code == 201
    deck_keep_id, deck_del_id = deck_a.json()["id"], deck_b.json()["id"]

    quiz_a = client.post(
        "/api/study/quizzes/generate",
        json={"document_id": document_id, "title": "Quiz Keep", "scope": scope, "question_count": 3},
    )
    quiz_b = client.post(
        "/api/study/quizzes/generate",
        json={"document_id": document_id, "title": "Quiz Delete", "scope": scope, "question_count": 3},
    )
    assert quiz_a.status_code == 201 and quiz_b.status_code == 201
    quiz_keep_id, quiz_del_id = quiz_a.json()["id"], quiz_b.json()["id"]

    # Submit an attempt on quiz_b to verify child QuizAttempt rows cascade cleanly
    q_items = quiz_b.json()["questions"]
    attempt_resp = client.post(
        f"/api/study/quizzes/{quiz_del_id}/attempts",
        json={"answers": {q_items[0]["id"]: "A"}},
    )
    assert attempt_resp.status_code == 201

    # Second teacher cannot delete any of the first teacher's records
    saved_cookies = dict(client.cookies)
    client.cookies.clear()
    reg = client.post(
        "/api/auth/register",
        json={
            "email": _unique_email("other-del"),
            "password": PASSWORD,
            "full_name": "Other Teacher",
        },
    )
    assert reg.status_code == 201
    assert client.delete(f"/api/study/mind-maps/{mm_del_id}").status_code == 404
    assert client.delete(f"/api/study/notes/{note_del_id}").status_code == 404
    assert client.delete(f"/api/study/flashcard-decks/{deck_del_id}").status_code == 404
    assert client.delete(f"/api/study/quizzes/{quiz_del_id}").status_code == 404
    client.cookies.clear()
    client.cookies.update(saved_cookies)

    # Owner deletes only the target records -> 204
    assert client.delete(f"/api/study/mind-maps/{mm_del_id}").status_code == 204
    assert client.delete(f"/api/study/notes/{note_del_id}").status_code == 204
    assert client.delete(f"/api/study/flashcard-decks/{deck_del_id}").status_code == 204
    assert client.delete(f"/api/study/quizzes/{quiz_del_id}").status_code == 204

    # Deleted records return 404 on repeat delete / get
    assert client.delete(f"/api/study/mind-maps/{mm_del_id}").status_code == 404
    assert client.delete(f"/api/study/notes/{note_del_id}").status_code == 404
    assert client.delete(f"/api/study/flashcard-decks/{deck_del_id}").status_code == 404
    assert client.delete(f"/api/study/quizzes/{quiz_del_id}").status_code == 404

    # Kept records and uploaded syllabus document remain intact
    assert mm_keep_id in {row["id"] for row in client.get("/api/study/mind-maps").json()}
    assert note_keep_id in {row["id"] for row in client.get("/api/study/notes").json()}
    assert deck_keep_id in {row["id"] for row in client.get("/api/study/flashcard-decks").json()}
    assert quiz_keep_id in {row["id"] for row in client.get("/api/study/quizzes").json()}
    assert client.get(f"/api/documents/{document_id}/file").status_code == 200
    assert document_id in {
        row["document_id"] for row in client.get("/api/documents").json()
    }
