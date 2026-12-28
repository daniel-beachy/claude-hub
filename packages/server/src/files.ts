import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import yazl from "yazl";

export interface SourceFile {
  /** Path inside the ZIP or folder, with forward slashes. */
  path: string;
  size: number;
}

/** A ZIP, a folder or one file, read the same way. */
export interface FileSource {
  /** Where it is on disk. */
  location: string;
  isZip: boolean;
  files: SourceFile[];
  stream(path: string): Promise<Readable>;
  read(path: string): Promise<Buffer>;
  close(): void;
}

/** Things macOS and Finder leave behind. */
const JUNK = /(^|\/)(\.DS_Store$|\._|__MACOSX\/)/;

export async function openSource(location: string): Promise<FileSource> {
  if ((await stat(location)).isDirectory()) return openFolder(location);
  return /\.(json|jsonl|html|txt)$/i.test(location) ? openSingle(location) : openZip(location);
}

/** One loose file, as if it were a folder holding only that. */
async function openSingle(location: string): Promise<FileSource> {
  return {
    location,
    isZip: false,
    files: [{ path: basename(location), size: (await stat(location)).size }],
    stream: async () => createReadStream(location),
    read: async () => readFile(location),
    close: () => {},
  };
}

async function openFolder(location: string): Promise<FileSource> {
  const files: SourceFile[] = [];
  for (const entry of await readdir(location, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    const path = relative(location, full).split(sep).join("/");
    if (!JUNK.test(path)) files.push({ path, size: (await stat(full)).size });
  }
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const known = new Set(files.map((f) => f.path));
  const locate = (path: string) => {
    if (!known.has(path)) throw new Error("no such file in the folder");
    return join(location, path);
  };
  return {
    location,
    isZip: false,
    files,
    stream: async (path) => createReadStream(locate(path)),
    read: async (path) => readFile(locate(path)),
    close: () => {},
  };
}

async function openZip(location: string): Promise<FileSource> {
  const zip = await yauzl.openPromise(location, { autoClose: false });
  const entries = new Map<string, yauzl.Entry>();
  try {
    for await (const entry of zip.eachEntry()) {
      if (!entry.fileName.endsWith("/") && !JUNK.test(entry.fileName)) entries.set(entry.fileName, entry);
    }
  } catch (err) {
    zip.close();
    throw err;
  }
  const stream = async (path: string): Promise<Readable> => {
    const entry = entries.get(path);
    if (!entry) throw new Error("no such file in the ZIP");
    return zip.openReadStreamPromise(entry);
  };
  return {
    location,
    isZip: true,
    files: [...entries.values()].map((e) => ({ path: e.fileName, size: e.uncompressedSize })),
    stream,
    read: async (path) => Buffer.concat(await (await stream(path)).toArray()),
    close: () => zip.close(),
  };
}

export async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

/** Write through a temporary name, so a cut-off run never leaves half a file under the real one. */
export async function writeSafely(target: string, write: (tmp: string) => Promise<unknown>): Promise<void> {
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  const tmp = join(dirname(target), `.${basename(target)}.tmp`);
  try {
    await write(tmp);
    await rename(tmp, target);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

export const copySafely = (from: string, to: string) => writeSafely(to, (tmp) => copyFile(from, tmp));

/** ZIPs we write have a fixed date inside, so the same files always give the same bytes. */
const ZIP_DATE = new Date(2000, 0, 1);

/** Copy some files of a source into a new ZIP. */
export async function writeZip(target: string, source: FileSource, paths = source.files.map((f) => f.path)): Promise<void> {
  await writeSafely(target, async (tmp) => {
    const zip = new yazl.ZipFile();
    const done = pipeline(zip.outputStream, createWriteStream(tmp, { mode: 0o600 }));
    const add = async () => {
      for (const path of [...paths].sort()) {
        const stream = await source.stream(path);
        // One at a time, so a big export doesn't open thousands of files at once.
        const read = new Promise<void>((resolve, reject) => {
          stream.on("end", resolve);
          stream.on("error", reject);
        });
        zip.addReadStream(stream, path, { mtime: ZIP_DATE, compress: !/\.(wav|png|jpe?g|zip|pdf|mp4|m4a)$/i.test(path) });
        await read;
      }
      zip.end();
    };
    await Promise.all([done, add()]);
  });
}
