// Pure text heuristics shared by the extractor. Each maps to a rubric signal.

const FILE_EXT =
  /(?:[\w./\\-]+)\.(?:ts|tsx|js|jsx|mjs|cjs|py|md|json|jsonl|css|scss|html|go|rs|java|cs|rb|php|sql|ya?ml|sh|ps1|toml|ini|txt|vue|svelte|c|cpp|h|hpp|kt|swift|dart)\b/i;
const BACKTICK = /`[^`]+`/;
const CODE_FENCE = /```[\s\S]*?```/g;
const DEICTIC = /\b(this|that|these|those|it|here|there)\b/i;
const VAGUE_PHRASE = /\b(fix it|doesn'?t work|not working|is broken|same thing|the issue|the problem|make it (better|nice|work)|something(?:'s| is) wrong)\b/i;
const ACCEPTANCE = /\b(should|must|expected|instead of|so that|acceptance|given|when|then|do not|don'?t|make sure|ensure)\b/i;
const STEPS = /^\s*(?:\d+[.)]|[-*])\s+/m;
const STACK = /(?:Traceback|Exception|Error:|errno|stack trace|\bat [\w.$]+\s*\([^)]*:\d+:\d+\)|^\s+at\s)/m;
// Endpoint / route / URL references are concrete, greppable anchors too — a user
// who writes "PATCH /flights/:id/status" or a real URL is pinning a unique target
// as precisely as a file path. Vague layer words ("the front", "the backend") do
// NOT match here — they're not locatable, so they stay "vague".
const URL = /\bhttps?:\/\/\S+/i;
const HTTP_ROUTE = /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\/\S+/;
const ROUTE_PATH = /(?:^|[\s(`'"=])\/[A-Za-z][\w.-]*(?:\/[\w:.{}$-]+){1,}\/?/;
const PARAM_ROUTE = /\/:[A-Za-z]\w*/;

export function wordCount(s: string): number {
  const m = s.trim().match(/\S+/g);
  return m ? m.length : 0;
}

export interface AnchorInfo {
  count: number;
  hasPath: boolean;
  hasBacktick: boolean;
  hasCodeFence: boolean;
  hasEndpoint: boolean;
  hasAcceptance: boolean;
  hasSteps: boolean;
}

export function anchors(text: string): AnchorInfo {
  const hasPath = FILE_EXT.test(text);
  const hasBacktick = BACKTICK.test(text);
  const hasCodeFence = /```/.test(text);
  const hasEndpoint = URL.test(text) || HTTP_ROUTE.test(text) || ROUTE_PATH.test(text) || PARAM_ROUTE.test(text);
  const hasAcceptance = ACCEPTANCE.test(text);
  const hasSteps = STEPS.test(text);
  const count =
    (hasPath ? 1 : 0) +
    (hasBacktick ? 1 : 0) +
    (hasCodeFence ? 1 : 0) +
    (hasEndpoint ? 1 : 0) +
    (hasAcceptance ? 1 : 0) +
    (hasSteps ? 1 : 0);
  return { count, hasPath, hasBacktick, hasCodeFence, hasEndpoint, hasAcceptance, hasSteps };
}

/** A message has a "concrete anchor" if it pins a unique, locatable target. */
export function hasConcreteAnchor(a: AnchorInfo): boolean {
  return a.hasPath || a.hasBacktick || a.hasCodeFence || a.hasEndpoint;
}

/** 0 (precise) .. 1 (very vague). */
export function vaguenessScore(text: string): number {
  const words = wordCount(text);
  const a = anchors(text);
  const concrete = hasConcreteAnchor(a);
  let score = 0;
  if (!concrete) score += 0.4;
  if (DEICTIC.test(text) || VAGUE_PHRASE.test(text)) score += 0.3;
  if (words <= 6) score += 0.3;
  else if (words <= 12) score += 0.15;
  return Math.min(1, score);
}

export interface ContextInfo {
  pastes: boolean;
  pastedChars: number;
}

export function contextInfo(text: string): ContextInfo {
  let pastedChars = 0;
  for (const m of text.matchAll(CODE_FENCE)) pastedChars += m[0].length;
  const hasStack = STACK.test(text);
  return { pastes: pastedChars > 0 || hasStack, pastedChars };
}

const ACK = /^(?:thanks?|thank you|ok(?:ay)?|great|nice|cool|perfect|got it|sounds good|yes|yep|yeah|sure|👍|🙏|ty)\b[\s.!]*$/i;

export function isAck(text: string): boolean {
  return wordCount(text) <= 4 && ACK.test(text.trim());
}

const REDO = /^(?:no\b|nope|stop\b|wait\b|revert|undo|again\b|still (?:broken|not|doesn|fails)|i said|that'?s (?:wrong|not)|don'?t|actually,?\s*(?:no|revert|stop)|that didn'?t|this is wrong)/i;

export function isRedo(text: string): boolean {
  return REDO.test(text.trim());
}

export function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0]!;
  const idx = (p / 100) * (sortedAsc.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return sortedAsc[lo]! * (1 - frac) + sortedAsc[hi]! * frac;
}

export function median(sortedAsc: number[]): number {
  return percentile(sortedAsc, 50);
}
