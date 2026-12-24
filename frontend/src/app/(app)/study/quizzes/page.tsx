"use client";

import {
  Check,
  Circle,
  History,
  ListChecks,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { SavedStudySource } from "@/components/study-selection/SavedStudySource";
import { StudySelectionBar } from "@/components/study-selection/StudySelectionBar";
import { DashboardShell } from "@/components/DashboardShell";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import {
  StudyEmpty,
  StudyError,
  StudyField,
  StudyLoading,
  formatStudyDateTime,
  studyButtonClass,
  studyInputClass,
  useStudyDocumentsContext,
} from "@/components/StudyUi";
import { useStudySelection } from "@/context/StudySelectionContext";
import {
  deleteQuiz,
  generateQuiz,
  getQuizAttempts,
  getQuizzes,
  submitQuizAttempt,
} from "@/lib/api";
import type { PracticeQuiz, QuizAttempt, QuizQuestion, QuizQuestionType, DocumentResponse } from "@/lib/types";

const LETTERS = ["A", "B", "C", "D"] as const;

/**
 * Keeps the question-count field as a plain digit string so the user can
 * clear it while typing. Leading zeros are dropped and non-digits rejected.
 */
function sanitizeQuestionCount(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.replace(/^0+/, "");
}

export default function PracticeQuizzesPage() {
  const { documents } = useStudyDocumentsContext();
  const { scope, documentId, valid } = useStudySelection();
  const { pushToast } = useToast();
  const [quizzes, setQuizzes] = useState<PracticeQuiz[]>([]);
  const [quizzesLoading, setQuizzesLoading] = useState(true);
  const [quizzesError, setQuizzesError] = useState<string | null>(null);
  const [selected, setSelected] = useState<PracticeQuiz | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [loadingAttempts, setLoadingAttempts] = useState(false);
  const [generating, setGenerating] = useState(false);

  const [title, setTitle] = useState("");
  const [questionCountInput, setQuestionCountInput] = useState("10");
  const [questionType, setQuestionType] = useState<QuizQuestionType>("Multiple Choice Questions");
  const [deleteTarget, setDeleteTarget] = useState<PracticeQuiz | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deletingRef = useRef(false);

  const activeDocumentId = documentId || "";
  const selectedDocument =
    documents.find((item: DocumentResponse) => item.document_id === activeDocumentId) ?? null;
  const defaultTitle = selectedDocument
    ? `${selectedDocument.subject_name || "Syllabus"} practice quiz`
    : "";

  useEffect(() => {
    let cancelled = false;
    void getQuizzes(100)
      .then((rows) => {
        if (cancelled) return;
        setQuizzes(rows);
        const deepLink =
          typeof window === "undefined"
            ? null
            : new URLSearchParams(window.location.search).get("quiz");
        if (deepLink) {
          const found = rows.find((item) => item.id === deepLink);
          if (found) void openQuiz(found);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setQuizzesError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load practice quizzes.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setQuizzesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function openQuiz(quiz: PracticeQuiz) {
    setSelected(quiz);
    setAnswers({});
    setAttempt(null);
    setAttempts([]);
    setLoadingAttempts(true);
    try {
      const rows = await getQuizAttempts(quiz.id);
      setAttempts(rows);
      setAttempt(rows[0] ?? null);
    } catch {
      // Attempt history is supplementary; the quiz itself stays usable.
      setAttempts([]);
    } finally {
      setLoadingAttempts(false);
    }
  }

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    if (generating) return;
    if (!activeDocumentId || !valid) {
      pushToast("Select study material first.", "error");
      return;
    }
    const questionCount = Number(questionCountInput);
    if (
      !questionCountInput.trim() ||
      !Number.isInteger(questionCount) ||
      questionCount < 1 ||
      questionCount > 30
    ) {
      pushToast("Enter a number of questions between 1 and 30.", "error");
      return;
    }
    setGenerating(true);
    try {
      const created = await generateQuiz({
        document_id: activeDocumentId,
        title: title.trim() || defaultTitle || "Practice quiz",
        scope,
        question_count: questionCount,
        question_type: questionType,
      });
      setQuizzes((current) => [created, ...current]);
      await openQuiz(created);
      pushToast("Quiz generated and saved successfully.", "success");
    } catch (generateError) {
      pushToast(
        generateError instanceof Error
          ? generateError.message
          : "Could not generate the quiz.",
        "error",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleSubmit() {
    if (!selected) return;
    if (Object.keys(answers).length < selected.questions.length) {
      pushToast(
        "Answer every question before submitting, or clear the quiz to start again.",
        "error",
      );
      return;
    }
    setSubmitting(true);
    try {
      const markedForReview = Object.entries(answers)
        .filter(([, value]) => value === "MARKED_REVIEW")
        .map(([key]) => key);
      
      // Build answers without MARKED_REVIEW placeholders
      const cleanAnswers: Record<string, string> = {};
      for (const [key, value] of Object.entries(answers)) {
        if (value !== "MARKED_REVIEW") {
          cleanAnswers[key] = value;
        }
      }

      const result = await submitQuizAttempt(
        selected.id,
        cleanAnswers,
        undefined,
        markedForReview,
      );
      setAttempt(result);
      setAttempts((current) => [result, ...current]);
      pushToast(
        `Attempt scored ${result.score}/${result.total} (${result.percentage}%).`,
        "success",
      );
    } catch (submitError) {
      pushToast(
        submitError instanceof Error
          ? submitError.message
          : "Could not submit the attempt.",
        "error",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function requestDelete(quiz: PracticeQuiz) {
    setDeleteError(null);
    setDeleteTarget(quiz);
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    const target = deleteTarget;
    try {
      await deleteQuiz(target.id);
      const deletedIndex = quizzes.findIndex((item) => item.id === target.id);
      const nextQuizzes = quizzes.filter((item) => item.id !== target.id);
      setQuizzes(nextQuizzes);
      if (selected?.id === target.id) {
        const nextSelected = nextQuizzes[deletedIndex] ?? nextQuizzes[deletedIndex - 1] ?? null;
        if (nextSelected) {
          void openQuiz(nextSelected);
        } else {
          setSelected(null);
          setAttempt(null);
          setAttempts([]);
          setAnswers({});
        }
      }
      setDeleteTarget(null);
      pushToast("Quiz deleted successfully.", "success");
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete the quiz.");
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  const resultByQuestion = useMemo(() => {
    const map = new Map<string, QuizAttempt["results"][number]>();
    for (const result of attempt?.results ?? []) {
      map.set(result.question_id, result);
    }
    return map;
  }, [attempt]);

  const answeredCount = Object.keys(answers).length;

  return (
    <RequireAuth>
      <DashboardShell
        title="Practice Quizzes"
        description="Generate MCQ practice from your syllabus, answer online and review explanations. Every attempt is stored so you can track improvement."
      >
        <StudySelectionBar />
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-foreground">
                <ListChecks className="h-4 w-4" />
              </span>
              <div>
                <h2 className="type-card-title text-foreground">Create a practice quiz</h2>
                <p className="text-xs text-muted-foreground">
                  Questions are generated from the selected units and always include an
                  answer explanation.
                </p>
              </div>
            </div>
            {documents.length === 0 ? (
              <div className="mt-4 rounded-lg border border-dashed border-border bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
                No syllabus uploaded yet.{" "}
                <a href="/dashboard/create" className="font-semibold text-foreground underline">
                  Upload one in the Exam workspace
                </a>{" "}
                — STUDY reuses the same extracted units.
              </div>
            ) : (
              <form onSubmit={handleGenerate} className="mt-4 grid gap-3 lg:grid-cols-2">
                <StudyField label="Quiz title">
                  <input
                    className={studyInputClass}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder={defaultTitle || "Quiz title"}
                    maxLength={160}
                  />
                </StudyField>
                <StudyField label="Number of questions" hint="1–30 questions.">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    className={studyInputClass}
                    value={questionCountInput}
                    placeholder="10"
                    onChange={(event) =>
                      setQuestionCountInput(sanitizeQuestionCount(event.target.value))
                    }
                  />
                </StudyField>
                <StudyField label="Question type">
                  <select
                    className={studyInputClass}
                    value={questionType}
                    onChange={(event) => setQuestionType(event.target.value as QuizQuestionType)}
                  >
                    <option value="Multiple Choice Questions">Multiple Choice Questions</option>
                    <option value="True or False">True or False</option>
                    <option value="Fill in the Blanks">Fill in the Blanks</option>
                    <option value="Mixed">Mixed</option>
                  </select>
                </StudyField>
                <div className="lg:col-span-2">
                  <button type="submit" className={studyButtonClass} disabled={!valid || generating}>
                    {generating ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {generating ? "Generating quiz..." : "Generate and save quiz"}
                  </button>
                </div>
              </form>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="type-card-title text-foreground">Saved quizzes</h2>
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                {quizzes.length}
              </span>
            </div>
            {quizzesError ? (
              <div className="mt-3">
                <StudyError message={quizzesError} />
              </div>
            ) : quizzesLoading ? (
              <StudyLoading label="Loading saved quizzes…" />
            ) : quizzes.length === 0 ? (
              <div className="mt-3">
                <StudyEmpty
                  title="No practice quizzes yet"
                  description="Generate one above. Your attempts and scores are saved automatically."
                />
              </div>
            ) : (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {quizzes.map((quiz) => (
                  <div
                    key={quiz.id}
                    className={`relative min-w-[210px] max-w-[260px] shrink-0 rounded-lg border transition ${
                      selected?.id === quiz.id
                        ? "border-foreground bg-muted"
                        : "border-border bg-muted/40 hover:border-foreground/25"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void openQuiz(quiz)}
                      className="w-full p-3 pr-10 text-left"
                    >
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {quiz.title}
                      </span>
                      <span className="mt-1 block text-[11px] text-muted-foreground">
                        {quiz.questions.length} questions · {quiz.generation_source}
                      </span>
                      <span className="mt-1 block text-[11px] text-foreground">
                        {formatStudyDateTime(quiz.created_at)}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        requestDelete(quiz);
                      }}
                      aria-label={`Delete ${quiz.title}`}
                      title="Delete"
                      className="absolute right-1.5 top-1.5 inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[#64748B] transition-colors hover:bg-[#FEF2F2] hover:text-[#DC2626] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]/40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {selected ? (
            <section className="rounded-lg border border-border bg-card p-5">
              <SavedStudySource documentId={selected.document_id} units={selected.questions.map((item) => item.unit_number)} />
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="type-card-title text-foreground">{selected.title}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {selected.questions.length} questions · answered {answeredCount}/
                    {selected.questions.length}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {attempt ? (
                    <button
                      type="button"
                      className={studyButtonClass}
                      onClick={() => {
                        setAttempt(null);
                        setAnswers({});
                      }}
                    >
                      <RotateCcw className="h-4 w-4" /> Try again
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={studyButtonClass}
                      onClick={() => void handleSubmit()}
                      disabled={submitting}
                    >
                      {submitting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Check className="h-4 w-4" />
                      )}
                      Submit attempt
                    </button>
                  )}
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                    onClick={() => requestDelete(selected)}
                  >
                    <Trash2 className="h-4 w-4" /> Delete quiz
                  </button>
                </div>
              </div>

              {attempt ? (
                <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3">
                  <span className="text-2xl font-semibold tracking-[-0.04em] text-foreground">
                    {attempt.percentage}%
                  </span>
                  <span className="text-sm font-semibold text-foreground">
                    {attempt.score}/{attempt.total} correct
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Submitted {formatStudyDateTime(attempt.submitted_at)}
                  </span>
                </div>
              ) : null}

              <div className="mt-4 space-y-3">
                {selected.questions.map((question, index) => {
                  const result = resultByQuestion.get(question.id);
                  const chosen =
                    result?.selected ?? answers[question.id] ?? null;
                  return (
                    <QuizQuestionCard
                      key={question.id}
                      question={question}
                      index={index}
                      chosen={chosen}
                      locked={Boolean(attempt)}
                      result={result}
                      quizMode={selected.quiz_mode}
                      onChoose={(letter) =>
                        setAnswers((current) => ({
                          ...current,
                          [question.id]: letter,
                        }))
                      }
                    />
                  );
                })}
              </div>

              <div className="mt-5 rounded-lg border border-border bg-card p-4">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-foreground" />
                  <h3 className="text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    Attempt history
                  </h3>
                </div>
                {loadingAttempts ? (
                  <p className="mt-2 text-xs text-muted-foreground">Loading attempts…</p>
                ) : attempts.length ? (
                  <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                    {attempts.map((row) => (
                      <li
                        key={row.id}
                        className="flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2 text-xs"
                      >
                        <span className="font-semibold text-foreground">
                          {row.score}/{row.total} · {row.percentage}%
                        </span>
                        <span className="text-muted-foreground">
                          {formatStudyDateTime(row.submitted_at)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-xs text-muted-foreground">
                    No attempts yet. Submit this quiz to start your history.
                  </p>
                )}
              </div>
            </section>
          ) : null}
        </div>
        <DeleteConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Quiz?"
          itemName={deleteTarget?.title ?? ""}
          deleting={deleting}
          error={deleteError}
          onCancel={() => {
            if (!deleting) {
              setDeleteTarget(null);
              setDeleteError(null);
            }
          }}
          onConfirm={() => void confirmDelete()}
        />
      </DashboardShell>
    </RequireAuth>
  );
}

function QuizQuestionCard({
  question,
  index,
  chosen,
  locked,
  result,
  quizMode,
  onChoose,
}: {
  question: QuizQuestion;
  index: number;
  chosen: string | null;
  locked: boolean;
  result: QuizAttempt["results"][number] | undefined;
  quizMode: string;
  onChoose: (letter: string) => void;
}) {
  const isExamMode = quizMode === "Exam Mode";
  
  return (
    <article
      className={`rounded-lg border p-4 ${
        result
          ? result.is_correct
            ? "border-border bg-muted/40"
            : "border-destructive/20 bg-destructive/5"
          : "border-border bg-card"
      }`}
    >
      <div className="flex items-start gap-2">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground">
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-6 text-foreground">
            {question.text}
          </p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Unit {question.unit_number}
            {question.topic_title ? ` · ${question.topic_title}` : ""}
          </p>
        </div>
        {result ? (
          result.is_correct ? (
            <Check className="h-5 w-5 rounded-full bg-foreground p-0.5 text-background" />
          ) : (
            <X className="h-5 w-5 rounded-full bg-destructive p-0.5 text-background" />
          )
        ) : null}
      </div>
      <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
        {question.options.map((option, optionIndex) => {
          const letter = LETTERS[optionIndex];
          const active = chosen === letter;
          const correct = locked && letter === question.correct_option;
          const isMarkedReview = chosen === "MARKED_REVIEW";
          return (
            <button
              key={letter}
              type="button"
              disabled={locked}
              onClick={() => {
                if (isExamMode && active) {
                  // In exam mode, clicking again marks for review
                  onChoose("MARKED_REVIEW");
                } else {
                  onChoose(letter);
                }
              }}
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-left text-xs leading-5 transition ${
                correct
                  ? "border-foreground bg-muted font-semibold text-foreground"
                  : isMarkedReview
                    ? "border-amber-500 bg-amber-500/10 font-semibold text-amber-700"
                    : active
                      ? "border-foreground bg-muted font-semibold text-foreground"
                      : "border-border bg-card text-muted-foreground hover:border-foreground/25"
              } ${locked ? "cursor-default" : ""}`}
            >
              <span className="font-semibold">{letter}.</span>
              <span>{option}</span>
              {active && !locked ? (
                <Circle className="ml-auto h-3 w-3 shrink-0 fill-[#171717] text-foreground" />
              ) : isMarkedReview ? (
                <span className="ml-auto text-[10px] font-semibold text-amber-600">★</span>
              ) : null}
            </button>
          );
        })}
      </div>
      {result || locked ? (
        <p className="mt-2 rounded-lg bg-card px-3 py-2 text-[11px] leading-5 text-muted-foreground">
          <span className="font-semibold text-foreground">
            Correct answer: {question.correct_option}.
          </span>{" "}
          {result?.explanation || question.explanation}
        </p>
      ) : null}
    </article>
  );
}