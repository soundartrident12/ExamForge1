"use client";

import { CheckCircle2, Pencil, RefreshCw } from "lucide-react";
import Image from "next/image";
import type { AnswerKeyEntry, AnswerKeyResponse, PaperDetail } from "@/lib/types";

interface AnswerKeyProps {
  paper: PaperDetail;
  answerKey: AnswerKeyResponse;
  regenerating: string | null;
  onRegenerate: (entry: AnswerKeyEntry) => void;
  onEdit: (entry: AnswerKeyEntry) => void;
}

function TagBadge({ entry }: { entry: AnswerKeyEntry }) {
  return (
    <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-sky-800 ring-1 ring-sky-200">
      [{entry.question.course_outcome} | {entry.question.bloom_level}]
    </span>
  );
}

function unitCount(paper: PaperDetail): number {
  return paper.selected_units.length || 5;
}

function EditButton({
  entry,
  onEdit,
}: {
  entry: AnswerKeyEntry;
  onEdit: (entry: AnswerKeyEntry) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onEdit(entry)}
      className="no-print inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white/80 px-2 py-1 text-[10px] font-semibold text-stone-500 transition hover:border-stone-300 hover:text-ember"
      title="Edit this question and its answer"
    >
      <Pencil className="h-3 w-3" />
      Edit
    </button>
  );
}

function entryKey(entry: AnswerKeyEntry): string {
  return `${entry.question.question_number}${entry.question.variant}`;
}

function Regenerate({
  entry,
  regenerating,
  onRegenerate,
}: {
  entry: AnswerKeyEntry;
  regenerating: string | null;
  onRegenerate: (entry: AnswerKeyEntry) => void;
}) {
  const busy = regenerating === entryKey(entry);
  return (
    <button
      type="button"
      onClick={() => onRegenerate(entry)}
      disabled={Boolean(regenerating)}
      className="no-print inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white/80 px-2 py-1 text-[10px] font-semibold text-stone-500 transition hover:border-stone-300 hover:text-ember disabled:cursor-not-allowed disabled:opacity-40"
    >
      <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} />
      {busy ? "Regenerating" : "Regenerate"}
    </button>
  );
}

