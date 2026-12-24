"use client";

import {
  ArrowRight,
  Brain,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  Layers,
  ListChecks,
  NotebookPen,
  Play,
  Plus,
  Square,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import {
  StudyError,
  StudyLoading,
  formatMinutes,
  formatStudyDate,
  useStudyDate,
} from "@/components/StudyUi";
import { useAuth } from "@/components/AuthProvider";
import {
  cardClass,
  primaryClass,
  secondaryClass,
  serifClass,
} from "@/components/learning/shared";
import { getStudyDashboard, updateStudyTask } from "@/lib/api";
import { clockLabel, parseDay } from "@/lib/studyCalendar";
import type { StudyDashboard, StudyPlanTask } from "@/lib/types";

const tools = [
  {
    href: "/study/mind-maps",
    label: "Mind Maps",
    description: "Turn units and topics into a visual map.",
    icon: Brain,
  },
  {
    href: "/study/notes",
    label: "AI Notes",
    description: "Generate structured notes for quick revision.",
    icon: NotebookPen,
  },
  {
    href: "/study/flashcards",
    label: "Flashcards",
    description: "Review key terms with active recall.",
    icon: Layers,
  },
  {
    href: "/study/quizzes",
    label: "Practice Quiz",
    description: "Test your recall with a quick quiz.",
    icon: ListChecks,
  },
];

function byStartTime(a: StudyPlanTask, b: StudyPlanTask): number {
  return (
    (a.start_minute ?? 1440) - (b.start_minute ?? 1440) || a.position - b.position
  );
}

function TaskStatus({ task }: { task: StudyPlanTask }) {
  if (task.status === "completed") {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#DCFCE7] px-2.5 py-0.5 text-[11px] font-semibold text-green-800">
        <Check className="size-3" aria-hidden />
        Completed
      </span>
    );
  }
  if (task.status === "skipped") {
    return (
      <span className="inline-flex shrink-0 items-center rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold text-[#64748B]">
        Skipped
      </span>
    );
  }
  if (task.started_at) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FEF3C7] px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
        <Clock3 className="size-3" aria-hidden />
        In progress
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center rounded-full bg-[#F1F5F9] px-2.5 py-0.5 text-[11px] font-semibold text-[#64748B]">
      Pending
    </span>
  );
}

