import {
  COST_TYPES,
  COST_TYPE_LABELS,
  SCOPES,
  SCOPE_LABELS,
  collectAnnotationSuggestions,
  enrichTransactions,
  filterTransactions,
  groupTransactions,
  parseAnnotationTags,
  formatAnnotationTags,
  summarizeFilteredTransactions,
  upsertTransactionAnnotation,
} from '../core/expenses.mjs';
import { isCalendarMonth } from '../core/model.mjs';
import { linkPlaceToMerchant, upsertMerchant } from '../core/catalog.mjs';
import { assignTransactionCategory, entryCategories } from '../core/entries.mjs';
import { categoryPicker } from './category-picker.mjs';

const FLOW_OPTIONS = Object.freeze([
  ['expense', 'Ausgaben'],
  ['income', 'Einnahmen'],
  ['all', 'Alle'],
]);

const GROUP_OPTIONS = Object.freeze([
  ['none', 'Keine'],
  ['merchant', 'Geschäft'],
  ['location', 'Ort'],
  ['category', 'Kategorie'],
  ['account', 'Konto'],
  ['costType', 'Kostenart'],
  ['scope', 'Bereich'],
]);

const SORT_OPTIONS = Object.freeze([
  ['date_desc', 'Datum absteigend'],
  ['date_asc', 'Datum aufsteigend'],
  ['amount_desc', 'Betrag absteigend'],
  ['amount_asc', 'Betrag aufsteigend'],
]);

const MAX_SUGGESTION_CHIPS = 12;

const euro = (cents) => {
  const value = BigInt(cents);
  const abs = value < 0n ? -value : value;
  const whole = new Intl.NumberFormat('de-DE').format(abs / 100n);
  return `${value < 0n ? '-' : ''}${whole},${String(abs % 100n).padStart(2, '0')} €`;
};

const labelMonth = (month) => new Intl.DateTimeFormat('de-DE', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
}).format(new Date(`${month}-01T12:00:00Z`));

