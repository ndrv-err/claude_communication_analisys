import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import type { LogRecord } from '../types';

export interface JsonlStats {
  lines: number;
  malformed: number;
}

function stripBom(line: string): string {
  return line.charCodeAt(0) === 0xfeff ? line.slice(1) : line;
}

/**
 * Stream a .jsonl file line-by-line at constant memory. Each parsed record is
 * passed to `onRecord` in file order (≈ chronological). Malformed lines (e.g. a
 * partial last line from a live session) are counted, not thrown.
 */
export async function streamJsonl(
  filePath: string,
  onRecord: (rec: LogRecord) => void,
  stats: JsonlStats,
): Promise<void> {
  const rl = createInterface({
    input: createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  let first = true;
  for await (let raw of rl) {
    let line = raw;
    if (first) {
      line = stripBom(line);
      first = false;
    }
    if (!line.trim()) continue;
    stats.lines++;
    try {
      onRecord(JSON.parse(line) as LogRecord);
    } catch {
      stats.malformed++;
    }
  }
}
