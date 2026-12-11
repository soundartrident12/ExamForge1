"use client";

import {
  ArrowRight,
  Brain,
  CalendarCheck2,
  CalendarDays,
  Clock3,
  GraduationCap,
  Layers,
  ListChecks,
  NotebookPen,
  RefreshCw,
  Sparkles,
  Timer,
  TrendingUp,
} from "lucide-react";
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
  formatStudyDateTime,
} from "@/components/StudyUi";
import { useAuth } from "@/components/AuthProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { getStudyDashboard } from "@/lib/api";
import type { StudyDashboard } from "@/lib/types";

const quickLinks = [
  {
    href: "/study/planner",
    label: "Build a study plan",
    description: "Turn your syllabus into dated study, practice and revision tasks.",
    icon: CalendarDays,
  },
  {
    href: "/study/mind-maps",
    label: "Explore a mind map",
    description: "Drag, edit and save an interactive map of units, topics and subtopics.",
    icon: Brain,
  },
  {
    href: "/study/flashcards",
    label: "Review flashcards",
    description: "Use active recall and mark the cards you already know.",
    icon: Layers,
  },
  {
    href: "/study/quizzes",
    label: "Take a practice quiz",
    description: "Answer MCQs, see explanations and track your score over time.",
    icon: ListChecks,
  },
];

function percent(part: number, total: number): number {
  return total ? Math.round((part / total) * 100) : 0;
}

