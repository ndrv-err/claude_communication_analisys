// Light, heuristic redaction for example snippets. NOT a guarantee of PII
// removal — the digest stays local (data/ and .e404/ are gitignored). We keep
// file basenames and code identifiers on purpose: they are the signal the rubric
// uses to judge specificity.

const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const TOKEN = /\b(?:sk|pk|ghp|gho|ghs|api|key|token)[-_][A-Za-z0-9]{12,}\b/gi;
const LONG_HEX = /\b[0-9a-f]{20,}\b/gi;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
// Absolute Windows or POSIX path — replace the directory portion but keep the
// final segment (usually a filename) so specificity signal survives.
const WIN_PATH = /[A-Za-z]:[\\/](?:[^\s"'<>|]+[\\/])*([^\s"'<>|]+)/g;
const POSIX_PATH = /(?<![\w.])\/(?:[^\s"'<>|/]+\/)+([^\s"'<>|/]+)/g;

export function redact(input: string): string {
  let s = input;
  s = s.replace(EMAIL, '<email>');
  s = s.replace(UUID, '<id>');
  s = s.replace(TOKEN, '<id>');
  s = s.replace(IPV4, '<ip>');
  s = s.replace(WIN_PATH, '<path>/$1');
  s = s.replace(POSIX_PATH, '<path>/$1');
  s = s.replace(LONG_HEX, '<id>');
  return s;
}

export function truncate(input: string, maxChars: number): string {
  // Collapse runs of whitespace so truncation budget isn't wasted on blank space.
  const collapsed = input.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (collapsed.length <= maxChars) return collapsed;
  const extra = collapsed.length - maxChars;
  return collapsed.slice(0, maxChars) + `…[+${extra} chars]`;
}

export function redactAndTruncate(input: string, maxChars: number): string {
  return truncate(redact(input), maxChars);
}
