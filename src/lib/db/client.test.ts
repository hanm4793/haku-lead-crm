import { describe, expect, it } from "vitest";

import { classifyDatabaseError } from "./client";

describe("classifyDatabaseError", () => {
  it("detects Neon Postgres quota exceeded error (53000)", () => {
    const err = Object.assign(
      new Error("Your account or project has exceeded the quota. Upgrade your plan to increase limits."),
      { code: "53000" },
    );
    expect(classifyDatabaseError(err)).toBe("quota_exceeded");
  });

  it("detects nested DrizzleQueryError wrapping PostgresError cause", () => {
    const cause = Object.assign(
      new Error("Your account or project has exceeded the quota."),
      { code: "53000" },
    );
    const wrapped = new Error("Failed query: select ...");
    (wrapped as Error & { cause?: unknown }).cause = cause;
    expect(classifyDatabaseError(wrapped)).toBe("quota_exceeded");
  });

  it("detects transient connection timeouts", () => {
    const err = Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" });
    expect(classifyDatabaseError(err)).toBe("unavailable");
  });

  it("returns null for unrelated application errors", () => {
    expect(classifyDatabaseError(new Error("NEXT_REDIRECT"))).toBeNull();
    expect(classifyDatabaseError(null)).toBeNull();
  });
});
