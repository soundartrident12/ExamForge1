"use client";

import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, useCallback } from "react";
import { SavedStudySource } from "@/components/study-selection/SavedStudySource";
import { StudySelectionBar } from "@/components/study-selection/StudySelectionBar";
import { DashboardShell } from "@/components/DashboardShell";
import { DeleteConfirmDialog } from "@/components/DeleteConfirmDialog";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import {
  StudyEmpty,
  StudyError,
  StudyField,
  StudyLoading,
  studyButtonClass,
  studyInputClass,
  studySecondaryButtonClass,
  useStudyDocumentsContext,
} from "@/components/StudyUi";
import { useStudySelection } from "@/context/StudySelectionContext";
import {
  deleteFlashcardDeck,
  generateFlashcards,
  getFlashcardDecks,
  reviewFlashcard,
  updateFlashcardDeck,
} from "@/lib/api";
import type { Flashcard, FlashcardDeck, FlashcardDifficulty, FlashcardCardType, FlashcardRating, DocumentResponse } from "@/lib/types";

export default function FlashcardsPage() {
  const { documents } = useStudyDocumentsContext();
  const { scope, documentId, valid } = useStudySelection();
  const { pushToast } = useToast();
  const [decks, setDecks] = useState<FlashcardDeck[]>([]);
  const [decksLoading, setDecksLoading] = useState(true);
  const [decksError, setDecksError] = useState<string | null>(null);
  const [selected, setSelected] = useState<FlashcardDeck | null>(null);
  const [cardsDraft, setCardsDraft] = useState<Flashcard[]>([]);
  const [titleDraft, setTitleDraft] = useState("");
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [showProgress, setShowProgress] = useState(true);

  const [title, setTitle] = useState("");
  const [cardCount, setCardCount] = useState(12);
  const [difficulty, setDifficulty] = useState<FlashcardDifficulty>("Mixed");
  const [cardType, setCardType] = useState<FlashcardCardType>("Mixed");
  const [deleteTarget, setDeleteTarget] = useState<FlashcardDeck | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deletingRef = useRef(false);

  const activeDocumentId = documentId || "";
  const selectedDocument =
    documents.find((item: DocumentResponse) => item.document_id === activeDocumentId) ?? null;
  const defaultTitle = selectedDocument
    ? `${selectedDocument.subject_name || "Syllabus"} flashcards`
    : "";

  const currentCard = cardsDraft[index] ?? null;
  const knownCount = cardsDraft.filter((card) => card.known).length;
  const bookmarkedCount = cardsDraft.filter((card) => card.bookmarked).length;

  // Keyboard navigation
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (!selected || reviewing) return;
      switch (e.key) {
        case "ArrowRight":
          if (!flipped) setFlipped(true);
          else if (index < cardsDraft.length - 1) {
            setFlipped(false);
            setIndex((i) => i + 1);
          }
          break;
        case "ArrowLeft":
          if (flipped) setFlipped(false);
          else if (index > 0) {
            setFlipped(false);
            setIndex((i) => i - 1);
          }
          break;
        case " ":
        case "Enter":
          e.preventDefault();
          setFlipped((v) => !v);
          break;
        case "1": // Again
          if (flipped) handleReview("Again");
          break;
        case "2": // Hard
          if (flipped) handleReview("Hard");
          break;
        case "3": // Good
          if (flipped) handleReview("Good");
          break;
        case "4": // Easy
          if (flipped) handleReview("Easy");
          break;
        case "b": // Bookmark
          if (currentCard) toggleBookmark(currentCard.id);
          break;
        default:
          break;
      }
    },
    [selected, flipped, index, cardsDraft.length, reviewing]
  );

  useEffect(() => {
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  useEffect(() => {
    let cancelled = false;
    void getFlashcardDecks(100)
      .then((rows) => {
        if (cancelled) return;
        setDecks(rows);
        const deepLink =
          typeof window === "undefined"
            ? null
            : new URLSearchParams(window.location.search).get("deck");
        if (deepLink) {
          const found = rows.find((item) => item.id === deepLink);
          if (found) selectDeck(found);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setDecksError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load flashcard decks.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setDecksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function selectDeck(deck: FlashcardDeck) {
    setSelected(deck);
    setCardsDraft(deck.cards.map((card) => ({ ...card })));
    setTitleDraft(deck.title);
    setIndex(0);
    setFlipped(false);
  }

  async function handleGenerate(event: React.FormEvent) {
    event.preventDefault();
    if (!activeDocumentId || !valid) {
      pushToast("Select study material first.", "error");
      return;
    }
    setGenerating(true);
    try {
      const created = await generateFlashcards({
        document_id: activeDocumentId,
        title: title.trim() || defaultTitle || "Flashcard deck",
        scope,
        card_count: cardCount,
        difficulty,
        card_type: cardType,
      });
      setDecks((current) => [created, ...current]);
      selectDeck(created);
      pushToast("Flashcard deck generated and saved.", "success");
    } catch (generateError) {
      pushToast(
        generateError instanceof Error
          ? generateError.message
          : "Could not generate flashcards.",
        "error",
      );
    } finally {
      setGenerating(false);
    }
  }

  function updateCard(cardId: string, patch: Partial<Flashcard>) {
    setCardsDraft((current) =>
      current.map((card) => (card.id === cardId ? { ...card, ...patch } : card)),
    );
    if (selected) {
      setSelected((s) => s ? { ...s, cards: s.cards.map((card) => card.id === cardId ? { ...card, ...patch } : card) } : null);
    }
  }

  function toggleBookmark(cardId: string) {
    updateCard(cardId, { bookmarked: !cardsDraft.find(c => c.id === cardId)?.bookmarked });
  }

  async function handleReview(rating: FlashcardRating) {
    if (!selected || !cardsDraft[index]) return;
    setReviewing(true);
    try {
      const updated = await reviewFlashcard(selected.id, cardsDraft[index].id, rating);
      setSelected(updated);
      setDecks((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      updateCard(cardsDraft[index].id, {
        ...updated.cards.find(c => c.id === cardsDraft[index].id),
      });
      setFlipped(false);
      setIndex((value) => Math.min(updated.cards.length - 1, value + 1));
    } catch (reviewError) {
      pushToast(
        reviewError instanceof Error ? reviewError.message : "Could not review the card.",
        "error",
      );
    } finally {
      setReviewing(false);
    }
  }

  async function handleSave() {
    if (!selected) return;
    const cleaned = cardsDraft
      .map((card) => ({
        ...card,
        front: card.front.trim(),
        back: card.back.trim(),
      }))
      .filter((card) => card.front && card.back);
    if (!cleaned.length) {
      pushToast("Keep at least one card with both a front and a back.", "error");
      return;
    }
    setSaving(true);
    try {
      const updated = await updateFlashcardDeck(selected.id, {
        title: titleDraft.trim() || selected.title,
        cards: cleaned,
      });
      setSelected(updated);
      setCardsDraft(updated.cards.map((card) => ({ ...card })));
      setDecks((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      pushToast("Flashcard deck saved.", "success");
    } catch (saveError) {
      pushToast(
        saveError instanceof Error ? saveError.message : "Could not save the deck.",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  function requestDelete(deck: FlashcardDeck) {
    setDeleteError(null);
    setDeleteTarget(deck);
  }

  async function confirmDelete() {
    if (!deleteTarget || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    const target = deleteTarget;
    try {
      await deleteFlashcardDeck(target.id);
      const deletedIndex = decks.findIndex((item) => item.id === target.id);
      const nextDecks = decks.filter((item) => item.id !== target.id);
      setDecks(nextDecks);
      if (selected?.id === target.id) {
        const nextSelected = nextDecks[deletedIndex] ?? nextDecks[deletedIndex - 1] ?? null;
        if (nextSelected) {
          selectDeck(nextSelected);
        } else {
          setSelected(null);
          setCardsDraft([]);
          setTitleDraft("");
        }
      }
      setDeleteTarget(null);
      pushToast("Flashcard set deleted successfully.", "success");
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete the flashcard set.");
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  // Progress stats
  const dueCount = selected?.due_count ?? 0;
  const overdueCount = selected?.overdue_count ?? 0;
  const learnedCount = selected?.learned_count ?? 0;
  const learningCount = selected?.learning_count ?? 0;
  const reviewAccuracy = selected?.review_accuracy ?? 0;
  const nextReviewDate = selected?.next_review_date
    ? new Date(selected.next_review_date).toLocaleDateString()
    : "—";

  return (
    <RequireAuth>
      <DashboardShell
        title="Flashcards & Active Recall"
        description="Generate a deck from your syllabus, flip each card, mark what you know and edit any prompt before saving."
      >
        <StudySelectionBar />
        <div className="space-y-4">
          <section className="rounded-lg border border-border bg-card p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-muted text-foreground">
                <Layers className="h-4 w-4" />
              </span>
              <div>
                <h2 className="type-card-title text-foreground">Build a flashcard deck</h2>
                <p className="text-xs text-muted-foreground">
                  Cards are grounded in the extracted topic names and source sentences.
                </p>
              </div>
            </div>
            {documents.length === 0 ? (
              <div className="mt-4 rounded-lg border border-dashed border-border bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
                No syllabus uploaded yet.{" "}
                <a href="/dashboard/create" className="font-semibold text-foreground underline">
                  Upload one in the Exam workspace
                </a>{" "}
                — STUDY reuses the same extracted units.
              </div>
            ) : (
              <form onSubmit={handleGenerate} className="mt-4 grid gap-3 lg:grid-cols-2">
                <StudyField label="Deck title">
                  <input
                    className={studyInputClass}
                    value={title}
                    placeholder={defaultTitle || "Deck title"}
                    onChange={(event) => setTitle(event.target.value)}
                    maxLength={160}
                  />
                </StudyField>
                <StudyField label="Number of cards" hint="1–60 cards.">
                  <input
                    type="number"
                    min={1}
                    max={60}
                    className={studyInputClass}
                    value={cardCount}
                    onChange={(event) => setCardCount(Number(event.target.value))}
                  />
                </StudyField>
                <StudyField label="Difficulty">
                  <select
                    className={studyInputClass}
                    value={difficulty}
                    onChange={(event) => setDifficulty(event.target.value as FlashcardDifficulty)}
                  >
                    <option value="Easy">Easy</option>
                    <option value="Medium">Medium</option>
                    <option value="Hard">Hard</option>
                    <option value="Mixed">Mixed</option>
                  </select>
                </StudyField>
                <StudyField label="Card type">
                  <select
                    className={studyInputClass}
                    value={cardType}
                    onChange={(event) => setCardType(event.target.value as FlashcardCardType)}
                  >
                    <option value="Definitions">Definitions</option>
                    <option value="Concepts">Concepts</option>
                    <option value="Important Questions">Important Questions</option>
                    <option value="Examples">Examples</option>
                    <option value="Mixed">Mixed</option>
                  </select>
                </StudyField>
                <div className="lg:col-span-2">
                  <button type="submit" className={studyButtonClass} disabled={!valid || generating}>
                    {generating ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {generating ? "Writing flashcards…" : "Generate and save deck"}
                  </button>
                </div>
              </form>
            )}
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <div className="flex items-center justify-between">
              <h2 className="type-card-title text-foreground">Saved decks</h2>
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                {decks.length}
              </span>
            </div>
            {decksError ? (
              <div className="mt-3">
                <StudyError message={decksError} />
              </div>
            ) : decksLoading ? (
              <StudyLoading label="Loading saved decks…" />
            ) : decks.length === 0 ? (
              <div className="mt-3">
                <StudyEmpty
                  title="No flashcard decks yet"
                  description="Generate a deck above. Review progress and edits are saved to your teacher account."
                />
              </div>
            ) : (
              <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                {decks.map((deck) => (
                  <div
                    key={deck.id}
                    className={`relative min-w-[210px] max-w-[260px] shrink-0 rounded-lg border transition ${
                      selected?.id === deck.id
                        ? "border-foreground bg-muted"
                        : "border-border bg-muted/40 hover:border-foreground/25"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => selectDeck(deck)}
                      className="w-full p-3 pr-10 text-left"
                    >
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {deck.title}
                      </span>
                      <span className="mt-1 block text-[11px] text-muted-foreground">
                        {deck.known_count}/{deck.total_count} known
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        requestDelete(deck);
                      }}
                      aria-label={`Delete ${deck.title}`}
                      title="Delete"
                      className="absolute right-1.5 top-1.5 inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-[#64748B] transition-colors hover:bg-[#FEF2F2] hover:text-[#DC2626] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#DC2626]/40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {selected ? (
            <section className="rounded-lg border border-border bg-card p-5">
              <SavedStudySource documentId={selected.document_id} units={selected.cards.flatMap((card) => {
                const match = /\bUnit\s+(\d+)/i.exec(card.source);
                return match ? [Number(match[1])] : [];
              })} />
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-[240px] flex-1">
                  <StudyField label="Deck title">
                    <input
                      className={studyInputClass}
                      value={titleDraft}
                      onChange={(event) => setTitleDraft(event.target.value)}
                      maxLength={160}
                    />
                  </StudyField>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {knownCount}/{cardsDraft.length} known · {bookmarkedCount} bookmarked · {selected.generation_source}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={studyButtonClass}
                    onClick={() => void handleSave()}
                    disabled={saving}
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    Save deck
                  </button>
                  <button
                    type="button"
                    className={studySecondaryButtonClass}
                    onClick={() => setShowProgress(!showProgress)}
                  >
                    {showProgress ? "Hide progress" : "Show progress"}
                  </button>
                  <button
                    type="button"
                    className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                    onClick={() => requestDelete(selected)}
                    aria-label="Delete deck"
                    title="Delete deck"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Progress Bar */}
              {showProgress && selected && (
                <div className="mt-4 rounded-lg border border-border bg-muted/40 p-4">
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                    <ProgressStat
                      label="Due"
                      value={dueCount}
                      color="blue"
                      icon={<Layers className="h-3.5 w-3.5" />}
                    />
                    <ProgressStat
                      label="Overdue"
                      value={overdueCount}
                      color="red"
                      icon={<X className="h-3.5 w-3.5" />}
                    />
                    <ProgressStat
                      label="Learning"
                      value={learningCount}
                      color="yellow"
                      icon={<RotateCcw className="h-3.5 w-3.5" />}
                    />
                    <ProgressStat
                      label="Learned"
                      value={learnedCount}
                      color="green"
                      icon={<Check className="h-3.5 w-3.5" />}
                    />
                    <ProgressStat
                      label="Accuracy"
                      value={`${reviewAccuracy}%`}
                      color="purple"
                      icon={<Star className="h-3.5 w-3.5" />}
                    />
                    <ProgressStat
                      label="Next review"
                      value={nextReviewDate}
                      color="gray"
                      icon={<Bookmark className="h-3.5 w-3.5" />}
                    />
                  </div>
                </div>
              )}

              {currentCard ? (
                <div className="mt-4 grid gap-3 lg:grid-cols-[1.1fr_.9fr]">
                  <div>
                    <button
                      type="button"
                      onClick={() => setFlipped((value) => !value)}
                      className="flex min-h-[230px] w-full flex-col justify-center rounded-lg border border-border bg-muted/40 p-6 text-center shadow-inner transition hover:border-foreground/25"
                    >
                      <div className="flex items-center justify-center gap-2 mb-4">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground">
                          {flipped ? "Answer" : "Prompt"} · card {index + 1} of{" "}
                          {cardsDraft.length}
                        </span>
                        {currentCard.bookmarked && (
                          <Star className="h-4 w-4 fill-yellow-400 text-yellow-400" />
                        )}
                      </div>
                      <span className="mt-4 whitespace-pre-wrap text-lg font-semibold leading-7 text-foreground">
                        {flipped ? currentCard.back : currentCard.front}
                      </span>
                      <span className="mt-4 inline-flex items-center justify-center gap-1 text-[11px] font-semibold text-muted-foreground">
                        <RotateCcw className="h-3 w-3" /> Click to flip (Space)
                      </span>
                    </button>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        className={studySecondaryButtonClass}
                        onClick={() => {
                          setFlipped(false);
                          setIndex((value) => Math.max(0, value - 1));
                        }}
                        disabled={index === 0}
                      >
                        <ArrowLeft className="h-3.5 w-3.5" /> Previous
                      </button>
                      
                      {!flipped ? (
                        <div className="flex flex-wrap justify-center gap-2">
                          <kbd className="rounded border border-border bg-background px-2 py-1 text-[10px] font-mono">1</kbd>
                          <span className="flex items-center text-xs text-muted-foreground">Again</span>
                        </div>
                      ) : (
                        <div className="flex flex-wrap justify-center gap-1.5">
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10 disabled:opacity-50"
                            onClick={() => void handleReview("Again")}
                            disabled={reviewing}
                            title="Again (1) - Complete blackout"
                          >
                            <X className="h-3.5 w-3.5" /> Again
                          </button>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-orange-500/20 bg-orange-500/5 px-3 py-2 text-xs font-medium text-orange-600 transition hover:bg-orange-500/10 disabled:opacity-50"
                            onClick={() => void handleReview("Hard")}
                            disabled={reviewing}
                            title="Hard (2) - Difficult to recall"
                          >
                            <ArrowLeft className="h-3.5 w-3.5" /> Hard
                          </button>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/20 bg-blue-500/5 px-3 py-2 text-xs font-medium text-blue-600 transition hover:bg-blue-500/10 disabled:opacity-50"
                            onClick={() => void handleReview("Good")}
                            disabled={reviewing}
                            title="Good (3) - Correct with effort"
                          >
                            <Check className="h-3.5 w-3.5" /> Good
                          </button>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-green-500/20 bg-green-500/5 px-3 py-2 text-xs font-medium text-green-600 transition hover:bg-green-500/10 disabled:opacity-50"
                            onClick={() => void handleReview("Easy")}
                            disabled={reviewing}
                            title="Easy (4) - Perfect recall"
                          >
                            <Star className="h-3.5 w-3.5" /> Easy
                          </button>
                        </div>
                      )}
                      
                      <button
                        type="button"
                        className={studySecondaryButtonClass}
                        onClick={() => {
                          setFlipped(false);
                          setIndex((value) => Math.min(cardsDraft.length - 1, value + 1));
                        }}
                        disabled={index >= cardsDraft.length - 1}
                      >
                        Next <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-muted/40 p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                      Edit current card
                    </h3>
                    <label className="mt-2 block text-xs font-medium text-muted-foreground">
                      Front
                      <textarea
                        className="mt-1 w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs leading-5 outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                        rows={3}
                        value={currentCard.front}
                        onChange={(event) =>
                          updateCard(currentCard.id, { front: event.target.value })
                        }
                      />
                    </label>
                    <label className="mt-2 block text-xs font-medium text-muted-foreground">
                      Back
                      <textarea
                        className="mt-1 w-full rounded-md border border-input bg-background px-2.5 py-2 text-xs leading-5 outline-none transition focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20"
                        rows={5}
                        value={currentCard.back}
                        onChange={(event) =>
                          updateCard(currentCard.id, { back: event.target.value })
                        }
                      />
                    </label>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className={studySecondaryButtonClass}
                        onClick={() => toggleBookmark(currentCard.id)}
                      >
                        {currentCard.bookmarked ? (
                          <>
                            <Star className="h-3.5 w-3.5 fill-yellow-400 text-yellow-400" /> Bookmarked
                          </>
                        ) : (
                          <>
                            <Bookmark className="h-3.5 w-3.5" /> Bookmark
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        className={studySecondaryButtonClass}
                        onClick={() => {
                          const card: Flashcard = {
                            id: `custom-${Date.now().toString(36)}`,
                            front: "New question",
                            back: "New answer",
                            source: "Teacher-added card",
                            origin: "source",
                            known: false,
                            last_reviewed_at: null,
                            ease_factor: 2.5,
                            interval: 0,
                            due_date: null,
                            reviews_count: 0,
                            lapses: 0,
                            bookmarked: false,
                          };
                          setCardsDraft((current) => [...current, card]);
                          setIndex(cardsDraft.length);
                          setFlipped(false);
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" /> Add card
                      </button>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive"
                        onClick={() => {
                          setCardsDraft((current) =>
                            current.filter((card) => card.id !== currentCard.id),
                          );
                          setIndex((value) => Math.max(0, value - 1));
                          setFlipped(false);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Remove card
                      </button>
                    </div>
                    <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
                      Source: {currentCard.source || "not recorded"}
                      {currentCard.reviews_count > 0 && (
                        <>
                          · Reviews: {currentCard.reviews_count}
                          · Interval: {currentCard.interval}d
                          · Ease: {currentCard.ease_factor.toFixed(2)}
                        </>
                      )}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="mt-4">
                  <StudyEmpty
                    title="This deck has no cards"
                    description="Add a card or delete the deck."
                  />
                </div>
              )}
            </section>
          ) : null}
        </div>
        <DeleteConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Flashcard Set?"
          itemName={deleteTarget?.title ?? ""}
          deleting={deleting}
          error={deleteError}
          onCancel={() => {
            if (!deleting) {
              setDeleteTarget(null);
              setDeleteError(null);
            }
          }}
          onConfirm={() => void confirmDelete()}
        />
      </DashboardShell>
    </RequireAuth>
  );
}

function ProgressStat({
  label,
  value,
  color,
  icon,
}: {
  label: string;
  value: string | number;
  color: "blue" | "red" | "yellow" | "green" | "purple" | "gray";
  icon: React.ReactNode;
}) {
  const colors: Record<string, string> = {
    blue: "bg-blue-500 text-white",
    red: "bg-red-500 text-white",
    yellow: "bg-yellow-500 text-white",
    green: "bg-green-500 text-white",
    purple: "bg-purple-500 text-white",
    gray: "bg-gray-500 text-white",
  };
  return (
    <div className="flex flex-col items-center gap-1.5 p-3 rounded-lg border border-border bg-card">
      <div className={`rounded-full p-2 ${colors[color]}`}>{icon}</div>
      <div className="text-2xl font-semibold text-foreground">{value}</div>
      <div className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted-foreground">{label}</div>
    </div>
  );
}
