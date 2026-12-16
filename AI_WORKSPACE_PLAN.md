# ExamForge AI Study Workspace — Implementation Plan

Status: approved direction, implementation starts after this document.
Scope owner: ExamForge (existing FastAPI + Next.js app).
Non-negotiables: preserve auth, documents/extraction, papers, downloads, study history, monochrome ShadCN UI, Inter font, public landing page, and mobile layouts.

---

## 1. Product shape

Add a new authenticated route `/workspace` that is the YouLearn-style study surface:

- Left: original syllabus PDF viewer (about 60% on desktop).
- Right: AI panel (about 40%) with tool tabs.
- Both panes scroll independently.
- Desktop: two columns, full-height.
- Tablet: stacked panes with a PDF/AI segmented switch and adjustable viewer height.
- Mobile: PDF and AI are separate full-height tabs; no horizontal overflow.

Existing `/study/*` pages remain available and unchanged in behavior. `/workspace` is the focused, integrated view; `/study` stays the overview/history hub.

## 2. Reuse map (existing → workspace)

| Capability | Existing source | Workspace use |
|---|---|---|
| Auth / ownership | `auth.py`, `CurrentTeacher`, `load_study_document` | All new APIs teacher-scoped |
| Syllabus list + units/topics | `GET /api/documents`, `DocumentUnit` | Topic tree data source |
| Original PDF | `storage_service.resolve_document_path`, `download_syllabus` | New inline, cookie-authorized file endpoint |
| PDF text/pages | `pdf_service.extract_pdf`, PyMuPDF | Topic-to-page mapping and tutor/script context |
| AI providers/fallbacks | `ai_generator`, `study_ai.generate_structured` | Tutor, audio script, presentation |
| Mind maps | `MindMapCanvas`, `study_routes` | Inline tool + link to full page |
| Flashcards | existing generation/review APIs | Inline deck review |
| Quizzes | existing generation/attempt APIs | Inline quiz |
| Smart notes | existing note APIs/export | Inline notes from focused topic |
| Paper generation | `UploadDashboard`, `PatternEditor`, `createPaper` | Workspace paper tab using selected scope |
| Downloads | `storage_service`, `FileResponse` | Existing paper/notes downloads untouched |

No existing API or page is replaced.

## 3. New backend work

### 3.1 Inline authorized PDF endpoint

Add to `main.py`:

```
GET /api/documents/{document_id}/file
```

- Requires `CurrentTeacher`; loads the document with ownership check.
- Resolves the stored path through `storage_service`.
- Returns `FileResponse` with `Content-Disposition: inline`, correct media type, `Cache-Control: private, no-store`.
- Supports byte ranges so PDF.js can stream large files. Add a small `_range_file_response` helper (206 + `Content-Range`, `Accept-Ranges: bytes`) with safe bounds; fall back to a normal 200 response.
- Keeps attachment `/api/syllabus/{id}/download` for existing UI.

### 3.2 Document outline with stable IDs and page mapping

New `backend/document_outline.py` (or a function in `study_service.py` if smaller):

```
GET /api/documents/{document_id}/outline
```

Response:

```json
{
  "document_id": "...",
  "page_count": 84,
  "units": [{
    "id": "u1",
    "unit_number": 1,
    "title": "UNIT I — ...",
    "page_start": 1,
    "page_end": 18,
    "topics": [{
      "id": "u1-t1",
      "title": "...",
      "page_start": 2,
      "page_end": 4,
      "subtopics": [{"id": "u1-t1-s1", "title": "...", "page_start": 2, "page_end": 3}]
    }]
  }]
}
```

Mapping rules:
- IDs are deterministic (`u{unit}-t{index}-s{index}`), so they survive reloads.
- Unit pages come from `DocumentUnit.page_start/page_end` (already stored).
- Topic/subtopic pages are derived from the original PDF text once per request: normalize titles and page text (casefold, collapse whitespace), search within the unit page window, fall back to the unit range.
- Cache derived outlines in-process keyed by `(document_id, file sha/mtime)` with a bounded LRU to avoid repeated PyMuPDF scans.
- Do not change the stored `topics` JSON shape, so upload tests and old documents keep working.
- New uploads will continue to store unit pages; the outline endpoint enriches topics on read.

### 3.3 New persistence

Add to `models.py` (all tables created by `Base.metadata.create_all`; no destructive migration):

1. `tutor_threads`
   - `id` UUID PK
   - `teacher_id` FK teachers CASCADE, indexed
   - `document_id` FK documents CASCADE, indexed
   - `title` String(200)
   - `scope` JSONB (selected units/topics/subtopics)
   - `created_at`, `updated_at`
   - relationship `messages` cascade delete-orphan, ordered by created_at

