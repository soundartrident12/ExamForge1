"use client";

import {
  AlertTriangle,
  Clock3,
  Loader2,
  Save,
  Sparkles,
  Timer,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import {
  StudyDocumentSelect,
  StudyEmpty,
  StudyError,
  StudyField,
  StudyLoading,
  UnitScopePicker,
  emptyScope,
  formatMinutes,
  formatStudyDate,
  studyButtonClass,
  studyInputClass,
  useStudyDate,
  useStudyDocuments,
} from "@/components/StudyUi";
import {
  deleteTimeAllocation,
  generateTimeAllocation,
  getTimeAllocations,
  updateTimeAllocation,
} from "@/lib/api";
import type { TimeAllocation, TimeAllocationItem } from "@/lib/types";

export default function TimeAllocationPage() {
  const { documents, loading: documentsLoading, error: documentsError } =
    useStudyDocuments();
  const { pushToast } = useToast();
  const [rows, setRows] = useState<TimeAllocation[]>([]);
  const [rowsLoading, setRowsLoading] = useState(true);
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<TimeAllocation | null>(null);
  const [draft, setDraft] = useState<TimeAllocationItem[]>([]);
  const [documentId, setDocumentId] = useState("");
  const [title, setTitle] = useState("");
  const [totalHours, setTotalHours] = useState(10);
  const [days, setDays] = useState(5);
  const [startDate, setStartDate] = useState("");
  const today = useStudyDate();
  const effectiveStartDate = startDate || today;
  const [scope, setScope] = useState(emptyScope());
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);

  const activeDocumentId = documentId || documents[0]?.document_id || "";
  const selectedDocument =
    documents.find((item) => item.document_id === activeDocumentId) ?? null;
  const defaultTitle = selectedDocument
    ? `${selectedDocument.subject_name || "Syllabus"} time budget`
    : "";

  useEffect(() => {
    let cancelled = false;
    void getTimeAllocations(100)
      .then((items) => {
        if (!cancelled) setRows(items);
      })
      .catch((loadError) => {
        if (!cancelled) {
          setRowsError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load time allocations.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setRowsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function select(row: TimeAllocation) {
    setSelected(row);
    setDraft(row.allocations.map((item) => ({ ...item })));
  }

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    if (!activeDocumentId) {
      pushToast("Choose a syllabus first.", "error");
      return;
    }
    setGenerating(true);
    try {
      const created = await generateTimeAllocation({
        document_id: activeDocumentId,
        title: title.trim() || defaultTitle || "Time allocation",
        total_hours: totalHours,
        days,
        start_date: effectiveStartDate,
        scope,
      });
      setRows((current) => [created, ...current]);
      select(created);
      pushToast("Time allocation generated and saved.", "success");
    } catch (generateError) {
      pushToast(
        generateError instanceof Error
          ? generateError.message
          : "Could not generate the allocation.",
        "error",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleSave() {
    if (!selected) return;
    const allocated = draft.reduce((sum, item) => sum + item.minutes, 0);
    const overage = allocated > selected.total_minutes;
    if (
      overage &&
      !window.confirm(
        `You allocated ${formatMinutes(allocated)} but only ${formatMinutes(
          selected.total_minutes,
        )} is available. Save the explicit overage anyway?`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const updated = await updateTimeAllocation(selected.id, {
        allocations: draft,
        allow_overage: overage,
      });
      setSelected(updated);
      setDraft(updated.allocations.map((item) => ({ ...item })));
      setRows((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      pushToast("Time allocation saved.", "success");
    } catch (saveError) {
      pushToast(
        saveError instanceof Error ? saveError.message : "Could not save the allocation.",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!selected) return;
    if (!window.confirm(`Delete “${selected.title}”? This cannot be undone.`)) return;
    try {
      await deleteTimeAllocation(selected.id);
      setRows((current) => current.filter((item) => item.id !== selected.id));
      setSelected(null);
      setDraft([]);
      pushToast("Time allocation deleted.", "success");
    } catch (deleteError) {
      pushToast(
        deleteError instanceof Error ? deleteError.message : "Could not delete.",
        "error",
      );
    }
  }

  const allocated = draft.reduce((sum, item) => sum + item.minutes, 0);
  const over = selected ? allocated > selected.total_minutes : false;
  const percent = selected
    ? Math.min(100, Math.round((allocated / selected.total_minutes) * 100))
    : 0;

  return (
    <RequireAuth>
      <DashboardShell
        title="Unit Time Allocation"
        description="Give each topic a realistic study budget, then adjust the minutes yourself. Source priorities are guidance, not exam predictions."
      >
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-foreground">
                <Timer className="h-4 w-4" />
              </span>
              <div>
                <h2 className="type-card-title text-foreground">Create a time budget</h2>
                <p className="text-xs text-muted-foreground">
                  Focused study, practice and spaced revision are included automatically.
                </p>
              </div>
            </div>
            {documentsError ? (
              <div className="mt-4">
                <StudyError message={documentsError} />
              </div>
            ) : documentsLoading ? (
              <StudyLoading label="Loading syllabus files…" />
            ) : (
              <form onSubmit={handleGenerate} className="mt-4 grid gap-3 lg:grid-cols-2">
                <StudyDocumentSelect
                  documents={documents}
                  value={activeDocumentId}
                  onChange={(id) => {
                    setDocumentId(id);
                    setScope(emptyScope());
                  }}
                />
                <StudyField label="Allocation title">
                  <input
                    className={studyInputClass}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder={defaultTitle || "Time allocation title"}
                    maxLength={160}
                  />
                </StudyField>
                <div className="grid gap-3 sm:grid-cols-3">
                  <StudyField label="Total hours">
                    <input
                      type="number"
                      min={0.5}
                      max={240}
                      step={0.5}
                      className={studyInputClass}
                      value={totalHours}
                      onChange={(event) => setTotalHours(Number(event.target.value))}
                    />
                  </StudyField>
                  <StudyField label="Days">
                    <input
                      type="number"
                      min={1}
                      max={90}
                      className={studyInputClass}
                      value={days}
                      onChange={(event) => setDays(Number(event.target.value))}
                    />
                  </StudyField>
                  <StudyField label="Start date">
                    <input
                      type="date"
                      className={studyInputClass}
                      value={effectiveStartDate}
                      onChange={(event) => setStartDate(event.target.value)}
                    />
                  </StudyField>
                </div>
                <div className="lg:col-span-2">
                  <UnitScopePicker
                    document={selectedDocument}
                    value={scope}
                    onChange={setScope}
                  />
                </div>
                <div className="lg:col-span-2">
                  <button type="submit" className={studyButtonClass} disabled={generating}>
                    {generating ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {generating ? "Allocating time…" : "Generate and save allocation"}
                  </button>
                </div>
              </form>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="type-card-title text-foreground">Saved allocations</h2>
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                {rows.length}
              </span>
            </div>
            {rowsError ? (
              <div className="mt-3">
                <StudyError message={rowsError} />
              </div>
            ) : rowsLoading ? (
              <StudyLoading label="Loading saved allocations…" />
            ) : rows.length === 0 ? (
              <div className="mt-3">
                <StudyEmpty
                  title="No time budgets yet"
                  description="Generate one above to see how your available hours are distributed across units."
                />
              </div>
            ) : (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {rows.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => select(row)}
                    className={`min-w-[200px] rounded-lg border p-3 text-left transition ${
                      selected?.id === row.id
                        ? "border-foreground bg-muted"
                        : "border-border bg-muted/40 hover:border-foreground/25"
                    }`}
                  >
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {row.title}
                    </span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      {formatMinutes(row.allocated_minutes)} /{" "}
                      {formatMinutes(row.total_minutes)}
                    </span>
                    <span className="mt-1 block text-[11px] text-foreground">
                      {formatStudyDate(row.start_date)} · {row.days} days
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {selected ? (
            <section className="rounded-lg border border-border bg-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="type-card-title text-foreground">{selected.title}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {formatStudyDate(selected.start_date)} · {selected.days} days ·{" "}
                    {formatMinutes(selected.total_minutes)} available
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={studyButtonClass}
                    onClick={() => void handleSave()}
                    disabled={saving}
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    Save allocation
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                    onClick={() => void handleDelete()}
                    aria-label="Delete allocation"
                    title="Delete allocation"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="mt-4 rounded-lg border border-border bg-muted/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock3 className="h-3.5 w-3.5 text-foreground" />
                    {formatMinutes(allocated)} allocated
                  </span>
                  <span>
                    {over
                      ? `${formatMinutes(allocated - selected.total_minutes)} over budget`
                      : `${formatMinutes(selected.total_minutes - allocated)} left`}
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className={`h-full rounded-full transition-all ${
                      over ? "bg-destructive" : "bg-foreground"
                    }`}
                    style={{ width: `${percent}%` }}
                  />
                </div>
              </div>

              {over ? (
                <p className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-xs leading-5 text-destructive">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  Allocated time exceeds the budget. Saving will ask you to confirm the
                  explicit overage.
                </p>
              ) : null}

              <div className="mt-4 space-y-2">
                {draft.map((item, index) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-border bg-card p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-foreground">
                          {item.topic_title}
                          {item.subtopic_title ? ` → ${item.subtopic_title}` : ""}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Unit {item.unit_number}
                          {item.unit_title ? ` · ${item.unit_title}` : ""} ·{" "}
                          {item.category} · {item.priority} priority
                        </p>
                        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                          {item.rationale}
                        </p>
                      </div>
                      <label className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                        Minutes
                        <input
                          type="number"
                          min={1}
                          max={1440}
                          className="mt-1 block w-24 rounded-md border border-input bg-background px-2 py-2 text-sm font-medium text-foreground outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                          value={item.minutes}
                          onChange={(event) =>
                            setDraft((current) =>
                              current.map((row, rowIndex) =>
                                rowIndex === index
                                  ? {
                                      ...row,
                                      minutes: Math.max(
                                        1,
                                        Number(event.target.value) || 1,
                                      ),
                                    }
                                  : row,
                              ),
                            )
                          }
                        />
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              {selected.warnings.length ? (
                <ul className="mt-3 space-y-1 text-[11px] leading-5 text-muted-foreground">
                  {selected.warnings.map((warning) => (
                    <li key={warning} className="flex items-start gap-1.5">
                      <span className="mt-1.5 h-1 w-1 rounded-full bg-foreground" />
                      {warning}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </div>
      </DashboardShell>
    </RequireAuth>
  );
}
