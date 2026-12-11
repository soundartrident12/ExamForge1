"use client";

import {
  Download,
  FileText,
  Loader2,
  NotebookPen,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import {
  StudyDocumentSelect,
  StudyEmpty,
  StudyError,
  StudyField,
  StudyLoading,
  formatStudyDateTime,
  studyButtonClass,
  studyInputClass,
  studySecondaryButtonClass,
  useStudyDocuments,
} from "@/components/StudyUi";
import {
  deleteNote,
  downloadNoteFile,
  generateNote,
  getNotes,
  updateNote,
} from "@/lib/api";
import type { NoteSection, StudyNote } from "@/lib/types";

export default function StudyNotesPage() {
  const { documents, loading: documentsLoading, error: documentsError } =
    useStudyDocuments();
  const { pushToast } = useToast();
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(true);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [selected, setSelected] = useState<StudyNote | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [sectionsDraft, setSectionsDraft] = useState<NoteSection[]>([]);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);

  const [documentId, setDocumentId] = useState("");
  const [unitNumber, setUnitNumber] = useState<number | null>(null);
  const [topicTitle, setTopicTitle] = useState("");
  const [noteTitle, setNoteTitle] = useState("");

  const activeDocumentId = documentId || documents[0]?.document_id || "";
  const selectedDocument =
    documents.find((item) => item.document_id === activeDocumentId) ?? null;
  const selectedUnit = useMemo(() => {
    const units = selectedDocument?.units ?? [];
    return units.find((unit) => unit.unit_number === unitNumber) ?? units[0] ?? null;
  }, [selectedDocument, unitNumber]);
  const activeUnitNumber = selectedUnit?.unit_number ?? 0;
  const activeTopicTitle =
    topicTitle && selectedUnit?.topics.some((topic) => topic.title === topicTitle)
      ? topicTitle
      : selectedUnit?.topics[0]?.title ?? "";

  useEffect(() => {
    let cancelled = false;
    void getNotes(100)
      .then((rows) => {
        if (cancelled) return;
        setNotes(rows);
        const deepLink =
          typeof window === "undefined"
            ? null
            : new URLSearchParams(window.location.search).get("note");
        if (deepLink) {
          const found = rows.find((item) => item.id === deepLink);
          if (found) selectNote(found);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setNotesError(
            loadError instanceof Error ? loadError.message : "Could not load study notes.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setNotesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function selectNote(note: StudyNote) {
    setSelected(note);
    setTitleDraft(note.title);
    setSectionsDraft(
      note.sections.map((section) => ({
        ...section,
        points: [...section.points],
      })),
    );
  }

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    if (!activeDocumentId) {
      pushToast("Choose a syllabus first.", "error");
      return;
    }
    setGenerating(true);
    try {
      const created = await generateNote({
        document_id: activeDocumentId,
        unit_number: activeUnitNumber,
        topic_title: activeTopicTitle || null,
        title: noteTitle.trim() || null,
      });
      setNotes((current) => [created, ...current]);
      selectNote(created);
      pushToast("Study note generated and saved.", "success");
    } catch (generateError) {
      pushToast(
        generateError instanceof Error
          ? generateError.message
          : "Could not generate the note.",
        "error",
      );
    } finally {
      setGenerating(false);
    }
  }

  function updateSection(index: number, patch: Partial<NoteSection>) {
    setSectionsDraft((current) =>
      current.map((section, sectionIndex) =>
        sectionIndex === index ? { ...section, ...patch } : section,
      ),
    );
  }

  async function handleSave() {
    if (!selected) return;
    const cleaned = sectionsDraft
      .map((section) => ({
        ...section,
        heading: section.heading.trim(),
        points: section.points.map((point) => point.trim()).filter(Boolean),
      }))
      .filter((section) => section.heading && section.points.length);
    if (!cleaned.length) {
      pushToast("Keep at least one section with a heading and one point.", "error");
      return;
    }
    setSaving(true);
    try {
      const updated = await updateNote(selected.id, {
        title: titleDraft.trim() || selected.title,
        sections: cleaned,
      });
      setSelected(updated);
      setNotes((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      selectNote(updated);
      pushToast("Study note saved.", "success");
    } catch (saveError) {
      pushToast(
        saveError instanceof Error ? saveError.message : "Could not save the note.",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDownload(format: "pdf" | "docx") {
    if (!selected) return;
    try {
      await downloadNoteFile(selected.id, format);
      pushToast(`Note ${format.toUpperCase()} downloaded.`, "success");
    } catch (downloadError) {
      pushToast(
        downloadError instanceof Error ? downloadError.message : "Could not download.",
        "error",
      );
    }
  }

  async function handleDelete() {
    if (!selected) return;
    if (!window.confirm(`Delete “${selected.title}”? This cannot be undone.`)) return;
    try {
      await deleteNote(selected.id);
      setNotes((current) => current.filter((item) => item.id !== selected.id));
      setSelected(null);
      pushToast("Study note deleted.", "success");
    } catch (deleteError) {
      pushToast(
        deleteError instanceof Error ? deleteError.message : "Could not delete the note.",
        "error",
      );
    }
  }

  return (
    <RequireAuth>
      <DashboardShell
        title="AI Study Notes"
        description="Generate structured notes from your extracted syllabus, then edit the headings and points. Source facts and generated guidance are labelled separately."
      >
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-foreground">
                <NotebookPen className="h-4 w-4" />
              </span>
              <div>
                <h2 className="type-card-title text-foreground">Generate a note</h2>
                <p className="text-xs text-muted-foreground">
                  Notes stay grounded in the selected unit and avoid inventing syllabus
                  facts.
                </p>
              </div>
            </div>
            {documentsError ? (
              <div className="mt-4">
                <StudyError message={documentsError} />
              </div>
            ) : documentsLoading ? (
              <StudyLoading label="Loading syllabus files…" />
            ) : (
              <form onSubmit={handleGenerate} className="mt-4 grid gap-3 lg:grid-cols-2">
                <StudyDocumentSelect
                  documents={documents}
                  value={activeDocumentId}
                  onChange={(id) => {
                    setDocumentId(id);
                    setUnitNumber(null);
                    setTopicTitle("");
                  }}
                />
                <StudyField label="Note title (optional)">
                  <input
                    className={studyInputClass}
                    value={noteTitle}
                    onChange={(event) => setNoteTitle(event.target.value)}
                    maxLength={200}
                    placeholder="Leave blank to use the topic name"
                  />
                </StudyField>
                <StudyField label="Unit">
                  <select
                    className={studyInputClass}
                    value={activeUnitNumber}
                    onChange={(event) => {
                      setUnitNumber(Number(event.target.value));
                      setTopicTitle("");
                    }}
                  >
                    {selectedDocument?.units.map((unit) => (
                      <option key={unit.unit_number} value={unit.unit_number}>
                        Unit {unit.unit_number} · {unit.title || "Untitled"}
                      </option>
                    ))}
                  </select>
                </StudyField>
                <StudyField label="Topic">
                  <select
                    className={studyInputClass}
                    value={activeTopicTitle}
                    onChange={(event) => setTopicTitle(event.target.value)}
                  >
                    {selectedUnit?.topics.length ? (
                      selectedUnit.topics.map((topic) => (
                        <option key={topic.title} value={topic.title}>
                          {topic.title}
                        </option>
                      ))
                    ) : (
                      <option value="">Whole unit</option>
                    )}
                  </select>
                </StudyField>
                <div className="lg:col-span-2">
                  <button type="submit" className={studyButtonClass} disabled={generating}>
                    {generating ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {generating ? "Writing study notes…" : "Generate and save note"}
                  </button>
                </div>
              </form>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="type-card-title text-foreground">Saved notes</h2>
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                {notes.length}
              </span>
            </div>
            {notesError ? (
              <div className="mt-3">
                <StudyError message={notesError} />
              </div>
            ) : notesLoading ? (
              <StudyLoading label="Loading saved notes…" />
            ) : notes.length === 0 ? (
              <div className="mt-3">
                <StudyEmpty
                  title="No study notes yet"
                  description="Generate a note above. You can rewrite every heading and point before saving."
                />
              </div>
            ) : (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {notes.map((note) => (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => selectNote(note)}
                    className={`min-w-[210px] rounded-lg border p-3 text-left transition ${
                      selected?.id === note.id
                        ? "border-foreground bg-muted"
                        : "border-border bg-muted/40 hover:border-foreground/25"
                    }`}
                  >
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {note.title}
                    </span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      Unit {note.unit_number} · {note.generation_source}
                    </span>
                    <span className="mt-1 block text-[11px] text-foreground">
                      {formatStudyDateTime(note.updated_at)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {selected ? (
            <section className="rounded-lg border border-border bg-card p-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-[250px] flex-1">
                  <StudyField label="Note title">
                    <input
                      className={studyInputClass}
                      value={titleDraft}
                      onChange={(event) => setTitleDraft(event.target.value)}
                      maxLength={200}
                    />
                  </StudyField>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Unit {selected.unit_number}
                    {selected.unit_title ? ` · ${selected.unit_title}` : ""}
                    {selected.topic_title ? ` · ${selected.topic_title}` : ""} ·{" "}
                    {selected.generation_source}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={studyButtonClass}
                    onClick={() => void handleSave()}
                    disabled={saving}
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    Save note
                  </button>
                  <button
                    type="button"
                    className={studySecondaryButtonClass}
                    onClick={() => void handleDownload("pdf")}
                  >
                    <Download className="h-4 w-4" /> PDF
                  </button>
                  <button
                    type="button"
                    className={studySecondaryButtonClass}
                    onClick={() => void handleDownload("docx")}
                  >
                    <FileText className="h-4 w-4" /> Word
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                    onClick={() => void handleDelete()}
                    aria-label="Delete note"
                    title="Delete note"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                {sectionsDraft.map((section, index) => (
                  <div
                    key={index}
                    className="rounded-lg border border-border bg-muted/40 p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        className="min-w-[180px] flex-1 rounded-md border border-input bg-background px-2.5 py-2 text-sm font-medium text-foreground outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                        value={section.heading}
                        maxLength={200}
                        onChange={(event) =>
                          updateSection(index, { heading: event.target.value })
                        }
                        aria-label="Section heading"
                      />
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.08em] ${
                          section.origin === "source"
                            ? "bg-foreground text-background"
                            : "border border-border bg-background text-muted-foreground"
                        }`}
                      >
                        {section.origin === "source" ? "Source" : "Generated"}
                      </span>
                      <button
                        type="button"
                        className="rounded-lg p-1.5 text-destructive hover:bg-destructive/10"
                        onClick={() =>
                          setSectionsDraft((current) =>
                            current.filter((_, sectionIndex) => sectionIndex !== index),
                          )
                        }
                        aria-label="Remove section"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <textarea
                      className="mt-2 w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs leading-6 text-foreground outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                      rows={Math.max(3, section.points.length + 1)}
                      value={section.points.join("\n")}
                      onChange={(event) =>
                        updateSection(index, {
                          points: event.target.value.split("\n"),
                        })
                      }
                      aria-label="Section points, one per line"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  className={studySecondaryButtonClass}
                  onClick={() =>
                    setSectionsDraft((current) => [
                      ...current,
                      { heading: "New section", points: [""], origin: "generated" },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5" /> Add section
                </button>
              </div>

              {selected.source_excerpt ? (
                <details className="mt-4 rounded-lg border border-border bg-card p-3">
                  <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
                    Source excerpt used for this note
                  </summary>
                  <p className="mt-2 text-[11px] leading-6 text-muted-foreground">
                    {selected.source_excerpt}
                  </p>
                </details>
              ) : null}
            </section>
          ) : null}
        </div>
      </DashboardShell>
    </RequireAuth>
  );
}
