// Bounded, read-only file access. Nothing here writes. Every read has a size cap, because a record that grows
// without bound (a transcript, a long backlog) must never stall the extension host.

import * as fs from 'fs';
import * as path from 'path';

export const MAX_TEXT_BYTES = 2 * 1024 * 1024;

/** Reads a text file, or null when it is missing or unreadable. Larger files are cut at maxBytes. */
export async function readText(file: string, maxBytes = MAX_TEXT_BYTES): Promise<string | null> {
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(file, 'r');
    const stat = await handle.stat();
    if (!stat.isFile()) {
      return null;
    }
    const size = Math.min(stat.size, maxBytes);
    const buf = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buf, 0, size, 0);
    return stripBom(buf.subarray(0, bytesRead).toString('utf8'));
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Reads the last `maxBytes` of a file, dropping a first partial line. */
export async function readTail(file: string, maxBytes: number): Promise<{ text: string; size: number; mtimeMs: number } | null> {
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(file, 'r');
    const stat = await handle.stat();
    const start = Math.max(0, stat.size - maxBytes);
    const len = stat.size - start;
    const buf = Buffer.alloc(len);
    const { bytesRead } = await handle.read(buf, 0, len, start);
    let text = buf.subarray(0, bytesRead).toString('utf8');
    if (start > 0) {
      const nl = text.indexOf('\n');
      text = nl >= 0 ? text.slice(nl + 1) : '';
    }
    return { text, size: stat.size, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export async function readJson(file: string, maxBytes = 256 * 1024): Promise<unknown | null> {
  const text = await readText(file, maxBytes);
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export async function listDir(dir: string): Promise<string[]> {
  try {
    return await fs.promises.readdir(dir);
  } catch {
    return [];
  }
}

export async function statOrNull(file: string): Promise<fs.Stats | null> {
  try {
    return await fs.promises.stat(file);
  } catch {
    return null;
  }
}

export async function exists(file: string): Promise<boolean> {
  return (await statOrNull(file)) !== null;
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** A path relative to root with forward slashes, for display and for links back into the project. */
export function rel(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/');
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

export function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** A path a view may open: relative, with no way out of the project. */
export function inProject(file: string): boolean {
  return !/^([\\/]|[A-Za-z]:)/.test(file) && !/(^|[\\/])\.\.([\\/]|$)/.test(file) && !file.includes('\0');
}
