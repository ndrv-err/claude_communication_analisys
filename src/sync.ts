// Incremental, idempotent mirror of the Claude Code logs into data/projects.
// Runs in the container: source is the read-only mount at /logs, dest is the
// repo bind-mount. Skips sidechain `subagents/` dirs and this analysis project's
// own logs. Copy is binary-safe (fs.copyFile) and only happens when a file is
// new or changed (size or newer mtime).

import { copyFile, mkdir, stat, rm } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { walk } from './lib/walk';

const SELF_PROJECT_DIR = 'c--Users-vladi-projects--E404-claude-communication-analisys';

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    purge: { type: 'boolean', default: false },
    source: { type: 'string' },
    dest: { type: 'string' },
  },
  allowPositionals: false,
});

const source = values.source ?? process.env.SYNC_SOURCE ?? '/logs';
const dest = values.dest ?? join(process.cwd(), 'data', 'projects');
const dryRun = values['dry-run'] === true;
const purge = values.purge === true;

function topSegment(rel: string): string {
  return rel.split(/[\\/]/)[0] ?? '';
}

async function tryStat(p: string) {
  try {
    return await stat(p);
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  const srcStat = await tryStat(source);
  if (!srcStat || !srcStat.isDirectory()) {
    console.error(`[sync] Source not found or not a directory: ${source}`);
    console.error(`[sync] On Windows, ensure Docker Desktop shares the logs path and .env CLAUDE_LOGS_DIR is correct.`);
    process.exit(2);
  }

  let scanned = 0;
  let copied = 0;
  let upToDate = 0;
  let excluded = 0;
  let errors = 0;
  let bytesCopied = 0;
  const seenRel = new Set<string>();

  console.log(`[sync] source: ${source}`);
  console.log(`[sync] dest:   ${dest}`);
  console.log(`[sync] mode:   ${dryRun ? 'DRY RUN' : 'copy'}${purge ? ' + purge' : ''}\n`);

  for await (const srcFile of walk(source, { excludeDirNames: new Set(['subagents']), ext: '.jsonl' })) {
    scanned += 1;
    const rel = relative(source, srcFile);
    if (topSegment(rel) === SELF_PROJECT_DIR) {
      excluded += 1;
      continue;
    }
    seenRel.add(rel.split(sep).join('/'));
    const destFile = join(dest, rel);

    try {
      const [s, d] = [await tryStat(srcFile), await tryStat(destFile)];
      if (!s) {
        errors += 1;
        continue;
      }
      const needsCopy = !d || d.size !== s.size || s.mtimeMs > d.mtimeMs;
      if (!needsCopy) {
        upToDate += 1;
        continue;
      }
      if (dryRun) {
        copied += 1;
        bytesCopied += s.size;
        continue;
      }
      await mkdir(dirname(destFile), { recursive: true });
      await copyFile(srcFile, destFile);
      copied += 1;
      bytesCopied += s.size;
    } catch (err) {
      errors += 1;
      console.warn(`[sync] skip (locked/error): ${rel} — ${(err as Error).message}`);
    }
  }

  let purged = 0;
  if (purge && !dryRun) {
    for await (const destFile of walk(dest, { ext: '.jsonl' })) {
      const rel = relative(dest, destFile).split(sep).join('/');
      if (!seenRel.has(rel)) {
        await rm(destFile, { force: true });
        purged += 1;
      }
    }
  }

  const mb = (bytesCopied / (1024 * 1024)).toFixed(1);
  console.log(`\n[sync] done`);
  console.log(`  scanned:    ${scanned}`);
  console.log(`  ${dryRun ? 'would copy' : 'copied'}:  ${copied} (${mb} MB)`);
  console.log(`  up-to-date: ${upToDate}`);
  console.log(`  excluded:   ${excluded} (self project)`);
  if (purge) console.log(`  purged:     ${purged}`);
  if (errors) console.log(`  errors:     ${errors}`);
}

main().catch((err) => {
  console.error('[sync] fatal:', err);
  process.exit(1);
});
