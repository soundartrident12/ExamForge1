import {
  ArrowDown,
  BookOpenCheck,
  CheckCircle2,
  Download,
  FileSearch,
  Layers3,
  ListChecks,
  Sparkles,
} from "lucide-react";
import { RecentPapers } from "@/components/RecentPapers";
import { UploadDashboard } from "@/components/UploadDashboard";

const stats = [
  { value: "90", label: "marks" },
  { value: "25", label: "questions" },
  { value: "5", label: "units" },
  { value: "3", label: "Download formats" },
];

const steps = [
  {
    icon: FileSearch,
    title: "Map the syllabus",
    text: "PyMuPDF extracts the text, detects Unit 1–5 headings, and falls back to AI chunk classification when headings are unusual.",
  },
  {
    icon: Layers3,
    title: "Generate unit by unit",
    text: "Each unit gets exactly 3 MCQs, 1 short-answer question, and one either/or essay pair — with answers generated in the same pass.",
  },
  {
    icon: Download,
    title: "Review and download",
    text: "Preview both documents, edit or regenerate any question, then download the PDFs or an editable Word question paper.",
  },
];

const features = [
  {
    icon: ListChecks,
    title: "Strict pattern guard",
    text: "Pydantic validates every slot before saving: Q1–Q15 MCQs, Q16–Q20 short answers, Q21–Q25 either/or essays.",
  },
  {
    icon: BookOpenCheck,
    title: "Answer key included",
    text: "MCQ explanations, short-answer key points, rubrics, and detailed outlines for both choices in every essay pair.",
  },
  {
    icon: CheckCircle2,
    title: "Question-level repair",
    text: "Regenerate one weak question without rebuilding the entire paper. The PDF cache is invalidated automatically.",
  },
];

