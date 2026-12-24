"use client";

import { AlertTriangle, Loader2, Sparkles } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { getDocuments } from "@/lib/api";
import { isReady, upsertDocument } from "@/components/syllabus/shared";
import type { DocumentResponse } from "@/lib/types";

export function formatStudyDate(value: string): string {
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatStudyDateTime(value: string): string {
  return new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatMinutes(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const rest = safe % 60;
  if (hours && rest) return `${hours}h ${rest}m`;
  if (hours) return `${hours}h`;
  return `${rest}m`;
}

const subscribeToNothing = () => () => {};

function isoDateWithOffset(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

/**
 * Hydration-safe "today" value. Prerendering returns an empty string and the
 * browser fills in the real local date after hydration, so `new Date()` is
 * never evaluated while the page is being prerendered.
 */
export function useStudyDate(offsetDays = 0): string {
  return useSyncExternalStore(
    subscribeToNothing,
    () => isoDateWithOffset(offsetDays),
    () => "",
  );
}

export function StudyLoading({ label = "Loading study workspace…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 rounded-lg border border-border bg-card px-5 py-14 text-sm text-muted-foreground">
      <Loader2 className="size-5 animate-spin" />
      {label}
    </div>
  );
}

export function StudyError({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function StudyEmpty({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-dashed border-border bg-card px-6 py-12 text-center">
      <span className="mx-auto grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
        <Sparkles className="size-5" />
      </span>
      <p className="mt-3 font-semibold text-foreground">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-muted-foreground">
        {description}
      </p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function StudyField({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block text-xs font-medium text-foreground">
      <span>{label}</span>
      {children}
      {hint ? (
        <span className="mt-1 block text-[11px] font-normal leading-5 text-muted-foreground">
          {hint}
        </span>
      ) : null}
    </label>
  );
}

export const studyInputClass =
  "mt-1.5 w-full rounded-md border border-input bg-background px-3 py-2.5 text-sm font-medium text-foreground shadow-xs outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20";

export const studyButtonClass =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50";

export const studySecondaryButtonClass =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50";

// Documents context for study workspace

interface StudyDocumentsContextValue {
  documents: DocumentResponse[];
  loading: boolean;
  error: string | null;
}

const StudyDocumentsContext = createContext<StudyDocumentsContextValue | null>(null);

export function StudyDocumentsProvider({ children, value }: { children: ReactNode; value: DocumentResponse[] }) {
  const [documents, setDocuments] = useState<DocumentResponse[]>(() =>
    value.filter((document) => isReady(document)),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const request = useRef<Promise<DocumentResponse[]> | null>(null);
  useEffect(() => {
    let cancelled = false;
    request.current ??= getDocuments(100);
    request.current
      .then((rows) => {
        if (!cancelled) {
          setDocuments(rows.filter((document) => isReady(document)));
          setError(null);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your syllabus files.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    function handleUpdated(event: Event) {
      const detail = (event as CustomEvent<DocumentResponse>).detail;
      if (!detail?.document_id) return;
      setDocuments((current) =>
        upsertDocument(current, detail)
          .filter((document) => isReady(document))
          .sort(
            (a, b) =>
              new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
          ),
      );
    }
    window.addEventListener("examforge:syllabus-updated", handleUpdated);
    return () =>
      window.removeEventListener("examforge:syllabus-updated", handleUpdated);
  }, []);

  return (
    <StudyDocumentsContext.Provider value={{ documents, loading, error }}>
      {children}
    </StudyDocumentsContext.Provider>
  );
}

export function useStudyDocumentsContext() {
  const context = useContext(StudyDocumentsContext);
  if (!context) {
    throw new Error("useStudyDocumentsContext must be used within a StudyDocumentsProvider");
  }
  return context;
}

export { StudyDocumentsContext };
