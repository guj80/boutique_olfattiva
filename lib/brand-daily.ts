import { assessPerfumeSheet, type PerfumeSheetInput } from '@/lib/catalogo-qualita';
import { classifySourceClass, officialHostForBrand } from '@/lib/source-policy';

// Intervento giornaliero di integrazione brand: v1 sicura e non distruttiva.
// Seleziona schede incomplete, prepara staging con provenienza e si ferma
// se la fonte e debole. Non scrive nel DB e non inventa note.
export const BRAND_DAILY_LIMITS = {
  maxPerfumesPerRun: 20,
  maxBrandsPerRun: 5,
  maxSourceFetchesPerRun: 20,
  minDelayMsBetweenFetches: 2000,
  requireHumanReview: true,
  allowEmptyNotes: false,
} as const;

export type BrandDailyCandidate = PerfumeSheetInput & {
  id?: string | number | null;
  rating_count?: number | null;
};

function noteText(row: BrandDailyCandidate): string {
  return [row.top_notes, row.middle_notes, row.base_notes]
    .map((v) => (Array.isArray(v) ? v.join(' ') : String(v || '')))
    .join(' ')
    .toLowerCase();
}

export function brandDailyPriority(row: BrandDailyCandidate): number {
  const a = assessPerfumeSheet(row);
  if (a.eligible) return -1;
  let score = 0;
  if (a.noteCount === 0) score += 50;
  else if (a.noteCount < 3) score += 30;
  if (!a.hasFamily) score += 15;
  if (a.accordCount === 0) score += 15;
  const text = noteText(row);
  if (/\b(blood|sangue)\b/.test(text)) score += 25;
  if (/\b(snow|neve)\b/.test(text)) score += 25;
  score += Math.min(20, Math.floor((row.rating_count || 0) / 500));
  return score;
}

export function selectBrandDailyCandidates(rows: BrandDailyCandidate[], limit = BRAND_DAILY_LIMITS.maxPerfumesPerRun) {
  const byBrand = new Map<string, number>();
  return rows
    .map((row) => ({ row, priority: brandDailyPriority(row), missing: assessPerfumeSheet(row).missing }))
    .filter((x) => x.priority >= 0 && x.row.brand && x.row.name)
    .sort((a, b) => b.priority - a.priority)
    .filter((x) => {
      const brand = String(x.row.brand).toLowerCase();
      const count = byBrand.get(brand) || 0;
      if (count >= 4 || byBrand.size >= BRAND_DAILY_LIMITS.maxBrandsPerRun && count === 0) return false;
      byBrand.set(brand, count + 1);
      return true;
    })
    .slice(0, Math.max(0, Math.min(limit, BRAND_DAILY_LIMITS.maxPerfumesPerRun)))
    .map((x) => ({
      id: x.row.id ?? null,
      brand: x.row.brand,
      name: x.row.name,
      priority: x.priority,
      missing: x.missing,
      official_host: officialHostForBrand(String(x.row.brand)),
      stato: 'staging_da_verificare' as const,
    }));
}

export type BrandStagingRecord = {
  brand: string;
  name: string;
  source_url: string;
  retrieved_at: string;
  sheet: PerfumeSheetInput;
};

// Gate di staging: fonte ufficiale/brand, note non vuote e scheda completa.
// Qualsiasi esito diverso resta in revisione, mai promosso nel DB.
export function validateBrandStaging(record: BrandStagingRecord) {
  const source = classifySourceClass(record.source_url);
  const officialHost = officialHostForBrand(record.brand);
  const assessment = assessPerfumeSheet({ ...record.sheet, brand: record.brand, name: record.name });
  const reasons: string[] = [];
  if (!source || source.sourceType !== 'casa') reasons.push('fonte_non_brand_ufficiale');
  if (officialHost && source && source.host !== officialHost && !source.host.endsWith(`.${officialHost}`)) reasons.push('host_non_corrisponde_al_brand');
  if (!record.retrieved_at || Number.isNaN(Date.parse(record.retrieved_at))) reasons.push('provenienza_senza_data');
  if (assessment.noteCount === 0) reasons.push('note_vuote');
  if (!assessment.eligible) reasons.push(...assessment.missing);
  return {
    ok: reasons.length === 0,
    stato: reasons.length === 0 ? ('pronto_revisione_umana' as const) : ('bloccato_fonte_debole_o_scheda_incompleta' as const),
    reasons: Array.from(new Set(reasons)),
    assessment,
    source,
  };
}
