"""PDF and Word exports for STUDY notes and study plans.

Files are generated in memory and streamed to the authenticated teacher. No
STUDY export is written to the shared EXAM storage tree.
"""

from __future__ import annotations

import io
from datetime import date
from xml.sax.saxutils import escape

from docx import Document as WordDocument
from docx.shared import Pt
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from study_schemas import StudyNoteOut, StudyPlanOut, StudyPlanTaskOut


def _pdf_styles() -> dict[str, ParagraphStyle]:
    styles = getSampleStyleSheet()
    return {
        "title": ParagraphStyle(
            "StudyTitle",
            parent=styles["Title"],
            fontName="Helvetica-Bold",
            fontSize=20,
            leading=24,
            textColor="#171311",
            spaceAfter=8,
        ),
        "subtitle": ParagraphStyle(
            "StudySubtitle",
            parent=styles["Normal"],
            fontName="Helvetica",
            fontSize=9,
            leading=13,
            textColor="#6F6861",
            spaceAfter=12,
        ),
        "heading": ParagraphStyle(
            "StudyHeading",
            parent=styles["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=13,
            leading=17,
            textColor="#A33D1C",
            spaceBefore=12,
            spaceAfter=6,
        ),
        "body": ParagraphStyle(
            "StudyBody",
            parent=styles["BodyText"],
            fontName="Helvetica",
            fontSize=9.5,
            leading=14,
            textColor="#171311",
            spaceAfter=3,
        ),
        "meta": ParagraphStyle(
            "StudyMeta",
            parent=styles["Normal"],
            fontName="Helvetica-Oblique",
            fontSize=8,
            leading=11,
            textColor="#6F6861",
        ),
    }


def _pdf_header(story: list, title: str, subtitle: str, styles: dict[str, ParagraphStyle]) -> None:
    story.append(Paragraph(escape(title), styles["title"]))
    story.append(Paragraph(escape(subtitle), styles["subtitle"]))


def _pdf_build(story: list) -> bytes:
    buffer = io.BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title="ExamForge STUDY export",
    )
    document.build(story)
    return buffer.getvalue()


def notes_pdf(note: StudyNoteOut) -> bytes:
    styles = _pdf_styles()
    story: list = []
    _pdf_header(
        story,
        note.title,
        f"ExamForge STUDY · Unit {note.unit_number} · {note.unit_title or ''} · Generated {note.generation_source}",
        styles,
    )
    for section in note.sections:
        story.append(Paragraph(escape(section.heading), styles["heading"]))
        for point in section.points:
            origin = "Source" if section.origin == "source" else "Generated guidance"
            story.append(
                Paragraph(
                    f"<b>{origin}:</b> {escape(point)}",
                    styles["body"],
                )
            )
    if note.source_excerpt:
        story.append(Paragraph("Source excerpt", styles["heading"]))
        story.append(Paragraph(escape(note.source_excerpt), styles["body"]))
    story.append(Spacer(1, 8))
    story.append(
        Paragraph(
            "Review source-grounded facts against the original syllabus before teaching. "
            "Generated guidance is not a substitute for the official syllabus.",
            styles["meta"],
        )
    )
    return _pdf_build(story)


def notes_docx(note: StudyNoteOut) -> bytes:
    document = WordDocument()
    document.add_heading(note.title, level=0)
    document.add_paragraph(
        f"ExamForge STUDY · Unit {note.unit_number} · "
        f"{note.unit_title or ''} · Generated {note.generation_source}"
    )
    for section in note.sections:
        document.add_heading(section.heading, level=1)
        for point in section.points:
            label = "Source" if section.origin == "source" else "Generated guidance"
            paragraph = document.add_paragraph()
            run = paragraph.add_run(f"{label}: ")
            run.bold = True
            paragraph.add_run(point)
    if note.source_excerpt:
        document.add_heading("Source excerpt", level=1)
        document.add_paragraph(note.source_excerpt)
    footer = document.add_paragraph()
    run = footer.add_run(
        "Review source-grounded facts against the original syllabus before teaching."
    )
    run.italic = True
    run.font.size = Pt(9)
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def _task_line(task: StudyPlanTaskOut) -> str:
    label = task.topic_title
    if task.subtopic_title:
        label = f"{label} → {task.subtopic_title}"
    return (
        f"{task.scheduled_date.isoformat()} · {task.target_minutes} min · "
        f"{task.kind.title()} · {label} · {task.priority} priority"
    )


def plan_pdf(plan: StudyPlanOut) -> bytes:
    styles = _pdf_styles()
    story: list = []
    _pdf_header(
        story,
        plan.title,
        (
            f"{plan.start_date.isoformat()} to {plan.end_date.isoformat()} · "
            f"{plan.daily_hours:g} hours/day · {plan.available_hours:g} hours available"
        ),
        styles,
    )
    story.append(Paragraph("Plan summary", styles["heading"]))
    story.append(
        Paragraph(escape(str(plan.summary.get("disclaimer", ""))), styles["meta"])
    )
    for item in plan.summary.get("unit_priorities", []) or []:
        story.append(
            Paragraph(
                escape(
                    f"Unit {item.get('unit_number')} · {item.get('priority')} · "
                    f"{item.get('reason', '')}"
                ),
                styles["body"],
            )
        )
    story.append(Paragraph("Scheduled tasks", styles["heading"]))
    for task in plan.tasks:
        story.append(Paragraph(escape(_task_line(task)), styles["body"]))
        if task.explanation:
            story.append(Paragraph(escape(task.explanation), styles["meta"]))
    return _pdf_build(story)


def plan_docx(plan: StudyPlanOut) -> bytes:
    document = WordDocument()
    document.add_heading(plan.title, level=0)
    document.add_paragraph(
        f"{plan.start_date.isoformat()} to {plan.end_date.isoformat()} · "
        f"{plan.daily_hours:g} hours/day · {plan.available_hours:g} hours available"
    )
    document.add_heading("Plan summary", level=1)
    if plan.summary.get("disclaimer"):
        document.add_paragraph(str(plan.summary["disclaimer"]))
    for item in plan.summary.get("unit_priorities", []) or []:
        document.add_paragraph(
            f"Unit {item.get('unit_number')} · {item.get('priority')} · "
            f"{item.get('reason', '')}"
        )
    document.add_heading("Scheduled tasks", level=1)
    for task in plan.tasks:
        document.add_paragraph(_task_line(task), style="List Bullet")
        if task.explanation:
            paragraph = document.add_paragraph(task.explanation)
            for run in paragraph.runs:
                run.italic = True
                run.font.size = Pt(9)
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def safe_filename(value: str, fallback: str) -> str:
    cleaned = "".join(
        character if character.isalnum() or character in (" ", "-", "_") else "-"
        for character in value
    ).strip()
    return (cleaned[:90] or fallback)


def today_stamp(value: date | None = None) -> str:
    return (value or date.today()).isoformat()
