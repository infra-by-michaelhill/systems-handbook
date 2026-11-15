import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadHandbookDocument } from "../data";

describe("handbook data loading", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("loads a single handbook document from the checked-in public artifact path", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        id: "linux-syscalls",
        topic: "linux",
        pageId: "linux/syscalls",
        pagePath: "linux/syscalls.md",
        title: "Syscalls",
        type: "handbook",
        tier: "core",
        disciplines: [],
        timeToRead: "18 min",
        prereqs: [],
        keyQuestions: [],
        rawMarkdown: "# Syscalls",
        sections: [],
      }),
    })) as unknown as typeof fetch;

    globalThis.fetch = fetchMock;

    const document = await loadHandbookDocument("linux/syscalls");

    expect(fetchMock).toHaveBeenCalledWith("/data/handbook/linux/syscalls.json");
    expect(document?.pageId).toBe("linux/syscalls");
  });

  it("returns null for missing handbook artifacts", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 404,
    })) as unknown as typeof fetch;

    await expect(loadHandbookDocument("missing/topic")).resolves.toBeNull();
  });
});
