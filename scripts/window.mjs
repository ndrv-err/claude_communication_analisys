import { readFileSync } from 'node:fs';
function turns(f){
  const lines=readFileSync(f,'utf8').split(/\r?\n/).filter(Boolean);
  const out=[];
  for(let raw of lines){ if(raw.charCodeAt(0)===0xfeff)raw=raw.slice(1); let r;try{r=JSON.parse(raw);}catch{continue;}
    if(r.type==='assistant'){ const parts=[];const tools=[]; const c=r.message?.content; if(Array.isArray(c))for(const b of c){if(b?.type==='text'&&b.text)parts.push(b.text); if(b?.type==='tool_use')tools.push(b.name);} out.push({role:'A',text:parts.join(' '),tools});}
    else if(r.type==='user'){ const c=r.message?.content; let t=''; let tr=false; if(typeof c==='string')t=c; else if(Array.isArray(c)){for(const b of c){if(b?.type==='text')t+=b.text; if(b?.type==='tool_result')tr=true;}} out.push({role:'U',text:t,tr});}
  }
  return out;
}
const f=process.argv[2]; const center=Number(process.argv[3]); const before=Number(process.argv[4]||1); const after=Number(process.argv[5]||10);
const T=turns(f);
for(let i=Math.max(0,center-before); i<Math.min(T.length,center+after); i++){
  const t=T[i]; const mark=i===center?' <<<<':'';
  let s=(t.text||'').replace(/\s+/g,' ').trim();
  if(t.role==='U'&&t.tr&&!s){s='[tool_result]';}
  const tools=t.tools&&t.tools.length?` {${t.tools.join(',')}}`:'';
  console.log(`#${i} ${t.role}${tools}: ${s.slice(0,300)}${mark}`);
}