export default function HomePage() {
  return (
    <div>
      <section className="relative overflow-hidden border-b border-stone-200/80">
        <div className="pointer-events-none absolute -left-24 top-20 h-72 w-72 rounded-full bg-orange-200/30 blur-3xl" />
        <div className="pointer-events-none absolute -right-24 top-0 h-80 w-80 rounded-full bg-teal-200/25 blur-3xl" />
        <div className="relative mx-auto grid w-full max-w-7xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1.08fr_0.92fr] lg:items-center lg:px-8 lg:py-20">
          <div className="animate-rise">
            <p className="inline-flex items-center gap-2 rounded-full border border-stone-300 bg-white/70 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-stone-700">
              <Sparkles className="h-3.5 w-3.5 text-ember" />
              AI-assisted examination desk
            </p>
            <h1 className="mt-5 max-w-2xl font-serif text-4xl font-bold leading-[1.08] tracking-tight text-stone-950 sm:text-5xl lg:text-[3.7rem]">
              From syllabus PDF
              <br />
              to a complete{" "}
              <span className="relative whitespace-nowrap text-ember">
                exam paper.
                <svg
                  className="absolute -bottom-2 left-0 w-full text-orange-300"
                  viewBox="0 0 240 10"
                  fill="none"
                  aria-hidden
                >
                  <path
                    d="M2 7.5C60 2.5 170 1.5 238 5.5"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
            </h1>
            <p className="mt-6 max-w-xl text-base leading-7 text-stone-600 sm:text-lg">
              Upload a textbook or syllabus covering Units 1–5. ExamForge maps the
              content, generates the full 90-mark blueprint, and prepares matching
              question paper and answer key PDFs.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <a
                href="#upload"
                className="inline-flex items-center gap-2 rounded-xl bg-ember px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-orange-900/15 transition hover:-translate-y-0.5 hover:bg-orange-800"
              >
                Start a paper
                <ArrowDown className="h-4 w-4" />
              </a>
              <span className="text-xs text-stone-500">
                No account needed · runs locally
              </span>
            </div>

            <dl className="mt-9 grid max-w-lg grid-cols-4 gap-2">
              {stats.map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-lg border border-stone-200 bg-white/55 px-3 py-2.5 text-center"
                >
                  <dt className="sr-only">{stat.label}</dt>
                  <dd className="font-serif text-xl font-bold text-stone-900">
                    {stat.value}
                  </dd>
                  <dd className="text-[10px] font-semibold uppercase tracking-[0.12em] text-stone-500">
                    {stat.label}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="relative mx-auto w-full max-w-xl lg:max-w-none">
            <div className="absolute -inset-3 rotate-2 rounded-2xl border border-stone-300/70 bg-white/40" />
            <div className="paper-sheet grain relative rotate-[-0.7deg] rounded-2xl p-6 sm:p-8">
              <div className="flex items-start justify-between border-b border-stone-300 pb-4">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-stone-500">
                    Sample blueprint
                  </p>
                  <p className="mt-1 font-serif text-lg font-bold text-stone-900">
                    End Semester Examination
                  </p>
                  <p className="text-xs text-stone-500">
                    Data Structures &amp; Algorithms · CS301
                  </p>
                </div>
                <span className="rounded-md border border-stone-300 px-2 py-1 font-serif text-[11px] font-bold text-stone-700">
                  90 marks
                </span>
              </div>
              <div className="mt-5 space-y-4 text-sm">
                <div>
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.14em] text-ember">
                    <span>Part A · MCQs</span>
                    <span>15 × 1</span>
                  </div>
                  <p className="mt-2 font-serif leading-6 text-stone-800">
                    <span className="font-bold">Q1.</span> Which data structure follows
                    first-in-first-out ordering?
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-stone-600">
                    <span>A. Stack</span>
                    <span className="font-semibold text-stone-900">B. Queue</span>
                    <span>C. Binary tree</span>
                    <span>D. Graph</span>
                  </div>
                </div>
                <div className="paper-rule pt-4">
                  <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.14em] text-ember">
                    <span>Part C · Either / Or</span>
                    <span>5 × 10</span>
                  </div>
                  <p className="mt-2 font-serif leading-6 text-stone-800">
                    <span className="font-bold">Q21 (a)</span> Discuss the principles of
                    asymptotic analysis with examples.
                  </p>
                  <p className="my-1 text-center text-[10px] font-bold tracking-[0.2em] text-stone-400">
                    OR
                  </p>
                  <p className="font-serif leading-6 text-stone-800">
                    <span className="font-bold">Q21 (b)</span> Compare arrays and linked
                    lists across time and space trade-offs.
                  </p>
                </div>
              </div>
              <div className="mt-5 flex items-center justify-between rounded-lg bg-stone-900 px-3 py-2.5 text-[11px] text-amber-50">
                <span>Answer key generated alongside</span>
                <span className="rounded bg-white/10 px-2 py-0.5 font-semibold">
                  PDF
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-8 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="rounded-2xl border border-stone-200 bg-white/50 p-6 shadow-sm sm:p-8">
            <UploadDashboard />
          </div>
          <aside className="space-y-5">
            <div className="rounded-2xl border border-stone-200 bg-stone-900 p-6 text-amber-50 shadow-lg shadow-stone-900/10">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-300">
                How it works
              </p>
              <ol className="mt-5 space-y-5">
                {steps.map((step, index) => (
                  <li key={step.title} className="flex gap-3">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-white/15 bg-white/10 font-serif text-sm font-bold text-amber-200">
                      {index + 1}
                    </span>
                    <div>
                      <h3 className="text-sm font-semibold">{step.title}</h3>
                      <p className="mt-1 text-xs leading-5 text-stone-300">{step.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
            <div className="grid gap-3">
              {features.map((feature) => (
                <div
                  key={feature.title}
                  className="flex gap-3 rounded-xl border border-stone-200 bg-white/60 p-4"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-orange-100 text-ember">
                    <feature.icon className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-semibold text-stone-900">
                      {feature.title}
                    </h3>
                    <p className="mt-1 text-xs leading-5 text-stone-500">
                      {feature.text}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </aside>
        </div>
      </section>

      <RecentPapers />
    </div>
  );
}
