import type {
  DocumentResponse,
  DocumentUpdateRequest,
  ExtractionStatus,
} from "@/lib/types";

export const syllabusCardClass =
  "min-w-0 rounded-xl border border-[#E2E8F0] bg-white";
export const syllabusPrimaryClass =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#1D4ED8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-50";
export const syllabusSecondaryClass =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm font-semibold text-[#28384B] transition hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-50";
export const syllabusFieldClass =
  "block min-h-10 w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#28384B] outline-none transition placeholder:text-[#94A3B8] focus-visible:border-[#2563EB] focus-visible:ring-2 focus-visible:ring-[#2563EB]/20 disabled:cursor-not-allowed disabled:opacity-60";

export const EXAM_ACTION_CLASS =
  "bg-[#EFFBCC] text-[#3F6212] hover:bg-[#E3F5B3] focus-visible:outline-[#3F6212]";
export const STUDY_ACTION_CLASS =
  "bg-[#DDF8F0] text-[#166534] hover:bg-[#C7F0E3] focus-visible:outline-[#166534]";

export type SyllabusDraftTopic = { title: string; subtopics: string[] };
export type SyllabusDraftUnit = {
  unit_number: number;
  title: string;
  topics: SyllabusDraftTopic[];
};
export type SyllabusDraft = {
  subject_name: string;
  course_code: string;
  units: SyllabusDraftUnit[];
};

export interface SyllabusUploadOptions {
  initialSubject?: string;
  initialCourseCode?: string;
  onConfirmed?: (document: DocumentResponse) => void;
}

export function statusOf(document: DocumentResponse): ExtractionStatus {
  return document.extraction_status || "ready";
}

export function isReady(document: DocumentResponse): boolean {
  return statusOf(document) === "ready";
}

export function statusLabel(status: ExtractionStatus): string {
  if (status === "processing") return "Processing";
  if (status === "failed") return "Extraction failed";
  return "Ready";
}

export function statusBadgeClass(status: ExtractionStatus): string {
  if (status === "processing") return "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]";
  if (status === "failed") return "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]";
  return "border-[#BBF7D0] bg-[#DCFCE7] text-[#166534]";
}

export function documentSubject(document: DocumentResponse): string {
  return document.subject_name?.trim() || document.original_filename || "Untitled syllabus";
}

export function documentUnitCount(document: DocumentResponse): number {
  if (typeof document.unit_count === "number") return document.unit_count;
  return document.units?.length ?? 0;
}

export function documentTopicCount(document: DocumentResponse): number {
  if (typeof document.topic_count === "number") return document.topic_count;
  return (document.units || []).reduce((sum, unit) => sum + (unit.topics?.length ?? 0), 0);
}

export function documentSubtopicCount(document: DocumentResponse): number {
  if (typeof document.subtopic_count === "number") return document.subtopic_count;
  return (document.units || []).reduce(
    (sum, unit) =>
      sum +
      (unit.topics || []).reduce(
        (topicSum, topic) => topicSum + (topic.subtopics?.length ?? 0),
        0,
      ),
    0,
  );
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function formatUploadDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function orderedUnits(document: DocumentResponse) {
  return [...(document.units || [])].sort((a, b) => a.unit_number - b.unit_number);
}

export function draftFromDocument(document: DocumentResponse): SyllabusDraft {
  return {
    subject_name: document.subject_name || "",
    course_code: document.course_code || "",
    units: orderedUnits(document).map((unit) => ({
      unit_number: unit.unit_number,
      title: unit.title || `Unit ${unit.unit_number}`,
      topics: (unit.topics || []).map((topic) => ({
        title: topic.title,
        subtopics: [...(topic.subtopics || [])],
      })),
    })),
  };
}

/** Validate the edit draft. Structure validation is required before confirming. */
export function draftIssues(
  draft: SyllabusDraft,
  options: { includeStructure: boolean; requireSubject?: boolean },
): string[] {
  const issues: string[] = [];
  if (options.requireSubject !== false && !draft.subject_name.trim()) {
    issues.push("Subject name is required.");
  }
  if (!options.includeStructure) return issues;
  if (!draft.units.length) {
    issues.push("No units were detected in this PDF.");
    return issues;
  }
  const seen = new Set<number>();
  for (const unit of draft.units) {
    if (seen.has(unit.unit_number)) {
      issues.push(`Unit ${unit.unit_number} appears more than once.`);
    }
    seen.add(unit.unit_number);
    if (!unit.title.trim()) {
      issues.push(`Unit ${unit.unit_number} is missing a title.`);
    }
    if (!unit.topics.length) {
      issues.push(`Unit ${unit.unit_number} has no extracted topics.`);
      continue;
    }
    unit.topics.forEach((topic, topicIndex) => {
      if (!topic.title.trim()) {
        issues.push(`Unit ${unit.unit_number} topic ${topicIndex + 1} is missing a title.`);
      }
      topic.subtopics.forEach((subtopic, subIndex) => {
        if (!subtopic.trim()) {
          issues.push(
            `Unit ${unit.unit_number} topic ${topicIndex + 1} subtopic ${subIndex + 1} is empty.`,
          );
        }
      });
    });
  }
  return issues;
}

function normaliseTopics(topics: SyllabusDraftTopic[] | undefined) {
  return (topics || []).map((topic) => ({
    title: topic.title,
    subtopics: [...(topic.subtopics || [])],
  }));
}

/**
 * Build the smallest PATCH body for the current draft. Counts and ordering are
 * never changed so backend unit IDs and deterministic outline IDs stay stable.
 */
export function draftDiff(
  document: DocumentResponse,
  draft: SyllabusDraft,
): DocumentUpdateRequest | null {
  const body: DocumentUpdateRequest = {};
  const subject = draft.subject_name.trim();
  if (subject && subject !== (document.subject_name || "")) {
    body.subject_name = subject;
  }
  const code = draft.course_code.trim();
  if (code !== (document.course_code || "")) {
    body.course_code = code || null;
  }

  if (statusOf(document) !== "ready") {
    const originalByNumber = new Map(
      orderedUnits(document).map((unit) => [unit.unit_number, unit]),
    );
    const unitUpdates: NonNullable<DocumentUpdateRequest["units"]> = [];
    for (const unit of draft.units) {
      const original = originalByNumber.get(unit.unit_number);
      if (!original) continue;
      const originalTopics = normaliseTopics(original.topics).map((topic) => ({
        ...topic,
        title: topic.title.trim(),
        subtopics: topic.subtopics.map((value) => value.trim()),
      }));
      const draftTopics = unit.topics.map((topic) => ({
        title: topic.title.trim(),
        subtopics: topic.subtopics.map((value) => value.trim()),
      }));
      const titleChanged = unit.title.trim() !== (original.title || "").trim();
      const topicsChanged =
        JSON.stringify(originalTopics) !== JSON.stringify(draftTopics);
      if (titleChanged || topicsChanged) {
        unitUpdates.push({
          unit_number: unit.unit_number,
          title: unit.title.trim(),
          topics: draftTopics,
        });
      }
    }
    if (unitUpdates.length) body.units = unitUpdates;
  }

  return Object.keys(body).length ? body : null;
}

export function upsertDocument(
  documents: DocumentResponse[],
  updated: DocumentResponse,
): DocumentResponse[] {
  const exists = documents.some((item) => item.document_id === updated.document_id);
  if (!exists) return [updated, ...documents];
  return documents.map((item) =>
    item.document_id === updated.document_id ? updated : item,
  );
}

/** Broadcast a persisted syllabus change to other mounted workspace views. */
export function notifySyllabusUpdated(document: DocumentResponse) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<DocumentResponse>("examforge:syllabus-updated", {
      detail: document,
    }),
  );
}
