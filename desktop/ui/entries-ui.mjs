import { addEntryCategory, entryCategories, euroText, parseEuroCents, recordEntry } from '../core/entries.mjs';
import { accountBalanceAt } from '../core/accounts.mjs';
import { COST_TYPE_LABELS, SCOPE_LABELS, parseAnnotationTags } from '../core/expenses.mjs';

const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
const button = (text, action, cls) => { const node = el('button', text, cls); node.type = 'button'; node.addEventListener('click', action); return node; };
const field = (parent, text, control) => { const label = el('label'); label.append(el('span', text), control); parent.append(label); return control; };
const select = (options, value) => { const control = el('select'); for (const [id, text] of options) { const opt = el('option', text); opt.value = id; control.append(opt); } control.value = value; return control; };
const uuid = () => globalThis.crypto.randomUUID();

export function mount(container, ctx) {
  let alive = true;
  let busy = false;
  let error = '';
  let categoryName = '';
  const data = ctx.getData();
  const firstAccount = data.ledger.accounts.find(row => row.id === data.ledger.settings.defaultAccountId && !row.archived) ?? data.ledger.accounts.find(row => !row.archived);
  let draft = { id: uuid(), type: 'expense', date: ctx.today(), amount: '', accountId: firstAccount?.id ?? '', toAccountId: '', categoryId: '', note: '', costType: '', scope: '', merchant: '', location: '', tags: '' };
  let detailsOpen = false;
  async function save() {
    if (busy) return;
    error = '';
    try {
      const current = ctx.getData();
      const entry = { id: draft.id, type: draft.type, date: draft.date, amountCents: parseEuroCents(draft.amount),
        accountId: draft.accountId, fromAccountId: draft.accountId, toAccountId: draft.toAccountId,
        categoryId: draft.categoryId, note: draft.note, createdAt: new Date().toISOString() };
      const annotation = draft.type === 'transfer' ? null : { costType: draft.costType || null, scope: draft.scope || null,
        merchant: draft.merchant.trim() || null, location: draft.location.trim() || null, tags: parseAnnotationTags(draft.tags) };
      const next = recordEntry(current, entry, annotation);
      busy = true; render();
      await ctx.updateData(Object.assign(current, next));
      draft = { ...draft, id: uuid(), amount: '', note: '', merchant: '', location: '', tags: '', costType: '', scope: '' };
      ctx.notify('Buchung gespeichert.', 'success');
    } catch (cause) { error = cause.message || String(cause); ctx.notify(error, 'error'); }
    finally { busy = false; if (alive) render(); }
  }
  async function createCategory() {
    if (busy) return;
    try {
      const id = uuid(); const current = ctx.getData();
      const next = addEntryCategory(current, { id, name: categoryName, type: draft.type });
      busy = true; render();
      await ctx.updateData(Object.assign(current, next));
      draft.categoryId = id; categoryName = ''; error = '';
      ctx.notify('Kategorie angelegt.', 'success');
    } catch (cause) { error = cause.message || String(cause); ctx.notify(error, 'error'); }
    finally { busy = false; if (alive) render(); }
  }
  function render() {
    if (!alive) return;
    const data = ctx.getData();
    const accounts = data.ledger.accounts.filter(row => !row.archived);
    const root = el('section', undefined, 'stack entry-screen');
    root.append(el('h2', 'Buchung erfassen', 'screen-title'), el('p', 'Ausgaben, Einnahmen und Umbuchungen direkt ins Kassenbuch eintragen.', 'muted'));
    if (error) { const node = el('p', error, 'error'); node.setAttribute('role', 'alert'); root.append(node); }
    if (!accounts.length) {
      const setup = el('section', undefined, 'panel stack');
      setup.append(el('h2', 'Zuerst ein Konto einrichten'), el('p', 'In den Einstellungen ein Konto anlegen und zum Startdatum kalibrieren oder ein vorhandenes Kassenbuch importieren.'));
      setup.append(button('Konten einrichten', () => ctx.navigate?.('settings')));
      if (ctx.importBackup) setup.append(button('Backup importieren', () => ctx.importBackup(), 'primary'));
      setup.append(button('Synchronisierung einrichten', () => ctx.navigate?.('settings')));
      root.append(setup); container.replaceChildren(root); return;
    }
    const form = el('form', undefined, 'panel stack');
    form.setAttribute('aria-label', 'Neue Buchung');
    form.addEventListener('submit', event => { event.preventDefault(); return save(); });
    const grid = el('div', undefined, 'filter-grid');
    const type = field(grid, 'Buchungsart', select([['expense','Ausgabe'],['income','Einnahme'],['transfer','Umbuchung']], draft.type));
    type.disabled = busy;
    type.addEventListener('change', () => { draft.type = type.value; draft.categoryId = ''; error = ''; render(); });
    const input = (parent, label, key, kind = 'text') => {
      const control = el('input'); control.type = kind; control.value = draft[key]; control.disabled = busy;
      control.id = `entry-${key}`;
      control.addEventListener('input', () => { draft[key] = control.value; });
      control.addEventListener('change', () => { draft[key] = control.value; });
      return field(parent, label, control);
    };
    const amount = input(grid, 'Betrag in Euro', 'amount'); amount.inputMode = 'decimal'; amount.placeholder = '0,00'; amount.className = 'entry-amount'; amount.required = true;
    const date = input(grid, 'Buchungsdatum', 'date', 'date'); date.required = true;
    const account = field(grid, draft.type === 'transfer' ? 'Von Konto' : 'Konto', select([['','Bitte Konto wählen'], ...accounts.map(row => [row.id, row.name])], draft.accountId));
    account.disabled = busy; account.addEventListener('change', () => { draft.accountId = account.value; });
    if (draft.type === 'transfer') {
      const target = field(grid, 'Auf Konto', select([['','Bitte Zielkonto wählen'], ...accounts.map(row => [row.id, row.name])], draft.toAccountId));
      target.disabled = busy; target.addEventListener('change', () => { draft.toAccountId = target.value; });
    } else {
      const categories = entryCategories(data, draft.type);
      const category = field(grid, 'Kategorie', select([['','Bitte Kategorie wählen'], ...categories.map(row => [row.id, row.name])], draft.categoryId));
      category.disabled = busy; category.addEventListener('change', () => { draft.categoryId = category.value; });
    }
    form.append(grid);
    const note = input(form, 'Notiz (optional)', 'note'); note.maxLength = 500;
    if (draft.type !== 'transfer') {
      const details = el('details'); details.open = detailsOpen;
      details.addEventListener('toggle', () => { detailsOpen = details.open; });
      details.append(el('summary', 'Geschäft, Ort und weitere Zuordnung (optional)'));
      const more = el('div', undefined, 'filter-grid entry-details');
      for (const [key, label, values] of [['costType','Kostenart',COST_TYPE_LABELS],['scope','Bereich',SCOPE_LABELS]]) {
        const control = field(more, label, select([['','Keine Zuordnung'], ...Object.entries(values)], draft[key]));
        control.disabled = busy; control.addEventListener('change', () => { draft[key] = control.value; });
      }
      input(more, 'Geschäft (optional)', 'merchant').maxLength = 120;
      input(more, 'Ort (optional)', 'location').maxLength = 120;
      input(more, 'Tags (kommagetrennt)', 'tags');
      more.append(el('p', 'Tags mit Komma in Anführungszeichen setzen, z. B. "Obst, Gemüse".', 'muted'));
      details.append(more); form.append(details);
    }
    const actions = el('div', undefined, 'row');
    const submit = el('button', busy ? 'Speichert …' : 'Buchung speichern', 'primary'); submit.type = 'submit'; submit.disabled = busy;
    actions.append(submit); form.append(actions); root.append(form);
    if (draft.type !== 'transfer') {
      const extra = el('details', undefined, 'panel');
      extra.append(el('summary', 'Neue Kategorie anlegen'));
      const control = el('input'); control.value = categoryName; control.maxLength = 120; control.disabled = busy;
      control.addEventListener('input', () => { categoryName = control.value; });
      field(extra, 'Name der neuen Kategorie', control);
      const add = button('Kategorie anlegen', () => createCategory()); add.disabled = busy; extra.append(add); root.append(extra);
    }
    const balances = el('section', undefined, 'panel stack');
    balances.append(el('h2', `Kontostände zum ${ctx.today()}`));
    for (const account of accounts) balances.append(el('p', `${account.name}: ${euroText(accountBalanceAt(data, account.id, ctx.today()))}`));
    balances.append(el('p', 'Startbestände und Beginn der Aufzeichnungen lassen sich in den Einstellungen kalibrieren.', 'muted'));
    root.append(balances);
    const recent = el('section', undefined, 'panel stack'); recent.append(el('h2', 'Zuletzt erfasst'));
    const entries = [...data.ledger.transactions.map(row => ({...row, flow: row.type})), ...data.ledger.transfers.map(row => ({...row, flow: 'transfer'}))]
      .sort((a,b) => Number(Boolean(b.createdAt))-Number(Boolean(a.createdAt)) || (b.createdAt ?? b.date).localeCompare(a.createdAt ?? a.date) || b.date.localeCompare(a.date)).slice(0,8);
    if (!entries.length) recent.append(el('p', 'Noch keine Buchungen vorhanden.', 'muted'));
    for (const row of entries) {
      const account = data.ledger.accounts.find(a => a.id === (row.accountId ?? row.fromAccountId));
      const category = data.ledger.categories.find(c => c.id === row.categoryId);
      const label = row.flow === 'transfer' ? `Umbuchung → ${data.ledger.accounts.find(a => a.id === row.toAccountId)?.name ?? '?'}` : category?.name ?? 'Gelöschte Kategorie';
      recent.append(el('p', `${row.date} · ${row.flow === 'income' ? 'Einnahme' : row.flow === 'expense' ? 'Ausgabe' : 'Umbuchung'} · ${euroText(row.amountCents)} · ${account?.name ?? '?'} · ${label}${row.note ? ` · ${row.note}` : ''}`));
    }
    root.append(recent); container.replaceChildren(root);
  }
  const unsubscribe = ctx.subscribe(render); render();
  return () => { alive = false; unsubscribe?.(); container.replaceChildren(); };
}
