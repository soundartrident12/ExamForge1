"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ApiError, getCurrentTeacher, loginTeacher, logoutTeacher, registerTeacher } from "@/lib/api";
import type { Teacher } from "@/lib/types";

interface AuthContextValue {
  teacher: Teacher | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<Teacher>;
  signUp: (input: {
    email: string;
    password: string;
    full_name?: string;
  }) => Promise<Teacher>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  setTeacher: (teacher: Teacher | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [teacher, setTeacher] = useState<Teacher | null>(null);
  const [loading, setLoading] = useState(true);

  const readCurrentTeacher = useCallback(async (): Promise<Teacher | null> => {
    try {
      return await getCurrentTeacher();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        // No active session. This is the normal signed-out state, not a failure.
        return null;
      }
      if (process.env.NODE_ENV === "development") {
        console.error("[auth] Teacher session check failed.", error);
      }
      return null;
    }
  }, []);

  const refresh = useCallback(async () => {
    setTeacher(await readCurrentTeacher());
  }, [readCurrentTeacher]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const current = await readCurrentTeacher();
      if (cancelled) return;
      setTeacher(current);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [readCurrentTeacher]);

  const signIn = useCallback(async (email: string, password: string) => {
    const result = await loginTeacher(email, password);
    setTeacher(result);
    return result;
  }, []);

  const signUp = useCallback(
    async (input: { email: string; password: string; full_name?: string }) => {
      const result = await registerTeacher(input);
      setTeacher(result);
      return result;
    },
    [],
  );

  const signOut = useCallback(async () => {
    try {
      await logoutTeacher();
    } finally {
      if (teacher) {
        try { sessionStorage.removeItem("examforge:study-selection:v2:" + teacher.id); } catch { /* Storage is optional. */ }
      }
      setTeacher(null);
    }
  }, [teacher]);

  const value = useMemo(
    () => ({ teacher, loading, signIn, signUp, signOut, refresh, setTeacher }),
    [teacher, loading, signIn, signUp, signOut, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside an AuthProvider");
  }
  return context;
}
