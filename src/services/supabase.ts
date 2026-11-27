import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Default from environment variables
const envUrl = import.meta.env.VITE_SUPABASE_URL || '';
const envKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

let customUrl = localStorage.getItem('finanflow_supabase_url') || envUrl;
let customKey = localStorage.getItem('finanflow_supabase_anon_key') || envKey;

let supabaseInstance: SupabaseClient | null = null;

// Fetch shared Supabase config from server on startup
if (typeof window !== 'undefined') {
  fetch('/api/supabase-config')
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (data && data.url && data.anonKey) {
        if (!customUrl || customUrl.includes('your-project')) {
          customUrl = data.url;
          customKey = data.anonKey;
          localStorage.setItem('finanflow_supabase_url', data.url);
          localStorage.setItem('finanflow_supabase_anon_key', data.anonKey);
          supabaseInstance = null;
        }
      }
    })
    .catch(() => {});
}

export function getSupabaseCredentials() {
  return {
    url: customUrl,
    anonKey: customKey,
    isConfigured: Boolean(customUrl && customKey && !customUrl.includes('your-project')),
  };
}

export async function saveSupabaseCredentials(
  url: string,
  anonKey: string
): Promise<{ savedLocally: boolean; syncedToServer: boolean; message: string }> {
  let accessToken: string | undefined;
  try {
    const currentClient = supabaseInstance || getSupabaseClient();
    if (currentClient) {
      const { data } = await currentClient.auth.getSession();
      accessToken = data.session?.access_token;
    }
  } catch {}

  customUrl = url.trim();
  customKey = anonKey.trim();
  if (customUrl) {
    localStorage.setItem('finanflow_supabase_url', customUrl);
  } else {
    localStorage.removeItem('finanflow_supabase_url');
  }
  if (customKey) {
    localStorage.setItem('finanflow_supabase_anon_key', customKey);
  } else {
    localStorage.removeItem('finanflow_supabase_anon_key');
  }
  supabaseInstance = null; // force re-instantiation

  if (!accessToken && customUrl && customKey && !customUrl.includes('your-project')) {
    try {
      const nextClient = getSupabaseClient();
      if (nextClient) {
        const { data } = await nextClient.auth.getSession();
        accessToken = data.session?.access_token;
      }
    } catch {}
  }

  // Synchronize with server so mobile and desktop share the exact same Supabase connection
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`;
    }

    const res = await fetch('/api/supabase-config', {
      method: 'POST',
      headers,
      body: JSON.stringify({ url: customUrl, anonKey: customKey }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        savedLocally: true,
        syncedToServer: false,
        message:
          payload?.error ||
          'Credenciais salvas localmente, mas não foi possível sincronizar no servidor.',
      };
    }

    return {
      savedLocally: true,
      syncedToServer: true,
      message:
        payload?.message ||
        'Credenciais salvas e sincronizadas no servidor com sucesso.',
    };
  } catch {
    return {
      savedLocally: true,
      syncedToServer: false,
      message: 'Credenciais salvas localmente neste navegador.',
    };
  }
}

export function getSupabaseClient(): SupabaseClient | null {
  if (supabaseInstance) return supabaseInstance;

  const { url, anonKey, isConfigured } = getSupabaseCredentials();
  if (!isConfigured) return null;

  try {
    supabaseInstance = createClient(url, anonKey, {
      auth: {
        storage: typeof window !== 'undefined' ? window.sessionStorage : undefined,
        persistSession: true,
        autoRefreshToken: true,
      },
    });
    return supabaseInstance;
  } catch (err) {
    console.error('Failed to initialize Supabase client:', err);
    return null;
  }
}

export async function testSupabaseConnection(): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      success: false,
      message: 'Supabase não está configurado. Insira a URL e a Anon Key nas configurações.',
    };
  }

  try {
    const { error } = await client.from('categories').select('count', { count: 'exact', head: true });
    if (error && error.code !== 'PGRST116') {
      // If error relates to table not existing yet or auth
      return {
        success: false,
        message: `Conexão atingida, mas ocorreu erro no banco: ${error.message} (Verifique se executou a migração SQL no Supabase).`,
      };
    }
    return {
      success: true,
      message: 'Conexão com o Supabase estabelecida com sucesso!',
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      success: false,
      message: `Falha ao conectar: ${msg}`,
    };
  }
}
