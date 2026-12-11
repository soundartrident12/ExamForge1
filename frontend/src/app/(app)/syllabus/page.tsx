"use client";

import {
  AlertTriangle,
  BookOpen,
  Download,
  FileText,
  Loader2,
  Trash2,
  UploadCloud,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { deleteSyllabus, downloadSyllabusFile, getDocuments } from "@/lib/api";
import type { DocumentResponse } from "@/lib/types";

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function SyllabusContent() {
  const { pushToast } = useToast();
  const [documents, setDocuments] = useState<DocumentResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rows = await getDocuments(100);
        if (!cancelled) setDocuments(rows);
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load syllabus uploads.",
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

  async function handleDownload(document: DocumentResponse) {
    setBusyId(`${document.document_id}:download`);
    try {
      await downloadSyllabusFile(document.document_id);
    } catch (downloadError) {
      pushToast(
        downloadError instanceof Error ? downloadError.message : "Download failed.",
        "error",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(document: DocumentResponse) {
    if (
      !window.confirm(
        `Delete “${document.original_filename}”? Papers generated from it remain in My Question Papers, but the file will no longer be download-editable here.`,
      )
    ) {
      return;
    }
    setBusyId(`${document.document_id}:delete`);
    try {
      await deleteSyllabus(document.document_id);
      setDocuments((current) =>
        current.filter((item) => item.document_id !== document.document_id),
      );
      pushToast("Syllabus file deleted.", "success");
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
      title="Syllabus library"
      description="Every syllabus PDF you upload is stored privately for your teacher account. Download or remove your own uploads here."
      actions={
        <Button asChild>
          <Link href="/dashboard/create">
            <UploadCloud />
            Upload syllabus
          </Link>
        </Button>
      }
    >
      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      ) : loading ? (
        <div className="grid gap-3 md:grid-cols-2">
          {[1, 2, 3, 4].map((item) => (
            <Card key={item} className="min-w-0 p-4">
              <div className="flex items-start gap-3">
                <Skeleton className="size-10 rounded-lg" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-1/2" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : documents.length === 0 ? (
        <Card className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <span className="grid size-12 place-items-center rounded-full bg-muted text-muted-foreground">
            <BookOpen className="size-6" />
          </span>
          <p className="mt-4 text-base font-semibold text-foreground">
            No syllabus uploads yet
          </p>
          <p className="mt-1 max-w-sm text-sm leading-6 text-muted-foreground">
            Upload a Units 1–5 PDF from the create page to begin generating papers.
          </p>
          <Button asChild className="mt-5">
            <Link href="/dashboard/create">
              <UploadCloud />
              Upload a syllabus
            </Link>
          </Button>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {documents.map((document) => (
            <Card key={document.document_id} className="min-w-0 transition hover:border-foreground/20">
              <CardHeader className="flex-row items-start gap-3 space-y-0">
                <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                  <FileText className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <CardTitle className="truncate text-sm">
                    {document.subject_name || document.original_filename}
                  </CardTitle>
                  <p className="mt-1 truncate text-xs text-muted-foreground">
                    {document.original_filename}
                  </p>
                </div>
                <Badge variant="muted" className="shrink-0">
                  {document.page_count} pages
                </Badge>
              </CardHeader>
              <CardContent className="pt-0">
                <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <div>
                    <dt className="sr-only">Units</dt>
                    <dd>{document.units.length} units detected</dd>
                  </div>
                  <div>
                    <dt className="sr-only">Segmentation</dt>
                    <dd>{document.segmentation_method}</dd>
                  </div>
                  <div>
                    <dt className="sr-only">Uploaded</dt>
                    <dd>{formatDate(document.created_at)}</dd>
                  </div>
                </dl>
                <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleDownload(document)}
                    disabled={Boolean(busyId)}
                  >
                    {busyId === `${document.document_id}:download` ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <Download />
                    )}
                    Download PDF
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleDelete(document)}
                    disabled={Boolean(busyId)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    {busyId === `${document.document_id}:delete` ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      <Trash2 />
                    )}
                    Delete
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </DashboardShell>
  );
}

export default function SyllabusPage() {
  return (
    <RequireAuth>
      <SyllabusContent />
    </RequireAuth>
  );
}
