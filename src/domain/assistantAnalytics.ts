import {
  Category,
  CreditCard,
  CreditCardPurchase,
  Installment,
  Investment,
  Invoice,
  InvoicePayment,
  MonthlyBudget,
  RecurringOccurrence,
  Transaction,
} from './types';
import {
  addMonthsToYearMonth,
  calculateMonthlyMetrics,
  deriveTransactionStatus,
  formatCurrencyBRL,
  getOpenBills,
  getTodayDateStr,
} from './finance';

export interface CategorySummaryItem {
  name: string;
  amountCents: number;
  sharePct: number;
  budgetLimitCents?: number;
  budgetPct?: number;
}

/**
 * Privacy-safe aggregated monthly financial snapshot.
 * Contains ONLY numeric totals and category names — never emails, user IDs,
 * bank account numbers, or individual transaction descriptions.
 */
export interface AggregatedFinancialSummary {
  yearMonth: string;
  previousYearMonth: string;
  currentBalanceCents: number;
  projectedBalanceCents: number;
  incomeCents: number;
  expenseCents: number;
  pendingIncomeCents: number;
  pendingExpenseCents: number;
  overdueCount: number;
  overdueCents: number;
  prevIncomeCents: number;
  prevExpenseCents: number;
  savingsRatePct: number;
  dailySafeBudgetCents: number;
  remainingDaysInMonth: number;
  totalInvoicesCents: number;
  paidInvoicesCents: number;
  creditLimitTotalCents: number;
  creditLimitUsedCents: number;
  investmentsCurrentCents: number;
  investmentsInvestedCents: number;
  investmentsProfitPct: number;
  pendingRecurringCount: number;
  pendingRecurringCents: number;
  topExpenseCategories: CategorySummaryItem[];
  topIncomeCategories: CategorySummaryItem[];
}

export interface LocalInsightAlert {
  id: string;
  severity: 'ok' | 'info' | 'warning' | 'danger';
  title: string;
  detail: string;
}

export type LocalQuickPromptId =
  | 'summary'
  | 'save_tips'
  | 'compare_prev'
  | 'cards_status'
  | 'budgets_status'
  | 'daily_budget'
  | 'investments';

export const LOCAL_QUICK_PROMPTS: Array<{ id: LocalQuickPromptId; label: string }> = [
  { id: 'summary', label: 'Resumo do mês' },
  { id: 'save_tips', label: 'Onde posso economizar?' },
  { id: 'compare_prev', label: 'Comparar com mês anterior' },
  { id: 'cards_status', label: 'Cartões e faturas' },
  { id: 'budgets_status', label: 'Orçamentos e metas' },
  { id: 'daily_budget', label: 'Quanto posso gastar por dia?' },
  { id: 'investments', label: 'Investimentos' },
];

function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function getRemainingDaysInMonth(yearMonth: string, referenceDateStr: string): number {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return 1;
  const totalDays = new Date(y, m, 0).getDate();
  const refYm = referenceDateStr.slice(0, 7);
  if (yearMonth === refYm) {
    const todayDay = Number.parseInt(referenceDateStr.slice(8, 10), 10) || 1;
    return Math.max(1, totalDays - todayDay + 1);
  }
  if (yearMonth > refYm) return totalDays;
  return 0;
}

export function formatYearMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  const months = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
  ];
  if (!y || !m || m < 1 || m > 12) return yearMonth;
  return `${months[m - 1]}/${y}`;
}

