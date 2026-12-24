import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { identifyPhoto, arbitratePhotoSpelling, type PhotoAttempt } from '@/lib/photo-identity';
import { findCatalogCandidateResult } from '@/lib/catalog-candidates';
import { BENCHMARK_WEB_KIND, checkAiBudget, logAiCall } from '@/lib/ai-ledger';
import { verifyBenchmarkToken } from '@/lib/benchmark-token';
import { parseAllowedLink } from '@/lib/source-policy';
import { searchWebFallback } from '@/lib/web-fallback';
import { extractRequestedConcentrationHint, canonicalConcentration } from '@/lib/perfume-resolver';
export const runtime='nodejs'; export const dynamic='force-dynamic'; export const maxDuration=30;
const MAX_IMAGE_B64_CHARS=7_000_000;
function parseImage(body:any){const raw=typeof body?.imageBase64==='string'?body.imageBase64:'';if(!raw||raw.length>MAX_IMAGE_B64_CHARS)return null;let mime=typeof body?.mimeType==='string'?body.mimeType.toLowerCase():'image/jpeg';let data=raw;const m=raw.match(/^data:(image\/[a-z+.-]+);base64,/i);if(m){mime=m[1].toLowerCase();data=raw.slice(m[0].length);}if(!['image/jpeg','image/png','image/webp'].includes(mime))mime='image/jpeg';return data?{mime,data}:null;}
const clean=(v:unknown,max=120)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):'';
function response(input:any){return NextResponse.json({richiedeConferma:true,autoAdd:false,noteGenerateDallaFoto:false,...input});}

