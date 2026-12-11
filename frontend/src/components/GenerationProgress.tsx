"use client";

import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Loader2,
  Sparkles,
} from "lucide-react";
import type { PaperDetail, UnitStatus } from "@/lib/types";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";

const statusConfig: Record<
  UnitStatus,
  { label: string; icon: typeof Circle; className: string }
> = {
  pending: { label: "Waiting", icon: Circle, className: "text-muted-foreground" },
  generating: { label: "Generating", icon: Loader2, className: "text-foreground" },
  done: { label: "Complete", icon: CheckCircle2, className: "text-foreground" },
  failed: { label: "Failed", icon: AlertCircle, className: "text-destructive" },
};

export function GenerationProgress({ paper }: { paper: PaperDetail }) {
  const progress = paper.progress;
  const isFailed = paper.status === "failed";
  const totalUnits = progress.units.length;
  const doneUnits = progress.units.filter((unit) => unit.status === "done").length;
  const failedUnits = progress.units.filter((unit) => unit.status === "failed").length;

  return (
    <Card className="mx-auto w-full max-w-3xl p-6 sm:p-8">
      <div className="flex items-start gap-4">
        <span
          className={cn(
            "grid size-12 shrink-0 place-items-center rounded-lg",
            isFailed
              ? "bg-destructive/10 text-destructive"
              : "bg-muted text-foreground",
          )}
        >
          {isFailed ? (
            <AlertCircle className="size-6" />
          ) : (
            <Sparkles className="size-6" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
            {isFailed ? "Generation stopped" : "Building your paper"}
          </p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            {isFailed ? "Something needs attention" : progress.message || "Preparing examination content"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {paper.subject_name}
            {paper.course_code ? ` · ${paper.course_code}` : ""}
          </p>
        </div>
        <span className="shrink-0 text-2xl font-semibold tabular-nums tracking-tight text-foreground">
          {progress.percent}%
        </span>
      </div>

      <Progress
        value={Math.max(progress.percent, 3)}
        className="mt-6 h-2"
        indicatorClassName={isFailed ? "bg-destructive" : undefined}
      />

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          <strong className="font-semibold text-foreground">{doneUnits}</strong>
          {totalUnits ? ` of ${totalUnits}` : ""} unit{totalUnits === 1 ? "" : "s"} complete
        </span>
        {failedUnits > 0 ? (
          <span className="font-medium text-destructive">
            {failedUnits} unit{failedUnits === 1 ? "" : "s"} failed
          </span>
        ) : null}
      </div>

      {isFailed && paper.error_message ? (
        <div className="mt-5 rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm leading-6 text-destructive">
          {paper.error_message}
          {failedUnits > 0 ? (
            <span className="mt-1 block text-xs text-destructive/80">
              Retrying keeps completed units and only regenerates the failed ones.
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="mt-7 space-y-2.5">
        {progress.units.map((unit) => {
          const config = statusConfig[unit.status];
          const Icon = config.icon;
          return (
            <div
              key={unit.unit}
              className={cn(
                "flex items-center gap-3 rounded-lg border px-4 py-3",
                unit.status === "generating"
                  ? "border-foreground/20 bg-muted/50"
                  : unit.status === "failed"
                    ? "border-destructive/20 bg-destructive/5"
                    : "border-border bg-background",
              )}
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-md border border-border bg-background text-sm font-semibold text-foreground">
                {unit.unit}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">
                  Unit {unit.unit}
                  {unit.title ? ` · ${unit.title}` : ""}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  3 MCQs · 1 short answer · 1 either/or pair
                </p>
                {unit.status === "failed" && unit.error ? (
                  <p className="mt-1 text-[11px] leading-4 text-destructive" title={unit.error}>
                    {unit.error}
                  </p>
                ) : null}
              </div>
              <span className={cn("flex shrink-0 items-center gap-1.5 text-xs font-medium", config.className)}>
                <Icon
                  className={cn("size-4", unit.status === "generating" && "animate-spin")}
                />
                {config.label}
              </span>
            </div>
          );
        })}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-xs text-muted-foreground">
        <span>
          Stage: <strong className="font-semibold text-foreground">{progress.stage}</strong>
        </span>
        <span>
          {paper.model_name ? `Model: ${paper.model_name}` : "Queued"}
        </span>
      </div>

      {!isFailed ? (
        <p className="mt-5 rounded-lg bg-muted px-3 py-2.5 text-xs leading-5 text-muted-foreground">
          Free AI models can take a few minutes and occasionally rate-limit. This
          page refreshes automatically — keep it open while the five units are
          generated.
        </p>
      ) : null}
    </Card>
  );
}