2. `tutor_messages`
   - `id` UUID PK
   - `thread_id` FK tutor_threads CASCADE, indexed
   - `role` String(20) (`user` / `assistant`)
   - `content` Text
   - `citations` JSONB (unit/topic/page hints)
   - `source` String(20) (`ai` / `syllabus`)
   - `created_at`

3. `audio_lessons`
   - `id`, `teacher_id`, `document_id`, `title`
   - `scope` JSONB
   - `segments` JSONB: `[{heading, script, estimated_seconds}]`
   - `source` String(20) (`ai` / `syllabus`)
   - `created_at`

4. `presentations`
   - `id`, `teacher_id`, `document_id`, `title`
   - `scope` JSONB
   - `slides` JSONB: `[{title, bullets, speaker_notes}]`
   - `source` String(20) (`ai` / `syllabus`)
   - `created_at`

All new list endpoints use teacher ownership filters and pagination (`limit` 1–100, `offset` ≥ 0) with a response envelope `{items, total, limit, offset}`.

### 3.4 New API routes

New `backend/workspace_routes.py`, included with prefix `/api/workspace`:

Tutor:
- `POST /tutor/threads` — `{document_id, scope, title?, question?}`; creates thread and optional first user message; if a question is included, generate and persist the assistant reply immediately.
- `GET /tutor/threads?document_id=&limit=&offset=`
- `GET /tutor/threads/{thread_id}`
- `POST /tutor/threads/{thread_id}/messages` — `{content}`; appends user message, generates assistant reply, returns updated thread.
- `DELETE /tutor/threads/{thread_id}`

Audio:
- `POST /audio/generate` — `{document_id, scope, title?}`
- `GET /audio?document_id=&limit=&offset=`
- `GET /audio/{lesson_id}`
- `GET /audio/{lesson_id}/export.txt`
- `DELETE /audio/{lesson_id}`

Presentation:
- `POST /presentations/generate` — `{document_id, scope, title?}`
- `GET /presentations?document_id=&limit=&offset=`
- `GET /presentations/{presentation_id}`
- `GET /presentations/{presentation_id}/download` — `.pptx`
- `DELETE /presentations/{presentation_id}`

All routes:
- Resolve scope through the existing `resolve_scope` (raises 422 when nothing is selected).
- Validate document ownership with `load_study_document`.
- Return 404 for other teachers' records, 422 for invalid scope, 503 only when a required external service is genuinely unavailable.
- Paginate and bound list sizes.
- Delete on cascade where appropriate.

### 3.5 AI behavior and fallbacks

- `tutor_service.py`: builds context from selected leaves (unit content chunks, bounded token budget via `study_ai.select_context`), asks for a structured `{answer, citations}` reply. If AI is unconfigured/fails, return a grounded extractive answer from the most relevant syllabus sentences with `source="syllabus"` and a visible “AI offline — showing syllabus passage” label. Never fabricate citations.
- `audio_service.py`: asks AI for a structured lesson script (3–8 segments) grounded in selected content. Fallback builds a deterministic script from topic titles + syllabus sentences. Persist the script. Playback uses the browser's `speechSynthesis` (no external TTS key). UI exposes play/pause/stop, rate, voice, and current-section highlight. No MP3 file is claimed.
- `presentation_service.py`: asks AI for structured slides (title, 3–6 bullets, speaker notes). Fallback builds one title slide + one slide per selected topic with syllabus bullets. Export PPTX with `python-pptx` (monochrome theme). Preview slides in-app. No Google Slides export is claimed.
- Reuse the existing provider setup only; no frontend API keys.

### 3.6 Dependencies

- Backend: add `python-pptx>=1.0,<2` to `requirements.txt` and install in `backend/.venv`.
- Frontend: add `react-pdf@^11.1.0` (bundles `pdfjs-dist` 6.5.x) for original PDF rendering with text layer. No diagram library needed; existing `MindMapCanvas` is reused.
- Next.js 16 note: verify client-only rendering and worker setup against `frontend/node_modules/next/dist/docs/` before implementation; dynamic import the viewer with `ssr: false`.

## 4. Frontend work

### 4.1 Workspace shell

