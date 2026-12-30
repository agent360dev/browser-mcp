import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {blockKey, productsIn, subjects, urlsIn, approved, external, registry, isoDate} from './daekning-82.mjs';
const months='January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';
export const datePattern=new RegExp(`\\b(?:20\\d{2}-\\d{2}-\\d{2}|\\d{1,2} (?:${months}) 20\\d{2}|(?:${months}) \\d{1,2}, 20\\d{2})\\b`,'g');
export const norm=t=>t.replace(/<[^>]*>/g,'').replace(/\*\*|`/g,'').replace(/\|/g,' ').replace(/\s+/g,' ').trim();
// Numeric comparisons are additional to exact block identity, not a way of
// deciding factuality. Thus unrecognised words (e.g. "nine million") cannot pass.
export function values(text) {
 text=norm(text).replace(/https?:\/\/[^\s]+/g,'')
  .replace(/(20\d{2}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g,'$1 ')
  .replace(datePattern,d=>isoDate(d));
 text=text.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen) million\b/gi,(_,w)=>String(wordValues[w.toLowerCase()]*1000000));
 const result=text.match(/(?<![\p{L}\p{N}])v?\d+(?:[,.\-]\d+)*(?![\p{L}\p{N}])/gu)||[];
 return [...new Set(result.map(t=>t.replace(/^v/,'').replaceAll(',','')))];
}
const wordValues={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13};
// The date rule has exactly two exemptions: the licence name Apache-2.0 and the address 127.0.0.1. Both look like
// measurements to values() and are not. Only the token itself is removed: Apache-2.0.1, 127.0.0.10 and a port still count.
export const withoutDateExempt=text=>text.replace(/(?<![\p{L}\p{N}.-])Apache-2\.0(?![\p{L}\p{N}]|[.-]\p{N})/gu,' ').replace(/(?<![\p{L}\p{N}.-])127\.0\.0\.1(?![\p{L}\p{N}]|[.-]\p{N})/gu,' ');
export const COVERAGE=new URL('../browsermcp-82-coverage.json',import.meta.url);
const MEASURED=new URL('./maaling-2212.json',import.meta.url);
export function loadEvidence(){
 // Only the rows of the 22 December measurement that a block rests on, verbatim.
 const {K,sv,npm}=JSON.parse(readFileSync(MEASURED,'utf8'));
 function lookup(reference,product){
  let content, allowed;
  if(/^K\d{3}$/.test(reference.ref)){
   const row=K[reference.ref];
   if(!row)throw Error(`K-nummer findes ikke: ${reference.ref}`);
   allowed=row.products;
   if(!row.source || !row.measured)throw Error(`${reference.ref}: kilde/måletid mangler`);
   content=row.new;
   // Only the recorded new wording proves a claim. A generic source name or
   // the pre-update old text is not evidence for a new number or feature.
  }else if(/^sv-fund-8\.2b?\.md:\d+$/.test(reference.ref)){
   content=sv[reference.ref]?.text;
   allowed=sv[reference.ref]?.products||[];
  }else if(reference.ref==='npm:measurement'){
   allowed=['browsermcp.io'];
   content=JSON.stringify(npm);
  }else throw Error(`Ukendt belægsreference: ${reference.ref}`);
  if(!allowed.includes(product))throw Error(`EVIDENCE_PRODUCT ${reference.ref}: tilhører ${allowed.join(', ')||'intet kortlagt produkt'}, ikke ${product}`);
  if(!content)throw Error(`Tomt/manglende belæg: ${reference.ref}`);
  if(reference.quote && !content.includes(reference.quote))throw Error(`${reference.ref}: citatet står ikke i rækken/linjen`);
  return reference.quote||content;
 }
 return {lookup,npm};
}
// One of the 121 blocks: every source is a URL or file:line with a verbatim quote and the day it was read, and every
// number in the block stands in one of the block's quotes, in a row of the 22 December measurement, or was counted.
const readDay=/^2026-12-(?:22|26)$/;
function examineSources(root,entry,b,evidence,fail){
 const quotes=[];
 for(const s of entry.sources||[]){
  if(!s.quote||s.quote.trim().length<3){fail('CLAIM_SOURCE',`${s.source}: tomt citat`);continue;}
  if(!readDay.test(s.read||''))fail('CLAIM_SOURCE',`${s.source}: mangler læsedato`);
  if(/^https:\/\/\S+( \(README\.md\))?$/.test(s.source)){quotes.push(s.quote);continue;}
  const local=s.source.match(/^([\w./-]+):\d+$/)?.[1];
  // The line number is where it was read; later edits may move it, so the quote is looked for in the whole file.
  if(!local||local.includes('..')||!existsSync(join(root,local)))fail('CLAIM_SOURCE',`${s.source}: hverken URL eller fil:linje`);
  else if(!readFileSync(join(root,local),'utf8').includes(s.quote))fail('CLAIM_SOURCE',`${s.source}: citatet står ikke i filen`);
  else quotes.push(s.quote);
 }
 if(!entry.sources?.length&&!entry.searched?.length)fail('CLAIM_SOURCE','Hverken kilde eller redegørelse for søgning');
 if(entry.searched?.length&&!entry.note)fail('CLAIM_SOURCE','Søgning uden begrundelse');
 for(const c of entry.claims||[])for(const ref of c.refs||[]){try{quotes.push(evidence.lookup(ref,c.product));}catch{/* reported by the claim loop */}}
 for(const c of entry.counted||[]){if(c.how?.length>10)quotes.push(String(c.value));else fail('CLAIM_SOURCE',`${c.value}: optælling uden metode`);}
 // The page may also state the day a source was read, but only a day on which one of this block's sources was read.
 const found=[...values(quotes.join('\n')),...(entry.sources||[]).map(s=>s.read)];
 const supported=v=>{
  if(found.includes(v))return true;
  const week=v.match(/^(\d{1,2})-(20\d{2}-\d{2}-)(\d{2})$/); // "15-21 December 2026"
  return !!week&&found.includes(week[2]+week[1].padStart(2,'0'))&&found.includes(week[2]+week[3]);
 };
 const text=b.cells.length?b.cells.join(' '):b.text;
 for(const [,major] of text.matchAll(/(?<![\d.])(\d+)\.x\b/g))if(!quotes.some(q=>q.includes(`${major}.x`))&&!found.some(v=>v===major||v.startsWith(major+'.')))fail('EVIDENCE_VALUE',`${major}.x i blokken står ikke i det angivne belæg`);
 for(const v of values(text.replace(/(?<![\d.])\d+\.x\b/g,' ')))if(!supported(v))fail('EVIDENCE_VALUE',`${v} i blokken står ikke i det angivne belæg`);
}
export function examineCoverage(root, comparisons){
 const data=JSON.parse(readFileSync(join(root,'test/browsermcp-82-coverage.json'),'utf8'));
 if(data.version!==4)throw Error('Dækningsformat skal være version 4');
 const evidence=loadEvidence();
 // The fixed recommendation and non-claim lists are reviewed in the delivery,
 // not adopted from a candidate that could whitelist its own new factual text.
 const reviewed=JSON.parse(readFileSync(COVERAGE,'utf8'));
 const reviewedClaims=new Map(reviewed.blocks.map(e=>[e.key,e]));
 const fixed=new Map([...reviewed.recommendations,...reviewed.nonClaims].map(e=>[e.key,e]));
 const declarations=new Map();
 for(const entry of [...data.blocks,...data.recommendations,...data.nonClaims]){
  if(!/^[a-f0-9]{64}$/.test(entry.key)||declarations.has(entry.key))throw Error('Ugyldig/gentaget bloknøgle');
  declarations.set(entry.key,entry);
 }
 const results=[];
 for(const p of comparisons){
  const markdown=readFileSync(join(root,'content',p.source),'utf8');
  // A page states when it was verified in its Last verified line, or, on the two pages without that line, in the
  // visible heading "Sources (fetched and measured <date>)". This serves statements without numbers only.
  const verified=(markdown.match(/Last verified:\s*([^*\n]+)/)?.[1]||markdown.match(/^## Sources \(fetched and measured ([^)]+)\)$/m)?.[1]||'').match(datePattern)||[];
  for(const s of p.actual.sections)for(const [i,b] of s.blocks.entries()){
   const key=blockKey(p.route,s,b), entry=declarations.get(key);
   const result={route:p.route,key,section:s.heading,block:i+1,text:b.text,kind:entry?.kind||'unknown',failures:[]};
   const fail=(code,reason)=>result.failures.push({code,reason});
   if(!entry){
    fail('CLAIM_SOURCE','Ny/ændret blok uden gennemgået sætningsdækning; arver ingen undtagelse');
    if(!(b.text.match(datePattern)||[]).length && !(s.heading.match(datePattern)||[]).length)fail('CLAIM_DATE','Ny/ændret påstandsblok uden synlig dato');
   }else if(entry.kind!=='claims'){
    const f=fixed.get(key);
    if(!f || f.kind!==entry.kind || f.reason!==entry.reason || entry.text!==b.text)fail('CLAIM_SOURCE','Blokken er ikke på den faste liste med denne ordlyd og grund');
   }else{
    if(JSON.stringify(entry)!==JSON.stringify(reviewedClaims.get(key)))fail('EVIDENCE_BINDING','Sætningskoblingen afviger fra den gennemgåede dækning; kræver ny kildegennemgang');
    if(entry.text!==b.text||entry.route!==p.route)fail('CLAIM_SOURCE','Bloktekst/rute afviger fra erklæringen');
    for(const missing of entry.missing||[])fail('CLAIM_SOURCE',missing);
    if(!entry.claims?.length&&!entry.sources?.length)fail('CLAIM_SOURCE','Intet konkret belæg for blokken');
    if(entry.bucket)examineSources(root,entry,b,evidence,fail);
    for(const claim of entry.claims||[]){
     if(!claim.claim || !b.text.includes(claim.claim))fail('CLAIM_SOURCE','Belægget er ikke bundet til en sætning i blokken');
     let quotes=[];
     for(const ref of claim.refs||[]){
      try{quotes.push(evidence.lookup(ref,claim.product));}
      catch(e){fail(e.message.startsWith('EVIDENCE_PRODUCT')?'EVIDENCE_PRODUCT':'CLAIM_SOURCE',e.message);}
     }
     if(!quotes.length)fail('CLAIM_SOURCE',`${claim.product}: intet opslag gav belæg`);
     if(quotes.length && quotes.every(q=>norm(q).toLowerCase()===claim.product.toLowerCase()))fail('CLAIM_SOURCE','Produktnavnet alene underbygger ingen påstand');
     if(!claim.partial){
      const available=quotes.join('\n');
      const found=values(available);
      for(const value of values(claim.claim===b.text && b.cells.length?b.cells.join(' '):claim.claim)){
       // Intervals such as 15-21 December retain the "15-" before a full date.
       const npmMonth=/first npm release (?:was )?in April 2025/.test(claim.claim)&&value==='2025'&&claim.refs.some(r=>r.ref==='npm:measurement')&&evidence.npm.foerste_udgivelse.tid.startsWith('2025-04-');
       const ok=found.includes(value)||npmMonth;
       if(!ok)fail('EVIDENCE_VALUE',`${claim.product}: ${value} i sætningen står ikke i det angivne belæg`);
      }
      if(/more than a hundred times/.test(claim.claim)){
       if(!(found.includes('7530')&&found.includes('73')&&7530>100*73))fail('EVIDENCE_VALUE','hundred times er ikke underbygget af de målte stjernetal');
      }
      // English quantities must be checked too, without treating "one" in
      // ordinary recommendations as a measurement or source of exemptions.
      if(/first npm release (?:was )?in April 2025/.test(claim.claim) && !(claim.refs.some(r=>r.ref==='npm:measurement')&&evidence.npm.foerste_udgivelse.tid.startsWith('2025-04-')))fail('EVIDENCE_VALUE','April 2025 stemmer ikke med første npm-udgivelse');
      if(/eight of its thirteen/.test(claim.claim) && !(claim.refs.some(r=>r.ref==='npm:measurement') && evidence.npm.ens.length===8 && evidence.npm['vaerktoejer_0.1.3']===13))fail('EVIDENCE_VALUE','eight of thirteen stemmer ikke med npm-målingen');

     }
    }
    const content=b.cells.length?b.cells.join(' '):b.text;
    // Table rows may share the table's explicitly visible measurement note.
    // Prose cannot borrow an unrelated neighbouring paragraph's date.
    const tableDates=b.tag==='tr'?s.blocks.filter(x=>x.tag==='p'&&/measur|fetch|figures|downloads/i.test(x.text)).flatMap(x=>x.text.match(datePattern)||[]):[];
    const visible=[...(b.text.match(datePattern)||[]),...(s.heading.match(datePattern)||[]),...tableDates];
    const quantitative=values(withoutDateExempt(content)).length>0 || /\b(?:six-digit|eight of its thirteen|nine million|hundred times|up to \w+)\b/i.test(content);
    if(quantitative&&!visible.length)fail('CLAIM_DATE','Tal/version/dato kræver synlig dato i blok, tabel eller afsnitsoverskrift');
    if(!quantitative&&!visible.length&&!verified.length)fail('CLAIM_DATE','Funktion uden sidens Last verified');
   }
   // Keep the pre-existing fixed URL/date checks as additional guards, but do
   // not treat a URL or date from this list as evidence for a sentence.
   const ids=[...new Set([...(entry?.claims||[]).map(c=>c.product),...productsIn(b.text),...subjects(p,s,b),'Agent360'])];
   const localDates=[...(b.text.match(datePattern)||[]),...(s.heading.match(datePattern)||[])].map(isoDate);
   if(entry?.kind==='claims'||!entry){
    for(const date of localDates){
     if(!ids.some(id=>registry.products[id]?.dates.includes(date)) && !['2026-12-26','2025-04-11'].includes(date))fail('DATE_PRODUCT',`dato ${date} ikke i fast produktliste (${ids.join(', ')})`);
    }
    for(const [id,releases] of Object.entries(registry.releaseDates)){
     if(!ids.includes(id))continue;
     for(const [version,expectedDate] of Object.entries(releases)){
      const escaped=version.replaceAll('.', '\\.');
      const tail=b.text.match(new RegExp(`v?${escaped}[^0-9]*(.*)`))?.[1];
      // The day a README was read is not the day the version was published.
      const releaseDate=tail?.replace(new RegExp(`(?:read|checked|measured|counted) (?:${datePattern.source})`,'g'),'').match(datePattern)?.[0];
      if(releaseDate&&isoDate(releaseDate)!==expectedDate)fail('DATE_PRODUCT',`${id} ${version}: ${isoDate(releaseDate)} != ${expectedDate}`);
     }
    }
    for(const url of urlsIn(b).filter(external))if(!approved(url,ids))fail('SOURCE_URL',`kilde-URL ikke i fast produktliste: ${url}`);
   }
   results.push(result);
  }
 }
 return results;
}
