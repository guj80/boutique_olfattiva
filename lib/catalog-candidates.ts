// Candidati deterministici, nessuna IA. Soglia e stato sono parte del
// contratto: sotto soglia il candidato non viene mostrato.
import { foldPerfumeText, extractSearchTokens, concentrationBucket } from '@/lib/perfume-resolver';

export type CandidateState = 'forte' | 'plausibile' | 'nessuno';
export interface CatalogCandidate {
  id: string; source: 'ultranicchia' | 'catalogo' | 'collezione';
  brand: string; nome: string; concentrazione: string | null; anno: number | null;
  score: number; motivo: string; differenze: string[]; brandDalCatalogo: boolean;
  conflittoConcentrazione: boolean;
}
export interface CandidateResult { candidati: CatalogCandidate[]; stato: CandidateState; motivoStato: string; }
export interface CandidateRow { id: unknown; brand: unknown; nome: unknown; concentrazione?: unknown; anno?: unknown; source: CatalogCandidate['source']; }
export const CANDIDATE_THRESHOLD = 55;

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i === 0 ? j : j === 0 ? i : 0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    dp[i][j] = Math.min(dp[i-1][j]+1, dp[i][j-1]+1, dp[i-1][j-1]+(a[i-1]===b[j-1]?0:1));
  return 1 - dp[a.length][b.length] / Math.max(a.length, b.length);
}
function diffLabel(read: string, candidate: string): string {
  const a = foldPerfumeText(read).replace(/\s/g,''), b = foldPerfumeText(candidate).replace(/\s/g,'');
  let i=0; while(i<Math.min(a.length,b.length)&&a[i]===b[i]) i++;
  return `grafia diversa dal carattere ${i+1}: letto “${read}”, catalogo “${candidate}”`;
}
const clean=(v:unknown)=>typeof v==='string'?v.trim():'';

export function evaluateCatalogCandidates(rows: CandidateRow[], brandIn: string, nomeIn: string, concentrazione?: string|null): CandidateResult {
  const brand=brandIn.trim(), nome=nomeIn.trim();
  const fBrand=foldPerfumeText(brand), fNome=foldPerfumeText(nome);
  const compactNome=fNome.replace(/\s/g,'');
  const reqBucket=concentrationBucket(concentrazione||'');
  if (!fNome) return {candidati:[],stato:'nessuno',motivoStato:brand?'Solo maison: sfoglia la maison a mano, nessun candidato automatico.':'Nessun nome leggibile.'};
  const byKey=new Map<string,CatalogCandidate>();
  for(const row of rows){
    const b=clean(row.brand), n=clean(row.nome); if(!b||!n) continue;
    const fb=foldPerfumeText(b), fn=foldPerfumeText(n), conc=clean(row.concentrazione)||null;
    const bucket=concentrationBucket(conc||'');
    const exactName=fn===fNome, exactFull=`${fb} ${fn}`===fNome, exactBrand=Boolean(fBrand&&fb===fBrand);
    const sim=similarity(fn,fNome);
    const prefix=compactNome.length>=6 && fn.replace(/\s/g,'').startsWith(compactNome);
    const nameTokens=extractSearchTokens(nome), candTokens=new Set(extractSearchTokens(n));
    const queryTokens=extractSearchTokens(`${brand} ${nome}`);
    const fullTokens=new Set(extractSearchTokens(`${b} ${n}`));
    const tokenHits=nameTokens.filter(t=>candTokens.has(t)).length;
    let score=0; const motivi:string[]=[]; const differenze:string[]=[];
    if(exactFull){score+=90;motivi.push('maison e nome identici');}
    else if(exactName){score+=60;motivi.push('nome identico');}
    else if(sim>=0.72){score+=Math.round(sim*50);motivi.push(`nome simile (${Math.round(sim*100)}%)`);differenze.push(diffLabel(nome,n));}
    else if(prefix){score+=58;motivi.push('prefisso lungo del nome');differenze.push(diffLabel(nome,n));}
    else if(queryTokens.length>1&&queryTokens.every(t=>fullTokens.has(t))){score+=fBrand?58:85;motivi.push('maison e parole del nome presenti nel catalogo');}
    else if(fullTokens.size>1&&Array.from(fullTokens).every(t=>queryTokens.includes(t))){score+=fBrand?58:85;motivi.push('nome catalogo contenuto nella ricerca');}
    else if(tokenHits>0 && tokenHits===nameTokens.length){score+=55;motivi.push('tutte le parole del nome presenti');}
    else continue;
    if(fBrand){
      if(exactBrand){score+=30;motivi.push('maison identica');}
      else {score-=40;differenze.push(`maison diversa: letto “${brand}”, catalogo “${b}”`);}
    } else motivi.push('maison dal catalogo, non letta');
    let conflitto=false;
    if(reqBucket&&bucket){
      if(reqBucket===bucket){score+=5;motivi.push('concentrazione concorde');}
      else {score-=5;conflitto=true;differenze.push(`concentrazione diversa: letto “${concentrazione}”, catalogo “${conc}”`);}
    }
    if(score<CANDIDATE_THRESHOLD) continue;
    const c:CatalogCandidate={id:`${row.source}-${String(row.id)}`,source:row.source,brand:b,nome:n,concentrazione:conc,anno:typeof row.anno==='number'?row.anno:null,score,motivo:motivi.join('; '),differenze,brandDalCatalogo:!fBrand,conflittoConcentrazione:conflitto};
    const key=`${fb}::${fn}::${bucket}`;
    const old=byKey.get(key);
    const rank=(x:CatalogCandidate)=>x.score+(x.source==='collezione'?2:x.source==='ultranicchia'?1:0);
    if(!old||rank(c)>rank(old)) byKey.set(key,c);
  }
  const candidati=Array.from(byKey.values()).sort((a,b)=>b.score-a.score||a.brand.localeCompare(b.brand)).slice(0,3);
  if(!candidati.length) return {candidati,stato:'nessuno',motivoStato:'Nessun candidato sopra soglia: scheda manuale o nuova ricerca.'};
  const top=candidati[0], second=candidati[1];
  const exactTop=foldPerfumeText(top.nome)===fNome||`${foldPerfumeText(top.brand)} ${foldPerfumeText(top.nome)}`===fNome;
  const brandOk=!fBrand||foldPerfumeText(top.brand)===fBrand;
  const forte=exactTop&&brandOk&&!top.conflittoConcentrazione&&(!second||(top.score-second.score>=15&&second.score<75));
  return {candidati,stato:forte?'forte':'plausibile',motivoStato:forte?'Corrispondenza forte, conferma comunque tua.':'Più ipotesi o differenza da verificare: scegli tu.'};
}