- New `frontend/src/app/(app)/workspace/page.tsx`.
- Extend `DashboardShell` with a `flush` prop (no max-width/padding) so the split view can fill the viewport below the 4rem header. Existing pages keep the current behavior when `flush` is absent.
- Add “AI Workspace” to the STUDY nav group (icon: Sparkles/Bot).
- Add a prominent “Open AI Workspace” action on `/study` and a workspace link on the exam dashboard (no removal of existing cards).
- Workspace state:
  - selected document (defaults to most recent),
  - outline (loaded from new endpoint),
  - selected scope,
  - focused topic,
  - active tool tab,
  - mobile pane (`pdf` | `ai`).

### 4.2 Original PDF viewer

New `frontend/src/components/workspace/PdfWorkspaceViewer.tsx` (dynamic, client-only) plus `PdfPage.tsx`:

- `react-pdf` `<Document file={documentFileUrl(id)} options={{ withCredentials: true }}>`.
- Continuous vertical pages with lazy rendering via `IntersectionObserver` (render pages within a window around the viewport; unmount far pages to cap memory).
- Toolbar: previous/next page, page-number input, `page / count`, zoom out/in, zoom percentage/reset, fit width, fit page, fullscreen, download original.
- Text layer enabled for selection; annotation layer disabled.
- Loading skeleton, error card with retry, password/encrypted error message, missing-file message.
- Current page tracked from visible page wrappers; page input jumps to that page.
- Responsive: fills 100% of its pane, `min-w-0`, no page-level horizontal overflow; on mobile the whole viewer is one tab.
- Keyboard: arrows/PageUp/PageDown when the viewer has focus; avoid hijacking inputs.

### 4.3 Hierarchical topic tree

New `frontend/src/components/workspace/TopicTree.tsx`:

- Data: units → topics → subtopics from `/outline`, with real page badges.
- Expand/collapse unit and topic nodes.
- Checkboxes with indeterminate state.
- Per-subtopic, per-topic, per-unit and global select all/none.
- Selected counts: `X of Y topics`, `X of Y subtopics`.
- Selecting a topic selects its subtopics by default; deselecting a subtopic narrows the subtopic list.
- Conversion helpers:
  - tree selection → `StudyScope` (existing shape),
  - tree selection → paper `selected_units` / `selected_topics` (existing shape).
- Enforce at least one selected topic before enabling generate actions; explain why.
- “All selected” is materialized explicitly for the workspace; existing study pages that use empty scope defaults remain untouched.

### 4.4 AI panel

New `frontend/src/components/workspace/AiWorkspacePanel.tsx` and tool components under `components/workspace/`:

Tabs: **Tutor · Notes · Flashcards · Quiz · Mind map · Audio · Slides · Paper**.

- **Tutor**: thread list (paginated), new thread, message composer, suggested questions, citations with “open page”. Persisted threads restore on reload.
- **Notes**: generate from focused topic via existing API, edit/save/delete using existing note endpoints, download PDF/DOCX. If no focused topic, use first selected topic.
- **Flashcards**: generate with current scope; flip cards; mark known; review persisted decks.
- **Quiz**: generate with current scope; answer MCQs; submit; show score/explanations; previous attempts.
- **Mind map**: generate with current scope; render via existing `MindMapCanvas`; save/download/delete; link to full page.
- **Audio**: generate lesson; script preview; browser TTS player with play/pause/stop, rate/voice, section highlight; export text.
- **Slides**: generate deck; slide preview; speaker notes; download PPTX; delete.
- **Paper**: difficulty selector, total marks, optional pattern editor (reuse `PatternEditor`), answer key toggle, generate button calling existing `createPaper`; show generation progress via existing status/stream helpers; link to `/papers/{id}` and downloads. Selected scope is passed as `selected_units` + `selected_topics`.
- Every action shows loading/error/empty states and real progress; no dead buttons.

### 4.5 Responsive behavior

- `xl`/`lg` desktop: grid `minmax(0,3fr) minmax(380px,2fr)`, height `calc(100dvh - 4rem)`, both panes `min-h-0 overflow-y-auto`.
- Tablet (`md`–`lg`): stacked with a segmented PDF/AI control; viewer height adjustable via a small drag handle or presets (compact/expanded); panel below.
- Mobile: sticky PDF/AI tabs; one pane at a time; full-height; controls wrap; no horizontal scroll.
- Topic tree collapses into a sheet/drawer on small screens.

## 5. Data and consistency rules

- All new records carry `teacher_id` and `document_id`; every read/write verifies both.
- No frontend-only persistence for tutor/audio/slides.
- Deleting a document cascades its tutor/audio/slides records at the DB level.
- Existing `DocumentResponse` and study schemas remain backward compatible.
- New API failures use the existing `ApiError` formatting and show actionable messages.
- AI outputs are validated with Pydantic; malformed/partial provider output falls back safely.
- Page citations are clamped to `1..page_count`.

