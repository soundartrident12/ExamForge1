"use client";

import {
  AlertTriangle,
  BookOpen,
  CalendarDays,
  Download,
  Eye,
  FileText,
  GraduationCap,
  Layers,
  Loader2,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import { DeleteSyllabusDialog } from "@/components/syllabus/DeleteSyllabusDialog";
import { SyllabusPreviewSheet } from "@/components/syllabus/SyllabusPreviewSheet";
import { SyllabusStatusBadge } from "@/components/syllabus/SyllabusStatusBadge";
import { useSyllabusUpload } from "@/components/syllabus/SyllabusUploadProvider";
import {
  EXAM_ACTION_CLASS,
  STUDY_ACTION_CLASS,
  documentSubject,
  documentTopicCount,
  documentUnitCount,
  formatUploadDate,
  isReady,
  statusOf,
  syllabusCardClass,
  syllabusFieldClass,
  syllabusPrimaryClass,
  syllabusSecondaryClass,
  upsertDocument,
} from "@/components/syllabus/shared";
import { useAuth } from "@/components/AuthProvider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { selectionStorageKey } from "@/context/StudySelectionContext";
import {
  downloadSyllabusFile,
  getDocumentOutline,
  getDocuments,
} from "@/lib/api";
import { allSelection } from "@/lib/studySelectionUtils";
import type { DocumentResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

type SortKey = "recent" | "subject";

interface PreviewState {
  document: DocumentResponse;
  editing: boolean;
  seq: number;
}

function SyllabusLibraryContent() {
  const router = useRouter();
  const { teacher } = useAuth();
  const { pushToast } = useToast();
  const { openUpload } = useSyllabusUpload();

  const [documents, setDocuments] = useState<DocumentResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("recent");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DocumentResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    getDocuments(100)
      .then((rows) => {
        if (!cancelled) {
          setDocuments(rows);
          setError(null);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your syllabus library.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  function retryLoad() {
    setLoading(true);
    setError(null);
    setReloadKey((value) => value + 1);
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

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    const rows = documents.filter((document) => {
      if (!query) return true;
      return (
        (document.subject_name || "").toLowerCase().includes(query) ||
        (document.course_code || "").toLowerCase().includes(query)
      );
    });
    return [...rows].sort((a, b) => {
      if (sort === "subject") {
        return documentSubject(a).localeCompare(documentSubject(b), undefined, {
          sensitivity: "base",
        });
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [documents, search, sort]);

  const searching = search.trim().length > 0;

  function openPreview(document: DocumentResponse, editing = false) {
    setPreview({
      document,
      editing,
      seq: (preview?.seq ?? 0) + 1,
    });
  }

  function handleUseInExam(document: DocumentResponse) {
    if (!isReady(document)) return;
    router.push(
      `/dashboard/create?syllabusId=${encodeURIComponent(document.document_id)}`,
    );
  }

  async function handleUseInStudy(document: DocumentResponse) {
    if (!isReady(document) || !teacher?.id || busyId) return;
    setBusyId(`${document.document_id}:study`);
    try {
      const outline = await getDocumentOutline(document.document_id);
      const ids = allSelection(outline);
      if (!ids.length) {
        pushToast("This syllabus has no extracted topics to study yet.", "error");
        return;
      }
      try {
        sessionStorage.setItem(
          selectionStorageKey(teacher.id),
          JSON.stringify({ documentId: document.document_id, ids }),
        );
      } catch {
        pushToast(
          "Could not save your study selection in this browser. Check storage permissions and try again.",
          "error",
        );
        return;
      }
      router.push("/study/planner");
    } catch (studyError) {
      pushToast(
        studyError instanceof Error
          ? studyError.message
          : "Could not prepare this syllabus for Study.",
        "error",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDownload(document: DocumentResponse) {
    if (!document.file_available || busyId) return;
    setBusyId(`${document.document_id}:download`);
    try {
      await downloadSyllabusFile(document.document_id);
    } catch (downloadError) {
      pushToast(
        downloadError instanceof Error
          ? downloadError.message
          : "Download failed.",
        "error",
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <DashboardShell
      academic
      title="Syllabus Library"
      description="Manage your syllabus documents for Exam and Study."
      actions={
        <button
          type="button"
          data-testid="library-upload-button"
          className={syllabusPrimaryClass}
          onClick={() => openUpload()}
        >
          <UploadCloud className="size-4" aria-hidden />
          Upload Syllabus
        </button>
      }
    >
      <div
        data-testid="library-info"
        className="mb-5 flex items-center gap-2.5 rounded-lg border border-[#DBEAFE] bg-[#EFF6FF] px-3.5 py-2.5 text-sm text-[#1E40AF]"
      >
        <Layers className="size-4 shrink-0" aria-hidden />
        <p>Upload once. Use your syllabus in both Exam and Study.</p>
      </div>

      {error ? (
        <div
          role="alert"
          data-testid="library-error"
          className="flex flex-col gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-5 text-sm text-[#B91C1C] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="font-semibold">Could not load your syllabus library.</p>
              <p className="mt-0.5 break-words text-xs leading-5 text-[#991B1B]">
                {error}
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="library-retry"
            className={cn(syllabusSecondaryClass, "shrink-0 self-start sm:self-auto")}
            onClick={retryLoad}
          >
            <RefreshCw className="size-4" aria-hidden />
            Retry
          </button>
        </div>
      ) : loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">
          {[1, 2, 3, 4, 5, 6].map((item) => (
            <div key={item} className={cn(syllabusCardClass, "p-4")}>
              <div className="flex items-start gap-3">
                <Skeleton className="size-11 rounded-lg" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
              <Skeleton className="mt-4 h-12 w-full rounded-lg" />
              <div className="mt-4 flex gap-2">
                <Skeleton className="h-9 flex-1 rounded-lg" />
                <Skeleton className="h-9 flex-1 rounded-lg" />
              </div>
            </div>
          ))}
          <span className="sr-only">Loading syllabi…</span>
        </div>
      ) : documents.length === 0 ? (
        <div
          data-testid="library-empty"
          className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-white px-6 py-14 text-center"
        >
          <span className="grid size-12 place-items-center rounded-full bg-[#EFF6FF] text-[#2563EB]">
            <BookOpen className="size-6" aria-hidden />
          </span>
          <h2 className="mt-4 text-base font-semibold text-[#28384B]">
            No syllabus uploaded yet.
          </h2>
          <p className="mt-1 max-w-md text-sm leading-6 text-[#64748B]">
            Upload a syllabus PDF to start creating question papers and study
            materials.
          </p>
          <button
            type="button"
            data-testid="library-empty-upload"
            className={cn(syllabusPrimaryClass, "mt-5")}
            onClick={() => openUpload()}
          >
            <UploadCloud className="size-4" aria-hidden />
            Upload Syllabus
          </button>
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-col gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#94A3B8]"
                aria-hidden
              />
              <input
                type="search"
                data-testid="library-search"
                aria-label="Search by subject or course code"
                placeholder="Search by subject or course code"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className={cn(syllabusFieldClass, "pl-9")}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
              <p
                data-testid="library-count"
                aria-live="polite"
                className="whitespace-nowrap px-1 text-xs font-medium text-[#64748B]"
              >
                {filtered.length} {filtered.length === 1 ? "syllabus" : "syllabi"}
                {searching ? ` of ${documents.length}` : ""}
              </p>
              <label className="flex items-center gap-2 text-xs font-medium text-[#64748B]">
                <span className="whitespace-nowrap">Sort</span>
                <select
                  data-testid="library-sort"
                  aria-label="Sort syllabi"
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SortKey)}
                  className={cn(syllabusFieldClass, "min-h-9 w-auto py-1.5 pr-8")}
                >
                  <option value="recent">Recently uploaded</option>
                  <option value="subject">Subject (A–Z)</option>
                </select>
              </label>
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#CBD5E1] bg-white px-6 py-12 text-center">
              <span className="grid size-11 place-items-center rounded-full bg-[#F1F5F9] text-[#64748B]">
                <Search className="size-5" aria-hidden />
              </span>
              <p className="mt-3 text-sm font-semibold text-[#28384B]">
                No syllabi match your search.
              </p>
              <p className="mt-1 text-xs text-[#64748B]">
                Try a different subject name or course code.
              </p>
              <button
                type="button"
                className={cn(syllabusSecondaryClass, "mt-4")}
                onClick={() => setSearch("")}
              >
                Clear search
              </button>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filtered.map((document) => {
                const status = statusOf(document);
                const ready = status === "ready";
                const units = documentUnitCount(document);
                const topics = documentTopicCount(document);
                const downloaded =
                  busyId === `${document.document_id}:download`;
                const studying = busyId === `${document.document_id}:study`;
                const errorText =
                  document.extraction_error ||
                  "Extraction failed. Open Preview to retry.";

                return (
                  <article
                    key={document.document_id}
                    data-testid="syllabus-card"
                    data-document-id={document.document_id}
                    data-status={status}
                    className={cn(
                      syllabusCardClass,
                      "flex flex-col p-4 transition hover:border-[#CBD5E1]",
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-[#FEF2F2] text-[#DC2626]">
                        <FileText className="size-5" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h2 className="break-words text-base font-semibold leading-snug text-[#28384B]">
                          {documentSubject(document)}
                        </h2>
                        <p
                          className="mt-0.5 truncate text-xs text-[#64748B]"
                          title={document.original_filename}
                        >
                          {document.original_filename}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <SyllabusStatusBadge status={status} />
                          {document.course_code ? (
                            <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-semibold text-[#414F60]">
                              {document.course_code}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            data-testid="syllabus-menu"
                            aria-label={`More actions for ${documentSubject(document)}`}
                            className="grid size-9 shrink-0 place-items-center rounded-lg text-[#64748B] transition hover:bg-[#F1F5F9] hover:text-[#28384B] focus-visible:outline-2 focus-visible:outline-[#2563EB]"
                          >
                            <MoreHorizontal className="size-5" aria-hidden />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          className="z-[60] border-[#E2E8F0] bg-white text-[#28384B]"
                        >
                          <DropdownMenuItem
                            onSelect={() => openPreview(document, true)}
                          >
                            <Pencil aria-hidden />
                            Rename / Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={!document.file_available || Boolean(busyId)}
                            onSelect={() => void handleDownload(document)}
                          >
                            {downloaded ? (
                              <Loader2
                                className="animate-spin motion-reduce:animate-none"
                                aria-hidden
                              />
                            ) : (
                              <Download aria-hidden />
                            )}
                            Download PDF
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            disabled={Boolean(busyId)}
                            onSelect={() => setDeleteTarget(document)}
                          >
                            <Trash2 aria-hidden />
                            Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    <dl className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-xs">
                      <div className="min-w-0">
                        <dt className="text-[11px] text-[#64748B]">Extracted</dt>
                        <dd className="mt-0.5 font-semibold text-[#28384B]">
                          {units} {units === 1 ? "unit" : "units"} · {topics}{" "}
                          {topics === 1 ? "topic" : "topics"}
                        </dd>
                      </div>
                      <div className="min-w-0 border-l border-[#E2E8F0] pl-3">
                        <dt className="flex items-center gap-1 text-[11px] text-[#64748B]">
                          <CalendarDays className="size-3" aria-hidden />
                          Uploaded
                        </dt>
                        <dd className="mt-0.5 font-semibold text-[#28384B]">
                          {formatUploadDate(document.created_at) || "—"}
                        </dd>
                      </div>
                    </dl>

                    {status === "processing" ? (
                      <p className="mt-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-2 text-xs leading-5 text-[#92400E]">
                        Review and confirm this draft in Preview to use it in Exam and
                        Study.
                      </p>
                    ) : null}
                    {status === "failed" ? (
                      <p
                        className="mt-2 line-clamp-3 break-words rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-2 text-xs leading-5 text-[#B91C1C]"
                        title={errorText}
                      >
                        {errorText}
                      </p>
                    ) : null}

                    <div className="mt-4 flex flex-wrap gap-2 border-t border-[#E2E8F0] pt-3">
                      <button
                        type="button"
                        data-testid="use-in-exam"
                        className={cn(
                          "inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50",
                          EXAM_ACTION_CLASS,
                        )}
                        disabled={!ready}
                        title={
                          ready
                            ? "Create a question paper from this syllabus"
                            : "Confirm this syllabus in Preview before using it in Exam"
                        }
                        onClick={() => handleUseInExam(document)}
                      >
                        <FileText className="size-3.5" aria-hidden />
                        Use in Exam
                      </button>
                      <button
                        type="button"
                        data-testid="use-in-study"
                        className={cn(
                          "inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:opacity-50",
                          STUDY_ACTION_CLASS,
                        )}
                        disabled={!ready || Boolean(busyId)}
                        title={
                          ready
                            ? "Start studying this syllabus"
                            : "Confirm this syllabus in Preview before using it in Study"
                        }
                        onClick={() => void handleUseInStudy(document)}
                      >
                        {studying ? (
                          <Loader2
                            className="size-3.5 animate-spin motion-reduce:animate-none"
                            aria-hidden
                          />
                        ) : (
                          <GraduationCap className="size-3.5" aria-hidden />
                        )}
                        {studying ? "Opening…" : "Use in Study"}
                      </button>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        data-testid="preview-syllabus"
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-1 text-xs font-semibold text-[#1D4ED8] transition hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
                        onClick={() => openPreview(document)}
                      >
                        <Eye className="size-3.5" aria-hidden />
                        Preview
                      </button>
                      <span className="text-[11px] text-[#64748B]">
                        {document.page_count
                          ? `${document.page_count} ${document.page_count === 1 ? "page" : "pages"}`
                          : ""}
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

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
            setDocuments((current) => upsertDocument(current, updated));
            setPreview((current) =>
              current ? { ...current, document: updated } : current,
            );
          }}
        />
      ) : null}

      <DeleteSyllabusDialog
        open={Boolean(deleteTarget)}
        document={deleteTarget}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDeleteTarget(null);
        }}
        onDeleted={(documentId) => {
          setDocuments((current) =>
            current.filter((item) => item.document_id !== documentId),
          );
          pushToast("Syllabus deleted.", "success");
        }}
      />
    </DashboardShell>
  );
}

export default function SyllabusPage() {
  return (
    <RequireAuth>
      <SyllabusLibraryContent />
    </RequireAuth>
  );
}