export default function StudyDashboardPage() {
  const { teacher } = useAuth();
  const [data, setData] = useState<StudyDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getStudyDashboard()
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your study dashboard.",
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

  const progress = data?.progress;
  const taskPercent = percent(
    progress?.completed_tasks ?? 0,
    (progress?.completed_tasks ?? 0) + (progress?.pending_tasks ?? 0),
  );
  const stats = [
    {
      label: "Active plans",
      value: progress?.active_plan_count ?? 0,
      note: `${progress?.plan_count ?? 0} saved`,
      icon: CalendarCheck2,
    },
    {
      label: "Tasks completed",
      value: progress?.completed_tasks ?? 0,
      note: `${progress?.pending_tasks ?? 0} pending`,
      icon: TrendingUp,
    },
    {
      label: "Study time done",
      value: formatMinutes(progress?.completed_minutes ?? 0),
      note: `of ${formatMinutes(progress?.planned_minutes ?? 0)} planned`,
      icon: Clock3,
    },
    {
      label: "Quiz average",
      value: `${progress?.quiz_average ?? 0}%`,
      note: `${progress?.quiz_attempts ?? 0} attempts`,
      icon: ListChecks,
    },
  ];

  return (
    <RequireAuth>
      <DashboardShell
        title="Study Overview"
        description="Your AI learning and planning workspace. It shares your teacher login and extracted syllabus, while all plans, notes and progress stay private to your account."
        actions={
          <Button asChild>
            <Link href="/study/planner">
              <Sparkles />
              Plan my study
            </Link>
          </Button>
        }
      >
        {error ? (
          <StudyError message={error} />
        ) : loading ? (
          <StudyLoading label="Assembling your study overview…" />
        ) : !data || !progress ? (
          <StudyEmpty
            title="Your study workspace is ready"
            description="Generate your first study plan from an uploaded syllabus to see progress here."
          />
        ) : (
          <div className="space-y-4">
            <Card>
              <CardContent className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 max-w-2xl">
                  <Badge variant="muted">
                    <GraduationCap />
                    One login · two workspaces
                  </Badge>
                  <h2 className="mt-3 text-xl font-semibold tracking-tight text-foreground">
                    Keep learning, {teacher?.full_name?.split(" ")[0] || "teacher"}.
                  </h2>
                  <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
                    {progress.syllabus_count
                      ? `${progress.syllabus_count} syllabus file(s), ${progress.unit_count} units and ${progress.topic_count} topics are ready to study.`
                      : "Upload a syllabus in the Exam workspace, then come back here to build a plan."}
                  </p>
                </div>
                <div className="w-full shrink-0 rounded-lg border border-border bg-muted/40 p-4 lg:w-64">
                  <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                    <span>Task progress</span>
                    <span className="font-semibold tabular-nums text-foreground">
                      {taskPercent}%
                    </span>
                  </div>
                  <div className="mt-2">
                    <Progress value={taskPercent} />
                  </div>
                  <p className="mt-3 text-xs leading-5 text-muted-foreground">
                    {progress.notes_count} notes · {progress.mind_map_count} mind maps ·{" "}
                    {progress.schedule_count} schedules
                  </p>
                </div>
              </CardContent>
            </Card>

            <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {stats.map((item) => (
                <Card key={item.label} className="stat-card">
                  <CardContent className="p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                          {item.label}
                        </p>
                        <p className="mt-2 truncate text-3xl font-semibold tracking-tight text-foreground">
                          {item.value}
                        </p>
                      </div>
                      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                        <item.icon className="size-5" />
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{item.note}</p>
                  </CardContent>
                </Card>
              ))}
            </section>

            <div className="grid gap-4 xl:grid-cols-[1.2fr_.8fr]">
              <Card className="min-w-0">
                <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
                  <div>
                    <CardTitle>Today&apos;s study tasks</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Scheduled for{" "}
                      {formatStudyDate(new Date().toISOString().slice(0, 10))}
                    </p>
                  </div>
                  <Link
                    href="/study/planner"
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-foreground hover:underline"
                  >
                    Open planner <ArrowRight className="size-3.5" />
                  </Link>
                </CardHeader>
                <CardContent>
                  {data.upcoming_tasks.length ? (
                    <ul className="space-y-2">
                      {data.upcoming_tasks.map((task) => (
                        <li
                          key={task.id}
                          className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="w-full truncate text-sm font-medium text-foreground">
                              {task.topic_title}
                              {task.subtopic_title ? ` → ${task.subtopic_title}` : ""}
                            </p>
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              Unit {task.unit_number} · {task.kind} · {task.priority} priority
                            </p>
                          </div>
                          <span className="rounded-full bg-background px-2.5 py-1 text-[11px] font-medium text-foreground ring-1 ring-border">
                            {formatMinutes(task.target_minutes)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="rounded-lg border border-dashed border-border bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
                      Nothing scheduled for today. Open a saved plan or build a new one.
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="min-w-0">
                <CardHeader>
                  <CardTitle>Saved plans</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Reopen any plan to update tasks and export it.
                  </p>
                </CardHeader>
                <CardContent>
                  {data.recent_plans.length ? (
                    <ul className="space-y-2">
                      {data.recent_plans.map((plan) => (
                        <li key={plan.id}>
                          <Link
                            href={`/study/planner?plan=${plan.id}`}
                            className="block rounded-lg border border-border bg-background p-3 transition hover:bg-muted/50"
                          >
                            <div className="flex min-w-0 items-start justify-between gap-2">
                              <p className="min-w-0 truncate text-sm font-medium text-foreground">
                                {plan.title}
                              </p>
                              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                                {plan.status}
                              </span>
                            </div>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {formatStudyDate(plan.start_date)} →{" "}
                              {formatStudyDate(plan.end_date)} · {plan.completed_count}/
                              {plan.task_count} tasks
                            </p>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="rounded-lg border border-dashed border-border bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
                      No plans yet.
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>

            <section className="grid gap-3 sm:grid-cols-2">
              {quickLinks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group flex min-w-0 items-start gap-3 rounded-lg border border-border bg-card p-4 transition hover:border-foreground/20 hover:bg-muted/40"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-background text-muted-foreground transition group-hover:bg-foreground group-hover:text-background">
                    <item.icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-foreground">
                      {item.label}
                    </span>
                    <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                      {item.description}
                    </span>
                  </span>
                  <ArrowRight className="mt-2 size-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
                </Link>
              ))}
            </section>

            <section className="grid gap-4 lg:grid-cols-3">
              <Card className="min-w-0">
                <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
                  <CardTitle className="text-sm">Recent notes</CardTitle>
                  <NotebookPen className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  {data.recent_notes.length ? (
                    <ul className="space-y-2">
                      {data.recent_notes.map((note) => (
                        <li key={note.id}>
                          <Link
                            href={`/study/notes?note=${note.id}`}
                            className="block rounded-md bg-muted/50 px-3 py-2 text-xs transition hover:bg-muted"
                          >
                            <span className="block font-medium text-foreground">
                              {note.title}
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              Unit {note.unit_number} · {note.generation_source}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">No notes yet.</p>
                  )}
                </CardContent>
              </Card>
              <Card className="min-w-0">
                <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
                  <CardTitle className="text-sm">Flashcards</CardTitle>
                  <Layers className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  {data.recent_decks.length ? (
                    <ul className="space-y-2">
                      {data.recent_decks.map((deck) => (
                        <li key={deck.id}>
                          <Link
                            href={`/study/flashcards?deck=${deck.id}`}
                            className="block rounded-md bg-muted/50 px-3 py-2 text-xs transition hover:bg-muted"
                          >
                            <span className="block font-medium text-foreground">
                              {deck.title}
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              {deck.known_count}/{deck.total_count} known
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">No decks yet.</p>
                  )}
                </CardContent>
              </Card>
              <Card className="min-w-0">
                <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
                  <CardTitle className="text-sm">Practice quizzes</CardTitle>
                  <RefreshCw className="size-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  {data.recent_quizzes.length ? (
                    <ul className="space-y-2">
                      {data.recent_quizzes.map((quiz) => (
                        <li key={quiz.id}>
                          <Link
                            href={`/study/quizzes?quiz=${quiz.id}`}
                            className="block rounded-md bg-muted/50 px-3 py-2 text-xs transition hover:bg-muted"
                          >
                            <span className="block font-medium text-foreground">
                              {quiz.title}
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              {quiz.questions.length} questions ·{" "}
                              {formatStudyDateTime(quiz.created_at)}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">No quizzes yet.</p>
                  )}
                </CardContent>
              </Card>
            </section>

            <Card className="min-w-0">
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
                <CardTitle className="text-base">This week&apos;s planned minutes</CardTitle>
                <Link
                  href="/study/progress"
                  className="inline-flex items-center gap-1 text-xs font-medium text-foreground hover:underline"
                >
                  Full progress tracker <ArrowRight className="size-3.5" />
                </Link>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-7 gap-2">
                  {Object.entries(progress.weekly_minutes).map(([day, minutes]) => {
                    const max = Math.max(1, ...Object.values(progress.weekly_minutes));
                    const height = Math.max(4, Math.round((minutes / max) * 76));
                    return (
                      <div key={day} className="flex flex-col items-center gap-2">
                        <div className="flex h-20 w-full items-end rounded-md bg-muted p-1">
                          <div
                            className="w-full rounded-sm bg-foreground"
                            style={{ height }}
                            title={`${minutes} minutes`}
                          />
                        </div>
                        <span className="text-[10px] font-medium text-muted-foreground">
                          {new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", {
                            weekday: "short",
                          })}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-4 text-xs leading-5 text-muted-foreground">
              <Timer className="mt-0.5 size-4 shrink-0" />
              <p>
                Priority and time suggestions are study-effort recommendations based on
                syllabus structure — not examination predictions.
              </p>
            </div>
          </div>
        )}
      </DashboardShell>
    </RequireAuth>
  );
}
