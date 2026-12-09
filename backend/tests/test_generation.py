from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import ValidationError

from ai_generator import QuestionGenerator
from config import Settings
from generation_service import assemble_paper
from pdf_service import (
    ExamContext,
    ExamQuestionData,
    AnswerData,
    PdfValidationError,
    extract_pdf,
    generate_answer_key_pdf,
    generate_question_paper_pdf,
)
from schemas import AnswerDraft, DraftQuestion, ExamPaperDraft


def _mock_generator() -> QuestionGenerator:
    return QuestionGenerator(Settings(ai_mode="mock"))


@pytest.mark.asyncio
async def test_mock_units_assemble_into_strict_90_mark_paper() -> None:
    generator = _mock_generator()
    generations = {}
    for unit in range(1, 6):
        generations[unit] = await generator.generate_unit(
            unit,
            f"Unit {unit} Topic",
            f"Unit {unit} content. " * 100,
            {"subject": "Test Subject", "difficulty": "Hard"},
        )

    draft = assemble_paper(generations)
    assert len(draft.questions) == 30
    mcq_numbers = sorted(q.question_number for q in draft.questions if q.part == "A")
    assert mcq_numbers == list(range(1, 16))
    assert {q.unit_number for q in draft.questions if q.part == "A"} == {1, 2, 3, 4, 5}
    assert len([q for q in draft.questions if q.part == "A"]) == 15
    assert len([q for q in draft.questions if q.part == "B"]) == 5
    assert len([q for q in draft.questions if q.part == "C"]) == 10
    assert sum(
        next(q.marks for q in draft.questions if q.question_number == n)
        for n in range(1, 26)
    ) == 90
    for question in draft.questions:
        assert question.bloom_level in ("K1", "K2", "K3", "K4")
        assert question.course_outcome == f"CO{question.unit_number}"
    # A Hard paper should include higher-order Bloom levels.
    assert any(q.bloom_level == "K4" for q in draft.questions)


def _paper_total(draft: ExamPaperDraft) -> int:
    return sum(
        next(q.marks for q in draft.questions if q.question_number == number)
        for number in sorted({q.question_number for q in draft.questions})
    )


@pytest.mark.asyncio
async def test_one_pair_per_unit_totals_18_and_five_units_total_90() -> None:
    generator = _mock_generator()
    generations = {}
    for unit in range(1, 6):
        generations[unit] = await generator.generate_unit(
            unit,
            f"Unit {unit} Topic",
            f"Unit {unit} content. " * 100,
            {"subject": "Test Subject", "difficulty": "Balanced"},
        )

    single = assemble_paper({1: generations[1]}, [1])
    assert len(single.questions) == 6
    assert sorted(
        {q.question_number for q in single.questions if q.part == "C"}
    ) == [5]
    assert len([q for q in single.questions if q.question_number == 5]) == 2
    assert all(
        q.marks == 10 for q in single.questions if q.question_number == 5
    )
    assert _paper_total(single) == 18
    for question in single.questions:
        if question.part == "C":
            assert question.variant in ("a", "b")
            assert len(question.answer.key_points) >= 3
            assert question.answer.rubric

    five = assemble_paper(generations, [1, 2, 3, 4, 5])
    assert len(five.questions) == 30
    assert sorted(
        (q.question_number, q.variant) for q in five.questions if q.part == "C"
    ) == [(number, variant) for number in range(21, 26) for variant in ("a", "b")]
    assert _paper_total(five) == 90


def test_duplicate_or_missing_slots_are_rejected() -> None:
    questions = []
    for number in range(1, 16):
        questions.append(
            DraftQuestion(
                question_number=number,
                part="A",
                unit_number=(number - 1) // 3 + 1,
                kind="mcq",
                marks=1,
                text=f"Question {number}",
                options=["One", "Two", "Three", "Four"],
                course_outcome=f"CO{(number - 1) // 3 + 1}",
                position=number,
                answer=AnswerDraft(correct_option="A", explanation="Because A is correct."),
            )
        )
    with pytest.raises(ValidationError):
        ExamPaperDraft(questions=questions)


def test_pdf_extraction_and_rendering(tmp_path: Path, sample_pdf_path: Path) -> None:
    extracted = extract_pdf(sample_pdf_path)
    assert extracted.page_count == 7
    assert "UNIT 1" in extracted.full_text.upper()

    ctx = ExamContext(
        institution_name="Test University",
        exam_title="End Semester Examination",
        subject_name="Data Structures",
        course_code="CS301",
        exam_date="10 Dec 2026",
        duration="3 Hours",
        max_marks=90,
        difficulty="Balanced",
    )
    question = ExamQuestionData(
        question_number=1,
        part="A",
        unit_number=1,
        kind="mcq",
        variant="",
        marks=1,
        text="Which data structure follows FIFO order?",
        options=["Stack", "Queue", "Tree", "Graph"],
        bloom_level="K2",
        course_outcome="CO1",
        answer=AnswerData(correct_option="B", explanation="A queue is FIFO."),
    )
    q_path = tmp_path / "question.pdf"
    a_path = tmp_path / "answer.pdf"
    generate_question_paper_pdf(ctx, [question], q_path)
    generate_answer_key_pdf(ctx, [question], a_path)
    assert q_path.stat().st_size > 1000
    assert a_path.stat().st_size > 1000


def test_editable_word_export_contains_tags(tmp_path: Path) -> None:
    from docx import Document as WordDocument

    from docx_service import build_question_paper_docx
    from models import Question, QuestionPaper

    paper = QuestionPaper(
        subject_name="Data Structures",
        course_code="CS301",
        exam_date="10 Dec 2026",
        duration="3 Hours",
        max_marks=90,
        difficulty="Hard",
        institution_name="Test University",
        exam_title="End Semester Examination",
    )
    question = Question(
        question_number=1,
        part="A",
        unit_number=1,
        kind="mcq",
        variant="",
        marks=1,
        text="Which data structure follows FIFO order?",
        options=["Stack", "Queue", "Tree", "Graph"],
        bloom_level="K2",
        course_outcome="CO1",
        position=1,
    )
    path = build_question_paper_docx(paper, [question], tmp_path / "paper.docx")
    assert path.exists() and path.stat().st_size > 1000

    document = WordDocument(str(path))
    text = "\n".join(paragraph.text for paragraph in document.paragraphs)
    assert "PART A" in text
    assert "Q1." in text
    assert "CO1 | K2" in text
    assert "Hard" in "\n".join(
        cell.text for table in document.tables for row in table.rows for cell in row.cells
    )


def test_scanned_pdf_error(tmp_path: Path) -> None:
    from reportlab.pdfgen import canvas

    blank = tmp_path / "blank.pdf"
    c = canvas.Canvas(str(blank))
    c.showPage()
    c.save()
    with pytest.raises(PdfValidationError, match="selectable text"):
        extract_pdf(blank)
