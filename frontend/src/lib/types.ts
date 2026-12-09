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
  created_at: string;
  completed_at: string | null;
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
  selected_units?: number[];
  selected_topics?: Record<string, string[]>;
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
