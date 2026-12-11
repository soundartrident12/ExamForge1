import { Loader2 } from "lucide-react";
import { Suspense } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { PaperWorkspace } from "@/components/PaperWorkspace";
import { RequireAuth } from "@/components/RequireAuth";
import { Card } from "@/components/ui/card";

function PaperFallback() {
  return (
    <Card className="flex min-h-[420px] flex-col items-center justify-center p-8 text-center">
      <span className="grid size-12 place-items-center rounded-lg bg-muted text-muted-foreground">
        <Loader2 className="size-6 animate-spin" />
      </span>
      <h1 className="mt-4 text-xl font-semibold tracking-tight text-foreground">
        Opening your question paper
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Fetching saved questions and generation status…
      </p>
    </Card>
  );
}

export default function PaperPage() {
  return (
    <RequireAuth>
      <DashboardShell>
        <Suspense fallback={<PaperFallback />}>
          <PaperWorkspace />
        </Suspense>
      </DashboardShell>
    </RequireAuth>
  );
}
