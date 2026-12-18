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
  Video,
  X,
  AlertCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import {
  StudyEmpty,
  StudyError,
  StudyField,
  StudyLoading,
  formatStudyDateTime,
  studyButtonClass,
  studyInputClass,
  studySecondaryButtonClass,
  useStudyDocumentsContext,
} from "@/components/StudyUi";
import { SyllabusTopicSelector } from "@/components/SyllabusTopicSelector";
import { useStudySelection } from "@/context/StudySelectionContext";
import {
  deleteNote,
  downloadNoteFile,
  generateNote,
  getNotes,
  updateNote,
  generateVideo,
  getVideoStatus,
  videoStatusStreamUrl,
  downloadVideo,
  videoPreviewUrl,
  deleteVideo,
} from "@/lib/api";
import type { NoteSection, StudyNote, StudyScope, VideoGenerationRequest, VideoGenerationJob, VideoDuration, VideoLanguage, VideoVoice, VideoAnimationStyle, DocumentResponse } from "@/lib/types";

// Sanitize error messages to remove technical details
function sanitizeErrorMessage(message: string): string {
  if (!message) return "An unknown error occurred";
  
  // Remove file paths
  message = message.replace(/[A-Za-z]:\\[^\s]*/g, "[path]");
  message = message.replace(/\/[^\s]*/g, "[path]");
  
  // Remove Python traceback lines
  message = message.replace(/Traceback \(most recent call last\):[\s\S]*/g, "");
  message = message.replace(/File "[^"]*", line \d+/g, "");
  message = message.replace(/^\s+at\s+.+$/gm, "");
  
  // Remove internal URLs
  message = message.replace(/https?:\/\/[^\s]+/g, "[url]");
  
  // Remove tokens/keys
  message = message.replace(/[A-Za-z0-9_-]{20,}/g, "[token]");
  
  // Common error patterns - replace with user-friendly messages
  const errorPatterns: [RegExp, string][] = [
    [/edge-tts failed.*403|WSServerHandshakeError.*403/, "Voice generation service temporarily unavailable. Trying alternative provider..."],
    [/edge-tts failed|edge_tts.*failed/, "Voice generation failed. Please retry."],
    [/FFmpeg.*failed|FFmpeg.*error/, "Video rendering failed. Please retry."],
    [/FFprobe.*failed/, "Audio validation failed. Please retry."],
    [/NotImplementedError/, "System compatibility issue. Please retry."],
    [/timeout|timed out/i, "Operation timed out. Please retry."],
    [/connection.*refused|network.*error|ECONNREFUSED/i, "Unable to connect to voice service. Please check your connection and retry."],
    [/Unauthorized|401|Invalid token|expired/, "Your session has expired. Please log in again."],
    [/Forbidden|403|access denied/i, "Access denied. Please check your permissions."],
    [/Not Found|404/, "The requested resource was not found."],
    [/empty file|empty audio|too short|silent/, "Generated audio was empty. Please retry."],
    [/no audio stream|audio stream missing|narration missing/, "Audio narration could not be generated. Please retry."],
    [/video.*empty|video.*missing/, "Video rendering produced no output. Please retry."],
  ];
  
  for (const [pattern, friendly] of errorPatterns) {
    if (pattern.test(message)) {
      return friendly;
    }
  }
  
  // If message is very long, it's likely a traceback - return generic message
  if (message.length > 200) {
    return "An error occurred during video generation. Please try again.";
  }
  
  return message;
}

