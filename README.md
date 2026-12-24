# ExamForge — Automated Question Paper Generator

Turn a **Units 1–5 syllabus PDF** into a formal, university-style **90-mark question paper** and a matching **answer key / marking scheme**, downloaded as two separate PDFs or an editable Word document.

The app runs locally with no authentication. A teacher uploads a text-based syllabus, chooses a difficulty profile, reviews unit mapping and generation progress, previews the paper and answer key, edits or regenerates any individual question, and downloads the final PDFs or `.docx`.

---

## What it generates

| Part | Questions | Format | Marks |
| --- | --- | --- | --- |
| Part A | Q1–Q15 | 15 MCQs, 3 per unit | 15 × 1 = 15 |
| Part B | Q16–Q20 | 5 short answers, 1 per unit | 5 × 5 = 25 |
| Part C | Q21–Q25 | 5 either/or essay pairs, 1 pair per unit | 5 × 10 = 50 |
| **Total** | **25 numbered questions** | | **90** |

The answer key contains:

- MCQ correct option, correct option text, and explanation.
- Short-answer key points plus a marking rubric.
- Detailed outlines and rubrics for **both** `(a)` and `(b)` essays in every pair.

Every question also carries:

- `difficulty` on the paper (`Easy`, `Balanced`, or `Hard`) to steer the Bloom profile.
- `bloom_level` (`K1`–`K4`) and `course_outcome` (`CO1`–`CO5`) matching the question's unit.

Question numbering is assigned deterministically by the backend. The AI never supplies global question numbers. Teachers can edit a question, its options, Bloom level, and answer key inline before downloading.

---

## Architecture

```
frontend/  Next.js 16 App Router + TypeScript + Tailwind CSS 4 + Lucide
backend/   FastAPI + SQLAlchemy async + asyncpg + PyMuPDF + ReportLab + python-docx
           LangChain + OpenRouter for generation
           PostgreSQL for uploaded documents, units, papers, questions, answers
```

- `backend/main.py` — API routes, CORS, lifecycle, PDF/Word downloads, question edits.
- `backend/generation_service.py` — unit-by-unit orchestration, progress, assembly, persistence, regeneration, inline edits.
- `backend/ai_generator.py` — OpenRouter/LangChain structured generation, retries, fallback models, difficulty/Bloom guidance, deterministic mock mode.
- `backend/unit_splitter.py` — UNIT/MODULE/CHAPTER heading detection with AI chunk-classification fallback.
- `backend/pdf_service.py` — PyMuPDF extraction and ReportLab question-paper/answer-key renderers with CO/K tags.
- `backend/docx_service.py` — editable Word question-paper export via `python-docx`.
- `frontend/src/lib/api.ts` — every frontend API call in one place, using `NEXT_PUBLIC_API_URL`.
- `frontend/src/components/QuestionEditDialog.tsx` — inline editor for question text, options, Bloom level, and answer key.

---

## Prerequisites

- **Node.js 20+** and npm.
- **Python 3.12–3.14** (3.14 is tested; use a 64-bit CPython build). Python 3.15 may lack a prebuilt `zstandard` wheel required by the LangChain stack, so prefer 3.13 or 3.14 if available.
- **PostgreSQL 14+** running locally, or Docker.
- Optional: a free **OpenRouter API key** from <https://openrouter.ai/keys>.

> Docker is optional. The app connects to any PostgreSQL instance through `DATABASE_URL`.

---

## 1. Create the database

### Option A — Docker Compose (recommended)

```bash
docker compose up -d postgres
```

This starts PostgreSQL on port `5432` with:

- user: `qp_user`
- password: `qp_pass`
- database: `question_paper_db`

### Option B — Existing local PostgreSQL

Run this **one-line shell command** and enter your PostgreSQL superuser password when prompted. It creates the role and database without storing the superuser password anywhere:

```bash
psql -U postgres -c "CREATE USER qp_user WITH PASSWORD 'qp_pass';" -c "CREATE DATABASE question_paper_db OWNER qp_user;"
```

If the role already exists, skip the first `-c` part.

Equivalent SQL, if you prefer to run it inside `psql`:

```sql
CREATE USER qp_user WITH PASSWORD 'qp_pass';
CREATE DATABASE question_paper_db OWNER qp_user;
```

The resulting connection string is:

```text
postgresql+asyncpg://qp_user:qp_pass@localhost:5432/question_paper_db
```

