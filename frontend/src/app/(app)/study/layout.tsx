"use client";

import { StudySelectionProvider } from "@/context/StudySelectionContext";
import { StudyDocumentsProvider } from "@/components/StudyUi";
import { RequireAuth } from "@/components/RequireAuth";
import { useAuth } from "@/components/AuthProvider";
import type { ReactNode } from "react";

export default function StudyLayout({ children }: { children: ReactNode }) {
  const { teacher } = useAuth();
  return (
    <RequireAuth>
      {teacher && (
        <StudyDocumentsProvider key={teacher.id} value={[]}>
          <StudySelectionProvider userId={teacher.id}>{children}</StudySelectionProvider>
        </StudyDocumentsProvider>
      )}
    </RequireAuth>
  );
}
