import { afterEach, describe, expect, it, vi } from "vitest";
import {
  generateMindMap,
  generateStudyPlan,
  getStudyDashboard,
  getStudyPlans,
  submitQuizAttempt,
  updateStudyTask,
} from "./api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const scope = {
  selected_units: [1],
  selected_topics: {},
  selected_subtopics: {},
};

describe("STUDY API client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads the study dashboard with credentials", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ progress: { plan_count: 0 } }));

    await getStudyDashboard();

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/study/dashboard",
      expect.objectContaining({
        credentials: "include",
        cache: "no-store",
      }),
    );
  });

  it("generates a study plan with the expected payload", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ id: "plan-1" }));

    const input = {
      document_id: "doc-1",
      title: "Four-week plan",
      start_date: "2026-01-05",
      end_date: "2026-01-30",
      daily_hours: 2,
      scope,
    };
    await generateStudyPlan(input);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://localhost:8000/api/study/plans/generate");
    expect(init).toMatchObject({
      method: "POST",
      credentials: "include",
      body: JSON.stringify(input),
    });
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe(
      "application/json",
    );
  });

  it("lists saved plans and updates task status", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ id: "plan-1", tasks: [] }));

    await getStudyPlans(25);
    await updateStudyTask("plan-1", "task-1", { status: "completed" });

    expect(fetchMock.mock.calls[0][0]).toBe(
      "http://localhost:8000/api/study/plans?limit=25",
    );
    expect(fetchMock.mock.calls[1][0]).toBe(
      "http://localhost:8000/api/study/plans/plan-1/tasks/task-1",
    );
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: "PATCH",
      body: JSON.stringify({ status: "completed" }),
    });
  });

  it("generates a mind map without adding extra dependencies", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ id: "map-1", nodes: [] }));

    await generateMindMap({ document_id: "doc-1", title: "Map", scope });

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/study/mind-maps/generate",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("submits quiz answers to the attempts endpoint", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ id: "attempt-1", percentage: 80 }));

    const answers = { "q-1": "A", "q-2": "C" };
    await submitQuizAttempt("quiz-1", answers);

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/study/quizzes/quiz-1/attempts",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({ answers }),
      }),
    );
  });

  it("surfaces STUDY error details", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ detail: "Plan not found." }, 404),
    );

    await expect(getStudyPlans()).rejects.toMatchObject({
      status: 404,
      message: "Plan not found.",
    });
  });

  it("turns generic backend statuses into actionable guidance", async () => {
    const cases = [
      { status: 401, detail: "Unauthorized", expected: "Authentication required" },
      { status: 403, detail: "Forbidden", expected: "Access denied" },
      {
        status: 404,
        detail: "Not Found",
        expected: "backend server may be running an older version",
      },
      {
        status: 422,
        detail: "Unprocessable Entity",
        expected: "request data was invalid (422)",
      },
      {
        status: 500,
        detail: "Internal Server Error",
        expected: "internal server error (500)",
      },
    ];

    for (const item of cases) {
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        jsonResponse({ detail: item.detail }, item.status),
      );
      await expect(getStudyPlans()).rejects.toMatchObject({
        status: item.status,
        message: expect.stringContaining(item.expected),
      });
    }
  });
});
