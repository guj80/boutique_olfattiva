import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

/**
 * Sessione persistente.
 * NB: il token vive nel localStorage, che il browser isola per origine
 * (dominio + sottodominio). Cambiando dominio in pre-produzione (es. un altro
 * URL di anteprima Vercel) la sessione NON viene condivisa: serve un accesso
 * per ogni dominio. Usando un dominio stabile, l'accesso resta valido e il
 * token si rinnova da solo.
 */
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: typeof window !== 'undefined' ? window.localStorage : undefined,
  },
});

export type Momento = 'Mattina' | 'Pomeriggio' | 'Sera' | 'Notte';
export type StatoProfumo = 'collezione' | 'radar';

export const PURE_FAMILIES = [
  'Agrumata',
  'Aromatica',
  'Marina',
  'Floreale',
  'Fruttata',
  'Verde',
  'Speziata',
  'Legnosa',
  'Ambrata',
  'Gourmand',
  'Cuoiata',
  'Muschiata',
] as const;

export type PureFamily = (typeof PURE_FAMILIES)[number];

export interface Profumo {
  id: string;
  user_id?: string | null;
  created_at?: string;
  nome: string;
  brand: string;
  concentrazione?: string | null;
  famiglia_olfattiva?: string | null;
  prezzo_stimato_euro?: string | null;
  formato_ml?: number | null;
  anno_lancio?: number | null;
  naso?: string | null;
  note_olfattive?: string | null;
  note_testa?: string | null;
  note_cuore?: string | null;
  note_fondo?: string | null;
  info_fragrantica?: string | null;
  url_sito_ufficiale?: string | null;
  url_parfumo?: string | null;
  url_fragrantica?: string | null;
  url_foto_vetrina?: string | null;
  immagine_url?: string | null; // Risolve l'errore TypeScript in collezione/page.tsx
  stato?: string | null;
  note_pelle?: string | null;
  note_mouche?: string | null;
  voto_longevita?: number | null;
  voto_scia?: number | null;
  voto_proiezione?: number | null;
  voto_complessita?: number | null;
  valutazione_stelle?: number | null;
  stagione_ideale?: string | null;
  occasione_ideale?: string | null;
  descrizione_ai?: string | null;
}

export interface Indosso {
  id: string;
  user_id?: string | null;
  profumo_id: string;
  created_at?: string;
  data_indosso?: string | null;
  momento_giornata?: Momento | string | null;
  meteo?: string | null;
  temperatura?: number | null;
  note_indosso?: string | null;
  contesto_outfit?: string | null;
  note_giorno?: string | null;
  complimenti_ricevuti?: number | null;
  profumi?: Profumo | null;
}

export function normalizeFamily(raw?: string | null): PureFamily | null {
  const s = (raw || '').toLowerCase().trim();
  if (!s) return null;
  if (s.includes('marin') || s.includes('acquat') || s.includes('ozon') || s.includes('aquat')) return 'Marina';
  if (s.includes('gourmand')) return 'Gourmand';
  if (s.includes('cuoi') || s.includes('leather') || s.includes('leathery')) return 'Cuoiata';
  if (s.includes('muschiat') || s.includes('musky') || s.includes('musk')) return 'Muschiata';
  if (s.includes('speziat') || s.includes('spicy')) return 'Speziata';
  if (s.includes('verd') || s.includes('green')) return 'Verde';
  if (s.includes('fruttat') || s.includes('fruity')) return 'Fruttata';
  if (s.includes('agrum') || s.includes('esperid') || s.includes('citrus')) return 'Agrumata';
  if (s.includes('ambrat') || s.includes('amber')) return 'Ambrata';
  if (s.includes('floreal') || s.includes('fiorit') || s.includes('floral')) return 'Floreale';
  if (s.includes('aromatic') || s.includes('fouger') || s.includes('fougèr')) return 'Aromatica';
  if (s.includes('legnos') || s.includes('woody')) return 'Legnosa';
  return null;
}

export function isCollezioneProfumo(p?: Profumo | null): boolean {
  if (!p) return false;
  const st = (p.stato || '').toLowerCase().trim();
  return st === 'collezione' || st === '';
}

export function isRadarProfumo(p?: Profumo | null): boolean {
  if (!p) return false;
  const st = (p.stato || '').toLowerCase().trim();
  return st === 'radar' || st === 'testing';
}

