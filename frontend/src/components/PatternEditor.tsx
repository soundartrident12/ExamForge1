"use client";

import { Minus, Plus } from "lucide-react";
import type { UnitPatternCounts } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export type PatternMap = Record<number, UnitPatternCounts>;

const DEFAULTS: Omit<UnitPatternCounts, "unit_number"> = {
  mcq_count: 3,
  short_count: 1,
  essay_pair_count: 1,
};

export function defaultPatternFor(units: number[]): PatternMap {
  return Object.fromEntries(
    units.map((unit) => [unit, { unit_number: unit, ...DEFAULTS }]),
  );
}

export function patternTotals(value: PatternMap) {
  const rows = Object.values(value);
  return {
    mcq: rows.reduce((sum, row) => sum + row.mcq_count, 0),
    short: rows.reduce((sum, row) => sum + row.short_count, 0),
    pairs: rows.reduce((sum, row) => sum + row.essay_pair_count, 0),
    questions: rows.reduce(
      (sum, row) => sum + row.mcq_count + row.short_count + row.essay_pair_count,
      0,
    ),
    marks: rows.reduce(
      (sum, row) =>
        sum + row.mcq_count * 1 + row.short_count * 5 + row.essay_pair_count * 10,
      0,
    ),
  };
}

export function patternToRows(value: PatternMap): UnitPatternCounts[] {
  return Object.values(value).sort((a, b) => a.unit_number - b.unit_number);
}

function StepButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="grid size-8 place-items-center rounded-md border border-input bg-background text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
      aria-label={label}
    >
      {children}
    </button>
  );
}

function Stepper({
  label,
  hint,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="rounded-lg border border-border bg-background p-2.5">
      <p className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
        {label}
      </p>
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <StepButton
          label={`Decrease ${label}`}
          disabled={disabled || value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
        >
          <Minus className="size-3.5" />
        </StepButton>
        <span className="text-lg font-semibold tabular-nums text-foreground">
          {value}
        </span>
        <StepButton
          label={`Increase ${label}`}
          disabled={disabled || value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
        >
          <Plus className="size-3.5" />
        </StepButton>
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">{hint}</p>
    </div>
  );
}

export function PatternEditor({
  units,
  value,
  onChange,
  disabled = false,
}: {
  units: { number: number; title?: string | null }[];
  value: PatternMap;
  onChange: (next: PatternMap) => void;
  disabled?: boolean;
}) {
  const totals = patternTotals(value);

  function update(unit: number, patch: Partial<UnitPatternCounts>) {
    const current = value[unit] ?? { unit_number: unit, ...DEFAULTS };
    onChange({ ...value, [unit]: { ...current, ...patch } });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge>{totals.marks} marks</Badge>
        <Badge variant="outline">{totals.questions} numbered questions</Badge>
        <Badge variant="muted">Part A {totals.mcq} × 1</Badge>
        <Badge variant="muted">Part B {totals.short} × 5</Badge>
        <Badge variant="muted">Part C {totals.pairs} × 10</Badge>
      </div>

      <div className="space-y-2.5">
        {units.map((unit) => {
          const row = value[unit.number] ?? {
            unit_number: unit.number,
            ...DEFAULTS,
          };
          const eitherOr = row.essay_pair_count > 0;
          return (
            <div
              key={unit.number}
              className="rounded-lg border border-border bg-muted/30 p-3"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-medium text-foreground">
                  Unit {unit.number}
                  {unit.title ? (
                    <span className="ml-1.5 font-normal text-muted-foreground">
                      {unit.title}
                    </span>
                  ) : null}
                </p>
                <span className="text-[11px] font-medium text-muted-foreground">
                  {row.mcq_count + row.short_count + row.essay_pair_count} questions ·{" "}
                  {row.mcq_count + row.short_count * 5 + row.essay_pair_count * 10}{" "}
                  marks
                </span>
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                <Stepper
                  label="MCQs"
                  hint="1 mark each"
                  value={row.mcq_count}
                  min={0}
                  max={20}
                  disabled={disabled}
                  onChange={(next) => update(unit.number, { mcq_count: next })}
                />
                <Stepper
                  label="5-mark questions"
                  hint="short answers"
                  value={row.short_count}
                  min={0}
                  max={10}
                  disabled={disabled}
                  onChange={(next) => update(unit.number, { short_count: next })}
                />
                <div className="rounded-lg border border-border bg-background p-2.5">
                  <label className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
                      Either / Or pairs
                    </span>
                    <input
                      type="checkbox"
                      checked={eitherOr}
                      disabled={disabled}
                      onChange={(event) =>
                        update(unit.number, {
                          essay_pair_count: event.target.checked ? 1 : 0,
                        })
                      }
                      className="size-4 rounded border-input accent-foreground"
                    />
                  </label>
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <StepButton
                      label="Decrease either/or pairs"
                      disabled={disabled || row.essay_pair_count <= 0}
                      onClick={() =>
                        update(unit.number, {
                          essay_pair_count: Math.max(0, row.essay_pair_count - 1),
                        })
                      }
                    >
                      <Minus className="size-3.5" />
                    </StepButton>
                    <span
                      className={cn(
                        "text-lg font-semibold tabular-nums text-foreground",
                        disabled && "opacity-70",
                      )}
                    >
                      {row.essay_pair_count}
                    </span>
                    <StepButton
                      label="Increase either/or pairs"
                      disabled={disabled || row.essay_pair_count >= 3}
                      onClick={() =>
                        update(unit.number, {
                          essay_pair_count: Math.min(3, row.essay_pair_count + 1),
                        })
                      }
                    >
                      <Plus className="size-3.5" />
                    </StepButton>
                  </div>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    {eitherOr ? "a/b alternatives share one number" : "disabled for this unit"}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
