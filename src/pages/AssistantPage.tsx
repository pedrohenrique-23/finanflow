import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Calculator,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { formatCurrencyBRL } from '../domain/finance';
import {
  LOCAL_QUICK_PROMPTS,
  LocalQuickPromptId,
  answerLocalQuestion,
  buildAggregatedSummary,
  computeLocalAlerts,
  formatSummaryForPreview,
  formatYearMonthLabel,
  matchLocalPrompt,
} from '../domain/assistantAnalytics';

type ChatMode = 'local' | 'ai';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  source: 'local' | 'ai' | 'error';
  offerAiQuestion?: string;
}

function renderBoldInline(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

/**
 * Renders lightweight markdown (**bold** and "- " bullet lists) using pure React JSX
 * with zero raw HTML injection.
 */
const FormattedAssistantText: React.FC<{ text: string }> = ({ text }) => {
  const lines = text.split('\n');
  const blocks: Array<{ kind: 'p'; text: string } | { kind: 'ul'; items: string[] }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^[-*•]\s+/.test(line)) {
      const item = line.replace(/^[-*•]\s+/, '');
      const last = blocks[blocks.length - 1];
      if (last && last.kind === 'ul') {
        last.items.push(item);
      } else {
        blocks.push({ kind: 'ul', items: [item] });
      }
    } else {
      blocks.push({ kind: 'p', text: line });
    }
  }

  return (
    <div>
      {blocks.map((block, idx) =>
        block.kind === 'ul' ? (
          <ul key={idx} className="assistant-rich-list">
            {block.items.map((item, j) => (
              <li key={j}>{renderBoldInline(item)}</li>
            ))}
          </ul>
        ) : (
          <p key={idx} className="assistant-rich-p">
            {renderBoldInline(block.text)}
          </p>
        )
      )}
    </div>
  );
};

