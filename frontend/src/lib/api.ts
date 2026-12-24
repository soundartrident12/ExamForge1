import type {
  AnswerKeyResponse,
  AudioLesson,
  AudioLessonPage,
  AuthResponse,
  AuthSession,
  CreatePaperMetadata,
  DocumentOutline,
  DocumentResponse,
  DocumentUpdateRequest,
  HealthResponse,
  PaperCreatedResponse,
  PaperDetail,
  PaperStatusResponse,
  PaperSummary,
  PatternInput,
  PresentationDeck,
  PresentationPage,
  QuestionUpdate,
  RegenerateResponse,
  SavedPattern,
  SyllabusDependency,
  Teacher,
  TeacherUpdate,
  UploadMetadata,
  Flashcard,
  FlashcardDeck,
  MindMap,
  MindMapInput,
  MindMapNode,
  NoteInput,
  PracticeQuiz,
  QuizAttempt,
  RevisionInput,
  RevisionPlan,
  ScheduleInput,
  ScheduleSession,
  StudyDashboard,
  StudyNote,
  StudyPlan,
  StudyPlanInput,
  StudyPlanSummary,
  StudyProgress,
  StudySchedule,
  StudyScope,
  TimeAllocation,
  TimeAllocationInput,
  TimeAllocationItem,
  LearningQuery,
  LearningSnapshot,
  LearningTopic,
  RecallRating,
  TutorThread,
  TutorThreadPage,
  VideoGenerationJob,
  VideoGenerationRequest,
} from "./types";

const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(
  /\/$/,
  "",
);

export class ApiError extends Error {
  status: number;
  /** Parsed JSON error body, when the backend returned one (e.g. dependency details). */
  payload?: unknown;

  constructor(message: string, status: number, payload?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

export function errorDependencies(error: unknown): SyllabusDependency[] {
  if (!(error instanceof ApiError) || !error.payload || typeof error.payload !== "object") {
    return [];
  }
  const rows = (error.payload as { dependencies?: unknown }).dependencies;
  if (!Array.isArray(rows)) return [];
  return rows
    .filter(
      (row): row is SyllabusDependency =>
        !!row &&
        typeof row === "object" &&
        typeof (row as SyllabusDependency).key === "string" &&
        typeof (row as SyllabusDependency).label === "string" &&
        typeof (row as SyllabusDependency).count === "number",
    )
    .map((row) => ({ key: row.key, label: row.label, count: row.count }));
}

interface ApiFetchOptions {
  /**
   * Statuses the caller handles as normal control flow. The request still
   * throws an ApiError, but the failure is not logged as a development error.
   */
  expectedStatuses?: readonly number[];
}

const GENERIC_ERROR_DETAILS = new Set([
  "Not Found",
  "Unauthorized",
  "Forbidden",
  "Internal Server Error",
  "Unprocessable Entity",
]);

function describeApiFailure(status: number, detail: string | null): string {
  if (detail && !GENERIC_ERROR_DETAILS.has(detail)) {
    return detail;
  }
  switch (status) {
    case 401:
      return "Authentication required. Please sign in again.";
    case 403:
      return "Access denied. This item belongs to another teacher or your session lacks permission.";
    case 404:
      return "The requested item or endpoint was not found (404). It may have been deleted, or the backend server may be running an older version. Restart the API server if this continues.";
    case 422:
      return "The request data was invalid (422). Check the form values and try again.";
    case 500:
      return "The backend hit an internal server error (500). Check the API logs and try again.";
    default:
      return `Request failed (${status}).`;
  }
}

async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 30_000,
  options: ApiFetchOptions = {},
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      ...init,
      credentials: "include",
      signal: init.signal ? AbortSignal.any([controller.signal, init.signal]) : controller.signal,
      headers: {
        Accept: "application/json",
        ...(init.headers || {}),
      },
      cache: "no-store",
    });

    if (!response.ok) {
      let detail: string | null = null;
      let payload: unknown;
      try {
        payload = await response.json();
        const body = payload as {
          detail?: string | { msg?: string; loc?: string[] }[];
        };
        if (typeof body.detail === "string") {
          detail = body.detail;
        } else if (Array.isArray(body.detail)) {
          detail = body.detail
            .map((item) => item.msg || "Invalid input")
            .join("; ");
        }
      } catch {
        // Fall through to the status-based message.
      }
      if (
        process.env.NODE_ENV === "development" &&
        !options.expectedStatuses?.includes(response.status)
      ) {
        console.error(
          `[api] ${init.method ?? "GET"} ${path} failed with ${response.status}`,
          detail ?? "(no detail)",
        );
      }
      throw new ApiError(
        describeApiFailure(response.status, detail),
        response.status,
        payload,
      );
    }

    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError(
        "The request timed out. The free AI model may be busy â€” please try again.",
        408,
      );
    }
    if (error instanceof TypeError) {
      throw new ApiError(
        `Cannot reach the backend at ${API_URL}. Check that the FastAPI server is running and that CORS allows this app origin.`,
        0,
      );
    }
    throw new ApiError(
      error instanceof Error ? error.message : "Unexpected request error.",
      0,
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function getApiUrl(): string {
  return API_URL;
}

// ---------------------------------------------------------------------------
// Teacher authentication
// ---------------------------------------------------------------------------

export async function getCurrentTeacher(): Promise<Teacher> {
  // An anonymous visitor has no session, so 401 is the expected response here.
  // It is still surfaced as an ApiError for the caller to handle.
  const result = await apiFetch<AuthResponse>(
    "/api/auth/me",
    {},
    10_000,
    { expectedStatuses: [401] },
  );
  return result.teacher;
}

export async function loginTeacher(
  email: string,
  password: string,
): Promise<Teacher> {
  const result = await apiFetch<AuthResponse>(
    "/api/auth/login",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    },
    20_000,
  );
  return result.teacher;
}

