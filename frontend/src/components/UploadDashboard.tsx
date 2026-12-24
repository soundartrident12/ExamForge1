"use client";

import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useToast } from "@/components/ToastProvider";
import { useAuth } from "@/components/AuthProvider";
import {
  PatternEditor,
  defaultPatternFor,
  patternToRows,
  patternTotals,
  type PatternMap,
} from "@/components/PatternEditor";
import { SyllabusPreviewSheet } from "@/components/syllabus/SyllabusPreviewSheet";
import { SyllabusStatusBadge } from "@/components/syllabus/SyllabusStatusBadge";
import { useSyllabusUpload } from "@/components/syllabus/SyllabusUploadProvider";
import {
  documentSubject,
  documentTopicCount,
  documentUnitCount,
  formatUploadDate,
  isReady,
  notifySyllabusUpdated,
  orderedUnits,
  statusOf,
  syllabusCardClass,
  syllabusFieldClass,
  syllabusPrimaryClass,
  syllabusSecondaryClass,
  upsertDocument,
} from "@/components/syllabus/shared";
import {
  createPaper,
  extractSyllabus,
  getDocuments,
  getHealth,
  getPatterns,
} from "@/lib/api";
import type {
  Difficulty,
  DocumentResponse,
  HealthResponse,
  SavedPattern,
  UnitSummary,
} from "@/lib/types";
import { cn } from "@/lib/utils";

type BusyStage = "idle" | "extracting" | "starting";

const MAX_LOGO_BYTES = 2 * 1024 * 1024;

function unitTopicValues(unit: UnitSummary): string[] {
  return (unit.topics || []).flatMap((topic) => [
    topic.title,
    ...(topic.subtopics || []).map((subtopic) => `${topic.title}::${subtopic}`),
  ]);
}

function selectionFor(document: DocumentResponse): Record<string, string[]> {
  const initial: Record<string, string[]> = {};
  orderedUnits(document).forEach((unit) => {
    initial[String(unit.unit_number)] = unitTopicValues(unit);
  });
  return initial;
}

function structureSignature(document: DocumentResponse): string {
  return JSON.stringify(
    orderedUnits(document).map((unit) => [
      unit.unit_number,
      unit.title || "",
      (unit.topics || []).map((topic) => [
        topic.title,
        topic.subtopics || [],
      ]),
    ]),
  );
}

function initialStructureState(document: DocumentResponse) {
  const units = orderedUnits(document);
  return {
    selectedTopics: selectionFor(document),
    pattern: defaultPatternFor(units.map((unit) => unit.unit_number)),
    expandedUnits: Object.fromEntries(
      units.map((unit) => [unit.unit_number, true]),
    ) as Record<number, boolean>,
    signature: structureSignature(document),
  };
}

function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <label
          htmlFor={htmlFor}
          className="text-xs font-semibold text-[#28384B]"
        >
          {label}
        </label>
        {hint ? (
          <span className="text-[11px] text-[#64748B]">{hint}</span>
        ) : null}
      </div>
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

