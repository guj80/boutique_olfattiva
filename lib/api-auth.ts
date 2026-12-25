// lib/api-auth.ts
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export async function requireUser(req: Request) {
  const authHeader = req.headers.get('Authorization');
  
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { 
      error: NextResponse.json(
        { error: 'Autenticazione richiesta. Effettua il login.' }, 
        { status: 401 }
      ) 
    };
  }

  const token = authHeader.split(' ')[1];
  if (!token) {
    return {
      error: NextResponse.json(
        { error: 'Autenticazione richiesta. Effettua il login.' },
        { status: 401 }
      )
    };
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      error: NextResponse.json(
        { error: 'Configurazione server incompleta: accesso bloccato.' },
        { status: 503 }
      )
    };
  }

  // Creiamo un client usa-e-getta solo per validare il token.
  // NOTA: Non usiamo la service role qui. La sicurezza prima di tutto.
  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  const { data: { user }, error } = await supabase.auth.getUser(token);

  if (error || !user) {
    return { 
      error: NextResponse.json(
        { error: 'Sessione non valida o scaduta. Effettua di nuovo il login.' }, 
        { status: 401 }
      ) 
    };
  }

  // OWNER_USER_ID fail-closed: assente o non UUID = API bloccate per
  // tutti (503), mai "qualsiasi utente loggato". Solo il proprietario
  // passa. Prima di aprire ad amici serve sostituire questo cancello con
  // una allowlist/multiutente esplicita: togliere la variabile non apre
  // piu' nulla, blocca tutto (voluto). Vedi docs/caps-atomici.md.
  const ownerId = (process.env.OWNER_USER_ID || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ownerId)) {
    return {
      error: NextResponse.json(
        { error: 'Accesso non configurato: API bloccate.' },
        { status: 503 }
      ),
    };
  }
  if (user.id !== ownerId) {
    return {
      error: NextResponse.json({ error: 'Accesso non consentito.' }, { status: 403 }),
    };
  }

  return { user, token };
}

// Client dati con JWT utente: PostgREST usa il ruolo authenticated
// (grant + policy RLS su perfumes), senza service role ne' anon.
export function supabaseUserClient(token: string) {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || '',
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '',
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: 'Bearer ' + token } },
    }
  );
}

export function supabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Configurazione server incompleta');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