export async function registerTeacher(input: {
  email: string;
  password: string;
  full_name?: string;
}): Promise<Teacher> {
  const result = await apiFetch<AuthResponse>(
    "/api/auth/register",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    20_000,
  );
  return result.teacher;
}

export async function logoutTeacher(): Promise<void> {
  await apiFetch<void>("/api/auth/logout", { method: "POST" }, 10_000);
}

export async function updateProfile(input: TeacherUpdate): Promise<Teacher> {
  const result = await apiFetch<AuthResponse>(
    "/api/auth/profile",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    20_000,
  );
  return result.teacher;
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await apiFetch<void>(
    "/api/auth/password",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        current_password: currentPassword,
        new_password: newPassword,
      }),
    },
    20_000,
  );
}

export async function getSessions(): Promise<AuthSession[]> {
  return apiFetch<AuthSession[]>("/api/auth/sessions", {}, 10_000);
}

export async function revokeSession(sessionId: string): Promise<void> {
  await apiFetch<void>(
    `/api/auth/sessions/${sessionId}`,
    { method: "DELETE" },
    10_000,
  );
}

// ---------------------------------------------------------------------------
// Saved question paper patterns
// ---------------------------------------------------------------------------

export async function getPatterns(): Promise<SavedPattern[]> {
  return apiFetch<SavedPattern[]>("/api/patterns", {}, 10_000);
}

export async function createPattern(input: PatternInput): Promise<SavedPattern> {
  return apiFetch<SavedPattern>(
    "/api/patterns",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    15_000,
  );
}

export async function updatePattern(
  patternId: string,
  input: PatternInput,
): Promise<SavedPattern> {
  return apiFetch<SavedPattern>(
    `/api/patterns/${patternId}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    15_000,
  );
}

export async function deletePattern(patternId: string): Promise<void> {
  await apiFetch<void>(`/api/patterns/${patternId}`, { method: "DELETE" }, 10_000);
}

export async function getHealth(): Promise<HealthResponse> {
  return apiFetch<HealthResponse>("/api/health", {}, 10_000);
}

export async function uploadSyllabus(
  file: File,
  metadata: UploadMetadata,
  options: {
    /** Persist as a draft awaiting preview/confirmation instead of immediately ready. */
    review?: boolean;
    /** Idempotency token: retrying the same upload reuses the same syllabus row. */
    uploadToken?: string;
    signal?: AbortSignal;
  } = {},
): Promise<DocumentResponse> {
  const body = new FormData();
  body.append("file", file);
  body.append("subject_name", metadata.subject_name);
  if (metadata.course_code) body.append("course_code", metadata.course_code);
  if (metadata.exam_date) body.append("exam_date", metadata.exam_date);
  if (metadata.duration) body.append("duration", metadata.duration);
  if (metadata.difficulty) body.append("difficulty", metadata.difficulty);
  if (metadata.institution_name) body.append("institution_name", metadata.institution_name);
  if (metadata.exam_title) body.append("exam_title", metadata.exam_title);
  if (metadata.logo) body.append("logo", metadata.logo);
  if (options.uploadToken) body.append("upload_token", options.uploadToken);
  if (options.review) body.append("review", "true");
  body.append("max_marks", "90");

  return apiFetch<DocumentResponse>(
    "/api/upload",
    { method: "POST", body, signal: options.signal },
    300_000,
  );
}

export async function updateSyllabus(
  documentId: string,
  input: DocumentUpdateRequest,
): Promise<DocumentResponse> {
  return apiFetch<DocumentResponse>(
    `/api/syllabus/${documentId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
    30_000,
  );
}

export async function confirmSyllabus(documentId: string): Promise<DocumentResponse> {
  return apiFetch<DocumentResponse>(
    `/api/syllabus/${documentId}/confirm`,
    { method: "POST" },
    30_000,
  );
}

export async function extractSyllabus(documentId: string): Promise<DocumentResponse> {
  return apiFetch<DocumentResponse>(
    `/api/syllabus/${documentId}/extract`,
    { method: "POST" },
    300_000,
  );
}

export async function createPaper(
  metadata: CreatePaperMetadata,
): Promise<PaperCreatedResponse> {
  return apiFetch<PaperCreatedResponse>("/api/papers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(metadata),
  });
}

