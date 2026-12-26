import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  answerLocalQuestion,
  buildAggregatedSummary,
  computeLocalAlerts,
  formatSummaryForPreview,
  matchLocalPrompt,
} from './assistantAnalytics';
import { Category, CreditCard, Investment, Invoice, MonthlyBudget, RecurringOccurrence, Transaction } from './types';

const categories: Category[] = [
  { id: 'cat_food', user_id: 'u1', name: 'Alimentação', type: 'expense', icon: 'utensils', color: '#f97316', is_default: true, is_archived: false },
  { id: 'cat_trans', user_id: 'u1', name: 'Transporte', type: 'expense', icon: 'car', color: '#3b82f6', is_default: true, is_archived: false },
  { id: 'cat_sal', user_id: 'u1', name: 'Salário', type: 'income', icon: 'briefcase', color: '#10b981', is_default: true, is_archived: false },
];

const transactions: Transaction[] = [
  {
    id: 'tx_1',
    user_id: 'u1',
    description: 'SIGILOSO EMPRESA XYZ CNPJ 123',
    amount_cents: 500000,
    type: 'income',
    category_id: 'cat_sal',
    date: '2026-04-05',
    status: 'completed',
    payment_method: 'account',
  },
  {
    id: 'tx_2',
    user_id: 'u1',
    description: 'RESTAURANTE SECRETO 999',
    amount_cents: 120000,
    type: 'expense',
    category_id: 'cat_food',
    date: '2026-04-10',
    status: 'completed',
    payment_method: 'account',
  },
  {
    id: 'tx_3',
    user_id: 'u1',
    description: 'CONTA ATRASADA PRIVADA',
    amount_cents: 30000,
    type: 'expense',
    category_id: 'cat_trans',
    date: '2026-04-01',
    due_date: '2026-04-01',
    status: 'pending',
    payment_method: 'account',
  },
  {
    id: 'tx_prev',
    user_id: 'u1',
    description: 'MES ANTERIOR',
    amount_cents: 80000,
    type: 'expense',
    category_id: 'cat_food',
    date: '2026-03-10',
    status: 'completed',
    payment_method: 'account',
  },
];

const budgets: MonthlyBudget[] = [
  { id: 'b1', user_id: 'u1', category_id: 'cat_food', year_month: '2026-04', limit_cents: 100000 },
];

const creditCards: CreditCard[] = [
  { id: 'c1', user_id: 'u1', name: 'Card', issuer: 'Bank', limit_cents: 200000, closing_day: 25, due_day: 5, color: '#8b5cf6', is_archived: false },
];

const invoices: Invoice[] = [];
const recurringOccurrences: RecurringOccurrence[] = [];
const investments: Investment[] = [
  {
    id: 'i1',
    user_id: 'u1',
    name: 'Tesouro Selic',
    category: 'renda_fixa',
    invested_amount_cents: 1000000,
    current_value_cents: 1085000,
    liquidity: 'diaria',
    is_archived: false,
    created_at: '2026-01-01',
    updated_at: '2026-04-01',
  },
];

describe('buildAggregatedSummary', () => {
  it('aggregates totals accurately and excludes personal descriptions from preview', () => {
    const summary = buildAggregatedSummary({
      yearMonth: '2026-04',
      initialBalanceCents: 0,
      transactions,
      categories,
      creditCards,
      installments: [],
      invoices,
      invoicePayments: [],
      budgets,
      recurringOccurrences,
      investments,
      referenceDateStr: '2026-04-15',
    });

    assert.equal(summary.incomeCents, 500000);
    assert.equal(summary.expenseCents, 150000);
    assert.equal(summary.prevExpenseCents, 80000);
    assert.equal(summary.overdueCount, 1);
    assert.equal(summary.overdueCents, 30000);
    assert.equal(summary.topExpenseCategories[0].name, 'Alimentação');
    assert.equal(summary.topExpenseCategories[0].budgetPct, 120);
    assert.equal(summary.investmentsProfitPct, 8.5);

    const preview = formatSummaryForPreview(summary);
    assert.ok(!preview.includes('SIGILOSO'));
    assert.ok(!preview.includes('SECRETO'));
    assert.ok(!preview.includes('PRIVADA'));
    assert.ok(preview.includes('Alimentação'));
  });
});

describe('computeLocalAlerts & answerLocalQuestion', () => {
  it('generates overdue, exceeded budget, and expense spike alerts', () => {
    const summary = buildAggregatedSummary({
      yearMonth: '2026-04',
      initialBalanceCents: 0,
      transactions,
      categories,
      creditCards,
      installments: [],
      invoices,
      invoicePayments: [],
      budgets,
      recurringOccurrences,
      investments,
      referenceDateStr: '2026-04-15',
    });

    const alerts = computeLocalAlerts(summary);
    const ids = new Set(alerts.map((a) => a.id));
    assert.ok(ids.has('overdue_bills'));
    assert.ok(ids.has('budget_exceeded'));
    assert.ok(ids.has('expense_spike'));

    const tips = answerLocalQuestion('save_tips', summary);
    assert.match(tips, /Alimentação/);
    assert.match(tips, /10%/);

    assert.equal(matchLocalPrompt('Onde posso economizar?'), 'save_tips');
    assert.equal(matchLocalPrompt('Como estão meus cartões e faturas'), 'cards_status');
    assert.equal(matchLocalPrompt('Monte uma planilha para viagem'), null);
  });
});
