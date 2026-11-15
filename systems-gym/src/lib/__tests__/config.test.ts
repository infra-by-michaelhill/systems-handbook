import { describe, expect, it } from "vitest";
import { resolveAppConfig, resolveTutorEnabled } from "../config";

describe("tutor config gating", () => {
  it("enables tutor only for explicit true values", () => {
    expect(resolveTutorEnabled("true")).toBe(true);
    expect(resolveTutorEnabled(true)).toBe(true);
    expect(resolveTutorEnabled("false")).toBe(false);
    expect(resolveTutorEnabled(undefined)).toBe(false);
  });

  it("builds an app config from env-like input", () => {
    expect(resolveAppConfig({ VITE_TUTOR_ENABLED: "true" })).toEqual({
      tutorEnabled: true,
    });
    expect(resolveAppConfig({})).toEqual({
      tutorEnabled: false,
    });
  });
});
