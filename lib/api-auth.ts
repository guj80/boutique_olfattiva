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
  
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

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

  // Se OWNER_USER_ID e' impostata su Vercel, solo quell'utente puo' usare le API.
  // Se non e' impostata il comportamento resta invariato (qualsiasi utente loggato).
  const ownerId = (process.env.OWNER_USER_ID || '').trim();
  if (ownerId && user.id !== ownerId) {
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
