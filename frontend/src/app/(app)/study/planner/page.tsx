"use client";

import { Bookmark, CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, Coffee, Download, Ellipsis, Play, Plus, Square, Trash2 } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { StudyTimetablePanel } from "@/components/StudyTimetablePanel";
import { TimeBudgetPanel } from "@/components/TimeBudgetPanel";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { StudySelectionBar } from "@/components/study-selection/StudySelectionBar";
import { formatMinutes, StudyError, StudyLoading, useStudyDate, useStudyDocumentsContext } from "@/components/StudyUi";
import { cardClass, fieldClass, primaryClass, secondaryClass, serifClass } from "@/components/learning/shared";
import { useStudySelection } from "@/context/StudySelectionContext";
import { addDays, clockLabel, clockMinutes, dailyTimeline, monthDates, parseDay, shiftMonth, weekDates } from "@/lib/studyCalendar";
import { deleteStudyPlan, downloadStudyPlanFile, generateStudyPlan, getStudyPlan, getStudyPlans, updateStudyPlan, updateStudyTask } from "@/lib/api";
import type { StudyPlan, StudyPlanSummary, StudyPlanTask } from "@/lib/types";

type Drawer = "new" | "saved" | "edit" | "settings" | "schedules" | "allocations" | null;
type TaskPatch = Parameters<typeof updateStudyTask>[2];
const monthTitle = (date: string) => parseDay(date).toLocaleDateString("en", { month: "long", year: "numeric" });
const longDay = (date: string) => parseDay(date).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const shortDay = (date: string) => parseDay(date).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" });
const iconButton = secondaryClass + " !px-2.5";

