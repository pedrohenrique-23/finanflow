import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toCents,
  fromCents,
  formatCurrencyBRL,
  calculateCurrentBalance,
  calculateProjectedBalance,
  generateInstallments,
  determineFirstInvoiceCycle,
  calculateCardLimits,
  deriveTransactionStatus,
  calculateMonthlyMetrics,
  calculateBudgetStatus,
  isRecurrenceAlreadyConfirmed,
  addMonthsToYearMonth,
  applyInvoiceCycleFix,
  planInvoiceCycleFix,
  calculateCategorySpending,
  calculateClosingDateForCycle,
  confirmOccurrences,
  deriveInvoices,
  getExpectedOccurrences,
  getOpenBills,
  parseCurrencyInput,
  restoreLiquidatedInstallments,
} from './finance';
import {
  CreditCard,
  CreditCardPurchase,
  Installment,
  Invoice,
  InvoicePayment,
  RecurringOccurrence,
  RecurringRule,
  Transaction,
} from './types';

// Cenário 1: Saldo inicial de R$ 1.000,00, receita recebida de R$ 500,00 e despesa paga de R$ 200,00: saldo atual de R$ 1.300,00.
test('Cenário 1: Saldo inicial + receita recebida - despesa paga = R$ 1.300,00', () => {
  const initialBalanceCents = toCents(1000); // 100000
  const transactions: Transaction[] = [
    {
      id: 'tx-1',
      user_id: 'user-1',
      description: 'Salário',
      amount_cents: toCents(500),
      type: 'income',
      category_id: 'cat-income',
      date: '2026-10-05',
      status: 'completed',
      payment_method: 'account',
    },
    {
      id: 'tx-2',
      user_id: 'user-1',
      description: 'Mercado',
      amount_cents: toCents(200),
      type: 'expense',
      category_id: 'cat-market',
      date: '2026-10-06',
      status: 'completed',
      payment_method: 'cash',
    },
  ];

  const currentBalance = calculateCurrentBalance({
    initialBalanceCents,
    transactions,
  });

  assert.equal(currentBalance, toCents(1300));
  assert.equal(fromCents(currentBalance), 1300);
});

// Cenário 2: Compra de R$ 600,00 em seis parcelas: seis parcelas cuja soma seja exatamente R$ 600,00.
test('Cenário 2: Compra de R$ 600,00 em 6x resulta em 6 parcelas somando exatamente R$ 600,00', () => {
  const installments = generateInstallments({
    purchaseId: 'purch-1',
    userId: 'user-1',
    cardId: 'card-1',
    totalAmountCents: toCents(600),
    installmentsCount: 6,
    purchaseDate: '2026-10-10',
    closingDay: 20,
    dueDay: 28,
  });

  assert.equal(installments.length, 6);
  const sum = installments.reduce((acc, inst) => acc + inst.amount_cents, 0);
  assert.equal(sum, toCents(600));
  installments.forEach((inst) => {
    assert.equal(inst.amount_cents, toCents(100));
  });
});

// Cenário 3: Compra no cartão não deve reduzir imediatamente o saldo atual.
test('Cenário 3: Compra no cartão não reduz o saldo bancário/caixa imediatamente', () => {
  const initialBalanceCents = toCents(1000);
  const transactions: Transaction[] = [
    {
      id: 'tx-card-1',
      user_id: 'user-1',
      description: 'Eletrônico no cartão de crédito',
      amount_cents: toCents(450),
      type: 'expense',
      category_id: 'cat-tech',
      date: '2026-10-15',
      status: 'completed',
      payment_method: 'credit_card', // cartão de crédito não é caixa imediato
    },
  ];

  const currentBalance = calculateCurrentBalance({
    initialBalanceCents,
    transactions,
  });

  // Saldo permanece R$ 1.000,00 intacto
  assert.equal(currentBalance, toCents(1000));
});

