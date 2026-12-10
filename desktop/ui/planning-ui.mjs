import { computePlanningAids } from '../core/analytics.mjs';
import { forecastDesktop } from '../core/forecast.mjs';
import { isCalendarDay, normalizeDesktopData } from '../core/model.mjs';
import { buildForecastLineChart } from './charts.mjs';

const euro = cents => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const clone = value => structuredClone(value);
const newId = () => globalThis.crypto?.randomUUID?.() ?? `plan-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function parseEuroCents(raw) {
  const value = String(raw ?? '').trim().replace(/\s/g, '');
  if (!/^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$/.test(value) && !/^\d+\.\d{1,2}$/.test(value))
    throw new Error('Betrag als positive Eurozahl eingeben, z. B. 12,50.');
  const decimal = value.includes(',') ? ',' : value.includes('.') && !/^\d{1,3}(?:\.\d{3})+$/.test(value) ? '.' : null;
  const [whole, fraction = ''] = decimal ? value.split(decimal) : [value, ''];
  const cents = Number(whole.replaceAll('.', '')) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('Betrag muss ein positiver, sicherer Centwert sein.');
  return cents;
}

function accountNames(data) { return new Map(data.ledger.accounts.map(a => [a.id, a.name])); }
function eventText(event, names) {
  const route = event.type === 'transfer'
    ? `${names.get(event.fromAccountId) ?? 'Unbekannt'} → ${names.get(event.toAccountId) ?? 'Unbekannt'}`
    : names.get(event.accountId) ?? 'Unbekannt';
  const kind = { expense: 'Ausgabe', income: 'Einnahme', transfer: 'Transfer' }[event.type] ?? event.type;
  return `${kind} · ${route} · ${euro(event.amountCents)}${event.note ? ` · ${event.note}` : ''}`;
}
function actuals(data, event) {
  const rows = event.type === 'transfer' ? data.ledger.transfers : data.ledger.transactions.filter(t => t.type === event.type);
  return rows.filter(row => event.type === 'transfer'
    ? row.fromAccountId === event.fromAccountId && row.toAccountId === event.toAccountId
    : row.accountId === event.accountId);
}
function targetId(link) { return link?.transactionId ?? link?.transferId; }
function linkIssue(data, event, link) {
  if (!link) return null;
  const target = [...data.ledger.transactions, ...data.ledger.transfers].find(row => row.id === targetId(link));
  if (!target) return `Fehlerhafte Referenz: Buchung/Transfer ${targetId(link)} fehlt.`;
  if (!actuals(data, event).some(row => row.id === target.id)) return `Fehlerhafte Referenz: ${target.id} passt nicht zu Typ oder Konto.`;
  return null;
}

export function createPlanningController(ctx) {
  let days = 30;
  let scenario = null;
  const data = () => ctx.getData();
  const preview = () => forecastDesktop(data(), { asOf: ctx.today(), days, scenario });
  const base = () => forecastDesktop(data(), { asOf: ctx.today(), days });
  const write = async change => {
    const next = clone(data());
    change(next);
    normalizeDesktopData(next);
    return ctx.updateData(next);
  };
  return {
    get days() { return days; },
    setDays(value) { if (value !== 30 && value !== 90) throw new Error('Zeitraum muss 30 oder 90 Tage sein.'); days = value; },
    base, preview,
    get scenario() { return scenario; },
    setScenario(eventId, amountRaw, date) {
      const event = base().openEvents.find(e => e.id === eventId);
      if (!event) throw new Error('Fälligkeit für das Szenario auswählen.');
      if (!isCalendarDay(date)) throw new Error('Gültigen lokalen Kalendertag eingeben.');
      const previous = scenario;
      scenario = { changes: [{ eventId, amountCents: parseEuroCents(amountRaw), date }] };
      try { preview(); } catch (error) { scenario = previous; throw error; }
    },
    clearScenario() { scenario = null; },
    async saveEvent(values, existingId = null) {
      const current = data();
      const type = values.type;
      if (!['expense', 'income', 'transfer'].includes(type)) throw new Error('Art auswählen.');
      if (!isCalendarDay(values.date)) throw new Error('Gültigen lokalen Kalendertag eingeben.');
      const event = { id: existingId ?? newId(), type, date: values.date, amountCents: parseEuroCents(values.amount), note: String(values.note ?? '').trim() };
      const accounts = new Set(current.ledger.accounts.map(a => a.id));
      if (type === 'transfer') {
        if (!accounts.has(values.fromAccountId) || !accounts.has(values.toAccountId) || values.fromAccountId === values.toAccountId)
          throw new Error('Zwei unterschiedliche Konten für den Transfer auswählen.');
        event.fromAccountId = values.fromAccountId; event.toAccountId = values.toAccountId;
      } else {
        if (!accounts.has(values.accountId)) throw new Error('Konto auswählen.');
        if (!current.ledger.categories.some(c => c.id === values.categoryId && (c.type === type || c.type === 'both'))) throw new Error('Passende Kategorie auswählen.');
        event.accountId = values.accountId; event.categoryId = values.categoryId;
      }
      if (values.goalId) {
        const selectedGoal = current.goals.find(g => g.id === values.goalId);
        if (!selectedGoal) throw new Error('Vorhandenes Ziel auswählen.');
        const goalPurpose = selectedGoal.purposeId ?? selectedGoal.id;
        if (values.purposeId && values.purposeId.trim() !== goalPurpose) throw new Error('Zweckkennung und Ziel passen nicht zusammen.');
        event.goalId = values.goalId;
        event.purposeId = goalPurpose;
      } else if (values.purposeId?.trim()) {
        event.purposeId = values.purposeId.trim();
      }
      if (values.recurringId) {
        const rule = current.ledger.recurring.find(r => r.id === values.recurringId);
        if (!rule || type === 'transfer' || rule.type !== type || rule.accountId !== event.accountId)
          throw new Error('Regel muss zu Art und Konto passen.');
        if (!isCalendarDay(values.occurrenceDate)) throw new Error('Ursprünglichen Regeltermin als gültigen Kalendertag eingeben.');
        event.recurringId = rule.id; event.occurrenceDate = values.occurrenceDate;
        if (current.plans.events.some(other => other.id !== existingId && other.recurringId === event.recurringId &&
            (other.occurrenceDate ?? other.date) === event.occurrenceDate))
          throw new Error('Dieser Regeltermin ist bereits als manueller Planposten erfasst.');
      } else if (values.occurrenceDate) {
        throw new Error('Ursprünglicher Regeltermin benötigt eine Regel.');
      }
      if (existingId && !current.plans.events.some(e => e.id === existingId)) throw new Error('Planposten wurde inzwischen entfernt.');
      const existingLink = current.plans.links.find(link => link.eventId === existingId);
      if (existingLink && !actuals(current, event).some(row => row.id === targetId(existingLink)))
        throw new Error('Der Ist-Abgleich passt nach dieser Änderung nicht mehr. Zuerst Abgleich entfernen.');
      await write(next => {
        if (existingId) next.plans.events = next.plans.events.map(e => e.id === existingId ? event : e);
        else next.plans.events.push(event);
      });
      scenario = null;
      return event.id;
    },
    async deleteEvent(id) {
      if (!data().plans.events.some(e => e.id === id)) throw new Error('Planposten nicht gefunden.');
      await write(next => {
        next.plans.events = next.plans.events.filter(e => e.id !== id);
        next.plans.links = next.plans.links.filter(link => link.eventId !== id);
      });
      scenario = null;
    },
    async linkActual(eventId, actualId, amountRaw) {
      const current = data();
      const event = current.plans.events.find(e => e.id === eventId);
      if (!event) throw new Error('Planposten nicht gefunden.');
      if (current.plans.links.some(link => link.eventId === eventId)) throw new Error('Planposten bereits abgeglichen. Zuerst Zuordnung entfernen.');
      if (current.plans.links.some(link => targetId(link) === actualId)) throw new Error('Buchung oder Transfer bereits zugeordnet.');
      const actual = actuals(current, event).find(row => row.id === actualId);
      if (!actual) throw new Error('Buchung oder Transfer passt nicht zu Art und Konten.');
      const amountCents = amountRaw === undefined ? undefined : parseEuroCents(amountRaw);
      if (amountCents !== undefined && amountCents > event.amountCents)
        throw new Error(`Teilbetrag übersteigt den offenen Planbetrag von ${euro(event.amountCents)}.`);
      if (amountCents !== undefined && amountCents > actual.amountCents)
        throw new Error(`Teilbetrag übersteigt die verfügbare Buchung von ${euro(actual.amountCents)}.`);
      await write(next => next.plans.links.push({ id: newId(), eventId,
        ...(event.type === 'transfer' ? { transferId: actualId } : { transactionId: actualId }),
        ...(amountCents === undefined ? {} : { amountCents }) }));
    },
    async unlinkActual(eventId) {
      await write(next => { next.plans.links = next.plans.links.filter(link => link.eventId !== eventId); });
    },
  };
}

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const append = (parent, ...children) => { for (const child of children) parent.append(child); return parent; };
function field(parent, label, input) {
  const wrap = el('label');
  append(wrap, el('span', label), input);
  parent.append(wrap);
  return input;
}
function input(type, value = '') { const node = el('input'); node.type = type; node.value = value; return node; }
function select(options, selected = '') {
  const node = el('select');
  for (const [value, label] of options) { const opt = el('option', label); opt.value = value; node.append(opt); }
  node.value = selected;
  return node;
}
function button(text, fn) { const node = el('button', text); node.type = 'button'; node.addEventListener('click', fn); return node; }

export function mount(container, ctx) {
  const controller = createPlanningController(ctx);
  let editingId = null;
  let formError = '';
  let scenarioError = '';
  let scenarioId = '';
  let scenarioAmount = '';
  let scenarioDate = '';
  let draft = null;
  const linkDrafts = new Map();
  let alive = true;
  const run = async action => {
    try { await action(); formError = ''; ctx.notify('Planung gespeichert.'); render(); }
    catch (error) { formError = error.message; render(); }
  };
  function render() {
    if (!alive) return;
    const data = ctx.getData();
    const names = accountNames(data);
    const root = el('section'); root.className = 'planning-screen stack';
    root.append(el('h2', 'Planung und Prognose', 'screen-title'));
    root.append(el('p', 'Fälligkeiten sind Planung. Die Prognose ist eine Schätzung ab dem gebuchten Istbestand.'));
    let result;
    try { result = controller.preview(); }
    catch (error) { root.append(el('p', `Prognosefehler: ${error.message}`)); }

    const toolbar = el('div', undefined, 'planning-toolbar row');
    toolbar.append(el('span', 'Zeitraum: '));
    for (const days of [30, 90]) {
      const control = button(`${days} Tage`, () => { controller.setDays(days); render(); });
      control.setAttribute('aria-pressed', String(controller.days === days)); toolbar.append(control);
    }
    root.append(toolbar);
    if (result) {
      const overview = el('section', undefined, 'panel');
      overview.append(el('h2', `Kontoprognose bis ${result.through}`));
      overview.append(el('p', `Gesamt: ${euro(result.ending.totalCents)} · Tiefststand ${euro(result.lowestTotal.balanceCents)} am ${result.lowestTotal.date}`));
      const list = el('ul');
      for (const account of data.ledger.accounts) {
        const low = result.lowestByAccount[account.id];
        list.append(el('li', `${account.name}: ${euro(result.ending.accounts[account.id])} · Tiefststand ${euro(low.balanceCents)} am ${low.date}`));
      }
      overview.append(list);
      overview.append(buildForecastLineChart(result.rows.map(row => ({ date: row.date, totalCents: row.totalCents })), {
        title: `Grafischer Kontoverlauf (${controller.days} Tage)`,
        formatValue: euro,
      }));
      root.append(overview);
    }

    const existing = data.plans.events.find(e => e.id === editingId);
    const form = el('form', undefined, 'panel'); form.append(el('h2', existing ? 'Planposten bearbeiten' : 'Planposten anlegen'));
    const type = field(form, 'Art', select([['expense', 'Ausgabe'], ['income', 'Einnahme'], ['transfer', 'Transfer']], draft?.type ?? existing?.type ?? 'expense'));
    const date = field(form, 'Fälligkeit', input('date', draft?.date ?? existing?.date ?? ctx.today()));
    const amount = field(form, 'Betrag in Euro', input('text', draft?.amount ?? (existing ? euro(existing.amountCents).replace(' €', '') : '')));
    amount.inputMode = 'decimal';
    const note = field(form, 'Zweck / Notiz', input('text', draft?.note ?? existing?.note ?? ''));
    const accountOptions = [['', 'Konto wählen'], ...data.ledger.accounts.map(a => [a.id, a.name])];
    const account = field(form, 'Konto', select(accountOptions, draft?.accountId ?? existing?.accountId ?? ''));
    const from = field(form, 'Von Konto', select(accountOptions, draft?.fromAccountId ?? existing?.fromAccountId ?? ''));
    const to = field(form, 'Auf Konto', select(accountOptions, draft?.toAccountId ?? existing?.toAccountId ?? ''));
    const category = field(form, 'Kategorie', select([['', 'Kategorie wählen'], ...data.ledger.categories
      .filter(c => c.type === type.value || c.type === 'both').map(c => [c.id, c.name])], draft?.categoryId ?? existing?.categoryId ?? ''));
    const goal = field(form, 'Zielzuordnung (optional)', select([['', 'Kein Ziel'], ...data.goals.map(g => [g.id, g.name])], draft?.goalId ?? existing?.goalId ?? ''));
    const purpose = field(form, 'Zweckkennung (optional)', input('text', draft?.purposeId ?? existing?.purposeId ?? ''));
    const rule = field(form, 'Verschobener Regeltermin (optional)', select([['', 'Keine Regel'], ...data.ledger.recurring
      .filter(r => r.type === type.value).map(r => [r.id, `${r.id} · ${r.interval}`])], draft?.recurringId ?? existing?.recurringId ?? ''));
    const occurrence = field(form, 'Ursprünglicher Regeltermin', input('date', draft?.occurrenceDate ?? existing?.occurrenceDate ?? ''));
    const formControls = { type, date, amount, note, accountId: account, fromAccountId: from,
      toAccountId: to, categoryId: category, goalId: goal, purposeId: purpose,
      recurringId: rule, occurrenceDate: occurrence };
    const rememberDraft = () => { draft = Object.fromEntries(Object.entries(formControls).map(([key, control]) => [key, control.value])); };
    for (const control of Object.values(formControls)) {
      control.addEventListener('input', rememberDraft);
      control.addEventListener('change', rememberDraft);
    }
    function updateType() {
      const transfer = type.value === 'transfer';
      account.parentNode.hidden = transfer; category.parentNode.hidden = transfer;
      from.parentNode.hidden = !transfer; to.parentNode.hidden = !transfer;
      rule.parentNode.hidden = transfer; occurrence.parentNode.hidden = transfer;
      const prior = category.value;
      category.replaceChildren(...[['', 'Kategorie wählen'], ...data.ledger.categories.filter(c => c.type === type.value || c.type === 'both').map(c => [c.id, c.name])]
        .map(([value, label]) => { const opt = el('option', label); opt.value = value; return opt; }));
      category.value = prior;
      const priorRule = rule.value;
      rule.replaceChildren(...[['', 'Keine Regel'], ...data.ledger.recurring.filter(r => r.type === type.value)
        .map(r => [r.id, `${r.id} · ${r.interval}`])].map(([value, label]) => { const opt = el('option', label); opt.value = value; return opt; }));
      rule.value = priorRule;
    }
    type.addEventListener('change', () => { updateType(); rememberDraft(); }); updateType();
    if (formError) form.append(el('p', formError, 'form-error'));
    const save = el('button', existing ? 'Änderungen speichern' : 'Planposten speichern'); save.type = 'submit'; form.append(save);
    if (existing) form.append(button('Abbrechen', () => { editingId = null; draft = null; formError = ''; render(); }));
    form.addEventListener('submit', event => { event.preventDefault(); run(async () => {
      rememberDraft();
      await controller.saveEvent(draft, editingId);
      editingId = null; draft = null;
    }); });
    root.append(form);

    const plans = el('section', undefined, 'panel'); plans.append(el('h2', 'Planposten und Ist-Abgleich'));
    if (!data.plans.events.length) plans.append(el('p', 'Noch keine Planposten.'));
    const planList = el('ul');
    for (const event of [...data.plans.events].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))) {
      const item = el('li');
      item.append(el('strong', `${event.date} · ${eventText(event, names)}`));
      const actionName = `${event.date} · ${eventText(event, names)}`;
      const edit = button('Bearbeiten', () => { editingId = event.id; draft = null; formError = ''; render(); });
      edit.setAttribute('aria-label', `Planposten bearbeiten: ${actionName}`); item.append(edit);
      const remove = button('Entfernen', () => run(() => controller.deleteEvent(event.id)));
      remove.setAttribute('aria-label', `Planposten entfernen: ${actionName}`); item.append(remove);
      const link = data.plans.links.find(l => l.eventId === event.id);
      if (link) {
        const booked = [...data.ledger.transactions, ...data.ledger.transfers].find(row => row.id === targetId(link));
        const matched = link.amountCents ?? booked?.amountCents ?? 0;
        item.append(el('span', ` Ist-Abgleich: ${targetId(link)} · zugeordnet ${euro(matched)} · offen ${euro(Math.max(0, event.amountCents - matched))}`));
        const issue = linkIssue(data, event, link); if (issue) item.append(el('strong', issue, 'form-error'));
        const unlink = button('Abgleich entfernen', () => run(() => controller.unlinkActual(event.id)));
        unlink.setAttribute('aria-label', `Ist-Abgleich entfernen: ${actionName}`); item.append(unlink);
      } else {
        const used = new Set(data.plans.links.map(targetId));
        const options = [['', 'Gebuchte Buchung / Transfer wählen'], ...actuals(data, event).filter(a => !used.has(a.id))
          .map(a => [a.id, `${a.date} · ${euro(a.amountCents)} · ${a.id}`])];
        const saved = linkDrafts.get(event.id) ?? { actualId: '', amount: '' };
        const choice = select(options, saved.actualId);
        choice.setAttribute('aria-label', `Ist-Buchung für ${event.date} ${event.note ?? ''}`);
        const partial = field(item, 'Teilbetrag in Euro', input('text', saved.amount));
        partial.inputMode = 'decimal';
        partial.setAttribute('aria-label', `Teilbetrag in Euro für ${actionName}`);
        const rememberLink = () => linkDrafts.set(event.id, { actualId: choice.value, amount: partial.value });
        for (const control of [choice, partial]) {
          control.addEventListener('input', rememberLink);
          control.addEventListener('change', rememberLink);
        }
        const linkButton = button('Mit Ist abgleichen', () => run(async () => {
          rememberLink();
          await controller.linkActual(event.id, choice.value, partial.value);
          linkDrafts.delete(event.id);
        }));
        linkButton.setAttribute('aria-label', `Mit Ist abgleichen: ${actionName}`);
        const cancel = button('Abgleich abbrechen', () => { linkDrafts.delete(event.id); formError = ''; render(); });
        cancel.setAttribute('aria-label', `Ist-Abgleich abbrechen: ${actionName}`);
        item.append(choice, linkButton, cancel);
      }
      planList.append(item);
    }
    plans.append(planList); root.append(plans);

    if (result) {
      const calendar = el('section', undefined, 'panel'); calendar.append(el('h2', `Fälligkeitskalender · ${controller.days} Tage`));
      const due = result.openEvents;
      if (!due.length) calendar.append(el('p', 'Keine Fälligkeiten in diesem Zeitraum.'));
      let currentDay = '';
      let dayList;
      for (const event of due) {
        if (event.date !== currentDay) {
          currentDay = event.date; calendar.append(el('h3', currentDay)); dayList = el('ul'); calendar.append(dayList);
        }
        const label = `${eventText(event, names)} · offen ${euro(event.openCents)}` + (event.bookedCents ? ` · gebucht ${euro(event.bookedCents)}` : '');
        dayList.append(el('li', label));
      }
      root.append(calendar);

      const scenarioSection = el('section', undefined, 'panel'); scenarioSection.append(el('h2', 'Was wäre wenn?'));
      scenarioSection.append(el('p', 'Betrag und Termin nur für diese Vorschau ändern. Der Basisplan bleibt gespeichert wie zuvor.'));
      const options = [['', 'Fälligkeit wählen'], ...controller.base().openEvents.map(e => [e.id, `${e.date} · ${eventText(e, names)}`])];
      const choice = field(scenarioSection, 'Plan- oder Regeltermin', select(options, scenarioId));
      const scenarioAmountInput = field(scenarioSection, 'Probebetrag in Euro', input('text', scenarioAmount));
      const scenarioDateInput = field(scenarioSection, 'Probetermin', input('date', scenarioDate));
      for (const [control, remember] of [[choice, () => { scenarioId = choice.value; }],
        [scenarioAmountInput, () => { scenarioAmount = scenarioAmountInput.value; }],
        [scenarioDateInput, () => { scenarioDate = scenarioDateInput.value; }]]) {
        control.addEventListener('input', remember);
        control.addEventListener('change', remember);
      }
      if (scenarioError) scenarioSection.append(el('p', scenarioError, 'form-error'));
      scenarioSection.append(button('Szenario berechnen', () => {
        scenarioId = choice.value; scenarioAmount = scenarioAmountInput.value; scenarioDate = scenarioDateInput.value;
        try { controller.setScenario(scenarioId, scenarioAmount, scenarioDate); scenarioError = ''; render(); }
        catch (error) { scenarioError = error.message; render(); }
      }));
      scenarioSection.append(button('Probe zurücksetzen', () => { controller.clearScenario(); scenarioId = ''; scenarioAmount = ''; scenarioDate = ''; scenarioError = ''; render(); }));
      if (controller.scenario) scenarioSection.append(el('p', `Nur Vorschau: Gesamt am ${result.through} ${euro(result.ending.totalCents)} · Basis ${euro(controller.base().ending.totalCents)}. Tiefststand ${euro(result.lowestTotal.balanceCents)} am ${result.lowestTotal.date}.`));
      root.append(scenarioSection);

      const aids = computePlanningAids(data, { asOfDate: ctx.today(), month: ctx.today().slice(0, 7), horizonDays: controller.days });
      const aidPanel = el('section', undefined, 'panel stack');
      aidPanel.append(el('h2', 'Planungshilfe: Wiederkehrende Fixkosten und Puffer-Check'));
      aidPanel.append(el('p', `Monatliche Fixkosten aus aktiven Regeln: Ausgaben ${euro(aids.recurringCommitments.monthlyRecurringExpenseCents)} · Einnahmen ${euro(aids.recurringCommitments.monthlyRecurringIncomeCents)} · Ziel-Rücklagen (Plan) ${euro(aids.goalBurden.monthlyFrameworkBurdenCents)}.`));
      if (aids.liquidityCheck.deficitAccounts.length) {
        const warn = el('p', `Warnung: Unterdeckung im ${controller.days}-Tage-Horizont bei ${aids.liquidityCheck.deficitAccounts.map(a => `${a.name} (${euro(a.lowest.balanceCents)} am ${a.lowest.date})`).join(', ')}.`, 'form-error');
        warn.setAttribute('role', 'alert');
        aidPanel.append(warn);
      } else {
        aidPanel.append(el('p', `Alle Konten bleiben im ${controller.days}-Tage-Zeitraum im Plus (Tiefststand gesamt ${euro(result.lowestTotal.balanceCents)} am ${result.lowestTotal.date}).`));
      }
      root.append(aidPanel);
    }
    container.replaceChildren(root);
  }
  const unsubscribe = ctx.subscribe(() => render());
  render();
  return () => { alive = false; unsubscribe?.(); container.replaceChildren(); };
}
