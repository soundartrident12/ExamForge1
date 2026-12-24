"use client";

import { AlertTriangle, FileUp, Loader2, RefreshCw } from "lucide-react";
import { useRef, useState } from "react";
import { useToast } from "@/components/ToastProvider";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { confirmSyllabus, extractSyllabus, updateSyllabus } from "@/lib/api";
import type { DocumentResponse } from "@/lib/types";
import { SyllabusPreviewPanel } from "@/components/syllabus/SyllabusPreviewPanel";
import { useSyllabusUpload } from "@/components/syllabus/SyllabusUploadProvider";
import {
  documentSubject,
  draftDiff,
  draftFromDocument,
  draftIssues,
  isReady,
  notifySyllabusUpdated,
  statusOf,
  syllabusPrimaryClass,
  syllabusSecondaryClass,
  type SyllabusDraft,
} from "@/components/syllabus/shared";
import { cn } from "@/lib/utils";

type Busy = "idle" | "saving" | "confirming" | "extracting";

interface SyllabusPreviewSheetProps {
  document: DocumentResponse | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  startEditing?: boolean;
  onChanged: (document: DocumentResponse) => void;
}

export function SyllabusPreviewSheet(props: SyllabusPreviewSheetProps) {
  if (!props.open || !props.document) return null;
  return (
    <SyllabusPreviewSheetBody
      key={`${props.document.document_id}:${props.startEditing ? "edit" : "view"}`}
      {...props}
      document={props.document}
    />
  );
}

