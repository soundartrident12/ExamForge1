from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable

from config import settings


class UnitSegmentationError(ValueError):
    """Raised when the syllabus cannot be mapped to Units 1-5."""


@dataclass
class PdfLine:
    text: str
    size: float
    bold: bool
    page: int


@dataclass
class PdfPage:
    number: int
    lines: list[PdfLine]

    @property
    def text(self) -> str:
        return "\n".join(line.text for line in self.lines if line.text.strip())


@dataclass
class ExtractedPdf:
    page_count: int
    pages: list[PdfPage]
    full_text: str
    median_font_size: float


@dataclass
class UnitSegment:
    unit_number: int
    title: str
    content: str
    page_start: int
    page_end: int
    char_count: int


@dataclass
class SegmentationResult:
    units: list[UnitSegment]
    method: str
    warnings: list[str] = field(default_factory=list)


@dataclass
class _Candidate:
    line_index: int
    page: int
    unit_number: int
    remainder: str
    text: str
    size: float
    bold: bool
    toc_like: bool = False


_UNIT_WORDS = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "i": 1,
    "ii": 2,
    "iii": 3,
    "iv": 4,
    "v": 5,
    "1": 1,
    "2": 2,
    "3": 3,
    "4": 4,
    "5": 5,
}

_UNIT_HEADING = re.compile(
    r"^\s*(?:UNIT|MODULE|CHAPTER)\s*[-–—:.]?\s*"
    r"(ONE|TWO|THREE|FOUR|FIVE|IV|V|III|II|I|[1-5])\b"
    r"(?P<rest>.*)$",
    re.IGNORECASE,
)


def _normalise_heading_text(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip(" .:-–—")


def _match_heading(text: str) -> tuple[int, str] | None:
    match = _UNIT_HEADING.match(text)
    if not match:
        return None
    token = match.group(1).casefold()
    unit = _UNIT_WORDS.get(token)
    if unit is None:
        return None
    remainder = _normalise_heading_text(match.group("rest"))
    return unit, remainder


def _looks_like_toc_line(text: str) -> bool:
    if re.search(r"\.{3,}\s*\d+\s*$", text):
        return True
    if re.search(r"\t+\s*\d+\s*$", text):
        return True
    if re.search(r"\s{3,}\d+\s*$", text):
        return True
    return False


def _flatten_lines(pdf: ExtractedPdf) -> list[PdfLine]:
    lines: list[PdfLine] = []
    for page in pdf.pages:
        lines.extend(page.lines)
    return lines


def _find_candidates(lines: list[PdfLine]) -> list[_Candidate]:
    candidates: list[_Candidate] = []
    for index, line in enumerate(lines):
        matched = _match_heading(line.text)
        if not matched:
            continue
        unit, remainder = matched
        candidates.append(
            _Candidate(
                line_index=index,
                page=line.page,
                unit_number=unit,
                remainder=remainder,
                text=line.text,
                size=line.size,
                bold=line.bold,
                toc_like=_looks_like_toc_line(line.text),
            )
        )

    # A page containing several unit headings is almost certainly a contents
    # page rather than five consecutive unit starts.
    by_page: dict[int, list[_Candidate]] = {}
    for candidate in candidates:
        by_page.setdefault(candidate.page, []).append(candidate)
    for page, page_candidates in by_page.items():
        distinct_units = {item.unit_number for item in page_candidates}
        if len(distinct_units) >= 3:
            for item in candidates:
                if item.page == page:
                    item.toc_like = True
        elif page <= 8 and len(distinct_units) >= 2 and any(
            _looks_like_toc_line(item.text) for item in page_candidates
        ):
            for item in candidates:
                if item.page == page:
                    item.toc_like = True
    return candidates


def _segment_length(lines: list[PdfLine], start: int, end: int) -> int:
    text = "\n".join(line.text for line in lines[start:end])
    return len(re.sub(r"\s+", "", text))


def _choose_candidates(
    lines: list[PdfLine], candidates: list[_Candidate]
) -> dict[int, _Candidate]:
    """Pick one heading per unit, preferring non-TOC, heading-like lines."""
    usable = [item for item in candidates if not item.toc_like]
    if not usable:
        usable = candidates

    selected: dict[int, _Candidate] = {}
    last_index = -1
    for unit in range(1, 6):
        options = sorted(
            [item for item in usable if item.unit_number == unit and item.line_index > last_index],
            key=lambda item: item.line_index,
        )
        choice: _Candidate | None = None
        for candidate in options:
            later_candidates = [
                item
                for item in usable
                if item.line_index > candidate.line_index and item.unit_number > unit
            ]
            boundary = min(
                (item.line_index for item in later_candidates),
                default=len(lines),
            )
            if _segment_length(lines, candidate.line_index, boundary) >= 400:
                choice = candidate
                break
        if choice is None and options:
            # A short unit is still usable; take the first sensible occurrence.
            choice = options[0]
        if choice is None:
            raise UnitSegmentationError(f"Could not locate a heading for Unit {unit}")
        selected[unit] = choice
        last_index = choice.line_index

    if [selected[unit].line_index for unit in range(1, 6)] != sorted(
        selected[unit].line_index for unit in range(1, 6)
    ):
        raise UnitSegmentationError("Detected unit headings are not in Unit 1-5 order")
    return selected


def _build_content(lines: list[PdfLine], start: int, end: int) -> str:
    chunks: list[str] = []
    current_page: int | None = None
    for line in lines[start:end]:
        if line.page != current_page:
            chunks.append(f"\n[Page {line.page}]\n")
            current_page = line.page
        chunks.append(line.text)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(chunks)).strip()


