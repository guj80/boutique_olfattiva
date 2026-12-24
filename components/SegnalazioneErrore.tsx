'use client';

import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { apiFetch } from '@/lib/api-fetch';

export interface ContestoSegnalazione {
  tipo: 'nessun_candidato' | 'candidato_sbagliato' | 'link_rifiutato' | 'errore_salvataggio' | 'errore_app';
  pagina?: string;
  azione?: string;
  query?: string;
  errore?: string;
  candidati?: Array<{ brand?: string; nome?: string; concentrazione?: string | null }>;
}

// Popup breve, solo quando serve: niente dichiarazione invadente.
// Il pulsante compare solo se la coda privata team e' attiva.
export function SegnalazioneErrore({ contesto, messaggio }: { contesto: ContestoSegnalazione | null; messaggio: string }) {
  const [pronta, setPronta] = useState(false);
  const [chiuso, setChiuso] = useState(false);
  const [stato, setStato] = useState<'idle' | 'invio' | 'fatto' | 'fallito'>('idle');
  const reduceMotion = useReducedMotion();
  const chiave = contesto ? `${contesto.tipo}|${contesto.query || ''}|${contesto.errore || ''}` : '';

  useEffect(() => { setChiuso(false); setStato('idle'); }, [chiave]);
  useEffect(() => {
    if (!contesto) return;
    let vivo = true;
    apiFetch('/api/segnalazioni')
      .then((r) => r.json()).then((d) => { if (vivo) setPronta(Boolean(d?.pronta)); })
      .catch(() => { if (vivo) setPronta(false); });
    return () => { vivo = false; };
  }, [chiave]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!contesto || chiuso) return null;

  async function segnala() {
    setStato('invio');
    try {
      const res = await apiFetch('/api/segnalazioni', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...contesto, pagina: contesto?.pagina || window.location.pathname }),
      });
      if (!res.ok) throw new Error('invio fallito');
      setStato('fatto');
      setTimeout(() => setChiuso(true), 1600);
    } catch { setStato('fallito'); }
  }

  return (
    <AnimatePresence>
      <motion.div
        role="alertdialog" aria-label="Segnalazione errore"
        initial={{ opacity: 0, y: reduceMotion ? 0 : 16 }}
        animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: reduceMotion ? 0.08 : 0.18 }}
        className="fixed inset-x-0 bottom-24 z-[70] mx-auto w-[calc(100%-2rem)] max-w-[398px] rounded-2xl border border-white/12 bg-[#1E1428]/97 p-4 shadow-2xl backdrop-blur-md"
      >
        <p className="text-sm font-medium text-[#F6EFE4]">{messaggio}</p>
        {stato === 'fatto' ? (
          <p className="mt-2 text-xs text-[#B8A9C9]">Segnalato al team. Grazie.</p>
        ) : (
          <div className="mt-3 flex items-center gap-2">
            {pronta && (
              <button type="button" onClick={() => void segnala()} disabled={stato === 'invio'}
                className="min-h-[48px] flex-1 rounded-full bg-[#C98A9B] px-4 text-sm font-bold text-[#140D1C] disabled:opacity-50">
                {stato === 'invio' ? 'Invio…' : 'Segnala al team'}
              </button>
            )}
            <button type="button" onClick={() => setChiuso(true)}
              className="min-h-[48px] rounded-full border border-white/15 px-4 text-sm font-semibold text-[#B8A9C9]">
              Non ora
            </button>
          </div>
        )}
        {stato === 'fallito' && <p className="mt-2 text-xs text-[#B8A9C9]">Non inviata. Riprova più tardi.</p>}
      </motion.div>
    </AnimatePresence>
  );
}
