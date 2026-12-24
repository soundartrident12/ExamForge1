export type PaperStatus = "queued" | "processing" | "ready" | "failed";
export type UnitStatus = "pending" | "generating" | "done" | "failed";
export type QuestionKind = "mcq" | "short" | "essay";
export type PaperPart = "A" | "B" | "C";
export type Difficulty = "Easy" | "Balanced" | "Hard";
export type BloomLevel = "K1" | "K2" | "K3" | "K4";
export type CourseOutcome = "CO1" | "CO2" | "CO3" | "CO4" | "CO5";

export interface UnitSummary {
  unit_number: number;
  title: string | null;
  char_count: number;
  page_start: number;
  page_end: number;
  topics: { title: string; subtopics: string[] }[];
}

export interface UnitProgress {
  unit: number;
  title: string | null;
  status: UnitStatus;
  error: string | null;
}

export interface PaperProgress {
  stage: string;
  percent: number;
  message: string | null;
  units: UnitProgress[];
}

export type ExtractionStatus = "processing" | "ready" | "failed";

export interface DocumentResponse {
  document_id: string;
  original_filename: string;
  page_count: number;
  subject_name: string | null;
  course_code: string | null;
  exam_date: string | null;
  duration: string | null;
  max_marks: number;
  difficulty: Difficulty;
  institution_name: string | null;
  exam_title: string | null;
  logo_data: string | null;
  segmentation_method: string;
  warnings: string[];
  units: UnitSummary[];
  created_at: string;
  extraction_status: ExtractionStatus;
  extraction_error: string | null;
  file_available: boolean;
  unit_count: number;
  topic_count: number;
  subtopic_count: number;
}

export interface SyllabusDependency {
  key: string;
  label: string;
  count: number;
}

export interface DocumentTopicUpdate {
  title: string;
  subtopics: string[];
}

export interface DocumentUnitUpdate {
  unit_number: number;
  title?: string;
  topics?: DocumentTopicUpdate[];
}

export interface DocumentUpdateRequest {
  subject_name?: string;
  course_code?: string | null;
  units?: DocumentUnitUpdate[];
}

export interface Question {
  id: string;
  question_number: number;
  part: PaperPart;
  unit_number: number;
  kind: QuestionKind;
  variant: string;
  marks: number;
  text: string;
  options: string[] | null;
  bloom_level: BloomLevel;
  course_outcome: CourseOutcome;
  position: number;
}

export interface Answer {
  correct_option: string | null;
  correct_text: string | null;
  explanation: string | null;
  key_points: string[];
  rubric: string[];
  answer_text: string | null;
}

export interface QuestionWithAnswer {
  question: Question;
  answer: Answer;
}

export interface PaperDetail {
  id: string;
  document_id: string;
  subject_name: string;
  course_code: string | null;
  exam_date: string | null;
  duration: string;
  max_marks: number;
  difficulty: Difficulty;
  institution_name: string;
  exam_title: string;
  logo_data: string | null;
  status: PaperStatus;
  progress: PaperProgress;
  error_message: string | null;
  model_name: string | null;
  questions: Question[];
  created_at: string;
  completed_at: string | null;
  selected_units: number[];
  selected_topics: Record<string, string[]>;
  per_unit_pattern: UnitPatternCounts[];
}

export interface PaperStatusResponse {
  id: string;
  status: PaperStatus;
  progress: PaperProgress;
  error_message: string | null;
}

export interface PaperSummary {
  id: string;
  subject_name: string;
  course_code: string | null;
  exam_title: string;
  status: PaperStatus;
  progress: PaperProgress;
  difficulty: Difficulty;
  max_marks: number;
  created_at: string;
  completed_at: string | null;
}

export interface UnitPatternCounts {
  unit_number: number;
  mcq_count: number;
  short_count: number;
  essay_pair_count: number;
}

export interface PatternDefinition {
  name?: string | null;
  duration?: string | null;
  difficulty?: Difficulty | null;
  per_unit: UnitPatternCounts[];
}

