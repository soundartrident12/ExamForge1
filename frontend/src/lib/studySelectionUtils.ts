import type { DocumentOutline, OutlineTopic, OutlineUnit, StudyScope } from "@/lib/types";

export type SelectionKind = "No active selection" | "Single Subtopic" | "Multiple Subtopics" | "Single Topic" | "Multiple Topics" | "Single Unit" | "Multiple Units" | "Full Syllabus" | "Mixed selection";
export type CheckState = "none" | "partial" | "all";
export type Selection = { documentId: string; ids: string[] };

// The outline IDs are scoped to their document. Including the title in each key
// prevents a reordered or replaced outline from restoring a different topic.
export const topicKey = (topic: OutlineTopic) => JSON.stringify([topic.id, topic.title]);
export const subtopicKey = (topic: OutlineTopic, subtopic: OutlineTopic["subtopics"][number]) =>
  JSON.stringify([topic.id, topic.title, subtopic.id, subtopic.title]);

export function topicState(topic: OutlineTopic, ids: Set<string>): CheckState {
  if (ids.has(topicKey(topic))) return "all";
  const count = topic.subtopics.filter((sub) => ids.has(subtopicKey(topic, sub))).length;
  return count === 0 ? "none" : count === topic.subtopics.length ? "all" : "partial";
}

export function unitState(unit: OutlineUnit, ids: Set<string>): CheckState {
  const states = unit.topics.map((topic) => topicState(topic, ids));
  return states.length && states.every((state) => state === "all") ? "all" :
    states.some((state) => state !== "none") ? "partial" : "none";
}

function setTopic(ids: Set<string>, topic: OutlineTopic, checked: boolean) {
  ids.delete(topicKey(topic));
  topic.subtopics.forEach((sub) => ids.delete(subtopicKey(topic, sub)));
  if (checked) ids.add(topicKey(topic));
}

export function toggleTopic(ids: string[], topic: OutlineTopic): string[] {
  const next = new Set(ids);
  setTopic(next, topic, topicState(topic, next) !== "all");
  return [...next];
}

export function toggleUnit(ids: string[], unit: OutlineUnit): string[] {
  const next = new Set(ids);
  const checked = unitState(unit, next) !== "all";
  unit.topics.forEach((topic) => setTopic(next, topic, checked));
  return [...next];
}

export function toggleSubtopic(ids: string[], topic: OutlineTopic, sub: OutlineTopic["subtopics"][number]): string[] {
  const next = new Set(ids);
  if (next.delete(topicKey(topic))) {
    topic.subtopics.forEach((item) => next.add(subtopicKey(topic, item)));
  }
  const key = subtopicKey(topic, sub);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return [...next];
}

export function allSelection(outline: DocumentOutline): string[] {
  return outline.units.flatMap((unit) => unit.topics.map(topicKey));
}

export function validateSelection(outline: DocumentOutline, ids: string[]): string[] {
  const valid = new Set(outline.units.flatMap((unit) => unit.topics.flatMap((topic) =>
    [topicKey(topic), ...topic.subtopics.map((sub) => subtopicKey(topic, sub))])));
  return [...new Set(ids)].filter((id) => valid.has(id));
}

export function describeSelection(outline: DocumentOutline | null, selectedIds: string[]) {
  const ids = new Set(selectedIds);
  const units = outline?.units.filter((unit) => unitState(unit, ids) !== "none") ?? [];
  const topics = units.flatMap((unit) => unit.topics.filter((topic) => topicState(topic, ids) !== "none").map((topic) => ({ unit, topic })));
  const fullTopics = topics.filter(({ topic }) => ids.has(topicKey(topic)));
  const completeUnits = units.filter((unit) => unit.topics.length && unit.topics.every((topic) => ids.has(topicKey(topic))));
  const subtopics = topics.flatMap(({ topic }) => topic.subtopics.filter((sub) => ids.has(topicKey(topic)) || ids.has(subtopicKey(topic, sub))));
  const explicitSubs = topics.flatMap(({ topic }) => ids.has(topicKey(topic)) ? [] : topic.subtopics.filter((sub) => ids.has(subtopicKey(topic, sub))));
  const full = !!outline?.units.length && completeUnits.length === outline.units.length;
  let kind: SelectionKind = "No active selection";
  let summary = "";
  if (full) { kind = "Full Syllabus"; summary = "All " + units.length + " Units"; }
  else if (units.length && completeUnits.length === units.length) {
    kind = units.length === 1 ? "Single Unit" : "Multiple Units";
    summary = units.length === 1 ? "Unit " + units[0].unit_number : units.length + " Units";
  } else if (topics.length && fullTopics.length === topics.length) {
    kind = topics.length === 1 ? "Single Topic" : "Multiple Topics";
    summary = topics.length === 1 ? "Unit " + topics[0].unit.unit_number + " / " + topics[0].topic.title :
      (units.length === 1 ? "Unit " + units[0].unit_number + " / " : units.length + " Units · ") + topics.length + " Topics";
  } else if (topics.length && !fullTopics.length) {
    kind = explicitSubs.length === 1 ? "Single Subtopic" : "Multiple Subtopics";
    summary = explicitSubs.length === 1 ? "Unit " + topics[0].unit.unit_number + " / " + topics[0].topic.title + " / " + explicitSubs[0].title : (units.length === 1 ? "Unit " + units[0].unit_number + " / " : units.length + " Units · ") + explicitSubs.length + " Subtopics";
  } else if (topics.length) {
    kind = "Mixed selection";
    summary = (units.length === 1 ? "Unit " + units[0].unit_number + " / " : units.length + " Units · ") + topics.length + (topics.length === 1 ? " Topic · " : " Topics · ") + explicitSubs.length + (explicitSubs.length === 1 ? " Subtopic" : " Subtopics");
  }

  const scope: StudyScope = { selected_units: units.map((unit) => unit.unit_number), selected_topics: {}, selected_subtopics: {} };
  for (const unit of units) {
    const selected = topics.filter((entry) => entry.unit.id === unit.id);
    scope.selected_topics[String(unit.unit_number)] = selected.map(({ topic }) => topic.title);
    for (const { topic } of selected) {
      if (!ids.has(topicKey(topic))) {
        scope.selected_subtopics[unit.unit_number + "::" + topic.title] = topic.subtopics.filter((sub) => ids.has(subtopicKey(topic, sub))).map((sub) => sub.title);
      }
    }
  }

  const ambiguous = units.some((unit) => {
    const titles = unit.topics.map((topic) => topic.title);
    return new Set(titles).size !== titles.length && unitState(unit, ids) !== "none";
  });
  return { kind, summary, scope, valid: topics.length > 0 && !ambiguous, ambiguous, counts: { units: units.length, topics: topics.length, subtopics: subtopics.length }, full };
}
