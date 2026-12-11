"use client";

import { Pencil, RefreshCw } from "lucide-react";
import Image from "next/image";
import type { PaperDetail, Question } from "@/lib/types";

interface ExamPaperProps {
  paper: PaperDetail;
  regenerating: string | null;
  onRegenerate: (question: Question) => void;
  onEdit: (question: Question) => void;
}

function questionKey(question: Question): string {
  return `${question.question_number}${question.variant}`;
}

function RegenerateButton({
  question,
  regenerating,
  onRegenerate,
}: {
  question: Question;
  regenerating: string | null;
  onRegenerate: (question: Question) => void;
}) {
  const key = questionKey(question);
  const busy = regenerating === key;
  return (
    <button
      type="button"
      onClick={() => onRegenerate(question)}
      disabled={Boolean(regenerating)}
      className="no-print inline-flex min-h-7 items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[10px] font-medium text-muted-foreground transition hover:border-foreground/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
      title="Regenerate this question with AI"
    >
      <RefreshCw className={`size-3 ${busy ? "animate-spin" : ""}`} />
      {busy ? "Regenerating" : "Regenerate"}
    </button>
  );
}

function UnitBadge({ unit }: { unit: number }) {
  return (
    <span className="no-print shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
      Unit {unit}
    </span>
  );
}

function TagBadge({ question }: { question: Question }) {
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium tracking-wide text-muted-foreground">
      [{question.course_outcome} | {question.bloom_level}]
    </span>
  );
}

function unitCount(paper: PaperDetail): number {
  return paper.selected_units.length || 5;
}

function EditButton({
  question,
  onEdit,
}: {
  question: Question;
  onEdit: (question: Question) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onEdit(question)}
      className="no-print inline-flex min-h-7 items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[10px] font-medium text-muted-foreground transition hover:border-foreground/30 hover:text-foreground"
      title="Edit this question and its answer"
    >
      <Pencil className="size-3" />
      Edit
    </button>
  );
}

function QuestionActions({
  question,
  regenerating,
  onRegenerate,
  onEdit,
  showUnit = true,
}: {
  question: Question;
  regenerating: string | null;
  onRegenerate: (question: Question) => void;
  onEdit: (question: Question) => void;
  showUnit?: boolean;
}) {
  return (
    <div className="no-print flex flex-wrap items-center gap-1.5">
      {showUnit ? <UnitBadge unit={question.unit_number} /> : null}
      <EditButton question={question} onEdit={onEdit} />
      <RegenerateButton
        question={question}
        regenerating={regenerating}
        onRegenerate={onRegenerate}
      />
    </div>
  );
}

function McqBlock({
  question,
  regenerating,
  onRegenerate,
  onEdit,
}: {
  question: Question;
  regenerating: string | null;
  onRegenerate: (question: Question) => void;
  onEdit: (question: Question) => void;
}) {
  return (
    <div className="border-b border-border py-4 last:border-0">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <p className="text-[15px] leading-7 text-foreground">
          <span className="font-semibold">Q{question.question_number}.</span>{" "}
          {question.text} <span className="text-xs text-muted-foreground">[{question.marks}]</span>{" "}
          <TagBadge question={question} />
        </p>
        <QuestionActions
          question={question}
          regenerating={regenerating}
          onRegenerate={onRegenerate}
          onEdit={onEdit}
        />
      </div>
      <div className="mt-2 grid gap-x-8 gap-y-1 pl-5 sm:grid-cols-2">
        {(question.options || []).map((option, index) => (
          <p key={index} className="text-[13.5px] leading-6 text-muted-foreground">
            <span className="font-medium text-foreground">{"ABCD"[index]}.</span>{" "}
            {option}
          </p>
        ))}
      </div>
    </div>
  );
}

