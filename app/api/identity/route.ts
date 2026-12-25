import { NextResponse } from 'next/server';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { identifyPhoto, arbitratePhotoSpelling, type PhotoAttempt } from '@/lib/photo-identity';
import { findCatalogCandidateResult } from '@/lib/catalog-candidates';
import { checkAiBudget, logAiCall } from '@/lib/ai-ledger';
import { parseAllowedLink } from '@/lib/source-policy';
import { searchWebFallback, enrichWebCandidates } from '@/lib/web-fallback';
import { extractRequestedConcentrationHint, canonicalConcentration, foldPerfumeText } from '@/lib/perfume-resolver';
import { classifyReferenceLink, parseReferencePage } from '@/lib/reference-link.mjs';
import { fetchDeclaredPage } from '@/lib/import-fetch';
import { mergeCatalogWebCandidates, samePerfumeIdentity } from '@/lib/scanner-contract.mjs';
export const runtime='nodejs'; export const dynamic='force-dynamic'; export const maxDuration=30;
const MAX_IMAGE_B64_CHARS=7_000_000;
function parseImage(body:any){const raw=typeof body?.imageBase64==='string'?body.imageBase64:'';if(!raw||raw.length>MAX_IMAGE_B64_CHARS)return null;let mime=typeof body?.mimeType==='string'?body.mimeType.toLowerCase():'image/jpeg';let data=raw;const m=raw.match(/^data:(image\/[a-z+.-]+);base64,/i);if(m){mime=m[1].toLowerCase();data=raw.slice(m[0].length);}if(!['image/jpeg','image/png','image/webp'].includes(mime))mime='image/jpeg';return data?{mime,data}:null;}
const clean=(v:unknown,max=120)=>typeof v==='string'?v.replace(/\s+/g,' ').trim().slice(0,max):'';
function response(input:any){return NextResponse.json({richiedeConferma:true,autoAdd:false,noteGenerateDallaFoto:false,...input});}

/**
 * Contratto unico scanner: qualunque ingresso (nome, foto, link
 * casa/rivenditore) con identità leggibile passa da catalogo + web in
 * parallelo e produce candidati con note IT/originale/provenienza oppure
 * mancanti dichiarati (scheda.mancanti). Prima foto e link si fermavano
 * al solo catalogo: fuori catalogo o riga senza note = giro a vuoto.
 * `extraWeb` è il candidato della pagina incollata: viene letto
 * (note dalla pagina) e conservato con URL/tipo, mai perso nel merge.
 * Timeout/budget web dichiarati: sconosciuto distinto da assente.
 */