export default function StudyPlannerPage() {
  const today = useStudyDate();
  const selection = useStudySelection();
  const { documents } = useStudyDocumentsContext();
  const [plans, setPlans] = useState<StudyPlanSummary[]>([]);
  const [plan, setPlan] = useState<StudyPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [drawer, setDrawer] = useState<Drawer>(null);
  const [deleteTarget, setDeleteTarget] = useState<StudyPlanSummary | null>(null);
  const [chosenDay, setChosenDay] = useState("");
  const [editing, setEditing] = useState<{ task: StudyPlanTask; start: number } | null>(null);
  const initialRequest = useRef<Promise<StudyPlanSummary[]> | null>(null);
  const selectedDate = chosenDay || today;
  const activeSyllabus = documents.find((doc) => doc.document_id === selection.documentId);
  const exam = activeSyllabus?.exam_date?.match(/^\d{4}-\d{2}-\d{2}$/)?.[0];

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const archive = params.get("archive");
    initialRequest.current ??= getStudyPlans(100);
    void initialRequest.current.then(async (items) => {
      if (!active) return;
      setPlans(items);
      if (archive === "schedules" || archive === "allocations") setDrawer(archive);
      const id = params.get("plan") || items.find((item) => item.status === "active")?.id || items[0]?.id;
      if (!id) return;
      const opened = await getStudyPlan(id);
      if (!active) return;
      setPlan(opened);
      const now = new Date();
      const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
      if (date < opened.start_date || date > opened.end_date) setChosenDay(opened.start_date);
    }).catch((err: Error) => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  function show(next: Drawer) {
    setActionError("");
    setDrawer(next);
  }

  function rememberPlan(id: string | null) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("plan", id);
    else url.searchParams.delete("plan");
    url.searchParams.delete("archive");
    window.history.replaceState(null, "", url);
  }
  function updatePlan(next: StudyPlan) {
    setPlan(next);
    setPlans((items) => [next, ...items.filter((item) => item.id !== next.id)]);
  }
  async function run(operation: () => Promise<void>, close = false) {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      await operation();
      if (close) setDrawer(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "The change could not be saved.");
    } finally { setBusy(false); }
  }

  const openPlan = (id: string) => run(async () => {
    const next = await getStudyPlan(id);
    setError("");
    setPlan(next);
    setChosenDay(today >= next.start_date && today <= next.end_date ? today : next.start_date);
    rememberPlan(next.id);
  }, true);

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    if (!selection.valid) return;
    void run(async () => {
      const next = await generateStudyPlan({
        document_id: selection.documentId, scope: selection.scope,
        title: String(values.get("title")).trim() || (selection.documentSubject + " study plan").slice(0, 160),
        start_date: String(values.get("start")), end_date: String(values.get("end")),
        daily_hours: Number(values.get("hours")), preferred_start: String(values.get("time")),
        break_minutes: Number(values.get("break")),
      });
      setError("");
      updatePlan(next);
      setChosenDay(next.start_date);
      rememberPlan(next.id);
    }, true);
  }

  function patchTask(task: StudyPlanTask, patch: TaskPatch, close = false) {
    if (!plan) return;
    void run(async () => {
      updatePlan(await updateStudyTask(plan.id, task.id, patch));
      if (patch.scheduled_date) setChosenDay(patch.scheduled_date);
    }, close);
  }

  const timeline = selectedDate ? dailyTimeline(plan?.tasks || [], selectedDate, plan?.summary.preferred_start) : [];
  const planned = timeline.reduce((sum, { task }) => sum + (task.status !== "skipped" ? task.target_minutes : 0), 0);
  const done = timeline.reduce((sum, { task }) => sum + (task.status === "completed" ? task.target_minutes : 0), 0);
  const taskDates = new Set(plan?.tasks.map((task) => task.scheduled_date));
  const runningId = plan?.tasks.find((task) => task.started_at)?.id;
  const planSyllabus = documents.find((doc) => doc.document_id === plan?.document_id)?.subject_name;

  return (
    <DashboardShell academic title="Study Planner" actions={<>
      <button className={secondaryClass} onClick={() => show("saved")}><Bookmark className="size-4" /> Saved Plans</button>
      <button className={primaryClass} onClick={() => show("new")}><Plus className="size-4" /> New Plan</button>
    </>}>
      <StudySelectionBar />
      {loading && <StudyLoading label="Loading your study plans..." />}
      {error && <StudyError message={error} />}
      {actionError && !drawer && !deleteTarget && <StudyError message={actionError} />}
      {!loading && selectedDate && <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(270px,1fr)]">
        <section className="min-w-0" aria-label="Daily timetable">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className={serifClass + " text-2xl sm:text-3xl"}>{monthTitle(selectedDate)}</h2>
            <div className="flex items-center gap-2">
              <button className={iconButton} aria-label="Previous week" onClick={() => setChosenDay(addDays(selectedDate, -7))}><ChevronLeft className="size-4" /></button>
              <button className={secondaryClass} onClick={() => setChosenDay(today)}>Today</button>
              <button className={iconButton} aria-label="Next week" onClick={() => setChosenDay(addDays(selectedDate, 7))}><ChevronRight className="size-4" /></button>
            </div>
          </div>
          <div className={cardClass + " grid grid-cols-7 overflow-hidden"} aria-label="Week">
            {weekDates(selectedDate).map((date) => <button key={date} aria-pressed={date === selectedDate} aria-label={longDay(date)}
              className={"min-w-0 border-r border-slate-200 px-0.5 py-2 text-center last:border-0 sm:py-3 " + (date === selectedDate ? "bg-blue-600 font-semibold text-white" : "hover:bg-blue-50")}
              onClick={() => setChosenDay(date)}>
              <span className="block text-[11px] sm:text-xs">{parseDay(date).toLocaleDateString("en", { weekday: "short" })}</span>
              <span className="block text-lg font-semibold">{parseDay(date).getDate()}</span>
              <span className={"mx-auto mt-1 block size-1 rounded-full " + (taskDates.has(date) ? date === selectedDate ? "bg-white" : "bg-blue-500" : "bg-transparent")} />
            </button>)}
          </div>
          <div className="mb-4 mt-6 flex flex-wrap items-center justify-between gap-2">
            <h2 className={serifClass + " text-xl sm:text-2xl"}>{longDay(selectedDate)}</h2>
            {plan && <button className={iconButton} onClick={() => show("settings")} aria-label="Plan settings and export"><Ellipsis className="size-5" /></button>}
          </div>
          {plan && <p className="mb-3 text-sm text-slate-600">{plan.title}{planSyllabus && " · " + planSyllabus}</p>}
          {!timeline.length && <div className={cardClass + " flex flex-col items-start gap-3 p-5"}>
            <CalendarDays className="size-5 text-blue-600" />
            <p className="font-semibold">{plan ? "No sessions on this date" : "No study plan yet"}</p>
            <p className="text-sm text-slate-600">{plan ? "Choose a date marked with a dot to see its sessions." : "Create a plan from your selected study material or open a saved plan."}</p>
            {!plan && <button className={primaryClass} onClick={() => show("new")}>New Plan</button>}
          </div>}
          <ol className="space-y-3">
            {timeline.map(({ task, start, gap, previousEnd }, index) => <Fragment key={task.id}>
              {index > 0 && gap > 0 && <li className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[4rem_minmax(0,1fr)]">
                <time className="text-sm font-semibold tabular-nums">{clockLabel(previousEnd)}</time>
                <div className={cardClass + " flex items-center gap-2 border-l-4 px-4 py-3 text-sm"} style={{ borderLeftColor: "#fbbf24" }}>
                  <Coffee className="size-4 text-amber-700" /> {gap <= (plan?.summary.break_minutes || 10) ? "Short break" : "Open time"} <span className="ml-auto text-slate-600">{gap} min</span>
                </div>
              </li>}
              <li className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[4rem_minmax(0,1fr)]">
                <time className="text-sm font-semibold tabular-nums">{clockLabel(start)}</time>
                <div className={cardClass + " flex flex-wrap items-center justify-between gap-3 border-l-4 px-3 py-3 sm:px-4"}
                  style={{ borderLeftColor: task.status === "completed" ? "#16a34a" : task.kind === "revision" ? "#8b5cf6" : "#2563eb" }}>
                  <div className="min-w-0">
                    <h3 className="break-words font-semibold">{task.subtopic_title || task.topic_title}</h3>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600"><Clock3 className="size-3.5" />{task.target_minutes} min · <span className="capitalize">{task.kind}</span>{task.started_at && " · Running"}</p>
                    {task.notes && <p className="mt-1 max-w-sm break-words text-xs text-slate-600">{task.notes}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {task.status === "completed" ? <span className="inline-flex items-center gap-1 rounded-md bg-green-100 px-2 py-1 text-xs font-semibold text-green-800"><Check className="size-3.5" /> Completed</span>
                      : task.status === "skipped" ? <span className="text-xs text-slate-600">Skipped</span>
                      : task.started_at ? <>
                          <button className={primaryClass} disabled={busy} onClick={() => patchTask(task, { status: "completed" })}><Check className="size-4" /> Finish</button>
                          <button className={iconButton} disabled={busy} aria-label="Stop timer without completing" onClick={() => patchTask(task, { status: "pending" })}><Square className="size-4" /></button>
                        </> : <button className={primaryClass} disabled={busy || !!runningId} onClick={() => patchTask(task, { start_session: true })}><Play className="size-4" /> Start</button>}
                    <button className={iconButton} aria-label={"Edit " + (task.subtopic_title || task.topic_title)} onClick={() => { setEditing({ task, start }); show("edit"); }}><Ellipsis className="size-4" /></button>
                  </div>
                </div>
              </li>
            </Fragment>)}
          </ol>
        </section>
        <aside className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
          <section className={cardClass + " p-4"} aria-label="Monthly calendar">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-semibold">{monthTitle(selectedDate)}</h2>
              <div className="flex gap-1">
                <button className={iconButton} aria-label="Previous month" onClick={() => setChosenDay(shiftMonth(selectedDate, -1))}><ChevronLeft className="size-4" /></button>
                <button className={iconButton} aria-label="Next month" onClick={() => setChosenDay(shiftMonth(selectedDate, 1))}><ChevronRight className="size-4" /></button>
              </div>
            </div>
            <div className="grid grid-cols-7 text-center">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => <span key={day} className="py-1 text-xs text-slate-600">{day}</span>)}
              {monthDates(selectedDate).map((date) => <button key={date} type="button" aria-label={longDay(date)} aria-pressed={date === selectedDate}
                className={"relative min-h-9 rounded-md text-sm " + (date === selectedDate ? "bg-blue-600 font-semibold text-white" : date.slice(0, 7) === selectedDate.slice(0, 7) ? "hover:bg-blue-50" : "text-slate-400 hover:bg-blue-50")}
                onClick={() => setChosenDay(date)}>
                {parseDay(date).getDate()}
                {taskDates.has(date) && <span className={"absolute bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full " + (date === selectedDate ? "bg-white" : "bg-blue-500")} />}
              </button>)}
            </div>
          </section>
          <section className={cardClass + " p-4"}>
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Daily goal</h2><p className="text-sm">{done} of {planned} min</p></div>
            <progress className="study-goal-track my-3 block h-2.5 w-full" aria-label="Daily study goal" value={done} max={planned || 1} />
            <p className="text-xs text-slate-600">{formatMinutes(Math.max(0, planned - done))} remaining</p>
          </section>
        </aside>
      </div>}

      <Sheet open={!!drawer} onOpenChange={(open) => { if (!open && !busy) show(null); }}>
        <SheetContent side="right" className={"w-full max-w-none overflow-y-auto bg-white text-[#28384B] sm:max-w-lg " + ((drawer === "schedules" || drawer === "allocations") ? "sm:max-w-3xl" : "")}>
          <header className="px-5 pt-6 pr-12">
            <SheetTitle className="text-xl text-[#28384B]">{({ new: "New study plan", saved: "Saved plans", edit: "Edit session", settings: "Plan settings", schedules: "Saved timetables", allocations: "Saved time budgets" })[drawer || "saved"]}</SheetTitle>
            <SheetDescription className="mt-1">{drawer === "new" ? selection.valid ? selection.documentSubject + " / " + selection.summary : "Choose study material on the page before generating." : "Study Planner"}</SheetDescription>
          </header>
          <div className="space-y-4 px-5 pb-6">
            {actionError && <StudyError message={actionError} />}
            {drawer === "new" && <NewPlanForm key={selection.documentId} today={today} exam={exam} busy={busy} valid={selection.valid} onSubmit={generate} />}
            {drawer === "saved" && <>
              <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                {!plans.length && <p className="p-4 text-sm text-slate-600">No saved study plans.</p>}
                {plans.map((item) => {
                  const subject = documents.find((doc) => doc.document_id === item.document_id)?.subject_name || "Syllabus";
                  return <div key={item.id} className="flex items-center gap-2 p-3">
                    <button className="min-w-0 flex-1 rounded text-left hover:text-blue-700" disabled={busy} onClick={() => void openPlan(item.id)}>
                      <span className="block break-words font-semibold">{item.title}</span>
                      <span className="mt-1 block text-xs text-slate-600">{subject} · {shortDay(item.start_date)} – {shortDay(item.end_date)}</span>
                      <span className="text-xs text-blue-700">{item.task_count ? Math.round(item.completed_count / item.task_count * 100) : 0}% complete</span>
                    </button>
                    <button aria-label={"Delete " + item.title} className={iconButton + " text-red-700"} onClick={() => setDeleteTarget(item)}><Trash2 className="size-4" /></button>
                  </div>;
                })}
              </div>
              <div className="flex flex-wrap gap-2"><button className={secondaryClass} onClick={() => show("allocations")}>Saved time budgets</button><button className={secondaryClass} onClick={() => show("schedules")}>Saved timetables</button></div>
            </>}
            {drawer === "schedules" && <><button className={secondaryClass} onClick={() => show("saved")}>Back to saved plans</button><StudyTimetablePanel /></>}
            {drawer === "allocations" && <><button className={secondaryClass} onClick={() => show("saved")}>Back to saved plans</button><TimeBudgetPanel /></>}
            {drawer === "edit" && editing && plan && <form className="grid gap-4" onSubmit={(event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              const date = String(values.get("date"));
              const start = clockMinutes(String(values.get("time")));
              const minutes = Number(values.get("minutes"));
              patchTask(editing.task, {
                ...(date !== editing.task.scheduled_date || start !== editing.start || minutes !== editing.task.target_minutes
                  ? { scheduled_date: date, start_minute: start, target_minutes: minutes } : {}),
                notes: String(values.get("notes")).trim() || null,
              }, true);
            }}>
              <p className="font-semibold">{editing.task.subtopic_title || editing.task.topic_title}</p>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm">Date<input className={fieldClass} type="date" name="date" defaultValue={editing.task.scheduled_date} min={plan.start_date} max={plan.end_date} required /></label>
                <label className="text-sm">Start time<input className={fieldClass} type="time" name="time" defaultValue={clockLabel(editing.start)} required /></label>
                <label className="text-sm">Duration in minutes<input className={fieldClass} type="number" name="minutes" min="1" max="600" defaultValue={editing.task.target_minutes} required /></label>
              </div>
              <label className="text-sm">Notes <textarea className={fieldClass} name="notes" rows={4} maxLength={1000} defaultValue={editing.task.notes || ""} /></label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className={primaryClass} disabled={busy}>Save changes</button>
                <button type="button" className={secondaryClass} disabled={busy} onClick={() => patchTask(editing.task, { status: editing.task.status === "completed" ? "pending" : "completed" }, true)}>{editing.task.status === "completed" ? "Reopen session" : "Mark complete"}</button>
              </div>
            </form>}
            {drawer === "settings" && plan && <>
              <form className="grid gap-3" onSubmit={(event) => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                void run(async () => updatePlan(await updateStudyPlan(plan.id, { title: String(form.get("title")), status: form.get("status") as StudyPlan["status"] })), true);
              }}>
                <label className="text-sm">Plan title<input name="title" className={fieldClass} defaultValue={plan.title} required maxLength={160} /></label>
                <label className="text-sm">Status<select name="status" className={fieldClass} defaultValue={plan.status}><option value="active">Active</option><option value="completed">Completed</option><option value="archived">Archived</option></select></label>
                <button className={primaryClass} disabled={busy}>Save plan</button>
              </form>
              <div className="flex gap-2">{(["pdf", "docx"] as const).map((format) => <button key={format} className={secondaryClass} disabled={busy} onClick={() => void run(() => downloadStudyPlanFile(plan.id, format))}><Download className="size-4" /> {format === "pdf" ? "PDF" : "Word"}</button>)}</div>
            </>}
          </div>
        </SheetContent>
      </Sheet>
      <DeleteConfirmDialog open={!!deleteTarget} title="Delete study plan?" itemName={deleteTarget?.title || ""} deleting={busy} error={actionError}
        onCancel={() => { setDeleteTarget(null); setActionError(""); }} onConfirm={() => {
          if (!deleteTarget) return;
          void run(async () => {
            await deleteStudyPlan(deleteTarget.id);
            setPlans((items) => items.filter((item) => item.id !== deleteTarget.id));
            if (deleteTarget.id === plan?.id) { setPlan(null); rememberPlan(null); }
            setDeleteTarget(null);
          });
        }} />
    </DashboardShell>
  );
}

