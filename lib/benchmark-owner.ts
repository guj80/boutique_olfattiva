// Decisione proprietario per la route benchmark temporanea.
// Fail-closed: anon/fake sono gia' respinti da requireUser (401); qui un
// autenticato passa solo se e' il proprietario dichiarato, oppure l'unico
// utente Auth, oppure (solo se Auth Admin non e' utilizzabile con la chiave
// server configurata) l'unico user_id presente nel registro ai_calls.
// Se Auth Admin risponde e gli utenti sono >1, nessun fallback: member 403.
export type BenchmarkOwnerEvidence = {
  userId: string;
  ownerUserId?: string | null;
  authUserIds?: string[] | null;
  authAdminError?: boolean;
  aiCallUserIds?: string[] | null;
};

// Header server per Auth Admin/PostgREST con chiave elevata.
// Le nuove secret key sb_secret_ non sono JWT: vanno solo in apikey.
// Inviarle anche come Authorization Bearer puo' far rifiutare la richiesta.
// Le legacy service_role JWT mantengono apikey + Bearer.
export function benchmarkAdminHeaders(key: string): Record<string, string> {
  const clean = (key || '').trim();
  if (clean.startsWith('sb_secret_')) return { apikey: clean };
  return { apikey: clean, Authorization: 'Bearer ' + clean };
}

export function decideBenchmarkOwner(evidence: BenchmarkOwnerEvidence): {
  ok: boolean;
  reason: string;
} {
  const ownerUserId = (evidence.ownerUserId || '').trim();
  if (ownerUserId) {
    return evidence.userId === ownerUserId
      ? { ok: true, reason: 'owner_env' }
      : { ok: false, reason: 'not_owner' };
  }

  if (Array.isArray(evidence.authUserIds)) {
    return evidence.authUserIds.length === 1 && evidence.authUserIds[0] === evidence.userId
      ? { ok: true, reason: 'sole_auth_user' }
      : { ok: false, reason: 'not_sole_auth_user' };
  }

  if (evidence.authAdminError && Array.isArray(evidence.aiCallUserIds)) {
    const ids = evidence.aiCallUserIds.filter(Boolean);
    return ids.length > 0 && ids.every((id) => id === evidence.userId)
      ? { ok: true, reason: 'sole_ai_calls_user_auth_admin_unavailable' }
      : { ok: false, reason: 'not_sole_ai_calls_user' };
  }

  return { ok: false, reason: 'owner_verification_unavailable' };
}
