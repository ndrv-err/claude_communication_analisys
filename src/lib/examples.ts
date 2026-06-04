import { createHash } from 'node:crypto';
import type { DigestExample, ExampleCategory } from '../types';
import { redactAndTruncate, truncate } from './redact';

export interface RawExample {
  category: ExampleCategory;
  projectDir: string;
  sessionId: string;
  timestamp: string | null;
  text: string; // raw, pre-redaction
  score: number; // higher = more deserving of a slot
  metricValue: number | string;
  contextSummary: string;
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

function hash16(s: string): string {
  return createHash('sha1').update(s).digest('hex').slice(0, 16);
}

/** Stable fraction in [0,1) derived from text — deterministic pseudo-random. */
export function stableFraction(s: string): number {
  const hex = createHash('sha1').update(s).digest('hex').slice(0, 8);
  return parseInt(hex, 16) / 0xffffffff;
}

function makeAliaser(prefix: string): (key: string) => string {
  const map = new Map<string, string>();
  let n = 0;
  return (key: string) => {
    let alias = map.get(key);
    if (!alias) {
      n += 1;
      alias = `${prefix}-${String(n).padStart(2, '0')}`;
      map.set(key, alias);
    }
    return alias;
  };
}

export class ExampleCollector {
  private buckets = new Map<ExampleCategory, RawExample[]>();

  add(ex: RawExample): void {
    const arr = this.buckets.get(ex.category);
    if (arr) arr.push(ex);
    else this.buckets.set(ex.category, [ex]);
  }

  /** Build the final, deduped, truncated/redacted, aliased example list. */
  finalize(exampleChars: number, redactOn: boolean, perCat: number): DigestExample[] {
    const projectAlias = makeAliaser('proj');
    const sessionAlias = makeAliaser('sess');
    const out: DigestExample[] = [];

    for (const [cat, arr] of this.buckets) {
      const sorted = [...arr].sort((a, b) => b.score - a.score);
      const seen = new Set<string>();
      let taken = 0;
      for (const ex of sorted) {
        if (taken >= perCat) break;
        const key = hash16(normalize(ex.text));
        if (seen.has(key)) continue;
        seen.add(key);
        taken += 1;
        const text = redactOn
          ? redactAndTruncate(ex.text, exampleChars)
          : truncate(ex.text, exampleChars);
        out.push({
          category: cat,
          projectAlias: projectAlias(ex.projectDir),
          sessionAlias: sessionAlias(ex.sessionId),
          timestamp: ex.timestamp,
          text,
          metricValue: ex.metricValue,
          contextSummary: ex.contextSummary,
        });
      }
    }
    return out;
  }
}
