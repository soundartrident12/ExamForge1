"use client";

import { BookOpen, Brain, ChevronRight, History, Layers, ListChecks, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { StudySelectionBar } from "@/components/study-selection/StudySelectionBar";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { StudyError, StudyLoading } from "@/components/StudyUi";
import { useAuth } from "@/components/AuthProvider";
import { applyLearningTopic, cardClass, fieldClass, primaryClass, referenceKey, secondaryClass, serifClass, topicLabel, useLearningSnapshot } from "@/components/learning/shared";
import { getFlashcardDecks, getMindMaps, getNotes, getQuizzes, getRevisionPlans, saveRecall, updateRevisionItem } from "@/lib/api";
import { useStudySelection } from "@/context/StudySelectionContext";
import type { LearningSnapshot, RecallItem, RecallRating, RevisionPlan } from "@/lib/types";

const ratings: [RecallRating, string][] = [["Again", "10 min"], ["Hard", "1 day"], ["Good", "3 days"], ["Easy", "7 days"]];
const labels: Record<RecallItem["status"], string> = {
  Overdue: "bg-red-100 text-red-800",
  "Due Today": "bg-amber-100 text-amber-900",
  "Weak Topic": "bg-violet-100 text-violet-800",
  Upcoming: "bg-blue-100 text-blue-800",
  Completed: "bg-green-100 text-green-800",
};
const ready = (item: RecallItem) => ["Overdue", "Due Today", "Weak Topic"].includes(item.status);
const reviewDate = (value: string) => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const resources = [
  { id: "note", label: "Open AI Notes", path: "/study/notes", icon: BookOpen },
  { id: "map", label: "View Mind Map", path: "/study/mind-maps", icon: Brain },
  { id: "deck", label: "Practice Flashcards", path: "/study/flashcards", icon: Layers },
  { id: "quiz", label: "Take Quiz", path: "/study/quizzes", icon: ListChecks },
] as const;

export default function SmartRevisionPage() {
  const { teacher } = useAuth();
  const selection = useStudySelection();
  if (selection.loading) {
    return <DashboardShell academic title="Smart Revision">
      <StudySelectionBar />
      <StudyLoading label="Restoring your study selection..." />
    </DashboardShell>;
  }
  return <RevisionWorkspace key={teacher?.id + ":" + selection.documentId}
    sessionKey={"examforge:recall-session:" + teacher?.id + ":" + selection.documentId} />;
}

function restoreSession(key: string): { focus?: string; practice?: boolean; revealed?: boolean } {
  try {
    return JSON.parse(sessionStorage.getItem(key) || "{}");
  } catch { return {}; }
}

function RevisionWorkspace({ sessionKey }: { sessionKey: string }) {
  const [initial] = useState(() => restoreSession(sessionKey));
  const [practice, setPractice] = useState(() => initial.practice || (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("practice") === "1"));
  const [focus, setFocus] = useState(initial.focus || "");
  const [revealed, setRevealed] = useState(!!initial.revealed);
  const [filter, setFilter] = useState<"ready" | "all">("ready");
  const [drawer, setDrawer] = useState<"queue" | "history" | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [navigating, setNavigating] = useState(false);
  const [feedback, setFeedback] = useState("");
  const pending = useRef<{ key: string; id: string } | null>(null);
  const router = useRouter();
  const { selection, data, error, loading, refresh, timezone } = useLearningSnapshot("revision", "week", practice);

  useEffect(() => {
    try { sessionStorage.setItem(sessionKey, JSON.stringify({ focus, practice, revealed })); } catch { /* Optional browser storage. */ }
  }, [sessionKey, focus, practice, revealed]);

  const queue = data?.queue || [];
  const due = queue.filter(ready);
  const visible = filter === "ready" ? due : queue;
  const active = visible.find((item) => referenceKey(item) === focus) || visible[0];
  const showAnswer = !!active && revealed && focus === referenceKey(active);
  const next = queue.filter((item) => !ready(item)).map((item) => item.due_at).sort()[0];
  useEffect(() => {
    if (!next) return;
    const wait = new Date(next).getTime() - Date.now();
    const handle = window.setTimeout(refresh, Math.max(1000, Math.min(wait + 500, 900_000)));
    return () => window.clearTimeout(handle);
  }, [next, refresh]);

  function pick(item: RecallItem) {
    setFocus(referenceKey(item));
    setRevealed(false);
    setFeedback("");
    setActionError("");
    setDrawer(null);
  }

  async function rate(rating: RecallRating) {
    if (!active || saving || loading || !showAnswer) return;
    setSaving(true);
    setActionError("");
    const key = referenceKey(active) + ":" + (active.previous_id || "") + ":" + rating;
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    try {
      const result = await saveRecall({
        document_id: selection.documentId, scope: selection.scope, period: "week", view: "revision", timezone, practice,
        unit_number: active.unit_number, topic_title: active.topic_title, subtopic_title: active.subtopic_title,
        previous_id: active.previous_id, request_id: pending.current.id, rating,
      });
      pending.current = null;
      const following = due.find((item) => referenceKey(item) !== referenceKey(active));
      setFilter("ready");
      setFocus(following ? referenceKey(following) : "");
      setRevealed(false);
      setFeedback("Review saved. Next recall " + reviewDate(result.due_at) + ".");
      refresh();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not save the rating.");
    } finally { setSaving(false); }
  }

  async function openResource(resource: (typeof resources)[number]) {
    if (!active || navigating) return;
    const doc = selection.documentId;
    setNavigating(true);
    setActionError("");
    let savedId: string | undefined;
    const title = active.subtopic_title || active.topic_title;
    try {
      if (resource.id === "note") {
        const notes = await getNotes(100);
        savedId = notes.find((note) => note.document_id === doc && note.unit_number === active.unit_number &&
          note.topic_title === title && (!active.subtopic_title || note.sections.some((section) => section.heading.includes(active.topic_title + " / " + title))))?.id;
      } else if (resource.id === "map" && !active.subtopic_title) {
        const maps = await getMindMaps(100);
        savedId = maps.find((map) => {
          const topics = map.nodes.filter((node) => node.type === "topic");
          return map.document_id === doc && topics.length > 0 && topics.every((node) => node.unit_number === active.unit_number && node.topic_title === title);
        })?.id;
      } else if (resource.id === "deck" && !active.subtopic_title) {
        const decks = await getFlashcardDecks(100);
        savedId = decks.find((deck) => deck.document_id === doc && deck.cards.length > 0 &&
          deck.cards.every((card) => card.front.includes(title) && card.source.includes("Unit " + active.unit_number + " ·")))?.id;
      } else if (resource.id === "quiz" && !active.subtopic_title) {
        const quizzes = await getQuizzes(100);
        savedId = quizzes.find((quiz) => quiz.document_id === doc && quiz.questions.length > 0 &&
          quiz.questions.every((q) => q.unit_number === active.unit_number && q.topic_title === title))?.id;
      }
    } catch { /* The destination can still generate the exact selected material. */ }
    if (!applyLearningTopic(selection, active)) {
      setActionError("This topic no longer exists in the extracted outline.");
      setNavigating(false);
      return;
    }
    router.push(resource.path + (savedId ? "?" + resource.id + "=" + encodeURIComponent(savedId) : ""));
  }

  const queuePanel = <QueueList queue={visible} active={active} filter={filter} onFilter={setFilter} onPick={pick} />;
  return <DashboardShell academic title="Smart Revision" actions={<>
    <button className={secondaryClass + " min-[850px]:hidden"} onClick={() => setDrawer("queue")}><ListChecks className="size-4" /> Queue</button>
    <button className={secondaryClass} onClick={() => setDrawer("history")}><History className="size-4" /> History</button>
  </>}>
    <StudySelectionBar />
    {error && <div className="mb-4 space-y-2"><StudyError message={error} /><button className={secondaryClass} onClick={refresh}>Try again</button></div>}
    {actionError && <div className="mb-4 space-y-2"><StudyError message={actionError} /><button className={secondaryClass} onClick={refresh}>Refresh queue</button></div>}
    {loading && !data && <StudyLoading label="Loading your revision queue..." />}
    <div className="grid items-start gap-5 min-[850px]:grid-cols-[minmax(230px,1fr)_minmax(0,2fr)]">
      <aside className={cardClass + " hidden min-[850px]:block"}>{queuePanel}</aside>
      <section className={cardClass + " min-h-80 p-5 sm:p-7"} aria-label="Active recall">
        {feedback && <p className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800" role="status">{feedback}</p>}
        {active ? <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-blue-700">Recall {visible.findIndex((item) => referenceKey(item) === referenceKey(active)) + 1} of {visible.length}</p>
            <span className={"rounded-md px-2 py-1 text-xs font-semibold " + labels[active.status]}>{active.status}</span>
          </div>
          <h2 className={serifClass + " mt-5 whitespace-pre-line break-words text-2xl leading-snug sm:text-3xl"}>{active.question}</h2>
          <p className="mt-3 text-sm text-slate-600">Unit {active.unit_number} · {topicLabel(active)}</p>
          {!!active.options?.length && <ol aria-label="Quiz options" className="mt-4 grid gap-2 text-sm text-[#414F60] sm:grid-cols-2">
            {active.options.map((option, index) => <li key={index} className="min-w-0 break-words rounded-md border border-slate-200 px-3 py-2"><span className="mr-2 font-semibold text-blue-700">{"ABCD"[index]}.</span>{option}</li>)}
          </ol>}
          {!showAnswer ? <button className={primaryClass + " mt-6"} onClick={() => { setFocus(referenceKey(active)); setRevealed(true); }}>Show Answer</button> :
            <div className="mt-5 space-y-5 border-t border-slate-200 pt-5">
              <div className="rounded-lg bg-green-100 p-4 leading-relaxed text-green-950">
                <p className="whitespace-pre-line break-words font-medium">{active.answer}</p>
                {active.explanation && <p className="mt-2 break-words text-sm text-green-900">{active.explanation}</p>}
              </div>
              <div>
                <h3 className="mb-3 font-semibold">How well did you remember?</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{ratings.map(([rating, timing]) => <button key={rating} disabled={saving || loading} className="rounded-lg border border-blue-500 px-2 py-2.5 text-sm text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50" onClick={() => void rate(rating)}><strong className="block">{rating}</strong><span className="text-xs text-slate-600">{timing}</span></button>)}</div>
                <p className="mt-2 text-xs text-slate-600">Initial intervals adjust with successful recall and an upcoming exam.</p>
              </div>
            </div>}
          <div className="mt-6 flex flex-wrap gap-x-4 gap-y-2 border-t border-slate-100 pt-4">
            {resources.map((resource) => <button key={resource.id} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-blue-700 hover:underline disabled:opacity-50" disabled={navigating} onClick={() => void openResource(resource)}><resource.icon className="size-4" />{resource.label}</button>)}
          </div>
        </> : <div className="flex min-h-64 flex-col items-start justify-center">
          <span className="mb-4 rounded-lg bg-blue-50 p-2.5 text-blue-700"><RefreshCw className="size-5" /></span>
          <h2 className={serifClass + " text-2xl"}>{queue.length ? "You're all caught up for today." : "No revision activities yet."}</h2>
          <p className="mt-2 max-w-md text-sm leading-6 text-slate-600">
            {next ? "Next scheduled recall " + reviewDate(next) + "." : "Complete a study session or practice a quiz to receive personalized revision suggestions."}
          </p>
          {!queue.length && <button className={primaryClass + " mt-5"} disabled={!selection.valid || loading} onClick={() => { setPractice(true); setFilter("ready"); }}>Start Revision</button>}
          {queue.length > 0 && <button className={secondaryClass + " mt-5"} onClick={() => setFilter("all")}>View all reviews</button>}
        </div>}
      </section>
    </div>
    <Sheet open={!!drawer} onOpenChange={(open) => { if (!open) setDrawer(null); }}>
      <SheetContent side="right" className="w-full max-w-none overflow-y-auto bg-white text-[#28384B] sm:max-w-lg">
        <header className="px-5 pt-6 pr-12"><SheetTitle className="text-xl">{drawer === "queue" ? "Revision queue" : "Revision history"}</SheetTitle><SheetDescription className="mt-1">{drawer === "queue" ? "Select a review to open its recall question." : "Recall ratings and previously saved revision plans."}</SheetDescription></header>
        {drawer === "queue" ? <div className="px-4 pb-4">{queuePanel}</div> : drawer === "history" ? <RevisionHistory history={data?.history || []} onChange={refresh} /> : null}
      </SheetContent>
    </Sheet>
  </DashboardShell>;
}

function QueueList({ queue, active, filter, onFilter, onPick }: { queue: RecallItem[]; active?: RecallItem; filter: "ready" | "all"; onFilter: (value: "ready" | "all") => void; onPick: (item: RecallItem) => void }) {
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-4">
      <h2 className="font-semibold">Revision queue</h2>
      <select className={fieldClass + " !mt-0 !min-h-8 !w-auto !py-1"} value={filter} aria-label="Filter revision queue" onChange={(event) => onFilter(event.target.value as "ready" | "all")}><option value="ready">Due</option><option value="all">All reviews</option></select>
    </div>
    {!queue.length && <p className="p-4 text-sm text-slate-600">No reviews in this view.</p>}
    <ol className="max-h-[34rem] divide-y divide-slate-100 overflow-y-auto">{queue.map((item) => {
      const selected = active && referenceKey(active) === referenceKey(item);
      return <li key={referenceKey(item)}><button aria-pressed={selected} className={"flex w-full items-center gap-2 border-l-4 px-3 py-3 text-left " + (selected ? "border-blue-600 bg-blue-50" : "border-transparent hover:bg-slate-50")} onClick={() => onPick(item)}>
        <div className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{topicLabel(item)}</span><span className="mt-1 block break-words text-xs text-slate-600">{item.reason}</span><span className={"mt-2 inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold " + labels[item.status]}>{item.status}</span></div><ChevronRight className="size-4 shrink-0 text-slate-500" />
      </button></li>;
    })}</ol>
  </>;
}

function RevisionHistory({ history, onChange }: { history: LearningSnapshot["history"]; onChange: () => void }) {
  const [plans, setPlans] = useState<RevisionPlan[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  useEffect(() => {
    let active = true;
    void getRevisionPlans(100).then((rows) => { if (active) setPlans(rows); }).catch((err: Error) => { if (active) setError(err.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return <div className="space-y-4 px-5 pb-6">
    {error && <StudyError message={error} />}
    <h3 className="font-semibold">Recent recall ratings</h3>
    {!history.length && <p className="text-sm text-slate-600">No recall ratings in the current selection.</p>}
    <ul className="divide-y divide-slate-200">{history.map((item, index) => <li className="py-2 text-sm" key={referenceKey(item) + item.at + index}><strong>{topicLabel(item)} · {item.rating}</strong><p className="text-xs text-slate-600">{reviewDate(item.at)} · Next {reviewDate(item.next_due)}</p></li>)}</ul>
    <h3 className="font-semibold">Previously saved revision plans</h3>
    {loading && <p className="text-sm text-slate-600">Loading saved plans...</p>}
    {!loading && !plans.length && <p className="text-sm text-slate-600">No previously saved revision plans.</p>}
    {plans.map((plan) => <details key={plan.id} className={cardClass + " p-3"}>
      <summary className="cursor-pointer text-sm font-semibold">{plan.title} · {plan.completed_count}/{plan.total_count}</summary>
      <ul className="mt-2 divide-y divide-slate-100">{plan.items.map((item) => <li key={item.id} className="py-2 text-sm">
        <form onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setSaving(item.id);
          setError("");
          void updateRevisionItem(plan.id, item.id, { notes: String(form.get("notes")).trim() || null, completed: form.get("completed") === "on" })
            .then((updated) => { setPlans((rows) => rows.map((row) => row.id === updated.id ? updated : row)); onChange(); })
            .catch((err: Error) => setError(err.message)).finally(() => setSaving(""));
        }}>
          <label className="flex items-center gap-2 font-medium"><input name="completed" type="checkbox" defaultChecked={item.completed} /> {item.subtopic_title || item.topic_title}</label>
          <p className="mt-1 text-xs text-slate-600">{item.revision_date} · Unit {item.unit_number}</p>
          <div className="mt-1 flex items-end gap-2"><label className="min-w-0 flex-1 text-xs">Notes<input className={fieldClass} name="notes" defaultValue={item.notes || ""} maxLength={500} /></label><button className={secondaryClass} disabled={!!saving}>Save</button></div>
        </form>
      </li>)}</ul>
    </details>)}
  </div>;
}