def _infer_title(remainder: str, lines: list[PdfLine], heading_index: int) -> str:
    if remainder:
        return remainder[:255]
    for line in lines[heading_index + 1 : heading_index + 4]:
        text = _normalise_heading_text(line.text)
        if text and len(text) <= 120 and not _match_heading(text):
            return text[:255]
    return ""


def _segment_from_headings(
    pdf: ExtractedPdf, lines: list[PdfLine]
) -> SegmentationResult:
    candidates = _find_candidates(lines)
    if not candidates:
        raise UnitSegmentationError("No Unit/Module/Chapter headings were found")

    selected = _choose_candidates(lines, candidates)
    units: list[UnitSegment] = []
    for unit in range(1, 6):
        heading = selected[unit]
        next_heading = selected.get(unit + 1)
        end_index = next_heading.line_index if next_heading else len(lines)
        content = _build_content(lines, heading.line_index, end_index)
        char_count = len(re.sub(r"\s+", "", content))
        if char_count < 400:
            raise UnitSegmentationError(
                f"Unit {unit} contains too little text ({char_count} characters)"
            )
        end_page = next((line.page for line in reversed(lines[heading.line_index:end_index])), heading.page)
        units.append(
            UnitSegment(
                unit_number=unit,
                title=_infer_title(heading.remainder, lines, heading.line_index),
                content=content,
                page_start=heading.page,
                page_end=end_page,
                char_count=char_count,
            )
        )

    warnings: list[str] = []
    if any(item.toc_like for item in candidates):
        warnings.append("Table-of-contents headings were ignored while mapping units.")
    return SegmentationResult(units=units, method="regex", warnings=warnings)


# ---------------------------------------------------------------------------
# LLM fallback: classify text chunks into Units 0-5 (0 = front/back matter)
# ---------------------------------------------------------------------------


@dataclass
class _TextChunk:
    index: int
    start_page: int
    end_page: int
    text: str


def _make_chunks(pdf: ExtractedPdf, max_chars: int = 4000) -> list[_TextChunk]:
    chunks: list[_TextChunk] = []
    buffer: list[str] = []
    start_page: int | None = None
    end_page: int | None = None
    size = 0

    def flush() -> None:
        nonlocal buffer, start_page, end_page, size
        if buffer and start_page is not None and end_page is not None:
            chunks.append(
                _TextChunk(
                    index=len(chunks),
                    start_page=start_page,
                    end_page=end_page,
                    text="\n".join(buffer).strip(),
                )
            )
        buffer = []
        start_page = None
        end_page = None
        size = 0

    for page in pdf.pages:
        page_text = page.text
        if not page_text:
            continue
        if size and size + len(page_text) > max_chars:
            flush()
        if start_page is None:
            start_page = page.number
        end_page = page.number
        buffer.append(f"[Page {page.number}]\n{page_text}")
        size += len(page_text)
    flush()
    return chunks


async def segment_units(pdf: ExtractedPdf) -> SegmentationResult:
    """Map a syllabus PDF to exactly five unit segments.

    Heading detection is attempted first. If headings are non-standard, the
    text is chunked and classified by the configured LLM.
    """
    lines = _flatten_lines(pdf)
    warnings: list[str] = []
    try:
        return _segment_from_headings(pdf, lines)
    except UnitSegmentationError as direct_error:
        warnings.append(f"Heading detection fell back to LLM chunk classification: {direct_error}")

    if pdf.page_count == 0 or not pdf.full_text.strip():
        raise UnitSegmentationError("The PDF does not contain extractable text")

    from ai_generator import AIConfigurationError, get_generator  # late import avoids cycle

    chunks = _make_chunks(pdf)
    if not chunks:
        raise UnitSegmentationError("Could not build text chunks from the PDF")
    def compact_preview(text: str, limit: int = 800) -> str:
        """Keep headings and the end of a chunk without resending its body."""
        text = text.strip()
        if len(text) <= limit:
            return text
        head = 520
        tail = limit - head - 32
        return f"{text[:head]}\n[...middle omitted...]\n{text[-tail:]}"

    previews = [
        (
            chunk.index,
            chunk.start_page,
            chunk.end_page,
            compact_preview(chunk.text),
        )
        for chunk in chunks
    ]

    try:
        generator = get_generator()
        assignments = await generator.classify_chunks(previews)
    except AIConfigurationError as exc:
        raise UnitSegmentationError(
            "Unit headings were not detected and the AI fallback is not configured. "
            "Add OPENROUTER_API_KEY to backend/.env, or upload a PDF with explicit "
            "UNIT 1 through UNIT 5 headings."
        ) from exc
    except Exception as exc:  # noqa: BLE001 - convert provider errors to a clear API error
        raise UnitSegmentationError(f"AI unit classification failed: {exc}") from exc

    groups: dict[int, list[_TextChunk]] = {unit: [] for unit in range(1, 6)}
    for chunk in chunks:
        unit = assignments.get(chunk.index, 0)
        if 1 <= unit <= 5:
            groups[unit].append(chunk)

    missing = [unit for unit, items in groups.items() if not items]
    if missing:
        raise UnitSegmentationError(
            "The AI fallback could not identify all five units. Missing: "
            + ", ".join(f"Unit {unit}" for unit in missing)
        )

    units: list[UnitSegment] = []
    for unit in range(1, 6):
        items = sorted(groups[unit], key=lambda item: item.index)
        content = "\n\n".join(item.text for item in items)
        char_count = len(re.sub(r"\s+", "", content))
        if char_count < 300:
            raise UnitSegmentationError(f"Unit {unit} contains too little classified text")
        units.append(
            UnitSegment(
                unit_number=unit,
                title=f"Unit {unit}",
                content=content,
                page_start=min(item.start_page for item in items),
                page_end=max(item.end_page for item in items),
                char_count=char_count,
            )
        )

    return SegmentationResult(units=units, method="llm", warnings=warnings)
