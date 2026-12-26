import { Category } from '../domain/types';

export interface LearnedCategoryRule {
  pattern: string;
  categoryId: string;
  type: 'income' | 'expense';
  updatedAt: string;
}

const RULES_KEY_PREFIX = 'finanflow_category_rules_';

export function normalizeText(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP_WORDS = new Set([
  'pix',
  'enviado',
  'recebido',
  'compra',
  'cartao',
  'debito',
  'credito',
  'pagamento',
  'fatura',
  'transferencia',
  'ted',
  'doc',
  'boleto',
  'valor',
  'para',
  'de',
  'do',
  'da',
  'no',
  'na',
  'em',
  'ltda',
  'sa',
  'me',
  'epp',
  'br',
  'bra',
  'pago',
  'pelo',
  'pela',
]);

/**
 * Extracts a stable normalized keyword pattern from a transaction description
 * so similar future bank statement lines match automatically.
 */
export function extractRulePattern(description: string): string {
  const normalized = normalizeText(description);
  if (!normalized) return '';
  const tokens = normalized
    .split(' ')
    .filter((tok) => tok.length >= 3 && !/^\d+$/.test(tok) && !STOP_WORDS.has(tok));
  if (tokens.length === 0) return '';
  return tokens.slice(0, 2).join(' ');
}

export function loadCategoryRules(userId: string): LearnedCategoryRule[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(`${RULES_KEY_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is LearnedCategoryRule =>
        Boolean(r && typeof r.pattern === 'string' && typeof r.categoryId === 'string' && (r.type === 'income' || r.type === 'expense'))
    );
  } catch {
    return [];
  }
}

export function saveCategoryRules(userId: string, rules: LearnedCategoryRule[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(`${RULES_KEY_PREFIX}${userId}`, JSON.stringify(rules.slice(0, 300)));
  } catch {}
}

export function learnCategoryRules(
  userId: string,
  entries: Array<{ description: string; categoryId: string; type: 'income' | 'expense' }>
): LearnedCategoryRule[] {
  const existing = loadCategoryRules(userId);
  const byKey = new Map<string, LearnedCategoryRule>();
  for (const r of existing) {
    byKey.set(`${r.type}:${r.pattern}`, r);
  }

  const now = new Date().toISOString();
  for (const entry of entries) {
    const pattern = extractRulePattern(entry.description);
    if (!pattern || !entry.categoryId) continue;
    byKey.set(`${entry.type}:${pattern}`, {
      pattern,
      categoryId: entry.categoryId,
      type: entry.type,
      updatedAt: now,
    });
  }

  const merged = Array.from(byKey.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  saveCategoryRules(userId, merged);
  return merged;
}

const KEYWORD_CATEGORY_MAP: Array<{
  type: 'income' | 'expense';
  categoryHints: string[];
  keywords: string[];
}> = [
  {
    type: 'expense',
    categoryHints: ['alimentacao', 'mercado', 'restaurante'],
    keywords: [
      'ifood', 'rappi', 'ze delivery', 'supermercado', 'mercado', 'carrefour', 'assai',
      'atacadao', 'pao de acucar', 'extra', 'hortifruti', 'padaria', 'restaurante',
      'lanchonete', 'pizzaria', 'hamburgueria', 'burger', 'mcdonald', 'subway', 'cafe',
      'starbucks', 'acougue', 'sacolao', 'mercearia', 'almoco', 'jantar', 'lanche', 'comida',
    ],
  },
  {
    type: 'expense',
    categoryHints: ['transporte', 'mobilidade'],
    keywords: [
      'uber', '99app', '99pop', '99taxi', 'cabify', 'posto', 'gasolina', 'etanol', 'combustivel',
      'shell', 'ipiranga', 'br mania', 'estacionamento', 'pedagio', 'sem parar', 'veloe',
      'onibus', 'metro', 'bilhete', 'passagem', 'oficina', 'mecanico', 'pneu', 'lavagem', 'transporte',
    ],
  },
  {
    type: 'expense',
    categoryHints: ['moradia', 'casa'],
    keywords: [
      'aluguel', 'condominio', 'iptu', 'quintoandar', 'imobiliaria', 'leroy', 'telhanorte',
      'marcenaria', 'eletrodomestico', 'moveis', 'moradia', 'casa', 'reforma',
    ],
  },
  {
    type: 'expense',
    categoryHints: ['contas', 'servicos', 'utilidades'],
    keywords: [
      'enel', 'cpfl', 'cemig', 'light', 'coelba', 'energia', 'luz', 'sabesp', 'sanepar', 'copasa',
      'cagece', 'agua', 'comgas', 'naturgy', 'gas', 'internet', 'fibra', 'claro', 'vivo', 'tim',
      'oi ', 'telefone', 'celular', 'boleto', 'darf', 'das ', 'imposto', 'seguro',
    ],
  },
  {
    type: 'expense',
    categoryHints: ['saude', 'farmacia'],
    keywords: [
      'farmacia', 'drogaria', 'drogasil', 'droga raia', 'pague menos', 'panvel', 'araujo',
      'hospital', 'clinica', 'laboratorio', 'exame', 'consulta', 'dentista', 'psicologo',
      'medico', 'unimed', 'hapvida', 'amil', 'sulamerica', 'plano saude', 'academia', 'smartfit',
    ],
  },
  {
    type: 'expense',
    categoryHints: ['assinaturas', 'streaming'],
    keywords: [
      'netflix', 'spotify', 'amazon prime', 'prime video', 'disney', 'max ', 'hbo', 'globoplay',
      'youtube', 'apple com', 'icloud', 'google one', 'chatgpt', 'openai', 'notion', 'adobe',
      'canva', 'assinatura', 'mensalidade', 'crunchyroll', 'paramount',
    ],
  },
  {
    type: 'expense',
    categoryHints: ['educacao', 'estudos'],
    keywords: [
      'escola', 'faculdade', 'universidade', 'curso', 'udemy', 'alura', 'coursera', 'hotmart',
      'livro', 'livraria', 'saraiva', 'material escolar', 'mensalidade escolar', 'ingles',
    ],
  },
  {
    type: 'expense',
    categoryHints: ['lazer', 'entretenimento'],
    keywords: [
      'cinema', 'ingresso', 'sympla', 'eventim', 'teatro', 'show', 'bar ', 'pub ', 'balada',
      'hotel', 'airbnb', 'booking', 'decolar', 'latam', 'gol ', 'azul ', 'steam', 'playstation',
      'xbox', 'nintendo', 'viagem', 'passeio', 'lazer',
    ],
  },
  {
    type: 'expense',
    categoryHints: ['compras', 'vestuario'],
    keywords: [
      'amazon', 'mercado livre', 'mercadolivre', 'shopee', 'shein', 'magalu', 'magazine luiza',
      'americanas', 'casas bahia', 'renner', 'riachuelo', 'cea', 'c&a', 'zara', 'nike', 'adidas',
      'centauro', 'decathlon', 'shopping', 'loja', 'roupa', 'tenis', 'sapato', 'compra',
    ],
  },
  {
    type: 'income',
    categoryHints: ['salario'],
    keywords: ['salario', 'holerite', 'folha', 'pagamento empresa', 'pro labore', 'adiantamento', '13o', 'ferias'],
  },
  {
    type: 'income',
    categoryHints: ['freelance', 'freela'],
    keywords: ['freelance', 'freela', 'consultoria', 'honorario', 'servico prestado', 'projeto', 'nota fiscal'],
  },
  {
    type: 'income',
    categoryHints: ['rendimentos', 'investimento'],
    keywords: ['rendimento', 'dividendo', 'jcp', 'provento', 'juros', 'cashback', 'resgate', 'cdb', 'tesouro', 'fii'],
  },
  {
    type: 'income',
    categoryHints: ['vendas', 'venda'],
    keywords: ['venda', 'mercadopago', 'pagseguro', 'stone', 'cielo', 'maquininha', 'cliente'],
  },
];

export function suggestCategoryId(params: {
  description: string;
  type: 'income' | 'expense';
  categories: Category[];
  learnedRules?: LearnedCategoryRule[];
}): string {
  const { description, type, categories, learnedRules = [] } = params;
  const activeCats = categories.filter((c) => c.type === type && !c.is_archived);
  if (activeCats.length === 0) return '';

  const validIds = new Set(activeCats.map((c) => c.id));
  const normDesc = normalizeText(description);
  const pattern = extractRulePattern(description);

  // 1. Learned rules from the user take highest priority
  if (learnedRules.length > 0) {
    const exactMatch = learnedRules.find(
      (r) => r.type === type && validIds.has(r.categoryId) && r.pattern && r.pattern === pattern
    );
    if (exactMatch) return exactMatch.categoryId;

    const substringMatch = learnedRules.find(
      (r) => r.type === type && validIds.has(r.categoryId) && r.pattern.length >= 3 && normDesc.includes(r.pattern)
    );
    if (substringMatch) return substringMatch.categoryId;
  }

  // 2. Built-in Portuguese merchant & keyword heuristics
  for (const group of KEYWORD_CATEGORY_MAP) {
    if (group.type !== type) continue;
    const hit = group.keywords.some((kw) => normDesc.includes(kw));
    if (!hit) continue;

    const matchedCat = activeCats.find((c) => {
      const catNorm = normalizeText(c.name);
      return group.categoryHints.some((hint) => catNorm.includes(hint));
    });
    if (matchedCat) return matchedCat.id;
  }

  // 3. Fallback to "Outros" category or first active category
  const otherCat = activeCats.find((c) => normalizeText(c.name).includes('outro'));
  return otherCat?.id || activeCats[0].id;
}
