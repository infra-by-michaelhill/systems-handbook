import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "react-router-dom";
import { markdownHeadingId, resolveHandbookHref } from "../lib/handbook";

interface MarkdownViewerProps {
  markdown: string;
  pagePath: string;
}

function headingFactory(
  Tag: "h1" | "h2" | "h3" | "h4" | "h5" | "h6",
  className: string,
) {
  return function Heading({
    children,
  }: {
    children?: ReactNode;
  }) {
    const text = Array.isArray(children)
      ? children
          .map((child) => (typeof child === "string" ? child : ""))
          .join("")
      : typeof children === "string"
        ? children
        : "";
    return (
      <Tag id={markdownHeadingId(text)} className={className}>
        {children}
      </Tag>
    );
  };
}

export function MarkdownViewer({ markdown, pagePath }: MarkdownViewerProps) {
  return (
    <div className="rounded-3xl border border-slate-800 bg-slate-900/60 p-5 shadow-[0_18px_60px_rgba(2,6,23,0.35)]">
      <div className="space-y-4 text-sm leading-7 text-slate-300">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            h1: headingFactory("h1", "mt-6 text-3xl font-semibold tracking-tight text-white first:mt-0"),
            h2: headingFactory("h2", "mt-8 text-2xl font-semibold tracking-tight text-white"),
            h3: headingFactory("h3", "mt-6 text-xl font-semibold tracking-tight text-white"),
            h4: headingFactory("h4", "mt-5 text-lg font-semibold tracking-tight text-white"),
            h5: headingFactory("h5", "mt-4 text-base font-semibold text-white"),
            h6: headingFactory("h6", "mt-4 text-sm font-semibold uppercase tracking-[0.18em] text-slate-200"),
            p({ children }) {
              return <p className="text-sm leading-7 text-slate-300">{children}</p>;
            },
            ul({ children }) {
              return <ul className="list-disc space-y-2 pl-6 text-sm leading-7 text-slate-300">{children}</ul>;
            },
            ol({ children }) {
              return <ol className="list-decimal space-y-2 pl-6 text-sm leading-7 text-slate-300">{children}</ol>;
            },
            li({ children }) {
              return <li>{children}</li>;
            },
            blockquote({ children }) {
              return (
                <blockquote className="rounded-r-2xl border-l-4 border-sky-500/70 bg-slate-950/70 px-4 py-3 text-slate-300">
                  {children}
                </blockquote>
              );
            },
            code({ children, className, node, ...props }) {
              const inline = !className;
              if (inline) {
                return (
                  <code className="rounded-md bg-slate-950 px-1.5 py-0.5 text-[0.9em] text-sky-300">
                    {children}
                  </code>
                );
              }
              return (
                <code
                  className="block overflow-x-auto rounded-2xl bg-slate-950 p-4 text-xs leading-6 text-slate-200"
                  {...props}
                >
                  {children}
                </code>
              );
            },
            pre({ children }) {
              return <pre className="my-4 overflow-x-auto">{children}</pre>;
            },
            table({ children }) {
              return (
                <div className="my-4 overflow-x-auto rounded-2xl border border-slate-800">
                  <table className="min-w-full border-collapse bg-slate-950/70 text-sm text-slate-300">
                    {children}
                  </table>
                </div>
              );
            },
            thead({ children }) {
              return <thead className="bg-slate-900 text-slate-100">{children}</thead>;
            },
            th({ children }) {
              return <th className="border-b border-slate-800 px-3 py-2 text-left font-medium">{children}</th>;
            },
            td({ children }) {
              return <td className="border-t border-slate-800 px-3 py-2 align-top">{children}</td>;
            },
            a({ href, children }) {
              const resolved = resolveHandbookHref(pagePath, href);
              if (resolved.kind === "internal") {
                return (
                  <Link to={resolved.to} className="text-sky-300 underline decoration-sky-500/40 underline-offset-2 hover:text-sky-200">
                    {children}
                  </Link>
                );
              }
              if (resolved.kind === "anchor") {
                return (
                  <a href={resolved.href} className="text-sky-300 underline decoration-sky-500/40 underline-offset-2 hover:text-sky-200">
                    {children}
                  </a>
                );
              }
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sky-300 underline decoration-sky-500/40 underline-offset-2 hover:text-sky-200"
                >
                  {children}
                </a>
              );
            },
          }}
        >
          {markdown}
        </ReactMarkdown>
      </div>
    </div>
  );
}
