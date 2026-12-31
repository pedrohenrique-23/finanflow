import React, { useState, useEffect, useRef, useCallback } from 'react';
import { X, Check, ArrowDownLeft, ArrowUpRight, Zap, Mic, MicOff } from 'lucide-react';
import { Transaction, TransactionType, PaymentMethod } from '../domain/types';
import { toCents, parseCurrencyInput, fromCents, getTodayDateStr, formatCurrencyBRL } from '../domain/finance';
import { parseQuickEntry } from '../domain/quickEntry';
import { loadCategoryRules } from '../services/categoryRules';
import { useApp } from '../context/AppContext';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

interface TransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  transactionToEdit?: Transaction | null;
}

export const TransactionModal: React.FC<TransactionModalProps> = ({
  isOpen,
  onClose,
  transactionToEdit,
}) => {
  const { user, categories, creditCards, addTransaction, updateTransaction, deleteTransaction, addPurchase, selectedYearMonth } = useApp();

  const [type, setType] = useState<TransactionType>('expense');
  const [description, setDescription] = useState('');
  const [amountStr, setAmountStr] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [date, setDate] = useState(`${selectedYearMonth}-01`);
  const [dueDate, setDueDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('account');
  const [status, setStatus] = useState<'completed' | 'pending'>('completed');
  const [notes, setNotes] = useState('');
  const [cardId, setCardId] = useState('');
  const [installmentsCount, setInstallmentsCount] = useState(1);
  const [errorMsg, setErrorMsg] = useState('');
  const [quickText, setQuickText] = useState('');
  const [quickFeedback, setQuickFeedback] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstanceLike | null>(null);
  const isVoiceSupported = typeof window !== 'undefined' && getSpeechRecognitionCtor() !== null;

  const stopVoiceRecognition = useCallback((abort = false) => {
    const rec = recognitionRef.current;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.onstart = null;
      try {
        if (abort) rec.abort();
        else rec.stop();
      } catch {}
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  useEffect(() => {
    return () => {
      stopVoiceRecognition(true);
    };
  }, [stopVoiceRecognition]);

  useEffect(() => {
    if (transactionToEdit) {
      setType(transactionToEdit.type);
      setDescription(transactionToEdit.description);
      setAmountStr(String(fromCents(transactionToEdit.amount_cents)));
      setCategoryId(transactionToEdit.category_id || '');
      setDate(transactionToEdit.date);
      setDueDate(transactionToEdit.due_date || '');
      setPaymentMethod(transactionToEdit.payment_method);
      setStatus(transactionToEdit.status);
      setNotes(transactionToEdit.notes || '');
    } else {
      setType('expense');
      setDescription('');
      setAmountStr('');
      const today = getTodayDateStr();
      setDate(today.startsWith(selectedYearMonth) ? today : `${selectedYearMonth}-01`);
      setDueDate('');
      setPaymentMethod('account');
      setStatus('completed');
      setNotes('');
    }
    setCardId('');
    setInstallmentsCount(1);
    setErrorMsg('');
    setQuickText('');
    setQuickFeedback(null);
    stopVoiceRecognition(true);
  }, [transactionToEdit, isOpen, selectedYearMonth, stopVoiceRecognition]);

  // Filter categories matching current transaction type
  const availableCategories = categories.filter((c) => c.type === type && !c.is_archived);

  // Auto-select first matching category if current selection is invalid
  useEffect(() => {
    if (!categoryId || !availableCategories.some((c) => c.id === categoryId)) {
      if (availableCategories.length > 0) {
        setCategoryId(availableCategories[0].id);
      }
    }
  }, [type, availableCategories, categoryId]);

  const activeCards = creditCards.filter((c) => !c.is_archived);
  const isCardPurchase = type === 'expense' && paymentMethod === 'credit_card';
  const selectedCardId = cardId || activeCards[0]?.id || '';

  if (!isOpen) return null;

  const applyQuickEntryText = (rawText: string) => {
    setErrorMsg('');
    const learnedRules = user ? loadCategoryRules(user.id) : [];
    const parsed = parseQuickEntry({
      text: rawText,
      categories,
      learnedRules,
      referenceDateStr: getTodayDateStr(),
      defaultType: type === 'income' ? 'income' : 'expense',
    });

    if (!parsed) {
      setQuickFeedback({
        kind: 'warn',
        text: 'Informe um valor no texto. Ex: "Gastei 45,90 no Uber no crédito hoje".',
      });
      return;
    }

    setType(parsed.type);
    setDescription(parsed.description);
    setAmountStr(fromCents(parsed.amountCents).toFixed(2));
    setDate(parsed.date);
    setDueDate(parsed.date);
    setPaymentMethod(parsed.paymentMethod);
    setStatus(parsed.status);
    if (parsed.categoryId) {
      setCategoryId(parsed.categoryId);
    }

    const catName = categories.find((c) => c.id === parsed.categoryId)?.name;
    setQuickFeedback({
      kind: 'ok',
      text: `Preenchido: ${parsed.description} · ${formatCurrencyBRL(parsed.amountCents)}${catName ? ` · ${catName}` : ''}`,
    });
  };

  const handleApplyQuickEntry = () => {
    applyQuickEntryText(quickText);
  };

  const handleToggleVoice = () => {
    if (isListening) {
      stopVoiceRecognition(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setQuickFeedback({
        kind: 'warn',
        text: 'Ditado por voz não suportado neste navegador. Use Chrome, Edge ou Android.',
      });
      return;
    }

    try {
      const recognition = new Ctor();
      recognition.lang = 'pt-BR';
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;

      let finalTranscript = '';

      recognition.onstart = () => {
        setIsListening(true);
        setQuickFeedback({
          kind: 'ok',
          text: 'Ouvindo... Fale algo como "Gastei 35 reais no almoço hoje".',
        });
      };

      recognition.onresult = (event) => {
        let combined = '';
        let nextFinal = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result[0]?.transcript || '';
          combined += text;
          if (result.isFinal) {
            nextFinal += text;
          }
        }
        finalTranscript = nextFinal;
        const cleanLive = combined.trim();
        if (cleanLive) {
          setQuickText(cleanLive);
        }
      };

      recognition.onerror = (event) => {
        const msg =
          event.error === 'not-allowed' || event.error === 'service-not-allowed'
            ? 'Permissão de microfone negada no navegador.'
            : event.error === 'no-speech'
            ? 'Nenhuma fala detectada. Tente novamente.'
            : event.error === 'network'
            ? 'Falha de rede no reconhecimento de voz do navegador.'
            : 'Não foi possível captar o áudio. Tente novamente.';
        setQuickFeedback({ kind: 'warn', text: msg });
        stopVoiceRecognition(true);
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        setIsListening(false);
        const textToApply = finalTranscript.trim();
        if (textToApply) {
          setQuickText(textToApply);
          applyQuickEntryText(textToApply);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      stopVoiceRecognition(true);
      setQuickFeedback({
        kind: 'warn',
        text: 'Não foi possível iniciar o microfone neste navegador.',
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!description.trim()) {
      setErrorMsg('Informe uma descrição para o lançamento.');
      return;
    }

    const parsedAmount = parseCurrencyInput(amountStr);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg('Informe um valor financeiro válido maior que zero.');
      return;
    }

    const amountCents = toCents(parsedAmount);

    if (isCardPurchase && !selectedCardId) {
      setErrorMsg('Cadastre um cartão na tela Cartões antes de lançar uma compra no crédito.');
      return;
    }

    try {
      if (isCardPurchase) {
        // Compra no crédito entra na fatura do cartão, não no extrato da conta
        await addPurchase({
          cardId: selectedCardId,
          description: description.trim(),
          totalAmountCents: amountCents,
          purchaseDate: date,
          categoryId,
          installmentsCount,
          notes: notes.trim(),
        });
        if (transactionToEdit) await deleteTransaction(transactionToEdit.id);
      } else if (transactionToEdit) {
        await updateTransaction({
          ...transactionToEdit,
          description: description.trim(),
          amount_cents: amountCents,
          type,
          category_id: categoryId,
          date,
          due_date: dueDate || date,
          payment_method: paymentMethod,
          status,
          notes: notes.trim(),
        });
      } else {
        await addTransaction({
          description: description.trim(),
          amount_cents: amountCents,
          type,
          category_id: categoryId,
          date,
          due_date: dueDate || date,
          payment_method: paymentMethod,
          status,
          notes: notes.trim(),
        });
      }
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(`Erro ao salvar: ${msg}`);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2 className="modal-title">
            {transactionToEdit ? 'Editar Movimentação' : 'Nova Movimentação'}
          </h2>
          <button className="btn-icon" onClick={onClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div className="modal-body">
            {!transactionToEdit && (
              <div className="quick-entry-box">
                <label className="form-label" htmlFor="tx-quick-entry">
                  Preenchimento rápido por texto
                </label>
                <div className="quick-entry-row">
                  <input
                    id="tx-quick-entry"
                    type="text"
                    className="form-input"
                    placeholder="Ex: Gastei 45,90 no Uber no crédito hoje"
                    value={quickText}
                    onChange={(e) => {
                      setQuickText(e.target.value);
                      if (quickFeedback) setQuickFeedback(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        handleApplyQuickEntry();
                      }
                    }}
                  />
                  <div className="quick-entry-actions">
                    <button
                      type="button"
                      className={`btn btn-secondary quick-entry-mic-btn ${isListening ? 'is-listening' : ''}`}
                      onClick={handleToggleVoice}
                      disabled={!isVoiceSupported}
                      title={
                        !isVoiceSupported
                          ? 'Ditado por voz disponível no Chrome, Edge e Android'
                          : isListening
                          ? 'Parar ditado por voz'
                          : 'Ditar lançamento por voz'
                      }
                      aria-label={isListening ? 'Parar ditado por voz' : 'Ditar lançamento por voz'}
                      aria-pressed={isListening}
                    >
                      {isListening ? <MicOff size={15} /> : <Mic size={15} />}
                      {isListening && <span>Parar</span>}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary quick-entry-btn"
                      onClick={handleApplyQuickEntry}
                    >
                      <Zap size={14} />
                      <span>Aplicar</span>
                    </button>
                  </div>
                </div>
                {quickFeedback && (
                  <p className={`quick-entry-feedback ${quickFeedback.kind === 'warn' ? 'is-warn' : 'is-ok'}`}>
                    {quickFeedback.text}
                  </p>
                )}
              </div>
            )}

            {/* Tipo Selector */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '1.25rem' }}>
            <button
              type="button"
              onClick={() => setType('expense')}
              className="btn"
              style={{
                backgroundColor: type === 'expense' ? 'var(--color-expense-bg)' : 'var(--bg-surface-elevated)',
                borderColor: type === 'expense' ? 'var(--color-expense)' : 'var(--border-subtle)',
                borderWidth: '1px',
                borderStyle: 'solid',
                color: type === 'expense' ? 'var(--color-expense)' : 'var(--text-secondary)',
                fontWeight: 700,
              }}
            >
              <ArrowDownLeft size={16} />
              <span>Despesa</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setType('income');
                if (paymentMethod === 'credit_card') setPaymentMethod('account');
              }}
              className="btn"
              style={{
                backgroundColor: type === 'income' ? 'var(--color-income-bg)' : 'var(--bg-surface-elevated)',
                borderColor: type === 'income' ? 'var(--color-income)' : 'var(--border-subtle)',
                borderWidth: '1px',
                borderStyle: 'solid',
                color: type === 'income' ? 'var(--color-income)' : 'var(--text-secondary)',
                fontWeight: 700,
              }}
            >
              <ArrowUpRight size={16} />
              <span>Receita</span>
            </button>
          </div>

          {errorMsg && (
            <div className="alert-banner danger" style={{ padding: '0.65rem 1rem', marginBottom: '1rem' }}>
              {errorMsg}
            </div>
          )}

          <div className="form-group">
            <label className="form-label" htmlFor="tx-desc">Descrição</label>
            <input
              id="tx-desc"
              type="text"
              className="form-input"
              placeholder="Ex: Supermercado, Salário, Internet"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
            />
          </div>

          <div className="form-row form-row-2">
            <div className="form-group">
              <label className="form-label" htmlFor="tx-val">Valor (R$)</label>
              <input
                id="tx-val"
                type="number"
                step="0.01"
                min="0.01"
                className="form-input"
                placeholder="0,00"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="tx-cat">Categoria</label>
              <select
                id="tx-cat"
                className="form-select"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                {availableCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-row form-row-2">
            <div className="form-group">
              <label className="form-label" htmlFor="tx-date">Data da Movimentação</label>
              <input
                id="tx-date"
                type="date"
                className="form-input"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
            </div>

            {isCardPurchase ? (
              <div className="form-group">
                <label className="form-label" htmlFor="tx-installments">Parcelas</label>
                <select
                  id="tx-installments"
                  className="form-select"
                  value={installmentsCount}
                  onChange={(e) => setInstallmentsCount(Number(e.target.value))}
                >
                  {Array.from({ length: 48 }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n === 1 ? 'À vista (1x)' : `${n}x`}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
            <div className="form-group">
              <label className="form-label" htmlFor="tx-due">Data de Vencimento</label>
              <input
                id="tx-due"
                type="date"
                className="form-input"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                placeholder="Opcional"
              />
            </div>
            )}
          </div>

          <div className="form-row form-row-2">
            <div className="form-group">
              <label className="form-label" htmlFor="tx-method">Forma de Pagamento</label>
              <select
                id="tx-method"
                className="form-select"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              >
                <option value="account">Conta Corrente / PIX</option>
                <option value="cash">Dinheiro em Espécie</option>
                {type === 'expense' && <option value="credit_card">Cartão de Crédito</option>}
              </select>
            </div>

            {isCardPurchase ? (
              <div className="form-group">
                <label className="form-label" htmlFor="tx-card">Cartão</label>
                <select
                  id="tx-card"
                  className="form-select"
                  value={selectedCardId}
                  onChange={(e) => setCardId(e.target.value)}
                >
                  {activeCards.length === 0 && <option value="">Nenhum cartão cadastrado</option>}
                  {activeCards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
            <div className="form-group">
              <label className="form-label" htmlFor="tx-status">Status</label>
              <select
                id="tx-status"
                className="form-select"
                value={status}
                onChange={(e) => setStatus(e.target.value as 'completed' | 'pending')}
              >
                <option value="completed">
                  {type === 'income' ? 'Recebido' : 'Pago'}
                </option>
                <option value="pending">Pendente</option>
              </select>
            </div>
            )}
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor="tx-notes">Observações (Opcional)</label>
            <input
              id="tx-notes"
              type="text"
              className="form-input"
              placeholder="Detalhes adicionais..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary">
            <Check size={16} />
            <span>{transactionToEdit ? 'Salvar Alterações' : 'Confirmar Lançamento'}</span>
          </button>
        </div>
      </form>
      </div>
    </div>
  );
};
