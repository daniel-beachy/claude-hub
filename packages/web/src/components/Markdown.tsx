import { marked, type Token, type Tokens } from "marked";
import { createElement, Fragment, memo, type ReactNode, useMemo } from "react";
import { split } from "../lib/highlight.ts";

export function Highlight({ text, find }: { text: string; find: RegExp | null }): ReactNode {
  // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of a fixed text never move
  return split(text, find).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <Fragment key={i}>{p.text}</Fragment>));
}

/**
 * Chat Markdown as React elements. Nothing is ever set as HTML: tags in a chat
 * show as text, only web and mail links work, and pictures become their names.
 */
export const Markdown = memo(function Markdown({ text, find }: { text: string; find: RegExp | null }) {
  const tokens = useMemo(() => marked.lexer(text, { gfm: true, breaks: true }), [text]);
  return <div className="prose-md">{render(tokens, find)}</div>;
});

const render = (tokens: Token[] | undefined, find: RegExp | null): ReactNode[] =>
  // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of a fixed text never move
  (tokens ?? []).map((t, i) => <Fragment key={i}>{one(t, find)}</Fragment>);

/** The lexer leaves entities like &amp; in plain text as they are. */
const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decode = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e] ?? e);

function one(token: Token, find: RegExp | null): ReactNode {
  const t = token as Tokens.Generic;
  const inner = () => render(t.tokens, find);
  switch (t.type) {
    case "space":
    case "def":
      return null;
    case "heading":
      // The page has its own h1 and h2, so a chat's headings start below them.
      return createElement(`h${Math.min(6, t.depth + 2)}`, { style: { fontSize: ["19px", "17px", "15.5px"][t.depth - 1] } }, inner());
    case "paragraph":
      return <p>{inner()}</p>;
    case "text":
      return t.tokens ? inner() : <Highlight text={decode(t.text)} find={find} />;
    case "strong":
      return <strong>{inner()}</strong>;
    case "em":
      return <em>{inner()}</em>;
    case "del":
      return <del>{inner()}</del>;
    case "br":
      return <br />;
    case "hr":
      return <hr />;
    case "codespan":
      return (
        <code>
          <Highlight text={t.text} find={find} />
        </code>
      );
    case "code":
      return (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide code block scrolls, so the keyboard must reach it
        <pre tabIndex={0}>
          <code>
            <Highlight text={t.text} find={find} />
          </code>
        </pre>
      );
    case "blockquote":
      return <blockquote>{inner()}</blockquote>;
    case "list": {
      const items = (t as Tokens.List).items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of a fixed text never move
        <li key={i}>
          {item.task && <span>{item.checked ? "☑ " : "☐ "}</span>}
          {render(item.tokens.filter((x) => x.type !== "checkbox"), find)}
        </li>
      ));
      return t.ordered ? <ol start={t.start || 1}>{items}</ol> : <ul>{items}</ul>;
    }
    case "link":
      return /^(https?:|mailto:)/i.test(t.href) ? (
        <a href={t.href} target="_blank" rel="noreferrer" className="link">
          {inner()}
        </a>
      ) : (
        inner()
      );
    case "image":
      return `[Image: ${t.text || "no name"}]`;
    case "table": {
      const { header, rows } = t as Tokens.Table;
      const cells = (row: Tokens.TableCell[], Cell: "th" | "td") =>
        row.map((c, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of a fixed text never move
          <Cell key={i} style={{ textAlign: c.align ?? "left" }}>
            {render(c.tokens, find)}
          </Cell>
        ));
      return (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls, so the keyboard must reach it
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>{cells(header, "th")}</tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of a fixed text never move
                <tr key={i}>{cells(r, "td")}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "escape":
      return <Highlight text={t.text} find={find} />;
    default:
      // Raw HTML and anything new: as the text it is.
      return <Highlight text={t.raw} find={find} />;
  }
}
