// Context-extraction for the deep re-evaluation of two rubric dimensions:
//   1. Specificity  — capture every no-anchor human prose WITH surrounding
//      conversation so a reader can judge whether a concrete reference would
//      have actually changed the outcome (vs. referent already established).
//   5. Steering/interrupts — capture every interrupt WITH the in-flight request,
//      what Claude was doing, and the next human message, so a reader can tell an
//      "append forgotten detail" from a real "Claude drifted" correction.
//
// Heuristics (anchor/vagueness/interrupt/classifyHuman/redact) are ported
// faithfully from src/lib/* so the event set matches the digest. Output:
//   .e404/review/cases.json   (machine-readable, for the workflow agents)
// Run: node scripts/recase.mjs

import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { createReadStream } from 'node:fs';

const ROOT = process.cwd();
const LOGS = join(ROOT, 'data', 'projects');
const OUT = join(ROOT, '.e404', 'review');
const SELF = 'c--Users-vladi-projects--E404-claude-communication-analisys';
// Standing rule (/btw): evaluate only the last 30 days; ignore anything older.
const WINDOW_DAYS = Number(process.env.WINDOW_DAYS || 30);
const SINCE = new Date(Date.now() - WINDOW_DAYS * 864e5).toISOString();

// ---------- ported heuristics (src/lib/heuristics.ts) ----------
const FILE_EXT = /(?:[\w./\\-]+)\.(?:ts|tsx|js|jsx|mjs|cjs|py|md|json|jsonl|css|scss|html|go|rs|java|cs|rb|php|sql|ya?ml|sh|ps1|toml|ini|txt|vue|svelte|c|cpp|h|hpp|kt|swift|dart)\b/i;
const BACKTICK = /`[^`]+`/;
const DEICTIC = /\b(this|that|these|those|it|here|there)\b/i;
const VAGUE_PHRASE = /\b(fix it|doesn'?t work|not working|is broken|same thing|the issue|the problem|make it (better|nice|work)|something(?:'s| is) wrong)\b/i;
const ACCEPTANCE = /\b(should|must|expected|instead of|so that|acceptance|given|when|then|do not|don'?t|make sure|ensure)\b/i;
const STEPS = /^\s*(?:\d+[.)]|[-*])\s+/m;
const STACK = /(?:Traceback|Exception|Error:|errno|stack trace|\bat [\w.$]+\s*\([^)]*:\d+:\d+\)|^\s+at\s)/m;
const URL = /\bhttps?:\/\/\S+/i;
const HTTP_ROUTE = /\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\/\S+/;
const ROUTE_PATH = /(?:^|[\s(`'"=])\/[A-Za-z][\w.-]*(?:\/[\w:.{}$-]+){1,}\/?/;
const PARAM_ROUTE = /\/:[A-Za-z]\w*/;
const CODE_FENCE = /```[\s\S]*?```/g;

