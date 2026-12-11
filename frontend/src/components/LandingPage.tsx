"use client";

import { motion, useReducedMotion, type Variants } from "framer-motion";
import {
  ArrowDown,
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  Brain,
  CalendarDays,
  Check,
  CheckCircle2,
  Compass,
  FileText,
  GraduationCap,
  Layers3,
  LockKeyhole,
  PencilLine,
  ScanSearch,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UploadCloud,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/BrandLogo";
import { LandingNav } from "@/components/LandingNav";
import { useAuth } from "@/components/AuthProvider";

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

const fadeUp: Variants = {
  hidden: { opacity: 0, y: 26 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.62, ease: EASE },
  },
};

const stagger: Variants = {
  hidden: {},
  show: {
    transition: { staggerChildren: 0.08, delayChildren: 0.04 },
  },
};

const PRIMARY_BUTTON =
  "group inline-flex items-center justify-center gap-2 rounded-full bg-[#171717] px-6 py-3.5 text-sm font-semibold text-[#ffffff] shadow-[0_18px_42px_-18px_rgba(163,61,28,.9)] transition hover:bg-[#0a0a0a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#fafafa]";

const SECONDARY_BUTTON =
  "inline-flex items-center justify-center gap-2 rounded-full border border-[#d4d4d4] bg-[#ffffff]/75 px-5 py-3.5 text-sm font-semibold text-[#262626] shadow-sm backdrop-blur transition hover:border-[#171717]/35 hover:bg-[#ffffff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#fafafa]";

const EXAM_FEATURES = [
  "Syllabus PDF Analysis",
  "Unit and Topic Extraction",
  "Custom Question Patterns",
  "MCQ and Descriptive Questions",
  "Either/Or Questions",
  "Answer Key Generation",
  "PDF and Word Downloads",
  "Previous Paper Management",
];

const STUDY_FEATURES = [
  "AI Study Planner",
  "Interactive Mind Maps",
  "Unit Time Allocation",
  "Daily and Weekly Study Schedule",
  "Revision Planner",
  "AI Notes",
  "Flashcards",
  "Practice Quiz",
  "Progress Tracker",
];

const PLATFORM_FEATURES: Array<{
  icon: LucideIcon;
  title: string;
  text: string;
}> = [
  {
    icon: Layers3,
    title: "Shared syllabus intelligence",
    text: "Upload once. EXAM and STUDY read the same extracted units, topics and subtopics.",
  },
  {
    icon: SlidersHorizontal,
    title: "Patterns that fit your paper",
    text: "Set per-unit question counts, marks and either/or pairs before generating.",
  },
  {
    icon: BookOpenCheck,
    title: "Answer keys included",
    text: "Generate structured answer keys alongside question papers, ready to review.",
  },
  {
    icon: Brain,
    title: "Study resources that stay connected",
    text: "Plans, notes, mind maps, flashcards, quizzes and revision all start from the same syllabus.",
  },
  {
    icon: PencilLine,
    title: "Review-first by design",
    text: "Edit questions, tasks and study content. AI drafts remain under your control.",
  },
  {
    icon: LockKeyhole,
    title: "Private teacher workspace",
    text: "Authenticated access keeps your documents, plans and progress tied to your account.",
  },
];

const STEPS: Array<{
  number: string;
  icon: LucideIcon;
  title: string;
  text: string;
}> = [
  {
    number: "01",
    icon: UploadCloud,
    title: "Upload or select a syllabus",
    text: "Upload a syllabus PDF or choose a syllabus you have already extracted.",
  },
  {
    number: "02",
    icon: ScanSearch,
    title: "AI syllabus analysis",
    text: "ExamForge extracts units, topics and subtopics into a reusable structure.",
  },
  {
    number: "03",
    icon: Compass,
    title: "Choose your workflow",
    text: "Open EXAM to build a paper, or STUDY to plan learning and revision.",
  },
  {
    number: "04",
    icon: Sparkles,
    title: "Generate and manage",
    text: "Create question papers and answer keys, or build study plans and resources.",
  },
];

