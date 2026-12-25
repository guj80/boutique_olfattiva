'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  AlertTriangle,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Wand2,
  X,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-fetch';
import { useAura } from './AuraProvider';
import { SimiliCards, similiKey, type SimiliCardData } from './SimiliCards';

/* ------------------------------------------------------------------ */
/* Tipi & Costanti                                                     */
/* ------------------------------------------------------------------ */

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  simili?: SimiliCardData[];
  camilla?: any;
}

function readSimili(value: unknown): SimiliCardData[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const out: SimiliCardData[] = [];
  for (const raw of value.slice(0, 6)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const brand = str(r.brand);
    const nome = str(r.nome);
    const motivo = str(r.motivo);
    if (!brand || !nome || !motivo) continue;
    out.push({
      brand,
      nome,
      motivo,
      concentrazione: str(r.concentrazione),
      anno: typeof r.anno === 'number' ? r.anno : null,
      naso: str(r.naso),
      url: str(r.url),
      famiglia_raw: str(r.famiglia_raw),
      note_testa: str(r.note_testa),
      note_cuore: str(r.note_cuore),
      note_fondo: str(r.note_fondo),
    });
  }
  return out.length > 0 ? out : undefined;
}

interface QuickChip {
  id: string;
  label: string;
  prompt: string;
  mode: 'send' | 'prefill';
  icon: 'sparkles' | 'layers' | 'compass' | 'globe' | 'search';
}

const MAX_INPUT_LENGTH = 1000;
const MAX_HISTORY = 20;
const REQUEST_TIMEOUT_MS = 28000;

/** Altezza indicativa della dock (16px dal fondo + ~66px di pillola) + 24px di respiro */
const FAB_BOTTOM_OFFSET_PX = 82 + 24;

const QUICK_CHIPS: QuickChip[] = [
  { id:'cerca', label:'Cerca', prompt:'cerca ', mode:'prefill', icon:'search' },
  { id:'foto', label:'Foto', prompt:'__foto__', mode:'send', icon:'search' },
  { id:'link', label:'Link', prompt:'https://', mode:'prefill', icon:'search' },
  { id:'barcode', label:'Barcode', prompt:'', mode:'prefill', icon:'search' },
  { id:'importa', label:'Importa maison', prompt:'importa maison ', mode:'prefill', icon:'search' },
  { id:'note', label:'Note', prompt:'note di ', mode:'prefill', icon:'search' },
  { id:'simili', label:'Simili a…', prompt:'simili a ', mode:'prefill', icon:'search' },
  { id:'trittico', label:'Trittico', prompt:'trittico', mode:'send', icon:'search' },
  { id:'gusto', label:'Gusto', prompt:'consiglia dal mio gusto', mode:'send', icon:'search' },
  { id:'collezione', label:'Collezione', prompt:'collezione', mode:'send', icon:'search' },
  { id:'wishlist', label:'Wishlist', prompt:'wishlist', mode:'send', icon:'search' },
  { id:'segnala', label:'Segnala', prompt:'segnala ', mode:'prefill', icon:'search' },
];

/* ------------------------------------------------------------------ */
/* Costruzione del contesto (dati reali da Supabase)                   */
/* ------------------------------------------------------------------ */

function readErrorMessage(data: unknown): string | null {
  if (data && typeof data === 'object') {
    const err = (data as Record<string, unknown>).error;
    if (typeof err === 'string' && err.trim()) return err;
  }
  return null;
}

function renderChipIcon(kind: QuickChip['icon'], color: string) {
  return <Search className='h-3.5 w-3.5 shrink-0' style={{ color }} />;
}

/* ------------------------------------------------------------------ */
/* Componente                                                          */
/* ------------------------------------------------------------------ */

