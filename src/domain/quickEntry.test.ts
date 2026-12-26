import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickEntry, parseBrazilianAmountToCents } from './quickEntry';
import { Category } from './types';
import { LearnedCategoryRule } from '../services/categoryRules';

const categories: Category[] = [
  { id: 'cat_food', user_id: 'u1', name: 'Alimentação', type: 'expense', icon: 'utensils', color: '#f97316', is_default: true, is_archived: false },
  { id: 'cat_trans', user_id: 'u1', name: 'Transporte', type: 'expense', icon: 'car', color: '#3b82f6', is_default: true, is_archived: false },
  { id: 'cat_bills', user_id: 'u1', name: 'Contas e Serviços', type: 'expense', icon: 'zap', color: '#eab308', is_default: true, is_archived: false },
  { id: 'cat_other_exp', user_id: 'u1', name: 'Outros', type: 'expense', icon: 'tag', color: '#64748b', is_default: true, is_archived: false },
  { id: 'cat_salary', user_id: 'u1', name: 'Salário', type: 'income', icon: 'briefcase', color: '#10b981', is_default: true, is_archived: false },
  { id: 'cat_freela', user_id: 'u1', name: 'Freelance', type: 'income', icon: 'laptop', color: '#14b8a6', is_default: true, is_archived: false },
  { id: 'cat_other_inc', user_id: 'u1', name: 'Outros', type: 'income', icon: 'tag', color: '#64748b', is_default: true, is_archived: false },
];

describe('parseBrazilianAmountToCents', () => {
  it('parses Brazilian and US formatted numbers', () => {
    assert.equal(parseBrazilianAmountToCents('45,90'), 4590);
    assert.equal(parseBrazilianAmountToCents('R$ 3.500,00'), 350000);
    assert.equal(parseBrazilianAmountToCents('1,234.56'), 123456);
    assert.equal(parseBrazilianAmountToCents('120'), 12000);
    assert.equal(parseBrazilianAmountToCents('0'), 0);
  });
});

describe('parseQuickEntry', () => {
  it('parses expense with credit card and today date', () => {
    const res = parseQuickEntry({
      text: 'Gastei 45,90 no Uber no crédito hoje',
      categories,
      referenceDateStr: '2026-04-15',
    });
    assert.ok(res);
    assert.equal(res.type, 'expense');
    assert.equal(res.amountCents, 4590);
    assert.equal(res.date, '2026-04-15');
    assert.equal(res.paymentMethod, 'credit_card');
    assert.equal(res.status, 'completed');
    assert.equal(res.categoryId, 'cat_trans');
    assert.equal(res.description, 'Uber');
  });

  it('parses income with thousands separator and day of month', () => {
    const res = parseQuickEntry({
      text: 'Recebi R$ 3.500,00 de salário dia 05',
      categories,
      referenceDateStr: '2026-04-15',
    });
    assert.ok(res);
    assert.equal(res.type, 'income');
    assert.equal(res.amountCents, 350000);
    assert.equal(res.date, '2026-04-05');
    assert.equal(res.paymentMethod, 'account');
    assert.equal(res.categoryId, 'cat_salary');
  });

  it('detects yesterday, explicit date, tomorrow and pending status', () => {
    const yesterday = parseQuickEntry({
      text: 'Paguei 120,50 conta de luz ontem',
      categories,
      referenceDateStr: '2026-04-15',
    });
    assert.ok(yesterday);
    assert.equal(yesterday.date, '2026-04-14');
    assert.equal(yesterday.categoryId, 'cat_bills');

    const tomorrow = parseQuickEntry({
      text: 'Conta de internet 99,90 vence amanhã',
      categories,
      referenceDateStr: '2026-04-15',
    });
    assert.ok(tomorrow);
    assert.equal(tomorrow.date, '2026-04-16');
    assert.equal(tomorrow.status, 'pending');

    const explicit = parseQuickEntry({
      text: 'Mercado 230 em dinheiro 12/05/2026',
      categories,
      referenceDateStr: '2026-04-15',
    });
    assert.ok(explicit);
    assert.equal(explicit.date, '2026-05-12');
    assert.equal(explicit.paymentMethod, 'cash');
    assert.equal(explicit.categoryId, 'cat_food');
  });

  it('prioritizes user learned rules over built-in keywords', () => {
    const learnedRules: LearnedCategoryRule[] = [
      {
        pattern: 'padaria estrela',
        categoryId: 'cat_other_exp',
        type: 'expense',
        updatedAt: '2026-04-10T10:00:00.000Z',
      },
    ];
    const res = parseQuickEntry({
      text: 'Gastei 18,50 na Padaria Estrela hoje',
      categories,
      learnedRules,
      referenceDateStr: '2026-04-15',
    });
    assert.ok(res);
    assert.equal(res.categoryId, 'cat_other_exp');
  });

  it('returns null when no positive monetary amount is present', () => {
    assert.equal(parseQuickEntry({ text: 'Comprei café hoje', categories }), null);
    assert.equal(parseQuickEntry({ text: '   ', categories }), null);
  });
});
