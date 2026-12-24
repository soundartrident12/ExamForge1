"use client";

import { ChevronDown, ChevronRight, Search, UploadCloud } from "lucide-react";
import { useEffect, useState } from "react";
import { SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useSyllabusUpload } from "@/components/syllabus/SyllabusUploadProvider";
import { isReady } from "@/components/syllabus/shared";
import { useStudySelection } from "@/context/StudySelectionContext";
import { useStudyDocumentsContext } from "@/components/StudyUi";
import { allSelection, describeSelection, topicKey, subtopicKey, topicState, unitState, toggleTopic, toggleUnit, toggleSubtopic, type CheckState } from "@/lib/studySelectionUtils";
import type { DocumentOutline } from "@/lib/types";

function Checkbox({ state, label, onChange }: { state: CheckState; label: string; onChange: () => void }) {
  return <input type="checkbox" aria-label={label} checked={state === "all"} ref={(node) => { if (node) node.indeterminate = state === "partial"; }} onChange={onChange} className="size-4 shrink-0 cursor-pointer accent-[#2563EB]" />;
}

export function StudySelectionDrawer({ open, onApply }: { open: boolean; onApply: () => void }) {
  const selection = useStudySelection();
  const { openUpload } = useSyllabusUpload();
  const { documents: allDocuments, loading, error } = useStudyDocumentsContext();
  const documents = allDocuments.filter((doc) => isReady(doc));
  const [documentId, setDocumentId] = useState(selection.documentId);
  const [ids, setIds] = useState(selection.ids);
  const [outline, setOutline] = useState<DocumentOutline | null>(selection.outline);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  const [query, setQuery] = useState("");
  const [documentSearch, setDocumentSearch] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [retry, setRetry] = useState(0);
  const current = outline?.document_id === documentId ? outline : null;
  const detail = describeSelection(current, ids);
  const canClearApplied = selection.valid && documentId === selection.documentId && ids.length === 0;
  const canApply = !!current && (detail.valid || canClearApplied);
  const loadOutline = selection.loadOutline;

  useEffect(() => {
    if (!open || !documentId || current) return;
    let cancelled = false;
    void loadOutline(documentId).then((data) => {
      if (!cancelled) setOutline(data);
    }).catch((error) => {
      if (!cancelled) setFailure({ id: documentId, message: error instanceof Error ? error.message : "Unable to load outline." });
    });
    return () => { cancelled = true; };
  }, [open, documentId, current, loadOutline, retry]);

  const matches = (label: string) => label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const searching = !!query.trim();
  const visibleUnits = current?.units.filter((unit) => !searching || matches("Unit " + unit.unit_number + " " + unit.title) || unit.topics.some((topic) => matches(topic.title) || topic.subtopics.some((sub) => matches(sub.title)))) ?? [];
  const selected = new Set(ids);
  const toggleExpanded = (id: string) => setExpanded((previous) => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  return (
    <SheetContent side="right" className="z-[2147483647] h-dvh w-full max-w-none gap-0 bg-white p-0 text-[#414F60] shadow-none sm:max-w-[440px] data-[state=open]:duration-200 motion-reduce:animate-none">
      <header className="border-b border-[#E5E7EB] px-5 py-5 pr-12">
        <SheetTitle className="text-lg text-[#28384B]">Select study material</SheetTitle>
        <SheetDescription className="mt-1 text-sm text-[#414F60]">Choose the syllabus, units and topics to study.</SheetDescription>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-sm font-semibold text-[#28384B]" htmlFor="syllabus-search">Syllabus</label>
            <button
              type="button"
              data-testid="study-upload-syllabus"
              onClick={() => openUpload({
                onConfirmed: (doc) => {
                  if (documentId && documentId !== selection.documentId) selection.cancelOutline(documentId);
                  setDocumentId(doc.document_id);
                  setIds([]);
                  setExpanded(new Set());
                  setQuery("");
                  setFailure(null);
                },
              })}
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-semibold text-[#1D4ED8] hover:underline focus-visible:outline-2 focus-visible:outline-[#2563EB]"
            >
              <UploadCloud className="size-3.5" aria-hidden /> Upload new
            </button>
          </div>
          <input id="syllabus-search" value={documentSearch} onChange={(e) => setDocumentSearch(e.target.value)} placeholder="Search syllabuses..." className="w-full rounded-lg border border-[#E5E7EB] px-3 py-2 text-sm" />
          <select aria-label="Syllabus" className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-2 text-sm" value={documentId} onChange={(e) => { if (documentId !== selection.documentId) selection.cancelOutline(documentId); setDocumentId(e.target.value); setIds([]); setExpanded(new Set()); setQuery(""); setFailure(null); }}>
            <option value="">Choose a syllabus</option>
            {documents.filter((doc) => doc.document_id === documentId || (doc.subject_name || doc.original_filename).toLocaleLowerCase().includes(documentSearch.toLocaleLowerCase())).map((doc) => (
              <option key={doc.document_id} value={doc.document_id}>{doc.subject_name || doc.original_filename}</option>
            ))}
          </select>
          {loading && <p className="text-sm text-slate-500">Loading syllabuses...</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {selection.error && <p role="alert" className="text-sm text-red-700">Saved selection could not be restored. Choose the syllabus again.</p>}
          {!loading && !error && !documents.length && (
            <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#FCFBF8] px-3 py-3 text-sm text-[#64748B]">
              <p>No ready syllabus yet. Upload a syllabus PDF to start studying.</p>
            </div>
          )}
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-3 size-4 text-slate-500" aria-hidden />
          <input aria-label="Search units and topics" placeholder="Search units and topics..." value={query} onChange={(e) => setQuery(e.target.value)} className="w-full rounded-lg border border-[#E5E7EB] py-2.5 pl-9 pr-3 text-sm" />
        </div>
        {documentId && !current && (failure?.id === documentId ? <p role="alert" className="text-sm text-red-700">{failure.message} <button type="button" className="underline" onClick={() => { setFailure(null); setRetry((value) => value + 1); }}>Retry</button></p> : <p className="text-sm text-slate-500">Loading syllabus outline...</p>)}
        {current && <div className="space-y-2">
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#E5E7EB] px-3 py-3 font-semibold text-sm">
            <Checkbox label="Select all" state={detail.full ? "all" : detail.valid ? "partial" : "none"} onChange={() => setIds(detail.full ? [] : allSelection(current))} /> Select all
          </label>
          {visibleUnits.map((unit) => {
            const unitMatches = !searching || matches("Unit " + unit.unit_number + " " + unit.title);
            const unitOpen = searching || expanded.has(unit.id);
            const shortTitle = unit.title.length > 100 ? unit.title.slice(0, 97) + "..." : unit.title;
            return (
              <div key={unit.id} className="rounded-lg border border-[#E5E7EB]">
                <div className="flex items-start gap-2 px-3 py-3 text-sm">
                  <button type="button" aria-expanded={unitOpen} aria-label={"Expand Unit " + unit.unit_number} onClick={() => toggleExpanded(unit.id)} className="shrink-0 text-slate-500">{unitOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</button>
                  <Checkbox label={"Select Unit " + unit.unit_number} state={unitState(unit, selected)} onChange={() => setIds((old) => toggleUnit(old, unit))} />
                  <span className="min-w-0 font-semibold text-[#28384B]" title={unit.title}>Unit {unit.unit_number} — {shortTitle}</span>
                </div>
                {unitOpen && <div className="space-y-1 border-t border-[#E5E7EB] px-3 py-2">
                  {unit.topics.filter((topic) => unitMatches || matches(topic.title) || topic.subtopics.some((sub) => matches(sub.title))).map((topic) => {
                    const topicOpen = searching || expanded.has(topic.id);
                    return <div key={topic.id} className="pl-3">
                      <div className="flex items-start gap-2 py-2 text-sm">
                        {topic.subtopics.length ? <button type="button" aria-label={"Expand " + topic.title} aria-expanded={topicOpen} onClick={() => toggleExpanded(topic.id)} className="shrink-0 text-slate-500">{topicOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}</button> : <span className="size-4 shrink-0" />}
                        <Checkbox label={"Select " + topic.title} state={topicState(topic, selected)} onChange={() => setIds((old) => toggleTopic(old, topic))} />
                        <span className="min-w-0">{topic.title}</span>
                      </div>
                      {topicOpen && topic.subtopics.filter((sub) => unitMatches || matches(topic.title) || matches(sub.title)).map((sub) => <label key={sub.id} className="ml-8 flex cursor-pointer items-start gap-2 py-1.5 text-sm"><Checkbox label={"Select " + sub.title} state={selected.has(topicKey(topic)) || selected.has(subtopicKey(topic, sub)) ? "all" : "none"} onChange={() => setIds((old) => toggleSubtopic(old, topic, sub))} />{sub.title}</label>)}
                    </div>;
                  })}
                  {!unit.topics.length && <p className="text-xs text-slate-500">No extracted topics.</p>}
                </div>}
              </div>
            );
          })}
          {!current.units.length && <p className="text-sm text-slate-500">No extracted units are available.</p>}
          {!!current.units.length && !visibleUnits.length && <p className="text-sm text-slate-500">No matching units, topics or subtopics.</p>}
        </div>}
      </div>
      <footer className="space-y-3 border-t border-[#E5E7EB] px-5 py-4">
        <p className="text-sm font-medium text-[#384354]" aria-live="polite">{detail.counts.units} {detail.counts.units === 1 ? "Unit" : "Units"} · {detail.counts.topics} {detail.counts.topics === 1 ? "Topic" : "Topics"} · {detail.counts.subtopics} {detail.counts.subtopics === 1 ? "Subtopic" : "Subtopics"} selected</p>
        {detail.ambiguous && <p role="alert" className="text-xs text-red-700">Duplicate topic titles cannot be distinguished by the generation API. Choose another unit.</p>}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="rounded-lg border border-[#E5E7EB] px-3 py-2.5 text-sm font-semibold" onClick={() => setIds([])}>Clear Selection</button>
          <button type="button" className="rounded-lg bg-[#2563EB] px-3 py-2.5 text-sm font-semibold text-white disabled:opacity-50" disabled={!canApply} onClick={() => { if (current && canApply) { selection.applySelection({ documentId, ids }, current); onApply(); } }}>Apply Selection</button>
        </div>
      </footer>
    </SheetContent>
  );
}
