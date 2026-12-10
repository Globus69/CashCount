import { isCalendarDay, isCalendarMonth } from '../core/model.mjs';
import { annualCostSchedule, summarizeDesktopGoals } from '../core/goals.mjs';

const euro = cents => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const amountText = cents => `${Math.trunc(cents / 100)},${String(cents % 100).padStart(2, '0')}`;

export function parseGoalEuro(value) {
  const raw = String(value).trim();
  if (!/^(?:0|[1-9]\d*)(?:,\d{1,2})?$/.test(raw)) throw new Error('Betrag bitte in Euro mit höchstens zwei Nachkommastellen eingeben.');
  const [whole, fraction = ''] = raw.split(',');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Der Betrag ist zu groß.');
  return Number(cents);
}

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const append = (parent, ...children) => { parent.append(...children); return parent; };
const button = (label, action) => {
  const node = el('button', label); node.type = 'button'; node.addEventListener('click', action); return node;
};
const field = (label, type, value) => {
  const wrapper = el('label'); const input = el('input'); input.type = type; input.value = value ?? '';
  if (type === 'text') input.inputMode = 'decimal';
  append(wrapper, el('span', label), input); return { wrapper, input };
};
const labelledCategory = control => { const label = el('label'); append(label, el('span', 'Ausgabenkategorie'), control); return label; };
const categoryChoices = data => {
  const parents = new Set(data.ledger.categories.map(category => category.parentId).filter(Boolean));
  return data.ledger.categories.filter(category => (category.type === 'expense' || category.type === 'both') && !parents.has(category.id));
};

