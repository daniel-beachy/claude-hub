import { htmlShape, maskPath, Shape } from "@claude-hub/core";
import { openSource } from "./files.ts";
import { stat } from "node:fs/promises";
import { join } from "node:path";

/** Print the structure of an export: paths, types and counts, never a value. */
export async function shapeOf(path: string): Promise<string[]> {
  await stat(path).catch(() => {
    throw new Error("nothing found at that path");
  });
  const jsonShapes = new Map<string, { shape: Shape; files: number }>();
  const other = new Map<string, number>();
  const html: string[] = [];

  const visit = async (location: string, prefix: string): Promise<void> => {
    const source = await openSource(location);
    try {
      for (const f of source.files) {
        const name = prefix + maskPath(f.path);
        if (/\.zip$/i.test(f.path) && !source.isZip) {
          await visit(join(location, f.path), `${name}: `);
          continue;
        }
        const values = /\.(jsonl?|txt)$/i.test(f.path) ? parse(await text(source.read(f.path)), f.path) : null;
        if (values) {
          let s = jsonShapes.get(name);
          if (!s) {
            s = { shape: new Shape(), files: 0 };
            jsonShapes.set(name, s);
          }
          s.files++;
          for (const v of values) s.shape.add(v);
        } else if (/\.html$/i.test(f.path)) {
          html.push(`## ${name}`, ...htmlShape(await text(source.read(f.path))), "");
        } else {
          other.set(name, (other.get(name) ?? 0) + 1);
        }
      }
    } finally {
      source.close();
    }
  };
  await visit(path, "");

  const out: string[] = [];
  for (const [name, { shape, files }] of jsonShapes) out.push(`## ${name} (${files})`, ...shape.lines(), "");
  out.push(...html);
  if (other.size > 0) out.push("## Other files", ...[...other].map(([n, c]) => `${n}  ×${c}`));
  return out;
}

const text = async (b: Promise<Buffer>) => (await b).toString("utf8");

/** JSON values in a file, one per line for .jsonl; null if it isn't JSON. */
function parse(body: string, path: string): unknown[] | null {
  try {
    if (/\.jsonl$/i.test(path)) return body.split("\n").filter(Boolean).map((l) => JSON.parse(l));
    return [JSON.parse(body)];
  } catch {
    return null;
  }
}
