"use client";

import { Brain, Loader2, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SavedStudySource } from "@/components/study-selection/SavedStudySource";
import { StudySelectionBar } from "@/components/study-selection/StudySelectionBar";
import { DashboardShell } from "@/components/DashboardShell";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { MindMapViewer } from "@/components/mind-map/MindMapViewer";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import {
  StudyEmpty,
  StudyError,
  StudyField,
  StudyLoading,
  studyButtonClass,
  studyInputClass,
  useStudyDocumentsContext,
} from "@/components/StudyUi";
import { useStudySelection } from "@/context/StudySelectionContext";
import {
  deleteMindMap,
  generateMindMap,
  getMindMaps,
} from "@/lib/api";
import type { MindMap, DocumentResponse } from "@/lib/types";

export default function MindMapsPage() {
  const { documents } = useStudyDocumentsContext();
  const { scope, documentId, valid } = useStudySelection();
  const { pushToast } = useToast();
  const [maps, setMaps] = useState<MindMap[]>([]);
  const [mapsLoading, setMapsLoading] = useState(true);
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<MindMap | null>(null);
  const [title, setTitle] = useState("");
  const [generating, setGenerating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MindMap | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deletingRef = useRef(false);

  const activeDocumentId = documentId || "";
  const selectedDocument =
    documents.find((item: DocumentResponse) => item.document_id === activeDocumentId) ?? null;
  const defaultTitle = selectedDocument
    ? `${selectedDocument.subject_name || "Syllabus"} mind map`
    : "";

  useEffect(() => {
    let cancelled = false;
    void getMindMaps(100)
      .then((rows) => {
        if (cancelled) return;
        setMaps(rows);
        const deepLink =
          typeof window === "undefined"
            ? null
            : new URLSearchParams(window.location.search).get("map");
        if (deepLink) {
          const found = rows.find((item) => item.id === deepLink);
          if (found) setSelected(found);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setMapsError(loadError instanceof Error ? loadError.message : "Could not load mind maps.");
        }
      })
      .finally(() => {
        if (!cancelled) setMapsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    if (generating) return;
    if (!activeDocumentId || !valid) {
      pushToast("Select study material first.", "error");
      return;
    }
    setGenerating(true);
    try {
      const created = await generateMindMap({
        document_id: activeDocumentId,
        title: title.trim() || defaultTitle || "Mind map",
        scope,
      });
      setMaps((current) => [created, ...current.filter((m) => m.id !== created.id)]);
      setSelected(created);
      pushToast("Mind map generated and saved.", "success");
    } catch (generateError) {
      pushToast(
        generateError instanceof Error ? generateError.message : "Could not generate the mind map.",
        "error",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    const target = deleteTarget;
    try {
      await deleteMindMap(target.id);
      const deletedIndex = maps.findIndex((item) => item.id === target.id);
      const nextMaps = maps.filter((item) => item.id !== target.id);
      setMaps(nextMaps);
      if (selected?.id === target.id) {
        const nextSelected = nextMaps[deletedIndex] ?? nextMaps[deletedIndex - 1] ?? null;
        setSelected(nextSelected);
      }
      setDeleteTarget(null);
      pushToast("Mind map deleted successfully.", "success");
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete the map.");
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  return (
    <RequireAuth>
      <DashboardShell
        title="Interactive Mind Maps"
        description="Generate a mind map from your syllabus, view it in fullscreen, and download as PNG or PDF."
      >
        <StudySelectionBar />
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-foreground">
                <Brain className="h-4 w-4" />
              </span>
              <div>
                <h2 className="type-card-title text-foreground">Build a mind map</h2>
                <p className="text-xs text-muted-foreground">
                  Select a syllabus scope and generate a structured left-to-right concept map.
                </p>
              </div>
            </div>
            {documents.length === 0 ? (
              <div className="mt-4 rounded-lg border border-dashed border-border bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
                No syllabus uploaded yet.{" "}
                <a href="/dashboard/create" className="font-semibold text-foreground underline">
                  Upload one in the Exam workspace
                </a>{" "}
                — STUDY reuses the same extracted units.
              </div>
            ) : (
              <form onSubmit={handleGenerate} className="mt-4 grid gap-3 lg:grid-cols-2">
                <StudyField label="Map title">
                  <input
                    className={studyInputClass}
                    value={title}
                    placeholder={defaultTitle || "Mind map title"}
                    onChange={(event) => setTitle(event.target.value)}
                    maxLength={160}
                  />
                </StudyField>
                <div className="lg:col-span-2 flex flex-wrap items-center gap-3">
                  <button type="submit" className={studyButtonClass} disabled={!valid || generating}>
                    {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    {generating ? "Generating mind map…" : "Generate interactive map"}
                  </button>
                  {generating && (
                    <p className="text-xs text-muted-foreground" aria-live="polite">
                      Analyzing syllabus topics and building a structured map. This can take up to a minute.
                    </p>
                  )}
                </div>
              </form>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="type-card-title text-foreground">Saved maps</h2>
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                {maps.length}
              </span>
            </div>
            {mapsError ? (
              <div className="mt-3">
                <StudyError message={mapsError} />
              </div>
            ) : mapsLoading ? (
              <StudyLoading label="Loading saved maps…" />
            ) : maps.length === 0 ? (
              <div className="mt-3">
                <StudyEmpty
                  title="No mind maps yet"
                  description="Generate a map above. Your mind maps are saved to your teacher account."
                />
              </div>
            ) : (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {maps.map((item) => (
                  <div
                    key={item.id}
                    className={`relative min-w-[200px] max-w-[250px] shrink-0 rounded-lg border transition ${
                      selected?.id === item.id
                        ? "border-foreground bg-muted"
                        : "border-border bg-muted/40 hover:border-foreground/25"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelected(item)}
                      className="w-full p-3 pr-10 text-left"
                    >
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {item.title}
                      </span>
                      <span className="mt-1 block text-[11px] text-muted-foreground">
                        {item.nodes.length} nodes
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setDeleteError(null);
                        setDeleteTarget(item);
                      }}
                      aria-label={`Delete ${item.title}`}
                      title="Delete"
                      className="absolute right-1.5 top-1.5 inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[#64748B] transition-colors hover:bg-[#FEF2F2] hover:text-[#DC2626] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]/40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {selected ? (
            <section className="rounded-lg border border-border bg-card p-4 sm:p-5">
              <SavedStudySource documentId={selected.document_id} units={selected.nodes.flatMap((item) => item.unit_number == null ? [] : [item.unit_number])} />
              <MindMapViewer
                key={`${selected.id}:${selected.updated_at}`}
                map={selected}
                onDelete={() => {
                  setDeleteError(null);
                  setDeleteTarget(selected);
                }}
              />
            </section>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
              Select a saved map to view it.
            </div>
          )}
        </div>
        <DeleteConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Mind Map?"
          itemName={deleteTarget?.title ?? ""}
          deleting={deleting}
          error={deleteError}
          onCancel={() => {
            if (!deleting) {
              setDeleteTarget(null);
              setDeleteError(null);
            }
          }}
          onConfirm={() => void confirmDelete()}
        />
      </DashboardShell>
    </RequireAuth>
  );
}