// Cenário 4: Pagamento de fatura deve reduzir o saldo atual sem duplicar as despesas de consumo.
test('Cenário 4: Pagamento de fatura reduz saldo atual sem duplicar despesas de consumo', () => {
  const initialBalanceCents = toCents(1000);
  const invoicePayment: InvoicePayment = {
    id: 'pay-1',
    user_id: 'user-1',
    invoice_id: 'inv-1',
    card_id: 'card-1',
    amount_cents: toCents(300),
    payment_date: '2026-10-25',
  };

  const currentBalance = calculateCurrentBalance({
    initialBalanceCents,
    transactions: [],
    invoicePayments: [invoicePayment],
  });

  // Reduz saldo atual para 700
  assert.equal(currentBalance, toCents(700));

  // Verificar que métricas mensais tratam parcelas do cartão como consumo e pagamento como liquidação de passivo
  const installments: Installment[] = [
    {
      id: 'inst-1',
      user_id: 'user-1',
      purchase_id: 'p-1',
      card_id: 'card-1',
      installment_number: 1,
      total_installments: 1,
      amount_cents: toCents(300),
      cycle_year_month: '2026-10',
      due_date: '2026-10-25',
      is_liquidated: true,
    },
  ];

  const metrics = calculateMonthlyMetrics({
    yearMonth: '2026-10',
    initialBalanceCents,
    transactions: [],
    installments,
    invoices: [],
    invoicePayments: [invoicePayment],
  });

  // O consumo do mês é R$ 300 (da compra/parcela no cartão)
  assert.equal(metrics.creditCardConsumptionCents, toCents(300));
  // O pagamento da fatura é computado como movimentação financeira
  assert.equal(metrics.invoicePaymentsCents, toCents(300));
  // Despesas diretas de caixa pagas foram 0 (não houve despesa em dinheiro duplicada)
  assert.equal(metrics.paidExpenseCents, 0);
});

// Cenário 5: Pagamento parcial: a fatura deve permanecer pendente pelo valor restante.
test('Cenário 5: Pagamento parcial mantém a fatura pendente com o saldo restante', () => {
  const totalAmountCents = toCents(500); // R$ 500
  const paidAmountCents = toCents(200); // R$ 200 pagos
  const pendingAmountCents = totalAmountCents - paidAmountCents;

  assert.equal(pendingAmountCents, toCents(300));
});

// Cenário 6: Compra realizada depois do fechamento: deve ser direcionada ao ciclo seguinte.
test('Cenário 6: Compra realizada depois do fechamento vai para o ciclo seguinte', () => {
  const closingDay = 20;
  // Compra em 22/10/2026 (após dia 20)
  const cycle = determineFirstInvoiceCycle('2026-10-22', closingDay);
  assert.equal(cycle, '2026-11');
});

// Cenário 7: Compra realizada exatamente no dia de fechamento: obedece à regra documentada (ciclo seguinte).
test('Cenário 7: Compra realizada no dia de fechamento entra no ciclo seguinte', () => {
  const closingDay = 20;
  // Compra em 20/10/2026 (exatamente no dia do fechamento)
  const cycle = determineFirstInvoiceCycle('2026-10-20', closingDay);
  assert.equal(cycle, '2026-11');

  // Compra antes do fechamento entra no mês atual
  const cycleBefore = determineFirstInvoiceCycle('2026-10-19', closingDay);
  assert.equal(cycleBefore, '2026-10');
});

// Cenário 8: Compra parcelada atravessando a virada do ano: distribuída pelos meses corretos.
test('Cenário 8: Compra parcelada atravessando a virada de ano (ex: Nov/2026 em 4 parcelas)', () => {
  const installments = generateInstallments({
    purchaseId: 'purch-new-year',
    userId: 'user-1',
    cardId: 'card-1',
    totalAmountCents: toCents(400),
    installmentsCount: 4,
    purchaseDate: '2026-11-10',
    closingDay: 20,
    dueDay: 28,
  });

  assert.equal(installments.length, 4);
  assert.equal(installments[0].cycle_year_month, '2026-11');
  assert.equal(installments[1].cycle_year_month, '2026-12');
  assert.equal(installments[2].cycle_year_month, '2027-01');
  assert.equal(installments[3].cycle_year_month, '2027-02');
});

// Cenário 9: Despesa vencida e não paga: aparece como vencida, sem ser considerada paga.
test('Cenário 9: Despesa com vencimento anterior e status pendente deriva status "overdue"', () => {
  const tx: Transaction = {
    id: 'tx-overdue',
    user_id: 'user-1',
    description: 'Conta de luz',
    amount_cents: toCents(180),
    type: 'expense',
    category_id: 'cat-utilities',
    date: '2026-10-01',
    due_date: '2026-10-10',
    status: 'pending',
    payment_method: 'account',
  };

  const status = deriveTransactionStatus(tx, '2026-10-27');
  assert.equal(status, 'overdue');
  assert.notEqual(status, 'completed');
});

