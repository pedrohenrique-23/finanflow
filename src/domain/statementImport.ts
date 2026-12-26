import { Category, PaymentMethod, Transaction } from './types';
import { LearnedCategoryRule, normalizeText, suggestCategoryId } from '../services/categoryRules';

export type ImportFileFormat = 'ofx' | 'csv' | 'pdf';

export interface ImportedTransactionCandidate {
  tempId: string;
  selected: boolean;
  isDuplicate: boolean;
  duplicateReason?: string;
  externalId?: string; // OFX FITID or deterministic row hash
  date: string; // YYYY-MM-DD
  description: string;
  amountCents: number; // Always positive integer cents
  type: 'income' | 'expense';
  paymentMethod: PaymentMethod;
  categoryId: string;
}

export interface CsvParseRaw {
  delimiter: ',' | ';' | '\t';
  headers: string[];
  rows: string[][];
}

export interface CsvColumnMapping {
  dateCol: number;
  descCol: number;
  amountCol: number; // -1 if using separate credit/debit columns
  incomeCol: number; // -1 if using single signed amount column
  expenseCol: number; // -1 if using single signed amount column
}

export interface StatementParseResult {
  format: ImportFileFormat;
  candidates: ImportedTransactionCandidate[];
  warnings: string[];
  csvRaw?: CsvParseRaw;
  csvMapping?: CsvColumnMapping;
}

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Decodes ArrayBuffer trying UTF-8 first and falling back to ISO-8859-1 (common in Brazilian banks).
 */
export function decodeStatementBuffer(buffer: ArrayBuffer): string {
  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  const replacementCount = (utf8Text.match(/\uFFFD/g) || []).length;
  if (replacementCount > 0) {
    try {
      return new TextDecoder('iso-8859-1').decode(buffer);
    } catch {
      return utf8Text;
    }
  }
  return utf8Text.replace(/^\uFEFF/, '');
}

/**
 * Parses common OFX, Brazilian (DD/MM/YYYY), and ISO (YYYY-MM-DD) dates into YYYY-MM-DD.
 */
