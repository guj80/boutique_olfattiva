import { NextResponse } from 'next/server';
import { requireUser, supabaseUserClient } from '@/lib/api-auth';
import { summarizeCatalogQuality, type PerfumeSheetInput } from '@/lib/catalogo-qualita';

export const dynamic = 'force-dynamic';

// Sola lettura, soli aggregati: nessun dato personale, nessuna scrittura DB.
// Pagina il catalogo per contare schede senza note/famiglia/accordi e
// quante sono eleggibili per Scout/suggerimenti.
export async function GET(req: Request) {
  const auth = await requireUser(req);
  if (auth.response) return auth.response;
  const supabase = supabaseUserClient(auth.token);
  const rows: PerfumeSheetInput[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('perfumes')
      .select('brand,name,main_accords,top_notes,middle_notes,base_notes')
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    rows.push(...((data || []) as PerfumeSheetInput[]));
    if (!data || data.length < pageSize) break;
  }
  return NextResponse.json({
    generato_il: new Date().toISOString(),
    criterio: 'eleggibile: marca+nome, >=3 note distinte su >=2 livelli, famiglia/accordi presenti',
    catalogo: summarizeCatalogQuality(rows),
  });
}