export function ExamPaper({
  paper,
  regenerating,
  onRegenerate,
  onEdit,
}: ExamPaperProps) {
  const mcqs = paper.questions
    .filter((question) => question.part === "A")
    .sort((a, b) => a.question_number - b.question_number);
  const shorts = paper.questions
    .filter((question) => question.part === "B")
    .sort((a, b) => a.question_number - b.question_number);
  const essayNumbers = Array.from(
    new Set(
      paper.questions
        .filter((question) => question.part === "C")
        .map((question) => question.question_number),
    ),
  ).sort((a, b) => a - b);

  return (
    <article className="paper-sheet mx-auto w-full max-w-4xl rounded-lg px-5 py-7 sm:px-10 sm:py-10 lg:px-14">
      <header className="border-b-2 border-foreground pb-4 text-center">
        {paper.logo_data ? (
          <Image
            src={paper.logo_data}
            alt="Institution logo"
            width={112}
            height={64}
            className="mx-auto mb-3 h-16 w-28 object-contain"
            unoptimized
          />
        ) : null}
        <p className="text-xl font-semibold uppercase tracking-wide text-foreground sm:text-2xl">
          {paper.institution_name}
        </p>
        <p className="mt-1 text-sm font-medium text-muted-foreground sm:text-base">
          {paper.exam_title}
        </p>
        <p className="mt-2 text-lg font-semibold text-foreground">
          {paper.subject_name}
        </p>
        {paper.course_code ? (
          <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Course Code: {paper.course_code}
          </p>
        ) : null}
        <div className="mx-auto mt-4 grid max-w-2xl grid-cols-2 divide-x divide-border border-y border-border py-2 text-xs sm:grid-cols-4">
          <div>
            <p className="font-medium uppercase tracking-wide text-muted-foreground">Date</p>
            <p className="mt-0.5 text-sm text-foreground">
              {paper.exam_date || "____________"}
            </p>
          </div>
          <div>
            <p className="font-medium uppercase tracking-wide text-muted-foreground">Duration</p>
            <p className="mt-0.5 text-sm text-foreground">{paper.duration}</p>
          </div>
          <div>
            <p className="font-medium uppercase tracking-wide text-muted-foreground">Max Marks</p>
            <p className="mt-0.5 text-sm text-foreground">{paper.max_marks}</p>
          </div>
          <div>
            <p className="font-medium uppercase tracking-wide text-muted-foreground">Difficulty</p>
            <p className="mt-0.5 text-sm text-foreground">{paper.difficulty}</p>
          </div>
        </div>
        <div className="mt-4 rounded border border-border bg-muted/40 px-4 py-2.5 text-left text-[11px] leading-5 text-muted-foreground">
          <strong className="text-foreground">Instructions:</strong> Answer all parts.
          Part A contains {3 * unitCount(paper)} MCQs (1 mark each). Part B contains {unitCount(paper)} short-answer
          questions (5 marks each). Part C contains {unitCount(paper)} either/or essay questions
          (10 marks each); answer either (a) or (b) from every pair.
        </div>
      </header>

      <section className="mt-7">
        <div className="text-center">
          <h2 className="text-base font-semibold uppercase tracking-[0.1em] text-foreground">
            Part A — Multiple Choice Questions
          </h2>
          <p className="mt-0.5 text-xs italic text-muted-foreground">
            ({3 * unitCount(paper)} × 1 = {3 * unitCount(paper)} Marks)
          </p>
        </div>
        <div className="mt-3">
          {mcqs.map((question) => (
            <McqBlock
              key={`${question.id}`}
              question={question}
              regenerating={regenerating}
              onRegenerate={onRegenerate}
              onEdit={onEdit}
            />
          ))}
        </div>
      </section>

      <section className="print-break mt-9">
        <div className="text-center">
          <h2 className="text-base font-semibold uppercase tracking-[0.1em] text-foreground">
            Part B — Short Answer Questions
          </h2>
          <p className="mt-0.5 text-xs italic text-muted-foreground">
            ({unitCount(paper)} × 5 = {unitCount(paper) * 5} Marks)
          </p>
        </div>
        <div className="mt-3">
          {shorts.map((question) => (
            <div
              key={question.id}
              className="flex flex-col gap-2 border-b border-border py-4 last:border-0 sm:flex-row sm:items-start sm:justify-between sm:gap-3"
            >
              <p className="text-[15px] leading-7 text-foreground">
                <span className="font-semibold">Q{question.question_number}.</span>{" "}
                {question.text}{" "}
                <span className="text-xs text-muted-foreground">[{question.marks}]</span>{" "}
                <TagBadge question={question} />
              </p>
              <QuestionActions
                question={question}
                regenerating={regenerating}
                onRegenerate={onRegenerate}
                onEdit={onEdit}
              />
            </div>
          ))}
        </div>
      </section>

      <section className="print-break mt-9">
        <div className="text-center">
          <h2 className="text-base font-semibold uppercase tracking-[0.1em] text-foreground">
            Part C — Essay / Either-Or Questions
          </h2>
          <p className="mt-0.5 text-xs italic text-muted-foreground">
            ({essayNumbers.length} × 10 = {essayNumbers.length * 10} Marks)
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Answer either (a) or (b) from each pair.
          </p>
        </div>
        <div className="mt-3 space-y-6">
          {essayNumbers.map((number) => {
            const pair = paper.questions
              .filter((question) => question.question_number === number)
              .sort((a, b) => a.variant.localeCompare(b.variant));
            if (pair.length === 0) return null;
            return (
              <div key={number} className="border-b border-border pb-5 last:border-0">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-semibold text-foreground">Q{number}.</p>
                  <UnitBadge unit={pair[0].unit_number} />
                </div>
                {pair.map((question, index) => (
                  <div key={question.id}>
                    {index === 1 ? (
                      <p className="my-2 text-center text-[10px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">
                        Or
                      </p>
                    ) : null}
                    <div className="flex flex-col gap-2 pl-4 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                      <p className="text-[15px] leading-7 text-foreground">
                        <span className="font-semibold">({question.variant})</span>{" "}
                        {question.text}{" "}
                        <span className="text-xs text-muted-foreground">[{question.marks}]</span>{" "}
                        <TagBadge question={question} />
                      </p>
                      <QuestionActions
                        question={question}
                        regenerating={regenerating}
                        onRegenerate={onRegenerate}
                        onEdit={onEdit}
                        showUnit={false}
                      />
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </section>

      <footer className="mt-10 border-t border-border pt-4 text-center text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
        — End of Question Paper —
      </footer>
    </article>
  );
}
