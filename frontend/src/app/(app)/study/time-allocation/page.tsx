import { StudySelectionBar } from "@/components/study-selection/StudySelectionBar";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { TimeBudgetPanel } from "@/components/TimeBudgetPanel";

export default function Page() {
  return (
    <RequireAuth>
      <DashboardShell title="Study time budget" description="Allocate your study hours across syllabus topics.">
        <StudySelectionBar />
        <TimeBudgetPanel />
      </DashboardShell>
    </RequireAuth>
  );
}
