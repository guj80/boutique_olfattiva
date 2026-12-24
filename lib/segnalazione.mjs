// Segnalazione errore discreta al team: logica pura, test scripts/segnalazione.test.mjs
// Principio: contesto tecnico utile, zero dati personali/segreti, triage umano.
// Nessuna correzione automatica: la segnalazione entra in coda privata e basta.

export const TIPI = ['nessun_candidato', 'candidato_sbagliato', 'link_rifiutato', 'errore_salvataggio', 'errore_app'];
export const SEVERITA = ['bassa', 'media', 'alta'];

const MAX = { pagina: 80, azione: 80, query: 160, errore: 300, versione: 40, candidato: 120 };

function pulisciTesto(v, max) {
  let s = String(v ?? '').replace(/\s+/g, ' ').trim();
  // Rimuove email, telefoni lunghi, token/chiavi evidenti, URL con query (possibili segreti).
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]');
  s = s.replace(/\b(?:sk|sb_secret|ghp|github_pat|eyJ)[\w.-]{8,}/g, '[segreto]');
  s = s.replace(/https?:\/\/[^\s?#]+(?:\?[^\s#]*)?/g, (u) => {
    try { const x = new URL(u); return x.origin + x.pathname; } catch { return '[link]'; }
  });
  s = s.replace(/\+?\d[\d\s.-]{8,}\d/g, '[numero]');
  return s.slice(0, max);
}

export function sanitizzaSegnalazione(input = {}) {
  const tipo = TIPI.includes(input.tipo) ? input.tipo : 'errore_app';
  const candidati = (Array.isArray(input.candidati) ? input.candidati : [])
    .slice(0, 6)
    .map((c) => ({
      brand: pulisciTesto(c?.brand, MAX.candidato),
      nome: pulisciTesto(c?.nome, MAX.candidato),
      concentrazione: c?.concentrazione ? pulisciTesto(c.concentrazione, 60) : null,
    }))
    .filter((c) => c.brand || c.nome);
  return {
    tipo,
    pagina: pulisciTesto(input.pagina, MAX.pagina) || '/scanner',
    azione: pulisciTesto(input.azione, MAX.azione),
    query: pulisciTesto(input.query, MAX.query),
    errore: pulisciTesto(input.errore, MAX.errore),
    candidati,
    versione: pulisciTesto(input.versione, MAX.versione),
  };
}

export function severitaSegnalazione(s) {
  if (s.tipo === 'errore_salvataggio' || s.tipo === 'errore_app') return 'alta';
  if (s.tipo === 'nessun_candidato' || s.tipo === 'candidato_sbagliato') return 'media';
  return 'bassa';
}

// Fingerprint stabile per deduplica: stesso problema = stessa impronta,
// indipendente da maiuscole/spazi. FNV-1a, nessuna dipendenza.
export function fingerprintSegnalazione(s) {
  const base = [s.tipo, s.pagina, s.azione, s.query, s.errore]
    .join('|').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
  let h = 0x811c9dc5;
  for (let i = 0; i < base.length; i++) { h ^= base.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return 'seg-' + h.toString(16).padStart(8, '0');
}

// Freno spam: max N segnalazioni/ora per utente, duplicati recenti non reinseriti.
export function valutaInvio({ recenti = [], fingerprint, ora = Date.now(), maxOra = 10, finestraDuplicatoMs = 24 * 3600e3 }) {
  const oraMs = typeof ora === 'number' ? ora : new Date(ora).getTime();
  const dup = recenti.find((r) => r.fingerprint === fingerprint
    && oraMs - new Date(r.created_at).getTime() < finestraDuplicatoMs);
  if (dup) return { ok: false, motivo: 'duplicata', id: dup.id ?? null };
  const ultimaOra = recenti.filter((r) => oraMs - new Date(r.created_at).getTime() < 3600e3).length;
  if (ultimaOra >= maxOra) return { ok: false, motivo: 'troppe' };
  return { ok: true };
}