function wordCount(s) { const m = s.trim().match(/\S+/g); return m ? m.length : 0; }
function anchors(text) {
  const hasPath = FILE_EXT.test(text);
  const hasBacktick = BACKTICK.test(text);
  const hasCodeFence = /```/.test(text);
  const hasEndpoint = URL.test(text) || HTTP_ROUTE.test(text) || ROUTE_PATH.test(text) || PARAM_ROUTE.test(text);
  const hasAcceptance = ACCEPTANCE.test(text);
  const hasSteps = STEPS.test(text);
  const count = (hasPath?1:0)+(hasBacktick?1:0)+(hasCodeFence?1:0)+(hasEndpoint?1:0)+(hasAcceptance?1:0)+(hasSteps?1:0);
  return { count, hasPath, hasBacktick, hasCodeFence, hasEndpoint, hasAcceptance, hasSteps };
}
function hasConcreteAnchor(a) { return a.hasPath || a.hasBacktick || a.hasCodeFence || a.hasEndpoint; }
function vaguenessScore(text) {
  const words = wordCount(text); const a = anchors(text); const concrete = hasConcreteAnchor(a);
  let s = 0; if (!concrete) s += 0.4; if (DEICTIC.test(text) || VAGUE_PHRASE.test(text)) s += 0.3;
  if (words <= 6) s += 0.3; else if (words <= 12) s += 0.15; return Math.min(1, s);
}
function contextPastes(text) { let n = 0; for (const m of text.matchAll(CODE_FENCE)) n += m[0].length; return n > 0 || STACK.test(text); }
const ACK = /^(?:thanks?|thank you|ok(?:ay)?|great|nice|cool|perfect|got it|sounds good|yes|yep|yeah|sure|👍|🙏|ty)\b[\s.!]*$/i;
function isAck(text) { return wordCount(text) <= 4 && ACK.test(text.trim()); }
const REDO = /^(?:no\b|nope|stop\b|wait\b|revert|undo|again\b|still (?:broken|not|doesn|fails)|i said|that'?s (?:wrong|not)|don'?t|actually,?\s*(?:no|revert|stop)|that didn'?t|this is wrong)/i;
function isRedo(text) { return REDO.test(text.trim()); }

// pure continuation / decision tokens that are NOT specificity-bearing requests
const DECISION = /^(?:next|continue|proceed|go|go ahead|commit|push|merge|ok(?:ay)?|yes|yep|no|nope|retry|re-?run|re run|rerun|both|done|approve|abort|accept|reject|opt ?\d+|option ?\d+|#?\d+|ship it|stop|pause|resume|skip|do it|sure|fine)\.?$/i;
function isPureDecision(text){ return wordCount(text) <= 4 && DECISION.test(text.trim()); }

// menu / question markers in the *preceding assistant* turn
function prevWasMenuOrQuestion(t) {
  if (!t) return false;
  if (/\*\*(approve|re-?run|abort|accept|reject|option|opt|proceed|continue|yes|no|keep|revert)\b/i.test(t)) return true;
  if (/(^|\n)\s*[-*]\s+\*\*[^*]+\*\*\s*(—|-|:|→)/.test(t)) return true; // "- **opt** — ..."
  if (/\boption\s*\d|\b\d\)\s|\bA\)\s|\bB\)\s/i.test(t)) return true;
  if (/(your call|want me to|should i|which (option|approach|one)|do you want|shall i|i won'?t auto|recommend(ed)?)\b/i.test(t)) return true;
  if (/\?\s*$/.test(t.trim())) return true;
  return false;
}

// ---------- ported classify (src/lib/classify.ts) ----------
const INJECTED = [
  /<ide_selection>[\s\S]*?<\/ide_selection>/g,/<ide_opened_file>[\s\S]*?<\/ide_opened_file>/g,
  /<ide_diagnostics>[\s\S]*?<\/ide_diagnostics>/g,/<command-message>[\s\S]*?<\/command-message>/g,
  /<command-name>[\s\S]*?<\/command-name>/g,/<command-args>[\s\S]*?<\/command-args>/g,
  /<local-command-stdout>[\s\S]*?<\/local-command-stdout>/g,/<local-command-stderr>[\s\S]*?<\/local-command-stderr>/g,
  /<system-reminder>[\s\S]*?<\/system-reminder>/g,
];
function combineText(content) {
  if (typeof content === 'string') return { text: content, hasText: content.trim().length > 0 };
  if (Array.isArray(content)) {
    const parts = []; let hasText = false;
    for (const b of content) if (b && b.type === 'text' && typeof b.text === 'string') { hasText = true; parts.push(b.text); }
    return { text: parts.join('\n'), hasText };
  }
  return { text: '', hasText: false };
}
function stripInjected(t) { let o = t; for (const re of INJECTED) o = o.replace(re, ' '); return o; }
function classifyHuman(rec, filePath) {
  if (rec.type !== 'user') return { cls: 'not_human', text: '' };
  if (rec.isSidechain) return { cls: 'not_human', text: '' };
  if (/[\\/]subagents[\\/]/.test(filePath)) return { cls: 'not_human', text: '' };
  const { text: raw, hasText } = combineText(rec.message?.content);
  if (!hasText) return { cls: 'not_human', text: '' };
  const trimmed = raw.trim();
  if (trimmed.startsWith('[Request interrupted by user')) return { cls: 'interrupt', text: trimmed };
  if (/<command-(?:name|message)>/.test(raw)) return { cls: 'slash', text: '' };
  const stripped = stripInjected(raw).trim();
  if (/^You are running\s+[`/]/.test(stripped)) return { cls: 'slash', text: '' };
  if (stripped.length === 0) return { cls: 'ide_injected', text: '' };
  return { cls: 'prose', text: stripped };
}