export function parseFlexibleDate(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  // OFX format: YYYYMMDD or YYYYMMDDHHMMSS...
  const ofxMatch = trimmed.match(/^(\d{4})(\d{2})(\d{2})/);
  if (ofxMatch) {
    const y = Number.parseInt(ofxMatch[1], 10);
    const m = Number.parseInt(ofxMatch[2], 10);
    const d = Number.parseInt(ofxMatch[3], 10);
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // ISO format: YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number.parseInt(isoMatch[1], 10);
    const m = Number.parseInt(isoMatch[2], 10);
    const d = Number.parseInt(isoMatch[3], 10);
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // Brazilian format: DD/MM/YYYY or DD-MM-YYYY (or 2-digit year)
  const brMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (brMatch) {
    const d = Number.parseInt(brMatch[1], 10);
    const m = Number.parseInt(brMatch[2], 10);
    let y = Number.parseInt(brMatch[3], 10);
    if (y < 100) y += 2000;
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  return null;
}

/**
 * Parses a signed monetary amount (supports BR "1.234,56", US "1,234.56", trailing "-", parentheses "(123,45)").
 */
export function parseSignedAmountCents(raw: string): number {
  let s = String(raw || '').trim();
  if (!s) return 0;

  let isNegative = false;
  if (s.startsWith('(') && s.endsWith(')')) {
    isNegative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-') || s.endsWith('-')) {
    isNegative = true;
  } else if (/\b[dD]\b$/.test(s)) {
    isNegative = true;
  }

  s = s.replace(/[R$+\-\sA-Za-z]/g, '').trim();
  if (!s) return 0;

  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }

  const num = Number.parseFloat(s);
  if (!Number.isFinite(num) || num === 0) return 0;
  const cents = Math.round(Math.abs(num) * 100);
  return isNegative ? -cents : cents;
}

function extractOfxTag(block: string, tag: string): string {
  const xmlRe = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const xmlMatch = block.match(xmlRe);
  if (xmlMatch) return decodeXmlEntities(xmlMatch[1].trim());

  const sgmlRe = new RegExp(`<${tag}>([^\\r\\n<]+)`, 'i');
  const sgmlMatch = block.match(sgmlRe);
  if (sgmlMatch) return decodeXmlEntities(sgmlMatch[1].trim());

  return '';
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export function cleanDescription(raw: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^[=\-+@]+/, '') // Guard against formula-like leading characters
    .trim();
}

export function buildRowFingerprint(date: string, amountCents: number, type: 'income' | 'expense', description: string): string {
  return `${date}|${amountCents}|${type}|${normalizeText(description)}`;
}

export function markDuplicates(
  candidates: ImportedTransactionCandidate[],
  existingTransactions: Transaction[]
): ImportedTransactionCandidate[] {
  const existingOriginIds = new Set<string>();
  const existingFingerprints = new Set<string>();

  for (const tx of existingTransactions) {
    if (tx.origin_id) {
      existingOriginIds.add(tx.origin_id);
    }
    const txType = tx.type === 'income' ? 'income' : 'expense';
    const fp = buildRowFingerprint(tx.date, tx.amount_cents, txType, tx.description);
    existingFingerprints.add(fp);
  }

  const seenInFile = new Set<string>();

  return candidates.map((c) => {
    const fp = buildRowFingerprint(c.date, c.amountCents, c.type, c.description);
    if (c.externalId && existingOriginIds.has(c.externalId)) {
      return { ...c, selected: false, isDuplicate: true, duplicateReason: 'Já importado (ID do banco)' };
    }
    if (existingFingerprints.has(fp)) {
      return { ...c, selected: false, isDuplicate: true, duplicateReason: 'Já existe no extrato' };
    }
    if (c.externalId && seenInFile.has(c.externalId)) {
      return { ...c, selected: false, isDuplicate: true, duplicateReason: 'Repetido no arquivo' };
    }
    if (c.externalId) seenInFile.add(c.externalId);
    return c;
  });
}

export function parseOfxStatement(params: {
  content: string;
  categories: Category[];
  existingTransactions: Transaction[];
  learnedRules?: LearnedCategoryRule[];
  defaultPaymentMethod?: PaymentMethod;
}): StatementParseResult {
  const {
    content,
    categories,
    existingTransactions,
    learnedRules = [],
    defaultPaymentMethod = 'account',
  } = params;

  const warnings: string[] = [];
  const blocks = content.split(/<STMTTRN>/i).slice(1);

  if (blocks.length === 0) {
    return {
      format: 'ofx',
      candidates: [],
      warnings: ['Nenhuma transação (<STMTTRN>) encontrada neste arquivo OFX.'],
    };
  }

  const candidates: ImportedTransactionCandidate[] = [];
  let skipped = 0;

  blocks.forEach((rawBlock, idx) => {
    const endIdx = rawBlock.search(/<\/STMTTRN>/i);
    const block = endIdx >= 0 ? rawBlock.slice(0, endIdx) : rawBlock;

    const dtPosted = extractOfxTag(block, 'DTPOSTED');
    const trnAmt = extractOfxTag(block, 'TRNAMT');
    const fitId = extractOfxTag(block, 'FITID');
    const name = extractOfxTag(block, 'NAME');
    const memo = extractOfxTag(block, 'MEMO');

    const date = parseFlexibleDate(dtPosted);
    const signedCents = parseSignedAmountCents(trnAmt);
    const desc = cleanDescription(memo || name || 'Lançamento importado');

    if (!date || signedCents === 0) {
      skipped++;
      return;
    }

    const type: 'income' | 'expense' = signedCents > 0 ? 'income' : 'expense';
    const amountCents = Math.abs(signedCents);
    const categoryId = suggestCategoryId({
      description: desc,
      type,
      categories,
      learnedRules,
    });

    candidates.push({
      tempId: `ofx_${idx}_${fitId || date}`,
      selected: true,
      isDuplicate: false,
      externalId: fitId ? `ofx_${fitId}` : undefined,
      date,
      description: desc,
      amountCents,
      type,
      paymentMethod: defaultPaymentMethod,
      categoryId,
    });
  });

  if (skipped > 0) {
    warnings.push(`${skipped} linha(s) com data ou valor inválido foram ignoradas.`);
  }

  return {
    format: 'ofx',
    candidates: markDuplicates(candidates, existingTransactions),
    warnings,
  };
}

function detectDelimiter(lines: string[]): ',' | ';' | '\t' {
  const sample = lines.slice(0, 8).join('\n');
  const semi = (sample.match(/;/g) || []).length;
  const comma = (sample.match(/,/g) || []).length;
  const tab = (sample.match(/\t/g) || []).length;
  if (tab >= semi && tab >= comma && tab > 0) return '\t';
  return semi >= comma ? ';' : ',';
}

export function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseCsvRaw(content: string): CsvParseRaw {
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return { delimiter: ';', headers: [], rows: [] };
  }

  const delimiter = detectDelimiter(lines);
  const parsedRows = lines.map((l) => splitCsvLine(l, delimiter));

  // Find the first header-like row (skip bank preamble lines with fewer than 2 columns)
  let headerIdx = 0;
  for (let i = 0; i < Math.min(parsedRows.length, 10); i++) {
    if (parsedRows[i].length >= 3) {
      headerIdx = i;
      break;
    }
  }

  const firstRow = parsedRows[headerIdx];
  const looksLikeHeader = firstRow.some((cell) => {
    const n = normalizeText(cell);
    return /data|date|valor|amount|desc|hist|memo|title|titulo|estabelecimento|lancamento|credito|debito|entrada|saida/.test(n);
  });

  if (looksLikeHeader) {
    return {
      delimiter,
      headers: firstRow,
      rows: parsedRows.slice(headerIdx + 1).filter((r) => r.length >= 2),
    };
  }

  const maxCols = Math.max(...parsedRows.map((r) => r.length));
  return {
    delimiter,
    headers: Array.from({ length: maxCols }, (_, i) => `Coluna ${i + 1}`),
    rows: parsedRows.filter((r) => r.length >= 2),
  };
}

