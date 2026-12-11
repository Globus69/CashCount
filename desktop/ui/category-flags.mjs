import { addEntryCategory } from '../core/entries.mjs';

const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
const button = (text, action, cls) => { const node = el('button', text, cls); node.type = 'button'; node.addEventListener('click', action); return node; };
const field = (parent, text, control) => { const label = el('label'); label.append(el('span', text), control); parent.append(label); return control; };
const uuid = () => globalThis.crypto?.randomUUID?.() ?? `category-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * Kategorieauswahl als Checkbox-Liste.
 *
 * Eine Buchung kann mehrere Flags aus der Kategorieliste bekommen, etwa ein
 * Einkauf im Laden, der Lebensmittel und Urlaub betrifft. Die erste Auswahl
 * ist die Hauptkategorie, die weiteren sind Flags. Eine neue Kategorie laesst
 * sich direkt in der Liste anlegen.
 */
export function categoryFlags({ parent, ctx, categories, selected, type, onChange, busy = false }) {
  let creating = false;
  let draft = '';
  let error = '';
  const wrap = el('div', undefined, 'category-flags');
  parent.append(wrap);
  const chosen = () => [...new Set((selected ?? []).filter(Boolean))];

  async function create() {
    try {
      const id = uuid();
      const current = ctx.getData();
      const next = addEntryCategory(current, { id, name: draft, type });
      await ctx.updateData(next);
      creating = false;
      draft = '';
      error = '';
      onChange([...chosen(), id]);
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify?.(error, 'error');
      render();
    }
  }

  function render() {
    wrap.replaceChildren();
    if (error) { const node = el('p', error, 'error'); node.setAttribute('role', 'alert'); wrap.append(node); }
    const selectedIds = chosen();
    const box = el('div', undefined, 'category-flag-list');
    for (const row of categories) {
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = selectedIds.includes(row.id);
      check.disabled = busy;
      check.addEventListener('change', () => {
        const next = check.checked
          ? [...selectedIds, row.id]
          : selectedIds.filter(id => id !== row.id);
        onChange(next);
      });
      const label = el('label');
      label.append(check, el('span', row.name));
      if (selectedIds[0] === row.id) label.append(el('span', 'Hauptkategorie', 'muted'));
      box.append(label);
    }
    wrap.append(box);
    if (creating) {
      const input = el('input');
      input.type = 'text';
      input.value = draft;
      input.maxLength = 120;
      input.disabled = busy;
      input.addEventListener('input', () => { draft = input.value; });
      field(wrap, 'Name der neuen Kategorie', input);
      const row = el('div', undefined, 'row');
      const createButton = button('Kategorie anlegen', () => create(), 'primary');
      createButton.disabled = busy;
      const cancel = button('Abbrechen', () => { creating = false; draft = ''; render(); });
      cancel.disabled = busy;
      row.append(createButton, cancel);
      wrap.append(row);
      return;
    }
    const add = button('+ Neue Kategorie anlegen', () => { creating = true; draft = ''; render(); });
    add.disabled = busy;
    wrap.append(add);
  }

  render();
  return { element: wrap, destroy() { wrap.remove?.(); } };
}
