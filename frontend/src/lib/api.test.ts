import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  getApiUrl,
  getCurrentTeacher,
  loginTeacher,
  logoutTeacher,
} from "./api";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("authentication API client", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("uses the configured backend URL and credentials for login", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ teacher: { id: "teacher-1" } }));

    await loginTeacher("teacher@example.com", "password-123");

    expect(getApiUrl()).toBe("http://localhost:8000");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/auth/login",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({
          email: "teacher@example.com",
          password: "password-123",
        }),
      }),
    );
  });

  it("sends credentials when checking the current session", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ teacher: { id: "teacher-1" } }));

    await getCurrentTeacher();

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/auth/me",
      expect.objectContaining({
        credentials: "include",
        cache: "no-store",
      }),
    );
  });

  it("sends credentials for logout and accepts a 204 response", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));

    await logoutTeacher();

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:8000/api/auth/logout",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
      }),
    );
  });

  it("preserves API error details", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ detail: "Sign in to continue." }, 401),
    );

    await expect(getCurrentTeacher()).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      message: "Sign in to continue.",
    } satisfies Partial<ApiError>);
  });

  it("does not log the expected 401 from the session probe", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ detail: "Sign in to continue." }, 401),
    );

    await expect(getCurrentTeacher()).rejects.toMatchObject({ status: 401 });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("still logs unexpected session-probe failures", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ detail: "Database unavailable." }, 500),
    );

    await expect(getCurrentTeacher()).rejects.toMatchObject({ status: 500 });
    expect(consoleError).toHaveBeenCalledWith(
      "[api] GET /api/auth/me failed with 500",
      "Database unavailable.",
    );
  });

  it("does not suppress 401 logging for other endpoints", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ detail: "Incorrect email or password." }, 401),
    );

    await expect(loginTeacher("teacher@example.com", "wrong-password")).rejects.toMatchObject({
      status: 401,
    });
    expect(consoleError).toHaveBeenCalledWith(
      "[api] POST /api/auth/login failed with 401",
      "Incorrect email or password.",
    );
  });

  it("reports backend-unavailable errors clearly", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("network failed"));

    await expect(getCurrentTeacher()).rejects.toMatchObject({
      name: "ApiError",
      status: 0,
      message: expect.stringContaining(
        "Cannot reach the backend at http://localhost:8000",
      ),
    });
  });
});
