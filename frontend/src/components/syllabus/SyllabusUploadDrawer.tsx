"use client";

import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertTriangle,
  FileText,
  Loader2,
  RefreshCw,
  UploadCloud,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ToastProvider";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { ApiError, confirmSyllabus, updateSyllabus, uploadSyllabus } from "@/lib/api";
import type { DocumentResponse } from "@/lib/types";
import { SyllabusPreviewPanel } from "@/components/syllabus/SyllabusPreviewPanel";
import {
  draftDiff,
  draftFromDocument,
  draftIssues,
  formatFileSize,
  isReady,
  notifySyllabusUpdated,
  syllabusFieldClass,
  syllabusPrimaryClass,
  syllabusSecondaryClass,
  type SyllabusDraft,
  type SyllabusUploadOptions,
} from "@/components/syllabus/shared";
import { cn } from "@/lib/utils";

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

type Stage = "form" | "review";
type Busy = "idle" | "uploading" | "saving" | "confirming";

function createUploadToken(): string {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch {
    // Fall through to the non-crypto identifier.
  }
  return `upload-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function SyllabusUploadDrawer({
  options,
  onClose,
}: {
  options: SyllabusUploadOptions;
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const busyRef = useRef(false);
  const tokenRef = useRef<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const initialSubject = options.initialSubject || "";
  const initialCourseCode = options.initialCourseCode || "";

  const [stage, setStage] = useState<Stage>("form");
  const [subject, setSubject] = useState(initialSubject);
  const [courseCode, setCourseCode] = useState(initialCourseCode);
  const [file, setFile] = useState<File | null>(null);
  const [document, setDocument] = useState<DocumentResponse | null>(null);
  const [draft, setDraft] = useState<SyllabusDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftPersisted, setDraftPersisted] = useState(false);
  const [busy, setBusy] = useState<Busy>("idle");
  const [dragging, setDragging] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
    };
  }, []);

  function setBusyState(next: Busy) {
    busyRef.current = next !== "idle";
    setBusy(next);
  }

  const formDirty =
    !!file ||
    subject !== initialSubject ||
    courseCode !== initialCourseCode;
  const reviewDirty =
    stage === "review" &&
    !!document &&
    ((!isReady(document) && busy !== "saving" && busy !== "confirming") ||
      (!!draft && draftDiff(document, draft) !== null));
  const isDirty = formDirty || reviewDirty;

  function requestClose() {
    if (busy === "saving" || busy === "confirming") return;
    if (isDirty || busy === "uploading") {
      setDiscardOpen(true);
      return;
    }
    onClose();
  }

  function confirmDiscard() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    busyRef.current = false;
    setBusy("idle");
    setDiscardOpen(false);
    onClose();
  }

  function handleCancel() {
    if (busy === "uploading") {
      controllerRef.current?.abort();
      controllerRef.current = null;
      setBusyState("idle");
      setError(
        "Upload cancelled. Your selected file is still here so you can try again.",
      );
      return;
    }
    if (busy === "saving" || busy === "confirming") return;
    requestClose();
  }

  function acceptFile(candidate: File | null) {
    if (busyRef.current) return;
    setError(null);
    if (!candidate) return;
    const filename = candidate.name || "syllabus.pdf";
    if (!filename.toLowerCase().endsWith(".pdf")) {
      setError("Please choose a PDF file.");
      return;
    }
    if (
      candidate.type &&
      candidate.type !== "application/pdf" &&
      candidate.type !== "application/x-pdf"
    ) {
      setError("Please choose a PDF file.");
      return;
    }
    if (candidate.size === 0) {
      setError("The selected PDF is empty.");
      return;
    }
    if (candidate.size > MAX_UPLOAD_BYTES) {
      setError("That PDF is larger than 25 MB. Please upload a smaller file.");
      return;
    }
    setFile(candidate);
    setDocument(null);
    setDraft(null);
    setStage("form");
  }

  function removeFile() {
    if (busyRef.current) return;
    setFile(null);
    setError(null);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function handleUpload() {
    if (busyRef.current) return;
    if (!subject.trim()) {
      setError("Enter the subject name.");
      return;
    }
    if (!file) {
      setError("Choose a syllabus PDF to upload.");
      return;
    }
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError("Please choose a PDF file.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError("That PDF is larger than 25 MB. Please upload a smaller file.");
      return;
    }
    setError(null);
    if (!tokenRef.current) tokenRef.current = createUploadToken();
    const token = tokenRef.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusyState("uploading");
    try {
      const uploaded = await uploadSyllabus(
        file,
        {
          subject_name: subject.trim(),
          course_code: courseCode.trim() || undefined,
        },
        { review: true, uploadToken: token, signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setDocument(uploaded);
      setDraft(draftFromDocument(uploaded));
      setStage("review");
      setBusyState("idle");
      notifySyllabusUpdated(uploaded);
    } catch (uploadError) {
      if (controller.signal.aborted) return;
      const message =
        uploadError instanceof Error
          ? uploadError.message
          : "Upload failed. Please try again.";
      // Extraction failures persist a recoverable draft keyed by the upload token.
      if (uploadError instanceof ApiError && uploadError.status === 422) {
        setDraftPersisted(true);
      }
      setError(message);
      setBusyState("idle");
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  async function handleConfirm() {
    if (busyRef.current || !document || !draft) return;
    const issues = draftIssues(draft, { includeStructure: true });
    if (issues.length) {
      setError(issues[0]);
      return;
    }
    setError(null);
    let current = document;
    try {
      const diff = draftDiff(current, draft);
      if (diff) {
        setBusyState("saving");
        current = await updateSyllabus(current.document_id, diff);
        setDocument(current);
        setDraft(draftFromDocument(current));
      }
      setBusyState("confirming");
      const ready = await confirmSyllabus(current.document_id);
      setDocument(ready);
      setDraft(draftFromDocument(ready));
      setBusyState("idle");
      pushToast("Syllabus saved and ready in Exam and Study.", "success");
      notifySyllabusUpdated(ready);
      options.onConfirmed?.(ready);
      onClose();
    } catch (confirmError) {
      const message =
        confirmError instanceof Error
          ? confirmError.message
          : "Could not save the syllabus. Please try again.";
      setError(message);
      setBusyState("idle");
      pushToast(message, "error");
    }
  }

  const structureEditable = !!draft && draft.units.length > 0;

  return (
    <>
      <Sheet
        open
        onOpenChange={(nextOpen) => {
          if (!nextOpen) requestClose();
        }}
      >
        <SheetContent
          side="right"
          className="z-[2147483600] h-dvh w-full max-w-none gap-0 overflow-hidden border-l border-[#E2E8F0] bg-[#FCFBF8] p-0 text-[#414F60] shadow-none sm:w-[460px] sm:max-w-[460px]"
        >
          <header className="shrink-0 border-b border-[#E2E8F0] bg-white px-5 py-5 pr-12">
            <SheetTitle className="text-lg font-semibold text-[#28384B]">
              {stage === "review" ? "Review extracted syllabus" : "Upload Syllabus"}
            </SheetTitle>
            <SheetDescription className="mt-1 text-sm leading-5 text-[#64748B]">
              {stage === "review"
                ? "Check the extracted structure, make supported edits, then confirm to use it in Exam and Study."
                : "Upload once. We extract units and topics for both Exam and Study."}
            </SheetDescription>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
            {stage === "form" ? (
              <div className="space-y-5">
                <label className="block text-sm font-semibold text-[#28384B]">
                  <span>
                    Subject name{" "}
                    <span className="text-xs font-normal text-[#64748B]">Required</span>
                  </span>
                  <input
                    data-testid="upload-subject"
                    className={cn(syllabusFieldClass, "mt-1.5")}
                    value={subject}
                    onChange={(event) => setSubject(event.target.value)}
                    placeholder="Data Structures and Algorithms"
                    maxLength={255}
                    autoFocus
                    disabled={busy === "uploading"}
                  />
                </label>
                <label className="block text-sm font-semibold text-[#28384B]">
                  <span>
                    Course code{" "}
                    <span className="text-xs font-normal text-[#64748B]">Optional</span>
                  </span>
                  <input
                    data-testid="upload-course-code"
                    className={cn(syllabusFieldClass, "mt-1.5")}
                    value={courseCode}
                    onChange={(event) => setCourseCode(event.target.value)}
                    placeholder="CS301"
                    maxLength={100}
                    disabled={busy === "uploading"}
                  />
                </label>

                <div>
                  <p className="mb-1.5 text-sm font-semibold text-[#28384B]">
                    Syllabus PDF{" "}
                    <span className="text-xs font-normal text-[#64748B]">Required</span>
                  </p>
                  <div
                    role="button"
                    tabIndex={busy === "uploading" ? -1 : 0}
                    aria-label="Upload syllabus PDF"
                    aria-disabled={busy === "uploading"}
                    data-testid="upload-dropzone"
                    onClick={() => {
                      if (busy !== "uploading") fileInput.current?.click();
                    }}
                    onKeyDown={(event) => {
                      if (
                        busy !== "uploading" &&
                        (event.key === "Enter" || event.key === " ")
                      ) {
                        event.preventDefault();
                        fileInput.current?.click();
                      }
                    }}
                    onDragEnter={(event) => {
                      event.preventDefault();
                      if (busy !== "uploading") setDragging(true);
                    }}
                    onDragOver={(event) => event.preventDefault()}
                    onDragLeave={(event) => {
                      event.preventDefault();
                      if (event.currentTarget === event.target) setDragging(false);
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      setDragging(false);
                      if (busy !== "uploading") {
                        acceptFile(event.dataTransfer.files?.[0] ?? null);
                      }
                    }}
                    className={cn(
                      "group relative cursor-pointer rounded-xl border-2 border-dashed p-5 text-center outline-none transition focus-visible:ring-2 focus-visible:ring-[#2563EB]",
                      busy === "uploading" && "cursor-not-allowed opacity-70",
                      dragging
                        ? "border-[#2563EB] bg-[#EFF6FF]"
                        : file
                          ? "border-[#E2E8F0] bg-white"
                          : "border-[#CBD5E1] bg-white hover:border-[#2563EB]/50 hover:bg-[#F8FAFC]",
                    )}
                  >
                    <input
                      ref={fileInput}
                      data-testid="upload-file-input"
                      type="file"
                      accept=".pdf,application/pdf"
                      className="sr-only"
                      disabled={busy === "uploading"}
                      onChange={(event) => {
                        acceptFile(event.target.files?.[0] ?? null);
                        event.target.value = "";
                      }}
                    />
                    {file ? (
                      <div className="flex items-center gap-3 text-left">
                        <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-[#FEE2E2] text-[#B91C1C]">
                          <FileText className="size-5" aria-hidden />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p
                            className="truncate text-sm font-semibold text-[#28384B]"
                            title={file.name}
                          >
                            {file.name}
                          </p>
                          <p className="text-xs text-[#64748B]">
                            {formatFileSize(file.size)} · PDF selected
                          </p>
                        </div>
                        <div
                          className="flex shrink-0 items-center gap-1"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <button
                            type="button"
                            className="rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#28384B] hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-[#2563EB] disabled:opacity-50"
                            onClick={() => fileInput.current?.click()}
                            disabled={busy === "uploading"}
                          >
                            Replace
                          </button>
                          <button
                            type="button"
                            className="grid size-8 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9] focus-visible:outline-2 focus-visible:outline-[#2563EB] disabled:opacity-50"
                            onClick={removeFile}
                            disabled={busy === "uploading"}
                            aria-label="Remove selected PDF"
                          >
                            <X className="size-4" aria-hidden />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <span className="mx-auto grid size-11 place-items-center rounded-xl bg-[#EFF6FF] text-[#2563EB] transition group-hover:-translate-y-0.5 motion-reduce:transition-none">
                          <UploadCloud className="size-5" aria-hidden />
                        </span>
                        <p className="text-sm font-semibold text-[#28384B]">
                          Drag and drop your PDF here, or browse
                        </p>
                        <p className="text-xs text-[#64748B]">
                          Selectable-text PDF · up to 25 MB
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {error ? (
                  <div
                    role="alert"
                    data-testid="upload-error"
                    className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-sm leading-6 text-[#B91C1C]"
                  >
                    <AlertTriangle className="mt-1 size-4 shrink-0" aria-hidden />
                    <div className="min-w-0">
                      <p>{error}</p>
                      {file ? (
                        <p className="mt-0.5 text-xs leading-5 text-[#7F1D1D]">
                          {draftPersisted
                            ? "Your selected file is still here. Retrying reuses the same syllabus draft, so no duplicate is created."
                            : "Your selected file is still here so you can try again."}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {busy === "uploading" ? (
                  <div
                    role="status"
                    className="flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm text-[#414F60]"
                  >
                    <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
                    Uploading PDF and extracting units and topics…
                  </div>
                ) : null}
              </div>
            ) : document && draft ? (
              <div className="space-y-4">
                <SyllabusPreviewPanel
                  document={document}
                  draft={draft}
                  onDraftChange={setDraft}
                  metadataEditable
                  structureEditable={structureEditable}
                  idPrefix="upload-review"
                />
                {error ? (
                  <div
                    role="alert"
                    data-testid="review-error"
                    className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-sm leading-6 text-[#B91C1C]"
                  >
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <span>{error}</span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <footer className="shrink-0 border-t border-[#E2E8F0] bg-white px-5 py-4">
            {stage === "form" ? (
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  className={cn(syllabusSecondaryClass, "w-full sm:w-auto")}
                  onClick={handleCancel}
                  disabled={busy === "saving" || busy === "confirming"}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="upload-submit"
                  className={cn(syllabusPrimaryClass, "w-full sm:w-auto")}
                  onClick={() => void handleUpload()}
                  disabled={busy === "uploading"}
                  aria-busy={busy === "uploading"}
                >
                  {busy === "uploading" ? (
                    <>
                      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                      Uploading &amp; extracting…
                    </>
                  ) : error && file ? (
                    <>
                      <RefreshCw className="size-4" aria-hidden />
                      Retry upload
                    </>
                  ) : (
                    <>
                      <UploadCloud className="size-4" aria-hidden />
                      Upload &amp; Extract
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  className={cn(syllabusSecondaryClass, "w-full sm:w-auto")}
                  onClick={handleCancel}
                  disabled={busy === "saving" || busy === "confirming"}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="confirm-save"
                  className={cn(syllabusPrimaryClass, "w-full sm:w-auto")}
                  onClick={() => void handleConfirm()}
                  disabled={busy === "saving" || busy === "confirming"}
                  aria-busy={busy === "saving" || busy === "confirming"}
                >
                  {busy === "saving" || busy === "confirming" ? (
                    <>
                      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                      {busy === "saving" ? "Saving changes…" : "Confirming…"}
                    </>
                  ) : (
                    "Confirm & Save"
                  )}
                </button>
              </div>
            )}
            {stage === "review" ? (
              <p className="mt-2 text-[11px] leading-5 text-[#64748B]">
                Confirming validates the extracted structure and makes this syllabus
                available in both Exam and Study.
              </p>
            ) : null}
          </footer>
        </SheetContent>
      </Sheet>

      <Dialog.Root open={discardOpen} onOpenChange={setDiscardOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[2147483646] bg-black/40" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[2147483647] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-xl border border-[#E2E8F0] bg-white p-5 shadow-xl focus:outline-none">
            <Dialog.Title className="text-base font-semibold text-[#28384B]">
              Discard upload?
            </Dialog.Title>
            <Dialog.Description className="mt-2 text-sm leading-6 text-[#414F60]">
              {busy === "uploading"
                ? "The upload is still in progress. Closing now cancels the request and clears your selected file."
                : stage === "review"
                  ? "This syllabus has not been confirmed yet. Its draft stays in the Syllabus Library, but any unsaved edits will be lost."
                  : "Your selected PDF and subject details will be cleared."}
            </Dialog.Description>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className={syllabusSecondaryClass}
                onClick={() => setDiscardOpen(false)}
              >
                Keep editing
              </button>
              <button
                type="button"
                className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#DC2626] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#B91C1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DC2626]"
                onClick={confirmDiscard}
              >
                Discard
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