export function detectCsvMapping(headers: string[]): CsvColumnMapping {
  const norm = headers.map((h) => normalizeText(h));
  const findCol = (re: RegExp) => norm.findIndex((h) => re.test(h));

  const dateCol = findCol(/\b(data|date|dt|vencimento)\b/);
  const descCol = findCol(/\b(descricao|description|historico|estabelecimento|title|titulo|memo|lancamento|detalhe|nome)\b/);
  const amountCol = findCol(/\b(valor|amount|quantia|total)\b/);
  const incomeCol = findCol(/\b(credito|entrada|receita|credit)\b/);
  const expenseCol = findCol(/\b(debito|saida|despesa|debit)\b/);

  return {
    dateCol: dateCol >= 0 ? dateCol : 0,
    descCol: descCol >= 0 ? descCol : headers.length > 2 ? 2 : 1,
    amountCol: incomeCol >= 0 && expenseCol >= 0 && amountCol < 0 ? -1 : amountCol >= 0 ? amountCol : headers.length - 1,
    incomeCol,
    expenseCol,
  };
}

export function mapCsvRowsToCandidates(params: {
  csvRaw: CsvParseRaw;
  mapping: CsvColumnMapping;
  categories: Category[];
  existingTransactions: Transaction[];
  learnedRules?: LearnedCategoryRule[];
  defaultPaymentMethod?: PaymentMethod;
}): { candidates: ImportedTransactionCandidate[]; warnings: string[] } {
  const {
    csvRaw,
    mapping,
    categories,
    existingTransactions,
    learnedRules = [],
    defaultPaymentMethod = 'account',
  } = params;

  const warnings: string[] = [];
  const candidates: ImportedTransactionCandidate[] = [];
  let skipped = 0;

  csvRaw.rows.forEach((row, idx) => {
    const rawDate = row[mapping.dateCol] || '';
    const date = parseFlexibleDate(rawDate);
    if (!date) {
      skipped++;
      return;
    }

    let signedCents = 0;
    if (mapping.amountCol >= 0) {
      signedCents = parseSignedAmountCents(row[mapping.amountCol] || '');
    } else {
      const inc = mapping.incomeCol >= 0 ? Math.abs(parseSignedAmountCents(row[mapping.incomeCol] || '')) : 0;
      const exp = mapping.expenseCol >= 0 ? Math.abs(parseSignedAmountCents(row[mapping.expenseCol] || '')) : 0;
      signedCents = inc > 0 ? inc : exp > 0 ? -exp : 0;
    }

    if (signedCents === 0) {
      skipped++;
      return;
    }

    const desc = cleanDescription(row[mapping.descCol] || 'Lançamento CSV');
    const type: 'income' | 'expense' = signedCents > 0 ? 'income' : 'expense';
    const amountCents = Math.abs(signedCents);
    const categoryId = suggestCategoryId({
      description: desc,
      type,
      categories,
      learnedRules,
    });

    candidates.push({
      tempId: `csv_${idx}_${date}_${amountCents}`,
      selected: true,
      isDuplicate: false,
      date,
      description: desc,
      amountCents,
      type,
      paymentMethod: defaultPaymentMethod,
      categoryId,
    });
  });

  if (skipped > 0) {
    warnings.push(`${skipped} linha(s) sem data ou valor válido foram ignoradas.`);
  }

  return {
    candidates: markDuplicates(candidates, existingTransactions),
    warnings,
  };
}

export function parseStatementContent(params: {
  fileName: string;
  content: string;
  categories: Category[];
  existingTransactions: Transaction[];
  learnedRules?: LearnedCategoryRule[];
  defaultPaymentMethod?: PaymentMethod;
}): StatementParseResult {
  const { fileName, content } = params;
  const lower = String(fileName || '').toLowerCase();
  const isOfx = lower.endsWith('.ofx') || lower.endsWith('.qfx') || /<OFX>|<STMTTRN>/i.test(content);

  if (isOfx) {
    return parseOfxStatement(params);
  }

  const csvRaw = parseCsvRaw(content);
  if (csvRaw.rows.length === 0) {
    return {
      format: 'csv',
      candidates: [],
      warnings: ['O arquivo CSV está vazio ou não possui colunas reconhecíveis.'],
      csvRaw,
    };
  }

  const csvMapping = detectCsvMapping(csvRaw.headers);
  const { candidates, warnings } = mapCsvRowsToCandidates({
    csvRaw,
    mapping: csvMapping,
    categories: params.categories,
    existingTransactions: params.existingTransactions,
    learnedRules: params.learnedRules,
    defaultPaymentMethod: params.defaultPaymentMethod,
  });

  return {
    format: 'csv',
    candidates,
    warnings,
    csvRaw,
    csvMapping,
  };
}
