from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import Path
from statistics import median
from xml.sax.saxutils import escape

try:  # PyMuPDF exposes both module names depending on version.
    import fitz  # type: ignore
except ImportError:  # pragma: no cover
    import pymupdf as fitz  # type: ignore

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    HRFlowable,
    Image,
    KeepTogether,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from logo_service import decode_logo_data
from unit_splitter import ExtractedPdf, PdfLine, PdfPage


class PdfValidationError(ValueError):
    pass


# ---------------------------------------------------------------------------
# PDF ingestion
# ---------------------------------------------------------------------------


def extract_pdf(path: str | Path, max_pages: int = 300) -> ExtractedPdf:
    """Extract selectable text and font/heading hints from a PDF."""
    pdf_path = Path(path)
    try:
        document = fitz.open(str(pdf_path))
    except Exception as exc:  # noqa: BLE001
        raise PdfValidationError(f"Could not open the PDF: {exc}") from exc

    try:
        if document.needs_pass:
            raise PdfValidationError("Password-protected PDFs are not supported.")
        page_count = document.page_count
        if page_count == 0:
            raise PdfValidationError("The PDF has no pages.")
        if page_count > max_pages:
            raise PdfValidationError(
                f"The PDF has {page_count} pages; the limit is {max_pages}."
            )

        pages: list[PdfPage] = []
        all_sizes: list[float] = []
        all_text: list[str] = []

        for page_index in range(page_count):
            page = document.load_page(page_index)
            raw_dict = page.get_text("dict", sort=True)
            lines: list[PdfLine] = []
            for block in raw_dict.get("blocks", []):
                if block.get("type") != 0:
                    continue
                for raw_line in block.get("lines", []):
                    spans = raw_line.get("spans", [])
                    text = "".join(span.get("text", "") for span in spans).strip()
                    if not text:
                        continue
                    sizes = [float(span.get("size", 0)) for span in spans if span.get("text")]
                    sizes = [size for size in sizes if size > 0]
                    line_size = max(sizes) if sizes else 0.0
                    all_sizes.extend(sizes)
                    bold = any(
                        bool(int(span.get("flags", 0)) & 16)
                        or "bold" in str(span.get("font", "")).casefold()
                        for span in spans
                    )
                    lines.append(
                        PdfLine(
                            text=re.sub(r"\s+", " ", text),
                            size=line_size,
                            bold=bold,
                            page=page_index + 1,
                        )
                    )

            plain_text = page.get_text("text", sort=True)
            if not lines and plain_text.strip():
                # Some unusual PDFs do not expose line dictionaries; retain text.
                for line_text in plain_text.splitlines():
                    if line_text.strip():
                        lines.append(
                            PdfLine(
                                text=re.sub(r"\s+", " ", line_text).strip(),
                                size=10.0,
                                bold=False,
                                page=page_index + 1,
                            )
                        )
            page_text = "\n".join(line.text for line in lines)
            pages.append(PdfPage(number=page_index + 1, lines=lines))
            all_text.append(page_text)

        full_text = "\n\n".join(all_text)
        non_space_chars = len(re.sub(r"\s+", "", full_text))
        if non_space_chars < 300 or non_space_chars / max(page_count, 1) < 40:
            raise PdfValidationError(
                "This PDF has little or no selectable text. It may be a scanned/image-only "
                "document. Please upload a text-based PDF (OCR is not enabled in this version)."
            )

        return ExtractedPdf(
            page_count=page_count,
            pages=pages,
            full_text=full_text,
            median_font_size=float(median(all_sizes)) if all_sizes else 10.0,
        )
    finally:
        document.close()


# ---------------------------------------------------------------------------
# Fonts / text helpers
# ---------------------------------------------------------------------------


@dataclass
class _FontSet:
    regular: str = "Times-Roman"
    bold: str = "Times-Bold"
    italic: str = "Times-Italic"
    bold_italic: str = "Times-BoldItalic"


_FONTS = _FontSet()
_TTF_ENABLED = False


