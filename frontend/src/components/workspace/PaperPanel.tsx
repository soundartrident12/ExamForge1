"use client";

import {
  ArrowRight,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  Sparkles,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  PatternEditor,
  patternToRows,
  patternTotals,
  type PatternMap,
} from "@/components/PatternEditor";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  createPaper,
  downloadPaperFile,
  getPaperStatus,
  type PaperDownloadKind,
} from "@/lib/api";
import type {
  Difficulty,
  DocumentOutline,
  DocumentResponse,
  PaperProgress,
  PaperStatus,
  StudyScope,
  UnitPatternCounts,
} from "@/lib/types";
import { paperScopeFromSelection, type WorkspaceSelection } from "@/lib/workspace";
import {
  PanelNotice,
  workspaceSelectClass,
} from "./WorkspaceUi";

const DOWNLOADS: Array<{
  kind: PaperDownloadKind;
  label: string;
  detail: string;
}> = [
  {
    kind: "question-pdf",
    label: "Question paper PDF",
    detail: "Print-ready paper",
  },
  {
    kind: "question-docx",
    label: "Question paper Word",
    detail: "Editable .docx",
  },
  {
    kind: "answer-pdf",
    label: "Answer key PDF",
    detail: "Keys and rubrics",
  },
  {
    kind: "answer-docx",
    label: "Answer key Word",
    detail: "Editable .docx",
  },
];

function defaultRow(unitNumber: number): UnitPatternCounts {
  return {
    unit_number: unitNumber,
    mcq_count: 3,
    short_count: 1,
    essay_pair_count: 1,
  };
}

