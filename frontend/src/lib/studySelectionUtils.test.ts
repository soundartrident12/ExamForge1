import { describe, expect, it } from "vitest";
import { allSelection, describeSelection, topicKey, subtopicKey, toggleTopic, toggleSubtopic, toggleUnit, unitState, topicState, validateSelection } from "./studySelectionUtils";
import type { DocumentOutline, OutlineTopic } from "./types";

const topic = (id: string, title: string): OutlineTopic => ({
  id, title, page_start: 1, page_end: 2, page_match: "exact",
  subtopics: ["One", "Two"].map((name, i) => ({ id: id + "-s" + i, title: name, page_start: 1, page_end: 1, page_match: "exact" })),
});
const units = [1, 2, 3].map((n) => ({
  id: "u" + n, unit_number: n, title: "Unit " + n, page_start: 1, page_end: 2,
  topics: [topic("u" + n + "-t1", "Topic A"), topic("u" + n + "-t2", "Topic B")],
}));
const outline: DocumentOutline = { document_id: "doc", page_count: 5, units };
const [first, second] = units;
const a = first.topics[0], b = second.topics[1];

describe("shared study selection", () => {
  it("never turns an empty or invalid selection into a whole syllabus", () => {
    expect(describeSelection(outline, []).valid).toBe(false);
    expect(validateSelection(outline, ["old-id"])).toEqual([]);
  });
  it("maps one topic and cross-unit topics to exact payload keys", () => {
    const one = describeSelection(outline, [topicKey(a)]);
    expect(one.kind).toBe("Single Topic");
    const mixed = describeSelection(outline, [topicKey(a), topicKey(b)]);
    expect(mixed.scope).toEqual({ selected_units: [1, 2], selected_topics: { "1": ["Topic A"], "2": ["Topic B"] }, selected_subtopics: {} });
  });
  it("maps single and multiple subtopics without expanding their parent", () => {
    const single = describeSelection(outline, [subtopicKey(a, a.subtopics[0])]);
    expect(single.kind).toBe("Single Subtopic");
    expect(single.scope.selected_subtopics).toEqual({ "1::Topic A": ["One"] });
    const multiple = describeSelection(outline, [subtopicKey(a, a.subtopics[0]), subtopicKey(a, a.subtopics[1])]);
    expect(multiple.kind).toBe("Multiple Subtopics");
    expect(multiple.scope.selected_subtopics["1::Topic A"]).toEqual(["One", "Two"]);
  });
  it("supports whole units and full syllabus", () => {
    const one = toggleUnit([], first);
    expect(describeSelection(outline, one).kind).toBe("Single Unit");
    expect(describeSelection(outline, toggleUnit(one, second)).kind).toBe("Multiple Units");
    const all = allSelection(outline);
    expect(describeSelection(outline, all).kind).toBe("Full Syllabus");
    expect(describeSelection(outline, all).scope.selected_units).toEqual([1, 2, 3]);
  });
  it("maintains hierarchical state without changing unrelated units", () => {
    const all = toggleTopic([topicKey(b)], a);
    const partial = toggleSubtopic(all, a, a.subtopics[0]);
    expect(topicState(a, new Set(partial))).toBe("partial");
    expect(unitState(first, new Set(partial))).toBe("partial");
    expect(partial).toContain(topicKey(b));
    expect(toggleUnit(toggleUnit(partial, first), first)).toEqual([topicKey(b)]);
  });
  it("preserves mixed exact selections and rejects changed outline references", () => {
    const mixed = describeSelection(outline, [topicKey(b), subtopicKey(a, a.subtopics[0])]);
    expect(mixed.kind).toBe("Mixed selection");
    expect(mixed.scope.selected_subtopics).toEqual({ "1::Topic A": ["One"] });
    expect(validateSelection({ ...outline, units: [second] }, [topicKey(a), topicKey(b)])).toEqual([topicKey(b)]);
  });
});