def _font_candidates() -> list[tuple[str, str, str, str, str]]:
    """Return (family_name, regular, bold, italic, bold_italic) candidates."""
    windows = Path("C:/Windows/Fonts")
    return [
        (
            "PaperSerif",
            str(windows / "georgia.ttf"),
            str(windows / "georgiab.ttf"),
            str(windows / "georgiai.ttf"),
            str(windows / "georgiaz.ttf"),
        ),
        (
            "PaperSerif",
            str(windows / "times.ttf"),
            str(windows / "timesbd.ttf"),
            str(windows / "timesi.ttf"),
            str(windows / "timesbi.ttf"),
        ),
    ]


def _register_fonts() -> _FontSet:
    global _FONTS, _TTF_ENABLED
    if _TTF_ENABLED:
        return _FONTS

    for family, regular, bold, italic, bold_italic in _font_candidates():
        if not all(Path(item).exists() for item in (regular, bold, italic, bold_italic)):
            continue
        try:
            pdfmetrics.registerFont(TTFont(f"{family}-Regular", regular))
            pdfmetrics.registerFont(TTFont(f"{family}-Bold", bold))
            pdfmetrics.registerFont(TTFont(f"{family}-Italic", italic))
            pdfmetrics.registerFont(TTFont(f"{family}-BoldItalic", bold_italic))
            pdfmetrics.registerFontFamily(
                family,
                normal=f"{family}-Regular",
                bold=f"{family}-Bold",
                italic=f"{family}-Italic",
                boldItalic=f"{family}-BoldItalic",
            )
            _FONTS = _FontSet(
                regular=f"{family}-Regular",
                bold=f"{family}-Bold",
                italic=f"{family}-Italic",
                bold_italic=f"{family}-BoldItalic",
            )
            _TTF_ENABLED = True
            return _FONTS
        except Exception:
            continue

    # ReportLab ships with Bitstream Vera. It is a reliable Unicode fallback.
    try:
        import reportlab

        vera_dir = Path(reportlab.__file__).resolve().parent / "fonts"
        mapping = {
            "Vera-Regular": vera_dir / "Vera.ttf",
            "Vera-Bold": vera_dir / "VeraBd.ttf",
            "Vera-Italic": vera_dir / "VeraIt.ttf",
            "Vera-BoldItalic": vera_dir / "VeraBI.ttf",
        }
        for name, path in mapping.items():
            if path.exists():
                pdfmetrics.registerFont(TTFont(name, str(path)))
        pdfmetrics.registerFontFamily(
            "Vera",
            normal="Vera-Regular",
            bold="Vera-Bold",
            italic="Vera-Italic",
            boldItalic="Vera-BoldItalic",
        )
        _FONTS = _FontSet("Vera-Regular", "Vera-Bold", "Vera-Italic", "Vera-BoldItalic")
        _TTF_ENABLED = True
    except Exception:
        _FONTS = _FontSet()
    return _FONTS


FONTS = _register_fonts()


def _clean(value: str | None) -> str:
    if not value:
        return ""
    value = value.replace("\x00", " ").replace("\r", " ")
    value = re.sub(r"[ \t]+", " ", value)
    value = re.sub(r"\n{3,}", "\n\n", value)
    value = value.strip()
    value = value.replace("**", "").replace("__", "").replace("`", "")
    if not _TTF_ENABLED:
        value = value.encode("cp1252", "replace").decode("cp1252")
    return value


def _markup(value: str | None) -> str:
    return escape(_clean(value)).replace("\n", "<br/>")


def _has_answer(question: ExamQuestionData) -> bool:
    return question.answer is not None and bool(
        question.answer.explanation
        or question.answer.key_points
        or question.answer.answer_text
    )


# ---------------------------------------------------------------------------
# PDF layout data
# ---------------------------------------------------------------------------


@dataclass
class ExamContext:
    institution_name: str
    exam_title: str
    subject_name: str
    course_code: str | None
    exam_date: str | None
    duration: str
    max_marks: int = 90
    difficulty: str = "Balanced"
    logo_data: str | None = None
    selected_units: list[int] = field(default_factory=list)


@dataclass
class AnswerData:
    correct_option: str | None = None
    explanation: str | None = None
    key_points: list[str] = field(default_factory=list)
    rubric: list[str] = field(default_factory=list)
    answer_text: str | None = None