export async function POST(req:Request){
  const auth=await requireUser(req); if(auth.error)return auth.error;
  const userId=(auth as any).user?.id||'utente';
  let body:any; try{body=await req.json();}catch{return NextResponse.json({error:'Richiesta non valida.'},{status:400});}
  const mode=body?.mode==='photo'||body?.imageBase64?'photo':body?.mode==='url'||body?.url?'url':'manual';
  let scanId=typeof body?.scanId==='string'&&/^[0-9a-f-]{36}$/i.test(body.scanId)?body.scanId:crypto.randomUUID();
  const supabase=supabaseUserClient((auth as any).token);
  // Benchmark temporaneo: solo token server firmato, legato a utente+run.
  // Senza token valido resta il cap web di produzione; token presente ma
  // invalido = 403, mai bypass silenzioso.
  let benchmarkRun:{runId:string,budget:number}|null=null;
  if(body?.benchmarkToken!==undefined){
    const verified=verifyBenchmarkToken(body.benchmarkToken,userId);
    if(!verified.ok||body?.mode!=='manual') return NextResponse.json({error:'Token benchmark non valido.'},{status:403});
    benchmarkRun=verified; scanId=verified.runId;
  }
  let identita:any=null, source:any={type:mode}, attempts:PhotoAttempt[]=[], ledger='nessuna chiamata IA';

  if(mode==='manual'){
    const query=clean(body.queryName||body.query,160);
    const brand=clean(body.brand,80), nome=clean(body.nome,80)||query;
    if(nome.length<2) return NextResponse.json({error:'Scrivi maison e nome, o almeno il nome.'},{status:400});
    identita={brand_leggibile:brand||null,nome_leggibile:nome,concentrazione_leggibile:clean(body.concentration,60)||canonicalConcentration(extractRequestedConcentrationHint(nome))||null,formato_ml_leggibile:null,testo_letto:query||nome};
    source={type:'manual',label:'Ricerca a mano, zero IA'};
  } else if(mode==='url'){
    const link=parseAllowedLink(clean(body.url,2048));
    if(!link.ok) return NextResponse.json({error:link.reason,source:link},{status:422});
    identita={brand_leggibile:link.brand,nome_leggibile:link.nome,concentrazione_leggibile:link.concentrazione,formato_ml_leggibile:null,testo_letto:link.nome||''};
    source={type:'url',sourceType:link.sourceType,host:link.host,label:link.reason,url:clean(body.url,2048)};
  } else {
    const image=parseImage(body);
    if(!image) return NextResponse.json({error:'Foto mancante o troppo grande.'},{status:400});
    let budgetReason='';
    const result=await identifyPhoto(image,{deadlineMs:14000,perCallMs:7000,beforeCall:async()=>{
      const b=await checkAiBudget(supabase,userId,scanId); ledger=b.ledger; budgetReason=b.reason||''; return b.ok;
    }});
    attempts=result.attempts; identita=result.identity;
    if(!identita&&budgetReason&&attempts.length===0) return NextResponse.json({error:budgetReason,scanId,ledger},{status:429});
    source={type:'photo',label:result.hedgeUsed?'Foto, ripiego tecnico dichiarato':'Foto, lettura etichetta'};
    if(identita?.nome_leggibile){
      let found=await findCatalogCandidateResult(supabase,identita.brand_leggibile||'',identita.nome_leggibile,identita.concentrazione_leggibile);
      // Arbitro solo plausibile con almeno due grafie precise da distinguere.
      if(found.stato==='plausibile'&&found.candidati.length>=2&&attempts.length<2){
        const hypotheses=Array.from(new Set(found.candidati.map(c=>c.nome)));
        if(hypotheses.length>=2){
          const b=await checkAiBudget(supabase,userId,scanId); ledger=b.ledger;
          if(b.ok){
            const arb=await arbitratePhotoSpelling(image,hypotheses,7000);
            attempts.push(arb.attempt);
            if(arb.choice){
              identita={...identita,nome_leggibile:arb.choice};
              found=await findCatalogCandidateResult(supabase,identita.brand_leggibile||'',arb.choice,identita.concentrazione_leggibile);
            }
          }
        }
      }
      for(const a of attempts) await logAiCall(supabase,{userId,scanId,kind:'identity-photo',role:a.role,reason:a.reason,provider:a.provider,model:a.model,ms:a.ms,ok:a.ok,error:a.error||null,inputTokens:a.inputTokens,outputTokens:a.outputTokens,stateAfter:found.stato});
      return response({scanId,mode,identita,candidati:found.candidati,stato:found.stato,motivoStato:found.motivoStato,source,tentativi:attempts,chiamateIa:attempts.length,ledger});
    }
    for(const a of attempts) await logAiCall(supabase,{userId,scanId,kind:'identity-photo',role:a.role,reason:a.reason,provider:a.provider,model:a.model,ms:a.ms,ok:a.ok,error:a.error||null,inputTokens:a.inputTokens,outputTokens:a.outputTokens,stateAfter:'nessuno'});
    return response({scanId,mode,identita,candidati:[],stato:'nessuno',motivoStato:identita?'Nome non letto: riprova o cerca a mano.':'Etichetta non letta: riprova o cerca a mano.',source,tentativi:attempts,chiamateIa:attempts.length,ledger});
  }
  const found=await findCatalogCandidateResult(supabase,identita.brand_leggibile||'',identita.nome_leggibile||'',identita.concentrazione_leggibile);
  // Fallback fuori catalogo (solo ricerca a mano): se il DB non trova un
  // candidato solido, cerca su casa/rivenditori ammessi e, come riferimento
  // personale dichiarato, Fragrantica/Parfumo. Chiamata web a consumo:
  // tetti ai_calls prima, registro dopo, dichiarata nella risposta.
  // La ricerca DB resta zero IA; il fallback non lo è e non finge di esserlo.
  const topScore=found.candidati[0]?.score||0;
  // Solo nome esatto in catalogo: ipotesi fuori DB sempre dichiarata,
  // anche con uno o due omonimi (Angel Dust: Fugazzi fuori DB non deve
  // sparire perché Arcana è già in catalogo).
  const soloNomeOmonimi=!identita.brand_leggibile&&found.candidati
    .some((c:any)=>c.nome.toLowerCase()===String(identita.nome_leggibile||'').toLowerCase());
  if(mode==='manual'&&(found.stato==='nessuno'||topScore<70||soloNomeOmonimi)){
    const query=[identita.brand_leggibile,identita.nome_leggibile].filter(Boolean).join(' ').trim();
    const budget=await checkAiBudget(supabase,userId,scanId,benchmarkRun?{scope:'benchmark',maxScanCalls:benchmarkRun.budget}:{scope:'web'});
    ledger=budget.ledger;
    if(budget.ok){
      const t0=Date.now();
      const web=await searchWebFallback(query,identita.brand_leggibile||query.split(' ')[0]||'');
      await logAiCall(supabase,{userId,scanId,kind:benchmarkRun?BENCHMARK_WEB_KIND:'identity-web-fallback',role:'altro',reason:benchmarkRun?'benchmark temporaneo budget separato':'fallback fuori catalogo ricerca a mano',provider:'tavily',model:'search',ms:Date.now()-t0,ok:web.chiamateWeb>0,stateAfter:web.candidati.length?'plausibile':found.stato});
      if(web.candidati.length){
        const chiave=(c:any)=>`${String(c.brand).toLowerCase()}::${String(c.nome).toLowerCase()}::${String(c.concentrazione||'').toLowerCase()}`;
        const viste=new Set(found.candidati.map(chiave));
        const webNuovi=web.candidati.filter((c:any)=>!viste.has(chiave(c)));
        const candidati=[...found.candidati,...webNuovi].sort((a:any,b:any)=>b.score-a.score).slice(0,6);
        // L'ipotesi fuori DB esatta non viene tagliata dagli omonimi catalogo.
        const fuoriEsatto=webNuovi.find((c:any)=>c.nome.toLowerCase()===String(identita.nome_leggibile||'').toLowerCase());
        if(fuoriEsatto&&!candidati.includes(fuoriEsatto)) candidati[candidati.length-1]=fuoriEsatto;
        return response({scanId,mode,identita,candidati,stato:'plausibile',motivoStato:web.motivo,source:{type:'manual',label:'DB zero IA + fallback web dichiarato'},tentativi:[],chiamateIa:0,chiamateWeb:web.chiamateWeb,ledger});
      }
      const nonVerificabile=web.chiamateWeb===0&&found.candidati.length===0;
      return response({scanId,mode,identita,candidati:found.candidati,stato:nonVerificabile?'sconosciuto':found.stato,motivoStato:nonVerificabile?'Non verificabile ora: ricerca fuori catalogo non disponibile. Non vuol dire assente, riprova piu tardi.':`${found.motivoStato} ${web.motivo}`,source:{type:'manual',label:'DB zero IA + fallback web dichiarato'},tentativi:[],chiamateIa:0,chiamateWeb:web.chiamateWeb,ledger});
    }
    return response({scanId,mode,identita,candidati:found.candidati,stato:found.candidati.length?found.stato:'sconosciuto',motivoStato:found.candidati.length?`${found.motivoStato} Ricerca fuori catalogo rimandata: limite giornaliero raggiunto.`:'Non verificabile ora: limite giornaliero di ricerca fuori catalogo raggiunto. Non vuol dire assente, riprova domani.',source,tentativi:[],chiamateIa:0,chiamateWeb:0,ledger});
  }
  return response({scanId,mode,identita,candidati:found.candidati,stato:found.stato,motivoStato:found.motivoStato,source,tentativi:[],chiamateIa:0,chiamateWeb:0,ledger});
}
