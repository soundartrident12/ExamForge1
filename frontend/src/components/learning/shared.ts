"use client";

import { useCallback, useEffect, useState } from "react";
import { getLearningSnapshot } from "@/lib/api";
import { useStudySelection } from "@/context/StudySelectionContext";
import type { LearningPeriod, LearningQuery, LearningSnapshot, LearningTopic } from "@/lib/types";
import { subtopicKey, topicKey } from "@/lib/studySelectionUtils";

export const cardClass = "min-w-0 rounded-xl border border-[#E2E8F0] bg-white";
export const primaryClass = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";
export const secondaryClass = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm font-semibold text-[#28384B] hover:bg-slate-50 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";
export const fieldClass = "mt-1 block min-h-10 w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#28384B] focus-visible:outline-2 focus-visible:outline-blue-600";
export const serifClass = "font-[Georgia,serif] font-bold tracking-tight text-[#28384B]";

export const topicLabel = (topic: LearningTopic) => topic.subtopic_title || topic.topic_title;
export const referenceKey = (topic: LearningTopic) => JSON.stringify([topic.unit_number, topic.topic_title, topic.subtopic_title]);

export function applyLearningTopic(selection: ReturnType<typeof useStudySelection>, ref: LearningTopic) {
  const topic = selection.outline?.units.find((unit) => unit.unit_number === ref.unit_number)
    ?.topics.find((item) => item.title === ref.topic_title);
  const sub = topic?.subtopics.find((item) => item.title === ref.subtopic_title);
  if (!selection.outline || !topic || (ref.subtopic_title && !sub)) return false;
  selection.applySelection({ documentId: selection.documentId, ids: [sub ? subtopicKey(topic, sub) : topicKey(topic)] }, selection.outline);
  return true;
}

export function useLearningSnapshot(view: LearningQuery["view"], period: LearningPeriod, practice = false) {
  const selection = useStudySelection();
  const { scope, documentId, valid } = selection;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const body = valid && documentId ? JSON.stringify({ document_id: documentId, scope, timezone, period, view, practice }) : "";
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: LearningSnapshot; error?: string }>();
  const refresh = useCallback(() => setVersion((value) => value + 1), []);
  const key = body + ":" + version;
  useEffect(() => {
    if (!body) return;
    const controller = new AbortController();
    void getLearningSnapshot(JSON.parse(body) as LearningQuery, controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult({ key, data });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({ key, error: error instanceof Error ? error.message : "Learning activity could not be loaded." });
    });
    return () => controller.abort();
  }, [body, key]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);
  // Keep prior results visible during a refresh for the same selection.
  const current = result && result.key.slice(0, result.key.lastIndexOf(":")) === body ? result : undefined;
  return {
    selection, timezone, refresh, loading: !!body && current?.key !== key,
    data: current?.data, error: current?.error,
  };
}

export function durationLabel(seconds: number) {
  if (seconds > 0 && seconds < 60) return "<1 min";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + " min";
  return Math.floor(minutes / 60) + "h" + (minutes % 60 ? " " + (minutes % 60) + "m" : "");
}
