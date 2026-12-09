"""Editable Word (.docx) export for a generated question paper.

The Word document is deliberately plain and structured with ordinary
paragraphs/tables so a teacher can freely edit it in Word, LibreOffice, or
Google Docs without fighting complex layout objects.
"""

from __future__ import annotations

import re
import uuid
from io import BytesIO
from pathlib import Path

from docx import Document as WordDocument
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor

from logo_service import decode_logo_data
from models import Question, QuestionPaper


_PART_A_TITLE = "PART A — MULTIPLE CHOICE QUESTIONS"
_PART_B_TITLE = "PART B — SHORT ANSWER QUESTIONS"
_PART_C_TITLE = "PART C — ESSAY / EITHER-OR QUESTIONS"
_TAG_COLOUR = RGBColor(0x4B, 0x55, 0x63)


def _set_base_styles(document: WordDocument) -> None:
    normal = document.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(10.5)
    normal.paragraph_format.space_after = Pt(2)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), "Calibri")


def _add_centered(document: WordDocument, text: str, *, size: int, bold: bool = False):
    paragraph = document.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    paragraph.paragraph_format.space_after = Pt(1)
    run = paragraph.add_run(text)
    run.bold = bold
    run.font.size = Pt(size)
    return paragraph


def _add_logo(document: WordDocument, logo_data: str | None) -> None:
    """Center the optional logo above the institution line."""
    raw = decode_logo_data(logo_data)
    if not raw:
        return
    try:
        document.add_picture(BytesIO(raw), width=Mm(28))
    except Exception:  # noqa: BLE001 - a bad logo must not block the export
        return
    paragraph = document.paragraphs[-1]
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    paragraph.paragraph_format.space_after = Pt(2)


def _add_tag(paragraph, question: Question) -> None:
    run = paragraph.add_run(f"  [{question.course_outcome} | {question.bloom_level}]")
    run.font.size = Pt(8)
    run.font.color.rgb = _TAG_COLOUR


def _question_paragraph(document: WordDocument, question: Question, label: str):
    paragraph = document.add_paragraph()
    paragraph.paragraph_format.space_before = Pt(3)
    paragraph.paragraph_format.space_after = Pt(1)
    run = paragraph.add_run(f"{label} ")
    run.bold = True
    paragraph.add_run(question.text)
    marks = paragraph.add_run(f"  [{question.marks}]")
    marks.bold = True
    _add_tag(paragraph, question)
    return paragraph


def _metadata_table(document: WordDocument, paper: QuestionPaper) -> None:
    table = document.add_table(rows=2, cols=4)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.style = "Table Grid"
    labels = ("Exam Date", "Duration", "Max Marks", "Difficulty")
    values = (
        paper.exam_date or "________",
        paper.duration or "3 Hours",
        str(paper.max_marks),
        paper.difficulty or "Balanced",
    )
    for index, (label, value) in enumerate(zip(labels, values)):
        label_cell = table.cell(0, index)
        value_cell = table.cell(1, index)
        label_cell.text = label
        value_cell.text = value
        for paragraph in (label_cell.paragraphs[0], value_cell.paragraphs[0]):
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        label_cell.paragraphs[0].runs[0].bold = True
        label_cell.paragraphs[0].runs[0].font.size = Pt(8.5)
        value_cell.paragraphs[0].runs[0].font.size = Pt(9.5)


def _option_table(document: WordDocument, options: list[str]) -> None:
    table = document.add_table(rows=2, cols=2)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = True
    for index, option in enumerate(options[:4]):
        row, column = divmod(index, 2)
        cell = table.cell(row, column)
        cell.text = f"{'ABCD'[index]}. {option}"
        cell.paragraphs[0].paragraph_format.space_after = Pt(0)
        for run in cell.paragraphs[0].runs:
            run.font.size = Pt(10)
    # A subtle border keeps options readable without looking like a data grid.
    table.style = "Table Grid"
    document.add_paragraph().paragraph_format.space_after = Pt(1)


def _part_heading(document: WordDocument, title: str, marks_line: str) -> None:
    paragraph = document.add_paragraph()
    paragraph.paragraph_format.space_before = Pt(10)
    paragraph.paragraph_format.space_after = Pt(1)
    run = paragraph.add_run(title)
    run.bold = True
    run.font.size = Pt(11.5)
    run.font.color.rgb = RGBColor(0x1F, 0x29, 0x37)
    marks = document.add_paragraph()
    marks.paragraph_format.space_after = Pt(4)
    marks_run = marks.add_run(marks_line)
    marks_run.italic = True
    marks_run.font.size = Pt(9.5)


