import React, { useState } from 'react';
import { ArrowRight, Check, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CycleFixPlan, formatCurrencyBRL, formatDateBRL } from '../domain/finance';

interface InvoiceCycleFixModalProps {
  plans: CycleFixPlan[];
  onClose: () => void;
}

const formatMonth = (yearMonth: string): string => {
  const [year, month] = yearMonth.split('-');
  return `${month}/${year}`;
};

/** Prévia das compras salvas uma fatura antes da correta. Nada é gravado até confirmar. */
export const InvoiceCycleFixModal: React.FC<InvoiceCycleFixModalProps> = ({ plans, onClose }) => {
  const { applyInvoiceCycleFix } = useApp();
  const [skippedCardIds, setSkippedCardIds] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);

  const selected = plans.filter((p) => !p.isBlocked && !skippedCardIds.includes(p.card.id));
  const selectedCount = selected.reduce((sum, p) => sum + p.purchases.length, 0);

  const toggleCard = (cardId: string) =>
    setSkippedCardIds((ids) => (ids.includes(cardId) ? ids.filter((id) => id !== cardId) : [...ids, cardId]));

  const handleApply = async () => {
    setIsSaving(true);
    await applyInvoiceCycleFix(selected.map((p) => p.card.id));
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className="modal-card"
        style={{ maxWidth: 620 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cycle-fix-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <h3 className="modal-title" id="cycle-fix-title">Corrigir Fatura de Compras Antigas</h3>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginBottom: '1rem' }}>
            Estas compras foram salvas uma fatura antes da correta. Todas as parcelas avançam um mês, e os
            pagamentos já registrados acompanham a fatura. Valores e saldo atual não mudam.
          </p>

          {plans.map((plan) => (
            <div
              key={plan.card.id}
              style={{ border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md)', padding: '1rem', marginBottom: '1rem' }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontWeight: 700 }}>
                <input
                  type="checkbox"
                  checked={selected.includes(plan)}
                  disabled={plan.isBlocked}
                  onChange={() => toggleCard(plan.card.id)}
                />
                <span>{plan.card.name}</span>
              </label>
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', margin: '0.25rem 0 0.75rem' }}>
                Fecha dia {plan.card.closing_day}, vence dia {plan.card.due_day}
                {plan.paidInvoiceIds.length > 0 && ` • Faturas com pagamento: ${plan.paidInvoiceIds.length}`}
              </div>

              {plan.isBlocked && (
                <div className="alert-banner warning" style={{ marginBottom: '0.75rem' }}>
                  Uma fatura com pagamento mistura compras antigas e novas, e não dá para saber a qual delas o
                  pagamento pertence. Este cartão não será alterado.
                </div>
              )}

              {plan.purchases.map(({ purchase, fromYearMonth, toYearMonth }) => (
                <div
                  key={purchase.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '0.25rem 1rem',
                    padding: '0.6rem 0',
                    borderTop: '1px solid var(--border-subtle)',
                    fontSize: 'var(--text-sm)',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{purchase.description}</div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                      {formatDateBRL(purchase.purchase_date)} • {formatCurrencyBRL(purchase.total_amount_cents)} em{' '}
                      {purchase.installments_count}x
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                      {purchase.installments_count > 1 ? '1ª parcela' : 'Fatura'}
                    </span>
                    <span>{formatMonth(fromYearMonth)}</span>
                    <ArrowRight size={14} aria-label="passa para" />
                    <strong>{formatMonth(toYearMonth)}</strong>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleApply}
            disabled={selectedCount === 0 || isSaving}
          >
            <Check size={16} />
            <span>{selectedCount === 1 ? 'Corrigir 1 compra' : `Corrigir ${selectedCount} compras`}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