---

## 2. Run the backend

```bash
cd backend
python -m venv .venv
```

If your default `python` is 3.15, create the environment with an explicit version:

```powershell
py -3.14 -m venv .venv
# or, with uv installed:
uv venv --python 3.14 .venv
```

Activate the environment:

```powershell
# Windows PowerShell
.venv\Scripts\Activate.ps1
```

```bash
# macOS / Linux
source .venv/bin/activate
```

Install dependencies and create your local env file:

```bash
pip install -r requirements.txt
copy .env.example .env        # Windows
# cp .env.example .env        # macOS / Linux
```

Edit `backend/.env`:

```dotenv
DATABASE_URL=postgresql+asyncpg://qp_user:qp_pass@localhost:5432/question_paper_db

# Use "mock" for offline/demo generation with no API key.
# Use "openrouter" for real AI generation.
AI_MODE=openrouter
OPENROUTER_API_KEY=your_openrouter_api_key_here
OPENROUTER_MODEL=google/gemma-4-31b-it:free
OPENROUTER_FALLBACK_MODELS=baidu/ernie-5.5-flash-preview:free
```

Start the API:

```bash
uvicorn main:app --reload --port 8000
```

Useful URLs:

- API docs: <http://localhost:8000/docs>
- Health: <http://localhost:8000/api/health>

### Offline / mock mode

Set `AI_MODE=mock` to generate a deterministic, schema-valid 90-mark paper with no network calls. This is the recommended way to try the app before adding a key.

### Real OpenRouter mode

1. Create a free key at <https://openrouter.ai/keys>.
2. Set `OPENROUTER_API_KEY` in `backend/.env`.
3. Keep `AI_MODE=openrouter`.
4. Restart the backend.

Free model IDs change over time. If the configured model is unavailable, update `OPENROUTER_MODEL` from <https://openrouter.ai/models>. The backend retries with `OPENROUTER_FALLBACK_MODELS` and falls back from JSON mode to plain Pydantic parsing when a free model does not enforce structured output.

---

## 3. Run the frontend

```bash
cd frontend
npm install
copy .env.example .env.local   # Windows
# cp .env.example .env.local   # macOS / Linux
npm run dev
```

`frontend/.env.example`:

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:8000
```

Open <http://localhost:3000>.

---

## 4. Generate a paper

1. Upload a **selectable-text PDF** containing Unit 1 through Unit 5.
2. Confirm subject, course code, date, duration, difficulty, institution, and exam title.
3. Start generation and watch the Unit 1–5 progress indicator.
4. When ready, switch between **Question Paper** and **Answer Key** tabs. Each question shows its `[CO1 | K2]` tag.
5. Use **Edit** to change a question, its options, Bloom level, or answer key, or **Regenerate** to replace it with AI.
6. Download the outputs:
   - Question Paper PDF
   - Editable Question Paper Word (`.docx`)
   - Answer Key PDF

A ready-to-use sample syllabus is included:

```bash
cd backend
python sample_data/generate_sample.py
```

Then upload `backend/sample_data/sample_syllabus.pdf`.

### Upload requirements

- PDF with selectable text. Scanned image-only PDFs are rejected with a clear message; OCR is not included.
- Unit headings should resemble `UNIT 1`, `MODULE 1`, `CHAPTER 1`, etc.
- If headings are unusual, the backend can classify text chunks with the configured AI model (requires a real key).
- Maximum upload size: 25 MB. Maximum pages: 300.

---

## API overview

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Database / AI configuration health |
| `POST` | `/api/upload` | Upload and segment a syllabus PDF |
| `POST` | `/api/papers` | Queue generation from a document |
| `GET` | `/api/papers` | Recent papers |
| `GET` | `/api/papers/{id}` | Paper detail with all questions |
| `GET` | `/api/papers/{id}/status` | Lightweight progress polling |
| `GET` | `/api/papers/{id}/answer-key` | Answer key JSON |
| `POST` | `/api/papers/{id}/retry` | Retry a failed generation |
| `POST` | `/api/papers/{id}/questions/{number}/regenerate` | Regenerate one question |
| `PATCH` | `/api/papers/{id}/questions/{number}` | Edit a question, options, Bloom level, or answer key |
| `GET` | `/api/export/{id}/questions` | Download question-paper PDF |
| `GET` | `/api/export/{id}/questions.docx` | Download editable question-paper Word document |
| `GET` | `/api/export/{id}/answers` | Download answer-key PDF |
| `DELETE` | `/api/papers/{id}` | Delete a paper and its PDFs |

The upload endpoint is also available as `/api/documents`, and the PDF endpoints as `/api/papers/{id}/question-paper.pdf` and `/api/papers/{id}/answer-key.pdf` for compatibility.

For essay regeneration, send the variant:

```json
{ "variant": "a" }
```

---

## Configuration reference

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql+asyncpg://qp_user:qp_pass@localhost:5432/question_paper_db` | Async SQLAlchemy URL |
| `AI_MODE` | `openrouter` | `openrouter` or `mock` |
| `OPENROUTER_API_KEY` | placeholder | Required for real generation |
| `OPENROUTER_MODEL` | `google/gemma-4-31b-it:free` | Primary free model |
| `OPENROUTER_FALLBACK_MODELS` | `baidu/ernie-5.5-flash-preview:free` | Comma-separated |
| `AI_MAX_RETRIES` | `3` | Includes fallback attempts |
| `AI_TIMEOUT_SECONDS` | `240` | Per request |
| `AI_MAX_UNIT_CHARS` | `24000` | Context window trimming |
| `AI_STRUCTURED_OUTPUT_METHOD` | `json_mode` | `json_mode`, `json_schema`, `function_calling`, `parser` |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated |
| `MAX_UPLOAD_MB` | `25` | Upload limit |
| `STORAGE_DIR` | `./storage` | Uploads and generated PDFs/DOCX (resolved relative to `backend/`; also accepts `STORAGE_ROOT`) |
| `DATABASE_SCHEMA` | *(empty)* | Optional PostgreSQL schema (`search_path`) for isolating test runs |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Frontend → backend URL |

