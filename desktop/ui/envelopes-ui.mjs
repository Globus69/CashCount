import { allocateToEnvelope, moveEnvelopeFunds, summarizeEnvelopes } from '../core/envelopes.mjs';

const euro = (cents) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cents / 100);
const newId = () => globalThis.crypto?.randomUUID?.() ?? `desktop-${Date.now()}-${Math.random().toString(36).slice(2)}`;

function parseEuro(value) {
  const clean = String(value).trim();
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(clean)) throw new Error('Bitte einen nichtnegativen Eurobetrag mit höchstens zwei Nachkommastellen eingeben.');
  const [whole, fraction = ''] = clean.replace(',', '.').split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) throw new Error('Der Betrag ist zu groß.');
  return cents;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  if (['button', 'input', 'select', 'label'].includes(tag)) node.style.fontSize = '1rem';
  if (['button', 'input', 'select'].includes(tag)) node.style.minHeight = '2.5rem';
  return node;
}

function append(parent, ...children) { for (const child of children) parent.appendChild(child); return parent; }
function labelled(label, control) { return append(el('label'), el('span', label), control); }
function input(type, value = '') { const node = el('input'); node.type = type; node.value = value; return node; }
function select(options, selected) {
  const node = el('select');
  for (const [value, label] of options) { const opt = el('option', label); opt.value = value; node.appendChild(opt); }
  if (selected !== undefined) node.value = selected;
  return node;
}
function button(text, fn) { const node = el('button', text); node.type = 'button'; node.addEventListener('click', fn); return node; }
function section(title) { return append(el('section'), el('h2', title)); }
function safeToday(ctx) {
  const day = ctx.today();
  if (typeof day !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(day)) throw new Error('Ungültiger lokaler Kalendertag.');
  return day;
}
function summary(data, ctx) { return summarizeEnvelopes(data, { asOfDate: safeToday(ctx) }); }
function covered(data, ctx) {
  const result = summary(data, ctx);
  if (!result.covered) throw new Error(`Zuweisung übersteigt gedecktes Geld um ${euro(result.fundingShortfallCents)}.`);
  return result;
}
function name(value) { const result = String(value).trim(); if (!result) throw new Error('Bitte einen Namen eingeben.'); return result; }
function clone(data) { return structuredClone(data); }
function currentMonth(ctx) { return safeToday(ctx).slice(0, 7); }
function checkCategories(data, bucketId, categoryIds, fieldKey) {
  const selected = new Set(categoryIds);
  for (const bucket of data.envelopes.buckets) {
    if (bucket.id !== bucketId && bucket.categoryIds.some((id) => selected.has(id))) {
      throw new FormFieldError('Eine Kategorie darf nur einem Umschlag zugeordnet sein.', fieldKey);
    }
  }
}
class FormFieldError extends Error {
  constructor(message, fieldKey) { super(message); this.fieldKey = fieldKey; }
}
function leafExpenses(data) {
  const parents = new Set(data.ledger.categories.map((cat) => cat.parentId).filter(Boolean));
  return data.ledger.categories.filter((cat) => (cat.type === 'expense' || cat.type === 'both') && !parents.has(cat.id));
}

