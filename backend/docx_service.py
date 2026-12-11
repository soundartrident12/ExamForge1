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
from docx.oxml import OxmlElement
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


# ---------------------------------------------------------------------------
# Answer key / marking scheme (.docx)
# ---------------------------------------------------------------------------


def _add_page_number_footer(document: WordDocument, label: str) -> None:
    """Add an editable footer with a live PAGE field (supported by Word)."""
    section = document.sections[0]
    footer = section.footer
    paragraph = footer.paragraphs[0]
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    prefix = paragraph.add_run(f"{label}  ·  Page ")
    prefix.font.size = Pt(8)
    prefix.font.color.rgb = RGBColor(0x6B, 0x72, 0x80)

    run = paragraph.add_run()
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor(0x6B, 0x72, 0x80)
    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instruction = OxmlElement("w:instrText")
    instruction.set(qn("xml:space"), "preserve")
    instruction.text = "PAGE"
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    run._r.append(begin)
    run._r.append(instruction)
    run._r.append(end)


def _answer_heading(document: WordDocument, label: str, question: Question) -> None:
    paragraph = document.add_paragraph()
    paragraph.paragraph_format.space_before = Pt(8)
    paragraph.paragraph_format.space_after = Pt(2)
    paragraph.paragraph_format.keep_with_next = True
    run = paragraph.add_run(f"{label} ")
    run.bold = True
    run.font.size = Pt(11)
    paragraph.add_run(question.text)
    marks = paragraph.add_run(f"  [{question.marks}]")
    marks.bold = True
    _add_tag(paragraph, question)


def _labelled_points(document: WordDocument, heading: str, points: list[str]) -> None:
    if not points:
        return
    paragraph = document.add_paragraph()
    paragraph.paragraph_format.space_before = Pt(2)
    paragraph.paragraph_format.space_after = Pt(1)
    paragraph.paragraph_format.keep_with_next = True
    run = paragraph.add_run(heading)
    run.bold = True
    run.font.size = Pt(9.5)
    for point in points:
        item = document.add_paragraph(point, style="List Bullet")
        item.paragraph_format.space_after = Pt(0)
        for run in item.runs:
            run.font.size = Pt(9.5)


def build_answer_key_docx(
    paper: QuestionPaper,
    questions: list[Question],
    output_path: str | Path,
) -> Path:
    """Write an editable answer key with both alternatives in every pair."""
    path = Path(output_path)
    path.parent.mkdir(parents=True, exist_ok=True)

    document = WordDocument()
    _set_base_styles(document)
    _add_logo(document, paper.logo_data)

    _add_centered(
        document, (paper.institution_name or "").upper(), size=15, bold=True
    )
    _add_centered(document, paper.exam_title or "Examination", size=13, bold=True)
    subject_line = paper.subject_name
    if paper.course_code:
        subject_line += f"  |  Course Code: {paper.course_code}"
    _add_centered(document, subject_line, size=11)
    _add_centered(
        document, "ANSWER KEY & MARKING SCHEME", size=12, bold=True
    )

    document.add_paragraph()
    _metadata_table(document, paper)
    note = document.add_paragraph()
    note.paragraph_format.space_before = Pt(6)
    note_run = note.add_run(
        "This answer key is generated from the saved question data. It is a draft "
        "for faculty review; verify all content before distribution."
    )
    note_run.italic = True
    note_run.font.size = Pt(9)
    note_run.font.color.rgb = _TAG_COLOUR

    ordered = _ordered_questions(questions)
    mcqs = [item for item in ordered if item.part == "A"]
    shorts = [item for item in ordered if item.part == "B"]
    essay_numbers = sorted({item.question_number for item in ordered if item.part == "C"})

    _part_heading(
        document,
        "PART A — MCQ ANSWERS",
        f"({len(mcqs)} × 1 = {len(mcqs)} Marks)",
    )
    table = document.add_table(rows=1, cols=4)
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    headers = ("Q.No", "Correct Option", "Correct Answer", "Explanation")
    for index, label in enumerate(headers):
        cell = table.rows[0].cells[index]
        cell.text = label
        cell.paragraphs[0].runs[0].bold = True
        cell.paragraphs[0].runs[0].font.size = Pt(9)
        cell.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.CENTER
    for question in mcqs:
        answer = question.answer
        correct = answer.correct_option if answer else None
        correct_text = ""
        if question.options and correct in ("A", "B", "C", "D"):
            correct_text = question.options["ABCD".index(correct)]
        row = table.add_row().cells
        values = (
            f"Q{question.question_number}",
            correct or "—",
            correct_text,
            (answer.explanation if answer else None) or "",
        )
        for index, value in enumerate(values):
            row[index].text = str(value)
            for run in row[index].paragraphs[0].runs:
                run.font.size = Pt(9)

    _part_heading(
        document,
        "PART B — SHORT ANSWER KEY",
        f"({len(shorts)} × 5 = {len(shorts) * 5} Marks)",
    )
    for question in shorts:
        answer = question.answer
        _answer_heading(document, f"Q{question.question_number}.", question)
        _labelled_points(
            document,
            "Key points:",
            list(answer.key_points or []) if answer else [],
        )
        _labelled_points(
            document,
            "Marking rubric:",
            list(answer.rubric or []) if answer else [],
        )
        if answer and answer.answer_text:
            body = document.add_paragraph(answer.answer_text)
            for run in body.runs:
                run.font.size = Pt(9.5)

    _part_heading(
        document,
        "PART C — ESSAY ANSWER OUTLINES (BOTH ALTERNATIVES)",
        f"({len(essay_numbers)} × 10 = {len(essay_numbers) * 10} Marks)",
    )
    for number in essay_numbers:
        pair = [item for item in ordered if item.question_number == number]
        for index, question in enumerate(pair):
            if index == 1:
                or_paragraph = document.add_paragraph()
                or_paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
                or_paragraph.add_run("OR").bold = True
            answer = question.answer
            _answer_heading(
                document, f"Q{number} ({question.variant}).", question
            )
            _labelled_points(
                document,
                "Answer outline:",
                list(answer.key_points or []) if answer else [],
            )
            _labelled_points(
                document,
                "Marking scheme:",
                list(answer.rubric or []) if answer else [],
            )
        document.add_paragraph()

    end = document.add_paragraph()
    end.alignment = WD_ALIGN_PARAGRAPH.CENTER
    end.paragraph_format.space_before = Pt(12)
    end_run = end.add_run("— END OF ANSWER KEY —")
    end_run.italic = True
    end_run.font.size = Pt(9)
    end_run.font.color.rgb = RGBColor(0x6B, 0x72, 0x80)

    _add_page_number_footer(
        document,
        f"Answer Key — {paper.subject_name}",
    )

    document.save(str(path))
    return path