function PointList({ title, points }: { title: string; points: string[] }) {
  if (!points.length) return null;
  return (
    <div className="mt-2">
      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-stone-500">
        {title}
      </p>
      <ul className="mt-1.5 space-y-1 pl-4">
        {points.map((point, index) => (
          <li
            key={`${point}-${index}`}
            className="list-disc font-serif text-[13px] leading-6 text-stone-700 marker:text-stone-400"
          >
            {point}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AnswerKeyView({
  paper,
  answerKey,
  regenerating,
  onRegenerate,
  onEdit,
}: AnswerKeyProps) {
  const entries = answerKey.entries;
  const byKey = new Map(entries.map((entry) => [entryKey(entry), entry]));
  const mcqs = entries
    .filter((entry) => entry.question.part === "A")
    .sort((a, b) => a.question.question_number - b.question.question_number);
  const shorts = entries
    .filter((entry) => entry.question.part === "B")
    .sort((a, b) => a.question.question_number - b.question.question_number);
  const essayNumbers = Array.from(
    new Set(
      entries
        .filter((entry) => entry.question.part === "C")
        .map((entry) => entry.question.question_number),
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
          Answer Key &amp; Marking Scheme
        </p>
        <p className="text-xs font-medium uppercase tracking-[0.12em] text-stone-500">
          {paper.subject_name}
          {paper.course_code ? ` · ${paper.course_code}` : ""} · Max Marks{" "}
          {paper.max_marks}
        </p>
        <p className="mx-auto mt-3 max-w-xl rounded border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-900">
          AI-generated draft for examiner use. Review all content for accuracy before
          distributing or applying marks.
        </p>
      </header>

      <section className="mt-7">
        <div className="text-center">
          <h2 className="font-serif text-base font-bold uppercase tracking-[0.1em] text-stone-950">
            Part A — MCQ Answers
          </h2>
          <p className="mt-0.5 text-xs italic text-stone-500">
            ({3 * unitCount(paper)} × 1 = {3 * unitCount(paper)} Marks)
          </p>
        </div>
        <div className="mt-3 divide-y divide-stone-100">
          {mcqs.map((entry) => {
            const { question, answer } = entry;
            return (
              <div key={entryKey(entry)} className="py-3.5">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-serif text-[14px] leading-6 text-stone-900">
                    <span className="font-bold">Q{question.question_number}.</span>{" "}
                    {question.text} <TagBadge entry={entry} />
                  </p>
                  <div className="flex shrink-0 items-center gap-2">
                    <EditButton entry={entry} onEdit={onEdit} />
                    <Regenerate
                      entry={entry}
                      regenerating={regenerating}
                      onRegenerate={onRegenerate}
                    />
                  </div>
                </div>
                <p className="mt-1.5 flex items-start gap-1.5 text-[13px] font-semibold text-emerald-800">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Answer: {answer.correct_option || "—"}
                    {answer.correct_text ? ` — ${answer.correct_text}` : ""}
                  </span>
                </p>
                {answer.explanation ? (
                  <p className="mt-1 pl-5 font-serif text-[13px] leading-6 text-stone-600">
                    {answer.explanation}
                  </p>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      <section className="print-break mt-9">
        <div className="text-center">
          <h2 className="font-serif text-base font-bold uppercase tracking-[0.1em] text-stone-950">
            Part B — Short Answer Key
          </h2>
          <p className="mt-0.5 text-xs italic text-stone-500">
            ({unitCount(paper)} × 5 = {unitCount(paper) * 5} Marks)
          </p>
        </div>
        <div className="mt-3 space-y-5">
          {shorts.map((entry) => {
            const { question, answer } = entry;
            return (
              <div key={entryKey(entry)} className="border-b border-stone-100 pb-4 last:border-0">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-serif text-[14px] leading-6 text-stone-900">
                    <span className="font-bold">Q{question.question_number}.</span>{" "}
                    {question.text}{" "}
                    <span className="text-[11px] text-stone-500">[{question.marks} marks]</span>{" "}
                    <TagBadge entry={entry} />
                  </p>
                  <div className="flex shrink-0 items-center gap-2">
                    <EditButton entry={entry} onEdit={onEdit} />
                    <Regenerate
                      entry={entry}
                      regenerating={regenerating}
                      onRegenerate={onRegenerate}
                    />
                  </div>
                </div>
                {answer.answer_text ? (
                  <p className="mt-2 font-serif text-[13px] leading-6 text-stone-700">
                    {answer.answer_text}
                  </p>
                ) : null}
                <PointList title="Key points" points={answer.key_points} />
                <PointList title="Marking rubric / notes" points={answer.rubric} />
              </div>
            );
          })}
        </div>
      </section>

      <section className="print-break mt-9">
        <div className="text-center">
          <h2 className="font-serif text-base font-bold uppercase tracking-[0.1em] text-stone-950">
            Part C — Essay Answer Outlines
          </h2>
          <p className="mt-0.5 text-xs italic text-stone-500">
            ({essayNumbers.length} × 10 = {essayNumbers.length * 10} Marks)
          </p>
        </div>
        <div className="mt-3 space-y-6">
          {essayNumbers.map((number) => {
            const pair = [byKey.get(`${number}a`), byKey.get(`${number}b`)].filter(
              (entry): entry is AnswerKeyEntry => Boolean(entry),
            );
            if (!pair.length) return null;
            return (
              <div key={number} className="border-b border-stone-100 pb-5 last:border-0">
                {pair.map((entry, index) => {
                  const { question, answer } = entry;
                  return (
                    <div key={entryKey(entry)} className={index > 0 ? "mt-5" : ""}>
                      {index === 1 ? (
                        <p className="mb-3 text-center text-[10px] font-bold uppercase tracking-[0.25em] text-stone-400">
                          Or
                        </p>
                      ) : null}
                      <div className="flex items-start justify-between gap-3">
                        <p className="font-serif text-[14px] leading-6 text-stone-900">
                          <span className="font-bold">
                            Q{number} ({question.variant})
                          </span>{" "}
                          {question.text}{" "}
                          <span className="text-[11px] text-stone-500">
                            [{question.marks} marks]
                          </span>{" "}
                          <TagBadge entry={entry} />
                        </p>
                        <div className="flex shrink-0 items-center gap-2">
                          <EditButton entry={entry} onEdit={onEdit} />
                          <Regenerate
                            entry={entry}
                            regenerating={regenerating}
                            onRegenerate={onRegenerate}
                          />
                        </div>
                      </div>
                      {answer.answer_text ? (
                        <p className="mt-2 font-serif text-[13px] leading-6 text-stone-700">
                          {answer.answer_text}
                        </p>
                      ) : null}
                      <PointList title="Detailed answer outline" points={answer.key_points} />
                      <PointList title="Marking rubric / notes" points={answer.rubric} />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </section>

      <footer className="mt-10 border-t border-stone-200 pt-4 text-center text-[10px] uppercase tracking-[0.2em] text-stone-400">
        — End of Answer Key —
      </footer>
    </article>
  );
}
