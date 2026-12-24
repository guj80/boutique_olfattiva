// @ts-nocheck
'use client';
// Pagina TEMPORANEA benchmark ricerca reale (24 dic 2026), da rimuovere
// con secondo deploy dopo la raccolta. Esegue in sessione autenticata lo
// stesso benchmark di benchmark-reale-browser.js (seed 20261224): catalogo
// reale leggero paginato + query normali /api/identity, nessun salvataggio
// scheda, fallback web conteggiato (chiamateWeb), nessun token nel JSON.
// Avvio solo dopo verifica proprietario server-side
// (POST /api/benchmark-ricerca-temporaneo).
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

async function runBenchmark(token, benchmark, onProgress) {
  const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  // 1) Catalogo reale leggero, paginato, ordinato per id (riproducibile).
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/perfumes?select=id,brand,name,concentration,release_year&order=id.asc`, {
      headers: { apikey: ANON, Authorization: 'Bearer ' + token, Range: `${from}-${from + 999}` },
    });
    if (!r.ok) throw new Error('perfumes HTTP ' + r.status);
    const page = await r.json();
    rows.push(...page);
    if (page.length < 1000) break;
  }
  const fold = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const concBucket = (c) => {
    const f = fold(c);
    if (f.includes('extrait')) return 'extrait';
    if (f.includes('eau de parfum') || f === 'edp') return 'edp';
    if (f.includes('eau de toilette') || f === 'edt') return 'edt';
    if (f.includes('cologne') || f === 'edc') return 'edc';
    if (f.includes('parfum')) return 'parfum';
    return f;
  };
  // RNG deterministico (mulberry32, seed dichiarato).
  let seed = 20261224;
  const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const sample = (arr, n) => { const a = [...arr]; const out = []; while (a.length && out.length < n) out.push(a.splice(Math.floor(rnd() * a.length), 1)[0]); return out; };
  const clean = rows.filter((r) => r.brand && r.name);
  const byBrandName = new Map();
  for (const r of clean) {
    const k = fold(r.brand) + '::' + fold(r.name);
    if (!byBrandName.has(k)) byBrandName.set(k, []);
    byBrandName.get(k).push(r);
  }
  const byName = new Map();
  for (const r of clean) {
    const k = fold(r.name);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(r);
  }
  const concPairs = [...byBrandName.values()].filter((g) => new Set(g.map((r) => concBucket(r.concentration)).filter(Boolean)).size >= 2);
  const omonimi = [...byName.values()].filter((g) => new Set(g.map((r) => fold(r.brand))).size >= 3);
  const accent = clean.filter((r) => /[à-ÿ]/i.test(r.brand + r.name));
  const apostrophe = clean.filter((r) => /['’]/.test(r.brand + r.name));
  const numbers = clean.filter((r) => /\d/.test(r.name));
  const brands = [...new Set(clean.map((r) => r.brand))];

  const cases = [];
  const add = (cat, query, expected, opts = {}) => cases.push({ cat, query, expected, ...opts });
  for (const r of sample(clean, 30)) add('esatto brand+nome', `${r.brand} ${r.name}`, r);
  for (const r of sample(clean, 20)) add('solo nome', r.name, r, { anyBrandSameName: true });
  for (const r of sample(clean, 15)) add('invertiti', `${r.name} ${r.brand}`, r);
  for (const r of sample(accent, 12)) add('accenti', fold(`${r.brand} ${r.name}`), r);
  for (const r of sample(apostrophe, 8)) add('apostrofi', `${r.brand} ${r.name}`.replace(/['’]/g, ' '), r);
  for (const r of sample(numbers, 10)) add('numeri', `${r.brand} ${r.name}`, r);
  for (const g of sample(concPairs, 12)) {
    const r = g.find((x) => concBucket(x.concentration)) || g[0];
    add('concentrazione specifica', `${r.brand} ${r.name} ${r.concentration}`, r, { conc: concBucket(r.concentration) });
    add('concentrazione non specificata', `${r.brand} ${r.name}`, r, { anyConcSameBrandName: true });
  }
  for (const g of sample(omonimi, 10)) add('omonimi solo nome', g[0].name, g[0], { anyBrandSameName: true });
  for (const r of sample(clean.filter((x) => fold(x.name).split(' ').some((t) => t.length >= 6)), 15)) {
    const toks = fold(`${r.brand} ${r.name}`).split(' ');
    const i = toks.findIndex((t) => t.length >= 6);
    toks[i] = toks[i].slice(0, 3) + toks[i].slice(4); // consonante/vocale caduta
    add('typo', toks.join(' '), r);
  }
  for (const b of sample(brands, 10)) add('maison sola', b, null, { brandOnly: fold(b) });
  // Assenti veri: verificati assenti dal catalogo scaricato.
  const absentNames = ['Zqxwv Kjjhg', 'Velluto Quantico Inesistente', 'Nebbia di Titanio Zzz'];
  for (const q of absentNames) {
    if (!clean.some((r) => fold(`${r.brand} ${r.name}`) === fold(q))) add('assente vero', q, null, { absent: true });
  }
  // Caso Luca + varianti.
  const fugazzi = clean.filter((r) => fold(r.brand).includes('fugazzi') && fold(r.name) === 'angel dust');
  add('caso Luca brand+nome', 'Fugazzi Angel Dust', fugazzi[0] || null, { anyConcSameBrandName: true, absentIfNoExpected: !fugazzi.length });
  add('caso Luca solo nome', 'Angel Dust', fugazzi[0] || null, { anyBrandSameName: true });
  add('caso Luca concentrazione', 'Fugazzi Angel Dust Eau de Parfum', fugazzi.find((r) => concBucket(r.concentration) === 'edp') || fugazzi[0] || null, { conc: 'edp', anyConcSameBrandName: !fugazzi.length });
  // Fuori DB reali candidati (verifica assenza dal catalogo scaricato nel risultato).
  const fuoriDb = [
    'Fugazzi Angel Dust Red Gold Edition',
    'Maison Crivelli Tobacco Carnaval',
    'Ex Nihilo Demon Dancer',
    'Amouage Overture 41',
    'Byredo Havana Tonka',
  ];
  for (const q of fuoriDb) {
    const inDb = clean.some((r) => fold(`${r.brand} ${r.name}`).includes(fold(q).split(' ').slice(-2).join(' ')) && fold(q).includes(fold(r.brand).split(' ')[0]));
    add('fuori DB candidato', q, null, { fuoriDb: true, maybeInDb: inDb });
  }

  const match = (c, cand) => {
    if (!cand) return false;
    if (c.brandOnly) return fold(cand.brand) === c.brandOnly || fold(cand.brand).startsWith(c.brandOnly);
    if (!c.expected) return false;
    const sameName = fold(cand.nome) === fold(c.expected.name);
    const sameBrand = fold(cand.brand) === fold(c.expected.brand);
    if (c.anyBrandSameName) return sameName;
    if (c.anyConcSameBrandName) return sameBrand && sameName;
    if (c.conc) return sameBrand && sameName && concBucket(cand.concentrazione) === c.conc;
    return sameBrand && sameName;
  };

  const results = [];
  let done = 0;
  for (const c of cases) {
    done++; onProgress(done, cases.length, c.cat);
    const t0 = performance.now();
    let data = null, http = 0;
    try {
      const r = await fetch('/api/identity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ mode: 'manual', queryName: c.query, scanId: benchmark.runId, benchmarkToken: benchmark.benchmarkToken }),
      });
      http = r.status;
      data = await r.json();
    } catch (e) { data = { error: String(e) }; }
    const ms = Math.round(performance.now() - t0);
    const cand = data?.candidati || [];
    results.push({
      cat: c.cat, query: c.query, http, ms,
      stato: data?.stato || null, chiamateWeb: data?.chiamateWeb || 0,
      top1: match(c, cand[0]), top3: cand.slice(0, 3).some((x) => match(c, x)),
      nessuno: cand.length === 0,
      falsoForte: Boolean(c.absent && data?.stato === 'forte'),
      candidati: cand.map((x) => ({ brand: x.brand, nome: x.nome, concentrazione: x.concentrazione, score: x.score, source: x.source, sourceType: x.sourceType || null, url: x.url || null })),
      expected: c.expected ? { id: c.expected.id, brand: c.expected.brand, name: c.expected.name, concentration: c.expected.concentration } : null,
      maybeInDb: c.maybeInDb ?? null,
    });
  }
  const byCat = {};
  for (const r of results) {
    byCat[r.cat] = byCat[r.cat] || { n: 0, top1: 0, top3: 0, nessuno: 0, sconosciuti: 0, falsiForti: 0, web: 0, ms: [] };
    const b = byCat[r.cat];
    b.n++; b.top1 += r.top1 ? 1 : 0; b.top3 += r.top3 ? 1 : 0; b.nessuno += r.nessuno ? 1 : 0;
    b.sconosciuti += r.stato === 'sconosciuto' ? 1 : 0; b.falsiForti += r.falsoForte ? 1 : 0; b.web += r.chiamateWeb; b.ms.push(r.ms);
  }
  for (const b of Object.values(byCat)) {
    b.ms.sort((a, z) => a - z);
    b.msMediana = b.ms[Math.floor(b.ms.length / 2)];
    b.msP95 = b.ms[Math.floor(b.ms.length * 0.95)] || b.ms[b.ms.length - 1];
    delete b.ms;
  }
  const out = {
    catalogoRighe: rows.length, seed: 20261224, casi: results.length,
    fugazziAngelDustInDb: fugazzi, perCategoria: byCat,
    falliti: results.filter((r) => !r.top3 && !r.cat.startsWith('assente') && !r.cat.startsWith('fuori')),
    assenti: results.filter((r) => r.cat.startsWith('assente')),
    fuoriDb: results.filter((r) => r.cat.startsWith('fuori')),
    casoLuca: results.filter((r) => r.cat.startsWith('caso Luca')),
    tutti: results,
  };
  return out;

}

export default function BenchmarkRicercaTemporaneo() {
  const [stato, setStato] = useState('Verifica sessione e proprietario...');
  const [json, setJson] = useState('');
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        if (!token) { setStato('Sessione assente: effettua il login, poi ricarica questa pagina.'); return; }
        const verify = await fetch('/api/benchmark-ricerca-temporaneo', {
          method: 'POST', headers: { Authorization: 'Bearer ' + token },
        });
        if (!verify.ok) {
          const detail = await verify.json().catch(() => null);
          const reason = detail?.reason ? ' Motivo: ' + detail.reason + '.' : '';
          const diagnostics = detail?.diagnostics ? ' Diagnostica: ' + JSON.stringify(detail.diagnostics) + '.' : '';
          setStato('Accesso riservato al proprietario (HTTP ' + verify.status + ').' + reason + diagnostics);
          return;
        }
        const benchmark = await verify.json().catch(() => null);
        if (!benchmark?.benchmarkToken || !benchmark?.runId) {
          setStato('Benchmark non avviato: budget separato non emesso dal server.');
          return;
        }
        setStato('Benchmark in corso: scarico catalogo reale...');
        const out = await runBenchmark(token, benchmark, (done, total, cat) => {
          setStato('Benchmark in corso: caso ' + done + '/' + total + ' (' + cat + ')');
        });
        setJson(JSON.stringify(out, null, 2));
        setStato('Benchmark completato: ' + out.casi + ' casi, catalogo ' + out.catalogoRighe + ' righe.');
      } catch (e) {
        setStato('Errore benchmark: ' + String(e && e.message ? e.message : e));
      }
    })();
  }, []);
  return (
    <main style={{ padding: 16, fontFamily: 'monospace' }}>
      <h1>Benchmark ricerca reale (temporaneo)</h1>
      <p id="benchmark-stato">{stato}</p>
      <pre id="benchmark-json" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 11 }}>{json}</pre>
    </main>
  );
}