def _ordered_questions(questions: list[Question]) -> list[Question]:
    return sorted(
        questions,
        key=lambda item: (item.question_number, item.variant),
    )


def build_question_paper_docx(
    paper: QuestionPaper,
    questions: list[Question],
    output_path: str | Path,
) -> Path:
    """Write an editable Word question paper and return its path."""
    path = Path(output_path)
    path.parent.mkdir(parents=True, exist_ok=True)

    document = WordDocument()
    _set_base_styles(document)
    _add_logo(document, paper.logo_data)

    _add_centered(
        document,
        (paper.institution_name or "").upper(),
        size=15,
        bold=True,
    )
    _add_centered(document, paper.exam_title or "Examination", size=13, bold=True)
    subject_line = paper.subject_name
    if paper.course_code:
        subject_line += f"  |  Course Code: {paper.course_code}"
    _add_centered(document, subject_line, size=11)

    document.add_paragraph()
    _metadata_table(document, paper)
    document.add_paragraph()

    unit_count = len(paper.selected_units or []) or 5
    essay_numbers = sorted(
        {item.question_number for item in questions if item.part == "C"}
    )
    instructions = document.add_paragraph()
    instructions.paragraph_format.space_after = Pt(6)
    instructions.add_run("Instructions: ").bold = True
    instructions.add_run(
        f"1. Answer all parts. 2. Part A has {3 * unit_count} MCQs carrying 1 mark each. "
        f"3. Part B has {unit_count} short-answer questions carrying 5 marks each. "
        f"4. Part C has {len(essay_numbers)} either/or essay questions carrying 10 marks each; "
        "choose one from each pair. 5. Write answers clearly and legibly."
    )

    by_number = {item.question_number: item for item in questions if item.variant == ""}

    _part_heading(document, _PART_A_TITLE, f"({3 * unit_count} × 1 = {3 * unit_count} Marks)")
    for number in range(1, 3 * unit_count + 1):
        question = by_number.get(number)
        if question is None:
            continue
        _question_paragraph(document, question, f"Q{number}.")
        if question.options:
            _option_table(document, question.options)

    _part_heading(document, _PART_B_TITLE, f"({unit_count} × 5 = {unit_count * 5} Marks)")
    note = document.add_paragraph()
    note.paragraph_format.space_after = Pt(3)
    note_run = note.add_run("Answer the following questions in brief.")
    note_run.italic = True
    for number in range(3 * unit_count + 1, 4 * unit_count + 1):
        question = by_number.get(number)
        if question:
            _question_paragraph(document, question, f"Q{number}.")

    _part_heading(document, _PART_C_TITLE, f"({len(essay_numbers)} × 10 = {len(essay_numbers) * 10} Marks)")
    note = document.add_paragraph()
    note.paragraph_format.space_after = Pt(3)
    note_run = note.add_run("Answer either (a) or (b) from each pair.")
    note_run.italic = True
    for number in essay_numbers:
        pair = _ordered_questions(
            [item for item in questions if item.question_number == number]
        )
        if not pair:
            continue
        pair_heading = document.add_paragraph()
        pair_heading.paragraph_format.space_before = Pt(4)
        pair_heading.paragraph_format.space_after = Pt(1)
        pair_heading.add_run(f"Q{number}.").bold = True
        for index, question in enumerate(pair):
            if index == 1:
                or_paragraph = document.add_paragraph()
                or_paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
                or_paragraph.paragraph_format.space_after = Pt(1)
                or_paragraph.add_run("OR").bold = True
            _question_paragraph(document, question, f"({question.variant})")

    end = document.add_paragraph()
    end.alignment = WD_ALIGN_PARAGRAPH.CENTER
    end.paragraph_format.space_before = Pt(14)
    end_run = end.add_run("— END OF QUESTION PAPER —")
    end_run.italic = True
    end_run.font.size = Pt(9)
    end_run.font.color.rgb = RGBColor(0x6B, 0x72, 0x80)

    document.save(str(path))
    return path


def safe_docx_filename(subject: str, paper_id: uuid.UUID) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "_", subject).strip("_")[:60] or "exam"
    return f"{slug}_QuestionPaper_{str(paper_id)[:8]}.docx"