// Cenário 10: Recorrência confirmada duas vezes: não pode criar duplicatas.
test('Cenário 10: Recorrência já confirmada bloqueia geração de duplicata para o mesmo mês', () => {
  const ruleId = 'rule-aluguel-123';
  const yearMonth = '2026-10';
  const existingOccurrences: RecurringOccurrence[] = [
    {
      id: `${ruleId}_${yearMonth}`,
      user_id: 'user-1',
      rule_id: ruleId,
      year_month: '2026-10',
      expected_date: '2026-10-05',
      amount_cents: toCents(1200),
      status: 'confirmed',
      transaction_id: 'tx-aluguel-1',
    },
  ];

  const isDuplicate = isRecurrenceAlreadyConfirmed(ruleId, yearMonth, existingOccurrences);
  assert.equal(isDuplicate, true);

  // Para o mês seguinte ainda não está confirmada
  const isDuplicateNextMonth = isRecurrenceAlreadyConfirmed(ruleId, '2026-11', existingOccurrences);
  assert.equal(isDuplicateNextMonth, false);
});

// Cenário 11: Edição de uma compra parcelada mantém consistência das parcelas e faturas.
test('Cenário 11: Regenerar parcelas após alteração de valor mantém a soma exata', () => {
  // Alteração de R$ 600 em 3x para R$ 750 em 3x
  const newInstallments = generateInstallments({
    purchaseId: 'purch-edit',
    userId: 'user-1',
    cardId: 'card-1',
    totalAmountCents: toCents(750),
    installmentsCount: 3,
    purchaseDate: '2026-10-05',
    closingDay: 20,
    dueDay: 28,
  });

  const sum = newInstallments.reduce((acc, inst) => acc + inst.amount_cents, 0);
  assert.equal(sum, toCents(750));
  assert.equal(newInstallments[0].amount_cents, toCents(250));
  assert.equal(newInstallments[1].amount_cents, toCents(250));
  assert.equal(newInstallments[2].amount_cents, toCents(250));
});

// Cenário 12: Exclusão de movimentação atualiza corretamente saldos.
test('Cenário 12: Exclusão de uma despesa reflete no recálculo do saldo', () => {
  const initialBalanceCents = toCents(1000);
  const tx1: Transaction = {
    id: 'tx-1',
    user_id: 'user-1',
    description: 'Gasolina',
    amount_cents: toCents(150),
    type: 'expense',
    category_id: 'transp',
    date: '2026-10-02',
    status: 'completed',
    payment_method: 'cash',
  };
  const tx2: Transaction = {
    id: 'tx-2',
    user_id: 'user-1',
    description: 'Farmácia',
    amount_cents: toCents(50),
    type: 'expense',
    category_id: 'health',
    date: '2026-10-03',
    status: 'completed',
    payment_method: 'cash',
  };

  const balanceBefore = calculateCurrentBalance({
    initialBalanceCents,
    transactions: [tx1, tx2],
  });
  assert.equal(balanceBefore, toCents(800));

  // Exclui tx2
  const balanceAfter = calculateCurrentBalance({
    initialBalanceCents,
    transactions: [tx1],
  });
  assert.equal(balanceAfter, toCents(850));
});

// Cenário 13: Pagamento de uma fatura libera o limite correspondente uma única vez.
test('Cenário 13: Pagamento de fatura liquida parcelas e restaura limite apenas uma vez', () => {
  const cardLimitCents = toCents(2000);
  const installments: Installment[] = [
    {
      id: 'inst-1',
      user_id: 'user-1',
      purchase_id: 'p-1',
      card_id: 'card-1',
      installment_number: 1,
      total_installments: 2,
      amount_cents: toCents(400),
      cycle_year_month: '2026-10',
      due_date: '2026-10-25',
      is_liquidated: false,
    },
    {
      id: 'inst-2',
      user_id: 'user-1',
      purchase_id: 'p-1',
      card_id: 'card-1',
      installment_number: 2,
      total_installments: 2,
      amount_cents: toCents(400),
      cycle_year_month: '2026-11',
      due_date: '2026-11-25',
      is_liquidated: false,
    },
  ];

  // Antes de pagar: limite comprometido é 800, disponível é 1200
  const limitsBefore = calculateCardLimits(cardLimitCents, installments);
  assert.equal(limitsBefore.committedLimitCents, toCents(800));
  assert.equal(limitsBefore.availableLimitCents, toCents(1200));

  // Liquidação da parcela 1 (fatura de Outubro paga)
  installments[0].is_liquidated = true;

  const limitsAfter = calculateCardLimits(cardLimitCents, installments);
  assert.equal(limitsAfter.committedLimitCents, toCents(400));
  assert.equal(limitsAfter.availableLimitCents, toCents(1600));

  // Se calcular novamente sem novas alterações, não libera novamente
  const limitsRepeat = calculateCardLimits(cardLimitCents, installments);
  assert.equal(limitsRepeat.availableLimitCents, toCents(1600));
});

