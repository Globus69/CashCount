import { addEntryCategory, renameEntryCategory } from '../core/entries.mjs';

const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
const button = (text, action, cls) => { const node = el('button', text, cls); node.type = 'button'; node.addEventListener('click', action); return node; };
const field = (parent, text, control) => { const label = el('label'); label.append(el('span', text), control); parent.append(label); return control; };
const uuid = () => globalThis.crypto?.randomUUID?.() ?? `category-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Auswahlwert, mit dem die Auswahl in das Anlegen wechselt. */
export const NEW_CATEGORY = '__category_new__';

/**
 * Kategorieauswahl mit Anlegen und Umbenennen an Ort und Stelle.
 *
 * Die Auswahl zeigt die Kategorien der Buchungsart. "Neue Kategorie" legt eine
 * Kategorie direkt an und waehlt sie aus. "Umbenennen" aendert nur den Namen:
 * die ID bleibt erhalten, damit Buchungen, Importregeln und Kategorielimits ihre
 * Verweise behalten. Gespeichert wird ueber den Kontext der Shell; der
 * Bildschirm zeichnet danach neu.
 */
export function categoryPicker({ parent, ctx, categories, value, type, onChange, busy = false, label = 'Kategorie' }) {
  let mode = 'select';
  let draft = '';
  let editingId = null;
  let error = '';
  const wrap = el('div', undefined, 'category-picker');
  parent.append(wrap);
  const selected = () => categories.find(row => row.id === value) ?? null;

  async function save(work, id) {
    try {
      const current = ctx.getData();
      await ctx.updateData(work(current));
      mode = 'select';
      draft = '';
      error = '';
      onChange(id);
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify?.(error, 'error');
      renderPicker();
    }
  }

  function renderPicker() {
    wrap.replaceChildren();
    if (error) { const node = el('p', error, 'error'); node.setAttribute('role', 'alert'); wrap.append(node); }
    if (mode === 'create') {
      const input = el('input');
      input.type = 'text';
      input.value = draft;
      input.maxLength = 120;
      input.disabled = busy;
      input.addEventListener('input', () => { draft = input.value; });
      field(wrap, 'Name der neuen Kategorie', input);
      const row = el('div', undefined, 'row');
      const create = button('Kategorie anlegen', () => {
        const id = uuid();
        save(current => addEntryCategory(current, { id, name: draft, type }), id);
      }, 'primary');
      create.disabled = busy;
      const cancel = button('Abbrechen', () => { mode = 'select'; draft = ''; error = ''; renderPicker(); });
      cancel.disabled = busy;
      row.append(create, cancel);
      wrap.append(row);
      return;
    }
    if (mode === 'rename') {
      const input = el('input');
      input.type = 'text';
      input.value = draft;
      input.maxLength = 120;
      input.disabled = busy;
      input.addEventListener('input', () => { draft = input.value; });
      field(wrap, 'Neuer Name der Kategorie', input);
      const row = el('div', undefined, 'row');
      const confirm = button('Name speichern', () => {
        save(current => renameEntryCategory(current, { id: editingId, name: draft }), editingId);
      }, 'primary');
      confirm.disabled = busy;
      const cancel = button('Abbrechen', () => { mode = 'select'; draft = ''; error = ''; renderPicker(); });
      cancel.disabled = busy;
      row.append(confirm, cancel);
      wrap.append(row);
      return;
    }
    const control = el('select');
    control.disabled = busy;
    const blank = el('option', 'Bitte Kategorie wählen');
    blank.value = '';
    control.append(blank);
    for (const row of categories) { const option = el('option', row.name); option.value = row.id; control.append(option); }
    const createOption = el('option', '+ Neue Kategorie anlegen');
    createOption.value = NEW_CATEGORY;
    control.append(createOption);
    control.value = value ?? '';
    control.addEventListener('change', () => {
      if (control.value === NEW_CATEGORY) { mode = 'create'; draft = ''; error = ''; renderPicker(); return; }
      onChange(control.value);
    });
    const actions = el('div', undefined, 'row');
    const rename = button('Umbenennen', () => {
      const current = selected();
      if (!current) return;
      editingId = current.id;
      draft = current.name;
      mode = 'rename';
      error = '';
      renderPicker();
    });
    rename.disabled = busy || !selected();
    actions.append(rename);
    field(wrap, label, control);
    wrap.append(actions);
  }

  renderPicker();
  return { element: wrap, destroy() { wrap.remove?.(); } };
}