/** Mounts the covered envelope screen into its own container only. */
export function mount(container, ctx) {
  if (!container || !ctx?.getData || !ctx?.updateData || !ctx?.today || !ctx?.subscribe) throw new TypeError('Umschlag-Screen benötigt den Shell-Kontext.');
  let disposed = false;
  let error = '';
  let errorField = '';
  let working = false;
  const drafts = new Map(); let skipCapture = false;
  const clearDrafts = () => { drafts.clear(); skipCapture = true; };
  async function commit(change, fieldKey) {
    if (working || disposed) return;
    working = true;
    error = '';
    errorField = '';
    try {
      const next = change(clone(ctx.getData()));
      await ctx.updateData(next);
      clearDrafts();
      ctx.notify?.('Umschlagbudget gespeichert.', 'success');
      render();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      errorField = cause instanceof FormFieldError ? cause.fieldKey : fieldKey;
      if (/^(allocation|move) exceeds covered funding balance$/.test(error)) {
        error = 'Zuweisung übersteigt gedecktes Geld. Bitte Betrag reduzieren oder Finanzierung prüfen.';
      }
      ctx.notify?.(error, 'error');
      render();
    } finally { working = false; }
  }
  function render() {
    if (disposed) return;
    const data = ctx.getData();
    const root = el('div'); root.className = 'envelopes-screen'; root.style.fontSize = '1rem'; root.style.lineHeight = '1.5';
    const fields = new Map();
    const track = (key, control) => { if (control) fields.set(key, control); return control; };
    append(root, el('h2', 'Gedecktes Umschlagbudget', 'screen-title'), el('p', 'Virtuelle Zuweisungen aus bereits vorhandenem Geld. Kontostände und Buchungen bleiben unverändert.'));
    const alert = el('p', error, 'form-error'); alert.setAttribute('role', 'alert'); root.appendChild(alert);
    const settings = data.envelopes.settings;
    const setup = section('Modus und Finanzierung');
    const accountBox = el('div');
    const accountChecks = data.ledger.accounts.map((account) => {
      const checkbox = input('checkbox'); checkbox.value = account.id;
      checkbox.checked = settings?.fundingAccountIds.includes(account.id) ?? false;
      accountBox.appendChild(labelled(account.name, checkbox));
      return checkbox;
    });
    track('accounts', accountChecks[0]);
    setup.appendChild(el('p', settings ? 'Umschläge sind aktiv.' : 'Umschläge sind deaktiviert. Zur Aktivierung mindestens ein Konto wählen.'));
    setup.appendChild(el('h3', 'Budgetrelevante Konten'));
    setup.appendChild(accountBox);
    const overdraft = select([['reject', 'Defizite hervorheben'], ['allowNegative', 'Negative Umschlagreste zulassen']], settings?.overdraft ?? 'reject');
    setup.appendChild(labelled('Überziehungsregel', overdraft));
    setup.appendChild(button(settings ? 'Konten und Regel speichern' : 'Umschläge aktivieren', () => commit((next) => {
      const fundingAccountIds = accountChecks.filter((box) => box.checked).map((box) => box.value);
      if (!fundingAccountIds.length) throw new Error('Mindestens ein Finanzierungskonto wählen.');
      next.envelopes.settings = { fundingAccountIds, overdraft: overdraft.value };
      covered(next, ctx);
      return next;
    }, 'accounts')));
    if (settings) {
      setup.appendChild(el('p', 'Beim Deaktivieren werden alle virtuellen Zuweisungen gelöscht. Umschläge und echte Konten bleiben erhalten.'));
      setup.appendChild(button('Zuweisungen löschen und deaktivieren', () => commit((next) => {
        next.envelopes.allocations = [];
        next.envelopes.settings = null;
        return next;
      })));
    }
    root.appendChild(setup);
    if (settings) {
      try {
        const result = summary(data, ctx);
        const totals = section('Deckung und Rest');
        const rows = [
          ['Echter Istbestand der gewählten Konten', result.balanceCents],
          ['Virtuell reserviert in Umschlägen', result.reservedCents],
          ['Noch unzugewiesen', result.unassignedCents],
          ['Umschlagdefizite', result.deficitCents],
        ];
        const list = el('dl');
        for (const [label, cents] of rows) append(list, el('dt', label), el('dd', euro(cents)));
        totals.appendChild(list);
        if (!result.covered) totals.appendChild(el('p', `Achtung: Reservierungen übersteigen vorhandenes Geld um ${euro(result.fundingShortfallCents)}.`, 'form-error'));
        if (result.deficitCents) totals.appendChild(el('p', `Umschläge mit negativem Rest: ${euro(result.deficitCents)}. Neue Ausgaben oder Transfers werden dadurch nicht gebucht.`, 'form-error'));
        if (result.warnings?.length) totals.appendChild(el('p', `Hinweis: ${result.warnings.length === 1 ? '1 Buchung' : result.warnings.length + ' Buchungen'} in Umschlag-Kategorien stammen von Konten außerhalb der gewählten Konten und werden hier nicht mitgerechnet.`, 'muted'));
        if (result.overdraftViolations?.length) totals.appendChild(el('p', `Defizit bei: ${result.overdraftViolations.map((id) => data.envelopes.buckets.find((b) => b.id === id)?.name ?? id).join(', ')}.`, 'form-error'));
        root.appendChild(totals);
      } catch (cause) { root.appendChild(el('p', `Auswertung nicht möglich: ${cause.message}`, 'form-error')); }
    }
    const buckets = section('Virtuelle Umschläge');
    const expenseCategories = leafExpenses(data);
    function categoryPicker(selected, currentId) {
      const box = el('div'); const checks = [];
      for (const cat of expenseCategories) {
        const owner = data.envelopes.buckets.find((bucket) => bucket.categoryIds.includes(cat.id));
        const checkbox = input('checkbox'); checkbox.value = cat.id; checkbox.checked = selected.includes(cat.id);
        if (owner && owner.id !== currentId) checkbox.disabled = true;
        box.appendChild(labelled(owner && owner.id !== currentId ? `${cat.name} (bereits zugeordnet)` : cat.name, checkbox));
        checks.push(checkbox);
      }
      return { box, checks, values: () => checks.filter((check) => check.checked).map((check) => check.value) };
    }
    const newBucketName = input('text'); newBucketName.placeholder = 'Name des Umschlags';
    const newCats = categoryPicker([], null);
    track('new-name', newBucketName);
    track('new-category', newCats.checks[0]);
    const availableGoals = data.goals.filter((goal) => !data.envelopes.buckets.some((bucket) => bucket.goalId === goal.id));
    const newGoal = select([['', 'Kein Ziel'], ...availableGoals.map((goal) => [goal.id, goal.name])]);
    append(buckets, labelled('Neuer Umschlag', newBucketName), newCats.box, labelled('Zielbezug (optional)', newGoal),
      button('Umschlag anlegen', () => commit((next) => {
        const bucketName = name(newBucketName.value);
        if (next.envelopes.buckets.some((b) => b.name.toLocaleLowerCase('de') === bucketName.toLocaleLowerCase('de'))) throw new Error('Dieser Umschlagname existiert bereits.');
        const categoryIds = newCats.values(); checkCategories(next, null, categoryIds, 'new-category');
        next.envelopes.buckets.push({ id: newId(), name: bucketName, categoryIds, ...(newGoal.value ? { goalId: newGoal.value } : {}) });
        return next;
      }, 'new-name')));
    for (const bucket of data.envelopes.buckets) {
      const row = el('article'); row.appendChild(el('h3', `${bucket.name}${bucket.archived ? ' (archiviert)' : ''}`));
      const bucketName = input('text', bucket.name);
      const cats = categoryPicker(bucket.categoryIds, bucket.id);
      track(`edit-name:${bucket.id}`, bucketName);
      track(`edit-category:${bucket.id}`, cats.checks.find((check) => !check.disabled));
      const goal = select([['', 'Kein Ziel'], ...data.goals.filter((item) => item.id === bucket.goalId || !data.envelopes.buckets.some((other) => other.goalId === item.id)).map((item) => [item.id, item.name])], bucket.goalId ?? '');
      append(row, labelled('Name', bucketName), cats.box, labelled('Zielbezug (optional)', goal),
        button('Änderungen speichern', () => commit((next) => {
          const updated = next.envelopes.buckets.find((item) => item.id === bucket.id);
          const newName = name(bucketName.value);
          if (next.envelopes.buckets.some((item) => item.id !== bucket.id && item.name.toLocaleLowerCase('de') === newName.toLocaleLowerCase('de'))) throw new Error('Dieser Umschlagname existiert bereits.');
          const categoryIds = cats.values(); checkCategories(next, bucket.id, categoryIds, `edit-category:${bucket.id}`);
          updated.name = newName; updated.categoryIds = categoryIds;
          if (goal.value) updated.goalId = goal.value; else delete updated.goalId;
          covered(next, ctx);
          return next;
        }, `edit-name:${bucket.id}`)),
        button(bucket.archived ? 'Wieder aktivieren' : 'Archivieren', () => commit((next) => {
          next.envelopes.buckets.find((item) => item.id === bucket.id).archived = !bucket.archived;
          return next;
        })));
      const hasAllocations = data.envelopes.allocations.some((a) => a.bucketId === bucket.id);
      if (!hasAllocations) row.appendChild(button('Umschlag löschen', () => commit((next) => {
        next.envelopes.buckets = next.envelopes.buckets.filter((item) => item.id !== bucket.id);
        return next;
      })));
      if (settings) {
        try {
          const item = summary(data, ctx).envelopes.find((result) => result.id === bucket.id);
          row.appendChild(el('p', `Zugewiesen ${euro(item.allocatedCents)} · Ausgabe ${euro(item.spentCents)} · Rest ${euro(item.remainingCents)}${item.deficitCents ? ` · Defizit ${euro(item.deficitCents)}` : ''}`));
        } catch { /* The visible summary above explains invalid imported data. */ }
      }
      buckets.appendChild(row);
    }
    buckets.appendChild(button('Ungespeicherte Eingaben verwerfen', () => { clearDrafts(); error = ''; render(); }));
    root.appendChild(buckets);
    if (settings) {
      const allocations = section('Geld zuweisen und verschieben');
      const active = data.envelopes.buckets.filter((b) => !b.archived);
      if (active.length) {
        const target = select(active.map((b) => [b.id, b.name]));
        const amount = input('text'); amount.inputMode = 'decimal'; amount.placeholder = 'z. B. 25,50';
        track('allocate', amount);
        append(allocations, labelled('Umschlag', target), labelled('Eurobetrag', amount),
          button('Jetzt zuweisen', () => commit((next) => allocateToEnvelope(next,
            { id: newId(), month: currentMonth(ctx), bucketId: target.value, amountCents: parseEuro(amount.value) },
            { asOfDate: safeToday(ctx) }), 'allocate')));
      }
      for (const allocation of data.envelopes.allocations) {
        const row = el('div');
        const bucket = data.envelopes.buckets.find((b) => b.id === allocation.bucketId);
        const value = input('text', (allocation.amountCents / 100).toFixed(2).replace('.', ',')); value.inputMode = 'decimal';
        track(`reduce:${allocation.id}`, value);
        append(row, el('span', `${allocation.month} · ${bucket?.name ?? allocation.bucketId}: `), labelled('Eurobetrag ändern', value),
          button('Zuweisung ändern', () => commit((next) => {
            next.envelopes.allocations.find((a) => a.id === allocation.id).amountCents = parseEuro(value.value);
            covered(next, ctx); return next;
          }, `reduce:${allocation.id}`)),
          button('Zuweisung entfernen', () => commit((next) => {
            next.envelopes.allocations = next.envelopes.allocations.filter((a) => a.id !== allocation.id);
            return next;
          })));
        if (active.some((b) => b.id !== allocation.bucketId)) {
          const destination = select(active.filter((b) => b.id !== allocation.bucketId).map((b) => [b.id, b.name]));
          const moveAmount = input('text'); moveAmount.inputMode = 'decimal'; moveAmount.placeholder = 'Eurobetrag';
          track(`move:${allocation.id}`, moveAmount);
          append(row, labelled('Zielumschlag', destination), labelled('Eurobetrag verschieben', moveAmount),
            button('Virtuell verschieben', () => commit((next) => moveEnvelopeFunds(next,
              allocation.id, destination.value, parseEuro(moveAmount.value), newId(),
              { asOfDate: safeToday(ctx) }), `move:${allocation.id}`)));
        }
        allocations.appendChild(row);
      }
      root.appendChild(allocations);
    }
    if (!skipCapture) captureInputs(container, drafts); skipCapture = false;
    let index = 0;
    const bindDrafts = (node) => {
      if (['input', 'select'].includes(node.tagName)) {
        const key = String(index++);
        if (drafts.has(key)) { if (node.type === 'checkbox') node.checked = drafts.get(key); else node.value = drafts.get(key); }
        const remember = () => drafts.set(key, node.type === 'checkbox' ? node.checked : node.value);
        node.addEventListener('input', remember); node.addEventListener('change', remember);
      }
      for (const child of node.children ?? []) bindDrafts(child);
    };
    bindDrafts(root);
    const affected = error ? fields.get(errorField) : undefined;
    if (affected) {
      const detail = el('span', error, 'form-error');
      detail.id = `envelope-field-error-${errorField.replace(/[^a-zA-Z0-9-]/g, '-')}`;
      affected.setAttribute('aria-invalid', 'true');
      affected.setAttribute('aria-describedby', detail.id);
      affected.parentNode.appendChild(detail);
    }
    container.replaceChildren(root);
    affected?.focus();
  }
  const unsubscribe = ctx.subscribe(() => render());
  render();
  return () => { disposed = true; unsubscribe?.(); container.replaceChildren(); };
}

function captureInputs(container, drafts) {
  let i = 0;
  const visit = node => {
    if (['input', 'select'].includes(node.tagName?.toLowerCase?.())) drafts.set(String(i++), node.type === 'checkbox' ? node.checked : node.value);
    for (const child of node.children ?? []) visit(child);
  }; visit(container);
}
