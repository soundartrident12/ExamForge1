"use client";

import { StudySelectionProvider } from "@/context/StudySelectionContext";
import { StudyDocumentsProvider, useStudyDocumentsContext } from "@/components/StudyUi";
import { StudyLoading } from "@/components/StudyUi";
import { StudyError } from "@/components/StudyUi";
import { ReactNode } from "react";

interface StudyLayoutProps {
  children: ReactNode;
}

// Inner component that uses the context
function StudyLayoutContent({ children }: { children: ReactNode }) {
  const { loading, error } = useStudyDocumentsContext();

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <StudyLoading label="Loading study workspace…" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <StudyError message={error} />
      </div>
    );
  }

  return <>{children}</>;
}

interface StudyLayoutProps {
  children: ReactNode;
}

export default function StudyLayout({ children }: StudyLayoutProps) {
  return (
    <StudySelectionProvider>
      <StudyDocumentsProvider value={[]}>
        <StudyLayoutContent>{children}</StudyLayoutContent>
      </StudyDocumentsProvider>
    </StudySelectionProvider>
  );
}