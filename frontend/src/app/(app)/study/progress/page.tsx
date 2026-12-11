"use client";

import {
  ArrowRight,
  BookOpenCheck,
  Brain,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Layers,
  ListChecks,
  NotebookPen,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import { motion } from "framer-motion";
import Link from "next/link";
import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import {
  StudyEmpty,
  StudyError,
  StudyLoading,
  formatMinutes,
  formatStudyDate,
} from "@/components/StudyUi";
import { getStudyProgress } from "@/lib/api";
import type { StudyProgress } from "@/lib/types";

function percent(part: number, total: number): number {
  return total ? Math.round((part / total) * 100) : 0;
}

function Ring({ value, label }: { value: number; label: string }) {
  const circumference = 2 * Math.PI * 42;
  const offset = circumference - (Math.min(100, Math.max(0, value)) / 100) * circumference;
  return (
    <div className="relative h-32 w-32">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r="42" fill="none" stroke="#f0f0f0" strokeWidth="10" />
        <circle
          cx="50"
          cy="50"
          r="42"
          fill="none"
          stroke="url(#studyRing)"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className="transition-all duration-700"
        />
        <defs>
          <linearGradient id="studyRing" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#a3a3a3" />
            <stop offset="100%" stopColor="#171717" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-semibold tracking-[-0.04em] text-foreground">
          {value}%
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
          {label}
        </span>
      </div>
    </div>
  );
}

export default function StudyProgressPage() {
  const [progress, setProgress] = useState<StudyProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getStudyProgress()
      .then((result) => {
        if (!cancelled) setProgress(result);
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your study progress.",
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

  const taskPercent = progress
    ? percent(progress.completed_tasks, progress.completed_tasks + progress.pending_tasks)
    : 0;
  const revisionPercent = progress
    ? percent(progress.revision_completed, progress.revision_total)
    : 0;
  const flashcardPercent = progress
    ? percent(progress.flashcard_known, progress.flashcard_total)
    : 0;
  const timePercent = progress
    ? percent(progress.completed_minutes, progress.planned_minutes)
    : 0;

  const metrics = progress
    ? [
        {
          label: "Study plans",
          value: progress.plan_count,
          note: `${progress.active_plan_count} active · ${progress.completed_plans} completed`,
          icon: CalendarDays,
        },
        {
          label: "Tasks",
          value: progress.completed_tasks,
          note: `${progress.pending_tasks} pending`,
          icon: CheckCircle2,
        },
        {
          label: "Study time",
          value: formatMinutes(progress.completed_minutes),
          note: `of ${formatMinutes(progress.planned_minutes)} planned`,
          icon: Clock3,
        },
        {
          label: "Quiz average",
          value: `${progress.quiz_average}%`,
          note: `${progress.quiz_attempts} attempt(s)`,
          icon: ListChecks,
        },
        {
          label: "Notes",
          value: progress.notes_count,
          note: "editable and exportable",
          icon: NotebookPen,
        },
        {
          label: "Mind maps",
          value: progress.mind_map_count,
          note: "interactive and saved",
          icon: Brain,
        },
        {
          label: "Schedules",
          value: progress.schedule_count,
          note: "timed study sessions",
          icon: RefreshCw,
        },
        {
          label: "Syllabus",
          value: progress.unit_count,
          note: `${progress.syllabus_count} file(s) · ${progress.topic_count} topics`,
          icon: BookOpenCheck,
        },
      ]
    : [];

  const maxWeekly = progress
    ? Math.max(1, ...Object.values(progress.weekly_minutes))
    : 1;

  return (
    <RequireAuth>
      <DashboardShell
        title="Progress Tracker"
        description="A single view of plan completion, study time, revision coverage, flashcard recall and quiz scores. Everything is calculated from your saved STUDY records."
      >
        {error ? (
          <StudyError message={error} />
        ) : loading ? (
          <StudyLoading label="Calculating your progress…" />
        ) : !progress ? (
          <StudyEmpty
            title="No progress recorded yet"
            description="Create a study plan, review flashcards or take a quiz, then return here."
          />
        ) : (
          <div className="space-y-4">
            <section className="grid gap-4 rounded-lg border border-border bg-card p-5 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { value: taskPercent, label: "Tasks" },
                { value: timePercent, label: "Study time" },
                { value: revisionPercent, label: "Revision" },
                { value: flashcardPercent, label: "Recall" },
              ].map((ring) => (
                <div
                  key={ring.label}
                  className="flex flex-col items-center gap-2 rounded-lg bg-muted/40 p-4"
                >
                  <Ring value={ring.value} label={ring.label} />
                  <p className="text-[11px] leading-5 text-muted-foreground">
                    {ring.label === "Tasks" &&
                      `${progress.completed_tasks}/${progress.completed_tasks + progress.pending_tasks} tasks completed`}
                    {ring.label === "Study time" &&
                      `${formatMinutes(progress.completed_minutes)} of ${formatMinutes(progress.planned_minutes)}`}
                    {ring.label === "Revision" &&
                      `${progress.revision_completed}/${progress.revision_total} revision items`}
                    {ring.label === "Recall" &&
                      `${progress.flashcard_known}/${progress.flashcard_total} cards known`}
                  </p>
                </div>
              ))}
            </section>

            <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {metrics.map((metric, index) => (
                <motion.div
                  key={metric.label}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: index * 0.04 }}
                  className="rounded-lg border border-border bg-card p-4"
                >
                  <div className="flex items-start justify-between">
                    <span className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-foreground">
                      <metric.icon className="h-4 w-4" />
                    </span>
                    <span className="text-xl font-semibold tracking-[-0.04em] text-foreground">
                      {metric.value}
                    </span>
                  </div>
                  <p className="mt-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    {metric.label}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">{metric.note}</p>
                </motion.div>
              ))}
            </section>

            <div className="grid gap-4 lg:grid-cols-[1.1fr_.9fr]">
              <section className="min-w-0 rounded-lg border border-border bg-card p-5">
                <div className="flex items-center justify-between">
                  <h2 className="type-card-title text-foreground">This week</h2>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-foreground">
                    <TrendingUp className="h-3.5 w-3.5" />
                    planned minutes
                  </span>
                </div>
                <div className="mt-4 grid grid-cols-7 gap-2">
                  {Object.entries(progress.weekly_minutes).map(([day, minutes]) => {
                    const height = Math.max(6, Math.round((minutes / maxWeekly) * 96));
                    return (
                      <div key={day} className="flex flex-col items-center gap-2">
                        <span className="text-[10px] font-semibold text-muted-foreground">
                          {minutes ? `${minutes}m` : ""}
                        </span>
                        <div className="flex h-24 w-full items-end rounded-lg bg-muted p-1">
                          <div
                            className="w-full rounded-md bg-foreground transition-all"
                            style={{ height }}
                            title={`${minutes} minutes planned`}
                          />
                        </div>
                        <span className="text-[10px] font-semibold text-muted-foreground">
                          {new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", {
                            weekday: "short",
                          })}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="min-w-0 rounded-lg border border-border bg-card p-5">
                <div className="flex items-center justify-between">
                  <h2 className="type-card-title text-foreground">Today</h2>
                  <Link
                    href="/study/planner"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-foreground hover:underline"
                  >
                    Open planner <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {formatStudyDate(new Date().toISOString().slice(0, 10))}
                </p>
                {progress.today_tasks.length ? (
                  <ul className="mt-3 space-y-2">
                    {progress.today_tasks.map((task) => (
                      <li
                        key={task.id}
                        className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="w-full truncate text-xs font-semibold text-foreground">
                            {task.topic_title}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            Unit {task.unit_number} · {task.kind}
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-foreground">
                          {formatMinutes(task.target_minutes)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 rounded-lg border border-dashed border-border bg-muted/40 px-4 py-8 text-center text-xs text-muted-foreground">
                    Nothing due today. Plan a session or review a deck.
                  </p>
                )}
              </section>
            </div>

            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { href: "/study/planner", label: "Plan study", icon: CalendarDays },
                { href: "/study/revision", label: "Revision planner", icon: RefreshCw },
                { href: "/study/flashcards", label: "Review cards", icon: Layers },
                { href: "/study/quizzes", label: "Practice quiz", icon: ListChecks },
              ].map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-3 text-xs font-medium text-muted-foreground transition hover:border-foreground/25 hover:bg-muted"
                >
                  <link.icon className="h-4 w-4 text-foreground" />
                  {link.label}
                </Link>
              ))}
            </section>
          </div>
        )}
      </DashboardShell>
    </RequireAuth>
  );
}
