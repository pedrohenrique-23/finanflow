import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeStatementBuffer,
  parseStatementContent,
  parseCsvRaw,
  detectCsvMapping,
  mapCsvRowsToCandidates,
  parseSignedAmountCents,
} from './statementImport';
import { Category, Transaction } from './types';
import { suggestCategoryId } from '../services/categoryRules';

const categories: Category[] = [
  { id: 'cat_food', user_id: 'u1', name: 'Alimentação', type: 'expense', icon: 'utensils', color: '#f97316', is_default: true, is_archived: false },
  { id: 'cat_trans', user_id: 'u1', name: 'Transporte', type: 'expense', icon: 'car', color: '#3b82f6', is_default: true, is_archived: false },
  { id: 'cat_other_exp', user_id: 'u1', name: 'Outros', type: 'expense', icon: 'tag', color: '#64748b', is_default: true, is_archived: false },
  { id: 'cat_salary', user_id: 'u1', name: 'Salário', type: 'income', icon: 'briefcase', color: '#10b981', is_default: true, is_archived: false },
  { id: 'cat_other_inc', user_id: 'u1', name: 'Outros', type: 'income', icon: 'tag', color: '#64748b', is_default: true, is_archived: false },
];

const existingTransactions: Transaction[] = [
  {
    id: 'tx_existing_1',
    user_id: 'u1',
    description: 'Uber Viagem',
    amount_cents: 3290,
    type: 'expense',
    category_id: 'cat_trans',
    date: '2026-04-10',
    status: 'completed',
    payment_method: 'account',
    origin_id: 'ofx_FITID-001',
  },
];

describe('decodeStatementBuffer', () => {
  it('decodes UTF-8 and falls back to ISO-8859-1 for legacy bank files', () => {
    const utf8 = new TextEncoder().encode('Alimentação').buffer;
    assert.equal(decodeStatementBuffer(utf8), 'Alimentação');

    // "Salário" encoded in ISO-8859-1 (á = 0xE1)
    const latin1 = new Uint8Array([0x53, 0x61, 0x6c, 0xe1, 0x72, 0x69, 0x6f]).buffer;
    assert.equal(decodeStatementBuffer(latin1), 'Salário');
  });
});

describe('parseSignedAmountCents', () => {
  it('handles BR, US, parentheses, and trailing negative formats', () => {
    assert.equal(parseSignedAmountCents('-1.234,56'), -123456);
    assert.equal(parseSignedAmountCents('(45,90)'), -4590);
    assert.equal(parseSignedAmountCents('120,00-'), -12000);
    assert.equal(parseSignedAmountCents('3,500.00'), 350000);
  });
});

describe('parseStatementContent - OFX', () => {
  it('parses SGML OFX (no closing tags), auto-categorizes, and marks FITID duplicates', () => {
    const ofx = `
OFXHEADER:100
DATA:OFXSGML
<OFX>
<BANKMSGSRSV1>
<STMTTRNRS>
<STMTRS>
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260410120000[-3:BRT]
<TRNAMT>-32.90
<FITID>FITID-001
<MEMO>UBER *TRIP
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260412
<TRNAMT>-89.50
<FITID>FITID-002
<MEMO>IFOOD *RESTAURANTE
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260405
<TRNAMT>4500.00
<FITID>FITID-003
<MEMO>SALARIO EMPRESA
</BANKTRANLIST>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>`;

    const result = parseStatementContent({
      fileName: 'extrato.ofx',
      content: ofx,
      categories,
      existingTransactions,
    });

    assert.equal(result.format, 'ofx');
    assert.equal(result.candidates.length, 3);

    assert.equal(result.candidates[0].isDuplicate, true);
    assert.equal(result.candidates[0].selected, false);
    assert.equal(result.candidates[0].duplicateReason, 'Já importado (ID do banco)');

    assert.equal(result.candidates[1].isDuplicate, false);
    assert.equal(result.candidates[1].selected, true);
    assert.equal(result.candidates[1].type, 'expense');
    assert.equal(result.candidates[1].amountCents, 8950);
    assert.equal(result.candidates[1].categoryId, 'cat_food');

    assert.equal(result.candidates[2].type, 'income');
    assert.equal(result.candidates[2].amountCents, 450000);
    assert.equal(result.candidates[2].categoryId, 'cat_salary');
  });

  it('neutralizes formula-like prefixes in descriptions', () => {
    const ofx = `<OFX><STMTTRN><DTPOSTED>20260414</DTPOSTED><TRNAMT>-10.00</TRNAMT><FITID>F9</FITID><MEMO>=cmd|' /C calc'!A0</MEMO></STMTTRN></OFX>`;
    const result = parseStatementContent({
      fileName: 'safe.ofx',
      content: ofx,
      categories,
      existingTransactions: [],
    });
    assert.equal(result.candidates.length, 1);
    assert.ok(!result.candidates[0].description.startsWith('='));
  });
});

describe('parseStatementContent - CSV', () => {
  it('parses semicolon CSV with BR dates/amounts and detects fingerprint duplicates', () => {
    const csv = [
      'Data;Descrição;Valor',
      '10/04/2026;Uber Viagem;-32,90',
      '13/04/2026;Supermercado Extra;-145,20',
      '05/04/2026;Salário Mensal;3.500,00',
    ].join('\n');

    const result = parseStatementContent({
      fileName: 'nubank.csv',
      content: csv,
      categories,
      existingTransactions,
    });

    assert.equal(result.format, 'csv');
    assert.equal(result.candidates.length, 3);
    assert.equal(result.candidates[0].isDuplicate, true);
    assert.equal(result.candidates[0].duplicateReason, 'Já existe no extrato');
    assert.equal(result.candidates[1].categoryId, 'cat_food');
    assert.equal(result.candidates[1].amountCents, 14520);
    assert.equal(result.candidates[2].type, 'income');
    assert.equal(result.candidates[2].amountCents, 350000);
  });

  it('supports separate Entrada and Saída columns', () => {
    const csv = [
      'Data,Histórico,Entrada,Saída',
      '2026-04-01,Salário Empresa,2500.00,',
      '2026-04-02,Uber Centro,,24.50',
    ].join('\n');

    const csvRaw = parseCsvRaw(csv);
    const mapping = detectCsvMapping(csvRaw.headers);
    assert.equal(mapping.amountCol, -1);
    assert.equal(mapping.incomeCol, 2);
    assert.equal(mapping.expenseCol, 3);

    const { candidates } = mapCsvRowsToCandidates({
      csvRaw,
      mapping,
      categories,
      existingTransactions: [],
    });
    assert.equal(candidates.length, 2);
    assert.equal(candidates[0].type, 'income');
    assert.equal(candidates[0].amountCents, 250000);
    assert.equal(candidates[1].type, 'expense');
    assert.equal(candidates[1].amountCents, 2450);
  });
});

describe('suggestCategoryId', () => {
  it('uses learned rules before default heuristics', () => {
    const suggested = suggestCategoryId({
      description: 'UBER EATS PEDIDO',
      type: 'expense',
      categories,
      learnedRules: [
        { pattern: 'uber eats', categoryId: 'cat_food', type: 'expense', updatedAt: '2026-04-15T00:00:00Z' },
      ],
    });
    assert.equal(suggested, 'cat_food');
  });
});
