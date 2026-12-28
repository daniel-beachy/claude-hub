import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseGeminiActivity, parseGeminiWorkspace } from "../src/import/gemini.ts";
import { type ParsedChat, Warnings } from "../src/import/types.ts";
import { htmlToMarkdown, htmlToText } from "../src/util/html.ts";

const root = join(import.meta.dirname, "../../../fixtures");
const activity = readFileSync(join(root, "gemini/Takeout/My Activity/Gemini Apps/MyActivity.html"), "utf8");
const expected = JSON.parse(readFileSync(join(root, "expectations.json"), "utf8"));

/** One record in Takeout's markup. */
const record = (body: string, chat: string | null = "abc123") =>
  `<div class="outer-cell mdl-cell"><div class="mdl-grid"><div class="header-cell"><p class="mdl-typography--title">Gemini Apps<br></p></div><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1">${body}</div><div class="content-cell mdl-cell mdl-cell--6-col mdl-typography--body-1 mdl-typography--text-right"></div><div class="content-cell mdl-cell mdl-cell--12-col mdl-typography--caption"><b>Products:</b><br>${chat ? `<b>Details:</b><br>https://gemini.google.com/app/${chat}: x<br>` : ""}</div></div></div>`;
const parse = (...records: string[]) => {
  const warnings = new Warnings();
  const chats = parseGeminiActivity(records.join(""), warnings);
  return { chats, codes: warnings.list().map((w) => w.code) };
};
const at = "Jul 1, 2025, 12:05:00\u202fAM PST<br>";

describe("Gemini fixtures", () => {
  const warnings = new Warnings();
  const chats = parseGeminiActivity(activity, warnings);

  it("give the chats, messages, attachments and skips expected", () => {
    const want = Object.entries<any>(expected.chats).filter(([id]) => /^gemini:(?!workspace)/.test(id));
    expect(chats.map((c) => `gemini:${c.sourceId}`).sort()).toEqual(want.map(([id]) => id).sort());
    for (const [id, e] of want) {
      const c = chats.find((x) => `gemini:${x.sourceId}` === id) as ParsedChat;
      expect(c.title).toBe(e.title);
      expect(c.messages.length, id).toBe(e.messages);
      expect(c.grouping).toBe(e.grouping);
      expect(c.scheduled).toBe(e.scheduled ?? false);
      expect(c.messages.flatMap((m) => m.attachments.map((a) => a.name)).sort()).toEqual((e.attachments ?? []).sort());
      const replies = c.messages.filter((m) => m.role === "assistant").map((m) => m.text).join("\n");
      for (const s of e.assistant_text_contains ?? []) expect(replies).toContain(s);
      expect(JSON.stringify(c)).not.toMatch(/Prompted|Attached \d|&[a-z]+;|<br>/);
    }
    expect(Object.fromEntries(warnings.list().map((w) => [w.code, w.count]))).toEqual(expected.imports.gemini.skipped_records);
  });

  it("read PST as UTC−8 in summer too, and put prompts in time order", () => {
    const vlan = chats.find((c) => c.sourceId.endsWith("4")) as ParsedChat;
    expect(vlan.createdAt).toBe("2025-08-06T21:00:00.000Z");
    expect(vlan.updatedAt).toBe("2025-08-06T21:50:00.000Z");
    const times = vlan.messages.map((m) => String(m.createdAt));
    expect([...times].sort()).toEqual(times);
    expect(vlan.url).toBe("https://gemini.google.com/app/5a17c0de00000004");
  });
});

