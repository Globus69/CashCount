import {
  buildContractDraft, CONTRACT_KINDS, INTERVAL_LABELS, KIND_LABELS,
} from '../core/recurring-detection.mjs';
import {
  bookingsOf, contractMonthlyCents, contractOverview, contractYearlyCents, nextOccurrence,
} from '../core/contract-analysis.mjs';
import { entryCategories } from '../core/entries.mjs';

// Der Bereich "Vertraege" (Auftrag P6/P7):
// - die vorhandenen Vertraege nach Art gruppiert, mit Eigenschaften, den
//   zugeordneten Buchungen und dem Betragsverlauf,
// - die Auswertung (Fixkosten, Versicherungen, Preisaenderungen, ausgebliebene
//   Zahlungen),
// - die Vorschlaege aus der Erkennung wiederkehrender Zahlungen.
//
// Wichtig: Ein Vorschlag wird **nie** automatisch angelegt. Erst die
// ausdrueckliche Bestaetigung mit Kategorie erzeugt einen Vertrag.

const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
const button = (text, action, cls) => { const node = el('button', text, cls); node.type = 'button'; node.addEventListener('click', action); return node; };
const field = (parent, text, control) => { const label = el('label'); label.append(el('span', text), control); parent.append(label); return control; };
const select = (options, value) => { const control = el('select'); for (const [id, text] of options) { const opt = el('option', text); opt.value = id; control.append(opt); } control.value = value; return control; };
const uuid = () => globalThis.crypto?.randomUUID?.() ?? `vertrag-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const money = cents => (Number(cents ?? 0) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';

const STATUS_LABELS = [['active', 'Aktiv'], ['paused', 'Pausiert'], ['ended', 'Beendet']];

const contractName = contract => contract.provider ?? contract.subtype ?? contract.note ?? 'Vertrag';

const kindLabel = contract => (contract.kind && KIND_LABELS[contract.kind]) || 'Ohne Art';

const intervalLabel = contract => INTERVAL_LABELS[contract.interval] ?? contract.interval;

export function mount(container, ctx) {
  let alive = true;
  let busy = false;
  let error = '';
  // Der Entwurf je Vorschlag: Kategorie, Art und Anbieter kommen vom Nutzer.
  const forms = new Map();

  function formOf(key) {
    if (!forms.has(key)) forms.set(key, { categoryId: '', kind: '', provider: '' });
    return forms.get(key);
  }

  function setForm(key, patch) {
    forms.set(key, { ...formOf(key), ...patch });
  }

  async function save(next, message) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await ctx.updateData(next, { reason: 'import', createBackup: true, allowReplace: true });
      ctx.notify(message, 'success');
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
    } finally {
      busy = false;
      if (alive) render();
    }
  }

  async function createContract(pattern) {
    const form = formOf(pattern.key);
    if (!form.categoryId) {
      error = 'Bitte eine Kategorie wählen.';
      ctx.notify(error, 'error');
      if (alive) render();
      return;
    }
    const accountId = pattern.entries.find(entry => entry.accountId)?.accountId
      ?? ctx.getData().ledger.accounts[0]?.id;
    if (!accountId) {
      error = 'Für den Vertrag braucht es ein Konto.';
      ctx.notify(error, 'error');
      if (alive) render();
      return;
    }
    const data = ctx.getData();
    const draft = buildContractDraft(pattern, {
      id: uuid(),
      categoryId: form.categoryId,
      accountId,
    });
    if (form.kind) draft.kind = form.kind;
    if (form.provider) draft.provider = form.provider;
    if (pattern.subtype) draft.subtype = pattern.subtype;
    const next = data;
    next.ledger.recurring = [...next.ledger.recurring, draft];
    await save(next, 'Vertrag angelegt.');
  }

  async function setStatus(contract, status) {
    const data = ctx.getData();
    const next = data;
    next.ledger.recurring = next.ledger.recurring.map(row => (row.id === contract.id ? { ...row, status } : row));
    await save(next, 'Vertrag aktualisiert.');
  }

  function renderCosts(costs) {
    const section = el('section', undefined, 'panel stack');
    section.append(el('h3', 'Fixkosten'));
    if (!costs.contracts) {
      section.append(el('p', 'Es ist noch kein Vertrag erfasst. Die Vorschlaege weiter unten zeigen wiederkehrende Zahlungen aus dem Bestand.', 'muted'));
      return section;
    }
    const list = el('dl', 'summary-list');
    const add = (label, value) => { list.append(el('dt', label), el('dd', value)); };
    add('Gesamt je Monat', money(costs.monthlyCents));
    add('Gesamt je Jahr', money(costs.yearlyCents));
    if (costs.incomeMonthlyCents) add('Einnahmen je Monat', money(costs.incomeMonthlyCents));
    section.append(list);
    const table = el('table');
    const head = el('tr');
    for (const label of ['Art', 'Vertraege', 'Je Monat', 'Je Jahr']) head.append(el('th', label));
    table.append(head);
    for (const entry of costs.byKind) {
      const line = el('tr');
      line.append(el('td', entry.label), el('td', String(entry.contracts)), el('td', money(entry.monthlyCents)), el('td', money(entry.yearlyCents)));
      table.append(line);
    }
    section.append(table);
    return section;
  }

  function renderInsurance(rows) {
    const section = el('section', undefined, 'panel stack');
    section.append(el('h3', 'Versicherungen'));
    if (!rows.length) {
      section.append(el('p', 'Kein Vertrag ist als Versicherung erfasst.', 'muted'));
      return section;
    }
    const table = el('table');
    const head = el('tr');
    for (const label of ['Anbieter', 'Art', 'Jahresbeitrag', 'Naechste Faelligkeit', 'Kuendigungsfrist']) head.append(el('th', label));
    table.append(head);
    for (const row of rows) {
      const line = el('tr');
      line.append(
        el('td', row.provider ?? '-'),
        el('td', row.subtype ?? '-'),
        el('td', money(row.yearlyCents)),
        el('td', row.nextDue ?? '-'),
        el('td', row.noticeDeadline ?? '-'),
      );
      table.append(line);
    }
    section.append(table);
    return section;
  }

  function renderContracts(contracts, transactions, asOf) {
    const section = el('section', undefined, 'panel stack');
    section.append(el('h3', 'Vertraege'));
    if (!contracts.length) {
      section.append(el('p', 'Noch keine Vertraege erfasst.', 'muted'));
      return section;
    }
    const groups = new Map();
    for (const contract of contracts) {
      const kind = contract.kind ?? 'other';
      if (!groups.has(kind)) groups.set(kind, []);
      groups.get(kind).push(contract);
    }
    for (const [kind, rows] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      section.append(el('h4', KIND_LABELS[kind] ?? kind));
      for (const contract of rows) {
        const bookings = bookingsOf(contract, transactions);
        const details = el('details', undefined, 'panel');
        const summary = el('summary');
        summary.append(el('span', contractName(contract), 'row-title'));
        summary.append(el('span', money(contract.amountCents) + ' ' + intervalLabel(contract) + ' · ' + bookings.length + ' Buchungen', 'muted'));
        details.append(summary);
        const list = el('dl', 'summary-list');
        list.append(el('dt', 'Art'), el('dd', kindLabel(contract)));
        if (contract.subtype) list.append(el('dt', 'Unterart'), el('dd', contract.subtype));
        list.append(el('dt', 'Intervall'), el('dd', intervalLabel(contract)));
        list.append(el('dt', 'Je Monat'), el('dd', money(contractMonthlyCents(contract))));
        list.append(el('dt', 'Je Jahr'), el('dd', money(contractYearlyCents(contract))));
        list.append(el('dt', 'Naechste Faelligkeit'), el('dd', nextOccurrence(contract, asOf) ?? '-'));
        list.append(el('dt', 'Erster Termin'), el('dd', contract.startDate ?? '-'));
        details.append(list);
        const status = select(STATUS_LABELS, contract.status ?? 'active');
        status.disabled = busy;
        status.addEventListener('change', () => { setStatus(contract, status.value); });
        field(details, 'Status', status);
        if (bookings.length) {
          const bookingList = el('table');
          const head = el('tr');
          for (const label of ['Datum', 'Betrag', 'Beschreibung']) head.append(el('th', label));
          bookingList.append(head);
          for (const booking of bookings) {
            const line = el('tr');
            line.append(el('td', booking.date), el('td', money(booking.amountCents)), el('td', booking.note ?? booking.import?.rawDescription ?? '-'));
            bookingList.append(line);
          }
          details.append(el('h5', 'Zugeordnete Buchungen'), bookingList);
        }
        const history = contract.amountHistory ?? [];
        if (history.length) {
          const changeList = el('table');
          const head = el('tr');
          for (const label of ['Datum', 'Vorher', 'Nachher']) head.append(el('th', label));
          changeList.append(head);
          for (const entry of history) {
            const line = el('tr');
            line.append(el('td', entry.date), el('td', money(entry.fromCents)), el('td', money(entry.toCents)));
            changeList.append(line);
          }
          details.append(el('h5', 'Betragsverlauf'), changeList);
        }
        section.append(details);
      }
    }
    return section;
  }

  function renderSuggestions(data, suggestions) {
    const section = el('section', undefined, 'panel stack');
    section.append(el('h3', 'Vorschlaege aus dem Bestand'));
    section.append(el('p', 'Wiederkehrende Zahlungen, die noch keinen Vertrag haben. Ein Vertrag entsteht erst nach dieser ausdruecklichen Bestaetigung.', 'muted'));
    if (!suggestions.length) {
      section.append(el('p', 'Derzeit gibt es keinen Vorschlag.', 'muted'));
      return section;
    }
    for (const pattern of suggestions) {
      const form = formOf(pattern.key);
      const box = el('div', undefined, 'panel stack');
      box.append(el('h4', pattern.label || pattern.key));
      box.append(el('p', pattern.reason, 'muted'));
      box.append(el('p', 'Konfidenz: ' + pattern.confidenceLabel + ' (' + Math.round(pattern.confidence * 100) + ' %)', 'muted'));
      const kindSelect = select(
        [['', 'Art nicht festlegen'], ...CONTRACT_KINDS.map(kind => [kind, KIND_LABELS[kind]])],
        form.kind || pattern.kind || '',
      );
      kindSelect.disabled = busy;
      kindSelect.addEventListener('change', () => { setForm(pattern.key, { kind: kindSelect.value }); });
      field(box, 'Art', kindSelect);
      const providerInput = document.createElement('input');
      providerInput.type = 'text';
      providerInput.value = form.provider || pattern.provider || '';
      providerInput.disabled = busy;
      providerInput.addEventListener('input', () => { setForm(pattern.key, { provider: providerInput.value }); });
      field(box, 'Anbieter', providerInput);
      const categories = entryCategories(data, pattern.direction === 'income' ? 'income' : 'expense');
      const categorySelect = select(
        [['', 'Bitte Kategorie wählen'], ...categories.map(row => [row.id, row.name])],
        form.categoryId,
      );
      categorySelect.disabled = busy;
      categorySelect.addEventListener('change', () => { setForm(pattern.key, { categoryId: categorySelect.value }); });
      field(box, 'Kategorie', categorySelect);
      const create = button('Vertrag anlegen', () => { createContract(pattern); }, 'primary');
      create.disabled = busy;
      box.append(create);
      section.append(box);
    }
    return section;
  }

  function renderChanges(changes) {
    const section = el('section', undefined, 'panel stack');
    section.append(el('h3', 'Preisaenderungen'));
    if (!changes.length) {
      section.append(el('p', 'Keine Preisaenderung im Betragsverlauf der Vertraege.', 'muted'));
      return section;
    }
    const table = el('table');
    const head = el('tr');
    for (const label of ['Datum', 'Anbieter', 'Vorher', 'Nachher', 'Differenz']) head.append(el('th', label));
    table.append(head);
    for (const change of changes) {
      const line = el('tr');
      line.append(
        el('td', change.date),
        el('td', change.provider ?? '-'),
        el('td', money(change.fromCents)),
        el('td', money(change.toCents)),
        el('td', (change.deltaCents > 0 ? '+' : '') + money(change.deltaCents) + (change.percent === null ? '' : ' (' + change.percent + ' %)')),
      );
      table.append(line);
    }
    section.append(table);
    return section;
  }

  function renderPayments(payments) {
    const section = el('section', undefined, 'panel stack');
    section.append(el('h3', 'Ausgebliebene Zahlungen'));
    const rows = [...payments.overdue.map(entry => ({ ...entry, state: 'ueberfaellig' })), ...payments.upcoming.map(entry => ({ ...entry, state: 'bevorstehend' }))];
    if (!rows.length) {
      section.append(el('p', 'Zu jedem erwarteten Termin gehoert eine Buchung.', 'muted'));
      return section;
    }
    const table = el('table');
    const head = el('tr');
    for (const label of ['Termin', 'Zustand', 'Anbieter', 'Betrag']) head.append(el('th', label));
    table.append(head);
    for (const entry of rows) {
      const line = el('tr');
      line.append(
        el('td', entry.date),
        el('td', entry.state === 'ueberfaellig' ? 'Überfällig' : 'Bevorstehend'),
        el('td', entry.provider ?? '-'),
        el('td', money(entry.amountCents)),
      );
      table.append(line);
    }
    section.append(table);
    return section;
  }

  function render() {
    if (!alive) return;
    const data = ctx.getData();
    const asOf = ctx.today();
    const overview = contractOverview(data, { asOf });
    const root = el('section', undefined, 'stack');
    root.append(el('h2', 'Vertraege und wiederkehrende Zahlungen', 'screen-title'));
    root.append(el('p', 'Wiederkehrende Zahlungen aus dem Bestand, gruppiert nach Art. Ein Vertrag wird nie automatisch angelegt.', 'muted'));
    if (error) {
      const node = el('p', error, 'error');
      node.setAttribute('role', 'alert');
      root.append(node);
    }
    root.append(renderCosts(overview.costs));
    root.append(renderInsurance(overview.insurance));
    root.append(renderContracts(overview.contracts, data.ledger.transactions, asOf));
    root.append(renderSuggestions(data, overview.suggestions));
    root.append(renderChanges(overview.changes));
    root.append(renderPayments(overview.payments));
    container.replaceChildren(root);
  }

  const unsubscribe = ctx.subscribe(render);
  render();
  return () => { alive = false; unsubscribe?.(); container.replaceChildren(); };
}
