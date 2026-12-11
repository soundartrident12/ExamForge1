"use client";

import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { createPaper, getHealth, getPatterns, uploadSyllabus } from "@/lib/api";
import type {
  Difficulty,
  DocumentResponse,
  HealthResponse,
  SavedPattern,
} from "@/lib/types";
import {
  PatternEditor,
  defaultPatternFor,
  patternToRows,
  patternTotals,
  type PatternMap,
} from "@/components/PatternEditor";
import { useToast } from "@/components/ToastProvider";
import { useAuth } from "@/components/AuthProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

type BusyStage = "idle" | "uploading" | "starting";

const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50";

function Field({
  label,
  hint,
  children,
  className = "",
  htmlFor,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={htmlFor}>{label}</Label>
        {hint ? (
          <span className="text-[11px] text-muted-foreground">{hint}</span>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export function UploadDashboard() {
  const router = useRouter();
  const { pushToast } = useToast();
  const { teacher } = useAuth();
  const fileInput = useRef<HTMLInputElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [logo, setLogo] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [uploadedDocument, setUploadedDocument] = useState<DocumentResponse | null>(null);
  const [selectedTopics, setSelectedTopics] = useState<Record<string, string[]>>({});
  const [pattern, setPattern] = useState<PatternMap>({});
  const [savedPatterns, setSavedPatterns] = useState<SavedPattern[]>([]);
  const [selectedPatternId, setSelectedPatternId] = useState<string>("");
  const [expandedUnits, setExpandedUnits] = useState<Record<number, boolean>>({});
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<BusyStage>("idle");
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [metadata, setMetadata] = useState({
    institution_name:
      teacher?.default_institution_name || "University Examination Cell",
    exam_title: teacher?.default_exam_title || "End Semester Examination",
    subject_name: "",
    course_code: "",
    exam_date: "",
    duration: teacher?.default_duration || "3 Hours",
    difficulty: (teacher?.default_difficulty || "Balanced") as Difficulty,
  });

  useEffect(() => {
    let cancelled = false;
    getHealth()
      .then((result) => {
        if (!cancelled) setHealth(result);
      })
      .catch(() => {
        if (!cancelled) setHealthError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    getPatterns()
      .then((rows) => {
        if (!cancelled) setSavedPatterns(rows);
      })
      .catch(() => {
        // Saved patterns are optional; generation still works without them.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function applySavedPattern(patternId: string) {
    setSelectedPatternId(patternId);
    if (!patternId) return;
    const saved = savedPatterns.find((item) => item.id === patternId);
    if (!saved) return;
    const units = uploadedDocument?.units.map((unit) => unit.unit_number) ?? [];
    const next: PatternMap = {};
    units.forEach((unit) => {
      const row = saved.per_unit.find((item) => item.unit_number === unit);
      next[unit] = {
        unit_number: unit,
        mcq_count: row?.mcq_count ?? 0,
        short_count: row?.short_count ?? 0,
        essay_pair_count: row?.essay_pair_count ?? 0,
      };
    });
    setPattern(next);
    setMetadata((current) => ({
      ...current,
      duration: saved.duration || current.duration,
      difficulty: saved.difficulty || current.difficulty,
    }));
    pushToast(`Applied saved pattern “${saved.name}”.`, "success");
  }

  function setField(key: keyof typeof metadata, value: string) {
    setMetadata((current) => ({ ...current, [key]: value }));
  }

  function acceptFile(candidate: File | null) {
    setError(null);
    if (!candidate) return;
    if (!candidate.name.toLowerCase().endsWith(".pdf")) {
      setError("Please choose a PDF file.");
      return;
    }
    if (candidate.size > 25 * 1024 * 1024) {
      setError("That PDF is larger than 25 MB. Please upload a smaller file.");
      return;
    }
    setFile(candidate);
    setUploadedDocument(null);
    setSelectedTopics({});
    setPattern({});
    setSelectedPatternId("");
  }

  function acceptLogo(candidate: File | null) {
    setError(null);
    if (!candidate) return;
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(candidate.type)) {
      setError("Logo must be a PNG, JPG/JPEG, or WEBP image.");
      return;
    }
    if (candidate.size > 2 * 1024 * 1024) {
      setError("Logo must be 2 MB or smaller.");
      return;
    }
    setLogo(candidate);
    const reader = new FileReader();
    reader.onload = () => setLogoPreview(typeof reader.result === "string" ? reader.result : null);
    reader.readAsDataURL(candidate);
  }

  function removeLogo() {
    setLogo(null);
    setLogoPreview(null);
    if (logoInput.current) logoInput.current.value = "";
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy !== "idle") return;
    setError(null);

    if (!file && !uploadedDocument) {
      setError("Upload the syllabus PDF to continue.");
      return;
    }
    if (!metadata.subject_name.trim()) {
      setError("Enter the subject name so it can appear on the exam header.");
      return;
    }
    if (
      health &&
      health.ai_mode === "openrouter" &&
      !health.provider_configured
    ) {
      setError(
        "No AI provider is configured. Add OPENROUTER_API_KEY (primary) or GROQ_API_KEY (fallback) to backend/.env, restart the backend, then try again. Set AI_MODE=mock for offline testing.",
      );
      return;
    }

    try {
      if (!uploadedDocument) {
        setBusy("uploading");
        const document = await uploadSyllabus(file as File, {
        subject_name: metadata.subject_name.trim(),
        course_code: metadata.course_code.trim() || undefined,
        exam_date: metadata.exam_date.trim() || undefined,
        duration: metadata.duration.trim() || undefined,
        difficulty: metadata.difficulty,
        institution_name: metadata.institution_name.trim() || undefined,
        exam_title: metadata.exam_title.trim() || undefined,
        logo: logo || undefined,
        });
        const initial: Record<string, string[]> = {};
        document.units.forEach((unit) => {
          initial[String(unit.unit_number)] = unit.topics.flatMap((topic) => [
            topic.title,
            ...topic.subtopics.map((subtopic) => `${topic.title}::${subtopic}`),
          ]);
        });
        setUploadedDocument(document);
        setSelectedTopics(initial);
        setPattern(defaultPatternFor(document.units.map((unit) => unit.unit_number)));
        setExpandedUnits(Object.fromEntries(document.units.map((unit) => [unit.unit_number, true])));
        pushToast(
          `Extracted topics from ${document.units.length} units across ${document.page_count} pages.`,
          "success",
        );
        setBusy("idle");
        return;
      }

      setBusy("starting");
      const selectedUnits = uploadedDocument.units
        .filter((unit) => (selectedTopics[String(unit.unit_number)] || []).length > 0)
        .map((unit) => unit.unit_number);
      if (selectedUnits.length === 0) {
        setError("Select at least one topic or subtopic before generating.");
        setBusy("idle");
        return;
      }
      const emptyUnits = selectedUnits.filter((unit) => {
        const row = pattern[unit];
        return !row || row.mcq_count + row.short_count + row.essay_pair_count === 0;
      });
      if (emptyUnits.length > 0) {
        setError(
          `Unit ${emptyUnits.join(", ")} has no questions in the pattern. Add at least one question or clear that unit's topics.`,
        );
        setBusy("idle");
        return;
      }
      const patternRows = patternToRows(
        Object.fromEntries(
          selectedUnits.map((unit) => [
            unit,
            pattern[unit] ?? { unit_number: unit, mcq_count: 0, short_count: 0, essay_pair_count: 0 },
          ]),
        ),
      );
      const paper = await createPaper({
        document_id: uploadedDocument.document_id,
        subject_name: uploadedDocument.subject_name || metadata.subject_name.trim(),
        course_code: uploadedDocument.course_code || undefined,
        exam_date: uploadedDocument.exam_date || undefined,
        duration: metadata.duration.trim() || undefined,
        difficulty: metadata.difficulty,
        institution_name: uploadedDocument.institution_name || undefined,
        exam_title: uploadedDocument.exam_title || undefined,
        selected_units: selectedUnits,
        selected_topics: selectedTopics,
        pattern: {
          name: selectedPatternId ? undefined : "Custom pattern",
          duration: metadata.duration.trim() || undefined,
          difficulty: metadata.difficulty,
          per_unit: patternRows,
        },
      });
      router.push(`/papers/${paper.paper_id}`);
    } catch (submitError) {
      const message =
        submitError instanceof Error ? submitError.message : "Something went wrong.";
      setError(message);
      pushToast(message, "error");
      setBusy("idle");
    }
  }

  function topicValues(unitNumber: number): string[] {
    return selectedTopics[String(unitNumber)] || [];
  }

  function toggleTopic(unitNumber: number, value: string) {
    const key = String(unitNumber);
    setSelectedTopics((current) => {
      const values = new Set(current[key] || []);
      if (values.has(value)) values.delete(value);
      else values.add(value);
      return { ...current, [key]: [...values] };
    });
  }

  function setUnitTopics(unitNumber: number, select: boolean) {
    const unit = uploadedDocument?.units.find((item) => item.unit_number === unitNumber);
    if (!unit) return;
    setSelectedTopics((current) => ({
      ...current,
      [String(unitNumber)]: select
        ? unit.topics.flatMap((topic) => [
            topic.title,
            ...topic.subtopics.map((subtopic) => `${topic.title}::${subtopic}`),
          ])
        : [],
    }));
  }

  function setAllTopics(select: boolean) {
    uploadedDocument?.units.forEach((unit) => setUnitTopics(unit.unit_number, select));
  }

  const activePattern = Object.fromEntries(
    Object.entries(pattern).filter(
      ([unit]) => (selectedTopics[String(unit)] || []).length > 0,
    ),
  ) as PatternMap;
  const activeTotals = patternTotals(activePattern);
  const activeUnitCount = Object.keys(activePattern).length;

  return (
    <div id="upload" className="scroll-mt-24">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Badge variant="muted">
            <Sparkles />
            New examination
          </Badge>
          <h2 className="mt-2 text-xl font-semibold tracking-tight text-foreground">
            Upload your syllabus
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            A text-based PDF with Unit 1 through Unit 5. We extract topics, then
            generate only from the topics you select.
          </p>
        </div>
        <Badge variant="outline" className="w-fit shrink-0">
          {uploadedDocument
            ? `${activeTotals.marks} marks · ${activeUnitCount} units · ${activeTotals.questions} questions`
            : "Flexible per-unit pattern"}
        </Badge>
      </div>

      {healthError ? (
        <div className="mb-5 flex items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <p>
            The backend is not reachable. Start FastAPI on port 8000, then reload
            this page.
          </p>
        </div>
      ) : null}

      {health?.ai_mode === "openrouter" && !health.openrouter_configured ? (
        <div className="mb-5 flex items-start gap-3 rounded-lg border border-border bg-muted/50 p-4 text-sm text-foreground">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <p>
            <strong className="font-semibold">OpenRouter key required.</strong>{" "}
            Add it to <code className="rounded bg-muted px-1">backend/.env</code>{" "}
            and restart FastAPI. Use <code className="rounded bg-muted px-1">AI_MODE=mock</code>{" "}
            for offline testing.
          </p>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div
          role="button"
          tabIndex={0}
          onClick={() => fileInput.current?.click()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              fileInput.current?.click();
            }
          }}
          onDragEnter={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={(event) => {
            event.preventDefault();
            if (event.currentTarget === event.target) setDragging(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            acceptFile(event.dataTransfer.files?.[0] ?? null);
          }}
          className={cn(
            "group relative cursor-pointer rounded-xl border-2 border-dashed p-6 text-center outline-none transition focus-visible:ring-2 focus-visible:ring-ring",
            dragging
              ? "border-foreground bg-muted"
              : file
                ? "border-border bg-muted/50"
                : "border-border bg-background hover:border-foreground/30 hover:bg-muted/30",
          )}
        >
          <input
            ref={fileInput}
            type="file"
            accept=".pdf,application/pdf"
            className="sr-only"
            onChange={(event) => acceptFile(event.target.files?.[0] ?? null)}
          />
          {file ? (
            <div className="flex flex-wrap items-center justify-center gap-3">
              <span className="grid size-11 place-items-center rounded-lg bg-foreground text-background">
                <FileText className="size-5" />
              </span>
              <div className="min-w-0 text-left">
                <p className="truncate text-sm font-medium text-foreground">
                  {file.name}
                </p>
                <p className="text-xs text-muted-foreground">
                  {(file.size / 1024 / 1024).toFixed(2)} MB · PDF selected
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="ml-1 size-8 rounded-full text-muted-foreground"
                onClick={(event) => {
                  event.stopPropagation();
                  setFile(null);
                  if (fileInput.current) fileInput.current.value = "";
                }}
                aria-label="Remove selected PDF"
              >
                <X />
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <span className="mx-auto grid size-12 place-items-center rounded-xl bg-foreground text-background transition group-hover:-translate-y-0.5">
                <UploadCloud className="size-6" />
              </span>
              <p className="text-sm font-medium text-foreground">
                Drop your syllabus PDF here, or browse
              </p>
              <p className="text-xs text-muted-foreground">
                Selectable-text PDF · Units 1–5 · up to 25 MB
              </p>
            </div>
          )}
        </div>

        {uploadedDocument ? (
          <Card>
            <CardContent className="space-y-3 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Choose units, topics and subtopics
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Unchecked content will not be used for generation.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button type="button" variant="outline" size="sm" onClick={() => setAllTopics(true)}>
                    Select all
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setAllTopics(false)}>
                    Deselect all
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                {uploadedDocument.units.map((unit) => {
                  const values = topicValues(unit.unit_number);
                  const expanded = Boolean(expandedUnits[unit.unit_number]);
                  return (
                    <div
                      key={unit.unit_number}
                      className="overflow-hidden rounded-lg border border-border bg-background"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <button
                          type="button"
                          className="flex min-h-8 flex-1 items-center gap-2 text-left text-sm font-medium text-foreground"
                          aria-expanded={expanded}
                          onClick={() =>
                            setExpandedUnits((current) => ({
                              ...current,
                              [unit.unit_number]: !current[unit.unit_number],
                            }))
                          }
                        >
                          {expanded ? (
                            <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                          )}
                          <span className="min-w-0">
                            Unit {unit.unit_number}: {unit.title}
                          </span>
                          <span className="shrink-0 text-xs font-normal text-muted-foreground">
                            ({values.length} selected)
                          </span>
                        </button>
                        <div className="flex gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setUnitTopics(unit.unit_number, true)}
                          >
                            Select all
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setUnitTopics(unit.unit_number, false)}
                          >
                            Clear
                          </Button>
                        </div>
                      </div>
                      {expanded ? (
                        <div className="space-y-3 border-t border-border bg-muted/20 px-4 py-3">
                          {unit.topics.map((topic) => (
                            <div key={topic.title}>
                              <label className="flex items-center gap-2 text-sm font-medium text-foreground">
                                <input
                                  type="checkbox"
                                  className="size-4 rounded border-input accent-foreground"
                                  checked={values.includes(topic.title)}
                                  onChange={() => toggleTopic(unit.unit_number, topic.title)}
                                />
                                {topic.title}
                              </label>
                              <div className="ml-6 mt-1.5 grid gap-1.5 sm:grid-cols-2">
                                {topic.subtopics.map((subtopic) => {
                                  const value = `${topic.title}::${subtopic}`;
                                  return (
                                    <label
                                      key={value}
                                      className="flex items-start gap-2 text-xs leading-5 text-muted-foreground"
                                    >
                                      <input
                                        type="checkbox"
                                        className="mt-0.5 size-3.5 rounded border-input accent-foreground"
                                        checked={values.includes(value)}
                                        onChange={() => toggleTopic(unit.unit_number, value)}
                                      />
                                      {subtopic}
                                    </label>
                                  );
                                })}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        ) : null}

        {uploadedDocument ? (
          <Card>
            <CardContent className="space-y-3 p-4 sm:p-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Question pattern
                  </h3>
                  <p className="mt-0.5 max-w-2xl text-xs leading-5 text-muted-foreground">
                    Set how many MCQs, 5-mark questions and 10-mark Either/Or pairs
                    each unit contributes. Either/Or alternatives share one question
                    number and count once.
                  </p>
                </div>
                {savedPatterns.length > 0 ? (
                  <div className="w-full space-y-1.5 sm:w-56">
                    <Label htmlFor="saved-pattern" className="text-xs text-muted-foreground">
                      Saved pattern
                    </Label>
                    <select
                      id="saved-pattern"
                      value={selectedPatternId}
                      onChange={(event) => applySavedPattern(event.target.value)}
                      className={selectClass}
                    >
                      <option value="">Custom (current)</option>
                      {savedPatterns.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} · {item.max_marks} marks
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
              <PatternEditor
                units={uploadedDocument.units.map((unit) => ({
                  number: unit.unit_number,
                  title: unit.title,
                }))}
                value={pattern}
                onChange={setPattern}
                disabled={busy !== "idle"}
              />
            </CardContent>
          </Card>
        ) : null}

        <Field label="Institution logo" hint="Optional · PNG, JPG/JPEG, WEBP · max 2 MB">
          <input
            ref={logoInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(event) => acceptLogo(event.target.files?.[0] ?? null)}
          />
          {logo && logoPreview ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/30 p-2.5">
              <Image
                src={logoPreview}
                alt="Institution logo preview"
                width={56}
                height={56}
                className="size-14 rounded-md border border-border bg-white object-contain p-1"
                unoptimized
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{logo.name}</p>
                <p className="text-xs text-muted-foreground">
                  {(logo.size / 1024 / 1024).toFixed(2)} MB · logo selected
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => logoInput.current?.click()}
              >
                Replace
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 rounded-full text-muted-foreground"
                onClick={removeLogo}
                aria-label="Remove institution logo"
              >
                <X />
              </Button>
            </div>
          ) : (
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-lg border border-dashed border-border bg-background px-3 py-3 text-left transition hover:border-foreground/30 hover:bg-muted/30"
              onClick={() => logoInput.current?.click()}
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground">
                <UploadCloud className="size-4" />
              </span>
              <span>
                <span className="block text-sm font-medium text-foreground">Upload a logo</span>
                <span className="block text-xs text-muted-foreground">
                  It will appear in paper and answer-key headers.
                </span>
              </span>
            </button>
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Institution name" htmlFor="institution-name">
            <Input
              id="institution-name"
              value={metadata.institution_name}
              onChange={(event) => setField("institution_name", event.target.value)}
              placeholder="University Examination Cell"
            />
          </Field>
          <Field label="Exam title" htmlFor="exam-title">
            <Input
              id="exam-title"
              value={metadata.exam_title}
              onChange={(event) => setField("exam_title", event.target.value)}
              placeholder="End Semester Examination"
            />
          </Field>
          <Field label="Subject name" hint="Required" htmlFor="subject-name">
            <Input
              id="subject-name"
              required
              value={metadata.subject_name}
              onChange={(event) => setField("subject_name", event.target.value)}
              placeholder="Data Structures and Algorithms"
            />
          </Field>
          <Field label="Course code" htmlFor="course-code">
            <Input
              id="course-code"
              value={metadata.course_code}
              onChange={(event) => setField("course_code", event.target.value)}
              placeholder="CS301"
            />
          </Field>
          <Field label="Exam date" htmlFor="exam-date">
            <Input
              id="exam-date"
              value={metadata.exam_date}
              onChange={(event) => setField("exam_date", event.target.value)}
              placeholder="10 Dec 2026"
            />
          </Field>
          <Field label="Duration" htmlFor="duration">
            <Input
              id="duration"
              value={metadata.duration}
              onChange={(event) => setField("duration", event.target.value)}
              placeholder="3 Hours"
            />
          </Field>
          <Field
            label="Difficulty"
            hint="Controls Bloom levels"
            className="sm:col-span-2"
            htmlFor="difficulty"
          >
            <select
              id="difficulty"
              className={selectClass}
              value={metadata.difficulty}
              onChange={(event) =>
                setMetadata((current) => ({
                  ...current,
                  difficulty: event.target.value as Difficulty,
                }))
              }
            >
              <option value="Easy">Easy — recall and direct understanding (K1–K2)</option>
              <option value="Balanced">
                Balanced — a spread of recall, understanding, and application (K1–K4)
              </option>
              <option value="Hard">
                Hard — application and analysis focus (K3–K4)
              </option>
            </select>
          </Field>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3">
          <p className="text-xs leading-5 text-muted-foreground">
            Selected-unit total:{" "}
            <strong className="font-semibold text-foreground">{activeTotals.marks}</strong>{" "}
            marks across{" "}
            <strong className="font-semibold text-foreground">{activeUnitCount}</strong>{" "}
            units: Part A {activeTotals.mcq} × 1, Part B {activeTotals.short} × 5,
            Part C {activeTotals.pairs} × 10 (either/or counts once).
          </p>
          <Badge variant="outline" className="bg-background">
            {selectedPatternId ? "Saved pattern" : "Custom pattern"}
          </Badge>
        </div>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm leading-6 text-destructive"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        <Button type="submit" size="lg" disabled={busy !== "idle"} className="w-full">
          {busy === "idle" ? (
            <>
              <Sparkles />
              {uploadedDocument ? "Generate questions" : "Extract topics"}
              <ArrowRight />
            </>
          ) : (
            <>
              <Loader2 className="animate-spin" />
              {busy === "uploading"
                ? "Extracting text and mapping Units 1–5…"
                : "Starting unit-by-unit generation…"}
            </>
          )}
        </Button>
      </form>
    </div>
  );
}
