// Reproduce recase.mjs aliasing and resolve target aliases -> file paths.
import { readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
const LOGS = join(process.cwd(), 'data', 'projects');
const SELF = 'c--Users-vladi-projects--E404-claude-communication-analisys';
function walk(dir){let out=[];let ents;try{ents=readdirSync(dir,{withFileTypes:true});}catch{return out;}for(const e of ents){const full=join(dir,e.name);if(e.isDirectory()){if(e.name==='subagents')continue;out=out.concat(walk(full));}else if(e.isFile()&&e.name.endsWith('.jsonl'))out.push(full);}return out;}
function aliaser(prefix){const m=new Map();let n=0;return k=>{let a=m.get(k);if(!a){n+=1;a=`${prefix}-${String(n).padStart(2,'0')}`;m.set(k,a);}return a;};}
const files=walk(LOGS).filter(f=>(relative(LOGS,f).split(sep)[0]||'')!==SELF);
const projDirs=[...new Set(files.map(f=>relative(LOGS,f).split(sep)[0]||'unknown'))].sort();
const projAlias=new Map(projDirs.map((d,i)=>[d,`proj-${String(i+1).padStart(2,'0')}`]));
const sessAlias=aliaser('sess');
const map=new Map();
for(const f of files){ const pd=relative(LOGS,f).split(sep)[0]||'unknown'; const pa=projAlias.get(pd); const sa=sessAlias(f); map.set(`${pa}/${sa}`, f); }
const targets=process.argv.slice(2);
for(const t of targets){ console.log(t, '=>', map.get(t)||'NOT FOUND'); }