export function buildAggregatedSummary(params: {
  yearMonth: string;
  initialBalanceCents: number;
  transactions: Transaction[];
  categories: Category[];
  creditCards: CreditCard[];
  purchases?: CreditCardPurchase[];
  installments: Installment[];
  invoices: Invoice[];
  invoicePayments: InvoicePayment[];
  budgets: MonthlyBudget[];
  recurringOccurrences: RecurringOccurrence[];
  investments: Investment[];
  referenceDateStr?: string;
}): AggregatedFinancialSummary {
  const {
    yearMonth,
    initialBalanceCents,
    transactions,
    categories,
    creditCards,
    purchases = [],
    installments,
    invoices,
    invoicePayments,
    budgets,
    recurringOccurrences,
    investments,
    referenceDateStr = getTodayDateStr(),
  } = params;

  const previousYearMonth = addMonthsToYearMonth(yearMonth, -1);

  const currentMetrics = calculateMonthlyMetrics({
    yearMonth,
    initialBalanceCents,
    transactions,
    installments,
    invoices,
    invoicePayments,
    referenceDateStr,
  });

  const prevMetrics = calculateMonthlyMetrics({
    yearMonth: previousYearMonth,
    initialBalanceCents,
    transactions,
    installments,
    invoices,
    invoicePayments,
    referenceDateStr,
  });

  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const purchaseMap = new Map(purchases.map((p) => [p.id, p]));
  const budgetMap = new Map(
    budgets.filter((b) => b.year_month === yearMonth).map((b) => [b.category_id, b.limit_cents])
  );

  const expByCat = new Map<string, number>();
  const incByCat = new Map<string, number>();
  let pendingIncomeCents = 0;

  for (const tx of transactions) {
    if (tx.is_invoice_payment || tx.category_id === 'cat_invoice_payment') continue;
    const d = tx.date || tx.due_date || '';
    if (!d.startsWith(yearMonth)) continue;

    if (tx.type === 'expense') {
      expByCat.set(tx.category_id, (expByCat.get(tx.category_id) || 0) + tx.amount_cents);
    } else if (tx.type === 'income') {
      incByCat.set(tx.category_id, (incByCat.get(tx.category_id) || 0) + tx.amount_cents);
      if (tx.status !== 'completed') {
        pendingIncomeCents += tx.amount_cents;
      }
    }
  }

  // Include month's card installments grouped by purchase category when available
  for (const inst of installments) {
    if (inst.cycle_year_month !== yearMonth) continue;
    const linkedPurchase = purchaseMap.get(inst.purchase_id);
    const catKey = linkedPurchase?.category_id || '__cartao__';
    expByCat.set(catKey, (expByCat.get(catKey) || 0) + inst.amount_cents);
  }

  // Same bills summed in overdueExpenseCents, including the ones left from previous months
  const overdueCount = getOpenBills(transactions, yearMonth, referenceDateStr).filter(
    (tx) => deriveTransactionStatus(tx, referenceDateStr) === 'overdue'
  ).length;

  const totalExpForShare = Array.from(expByCat.values()).reduce((a, b) => a + b, 0);
  const totalIncForShare = Array.from(incByCat.values()).reduce((a, b) => a + b, 0);

  const topExpenseCategories: CategorySummaryItem[] = Array.from(expByCat.entries())
    .map(([catId, amountCents]) => {
      const name = catId === '__cartao__' ? 'Cartão de Crédito' : categoryMap.get(catId)?.name || 'Outros';
      const limitCents = budgetMap.get(catId);
      return {
        name,
        amountCents,
        sharePct: pct(amountCents, totalExpForShare),
        budgetLimitCents: limitCents && limitCents > 0 ? limitCents : undefined,
        budgetPct: limitCents && limitCents > 0 ? pct(amountCents, limitCents) : undefined,
      };
    })
    .sort((a, b) => b.amountCents - a.amountCents)
    .slice(0, 10);

  const topIncomeCategories: CategorySummaryItem[] = Array.from(incByCat.entries())
    .map(([catId, amountCents]) => ({
      name: categoryMap.get(catId)?.name || 'Outros',
      amountCents,
      sharePct: pct(amountCents, totalIncForShare),
    }))
    .sort((a, b) => b.amountCents - a.amountCents)
    .slice(0, 6);

  const monthInvoices = invoices.filter((i) => i.year_month === yearMonth && i.total_amount_cents > 0);
  const totalInvoicesCents = monthInvoices.reduce((s, i) => s + i.total_amount_cents, 0);
  const paidInvoicesCents = monthInvoices.reduce((s, i) => s + i.paid_amount_cents, 0);

  const creditLimitTotalCents = creditCards
    .filter((c) => !c.is_archived)
    .reduce((s, c) => s + c.limit_cents, 0);
  const creditLimitUsedCents = installments
    .filter((inst) => !inst.is_liquidated)
    .reduce((s, inst) => s + inst.amount_cents, 0);

  const activeInvestments = investments.filter((inv) => !inv.is_archived);
  const investmentsCurrentCents = activeInvestments.reduce((s, i) => s + i.current_value_cents, 0);
  const investmentsInvestedCents = activeInvestments.reduce((s, i) => s + i.invested_amount_cents, 0);
  const investmentsProfitPct =
    investmentsInvestedCents > 0
      ? Math.round(((investmentsCurrentCents - investmentsInvestedCents) / investmentsInvestedCents) * 1000) / 10
      : 0;

  const pendingOccs = recurringOccurrences.filter(
    (o) => o.year_month === yearMonth && o.status === 'pending_confirmation'
  );
  const pendingRecurringCount = pendingOccs.length;
  const pendingRecurringCents = pendingOccs.reduce((s, o) => s + (o.amount_cents || 0), 0);

  const monthIncomeTotal = currentMetrics.receivedIncomeCents + pendingIncomeCents;
  const monthExpenseTotal =
    currentMetrics.paidExpenseCents +
    currentMetrics.pendingExpenseCents +
    currentMetrics.overdueExpenseCents +
    currentMetrics.creditCardConsumptionCents;
  const prevIncomeTotal = prevMetrics.receivedIncomeCents;
  const prevExpenseTotal =
    prevMetrics.paidExpenseCents +
    prevMetrics.pendingExpenseCents +
    prevMetrics.overdueExpenseCents +
    prevMetrics.creditCardConsumptionCents;

  const savingsRatePct =
    monthIncomeTotal > 0 ? Math.round(((monthIncomeTotal - monthExpenseTotal) / monthIncomeTotal) * 1000) / 10 : 0;

  const remainingDaysInMonth = getRemainingDaysInMonth(yearMonth, referenceDateStr);
  const dailySafeBudgetCents =
    remainingDaysInMonth > 0 && currentMetrics.projectedBalanceCents > 0
      ? Math.floor(currentMetrics.projectedBalanceCents / remainingDaysInMonth)
      : 0;

  return {
    yearMonth,
    previousYearMonth,
    currentBalanceCents: currentMetrics.currentBalanceCents,
    projectedBalanceCents: currentMetrics.projectedBalanceCents,
    incomeCents: monthIncomeTotal,
    expenseCents: monthExpenseTotal,
    pendingIncomeCents,
    pendingExpenseCents: currentMetrics.pendingExpenseCents + currentMetrics.overdueExpenseCents,
    overdueCount,
    overdueCents: currentMetrics.overdueExpenseCents,
    prevIncomeCents: prevIncomeTotal,
    prevExpenseCents: prevExpenseTotal,
    savingsRatePct,
    dailySafeBudgetCents,
    remainingDaysInMonth,
    totalInvoicesCents,
    paidInvoicesCents,
    creditLimitTotalCents,
    creditLimitUsedCents,
    investmentsCurrentCents,
    investmentsInvestedCents,
    investmentsProfitPct,
    pendingRecurringCount,
    pendingRecurringCents,
    topExpenseCategories,
    topIncomeCategories,
  };
}

