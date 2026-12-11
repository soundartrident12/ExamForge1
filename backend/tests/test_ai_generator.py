from __future__ import annotations

import json
from types import MethodType
from unittest.mock import patch

import pytest
from pydantic import ValidationError

from ai_generator import (
    AIEmptyResponseError,
    QuestionGenerator,
    _error_summary,
    _parse_and_validate,
    _parse_json_payload,
    _validation_summary,
)
from config import Settings
from generation_service import _unit_draft_questions, numbering_plan
from schemas import ExamPaperDraft, UnitGeneration, UnitTopics


def _valid_unit_payload() -> dict:
    generator = QuestionGenerator(Settings(ai_mode="mock"))
    generation = generator._mock_unit_generation(
        1,
        "Foundations",
        "Unit 1 covers arrays and stacks.",
        difficulty="Balanced",
        selected_topics=["Arrays"],
    )
    return generation.model_dump(mode="json")


@pytest.mark.parametrize(
    "raw",
    [
        pytest.param(lambda payload: json.dumps(payload), id="plain-json"),
        pytest.param(
            lambda payload: "```json\n" + json.dumps(payload, indent=2) + "\n```",
            id="markdown-fenced",
        ),
        pytest.param(
            lambda payload: "Here is the paper:\n" + json.dumps(payload) + "\nDone.",
            id="prose-wrapped",
        ),
    ],
)
def test_valid_json_variants_are_parsed(raw) -> None:
    payload = _valid_unit_payload()
    result = _parse_and_validate(raw(payload), UnitGeneration)
    assert len(result.mcqs) == 3
    assert len(result.essay_pairs) == 1


def test_trailing_comma_is_repaired() -> None:
    payload = _valid_unit_payload()
    text = json.dumps(payload)
    broken = text.replace('"mcqs": [', '"mcqs": [', 1)
    broken = broken.replace("]}", ",]}", 1)
    result = _parse_and_validate(broken, UnitGeneration)
    assert len(result.mcqs) == 3


def test_invalid_json_raises_value_error() -> None:
    with pytest.raises(ValueError, match="JSON"):
        _parse_json_payload("this is not json at all")


def test_empty_unit_raises_validation_error() -> None:
    payload = _valid_unit_payload()
    payload["mcqs"] = []
    payload["short_questions"] = []
    payload["essay_pairs"] = []
    with pytest.raises(ValidationError, match="at least one question"):
        _parse_and_validate(json.dumps(payload), UnitGeneration)


def test_multiple_essay_pairs_are_accepted_for_flexible_patterns() -> None:
    payload = _valid_unit_payload()
    payload["essay_pairs"] = payload["essay_pairs"][:1]
    result = _parse_and_validate(json.dumps(payload), UnitGeneration)
    assert len(result.essay_pairs) == 1

    # Flexible patterns may ask for more than one either/or pair per unit.
    payload = _valid_unit_payload()
    payload["essay_pairs"] = [
        payload["essay_pairs"][0],
        payload["essay_pairs"][0],
    ]
    result = _parse_and_validate(json.dumps(payload), UnitGeneration)
    assert len(result.essay_pairs) == 2
    assert result.item_count == 3 + 1 + 2 * 2


def test_complete_candidate_error_is_reported_not_nested_fragment() -> None:
    payload = _valid_unit_payload()
    payload["mcqs"] = []
    payload["short_questions"] = []
    payload["essay_pairs"] = []
    payload.pop("essay_pair", None)
    payload.pop("short_question", None)
    with pytest.raises(ValidationError) as info:
        _parse_and_validate(json.dumps(payload), UnitGeneration)
    assert "at least one question" in str(info.value)


def test_error_summary_extracts_validation_part_from_parser_exception() -> None:
    message = (
        'Failed to parse UnitGeneration from completion {"unit_title": "x", '
        '"mcqs": []}. Got: 1 validation error for UnitGeneration\nmcqs\n  '
        "Field required"
    )
    summary = _error_summary(message)
    assert summary.startswith("1 validation error")
    assert "Field required" in summary
    assert '"mcqs": []' not in summary


