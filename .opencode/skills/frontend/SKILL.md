# ExamForge Frontend Skill

Implement the teacher-controlled workflow with the existing Next.js App Router,
TypeScript, Tailwind, and Lucide stack. After PDF upload, render units as
collapsible topic/subtopic cards with global and per-unit Select All/Deselect
All controls. Submit only checked topics, preserve exam metadata and dynamic
selected-unit mark totals, and keep the existing question-paper/answer-key tabs.

Consume `GET /api/papers/{id}/stream` as an SSE stream. Handle
`unit_started`, `unit_completed`, `paper_completed`, and `paper_failed`,
replay-safe updates, reconnects, and live question rendering. Keep unit and
Part A/B/C filters available while generation is running.

Inline editing must support question text/options/Bloom metadata and answer-key
explanations, key points, rubrics, and essay outlines. Keep PDF, Word, and
answer-key download actions disabled until the paper is complete.
