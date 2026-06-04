// Shape of the Claude Code JSONL records we care about, plus the digest the
// extractor emits. Records are typed loosely — the on-disk format carries many
// fields and types we deliberately ignore (whitelist what we use).

export interface ContentBlock {
  type: string;
  // text / thinking blocks
  text?: string;
  thinking?: string;
  // tool_use blocks
  name?: string;
  id?: string;
  input?: unknown;
  // tool_result blocks
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

export interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

export interface Message {
  role?: string;
  content?: ContentBlock[] | string;
  model?: string;
  usage?: Usage;
}

export interface LogRecord {
  type?: string;
  uuid?: string;
  parentUuid?: string | null;
  timestamp?: string;
  sessionId?: string;
  cwd?: string;
  gitBranch?: string;
  version?: string;
  userType?: string;
  entrypoint?: string;
  permissionMode?: string;
  isSidechain?: boolean;
  slug?: string;
  promptId?: string;
  attributionSkill?: string;
  attributionPlugin?: string;
  message?: Message;
}

// ---- Digest (extractor output) ----

export type ExampleCategory =
  | 'pre_interrupt'
  | 'pre_tool_error'
  | 'vaguest'
  | 'most_specific'
  | 'longest'
  | 'shortest'
  | 'redo_loop'
  | 'random_baseline';

export interface DigestExample {
  category: ExampleCategory;
  projectAlias: string;
  sessionAlias: string;
  timestamp: string | null;
  text: string; // truncated + redacted
  metricValue: number | string;
  contextSummary: string;
}

export interface DigestMeta {
  generatedFrom: string; // logs dir analyzed
  dateRange: { from: string | null; to: string | null };
  totalFiles: number;
  malformedLines: number;
  distinctSessions: number;
  distinctProjects: number;
  redacted: boolean;
  digestBytes?: number;
  notes: string[];
}

export interface DigestMetrics {
  records: {
    assistant: number;
    user: number;
    toolResult: number;
    humanProseMessages: number;
    interrupts: number;
    slashCommands: number;
    ideInjected: number;
  };
  interrupts: {
    count: number;
    rate: number; // per human prose message
    sessionsWithInterrupt: number;
  };
  toolErrors: {
    count: number;
    rate: number; // errors per human prose message
    byTool: Record<string, number>;
  };
  length: {
    minChars: number;
    medianChars: number;
    p90Chars: number;
    maxChars: number;
    medianWords: number;
    veryShort: number; // < 15 chars
    veryLong: number; // > 1500 chars
  };
  vagueness: {
    mean: number; // 0..1
    vagueFraction: number; // score >= 0.6
  };
  specificity: {
    positiveFraction: number; // >= 1 concrete anchor
    avgAnchors: number;
  };
  context: {
    pastesFraction: number; // code fence / stack trace / error
    avgPastedChars: number;
  };
  steering: {
    redoEpisodes: number;
    redoRate: number;
  };
  planning: {
    slashCommands: number;
    planModeSessions: number;
    planModeProseMessages: number;
  };
  leverage: {
    attributedAssistantRecords: number;
    distinctSkills: string[];
    modelMix: Record<string, number>;
  };
  signalNoise: {
    ackMessages: number;
    ackFraction: number;
  };
  sessionShape: {
    medianProsePerSession: number;
    maxProsePerSession: number;
    sessionsAnalyzed: number;
  };
}

export interface Digest {
  meta: DigestMeta;
  metrics: DigestMetrics;
  examples: DigestExample[];
  // Pre-maps each metric to the rubric dimension that consumes it, so the
  // grader doesn't have to reverse-engineer the mapping.
  rubricInputs: Record<string, string[]>;
}
