"use client";

import { Check, ChevronDown, ChevronRight, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import type { DocumentOutline } from "@/lib/types";
import {
  allSelection,
  emptySelection,
  selectionCounts,
  subtopicChecked,
  toggleSubtopic,
  toggleTopic,
  toggleUnit,
  topicChecked,
  topicIndeterminate,
  unitChecked,
  unitIndeterminate,
  type WorkspaceSelection,
} from "@/lib/workspace";

function PageTag({ start, end }: { start: number; end: number }) {
  return (
    <span className="shrink-0 rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[9px] font-medium tabular-nums text-muted-foreground">
      p. {start}
      {end !== start ? `–${end}` : ""}
    </span>
  );
}

function TreeCheckbox({
  checked,
  indeterminate = false,
  label,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <input
      ref={(node) => {
        if (node) node.indeterminate = indeterminate;
      }}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={label}
      className="mt-0.5 size-4 shrink-0 cursor-pointer rounded border-input accent-foreground"
    />
  );
}

export function TopicTree({
  outline,
  selection,
  onChange,
  onJumpToPage,
}: {
  outline: DocumentOutline;
  selection: WorkspaceSelection;
  onChange: (selection: WorkspaceSelection) => void;
  onJumpToPage: (page: number) => void;
}) {
  const [collapsedUnits, setCollapsedUnits] = useState<Set<string>>(new Set());
  const [collapsedTopics, setCollapsedTopics] = useState<Set<string>>(new Set());

  const counts = useMemo(
    () => selectionCounts(outline, selection),
    [outline, selection],
  );
  const allSelected = useMemo(() => {
    const all = allSelection(outline);
    return all.topicIds.every((id) => selection.topicIds.includes(id));
  }, [outline, selection]);

  function toggleUnitExpanded(unitId: string) {
    setCollapsedUnits((current) => {
      const next = new Set(current);
      if (next.has(unitId)) next.delete(unitId);
      else next.add(unitId);
      return next;
    });
  }

  function toggleTopicExpanded(topicId: string) {
    setCollapsedTopics((current) => {
      const next = new Set(current);
      if (next.has(topicId)) next.delete(topicId);
      else next.add(topicId);
      return next;
    });
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-white px-3 py-2">
        <Badge variant="muted" className="tabular-nums">
          {counts.subtopics}/{counts.subtopicsTotal} subtopics
        </Badge>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChange(allSelection(outline))}
            disabled={allSelected}
            className="inline-flex min-h-7 items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[10px] font-semibold text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Check className="size-3" />
            All
          </button>
          <button
            type="button"
            onClick={() => onChange(emptySelection())}
            disabled={selection.topicIds.length === 0}
            className="inline-flex min-h-7 items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-[10px] font-semibold text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
          >
            <X className="size-3" />
            Clear
          </button>
        </div>
      </div>
      <div className="min-h-0 overflow-y-auto overscroll-contain">
        {outline.units.map((unit) => {
          const unitOpen = !collapsedUnits.has(unit.id);
          const selectedTopicCount = unit.topics.filter((topic) =>
            topicChecked(selection, topic.id),
          ).length;
          return (
            <div key={unit.id} className="border-b border-border/70 last:border-b-0">
              <div className="flex items-start gap-2 px-3 py-2 hover:bg-muted/30">
                <TreeCheckbox
                  checked={unitChecked(selection, unit)}
                  indeterminate={unitIndeterminate(selection, unit)}
                  label={`Select all topics in Unit ${unit.unit_number}`}
                  onChange={() => onChange(toggleUnit(outline, selection, unit.id))}
                />
                <button
                  type="button"
                  onClick={() => toggleUnitExpanded(unit.id)}
                  aria-expanded={unitOpen}
                  className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
                >
                  <span className="mt-0.5 grid size-4 shrink-0 place-items-center text-muted-foreground">
                    {unitOpen ? (
                      <ChevronDown className="size-3.5" />
                    ) : (
                      <ChevronRight className="size-3.5" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-xs font-semibold leading-5 text-foreground">
                        Unit {unit.unit_number}
                        {unit.title ? ` · ${unit.title}` : ""}
                      </span>
                      <PageTag start={unit.page_start} end={unit.page_end} />
                    </span>
                    <span className="mt-0.5 block text-[10px] leading-4 text-muted-foreground">
                      {unit.topics.length} topics
                      {selectedTopicCount ? ` · ${selectedTopicCount} selected` : ""}
                    </span>
                  </span>
                </button>
              </div>
              {unitOpen ? (
                <div>
                  {unit.topics.map((topic) => {
                    const topicOpen = !collapsedTopics.has(topic.id);
                    const selectedSubtopicCount = topic.subtopics.filter((item) =>
                      subtopicChecked(selection, item.id),
                    ).length;
                    return (
                      <div key={topic.id}>
                        <div className="flex items-start gap-2 px-3 py-1.5 pl-7 hover:bg-muted/30">
                          <TreeCheckbox
                            checked={topicChecked(selection, topic.id)}
                            indeterminate={topicIndeterminate(selection, topic)}
                            label={`Select ${topic.title}`}
                            onChange={() =>
                              onChange(toggleTopic(outline, selection, topic.id))
                            }
                          />
                          <button
                            type="button"
                            onClick={() => toggleTopicExpanded(topic.id)}
                            aria-expanded={topicOpen}
                            className="mt-0.5 grid size-4 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
                            aria-label={
                              topicOpen
                                ? `Collapse ${topic.title}`
                                : `Expand ${topic.title}`
                            }
                          >
                            {topic.subtopics.length ? (
                              topicOpen ? (
                                <ChevronDown className="size-3.5" />
                              ) : (
                                <ChevronRight className="size-3.5" />
                              )
                            ) : (
                              <span className="block size-3.5" />
                            )}
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <button
                                type="button"
                                onClick={() => onJumpToPage(topic.page_start)}
                                title={`Open page ${topic.page_start}`}
                                className="min-w-0 text-left text-xs font-medium leading-5 text-foreground hover:underline"
                              >
                                {topic.title}
                              </button>
                              <PageTag start={topic.page_start} end={topic.page_end} />
                            </div>
                            {topic.subtopics.length ? (
                              <p className="text-[10px] leading-4 text-muted-foreground">
                                {topic.subtopics.length} subtopics
                                {selectedSubtopicCount
                                  ? ` · ${selectedSubtopicCount} selected`
                                  : ""}
                              </p>
                            ) : null}
                          </div>
                        </div>
                        {topicOpen && topic.subtopics.length ? (
                          <div className="pb-1">
                            {topic.subtopics.map((subtopic) => (
                              <div
                                key={subtopic.id}
                                className="flex items-start gap-2 px-3 py-1 pl-14 hover:bg-muted/30"
                              >
                                <TreeCheckbox
                                  checked={subtopicChecked(selection, subtopic.id)}
                                  label={`Select ${subtopic.title}`}
                                  onChange={() =>
                                    onChange(
                                      toggleSubtopic(
                                        outline,
                                        selection,
                                        subtopic.id,
                                      ),
                                    )
                                  }
                                />
                                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onJumpToPage(subtopic.page_start)
                                    }
                                    title={`Open page ${subtopic.page_start}`}
                                    className="min-w-0 text-left text-[11px] leading-4 text-muted-foreground hover:text-foreground hover:underline"
                                  >
                                    {subtopic.title}
                                  </button>
                                  <PageTag
                                    start={subtopic.page_start}
                                    end={subtopic.page_end}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
