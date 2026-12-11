"use client";

import {
  Check,
  Circle,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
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
  formatStudyDate,
  studyButtonClass,
  studyInputClass,
  studySecondaryButtonClass,
  useStudyDate,
  useStudyDocuments,
} from "@/components/StudyUi";
import {
  deleteRevisionPlan,
  generateRevisionPlan,
  getRevisionPlans,
  updateRevisionItem,
} from "@/lib/api";
import type { RevisionItem, RevisionPlan } from "@/lib/types";

export default function RevisionPlannerPage() {
  const { documents, loading: documentsLoading, error: documentsError } =
    useStudyDocuments();
  const { pushToast } = useToast();
  const [rows, setRows] = useState<RevisionPlan[]>([]);
  const [rowsLoading, setRowsLoading] = useState(true);
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<RevisionPlan | null>(null);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [busyItem, setBusyItem] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  const [documentId, setDocumentId] = useState("");
  const [title, setTitle] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const today = useStudyDate();
  const defaultEndDate = useStudyDate(6);
  const effectiveStartDate = startDate || today;
  const effectiveEndDate = endDate || defaultEndDate;
  const [scope, setScope] = useState(emptyScope());

  const activeDocumentId = documentId || documents[0]?.document_id || "";
  const selectedDocument =
    documents.find((item) => item.document_id === activeDocumentId) ?? null;
  const defaultTitle = selectedDocument
    ? `${selectedDocument.subject_name || "Syllabus"} revision cycle`
    : "";

  useEffect(() => {
    let cancelled = false;
    void getRevisionPlans(100)
      .then((items) => {
        if (!cancelled) {
          setRows(items);
          const deepLink =
            typeof window === "undefined"
              ? null
              : new URLSearchParams(window.location.search).get("revision");
          if (deepLink) {
            const found = items.find((item) => item.id === deepLink);
            if (found) selectPlan(found);
          }
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setRowsError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load revision plans.",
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

  function selectPlan(plan: RevisionPlan) {
    setSelected(plan);
    setNotesDraft(
      Object.fromEntries(plan.items.map((item) => [item.id, item.notes || ""])),
    );
  }

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    if (!activeDocumentId) {
      pushToast("Choose a syllabus first.", "error");
      return;
    }
    if (effectiveEndDate < effectiveStartDate) {
      pushToast("The end date must be on or after the start date.", "error");
      return;
    }
    setGenerating(true);
    try {
      const created = await generateRevisionPlan({
        document_id: activeDocumentId,
        title: title.trim() || defaultTitle || "Revision plan",
        start_date: effectiveStartDate,
        end_date: effectiveEndDate,
        scope,
      });
      setRows((current) => [created, ...current]);
      selectPlan(created);
      pushToast("Revision plan generated and saved.", "success");
    } catch (generateError) {
      pushToast(
        generateError instanceof Error
          ? generateError.message
          : "Could not generate the revision plan.",
        "error",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleToggle(item: RevisionItem) {
    if (!selected) return;
    setBusyItem(item.id);
    try {
      const updated = await updateRevisionItem(selected.id, item.id, {
        completed: !item.completed,
      });
      selectPlan(updated);
      setRows((current) =>
        current.map((row) => (row.id === updated.id ? updated : row)),
      );
    } catch (updateError) {
      pushToast(
        updateError instanceof Error
          ? updateError.message
          : "Could not update the revision item.",
        "error",
      );
    } finally {
      setBusyItem(null);
    }
  }

  async function handleNoteSave(item: RevisionItem) {
    if (!selected) return;
    setBusyItem(item.id);
    try {
      const updated = await updateRevisionItem(selected.id, item.id, {
        notes: notesDraft[item.id]?.trim() || null,
      });
      selectPlan(updated);
      setRows((current) =>
        current.map((row) => (row.id === updated.id ? updated : row)),
      );
      pushToast("Revision note saved.", "success");
    } catch (updateError) {
      pushToast(
        updateError instanceof Error
          ? updateError.message
          : "Could not save the note.",
        "error",
      );
    } finally {
      setBusyItem(null);
    }
  }

  async function handleDelete() {
    if (!selected) return;
    if (!window.confirm(`Delete “${selected.title}”? This cannot be undone.`)) return;
    try {
      await deleteRevisionPlan(selected.id);
      setRows((current) => current.filter((item) => item.id !== selected.id));
      setSelected(null);
      pushToast("Revision plan deleted.", "success");
    } catch (deleteError) {
      pushToast(
        deleteError instanceof Error ? deleteError.message : "Could not delete.",
        "error",
      );
    }
  }

  const grouped = useMemo(() => {
    const groups = new Map<string, RevisionItem[]>();
    for (const item of selected?.items ?? []) {
      const list = groups.get(item.revision_date) ?? [];
      list.push(item);
      groups.set(item.revision_date, list);
    }
    return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right));
  }, [selected]);

  return (
    <RequireAuth>
      <DashboardShell
        title="Revision Planner"
        description="Create spaced review and practice passes across your topics. Tick items off as you recall them and keep notes for the next pass."
      >
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-foreground">
                <RefreshCw className="h-4 w-4" />
              </span>
              <div>
                <h2 className="type-card-title text-foreground">Create a revision cycle</h2>
                <p className="text-xs text-muted-foreground">
                  Review and practice passes are spread across the date window.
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
                <StudyField label="Revision plan title">
                  <input
                    className={studyInputClass}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder={defaultTitle || "Revision plan title"}
                    maxLength={160}
                  />
                </StudyField>
                <div className="grid gap-3 sm:grid-cols-2">
                  <StudyField label="Start date">
                    <input
                      type="date"
                      className={studyInputClass}
                      value={effectiveStartDate}
                      onChange={(event) => setStartDate(event.target.value)}
                    />
                  </StudyField>
                  <StudyField label="End date">
                    <input
                      type="date"
                      className={studyInputClass}
                      value={effectiveEndDate}
                      onChange={(event) => setEndDate(event.target.value)}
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
                    {generating ? "Building revision passes…" : "Generate and save revision plan"}
                  </button>
                </div>
              </form>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="type-card-title text-foreground">Saved revision plans</h2>
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                {rows.length}
              </span>
            </div>
            {rowsError ? (
              <div className="mt-3">
                <StudyError message={rowsError} />
              </div>
            ) : rowsLoading ? (
              <StudyLoading label="Loading revision plans…" />
            ) : rows.length === 0 ? (
              <div className="mt-3">
                <StudyEmpty
                  title="No revision plans yet"
                  description="Generate one above. Each topic gets review and practice passes you can tick off."
                />
              </div>
            ) : (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {rows.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => selectPlan(row)}
                    className={`min-w-[205px] rounded-lg border p-3 text-left transition ${
                      selected?.id === row.id
                        ? "border-foreground bg-muted"
                        : "border-border bg-muted/40 hover:border-foreground/25"
                    }`}
                  >
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {row.title}
                    </span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      {formatStudyDate(row.start_date)} → {formatStudyDate(row.end_date)}
                    </span>
                    <span className="mt-1 block text-[11px] text-foreground">
                      {row.completed_count}/{row.total_count} completed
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
                    {formatStudyDate(selected.start_date)} →{" "}
                    {formatStudyDate(selected.end_date)} · {selected.completed_count}/
                    {selected.total_count} complete
                  </p>
                </div>
                <button
                  type="button"
                  className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                  onClick={() => void handleDelete()}
                >
                  <Trash2 className="h-4 w-4" /> Delete
                </button>
              </div>

              <div className="mt-4 space-y-4">
                {grouped.map(([date, items]) => (
                  <div key={date}>
                    <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                      <RefreshCw className="h-3.5 w-3.5 text-foreground" />
                      {formatStudyDate(date)}
                    </h3>
                    <ul className="mt-2 space-y-2">
                      {items.map((item) => (
                        <li
                          key={item.id}
                          className={`rounded-lg border p-3 ${
                            item.completed
                              ? "border-border bg-muted/40"
                              : "border-border bg-card"
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <button
                              type="button"
                              onClick={() => void handleToggle(item)}
                              disabled={busyItem === item.id}
                              className="mt-0.5 text-foreground disabled:opacity-50"
                              aria-label={
                                item.completed
                                  ? "Mark revision item incomplete"
                                  : "Mark revision item complete"
                              }
                            >
                              {item.completed ? (
                                <Check className="h-5 w-5 rounded-full bg-foreground p-0.5 text-background" />
                              ) : (
                                <Circle className="h-5 w-5" />
                              )}
                            </button>
                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-sm font-semibold ${
                                  item.completed
                                    ? "text-muted-foreground line-through"
                                    : "text-foreground"
                                }`}
                              >
                                {item.topic_title}
                                {item.subtopic_title ? ` → ${item.subtopic_title}` : ""}
                              </p>
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                Unit {item.unit_number} · {item.kind}
                              </p>
                              {item.notes ? (
                                <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                                  {item.notes}
                                </p>
                              ) : null}
                            </div>
                          </div>
                          <div className="mt-2 flex items-end gap-1.5 border-t border-border pt-2">
                            <input
                              className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-2 text-xs text-foreground outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                              placeholder="What did you recall or miss?"
                              maxLength={500}
                              value={notesDraft[item.id] ?? ""}
                              onChange={(event) =>
                                setNotesDraft((current) => ({
                                  ...current,
                                  [item.id]: event.target.value,
                                }))
                              }
                            />
                            <button
                              type="button"
                              className={studySecondaryButtonClass}
                              onClick={() => void handleNoteSave(item)}
                              disabled={busyItem === item.id}
                            >
                              {busyItem === item.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </DashboardShell>
    </RequireAuth>
  );
}
