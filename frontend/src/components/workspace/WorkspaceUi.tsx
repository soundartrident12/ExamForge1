"use client";

import { AlertTriangle, Loader2, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export function SourceBadge({
  source,
  className,
}: {
  source: "ai" | "syllabus";
  className?: string;
}) {
  return (
    <Badge
      variant={source === "ai" ? "default" : "muted"}
      className={cn("gap-1 text-[10px]", className)}
    >
      {source === "ai" ? <Sparkles /> : null}
      {source === "ai" ? "AI generated" : "Syllabus extract"}
    </Badge>
  );
}

export function PanelNotice({
  tone = "error",
  children,
}: {
  tone?: "error" | "info";
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={cn(
        "flex items-start gap-2 rounded-md border p-3 text-xs leading-5",
        tone === "error"
          ? "border-destructive/20 bg-destructive/5 text-destructive"
          : "border-border bg-muted/40 text-muted-foreground",
      )}
    >
      {tone === "error" ? (
        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      ) : null}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function EmptyPanel({
  title,
  description,
  action,
  icon: Icon = Sparkles,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  icon?: typeof Sparkles;
}) {
  return (
    <div className="rounded-lg border border-dashed border-border bg-muted/20 px-4 py-8 text-center">
      <span className="mx-auto grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-4" />
      </span>
      <p className="mt-3 text-sm font-semibold text-foreground">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
        {description}
      </p>
      {action ? <div className="mt-3 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function PanelLoading({ label }: { label: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
      <Loader2 className="size-4 animate-spin" />
      {label}
    </div>
  );
}

export const workspaceSelectClass =
  "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-xs font-medium text-foreground shadow-xs outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20";

export const workspaceTextareaClass =
  "w-full resize-none rounded-md border border-input bg-background px-3 py-2.5 text-sm leading-6 text-foreground shadow-xs outline-none transition placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20";

export function ScopeGate({ children }: { children?: ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-muted/30 p-4">
      <p className="text-sm font-semibold text-foreground">
        Choose your syllabus scope first
      </p>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Select at least one topic in the scope tree above. Every AI tool and the
        paper generator uses only the selected topics.
      </p>
      {children}
    </div>
  );
}
