from __future__ import annotations

import io
import time
import uuid
from pathlib import Path

from docx import Document as WordDocument

PASSWORD = "supersecret123"


def _unique_email(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}@example.com"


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


def _upload(client, sample_pdf_path: Path, *, subject: str = "Auth Test Subject") -> dict:
    with sample_pdf_path.open("rb") as handle:
        response = client.post(
            "/api/upload",
            files={"file": ("syllabus.pdf", handle, "application/pdf")},
            data={
                "subject_name": subject,
                "course_code": "AT101",
                "institution_name": "Test University",
            },
        )
    assert response.status_code == 201, response.text
    return response.json()


def _create_paper(client, document_id: str, **extra) -> str:
    created = client.post(
        "/api/papers", json={"document_id": document_id, **extra}
    )
    assert created.status_code == 202, created.text
    return created.json()["paper_id"]


# ---------------------------------------------------------------------------
# Authentication
# ---------------------------------------------------------------------------


def test_protected_routes_require_login() -> None:
    from fastapi.testclient import TestClient

    import main

    with TestClient(main.app) as anon:
        assert anon.get("/api/auth/me").status_code == 401
        assert anon.get("/api/documents").status_code == 401
        assert anon.get("/api/papers").status_code == 401
        assert anon.get("/api/patterns").status_code == 401
        assert anon.post("/api/papers", json={}).status_code == 401


def test_registration_login_logout_lifecycle(client) -> None:
    email = _unique_email("lifecycle")
    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401

    registered = client.post(
        "/api/auth/register", json={"email": email, "password": PASSWORD}
    )
    assert registered.status_code == 201, registered.text
    assert registered.json()["teacher"]["email"] == email

    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["teacher"]["email"] == email

    # Email is normalised (case-insensitive login).
    duplicate = client.post(
        "/api/auth/register", json={"email": email.upper(), "password": PASSWORD}
    )
    assert duplicate.status_code == 409

    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401

    wrong = client.post(
        "/api/auth/login", json={"email": email, "password": "not-the-password"}
    )
    assert wrong.status_code == 401

    logged_in = client.post(
        "/api/auth/login", json={"email": email.upper(), "password": PASSWORD}
    )
    assert logged_in.status_code == 200, logged_in.text
    assert logged_in.json()["teacher"]["email"] == email


def test_teacher_cannot_access_another_teachers_data(client, sample_pdf_path: Path) -> None:
    body = _upload(client, sample_pdf_path, subject="Owner Only Subject")
    paper_id = _create_paper(client, body["document_id"])
    assert _wait_for_ready(client, paper_id)["status"] == "ready"

    # Owner can access everything.
    assert client.get(f"/api/papers/{paper_id}").status_code == 200
    assert client.get(f"/api/papers/{paper_id}/download/pdf").status_code == 200

    # Switch to a freshly registered teacher.
    assert client.post("/api/auth/logout").status_code == 204
    other = _unique_email("intruder")
    assert (
        client.post(
            "/api/auth/register", json={"email": other, "password": PASSWORD}
        ).status_code
        == 201
    )

    listed = client.get("/api/papers")
    assert listed.status_code == 200
    assert paper_id not in {item["id"] for item in listed.json()}

    documents = client.get("/api/documents")
    assert documents.status_code == 200
    assert body["document_id"] not in {
        item["document_id"] for item in documents.json()
    }

    # Direct access by id is denied, not merely hidden from lists.
    assert client.get(f"/api/papers/{paper_id}").status_code == 404
    assert client.get(f"/api/papers/{paper_id}/status").status_code == 404
    assert client.get(f"/api/papers/{paper_id}/download/pdf").status_code == 404
    assert client.get(f"/api/papers/{paper_id}/download/docx").status_code == 404
    assert client.get(f"/api/papers/{paper_id}/download/answer-key").status_code == 404
    assert client.get(f"/api/export/{paper_id}/answers.docx").status_code == 404
    assert client.get(f"/api/syllabus/{body['document_id']}/download").status_code == 404
    assert client.delete(f"/api/papers/{paper_id}").status_code == 404
    assert client.delete(f"/api/syllabus/{body['document_id']}").status_code == 404


# ---------------------------------------------------------------------------
# Flexible, per-unit patterns
# ---------------------------------------------------------------------------


