"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { AlertCircle, Loader2 } from "lucide-react";

export interface DeleteConfirmDialogProps {
  open: boolean;
  title: string;
  itemName: string;
  deleting: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function DeleteConfirmDialog({
  open,
  title,
  itemName,
  deleting,
  error,
  onCancel,
  onConfirm,
}: DeleteConfirmDialogProps) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !deleting) {
          onCancel();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[1px]" />
        <Dialog.Content
          onEscapeKeyDown={(event) => {
            if (deleting) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (deleting) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (deleting) event.preventDefault();
          }}
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-white p-6 shadow-xl focus:outline-none"
        >
          <Dialog.Title className="text-base font-semibold text-[#0F172A]">
            {title}
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-sm leading-6 text-[#475569]">
            Are you sure you want to delete{" "}
            <span className="font-semibold text-[#0F172A]">&ldquo;{itemName}&rdquo;</span>?
          </Dialog.Description>
          <p className="mt-1 text-xs text-[#64748B]">
            This action cannot be undone.
          </p>

          {error ? (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : null}

          <div className="mt-5 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onCancel}
              disabled={deleting}
              className="inline-flex h-9 items-center justify-center rounded-md border border-[#E2E8F0] bg-white px-4 text-xs font-medium text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={deleting}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md bg-[#DC2626] px-4 text-xs font-medium text-white transition hover:bg-[#B91C1C] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {deleting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Deleting...
                </>
              ) : (
                "Delete"
              )}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
