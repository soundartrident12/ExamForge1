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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

interface QuestionEditDialogProps {
  paperId: string;
  question: Question;
  answer?: Answer;
  onClose: () => void;
  onSaved: (result: RegenerateResponse) => void;
}

const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50";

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
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-3 backdrop-blur-sm sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-label={`Edit ${label}`}
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="my-2 w-full max-w-2xl overflow-hidden rounded-xl border border-border bg-background shadow-2xl sm:my-4"
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-4 py-4 sm:px-5">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
              Edit question
            </p>
            <h2 className="mt-1 truncate text-lg font-semibold tracking-tight text-foreground">
              {label}
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Unit {question.unit_number} · {question.course_outcome} ·{" "}
              {question.marks} mark{question.marks === 1 ? "" : "s"}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            className="size-8 shrink-0 rounded-full text-muted-foreground"
            aria-label="Close editor"
          >
            <X />
          </Button>
        </div>

        <div className="max-h-[70vh] space-y-4 overflow-y-auto px-4 py-5 sm:px-5">
          <div className="space-y-1.5">
            <Label htmlFor="question-text">Question text</Label>
            <Textarea
              id="question-text"
              required
              rows={3}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="bloom-level">Bloom level</Label>
              <select
                id="bloom-level"
                className={selectClass}
                value={bloomLevel}
                onChange={(event) => setBloomLevel(event.target.value as BloomLevel)}
              >
                <option value="K1">K1 — Remember</option>
                <option value="K2">K2 — Understand</option>
                <option value="K3">K3 — Apply</option>
                <option value="K4">K4 — Analyse</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <span className="text-sm font-medium text-foreground">Course outcome</span>
              <div className="rounded-md border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">
                {question.course_outcome} — mapped to Unit {question.unit_number}
              </div>
            </div>
          </div>

          {isMcq ? (
            <>
              <div className="space-y-2">
                <span className="text-sm font-medium text-foreground">Options</span>
                {options.map((option, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-xs font-semibold text-muted-foreground">
                      {"ABCD"[index]}
                    </span>
                    <Input
                      required
                      value={option}
                      onChange={(event) =>
                        setOptions((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index ? event.target.value : item,
                          ),
                        )
                      }
                    />
                  </div>
                ))}
              </div>
              <div className="grid gap-4 sm:grid-cols-[150px_1fr]">
                <div className="space-y-1.5">
                  <Label htmlFor="correct-option">Correct option</Label>
                  <select
                    id="correct-option"
                    className={selectClass}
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
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="explanation">Explanation</Label>
                  <Textarea
                    id="explanation"
                    rows={2}
                    value={explanation}
                    onChange={(event) => setExplanation(event.target.value)}
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="model-answer">
                  Model answer{" "}
                  <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <Textarea
                  id="model-answer"
                  rows={3}
                  value={answerText}
                  onChange={(event) => setAnswerText(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="key-points">
                  Key points{" "}
                  <span className="font-normal text-muted-foreground">(one per line)</span>
                </Label>
                <Textarea
                  id="key-points"
                  required
                  rows={5}
                  value={keyPoints}
                  onChange={(event) => setKeyPoints(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rubric">
                  Marking rubric{" "}
                  <span className="font-normal text-muted-foreground">(one per line)</span>
                </Label>
                <Textarea
                  id="rubric"
                  rows={4}
                  value={rubric}
                  onChange={(event) => setRubric(event.target.value)}
                />
              </div>
            </>
          )}

          {error ? (
            <p
              role="alert"
              className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-muted/30 px-4 py-3 sm:px-5">
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : <Save />}
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
    </div>
  );
}