export function PaperPanel({
  document,
  outline,
  selection,
  scope,
}: {
  document: DocumentResponse;
  outline: DocumentOutline;
  selection: WorkspaceSelection;
  scope: StudyScope;
}) {
  const unitKey = scope.selected_units.join(",");
  const [difficulty, setDifficulty] = useState<Difficulty>(
    document.difficulty || "Balanced",
  );
  const [duration, setDuration] = useState(document.duration || "3 Hours");
  const [patternState, setPatternState] = useState<PatternMap>({});
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paperId, setPaperId] = useState<string | null>(null);
  const [status, setStatus] = useState<PaperStatus | null>(null);
  const [progress, setProgress] = useState<PaperProgress | null>(null);
  const [paperError, setPaperError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<PaperDownloadKind | null>(null);

  const selectedUnitNumbers = useMemo(
    () => (unitKey ? unitKey.split(",").map(Number) : []),
    [unitKey],
  );
  const pattern = useMemo(() => {
    const next: PatternMap = {};
    for (const unitNumber of selectedUnitNumbers) {
      next[unitNumber] = patternState[unitNumber] ?? defaultRow(unitNumber);
    }
    return next;
  }, [patternState, selectedUnitNumbers]);

  useEffect(() => {
    if (!paperId || status === "ready" || status === "failed") return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | null = null;

    const check = async () => {
      try {
        const result = await getPaperStatus(paperId);
        if (cancelled) return;
        setStatus(result.status);
        setProgress(result.progress);
        if (result.status === "failed") {
          setPaperError(
            result.error_message || "The question paper could not be generated.",
          );
        }
      } catch (pollError) {
        if (!cancelled) {
          setPaperError(
            pollError instanceof Error
              ? pollError.message
              : "Could not check the paper status.",
          );
        }
      }
    };

    void check();
    timer = setInterval(() => void check(), 4000);
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [paperId, status]);

  const selectedUnits = useMemo(
    () =>
      scope.selected_units
        .map((unitNumber) => document.units.find((unit) => unit.unit_number === unitNumber))
        .filter((unit): unit is NonNullable<typeof unit> => Boolean(unit)),
    [document.units, scope.selected_units],
  );

  const patternRows = useMemo(
    () => patternToRows(pattern),
    [pattern],
  );
  const totals = patternTotals(pattern);

  async function generate() {
    if (!scope.selected_units.length) {
      setError("Select at least one topic before generating a paper.");
      return;
    }
    const emptyUnits = patternRows
      .filter(
        (row) => row.mcq_count + row.short_count + row.essay_pair_count === 0,
      )
      .map((row) => row.unit_number);
    if (emptyUnits.length) {
      setError(
        `Unit ${emptyUnits.join(", ")} has no questions in the pattern. Add at least one question or clear that unit's topics.`,
      );
      return;
    }
    if (!totals.questions) {
      setError("Add at least one question to the paper pattern.");
      return;
    }

    setGenerating(true);
    setError(null);
    setPaperError(null);
    setPaperId(null);
    setStatus(null);
    setProgress(null);
    try {
      const paperScope = paperScopeFromSelection(outline, selection);
      const created = await createPaper({
        document_id: document.document_id,
        subject_name: document.subject_name || document.original_filename,
        course_code: document.course_code || undefined,
        exam_date: document.exam_date || undefined,
        duration: duration.trim() || undefined,
        difficulty,
        institution_name: document.institution_name || undefined,
        exam_title: document.exam_title || undefined,
        selected_units: paperScope.selected_units,
        selected_topics: paperScope.selected_topics,
        pattern: {
          name: "Workspace pattern",
          duration: duration.trim() || undefined,
          difficulty,
          per_unit: patternRows,
        },
      });
      setPaperId(created.paper_id);
      setStatus(created.status === "processing" ? "processing" : "queued");
    } catch (createError) {
      setError(
        createError instanceof Error
          ? createError.message
          : "The question paper could not be started.",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function download(kind: PaperDownloadKind) {
    if (!paperId) return;
    setDownloading(kind);
    setError(null);
    try {
      await downloadPaperFile(paperId, kind);
    } catch (downloadError) {
      setError(
        downloadError instanceof Error
          ? downloadError.message
          : "The file could not be downloaded.",
      );
    } finally {
      setDownloading(null);
    }
  }

  function resetPaper() {
    setPaperId(null);
    setStatus(null);
    setProgress(null);
    setPaperError(null);
    setError(null);
  }

  return (
    <div className="h-full overflow-y-auto overscroll-contain p-3">
      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white">
          <FileText className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">
            Generate a question paper
          </p>
          <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
            Uses the exact topics checked in the scope tree, with the existing
            exam generator, answer key and PDF/Word exports.
          </p>
        </div>
      </div>

      {error ? (
        <div className="mt-3">
          <PanelNotice>{error}</PanelNotice>
        </div>
      ) : null}

      {paperId ? (
        <div className="mt-3 rounded-lg border border-border bg-background p-3">
          <div className="flex items-center gap-2">
            {status === "ready" ? (
              <CheckCircle2 className="size-4 text-foreground" />
            ) : status === "failed" ? (
              <XCircle className="size-4 text-destructive" />
            ) : (
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            )}
            <p className="text-sm font-semibold text-foreground">
              {status === "ready"
                ? "Your paper is ready"
                : status === "failed"
                  ? "Generation failed"
                  : "Generating your paper"}
            </p>
          </div>

          {status === "ready" ? (
            <>
              <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                {totals.marks} marks · {totals.questions} questions ·{" "}
                {difficulty} difficulty
              </p>
              <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                {DOWNLOADS.map((item) => (
                  <button
                    key={item.kind}
                    type="button"
                    onClick={() => void download(item.kind)}
                    disabled={downloading !== null}
                    className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-2 text-left transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {downloading === item.kind ? (
                      <Loader2 className="size-4 shrink-0 animate-spin" />
                    ) : (
                      <Download className="size-4 shrink-0" />
                    )}
                    <span className="min-w-0">
                      <span className="block truncate text-[11px] font-semibold text-foreground">
                        {item.label}
                      </span>
                      <span className="block text-[9px] text-muted-foreground">
                        {item.detail}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button asChild size="sm" className="flex-1">
                  <Link href={`/papers/${paperId}`}>
                    Open paper & answer key
                    <ArrowRight className="size-3.5" />
                  </Link>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={resetPaper}
                >
                  Generate another
                </Button>
              </div>
            </>
          ) : status === "failed" ? (
            <>
              <p className="mt-1 text-[11px] leading-5 text-destructive">
                {paperError || "The paper could not be generated."}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link href={`/papers/${paperId}`}>Open paper</Link>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={resetPaper}
                >
                  Try again
                </Button>
              </div>
            </>
          ) : (
            <>
              <Progress
                value={progress?.percent ?? 5}
                className="mt-2 h-1.5"
              />
              <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">
                {progress?.message ||
                  "Queued. The generator is preparing each unit…"}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2"
                onClick={resetPaper}
              >
                <RefreshCw className="size-3.5" />
                Cancel view
              </Button>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <label className="block text-[11px] font-medium text-foreground">
              Difficulty
              <select
                value={difficulty}
                onChange={(event) =>
                  setDifficulty(event.target.value as Difficulty)
                }
                className={`${workspaceSelectClass} mt-1`}
                disabled={generating}
              >
                <option value="Easy">Easy</option>
                <option value="Balanced">Balanced</option>
                <option value="Hard">Hard</option>
              </select>
            </label>
            <label className="block text-[11px] font-medium text-foreground">
              Duration
              <input
                value={duration}
                onChange={(event) => setDuration(event.target.value)}
                className={`${workspaceSelectClass} mt-1 px-2 text-xs`}
                placeholder="3 Hours"
                disabled={generating}
              />
            </label>
          </div>

          <div className="mt-3 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                Marks pattern
              </p>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold tabular-nums text-foreground">
                {totals.marks} marks · {totals.questions} questions
              </span>
            </div>
            <div className="mt-2 max-h-64 overflow-y-auto overscroll-contain rounded-md border border-border">
              <PatternEditor
                units={selectedUnits.map((unit) => ({
                  number: unit.unit_number,
                  title: unit.title,
                }))}
                value={pattern}
                onChange={setPatternState}
                disabled={generating}
              />
            </div>
            <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">
              MCQs are 1 mark, short questions 5 marks, and Either/Or pairs 10
              marks. Answer keys are generated with the paper.
            </p>
          </div>

          <Button
            type="button"
            className="mt-3 w-full"
            onClick={() => void generate()}
            disabled={generating}
          >
            {generating ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Sparkles className="size-4" />
            )}
            {generating
              ? "Starting generation…"
              : `Generate ${totals.marks || ""}-mark paper`}
          </Button>
          <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">
            {scope.selected_units.length} unit(s) and{" "}
            {selection.topicIds.length} topic(s) in scope. The generated paper,
            answer key and both downloads stay in your account.
          </p>
        </>
      )}
    </div>
  );
}