export interface SavedPattern {
  id: string;
  name: string;
  duration: string;
  difficulty: Difficulty;
  per_unit: UnitPatternCounts[];
  max_marks: number;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface PatternInput {
  name: string;
  duration?: string | null;
  difficulty?: Difficulty | null;
  per_unit: UnitPatternCounts[];
  is_default?: boolean;
}

export interface Teacher {
  id: string;
  email: string;
  full_name: string | null;
  default_institution_name: string | null;
  default_exam_title: string | null;
  default_duration: string;
  default_difficulty: Difficulty;
  created_at: string;
  last_login_at: string | null;
}

export interface AuthResponse {
  teacher: Teacher;
}

export interface TeacherUpdate {
  full_name?: string | null;
  email?: string;
  default_institution_name?: string | null;
  default_exam_title?: string | null;
  default_duration?: string;
  default_difficulty?: Difficulty;
}

export interface AuthSession {
  id: string;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  user_agent: string | null;
  ip_address: string | null;
  current: boolean;
}

export interface AnswerKeyEntry {
  question: Question;
  answer: Answer;
}

export interface AnswerKeyResponse {
  paper_id: string;
  subject_name: string;
  course_code: string | null;
  institution_name: string;
  exam_title: string;
  max_marks: number;
  logo_data: string | null;
  selected_units: number[];
  selected_topics: Record<string, string[]>;
  entries: AnswerKeyEntry[];
}

export interface PaperCreatedResponse {
  paper_id: string;
  status: string;
  message: string;
}

export interface RegenerateResponse {
  question: Question;
  answer: Answer;
  message: string;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  database: boolean;
  openrouter_configured: boolean;
  groq_configured: boolean;
  provider_configured: boolean;
  ai_mode: "openrouter" | "mock";
  model: string;
  version: string;
}

export interface UploadMetadata {
  subject_name: string;
  course_code?: string;
  exam_date?: string;
  duration?: string;
  difficulty?: Difficulty;
  institution_name?: string;
  exam_title?: string;
  logo?: File;
}

export interface CreatePaperMetadata {
  document_id: string;
  subject_name?: string;
  course_code?: string;
  exam_date?: string;
  duration?: string;
  difficulty?: Difficulty;
  institution_name?: string;
  exam_title?: string;
  logo_data?: string;
  selected_units?: number[];
  selected_topics?: Record<string, string[]>;
  pattern?: PatternDefinition;
  pattern_id?: string;
}

export interface AnswerUpdate {
  correct_option?: "A" | "B" | "C" | "D";
  explanation?: string;
  key_points?: string[];
  rubric?: string[];
  answer_text?: string;
}

export interface QuestionUpdate {
  variant?: "a" | "b";
  text?: string;
  options?: string[];
  bloom_level?: BloomLevel;
  course_outcome?: CourseOutcome;
  answer?: AnswerUpdate;
}

// ---------------------------------------------------------------------------
// STUDY module
// ---------------------------------------------------------------------------

export type StudyPriority = "High" | "Medium" | "Low";
export type StudyTaskStatus = "pending" | "completed" | "skipped";
export type StudyPlanStatus = "active" | "completed" | "archived";
export type StudyKind = "study" | "practice" | "revision";

export interface StudyScope {
  selected_units: number[];
  selected_topics: Record<string, string[]>;
  selected_subtopics: Record<string, string[]>;
}

export interface StudyPlanTask {
  id: string;
  unit_number: number;
  unit_title: string | null;
  topic_title: string;
  subtopic_title: string | null;
  scheduled_date: string;
  target_minutes: number;
  priority: StudyPriority;
  kind: StudyKind;
  status: StudyTaskStatus;
  explanation: string | null;
  notes: string | null;
  position: number;
  start_minute?: number | null;
  started_at?: string | null;
}

export interface StudyPlanSummary {
  id: string;
  document_id: string;
  title: string;
  start_date: string;
  end_date: string;
  available_hours: number;
  daily_hours: number;
  status: StudyPlanStatus;
  summary: {
    preferred_start?: string;
    break_minutes?: number;
    daily_minutes?: number;
    disclaimer?: string;
    available_minutes?: number;
    study_minutes?: number;
    practice_minutes?: number;
    revision_minutes?: number;
    unit_priorities?: {
      unit_number: number;
      unit_title: string;
      priority: StudyPriority;
      reason: string;
    }[];
  };
  task_count: number;
  completed_count: number;
  planned_minutes: number;
  completed_minutes: number;
  created_at: string;
  updated_at: string;
}

export interface StudyPlan extends StudyPlanSummary {
  tasks: StudyPlanTask[];
}

export interface StudyPlanInput {
  document_id: string;
  title: string;
  start_date: string;
  end_date: string;
  daily_hours: number;
  scope: StudyScope;
  preferred_start?: string;
  break_minutes?: number;
}

export type LearningPeriod = "today" | "week" | "month" | "last30" | "all";
export type RecallRating = "Again" | "Hard" | "Good" | "Easy";
export interface LearningTopic {
  unit_number: number;
  topic_title: string;
  subtopic_title: string | null;
}
export interface LearningQuery {
  document_id: string;
  scope: StudyScope;
  timezone: string;
  period: LearningPeriod;
  view: "revision" | "progress";
  practice?: boolean;
}
export interface RecallItem extends LearningTopic {
  due_at: string;
  previous_id?: string;
  status: "Overdue" | "Due Today" | "Weak Topic" | "Upcoming" | "Completed";
  reason: string;
  question: string;
  options?: string[];
  answer: string;
  explanation: string;
}
export interface TopicMastery extends LearningTopic {
  score: number;
  last_quiz: number | null;
  needs_attention: boolean;
}
export interface LearningSnapshot {
  coverage: { completed: number; total: number };
  quiz: { correct: number; graded: number };
  reviews: { completed: number; due: number };
  study_seconds: number;
  activity: { date: string; seconds: number }[];
  mastery: TopicMastery[];
  queue: RecallItem[];
  history: (LearningTopic & { rating: RecallRating; at: string; next_due: string })[];
}

export interface MindMapNode {
  id: string;
  parentId: string | null;
  label: string;
  type: "unit" | "topic" | "subtopic";
  unit_number: number | null;
  topic_title: string | null;
  position: { x: number; y: number };
  collapsed: boolean;
}

export interface MindMap {
  id: string;
  document_id: string;
  title: string;
  nodes: MindMapNode[];
  created_at: string;
  updated_at: string;
}

export type MindMapType = "Radial" | "Tree" | "Hierarchical";
export type MindMapDetailLevel = "Basic" | "Intermediate" | "Advanced";

export interface MindMapInput {
  document_id: string;
  title: string;
  scope: StudyScope;
  map_type?: MindMapType;
  detail_level?: MindMapDetailLevel;
}

export interface TimeAllocationItem {
  id: string;
  unit_number: number;
  unit_title: string | null;
  topic_title: string;
  subtopic_title: string | null;
  minutes: number;
  category: StudyKind;
  priority: StudyPriority;
  rationale: string;
}

export interface TimeAllocation {
  id: string;
  document_id: string;
  title: string;
  total_minutes: number;
  days: number;
  start_date: string;
  allocations: TimeAllocationItem[];
  allocated_minutes: number;
  remaining_minutes: number;
  warnings: string[];
  created_at: string;
  updated_at: string;
}

export interface TimeAllocationInput {
  document_id: string;
  title: string;
  total_hours: number;
  days: number;
  start_date: string;
  scope: StudyScope;
}

export interface ScheduleSession {
  id: string;
  date: string;
  start_time: string;
  end_time: string;
  unit_number: number;
  unit_title: string | null;
  topic_title: string;
  kind: StudyKind;
  completed: boolean;
  notes: string | null;
}

export interface StudySchedule {
  id: string;
  document_id: string;
  plan_id: string | null;
  title: string;
  start_date: string;
  days: number;
  daily_start: string;
  daily_end: string;
  break_minutes: number;
  sessions: ScheduleSession[];
  created_at: string;
  updated_at: string;
}

export interface ScheduleInput {
  document_id: string;
  plan_id?: string | null;
  title: string;
  start_date: string;
  days: number;
  daily_start: string;
  daily_end: string;
  break_minutes: number;
  scope: StudyScope;
}

export interface RevisionItem {
  id: string;
  unit_number: number;
  unit_title: string | null;
  topic_title: string;
  subtopic_title: string | null;
  revision_date: string;
  kind: "review" | "practice" | "recall";
  completed: boolean;
  notes: string | null;
}

export interface RevisionPlan {
  id: string;
  document_id: string;
  title: string;
  start_date: string;
  end_date: string;
  items: RevisionItem[];
  completed_count: number;
  total_count: number;
  created_at: string;
  updated_at: string;
}

export interface RevisionInput {
  document_id: string;
  title: string;
  start_date: string;
  end_date: string;
  scope: StudyScope;
}

export interface NoteSection {
  heading: string;
  points: string[];
  origin: "source" | "generated";
}

export interface StudyNote {
  id: string;
  document_id: string;
  title: string;
  unit_number: number;
  unit_title: string | null;
  topic_title: string | null;
  sections: NoteSection[];
  source_excerpt: string;
  generation_source: string;
  created_at: string;
  updated_at: string;
}

export interface NoteInput {
  document_id: string;
  scope?: StudyScope;
  unit_number?: number;
  topic_title?: string | null;
  title?: string | null;
}

export type FlashcardDifficulty = "Easy" | "Medium" | "Hard" | "Mixed";
export type FlashcardCardType = "Definitions" | "Concepts" | "Important Questions" | "Examples" | "Mixed";
export type FlashcardRating = "Again" | "Hard" | "Good" | "Easy";

export interface FlashcardGenerateRequest {
  document_id: string;
  title: string;
  scope: StudyScope;
  card_count: number;
  difficulty?: FlashcardDifficulty;
  card_type?: FlashcardCardType;
}

export interface Flashcard {
  id: string;
  front: string;
  back: string;
  source: string;
  origin: "source" | "generated";
  known: boolean;
  last_reviewed_at: string | null;
  // Spaced repetition fields (SM-2 algorithm)
  ease_factor: number;
  interval: number;
  due_date: string | null;
  reviews_count: number;
  lapses: number;
  bookmarked: boolean;
}

export interface FlashcardReviewRequest {
  rating: FlashcardRating;
}

export interface FlashcardDeck {
  id: string;
  document_id: string;
  title: string;
  cards: Flashcard[];
  known_count: number;
  total_count: number;
  generation_source: string;
  created_at: string;
  updated_at: string;
  // Learning progress
  due_count: number;
  overdue_count: number;
  learned_count: number;
  learning_count: number;
  review_accuracy: number;
  next_review_date: string | null;
}

export type QuizQuestionType = "Multiple Choice Questions" | "True or False" | "Fill in the Blanks" | "Mixed";
export type QuizDifficulty = "Easy" | "Medium" | "Hard" | "Mixed";
export type QuizMode = "Practice Mode" | "Exam Mode";
export type QuizTimer = "No Timer" | "5 Minutes" | "10 Minutes" | "15 Minutes" | "30 Minutes";

export interface QuizQuestion {
  id: string;
  text: string;
  options: string[];
  correct_option: "A" | "B" | "C" | "D";
  explanation: string;
  unit_number: number;
  topic_title: string | null;
  question_type?: "Multiple Choice Questions" | "True or False" | "Fill in the Blanks";
}

export interface PracticeQuiz {
  id: string;
  document_id: string;
  title: string;
  questions: QuizQuestion[];
  generation_source: string;
  quiz_mode: string;
  timer_seconds: number | null;
  created_at: string;
}

export interface QuizResultItem {
  question_id: string;
  selected: string | null;
  correct_option: string;
  is_correct: boolean;
  explanation: string;
}

export interface QuizAttempt {
  id: string;
  quiz_id: string;
  score: number;
  total: number;
  percentage: number;
  answers: Record<string, string>;
  results: QuizResultItem[];
  submitted_at: string;
  time_taken_seconds: number | null;
  marked_for_review: string[];
}

export interface StudyProgress {
  syllabus_count: number;
  unit_count: number;
  topic_count: number;
  plan_count: number;
  active_plan_count: number;
  completed_plans: number;
  planned_minutes: number;
  completed_minutes: number;
  pending_tasks: number;
  completed_tasks: number;
  revision_total: number;
  revision_completed: number;
  flashcard_total: number;
  flashcard_known: number;
  quiz_attempts: number;
  quiz_average: number;
  notes_count: number;
  mind_map_count: number;
  schedule_count: number;
  today_tasks: StudyPlanTask[];
  weekly_minutes: Record<string, number>;
}

export interface StudyDashboard {
  progress: StudyProgress;
  recent_plans: StudyPlanSummary[];
  recent_notes: StudyNote[];
  recent_decks: FlashcardDeck[];
  recent_quizzes: PracticeQuiz[];
  upcoming_tasks: StudyPlanTask[];
  active_plan: StudyPlanSummary | null;
  today_tasks: StudyPlanTask[];
}

// ---------------------------------------------------------------------------
// AI study workspace
// ---------------------------------------------------------------------------

export interface OutlineSubtopic {
  id: string;
  title: string;
  page_start: number;
  page_end: number;
  page_match: "exact" | "approximate";
}

export interface OutlineTopic {
  id: string;
  title: string;
  page_start: number;
  page_end: number;
  page_match: "exact" | "approximate";
  subtopics: OutlineSubtopic[];
}

export interface OutlineUnit {
  id: string;
  unit_number: number;
  title: string;
  page_start: number;
  page_end: number;
  topics: OutlineTopic[];
}

export interface DocumentOutline {
  document_id: string;
  page_count: number;
  units: OutlineUnit[];
}

export interface TutorCitation {
  unit_number: number;
  unit_title: string | null;
  topic_title: string | null;
  page_start: number | null;
  page_end: number | null;
}

export interface TutorMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: TutorCitation[];
  source: "ai" | "syllabus";
  created_at: string;
}