export async function getPapers(
  limit = 12,
  options: { q?: string; status?: string } = {},
): Promise<PaperSummary[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (options.q?.trim()) params.set("q", options.q.trim());
  if (options.status) params.set("status", options.status);
  return apiFetch<PaperSummary[]>(`/api/papers?${params.toString()}`, {}, 15_000);
}

export async function getPaper(paperId: string): Promise<PaperDetail> {
  return apiFetch<PaperDetail>(`/api/papers/${paperId}`, {}, 20_000);
}

export async function getPaperStatus(paperId: string): Promise<PaperStatusResponse> {
  return apiFetch<PaperStatusResponse>(`/api/papers/${paperId}/status`, {}, 15_000);
}

export async function getAnswerKey(paperId: string): Promise<AnswerKeyResponse> {
  return apiFetch<AnswerKeyResponse>(`/api/papers/${paperId}/answer-key`, {}, 30_000);
}

export async function regenerateQuestion(
  paperId: string,
  questionNumber: number,
  variant?: "a" | "b",
): Promise<RegenerateResponse> {
  return apiFetch<RegenerateResponse>(
    `/api/papers/${paperId}/questions/${questionNumber}/regenerate`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ variant: variant ?? null }),
    },
    420_000,
  );
}

export async function updateQuestion(
  paperId: string,
  questionNumber: number,
  update: QuestionUpdate,
): Promise<RegenerateResponse> {
  return apiFetch<RegenerateResponse>(
    `/api/papers/${paperId}/questions/${questionNumber}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(update),
    },
    60_000,
  );
}

export async function retryPaper(paperId: string): Promise<PaperCreatedResponse> {
  return apiFetch<PaperCreatedResponse>(`/api/papers/${paperId}/retry`, {
    method: "POST",
  });
}

export function questionPaperDownloadUrl(paperId: string): string {
  return `${API_URL}/api/export/${paperId}/questions`;
}

export function answerKeyDownloadUrl(paperId: string): string {
  return `${API_URL}/api/export/${paperId}/answers`;
}

export function questionPaperDocxDownloadUrl(paperId: string): string {
  return `${API_URL}/api/export/${paperId}/questions.docx`;
}

export function answerKeyDocxDownloadUrl(paperId: string): string {
  return `${API_URL}/api/export/${paperId}/answers.docx`;
}

export async function duplicatePaper(paperId: string): Promise<PaperCreatedResponse> {
  return apiFetch<PaperCreatedResponse>(
    `/api/papers/${paperId}/duplicate`,
    { method: "POST" },
    30_000,
  );
}

export async function deletePaper(paperId: string): Promise<void> {
  await apiFetch<void>(`/api/papers/${paperId}`, { method: "DELETE" }, 15_000);
}

export async function getDocuments(limit = 100): Promise<DocumentResponse[]> {
  return apiFetch<DocumentResponse[]>(
    `/api/documents?limit=${limit}`,
    {},
    20_000,
  );
}

export function syllabusDownloadUrl(documentId: string): string {
  return `${API_URL}/api/syllabus/${documentId}/download`;
}

export async function deleteSyllabus(documentId: string): Promise<void> {
  await apiFetch<void>(
    `/api/syllabus/${documentId}`,
    { method: "DELETE" },
    15_000,
  );
}

async function saveResponseAsFile(response: Response, fallbackName: string): Promise<void> {
  if (!response.ok) {
    let message = `Download failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") message = body.detail;
    } catch {
      // Keep the status-based message.
    }
    throw new ApiError(message, response.status);
  }
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") || "";
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const filename = match ? decodeURIComponent(match[1]) : fallbackName;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function downloadSyllabusFile(documentId: string): Promise<void> {
  const response = await fetch(`${API_URL}/api/syllabus/${documentId}/download`, {
    credentials: "include",
    cache: "no-store",
  });
  await saveResponseAsFile(response, "syllabus.pdf");
}