async function enrichIdentity(opts:{
  supabase:any; userId:string; scanId:string; identita:any;
  extraWeb?:any[]; foundOverride?:any; motivoWeb:string;
}){
  const {supabase,userId,scanId,identita}=opts;
  const query=[identita.brand_leggibile,identita.nome_leggibile].filter(Boolean).join(' ').trim();
  let ledger='nessuna chiamata IA';
  const catalogPromise=opts.foundOverride
    ? Promise.resolve(opts.foundOverride)
    : findCatalogCandidateResult(supabase,identita.brand_leggibile||'',identita.nome_leggibile||'',identita.concentrazione_leggibile);
  const webPromise=(async()=>{
    const budget=await checkAiBudget(supabase,userId,scanId,{scope:'web',maxScanCalls:1,kind:'identity-web-fallback',provider:'tavily'});
    ledger=budget.ledger;
    if(!budget.ok) return {candidati:[],chiamateWeb:0,motivo:'Non verificabile ora.',bloccato:true};
    const t0=Date.now();
    const web=await Promise.race([
      searchWebFallback(query,identita.brand_leggibile||query.split(' ')[0]||'',4500),
      new Promise<any>((resolve)=>setTimeout(()=>resolve({candidati:[],chiamateWeb:1,motivo:'Non verificabile ora.',timeout:true}),8000)),
    ]);
    await logAiCall(supabase,{userId,scanId,kind:'identity-web-fallback',role:'altro',reason:opts.motivoWeb,provider:'tavily',model:'search',ms:Date.now()-t0,ok:web.chiamateWeb>0,stateAfter:web.candidati.length?'plausibile':'nessuno',reservationId:budget.reservationId||null});
    return web;
  })();
  const extraPromise=(opts.extraWeb?.length
    ? enrichWebCandidates(opts.extraWeb as any,3500).catch(()=>opts.extraWeb)
    : Promise.resolve([] as any[]));
  const [found,web,extra]=await Promise.all([catalogPromise,webPromise,extraPromise]);
  // Rivenditore: slug senza maison. Se il catalogo risolve brand+nome
  // dentro lo slug, il candidato link adotta quell'identità e l'URL si
  // aggancia alla riga catalogo invece di restare candidato senza brand.
  const extraFixed=(extra||[]).map((c:any)=>{
    if(c.brand) return c;
    const slug=foldPerfumeText(c.nome||'');
    const hit=found.candidati.find((k:any)=>slug.includes(foldPerfumeText(k.brand))&&slug.includes(foldPerfumeText(k.nome)));
    return hit?{...c,brand:hit.brand,nome:hit.nome,concentrazione:c.concentrazione||hit.concentrazione}:c;
  }).filter((c:any)=>c.brand&&c.nome);
  const webAll=[...extraFixed,...web.candidati];
  const candidati=mergeCatalogWebCandidates(found.candidati,webAll);
  const top=candidati.slice(0,6);
  const fuoriEsatto=webAll.find((c:any)=>foldPerfumeText(c.nome)===foldPerfumeText(identita.nome_leggibile||'')
    &&(!identita.brand_leggibile||foldPerfumeText(c.brand)===foldPerfumeText(identita.brand_leggibile)));
  if(fuoriEsatto&&!top.some((c:any)=>samePerfumeIdentity(c,fuoriEsatto))&&top.length){
    const annotated=mergeCatalogWebCandidates([],[fuoriEsatto])[0];
    if(annotated) top[top.length-1]=annotated;
  }
  const stato=top.length?(found.stato==='forte'&&top[0].source!=='web'?'forte':'plausibile')
    :(web.bloccato||web.timeout||web.chiamateWeb===0?'sconosciuto':'nessuno');
  const motivoStato=top.length?'Scegli la creazione.'
    :stato==='sconosciuto'?'Non verificabile ora.':found.motivoStato;
  return {candidati:top,stato,motivoStato,chiamateWeb:web.chiamateWeb,ledger};
}

