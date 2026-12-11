"use client";

import { ArrowUpRight, FileClock, Loader2, Plus, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getPapers } from "@/lib/api";
import type { PaperStatus, PaperSummary } from "@/lib/types";
import { cn } from "@/lib/utils";

const statusLabels: Record<PaperStatus, string> = {
  queued: "Queued",
  processing: "Generating",
  ready: "Ready",
  failed: "Failed",
};

const statusVariants: Record<PaperStatus, "default" | "muted" | "outline" | "destructive"> = {
  queued: "muted",
  processing: "outline",
  ready: "default",
  failed: "destructive",
};

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function RecentPapers({ embedded = false }: { embedded?: boolean }) {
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
    <section className={embedded ? "" : "mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6"}>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            Recent papers
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Your latest generated papers and their status.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setLoading(true);
            void load();
          }}
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((item) => (
            <Card key={item} className="p-4">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="mt-3 h-5 w-2/3" />
              <Skeleton className="mt-2 h-3 w-1/2" />
            </Card>
          ))}
        </div>
      ) : error ? (
        <Card className="p-5 text-sm text-muted-foreground">{error}</Card>
      ) : papers.length === 0 ? (
        <Card className="flex flex-col items-center justify-center px-6 py-12 text-center">
          <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
            <FileClock className="size-5" />
          </span>
          <p className="mt-3 text-sm font-medium text-foreground">No papers yet</p>
          <p className="mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
            Upload a Units 1–5 syllabus and your generated papers will appear here.
          </p>
          <Button asChild variant="outline" size="sm" className="mt-4">
            <Link href="/dashboard/create">
              <Plus />
              Create the first paper
            </Link>
          </Button>
        </Card>
      ) : (
        <div className="space-y-2">
          {papers.slice(0, 6).map((paper) => (
            <Link key={paper.id} href={`/papers/${paper.id}`} className="block">
              <Card className="group p-4 transition hover:border-foreground/25 hover:shadow-sm">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground transition group-hover:bg-foreground group-hover:text-background">
                    <FileClock className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={statusVariants[paper.status]}>
                        {paper.status === "processing" ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : null}
                        {statusLabels[paper.status]}
                      </Badge>
                      <span className="text-[11px] text-muted-foreground">
                        {formatDate(paper.created_at)}
                      </span>
                    </div>
                    <h3 className="mt-1.5 truncate text-sm font-medium text-foreground">
                      {paper.subject_name}
                    </h3>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {paper.course_code ? `${paper.course_code} · ` : ""}
                      {paper.exam_title}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="hidden text-xs text-muted-foreground sm:inline">
                      {paper.max_marks > 0 ? `${paper.max_marks} marks` : ""}
                    </span>
                    <ArrowUpRight className="size-4 text-muted-foreground transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground" />
                  </div>
                </div>
              </Card>
            </Link>
          ))}
          {papers.length > 6 ? (
            <Button asChild variant="ghost" size="sm" className="w-full">
              <Link href="/papers">
                View all {papers.length} papers
                <ArrowUpRight />
              </Link>
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}
