// Bereich "Belege": Kassenbelege erfassen, pruefen und buchen.
//
// Jede Position eines Belegs wird eine eigene Buchung mit Produkt, Kategorie
// und Laden. Gebucht wird erst nach dem Pruefbildschirm und nur mit einem
// bestaetigten Konto. Geschrieben wird ueber den Kontext der Shell.

import { euroText, parseEuroCents } from '../core/entries.mjs';
import {
  bookReceipt, createReceipt, findReceipt, isReceiptBooked,
  categoryForPurpose, receiptList, removeReceipt, suggestReceiptCategory, summarizeReceipts, undoReceiptBooking, updateReceipt,
} from '../core/receipts.mjs';
import {
  allStoreTypes, defaultCategoryFor, findMerchant, findProduct, learnProducts, upsertMerchant,
} from '../core/catalog.mjs';
import { isCoicopCode } from '../core/coicop.mjs';
import { categoryFlags } from './category-flags.mjs';
import { categoryPicker } from './category-picker.mjs';
import { onNativeEvent, takeNativeEvents } from './native-events.mjs';

const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
const button = (text, action, cls) => { const node = el('button', text, cls); node.type = 'button'; node.addEventListener('click', action); return node; };
const field = (parent, text, control) => { const label = el('label'); label.append(el('span', text), control); parent.append(label); return control; };
const uuid = () => globalThis.crypto?.randomUUID?.() ?? 'receipt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);

const SOURCE_LABELS = { manual: 'Manuell erfasst', file: 'Foto-Datei', camera: 'Kameraaufnahme' };
// Die Buchungsart: eine Eingangsrechnung ist eine Ausgabe, eine Ausgangsrechnung eine Einnahme.
const DIRECTION_LABELS = { expense: 'Eingangsrechnung (Ausgabe)', income: 'Ausgangsrechnung (Einnahme)' };

// KI-Zahlen werden nur als sichere ganze Cent-Betraege uebernommen.
const centsText = value => Number.isSafeInteger(value) ? (value / 100).toFixed(2).replace('.', ',') : '';
const bildname = imageRef => String(imageRef ?? '').split('/').pop() || String(imageRef ?? '');

const leafCategories = (data, type = 'expense') => {
  const parents = new Set(data.ledger.categories.map(row => row.parentId).filter(Boolean));
  const wanted = type === 'income' ? 'income' : 'expense';
  return data.ledger.categories.filter(row => !row.archived && !parents.has(row.id)
    && (row.type === wanted || row.type === 'both'));
};

// Gleiche Produkte auf einem Bon: Name ohne Rand, Gross-/Kleinschreibung und Mehrfach-Leerzeichen.
const normName = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const groupKey = position => normName(position.product) || 'id:' + position.id;

/// Fasst gleiche Produkte zusammen: je Gruppe der erste Eintrag zuerst, die
/// Reihenfolge des Bons bleibt erhalten. Jede Position bleibt in `items`.
export function groupPositions(positions) {
  const groups = new Map();
  for (const position of positions) {
    const key = groupKey(position);
    if (!groups.has(key)) groups.set(key, { key, items: [] });
    groups.get(key).items.push(position);
  }
  return [...groups.values()];
}

/// Alle gleichen Positionen bekommen die Kategorien der ersten der Gruppe.
const vereinheitlichen = positions => {
  const first = new Map();
  for (const position of positions) if (!first.has(groupKey(position))) first.set(groupKey(position), position.categoryIds);
  const source = new Map();
  for (const position of positions) if (!source.has(groupKey(position))) source.set(groupKey(position), position.categorySource);
  return positions.map(position => {
    const out = { ...position, categoryIds: [...first.get(groupKey(position))] };
    const origin = source.get(groupKey(position));
    if (origin) out.categorySource = origin; else delete out.categorySource;
    return out;
  });
};

// Zusatzfelder (Feldvertrag B1): optional, nur gesetzte Werte werden uebernommen.
const BELEG_FELDER = ['time', 'address', 'paymentMethod', 'receiptNumber', 'vatCents', 'discountCents', 'depositCents'];
const POSITION_FELDER = ['unit', 'vatRatePercent', 'discountCents'];
const gesetzt = value => value !== undefined && value !== null && value !== '';
const pickFelder = (source, keys) => {
  const out = {};
  for (const key of keys) if (gesetzt(source?.[key])) out[key] = source[key];
  return out;
};
const positionDetails = source => {
  const out = pickFelder(source, POSITION_FELDER);
  if (source?.isDeposit === true) out.isDeposit = true;
  if (isCoicopCode(source?.coicop)) out.coicop = source.coicop;
  return out;
};
const PAYMENT_LABELS = { cash: 'Bar', card: 'Karte', other: 'Sonstige' };

