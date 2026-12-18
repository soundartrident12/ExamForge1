"use client";

import { AlertTriangle, BookOpen, Loader2, Sparkles } from "lucide-react";
import Link from "next/link";
import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { getDocuments } from "@/lib/api";
import { useAuth } from "@/components/AuthProvider";
import type { DocumentResponse, StudyScope } from "@/lib/types";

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

export function emptyScope(): StudyScope {
  return { selected_units: [], selected_topics: {}, selected_subtopics: {} };
}

const subscribeToNothing = () => () => {};

function isoDateWithOffset(offsetDays: number): string {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString().slice(0, 10);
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

export function useStudyDocumentsContext() {
  const [documents, setDocuments] = useState<DocumentResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await getDocuments(100);
      setDocuments(rows);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Could not load your syllabus files.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  return { documents, loading, error, reload };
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

export function StudyDocumentSelect({
  documents,
  value,
  onChange,
  label = "Syllabus",
}: {
  documents: DocumentResponse[];
  value: string;
  onChange: (documentId: string) => void;
  label?: string;
}) {
  if (!documents.length) {
    return (
      <div className="rounded-lg border border-dashed border-border bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
        No syllabus uploaded yet.{" "}
        <Link href="/dashboard/create" className="font-semibold text-foreground underline">
          Upload one in the Exam workspace
        </Link>{" "}
        — STUDY reuses the same extracted units.
      </div>
    );
  }
  return (
    <StudyField label={label} hint="STUDY reuses your existing syllabus extraction.">
      <select
        className={studyInputClass}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Choose a syllabus…</option>
        {documents.map((document) => (
          <option key={document.document_id} value={document.document_id}>
            {document.subject_name || document.original_filename} ·{" "}
            {document.units.length} units
          </option>
        ))}
      </select>
    </StudyField>
  );
}

export function UnitScopePicker({
  document,
  value,
  onChange,
}: {
  document: DocumentResponse | null;
  value: StudyScope;
  onChange: (scope: StudyScope) => void;
}) {
  const selected = useMemo(() => new Set(value.selected_units), [value.selected_units]);
  if (!document) return null;

  function toggle(unitNumber: number) {
    const next = new Set(selected);
    if (next.has(unitNumber)) next.delete(unitNumber);
    else next.add(unitNumber);
    onChange({
      selected_units: [...next].sort((left, right) => left - right),
      selected_topics: {},
      selected_subtopics: {},
    });
  }

  return (
    <div className="rounded-lg border border-border bg-muted/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-[0.1em] text-muted-foreground">
          Units in scope
        </p>
        <button
          type="button"
          onClick={() => onChange(emptyScope())}
          className={`min-h-8 rounded-full px-3 py-1 text-[11px] font-medium transition ${
            selected.size === 0
              ? "bg-primary text-primary-foreground"
              : "border border-border bg-background text-muted-foreground hover:border-foreground/30"
          }`}
        >
          All units
        </button>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {document.units.map((unit) => {
          const active = selected.has(unit.unit_number);
          return (
            <button
              key={unit.unit_number}
              type="button"
              aria-pressed={active}
              onClick={() => toggle(unit.unit_number)}
              className={`min-h-8 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                active
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-background text-muted-foreground hover:border-foreground/30"
              }`}
            >
              Unit {unit.unit_number}
              {unit.title ? ` · ${unit.title}` : ""}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
        {selected.size
          ? `Only the ${selected.size} selected unit(s) will be used. Every topic inside them is included.`
          : "All units and topics are included."}{" "}
        <BookOpen className="inline size-3" />
      </p>
    </div>
  );
}

// Documents context for study workspace

interface StudyDocumentsContextValue {
  documents: DocumentResponse[];
  loading: boolean;
  error: string | null;
  refreshDocuments: () => Promise<() => void>;
}

const StudyDocumentsContext = createContext<StudyDocumentsContextValue | null>(null);

export function StudyDocumentsProvider({ children, value }: { children: ReactNode; value: DocumentResponse[] }) {
  const [documents, setDocuments] = useState<DocumentResponse[]>(value);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { teacher } = useAuth();

  const refreshDocuments = useCallback(async () => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    try {
      const rows = await getDocuments(100);
      if (!cancelled) {
        setDocuments(rows);
      }
    } catch (loadError) {
      if (!cancelled) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load your syllabus files.",
        );
      }
    } finally {
      if (!cancelled) setLoading(false);
    }
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch documents on mount and when teacher changes
  useEffect(() => {
    let cancelled = false;
    const loadDocuments = async () => {
      setLoading(true);
      try {
        const rows = await getDocuments(100);
        if (!cancelled) {
          setDocuments(rows);
          setError(null);
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your syllabus files.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    loadDocuments();
    return () => {
      cancelled = true;
    };
  }, [teacher]);

  return (
    <StudyDocumentsContext.Provider value={{ documents, loading, error, refreshDocuments }}>
      {children}
    </StudyDocumentsContext.Provider>
  );
}

// Export both names for backward compatibility
export { useStudyDocumentsContext as useStudyDocuments };
