"use client";

import {
  ArrowLeft,
  MessageCircleQuestion,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatStudyDateTime } from "@/components/StudyUi";
import {
  createTutorThread,
  deleteTutorThread,
  getTutorThread,
  getTutorThreads,
  sendTutorMessage,
} from "@/lib/api";
import type {
  DocumentResponse,
  StudyScope,
  TutorThread,
  TutorThreadSummary,
} from "@/lib/types";
import {
  EmptyPanel,
  PanelLoading,
  PanelNotice,
  SourceBadge,
  workspaceTextareaClass,
} from "./WorkspaceUi";

export function TutorPanel({
  document,
  scope,
  onJumpToPage,
}: {
  document: DocumentResponse;
  scope: StudyScope;
  onJumpToPage: (page: number) => void;
}) {
  const [threads, setThreads] = useState<TutorThreadSummary[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(true);
  const [threadsError, setThreadsError] = useState<string | null>(null);
  const [thread, setThread] = useState<TutorThread | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const messagesRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    getTutorThreads(document.document_id, 20)
      .then((page) => {
        if (!cancelled) {
          setThreads(page.items);
          setThreadsError(null);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setThreadsError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your tutor sessions.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setThreadsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [document.document_id, reloadKey]);

  useEffect(() => {
    const element = messagesRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [thread?.messages.length, sending]);

  async function openThread(threadId: string) {
    setThreadLoading(true);
    setError(null);
    try {
      setThread(await getTutorThread(threadId));
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Could not open that tutor session.",
      );
    } finally {
      setThreadLoading(false);
    }
  }

  async function startSession() {
    const value = question.trim();
    if (!value || sending) return;
    setSending(true);
    setError(null);
    try {
      const created = await createTutorThread({
        document_id: document.document_id,
        scope,
        question: value,
      });
      setThread(created);
      setQuestion("");
      setReloadKey((key) => key + 1);
    } catch (createError) {
      setError(
        createError instanceof Error
          ? createError.message
          : "The tutor could not answer that question.",
      );
    } finally {
      setSending(false);
    }
  }

  async function sendMessage() {
    const value = question.trim();
    if (!thread || !value || sending) return;
    setSending(true);
    setError(null);
    try {
      const updated = await sendTutorMessage(thread.id, value);
      setThread(updated);
      setQuestion("");
    } catch (sendError) {
      setError(
        sendError instanceof Error
          ? sendError.message
          : "The message could not be sent.",
      );
    } finally {
      setSending(false);
    }
  }

  async function removeThread() {
    if (!thread) return;
    if (!window.confirm("Delete this tutor session and its messages?")) return;
    try {
      await deleteTutorThread(thread.id);
      setThread(null);
      setReloadKey((key) => key + 1);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "The session could not be deleted.",
      );
    }
  }

  if (threadLoading) return <PanelLoading label="Opening tutor session…" />;

  if (thread) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
          <button
            type="button"
            onClick={() => {
              setThread(null);
              setError(null);
            }}
            className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
            aria-label="Back to tutor sessions"
          >
            <ArrowLeft className="size-4" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-foreground">
              {thread.title}
            </p>
            <p className="text-[10px] text-muted-foreground">
              {thread.messages.length} messages ·{" "}
              {scope.selected_units.length} unit(s) in scope
            </p>
          </div>
          <button
            type="button"
            onClick={() => void removeThread()}
            className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
            aria-label="Delete tutor session"
            title="Delete session"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>

        <div
          ref={messagesRef}
          className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3"
        >
          {thread.messages.map((message) =>
            message.role === "user" ? (
              <div key={message.id} className="flex justify-end">
                <p className="max-w-[92%] whitespace-pre-wrap break-words rounded-lg rounded-br-sm bg-primary px-3 py-2 text-xs leading-5 text-primary-foreground">
                  {message.content}
                </p>
              </div>
            ) : (
              <div key={message.id} className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="grid size-5 place-items-center rounded-full bg-muted text-muted-foreground">
                    {message.source === "ai" ? (
                      <Sparkles className="size-3" />
                    ) : (
                      <MessageCircleQuestion className="size-3" />
                    )}
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    Tutor
                  </span>
                  <SourceBadge source={message.source} />
                </div>
                <div className="whitespace-pre-wrap break-words rounded-lg rounded-tl-sm border border-border bg-card px-3 py-2 text-xs leading-5 text-foreground">
                  {message.content}
                </div>
                {message.citations.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {message.citations.map((citation, index) => (
                      <button
                        key={`${citation.unit_number}-${citation.topic_title}-${index}`}
                        type="button"
                        onClick={() => {
                          if (citation.page_start) {
                            onJumpToPage(citation.page_start);
                          }
                        }}
                        disabled={!citation.page_start}
                        className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground transition hover:border-foreground/30 hover:text-foreground disabled:cursor-default"
                        title={
                          citation.page_start
                            ? `Open page ${citation.page_start}`
                            : "No extracted page range"
                        }
                      >
                        <span className="truncate">
                          U{citation.unit_number}
                          {citation.topic_title ? ` · ${citation.topic_title}` : ""}
                        </span>
                        {citation.page_start ? (
                          <span className="shrink-0 tabular-nums">
                            p. {citation.page_start}
                            {citation.page_end &&
                            citation.page_end !== citation.page_start
                              ? `–${citation.page_end}`
                              : ""}
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ),
          )}
          {sending ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="flex gap-1">
                <span className="size-1.5 animate-pulse rounded-full bg-foreground/60" />
                <span className="size-1.5 animate-pulse rounded-full bg-foreground/40" />
                <span className="size-1.5 animate-pulse rounded-full bg-foreground/20" />
              </span>
              Tutor is reading your syllabus…
            </div>
          ) : null}
        </div>

        <div className="shrink-0 border-t border-border p-2.5">
          {error ? (
            <div className="mb-2">
              <PanelNotice>{error}</PanelNotice>
            </div>
          ) : null}
          <textarea
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void sendMessage();
              }
            }}
            rows={2}
            placeholder="Ask a follow-up about the selected topics…"
            className={workspaceTextareaClass}
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <p className="text-[10px] leading-4 text-muted-foreground">
              Enter to send · Shift+Enter for a new line
            </p>
            <Button
              type="button"
              size="sm"
              onClick={() => void sendMessage()}
              disabled={!question.trim() || sending}
            >
              <Send className="size-3.5" />
              Send
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto overscroll-contain p-3">
      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white text-foreground">
          <MessageCircleQuestion className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">AI tutor</p>
          <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
            Answers stay inside your selected syllabus topics and cite the source
            pages. If no AI provider is available, answers are extracted directly
            from the syllabus text.
          </p>
        </div>
      </div>

      {error ? (
        <div className="mt-3">
          <PanelNotice>{error}</PanelNotice>
        </div>
      ) : null}

      <div className="mt-4">
        <label
          htmlFor="tutor-question"
          className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
        >
          Ask a question
        </label>
        <textarea
          id="tutor-question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void startSession();
            }
          }}
          rows={4}
          placeholder="Explain the main idea of this topic with an example…"
          className={`${workspaceTextareaClass} mt-1.5`}
        />
        <Button
          type="button"
          className="mt-2 w-full"
          onClick={() => void startSession()}
          disabled={!question.trim() || sending}
        >
          <Sparkles className="size-4" />
          {sending ? "Preparing your answer…" : "Start tutor session"}
        </Button>
      </div>

      <div className="mt-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            Recent sessions
          </p>
          {threadsLoading ? (
            <span className="text-[10px] text-muted-foreground">Loading…</span>
          ) : null}
        </div>
        {threadsError ? (
          <div className="mt-2">
            <PanelNotice>{threadsError}</PanelNotice>
          </div>
        ) : null}
        {!threadsLoading && !threads.length ? (
          <div className="mt-2">
            <EmptyPanel
              title="No tutor sessions yet"
              description="Ask your first question above. Every session is saved to this syllabus."
            />
          </div>
        ) : (
          <div className="mt-2 space-y-1.5">
            {threads.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void openThread(item.id)}
                className="flex w-full items-start gap-2 rounded-md border border-border bg-background p-2.5 text-left transition hover:bg-accent"
              >
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                  <MessageCircleQuestion className="size-3" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {item.title}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">
                    {item.message_count} messages ·{" "}
                    {formatStudyDateTime(item.updated_at)}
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
