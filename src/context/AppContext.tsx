import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Category,
  CreditCard,
  CreditCardPurchase,
  DashboardMetrics,
  Installment,
  Investment,
  InvestmentMovement,
  InvestmentMovementType,
  Invoice,
  InvoicePayment,
  MonthlyBudget,
  Profile,
  RecurringOccurrence,
  RecurringRule,
  Transaction,
} from '../domain/types';
import { applyMovementToInvestment } from '../domain/investments';
import {
  addMonthsToYearMonth,
  applyInvoiceCycleFix as computeInvoiceCycleFix,
  calculateMonthlyMetrics,
  confirmOccurrences,
  deriveInvoices,
  OccurrenceConfirmation,
  deriveTransactionStatus,
  formatCurrencyBRL,
  getTodayDateStr,
  toCents,
} from '../domain/finance';
import {
  AppDataState,
  DataRepository,
  loadLocalState,
  saveLocalEntity,
  adoptLegacyLocalData,
  flushPendingSync,
  onOtherTabChange,
  removeLegacyStoredPasswords,
  isCloudUserId,
} from '../services/dataRepository';
import { getSupabaseClient, getSupabaseCredentials } from '../services/supabase';
import {
  INACTIVITY_CHECK_INTERVAL_MS,
  SESSION_EXPIRED_MESSAGE,
  SESSION_USER_KEY,
  clearSessionStorage,
  getLastActivityTimestamp,
  isSessionInactive,
  purgeLegacyPersistentAuth,
  readSessionUser,
  touchSessionActivity,
  writeSessionUser,
} from '../services/sessionSecurity';
import { learnCategoryRules } from '../services/categoryRules';

interface AuthUser {
  id: string;
  email: string;
  displayName: string;
}

interface AppContextType {
  user: AuthUser | null;
  profile: Profile;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  selectedYearMonth: string;
  setSelectedYearMonth: (ym: string) => void;
  categories: Category[];
  creditCards: CreditCard[];
  purchases: CreditCardPurchase[];
  transactions: Transaction[];
  installments: Installment[];
  invoices: Invoice[];
  invoicePayments: InvoicePayment[];
  recurringRules: RecurringRule[];
  recurringOccurrences: RecurringOccurrence[];
  budgets: MonthlyBudget[];
  investments: Investment[];
  investmentMovements: InvestmentMovement[];
  metrics: DashboardMetrics;
  isSupabaseActive: boolean;
  isOnboarded: boolean;
  sessionExpiredMessage: string | null;
  clearSessionExpiredMessage: () => void;
  completeOnboarding: (updates?: Partial<Profile>) => Promise<void>;
  login: (email: string, pass: string) => Promise<{ success: boolean; error?: string }>;
  register: (email: string, pass: string, name?: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  updateProfile: (profile: Partial<Profile>) => Promise<void>;
  updateUserCredentials: (params: {
    displayName?: string;
    newPassword?: string;
  }) => Promise<{ success: boolean; error?: string; message?: string }>;
  addTransaction: (tx: Omit<Transaction, 'id' | 'user_id'>) => Promise<void>;
  addTransactionsBatch: (txs: Array<Omit<Transaction, 'id' | 'user_id'>>) => Promise<number>;
  updateTransaction: (tx: Transaction) => Promise<void>;
  deleteTransaction: (id: string) => Promise<void>;
  addCard: (card: Omit<CreditCard, 'id' | 'user_id'>) => Promise<void>;
  updateCard: (card: CreditCard) => Promise<void>;
  addPurchase: (params: {
    cardId: string;
    description: string;
    totalAmountCents: number;
    purchaseDate: string;
    categoryId: string;
    installmentsCount: number;
    notes?: string;
  }) => Promise<void>;
  updatePurchase: (params: {
    purchaseId: string;
    cardId?: string;
    description: string;
    totalAmountCents: number;
    purchaseDate: string;
    categoryId: string;
    installmentsCount: number;
    notes?: string;
  }) => Promise<void>;
  deletePurchase: (purchaseId: string) => Promise<void>;
  payInvoice: (invoice: Invoice, amountCents: number, paymentDate: string, notes?: string) => Promise<void>;
  applyInvoiceCycleFix: (cardIds: string[]) => Promise<void>;
  addCategory: (cat: Omit<Category, 'id' | 'user_id' | 'is_default' | 'is_archived'>) => Promise<void>;
  updateCategory: (cat: Category) => Promise<void>;
  archiveCategory: (catId: string, replacementCatId?: string) => Promise<void>;
  addRecurringRule: (rule: Omit<RecurringRule, 'id' | 'user_id'>) => Promise<void>;
  updateRecurringRule: (rule: RecurringRule) => Promise<void>;
  deleteRecurringRule: (ruleId: string) => Promise<void>;
  confirmRecurringOccurrences: (items: OccurrenceConfirmation[]) => Promise<void>;
  dismissRecurringOccurrence: (item: OccurrenceConfirmation) => Promise<void>;
  saveBudget: (categoryId: string, yearMonth: string, limitCents: number) => Promise<void>;
  copyPreviousMonthBudgets: (currentYm: string) => Promise<number>;
  addInvestment: (
    inv: Omit<Investment, 'id' | 'user_id' | 'is_archived' | 'created_at' | 'updated_at'>,
    options?: { debitFromAccount?: boolean; entryDate?: string }
  ) => Promise<void>;
  updateInvestment: (inv: Investment) => Promise<void>;
  deleteInvestment: (investmentId: string) => Promise<void>;
  addInvestmentMovement: (params: {
    investmentId: string;
    type: InvestmentMovementType;
    amountCents: number;
    date: string;
    quantityDelta?: number;
    reinvested?: boolean;
    notes?: string;
    reflectInAccount?: boolean;
  }) => Promise<void>;
  deleteInvestmentMovement: (movementId: string) => Promise<void>;
  reloadAllData: () => Promise<void>;
}

const getPersistedDisplayName = (userId: string, email: string, fallback: string): string => {
  try {
    const byId = localStorage.getItem(`finanflow_display_name_${userId}`);
    if (byId && byId.trim()) return byId.trim();

    const byEmail = localStorage.getItem(`finanflow_display_name_${email.toLowerCase()}`);
    if (byEmail && byEmail.trim()) return byEmail.trim();

    const raw = localStorage.getItem('finanflow_registered_accounts');
    if (raw) {
      const map = JSON.parse(raw);
      if (map[userId]?.displayName?.trim()) return map[userId].displayName.trim();
      if (map[email.toLowerCase()]?.displayName?.trim()) return map[email.toLowerCase()].displayName.trim();
    }

    const localProfileRaw = localStorage.getItem(`finanflow_data_${userId}_profile`);
    if (localProfileRaw) {
      const parsed = JSON.parse(localProfileRaw);
      if (parsed?.display_name && parsed.display_name !== 'Usuário FinanFlow' && parsed.display_name.trim()) {
        return parsed.display_name.trim();
      }
    }
  } catch {}
  return fallback;
};

const AppContext = createContext<AppContextType | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const todayYm = getTodayDateStr().substring(0, 7);
  const [selectedYearMonth, setSelectedYearMonth] = useState<string>(todayYm);

