import type {
  AnswerKeyResponse,
  CreatePaperMetadata,
  DocumentResponse,
  HealthResponse,
  PaperCreatedResponse,
  PaperDetail,
  PaperStatusResponse,
  PaperSummary,
  QuestionUpdate,
  RegenerateResponse,
  UploadMetadata,
} from "./types";

const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(
  /\/$/,
  "",
);

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs = 30_000,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(init.headers || {}),
      },
      cache: "no-store",
    });

    if (!response.ok) {
      let message = `Request failed (${response.status})`;
      try {
        const body = await response.json();
        if (typeof body.detail === "string") {
          message = body.detail;
        } else if (Array.isArray(body.detail)) {
          message = body.detail
            .map((item: { msg?: string; loc?: string[] }) => item.msg || "Invalid input")
            .join("; ");
        }
      } catch {
        // Keep the status-based message.
      }
      throw new ApiError(message, response.status);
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
        "The request timed out. The free AI model may be busy — please try again.",
        408,
      );
    }
    throw new ApiError(
      `Cannot reach the backend at ${API_URL}. Make sure the FastAPI server is running.`,
      0,
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function getApiUrl(): string {
  return API_URL;
}

export async function getHealth(): Promise<HealthResponse> {
  return apiFetch<HealthResponse>("/api/health", {}, 10_000);
}

export async function uploadSyllabus(
  file: File,
  metadata: UploadMetadata,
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
  body.append("max_marks", "90");

  return apiFetch<DocumentResponse>(
    "/api/upload",
    { method: "POST", body },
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

export async function getPapers(limit = 12): Promise<PaperSummary[]> {
  return apiFetch<PaperSummary[]>(`/api/papers?limit=${limit}`, {}, 15_000);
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