## 6. Phases and verification gates

### Phase 1 — Backend foundations
1. Add models + `create_all` coverage.
2. Add inline PDF endpoint with range support.
3. Add outline endpoint with IDs/page mapping.
4. Add workspace schemas/routes for tutor/audio/slides.
5. Add services and PPTX export dependency.
6. Backend tests:
   - inline PDF: auth required, other-teacher 404, inline header, range 206;
   - outline: IDs stable, pages within unit bounds, ownership;
   - tutor: create/list/get/message/delete, pagination, ownership, fallback;
   - audio: generate fallback, list/detail/export/delete;
   - slides: generate fallback, PPTX download content type/magic bytes, ownership;
   - scope validation and 422 behavior.

Gate: `backend/.venv/Scripts/python -m pytest` green.

### Phase 2 — Viewer + workspace shell
1. Add `react-pdf` and CSS/worker configuration.
2. Add `flush` DashboardShell variant + nav link.
3. Build `/workspace` split layout, document picker, loading states.
4. Build PDF viewer with lazy pages, toolbar, fullscreen, text layer.
5. Build TopicTree and scope conversion helpers.
6. Frontend unit tests for scope helpers.

Gate: `npx tsc --noEmit`, `npm run lint`, viewer renders a real uploaded PDF with text selection/zoom/pages.

### Phase 3 — AI tools
1. Wire tutor, notes, flashcards, quiz, mind map.
2. Add audio script generation + browser TTS player.
3. Add slides generation + preview + PPTX download.
4. Add paper tab with selected scope, pattern, status, and links.
5. Persist and restore all new records.

Gate: each tool exercised against the real backend test account; no dead controls; fallback labels visible when AI is offline.

### Phase 4 — Responsive + regression
1. Verify 1440, 768, 390 widths; both panes independent scroll; no horizontal overflow.
2. Verify all old routes, auth redirects, uploads, paper generation/downloads, study history.
3. Verify mobile PDF/AI tabs and tablet stacking.
4. Run full checks and production build.

Gate: `npx tsc --noEmit`, `npm run lint`, `npm test`, backend `pytest`, `npm run build`, and headless-browser screenshots at all three widths.

## 7. Explicit audio/presentation scope

- **Audio**: AI-generated lesson **script** persisted server-side, played with the browser's native SpeechSynthesis. Controls: play/pause/stop, rate, voice, section highlight. Text export is provided. MP3/audio-file download is explicitly out of scope because the repo has no TTS provider; the UI says “Browser voice”.
- **Presentation**: AI-generated slide content persisted server-side, previewed in-app, exported as real `.pptx` via `python-pptx`. Speaker notes included. Google Slides/online sharing is out of scope.
- Both features remain usable without an API key through deterministic, syllabus-grounded fallbacks; the UI clearly labels fallback mode. These are not mock outputs.

## 8. Risks and mitigations

- **PDF.js + Next 16 bundling/worker**: dynamic client-only import; copy/point the worker to the packaged `pdf.worker.min.mjs`; verify with production build, not only dev.
- **Large PDFs**: page virtualization, bounded render window, range-capable endpoint, 25 MB upload cap preserved.
- **Topic page mapping accuracy**: title-normalized search within unit pages; if no match, fall back to unit range and mark it as approximate rather than inventing pages.
- **AI quotas**: reuse provider fallbacks; tutor degrades to extractive syllabus answers; audio/slides degrade to deterministic outlines.
- **Existing data**: no schema rewrites; only additive tables and read-time outline enrichment.
- **Mobile overflow**: `min-w-0` on grid/flex children, wrapped toolbars, overflow-x hidden only at the workspace root as a last resort.

## 9. Definition of done

- `/workspace` shows the original PDF with real pages, text selection, zoom, page navigation, fit modes, fullscreen, and robust loading/error states.
- The topic tree uses real extracted units/topics/subtopics with page badges, stable IDs, collapse/expand, and select-all at every level.
- Tutor, notes, flashcards, quiz, mind map, audio, slides, and paper generation all work from the selected scope and persist records per teacher/document.
- Paper generation accepts the selected scope, marks/difficulty, answer key, and existing PDF/DOCX downloads.
- Existing exam/study flows, auth, downloads, landing page, monochrome theme, Inter font, and mobile layouts are regression-free.
- All checks and browser verification pass, and the 12-part completion report is delivered.