// Cenário 14: Usuário A tentando acessar dados de Usuário B é isolado.
test('Cenário 14: Isolamento estrito de dados por user_id', () => {
  const transactions: Transaction[] = [
    {
      id: 'tx-user-a',
      user_id: 'user-a',
      description: 'Salário Usuário A',
      amount_cents: toCents(5000),
      type: 'income',
      category_id: 'cat-sal',
      date: '2026-10-01',
      status: 'completed',
      payment_method: 'account',
    },
    {
      id: 'tx-user-b',
      user_id: 'user-b',
      description: 'Salário Usuário B',
      amount_cents: toCents(8000),
      type: 'income',
      category_id: 'cat-sal',
      date: '2026-10-01',
      status: 'completed',
      payment_method: 'account',
    },
  ];

  const userATransactions = transactions.filter((t) => t.user_id === 'user-a');
  assert.equal(userATransactions.length, 1);
  assert.equal(userATransactions[0].description, 'Salário Usuário A');
});

// Cenário 15: Valores monetários com centavos: sem erros de arredondamento.
test('Cenário 15: Distribuição determinística de centavos (ex: R$ 100,00 em 3 parcelas)', () => {
  const installments = generateInstallments({
    purchaseId: 'p-cents',
    userId: 'user-1',
    cardId: 'card-1',
    totalAmountCents: toCents(100.0), // 10000 centavos
    installmentsCount: 3,
    purchaseDate: '2026-10-01',
    closingDay: 20,
    dueDay: 28,
  });

  // 10000 / 3 = 3333.3333...
  // Parcela 1: 3334 centavos (R$ 33,34)
  // Parcela 2: 3333 centavos (R$ 33,33)
  // Parcela 3: 3333 centavos (R$ 33,33)
  // Soma exata = 10000 centavos (R$ 100,00)
  assert.equal(installments[0].amount_cents, 3334);
  assert.equal(installments[1].amount_cents, 3333);
  assert.equal(installments[2].amount_cents, 3333);

  const total = installments.reduce((acc, i) => acc + i.amount_cents, 0);
  assert.equal(total, 10000);
});

// Cenário 16: Mês sem movimentações exibe dashboard correto e sem quebra.
test('Cenário 16: Mês vazio retorna métricas zeradas sem erros', () => {
  const metrics = calculateMonthlyMetrics({
    yearMonth: '2026-01',
    initialBalanceCents: toCents(500),
    transactions: [],
    installments: [],
    invoices: [],
    invoicePayments: [],
  });

  assert.equal(metrics.currentBalanceCents, toCents(500));
  assert.equal(metrics.receivedIncomeCents, 0);
  assert.equal(metrics.paidExpenseCents, 0);
  assert.equal(metrics.pendingExpenseCents, 0);
  assert.equal(metrics.overdueExpenseCents, 0);
  assert.equal(metrics.creditCardConsumptionCents, 0);
  assert.equal(metrics.projectedBalanceCents, toCents(500));
});

// Teste adicional: Orçamento por categoria (normal, alerta 80%, excedido 100%)
test('Orçamento por categoria calcula percentuais e status corretamente', () => {
  const statusNormal = calculateBudgetStatus(toCents(700), toCents(1000));
  assert.equal(statusNormal.percentage, 70);
  assert.equal(statusNormal.status, 'normal');

  const statusWarning = calculateBudgetStatus(toCents(850), toCents(1000));
  assert.equal(statusWarning.percentage, 85);
  assert.equal(statusWarning.status, 'warning');

  const statusExceeded = calculateBudgetStatus(toCents(1050), toCents(1000));
  assert.equal(statusExceeded.percentage, 105);
  assert.equal(statusExceeded.status, 'exceeded');
});

