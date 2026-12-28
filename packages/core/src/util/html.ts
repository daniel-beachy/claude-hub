import { type ChildNode, type Element, isTag, isText } from "domhandler";
import { parseDocument } from "htmlparser2";
import { clean } from "./text.ts";

const BLOCKS = new Set(
  "p div h1 h2 h3 h4 h5 h6 ul ol li pre table blockquote hr section article header footer figure details summary".split(" "),
);
const SKIP = new Set(["script", "style", "template", "title"]);

/** A chat reply's HTML as Markdown. Unknown tags keep their text. */
export function htmlToMarkdown(html: string): string {
  return clean(blocks(parseDocument(html).children));
}

/** Escaped plain text with <br> for line breaks, as it was typed. */
export function htmlToText(html: string): string {
  const walk = (nodes: ChildNode[]): string =>
    nodes.map((n) => (isText(n) ? n.data : isTag(n) ? (n.name === "br" ? "\n" : walk(n.children)) : "")).join("");
  return clean(walk(parseDocument(html).children).replaceAll("\u00a0", " "));
}

/** Block-level content: runs of inline nodes become paragraphs. */
function blocks(nodes: ChildNode[], separator = "\n\n"): string {
  const out: string[] = [];
  let run: ChildNode[] = [];
  const flush = () => {
    const text = tidy(run.map(inline).join(""));
    if (text) out.push(text);
    run = [];
  };
  for (const n of nodes) {
    if (isTag(n) && BLOCKS.has(n.name)) {
      flush();
      const text = block(n);
      if (text) out.push(text);
    } else {
      run.push(n);
    }
  }
  flush();
  return out.join(separator);
}

function block(el: Element): string {
  if (/^h[1-6]$/.test(el.name)) {
    const text = oneLine(el.children);
    return text && `${"#".repeat(Number(el.name[1]))} ${text}`;
  }
  switch (el.name) {
    case "hr":
      return "---";
    case "pre":
      return fence(el);
    case "ul":
    case "ol":
      return listItems(el);
    case "li": // outside a list
      return `- ${blocks(el.children, "\n")}`;
    case "table":
      return table(el);
    case "blockquote":
      return prefix(blocks(el.children), "> ", "> ");
    default:
      return blocks(el.children);
  }
}

function listItems(el: Element): string {
  let n = Number(el.attribs.start ?? 1) || 1;
  const items: string[] = [];
  for (const li of el.children) {
    if (!isTag(li)) continue;
    // Some generators nest a list beside the items instead of inside one.
    if (li.name === "ul" || li.name === "ol") {
      items.push(prefix(listItems(li), "  ", "  "));
      continue;
    }
    const marker = el.name === "ol" ? `${n++}. ` : "- ";
    items.push(prefix(blocks(li.children, "\n"), marker, " ".repeat(marker.length)));
  }
  return items.join("\n");
}

function table(el: Element): string {
  const rows: string[][] = [];
  const visit = (nodes: ChildNode[]) => {
    for (const n of nodes) {
      if (!isTag(n)) continue;
      if (n.name === "tr") {
        const cells = n.children.filter(isTag).filter((c) => c.name === "td" || c.name === "th");
        rows.push(cells.map((c) => blocks(c.children, " ").replace(/\s+/g, " ").replaceAll("|", "\\|")));
      } else visit(n.children);
    }
  };
  visit(el.children);
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (width === 0) return "";
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
  const [head = [], ...body] = rows;
  return [line(head), line(Array(width).fill("---")), ...body.map(line)].join("\n");
}

function fence(el: Element): string {
  const code = rawText(el.children).replace(/^\n|\n+$/g, "");
  const inner = el.children.find((c): c is Element => isTag(c) && c.name === "code");
  const language = /\blanguage-([\w+#-]+)/.exec(`${el.attribs.class ?? ""} ${inner?.attribs.class ?? ""}`)?.[1] ?? "";
  const ticks = "`".repeat(Math.max(3, longestRun(code) + 1));
  return `${ticks}${language}\n${code}\n${ticks}`;
}

function inline(n: ChildNode): string {
  if (isText(n)) return n.data.replaceAll("\u00a0", " ").replace(/[ \t\r\n]+/g, " ");
  if (!isTag(n) || SKIP.has(n.name)) return "";
  if (BLOCKS.has(n.name)) return `\n${block(n)}\n`;
  const inner = () => n.children.map(inline).join("");
  switch (n.name) {
    case "br":
      return "\n";
    case "strong":
    case "b":
      return wrap(inner(), "**");
    case "em":
    case "i":
      return wrap(inner(), "*");
    case "code": {
      const code = rawText(n.children);
      const ticks = "`".repeat(longestRun(code) + 1);
      return code.trim() ? (ticks.length > 1 ? `${ticks} ${code} ${ticks}` : `${ticks}${code}${ticks}`) : code;
    }
    case "a": {
      const text = tidy(inner());
      const href = n.attribs.href ?? "";
      if (!text || !/^(https?:|mailto:)/i.test(href)) return text;
      return text === href ? href : `[${text}](${href})`;
    }
    case "img":
      return n.attribs.alt ? `[Image: ${tidy(n.attribs.alt)}]` : "";
    default:
      return inner();
  }
}

/** Put emphasis marks next to the words, not next to spaces, where Markdown ignores them. */
function wrap(text: string, mark: string): string {
  const [, before = "", core = "", after = ""] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? [];
  return core ? `${before}${mark}${core}${mark}${after}` : text;
}

const oneLine = (nodes: ChildNode[]) => tidy(nodes.map(inline).join("")).replace(/\s*\n\s*/g, " ");
const tidy = (s: string) => s.replace(/[ \t]*\n[ \t]*/g, "\n").replace(/ {2,}/g, " ").trim();
const longestRun = (s: string) => Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length));
const prefix = (s: string, first: string, rest: string) =>
  s.split("\n").map((l, i) => (i === 0 ? first : l ? rest : rest.trimEnd()) + l).join("\n");
const rawText = (nodes: ChildNode[]): string =>
  nodes.map((n) => (isText(n) ? n.data : isTag(n) ? (n.name === "br" ? "\n" : rawText(n.children)) : "")).join("");
