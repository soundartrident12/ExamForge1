import { StudySelectionBar } from "@/components/study-selection/StudySelectionBar";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { StudyTimetablePanel } from "@/components/StudyTimetablePanel";

export default function Page() {
  return (
    <RequireAuth>
      <DashboardShell title="Study timetable" description="Organize your study sessions with start times and breaks.">
        <StudySelectionBar />
        <StudyTimetablePanel />
      </DashboardShell>
    </RequireAuth>
  );
}
