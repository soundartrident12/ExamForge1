# ExamForge Agent-AI Skill

Use the configured LangChain/OpenRouter provider only through backend
configuration; never hardcode credentials or spend paid API credits.
`AI_MODE=mock` must remain deterministic and offline-testable.

Provider order is OpenRouter primary, optional OpenAI-compatible Groq fallback
when `GROQ_API_KEY` is set, then the remaining OpenRouter fallback models.
Pin a concrete OpenRouter model: dynamic routers such as `openrouter/free`
ignore reasoning controls and can route to a model that spends the whole budget
on hidden reasoning. Reasoning models count hidden reasoning against
`AI_MAX_TOKENS`; keep the budget well above the expected reasoning length and
disable or cap reasoning with `AI_REASONING_EFFORT` / `AI_REASONING_MAX_TOKENS`.
A reasoning-only or truncated reply is a provider failure, not a schema failure.
Free OpenRouter accounts have a daily free-model quota; an
`Error code: 429 - free-models-per-day` response is an account limit, not a
code defect. Retry after the quota resets or configure a Groq key.

Parse model output tolerantly: strip Markdown fences, extract balanced JSON even
when wrapped in prose, repair conservative malformed JSON (trailing commas,
smart quotes, raw string newlines), then validate with Pydantic. Retries must
send a corrective prompt containing the useful part of the previous error, use
a different model/method where possible, and never repeat an identical request.
Log provider, model, attempt, and sanitized error text only.

Topic extraction returns structured unit topics and subtopics. Generation
prompts must include only selected topics/subtopics and explicitly forbid
content from unchecked topics. Validate every unit's requested distribution:
3 MCQs with four options, 1 five-mark short answer, and 1 ten-mark
either/or pair, including answer explanations/key points/outlines/rubrics and
CO/Bloom tags.

Generation should publish unit progress and completed question payloads to the
SSE event broker. Handle provider timeouts, malformed output, and HTTP 429s
without losing already-persisted completed units; deterministic fallback is
required in mock mode. A failed unit must not abort the remaining units, and a
retry must resume completed units instead of deleting them. Legacy papers with
an empty `selected_units` list keep the original 90-mark layout.
