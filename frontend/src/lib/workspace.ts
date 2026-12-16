import type {
  DocumentOutline,
  OutlineTopic,
  OutlineUnit,
  StudyScope,
} from "./types";

export interface WorkspaceSelection {
  topicIds: string[];
  subtopicIds: string[];
}

export interface TopicScopeEntry {
  unit: OutlineUnit;
  topic: OutlineTopic;
  subtopics: OutlineTopic["subtopics"];
}

export function allSelection(outline: DocumentOutline | null): WorkspaceSelection {
  if (!outline) return { topicIds: [], subtopicIds: [] };
  const topicIds: string[] = [];
  const subtopicIds: string[] = [];
  for (const unit of outline.units) {
    for (const topic of unit.topics) {
      topicIds.push(topic.id);
      for (const subtopic of topic.subtopics) subtopicIds.push(subtopic.id);
    }
  }
  return { topicIds, subtopicIds };
}

export function emptySelection(): WorkspaceSelection {
  return { topicIds: [], subtopicIds: [] };
}

function toSet(values: string[]): Set<string> {
  return new Set(values);
}

function fromSet(values: Set<string>): string[] {
  return [...values];
}

function topicSubtopicIds(topic: OutlineTopic): string[] {
  return topic.subtopics.map((item) => item.id);
}

export function toggleUnit(
  outline: DocumentOutline,
  selection: WorkspaceSelection,
  unitId: string,
): WorkspaceSelection {
  const unit = outline.units.find((item) => item.id === unitId);
  if (!unit) return selection;
  const topics = new Set(selection.topicIds);
  const subtopics = new Set(selection.subtopicIds);
  const unitTopicIds = unit.topics.map((item) => item.id);
  const unitSubtopicIds = unit.topics.flatMap(topicSubtopicIds);
  const allOn = unitTopicIds.every((id) => topics.has(id));

  for (const topicId of unitTopicIds) {
    if (allOn) topics.delete(topicId);
    else topics.add(topicId);
  }
  for (const subtopicId of unitSubtopicIds) {
    if (allOn) subtopics.delete(subtopicId);
    else subtopics.add(subtopicId);
  }
  return { topicIds: fromSet(topics), subtopicIds: fromSet(subtopics) };
}

export function toggleTopic(
  outline: DocumentOutline,
  selection: WorkspaceSelection,
  topicId: string,
): WorkspaceSelection {
  const topic = outline.units
    .flatMap((unit) => unit.topics)
    .find((item) => item.id === topicId);
  if (!topic) return selection;
  const topics = new Set(selection.topicIds);
  const subtopics = new Set(selection.subtopicIds);
  const on = topics.has(topicId);

  if (on) {
    topics.delete(topicId);
    for (const subtopic of topic.subtopics) subtopics.delete(subtopic.id);
  } else {
    topics.add(topicId);
    for (const subtopic of topic.subtopics) subtopics.add(subtopic.id);
  }
  return { topicIds: fromSet(topics), subtopicIds: fromSet(subtopics) };
}

export function toggleSubtopic(
  outline: DocumentOutline,
  selection: WorkspaceSelection,
  subtopicId: string,
): WorkspaceSelection {
  const parent = outline.units
    .flatMap((unit) => unit.topics)
    .find((topic) => topic.subtopics.some((item) => item.id === subtopicId));
  if (!parent) return selection;

  const topics = new Set(selection.topicIds);
  const subtopics = new Set(selection.subtopicIds);
  const siblings = parent.subtopics.map((item) => item.id);
  const selectedSiblings = siblings.filter((id) => subtopics.has(id));
  const parentWasSelected = topics.has(parent.id);
  const on = subtopics.has(subtopicId);

  if (on) {
    subtopics.delete(subtopicId);
    const remaining = siblings.filter((id) => subtopics.has(id));
    if (remaining.length === 0) {
      // Nothing selected in this topic means the topic is out of scope.
      topics.delete(parent.id);
      for (const id of siblings) subtopics.delete(id);
    } else {
      topics.add(parent.id);
    }
  } else {
    subtopics.add(subtopicId);
    if (parentWasSelected && selectedSiblings.length === 0) {
      // A selected topic with no explicit subtopic filter means the whole
      // topic; keep every sibling selected so checking one does not drop them.
      for (const id of siblings) subtopics.add(id);
    } else if (!parentWasSelected) {
      // Starting from an unselected topic: select only this subtopic.
      for (const id of siblings) {
        if (id !== subtopicId) subtopics.delete(id);
      }
    }
    topics.add(parent.id);
  }
  return { topicIds: fromSet(topics), subtopicIds: fromSet(subtopics) };
}

