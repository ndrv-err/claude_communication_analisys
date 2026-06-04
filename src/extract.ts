// Aggregates the synced Claude Code logs into a compact, model-readable digest
// (.e404/review/digest.json + .md). Streams every .jsonl at constant memory,
// counts only genuine human-authored prose for communication metrics, and
// curates a small set of truncated/redacted example prompts.

import { writeFile, mkdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { walk } from './lib/walk';
import { streamJsonl, type JsonlStats } from './lib/jsonl';
import { classifyHuman } from './lib/classify';
import {
  anchors,
  hasConcreteAnchor,
  vaguenessScore,
  contextInfo,
  isAck,
  isRedo,
  wordCount,
  percentile,
  median,
} from './lib/heuristics';
import { ExampleCollector, stableFraction } from './lib/examples';
import type { ContentBlock, Digest, DigestMetrics, LogRecord } from './types';

const SELF_PROJECT_DIR = 'c--Users-vladi-projects--E404-claude-communication-analisys';

const { values } = parseArgs({
  options: {
    logs: { type: 'string' },
    out: { type: 'string' },
    'max-examples-per-cat': { type: 'string', default: '10' },
    'example-chars': { type: 'string', default: '600' },
    'size-cap-kb': { type: 'string', default: '150' },
    since: { type: 'string' },
    until: { type: 'string' },
    subset: { type: 'string' },
    'no-redact': { type: 'boolean', default: false },
  },
  allowPositionals: false,
});

const logsDir = values.logs ?? join(process.cwd(), 'data', 'projects');
const outDir = values.out ?? join(process.cwd(), '.e404', 'review');
const maxPerCat = Number(values['max-examples-per-cat']) || 10;
const exampleChars = Number(values['example-chars']) || 600;
const sizeCapBytes = (Number(values['size-cap-kb']) || 150) * 1024;
const subset = values.subset ? Number(values.subset) : 0;
const redactOn = values['no-redact'] !== true;
const sinceMs = values.since ? Date.parse(values.since) : NaN;
const untilMs = values.until ? Date.parse(values.until) : NaN;

interface ProseRef {
  text: string;
  projectDir: string;
  sessionId: string;
  timestamp: string | null;
}

interface FileState {
  lastProse: ProseRef | null;
  proseFlaggedError: boolean;
  toolUseName: Map<string, string>;
}

class Aggregator {
  assistant = 0;
  user = 0;
  toolResult = 0;
  humanProse = 0;
  interrupts = 0;
  slash = 0;
  ideInjected = 0;

  interruptSessions = new Set<string>();
  toolErrorCount = 0;
  toolErrorByName: Record<string, number> = {};

  lenChars: number[] = [];
  lenWords: number[] = [];
  veryShort = 0;
  veryLong = 0;

  vaguenessSum = 0;
  vagueCount = 0;
  specPositive = 0;
  anchorsSum = 0;

  contextPastes = 0;
  pastedCharsSum = 0;

  redoEpisodes = 0;

  planModeSessions = new Set<string>();
  planModeProse = 0;

  attributedAssistant = 0;
  distinctSkills = new Set<string>();
  modelMix: Record<string, number> = {};

  ackCount = 0;

  tsMin: string | null = null;
  tsMax: string | null = null;

  distinctSessions = new Set<string>();
  distinctProjects = new Set<string>();
  perSessionProse = new Map<string, number>();

  examples = new ExampleCollector();
}

function inWindow(ts: string | undefined): boolean {
  if (!ts) return true;
  const t = Date.parse(ts);
  if (Number.isNaN(t)) return true;
  if (!Number.isNaN(sinceMs) && t < sinceMs) return false;
  if (!Number.isNaN(untilMs) && t > untilMs) return false;
  return true;
}

function blocksOf(rec: LogRecord): ContentBlock[] {
  const c = rec.message?.content;
  return Array.isArray(c) ? c : [];
}

function trackTimestamp(agg: Aggregator, ts: string | undefined): void {
  if (!ts) return;
  if (agg.tsMin === null || ts < agg.tsMin) agg.tsMin = ts;
  if (agg.tsMax === null || ts > agg.tsMax) agg.tsMax = ts;
}

function handleProse(
  agg: Aggregator,
  state: FileState,
  text: string,
  projectDir: string,
  sessionId: string,
  timestamp: string | null,
  permissionMode: string | undefined,
): void {
  const prev = state.lastProse;
  const chars = text.length;
  const words = wordCount(text);
  const a = anchors(text);
  const concrete = hasConcreteAnchor(a);
  const vague = vaguenessScore(text);
  const ctx = contextInfo(text);

  agg.humanProse += 1;
  agg.lenChars.push(chars);
  agg.lenWords.push(words);
  if (chars < 15) agg.veryShort += 1;
  if (chars > 1500) agg.veryLong += 1;
  agg.vaguenessSum += vague;
  if (vague >= 0.6) agg.vagueCount += 1;
  if (concrete) agg.specPositive += 1;
  agg.anchorsSum += a.count;
  if (ctx.pastes) {
    agg.contextPastes += 1;
    agg.pastedCharsSum += ctx.pastedChars;
  }
  if (isAck(text)) agg.ackCount += 1;
  if (permissionMode === 'plan') agg.planModeProse += 1;
  agg.perSessionProse.set(sessionId, (agg.perSessionProse.get(sessionId) ?? 0) + 1);

  // Redo / thrash: this prose negates or repeats the previous one in-session.
  if (prev && prev.sessionId === sessionId && isRedo(text)) {
    agg.redoEpisodes += 1;
    agg.examples.add({
      category: 'redo_loop',
      projectDir,
      sessionId,
      timestamp,
      text,
      score: stableFraction(text),
      metricValue: 'redo/repeat',
      contextSummary: `follows: "${prev.text.slice(0, 80).replace(/\s+/g, ' ')}"`,
    });
  }

  // Metric-driven example buckets.
  agg.examples.add({ category: 'longest', projectDir, sessionId, timestamp, text, score: chars, metricValue: `${chars} chars`, contextSummary: `${words} words` });
  if (chars >= 3) {
    agg.examples.add({ category: 'shortest', projectDir, sessionId, timestamp, text, score: 1e7 - chars, metricValue: `${chars} chars`, contextSummary: `${words} words` });
  }
  if (vague > 0) {
    agg.examples.add({ category: 'vaguest', projectDir, sessionId, timestamp, text, score: vague, metricValue: `vagueness ${vague.toFixed(2)}`, contextSummary: concrete ? 'has anchor' : 'no concrete anchor' });
  }
  if (a.count >= 2) {
    agg.examples.add({ category: 'most_specific', projectDir, sessionId, timestamp, text, score: a.count, metricValue: `${a.count} anchors`, contextSummary: [a.hasPath && 'path', a.hasBacktick && 'code', a.hasEndpoint && 'endpoint', a.hasAcceptance && 'criteria', a.hasSteps && 'steps'].filter(Boolean).join('+') });
  }
  if (stableFraction('base:' + text) > 0.98) {
    agg.examples.add({ category: 'random_baseline', projectDir, sessionId, timestamp, text, score: stableFraction(text), metricValue: `${chars} chars`, contextSummary: 'random sample' });
  }

  state.lastProse = { text, projectDir, sessionId, timestamp };
  state.proseFlaggedError = false;
}

function processRecord(agg: Aggregator, rec: LogRecord, filePath: string, projectDir: string, state: FileState): void {
  if (!inWindow(rec.timestamp)) return;
  trackTimestamp(agg, rec.timestamp);
  const sessionId = rec.sessionId ?? projectDir + ':' + relative(logsDir, filePath);
  agg.distinctProjects.add(projectDir);
  if (rec.sessionId) agg.distinctSessions.add(rec.sessionId);
  if (rec.permissionMode === 'plan') agg.planModeSessions.add(sessionId);

  if (rec.type === 'assistant') {
    agg.assistant += 1;
    const model = rec.message?.model;
    if (model) agg.modelMix[model] = (agg.modelMix[model] ?? 0) + 1;
    if (rec.attributionSkill || rec.attributionPlugin) {
      agg.attributedAssistant += 1;
      if (rec.attributionSkill) agg.distinctSkills.add(rec.attributionSkill);
    }
    for (const b of blocksOf(rec)) {
      if (b.type === 'tool_use' && b.id && b.name) state.toolUseName.set(b.id, b.name);
    }
    return;
  }

  if (rec.type !== 'user') return;
  agg.user += 1;

  // Tool results ride inside user records — count + error attribution.
  for (const b of blocksOf(rec)) {
    if (b.type !== 'tool_result') continue;
    agg.toolResult += 1;
    if (b.is_error) {
      const name = (b.tool_use_id && state.toolUseName.get(b.tool_use_id)) || 'unknown';
      agg.toolErrorByName[name] = (agg.toolErrorByName[name] ?? 0) + 1;
      agg.toolErrorCount += 1;
      if (state.lastProse && !state.proseFlaggedError) {
        state.proseFlaggedError = true;
        agg.examples.add({
          category: 'pre_tool_error',
          projectDir: state.lastProse.projectDir,
          sessionId: state.lastProse.sessionId,
          timestamp: state.lastProse.timestamp,
          text: state.lastProse.text,
          score: stableFraction(state.lastProse.text),
          metricValue: `preceded ${name} error`,
          contextSummary: `tool: ${name}`,
        });
      }
    }
  }

  const c = classifyHuman(rec, filePath);
  switch (c.cls) {
    case 'interrupt': {
      agg.interrupts += 1;
      agg.interruptSessions.add(sessionId);
      if (state.lastProse) {
        agg.examples.add({
          category: 'pre_interrupt',
          projectDir: state.lastProse.projectDir,
          sessionId: state.lastProse.sessionId,
          timestamp: state.lastProse.timestamp,
          text: state.lastProse.text,
          score: stableFraction(state.lastProse.text),
          metricValue: 'preceded an interrupt',
          contextSummary: 'user interrupted the agent right after this',
        });
      }
      break;
    }
    case 'slash':
      agg.slash += 1;
      break;
    case 'ide_injected':
      agg.ideInjected += 1;
      break;
    case 'prose':
      handleProse(agg, state, c.text, projectDir, sessionId, rec.timestamp ?? null, rec.permissionMode);
      break;
    default:
      break;
  }
}

function safeDiv(n: number, d: number): number {
  return d > 0 ? n / d : 0;
}

function round(n: number, dp = 3): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

function buildMetrics(agg: Aggregator): DigestMetrics {
  const charsSorted = [...agg.lenChars].sort((a, b) => a - b);
  const wordsSorted = [...agg.lenWords].sort((a, b) => a - b);
  const perSession = [...agg.perSessionProse.values()].sort((a, b) => a - b);
  const hp = agg.humanProse;

  return {
    records: {
      assistant: agg.assistant,
      user: agg.user,
      toolResult: agg.toolResult,
      humanProseMessages: hp,
      interrupts: agg.interrupts,
      slashCommands: agg.slash,
      ideInjected: agg.ideInjected,
    },
    interrupts: {
      count: agg.interrupts,
      rate: round(safeDiv(agg.interrupts, hp)),
      sessionsWithInterrupt: agg.interruptSessions.size,
    },
    toolErrors: {
      count: agg.toolErrorCount,
      rate: round(safeDiv(agg.toolErrorCount, hp)),
      byTool: agg.toolErrorByName,
    },
    length: {
      minChars: charsSorted[0] ?? 0,
      medianChars: Math.round(median(charsSorted)),
      p90Chars: Math.round(percentile(charsSorted, 90)),
      maxChars: charsSorted[charsSorted.length - 1] ?? 0,
      medianWords: Math.round(median(wordsSorted)),
      veryShort: agg.veryShort,
      veryLong: agg.veryLong,
    },
    vagueness: {
      mean: round(safeDiv(agg.vaguenessSum, hp)),
      vagueFraction: round(safeDiv(agg.vagueCount, hp)),
    },
    specificity: {
      positiveFraction: round(safeDiv(agg.specPositive, hp)),
      avgAnchors: round(safeDiv(agg.anchorsSum, hp)),
    },
    context: {
      pastesFraction: round(safeDiv(agg.contextPastes, hp)),
      avgPastedChars: Math.round(safeDiv(agg.pastedCharsSum, agg.contextPastes)),
    },
    steering: {
      redoEpisodes: agg.redoEpisodes,
      redoRate: round(safeDiv(agg.redoEpisodes, hp)),
    },
    planning: {
      slashCommands: agg.slash,
      planModeSessions: agg.planModeSessions.size,
      planModeProseMessages: agg.planModeProse,
    },
    leverage: {
      attributedAssistantRecords: agg.attributedAssistant,
      distinctSkills: [...agg.distinctSkills].sort(),
      modelMix: agg.modelMix,
    },
    signalNoise: {
      ackMessages: agg.ackCount,
      ackFraction: round(safeDiv(agg.ackCount, hp)),
    },
    sessionShape: {
      medianProsePerSession: Math.round(median(perSession)),
      maxProsePerSession: perSession[perSession.length - 1] ?? 0,
      sessionsAnalyzed: agg.perSessionProse.size,
    },
  };
}

const RUBRIC_INPUTS: Record<string, string[]> = {
  'Specificity & Precision': ['specificity.positiveFraction', 'specificity.avgAnchors', 'vagueness.mean', 'vagueness.vagueFraction'],
  'Goal & Outcome Clarity': ['specificity.avgAnchors', 'planning.planModeSessions'],
  'Context Provision': ['context.pastesFraction', 'context.avgPastedChars'],
  'Scoping & Decomposition': ['length.p90Chars', 'length.maxChars', 'length.veryLong', 'sessionShape.medianProsePerSession', 'sessionShape.maxProsePerSession'],
  'Steering & Correction Efficiency': ['interrupts.rate', 'steering.redoEpisodes', 'steering.redoRate', 'interrupts.sessionsWithInterrupt'],
  'Front-loading & Planning': ['planning.planModeSessions', 'planning.slashCommands'],
  'Tool & Workflow Leverage': ['leverage.attributedAssistantRecords', 'leverage.distinctSkills', 'planning.slashCommands', 'leverage.modelMix'],
  'Consistency & Signal-to-Noise': ['signalNoise.ackFraction', 'length.veryShort', 'length.medianChars'],
};

function digestToMarkdown(d: Digest): string {
  const m = d.metrics;
  const lines: string[] = [];
  lines.push('# Communication Digest (raw metrics)\n');
  lines.push(`Generated from \`${d.meta.generatedFrom}\` · ${d.meta.dateRange.from ?? '?'} → ${d.meta.dateRange.to ?? '?'}`);
  lines.push(`Files: ${d.meta.totalFiles} · Sessions: ${d.meta.distinctSessions} · Projects: ${d.meta.distinctProjects} · Malformed lines: ${d.meta.malformedLines}`);
  lines.push(`Human prose messages analyzed: **${m.records.humanProseMessages}** (interrupts ${m.records.interrupts}, slash ${m.records.slashCommands}, ide-injected ${m.records.ideInjected})\n`);
  lines.push('## Key metrics\n');
  lines.push('| Metric | Value |');
  lines.push('|---|---|');
  lines.push(`| Median / p90 / max length (chars) | ${m.length.medianChars} / ${m.length.p90Chars} / ${m.length.maxChars} |`);
  lines.push(`| Very short (<15) / very long (>1500) | ${m.length.veryShort} / ${m.length.veryLong} |`);
  lines.push(`| Vagueness mean / vague fraction | ${m.vagueness.mean} / ${m.vagueness.vagueFraction} |`);
  lines.push(`| Specificity positive fraction / avg anchors | ${m.specificity.positiveFraction} / ${m.specificity.avgAnchors} |`);
  lines.push(`| Context paste fraction / avg pasted chars | ${m.context.pastesFraction} / ${m.context.avgPastedChars} |`);
  lines.push(`| Interrupts count / rate / sessions | ${m.interrupts.count} / ${m.interrupts.rate} / ${m.interrupts.sessionsWithInterrupt} |`);
  lines.push(`| Tool errors count / rate | ${m.toolErrors.count} / ${m.toolErrors.rate} |`);
  lines.push(`| Redo episodes / rate | ${m.steering.redoEpisodes} / ${m.steering.redoRate} |`);
  lines.push(`| Slash commands / plan-mode sessions | ${m.planning.slashCommands} / ${m.planning.planModeSessions} |`);
  lines.push(`| Ack messages / fraction | ${m.signalNoise.ackMessages} / ${m.signalNoise.ackFraction} |`);
  lines.push(`| Median / max prose per session | ${m.sessionShape.medianProsePerSession} / ${m.sessionShape.maxProsePerSession} |`);
  lines.push(`| Skills used | ${m.leverage.distinctSkills.join(', ') || '—'} |`);
  lines.push(`| Model mix | ${Object.entries(m.leverage.modelMix).map(([k, v]) => `${k}:${v}`).join(', ') || '—'} |`);
  lines.push('\n## Example prompts (truncated' + (d.meta.redacted ? ', redacted' : '') + ')\n');
  const byCat = new Map<string, typeof d.examples>();
  for (const ex of d.examples) {
    const arr = byCat.get(ex.category) ?? [];
    arr.push(ex);
    byCat.set(ex.category, arr);
  }
  for (const [cat, arr] of byCat) {
    lines.push(`### ${cat} (${arr.length})\n`);
    for (const ex of arr) {
      lines.push(`- _[${ex.projectAlias}/${ex.sessionAlias}] (${ex.metricValue}; ${ex.contextSummary})_`);
      lines.push(`  > ${ex.text.replace(/\n/g, '\n  > ')}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

async function main(): Promise<void> {
  const files: string[] = [];
  for await (const f of walk(logsDir, { excludeDirNames: new Set(['subagents']), ext: '.jsonl' })) {
    const rel = relative(logsDir, f);
    if ((rel.split(sep)[0] ?? '') === SELF_PROJECT_DIR) continue;
    files.push(f);
    if (subset > 0 && files.length >= subset) break;
  }

  if (files.length === 0) {
    console.error(`[extract] No .jsonl files under ${logsDir}.`);
    console.error(`[extract] Run the sync first:  docker compose run --rm analyzer npm run sync`);
    process.exit(3);
  }

  const agg = new Aggregator();
  const stats: JsonlStats = { lines: 0, malformed: 0 };

  for (const f of files) {
    const projectDir = relative(logsDir, f).split(sep)[0] ?? 'unknown';
    const state: FileState = { lastProse: null, proseFlaggedError: false, toolUseName: new Map() };
    await streamJsonl(f, (rec) => processRecord(agg, rec, f, projectDir, state), stats);
  }

  const metrics = buildMetrics(agg);
  const baseMeta = {
    generatedFrom: logsDir,
    dateRange: { from: agg.tsMin, to: agg.tsMax },
    totalFiles: files.length,
    malformedLines: stats.malformed,
    distinctSessions: agg.distinctSessions.size,
    distinctProjects: agg.distinctProjects.size,
    redacted: redactOn,
    notes: [] as string[],
  };

  // Build examples, then shrink to fit the size cap.
  let perCat = maxPerCat;
  let chars = exampleChars;
  let examples = agg.examples.finalize(chars, redactOn, perCat);
  let digest: Digest = { meta: { ...baseMeta }, metrics, examples, rubricInputs: RUBRIC_INPUTS };
  let bytes = Buffer.byteLength(JSON.stringify(digest));
  while (bytes > sizeCapBytes && (perCat > 2 || chars > 200)) {
    if (perCat > 2) perCat = Math.max(2, Math.floor(perCat * 0.7));
    else chars = Math.max(200, Math.floor(chars * 0.7));
    examples = agg.examples.finalize(chars, redactOn, perCat);
    digest = { meta: { ...baseMeta }, metrics, examples, rubricInputs: RUBRIC_INPUTS };
    bytes = Buffer.byteLength(JSON.stringify(digest));
  }
  if (perCat !== maxPerCat || chars !== exampleChars) {
    digest.meta.notes.push(`Examples trimmed to fit ${(sizeCapBytes / 1024).toFixed(0)} KB cap: perCat=${perCat}, chars=${chars}.`);
  }
  digest.meta.digestBytes = bytes;

  await mkdir(outDir, { recursive: true });
  const jsonPath = join(outDir, 'digest.json');
  const mdPath = join(outDir, 'digest.md');
  await writeFile(jsonPath, JSON.stringify(digest, null, 2), 'utf8');
  await writeFile(mdPath, digestToMarkdown(digest), 'utf8');

  console.log('\n[extract] done');
  console.log(`  files analyzed:   ${files.length}`);
  console.log(`  malformed lines:  ${stats.malformed}`);
  console.log(`  human prose msgs: ${metrics.records.humanProseMessages}`);
  console.log(`  interrupts:       ${metrics.interrupts.count} (rate ${metrics.interrupts.rate})`);
  console.log(`  tool errors:      ${metrics.toolErrors.count}`);
  console.log(`  examples:         ${examples.length}`);
  console.log(`  digest size:      ${(bytes / 1024).toFixed(1)} KB  (cap ${(sizeCapBytes / 1024).toFixed(0)} KB)`);
  console.log(`  wrote:            ${jsonPath}`);
  console.log(`                    ${mdPath}`);
}

main().catch((err) => {
  console.error('[extract] fatal:', err);
  process.exit(1);
});
