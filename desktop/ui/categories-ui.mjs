import { addEntryCategory, renameEntryCategory } from '../core/entries.mjs';
import { normalizeDesktopData } from '../core/model.mjs';
import { COICOP_DIVISIONS, isCoicopCode, coicopName, purposeOf } from '../core/coicop.mjs';

const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
const button = (text, action, cls) => { const node = el('button', text, cls); node.type = 'button'; node.addEventListener('click', action); return node; };
const field = (parent, text, control) => { const label = el('label'); label.append(el('span', text), control); parent.append(label); return control; };
const uuid = () => globalThis.crypto?.randomUUID?.() ?? `category-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const TYPE_LABELS = { expense: 'Ausgabe', income: 'Einnahme', both: 'beides' };

/**
 * Kategorien des Bestands mit Anlegen und Umbenennen an Ort und Stelle.
 *
 * Das Umbenennen aendert nur den Namen: die ID bleibt, damit Buchungen,
 * Importregeln und Kategorielimits ihre Verweise behalten. Geschrieben wird
 * ueber den Kontext der Shell, nie direkt in den Datenbestand.
 */
export function mount(container, ctx) {
  let alive = true;
  let busy = false;
  let error = '';
  let draft = { name: '', type: 'expense' };
  let editingId = null;
  let editName = '';

  const countOf = (data, categoryId) => data.ledger.transactions.filter(row => row.categoryId === categoryId).length;

  async function createCategory() {
    if (busy) return;
    error = '';
    try {
      const id = uuid();
      const current = ctx.getData();
      const next = addEntryCategory(current, { id, name: draft.name, type: draft.type });
      busy = true;
      render();
      await ctx.updateData(next);
      draft = { name: '', type: draft.type };
      ctx.notify('Kategorie angelegt.', 'success');
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
    } finally {
      busy = false;
      if (alive) render();
    }
  }

  async function renameCategory(id) {
    if (busy) return;
    error = '';
    try {
      const current = ctx.getData();
      const next = renameEntryCategory(current, { id, name: editName });
      busy = true;
      render();
      await ctx.updateData(next);
      editingId = null;
      editName = '';
      ctx.notify('Kategorie umbenannt.', 'success');
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
    } finally {
      busy = false;
      if (alive) render();
    }
  }

  // Zweck (COICOP) setzen oder mit "" entfernen; alles andere an der Kategorie bleibt.
  async function setPurpose(id, code) {
    if (busy) return;
    error = '';
    try {
      const next = normalizeDesktopData(ctx.getData());
      const category = next.ledger.categories.find(row => row.id === id);
      if (!category) throw new Error('Diese Kategorie existiert nicht.');
      if (code) {
        if (!isCoicopCode(code)) throw new Error('Unbekannter Zweck.');
        category.coicop = code;
      } else delete category.coicop;
      busy = true;
      render();
      await ctx.updateData(normalizeDesktopData(next));
      ctx.notify('Zweck gespeichert.', 'success');
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
    } finally {
      busy = false;
      if (alive) render();
    }
  }

  function render() {
    if (!alive) return;
    const data = ctx.getData();
    const root = el('section', undefined, 'stack');
    root.append(el('h2', 'Kategorien', 'screen-title'));
    root.append(el('p', 'Kategorien anlegen und umbenennen, ohne den Bildschirm zu verlassen. Beim Umbenennen bleibt die Kennung erhalten: Buchungen, Importregeln und Kategorielimits bleiben zugeordnet.', 'muted'));
    if (error) { const node = el('p', error, 'error'); node.setAttribute('role', 'alert'); root.append(node); }

    const create = el('section', undefined, 'panel stack');
    create.append(el('h3', 'Neue Kategorie'));
    const grid = el('div', undefined, 'filter-grid');
    const name = el('input');
    name.type = 'text';
    name.value = draft.name;
    name.maxLength = 120;
    name.disabled = busy;
    name.addEventListener('input', () => { draft.name = name.value; });
    field(grid, 'Name der Kategorie', name);
    const type = el('select');
    type.disabled = busy;
    for (const [value, label] of [['expense', 'Ausgabe'], ['income', 'Einnahme']]) { const option = el('option', label); option.value = value; type.append(option); }
    type.value = draft.type;
    type.addEventListener('change', () => { draft.type = type.value; });
    field(grid, 'Buchungsart', type);
    create.append(grid);
    const add = button(busy ? 'Legt an …' : 'Kategorie anlegen', () => createCategory(), 'primary');
    add.disabled = busy;
    create.append(add);
    root.append(create);

    const list = el('section', undefined, 'panel stack');
    list.append(el('h3', 'Kategorien im Bestand'));
    const categories = [...data.ledger.categories]
      .sort((a, b) => a.name.localeCompare(b.name, 'de') || a.type.localeCompare(b.type));
    if (!categories.length) list.append(el('p', 'Noch keine Kategorien vorhanden.', 'muted'));
    const table = el('table');
    const head = el('tr');
    for (const label of ['Kategorie', 'Art', 'Buchungen', 'Zweck', 'Aktion']) head.append(el('th', label));
    table.append(head);
    for (const category of categories) {
      const line = el('tr');
      const nameCell = el('td');
      if (editingId === category.id) {
        const input = el('input');
        input.type = 'text';
        input.value = editName;
        input.maxLength = 120;
        input.disabled = busy;
        input.addEventListener('input', () => { editName = input.value; });
        field(nameCell, 'Neuer Name der Kategorie', input);
        const actions = el('div', undefined, 'row');
        const save = button('Name speichern', () => renameCategory(category.id), 'primary');
        save.disabled = busy;
        const cancel = button('Abbrechen', () => { editingId = null; editName = ''; render(); });
        cancel.disabled = busy;
        actions.append(save, cancel);
        nameCell.append(actions);
      } else {
        nameCell.append(el('span', category.name));
        if (category.archived) nameCell.append(el('span', ' archiviert', 'muted'));
      }
      line.append(nameCell);
      line.append(el('td', TYPE_LABELS[category.type] ?? category.type));
      line.append(el('td', String(countOf(data, category.id))));
      const purposeCell = el('td');
      const purpose = el('select');
      purpose.disabled = busy;
      const none = el('option', '— ohne —'); none.value = ''; purpose.append(none);
      for (const division of COICOP_DIVISIONS) { const option = el('option', `${division.code} ${division.name}`); option.value = division.code; purpose.append(option); }
      purpose.value = isCoicopCode(category.coicop) ? category.coicop : '';
      purpose.addEventListener('change', () => setPurpose(category.id, purpose.value));
      field(purposeCell, `Zweck von ${category.name}`, purpose);
      if (!purpose.value) {
        const inherited = purposeOf(category.id, data.ledger.categories);
        if (inherited) purposeCell.append(el('span', `erbt: ${coicopName(inherited)}`, 'muted'));
      }
      line.append(purposeCell);
      const actionCell = el('td');
      const rename = button('Umbenennen', () => { editingId = category.id; editName = category.name; render(); });
      rename.disabled = busy;
      actionCell.append(rename);
      line.append(actionCell);
      table.append(line);
    }
    list.append(table);
    root.append(list);
    container.replaceChildren(root);
  }

  const unsubscribe = ctx.subscribe(render);
  render();
  return () => { alive = false; unsubscribe?.(); container.replaceChildren(); };
}
