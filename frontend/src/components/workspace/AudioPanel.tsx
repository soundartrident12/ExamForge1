"use client";

import {
  ArrowLeft,
  Download,
  Headphones,
  Loader2,
  Pause,
  Play,
  Square,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { formatStudyDateTime } from "@/components/StudyUi";
import {
  deleteAudioLesson,
  downloadAudioLessonText,
  generateAudioLesson,
  getAudioLesson,
  getAudioLessons,
} from "@/lib/api";
import type {
  AudioLesson,
  AudioLessonSummary,
  DocumentResponse,
  StudyScope,
} from "@/lib/types";
import { formatSeconds } from "@/lib/workspace";
import {
  EmptyPanel,
  PanelLoading,
  PanelNotice,
  SourceBadge,
  workspaceSelectClass,
} from "./WorkspaceUi";

type PlayState = "idle" | "playing" | "paused";

export function AudioPanel({
  document,
  scope,
}: {
  document: DocumentResponse;
  scope: StudyScope;
}) {
  const [lessons, setLessons] = useState<AudioLessonSummary[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [lesson, setLesson] = useState<AudioLesson | null>(null);
  const [opening, setOpening] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [segmentCount, setSegmentCount] = useState(5);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [playState, setPlayState] = useState<PlayState>("idle");
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const tokenRef = useRef(0);
  const segmentRefs = useRef<Array<HTMLDivElement | null>>([]);
  const speechSupported = useSyncExternalStore(
    () => () => {},
    () => "speechSynthesis" in window,
    () => false,
  );

  useEffect(() => {
    let cancelled = false;
    getAudioLessons(document.document_id, 20)
      .then((page) => {
        if (!cancelled) {
          setLessons(page.items);
          setListError(null);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setListError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your audio lessons.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setListLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [document.document_id, reloadKey]);

  useEffect(() => {
    return () => {
      tokenRef.current += 1;
      if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    };
  }, [document.document_id]);

  useEffect(() => {
    if (activeIndex === null) return;
    segmentRefs.current[activeIndex]?.scrollIntoView({
      block: "nearest",
      behavior: "smooth",
    });
  }, [activeIndex]);

  function stopSpeech() {
    tokenRef.current += 1;
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
    setPlayState("idle");
    setActiveIndex(null);
  }

  function speakFrom(index: number) {
    if (!lesson || typeof window === "undefined" || !window.speechSynthesis) {
      return;
    }
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    window.speechSynthesis.cancel();
    setPlayState("playing");

    const speakAt = (position: number) => {
      if (tokenRef.current !== token || position >= lesson.segments.length) {
        return;
      }
      const segment = lesson.segments[position];
      const utterance = new SpeechSynthesisUtterance(segment.script);
      utterance.rate = 0.98;
      utterance.pitch = 1;
      utterance.lang = window.document.documentElement.lang || "en";
      utterance.onstart = () => {
        if (tokenRef.current !== token) return;
        setActiveIndex(position);
        setPlayState("playing");
      };
      utterance.onend = () => {
        if (tokenRef.current !== token) return;
        if (position + 1 < lesson.segments.length) speakAt(position + 1);
        else stopSpeech();
      };
      utterance.onerror = (event) => {
        if (tokenRef.current !== token) return;
        if (event.error === "canceled" || event.error === "interrupted") return;
        setError(
          "Browser narration stopped. Check that a system voice is installed, then try again.",
        );
        stopSpeech();
      };
      window.speechSynthesis.speak(utterance);
    };

    speakAt(index);
  }

  function togglePlayback() {
    if (!lesson) return;
    if (playState === "playing") {
      window.speechSynthesis?.pause();
      setPlayState("paused");
      return;
    }
    if (playState === "paused") {
      window.speechSynthesis?.resume();
      setPlayState("playing");
      return;
    }
    speakFrom(0);
  }

  async function generate() {
    if (generating) return;
    setGenerating(true);
    setError(null);
    stopSpeech();
    try {
      const created = await generateAudioLesson({
        document_id: document.document_id,
        scope,
        segment_count: segmentCount,
      });
      setLesson(created);
      setReloadKey((key) => key + 1);
    } catch (generateError) {
      setError(
        generateError instanceof Error
          ? generateError.message
          : "The audio lesson could not be generated.",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function openLesson(lessonId: string) {
    setOpening(true);
    setError(null);
    stopSpeech();
    try {
      setLesson(await getAudioLesson(lessonId));
    } catch (openError) {
      setError(
        openError instanceof Error
          ? openError.message
          : "Could not open that audio lesson.",
      );
    } finally {
      setOpening(false);
    }
  }

  async function removeLesson() {
    if (!lesson) return;
    if (!window.confirm("Delete this audio lesson?")) return;
    try {
      await deleteAudioLesson(lesson.id);
      setLesson(null);
      setReloadKey((key) => key + 1);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "The audio lesson could not be deleted.",
      );
    }
  }

  async function downloadTranscript() {
    if (!lesson) return;
    setDownloading(true);
    setError(null);
    try {
      await downloadAudioLessonText(lesson.id);
    } catch (downloadError) {
      setError(
        downloadError instanceof Error
          ? downloadError.message
          : "The transcript could not be downloaded.",
      );
    } finally {
      setDownloading(false);
    }
  }

  if (opening) return <PanelLoading label="Opening audio lesson…" />;

  if (lesson) {
    const totalSeconds = lesson.segments.reduce(
      (sum, segment) => sum + segment.estimated_seconds,
      0,
    );
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
          <button
            type="button"
            onClick={() => {
              stopSpeech();
              setLesson(null);
              setError(null);
            }}
            className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
            aria-label="Back to audio lessons"
          >
            <ArrowLeft className="size-4" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-foreground">
              {lesson.title}
            </p>
            <p className="text-[10px] text-muted-foreground">
              {lesson.segments.length} segments · {formatSeconds(totalSeconds)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void removeLesson()}
            className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
            aria-label="Delete audio lesson"
            title="Delete lesson"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
          {error ? (
            <div className="mb-3">
              <PanelNotice>{error}</PanelNotice>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <SourceBadge source={lesson.source} />
            <span className="text-[10px] text-muted-foreground">
              {formatStudyDateTime(lesson.created_at)}
            </span>
          </div>

          {lesson.source === "syllabus" ? (
            <p className="mt-2 rounded-md border border-border bg-muted/40 p-2 text-[10px] leading-4 text-muted-foreground">
              AI narration was unavailable, so this lesson is built from your
              syllabus text. You can still listen with your browser voice and
              download the transcript.
            </p>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={togglePlayback}
              disabled={!speechSupported}
            >
              {playState === "playing" ? (
                <Pause className="size-3.5" />
              ) : (
                <Play className="size-3.5" />
              )}
              {playState === "playing"
                ? "Pause"
                : playState === "paused"
                  ? "Resume"
                  : "Play lesson"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={stopSpeech}
              disabled={playState === "idle"}
            >
              <Square className="size-3" />
              Stop
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void downloadTranscript()}
              disabled={downloading}
            >
              {downloading ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Download className="size-3.5" />
              )}
              Transcript
            </Button>
          </div>
          <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">
            {speechSupported
              ? "Narration uses your browser's installed voice. No audio file is stored."
              : "This browser does not support speech synthesis. You can still read and download the transcript."}
          </p>

          <div className="mt-3 space-y-2">
            {lesson.segments.map((segment, index) => {
              const active = activeIndex === index;
              return (
                <div
                  key={`${segment.heading}-${index}`}
                  ref={(node) => {
                    segmentRefs.current[index] = node;
                  }}
                  className={`rounded-md border p-2.5 transition ${
                    active
                      ? "border-foreground bg-muted/60"
                      : "border-border bg-background"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => speakFrom(index)}
                      disabled={!speechSupported}
                      className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-foreground text-background transition hover:opacity-80 disabled:opacity-40"
                      aria-label={`Play from ${segment.heading}`}
                      title="Play from here"
                    >
                      <Play className="size-2.5" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-foreground">
                          {segment.heading}
                        </p>
                        <span className="text-[10px] tabular-nums text-muted-foreground">
                          {formatSeconds(segment.estimated_seconds)}
                        </span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-5 text-muted-foreground">
                        {segment.script}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto overscroll-contain p-3">
      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white">
          <Headphones className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">Audio learning</p>
          <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
            Turn the selected topics into a spoken lesson. The script is saved to
            your account and narrated by your browser voice.
          </p>
        </div>
      </div>

      {error ? (
        <div className="mt-3">
          <PanelNotice>{error}</PanelNotice>
        </div>
      ) : null}

      <div className="mt-4 rounded-lg border border-border p-3">
        <label
          htmlFor="audio-segments"
          className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
        >
          Lesson length
        </label>
        <select
          id="audio-segments"
          value={segmentCount}
          onChange={(event) => setSegmentCount(Number(event.target.value))}
          className={`${workspaceSelectClass} mt-1.5`}
          disabled={generating}
        >
          <option value={3}>3 segments · short recap</option>
          <option value={5}>5 segments · standard lesson</option>
          <option value={8}>8 segments · deep revision</option>
        </select>
        <Button
          type="button"
          className="mt-2 w-full"
          onClick={() => void generate()}
          disabled={generating}
        >
          {generating ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Headphones className="size-4" />
          )}
          {generating ? "Writing your lesson…" : "Generate audio lesson"}
        </Button>
        <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">
          Uses only the {scope.selected_units.length} selected unit(s). The
          transcript can be downloaded as a .txt file.
        </p>
      </div>

      <div className="mt-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            Saved lessons
          </p>
          {listLoading ? (
            <span className="text-[10px] text-muted-foreground">Loading…</span>
          ) : null}
        </div>
        {listError ? (
          <div className="mt-2">
            <PanelNotice>{listError}</PanelNotice>
          </div>
        ) : null}
        {!listLoading && !lessons.length ? (
          <div className="mt-2">
            <EmptyPanel
              title="No audio lessons yet"
              description="Generate a lesson to listen to the selected topics and keep a saved transcript."
              icon={Headphones}
            />
          </div>
        ) : (
          <div className="mt-2 space-y-1.5">
            {lessons.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void openLesson(item.id)}
                className="flex w-full items-start gap-2 rounded-md border border-border bg-background p-2.5 text-left transition hover:bg-accent"
              >
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                  <Headphones className="size-3" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {item.title}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">
                    {item.segment_count} segments ·{" "}
                    {formatSeconds(item.total_seconds)} ·{" "}
                    {formatStudyDateTime(item.created_at)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
