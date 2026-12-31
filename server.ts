import express, { Request, Response } from 'express';
import http from 'http';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { GoogleGenAI } from '@google/genai';

// O servidor entrega o app e faz a ponte com a IA do assistente.
// Contas e dados ficam no Supabase, protegidos por login e RLS.
const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok' });
});

// =============================================================================
// Hybrid Financial Assistant API (Strictly aggregated monthly totals only)
// =============================================================================
let geminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return geminiClient;
}

const assistantRateMap = new Map<string, number[]>();
const ASSISTANT_RATE_WINDOW_MS = 60_000;
const ASSISTANT_RATE_MAX = 15;

function checkAssistantRateLimit(ip: string): boolean {
  const now = Date.now();
  const prev = (assistantRateMap.get(ip) || []).filter((t) => now - t < ASSISTANT_RATE_WINDOW_MS);
  if (prev.length >= ASSISTANT_RATE_MAX) {
    assistantRateMap.set(ip, prev);
    return false;
  }
  prev.push(now);
  assistantRateMap.set(ip, prev);
  if (assistantRateMap.size > 500) {
    for (const [k, ts] of assistantRateMap.entries()) {
      if (ts.every((t) => now - t >= ASSISTANT_RATE_WINDOW_MS)) assistantRateMap.delete(k);
    }
  }
  return true;
}

