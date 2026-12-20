// Registro e tetti IA. Il controllo avviene prima della chiamata.
// Se ai_calls non e ancora applicata, resta un freno in memoria dichiarato.
export const AI_PRICE_TABLE_VERSION = '2026-12-21-token-non-disponibili';
export type AiRole = 'primario'|'arbitro'|'groq_ripiego'|'estrazione'|'altro';
export interface AiBudget { ok:boolean; reason?:string; scanCalls:number; dayCalls:number; ledger:'ai_calls'|'memoria'; }
const mem=new Map<string,{day:string;dayCalls:number;scans:Map<string,number>}>();
const dayKey=()=>new Date().toISOString().slice(0,10);
function envNum(name:string){const n=Number(process.env[name]);return Number.isFinite(n)&&n>0?n:null;}
function memoryEntry(userId:string){const d=dayKey();let e=mem.get(userId);if(!e||e.day!==d){e={day:d,dayCalls:0,scans:new Map()};mem.set(userId,e);}return e;}

export async function checkAiBudget(supabase:any,userId:string,scanId:string):Promise<AiBudget>{
  const maxScan=2, maxDay=60;
  if(supabase){
    try{
      const now=new Date(), dayStart=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())).toISOString();
      const monthStart=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)).toISOString();
      const [scan,day,month]=await Promise.all([
        supabase.from('ai_calls').select('id',{count:'exact',head:true}).eq('user_id',userId).eq('scan_id',scanId),
        supabase.from('ai_calls').select('estimated_cost').eq('user_id',userId).gte('created_at',dayStart).limit(500),
        supabase.from('ai_calls').select('estimated_cost').eq('user_id',userId).gte('created_at',monthStart).limit(2000),
      ]);
      if(!scan.error&&!day.error&&!month.error){
        const scanCalls=scan.count||0, dayCalls=(day.data||[]).length;
        const sum=(rows:any[])=>rows.reduce((a,r)=>a+(Number(r.estimated_cost)||0),0);
        const dayCap=envNum('AI_DAILY_COST_CAP'), monthCap=envNum('AI_MONTHLY_COST_CAP');
        if(scanCalls>=maxScan) return {ok:false,reason:'Tetto di due chiamate per questa prova raggiunto.',scanCalls,dayCalls,ledger:'ai_calls'};
        if(dayCalls>=maxDay) return {ok:false,reason:'Tetto giornaliero di chiamate IA raggiunto.',scanCalls,dayCalls,ledger:'ai_calls'};
        if(dayCap!==null&&sum(day.data||[])>=dayCap) return {ok:false,reason:'Tetto costo giornaliero IA raggiunto.',scanCalls,dayCalls,ledger:'ai_calls'};
        if(monthCap!==null&&sum(month.data||[])>=monthCap) return {ok:false,reason:'Tetto costo mensile IA raggiunto.',scanCalls,dayCalls,ledger:'ai_calls'};
        return {ok:true,scanCalls,dayCalls,ledger:'ai_calls'};
      }
    }catch{}
  }
  const e=memoryEntry(userId), scanCalls=e.scans.get(scanId)||0;
  if(scanCalls>=maxScan) return {ok:false,reason:'Tetto di due chiamate per questa prova raggiunto.',scanCalls,dayCalls:e.dayCalls,ledger:'memoria'};
  if(e.dayCalls>=maxDay) return {ok:false,reason:'Tetto giornaliero di chiamate IA raggiunto.',scanCalls,dayCalls:e.dayCalls,ledger:'memoria'};
  return {ok:true,scanCalls,dayCalls:e.dayCalls,ledger:'memoria'};
}

export async function logAiCall(supabase:any,row:{
  userId?:string|null; scanId?:string|null; kind:string; role?:AiRole; reason?:string|null;
  provider:string; model:string; ms:number; ok:boolean; error?:string|null;
  inputTokens?:number|null; outputTokens?:number|null; stateBefore?:string|null; stateAfter?:string|null; userChoice?:string|null;
}):Promise<boolean>{
  if(row.userId){const e=memoryEntry(row.userId);e.dayCalls++;if(row.scanId)e.scans.set(row.scanId,(e.scans.get(row.scanId)||0)+1);}
  if(!supabase) return false;
  const tokensAvailable=Number.isFinite(row.inputTokens)||Number.isFinite(row.outputTokens);
  const full={user_id:row.userId||null,scan_id:row.scanId||null,kind:row.kind,role:row.role||'altro',reason:row.reason||null,provider:row.provider,model:row.model,latency_ms:row.ms,ok:row.ok,error:row.error?row.error.slice(0,200):null,input_tokens:row.inputTokens??null,output_tokens:row.outputTokens??null,tokens_available:tokensAvailable,estimated_cost:null,price_table_version:AI_PRICE_TABLE_VERSION,state_before:row.stateBefore||null,state_after:row.stateAfter||null,user_choice:row.userChoice||null};
  try{
    const {error}=await supabase.from('ai_calls').insert(full);
    if(!error) return true;
    const basic={user_id:full.user_id,kind:full.kind,provider:full.provider,model:full.model,latency_ms:full.latency_ms,ok:full.ok,error:full.error};
    const retry=await supabase.from('ai_calls').insert(basic);
    return !retry.error;
  }catch{return false;}
}
// Compatibilita: il vecchio tetto foto non e piu la difesa principale.
export function checkPhotoRate(userId:string){const e=memoryEntry(userId);return{ok:e.dayCalls<60,hourCount:e.dayCalls,dayCount:e.dayCalls,hourLimit:60,dayLimit:60};}
