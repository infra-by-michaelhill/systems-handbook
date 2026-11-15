import { describe, expect, it } from "vitest";
import { DEFAULT_PATH_ID, STUDY_PATHS, getStudyPath } from "../../content/paths";

describe("study paths", () => {
  it("has a default path", () => {
    expect(DEFAULT_PATH_ID).toBe("core-systems-path");
  });

  it("returns known path definitions", () => {
    expect(STUDY_PATHS).toHaveLength(4);
    expect(getStudyPath("hpc-systems-engineering").title).toContain("HPC");
  });
});
