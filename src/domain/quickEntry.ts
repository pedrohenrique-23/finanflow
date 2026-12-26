import { Category, PaymentMethod } from './types';
import { LearnedCategoryRule, normalizeText, suggestCategoryId } from '../services/categoryRules';
import { addMonthsToYearMonth, getTodayDateStr } from './finance';

export interface ParsedQuickEntry {
  type: 'income' | 'expense';
  description: string;
  amountCents: number;
  date: string;
  paymentMethod: PaymentMethod;
  status: 'completed' | 'pending';
  categoryId: string;
}

const INCOME_MARKERS = [
  'recebi', 'ganhei', 'entrou', 'entrada', 'salario', 'salário', 'freelance', 'freela',
  'venda', 'vendi', 'reembolso', 'rendimento', 'dividendo', 'provento', 'deposito', 'depósito',
  'pix recebido', 'cashback', 'faturei', 'lucrei',
];

const EXPENSE_MARKERS = [
  'gastei', 'paguei', 'comprei', 'saiu', 'saida', 'saída', 'despesa', 'conta', 'boleto',
  'fatura', 'aluguel', 'pix enviado', 'transferi', 'parcelei', 'assinatura', 'mercado',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

export function parseBrazilianAmountToCents(raw: string): number {
  const cleaned = raw.replace(/[R$\s]/gi, '').trim();
  if (!cleaned) return 0;

  let normalized = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(',', '.');
  }

  const num = Number.parseFloat(normalized);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

/**
 * Parses a natural Portuguese quick-entry sentence purely in the browser.
 * Examples:
 * - "Gastei 45,90 no Uber no crédito hoje"
 * - "Recebi R$ 3.500,00 de salário dia 05"
 * - "Paguei 120,50 conta de luz ontem"
 */
export function parseQuickEntry(params: {
  text: string;
  categories: Category[];
  learnedRules?: LearnedCategoryRule[];
  referenceDateStr?: string;
  defaultType?: 'income' | 'expense';
}): ParsedQuickEntry | null {
  const {
    text,
    categories,
    learnedRules = [],
    referenceDateStr = getTodayDateStr(),
    defaultType = 'expense',
  } = params;

  const trimmed = String(text || '').trim();
  if (!trimmed) return null;

  const norm = normalizeText(trimmed);

  // 1. Detect type
  let type: 'income' | 'expense' = defaultType;
  const hasIncome = INCOME_MARKERS.some((kw) => norm.includes(normalizeText(kw)));
  const hasExpense = EXPENSE_MARKERS.some((kw) => norm.includes(normalizeText(kw)));
  if (hasIncome && !hasExpense) type = 'income';
  else if (hasExpense && !hasIncome) type = 'expense';

  // 2. Detect status
  const status: 'completed' | 'pending' =
    /\b(pendente|a pagar|a receber|agendado|vence|vencimento|previsto|amanha)\b/.test(norm)
      ? 'pending'
      : 'completed';

  // 3. Detect payment method
  let paymentMethod: PaymentMethod = 'account';
  if (/\b(credito|cartao|nubank|inter|itau|bradesco|c6)\b/.test(norm) && type === 'expense' && /\b(credito|cartao)\b/.test(norm)) {
    paymentMethod = 'credit_card';
  } else if (/\b(dinheiro|especie|nota|moeda)\b/.test(norm)) {
    paymentMethod = 'cash';
  } else if (/\b(pix|conta|debito|transferencia|ted|boleto)\b/.test(norm)) {
    paymentMethod = 'account';
  }

  // 4. Detect date and remove date token before parsing amount
  let working = trimmed;
  let date = referenceDateStr;

  const fullDateMatch = working.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (fullDateMatch) {
    const day = Number.parseInt(fullDateMatch[1], 10);
    const month = Number.parseInt(fullDateMatch[2], 10);
    const yearRaw = fullDateMatch[3];
    const refYear = Number.parseInt(referenceDateStr.slice(0, 4), 10);
    const year = yearRaw
      ? yearRaw.length === 2
        ? 2000 + Number.parseInt(yearRaw, 10)
        : Number.parseInt(yearRaw, 10)
      : refYear;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      date = `${year}-${pad2(month)}-${pad2(day)}`;
      working = working.replace(fullDateMatch[0], ' ');
    }
  } else {
    const dayMatch = working.match(/\bdia\s+(\d{1,2})\b/i);
    if (dayMatch) {
      const day = Number.parseInt(dayMatch[1], 10);
      if (day >= 1 && day <= 31) {
        const ym = referenceDateStr.slice(0, 7);
        const [y, m] = ym.split('-').map(Number);
        const maxDay = new Date(y, m, 0).getDate();
        date = `${ym}-${pad2(Math.min(day, maxDay))}`;
        working = working.replace(dayMatch[0], ' ');
      }
    } else if (/\banteontem\b/i.test(working)) {
      date = addDays(referenceDateStr, -2);
      working = working.replace(/\banteontem\b/gi, ' ');
    } else if (/\bontem\b/i.test(working)) {
      date = addDays(referenceDateStr, -1);
      working = working.replace(/\bontem\b/gi, ' ');
    } else if (/(?:^|\s)amanh[ãa](?=$|[\s,.;:!?\-])/i.test(working)) {
      date = addDays(referenceDateStr, 1);
      working = working.replace(/(^|\s)amanh[ãa](?=$|[\s,.;:!?\-])/gi, '$1 ');
    } else if (/\bhoje\b/i.test(working)) {
      date = referenceDateStr;
      working = working.replace(/\bhoje\b/gi, ' ');
    } else if (/\bpr[oó]ximo m[eê]s\b/i.test(working)) {
      const nextYm = addMonthsToYearMonth(referenceDateStr.slice(0, 7), 1);
      date = `${nextYm}-01`;
      working = working.replace(/\bpr[oó]ximo m[eê]s\b/gi, ' ');
    }
  }

  // 5. Extract monetary value (prioritize R$ prefix or decimal numbers)
  const amountMatches = [
    ...working.matchAll(/(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{1,2}|\d+,\d{1,2}|\d+\.\d{2}|\d+)\b/gi),
  ];

  let amountCents = 0;
  let matchedAmountToken = '';

  const preferred =
    amountMatches.find((m) => m[0].toLowerCase().includes('r$') || m[1].includes(',') || m[1].includes('.')) ||
    amountMatches[0];

  if (preferred) {
    amountCents = parseBrazilianAmountToCents(preferred[1]);
    matchedAmountToken = preferred[0];
  }

  if (amountCents <= 0) {
    return null;
  }

  // 6. Clean description
  let desc = working.replace(matchedAmountToken, ' ');
  desc = desc
    .replace(/\b(gastei|paguei|comprei|recebi|ganhei|faturei|lucrei|vendi|entrou|saiu|pendente|a pagar|a receber|agendado|reais|real|conto|no credito|no crédito|em credito|em crédito|credito|crédito|no cartao|no cartão|cartao|cartão|no debito|no débito|debito|débito|no pix|via pix|pix|em dinheiro|no dinheiro|dinheiro|especie|espécie|na conta|conta corrente)\b/gi, ' ')
    .replace(/\b(de|do|da|dos|das|no|na|nos|nas|em|com|por|para|pela|pelo)\b/gi, ' ')
    .replace(/[-–—,:;.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!desc) {
    desc = type === 'income' ? 'Receita rápida' : 'Despesa rápida';
  } else {
    desc = desc.charAt(0).toUpperCase() + desc.slice(1);
  }

  // 7. Suggest category using learned rules + keywords
  const categoryId = suggestCategoryId({
    description: `${desc} ${trimmed}`,
    type,
    categories,
    learnedRules,
  });

  return {
    type,
    description: desc,
    amountCents,
    date,
    paymentMethod,
    status,
    categoryId,
  };
}
