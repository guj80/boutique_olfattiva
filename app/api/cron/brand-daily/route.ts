import { NextResponse } from 'next/server';
import { supabaseAdminClient } from '@/lib/api-auth';
import { BRAND_DAILY_LIMITS, selectBrandDailyCandidates } from '@/lib/brand-daily';
import { summarizeCatalogQuality } from '@/lib/catalogo-qualita';

export const dynamic = 'force-dynamic';

// Cron giornaliero sicuro: dry-run di selezione/staging, nessuna scrittura
// DB, nessun fetch esterno, nessuna nota inventata. Si attiva solo con
// CRON_SECRET; la promozione resta revisione umana.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ stato: 'bloccato', motivo: 'CRON_SECRET non configurato: cron dichiarato ma non attivo.' }, { status: 503 });
  if (req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  const supabase = supabaseAdminClient();
  if (!supabase) return NextResponse.json({ stato: 'bloccato', motivo: 'Client DB non configurato.' }, { status: 503 });
  const { data, error } = await supabase.from('perfumes').select('id,brand,name,rating_count,main_accords,top_notes,middle_notes,base_notes').order('rating_count', { ascending: false, nullsFirst: false }).limit(1000);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const rows = data || [];
  return NextResponse.json({
    generato_il: new Date().toISOString(),
    modalita: process.env.BRAND_DAILY_ENABLED === '1' ? 'report_staging_revisione_umana' : 'dry_run',
    limiti: BRAND_DAILY_LIMITS,
    campione_candidati: rows.length,
    qualita_campione: summarizeCatalogQuality(rows),
    staging: selectBrandDailyCandidates(rows),
    prossime_azioni: ['Aprire solo link brand/ufficiale per ciascun candidato in staging.', 'Estrarre note/famiglia/accordi con provenienza URL+data; stop se fonte debole o note vuote.', 'Revisione umana prima di qualsiasi scrittura DB; niente copie massa.'],
  });
}
