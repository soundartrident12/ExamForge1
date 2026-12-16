"""PPTX export for AI workspace presentations.

The visual language matches the app: white slides, black text, grey rules and
no decorative colour. The deck is generated from persisted slide content.
"""

from __future__ import annotations

from io import BytesIO

from pptx import Presentation as PptxPresentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Emu, Inches, Pt

from workspace_schemas import PresentationSlide

_BLACK = RGBColor(0x11, 0x11, 0x11)
_GREY = RGBColor(0x6B, 0x6B, 0x6B)
_LIGHT = RGBColor(0xD4, 0xD4, 0xD4)
_WHITE = RGBColor(0xFF, 0xFF, 0xFF)
_FONT = "Arial"

_SLIDE_W = Inches(13.333)
_SLIDE_H = Inches(7.5)
_MARGIN = Inches(0.8)


def _add_rule(slide, top: int, left: int = _MARGIN, width: int | None = None) -> None:
    rule = slide.shapes.add_shape(
        MSO_SHAPE.RECTANGLE,
        left,
        top,
        width or (_SLIDE_W - 2 * _MARGIN),
        Emu(9525),  # 0.75 pt
    )
    rule.fill.solid()
    rule.fill.fore_color.rgb = _LIGHT
    rule.line.fill.background()


def _add_text(
    slide,
    text: str,
    left: int,
    top: int,
    width: int,
    height: int,
    *,
    size: int,
    bold: bool = False,
    color: RGBColor = _BLACK,
    align: PP_ALIGN = PP_ALIGN.LEFT,
) -> None:
    box = slide.shapes.add_textbox(left, top, width, height)
    frame = box.text_frame
    frame.word_wrap = True
    frame.margin_left = 0
    frame.margin_right = 0
    frame.margin_top = 0
    frame.margin_bottom = 0
    frame.vertical_anchor = MSO_ANCHOR.TOP
    paragraph = frame.paragraphs[0]
    paragraph.alignment = align
    run = paragraph.add_run()
    run.text = text
    run.font.name = _FONT
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = color


def _add_footer(slide, index: int, total: int) -> None:
    _add_text(
        slide,
        "ExamForge · AI Study Workspace",
        _MARGIN,
        _SLIDE_H - Inches(0.5),
        Inches(7),
        Inches(0.3),
        size=9,
        color=_GREY,
    )
    _add_text(
        slide,
        f"{index} / {total}",
        _SLIDE_W - _MARGIN - Inches(1),
        _SLIDE_H - Inches(0.5),
        Inches(1),
        Inches(0.3),
        size=9,
        color=_GREY,
        align=PP_ALIGN.RIGHT,
    )


def _title_slide(deck: PptxPresentation, title: str, subtitle: str) -> None:
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    _add_rule(slide, Inches(1.9), width=Inches(2.2))
    _add_text(
        slide,
        title,
        _MARGIN,
        Inches(2.25),
        _SLIDE_W - 2 * _MARGIN,
        Inches(1.8),
        size=40,
        bold=True,
    )
    _add_text(
        slide,
        subtitle,
        _MARGIN,
        Inches(4.1),
        _SLIDE_W - 2 * _MARGIN,
        Inches(1),
        size=17,
        color=_GREY,
    )
    _add_text(
        slide,
        "Generated from the uploaded syllabus",
        _MARGIN,
        Inches(5.1),
        _SLIDE_W - 2 * _MARGIN,
        Inches(0.4),
        size=11,
        color=_GREY,
    )


def _content_slide(
    deck: PptxPresentation,
    slide_data: PresentationSlide,
    index: int,
    total: int,
) -> None:
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    _add_text(
        slide,
        slide_data.title,
        _MARGIN,
        Inches(0.55),
        _SLIDE_W - 2 * _MARGIN,
        Inches(1.1),
        size=30,
        bold=True,
    )
    _add_rule(slide, Inches(1.55))

    body_top = Inches(1.95)
    body_height = Inches(4.65)
    box = slide.shapes.add_textbox(
        _MARGIN, body_top, _SLIDE_W - 2 * _MARGIN, body_height
    )
    frame = box.text_frame
    frame.word_wrap = True
    frame.margin_left = 0
    frame.margin_right = 0
    frame.margin_top = 0
    frame.margin_bottom = 0
    frame.vertical_anchor = MSO_ANCHOR.TOP

    bullets = slide_data.bullets or [""]
    for position, bullet in enumerate(bullets):
        paragraph = frame.paragraphs[0] if position == 0 else frame.add_paragraph()
        paragraph.space_after = Pt(14)
        paragraph.level = 0
        run = paragraph.add_run()
        run.text = f"•  {bullet}"
        run.font.name = _FONT
        run.font.size = Pt(19)
        run.font.color.rgb = _BLACK

    if slide_data.speaker_notes:
        notes = slide.notes_slide.notes_text_frame
        notes.text = slide_data.speaker_notes

    _add_footer(slide, index, total)


def presentation_pptx(
    title: str, subtitle: str, slides: list[PresentationSlide]
) -> bytes:
    deck = PptxPresentation()
    deck.slide_width = _SLIDE_W
    deck.slide_height = _SLIDE_H

    _title_slide(deck, title, subtitle)
    total = len(slides) + 1
    for index, slide_data in enumerate(slides, start=2):
        _content_slide(deck, slide_data, index, total)

    buffer = BytesIO()
    deck.save(buffer)
    return buffer.getvalue()


def safe_deck_filename(value: str, fallback: str = "study-deck") -> str:
    cleaned = "".join(
        character if character.isalnum() or character in {" ", "-", "_"} else " "
        for character in (value or "")
    ).strip()
    cleaned = " ".join(cleaned.split())[:80] or fallback
    return cleaned
