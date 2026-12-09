import { linkedNetExpenses, unlinkedIncomeCents, validateRefundLinks } from '../core/refunds.mjs';
import { normalizeDesktopData, isCalendarMonth } from '../core/model.mjs';

const euro = cents => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const el = (tag, text, parent) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; parent.append(node); return node; };
const labelled = (parent, text, control) => { const label = el('label', text, parent); label.append(control); return control; };
const option = (select, value, text) => { const row = el('option', text, select); row.value = value; };
function parseEuro(value) {
  const clean = value.trim();
  if (!/^(?:0|[1-9]\d*)(?:,\d{1,2})?$/.test(clean)) throw new Error('Betrag als positive Eurozahl eingeben, z. B. 12,50.');
  const [whole, fraction = ''] = clean.split(',');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents <= 0n || cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Betrag liegt außerhalb des zulässigen Centbereichs.');
  return Number(cents);
}
const labelOf = (transaction, data) => {
  const category = data.ledger.categories.find(c => c.id === transaction.categoryId)?.name ?? transaction.categoryId;
  return `${transaction.date} · ${category} · ${euro(transaction.amountCents)} · ${transaction.id}`;
};

export function mount(container, ctx) {
  let month = ctx.today().slice(0, 7);
  let error = '';
  let errorField = '';
  let draft = { incomeId: '', expenseId: '', amount: '' };
  let busy = false;
  let alive = true;
  const save = async (next, clearDraft = false) => {
    busy = true;
    try {
      await ctx.updateData(normalizeDesktopData(next));
      if (clearDraft) draft = { incomeId: '', expenseId: '', amount: '' };
      error = ''; errorField = '';
      ctx.notify('Erstattungszuordnung gespeichert.');
    }
    catch (cause) { error = cause.message; errorField = ''; ctx.notify(error, 'error'); }
    finally { busy = false; if (alive) render(); }
  };
  function render() {
    if (!alive) return;
    container.replaceChildren();
    const data = ctx.getData();
    el('h2', 'Erstattungen', container);
    el('p', 'Nur ausdrücklich zugeordnete Einnahmen mindern die Nettoausgaben. Buchungen bleiben unverändert.', container);
    if (error) { const message = el('p', error, container); message.setAttribute('role', 'alert'); message.id = 'refund-form-error'; }
    const monthInput = document.createElement('input'); monthInput.type = 'month'; monthInput.value = month;
    labelled(container, 'Monat der Erstattung ', monthInput);
    monthInput.addEventListener('change', () => { if (isCalendarMonth(monthInput.value)) { month = monthInput.value; error = ''; render(); } });
    const incomes = data.ledger.transactions.filter(t => t.type === 'income');
    const expenses = data.ledger.transactions.filter(t => t.type === 'expense');
    const form = el('form', undefined, container);
    el('h3', 'Einnahme einer Ausgabe zuordnen', form);
    const incomeSelect = document.createElement('select'); incomeSelect.required = true;
    option(incomeSelect, '', 'Einnahme wählen'); incomes.forEach(t => option(incomeSelect, t.id, labelOf(t, data)));
    labelled(form, 'Einnahme ', incomeSelect);
    incomeSelect.value = draft.incomeId;
    const expenseSelect = document.createElement('select'); expenseSelect.required = true;
    option(expenseSelect, '', 'Ausgabe wählen'); expenses.forEach(t => option(expenseSelect, t.id, labelOf(t, data)));
    labelled(form, 'Originalausgabe ', expenseSelect);
    expenseSelect.value = draft.expenseId;
    const amount = document.createElement('input'); amount.type = 'text'; amount.inputMode = 'decimal'; amount.placeholder = '12,50'; amount.required = true;
    labelled(form, 'Teilbetrag in Euro ', amount);
    amount.value = draft.amount;
    const rememberDraft = () => { draft = { incomeId: incomeSelect.value, expenseId: expenseSelect.value, amount: amount.value }; };
    for (const control of [incomeSelect, expenseSelect, amount]) {
      control.addEventListener('input', rememberDraft);
      control.addEventListener('change', rememberDraft);
    }
    if (errorField) {
      const field = { income: incomeSelect, expense: expenseSelect, amount }[errorField];
      field?.setAttribute('aria-invalid', 'true');
      field?.setAttribute('aria-describedby', 'refund-form-error');
    }
    const submit = el('button', 'Zuordnung speichern', form); submit.type = 'submit'; submit.disabled = busy || !incomes.length || !expenses.length;
    form.addEventListener('submit', event => {
      event.preventDefault(); if (busy) return;
      rememberDraft();
      errorField = '';
      try {
        const cents = parseEuro(amount.value);
        const income = incomes.find(t => t.id === incomeSelect.value);
        const expense = expenses.find(t => t.id === expenseSelect.value);
        if (!income) { errorField = 'income'; throw new Error('Bitte Einnahme wählen.'); }
        if (!expense) { errorField = 'expense'; throw new Error('Bitte Ausgabe wählen.'); }
        const remainingIncome = unlinkedIncomeCents({ transactions: data.ledger.transactions, refundLinks: data.refunds, incomeTransactionId: income.id });
        const usedExpense = data.refunds.filter(r => r.expenseTransactionId === expense.id).reduce((sum, r) => sum + r.amountCents, 0);
        if (cents > remainingIncome || cents > expense.amountCents - usedExpense) {
          errorField = 'amount';
          throw new Error('Teilbetrag übersteigt den noch freien Betrag der Einnahme oder Ausgabe.');
        }
        const id = globalThis.crypto?.randomUUID?.();
        if (!id) throw new Error('Sichere ID-Erzeugung ist nicht verfügbar.');
        const next = structuredClone(data);
        next.refunds.push({ id, expenseTransactionId: expense.id, refundTransactionId: income.id, amountCents: cents });
        validateRefundLinks({ transactions: next.ledger.transactions, refundLinks: next.refunds });
        void save(next, true);
      } catch (cause) { error = cause.message; if (!errorField) errorField = 'amount'; render(); }
    });
    el('h3', 'Zuordnungen', container);
    const list = el('ul', undefined, container);
    for (const link of data.refunds) {
      const income = incomes.find(t => t.id === link.refundTransactionId);
      const expense = expenses.find(t => t.id === link.expenseTransactionId);
      const item = el('li', `${income?.date ?? '–'} · ${euro(link.amountCents)} · ${expense ? labelOf(expense, data) : link.expenseTransactionId}`, list);
      const remove = el('button', 'Zuordnung löschen', item); remove.type = 'button'; remove.disabled = busy;
      remove.setAttribute('aria-label', `Zuordnung löschen: ${income?.date ?? 'ohne Datum'} · ${euro(link.amountCents)} · ${expense ? labelOf(expense, data) : link.expenseTransactionId}`);
      remove.addEventListener('click', () => { if (busy) return; const next = structuredClone(ctx.getData()); next.refunds = next.refunds.filter(row => row.id !== link.id); void save(next); });
    }
    if (!data.refunds.length) el('li', 'Noch keine Zuordnungen.', list);
    try {
      const result = linkedNetExpenses({ transactions: data.ledger.transactions, refundLinks: data.refunds, month, includeLinkedRefunds: true });
      el('h3', `Nettoausgaben ${month}`, container);
      el('p', `Bruttoausgaben: ${euro(result.grossCents)} · Zugeordnete Erstattungen: ${euro(result.linkedRefundCents)} · Nettoausgaben: ${euro(result.netCents)}`, container);
      const categories = el('ul', undefined, container);
      for (const [categoryId, cents] of Object.entries(result.adjustments.byCategoryCents)) {
        const name = data.ledger.categories.find(c => c.id === categoryId)?.name ?? categoryId;
        el('li', `${name} (Kategorie der Originalausgabe): −${euro(cents)}`, categories);
      }
    } catch (cause) { const p = el('p', cause.message, container); p.setAttribute('role', 'alert'); }
  }
  const unsubscribe = ctx.subscribe(render);
  render();
  return () => { alive = false; unsubscribe?.(); container.replaceChildren(); };
}
