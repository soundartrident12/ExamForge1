"use client";

import {
  Brain,
  FileText,
  GraduationCap,
  Headphones,
  Layers,
  ListChecks,
  MessageCircleQuestion,
  NotebookPen,
  Presentation,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import type {
  DocumentOutline,
  DocumentResponse,
} from "@/lib/types";
import {
  scopeFromSelection,
  type WorkspaceSelection,
} from "@/lib/workspace";
import { AudioPanel } from "./AudioPanel";
import { PaperPanel } from "./PaperPanel";
import { SlidesPanel } from "./SlidesPanel";
import { TutorPanel } from "./TutorPanel";
import { ScopeGate } from "./WorkspaceUi";
import { cn } from "@/lib/utils";

type ToolId = "tutor" | "audio" | "slides" | "paper" | "learn";

const TOOLS: Array<{
  id: ToolId;
  label: string;
  icon: typeof MessageCircleQuestion;
}> = [
  { id: "tutor", label: "Tutor", icon: MessageCircleQuestion },
  { id: "audio", label: "Audio", icon: Headphones },
  { id: "slides", label: "Slides", icon: Presentation },
  { id: "paper", label: "Paper", icon: FileText },
  { id: "learn", label: "Learn", icon: GraduationCap },
];

const STUDY_TOOLS = [
  {
    href: "/study/mind-maps",
    label: "Mind map",
    description: "Explore and edit an interactive map of units, topics and subtopics.",
    icon: Brain,
  },
  {
    href: "/study/flashcards",
    label: "Flashcards",
    description: "Review active-recall cards and mark the ones you already know.",
    icon: Layers,
  },
  {
    href: "/study/quizzes",
    label: "Practice quiz",
    description: "Answer MCQs with explanations and track your scores over time.",
    icon: ListChecks,
  },
  {
    href: "/study/notes",
    label: "Smart notes",
    description: "Turn selected topics into structured revision notes.",
    icon: NotebookPen,
  },
];

export function AIToolsPanel({
  document,
  outline,
  selection,
  onJumpToPage,
}: {
  document: DocumentResponse;
  outline: DocumentOutline;
  selection: WorkspaceSelection;
  onJumpToPage: (page: number) => void;
}) {
  const [active, setActive] = useState<ToolId>("tutor");
  const scope = useMemo(
    () => scopeFromSelection(outline, selection),
    [outline, selection],
  );
  const hasScope = scope.selected_units.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-white">
      <div
        role="tablist"
        aria-label="AI study tools"
        className="flex shrink-0 overflow-x-auto border-b border-border px-1"
      >
        {TOOLS.map((tool) => {
          const selected = active === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActive(tool.id)}
              className={cn(
                "flex min-h-10 shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2 text-[11px] font-semibold transition",
                selected
                  ? "border-foreground text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              <tool.icon className="size-3.5" />
              {tool.label}
            </button>
          );
        })}
      </div>

      <div className="min-h-0 flex-1">
        {active === "learn" ? (
          <div className="h-full overflow-y-auto overscroll-contain p-3">
            <div className="rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-sm font-semibold text-foreground">Study tools</p>
              <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
                Open the existing study tools built on the same extracted
                syllabus. Your study history and progress stay independent from
                exam paper generation.
              </p>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              {STUDY_TOOLS.map((tool) => (
                <Link
                  key={tool.href}
                  href={tool.href}
                  className="group flex items-start gap-2 rounded-md border border-border bg-background p-3 transition hover:bg-accent"
                >
                  <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground transition group-hover:bg-white group-hover:text-foreground">
                    <tool.icon className="size-3.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold text-foreground">
                      {tool.label}
                    </span>
                    <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">
                      {tool.description}
                    </span>
                  </span>
                </Link>
              ))}
            </div>
            <p className="mt-3 text-[10px] leading-4 text-muted-foreground">
              Looking for plans and revision schedules?{" "}
              <Link href="/study" className="font-semibold underline">
                Open the study overview
              </Link>
              .
            </p>
          </div>
        ) : !hasScope ? (
          <div className="h-full overflow-y-auto p-3">
            <ScopeGate />
          </div>
        ) : active === "tutor" ? (
          <TutorPanel
            document={document}
            scope={scope}
            onJumpToPage={onJumpToPage}
          />
        ) : active === "audio" ? (
          <AudioPanel document={document} scope={scope} />
        ) : active === "slides" ? (
          <SlidesPanel document={document} scope={scope} />
        ) : (
          <PaperPanel
            document={document}
            outline={outline}
            selection={selection}
            scope={scope}
          />
        )}
      </div>
    </div>
  );
}
