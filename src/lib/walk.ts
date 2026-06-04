import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

export interface WalkOptions {
  /** Skip any directory whose name matches one of these (e.g. "subagents"). */
  excludeDirNames?: Set<string>;
  /** Only yield files ending with this (e.g. ".jsonl"). Omit to yield all. */
  ext?: string;
}

/** Recursively yield absolute file paths under `dir`. Missing dir → no yields. */
export async function* walk(dir: string, opts: WalkOptions = {}): AsyncGenerator<string> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (opts.excludeDirNames?.has(e.name)) continue;
      yield* walk(full, opts);
    } else if (e.isFile()) {
      if (opts.ext && !e.name.endsWith(opts.ext)) continue;
      yield full;
    }
  }
}
