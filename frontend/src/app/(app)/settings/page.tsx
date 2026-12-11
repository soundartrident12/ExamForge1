"use client";

import {
  KeyRound,
  Loader2,
  Monitor,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  changePassword,
  getSessions,
  revokeSession,
  updateProfile,
} from "@/lib/api";
import type { AuthSession, Difficulty } from "@/lib/types";

const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50";

function formatDate(value: string): string {
  return new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function SettingsContent() {
  const { teacher, setTeacher } = useAuth();
  const { pushToast } = useToast();

  const [institution, setInstitution] = useState(
    teacher?.default_institution_name || "",
  );
  const [examTitle, setExamTitle] = useState(teacher?.default_exam_title || "");
  const [duration, setDuration] = useState(
    teacher?.default_duration || "3 Hours",
  );
  const [difficulty, setDifficulty] = useState<Difficulty>(
    teacher?.default_difficulty || "Balanced",
  );
  const [savingDefaults, setSavingDefaults] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);

  const [sessions, setSessions] = useState<AuthSession[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      setSessions(await getSessions());
    } catch {
      // Sessions list is best-effort.
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rows = await getSessions();
        if (!cancelled) setSessions(rows);
      } catch {
        // Sessions list is best-effort.
      } finally {
        if (!cancelled) setLoadingSessions(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSaveDefaults(event: React.FormEvent) {
    event.preventDefault();
    if (savingDefaults) return;
    setSavingDefaults(true);
    try {
      const updated = await updateProfile({
        default_institution_name: institution.trim() || null,
        default_exam_title: examTitle.trim() || null,
        default_duration: duration.trim() || "3 Hours",
        default_difficulty: difficulty,
      });
      setTeacher(updated);
      pushToast("Defaults saved for new papers.", "success");
    } catch (saveError) {
      pushToast(
        saveError instanceof Error ? saveError.message : "Could not save defaults.",
        "error",
      );
    } finally {
      setSavingDefaults(false);
    }
  }

  async function handleChangePassword(event: React.FormEvent) {
    event.preventDefault();
    if (savingPassword) return;
    if (newPassword.length < 8) {
      pushToast("Use at least 8 characters for the new password.", "error");
      return;
    }
    if (newPassword !== confirmPassword) {
      pushToast("The new passwords do not match.", "error");
      return;
    }
    setSavingPassword(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      pushToast("Password changed. Other sessions were signed out.", "success");
      await loadSessions();
    } catch (passwordError) {
      pushToast(
        passwordError instanceof Error
          ? passwordError.message
          : "Could not change the password.",
        "error",
      );
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleRevoke(session: AuthSession) {
    if (session.current) return;
    if (!window.confirm("Sign out that device?")) return;
    try {
      await revokeSession(session.id);
      setSessions((current) => current.filter((row) => row.id !== session.id));
      pushToast("Session signed out.", "success");
    } catch (revokeError) {
      pushToast(
        revokeError instanceof Error ? revokeError.message : "Could not sign out.",
        "error",
      );
    }
  }

  return (
    <DashboardShell
      title="Settings"
      description="Defaults apply to new papers. You can still override them while creating each paper. Account security is enforced by the backend."
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <ShieldCheck className="size-4 text-muted-foreground" />
              Paper defaults
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSaveDefaults} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="institution">Institution name</Label>
                <Input
                  id="institution"
                  value={institution}
                  onChange={(event) => setInstitution(event.target.value)}
                  placeholder="University Examination Cell"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="exam-title">Exam title</Label>
                <Input
                  id="exam-title"
                  value={examTitle}
                  onChange={(event) => setExamTitle(event.target.value)}
                  placeholder="End Semester Examination"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="duration">Duration</Label>
                  <Input
                    id="duration"
                    value={duration}
                    onChange={(event) => setDuration(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="difficulty">Difficulty</Label>
                  <select
                    id="difficulty"
                    className={selectClass}
                    value={difficulty}
                    onChange={(event) =>
                      setDifficulty(event.target.value as Difficulty)
                    }
                  >
                    <option value="Easy">Easy</option>
                    <option value="Balanced">Balanced</option>
                    <option value="Hard">Hard</option>
                  </select>
                </div>
              </div>
              <Button type="submit" disabled={savingDefaults}>
                {savingDefaults ? <Loader2 className="animate-spin" /> : <Save />}
                Save defaults
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <KeyRound className="size-4 text-muted-foreground" />
              Change password
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleChangePassword} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="current-password">Current password</Label>
                <Input
                  id="current-password"
                  required
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-password">New password</Label>
                <Input
                  id="new-password"
                  required
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  placeholder="At least 8 characters"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="confirm-password">Confirm new password</Label>
                <Input
                  id="confirm-password"
                  required
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                />
              </div>
              <Button type="submit" variant="outline" disabled={savingPassword}>
                {savingPassword ? <Loader2 className="animate-spin" /> : <KeyRound />}
                Update password
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="min-w-0 lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Monitor className="size-4 text-muted-foreground" />
              Active sessions
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Sessions are stored server-side and can be revoked individually.
            </p>
          </CardHeader>
          <CardContent>
            {loadingSessions ? (
              <div className="space-y-2">
                {[1, 2].map((item) => (
                  <div
                    key={item}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"
                  >
                    <div className="flex-1 space-y-2">
                      <Skeleton className="h-3.5 w-2/3" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                    <Skeleton className="h-8 w-20" />
                  </div>
                ))}
              </div>
            ) : sessions.length === 0 ? (
              <p className="text-sm text-muted-foreground">No active sessions found.</p>
            ) : (
              <ul className="divide-y divide-border">
                {sessions.map((session) => (
                  <li
                    key={session.id}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                        <span className="min-w-0 max-w-full truncate">
                          {(session.user_agent || "Unknown device").slice(0, 90)}
                        </span>
                        {session.current ? (
                          <Badge variant="muted" className="shrink-0">
                            This device
                          </Badge>
                        ) : null}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Started {formatDate(session.created_at)} · expires{" "}
                        {formatDate(session.expires_at)}
                        {session.ip_address ? ` · ${session.ip_address}` : ""}
                      </p>
                    </div>
                    {!session.current ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleRevoke(session)}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 />
                        Sign out
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardShell>
  );
}

export default function SettingsPage() {
  return (
    <RequireAuth>
      <SettingsContent />
    </RequireAuth>
  );
}
