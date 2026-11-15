import type { PageMeta } from "./types";

function slugifyHeading(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

function normalizeMdPath(pathname: string): string {
  return pathname.replace(/^\/+/, "").replace(/\.md$/, "");
}

export function handbookPathFromPageId(pageId: string): string {
  return `/handbook/${pageId}`;
}

export function handbookPathFromPagePath(pagePath: string): string {
  return handbookPathFromPageId(normalizeMdPath(pagePath));
}

export function handbookPathFromPageMeta(page: PageMeta): string {
  return handbookPathFromPageId(page.id);
}

export function lessonPathFromPageId(pageId: string): string {
  return `/lessons/${pageId.replace("/", "-")}`;
}

export function markdownHeadingId(title: string): string {
  return slugifyHeading(title);
}

function isExternalHref(href: string): boolean {
  return /^(https?:|mailto:|tel:)/i.test(href);
}

function resolveRelativeMarkdownPath(basePagePath: string, href: string): string | null {
  try {
    const base = new URL(basePagePath, "https://sysgym.local/");
    const resolved = new URL(href, base);
    return resolved.pathname.replace(/^\/+/, "");
  } catch {
    return null;
  }
}

export function resolveHandbookHref(basePagePath: string, href?: string) {
  if (!href) {
    return { kind: "unsupported" as const, href: "" };
  }

  if (href.startsWith("#")) {
    return { kind: "anchor" as const, href };
  }

  if (isExternalHref(href)) {
    return { kind: "external" as const, href };
  }

  const [pathPart, hashPart] = href.split("#");
  const resolvedPath = resolveRelativeMarkdownPath(basePagePath, pathPart);

  if (!resolvedPath) {
    return { kind: "unsupported" as const, href };
  }

  if (resolvedPath.endsWith(".md")) {
    const to = `${handbookPathFromPagePath(resolvedPath)}${hashPart ? `#${hashPart}` : ""}`;
    return { kind: "internal" as const, to };
  }

  return { kind: "unsupported" as const, href };
}
