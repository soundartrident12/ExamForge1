"use client";

import {
  AlertCircle,
  CheckCircle2,
  Circle,
  Loader2,
  Sparkles,
} from "lucide-react";
import type { PaperDetail, UnitStatus } from "@/lib/types";

const statusConfig: Record<
  UnitStatus,
  { label: string; icon: typeof Circle; className: string }
> = {
  pending: { label: "Waiting", icon: Circle, className: "text-stone-400" },
  generating: { label: "Generating", icon: Loader2, className: "text-ember" },
  done: { label: "Complete", icon: CheckCircle2, className: "text-emerald-600" },
  failed: { label: "Failed", icon: AlertCircle, className: "text-rose-600" },
};

export function GenerationProgress({ paper }: { paper: PaperDetail }) {
  const progress = paper.progress;
  const isFailed = paper.status === "failed";
  const totalUnits = progress.units.length;
  const doneUnits = progress.units.filter((unit) => unit.status === "done").length;
  const failedUnits = progress.units.filter((unit) => unit.status === "failed").length;

  return (
    <div className="paper-sheet mx-auto w-full max-w-3xl rounded-2xl p-6 sm:p-8">
      <div className="flex items-start gap-4">
        <span
          className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${
            isFailed
              ? "bg-rose-100 text-rose-700"
              : "bg-orange-100 text-ember"
          }`}
        >
          {isFailed ? (
            <AlertCircle className="h-6 w-6" />
          ) : (
            <Sparkles className="h-6 w-6" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-stone-500">
            {isFailed ? "Generation stopped" : "Building your paper"}
          </p>
          <h1 className="mt-1 font-serif text-2xl font-bold tracking-tight text-stone-900">
            {isFailed ? "Something needs attention" : progress.message || "Preparing examination content"}
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            {paper.subject_name}
            {paper.course_code ? ` · ${paper.course_code}` : ""}
          </p>
        </div>
        <span className="font-serif text-2xl font-bold text-stone-900">
          {progress.percent}%
        </span>
      </div>

      <div className="mt-6 h-2.5 overflow-hidden rounded-full bg-stone-200">
        <div
          className={`h-full rounded-full transition-all duration-700 ${
            isFailed ? "bg-rose-500" : "bg-ember"
          }`}
          style={{ width: `${Math.max(progress.percent, 3)}%` }}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-stone-500">
        <span>
          <strong className="font-semibold text-stone-800">{doneUnits}</strong>
          {totalUnits ? ` of ${totalUnits}` : ""} unit{totalUnits === 1 ? "" : "s"} complete
        </span>
        {failedUnits > 0 ? (
          <span className="font-medium text-rose-600">
            {failedUnits} unit{failedUnits === 1 ? "" : "s"} failed
          </span>
        ) : null}
      </div>

      {isFailed && paper.error_message ? (
        <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-900">
          {paper.error_message}
          {failedUnits > 0 ? (
            <span className="mt-1 block text-xs text-rose-700">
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
              className={`flex items-center gap-3 rounded-xl border px-4 py-3 ${
                unit.status === "generating"
                  ? "border-orange-200 bg-orange-50/70"
                  : unit.status === "failed"
                    ? "border-rose-200 bg-rose-50/60"
                    : "border-stone-200 bg-white/60"
              }`}
            >
              <span className="grid h-8 w-8 place-items-center rounded-lg border border-stone-200 bg-white font-serif text-sm font-bold text-stone-700">
                {unit.unit}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-stone-800">
                  Unit {unit.unit}
                  {unit.title ? ` · ${unit.title}` : ""}
                </p>
                <p className="text-[11px] text-stone-500">
                  3 MCQs · 1 short answer · 1 either/or pair
                </p>
                {unit.status === "failed" && unit.error ? (
                  <p className="mt-1 text-[11px] leading-4 text-rose-700" title={unit.error}>
                    {unit.error}
                  </p>
                ) : null}
              </div>
              <span className={`flex items-center gap-1.5 text-xs font-medium ${config.className}`}>
                <Icon
                  className={`h-4 w-4 ${
                    unit.status === "generating" ? "animate-spin" : ""
                  }`}
                />
                {config.label}
              </span>
            </div>
          );
        })}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-4 text-xs text-stone-500">
        <span>
          Stage: <strong className="font-semibold text-stone-700">{progress.stage}</strong>
        </span>
        <span>
          {paper.model_name ? `Model: ${paper.model_name}` : "Queued"}
        </span>
      </div>

      {!isFailed ? (
        <p className="mt-5 rounded-lg bg-stone-50 px-3 py-2.5 text-xs leading-5 text-stone-500">
          Free AI models can take a few minutes and occasionally rate-limit. This
          page refreshes automatically — keep it open while the five units are
          generated.
        </p>
      ) : null}
    </div>
  );
}