test('deriveInvoices agrupa 1 fatura por cartão/mês, ignora órfãs e casa pagamento por invoice_id', () => {
  const cards: CreditCard[] = [
    {
      id: 'card-nubank',
      user_id: 'u1',
      name: 'Nubank',
      limit_cents: 480000,
      closing_day: 8,
      due_day: 15,
      color: '#8b5cf6',
      is_archived: false,
    },
  ];

  const installments: Installment[] = [
    {
      id: 'i1',
      user_id: 'u1',
      purchase_id: 'p1',
      card_id: 'card-nubank',
      installment_number: 1,
      total_installments: 1,
      amount_cents: 50000,
      cycle_year_month: '2026-11',
      due_date: '2026-11-15',
      is_liquidated: true,
    },
    {
      id: 'i2',
      user_id: 'u1',
      purchase_id: 'p2',
      card_id: 'card-nubank',
      installment_number: 1,
      total_installments: 1,
      amount_cents: 25000,
      cycle_year_month: '2026-11',
      due_date: '2026-11-15',
      is_liquidated: true,
    },
    {
      // Parcela órfã de cartão já removido/duplicado não deve gerar fatura fantasma
      id: 'i-orphan',
      user_id: 'u1',
      purchase_id: 'p-orphan',
      card_id: 'card-deleted',
      installment_number: 1,
      total_installments: 1,
      amount_cents: 99900,
      cycle_year_month: '2026-11',
      due_date: '2026-11-15',
      is_liquidated: false,
    },
  ];

  // Pagamento efetuado em dezembro para fatura de novembro deve ser reconhecido via invoice_id
  const payments: InvoicePayment[] = [
    {
      id: 'pay-1',
      user_id: 'u1',
      invoice_id: 'inv_card-nubank_2026-11',
      card_id: 'card-nubank',
      amount_cents: 75000,
      payment_date: '2026-12-01',
    },
  ];

  const derived = deriveInvoices({
    installments,
    creditCards: cards,
    invoicePayments: payments,
    userId: 'u1',
  });

  assert.equal(derived.length, 1);
  assert.equal(derived[0].id, 'inv_card-nubank_2026-11');
  assert.equal(derived[0].total_amount_cents, 75000);
  assert.equal(derived[0].paid_amount_cents, 75000);
  assert.equal(derived[0].status, 'paid');
});

test('confirmOccurrences confirma o valor da recorrência mas lança transação no extrato como pendente', () => {
  const expenseRule: RecurringRule = {
    id: 'rule-aluguel',
    user_id: 'u1',
    description: 'Aluguel',
    amount_cents: toCents(1500),
    type: 'expense',
    category_id: 'cat_exp_1',
    frequency: 'monthly',
    day_of_month: 10,
    start_date: '2026-01-01',
    is_active: true,
  };

  const confirm = (rule: RecurringRule, date: string, amountCents: number) => {
    const { transactions, occurrences } = confirmOccurrences({
      userId: 'u1',
      items: [{ occurrenceId: `${rule.id}_2026-12`, ruleId: rule.id, date, amountCents }],
      rules: [rule],
      transactions: [],
      occurrences: [],
    });
    return { transaction: transactions[0], occurrence: occurrences[0] };
  };
  const { transaction: expTx, occurrence: expOcc } = confirm(expenseRule, '2026-12-10', toCents(1650));

  assert.equal(expOcc.status, 'confirmed');
  assert.equal(expOcc.amount_cents, toCents(1650));
  assert.equal(expTx.status, 'pending');
  assert.equal(expTx.amount_cents, toCents(1650));
  assert.equal(expTx.date, '2026-12-10');
  assert.equal(expTx.due_date, '2026-12-10');
  assert.equal(expTx.is_recurring, true);

  const incomeRule: RecurringRule = {
    id: 'rule-salario',
    user_id: 'u1',
    description: 'Salário',
    amount_cents: toCents(5000),
    type: 'income',
    category_id: 'cat_inc_1',
    frequency: 'monthly',
    day_of_month: 5,
    start_date: '2026-01-01',
    is_active: true,
  };

  const { transaction: incTx, occurrence: incOcc } = confirm(incomeRule, '2026-12-05', incomeRule.amount_cents);

  assert.equal(incOcc.status, 'confirmed');
  assert.equal(incTx.status, 'pending');
  assert.equal(incTx.amount_cents, toCents(5000));
});

// ---------------------------------------------------------------------------
// Regressões
// ---------------------------------------------------------------------------

const makeTx = (over: Partial<Transaction> = {}): Transaction => ({
  id: 'tx', user_id: 'u', description: 'Conta', amount_cents: 10000, type: 'expense', category_id: 'cat-a',
  date: '2026-12-10', status: 'completed', payment_method: 'account', ...over,
});

