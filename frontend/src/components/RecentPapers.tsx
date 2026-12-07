"use client";

import { ArrowUpRight, FileClock, Loader2, Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { getPapers } from "@/lib/api";
import type { PaperSummary, PaperStatus } from "@/lib/types";

const statusStyles: Record<PaperStatus, string> = {
  queued: "bg-stone-100 text-stone-700 ring-stone-200",
  processing: "bg-amber-100 text-amber-800 ring-amber-200",
  ready: "bg-emerald-100 text-emerald-800 ring-emerald-200",
  failed: "bg-rose-100 text-rose-800 ring-rose-200",
};

const statusLabels: Record<PaperStatus, string> = {
  queued: "Queued",
  processing: "Generating",
  ready: "Ready",
  failed: "Failed",
};

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function RecentPapers() {
  const [papers, setPapers] = useState<PaperSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await getPapers();
      setPapers(result);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Could not load recent papers.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await getPapers();
        if (!cancelled) setPapers(result);
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load recent papers.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="mx-auto w-full max-w-7xl px-4 pb-16 sm:px-6 lg:px-8">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-ember">
            Your workspace
          </p>
          <h2 className="mt-1 font-serif text-2xl font-bold tracking-tight text-stone-900">
            Recent papers
          </h2>
        </div>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void load();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white/70 px-3 py-2 text-xs font-semibold text-stone-700 transition hover:bg-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3].map((item) => (
            <div key={item} className="rounded-xl border border-stone-200 bg-white/60 p-5">
              <div className="skeleton h-4 w-24 rounded" />
              <div className="skeleton mt-3 h-6 w-3/4 rounded" />
              <div className="skeleton mt-3 h-3 w-1/2 rounded" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl border border-stone-200 bg-white/70 p-6 text-sm text-stone-600">
          {error}
        </div>
      ) : papers.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-stone-300 bg-white/50 px-6 py-12 text-center">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-stone-100 text-stone-500">
            <FileClock className="h-5 w-5" />
          </span>
          <p className="mt-3 text-sm font-semibold text-stone-800">No papers yet</p>
          <p className="mt-1 max-w-sm text-xs leading-5 text-stone-500">
            Upload a Units 1–5 syllabus above and your generated papers will appear here.
          </p>
          <a
            href="#upload"
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-ember hover:underline"
          >
            <Plus className="h-3.5 w-3.5" /> Create the first paper
          </a>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {papers.map((paper) => (
            <Link
              key={paper.id}
              href={`/papers/${paper.id}`}
              className="group rounded-xl border border-stone-200 bg-white/70 p-5 transition hover:-translate-y-0.5 hover:border-stone-300 hover:bg-white hover:shadow-lg hover:shadow-stone-900/5"
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${statusStyles[paper.status]}`}
                >
                  {paper.status === "processing" ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : null}
                  {statusLabels[paper.status]}
                </span>
                <ArrowUpRight className="h-4 w-4 text-stone-400 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ember" />
              </div>
              <h3 className="mt-3 line-clamp-2 font-serif text-lg font-bold leading-snug text-stone-900">
                {paper.subject_name}
              </h3>
              <p className="mt-1 text-xs text-stone-500">
                {paper.course_code ? `${paper.course_code} · ` : ""}
                {paper.exam_title}
              </p>
              <div className="mt-4 flex items-center justify-between border-t border-stone-100 pt-3 text-[11px] text-stone-500">
                <span>{formatDate(paper.created_at)}</span>
                <span>{paper.progress.percent}% complete</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