@dataclass
class ExamQuestionData:
    question_number: int
    part: str
    unit_number: int
    kind: str
    variant: str
    marks: int
    text: str
    options: list[str] | None = None
    bloom_level: str = "K2"
    course_outcome: str = "CO1"
    answer: AnswerData | None = None


# ---------------------------------------------------------------------------
# Styles
# ---------------------------------------------------------------------------


def _styles() -> dict[str, ParagraphStyle]:
    f = FONTS
    return {
        "institution": ParagraphStyle(
            "Institution",
            fontName=f.bold,
            fontSize=15,
            leading=19,
            alignment=TA_CENTER,
            spaceAfter=2,
            textColor=colors.HexColor("#1f2937"),
        ),
        "exam_title": ParagraphStyle(
            "ExamTitle",
            fontName=f.bold,
            fontSize=12,
            leading=15,
            alignment=TA_CENTER,
            spaceAfter=4,
        ),
        "subject": ParagraphStyle(
            "Subject",
            fontName=f.bold,
            fontSize=11.5,
            leading=15,
            alignment=TA_CENTER,
            spaceAfter=3,
        ),
        "meta": ParagraphStyle(
            "Meta",
            fontName=f.regular,
            fontSize=9,
            leading=12,
            alignment=TA_CENTER,
        ),
        "meta_label": ParagraphStyle(
            "MetaLabel",
            fontName=f.bold,
            fontSize=9,
            leading=12,
            alignment=TA_CENTER,
        ),
        "instructions": ParagraphStyle(
            "Instructions",
            fontName=f.regular,
            fontSize=9,
            leading=12.5,
            alignment=TA_LEFT,
            leftIndent=4,
            rightIndent=4,
        ),
        "part_heading": ParagraphStyle(
            "PartHeading",
            fontName=f.bold,
            fontSize=11.5,
            leading=15,
            alignment=TA_CENTER,
            spaceBefore=10,
            spaceAfter=2,
            textColor=colors.HexColor("#111827"),
        ),
        "part_marks": ParagraphStyle(
            "PartMarks",
            fontName=f.italic,
            fontSize=9.5,
            leading=12,
            alignment=TA_CENTER,
            spaceAfter=7,
        ),
        "question": ParagraphStyle(
            "Question",
            fontName=f.regular,
            fontSize=10.3,
            leading=14.2,
            alignment=TA_JUSTIFY,
            spaceBefore=5,
            spaceAfter=3,
        ),
        "option": ParagraphStyle(
            "Option",
            fontName=f.regular,
            fontSize=9.7,
            leading=12.8,
            alignment=TA_LEFT,
            leftIndent=2,
        ),
        "subpart": ParagraphStyle(
            "Subpart",
            fontName=f.regular,
            fontSize=10.3,
            leading=14.2,
            alignment=TA_JUSTIFY,
            leftIndent=18,
            firstLineIndent=-10,
            spaceBefore=2,
            spaceAfter=2,
        ),
        "or": ParagraphStyle(
            "Or",
            fontName=f.bold,
            fontSize=9.5,
            leading=12,
            alignment=TA_CENTER,
            spaceBefore=2,
            spaceAfter=2,
            textColor=colors.HexColor("#6b7280"),
        ),
        "answer_question": ParagraphStyle(
            "AnswerQuestion",
            fontName=f.bold,
            fontSize=9.8,
            leading=13,
            alignment=TA_LEFT,
            spaceBefore=6,
            spaceAfter=2,
        ),
        "answer_body": ParagraphStyle(
            "AnswerBody",
            fontName=f.regular,
            fontSize=9.7,
            leading=13,
            alignment=TA_LEFT,
            leftIndent=12,
            spaceAfter=2,
        ),
        "answer_bullet": ParagraphStyle(
            "AnswerBullet",
            fontName=f.regular,
            fontSize=9.6,
            leading=12.7,
            alignment=TA_LEFT,
            leftIndent=18,
            bulletIndent=7,
            spaceAfter=1,
        ),
        "small": ParagraphStyle(
            "Small",
            fontName=f.italic,
            fontSize=8,
            leading=10,
            alignment=TA_CENTER,
            textColor=colors.HexColor("#6b7280"),
        ),
        "section_note": ParagraphStyle(
            "SectionNote",
            fontName=f.italic,
            fontSize=9,
            leading=12,
            alignment=TA_LEFT,
            spaceBefore=2,
            spaceAfter=4,
        ),
        "tag": ParagraphStyle(
            "Tag",
            fontName=f.regular,
            fontSize=7.2,
            leading=9,
            alignment=TA_CENTER,
            textColor=colors.HexColor("#4b5563"),
        ),
    }


