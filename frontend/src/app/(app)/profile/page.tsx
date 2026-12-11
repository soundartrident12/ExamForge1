"use client";

import {
  CalendarDays,
  Mail,
  Loader2,
  Save,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { useAuth } from "@/components/AuthProvider";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateProfile } from "@/lib/api";

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ProfileContent() {
  const { teacher, setTeacher } = useAuth();
  const { pushToast } = useToast();
  const [fullName, setFullName] = useState(teacher?.full_name || "");
  const [email, setEmail] = useState(teacher?.email || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await updateProfile({
        full_name: fullName.trim() || null,
        email: email.trim(),
      });
      setTeacher(updated);
      pushToast("Profile updated.", "success");
    } catch (saveError) {
      setError(
        saveError instanceof Error ? saveError.message : "Could not update profile.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (!teacher) return null;

  const displayName = teacher.full_name?.trim() || "Unnamed teacher";
  const initial = displayName.slice(0, 1).toUpperCase();

  return (
    <DashboardShell
      title="Profile"
      description="Your teacher identity is used on the dashboard and to keep every paper private to your account."
    >
      <div className="grid gap-4 lg:grid-cols-[1.1fr_0.9fr]">
        <Card>
          <CardHeader>
            <CardTitle>Account details</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="full-name">Full name</Label>
                <div className="relative">
                  <UserRound className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="full-name"
                    className="pl-9"
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    placeholder="Prof. A. Teacher"
                    autoComplete="name"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="email">Email</Label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="email"
                    required
                    type="email"
                    className="pl-9"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email"
                  />
                </div>
              </div>

              {error ? (
                <p
                  role="alert"
                  className="rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive"
                >
                  {error}
                </p>
              ) : null}

              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : <Save />}
                Save profile
              </Button>
            </form>
          </CardContent>
        </Card>

        <aside className="space-y-3">
          <Card className="overflow-hidden">
            <div className="bg-foreground p-5 text-background">
              <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-background/60">
                Teacher account
              </p>
              <div className="mt-3 flex items-center gap-3">
                <Avatar className="size-10 bg-background text-foreground">
                  {initial}
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold tracking-tight">
                    {displayName}
                  </p>
                  <p className="truncate text-xs text-background/60">
                    {teacher.email}
                  </p>
                </div>
              </div>
            </div>
            <CardContent className="space-y-2.5 pt-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <CalendarDays className="size-3.5" />
                  Member since
                </span>
                <span className="font-medium text-foreground">
                  {formatDate(teacher.created_at)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Last sign-in</span>
                <span className="font-medium text-foreground">
                  {formatDate(teacher.last_login_at)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Default difficulty</span>
                <span className="font-medium text-foreground">
                  {teacher.default_difficulty}
                </span>
              </div>
            </CardContent>
          </Card>
          <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 p-4 text-xs leading-5 text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" />
            Papers, syllabus uploads, answer keys and saved patterns are enforced
            server-side to belong only to your account.
          </div>
        </aside>
      </div>
    </DashboardShell>
  );
}

export default function ProfilePage() {
  return (
    <RequireAuth>
      <ProfileContent />
    </RequireAuth>
  );
}
