import { describe, expect, it } from "vitest";
import {
  handbookPathFromPageId,
  handbookPathFromPagePath,
  resolveHandbookHref,
} from "../handbook";

describe("handbook helpers", () => {
  it("maps page ids and page paths to handbook routes", () => {
    expect(handbookPathFromPageId("linux/syscalls")).toBe("/handbook/linux/syscalls");
    expect(handbookPathFromPagePath("ml-systems/inference-serving.md")).toBe(
      "/handbook/ml-systems/inference-serving",
    );
  });

  it("rewrites relative markdown links to internal handbook routes", () => {
    expect(
      resolveHandbookHref(
        "linux/network-stack-internals.md",
        "../ml-systems/inference-serving.md",
      ),
    ).toEqual({
      kind: "internal",
      to: "/handbook/ml-systems/inference-serving",
    });
  });

  it("preserves anchors and external links", () => {
    expect(resolveHandbookHref("linux/syscalls.md", "#mental-model")).toEqual({
      kind: "anchor",
      href: "#mental-model",
    });

    expect(resolveHandbookHref("linux/syscalls.md", "https://example.com")).toEqual({
      kind: "external",
      href: "https://example.com",
    });
  });
});