---

## Testing

Backend tests run in deterministic `AI_MODE=mock` and exercise schema validation, difficulty/Bloom/CO tagging, the Q1–Q25 pattern, PDF rendering, Word export, upload, generation, preview, inline editing, regeneration, and all downloads.

By default, `pytest` isolates database writes into the `pytest_test` PostgreSQL schema (and stores test files under `backend/test_artifacts/storage`) so development records in `public` and `backend/storage/` are never polluted. You can also point `TEST_DATABASE_URL` at a separate disposable database:

```bash
cd backend
pip install -r requirements-dev.txt

# Optional: point at a separate disposable test database
# PowerShell
$env:TEST_DATABASE_URL="postgresql+asyncpg://qp_user:qp_pass@localhost:5432/question_paper_test_db"
# macOS / Linux
export TEST_DATABASE_URL="postgresql+asyncpg://qp_user:qp_pass@localhost:5432/question_paper_test_db"

pytest -q
```

Frontend checks:

```bash
cd frontend
npm run lint
npm run build
```

---

## CORS Configuration & Authentication Testing

The development frontend and backend use credentialed cross-origin requests.
FastAPI allows exactly these development origins:

- `http://localhost:3000`
- `http://127.0.0.1:3000`

`backend/main.py` registers one `CORSMiddleware` instance with the configured
`CORS_ORIGINS` list, `allow_credentials=True`, all methods, and all request
headers. Wildcard origins are not used with credentials. The default and
`backend/.env.example` values include both development origins; deployments
should set `CORS_ORIGINS` to an explicit comma-separated allowlist.

The frontend API client in `frontend/src/lib/api.ts` uses the configured
`NEXT_PUBLIC_API_URL` and applies `credentials: "include"` to authentication and
all other API requests. The local session cookie is `HttpOnly`, `Secure=false`
for HTTP localhost development, and `SameSite=Lax`; production deployments
should use HTTPS and set the secure cookie configuration appropriately.

Automatic CORS regression coverage is split across:

- `backend/tests/test_cors.py`: localhost and loopback preflight success,
  credential and origin headers, rejected unrelated origins, unauthenticated
  `/api/auth/me`, and registration preflight/validation.
- `frontend/src/lib/api.test.ts`: configured backend URL, credentials on login,
  `/api/auth/me`, and logout, API error propagation, and backend-unavailable
  messaging.

Run the backend suite from `backend` with:

```powershell
$env:TEST_DATABASE_URL="postgresql+asyncpg://qp_user@localhost:55433/question_paper_db"
.venv\Scripts\python.exe -m pytest -v
```

Run frontend authentication tests, lint, and the production build from
`frontend` with:

