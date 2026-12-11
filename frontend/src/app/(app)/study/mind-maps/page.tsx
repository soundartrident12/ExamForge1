"use client";

import { Brain, Loader2, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { MindMapCanvas } from "@/components/MindMapCanvas";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import {
  StudyDocumentSelect,
  StudyEmpty,
  StudyError,
  StudyField,
  StudyLoading,
  UnitScopePicker,
  emptyScope,
  studyButtonClass,
  studyInputClass,
  useStudyDocuments,
} from "@/components/StudyUi";
import {
  deleteMindMap,
  downloadMindMapFile,
  generateMindMap,
  getMindMaps,
  updateMindMap,
} from "@/lib/api";
import type { MindMap, MindMapNode } from "@/lib/types";

export default function MindMapsPage() {
  const { documents, loading: documentsLoading, error: documentsError } =
    useStudyDocuments();
  const { pushToast } = useToast();
  const [maps, setMaps] = useState<MindMap[]>([]);
  const [mapsLoading, setMapsLoading] = useState(true);
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<MindMap | null>(null);
  const [documentId, setDocumentId] = useState("");
  const [title, setTitle] = useState("");
  const [scope, setScope] = useState(emptyScope());
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);

  const activeDocumentId = documentId || documents[0]?.document_id || "";
  const selectedDocument =
    documents.find((item) => item.document_id === activeDocumentId) ?? null;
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
          setMapsError(
            loadError instanceof Error ? loadError.message : "Could not load mind maps.",
          );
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
    if (!activeDocumentId) {
      pushToast("Choose a syllabus first.", "error");
      return;
    }
    setGenerating(true);
    try {
      const created = await generateMindMap({
        document_id: activeDocumentId,
        title: title.trim() || defaultTitle || "Mind map",
        scope,
      });
      setMaps((current) => [created, ...current]);
      setSelected(created);
      pushToast("Interactive mind map generated and saved.", "success");
    } catch (generateError) {
      pushToast(
        generateError instanceof Error
          ? generateError.message
          : "Could not generate the mind map.",
        "error",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function handleSave(input: { title: string; nodes: MindMapNode[] }) {
    if (!selected) return;
    if (!input.nodes.length) {
      pushToast("Keep at least one node in the map.", "error");
      return;
    }
    setSaving(true);
    try {
      const updated = await updateMindMap(selected.id, input);
      setSelected(updated);
      setMaps((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      pushToast("Mind map saved.", "success");
    } catch (saveError) {
      pushToast(
        saveError instanceof Error ? saveError.message : "Could not save the mind map.",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleExport() {
    if (!selected) return;
    try {
      await downloadMindMapFile(selected.id);
      pushToast("Mind map JSON exported.", "success");
    } catch (exportError) {
      pushToast(
        exportError instanceof Error ? exportError.message : "Could not export the map.",
        "error",
      );
    }
  }

  async function handleDelete() {
    if (!selected) return;
    if (!window.confirm(`Delete “${selected.title}”? This cannot be undone.`)) return;
    try {
      await deleteMindMap(selected.id);
      setMaps((current) => current.filter((item) => item.id !== selected.id));
      setSelected(null);
      pushToast("Mind map deleted.", "success");
    } catch (deleteError) {
      pushToast(
        deleteError instanceof Error ? deleteError.message : "Could not delete the map.",
        "error",
      );
    }
  }

  return (
    <RequireAuth>
      <DashboardShell
        title="Interactive Mind Maps"
        description="Generate an editable map of your syllabus, drag branches into place, add your own ideas and save the result for later."
      >
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-foreground">
                <Brain className="h-4 w-4" />
              </span>
              <div>
                <h2 className="type-card-title text-foreground">Build a mind map</h2>
                <p className="text-xs text-muted-foreground">
                  Units become root branches, topics connect to units, and subtopics
                  become leaves.
                </p>
              </div>
            </div>
            {documentsError ? (
              <div className="mt-4">
                <StudyError message={documentsError} />
              </div>
            ) : documentsLoading ? (
              <StudyLoading label="Loading syllabus structure…" />
            ) : (
              <form onSubmit={handleGenerate} className="mt-4 grid gap-3 lg:grid-cols-2">
                <StudyDocumentSelect
                  documents={documents}
                  value={activeDocumentId}
                  onChange={(id) => {
                    setDocumentId(id);
                    setScope(emptyScope());
                  }}
                />
                <StudyField label="Map title">
                  <input
                    className={studyInputClass}
                    value={title}
                    placeholder={defaultTitle || "Mind map title"}
                    onChange={(event) => setTitle(event.target.value)}
                    maxLength={160}
                  />
                </StudyField>
                <div className="lg:col-span-2">
                  <UnitScopePicker
                    document={selectedDocument}
                    value={scope}
                    onChange={setScope}
                  />
                </div>
                <div className="lg:col-span-2">
                  <button type="submit" className={studyButtonClass} disabled={generating}>
                    {generating ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {generating ? "Building the map…" : "Generate interactive map"}
                  </button>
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
                  description="Generate a map above. Your edits and node positions are saved to your teacher account."
                />
              </div>
            ) : (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {maps.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelected(item)}
                    className={`min-w-[190px] rounded-lg border p-3 text-left transition ${
                      selected?.id === item.id
                        ? "border-foreground bg-muted"
                        : "border-border bg-muted/40 hover:border-foreground/25"
                    }`}
                  >
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {item.title}
                    </span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      {item.nodes.length} nodes
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {selected ? (
            <section className="rounded-lg border border-border bg-card p-4 sm:p-5">
              <MindMapCanvas
                key={selected.id}
                map={selected}
                saving={saving}
                onSave={handleSave}
                onExport={handleExport}
                onDelete={handleDelete}
              />
            </section>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
              Select a saved map to edit it. Unsaved node changes stay local until you
              press “Save changes”.
            </div>
          )}
        </div>
      </DashboardShell>
    </RequireAuth>
  );
}