  const initialSessionState = useMemo(() => {
    try {
      purgeLegacyPersistentAuth(window.localStorage);
      const { user: storedUser, expired } = readSessionUser<AuthUser>(window.sessionStorage);
      if (
        storedUser &&
        storedUser.id &&
        storedUser.email &&
        (isCloudUserId(storedUser.id) || storedUser.id === 'demo_user')
      ) {
        const resolvedName = getPersistedDisplayName(
          storedUser.id,
          storedUser.email,
          storedUser.displayName || 'Usuário'
        );
        return { user: { ...storedUser, displayName: resolvedName } as AuthUser, expired: false };
      }
      return { user: null, expired };
    } catch {
      return { user: null, expired: false };
    }
  }, []);

  // Authentication State: Stored in sessionStorage so closing browser/restarting PC requires new login
  const [user, setUser] = useState<AuthUser | null>(() => initialSessionState.user);
  const [sessionExpiredMessage, setSessionExpiredMessage] = useState<string | null>(() =>
    initialSessionState.expired ? SESSION_EXPIRED_MESSAGE : null
  );
  const logoutInProgressRef = useRef(false);

  // Pre-load local state synchronously to prevent modal flickering on page refresh
  const initialLocalState = useMemo(() => {
    const userId = user?.id || 'guest';
    return loadLocalState(userId);
  }, [user?.id]);

  const [theme, setTheme] = useState<'dark' | 'light'>(() => initialLocalState.profile.theme || 'dark');

  // Core Data States initialized synchronously from local state
  const [profile, setProfile] = useState<Profile>(() => initialLocalState.profile);
  const [categories, setCategories] = useState<Category[]>(() => initialLocalState.categories);
  const [creditCards, setCreditCards] = useState<CreditCard[]>(() => initialLocalState.creditCards);
  const [purchases, setPurchases] = useState<CreditCardPurchase[]>(() => initialLocalState.purchases);
  const [installments, setInstallments] = useState<Installment[]>(() => initialLocalState.installments);
  const [invoices, setInvoices] = useState<Invoice[]>(() => initialLocalState.invoices);
  const [invoicePayments, setInvoicePayments] = useState<InvoicePayment[]>(() => initialLocalState.invoicePayments);
  const [transactions, setTransactions] = useState<Transaction[]>(() => initialLocalState.transactions);
  const [recurringRules, setRecurringRules] = useState<RecurringRule[]>(() => initialLocalState.recurringRules);
  const [recurringOccurrences, setRecurringOccurrences] = useState<RecurringOccurrence[]>(() => initialLocalState.recurringOccurrences);
  const [budgets, setBudgets] = useState<MonthlyBudget[]>(() => initialLocalState.budgets);
  const [investments, setInvestments] = useState<Investment[]>(() => initialLocalState.investments);
  const [investmentMovements, setInvestmentMovements] = useState<InvestmentMovement[]>(
    () => initialLocalState.investmentMovements
  );

  // Dedicated persistent flag for onboarding status
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useState<boolean>(() => {
    try {
      const userId = user?.id || 'guest';
      if (localStorage.getItem(`finanflow_onboarding_completed_${userId}`) === 'true') return true;
      if (initialLocalState.profile.onboarding_completed) return true;
      if (initialLocalState.profile.initial_balance_cents > 0 || initialLocalState.transactions.length > 0) return true;
    } catch {}
    return false;
  });

  useEffect(removeLegacyStoredPasswords, []);