export function computeLocalAlerts(summary: AggregatedFinancialSummary): LocalInsightAlert[] {
  const alerts: LocalInsightAlert[] = [];

  if (summary.projectedBalanceCents < 0) {
    alerts.push({
      id: 'negative_projection',
      severity: 'danger',
      title: 'Saldo projetado negativo',
      detail: `Considerando pendentes e faturas, o mês pode fechar em ${formatCurrencyBRL(summary.projectedBalanceCents)}.`,
    });
  }

  if (summary.overdueCount > 0) {
    alerts.push({
      id: 'overdue_bills',
      severity: 'danger',
      title: `${summary.overdueCount} conta${summary.overdueCount === 1 ? '' : 's'} vencida${summary.overdueCount === 1 ? '' : 's'}`,
      detail: `Total em atraso: ${formatCurrencyBRL(summary.overdueCents)}. Priorize quitar para evitar juros.`,
    });
  }

  const exceededBudgets = summary.topExpenseCategories.filter((c) => (c.budgetPct ?? 0) > 100);
  const nearBudgets = summary.topExpenseCategories.filter((c) => (c.budgetPct ?? 0) >= 80 && (c.budgetPct ?? 0) <= 100);
  if (exceededBudgets.length > 0) {
    const names = exceededBudgets.map((c) => `${c.name} (${c.budgetPct}%)`).join(', ');
    alerts.push({
      id: 'budget_exceeded',
      severity: 'danger',
      title: 'Orçamento ultrapassado',
      detail: `Acima da meta em: ${names}.`,
    });
  } else if (nearBudgets.length > 0) {
    const names = nearBudgets.map((c) => `${c.name} (${c.budgetPct}%)`).join(', ');
    alerts.push({
      id: 'budget_near',
      severity: 'warning',
      title: 'Orçamento próximo do limite',
      detail: `Atenção nas categorias: ${names}.`,
    });
  }

  if (summary.creditLimitTotalCents > 0) {
    const usedPct = pct(summary.creditLimitUsedCents, summary.creditLimitTotalCents);
    if (usedPct >= 70) {
      alerts.push({
        id: 'card_limit_high',
        severity: 'warning',
        title: `Limite de cartão em ${usedPct}%`,
        detail: `${formatCurrencyBRL(summary.creditLimitUsedCents)} comprometidos de ${formatCurrencyBRL(summary.creditLimitTotalCents)}.`,
      });
    }
  }

  if (summary.prevExpenseCents > 0 && summary.expenseCents > summary.prevExpenseCents) {
    const increasePct = Math.round(((summary.expenseCents - summary.prevExpenseCents) / summary.prevExpenseCents) * 100);
    if (increasePct >= 20) {
      alerts.push({
        id: 'expense_spike',
        severity: 'warning',
        title: `Despesas +${increasePct}% vs mês anterior`,
        detail: `Subiram de ${formatCurrencyBRL(summary.prevExpenseCents)} para ${formatCurrencyBRL(summary.expenseCents)}.`,
      });
    }
  }

  if (summary.pendingRecurringCount > 0) {
    alerts.push({
      id: 'pending_recurring',
      severity: 'info',
      title: `${summary.pendingRecurringCount} recorrência${summary.pendingRecurringCount === 1 ? '' : 's'} para confirmar`,
      detail: 'Confirme os valores na aba Recorrências para manter a projeção exata.',
    });
  }

  if (alerts.length === 0 && summary.incomeCents > 0 && summary.savingsRatePct >= 20) {
    alerts.push({
      id: 'healthy_savings',
      severity: 'ok',
      title: `Boa taxa de economia (${summary.savingsRatePct}%)`,
      detail: `Você está preservando ${formatCurrencyBRL(summary.incomeCents - summary.expenseCents)} neste mês.`,
    });
  }

  if (alerts.length === 0) {
    alerts.push({
      id: 'all_clear',
      severity: 'ok',
      title: 'Tudo sob controle neste mês',
      detail: 'Nenhum alerta crítico de atraso, saldo negativo ou limite de cartão encontrado.',
    });
  }

  return alerts;
}