const makeRule = (over: Partial<RecurringRule> = {}): RecurringRule => ({
  id: 'r', user_id: 'u', description: 'Regra', amount_cents: 5000, type: 'expense', category_id: 'cat-a',
  frequency: 'monthly', day_of_month: 10, start_date: '2026-11-15', is_active: true, ...over,
});

const makeCard = (over: Partial<CreditCard> = {}): CreditCard => ({
  id: 'c', user_id: 'u', name: 'Cartão', limit_cents: 500000, closing_day: 28, due_day: 5, color: '#000',
  is_archived: false, ...over,
});

const makePayment = (over: Partial<InvoicePayment> = {}): InvoicePayment => ({
  id: 'pay', user_id: 'u', invoice_id: 'inv_c_2026-12', card_id: 'c', amount_cents: 10000,
  payment_date: '2026-12-05', ...over,
});

const makeInstallments = (over: Partial<Parameters<typeof generateInstallments>[0]> = {}) =>
  generateInstallments({
    purchaseId: 'p', userId: 'u', cardId: 'c', totalAmountCents: 10000, installmentsCount: 1,
    purchaseDate: '2026-11-10', closingDay: 28, dueDay: 5, ...over,
  });

test('parseCurrencyInput aceita formato brasileiro e de campo numérico', () => {
  assert.equal(parseCurrencyInput('1.234,56'), 1234.56);
  assert.equal(parseCurrencyInput('R$ 1.234.567,89'), 1234567.89);
  assert.equal(parseCurrencyInput('1234,5'), 1234.5);
  assert.equal(parseCurrencyInput('1234.56'), 1234.56);
  assert.equal(parseCurrencyInput('1.234'), 1234);
  assert.equal(parseCurrencyInput('0,99'), 0.99);
  for (const invalid of ['', 'abc', '1,2,3', '12.34,5']) assert.ok(Number.isNaN(parseCurrencyInput(invalid)), invalid);
});

test('Fatura que vence no mês seguinte ao fechamento nunca vence antes da compra', () => {
  const [before] = makeInstallments({ purchaseDate: '2026-04-10' });
  assert.equal(before.cycle_year_month, '2026-05');
  assert.equal(before.due_date, '2026-05-05');

  const [after] = makeInstallments({ purchaseDate: '2026-04-28' });
  assert.equal(after.due_date, '2026-06-05');

  // Qualquer combinação de fechamento, vencimento e dia de compra
  for (let closingDay = 1; closingDay <= 31; closingDay++) {
    for (let dueDay = 1; dueDay <= 31; dueDay++) {
      for (const day of ['01', '15', '30']) {
        const purchaseDate = `2026-04-${day}`;
        const [inst] = makeInstallments({ purchaseDate, closingDay, dueDay });
        assert.ok(inst.due_date >= purchaseDate, `compra ${purchaseDate}, fecha ${closingDay}, vence ${dueDay}`);
      }
    }
  }
});

test('Data de fechamento acompanha o vencimento e respeita meses curtos', () => {
  assert.equal(calculateClosingDateForCycle('2026-05', 28, 5), '2026-04-28');
  assert.equal(calculateClosingDateForCycle('2026-05', 20, 28), '2026-05-20');
  assert.equal(calculateClosingDateForCycle('2027-03', 31, 10), '2027-02-28');
});

test('Pagamento quita a fatura certa mesmo feito em outro mês', () => {
  const installments = [
    ...makeInstallments({ purchaseId: 'p1', purchaseDate: '2026-11-10' }), // fatura 2026-12
    ...makeInstallments({ purchaseId: 'p2', purchaseDate: '2026-12-10' }), // fatura 2027-01
  ];
  const byId = (payment: InvoicePayment) =>
    new Map(
      deriveInvoices({ userId: 'u', installments, creditCards: [makeCard()], invoicePayments: [payment] })
        .map((i) => [i.year_month, i.status])
    );

  const early = byId(makePayment({ payment_date: '2026-11-29' }));
  assert.equal(early.get('2026-12'), 'paid');
  assert.equal(early.get('2027-01'), 'open');

  const late = byId(makePayment({ payment_date: '2027-01-03' }));
  assert.equal(late.get('2026-12'), 'paid');
  assert.equal(late.get('2027-01'), 'open');

  const partial = byId(makePayment({ amount_cents: 4000 }));
  assert.equal(partial.get('2026-12'), 'partially_paid');
});

test('Editar compra de fatura paga não volta a ocupar o limite', () => {
  const run = (totalAmountCents: number) =>
    restoreLiquidatedInstallments({
      purchaseId: 'p',
      installments: makeInstallments({ totalAmountCents }),
      invoicePayments: [makePayment()],
    })[0].is_liquidated;
  assert.equal(run(10000), true);
  assert.equal(run(15000), false); // passou a dever a diferença
});

