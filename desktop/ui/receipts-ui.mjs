// Bereich "Belege": Kassenbelege erfassen, pruefen und buchen.
//
// Jede Position eines Belegs wird eine eigene Buchung mit Produkt, Kategorie
// und Laden. Gebucht wird erst nach dem Pruefbildschirm und nur mit einem
// bestaetigten Konto. Geschrieben wird ueber den Kontext der Shell.

import { euroText, parseEuroCents } from '../core/entries.mjs';
import {
  bookReceipt, createReceipt, findReceipt, isReceiptBooked,
  receiptList, removeReceipt, suggestReceiptCategory, summarizeReceipts, undoReceiptBooking, updateReceipt,
} from '../core/receipts.mjs';
import { categoryFlags } from './category-flags.mjs';
import { onNativeEvent, takeNativeEvents } from './native-events.mjs';

const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
const button = (text, action, cls) => { const node = el('button', text, cls); node.type = 'button'; node.addEventListener('click', action); return node; };
const field = (parent, text, control) => { const label = el('label'); label.append(el('span', text), control); parent.append(label); return control; };
const uuid = () => globalThis.crypto?.randomUUID?.() ?? 'receipt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);

const SOURCE_LABELS = { manual: 'Manuell erfasst', file: 'Foto-Datei', camera: 'Kameraaufnahme' };
// Die Buchungsart: eine Eingangsrechnung ist eine Ausgabe, eine Ausgangsrechnung eine Einnahme.
const DIRECTION_LABELS = { expense: 'Eingangsrechnung (Ausgabe)', income: 'Ausgangsrechnung (Einnahme)' };

const leafCategories = (data, type = 'expense') => {
  const parents = new Set(data.ledger.categories.map(row => row.parentId).filter(Boolean));
  const wanted = type === 'income' ? 'income' : 'expense';
  return data.ledger.categories.filter(row => !row.archived && !parents.has(row.id)
    && (row.type === wanted || row.type === 'both'));
};

const newPosition = (data, product = '', direction = 'expense') => {
  const suggestion = suggestReceiptCategory(data, product, direction);
  const categories = leafCategories(data, direction);
  return {
    id: uuid(),
    product,
    originalName: '',
    amount: '',
    qty: '',
    categoryIds: suggestion?.categoryId
      ? [suggestion.categoryId, ...(suggestion.categoryIds ?? []).filter(flag => flag !== suggestion.categoryId)]
      : (categories[0] ? [categories[0].id] : []),
  };
};

