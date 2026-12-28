import { describe, expect, it } from "vitest";
import { parseQuery, startOfDay, toFts } from "../src/search/query.ts";

const fts = (s: string) => toFts(parseQuery(s));

describe("the query parser", () => {
  it("reads words, phrases and exclusions", () => {
    expect(fts("rye bread")).toBe('("rye" AND "bread"*)');
    expect(fts('bread "rye flour"')).toBe('("bread" AND "rye flour")');
    expect(fts('rust -lifetime -"borrow checker"')).toBe('("rust"*) NOT ("lifetime" OR "borrow checker")');
    expect(fts("“managed switch”")).toBe('("managed switch")');
  });

  it("turns operators and quotes into plain words", () => {
    expect(fts("NEAR( * AND OR")).toBe('("NEAR(" AND "AND" AND "OR"*)');
    expect(fts('a"b')).toBe('("a""b"*)');
    expect(fts('"unbalanced')).toBe('("unbalanced")');
    for (const empty of ["", "   ", "*", '"', '""', "- -", "()", "source:", "-"]) expect(fts(empty), empty).toBeNull();
  });

  it("doesn't match half a word when an ending would be cut off a short one", () => {
    for (const w of ["NAS", "gas", "used", "using", "bus"]) expect(fts(w)).toBe(`("${w}")`);
    expect(fts("vlan")).toBe('("vlan"*)');
  });

  it("reads filters", () => {
    const q = parseQuery('source:Claude project:"Home Lab" role:me after:2026-10-01 before:2026-11-02 vlan');
    expect(q).toMatchObject({ source: "claude_ai", project: "Home Lab", role: "user", include: ["vlan"], problems: [] });
    expect(q.after).toBe(new Date(2026, 9, 1).toISOString());
    expect(q.before).toBe(new Date(2026, 10, 2).toISOString());
  });

  it("explains filters it can't use, and still searches", () => {
    const q = parseQuery("source:bing after:2026-02-30 role:cat rye");
    expect(q.problems).toHaveLength(3);
    expect(q.include).toEqual(["rye"]);
    expect([q.source, q.after, q.role]).toEqual([undefined, undefined, undefined]);
  });

  it("searches for things that only look like filters", () => {
    expect(parseQuery("https://example.com/a at:10:30").include).toEqual(["https://example.com/a", "at:10:30"]);
    expect(parseQuery("-foo:bar x").exclude).toEqual(["foo:bar"]);
  });

  it("knows real dates only", () => {
    for (const bad of ["2026-13-01", "2026-2", "yesterday", "2026-06-31"]) expect(startOfDay(bad), bad).toBeNull();
    expect(startOfDay("2028-02-29")).not.toBeNull();
  });
});