function safeNum(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function safeText(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .replace(/[\x00-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function formatCentsBRLServer(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function sanitizeAggregatedSummary(raw: any): string {
  if (!raw || typeof raw !== 'object') return 'Resumo financeiro não informado.';
  const yearMonth = /^\d{4}-\d{2}$/.test(String(raw.yearMonth || '')) ? String(raw.yearMonth) : 'N/A';
  const prevYm = /^\d{4}-\d{2}$/.test(String(raw.previousYearMonth || '')) ? String(raw.previousYearMonth) : 'N/A';

  const lines = [
    `Mês analisado: ${yearMonth} (mês anterior: ${prevYm})`,
    `Receitas totais do mês: ${formatCentsBRLServer(safeNum(raw.incomeCents))} (pendentes: ${formatCentsBRLServer(safeNum(raw.pendingIncomeCents))})`,
    `Despesas totais do mês: ${formatCentsBRLServer(safeNum(raw.expenseCents))} (pendentes: ${formatCentsBRLServer(safeNum(raw.pendingExpenseCents))})`,
    `Mês anterior — receitas: ${formatCentsBRLServer(safeNum(raw.prevIncomeCents))}, despesas: ${formatCentsBRLServer(safeNum(raw.prevExpenseCents))}`,
    `Saldo atual: ${formatCentsBRLServer(safeNum(raw.currentBalanceCents))}`,
    `Saldo projetado: ${formatCentsBRLServer(safeNum(raw.projectedBalanceCents))}`,
    `Taxa de economia: ${safeNum(raw.savingsRatePct)}%`,
    `Margem diária restante: ${formatCentsBRLServer(safeNum(raw.dailySafeBudgetCents))} (${Math.max(0, Math.floor(safeNum(raw.remainingDaysInMonth)))} dia(s) restante(s))`,
    `Contas vencidas: ${Math.max(0, Math.floor(safeNum(raw.overdueCount)))} (${formatCentsBRLServer(safeNum(raw.overdueCents))})`,
    `Faturas de cartão no mês: ${formatCentsBRLServer(safeNum(raw.totalInvoicesCents))} (já pago: ${formatCentsBRLServer(safeNum(raw.paidInvoicesCents))})`,
    `Limite de cartão comprometido: ${formatCentsBRLServer(safeNum(raw.creditLimitUsedCents))} de ${formatCentsBRLServer(safeNum(raw.creditLimitTotalCents))}`,
    `Investimentos: patrimônio ${formatCentsBRLServer(safeNum(raw.investmentsCurrentCents))}, aplicado ${formatCentsBRLServer(safeNum(raw.investmentsInvestedCents))} (resultado: ${safeNum(raw.investmentsProfitPct)}%)`,
    `Recorrências aguardando confirmação: ${Math.max(0, Math.floor(safeNum(raw.pendingRecurringCount)))}`,
  ];

  if (Array.isArray(raw.topExpenseCategories) && raw.topExpenseCategories.length > 0) {
    lines.push('Maiores categorias de despesa:');
    for (const c of raw.topExpenseCategories.slice(0, 12)) {
      if (!c || typeof c !== 'object') continue;
      const name = safeText(c.name, 48);
      if (!name) continue;
      const budgetPart =
        safeNum(c.budgetLimitCents) > 0
          ? `, orçamento ${formatCentsBRLServer(safeNum(c.budgetLimitCents))} (${safeNum(c.budgetPct)}%)`
          : '';
      lines.push(`- ${name}: ${formatCentsBRLServer(safeNum(c.amountCents))} (${safeNum(c.sharePct)}%${budgetPart})`);
    }
  }

  if (Array.isArray(raw.topIncomeCategories) && raw.topIncomeCategories.length > 0) {
    lines.push('Categorias de receita:');
    for (const c of raw.topIncomeCategories.slice(0, 8)) {
      if (!c || typeof c !== 'object') continue;
      const name = safeText(c.name, 48);
      if (!name) continue;
      lines.push(`- ${name}: ${formatCentsBRLServer(safeNum(c.amountCents))} (${safeNum(c.sharePct)}%)`);
    }
  }

  return lines.join('\n');
}

app.get('/api/assistant/status', (_req: Request, res: Response) => {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  res.json({
    aiConfigured: Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY'),
    model: 'gemini-helium',
  });
});

app.post('/api/assistant/chat', async (req: Request, res: Response) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'local';
  if (!checkAssistantRateLimit(clientIp)) {
    return res.status(429).json({
      success: false,
      error: 'Muitas perguntas em sequência. Aguarde um minuto ou use os relatórios locais instantâneos.',
    });
  }

  const question = safeText(req.body?.question, 600);
  if (!question) {
    return res.status(400).json({
      success: false,
      error: 'Digite uma pergunta antes de enviar.',
    });
  }

  const ai = getGeminiClient();
  if (!ai) {
    return res.status(503).json({
      success: false,
      error:
        'A conversa com IA ainda não está configurada neste servidor. Você pode continuar usando os relatórios e alertas locais normalmente.',
    });
  }

  const summaryBlock = sanitizeAggregatedSummary(req.body?.summary);
  const rawHistory = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
  const historyLines = rawHistory
    .filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string')
    .map((m: any) => `${m.role === 'user' ? 'Usuário' : 'Assistente'}: ${safeText(m.text, 1000)}`);

  const systemInstruction = [
    'Você é o assistente financeiro educativo do FinanFlow, respondendo sempre em português do Brasil.',
    'Use exclusivamente os totais resumidos do mês fornecidos no contexto. Não invente transações, estabelecimentos ou valores que não estejam nos números enviados.',
    'Seja objetivo, claro e prático (até ~220 palavras), usando tópicos curtos quando ajudar.',
    'Não dê aconselhamento jurídico, tributário ou recomendação personalizada de compra/venda de ativos específicos.',
  ].join(' ');

  const promptParts = [
    'Resumo financeiro agregado (sem descrições individuais nem dados pessoais):',
    summaryBlock,
  ];
  if (historyLines.length > 0) {
    promptParts.push('', 'Histórico recente da conversa:', ...historyLines);
  }
  promptParts.push('', `Pergunta atual do usuário: ${question}`);

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptParts.join('\n'),
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'low' },
      store: false,
    });

    const reply = (interaction.output_text || '').trim();
    if (!reply) {
      return res.status(502).json({
        success: false,
        error: 'A IA não retornou uma resposta desta vez. Tente reformular a pergunta.',
      });
    }

    return res.json({
      success: true,
      reply,
      model: 'gemini-helium',
    });
  } catch (err: unknown) {
    const errAny = err as { status?: number; message?: string };
    const status = Number(errAny?.status || 500);
    const msg = String(errAny?.message || '');

    if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) {
      return res.status(429).json({
        success: false,
        error:
          'O limite gratuito da IA foi atingido no momento. Tente novamente em instantes ou use os relatórios locais (sem limite).',
      });
    }
    if (status === 403 || status === 401 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(msg)) {
      return res.status(403).json({
        success: false,
        error:
          'Não foi possível autenticar com a IA. Verifique a chave configurada em Settings > Secrets.',
      });
    }

    console.error('Assistant chat error:', msg);
    return res.status(502).json({
      success: false,
      error: 'Falha ao consultar a IA agora. Tente novamente ou use os relatórios locais instantâneos.',
    });
  }
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found' });
});

// Setup Vite or Static File Serving
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const httpServer = http.createServer(app);

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`FinanFlow Full-Stack Server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FinanFlow server:', err);
  process.exit(1);
});