describe("Gemini parser", () => {
  it("reads midnight and noon right", () => {
    expect(parse(record(`Prompted a<br>${at}`)).chats[0]?.createdAt).toBe("2025-07-01T08:05:00.000Z");
    expect(parse(record("Prompted a<br>Jul 1, 2025, 12:05:00 PM PST<br>")).chats[0]?.createdAt).toBe("2025-07-01T20:05:00.000Z");
  });

  it("keeps what was typed: line breaks, entities, code, lines that look like Google's", () => {
    const { chats } = parse(record(`Prompted&nbsp;if a &lt; b &amp;&amp; c<br>  return &quot;x&quot;;<br><br>Attached 2 files.<br>${at}<p>ok</p>`));
    expect(chats[0]?.messages[0]?.text).toBe('if a < b && c\n  return "x";\n\nAttached 2 files.');
  });

  it("reads uploads, recordings and made images from the lines after the prompt", () => {
    const { chats } = parse(
      record(`Prompted draw this<br>Attached 1 file.<br>- &nbsp;<a href="a%20b-0123.png">a &amp; b.png</a><br><a href="x.wav">Audio included.</a><br>1 generated image.<br>${at}`),
    );
    expect(chats[0]?.messages).toMatchObject([
      { role: "user", text: "draw this", attachments: [{ name: "a & b.png" }, { name: "Audio" }] },
      { role: "assistant", text: "", attachments: [{ name: "Generated image" }] },
    ]);
  });

  it("keeps a recording with no words, and titles the chat by the first words there are", () => {
    const { chats } = parse(
      record(`Prompted&nbsp;second<br>Jul 1, 2025, 1:00:00 AM PST<br><p>b</p>`),
      record(`Prompted&nbsp;<br><a href="x.wav">Audio included.</a><br>${at}<p>a</p>`),
    );
    expect(chats[0]?.messages.map((m) => m.text)).toEqual(["", "a", "second", "b"]);
    expect(chats[0]?.title).toBe("second");
  });

  it("gives a record with no chat link its own chat", () => {
    const { chats, codes } = parse(record(`Prompted a<br>${at}`, null), record(`what is rye<br>${at}`, "zz"));
    expect(chats.map((c) => [c.sourceId, c.grouping, c.url])).toEqual([
      ["zz", "source", "https://gemini.google.com/app/zz"],
      ["t20250701T080500Z", "inferred", null],
    ]);
    expect(codes).toEqual(["NO_CHAT_ID"]);
  });

  it("calls a chat scheduled only when every prompt was", () => {
    const live = record(`Live Prompt news<br>${at}<p>x</p>`);
    expect(parse(live).chats[0]?.scheduled).toBe(true);
    expect(parse(record(`Prompted more<br>Jul 2, 2025, 1:00:00 AM PST<br><p>y</p>`), live).chats[0]?.scheduled).toBe(false);
  });

  it("warns about odd records and time zones, and refuses a page with none", () => {
    expect(parse(record("Prompted a<br>no time<br>")).codes).toEqual(["BAD_RECORD"]);
    expect(parse(record("Prompted a<br>Jul 1, 2025, 1:00:00 AM CET<br>")).codes).toEqual(["TIME_ZONE"]);
    expect(() => parse("<html></html>")).toThrow(/no records/);
  });

  it("reads Workspace chats", () => {
    const data = JSON.parse(readFileSync(join(root, "gemini/Takeout/Gemini in Workspace/Conversation History/conversation_1756832400.txt"), "utf8"));
    const w = new Warnings();
    const c = parseGeminiWorkspace(data, "1756832400", w);
    const e = expected.chats["gemini:workspace:1756832400"];
    expect(c).toMatchObject({ sourceId: "workspace:1756832400", title: e.title, updatedAt: "2025-09-02T17:04:00.000Z" });
    expect(c?.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(parseGeminiWorkspace({}, "1", w)).toBeNull();
    expect(parseGeminiWorkspace([], "1", w)).toBeNull();
  });
});

describe("HTML to Markdown", () => {
  const cases: [string, string, string][] = [
    ["paragraphs and emphasis", "<p>One <strong>two </strong>three <em>four</em></p>\n<p>Five</p>", "One **two** three *four*\n\nFive"],
    ["headings and rules", "<h2>Title <b>x</b></h2><hr><p>a<br>b</p>", "## Title **x**\n\n---\n\na\nb"],
    ["nested lists", "<ul>\n<li><p>a</p><ol start=\"3\"><li>b</li><li>c</li></ol></li>\n<li>d</li></ul>", "- a\n  3. b\n  4. c\n- d"],
    ["code blocks", '<pre><code class="language-ts">a &lt; b\n\n  c\n</code></pre>', "```ts\na < b\n\n  c\n```"],
    ["code holding fences", "<pre>```\nx\n```</pre>", "````\n```\nx\n```\n````"],
    ["inline code", "<p>use <code>a  &amp; b</code>, <code>`c`</code></p>", "use `a & b`, `` `c` ``"],
    ["tables", "<table><thead><tr><th>A</th><th>B|C</th></tr></thead><tbody><tr><td><p>1</p></td></tr></tbody></table>", "| A | B\\|C |\n| --- | --- |\n| 1 |  |"],
    ["quotes", "<blockquote><p>a</p><p>b</p></blockquote>", "> a\n>\n> b"],
    ["links", '<a href="https://example.com/x">here</a> <a href="https://example.com">https://example.com</a> <a href="javascript:x()">no</a>', "[here](https://example.com/x) https://example.com no"],
    ["unknown tags and scripts", "<response-element>kept</response-element><script>gone</script>", "kept"],
    ["broken markup", "<p>a <strong>b</p><p>c</i>", "a **b**\n\nc"],
  ];
  for (const [name, html, markdown] of cases) {
    it(`handles ${name}`, () => expect(htmlToMarkdown(html)).toBe(markdown));
  }
  it("reads plain text with breaks", () => expect(htmlToText("a&nbsp;b<br>&lt;p&gt;")).toBe("a b\n<p>"));
});
