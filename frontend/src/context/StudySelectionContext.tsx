"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getDocumentOutline } from "@/lib/api";
import { useStudyDocumentsContext } from "@/components/StudyUi";
import { describeSelection, validateSelection, type Selection } from "@/lib/studySelectionUtils";
import type { DocumentOutline } from "@/lib/types";

const empty: Selection = { documentId: "", ids: [] };
export const selectionStorageKey = (userId: string) => "examforge:study-selection:v2:" + userId;

function readSelection(userId: string): Selection {
  try {
    const value = JSON.parse(sessionStorage.getItem(selectionStorageKey(userId)) || "null");
    if (typeof value?.documentId === "string" && Array.isArray(value.ids) && value.ids.every((id: unknown) => typeof id === "string")) return value;
  } catch { /* Storage is optional. */ }
  return empty;
}

type State = ReturnType<typeof describeSelection> & {
  documentId: string;
  documentSubject: string;
  ids: string[];
  outline: DocumentOutline | null;
  loading: boolean;
  error: string | null;
  loadOutline: (id: string) => Promise<DocumentOutline>;
  cancelOutline: (id: string) => void;
  applySelection: (selection: Selection, outline: DocumentOutline) => void;
};

const StudySelectionContext = createContext<State | null>(null);

export function StudySelectionProvider({ children, userId }: { children: ReactNode; userId: string }) {
  const { documents, loading: documentsLoading } = useStudyDocumentsContext();
  const [selection, setSelection] = useState<Selection>(empty);
  const [outline, setOutline] = useState<DocumentOutline | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const cache = useRef(new Map<string, Promise<DocumentOutline>>());
  const pending = useRef(new Map<string, AbortController>());
  const appliedVersion = useRef(0);

  const loadOutline = useCallback((id: string) => {
    const existing = cache.current.get(id);
    if (existing) return existing;
    const controller = new AbortController();
    pending.current.set(id, controller);
    const request = getDocumentOutline(id, controller.signal).then((data) => {
      if (pending.current.get(id) === controller) pending.current.delete(id);
      return data;
    }).catch((error) => {
      if (pending.current.get(id) === controller) {
        pending.current.delete(id);
        cache.current.delete(id);
      }
      throw error;
    });
    cache.current.set(id, request);
    return request;
  }, []);

  const cancelOutline = useCallback((id: string) => {
    const controller = pending.current.get(id);
    if (controller) {
      pending.current.delete(id);
      cache.current.delete(id);
      controller.abort();
    }
  }, []);

  const applySelection = useCallback((next: Selection, data: DocumentOutline) => {
    if (next.documentId !== data.document_id) return;
    appliedVersion.current += 1;
    const valid = { documentId: next.documentId, ids: validateSelection(data, next.ids) };
    setSelection(valid);
    setOutline(data);
    setError(null);
    setLoading(false);
    try { sessionStorage.setItem(selectionStorageKey(userId), JSON.stringify(valid)); } catch { /* Storage is optional. */ }
  }, [userId]);

  useEffect(() => {
    if (documentsLoading) return;
    let cancelled = false;
    const version = appliedVersion.current;
    const restore = async () => {
      const saved = readSelection(userId);
      if (!saved.documentId || !documents.some((document) => document.document_id === saved.documentId)) {
        if (!cancelled) {
          setLoading(false);
          try { sessionStorage.removeItem(selectionStorageKey(userId)); } catch { /* Storage is optional. */ }
        }
        return;
      }
      try {
        const data = await loadOutline(saved.documentId);
        if (!cancelled && version === appliedVersion.current) applySelection(saved, data);
      } catch (error) {
        if (!cancelled && version === appliedVersion.current) {
          setError(error instanceof Error ? error.message : "Unable to restore study material.");
          setLoading(false);
        }
      }
    };
    void restore();
    return () => { cancelled = true; };
  }, [userId, documents, documentsLoading, loadOutline, applySelection]);

  const document = documents.find((row) => row.document_id === selection.documentId);
  const currentOutline = document && outline?.document_id === selection.documentId ? outline : null;
  const detail = useMemo(() => describeSelection(currentOutline, selection.ids), [currentOutline, selection.ids]);
  const value: State = {
    ...detail, documentId: document?.document_id || "", documentSubject: document?.subject_name || document?.original_filename || "",
    ids: selection.ids, outline: currentOutline, loading, error, loadOutline, cancelOutline, applySelection,
  };
  return <StudySelectionContext.Provider value={value}>{children}</StudySelectionContext.Provider>;
}

export function useStudySelection() {
  const value = useContext(StudySelectionContext);
  if (!value) throw new Error("Study selection requires its workspace provider.");
  return value;
}
