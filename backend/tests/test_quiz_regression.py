"""Regression tests for practice quiz generation, persistence and ownership."""

from __future__ import annotations

import uuid
from pathlib import Path

PASSWORD = "quiz-regression-password-123"


def _unique_email(prefix: str) -> str:
    return f"{prefix}-{uuid.uuid4().hex[:10]}@example.com"


def _upload(client, sample_pdf_path: Path, subject: str) -> dict:
    with sample_pdf_path.open("rb") as handle:
        response = client.post(
            "/api/upload",
            files={"file": ("syllabus.pdf", handle, "application/pdf")},
            data={
                "subject_name": subject,
                "course_code": "QZ101",
                "institution_name": "Quiz Regression University",
            },
        )
    assert response.status_code == 201, response.text
    return response.json()


def _generate(client, document_id: str, **overrides):
    payload = {
        "document_id": document_id,
        "title": "Regression quiz",
        "scope": {},
        "question_count": 10,
        "question_type": "Multiple Choice Questions",
        **overrides,
    }
    return client.post("/api/study/quizzes/generate", json=payload)


def test_quiz_generation_rejects_invalid_question_counts(
    client, sample_pdf_path: Path
) -> None:
    document_id = _upload(
        client, sample_pdf_path, f"Quiz Count {uuid.uuid4().hex[:6]}"
    )["document_id"]
    for invalid in (0, 31, -5):
        response = _generate(client, document_id, question_count=invalid)
        assert response.status_code == 422, response.text


def test_mixed_quiz_generates_exact_count_and_all_types(
    client, sample_pdf_path: Path
) -> None:
    document_id = _upload(
        client, sample_pdf_path, f"Quiz Mixed {uuid.uuid4().hex[:6]}"
    )["document_id"]
    response = _generate(
        client, document_id, question_count=25, question_type="Mixed"
    )
    assert response.status_code == 201, response.text
    quiz = response.json()
    questions = quiz["questions"]

    assert len(questions) == 25
    assert len({question["text"].casefold() for question in questions}) == 25
    types = [question["question_type"] for question in questions]
    assert set(types) == {
        "Multiple Choice Questions",
        "True or False",
        "Fill in the Blanks",
    }

    for question in questions:
        assert question["text"].strip()
        assert question["explanation"].strip()
        assert len(question["options"]) == 4
        assert len({option.casefold() for option in question["options"]}) == 4
        assert question["correct_option"] in {"A", "B", "C", "D"}
        if question["question_type"] == "True or False":
            assert {"true", "false"} <= {
                option.casefold() for option in question["options"]
            }
            assert question["correct_option"] in {"A", "B"}

    # The saved quiz is durable and retrievable with identical questions.
    listed = client.get("/api/study/quizzes")
    assert listed.status_code == 200
    assert quiz["id"] in {row["id"] for row in listed.json()}
    fetched = client.get(f"/api/study/quizzes/{quiz['id']}")
    assert fetched.status_code == 200
    assert [question["id"] for question in fetched.json()["questions"]] == [
        question["id"] for question in questions
    ]

    assert client.delete(f"/api/study/quizzes/{quiz['id']}").status_code == 204


def test_quiz_honours_each_question_type(client, sample_pdf_path: Path) -> None:
    document_id = _upload(
        client, sample_pdf_path, f"Quiz Types {uuid.uuid4().hex[:6]}"
    )["document_id"]

    true_false = _generate(
        client, document_id, question_count=10, question_type="True or False"
    )
    assert true_false.status_code == 201, true_false.text
    tf_questions = true_false.json()["questions"]
    assert len(tf_questions) == 10
    assert all(
        question["question_type"] == "True or False" for question in tf_questions
    )

    fill_blank = _generate(
        client, document_id, question_count=10, question_type="Fill in the Blanks"
    )
    assert fill_blank.status_code == 201, fill_blank.text
    fb_questions = fill_blank.json()["questions"]
    assert len(fb_questions) == 10
    assert all(
        question["question_type"] == "Fill in the Blanks" for question in fb_questions
    )

    mcq = _generate(
        client, document_id, question_count=5, question_type="Multiple Choice Questions"
    )
    assert mcq.status_code == 201, mcq.text
    mcq_questions = mcq.json()["questions"]
    assert len(mcq_questions) == 5
    assert all(
        question["question_type"] == "Multiple Choice Questions"
        for question in mcq_questions
    )

    for quiz in (true_false, fill_blank, mcq):
        assert client.delete(f"/api/study/quizzes/{quiz.json()['id']}").status_code == 204


