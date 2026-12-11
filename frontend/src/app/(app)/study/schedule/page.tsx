"use client";

import {
  CalendarClock,
  Check,
  Circle,
  Loader2,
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
  deleteSchedule,
  generateSchedule,
  getSchedules,
  getStudyPlans,
  updateSchedule,
  updateScheduleSession,
} from "@/lib/api";
import type {
  ScheduleSession,
  StudyPlanSummary,
  StudySchedule,
} from "@/lib/types";

export default function StudySchedulePage() {
  const { documents, loading: documentsLoading, error: documentsError } =
    useStudyDocuments();
  const { pushToast } = useToast();
  const [plans, setPlans] = useState<StudyPlanSummary[]>([]);
  const [rows, setRows] = useState<StudySchedule[]>([]);
  const [rowsLoading, setRowsLoading] = useState(true);
  const [rowsError, setRowsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<StudySchedule | null>(null);
  const [sessionNotes, setSessionNotes] = useState<Record<string, string>>({});
  const [busySession, setBusySession] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);

  const [documentId, setDocumentId] = useState("");
  const [planId, setPlanId] = useState("");
  const [title, setTitle] = useState("");
  const [startDate, setStartDate] = useState("");
  const today = useStudyDate();
  const effectiveStartDate = startDate || today;
  const [days, setDays] = useState(5);
  const [dailyStart, setDailyStart] = useState("09:00");
  const [dailyEnd, setDailyEnd] = useState("17:00");
  const [breakMinutes, setBreakMinutes] = useState(10);
  const [scope, setScope] = useState(emptyScope());

  const activeDocumentId = documentId || documents[0]?.document_id || "";
  const selectedDocument =
    documents.find((item) => item.document_id === activeDocumentId) ?? null;
  const defaultTitle = selectedDocument
    ? `${selectedDocument.subject_name || "Syllabus"} timetable`
    : "";
  const documentPlans = plans.filter((plan) => plan.document_id === activeDocumentId);
  const activePlanId =
    planId && documentPlans.some((plan) => plan.id === planId) ? planId : "";

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getSchedules(100), getStudyPlans(100)])
      .then(([scheduleRows, planRows]) => {
        if (cancelled) return;
        setRows(scheduleRows);
        setPlans(planRows);
        const deepLink =
          typeof window === "undefined"
            ? null
            : new URLSearchParams(window.location.search).get("schedule");
        if (deepLink) {
          const found = scheduleRows.find((item) => item.id === deepLink);
          if (found) selectSchedule(found);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setRowsError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load schedules.",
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

  function selectSchedule(schedule: StudySchedule) {
    setSelected(schedule);
    setTitleDraft(schedule.title);
    setSessionNotes(
      Object.fromEntries(
        schedule.sessions.map((session) => [session.id, session.notes || ""]),
      ),
    );
  }

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    if (!activeDocumentId) {
      pushToast("Choose a syllabus first.", "error");
      return;
    }
    if (dailyEnd <= dailyStart) {
      pushToast("The daily end time must be later than the start time.", "error");
      return;
    }
    setGenerating(true);
    try {
      const created = await generateSchedule({
        document_id: activeDocumentId,
        plan_id: activePlanId || null,
        title: title.trim() || defaultTitle || "Study timetable",
        start_date: effectiveStartDate,
        days,
        daily_start: dailyStart,
        daily_end: dailyEnd,
        break_minutes: breakMinutes,
        scope,
      });
      setRows((current) => [created, ...current]);
      selectSchedule(created);
      pushToast("Study schedule generated and saved.", "success");
    } catch (generateError) {
      pushToast(
        generateError instanceof Error
          ? generateError.message
          : "Could not generate the schedule.",
        "error",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveTitle() {
    if (!selected) return;
    setSaving(true);
    try {
      const updated = await updateSchedule(selected.id, {
        title: titleDraft.trim() || selected.title,
      });
      selectSchedule(updated);
      setRows((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      pushToast("Schedule saved.", "success");
    } catch (saveError) {
      pushToast(
        saveError instanceof Error ? saveError.message : "Could not save the schedule.",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(session: ScheduleSession) {
    if (!selected) return;
    setBusySession(session.id);
    try {
      const updated = await updateScheduleSession(selected.id, session.id, {
        completed: !session.completed,
      });
      selectSchedule(updated);
      setRows((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (toggleError) {
      pushToast(
        toggleError instanceof Error ? toggleError.message : "Could not update the session.",
        "error",
      );
    } finally {
      setBusySession(null);
    }
  }

  async function handleSessionNoteSave(session: ScheduleSession) {
    if (!selected) return;
    setBusySession(session.id);
    try {
      const updated = await updateScheduleSession(selected.id, session.id, {
        notes: sessionNotes[session.id]?.trim() || null,
      });
      selectSchedule(updated);
      setRows((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      pushToast("Session note saved.", "success");
    } catch (saveError) {
      pushToast(
        saveError instanceof Error ? saveError.message : "Could not save the note.",
        "error",
      );
    } finally {
      setBusySession(null);
    }
  }

  async function handleDelete() {
    if (!selected) return;
    if (!window.confirm(`Delete “${selected.title}”? This cannot be undone.`)) return;
    try {
      await deleteSchedule(selected.id);
      setRows((current) => current.filter((item) => item.id !== selected.id));
      setSelected(null);
      pushToast("Schedule deleted.", "success");
    } catch (deleteError) {
      pushToast(
        deleteError instanceof Error ? deleteError.message : "Could not delete.",
        "error",
      );
    }
  }

  const grouped = useMemo(() => {
    const groups = new Map<string, ScheduleSession[]>();
    for (const session of selected?.sessions ?? []) {
      const list = groups.get(session.date) ?? [];
      list.push(session);
      groups.set(session.date, list);
    }
    return [...groups.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([date, sessions]) => [
        date,
        [...sessions].sort((left, right) =>
          left.start_time.localeCompare(right.start_time),
        ),
      ] as const);
  }, [selected]);

  return (
    <RequireAuth>
      <DashboardShell
        title="Study Schedule"
        description="Turn a saved plan or a syllabus selection into a realistic day-by-day timetable with breaks and completable sessions."
      >
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-foreground">
                <CalendarClock className="h-4 w-4" />
              </span>
              <div>
                <h2 className="type-card-title text-foreground">Build a timetable</h2>
                <p className="text-xs text-muted-foreground">
                  Choose a saved plan to schedule its exact tasks, or schedule directly
                  from the syllabus.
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
                    setPlanId("");
                    setScope(emptyScope());
                  }}
                />
                <StudyField label="Schedule title">
                  <input
                    className={studyInputClass}
                    value={title}
                    placeholder={defaultTitle || "Schedule title"}
                    onChange={(event) => setTitle(event.target.value)}
                    maxLength={160}
                  />
                </StudyField>
                <StudyField
                  label="Base on a saved plan (optional)"
                  hint="When selected, the plan's existing tasks determine the sessions."
                >
                  <select
                    className={studyInputClass}
                    value={activePlanId}
                    onChange={(event) => setPlanId(event.target.value)}
                  >
                    <option value="">Schedule directly from the syllabus</option>
                    {documentPlans.map((plan) => (
                      <option key={plan.id} value={plan.id}>
                        {plan.title} · {plan.task_count} tasks
                      </option>
                    ))}
                  </select>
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
                  <StudyField label="Days">
                    <input
                      type="number"
                      min={1}
                      max={60}
                      className={studyInputClass}
                      value={days}
                      onChange={(event) => setDays(Number(event.target.value))}
                    />
                  </StudyField>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <StudyField label="Daily start">
                    <input
                      type="time"
                      className={studyInputClass}
                      value={dailyStart}
                      onChange={(event) => setDailyStart(event.target.value)}
                    />
                  </StudyField>
                  <StudyField label="Daily end">
                    <input
                      type="time"
                      className={studyInputClass}
                      value={dailyEnd}
                      onChange={(event) => setDailyEnd(event.target.value)}
                    />
                  </StudyField>
                  <StudyField label="Break (min)">
                    <input
                      type="number"
                      min={0}
                      max={120}
                      className={studyInputClass}
                      value={breakMinutes}
                      onChange={(event) => setBreakMinutes(Number(event.target.value))}
                    />
                  </StudyField>
                </div>
                {!activePlanId ? (
                  <div className="lg:col-span-2">
                    <UnitScopePicker
                      document={selectedDocument}
                      value={scope}
                      onChange={setScope}
                    />
                  </div>
                ) : null}
                <div className="lg:col-span-2">
                  <button type="submit" className={studyButtonClass} disabled={generating}>
                    {generating ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {generating ? "Building the timetable…" : "Generate and save schedule"}
                  </button>
                </div>
              </form>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="type-card-title text-foreground">Saved schedules</h2>
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                {rows.length}
              </span>
            </div>
            {rowsError ? (
              <div className="mt-3">
                <StudyError message={rowsError} />
              </div>
            ) : rowsLoading ? (
              <StudyLoading label="Loading saved schedules…" />
            ) : rows.length === 0 ? (
              <div className="mt-3">
                <StudyEmpty
                  title="No schedules yet"
                  description="Generate a timetable above. Sessions can be marked complete and annotated later."
                />
              </div>
            ) : (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {rows.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => selectSchedule(row)}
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
                      {formatStudyDate(row.start_date)} · {row.days} days
                    </span>
                    <span className="mt-1 block text-[11px] text-foreground">
                      {row.sessions.filter((session) => session.completed).length}/
                      {row.sessions.length} sessions done
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {selected ? (
            <section className="rounded-lg border border-border bg-card p-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-[240px] flex-1">
                  <StudyField label="Schedule title">
                    <input
                      className={studyInputClass}
                      value={titleDraft}
                      onChange={(event) => setTitleDraft(event.target.value)}
                      maxLength={160}
                    />
                  </StudyField>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {formatStudyDate(selected.start_date)} · {selected.daily_start}–
                    {selected.daily_end} · {selected.break_minutes} minute breaks
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={studyButtonClass}
                    onClick={() => void handleSaveTitle()}
                    disabled={saving}
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    Save
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                    onClick={() => void handleDelete()}
                  >
                    <Trash2 className="h-4 w-4" /> Delete
                  </button>
                </div>
              </div>

              <div className="mt-4 space-y-4">
                {grouped.map(([date, sessions]) => (
                  <div key={date}>
                    <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                      <CalendarClock className="h-3.5 w-3.5 text-foreground" />
                      {formatStudyDate(date)}
                    </h3>
                    <div className="mt-2 grid gap-2 md:grid-cols-2">
                      {sessions.map((session) => (
                        <div
                          key={session.id}
                          className={`rounded-lg border p-3 transition ${
                            session.completed
                              ? "border-border bg-muted/40"
                              : "border-border bg-card"
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            <button
                              type="button"
                              onClick={() => void handleToggle(session)}
                              disabled={busySession === session.id}
                              className="mt-0.5 text-foreground disabled:opacity-50"
                              aria-label={
                                session.completed
                                  ? "Mark session incomplete"
                                  : "Mark session complete"
                              }
                            >
                              {session.completed ? (
                                <Check className="h-5 w-5 rounded-full bg-foreground p-0.5 text-background" />
                              ) : (
                                <Circle className="h-5 w-5" />
                              )}
                            </button>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-foreground">
                                {session.start_time}–{session.end_time}
                              </p>
                              <p
                                className={`mt-0.5 text-sm font-semibold ${
                                  session.completed
                                    ? "text-muted-foreground line-through"
                                    : "text-foreground"
                                }`}
                              >
                                {session.topic_title}
                              </p>
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                Unit {session.unit_number} · {session.kind}
                              </p>
                            </div>
                          </div>
                          <div className="mt-2 flex items-end gap-1.5 border-t border-border pt-2">
                            <input
                              className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-2 text-xs text-foreground outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                              placeholder="Session note"
                              maxLength={500}
                              value={sessionNotes[session.id] ?? ""}
                              onChange={(event) =>
                                setSessionNotes((current) => ({
                                  ...current,
                                  [session.id]: event.target.value,
                                }))
                              }
                            />
                            <button
                              type="button"
                              className={studySecondaryButtonClass}
                              onClick={() => void handleSessionNoteSave(session)}
                              disabled={busySession === session.id}
                            >
                              {busySession === session.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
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
