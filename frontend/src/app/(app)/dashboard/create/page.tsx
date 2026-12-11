import { UploadDashboard } from "@/components/UploadDashboard";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";

export default function CreateQuestionPaperPage() {
  return (
    <RequireAuth>
      <DashboardShell
        title="Create Question Paper"
        description="Upload a syllabus PDF, select the units and topics you need, then configure the question pattern."
      >
        <UploadDashboard />
      </DashboardShell>
    </RequireAuth>
  );
}