def test_validation_summary_omits_input_values() -> None:
    payload = _valid_unit_payload()
    payload["mcqs"] = []
    payload["short_questions"] = []
    payload["essay_pairs"] = []
    try:
        UnitGeneration.model_validate(payload)
    except ValidationError as exc:
        summary = _validation_summary(exc)
    else:  # pragma: no cover - guard
        raise AssertionError("expected validation to fail")
    assert "at least one question" in summary
    assert "input_value" not in summary
    assert "For further information" not in summary


def _settings(**overrides) -> Settings:
    base = {
        "_env_file": None,
        "ai_mode": "openrouter",
        "openrouter_api_key": "",
        "openrouter_model": "primary/model",
        "openrouter_fallback_models": "router/fallback",
        "groq_api_key": "",
        "ai_retry_backoff_seconds": 0.0,
        "ai_max_retries": 3,
    }
    base.update(overrides)
    return Settings(**base)


def test_targets_keep_openrouter_primary_and_groq_second() -> None:
    generator = QuestionGenerator(
        _settings(openrouter_api_key="or-key", groq_api_key="groq-key")
    )
    targets = generator._targets()
    assert [(item.provider, item.model) for item in targets] == [
        ("openrouter", "primary/model"),
        ("groq", "openai/gpt-oss-20b"),
        ("openrouter", "router/fallback"),
    ]


def test_targets_without_groq_use_openrouter_only() -> None:
    generator = QuestionGenerator(_settings(openrouter_api_key="or-key"))
    targets = generator._targets()
    assert [item.provider for item in targets] == ["openrouter", "openrouter"]


def test_missing_provider_raises_configuration_error() -> None:
    from ai_generator import AIConfigurationError

    generator = QuestionGenerator(_settings())
    assert generator.is_configured is False
    with pytest.raises(AIConfigurationError):
        import asyncio

        asyncio.run(
            generator._invoke_with_retries(
                schema=UnitTopics,
                system="system",
                human="human",
                purpose="test",
            )
        )


@pytest.mark.asyncio
async def test_retry_uses_next_provider_and_corrective_prompt() -> None:
    generator = QuestionGenerator(
        _settings(openrouter_api_key="or-key", groq_api_key="groq-key")
    )
    calls: list[dict] = []

    async def fake_invoke(self, *, schema, system, human, target, method):
        calls.append(
            {
                "provider": target.provider,
                "model": target.model,
                "human": human,
                "method": method,
            }
        )
        if len(calls) == 1:
            raise AIEmptyResponseError("reasoning used the whole budget")
        return UnitTopics(unit_number=1, unit_title="Unit 1", topics=[])

    generator._invoke_once = MethodType(fake_invoke, generator)

    result = await generator._invoke_with_retries(
        schema=UnitTopics,
        system="system",
        human="base prompt",
        purpose="test",
    )

    assert result.unit_title == "Unit 1"
    assert [call["provider"] for call in calls] == ["openrouter", "groq"]
    assert calls[1]["human"].startswith("base prompt")
    assert "CORRECTION REQUIRED" in calls[1]["human"]
    assert "hidden reasoning" in calls[1]["human"]


@pytest.mark.asyncio
async def test_parse_failure_retries_same_model_then_switches() -> None:
    generator = QuestionGenerator(
        _settings(openrouter_api_key="or-key", groq_api_key="groq-key")
    )
    calls: list[str] = []

    async def fake_invoke(self, *, schema, system, human, target, method):
        calls.append(target.provider)
        if len(calls) <= 2:
            raise RuntimeError(
                "Failed to parse UnitGeneration from completion: missing field"
            )
        return UnitTopics(unit_number=1, unit_title="Unit 1", topics=[])

    generator._invoke_once = MethodType(fake_invoke, generator)

    await generator._invoke_with_retries(
        schema=UnitTopics,
        system="system",
        human="base prompt",
        purpose="test",
    )

    assert calls == ["openrouter", "openrouter", "groq"]


