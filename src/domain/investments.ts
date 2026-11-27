import {
  Investment,
  InvestmentCategory,
  InvestmentLiquidity,
  InvestmentMovement,
  InvestmentMovementType,
} from './types';

export interface InvestmentCategoryMeta {
  id: InvestmentCategory;
  label: string;
  shortLabel: string;
  color: string;
}

export const INVESTMENT_CATEGORIES: InvestmentCategoryMeta[] = [
  { id: 'renda_fixa', label: 'Renda Fixa', shortLabel: 'Renda Fixa', color: '#22c55e' },
  { id: 'acoes', label: 'Ações', shortLabel: 'Ações', color: '#3b82f6' },
  { id: 'fiis', label: 'Fundos Imobiliários', shortLabel: 'FIIs', color: '#8b5cf6' },
  { id: 'fundos', label: 'Fundos & ETFs', shortLabel: 'Fundos/ETFs', color: '#06b6d4' },
  { id: 'cripto', label: 'Criptomoedas', shortLabel: 'Cripto', color: '#f59e0b' },
  { id: 'outros', label: 'Outros Ativos', shortLabel: 'Outros', color: '#64748b' },
];

export const LIQUIDITY_LABELS: Record<InvestmentLiquidity, string> = {
  diaria: 'Liquidez Diária',
  d_plus: 'Resgate Programado (D+)',
  no_vencimento: 'No Vencimento',
};

export const MOVEMENT_TYPE_LABELS: Record<InvestmentMovementType, string> = {
  aporte: 'Aporte',
  resgate: 'Resgate',
  rendimento: 'Rendimento / Provento',
  ajuste: 'Atualização de Valor',
};

export function getInvestmentCategoryMeta(category: InvestmentCategory): InvestmentCategoryMeta {
  return (
    INVESTMENT_CATEGORIES.find((c) => c.id === category) ||
    INVESTMENT_CATEGORIES[INVESTMENT_CATEGORIES.length - 1]
  );
}

export function applyMovementToInvestment(
  investment: Investment,
  params: {
    type: InvestmentMovementType;
    amountCents: number;
    quantityDelta?: number;
    reinvested?: boolean;
  }
): Investment {
  const { type, amountCents, quantityDelta = 0, reinvested = true } = params;
  const safeAmount = Math.max(0, Math.round(amountCents));
  let invested = investment.invested_amount_cents;
  let current = investment.current_value_cents;
  let quantity = investment.quantity;

  if (type === 'aporte') {
    invested += safeAmount;
    current += safeAmount;
    if (quantityDelta !== 0 || quantity !== undefined) {
      quantity = Math.max(0, Number(((quantity || 0) + quantityDelta).toFixed(6)));
    }
  } else if (type === 'resgate') {
    if (current <= 0 || safeAmount >= current) {
      invested = 0;
      current = 0;
    } else {
      const proportionalCost = Math.round((invested * safeAmount) / current);
      invested = Math.max(0, invested - proportionalCost);
      current = Math.max(0, current - safeAmount);
    }
    if (quantity !== undefined && quantityDelta !== 0) {
      quantity = Math.max(0, Number((quantity - Math.abs(quantityDelta)).toFixed(6)));
    }
  } else if (type === 'rendimento') {
    if (reinvested) {
      current += safeAmount;
    }
  } else if (type === 'ajuste') {
    current = safeAmount;
    if (quantityDelta !== 0) {
      quantity = Math.max(0, Number(quantityDelta.toFixed(6)));
    }
  }

  return {
    ...investment,
    invested_amount_cents: invested,
    current_value_cents: current,
    quantity,
    updated_at: new Date().toISOString(),
  };
}

export interface AllocationItem {
  category: InvestmentCategory;
  label: string;
  shortLabel: string;
  color: string;
  valueCents: number;
  investedCents: number;
  percentage: number;
  count: number;
}

export interface PortfolioSummary {
  totalInvestedCents: number;
  totalCurrentValueCents: number;
  totalProfitCents: number;
  totalProfitPercent: number;
  monthContributionsCents: number;
  monthRedemptionsCents: number;
  monthYieldsCents: number;
  activeCount: number;
  allocationByCategory: AllocationItem[];
}

export function calculatePortfolioSummary(
  investments: Investment[],
  movements: InvestmentMovement[],
  yearMonth?: string
): PortfolioSummary {
  const active = investments.filter((inv) => !inv.is_archived);
  let totalInvestedCents = 0;
  let totalCurrentValueCents = 0;

  const byCat = new Map<
    InvestmentCategory,
    { valueCents: number; investedCents: number; count: number }
  >();

  for (const inv of active) {
    totalInvestedCents += inv.invested_amount_cents;
    totalCurrentValueCents += inv.current_value_cents;

    const prev = byCat.get(inv.category) || { valueCents: 0, investedCents: 0, count: 0 };
    byCat.set(inv.category, {
      valueCents: prev.valueCents + inv.current_value_cents,
      investedCents: prev.investedCents + inv.invested_amount_cents,
      count: prev.count + 1,
    });
  }

  const totalProfitCents = totalCurrentValueCents - totalInvestedCents;
  const totalProfitPercent =
    totalInvestedCents > 0 ? (totalProfitCents / totalInvestedCents) * 100 : 0;

  let monthContributionsCents = 0;
  let monthRedemptionsCents = 0;
  let monthYieldsCents = 0;

  for (const mov of movements) {
    if (yearMonth && !mov.date.startsWith(yearMonth)) continue;
    if (mov.type === 'aporte') monthContributionsCents += mov.amount_cents;
    else if (mov.type === 'resgate') monthRedemptionsCents += mov.amount_cents;
    else if (mov.type === 'rendimento') monthYieldsCents += mov.amount_cents;
  }

  const allocationByCategory: AllocationItem[] = Array.from(byCat.entries())
    .map(([category, stats]) => {
      const meta = getInvestmentCategoryMeta(category);
      return {
        category,
        label: meta.label,
        shortLabel: meta.shortLabel,
        color: meta.color,
        valueCents: stats.valueCents,
        investedCents: stats.investedCents,
        percentage:
          totalCurrentValueCents > 0 ? (stats.valueCents / totalCurrentValueCents) * 100 : 0,
        count: stats.count,
      };
    })
    .sort((a, b) => b.valueCents - a.valueCents);

  return {
    totalInvestedCents,
    totalCurrentValueCents,
    totalProfitCents,
    totalProfitPercent,
    monthContributionsCents,
    monthRedemptionsCents,
    monthYieldsCents,
    activeCount: active.length,
    allocationByCategory,
  };
}
