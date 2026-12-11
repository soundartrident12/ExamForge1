"use client";

import {
  AlertTriangle,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Search,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  deletePaper,
  downloadPaperFile,
  duplicatePaper,
  getPapers,
  type PaperDownloadKind,
} from "@/lib/api";
import type { PaperStatus, PaperSummary } from "@/lib/types";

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

const DOWNLOADS: { kind: PaperDownloadKind; label: string }[] = [
  { kind: "question-pdf", label: "Question paper · PDF" },
  { kind: "question-docx", label: "Question paper · Word" },
  { kind: "answer-pdf", label: "Answer key · PDF" },
  { kind: "answer-docx", label: "Answer key · Word" },
];

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function StatusBadge({ status }: { status: PaperStatus }) {
  return (
    <Badge variant={statusVariants[status]}>
      {status === "processing" ? <Loader2 className="size-3 animate-spin" /> : null}
      {statusLabels[status]}
    </Badge>
  );
}

function DownloadMenu({
  paper,
  busyId,
  onDownload,
}: {
  paper: PaperSummary;
  busyId: string | null;
  onDownload: (paperId: string, kind: PaperDownloadKind) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={Boolean(busyId)}
          className="gap-1.5"
        >
          {busyId?.startsWith(`${paper.id}:question`) ||
          busyId?.startsWith(`${paper.id}:answer`) ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Download className="size-3.5" />
          )}
          Download
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Available formats</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {DOWNLOADS.map((item) => (
          <DropdownMenuItem
            key={item.kind}
            onSelect={() => onDownload(paper.id, item.kind)}
          >
            <Download />
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PaperActions({
  paper,
  busyId,
  onDuplicate,
  onDelete,
  onDownload,
}: {
  paper: PaperSummary;
  busyId: string | null;
  onDuplicate: (paperId: string) => void;
  onDelete: (paper: PaperSummary) => void;
  onDownload: (paperId: string, kind: PaperDownloadKind) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button asChild variant="ghost" size="sm">
        <Link href={`/papers/${paper.id}`}>
          <ExternalLink className="size-3.5" />
          Open
        </Link>
      </Button>
      {paper.status === "ready" ? (
        <DownloadMenu paper={paper} busyId={busyId} onDownload={onDownload} />
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onDuplicate(paper.id)}
        disabled={Boolean(busyId)}
        aria-label={`Duplicate ${paper.subject_name}`}
      >
        {busyId === `${paper.id}:duplicate` ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <Copy className="size-3.5" />
        )}
        <span className="hidden xl:inline">Duplicate</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={() => onDelete(paper)}
        disabled={Boolean(busyId)}
        className="text-muted-foreground hover:text-destructive"
        aria-label={`Delete ${paper.subject_name}`}
      >
        {busyId === `${paper.id}:delete` ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <Trash2 className="size-3.5" />
        )}
      </Button>
    </div>
  );
}

function PapersContent() {
  const router = useRouter();
  const { pushToast } = useToast();
  const [papers, setPapers] = useState<PaperSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    async (search = query, state = status) => {
      setLoading(true);
      setError(null);
      try {
        setPapers(await getPapers(100, { q: search, status: state }));
      } catch (loadError) {
        setError(
          loadError instanceof Error ? loadError.message : "Could not load papers.",
        );
      } finally {
        setLoading(false);
      }
    },
    [query, status],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rows = await getPapers(100, { q: "", status: "" });
        if (!cancelled) setPapers(rows);
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error ? loadError.message : "Could not load papers.",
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

  async function handleDownload(paperId: string, kind: PaperDownloadKind) {
    if (busyId) return;
    setBusyId(`${paperId}:${kind}`);
    try {
      await downloadPaperFile(paperId, kind);
    } catch (downloadError) {
      pushToast(
        downloadError instanceof Error ? downloadError.message : "Download failed.",
        "error",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDuplicate(paperId: string) {
    if (busyId) return;
    setBusyId(`${paperId}:duplicate`);
    try {
      const copy = await duplicatePaper(paperId);
      pushToast("Duplicate queued for generation.", "success");
      router.push(`/papers/${copy.paper_id}`);
    } catch (duplicateError) {
      pushToast(
        duplicateError instanceof Error ? duplicateError.message : "Could not duplicate.",
        "error",
      );
      setBusyId(null);
    }
  }

  async function handleDelete(paper: PaperSummary) {
    if (!window.confirm(`Delete “${paper.subject_name}”? This cannot be undone.`)) {
      return;
    }
    setBusyId(`${paper.id}:delete`);
    try {
      await deletePaper(paper.id);
      setPapers((current) => current.filter((item) => item.id !== paper.id));
      pushToast("Question paper deleted.", "success");
    } catch (deleteError) {
      pushToast(
        deleteError instanceof Error ? deleteError.message : "Could not delete.",
        "error",
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <DashboardShell
      title="Question Papers"
      description="Search, download, duplicate or remove papers generated by your teacher account."
      actions={
        <Button asChild>
          <Link href="/dashboard/create">
            <FileText />
            New paper
          </Link>
        </Button>
      }
    >
      <Card className="p-3">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void load();
          }}
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          <label className="min-w-0 flex-1 text-xs font-medium text-muted-foreground">
            Search
            <div className="relative mt-1.5">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Subject, course code or exam title"
                className="pl-9"
              />
            </div>
          </label>
          <label className="text-xs font-medium text-muted-foreground sm:w-40">
            Status
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="mt-1.5 h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/20"
            >
              <option value="">All statuses</option>
              <option value="queued">Queued</option>
              <option value="processing">Generating</option>
              <option value="ready">Ready</option>
              <option value="failed">Failed</option>
            </select>
          </label>
          <Button type="submit" variant="secondary" className="sm:w-auto">
            Apply filters
          </Button>
        </form>
      </Card>

      <div className="mt-4">
        {error ? (
          <Card className="flex items-start gap-2 border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            {error}
          </Card>
        ) : loading ? (
          <Card className="flex items-center justify-center py-16">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </Card>
        ) : papers.length === 0 ? (
          <Card className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
              <FileText className="size-5" />
            </span>
            <p className="mt-3 text-sm font-medium text-foreground">
              No question papers found
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Create your first paper, or clear the search filters.
            </p>
            <Button asChild className="mt-4">
              <Link href="/dashboard/create">
                <FileText />
                Create a paper
              </Link>
            </Button>
          </Card>
        ) : (
          <>
            <Card className="hidden overflow-hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Paper</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Marks</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead className="pr-5 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {papers.map((paper) => (
                    <TableRow key={paper.id}>
                      <TableCell className="max-w-[320px] pl-5">
                        <p className="truncate font-medium text-foreground">
                          {paper.subject_name}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {paper.course_code ? `${paper.course_code} · ` : ""}
                          {paper.exam_title}
                        </p>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={paper.status} />
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {paper.max_marks || "—"}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                        {formatDate(paper.created_at)}
                      </TableCell>
                      <TableCell className="pr-5">
                        <div className="flex justify-end">
                          <PaperActions
                            paper={paper}
                            busyId={busyId}
                            onDuplicate={handleDuplicate}
                            onDelete={handleDelete}
                            onDownload={handleDownload}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Card>

            <div className="space-y-2 md:hidden">
              {papers.map((paper) => (
                <Card key={paper.id} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <StatusBadge status={paper.status} />
                      <h2 className="mt-2 truncate text-sm font-medium text-foreground">
                        {paper.subject_name}
                      </h2>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {paper.course_code ? `${paper.course_code} · ` : ""}
                        {paper.exam_title}
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {paper.max_marks ? `${paper.max_marks} marks · ` : ""}
                        {formatDate(paper.created_at)}
                      </p>
                    </div>
                  </div>
                  {paper.status !== "ready" && paper.progress.message ? (
                    <p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
                      {paper.progress.message}
                    </p>
                  ) : null}
                  <div className="mt-3 border-t border-border pt-3">
                    <PaperActions
                      paper={paper}
                      busyId={busyId}
                      onDuplicate={handleDuplicate}
                      onDelete={handleDelete}
                      onDownload={handleDownload}
                    />
                  </div>
                </Card>
              ))}
            </div>
          </>
        )}
      </div>
    </DashboardShell>
  );
}

export default function PapersPage() {
  return (
    <RequireAuth>
      <PapersContent />
    </RequireAuth>
  );
}
