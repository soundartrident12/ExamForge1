"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SyllabusUploadDrawer } from "@/components/syllabus/SyllabusUploadDrawer";
import type { SyllabusUploadOptions } from "@/components/syllabus/shared";

interface SyllabusUploadContextValue {
  openUpload: (options?: SyllabusUploadOptions) => void;
  closeUpload: () => void;
  isOpen: boolean;
}

const SyllabusUploadContext = createContext<SyllabusUploadContextValue | null>(null);

export function SyllabusUploadProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<{
    id: number;
    options: SyllabusUploadOptions;
  } | null>(null);
  const sequence = useRef(0);

  const closeUpload = useCallback(() => setSession(null), []);
  const openUpload = useCallback((options: SyllabusUploadOptions = {}) => {
    sequence.current += 1;
    setSession({ id: sequence.current, options });
  }, []);

  const value = useMemo<SyllabusUploadContextValue>(
    () => ({ openUpload, closeUpload, isOpen: !!session }),
    [openUpload, closeUpload, session],
  );

  return (
    <SyllabusUploadContext.Provider value={value}>
      {children}
      {session ? (
        <SyllabusUploadDrawer
          key={session.id}
          options={session.options}
          onClose={closeUpload}
        />
      ) : null}
    </SyllabusUploadContext.Provider>
  );
}

export function useSyllabusUpload(): SyllabusUploadContextValue {
  const context = useContext(SyllabusUploadContext);
  if (!context) {
    throw new Error("useSyllabusUpload must be used inside SyllabusUploadProvider");
  }
  return context;
}