export function Camilla() {
  const pathname = usePathname() ?? '';
  const isAuthRoute = pathname.startsWith('/login') || pathname.startsWith('/signup');

  const { aura, hideDock, setHideDock } = useAura();
  const prefersReducedMotion = useReducedMotion();

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addedKeys, setAddedKeys] = useState<Set<string>>(() => new Set());
  const [addingKey, setAddingKey] = useState<string | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);

  const messagesRef = useRef<ChatMessage[]>([]);
  const requestId = useRef(0);
  const idCounter = useRef(0);
  const hiddenByMe = useRef(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const photoRef = useRef<HTMLInputElement | null>(null);

  messagesRef.current = messages;

  /* ---------- apertura / chiusura ---------- */

  const closeSheet = useCallback(() => {
    setOpen(false);
    if (hiddenByMe.current) {
      hiddenByMe.current = false;
      setHideDock(false);
    }
  }, [setHideDock]);

  const openSheet = useCallback(() => {
    hiddenByMe.current = true;
    setHideDock(true);
    setOpen(true);
  }, [setHideDock]);

  useEffect(() => {
    return () => {
      if (hiddenByMe.current) {
        hiddenByMe.current = false;
        setHideDock(false);
      }
    };
  }, [setHideDock]);

  useEffect(() => {
    if (isAuthRoute && open) closeSheet();
  }, [isAuthRoute, open, closeSheet]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeSheet();
    };
    window.addEventListener('keydown', onKeyDown);

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => closeButtonRef.current?.focus(), 420);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(focusTimer);
    };
  }, [open, closeSheet]);

  /* ---------- contesto (lazy alla prima apertura) ---------- */

  /* ---------- auto-scroll ---------- */

  useEffect(() => {
    if (!open) return;
    endRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'end',
    });
  }, [messages, thinking, error, open, prefersReducedMotion]);

  /* ---------- invio / risposta ---------- */

  const requestReply = useCallback(
    async (history: ChatMessage[], payload?: any) => {
      const rid = ++requestId.current;
      setThinking(true);
      setError(null);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      try {
        const res = await apiFetch('/api/camilla', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload || {
            text: [...history].reverse().find((m) => m.role === 'user')?.content || '',
          }),
          signal: controller.signal,
        });
        const data: unknown = await res.json().catch(() => null);

        if (!res.ok && !(data && typeof data === 'object' && typeof (data as any).reply === 'string')) {
          throw new Error(readErrorMessage(data) ?? 'CAMILLA non è raggiungibile. Riprova.');
        }
        const reply =
          data && typeof data === 'object' ? (data as Record<string, unknown>).reply : null;
        if (typeof reply !== 'string' || !reply.trim()) {
          throw new Error('CAMILLA non ha prodotto una risposta. Riprova.');
        }
        if (rid !== requestId.current) return;

        idCounter.current += 1;
        const camilla: any = data && typeof data === 'object' ? data : null;
        const rawItems = camilla?.items || camilla?.candidates || [];
        const simili = readSimili(rawItems.map((c: any) => ({
          brand: c.brand, nome: c.name || c.nome,
          motivo: c.explanation?.reason || c.reason || c.motivo || (c.missing?.length ? `Manca: ${c.missing.join(', ')}` : 'Scheda da confermare.'),
          concentrazione: c.concentration || c.concentrazione, anno: c.year || c.anno,
          url: c.url || c.source?.url, famiglia_raw: c.family,
          note_testa: c.notes?.levels?.testa?.italian?.join(', '),
          note_cuore: c.notes?.levels?.cuore?.italian?.join(', '),
          note_fondo: c.notes?.levels?.fondo?.italian?.join(', '),
        })));
        setMessages((prev) => [
          ...prev,
          { id: `a-${idCounter.current}`, role: 'assistant', content: reply.trim(), simili, camilla },
        ]);
      } catch (err) {
        if (rid !== requestId.current) return;
        const aborted = err instanceof DOMException && err.name === 'AbortError';
        setError(
          aborted
            ? 'CAMILLA sta impiegando troppo tempo. Riprova.'
            : err instanceof Error
            ? err.message
            : 'Errore imprevisto. Riprova.'
        );
      } finally {
        clearTimeout(timer);
        if (rid === requestId.current) setThinking(false);
      }
    },
    []
  );

  const sendMessage = useCallback(
    (text: string) => {
      const content = text.trim().slice(0, MAX_INPUT_LENGTH);
      if (!content || thinking) return;

      idCounter.current += 1;
      const next: ChatMessage[] = [
        ...messagesRef.current,
        { id: `u-${idCounter.current}`, role: 'user', content },
      ];
      setMessages(next);
      setDraft('');
      void requestReply(next);
    },
    [thinking, requestReply]
  );

  const sendPayload = useCallback((label: string, payload: any) => {
    if (thinking) return;
    idCounter.current += 1;
    const next: ChatMessage[] = [...messagesRef.current,
      { id: `u-${idCounter.current}`, role: 'user', content: label }];
    setMessages(next); setDraft('');
    void requestReply(next, payload);
  }, [thinking, requestReply]);

  const addSimiliToRadar = useCallback(async (item: SimiliCardData) => {
    const key = similiKey(item);
    sendPayload(`wishlist ${item.brand} ${item.nome}`, {
      text: 'wishlist',
      candidate: { brand: item.brand, name: item.nome, concentration: item.concentrazione,
        family: item.famiglia_raw, url: item.url,
        topNotes: item.note_testa, middleNotes: item.note_cuore, baseNotes: item.note_fondo,
        source: { type: 'camilla', url: item.url } },
    });
    setAddedKeys((prev) => new Set(prev).add(key));
  }, [sendPayload]);

  const handleChipClick = useCallback(
    (chip: QuickChip) => {
      if (thinking) return;
      if (chip.id === 'foto') { photoRef.current?.click(); return; }
      if (chip.mode === 'send') {
        sendMessage(chip.prompt);
      } else {
        setDraft(chip.prompt);
        window.requestAnimationFrame(() => {
          const el = inputRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(chip.prompt.length, chip.prompt.length);
          }
        });
      }
    },
    [thinking, sendMessage]
  );

  const resetConversation = useCallback(() => {
    requestId.current += 1;
    setThinking(false);
    setError(null);
    setMessages([]);
    setDraft('');
  }, []);

  const retry = useCallback(() => {
    if (thinking) return;
    const history = messagesRef.current;
    if (history.length === 0 || history[history.length - 1].role !== 'user') return;
    void requestReply(history);
  }, [thinking, requestReply]);

  useEffect(() => {
    return () => {
      requestId.current += 1;
    };
  }, []);

  if (isAuthRoute) return null;

  /* ---------- UI ---------- */

  const sheetMotion = prefersReducedMotion
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: 0.15 },
      }
    : {
        initial: { y: '100%' },
        animate: { y: 0 },
        exit: { y: '100%' },
        transition: { duration: 0.26, ease: [0.22, 1, 0.36, 1] as [number, number, number, number] },
      };

  const canSend = draft.trim().length > 0 && !thinking;

  return (
    <>
      {/* FAB */}
      <AnimatePresence>
        {!open && !hideDock && (
          <motion.button
            key="camilla-fab"
            type="button"
            onClick={openSheet}
            aria-label="Apri CAMILLA"
            title="CAMILLA"
            initial={{ opacity: 0, scale: prefersReducedMotion ? 1 : 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: prefersReducedMotion ? 1 : 0.6 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.25 }}
            whileTap={prefersReducedMotion ? { opacity: 0.9 } : { scale: 0.92, opacity: 0.84 }}
            style={{
              bottom: `calc(env(safe-area-inset-bottom, 0px) + ${FAB_BOTTOM_OFFSET_PX}px)`,
              backgroundColor: 'var(--aura-1)',
              boxShadow: '0 14px 30px -16px rgba(0, 0, 0, 0.82)',
            }}
            className="fixed left-6 z-[35] sm:left-auto sm:right-6 flex h-14 w-14 items-center justify-center rounded-full text-[#08060C]"
          >
            <Wand2 className="relative h-6 w-6" />
          </motion.button>
        )}
      </AnimatePresence>

      {/* Foglio a schermo intero */}
      <AnimatePresence>
        {open && (
          <motion.div
            key="camilla-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="CAMILLA"
            {...sheetMotion}
            style={{ backgroundColor: '#140D1C' }}
            className="fixed inset-0 z-[70] flex h-[100dvh] flex-col text-[#F6EFE4]"
          >
            {/* Header */}
            <header
              style={{
                borderColor: `${aura.primary}30`,
                paddingTop: 'calc(env(safe-area-inset-top, 0px) + 12px)',
              }}
              className="flex items-center justify-between border-b px-5 pb-3"
            >
              <div>
                <h2 className="font-serif text-2xl leading-none tracking-wide text-[#F6EFE4]">
                  CAMILLA
                </h2>
                <p
                  style={{ color: aura.primary }}
                  className="mt-1.5 font-mono text-[10px] uppercase tracking-[0.24em]"
                >
                  Tutte le funzioni IA
                </p>
              </div>
              <div className="flex items-center gap-2">
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={resetConversation}
                    aria-label="Nuova conversazione"
                    title="Nuova conversazione"
                    className="flex items-center gap-1.5 rounded-full border border-white/10 bg-[#0E0A16] px-3 py-2 font-mono text-[10px] uppercase tracking-wider text-[#B8A9C9] transition hover:text-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Nuova</span>
                  </button>
                )}
                <button
                  ref={closeButtonRef}
                  type="button"
                  onClick={closeSheet}
                  aria-label="Chiudi CAMILLA"
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-[#0E0A16] text-[#B8A9C9] transition hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            {/* Messaggi */}
            <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
              <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
                {messages.length === 0 && !thinking && (
                  <div className="space-y-6 py-8 text-center">
                    <div className="space-y-2">
                      <p className="font-serif text-3xl text-[#F6EFE4]">CAMILLA</p>
                      <p className="mx-auto max-w-md text-sm leading-relaxed text-[#B8A9C9]">
                        Cerca, scanner foto/link/barcode, importa, note, simili, Trittico, gusto, collezione, wishlist o segnala.
                      </p>
                    </div>

                    <div className="flex flex-wrap justify-center gap-2">
                      {QUICK_CHIPS.map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => handleChipClick(chip)}
                          style={{ borderColor: `${aura.primary}45` }}
                          className="inline-flex items-center gap-2 rounded-full border bg-[#0E0A16] px-4 py-2.5 text-xs font-medium text-[#F6EFE4] transition hover:bg-white/[0.06] active:scale-[0.98]"
                        >
                          {renderChipIcon(chip.icon, aura.primary)}
                          <span>{chip.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((message) =>
                  message.role === 'user' ? (
                    <motion.div
                      key={message.id}
                      initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
                      className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-white/[0.09] px-4 py-2.5 text-sm leading-relaxed text-[#F6EFE4]"
                    >
                      {message.content}
                    </motion.div>
                  ) : (
                    <motion.div
                      key={message.id}
                      initial={{ opacity: 0, y: prefersReducedMotion ? 0 : 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: prefersReducedMotion ? 0 : 0.2 }}
                      className="flex max-w-[92%] items-start gap-3"
                    >
                      <span
                        aria-hidden="true"
                        style={{ borderColor: `${aura.primary}66`, color: aura.primary }}
                        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-[#0E0A16] font-mono text-[10px] font-bold"
                      >
                        CM
                      </span>
                      <div className="min-w-0">
                        <div
                          style={{ borderColor: `${aura.primary}25` }}
                          className="whitespace-pre-wrap break-words rounded-2xl rounded-tl-md border bg-[#161024] px-4 py-3 text-sm leading-relaxed text-[#F6EFE4]"
                        >
                          {message.content}
                        </div>
                        {message.simili && (
                          <SimiliCards
                            items={message.simili}
                            color={aura.primary}
                            addedKeys={addedKeys}
                            addingKey={addingKey}
                            failedKey={failedKey}
                            onAdd={addSimiliToRadar}
                            onFollowUp={
                              message.id === messages[messages.length - 1]?.id
                                ? sendMessage
                                : undefined
                            }
                            disabled={thinking}
                          />
                        )}
                      </div>
                    </motion.div>
                  )
                )}

                {messages.length > 0 && messages[messages.length - 1].camilla?.confirmation && !thinking && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => sendPayload('Conferma', { confirmationToken: messages[messages.length - 1].camilla.confirmation.token })}
                      className="rounded-full bg-white px-4 py-2 text-xs font-semibold text-black">Conferma</button>
                    <button type="button" onClick={() => setMessages((prev) => [...prev, { id: `a-${++idCounter.current}`, role: 'assistant', content: 'Annullato. Nessuna scrittura.' }])}
                      className="rounded-full border border-white/20 px-4 py-2 text-xs text-white">Annulla</button>
                  </div>
                )}
                {thinking && (
                  <div className="flex items-start gap-3" role="status" aria-label="CAMILLA sta pensando">
                    <span
                      aria-hidden="true"
                      style={{ borderColor: `${aura.primary}66`, color: aura.primary }}
                      className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-[#0E0A16] font-mono text-[10px] font-bold"
                    >
                      CM
                    </span>
                    <div
                      style={{ borderColor: `${aura.primary}25` }}
                      className="flex items-center gap-1.5 rounded-2xl rounded-tl-md border bg-[#161024] px-4 py-3.5"
                    >
                      {[0, 1, 2].map((dot) => (
                        <span
                          key={dot}
                          style={{
                            backgroundColor: aura.primary,
                            animationDelay: `${dot * 180}ms`,
                          }}
                          className="h-1.5 w-1.5 animate-pulse rounded-full opacity-80 motion-reduce:animate-none"
                        />
                      ))}
                    </div>
                  </div>
                )}

                {error && !thinking && (
                  <div
                    role="alert"
                    className="flex flex-col items-start gap-3 rounded-2xl border border-red-400/30 bg-red-500/10 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-start gap-2.5 text-sm text-red-200">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{error}</span>
                    </div>
                    {messages.length > 0 && messages[messages.length - 1].role === 'user' && (
                      <button
                        type="button"
                        onClick={retry}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-red-300/40 px-4 py-1.5 text-xs font-semibold text-red-100 transition hover:bg-red-500/15"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Riprova
                      </button>
                    )}
                  </div>
                )}

                <div ref={endRef} />
              </div>
            </div>

            {/* Barra chip rapidi + Input */}
            <input ref={photoRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
              aria-label="Foto etichetta per CAMILLA"
              onChange={(e) => {
                const file = e.target.files?.[0]; e.target.value = '';
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => sendPayload('Foto etichetta', {
                  text: 'scanner foto',
                  attachment: { type: 'photo', imageBase64: String(reader.result || ''), mimeType: file.type },
                });
                reader.readAsDataURL(file);
              }} />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendMessage(draft);
              }}
              style={{
                borderColor: `${aura.primary}30`,
                paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)',
              }}
              className="border-t bg-[#08060C]/90 px-4 pt-2.5 backdrop-blur-xl sm:px-6"
            >
              <div className="mx-auto w-full max-w-2xl space-y-2.5">
                {messages.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    {QUICK_CHIPS.map((chip) => (
                      <button
                        key={chip.id}
                        type="button"
                        disabled={thinking}
                        onClick={() => handleChipClick(chip)}
                        style={{ borderColor: `${aura.primary}35` }}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-[#0E0A16] px-3 py-1 text-[11px] text-[#B8A9C9] transition hover:text-[#F6EFE4] disabled:opacity-40"
                      >
                        {renderChipIcon(chip.icon, aura.primary)}
                        <span>{chip.label}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <input
                    ref={inputRef}
                    type="text"
                    value={draft}
                    maxLength={MAX_INPUT_LENGTH}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        sendMessage(draft);
                      }
                    }}
                    placeholder="Cerca, simili a…, importa maison…, segnala…"
                    aria-label="Scrivi un messaggio a CAMILLA"
                    style={{ borderColor: `${aura.primary}40` }}
                    className="min-w-0 flex-1 rounded-full border bg-[#161024] px-5 py-3 text-sm text-[#F6EFE4] placeholder:text-[#B8A9C9]/50 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!canSend}
                    aria-label="Invia"
                    style={{ backgroundColor: aura.primary }}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#08060C] transition hover:opacity-90 disabled:opacity-40"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
