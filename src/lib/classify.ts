import type { ContentBlock, LogRecord } from '../types';

export type ProseClass = 'prose' | 'interrupt' | 'slash' | 'ide_injected' | 'not_human';

export interface Classified {
  cls: ProseClass;
  /** Human-authored text with harness-injected wrappers stripped (what we grade). */
  text: string;
  /** Raw combined text including any wrappers. */
  raw: string;
}

const NOT_HUMAN: Classified = { cls: 'not_human', text: '', raw: '' };

// Harness-injected wrapper blocks that are NOT human-authored prose.
const INJECTED_TAG_PATTERNS: RegExp[] = [
  /<ide_selection>[\s\S]*?<\/ide_selection>/g,
  /<ide_opened_file>[\s\S]*?<\/ide_opened_file>/g,
  /<ide_diagnostics>[\s\S]*?<\/ide_diagnostics>/g,
  /<command-message>[\s\S]*?<\/command-message>/g,
  /<command-name>[\s\S]*?<\/command-name>/g,
  /<command-args>[\s\S]*?<\/command-args>/g,
  /<local-command-stdout>[\s\S]*?<\/local-command-stdout>/g,
  /<local-command-stderr>[\s\S]*?<\/local-command-stderr>/g,
  /<system-reminder>[\s\S]*?<\/system-reminder>/g,
];

function combineText(content: ContentBlock[] | string | undefined): { text: string; hasText: boolean } {
  if (typeof content === 'string') {
    return { text: content, hasText: content.trim().length > 0 };
  }
  if (Array.isArray(content)) {
    const parts: string[] = [];
    let hasText = false;
    for (const block of content) {
      if (block && block.type === 'text' && typeof block.text === 'string') {
        hasText = true;
        parts.push(block.text);
      }
    }
    return { text: parts.join('\n'), hasText };
  }
  return { text: '', hasText: false };
}

function stripInjected(text: string): string {
  let out = text;
  for (const re of INJECTED_TAG_PATTERNS) out = out.replace(re, ' ');
  return out;
}

/**
 * Decide whether a record is genuine human-authored prose, and if so return the
 * analyzable text. Excludes: non-user records, sidechains, files under a
 * `subagents` segment, and tool_result carriers (user records with no text block).
 */
export function classifyHuman(rec: LogRecord, filePath: string): Classified {
  if (rec.type !== 'user') return NOT_HUMAN;
  if (rec.isSidechain) return NOT_HUMAN;
  if (/[\\/]subagents[\\/]/.test(filePath)) return NOT_HUMAN;

  const { text: raw, hasText } = combineText(rec.message?.content);
  if (!hasText) return NOT_HUMAN; // tool_result-only / empty

  const trimmed = raw.trim();
  if (trimmed.startsWith('[Request interrupted by user')) {
    return { cls: 'interrupt', text: trimmed, raw };
  }

  // Any record carrying a command tag is a slash-command invocation. The
  // accompanying body (e.g. "You are running `/e404-init`…") is the command's
  // own injected template, NOT human-authored prose — exclude the whole record.
  if (/<command-(?:name|message)>/.test(raw)) {
    return { cls: 'slash', text: '', raw };
  }

  const stripped = stripInjected(raw).trim();

  // Defensive net: command-expansion bodies that arrive without the tag still
  // begin with the harness preamble.
  if (/^You are running\s+[`/]/.test(stripped)) {
    return { cls: 'slash', text: '', raw };
  }

  // Pure harness-injected context (IDE selection, stdout, reminder) with no prose.
  if (stripped.length === 0) {
    return { cls: 'ide_injected', text: '', raw };
  }

  return { cls: 'prose', text: stripped, raw };
}