export function UploadDashboard() {
  const router = useRouter();
  const { pushToast } = useToast();
  const { teacher } = useAuth();
  const { openUpload } = useSyllabusUpload();
  const logoInput = useRef<HTMLInputElement>(null);
  const urlHandled = useRef(false);
  const structureRef = useRef<string>("");

  const [documents, setDocuments] = useState<DocumentResponse[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [docsReload, setDocsReload] = useState(0);
  const [selectedDocument, setSelectedDocument] =
    useState<DocumentResponse | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [docSearch, setDocSearch] = useState("");
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    document: DocumentResponse;
    editing: boolean;
    seq: number;
  } | null>(null);

  const [selectedTopics, setSelectedTopics] = useState<Record<string, string[]>>({});
  const [pattern, setPattern] = useState<PatternMap>({});
  const [savedPatterns, setSavedPatterns] = useState<SavedPattern[]>([]);
  const [selectedPatternId, setSelectedPatternId] = useState("");
  const [expandedUnits, setExpandedUnits] = useState<Record<number, boolean>>({});
  const [logo, setLogo] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoData, setLogoData] = useState<string | null>(null);
  const [busy, setBusy] = useState<BusyStage>("idle");
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [metadata, setMetadata] = useState({
    institution_name:
      teacher?.default_institution_name || "University Examination Cell",
    exam_title: teacher?.default_exam_title || "End Semester Examination",
    subject_name: "",
    course_code: "",
    exam_date: "",
    duration: teacher?.default_duration || "3 Hours",
    difficulty: (teacher?.default_difficulty || "Balanced") as Difficulty,
  });

  useEffect(() => {
    let cancelled = false;
    getHealth()
      .then((result) => {
        if (!cancelled) setHealth(result);
      })
      .catch(() => {
        if (!cancelled) setHealthError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getPatterns()
      .then((rows) => {
        if (!cancelled) setSavedPatterns(rows);
      })
      .catch(() => {
        // Saved patterns are optional; generation still works without them.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getDocuments(100)
      .then((rows) => {
        if (cancelled) return;
        setDocuments(rows);
        setDocsError(null);
        if (urlHandled.current) return;
        urlHandled.current = true;
        const requested = new URLSearchParams(window.location.search).get(
          "syllabusId",
        );
        if (!requested) return;
        const match = rows.find(
          (document) => document.document_id === requested,
        );
        if (!match) {
          setSelectionError(
            "The requested syllabus was not found in your library. Choose a syllabus below or upload a new one.",
          );
          return;
        }
        const initial = initialStructureState(match);
        setSelectedDocument(match);
        setSelectedTopics(initial.selectedTopics);
        setPattern(initial.pattern);
        setExpandedUnits(initial.expandedUnits);
        structureRef.current = initial.signature;
        setMetadata((current) => ({
          ...current,
          subject_name: match.subject_name || "",
          course_code: match.course_code || "",
        }));
        setPickerOpen(false);
        setDocSearch("");
      })
      .catch((loadError) => {
        if (!cancelled) {
          setDocsError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your syllabus library.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setDocsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docsReload]);

  function retryDocs() {
    setDocsLoading(true);
    setDocsError(null);
    setDocsReload((value) => value + 1);
  }

  useEffect(() => {
    function handleUpdated(event: Event) {
      const detail = (event as CustomEvent<DocumentResponse>).detail;
      if (!detail?.document_id) return;
      setDocuments((current) => upsertDocument(current, detail));
    }
    window.addEventListener("examforge:syllabus-updated", handleUpdated);
    return () =>
      window.removeEventListener("examforge:syllabus-updated", handleUpdated);
  }, []);

  function syncSyllabusParam(documentId: string | null) {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (documentId) url.searchParams.set("syllabusId", documentId);
    else url.searchParams.delete("syllabusId");
    window.history.replaceState(null, "", url);
  }

  function resetStructureState(document: DocumentResponse) {
    const initial = initialStructureState(document);
    setSelectedTopics(initial.selectedTopics);
    setPattern(initial.pattern);
    setSelectedPatternId("");
    setExpandedUnits(initial.expandedUnits);
    structureRef.current = initial.signature;
  }

  function selectDocument(
    document: DocumentResponse,
    options: { syncUrl?: boolean } = {},
  ) {
    setSelectedDocument(document);
    setSelectionError(null);
    setError(null);
    resetStructureState(document);
    setMetadata((current) => ({
      ...current,
      subject_name: document.subject_name || "",
      course_code: document.course_code || "",
    }));
    setPickerOpen(false);
    setDocSearch("");
    if (options.syncUrl !== false) syncSyllabusParam(document.document_id);
  }

  function applyUpdatedDocument(updated: DocumentResponse) {
    setDocuments((current) => upsertDocument(current, updated));
    if (!selectedDocument || selectedDocument.document_id !== updated.document_id) {
      return;
    }
    if (structureSignature(updated) !== structureRef.current) {
      resetStructureState(updated);
    }
    setMetadata((current) => {
      const next = { ...current };
      if (current.subject_name === (selectedDocument.subject_name || "")) {
        next.subject_name = updated.subject_name || "";
      }
      if (current.course_code === (selectedDocument.course_code || "")) {
        next.course_code = updated.course_code || "";
      }
      return next;
    });
    setSelectedDocument(updated);
  }

  function handleUploadNew() {
    openUpload({
      initialSubject: metadata.subject_name.trim() || undefined,
      initialCourseCode: metadata.course_code.trim() || undefined,
      onConfirmed: (document) => {
        setDocuments((current) => upsertDocument(current, document));
        selectDocument(document);
      },
    });
  }

  function openPreview(document: DocumentResponse, editing = false) {
    setPreview({
      document,
      editing,
      seq: (preview?.seq ?? 0) + 1,
    });
  }

  async function handleRetryExtraction() {
    if (!selectedDocument || busy !== "idle") return;
    setError(null);
    setBusy("extracting");
    try {
      const extracted = await extractSyllabus(selectedDocument.document_id);
      applyUpdatedDocument(extracted);
      notifySyllabusUpdated(extracted);
      pushToast(
        `Extracted ${documentUnitCount(extracted)} units and ${documentTopicCount(extracted)} topics.`,
        "success",
      );
    } catch (extractError) {
      const message =
        extractError instanceof Error
          ? extractError.message
          : "Extraction failed. Please try again.";
      setError(message);
      pushToast(message, "error");
    } finally {
      setBusy("idle");
    }
  }

  function applySavedPattern(patternId: string) {
    setSelectedPatternId(patternId);
    if (!patternId || !selectedDocument) return;
    const saved = savedPatterns.find((item) => item.id === patternId);
    if (!saved) return;
    const units = orderedUnits(selectedDocument).map((unit) => unit.unit_number);
    const next: PatternMap = {};
    units.forEach((unit) => {
      const row = saved.per_unit.find((item) => item.unit_number === unit);
      next[unit] = {
        unit_number: unit,
        mcq_count: row?.mcq_count ?? 0,
        short_count: row?.short_count ?? 0,
        essay_pair_count: row?.essay_pair_count ?? 0,
      };
    });
    setPattern(next);
    setMetadata((current) => ({
      ...current,
      duration: saved.duration || current.duration,
      difficulty: saved.difficulty || current.difficulty,
    }));
    pushToast(`Applied saved pattern “${saved.name}”.`, "success");
  }

  function setField(key: keyof typeof metadata, value: string) {
    setMetadata((current) => ({ ...current, [key]: value }));
  }

  function acceptLogo(candidate: File | null) {
    setError(null);
    if (!candidate) return;
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(candidate.type)) {
      setError("Logo must be a PNG, JPG/JPEG, or WEBP image.");
      return;
    }
    if (candidate.size > MAX_LOGO_BYTES) {
      setError("Logo must be 2 MB or smaller.");
      return;
    }
    setLogo(candidate);
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : null;
      setLogoPreview(result);
      setLogoData(result);
    };
    reader.readAsDataURL(candidate);
  }

  function removeLogo() {
    setLogo(null);
    setLogoPreview(null);
    setLogoData(null);
    if (logoInput.current) logoInput.current.value = "";
  }

  function topicValues(unitNumber: number): string[] {
    return selectedTopics[String(unitNumber)] || [];
  }

  function toggleTopic(unitNumber: number, value: string) {
    const key = String(unitNumber);
    setSelectedTopics((current) => {
      const values = new Set(current[key] || []);
      if (values.has(value)) values.delete(value);
      else values.add(value);
      return { ...current, [key]: [...values] };
    });
  }

  function setUnitTopics(unitNumber: number, select: boolean) {
    const unit = selectedDocument?.units.find(
      (item) => item.unit_number === unitNumber,
    );
    if (!unit) return;
    setSelectedTopics((current) => ({
      ...current,
      [String(unitNumber)]: select ? unitTopicValues(unit) : [],
    }));
  }

  function setAllTopics(select: boolean) {
    selectedDocument?.units.forEach((unit) =>
      setUnitTopics(unit.unit_number, select),
    );
  }

  const filteredDocuments = useMemo(() => {
    const query = docSearch.trim().toLowerCase();
    if (!query) return documents;
    return documents.filter((document) =>
      [document.subject_name || "", document.course_code || "", document.original_filename]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [documents, docSearch]);

  const selectedReady = !!selectedDocument && isReady(selectedDocument);
  const activePattern = Object.fromEntries(
    Object.entries(pattern).filter(
      ([unit]) => (selectedTopics[String(unit)] || []).length > 0,
    ),
  ) as PatternMap;
  const activeTotals = patternTotals(activePattern);
  const activeUnitCount = Object.keys(activePattern).length;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy !== "idle") return;
    setError(null);

    if (!selectedDocument) {
      setError(
        "Select a syllabus to continue. Upload a syllabus PDF to your library if none are listed yet.",
      );
      return;
    }
    if (!isReady(selectedDocument)) {
      setError(
        "This syllabus is not ready yet. Confirm or re-extract it from Preview before generating a paper.",
      );
      return;
    }
    if (!metadata.subject_name.trim()) {
      setError("Enter the subject name so it can appear on the exam header.");
      return;
    }
    if (
      health &&
      health.ai_mode === "openrouter" &&
      !health.provider_configured
    ) {
      setError(
        "No AI provider is configured. Add OPENROUTER_API_KEY (primary) or GROQ_API_KEY (fallback) to backend/.env, restart the backend, then try again. Set AI_MODE=mock for offline testing.",
      );
      return;
    }

    const units = orderedUnits(selectedDocument);
    const selectedUnits = units
      .filter((unit) => (selectedTopics[String(unit.unit_number)] || []).length > 0)
      .map((unit) => unit.unit_number);
    if (selectedUnits.length === 0) {
      setError("Select at least one topic or subtopic before generating.");
      return;
    }
    const emptyUnits = selectedUnits.filter((unit) => {
      const row = pattern[unit];
      return !row || row.mcq_count + row.short_count + row.essay_pair_count === 0;
    });
    if (emptyUnits.length > 0) {
      setError(
        `Unit ${emptyUnits.join(", ")} has no questions in the pattern. Add at least one question or clear that unit's topics.`,
      );
      return;
    }

    const patternRows = patternToRows(
      Object.fromEntries(
        selectedUnits.map((unit) => [
          unit,
          pattern[unit] ?? {
            unit_number: unit,
            mcq_count: 0,
            short_count: 0,
            essay_pair_count: 0,
          },
        ]),
      ),
    );

    setBusy("starting");
    try {
      const paper = await createPaper({
        document_id: selectedDocument.document_id,
        subject_name:
          metadata.subject_name.trim() || selectedDocument.subject_name || undefined,
        course_code: metadata.course_code.trim() || undefined,
        exam_date: metadata.exam_date.trim() || undefined,
        duration: metadata.duration.trim() || undefined,
        difficulty: metadata.difficulty,
        institution_name: metadata.institution_name.trim() || undefined,
        exam_title: metadata.exam_title.trim() || undefined,
        logo_data: logoData || undefined,
        selected_units: selectedUnits,
        selected_topics: selectedTopics,
        pattern: {
          name: selectedPatternId ? undefined : "Custom pattern",
          duration: metadata.duration.trim() || undefined,
          difficulty: metadata.difficulty,
          per_unit: patternRows,
        },
      });
      router.push(`/papers/${paper.paper_id}`);
    } catch (submitError) {
      const message =
        submitError instanceof Error ? submitError.message : "Something went wrong.";
      setError(message);
      pushToast(message, "error");
      setBusy("idle");
    }
  }

  return (
    <div id="create-paper" className="space-y-5">
      {healthError ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            The backend is not reachable. Start FastAPI on port 8000, then reload
            this page.
          </p>
        </div>
      ) : null}

      {health?.ai_mode === "openrouter" && !health.openrouter_configured ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-sm text-[#92400E]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            <strong className="font-semibold">OpenRouter key required.</strong>{" "}
            Add it to <code className="rounded bg-white px-1">backend/.env</code>{" "}
            and restart FastAPI. Use{" "}
            <code className="rounded bg-white px-1">AI_MODE=mock</code> for offline
            testing.
          </p>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-5">
        <section
          data-testid="select-syllabus-section"
          className={cn(syllabusCardClass, "p-4 sm:p-5")}
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#28384B]">
                Select Syllabus
              </h2>
              <p className="mt-0.5 max-w-2xl text-xs leading-5 text-[#64748B]">
                Choose from your shared Syllabus Library. Extract a PDF once and reuse
                it here and in Study without uploading again.
              </p>
            </div>
            <button
              type="button"
              data-testid="create-upload-syllabus"
              className={cn(syllabusSecondaryClass, "shrink-0 self-start")}
              onClick={handleUploadNew}
            >
              <UploadCloud className="size-4" aria-hidden />
              Upload new syllabus
            </button>
          </div>

          {selectionError ? (
            <div
              role="alert"
              data-testid="create-selection-error"
              className="mt-3 flex items-start justify-between gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs leading-5 text-[#B91C1C]"
            >
              <span className="flex min-w-0 items-start gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {selectionError}
              </span>
              <button
                type="button"
                className="shrink-0 font-semibold underline"
                onClick={() => {
                  setSelectionError(null);
                  syncSyllabusParam(null);
                }}
              >
                Dismiss
              </button>
            </div>
          ) : null}

          {selectedDocument && !pickerOpen ? (
            <div
              data-testid="selected-syllabus"
              className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#FCFBF8] p-3.5"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-[#FEF2F2] text-[#DC2626]">
                  <FileText className="size-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="break-words text-sm font-semibold text-[#28384B]">
                      {documentSubject(selectedDocument)}
                    </p>
                    <SyllabusStatusBadge status={statusOf(selectedDocument)} />
                  </div>
                  <p className="mt-1 text-xs leading-5 text-[#64748B]">
                    {selectedDocument.course_code ? (
                      <span className="font-semibold text-[#414F60]">
                        {selectedDocument.course_code} ·{" "}
                      </span>
                    ) : null}
                    {documentUnitCount(selectedDocument)} units ·{" "}
                    {documentTopicCount(selectedDocument)} topics ·{" "}
                    <span className="break-all">
                      {selectedDocument.original_filename}
                    </span>
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <button
                    type="button"
                    className={cn(syllabusSecondaryClass, "min-h-9 px-3 py-1.5 text-xs")}
                    onClick={() => openPreview(selectedDocument)}
                  >
                    <Eye className="size-3.5" aria-hidden />
                    Preview
                  </button>
                  <button
                    type="button"
                    data-testid="change-syllabus"
                    className={cn(syllabusSecondaryClass, "min-h-9 px-3 py-1.5 text-xs")}
                    onClick={() => setPickerOpen(true)}
                  >
                    <RefreshCw className="size-3.5" aria-hidden />
                    Change syllabus
                  </button>
                </div>
              </div>

              {statusOf(selectedDocument) === "processing" ? (
                <div className="mt-3 flex flex-col gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs leading-5 text-[#92400E] sm:flex-row sm:items-center sm:justify-between">
                  <p>
                    This syllabus is still a draft. Open Preview to review the
                    extracted structure and confirm it before generating a paper.
                  </p>
                  <button
                    type="button"
                    data-testid="create-open-preview"
                    className={cn(
                      "inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#92400E] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#78350F] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#92400E]",
                    )}
                    onClick={() => openPreview(selectedDocument)}
                  >
                    Open Preview &amp; Confirm
                  </button>
                </div>
              ) : null}

              {statusOf(selectedDocument) === "failed" ? (
                <div
                  role="alert"
                  data-testid="create-extraction-failed"
                  className="mt-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs leading-5 text-[#B91C1C]"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <div className="min-w-0">
                      <p className="font-semibold">Extraction failed</p>
                      <p className="mt-0.5 break-words">
                        {selectedDocument.extraction_error ||
                          "No usable extracted structure was found for this syllabus."}
                      </p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {selectedDocument.file_available ? (
                          <button
                            type="button"
                            data-testid="create-retry-extraction"
                            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-[#DC2626] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#B91C1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DC2626] disabled:pointer-events-none disabled:opacity-50"
                            onClick={() => void handleRetryExtraction()}
                            disabled={busy !== "idle"}
                          >
                            {busy === "extracting" ? (
                              <Loader2
                                className="size-3.5 animate-spin motion-reduce:animate-none"
                                aria-hidden
                              />
                            ) : (
                              <RefreshCw className="size-3.5" aria-hidden />
                            )}
                            {busy === "extracting"
                              ? "Extracting PDF…"
                              : "Retry extraction"}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg bg-[#DC2626] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#B91C1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DC2626]"
                            onClick={handleUploadNew}
                          >
                            <UploadCloud className="size-3.5" aria-hidden />
                            Upload replacement PDF
                          </button>
                        )}
                        <button
                          type="button"
                          className="inline-flex min-h-9 items-center justify-center rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#28384B] transition hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-[#2563EB]"
                          onClick={() => openPreview(selectedDocument)}
                        >
                          Preview details
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="mt-4 space-y-3" data-testid="syllabus-picker">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#94A3B8]"
                  aria-hidden
                />
                <input
                  type="search"
                  data-testid="create-syllabus-search"
                  aria-label="Search existing syllabi"
                  placeholder="Search existing syllabi by subject or course code"
                  value={docSearch}
                  onChange={(event) => setDocSearch(event.target.value)}
                  className={cn(syllabusFieldClass, "pl-9")}
                />
              </div>

              {docsLoading ? (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-xs text-[#64748B]"
                >
                  <Loader2
                    className="size-4 animate-spin motion-reduce:animate-none"
                    aria-hidden
                  />
                  Loading your syllabi…
                </div>
              ) : docsError ? (
                <div
                  role="alert"
                  className="flex flex-col gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs leading-5 text-[#B91C1C] sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="flex min-w-0 items-start gap-2">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span className="break-words">{docsError}</span>
                  </span>
                  <button
                    type="button"
                    className="inline-flex min-h-8 shrink-0 items-center gap-1.5 self-start rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold text-[#28384B] hover:bg-[#F8FAFC] sm:self-auto"
                    onClick={retryDocs}
                  >
                    <RefreshCw className="size-3.5" aria-hidden />
                    Retry
                  </button>
                </div>
              ) : documents.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#FCFBF8] px-4 py-4 text-center">
                  <p className="text-sm font-semibold text-[#28384B]">
                    No syllabus uploaded yet.
                  </p>
                  <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-[#64748B]">
                    Upload a syllabus PDF to start creating question papers and study
                    materials.
                  </p>
                  <button
                    type="button"
                    className={cn(syllabusPrimaryClass, "mt-3 min-h-9 px-3 py-1.5 text-xs")}
                    onClick={handleUploadNew}
                  >
                    <UploadCloud className="size-4" aria-hidden />
                    Upload Syllabus
                  </button>
                </div>
              ) : filteredDocuments.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#FCFBF8] px-4 py-4 text-center">
                  <p className="text-xs text-[#64748B]">
                    No syllabi match your search.
                  </p>
                  <button
                    type="button"
                    className="mt-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline"
                    onClick={() => setDocSearch("")}
                  >
                    Clear search
                  </button>
                </div>
              ) : (
                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                  {filteredDocuments.map((document) => {
                    const status = statusOf(document);
                    const selected =
                      selectedDocument?.document_id === document.document_id;
                    return (
                      <button
                        key={document.document_id}
                        type="button"
                        data-testid="syllabus-option"
                        aria-pressed={selected}
                        onClick={() => selectDocument(document)}
                        className={cn(
                          "flex w-full items-start gap-3 rounded-lg border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]",
                          selected
                            ? "border-[#2563EB] bg-[#EFF6FF]"
                            : "border-[#E2E8F0] bg-white hover:border-[#CBD5E1] hover:bg-[#F8FAFC]",
                        )}
                      >
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#FEF2F2] text-[#DC2626]">
                          <FileText className="size-4" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="break-words text-sm font-semibold text-[#28384B]">
                              {documentSubject(document)}
                            </span>
                            <SyllabusStatusBadge status={status} />
                          </span>
                          <span className="mt-0.5 block text-xs leading-5 text-[#64748B]">
                            {document.course_code ? `${document.course_code} · ` : ""}
                            {documentUnitCount(document)} units ·{" "}
                            {documentTopicCount(document)} topics · Uploaded{" "}
                            {formatUploadDate(document.created_at) || "—"}
                          </span>
                          {status === "processing" ? (
                            <span className="mt-0.5 block text-[11px] leading-5 text-[#92400E]">
                              Draft — open Preview to review and confirm.
                            </span>
                          ) : null}
                          {status === "failed" ? (
                            <span className="mt-0.5 line-clamp-2 block text-[11px] leading-5 text-[#B91C1C]">
                              {document.extraction_error ||
                                "Extraction failed. Select to recover."}
                            </span>
                          ) : null}
                        </span>
                        {selected ? (
                          <CheckCircle2
                            className="mt-0.5 size-4 shrink-0 text-[#2563EB]"
                            aria-hidden
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
              {selectedDocument && pickerOpen ? (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-[#64748B]">
                    Currently selected:{" "}
                    <span className="font-semibold text-[#414F60]">
                      {documentSubject(selectedDocument)}
                    </span>
                  </p>
                  <button
                    type="button"
                    className={cn(syllabusSecondaryClass, "min-h-9 px-3 py-1.5 text-xs")}
                    onClick={() => setPickerOpen(false)}
                  >
                    Cancel
                  </button>
                </div>
              ) : null}
            </div>
          )}
        </section>

        {selectedReady && selectedDocument ? (
          <section
            data-testid="select-units-topics"
            className={cn(syllabusCardClass, "p-4 sm:p-5")}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-[#28384B]">
                  Select Units &amp; Topics
                </h2>
                <p className="mt-0.5 max-w-2xl text-xs leading-5 text-[#64748B]">
                  Reusing the extracted structure from your syllabus — no re-upload or
                  re-extraction. Unchecked content will not be used for generation.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  className={cn(syllabusSecondaryClass, "min-h-8 px-2.5 py-1 text-xs")}
                  onClick={() => setAllTopics(true)}
                >
                  Select all
                </button>
                <button
                  type="button"
                  className={cn(syllabusSecondaryClass, "min-h-8 px-2.5 py-1 text-xs")}
                  onClick={() => setAllTopics(false)}
                >
                  Deselect all
                </button>
              </div>
            </div>
            <div className="mt-4 space-y-2">
              {orderedUnits(selectedDocument).map((unit) => {
                const values = topicValues(unit.unit_number);
                const expanded = Boolean(expandedUnits[unit.unit_number]);
                return (
                  <div
                    key={unit.unit_number}
                    className="overflow-hidden rounded-lg border border-[#E2E8F0] bg-white"
                  >
                    <div className="flex flex-col gap-1.5 bg-[#F8FAFC] px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-2">
                      <button
                        type="button"
                        className="flex min-h-8 w-full min-w-0 items-center gap-2 text-left text-sm font-semibold text-[#28384B] focus-visible:outline-2 focus-visible:outline-[#2563EB] sm:w-auto sm:flex-1"
                        aria-expanded={expanded}
                        onClick={() =>
                          setExpandedUnits((current) => ({
                            ...current,
                            [unit.unit_number]: !current[unit.unit_number],
                          }))
                        }
                      >
                        {expanded ? (
                          <ChevronDown className="size-4 shrink-0 text-[#64748B]" aria-hidden />
                        ) : (
                          <ChevronRight className="size-4 shrink-0 text-[#64748B]" aria-hidden />
                        )}
                        <span className="min-w-0 flex-1 break-words">
                          Unit {unit.unit_number}: {unit.title || `Unit ${unit.unit_number}`}
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-xs font-normal text-[#64748B]">
                          ({values.length} selected)
                        </span>
                      </button>
                      <div className="flex shrink-0 gap-1 self-start pl-6 sm:self-auto sm:pl-0">
                        <button
                          type="button"
                          className="rounded-md px-2 py-1 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF] focus-visible:outline-2 focus-visible:outline-[#2563EB]"
                          onClick={() => setUnitTopics(unit.unit_number, true)}
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          className="rounded-md px-2 py-1 text-xs font-semibold text-[#64748B] hover:bg-[#F1F5F9] focus-visible:outline-2 focus-visible:outline-[#2563EB]"
                          onClick={() => setUnitTopics(unit.unit_number, false)}
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    {expanded ? (
                      <div className="space-y-3 border-t border-[#E2E8F0] bg-white px-4 py-3">
                        {(unit.topics || []).length === 0 ? (
                          <p className="text-xs text-[#64748B]">
                            No extracted topics in this unit.
                          </p>
                        ) : null}
                        {(unit.topics || []).map((topic) => (
                          <div key={topic.title}>
                            <label className="flex items-start gap-2 text-sm font-medium text-[#28384B]">
                              <input
                                type="checkbox"
                                className="mt-0.5 size-4 rounded border-[#CBD5E1] accent-[#2563EB]"
                                checked={values.includes(topic.title)}
                                onChange={() => toggleTopic(unit.unit_number, topic.title)}
                              />
                              <span className="min-w-0 break-words">{topic.title}</span>
                            </label>
                            <div className="ml-6 mt-1.5 grid gap-1.5 sm:grid-cols-2">
                              {(topic.subtopics || []).map((subtopic) => {
                                const value = `${topic.title}::${subtopic}`;
                                return (
                                  <label
                                    key={value}
                                    className="flex items-start gap-2 text-xs leading-5 text-[#414F60]"
                                  >
                                    <input
                                      type="checkbox"
                                      className="mt-0.5 size-3.5 rounded border-[#CBD5E1] accent-[#2563EB]"
                                      checked={values.includes(value)}
                                      onChange={() =>
                                        toggleTopic(unit.unit_number, value)
                                      }
                                    />
                                    <span className="min-w-0 break-words">{subtopic}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {selectedReady && selectedDocument ? (
          <section className={cn(syllabusCardClass, "p-4 sm:p-5")}>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-[#28384B]">
                  Question pattern
                </h2>
                <p className="mt-0.5 max-w-2xl text-xs leading-5 text-[#64748B]">
                  Set how many MCQs, 5-mark questions and 10-mark Either/Or pairs each
                  unit contributes. Either/Or alternatives share one question number and
                  count once.
                </p>
              </div>
              {savedPatterns.length > 0 ? (
                <div className="w-full space-y-1.5 sm:w-56">
                  <label
                    htmlFor="saved-pattern"
                    className="text-xs font-semibold text-[#28384B]"
                  >
                    Saved pattern
                  </label>
                  <select
                    id="saved-pattern"
                    value={selectedPatternId}
                    onChange={(event) => applySavedPattern(event.target.value)}
                    className={cn(syllabusFieldClass, "pr-8")}
                  >
                    <option value="">Custom (current)</option>
                    {savedPatterns.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · {item.max_marks} marks
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
            <div className="mt-4">
              <PatternEditor
                units={orderedUnits(selectedDocument).map((unit) => ({
                  number: unit.unit_number,
                  title: unit.title,
                }))}
                value={pattern}
                onChange={setPattern}
                disabled={busy !== "idle"}
              />
            </div>
          </section>
        ) : null}

        <section className={cn(syllabusCardClass, "p-4 sm:p-5")}>
          <div>
            <h2 className="text-base font-semibold text-[#28384B]">Exam details</h2>
            <p className="mt-0.5 max-w-2xl text-xs leading-5 text-[#64748B]">
              These details appear on the generated paper and answer key. Subject name
              and course code start from your selected syllabus and stay editable.
            </p>
          </div>

          <div className="mt-4">
            <Field
              label="Institution logo"
              hint="Optional · PNG, JPG/JPEG, WEBP · max 2 MB"
            >
              <input
                ref={logoInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(event) => {
                  acceptLogo(event.target.files?.[0] ?? null);
                  event.target.value = "";
                }}
              />
              {logo && logoPreview ? (
                <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                  <Image
                    src={logoPreview}
                    alt="Institution logo preview"
                    width={56}
                    height={56}
                    className="size-14 rounded-md border border-[#E2E8F0] bg-white object-contain p-1"
                    unoptimized
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[#28384B]">
                      {logo.name}
                    </p>
                    <p className="text-xs text-[#64748B]">
                      {(logo.size / 1024 / 1024).toFixed(2)} MB · logo selected
                    </p>
                  </div>
                  <button
                    type="button"
                    className={cn(syllabusSecondaryClass, "min-h-9 px-3 py-1.5 text-xs")}
                    onClick={() => logoInput.current?.click()}
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    className="grid size-9 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9] focus-visible:outline-2 focus-visible:outline-[#2563EB]"
                    onClick={removeLogo}
                    aria-label="Remove institution logo"
                  >
                    <X className="size-4" aria-hidden />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-lg border border-dashed border-[#CBD5E1] bg-[#FCFBF8] px-3 py-3 text-left transition hover:border-[#2563EB]/50 hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-[#2563EB]"
                  onClick={() => logoInput.current?.click()}
                >
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#EFF6FF] text-[#2563EB]">
                    <UploadCloud className="size-4" aria-hidden />
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-[#28384B]">
                      Upload a logo
                    </span>
                    <span className="block text-xs text-[#64748B]">
                      It will appear in paper and answer-key headers.
                    </span>
                  </span>
                </button>
              )}
            </Field>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Institution name" htmlFor="institution-name">
              <input
                id="institution-name"
                className={syllabusFieldClass}
                value={metadata.institution_name}
                onChange={(event) => setField("institution_name", event.target.value)}
                placeholder="University Examination Cell"
              />
            </Field>
            <Field label="Exam title" htmlFor="exam-title">
              <input
                id="exam-title"
                className={syllabusFieldClass}
                value={metadata.exam_title}
                onChange={(event) => setField("exam_title", event.target.value)}
                placeholder="End Semester Examination"
              />
            </Field>
            <Field label="Subject name" hint="Required" htmlFor="subject-name">
              <input
                id="subject-name"
                required
                className={syllabusFieldClass}
                value={metadata.subject_name}
                onChange={(event) => setField("subject_name", event.target.value)}
                placeholder="Data Structures and Algorithms"
              />
            </Field>
            <Field label="Course code" htmlFor="course-code">
              <input
                id="course-code"
                className={syllabusFieldClass}
                value={metadata.course_code}
                onChange={(event) => setField("course_code", event.target.value)}
                placeholder="CS301"
              />
            </Field>
            <Field label="Exam date" htmlFor="exam-date">
              <input
                id="exam-date"
                className={syllabusFieldClass}
                value={metadata.exam_date}
                onChange={(event) => setField("exam_date", event.target.value)}
                placeholder="10 Dec 2026"
              />
            </Field>
            <Field label="Duration" htmlFor="duration">
              <input
                id="duration"
                className={syllabusFieldClass}
                value={metadata.duration}
                onChange={(event) => setField("duration", event.target.value)}
                placeholder="3 Hours"
              />
            </Field>
            <div className="sm:col-span-2">
              <Field
                label="Difficulty"
                hint="Controls Bloom taxonomy levels (K1–K4)"
                htmlFor="difficulty"
              >
                <select
                  id="difficulty"
                  className={cn(syllabusFieldClass, "pr-8")}
                  value={metadata.difficulty}
                  onChange={(event) =>
                    setMetadata((current) => ({
                      ...current,
                      difficulty: event.target.value as Difficulty,
                    }))
                  }
                >
                  <option value="Easy">
                    Easy — recall and direct understanding (K1–K2)
                  </option>
                  <option value="Balanced">
                    Balanced — a spread of recall, understanding, and application
                    (K1–K4)
                  </option>
                  <option value="Hard">
                    Hard — application and analysis focus (K3–K4)
                  </option>
                </select>
              </Field>
            </div>
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3">
          <p className="text-xs leading-5 text-[#64748B]">
            Selected-unit total:{" "}
            <strong className="font-semibold text-[#28384B]">
              {selectedReady ? activeTotals.marks : 0}
            </strong>{" "}
            marks across{" "}
            <strong className="font-semibold text-[#28384B]">
              {selectedReady ? activeUnitCount : 0}
            </strong>{" "}
            units: Part A {selectedReady ? activeTotals.mcq : 0} × 1, Part B{" "}
            {selectedReady ? activeTotals.short : 0} × 5, Part C{" "}
            {selectedReady ? activeTotals.pairs : 0} × 10 (either/or counts once).
          </p>
          <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-1 text-[11px] font-semibold text-[#414F60]">
            {selectedPatternId ? "Saved pattern" : "Custom pattern"}
          </span>
        </div>

        {error ? (
          <div
            role="alert"
            data-testid="create-error"
            className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm leading-6 text-[#B91C1C]"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="break-words">{error}</span>
          </div>
        ) : null}

        <button
          type="submit"
          data-testid="create-generate-paper"
          disabled={busy !== "idle"}
          className={cn(syllabusPrimaryClass, "min-h-11 w-full text-sm")}
        >
          {busy === "idle" ? (
            <>
              <Sparkles className="size-4" aria-hidden />
              Generate Question Paper
              <ArrowRight className="size-4" aria-hidden />
            </>
          ) : (
            <>
              <Loader2
                className="size-4 animate-spin motion-reduce:animate-none"
                aria-hidden
              />
              {busy === "extracting"
                ? "Extracting PDF…"
                : "Starting unit-by-unit generation…"}
            </>
          )}
        </button>
      </form>

      {preview ? (
        <SyllabusPreviewSheet
          key={`${preview.document.document_id}:${preview.editing}:${preview.seq}`}
          document={preview.document}
          open
          startEditing={preview.editing}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setPreview(null);
          }}
          onChanged={(updated) => {
            applyUpdatedDocument(updated);
            setPreview((current) =>
              current ? { ...current, document: updated } : current,
            );
          }}
        />
      ) : null}
    </div>
  );
}
