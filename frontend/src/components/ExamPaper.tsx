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
      className="no-print inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white/80 px-2 py-1 text-[10px] font-semibold text-stone-500 opacity-70 transition hover:border-stone-300 hover:text-ember hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
      title="Regenerate this question with AI"
    >
      <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
      {busy ? "Regenerating" : "Regenerate"}
    </button>
  );
}

function UnitBadge({ unit }: { unit: number }) {
  return (
    <span className="no-print rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-500">
      Unit {unit}
    </span>
  );
}

function TagBadge({ question }: { question: Question }) {
  return (
    <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-sky-800 ring-1 ring-sky-200">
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
      className="no-print inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white/80 px-2 py-1 text-[10px] font-semibold text-stone-500 opacity-70 transition hover:border-stone-300 hover:text-ember hover:opacity-100"
      title="Edit this question and its answer"
    >
      <Pencil className="h-3 w-3" />
      Edit
    </button>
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
    <div className="group border-b border-stone-100 py-4 last:border-0">
      <div className="flex items-start justify-between gap-3">
        <p className="font-serif text-[15px] leading-7 text-stone-900">
          <span className="font-bold">Q{question.question_number}.</span>{" "}
          {question.text} <span className="text-xs text-stone-500">[{question.marks}]</span>{" "}
          <TagBadge question={question} />
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <UnitBadge unit={question.unit_number} />
          <EditButton question={question} onEdit={onEdit} />
          <RegenerateButton
            question={question}
            regenerating={regenerating}
            onRegenerate={onRegenerate}
          />
        </div>
      </div>
      <div className="mt-2 grid gap-x-8 gap-y-1 pl-5 sm:grid-cols-2">
        {(question.options || []).map((option, index) => (
          <p key={index} className="font-serif text-[13.5px] leading-6 text-stone-700">
            <span className="font-semibold text-stone-900">{"ABCD"[index]}.</span>{" "}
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
    <article className="paper-sheet grain mx-auto w-full max-w-4xl rounded-sm px-6 py-8 sm:px-10 sm:py-10 lg:px-14">
      <header className="border-b-2 border-stone-900 pb-4 text-center">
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
        <p className="font-serif text-xl font-bold uppercase tracking-wide text-stone-950 sm:text-2xl">
          {paper.institution_name}
        </p>
        <p className="mt-1 font-serif text-sm font-semibold text-stone-700 sm:text-base">
          {paper.exam_title}
        </p>
        <p className="mt-2 font-serif text-lg font-bold text-stone-950">
          {paper.subject_name}
        </p>
        {paper.course_code ? (
          <p className="text-xs font-medium uppercase tracking-[0.12em] text-stone-500">
            Course Code: {paper.course_code}
          </p>
        ) : null}
        <div className="mx-auto mt-4 grid max-w-2xl grid-cols-2 divide-x divide-stone-300 border-y border-stone-300 py-2 text-xs sm:grid-cols-4">
          <div>
            <p className="font-semibold uppercase tracking-wide text-stone-500">Date</p>
            <p className="mt-0.5 font-serif text-sm text-stone-900">
              {paper.exam_date || "____________"}
            </p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wide text-stone-500">Duration</p>
            <p className="mt-0.5 font-serif text-sm text-stone-900">{paper.duration}</p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wide text-stone-500">Max Marks</p>
            <p className="mt-0.5 font-serif text-sm text-stone-900">{paper.max_marks}</p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wide text-stone-500">Difficulty</p>
            <p className="mt-0.5 font-serif text-sm text-stone-900">{paper.difficulty}</p>
          </div>
        </div>
        <div className="mt-4 rounded border border-stone-300 bg-stone-50/70 px-4 py-2.5 text-left text-[11px] leading-5 text-stone-600">
          <strong className="text-stone-800">Instructions:</strong> Answer all parts.
          Part A contains {3 * unitCount(paper)} MCQs (1 mark each). Part B contains {unitCount(paper)} short-answer
          questions (5 marks each). Part C contains {unitCount(paper)} either/or essay questions
          (10 marks each); answer either (a) or (b) from every pair.
        </div>
      </header>

      <section className="mt-7">
        <div className="text-center">
          <h2 className="font-serif text-base font-bold uppercase tracking-[0.1em] text-stone-950">
            Part A — Multiple Choice Questions
          </h2>
          <p className="mt-0.5 text-xs italic text-stone-500">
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
          <h2 className="font-serif text-base font-bold uppercase tracking-[0.1em] text-stone-950">
            Part B — Short Answer Questions
          </h2>
          <p className="mt-0.5 text-xs italic text-stone-500">
            ({unitCount(paper)} × 5 = {unitCount(paper) * 5} Marks)
          </p>
        </div>
        <div className="mt-3">
          {shorts.map((question) => (
            <div
              key={question.id}
              className="flex items-start justify-between gap-3 border-b border-stone-100 py-4 last:border-0"
            >
              <p className="font-serif text-[15px] leading-7 text-stone-900">
                <span className="font-bold">Q{question.question_number}.</span>{" "}
                {question.text}{" "}
                <span className="text-xs text-stone-500">[{question.marks}]</span>{" "}
                <TagBadge question={question} />
              </p>
              <div className="flex shrink-0 items-center gap-2">
                <UnitBadge unit={question.unit_number} />
                <EditButton question={question} onEdit={onEdit} />
                <RegenerateButton
                  question={question}
                  regenerating={regenerating}
                  onRegenerate={onRegenerate}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="print-break mt-9">
        <div className="text-center">
          <h2 className="font-serif text-base font-bold uppercase tracking-[0.1em] text-stone-950">
            Part C — Essay / Either-Or Questions
          </h2>
          <p className="mt-0.5 text-xs italic text-stone-500">
            ({essayNumbers.length} × 10 = {essayNumbers.length * 10} Marks)
          </p>
          <p className="mt-1 text-xs text-stone-500">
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
              <div key={number} className="border-b border-stone-100 pb-5 last:border-0">
                <div className="mb-2 flex items-center justify-between">
                  <p className="font-serif text-sm font-bold text-stone-900">Q{number}.</p>
                  <UnitBadge unit={pair[0].unit_number} />
                </div>
                {pair.map((question, index) => (
                  <div key={question.id}>
                    {index === 1 ? (
                      <p className="my-2 text-center text-[10px] font-bold uppercase tracking-[0.25em] text-stone-400">
                        Or
                      </p>
                    ) : null}
                    <div className="flex items-start justify-between gap-3 pl-4">
                      <p className="font-serif text-[15px] leading-7 text-stone-900">
                        <span className="font-bold">({question.variant})</span>{" "}
                        {question.text}{" "}
                        <span className="text-xs text-stone-500">[{question.marks}]</span>{" "}
                        <TagBadge question={question} />
                      </p>
                      <div className="flex shrink-0 items-center gap-2">
                        <EditButton question={question} onEdit={onEdit} />
                        <RegenerateButton
                          question={question}
                          regenerating={regenerating}
                          onRegenerate={onRegenerate}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </section>

      <footer className="mt-10 border-t border-stone-200 pt-4 text-center text-[10px] uppercase tracking-[0.2em] text-stone-400">
        — End of Question Paper —
      </footer>
    </article>
  );
}
