/**
 * FinanFlow - Financial Domain Engine
 * Pure, deterministic functions using integer cents.
 */

import {
  CreditCard,
  CreditCardPurchase,
  DashboardMetrics,
  Installment,
  Invoice,
  InvoicePayment,
  InvoiceStatus,
  MonthlyBudget,
  Profile,
  RecurringOccurrence,
  RecurringRule,
  Transaction,
  TransactionStatus,
} from './types';

/**
 * Converts a floating point currency value into integer cents safely.
 * e.g. 10.50 -> 1050, 100.99 -> 10099
 */
export function toCents(amount: number): number {
  if (!amount || isNaN(amount)) return 0;
  return Math.round(amount * 100);
}

/**
 * Lê um valor digitado em reais, aceitando o formato brasileiro e o de campos numéricos.
 * "1.234,56" -> 1234.56, "1234.56" -> 1234.56, "1.234" -> 1234. Retorna NaN se for inválido.
 */
export function parseCurrencyInput(input: string): number {
  const text = input.replace(/R\$|\s/g, '');
  if (!text) return NaN;
  if (text.includes(',')) {
    // Vírgula é o decimal; pontos só valem como separador de milhar
    if (!/^-?(\d+|\d{1,3}(\.\d{3})+)?,\d*$/.test(text)) return NaN;
    return Number(text.replace(/\./g, '').replace(',', '.'));
  }
  if (/^-?\d{1,3}(\.\d{3})+$/.test(text)) return Number(text.replace(/\./g, ''));
  return Number(text);
}

/**
 * Converts integer cents back to float amount for display or chart axes.
 */
export function fromCents(cents: number): number {
  if (!cents || isNaN(cents)) return 0;
  return cents / 100;
}

/**
 * Formats a monetary amount into Brazilian Real (BRL) currency.
 * Accepts either integer cents or float number.
 */