```powershell
npm test
npm run lint
npm run build
```

The CORS tests use FastAPI's `TestClient` and the existing isolated test
database; they do not call OpenRouter or require a running production server.

---

## Project structure

```
.
├── docker-compose.yml
├── backend/
│   ├── main.py
│   ├── config.py
│   ├── database.py
│   ├── models.py
│   ├── schemas.py
│   ├── ai_generator.py
│   ├── unit_splitter.py
│   ├── generation_service.py
│   ├── pdf_service.py
│   ├── sample_data/
│   │   └── generate_sample.py
│   ├── storage/
│   │   ├── uploads/
│   │   └── generated/
│   └── tests/
└── frontend/
    ├── src/app/
    ├── src/components/
    └── src/lib/
```

---

## Limitations

- AI-generated academic content is a **draft**. Always review questions, answers, and marking schemes before use.
- Scanned/image-only PDFs are not supported because OCR is intentionally excluded.
- There is no authentication or multi-user isolation; this is a single-teacher local workflow.
- Free OpenRouter models can be rate-limited or unavailable. The app retries and falls back, but a paid/stable model is more reliable for production use.
- PDFs are generated with ReportLab; the visual layout is formal but intentionally simple.

---

## Teacher Authentication & Flexible Exam Pattern

The current teacher workspace supersedes the earlier single-user workflow described
above. Teachers sign in with an email address and password, receive an opaque
server-side session in the `examforge_session` HttpOnly cookie, and are redirected
to the protected dashboard. Passwords are hashed with `hashlib.scrypt`; session
tokens are stored only as SHA-256 hashes. Logout, password changes, session
listing/revocation, profile settings, and protected workspace routes are supported.
There are no institution or super-admin roles. The current local workflow supports
teacher account registration so a new installation can be bootstrapped without an
admin account.

Every document, question paper, saved pattern, answer key, and download is filtered
by the authenticated teacher on the backend. The first registered teacher may claim
legacy pre-authentication rows whose ownership is still `NULL`; later teachers
cannot access those rows.

### Flexible pattern

After syllabus extraction, each selected unit has independent counts for:

- MCQs, worth 1 mark each;
- 5-mark questions; and
- 10-mark Either/Or pairs.

Either/Or alternatives are stored as variants `a` and `b`, share one numbered
question, and contribute only one 10-mark slot to the total. Numbering is generated
from the configured distribution rather than a permanent Q1–Q25 layout. The
frontend displays totals for numbered questions, each part, and maximum marks;
backend schemas validate selected units, duplicate unit rows, non-empty patterns,
and missing-unit distributions before generation. Duration and difficulty are
stored with the pattern, and teachers can save, edit, delete, and reuse patterns.

### Database and API changes

Schema creation remains idempotent through the existing SQLAlchemy startup
migrations (there is no Alembic dependency). The additions are `teachers`,
`auth_sessions`, and `question_patterns`, plus nullable `teacher_id`,
`pattern_id`, and `per_unit_pattern` ownership/snapshot columns on existing
records. Existing tables and rows are not dropped.

Authentication endpoints are:

- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`;
- `GET /api/auth/me`, `PATCH /api/auth/profile`;
- `POST /api/auth/password`;
- `GET /api/auth/sessions`, `DELETE /api/auth/sessions/{session_id}`.

Pattern endpoints are `GET/POST /api/patterns`, `PUT/DELETE
/api/patterns/{pattern_id}`. The existing document, paper, question, answer-key,
stream, retry, edit, delete, and download endpoints now apply the same ownership
checks. `GET /api/documents` and `GET /api/syllabus/{document_id}/download` support
the My Syllabus section; papers can be searched, filtered, duplicated, and deleted.

### Four exports

Ready papers provide:

1. `GET /api/export/{paper_id}/questions` — Question Paper PDF;
2. `GET /api/export/{paper_id}/questions.docx` — editable Question Paper Word;
3. `GET /api/export/{paper_id}/answers` — Answer Key PDF; and
4. `GET /api/export/{paper_id}/answers.docx` — editable Answer Key Word.

The Answer Key Word file is generated from the stored answer-key rows without
another AI request. It includes examination metadata and logo where available,
Part A MCQ answer/explanation tables, Part B model answers with key points and
rubrics, and Part C's two separately labelled Either/Or alternatives with their
own key points and marking schemes. The document uses editable text/tables and a
page-number footer where supported.
