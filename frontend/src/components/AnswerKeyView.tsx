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
    <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium tracking-wide text-muted-foreground">
      [{entry.question.course_outcome} | {entry.question.bloom_level}]
    </span>
  );
}

function entryKey(entry: AnswerKeyEntry): string {
  return `${entry.question.question_number}${entry.question.variant}`;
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
      className="no-print inline-flex min-h-7 items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[10px] font-medium text-muted-foreground transition hover:border-foreground/30 hover:text-foreground"
      title="Edit this question and its answer"
    >
      <Pencil className="size-3" />
      Edit
    </button>
  );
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
      className="no-print inline-flex min-h-7 items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[10px] font-medium text-muted-foreground transition hover:border-foreground/30 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
    >
      <RefreshCw className={`size-3 ${busy ? "animate-spin" : ""}`} />
      {busy ? "Regenerating" : "Regenerate"}
    </button>
  );
}

function EntryActions({
  entry,
  regenerating,
  onRegenerate,
  onEdit,
}: {
  entry: AnswerKeyEntry;
  regenerating: string | null;
  onRegenerate: (entry: AnswerKeyEntry) => void;
  onEdit: (entry: AnswerKeyEntry) => void;
}) {
  return (
    <div className="no-print flex shrink-0 flex-wrap items-center gap-1.5">
      <EditButton entry={entry} onEdit={onEdit} />
      <Regenerate
        entry={entry}
        regenerating={regenerating}
        onRegenerate={onRegenerate}
      />
    </div>
  );
}

function PointList({ title, points }: { title: string; points: string[] }) {
  if (!points.length) return null;
  return (
    <div className="mt-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {title}
      </p>
      <ul className="mt-1.5 space-y-1 pl-4">
        {points.map((point, index) => (
          <li
            key={`${point}-${index}`}
            className="list-disc text-[13px] leading-6 text-muted-foreground marker:text-border"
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
          Answer Key &amp; Marking Scheme
        </p>
        <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
          {paper.subject_name}
          {paper.course_code ? ` · ${paper.course_code}` : ""} · Max Marks{" "}
          {paper.max_marks}
        </p>
        <p className="mx-auto mt-3 max-w-xl rounded border border-border bg-muted/50 px-3 py-2 text-[11px] leading-5 text-muted-foreground">
          AI-generated draft for examiner use. Review all content for accuracy before
          distributing or applying marks.
        </p>
      </header>

      <section className="mt-7">
        <div className="text-center">
          <h2 className="text-base font-semibold uppercase tracking-[0.1em] text-foreground">
            Part A — MCQ Answers
          </h2>
          <p className="mt-0.5 text-xs italic text-muted-foreground">
            ({mcqs.length} × 1 = {mcqs.length} Marks)
          </p>
        </div>
        <div className="mt-3 divide-y divide-border">
          {mcqs.map((entry) => {
            const { question, answer } = entry;
            return (
              <div key={entryKey(entry)} className="py-3.5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                  <p className="text-[14px] leading-6 text-foreground">
                    <span className="font-semibold">Q{question.question_number}.</span>{" "}
                    {question.text} <TagBadge entry={entry} />
                  </p>
                  <EntryActions
                    entry={entry}
                    regenerating={regenerating}
                    onRegenerate={onRegenerate}
                    onEdit={onEdit}
                  />
                </div>
                <p className="mt-1.5 flex items-start gap-1.5 text-[13px] font-medium text-foreground">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                  <span>
                    Answer: {answer.correct_option || "—"}
                    {answer.correct_text ? ` — ${answer.correct_text}` : ""}
                  </span>
                </p>
                {answer.explanation ? (
                  <p className="mt-1 pl-5 text-[13px] leading-6 text-muted-foreground">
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
          <h2 className="text-base font-semibold uppercase tracking-[0.1em] text-foreground">
            Part B — Short Answer Key
          </h2>
          <p className="mt-0.5 text-xs italic text-muted-foreground">
            ({shorts.length} × 5 = {shorts.length * 5} Marks)
          </p>
        </div>
        <div className="mt-3 space-y-5">
          {shorts.map((entry) => {
            const { question, answer } = entry;
            return (
              <div key={entryKey(entry)} className="border-b border-border pb-4 last:border-0">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                  <p className="text-[14px] leading-6 text-foreground">
                    <span className="font-semibold">Q{question.question_number}.</span>{" "}
                    {question.text}{" "}
                    <span className="text-[11px] text-muted-foreground">[{question.marks} marks]</span>{" "}
                    <TagBadge entry={entry} />
                  </p>
                  <EntryActions
                    entry={entry}
                    regenerating={regenerating}
                    onRegenerate={onRegenerate}
                    onEdit={onEdit}
                  />
                </div>
                {answer.answer_text ? (
                  <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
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
          <h2 className="text-base font-semibold uppercase tracking-[0.1em] text-foreground">
            Part C — Essay Answer Outlines
          </h2>
          <p className="mt-0.5 text-xs italic text-muted-foreground">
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
              <div key={number} className="border-b border-border pb-5 last:border-0">
                {pair.map((entry, index) => {
                  const { question, answer } = entry;
                  return (
                    <div key={entryKey(entry)} className={index > 0 ? "mt-5" : ""}>
                      {index === 1 ? (
                        <p className="mb-3 text-center text-[10px] font-semibold uppercase tracking-[0.25em] text-muted-foreground">
                          Or
                        </p>
                      ) : null}
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
                        <p className="text-[14px] leading-6 text-foreground">
                          <span className="font-semibold">
                            Q{number} ({question.variant})
                          </span>{" "}
                          {question.text}{" "}
                          <span className="text-[11px] text-muted-foreground">
                            [{question.marks} marks]
                          </span>{" "}
                          <TagBadge entry={entry} />
                        </p>
                        <EntryActions
                          entry={entry}
                          regenerating={regenerating}
                          onRegenerate={onRegenerate}
                          onEdit={onEdit}
                        />
                      </div>
                      {answer.answer_text ? (
                        <p className="mt-2 text-[13px] leading-6 text-muted-foreground">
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

      <footer className="mt-10 border-t border-border pt-4 text-center text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
        — End of Answer Key —
      </footer>
    </article>
  );
}
