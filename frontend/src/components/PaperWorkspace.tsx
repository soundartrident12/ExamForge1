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
import {
  answerKeyDownloadUrl,
  getAnswerKey,
  getPaper,
  questionPaperDocxDownloadUrl,
  questionPaperDownloadUrl,
  paperStreamUrl,
  regenerateQuestion,
  retryPaper,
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

const statusStyles: Record<PaperStatus, string> = {
  queued: "bg-stone-100 text-stone-700 ring-stone-200",
  processing: "bg-amber-100 text-amber-800 ring-amber-200",
  ready: "bg-emerald-100 text-emerald-800 ring-emerald-200",
  failed: "bg-rose-100 text-rose-800 ring-rose-200",
};

const statusLabels: Record<PaperStatus, string> = {
  queued: "Queued",
  processing: "Generating",
  ready: "Ready",
  failed: "Failed",
};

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
    const source = new EventSource(paperStreamUrl(paperId));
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
      <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="paper-sheet flex min-h-[420px] flex-col items-center justify-center rounded-2xl p-8 text-center">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-orange-100 text-ember">
            <Loader2 className="h-7 w-7 animate-spin" />
          </span>
          <h1 className="mt-4 font-serif text-2xl font-bold text-stone-900">
            Opening your examination paper
          </h1>
          <p className="mt-2 text-sm text-stone-500">
            Fetching saved questions and generation status…
          </p>
        </div>
      </div>
    );
  }

  if (error || !paper) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-900 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <h1 className="font-serif text-xl font-bold">Could not open this paper</h1>
              <p className="mt-1 text-sm leading-6">
                {error || "The paper could not be found."}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="rounded-lg bg-rose-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-800"
                >
                  Try again
                </button>
                <Link
                  href="/"
                  className="rounded-lg border border-rose-300 bg-white px-3.5 py-2 text-xs font-semibold text-rose-900 hover:bg-rose-100"
                >
                  Back to dashboard
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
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

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="no-print">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 transition hover:text-stone-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to dashboard
        </Link>

        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${statusStyles[paper.status]}`}
              >
                {paper.status === "processing" || paper.status === "queued" ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : null}
                {statusLabels[paper.status]}
              </span>
              <span className="text-[11px] text-stone-400">
                {paper.model_name || "AI generation"}
              </span>
            </div>
            <h1 className="mt-2 font-serif text-2xl font-bold tracking-tight text-stone-950 sm:text-3xl">
              {paper.subject_name}
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-500">
              <span>
                {paper.course_code ? `${paper.course_code} · ` : ""}
                {paper.exam_title}
              </span>
              {paper.exam_date ? (
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="h-3 w-3" />
                  {paper.exam_date}
                </span>
              ) : null}
              <span>{paper.duration}</span>
              <span className="rounded-full bg-stone-100 px-2 py-0.5 font-semibold text-stone-600 ring-1 ring-stone-200">
                {paper.difficulty} difficulty
              </span>
            </p>
          </div>

          {isReady ? (
            <div className="flex flex-wrap gap-2">
              <a
                href={questionPaperDownloadUrl(paper.id)}
                className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-3.5 py-2.5 text-xs font-semibold text-amber-50 shadow-sm transition hover:bg-stone-800"
              >
                <Download className="h-4 w-4" />
                Download Question Paper (PDF)
              </a>
              <a
                href={questionPaperDocxDownloadUrl(paper.id)}
                className="inline-flex items-center gap-2 rounded-lg border border-sky-300 bg-sky-50 px-3.5 py-2.5 text-xs font-semibold text-sky-900 shadow-sm transition hover:border-sky-400 hover:bg-sky-100"
              >
                <Download className="h-4 w-4" />
                Download Word (.docx)
              </a>
              <a
                href={answerKeyDownloadUrl(paper.id)}
                className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-stone-800 shadow-sm transition hover:border-stone-400 hover:bg-stone-50"
              >
                <Download className="h-4 w-4" />
                Download Answer Key (PDF)
              </a>
            </div>
          ) : null}
        </div>
      </div>

      {notReady ? (
        <div className="mt-8">
          <GenerationProgress paper={paper} />
        </div>
      ) : null}

      {paper.status === "failed" ? (
        <div className="mt-8 space-y-4">
          <GenerationProgress paper={paper} />
          <div className="mx-auto flex max-w-3xl flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => void handleRetry()}
              disabled={retrying}
              className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-4 py-2.5 text-xs font-semibold text-amber-50 transition hover:bg-stone-800 disabled:opacity-60"
            >
              <RotateCcw className={`h-4 w-4 ${retrying ? "animate-spin" : ""}`} />
              {retrying ? "Retrying failed units…" : "Retry failed units"}
            </button>
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-4 py-2.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50"
            >
              Back to dashboard
            </Link>
          </div>
        </div>
      ) : null}

      {isReady || hasLivePreview ? (
        <>
          <div className="no-print mt-6 flex flex-wrap items-center justify-between gap-3 border-b border-stone-300">
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => setTab("paper")}
                className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition ${
                  tab === "paper"
                    ? "border-ember text-ember"
                    : "border-transparent text-stone-500 hover:text-stone-900"
                }`}
              >
                <FileText className="h-4 w-4" />
                Question Paper
              </button>
              <button
                type="button"
                onClick={() => setTab("answers")}
                className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition ${
                  tab === "answers"
                    ? "border-ember text-ember"
                    : "border-transparent text-stone-500 hover:text-stone-900"
                }`}
              >
                <BookOpenCheck className="h-4 w-4" />
                Answer Key
              </button>
            </div>
            <p className="hidden items-center gap-1.5 text-[11px] text-stone-400 sm:flex">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              Individual questions can be regenerated
            </p>
          </div>
          <div className="no-print mt-4 flex flex-wrap items-center gap-2">
            <label className="text-xs font-semibold uppercase tracking-wide text-stone-500">
              Unit
              <select
                className="ml-2 rounded-md border border-stone-300 bg-white px-2 py-1.5 text-xs"
                value={unitFilter}
                onChange={(event) => setUnitFilter(event.target.value)}
              >
                <option value="all">All units</option>
                {(paper.selected_units.length ? paper.selected_units : [1, 2, 3, 4, 5]).map((unit) => (
                  <option key={unit} value={unit}>Unit {unit}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-semibold uppercase tracking-wide text-stone-500">
              Part
              <select
                className="ml-2 rounded-md border border-stone-300 bg-white px-2 py-1.5 text-xs"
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

          <div className="mt-6">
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
              <div className="paper-sheet mx-auto flex min-h-[340px] w-full max-w-4xl flex-col items-center justify-center rounded-sm p-8 text-center">
                {answerKeyError ? (
                  <>
                    <AlertTriangle className="h-7 w-7 text-rose-500" />
                    <p className="mt-3 text-sm text-rose-800">{answerKeyError}</p>
                    <button
                      type="button"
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
                      className="mt-4 inline-flex items-center gap-2 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-semibold text-amber-50"
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Retry
                    </button>
                  </>
                ) : (
                  <>
                    <Loader2 className="h-7 w-7 animate-spin text-ember" />
                    <p className="mt-3 text-sm text-stone-500">Loading answer key…</p>
                  </>
                )}
              </div>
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
