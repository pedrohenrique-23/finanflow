import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Default from environment variables
const env: Partial<ImportMetaEnv> = import.meta.env ?? {}; // indefinido fora do Vite (testes)
const envUrl = env.VITE_SUPABASE_URL || '';
const envKey = env.VITE_SUPABASE_ANON_KEY || '';

let customUrl = localStorage.getItem('finanflow_supabase_url') || envUrl;
let customKey = localStorage.getItem('finanflow_supabase_anon_key') || envKey;

let supabaseInstance: SupabaseClient | null = null;

export function getSupabaseCredentials() {
  return {
    url: customUrl,
    anonKey: customKey,
    isConfigured: Boolean(customUrl && customKey && !customUrl.includes('your-project')),
  };
}

/** A service_role key bypasses RLS and must never be stored in the browser. */
function isSecretKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  try {
    const payload = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).role === 'service_role';
  } catch {
    return false;
  }
}

/** Saves the project credentials in this browser only. */
export function saveSupabaseCredentials(url: string, anonKey: string): { success: boolean; message: string } {
  if (url.trim() && !/^https?:\/\/[^\s/]+/.test(url.trim())) {
    return { success: false, message: 'URL do projeto Supabase inválida.' };
  }
  if (isSecretKey(anonKey.trim())) {
    return { success: false, message: 'Esta é uma chave secreta (service_role). Use apenas a chave anon pública.' };
  }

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
  return { success: true, message: 'Credenciais salvas neste navegador.' };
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