/** Native WebKit screen. The shell owns cloning, normalization and persistence. */
export function mount(container, ctx) {
  let editingId = null, error = '', busy = false, disposed = false;
  const drafts = new Map(); let skipCapture = false;
  const discard = () => { drafts.clear(); skipCapture = true; editingId = null; error = ''; render(); };
  const save = async (change, message, onSuccess) => {
    if (busy) return;
    busy = true;
    try {
      const next = ctx.getData();
      change(next);
      await ctx.updateData(next);
      onSuccess?.();
      drafts.clear(); skipCapture = true; error = '';
      ctx.notify(message, 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      ctx.notify(error, 'error');
    } finally { busy = false; if (!disposed) render(); }
  };
  const render = () => {
    if (disposed) return;
    const data = ctx.getData();
    const today = ctx.today();
    if (!isCalendarDay(today)) throw new Error('today() muss einen gültigen lokalen Kalendertag liefern.');
    const asOfMonth = today.slice(0, 7);
    const report = summarizeDesktopGoals(data, { asOfMonth, asOfDate: today });
    const root = el('section', undefined, 'goals-screen');
    append(root, el('h2', 'Jahreskosten, Rücklagen und Ziele', 'screen-title'),
      el('p', `Zielbeiträge und Monatszuweisungen sind Planung. Sie ändern weder Kontostände noch gebuchte Ausgaben. Reale Deckung und Zielzahlungen gelten zum ${today}; Deckung besteht nur durch ausdrücklich geprüfte Umschläge.`));
    if (error) { const message = el('p', error, 'form-error'); message.setAttribute('role', 'alert'); append(root, message); }
    const summary = el('dl');
    append(summary, el('dt', 'Offene Zielverpflichtungen'), el('dd', euro(report.openObligationsCents)),
      el('dt', 'Monatsanteil im Plan'), el('dd', euro(report.monthlyFrameworkBurdenCents)));
    append(root, summary);

    const goals = el('section'); append(goals, el('h2', 'Ziele'));
    for (const goal of data.goals) {
      const result = report.items.find(item => item.goalId === goal.id);
      const card = el('article');
      append(card, el('h3', `${goal.name}${goal.archived ? ' · archiviert' : ''}`));
      const metrics = el('dl');
      const metric = (name, value) => append(metrics, el('dt', name), el('dd', value));
      metric('Jahreskosten / Zielbetrag', euro(goal.targetCents));
      metric('Fälligkeit', goal.dueDate ?? 'Keine Fälligkeit');
      const annualRates = annualCostSchedule(goal.targetCents, goal.startMonth ?? asOfMonth);
      const regularRate = annualRates[0].plannedCents;
      const finalRate = annualRates.at(-1).plannedCents;
      metric('Jahreskostenrate (1/12, nur Plan)', euro(regularRate));
      if (finalRate !== regularRate) metric('Centrest in der 12. Planrate', `${euro(finalRate - regularRate)} zusätzlich; 12. Rate ${euro(finalRate)}`);
      metric('Nötige Monatsrate bis Fälligkeit', result.monthlyRateCents === null ? 'Keine Rate' : euro(result.monthlyRateCents));
      metric('Virtuell zugewiesen', euro(result.assignedCents));
      metric('Einmalig gebuchte Zielzahlung', euro(result.paidCents));
      metric('Geplanter Fortschritt (Zahlung und Zuweisung ohne Doppelzählung)', euro(result.plannedProgressCents));
      metric('Offen für Zahlung', euro(result.openCents));
      metric('Noch zu planen', euro(result.toPlanCents));
      metric('Durch Umschlag für dieses Ziel nachgewiesen', euro(result.financedCents));
      metric('Geplant, aber ungedeckt', euro(result.unfundedPlannedCents));
      append(card, metrics);
      if (result.overdue) append(card, el('p', 'Fälligkeit überschritten; der offene Betrag bleibt sichtbar.'));
      if (result.monthlyPlan.length) append(card, el('p', `Centgenauer Restplan: ${result.monthlyPlan.map(row => `${row.month}: ${euro(row.plannedCents)}`).join(' · ')}`));
      const edit = button('Ziel bearbeiten', () => { drafts.clear(); skipCapture = true; editingId = goal.id; error = ''; render(); }); edit.setAttribute('aria-label', `Ziel ${goal.name} bearbeiten`); append(card, edit);
      const archive = button(goal.archived ? 'Ziel reaktivieren' : 'Ziel archivieren', () => save(next => {
        const row = next.goals.find(item => item.id === goal.id); row.archived = !row.archived;
      }, goal.archived ? 'Ziel reaktiviert.' : 'Ziel archiviert; Buchungen bleiben erhalten.')); archive.setAttribute('aria-label', `Ziel ${goal.name} ${goal.archived ? 'reaktivieren' : 'archivieren'}`); append(card, archive);
      const assignment = el('div'); append(assignment, el('h4', 'Virtuelle Monatszuweisung ändern'));
      const month = field('Monat', 'month', asOfMonth);
      const existing = (goal.assignments ?? []).find(row => row.month === asOfMonth);
      const value = field('Zuweisung in Euro (0 entfernt sie)', 'text', amountText(existing?.assignedCents ?? 0));
      month.input.addEventListener('change', () => {
        const row = (goal.assignments ?? []).find(item => item.month === month.input.value);
        value.input.value = amountText(row?.assignedCents ?? 0);
      });
      append(assignment, month.wrapper, value.wrapper, button('Monatszuweisung speichern', () => save(next => {
        if (!isCalendarMonth(month.input.value)) throw new Error('Bitte einen gültigen Monat wählen.');
        const cents = parseGoalEuro(value.input.value);
        const row = next.goals.find(item => item.id === goal.id);
        row.assignments = (row.assignments ?? []).filter(item => item.month !== month.input.value);
        if (cents > 0) row.assignments.push({ id: crypto.randomUUID(), month: month.input.value, assignedCents: cents });
      }, 'Virtuelle Monatszuweisung gespeichert.')));
      const withdrawal = field('Virtuelle Entnahme / Korrektur in Euro', 'text', '');
      append(assignment, withdrawal.wrapper, button('Virtuelle Entnahme korrigieren', () => save(next => {
        if (!isCalendarMonth(month.input.value)) throw new Error('Bitte einen gültigen Monat wählen.');
        const cents = parseGoalEuro(withdrawal.input.value);
        const row = next.goals.find(item => item.id === goal.id);
        const current = (row.assignments ?? []).find(item => item.month === month.input.value);
        if (!current || cents > current.assignedCents) throw new Error('Die Entnahme übersteigt die virtuelle Monatszuweisung.');
        current.assignedCents -= cents;
        if (current.assignedCents === 0) row.assignments = row.assignments.filter(item => item !== current);
      }, 'Virtuelle Entnahme korrigiert; es wurde keine Buchung erstellt.')));
      append(card, assignment, el('p', 'Die Entnahmekorrektur ändert nur den Plan. Eine echte Zahlung wird ausschließlich im Kassenbuch gebucht und über einen Planposten zugeordnet.'));
      append(goals, card);
    }
    if (!data.goals.length) append(goals, el('p', 'Noch keine Ziele angelegt.'));
    append(root, goals);

    const selected = data.goals.find(goal => goal.id === editingId);
    const editor = el('section'); append(editor, el('h2', selected ? 'Ziel bearbeiten' : 'Neues Ziel'));
    const name = field('Name', 'text', selected?.name ?? ''); name.input.inputMode = 'text';
    const amount = field('Jahreskosten / Zielbetrag in Euro', 'text', selected ? amountText(selected.targetCents) : '');
    const due = field('Fälligkeitsdatum', 'date', selected?.dueDate ?? '');
    const category = el('select'); category.setAttribute('aria-label', 'Ausgabenkategorie für Ziel');
    const noCategory = el('option', 'Keine Kategorie'); noCategory.value = ''; category.append(noCategory);
    for (const item of categoryChoices(data)) { const option = el('option', item.name); option.value = item.id; category.append(option); }
    category.value = selected?.categoryId ?? '';
    append(editor, name.wrapper, amount.wrapper, due.wrapper, labelledCategory(category));
    if (error) {
      const affected = /Zielnamen|Namen/.test(error) ? name.input : /Betrag|groß/.test(error) ? amount.input : /Fälligkeit|Datum/.test(error) ? due.input : null;
      if (affected) { affected.setAttribute('aria-invalid', 'true'); const detail = el('span', error, 'form-error'); detail.id = 'goal-field-error'; affected.setAttribute('aria-describedby', detail.id); affected.parentNode?.append?.(detail); }
    }
    append(editor, button(selected ? 'Änderungen speichern' : 'Ziel anlegen', () => save(next => {
      const goalName = name.input.value.trim();
      if (!goalName) throw new Error('Bitte einen Zielnamen eingeben.');
      const targetCents = parseGoalEuro(amount.input.value);
      if (due.input.value && !isCalendarDay(due.input.value)) throw new Error('Bitte ein gültiges Fälligkeitsdatum wählen.');
      if (selected) {
        const row = next.goals.find(item => item.id === selected.id);
        row.name = goalName; row.targetCents = targetCents; row.dueDate = due.input.value || null;
        row.categoryId = category.value || null;
        row.monthlyContributionCents = annualCostSchedule(targetCents, row.startMonth ?? asOfMonth)[0].plannedCents;
      } else {
        const id = crypto.randomUUID();
        next.goals.push({ id, purposeId: id, name: goalName, targetCents,
          monthlyContributionCents: annualCostSchedule(targetCents, asOfMonth)[0].plannedCents, dueDate: due.input.value || null,
          categoryId: category.value || null, assignments: [] });
      }
    }, selected ? 'Ziel gespeichert.' : 'Ziel angelegt.', () => { editingId = null; })));
    append(editor, button('Ungespeicherte Eingaben verwerfen', discard));
    append(root, editor);
    preserveInputs(container, root, drafts, skipCapture); skipCapture = false;
    container.replaceChildren(root);
  };
  const unsubscribe = ctx.subscribe(() => { if (!disposed) render(); });
  render();
  return () => { disposed = true; unsubscribe?.(); container.replaceChildren(); };
}

function preserveInputs(container, root, drafts, skipCapture) {
  if (!skipCapture) captureInputs(container, drafts);
  let i = 0;
  const visit = node => {
    if (['input', 'select'].includes(node.tagName?.toLowerCase?.())) {
      const key = String(i++);
      if (drafts.has(key)) { if (node.type === 'checkbox') node.checked = drafts.get(key); else node.value = drafts.get(key); }
      const remember = () => drafts.set(key, node.type === 'checkbox' ? node.checked : node.value);
      node.addEventListener('input', remember); node.addEventListener('change', remember);
    }
    for (const child of node.children ?? []) visit(child);
  }; visit(root);
}
function captureInputs(container, drafts) {
  let i = 0;
  const visit = node => {
    if (['input', 'select'].includes(node.tagName?.toLowerCase?.())) drafts.set(String(i++), node.type === 'checkbox' ? node.checked : node.value);
    for (const child of node.children ?? []) visit(child);
  }; visit(container);
}
