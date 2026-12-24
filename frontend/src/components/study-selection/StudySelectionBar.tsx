"use client";

import { BookOpen, Pencil } from "lucide-react";
import { useState } from "react";
import { Sheet, SheetTrigger } from "@/components/ui/sheet";
import { useStudySelection } from "@/context/StudySelectionContext";
import { StudySelectionDrawer } from "@/components/study-selection/StudySelectionDrawer";

export function StudySelectionBar() {
  const selection = useStudySelection();
  const [open, setOpen] = useState(false);
  const [draftVersion, setDraftVersion] = useState(0);
  const summary = selection.valid ? selection.documentSubject + " / " + selection.summary :
    selection.loading ? "Restoring study selection..." : "Select your syllabus and topics";
  return (
    <Sheet open={open} onOpenChange={(next) => {
      if (next) setDraftVersion((version) => version + 1);
      setOpen(next);
    }}>
      <div className="mb-4 flex min-h-[52px] w-full items-center justify-between gap-3 rounded-[10px] border border-[#EEDCA4] bg-[#FFF3CD] px-4 py-3 text-sm font-medium text-[#384354]">
        <div className="flex min-w-0 items-center gap-3">
          <BookOpen className="size-5 shrink-0" aria-hidden />
          <span className="truncate" title={summary}>{summary}</span>
        </div>
        <SheetTrigger className="inline-flex shrink-0 items-center gap-2 rounded-md border border-[#EEDCA4] bg-white/70 px-3 py-1.5 text-sm font-semibold text-[#384354] hover:bg-white focus-visible:outline-2 focus-visible:outline-blue-600">
          <Pencil className="size-3.5" aria-hidden /> {selection.valid ? "Change" : "Select"}
        </SheetTrigger>
      </div>
      {draftVersion > 0 && <StudySelectionDrawer key={draftVersion} open={open} onApply={() => setOpen(false)} />}
    </Sheet>
  );
}
