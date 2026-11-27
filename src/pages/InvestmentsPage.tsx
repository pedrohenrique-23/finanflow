import React, { useMemo, useState } from 'react';
import {
  TrendingUp,
  PlusCircle,
  Wallet,
  ArrowUpRight,
  ArrowDownRight,
  Search,
  Edit3,
  Trash2,
  Coins,
  RefreshCw,
  ArrowDownToLine,
  ArrowUpFromLine,
  PieChart as PieChartIcon,
} from 'lucide-react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { useApp } from '../context/AppContext';
import {
  Investment,
  InvestmentCategory,
  InvestmentLiquidity,
  InvestmentMovementType,
} from '../domain/types';
import {
  INVESTMENT_CATEGORIES,
  LIQUIDITY_LABELS,
  MOVEMENT_TYPE_LABELS,
  calculatePortfolioSummary,
  getInvestmentCategoryMeta,
} from '../domain/investments';
import {
  formatCurrencyBRL,
  formatDateBRL,
  fromCents,
  getTodayDateStr,
  toCents,
} from '../domain/finance';

export const InvestmentsPage: React.FC = () => {
  const {
    investments,
    investmentMovements,
    metrics,
    selectedYearMonth,
    addInvestment,
    updateInvestment,
    deleteInvestment,
    addInvestmentMovement,
    deleteInvestmentMovement,
  } = useApp();

  const [categoryFilter, setCategoryFilter] = useState<'all' | InvestmentCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [movementScope, setMovementScope] = useState<'month' | 'all'>('month');

  // Asset Create/Edit Modal
  const [isAssetModalOpen, setIsAssetModalOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<Investment | null>(null);
  const [assetName, setAssetName] = useState('');
  const [assetTicker, setAssetTicker] = useState('');
  const [assetCategory, setAssetCategory] = useState<InvestmentCategory>('renda_fixa');
  const [assetInstitution, setAssetInstitution] = useState('');
  const [assetYieldLabel, setAssetYieldLabel] = useState('');
  const [assetLiquidity, setAssetLiquidity] = useState<InvestmentLiquidity>('diaria');
  const [assetMaturityDate, setAssetMaturityDate] = useState('');
  const [assetInvestedStr, setAssetInvestedStr] = useState('');
  const [assetCurrentStr, setAssetCurrentStr] = useState('');
  const [assetQuantityStr, setAssetQuantityStr] = useState('');
  const [assetNotes, setAssetNotes] = useState('');
  const [debitFromAccount, setDebitFromAccount] = useState(false);
  const [assetEntryDate, setAssetEntryDate] = useState(getTodayDateStr());
  const [assetError, setAssetError] = useState('');
  const [isSubmittingAsset, setIsSubmittingAsset] = useState(false);

  // Movement Modal (Aporte / Resgate / Rendimento / Ajuste)
  const [movementTarget, setMovementTarget] = useState<Investment | null>(null);
  const [movementType, setMovementType] = useState<InvestmentMovementType>('aporte');
  const [movementAmountStr, setMovementAmountStr] = useState('');
  const [movementDate, setMovementDate] = useState(getTodayDateStr());
  const [movementQtyStr, setMovementQtyStr] = useState('');
  const [movementReinvested, setMovementReinvested] = useState(true);
  const [movementReflectInAccount, setMovementReflectInAccount] = useState(true);
  const [movementNotes, setMovementNotes] = useState('');
  const [movementError, setMovementError] = useState('');
  const [isSubmittingMovement, setIsSubmittingMovement] = useState(false);

  // Delete confirmation modal
  const [assetToDelete, setAssetToDelete] = useState<Investment | null>(null);

  const summary = useMemo(
    () => calculatePortfolioSummary(investments, investmentMovements, selectedYearMonth),
    [investments, investmentMovements, selectedYearMonth]
  );

  const activeAssets = useMemo(
    () => investments.filter((inv) => !inv.is_archived),
    [investments]
  );

  const filteredAssets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeAssets
      .filter((inv) => {
        if (categoryFilter !== 'all' && inv.category !== categoryFilter) return false;
        if (!q) return true;
        return (
          inv.name.toLowerCase().includes(q) ||
          (inv.ticker || '').toLowerCase().includes(q) ||
          (inv.institution || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.current_value_cents - a.current_value_cents);
  }, [activeAssets, categoryFilter, searchQuery]);

  const filteredMovements = useMemo(() => {
    return investmentMovements
      .filter((m) => (movementScope === 'month' ? m.date.startsWith(selectedYearMonth) : true))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [investmentMovements, movementScope, selectedYearMonth]);

  const totalPatrimonyCents = metrics.currentBalanceCents + summary.totalCurrentValueCents;

  const openNewAssetModal = () => {
    setEditingAsset(null);
    setAssetName('');
    setAssetTicker('');
    setAssetCategory('renda_fixa');
    setAssetInstitution('');
    setAssetYieldLabel('');
    setAssetLiquidity('diaria');
    setAssetMaturityDate('');
    setAssetInvestedStr('');
    setAssetCurrentStr('');
    setAssetQuantityStr('');
    setAssetNotes('');
    setDebitFromAccount(false);
    setAssetEntryDate(getTodayDateStr());
    setAssetError('');
    setIsAssetModalOpen(true);
  };

  const openEditAssetModal = (inv: Investment) => {
    setEditingAsset(inv);
    setAssetName(inv.name);
    setAssetTicker(inv.ticker || '');
    setAssetCategory(inv.category);
    setAssetInstitution(inv.institution || '');
    setAssetYieldLabel(inv.yield_rate_label || '');
    setAssetLiquidity(inv.liquidity || 'diaria');
    setAssetMaturityDate(inv.maturity_date || '');
    setAssetInvestedStr(String(fromCents(inv.invested_amount_cents)));
    setAssetCurrentStr(String(fromCents(inv.current_value_cents)));
    setAssetQuantityStr(inv.quantity !== undefined ? String(inv.quantity) : '');
    setAssetNotes(inv.notes || '');
    setDebitFromAccount(false);
    setAssetEntryDate(getTodayDateStr());
    setAssetError('');
    setIsAssetModalOpen(true);
  };

  const handleSaveAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    setAssetError('');

    const trimmedName = assetName.trim();
    if (!trimmedName) {
      setAssetError('Informe o nome do investimento.');
      return;
    }

    const investedVal = parseFloat((assetInvestedStr || '0').replace(',', '.'));
    if (isNaN(investedVal) || investedVal < 0) {
      setAssetError('Informe um valor aplicado válido (maior ou igual a zero).');
      return;
    }

    const currentRaw = assetCurrentStr.trim() === '' ? investedVal : parseFloat(assetCurrentStr.replace(',', '.'));
    if (isNaN(currentRaw) || currentRaw < 0) {
      setAssetError('Informe um valor atual válido.');
      return;
    }

    const parsedQty = assetQuantityStr.trim() ? parseFloat(assetQuantityStr.replace(',', '.')) : undefined;
    if (parsedQty !== undefined && (isNaN(parsedQty) || parsedQty < 0)) {
      setAssetError('Quantidade inválida.');
      return;
    }

    setIsSubmittingAsset(true);
    try {
      const payload = {
        name: trimmedName,
        ticker: assetTicker.trim().toUpperCase() || undefined,
        category: assetCategory,
        institution: assetInstitution.trim() || undefined,
        yield_rate_label: assetYieldLabel.trim() || undefined,
        liquidity: assetLiquidity,
        maturity_date: assetMaturityDate || undefined,
        invested_amount_cents: toCents(investedVal),
        current_value_cents: toCents(currentRaw),
        quantity: parsedQty,
        notes: assetNotes.trim() || undefined,
      };

      if (editingAsset) {
        await updateInvestment({
          ...editingAsset,
          ...payload,
        });
      } else {
        await addInvestment(payload, {
          debitFromAccount,
          entryDate: assetEntryDate || getTodayDateStr(),
        });
      }
      setIsAssetModalOpen(false);
    } finally {
      setIsSubmittingAsset(false);
    }
  };

  const openMovementModal = (inv: Investment, initialType: InvestmentMovementType) => {
    setMovementTarget(inv);
    setMovementType(initialType);
    setMovementAmountStr(initialType === 'ajuste' ? String(fromCents(inv.current_value_cents)) : '');
    setMovementDate(getTodayDateStr());
    setMovementQtyStr('');
    setMovementReinvested(initialType === 'rendimento');
    setMovementReflectInAccount(initialType === 'aporte' || initialType === 'resgate');
    setMovementNotes('');
    setMovementError('');
  };

  const handleSaveMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movementTarget) return;
    setMovementError('');

    const val = parseFloat(movementAmountStr.replace(',', '.'));
    if (isNaN(val) || (movementType === 'ajuste' ? val < 0 : val <= 0)) {
      setMovementError(
        movementType === 'ajuste'
          ? 'Informe um novo valor atual válido.'
          : 'Informe um valor maior que zero.'
      );
      return;
    }

    const amountCents = toCents(val);
    if (movementType === 'resgate' && amountCents > movementTarget.current_value_cents) {
      setMovementError(
        `O resgate não pode exceder o saldo atual do ativo (${formatCurrencyBRL(movementTarget.current_value_cents)}).`
      );
      return;
    }

    const qtyDelta = movementQtyStr.trim() ? parseFloat(movementQtyStr.replace(',', '.')) : undefined;
    if (qtyDelta !== undefined && (isNaN(qtyDelta) || qtyDelta < 0)) {
      setMovementError('Quantidade inválida.');
      return;
    }

    setIsSubmittingMovement(true);
    try {
      await addInvestmentMovement({
        investmentId: movementTarget.id,
        type: movementType,
        amountCents,
        date: movementDate || getTodayDateStr(),
        quantityDelta: qtyDelta,
        reinvested: movementType === 'rendimento' ? movementReinvested : undefined,
        reflectInAccount:
          movementType === 'ajuste'
            ? false
            : movementType === 'rendimento'
              ? !movementReinvested && movementReflectInAccount
              : movementReflectInAccount,
        notes: movementNotes.trim() || undefined,
      });
      setMovementTarget(null);
    } finally {
      setIsSubmittingMovement(false);
    }
  };

  const handleConfirmDeleteAsset = async () => {
    if (!assetToDelete) return;
    await deleteInvestment(assetToDelete.id);
    setAssetToDelete(null);
  };

  const profitIsPositive = summary.totalProfitCents >= 0;

  return (
    <div className="investments-page">
      {/* Top 4 KPI Summary Cards */}
      <div className="metrics-grid metrics-grid-4" style={{ marginBottom: '1.5rem' }}>
        <div className="metric-card primary">
          <div className="metric-header">
            <span className="metric-title">Patrimônio Investido</span>
            <div className="metric-icon-wrap" style={{ backgroundColor: 'var(--color-income-bg)', color: 'var(--color-income)' }}>
              <TrendingUp size={18} />
            </div>
          </div>
          <div className="metric-value" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {formatCurrencyBRL(summary.totalCurrentValueCents)}
          </div>
          <div className="metric-footer" style={{ fontVariantNumeric: 'tabular-nums' }}>
            Patrimônio total c/ caixa: {formatCurrencyBRL(totalPatrimonyCents)}
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-header">
            <span className="metric-title">Total Aplicado</span>
            <div className="metric-icon-wrap" style={{ backgroundColor: 'var(--color-info-bg)', color: 'var(--color-info)' }}>
              <Wallet size={18} />
            </div>
          </div>
          <div className="metric-value" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {formatCurrencyBRL(summary.totalInvestedCents)}
          </div>
          <div className="metric-footer">
            {summary.activeCount} {summary.activeCount === 1 ? 'ativo na carteira' : 'ativos na carteira'}
          </div>
        </div>

        <div className={`metric-card ${profitIsPositive ? 'success' : 'danger'}`}>
          <div className="metric-header">
            <span className="metric-title">Rentabilidade Acumulada</span>
            <div
              className="metric-icon-wrap"
              style={{
                backgroundColor: profitIsPositive ? 'var(--color-income-bg)' : 'var(--color-expense-bg)',
                color: profitIsPositive ? 'var(--color-income)' : 'var(--color-expense)',
              }}
            >
              {profitIsPositive ? <ArrowUpRight size={18} /> : <ArrowDownRight size={18} />}
            </div>
          </div>
          <div
            className={`metric-value ${profitIsPositive ? 'income' : 'expense'}`}
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {profitIsPositive ? '+' : ''}
            {formatCurrencyBRL(summary.totalProfitCents)}
          </div>
          <div className="metric-footer" style={{ fontVariantNumeric: 'tabular-nums' }}>
            Retorno: {profitIsPositive ? '+' : ''}
            {summary.totalProfitPercent.toFixed(2).replace('.', ',')}% sobre o aplicado
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-header">
            <span className="metric-title">Movimentações no Mês</span>
            <div className="metric-icon-wrap" style={{ backgroundColor: 'rgba(139, 92, 246, 0.15)', color: '#8b5cf6' }}>
              <Coins size={18} />
            </div>
          </div>
          <div className="metric-value" style={{ fontVariantNumeric: 'tabular-nums' }}>
            {formatCurrencyBRL(summary.monthContributionsCents)}
          </div>
          <div className="metric-footer" style={{ fontVariantNumeric: 'tabular-nums' }}>
            Aportes · Proventos: {formatCurrencyBRL(summary.monthYieldsCents)}
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="transactions-filter-bar">
        <div className="filters-group" style={{ flex: 1 }}>
          <div className="search-input-wrapper">
            <Search size={16} className="search-icon-pos" />
            <input
              type="text"
              className="form-input search-input"
              placeholder="Buscar ativo, ticker ou corretora..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Buscar investimentos"
            />
          </div>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '0.25rem',
              padding: '0.25rem',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--bg-surface-elevated)',
              border: '1px solid var(--border-subtle)',
            }}
            role="tablist"
            aria-label="Filtrar por classe de investimento"
          >
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className="btn btn-sm"
              style={{
                backgroundColor: categoryFilter === 'all' ? 'var(--bg-surface)' : 'transparent',
                color: categoryFilter === 'all' ? 'var(--text-primary)' : 'var(--text-muted)',
                boxShadow: categoryFilter === 'all' ? 'var(--shadow-sm)' : 'none',
                border: 'none',
              }}
            >
              Todos
            </button>
            {INVESTMENT_CATEGORIES.map((cat) => {
              const active = categoryFilter === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id)}
                  className="btn btn-sm"
                  style={{
                    backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                    color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                    boxShadow: active ? 'var(--shadow-sm)' : 'none',
                    border: 'none',
                  }}
                >
                  {cat.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <button onClick={openNewAssetModal} className="btn btn-primary" style={{ flexShrink: 0 }}>
          <PlusCircle size={16} />
          <span>Novo Investimento</span>
        </button>
      </div>

      {/* Main Content */}
      {activeAssets.length === 0 ? (
        <div className="card">
          <div className="empty-state" style={{ padding: '3rem 1.5rem' }}>
            <div
              style={{
                width: 56,
                height: 56,
                borderRadius: 'var(--radius-lg)',
                backgroundColor: 'var(--color-income-bg)',
                color: 'var(--brand-primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 1rem',
              }}
            >
              <TrendingUp size={28} />
            </div>
            <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 700, marginBottom: '0.5rem' }}>
              Comece a acompanhar seus investimentos
            </h3>
            <p className="empty-desc" style={{ maxWidth: 460, margin: '0 auto 1.25rem' }}>
              Cadastre aplicações em Renda Fixa, Ações, FIIs, Fundos ou Criptomoedas, registre
              aportes, resgates e rendimentos e acompanhe sua rentabilidade consolidada.
            </p>
            <button onClick={openNewAssetModal} className="btn btn-primary">
              <PlusCircle size={16} />
              <span>Cadastrar Primeiro Investimento</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="dashboard-sections-grid" style={{ marginBottom: '1.5rem' }}>
            {/* Left: Portfolio Table / Cards */}
            <div>
              <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                <div
                  className="card-header"
                  style={{
                    padding: '1rem 1.25rem',
                    marginBottom: 0,
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <div>
                    <h2 className="card-title">Carteira de Ativos</h2>
                    <span className="card-subtitle">
                      {filteredAssets.length}{' '}
                      {filteredAssets.length === 1 ? 'ativo exibido' : 'ativos exibidos'}
                    </span>
                  </div>
                </div>

                {filteredAssets.length === 0 ? (
                  <div className="empty-state" style={{ padding: '2.5rem 1rem' }}>
                    <p className="empty-desc">Nenhum investimento encontrado para este filtro.</p>
                  </div>
                ) : (
                  <>
                    {/* Desktop Table */}
                    <div className="tx-desktop-table-wrap" style={{ overflowX: 'auto' }}>
                      <table className="tx-table">
                        <thead>
                          <tr>
                            <th>Ativo & Detalhes</th>
                            <th>Classe</th>
                            <th style={{ textAlign: 'right' }}>Aplicado</th>
                            <th style={{ textAlign: 'right' }}>Valor Atual</th>
                            <th style={{ textAlign: 'right' }}>Resultado</th>
                            <th style={{ textAlign: 'right' }}>Ações</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredAssets.map((inv) => {
                            const catMeta = getInvestmentCategoryMeta(inv.category);
                            const profitCents = inv.current_value_cents - inv.invested_amount_cents;
                            const profitPct =
                              inv.invested_amount_cents > 0
                                ? (profitCents / inv.invested_amount_cents) * 100
                                : 0;
                            const isGain = profitCents >= 0;

                            const metaParts: string[] = [];
                            if (inv.ticker) metaParts.push(inv.ticker);
                            if (inv.institution) metaParts.push(inv.institution);
                            if (inv.yield_rate_label) metaParts.push(inv.yield_rate_label);
                            if (inv.quantity !== undefined && inv.quantity > 0) {
                              metaParts.push(`${inv.quantity} un.`);
                            }

                            return (
                              <tr key={inv.id}>
                                <td>
                                  <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                                    {inv.name}
                                  </div>
                                  {metaParts.length > 0 && (
                                    <div className="tx-meta-sub" style={{ marginTop: '0.2rem' }}>
                                      {metaParts.map((part, idx) => (
                                        <React.Fragment key={`${inv.id}-meta-${idx}`}>
                                          {idx > 0 && <span aria-hidden="true">·</span>}
                                          <span>{part}</span>
                                        </React.Fragment>
                                      ))}
                                    </div>
                                  )}
                                </td>
                                <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                                  {catMeta.shortLabel}
                                </td>
                                <td
                                  className="tx-amount-col"
                                  style={{
                                    color: 'var(--text-secondary)',
                                    fontWeight: 500,
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                >
                                  {formatCurrencyBRL(inv.invested_amount_cents)}
                                </td>
                                <td
                                  className="tx-amount-col"
                                  style={{
                                    color: 'var(--text-primary)',
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                >
                                  {formatCurrencyBRL(inv.current_value_cents)}
                                </td>
                                <td
                                  className="tx-amount-col"
                                  style={{
                                    color: isGain ? 'var(--color-income)' : 'var(--color-expense)',
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                >
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem' }}>
                                    {isGain ? <ArrowUpRight size={14} /> : <ArrowDownRight size={14} />}
                                    <span>
                                      {isGain ? '+' : ''}
                                      {formatCurrencyBRL(profitCents)}
                                    </span>
                                  </div>
                                  <div style={{ fontSize: 'var(--text-xs)', opacity: 0.85 }}>
                                    {isGain ? '+' : ''}
                                    {profitPct.toFixed(2).replace('.', ',')}%
                                  </div>
                                </td>
                                <td className="tx-actions-col">
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
                                    <button
                                      type="button"
                                      onClick={() => openMovementModal(inv, 'aporte')}
                                      className="btn-icon"
                                      title="Novo aporte"
                                      aria-label={`Aportar em ${inv.name}`}
                                      style={{ color: 'var(--color-income)' }}
                                    >
                                      <ArrowDownToLine size={15} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openMovementModal(inv, 'resgate')}
                                      className="btn-icon"
                                      title="Registrar resgate"
                                      aria-label={`Resgatar de ${inv.name}`}
                                      style={{ color: 'var(--color-warning)' }}
                                    >
                                      <ArrowUpFromLine size={15} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openMovementModal(inv, 'rendimento')}
                                      className="btn-icon"
                                      title="Registrar rendimento ou provento"
                                      aria-label={`Registrar rendimento de ${inv.name}`}
                                      style={{ color: 'var(--color-info)' }}
                                    >
                                      <Coins size={15} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openMovementModal(inv, 'ajuste')}
                                      className="btn-icon"
                                      title="Atualizar saldo atual"
                                      aria-label={`Atualizar valor de ${inv.name}`}
                                    >
                                      <RefreshCw size={15} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditAssetModal(inv)}
                                      className="btn-icon"
                                      title="Editar ativo"
                                      aria-label={`Editar ${inv.name}`}
                                    >
                                      <Edit3 size={15} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setAssetToDelete(inv)}
                                      className="btn-icon"
                                      title="Excluir ativo"
                                      aria-label={`Excluir ${inv.name}`}
                                      style={{ color: 'var(--color-expense)' }}
                                    >
                                      <Trash2 size={15} />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Mobile Cards */}
                    <div className="tx-mobile-list" style={{ padding: '0.85rem' }}>
                      {filteredAssets.map((inv) => {
                        const catMeta = getInvestmentCategoryMeta(inv.category);
                        const profitCents = inv.current_value_cents - inv.invested_amount_cents;
                        const profitPct =
                          inv.invested_amount_cents > 0
                            ? (profitCents / inv.invested_amount_cents) * 100
                            : 0;
                        const isGain = profitCents >= 0;

                        return (
                          <div key={`mob-${inv.id}`} className="tx-mobile-card">
                            <div className="tx-mobile-card-header">
                              <div>
                                <div className="tx-mobile-card-title">{inv.name}</div>
                                <div className="tx-meta-sub" style={{ marginTop: '0.2rem' }}>
                                  <span>{catMeta.shortLabel}</span>
                                  {inv.ticker && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>{inv.ticker}</span>
                                    </>
                                  )}
                                  {inv.institution && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>{inv.institution}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                              <div className="tx-mobile-card-amount" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                <div>{formatCurrencyBRL(inv.current_value_cents)}</div>
                                <div
                                  style={{
                                    fontSize: 'var(--text-xs)',
                                    fontWeight: 600,
                                    color: isGain ? 'var(--color-income)' : 'var(--color-expense)',
                                  }}
                                >
                                  {isGain ? '+' : ''}
                                  {profitPct.toFixed(2).replace('.', ',')}%
                                </div>
                              </div>
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                fontSize: 'var(--text-xs)',
                                color: 'var(--text-muted)',
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              <span>Aplicado: {formatCurrencyBRL(inv.invested_amount_cents)}</span>
                              <span>
                                Resultado: {isGain ? '+' : ''}
                                {formatCurrencyBRL(profitCents)}
                              </span>
                            </div>

                            <div className="tx-mobile-card-footer" style={{ flexWrap: 'wrap' }}>
                              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                                <button
                                  type="button"
                                  onClick={() => openMovementModal(inv, 'aporte')}
                                  className="btn btn-secondary btn-sm"
                                >
                                  Aportar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openMovementModal(inv, 'resgate')}
                                  className="btn btn-secondary btn-sm"
                                >
                                  Resgatar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openMovementModal(inv, 'ajuste')}
                                  className="btn btn-secondary btn-sm"
                                >
                                  Atualizar
                                </button>
                              </div>
                              <div style={{ display: 'flex', gap: '0.25rem' }}>
                                <button
                                  type="button"
                                  onClick={() => openEditAssetModal(inv)}
                                  className="btn-icon"
                                  aria-label={`Editar ${inv.name}`}
                                >
                                  <Edit3 size={15} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setAssetToDelete(inv)}
                                  className="btn-icon"
                                  aria-label={`Excluir ${inv.name}`}
                                  style={{ color: 'var(--color-expense)' }}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Right: Allocation Breakdown */}
            <div className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">
                    <PieChartIcon size={18} style={{ color: 'var(--brand-primary)' }} />
                    <span>Alocação da Carteira</span>
                  </h2>
                  <span className="card-subtitle">Distribuição por classe de ativo</span>
                </div>
              </div>

              {summary.allocationByCategory.length > 0 && summary.totalCurrentValueCents > 0 ? (
                <>
                  <div style={{ height: 220, width: '100%', marginBottom: '1rem' }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={summary.allocationByCategory.map((item) => ({
                            name: item.shortLabel,
                            value: fromCents(item.valueCents),
                            color: item.color,
                          }))}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={54}
                          outerRadius={82}
                          paddingAngle={3}
                          isAnimationActive={false}
                        >
                          {summary.allocationByCategory.map((item) => (
                            <Cell key={item.category} fill={item.color} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value: unknown) => formatCurrencyBRL(toCents(Number(value)))}
                          contentStyle={{
                            backgroundColor: 'var(--bg-surface-elevated)',
                            borderColor: 'var(--border-subtle)',
                            borderRadius: '8px',
                          }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                    {summary.allocationByCategory.map((item) => (
                      <div key={item.category}>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            fontSize: 'var(--text-xs)',
                            marginBottom: '0.3rem',
                          }}
                        >
                          <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                            {item.label}{' '}
                            <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                              · {item.count} {item.count === 1 ? 'ativo' : 'ativos'}
                            </span>
                          </span>
                          <span
                            style={{
                              fontWeight: 700,
                              color: 'var(--text-primary)',
                              fontVariantNumeric: 'tabular-nums',
                            }}
                          >
                            {item.percentage.toFixed(1).replace('.', ',')}% ·{' '}
                            {formatCurrencyBRL(item.valueCents)}
                          </span>
                        </div>
                        <div
                          style={{
                            height: 6,
                            borderRadius: 'var(--radius-full)',
                            backgroundColor: 'var(--bg-surface-elevated)',
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              width: `${Math.min(100, Math.max(2, item.percentage))}%`,
                              height: '100%',
                              backgroundColor: item.color,
                              borderRadius: 'var(--radius-full)',
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="empty-state" style={{ padding: '2rem 1rem' }}>
                  <p className="empty-desc">Adicione valores aos seus ativos para visualizar a alocação.</p>
                </div>
              )}
            </div>
          </div>

          {/* Movements History */}
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div
              className="card-header"
              style={{
                padding: '1rem 1.25rem',
                marginBottom: 0,
                borderBottom: '1px solid var(--border-subtle)',
                flexWrap: 'wrap',
                gap: '0.75rem',
              }}
            >
              <div>
                <h2 className="card-title">Histórico de Movimentações</h2>
                <span className="card-subtitle">
                  Aportes, resgates, rendimentos e atualizações de saldo
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  gap: '0.25rem',
                  padding: '0.2rem',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--bg-surface-elevated)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setMovementScope('month')}
                  className="btn btn-sm"
                  style={{
                    backgroundColor: movementScope === 'month' ? 'var(--bg-surface)' : 'transparent',
                    color: movementScope === 'month' ? 'var(--text-primary)' : 'var(--text-muted)',
                    border: 'none',
                  }}
                >
                  Mês Selecionado
                </button>
                <button
                  type="button"
                  onClick={() => setMovementScope('all')}
                  className="btn btn-sm"
                  style={{
                    backgroundColor: movementScope === 'all' ? 'var(--bg-surface)' : 'transparent',
                    color: movementScope === 'all' ? 'var(--text-primary)' : 'var(--text-muted)',
                    border: 'none',
                  }}
                >
                  Todo o Histórico
                </button>
              </div>
            </div>

            {filteredMovements.length === 0 ? (
              <div className="empty-state" style={{ padding: '2rem 1rem' }}>
                <p className="empty-desc">
                  Nenhuma movimentação de investimento registrada{' '}
                  {movementScope === 'month' ? 'neste mês' : 'até o momento'}.
                </p>
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="tx-table">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Ativo</th>
                      <th>Operação</th>
                      <th style={{ textAlign: 'right' }}>Valor</th>
                      <th style={{ textAlign: 'right' }}>Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredMovements.map((mov) => {
                      const asset = investments.find((i) => i.id === mov.investment_id);
                      const isPositive = mov.type === 'aporte' || mov.type === 'rendimento';
                      const color =
                        mov.type === 'resgate'
                          ? 'var(--color-warning)'
                          : mov.type === 'ajuste'
                            ? 'var(--text-primary)'
                            : 'var(--color-income)';

                      return (
                        <tr key={mov.id}>
                          <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            {formatDateBRL(mov.date)}
                          </td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{asset?.name || 'Ativo removido'}</div>
                            {mov.notes && (
                              <div className="tx-meta-sub" style={{ marginTop: '0.15rem' }}>
                                {mov.notes}
                              </div>
                            )}
                          </td>
                          <td style={{ color: 'var(--text-secondary)' }}>
                            {MOVEMENT_TYPE_LABELS[mov.type]}
                            {mov.linked_transaction_id ? ' · Lançado no extrato' : ''}
                          </td>
                          <td
                            className="tx-amount-col"
                            style={{ color, fontVariantNumeric: 'tabular-nums' }}
                          >
                            {mov.type === 'resgate' ? '- ' : isPositive ? '+ ' : ''}
                            {formatCurrencyBRL(mov.amount_cents)}
                          </td>
                          <td className="tx-actions-col">
                            <button
                              type="button"
                              onClick={() => deleteInvestmentMovement(mov.id)}
                              className="btn-icon"
                              title="Remover registro do histórico"
                              aria-label="Remover movimentação"
                              style={{ color: 'var(--color-expense)' }}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Modal: New / Edit Investment */}
      {isAssetModalOpen && (
        <div className="modal-overlay" onClick={() => setIsAssetModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
            <div className="modal-header">
              <h3 className="modal-title">
                {editingAsset ? 'Editar Investimento' : 'Novo Investimento'}
              </h3>
            </div>
            <form onSubmit={handleSaveAsset}>
              <div className="modal-body">
                {assetError && (
                  <div className="alert-banner danger" style={{ marginBottom: '1rem' }}>
                    {assetError}
                  </div>
                )}

                <div className="form-row form-row-2">
                  <div className="form-group">
                    <label className="form-label" htmlFor="inv-name">
                      Nome do Ativo
                    </label>
                    <input
                      id="inv-name"
                      type="text"
                      className="form-input"
                      placeholder="Ex: Tesouro Selic 2029, MXRF11"
                      value={assetName}
                      onChange={(e) => setAssetName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="inv-category">
                      Classe
                    </label>
                    <select
                      id="inv-category"
                      className="form-select"
                      value={assetCategory}
                      onChange={(e) => setAssetCategory(e.target.value as InvestmentCategory)}
                    >
                      {INVESTMENT_CATEGORIES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="form-row form-row-2">
                  <div className="form-group">
                    <label className="form-label" htmlFor="inv-ticker">
                      Ticker / Código (Opcional)
                    </label>
                    <input
                      id="inv-ticker"
                      type="text"
                      className="form-input"
                      placeholder="Ex: PETR4, MXRF11, BTC"
                      value={assetTicker}
                      onChange={(e) => setAssetTicker(e.target.value)}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="inv-institution">
                      Instituição / Corretora
                    </label>
                    <input
                      id="inv-institution"
                      type="text"
                      className="form-input"
                      placeholder="Ex: Nubank, XP, Banco Inter"
                      value={assetInstitution}
                      onChange={(e) => setAssetInstitution(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-row form-row-2">
                  <div className="form-group">
                    <label className="form-label" htmlFor="inv-applied">
                      Valor Aplicado (R$)
                    </label>
                    <input
                      id="inv-applied"
                      type="number"
                      step="0.01"
                      min="0"
                      className="form-input"
                      placeholder="0,00"
                      value={assetInvestedStr}
                      onChange={(e) => setAssetInvestedStr(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="inv-current">
                      Valor Atual (R$)
                    </label>
                    <input
                      id="inv-current"
                      type="number"
                      step="0.01"
                      min="0"
                      className="form-input"
                      placeholder="Igual ao aplicado se vazio"
                      value={assetCurrentStr}
                      onChange={(e) => setAssetCurrentStr(e.target.value)}
                    />
                  </div>
                </div>

                <div className="form-row form-row-2">
                  <div className="form-group">
                    <label className="form-label" htmlFor="inv-yield">
                      Rentabilidade / Indexador (Opcional)
                    </label>
                    <input
                      id="inv-yield"
                      type="text"
                      className="form-input"
                      placeholder="Ex: 100% CDI, IPCA + 6,2%"
                      value={assetYieldLabel}
                      onChange={(e) => setAssetYieldLabel(e.target.value)}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="inv-liquidity">
                      Liquidez
                    </label>
                    <select
                      id="inv-liquidity"
                      className="form-select"
                      value={assetLiquidity}
                      onChange={(e) => setAssetLiquidity(e.target.value as InvestmentLiquidity)}
                    >
                      <option value="diaria">{LIQUIDITY_LABELS.diaria}</option>
                      <option value="d_plus">{LIQUIDITY_LABELS.d_plus}</option>
                      <option value="no_vencimento">{LIQUIDITY_LABELS.no_vencimento}</option>
                    </select>
                  </div>
                </div>

                <div className="form-row form-row-2">
                  <div className="form-group">
                    <label className="form-label" htmlFor="inv-qty">
                      Quantidade / Cotas (Opcional)
                    </label>
                    <input
                      id="inv-qty"
                      type="number"
                      step="0.000001"
                      min="0"
                      className="form-input"
                      placeholder="Ex: 100"
                      value={assetQuantityStr}
                      onChange={(e) => setAssetQuantityStr(e.target.value)}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="inv-maturity">
                      Vencimento (Opcional)
                    </label>
                    <input
                      id="inv-maturity"
                      type="date"
                      className="form-input"
                      value={assetMaturityDate}
                      onChange={(e) => setAssetMaturityDate(e.target.value)}
                    />
                  </div>
                </div>

                {!editingAsset && (
                  <div
                    style={{
                      padding: '0.75rem 0.9rem',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      border: '1px solid var(--border-subtle)',
                      marginBottom: '1rem',
                    }}
                  >
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.6rem',
                        cursor: 'pointer',
                        fontSize: 'var(--text-sm)',
                        fontWeight: 500,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={debitFromAccount}
                        onChange={(e) => setDebitFromAccount(e.target.checked)}
                      />
                      <span>Debitar valor aplicado do Saldo Atual (registrar saída no extrato)</span>
                    </label>
                    {debitFromAccount && (
                      <div className="form-group" style={{ marginTop: '0.75rem', marginBottom: 0 }}>
                        <label className="form-label" htmlFor="inv-entry-date">
                          Data do Aporte no Extrato
                        </label>
                        <input
                          id="inv-entry-date"
                          type="date"
                          className="form-input"
                          value={assetEntryDate}
                          onChange={(e) => setAssetEntryDate(e.target.value)}
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="inv-notes">
                    Observações (Opcional)
                  </label>
                  <input
                    id="inv-notes"
                    type="text"
                    className="form-input"
                    placeholder="Objetivo do investimento, estratégia, etc."
                    value={assetNotes}
                    onChange={(e) => setAssetNotes(e.target.value)}
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setIsAssetModalOpen(false)}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSubmittingAsset}>
                  {isSubmittingAsset
                    ? 'Salvando...'
                    : editingAsset
                      ? 'Salvar Alterações'
                      : 'Cadastrar Ativo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Record Movement */}
      {movementTarget && (
        <div className="modal-overlay" onClick={() => setMovementTarget(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 480 }}>
            <div className="modal-header">
              <div>
                <h3 className="modal-title">{movementTarget.name}</h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                  Saldo atual: {formatCurrencyBRL(movementTarget.current_value_cents)}
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveMovement}>
              <div className="modal-body">
                {movementError && (
                  <div className="alert-banner danger" style={{ marginBottom: '1rem' }}>
                    {movementError}
                  </div>
                )}

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(2, 1fr)',
                    gap: '0.35rem',
                    padding: '0.25rem',
                    borderRadius: 'var(--radius-md)',
                    backgroundColor: 'var(--bg-surface-elevated)',
                    marginBottom: '1rem',
                  }}
                >
                  {(['aporte', 'resgate', 'rendimento', 'ajuste'] as InvestmentMovementType[]).map(
                    (t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => {
                          setMovementType(t);
                          setMovementError('');
                          if (t === 'ajuste') {
                            setMovementAmountStr(String(fromCents(movementTarget.current_value_cents)));
                            setMovementReflectInAccount(false);
                          } else {
                            if (movementType === 'ajuste') setMovementAmountStr('');
                            setMovementReflectInAccount(t === 'aporte' || t === 'resgate');
                          }
                        }}
                        className="btn btn-sm"
                        style={{
                          backgroundColor: movementType === t ? 'var(--bg-surface)' : 'transparent',
                          color: movementType === t ? 'var(--text-primary)' : 'var(--text-muted)',
                          border: 'none',
                        }}
                      >
                        {MOVEMENT_TYPE_LABELS[t]}
                      </button>
                    )
                  )}
                </div>

                <div className="form-row form-row-2">
                  <div className="form-group">
                    <label className="form-label" htmlFor="mov-amount">
                      {movementType === 'ajuste' ? 'Novo Valor Atual (R$)' : 'Valor (R$)'}
                    </label>
                    <input
                      id="mov-amount"
                      type="number"
                      step="0.01"
                      min={movementType === 'ajuste' ? '0' : '0.01'}
                      className="form-input"
                      placeholder="0,00"
                      value={movementAmountStr}
                      onChange={(e) => setMovementAmountStr(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label" htmlFor="mov-date">
                      Data
                    </label>
                    <input
                      id="mov-date"
                      type="date"
                      className="form-input"
                      value={movementDate}
                      onChange={(e) => setMovementDate(e.target.value)}
                      required
                    />
                  </div>
                </div>

                {(movementType === 'aporte' || movementType === 'resgate') && (
                  <div className="form-group">
                    <label className="form-label" htmlFor="mov-qty">
                      Quantidade de Cotas / Unidades (Opcional)
                    </label>
                    <input
                      id="mov-qty"
                      type="number"
                      step="0.000001"
                      min="0"
                      className="form-input"
                      placeholder="Ex: 10"
                      value={movementQtyStr}
                      onChange={(e) => setMovementQtyStr(e.target.value)}
                    />
                  </div>
                )}

                {movementType === 'rendimento' && (
                  <div
                    style={{
                      padding: '0.75rem 0.9rem',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      border: '1px solid var(--border-subtle)',
                      marginBottom: '1rem',
                    }}
                  >
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.6rem',
                        cursor: 'pointer',
                        fontSize: 'var(--text-sm)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={movementReinvested}
                        onChange={(e) => setMovementReinvested(e.target.checked)}
                      />
                      <span>Rendimento reinvestido automaticamente no saldo deste ativo</span>
                    </label>
                  </div>
                )}

                {(movementType === 'aporte' ||
                  movementType === 'resgate' ||
                  (movementType === 'rendimento' && !movementReinvested)) && (
                  <div
                    style={{
                      padding: '0.75rem 0.9rem',
                      borderRadius: 'var(--radius-md)',
                      backgroundColor: 'var(--bg-surface-elevated)',
                      border: '1px solid var(--border-subtle)',
                      marginBottom: '1rem',
                    }}
                  >
                    <label
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.6rem',
                        cursor: 'pointer',
                        fontSize: 'var(--text-sm)',
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={movementReflectInAccount}
                        onChange={(e) => setMovementReflectInAccount(e.target.checked)}
                      />
                      <span>
                        {movementType === 'aporte'
                          ? 'Debitar este aporte do Saldo Atual (Extrato)'
                          : 'Creditar este valor no Saldo Atual (Extrato)'}
                      </span>
                    </label>
                  </div>
                )}

                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label" htmlFor="mov-notes">
                    Observação (Opcional)
                  </label>
                  <input
                    id="mov-notes"
                    type="text"
                    className="form-input"
                    placeholder="Ex: Dividendo mensal, aporte extra..."
                    value={movementNotes}
                    onChange={(e) => setMovementNotes(e.target.value)}
                  />
                </div>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setMovementTarget(null)}
                >
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSubmittingMovement}>
                  {isSubmittingMovement ? 'Registrando...' : 'Confirmar Operação'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirm Delete Investment */}
      {assetToDelete && (
        <div className="modal-overlay" onClick={() => setAssetToDelete(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 420 }}>
            <div className="modal-header">
              <h3 className="modal-title">Excluir Investimento</h3>
            </div>
            <div className="modal-body">
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                Tem certeza que deseja excluir <strong>{assetToDelete.name}</strong> e o histórico
                de movimentações associado a este ativo?
              </p>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setAssetToDelete(null)}
              >
                Cancelar
              </button>
              <button type="button" className="btn btn-danger" onClick={handleConfirmDeleteAsset}>
                Excluir Ativo
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
