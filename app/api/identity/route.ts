import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { identifyPhoto, arbitratePhotoSpelling, type PhotoAttempt } from '@/lib/photo-identity';
import { findCatalogCandidateResult } from '@/lib/catalog-candidates';
import { checkAiBudget, logAiCall } from '@/lib/ai-ledger';
import { parseAllowedLink } from '@/lib/source-policy';
import { searchWebFallback } from '@/lib/web-fallback';
import { extractRequestedConcentrationHint, canonicalConcentration, foldPerfumeText, concentrationBucket } from '@/lib/perfume-resolver';
import { classifyReferenceLink, parseReferencePage } from '@/lib/reference-link.mjs';
import { fetchDeclaredPage } from '@/lib/import-fetch';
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
  let identita:any=null, source:any={type:mode}, attempts:PhotoAttempt[]=[], ledger='nessuna chiamata IA';

  if(mode==='manual'){
    const query=clean(body.queryName||body.query,160);
    const brand=clean(body.brand,80), nome=clean(body.nome,80)||query;
    if(nome.length<2) return NextResponse.json({error:'Scrivi maison e nome, o almeno il nome.'},{status:400});
    identita={brand_leggibile:brand||null,nome_leggibile:nome,concentrazione_leggibile:clean(body.concentration,60)||canonicalConcentration(extractRequestedConcentrationHint(nome))||null,formato_ml_leggibile:null,testo_letto:query||nome};
    source={type:'manual',label:'Ricerca a mano, zero IA'};
  } else if(mode==='url'){
    const rawUrl=clean(body.url,2048);
    const reference=classifyReferenceLink(rawUrl);
    if(reference.ok&&reference.domain){
      let preview=parseReferencePage(reference,'');
      let pageOk=false;
      try{const page=await fetchDeclaredPage(reference.url!,reference.domain,4500);pageOk=page.ok;preview=parseReferencePage(reference,page.ok?page.text:'');}catch{}
      if(!preview.brand||!preview.nome) return NextResponse.json({error:'Scheda non leggibile dal link: controlla che sia la pagina del profumo.',source:reference},{status:422});
      const candidate={id:`web-riferimento-${foldPerfumeText(preview.brand).replace(/\s/g,'-')}-${foldPerfumeText(preview.nome).replace(/\s/g,'-')}`,source:'web',sourceType:'riferimento-personale',url:reference.url,host:reference.host,brand:preview.brand,nome:preview.nome,concentrazione:preview.concentrazione,anno:preview.anno,score:95,motivo:`dal link ${reference.source}, uso personale dichiarato`,differenze:[...preview.differenze,...(pageOk?[]:['pagina non letta entro timeout: anteprima da link'])],note_testa:preview.note_testa,note_cuore:preview.note_cuore,note_fondo:preview.note_fondo,note:preview.note,note_originali:preview.note_originali,noteStato:preview.noteStato,noteFonte:{host:reference.host,tipo:'riferimento-personale'},foto:preview.foto,brandDalCatalogo:false,conflittoConcentrazione:false};
      return response({scanId,mode,identita:{brand_leggibile:preview.brand,nome_leggibile:preview.nome,concentrazione_leggibile:preview.concentrazione,formato_ml_leggibile:null,testo_letto:preview.nome},candidati:[candidate],stato:'plausibile',motivoStato:`Anteprima da ${reference.source}: conferma tua, bozza da verificare.`,source:{type:'url',sourceType:'riferimento-personale',host:reference.host,label:`${reference.source} · uso personale dichiarato`,url:reference.url},tentativi:[],chiamateIa:0,chiamateWeb:0,ledger});
    }
    const link=parseAllowedLink(rawUrl);
    if(!link.ok) return NextResponse.json({error:link.reason,source:link},{status:422});
    identita={brand_leggibile:link.brand,nome_leggibile:link.nome,concentrazione_leggibile:link.concentrazione,formato_ml_leggibile:null,testo_letto:link.nome||''};
    source={type:'url',sourceType:link.sourceType,host:link.host,label:link.reason,url:rawUrl};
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
  // Ricerca manuale in parallelo, una sola anteprima: catalogo e web
  // (casa/rivenditori + Fragrantica/Parfumo note/foto) partono insieme.
  // Timeout web dichiarato: se scade resta catalogo, nessun secondo step.
  if(mode==='manual'&&body?.phase==='catalog'){
    const found=await findCatalogCandidateResult(supabase,identita.brand_leggibile||'',identita.nome_leggibile||'',identita.concentrazione_leggibile);
    return response({scanId,mode,phase:'catalog',arricchimentoAutomatico:true,identita,candidati:found.candidati,stato:found.stato,motivoStato:found.motivoStato,source:{type:'manual',label:'Catalogo subito; note/foto in arrivo automatico'},tentativi:[],chiamateIa:0,chiamateWeb:0,ledger});
  }
  if(mode==='manual'){
    const query=[identita.brand_leggibile,identita.nome_leggibile].filter(Boolean).join(' ').trim();
    const catalogPromise=findCatalogCandidateResult(supabase,identita.brand_leggibile||'',identita.nome_leggibile||'',identita.concentrazione_leggibile);
    const webPromise=(async()=>{
      const budget=await checkAiBudget(supabase,userId,scanId,{scope:'web'});
      ledger=budget.ledger;
      if(!budget.ok) return {candidati:[],chiamateWeb:0,motivo:'limite giornaliero ricerca web raggiunto',bloccato:true};
      const t0=Date.now();
      const web=await Promise.race([
        searchWebFallback(query,identita.brand_leggibile||query.split(' ')[0]||'',4500),
        new Promise<any>((resolve)=>setTimeout(()=>resolve({candidati:[],chiamateWeb:1,motivo:'ricerca web oltre timeout',timeout:true}),8000)),
      ]);
      await logAiCall(supabase,{userId,scanId,kind:'identity-web-fallback',role:'altro',reason:'ricerca manuale parallela note/foto',provider:'tavily',model:'search',ms:Date.now()-t0,ok:web.chiamateWeb>0,stateAfter:web.candidati.length?'plausibile':'nessuno'});
      return web;
    })();
    const [found,web]=await Promise.all([catalogPromise,webPromise]);
    const sameIdentity=(a:any,b:any)=>foldPerfumeText(a.brand)===foldPerfumeText(b.brand)
      &&foldPerfumeText(a.nome)===foldPerfumeText(b.nome)
      &&(!concentrationBucket(a.concentrazione||'')||!concentrationBucket(b.concentrazione||'')
        ||concentrationBucket(a.concentrazione||'')===concentrationBucket(b.concentrazione||''));
    const candidati:any[]=found.candidati.map((c:any)=>{
      const match=web.candidati.find((w:any)=>sameIdentity(c,w)&&(w.noteStato==='verificate'||w.foto))
        ||web.candidati.find((w:any)=>sameIdentity(c,w));
      if(!match) return c;
      return {...c,concentrazione:c.concentrazione||match.concentrazione,anno:c.anno||match.anno,
        note_testa:match.note_testa,note_cuore:match.note_cuore,note_fondo:match.note_fondo,note:match.note,
        note_originali:match.note_originali,noteStato:match.noteStato,noteFonte:match.noteFonte,
        foto:match.foto||null,url:match.url,host:match.host,sourceType:match.sourceType,
        differenze:[...(c.differenze||[]),...(match.differenze||[])]};
    });
    for(const w of web.candidati){
      if(!candidati.some((c:any)=>sameIdentity(c,w))) candidati.push(w);
    }
    candidati.sort((a:any,b:any)=>b.score-a.score);
    const top=candidati.slice(0,6);
    const fuoriEsatto=web.candidati.find((c:any)=>c.nome.toLowerCase()===String(identita.nome_leggibile||'').toLowerCase());
    if(fuoriEsatto&&!top.some((c:any)=>sameIdentity(c,fuoriEsatto))&&top.length) top[top.length-1]=fuoriEsatto;
    const stato=top.length?(found.stato==='forte'&&top[0].source!=='web'?'forte':'plausibile'):(web.bloccato||web.timeout||web.chiamateWeb===0?'sconosciuto':'nessuno');
    const motivo=top.length
      ? 'Catalogo e web in parallelo: note/foto con provenienza, conferma tua.'
      : stato==='sconosciuto'?'Non verificabile ora: ricerca web non disponibile o oltre timeout. Non vuol dire assente.':found.motivoStato;
    return response({scanId,mode,identita,candidati:top,stato,motivoStato:motivo,source:{type:'manual',label:'Catalogo + web paralleli, Fragrantica/Parfumo uso personale'},tentativi:[],chiamateIa:0,chiamateWeb:web.chiamateWeb,ledger});
  }
  const found=await findCatalogCandidateResult(supabase,identita.brand_leggibile||'',identita.nome_leggibile||'',identita.concentrazione_leggibile);
  return response({scanId,mode,identita,candidati:found.candidati,stato:found.stato,motivoStato:found.motivoStato,source,tentativi:[],chiamateIa:0,chiamateWeb:0,ledger});
}