export default function StudyDashboardPage() {
  const { teacher } = useAuth();
  const today = useStudyDate();
  const [data, setData] = useState<StudyDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void getStudyDashboard()
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setError(null);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your study overview.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const activePlan = data?.active_plan ?? null;
  const todayTasks = [...(data?.today_tasks ?? [])].sort(byStartTime);
  const scheduledTasks = todayTasks.filter((task) => task.status !== "skipped");
  const todayTotal = scheduledTasks.length;
  const todayCompleted = todayTasks.filter(
    (task) => task.status === "completed",
  ).length;
  const todayPending = todayTasks.filter(
    (task) => task.status === "pending",
  ).length;
  const todayPercent = todayTotal
    ? Math.round((todayCompleted / todayTotal) * 100)
    : 0;
  const todayPlannedMinutes = scheduledTasks.reduce(
    (sum, task) => sum + task.target_minutes,
    0,
  );
  const todayCompletedMinutes = todayTasks
    .filter((task) => task.status === "completed")
    .reduce((sum, task) => sum + task.target_minutes, 0);
  const remainingToday = Math.max(0, todayTotal - todayCompleted);
  const allCompleted = todayTotal > 0 && todayCompleted === todayTotal;
  const runningTaskId =
    todayTasks.find((task) => task.started_at)?.id ?? null;
  const anyBusy = !!busyTaskId;

  const fullName = teacher?.full_name?.trim() || "";
  const firstName = fullName ? fullName.split(/\s+/)[0] : "student";
  const currentDate = today
    ? parseDay(today).toLocaleDateString("en-IN", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "";
  const plannerHref = activePlan
    ? `/study/planner?plan=${encodeURIComponent(activePlan.id)}`
    : "/study/planner";
  const progressNote =
    todayTotal === 0
      ? "No tasks scheduled for today."
      : allCompleted
        ? "All tasks completed for today."
        : `${remainingToday} ${remainingToday === 1 ? "task" : "tasks"} remaining today.`;

  const stats = [
    {
      label: "Today's Tasks",
      value: String(todayTotal),
      note:
        todayTotal === 0
          ? "Nothing scheduled today"
          : todayPending > 0
            ? `${todayPending} pending`
            : "All tasks completed",
      icon: ListChecks,
      iconClass: "bg-[#DBEAFE] text-[#2563EB]",
    },
    {
      label: "Completed Tasks",
      value: String(todayCompleted),
      note:
        todayTotal === 0
          ? "Nothing completed today"
          : `of ${todayTotal} scheduled today`,
      icon: CheckCircle2,
      iconClass: "bg-[#DCFCE7] text-green-700",
    },
    {
      label: "Study Time",
      value: formatMinutes(todayCompletedMinutes),
      note:
        todayPlannedMinutes === 0
          ? "No time planned today"
          : `of ${formatMinutes(todayPlannedMinutes)} planned today`,
      icon: Clock3,
      iconClass: "bg-[#FEF3C7] text-amber-800",
    },
  ];

  async function patchTask(
    task: StudyPlanTask,
    patch: Parameters<typeof updateStudyTask>[2],
  ) {
    if (!activePlan || busyTaskId) return;
    const planId = activePlan.id;
    const scheduledDate = task.scheduled_date;
    setBusyTaskId(task.id);
    setActionError(null);
    try {
      const updated = await updateStudyTask(planId, task.id, patch);
      setData((current) => {
        if (!current) return current;
        return {
          ...current,
          active_plan: updated,
          today_tasks: updated.tasks
            .filter((item) => item.scheduled_date === scheduledDate)
            .sort(byStartTime),
        };
      });
    } catch (patchError) {
      setActionError(
        patchError instanceof Error
          ? patchError.message
          : "The task could not be updated.",
      );
    } finally {
      setBusyTaskId(null);
    }
  }

  return (
    <RequireAuth>
      <DashboardShell academic flush>
        <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <header className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h1 className={serifClass + " text-2xl sm:text-3xl"}>
                Study Overview
              </h1>
              {currentDate ? (
                <p className="mt-1 text-sm text-[#64748B]">{currentDate}</p>
              ) : null}
            </div>
            <Link
              href="/study/planner"
              className={primaryClass + " shrink-0 self-start sm:self-auto"}
            >
              <Plus className="size-4" aria-hidden />
              Plan my study
            </Link>
          </header>

          {error ? (
            <div className="space-y-3">
              <StudyError message={error} />
              <button
                type="button"
                className={secondaryClass}
                onClick={() => {
                  setLoading(true);
                  setError(null);
                  setReloadToken((value) => value + 1);
                }}
              >
                Try again
              </button>
            </div>
          ) : loading || !data ? (
            <StudyLoading label="Loading your study overview…" />
          ) : (
            <div className="space-y-5">
              <section className={cardClass + " p-5 sm:p-6"} aria-label="Welcome">
                <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <h2 className={serifClass + " text-xl sm:text-2xl"}>
                      Welcome back, {firstName}.
                    </h2>
                    <p className="mt-1.5 text-sm leading-6 text-[#414F60]">
                      You have{" "}
                      <span className="font-semibold text-[#28384B]">
                        {todayTotal} {todayTotal === 1 ? "task" : "tasks"}
                      </span>{" "}
                      scheduled today and{" "}
                      <span className="font-semibold text-[#28384B]">
                        {todayCompleted} completed
                      </span>
                      .
                    </p>
                  </div>
                  <div className="w-full shrink-0 lg:w-80">
                    <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#64748B]">
                      <span>Daily progress</span>
                      <span className="font-semibold tabular-nums text-[#28384B]">
                        {todayPercent}%
                      </span>
                    </div>
                    <progress
                      className="study-goal-track mt-2 block h-2.5 w-full"
                      aria-label="Daily study progress"
                      value={todayCompleted}
                      max={todayTotal || 1}
                    />
                    <p className="mt-2 text-xs text-[#64748B]">{progressNote}</p>
                  </div>
                </div>
              </section>

              <section
                className="grid gap-4 sm:grid-cols-3"
                aria-label="Today's summary"
              >
                {stats.map((item) => (
                  <div key={item.label} className={cardClass + " p-5"}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#64748B]">
                          {item.label}
                        </p>
                        <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums text-[#28384B]">
                          {item.value}
                        </p>
                      </div>
                      <span
                        className={
                          "grid size-10 shrink-0 place-items-center rounded-lg " +
                          item.iconClass
                        }
                      >
                        <item.icon className="size-5" aria-hidden />
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-[#64748B]">{item.note}</p>
                  </div>
                ))}
              </section>

              <section aria-labelledby="today-plan-heading">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2
                    id="today-plan-heading"
                    className={serifClass + " text-xl sm:text-2xl"}
                  >
                    Today&apos;s Study Plan
                  </h2>
                  <Link
                    href={plannerHref}
                    className="inline-flex items-center gap-1 text-sm font-semibold text-[#2563EB] hover:text-[#1D4ED8] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                  >
                    View Planner
                    <ArrowRight className="size-4" aria-hidden />
                  </Link>
                </div>

                <div className={cardClass + " p-4 sm:p-5"}>
                  {activePlan ? (
                    <>
                      <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#64748B]">
                            Active plan
                          </p>
                          <h3 className="mt-0.5 break-words text-base font-semibold text-[#28384B]">
                            {activePlan.title}
                          </h3>
                          <p className="mt-1 text-xs leading-5 text-[#64748B]">
                            {formatStudyDate(activePlan.start_date)} –{" "}
                            {formatStudyDate(activePlan.end_date)} ·{" "}
                            {activePlan.completed_count}/{activePlan.task_count}{" "}
                            tasks completed
                          </p>
                        </div>
                        {todayTotal > 0 ? (
                          <span className="inline-flex shrink-0 items-center rounded-full bg-[#DBEAFE] px-3 py-1 text-xs font-semibold text-[#1D4ED8]">
                            {todayCompleted} of {todayTotal} today
                          </span>
                        ) : null}
                      </div>

                      {allCompleted ? (
                        <div
                          role="status"
                          className="mt-4 flex items-start gap-2 rounded-lg bg-[#DCFCE7] px-4 py-3 text-sm text-green-800"
                        >
                          <CheckCircle2
                            className="mt-0.5 size-4 shrink-0"
                            aria-hidden
                          />
                          <p>
                            <span className="font-semibold">
                              All tasks completed for today.
                            </span>{" "}
                            Nice work — your plan for today is done.
                          </p>
                        </div>
                      ) : null}

                      {actionError ? (
                        <div className="mt-4">
                          <StudyError message={actionError} />
                        </div>
                      ) : null}

                      {todayTasks.length ? (
                        <ol className="mt-4 space-y-2.5">
                          {todayTasks.map((task) => {
                            const running = !!task.started_at;
                            const accent =
                              task.status === "completed"
                                ? "#16a34a"
                                : task.kind === "revision"
                                  ? "#8b5cf6"
                                  : "#2563eb";
                            return (
                              <li
                                key={task.id}
                                className="min-w-0 rounded-xl border border-l-4 border-[#E2E8F0] bg-white px-4 py-3.5"
                                style={{ borderLeftColor: accent }}
                              >
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <h3 className="min-w-0 break-words text-sm font-semibold text-[#28384B] sm:text-base">
                                        {task.subtopic_title || task.topic_title}
                                      </h3>
                                      <TaskStatus task={task} />
                                    </div>
                                    <p className="mt-1 break-words text-xs leading-5 text-[#64748B]">
                                      Unit {task.unit_number}
                                      {task.unit_title
                                        ? ` · ${task.unit_title}`
                                        : ""}
                                      {task.subtopic_title
                                        ? ` · ${task.topic_title}`
                                        : ""}
                                    </p>
                                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B]">
                                      <span className="inline-flex items-center gap-1">
                                        <Clock3
                                          className="size-3.5"
                                          aria-hidden
                                        />
                                        {task.start_minute != null
                                          ? `${clockLabel(task.start_minute)} · `
                                          : ""}
                                        {formatMinutes(task.target_minutes)}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span className="capitalize">
                                        {task.kind}
                                      </span>
                                    </p>
                                  </div>
                                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                                    {task.status === "pending" && !running ? (
                                      <button
                                        type="button"
                                        className={primaryClass}
                                        disabled={anyBusy || !!runningTaskId}
                                        title={
                                          runningTaskId
                                            ? "Complete or stop your running session first."
                                            : undefined
                                        }
                                        onClick={() =>
                                          void patchTask(task, {
                                            start_session: true,
                                          })
                                        }
                                      >
                                        <Play
                                          className="size-4"
                                          aria-hidden
                                        />
                                        Start Study
                                      </button>
                                    ) : null}
                                    {task.status === "pending" && running ? (
                                      <>
                                        <button
                                          type="button"
                                          className={primaryClass}
                                          disabled={anyBusy}
                                          onClick={() =>
                                            void patchTask(task, {
                                              status: "completed",
                                            })
                                          }
                                        >
                                          <Check
                                            className="size-4"
                                            aria-hidden
                                          />
                                          Finish
                                        </button>
                                        <button
                                          type="button"
                                          className={
                                            secondaryClass + " !px-2.5"
                                          }
                                          disabled={anyBusy}
                                          aria-label="Stop session without completing"
                                          title="Stop session"
                                          onClick={() =>
                                            void patchTask(task, {
                                              status: "pending",
                                            })
                                          }
                                        >
                                          <Square
                                            className="size-4"
                                            aria-hidden
                                          />
                                        </button>
                                      </>
                                    ) : null}
                                  </div>
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      ) : (
                        <div className="mt-4 rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-4 py-6 text-center">
                          <p className="text-sm font-medium text-[#28384B]">
                            No sessions scheduled for today
                          </p>
                          <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-[#64748B]">
                            Your active plan has no tasks for today. Open the
                            planner to review upcoming sessions or adjust your
                            timetable.
                          </p>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex flex-col gap-4 rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#DBEAFE] text-[#2563EB]">
                          <CalendarDays className="size-5" aria-hidden />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[#28384B]">
                            No active study plan
                          </p>
                          <p className="mt-1 text-sm leading-6 text-[#64748B]">
                            Create a study plan from your syllabus to see
                            today&apos;s topics and start studying.
                          </p>
                        </div>
                      </div>
                      <Link
                        href="/study/planner"
                        className={
                          primaryClass + " shrink-0 self-start sm:self-auto"
                        }
                      >
                        <Plus className="size-4" aria-hidden />
                        Create Study Plan
                      </Link>
                    </div>
                  )}
                </div>
              </section>

              <section aria-labelledby="quick-tools-heading">
                <h2
                  id="quick-tools-heading"
                  className={serifClass + " mb-3 text-xl sm:text-2xl"}
                >
                  Quick Study Tools
                </h2>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {tools.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      className="group flex min-w-0 flex-col rounded-xl border border-[#E2E8F0] bg-white p-3.5 transition hover:border-[#BFDBFE] hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 sm:p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#DBEAFE] text-[#2563EB]">
                          <item.icon className="size-5" aria-hidden />
                        </span>
                        <ArrowRight
                          className="size-4 shrink-0 text-[#64748B] transition group-hover:translate-x-0.5 group-hover:text-[#2563EB]"
                          aria-hidden
                        />
                      </div>
                      <span className="mt-3 break-words text-sm font-semibold text-[#28384B]">
                        {item.label}
                      </span>
                      <span className="mt-0.5 break-words text-xs leading-5 text-[#64748B]">
                        {item.description}
                      </span>
                    </Link>
                  ))}
                </div>
              </section>

              <Link
                href="/study/progress"
                className="group flex min-w-0 items-center justify-between gap-4 rounded-xl border border-[#E2E8F0] bg-white p-5 transition hover:border-[#BFDBFE] hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <span className="flex min-w-0 items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#DBEAFE] text-[#2563EB]">
                    <TrendingUp className="size-5" aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[#28384B] sm:text-base">
                      Learning Progress
                    </span>
                    <span className="mt-0.5 block text-sm leading-6 text-[#64748B]">
                      View performance, topic mastery and revision needs.
                    </span>
                  </span>
                </span>
                <ArrowRight
                  className="size-4 shrink-0 text-[#64748B] transition group-hover:translate-x-0.5 group-hover:text-[#2563EB]"
                  aria-hidden
                />
              </Link>
            </div>
          )}
        </div>
      </DashboardShell>
    </RequireAuth>
  );
}