def test_flexible_pattern_numbers_and_marks(client, sample_pdf_path: Path) -> None:
    body = _upload(client, sample_pdf_path, subject="Flexible Pattern Subject")
    pattern = {
        "name": "Two-unit custom pattern",
        "duration": "2 Hours",
        "difficulty": "Balanced",
        "per_unit": [
            {"unit_number": 1, "mcq_count": 2, "short_count": 0, "essay_pair_count": 1},
            {"unit_number": 2, "mcq_count": 0, "short_count": 1, "essay_pair_count": 0},
        ],
    }
    created = client.post(
        "/api/papers",
        json={
            "document_id": body["document_id"],
            "selected_units": [1, 2],
            "pattern": pattern,
        },
    )
    assert created.status_code == 202, created.text
    paper_id = created.json()["paper_id"]

    status = _wait_for_ready(client, paper_id)
    assert status["status"] == "ready", status

    data = client.get(f"/api/papers/{paper_id}").json()
    assert data["max_marks"] == 17
    assert data["duration"] == "2 Hours"
    assert data["selected_units"] == [1, 2]
    assert data["per_unit_pattern"] == pattern["per_unit"]

    questions = data["questions"]
    assert len(questions) == 5
    by_part = {part: [q for q in questions if q["part"] == part] for part in "ABC"}
    assert len(by_part["A"]) == 2
    assert len(by_part["B"]) == 1
    assert len(by_part["C"]) == 2
    assert sorted({q["question_number"] for q in questions}) == [1, 2, 3, 4]
    assert sorted(
        (q["question_number"], q["variant"]) for q in by_part["C"]
    ) == [(4, "a"), (4, "b")]

    # Marks per numbered question count a pair once.
    numbered_marks = {
        number: next(q["marks"] for q in questions if q["question_number"] == number)
        for number in {q["question_number"] for q in questions}
    }
    assert numbered_marks == {1: 1, 2: 1, 3: 5, 4: 10}
    assert sum(numbered_marks.values()) == 17

    # Stored answer key carries both alternatives of the either/or pair.
    answer = client.get(f"/api/papers/{paper_id}/answer-key").json()
    variants = sorted(
        entry["question"]["variant"]
        for entry in answer["entries"]
        if entry["question"]["question_number"] == 4
    )
    assert variants == ["a", "b"]


def test_pattern_missing_selected_unit_is_rejected(client, sample_pdf_path: Path) -> None:
    body = _upload(client, sample_pdf_path, subject="Invalid Pattern Subject")
    response = client.post(
        "/api/papers",
        json={
            "document_id": body["document_id"],
            "selected_units": [1, 2],
            "pattern": {
                "per_unit": [
                    {
                        "unit_number": 1,
                        "mcq_count": 1,
                        "short_count": 0,
                        "essay_pair_count": 0,
                    }
                ]
            },
        },
    )
    assert response.status_code == 422, response.text
    assert "Missing units" in response.json()["detail"]


def test_saved_pattern_crud_and_reuse(client) -> None:
    name = f"Saved Pattern {uuid.uuid4().hex[:6]}"
    created = client.post(
        "/api/patterns",
        json={
            "name": name,
            "duration": "90 Minutes",
            "difficulty": "Easy",
            "per_unit": [
                {"unit_number": 1, "mcq_count": 4, "short_count": 1, "essay_pair_count": 0}
            ],
            "is_default": True,
        },
    )
    assert created.status_code == 201, created.text
    pattern = created.json()
    assert pattern["max_marks"] == 9
    assert pattern["is_default"] is True

    listed = client.get("/api/patterns").json()
    assert any(item["id"] == pattern["id"] for item in listed)

    updated = client.put(
        f"/api/patterns/{pattern['id']}",
        json={
            "name": name + " (edited)",
            "per_unit": [
                {"unit_number": 1, "mcq_count": 1, "short_count": 0, "essay_pair_count": 1}
            ],
            "is_default": False,
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["max_marks"] == 11
    assert updated.json()["name"].endswith("(edited)")

    deleted = client.delete(f"/api/patterns/{pattern['id']}")
    assert deleted.status_code == 204
    assert all(
        item["id"] != pattern["id"] for item in client.get("/api/patterns").json()
    )


# ---------------------------------------------------------------------------
# Answer key (.docx)
# ---------------------------------------------------------------------------


def test_answer_key_docx_contains_both_either_or_alternatives(
    client, sample_pdf_path: Path
) -> None:
    body = _upload(client, sample_pdf_path, subject="Answer Key Docx Subject")
    paper_id = _create_paper(client, body["document_id"])
    assert _wait_for_ready(client, paper_id)["status"] == "ready"

    response = client.get(f"/api/export/{paper_id}/answers.docx")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    assert response.content.startswith(b"PK")

    document = WordDocument(io.BytesIO(response.content))
    text = "\n".join(paragraph.text for paragraph in document.paragraphs)

    assert "ANSWER KEY" in text
    assert "PART A" in text
    assert "PART B" in text
    assert "PART C" in text
    # Both alternatives of every Part C pair are present, separated by OR.
    assert "Q21 (a)" in text
    assert "Q21 (b)" in text
    assert "Q25 (a)" in text
    assert "Q25 (b)" in text
    assert "\nOR\n" in f"\n{text}\n"

    # One editable MCQ answer table exists with the expected header.
    answer_tables = [
        table
        for table in document.tables
        if table.rows and table.rows[0].cells[0].text == "Q.No"
    ]
    assert answer_tables
    header = [cell.text for cell in answer_tables[0].rows[0].cells]
    assert header[:2] == ["Q.No", "Correct Option"]

    # Footers carry page numbers where the renderer supports fields.
    footer_xml = document.sections[0].footer.paragraphs[0]._p.xml
    assert "PAGE" in footer_xml
