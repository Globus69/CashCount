import { detectStatement } from '../core/statements/index.mjs';
import { applyImportPlan, buildImportPlan } from '../core/import-plan.mjs';
import { importBatches, undoImport } from '../core/import-batch.mjs';
import { classifyRows, createRule, patternWorklist, summarizeClasses } from '../core/import-rules.mjs';
import { entryCategories } from '../core/entries.mjs';
import { categoryFlags } from './category-flags.mjs';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_PATTERNS = 120;

const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
const button = (text, action, cls) => { const node = el('button', text, cls); node.type = 'button'; node.addEventListener('click', action); return node; };
const field = (parent, text, control) => { const label = el('label'); label.append(el('span', text), control); parent.append(label); return control; };
const select = (options, value) => { const control = el('select'); for (const [id, text] of options) { const opt = el('option', text); opt.value = id; control.append(opt); } control.value = value; return control; };
const uuid = () => globalThis.crypto?.randomUUID?.() ?? `import-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const moneyText = (cents, currency) => {
  const value = (Number(cents ?? 0) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value} ${currency}`;
};

const CLASS_LABELS = {
  own: 'Eigenes Konto (Umbuchung)',
  outgoing: 'Zahlung an Dritte (Ausgabe)',
  incoming: 'Eingang von Dritten (Einnahme)',
  exchange: 'Währungstausch (nicht gebucht)',
  unclear: 'Nicht zuordenbar (Vorschau)',
  ignore: 'Ignoriert',
};

const TARGET_LABELS = [
  ['', 'Nicht festgelegt'],
  ['expense', 'Ausgabe'],
  ['income', 'Einnahme'],
  ['transfer', 'Umbuchung'],
  ['ignore', 'Ignorieren'],
];

