"use client";

import {
  AlertTriangle,
  ArrowLeft,
  BookOpenCheck,
  CalendarDays,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { AnswerKeyView } from "@/components/AnswerKeyView";
import { ExamPaper } from "@/components/ExamPaper";
import { GenerationProgress } from "@/components/GenerationProgress";
import { QuestionEditDialog } from "@/components/QuestionEditDialog";
import { useToast } from "@/components/ToastProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  downloadPaperFile,
  getAnswerKey,
  getPaper,
  paperStreamUrl,
  regenerateQuestion,
  retryPaper,
  type PaperDownloadKind,
} from "@/lib/api";
import type {
  Answer,
  AnswerKeyEntry,
  AnswerKeyResponse,
  PaperDetail,
  Question,
  PaperStatus,
  RegenerateResponse,
} from "@/lib/types";

type Tab = "paper" | "answers";

const statusLabels: Record<PaperStatus, string> = {
  queued: "Queued",
  processing: "Generating",
  ready: "Ready",
  failed: "Failed",
};

function statusVariant(status: PaperStatus) {
  if (status === "ready") return "default" as const;
  if (status === "failed") return "destructive" as const;
  if (status === "processing") return "outline" as const;
  return "muted" as const;
}

function keyFor(question: { question_number: number; variant: string }): string {
  return `${question.question_number}${question.variant}`;
}

