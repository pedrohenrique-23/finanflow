import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMovementToInvestment, calculatePortfolioSummary } from './investments.ts';
import { Investment, InvestmentMovement } from './types.ts';

function makeAsset(overrides: Partial<Investment> = {}): Investment {
  return {
    id: 'inv_1',
    user_id: 'user_1',
    name: 'CDB Nubank 100% CDI',
    category: 'renda_fixa',
    invested_amount_cents: 100000,
    current_value_cents: 120000,
    is_archived: false,
    ...overrides,
  };
}

test('applyMovementToInvestment handles aporte, proportional resgate, rendimento, and ajuste', () => {
  const base = makeAsset({ invested_amount_cents: 100000, current_value_cents: 120000, quantity: 10 });

  // Aporte de R$ 300,00 + 3 cotas
  const afterAporte = applyMovementToInvestment(base, {
    type: 'aporte',
    amountCents: 30000,
    quantityDelta: 3,
  });
  assert.equal(afterAporte.invested_amount_cents, 130000);
  assert.equal(afterAporte.current_value_cents, 150000);
  assert.equal(afterAporte.quantity, 13);

  // Resgate parcial de 50% (R$ 600,00 sobre R$ 1.200,00) reduz custo proporcionalmente para R$ 500,00
  const afterPartialResgate = applyMovementToInvestment(base, {
    type: 'resgate',
    amountCents: 60000,
    quantityDelta: 5,
  });
  assert.equal(afterPartialResgate.invested_amount_cents, 50000);
  assert.equal(afterPartialResgate.current_value_cents, 60000);
  assert.equal(afterPartialResgate.quantity, 5);

  // Resgate total zera saldo e custo aplicado
  const afterFullResgate = applyMovementToInvestment(base, {
    type: 'resgate',
    amountCents: 150000,
  });
  assert.equal(afterFullResgate.invested_amount_cents, 0);
  assert.equal(afterFullResgate.current_value_cents, 0);

  // Rendimento reinvestido aumenta apenas valor atual, preservando custo aplicado
  const afterYieldReinvested = applyMovementToInvestment(base, {
    type: 'rendimento',
    amountCents: 5000,
    reinvested: true,
  });
  assert.equal(afterYieldReinvested.invested_amount_cents, 100000);
  assert.equal(afterYieldReinvested.current_value_cents, 125000);

  // Rendimento pago na conta não infla o valor principal do ativo
  const afterYieldCash = applyMovementToInvestment(base, {
    type: 'rendimento',
    amountCents: 5000,
    reinvested: false,
  });
  assert.equal(afterYieldCash.current_value_cents, 120000);

  // Ajuste de cotação / saldo atualizado define novo valor atual sem alterar custo
  const afterAjuste = applyMovementToInvestment(base, {
    type: 'ajuste',
    amountCents: 135000,
  });
  assert.equal(afterAjuste.invested_amount_cents, 100000);
  assert.equal(afterAjuste.current_value_cents, 135000);
});

test('calculatePortfolioSummary computes totals, profit %, allocation, and monthly movements', () => {
  const investments: Investment[] = [
    makeAsset({ id: 'inv_1', category: 'renda_fixa', invested_amount_cents: 300000, current_value_cents: 330000 }),
    makeAsset({ id: 'inv_2', name: 'MXRF11', category: 'fiis', invested_amount_cents: 100000, current_value_cents: 110000 }),
    makeAsset({ id: 'inv_archived', is_archived: true, invested_amount_cents: 500000, current_value_cents: 500000 }),
  ];

  const movements: InvestmentMovement[] = [
    { id: 'm1', user_id: 'user_1', investment_id: 'inv_1', type: 'aporte', amount_cents: 50000, date: '2026-11-10' },
    { id: 'm2', user_id: 'user_1', investment_id: 'inv_2', type: 'rendimento', amount_cents: 1250, date: '2026-11-15' },
    { id: 'm3', user_id: 'user_1', investment_id: 'inv_1', type: 'resgate', amount_cents: 20000, date: '2026-10-20' },
  ];

  const summary = calculatePortfolioSummary(investments, movements, '2026-11');
  assert.equal(summary.activeCount, 2);
  assert.equal(summary.totalInvestedCents, 400000);
  assert.equal(summary.totalCurrentValueCents, 440000);
  assert.equal(summary.totalProfitCents, 40000);
  assert.equal(Math.round(summary.totalProfitPercent * 100) / 100, 10);
  assert.equal(summary.monthContributionsCents, 50000);
  assert.equal(summary.monthYieldsCents, 1250);
  assert.equal(summary.monthRedemptionsCents, 0);
  assert.equal(summary.allocationByCategory.length, 2);
  assert.equal(summary.allocationByCategory[0].category, 'renda_fixa');
  assert.equal(Math.round(summary.allocationByCategory[0].percentage), 75);
});
