"use client";

import {
  ArrowRight,
  BookOpen,
  FilePlus2,
  Files,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { DashboardShell } from "@/components/DashboardShell";
import { RecentPapers } from "@/components/RecentPapers";
import { RequireAuth } from "@/components/RequireAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { getDocuments, getPapers } from "@/lib/api";
import type { DocumentResponse, PaperSummary } from "@/lib/types";

const quickLinks = [
  {
    href: "/dashboard/create",
    label: "Create a question paper",
    description: "Upload a syllabus, select topics and configure the pattern.",
    icon: FilePlus2,
  },
  {
    href: "/papers",
    label: "Browse your papers",
    description: "Open, download, duplicate or remove previous papers.",
    icon: Files,
  },
  {
    href: "/syllabus",
    label: "Syllabus library",
    description: "Review the source PDFs saved in your private workspace.",
    icon: BookOpen,
  },
  {
    href: "/patterns",
    label: "Paper patterns",
    description: "Reuse your preferred question counts and marking scheme.",
    icon: SlidersHorizontal,
  },
];

export default function DashboardPage() {
  const { teacher } = useAuth();
  const [papers, setPapers] = useState<PaperSummary[]>([]);
  const [documents, setDocuments] = useState<DocumentResponse[]>([]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getPapers(100), getDocuments(100)])
      .then(([paperRows, documentRows]) => {
        if (!cancelled) {
          setPapers(paperRows);
          setDocuments(documentRows);
        }
      })
      .catch(() => {
        // The RecentPapers panel reports its own API errors.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const readyPapers = papers.filter((paper) => paper.status === "ready").length;
  const stats = [
    { label: "Total papers", value: papers.length, icon: Files },
    { label: "Ready to use", value: readyPapers, icon: ShieldCheck },
    { label: "Syllabus files", value: documents.length, icon: BookOpen },
    { label: "Files generated", value: readyPapers * 4, icon: Sparkles },
  ];

  return (
    <RequireAuth>
      <DashboardShell
        title="Dashboard"
        description="Create, review and download examination papers from one private workspace."
        actions={
          <Button asChild>
            <Link href="/dashboard/create">
              <FilePlus2 />
              Create paper
            </Link>
          </Button>
        }
      >
        <Card>
          <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div>
              <Badge variant="muted" className="mb-2">
                <ShieldCheck />
                Private workspace
              </Badge>
              <h2 className="text-xl font-semibold tracking-tight text-foreground">
                Good to see you, {teacher?.full_name?.split(" ")[0] || "teacher"}.
              </h2>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
                Everything is configured per paper. Start with a syllabus, choose
                the topics you need and set the question pattern before generating.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button asChild variant="outline">
                <Link href="/patterns">Manage patterns</Link>
              </Button>
              <Button asChild variant="ghost" className="hidden sm:inline-flex">
                <Link href="/syllabus">
                  Syllabus
                  <ArrowRight />
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>

        <section className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map((item) => (
            <Card key={item.label} className="stat-card">
              <CardContent className="flex items-center justify-between gap-4 p-5">
                <div>
                  <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">
                    {item.label}
                  </p>
                  <p className="mt-2 text-3xl font-semibold tracking-tight text-foreground">
                    {item.value}
                  </p>
                </div>
                <span className="grid size-10 place-items-center rounded-lg bg-muted text-muted-foreground">
                  <item.icon className="size-5" />
                </span>
              </CardContent>
            </Card>
          ))}
        </section>

        <div className="mt-6 grid gap-4 lg:grid-cols-[1fr_1.1fr]">
          <Card>
            <CardHeader>
              <CardTitle>Quick actions</CardTitle>
              <CardDescription>Everything you need for your next paper.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              {quickLinks.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group flex items-start gap-3 rounded-lg border border-transparent p-3 transition hover:border-border hover:bg-muted/50"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-white text-muted-foreground transition group-hover:bg-foreground group-hover:text-background">
                    <item.icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-foreground">
                      {item.label}
                    </span>
                    <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">
                      {item.description}
                    </span>
                  </span>
                  <ArrowRight className="mt-2 size-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
                </Link>
              ))}
            </CardContent>
          </Card>

          <div>
            <RecentPapers embedded />
          </div>
        </div>
      </DashboardShell>
    </RequireAuth>
  );
}
