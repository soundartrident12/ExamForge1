"use client";

import { BookOpen } from "lucide-react";
import { useStudyDocumentsContext } from "@/components/StudyUi";

export function SavedStudySource({ documentId, units }: { documentId: string; units?: number[] }) {
  const { documents, loading } = useStudyDocumentsContext();
  const document = documents.find((row) => row.document_id === documentId);
  const unitNumbers = [...new Set(units || [])].sort((a, b) => a - b);
  const summary = document?.subject_name || document?.original_filename || (loading ? "Loading syllabus..." : "Original syllabus");
  return (
    <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
      <BookOpen className="size-3.5 shrink-0" aria-hidden />
      <span>Saved material: {summary}{unitNumbers.length ? " / Unit" + (unitNumbers.length === 1 ? " " : "s ") + unitNumbers.join(", ") : ""}</span>
    </div>
  );
}
