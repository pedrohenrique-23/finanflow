import { Category, PaymentMethod, Transaction } from './types';
import { LearnedCategoryRule, normalizeText, suggestCategoryId } from '../services/categoryRules';
import {
  ImportedTransactionCandidate,
  StatementParseResult,
  cleanDescription,
  markDuplicates,
  parseFlexibleDate,
  parseSignedAmountCents,
} from './statementImport';

export interface PdfTextFragment {
  str: string;
  x: number;
  y: number;
}

const PT_MONTHS: Record<string, string> = {
  jan: '01',
  janeiro: '01',
  fev: '02',
  fevereiro: '02',
  mar: '03',
  marco: '03',
  abr: '04',
  abril: '04',
  mai: '05',
  maio: '05',
  jun: '06',
  junho: '06',
  jul: '07',
  julho: '07',
  ago: '08',
  agosto: '08',
  set: '09',
  setembro: '09',
  out: '10',
  outubro: '10',
  nov: '11',
  novembro: '11',
  dez: '12',
  dezembro: '12',
};

const IGNORED_LINE_PATTERNS = [
  /^saldo\b/,
  /\bsaldo anterior\b/,
  /\bsaldo atual\b/,
  /\bsaldo final\b/,
  /\bsaldo inicial\b/,
  /\bsaldo do dia\b/,
  /\bsaldo disponivel\b/,
  /\bsaldo bloqueado\b/,
  /\bsaldo em conta\b/,
  /\btotal de entradas\b/,
  /\btotal de saidas\b/,
  /\btotal de creditos\b/,
  /\btotal de debitos\b/,
  /\btotal da fatura\b/,
  /\btotal dos lancamentos\b/,
  /\blimite total\b/,
  /\blimite disponivel\b/,
  /\bpagamento minimo\b/,
  /\bpagina\s+\d+/,
  /\bpag\.?\s+\d+/,
  /\bemitido em\b/,
  /\bextrato de conta\b/,
  /\bextrato mensal\b/,
  /\bdata\s+descricao\b/,
  /\bdata\s+historico\b/,
  /\bdata\s+lancamento\b/,
  /\bouvidoria\b/,
  /\bsac\s+\d/,
];

const INCOME_KEYWORDS = [
  'pix recebido',
  'pix rec',
  'ted recebida',
  'ted rec',
  'doc recebido',
  'transferencia recebida',
  'transf recebida',
  'deposito',
  'salario',
  'holerite',
  'pro labore',
  'folha de pagamento',
  'rendimento',
  'dividendo',
  'jcp',
  'provento',
  'estorno',
  'reembolso',
  'resgate',
  'cashback',
  'credito em conta',
  'pagamento recebido',
];

const MONEY_TOKEN_RE =
  /(?:(?<![A-Za-z0-9])([+-])\s*)?(?:R\$\s*)?(\(?-?\d{1,3}(?:\.\d{3})*,\d{2}\)?|\(?-?\d+,\d{2}\)?)(?:\s*([-+]|[CDcd])(?![A-Za-z0-9]))?/g;

const US_MONEY_TOKEN_RE =
  /(?:(?<![A-Za-z0-9])([+-])\s*)?(?:R\$\s*)?(\(?-?\d{1,3}(?:,\d{3})*\.\d{2}\)?|\(?-?\d+\.\d{2}\)?)(?:\s*([-+]|[CDcd])(?![A-Za-z0-9]))?/g;

const FULL_DATE_RE = /\b(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})\b/;
const SHORT_DATE_RE = /\b(\d{1,2})\/(\d{1,2})\b/;
const PT_MONTH_DATE_RE =
  /\b(\d{1,2})\s+(?:de\s+)?(jan(?:eiro)?|fev(?:ereiro)?|mar(?:[cç]o)?|abr(?:il)?|mai(?:o)?|jun(?:ho)?|jul(?:ho)?|ago(?:sto)?|set(?:embro)?|out(?:ubro)?|nov(?:embro)?|dez(?:embro)?)(?:\s+(?:de\s+)?(\d{2,4}))?\b/i;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Groups positioned PDF text fragments into visual horizontal lines ordered top-to-bottom.
 */