const BENEFITS: Array<{
  icon: LucideIcon;
  title: string;
  text: string;
}> = [
  {
    icon: Layers3,
    title: "One source of truth",
    text: "The same extracted syllabus powers both exam generation and study planning.",
  },
  {
    icon: ShieldCheck,
    title: "Private by design",
    text: "Teacher authentication and ownership checks keep documents and plans tied to your account.",
  },
  {
    icon: PencilLine,
    title: "Review-first AI",
    text: "Generated papers, notes and plans stay editable, so you decide what reaches your students.",
  },
];

function Reveal({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      className={className}
      initial={reduceMotion ? false : { opacity: 0, y: 28 }}
      whileInView={reduceMotion ? undefined : { opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.18 }}
      transition={{ duration: 0.62, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

function StaggerGroup({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      className={className}
      variants={stagger}
      initial={reduceMotion ? false : "hidden"}
      whileInView={reduceMotion ? undefined : "show"}
      viewport={{ once: true, amount: 0.12 }}
    >
      {children}
    </motion.div>
  );
}

function StaggerItem({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div className={className} variants={reduceMotion ? undefined : fadeUp}>
      {children}
    </motion.div>
  );
}

function SectionHeading({
  eyebrow,
  title,
  description,
  align = "center",
}: {
  eyebrow: string;
  title: ReactNode;
  description: string;
  align?: "center" | "left";
}) {
  return (
    <div className={align === "center" ? "mx-auto max-w-3xl text-center" : "max-w-2xl"}>
      <p className="inline-flex items-center gap-2 rounded-full border border-[#d4d4d4] bg-[#f5f5f5]/70 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-[#171717]">
        <Sparkles className="h-3 w-3" />
        {eyebrow}
      </p>
      <h2 className="mt-5 font-serif text-[2rem] font-bold leading-[1.08] tracking-[-0.04em] text-[#0a0a0a] sm:text-[2.65rem]">
        {title}
      </h2>
      <p className="mt-4 text-base leading-7 text-[#737373]">{description}</p>
    </div>
  );
}

function HeroPreview() {
  return (
    <div
      className="relative mx-auto w-full max-w-[560px]"
      role="img"
      aria-label="Preview of the ExamForge EXAM question paper workspace and STUDY planner"
    >
      <div
        aria-hidden="true"
        className="absolute -inset-6 rounded-[44px] bg-gradient-to-br from-[#a3a3a3]/20 via-transparent to-[#171717]/10 blur-2xl"
      />

      <div className="relative">
        <div className="landing-mockup-card relative w-[92%] -rotate-[1.5deg] rounded-[24px] border border-[#e5e5e5] bg-[#ffffff] p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f5f5f5] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#171717]">
              <FileText className="h-3 w-3" />
              EXAM
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#a3a3a3]">
              Paper preview
            </span>
          </div>
          <div className="mt-5 border-b border-[#e5e5e5] pb-4">
            <p className="font-serif text-lg font-bold leading-tight text-[#0a0a0a]">
              End Semester Examination
            </p>
            <p className="mt-1 text-xs text-[#737373]">
              Data Structures &amp; Algorithms · CS301
            </p>
          </div>
          <div className="mt-4 space-y-3">
            {[
              { label: "Part A · MCQs", value: "15 × 1" },
              { label: "Part B · Short answers", value: "5 × 5" },
              { label: "Part C · Either / Or", value: "5 × 10" },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-3 text-xs">
                <span className="font-semibold text-[#262626]">{row.label}</span>
                <span className="rounded-md bg-[#f5f5f5] px-2 py-1 font-bold text-[#171717]">
                  {row.value}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-5 flex items-center justify-between gap-3 rounded-xl bg-[#171717] px-3.5 py-2.5 text-[11px] font-semibold text-[#ffffff]">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Answer key included
            </span>
            <span className="rounded bg-white/10 px-2 py-0.5 text-[10px]">PDF · DOCX</span>
          </div>
        </div>

        <div className="-mt-8 ml-auto w-[86%] rotate-[1.5deg] rounded-[24px] border border-[#171717] bg-[#0a0a0a] p-5 text-[#fafafa] sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#a3a3a3]/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#a3a3a3]">
              <CalendarDays className="h-3 w-3" />
              STUDY
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#a3a3a3]">
              Planner preview
            </span>
          </div>
          <p className="mt-5 font-serif text-lg font-bold leading-tight">This week&apos;s study plan</p>
          <p className="mt-1 text-xs text-[#a3a3a3]">Unit 3 · Trees and graphs</p>
          <div className="mt-4 space-y-2.5">
            {[
              { label: "Review concepts", day: "Mon" },
              { label: "Practice quiz", day: "Wed" },
              { label: "Revision session", day: "Fri" },
            ].map((task) => (
              <div
                key={task.label}
                className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5"
              >
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-[#a3a3a3]/40 bg-[#a3a3a3]/10 text-[#a3a3a3]">
                  <Check className="h-3 w-3" />
                </span>
                <span className="min-w-0 flex-1 text-xs font-medium text-[#e5e5e5]">
                  {task.label}
                </span>
                <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#a3a3a3]">
                  {task.day}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap gap-1.5">
            {["Mind map", "Flashcards", "Practice quiz"].map((chip) => (
              <span
                key={chip}
                className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-semibold text-[#a3a3a3]"
              >
                {chip}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="relative z-20 mx-auto mt-5 flex w-fit items-center gap-2 rounded-full border border-[#e5e5e5] bg-[#ffffff]/90 px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#737373] shadow-sm backdrop-blur">
        <Sparkles className="h-3.5 w-3.5 text-[#171717]" />
        One shared syllabus · two workflows
      </div>
    </div>
  );
}

function Hero() {
  const reduceMotion = useReducedMotion();

  return (
    <section className="relative isolate overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="absolute left-[-10rem] top-[-9rem] h-[32rem] w-[32rem] rounded-full bg-[#a3a3a3]/20 blur-3xl" />
        <div className="absolute right-[-13rem] top-[10rem] h-[36rem] w-[36rem] rounded-full bg-[#171717]/10 blur-3xl" />
        <div className="landing-grid absolute inset-x-0 top-0 h-[44rem]" />
      </div>

      {reduceMotion ? null : (
        <>
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute left-[5%] top-[20%] hidden h-16 w-16 rounded-full border border-[#a3a3a3]/40 md:block"
            animate={{ y: [0, -14, 0], rotate: [0, 8, 0] }}
            transition={{ duration: 12, repeat: Infinity, ease: "easeInOut" }}
          />
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute right-[4%] top-[30%] hidden h-3 w-3 rounded-full bg-[#171717]/30 md:block"
            animate={{ y: [0, 12, 0], opacity: [0.4, 0.8, 0.4] }}
            transition={{ duration: 9, repeat: Infinity, ease: "easeInOut" }}
          />
        </>
      )}

      <div className="relative mx-auto grid w-full max-w-7xl gap-14 px-4 pb-20 pt-14 sm:px-6 lg:grid-cols-[1.03fr_0.97fr] lg:items-center lg:gap-10 lg:px-8 lg:pb-28 lg:pt-20">
        <motion.div
          variants={stagger}
          initial={reduceMotion ? false : "hidden"}
          animate={reduceMotion ? undefined : "show"}
        >
          <motion.div variants={reduceMotion ? undefined : fadeUp}>
            <span className="inline-flex items-center gap-2 rounded-full border border-[#d4d4d4] bg-[#f5f5f5]/75 px-4 py-2 text-[10px] font-bold uppercase tracking-[0.22em] text-[#171717] shadow-sm">
              <Sparkles className="h-3.5 w-3.5" />
              AI-powered academic platform
            </span>
          </motion.div>

          <motion.h1
            variants={reduceMotion ? undefined : fadeUp}
            className="mt-6 font-serif text-[clamp(2.7rem,6vw,4.5rem)] font-bold leading-[0.98] tracking-[-0.045em] text-[#0a0a0a]"
          >
            One Syllabus.
            <span className="mt-2 block">Two Smarter</span>
            <span className="relative mt-1 inline-block text-[#171717]">
              Possibilities.
              <svg
                aria-hidden="true"
                className="absolute -bottom-3 left-0 w-full text-[#a3a3a3]"
                viewBox="0 0 260 12"
                fill="none"
              >
                <path
                  d="M3 8.5C70 3 180 2 257 6.5"
                  stroke="currentColor"
                  strokeWidth="4"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          </motion.h1>

          <motion.p
            variants={reduceMotion ? undefined : fadeUp}
            className="mt-7 max-w-xl text-base leading-7 text-[#525252] sm:text-lg sm:leading-8"
          >
            ExamForge brings intelligent examination paper generation and AI-powered
            study planning together in one unified teacher workspace.
          </motion.p>

          <motion.div
            variants={reduceMotion ? undefined : fadeUp}
            className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center"
          >
            <a href="#products" className={PRIMARY_BUTTON}>
              Explore ExamForge
              <ArrowDown className="h-4 w-4 transition-transform group-hover:translate-y-0.5" />
            </a>
            <Link href="/login" className={SECONDARY_BUTTON}>
              <UserRound className="h-4 w-4" />
              Teacher Login
            </Link>
          </motion.div>

          <motion.div
            variants={reduceMotion ? undefined : fadeUp}
            className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-semibold text-[#737373]"
          >
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-[#525252]" />
              Private teacher workspace
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Layers3 className="h-4 w-4 text-[#171717]" />
              One shared syllabus
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4 text-[#525252]" />
              EXAM + STUDY
            </span>
          </motion.div>
        </motion.div>

        <motion.div
          initial={reduceMotion ? false : { opacity: 0, x: 28, y: 10 }}
          animate={{ opacity: 1, x: 0, y: 0 }}
          transition={{ duration: 0.7, delay: 0.12, ease: EASE }}
        >
          <HeroPreview />
        </motion.div>
      </div>
    </section>
  );
}

function ExamProductCard() {
  return (
    <article className="landing-card group relative h-full overflow-hidden rounded-[30px] border border-[#e5e5e5] bg-[#ffffff] p-6 shadow-[0_25px_70px_-48px_rgba(86,55,36,.45)] sm:p-8">
      <div
        aria-hidden="true"
        className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-[#a3a3a3]/15 blur-2xl"
      />
      <div className="relative">
        <div className="flex items-start justify-between gap-4">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#d4d4d4] bg-[#f5f5f5]/70 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-[#171717]">
            <FileText className="h-3.5 w-3.5" />
            EXAM
          </span>
          <span className="font-serif text-5xl font-bold leading-none text-[#e5e5e5]">01</span>
        </div>
        <h3 className="mt-6 font-serif text-2xl font-bold tracking-[-0.03em] text-[#0a0a0a] sm:text-[1.7rem]">
          AI Question Paper Generator
        </h3>
        <p className="mt-3 text-sm leading-6 text-[#737373]">
          Generate structured examination papers from your syllabus with intelligent
          question generation and customizable examination patterns.
        </p>
        <ul className="mt-6 grid gap-x-5 gap-y-3 sm:grid-cols-2">
          {EXAM_FEATURES.map((feature) => (
            <li key={feature} className="flex items-start gap-2 text-sm leading-5 text-[#262626]">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#525252]" />
              {feature}
            </li>
          ))}
        </ul>
        <Link
          href="/dashboard"
          className="mt-8 inline-flex items-center gap-2 rounded-full bg-[#0a0a0a] px-5 py-2.5 text-sm font-semibold text-[#fafafa] transition group-hover:gap-3 hover:bg-[#171717] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#ffffff]"
        >
          Explore EXAM
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </article>
  );
}

function StudyProductCard() {
  return (
    <article className="landing-card landing-card-dark group relative h-full overflow-hidden rounded-[30px] border border-[#171717] bg-[#0a0a0a] p-6 text-[#fafafa] shadow-[0_30px_80px_-45px_rgba(23,19,17,.68)] sm:p-8">
      <div
        aria-hidden="true"
        className="absolute -right-20 -top-20 h-56 w-56 rounded-full bg-[#171717]/35 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="absolute -bottom-24 -left-16 h-56 w-56 rounded-full bg-[#a3a3a3]/10 blur-3xl"
      />
      <div className="relative">
        <div className="flex items-start justify-between gap-4">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#a3a3a3]/20 bg-[#a3a3a3]/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-[#a3a3a3]">
            <GraduationCap className="h-3.5 w-3.5" />
            STUDY
          </span>
          <span className="font-serif text-5xl font-bold leading-none text-white/10">02</span>
        </div>
        <h3 className="mt-6 font-serif text-2xl font-bold tracking-[-0.03em] text-[#fafafa] sm:text-[1.7rem]">
          AI Study and Learning Platform
        </h3>
        <p className="mt-3 text-sm leading-6 text-[#a3a3a3]">
          Transform your syllabus into organized learning plans, interactive mind maps,
          study schedules, and revision strategies.
        </p>
        <ul className="mt-6 grid gap-x-5 gap-y-3 sm:grid-cols-2">
          {STUDY_FEATURES.map((feature) => (
            <li key={feature} className="flex items-start gap-2 text-sm leading-5 text-[#e5e5e5]">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#a3a3a3]" />
              {feature}
            </li>
          ))}
        </ul>
        <Link
          href="/study"
          className="mt-8 inline-flex items-center gap-2 rounded-full bg-[#a3a3a3] px-5 py-2.5 text-sm font-semibold text-[#0a0a0a] transition group-hover:gap-3 hover:bg-[#FFD08A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a3a3a3] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0a0a]"
        >
          Explore STUDY
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </article>
  );
}

function ProductsSection() {
  return (
    <section id="products" className="scroll-mt-24 relative py-20 sm:py-24">
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <SectionHeading
            eyebrow="Two workspaces · one syllabus"
            title="One syllabus. Two smarter ways to use it."
            description="Choose the workflow that matches the moment—build a rigorous exam paper, or turn the same syllabus into a structured study plan."
          />
        </Reveal>

        <StaggerGroup className="mt-12 grid gap-5 lg:grid-cols-2">
          <StaggerItem className="h-full">
            <ExamProductCard />
          </StaggerItem>
          <StaggerItem className="h-full">
            <StudyProductCard />
          </StaggerItem>
        </StaggerGroup>
      </div>
    </section>
  );
}

function FeaturesSection() {
  return (
    <section
      id="features"
      className="scroll-mt-24 border-y border-[#e5e5e5]/80 bg-[#f5f5f5]/55 py-20 sm:py-24"
    >
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <SectionHeading
            eyebrow="Key features"
            title="Everything you need, connected by one syllabus."
            description="EXAM and STUDY are separate workflows, but they share the same academic source—so your work stays consistent from question paper to revision plan."
          />
        </Reveal>

        <StaggerGroup className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PLATFORM_FEATURES.map((feature) => (
            <StaggerItem key={feature.title} className="h-full">
              <article className="landing-card group h-full rounded-[24px] border border-[#e5e5e5] bg-[#ffffff]/90 p-6 shadow-[0_18px_45px_-38px_rgba(86,55,36,.35)]">
                <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[#f5f5f5] text-[#171717] transition-transform duration-300 group-hover:-rotate-3 group-hover:scale-105">
                  <feature.icon className="h-5 w-5" />
                </span>
                <h3 className="mt-5 text-base font-semibold text-[#0a0a0a]">{feature.title}</h3>
                <p className="mt-2 text-sm leading-6 text-[#737373]">{feature.text}</p>
              </article>
            </StaggerItem>
          ))}
        </StaggerGroup>
      </div>
    </section>
  );
}

function HowItWorksSection() {
  return (
    <section id="how-it-works" className="scroll-mt-24 py-20 sm:py-24">
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <SectionHeading
            eyebrow="How ExamForge works"
            title="From syllabus to exam or study plan in four steps."
            description="One extraction system feeds both modules—there is no second upload and no duplicate syllabus."
          />
        </Reveal>

        <StaggerGroup className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step) => (
            <StaggerItem key={step.number} className="h-full">
              <article className="landing-card group relative h-full rounded-[24px] border border-[#e5e5e5] bg-[#ffffff]/85 p-6">
                <div className="flex items-center justify-between gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[#f5f5f5] text-[#171717] transition-transform duration-300 group-hover:scale-105">
                    <step.icon className="h-5 w-5" />
                  </span>
                  <span className="font-serif text-3xl font-bold text-[#e5e5e5]">{step.number}</span>
                </div>
                <h3 className="mt-5 text-base font-semibold text-[#0a0a0a]">{step.title}</h3>
                <p className="mt-2 text-sm leading-6 text-[#737373]">{step.text}</p>
              </article>
            </StaggerItem>
          ))}
        </StaggerGroup>

        <Reveal className="mt-8" delay={0.05}>
          <div className="flex flex-col gap-4 rounded-2xl border border-[#d4d4d4] bg-[#f5f5f5]/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-start gap-3 text-sm leading-6 text-[#525252]">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#171717]" />
              <span>
                <strong className="font-semibold text-[#0a0a0a]">
                  One extraction, both workflows.
                </strong>{" "}
                The same syllabus powers EXAM and STUDY, so teachers never upload it twice.
              </span>
            </p>
            <Link
              href="/login?next=/dashboard"
              className="inline-flex shrink-0 items-center gap-2 rounded-full bg-[#ffffff] px-4 py-2.5 text-sm font-semibold text-[#171717] shadow-sm ring-1 ring-[#d4d4d4] transition hover:bg-[#171717] hover:text-[#ffffff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#f5f5f5]"
            >
              Get Started
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function SyllabusBridge() {
  return (
    <div className="relative overflow-hidden rounded-[32px] border border-[#e5e5e5] bg-[#ffffff] p-6 shadow-[0_30px_80px_-52px_rgba(86,55,36,.45)] sm:p-8">
      <div
        aria-hidden="true"
        className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-[#a3a3a3]/15 blur-2xl"
      />
      <div className="relative">
        <div className="rounded-2xl border border-[#d4d4d4] bg-[#f5f5f5]/60 p-5 text-center">
          <span className="mx-auto grid h-10 w-10 place-items-center rounded-xl bg-[#ffffff] text-[#171717] shadow-sm">
            <BookOpen className="h-5 w-5" />
          </span>
          <p className="mt-3 text-[10px] font-bold uppercase tracking-[0.18em] text-[#171717]">
            Shared syllabus
          </p>
          <p className="mt-1 font-serif text-lg font-bold text-[#0a0a0a]">Extracted once</p>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {["Unit 1", "Unit 2", "Unit 3", "Unit 4", "Unit 5"].map((unit) => (
              <span
                key={unit}
                className="rounded-full border border-[#E8D3C3] bg-[#ffffff]/80 px-2 py-1 text-[10px] font-semibold text-[#737373]"
              >
                {unit}
              </span>
            ))}
          </div>
        </div>

        <div className="mx-auto h-7 w-px border-l border-dashed border-[#171717]/35" />

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-[#e5e5e5] bg-[#f5f5f5]/60 p-4">
            <FileText className="h-5 w-5 text-[#171717]" />
            <p className="mt-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#171717]">
              EXAM
            </p>
            <p className="mt-1 text-sm font-semibold text-[#0a0a0a]">Question papers</p>
            <p className="mt-1 text-xs leading-5 text-[#737373]">
              Patterns, answer keys and exports.
            </p>
          </div>
          <div className="rounded-2xl border border-[#171717] bg-[#0a0a0a] p-4">
            <GraduationCap className="h-5 w-5 text-[#a3a3a3]" />
            <p className="mt-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#a3a3a3]">
              STUDY
            </p>
            <p className="mt-1 text-sm font-semibold text-[#fafafa]">Plans and revision</p>
            <p className="mt-1 text-xs leading-5 text-[#a3a3a3]">
              Planner, notes, quizzes and progress.
            </p>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-center gap-2 rounded-full border border-[#e5e5e5] bg-[#ffffff] px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#737373]">
          <CheckCircle2 className="h-3.5 w-3.5 text-[#525252]" />
          No second upload
        </div>
      </div>
    </div>
  );
}

function AboutSection() {
  return (
    <section
      id="about"
      className="scroll-mt-24 border-y border-[#e5e5e5]/80 bg-[#f5f5f5]/55 py-20 sm:py-24"
    >
      <div className="mx-auto grid w-full max-w-7xl gap-12 px-4 sm:px-6 lg:grid-cols-[1.02fr_0.98fr] lg:items-center lg:px-8">
        <Reveal>
          <SectionHeading
            align="left"
            eyebrow="Built for teachers"
            title="A calmer academic workflow, from syllabus to classroom."
            description="ExamForge keeps examination work and study planning in one private teacher workspace. You bring the syllabus; the platform helps you turn it into the next paper or the next study plan."
          />

          <div className="mt-8 space-y-5">
            {BENEFITS.map((benefit) => (
              <div key={benefit.title} className="flex gap-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[#ffffff] text-[#171717] shadow-sm ring-1 ring-[#e5e5e5]">
                  <benefit.icon className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-[#0a0a0a]">{benefit.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-[#737373]">{benefit.text}</p>
                </div>
              </div>
            ))}
          </div>
        </Reveal>

        <Reveal delay={0.1}>
          <SyllabusBridge />
        </Reveal>
      </div>
    </section>
  );
}

function FinalCta({ signedIn }: { signedIn: boolean }) {
  return (
    <section className="py-20 sm:py-24">
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8">
        <Reveal>
          <div className="relative overflow-hidden rounded-[32px] bg-[#0a0a0a] px-6 py-14 text-center shadow-[0_40px_100px_-60px_rgba(23,19,17,.85)] sm:px-12 sm:py-16">
            <div
              aria-hidden="true"
              className="absolute -left-24 -top-24 h-72 w-72 rounded-full bg-[#171717]/35 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="absolute -bottom-28 -right-16 h-72 w-72 rounded-full bg-[#a3a3a3]/15 blur-3xl"
            />

            <div className="relative mx-auto max-w-3xl">
              <span className="inline-flex items-center gap-2 rounded-full border border-[#a3a3a3]/25 bg-[#a3a3a3]/10 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-[#a3a3a3]">
                <Sparkles className="h-3 w-3" />
                Ready when you are
              </span>
              <h2 className="mt-5 font-serif text-3xl font-bold leading-[1.05] tracking-[-0.04em] text-[#fafafa] sm:text-5xl">
                Start with one syllabus.
                <span className="mt-2 block text-[#a3a3a3]">
                  Open up two smarter workflows.
                </span>
              </h2>
              <p className="mx-auto mt-5 max-w-xl text-sm leading-7 text-[#a3a3a3] sm:text-base">
                Sign in to your private teacher workspace, upload or select a syllabus,
                then choose the EXAM or STUDY path that fits the moment.
              </p>
              <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link
                  href={signedIn ? "/dashboard" : "/login?next=/dashboard"}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#a3a3a3] px-6 py-3.5 text-sm font-semibold text-[#0a0a0a] shadow-[0_18px_40px_-18px_rgba(244,180,94,.7)] transition hover:bg-[#FFD08A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a3a3a3] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0a0a] sm:w-auto"
                >
                  {signedIn ? "Open Workspace" : "Get Started"}
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/study"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/15 bg-white/5 px-6 py-3.5 text-sm font-semibold text-[#fafafa] transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a3a3a3] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0a0a] sm:w-auto"
                >
                  Explore STUDY
                </Link>
              </div>
              <p className="mt-5 inline-flex items-center gap-2 text-xs text-[#a3a3a3]">
                <ShieldCheck className="h-3.5 w-3.5" />
                Existing teacher login · Private workspace
              </p>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function LandingFooter() {
  return (
    <footer className="border-t border-[#e5e5e5] bg-[#f5f5f5]/80">
      <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <Link
              href="/"
              className="inline-flex items-center gap-3 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#f5f5f5]"
              aria-label="ExamForge home"
            >
              <BrandLogo />
              <span>
                <span className="font-serif block text-lg font-black leading-tight tracking-[-0.04em] text-[#0a0a0a]">
                  ExamForge
                </span>
                <span className="block text-[9px] font-bold uppercase tracking-[0.2em] text-[#737373]">
                  AI academic workspace
                </span>
              </span>
            </Link>
            <p className="mt-4 max-w-sm text-sm leading-6 text-[#737373]">
              AI-powered academic platform for examination paper generation and study
              planning. One shared syllabus, two focused workspaces.
            </p>
            <p className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-[#737373]">
              <ShieldCheck className="h-4 w-4 text-[#525252]" />
              Built for authenticated teacher workspaces
            </p>
          </div>

          <nav aria-label="Platform">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#171717]">
              Platform
            </p>
            <ul className="mt-4 space-y-2.5 text-sm text-[#737373]">
              <li>
                <Link href="/dashboard" className="transition hover:text-[#171717]">
                  EXAM workspace
                </Link>
              </li>
              <li>
                <Link href="/study" className="transition hover:text-[#171717]">
                  STUDY studio
                </Link>
              </li>
              <li>
                <a href="#features" className="transition hover:text-[#171717]">
                  Features
                </a>
              </li>
              <li>
                <a href="#about" className="transition hover:text-[#171717]">
                  About
                </a>
              </li>
            </ul>
          </nav>

          <nav aria-label="Account">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#171717]">
              Account
            </p>
            <ul className="mt-4 space-y-2.5 text-sm text-[#737373]">
              <li>
                <Link href="/login" className="transition hover:text-[#171717]">
                  Teacher login
                </Link>
              </li>
              <li>
                <Link href="/dashboard" className="transition hover:text-[#171717]">
                  Dashboard
                </Link>
              </li>
              <li>
                <Link href="/syllabus" className="transition hover:text-[#171717]">
                  My syllabus
                </Link>
              </li>
            </ul>
          </nav>
        </div>

        <div className="mt-10 flex flex-col gap-3 border-t border-[#e5e5e5] pt-6 text-xs text-[#8A8279] sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 ExamForge. Built for teachers.</p>
          <p>Review AI-generated academic content before sharing.</p>
        </div>
      </div>
    </footer>
  );
}

export function LandingPage() {
  const { teacher } = useAuth();

  return (
    <div className="landing-page flex min-h-screen flex-col">
      <LandingNav />
      <main className="flex-1">
        <Hero />
        <ProductsSection />
        <FeaturesSection />
        <HowItWorksSection />
        <AboutSection />
        <FinalCta signedIn={Boolean(teacher)} />
      </main>
      <LandingFooter />
    </div>
  );
}