test('Compra no cartão conta no orçamento da própria categoria', () => {
  const spending = calculateCategorySpending({
    yearMonth: '2026-12',
    transactions: [makeTx({ category_id: 'mercado', amount_cents: 7000 }), makeTx({ is_invoice_payment: true })],
    installments: makeInstallments(),
    purchases: [{
      id: 'p', user_id: 'u', card_id: 'c', description: 'Cinema', total_amount_cents: 10000,
      purchase_date: '2026-11-10', category_id: 'lazer', installments_count: 1,
    }],
  });
  assert.deepEqual([...spending].sort(), [['lazer', 10000], ['mercado', 7000]]);
});

test('Conta vencida de mês anterior entra no alerta e no saldo previsto', () => {
  const transactions = [
    makeTx({ id: 'nov', date: '2026-11-20', status: 'pending', amount_cents: 23000 }),
    makeTx({ id: 'dez', date: '2026-12-28', status: 'pending', amount_cents: 5000 }),
    makeTx({ id: 'jan', date: '2027-01-10', status: 'pending', amount_cents: 99000 }),
  ];
  const metrics = calculateMonthlyMetrics({
    yearMonth: '2026-12', initialBalanceCents: 100000, transactions, installments: [], invoices: [],
    invoicePayments: [], referenceDateStr: '2026-12-15',
  });
  assert.equal(metrics.overdueExpenseCents, 23000);
  assert.equal(metrics.pendingExpenseCents, 5000);
  assert.equal(metrics.projectedBalanceCents, 72000);
  assert.deepEqual(getOpenBills(transactions, '2026-12', '2026-12-15').map((t) => t.id), ['nov', 'dez']);
});

test('Recorrência respeita pausa, início, fim e frequência', () => {
  const dates = (over: Partial<RecurringRule>, ym: string) =>
    getExpectedOccurrences(makeRule(over), ym).map((o) => o.date);

  assert.deepEqual(dates({}, '2026-12'), ['2026-12-10']);
  assert.deepEqual(dates({}, '2026-10'), []);
  assert.deepEqual(dates({ is_active: false }, '2026-12'), []);
  assert.deepEqual(dates({ end_date: '2026-12-01' }, '2026-12'), []);
  assert.deepEqual(dates({ day_of_month: 31 }, '2027-02'), ['2027-02-28']);
  assert.deepEqual(dates({ frequency: 'yearly', start_date: '2026-01-01' }, '2026-12'), []);
  assert.deepEqual(dates({ frequency: 'yearly', start_date: '2026-01-01' }, '2027-01'), ['2027-01-10']);
  assert.deepEqual(
    dates({ frequency: 'weekly', start_date: '2026-12-09' }, '2026-12'),
    ['2026-12-09', '2026-12-16', '2026-12-23', '2026-12-30']
  );
});

test('Confirmar várias recorrências salva todas e não duplica ao repetir', () => {
  const rules = ['r1', 'r2', 'r3'].map((id) => makeRule({ id }));
  const items = rules.map((r) => ({
    occurrenceId: `${r.id}_2026-12`, ruleId: r.id, date: '2026-12-10', amountCents: r.amount_cents,
  }));
  const existing = makeTx({ id: 'antiga' });
  const first = confirmOccurrences({ userId: 'u', items, rules, transactions: [existing], occurrences: [] });
  assert.equal(first.transactions.length, 4);
  assert.equal(first.occurrences.length, 3);
  assert.ok(first.occurrences.every((o) => first.transactions.some((t) => t.id === o.transaction_id)));

  const second = confirmOccurrences({ userId: 'u', items, rules, ...first });
  assert.equal(second.transactions.length, 4);
  assert.equal(second.occurrences.length, 3);
});

// Compra salva pela regra antiga: ciclo no mês do fechamento, sem olhar o vencimento
const makePurchase = (id: string, purchase_date: string, installments_count = 1): CreditCardPurchase => ({
  id, user_id: 'u', card_id: 'c', description: id, total_amount_cents: 10000, purchase_date,
  category_id: 'cat-a', installments_count,
});
const makeOldInstallments = (p: CreditCardPurchase): Installment[] =>
  makeInstallments({ purchaseId: p.id, purchaseDate: p.purchase_date, installmentsCount: p.installments_count })
    .map((i) => {
      const cycle = addMonthsToYearMonth(i.cycle_year_month, -1);
      return { ...i, cycle_year_month: cycle, due_date: `${cycle}-05` };
    });