export function groupPdfFragmentsIntoLines(
  fragments: PdfTextFragment[],
  yTolerance = 3.5
): string[] {
  const clean = fragments
    .map((f) => ({ str: String(f.str || '').trim(), x: f.x, y: f.y }))
    .filter((f) => f.str.length > 0);

  if (clean.length === 0) return [];

  // PDF y-axis increases upward: sort top-to-bottom, then left-to-right
  clean.sort((a, b) => {
    if (Math.abs(a.y - b.y) > yTolerance) return b.y - a.y;
    return a.x - b.x;
  });

  const rows: Array<{ y: number; items: PdfTextFragment[] }> = [];
  for (const frag of clean) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.y - frag.y) <= yTolerance) {
      last.items.push(frag);
    } else {
      rows.push({ y: frag.y, items: [frag] });
    }
  }

  return rows
    .map((row) =>
      row.items
        .sort((a, b) => a.x - b.x)
        .map((i) => i.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((line) => line.length > 0);
}

/**
 * Infers the statement year from header/period lines when individual rows use DD/MM or "12 ABR".
 */
export function inferStatementYear(lines: string[], fallbackYear = new Date().getFullYear()): number {
  const sample = lines.slice(0, 30);
  for (const line of sample) {
    const periodMatch = line.match(/\b\d{1,2}\/\d{1,2}\/(20\d{2})\b/);
    if (periodMatch) return Number.parseInt(periodMatch[1], 10);

    const monthYearMatch = line.match(
      /\b(?:jan(?:eiro)?|fev(?:ereiro)?|mar(?:[cç]o)?|abr(?:il)?|mai(?:o)?|jun(?:ho)?|jul(?:ho)?|ago(?:sto)?|set(?:embro)?|out(?:ubro)?|nov(?:embro)?|dez(?:embro)?)\s*(?:de\s*|\/)?\s*(20\d{2})\b/i
    );
    if (monthYearMatch) return Number.parseInt(monthYearMatch[1], 10);

    const slashYearMatch = line.match(/\b(?:0[1-9]|1[0-2])\/(20\d{2})\b/);
    if (slashYearMatch) return Number.parseInt(slashYearMatch[1], 10);
  }
  return fallbackYear;
}

function extractDateFromLine(
  line: string,
  defaultYear: number
): { date: string; token: string } | null {
  const fullMatch = line.match(FULL_DATE_RE);
  if (fullMatch) {
    const parsed = parseFlexibleDate(fullMatch[1]);
    if (parsed) return { date: parsed, token: fullMatch[0] };
  }

  const ptMatch = line.match(PT_MONTH_DATE_RE);
  if (ptMatch) {
    const day = Number.parseInt(ptMatch[1], 10);
    const monthKey = normalizeText(ptMatch[2]);
    const month = PT_MONTHS[monthKey];
    let year = ptMatch[3] ? Number.parseInt(ptMatch[3], 10) : defaultYear;
    if (year < 100) year += 2000;
    if (month && day >= 1 && day <= 31 && year >= 1990 && year <= 2100) {
      return { date: `${year}-${month}-${pad2(day)}`, token: ptMatch[0] };
    }
  }

  const shortMatch = line.match(SHORT_DATE_RE);
  if (shortMatch) {
    const day = Number.parseInt(shortMatch[1], 10);
    const month = Number.parseInt(shortMatch[2], 10);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return { date: `${defaultYear}-${pad2(month)}-${pad2(day)}`, token: shortMatch[0] };
    }
  }

  return null;
}

interface ParsedMoneyToken {
  raw: string;
  start: number;
  end: number;
  signedCents: number;
  hasExplicitSign: boolean;
}