export default function StudyNotesPage() {
  const { documents, loading: documentsLoading } = useStudyDocumentsContext();
  const { scope, documentId, setDocument, setUnit, setTopic, setSubtopic, setScope, loading: scopeLoading } = useStudySelection();
  const { pushToast } = useToast();
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const [notesLoading, setNotesLoading] = useState(true);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [selected, setSelected] = useState<StudyNote | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [sectionsDraft, setSectionsDraft] = useState<NoteSection[]>([]);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);

  const [noteTitle, setNoteTitle] = useState("");

  // Video generation state
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [videoGenerating, setVideoGenerating] = useState(false);
  const [videoJob, setVideoJob] = useState<VideoGenerationJob | null>(null);
  const [videoProgress, setVideoProgress] = useState(0);
  const [videoStage, setVideoStage] = useState("");
  const [videoError, setVideoError] = useState<string | null>(null);
  const [videoEventSource, setVideoEventSource] = useState<EventSource | null>(null);

  // Video settings
  const [videoDuration, setVideoDuration] = useState<VideoDuration>(120);
  const [videoLanguage, setVideoLanguage] = useState<VideoLanguage>("English");
  const [videoVoice, setVideoVoice] = useState<VideoVoice>("Male");
  const [videoAnimation, setVideoAnimation] = useState<VideoAnimationStyle>("Animated Classroom");

  const activeDocumentId = documentId || documents[0]?.document_id || "";
  const selectedDocument =
    documents.find((item: DocumentResponse) => item.document_id === activeDocumentId) ?? null;
  const selectedUnit = useMemo(() => {
    const units = selectedDocument?.units ?? [];
    return units.find((unit: { unit_number: number }) => unit.unit_number === scope.selected_units[0]) ?? units[0] ?? null;
  }, [selectedDocument, scope.selected_units]);
  const activeUnitNumber = selectedUnit?.unit_number ?? 0;
  const activeTopicTitle = scope.selected_topics[String(activeUnitNumber)]?.[0] ?? selectedUnit?.topics[0]?.title ?? "";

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

  // Video generation functions
  function buildVideoScope(): StudyScope {
    const scope: StudyScope = {
      selected_units: activeUnitNumber ? [activeUnitNumber] : [],
      selected_topics: {},
      selected_subtopics: {},
    };
    if (activeUnitNumber && activeTopicTitle && selectedUnit) {
      scope.selected_topics[String(activeUnitNumber)] = [activeTopicTitle];
    }
    return scope;
  }

  async function handleGenerateVideo() {
    if (!activeDocumentId) {
      pushToast("Choose a syllabus first.", "error");
      return;
    }
    if (!activeTopicTitle) {
      pushToast("Select a topic first.", "error");
      return;
    }

    setVideoGenerating(true);
    setVideoError(null);
    setVideoProgress(0);
    setVideoStage("Initializing...");

    try {
      const request: VideoGenerationRequest = {
        document_id: activeDocumentId,
        scope: buildVideoScope(),
        title: `Video: ${activeTopicTitle}`,
        duration_seconds: videoDuration,
        language: videoLanguage,
        voice_gender: videoVoice,
        animation_style: videoAnimation,
      };

      const job = await generateVideo(request);
      setVideoJob(job);
      setVideoModalOpen(false);

      // Start streaming progress
      await streamVideoProgress(job.job_id);
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : "Failed to start video generation";
      const message = sanitizeErrorMessage(rawMessage);
      setVideoError(message);
      pushToast(message, "error");
    } finally {
      setVideoGenerating(false);
    }
  }

  function getSessionToken(): string | null {
    if (typeof document === "undefined") return null;
    const cookies = document.cookie.split(";");
    for (const cookie of cookies) {
      const [name, value] = cookie.trim().split("=");
      if (name === "examforge_session") {
        return decodeURIComponent(value);
      }
    }
    return null;
  }

  async function streamVideoProgress(jobId: string) {
    // Close existing event source if any
    if (videoEventSource) {
      videoEventSource.close();
    }

    const token = getSessionToken();
    const eventSource = new EventSource(videoStatusStreamUrl(jobId, token || undefined));
    setVideoEventSource(eventSource);

    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.status) {
          setVideoProgress(data.progress || 0);
          setVideoStage(data.stage || data.status);
          if (data.error) setVideoError(sanitizeErrorMessage(data.error));
        }
      } catch {
        // Ignore parse errors
      }
    };

    eventSource.addEventListener("progress", (event) => {
      try {
        const data = JSON.parse(event.data);
        setVideoProgress(data.progress || 0);
        setVideoStage(data.stage || "Processing...");
        if (data.error) setVideoError(sanitizeErrorMessage(data.error));
        if (data.status === "ready" || data.status === "failed") {
          eventSource.close();
          // Fetch final status
          pollVideoCompletion(jobId);
        }
      } catch {
        // Ignore
      }
    });

    eventSource.onerror = () => {
      eventSource.close();
      // Fallback to polling
      pollVideoCompletion(jobId);
    };
  }

  async function pollVideoCompletion(jobId: string) {
    let attempts = 0;
    const maxAttempts = 60; // 5 minutes max

    while (attempts < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      try {
        const job = await getVideoStatus(jobId);
        setVideoJob(job);
        setVideoProgress(job.progress);
        setVideoStage(job.current_stage);
        if (job.error_message) setVideoError(sanitizeErrorMessage(job.error_message));

        if (job.status === "ready" || job.status === "failed") {
          pushToast(
            job.status === "ready" ? "Video generated successfully!" : `Video generation failed: ${sanitizeErrorMessage(job.error_message || "Unknown error")}`,
            job.status === "ready" ? "success" : "error"
          );
          break;
        }
      } catch {
        // Ignore polling errors
      }
      attempts++;
    }
  }

  function closeVideoModal() {
    setVideoModalOpen(false);
    setVideoError(null);
    if (videoEventSource) {
      videoEventSource.close();
      setVideoEventSource(null);
    }
  }

  async function handleDownloadVideo() {
    if (!videoJob) return;
    try {
      await downloadVideo(videoJob.job_id);
      pushToast("Video downloaded.", "success");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Download failed", "error");
    }
  }

  async function handleDeleteVideo() {
    if (!videoJob) return;
    if (!window.confirm("Delete this generated video?")) return;
    try {
      await deleteVideo(videoJob.job_id);
      setVideoJob(null);
      pushToast("Video deleted.", "success");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Delete failed", "error");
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
    if (!window.confirm(`Delete "${selected.title}"? This cannot be undone.`)) return;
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
            {documents.length === 0 ? (
              <div className="mt-4 rounded-lg border border-dashed border-border bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
                No syllabus uploaded yet.{" "}
                <a href="/dashboard/create" className="font-semibold text-foreground underline">
                  Upload one in the Exam workspace
                </a>{" "}
                — STUDY reuses the same extracted units.
              </div>
            ) : documentsLoading ? (
              <StudyLoading label="Loading syllabus files…" />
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
                <StudyField label="Note title (optional)">
                  <input
                    className={studyInputClass}
                    value={noteTitle}
                    onChange={(event) => setNoteTitle(event.target.value)}
                    maxLength={200}
                    placeholder="Leave blank to use the topic name"
                  />
                </StudyField>
                <div className="lg:col-span-2 flex flex-wrap gap-3">
                  <button type="submit" className={studyButtonClass} disabled={generating}>
                    {generating ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {generating ? "Writing study notes…" : "Generate and save note"}
                  </button>
                  <button
                    type="button"
                    className={studyButtonClass}
                    onClick={() => setVideoModalOpen(true)}
                    disabled={generating || videoGenerating || !activeDocumentId || !activeTopicTitle}
                  >
                    {videoGenerating ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Video className="h-4 w-4" />
                    )}
                    {videoGenerating ? "Starting video…" : "Generate AI Video"}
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

          {/* Video Generation Modal */}
          {videoModalOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={closeVideoModal}>
              <div className="w-full max-w-md rounded-lg border border-border bg-card p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-lg font-semibold text-foreground">Generate AI Video</h3>
                  <button onClick={closeVideoModal} className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted transition">
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-foreground mb-1">
                      Topic: {activeTopicTitle}
                    </label>
                    <p className="text-xs text-muted-foreground">
                      Unit {activeUnitNumber} · {selectedUnit?.title || ""}
                    </p>
                  </div>

                  <div className="grid gap-3">
                    <div>
                      <label className="block text-xs font-medium text-foreground mb-1">Duration</label>
                      <select
                        className={studyInputClass}
                        value={videoDuration}
                        onChange={(e) => setVideoDuration(Number(e.target.value) as VideoDuration)}
                        disabled={videoGenerating}
                      >
                        <option value={120}>2 Minutes</option>
                        <option value={300}>5 Minutes</option>
                        <option value={600}>10 Minutes</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-foreground mb-1">Language</label>
                      <select
                        className={studyInputClass}
                        value={videoLanguage}
                        onChange={(e) => setVideoLanguage(e.target.value as VideoLanguage)}
                        disabled={videoGenerating}
                      >
                        <option value="English">English</option>
                        <option value="Tamil">Tamil</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-foreground mb-1">Voice</label>
                      <select
                        className={studyInputClass}
                        value={videoVoice}
                        onChange={(e) => setVideoVoice(e.target.value as VideoVoice)}
                        disabled={videoGenerating}
                      >
                        <option value="Male">Male</option>
                        <option value="Female">Female</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-foreground mb-1">Animation Style</label>
                      <select
                        className={studyInputClass}
                        value={videoAnimation}
                        onChange={(e) => setVideoAnimation(e.target.value as VideoAnimationStyle)}
                        disabled={videoGenerating}
                      >
                        <option value="Animated Classroom">Animated Classroom</option>
                        <option value="Whiteboard Animation">Whiteboard Animation</option>
                        <option value="Animated Diagrams">Animated Diagrams</option>
                      </select>
                    </div>

                    {videoError && (
                    <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">
                      <AlertCircle className="mt-0.5 size-4 shrink-0" />
                      <span>{sanitizeErrorMessage(videoError)}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      type="button"
                      className={studySecondaryButtonClass}
                      onClick={closeVideoModal}
                      disabled={videoGenerating}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className={studyButtonClass}
                      onClick={handleGenerateVideo}
                      disabled={videoGenerating || !activeDocumentId || !activeTopicTitle}
                    >
                      {videoGenerating ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Starting…
                        </>
                      ) : (
                        <>
                          <Video className="h-4 w-4" />
                          Generate Video
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
          )}

          {videoError && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">
              <AlertCircle className="mt-0.5 size-4 shrink-0" />
              <span>{sanitizeErrorMessage(videoError)}</span>
            </div>
          )}

          {/* Video Progress / Preview */}
          {videoJob && (
            <section className="rounded-lg border border-border bg-card p-5 mt-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="type-card-title text-foreground">AI Video Generation</h3>
                  <p className="text-xs text-muted-foreground">
                    {videoJob.title} · {videoJob.status === "ready" ? "Ready" : videoJob.current_stage}
                  </p>
                </div>
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  videoJob.status === "ready" ? "bg-green-100 text-green-800" :
                  videoJob.status === "failed" ? "bg-red-100 text-red-800" :
                  "bg-blue-100 text-blue-800"
                }`}>
                  {videoJob.status}
                </span>
              </div>

              {videoJob.status !== "ready" && videoJob.status !== "failed" && (
                <div className="mt-4 space-y-2">
                  <div className="flex items-center gap-2 text-sm">
                    <span className="w-24 text-muted-foreground">Progress</span>
                    <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary transition-all duration-300"
                        style={{ width: `${videoProgress}%` }}
                      />
                    </div>
                    <span className="w-10 text-right">{videoProgress}%</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{videoStage}</p>
                </div>
              )}

              {videoJob.status === "ready" && videoJob.video_path && (
                <div className="mt-4 space-y-3">
                  <video
                    src={videoPreviewUrl(videoJob.job_id)}
                    controls
                    className="w-full rounded-lg border border-border"
                    style={{ maxHeight: "400px" }}
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={studyButtonClass}
                      onClick={handleDownloadVideo}
                    >
                      <Download className="h-4 w-4" /> Download MP4
                    </button>
                    <button
                      type="button"
                      className={studySecondaryButtonClass}
                      onClick={() => {
                        setVideoJob(null);
                        pushToast("Ready for new video generation.", "success");
                      }}
                    >
                      Generate Another
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                      onClick={handleDeleteVideo}
                    >
                      <Trash2 className="h-4 w-4" /> Delete
                    </button>
                  </div>
                </div>
              )}

              {videoJob.status === "failed" && (
                <div className="mt-4 flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <p className="font-medium">Generation failed</p>
                    <p className="text-xs mt-1">{sanitizeErrorMessage(videoJob.error_message || "Unknown error")}</p>
                    <button
                      type="button"
                      className="mt-2 text-xs underline"
                      onClick={() => {
                        setVideoJob(null);
                        setVideoModalOpen(true);
                      }}
                    >
                      Try again
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </DashboardShell>
    </RequireAuth>
  );
}