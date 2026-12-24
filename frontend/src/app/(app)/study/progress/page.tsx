"use client";

import { BarChart3 } from "lucide-react";
import { useRouter } from "next/navigation";
import { DashboardShell } from "@/components/DashboardShell";
import { StudySelectionBar } from "@/components/study-selection/StudySelectionBar";
import { StudyError, StudyLoading } from "@/components/StudyUi";
import { applyLearningTopic, cardClass, durationLabel, fieldClass, primaryClass, referenceKey, serifClass, topicLabel, useLearningSnapshot } from "@/components/learning/shared";
import { parseDay } from "@/lib/studyCalendar";
import type { LearningPeriod, LearningSnapshot } from "@/lib/types";
import { useState } from "react";

const periods: [LearningPeriod, string][] = [["today", "Today"], ["week", "This Week"], ["month", "This Month"], ["last30", "Last 30 Days"], ["all", "All Time"]];
const emptyText = "text-sm leading-6 text-slate-600";
const percent = (numerator: number, denominator: number) => denominator ? Math.round(numerator * 100 / denominator) + "%" : "No data yet";

export default function LearningProgressPage() {
  const [period, setPeriod] = useState<LearningPeriod>("week");
  const [navigationError, setNavigationError] = useState("");
  const router = useRouter();
  const { selection, data, loading, error, refresh } = useLearningSnapshot("progress", period);
  const metrics = [
    ["Syllabus Coverage", data ? percent(data.coverage.completed, data.coverage.total) : "No data yet"],
    ["Quiz Accuracy", data ? percent(data.quiz.correct, data.quiz.graded) : "No data yet"],
    ["Reviews Completed", data?.reviews.due ? data.reviews.completed + "/" + data.reviews.due : "No data yet"],
    ["Study Time", data?.study_seconds ? durationLabel(data.study_seconds) : "No data yet"],
  ];
  const attention = data?.mastery.filter((topic) => topic.needs_attention).sort((a, b) => a.score - b.score) || [];

  return <DashboardShell academic title="Learning Progress" actions={
    <label className="min-w-36"><span className="sr-only">Reporting period</span><select className={fieldClass + " !mt-0"} value={period} onChange={(event) => setPeriod(event.target.value as LearningPeriod)}>{periods.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
  }>
    <StudySelectionBar />
    {!selection.valid && <p className="mb-4 text-sm text-slate-600">Select study material to view its learning activity.</p>}
    {error && <div className="mb-4 space-y-2"><StudyError message={error} /><button type="button" className="text-sm font-semibold text-blue-700" onClick={refresh}>Try again</button></div>}
    {navigationError && <StudyError message={navigationError} />}
    <section aria-label="Learning summary" className={cardClass + " mb-5 grid grid-cols-2 divide-slate-200 sm:grid-cols-4"} aria-busy={loading}>
      {metrics.map(([label, value], index) => <div key={label} className={"min-w-0 px-4 py-4 sm:px-5 " + (index % 2 === 1 ? "border-l border-slate-200 " : "") + (index > 1 ? "border-t border-slate-200 sm:border-t-0 " : "") + (index === 2 ? "sm:border-l " : "")}>
        <p className="text-xs font-medium text-slate-600 sm:text-sm" title={index === 0 ? "Distinct topics with a completed study session divided by the number of selected topics." : undefined}>{label}</p>
        <p className={value === "No data yet" ? "mt-2 text-sm font-semibold text-slate-500" : serifClass + " mt-1 text-2xl !text-blue-700 sm:text-3xl"}>{value}</p>
      </div>)}
    </section>
    {loading && !data && <StudyLoading label="Loading learning activity..." />}
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section className={cardClass + " p-4 sm:p-5"}>
        <h2 className="mb-4 text-lg font-semibold">Study Activity</h2>
        {data?.study_seconds ? <StudyChart records={data.activity} /> :
          <div className="flex min-h-36 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-200 px-4 text-center">
            <BarChart3 className="size-5 text-slate-500" />
            <p className="text-sm font-medium">No timed study sessions in this period</p>
            <p className={emptyText}>Start and finish a session in Study Planner to record its duration.</p>
          </div>}
      </section>
      <section className={cardClass + " p-4 sm:p-5"}>
        <h2 className="mb-3 text-lg font-semibold">Topic Mastery</h2>
        {data?.mastery.length ? <>
          <ul className="max-h-[23rem] space-y-3 overflow-y-auto pr-1">
            {data.mastery.map((topic) => <li key={referenceKey(topic)}>
              <div className="mb-1 flex items-start justify-between gap-2 text-sm"><span className="min-w-0 break-words font-medium" title={"Unit " + topic.unit_number}>{topicLabel(topic)}</span><span className="shrink-0 font-semibold tabular-nums">{topic.score}%</span></div>
              <meter min={0} max={100} value={topic.score} aria-label={topicLabel(topic) + " mastery"} className="sr-only" />
              <div aria-hidden className="h-2 overflow-hidden rounded-full bg-slate-200"><div className={"h-full rounded-full " + (topic.score >= 80 ? "bg-green-600" : topic.score >= 70 ? "bg-blue-600" : topic.score >= 55 ? "bg-amber-600" : "bg-red-600")} style={{ width: topic.score + "%" }} /></div>
            </li>)}
          </ul>
          <details className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-600"><summary className="cursor-pointer font-medium text-blue-700">How mastery is calculated</summary><p className="mt-2 leading-relaxed">Each available source has equal weight. We average quiz accuracy, attributable flashcard recall, and revision ratings from the selected period. Ratings are scored at 0, 40, 80 and 100 for Again, Hard, Good and Easy. Topics without evidence are omitted.</p></details>
        </> : <p className={emptyText}>No attributable quiz answers, flashcard reviews, or recall ratings in this period.</p>}
      </section>
    </div>
    <section className={cardClass + " mt-5 p-4 sm:p-5"}>
      <h2 className="mb-3 text-lg font-semibold">Needs Attention</h2>
      {!attention.length ? <p className={emptyText}>No topics with at least two graded answers and accuracy below 70% in this period.</p> :
        <table className="w-full table-fixed border-collapse text-left text-sm">
          <thead className="bg-slate-100 text-xs text-slate-600"><tr><th className="w-1/2 rounded-l-md p-2 sm:p-3">Topic</th><th className="p-2 sm:p-3">Last Quiz</th><th className="rounded-r-md p-2 sm:p-3">Action</th></tr></thead>
          <tbody className="divide-y divide-slate-200">{attention.map((topic) => <tr key={referenceKey(topic)}><th scope="row" className="break-words p-2 font-medium sm:p-3">{topicLabel(topic)}<span className="block text-xs text-slate-500">Unit {topic.unit_number}</span></th><td className="p-2 font-semibold tabular-nums text-amber-800 sm:p-3">{topic.last_quiz == null ? "—" : topic.last_quiz + "%"}</td><td className="p-2 sm:p-3"><button className={primaryClass + " !px-2 sm:!px-4"} onClick={() => {
            if (!applyLearningTopic(selection, topic)) { setNavigationError("This topic no longer exists in the extracted outline."); return; }
            router.push("/study/revision?practice=1");
          }}>Review</button></td></tr>)}</tbody>
        </table>}
    </section>
  </DashboardShell>;
}

function StudyChart({ records }: { records: LearningSnapshot["activity"] }) {
  const [focused, setFocused] = useState<string | null>(null);
  const long = records.length > 31;
  const grouped = new Map<string, number>();
  for (const item of records) {
    const key = long ? item.date.slice(0, 7) + "-01" : item.date;
    grouped.set(key, (grouped.get(key) || 0) + item.seconds);
  }
  const bars = [...grouped].map(([date, seconds]) => ({
    date, seconds,
    short: parseDay(date).toLocaleDateString("en", long ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" }),
    label: parseDay(date).toLocaleDateString("en", long ? { month: "long", year: "numeric" } : { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
  }));
  const observedMax = Math.max(...bars.map((item) => item.seconds));
  const stepSeconds = observedMax >= 60 ? Math.ceil(observedMax / 240) * 60 : Math.max(1, Math.ceil(observedMax / 4));
  const maxSeconds = stepSeconds * 4;
  const inspected = bars.find((item) => item.date === focused);
  return <figure aria-label="Recorded study duration">
    <figcaption className="mb-2 flex min-h-6 items-center justify-between gap-2 text-xs text-slate-600">
      <span>Minutes</span>
      {inspected && <span className="rounded bg-blue-50 px-2 py-1 font-medium text-blue-800" role="status">{inspected.label} · {inspected.seconds < 60 ? inspected.seconds + " sec" : durationLabel(inspected.seconds)}</span>}
    </figcaption>
    <div className="relative grid h-52 grid-cols-[2rem_minmax(0,1fr)] gap-2">
      <div className="relative text-right text-[10px] text-slate-600">
        {[0, 1, 2, 3, 4].map((step) => <span key={step} className="absolute right-0 translate-y-1/2 tabular-nums" style={{ bottom: step * 25 + "%" }}>{Number((stepSeconds * step / 60).toFixed(2))}</span>)}
      </div>
      <div className="relative min-w-0 border-l border-slate-300">
        {[0, 1, 2, 3, 4].map((step) => <div key={step} className="absolute inset-x-0 border-t border-slate-200" style={{ bottom: step * 25 + "%" }} />)}
        <div className="relative flex h-full items-stretch justify-around gap-px px-0.5 sm:gap-1">
          {bars.map((item) => <button key={item.date} title={item.label + " · " + durationLabel(item.seconds)} aria-label={item.label + ", " + durationLabel(item.seconds)}
            onMouseEnter={() => setFocused(item.date)} onMouseLeave={() => setFocused(null)} onFocus={() => setFocused(item.date)} onBlur={() => setFocused(null)} onClick={() => setFocused(item.date)}
            className="group relative flex min-w-0 flex-1 items-end justify-center rounded-t focus-visible:outline-2 focus-visible:outline-blue-600">
            <span className="w-4/5 max-w-16 rounded-t bg-blue-600 group-hover:bg-blue-800" style={{ height: item.seconds / maxSeconds * 100 + "%" }} />
          </button>)}
        </div>
      </div>
    </div>
    <div className="ml-10 flex justify-between gap-2 py-2 text-[10px] text-slate-600 sm:text-xs">
      {bars.filter((_, index) => bars.length <= 7 || index % Math.ceil(bars.length / 6) === 0 || index === bars.length - 1).map((item) => <span key={item.date}>{item.short}</span>)}
    </div>
  </figure>;
}