export type PaperDownloadKind = "question-pdf" | "question-docx" | "answer-pdf" | "answer-docx";

const DOWNLOAD_PATHS: Record<PaperDownloadKind, (id: string) => string> = {
  "question-pdf": (id) => `/api/export/${id}/questions`,
  "question-docx": (id) => `/api/export/${id}/questions.docx`,
  "answer-pdf": (id) => `/api/export/${id}/answers`,
  "answer-docx": (id) => `/api/export/${id}/answers.docx`,
};

/**
 * Download a generated document with the teacher's session cookie attached.
 * Plain anchor navigation cannot send credentials cross-origin, so the file is
 * fetched as a blob first and then saved with its Content-Disposition name.
 */
export async function downloadPaperFile(
  paperId: string,
  kind: PaperDownloadKind,
): Promise<void> {
  const url = `${API_URL}${DOWNLOAD_PATHS[kind](paperId)}`;
  const response = await fetch(url, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    let message = `Download failed (${response.status})`;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") message = body.detail;
    } catch {
      // Keep the status-based message.
    }
    throw new ApiError(message, response.status);
  }
  const blob = await response.blob();
  const disposition = response.headers.get("content-disposition") || "";
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const filename = match ? decodeURIComponent(match[1]) : `examforge-${kind}`;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

export function paperStreamUrl(paperId: string): string {
  return `${API_URL}/api/papers/${paperId}/stream`;
}

