"""Small helpers for optional institution logos.

The logo is stored as a data URL in PostgreSQL so exports never depend on a
separate static-file server or on the temporary upload directory.
"""

from __future__ import annotations

import base64

MAX_LOGO_BYTES = 2 * 1024 * 1024
LOGO_MIME_TYPES = ("image/png", "image/jpeg", "image/webp")


def detect_logo_mime(contents: bytes) -> str | None:
    """Identify a supported logo by its magic bytes."""
    if contents.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if contents.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if (
        len(contents) >= 12
        and contents[:4] == b"RIFF"
        and contents[8:12] == b"WEBP"
    ):
        return "image/webp"
    return None


def encode_logo_data(contents: bytes, mime_type: str) -> str:
    """Return a compact data URL that is safe to persist as text."""
    encoded = base64.b64encode(contents).decode("ascii")
    return f"data:{mime_type};base64,{encoded}"


def decode_logo_data(logo_data: str | None) -> bytes | None:
    """Decode a persisted data URL, returning None for missing/corrupt data."""
    if not logo_data:
        return None
    value = logo_data.strip()
    if value.startswith("data:"):
        _, separator, payload = value.partition(",")
        if not separator:
            return None
        value = payload
    try:
        decoded = base64.b64decode(value, validate=False)
    except (ValueError, TypeError):
        return None
    return decoded or None