# ---------------------------------------------------------------------------
# Numbered page canvas
# ---------------------------------------------------------------------------


class _NumberedCanvas(canvas.Canvas):
    def __init__(
        self,
        *args,
        footer_label: str = "",
        footer_note: str = "",
        **kwargs,
    ):
        super().__init__(*args, **kwargs)
        self._saved_page_states: list[dict] = []
        self.footer_label = footer_label
        self.footer_note = footer_note

    def showPage(self):  # noqa: N802 - ReportLab API
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        page_count = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self._draw_footer(page_count)
            super().showPage()
        super().save()

    def _draw_footer(self, page_count: int) -> None:
        self.saveState()
        self.setStrokeColor(colors.HexColor("#d1d5db"))
        self.setLineWidth(0.4)
        self.line(18 * mm, 14 * mm, A4[0] - 18 * mm, 14 * mm)
        self.setFont(FONTS.regular, 7.5)
        self.setFillColor(colors.HexColor("#6b7280"))
        self.drawString(18 * mm, 9.5 * mm, self.footer_label[:100])
        self.drawCentredString(A4[0] / 2, 9.5 * mm, f"Page {self._pageNumber} of {page_count}")
        if self.footer_note:
            self.drawRightString(A4[0] - 18 * mm, 9.5 * mm, self.footer_note[:100])
        self.restoreState()


# ---------------------------------------------------------------------------
# Building blocks
# ---------------------------------------------------------------------------


def _logo_image(
    logo_data: str | None,
    *,
    max_width: float = 34 * mm,
    max_height: float = 16 * mm,
):
    """Return a centered ReportLab image, or None when no usable logo exists."""
    raw = decode_logo_data(logo_data)
    if not raw:
        return None
    try:
        width, height = ImageReader(BytesIO(raw)).getSize()
        if width <= 0 or height <= 0:
            return None
        scale = min(max_width / width, max_height / height, 1.0)
        image = Image(BytesIO(raw), width=width * scale, height=height * scale)
        image.hAlign = "CENTER"
        return image
    except Exception:  # noqa: BLE001 - an unusable logo must never block export
        return None