function withTimeout<T>(p:Promise<T>,ms:number):Promise<T>{return new Promise((resolve,reject)=>{const t=setTimeout(()=>reject(new Error('timeout')),ms);p.then(v=>{clearTimeout(t);resolve(v)},e=>{clearTimeout(t);reject(e)})});}
const safePrefix=(s:string)=>extractSearchTokens(s).sort((a,b)=>b.length-a.length)[0]?.slice(0,5)||'';

export async function findCatalogCandidateResult(supabase:any,brand:string,nome:string,concentrazione?:string|null):Promise<CandidateResult>{
  if(!supabase||!nome.trim()) return evaluateCatalogCandidates([],brand,nome,concentrazione);
  const prefixes=Array.from(new Set(extractSearchTokens(`${brand} ${nome}`))).map(t=>t.slice(0,5));
  const filter=(bf:string,nf:string)=>prefixes.flatMap(p=>[`${bf}.ilike.%${p}%`,`${nf}.ilike.%${p}%`]).join(',');
  const query=(table:string,select:string,bf:string,nf:string,limit:number)=>withTimeout(Promise.resolve(supabase.from(table).select(select).or(filter(bf,nf)).order(nf,{ascending:true}).limit(limit)),3500).catch(()=>({data:[]}));
  const [ultra,cat,coll]=await Promise.all([
    query('ultranicchia_import','id, brand, nome, concentrazione','brand','nome',200),
    query('perfumes','id, brand, name, concentration, release_year','brand','name',250),
    query('profumi','id, brand, nome, concentrazione','brand','nome',60),
  ]);
  const rows:CandidateRow[]=[
    ...(ultra.data||[]).map((r:any)=>({id:r.id,brand:r.brand,nome:r.nome,concentrazione:r.concentrazione,source:'ultranicchia' as const})),
    ...(coll.data||[]).map((r:any)=>({id:r.id,brand:r.brand,nome:r.nome,concentrazione:r.concentrazione,source:'collezione' as const})),
    ...(cat.data||[]).map((r:any)=>({id:r.id,brand:r.brand,nome:r.name,concentrazione:r.concentration,anno:r.release_year,source:'catalogo' as const})),
  ];
  return evaluateCatalogCandidates(rows,brand,nome,concentrazione);
}
export async function findCatalogCandidates(supabase:any,brand:string,nome:string,concentrazione?:string|null){
  return (await findCatalogCandidateResult(supabase,brand,nome,concentrazione)).candidati;
}
