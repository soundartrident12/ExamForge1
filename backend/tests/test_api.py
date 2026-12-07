from __future__ import annotations

import io
import time
import base64
from pathlib import Path

import pymupdf
from docx import Document as WordDocument


def _wait_for_ready(client, paper_id: str, timeout: float = 60.0) -> dict:
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        response = client.get(f"/api/papers/{paper_id}/status")
        assert response.status_code == 200, response.text
        last = response.json()
        if last["status"] in ("ready", "failed"):
            return last
        time.sleep(0.25)
    raise AssertionError(f"Paper did not finish in time: {last}")


def test_upload_generate_preview_and_download(client, sample_pdf_path: Path) -> None:
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["database"] is True

    with sample_pdf_path.open("rb") as handle:
        upload = client.post(
            "/api/upload",
            files={
                "file": ("sample_syllabus.pdf", handle, "application/pdf"),
                "logo": (
                    "logo.png",
                    io.BytesIO(
                        base64.b64decode(
                            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
                        )
                    ),
                    "image/png",
                ),
            },
            data={
                "subject_name": "Data Structures and Algorithms",
                "course_code": "CS301",
                "exam_date": "10 Dec 2026",
                "duration": "3 Hours",
                "difficulty": "Hard",
                "institution_name": "Test University",
                "exam_title": "End Semester Examination",
            },
        )
    assert upload.status_code == 201, upload.text
    document = upload.json()
    assert document["segmentation_method"] == "regex"
    assert document["difficulty"] == "Hard"
    assert document["logo_data"].startswith("data:image/png;base64,")
    assert len(document["units"]) == 5
    assert [unit["unit_number"] for unit in document["units"]] == [1, 2, 3, 4, 5]

    created = client.post("/api/papers", json={"document_id": document["document_id"]})
    assert created.status_code == 202, created.text
    paper_id = created.json()["paper_id"]

    status = _wait_for_ready(client, paper_id)
    assert status["status"] == "ready", status
    assert status["progress"]["percent"] == 100

    paper = client.get(f"/api/papers/{paper_id}")
    assert paper.status_code == 200, paper.text
    data = paper.json()
    assert data["difficulty"] == "Hard"
    assert data["logo_data"].startswith("data:image/png;base64,")
    assert len(data["questions"]) == 30
    numbers = sorted({q["question_number"] for q in data["questions"]})
    assert numbers == list(range(1, 26))
    for question in data["questions"]:
        assert question["bloom_level"] in ("K1", "K2", "K3", "K4")
        assert question["course_outcome"] == f"CO{question['unit_number']}"

    answer = client.get(f"/api/papers/{paper_id}/answer-key")
    assert answer.status_code == 200, answer.text
    assert len(answer.json()["entries"]) == 30
    assert answer.json()["logo_data"].startswith("data:image/png;base64,")

    qp = client.get(f"/api/export/{paper_id}/questions")
    assert qp.status_code == 200
    assert qp.headers["content-type"] == "application/pdf"
    assert qp.content.startswith(b"%PDF")

    ak = client.get(f"/api/export/{paper_id}/answers")
    assert ak.status_code == 200
    assert ak.content.startswith(b"%PDF")

    qp_text = "".join(page.get_text() for page in pymupdf.open(stream=qp.content, filetype="pdf"))
    ak_text = "".join(page.get_text() for page in pymupdf.open(stream=ak.content, filetype="pdf"))
    assert "PART A" in qp_text
    assert "Q25" in qp_text
    assert "CO1" in qp_text
    assert "CO / K-Level" in qp_text
    assert "Hard" in qp_text
    assert "Correct option" in ak_text
    assert "Draft for faculty review" in ak_text

    docx = client.get(f"/api/export/{paper_id}/questions.docx")
    assert docx.status_code == 200, docx.text
    assert docx.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    )
    assert docx.content.startswith(b"PK")
    word = WordDocument(io.BytesIO(docx.content))
    assert len(word.inline_shapes) == 1
    word_text = "\n".join(paragraph.text for paragraph in word.paragraphs)
    assert "PART A" in word_text
    assert "CO1 |" in word_text

    edited = client.patch(
        f"/api/papers/{paper_id}/questions/1",
        json={
            "text": "Which data structure follows first-in-first-out order?",
            "options": ["Stack", "Queue", "Tree", "Graph"],
            "bloom_level": "K3",
            "answer": {"correct_option": "B", "explanation": "A queue is FIFO."},
        },
    )
    assert edited.status_code == 200, edited.text
    edited_data = edited.json()
    assert edited_data["question"]["text"].startswith("Which data structure follows")
    assert edited_data["question"]["bloom_level"] == "K3"
    assert edited_data["question"]["course_outcome"] == "CO1"
    assert edited_data["answer"]["correct_option"] == "B"

    invalid_edit = client.patch(
        f"/api/papers/{paper_id}/questions/1",
        json={"course_outcome": "CO2"},
    )
    assert invalid_edit.status_code == 422

    essay_edit = client.patch(
        f"/api/papers/{paper_id}/questions/21",
        json={
            "variant": "a",
            "text": "Discuss the major principles of the unit with suitable examples.",
        },
    )
    assert essay_edit.status_code == 200, essay_edit.text
    assert essay_edit.json()["question"]["variant"] == "a"

    regenerated = client.post(
        f"/api/papers/{paper_id}/questions/1/regenerate",
        json={},
    )
    assert regenerated.status_code == 200, regenerated.text
    assert regenerated.json()["question"]["question_number"] == 1
    assert regenerated.json()["answer"]["correct_option"] in ("A", "B", "C", "D")

    # PDFs should regenerate transparently after invalidation.
    qp_again = client.get(f"/api/export/{paper_id}/questions")
    assert qp_again.status_code == 200
    assert qp_again.content.startswith(b"%PDF")