def test_thirty_question_mixed_quiz_across_multiple_units(
    client, sample_pdf_path: Path
) -> None:
    document_id = _upload(
        client, sample_pdf_path, f"Quiz Multi {uuid.uuid4().hex[:6]}"
    )["document_id"]
    response = _generate(
        client,
        document_id,
        question_count=30,
        question_type="Mixed",
        scope={"selected_units": [1, 2]},
    )
    assert response.status_code == 201, response.text
    quiz = response.json()
    questions = quiz["questions"]
    assert len(questions) == 30
    assert len({question["text"].casefold() for question in questions}) == 30
    assert {question["unit_number"] for question in questions} <= {1, 2}
    assert {question["question_type"] for question in questions} == {
        "Multiple Choice Questions",
        "True or False",
        "Fill in the Blanks",
    }
    assert client.delete(f"/api/study/quizzes/{quiz['id']}").status_code == 204


def test_quiz_ownership_isolation(client, sample_pdf_path: Path) -> None:
    document_id = _upload(
        client, sample_pdf_path, f"Quiz Owner {uuid.uuid4().hex[:6]}"
    )["document_id"]
    created = _generate(client, document_id, question_count=5)
    assert created.status_code == 201, created.text
    quiz_id = created.json()["id"]

    saved_cookies = dict(client.cookies)
    client.cookies.clear()
    registration = client.post(
        "/api/auth/register",
        json={
            "email": _unique_email("quiz-other"),
            "password": PASSWORD,
            "full_name": "Other Quiz Teacher",
        },
    )
    assert registration.status_code == 201, registration.text
    assert client.get(f"/api/study/quizzes/{quiz_id}").status_code == 404
    assert client.delete(f"/api/study/quizzes/{quiz_id}").status_code == 404

    client.cookies.clear()
    client.cookies.update(saved_cookies)
    assert client.get(f"/api/study/quizzes/{quiz_id}").status_code == 200
    assert client.delete(f"/api/study/quizzes/{quiz_id}").status_code == 204


def test_legacy_saved_question_defaults_to_mcq() -> None:
    from study_schemas import QuizQuestion

    question = QuizQuestion.model_validate(
        {
            "id": "legacy-question",
            "text": "Legacy saved question?",
            "options": ["One", "Two", "Three", "Four"],
            "correct_option": "A",
            "explanation": "Saved before question_type existed.",
            "unit_number": 1,
            "topic_title": None,
        }
    )
    assert question.question_type == "Multiple Choice Questions"


def test_legacy_saved_questions_are_normalised() -> None:
    from datetime import datetime, timezone

    from models import PracticeQuiz
    from study_service import _coerce_saved_question, _quiz_out

    short_true_false = _coerce_saved_question(
        {
            "id": "legacy-tf",
            "text": "Palm OS is a subtopic of Major Handheld Operating Systems in Unit 4.",
            "type": "true_false",
            "options": ["True", "False"],
            "correct_option": "A",
            "explanation": "Palm OS is listed in Unit 4.",
            "unit_number": 4,
            "topic_title": "Major Handheld Operating Systems",
        }
    )
    assert short_true_false is not None
    assert short_true_false.options == [
        "True",
        "False",
        "Cannot be determined",
        "Not in syllabus",
    ]
    assert short_true_false.correct_option == "A"
    assert short_true_false.question_type == "True or False"

    text_answer = _coerce_saved_question(
        {
            "text": "Which OS?",
            "options": ["Linux OS", "Symbian OS", "Palm OS", "Windows OS"],
            "correct_option": "Linux OS",
        }
    )
    assert text_answer is not None
    assert text_answer.correct_option == "A"

    assert _coerce_saved_question("garbage") is None
    assert _coerce_saved_question({"text": "No options", "options": []}) is None

    # This fixture represents a persisted quiz. SQLAlchemy supplies the UUID
    # on insert, so assign it explicitly for this in-memory row.
    quiz_id = uuid.uuid4()
    row = PracticeQuiz(
        id=quiz_id,
        teacher_id=uuid.uuid4(),
        document_id=uuid.uuid4(),
        title="Legacy quiz",
        questions=[
            {
                "id": "q1",
                "text": "Legacy true/false?",
                "options": ["True", "False"],
                "correct_option": "B",
                "unit_number": 1,
            },
            "garbage",
        ],
        generation_source="study-engine",
        quiz_mode="Practice Mode",
        timer_seconds=None,
        created_at=datetime.now(timezone.utc),
    )
    output = _quiz_out(row)
    assert output.id == quiz_id
    assert len(output.questions) == 1
    assert output.questions[0].options[1] == "False"
    assert output.questions[0].correct_option == "B"
