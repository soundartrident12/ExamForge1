"use client";

import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Eye,
  FileText,
} from "lucide-react";
import { useState } from "react";
import { documentFileUrl } from "@/lib/api";
import type { DocumentResponse } from "@/lib/types";
import {
  documentSubtopicCount,
  documentSubject,
  documentTopicCount,
  documentUnitCount,
  syllabusFieldClass,
  type SyllabusDraft,
} from "@/components/syllabus/shared";
import { SyllabusStatusBadge } from "@/components/syllabus/SyllabusStatusBadge";
import { cn } from "@/lib/utils";

interface SyllabusPreviewPanelProps {
  document: DocumentResponse;
  draft: SyllabusDraft;
  onDraftChange: (next: SyllabusDraft) => void;
  metadataEditable?: boolean;
  structureEditable?: boolean;
  idPrefix?: string;
}

export function SyllabusPreviewPanel({
  document,
  draft,
  onDraftChange,
  metadataEditable = false,
  structureEditable = false,
  idPrefix = "syllabus-preview",
}: SyllabusPreviewPanelProps) {
  const [expandedUnits, setExpandedUnits] = useState<Set<number>>(() => {
    const units = [...(draft.units || [])].sort(
      (a, b) => a.unit_number - b.unit_number,
    );
    const first = units[0];
    return new Set(first ? [first.unit_number] : []);
  });
  const [expandedTopics, setExpandedTopics] = useState<Set<string>>(() => {
    const units = [...(draft.units || [])].sort(
      (a, b) => a.unit_number - b.unit_number,
    );
    const first = units[0];
    return new Set(
      first
        ? first.topics.map((_, index) => `${first.unit_number}:${index}`)
        : [],
    );
  });
  const [showPdf, setShowPdf] = useState(false);

  const structure = [...draft.units].sort((a, b) => a.unit_number - b.unit_number);
  const countUnits = documentUnitCount(document) || structure.length;
  const countTopics = documentTopicCount(document);
  const countSubtopics = documentSubtopicCount(document);
  const status = document.extraction_status || "ready";

  function updateDraft(next: SyllabusDraft) {
    onDraftChange(next);
  }

  function updateUnitTitle(unitNumber: number, title: string) {
    updateDraft({
      ...draft,
      units: draft.units.map((unit) =>
        unit.unit_number === unitNumber ? { ...unit, title } : unit,
      ),
    });
  }

  function updateTopicTitle(unitNumber: number, topicIndex: number, title: string) {
    updateDraft({
      ...draft,
      units: draft.units.map((unit) =>
        unit.unit_number !== unitNumber
          ? unit
          : {
              ...unit,
              topics: unit.topics.map((topic, index) =>
                index === topicIndex ? { ...topic, title } : topic,
              ),
            },
      ),
    });
  }

  function updateSubtopic(
    unitNumber: number,
    topicIndex: number,
    subtopicIndex: number,
    value: string,
  ) {
    updateDraft({
      ...draft,
      units: draft.units.map((unit) =>
        unit.unit_number !== unitNumber
          ? unit
          : {
              ...unit,
              topics: unit.topics.map((topic, index) =>
                index === topicIndex
                  ? {
                      ...topic,
                      subtopics: topic.subtopics.map((subtopic, subIndex) =>
                        subIndex === subtopicIndex ? value : subtopic,
                      ),
                    }
                  : topic,
              ),
            },
      ),
    });
  }

  function toggleUnit(unitNumber: number) {
    setExpandedUnits((current) => {
      const next = new Set(current);
      if (next.has(unitNumber)) next.delete(unitNumber);
      else next.add(unitNumber);
      return next;
    });
  }

  function toggleTopic(key: string) {
    setExpandedTopics((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="space-y-4" data-testid="syllabus-preview">
      <section className="rounded-xl border border-[#E2E8F0] bg-white p-4">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-[#EFF6FF] text-[#2563EB]">
            <FileText className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="min-w-0 break-words text-base font-semibold text-[#28384B]">
                {metadataEditable ? (
                  draft.subject_name.trim() || documentSubject(document)
                ) : (
                  documentSubject(document)
                )}
              </h2>
              <SyllabusStatusBadge status={status} />
            </div>
            <p className="mt-0.5 truncate text-xs text-[#64748B]" title={document.original_filename}>
              {document.original_filename}
              {document.page_count ? ` · ${document.page_count} pages` : ""}
            </p>
          </div>
        </div>

        <dl className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-center">
          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">Units</dt>
            <dd className="mt-0.5 text-base font-semibold text-[#28384B]">{countUnits}</dd>
          </div>
          <div className="border-x border-[#E2E8F0]">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">Topics</dt>
            <dd className="mt-0.5 text-base font-semibold text-[#28384B]">{countTopics}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">Subtopics</dt>
            <dd className="mt-0.5 text-base font-semibold text-[#28384B]">{countSubtopics}</dd>
          </div>
        </dl>

        {status === "failed" ? (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs leading-5 text-[#B91C1C]"
          >
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              {document.extraction_error ||
                "Extraction failed. Try extracting the PDF again."}
            </span>
          </div>
        ) : null}

        {metadataEditable ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-[#28384B]">
              <span>
                Subject name <span className="font-normal text-[#64748B]">Required</span>
              </span>
              <input
                id={`${idPrefix}-subject`}
                className={cn(syllabusFieldClass, "mt-1.5")}
                value={draft.subject_name}
                onChange={(event) =>
                  updateDraft({ ...draft, subject_name: event.target.value })
                }
                placeholder="Data Structures and Algorithms"
                maxLength={255}
              />
            </label>
            <label className="block text-xs font-semibold text-[#28384B]">
              <span>
                Course code <span className="font-normal text-[#64748B]">Optional</span>
              </span>
              <input
                id={`${idPrefix}-code`}
                className={cn(syllabusFieldClass, "mt-1.5")}
                value={draft.course_code}
                onChange={(event) =>
                  updateDraft({ ...draft, course_code: event.target.value })
                }
                placeholder="CS301"
                maxLength={100}
              />
            </label>
          </div>
        ) : (
          <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">Subject</dt>
              <dd className="mt-0.5 break-words font-medium text-[#28384B]">
                {documentSubject(document)}
              </dd>
            </div>
            <div>
              <dt className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">Course code</dt>
              <dd className="mt-0.5 break-words font-medium text-[#28384B]">
                {document.course_code || "—"}
              </dd>
            </div>
          </dl>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#28384B] transition hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => setShowPdf((value) => !value)}
            disabled={!document.file_available}
            aria-expanded={showPdf}
            data-testid="preview-original-pdf"
          >
            <Eye className="size-4" aria-hidden />
            {showPdf ? "Hide original PDF" : "Preview original PDF"}
          </button>
          {document.file_available ? (
            <a
              href={documentFileUrl(document.document_id)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 px-1 text-xs font-semibold text-[#1D4ED8] hover:underline"
            >
              Open in new tab
              <ExternalLink className="size-3.5" aria-hidden />
            </a>
          ) : (
            <span className="text-xs text-[#64748B]">
              Original PDF is not available in storage.
            </span>
          )}
        </div>
        {showPdf && document.file_available ? (
          <iframe
            title={`Original PDF preview for ${documentSubject(document)}`}
            src={documentFileUrl(document.document_id)}
            className="mt-3 h-[360px] w-full rounded-lg border border-[#E2E8F0] bg-white"
          />
        ) : null}
      </section>

      <section className="rounded-xl border border-[#E2E8F0] bg-white p-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#28384B]">Extracted structure</h2>
          {structureEditable ? (
            <p className="text-[11px] leading-5 text-[#64748B]">
              Rename titles in place. Counts stay fixed to preserve stable IDs.
            </p>
          ) : null}
        </div>

        {!structure.length ? (
          <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-4 py-5 text-sm text-[#64748B]">
            No units were extracted from this PDF.
          </div>
        ) : (
          <div className="space-y-2">
            {structure.map((unit) => {
              const unitOpen = expandedUnits.has(unit.unit_number);
              const subCount = unit.topics.reduce(
                (sum, topic) => sum + topic.subtopics.length,
                0,
              );
              return (
                <div
                  key={unit.unit_number}
                  className="overflow-hidden rounded-lg border border-[#E2E8F0]"
                  data-testid={`syllabus-unit-${unit.unit_number}`}
                >
                  <button
                    type="button"
                    className="flex min-h-11 w-full items-center gap-2 bg-[#F8FAFC] px-3 py-2 text-left text-sm font-semibold text-[#28384B] transition hover:bg-[#F1F5F9] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#2563EB]"
                    aria-expanded={unitOpen}
                    onClick={() => toggleUnit(unit.unit_number)}
                  >
                    {unitOpen ? (
                      <ChevronDown className="size-4 shrink-0 text-[#64748B]" aria-hidden />
                    ) : (
                      <ChevronRight className="size-4 shrink-0 text-[#64748B]" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 break-words">
                      Unit {unit.unit_number}: {unit.title || "Untitled unit"}
                    </span>
                    <span className="shrink-0 text-[11px] font-medium text-[#64748B]">
                      {unit.topics.length} topics · {subCount} subtopics
                    </span>
                  </button>
                  {unitOpen ? (
                    <div className="space-y-2 border-t border-[#E2E8F0] bg-white p-3">
                      {structureEditable ? (
                        <label className="block text-xs font-semibold text-[#28384B]">
                          Unit {unit.unit_number} title
                          <input
                            className={cn(syllabusFieldClass, "mt-1")}
                            value={unit.title}
                            onChange={(event) =>
                              updateUnitTitle(unit.unit_number, event.target.value)
                            }
                            maxLength={255}
                          />
                        </label>
                      ) : null}
                      {!unit.topics.length ? (
                        <p className="text-xs text-[#64748B]">No topics in this unit.</p>
                      ) : (
                        <div className="space-y-1.5">
                          {unit.topics.map((topic, topicIndex) => {
                            const topicKey = `${unit.unit_number}:${topicIndex}`;
                            const topicOpen = expandedTopics.has(topicKey);
                            return (
                              <div
                                key={topicKey}
                                className="rounded-md border border-[#E2E8F0]"
                                data-testid={`syllabus-topic-${unit.unit_number}-${topicIndex}`}
                              >
                                <button
                                  type="button"
                                  className="flex min-h-9 w-full items-center gap-2 px-2.5 py-1.5 text-left text-sm text-[#28384B] transition hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#2563EB]"
                                  aria-expanded={topicOpen}
                                  onClick={() => toggleTopic(topicKey)}
                                >
                                  {topicOpen ? (
                                    <ChevronDown className="size-3.5 shrink-0 text-[#64748B]" aria-hidden />
                                  ) : (
                                    <ChevronRight className="size-3.5 shrink-0 text-[#64748B]" aria-hidden />
                                  )}
                                  <span className="min-w-0 flex-1 break-words font-medium">
                                    {topic.title || "Untitled topic"}
                                  </span>
                                  <span className="shrink-0 text-[11px] text-[#64748B]">
                                    {topic.subtopics.length} subtopics
                                  </span>
                                </button>
                                {topicOpen ? (
                                  <div className="space-y-1.5 border-t border-[#E2E8F0] bg-[#FCFBF8] px-3 py-2">
                                    {structureEditable ? (
                                      <>
                                        <label className="block text-xs font-semibold text-[#28384B]">
                                          Topic title
                                          <input
                                            className={cn(syllabusFieldClass, "mt-1")}
                                            value={topic.title}
                                            onChange={(event) =>
                                              updateTopicTitle(
                                                unit.unit_number,
                                                topicIndex,
                                                event.target.value,
                                              )
                                            }
                                            maxLength={255}
                                          />
                                        </label>
                                        {topic.subtopics.length ? (
                                          <div className="space-y-1.5">
                                            <p className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
                                              Subtopics
                                            </p>
                                            {topic.subtopics.map((subtopic, subIndex) => (
                                              <label
                                                key={subIndex}
                                                className="block text-xs text-[#414F60]"
                                              >
                                                <span className="sr-only">
                                                  Subtopic {subIndex + 1}
                                                </span>
                                                <input
                                                  aria-label={`Unit ${unit.unit_number} topic ${topicIndex + 1} subtopic ${subIndex + 1}`}
                                                  className={syllabusFieldClass}
                                                  value={subtopic}
                                                  onChange={(event) =>
                                                    updateSubtopic(
                                                      unit.unit_number,
                                                      topicIndex,
                                                      subIndex,
                                                      event.target.value,
                                                    )
                                                  }
                                                  maxLength={255}
                                                />
                                              </label>
                                            ))}
                                          </div>
                                        ) : null}
                                      </>
                                    ) : topic.subtopics.length ? (
                                      <ul className="list-disc space-y-1 pl-4 text-xs leading-5 text-[#414F60]">
                                        {topic.subtopics.map((subtopic, subIndex) => (
                                          <li key={subIndex}>{subtopic}</li>
                                        ))}
                                      </ul>
                                    ) : (
                                      <p className="text-xs text-[#64748B]">
                                        No subtopics listed.
                                      </p>
                                    )}
                                  </div>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