def _header(
    ctx: ExamContext,
    *,
    answer_key: bool = False,
    part_c_count: int | None = None,
    mcq_count: int | None = None,
    short_count: int | None = None,
) -> list:
    styles = _styles()
    story: list = []
    logo = _logo_image(ctx.logo_data)
    if logo is not None:
        story.extend([logo, Spacer(1, 1.5 * mm)])
    story.extend(
        [
            Paragraph(_markup(ctx.institution_name.upper()), styles["institution"]),
            Paragraph(_markup(ctx.exam_title), styles["exam_title"]),
            Paragraph(
                f"{_markup(ctx.subject_name)}"
                + (
                    f" &nbsp;|&nbsp; Course Code: {_markup(ctx.course_code)}"
                    if ctx.course_code
                    else ""
                ),
                styles["subject"],
            ),
        ]
    )
    meta_cells = [
        [
            Paragraph("Exam Date", styles["meta_label"]),
            Paragraph("Duration", styles["meta_label"]),
            Paragraph("Max Marks", styles["meta_label"]),
            Paragraph("Difficulty", styles["meta_label"]),
        ],
        [
            Paragraph(_markup(ctx.exam_date or "________"), styles["meta"]),
            Paragraph(_markup(ctx.duration or "3 Hours"), styles["meta"]),
            Paragraph(str(ctx.max_marks), styles["meta"]),
            Paragraph(_markup(ctx.difficulty or "Balanced"), styles["meta"]),
        ],
    ]
    meta_table = Table(meta_cells, colWidths=[46 * mm, 42 * mm, 36 * mm, 44 * mm])
    meta_table.setStyle(
        TableStyle(
            [
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                ("LINEBELOW", (0, 0), (-1, 0), 0.3, colors.HexColor("#d1d5db")),
            ]
        )
    )
    story.append(meta_table)
    story.append(Spacer(1, 3 * mm))
    story.append(HRFlowable(width="100%", thickness=1.2, color=colors.HexColor("#111827")))
    if answer_key:
        story.append(Spacer(1, 2 * mm))
        story.append(Paragraph("ANSWER KEY &nbsp;—&nbsp; FOR EXAMINER USE", styles["exam_title"]))
    unit_count = len(ctx.selected_units) or 5
    essay_count = part_c_count if part_c_count is not None else unit_count
    mcqs = mcq_count if mcq_count is not None else 3 * unit_count
    shorts = short_count if short_count is not None else unit_count
    instructions = (
        f"<b>Instructions:</b> 1. Answer all parts. 2. Part A has {mcqs} MCQs carrying 1 mark each. "
        f"3. Part B has {shorts} short-answer questions carrying 5 marks each. "
        f"4. Part C has {essay_count} either/or essay questions carrying 10 marks each; choose one from each pair. "
        "5. Write answers clearly and legibly."
    )
    instruction_box = Table([[Paragraph(instructions, styles["instructions"])]], colWidths=[168 * mm])
    instruction_box.setStyle(
        TableStyle(
            [
                ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#9ca3af")),
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f9fafb")),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(Spacer(1, 2.5 * mm))
    story.append(instruction_box)
    return story


def _tag(question: ExamQuestionData) -> str:
    """Small CO / Bloom tag rendered alongside a question."""
    return (
        f"<font size='7.5' color='#4b5563'>"
        f"[{_markup(question.course_outcome)} | {_markup(question.bloom_level)}]"
        f"</font>"
    )


def _part_heading(title: str, marks_line: str) -> list:
    styles = _styles()
    return [
        Paragraph(title, styles["part_heading"]),
        Paragraph(marks_line, styles["part_marks"]),
    ]


def _question_row(question: ExamQuestionData, text: Paragraph) -> Table:
    """Question text with a dedicated CO / K-Level column on the right."""
    styles = _styles()
    tag = Paragraph(
        "<font size='6.8' color='#6b7280'>CO / K-Level</font><br/>"
        f"<b>{_markup(question.course_outcome)} / {_markup(question.bloom_level)}</b>",
        styles["tag"],
    )
    table = Table([[text, tag]], colWidths=[146 * mm, 22 * mm])
    table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
                ("RIGHTPADDING", (0, 0), (-1, -1), 0),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
                ("LINEBEFORE", (1, 0), (1, 0), 0.3, colors.HexColor("#e5e7eb")),
                ("LEFTPADDING", (1, 0), (1, 0), 4),
            ]
        )
    )
    return table


def _mcq_block(question: ExamQuestionData) -> KeepTogether:
    styles = _styles()
    label = f"Q{question.question_number}."
    text = Paragraph(
        f"<b>{label}</b> {_markup(question.text)} <b>[{question.marks}]</b>",
        styles["question"],
    )
    options = question.options or []
    cells: list[list[Paragraph]] = []
    for row_start in (0, 2):
        row = []
        for index in range(row_start, min(row_start + 2, len(options))):
            letter = "ABCD"[index] if index < 4 else "?"
            row.append(Paragraph(f"<b>{letter}.</b> {_markup(options[index])}", styles["option"]))
        while len(row) < 2:
            row.append(Paragraph("", styles["option"]))
        cells.append(row)
    table = Table(cells, colWidths=[82 * mm, 82 * mm])
    table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2),
                ("TOPPADDING", (0, 0), (-1, -1), 1),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 1),
            ]
        )
    )
    return KeepTogether(
        [_question_row(question, text), Spacer(1, 1 * mm), table, Spacer(1, 1.5 * mm)]
    )


def _essay_block(question: ExamQuestionData, variant: str) -> KeepTogether:
    styles = _styles()
    letter = f"({variant})"
    text = Paragraph(
        f"<b>{letter}</b>&nbsp;&nbsp;{_markup(question.text)} <b>[{question.marks}]</b>",
        styles["subpart"],
    )
    return KeepTogether([_question_row(question, text), Spacer(1, 1 * mm)])


