"use client";

import { Loader2, Save, X } from "lucide-react";
import { useState } from "react";
import { updateQuestion } from "@/lib/api";
import type {
  Answer,
  BloomLevel,
  Question,
  QuestionUpdate,
  RegenerateResponse,
} from "@/lib/types";

interface QuestionEditDialogProps {
  paperId: string;
  question: Question;
  answer?: Answer;
  onClose: () => void;
  onSaved: (result: RegenerateResponse) => void;
}

const inputClass =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-ember focus:ring-2 focus:ring-orange-200/60";

function linesToArray(value: string): string[] {
  return value
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function QuestionEditDialog({
  paperId,
  question,
  answer,
  onClose,
  onSaved,
}: QuestionEditDialogProps) {
  const [text, setText] = useState(question.text);
  const [options, setOptions] = useState<string[]>(
    question.options ?? ["", "", "", ""],
  );
  const [bloomLevel, setBloomLevel] = useState<BloomLevel>(question.bloom_level);
  const [correctOption, setCorrectOption] = useState<"A" | "B" | "C" | "D">(
    (answer?.correct_option as "A" | "B" | "C" | "D") || "A",
  );
  const [explanation, setExplanation] = useState(answer?.explanation ?? "");
  const [keyPoints, setKeyPoints] = useState((answer?.key_points ?? []).join("\n"));
  const [rubric, setRubric] = useState((answer?.rubric ?? []).join("\n"));
  const [answerText, setAnswerText] = useState(answer?.answer_text ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isMcq = question.kind === "mcq";
  const label = `Q${question.question_number}${question.variant ? ` (${question.variant})` : ""}`;

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (text.trim().length < 8) {
      setError("Question text must be at least 8 characters.");
      return;
    }

    const update: QuestionUpdate = {
      text: text.trim(),
      bloom_level: bloomLevel,
      course_outcome: question.course_outcome,
    };

    if (question.variant === "a" || question.variant === "b") {
      update.variant = question.variant;
    }

    if (isMcq) {
      const cleaned = options.map((option) => option.trim());
      if (cleaned.some((option) => !option) || new Set(cleaned).size !== 4) {
        setError("Enter four distinct, non-empty options.");
        return;
      }
      update.options = cleaned;
      update.answer = {
        correct_option: correctOption,
        explanation: explanation.trim(),
      };
    } else {
      const points = linesToArray(keyPoints);
      if (points.length < 3) {
        setError("Provide at least three answer key points (one per line).");
        return;
      }
      update.answer = {
        key_points: points,
        rubric: linesToArray(rubric),
        answer_text: answerText.trim(),
      };
    }

    setSaving(true);
    try {
      const result = await updateQuestion(paperId, question.question_number, update);
      onSaved(result);
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "Could not save the changes.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-stone-950/45 p-4 backdrop-blur-sm sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${label}`}
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="my-4 w-full max-w-2xl rounded-2xl border border-stone-200 bg-stone-50 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-stone-200 px-5 py-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-ember">
              Edit question
            </p>
            <h2 className="mt-1 font-serif text-xl font-bold text-stone-900">
              {label}
            </h2>
            <p className="mt-1 text-xs text-stone-500">
              Unit {question.unit_number} · {question.course_outcome} ·{" "}
              {question.marks} mark{question.marks === 1 ? "" : "s"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-stone-500 transition hover:bg-stone-200 hover:text-stone-900"
            aria-label="Close editor"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[70vh] space-y-4 overflow-y-auto px-5 py-5">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-stone-600">
              Question text
            </span>
            <textarea
              required
              rows={3}
              className={inputClass}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-stone-600">
                Bloom level
              </span>
              <select
                className={inputClass}
                value={bloomLevel}
                onChange={(event) => setBloomLevel(event.target.value as BloomLevel)}
              >
                <option value="K1">K1 — Remember</option>
                <option value="K2">K2 — Understand</option>
                <option value="K3">K3 — Apply</option>
                <option value="K4">K4 — Analyse</option>
              </select>
            </label>
            <div>
              <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-stone-600">
                Course outcome
              </span>
              <div className="rounded-lg border border-stone-200 bg-stone-100 px-3 py-2 text-sm text-stone-600">
                {question.course_outcome} — mapped to Unit {question.unit_number}
              </div>
            </div>
          </div>

          {isMcq ? (
            <>
              <div className="space-y-2">
                <span className="block text-xs font-semibold uppercase tracking-[0.12em] text-stone-600">
                  Options
                </span>
                {options.map((option, index) => (
                  <label key={index} className="flex items-center gap-2">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-stone-200 text-xs font-bold text-stone-700">
                      {"ABCD"[index]}
                    </span>
                    <input
                      required
                      className={inputClass}
                      value={option}
                      onChange={(event) =>
                        setOptions((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index ? event.target.value : item,
                          ),
                        )
                      }
                    />
                  </label>
                ))}
              </div>
              <div className="grid gap-4 sm:grid-cols-[150px_1fr]">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-stone-600">
                    Correct option
                  </span>
                  <select
                    className={inputClass}
                    value={correctOption}
                    onChange={(event) =>
                      setCorrectOption(event.target.value as "A" | "B" | "C" | "D")
                    }
                  >
                    {["A", "B", "C", "D"].map((letter) => (
                      <option key={letter} value={letter}>
                        {letter}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-stone-600">
                    Explanation
                  </span>
                  <textarea
                    rows={2}
                    className={inputClass}
                    value={explanation}
                    onChange={(event) => setExplanation(event.target.value)}
                  />
                </label>
              </div>
            </>
          ) : (
            <>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-stone-600">
                  Model answer (optional)
                </span>
                <textarea
                  rows={3}
                  className={inputClass}
                  value={answerText}
                  onChange={(event) => setAnswerText(event.target.value)}
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-stone-600">
                  Key points <span className="normal-case text-stone-400">(one per line)</span>
                </span>
                <textarea
                  required
                  rows={5}
                  className={inputClass}
                  value={keyPoints}
                  onChange={(event) => setKeyPoints(event.target.value)}
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.12em] text-stone-600">
                  Marking rubric <span className="normal-case text-stone-400">(one per line)</span>
                </span>
                <textarea
                  rows={4}
                  className={inputClass}
                  value={rubric}
                  onChange={(event) => setRubric(event.target.value)}
                />
              </label>
            </>
          )}

          {error ? (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-stone-200 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="rounded-lg border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-stone-700 transition hover:bg-stone-100 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-amber-50 transition hover:bg-stone-800 disabled:opacity-60"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </form>
    </div>
  );
}
