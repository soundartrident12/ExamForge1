"""Derive a stable, page-aware outline from an uploaded syllabus.

``DocumentUnit.topics`` stores titles and subtopics but not page numbers, and
older rows have no topic IDs. This module keeps the persisted shape untouched
and enriches it on read:

* IDs are deterministic (``u1-t2-s3``), so they survive reloads.
* Unit page ranges come from the stored extraction.
* Topic/subtopic pages are found in the original PDF text and clamped to the
  enclosing unit. Unmatched titles fall back to an approximate position inside
  the unit and are labelled ``approximate``.
"""

from __future__ import annotations

import math
import re
import threading
from pathlib import Path
from typing import Any

try:  # PyMuPDF exposes both module names depending on version.
    import fitz  # type: ignore
except ImportError:  # pragma: no cover
    import pymupdf as fitz  # type: ignore

from models import Document, DocumentUnit
from workspace_schemas import (
    DocumentOutlineOut,
    OutlineSubtopic,
    OutlineTopic,
    OutlineUnit,
)

_NORMALIZE_RE = re.compile(r"[^a-z0-9]+")
_PAGE_CACHE: dict[tuple[str, int, int], tuple[str, ...]] = {}
_PAGE_CACHE_LOCK = threading.Lock()
_PAGE_CACHE_LIMIT = 24


def normalize_text(value: str) -> str:
    """Casefold and collapse punctuation/whitespace for resilient matching."""
    return _NORMALIZE_RE.sub(" ", (value or "").casefold()).strip()


def _page_texts(path: Path) -> tuple[str, ...]:
    """Return per-page text with a small bounded cache keyed by file state."""
    stat = path.stat()
    key = (str(path.resolve()), stat.st_mtime_ns, stat.st_size)
    with _PAGE_CACHE_LOCK:
        cached = _PAGE_CACHE.get(key)
    if cached is not None:
        return cached

    with fitz.open(str(path)) as pdf:
        pages = tuple(page.get_text("text", sort=True) or "" for page in pdf)

    with _PAGE_CACHE_LOCK:
        if len(_PAGE_CACHE) >= _PAGE_CACHE_LIMIT:
            _PAGE_CACHE.pop(next(iter(_PAGE_CACHE)))
        _PAGE_CACHE[key] = pages
    return pages


def _topic_rows(unit: DocumentUnit) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for item in unit.topics or []:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        if not title:
            continue
        subtopics = [
            str(value).strip()
            for value in (item.get("subtopics") or [])
            if isinstance(value, str) and value.strip()
        ]
        rows.append({"title": title, "subtopics": subtopics})
    if not rows:
        rows.append(
            {
                "title": unit.title or f"Unit {unit.unit_number}",
                "subtopics": [],
            }
        )
    return rows


def _find_page(
    normalized_pages: list[str], needle: str, start: int, end: int
) -> int | None:
    """Return the first 1-based page in ``start..end`` containing ``needle``."""
    search = normalize_text(needle)
    if len(search) < 3:
        return None
    for number in range(start, end + 1):
        page = normalized_pages[number - 1] if number - 1 < len(normalized_pages) else ""
        if search in page:
            return number
    return None


def _clamp_page(value: int, start: int, end: int) -> int:
    return max(start, min(end, value))


def build_document_outline(document: Document, path: Path) -> DocumentOutlineOut:
    """Build the outline response for one owned document."""
    pages = _page_texts(path)
    page_count = len(pages) or document.page_count
    normalized_pages = [normalize_text(page) for page in pages]

    units: list[OutlineUnit] = []
    for unit in sorted(document.units or [], key=lambda item: item.unit_number):
        unit_start = _clamp_page(int(unit.page_start or 1), 1, page_count)
        unit_end = _clamp_page(int(unit.page_end or unit_start), unit_start, page_count)
        rows = _topic_rows(unit)
        topic_count = len(rows)

        # First pass: locate every topic start inside the unit page window.
        topic_starts: list[int] = []
        topic_exact: list[bool] = []
        for index, row in enumerate(rows):
            found = _find_page(normalized_pages, row["title"], unit_start, unit_end)
            if found is not None:
                topic_starts.append(found)
                topic_exact.append(True)
            else:
                span = max(0, unit_end - unit_start)
                offset = math.floor(index * span / max(1, topic_count))
                topic_starts.append(_clamp_page(unit_start + offset, unit_start, unit_end))
                topic_exact.append(False)

        # Keep starts monotonic; duplicate titles on a TOC page must not collapse
        # a whole topic range.
        for index in range(1, len(topic_starts)):
            topic_starts[index] = max(topic_starts[index], topic_starts[index - 1])

        outline_topics: list[OutlineTopic] = []
        for index, row in enumerate(rows):
            topic_start = topic_starts[index]
            if index + 1 < len(topic_starts):
                topic_end = max(topic_start, topic_starts[index + 1] - 1)
            else:
                topic_end = unit_end
            topic_end = _clamp_page(topic_end, topic_start, unit_end)

            subtopic_rows = list(row["subtopics"])
            subtopic_starts: list[int] = []
            subtopic_exact: list[bool] = []
            for sub_index, title in enumerate(subtopic_rows):
                found = _find_page(
                    normalized_pages, title, topic_start, max(topic_start, topic_end)
                )
                if found is not None:
                    subtopic_starts.append(found)
                    subtopic_exact.append(True)
                else:
                    span = max(0, topic_end - topic_start)
                    offset = math.floor(
                        sub_index * span / max(1, len(subtopic_rows))
                    )
                    subtopic_starts.append(
                        _clamp_page(topic_start + offset, topic_start, topic_end)
                    )
                    subtopic_exact.append(False)
            for sub_index in range(1, len(subtopic_starts)):
                subtopic_starts[sub_index] = max(
                    subtopic_starts[sub_index], subtopic_starts[sub_index - 1]
                )

            subtopics: list[OutlineSubtopic] = []
            for sub_index, title in enumerate(subtopic_rows):
                sub_start = subtopic_starts[sub_index]
                if sub_index + 1 < len(subtopic_starts):
                    sub_end = max(sub_start, subtopic_starts[sub_index + 1] - 1)
                else:
                    sub_end = topic_end
                sub_end = _clamp_page(sub_end, sub_start, topic_end)
                subtopics.append(
                    OutlineSubtopic(
                        id=f"u{unit.unit_number}-t{index + 1}-s{sub_index + 1}",
                        title=title,
                        page_start=sub_start,
                        page_end=sub_end,
                        page_match="exact" if subtopic_exact[sub_index] else "approximate",
                    )
                )

            outline_topics.append(
                OutlineTopic(
                    id=f"u{unit.unit_number}-t{index + 1}",
                    title=row["title"],
                    page_start=topic_start,
                    page_end=topic_end,
                    page_match="exact" if topic_exact[index] else "approximate",
                    subtopics=subtopics,
                )
            )

        units.append(
            OutlineUnit(
                id=f"u{unit.unit_number}",
                unit_number=unit.unit_number,
                title=unit.title or f"Unit {unit.unit_number}",
                page_start=unit_start,
                page_end=unit_end,
                topics=outline_topics,
            )
        )

    return DocumentOutlineOut(
        document_id=document.id,
        page_count=page_count,
        units=units,
    )