@pytest.mark.asyncio
async def test_temporary_rate_limit_switches_to_groq_immediately() -> None:
    generator = QuestionGenerator(
        _settings(openrouter_api_key="or-key", groq_api_key="groq-key")
    )
    calls: list[str] = []

    async def fake_invoke(self, *, schema, system, human, target, method):
        calls.append(target.provider)
        if len(calls) == 1:
            raise RuntimeError("Error code: 429 - Provider returned error")
        return UnitTopics(unit_number=1, unit_title="Unit 1", topics=[])

    generator._invoke_once = MethodType(fake_invoke, generator)

    await generator._invoke_with_retries(
        schema=UnitTopics,
        system="system",
        human="base prompt",
        purpose="test",
    )

    # A 429 on OpenRouter must hand over to Groq instead of retrying the
    # exhausted free pool.
    assert calls == ["openrouter", "groq"]


@pytest.mark.asyncio
async def test_daily_quota_skips_all_openrouter_models_for_groq() -> None:
    generator = QuestionGenerator(
        _settings(
            openrouter_api_key="or-key",
            groq_api_key="groq-key",
            openrouter_fallback_models="router/a,router/b",
        )
    )
    calls: list[tuple[str, str]] = []

    async def fake_invoke(self, *, schema, system, human, target, method):
        calls.append((target.provider, target.model))
        if target.provider == "openrouter":
            raise RuntimeError(
                "Error code: 429 - Rate limit exceeded: free-models-per-day"
            )
        return UnitTopics(unit_number=1, unit_title="Unit 1", topics=[])

    generator._invoke_once = MethodType(fake_invoke, generator)

    await generator._invoke_with_retries(
        schema=UnitTopics,
        system="system",
        human="base prompt",
        purpose="test",
    )

    assert calls == [
        ("openrouter", "primary/model"),
        ("groq", "openai/gpt-oss-20b"),
    ]


@pytest.mark.asyncio
async def test_temporary_rate_limit_retries_only_provider() -> None:
    generator = QuestionGenerator(
        _settings(openrouter_api_key="or-key", openrouter_fallback_models="")
    )
    calls: list[str] = []
    delays: list[float] = []

    async def fake_invoke(self, *, schema, system, human, target, method):
        calls.append(target.provider)
        if len(calls) == 1:
            raise RuntimeError("Error code: 429 - try again in 7.5s")
        return UnitTopics(unit_number=1, unit_title="Unit 1", topics=[])

    async def fake_sleep(seconds: float) -> None:
        delays.append(seconds)

    generator._invoke_once = MethodType(fake_invoke, generator)

    with patch("ai_generator.asyncio.sleep", fake_sleep):
        await generator._invoke_with_retries(
            schema=UnitTopics,
            system="system",
            human="base prompt",
            purpose="test",
        )

    assert calls == ["openrouter", "openrouter"]
    assert delays and delays[0] >= 7.5


def _mock_generation(unit_number: int) -> UnitGeneration:
    generator = QuestionGenerator(Settings(ai_mode="mock"))
    return generator._mock_unit_generation(
        unit_number,
        f"Unit {unit_number}",
        f"Unit {unit_number} content.",
        difficulty="Balanced",
        selected_topics=["Topic"],
    )


def test_legacy_five_unit_layout_still_totals_90_marks() -> None:
    units = [1, 2, 3, 4, 5]
    plan, _ = numbering_plan(units)
    rows = []
    for unit in units:
        rows.extend(_unit_draft_questions(_mock_generation(unit), unit, plan))
    # One pair per unit: 3 MCQ + 1 short + 2 essay variants.
    assert len(rows) == 30
    assert sorted(q.question_number for q in rows if q.kind == "short") == list(
        range(16, 21)
    )
    assert sorted(
        {q.question_number for q in rows if q.kind == "essay"}
    ) == list(range(21, 26))
    draft = ExamPaperDraft(questions=rows, selected_units=None)
    assert len(draft.questions) == 30


def test_modern_selected_units_use_one_pair_and_dynamic_numbering() -> None:
    units = [1, 3]
    plan, _ = numbering_plan(units)
    rows = []
    for unit in units:
        rows.extend(_unit_draft_questions(_mock_generation(unit), unit, plan))
    assert len(rows) == 12
    essay_numbers = sorted({q.question_number for q in rows if q.kind == "essay"})
    assert essay_numbers == [9, 10]
    assert all(
        len([q for q in rows if q.question_number == number]) == 2
        for number in essay_numbers
    )
    draft = ExamPaperDraft(questions=rows, selected_units=units)
    assert len(draft.questions) == 12
