"use client";

import {
  AlertTriangle,
  ArrowRight,
  FileText,
  Loader2,
  Sparkles,
  UploadCloud,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { createPaper, getHealth, uploadSyllabus } from "@/lib/api";
import type { Difficulty, DocumentResponse, HealthResponse } from "@/lib/types";
import { useToast } from "@/components/ToastProvider";

type BusyStage = "idle" | "uploading" | "starting";

const inputClass =
  "w-full rounded-lg border border-stone-300 bg-white/80 px-3 py-2.5 text-sm text-stone-900 shadow-sm outline-none transition placeholder:text-stone-400 focus:border-ember focus:ring-2 focus:ring-orange-200/60";

function Field({
  label,
  hint,
  children,
  className = "",
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-[0.12em] text-stone-600">
          {label}
        </span>
        {hint ? <span className="text-[11px] text-stone-400">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}

export function UploadDashboard() {
  const router = useRouter();
  const { pushToast } = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [logo, setLogo] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [uploadedDocument, setUploadedDocument] = useState<DocumentResponse | null>(null);
  const [selectedTopics, setSelectedTopics] = useState<Record<string, string[]>>({});
  const [expandedUnits, setExpandedUnits] = useState<Record<number, boolean>>({});
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<BusyStage>("idle");
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState(false);
  const [metadata, setMetadata] = useState({
    institution_name: "University Examination Cell",
    exam_title: "End Semester Examination",
    subject_name: "",
    course_code: "",
    exam_date: "",
    duration: "3 Hours",
    difficulty: "Balanced" as Difficulty,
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
        setExpandedUnits(Object.fromEntries(document.units.map((unit) => [unit.unit_number, true])));
        pushToast(
          `Extracted topics from ${document.units.length} units across ${document.page_count} pages.`,
          "success",
        );
        setBusy("idle");
        return;
      }

      setBusy("starting");
      const paper = await createPaper({
        document_id: uploadedDocument.document_id,
        subject_name: uploadedDocument.subject_name || metadata.subject_name.trim(),
        course_code: uploadedDocument.course_code || undefined,
        exam_date: uploadedDocument.exam_date || undefined,
        duration: uploadedDocument.duration || undefined,
        difficulty: uploadedDocument.difficulty || metadata.difficulty,
        institution_name: uploadedDocument.institution_name || undefined,
        exam_title: uploadedDocument.exam_title || undefined,
        selected_units: uploadedDocument.units
          .filter((unit) => (selectedTopics[String(unit.unit_number)] || []).length > 0)
          .map((unit) => unit.unit_number),
        selected_topics: selectedTopics,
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

  return (
    <div id="upload" className="scroll-mt-24">
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-ember">
            New examination
          </p>
          <h2 className="mt-1 font-serif text-2xl font-bold tracking-tight text-stone-900">
            Upload your syllabus
          </h2>
          <p className="mt-1 text-sm leading-6 text-stone-600">
            A text-based PDF with Unit 1 through Unit 5. We extract topics, then
            generate only from the topics you select.
          </p>
        </div>
        <span className="hidden shrink-0 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 sm:inline">
           {uploadedDocument ? `${18 * uploadedDocument.units.filter((unit) => topicValues(unit.unit_number).length).length} marks · topics selected` : "Topic-controlled generation"}
        </span>
      </div>

      {healthError ? (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            The backend is not reachable. Start FastAPI on port 8000, then reload
            this page.
          </p>
        </div>
      ) : null}

      {health?.ai_mode === "openrouter" && !health.openrouter_configured ? (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <strong className="font-semibold">OpenRouter key required.</strong>{" "}
            Add it to <code className="rounded bg-amber-100 px-1">backend/.env</code>{" "}
            and restart FastAPI. Use <code className="rounded bg-amber-100 px-1">AI_MODE=mock</code>{" "}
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
          className={`group relative cursor-pointer rounded-xl border-2 border-dashed p-6 text-center outline-none transition ${
            dragging
              ? "border-ember bg-orange-50"
              : file
                ? "border-emerald-300 bg-emerald-50/50"
                : "border-stone-300 bg-white/55 hover:border-stone-400 hover:bg-white/80"
          } focus-visible:ring-2 focus-visible:ring-orange-300`}
        >
          <input
            ref={fileInput}
            type="file"
            accept=".pdf,application/pdf"
            className="sr-only"
            onChange={(event) => acceptFile(event.target.files?.[0] ?? null)}
          />
          {file ? (
            <div className="flex items-center justify-center gap-3">
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-emerald-100 text-emerald-700">
                <FileText className="h-5 w-5" />
              </span>
              <div className="min-w-0 text-left">
                <p className="truncate text-sm font-semibold text-stone-900">
                  {file.name}
                </p>
                <p className="text-xs text-stone-500">
                  {(file.size / 1024 / 1024).toFixed(2)} MB · PDF selected
                </p>
              </div>
              <button
                type="button"
                className="ml-2 rounded-full p-1.5 text-stone-500 transition hover:bg-stone-200 hover:text-stone-900"
                onClick={(event) => {
                  event.stopPropagation();
                  setFile(null);
                  if (fileInput.current) fileInput.current.value = "";
                }}
                aria-label="Remove selected PDF"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-stone-900 text-amber-50 shadow-sm transition group-hover:-translate-y-0.5">
                <UploadCloud className="h-6 w-6" />
              </span>
              <p className="text-sm font-semibold text-stone-800">
                Drop your syllabus PDF here, or browse
              </p>
              <p className="text-xs text-stone-500">
                Selectable-text PDF · Units 1–5 · up to 25 MB
              </p>
            </div>
          )}
        </div>

        {uploadedDocument ? (
          <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold text-stone-900">Choose units, topics and subtopics</h3>
                <p className="text-xs text-stone-600">Unchecked content will not be used for generation.</p>
              </div>
              <div className="flex gap-2">
                <button type="button" className="button ghost small" onClick={() => setAllTopics(true)}>Select all</button>
                <button type="button" className="button ghost small" onClick={() => setAllTopics(false)}>Deselect all</button>
              </div>
            </div>
            {uploadedDocument.units.map((unit) => {
              const values = topicValues(unit.unit_number);
              return (
                <div key={unit.unit_number} className="rounded-lg border border-stone-200 bg-white/80">
                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <button
                      type="button"
                      className="flex flex-1 items-center gap-2 text-left font-semibold text-stone-800"
                      onClick={() => setExpandedUnits((current) => ({ ...current, [unit.unit_number]: !current[unit.unit_number] }))}
                    >
                      <span>{expandedUnits[unit.unit_number] ? "▾" : "▸"}</span>
                      Unit {unit.unit_number}: {unit.title}
                      <span className="text-xs font-normal text-stone-500">({values.length} selected)</span>
                    </button>
                    <div className="flex gap-1">
                      <button type="button" className="button ghost small" onClick={() => setUnitTopics(unit.unit_number, true)}>Select all</button>
                      <button type="button" className="button ghost small" onClick={() => setUnitTopics(unit.unit_number, false)}>Clear</button>
                    </div>
                  </div>
                  {expandedUnits[unit.unit_number] ? (
                    <div className="space-y-2 border-t border-stone-100 px-4 py-3">
                      {unit.topics.map((topic) => (
                        <div key={topic.title}>
                          <label className="flex items-center gap-2 text-sm font-semibold text-stone-800">
                            <input
                              type="checkbox"
                              checked={values.includes(topic.title)}
                              onChange={() => toggleTopic(unit.unit_number, topic.title)}
                            />
                            {topic.title}
                          </label>
                          <div className="ml-6 mt-1 grid gap-1 sm:grid-cols-2">
                            {topic.subtopics.map((subtopic) => {
                              const value = `${topic.title}::${subtopic}`;
                              return (
                                <label key={value} className="flex items-center gap-2 text-xs text-stone-600">
                                  <input
                                    type="checkbox"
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
          </section>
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
            <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5">
              <Image
                src={logoPreview}
                alt="Institution logo preview"
                width={56}
                height={56}
                className="h-14 w-14 rounded-md border border-white bg-white object-contain p-1"
                unoptimized
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-stone-800">{logo.name}</p>
                <p className="text-xs text-stone-500">
                  {(logo.size / 1024 / 1024).toFixed(2)} MB · logo selected
                </p>
              </div>
              <button
                type="button"
                className="rounded-md border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-600 hover:text-ember"
                onClick={() => logoInput.current?.click()}
              >
                Replace
              </button>
              <button
                type="button"
                className="rounded-full p-1.5 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                onClick={removeLogo}
                aria-label="Remove institution logo"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-lg border border-dashed border-stone-300 bg-white/55 px-3 py-3 text-left transition hover:border-stone-400 hover:bg-white/80"
              onClick={() => logoInput.current?.click()}
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-stone-100 text-stone-600">
                <UploadCloud className="h-4 w-4" />
              </span>
              <span>
                <span className="block text-sm font-semibold text-stone-800">Upload a logo</span>
                <span className="block text-xs text-stone-500">It will appear in paper and answer-key headers.</span>
              </span>
            </button>
          )}
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Institution name">
            <input
              className={inputClass}
              value={metadata.institution_name}
              onChange={(event) => setField("institution_name", event.target.value)}
              placeholder="University Examination Cell"
            />
          </Field>
          <Field label="Exam title">
            <input
              className={inputClass}
              value={metadata.exam_title}
              onChange={(event) => setField("exam_title", event.target.value)}
              placeholder="End Semester Examination"
            />
          </Field>
          <Field label="Subject name" hint="Required">
            <input
              required
              className={inputClass}
              value={metadata.subject_name}
              onChange={(event) => setField("subject_name", event.target.value)}
              placeholder="Data Structures and Algorithms"
            />
          </Field>
          <Field label="Course code">
            <input
              className={inputClass}
              value={metadata.course_code}
              onChange={(event) => setField("course_code", event.target.value)}
              placeholder="CS301"
            />
          </Field>
          <Field label="Exam date">
            <input
              className={inputClass}
              value={metadata.exam_date}
              onChange={(event) => setField("exam_date", event.target.value)}
              placeholder="10 Dec 2026"
            />
          </Field>
          <Field label="Duration">
            <input
              className={inputClass}
              value={metadata.duration}
              onChange={(event) => setField("duration", event.target.value)}
              placeholder="3 Hours"
            />
          </Field>
          <Field
            label="Difficulty"
            hint="Controls Bloom levels"
            className="sm:col-span-2"
          >
            <select
              className={inputClass}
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

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-stone-50/80 px-4 py-3">
          <p className="text-xs leading-5 text-stone-500">
             Selected-unit total: <strong className="text-stone-700">
               {uploadedDocument
                 ? 18 * uploadedDocument.units.filter((unit) => topicValues(unit.unit_number).length).length
                 : 0}
             </strong> marks:
             Part A 3, Part B 5, Part C 10 per selected unit (18 marks per unit).
          </p>
          <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-stone-600 ring-1 ring-stone-200">
            Pattern locked
          </span>
        </div>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm leading-6 text-rose-900"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        <button
          type="submit"
          disabled={busy !== "idle"}
          className="group inline-flex w-full items-center justify-center gap-2 rounded-xl bg-stone-900 px-5 py-3.5 text-sm font-semibold text-amber-50 shadow-lg shadow-stone-900/15 transition hover:-translate-y-0.5 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:translate-y-0"
        >
           {busy === "idle" ? (
            <>
              <Sparkles className="h-4 w-4 text-amber-300" />
              {uploadedDocument ? "Generate questions" : "Extract topics"}
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
            </>
          ) : (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {busy === "uploading"
                ? "Extracting text and mapping Units 1–5…"
                : "Starting unit-by-unit generation…"}
            </>
          )}
        </button>
      </form>
    </div>
  );
}
