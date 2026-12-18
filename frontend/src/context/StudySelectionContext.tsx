"use client";

import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from "react";
import type { StudyScope } from "@/lib/types";
import { emptyScope } from "@/components/StudyUi";
import { getDocumentOutline } from "@/lib/api";
import type { OutlineUnit, OutlineTopic, OutlineSubtopic } from "@/lib/types";

interface StudySelectionState {
  // Current selection
  scope: StudyScope;
  // Document context
  documentId: string | null;
  documentSubject: string | null;
  // Units and topics for the selected document (for validation)
  availableUnits: Array<{ unit_number: number; title: string | null; topics: Array<{ title: string; subtopics: string[] }> }>;
  // Loading/error states
  loading: boolean;
  error: string | null;
  
  // Actions
  setDocument: (documentId: string, subject?: string) => void;
  setUnit: (unitNumber: number) => void;
  setTopic: (unitNumber: number, topicTitle: string) => void;
  setSubtopic: (unitNumber: number, topicTitle: string, subtopicTitle: string) => void;
  setScope: (scope: StudyScope) => void;
  clearSelection: () => void;
  loadDocumentData: (documentId: string) => Promise<void>;
  clearStaleSelection: () => void;
}

const StudySelectionContext = createContext<StudySelectionState | null>(null);

function transformOutlineUnits(units: OutlineUnit[]): Array<{ unit_number: number; title: string | null; topics: Array<{ title: string; subtopics: string[] }> }> {
  return units.map((unit: OutlineUnit) => ({
    unit_number: unit.unit_number,
    title: unit.title,
    topics: unit.topics.map((topic: OutlineTopic) => ({
      title: topic.title,
      subtopics: topic.subtopics.map((sub: OutlineSubtopic) => sub.title),
    })),
  }));
}