export function mount(container, ctx) {
  let alive = true;
  let busy = false;
  let error = '';
  let fileName = '';
  let parsed = null;
  let rules = [];
  let accountId = '';
  let confirm = false;
  let bookedCount = 0;
  let undoChecks = {};

  function setRule(pattern, patch) {
    const index = rules.map(rule => rule.pattern).lastIndexOf(pattern);
    if (index >= 0) {
      rules = rules.map((rule, position) => (position === index ? { ...rule, ...patch } : rule));
      return;
    }
    rules = [...rules, createRule({ id: uuid(), pattern, ...patch })];
  }

  // Die erste Auswahl ist die Hauptkategorie, die weiteren sind Flags. Ohne
  // Auswahl fehlen beide Felder ganz: eine leere Angabe waere keine gueltige
  // Referenz.
  function setCategories(pattern, categoryIds) {
    const rule = ruleOf(pattern);
    if (!rule) return;
    const list = [...new Set((categoryIds ?? []).filter(Boolean))];
    const [primary, ...flags] = list;
    rules = rules.map(entry => {
      if (entry.pattern !== pattern) return entry;
      const copy = { ...entry };
      if (primary) copy.categoryId = primary; else delete copy.categoryId;
      if (flags.length) copy.categoryIds = flags; else delete copy.categoryIds;
      return copy;
    });
  }

  function ruleOf(pattern) {
    const index = rules.map(rule => rule.pattern).lastIndexOf(pattern);
    return index >= 0 ? rules[index] : null;
  }

  async function loadFile(file) {
    error = '';
    fileName = file?.name || 'Ausgewählte Datei';
    try {
      if (!file) return;
      if (file.size > MAX_FILE_BYTES) throw new Error('Die Datei überschreitet 10 MB.');
      const text = await file.text();
      const detected = detectStatement(text);
      parsed = detected.adapter.parse(text, { rows: detected.rows });
      rules = (ctx.getData().importRules ?? []).map(rule => ({ ...rule }));
      bookedCount = 0;
    } catch (cause) {
      parsed = null;
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
    }
  }

  async function runImport() {
    if (!confirm || busy || !parsed || !accountId) return;
    busy = true;
    error = '';
    try {
      const current = ctx.getData();
      const plan = await buildImportPlan({
        rows: parsed.rows,
        rules,
        transactions: current.ledger.transactions,
        transfers: current.ledger.transfers,
        annotations: current.annotations,
        accounts: current.ledger.accounts,
        categories: current.ledger.categories,
        accountId,
        batchId: uuid(),
        importedAt: new Date().toISOString(),
        feeCategoryId: uuid(),
      });
      if (!(plan.bookings ?? []).length) {
        confirm = false;
        ctx.notify('Keine neuen Zeilen: diese Datei ist bereits vollstaendig gebucht.', 'info');
        return;
      }
      const next = applyImportPlan(current, plan);
      await ctx.updateData(next, { reason: 'import', createBackup: true, allowReplace: true });
      ctx.notify(`Import gebucht: ${plan.stats.bookings} Buchungen.`, 'success');
      const unclear = (plan.skippedRows ?? []).filter(entry => /unklar|Betrag 0|nicht buchbar/.test(entry.reason)).length;
      if (unclear) ctx.notify(`${unclear} Zeilen mit unklarem Betrag oder Vorzeichen wurden nicht gebucht.`, 'info');
      // Datei und Zuordnung bleiben stehen: Muster ohne Kategorie lassen sich
      // danach zuweisen und in einem zweiten Schritt buchen. Bereits gebuchte
      // Zeilen ueberspringt die Duplikaterkennung.
      bookedCount += plan.stats.bookings;
      confirm = false;
      rules = (ctx.getData().importRules ?? []).map(rule => ({ ...rule }));
    } catch (cause) {
      error = cause.message || String(cause);
      ctx.notify(error, 'error');
    } finally {
      busy = false;
      if (alive) render();
    }
  }

  async function runUndo(batchId) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      const current = ctx.getData();
      const result = await undoImport(current, batchId);
      await ctx.updateData(result.data, { reason: 'import', createBackup: true, allowReplace: true });
      ctx.notify(`Import zurückgenommen: ${result.removed.transactions + result.removed.transfers} Buchungen entfernt.`, 'success');
      undoChecks = {};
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
    const accounts = data.ledger.accounts.filter(row => !row.archived);
    const root = el('section', undefined, 'stack');
    root.append(el('h2', 'Kontoauszug importieren', 'screen-title'));
    root.append(el('p', 'CSV-Datei einer Bank wählen. Der Import zeigt zuerst die Einordnung je Zeile; gebucht wird erst nach Bestätigung.', 'muted'));

    if (error) { const node = el('p', error, 'error'); node.setAttribute('role', 'alert'); root.append(node); }

    const batches = importBatches(data);
    if (batches.length) {
      const list = el('section', undefined, 'panel stack');
      list.append(el('h3', 'Bisherige Importe'));
      list.append(el('p', 'Ein Import lässt sich als Ganzes zurücknehmen. Wurde eine seiner Buchungen nach dem Import geändert, bleibt der Import bestehen — so geht keine Änderung verloren.', 'muted'));
      for (const batch of batches) {
        const line = el('div', undefined, 'row');
        const info = el('p', `${batch.source ?? 'Import'} · ${batch.firstDate ?? '?'} bis ${batch.lastDate ?? '?'} · ${batch.transactions + batch.transfers} Buchungen · ${batch.rules} Regeln`, 'muted');
        const confirmBox = document.createElement('input');
        confirmBox.type = 'checkbox';
        confirmBox.checked = undoChecks[batch.batchId] === true;
        confirmBox.disabled = busy;
        const undoButton = el('button', 'Zurücknehmen', 'primary');
        undoButton.type = 'button';
        undoButton.disabled = busy || undoChecks[batch.batchId] !== true;
        confirmBox.addEventListener('change', () => {
          undoChecks[batch.batchId] = confirmBox.checked;
          undoButton.disabled = busy || !confirmBox.checked;
        });
        undoButton.addEventListener('click', () => runUndo(batch.batchId));
        const label = el('label');
        label.append(el('span', 'Rückgang bestätigen'), confirmBox);
        line.append(info, label, undoButton);
        list.append(line);
      }
      root.append(list);
    }

    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.csv,text/csv';
    file.disabled = busy;
    file.addEventListener('change', async () => { await loadFile(file.files?.[0]); if (alive) render(); });
    field(root, 'CSV-Datei wählen', file);

    if (!parsed) {
      root.append(el('p', 'Aktuell wird Revolut (Privatkonto, CSV) unterstützt.', 'muted'));
      container.replaceChildren(root);
      return;
    }

    root.append(el('p', `Datei: ${fileName} · ${parsed.stats.total} Zeilen gelesen · ${parsed.currencies.join(', ')}`, 'muted'));
    if (bookedCount) {
      root.append(el('p', `Import gebucht: ${bookedCount} Buchungen. Die Datei bleibt geladen: Muster ohne Kategorie lassen sich weiter zuweisen und danach erneut buchen. Bereits gebuchte Zeilen werden übersprungen.`, 'muted'));
    }
    if (parsed.warnings.length) {
      root.append(el('p', `${parsed.warnings.length} Hinweise zur Datei. Die betroffenen Zeilen bleiben in der Vorschau.`, 'muted'));
    }

    const submit = el('button', busy ? 'Bucht …' : 'Import buchen', 'primary');
    submit.type = 'button';
    const refreshSubmit = () => { submit.disabled = busy || !confirm || !accountId; };
    submit.addEventListener('click', () => runImport());

    const account = field(root, 'CashCount-Konto für diese Datei', select([['', 'Bitte Konto wählen'], ...accounts.map(row => [row.id, row.name])], accountId));
    account.disabled = busy;
    account.addEventListener('change', () => { accountId = account.value; refreshSubmit(); });

    const marks = classifyRows(parsed.rows, { rules, counterAccounts: accounts.map(row => row.id) });
    const summary = el('section', undefined, 'panel stack');
    summary.append(el('h3', 'Statistik der Einordnung'));
    const table = el('table');
    const head = el('tr');
    for (const label of ['Klasse', 'Zeilen', 'Summe']) head.append(el('th', label));
    table.append(head);
    for (const entry of summarizeClasses(parsed.rows, marks)) {
      const line = el('tr');
      line.append(el('td', CLASS_LABELS[entry.class] ?? entry.class));
      line.append(el('td', String(entry.count)));
      line.append(el('td', Object.entries(entry.amounts).map(([currency, cents]) => moneyText(cents, currency)).join(' + ') || '-'));
      table.append(line);
    }
    summary.append(table);
    root.append(summary);

    const exchanges = [];
    const seenExchange = new Set();
    for (const row of parsed.rows) {
      const exchange = row.exchange;
      if (!exchange) continue;
      const key = [row.completedAtTime, exchange.fromAmountCents, exchange.fromCurrency,
        exchange.toAmountCents, exchange.toCurrency].join('|');
      if (seenExchange.has(key)) continue;
      seenExchange.add(key);
      exchanges.push({ row, exchange });
    }
    if (exchanges.length) {
      const section = el('section', undefined, 'panel stack');
      section.append(el('h3', 'Währungstausche'));
      section.append(el('p', 'Ein Tausch steht in der Datei als zwei Zeilen mit demselben Zeitstempel: die abgegebene und die erhaltene Währung. Gebucht wird nichts - der Betrag lässt sich sonst keinem Konto zuordnen.', 'muted'));
      const table = el('table');
      const head = el('tr');
      for (const label of ['Zeitpunkt', 'Abgegeben', 'Erhalten', 'Status']) head.append(el('th', label));
      table.append(head);
      for (const entry of exchanges) {
        const line = el('tr');
        line.append(
          el('td', entry.row.completedAtTime ?? entry.row.date ?? '-'),
          el('td', moneyText(entry.exchange.fromAmountCents, entry.exchange.fromCurrency)),
          el('td', moneyText(entry.exchange.toAmountCents, entry.exchange.toCurrency)),
          el('td', 'nicht gebucht'),
        );
        table.append(line);
      }
      section.append(table);
      root.append(section);
    }

    // Die Musterliste nach Gewicht: die groesssten Muster zuerst, damit die
    // Zuordnung den groessten Teil der Zeilen abdeckt.
    const worklist = patternWorklist(parsed.rows, marks)
      .sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern));

    const assigned = worklist.filter(group => ruleOf(group.pattern));
    const open = worklist.filter(group => !ruleOf(group.pattern));
    const shown = [...assigned, ...open.slice(0, MAX_PATTERNS)];
    const list = el('section', undefined, 'panel stack');
    list.append(el('h3', 'Muster zuordnen'));
    list.append(el('p', assigned.length + ' von ' + worklist.length + ' Mustern zugeordnet. Jedes Muster wird einer Buchungsart zugeordnet. Die Zuordnung wird eine Regel und gilt für die nächsten Importe.', 'muted'));
    if (!open.length) list.append(el('p', 'Alle Muster sind zugeordnet.', 'muted'));
    if (open.length > MAX_PATTERNS) {
      list.append(el('p', `${open.length - MAX_PATTERNS} weitere Muster sind noch nicht zugeordnet. Sie stehen in der Musterliste der Datei.`, 'muted'));
    }
    const patternTable = el('table');
    const patternHead = el('tr');
    for (const label of ['Beschreibung', 'Zeilen', 'Summe', 'Buchungsart', 'Kategorie / Gegenkonto']) patternHead.append(el('th', label));
    patternTable.append(patternHead);
    for (const group of shown) {
      const rule = ruleOf(group.pattern);
      const line = el('tr');
      line.append(el('td', group.description));
      line.append(el('td', String(group.count)));
      line.append(el('td', Object.entries(group.amounts).map(([currency, cents]) => moneyText(cents, currency)).join(' + ')));
      const target = el('td');
      const targetSelect = select(TARGET_LABELS, rule?.target ?? '');
      targetSelect.disabled = busy;
      targetSelect.addEventListener('change', () => {
        const value = targetSelect.value;
        if (!value) rules = rules.filter(entry => entry.pattern !== group.pattern);
        else setRule(group.pattern, { target: value });
        if (alive) render();
      });
      target.append(targetSelect);
      line.append(target);
      const detail = el('td');
      if (rule?.target === 'expense' || rule?.target === 'income') {
        const categories = entryCategories(data, rule.target);
        categoryFlags({ parent: detail, ctx, categories,
          selected: [rule?.categoryId, ...(rule?.categoryIds ?? [])].filter(Boolean),
          type: rule.target, busy,
          onChange: ids => { setCategories(group.pattern, ids); render(); } });
      } else if (rule?.target === 'transfer') {
        const counterSelect = select([['', 'Bitte Gegenkonto wählen'], ...accounts.filter(row => row.id !== accountId).map(row => [row.id, row.name])], rule.counterAccountId ?? '');
        counterSelect.disabled = busy;
        counterSelect.addEventListener('change', () => { setRule(group.pattern, { counterAccountId: counterSelect.value }); });
        detail.append(counterSelect);
      } else {
        detail.append(el('span', '-', 'muted'));
      }
      line.append(detail);
      patternTable.append(line);
    }
    list.append(patternTable);
    root.append(list);

    const actions = el('section', undefined, 'panel stack');
    actions.append(el('h3', 'Import buchen'));
    actions.append(el('p', 'Gebucht wird nur, was einer Kategorie, einem Zielkonto und einem Konto zugeordnet ist. Der Import lässt sich als Ganzes rückgängig machen.', 'muted'));
    const confirmBox = document.createElement('input');
    confirmBox.type = 'checkbox';
    confirmBox.checked = confirm;
    confirmBox.disabled = busy;
    confirmBox.addEventListener('change', () => { confirm = confirmBox.checked; refreshSubmit(); });
    field(actions, 'Einordnung geprüft und Import bestätigen', confirmBox);
    refreshSubmit();
    actions.append(submit);
    root.append(actions);

    container.replaceChildren(root);
  }

  const unsubscribe = ctx.subscribe(render);
  render();
  return () => { alive = false; unsubscribe?.(); container.replaceChildren(); };
}