export async function updateAnswerKey(
  paperId: string,
  questionNumber: number,
  update: QuestionUpdate,
): Promise<RegenerateResponse> {
  return apiFetch<RegenerateResponse>(
    `/api/papers/${paperId}/answer-key/${questionNumber}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(update),
    },
    60_000,
  );
}

// ---------------------------------------------------------------------------
// STUDY module
// ---------------------------------------------------------------------------

const STUDY_JSON = { "Content-Type": "application/json" };

export async function getStudyDashboard(): Promise<StudyDashboard> {
  return apiFetch<StudyDashboard>("/api/study/dashboard", {}, 30_000);
}

export async function getStudyProgress(): Promise<StudyProgress> {
  return apiFetch<StudyProgress>("/api/study/progress", {}, 30_000);
}

export async function generateStudyPlan(input: StudyPlanInput): Promise<StudyPlan> {
  return apiFetch<StudyPlan>(
    "/api/study/plans/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    90_000,
  );
}

export function getLearningSnapshot(input: LearningQuery, signal?: AbortSignal) {
  return apiFetch<LearningSnapshot>("/api/study/learning/snapshot",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input), signal }, 45_000);
}

export function saveRecall(input: LearningQuery & LearningTopic & { request_id: string; previous_id?: string; rating: RecallRating }) {
  return apiFetch<{ due_at: string }>("/api/study/learning/recall",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) }, 45_000);
}

export async function getStudyPlans(limit = 50): Promise<StudyPlanSummary[]> {
  return apiFetch<StudyPlanSummary[]>(
    `/api/study/plans?limit=${limit}`,
    {},
    20_000,
  );
}

export async function getStudyPlan(planId: string): Promise<StudyPlan> {
  return apiFetch<StudyPlan>(`/api/study/plans/${planId}`, {}, 20_000);
}

export async function updateStudyPlan(
  planId: string,
  input: { title?: string; status?: "active" | "completed" | "archived" },
): Promise<StudyPlan> {
  return apiFetch<StudyPlan>(
    `/api/study/plans/${planId}`,
    { method: "PATCH", headers: STUDY_JSON, body: JSON.stringify(input) },
    20_000,
  );
}

export async function updateStudyTask(
  planId: string,
  taskId: string,
  input: {
    status?: "pending" | "completed" | "skipped";
    scheduled_date?: string;
    target_minutes?: number;
    notes?: string | null;
    start_minute?: number;
    start_session?: boolean;
  },
): Promise<StudyPlan> {
  return apiFetch<StudyPlan>(
    `/api/study/plans/${planId}/tasks/${taskId}`,
    { method: "PATCH", headers: STUDY_JSON, body: JSON.stringify(input) },
    20_000,
  );
}

export async function deleteStudyPlan(planId: string): Promise<void> {
  await apiFetch<void>(`/api/study/plans/${planId}`, { method: "DELETE" }, 15_000);
}

export async function downloadStudyPlanFile(
  planId: string,
  format: "pdf" | "docx",
): Promise<void> {
  await downloadStudyFile(
    `/api/study/plans/${planId}/export/${format}`,
    `study-plan.${format}`,
  );
}

export async function generateMindMap(input: MindMapInput): Promise<MindMap> {
  return apiFetch<MindMap>(
    "/api/study/mind-maps/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    60_000,
  );
}

export async function getMindMaps(limit = 50): Promise<MindMap[]> {
  return apiFetch<MindMap[]>(`/api/study/mind-maps?limit=${limit}`, {}, 20_000);
}

export async function getMindMap(mapId: string): Promise<MindMap> {
  return apiFetch<MindMap>(`/api/study/mind-maps/${mapId}`, {}, 20_000);
}

export async function updateMindMap(
  mapId: string,
  input: { title?: string; nodes?: MindMapNode[] },
): Promise<MindMap> {
  return apiFetch<MindMap>(
    `/api/study/mind-maps/${mapId}`,
    { method: "PUT", headers: STUDY_JSON, body: JSON.stringify(input) },
    30_000,
  );
}

export async function deleteMindMap(mapId: string): Promise<void> {
  await apiFetch<void>(`/api/study/mind-maps/${encodeURIComponent(mapId)}`, { method: "DELETE" }, 15_000);
}


export async function downloadMindMapFile(mapId: string): Promise<void> {
  await downloadStudyFile(
    `/api/study/mind-maps/${mapId}/export`,
    "mind-map.json",
  );
}

export async function generateTimeAllocation(
  input: TimeAllocationInput,
): Promise<TimeAllocation> {
  return apiFetch<TimeAllocation>(
    "/api/study/time-allocations/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    60_000,
  );
}

export async function getTimeAllocations(limit = 50): Promise<TimeAllocation[]> {
  return apiFetch<TimeAllocation[]>(
    `/api/study/time-allocations?limit=${limit}`,
    {},
    20_000,
  );
}

export async function getTimeAllocation(id: string): Promise<TimeAllocation> {
  return apiFetch<TimeAllocation>(`/api/study/time-allocations/${id}`, {}, 20_000);
}

export async function updateTimeAllocation(
  id: string,
  input: {
    title?: string;
    allocations?: TimeAllocationItem[];
    allow_overage?: boolean;
  },
): Promise<TimeAllocation> {
  return apiFetch<TimeAllocation>(
    `/api/study/time-allocations/${id}`,
    { method: "PUT", headers: STUDY_JSON, body: JSON.stringify(input) },
    30_000,
  );
}

export async function deleteTimeAllocation(id: string): Promise<void> {
  await apiFetch<void>(
    `/api/study/time-allocations/${id}`,
    { method: "DELETE" },
    15_000,
  );
}

export async function generateSchedule(
  input: ScheduleInput,
): Promise<StudySchedule> {
  return apiFetch<StudySchedule>(
    "/api/study/schedules/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    60_000,
  );
}

export async function getSchedules(limit = 50): Promise<StudySchedule[]> {
  return apiFetch<StudySchedule[]>(
    `/api/study/schedules?limit=${limit}`,
    {},
    20_000,
  );
}

export async function getSchedule(id: string): Promise<StudySchedule> {
  return apiFetch<StudySchedule>(`/api/study/schedules/${id}`, {}, 20_000);
}

export async function updateSchedule(
  id: string,
  input: {
    title?: string;
    daily_start?: string;
    daily_end?: string;
    sessions?: ScheduleSession[];
  },
): Promise<StudySchedule> {
  return apiFetch<StudySchedule>(
    `/api/study/schedules/${id}`,
    { method: "PUT", headers: STUDY_JSON, body: JSON.stringify(input) },
    30_000,
  );
}

export async function updateScheduleSession(
  scheduleId: string,
  sessionId: string,
  input: {
    completed?: boolean;
    date?: string;
    start_time?: string;
    end_time?: string;
    notes?: string | null;
  },
): Promise<StudySchedule> {
  return apiFetch<StudySchedule>(
    `/api/study/schedules/${scheduleId}/sessions/${encodeURIComponent(sessionId)}`,
    { method: "PATCH", headers: STUDY_JSON, body: JSON.stringify(input) },
    20_000,
  );
}

export async function deleteSchedule(id: string): Promise<void> {
  await apiFetch<void>(`/api/study/schedules/${id}`, { method: "DELETE" }, 15_000);
}

export async function generateRevisionPlan(
  input: RevisionInput,
): Promise<RevisionPlan> {
  return apiFetch<RevisionPlan>(
    "/api/study/revision-plans/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    60_000,
  );
}

export async function getRevisionPlans(limit = 50): Promise<RevisionPlan[]> {
  return apiFetch<RevisionPlan[]>(
    `/api/study/revision-plans?limit=${limit}`,
    {},
    20_000,
  );
}

export async function getRevisionPlan(id: string): Promise<RevisionPlan> {
  return apiFetch<RevisionPlan>(`/api/study/revision-plans/${id}`, {}, 20_000);
}

export async function updateRevisionItem(
  planId: string,
  itemId: string,
  input: { completed?: boolean; revision_date?: string; notes?: string | null },
): Promise<RevisionPlan> {
  return apiFetch<RevisionPlan>(
    `/api/study/revision-plans/${planId}/items/${encodeURIComponent(itemId)}`,
    { method: "PATCH", headers: STUDY_JSON, body: JSON.stringify(input) },
    20_000,
  );
}

export async function deleteRevisionPlan(id: string): Promise<void> {
  await apiFetch<void>(
    `/api/study/revision-plans/${id}`,
    { method: "DELETE" },
    15_000,
  );
}

export async function generateNote(input: NoteInput): Promise<StudyNote> {
  return apiFetch<StudyNote>(
    "/api/study/notes/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    input.scope ? 1_200_000 : 120_000,
  );
}

export async function getNotes(limit = 50): Promise<StudyNote[]> {
  return apiFetch<StudyNote[]>(`/api/study/notes?limit=${limit}`, {}, 20_000);
}

export async function getNote(noteId: string): Promise<StudyNote> {
  return apiFetch<StudyNote>(`/api/study/notes/${noteId}`, {}, 20_000);
}

export async function updateNote(
  noteId: string,
  input: {
    title?: string;
    sections?: StudyNote["sections"];
    source_excerpt?: string;
  },
): Promise<StudyNote> {
  return apiFetch<StudyNote>(
    `/api/study/notes/${noteId}`,
    { method: "PATCH", headers: STUDY_JSON, body: JSON.stringify(input) },
    30_000,
  );
}

export async function deleteNote(noteId: string): Promise<void> {
  await apiFetch<void>(`/api/study/notes/${encodeURIComponent(noteId)}`, { method: "DELETE" }, 15_000);
}

export const deleteStudyNote = deleteNote;

export async function downloadNoteFile(
  noteId: string,
  format: "pdf" | "docx",
): Promise<void> {
  await downloadStudyFile(
    `/api/study/notes/${noteId}/export/${format}`,
    `study-note.${format}`,
  );
}

export async function generateFlashcards(input: {
  document_id: string;
  title: string;
  scope: StudyScope;
  card_count: number;
  difficulty?: "Easy" | "Medium" | "Hard" | "Mixed";
  card_type?: "Definitions" | "Concepts" | "Important Questions" | "Examples" | "Mixed";
}): Promise<FlashcardDeck> {
  return apiFetch<FlashcardDeck>(
    "/api/study/flashcard-decks/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    90_000,
  );
}

export async function getFlashcardDecks(limit = 50): Promise<FlashcardDeck[]> {
  return apiFetch<FlashcardDeck[]>(
    `/api/study/flashcard-decks?limit=${limit}`,
    {},
    20_000,
  );
}

export async function getFlashcardDeck(deckId: string): Promise<FlashcardDeck> {
  return apiFetch<FlashcardDeck>(`/api/study/flashcard-decks/${deckId}`, {}, 20_000);
}

export async function updateFlashcardDeck(
  deckId: string,
  input: { title?: string; cards?: Flashcard[] },
): Promise<FlashcardDeck> {
  return apiFetch<FlashcardDeck>(
    `/api/study/flashcard-decks/${deckId}`,
    { method: "PATCH", headers: STUDY_JSON, body: JSON.stringify(input) },
    30_000,
  );
}

export async function reviewFlashcard(
  deckId: string,
  cardId: string,
  rating: "Again" | "Hard" | "Good" | "Easy",
): Promise<FlashcardDeck> {
  return apiFetch<FlashcardDeck>(
    `/api/study/flashcard-decks/${deckId}/cards/${encodeURIComponent(cardId)}`,
    { method: "PATCH", headers: STUDY_JSON, body: JSON.stringify({ rating, request_id: globalThis.crypto?.randomUUID?.() }) },
    20_000,
  );
}

export async function deleteFlashcardDeck(deckId: string): Promise<void> {
  await apiFetch<void>(
    `/api/study/flashcard-decks/${encodeURIComponent(deckId)}`,
    { method: "DELETE" },
    15_000,
  );
}

export const deleteFlashcardSet = deleteFlashcardDeck;

export async function generateQuiz(input: {
  document_id: string;
  title: string;
  scope: StudyScope;
  question_count: number;
  question_type?: "Multiple Choice Questions" | "True or False" | "Fill in the Blanks" | "Mixed";
  difficulty?: "Easy" | "Medium" | "Hard" | "Mixed";
  quiz_mode?: "Practice Mode" | "Exam Mode";
  timer?: "No Timer" | "5 Minutes" | "10 Minutes" | "15 Minutes" | "30 Minutes";
}): Promise<PracticeQuiz> {
  return apiFetch<PracticeQuiz>(
    "/api/study/quizzes/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    180_000,
  );
}

export async function getQuizzes(limit = 50): Promise<PracticeQuiz[]> {
  return apiFetch<PracticeQuiz[]>(`/api/study/quizzes?limit=${limit}`, {}, 20_000);
}

export async function getQuiz(quizId: string): Promise<PracticeQuiz> {
  return apiFetch<PracticeQuiz>(`/api/study/quizzes/${quizId}`, {}, 20_000);
}

export async function deleteQuiz(quizId: string): Promise<void> {
  await apiFetch<void>(`/api/study/quizzes/${encodeURIComponent(quizId)}`, { method: "DELETE" }, 15_000);
}

export async function submitQuizAttempt(
  quizId: string,
  answers: Record<string, string>,
  timeTakenSeconds?: number,
  markedForReview?: string[],
): Promise<QuizAttempt> {
  return apiFetch<QuizAttempt>(
    `/api/study/quizzes/${quizId}/attempts`,
    {
      method: "POST",
      headers: STUDY_JSON,
      body: JSON.stringify({ answers, time_taken_seconds: timeTakenSeconds, marked_for_review: markedForReview }),
    },
    30_000,
  );
}

export async function getQuizAttempts(quizId: string): Promise<QuizAttempt[]> {
  return apiFetch<QuizAttempt[]>(
    `/api/study/quizzes/${quizId}/attempts`,
    {},
    20_000,
  );
}

async function downloadStudyFile(path: string, fallbackName: string): Promise<void> {
  const response = await fetch(`${API_URL}${path}`, {
    credentials: "include",
    cache: "no-store",
  });
  await saveResponseAsFile(response, fallbackName);
}

// ---------------------------------------------------------------------------
// AI study workspace
// ---------------------------------------------------------------------------

export function documentFileUrl(documentId: string): string {
  return `${API_URL}/api/documents/${documentId}/file`;
}

export async function getDocumentOutline(
  documentId: string,
  signal?: AbortSignal,
): Promise<DocumentOutline> {
  return apiFetch<DocumentOutline>(
    `/api/documents/${documentId}/outline`,
    { signal },
    45_000,
  );
}

export async function createTutorThread(input: {
  document_id: string;
  scope: StudyScope;
  title?: string;
  question?: string;
}): Promise<TutorThread> {
  return apiFetch<TutorThread>(
    "/api/workspace/tutor/threads",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    120_000,
  );
}

export async function getTutorThreads(
  documentId: string,
  limit = 30,
  offset = 0,
): Promise<TutorThreadPage> {
  const params = new URLSearchParams({
    document_id: documentId,
    limit: String(limit),
    offset: String(offset),
  });
  return apiFetch<TutorThreadPage>(
    `/api/workspace/tutor/threads?${params.toString()}`,
    {},
    20_000,
  );
}

export async function getTutorThread(threadId: string): Promise<TutorThread> {
  return apiFetch<TutorThread>(
    `/api/workspace/tutor/threads/${threadId}`,
    {},
    20_000,
  );
}

export async function sendTutorMessage(
  threadId: string,
  content: string,
): Promise<TutorThread> {
  return apiFetch<TutorThread>(
    `/api/workspace/tutor/threads/${threadId}/messages`,
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify({ content }) },
    120_000,
  );
}

export async function deleteTutorThread(threadId: string): Promise<void> {
  await apiFetch<void>(
    `/api/workspace/tutor/threads/${threadId}`,
    { method: "DELETE" },
    15_000,
  );
}

export async function generateAudioLesson(input: {
  document_id: string;
  scope: StudyScope;
  title?: string;
  segment_count?: number;
}): Promise<AudioLesson> {
  return apiFetch<AudioLesson>(
    "/api/workspace/audio/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    120_000,
  );
}

export async function getAudioLessons(
  documentId: string,
  limit = 30,
  offset = 0,
): Promise<AudioLessonPage> {
  const params = new URLSearchParams({
    document_id: documentId,
    limit: String(limit),
    offset: String(offset),
  });
  return apiFetch<AudioLessonPage>(
    `/api/workspace/audio?${params.toString()}`,
    {},
    20_000,
  );
}

export async function getAudioLesson(lessonId: string): Promise<AudioLesson> {
  return apiFetch<AudioLesson>(`/api/workspace/audio/${lessonId}`, {}, 20_000);
}

export async function deleteAudioLesson(lessonId: string): Promise<void> {
  await apiFetch<void>(
    `/api/workspace/audio/${lessonId}`,
    { method: "DELETE" },
    15_000,
  );
}

export async function downloadAudioLessonText(lessonId: string): Promise<void> {
  await downloadStudyFile(
    `/api/workspace/audio/${lessonId}/export.txt`,
    "audio-lesson.txt",
  );
}

export async function generatePresentation(input: {
  document_id: string;
  scope: StudyScope;
  title?: string;
  slide_count?: number;
}): Promise<PresentationDeck> {
  return apiFetch<PresentationDeck>(
    "/api/workspace/presentations/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    120_000,
  );
}

export async function getPresentations(
  documentId: string,
  limit = 30,
  offset = 0,
): Promise<PresentationPage> {
  const params = new URLSearchParams({
    document_id: documentId,
    limit: String(limit),
    offset: String(offset),
  });
  return apiFetch<PresentationPage>(
    `/api/workspace/presentations?${params.toString()}`,
    {},
    20_000,
  );
}

export async function getPresentation(
  presentationId: string,
): Promise<PresentationDeck> {
  return apiFetch<PresentationDeck>(
    `/api/workspace/presentations/${presentationId}`,
    {},
    20_000,
  );
}

export async function downloadPresentation(
  presentationId: string,
): Promise<void> {
  await downloadStudyFile(
    `/api/workspace/presentations/${presentationId}/download`,
    "study-deck.pptx",
  );
}

export async function deletePresentation(
  presentationId: string,
): Promise<void> {
  await apiFetch<void>(
    `/api/workspace/presentations/${presentationId}`,
    { method: "DELETE" },
    15_000,
  );
}

// ---------------------------------------------------------------------------
// VIDEO GENERATION
// ---------------------------------------------------------------------------

export async function generateVideo(
  input: VideoGenerationRequest,
): Promise<VideoGenerationJob> {
  return apiFetch<VideoGenerationJob>(
    "/api/videos/generate",
    { method: "POST", headers: STUDY_JSON, body: JSON.stringify(input) },
    30_000,
  );
}

export async function getVideos(limit = 50): Promise<VideoGenerationJob[]> {
  return apiFetch<VideoGenerationJob[]>(`/api/videos?limit=${limit}`, {}, 20_000);
}

export async function getVideoStatus(jobId: string): Promise<VideoGenerationJob> {
  return apiFetch<VideoGenerationJob>(`/api/videos/${jobId}`, {}, 20_000);
}

export function videoStreamUrl(jobId: string): string {
  return `${API_URL}/api/videos/${jobId}/stream`;
}

export async function downloadVideo(jobId: string): Promise<void> {
  const url = `${API_URL}/api/videos/${jobId}/download`;
  const response = await fetch(url, {
    credentials: "include",
    cache: "no-store",
  });
  await saveResponseAsFile(response, `video-${jobId}.mp4`);
}

export async function deleteVideo(jobId: string): Promise<void> {
  await apiFetch<void>(`/api/videos/${jobId}`, { method: "DELETE" }, 15_000);
}

export function videoPreviewUrl(jobId: string): string {
  return `${API_URL}/api/videos/${jobId}/preview`;
}

export function videoStatusStreamUrl(jobId: string, token?: string): string {
  const url = `${API_URL}/api/videos/${jobId}/status-stream`;
  return token ? `${url}?token=${encodeURIComponent(token)}` : url;
}
