# ExamForge Changelog

All notable changes to this project will be documented in this file.

## [Unreleased] - 2026-12-15

### Added
- **SyllabusTopicSelector Component** (`src/components/SyllabusTopicSelector.tsx`)
  - Reusable syllabus/unit/topic selection component with dependent dropdowns
  - Searchable unit and topic lists with real-time filtering
  - Support for multiple topic and subtopic selection
  - Learning scope selector (Single Topic, Entire Unit, Multiple Topics, Entire Syllabus, Weak Topics)
  - Loading, empty, and error states
  - Reset dependent selections when parent changes

- **Mind Maps Enhancements**
  - Added `map_type` field (Radial, Tree, Hierarchical) to `MindMapGenerateRequest`
  - Added `detail_level` field (Basic, Intermediate, Advanced) to `MindMapGenerateRequest`
  - AI-powered mind map generation with structured prompts based on map type and detail level
  - Fallback to deterministic generation when AI is unavailable
  - Updated frontend form with new options
  - **Fit to screen** button in MindMapCanvas toolbar
  - **Regenerate** button to re-generate mind map with AI
  - Regeneration state handling in mind-maps page

- **Flashcards Enhancements**
  - Added `difficulty` field (Easy, Medium, Hard, Mixed) to `FlashcardGenerateRequest`
  - Added `card_type` field (Definitions, Concepts, Important Questions, Examples, Mixed) to `FlashcardGenerateRequest`
  - Enhanced AI prompt with difficulty and card type guidance
  - Updated frontend form with new options
  - **Spaced Repetition (SM-2 Algorithm)** - `FlashcardRating` type: Again, Hard, Good, Easy
  - **SM-2 fields on Flashcard**: ease_factor, interval, due_date, reviews_count, lapses, bookmarked
  - **Progress tracking on FlashcardDeckOut**: due_count, overdue_count, learned_count, learning_count, review_accuracy, next_review_date
  - **API**: `reviewFlashcard` accepts `rating` (Again/Hard/Good/Easy) with backward compatibility for legacy `known` boolean
  - **Frontend**: 4 rating buttons with keyboard shortcuts (1/2/3/4), progress dashboard (Due/Overdue/Learning/Learned/Accuracy/Next review), bookmark feature, SM-2 stats display

- **Practice Quiz Enhancements**
  - Added `question_type` field (Multiple Choice Questions, True or False, Fill in the Blanks, Mixed) to `QuizGenerateRequest`
  - Added `difficulty` field (Easy, Medium, Hard, Mixed) to `QuizGenerateRequest`
  - Added `quiz_mode` field (Practice Mode, Exam Mode) to `QuizGenerateRequest`
  - Added `timer` field (No Timer, 5/10/15/30 Minutes) to `QuizGenerateRequest`
  - Enhanced AI prompt with question type, difficulty, and quiz mode guidance
  - Updated frontend form with new options
  - **Quiz Modes**: Practice Mode (immediate feedback, explanations) vs Exam Mode (timer, hide answers, auto-submit, mark for review)
  - **Timer Support**: 5/10/15/30 minutes with auto-submit on expiry
  - **Mark for Review**: Flag questions during exam mode
  - **Quiz Result Dashboard**: Score, percentage, time taken, topic-wise performance, strong/weak topics
  - **Question Palette**: Navigation grid showing answered/unanswered/marked-for-review status
  - **Connected Actions**: Retry quiz, retry incorrect, generate flashcards from mistakes, generate mind map for weak topics

- **Backend Schema Updates** (`backend/study_schemas.py`)
  - New Literal types: `MindMapType`, `MindMapDetailLevel`, `FlashcardDifficulty`, `FlashcardCardType`, `QuizQuestionType`, `QuizDifficulty`, `QuizMode`, `QuizTimer`
  - Updated `MindMapGenerateRequest`, `FlashcardGenerateRequest`, `QuizGenerateRequest` with new fields
  - **QuizAttemptCreateRequest** now accepts `time_taken_seconds` and `marked_for_review`
  - **QuizAttemptOut** includes `time_taken_seconds` and `marked_for_review`
  - **PracticeQuizOut** includes `quiz_mode` and `timer_seconds`

- **Backend AI Integration** (`backend/study_service.py`)
  - Added `MindMapAIDraft`, `FlashcardEnhancedAIDraft`, `QuizEnhancedAIDraft` models
  - Implemented `_convert_ai_mindmap_to_nodes()` for AI mind map conversion
  - Enhanced `create_mind_map()`, `create_flashcards()`, `create_quiz()` with AI generation

- **Database Migration** (`backend/database.py`)
  - Added `quiz_mode` and `timer_seconds` columns to `practice_quizzes` table
  - Added `time_taken_seconds` and `marked_for_review` columns to `quiz_attempts` table
  - Lightweight ALTER TABLE statements for forward-compatible migration

