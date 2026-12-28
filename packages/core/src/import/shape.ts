// `ch shape`: the structure of an export with none of its content, safe to commit.

const PLAIN_KEY = /^[a-z][A-Za-z0-9_]{0,39}$/;
/** Their keys name the owner's connected tools and what they were asked. */
const OPAQUE = new Set(["input", "meta", "structured_content", "structuredContent", "display_content", "toolUseResult"]);
/** An object with more different keys than this is a lookup keyed by data, not a record. */
const MAX_KEYS = 80;

interface Node {
  types: Map<string, number>;
  children: Map<string, Node>;
}
const node = (): Node => ({ types: new Map(), children: new Map() });

/** Collects key paths, types and counts from any number of JSON values. Never keeps a value. */
export class Shape {
  readonly #root = node();

  add(value: unknown): void {
    this.#visit(this.#root, value);
  }

  #visit(at: Node, value: unknown, opaque = false): void {
    const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
    const label = type === "string" && value === "" ? "string (empty)" : type;
    at.types.set(label, (at.types.get(label) ?? 0) + 1);
    if (opaque || typeof value !== "object" || value === null) return;
    if (Array.isArray(value)) {
      for (const v of value) this.#visit(child(at, "[]"), v);
      return;
    }
    for (const [k, v] of Object.entries(value)) {
      this.#visit(child(at, PLAIN_KEY.test(k) ? k : "<key>"), v, OPAQUE.has(k));
    }
  }

  /** One line per path: `path  type×count, …`. */
  lines(): string[] {
    const out: string[] = [];
    const walk = (n: Node, path: string) => {
      const types = [...n.types].sort((a, b) => b[1] - a[1]).map(([t, c]) => `${t}×${c}`);
      out.push(`${path || "(root)"}  ${types.join(", ")}`);
      const children = n.children.size > MAX_KEYS ? [["<key>", mergeAll([...n.children.values()])] as const] : n.children;
      for (const [k, c] of children) walk(c, k === "[]" ? `${path}[]` : path ? `${path}.${k}` : k);
    };
    walk(this.#root, "");
    return out;
  }
}

function child(n: Node, key: string): Node {
  let c = n.children.get(key);
  if (!c) {
    c = node();
    n.children.set(key, c);
  }
  return c;
}

function mergeAll(nodes: Node[]): Node {
  const out = node();
  for (const n of nodes) {
    for (const [t, c] of n.types) out.types.set(t, (out.types.get(t) ?? 0) + c);
    for (const k of n.children.keys()) {
      if (!out.children.has(k)) out.children.set(k, mergeAll(nodes.flatMap((x) => x.children.get(k) ?? [])));
    }
  }
  return out;
}

const HTML_TAGS = new Set(
  "html head title style body div p br b strong em i u s a img ul ol li h1 h2 h3 h4 h5 h6 hr code pre table thead tbody tr th td blockquote span sup sub video audio source".split(
    " ",
  ),
);
const TAKEOUT_CLASS = /^(mdl-[a-z0-9-]+|outer-cell|header-cell|content-cell|image-preview)$/;

/** Tags and Takeout's own layout classes with counts; any other class or tag is masked. */
export function htmlShape(html: string): string[] {
  const counts = new Map<string, number>();
  for (const [, tag = "", rest = ""] of html.matchAll(/<([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const name = HTML_TAGS.has(tag.toLowerCase()) ? tag.toLowerCase() : "<tag>";
    const classes = (/\bclass="([^"]*)"/.exec(rest)?.[1] ?? "").split(/\s+/).filter(Boolean);
    const shown = [...new Set(classes.map((c) => (TAKEOUT_CLASS.test(c) ? c : "<class>")))];
    const key = [name, ...shown].join(".");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k, n]) => `${k}  ×${n}`);
}

/** Folder and file names every export uses. Anything else in a path may be personal. */
const KNOWN_NAMES = new Set(
  [
    "conversations projects memories feedback reflections frames artifacts light_metadata claude_code_cloud channels",
    "users login_history time_spent routines routine_runs channel_session_transcripts agents project_files",
    "channel_memory_files memberships messages manifest conversation gemini_scheduled_actions_data",
    "Takeout MyActivity",
  ].flatMap((s) => s.split(" ")),
);
const KNOWN_FOLDERS = new Set(["My Activity", "Gemini Apps", "Gemini in Workspace", "Conversation History", "Gemini"]);

/** Hide IDs, dates and names in a file path, keeping the extension. */
export function maskPath(path: string): string {
  return path
    .split("/")
    .map((part) => {
      if (KNOWN_FOLDERS.has(part)) return part;
      const [, base = "", ext = ""] = /^(.*?)(\.[A-Za-z0-9]{1,8})?$/.exec(part) ?? [];
      if (KNOWN_NAMES.has(base.replace(/-\d{3}$/, ""))) return base + ext;
      const known = /^(manifest|conversation)[-_]/.exec(base)?.[1];
      if (known) return `${known}-<id>${ext}`;
      return `<name>${ext}`;
    })
    .join("/");
}