export function PaperWorkspace() {
  const params = useParams<{ id: string }>();
  const paperId = params?.id ?? "";
  const { pushToast } = useToast();
  const [paper, setPaper] = useState<PaperDetail | null>(null);
  const [answerKey, setAnswerKey] = useState<AnswerKeyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [answerKeyError, setAnswerKeyError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("paper");
  const [regenerating, setRegenerating] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [editing, setEditing] = useState<{
    question: Question;
    answer?: Answer;
  } | null>(null);
  const [unitFilter, setUnitFilter] = useState<string>("all");
  const [partFilter, setPartFilter] = useState<string>("all");
  const [downloading, setDownloading] = useState<string | null>(null);

  async function handleDownload(kind: PaperDownloadKind) {
    if (downloading) return;
    setDownloading(kind);
    try {
      await downloadPaperFile(paperId, kind);
    } catch (downloadError) {
      pushToast(
        downloadError instanceof Error
          ? downloadError.message
          : "Could not download the file.",
        "error",
      );
    } finally {
      setDownloading(null);
    }
  }

  const loadFull = useCallback(async () => {
    const detail = await getPaper(paperId);
    setPaper(detail);
    if (detail.status === "ready") {
      try {
        const key = await getAnswerKey(paperId);
        setAnswerKey(key);
        setAnswerKeyError(null);
      } catch (keyError) {
        setAnswerKeyError(
          keyError instanceof Error ? keyError.message : "Could not load the answer key.",
        );
      }
    }
    return detail;
  }, [paperId]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const detail = await getPaper(paperId);
        if (cancelled) return;
        setPaper(detail);
        if (detail.status === "ready") {
          try {
            const key = await getAnswerKey(paperId);
            if (!cancelled) {
              setAnswerKey(key);
              setAnswerKeyError(null);
            }
          } catch (keyError) {
            if (!cancelled) {
              setAnswerKeyError(
                keyError instanceof Error
                  ? keyError.message
                  : "Could not load the answer key.",
              );
            }
          }
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load this question paper.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [paperId]);

  const paperStatus = paper?.status;

  useEffect(() => {
    const currentStatus = paperStatus;
    if (!currentStatus || currentStatus === "ready" || currentStatus === "failed") return;
    const source = new EventSource(paperStreamUrl(paperId), {
      withCredentials: true,
    });
    const onUnitStarted = (event: MessageEvent<string>) => {
      const data = JSON.parse(event.data) as { unit_number?: number; message?: string };
      setPaper((current) => current ? {
        ...current,
        progress: {
          ...current.progress,
          stage: "generating",
          message: data.message || null,
          units: current.progress.units.map((unit) =>
            unit.unit === data.unit_number ? { ...unit, status: "generating" as const, error: null } : unit,
          ),
        },
      } : current);
    };
    const onUnitCompleted = (event: MessageEvent<string>) => {
      const data = JSON.parse(event.data) as {
        unit_number?: number;
        questions: Array<{ question?: Question; answer: Answer } & Partial<Question>>;
      };
      const incoming = data.questions.map((item) => {
        const question = item.question || (item as Question);
        return {
          question: {
            ...question,
            id: question.id || `${paperId}-${question.question_number}-${question.variant}`,
            position: question.position || question.question_number,
          } as Question,
          answer: item.answer,
        };
      });
      setPaper((current) => {
        if (!current) return current;
        const byKey = new Map(current.questions.map((item) => [keyFor(item), item]));
        incoming.forEach(({ question }) => byKey.set(keyFor(question), question));
        const units = current.progress.units.map((unit) =>
          unit.unit === data.unit_number
            ? { ...unit, status: "done" as const, error: null }
            : unit,
        );
        const done = units.filter((unit) => unit.status === "done").length;
        return {
          ...current,
          questions: [...byKey.values()].sort((a, b) => a.question_number - b.question_number),
          progress: {
            ...current.progress,
            percent: units.length ? Math.min(83, 3 + Math.round((done / units.length) * 80)) : current.progress.percent,
            message: data.unit_number ? `Unit ${data.unit_number} complete` : current.progress.message,
            units,
          },
        };
      });
    };
    const onCompleted = () => {
      source.close();
      void loadFull();
    };
    const onFailed = (event: MessageEvent<string>) => {
      const data = JSON.parse(event.data) as { message?: string; failed_units?: number[] };
      source.close();
      setPaper((current) => current ? {
        ...current,
        status: "failed",
        error_message: data.message || "Generation failed",
        progress: {
          ...current.progress,
          stage: "failed",
          units: current.progress.units.map((unit) =>
            data.failed_units?.includes(unit.unit)
              ? { ...unit, status: "failed" as const, error: data.message || null }
              : unit,
          ),
        },
      } : current);
    };
    source.addEventListener("unit_started", onUnitStarted);
    source.addEventListener("unit_completed", onUnitCompleted);
    source.addEventListener("paper_completed", onCompleted);
    source.addEventListener("paper_failed", onFailed);
    source.onerror = () => {
      // EventSource automatically reconnects; the backend replays completed units.
    };
    return () => source.close();
  }, [paperStatus, paperId, loadFull]);

  async function handleRetry() {
    if (retrying) return;
    setRetrying(true);
    try {
      await retryPaper(paperId);
      const refreshed = await getPaper(paperId);
      setPaper(refreshed);
      setAnswerKey(null);
      setError(null);
      pushToast("Retrying failed units. Completed units are kept.", "info");
    } catch (retryError) {
      pushToast(
        retryError instanceof Error ? retryError.message : "Could not retry generation.",
        "error",
      );
    } finally {
      setRetrying(false);
    }
  }

  function applyQuestionUpdate(result: RegenerateResponse) {
    const key = keyFor(result.question);
    setPaper((current) =>
      current
        ? {
            ...current,
            questions: current.questions.map((item) =>
              keyFor(item) === key ? result.question : item,
            ),
          }
        : current,
    );
    setAnswerKey((current) =>
      current
        ? {
            ...current,
            entries: current.entries.map((entry) =>
              keyFor(entry.question) === key
                ? { question: result.question, answer: result.answer }
                : entry,
            ),
          }
        : current,
    );
  }

  function handleEdit(question: Question) {
    const entry = answerKey?.entries.find(
      (item) => keyFor(item.question) === keyFor(question),
    );
    setEditing({ question, answer: entry?.answer });
  }

  function handleEditFromKey(entry: AnswerKeyEntry) {
    setEditing({ question: entry.question, answer: entry.answer });
  }

  function handleEditSaved(result: RegenerateResponse) {
    applyQuestionUpdate(result);
    setEditing(null);
    pushToast("Question and answer key updated.", "success");
  }

  async function handleRegenerate(question: Question) {
    const key = keyFor(question);
    if (
      !window.confirm(
        `Regenerate Q${question.question_number}${question.variant ? ` (${question.variant})` : ""}? This calls the AI and may take up to a minute.`,
      )
    ) {
      return;
    }
    setRegenerating(key);
    try {
      const result = await regenerateQuestion(
        paperId,
        question.question_number,
        question.variant === "a" || question.variant === "b"
          ? question.variant
          : undefined,
      );
      applyQuestionUpdate(result);
      pushToast("Question and answer key updated.", "success");
    } catch (regenerateError) {
      pushToast(
        regenerateError instanceof Error
          ? regenerateError.message
          : "Could not regenerate the question.",
        "error",
      );
    } finally {
      setRegenerating(null);
    }
  }

  function handleRegenerateFromKey(entry: AnswerKeyEntry) {
    void handleRegenerate(entry.question);
  }

  if (loading) {
    return (
      <Card className="flex min-h-[420px] flex-col items-center justify-center p-8 text-center">
        <span className="grid size-12 place-items-center rounded-lg bg-muted text-muted-foreground">
          <Loader2 className="size-6 animate-spin" />
        </span>
        <h1 className="mt-4 text-xl font-semibold tracking-tight text-foreground">
          Opening your examination paper
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Fetching saved questions and generation status…
        </p>
      </Card>
    );
  }

  if (error || !paper) {
    return (
      <Card className="mx-auto w-full max-w-3xl border-destructive/20 p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-destructive" />
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-foreground">
              Could not open this paper
            </h1>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">
              {error || "The paper could not be found."}
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" onClick={() => window.location.reload()}>
                Try again
              </Button>
              <Button asChild variant="outline">
                <Link href="/dashboard">Back to dashboard</Link>
              </Button>
            </div>
          </div>
        </div>
      </Card>
    );
  }

  const notReady = paper.status === "queued" || paper.status === "processing";
  const isReady = paper.status === "ready";
  const hasLivePreview = paper.questions.length > 0;
  const visibleQuestions = paper.questions.filter(
    (question) =>
      (unitFilter === "all" || String(question.unit_number) === unitFilter) &&
      (partFilter === "all" || question.part === partFilter),
  );
  const visiblePaper = { ...paper, questions: visibleQuestions };
  const visibleAnswerKey = answerKey
    ? {
        ...answerKey,
        entries: answerKey.entries.filter(
          (entry) =>
            (unitFilter === "all" || String(entry.question.unit_number) === unitFilter) &&
            (partFilter === "all" || entry.question.part === partFilter),
        ),
      }
    : null;

  const downloads: { kind: PaperDownloadKind; label: string; variant: "default" | "outline" | "secondary" }[] = [
    { kind: "question-pdf", label: "Question paper · PDF", variant: "default" },
    { kind: "question-docx", label: "Question paper · Word", variant: "outline" },
    { kind: "answer-pdf", label: "Answer key · PDF", variant: "secondary" },
    { kind: "answer-docx", label: "Answer key · Word", variant: "outline" },
  ];

  return (
    <div className="w-full">
      <div className="no-print">
        <Link
          href="/papers"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          All question papers
        </Link>

        <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={statusVariant(paper.status)}>
                {paper.status === "processing" || paper.status === "queued" ? (
                  <Loader2 className="size-3 animate-spin" />
                ) : null}
                {statusLabels[paper.status]}
              </Badge>
              <span className="text-[11px] text-muted-foreground">
                {paper.model_name || "AI generation"}
              </span>
            </div>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {paper.subject_name}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>
                {paper.course_code ? `${paper.course_code} · ` : ""}
                {paper.exam_title}
              </span>
              {paper.exam_date ? (
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="size-3" />
                  {paper.exam_date}
                </span>
              ) : null}
              <span>{paper.duration}</span>
              <Badge variant="muted">{paper.difficulty} difficulty</Badge>
            </div>
          </div>

          {isReady ? (
            <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              {downloads.map((item) => (
                <Button
                  key={item.kind}
                  type="button"
                  variant={item.variant}
                  size="sm"
                  onClick={() => void handleDownload(item.kind)}
                  disabled={Boolean(downloading)}
                  className="justify-start sm:justify-center"
                >
                  {downloading === item.kind ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <Download />
                  )}
                  {item.label}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {notReady ? (
        <div className="mt-6">
          <GenerationProgress paper={paper} />
        </div>
      ) : null}

      {paper.status === "failed" ? (
        <div className="mt-6 space-y-4">
          <GenerationProgress paper={paper} />
          <div className="mx-auto flex max-w-3xl flex-wrap justify-center gap-3">
            <Button type="button" onClick={() => void handleRetry()} disabled={retrying}>
              <RotateCcw className={retrying ? "animate-spin" : undefined} />
              {retrying ? "Retrying failed units…" : "Retry failed units"}
            </Button>
            <Button asChild variant="outline">
              <Link href="/dashboard">Back to dashboard</Link>
            </Button>
          </div>
        </div>
      ) : null}

      {isReady || hasLivePreview ? (
        <>
          <div className="no-print mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-border">
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setTab("paper")}
                className={`inline-flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition sm:px-4 ${
                  tab === "paper"
                    ? "border-foreground text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <FileText className="size-4" />
                Question paper
              </button>
              <button
                type="button"
                onClick={() => setTab("answers")}
                className={`inline-flex items-center gap-2 border-b-2 px-3 py-3 text-sm font-medium transition sm:px-4 ${
                  tab === "answers"
                    ? "border-foreground text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                <BookOpenCheck className="size-4" />
                Answer key
              </button>
            </div>
            <p className="hidden items-center gap-1.5 text-[11px] text-muted-foreground sm:flex">
              <CheckCircle2 className="size-3.5" />
              Individual questions can be regenerated
            </p>
          </div>
          <div className="no-print mt-4 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              Unit
              <select
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/20"
                value={unitFilter}
                onChange={(event) => setUnitFilter(event.target.value)}
              >
                <option value="all">All units</option>
                {(paper.selected_units.length ? paper.selected_units : [1, 2, 3, 4, 5]).map((unit) => (
                  <option key={unit} value={unit}>Unit {unit}</option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              Part
              <select
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/20"
                value={partFilter}
                onChange={(event) => setPartFilter(event.target.value)}
              >
                <option value="all">All parts</option>
                <option value="A">Part A</option>
                <option value="B">Part B</option>
                <option value="C">Part C</option>
              </select>
            </label>
          </div>

          <div className="mt-5">
            {tab === "paper" ? (
              <ExamPaper
                paper={visiblePaper}
                regenerating={regenerating}
                onRegenerate={(question) => void handleRegenerate(question)}
                onEdit={handleEdit}
              />
            ) : answerKey ? (
              <AnswerKeyView
                paper={visiblePaper}
                answerKey={visibleAnswerKey || answerKey}
                regenerating={regenerating}
                onRegenerate={handleRegenerateFromKey}
                onEdit={handleEditFromKey}
              />
            ) : (
              <Card className="flex min-h-[340px] flex-col items-center justify-center p-8 text-center">
                {answerKeyError ? (
                  <>
                    <AlertTriangle className="size-7 text-destructive" />
                    <p className="mt-3 text-sm text-destructive">{answerKeyError}</p>
                    <Button
                      type="button"
                      variant="outline"
                      className="mt-4"
                      onClick={() => {
                        setAnswerKeyError(null);
                        void getAnswerKey(paperId)
                          .then(setAnswerKey)
                          .catch((keyError) =>
                            setAnswerKeyError(
                              keyError instanceof Error
                                ? keyError.message
                                : "Could not load the answer key.",
                            ),
                          );
                      }}
                    >
                      <RefreshCw />
                      Retry
                    </Button>
                  </>
                ) : (
                  <>
                    <Loader2 className="size-6 animate-spin text-muted-foreground" />
                    <p className="mt-3 text-sm text-muted-foreground">Loading answer key…</p>
                  </>
                )}
              </Card>
            )}
          </div>
        </>
      ) : null}

      {editing ? (
        <QuestionEditDialog
          key={editing.question.id}
          paperId={paperId}
          question={editing.question}
          answer={editing.answer}
          onClose={() => setEditing(null)}
          onSaved={handleEditSaved}
        />
      ) : null}
    </div>
  );
}
