"""STUDY-only AI adapter.

Provider selection, retries, model fallbacks, structured output handling and
timeouts stay in :mod:`ai_generator`. This adapter only reuses that configured
pipeline for STUDY-specific prompts and schemas, so credentials and provider
behaviour are not duplicated.
"""

from __future__ import annotations

import logging
from typing import TypeVar

from pydantic import BaseModel

from ai_generator import (
    AIError,
    _prompt_json_format,
    get_generator,
)

logger = logging.getLogger(__name__)

SchemaT = TypeVar("SchemaT", bound=BaseModel)


async def generate_structured(
    *,
    schema: type[SchemaT],
    system: str,
    human: str,
    purpose: str,
) -> SchemaT | None:
    """Return validated AI content, or ``None`` when STUDY should use fallback.

    STUDY features remain fully usable without an API key. A provider failure is
    logged and converted to a deterministic, syllabus-grounded fallback rather
    than failing the teacher's request.
    """
    generator = get_generator()
    if generator.mode == "mock" or not generator.is_configured:
        return None
    try:
        return await generator._invoke_with_retries(  # noqa: SLF001 - intentional adapter
            schema=schema,
            system=system,
            human=f"{human}\n\n{_prompt_json_format(schema)}",
            purpose=purpose,
            max_attempts=2,
        )
    except AIError as exc:
        logger.warning("STUDY AI generation fell back to the study engine: %s", exc)
        return None
    except Exception:  # noqa: BLE001 - AI must never break a STUDY workflow
        logger.exception("Unexpected STUDY AI failure; using study engine")
        return None


def select_context(content: str) -> str:
    """Reuse the EXAM context selector without changing its behaviour."""
    return get_generator()._select_context(content)  # noqa: SLF001