def _answer_points(points: list[str], style: ParagraphStyle) -> list:
    return [
        Paragraph(_markup(point), style, bulletText="•")
        for point in points
        if point and point.strip()
    ]


def _answer_block(question: ExamQuestionData, *, include_full_question: bool = True) -> list:
    styles = _styles()
    if question.answer is None:
        return []
    label = f"Q{question.question_number}" + (f" ({question.variant})" if question.variant else "")
    heading = Paragraph(
        f"{label} &nbsp; <font size='8' color='#6b7280'>[{question.marks} marks]</font> "
        f"{_tag(question)}",
        styles["answer_question"],
    )
    story: list = [heading]
    if include_full_question:
        story.append(Paragraph(_markup(question.text), styles["answer_body"]))
    if question.kind == "mcq":
        correct = question.answer.correct_option or "?"
        correct_text = ""
        if question.options and correct in "ABCD":
            correct_text = question.options["ABCD".index(correct)]
        story.append(
            Paragraph(
                f"<b>Correct option:</b> {correct}"
                + (f" — {_markup(correct_text)}" if correct_text else ""),
                styles["answer_body"],
            )
        )
        if question.answer.explanation:
            story.append(Paragraph("<b>Explanation:</b> " + _markup(question.answer.explanation), styles["answer_body"]))
    else:
        if question.answer.answer_text:
            story.append(Paragraph(_markup(question.answer.answer_text), styles["answer_body"]))
        if question.answer.key_points:
            story.append(Paragraph("<b>Key points:</b>", styles["answer_body"]))
            story.extend(_answer_points(question.answer.key_points, styles["answer_bullet"]))
        if question.answer.rubric:
            story.append(Paragraph("<b>Marking rubric / notes:</b>", styles["answer_body"]))
            story.extend(_answer_points(question.answer.rubric, styles["answer_bullet"]))
    story.append(Spacer(1, 1.5 * mm))
    return story


def _doc(
    output_path: Path,
    ctx: ExamContext,
    *,
    title: str,
    footer_label: str,
    footer_note: str,
) -> SimpleDocTemplate:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    doc = SimpleDocTemplate(
        str(output_path),
        pagesize=A4,
        leftMargin=21 * mm,
        rightMargin=21 * mm,
        topMargin=18 * mm,
        bottomMargin=20 * mm,
        title=f"{title} — {ctx.subject_name}",
        author=ctx.institution_name,
        subject=ctx.subject_name,
    )
    return doc


def _build(
    output_path: Path,
    ctx: ExamContext,
    story: list,
    *,
    title: str,
    footer_label: str,
    footer_note: str,
) -> Path:
    doc = _doc(output_path, ctx, title=title, footer_label=footer_label, footer_note=footer_note)
    doc.build(
        story,
        canvasmaker=lambda *args, **kwargs: _NumberedCanvas(
            *args,
            footer_label=footer_label,
            footer_note=footer_note,
            **kwargs,
        ),
    )
    return output_path


# ---------------------------------------------------------------------------
# Public PDF builders
# ---------------------------------------------------------------------------


