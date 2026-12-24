import { UploadDashboard } from "@/components/UploadDashboard";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";

export default function CreateQuestionPaperPage() {
  return (
    <RequireAuth>
      <DashboardShell
        academic
        title="Create Question Paper"
        description="Select a syllabus from your library, choose the units and topics you need, then configure the question pattern."
      >
        <UploadDashboard />
      </DashboardShell>
    </RequireAuth>
  );
}