const shiftMonth = (month, delta) => {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5)) - 1 + delta;
  const total = year * 12 + m;
  if (total < 12) return null;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12) + 1;
  if (nextYear > 9999) return null;
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`;
};

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

const makeButton = (label, action, { className = '', type = 'button', pressed, disabled = false, ariaLabel } = {}) => {
  const node = el('button', label, className);
  node.type = type;
  node.disabled = Boolean(disabled);
  if (pressed !== undefined) node.setAttribute('aria-pressed', String(Boolean(pressed)));
  if (ariaLabel) node.setAttribute('aria-label', ariaLabel);
  if (action) node.addEventListener('click', action);
  return node;
};

const makeSelect = (id, options, selectedValue) => {
  const select = el('select');
  select.id = id;
  for (const [value, label] of options) {
    const opt = el('option', label);
    opt.value = value;
    select.append(opt);
  }
  select.value = selectedValue;
  return select;
};

const makeField = (id, labelText, control, { inline = false } = {}) => {
  const label = el('label', undefined, inline ? 'row' : '');
  label.setAttribute('for', id);
  control.id = id;
  label.append(el('span', labelText), control);
  return label;
};

const parseTagList = (raw) => {
  // An unfinished quote while typing must not interrupt input or suggestion chips.
  try { return parseAnnotationTags(raw); } catch { return []; }
};

const toggleTagInText = (tagsText, tag) => {
  let current;
  try { current = parseAnnotationTags(tagsText); }
  catch { return tagsText; }
  const target = tag.trim().toLowerCase();
  const exists = current.some((item) => item.toLowerCase() === target);
  const next = exists
    ? current.filter((item) => item.toLowerCase() !== target)
    : [...current, tag.trim()];
  return formatAnnotationTags(next);
};

const buildCategoryOptions = (data, enriched) => {
  const byId = new Map((data.ledger?.categories ?? []).map((cat) => [cat.id, cat]));
  const resolvePath = (cat) => {
    const parts = [cat.name];
    const seen = new Set([cat.id]);
    let parentId = cat.parentId;
    while (parentId != null && byId.has(parentId) && !seen.has(parentId)) {
      const parent = byId.get(parentId);
      parts.unshift(parent.name);
      seen.add(parent.id);
      parentId = parent.parentId;
    }
    return parts.join(' / ');
  };

  const options = [...byId.values()].map((cat) => [
    cat.id,
    `${resolvePath(cat)}${cat.archived ? ' (archiviert)' : ''}`,
  ]);

  for (const item of enriched) {
    if (!byId.has(item.categoryId) && !options.some(([id]) => id === item.categoryId)) {
      options.push([item.categoryId, `${item.categoryPath} (${item.categoryId})`]);
    }
  }

  options.sort((a, b) => a[1].localeCompare(b[1], 'de'));
  return [['', 'Alle Kategorien'], ...options];
};

const buildAccountOptions = (data) => {
  const accounts = [...(data.ledger?.accounts ?? [])].sort((a, b) => {
    const orderDiff = (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER);
    return orderDiff || a.name.localeCompare(b.name, 'de');
  });
  return [
    ['', 'Alle Konten'],
    ...accounts.map((acc) => [acc.id, `${acc.name}${acc.archived ? ' (archiviert)' : ''}`]),
  ];
};

const buildEnvelopeOptions = (data) => {
  const buckets = [...(data.envelopes?.buckets ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return [
    ['', 'Alle Umschläge'],
    ...buckets.map((bucket) => [bucket.id, `${bucket.name}${bucket.archived ? ' (archiviert)' : ''}`]),
  ];
};

const buildSuggestionOptions = (emptyLabel, values, currentValue) => {
  const list = [...values];
  if (currentValue && !list.some((val) => val.toLowerCase() === currentValue.toLowerCase())) {
    list.push(currentValue);
  }
  return [['', emptyLabel], ...list.map((value) => [value, value])];
};

const draftFromAnnotation = (annotation) => ({
  costType: annotation?.costType ?? '',
  scope: annotation?.scope ?? '',
  merchant: annotation?.merchant ?? '',
  location: annotation?.location ?? '',
  tagsText: Array.isArray(annotation?.tags) ? formatAnnotationTags(annotation.tags) : '',
  note: annotation?.note ?? '',
});

const validateDraft = (draft) => {
  if (draft.costType && !COST_TYPES.includes(draft.costType)) {
    return { field: 'costType', message: 'Bitte eine gültige Kostenart wählen.' };
  }
  if (draft.scope && !SCOPES.includes(draft.scope)) {
    return { field: 'scope', message: 'Bitte einen gültigen Bereich wählen.' };
  }
  if (draft.merchant.trim().length > 120) {
    return { field: 'merchant', message: 'Geschäft darf höchstens 120 Zeichen lang sein.' };
  }
  if (draft.location.trim().length > 120) {
    return { field: 'location', message: 'Ort darf höchstens 120 Zeichen lang sein.' };
  }
  let tags;
  try { tags = parseAnnotationTags(draft.tagsText); }
  catch (error) { return { field: 'tags', message: error.message }; }
  if (tags.length > 20) {
    return { field: 'tags', message: 'Es sind höchstens 20 Tags pro Buchung erlaubt.' };
  }
  if (tags.some((tag) => tag.length > 40)) {
    return { field: 'tags', message: 'Jedes Tag darf höchstens 40 Zeichen lang sein.' };
  }
  if (draft.note.trim().length > 500) {
    return { field: 'note', message: 'Desktop-Notiz darf höchstens 500 Zeichen lang sein.' };
  }
  return null;
};

const makeStatCard = (label, value, hint) => {
  const card = el('article', undefined, 'card stat-card');
  card.append(el('p', label, 'stat-label'), el('p', value, 'stat-value'));
  if (hint) card.append(el('p', hint, 'muted'));
  return card;
};

const findById = (root, id) => {
  if (!id) return null;
  if (root.id === id) return root;
  for (const child of root.children ?? []) {
    const found = findById(child, id);
    if (found) return found;
  }
  return null;
};

const makeDatalist = (id, values) => {
  const list = el('datalist');
  list.id = id;
  for (const val of values) {
    const opt = el('option');
    opt.value = val;
    list.append(opt);
  }
  return list;
};

/**
 * Mounts the desktop Expenses & Annotations screen ("Ausgaben") into `container`.
 * Purely reads `ctx.getData()` during render and persists only explicit single-item edits via `ctx.updateData()`.
 */
export function mount(container, ctx) {
  if (!container || !ctx?.getData || !ctx?.updateData || !ctx?.today || !ctx?.subscribe) {
    throw new TypeError('Ausgaben-Screen benötigt den vollständigen Shell-Kontext.');
  }

  const today = ctx.today();
  const initialMonth = typeof today === 'string' ? today.slice(0, 7) : '';
  if (!isCalendarMonth(initialMonth)) {
    throw new Error('today() muss einen gültigen lokalen Kalendertag liefern.');
  }

  const defaultFilters = () => ({
    flow: 'expense',
    month: initialMonth,
    search: '',
    categoryId: '',
    accountId: '',
    envelopeId: '',
    costType: '',
    scope: '',
    merchant: '',
    location: '',
    tag: '',
    unclassifiedOnly: false,
    groupBy: 'none',
    sortBy: 'date_desc',
  });

  let filters = defaultFilters();
  let filterError = '';
  let editingId = null;
  let draft = null;
  let editorError = '';
  let editorErrorField = '';
  let busy = false;
  let disposed = false;

  const resetFilters = () => {
    filters = defaultFilters();
    filterError = '';
    render();
  };

  const openEditor = (item) => {
    if (busy) return;
    if (editingId === item.id) {
      editingId = null;
      draft = null;
      editorError = '';
      editorErrorField = '';
      render();
      return;
    }
    editingId = item.id;
    draft = { ...draftFromAnnotation(item.annotation), categoryId: item.categoryId };
    editorError = '';
    editorErrorField = '';
    render();
  };

  const cancelEditor = () => {
    if (busy) return;
    editingId = null;
    draft = null;
    editorError = '';
    editorErrorField = '';
    render();
  };

  const saveDraft = async () => {
    if (busy || disposed || !editingId || !draft) return;
    editorError = '';
    editorErrorField = '';

    const validation = validateDraft(draft);
    if (validation) {
      editorError = validation.message;
      editorErrorField = validation.field;
      ctx.notify?.(editorError, 'error');
      render();
      return;
    }

    busy = true;
    try {
      const patch = {
        costType: draft.costType || null,
        scope: draft.scope || null,
        merchant: draft.merchant.trim() || null,
        location: draft.location.trim() || null,
        tags: parseTagList(draft.tagsText),
        note: draft.note.trim() || null,
      };
      const data = ctx.getData();
      const before = data.ledger.transactions.find(row => row.id === editingId)?.categoryId ?? '';
      let next = upsertTransactionAnnotation(data, editingId, patch);
      if (draft.categoryId !== before) next = assignTransactionCategory(next, { transactionId: editingId, categoryId: draft.categoryId });
      await ctx.updateData(next);
      editingId = null;
      draft = null;
      editorError = '';
      editorErrorField = '';
      ctx.notify?.('Zuordnung gespeichert.', 'info');
    } catch (cause) {
      editorError = cause instanceof Error ? cause.message : String(cause);
      ctx.notify?.(editorError, 'error');
    } finally {
      busy = false;
      if (!disposed) render();
    }
  };

  // Ordnet den Ort der Buchung (place.id vom iPhone) dem Haendler zu, dessen Name im Feld "Geschäft" steht.
  const linkPlace = async () => {
    if (busy || disposed || !editingId || !draft) return;
    const name = draft.merchant.trim();
    const tx = ctx.getData().ledger.transactions.find(row => row.id === editingId);
    if (!name || !tx?.place?.id) return;
    busy = true;
    editorError = '';
    try {
      const { data: withMerchant, merchant } = upsertMerchant(ctx.getData(), { name });
      await ctx.updateData(linkPlaceToMerchant(withMerchant, merchant.id, tx.place.id));
      ctx.notify?.('Ort dem Händler zugeordnet.', 'info');
    } catch (cause) {
      editorError = cause instanceof Error ? cause.message : String(cause);
      ctx.notify?.(editorError, 'error');
    } finally {
      busy = false;
      if (!disposed) render();
    }
  };

  const clearAnnotation = async () => {
    if (busy || disposed || !editingId) return;
    editorError = '';
    editorErrorField = '';
    busy = true;
    try {
      const next = upsertTransactionAnnotation(ctx.getData(), editingId, {
        costType: null,
        scope: null,
        merchant: null,
        location: null,
        tags: [],
        note: null,
      });
      await ctx.updateData(next);
      editingId = null;
      draft = null;
      editorError = '';
      editorErrorField = '';
      ctx.notify?.('Zuordnung geleert.', 'info');
    } catch (cause) {
      editorError = cause instanceof Error ? cause.message : String(cause);
      ctx.notify?.(editorError, 'error');
    } finally {
      busy = false;
      if (!disposed) render();
    }
  };

  const renderInlineEditor = (item, suggestions) => {
    const form = el('form', undefined, 'inline-editor');
    form.setAttribute('aria-label', `Einzelzuordnung bearbeiten: ${item.date} ${item.categoryPath}`);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      return saveDraft();
    });
    form.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        cancelEditor();
      }
    });

    form.append(el('h3', `Einzelzuordnung · ${item.date} · ${item.categoryPath}`));

    if (editorError) {
      const alert = el('p', editorError, 'error');
      alert.setAttribute('role', 'alert');
      alert.id = 'exp-editor-error';
      form.append(alert);
    }

    const controlsByField = {};
    const fieldsGrid = el('div', undefined, 'filter-grid');

    const costSelect = makeSelect(
      'exp-edit-cost-type',
      [['', 'Keine'], ...COST_TYPES.map((ct) => [ct, COST_TYPE_LABELS[ct]])],
      draft.costType,
    );
    costSelect.disabled = busy;
    costSelect.addEventListener('change', () => { draft.costType = costSelect.value; });
    controlsByField.costType = costSelect;
    fieldsGrid.append(makeField('exp-edit-cost-type', 'Kostenart', costSelect));

    const scopeSelect = makeSelect(
      'exp-edit-scope',
      [['', 'Keiner'], ...SCOPES.map((sc) => [sc, SCOPE_LABELS[sc]])],
      draft.scope,
    );
    scopeSelect.disabled = busy;
    scopeSelect.addEventListener('change', () => { draft.scope = scopeSelect.value; });
    controlsByField.scope = scopeSelect;
    fieldsGrid.append(makeField('exp-edit-scope', 'Bereich', scopeSelect));

    // Die Kategorie der Buchung laesst sich on the fly zuweisen: Auswahl,
    // Anlegen und Umbenennen liegen in einem Bedienelement.
    const ledger = ctx.getData().ledger;
    const current = ledger.categories.find(row => row.id === draft.categoryId);
    const categories = entryCategories(ctx.getData(), item.type);
    const categoryList = current && !categories.some(row => row.id === current.id) ? [...categories, current] : categories;
    categoryPicker({
      parent: fieldsGrid,
      ctx,
      categories: categoryList,
      value: draft.categoryId,
      type: item.type,
      busy,
      onChange: id => { draft.categoryId = id; },
    });

    const merchantBlock = el('div', undefined, 'stack');
    const merchantInput = el('input');
    merchantInput.type = 'text';
    merchantInput.value = draft.merchant;
    merchantInput.placeholder = 'z. B. REWE, Bäckerei';
    merchantInput.disabled = busy;
    merchantInput.setAttribute('list', 'exp-datalist-merchants');
    merchantInput.setAttribute('maxlength', '120');
    controlsByField.merchant = merchantInput;
    merchantBlock.append(
      makeField('exp-edit-merchant', 'Geschäft', merchantInput),
      makeDatalist('exp-datalist-merchants', suggestions.merchants),
    );
    const merchantChips = [];
    if (suggestions.merchants.length > 0) {
      const chipList = el('div', undefined, 'chip-list');
      chipList.setAttribute('role', 'group');
      chipList.setAttribute('aria-label', 'Vorschläge für Geschäft');
      chipList.dataset.suggestions = 'merchant';
      for (const suggestion of suggestions.merchants.slice(0, MAX_SUGGESTION_CHIPS)) {
        const isActive = draft.merchant.trim().toLowerCase() === suggestion.toLowerCase();
        const chip = makeButton(suggestion, () => {
          if (busy) return;
          const same = draft.merchant.trim().toLowerCase() === suggestion.toLowerCase();
          draft.merchant = same ? '' : suggestion;
          merchantInput.value = draft.merchant;
          syncMerchantChips();
        }, { className: 'chip-btn', pressed: isActive, disabled: busy });
        merchantChips.push({ chip, value: suggestion });
        chipList.append(chip);
      }
      merchantBlock.append(chipList);
    }
    const syncMerchantChips = () => {
      const current = draft.merchant.trim().toLowerCase();
      for (const entry of merchantChips) {
        entry.chip.setAttribute('aria-pressed', String(current === entry.value.toLowerCase()));
      }
    };
    const updateMerchant = () => { draft.merchant = merchantInput.value; syncMerchantChips(); };
    merchantInput.addEventListener('input', updateMerchant);
    merchantInput.addEventListener('change', updateMerchant);
    fieldsGrid.append(merchantBlock);

    const locationBlock = el('div', undefined, 'stack');
    const locationInput = el('input');
    locationInput.type = 'text';
    locationInput.value = draft.location;
    locationInput.placeholder = 'z. B. Berlin, Online';
    locationInput.disabled = busy;
    locationInput.setAttribute('list', 'exp-datalist-locations');
    locationInput.setAttribute('maxlength', '120');
    controlsByField.location = locationInput;
    locationBlock.append(
      makeField('exp-edit-location', 'Ort', locationInput),
      makeDatalist('exp-datalist-locations', suggestions.locations),
    );
    const locationChips = [];
    if (suggestions.locations.length > 0) {
      const chipList = el('div', undefined, 'chip-list');
      chipList.setAttribute('role', 'group');
      chipList.setAttribute('aria-label', 'Vorschläge für Ort');
      chipList.dataset.suggestions = 'location';
      for (const suggestion of suggestions.locations.slice(0, MAX_SUGGESTION_CHIPS)) {
        const isActive = draft.location.trim().toLowerCase() === suggestion.toLowerCase();
        const chip = makeButton(suggestion, () => {
          if (busy) return;
          const same = draft.location.trim().toLowerCase() === suggestion.toLowerCase();
          draft.location = same ? '' : suggestion;
          locationInput.value = draft.location;
          syncLocationChips();
        }, { className: 'chip-btn', pressed: isActive, disabled: busy });
        locationChips.push({ chip, value: suggestion });
        chipList.append(chip);
      }
      locationBlock.append(chipList);
    }
    const syncLocationChips = () => {
      const current = draft.location.trim().toLowerCase();
      for (const entry of locationChips) {
        entry.chip.setAttribute('aria-pressed', String(current === entry.value.toLowerCase()));
      }
    };
    const updateLocation = () => { draft.location = locationInput.value; syncLocationChips(); };
    locationInput.addEventListener('input', updateLocation);
    locationInput.addEventListener('change', updateLocation);
    fieldsGrid.append(locationBlock);

    form.append(fieldsGrid);

    const tagsBlock = el('div', undefined, 'stack');
    const tagsInput = el('input');
    tagsInput.type = 'text';
    tagsInput.value = draft.tagsText;
    tagsInput.placeholder = 'z. B. wocheneinkauf, bio';
    tagsInput.disabled = busy;
    controlsByField.tags = tagsInput;
    tagsBlock.append(makeField('exp-edit-tags', 'Freie Tags (kommagetrennt)', tagsInput));
    tagsBlock.append(el('p', 'Tags mit Komma in Anführungszeichen setzen, z. B. "Obst, Gemüse".', 'muted'));

    const tagChips = [];
    if (suggestions.tags.length > 0) {
      const chipList = el('div', undefined, 'chip-list');
      chipList.setAttribute('role', 'group');
      chipList.setAttribute('aria-label', 'Vorschläge für Tags');
      chipList.dataset.suggestions = 'tags';
      const activeSet = new Set(parseTagList(draft.tagsText).map((t) => t.toLowerCase()));
      for (const suggestion of suggestions.tags.slice(0, MAX_SUGGESTION_CHIPS)) {
        const isActive = activeSet.has(suggestion.toLowerCase());
        const chip = makeButton(suggestion, () => {
          if (busy) return;
          draft.tagsText = toggleTagInText(draft.tagsText, suggestion);
          tagsInput.value = draft.tagsText;
          syncTagChips();
        }, { className: 'chip-btn', pressed: isActive, disabled: busy });
        tagChips.push({ chip, value: suggestion });
        chipList.append(chip);
      }
      tagsBlock.append(chipList);
    }
    const syncTagChips = () => {
      const activeSet = new Set(parseTagList(draft.tagsText).map((t) => t.toLowerCase()));
      for (const entry of tagChips) {
        entry.chip.setAttribute('aria-pressed', String(activeSet.has(entry.value.toLowerCase())));
      }
    };
    const updateTags = () => { draft.tagsText = tagsInput.value; syncTagChips(); };
    tagsInput.addEventListener('input', updateTags);
    tagsInput.addEventListener('change', updateTags);
    form.append(tagsBlock);

    const noteInput = el('input');
    noteInput.type = 'text';
    noteInput.value = draft.note;
    noteInput.placeholder = 'Optionale Desktop-Zuordnungsnotiz';
    noteInput.disabled = busy;
    noteInput.setAttribute('maxlength', '500');
    controlsByField.note = noteInput;
    const updateNote = () => { draft.note = noteInput.value; };
    noteInput.addEventListener('input', updateNote);
    noteInput.addEventListener('change', updateNote);
    form.append(makeField('exp-edit-note', 'Desktop-Notiz', noteInput));

    if (editorError && editorErrorField && controlsByField[editorErrorField]) {
      controlsByField[editorErrorField].setAttribute('aria-invalid', 'true');
      controlsByField[editorErrorField].setAttribute('aria-describedby', 'exp-editor-error');
    }

    const actions = el('div', undefined, 'row');
    const saveBtn = makeButton('Zuordnung speichern', (event) => {
      event.preventDefault();
      return saveDraft();
    }, { className: 'primary', type: 'submit', disabled: busy });
    const clearBtn = makeButton('Zuordnung leeren', () => clearAnnotation(), { disabled: busy });
    const cancelBtn = makeButton('Abbrechen', () => cancelEditor(), { disabled: busy });
    actions.append(saveBtn, clearBtn, cancelBtn);
    const placeTx = ctx.getData().ledger.transactions.find(row => row.id === item.id);
    if (placeTx?.place?.id && draft.merchant.trim()) {
      actions.append(makeButton('Ort diesem Händler zuordnen', () => linkPlace(), { disabled: busy }));
    }
    form.append(actions);

    return form;
  };

  const renderTransactionCard = (item, suggestions) => {
    const card = el('article', undefined, 'expense-card');
    card.dataset.transactionId = item.id;

    const meta = el('div', undefined, 'expense-meta');
    const left = el('div', undefined, 'row');
    left.append(
      el('span', item.date),
      el('strong', item.categoryPath),
      el('span', `Konto: ${item.accountName}`),
    );
    if (item.type === 'income') {
      left.append(el('span', 'Einnahme', 'badge badge-muted'));
    }

    const amounts = el('div', undefined, 'row');
    if (item.type === 'expense') {
      const gross = el('output', `Brutto: ${euro(item.amountCents)}`);
      gross.setAttribute('aria-label', `Bruttobetrag ${euro(item.amountCents)}`);
      amounts.append(gross);
      if (item.refunds.refundedCents > 0) {
        const refunded = el('span', `Erstattung: −${euro(item.refunds.refundedCents)}`);
        const net = el('strong', `Netto: ${euro(item.refunds.netCents)}`);
        amounts.append(refunded, net);
      }
    } else {
      const inc = el('output', `+${euro(item.amountCents)}`);
      inc.setAttribute('aria-label', `Einnahme ${euro(item.amountCents)}`);
      amounts.append(inc);
      if (item.refunds.allocatedAsRefundCents > 0) {
        amounts.append(el('span', `Davon Erstattung: ${euro(item.refunds.allocatedAsRefundCents)}`));
      }
    }
    meta.append(left, amounts);
    card.append(meta);

    const badges = el('div', undefined, 'badge-row');
    const ann = item.annotation;
    if (ann?.costType && COST_TYPE_LABELS[ann.costType]) {
      badges.append(el('span', `Kostenart: ${COST_TYPE_LABELS[ann.costType]}`, 'badge badge-cost'));
    }
    if (ann?.scope && SCOPE_LABELS[ann.scope]) {
      badges.append(el('span', `Bereich: ${SCOPE_LABELS[ann.scope]}`, 'badge badge-scope'));
    }
    if (ann?.merchant) {
      badges.append(el('span', `Geschäft: ${ann.merchant}`, 'badge'));
    }
    if (ann?.location) {
      badges.append(el('span', `Ort: ${ann.location}`, 'badge'));
    }
    if (Array.isArray(ann?.tags)) {
      for (const tag of ann.tags) {
        badges.append(el('span', `#${tag}`, 'badge badge-tag'));
      }
    }
    if (item.isUnclassified) {
      badges.append(el('span', 'Unklassifiziert', 'badge badge-muted'));
    }
    if (item.envelope) {
      badges.append(el('span', `Umschlag: ${item.envelope.name}`, 'badge badge-link'));
    }
    if (item.planLinks.length > 0) {
      const linkedCents = item.planLinks.reduce((sum, link) => sum + link.linkedAmountCents, 0);
      const firstNote = item.planLinks.find((link) => link.eventNote)?.eventNote;
      const planLabel = firstNote
        ? `Planposten-Abgleich: ${euro(linkedCents)} · ${firstNote}`
        : `Planposten-Abgleich: ${euro(linkedCents)}`;
      badges.append(el('span', planLabel, 'badge badge-link'));
    }
    if (item.type === 'expense' && item.refunds.refundedCents > 0) {
      badges.append(el(
        'span',
        `Erstattungsbezug: ${euro(item.refunds.refundedCents)} (Netto ${euro(item.refunds.netCents)})`,
        'badge badge-link',
      ));
    } else if (item.type === 'income' && item.refunds.allocatedAsRefundCents > 0) {
      badges.append(el(
        'span',
        `Erstattungsbezug: ${euro(item.refunds.allocatedAsRefundCents)} zugeordnet`,
        'badge badge-link',
      ));
    }
    if (item.isRecurring) {
      badges.append(el('span', 'Wiederkehrend', 'badge badge-link'));
    }
    if (badges.children.length > 0) {
      card.append(badges);
    }

    if (item.note) {
      card.append(el('p', `Original-Notiz: ${item.note}`, 'muted'));
    }
    if (ann?.note) {
      card.append(el('p', `Desktop-Notiz: ${ann.note}`, 'muted'));
    }

    const isEditing = editingId === item.id;
    const hasAnnotation = ann !== null;
    const actionLabel = hasAnnotation ? 'Bearbeiten' : 'Zuordnen';
    const actionRow = el('div', undefined, 'row');
    const editBtn = makeButton(actionLabel, () => openEditor(item), {
      disabled: busy,
      ariaLabel: `${actionLabel}: ${item.date} ${item.categoryPath}`,
    });
    editBtn.setAttribute('aria-expanded', String(isEditing));
    actionRow.append(editBtn);
    card.append(actionRow);

    if (isEditing && draft) {
      card.append(renderInlineEditor(item, suggestions));
    }

    return card;
  };

  const render = () => {
    if (disposed) return;

    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const activeId = activeEl && typeof activeEl.id === 'string' && activeEl.id ? activeEl.id : null;
    const selStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
    const selEnd = activeEl && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

    const data = ctx.getData();
    const enriched = enrichTransactions(data);
    if (editingId && !enriched.some((item) => item.id === editingId)) {
      editingId = null;
      draft = null;
      editorError = '';
      editorErrorField = '';
    }

    const suggestions = collectAnnotationSuggestions(data);
    const filtered = filterTransactions(enriched, {
      flow: filters.flow,
      month: filters.month,
      search: filters.search,
      categoryId: filters.categoryId,
      accountId: filters.accountId,
      envelopeId: filters.envelopeId,
      costType: filters.costType,
      scope: filters.scope,
      merchant: filters.merchant,
      location: filters.location,
      tag: filters.tag,
      unclassifiedOnly: filters.unclassifiedOnly,
      sortBy: filters.sortBy,
    });
    const summary = summarizeFilteredTransactions(filtered);
    const groups = groupTransactions(filtered, filters.groupBy);

    const root = el('section', undefined, 'expenses-screen');

    const header = el('header', undefined, 'stack');
    header.append(
      el('h2', 'Ausgaben & Zuordnung', 'screen-title'),
      el('p', 'Einzelbuchungen mit Fokus auf Ausgaben, Multifiltern, Gruppierung und individueller Desktop-Zuordnung. Originalbuchungen bleiben unverändert.', 'muted'),
    );
    root.append(header);

    const toolbar = el('section', undefined, 'panel stack');
    const nav = el('nav', undefined, 'row');
    nav.setAttribute('aria-label', 'Flussart und Zeitraum wählen');

    const flowSwitch = el('div', undefined, 'chip-list');
    flowSwitch.setAttribute('role', 'group');
    flowSwitch.setAttribute('aria-label', 'Flussart umschalten');
    for (const [value, label] of FLOW_OPTIONS) {
      flowSwitch.append(makeButton(label, () => {
        filters.flow = value;
        render();
      }, { className: 'chip-btn', pressed: filters.flow === value }));
    }
    nav.append(flowSwitch);

    const periodControls = el('div', undefined, 'row');
    const anchorMonth = filters.month || initialMonth;
    const prevMonth = shiftMonth(anchorMonth, -1);
    const nextMonth = shiftMonth(anchorMonth, 1);

    periodControls.append(
      makeButton('← Vormonat', () => {
        if (prevMonth) {
          filters.month = prevMonth;
          filterError = '';
          render();
        }
      }, { disabled: !prevMonth }),
      el('strong', filters.month ? labelMonth(filters.month) : 'Alle Monate'),
    );

    const monthInput = el('input');
    monthInput.type = 'month';
    monthInput.id = 'exp-filter-month';
    monthInput.value = filters.month;
    monthInput.setAttribute('aria-label', 'Monat wählen (leer für alle Monate)');
    monthInput.addEventListener('change', () => {
      const value = monthInput.value.trim();
      if (value === '') {
        filters.month = '';
        filterError = '';
      } else if (isCalendarMonth(value)) {
        filters.month = value;
        filterError = '';
      } else {
        filterError = 'Bitte einen gültigen Monat wählen oder das Feld für alle Monate leer lassen.';
      }
      render();
    });
    periodControls.append(
      makeField('exp-filter-month', 'Monat', monthInput),
      makeButton('Folgemonat →', () => {
        if (nextMonth) {
          filters.month = nextMonth;
          filterError = '';
          render();
        }
      }, { disabled: !nextMonth }),
      makeButton('Alle Monate', () => {
        filters.month = '';
        filterError = '';
        render();
      }, { className: 'chip-btn', pressed: filters.month === '' }),
    );
    nav.append(periodControls);
    toolbar.append(nav);

    if (filterError) {
      const errNode = el('p', filterError, 'error');
      errNode.setAttribute('role', 'alert');
      toolbar.append(errNode);
    }

    const filterGrid = el('div', undefined, 'filter-grid');

    const searchInput = el('input');
    searchInput.type = 'search';
    searchInput.value = filters.search;
    searchInput.placeholder = 'Notiz, Geschäft, Ort, Tag, Kategorie …';
    const onSearch = () => { filters.search = searchInput.value; render(); };
    searchInput.addEventListener('input', onSearch);
    searchInput.addEventListener('change', onSearch);
    filterGrid.append(makeField('exp-filter-search', 'Freitextsuche', searchInput));

    const flowSelect = makeSelect('exp-filter-flow', FLOW_OPTIONS, filters.flow);
    flowSelect.addEventListener('change', () => { filters.flow = flowSelect.value; render(); });
    filterGrid.append(makeField('exp-filter-flow', 'Flussart', flowSelect));

    const categorySelect = makeSelect('exp-filter-category', buildCategoryOptions(data, enriched), filters.categoryId);
    categorySelect.addEventListener('change', () => { filters.categoryId = categorySelect.value; render(); });
    filterGrid.append(makeField('exp-filter-category', 'Kategorie', categorySelect));

    const accountSelect = makeSelect('exp-filter-account', buildAccountOptions(data), filters.accountId);
    accountSelect.addEventListener('change', () => { filters.accountId = accountSelect.value; render(); });
    filterGrid.append(makeField('exp-filter-account', 'Konto', accountSelect));

    const envelopeSelect = makeSelect('exp-filter-envelope', buildEnvelopeOptions(data), filters.envelopeId);
    envelopeSelect.addEventListener('change', () => { filters.envelopeId = envelopeSelect.value; render(); });
    filterGrid.append(makeField('exp-filter-envelope', 'Umschlag', envelopeSelect));

    const costTypeOptions = [
      ['', 'Alle'],
      ...COST_TYPES.map((ct) => [ct, COST_TYPE_LABELS[ct]]),
      ['none', 'Ohne Kostenart'],
    ];
    const costTypeSelect = makeSelect('exp-filter-cost-type', costTypeOptions, filters.costType);
    costTypeSelect.addEventListener('change', () => { filters.costType = costTypeSelect.value; render(); });
    filterGrid.append(makeField('exp-filter-cost-type', 'Kostenart', costTypeSelect));

    const scopeOptions = [
      ['', 'Alle'],
      ...SCOPES.map((sc) => [sc, SCOPE_LABELS[sc]]),
      ['none', 'Ohne Bereich'],
    ];
    const scopeSelect = makeSelect('exp-filter-scope', scopeOptions, filters.scope);
    scopeSelect.addEventListener('change', () => { filters.scope = scopeSelect.value; render(); });
    filterGrid.append(makeField('exp-filter-scope', 'Bereich', scopeSelect));

    const merchantSelect = makeSelect(
      'exp-filter-merchant',
      buildSuggestionOptions('Alle Geschäfte', suggestions.merchants, filters.merchant),
      filters.merchant,
    );
    merchantSelect.addEventListener('change', () => { filters.merchant = merchantSelect.value; render(); });
    filterGrid.append(makeField('exp-filter-merchant', 'Geschäft', merchantSelect));

    const locationSelect = makeSelect(
      'exp-filter-location',
      buildSuggestionOptions('Alle Orte', suggestions.locations, filters.location),
      filters.location,
    );
    locationSelect.addEventListener('change', () => { filters.location = locationSelect.value; render(); });
    filterGrid.append(makeField('exp-filter-location', 'Ort', locationSelect));

    const tagSelect = makeSelect(
      'exp-filter-tag',
      buildSuggestionOptions('Alle Tags', suggestions.tags, filters.tag),
      filters.tag,
    );
    tagSelect.addEventListener('change', () => { filters.tag = tagSelect.value; render(); });
    filterGrid.append(makeField('exp-filter-tag', 'Tag', tagSelect));

    const groupSelect = makeSelect('exp-filter-group-by', GROUP_OPTIONS, filters.groupBy);
    groupSelect.addEventListener('change', () => { filters.groupBy = groupSelect.value; render(); });
    filterGrid.append(makeField('exp-filter-group-by', 'Gruppierung', groupSelect));

    const sortSelect = makeSelect('exp-filter-sort-by', SORT_OPTIONS, filters.sortBy);
    sortSelect.addEventListener('change', () => { filters.sortBy = sortSelect.value; render(); });
    filterGrid.append(makeField('exp-filter-sort-by', 'Sortierung', sortSelect));

    toolbar.append(filterGrid);

    const filterFooter = el('div', undefined, 'row');
    const unclassifiedCheckbox = el('input');
    unclassifiedCheckbox.type = 'checkbox';
    unclassifiedCheckbox.checked = filters.unclassifiedOnly;
    unclassifiedCheckbox.addEventListener('change', () => {
      filters.unclassifiedOnly = Boolean(unclassifiedCheckbox.checked);
      render();
    });
    filterFooter.append(
      makeField('exp-filter-unclassified', 'Nur unklassifiziert', unclassifiedCheckbox, { inline: true }),
      makeButton('Filter zurücksetzen', resetFilters),
    );
    toolbar.append(filterFooter);
    root.append(toolbar);

    const summaryStrip = el('section', undefined, 'summary-strip');
    summaryStrip.setAttribute('aria-label', 'Kennzahlen der gefilterten Auswahl');
    const countHint = filters.flow === 'all'
      ? `${summary.expenseCount} Ausgaben · ${summary.incomeCount} Einnahmen`
      : filters.flow === 'income'
        ? `${summary.incomeCount} Einnahmen`
        : `${summary.expenseCount} Ausgaben`;
    summaryStrip.append(
      makeStatCard('Buchungen', String(summary.count), countHint),
      makeStatCard('Brutto-Ausgaben', euro(summary.grossExpenseCents), `${summary.expenseCount} Ausgaben`),
      makeStatCard('Erstattungen', euro(summary.refundedCents), 'Verknüpfte Erstattungen'),
      makeStatCard('Netto-Ausgaben', euro(summary.netExpenseCents), 'Nach Erstattungen'),
    );
    if (filters.flow === 'income' || filters.flow === 'all') {
      summaryStrip.append(makeStatCard('Einnahmen', euro(summary.incomeCents), `${summary.incomeCount} Einnahmen`));
    }
    summaryStrip.append(makeStatCard('Unklassifiziert', String(summary.unclassifiedCount), 'Ohne Zuordnung'));
    root.append(summaryStrip);
    root.append(el('p', 'Erstattungen und Netto beziehen sich auf die ausgewählten Ausgaben einschließlich späterer Erstattungen. Die Monatsauswertung unter „Auswertungen“ berücksichtigt Erstattungen in deren Buchungsmonat.', 'muted'));

    if (enriched.length === 0) {
      const empty = el('section', undefined, 'panel stack');
      empty.append(
        el('h2', 'Noch keine Buchungen vorhanden'),
        el('p', 'Im Kassenbuch sind noch keine Buchungen gespeichert. Sobald Buchungen importiert oder synchronisiert wurden, erscheinen sie hier zur Prüfung und Zuordnung.', 'muted'),
      );
      root.append(empty);
    } else if (filtered.length === 0) {
      const empty = el('section', undefined, 'panel stack');
      empty.append(
        el('h2', 'Keine Buchungen für den aktiven Filter'),
        el('p', 'Für die gewählte Kombination aus Zeitraum, Flussart und Filtern gibt es derzeit keine Treffer.', 'muted'),
      );
      const actions = el('div', undefined, 'row');
      actions.append(makeButton('Filter zurücksetzen', resetFilters));
      if (filters.month !== '') {
        actions.append(makeButton('Alle Monate anzeigen', () => {
          filters.month = '';
          filterError = '';
          render();
        }));
      }
      empty.append(actions);
      root.append(empty);
    } else {
      for (const group of groups) {
        const groupSection = el('section', undefined, 'expense-group');
        groupSection.dataset.groupKey = group.key;

        const groupHeader = el('header', undefined, 'expense-group-header');
        const headingText = filters.groupBy === 'none'
          ? `${group.label} (${group.count})`
          : `${group.label} · ${group.count} ${group.count === 1 ? 'Buchung' : 'Buchungen'}`;
        groupHeader.append(el('h2', headingText));

        const groupTotals = el('div', undefined, 'expense-meta');
        if (filters.groupBy !== 'none') {
          if (group.expenseCount > 0 || filters.flow !== 'income') {
            groupTotals.append(
              el('span', `Brutto: ${euro(group.grossExpenseCents)}`),
              el('span', `Erstattung: ${euro(group.refundedCents)}`),
              el('strong', `Netto: ${euro(group.netExpenseCents)}`),
            );
          }
          if (group.incomeCount > 0 || filters.flow === 'income' || filters.flow === 'all') {
            groupTotals.append(el('strong', `Einnahmen: ${euro(group.incomeCents)}`));
          }
        } else {
          groupTotals.append(el('span', filters.month ? labelMonth(filters.month) : 'Alle Monate'));
        }
        groupHeader.append(groupTotals);
        groupSection.append(groupHeader);

        for (const item of group.items) {
          groupSection.append(renderTransactionCard(item, suggestions));
        }
        root.append(groupSection);
      }
    }

    container.replaceChildren(root);

    if (activeId) {
      const nextFocus = findById(root, activeId);
      if (nextFocus) {
        nextFocus.focus?.();
        if (selStart !== null && typeof nextFocus.setSelectionRange === 'function') {
          try {
            nextFocus.setSelectionRange(selStart, selEnd ?? selStart);
          } catch {
            // Input types like month or checkbox do not support selection ranges.
          }
        }
      }
    }
  };

  const unsubscribe = ctx.subscribe(() => render());
  render();
  return () => {
    disposed = true;
    unsubscribe?.();
    container.replaceChildren();
  };
}