export const AssistantPage: React.FC = () => {
  const {
    profile,
    selectedYearMonth,
    transactions,
    categories,
    creditCards,
    purchases,
    installments,
    invoices,
    invoicePayments,
    budgets,
    recurringOccurrences,
    investments,
  } = useApp();

  const [mode, setMode] = useState<ChatMode>('local');
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [showPrivacyPreview, setShowPrivacyPreview] = useState(false);
  const [inputText, setInputText] = useState('');
  const [isSendingAi, setIsSendingAi] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  const summary = useMemo(
    () =>
      buildAggregatedSummary({
        yearMonth: selectedYearMonth,
        initialBalanceCents: profile.initial_balance_cents,
        transactions,
        categories,
        creditCards,
        purchases,
        installments,
        invoices,
        invoicePayments,
        budgets,
        recurringOccurrences,
        investments,
      }),
    [
      selectedYearMonth,
      profile.initial_balance_cents,
      transactions,
      categories,
      creditCards,
      purchases,
      installments,
      invoices,
      invoicePayments,
      budgets,
      recurringOccurrences,
      investments,
    ]
  );

  const alerts = useMemo(() => computeLocalAlerts(summary), [summary]);
  const previewText = useMemo(() => formatSummaryForPreview(summary), [summary]);

  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      role: 'assistant',
      source: 'local',
      text: answerLocalQuestion('summary', summary),
    },
  ]);

  useEffect(() => {
    let active = true;
    fetch('/api/assistant/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) {
          setAiConfigured(Boolean(data.aiConfigured));
        }
      })
      .catch(() => {
        if (active) setAiConfigured(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isSendingAi]);

  const appendMessages = (...items: ChatMessage[]) => {
    setMessages((prev) => [...prev, ...items]);
  };

  const handleQuickPrompt = (promptId: LocalQuickPromptId, label: string) => {
    const answer = answerLocalQuestion(promptId, summary);
    appendMessages(
      { id: `u_${Date.now()}`, role: 'user', text: label, source: 'local' },
      { id: `a_${Date.now() + 1}`, role: 'assistant', text: answer, source: 'local' }
    );
  };

  const sendToAi = async (question: string) => {
    setIsSendingAi(true);
    try {
      const history = messages
        .filter((m) => m.source !== 'error' && m.id !== 'welcome')
        .slice(-6)
        .map((m) => ({ role: m.role, text: m.text }));

      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question,
          history,
          summary,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.reply) {
        appendMessages({
          id: `e_${Date.now()}`,
          role: 'assistant',
          source: 'error',
          text:
            data?.error ||
            'Não foi possível obter resposta da IA agora. Use os relatórios locais instantâneos.',
        });
        return;
      }

      appendMessages({
        id: `ai_${Date.now()}`,
        role: 'assistant',
        source: 'ai',
        text: String(data.reply),
      });
    } catch {
      appendMessages({
        id: `e_${Date.now()}`,
        role: 'assistant',
        source: 'error',
        text: 'Sem conexão com o servidor para consultar a IA. Os relatórios locais continuam funcionando offline.',
      });
    } finally {
      setIsSendingAi(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const question = inputText.trim();
    if (!question || isSendingAi) return;
    setInputText('');

    appendMessages({
      id: `u_${Date.now()}`,
      role: 'user',
      text: question,
      source: mode,
    });

    if (mode === 'local') {
      const matched = matchLocalPrompt(question);
      if (matched) {
        appendMessages({
          id: `a_${Date.now() + 1}`,
          role: 'assistant',
          source: 'local',
          text: answerLocalQuestion(matched, summary),
        });
      } else {
        appendMessages({
          id: `a_${Date.now() + 1}`,
          role: 'assistant',
          source: 'local',
          text: 'Para perguntas abertas como essa, você pode usar a **Conversa com IA** (que recebe apenas os totais resumidos do mês) ou escolher um dos relatórios rápidos acima.',
          offerAiQuestion: question,
        });
      }
      return;
    }

    await sendToAi(question);
  };

  const handleClearChat = () => {
    setMessages([
      {
        id: `welcome_${Date.now()}`,
        role: 'assistant',
        source: 'local',
        text: answerLocalQuestion('summary', summary),
      },
    ]);
  };

  const renderAlertIcon = (severity: 'ok' | 'info' | 'warning' | 'danger') => {
    if (severity === 'danger') {
      return <AlertTriangle size={15} className="assistant-alert-icon is-danger" />;
    }
    if (severity === 'warning') {
      return <AlertTriangle size={15} className="assistant-alert-icon is-warning" />;
    }
    if (severity === 'info') {
      return <Info size={15} className="assistant-alert-icon is-info" />;
    }
    return <CheckCircle2 size={15} className="assistant-alert-icon is-ok" />;
  };

  return (
    <div className="assistant-layout">
      {/* Left column: instant local snapshot, alerts, and privacy preview */}
      <div className="assistant-sidebar-col">
        <div className="card assistant-snapshot-card">
          <h2 className="assistant-section-title">
            Pulso de {formatYearMonthLabel(selectedYearMonth)}
          </h2>
          <p className="assistant-section-sub">
            Calculado localmente · atualização instantânea
          </p>

          <div className="assistant-kpi-grid">
            <div className="assistant-kpi-item">
              <span className="assistant-kpi-label">Receitas</span>
              <span className="assistant-kpi-value is-income">
                {formatCurrencyBRL(summary.incomeCents)}
              </span>
            </div>
            <div className="assistant-kpi-item">
              <span className="assistant-kpi-label">Despesas</span>
              <span className="assistant-kpi-value is-expense">
                {formatCurrencyBRL(summary.expenseCents)}
              </span>
            </div>
            <div className="assistant-kpi-item">
              <span className="assistant-kpi-label">Saldo projetado</span>
              <span
                className={`assistant-kpi-value ${
                  summary.projectedBalanceCents < 0 ? 'is-expense' : 'is-income'
                }`}
              >
                {formatCurrencyBRL(summary.projectedBalanceCents)}
              </span>
            </div>
            <div className="assistant-kpi-item">
              <span className="assistant-kpi-label">Economia</span>
              <span className="assistant-kpi-value">{summary.savingsRatePct}%</span>
            </div>
          </div>
        </div>

        <div className="card assistant-snapshot-card">
          <h2 className="assistant-section-title">Alertas automáticos</h2>
          <p className="assistant-section-sub">Regras locais sem consumo de IA</p>
          <div className="assistant-alerts-list">
            {alerts.map((alert) => (
              <div key={alert.id} className="assistant-alert-row">
                {renderAlertIcon(alert.severity)}
                <div>
                  <div className="assistant-alert-title">{alert.title}</div>
                  <div className="assistant-alert-detail">{alert.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="card assistant-snapshot-card">
          <button
            type="button"
            className="assistant-privacy-toggle"
            onClick={() => setShowPrivacyPreview((v) => !v)}
            aria-expanded={showPrivacyPreview}
          >
            <span className="assistant-privacy-label">
              <ShieldCheck size={15} />
              <span>O que é enviado à IA?</span>
            </span>
            {showPrivacyPreview ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>

          {showPrivacyPreview ? (
            <>
              <pre className="assistant-privacy-preview">{previewText}</pre>
              <p className="assistant-privacy-note">
                Apenas os totais agregados acima saem do dispositivo quando você usa o modo <strong>Conversa com IA</strong>. Descrições individuais, e-mails e dados bancários nunca são enviados.
              </p>
            </>
          ) : (
            <p className="assistant-privacy-note">
              No modo IA, apenas totais resumidos por categoria são enviados. Toque para conferir os dados exatos.
            </p>
          )}
        </div>
      </div>

      {/* Right column: hybrid chat workspace */}
      <div className="card assistant-chat-card">
        <div className="assistant-chat-header">
          <div className="assistant-mode-switch" role="tablist" aria-label="Modo do assistente">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'local'}
              className={`assistant-mode-btn ${mode === 'local' ? 'is-active' : ''}`}
              onClick={() => setMode('local')}
            >
              <Calculator size={14} />
              <span>Local (instantâneo)</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'ai'}
              className={`assistant-mode-btn ${mode === 'ai' ? 'is-active' : ''}`}
              onClick={() => setMode('ai')}
            >
              <Sparkles size={14} />
              <span>Conversa com IA</span>
            </button>
          </div>

          <div className="assistant-chat-meta">
            <span className="assistant-mode-hint">
              {mode === 'local'
                ? 'Sem limite · 100% no dispositivo'
                : aiConfigured === false
                ? 'IA não configurada no servidor'
                : 'Envia apenas totais resumidos'}
            </span>
            <button
              type="button"
              className="btn-icon"
              onClick={handleClearChat}
              title="Limpar conversa"
              aria-label="Limpar conversa"
            >
              <Trash2 size={15} />
            </button>
          </div>
        </div>

        {/* Instant local reports bar */}
        <div className="assistant-prompts-bar" aria-label="Relatórios rápidos locais">
          {LOCAL_QUICK_PROMPTS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="assistant-prompt-btn"
              onClick={() => handleQuickPrompt(item.id, item.label)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Messages thread */}
        <div className="assistant-messages">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`assistant-msg ${msg.role === 'user' ? 'is-user' : 'is-assistant'}`}
            >
              {msg.role === 'assistant' && (
                <span className="assistant-msg-source">
                  {msg.source === 'ai' ? (
                    <>
                      <Sparkles size={12} /> IA · totais de {formatYearMonthLabel(selectedYearMonth)}
                    </>
                  ) : msg.source === 'error' ? (
                    <>
                      <AlertTriangle size={12} /> Aviso
                    </>
                  ) : (
                    <>
                      <Calculator size={12} /> Relatório local
                    </>
                  )}
                </span>
              )}

              <div
                className={`assistant-msg-bubble ${msg.source === 'error' ? 'is-error' : ''}`}
              >
                <FormattedAssistantText text={msg.text} />
              </div>

              {msg.offerAiQuestion && (
                <button
                  type="button"
                  className="btn btn-outline btn-sm assistant-msg-action"
                  disabled={isSendingAi}
                  onClick={() => {
                    setMode('ai');
                    void sendToAi(msg.offerAiQuestion!);
                  }}
                >
                  <Sparkles size={13} />
                  <span>Perguntar à IA usando só os totais</span>
                </button>
              )}
            </div>
          ))}

          {isSendingAi && (
            <div className="assistant-msg is-assistant">
              <span className="assistant-msg-source">
                <Sparkles size={12} /> IA
              </span>
              <div className="assistant-msg-bubble">Analisando os totais do mês...</div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {/* Input form */}
        <form className="assistant-input-area" onSubmit={handleSubmit}>
          <div className="assistant-input-row">
            <input
              type="text"
              className="form-input"
              maxLength={600}
              placeholder={
                mode === 'local'
                  ? 'Ex: resumo do mês, onde economizar, cartões...'
                  : 'Ex: Monte um plano simples para economizar R$ 300 neste mês'
              }
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              aria-label="Pergunta para o assistente financeiro"
              disabled={isSendingAi}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!inputText.trim() || isSendingAi}
            >
              <Send size={15} />
              <span>Enviar</span>
            </button>
          </div>
          <p className="assistant-disclaimer">
            Conteúdo educativo baseado nos seus registros. Não substitui orientação financeira, contábil ou jurídica profissional.
          </p>
        </form>
      </div>
    </div>
  );
};