/// Schlichte Infozeilen fuer den Pruefkopf: Uhrzeit, Zahlart, Anschrift, Bon-Nr.
/// und (zweite Zeile) MwSt./Rabatt/Pfand. Leere Liste, wenn nichts bekannt ist.
export function receiptMetaLines(meta) {
  const m = meta ?? {};
  const first = [];
  if (gesetzt(m.time)) first.push(String(m.time));
  if (gesetzt(m.paymentMethod)) first.push(PAYMENT_LABELS[m.paymentMethod] ?? String(m.paymentMethod));
  if (gesetzt(m.address)) first.push(String(m.address));
  if (gesetzt(m.receiptNumber)) first.push('Bon-Nr. ' + m.receiptNumber);
  const second = [];
  if (Number.isSafeInteger(m.vatCents)) second.push('MwSt. ' + euroText(m.vatCents));
  if (Number.isSafeInteger(m.discountCents)) second.push('Rabatt ' + euroText(m.discountCents));
  if (Number.isSafeInteger(m.depositCents)) second.push('Pfand ' + euroText(m.depositCents));
  return [first.join(' · '), second.join(' · ')].filter(Boolean);
}

const newPosition = (data, product = '', direction = 'expense') => {
  const suggestion = suggestReceiptCategory(data, product, direction);
  const categories = leafCategories(data, direction);
  return {
    id: uuid(),
    product,
    originalName: '',
    amount: '',
    qty: '',
    categorySource: suggestion?.categoryId ? 'learned' : 'default',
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
  const leererEntwurf = () => ({ date: ctx.today(), store: '', total: '', source: 'manual', direction: 'expense', accountId: '', imageRef: '', meta: {}, storeTypeId: '', positions: [] });
  let draft = leererEntwurf();
  let review = null;
  let undoArmed = '';
  let verwerfenArmed = false;
  let ausblendenArmed = '';
  // Laeuft gerade eine Belegauswertung (Bild waehlen oder Auswerten)?
  let auswertend = false;
  let keyState = null;
  // Der Code, mit dem sich das iPhone direkt mit diesem Mac verbindet.
  let pairing = null;
  // Der dauerhafte Eingang am Mac: ausgewertete Belege warten dort, bis sie
  // gebucht oder verworfen sind - auch wenn dieser Bereich nicht offen ist.
  let inbox = { entries: [], unextracted: [] };
  let inboxSeq = 0;
  // Ausgewertete Belege ohne lesbare Position: sie bleiben im Eingang.
  const unlesbar = new Set();
  // Rueckfall, falls der Eingang nicht erreichbar ist (kein nativer Host).
  let rueckfall = [];

  const offReceipt = onNativeEvent('receipt', payload => { einreihen(payload); });
  const offReceiptError = onNativeEvent('receiptError', detail => {
    error = detail?.message ?? 'Die Belegauswertung ist fehlgeschlagen.';
    ctx.notify(error, 'error');
    if (alive) render();
  });

  const centsOf = position => { try { return parseEuroCents(position.amount); } catch { return 0; } };
  // Gruppen, deren Einzelpositionen der Nutzer aufgeklappt hat (ueberlebt das Neuzeichnen).
  const offeneGruppen = new Set();
  // Zuletzt geaenderte Gruppe: wird nach dem Neuzeichnen kurz hervorgehoben (statt zu springen).
  let geaendert = null;
  const markChanged = ids => { geaendert = ids[0] ?? null; };
  const setGroupCategory = (ids, categoryIds, categorySource = 'user') => {
    markChanged(ids);
    draft = { ...draft, positions: draft.positions.map(row => ids.includes(row.id) ? { ...row, categoryIds: [...categoryIds], categorySource } : row) };
  };
  /// Vorgabe-Kategorie: die der Art des Geschaefts, sonst die erste passende.
  const vorgabeKategorie = (data, storeTypeId, direction) => {
    const allowed = leafCategories(data, direction);
    const fromType = storeTypeId ? defaultCategoryFor(data, storeTypeId) : null;
    if (fromType && allowed.some(row => row.id === fromType)) return fromType;
    return allowed[0]?.id ?? '';
  };
  /// Die Art wechselt: nur Positionen mit der alten Vorgabe werden neu vorbelegt.
  const setStoreType = (data, storeTypeId) => {
    const next = vorgabeKategorie(data, storeTypeId, draft.direction);
    draft = {
      ...draft, storeTypeId,
      positions: draft.positions.map(row => row.categorySource === 'default'
        ? { ...row, categoryIds: next ? [next] : [] } : row),
    };
  };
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
          imageRef: '',
          meta: pickFelder(receipt, BELEG_FELDER),
          direction: receipt.direction === 'income' ? 'income' : 'expense',
          storeTypeId: receipt.storeTypeId ?? findMerchant(data, receipt.store)?.storeTypeId ?? '',
          accountId: receipt.accountId ?? activeAccountId(data),
          positions: vereinheitlichen(receipt.positions.map(position => ({
            id: position.id,
            product: position.product,
            originalName: position.originalName ?? '',
            amount: (position.amountCents / 100).toFixed(2).replace('.', ','),
            qty: position.qty !== undefined ? String(position.qty) : '',
            ...positionDetails(position),
            categorySource: 'user',
            categoryIds: position.categoryId ? [position.categoryId, ...(position.categoryIds ?? [])] : [],
          }))),
        });
        review = { receiptId: existing };
      } else {
        if (!draft.positions.length) throw new Error('Bitte mindestens eine Position erfassen.');
        review = { receiptId: null };
        if (!draft.storeTypeId) {
          const known = findMerchant(data, draft.store);
          if (known?.storeTypeId) setStoreType(data, known.storeTypeId);
        }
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
    busy = true;
    error = '';
    render();
    try {
      const data = ctx.getData();
      const totalCents = parseEuroCents(draft.total);
      const positions = draft.positions.map(position => ({
        id: position.id,
        product: position.product.trim(),
        originalName: position.originalName.trim() || undefined,
        amountCents: parseEuroCents(position.amount),
        qty: position.qty.trim() ? Number(position.qty.replace(',', '.')) : undefined,
        ...positionDetails(position),
        categoryId: position.categoryIds[0],
        categoryIds: position.categoryIds.slice(1),
      }));
      const accountId = activeAccountId(data);
      if (!accountId) throw new Error('Bitte ein aktives Konto waehlen.');
      const payload = { date: draft.date, store: draft.store.trim(), totalCents, source: draft.source, direction: draft.direction, ...pickFelder(draft.meta, BELEG_FELDER), positions };
      let withReceipt;
      if (review?.receiptId) withReceipt = updateReceipt(data, review.receiptId, payload);
      else withReceipt = createReceipt(data, payload);
      const receiptId = review?.receiptId ?? withReceipt.receipts[withReceipt.receipts.length - 1].id;
      const booked = await bookReceipt(withReceipt, receiptId, { accountId });
      const imageRef = draft.imageRef;
      // Haendler und Produktstamm lernen, am Beleg merken: alles in einer Datenkette.
      const storeTypeId = draft.storeTypeId || undefined;
      const learnedMerchant = upsertMerchant(booked.data, { name: payload.store, storeTypeId, alias: payload.store });
      let finalData = learnProducts(learnedMerchant.data, learnedMerchant.merchant.id, positions);
      // createReceipt/updateReceipt reichen merchantId/storeTypeId nicht durch: hier am Beleg setzen.
      finalData = { ...finalData, receipts: finalData.receipts.map(row => row.id === receiptId
        ? { ...row, merchantId: learnedMerchant.merchant.id, ...(storeTypeId ? { storeTypeId } : {}) } : row) };
      await ctx.updateData(finalData);
      mode = 'form';
      review = null;
      verwerfenArmed = false;
      draft = leererEntwurf();
      ctx.notify('Beleg gebucht: ' + booked.bookings.length + ' Buchungen.', 'success');
      // Der Beleg ist erledigt: im Eingang abhaken (Fehler brechen nichts ab).
      if (imageRef) await dismissImage(imageRef);
      // Der naechste Beleg wartet schon - er wird sofort gezeigt.
      await naechsterAusDemEingang();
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

  /// Markiert ein Belegbild im Eingang als erledigt (loescht nichts). true bei Erfolg.
  async function dismissImage(imageRef) {
    try {
      await ctx.nativeRequest('receipt.dismiss', { imageRef });
      return true;
    } catch (cause) {
      error = cause?.message || String(cause);
      ctx.notify(error, 'error');
      return false;
    }
  }

  /// Entwurf verwerfen: im Eingang abhaken, Entwurf leeren, naechsten uebernehmen.
  async function verwerfen() {
    if (busy) return;
    busy = true;
    error = '';
    render();
    try {
      if (draft.imageRef && !(await dismissImage(draft.imageRef))) return;
      verwerfenArmed = false;
      mode = 'form';
      review = null;
      draft = leererEntwurf();
      ctx.notify('Entwurf verworfen.', 'success');
      await naechsterAusDemEingang();
    } finally {
      busy = false;
      if (alive) render();
    }
  }

  function verwerfenButton() {
    const node = button(verwerfenArmed ? 'Ja, verwerfen' : 'Entwurf verwerfen', () => {
      if (!verwerfenArmed) { verwerfenArmed = true; render(); return; }
      verwerfen();
    });
    node.disabled = busy;
    return node;
  }

  /// Ausgewerteten Beleg ohne Bild im Eingang ausblenden bzw. nachtraeglich auswerten.
  async function ausblenden(imageRef) {
    if (busy) return;
    busy = true;
    error = '';
    render();
    try {
      if (await dismissImage(imageRef)) { ausblendenArmed = ''; unlesbar.delete(imageRef); await loadInbox(); }
    } finally {
      busy = false;
      if (alive) render();
    }
  }

  async function auswerten(imageRef) {
    if (busy || auswertend) return;
    auswertend = true;
    error = '';
    render();
    try {
      const payload = await ctx.nativeRequest('receipt.extract', { imageRef });
      await einreihen(payload ?? { imageRef });
    } catch (cause) {
      error = cause?.message || String(cause);
      ctx.notify(error, 'error');
    } finally {
      auswertend = false;
      if (alive) render();
    }
  }

  /// Beschriftete Felder fuer Betrag und Menge einer einzelnen Position.
  function positionFelder(parent, position) {
    const grid = el('div', undefined, 'filter-grid');
    const amount = el('input');
    amount.type = 'text';
    amount.value = position.amount;
    amount.placeholder = '1,29';
    amount.disabled = busy;
    amount.addEventListener('input', () => setPosition(position.id, { amount: amount.value }));
    field(grid, 'Betrag in Euro', amount);
    if (position.unsicher && !position.amount.trim()) amount.setAttribute('aria-invalid', 'true');

    const qty = el('input');
    qty.type = 'text';
    qty.value = position.qty;
    qty.placeholder = '1';
    qty.disabled = busy;
    qty.addEventListener('input', () => setPosition(position.id, { qty: qty.value }));
    field(grid, 'Menge (optional)', qty);
    parent.append(grid);
  }

  /// Eine Zeile der Pruefansicht: alle gleichen Produkte des Bons in einer
  /// Gruppe. Produkt, Kategorie und Originaltext gelten fuer die ganze Gruppe,
  /// jede Position behaelt aber ihren eigenen Betrag und wird einzeln gebucht.
  function renderPositionRow(data, group, index) {
    const items = group.items;
    const first = items[0];
    const ids = items.map(item => item.id);
    const many = items.length > 1;
    const sumCents = items.reduce((sum, item) => sum + centsOf(item), 0);
    const unsicher = items.some(item => item.unsicher && !item.amount.trim());
    const hervorgehoben = geaendert !== null && ids.includes(geaendert);
    const row = el('section', undefined, 'panel stack rcv-row' + (unsicher ? ' rcv-unsure' : '') + (hervorgehoben ? ' just-changed' : ''));
    if (hervorgehoben) {
      geaendert = null;
      const timer = setTimeout(() => { row.className = row.className.split(' ').filter(name => name !== 'just-changed').join(' '); }, 1500);
      timer.unref?.();
    }
    row.setAttribute('aria-label', 'Position ' + (index + 1) + ': ' + (first.product || 'ohne Namen')
      + (many ? ', ' + items.length + ' gleiche Positionen' : ''));

    const head = el('div', undefined, 'rcv-head');
    head.append(el('span', String(index + 1), 'rcv-nr'));
    if (many) {
      const badge = el('span', '×' + items.length, 'rcv-count');
      badge.setAttribute('aria-label', items.length + ' gleiche Positionen');
      head.append(badge);
    }
    const sumText = many
      ? (items.every(item => centsOf(item) === centsOf(first) && centsOf(first) > 0)
        ? items.length + ' × ' + euroText(centsOf(first)) + ' = ' + euroText(sumCents)
        : 'Summe ' + euroText(sumCents))
      : euroText(sumCents);
    head.append(el('span', sumText, 'rcv-sum'));
    row.append(head);

    const grid = el('div', undefined, 'filter-grid');
    const product = el('input');
    product.type = 'text';
    product.value = first.product;
    product.maxLength = 120;
    product.disabled = busy;
    product.addEventListener('input', () => {
      draft = { ...draft, positions: draft.positions.map(item => ids.includes(item.id) ? { ...item, product: product.value } : item) };
    });
    product.addEventListener('change', () => {
      const suggestion = suggestReceiptCategory(ctx.getData(), product.value, draft.direction);
      if (suggestion?.categoryId && !first.categoryIds.length) {
        setGroupCategory(ids, [suggestion.categoryId, ...(suggestion.categoryIds ?? [])], 'learned');
        render();
      }
    });
    field(grid, 'Produkt', product);

    // Der Text, wie er auf dem Bon steht: zum Pruefen und Korrigieren.
    const original = el('input');
    original.type = 'text';
    original.value = first.originalName;
    original.maxLength = 200;
    original.placeholder = 'nicht gelesen';
    original.disabled = busy;
    original.className = 'rcv-original';
    original.addEventListener('input', () => setPosition(first.id, { originalName: original.value }));
    field(grid, 'Originaltext auf dem Beleg', original);
    row.append(grid);

    // Die Kategorie gilt fuer alle gleichen Positionen der Gruppe.
    const picker = el('div', undefined, 'rcv-category');
    categoryPicker({
      parent: picker,
      ctx,
      categories: leafCategories(data, draft.direction),
      value: first.categoryIds[0] ?? '',
      type: draft.direction,
      busy,
      label: 'Kategorie' + (many ? ' (gilt fuer alle ' + items.length + ')' : ''),
      onChange: id => {
        const rest = first.categoryIds.slice(1).filter(flag => flag !== id);
        setGroupCategory(ids, id ? [id, ...rest] : []);
        render();
      },
    });
    row.append(picker);

    // Weitere Kategorien (Flags) selten gebraucht: eingeklappt.
    const flagsBox = el('details', undefined, 'rcv-details');
    flagsBox.append(el('summary', 'Weitere Kategorien'));
    categoryFlags({
      parent: flagsBox,
      ctx,
      categories: leafCategories(data, draft.direction),
      selected: first.categoryIds,
      type: draft.direction,
      busy,
      onChange: next => { setGroupCategory(ids, next); render(); },
    });
    row.append(flagsBox);

    if (unsicher) {
      const warn = el('p', 'Der Betrag dieser Position wurde nicht sicher gelesen - bitte eintragen.', 'error rcv-warn');
      warn.setAttribute('role', 'alert');
      row.append(warn);
    }

    if (!many) {
      positionFelder(row, first);
    } else {
      // Einzelne Betraege einer Gruppe: eingeklappt, bei unsicheren Betraegen offen.
      const einzel = el('details', undefined, 'rcv-details');
      if (offeneGruppen.has(group.key) || unsicher) einzel.setAttribute('open', '');
      einzel.addEventListener('toggle', () => {
        if (einzel.open === undefined || einzel.open === '' || einzel.open === true) offeneGruppen.add(group.key);
        else offeneGruppen.delete(group.key);
      });
      einzel.append(el('summary', 'Einzelne Positionen bearbeiten (' + items.length + ')'));
      for (const [i, item] of items.entries()) {
        const part = el('div', undefined, 'rcv-part');
        part.append(el('p', 'Position ' + (i + 1) + ' dieser Gruppe'
          + (item.originalName && item !== first && item.originalName !== first.originalName ? ' · Bon: ' + item.originalName : ''), 'muted'));
        positionFelder(part, item);
        const removeOne = button('Diese Position entfernen', () => {
          draft = { ...draft, positions: draft.positions.filter(row2 => row2.id !== item.id) };
          render();
        });
        removeOne.disabled = busy;
        part.append(removeOne);
        einzel.append(part);
      }
      row.append(einzel);
    }

    const actions = el('div', undefined, 'row');
    const removeButton = button(many ? 'Alle ' + items.length + ' entfernen' : 'Position entfernen', () => {
      draft = { ...draft, positions: draft.positions.filter(row2 => !ids.includes(row2.id)) };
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
    for (const text of receiptMetaLines(draft.meta)) panel.append(el('p', text, 'muted rcv-meta'));
    const merchant = findMerchant(data, draft.store);
    if (draft.store.trim()) {
      panel.append(el('p', merchant ? 'Händler: ' + merchant.name + ' (bekannt)' : 'neuer Händler', 'muted rcv-merchant'));
    }
    const typeGrid = el('div', undefined, 'filter-grid');
    const typeSelect = el('select');
    typeSelect.disabled = busy;
    const none = el('option', 'nicht festgelegt');
    none.value = '';
    typeSelect.append(none);
    for (const type of allStoreTypes(data)) {
      const option = el('option', type.name);
      option.value = type.id;
      typeSelect.append(option);
    }
    typeSelect.value = draft.storeTypeId;
    typeSelect.addEventListener('change', () => { setStoreType(ctx.getData(), typeSelect.value); render(); });
    field(typeGrid, 'Art des Geschäfts', typeSelect);
    panel.append(typeGrid);
    const positions = draft.positions;
    const table = el('table');
    table.setAttribute('aria-label', 'Positionen des Belegs');
    const head = el('tr');
    for (const label of ['Produkt', 'Originaltext', 'Kategorie', 'Betrag']) head.append(el('th', label));
    table.append(head);
    let sum = 0;
    for (const position of positions) sum += centsOf(position);
    for (const group of groupPositions(positions)) {
      const first = group.items[0];
      const line = el('tr');
      line.append(el('td', first.product + (group.items.length > 1 ? ' ×' + group.items.length : '')));
      line.append(el('td', first.originalName || '-'));
      const categoryName = data.ledger.categories.find(row => row.id === first.categoryIds[0])?.name ?? 'fehlt';
      line.append(el('td', categoryName));
      line.append(el('td', euroText(group.items.reduce((acc, item) => acc + centsOf(item), 0))));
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

    const buchungsGruppen = new Set(positions.map(row => (row.categoryIds[0] ?? '') + '|' + row.categoryIds.slice(1).sort().join(',')));
    const nBuchungen = buchungsGruppen.size;
    panel.append(el('p', 'Wird als ' + nBuchungen + (nBuchungen === 1 ? ' Buchung' : ' Buchungen') + ' gebucht (je Kategorie).', 'muted rcv-booking-hint'));
    const actions = el('div', undefined, 'row');
    const bookButton = button(busy ? 'Bucht …' : 'Buchen', () => book(), 'primary');
    bookButton.disabled = busy;
    const back = button('Zurueck zum Erfassen', () => { mode = 'form'; review = null; render(); });
    back.disabled = busy;
    actions.append(bookButton, back);
    if (entwurfBelegt()) actions.append(verwerfenButton());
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
    const gruppen = groupPositions(draft.positions);
    if (draft.positions.length) {
      positions.append(el('p', draft.positions.length + ' Positionen' + (gruppen.length < draft.positions.length
        ? ' · zusammengefasst zu ' + gruppen.length + ' Zeilen (gleiche Produkte teilen sich die Kategorie, gebucht wird jede Position einzeln).'
        : '.'), 'muted'));
    }
    for (const [index, group] of gruppen.entries()) positions.append(renderPositionRow(data, group, index));
    create.append(positions);
    const imageActions = el('div', undefined, 'row');
    const pick = button('Belegbild wählen …', () => pickImage(), 'primary');
    pick.disabled = busy || auswertend;
    const keyButton = button('Claude API-Key und Modell', () => setKey());
    keyButton.disabled = busy || auswertend;
    imageActions.append(pick, keyButton);
    create.append(imageActions);
    if (auswertend) create.append(el('p', 'Beleg wird ausgewertet …', 'muted'));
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
    if (entwurfBelegt()) actions.append(verwerfenButton());
    create.append(actions);
    root.append(create);
  }

  /// Ist im Entwurf schon ein Beleg? Dann darf ein neuer Beleg ihn nicht
  /// ueberschreiben - er wartet, bis der erste gebucht oder verworfen ist.
  const entwurfBelegt = () => draft.positions.length > 0 || Boolean(draft.store) || Boolean(draft.total);

  /// Der Mac liefert einen Eingangseintrag als {imageRef, extractedAt, extraction};
  /// der Entwurf braucht die Auswertung flach mit imageRef.
  function flacherEintrag(row) {
    if (!row || typeof row !== 'object' || !row.extraction || typeof row.extraction !== 'object') return row;
    return { ...row.extraction, imageRef: row.imageRef, extractedAt: row.extractedAt };
  }

  /// Laedt den dauerhaften Eingang vom Mac. false, wenn er nicht erreichbar ist
  /// (dann bleibt der Eingang leer).
  async function loadInbox() {
    const seq = ++inboxSeq;
    let result = null;
    try { result = await ctx.nativeRequest('receipt.inbox', null); }
    catch { result = null; }
    if (seq !== inboxSeq) return result !== null && typeof result === 'object';
    const ok = Boolean(result) && typeof result === 'object';
    inbox = {
      entries: ok && Array.isArray(result.entries) ? result.entries.map(flacherEintrag) : [],
      unextracted: ok && Array.isArray(result.unextracted) ? result.unextracted : [],
    };
    // Was im Eingang liegt, kommt von dort - der Rueckfall haelt es nicht doppelt.
    if (ok) rueckfall = rueckfall.filter(row => !row?.imageRef);
    return ok;
  }

  /// Wartende ausgewertete Belege ohne den aktuellen Entwurf.
  const wartende = () => inbox.entries.filter(row => row?.imageRef !== draft.imageRef || !draft.imageRef)
    .filter(row => !unlesbar.has(row?.imageRef));

  /// Ist der Entwurf leer, uebernimmt der naechste Beleg aus dem Eingang (oder dem Rueckfall).
  function uebernehmenWennFrei() {
    if (entwurfBelegt()) return;
    const eintrag = wartende()[0];
    if (eintrag) { anwenden(eintrag, 'camera'); return; }
    if (rueckfall.length) anwenden(rueckfall.shift(), 'camera');
  }

  async function naechsterAusDemEingang() {
    await loadInbox();
    uebernehmenWennFrei();
  }

  /// Ein neu ausgewerteter Beleg: Eingang neu laden. Ist er dort nicht zu
  /// finden (Eingang nicht erreichbar), wird er ueber den Rueckfall gehalten.
  async function einreihen(payload) {
    const ok = await loadInbox();
    const imBestand = payload?.imageRef && inbox.entries.some(row => row?.imageRef === payload.imageRef);
    if (payload && (!ok || (payload.imageRef && !imBestand))) rueckfall.push(payload);
    uebernehmenWennFrei();
    if (alive) render();
  }

  /// Das Ergebnis der nativen Auswertung fuellt den Belegentwurf: Laden, Summe
  /// und jede Position mit ihrer Kategorie (Vorschlag aus der Auswertung oder
  /// aus frueheren Buchungen).
  function anwenden(payload, source) {
    const data = ctx.getData();
    // Die erkannte Buchungsart: eine Ausgangsrechnung ist eine Einnahme.
    const direction = payload?.direction === 'income' ? 'income' : 'expense';
    const categories = leafCategories(data, direction);
    const byName = new Map(categories.map(row => [row.name.trim().toLowerCase(), row.id]));
    const storeName = String(payload?.store ?? '').trim();
    const merchant = findMerchant(data, storeName);
    const proposed = allStoreTypes(data).some(type => type.id === payload?.storeType) ? payload.storeType : '';
    const storeTypeId = merchant?.storeTypeId ?? proposed ?? '';
    const vorgabe = vorgabeKategorie(data, storeTypeId, direction);
    const positions = vereinheitlichen((payload?.positions ?? []).map(row => {
      const hint = typeof row.categoryHint === 'string' ? row.categoryHint.trim().toLowerCase() : '';
      const originalName = String(row.originalName ?? '').trim();
      const stamm = merchant && originalName ? findProduct(data, merchant.id, originalName) : null;
      const learned = suggestReceiptCategory(data, stamm?.name || row.product, direction);
      const stammId = stamm?.categoryId && categories.some(c => c.id === stamm.categoryId) ? stamm.categoryId : '';
      const found = stammId || byName.get(hint) || learned?.categoryId || '';
      // Zweck-Vorschlag: nur, wenn nichts Gelerntes da ist, vor der Vorgabe der Geschaeftsart.
      const purposeId = found ? '' : (categoryForPurpose(data, row.coicop, direction) ?? '');
      const categoryId = found || purposeId || vorgabe;
      const flags = found ? (learned?.categoryIds ?? []).filter(flag => flag !== categoryId) : [];
      const amount = centsText(row.amountCents);
      return {
        id: uuid(),
        product: stamm?.name || String(row.product ?? '').trim(),
        originalName,
        categorySource: found ? 'learned' : (purposeId ? 'purpose' : 'default'),
        amount,
        unsicher: amount === '',
        qty: row.quantity === undefined ? '' : String(row.quantity),
        ...positionDetails(row),
        categoryIds: categoryId ? [categoryId, ...flags] : [],
      };
    }));
    if (!positions.length) {
      // Der Beleg geht nicht verloren: er bleibt im Eingang.
      if (payload?.imageRef) unlesbar.add(payload.imageRef);
      error = 'Auf dem Beleg wurde keine Position gelesen. Er bleibt im Eingang.';
      ctx.notify(error, 'error');
      if (alive) render();
      return;
    }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(payload.date ?? '')) ? payload.date : ctx.today();
    setDraft({
      date,
      store: String(payload.store ?? '').trim(),
      total: centsText(payload.totalCents),
      source: source === 'file' ? 'file' : 'camera',
      direction,
      accountId: '',
      imageRef: String(payload.imageRef ?? ''),
      meta: pickFelder(payload, BELEG_FELDER),
      storeTypeId,
      positions,
    });
    mode = 'form';
    review = null;
    verwerfenArmed = false;
    ctx.notify('Beleg gelesen: ' + positions.length + ' Positionen · ' + DIRECTION_LABELS[direction]
      + '. Bitte pruefen und buchen.', 'success');
    if (alive) render();
  }

  /// Bild aus dem Dateidialog der Mac-App holen und auswerten lassen.
  async function pickImage() {
    if (busy || auswertend) return;
    auswertend = true;
    error = '';
    render();
    try {
      const payload = await ctx.nativeRequest('receipt.pickImage', null);
      if (payload) await einreihen(payload);
    } catch (cause) {
      if (cause?.code !== 'USER_CANCELLED') {
        error = cause.message || String(cause);
        ctx.notify(error, 'error');
      }
    } finally {
      auswertend = false;
      if (alive) render();
    }
  }

  /// Den API-Key im nativen Fenster hinterlegen (die Keychain der Mac-App).
  async function setKey() {
    if (busy || auswertend) return;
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

  function eingangZeile(imageRef, onAuswerten) {
    const zeile = el('div', undefined, 'row');
    zeile.append(el('span', bildname(imageRef)));
    if (onAuswerten) {
      const run = button(auswertend ? 'Beleg wird ausgewertet …' : 'Auswerten', onAuswerten);
      run.disabled = busy || auswertend;
      zeile.append(run);
    }
    const hide = button(ausblendenArmed === imageRef ? 'Ja, ausblenden' : 'Ausblenden', () => {
      if (ausblendenArmed !== imageRef) { ausblendenArmed = imageRef; render(); return; }
      ausblenden(imageRef);
    });
    hide.disabled = busy || auswertend;
    zeile.append(hide);
    return zeile;
  }

  function render() {
    if (!alive) return;
    const data = ctx.getData();
    const root = el('section', undefined, 'stack');
    root.append(el('h2', 'Belege', 'screen-title'));
    root.append(el('p', 'Kassenbeleg erfassen: jede Position wird eine eigene Buchung mit Produkt, Kategorie und Laden. Gebucht wird erst nach der Pruefung.', 'muted'));
    if (error) { const node = el('p', error, 'error'); node.setAttribute('role', 'alert'); root.append(node); }
    const anzahl = wartende().length + rueckfall.length;
    if (anzahl) {
      root.append(el('p', anzahl === 1
        ? '1 Beleg wartet auf der Pruefung — er erscheint, sobald dieser Beleg gebucht oder verworfen ist.'
        : anzahl + ' Belege warten auf der Pruefung — sie erscheinen, sobald dieser Beleg gebucht oder verworfen ist.', 'muted'));
    }
    const ohnePosition = inbox.entries.filter(row => unlesbar.has(row?.imageRef));
    if (ohnePosition.length || inbox.unextracted.length) {
      const eingang = el('section', undefined, 'panel stack');
      if (ohnePosition.length) {
        eingang.append(el('h3', 'Ohne lesbare Position'));
        for (const row of ohnePosition) eingang.append(eingangZeile(row.imageRef, null));
      }
      if (inbox.unextracted.length) {
        eingang.append(el('h3', 'Noch nicht ausgewertet'));
        eingang.append(el('p', 'Auswerten schickt das Bild an die Claude API und loest einen kostenpflichtigen Aufruf aus.', 'muted'));
        for (const row of inbox.unextracted) eingang.append(eingangZeile(row.imageRef, () => auswerten(row.imageRef)));
      }
      root.append(eingang);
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

    // Neuzeichnen darf nicht nach oben springen: Scrollpositionen sichern und wiederherstellen.
    const scrolls = [];
    for (let node = container; node; node = node.parentNode) if (node.scrollTop) scrolls.push([node, node.scrollTop]);
    const seite = globalThis.document?.scrollingElement;
    if (seite?.scrollTop && !scrolls.some(([node]) => node === seite)) scrolls.push([seite, seite.scrollTop]);
    container.replaceChildren(root);
    for (const [node, top] of scrolls) node.scrollTop = top;
  }

  const unsubscribe = ctx.subscribe(render);
  render();
  loadKeyState();
  loadPairing();
  // Der Eingang liegt dauerhaft am Mac: beim Oeffnen neu laden, nichts geht
  // beim Bereichswechsel verloren. Ohne Eingang greift der Rueckfall.
  const nachgeholt = takeNativeEvents('receipt');
  rueckfall = nachgeholt;
  loadInbox().then(() => { uebernehmenWennFrei(); if (alive) render(); });
  const nachgeholterFehler = takeNativeEvents('receiptError')[0];
  if (nachgeholterFehler) {
    error = nachgeholterFehler?.message ?? 'Die Belegauswertung ist fehlgeschlagen.';
    ctx.notify(error, 'error');
    render();
  }
  return () => { alive = false; unsubscribe?.(); offReceipt?.(); offReceiptError?.(); container.replaceChildren(); };
}
