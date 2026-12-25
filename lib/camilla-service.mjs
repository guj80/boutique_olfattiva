// CAMILLA service: unico orchestratore IA Boutique.
// Le porte collegano i motori esistenti (identity/import/scout/simili/segnalazioni);
// qui vivono contratto, caps fail-closed, conferma umana e provenienza. Niente doppioni.
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  parseIntent, planIntent, normalizeCandidate, dedupeCandidates,
  validateEan, classifyUrl, sanitizeReport, explainSimilar, tritticoCoverage,
} from './camilla-core.mjs';

const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const outcome = (status, data = {}) => ({ assistant: 'CAMILLA', status, ...data });

export function createCamillaService(ports = {}, options = {}) {
  const now = options.now || (() => Date.now());
  const idGen = options.idGen || randomUUID;
  const pending = new Map();
  const secret = options.secret || '';
  const sign = (payload) => createHmac('sha256', secret).update(payload).digest('base64url');

  async function reserve(plan, userId, operationId) {
    for (const scope of plan.capScopes) {
      if (typeof ports.reserveCap !== 'function') {
        return { ok: false, scope, reason: 'caps_non_configurati' };
      }
      let res;
      try { res = await ports.reserveCap({ scope, userId, operationId, assistant: 'CAMILLA' }); }
      catch { return { ok: false, scope, reason: 'caps_non_verificabili' }; }
      if (!res?.ok) return { ok: false, scope, reason: res?.reason || 'tetto_raggiunto' };
    }
    return { ok: true };
  }

  function propose(userId, action) {
    const expiresAt = now() + 10 * 60_000;
    let token = idGen();
    if (secret) {
      const payload = Buffer.from(JSON.stringify({ userId, action, expiresAt,
        nonce: token, payloadHash: hash(action) })).toString('base64url');
      token = `${payload}.${sign(payload)}`;
    } else {
      pending.set(token, { token, userId, action, payloadHash: hash(action), expiresAt, used: false });
    }
    return outcome('conferma_richiesta', {
      message: 'Controlla e conferma: CAMILLA non scrive senza il tuo sì.',
      confirmation: { token, expiresAt, action },
    });
  }

  async function confirm(userId, token) {
    let record = pending.get(token);
    if (!record && secret && typeof token === 'string' && token.includes('.')) {
      const [payload, signature] = token.split('.');
      const expected = sign(payload);
      const a = Buffer.from(signature || ''), b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) return outcome('conferma_non_valida');
      try { record = { ...JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')), used: false }; }
      catch { return outcome('conferma_non_valida'); }
    }
    if (!record || record.userId !== userId) return outcome('conferma_non_valida');
    if (record.used) return outcome('conferma_gia_usata');
    if (record.expiresAt < now()) return outcome('conferma_scaduta');
    if (record.payloadHash !== hash(record.action)) return outcome('conferma_alterata');
    record.used = true;
    if (typeof ports.executeAction !== 'function') return outcome('azione_non_configurata');
    const result = await ports.executeAction({ userId, action: record.action, idempotencyKey: hash(token).slice(0, 32) });
    return outcome('azione_eseguita', { action: record.action, result });
  }

  async function search(intent, userId) {
    const jobs = [];
    if (ports.searchCatalog) jobs.push(Promise.resolve().then(() => ports.searchCatalog(intent.text))
      .then((items) => ({ source: 'catalogo', items })).catch(() => ({ source: 'catalogo', error: true })));
    if (ports.searchWeb) jobs.push(Promise.resolve().then(() => ports.searchWeb(intent.text))
      .then((items) => ({ source: 'web', items })).catch(() => ({ source: 'web', error: true })));
    const results = await Promise.all(jobs);
    const candidates = dedupeCandidates(results.flatMap((r) => (r.items || [])
      .map((i) => normalizeCandidate(i, { type: r.source, url: i.url || null }))));
    const webUnknown = results.some((r) => r.source === 'web' && r.error) || !ports.searchWeb;
    if (!candidates.length) {
      return outcome(webUnknown ? 'sconosciuto' : 'nessuno', {
        message: webUnknown ? 'Non verificabile ora: non significa che non esista.'
          : 'Nessun candidato trovato nelle fonti consultate.', candidates });
    }
    return outcome('ok', { candidates, userId });
  }

  async function enrichIdentity(identity, userId) {
    // Identità confermata -> catalogo+web -> scheda completa o parziale dichiarata.
    const found = await search({ text: [identity.brand, identity.name, identity.concentration]
      .filter(Boolean).join(' ') }, userId);
    const candidates = (found.candidates || []).map((c) => ({ ...c,
      identity, needsHumanConfirmation: true }));
    return outcome(candidates.length ? 'candidati_da_confermare' : found.status,
      { identity, candidates, message: candidates.length
        ? 'Conferma identità e scheda prima del salvataggio.' : found.message });
  }

  async function handle(input = {}, userId) {
    if (!userId) return outcome('non_autenticato');
    if (input.confirmationToken) return confirm(userId, input.confirmationToken);
    const intent = parseIntent(input);
    const plan = planIntent(intent);
    const operationId = idGen();
    const cap = await reserve(plan, userId, operationId);
    if (!cap.ok) return outcome('sconosciuto', {
      message: 'Non verificabile ora: limite o controllo non disponibile. Non significa assente.',
      cap, intent: intent.kind });

    switch (intent.kind) {
      case 'aiuto': return outcome('ok', { capabilities: [
        'cerca un profumo', 'scanner foto/link/barcode', 'importa link o maison',
        'note tradotte e armonizzate', 'simili e Trittico', 'gusto, collezione e wishlist',
        'segnala un errore'] });
      case 'ricerca': return search(intent, userId);
      case 'scanner_foto': {
        if (!ports.identifyPhoto) return outcome('sconosciuto', { message: 'Scanner foto non configurato.' });
        const identity = await ports.identifyPhoto(intent.attachment);
        if (!identity?.brand && !identity?.name) return outcome('sconosciuto',
          { message: 'Etichetta non letta con certezza: riprova o cerca per nome.' });
        // Dalla foto solo identità: note mai inventate dalla foto.
        return enrichIdentity({ ...identity, source: 'foto' }, userId);
      }
      case 'scanner_link':
      case 'import_link': {
        const link = classifyUrl(intent.url);
        if (!link.valid) return outcome('link_non_valido', { link });
        if (!ports.readLink) return outcome('sconosciuto', { message: 'Lettura link non configurata.', link });
        const raw = await ports.readLink(link);
        const candidate = normalizeCandidate(raw, { type: link.type, url: link.url, rights: link.rights });
        if (intent.kind === 'scanner_link') return outcome('candidati_da_confermare',
          { candidates: [candidate], link });
        if (!candidate.saveable) return outcome('scheda_incompleta',
          { candidates: [candidate], message: 'Note mancanti: non importo una scheda vuota.' });
        return propose(userId, { type: 'import_link_staging', candidate, status: 'needs_review' });
      }
      case 'scanner_barcode': {
        const ean = validateEan(intent.barcode);
        if (!ean.valid) return outcome('barcode_non_valido', { ean,
          message: 'Codice letto male o incompleto: non è un’identità.' });
        const identity = ports.lookupBarcode ? await ports.lookupBarcode(ean.code) : null;
        if (!identity) return outcome('sconosciuto', { ean,
          message: 'Barcode valido ma non verificabile ora: cerca per nome conservando il codice.' });
        return enrichIdentity({ ...identity, barcode: ean.code, source: 'barcode' }, userId);
      }
      case 'import_brand': {
        if (!ports.discoverBrand) return outcome('sconosciuto', { message: 'Import maison non configurato.' });
        const found = await ports.discoverBrand(intent.brand || intent.text);
        const candidates = dedupeCandidates((found.items || []).map((i) =>
          normalizeCandidate(i, { type: 'import_brand', url: i.url || null })));
        return propose(userId, { type: 'import_brand_staging', brand: intent.brand || null,
          candidates, truncated: Boolean(found.truncated),
          totalDeclared: found.totalDeclared ?? null, status: 'needs_review' });
      }
      case 'note': {
        const found = await search(intent, userId);
        return { ...found, focus: 'note_tradotte_armonizzate_originale_provenienza' };
      }
      case 'simili': {
        if (!ports.findSimilar) return outcome('sconosciuto', { message: 'Motore simili non configurato.' });
        const res = await ports.findSimilar(intent.text, { userId });
        const seed = res.seed ? normalizeCandidate(res.seed) : null;
        if (!seed) return outcome('sconosciuto', { message: 'Seed non trovato nel catalogo: non significa che non esista.' });
        if (!seed.notes.original.length) return outcome('scheda_incompleta',
          { seed, message: 'C’è, ma note incomplete: niente simili su note parziali.' });
        const items = dedupeCandidates((res.items || []).map((i) => normalizeCandidate(i)))
          .filter((c) => c.notes.original.length && c.identityKey !== seed.identityKey)
          .map((c) => ({ ...c, explanation: explainSimilar(seed, c) }));
        return outcome(items.length ? 'ok' : 'nessuno', { seed, items });
      }
      case 'trittico': {
        if (!ports.trittico) return outcome('sconosciuto', { message: 'Trittico non configurato.' });
        const res = await ports.trittico({ userId });
        const items = dedupeCandidates((res.items || []).map((i) => normalizeCandidate(i)))
          .filter((c) => c.notes.original.length);
        return outcome('ok', { items, coverage: tritticoCoverage(items) });
      }
      case 'gusto': {
        if (!ports.tasteProfile) return outcome('sconosciuto', { message: 'Profilo gusto non configurato.' });
        const profile = await ports.tasteProfile({ userId });
        return outcome('ok', { profile,
          message: 'Consigli solo da collezione/diario reali e schede con note.' });
      }
      case 'collezione':
      case 'wishlist': {
        const candidate = input.candidate ? normalizeCandidate(input.candidate) : null;
        if (!candidate) {
          const list = ports.listPersonal ? await ports.listPersonal({ userId, destination: intent.kind }) : null;
          return list ? outcome('ok', { destination: intent.kind, items: list })
            : outcome('sconosciuto', { message: 'Lista non verificabile ora.' });
        }
        if (!candidate.saveable) return outcome('scheda_incompleta', { candidate,
          message: 'Senza note non salvo in collezione/wishlist.' });
        if (ports.isDuplicate && await ports.isDuplicate({ userId, candidate, destination: intent.kind })) {
          return outcome('duplicato', { candidate, destination: intent.kind });
        }
        return propose(userId, { type: intent.kind === 'wishlist' ? 'add_wishlist' : 'add_collection',
          candidate });
      }
      case 'segnalazione': {
        const report = { text: sanitizeReport(intent.text), context: input.context || null,
          fingerprint: hash(sanitizeReport(intent.text)).slice(0, 16) };
        return propose(userId, { type: 'submit_report', report });
      }
      default: return outcome('sconosciuto', { message: 'Non ho capito: prova cerca, simili, importa o segnala.' });
    }
  }

  return { handle, confirm, _pending: pending };
}

export function createCamillaHandler({ service, requireUser }) {
  return async function handler(request) {
    const user = await requireUser(request);
    if (!user?.id) return { status: 401, body: outcome('non_autenticato') };
    const body = typeof request.json === 'function' ? await request.json() : request.body || {};
    const result = await service.handle(body, user.id);
    const status = result.status === 'sconosciuto' ? 429
      : result.status.endsWith('non_valida') || result.status.endsWith('non_valido') ? 422 : 200;
    return { status, body: result };
  };
}
