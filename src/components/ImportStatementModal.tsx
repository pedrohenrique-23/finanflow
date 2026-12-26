import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  X,
  Upload,
  FileText,
  AlertTriangle,
  Check,
  SlidersHorizontal,
  ClipboardPaste,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { PaymentMethod, Transaction } from '../domain/types';
import { formatCurrencyBRL, formatDateBRL } from '../domain/finance';
import {
  CsvColumnMapping,
  CsvParseRaw,
  ImportFileFormat,
  ImportedTransactionCandidate,
  MAX_IMPORT_FILE_BYTES,
  decodeStatementBuffer,
  mapCsvRowsToCandidates,
  parseStatementContent,
} from '../domain/statementImport';
import { parsePdfStatementLines } from '../domain/pdfStatementImport';
import { extractLinesFromPdfBuffer, MAX_PDF_PAGES } from '../services/pdfReader';
import { loadCategoryRules, suggestCategoryId } from '../services/categoryRules';

interface ImportStatementModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImported?: (count: number, targetYearMonth?: string) => void;
}

const ALLOWED_EXTENSIONS = ['.ofx', '.qfx', '.csv', '.txt', '.pdf'];

export const ImportStatementModal: React.FC<ImportStatementModalProps> = ({
  isOpen,
  onClose,
  onImported,
}) => {
  const { user, categories, transactions, addTransactionsBatch } = useApp();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showPasteMode, setShowPasteMode] = useState(false);
  const [pastedText, setPastedText] = useState('');

  const [fileName, setFileName] = useState('');
  const [format, setFormat] = useState<ImportFileFormat | null>(null);
  const [candidates, setCandidates] = useState<ImportedTransactionCandidate[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const [csvRaw, setCsvRaw] = useState<CsvParseRaw | null>(null);
  const [csvMapping, setCsvMapping] = useState<CsvColumnMapping | null>(null);
  const [showMapping, setShowMapping] = useState(false);

  const [defaultStatus, setDefaultStatus] = useState<'completed' | 'pending'>('completed');
  const [defaultPaymentMethod, setDefaultPaymentMethod] = useState<PaymentMethod>('account');
  const [hideDuplicates, setHideDuplicates] = useState(false);
  const [isReadingFile, setIsReadingFile] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setIsDragging(false);
  }, [isOpen]);

  const learnedRules = useMemo(() => {
    return user ? loadCategoryRules(user.id) : [];
  }, [user, isOpen]);

  const resetLoadedStatement = () => {
    setFileName('');
    setFormat(null);
    setCandidates([]);
    setWarnings([]);
    setErrorMsg('');
    setCsvRaw(null);
    setCsvMapping(null);
    setShowMapping(false);
    setPastedText('');
    setShowPasteMode(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    resetLoadedStatement();
    onClose();
  };

  const processContent = (name: string, content: string) => {
    setErrorMsg('');
    const result = parseStatementContent({
      fileName: name,
      content,
      categories,
      existingTransactions: transactions,
      learnedRules,
      defaultPaymentMethod,
    });

    if (result.format === 'csv' && result.csvRaw && result.csvMapping) {
      setCsvRaw(result.csvRaw);
      setCsvMapping(result.csvMapping);
      if (result.candidates.length === 0) {
        setShowMapping(true);
      }
    } else {
      setCsvRaw(null);
      setCsvMapping(null);
      setShowMapping(false);
    }

    setFileName(name);
    setFormat(result.format);
    setCandidates(result.candidates);
    setWarnings(result.warnings);
  };

  const handleFile = async (file: File) => {
    setErrorMsg('');
    const lowerName = file.name.toLowerCase();
    const isAllowed = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
    if (!isAllowed) {
      setErrorMsg('Formato não suportado. Selecione um arquivo .ofx, .qfx, .csv, .txt ou .pdf.');
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setErrorMsg('O arquivo excede o limite de 5 MB. Exporte um período menor do seu banco.');
      return;
    }

    setIsReadingFile(true);
    try {
      const buffer = await file.arrayBuffer();
      if (lowerName.endsWith('.pdf')) {
        const extracted = await extractLinesFromPdfBuffer(buffer);
        const result = parsePdfStatementLines({
          lines: extracted.lines,
          categories,
          existingTransactions: transactions,
          learnedRules,
          defaultPaymentMethod,
        });
        const extraWarnings = [...result.warnings];
        if (extracted.truncatedPages) {
          extraWarnings.unshift(
            `Este PDF tem ${extracted.pageCount} páginas; foram lidas apenas as primeiras ${MAX_PDF_PAGES}.`
          );
        }
        setCsvRaw(null);
        setCsvMapping(null);
        setShowMapping(false);
        setFileName(file.name);
        setFormat('pdf');
        setCandidates(result.candidates);
        setWarnings(extraWarnings);
        return;
      }

      const text = decodeStatementBuffer(buffer);
      processContent(file.name, text);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/password/i.test(msg)) {
        setErrorMsg('Este PDF está protegido por senha. Remova a senha ou exporte em OFX/CSV.');
      } else {
        setErrorMsg('Não foi possível ler este arquivo. Verifique se ele não está corrompido.');
      }
    } finally {
      setIsReadingFile(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void handleFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const handleParsePasted = () => {
    if (!pastedText.trim()) {
      setErrorMsg('Cole o conteúdo OFX ou CSV antes de analisar.');
      return;
    }
    const inferredName = /<OFX>|<STMTTRN>/i.test(pastedText) ? 'extrato-colado.ofx' : 'extrato-colado.csv';
    processContent(inferredName, pastedText);
    setShowPasteMode(false);
  };

  const handleMappingChange = (patch: Partial<CsvColumnMapping>) => {
    if (!csvRaw || !csvMapping) return;
    const next: CsvColumnMapping = { ...csvMapping, ...patch };
    setCsvMapping(next);
    const remapped = mapCsvRowsToCandidates({
      csvRaw,
      mapping: next,
      categories,
      existingTransactions: transactions,
      learnedRules,
      defaultPaymentMethod,
    });
    setCandidates(remapped.candidates);
    setWarnings(remapped.warnings);
  };

  const handleDefaultMethodChange = (method: PaymentMethod) => {
    setDefaultPaymentMethod(method);
    setCandidates((prev) => prev.map((c) => ({ ...c, paymentMethod: method })));
  };

  const updateCandidate = (tempId: string, patch: Partial<ImportedTransactionCandidate>) => {
    setCandidates((prev) =>
      prev.map((c) => {
        if (c.tempId !== tempId) return c;
        const updated = { ...c, ...patch };
        if (patch.type && patch.type !== c.type && !patch.categoryId) {
          updated.categoryId = suggestCategoryId({
            description: updated.description,
            type: patch.type,
            categories,
            learnedRules,
          });
        }
        return updated;
      })
    );
  };

  const toggleSelectAllNonDuplicates = (selected: boolean) => {
    setCandidates((prev) =>
      prev.map((c) => ({
        ...c,
        selected: selected ? !c.isDuplicate : false,
      }))
    );
  };

  const visibleCandidates = useMemo(
    () => (hideDuplicates ? candidates.filter((c) => !c.isDuplicate) : candidates),
    [candidates, hideDuplicates]
  );

  const summary = useMemo(() => {
    let selectedCount = 0;
    let duplicateCount = 0;
    let incomeCents = 0;
    let expenseCents = 0;

    for (const c of candidates) {
      if (c.isDuplicate) duplicateCount++;
      if (!c.selected) continue;
      selectedCount++;
      if (c.type === 'income') incomeCents += c.amountCents;
      else expenseCents += c.amountCents;
    }

    return {
      total: candidates.length,
      selectedCount,
      duplicateCount,
      incomeCents,
      expenseCents,
    };
  }, [candidates]);

  const incomeCategories = useMemo(
    () => categories.filter((c) => c.type === 'income' && !c.is_archived),
    [categories]
  );
  const expenseCategories = useMemo(
    () => categories.filter((c) => c.type === 'expense' && !c.is_archived),
    [categories]
  );

  const handleConfirmImport = async () => {
    const selected = candidates.filter((c) => c.selected);
    if (selected.length === 0) return;

    setIsSaving(true);
    setErrorMsg('');
    try {
      const payload: Array<Omit<Transaction, 'id' | 'user_id'>> = selected.map((c) => {
        const cleanDesc = c.description.trim() || 'Lançamento importado';
        const fallbackCat =
          c.type === 'income' ? incomeCategories[0]?.id || '' : expenseCategories[0]?.id || '';
        return {
          description: cleanDesc,
          amount_cents: c.amountCents,
          type: c.type,
          category_id: c.categoryId || fallbackCat,
          date: c.date,
          due_date: c.date,
          payment_date: defaultStatus === 'completed' ? c.date : undefined,
          status: defaultStatus,
          payment_method: c.paymentMethod,
          origin_id: c.externalId,
          notes: `Importado de ${fileName}`,
        };
      });

      const savedCount = await addTransactionsBatch(payload);
      const firstDate = selected.map((s) => s.date).sort().reverse()[0];
      const targetYm = firstDate ? firstDate.slice(0, 7) : undefined;
      resetLoadedStatement();
      onImported?.(savedCount, targetYm);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(`Erro ao importar lançamentos: ${msg}`);
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={handleClose}>
      <div className="modal-card import-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">Importar Extrato (OFX / CSV / PDF)</h2>
            <p className="import-subtitle">
              Processamento 100% local no navegador · Nenhum arquivo é enviado a servidores
            </p>
          </div>
          <button type="button" className="btn-icon" onClick={handleClose} aria-label="Fechar">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body import-modal-body">
          {errorMsg && (
            <div className="alert-banner danger" style={{ marginBottom: '1rem' }}>
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <span>{errorMsg}</span>
            </div>
          )}

          {!format ? (
            <div className="import-upload-stage">
              {!showPasteMode ? (
                <>
                  <div
                    className={`import-dropzone ${isDragging ? 'is-dragging' : ''}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        fileInputRef.current?.click();
                      }
                    }}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".ofx,.qfx,.csv,.txt,.pdf"
                      onChange={handleFileInputChange}
                      style={{ display: 'none' }}
                      aria-label="Selecionar arquivo de extrato OFX, CSV ou PDF"
                    />
                    <div className="import-dropzone-icon">
                      <Upload size={22} />
                    </div>
                    <p className="import-dropzone-title">
                      {isReadingFile
                        ? 'Lendo extrato no navegador...'
                        : 'Arraste seu extrato OFX, CSV ou PDF aqui, ou clique para selecionar'}
                    </p>
                    <p className="import-dropzone-hint">
                      Compatível com Nubank, Inter, Itaú, Bradesco, Santander, C6, Caixa e Banco do Brasil · PDFs digitais (não escaneados) · Máximo 5 MB
                    </p>
                  </div>

                  <div className="import-paste-switch">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setShowPasteMode(true)}
                    >
                      <ClipboardPaste size={14} />
                      <span>Colar texto OFX ou CSV</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="import-paste-box">
                  <label className="form-label" htmlFor="import-paste-textarea">
                    Cole o conteúdo do extrato (OFX ou CSV)
                  </label>
                  <textarea
                    id="import-paste-textarea"
                    className="form-textarea"
                    rows={8}
                    placeholder={'Data;Descrição;Valor\n15/04/2026;Uber;-32,90\n15/04/2026;Salário;3500,00'}
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                  />
                  <div className="import-paste-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setShowPasteMode(false)}
                    >
                      Voltar para arquivo
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleParsePasted}
                    >
                      Analisar texto
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="import-review-stage">
              {/* File header bar */}
              <div className="import-file-bar">
                <div className="import-file-info">
                  <FileText size={16} />
                  <span className="import-file-name">{fileName}</span>
                  <span className="import-file-meta">· {format.toUpperCase()}</span>
                </div>
                <div className="import-file-actions">
                  {format === 'csv' && csvRaw && (
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() => setShowMapping((v) => !v)}
                    >
                      <SlidersHorizontal size={14} />
                      <span>Mapear colunas</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={resetLoadedStatement}
                  >
                    Trocar arquivo
                  </button>
                </div>
              </div>

              {warnings.length > 0 && (
                <div className="alert-banner warning" style={{ marginBottom: '0.75rem', padding: '0.65rem 0.9rem' }}>
                  <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                  <span>{warnings.join(' ')}</span>
                </div>
              )}

              {/* Optional CSV column mapping */}
              {format === 'csv' && csvRaw && csvMapping && showMapping && (
                <div className="import-mapping-panel">
                  <div className="import-mapping-grid">
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="map-date">Coluna Data</label>
                      <select
                        id="map-date"
                        className="form-select"
                        value={csvMapping.dateCol}
                        onChange={(e) => handleMappingChange({ dateCol: Number(e.target.value) })}
                      >
                        {csvRaw.headers.map((h, i) => (
                          <option key={`d_${i}`} value={i}>
                            {h || `Coluna ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="map-desc">Coluna Descrição</label>
                      <select
                        id="map-desc"
                        className="form-select"
                        value={csvMapping.descCol}
                        onChange={(e) => handleMappingChange({ descCol: Number(e.target.value) })}
                      >
                        {csvRaw.headers.map((h, i) => (
                          <option key={`desc_${i}`} value={i}>
                            {h || `Coluna ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label className="form-label" htmlFor="map-amount">Valor único</label>
                      <select
                        id="map-amount"
                        className="form-select"
                        value={csvMapping.amountCol}
                        onChange={(e) => handleMappingChange({ amountCol: Number(e.target.value) })}
                      >
                        <option value={-1}>Usar Entrada / Saída</option>
                        {csvRaw.headers.map((h, i) => (
                          <option key={`amt_${i}`} value={i}>
                            {h || `Coluna ${i + 1}`}
                          </option>
                        ))}
                      </select>
                    </div>

                    {csvMapping.amountCol < 0 && (
                      <>
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label" htmlFor="map-income">Coluna Entrada</label>
                          <select
                            id="map-income"
                            className="form-select"
                            value={csvMapping.incomeCol}
                            onChange={(e) => handleMappingChange({ incomeCol: Number(e.target.value) })}
                          >
                            <option value={-1}>Nenhuma</option>
                            {csvRaw.headers.map((h, i) => (
                              <option key={`inc_${i}`} value={i}>
                                {h || `Coluna ${i + 1}`}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label className="form-label" htmlFor="map-expense">Coluna Saída</label>
                          <select
                            id="map-expense"
                            className="form-select"
                            value={csvMapping.expenseCol}
                            onChange={(e) => handleMappingChange({ expenseCol: Number(e.target.value) })}
                          >
                            <option value={-1}>Nenhuma</option>
                            {csvRaw.headers.map((h, i) => (
                              <option key={`exp_${i}`} value={i}>
                                {h || `Coluna ${i + 1}`}
                              </option>
                            ))}
                          </select>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Controls bar */}
              <div className="import-controls-bar">
                <div className="import-controls-group">
                  <div className="import-inline-field">
                    <label htmlFor="import-default-status">Status:</label>
                    <select
                      id="import-default-status"
                      className="form-select import-compact-select"
                      value={defaultStatus}
                      onChange={(e) => setDefaultStatus(e.target.value as 'completed' | 'pending')}
                    >
                      <option value="completed">Pago / Recebido</option>
                      <option value="pending">Pendente</option>
                    </select>
                  </div>

                  <div className="import-inline-field">
                    <label htmlFor="import-default-method">Forma:</label>
                    <select
                      id="import-default-method"
                      className="form-select import-compact-select"
                      value={defaultPaymentMethod}
                      onChange={(e) => handleDefaultMethodChange(e.target.value as PaymentMethod)}
                    >
                      <option value="account">Conta / PIX</option>
                      <option value="cash">Dinheiro</option>
                      <option value="credit_card">Cartão de Crédito</option>
                    </select>
                  </div>

                  {summary.duplicateCount > 0 && (
                    <label className="import-checkbox-label">
                      <input
                        type="checkbox"
                        checked={hideDuplicates}
                        onChange={(e) => setHideDuplicates(e.target.checked)}
                      />
                      <span>Ocultar duplicatas</span>
                    </label>
                  )}
                </div>

                <div className="import-selection-actions">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => toggleSelectAllNonDuplicates(true)}
                  >
                    Selecionar novos
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => toggleSelectAllNonDuplicates(false)}
                  >
                    Limpar
                  </button>
                </div>
              </div>

              {/* Tabular summary strip */}
              <div className="import-summary-strip">
                <div className="import-summary-item">
                  <span className="import-summary-label">Encontrados</span>
                  <span className="import-summary-value">{summary.total}</span>
                </div>
                <div className="import-summary-item">
                  <span className="import-summary-label">Selecionados</span>
                  <span className="import-summary-value">{summary.selectedCount}</span>
                </div>
                <div className="import-summary-item">
                  <span className="import-summary-label">Duplicatas</span>
                  <span className="import-summary-value">{summary.duplicateCount}</span>
                </div>
                <div className="import-summary-item">
                  <span className="import-summary-label">Entradas</span>
                  <span className="import-summary-value is-income">
                    {formatCurrencyBRL(summary.incomeCents)}
                  </span>
                </div>
                <div className="import-summary-item">
                  <span className="import-summary-label">Saídas</span>
                  <span className="import-summary-value is-expense">
                    {formatCurrencyBRL(summary.expenseCents)}
                  </span>
                </div>
              </div>

              {/* Review table */}
              {visibleCandidates.length > 0 ? (
                <div className="import-table-wrap">
                  <table className="import-table">
                    <thead>
                      <tr>
                        <th style={{ width: '36px' }} aria-label="Selecionar" />
                        <th style={{ width: '96px' }}>Data</th>
                        <th>Descrição</th>
                        <th style={{ width: '108px' }}>Tipo</th>
                        <th style={{ width: '165px' }}>Categoria</th>
                        <th style={{ width: '126px' }}>Forma</th>
                        <th style={{ width: '115px', textAlign: 'right' }}>Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleCandidates.map((row) => {
                        const rowCats = row.type === 'income' ? incomeCategories : expenseCategories;
                        return (
                          <tr
                            key={row.tempId}
                            className={row.isDuplicate ? 'is-duplicate' : undefined}
                          >
                            <td className="import-td-check">
                              <input
                                type="checkbox"
                                checked={row.selected}
                                onChange={(e) =>
                                  updateCandidate(row.tempId, { selected: e.target.checked })
                                }
                                aria-label={`Selecionar ${row.description}`}
                              />
                            </td>
                            <td className="import-td-date">{formatDateBRL(row.date)}</td>
                            <td className="import-td-desc">
                              <input
                                type="text"
                                className="form-input import-cell-input"
                                value={row.description}
                                onChange={(e) =>
                                  updateCandidate(row.tempId, { description: e.target.value })
                                }
                                aria-label="Descrição do lançamento"
                              />
                              {row.isDuplicate && row.duplicateReason && (
                                <span className="import-dup-note">{row.duplicateReason}</span>
                              )}
                            </td>
                            <td>
                              <select
                                className="form-select import-cell-select"
                                value={row.type}
                                onChange={(e) =>
                                  updateCandidate(row.tempId, {
                                    type: e.target.value as 'income' | 'expense',
                                  })
                                }
                                aria-label="Tipo do lançamento"
                              >
                                <option value="expense">Despesa</option>
                                <option value="income">Receita</option>
                              </select>
                            </td>
                            <td>
                              <select
                                className="form-select import-cell-select"
                                value={row.categoryId}
                                onChange={(e) =>
                                  updateCandidate(row.tempId, { categoryId: e.target.value })
                                }
                                aria-label="Categoria do lançamento"
                              >
                                {rowCats.map((cat) => (
                                  <option key={cat.id} value={cat.id}>
                                    {cat.name}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <select
                                className="form-select import-cell-select"
                                value={row.paymentMethod}
                                onChange={(e) =>
                                  updateCandidate(row.tempId, {
                                    paymentMethod: e.target.value as PaymentMethod,
                                  })
                                }
                                aria-label="Forma de pagamento"
                              >
                                <option value="account">Conta / PIX</option>
                                <option value="cash">Dinheiro</option>
                                <option value="credit_card">Crédito</option>
                              </select>
                            </td>
                            <td
                              className={`import-td-amount ${
                                row.type === 'income' ? 'is-income' : 'is-expense'
                              }`}
                            >
                              {row.type === 'income' ? '+' : '-'} {formatCurrencyBRL(row.amountCents)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="import-empty-rows">
                  Nenhum lançamento visível para importar. Verifique o mapeamento das colunas ou desative &ldquo;Ocultar duplicatas&rdquo;.
                </div>
              )}
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-secondary" onClick={handleClose}>
            Cancelar
          </button>
          {format && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={summary.selectedCount === 0 || isSaving}
              onClick={handleConfirmImport}
            >
              <Check size={16} />
              <span>
                {isSaving
                  ? 'Importando...'
                  : `Importar ${summary.selectedCount} Lançamento${summary.selectedCount === 1 ? '' : 's'}`}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
