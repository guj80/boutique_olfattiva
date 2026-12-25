// Porte CAMILLA verso i motori Boutique esistenti: un motore per scopo,
// nessuna logica duplicata da Still Room. Le scritture arrivano qui solo
// dopo conferma umana verificata dal servizio CAMILLA.
import { checkAiBudget, logAiCall } from '@/lib/ai-ledger';
import { findCatalogCandidateResult } from '@/lib/catalog-candidates';
import { identifyPhoto } from '@/lib/photo-identity';
import { searchWebFallback } from '@/lib/web-fallback';
import { findSimilar } from '@/lib/simili-engine';
import { computeScentDNA } from '@/lib/scent-dna';
import { foldPerfumeText, concentrationBucket } from '@/lib/perfume-resolver';
import { POST as identityPost } from '@/app/api/identity/route';
import { POST as importLinkPost } from '@/app/api/import-link/route';
import { POST as importBrandPost } from '@/app/api/ultranicchia/import-brand/route';
import { POST as saveCandidatesPost } from '@/app/api/ultranicchia/save-candidates/route';
import { POST as scoutPost } from '@/app/api/scout/route';

const clean = (v: unknown, max = 300) => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const split = (v: unknown) => Array.isArray(v) ? v : clean(v as string) ? clean(v as string).split(/[,;·•]/).map((x) => x.trim()).filter(Boolean) : [];

export function camillaQuery(raw: string) {
  return clean(raw, 180)
    .replace(/^(cerca|trova|esiste|che profumo è|note di|note|piramide di|simili a|simile a|alternativa a|mi piace|confronta)\s+/i, '')
    .replace(/[?.!]+$/, '').trim();
}

function candidate(raw: any, source?: any) {
  if (!raw) return raw;
  return {
    ...raw,
    brand: raw.brand || null,
    name: raw.name || raw.nome || null,
    concentration: raw.concentration || raw.concentrazione || null,
    year: raw.year ?? raw.anno ?? null,
    family: raw.family || raw.famiglia_olfattiva || raw.famiglia_raw || null,
    accords: split(raw.accords || raw.main_accords || raw.accordi),
    topNotes: split(raw.topNotes || raw.note_testa || raw.top_notes),
    middleNotes: split(raw.middleNotes || raw.note_cuore || raw.middle_notes),
    baseNotes: split(raw.baseNotes || raw.note_fondo || raw.base_notes),
    linearNotes: split(raw.linearNotes || raw.note_lineari || raw.note),
    photo: raw.photo || raw.foto || null,
    url: raw.url || raw.fonte_url || null,
    source: source || raw.source || null,
    provenance: raw.provenance || raw.provenienza || undefined,
  };
}

