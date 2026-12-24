"use client";

import { ArrowRight, BookOpen, ClipboardList, Loader2, ShieldCheck, UserRound, LogOut } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/components/AuthProvider";
import { RequireAuth } from "@/components/RequireAuth";
import { DashboardShell } from "@/components/DashboardShell";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const WORKSPACE_CARDS = [
  {
    id: "exam",
    title: "Exam Workspace",
    description: "Create and manage AI-powered question papers and assessment materials.",
    icon: ClipboardList,
    iconBg: "bg-[#fef3c7] text-[#b45309]",
    features: [
      "Question Paper Generation",
      "Answer Key Generation",
      "Difficulty Level Selection",
      "PDF and Word Export",
    ],
    href: "/dashboard",
    buttonText: "Enter Exam Workspace →",
  },
  {
    id: "study",
    title: "Study Workspace",
    description: "Generate teaching materials and simplify academic preparation with AI-powered tools.",
    icon: BookOpen,
    iconBg: "bg-[#e0e7ff] text-[#3730a3]",
    features: [
      "AI Study Notes",
      "Study Plan",
      "Smart Revision",
      "Mind Maps",
      "Flashcards",
      "Practice Quiz",
      "AI Video Generation",
    ],
    href: "/study",
    buttonText: "Enter Study Workspace →",
  },
];

function WorkspaceCard({ card }: { card: typeof WORKSPACE_CARDS[0] }) {
  const Icon = card.icon;

  return (
    <Link
      href={card.href}
      className={cn(
        "group relative flex flex-col h-full overflow-hidden rounded-[24px] border border-[#e5e5e5] bg-white p-6 sm:p-8 transition hover:border-[#171717]/50 hover:shadow-[0_20px_40px_-12px_rgba(86,55,36,.25)]"
      )}
    >
      <div
        aria-hidden="true"
        className="absolute -top-4 -right-4 h-24 w-24 rounded-full bg-gradient-to-br from-transparent via-current/10 to-transparent blur-2xl"
        style={{ opacity: 0.6 }}
      />
      <div className="relative flex flex-col h-full">
        <div className="flex items-start justify-between gap-4">
          <span className={cn(
            "inline-flex items-center gap-2 shrink-0 rounded-full px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.18em]",
            card.iconBg
          )}>
            <Icon className="h-3.5 w-3.5" />
            {card.id.toUpperCase()}
          </span>
          <span className="font-serif text-5xl font-bold leading-none text-[#e5e5e5]">01</span>
        </div>
        <h3 className="mt-6 font-serif text-2xl font-bold tracking-[-0.03em] text-[#0a0a0a] sm:text-[1.7rem]">
          {card.title}
        </h3>
        <p className="mt-3 text-sm leading-6 text-[#737373]">
          {card.description}
        </p>
        <ul className="mt-6 flex-1 grid gap-x-5 gap-y-3 sm:grid-cols-2">
          {card.features.map((feature) => (
            <li key={feature} className="flex items-start gap-2 text-sm leading-5 text-[#262626]">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#525252]" />
              {feature}
            </li>
          ))}
        </ul>
        <Button
          asChild
          className="mt-8 inline-flex items-center justify-center gap-2 rounded-full bg-[#0a0a0a] px-5 py-2.5 text-sm font-semibold text-[#fafafa] transition group-hover:gap-3 hover:bg-[#171717] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-2 focus-visible:ring-offset-[#ffffff]"
        >
          <span>
            {card.buttonText}
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </span>
        </Button>
      </div>
    </Link>
  );
}

function WorkspaceSelectionPage() {
  const { teacher, loading } = useAuth();

  if (loading) {
    return (
      <DashboardShell title="Choose Your Workspace">
        <div className="flex items-center justify-center h-[60vh]">
          <Loader2 className="size-8 animate-spin text-muted-foreground" />
        </div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell title="Choose Your Workspace" description="Select how you would like to work today.">
      <div className="mx-auto w-full max-w-5xl space-y-8">
        <div className="text-center">
          <h1 className="font-serif text-3xl font-bold tracking-[-0.04em] text-[#0a0a0a] sm:text-4xl">
            Choose Your Workspace
          </h1>
          <p className="mt-4 text-base leading-7 text-[#737373] max-w-2xl mx-auto">
            Select how you would like to work today. Both workspaces share your syllabus and teacher account.
          </p>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          {WORKSPACE_CARDS.map((card) => (
            <WorkspaceCard key={card.id} card={card} />
          ))}
        </div>

        <div className="flex items-center justify-between pt-4 border-t border-[#e5e5e5]">
          <div className="flex items-center gap-3 text-sm text-[#737373]">
            <UserRound className="size-4" />
            <span>Signed in as <strong className="text-[#171717]">{teacher?.full_name || teacher?.email}</strong></span>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/api/auth/logout">
              <LogOut className="size-3.5" />
              Logout
            </Link>
          </Button>
        </div>
      </div>
    </DashboardShell>
  );
}

export default function WorkspacePage() {
  return (
    <RequireAuth>
      <WorkspaceSelectionPage />
    </RequireAuth>
  );
}