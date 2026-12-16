"use client";

import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Presentation,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatStudyDateTime } from "@/components/StudyUi";
import {
  deletePresentation,
  downloadPresentation,
  generatePresentation,
  getPresentation,
  getPresentations,
} from "@/lib/api";
import type {
  DocumentResponse,
  PresentationDeck,
  PresentationSummary,
  StudyScope,
} from "@/lib/types";
import {
  EmptyPanel,
  PanelLoading,
  PanelNotice,
  SourceBadge,
  workspaceSelectClass,
} from "./WorkspaceUi";

export function SlidesPanel({
  document,
  scope,
}: {
  document: DocumentResponse;
  scope: StudyScope;
}) {
  const [decks, setDecks] = useState<PresentationSummary[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [deck, setDeck] = useState<PresentationDeck | null>(null);
  const [opening, setOpening] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [slideCount, setSlideCount] = useState(6);
  const [currentSlide, setCurrentSlide] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getPresentations(document.document_id, 20)
      .then((page) => {
        if (!cancelled) {
          setDecks(page.items);
          setListError(null);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setListError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load your presentations.",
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

  async function generate() {
    if (generating) return;
    setGenerating(true);
    setError(null);
    try {
      const created = await generatePresentation({
        document_id: document.document_id,
        scope,
        slide_count: slideCount,
      });
      setDeck(created);
      setCurrentSlide(0);
      setReloadKey((key) => key + 1);
    } catch (generateError) {
      setError(
        generateError instanceof Error
          ? generateError.message
          : "The presentation could not be generated.",
      );
    } finally {
      setGenerating(false);
    }
  }

  async function openDeck(deckId: string) {
    setOpening(true);
    setError(null);
    try {
      const loaded = await getPresentation(deckId);
      setDeck(loaded);
      setCurrentSlide(0);
    } catch (openError) {
      setError(
        openError instanceof Error
          ? openError.message
          : "Could not open that presentation.",
      );
    } finally {
      setOpening(false);
    }
  }

  async function removeDeck() {
    if (!deck) return;
    if (!window.confirm("Delete this presentation?")) return;
    try {
      await deletePresentation(deck.id);
      setDeck(null);
      setReloadKey((key) => key + 1);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "The presentation could not be deleted.",
      );
    }
  }

  async function download() {
    if (!deck) return;
    setDownloading(true);
    setError(null);
    try {
      await downloadPresentation(deck.id);
    } catch (downloadError) {
      setError(
        downloadError instanceof Error
          ? downloadError.message
          : "The .pptx file could not be downloaded.",
      );
    } finally {
      setDownloading(false);
    }
  }

  if (opening) return <PanelLoading label="Opening presentation…" />;

  if (deck) {
    const slide = deck.slides[currentSlide];
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
          <button
            type="button"
            onClick={() => {
              setDeck(null);
              setError(null);
            }}
            className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
            aria-label="Back to presentations"
          >
            <ArrowLeft className="size-4" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-foreground">
              {deck.title}
            </p>
            <p className="text-[10px] text-muted-foreground">
              {deck.slides.length} slides · {formatStudyDateTime(deck.created_at)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void removeDeck()}
            className="grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
            aria-label="Delete presentation"
            title="Delete presentation"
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
            <SourceBadge source={deck.source} />
            <span className="text-[10px] text-muted-foreground">
              Exports as a real PowerPoint file
            </span>
          </div>
          {deck.source === "syllabus" ? (
            <p className="mt-2 rounded-md border border-border bg-muted/40 p-2 text-[10px] leading-4 text-muted-foreground">
              AI slide writing was unavailable, so this deck uses the selected
              topics and subtopics directly.
            </p>
          ) : null}

          <div className="mt-3 aspect-[16/10] w-full overflow-hidden rounded-lg border border-foreground/20 bg-white p-4 shadow-sm">
            <div className="flex h-full min-h-0 flex-col">
              <p className="line-clamp-2 text-sm font-semibold leading-5 text-foreground sm:text-base">
                {slide?.title || "Untitled slide"}
              </p>
              <div className="my-2 h-px bg-border" />
              <ul className="min-h-0 flex-1 space-y-1.5 overflow-hidden">
                {(slide?.bullets || []).slice(0, 6).map((bullet, index) => (
                  <li
                    key={`${currentSlide}-${index}`}
                    className="flex gap-1.5 text-[11px] leading-4 text-foreground sm:text-xs"
                  >
                    <span className="mt-1.5 size-1 shrink-0 rounded-full bg-foreground" />
                    <span className="min-w-0 break-words">{bullet}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-auto pt-1 text-right text-[9px] tabular-nums text-muted-foreground">
                {currentSlide + 1} / {deck.slides.length}
              </p>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setCurrentSlide((value) => Math.max(0, value - 1))}
              disabled={currentSlide <= 0}
            >
              <ChevronLeft className="size-3.5" />
              Previous
            </Button>
            <span className="text-[10px] tabular-nums text-muted-foreground">
              Slide {currentSlide + 1} of {deck.slides.length}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                setCurrentSlide((value) =>
                  Math.min(deck.slides.length - 1, value + 1),
                )
              }
              disabled={currentSlide >= deck.slides.length - 1}
            >
              Next
              <ChevronRight className="size-3.5" />
            </Button>
          </div>

          {slide?.speaker_notes ? (
            <details className="mt-3 rounded-md border border-border bg-muted/30 p-2">
              <summary className="cursor-pointer text-[11px] font-semibold text-foreground">
                Speaker notes
              </summary>
              <p className="mt-1.5 whitespace-pre-wrap break-words text-[11px] leading-5 text-muted-foreground">
                {slide.speaker_notes}
              </p>
            </details>
          ) : null}

          <Button
            type="button"
            className="mt-3 w-full"
            onClick={() => void download()}
            disabled={downloading}
          >
            {downloading ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {downloading ? "Preparing .pptx…" : "Download PowerPoint (.pptx)"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto overscroll-contain p-3">
      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 p-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white">
          <Presentation className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground">AI presentation</p>
          <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">
            Build a slide deck from the selected topics, preview it here, then
            export a real .pptx with speaker notes.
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
          htmlFor="slide-count"
          className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground"
        >
          Deck length
        </label>
        <select
          id="slide-count"
          value={slideCount}
          onChange={(event) => setSlideCount(Number(event.target.value))}
          className={`${workspaceSelectClass} mt-1.5`}
          disabled={generating}
        >
          <option value={4}>4 slides · quick overview</option>
          <option value={6}>6 slides · standard deck</option>
          <option value={8}>8 slides · detailed deck</option>
          <option value={10}>10 slides · revision deck</option>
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
            <Presentation className="size-4" />
          )}
          {generating ? "Designing your slides…" : "Generate presentation"}
        </Button>
        <p className="mt-1.5 text-[10px] leading-4 text-muted-foreground">
          Uses only the {scope.selected_units.length} selected unit(s).
        </p>
      </div>

      <div className="mt-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            Saved presentations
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
        {!listLoading && !decks.length ? (
          <div className="mt-2">
            <EmptyPanel
              title="No presentations yet"
              description="Generate a deck from the selected topics. Its slides and notes are saved to your account."
              icon={Presentation}
            />
          </div>
        ) : (
          <div className="mt-2 space-y-1.5">
            {decks.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void openDeck(item.id)}
                className="flex w-full items-start gap-2 rounded-md border border-border bg-background p-2.5 text-left transition hover:bg-accent"
              >
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                  <Presentation className="size-3" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {item.title}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">
                    {item.slide_count} slides ·{" "}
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