function extractMoneyTokens(line: string): ParsedMoneyToken[] {
  const useBr = /,\d{2}\b/.test(line);
  const regex = useBr ? new RegExp(MONEY_TOKEN_RE.source, 'g') : new RegExp(US_MONEY_TOKEN_RE.source, 'g');
  const tokens: ParsedMoneyToken[] = [];

  for (const match of line.matchAll(regex)) {
    const raw = match[0];
    const start = match.index ?? 0;
    const end = start + raw.length;
    const leadSign = match[1] || '';
    const numberPart = match[2] || '';
    const trailSign = match[3] || '';

    const centsAbs = Math.abs(parseSignedAmountCents(numberPart));
    if (centsAbs <= 0) continue;

    let hasExplicitSign = false;
    let isNegative = false;

    if (leadSign === '-' || trailSign === '-' || trailSign.toUpperCase() === 'D') {
      hasExplicitSign = true;
      isNegative = true;
    } else if (numberPart.startsWith('-') || (numberPart.startsWith('(') && numberPart.endsWith(')'))) {
      hasExplicitSign = true;
      isNegative = true;
    } else if (leadSign === '+' || trailSign === '+' || trailSign.toUpperCase() === 'C') {
      hasExplicitSign = true;
      isNegative = false;
    }

    tokens.push({
      raw,
      start,
      end,
      signedCents: isNegative ? -centsAbs : centsAbs,
      hasExplicitSign,
    });
  }

  return tokens;
}

function isIgnoredLine(line: string): boolean {
  const norm = normalizeText(line);
  if (!norm || norm.length < 3) return true;
  // Handle spaced-out headers like "S A L D O"
  if (/^s\s+a\s+l\s+d\s+o\b/.test(norm)) return true;
  return IGNORED_LINE_PATTERNS.some((re) => re.test(norm));
}

function isDateHeadingLine(line: string, dateToken: string): boolean {
  const remainder = line
    .replace(dateToken, '')
    .replace(/[•·\-–—|,:]/g, '')
    .trim();
  return remainder.length === 0;
}

/**
 * Parses lines extracted from a digital Brazilian bank or credit-card statement PDF.
 */