export async function POST(req:Request){
  const auth=await requireUser(req); if(auth.error)return auth.error;
  const userId=(auth as any).user.id;
  let body:any; try{body=await req.json();}catch{return NextResponse.json({error:'Richiesta non valida.'},{status:400});}
  const mode=body?.mode==='photo'||body?.imageBase64?'photo':body?.mode==='url'||body?.url?'url':'manual';
  let scanId=typeof body?.scanId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.scanId)?body.scanId:crypto.randomUUID();
  const supabase=supabaseUserClient((auth as any).token);
  let identita:any=null, source:any={type:mode}, attempts:PhotoAttempt[]=[], ledger='nessuna chiamata IA';

  if(mode==='manual'){
    const query=clean(body.queryName||body.query,160);
    const brand=clean(body.brand,80), nome=clean(body.nome,80)||query;
    if(nome.length<2) return NextResponse.json({error:'Scrivi maison e nome, o almeno il nome.'},{status:400});
    identita={brand_leggibile:brand||null,nome_leggibile:nome,concentrazione_leggibile:clean(body.concentration,60)||canonicalConcentration(extractRequestedConcentrationHint(nome))||null,formato_ml_leggibile:null,testo_letto:query||nome};
    source={type:'manual',label:'Maison e nome'};
  } else if(mode==='url'){
    const rawUrl=clean(body.url,2048);
    const reference=classifyReferenceLink(rawUrl);
    if(reference.ok&&reference.domain){
      let preview=parseReferencePage(reference,'');
      let pageOk=false;
      try{const page=await fetchDeclaredPage(reference.url!,reference.domain,4500);pageOk=page.ok;preview=parseReferencePage(reference,page.ok?page.text:'');}catch{}
      if(!preview.brand||!preview.nome) return NextResponse.json({error:'Scheda non leggibile dal link: controlla che sia la pagina del profumo.',source:reference},{status:422});
      const candidate={id:`web-riferimento-${foldPerfumeText(preview.brand).replace(/\s/g,'-')}-${foldPerfumeText(preview.nome).replace(/\s/g,'-')}`,source:'web',sourceType:'riferimento-personale',url:reference.url,host:reference.host,brand:preview.brand,nome:preview.nome,concentrazione:preview.concentrazione,anno:preview.anno,score:95,motivo:`dal link ${reference.source}, uso personale dichiarato`,differenze:[...preview.differenze,...(pageOk?[]:['pagina non letta entro timeout: anteprima da link'])],note_testa:preview.note_testa,note_cuore:preview.note_cuore,note_fondo:preview.note_fondo,note:preview.note,note_originali:preview.note_originali,noteStato:preview.noteStato,noteFonte:{host:reference.host,tipo:'riferimento-personale'},foto:preview.foto,brandDalCatalogo:false,conflittoConcentrazione:false};
      // Stesso contratto: checklist/mancanti/provenienza anche da link
      // riferimento; anteprima da slug senza note resta dichiarata tale.
      const candidati=mergeCatalogWebCandidates([],[candidate]);
      return response({scanId,mode,identita:{brand_leggibile:preview.brand,nome_leggibile:preview.nome,concentrazione_leggibile:preview.concentrazione,formato_ml_leggibile:null,testo_letto:preview.nome},candidati,stato:'plausibile',motivoStato:'Da confermare.',source:{type:'url',sourceType:'riferimento-personale',host:reference.host,label:reference.source,url:reference.url},tentativi:[],chiamateIa:0,chiamateWeb:0,ledger});
    }
    const link=parseAllowedLink(rawUrl);
    if(!link.ok) return NextResponse.json({error:link.reason,source:link},{status:422});
    identita={brand_leggibile:link.brand,nome_leggibile:link.nome,concentrazione_leggibile:link.concentrazione,formato_ml_leggibile:null,testo_letto:link.nome||''};
    source={type:'url',sourceType:link.sourceType,host:link.host,label:link.reason,url:rawUrl};
    // Link casa/rivenditore: la pagina incollata è una fonte, non solo
    // uno slug. Candidato web con URL/tipo conservati, note lette dalla
    // pagina in parallelo a catalogo+web; miss catalogo non lo azzera.
    const linkCandidate={
      id:`web-link-${link.host}-${foldPerfumeText(link.nome||'').replace(/\s/g,'-')}`,
      source:'web',sourceType:link.sourceType,url:rawUrl,host:link.host,
      brand:link.brand||'',nome:link.nome||'',concentrazione:link.concentrazione,
      anno:null,score:90,motivo:link.sourceType==='casa'?'Sito maison (link incollato)':'Rivenditore (link incollato)',
      differenze:[],brandDalCatalogo:false,conflittoConcentrazione:false,
      noteStato:'mancanti',noteFonte:{host:link.host,tipo:link.sourceType},
    };
    const enriched=await enrichIdentity({supabase,userId,scanId,identita,extraWeb:[linkCandidate],motivoWeb:'link casa/rivenditore: catalogo + web paralleli'});
    return response({scanId,mode,identita,candidati:enriched.candidati,stato:enriched.stato,motivoStato:enriched.motivoStato,source,tentativi:[],chiamateIa:0,chiamateWeb:enriched.chiamateWeb,ledger:enriched.ledger});
  } else {
    const image=parseImage(body);
    if(!image) return NextResponse.json({error:'Foto mancante o troppo grande.'},{status:400});
    let budgetReason=''; const reservationIds:string[]=[];
    const result=await identifyPhoto(image,{deadlineMs:14000,perCallMs:7000,beforeCall:async()=>{
      const b=await checkAiBudget(supabase,userId,scanId,{scope:'ai',maxScanCalls:2,kind:'identity-photo'}); ledger=b.ledger; budgetReason=b.reason||''; if(b.ok&&b.reservationId)reservationIds.push(b.reservationId); return b.ok;
    }});
    attempts=result.attempts; identita=result.identity;
    if(!identita&&budgetReason&&attempts.length===0) return NextResponse.json({error:budgetReason,scanId,ledger,stato:'sconosciuto',motivoStato:'Non verificabile ora.'},{status:429});
    source={type:'photo',label:'Foto'};
    if(identita?.nome_leggibile){
      let found=await findCatalogCandidateResult(supabase,identita.brand_leggibile||'',identita.nome_leggibile,identita.concentrazione_leggibile);
      // Arbitro solo plausibile con almeno due grafie precise da distinguere.
      if(found.stato==='plausibile'&&found.candidati.length>=2&&attempts.length<2){
        const hypotheses=Array.from(new Set(found.candidati.map(c=>c.nome)));
        if(hypotheses.length>=2){
          const b=await checkAiBudget(supabase,userId,scanId,{scope:'ai',maxScanCalls:2,kind:'identity-photo'}); ledger=b.ledger; if(b.ok&&b.reservationId)reservationIds.push(b.reservationId);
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
      // Foto = identità, poi stesso arricchimento del nome: catalogo
      // (già risolto per l'arbitro) + web paralleli. Fuori catalogo o
      // riga senza note non è più un vicolo cieco.
      const enriched=await enrichIdentity({supabase,userId,scanId,identita,foundOverride:found,motivoWeb:'foto: catalogo + web paralleli dopo identità'});
      for(const a of attempts) await logAiCall(supabase,{userId,scanId,kind:'identity-photo',role:a.role,reason:a.reason,provider:a.provider,model:a.model,ms:a.ms,ok:a.ok,error:a.error||null,inputTokens:a.inputTokens,outputTokens:a.outputTokens,stateAfter:enriched.stato,reservationId:reservationIds[attempts.indexOf(a)]||null});
      return response({scanId,mode,identita,candidati:enriched.candidati,stato:enriched.stato,motivoStato:enriched.motivoStato,source,tentativi:attempts,chiamateIa:attempts.length,chiamateWeb:enriched.chiamateWeb,ledger:enriched.ledger});
    }
    for(let i=0;i<attempts.length;i++){const a=attempts[i]; await logAiCall(supabase,{userId,scanId,kind:'identity-photo',role:a.role,reason:a.reason,provider:a.provider,model:a.model,ms:a.ms,ok:a.ok,error:a.error||null,inputTokens:a.inputTokens,outputTokens:a.outputTokens,stateAfter:'nessuno',reservationId:reservationIds[i]||null});}
    return response({scanId,mode,identita,candidati:[],stato:'nessuno',motivoStato:'Etichetta non letta. Riprova o cerca per nome.',source,tentativi:attempts,chiamateIa:attempts.length,ledger});
  }
  // Ricerca manuale progressiva: catalogo subito (checklist dichiarata,
  // note in arrivo), poi contratto completo catalogo+web.
  if(mode==='manual'&&body?.phase==='catalog'){
    const found=await findCatalogCandidateResult(supabase,identita.brand_leggibile||'',identita.nome_leggibile||'',identita.concentrazione_leggibile);
    return response({scanId,mode,phase:'catalog',arricchimentoAutomatico:true,identita,candidati:mergeCatalogWebCandidates(found.candidati,[]),stato:found.stato,motivoStato:found.motivoStato,source:{type:'manual',label:'Catalogo subito; note/foto in arrivo automatico'},tentativi:[],chiamateIa:0,chiamateWeb:0,ledger});
  }
  const enriched=await enrichIdentity({supabase,userId,scanId,identita,motivoWeb:'ricerca manuale parallela note/foto'});
  return response({scanId,mode,identita,candidati:enriched.candidati,stato:enriched.stato,motivoStato:enriched.motivoStato,source:{type:'manual',label:'Catalogo + web paralleli, Fragrantica/Parfumo uso personale'},tentativi:[],chiamateIa:0,chiamateWeb:enriched.chiamateWeb,ledger:enriched.ledger});
}
