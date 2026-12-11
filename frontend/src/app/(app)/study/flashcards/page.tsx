"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { DashboardShell } from "@/components/DashboardShell";
import { RequireAuth } from "@/components/RequireAuth";
import { useToast } from "@/components/ToastProvider";
import {
  StudyDocumentSelect,
  StudyEmpty,
  StudyError,
  StudyField,
  StudyLoading,
  UnitScopePicker,
  emptyScope,
  studyButtonClass,
  studyInputClass,
  studySecondaryButtonClass,
  useStudyDocuments,
} from "@/components/StudyUi";
import {
  deleteFlashcardDeck,
  generateFlashcards,
  getFlashcardDecks,
  reviewFlashcard,
  updateFlashcardDeck,
} from "@/lib/api";
import type { Flashcard, FlashcardDeck } from "@/lib/types";

export default function FlashcardsPage() {
  const { documents, loading: documentsLoading, error: documentsError } =
    useStudyDocuments();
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

  const [documentId, setDocumentId] = useState("");
  const [title, setTitle] = useState("");
  const [cardCount, setCardCount] = useState(12);
  const [scope, setScope] = useState(emptyScope());

  const activeDocumentId = documentId || documents[0]?.document_id || "";
  const selectedDocument =
    documents.find((item) => item.document_id === activeDocumentId) ?? null;
  const defaultTitle = selectedDocument
    ? `${selectedDocument.subject_name || "Syllabus"} flashcards`
    : "";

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
    if (!activeDocumentId) {
      pushToast("Choose a syllabus first.", "error");
      return;
    }
    setGenerating(true);
    try {
      const created = await generateFlashcards({
        document_id: activeDocumentId,
        title: title.trim() || defaultTitle || "Flashcard deck",
        scope,
        card_count: cardCount,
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
  }

  async function handleReview(known: boolean) {
    if (!selected || !cardsDraft[index]) return;
    setReviewing(true);
    try {
      const updated = await reviewFlashcard(selected.id, cardsDraft[index].id, known);
      setSelected(updated);
      setDecks((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      updateCard(cardsDraft[index].id, {
        known,
        last_reviewed_at: new Date().toISOString(),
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

  async function handleDelete() {
    if (!selected) return;
    if (!window.confirm(`Delete “${selected.title}”? This cannot be undone.`)) return;
    try {
      await deleteFlashcardDeck(selected.id);
      setDecks((current) => current.filter((item) => item.id !== selected.id));
      setSelected(null);
      setCardsDraft([]);
      pushToast("Flashcard deck deleted.", "success");
    } catch (deleteError) {
      pushToast(
        deleteError instanceof Error ? deleteError.message : "Could not delete.",
        "error",
      );
    }
  }

  const currentCard = cardsDraft[index] ?? null;
  const knownCount = cardsDraft.filter((card) => card.known).length;

  return (
    <RequireAuth>
      <DashboardShell
        title="Flashcards & Active Recall"
        description="Generate a deck from your syllabus, flip each card, mark what you know and edit any prompt before saving."
      >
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
            {documentsError ? (
              <div className="mt-4">
                <StudyError message={documentsError} />
              </div>
            ) : documentsLoading ? (
              <StudyLoading label="Loading syllabus files…" />
            ) : (
              <form onSubmit={handleGenerate} className="mt-4 grid gap-3 lg:grid-cols-2">
                <StudyDocumentSelect
                  documents={documents}
                  value={activeDocumentId}
                  onChange={(id) => {
                    setDocumentId(id);
                    setScope(emptyScope());
                  }}
                />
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
                <div className="lg:col-span-2">
                  <UnitScopePicker
                    document={selectedDocument}
                    value={scope}
                    onChange={setScope}
                  />
                </div>
                <div className="lg:col-span-2">
                  <button type="submit" className={studyButtonClass} disabled={generating}>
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
                  <button
                    key={deck.id}
                    type="button"
                    onClick={() => selectDeck(deck)}
                    className={`min-w-[200px] rounded-lg border p-3 text-left transition ${
                      selected?.id === deck.id
                        ? "border-foreground bg-muted"
                        : "border-border bg-muted/40 hover:border-foreground/25"
                    }`}
                  >
                    <span className="block truncate text-sm font-semibold text-foreground">
                      {deck.title}
                    </span>
                    <span className="mt-1 block text-[11px] text-muted-foreground">
                      {deck.known_count}/{deck.total_count} known
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          {selected ? (
            <section className="rounded-lg border border-border bg-card p-5">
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
                    {knownCount}/{cardsDraft.length} known · {selected.generation_source}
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
                    className="inline-flex items-center gap-2 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10"
                    onClick={() => void handleDelete()}
                    aria-label="Delete deck"
                    title="Delete deck"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {currentCard ? (
                <div className="mt-4 grid gap-3 lg:grid-cols-[1.1fr_.9fr]">
                  <div>
                    <button
                      type="button"
                      onClick={() => setFlipped((value) => !value)}
                      className="flex min-h-[230px] w-full flex-col justify-center rounded-lg border border-border bg-muted/40 p-6 text-center shadow-inner transition hover:border-foreground/25"
                    >
                      <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground">
                        {flipped ? "Answer" : "Prompt"} · card {index + 1} of{" "}
                        {cardsDraft.length}
                      </span>
                      <span className="mt-4 whitespace-pre-wrap text-lg font-semibold leading-7 text-foreground">
                        {flipped ? currentCard.back : currentCard.front}
                      </span>
                      <span className="mt-4 inline-flex items-center justify-center gap-1 text-[11px] font-semibold text-muted-foreground">
                        <RotateCcw className="h-3 w-3" /> Click to flip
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
                      <div className="flex flex-wrap justify-center gap-2">
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-50"
                          onClick={() => void handleReview(true)}
                          disabled={reviewing}
                        >
                          <Check className="h-3.5 w-3.5" /> I know this
                        </button>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1.5 rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive transition hover:bg-destructive/10 disabled:opacity-50"
                          onClick={() => void handleReview(false)}
                          disabled={reviewing}
                        >
                          <X className="h-3.5 w-3.5" /> Review again
                        </button>
                      </div>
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
                        onClick={() => {
                          const card: Flashcard = {
                            id: `custom-${Date.now().toString(36)}`,
                            front: "New question",
                            back: "New answer",
                            source: "Teacher-added card",
                            origin: "source",
                            known: false,
                            last_reviewed_at: null,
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
      </DashboardShell>
    </RequireAuth>
  );
}
