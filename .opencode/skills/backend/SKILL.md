# ExamForge Backend Skill

Keep FastAPI, async SQLAlchemy, PostgreSQL, LangChain/OpenRouter, and the
existing 90-mark-compatible question structures. Upload processing extracts
Unit 1..N text and structured topics/subtopics, persists them, and returns the
unit/topic map immediately.

Generation accepts only teacher-selected topics/subtopics. For every selected
unit generate 3 Part A MCQs, 1 Part B five-mark question, and 1 Part C
either/or pair, with deterministic numbering, CO/Bloom tags, and per-unit
answer data. Compute marks as 18 per selected unit (Part A 3, Part B 5,
Part C 10).

Expose reconnect-safe SSE at `/api/papers/{id}/stream` with
`unit_started`, `unit_completed`, `paper_completed`, and `paper_failed` events.
Replay persisted completed units before waiting for new events. Preserve
question PATCH/regeneration routes and add answer-key PATCH editing without
allowing edits outside the paper's selected topics.