function SyllabusPreviewSheetBody({
  document,
  open,
  onOpenChange,
  startEditing = false,
  onChanged,
}: SyllabusPreviewSheetProps & { document: DocumentResponse }) {
  const { pushToast } = useToast();
  const { openUpload } = useSyllabusUpload();
  const busyRef = useRef(false);
  const [current, setCurrent] = useState<DocumentResponse>(document);
  const [draft, setDraft] = useState<SyllabusDraft>(() =>
    draftFromDocument(document),
  );
  const [editingMetadata, setEditingMetadata] = useState(startEditing);
  const [busy, setBusy] = useState<Busy>("idle");
  const [error, setError] = useState<string | null>(null);

  function markBusy(next: Busy) {
    busyRef.current = next !== "idle";
    setBusy(next);
  }

  function applyUpdated(updated: DocumentResponse) {
    setCurrent(updated);
    setDraft(draftFromDocument(updated));
    onChanged(updated);
    notifySyllabusUpdated(updated);
  }

  function handleSheetOpenChange(nextOpen: boolean) {
    if (!nextOpen && busyRef.current) return;
    onOpenChange(nextOpen);
  }

  async function handleSaveEdits() {
    if (busyRef.current || !current || !draft) return;
    const editableStructure = statusOf(current) !== "ready" && draft.units.length > 0;
    const issues = draftIssues(draft, { includeStructure: editableStructure });
    if (issues.length) {
      setError(issues[0]);
      return;
    }
    const diff = draftDiff(current, draft);
    if (!diff) {
      setEditingMetadata(false);
      return;
    }
    setError(null);
    markBusy("saving");
    try {
      const updated = await updateSyllabus(current.document_id, diff);
      applyUpdated(updated);
      setEditingMetadata(false);
      pushToast("Syllabus details saved.", "success");
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "Could not save changes.",
      );
    } finally {
      markBusy("idle");
    }
  }

  async function handleConfirm() {
    if (busyRef.current || !current || !draft) return;
    const issues = draftIssues(draft, { includeStructure: true });
    if (issues.length) {
      setError(issues[0]);
      return;
    }
    setError(null);
    markBusy("saving");
    try {
      let latest = current;
      const diff = draftDiff(current, draft);
      if (diff) {
        latest = await updateSyllabus(current.document_id, diff);
        applyUpdated(latest);
      }
      markBusy("confirming");
      const ready = await confirmSyllabus(latest.document_id);
      applyUpdated(ready);
      pushToast("Syllabus saved and ready in Exam and Study.", "success");
      markBusy("idle");
      onOpenChange(false);
    } catch (confirmError) {
      setError(
        confirmError instanceof Error
          ? confirmError.message
          : "Could not confirm this syllabus.",
      );
      markBusy("idle");
    }
  }

  async function handleExtract() {
    if (busyRef.current || !current) return;
    if (!current.file_available) return;
    setError(null);
    markBusy("extracting");
    try {
      const extracted = await extractSyllabus(current.document_id);
      applyUpdated(extracted);
      pushToast("Syllabus extracted and ready in Exam and Study.", "success");
    } catch (extractError) {
      setError(
        extractError instanceof Error
          ? extractError.message
          : "Extraction failed. Please try again.",
      );
    } finally {
      markBusy("idle");
    }
  }

  function handleReplacePdf() {
    if (!current || busyRef.current) return;
    onOpenChange(false);
    openUpload({
      initialSubject: current.subject_name || undefined,
      initialCourseCode: current.course_code || undefined,
    });
  }

  const status = statusOf(current);
  const metadataEditable = status !== "ready" || editingMetadata;
  const structureEditable =
    (status === "processing" || status === "failed") && draft.units.length > 0;
  const hasChanges = draftDiff(current, draft) !== null;
  const working = busy !== "idle";

  return (
    <Sheet open={open} onOpenChange={handleSheetOpenChange}>
      <SheetContent
        side="right"
        className="z-[2147483600] h-dvh w-full max-w-none gap-0 overflow-hidden border-l border-[#E2E8F0] bg-[#FCFBF8] p-0 text-[#414F60] shadow-none sm:max-w-2xl"
      >
        <header className="shrink-0 border-b border-[#E2E8F0] bg-white px-5 py-5 pr-12">
          <SheetTitle className="text-lg font-semibold text-[#28384B]">
            Syllabus preview
          </SheetTitle>
          <SheetDescription className="mt-1 break-words text-sm leading-5 text-[#64748B]">
            {documentSubject(current)}
            {status === "processing"
              ? " · Review or rename extracted titles, then confirm."
              : status === "failed"
                ? " · Check the extraction error and recover this syllabus."
                : " · Review extracted structure and original PDF."}
          </SheetDescription>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          <div className="space-y-4">
            <SyllabusPreviewPanel
              key={`${current.document_id}:${status}`}
              document={current}
              draft={draft}
              onDraftChange={setDraft}
              metadataEditable={metadataEditable}
              structureEditable={metadataEditable && structureEditable}
              idPrefix="library-preview"
            />
            {error ? (
              <div
                role="alert"
                data-testid="preview-error"
                className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-sm leading-6 text-[#B91C1C]"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>{error}</span>
              </div>
            ) : null}
          </div>
        </div>

        <footer className="shrink-0 border-t border-[#E2E8F0] bg-white px-5 py-4">
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
            {status === "processing" ? (
              <>
                <button
                  type="button"
                  className={cn(syllabusSecondaryClass, "w-full sm:w-auto")}
                  onClick={() => handleSheetOpenChange(false)}
                  disabled={working}
                >
                  Close
                </button>
                <button
                  type="button"
                  data-testid="preview-confirm-save"
                  className={cn(syllabusPrimaryClass, "w-full sm:w-auto")}
                  onClick={() => void handleConfirm()}
                  disabled={working}
                  aria-busy={working}
                >
                  {working ? (
                    <>
                      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                      {busy === "saving" ? "Saving changes…" : "Confirming…"}
                    </>
                  ) : (
                    "Confirm & Save"
                  )}
                </button>
              </>
            ) : null}

            {status === "failed" ? (
              <>
                <button
                  type="button"
                  className={cn(syllabusSecondaryClass, "w-full sm:w-auto")}
                  onClick={() => handleSheetOpenChange(false)}
                  disabled={working}
                >
                  Close
                </button>
                {hasChanges ? (
                  <button
                    type="button"
                    className={cn(syllabusSecondaryClass, "w-full sm:w-auto")}
                    onClick={() => void handleSaveEdits()}
                    disabled={working}
                  >
                    {busy === "saving" ? (
                      <>
                        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                        Saving…
                      </>
                    ) : (
                      "Save changes"
                    )}
                  </button>
                ) : null}
                {current.file_available ? (
                  <button
                    type="button"
                    data-testid="preview-retry-extraction"
                    className={cn(syllabusPrimaryClass, "w-full sm:w-auto")}
                    onClick={() => void handleExtract()}
                    disabled={working}
                    aria-busy={busy === "extracting"}
                  >
                    {busy === "extracting" ? (
                      <>
                        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                        Extracting…
                      </>
                    ) : (
                      <>
                        <RefreshCw className="size-4" aria-hidden />
                        Retry extraction
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="preview-replace-pdf"
                    className={cn(syllabusPrimaryClass, "w-full sm:w-auto")}
                    onClick={handleReplacePdf}
                    disabled={working}
                  >
                    <FileUp className="size-4" aria-hidden />
                    Upload replacement PDF
                  </button>
                )}
              </>
            ) : null}

            {isReady(current) ? (
              editingMetadata ? (
                <>
                  <button
                    type="button"
                    className={cn(syllabusSecondaryClass, "w-full sm:w-auto")}
                    onClick={() => {
                      setEditingMetadata(false);
                      setDraft(draftFromDocument(current));
                      setError(null);
                    }}
                    disabled={working}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="preview-save-changes"
                    className={cn(syllabusPrimaryClass, "w-full sm:w-auto")}
                    onClick={() => void handleSaveEdits()}
                    disabled={working}
                    aria-busy={busy === "saving"}
                  >
                    {busy === "saving" ? (
                      <>
                        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
                        Saving…
                      </>
                    ) : (
                      "Save changes"
                    )}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className={cn(syllabusSecondaryClass, "w-full sm:w-auto")}
                    onClick={() => handleSheetOpenChange(false)}
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    data-testid="preview-edit-details"
                    className={cn(syllabusSecondaryClass, "w-full sm:w-auto")}
                    onClick={() => {
                      setDraft(draftFromDocument(current));
                      setError(null);
                      setEditingMetadata(true);
                    }}
                  >
                    Edit details
                  </button>
                </>
              )
            ) : null}
          </div>
        </footer>
      </SheetContent>
    </Sheet>
  );
}
