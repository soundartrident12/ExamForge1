"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Loader2, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { deleteSyllabus, errorDependencies } from "@/lib/api";
import type { DocumentResponse, SyllabusDependency } from "@/lib/types";
import {
  documentSubject,
  syllabusSecondaryClass,
} from "@/components/syllabus/shared";
import { cn } from "@/lib/utils";

interface DeleteSyllabusDialogProps {
  document: DocumentResponse | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: (documentId: string) => void;
  onBlocked?: (dependencies: SyllabusDependency[]) => void;
}

export function DeleteSyllabusDialog(props: DeleteSyllabusDialogProps) {
  if (!props.open || !props.document) return null;
  return (
    <DeleteSyllabusDialogBody
      key={props.document.document_id}
      {...props}
      document={props.document}
    />
  );
}

function DeleteSyllabusDialogBody({
  document,
  open,
  onOpenChange,
  onDeleted,
  onBlocked,
}: DeleteSyllabusDialogProps & { document: DocumentResponse }) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dependencies, setDependencies] = useState<SyllabusDependency[]>([]);

  const subject = documentSubject(document);
  const blocked = dependencies.length > 0;

  async function handleDelete() {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteSyllabus(document.document_id);
      onDeleted(document.document_id);
      onOpenChange(false);
    } catch (deleteError) {
      const found = errorDependencies(deleteError);
      const message =
        deleteError instanceof Error
          ? deleteError.message
          : "Could not delete this syllabus.";
      setError(message);
      if (found.length) {
        setDependencies(found);
        onBlocked?.(found);
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && deleting) return;
        onOpenChange(nextOpen);
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[110] bg-black/40" />
        <Dialog.Content
          data-testid="delete-syllabus-dialog"
          onEscapeKeyDown={(event) => {
            if (deleting) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (deleting) event.preventDefault();
          }}
          className="fixed left-1/2 top-1/2 z-[120] max-h-[min(85dvh,640px)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-xl focus:outline-none"
        >
          <Dialog.Title className="text-base font-semibold text-[#28384B]">
            Delete syllabus?
          </Dialog.Title>

          {blocked ? (
            <>
              <Dialog.Description className="mt-2 text-sm leading-6 text-[#414F60]">
                <span className="font-semibold text-[#28384B]">
                  &ldquo;{subject}&rdquo;
                </span>{" "}
                is still used by existing work, so it cannot be deleted. Nothing was
                deleted.
              </Dialog.Description>
              <div className="mt-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3">
                <p className="flex items-start gap-2 text-sm font-semibold text-[#B91C1C]">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  Used by
                </p>
                <ul
                  data-testid="delete-dependency-list"
                  className="mt-2 space-y-1 pl-6 text-sm text-[#991B1B]"
                >
                  {dependencies.map((item) => (
                    <li key={item.key} className="list-disc">
                      {item.label}{" "}
                      <span className="font-semibold">({item.count})</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 pl-6 text-xs leading-5 text-[#991B1B]">
                  Remove or reassign those items first. Syllabi with existing
                  question papers, study plans or generated content are never
                  cascade-deleted.
                </p>
              </div>
              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  className={cn(syllabusSecondaryClass)}
                  onClick={() => onOpenChange(false)}
                >
                  Close
                </button>
              </div>
            </>
          ) : (
            <>
              <Dialog.Description className="mt-2 text-sm leading-6 text-[#414F60]">
                Delete{" "}
                <span className="font-semibold text-[#28384B]">
                  &ldquo;{subject}&rdquo;
                </span>
                ? This removes the uploaded PDF and its extracted units, topics and
                subtopics from your library. This action cannot be undone.
              </Dialog.Description>

              {document && !document.file_available ? (
                <p className="mt-2 text-xs leading-5 text-[#64748B]">
                  The stored PDF is already missing, so only the library record will
                  be removed.
                </p>
              ) : null}

              {error ? (
                <div
                  role="alert"
                  className="mt-3 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs leading-5 text-[#B91C1C]"
                >
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>{error}</span>
                </div>
              ) : null}

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  data-testid="delete-syllabus-cancel"
                  onClick={() => onOpenChange(false)}
                  disabled={deleting}
                  className={cn(syllabusSecondaryClass)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="delete-syllabus-confirm"
                  onClick={() => void handleDelete()}
                  disabled={deleting}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#DC2626] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#B91C1C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#DC2626] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {deleting ? (
                    <>
                      <Loader2
                        className="size-4 animate-spin motion-reduce:animate-none"
                        aria-hidden
                      />
                      Deleting…
                    </>
                  ) : (
                    "Delete"
                  )}
                </button>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