export function answerLocalQuestion(promptId: LocalQuickPromptId, summary: AggregatedFinancialSummary): string {
  const label = formatYearMonthLabel(summary.yearMonth);
  const prevLabel = formatYearMonthLabel(summary.previousYearMonth);

  switch (promptId) {
    case 'summary': {
      const resultCents = summary.incomeCents - summary.expenseCents;
      const lines = [
        `**Resumo de ${label}**`,
        `- **Receitas do mês:** ${formatCurrencyBRL(summary.incomeCents)} (pendente: ${formatCurrencyBRL(summary.pendingIncomeCents)})`,
        `- **Despesas do mês:** ${formatCurrencyBRL(summary.expenseCents)} (pendente: ${formatCurrencyBRL(summary.pendingExpenseCents)})`,
        `- **Resultado líquido:** ${formatCurrencyBRL(resultCents)}${summary.incomeCents > 0 ? ` (${summary.savingsRatePct}% da renda)` : ''}`,
        `- **Saldo atual:** ${formatCurrencyBRL(summary.currentBalanceCents)}`,
        `- **Saldo projetado:** ${formatCurrencyBRL(summary.projectedBalanceCents)}`,
      ];
      if (summary.topExpenseCategories.length > 0) {
        const top = summary.topExpenseCategories[0];
        lines.push(`- **Maior gasto:** ${top.name} com ${formatCurrencyBRL(top.amountCents)} (${top.sharePct}% do total)`);
      }
      return lines.join('\n');
    }

    case 'save_tips': {
      if (summary.topExpenseCategories.length === 0) {
        return `Ainda não há despesas suficientes em **${label}** para apontar cortes. Registre ou importe seus lançamentos e volte aqui.`;
      }
      const lines = [`**Onde focar para economizar em ${label}**`];
      const top3 = summary.topExpenseCategories.slice(0, 3);
      for (const cat of top3) {
        const cut10 = Math.round(cat.amountCents * 0.1);
        const budgetNote =
          cat.budgetLimitCents && (cat.budgetPct ?? 0) > 100
            ? ` — **ultrapassou o orçamento** (${cat.budgetPct}%)`
            : cat.budgetLimitCents
            ? ` — ${cat.budgetPct}% do orçamento`
            : '';
        lines.push(
          `- **${cat.name}:** ${formatCurrencyBRL(cat.amountCents)} (${cat.sharePct}%)${budgetNote}. Reduzir 10% economiza **${formatCurrencyBRL(cut10)}/mês**.`
        );
      }
      const totalCut10 = top3.reduce((s, c) => s + Math.round(c.amountCents * 0.1), 0);
      lines.push(`\nCortar apenas 10% nas 3 maiores categorias libera **${formatCurrencyBRL(totalCut10)}** neste mês (ou **${formatCurrencyBRL(totalCut10 * 12)}/ano**).`);
      if (summary.overdueCount > 0) {
        lines.push(`- Você também tem **${summary.overdueCount} conta(s) vencida(s)** (${formatCurrencyBRL(summary.overdueCents)}). Quitar primeiro evita juros e multas.`);
      }
      return lines.join('\n');
    }

    case 'compare_prev': {
      const incDiff = summary.incomeCents - summary.prevIncomeCents;
      const expDiff = summary.expenseCents - summary.prevExpenseCents;
      const incPct = summary.prevIncomeCents > 0 ? Math.round((incDiff / summary.prevIncomeCents) * 100) : null;
      const expPct = summary.prevExpenseCents > 0 ? Math.round((expDiff / summary.prevExpenseCents) * 100) : null;

      return [
        `**Comparativo: ${label} vs ${prevLabel}**`,
        `- **Receitas:** ${formatCurrencyBRL(summary.prevIncomeCents)} → ${formatCurrencyBRL(summary.incomeCents)} (${incDiff >= 0 ? '+' : ''}${formatCurrencyBRL(incDiff)}${incPct !== null ? `, ${incPct >= 0 ? '+' : ''}${incPct}%` : ''})`,
        `- **Despesas:** ${formatCurrencyBRL(summary.prevExpenseCents)} → ${formatCurrencyBRL(summary.expenseCents)} (${expDiff >= 0 ? '+' : ''}${formatCurrencyBRL(expDiff)}${expPct !== null ? `, ${expPct >= 0 ? '+' : ''}${expPct}%` : ''})`,
        expDiff > 0
          ? `\nSeus gastos estão **${formatCurrencyBRL(expDiff)} acima** de ${prevLabel}. Vale revisar as maiores categorias.`
          : expDiff < 0
          ? `\nÓtimo sinal: seus gastos caíram **${formatCurrencyBRL(Math.abs(expDiff))}** em relação a ${prevLabel}.`
          : `\nSuas despesas estão estáveis em relação a ${prevLabel}.`,
      ].join('\n');
    }

    case 'cards_status': {
      const remainingInvoice = Math.max(0, summary.totalInvoicesCents - summary.paidInvoicesCents);
      const limitPct = pct(summary.creditLimitUsedCents, summary.creditLimitTotalCents);
      if (summary.creditLimitTotalCents === 0 && summary.totalInvoicesCents === 0) {
        return 'Nenhum cartão ou fatura registrada para este mês.';
      }
      return [
        `**Cartões e Faturas — ${label}**`,
        `- **Faturas do mês:** ${formatCurrencyBRL(summary.totalInvoicesCents)}`,
        `- **Já pago:** ${formatCurrencyBRL(summary.paidInvoicesCents)}`,
        `- **Saldo em aberto:** ${formatCurrencyBRL(remainingInvoice)}`,
        summary.creditLimitTotalCents > 0
          ? `- **Limite comprometido (total):** ${formatCurrencyBRL(summary.creditLimitUsedCents)} de ${formatCurrencyBRL(summary.creditLimitTotalCents)} (${limitPct}%)`
          : '- **Limite total:** não informado',
        limitPct >= 70
          ? '\nDica: tente manter o uso do limite abaixo de 30%–50% para preservar folga no orçamento.'
          : '\nUso do limite dentro de uma faixa confortável.',
      ].join('\n');
    }

    case 'budgets_status': {
      const withBudget = summary.topExpenseCategories.filter((c) => c.budgetLimitCents && c.budgetLimitCents > 0);
      if (withBudget.length === 0) {
        return `Você ainda não definiu orçamentos para **${label}**. Configure metas na aba **Orçamentos** para acompanhar alertas automáticos aqui.`;
      }
      const lines = [`**Orçamentos de ${label}**`];
      for (const c of withBudget) {
        const status = (c.budgetPct ?? 0) > 100 ? 'ultrapassado' : (c.budgetPct ?? 0) >= 80 ? 'atenção' : 'ok';
        lines.push(
          `- **${c.name}:** ${formatCurrencyBRL(c.amountCents)} / ${formatCurrencyBRL(c.budgetLimitCents!)} (${c.budgetPct}% — ${status})`
        );
      }
      return lines.join('\n');
    }

    case 'daily_budget': {
      if (summary.remainingDaysInMonth === 0) {
        return `O mês de **${label}** já foi encerrado. O saldo projetado final foi de **${formatCurrencyBRL(summary.projectedBalanceCents)}**.`;
      }
      if (summary.projectedBalanceCents <= 0) {
        return [
          `**Limite diário em ${label}**`,
          `Seu saldo projetado atual está em **${formatCurrencyBRL(summary.projectedBalanceCents)}**.`,
          `Evite novos gastos variáveis nos próximos **${summary.remainingDaysInMonth} dia(s)** e priorize cobrir as contas pendentes.`,
        ].join('\n');
      }
      return [
        `**Limite diário em ${label}**`,
        `- **Saldo projetado:** ${formatCurrencyBRL(summary.projectedBalanceCents)}`,
        `- **Dias restantes no mês:** ${summary.remainingDaysInMonth}`,
        `- **Margem segura por dia:** **${formatCurrencyBRL(summary.dailySafeBudgetCents)}**`,
        '\nEsse valor já desconta as despesas pendentes e faturas lançadas neste mês.',
      ].join('\n');
    }

    case 'investments': {
      if (summary.investmentsCurrentCents === 0 && summary.investmentsInvestedCents === 0) {
        return 'Você ainda não cadastrou investimentos. Use a aba **Investimentos** para acompanhar aportes, resgates e rentabilidade.';
      }
      const profitCents = summary.investmentsCurrentCents - summary.investmentsInvestedCents;
      return [
        '**Resumo de Investimentos**',
        `- **Valor aplicado:** ${formatCurrencyBRL(summary.investmentsInvestedCents)}`,
        `- **Patrimônio atual:** ${formatCurrencyBRL(summary.investmentsCurrentCents)}`,
        `- **Resultado acumulado:** ${profitCents >= 0 ? '+' : ''}${formatCurrencyBRL(profitCents)} (${summary.investmentsProfitPct >= 0 ? '+' : ''}${summary.investmentsProfitPct}%)`,
      ].join('\n');
    }
  }
}