export function topicChecked(
  selection: WorkspaceSelection,
  topicId: string,
): boolean {
  return selection.topicIds.includes(topicId);
}

export function subtopicChecked(
  selection: WorkspaceSelection,
  subtopicId: string,
): boolean {
  return selection.subtopicIds.includes(subtopicId);
}

export function topicIndeterminate(
  selection: WorkspaceSelection,
  topic: OutlineTopic,
): boolean {
  if (!selection.topicIds.includes(topic.id) || topic.subtopics.length === 0) {
    return false;
  }
  const selected = topic.subtopics.filter((item) =>
    selection.subtopicIds.includes(item.id),
  ).length;
  return selected > 0 && selected < topic.subtopics.length;
}

export function unitChecked(
  selection: WorkspaceSelection,
  unit: OutlineUnit,
): boolean {
  return (
    unit.topics.length > 0 &&
    unit.topics.every((topic) => selection.topicIds.includes(topic.id))
  );
}

export function unitIndeterminate(
  selection: WorkspaceSelection,
  unit: OutlineUnit,
): boolean {
  const selected = unit.topics.filter((topic) =>
    selection.topicIds.includes(topic.id),
  ).length;
  return selected > 0 && selected < unit.topics.length;
}

export function selectionCounts(outline: DocumentOutline | null, selection: WorkspaceSelection) {
  if (!outline) return { topics: 0, topicsTotal: 0, subtopics: 0, subtopicsTotal: 0 };
  let topicsTotal = 0;
  let subtopicsTotal = 0;
  for (const unit of outline.units) {
    topicsTotal += unit.topics.length;
    subtopicsTotal += unit.topics.reduce(
      (sum, topic) => sum + topic.subtopics.length,
      0,
    );
  }
  const subtopics = outline.units
    .flatMap((unit) => unit.topics)
    .filter((topic) => selection.topicIds.includes(topic.id))
    .reduce(
      (sum, topic) =>
        sum +
        topic.subtopics.filter((item) => selection.subtopicIds.includes(item.id))
          .length,
      0,
    );
  return {
    topics: selection.topicIds.length,
    topicsTotal,
    subtopics,
    subtopicsTotal,
  };
}

export function selectionEntries(
  outline: DocumentOutline,
  selection: WorkspaceSelection,
): TopicScopeEntry[] {
  const entries: TopicScopeEntry[] = [];
  const subtopicSet = toSet(selection.subtopicIds);
  for (const unit of outline.units) {
    for (const topic of unit.topics) {
      if (!selection.topicIds.includes(topic.id)) continue;
      const subtopics = topic.subtopics.filter((item) =>
        subtopicSet.has(item.id),
      );
      entries.push({ unit, topic, subtopics });
    }
  }
  return entries;
}

export function scopeFromSelection(
  outline: DocumentOutline,
  selection: WorkspaceSelection,
): StudyScope {
  const selectedUnits: number[] = [];
  const selectedTopics: Record<string, string[]> = {};
  const selectedSubtopics: Record<string, string[]> = {};
  const subtopicSet = toSet(selection.subtopicIds);

  for (const unit of outline.units) {
    const topics = unit.topics.filter((topic) =>
      selection.topicIds.includes(topic.id),
    );
    if (!topics.length) continue;
    selectedUnits.push(unit.unit_number);
    selectedTopics[String(unit.unit_number)] = topics.map((topic) => topic.title);
    for (const topic of topics) {
      if (!topic.subtopics.length) continue;
      const subs = topic.subtopics.filter((item) => subtopicSet.has(item.id));
      if (subs.length > 0 && subs.length < topic.subtopics.length) {
        selectedSubtopics[`${unit.unit_number}::${topic.title}`] = subs.map(
          (item) => item.title,
        );
      }
    }
  }
  return {
    selected_units: selectedUnits,
    selected_topics: selectedTopics,
    selected_subtopics: selectedSubtopics,
  };
}

export function paperScopeFromSelection(
  outline: DocumentOutline,
  selection: WorkspaceSelection,
): { selected_units: number[]; selected_topics: Record<string, string[]> } {
  const scope = scopeFromSelection(outline, selection);
  return {
    selected_units: scope.selected_units,
    selected_topics: scope.selected_topics,
  };
}

export function findTopicPage(
  outline: DocumentOutline | null,
  unitNumber: number,
  topicTitle: string | null,
): OutlineTopic | null {
  if (!outline || !topicTitle) return null;
  for (const unit of outline.units) {
    if (unit.unit_number !== unitNumber) continue;
    const topic = unit.topics.find(
      (item) => item.title.trim() === topicTitle.trim(),
    );
    if (topic) return topic;
  }
  return null;
}

export function formatSeconds(value: number): string {
  const total = Math.max(0, Math.round(value));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
