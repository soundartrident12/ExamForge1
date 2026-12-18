"use client";

import { ChevronDown, Loader2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getDocumentOutline } from "@/lib/api";
import type { DocumentResponse, DocumentOutline, StudyScope } from "@/lib/types";
import {
  StudyField,
  StudyLoading,
  StudyError,
  studyInputClass,
  emptyScope,
} from "@/components/StudyUi";
import { useStudySelection } from "@/context/StudySelectionContext";
import { cn } from "@/lib/utils";

interface SyllabusTopicSelectorProps {
  documents: DocumentResponse[];
  value: StudyScope;
  onChange?: (scope: StudyScope) => void;
  documentId?: string;
  onDocumentChange?: (documentId: string) => void;
  label?: string;
  showScopeSelector?: boolean;
  className?: string;
  disabled?: boolean;
}

export function SyllabusTopicSelector({
  documents,
  value,
  onChange,
  documentId,
  onDocumentChange,
  label = "Syllabus",
  showScopeSelector = true,
  className,
  disabled = false,
}: SyllabusTopicSelectorProps) {
  const { setScope, setUnit, setTopic, setSubtopic, setDocument: contextSetDocument, loadDocumentData } = useStudySelection();
  const [activeDocumentId, setActiveDocumentId] = useState(documentId || "");
  const [outline, setOutline] = useState<DocumentOutline | null>(null);
  const [outlineLoading, setOutlineLoading] = useState(false);
  const [outlineError, setOutlineError] = useState<string | null>(null);
  const [unitSearch, setUnitSearch] = useState("");
  const [topicSearch, setTopicSearch] = useState("");
  const [selectedUnitNumber, setSelectedUnitNumber] = useState<number | null>(null);
  const [expandedUnits, setExpandedUnits] = useState<Set<number>>(new Set());

  // Track the previous document ID to detect actual changes
  const prevDocumentIdRef = useRef<string | null>(null);

  // Load outline when document changes
  useEffect(() => {
    const docId = activeDocumentId || documents[0]?.document_id;
    let cancelled = false;
    if (!docId) {
      setTimeout(() => {
        if (!cancelled) setOutline(null);
      }, 0);
      return;
    }
    setTimeout(() => {
      if (!cancelled) {
        setOutlineLoading(true);
        setOutlineError(null);
      }
    }, 0);
    getDocumentOutline(docId)
      .then((data) => {
        if (!cancelled) {
          setOutline(data);
          setOutlineLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : "Failed to load syllabus outline";
          setOutlineError(message);
          setOutlineLoading(false);
          
          // If document not found (404) or access denied (403), clear the invalid document selection
          if (message.includes("404") || message.includes("403") || message.includes("Not Found") || message.includes("Access denied")) {
            setActiveDocumentId("");
            setOutline(null);
            onDocumentChange?.("");
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeDocumentId, documents, onDocumentChange]);

  // Reset dependent selections when document actually changes
  useEffect(() => {
    const prevDocId = prevDocumentIdRef.current;
    const currentDocId = activeDocumentId;
    
    if (prevDocId !== currentDocId) {
      prevDocumentIdRef.current = currentDocId;
      
      // Reset dependent selections
      setSelectedUnitNumber(null);
      setExpandedUnits(new Set());
      
      // Notify context and parent
      setScope(emptyScope());
      onChange?.(emptyScope());
      
      if (onDocumentChange) {
        onDocumentChange(currentDocId);
      }
    }
  }, [activeDocumentId, onChange, onDocumentChange, setScope]);

  // Reset topic selection when unit changes
  useEffect(() => {
    if (selectedUnitNumber !== null) {
      const newScope: StudyScope = {
        selected_units: [selectedUnitNumber],
        selected_topics: {},
        selected_subtopics: {},
      };
      setScope(newScope);
      onChange?.(newScope);
    }
  }, [selectedUnitNumber, onChange, setScope]);

  const selectedDocument = useMemo(
    () => documents.find((d) => d.document_id === activeDocumentId) ?? null,
    [documents, activeDocumentId]
  );

  const selectedUnit = useMemo(() => {
    if (!outline || selectedUnitNumber === null) return null;
    return outline.units.find((u) => u.unit_number === selectedUnitNumber) ?? null;
  }, [outline, selectedUnitNumber]);

  const filteredUnits = useMemo(() => {
    if (!outline) return [];
    return outline.units.filter((unit) =>
      `Unit ${unit.unit_number} ${unit.title || ""}`.toLowerCase().includes(unitSearch.toLowerCase())
    );
  }, [outline, unitSearch]);

  const filteredTopics = useMemo(() => {
    if (!selectedUnit) return [];
    return selectedUnit.topics.filter((topic) =>
      topic.title.toLowerCase().includes(topicSearch.toLowerCase())
    );
  }, [selectedUnit, topicSearch]);

  function handleDocumentChange(docId: string) {
    setActiveDocumentId(docId);
  }

  function handleUnitSelect(unitNumber: number) {
    setSelectedUnitNumber((prev) => (prev === unitNumber ? null : unitNumber));
    setExpandedUnits((prev) => {
      const next = new Set(prev);
      if (next.has(unitNumber)) next.delete(unitNumber);
      else next.add(unitNumber);
      return next;
    });
  }

  function handleTopicSelect(topicTitle: string) {
    if (!selectedUnitNumber) return;
    const currentTopics = value.selected_topics[String(selectedUnitNumber)] || [];
    const nextTopics = currentTopics.includes(topicTitle)
      ? currentTopics.filter((t) => t !== topicTitle)
      : [...currentTopics, topicTitle];

    const newScope: StudyScope = {
      ...value,
      selected_topics: {
        ...value.selected_topics,
        [String(selectedUnitNumber)]: nextTopics,
      },
    };
    setScope(newScope);
    onChange?.(newScope);
  }

  function handleSubtopicSelect(topicTitle: string, subtopicTitle: string) {
    if (!selectedUnitNumber) return;
    const subKey = `${selectedUnitNumber}::${topicTitle}`;
    const currentSubtopics = value.selected_subtopics[subKey] || [];
    const nextSubtopics = currentSubtopics.includes(subtopicTitle)
      ? currentSubtopics.filter((s) => s !== subtopicTitle)
      : [...currentSubtopics, subtopicTitle];

    const newScope: StudyScope = {
      ...value,
      selected_subtopics: {
        ...value.selected_subtopics,
        [subKey]: nextSubtopics,
      },
    };
    setScope(newScope);
    onChange?.(newScope);
  }

  function clearAll() {
    setSelectedUnitNumber(null);
    setExpandedUnits(new Set());
    setUnitSearch("");
    setTopicSearch("");
    setScope(emptyScope());
    onChange?.(emptyScope());
  }

  const hasSelection = useMemo(
    () =>
      value.selected_units.length > 0 ||
      Object.values(value.selected_topics).some((arr) => arr.length > 0) ||
      Object.values(value.selected_subtopics).some((arr) => arr.length > 0),
    [value]
  );

  if (!documents.length) {
    return (
      <StudyField label={label} hint="STUDY reuses your existing syllabus extraction.">
        <div className="rounded-lg border border-dashed border-border bg-muted/40 p-3 text-xs leading-5 text-muted-foreground">
          No syllabus uploaded yet.{" "}
          <a href="/dashboard/create" className="font-semibold text-foreground underline">
            Upload one in the Exam workspace
          </a>{" "}
          — STUDY reuses the same extracted units.
        </div>
      </StudyField>
    );
  }

  return (
    <div className={cn("space-y-3", className)}>
      {/* Document Selector */}
      <StudyField
        label={label}
        hint={selectedDocument
          ? `Loaded ${selectedDocument.units.length} units · ${selectedDocument.page_count} pages`
          : "STUDY reuses your existing syllabus extraction."}
      >
        <select
          className={studyInputClass}
          value={activeDocumentId}
          onChange={(e) => handleDocumentChange(e.target.value)}
          disabled={disabled || outlineLoading}
        >
          <option value="">Choose a syllabus…</option>
          {documents.map((doc) => (
            <option key={doc.document_id} value={doc.document_id}>
              {doc.subject_name || doc.original_filename} · {doc.units.length} units
            </option>
          ))}
        </select>
        {outlineLoading && (
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Loading syllabus structure…
          </div>
        )}
      </StudyField>

      {outlineError && (
        <StudyError message={outlineError} />
      )}

      {/* Unit Selection */}
      <StudyField label="Unit">
        <div className="relative">
          <div className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Search units…"
              value={unitSearch}
              onChange={(e) => setUnitSearch(e.target.value)}
              className={cn(studyInputClass, "pr-10 flex-1")}
              disabled={disabled || outlineLoading || !outline}
            />
            {unitSearch && (
              <button
                type="button"
                onClick={() => setUnitSearch("")}
                className="absolute right-3 text-muted-foreground hover:text-foreground"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {outlineLoading ? (
            <StudyLoading label="Loading units…" />
          ) : outlineError ? null : filteredUnits.length === 0 ? (
            <div className="mt-2 rounded-lg border border-dashed border-border bg-muted/40 p-3 text-center text-sm text-muted-foreground">
              {unitSearch ? "No units match your search." : "No units found in this syllabus."}
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1.5 max-h-60 overflow-y-auto">
              {filteredUnits.map((unit) => {
                const isSelected = selectedUnitNumber === unit.unit_number;
                const isExpanded = expandedUnits.has(unit.unit_number);
                return (
                  <button
                    key={unit.unit_number}
                    type="button"
                    onClick={() => handleUnitSelect(unit.unit_number)}
                    className={cn(
                      "min-h-8 rounded-full border px-3 py-1.5 text-xs font-medium transition",
                      isSelected
                        ? "border-foreground bg-foreground text-background"
                        : "border-border bg-background text-muted-foreground hover:border-foreground/30"
                    )}
                    disabled={disabled}
                    aria-pressed={isSelected}
                  >
                    <span className="flex items-center gap-1.5">
                      {isExpanded ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3 opacity-50" />
                      )}
                      Unit {unit.unit_number}
                      {unit.title && ` · ${unit.title}`}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </StudyField>

      {/* Topic Selection */}
      <StudyField label="Topic">
        <div className="relative">
          <div className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Search topics…"
              value={topicSearch}
              onChange={(e) => setTopicSearch(e.target.value)}
              className={cn(studyInputClass, "pr-10 flex-1")}
              disabled={disabled || !selectedUnit}
            />
            {topicSearch && (
              <button
                type="button"
                onClick={() => setTopicSearch("")}
                className="absolute right-3 text-muted-foreground hover:text-foreground"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {!selectedUnit ? (
            <div className="mt-2 rounded-lg border border-dashed border-border bg-muted/40 p-3 text-center text-sm text-muted-foreground">
              Select a unit to view its topics.
            </div>
          ) : filteredTopics.length === 0 ? (
            <div className="mt-2 rounded-lg border border-dashed border-border bg-muted/40 p-3 text-center text-sm text-muted-foreground">
              {topicSearch ? "No topics match your search." : "No topics found in this unit."}
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1.5 max-h-60 overflow-y-auto">
              {filteredTopics.map((topic) => {
                const isSelected =
                  value.selected_topics[String(selectedUnitNumber!)]?.includes(topic.title) ?? false;
                const subtopicCount = topic.subtopics.length;
                const hasSubtopics = subtopicCount > 0;
                const subKey = `${selectedUnitNumber}::${topic.title}`;
                const selectedSubtopics = value.selected_subtopics[subKey] || [];

                return (
                  <div key={topic.id} className="group">
                    <button
                      type="button"
                      onClick={() => handleTopicSelect(topic.title)}
                      className={cn(
                        "min-h-8 rounded-full border px-3 py-1.5 text-xs font-medium transition flex items-center gap-1.5",
                        isSelected
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-background text-muted-foreground hover:border-foreground/30"
                      )}
                      disabled={disabled}
                      aria-pressed={isSelected}
                    >
                      {topic.title}
                      {hasSubtopics && (
                        <span className="rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">
                          {subtopicCount} subtopic{subtopicCount === 1 ? "" : "s"}
                        </span>
                      )}
                    </button>

                    {/* Subtopics - shown when topic is selected */}
                    {isSelected && hasSubtopics && (
                      <div className="mt-1 ml-2 flex flex-wrap gap-1">
                        {topic.subtopics.map((subtopic) => {
                          const subSelected = selectedSubtopics.includes(subtopic.title);
                          return (
                            <button
                              key={subtopic.id}
                              type="button"
                              onClick={() => handleSubtopicSelect(topic.title, subtopic.title)}
                              className={cn(
                                "min-h-7 rounded-full border px-2.5 py-1 text-[11px] font-medium transition",
                                subSelected
                                  ? "border-primary bg-primary/10 text-primary"
                                  : "border-border bg-background text-muted-foreground hover:border-foreground/30"
                              )}
                              disabled={disabled}
                              aria-pressed={subSelected}
                            >
                              {subtopic.title}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </StudyField>

      {/* Scope Summary & Clear */}
      {showScopeSelector && (
        <div className="rounded-lg border border-border bg-muted/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium uppercase tracking-[0.1em] text-muted-foreground">
              Generation scope
            </p>
            {hasSelection && (
              <button
                type="button"
                onClick={clearAll}
                className="min-h-8 rounded-full border border-border bg-background px-3 py-1 text-[11px] font-medium text-muted-foreground transition hover:border-foreground/30"
                disabled={disabled}
              >
                Clear all
              </button>
            )}
          </div>
          <div className="mt-2 text-[11px] leading-5 text-muted-foreground">
            {(() => {
              if (!hasSelection) return "All units and topics will be included.";
              const parts: string[] = [];
              if (value.selected_units.length > 0) {
                parts.push(`${value.selected_units.length} unit(s) selected`);
              }
              const topicCount = Object.values(value.selected_topics).reduce(
                (sum, arr) => sum + arr.length,
                0
              );
              if (topicCount > 0) {
                parts.push(`${topicCount} topic(s) selected`);
              }
              const subtopicCount = Object.values(value.selected_subtopics).reduce(
                (sum, arr) => sum + arr.length,
                0
              );
              if (subtopicCount > 0) {
                parts.push(`${subtopicCount} subtopic(s) selected`);
              }
              return parts.join(" · ");
            })()}
          </div>
        </div>
      )}

      {/* Learning Scope Selector */}
      {showScopeSelector && (
        <StudyField label="Learning scope" hint="Default: Single Topic">
          <select className={studyInputClass} disabled={disabled}>
            <option value="single_topic">Single Topic</option>
            <option value="entire_unit">Entire Unit</option>
            <option value="multiple_topics">Multiple Topics</option>
            <option value="entire_syllabus">Entire Syllabus</option>
            <option value="weak_topics">Weak Topics (from quiz performance)</option>
          </select>
        </StudyField>
      )}
    </div>
  );
}