/**
 * Matches obvious Portuguese questions to instant local reports when desired.
 */
export function matchLocalPrompt(text: string): LocalQuickPromptId | null {
  const norm = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (/\b(resumo|visao geral|como estou|balanco)\b/.test(norm)) return 'summary';
  if (/\b(economizar|cortar|poupar|onde mais gastei|maiores gastos)\b/.test(norm)) return 'save_tips';
  if (/\b(compar|mes anterior|mes passado)\b/.test(norm)) return 'compare_prev';
  if (/\b(cartao|cartoes|fatura|limite)\b/.test(norm)) return 'cards_status';
  if (/\b(orcamento|meta)\b/.test(norm)) return 'budgets_status';
  if (/\b(por dia|diario|gastar hoje)\b/.test(norm)) return 'daily_budget';
  if (/\b(investimento|carteira|patrimonio|dividendo|rendimento)\b/.test(norm)) return 'investments';
  return null;
}

/**
 * Builds the human-readable anonymized summary preview shown to the user before sending to AI.
 */
export function formatSummaryForPreview(summary: AggregatedFinancialSummary): string {
  const lines = [
    `Mês: ${summary.yearMonth} (anterior: ${summary.previousYearMonth})`,
    `Receitas: ${formatCurrencyBRL(summary.incomeCents)} | Anterior: ${formatCurrencyBRL(summary.prevIncomeCents)}`,
    `Despesas: ${formatCurrencyBRL(summary.expenseCents)} | Anterior: ${formatCurrencyBRL(summary.prevExpenseCents)}`,
    `Saldo atual: ${formatCurrencyBRL(summary.currentBalanceCents)} | Projetado: ${formatCurrencyBRL(summary.projectedBalanceCents)}`,
    `Taxa de economia: ${summary.savingsRatePct}% | Margem diária: ${formatCurrencyBRL(summary.dailySafeBudgetCents)}`,
    `Contas vencidas: ${summary.overdueCount} (${formatCurrencyBRL(summary.overdueCents)})`,
    `Faturas do mês: ${formatCurrencyBRL(summary.totalInvoicesCents)} (pago: ${formatCurrencyBRL(summary.paidInvoicesCents)})`,
    `Investimentos: ${formatCurrencyBRL(summary.investmentsCurrentCents)} (rentab.: ${summary.investmentsProfitPct}%)`,
  ];
  if (summary.topExpenseCategories.length > 0) {
    lines.push('Categorias de despesa:');
    for (const c of summary.topExpenseCategories.slice(0, 6)) {
      lines.push(`- ${c.name}: ${formatCurrencyBRL(c.amountCents)} (${c.sharePct}%)`);
    }
  }
  return lines.join('\n');
}