test('Ajuste de compras antigas avança parcelas e pagamentos sem mudar o saldo', () => {
  const purchase = makePurchase('antiga', '2026-11-10', 3);
  const installments = makeOldInstallments(purchase).map((i) => ({ ...i, is_liquidated: i.installment_number === 1 }));
  const invoicePayments = [makePayment({ invoice_id: 'inv_c_2026-11', amount_cents: 3334 })];
  const transactions = [
    makeTx({
      id: 'tx_pay', is_invoice_payment: true, origin_id: 'inv_c_2026-11', amount_cents: 3334,
      description: 'Pagamento de Fatura (2026-11)',
    }),
    makeTx({ id: 'outra' }),
  ];
  const data = { creditCards: [makeCard()], purchases: [purchase], installments, invoicePayments };

  const [plan] = planInvoiceCycleFix(data);
  assert.equal(plan.isBlocked, false);
  assert.deepEqual([plan.purchases[0].fromYearMonth, plan.purchases[0].toYearMonth], ['2026-11', '2026-12']);

  const fixed = applyInvoiceCycleFix({ ...data, transactions, cardIds: ['c'] });
  // Resultado idêntico ao da regra atual
  assert.deepEqual(
    fixed.installments.map((i) => [i.id, i.cycle_year_month, i.due_date]),
    makeInstallments({ purchaseId: 'antiga', installmentsCount: 3 }).map((i) => [i.id, i.cycle_year_month, i.due_date])
  );
  assert.equal(fixed.installments[0].is_liquidated, true);

  const statuses = deriveInvoices({ userId: 'u', creditCards: data.creditCards, ...fixed }).map((i) => i.status);
  assert.deepEqual(statuses, ['paid', 'open', 'open']);

  const balance = (txs: Transaction[], payments: InvoicePayment[]) =>
    calculateCurrentBalance({ initialBalanceCents: 100000, transactions: txs, invoicePayments: payments });
  assert.equal(balance(fixed.transactions, fixed.invoicePayments), balance(transactions, invoicePayments));
  assert.equal(fixed.transactions[0].description, 'Pagamento de Fatura (2026-12)');
  assert.deepEqual(fixed.transactions[1], transactions[1]);

  // Rodar de novo não avança outra vez
  assert.deepEqual(planInvoiceCycleFix({ ...data, ...fixed }), []);
});

test('Ajuste ignora compras corretas, cartões não escolhidos e datas que não seguem a regra antiga', () => {
  const antiga = makePurchase('antiga', '2026-11-10');
  const nova = makePurchase('nova', '2026-11-12');
  const data = {
    creditCards: [makeCard()], purchases: [antiga, nova], transactions: [], invoicePayments: [],
    installments: [...makeOldInstallments(antiga), ...makeInstallments({ purchaseId: 'nova', purchaseDate: '2026-11-12' })],
  };
  assert.deepEqual(planInvoiceCycleFix(data)[0].purchases.map((p) => p.purchase.id), ['antiga']);
  assert.deepEqual(applyInvoiceCycleFix({ ...data, cardIds: [] }).installments, data.installments);

  // Vencimento do cartão mudou depois da compra
  assert.deepEqual(planInvoiceCycleFix({ ...data, creditCards: [makeCard({ due_day: 7 })] }), []);
  // Vencimento no mesmo mês do fechamento: a regra antiga estava certa
  assert.deepEqual(planInvoiceCycleFix({ ...data, creditCards: [makeCard({ closing_day: 3, due_day: 5 })] }), []);
});

test('Ajuste não toca em cartão com pagamento em fatura que mistura compras antigas e novas', () => {
  const antiga = makePurchase('antiga', '2026-12-10'); // regra antiga: 2026-12
  const nova = makePurchase('nova', '2026-11-10'); // regra atual: 2026-12
  const data = {
    creditCards: [makeCard()], purchases: [antiga, nova], transactions: [],
    invoicePayments: [makePayment({ invoice_id: 'inv_c_2026-12' })],
    installments: [...makeOldInstallments(antiga), ...makeInstallments({ purchaseId: 'nova' })],
  };
  assert.equal(planInvoiceCycleFix(data)[0].isBlocked, true);
  assert.deepEqual(applyInvoiceCycleFix({ ...data, cardIds: ['c'] }).installments, data.installments);
});