export interface TutorThread {
  id: string;
  document_id: string;
  title: string;
  message_count: number;
  scope: StudyScope;
  messages: TutorMessage[];
  created_at: string;
  updated_at: string;
}

export interface TutorThreadSummary {
  id: string;
  document_id: string;
  title: string;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export interface TutorThreadPage {
  items: TutorThreadSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface AudioSegment {
  heading: string;
  script: string;
  estimated_seconds: number;
}

export interface AudioLessonSummary {
  id: string;
  document_id: string;
  title: string;
  segment_count: number;
  total_seconds: number;
  source: "ai" | "syllabus";
  created_at: string;
}

export interface AudioLesson extends AudioLessonSummary {
  scope: StudyScope;
  segments: AudioSegment[];
}

export interface AudioLessonPage {
  items: AudioLessonSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface PresentationSlide {
  title: string;
  bullets: string[];
  speaker_notes: string;
}

export interface PresentationSummary {
  id: string;
  document_id: string;
  title: string;
  slide_count: number;
  source: "ai" | "syllabus";
  created_at: string;
}

export interface PresentationDeck extends PresentationSummary {
  scope: StudyScope;
  slides: PresentationSlide[];
}

export interface PresentationPage {
  items: PresentationSummary[];
  total: number;
  limit: number;
  offset: number;
}

// ---------------------------------------------------------------------------
// VIDEO GENERATION
// ---------------------------------------------------------------------------

export type VideoStatus =
  | "queued"
  | "analyzing"
  | "scripting"
  | "storyboarding"
  | "generating_audio"
  | "rendering_animations"
  | "composing_video"
  | "finalizing"
  | "ready"
  | "failed";

export type VideoDuration = 120 | 300 | 600; // 2, 5, 10 minutes
export type VideoLanguage = "English" | "Tamil";
export type VideoVoice = "Male" | "Female";
export type VideoAnimationStyle =
  | "Animated Classroom"
  | "Whiteboard Animation"
  | "Animated Diagrams";

export interface VideoGenerationRequest {
  document_id: string;
  scope: StudyScope;
  title?: string | null;
  duration_seconds: VideoDuration;
  language: VideoLanguage;
  voice_gender: VideoVoice;
  animation_style: VideoAnimationStyle;
}

export interface VideoGenerationJob {
  job_id: string;
  document_id: string;
  title: string;
  status: VideoStatus;
  progress: number;
  current_stage: string;
  error_message: string | null;
  video_path: string | null;
  video_duration: number | null;
  video_file_size: number | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface VideoPreview {
  job_id: string;
  title: string;
  topic: string;
  duration_seconds: number;
  video_url: string;
  thumbnail_url: string | null;
  created_at: string;
}