def generate_question_paper_pdf(
    ctx: ExamContext,
    questions: list[ExamQuestionData],
    output_path: str | Path,
) -> Path:
    styles = _styles()
    by_number = {item.question_number: item for item in questions if item.variant == ""}
    part_a = sorted([q for q in questions if q.part == "A"], key=lambda item: item.question_number)
    part_b = sorted([q for q in questions if q.part == "B"], key=lambda item: item.question_number)
    part_c_numbers = sorted({q.question_number for q in questions if q.part == "C"})
    story = _header(
        ctx,
        part_c_count=len(part_c_numbers),
        mcq_count=len(part_a),
        short_count=len(part_b),
    )

    story.extend(_part_heading("PART A — MULTIPLE CHOICE QUESTIONS", f"({len(part_a)} × 1 = {len(part_a)} Marks)"))
    for question in part_a:
        story.append(_mcq_block(question))

    story.append(PageBreak())
    story.extend(_part_heading("PART B — SHORT ANSWER QUESTIONS", f"({len(part_b)} × 5 = {len(part_b) * 5} Marks)"))
    story.append(Paragraph("Answer the following questions in brief.", styles["section_note"]))
    for question in part_b:
        story.append(
                KeepTogether(
                    [
                        _question_row(
                            question,
                            Paragraph(
                                f"<b>Q{question.question_number}.</b> "
                                f"{_markup(question.text)} <b>[{question.marks}]</b>",
                                styles["question"],
                            ),
                        ),
                        Spacer(1, 1 * mm),
                    ]
                )
            )

    story.extend(_part_heading("PART C — ESSAY / EITHER-OR QUESTIONS", f"({len(part_c_numbers)} × 10 = {len(part_c_numbers) * 10} Marks)"))
    story.append(Paragraph("Answer either (a) or (b) from each pair.", styles["section_note"]))
    for number in part_c_numbers:
        pair = sorted(
            [q for q in questions if q.question_number == number],
            key=lambda item: item.variant,
        )
        if not pair:
            continue
        piece: list = [
            Paragraph(f"<b>Q{number}.</b>", styles["question"]),
        ]
        for index, question in enumerate(pair):
            if index == 1:
                piece.append(Paragraph("OR", styles["or"]))
            piece.append(_essay_block(question, question.variant))
        story.append(KeepTogether(piece))

    story.append(Spacer(1, 8 * mm))
    story.append(Paragraph("— END OF QUESTION PAPER —", styles["small"]))
    return _build(
        Path(output_path),
        ctx,
        story,
        title="Question Paper",
        footer_label=f"Question Paper — {ctx.subject_name}",
        footer_note="",
    )


def generate_answer_key_pdf(
    ctx: ExamContext,
    questions: list[ExamQuestionData],
    output_path: str | Path,
) -> Path:
    styles = _styles()
    part_c_numbers = sorted({q.question_number for q in questions if q.part == "C"})
    part_a_count = len([q for q in questions if q.part == "A"])
    part_b_count = len([q for q in questions if q.part == "B"])
    story = _header(
        ctx,
        answer_key=True,
        part_c_count=len(part_c_numbers),
        mcq_count=part_a_count,
        short_count=part_b_count,
    )
    story.append(Spacer(1, 2 * mm))
    story.append(
        Paragraph(
            "This key contains the expected answers and marking guidance. "
            "AI-generated content is a draft and should be reviewed by the faculty before distribution.",
            styles["section_note"],
        )
    )
    part_a = sorted([q for q in questions if q.part == "A"], key=lambda item: item.question_number)
    part_b = sorted([q for q in questions if q.part == "B"], key=lambda item: item.question_number)
    part_c_numbers = sorted({q.question_number for q in questions if q.part == "C"})
    story.extend(_part_heading("PART A — MCQ ANSWERS", f"({len(part_a)} × 1 = {len(part_a)} Marks)"))
    for question in part_a:
        story.extend(_answer_block(question, include_full_question=True))

    story.append(PageBreak())
    story.extend(_part_heading("PART B — SHORT ANSWER KEY", f"({len(part_b)} × 5 = {len(part_b) * 5} Marks)"))
    for question in part_b:
        story.append(KeepTogether(_answer_block(question, include_full_question=True)))

    story.extend(_part_heading("PART C — ESSAY ANSWER OUTLINES", f"({len(part_c_numbers)} × 10 = {len(part_c_numbers) * 10} Marks)"))
    for number in part_c_numbers:
        pair = sorted(
            [q for q in questions if q.question_number == number],
            key=lambda item: item.variant,
        )
        for index, question in enumerate(pair):
            if index == 1:
                story.append(Paragraph("OR", styles["or"]))
            story.append(KeepTogether(_answer_block(question, include_full_question=True)))
        story.append(Spacer(1, 1.5 * mm))

    story.append(Spacer(1, 8 * mm))
    story.append(Paragraph("— END OF ANSWER KEY —", styles["small"]))
    return _build(
        Path(output_path),
        ctx,
        story,
        title="Answer Key",
        footer_label=f"Answer Key — {ctx.subject_name}",
        footer_note="Draft for faculty review",
    )


def safe_pdf_filename(subject: str, kind: str, paper_id: uuid.UUID) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "_", subject).strip("_")[:60] or "exam"
    return f"{slug}_{kind}_{str(paper_id)[:8]}.pdf"
