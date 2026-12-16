"use client";

import { Brain, Loader2, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { MindMapCanvas } from "@/components/MindMapCanvas";
import { RequireAuth } from "@/components/RequireAuth";
import { SyllabusTopicSelector } from "@/components/SyllabusTopicSelector";
import { useToast } from "@/components/ToastProvider";
import {
  StudyEmpty,
  StudyError,
  StudyField,
  StudyLoading,
  emptyScope,
  studyButtonClass,
  studyInputClass,
  useStudyDocumentsContext,
} from "@/components/StudyUi";
import { useStudySelection } from "@/context/StudySelectionContext";
import {
  deleteMindMap,
  downloadMindMapFile,
  generateMindMap,
  getMindMaps,
  updateMindMap,
} from "@/lib/api";
import type { MindMap, MindMapNode, MindMapType, MindMapDetailLevel, DocumentResponse } from "@/lib/types";

export default function MindMapsPage() {
  const { documents } = useStudyDocumentsContext();
  const { scope, documentId, setDocument, setScope, loading: scopeLoading } = useStudySelection();
  const { pushToast } = useToast();
  const [maps, setMaps] = useState<MindMap[]>([]);
  const [mapsLoading, setMapsLoading] = useState(true);
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [selected, setSelected] = useState<MindMap | null>(null);
  const [title, setTitle] = useState("");
  const [mapType, setMapType] = useState<MindMapType>("Hierarchical");
  const [detailLevel, setDetailLevel] = useState<MindMapDetailLevel>("Intermediate");
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const activeDocumentId = documentId || documents[0]?.document_id || "";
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
        map_type: mapType,
        detail_level: detailLevel,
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
    if (!window.confirm(`Delete "${selected.title}"? This cannot be undone.`)) return;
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

  async function handleRegenerate() {
    if (!selected || !activeDocumentId) return;
    setRegenerating(true);
    try {
      const regenerated = await generateMindMap({
        document_id: activeDocumentId,
        title: selected.title,
        scope,
        map_type: mapType,
        detail_level: detailLevel,
      });
      setMaps((current) => current.map((item) => (item.id === selected.id ? regenerated : item)));
      setSelected(regenerated);
      pushToast("Mind map regenerated with AI.", "success");
    } catch (regenError) {
      pushToast(
        regenError instanceof Error ? regenError.message : "Could not regenerate the mind map.",
        "error",
      );
    } finally {
      setRegenerating(false);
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
                <SyllabusTopicSelector
                  documents={documents}
                  value={scope}
                  onChange={setScope}
                  documentId={documentId || undefined}
                  onDocumentChange={setDocument}
                  label="Syllabus"
                  showScopeSelector={true}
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
                <StudyField label="Map type">
                  <select
                    className={studyInputClass}
                    value={mapType}
                    onChange={(event) => setMapType(event.target.value as MindMapType)}
                  >
                    <option value="Hierarchical">Hierarchical</option>
                    <option value="Radial">Radial</option>
                    <option value="Tree">Tree</option>
                  </select>
                </StudyField>
                <StudyField label="Detail level">
                  <select
                    className={studyInputClass}
                    value={detailLevel}
                    onChange={(event) => setDetailLevel(event.target.value as MindMapDetailLevel)}
                  >
                    <option value="Basic">Basic</option>
                    <option value="Intermediate">Intermediate</option>
                    <option value="Advanced">Advanced</option>
                  </select>
                </StudyField>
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
                onRegenerate={handleRegenerate}
                regenerating={regenerating}
              />
            </section>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
              Select a saved map to edit it. Unsaved node changes stay local until you
              press &quot;Save changes&quot;.
            </div>
          )}
        </div>
      </DashboardShell>
    </RequireAuth>
  );
}