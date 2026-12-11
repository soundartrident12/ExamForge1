"use client";

import {
  CalendarDays,
  Check,
  Circle,
  Clock3,
  Download,
  FileText,
  Loader2,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import Link from "next/link";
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
  formatMinutes,
  formatStudyDate,
  studyButtonClass,
  studyInputClass,
  studySecondaryButtonClass,
  useStudyDate,
  useStudyDocuments,
} from "@/components/StudyUi";
import {
  deleteStudyPlan,
  downloadStudyPlanFile,
  generateStudyPlan,
  getStudyPlan,
  getStudyPlans,
  updateStudyPlan,
  updateStudyTask,
} from "@/lib/api";
import type { StudyPlan, StudyPlanSummary, StudyPlanTask } from "@/lib/types";

interface TaskEdit {
  date: string;
  notes: string;
}

export default function StudyPlannerPage() {
  const { documents, loading: documentsLoading, error: documentsError } =
    useStudyDocuments();
  const { pushToast } = useToast();

  const [plans, setPlans] = useState<StudyPlanSummary[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [selected, setSelected] = useState<StudyPlan | null>(null);
  const [selectedLoading, setSelectedLoading] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);

  const [documentId, setDocumentId] = useState("");
  const [title, setTitle] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const today = useStudyDate();
  const defaultEndDate = useStudyDate(4);
  const effectiveStartDate = startDate || today;
  const effectiveEndDate = endDate || defaultEndDate;
  const [dailyHours, setDailyHours] = useState(2);
  const [scope, setScope] = useState(emptyScope());
  const [rename, setRename] = useState("");
  const [status, setStatus] = useState<StudyPlan["status"]>("active");
  const [taskEdits, setTaskEdits] = useState<Record<string, TaskEdit>>({});

  const activeDocumentId = documentId || documents[0]?.document_id || "";
  const selectedDocument =
    documents.find((item) => item.document_id === activeDocumentId) ?? null;
  const defaultTitle = selectedDocument
    ? `${selectedDocument.subject_name || "My subject"} study plan`
    : "";

  useEffect(() => {
    let cancelled = false;
    void getStudyPlans(100)
      .then((rows) => {
        if (cancelled) return;
        setPlans(rows);
        const deepLink =
          typeof window === "undefined"
            ? null
            : new URLSearchParams(window.location.search).get("plan");
        if (deepLink) {
          void openPlan(deepLink, false);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setPlansError(
            loadError instanceof Error ? loadError.message : "Could not load saved plans.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setPlansLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // openPlan is stable enough for this one-time deep-link read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function applySelected(plan: StudyPlan) {
    setSelected(plan);
    setRename(plan.title);
    setStatus(plan.status);
    setTaskEdits(
      Object.fromEntries(
        plan.tasks.map((task) => [
          task.id,
          { date: task.scheduled_date, notes: task.notes || "" },
        ]),
      ),
    );
  }

  async function openPlan(planId: string, scroll = true) {
    setSelectedLoading(true);
    try {
      const plan = await getStudyPlan(planId);
      applySelected(plan);
      if (scroll && typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          document.getElementById("selected-plan")?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          });
        });
      }
    } catch (openError) {
      pushToast(
        openError instanceof Error ? openError.message : "Could not open this plan.",
        "error",
      );
    } finally {
      setSelectedLoading(false);
    }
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
      const created = await generateStudyPlan({
        document_id: activeDocumentId,
        title: title.trim() || defaultTitle || "Study plan",
        start_date: effectiveStartDate,
        end_date: effectiveEndDate,
        daily_hours: dailyHours,
        scope,
      });
      const summary: StudyPlanSummary = created;
      setPlans((current) => [summary, ...current]);
      applySelected(created);
      pushToast("Study plan generated and saved.", "success");
      window.requestAnimationFrame(() => {
        document.getElementById("selected-plan")?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    } catch (generateError) {
      pushToast(
        generateError instanceof Error
          ? generateError.message
          : "Could not generate the study plan.",
        "error",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handlePlanSave() {
    if (!selected) return;
    setSavingPlan(true);
    try {
      const updated = await updateStudyPlan(selected.id, {
        title: rename.trim() || selected.title,
        status,
      });
      applySelected(updated);
      setPlans((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      pushToast("Plan changes saved.", "success");
    } catch (saveError) {
      pushToast(
        saveError instanceof Error ? saveError.message : "Could not save the plan.",
        "error",
      );
    } finally {
      setSavingPlan(false);
    }
  }

  async function handleTaskToggle(task: StudyPlanTask) {
    if (!selected) return;
    setBusyTaskId(task.id);
    try {
      const updated = await updateStudyTask(selected.id, task.id, {
        status: task.status === "completed" ? "pending" : "completed",
      });
      applySelected(updated);
      setPlans((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (taskError) {
      pushToast(
        taskError instanceof Error ? taskError.message : "Could not update the task.",
        "error",
      );
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleTaskSave(task: StudyPlanTask) {
    if (!selected) return;
    const edit = taskEdits[task.id];
    if (!edit) return;
    setBusyTaskId(task.id);
    try {
      const updated = await updateStudyTask(selected.id, task.id, {
        scheduled_date: edit.date,
        notes: edit.notes.trim() ? edit.notes : null,
      });
      applySelected(updated);
      setPlans((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      pushToast("Task saved.", "success");
    } catch (taskError) {
      pushToast(
        taskError instanceof Error ? taskError.message : "Could not save the task.",
        "error",
      );
    } finally {
      setBusyTaskId(null);
    }
  }

  async function handleDeletePlan() {
    if (!selected) return;
    if (!window.confirm(`Delete “${selected.title}”? This cannot be undone.`)) return;
    try {
      await deleteStudyPlan(selected.id);
      setPlans((current) => current.filter((item) => item.id !== selected.id));
      setSelected(null);
      pushToast("Study plan deleted.", "success");
    } catch (deleteError) {
      pushToast(
        deleteError instanceof Error ? deleteError.message : "Could not delete the plan.",
        "error",
      );
    }
  }

  async function handleDownload(format: "pdf" | "docx") {
    if (!selected) return;
    try {
      await downloadStudyPlanFile(selected.id, format);
      pushToast(`Plan ${format.toUpperCase()} downloaded.`, "success");
    } catch (downloadError) {
      pushToast(
        downloadError instanceof Error
          ? downloadError.message
          : "Could not download the plan.",
        "error",
      );
    }
  }

  const groupedTasks = useMemo(() => {
    const groups = new Map<string, StudyPlanTask[]>();
    for (const task of selected?.tasks ?? []) {
      const list = groups.get(task.scheduled_date) ?? [];
      list.push(task);
      groups.set(task.scheduled_date, list);
    }
    return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right));
  }, [selected]);

  return (
    <RequireAuth>
      <DashboardShell
        title="AI Study Planner"
        description="Choose a syllabus window and get a dated plan that balances study, practice and spaced revision. Every plan is saved and editable."
      >
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-foreground">
                <Sparkles className="h-4 w-4" />
              </span>
              <div>
                <h2 className="type-card-title text-foreground">Create a study plan</h2>
                <p className="text-xs text-muted-foreground">
                  Priority levels reflect syllabus size and wording, not exam predictions.
                </p>
              </div>
            </div>
            {documentsError ? (
              <div className="mt-4">
                <StudyError message={documentsError} />
              </div>
            ) : documentsLoading ? (
              <div className="mt-4">
                <StudyLoading label="Loading your syllabus files…" />
              </div>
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
                <StudyField label="Plan title">
                  <input
                    className={studyInputClass}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder={defaultTitle || "e.g. Four-week revision plan"}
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
                <StudyField
                  label="Study hours per day"
                  hint="Between 0.5 and 16 hours. Tasks are capped at 45-minute focus blocks."
                >
                  <input
                    type="number"
                    min={0.5}
                    max={16}
                    step={0.5}
                    className={studyInputClass}
                    value={dailyHours}
                    onChange={(event) => setDailyHours(Number(event.target.value))}
                  />
                </StudyField>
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
                      <CalendarDays className="h-4 w-4" />
                    )}
                    {generating ? "Building your plan…" : "Generate and save plan"}
                  </button>
                </div>
              </form>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="type-card-title text-foreground">Saved plans</h2>
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                {plans.length}
              </span>
            </div>
            {plansError ? (
              <div className="mt-3">
                <StudyError message={plansError} />
              </div>
            ) : plansLoading ? (
              <StudyLoading label="Loading saved plans…" />
            ) : plans.length === 0 ? (
              <div className="mt-3">
                <StudyEmpty
                  title="No study plans yet"
                  description="Generate your first plan above. It will appear here so you can reopen it at any time."
                />
              </div>
            ) : (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {plans.map((plan) => (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => void openPlan(plan.id)}
                    className={`min-w-[210px] rounded-lg border p-3 text-left transition ${
                      selected?.id === plan.id
                        ? "border-foreground bg-muted"
                        : "border-border bg-muted/40 hover:border-foreground/25"
                    }`}
                  >
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {plan.title}
                    </span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      {formatStudyDate(plan.start_date)} → {formatStudyDate(plan.end_date)}
                    </span>
                    <span className="mt-2 block text-[11px] font-semibold text-foreground">
                      {plan.completed_count}/{plan.task_count} tasks · {plan.status}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {selectedLoading ? (
            <StudyLoading label="Opening plan…" />
          ) : selected ? (
            <section
              id="selected-plan"
              className="scroll-mt-24 rounded-lg border border-border bg-card p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[220px] flex-1">
                      <StudyField label="Plan title">
                        <input
                          className={studyInputClass}
                          value={rename}
                          onChange={(event) => setRename(event.target.value)}
                          maxLength={160}
                        />
                      </StudyField>
                    </div>
                    <div className="w-36">
                      <StudyField label="Status">
                        <select
                          className={studyInputClass}
                          value={status}
                          onChange={(event) =>
                            setStatus(event.target.value as StudyPlan["status"])
                          }
                        >
                          <option value="active">Active</option>
                          <option value="completed">Completed</option>
                          <option value="archived">Archived</option>
                        </select>
                      </StudyField>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handlePlanSave()}
                      className={studyButtonClass}
                      disabled={savingPlan}
                    >
                      {savingPlan ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Save className="h-4 w-4" />
                      )}
                      Save
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {formatStudyDate(selected.start_date)} →{" "}
                    {formatStudyDate(selected.end_date)} · {selected.daily_hours}h/day ·{" "}
                    {selected.completed_count}/{selected.task_count} tasks complete ·{" "}
                    {formatMinutes(selected.completed_minutes)} of{" "}
                    {formatMinutes(selected.planned_minutes)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={studySecondaryButtonClass}
                    onClick={() => void handleDownload("pdf")}
                  >
                    <Download className="h-4 w-4" /> PDF
                  </button>
                  <button
                    type="button"
                    className={studySecondaryButtonClass}
                    onClick={() => void handleDownload("docx")}
                  >
                    <FileText className="h-4 w-4" /> Word
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                    onClick={() => void handleDeletePlan()}
                  >
                    <Trash2 className="h-4 w-4" /> Delete
                  </button>
                </div>
              </div>

              {selected.summary?.disclaimer ? (
                <p className="mt-3 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[11px] leading-5 text-muted-foreground">
                  {selected.summary.disclaimer}
                </p>
              ) : null}

              <div className="mt-4 space-y-4">
                {groupedTasks.map(([date, tasks]) => (
                  <div key={date}>
                    <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                      <CalendarDays className="h-3.5 w-3.5 text-foreground" />
                      {formatStudyDate(date)}
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px]">
                        {formatMinutes(tasks.reduce((sum, task) => sum + task.target_minutes, 0))}
                      </span>
                    </h3>
                    <ul className="mt-2 space-y-2">
                      {tasks.map((task) => {
                        const edit = taskEdits[task.id] ?? {
                          date: task.scheduled_date,
                          notes: task.notes || "",
                        };
                        return (
                          <li
                            key={task.id}
                            className={`rounded-lg border p-3 transition ${
                              task.status === "completed"
                                ? "border-border bg-muted/40"
                                : "border-border bg-card"
                            }`}
                          >
                            <div className="flex flex-wrap items-start gap-3">
                              <button
                                type="button"
                                onClick={() => void handleTaskToggle(task)}
                                disabled={busyTaskId === task.id}
                                className="mt-0.5 text-foreground disabled:opacity-50"
                                aria-label={
                                  task.status === "completed"
                                    ? "Mark task pending"
                                    : "Mark task complete"
                                }
                              >
                                {task.status === "completed" ? (
                                  <Check className="h-5 w-5 rounded-full bg-foreground p-0.5 text-background" />
                                ) : (
                                  <Circle className="h-5 w-5" />
                                )}
                              </button>
                              <div className="min-w-0 flex-1">
                                <p
                                  className={`text-sm font-semibold ${
                                    task.status === "completed"
                                      ? "text-muted-foreground line-through"
                                      : "text-foreground"
                                  }`}
                                >
                                  {task.topic_title}
                                  {task.subtopic_title ? ` → ${task.subtopic_title}` : ""}
                                </p>
                                <p className="mt-0.5 text-[11px] text-muted-foreground">
                                  Unit {task.unit_number} · {task.kind} · {task.priority} priority ·{" "}
                                  {formatMinutes(task.target_minutes)}
                                </p>
                                {task.explanation ? (
                                  <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                                    {task.explanation}
                                  </p>
                                ) : null}
                              </div>
                            </div>
                            <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-border pt-2">
                              <label className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                                Date
                                <input
                                  type="date"
                                  className="mt-1 block rounded-md border border-input bg-background px-2 py-1.5 text-xs font-medium text-foreground"
                                  value={edit.date}
                                  min={selected.start_date}
                                  max={selected.end_date}
                                  onChange={(event) =>
                                    setTaskEdits((current) => ({
                                      ...current,
                                      [task.id]: { ...edit, date: event.target.value },
                                    }))
                                  }
                                />
                              </label>
                              <label className="min-w-[180px] flex-1 text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                                Notes
                                <input
                                  className="mt-1 block w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs font-medium text-foreground"
                                  value={edit.notes}
                                  maxLength={1000}
                                  placeholder="Optional note"
                                  onChange={(event) =>
                                    setTaskEdits((current) => ({
                                      ...current,
                                      [task.id]: { ...edit, notes: event.target.value },
                                    }))
                                  }
                                />
                              </label>
                              <button
                                type="button"
                                className={studySecondaryButtonClass}
                                onClick={() => void handleTaskSave(task)}
                                disabled={busyTaskId === task.id}
                              >
                                {busyTaskId === task.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Save className="h-3.5 w-3.5" />
                                )}
                                Save task
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
                <Clock3 className="h-3.5 w-3.5 text-foreground" />
                Need a different view?{" "}
                <Link href="/study/schedule" className="font-semibold text-foreground underline">
                  Turn this plan into a timed schedule
                </Link>
                .
              </div>
            </section>
          ) : null}
        </div>
      </DashboardShell>
    </RequireAuth>
  );
}