export function mount(container, ctx) {
  let alive = true;
  let busy = false;
  let error = '';
  let mode = 'form';
  let draft = { date: ctx.today(), store: '', total: '', source: 'manual', direction: 'expense', accountId: '', positions: [] };
  let review = null;
  let undoArmed = '';
  let keyState = null;
  // Der Code, mit dem sich das iPhone direkt mit diesem Mac verbindet.
  let pairing = null;
  // Belege, die noch nicht geprueft sind: entweder kam der naechste, waehrend
  // dieser Beleg geprueft wurde, oder der Beleg kam, als der Bereich gar nicht
  // offen war.
  let wartendeBelege = [];

  const offReceipt = onNativeEvent('receipt', payload => applyExtraction(payload, 'camera'));
  const offReceiptError = onNativeEvent('receiptError', detail => {
    error = detail?.message ?? 'Die Belegauswertung ist fehlgeschlagen.';
    ctx.notify(error, 'error');
    if (alive) render();
  });

  const setDraft = next => { draft = { ...draft, ...next }; };
  const setPosition = (id, patch) => {
    draft = { ...draft, positions: draft.positions.map(row => row.id === id ? { ...row, ...patch } : row) };
  };

  /// Passt die Kategorien der Positionen an die Buchungsart an: eine Kategorie
  /// der falschen Art wird ersetzt, zuerst der Vorschlag aus frueheren Buchungen.
  const refitCategories = (data, direction, positions) => {
    const allowed = leafCategories(data, direction);
    const allowedIds = new Set(allowed.map(row => row.id));
    return positions.map(position => {
      const keep = position.categoryIds.filter(id => allowedIds.has(id));
      if (keep.length) return { ...position, categoryIds: keep };
      const learned = suggestReceiptCategory(data, position.product, direction);
      const categoryId = learned?.categoryId && allowedIds.has(learned.categoryId)
        ? learned.categoryId
        : (allowed[0]?.id ?? '');
      const flags = (learned?.categoryIds ?? []).filter(flag => flag !== categoryId && allowedIds.has(flag));
      return { ...position, categoryIds: categoryId ? [categoryId, ...flags] : [] };
    });
  };

  function activeAccountId(data) {
    if (draft.accountId && data.ledger.accounts.some(row => row.id === draft.accountId && !row.archived)) return draft.accountId;
    const preferred = data.ledger.settings?.defaultAccountId;
    if (preferred && data.ledger.accounts.some(row => row.id === preferred && !row.archived)) return preferred;
    return data.ledger.accounts.find(row => !row.archived)?.id ?? '';
  }

  async function startReview(existing) {
    error = '';
    try {
      const data = ctx.getData();
      if (existing) {
        const receipt = findReceipt(data, existing);
        if (!receipt) throw new Error('Dieser Beleg existiert nicht.');
        setDraft({
          date: receipt.date,
          store: receipt.store,
          total: (receipt.totalCents / 100).toFixed(2).replace('.', ','),
          source: receipt.source,
          direction: receipt.direction === 'income' ? 'income' : 'expense',
          accountId: receipt.accountId ?? activeAccountId(data),
          positions: receipt.positions.map(position => ({
            id: position.id,
            product: position.product,
            originalName: position.originalName ?? '',
            amount: (position.amountCents / 100).toFixed(2).replace('.', ','),
            qty: position.qty !== undefined ? String(position.qty) : '',
            categoryIds: position.categoryId ? [position.categoryId, ...(position.categoryIds ?? [])] : [],
          })),
        });
        review = { receiptId: existing };
      } else {
        if (!draft.positions.length) throw new Error('Bitte mindestens eine Position erfassen.');
        review = { receiptId: null };
      }
      mode = 'review';
      render();
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
      render();
    }
  }

  async function book() {
    if (busy) return;
    error = '';
    try {
      const data = ctx.getData();
      const totalCents = parseEuroCents(draft.total);
      const positions = draft.positions.map(position => ({
        id: position.id,
        product: position.product.trim(),
        originalName: position.originalName.trim() || undefined,
        amountCents: parseEuroCents(position.amount),
        qty: position.qty.trim() ? Number(position.qty.replace(',', '.')) : undefined,
        categoryId: position.categoryIds[0],
        categoryIds: position.categoryIds.slice(1),
      }));
      const accountId = activeAccountId(data);
      if (!accountId) throw new Error('Bitte ein aktives Konto waehlen.');
      const payload = { date: draft.date, store: draft.store.trim(), totalCents, source: draft.source, direction: draft.direction, positions };
      let withReceipt;
      if (review?.receiptId) withReceipt = updateReceipt(data, review.receiptId, payload);
      else withReceipt = createReceipt(data, payload);
      const receiptId = review?.receiptId ?? withReceipt.receipts[withReceipt.receipts.length - 1].id;
      const booked = await bookReceipt(withReceipt, receiptId, { accountId });
      busy = true;
      await ctx.updateData(booked.data);
      mode = 'form';
      review = null;
      draft = { date: ctx.today(), store: '', total: '', source: 'manual', accountId: '', positions: [] };
      ctx.notify('Beleg gebucht: ' + booked.bookings.length + ' Buchungen.', 'success');
      // Der naechste Beleg wartet schon - er wird sofort gezeigt.
      uebernehmenAusDerWarteschlange();
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
    } finally {
      busy = false;
      if (alive) render();
    }
  }

  async function undo(receiptId) {
    if (busy) return;
    error = '';
    try {
      const data = ctx.getData();
      const result = undoReceiptBooking(data, receiptId);
      busy = true;
      await ctx.updateData(result.data);
      undoArmed = '';
      ctx.notify('Buchung zurueckgenommen: ' + result.removed + ' Buchungen.', 'success');
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
    } finally {
      busy = false;
      if (alive) render();
    }
  }

  async function remove(receiptId) {
    if (busy) return;
    error = '';
    try {
      const data = ctx.getData();
      busy = true;
      await ctx.updateData(removeReceipt(data, receiptId));
      ctx.notify('Beleg entfernt.', 'success');
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
    } finally {
      busy = false;
      if (alive) render();
    }
  }

  function renderPositionRow(data, position, index) {
    const row = el('div', undefined, 'panel stack');
    row.append(el('h4', 'Position ' + (index + 1)));
    const grid = el('div', undefined, 'filter-grid');
    const product = el('input');
    product.type = 'text';
    product.value = position.product;
    product.maxLength = 120;
    product.disabled = busy;
    product.addEventListener('input', () => setPosition(position.id, { product: product.value }));
    product.addEventListener('change', () => {
      const suggestion = suggestReceiptCategory(ctx.getData(), product.value, draft.direction);
      if (suggestion?.categoryId && !position.categoryIds.length) {
        setPosition(position.id, { categoryIds: [suggestion.categoryId, ...(suggestion.categoryIds ?? [])] });
        render();
      }
    });
    field(grid, 'Produkt', product);

    const original = el('input');
    original.type = 'text';
    original.value = position.originalName;
    original.maxLength = 200;
    original.disabled = busy;
    original.addEventListener('input', () => setPosition(position.id, { originalName: original.value }));
    field(grid, 'Originaltext auf dem Beleg', original);

    const amount = el('input');
    amount.type = 'text';
    amount.value = position.amount;
    amount.placeholder = '1,29';
    amount.disabled = busy;
    amount.addEventListener('input', () => setPosition(position.id, { amount: amount.value }));
    field(grid, 'Betrag in Euro', amount);

    const qty = el('input');
    qty.type = 'text';
    qty.value = position.qty;
    qty.placeholder = '1';
    qty.disabled = busy;
    qty.addEventListener('input', () => setPosition(position.id, { qty: qty.value }));
    field(grid, 'Menge (optional)', qty);
    row.append(grid);

    const flags = el('div', undefined, 'stack');
    row.append(el('h4', 'Kategorien'));
    categoryFlags({
      parent: flags,
      ctx,
      categories: leafCategories(data, draft.direction),
      selected: position.categoryIds,
      type: draft.direction,
      busy,
      onChange: ids => { setPosition(position.id, { categoryIds: ids }); render(); },
    });
    row.append(flags);

    const actions = el('div', undefined, 'row');
    const removeButton = button('Position entfernen', () => {
      draft = { ...draft, positions: draft.positions.filter(row2 => row2.id !== position.id) };
      render();
    });
    removeButton.disabled = busy;
    actions.append(removeButton);
    row.append(actions);
    return row;
  }

  function renderReview(root, data) {
    const panel = el('section', undefined, 'panel stack');
    panel.append(el('h3', 'Beleg pruefen'));
    panel.append(el('p', 'Buchungsart: ' + DIRECTION_LABELS[draft.direction] + ' — jede Position wird eine '
      + (draft.direction === 'income' ? 'Einnahme' : 'Ausgabe') + '.', 'muted'));
    const positions = draft.positions;
    const table = el('table');
    const head = el('tr');
    for (const label of ['Produkt', 'Originaltext', 'Kategorie', 'Betrag']) head.append(el('th', label));
    table.append(head);
    let sum = 0;
    for (const position of positions) {
      let cents = 0;
      try { cents = parseEuroCents(position.amount); } catch { cents = 0; }
      sum += cents;
      const line = el('tr');
      line.append(el('td', position.product));
      line.append(el('td', position.originalName || '-'));
      const categoryName = data.ledger.categories.find(row => row.id === position.categoryIds[0])?.name ?? 'fehlt';
      line.append(el('td', categoryName));
      line.append(el('td', euroText(cents)));
      table.append(line);
    }
    panel.append(table);
    const total = (() => { try { return parseEuroCents(draft.total); } catch { return 0; } })();
    const difference = sum - total;
    const check = el('p', 'Summe der Positionen: ' + euroText(sum) + ' · Belegsumme: ' + euroText(total)
      + ' · Abweichung: ' + euroText(difference), difference === 0 ? 'muted' : 'error');
    panel.append(check);
    if (difference !== 0) {
      const hint = el('p', 'Die Abweichung ist kein Fehler: Rundung, Rabatt oder Gutschrift. Bitte kurz pruefen, dann buchen.', 'muted');
      panel.append(hint);
    }
    const grid = el('div', undefined, 'filter-grid');
    const account = el('select');
    account.disabled = busy;
    for (const row of data.ledger.accounts.filter(row2 => !row2.archived)) {
      const option = el('option', row.name);
      option.value = row.id;
      account.append(option);
    }
    account.value = activeAccountId(data);
    account.addEventListener('change', () => setDraft({ accountId: account.value }));
    field(grid, 'Konto', account);

    const direction = el('select');
    direction.disabled = busy;
    for (const value of ['expense', 'income']) {
      const option = el('option', DIRECTION_LABELS[value]);
      option.value = value;
      direction.append(option);
    }
    direction.value = draft.direction;
    direction.addEventListener('change', () => {
      const next = direction.value === 'income' ? 'income' : 'expense';
      setDraft({ direction: next, positions: refitCategories(data, next, draft.positions) });
      render();
    });
    field(grid, 'Buchungsart', direction);
    panel.append(grid);

    const actions = el('div', undefined, 'row');
    const bookButton = button(busy ? 'Bucht …' : 'Buchen', () => book(), 'primary');
    bookButton.disabled = busy;
    const back = button('Zurueck zum Erfassen', () => { mode = 'form'; review = null; render(); });
    back.disabled = busy;
    actions.append(bookButton, back);
    panel.append(actions);
    root.append(panel);
  }

  function renderForm(root, data) {
    const list = el('section', undefined, 'panel stack');
    list.append(el('h3', 'Belege im Bestand'));
    const receipts = receiptList(data);
    if (!receipts.length) list.append(el('p', 'Noch keine Belege erfasst.', 'muted'));
    if (receipts.length) {
      const table = el('table');
      const head = el('tr');
      for (const label of ['Datum', 'Laden', 'Art', 'Summe', 'Positionen', 'Status', 'Aktionen']) head.append(el('th', label));
      table.append(head);
      for (const receipt of receipts) {
        const booked = isReceiptBooked(data, receipt);
        const line = el('tr');
        line.append(el('td', receipt.date));
        line.append(el('td', receipt.store));
        line.append(el('td', receipt.direction === 'income' ? 'Einnahme' : 'Ausgabe'));
        line.append(el('td', euroText(receipt.totalCents)));
        line.append(el('td', String(receipt.positions.length)));
        line.append(el('td', booked ? 'gebucht' : 'offen'));
        const actions = el('td', undefined, 'row');
        if (!booked) {
          const reviewButton = button('Pruefen und buchen', () => startReview(receipt.id));
          reviewButton.disabled = busy;
          actions.append(reviewButton);
          const removeButton = button('Beleg entfernen', () => remove(receipt.id));
          removeButton.disabled = busy;
          actions.append(removeButton);
        } else {
          const undoButton = button(undoArmed === receipt.id ? 'Ja, zuruecknehmen' : 'Buchung zuruecknehmen', () => {
            if (undoArmed !== receipt.id) { undoArmed = receipt.id; render(); return; }
            undo(receipt.id);
          });
          undoButton.disabled = busy;
          actions.append(undoButton);
        }
        line.append(actions);
        table.append(line);
      }
      list.append(table);
    }
    root.append(list);

    const create = el('section', undefined, 'panel stack');
    create.append(el('h3', 'Neuen Beleg erfassen'));
    const grid = el('div', undefined, 'filter-grid');
    const date = el('input');
    date.type = 'date';
    date.value = draft.date;
    date.disabled = busy;
    date.addEventListener('input', () => setDraft({ date: date.value }));
    field(grid, 'Belegdatum', date);

    const store = el('input');
    store.type = 'text';
    store.value = draft.store;
    store.maxLength = 120;
    store.placeholder = 'Lidl';
    store.disabled = busy;
    store.addEventListener('input', () => setDraft({ store: store.value }));
    field(grid, 'Laden', store);

    const total = el('input');
    total.type = 'text';
    total.value = draft.total;
    total.placeholder = '23,45';
    total.disabled = busy;
    total.addEventListener('input', () => setDraft({ total: total.value }));
    field(grid, 'Belegsumme in Euro', total);

    const source = el('select');
    source.disabled = busy;
    for (const value of ['manual', 'file', 'camera']) {
      const option = el('option', SOURCE_LABELS[value]);
      option.value = value;
      source.append(option);
    }
    source.value = draft.source;
    source.addEventListener('change', () => setDraft({ source: source.value }));
    field(grid, 'Herkunft', source);

    const direction = el('select');
    direction.disabled = busy;
    for (const value of ['expense', 'income']) {
      const option = el('option', DIRECTION_LABELS[value]);
      option.value = value;
      direction.append(option);
    }
    direction.value = draft.direction;
    direction.addEventListener('change', () => {
      const next = direction.value === 'income' ? 'income' : 'expense';
      setDraft({ direction: next, positions: refitCategories(data, next, draft.positions) });
      render();
    });
    field(grid, 'Buchungsart', direction);
    create.append(grid);
    create.append(el('p', 'Die Buchungsart erkennt die App beim Scannen von Belegen. Sie laesst sich hier wechseln.', 'muted'));

    const positions = el('div', undefined, 'stack');
    for (const [index, position] of draft.positions.entries()) positions.append(renderPositionRow(data, position, index));
    create.append(positions);
    const imageActions = el('div', undefined, 'row');
    const pick = button('Belegbild wählen …', () => pickImage(), 'primary');
    pick.disabled = busy;
    const keyButton = button('Claude API-Key und Modell', () => setKey());
    keyButton.disabled = busy;
    imageActions.append(pick, keyButton);
    create.append(imageActions);
    create.append(el('p', keyState?.hasKey
      ? 'API-Key hinterlegt. Modell: ' + (keyState.model || 'unbekannt')
        + '. Belege werden beim Klicken auf „Belegbild wählen" ausgewertet.'
      : 'Für die Auswertung der Belege wird ein Claude API-Key benötigt (Keychain, nur auf diesem Gerät).',
      'muted'));
    const actions = el('div', undefined, 'row');
    const add = button('+ Position hinzufuegen', () => {
      draft = { ...draft, positions: [...draft.positions, newPosition(data, '', draft.direction)] };
      render();
    });
    add.disabled = busy;
    const reviewButton = button('Beleg pruefen', () => startReview(null), 'primary');
    reviewButton.disabled = busy;
    actions.append(add, reviewButton);
    create.append(actions);
    root.append(create);
  }

  /// Das Ergebnis der nativen Auswertung fuellt den Belegentwurf: Laden, Summe
  /// und jede Position mit ihrer Kategorie (Vorschlag aus der Auswertung oder
  /// aus frueheren Buchungen).
  /// Ist im Entwurf schon ein Beleg? Dann darf ein neuer Beleg ihn nicht
  /// ueberschreiben - er wartet, bis der erste gebucht oder verworfen ist.
  const entwurfBelegt = () => draft.positions.length > 0 || Boolean(draft.store) || Boolean(draft.total);

  function applyExtraction(payload, source) {
    // Ist schon ein Beleg im Entwurf, wartet der naechste. So geht kein
    // Beleg verloren, wenn mehrere ankommen.
    if (entwurfBelegt()) {
      wartendeBelege.push(payload);
      render();
      return;
    }
    anwenden(payload, source);
  }

  /// Der naechste wartende Beleg uebernimmt den Entwurf. Der bisherige
  /// Entwurf ist gebucht oder verworfen - er wird nicht mitgenommen.
  function uebernehmenAusDerWarteschlange() {
    if (!wartendeBelege.length) return;
    const naechster = wartendeBelege.shift();
    draft = { date: ctx.today(), store: '', total: '', source: 'manual', accountId: '', positions: [] };
    anwenden(naechster, 'camera');
  }

  function anwenden(payload, source) {
    const data = ctx.getData();
    // Die erkannte Buchungsart: eine Ausgangsrechnung ist eine Einnahme.
    const direction = payload?.direction === 'income' ? 'income' : 'expense';
    const categories = leafCategories(data, direction);
    const byName = new Map(categories.map(row => [row.name.trim().toLowerCase(), row.id]));
    const positions = (payload?.positions ?? []).map(row => {
      const hint = typeof row.categoryHint === 'string' ? row.categoryHint.trim().toLowerCase() : '';
      const learned = suggestReceiptCategory(data, row.product, direction);
      const categoryId = byName.get(hint) ?? learned?.categoryId ?? categories[0]?.id ?? '';
      const flags = (learned?.categoryIds ?? []).filter(flag => flag !== categoryId);
      return {
        id: uuid(),
        product: String(row.product ?? '').trim(),
        originalName: String(row.originalName ?? '').trim(),
        amount: (Number(row.amountCents ?? 0) / 100).toFixed(2).replace('.', ','),
        qty: row.quantity === undefined ? '' : String(row.quantity),
        categoryIds: categoryId ? [categoryId, ...flags] : [],
      };
    });
    if (!positions.length) {
      ctx.notify('Auf dem Beleg wurde keine Position gelesen.', 'error');
      return;
    }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date ?? '')) ? payload.date : ctx.today();
    setDraft({
      date,
      store: String(payload.store ?? '').trim(),
      total: payload.totalCents === undefined ? '' : (Number(payload.totalCents) / 100).toFixed(2).replace('.', ','),
      source: source === 'file' ? 'file' : 'camera',
      direction,
      positions,
    });
    ctx.notify('Beleg gelesen: ' + positions.length + ' Positionen · ' + DIRECTION_LABELS[direction]
      + '. Bitte pruefen und buchen.', 'success');
    render();
  }

  /// Bild aus dem Dateidialog der Mac-App holen und auswerten lassen.
  async function pickImage() {
    if (busy) return;
    error = '';
    try {
      const payload = await ctx.nativeRequest('receipt.pickImage', null);
      if (payload) applyExtraction(payload, 'file');
    } catch (cause) {
      if (cause?.code === 'USER_CANCELLED') return;
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
      if (alive) render();
    }
  }

  /// Den API-Key im nativen Fenster hinterlegen (die Keychain der Mac-App).
  async function setKey() {
    if (busy) return;
    try {
      await ctx.nativeRequest('receipt.setKey', null);
      try { keyState = await ctx.nativeRequest('receipt.keyStatus', null); }
      catch { keyState = { hasKey: true }; }
      ctx.notify('API-Key in der Keychain gespeichert.', 'success');
    } catch (cause) {
      if (cause?.code === 'USER_CANCELLED') return;
      ctx.notify(cause.message || String(cause), 'error');
      return;
    }
    if (alive) render();
  }

  async function loadKeyState() {
    try {
      keyState = await ctx.nativeRequest('receipt.keyStatus', null);
    } catch {
      keyState = null;
    }
    if (alive) render();
  }

  // Der PIN des Mac: sechs Ziffern fuer die direkte Verbindung.
  async function loadPairing() {
    try {
      pairing = await ctx.nativeRequest('receipt.pairing', null);
    } catch {
      pairing = null;
    }
    if (alive) render();
  }

  function render() {
    if (!alive) return;
    const data = ctx.getData();
    const root = el('section', undefined, 'stack');
    root.append(el('h2', 'Belege', 'screen-title'));
    root.append(el('p', 'Kassenbeleg erfassen: jede Position wird eine eigene Buchung mit Produkt, Kategorie und Laden. Gebucht wird erst nach der Pruefung.', 'muted'));
    if (error) { const node = el('p', error, 'error'); node.setAttribute('role', 'alert'); root.append(node); }
    if (wartendeBelege.length) {
      root.append(el('p', wartendeBelege.length === 1
        ? '1 Beleg wartet auf der Pruefung — er erscheint, sobald dieser Beleg gebucht oder verworfen ist.'
        : wartendeBelege.length + ' Belege warten auf der Pruefung — sie erscheinen, sobald dieser Beleg gebucht oder verworfen ist.', 'muted'));
    }
    if (mode === 'review') renderReview(root, data);
    else renderForm(root, data);

    const summary = summarizeReceipts(data, {});
    const evaluation = el('section', undefined, 'panel stack');
    evaluation.append(el('h3', 'Auswertung der Belege'));
    evaluation.append(el('p', 'Buchungen aus Belegen: ' + summary.totals.bookings
      + ' · Ausgaben: ' + euroText(summary.totals.expenseCents)
      + ' · Einnahmen: ' + euroText(summary.totals.incomeCents), 'muted'));
    if (summary.products.length) {
      const table = el('table');
      const head = el('tr');
      for (const label of ['Produkt', 'Buchungen', 'Summe']) head.append(el('th', label));
      table.append(head);
      for (const product of summary.products) {
        const line = el('tr');
        line.append(el('td', product.product));
        line.append(el('td', String(product.count)));
        line.append(el('td', euroText(product.amountCents)));
        table.append(line);
      }
      evaluation.append(table);
    }
    if (summary.categories.length) {
      const table = el('table');
      const head = el('tr');
      for (const label of ['Kategorie', 'Buchungen', 'Summe']) head.append(el('th', label));
      table.append(head);
      for (const category of summary.categories) {
        const line = el('tr');
        line.append(el('td', category.name));
        line.append(el('td', String(category.count)));
        line.append(el('td', euroText(category.amountCents)));
        table.append(line);
      }
      evaluation.append(table);
    }
    root.append(evaluation);

    // Der Weg zum iPhone ohne Suche im Netz: der PIN wird am iPhone
    // eingetragen, danach verbindet sich das iPhone von selbst.
    const verbindung = el('section', undefined, 'panel stack');
    verbindung.append(el('h3', 'iPhone verbinden'));
    if (pairing && pairing.pin) {
      verbindung.append(el('p', 'Dieser PIN verbindet das iPhone direkt mit diesem Mac — ohne Suche im Netz. Am iPhone die Leiste antippen und den PIN eintragen; danach bleibt er gemerkt.', 'muted'));
      verbindung.append(el('p', pairing.pin, 'code'));
      verbindung.append(button('PIN kopieren', async () => {
        try {
          await navigator.clipboard.writeText(pairing.pin);
          ctx.notify('Der PIN liegt in der Zwischenablage.', 'success');
        } catch {
          ctx.notify('Der PIN konnte nicht kopiert werden — bitte von Hand abtippen.', 'error');
        }
      }));
    } else {
      verbindung.append(el('p', 'Der PIN wird nur in der Mac-App angezeigt.', 'muted'));
    }
    root.append(verbindung);

    container.replaceChildren(root);
  }

  const unsubscribe = ctx.subscribe(render);
  render();
  loadKeyState();
  loadPairing();
  // Belege, die eintrafen, als dieser Bereich nicht offen war, gehen nicht
  // verloren: sie werden jetzt gezeigt.
  const nachgeholt = takeNativeEvents('receipt');
  if (nachgeholt.length) {
    wartendeBelege = nachgeholt;
    applyExtraction(wartendeBelege.shift(), 'camera');
  }
  const nachgeholterFehler = takeNativeEvents('receiptError')[0];
  if (nachgeholterFehler) {
    error = nachgeholterFehler?.message ?? 'Die Belegauswertung ist fehlgeschlagen.';
    ctx.notify(error, 'error');
    render();
  }
  return () => { alive = false; unsubscribe?.(); offReceipt?.(); offReceiptError?.(); container.replaceChildren(); };
}