  // Apply theme to DOM
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Valida a sessão do Supabase: se ela expirou ou foi encerrada, volta para a tela de login
  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!user) {
      if (supabase && initialSessionState.expired) {
        supabase.auth.signOut().catch(() => {});
      }
      return;
    }
    if (!isCloudUserId(user.id) || !supabase) return;

    supabase.auth.getSession().then(({ data }) => {
      if (data.session?.user.id !== user.id) {
        clearSessionStorage(window.sessionStorage, window.localStorage);
        setUser(null);
      }
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        clearSessionStorage(window.sessionStorage, window.localStorage);
        setUser(null);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, [user?.id, initialSessionState.expired]);

  const isCurrentUser = (userId: string): boolean => {
    try {
      return JSON.parse(window.sessionStorage.getItem(SESSION_USER_KEY) || 'null')?.id === userId;
    } catch {
      return false;
    }
  };

  // Load all data for current user
  const reloadAllData = async (target: AuthUser | null = user) => {
    if (!target) return;
    const user = target;
    const data = await DataRepository.loadAll(user.id, user.email);
    if (!isCurrentUser(user.id)) return; // saiu ou trocou de conta durante a busca
    showData(user, data);
  };

  const showData = (user: AuthUser, data: AppDataState) => {
    if (data.profile.onboarding_completed || localStorage.getItem(`finanflow_onboarding_completed_${user.id}`) === 'true') {
      setHasCompletedOnboarding(true);
    }

    const resolvedName = getPersistedDisplayName(
      user.id,
      user.email,
      user.displayName || data.profile.display_name || 'Usuário'
    );

    const syncedProfile: Profile = {
      ...data.profile,
      display_name: resolvedName,
    };

    setProfile(syncedProfile);
    setTheme(data.profile.theme || 'dark');
    setCategories(data.categories);
    setCreditCards(data.creditCards);
    setPurchases(data.purchases);
    setInstallments(data.installments);
    setInvoices(data.invoices);
    setInvoicePayments(data.invoicePayments);
    setTransactions(data.transactions);
    setRecurringRules(data.recurringRules);
    setRecurringOccurrences(data.recurringOccurrences);
    setBudgets(data.budgets);
    setInvestments(data.investments);
    setInvestmentMovements(data.investmentMovements);

    if (user.displayName !== resolvedName) {
      const updatedUser: AuthUser = { ...user, displayName: resolvedName };
      setUser(updatedUser);
      writeSessionUser(window.sessionStorage, updatedUser);
    }
  };

  // Sincronização contínua: recarrega do Supabase ao trocar de usuário, ao voltar para a aba/app,
  // ao reconectar à internet e a cada 30s
  useEffect(() => {
    reloadAllData();

    if (!user) return;

    const handleFocus = () => {
      reloadAllData();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') reloadAllData();
    };
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    const interval = setInterval(() => {
      reloadAllData();
    }, 30000);

    const unsubscribeTabs = onOtherTabChange(user.id, () => {
      if (isCurrentUser(user.id)) showData(user, loadLocalState(user.id));
    });

    return () => {
      unsubscribeTabs();
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(interval);
    };
  }, [user?.id, user?.email]);

  // Derive Invoice records from Installments
  const derivedInvoices = useMemo(
    () => deriveInvoices({ userId: user?.id || 'demo', installments, creditCards, invoicePayments }),
    [installments, creditCards, invoicePayments, user?.id]
  );

  // Compute metrics for the selected month
  const metrics = useMemo(() => {
    return calculateMonthlyMetrics({
      yearMonth: selectedYearMonth,
      initialBalanceCents: profile.initial_balance_cents,
      transactions,
      installments,
      invoices: derivedInvoices,
      invoicePayments,
      referenceDateStr: getTodayDateStr(),
    });
  }, [selectedYearMonth, profile.initial_balance_cents, transactions, installments, derivedInvoices, invoicePayments]);

  const toggleTheme = () => {
    const nextTheme: 'dark' | 'light' = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    const updated: Profile = { ...profile, theme: nextTheme };
    setProfile(updated);
    if (user) {
      DataRepository.saveProfile(updated);
    }
  };

  const updateProfile = async (updates: Partial<Profile>) => {
    const updated = { ...profile, ...updates };
    setProfile(updated);

    if (updates.display_name && updates.display_name.trim() && user) {
      const nextName = updates.display_name.trim();
      const updatedUser: AuthUser = {
        ...user,
        displayName: nextName,
      };
      setUser(updatedUser);
      writeSessionUser(window.sessionStorage, updatedUser);
      try {
        localStorage.setItem(`finanflow_display_name_${user.id}`, nextName);
        localStorage.setItem(`finanflow_display_name_${user.email.toLowerCase()}`, nextName);
        const raw = localStorage.getItem('finanflow_registered_accounts');
        const map = raw ? JSON.parse(raw) : {};
        map[user.id] = { id: user.id, email: user.email, displayName: nextName };
        map[user.email.toLowerCase()] = { id: user.id, email: user.email, displayName: nextName };
        localStorage.setItem('finanflow_registered_accounts', JSON.stringify(map));
      } catch {}
    }

    if (user) {
      await DataRepository.saveProfile(updated);
    }
  };

  const updateUserCredentials = async (params: {
    displayName?: string;
    newPassword?: string;
  }): Promise<{ success: boolean; error?: string; message?: string }> => {
    if (!user) {
      return { success: false, error: 'Usuário não está autenticado.' };
    }

    const trimmedName = params.displayName?.trim();
    const newPassword = params.newPassword?.trim();

    if (newPassword && newPassword.length < 6) {
      return { success: false, error: 'A nova senha deve ter no mínimo 6 caracteres.' };
    }

    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        if (sessionData.session) {
          const updatePayload: { password?: string; data?: { full_name?: string } } = {};
          if (newPassword) {
            updatePayload.password = newPassword;
          }
          if (trimmedName) {
            updatePayload.data = { full_name: trimmedName };
          }

          if (Object.keys(updatePayload).length > 0) {
            const { error } = await supabase.auth.updateUser(updatePayload);
            if (error) {
              return { success: false, error: error.message };
            }
          }
        }
      } catch (err: any) {
        console.warn('Supabase updateUser error, updating local state:', err);
      }
    }

    // Synchronize local state and storage
    const nextDisplayName = trimmedName || user.displayName;
    const updatedUser: AuthUser = {
      ...user,
      displayName: nextDisplayName,
    };
    setUser(updatedUser);
    writeSessionUser(window.sessionStorage, updatedUser);

    // Save persistent keys for future sessions
    try {
      localStorage.setItem(`finanflow_display_name_${user.id}`, nextDisplayName);
      localStorage.setItem(`finanflow_display_name_${user.email.toLowerCase()}`, nextDisplayName);
      const raw = localStorage.getItem('finanflow_registered_accounts');
      const map = raw ? JSON.parse(raw) : {};
      map[user.id] = { id: user.id, email: user.email, displayName: nextDisplayName };
      map[user.email.toLowerCase()] = { id: user.id, email: user.email, displayName: nextDisplayName };
      localStorage.setItem('finanflow_registered_accounts', JSON.stringify(map));
    } catch {}

    const updatedProfile: Profile = {
      ...profile,
      display_name: nextDisplayName,
    };
    setProfile(updatedProfile);
    await DataRepository.saveProfile(updatedProfile);

    return {
      success: true,
      message: newPassword
        ? 'Dados do perfil e senha atualizados com sucesso!'
        : 'Nome de exibição atualizado com sucesso!',
    };
  };

  const rememberAccount = (u: AuthUser) => {
    try {
      touchSessionActivity(window.sessionStorage, Date.now(), 0);
      writeSessionUser(window.sessionStorage, u);
      localStorage.setItem(`finanflow_display_name_${u.id}`, u.displayName);
      localStorage.setItem(`finanflow_display_name_${u.email.toLowerCase()}`, u.displayName);
      const raw = localStorage.getItem('finanflow_registered_accounts');
      const map = raw ? JSON.parse(raw) : {};
      map[u.id] = { id: u.id, email: u.email, displayName: u.displayName };
      localStorage.setItem('finanflow_registered_accounts', JSON.stringify(map));
    } catch {}
  };

  const translateAuthError = (message: string): string => {
    const m = message.toLowerCase();
    if (m.includes('invalid login credentials')) return 'E-mail ou senha incorretos.';
    if (m.includes('email not confirmed')) {
      return 'Seu e-mail ainda não foi confirmado. Abra o link enviado para sua caixa de entrada e tente novamente.';
    }
    if (m.includes('already registered')) return 'Este e-mail já possui conta. Use a aba Entrar.';
    if (m.includes('password should be at least')) return 'A senha deve ter no mínimo 6 caracteres.';
    if (m.includes('rate limit')) return 'Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.';
    return message;
  };

  const startSession = async (u: AuthUser) => {
    setSessionExpiredMessage(null);
    // Para usuários locais (demo), adota imediatamente; para usuários na nuvem (Supabase),
    // DataRepository.loadAll decide se a conta na nuvem está vazia antes de migrar dados legados.
    if (!isCloudUserId(u.id)) {
      adoptLegacyLocalData(u.id, u.email);
    }
    rememberAccount(u);
    setUser(u);
    await reloadAllData(u);
  };

  const login = async (email: string, pass: string): Promise<{ success: boolean; error?: string }> => {
    const trimmedEmail = email.trim().toLowerCase();
    setSessionExpiredMessage(null);

    // Conta de demonstração: fica apenas neste aparelho
    if (trimmedEmail === 'demo@finanflow.app') {
      const resolvedName = getPersistedDisplayName('demo_user', 'demo@finanflow.app', 'Pedro Silva');
      const u: AuthUser = {
        id: 'demo_user',
        email: 'demo@finanflow.app',
        displayName: resolvedName,
      };
      touchSessionActivity(window.sessionStorage, Date.now(), 0);
      writeSessionUser(window.sessionStorage, u);
      setUser(u);
      await reloadAllData(u);
      return { success: true };
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        success: false,
        error: 'Banco de dados não configurado. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.',
      };
    }

    const { data, error } = await supabase.auth.signInWithPassword({ email: trimmedEmail, password: pass });
    if (error || !data.user) {
      return { success: false, error: translateAuthError(error?.message || 'Falha ao autenticar.') };
    }

    const u: AuthUser = {
      id: data.user.id,
      email: data.user.email || trimmedEmail,
      displayName: getPersistedDisplayName(
        data.user.id,
        trimmedEmail,
        data.user.user_metadata?.full_name || trimmedEmail.split('@')[0]
      ),
    };
    await startSession(u);
    return { success: true };
  };

  const register = async (email: string, pass: string, name?: string): Promise<{ success: boolean; error?: string }> => {
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedName = name?.trim() || trimmedEmail.split('@')[0];

    const supabase = getSupabaseClient();
    if (!supabase) {
      return {
        success: false,
        error: 'Banco de dados não configurado. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.',
      };
    }

    const { data, error } = await supabase.auth.signUp({
      email: trimmedEmail,
      password: pass,
      options: { data: { full_name: trimmedName } },
    });
    if (error) {
      return { success: false, error: translateAuthError(error.message) };
    }
    // Supabase devolve um usuário sem identidades quando o e-mail já está cadastrado
    if (data.user && data.user.identities && data.user.identities.length === 0) {
      return { success: false, error: 'Este e-mail já possui conta. Use a aba Entrar.' };
    }
    if (!data.session || !data.user) {
      return {
        success: false,
        error: 'Conta criada! Enviamos um link de confirmação para o seu e-mail. Confirme e depois entre pela aba Entrar.',
      };
    }

    const u: AuthUser = { id: data.user.id, email: data.user.email || trimmedEmail, displayName: trimmedName };
    await startSession(u);
    return { success: true };
  };

  const performLogout = useCallback(
    async (reason: 'manual' | 'inactivity') => {
      if (logoutInProgressRef.current) return;
      logoutInProgressRef.current = true;
      try {
        if (user && isCloudUserId(user.id)) {
          await flushPendingSync(user.id);
        }
        const supabase = getSupabaseClient();
        if (supabase) {
          try {
            await supabase.auth.signOut();
          } catch {}
        }
        clearSessionStorage(window.sessionStorage, window.localStorage);
        setSessionExpiredMessage(reason === 'inactivity' ? SESSION_EXPIRED_MESSAGE : null);
        setUser(null);
      } finally {
        logoutInProgressRef.current = false;
      }
    },
    [user?.id]
  );

  const logout = useCallback(() => performLogout('manual'), [performLogout]);

  const clearSessionExpiredMessage = useCallback(() => {
    setSessionExpiredMessage(null);
  }, []);

  // Encerramento automático após 30 minutos de inatividade (incluindo retorno após suspender PC/aba)
  useEffect(() => {
    if (!user) return;

    touchSessionActivity(window.sessionStorage, Date.now(), 0);

    const checkInactivity = () => {
      const last = getLastActivityTimestamp(window.sessionStorage);
      if (isSessionInactive(last, Date.now())) {
        void performLogout('inactivity');
        return true;
      }
      return false;
    };

    const handleUserActivity = () => {
      if (!checkInactivity()) {
        touchSessionActivity(window.sessionStorage, Date.now());
      }
    };

    const handleWakeOrFocus = () => {
      if (document.visibilityState === 'hidden') return;
      if (!checkInactivity()) {
        touchSessionActivity(window.sessionStorage, Date.now());
      }
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'scroll',
      'click',
    ];
    for (const evt of activityEvents) {
      window.addEventListener(evt, handleUserActivity, { passive: true });
    }
    window.addEventListener('focus', handleWakeOrFocus);
    document.addEventListener('visibilitychange', handleWakeOrFocus);

    const interval = setInterval(() => {
      checkInactivity();
    }, INACTIVITY_CHECK_INTERVAL_MS);

    return () => {
      for (const evt of activityEvents) {
        window.removeEventListener(evt, handleUserActivity);
      }
      window.removeEventListener('focus', handleWakeOrFocus);
      document.removeEventListener('visibilitychange', handleWakeOrFocus);
      clearInterval(interval);
    };
  }, [user?.id, performLogout]);

  const addTransaction = async (txData: Omit<Transaction, 'id' | 'user_id'>) => {
    if (!user) return;
    const newTx: Transaction = {
      ...txData,
      id: `tx_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      user_id: user.id,
    };
    const updated = await DataRepository.saveTransaction(user.id, newTx, transactions);
    setTransactions(updated);
    if ((newTx.type === 'income' || newTx.type === 'expense') && !newTx.is_invoice_payment && newTx.category_id) {
      learnCategoryRules(user.id, [
        { description: newTx.description, categoryId: newTx.category_id, type: newTx.type },
      ]);
    }
  };

  const addTransactionsBatch = async (txsData: Array<Omit<Transaction, 'id' | 'user_id'>>): Promise<number> => {
    if (!user || txsData.length === 0) return 0;
    const now = Date.now();
    const newTxs: Transaction[] = txsData.map((txData, idx) => ({
      ...txData,
      id: `tx_${now}_${idx}_${Math.random().toString(36).substring(2, 6)}`,
      user_id: user.id,
    }));
    const updated = await DataRepository.saveTransactionsBatch(user.id, newTxs, transactions);
    setTransactions(updated);
    const rulesToLearn = newTxs
      .filter(
        (tx): tx is Transaction & { type: 'income' | 'expense' } =>
          (tx.type === 'income' || tx.type === 'expense') && !tx.is_invoice_payment && Boolean(tx.category_id)
      )
      .map((tx) => ({ description: tx.description, categoryId: tx.category_id, type: tx.type }));
    if (rulesToLearn.length > 0) {
      learnCategoryRules(user.id, rulesToLearn);
    }
    return newTxs.length;
  };

  const updateTransaction = async (tx: Transaction) => {
    if (!user) return;
    const updated = await DataRepository.saveTransaction(user.id, tx, transactions);
    setTransactions(updated);
    if ((tx.type === 'income' || tx.type === 'expense') && !tx.is_invoice_payment && tx.category_id) {
      learnCategoryRules(user.id, [
        { description: tx.description, categoryId: tx.category_id, type: tx.type },
      ]);
    }
  };

  const deleteTransaction = async (id: string) => {
    if (!user) return;
    const updated = await DataRepository.deleteTransaction(user.id, id, transactions);
    setTransactions(updated);
  };

  const addCard = async (cardData: Omit<CreditCard, 'id' | 'user_id'>) => {
    if (!user) return;
    const newCard: CreditCard = {
      ...cardData,
      id: `card_${Date.now()}`,
      user_id: user.id,
    };
    const updated = await DataRepository.saveCard(user.id, newCard, creditCards);
    setCreditCards(updated);
  };

  const updateCard = async (card: CreditCard) => {
    if (!user) return;
    const updated = await DataRepository.saveCard(user.id, card, creditCards);
    setCreditCards(updated);
  };

  const addPurchase = async (params: {
    cardId: string;
    description: string;
    totalAmountCents: number;
    purchaseDate: string;
    categoryId: string;
    installmentsCount: number;
    notes?: string;
  }) => {
    if (!user) return;
    const card = creditCards.find((c) => c.id === params.cardId);
    if (!card) return;

    const res = await DataRepository.addCreditCardPurchase({
      userId: user.id,
      card,
      description: params.description,
      totalAmountCents: params.totalAmountCents,
      purchaseDate: params.purchaseDate,
      categoryId: params.categoryId,
      installmentsCount: params.installmentsCount,
      notes: params.notes,
      existingPurchases: purchases,
      existingInstallments: installments,
    });

    setPurchases(res.purchases);
    setInstallments(res.installments);
  };

  const updatePurchase = async (params: {
    purchaseId: string;
    cardId?: string;
    description: string;
    totalAmountCents: number;
    purchaseDate: string;
    categoryId: string;
    installmentsCount: number;
    notes?: string;
  }) => {
    if (!user) return;
    const existing = purchases.find((p) => p.id === params.purchaseId);
    if (!existing) return;
    const cardId = params.cardId || existing.card_id;
    const card = creditCards.find((c) => c.id === cardId);
    if (!card) return;

    const res = await DataRepository.updateCreditCardPurchase({
      userId: user.id,
      card,
      purchaseId: params.purchaseId,
      description: params.description,
      totalAmountCents: params.totalAmountCents,
      purchaseDate: params.purchaseDate,
      categoryId: params.categoryId,
      installmentsCount: params.installmentsCount,
      notes: params.notes,
      existingPurchases: purchases,
      existingInstallments: installments,
      existingPayments: invoicePayments,
    });

    setPurchases(res.purchases);
    setInstallments(res.installments);
  };

  const deletePurchase = async (purchaseId: string) => {
    if (!user) return;
    const res = await DataRepository.deleteCreditCardPurchase({
      userId: user.id,
      purchaseId,
      existingPurchases: purchases,
      existingInstallments: installments,
    });

    setPurchases(res.purchases);
    setInstallments(res.installments);
  };

  const payInvoice = async (invoice: Invoice, amountCents: number, paymentDate: string, notes?: string) => {
    if (!user) return;
    const res = await DataRepository.recordInvoicePayment({
      userId: user.id,
      invoice,
      amountCents,
      paymentDate,
      notes,
      existingPayments: invoicePayments,
      existingInvoices: derivedInvoices,
      existingInstallments: installments,
      existingTransactions: transactions,
    });

    setInvoicePayments(res.payments);
    setInvoices(res.invoices);
    setInstallments(res.installments);
    setTransactions(res.transactions);
  };

  const applyInvoiceCycleFix = async (cardIds: string[]) => {
    if (!user) return;
    const res = computeInvoiceCycleFix({
      cardIds,
      creditCards,
      purchases,
      installments,
      invoicePayments,
      transactions,
    });

    setInstallments(saveLocalEntity(user.id, 'installments', res.installments, installments));
    setInvoicePayments(saveLocalEntity(user.id, 'invoicePayments', res.invoicePayments, invoicePayments));
    setTransactions(saveLocalEntity(user.id, 'transactions', res.transactions, transactions));
  };

  const addCategory = async (catData: Omit<Category, 'id' | 'user_id' | 'is_default' | 'is_archived'>) => {
    if (!user) return;
    const newCat: Category = {
      ...catData,
      id: `cat_${Date.now()}`,
      user_id: user.id,
      is_default: false,
      is_archived: false,
    };
    const updated = [...categories, newCat];
    setCategories(saveLocalEntity(user.id, 'categories', updated, categories));
  };

  const updateCategory = async (cat: Category) => {
    if (!user) return;
    const updated = categories.map((c) => (c.id === cat.id ? cat : c));
    setCategories(saveLocalEntity(user.id, 'categories', updated, categories));
  };

  const archiveCategory = async (catId: string, replacementCatId?: string) => {
    if (!user) return;
    const updatedCats = categories.map((c) => (c.id === catId ? { ...c, is_archived: true } : c));
    setCategories(saveLocalEntity(user.id, 'categories', updatedCats, categories));

    if (replacementCatId) {
      const updatedTxs = transactions.map((t) =>
        t.category_id === catId ? { ...t, category_id: replacementCatId } : t
      );
      setTransactions(saveLocalEntity(user.id, 'transactions', updatedTxs, transactions));

      const updatedPurchases = purchases.map((p) =>
        p.category_id === catId ? { ...p, category_id: replacementCatId } : p
      );
      setPurchases(saveLocalEntity(user.id, 'purchases', updatedPurchases, purchases));
    }
  };

  const addRecurringRule = async (ruleData: Omit<RecurringRule, 'id' | 'user_id'>) => {
    if (!user) return;
    const newRule: RecurringRule = {
      ...ruleData,
      id: `rule_${Date.now()}`,
      user_id: user.id,
    };
    const updated = await DataRepository.saveRecurringRule(user.id, newRule, recurringRules);
    setRecurringRules(updated);
  };

  const updateRecurringRule = async (rule: RecurringRule) => {
    if (!user) return;
    const updated = await DataRepository.saveRecurringRule(user.id, rule, recurringRules);
    setRecurringRules(updated);
  };

  const deleteRecurringRule = async (ruleId: string) => {
    if (!user) return;
    const res = await DataRepository.deleteRecurringRule(user.id, ruleId, recurringRules, recurringOccurrences);
    setRecurringRules(res.rules);
    setRecurringOccurrences(res.occurrences);
  };

  // Confirma todas de uma vez: chamadas em sequência leriam o mesmo estado e apagariam as anteriores
  const confirmRecurringOccurrences = async (items: OccurrenceConfirmation[]) => {
    if (!user || items.length === 0) return;
    const res = confirmOccurrences({
      userId: user.id,
      items,
      rules: recurringRules,
      transactions,
      occurrences: recurringOccurrences,
    });

    setTransactions(saveLocalEntity(user.id, 'transactions', res.transactions, transactions));
    setRecurringOccurrences(
      saveLocalEntity(user.id, 'recurringOccurrences', res.occurrences, recurringOccurrences)
    );
  };

  const dismissRecurringOccurrence = async (item: OccurrenceConfirmation) => {
    if (!user) return;
    const newOcc: RecurringOccurrence = {
      id: item.occurrenceId,
      user_id: user.id,
      rule_id: item.ruleId,
      year_month: item.date.substring(0, 7),
      expected_date: item.date,
      amount_cents: item.amountCents,
      status: 'dismissed',
    };

    const updatedOccs = [...recurringOccurrences.filter((o) => o.id !== newOcc.id), newOcc];
    setRecurringOccurrences(saveLocalEntity(user.id, 'recurringOccurrences', updatedOccs, recurringOccurrences));
  };

  const saveBudget = async (categoryId: string, yearMonth: string, limitCents: number) => {
    if (!user) return;
    const existingIndex = budgets.findIndex((b) => b.category_id === categoryId && b.year_month === yearMonth);
    let updated: MonthlyBudget[];
    if (existingIndex >= 0) {
      updated = [...budgets];
      updated[existingIndex] = { ...updated[existingIndex], limit_cents: limitCents };
    } else {
      updated = [
        ...budgets,
        {
          id: `bgt_${categoryId}_${yearMonth}`,
          user_id: user.id,
          category_id: categoryId,
          year_month: yearMonth,
          limit_cents: limitCents,
        },
      ];
    }
    setBudgets(saveLocalEntity(user.id, 'budgets', updated, budgets));
  };

  const copyPreviousMonthBudgets = async (currentYm: string): Promise<number> => {
    if (!user) return 0;
    const prevYm = addMonthsToYearMonth(currentYm, -1);
    const prevBudgets = budgets.filter((b) => b.year_month === prevYm);
    if (prevBudgets.length === 0) return 0;

    let copiedCount = 0;
    let nextBudgets = [...budgets];

    for (const pb of prevBudgets) {
      const alreadyHas = nextBudgets.some((b) => b.category_id === pb.category_id && b.year_month === currentYm);
      if (!alreadyHas) {
        nextBudgets.push({
          id: `bgt_${pb.category_id}_${currentYm}`,
          user_id: user.id,
          category_id: pb.category_id,
          year_month: currentYm,
          limit_cents: pb.limit_cents,
        });
        copiedCount++;
      }
    }

    setBudgets(saveLocalEntity(user.id, 'budgets', nextBudgets, budgets));
    return copiedCount;
  };

  const resolveInvestmentTxCategoryId = (txType: 'income' | 'expense'): string => {
    if (txType === 'income') {
      const yieldCat = categories.find(
        (c) => c.type === 'income' && !c.is_archived && c.name.toLowerCase().includes('rendimento')
      );
      if (yieldCat) return yieldCat.id;
      const anyInc = categories.find((c) => c.type === 'income' && !c.is_archived);
      return anyInc?.id || 'cat_inc_4';
    }
    const otherExp = categories.find(
      (c) => c.type === 'expense' && !c.is_archived && c.name.toLowerCase().includes('outros')
    );
    if (otherExp) return otherExp.id;
    const anyExp = categories.find((c) => c.type === 'expense' && !c.is_archived);
    return anyExp?.id || 'cat_exp_10';
  };

  const addInvestment = async (
    invData: Omit<Investment, 'id' | 'user_id' | 'is_archived' | 'created_at' | 'updated_at'>,
    options?: { debitFromAccount?: boolean; entryDate?: string }
  ) => {
    if (!user) return;
    const nowIso = new Date().toISOString();
    const entryDate = options?.entryDate || getTodayDateStr();
    const newInv: Investment = {
      ...invData,
      id: `inv_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      user_id: user.id,
      is_archived: false,
      created_at: nowIso,
      updated_at: nowIso,
    };

    const updatedInvestments = await DataRepository.saveInvestment(user.id, newInv, investments);
    setInvestments(updatedInvestments);

    if (newInv.invested_amount_cents > 0) {
      let linkedTxId: string | undefined;
      if (options?.debitFromAccount) {
        const txId = `tx_inv_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        const tx: Transaction = {
          id: txId,
          user_id: user.id,
          description: `Aporte: ${newInv.name}`,
          amount_cents: newInv.invested_amount_cents,
          type: 'expense',
          category_id: resolveInvestmentTxCategoryId('expense'),
          date: entryDate,
          status: 'completed',
          payment_method: 'account',
          origin_id: newInv.id,
        };
        const updatedTx = await DataRepository.saveTransaction(user.id, tx, transactions);
        setTransactions(updatedTx);
        linkedTxId = txId;
      }

      const mov: InvestmentMovement = {
        id: `inv_mov_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
        user_id: user.id,
        investment_id: newInv.id,
        type: 'aporte',
        amount_cents: newInv.invested_amount_cents,
        date: entryDate,
        quantity_delta: newInv.quantity,
        notes: 'Aplicação inicial',
        linked_transaction_id: linkedTxId,
        created_at: nowIso,
      };
      const updatedMovements = await DataRepository.saveInvestmentMovement(user.id, mov, investmentMovements);
      setInvestmentMovements(updatedMovements);
    }
  };

  const updateInvestment = async (inv: Investment) => {
    if (!user) return;
    const updated = await DataRepository.saveInvestment(
      user.id,
      { ...inv, updated_at: new Date().toISOString() },
      investments
    );
    setInvestments(updated);
  };

  const deleteInvestment = async (investmentId: string) => {
    if (!user) return;
    const res = await DataRepository.deleteInvestment(user.id, investmentId, investments, investmentMovements);
    setInvestments(res.investments);
    setInvestmentMovements(res.movements);
  };

  const addInvestmentMovement = async (params: {
    investmentId: string;
    type: InvestmentMovementType;
    amountCents: number;
    date: string;
    quantityDelta?: number;
    reinvested?: boolean;
    notes?: string;
    reflectInAccount?: boolean;
  }) => {
    if (!user) return;
    const target = investments.find((i) => i.id === params.investmentId);
    if (!target) return;

    const updatedAsset = applyMovementToInvestment(target, {
      type: params.type,
      amountCents: params.amountCents,
      quantityDelta: params.quantityDelta,
      reinvested: params.reinvested,
    });
    const updatedInvestments = await DataRepository.saveInvestment(user.id, updatedAsset, investments);
    setInvestments(updatedInvestments);

    let linkedTxId: string | undefined;
    if (params.reflectInAccount && params.amountCents > 0 && params.type !== 'ajuste') {
      const txId = `tx_inv_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const isExpense = params.type === 'aporte';
      const labelPrefix =
        params.type === 'aporte'
          ? 'Aporte'
          : params.type === 'resgate'
            ? 'Resgate'
            : 'Rendimento';

      const tx: Transaction = {
        id: txId,
        user_id: user.id,
        description: `${labelPrefix}: ${target.name}`,
        amount_cents: params.amountCents,
        type: isExpense ? 'expense' : 'income',
        category_id: resolveInvestmentTxCategoryId(isExpense ? 'expense' : 'income'),
        date: params.date,
        status: 'completed',
        payment_method: 'account',
        origin_id: target.id,
        notes: params.notes,
      };
      const updatedTx = await DataRepository.saveTransaction(user.id, tx, transactions);
      setTransactions(updatedTx);
      linkedTxId = txId;
    }

    const mov: InvestmentMovement = {
      id: `inv_mov_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      user_id: user.id,
      investment_id: target.id,
      type: params.type,
      amount_cents: params.amountCents,
      date: params.date,
      quantity_delta: params.quantityDelta,
      reinvested: params.reinvested,
      notes: params.notes,
      linked_transaction_id: linkedTxId,
      created_at: new Date().toISOString(),
    };
    const updatedMovements = await DataRepository.saveInvestmentMovement(user.id, mov, investmentMovements);
    setInvestmentMovements(updatedMovements);
  };

  const deleteInvestmentMovement = async (movementId: string) => {
    if (!user) return;
    const updated = await DataRepository.deleteInvestmentMovement(user.id, movementId, investmentMovements);
    setInvestmentMovements(updated);
  };

  const completeOnboarding = async (updates?: Partial<Profile>) => {
    setHasCompletedOnboarding(true);
    const userId = user?.id || 'guest';
    localStorage.setItem(`finanflow_onboarding_completed_${userId}`, 'true');

    const nextName = updates?.display_name?.trim() || profile.display_name;

    const newProfile = {
      ...profile,
      ...(updates || {}),
      display_name: nextName,
      onboarding_completed: true,
    };
    setProfile(newProfile);

    if (user && nextName) {
      const updatedUser: AuthUser = {
        ...user,
        displayName: nextName,
      };
      setUser(updatedUser);
      writeSessionUser(window.sessionStorage, updatedUser);
      try {
        localStorage.setItem(`finanflow_display_name_${user.id}`, nextName);
        localStorage.setItem(`finanflow_display_name_${user.email.toLowerCase()}`, nextName);
        const raw = localStorage.getItem('finanflow_registered_accounts');
        const map = raw ? JSON.parse(raw) : {};
        map[user.id] = { id: user.id, email: user.email, displayName: nextName };
        map[user.email.toLowerCase()] = { id: user.id, email: user.email, displayName: nextName };
        localStorage.setItem('finanflow_registered_accounts', JSON.stringify(map));
      } catch {}
    }

    await DataRepository.saveProfile(newProfile);
  };

  const isSupabaseActive = Boolean(getSupabaseCredentials().isConfigured);
  const isOnboarded = Boolean(
    hasCompletedOnboarding ||
    profile.onboarding_completed ||
    profile.initial_balance_cents > 0 ||
    transactions.length > 0
  );

  return (
    <AppContext.Provider
      value={{
        user,
        profile,
        theme,
        toggleTheme,
        selectedYearMonth,
        setSelectedYearMonth,
        categories,
        creditCards,
        purchases,
        transactions,
        installments,
        invoices: derivedInvoices,
        invoicePayments,
        recurringRules,
        recurringOccurrences,
        budgets,
        investments,
        investmentMovements,
        metrics,
        isSupabaseActive,
        isOnboarded,
        sessionExpiredMessage,
        clearSessionExpiredMessage,
        completeOnboarding,
        login,
        register,
        logout,
        updateProfile,
        updateUserCredentials,
        addTransaction,
        addTransactionsBatch,
        updateTransaction,
        deleteTransaction,
        addCard,
        updateCard,
        addPurchase,
        updatePurchase,
        deletePurchase,
        payInvoice,
        applyInvoiceCycleFix,
        addCategory,
        updateCategory,
        archiveCategory,
        addRecurringRule,
        updateRecurringRule,
        deleteRecurringRule,
        confirmRecurringOccurrences,
        dismissRecurringOccurrence,
        saveBudget,
        copyPreviousMonthBudgets,
        addInvestment,
        updateInvestment,
        deleteInvestment,
        addInvestmentMovement,
        deleteInvestmentMovement,
        reloadAllData,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