// ---------- ported redact (src/lib/redact.ts) ----------
const EMAIL=/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, UUID=/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const TOKEN=/\b(?:sk|pk|ghp|gho|ghs|api|key|token)[-_][A-Za-z0-9]{12,}\b/gi, LONG_HEX=/\b[0-9a-f]{20,}\b/gi, IPV4=/\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const WIN_PATH=/[A-Za-z]:[\\/](?:[^\s"'<>|]+[\\/])*([^\s"'<>|]+)/g, POSIX_PATH=/(?<![\w.])\/(?:[^\s"'<>|/]+\/)+([^\s"'<>|/]+)/g;
function redact(s){return s.replace(EMAIL,'<email>').replace(UUID,'<id>').replace(TOKEN,'<id>').replace(IPV4,'<ip>').replace(WIN_PATH,'<path>/$1').replace(POSIX_PATH,'<path>/$1').replace(LONG_HEX,'<id>');}
function rt(s, max){ if(s==null) return ''; const c=redact(s).replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim(); return c.length<=max?c:c.slice(0,max)+`…[+${c.length-max}c]`; }

// ---------- walk ----------
function walk(dir){ let out=[]; let ents; try{ents=readdirSync(dir,{withFileTypes:true});}catch{return out;} for(const e of ents){ const full=join(dir,e.name); if(e.isDirectory()){ if(e.name==='subagents')continue; out=out.concat(walk(full)); } else if(e.isFile()&&e.name.endsWith('.jsonl')) out.push(full); } return out; }

// ---------- read a file into an ordered turn list ----------
async function readTurns(filePath){
  const turns=[]; // {role, text, tools[], hasAUQ, cls, ts}
  const rl=createInterface({input:createReadStream(filePath,{encoding:'utf8'}),crlfDelay:Infinity});
  let first=true;
  for await (let line of rl){
    if(first){ if(line.charCodeAt(0)===0xfeff) line=line.slice(1); first=false; }
    if(!line.trim()) continue;
    let rec; try{rec=JSON.parse(line);}catch{continue;}
    const ts=rec.timestamp||null;
    if(rec.type==='assistant'){
      const parts=[]; const tools=[]; let auq=false;
      const c=rec.message?.content;
      if(Array.isArray(c)) for(const b of c){ if(b?.type==='text'&&typeof b.text==='string')parts.push(b.text); if(b?.type==='tool_use'){ tools.push(b.name||'?'); if(b.name==='AskUserQuestion')auq=true; } }
      else if(typeof c==='string')parts.push(c);
      turns.push({role:'assistant', text:parts.join('\n'), tools, hasAUQ:auq, ts});
    } else if(rec.type==='user'){
      const k=classifyHuman(rec, filePath);
      // detect tool_result carriers
      let isToolResult=false; const c=rec.message?.content; if(Array.isArray(c)) isToolResult=c.some(b=>b&&b.type==='tool_result');
      turns.push({role:'user', cls:k.cls, text:k.text, isToolResult, ts});
    }
  }
  return turns;
}

function nearestPrev(turns,i,pred){ for(let j=i-1;j>=0;j--) if(pred(turns[j]))return turns[j]; return null; }
function nearestNext(turns,i,pred){ for(let j=i+1;j<turns.length;j++) if(pred(turns[j]))return turns[j]; return null; }
const isProse=t=>t.role==='user'&&t.cls==='prose'&&t.text&&t.text.trim().length>0;
const isAsstText=t=>t.role==='assistant'&&t.text&&t.text.trim().length>0;
const isInterrupt=t=>t.role==='user'&&t.cls==='interrupt';

// ---------- aliasing ----------
function aliaser(prefix){ const m=new Map(); let n=0; return k=>{ let a=m.get(k); if(!a){ n+=1; a=`${prefix}-${String(n).padStart(2,'0')}`; m.set(k,a);} return a; }; }

async function main(){
  const files=walk(LOGS).filter(f=>(relative(LOGS,f).split(sep)[0]||'')!==SELF);
  // stable project alias by sorted dir name; session alias by first-seen
  const projDirs=[...new Set(files.map(f=>relative(LOGS,f).split(sep)[0]||'unknown'))].sort();
  const projAlias=new Map(projDirs.map((d,i)=>[d,`proj-${String(i+1).padStart(2,'0')}`]));
  const sessAlias=aliaser('sess');

  const specCases=[]; const interruptCases=[]; const requestCases=[]; const longCases=[];
  let totalProse=0, noAnchorProse=0;

  for(const f of files){
    const projectDir=relative(LOGS,f).split(sep)[0]||'unknown';
    const pa=projAlias.get(projectDir);
    const sa=sessAlias(f); // one file == one session
    const turns=await readTurns(f);

    for(let i=0;i<turns.length;i++){
      const t=turns[i];
      if(t.ts && t.ts < SINCE) continue; // /btw: evaluate only the last 30 days
      // ---- spec cases (no-anchor prose) + request cases (all substantive prose) ----
      if(isProse(t)){
        totalProse++;
        const a=anchors(t.text); const concrete=hasConcreteAnchor(a);
        const ack=isAck(t.text); const dec=isPureDecision(t.text);
        const prevA=nearestPrev(turns,i,isAsstText);
        const prevH=nearestPrev(turns,i,isProse);
        const nextA=nearestNext(turns,i,isAsstText);
        const nextH=nearestNext(turns,i,isProse);
        const followsMenu=prevWasMenuOrQuestion(prevA?.text||'');
        // drop pure acks and ultra-short settled decisions (non-requests).
        const skip = ack || (dec && (followsMenu || wordCount(t.text)<=3));
        const ctx={
          prevAssistant:rt(prevA?.text||'',780),
          prevAssistantTools:prevA?.tools?.slice(0,8)||[],
          prevHuman:rt(prevH?.text||'',240),
          nextAssistant:rt(nextA?.text||'',460),
          nextAssistantTools:nextA?.tools?.slice(0,10)||[],
          nextHuman:rt(nextH?.text||'',300),
        };
        if(!concrete){
          noAnchorProse++;
          if(!skip) specCases.push({ id:`${pa}/${sa}#${i}`, text:rt(t.text,520), wc:wordCount(t.text),
            vague:Number(vaguenessScore(t.text).toFixed(2)), hasPaste:contextPastes(t.text), isRedo:isRedo(t.text), followsMenu, ...ctx });
        }
        // request universe for goal-clarity (crit.2) + context-provision (crit.3): ALL substantive prose
        if(!skip){
          requestCases.push({ id:`${pa}/${sa}#${i}`, text:rt(t.text,560), wc:wordCount(t.text),
            concrete, anchorsCount:a.count, hasAcceptance:a.hasAcceptance, hasSteps:a.hasSteps, hasPaste:contextPastes(t.text), followsMenu, ...ctx });
        }
        // decomposition (crit.4): long / potentially over-bundled prose — keep full length signal
        if(t.text.length>=350){
          longCases.push({ id:`${pa}/${sa}#${i}`, fullChars:t.text.length, wc:wordCount(t.text),
            hasPaste:contextPastes(t.text), hasSteps:a.hasSteps, anchorsCount:a.count, concrete,
            text:rt(t.text,1400), nextAssistant:rt(nextA?.text||'',520), nextAssistantTools:nextA?.tools?.slice(0,12)||[], nextHuman:rt(nextH?.text||'',320) });
        }
      }
      // ---- interrupt cases ----
      if(isInterrupt(t)){
        const preH=nearestPrev(turns,i,isProse);
        const postH=nearestNext(turns,i,isProse);
        // what Claude was doing: assistant turns between preH and the interrupt
        let actText=''; const actTools=[];
        const preHIdx = preH ? turns.indexOf(preH) : -1;
        for(let j=(preHIdx>=0?preHIdx+1:0);j<i;j++){ if(isAsstText(turns[j])){ actText=turns[j].text; } if(turns[j].role==='assistant'&&turns[j].tools) actTools.push(...turns[j].tools); }
        interruptCases.push({
          id:`${pa}/${sa}#${i}`,
          preInterrupt:rt(preH?.text||'',460),
          preInterruptAnchored:preH?hasConcreteAnchor(anchors(preH.text)):false,
          claudeDoingText:rt(actText,420),
          claudeDoingTools:actTools.slice(0,12),
          postInterrupt:rt(postH?.text||'',460),
          postAnchored:postH?hasConcreteAnchor(anchors(postH.text)):false,
          postIsRedo:postH?isRedo(postH.text):false,
          postWordCount:postH?wordCount(postH.text):0,
        });
      }
    }
  }

  mkdirSync(OUT,{recursive:true});
  const payload={
    meta:{ generatedFrom:LOGS, totalProse, noAnchorProse,
      specCasesForReview:specCases.length, interruptCases:interruptCases.length,
      note:'specCases = no-concrete-anchor human prose, minus pure acks and ultra-short settled decisions. Each carries surrounding turns for semantic judgment.' },
    specCases, interruptCases,
  };
  writeFileSync(join(OUT,'cases.json'), JSON.stringify(payload,null,1),'utf8');
  const payload2={
    meta:{ generatedFrom:LOGS, totalProse, requestCases:requestCases.length,
      note:'requestCases = all substantive human prose (anchored or not), minus pure acks and ultra-short settled decisions. For crit.2 (goal clarity) and crit.3 (context provision), judged with surrounding dialogue.' },
    requestCases,
  };
  writeFileSync(join(OUT,'cases2.json'), JSON.stringify(payload2,null,1),'utf8');
  const payload3={
    meta:{ generatedFrom:LOGS, totalProse, longCases:longCases.length,
      note:'longCases = human prose >= 350 chars (decomposition crit.4): judge if length is a legitimate spec/report vs a multi-feature bundle or raw-log dump that should be split/trimmed.' },
    longCases,
  };
  writeFileSync(join(OUT,'cases3.json'), JSON.stringify(payload3,null,1),'utf8');
  console.log('totalProse',totalProse);
  console.log('noAnchorProse',noAnchorProse,`(${(100*noAnchorProse/totalProse).toFixed(1)}%)`);
  console.log('specCasesForReview',specCases.length);
  console.log('interruptCases',interruptCases.length);
  console.log('requestCases',requestCases.length);
  console.log('longCases',longCases.length);
  console.log('bytes',Buffer.byteLength(JSON.stringify(payload)),Buffer.byteLength(JSON.stringify(payload2)),Buffer.byteLength(JSON.stringify(payload3)));
}
main().catch(e=>{console.error(e);process.exit(1);});