async function internal(post: (req: Request) => Promise<Response>, token: string, body: any) {
  const res = await post(new Request('http://camilla.internal/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  }));
  const data: any = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

export function createCamillaPorts({ supabase, token, userId }: { supabase: any; token: string; userId: string }) {
  const owned = async () => {
    const { data } = await supabase.from('profumi').select('brand,nome').order('brand').range(0, 1999);
    return (data || []).map((r: any) => `${r.brand} ${r.nome}`);
  };

  return {
    async reserveCap({ scope, operationId }: any) {
      // Registro esistente fail-closed. La RPC atomica preparata resta il
      // passo successivo: finché la migrazione non è applicata, CAMILLA
      // non dichiara atomico ciò che atomico non è.
      const budget = await checkAiBudget(supabase, userId, operationId, { scope, maxScanCalls: 2 });
      if (!budget.ok) return { ok: false, reason: budget.reason || 'tetto_raggiunto' };
      await logAiCall(supabase, {
        userId, scanId: operationId,
        kind: scope === 'web' ? 'identity-web-fallback' : 'camilla-ai',
        role: 'altro', reason: 'riserva CAMILLA', provider: 'camilla', model: scope,
        ms: 0, ok: true,
      });
      return { ok: true };
    },

    async searchCatalog(rawQuery: string) {
      const query = camillaQuery(rawQuery);
      const found = await findCatalogCandidateResult(supabase, '', query);
      const enriched = await Promise.all(found.candidati.map(async (c: any) => {
        const { data } = await supabase.from('perfumes')
          .select('id,brand,name,concentration,release_year,main_accords,top_notes,middle_notes,base_notes,url')
          .ilike('brand', c.brand.replace(/[%_\\]/g, '\\$&'))
          .ilike('name', c.nome.replace(/[%_\\]/g, '\\$&')).limit(5);
        const row = (data || []).find((r: any) =>
          foldPerfumeText(r.brand) === foldPerfumeText(c.brand) &&
          foldPerfumeText(r.name) === foldPerfumeText(c.nome) &&
          (!c.concentrazione || !r.concentration || concentrationBucket(c.concentrazione) === concentrationBucket(r.concentration)));
        return candidate(row ? { ...c, ...row, nome: row.name, concentrazione: row.concentration || c.concentrazione } : c,
          { type: c.source, url: row?.url || null });
      }));
      return enriched;
    },

    async searchWeb(rawQuery: string) {
      const query = camillaQuery(rawQuery);
      const web = await searchWebFallback(query, query.split(' ')[0] || '', 4500);
      if (!web.candidati.length && web.chiamateWeb === 0) throw new Error(web.motivo || 'Non verificabile ora.');
      return web.candidati.map((c: any) => candidate(c, { type: c.sourceType || 'web', url: c.url, rights: c.sourceType === 'riferimento-personale' ? 'quarantena_multiutente' : 'da_verificare' }));
    },

    async identifyPhoto(attachment: any) {
      const raw = clean(attachment?.imageBase64 || attachment?.data, 7_000_000);
      if (!raw) return null;
      let mime = clean(attachment?.mimeType || attachment?.mime, 40).toLowerCase() || 'image/jpeg';
      let data = raw;
      const m = raw.match(/^data:(image\/[a-z+.-]+);base64,/i);
      if (m) { mime = m[1].toLowerCase(); data = raw.slice(m[0].length); }
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) mime = 'image/jpeg';
      const scanId = crypto.randomUUID();
      let calls = 0;
      const result = await identifyPhoto({ mime, data }, {
        deadlineMs: 14000, perCallMs: 7000,
        beforeCall: async () => {
          calls += 1;
          if (calls === 1) return true; // già riservata dal servizio CAMILLA
          const budget = await checkAiBudget(supabase, userId, scanId);
          return budget.ok;
        },
      });
      for (const a of result.attempts) {
        await logAiCall(supabase, { userId, scanId, kind: 'identity-photo', role: a.role, reason: a.reason,
          provider: a.provider, model: a.model, ms: a.ms, ok: a.ok, error: a.error || null,
          inputTokens: a.inputTokens, outputTokens: a.outputTokens });
      }
      const id: any = result.identity;
      return id ? { brand: id.brand_leggibile, name: id.nome_leggibile, concentration: id.concentrazione_leggibile } : null;
    },

    async readLink(link: any) {
      const res = await internal(identityPost, token, { mode: 'url', url: link.url });
      const first = res.data?.candidati?.[0];
      if (first) return candidate(first, { type: link.type, url: link.url, rights: link.rights });
      if (res.data?.identita) {
        const id = res.data.identita;
        return candidate({ brand: id.brand_leggibile, nome: id.nome_leggibile, concentrazione: id.concentrazione_leggibile },
          { type: link.type, url: link.url, rights: link.rights });
      }
      throw new Error(res.data?.error || 'Link non leggibile ora.');
    },

    async lookupBarcode(code: string) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands`, {
          headers: { 'User-Agent': 'BoutiqueOlfattiva-CAMILLA/1.0 (uso personale)' }, signal: ctrl.signal,
        });
        if (!res.ok) return null;
        const data: any = await res.json().catch(() => null);
        const p = data?.product;
        if (!p?.product_name) return null;
        return { brand: clean(p.brands, 80) || undefined, name: clean(p.product_name, 120), source: 'open-food-facts-ipotesi' };
      } catch { return null; } finally { clearTimeout(timer); }
    },

    async discoverBrand(raw: string) {
      const brand = clean(raw, 120).replace(/^importa\s+(la\s+)?(maison|brand|casa|marchio)?\s*/i, '').trim();
      const res = await internal(importBrandPost, token, { brand });
      if (!res.ok) throw new Error(res.data?.error || 'Import maison non verificabile ora.');
      const items = (res.data?.candidates || []).map((c: any) => candidate(c,
        { type: c.sourceType || 'import_brand', url: c.fonte_url || c.url || null }));
      return { items, truncated: Boolean(res.data?.caps?.truncated || res.data?.truncated),
        totalDeclared: res.data?.caps?.totalDeclared ?? res.data?.totalDeclared ?? null };
    },

    async findSimilar(rawQuery: string) {
      const query = camillaQuery(rawQuery);
      const found = await findSimilar(supabase, [query], { mode: /stran|sorprend|insolit/i.test(rawQuery) ? 'sorprendimi' : 'vicino', limit: 6, ownedItems: await owned() });
      const map = (r: any) => candidate(r, { type: 'catalogo', url: r.url || null });
      return { seed: found.seeds[0] ? map(found.seeds[0]) : null, items: found.results.map(map) };
    },

    async trittico() {
      const res = await internal(scoutPost, token, { mode: 'trittico', scoutFamily: 'Qualsiasi' });
      if (!res.ok) throw new Error(res.data?.error || 'Trittico non verificabile ora.');
      return { items: (res.data?.proposals || []).map((p: any) => candidate(
        { ...p, famiglia_olfattiva: p.famiglia_olfattiva || res.data?.resolvedFamily },
        { type: p.fonte || 'scout', url: p.url || null })) };
    },

    async tasteProfile() {
      const [profumi, indossi] = await Promise.all([
        supabase.from('profumi').select('*').order('nome').range(0, 1999),
        supabase.from('indossi').select('*').order('created_at', { ascending: false }).limit(500),
      ]);
      if (profumi.error) throw new Error('Profilo gusto non verificabile ora.');
      return computeScentDNA(profumi.data || [], indossi.data || []);
    },

    async listPersonal({ destination }: any) {
      const stato = destination === 'wishlist' ? 'radar' : 'collezione';
      const { data, error } = await supabase.from('profumi').select('*').eq('stato', stato).order('nome').range(0, 499);
      if (error) throw new Error('Lista non verificabile ora.');
      return (data || []).map((p: any) => candidate(p, { type: stato }));
    },

    async isDuplicate({ candidate: c, destination }: any) {
      const stato = destination === 'wishlist' ? 'radar' : 'collezione';
      const { data, error } = await supabase.from('profumi').select('brand,nome,concentrazione,stato')
        .ilike('brand', String(c.brand || '').replace(/[%_\\]/g, '\\$&')).limit(500);
      if (error) throw new Error('Verifica duplicati non riuscita: nessuna scrittura.');
      return (data || []).some((p: any) => p.stato === stato &&
        foldPerfumeText(p.brand) === foldPerfumeText(c.brand || '') &&
        foldPerfumeText(p.nome) === foldPerfumeText(c.name || '') &&
        (!c.concentration || !p.concentrazione || concentrationBucket(c.concentration) === concentrationBucket(p.concentrazione)));
    },

    async executeAction({ action }: any) {
      if (action.type === 'import_link_staging') {
        const url = action.candidate?.url || action.candidate?.source?.url;
        const res = await internal(importLinkPost, token, { url, conferma: true });
        if (!res.ok) throw new Error(res.data?.error || 'Import link non riuscito.');
        return res.data;
      }
      if (action.type === 'import_brand_staging') {
        const candidates = (action.candidates || []).map((c: any) => ({
          brand: c.brand, nome: c.name, concentrazione: c.concentration,
          note_testa: c.notes?.levels?.testa?.italian?.join(', ') || null,
          note_cuore: c.notes?.levels?.cuore?.italian?.join(', ') || null,
          note_fondo: c.notes?.levels?.fondo?.italian?.join(', ') || null,
          note: c.notes?.levels?.lineari?.italian?.join(', ') || null,
          note_originali: {
            testa: c.notes?.levels?.testa?.original?.join(', ') || null,
            cuore: c.notes?.levels?.cuore?.original?.join(', ') || null,
            fondo: c.notes?.levels?.fondo?.original?.join(', ') || null,
            lineari: c.notes?.levels?.lineari?.original?.join(', ') || null,
          },
          fonte_url: c.url || c.source?.url || null,
          fonti: c.url || c.source?.url ? [{ url: c.url || c.source.url, tipo: c.source?.type || 'dichiarata' }] : [],
        }));
        const res = await internal(saveCandidatesPost, token, { brand: action.brand || candidates[0]?.brand, candidates });
        if (!res.ok) throw new Error(res.data?.error || 'Import maison non riuscito.');
        return res.data;
      }
      if (action.type === 'add_collection' || action.type === 'add_wishlist') {
        const c = action.candidate;
        const stato = action.type === 'add_wishlist' ? 'radar' : 'collezione';
        const levels = c.notes?.levels || {};
        const row: any = {
          nome: c.name, brand: c.brand, concentrazione: c.concentration || null,
          famiglia_olfattiva: c.family || null,
          note_testa: levels.testa?.italian?.join(', ') || null,
          note_cuore: levels.cuore?.italian?.join(', ') || null,
          note_fondo: levels.fondo?.italian?.join(', ') || null,
          note_olfattive: c.notes?.italian?.join(', ') || null,
          url_foto_vetrina: c.photo?.url || null,
          stato,
        };
        const { data, error } = await supabase.from('profumi').insert([row]).select('id,nome,brand,stato').single();
        if (error) throw new Error('Salvataggio non riuscito.');
        return data;
      }
      if (action.type === 'submit_report') {
        const report = action.report || {};
        const { data: recenti, error: errRecenti } = await supabase.from('segnalazioni_team')
          .select('id,fingerprint,created_at').eq('user_id', userId)
          .gte('created_at', new Date(Date.now() - 24 * 3600e3).toISOString()).limit(50);
        if (errRecenti) throw new Error('Segnalazione non inviata.');
        if ((recenti || []).some((r: any) => r.fingerprint === report.fingerprint)) return { ok: true, duplicata: true };
        if ((recenti || []).length >= 10) throw new Error('Troppe segnalazioni recenti.');
        const { error } = await supabase.from('segnalazioni_team').insert({
          user_id: userId, fingerprint: report.fingerprint, tipo: 'camilla', severita: 'media',
          pagina: '/camilla', azione: 'segnalazione', query: report.text || null,
          errore: report.text || null, candidati: [], versione: 'camilla-1',
        });
        if (error) throw new Error('Segnalazione non inviata.');
        return { ok: true };
      }
      throw new Error('Azione CAMILLA non riconosciuta.');
    },
  };
}