export function formatCurrencyBRL(value: number, isCents = true): string {
  const amount = isCents ? fromCents(value) : value;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/**
 * Formats YYYY-MM-DD or ISO string into Brazilian date format (DD/MM/YYYY).
 */
export function formatDateBRL(dateStr: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('T')[0].split('-');
  if (parts.length !== 3) return dateStr;
  const [year, month, day] = parts;
  return `${day.padStart(2, '0')}/${month.padStart(2, '0')}/${year}`;
}

/**
 * Get current date string in YYYY-MM-DD format (defaults to America/Fortaleza standard)
 */
export function getTodayDateStr(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Helper to add N months to a YYYY-MM string, handling year crossovers cleanly.
 */
export function addMonthsToYearMonth(yearMonth: string, monthsToAdd: number): string {
  const [yearStr, monthStr] = yearMonth.split('-');
  let year = parseInt(yearStr, 10);
  let month = parseInt(monthStr, 10); // 1-12

  month += monthsToAdd;
  while (month > 12) {
    month -= 12;
    year += 1;
  }
  while (month < 1) {
    month += 12;
    year -= 1;
  }

  return `${year}-${String(month).padStart(2, '0')}`;
}

/**
 * Derives the active status of a transaction.
 * If raw status is 'pending' and due_date < referenceDate, returns 'overdue' (vencido).
 */
export function deriveTransactionStatus(
  tx: Pick<Transaction, 'status' | 'due_date' | 'date'>,
  referenceDateStr = getTodayDateStr()
): TransactionStatus {
  if (tx.status === 'completed') {
    return 'completed';
  }

  const effectiveDueDate = tx.due_date || tx.date;
  if (effectiveDueDate && effectiveDueDate < referenceDateStr) {
    return 'overdue';
  }

  return 'pending';
}

/**
 * Rule for determining the credit card invoice cycle, identified by the month the invoice is DUE:
 * - If purchase day >= closing_day: purchase goes to the next closing.
 * - If due_day <= closing_day, the invoice is due in the month after it closes.
 * Example: closing_day = 20, due_day = 28
 * Purchase on 15/04 -> Cycle 2026-04 (due 28/04)
 * Purchase on 20/04 -> Cycle 2026-05 (due 28/05)
 * Example: closing_day = 28, due_day = 5
 * Purchase on 10/04 -> closes 28/04, Cycle 2026-05 (due 05/05)
 */
export function determineFirstInvoiceCycle(purchaseDateStr: string, closingDay: number, dueDay?: number): string {
  const purchaseMonth = purchaseDateStr.substring(0, 7);
  const day = parseInt(purchaseDateStr.substring(8, 10), 10);

  const monthsToClose = day >= closingDay ? 1 : 0;
  const monthsToDue = dueDay !== undefined && dueDay <= closingDay ? 1 : 0;
  return addMonthsToYearMonth(purchaseMonth, monthsToClose + monthsToDue);
}

/**
 * Closing date of the invoice due in the given yearMonth.
 */
export function calculateClosingDateForCycle(yearMonth: string, closingDay: number, dueDay: number): string {
  const closingMonth = dueDay <= closingDay ? addMonthsToYearMonth(yearMonth, -1) : yearMonth;
  return calculateDueDateForCycle(closingMonth, closingDay);
}

/**
 * Calculates due date for an invoice or installment in a given yearMonth, respecting card due_day.
 * Properly caps day at max days in month (e.g. Feb 28, Apr 30).
 */
export function calculateDueDateForCycle(yearMonth: string, dueDay: number): string {
  const [yearStr, monthStr] = yearMonth.split('-');
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);

  // Determine last day of this month
  const lastDay = new Date(year, month, 0).getDate();
  const effectiveDay = Math.min(dueDay, lastDay);

  return `${year}-${String(month).padStart(2, '0')}-${String(effectiveDay).padStart(2, '0')}`;
}

/**
 * Splits a total purchase amount into N installments deterministically.
 * The sum of installments will match total_amount_cents with 0 rounding errors.
 * Any remainder cents are allocated 1 cent to the first installments.
 */
export function generateInstallments(params: {
  purchaseId: string;
  userId: string;
  cardId: string;
  totalAmountCents: number;
  installmentsCount: number;
  purchaseDate: string;
  closingDay: number;
  dueDay: number;
}): Installment[] {
  const {
    purchaseId,
    userId,
    cardId,
    totalAmountCents,
    installmentsCount,
    purchaseDate,
    closingDay,
    dueDay,
  } = params;

  if (installmentsCount <= 0 || totalAmountCents <= 0) {
    return [];
  }

  const baseAmount = Math.floor(totalAmountCents / installmentsCount);
  const remainder = totalAmountCents % installmentsCount;

  const firstCycle = determineFirstInvoiceCycle(purchaseDate, closingDay, dueDay);
  const installments: Installment[] = [];

  for (let i = 0; i < installmentsCount; i++) {
    const installmentNumber = i + 1;
    // Remainder cents allocated to earliest installments
    const amountCents = baseAmount + (i < remainder ? 1 : 0);
    const cycleYearMonth = addMonthsToYearMonth(firstCycle, i);
    const dueDate = calculateDueDateForCycle(cycleYearMonth, dueDay);

    installments.push({
      id: `${purchaseId}_inst_${installmentNumber}`,
      user_id: userId,
      purchase_id: purchaseId,
      card_id: cardId,
      installment_number: installmentNumber,
      total_installments: installmentsCount,
      amount_cents: amountCents,
      cycle_year_month: cycleYearMonth,
      due_date: dueDate,
      is_liquidated: false,
    });
  }

  return installments;
}

/** Id of the invoice of a card in a given month. Payments point to it through invoice_id. */
export function getInvoiceId(cardId: string, yearMonth: string): string {
  return `inv_${cardId}_${yearMonth}`;
}

/**
 * Builds invoices from installments. A payment belongs to the invoice in its invoice_id,
 * no matter the month in which it was made (early or late payments).
 */
export function deriveInvoices(params: {
  userId: string;
  installments: Installment[];
  creditCards: CreditCard[];
  invoicePayments: InvoicePayment[];
}): Invoice[] {
  const { userId, installments, creditCards, invoicePayments } = params;

  const cardById = new Map(creditCards.map((c) => [c.id, c]));
  const paidByInvoice = new Map<string, number>();
  for (const p of invoicePayments) {
    // Old payments may not have invoice_id: they belong to the month they were paid in
    const invoiceId = p.invoice_id || getInvoiceId(p.card_id, p.payment_date.substring(0, 7));
    paidByInvoice.set(invoiceId, (paidByInvoice.get(invoiceId) || 0) + p.amount_cents);
  }

  const invoiceMap = new Map<string, Invoice>();
  for (const inst of installments) {
    const card = cardById.get(inst.card_id);
    if (!card && creditCards.length > 0) continue; // parcela órfã de cartão removido
    const id = getInvoiceId(inst.card_id, inst.cycle_year_month);
    const existing = invoiceMap.get(id);
    if (existing) {
      existing.total_amount_cents += inst.amount_cents;
      continue;
    }
    invoiceMap.set(id, {
      id,
      user_id: userId,
      card_id: inst.card_id,
      year_month: inst.cycle_year_month,
      closing_date: calculateClosingDateForCycle(inst.cycle_year_month, card?.closing_day ?? 20, card?.due_day ?? 28),
      due_date: inst.due_date,
      total_amount_cents: inst.amount_cents,
      paid_amount_cents: paidByInvoice.get(id) || 0,
      status: 'open',
    });
  }

  for (const inv of invoiceMap.values()) {
    if (inv.total_amount_cents > 0 && inv.paid_amount_cents >= inv.total_amount_cents) inv.status = 'paid';
    else if (inv.paid_amount_cents > 0) inv.status = 'partially_paid';
  }
  return Array.from(invoiceMap.values());
}

export interface CycleFixPlan {
  card: CreditCard;
  /** Purchases saved one invoice too early, with the invoice of the first installment before and after. */
  purchases: { purchase: CreditCardPurchase; fromYearMonth: string; toYearMonth: string }[];
  /** Invoices whose payments must move together with the purchases. */
  paidInvoiceIds: string[];
  /** A paid invoice mixes wrong and right purchases: its payment cannot be assigned safely. */
  isBlocked: boolean;
}

interface CycleFixData {
  creditCards: CreditCard[];
  purchases: CreditCardPurchase[];
  installments: Installment[];
  invoicePayments: InvoicePayment[];
}

/**
 * Finds purchases saved by the old rule, which ignored due_day and placed the purchase in the
 * closing month even when the card is due only in the next one (due_day <= closing_day).
 * Purchases that do not match exactly what the old rule produced are left alone.
 */
export function planInvoiceCycleFix(data: CycleFixData): CycleFixPlan[] {
  const { creditCards, purchases, installments, invoicePayments } = data;
  const plans: CycleFixPlan[] = [];

  for (const card of creditCards) {
    if (card.due_day > card.closing_day) continue;
    const cardInstallments = installments.filter((i) => i.card_id === card.id);

    const wrong: CycleFixPlan['purchases'] = [];
    for (const purchase of purchases) {
      if (purchase.card_id !== card.id) continue;
      const own = cardInstallments.filter((i) => i.purchase_id === purchase.id);
      const oldFirstCycle = determineFirstInvoiceCycle(purchase.purchase_date, card.closing_day);
      const followsOldRule =
        own.length > 0 &&
        own.every(
          (i) =>
            i.cycle_year_month === addMonthsToYearMonth(oldFirstCycle, i.installment_number - 1) &&
            i.due_date === calculateDueDateForCycle(i.cycle_year_month, card.due_day)
        );
      if (followsOldRule) {
        wrong.push({ purchase, fromYearMonth: oldFirstCycle, toYearMonth: addMonthsToYearMonth(oldFirstCycle, 1) });
      }
    }
    if (wrong.length === 0) continue;

    const wrongIds = new Set(wrong.map((w) => w.purchase.id));
    const paidInvoiceIds: string[] = [];
    let isBlocked = false;
    for (const id of new Set(invoicePayments.filter((p) => p.card_id === card.id).map((p) => p.invoice_id))) {
      const inInvoice = cardInstallments.filter((i) => getInvoiceId(card.id, i.cycle_year_month) === id);
      const wrongCount = inInvoice.filter((i) => wrongIds.has(i.purchase_id)).length;
      if (wrongCount === 0) continue;
      if (wrongCount < inInvoice.length) isBlocked = true;
      paidInvoiceIds.push(id);
    }

    plans.push({ card, purchases: wrong, paidInvoiceIds, isBlocked });
  }

  return plans;
}

/**
 * Moves the planned purchases of the chosen cards one invoice ahead. Payments and their mirror
 * transactions move along, so paid invoices stay paid and the current balance does not change.
 */
export function applyInvoiceCycleFix(
  data: CycleFixData & { transactions: Transaction[]; cardIds: string[] }
): { installments: Installment[]; invoicePayments: InvoicePayment[]; transactions: Transaction[] } {
  let { installments, invoicePayments, transactions } = data;

  for (const plan of planInvoiceCycleFix(data)) {
    const { card } = plan;
    if (plan.isBlocked || !data.cardIds.includes(card.id)) continue;

    const purchaseIds = new Set(plan.purchases.map((p) => p.purchase.id));
    installments = installments.map((i) => {
      if (!purchaseIds.has(i.purchase_id)) return i;
      const cycle = addMonthsToYearMonth(i.cycle_year_month, 1);
      return { ...i, cycle_year_month: cycle, due_date: calculateDueDateForCycle(cycle, card.due_day) };
    });

    const moved = new Map(
      plan.paidInvoiceIds.map((id) => {
        const from = id.slice(-7);
        const to = addMonthsToYearMonth(from, 1);
        return [id, { from, to, newId: getInvoiceId(card.id, to) }];
      })
    );
    invoicePayments = invoicePayments.map((p) => {
      const move = moved.get(p.invoice_id);
      return move ? { ...p, invoice_id: move.newId } : p;
    });
    transactions = transactions.map((tx) => {
      const move = tx.is_invoice_payment && tx.origin_id ? moved.get(tx.origin_id) : undefined;
      if (!move) return tx;
      return {
        ...tx,
        origin_id: move.newId,
        description: tx.description.replace(`(${move.from})`, `(${move.to})`),
      };
    });
  }

  return { installments, invoicePayments, transactions };
}

/**
 * After a purchase is edited its installments are regenerated as open. Marks again as liquidated
 * the ones whose invoice is still fully covered by payments, so they do not use the limit twice.
 */
export function restoreLiquidatedInstallments(params: {
  purchaseId: string;
  installments: Installment[];
  invoicePayments: InvoicePayment[];
}): Installment[] {
  const { purchaseId, installments, invoicePayments } = params;
  const paidIds = new Set(
    deriveInvoices({ userId: '', installments, creditCards: [], invoicePayments })
      .filter((inv) => inv.status === 'paid')
      .map((inv) => inv.id)
  );
  return installments.map((inst) =>
    inst.purchase_id === purchaseId && paidIds.has(getInvoiceId(inst.card_id, inst.cycle_year_month))
      ? { ...inst, is_liquidated: true }
      : inst
  );
}

/**
 * Calculates credit card limit usage:
 * - Committed limit = sum of non-liquidated installments.
 * - Available limit = total limit - committed limit.
 * - When an invoice is paid, its installments become liquidated, freeing up limit once.
 */
export function calculateCardLimits(
  totalLimitCents: number,
  installments: Installment[]
): {
  committedLimitCents: number;
  availableLimitCents: number;
  isExceeded: boolean;
} {
  const committedLimitCents = installments
    .filter((inst) => !inst.is_liquidated)
    .reduce((sum, inst) => sum + inst.amount_cents, 0);

  const availableLimitCents = totalLimitCents - committedLimitCents;
  const isExceeded = availableLimitCents < 0;

  return {
    committedLimitCents,
    availableLimitCents,
    isExceeded,
  };
}

/**
 * Calculates current balance:
 * Saldo inicial + Receitas efetivamente recebidas (pago/completed)
 * - Despesas pagas em dinheiro/conta (pago/completed)
 * - Pagamentos de fatura efetivamente realizados (invoice_payment completed)
 *
 * CRITICAL RULE: Card purchases DO NOT reduce the current balance immediately.
 * Only the actual payment of the invoice reduces current cash balance.
 */
export function calculateCurrentBalance(params: {
  initialBalanceCents: number;
  transactions: Transaction[];
  invoicePayments?: InvoicePayment[];
}): number {
  const { initialBalanceCents, transactions, invoicePayments = [] } = params;

  let balance = initialBalanceCents;

  for (const tx of transactions) {
    if (tx.status !== 'completed') continue;

    if (tx.type === 'income') {
      balance += tx.amount_cents;
    } else if (tx.type === 'expense') {
      // If purchase was done directly on credit card, it does NOT impact cash balance here
      // It will impact cash balance when the invoice payment is executed.
      if (tx.payment_method !== 'credit_card') {
        balance -= tx.amount_cents;
      }
    }
  }

  // Also include invoice payments if passed separately and not already in transactions
  for (const payment of invoicePayments) {
    // If this payment was already recorded in transactions as an invoice_payment, avoid double counting
    const alreadyInTx = transactions.some(
      (tx) => tx.is_invoice_payment && tx.origin_id === payment.invoice_id
    );
    if (!alreadyInTx) {
      balance -= payment.amount_cents;
    }
  }

  return balance;
}

/**
 * Calculates projected balance at the end of a given month:
 * Current balance + pending revenues due up to that month
 * - Pending cash/account expenses due up to that month (including overdue ones)
 * - Unpaid invoice amounts due up to that month
 */
export function calculateProjectedBalance(params: {
  currentBalanceCents: number;
  pendingTransactions: Transaction[];
  pendingInvoices: Invoice[];
  yearMonth: string;
}): number {
  const { currentBalanceCents, pendingTransactions, pendingInvoices, yearMonth } = params;

  let projected = currentBalanceCents;

  for (const tx of pendingTransactions) {
    const txYearMonth = (tx.due_date || tx.date).substring(0, 7);
    if (txYearMonth > yearMonth) continue;

    if (tx.type === 'income') {
      projected += tx.amount_cents;
    } else if (tx.type === 'expense' && tx.payment_method !== 'credit_card' && !tx.is_invoice_payment) {
      projected -= tx.amount_cents;
    }
  }

  // Deduct what is still owed on invoices due up to this month
  for (const inv of pendingInvoices) {
    if (inv.year_month > yearMonth) continue;
    const unpaidCents = Math.max(0, inv.total_amount_cents - inv.paid_amount_cents);
    projected -= unpaidCents;
  }

  return projected;
}

/**
 * Spending per category in a month: paid cash/account expenses + card installments of the month,
 * each one in the category of its purchase.
 */
export function calculateCategorySpending(params: {
  yearMonth: string;
  transactions: Transaction[];
  installments: Installment[];
  purchases: CreditCardPurchase[];
}): Map<string, number> {
  const { yearMonth, transactions, installments, purchases } = params;
  const spending = new Map<string, number>();
  const add = (categoryId: string, cents: number) =>
    spending.set(categoryId, (spending.get(categoryId) || 0) + cents);

  for (const tx of transactions) {
    if (
      tx.type === 'expense' &&
      tx.status === 'completed' &&
      tx.payment_method !== 'credit_card' &&
      !tx.is_invoice_payment &&
      (tx.date || tx.due_date)?.startsWith(yearMonth)
    ) {
      add(tx.category_id, tx.amount_cents);
    }
  }

  const categoryByPurchase = new Map(purchases.map((p) => [p.id, p.category_id]));
  for (const inst of installments) {
    if (inst.cycle_year_month !== yearMonth) continue;
    const categoryId = categoryByPurchase.get(inst.purchase_id);
    if (categoryId) add(categoryId, inst.amount_cents);
  }

  return spending;
}

/**
 * Calculates budget usage status.
 */
export function calculateBudgetStatus(spentCents: number, limitCents: number) {
  const percentage = limitCents > 0 ? (spentCents / limitCents) * 100 : 0;
  const remainingCents = limitCents - spentCents;

  let status: 'normal' | 'warning' | 'exceeded' = 'normal';
  if (percentage >= 100) {
    status = 'exceeded';
  } else if (percentage >= 80) {
    status = 'warning';
  }

  return {
    percentage: Math.round(percentage * 10) / 10,
    remainingCents,
    status,
  };
}

/**
 * Unpaid cash/account expenses of a month, plus the ones overdue from previous months.
 */
export function getOpenBills(
  transactions: Transaction[],
  yearMonth: string,
  referenceDateStr = getTodayDateStr()
): Transaction[] {
  return transactions.filter((tx) => {
    if (tx.type !== 'expense' || tx.status !== 'pending') return false;
    if (tx.payment_method === 'credit_card' || tx.is_invoice_payment) return false;
    if ((tx.date || tx.due_date)?.startsWith(yearMonth)) return true;
    const dueDate = tx.due_date || tx.date;
    return dueDate < `${yearMonth}-01` && deriveTransactionStatus(tx, referenceDateStr) === 'overdue';
  });
}

/**
 * Calculates monthly metrics cleanly distinguishing consumption from cash flow:
 * - Consumption expenses: Cash/account expenses of the month + card installments for this month
 * - Invoice payments: Cash flow liquidation of liabilities (not counted as double consumption)
 */
export function calculateMonthlyMetrics(params: {
  yearMonth: string;
  initialBalanceCents: number;
  transactions: Transaction[];
  installments: Installment[];
  invoices: Invoice[];
  invoicePayments: InvoicePayment[];
  referenceDateStr?: string;
}): DashboardMetrics {
  const {
    yearMonth,
    initialBalanceCents,
    transactions,
    installments,
    invoices,
    invoicePayments,
    referenceDateStr = getTodayDateStr(),
  } = params;

  // 1. Current balance (overall lifetime up to now)
  const currentBalanceCents = calculateCurrentBalance({
    initialBalanceCents,
    transactions,
    invoicePayments,
  });

  // 2. Month transactions filter
  const monthTransactions = transactions.filter((tx) => {
    const d = tx.date || tx.due_date;
    return d && d.startsWith(yearMonth);
  });

  // 3. Revenues received in this month
  const receivedIncomeCents = monthTransactions
    .filter((tx) => tx.type === 'income' && tx.status === 'completed')
    .reduce((sum, tx) => sum + tx.amount_cents, 0);

  // 4. Direct expenses paid in this month (cash/account)
  const paidExpenseCents = monthTransactions
    .filter((tx) => tx.type === 'expense' && tx.status === 'completed' && tx.payment_method !== 'credit_card' && !tx.is_invoice_payment)
    .reduce((sum, tx) => sum + tx.amount_cents, 0);

  // 5. Pending and overdue cash expenses
  let pendingExpenseCents = 0;
  let overdueExpenseCents = 0;

  for (const tx of getOpenBills(transactions, yearMonth, referenceDateStr)) {
    if (deriveTransactionStatus(tx, referenceDateStr) === 'overdue') {
      overdueExpenseCents += tx.amount_cents;
    } else {
      pendingExpenseCents += tx.amount_cents;
    }
  }

  // 6. Credit card consumption for this month (installments belonging to this billing cycle)
  const monthInstallments = installments.filter((inst) => inst.cycle_year_month === yearMonth);
  const creditCardConsumptionCents = monthInstallments.reduce((sum, inst) => sum + inst.amount_cents, 0);

  // 7. Invoice payments made in this month
  const monthInvoicePayments = invoicePayments.filter((p) => p.payment_date.startsWith(yearMonth));
  const invoicePaymentsCents = monthInvoicePayments.reduce((sum, p) => sum + p.amount_cents, 0);

  // 8. Projected balance
  const pendingTransactions = transactions.filter((tx) => tx.status === 'pending');

  const projectedBalanceCents = calculateProjectedBalance({
    currentBalanceCents,
    pendingTransactions,
    pendingInvoices: invoices,
    yearMonth,
  });

  // 9. Previous month total expenses (for comparison)
  const prevYearMonth = addMonthsToYearMonth(yearMonth, -1);
  const prevTransactions = transactions.filter((tx) => {
    const d = tx.date || tx.due_date;
    return d && d.startsWith(prevYearMonth);
  });
  const prevPaidExpenses = prevTransactions
    .filter((tx) => tx.type === 'expense' && tx.status === 'completed' && tx.payment_method !== 'credit_card' && !tx.is_invoice_payment)
    .reduce((sum, tx) => sum + tx.amount_cents, 0);
  const prevInstallments = installments
    .filter((inst) => inst.cycle_year_month === prevYearMonth)
    .reduce((sum, inst) => sum + inst.amount_cents, 0);
  const previousMonthExpenseCents = prevPaidExpenses + prevInstallments;

  return {
    currentBalanceCents,
    projectedBalanceCents,
    receivedIncomeCents,
    paidExpenseCents,
    pendingExpenseCents,
    overdueExpenseCents,
    creditCardConsumptionCents,
    invoicePaymentsCents,
    previousMonthExpenseCents,
  };
}

/**
 * Checks recurrence idempotency to prevent creating duplicates for the same month.
 */
export function isRecurrenceAlreadyConfirmed(
  ruleId: string,
  yearMonth: string,
  existingOccurrences: RecurringOccurrence[]
): boolean {
  return existingOccurrences.some(
    (occ) => occ.rule_id === ruleId && occ.year_month === yearMonth && occ.status === 'confirmed'
  );
}

export interface ExpectedOccurrence {
  id: string;
  date: string; // YYYY-MM-DD
}

/**
 * Occurrences a rule should produce in a month, respecting pause, start, end and frequency:
 * - monthly: once a month on day_of_month.
 * - yearly: only in the month of start_date, on day_of_month.
 * - weekly: every 7 days counting from start_date (one id per date).
 */
export function getExpectedOccurrences(rule: RecurringRule, yearMonth: string): ExpectedOccurrence[] {
  if (!rule.is_active) return [];

  if (rule.frequency === 'weekly') {
    const [year, month] = yearMonth.split('-').map(Number);
    const lastDay = new Date(year, month, 0).getDate();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const start = Date.parse(`${rule.start_date}T00:00:00Z`);
    const result: ExpectedOccurrence[] = [];
    for (let day = 1; day <= lastDay; day++) {
      const date = `${yearMonth}-${String(day).padStart(2, '0')}`;
      const daysSinceStart = (Date.parse(`${date}T00:00:00Z`) - start) / DAY_MS;
      if (daysSinceStart < 0 || daysSinceStart % 7 !== 0) continue;
      if (rule.end_date && date > rule.end_date) continue;
      result.push({ id: `${rule.id}_${date}`, date });
    }
    return result;
  }

  // The start month counts as a whole, so a bill due earlier this month can still be confirmed
  if (yearMonth < rule.start_date.substring(0, 7)) return [];
  const date = calculateDueDateForCycle(yearMonth, rule.day_of_month);
  if (rule.end_date && date > rule.end_date) return [];
  if (rule.frequency === 'yearly' && yearMonth.substring(5) !== rule.start_date.substring(5, 7)) return [];
  return [{ id: `${rule.id}_${yearMonth}`, date }];
}

export interface OccurrenceConfirmation {
  occurrenceId: string;
  ruleId: string;
  date: string;
  amountCents: number;
}

/**
 * Confirms several occurrences at once, creating one transaction for each.
 * Items already confirmed are skipped, so repeating the call never duplicates transactions.
 */
export function confirmOccurrences(params: {
  userId: string;
  items: OccurrenceConfirmation[];
  rules: RecurringRule[];
  transactions: Transaction[];
  occurrences: RecurringOccurrence[];
}): { transactions: Transaction[]; occurrences: RecurringOccurrence[] } {
  const { userId, items, rules } = params;
  let { transactions, occurrences } = params;

  for (const item of items) {
    const rule = rules.find((r) => r.id === item.ruleId);
    if (!rule) continue;
    if (occurrences.some((o) => o.id === item.occurrenceId && o.status === 'confirmed')) continue;

    const txId = `tx_rec_${item.occurrenceId}`;
    const tx: Transaction = {
      id: txId,
      user_id: userId,
      description: rule.description,
      amount_cents: item.amountCents,
      type: rule.type,
      category_id: rule.category_id,
      date: item.date,
      due_date: item.date,
      status: 'pending', // o usuário marca como paga ou recebida no extrato
      payment_method: 'account',
      is_recurring: true,
      recurring_rule_id: rule.id,
    };
    const occurrence: RecurringOccurrence = {
      id: item.occurrenceId,
      user_id: userId,
      rule_id: rule.id,
      year_month: item.date.substring(0, 7),
      expected_date: item.date,
      amount_cents: item.amountCents,
      status: 'confirmed',
      transaction_id: txId,
    };
    transactions = [tx, ...transactions.filter((t) => t.id !== txId)];
    occurrences = [...occurrences.filter((o) => o.id !== item.occurrenceId), occurrence];
  }

  return { transactions, occurrences };
}