function NewPlanForm({ today, exam, valid, busy, onSubmit }: { today: string; exam?: string; valid: boolean; busy: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const initialEnd = today ? addDays(today, 6) : "";
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(exam && exam < initialEnd ? exam : initialEnd);
  const [hours, setHours] = useState(2);
  const days = start && end && end >= start ? Math.round((parseDay(end).getTime() - parseDay(start).getTime()) / 86_400_000) + 1 : 0;
  return <form className="grid gap-4" onSubmit={onSubmit}>
    <label className="text-sm">Plan title (optional)<input name="title" className={fieldClass} placeholder="Study plan" maxLength={160} /></label>
    <div className="grid grid-cols-2 gap-3">
      <label className="text-sm">Start date<input name="start" className={fieldClass} type="date" value={start} max={exam} onChange={(event) => setStart(event.target.value)} required /></label>
      <label className="text-sm">End or exam date<input name="end" className={fieldClass} type="date" value={end} min={start} max={exam} onChange={(event) => setEnd(event.target.value)} required /></label>
    </div>
    <label className="text-sm">Daily available hours<input name="hours" className={fieldClass} type="number" min="0.5" max="16" step="0.25" value={hours} onChange={(event) => setHours(Number(event.target.value))} required /></label>
    <div className="grid grid-cols-2 gap-3">
      <label className="text-sm">Preferred start time<input name="time" className={fieldClass} type="time" defaultValue="09:00" required /></label>
      <label className="text-sm">Break minutes<input name="break" className={fieldClass} type="number" min="0" max="60" defaultValue="10" required /></label>
    </div>
    <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">{days} {days === 1 ? "day" : "days"} · {formatMinutes(days * hours * 60)} available including breaks</p>
    <button className={primaryClass} type="submit" disabled={busy || !valid || days < 1}>{busy ? "Generating..." : "Generate Study Plan"}</button>
  </form>;
}