- **Frontend Type Definitions** (`frontend/src/lib/types.ts`)
  - Added new type exports for all new Literal types
  - Updated `MindMapInput`, `FlashcardGenerateRequest`, `QuizGenerateRequest` interfaces

- **Frontend API Updates** (`frontend/src/lib/api.ts`)
  - Updated `generateMindMap()`, `generateFlashcards()`, `generateQuiz()` with new parameters

- **Shared Topic Selection (Phase 6)**
  - **StudySelectionContext** (`src/context/StudySelectionContext.tsx`): React Context for shared selection state with:
    - Shared scope (units, topics, subtopics) across pages
    - Document selection with automatic outline loading
    - localStorage persistence per document per user
    - Unit/topic/subtopic selection with dependent dropdowns
    - Validation against available syllabus data
  - **StudyDocumentsProvider** (`src/components/StudyUi.tsx`): Document list context with caching
  - **StudySelectionProvider** (`src/context/StudySelectionContext.tsx`): Selection state context
  - **SyllabusTopicSelector** (`src/components/SyllabusTopicSelector.tsx`): Reusable component with:
    - Syllabus → Unit → Topic → Subtopic dependent dropdowns
    - Searchable unit/topic lists
    - Multiple topic/subtopic selection
    - Learning scope selector (Single Topic, Entire Unit, Multiple Topics, Entire Syllabus, Weak Topics)
    - Loading/empty/error states
  - **StudyLayout** (`src/app/(app)/study/layout.tsx`): Wraps study pages with providers
  - Integrated into: AI Notes, Mind Maps, Flashcards, Practice Quiz pages
  - Selections sync across pages and persist across refreshes

### Changed
- **Mind Maps Page** (`frontend/src/app/(app)/study/mind-maps/page.tsx`)
  - Replaced `StudyDocumentSelect` + `UnitScopePicker` with `SyllabusTopicSelector`
  - Added map type and detail level selectors
  - Added regenerate functionality with loading state

- **MindMapCanvas Component** (`src/components/MindMapCanvas.tsx`)
  - Added "Fit to screen" button (Maximize icon)
  - Added "Regenerate" button (RotateCcw icon) with loading state
  - Added `onRegenerate` and `regenerating` props
  - Added `containerRef` for fit-to-screen calculation
  - Added `fitToScreen()` function to calculate optimal zoom

- **Flashcards Page** (`frontend/src/app/(app)/study/flashcards/page.tsx`)
  - Replaced `StudyDocumentSelect` + `UnitScopePicker` with `SyllabusTopicSelector`
  - Added difficulty and card type selectors
  - Added **spaced repetition UI** with 4 rating buttons (Again/Hard/Good/Easy) and keyboard shortcuts (1/2/3/4)
  - Added **progress dashboard** with 6 stat cards (Due, Overdue, Learning, Learned, Accuracy %, Next review)
  - Added **bookmark feature** (Star icon)
  - Added **SM-2 stats display** (reviews count, interval, ease factor) on card edit panel
  - Keyboard navigation: Space/Enter to flip, Arrows for prev/next, 'b' for bookmark
  - Removed unused `StudyDocumentSelect` import

- **Practice Quiz Page** (`frontend/src/app/(app)/study/quizzes/page.tsx`)
  - Replaced `StudyDocumentSelect` + `UnitScopePicker` with `SyllabusTopicSelector`
  - Added question type, difficulty, quiz mode, and timer selectors
  - **Practice Mode**: Immediate feedback with explanations after each answer
  - **Exam Mode**: Countdown timer, auto-submit on expiry, mark for review, question palette
  - **Quiz Result Dashboard**: Score breakdown, topic-wise performance, strong/weak topics, time taken
  - **Connected Actions**: Retry quiz, retry incorrect only, generate flashcards from mistakes, generate mind map for weak topics
  - Removed unused `StudyDocumentSelect` import

### Fixed
- **ESLint/TypeScript Issues**
  - Fixed `react-hooks/set-state-in-effect` warnings in `SyllabusTopicSelector` by using `setTimeout` for synchronous state updates
  - Fixed unused imports in Mind Maps, Flashcards, and Practice Quiz pages
  - Fixed unescaped entities in JSX (quotes in "Save changes")
  - Fixed TypeScript errors with `OutlineSubtopic` type in subtopic rendering

### Documentation
- Updated `TASKS.md` with completed Phase 1 and Phase 2 tasks
- Created `CHANGELOG.md` with this entry

## Run Commands

### Frontend
```bash
cd frontend
npm install
npm run dev          # Development server
npm run build        # Production build
npm run lint         # ESLint
npm test             # Unit tests
```

### Backend
```bash
cd backend
.venv\Scripts\Activate.ps1  # Windows PowerShell
# source .venv/bin/activate  # macOS/Linux
uvicorn main:app --reload --port 8000

# Run tests
.venv\Scripts\python.exe -m pytest tests/ -v
```

### Database
```bash
docker compose up -d postgres
```