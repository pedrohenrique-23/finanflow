import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  groupPdfFragmentsIntoLines,
  inferStatementYear,
  parsePdfStatementLines,
} from './pdfStatementImport';
import { Category, Transaction } from './types';

const categories: Category[] = [
  { id: 'cat_food', user_id: 'u1', name: 'Alimentação', type: 'expense', icon: 'utensils', color: '#f97316', is_default: true, is_archived: false },
  { id: 'cat_trans', user_id: 'u1', name: 'Transporte', type: 'expense', icon: 'car', color: '#3b82f6', is_default: true, is_archived: false },
  { id: 'cat_other_exp', user_id: 'u1', name: 'Outros', type: 'expense', icon: 'tag', color: '#64748b', is_default: true, is_archived: false },
  { id: 'cat_salary', user_id: 'u1', name: 'Salário', type: 'income', icon: 'briefcase', color: '#10b981', is_default: true, is_archived: false },
  { id: 'cat_other_inc', user_id: 'u1', name: 'Outros', type: 'income', icon: 'tag', color: '#64748b', is_default: true, is_archived: false },
];

const existingTransactions: Transaction[] = [
  {
    id: 'tx_1',
    user_id: 'u1',
    description: 'Uber Trip',
    amount_cents: 4590,
    type: 'expense',
    category_id: 'cat_trans',
    date: '2026-04-12',
    status: 'completed',
    payment_method: 'account',
  },
];

describe('groupPdfFragmentsIntoLines', () => {
  it('groups fragments by y coordinate top-to-bottom and sorts left-to-right', () => {
    const lines = groupPdfFragmentsIntoLines([
      { str: '-45,90', x: 400, y: 700 },
      { str: '12/04/2026', x: 40, y: 701 },
      { str: 'UBER', x: 140, y: 699.5 },
      { str: 'Extrato Mensal', x: 40, y: 760 },
    ]);

    assert.deepEqual(lines, ['Extrato Mensal', '12/04/2026 UBER -45,90']);
  });
});

describe('inferStatementYear', () => {
  it('detects statement year from period or Portuguese month headers', () => {
    assert.equal(inferStatementYear(['Período: 01/04/2025 a 30/04/2025'], 2026), 2025);
    assert.equal(inferStatementYear(['Fatura Abril de 2026'], 2024), 2026);
    assert.equal(inferStatementYear(['Sem ano aqui'], 2026), 2026);
  });
});

describe('parsePdfStatementLines', () => {
  it('parses full-date bank statement lines with trailing balance and ignores balance summaries', () => {
    const lines = [
      'Extrato de Conta Corrente',
      'Período: 01/04/2026 a 30/04/2026',
      'Saldo anterior 2.000,00',
      '12/04/2026 Uber Trip -45,90 1.954,10',
      '13/04/2026 IFOOD *RESTAURANTE -89,50 1.864,60',
      '15/04/2026 SALARIO EMPRESA +4.500,00 6.364,60',
      '15/04/2026 SALDO DO DIA 6.364,60',
      'Total de entradas 4.500,00',
    ];

    const res = parsePdfStatementLines({
      lines,
      categories,
      existingTransactions,
      referenceYear: 2026,
    });

    assert.equal(res.format, 'pdf');
    assert.equal(res.candidates.length, 3);

    // Duplicate detected against existing Uber Trip
    assert.equal(res.candidates[0].isDuplicate, true);
    assert.equal(res.candidates[0].selected, false);
    assert.equal(res.candidates[0].amountCents, 4590);

    // Expense with running balance stripped cleanly
    assert.equal(res.candidates[1].type, 'expense');
    assert.equal(res.candidates[1].amountCents, 8950);
    assert.equal(res.candidates[1].categoryId, 'cat_food');

    // Income with explicit + sign
    assert.equal(res.candidates[2].type, 'income');
    assert.equal(res.candidates[2].amountCents, 450000);
    assert.equal(res.candidates[2].categoryId, 'cat_salary');
  });

  it('parses date-heading style statements and Portuguese short month dates', () => {
    const lines = [
      'Fatura Abril de 2026',
      '10 ABR',
      'SUPERMERCADO EXTRA R$ 145,20',
      'ESTORNO UBER 20,00 C',
      '11/04 PAGAMENTO RECEBIDO 300,00',
    ];

    const res = parsePdfStatementLines({
      lines,
      categories,
      existingTransactions: [],
      referenceYear: 2026,
    });

    assert.equal(res.candidates.length, 3);
    assert.equal(res.candidates[0].date, '2026-04-10');
    assert.equal(res.candidates[0].type, 'expense');
    assert.equal(res.candidates[0].amountCents, 14520);
    assert.equal(res.candidates[0].categoryId, 'cat_food');

    assert.equal(res.candidates[1].date, '2026-04-10');
    assert.equal(res.candidates[1].type, 'income');
    assert.equal(res.candidates[1].amountCents, 2000);

    assert.equal(res.candidates[2].date, '2026-04-11');
    assert.equal(res.candidates[2].type, 'income');
    assert.equal(res.candidates[2].amountCents, 30000);
  });

  it('neutralizes formula prefixes in descriptions', () => {
    const res = parsePdfStatementLines({
      lines: ['14/04/2026 =SUM(A1:A2) -10,00'],
      categories,
      existingTransactions: [],
      referenceYear: 2026,
    });
    assert.equal(res.candidates.length, 1);
    assert.ok(!res.candidates[0].description.startsWith('='));
  });

  it('warns clearly when PDF appears scanned / image-only', () => {
    const res = parsePdfStatementLines({
      lines: [],
      categories,
      existingTransactions: [],
    });
    assert.equal(res.candidates.length, 0);
    assert.match(res.warnings[0] || '', /escaneado/i);
  });
});