export function StudySelectionProvider({ children }: { children: ReactNode }) {
  const [scope, setScopeState] = useState<StudyScope>(emptyScope());
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [documentSubject, setDocumentSubject] = useState<string | null>(null);
  const [availableUnits, setAvailableUnits] = useState<StudySelectionState["availableUnits"]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearStaleSelection = useCallback(() => {
    setDocumentId(null);
    setDocumentSubject(null);
    setAvailableUnits([]);
    setScopeState(emptyScope());
    setError(null);
    
    // Clear localStorage for all possible document IDs
    if (typeof window !== "undefined") {
      // We can't iterate all localStorage keys easily, but we can clear the current document's key
      // The actual documentId is now null, so we just ensure no stale data persists
    }
  }, []);

  // Load document outline when documentId changes
  const loadDocumentData = useCallback(async (docId: string) => {
    setLoading(true);
    setError(null);
    try {
      const data = await getDocumentOutline(docId);
      setAvailableUnits(transformOutlineUnits(data.units || []));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to load document data";
      setError(message);
      setAvailableUnits([]);
      
      // If document not found (404) or access denied (403), clear the stale selection
      if (message.includes("404") || message.includes("403") || message.includes("Not Found") || message.includes("Access denied")) {
        clearStaleSelection();
      }
    } finally {
      setLoading(false);
    }
  }, [clearStaleSelection]);

  const setDocument = useCallback((docId: string, subject?: string) => {
    setDocumentId(docId);
    setDocumentSubject(subject || null);
    // Reset scope when document changes
    setScopeState(emptyScope());
    if (docId) {
      loadDocumentData(docId);
    } else {
      setAvailableUnits([]);
    }
  }, [loadDocumentData]);

  const setUnit = useCallback((unitNumber: number) => {
    setScopeState((prev) => ({
      ...prev,
      selected_units: prev.selected_units.includes(unitNumber)
        ? prev.selected_units.filter((u) => u !== unitNumber)
        : [...prev.selected_units, unitNumber].sort((a, b) => a - b),
      selected_topics: {},
      selected_subtopics: {},
    }));
  }, []);

  const setTopic = useCallback((unitNumber: number, topicTitle: string) => {
    setScopeState((prev) => {
      const unitKey = String(unitNumber);
      const currentTopics = prev.selected_topics[unitKey] || [];
      const nextTopics = currentTopics.includes(topicTitle)
        ? currentTopics.filter((t) => t !== topicTitle)
        : [...currentTopics, topicTitle];
      
      // If no units selected, add this unit
      const selectedUnits = prev.selected_units.includes(unitNumber)
        ? prev.selected_units
        : [...prev.selected_units, unitNumber].sort((a, b) => a - b);

      return {
        ...prev,
        selected_units: selectedUnits,
        selected_topics: {
          ...prev.selected_topics,
          [unitKey]: nextTopics,
        },
        selected_subtopics: {
          ...prev.selected_subtopics,
          // Clear subtopics for this topic
          [`${unitNumber}::${topicTitle}`]: [],
        },
      };
    });
  }, []);

  const setSubtopic = useCallback((unitNumber: number, topicTitle: string, subtopicTitle: string) => {
    setScopeState((prev) => {
      const subKey = `${unitNumber}::${topicTitle}`;
      const currentSubtopics = prev.selected_subtopics[subKey] || [];
      const nextSubtopics = currentSubtopics.includes(subtopicTitle)
        ? currentSubtopics.filter((s) => s !== subtopicTitle)
        : [...currentSubtopics, subtopicTitle];

      // Ensure topic is selected
      const unitKey = String(unitNumber);
      const currentTopics = prev.selected_topics[unitKey] || [];
      const nextTopics = currentTopics.includes(topicTitle)
        ? currentTopics
        : [...currentTopics, topicTitle];

      // Ensure unit is selected
      const selectedUnits = prev.selected_units.includes(unitNumber)
        ? prev.selected_units
        : [...prev.selected_units, unitNumber].sort((a, b) => a - b);

      return {
        ...prev,
        selected_units: selectedUnits,
        selected_topics: {
          ...prev.selected_topics,
          [unitKey]: nextTopics,
        },
        selected_subtopics: {
          ...prev.selected_subtopics,
          [subKey]: nextSubtopics,
        },
      };
    });
  }, []);

  const setScope = useCallback((newScope: StudyScope) => {
    setScopeState(newScope);
  }, []);

  const clearSelection = useCallback(() => {
    setScopeState(emptyScope());
  }, []);

  // Persist to localStorage
  useEffect(() => {
    if (typeof window !== "undefined" && documentId) {
      const key = `examforge_study_selection_${documentId}`;
      localStorage.setItem(key, JSON.stringify({
        scope,
        documentSubject,
      }));
    }
  }, [scope, documentId, documentSubject]);

  // Restore from localStorage on mount
  useEffect(() => {
    if (typeof window !== "undefined" && documentId) {
      const key = `examforge_study_selection_${documentId}`;
      const saved = localStorage.getItem(key);
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (parsed.scope) {
            setTimeout(() => setScopeState(parsed.scope), 0);
          }
          if (parsed.documentSubject) {
            setTimeout(() => setDocumentSubject(parsed.documentSubject), 0);
          }
        } catch {
          // Ignore parse errors
        }
      }
    }
  }, [documentId]);

  // Clear stale selection when error indicates document access issue
  useEffect(() => {
    if (error && (error.includes("404") || error.includes("403") || error.includes("Not Found") || error.includes("Access denied"))) {
      // Use setTimeout to avoid calling setState synchronously in effect
      setTimeout(() => clearStaleSelection(), 0);
    }
  }, [error, clearStaleSelection]);

  const value: StudySelectionState = {
    scope,
    documentId,
    documentSubject,
    availableUnits,
    loading,
    error,
    setDocument,
    setUnit,
    setTopic,
    setSubtopic,
    setScope,
    clearSelection,
    loadDocumentData,
    clearStaleSelection,
  };

  return (
    <StudySelectionContext.Provider value={value}>
      {children}
    </StudySelectionContext.Provider>
  );
}

export function useStudySelection() {
  const context = useContext(StudySelectionContext);
  if (!context) {
    throw new Error("useStudySelection must be used within a StudySelectionProvider");
  }
  return context;
}