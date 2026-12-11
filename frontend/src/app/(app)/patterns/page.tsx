"use client";

import {
  AlertTriangle,
  Loader2,
  Pencil,
  Plus,
  SlidersHorizontal,
  Star,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import {
  PatternEditor,
  defaultPatternFor,
  patternToRows,
  patternTotals,
  type PatternMap,
} from "@/components/PatternEditor";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  createPattern,
  deletePattern,
  getPatterns,
  updatePattern,
} from "@/lib/api";
import type { Difficulty, SavedPattern } from "@/lib/types";

const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:opacity-50";

const ALL_UNITS = [1, 2, 3, 4, 5];

function PatternsContent() {
  const { pushToast } = useToast();
  const [patterns, setPatterns] = useState<SavedPattern[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("My pattern");
  const [duration, setDuration] = useState("3 Hours");
  const [difficulty, setDifficulty] = useState<Difficulty>("Balanced");
  const [isDefault, setIsDefault] = useState(false);
  const [pattern, setPattern] = useState<PatternMap>(() =>
    defaultPatternFor(ALL_UNITS),
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPatterns(await getPatterns());
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Could not load patterns.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const rows = await getPatterns();
        if (!controller.signal.aborted) setPatterns(rows);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(
            loadError instanceof Error ? loadError.message : "Could not load patterns.",
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => {
      controller.abort();
    };
  }, []);

  function resetForm() {
    setEditingId(null);
    setName("My pattern");
    setDuration("3 Hours");
    setDifficulty("Balanced");
    setIsDefault(false);
    setPattern(defaultPatternFor(ALL_UNITS));
  }

  function startEdit(item: SavedPattern) {
    setEditingId(item.id);
    setName(item.name);
    setDuration(item.duration);
    setDifficulty(item.difficulty);
    setIsDefault(item.is_default);
    const map: PatternMap = {};
    ALL_UNITS.forEach((unit) => {
      const row = item.per_unit.find((entry) => entry.unit_number === unit);
      map[unit] = {
        unit_number: unit,
        mcq_count: row?.mcq_count ?? 0,
        short_count: row?.short_count ?? 0,
        essay_pair_count: row?.essay_pair_count ?? 0,
      };
    });
    setPattern(map);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const rows = patternToRows(pattern);
    if (!name.trim()) {
      pushToast("Give the pattern a name.", "error");
      return;
    }
    const totals = patternTotals(pattern);
    if (totals.questions === 0) {
      pushToast("Add at least one question to the pattern.", "error");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        duration: duration.trim() || "3 Hours",
        difficulty,
        per_unit: rows,
        is_default: isDefault,
      };
      if (editingId) {
        await updatePattern(editingId, payload);
        pushToast("Pattern updated.", "success");
      } else {
        await createPattern(payload);
        pushToast("Pattern saved for reuse.", "success");
      }
      resetForm();
      await load();
    } catch (saveError) {
      pushToast(
        saveError instanceof Error ? saveError.message : "Could not save pattern.",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(item: SavedPattern) {
    if (!window.confirm(`Delete the saved pattern “${item.name}”?`)) return;
    setBusyId(`${item.id}:delete`);
    try {
      await deletePattern(item.id);
      setPatterns((current) => current.filter((row) => row.id !== item.id));
      if (editingId === item.id) resetForm();
      pushToast("Pattern deleted.", "success");
    } catch (deleteError) {
      pushToast(
        deleteError instanceof Error ? deleteError.message : "Could not delete.",
        "error",
      );
    } finally {
      setBusyId(null);
    }
  }

  const totals = patternTotals(pattern);

  return (
    <DashboardShell
      title="Paper patterns"
      description="Save reusable per-unit blueprints. Patterns are private to your account and can be applied while creating a paper, then fine-tuned before generation."
      actions={
        <Button type="button" variant="outline" onClick={resetForm}>
          <Plus />
          New pattern
        </Button>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[1.15fr_0.85fr]">
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle>
              {editingId ? "Edit pattern" : "Create a pattern"}
            </CardTitle>
            {editingId ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={resetForm}
                className="text-muted-foreground"
              >
                Cancel edit
              </Button>
            ) : null}
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="pattern-name">Pattern name</Label>
                  <Input
                    id="pattern-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Mid-semester pattern"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pattern-duration">Duration</Label>
                  <Input
                    id="pattern-duration"
                    value={duration}
                    onChange={(event) => setDuration(event.target.value)}
                    placeholder="3 Hours"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pattern-difficulty">Difficulty</Label>
                  <select
                    id="pattern-difficulty"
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
                <label className="flex items-center gap-2 self-end text-sm text-foreground sm:pb-3">
                  <input
                    type="checkbox"
                    checked={isDefault}
                    onChange={(event) => setIsDefault(event.target.checked)}
                    className="size-4 rounded border-input accent-foreground"
                  />
                  Make this my default pattern
                </label>
              </div>

              <PatternEditor
                units={ALL_UNITS.map((unit) => ({ number: unit }))}
                value={pattern}
                onChange={setPattern}
                disabled={saving}
              />

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/40 px-4 py-3">
                <p className="text-xs text-muted-foreground">
                  This pattern produces{" "}
                  <strong className="font-semibold text-foreground">
                    {totals.marks} marks
                  </strong>{" "}
                  · {totals.questions} numbered questions.
                </p>
                <Button type="submit" disabled={saving}>
                  {saving ? <Loader2 className="animate-spin" /> : null}
                  {editingId ? "Save changes" : "Save pattern"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              Saved patterns
            </h2>
            <span className="text-xs text-muted-foreground">{patterns.length}</span>
          </div>

          {error ? (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              {error}
            </div>
          ) : loading ? (
            <div className="space-y-2">
              {[1, 2, 3].map((item) => (
                <Card key={item} className="space-y-3 p-4">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-3 w-2/3" />
                  <Skeleton className="h-7 w-full" />
                </Card>
              ))}
            </div>
          ) : patterns.length === 0 ? (
            <Card className="flex flex-col items-center justify-center px-5 py-12 text-center">
              <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
                <SlidersHorizontal className="size-5" />
              </span>
              <p className="mt-3 text-sm font-medium text-foreground">
                No saved patterns yet
              </p>
              <p className="mt-1 max-w-xs text-xs leading-5 text-muted-foreground">
                Configure a pattern on the left and save it for reuse across papers.
              </p>
            </Card>
          ) : (
            patterns.map((item) => (
              <Card key={item.id}>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <span className="truncate">{item.name}</span>
                    {item.is_default ? (
                      <Badge variant="secondary" className="shrink-0">
                        <Star className="size-3" />
                        Default
                      </Badge>
                    ) : null}
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {item.max_marks} marks · {item.duration} · {item.difficulty}
                  </p>
                </CardHeader>
                <CardContent className="pt-0">
                  <div className="flex flex-wrap gap-1 text-[10px] text-muted-foreground">
                    {item.per_unit.map((row) => (
                      <span
                        key={row.unit_number}
                        className="rounded border border-border bg-muted/50 px-1.5 py-0.5"
                      >
                        U{row.unit_number}: {row.mcq_count}×1 · {row.short_count}×5 ·{" "}
                        {row.essay_pair_count}×10
                      </span>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => startEdit(item)}
                    >
                      <Pencil />
                      Edit
                    </Button>
                    <Button asChild variant="outline" size="sm">
                      <Link href="/dashboard/create">Use in new paper</Link>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleDelete(item)}
                      disabled={Boolean(busyId)}
                      className="text-muted-foreground hover:text-destructive"
                    >
                      {busyId === `${item.id}:delete` ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <Trash2 />
                      )}
                      Delete
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))
          )}
        </section>
      </div>
    </DashboardShell>
  );
}

export default function PatternsPage() {
  return (
    <RequireAuth>
      <PatternsContent />
    </RequireAuth>
  );
}
