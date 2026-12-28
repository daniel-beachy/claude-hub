import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "../src/components/Markdown.tsx";
import { daysAgo, setFilter } from "../src/lib/filters.ts";
import { monthName, monthRange, ticks } from "../src/lib/months.ts";
import { highlighter, split } from "../src/lib/highlight.ts";

describe("filters in the search text", () => {
  it("are added, replaced and removed without touching the words", () => {
    expect(setFilter("rye bread", "source", "gemini")).toBe("rye bread source:gemini");
    expect(setFilter("rye source:claude bread", "source", "gemini")).toBe("rye bread source:gemini");
    expect(setFilter('project:"Home Lab" rye', "project", null)).toBe("rye");
    expect(setFilter("source:claude", "source", null)).toBe("");
    expect(setFilter("resource:x rye", "source", null)).toBe("resource:x rye");
    expect(setFilter("", "project", "Home Lab")).toBe('project:"Home Lab"');
  });
  it("count days back over a year's end", () => {
    expect(daysAgo(30, new Date(2027, 0, 15))).toBe("2026-12-16");
    expect(daysAgo(0, new Date(2027, 0, 5))).toBe("2027-01-05");
  });
});

describe("months", () => {
  it("fill the gaps and keep the latest", () => {
    expect(monthRange(["2025-11", "2026-02", "2025-11"])).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect(monthRange(["2020-01", "2026-02"], 3)).toEqual(["2025-12", "2026-01", "2026-02"]);
    expect(monthRange([])).toEqual([]);
    expect(monthName("2026-02")).toBe("Feb 2026");
  });
  it("get an axis of whole, round numbers that reaches the top", () => {
    for (const max of [1, 2, 7, 10, 34, 99, 250, 1234]) {
      const t = ticks(max);
      expect(t.at(-1), String(max)).toBeGreaterThanOrEqual(max);
      expect(t.length).toBeLessThanOrEqual(5);
      expect(t.every(Number.isInteger)).toBe(true);
    }
    expect(ticks(0)).toEqual([0, 1]);
  });
});

describe("highlighting", () => {
  const marked = (query: string, text: string) => split(text, highlighter(query)).filter((p) => p.hit).map((p) => p.text);
  it("marks the words a search finds, in any case and form", () => {
    expect(marked("feed starter", "Feeding the STARTER; starters feed.")).toEqual(["Feeding", "STARTER", "starters", "feed"]);
    expect(marked('"nail polish"', "nail polish, nail-polish, polish")).toEqual(["nail polish", "nail-polish"]);
    expect(marked("refinanc", "refinance a refinancing")).toEqual(["refinance", "refinancing"]);
  });
  it("marks nothing for filters, exclusions and odd input", () => {
    for (const q of ["source:gemini", "-rust", "", "*", "(("]) expect(highlighter(q), q).toBeNull();
    expect(marked("rust -python", "rust python")).toEqual(["rust"]);
    expect(marked("c++ (a|b)", "c a b")).toEqual(["c", "a b"]);
    expect(marked("art", "party art")).toEqual(["art"]);
  });
  it("loses no text", () => {
    const text = "One rust, two Rust; rusty\nrust";
    expect(split(text, highlighter("rust")).map((p) => p.text).join("")).toBe(text);
  });
});

describe("chat Markdown", () => {
  const html = (text: string, q = "") => renderToStaticMarkup(<Markdown text={text} find={highlighter(q)} />);
  it("never lets a chat's HTML, scripts or pictures through", () => {
    const out = html('<img src=x onerror="alert(1)"> <script>alert(1)</script>\n\n[x](javascript:alert(1)) ![pic](https://evil.example/t.png)\n\n<b>hi</b>');
    expect(out).not.toMatch(/<(img|script|b)\b|href="javascript|evil\.example/);
    expect(out).toContain("&lt;script&gt;");
    expect(out).toContain("[Image: pic]");
  });
  it("renders what replies use", () => {
    const out = html("# A\n\n1. one\n2. two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nx < y && z\n```\n\n**b** `c` [l](https://example.com) R&amp;D 5 &lt; 6");
    for (const tag of ["<h3", "<ol", "<table>", "<pre", "<strong>b</strong>", "<code>c</code>", 'href="https://example.com"']) expect(out).toContain(tag);
    expect(out).toContain("x &lt; y &amp;&amp; z");
    expect(out).toContain("R&amp;D 5 &lt; 6");
  });
  it("marks words inside formatting and code", () => {
    expect(html("**Rust** and `rust`", "rust")).toContain("<strong><mark>Rust</mark></strong> and <code><mark>rust</mark></code>");
  });
});