export function parsePdfStatementLines(params: {
  lines: string[];
  categories: Category[];
  existingTransactions: Transaction[];
  learnedRules?: LearnedCategoryRule[];
  defaultPaymentMethod?: PaymentMethod;
  referenceYear?: number;
}): StatementParseResult {
  const {
    lines,
    categories,
    existingTransactions,
    learnedRules = [],
    defaultPaymentMethod = 'account',
    referenceYear = new Date().getFullYear(),
  } = params;

  const warnings: string[] = [];
  const totalChars = lines.reduce((acc, l) => acc + l.length, 0);

  if (totalChars < 20) {
    return {
      format: 'pdf',
      candidates: [],
      warnings: [
        'Este PDF parece ser escaneado (imagem sem texto selecionável). Baixe o PDF digital, OFX ou CSV diretamente pelo app/site do banco.',
      ],
    };
  }

  const statementYear = inferStatementYear(lines, referenceYear);
  const candidates: ImportedTransactionCandidate[] = [];
  let currentDate: string | null = null;
  let pendingDescParts: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (isIgnoredLine(line)) {
      pendingDescParts = [];
      continue;
    }

    const dateMatch = extractDateFromLine(line, statementYear);
    const moneyTokens = extractMoneyTokens(line);

    // Date-only heading line (e.g., "12 ABR 2026" or "12/04/2026")
    if (dateMatch && moneyTokens.length === 0 && isDateHeadingLine(line, dateMatch.token)) {
      currentDate = dateMatch.date;
      pendingDescParts = [];
      continue;
    }

    // Track date prefix for lines where description starts on this line and amount wraps to the next
    if (dateMatch && moneyTokens.length === 0) {
      currentDate = dateMatch.date;
      const leftover = cleanDescription(line.replace(dateMatch.token, ' '));
      pendingDescParts = leftover ? [leftover] : [];
      continue;
    }

    // Non-transaction continuation text (only keep 1 short line before amount line)
    if (!dateMatch && moneyTokens.length === 0) {
      if (currentDate && line.length <= 80 && !/^\d+$/.test(line)) {
        pendingDescParts = pendingDescParts.length >= 1 ? [pendingDescParts[pendingDescParts.length - 1], line] : [line];
      }
      continue;
    }

    // Line has a monetary amount: pair with inline date or most recent heading date
    const txDate = dateMatch?.date || currentDate;
    if (!txDate || moneyTokens.length === 0) {
      pendingDescParts = [];
      continue;
    }

    if (dateMatch) {
      currentDate = dateMatch.date;
    }

    // When a bank statement line includes a trailing running balance (e.g. "-45,90  1.200,00"),
    // use the transaction value right before the balance column.
    let chosenMoney = moneyTokens[moneyTokens.length - 1];
    if (moneyTokens.length >= 2) {
      const prev = moneyTokens[moneyTokens.length - 2];
      const last = moneyTokens[moneyTokens.length - 1];
      const prevIsAtEndArea = prev.end >= line.length - 30;
      const looksLikeBalancePair =
        prevIsAtEndArea &&
        (prev.hasExplicitSign || !last.hasExplicitSign);
      if (looksLikeBalancePair) {
        chosenMoney = prev;
      }
    }

    // Build description using original line indices BEFORE removing date token
    // so chosenMoney.start/end never shift into the amount digits.
    let descRaw: string;
    if (moneyTokens.length >= 2) {
      descRaw = line.slice(0, chosenMoney.start);
    } else {
      descRaw = `${line.slice(0, chosenMoney.start)} ${line.slice(chosenMoney.end)}`;
    }
    if (dateMatch) {
      descRaw = descRaw.replace(dateMatch.token, ' ');
    }

    // Clean standalone trailing R$ or dashes left from column stripping
    descRaw = descRaw
      .replace(/\bR\$\s*$/i, '')
      .replace(/\b[CD]\s*$/i, '')
      .replace(/^[\s•·\-–—|:]+|[\s•·\-–—|:]+$/g, '');

    let desc = cleanDescription(descRaw);
    if ((!desc || desc.length < 2) && pendingDescParts.length > 0) {
      desc = cleanDescription(pendingDescParts.join(' '));
    }
    pendingDescParts = [];

    if (!desc || desc.length < 2) {
      continue;
    }

    // Determine income vs expense
    const normDesc = normalizeText(desc);
    const hasIncomeKeyword = INCOME_KEYWORDS.some((kw) => normDesc.includes(kw));
    let type: 'income' | 'expense';
    if (chosenMoney.hasExplicitSign) {
      type = chosenMoney.signedCents > 0 ? 'income' : 'expense';
    } else {
      type = hasIncomeKeyword ? 'income' : 'expense';
    }

    const amountCents = Math.abs(chosenMoney.signedCents);
    if (amountCents <= 0) continue;

    // Guard against reading years/document IDs as huge malformed values without decimals
    const categoryId = suggestCategoryId({
      description: desc,
      type,
      categories,
      learnedRules,
    });

    candidates.push({
      tempId: `pdf_${i}_${txDate}_${amountCents}`,
      selected: true,
      isDuplicate: false,
      date: txDate,
      description: desc,
      amountCents,
      type,
      paymentMethod: defaultPaymentMethod,
      categoryId,
    });
  }

  if (candidates.length === 0) {
    warnings.push(
      'Não foi possível identificar lançamentos com data e valor neste PDF. Confira se ele é um extrato bancário digital ou tente exportar em OFX/CSV.'
    );
  } else {
    warnings.push('Revise os tipos (Receita/Despesa) e valores antes de confirmar, pois layouts de PDF variam entre bancos.');
  }

  return {
    format: 'pdf',
    candidates: markDuplicates(candidates, existingTransactions),
    warnings,
  };
}
