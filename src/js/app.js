// app.js — UI-Steuerung.
// Iteration 1: Erfassen, Live-Bestand, Verlauf (bearbeiten/löschen), Anfangsbestand.
// Iteration 2: Kategorien-CRUD, wiederkehrende Einträge (+ Auto-Erzeugung), Monatsübersicht.
// Iteration 3: CSV/Backup, Filter & Suche.
// Iteration 4: Konten (Bestand pro Konto) + Transfers, Schnell-Eingabe (additiv),
//              Kategorie-Hierarchie (Spalten, Ebene 1 -> Ebene 2).

(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  // Datum IMMER lokal formatieren — toISOString() ist UTC und kippt in UTC+x
  // um Mitternacht auf den Vortag (nextDay würde dann nie weiterzählen).
  function fmtISO(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
      + '-' + String(d.getDate()).padStart(2, '0');
  }
  const todayISO = () => fmtISO(new Date());

  const INTERVAL_LABELS = {
    daily: 'täglich', weekly: 'wöchentlich', monthly: 'monatlich',
    quarterly: 'vierteljährlich', halfyearly: 'halbjährlich' };
  // getDay(): 0=So … 6=Sa. Anzeige Mo–So.
  const isMonthAnchored = (iv) => iv === 'monthly' || iv === 'quarterly' || iv === 'halfyearly';
  const WEEKDAYS = [
    { v: 1, l: 'Montag' }, { v: 2, l: 'Dienstag' }, { v: 3, l: 'Mittwoch' },
    { v: 4, l: 'Donnerstag' }, { v: 5, l: 'Freitag' }, { v: 6, l: 'Samstag' }, { v: 0, l: 'Sonntag' },
  ];

  const state = {
    settings: null,
    accounts: [],
    categories: [],
    transactions: [],
    transfers: [],
    recurring: [],
    capture: { type: CONFIG.ui.defaultType || 'expense', categoryId: null, expandedParentId: null, accountId: null },
    edit: { id: null, type: null, categoryId: null, expandedParentId: null, accountId: null },
    cat: { id: null, color: null },
    recur: { id: null, type: 'expense', categoryId: null, expandedParentId: null, accountId: null },
    filter: { q: '', type: 'all', cat: 'all' },
    stats: { month: null }, // 'YYYY-MM', wird in init() gesetzt
  };
  let captureSelectionRevision = 0;
  let captureDraftTouched = false;
  let capturePosition = null;
  let capturePlaceMatch = null;
  let placeRequest = null;
  let captureSaving = false;
  let lastSeenDay = todayISO();
  const placeEnabled = () => localStorage.getItem('cc-place-enabled') === '1';
  const touchCapture = () => { captureSelectionRevision++; captureDraftTouched = true; };

  // ---------- Datums-Helfer ----------
  function nextDay(iso) {
    const d = new Date(iso + 'T12:00:00'); // Mittag: robust gegen DST-Umstellung
    d.setDate(d.getDate() + 1);
    return fmtISO(d);
  }
  const monthKey = (iso) => (iso || '').slice(0, 7);
  function addMonths(ym, n) {
    const [y, m] = ym.split('-').map(Number);
    const d = new Date(y, m - 1 + n, 1);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }
  function monthLabel(ym, opts) {
    return new Date(ym + '-01T12:00:00').toLocaleDateString('de-DE',
      opts || { month: 'long', year: 'numeric' });
  }
  function lastDayOfMonth(ym) {
    const [y, m] = ym.split('-').map(Number);
    return ym + '-' + String(new Date(y, m, 0).getDate()).padStart(2, '0');
  }
  function isDue(rule, iso) {
    const d = new Date(iso + 'T00:00:00');
    if (rule.interval === 'daily') return true;
    if (rule.interval === 'weekly') return d.getDay() === rule.anchorDay;
    if (rule.interval === 'monthly' || rule.interval === 'quarterly' || rule.interval === 'halfyearly') {
      const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      const anchor = rule.anchorDay || 1;
      if (d.getDate() !== Math.min(anchor, dim)) return false;
      // Der Anker faellt in jedem step-Monat ab dem Startmonat.
      const step = rule.interval === 'monthly' ? 1 : rule.interval === 'quarterly' ? 3 : 6;
      const startMonth = Number(String(rule.startDate || '').slice(5, 7));
      if (!startMonth) return false;
      return ((d.getMonth() + 1 - startMonth + 12) % 12) % step === 0;
    }
    return false;
  }

  // ---------- Allgemeine Helfer ----------
  function applyTheme() {
    const t = (CONFIG.ui && CONFIG.ui.theme) || {};
    const root = document.documentElement.style;
    if (t.accent) root.setProperty('--accent', t.accent);
    if (t.expense) root.setProperty('--expense', t.expense);
    if (t.income) root.setProperty('--income', t.income);
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  let toastTimer = null;
  // Faengt Fehler eines async-Handlers ab und meldet sie als Toast.
  const safe = (fn) => async (...args) => {
    try { return await fn(...args); }
    catch (e) { console.error(e); toast('Fehler: ' + (e && e.message ? e.message : e)); }
  };
  function toast(msg) {
    const t = $('#toast');
    if (!t) return;
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 1500);
  }
  function dateLabel(iso) {
    const today = todayISO();
    if (iso === today) return 'Heute';
    if (nextDay(iso) === today) return 'Gestern';
    return new Date(iso + 'T12:00:00').toLocaleDateString('de-DE',
      { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  // ---------- Konten ----------
  const accountById = (id) => state.accounts.find((a) => a.id === id) || null;
  const activeAccounts = () => state.accounts.filter((a) => !a.archived).sort((a, b) => (a.order || 0) - (b.order || 0));
  function defaultAccountId() {
    const s = state.settings || {};
    if (s.defaultAccountId && accountById(s.defaultAccountId)) return s.defaultAccountId;
    const first = activeAccounts()[0] || state.accounts[0];
    return first ? first.id : null;
  }
  // Buchungen ohne accountId (Altbestand) werden dem Default-Konto zugerechnet.
  const txAccountId = (t) => t.accountId || defaultAccountId();

  function accountBalance(accId) {
    const acc = accountById(accId);
    let bal = acc ? (acc.startBalanceCents || 0) : 0;
    for (const t of state.transactions) {
      if (txAccountId(t) !== accId) continue;
      bal += t.type === 'income' ? t.amountCents : -t.amountCents;
    }
    for (const tr of state.transfers) {
      // Bei einer Mehrwaehrungs-Umbuchung traegt das Zielkonto den
      // umgerechneten Betrag (gleiche Regel wie im Mac-Kern).
      if (tr.toAccountId === accId) bal += tr.toAmountCents ?? tr.amountCents;
      if (tr.fromAccountId === accId) bal -= tr.amountCents;
    }
    return bal;
  }
  const totalBalance = () => activeAccounts().reduce((sum, a) => sum + accountBalance(a.id), 0);

  // ---------- Kategorien (Hierarchie) ----------
  const categoryById = (id) => state.categories.find((c) => c.id === id) || null;
  const childrenOf = (parentId) =>
    state.categories.filter((c) => !c.archived && c.parentId === parentId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  const isLeaf = (cat) => !cat || childrenOf(cat.id).length === 0;

  // Einnahmen/„beides" werden als flache Chips angeboten.
  const incomeLikeCats = (type) =>
    state.categories.filter((c) => !c.archived && (c.type === type || c.type === 'both'))
      .sort((a, b) => (a.order || 0) - (b.order || 0));

  // Ausgaben-Spalten in Reihenfolge ("beides"-Kategorien zählen mit).
  const isExpenseLike = (c) => c.type === 'expense' || c.type === 'both';
  function expenseGroups() {
    const seen = [];
    state.categories
      .filter((c) => !c.archived && isExpenseLike(c) && !c.parentId)
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .forEach((c) => { const group = c.group || 'Weitere Kategorien'; if (!seen.includes(group)) seen.push(group); });
    return seen;
  }
  const level1 = (group) =>
    state.categories.filter((c) => !c.archived && isExpenseLike(c) && !c.parentId && (c.group || 'Weitere Kategorien') === group)
      .sort((a, b) => (a.order || 0) - (b.order || 0));

  function isValidLeaf(id, type) {
    const c = categoryById(id);
    if (!c || c.archived) return false;
    if (type === 'income') return c.type === 'income' || c.type === 'both';
    return isExpenseLike(c) && isLeaf(c);
  }
  function defaultCategoryId(type) {
    if (type === 'income') {
      const inc = incomeLikeCats('income')[0];
      return inc ? inc.id : null;
    }
    for (const g of expenseGroups()) {
      for (const l1 of level1(g)) {
        const kids = childrenOf(l1.id);
        return kids.length ? kids[0].id : l1.id;
      }
    }
    return null;
  }
  // Validiert ctx.categoryId für den Typ. Auf-/Zuklappen steuert NUR der User
  // (Toggle) — nur wenn die Auswahl neu vergeben wird, klappen wir den Parent
  // der Default-Auswahl auf. Sonst würde das Erzwingen hier verhindern, dass
  // man andere Kategorien öffnet oder per erneutem Tipp wieder schließt.
  function syncCategory(ctx, type) {
    if (!isValidLeaf(ctx.categoryId, type)) {
      ctx.categoryId = defaultCategoryId(type);
      const c = categoryById(ctx.categoryId);
      ctx.expandedParentId = c && c.parentId ? c.parentId : null;
    }
  }

  // ---------- Wiederkehrende Einträge erzeugen ----------
  // Deterministische, UUID-foermige ID je Regel+Datum: zwei Geraete oder ein
  // abgebrochener Lauf erzeugen so nie zwei Buchungen fuer denselben Termin.
  function recurTxId(ruleId, date) {
    const src = ruleId + '|' + date;
    const hex = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b].map((seed) => {
      let h = seed >>> 0;
      for (let i = 0; i < src.length; i++) {
        h = Math.imul(h ^ src.charCodeAt(i), 16777619) >>> 0;
        h = (h ^ (h >>> 13)) >>> 0;
      }
      h = Math.imul(h ^ (h >>> 16), 2246822519) >>> 0;
      return h.toString(16).padStart(8, '0');
    }).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16)
      + '-8' + hex.slice(17, 20) + '-' + hex.slice(20, 32);
  }
  async function generateDueRecurring() {
    const rules = await DB.listRecurring();
    const today = todayISO();
    const existingTx = await DB.listTransactions();
    const have = new Set();
    existingTx.forEach((t) => {
      have.add(t.id);
      if (t.recurringId) have.add(t.recurringId + '|' + t.date);
      if (t.recurringKey) have.add(t.recurringKey);
    });
    let created = 0;
    for (const r of rules) {
      if (!r.active) continue;
      // Vertraege aus dem Import: der Mac hat die Buchungen schon. Ohne diese
      // Zeile wuerde der iPhone sie beim Materialisieren ein zweites Mal buchen.
      if (r.autoBook === false) continue;
      let from = r.startDate;
      if (r.lastRun && r.lastRun >= from) from = nextDay(r.lastRun);
      const end = (r.endDate && r.endDate < today) ? r.endDate : today;
      for (let d = from; d <= end; d = nextDay(d)) {
        if (d < r.startDate) continue;
        if (isDue(r, d)) {
          const key = r.id + '|' + d;
          const id = recurTxId(r.id, d);
          if (have.has(key) || have.has(id)) continue;
          await DB.putTransaction({
            id, recurringKey: key, date: d, amountCents: r.amountCents, type: r.type,
            categoryId: r.categoryId, accountId: r.accountId || defaultAccountId(),
            note: r.note, recurringId: r.id, createdAt: new Date().toISOString(),
          });
          have.add(key); have.add(id);
          created++;
          // Fortschritt sofort sichern: bei Abbruch wird nichts doppelt gebucht.
          r.lastRun = d;
          await DB.putRecurring(r);
        }
      }
      r.lastRun = today;
      await DB.putRecurring(r);
    }
    return created;
  }

  // ---------- Kategorie-Picker ----------
  function renderChips(container, cats, selectedId, onPick) {
    cats.forEach((c) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip' + (c.id === selectedId ? ' is-active' : '');
      chip.style.setProperty('--chip', c.color);
      chip.innerHTML = `<span class="chip__icon">${escapeHtml(c.icon || '')}</span>${escapeHtml(c.name)}`;
      chip.addEventListener('click', () => onPick(c.id));
      container.appendChild(chip);
    });
  }

  // Hierarchischer Picker (Ausgaben) bzw. Chips (Einnahmen).
  function renderPicker(container, type, selectedId, expandedParentId, onSelectLeaf, onToggleParent) {
    container.innerHTML = '';
    if (type !== 'expense') {
      container.className = 'picker picker--chips';
      renderChips(container, incomeLikeCats(type), selectedId, onSelectLeaf);
      return;
    }
    container.className = 'picker picker--cols';
    expenseGroups().forEach((group) => {
      const col = document.createElement('div');
      col.className = 'catcol';
      const head = document.createElement('div');
      head.className = 'catcol__head';
      head.textContent = group;
      col.appendChild(head);

      level1(group).forEach((l1) => {
        const kids = childrenOf(l1.id);
        const hasKids = kids.length > 0;
        const expanded = expandedParentId === l1.id;
        const selectedHere = selectedId === l1.id || kids.some((k) => k.id === selectedId);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'catl1'
          + (selectedId === l1.id ? ' is-active' : '')
          + (selectedHere ? ' has-sel' : '')
          + (expanded ? ' is-open' : '');
        btn.style.setProperty('--chip', l1.color);
        btn.innerHTML = `<span class="chip__icon">${escapeHtml(l1.icon || '')}</span>`
          + `<span class="catl1__name">${escapeHtml(l1.name)}</span>`
          + (hasKids ? `<span class="catl1__caret">${expanded ? '▾' : '▸'}</span>` : '');
        btn.addEventListener('click', () => hasKids ? onToggleParent(l1.id) : onSelectLeaf(l1.id));
        col.appendChild(btn);

        if (hasKids && expanded) {
          const sub = document.createElement('div');
          sub.className = 'catl2';
          kids.forEach((k) => {
            const kb = document.createElement('button');
            kb.type = 'button';
            kb.className = 'catl2btn' + (k.id === selectedId ? ' is-active' : '');
            kb.style.setProperty('--chip', k.color);
            kb.innerHTML = `<span class="chip__icon">${escapeHtml(k.icon || '')}</span>${escapeHtml(k.name)}`;
            kb.addEventListener('click', () => onSelectLeaf(k.id));
            sub.appendChild(kb);
          });
          col.appendChild(sub);
        }
      });
      container.appendChild(col);
    });
  }

  // ---------- Renders: Bestand & Konten ----------
  function renderBalance() {
    const bal = totalBalance();
    const el = $('#balanceValue');
    el.textContent = Money.format(bal);
    el.classList.toggle('is-negative', bal < 0);
    $('#balanceSub').textContent = activeAccounts().length + ' Konten';
  }

  function renderAccountSummary() {
    const wrap = $('#captureAccSum');
    if (!wrap) return;
    wrap.innerHTML = '';
    const total = document.createElement('div');
    total.className = 'accsum__total';
    total.innerHTML = `<span>Gesamt</span><span>${Money.format(totalBalance())}</span>`;
    wrap.appendChild(total);
    activeAccounts().forEach((a) => {
      const bal = accountBalance(a.id);
      const row = document.createElement('div');
      row.className = 'accsum__row';
      row.innerHTML = `<span>${escapeHtml(a.name)}</span>`
        + `<span class="${bal < 0 ? 'neg' : ''}">${Money.format(bal)}</span>`;
      wrap.appendChild(row);
    });
    renderForecast(); // hängt am Gesamtbestand
  }

  function renderCaptureAccounts() {
    const wrap = $('#captureAccounts');
    if (!wrap) return;
    if (!accountById(state.capture.accountId)) state.capture.accountId = defaultAccountId();
    wrap.innerHTML = '';
    activeAccounts().forEach((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'acctbtn' + (a.id === state.capture.accountId ? ' is-active' : '');
      b.textContent = a.name;
      b.addEventListener('click', () => { touchCapture(); state.capture.accountId = a.id; renderCaptureAccounts(); });
      wrap.appendChild(b);
    });
  }

  function renderQuickButtons() {
    const wrap = $('#quickButtons');
    if (!wrap) return;
    wrap.innerHTML = '';
    (CONFIG.quickAmountsEuro || []).forEach((euro) => {
      const cents = Math.round(euro * 100);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quickbtn';
      b.textContent = '+ ' + Money.format(cents);
      b.addEventListener('click', () => addQuick(cents));
      wrap.appendChild(b);
    });
  }
  function addQuick(cents) {
    const raw = $('#amountInput').value;
    const cur = raw.trim() === '' ? 0 : Money.parse(raw);
    if (cur == null) { toast('Betrag ungültig – bitte erst korrigieren'); return; }
    $('#amountInput').value = Money.format(cur + cents, { withSymbol: false });
  }

  // ---------- Render: Erfassen ----------
  function renderCapture() {
    renderTagChips('#tagChips', '#tagsInput');
    $$('#captureType .typebtn').forEach((b) =>
      b.classList.toggle('is-active', b.dataset.type === state.capture.type));
    syncCategory(state.capture, state.capture.type);
    renderPicker($('#captureChips'), state.capture.type, state.capture.categoryId, state.capture.expandedParentId,
      (id) => { touchCapture(); state.capture.categoryId = id; renderCapture(); },
      (pid) => { state.capture.expandedParentId = state.capture.expandedParentId === pid ? null : pid; renderCapture(); });
    renderCaptureAccounts();
    renderAccountSummary();
    $('#placeCapture').hidden = state.capture.type !== 'expense';
  }

  // ---------- Verlauf ----------
  function populateFilterCats() {
    const sel = $('#filterCat');
    if (!sel) return;
    const cur = state.filter.cat;
    sel.innerHTML = '<option value="all">Alle Kategorien</option>';
    state.categories.forEach((c) => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = (c.icon ? c.icon + ' ' : '') + c.name + (c.parentId ? ' (Unter)' : '');
      sel.appendChild(o);
    });
    sel.value = state.categories.some((c) => c.id === cur) ? cur : 'all';
  }

  function applyFilter(txs) {
    const f = state.filter;
    const q = f.q.trim().toLowerCase();
    return txs.filter((t) => {
      if (f.type !== 'all' && t.type !== f.type) return false;
      if (f.cat !== 'all' && t.categoryId !== f.cat) return false;
      if (q) {
        const cat = categoryById(t.categoryId);
        const acc = accountById(txAccountId(t));
        const hay = ((t.note || '') + ' ' + (t.place?.name || '') + ' ' + (cat ? cat.name : '') + ' ' + (acc ? acc.name : '')).toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderHistory() {
    const list = $('#historyList');
    list.innerHTML = '';
    if (state.transactions.length === 0) {
      list.innerHTML = '<p class="placeholder">Noch keine Einträge.</p>';
      return;
    }
    const sorted = applyFilter(state.transactions).sort((a, b) =>
      a.date === b.date ? (b.createdAt || '').localeCompare(a.createdAt || '') : b.date.localeCompare(a.date));
    if (sorted.length === 0) {
      list.innerHTML = '<p class="placeholder">Keine Treffer für den Filter.</p>';
      return;
    }
    let currentDay = null;
    sorted.forEach((t) => {
      if (t.date !== currentDay) {
        currentDay = t.date;
        let sum = 0;
        sorted.filter((x) => x.date === currentDay)
          .forEach((x) => sum += x.type === 'income' ? x.amountCents : -x.amountCents);
        const head = document.createElement('div');
        head.className = 'dayhead';
        head.innerHTML = `<span>${dateLabel(currentDay)}</span><span class="${sum < 0 ? 'neg' : 'pos'}">${Money.format(sum)}</span>`;
        list.appendChild(head);
      }
      const cat = categoryById(t.categoryId);
      const acc = accountById(txAccountId(t));
      const sub = [t.place?.name ? escapeHtml(t.place.name) : '', t.note ? escapeHtml(t.note) : '', acc ? escapeHtml(acc.name) : ''].filter(Boolean).join(' · ');
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'entry';
      row.innerHTML =
        `<span class="entry__icon" style="--chip:${cat?.color || '#64748b'}">${escapeHtml(cat?.icon || '🏷️')}${t.recurringId ? '<span class="entry__rec">↻</span>' : ''}</span>` +
        `<span class="entry__main"><span class="entry__cat">${cat ? escapeHtml(cat.name) : 'Unbekannt'}</span>` +
        `<span class="entry__note">${sub}</span></span>` +
        `<span class="entry__amount ${t.type === 'income' ? 'pos' : 'neg'}">${t.type === 'income' ? '+' : '−'}${Money.format(t.amountCents, { withSymbol: false })} €</span>`;
      row.addEventListener('click', () => openEdit(t));
      list.appendChild(row);
    });
  }

  // ---------- Statistik-Seite (nur Buchungen, keine Transfers) ----------
  function renderStatistics() {
    const ym = state.stats.month || monthKey(todayISO());
    $('#statsMonthLabel').textContent = monthLabel(ym);
    $('#statsNext').disabled = ym >= monthKey(todayISO());

    const txs = state.transactions.filter((t) => monthKey(t.date) === ym);
    let inc = 0, exp = 0;
    const byLeaf = {}, byTop = {}, byDay = {};
    txs.forEach((t) => {
      if (t.type === 'income') { inc += t.amountCents; return; }
      exp += t.amountCents;
      byLeaf[t.categoryId] = (byLeaf[t.categoryId] || 0) + t.amountCents;
      const cat = categoryById(t.categoryId);
      const topId = cat && cat.parentId ? cat.parentId : (cat ? cat.id : 'unknown');
      byTop[topId] = (byTop[topId] || 0) + t.amountCents;
      const day = parseInt((t.date || '').slice(8, 10), 10) || 0;
      byDay[day] = (byDay[day] || 0) + t.amountCents;
    });

    $('#statsIncome').textContent = '+' + Money.format(inc);
    $('#statsExpense').textContent = '−' + Money.format(exp);
    const net = inc - exp;
    const netEl = $('#statsNet');
    netEl.textContent = (net >= 0 ? '+' : '−') + Money.format(Math.abs(net));
    netEl.classList.toggle('neg', net < 0);
    netEl.classList.toggle('pos', net >= 0);

    renderDonut(byTop, exp);
    renderDailyBars(byDay, ym);
    renderTrend(ym);
    renderTopCats(byLeaf, exp);
  }

  // Donut: Ausgaben nach Bereich (Ebene-2 wird dem Elternknoten zugerechnet).
  function renderDonut(byTop, totalExp) {
    const wrap = $('#statsDonut');
    if (!totalExp) { wrap.innerHTML = '<p class="muted">Keine Ausgaben in diesem Monat.</p>'; return; }
    const entries = Object.entries(byTop).sort((a, b) => b[1] - a[1]);
    const R = 15.9155; // Umfang = 100 -> dasharray direkt in Prozent
    let offset = 25;   // Start oben (12 Uhr)
    let segs = '', legend = '';
    entries.forEach(([id, cents]) => {
      const cat = categoryById(id);
      const color = cat ? cat.color : '#64748b';
      const pct = (cents / totalExp) * 100;
      segs += `<circle r="${R}" cx="18" cy="18" fill="none" stroke="${color}" stroke-width="4.6"`
        + ` stroke-dasharray="${pct.toFixed(2)} ${(100 - pct).toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"></circle>`;
      offset -= pct;
      legend += `<div class="legrow"><span class="legdot" style="background:${color}"></span>`
        + `<span class="legname">${escapeHtml((cat ? (cat.icon ? cat.icon + ' ' : '') + cat.name : 'Unbekannt'))}</span>`
        + `<span class="legpct">${Math.round(pct)} %</span>`
        + `<span class="legval">${Money.format(cents)}</span></div>`;
    });
    wrap.innerHTML = `<div class="donutbox"><svg viewBox="0 0 36 36" class="donut">${segs}`
      + `<text x="18" y="17.2" class="donut__big">${Money.format(totalExp, { withSymbol: false })}</text>`
      + `<text x="18" y="21.6" class="donut__small">€ Ausgaben</text></svg></div>`
      + `<div class="legend">${legend}</div>`;
  }

  // Tagesbalken über den Monat.
  function renderDailyBars(byDay, ym) {
    const wrap = $('#statsDaily');
    const values = Object.values(byDay);
    if (values.length === 0) { wrap.innerHTML = '<p class="muted">Keine Ausgaben in diesem Monat.</p>'; return; }
    const dim = parseInt(lastDayOfMonth(ym).slice(8, 10), 10);
    const max = Math.max(...values);
    let bars = '';
    for (let d = 1; d <= dim; d++) {
      const v = byDay[d] || 0;
      bars += v
        ? `<div class="dbar" style="height:${Math.max(5, Math.round((v / max) * 100))}%"></div>`
        : '<div class="dbar is-zero"></div>';
    }
    wrap.innerHTML = `<div class="dbars">${bars}</div>`
      + `<div class="dbars__axis"><span>1.</span><span>${Math.round(dim / 2)}.</span><span>${dim}.</span></div>`
      + `<p class="muted">Höchster Tag: ${Money.format(max)}</p>`;
  }

  // Einnahmen vs. Ausgaben der letzten 6 Monate (bis zum gewählten Monat).
  function renderTrend(ym) {
    const wrap = $('#statsTrend');
    const months = [];
    for (let i = 5; i >= 0; i--) months.push(addMonths(ym, -i));
    const data = months.map((m) => {
      let inc = 0, exp = 0;
      state.transactions.forEach((t) => {
        if (monthKey(t.date) !== m) return;
        if (t.type === 'income') inc += t.amountCents; else exp += t.amountCents;
      });
      return { m, inc, exp };
    });
    const max = Math.max(1, ...data.flatMap((d) => [d.inc, d.exp]));
    wrap.innerHTML = data.map((d) => `
      <div class="trendcol${d.m === ym ? ' is-current' : ''}">
        <div class="trendbars">
          <div class="tbar tbar--inc" style="height:${Math.round((d.inc / max) * 100)}%"></div>
          <div class="tbar tbar--exp" style="height:${Math.round((d.exp / max) * 100)}%"></div>
        </div>
        <span class="trendlabel">${monthLabel(d.m, { month: 'short' })}</span>
      </div>`).join('');
  }

  // Top-Kategorien (Blatt-Ebene) mit Balken.
  function renderTopCats(byLeaf, exp) {
    const wrap = $('#statsTopCats');
    wrap.innerHTML = '';
    const entries = Object.entries(byLeaf).sort((a, b) => b[1] - a[1]);
    if (entries.length === 0) { wrap.innerHTML = '<p class="muted">Keine Ausgaben in diesem Monat.</p>'; return; }
    entries.slice(0, 8).forEach(([id, cents]) => {
      const cat = categoryById(id);
      const pct = exp ? Math.round((cents / exp) * 100) : 0;
      const r = document.createElement('div');
      r.className = 'statcat';
      r.innerHTML =
        `<span class="entry__icon" style="--chip:${cat ? cat.color : '#64748b'}">${escapeHtml(cat ? (cat.icon || '') : '❓')}</span>` +
        `<span class="statcat__name">${cat ? escapeHtml(cat.name) : 'Unbekannt'}</span>` +
        `<span class="statcat__bar"><span style="width:${pct}%;background:${cat ? cat.color : '#64748b'}"></span></span>` +
        `<span class="statcat__val">${Money.format(cents)}</span>`;
      wrap.appendChild(r);
    });
    if (entries.length > 8) {
      const rest = entries.slice(8).reduce((s, [, c]) => s + c, 0);
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = `+ ${entries.length - 8} weitere (${Money.format(rest)})`;
      wrap.appendChild(p);
    }
  }

  // ---------- Prognose: Bestand in den nächsten 3 Monaten (wiederkehrend) ----------
  function computeForecast(months = 3) {
    const rules = state.recurring.filter((r) => r.active);
    const rows = [];
    let running = totalBalance();
    let cursor = nextDay(todayISO());
    const baseYm = monthKey(todayISO());
    for (let i = 0; i < months; i++) {
      const ym = addMonths(baseYm, i);
      const end = lastDayOfMonth(ym);
      let delta = 0;
      for (let d = cursor; d <= end; d = nextDay(d)) {
        for (const r of rules) {
          if (d < r.startDate) continue;
          if (r.endDate && d > r.endDate) continue;
          if (isDue(r, d)) delta += r.type === 'income' ? r.amountCents : -r.amountCents;
        }
      }
      running += delta;
      rows.push({ ym, end: running, delta });
      cursor = nextDay(end);
    }
    return rows;
  }
  function renderForecast() {
    const wrap = $('#captureForecast');
    if (!wrap) return;
    if (!state.recurring.some((r) => r.active)) { wrap.hidden = true; return; }
    wrap.hidden = false;
    const rows = computeForecast();
    wrap.innerHTML = '<div class="accsum__total"><span>Prognose (wiederkehrend)</span><span></span></div>'
      + rows.map((r) => `<div class="accsum__row"><span>Ende ${monthLabel(r.ym, { month: 'short', year: 'numeric' })}</span>`
        + `<span class="${r.end < 0 ? 'neg' : ''}">${Money.format(r.end)}`
        + ` <small class="fc ${r.delta < 0 ? 'fc--neg' : 'fc--pos'}">${r.delta >= 0 ? '+' : '−'}${Money.format(Math.abs(r.delta), { withSymbol: false })}</small></span></div>`).join('');
  }

  function renderCategoryList() {
    const cl = $('#categoryListMore');
    cl.innerHTML = '';
    [...state.categories]
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .forEach((c) => {
        const parent = c.parentId ? categoryById(c.parentId) : null;
        const where = c.type === 'income' ? 'Einnahme'
          : c.type === 'both' ? 'beides'
            : parent ? (c.group + ' › ' + parent.name) : (c.group || 'Ausgabe');
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'catitem' + (c.archived ? ' is-archived' : '') + (c.parentId ? ' is-child' : '');
        item.innerHTML =
          `<span class="entry__icon" style="--chip:${c.color}">${escapeHtml(c.icon || '')}</span>` +
          `<span>${escapeHtml(c.name)}</span>` +
          `<span class="muted">${c.archived ? 'archiviert' : escapeHtml(where)}</span>`;
        item.addEventListener('click', () => openCatEdit(c));
        cl.appendChild(item);
      });
  }

  function renderRecurringList() {
    const rl = $('#recurringList');
    rl.innerHTML = '';
    if (state.recurring.length === 0) { rl.innerHTML = '<p class="muted">Noch keine Regeln.</p>'; return; }
    state.recurring.forEach((r) => {
      const cat = categoryById(r.categoryId);
      const acc = accountById(r.accountId);
      let when = INTERVAL_LABELS[r.interval] || r.interval;
      if (r.interval === 'weekly') when += ', ' + (WEEKDAYS.find((w) => w.v === r.anchorDay) || {}).l;
      if (isMonthAnchored(r.interval)) when += ', Tag ' + r.anchorDay;
      if (acc) when += ' · ' + acc.name;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'catitem' + (r.active ? '' : ' is-archived');
      item.innerHTML =
        `<span class="entry__icon" style="--chip:${cat ? cat.color : '#64748b'}">${escapeHtml(cat ? (cat.icon || '') : '↻')}</span>` +
        `<span><span>${escapeHtml((cat ? cat.name : '?'))}</span><br><span class="muted">${escapeHtml(when)}</span></span>` +
        `<span class="entry__amount ${r.type === 'income' ? 'pos' : 'neg'}">${r.type === 'income' ? '+' : '−'}${Money.format(r.amountCents, { withSymbol: false })} €</span>`;
      item.addEventListener('click', () => openRecurEdit(r));
      rl.appendChild(item);
    });
  }

  function renderMore() {
    renderCategoryList();
    renderRecurringList();
    renderSyncCard();
    void renderSnapshots();
  }

  // ---------- Automatische Sicherungen (Schnappschüsse aus db.js) ----------
  async function renderSnapshots() {
    const card = $('#snapshotCard');
    if (!card) return;
    if (typeof DB.listSnapshots !== 'function') { card.hidden = true; return; }
    let snaps = [];
    try { snaps = await DB.listSnapshots(); }
    catch (e) { console.error(e); card.hidden = true; return; }
    card.hidden = false;
    const wrap = $('#snapshotList');
    wrap.innerHTML = '';
    if (!snaps.length) { wrap.innerHTML = '<p class="muted">Noch keine automatischen Sicherungen.</p>'; return; }
    snaps.forEach((sn) => {
      const n = sn.counts && sn.counts.transactions != null ? sn.counts.transactions : '?';
      const item = document.createElement('div');
      item.className = 'catitem';
      item.innerHTML = `<span><span>${escapeHtml(new Date(sn.createdAt).toLocaleString('de-DE'))}</span>`
        + `<br><span class="muted">${escapeHtml(sn.reason || '')} · ${escapeHtml(String(n))} Buchungen</span></span>`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn--sm';
      btn.textContent = 'Wiederherstellen';
      btn.addEventListener('click', safe(async () => {
        if (!window.confirm(`Sicherung vom ${new Date(sn.createdAt).toLocaleString('de-DE')} wiederherstellen? Alle aktuellen Daten werden ersetzt (vorher wird automatisch eine neue Sicherung angelegt).`)) return;
        await DB.restoreSnapshot(sn.id);
        await loadStateAndRender();
        Sync.markDirty();
        toast('Sicherung wiederhergestellt ✓');
      }));
      item.appendChild(btn);
      wrap.appendChild(item);
    });
  }

  // ---------- Konten-Ansicht ----------
  function renderAccountOverview() {
    const wrap = $('#accountOverview');
    if (!wrap) return;
    wrap.innerHTML = '';
    activeAccounts().forEach((a) => {
      const bal = accountBalance(a.id);
      const row = document.createElement('div');
      row.className = 'statrow';
      row.innerHTML = `<span>${escapeHtml(a.name)}</span><span class="${bal < 0 ? 'neg' : 'pos'}">${Money.format(bal)}</span>`;
      wrap.appendChild(row);
    });
    const total = document.createElement('div');
    total.className = 'statrow statrow--total';
    total.innerHTML = `<span>Gesamt</span><span>${Money.format(totalBalance())}</span>`;
    wrap.appendChild(total);
  }

  function fillAccountSelect(sel, selectedId) {
    if (!sel) return;
    sel.innerHTML = '';
    activeAccounts().forEach((a) => {
      const o = document.createElement('option');
      o.value = a.id; o.textContent = a.name;
      sel.appendChild(o);
    });
    if (selectedId && accountById(selectedId)) sel.value = selectedId;
  }

  function renderTransferControls() {
    const accs = activeAccounts();
    fillAccountSelect($('#transferFrom'), $('#transferFrom').value || defaultAccountId());
    fillAccountSelect($('#transferTo'), $('#transferTo').value || (accs[1] ? accs[1].id : (accs[0] ? accs[0].id : '')));
    if (!$('#transferDate').value) $('#transferDate').value = todayISO();
  }

  function renderTransferList() {
    const wrap = $('#transferList');
    if (!wrap) return;
    wrap.innerHTML = '';
    if (state.transfers.length === 0) { wrap.innerHTML = '<p class="muted">Noch keine Umbuchungen.</p>'; return; }
    const sorted = [...state.transfers].sort((a, b) =>
      a.date === b.date ? (b.createdAt || '').localeCompare(a.createdAt || '') : b.date.localeCompare(a.date));
    sorted.slice(0, 30).forEach((tr) => {
      const from = accountById(tr.fromAccountId);
      const to = accountById(tr.toAccountId);
      const item = document.createElement('div');
      item.className = 'catitem';
      item.innerHTML =
        `<span class="entry__icon" style="--chip:#0f766e">🔁</span>` +
        `<span><span>${escapeHtml(from ? from.name : '?')} → ${escapeHtml(to ? to.name : '?')}</span>` +
        `<br><span class="muted">${dateLabel(tr.date)}${tr.note ? ' · ' + escapeHtml(tr.note) : ''}</span></span>` +
        `<span class="entry__amount">${Money.format(tr.amountCents, { withSymbol: false })} €</span>`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn--sm danger';
      del.textContent = '✕';
      del.setAttribute('aria-label', 'Umbuchung löschen');
      del.addEventListener('click', safe(() => deleteTransfer(tr.id)));
      item.appendChild(del);
      wrap.appendChild(item);
    });
  }

  function renderStartBalanceList() {
    const wrap = $('#startBalanceList');
    if (!wrap) return;
    wrap.innerHTML = '';
    activeAccounts().forEach((a) => {
      const row = document.createElement('div');
      row.className = 'startrow';
      row.innerHTML = `<span class="startrow__name">${escapeHtml(a.name)}</span>`;
      const input = document.createElement('input');
      input.className = 'field';
      input.inputMode = 'decimal';
      input.value = Money.format(a.startBalanceCents || 0, { withSymbol: false });
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn--sm';
      btn.textContent = 'Sichern';
      btn.addEventListener('click', safe(() => saveStartBalance(a.id, input.value)));
      row.appendChild(input);
      row.appendChild(btn);
      wrap.appendChild(row);
    });
  }

  function renderAccounts() {
    renderAccountOverview();
    renderTransferControls();
    renderTransferList();
    renderStartBalanceList();
  }

  // nach Änderungen, die Bestände betreffen
  function refreshBalances() {
    renderBalance();
    renderAccountSummary();
    renderAccountOverview();
  }

  // ---------- Erfassen speichern ----------
  function applyPlacePreset(match) {
    const preset = Places.presetFor(match,state.categories,state.accounts,todayISO());
    if (!preset) { $('#placeStatus').textContent = 'Ort bekannt, aber Konto oder Kategorie nicht mehr verfügbar. Bitte selbst auswählen.'; return; }
    state.capture.type = preset.type; state.capture.categoryId = preset.categoryId; state.capture.accountId = preset.accountId;
    const category = categoryById(preset.categoryId); state.capture.expandedParentId = category?.parentId || null;
    $('#dateInput').value = preset.date; $('#noteInput').value = preset.note; $('#placeName').value = preset.placeName;
    $('#noteInput').classList.toggle('field--suggested-note',Boolean(preset.note));
    $('#placeNoteHint').hidden = !preset.note;
    capturePlaceMatch = match;
    renderCapture();
    $('#placeStatus').textContent = `Ort erkannt: ${preset.placeName}. Letzte Kategorie, Konto und Notiz übernommen; Datum heute. Betrag neu eingeben und Auswahl prüfen.`;
  }
  async function locateCapture({ autofill = true, explicit = false } = {}) {
    if (!placeEnabled() || state.capture.type !== 'expense') return null;
    if (placeRequest) return placeRequest;
    const revision = captureSelectionRevision;
    $('#placeStatus').textContent = 'Standort wird ermittelt …';
    placeRequest = (async () => {
      try {
        const position = await Places.requestPosition(navigator.geolocation);
        if (!placeEnabled()) return null;
        capturePosition = position;
        const result = Places.nearby(position,state.transactions);
        const suggestions = $('#placeSuggestions'); suggestions.replaceChildren();
        const selected = (captureDraftTouched || !autofill) && result.matches.find(item=>item.place.id===capturePlaceMatch?.place.id);
        const match = selected || result.matches[0] || null;
        capturePlaceMatch = match;
        if (!result.precise) $('#placeStatus').textContent = 'Standort zu ungenau für eine Vorbelegung. Bitte Ort und Kategorie selbst wählen.';
        else if (!match) $('#placeStatus').textContent = 'Neuer Ort. Geschäft benennen und Auswahl treffen; beim Speichern wird sie für diesen Ort gemerkt.';
        else if (autofill && revision===captureSelectionRevision && (!captureDraftTouched || explicit) && !result.ambiguous) applyPlacePreset(match);
        else $('#placeStatus').textContent = result.ambiguous ? 'Mehrere Orte in der Nähe. Bitte den passenden gespeicherten Ort wählen.' : 'Gespeicherter Ort gefunden. Deine Eingaben bleiben erhalten; Vorschlag kann übernommen werden.';
        for (const candidate of result.matches.slice(0,4)) {
          const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn btn--sm';
          btn.textContent = `${candidate.place.name} · ${categoryById(candidate.transaction.categoryId)?.name || 'Kategorie nicht verfügbar'}`;
          btn.addEventListener('click', () => { if(captureSaving)return;touchCapture();applyPlacePreset(candidate); }); suggestions.append(btn);
        }
        return position;
      } catch (error) {
        capturePosition = null; capturePlaceMatch = null; $('#placeSuggestions').replaceChildren();
        $('#placeStatus').textContent = error.message; return null;
      } finally { placeRequest = null; }
    })();
    return placeRequest;
  }
  // Schlagworte: Chips der zuletzt benutzten; Tippen schaltet das Wort im Feld um.
  function renderTagChips(boxSel, inputSel) {
    const box = $(boxSel), input = $(inputSel);
    const active = Tags.normalize(input.value).map((x) => x.toLocaleLowerCase('de-DE'));
    box.replaceChildren();
    for (const tag of Tags.recent(state.transactions, 8)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (active.includes(tag.toLocaleLowerCase('de-DE')) ? ' is-active' : '');
      b.textContent = tag;
      b.addEventListener('click', () => {
        const cur = Tags.normalize(input.value), k = tag.toLocaleLowerCase('de-DE');
        const has = cur.some((x) => x.toLocaleLowerCase('de-DE') === k);
        input.value = (has ? cur.filter((x) => x.toLocaleLowerCase('de-DE') !== k) : [...cur, tag]).join(', ');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      box.appendChild(b);
    }
  }

  async function saveCapture(e) {
    e.preventDefault();
    if (captureSaving) return;
    const cents = Money.parse($('#amountInput').value);
    if (!cents || cents <= 0) { toast('Bitte gültigen Betrag eingeben'); return; }
    if (!state.capture.categoryId) { toast('Bitte Kategorie wählen'); return; }
    if (!state.capture.accountId) { toast('Bitte Konto wählen'); return; }
    captureSaving = true; captureSelectionRevision++;
    $$('#captureForm input, #captureForm button').forEach(node=>{node.disabled=true;});
    try {
    const position = state.capture.type === 'expense' ? await locateCapture({autofill:false}) : null;
    const t = {
      id: DB.uuid(), date: $('#dateInput').value || todayISO(),
      amountCents: cents, type: state.capture.type, categoryId: state.capture.categoryId,
      accountId: state.capture.accountId,
      note: $('#noteInput').value.trim(), recurringId: null, createdAt: new Date().toISOString(),
    };
    if (t.type === 'expense') {
      const place = Places.placeFor(position,$('#placeName').value,capturePlaceMatch,DB.uuid());
      if (place) t.place = place;
    }
    const tags = Tags.normalize($('#tagsInput').value);
    if (tags.length) t.tags = tags;
    await DB.putTransaction(t);
    state.transactions.push(t);
    Sync.markDirty();
    $('#amountInput').value = ''; $('#noteInput').value = ''; $('#placeName').value = ''; $('#tagsInput').value = '';
    $('#noteInput').classList.remove('field--suggested-note'); $('#placeNoteHint').hidden = true;
    captureDraftTouched = false; capturePosition = null; capturePlaceMatch = null;
    $('#dateInput').value = todayISO();
    renderTagChips('#tagChips', '#tagsInput');
    refreshBalances(); renderHistory();
    toast('Gespeichert ✓');
    } catch (error) { toast('Speichern fehlgeschlagen: ' + error.message); }
    finally {
      captureSaving = false;
      $$('#captureForm input, #captureForm button').forEach(node=>{node.disabled=false;});
      $('#locatePlaceBtn').disabled = !placeEnabled();
    }
    if (!captureDraftTouched && placeEnabled()) void locateCapture();
  }

  async function saveStartBalance(accId, value) {
    const cents = Money.parse(value);
    if (cents == null) { toast('Bitte gültigen Betrag'); return; }
    const acc = accountById(accId);
    if (!acc) return;
    acc.startBalanceCents = cents;
    await DB.putAccount(acc);
    Sync.markDirty();
    refreshBalances();
    toast('Anfangsbestand gesichert ✓');
  }

  // ---------- Transfer ----------
  async function saveTransfer() {
    const cents = Money.parse($('#transferAmount').value);
    if (!cents || cents <= 0) { toast('Bitte gültigen Betrag'); return; }
    const fromId = $('#transferFrom').value;
    const toId = $('#transferTo').value;
    if (!fromId || !toId) { toast('Bitte Konten wählen'); return; }
    if (fromId === toId) { toast('Von- und Auf-Konto müssen verschieden sein'); return; }
    const tr = {
      id: DB.uuid(), date: $('#transferDate').value || todayISO(),
      amountCents: cents, fromAccountId: fromId, toAccountId: toId,
      note: $('#transferNote').value.trim(), createdAt: new Date().toISOString(),
    };
    await DB.putTransfer(tr);
    state.transfers.push(tr);
    Sync.markDirty();
    $('#transferAmount').value = ''; $('#transferNote').value = '';
    refreshBalances(); renderTransferList();
    toast('Umgebucht ✓');
  }
  async function deleteTransfer(id) {
    if (!window.confirm('Diese Umbuchung wirklich löschen?')) return;
    await DB.deleteTransfer(id);
    state.transfers = state.transfers.filter((x) => x.id !== id);
    Sync.markDirty();
    refreshBalances(); renderTransferList();
    toast('Umbuchung gelöscht');
  }

  // ---------- Eintrag bearbeiten ----------
  function openEdit(t) {
    state.edit = { id: t.id, type: t.type, categoryId: t.categoryId, expandedParentId: null, accountId: txAccountId(t), origCategoryId: t.categoryId, origType: t.type };
    $('#editAmount').value = Money.format(t.amountCents, { withSymbol: false });
    $('#editDate').value = t.date;
    $('#editNote').value = t.note || '';
    $('#editTags').value = Tags.normalize(t.tags || []).join(', ');
    renderTagChips('#editTagChips', '#editTags');
    fillAccountSelect($('#editAccount'), state.edit.accountId);
    renderEditOverlay();
    $('#editOverlay').hidden = false;
  }
  function renderEditOverlay() {
    $$('#editType .typebtn').forEach((b) =>
      b.classList.toggle('is-active', b.dataset.type === state.edit.type));
    // Archivierte/gelöschte Original-Kategorie nicht still ersetzen: behalten
    // und als eigene Option anbieten.
    const e = state.edit;
    const stale = !!e.origCategoryId && e.type === e.origType && !isValidLeaf(e.origCategoryId, e.type);
    if (!(stale && e.categoryId === e.origCategoryId)) syncCategory(e, e.type);
    renderPicker($('#editChips'), e.type, e.categoryId, e.expandedParentId,
      (id) => { state.edit.categoryId = id; renderEditOverlay(); },
      (pid) => { state.edit.expandedParentId = state.edit.expandedParentId === pid ? null : pid; renderEditOverlay(); });
    if (stale) {
      const oc = categoryById(e.origCategoryId);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (e.categoryId === e.origCategoryId ? ' is-active' : '');
      b.style.setProperty('--chip', oc ? oc.color : '#64748b');
      b.innerHTML = `<span class="chip__icon">${escapeHtml(oc ? (oc.icon || '') : '❓')}</span>`
        + escapeHtml(oc ? oc.name : 'Unbekannte Kategorie') + (oc && !oc.archived ? ' (nicht mehr wählbar)' : ' (archiviert)');
      b.addEventListener('click', () => { state.edit.categoryId = state.edit.origCategoryId; renderEditOverlay(); });
      $('#editChips').appendChild(b);
    }
  }
  const closeEdit = () => { $('#editOverlay').hidden = true; state.edit.id = null; };

  async function saveEdit() {
    const cents = Money.parse($('#editAmount').value);
    if (!cents || cents <= 0) { toast('Bitte gültigen Betrag'); return; }
    if (!state.edit.categoryId) { toast('Bitte Kategorie wählen'); return; }
    const t = state.transactions.find((x) => x.id === state.edit.id);
    if (!t) return;
    t.amountCents = cents; t.type = state.edit.type; t.categoryId = state.edit.categoryId;
    t.accountId = $('#editAccount').value || state.edit.accountId;
    t.date = $('#editDate').value || t.date; t.note = $('#editNote').value.trim();
    const editTags = Tags.normalize($('#editTags').value);
    if (editTags.length) t.tags = editTags; else delete t.tags;
    await DB.putTransaction(t);
    Sync.markDirty();
    closeEdit(); refreshBalances(); renderHistory();
    toast('Aktualisiert ✓');
  }
  async function deleteEdit() {
    const id = state.edit.id; if (!id) return;
    if (!window.confirm('Diesen Eintrag wirklich löschen?')) return;
    await DB.deleteTransaction(id);
    state.transactions = state.transactions.filter((x) => x.id !== id);
    Sync.markDirty();
    closeEdit(); refreshBalances(); renderHistory();
    toast('Gelöscht');
  }

  // ---------- Kategorien-CRUD ----------
  function renderSwatches() {
    const wrap = $('#catSwatches');
    wrap.innerHTML = '';
    (CONFIG.ui.colorPalette || ['#64748b']).forEach((col) => {
      const s = document.createElement('button');
      s.type = 'button';
      s.className = 'swatch' + (col === state.cat.color ? ' is-active' : '');
      s.style.background = col;
      s.setAttribute('aria-label', 'Farbe ' + col);
      s.addEventListener('click', () => { state.cat.color = col; renderSwatches(); });
      wrap.appendChild(s);
    });
  }
  function populateCatSelects(current) {
    const gsel = $('#catGroup');
    gsel.innerHTML = '';
    const groups = expenseGroups();
    (CONFIG.categoryTree || []).forEach((c) => { if (!groups.includes(c.column)) groups.push(c.column); });
    groups.forEach((g) => {
      const o = document.createElement('option'); o.value = g; o.textContent = g; gsel.appendChild(o);
    });
    const psel = $('#catParent');
    psel.innerHTML = '<option value="">— (Ebene 1)</option>';
    state.categories
      .filter((c) => isExpenseLike(c) && !c.parentId && (!current || c.id !== current.id))
      .sort((a, b) => (a.order || 0) - (b.order || 0))
      .forEach((c) => {
        const o = document.createElement('option');
        o.value = c.id; o.textContent = (c.group ? c.group + ' › ' : '') + c.name;
        psel.appendChild(o);
      });
  }
  function updateCatRowsVisibility() {
    const isExpense = $('#catType').value !== 'income';
    const hasParent = isExpense && $('#catParent').value;
    // Kategorien mit eigenen Kindern dürfen keinen Parent bekommen (max. 2 Ebenen).
    $('#catParentRow').hidden = !isExpense || state.cat.hasChildren;
    // Spalte nur relevant für Ebene-1; bei gewähltem Elternknoten wird Spalte vererbt.
    $('#catGroupRow').hidden = !isExpense || !!hasParent;
    if ($('#catCoicopRow')) $('#catCoicopRow').hidden = !isExpense;
    updateCoicopHint();
  }
  // Auswahl "Zweck" (COICOP): wird beim ersten Öffnen unter "Übergeordnet" eingefügt.
  function ensureCoicopRow() {
    if ($('#catCoicop')) return;
    const label = document.createElement('label');
    label.className = 'fieldlabel'; label.id = 'catCoicopRow';
    label.append('Zweck (optional)');
    const sel = document.createElement('select');
    sel.id = 'catCoicop'; sel.className = 'field';
    const none = document.createElement('option'); none.value = ''; none.textContent = '— ohne —';
    sel.appendChild(none);
    Coicop.DIVISIONS.forEach((d) => {
      const o = document.createElement('option'); o.value = d.code; o.textContent = d.code + ' ' + d.name;
      sel.appendChild(o);
    });
    const hint = document.createElement('small'); hint.id = 'catCoicopHint'; hint.className = 'muted';
    label.append(sel, hint);
    $('#catParentRow').after(label);
    const refresh = () => updateCoicopHint();
    sel.addEventListener('change', refresh);
    $('#catParent').addEventListener('change', refresh);
  }
  // Hinweis "erbt: …", wenn die Kategorie selbst keinen Zweck hat.
  function updateCoicopHint() {
    const hint = $('#catCoicopHint'); if (!hint) return;
    hint.textContent = '';
    if ($('#catCoicop').value || $('#catType').value === 'income') return;
    const pid = $('#catParent').value || null;
    const inherited = pid ? Coicop.purposeOf(pid, state.categories) : null;
    if (inherited) hint.textContent = 'erbt: ' + Coicop.nameOf(inherited);
  }
  function openCatEdit(cat) {
    const isNew = !cat;
    state.cat.id = isNew ? null : cat.id;
    state.cat.hasChildren = !isNew && childrenOf(cat.id).length > 0;
    state.cat.color = isNew ? (CONFIG.ui.colorPalette || ['#64748b'])[0] : cat.color;
    $('#catSheetTitle').textContent = isNew ? 'Neue Kategorie' : 'Kategorie bearbeiten';
    $('#catIcon').value = isNew ? '' : (cat.icon || '');
    $('#catName').value = isNew ? '' : cat.name;
    $('#catType').value = isNew ? 'expense' : cat.type;
    $('#catArchived').checked = isNew ? false : !!cat.archived;
    $('#catDelete').hidden = isNew;
    populateCatSelects(cat);
    $('#catGroup').value = isNew ? (expenseGroups()[0] || (CONFIG.categoryTree[0] || {}).column || '') : (cat.group || '');
    $('#catParent').value = isNew ? '' : (cat.parentId || '');
    ensureCoicopRow();
    $('#catCoicop').value = isNew || !Coicop.isCode(cat.coicop) ? '' : cat.coicop;
    updateCatRowsVisibility();
    updateCoicopHint();
    renderSwatches();
    $('#catOverlay').hidden = false;
  }
  const closeCat = () => { $('#catOverlay').hidden = true; state.cat.id = null; };

  async function saveCat() {
    const name = $('#catName').value.trim();
    if (!name) { toast('Bitte Name eingeben'); return; }
    const type = $('#catType').value;
    const existing = state.cat.id ? state.categories.find((c) => c.id === state.cat.id) : null;
    let parentId = null, group = null;
    if (type !== 'income') {
      // Kategorien mit Kindern bleiben Ebene 1 (max. 2 Ebenen).
      parentId = state.cat.hasChildren ? null : ($('#catParent').value || null);
      const parent = parentId ? categoryById(parentId) : null;
      group = parent ? parent.group : ($('#catGroup').value || null);
    }
    const cat = {
      ...(existing || {}),
      id: state.cat.id || DB.uuid(),
      name, icon: $('#catIcon').value.trim(), color: state.cat.color,
      type, group, parentId,
      order: existing ? (existing.order || 0) : (state.categories.length + 1) * 10,
      archived: $('#catArchived').checked,
    };
    const coicop = $('#catCoicop').value;
    if (type !== 'income' && Coicop.isCode(coicop)) cat.coicop = coicop; else delete cat.coicop;
    await DB.putCategory(cat);
    // Parent archiviert -> Kinder mit-archivieren (sonst unsichtbar, aber "gültig").
    if (cat.archived) {
      for (const k of state.categories.filter((c) => c.parentId === cat.id && !c.archived)) {
        k.archived = true;
        await DB.putCategory(k);
      }
    }
    state.categories = await DB.listCategories();
    Sync.markDirty();
    closeCat(); renderCapture(); renderHistory(); renderMore(); populateFilterCats();
    toast('Kategorie gespeichert ✓');
  }
  async function deleteCat() {
    const id = state.cat.id; if (!id) return;
    const sub = childrenOf(id).length;
    if (!window.confirm('Kategorie wirklich löschen?' + (sub ? ` Die ${sub} Unterkategorie(n) und wiederkehrende Regeln darauf werden mitgelöscht.` : ' Wiederkehrende Regeln darauf werden mitgelöscht.'))) return;
    // Untergeordnete Kategorien und die darauf zeigenden wiederkehrenden
    // Regeln werden mitgelöscht (DB.deleteCategoryTree): eine Regel ohne
    // Kategorie macht das gemeinsame Ledger ungültig und blockiert damit den
    // Geräteabgleich mit der Desktop-App.
    const removed = await DB.deleteCategoryTree(id);
    state.categories = await DB.listCategories();
    state.recurring = await DB.listRecurring();
    Sync.markDirty();
    closeCat(); renderCapture(); renderHistory(); renderMore(); populateFilterCats();
    toast(removed.removedRules
      ? `Kategorie gelöscht · ${removed.removedRules} wiederkehrende Regel(n) mitgelöscht`
      : 'Kategorie gelöscht');
  }

  // ---------- Wiederkehrend-CRUD ----------
  // Stellt sicher, dass das Intervall im Auswahlfeld existiert (auch wenn es
  // in config.js nicht aktiviert ist), damit beim Speichern nichts verloren geht.
  function ensureIntervalOption(iv) {
    const sel = $('#recurInterval');
    if (!iv || Array.from(sel.options).some((o) => o.value === iv)) return;
    const o = document.createElement('option');
    o.value = iv; o.textContent = INTERVAL_LABELS[iv] || iv;
    sel.appendChild(o);
  }
  function buildIntervalSelect() {
    const sel = $('#recurInterval');
    sel.innerHTML = '';
    (CONFIG.recurring.enabledIntervals || ['monthly']).forEach((iv) => {
      const o = document.createElement('option');
      o.value = iv; o.textContent = INTERVAL_LABELS[iv] || iv;
      sel.appendChild(o);
    });
    const wd = $('#recurWeekday');
    wd.innerHTML = '';
    WEEKDAYS.forEach((w) => {
      const o = document.createElement('option');
      o.value = String(w.v); o.textContent = w.l;
      wd.appendChild(o);
    });
  }
  function updateRecurAnchorUI() {
    const iv = $('#recurInterval').value;
    $('#recurWeekdayRow').hidden = iv !== 'weekly';
    $('#recurDayRow').hidden = !isMonthAnchored(iv);
  }
  function openRecurEdit(rule) {
    const isNew = !rule;
    state.recur.id = isNew ? null : rule.id;
    state.recur.type = isNew ? 'expense' : rule.type;
    state.recur.categoryId = isNew ? null : rule.categoryId;
    state.recur.expandedParentId = null;
    state.recur.accountId = isNew ? defaultAccountId() : (rule.accountId || defaultAccountId());
    $('#recurAmount').value = isNew ? '' : Money.format(rule.amountCents, { withSymbol: false });
    $('#recurNote').value = isNew ? '' : (rule.note || '');
    fillAccountSelect($('#recurAccount'), state.recur.accountId);
    if (!isNew) ensureIntervalOption(rule.interval);
    $('#recurInterval').value = isNew ? (CONFIG.recurring.enabledIntervals || ['monthly'])[0] : rule.interval;
    $('#recurWeekday').value = String(isNew ? 1 : (rule.interval === 'weekly' ? rule.anchorDay : 1));
    $('#recurDay').value = isNew ? '1' : (isMonthAnchored(rule.interval) ? rule.anchorDay : '1');
    $('#recurStart').value = isNew ? todayISO() : rule.startDate;
    $('#recurEnd').value = isNew ? '' : (rule.endDate || '');
    $('#recurActive').checked = isNew ? true : !!rule.active;
    $('#recurDelete').hidden = isNew;
    updateRecurAnchorUI();
    renderRecurOverlay();
    $('#recurOverlay').hidden = false;
  }
  function renderRecurOverlay() {
    $$('#recurType .typebtn').forEach((b) =>
      b.classList.toggle('is-active', b.dataset.type === state.recur.type));
    syncCategory(state.recur, state.recur.type);
    renderPicker($('#recurChips'), state.recur.type, state.recur.categoryId, state.recur.expandedParentId,
      (id) => { state.recur.categoryId = id; renderRecurOverlay(); },
      (pid) => { state.recur.expandedParentId = state.recur.expandedParentId === pid ? null : pid; renderRecurOverlay(); });
  }
  const closeRecur = () => { $('#recurOverlay').hidden = true; state.recur.id = null; };

  async function saveRecur() {
    const cents = Money.parse($('#recurAmount').value);
    if (!cents || cents <= 0) { toast('Bitte gültigen Betrag'); return; }
    if (!state.recur.categoryId) { toast('Bitte Kategorie wählen'); return; }
    const existing = state.recur.id ? state.recurring.find((r) => r.id === state.recur.id) : null;
    // Unbekanntes Intervall nie zu '' machen: das bestehende behalten.
    const iv = $('#recurInterval').value || (existing && existing.interval) || 'monthly';
    let anchor = existing && existing.anchorDay ? existing.anchorDay : 1;
    if (iv === 'daily') anchor = 1;
    if (iv === 'weekly') anchor = parseInt($('#recurWeekday').value, 10);
    if (isMonthAnchored(iv)) anchor = Math.min(31, Math.max(1, parseInt($('#recurDay').value, 10) || 1));
    const rule = {
      ...(existing || {}),
      id: state.recur.id || DB.uuid(),
      amountCents: cents, type: state.recur.type, categoryId: state.recur.categoryId,
      accountId: $('#recurAccount').value || defaultAccountId(),
      note: $('#recurNote').value.trim(), interval: iv, anchorDay: anchor,
      startDate: $('#recurStart').value || todayISO(),
      endDate: $('#recurEnd').value || null,
      // Reaktivierung beginnt ab heute — der inaktive Zeitraum wird nicht
      // rückwirkend aufgefüllt. Neue Regeln erzeugen ab Startdatum (lastRun null).
      lastRun: existing
        ? (!existing.active && $('#recurActive').checked ? todayISO() : existing.lastRun)
        : null,
      active: $('#recurActive').checked,
    };
    await DB.putRecurring(rule);
    Sync.markDirty();
    closeRecur();
    await refreshAfterRecurringChange();
    toast('Regel gespeichert ✓');
  }
  async function deleteRecur() {
    const id = state.recur.id; if (!id) return;
    if (!window.confirm('Diese wiederkehrende Regel wirklich löschen? Bereits erzeugte Buchungen bleiben erhalten.')) return;
    await DB.deleteRecurring(id);
    Sync.markDirty();
    closeRecur();
    state.recurring = await DB.listRecurring();
    renderMore();
    toast('Regel gelöscht');
  }
  async function refreshAfterRecurringChange() {
    const created = await generateDueRecurring();
    if (created > 0) Sync.markDirty();
    state.recurring = await DB.listRecurring();
    state.transactions = await DB.listTransactions();
    refreshBalances(); renderHistory(); renderMore();
  }

  // ---------- Daten: Export / Import ----------
  async function exportCsv() {
    if (state.transactions.length === 0) { toast('Keine Daten zum Exportieren'); return; }
    const res = await Exporter.exportCSV(state.transactions, state.categories, state.accounts, defaultAccountId());
    if (res !== 'cancelled') toast('CSV bereit ✓');
  }
  async function exportBackup() {
    const data = await DB.exportAll();
    const res = await Exporter.exportBackup(data);
    if (res !== 'cancelled') toast('Backup bereit ✓');
  }
  // Kompletten State aus der DB neu laden und alle Ansichten rendern
  // (nach Backup-Import oder Sync-Pull).
  async function loadStateAndRender() {
    state.settings = await DB.getSettings();
    state.accounts = await DB.listAccounts();
    state.categories = await DB.listCategories();
    state.transactions = await DB.listTransactions();
    state.transfers = await DB.listTransfers();
    state.recurring = await DB.listRecurring();
    populateFilterCats();
    refreshBalances(); renderCapture(); renderHistory(); renderAccounts(); renderMore();
  }

  async function importBackup(file) {
    if (!file) return;
    try {
      const data = await Exporter.readBackupFile(file);
      const n = Array.isArray(data.transactions) ? data.transactions.length : 0;
      if (!window.confirm(`Backup laden? Alle aktuellen Daten werden ersetzt (${n} Einträge im Backup).`)) return;
      await DB.importAll(data, CONFIG);
      await loadStateAndRender();
      Sync.markDirty();
      toast('Backup geladen ✓');
    } catch (e) {
      console.error(e); toast('Import fehlgeschlagen: ' + e.message);
    }
  }

  // ---------- Sync (GitHub) ----------
  function updateSyncUI(msg, kind) {
    const st = $('#syncStatus');
    if (st && msg) st.textContent = msg;
    const btn = $('#syncBtn');
    if (btn) {
      btn.hidden = !Sync.isConfigured();
      btn.classList.toggle('is-busy', kind === 'busy');
      btn.classList.toggle('is-error', kind === 'error');
    }
  }
  function renderSyncCard() {
    $('#syncRepo').value = Sync.getRepo();
    $('#syncToken').value = Sync.getToken();
    $('#syncEnabled').checked = Sync.isEnabled();
    const last = Sync.lastSyncAt();
    $('#syncStatus').textContent = last
      ? 'Zuletzt synchronisiert: ' + new Date(last).toLocaleString('de-DE')
      : (Sync.isConfigured() ? 'Noch nicht synchronisiert.' : 'Nicht eingerichtet.');
  }
  function saveSyncConfig() {
    const repo = $('#syncRepo').value.trim();
    const token = $('#syncToken').value.trim();
    if ((repo || token) && !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      toast('Repo bitte als benutzer/repository angeben'); return;
    }
    Sync.configure(repo, token, $('#syncEnabled').checked);
    updateSyncUI('', 'info'); renderSyncCard();
    toast('Sync-Einstellungen gesichert ✓');
    if (Sync.isEnabled()) Sync.syncNow('setup');
  }

  // ---------- Navigation ----------
  function showView(name) {
    $$('.view').forEach((v) => { v.hidden = v.dataset.view !== name; });
    $$('.tab').forEach((tb) => tb.classList.toggle('is-active', tb.dataset.goto === name));
    if (name === 'capture') { renderAccountSummary(); if(placeEnabled())void locateCapture(); }
    if (name === 'stats') renderStatistics();
    if (name === 'accounts') renderAccounts();
    if (name === 'more') renderMore();
  }

  // ---------- Events ----------
  function wireEvents() {
    $$('.tab').forEach((tb) => tb.addEventListener('click', () => showView(tb.dataset.goto)));

    $('#captureType').addEventListener('click', (e) => {
      const b = e.target.closest('.typebtn'); if (!b) return;
      touchCapture(); state.capture.type = b.dataset.type; renderCapture();
      if(state.capture.type==='expense' && placeEnabled())void locateCapture({explicit:true});
    });
    $('#captureForm').addEventListener('submit', (e) => { saveCapture(e).catch((err) => { console.error(err); toast('Fehler: ' + err.message); }); });
    $('#tagsInput').addEventListener('input', () => renderTagChips('#tagChips', '#tagsInput'));
    $('#editTags').addEventListener('input', () => renderTagChips('#editTagChips', '#editTags'));
    for (const id of ['amountInput','noteInput','dateInput','placeName','tagsInput']) $('#'+id).addEventListener('input',touchCapture);
    $('#noteInput').addEventListener('input', () => { $('#noteInput').classList.remove('field--suggested-note'); $('#placeNoteHint').hidden = true; });
    $('#placeEnabled').checked = placeEnabled();
    $('#locatePlaceBtn').disabled = !placeEnabled();
    $('#placeEnabled').addEventListener('change', () => {
      if($('#placeEnabled').checked) { localStorage.setItem('cc-place-enabled','1'); $('#locatePlaceBtn').disabled=false; void locateCapture({explicit:true}); }
      else { localStorage.removeItem('cc-place-enabled'); capturePosition=null;capturePlaceMatch=null;$('#placeSuggestions').replaceChildren();$('#placeStatus').textContent='Standorterfassung ausgeschaltet. Ortsname bleibt manuell möglich.';$('#locatePlaceBtn').disabled=true; }
    });
    $('#locatePlaceBtn').addEventListener('click', () => {void locateCapture({explicit:true});});
    document.addEventListener('visibilitychange', () => { if(!document.hidden && !$('.view[data-view="capture"]').hidden && placeEnabled())void locateCapture(); });
    // Tageswechsel bei App im Hintergrund: Datum nachziehen, Faelliges buchen.
    document.addEventListener('visibilitychange', safe(async () => {
      if (document.hidden) return;
      const today = todayISO();
      if (today === lastSeenDay) return;
      const old = lastSeenDay;
      lastSeenDay = today;
      const di = $('#dateInput');
      if (di && (!di.value || di.value === old)) di.value = today;
      await refreshAfterRecurringChange();
      renderCapture();
      if (!$('.view[data-view="stats"]').hidden) renderStatistics();
    }));
    $('#clearAmountBtn').addEventListener('click', () => { $('#amountInput').value = ''; });

    // Konten / Transfer
    $('#transferSaveBtn').addEventListener('click', safe(saveTransfer));

    // Statistik: Monats-Navigation
    $('#statsPrev').addEventListener('click', () => {
      state.stats.month = addMonths(state.stats.month, -1); renderStatistics();
    });
    $('#statsNext').addEventListener('click', () => {
      state.stats.month = addMonths(state.stats.month, 1); renderStatistics();
    });

    // Eintrag-Overlay
    $('#editType').addEventListener('click', (e) => {
      const b = e.target.closest('.typebtn'); if (!b) return;
      state.edit.type = b.dataset.type; renderEditOverlay();
    });
    $('#editSave').addEventListener('click', safe(saveEdit));
    $('#editDelete').addEventListener('click', safe(deleteEdit));
    $('#editCancel').addEventListener('click', closeEdit);
    $('#editOverlay').addEventListener('click', (e) => { if (e.target.id === 'editOverlay') closeEdit(); });

    // Kategorie-Overlay
    $('#addCatBtn').addEventListener('click', () => openCatEdit(null));
    $('#catType').addEventListener('change', updateCatRowsVisibility);
    $('#catParent').addEventListener('change', updateCatRowsVisibility);
    $('#catSave').addEventListener('click', safe(saveCat));
    $('#catDelete').addEventListener('click', safe(deleteCat));
    $('#catCancel').addEventListener('click', closeCat);
    $('#catOverlay').addEventListener('click', (e) => { if (e.target.id === 'catOverlay') closeCat(); });

    // Wiederkehrend-Overlay
    $('#addRecurBtn').addEventListener('click', () => openRecurEdit(null));
    $('#recurType').addEventListener('click', (e) => {
      const b = e.target.closest('.typebtn'); if (!b) return;
      state.recur.type = b.dataset.type; renderRecurOverlay();
    });
    $('#recurInterval').addEventListener('change', updateRecurAnchorUI);
    $('#recurSave').addEventListener('click', safe(saveRecur));
    $('#recurDelete').addEventListener('click', safe(deleteRecur));
    $('#recurCancel').addEventListener('click', closeRecur);
    $('#recurOverlay').addEventListener('click', (e) => { if (e.target.id === 'recurOverlay') closeRecur(); });

    // Verlauf: Filter & Suche
    $('#searchInput').addEventListener('input', (e) => { state.filter.q = e.target.value; renderHistory(); });
    $('#filterType').addEventListener('change', (e) => { state.filter.type = e.target.value; renderHistory(); });
    $('#filterCat').addEventListener('change', (e) => { state.filter.cat = e.target.value; renderHistory(); });

    // Sync
    $('#syncSaveBtn').addEventListener('click', saveSyncConfig);
    $('#syncNowBtn').addEventListener('click', () => Sync.syncNow('manual'));
    $('#syncBtn').addEventListener('click', () => Sync.syncNow('manual'));

    // Daten: Export / Import
    $('#exportCsvBtn').addEventListener('click', safe(exportCsv));
    $('#backupBtn').addEventListener('click', safe(exportBackup));
    $('#importBtn').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', (e) => {
      safe(importBackup)(e.target.files[0]); e.target.value = '';
    });
  }

  // ---------- Beleg scannen (nur in der App) ----------
  // Die PWA ruft die native Huelle ueber die Bruecke: dort oeffnet sich die
  // Dokumentenkamera, der Beleg wird aufbereitet und geht an den Mac. Im
  // Browser (Live-Version auf GitHub Pages) gibt es diese Funktion nicht -
  // der Knopf bleibt dann verborgen, statt etwas zu versprechen.
  function nativeBridge() {
    return window.cashCountNative || null;
  }

  function initReceiptScan() {
    const knopf = $('#scanReceiptBtn');
    if (!knopf) return;
    const native = nativeBridge();
    if (!native) return;               // Live-Version im Browser
    knopf.hidden = false;
    // Der native Teil meldet, wenn sich die Zahl der wartenden Belege aendert
    // (der Mac hat bestaetigt, das Geraet loescht seine Kopie).
    window.addEventListener('cashcount:receiptPending', () => { updateScanHint(); });
    knopf.addEventListener('click', async () => {
      knopf.disabled = true;
      try {
        const stand = await native.request('receipt.scan', null);
        if (stand && stand.scanned === false) {
          toast('Kein Beleg aufgenommen.');
        } else if (stand && stand.connected) {
          toast('Beleg aufgenommen — er ist beim Mac.');
        } else {
          toast('Beleg aufgenommen — er geht an den Mac, sobald der Mac da ist.');
        }
      } catch (e) {
        toast('Scan nicht möglich: ' + (e && e.message ? e.message : 'unbekannter Fehler'));
      } finally {
        knopf.disabled = false;
        updateScanHint();
      }
    });
    updateScanHint();
  }

  // Der Hinweis am Knopf: wie viele Belege warten und ob der Mac da ist.
  async function updateScanHint() {
    const hint = $('#scanReceiptHint');
    const native = nativeBridge();
    if (!hint || !native) return;
    try {
      const stand = await native.request('receipt.status', null);
      const wartend = Number(stand && stand.pending) || 0;
      if (wartend > 0) {
        hint.textContent = wartend === 1 ? '1 wartet' : wartend + ' warten';
      } else if (stand && stand.connected) {
        hint.textContent = 'Mac bereit';
      } else {
        hint.textContent = 'Mac suchen';
      }
    } catch (e) {
      hint.textContent = '';
    }
  }

  // ---------- Init ----------
  async function init() {
    applyTheme();
    // Sichtbare Version: zeigt sofort, ob die App den neuen Stand geladen hat.
    const versionEl = document.getElementById('appVersion');
    if (versionEl && typeof CashCountVersion !== 'undefined') {
      const [y, m, d] = CashCountVersion.stand.split('-');
      versionEl.textContent = 'Version ' + CashCountVersion.cache.replace('cashcount-', '') + ' · Stand ' + d + '.' + m + '.' + y;
    }
    await DB.open();
    await DB.ensureSeed(CONFIG);

    // Doppelte Wiederkehr-Buchungen verhindern die deterministischen IDs in
    // generateDueRecurring; Sync startet daher erst NACH dem ersten Rendern.
    Sync.init(CONFIG, { afterPull: loadStateAndRender, onStatus: updateSyncUI });

    state.settings = await DB.getSettings();
    state.accounts = await DB.listAccounts();
    state.categories = await DB.listCategories();
    state.transfers = await DB.listTransfers();
    let created = 0;
    try { created = await generateDueRecurring(); }
    catch (e) { console.error(e); toast('Wiederkehrende Buchungen: ' + e.message); }
    state.transactions = await DB.listTransactions();
    state.recurring = await DB.listRecurring();
    if (created > 0) Sync.markDirty();
    updateSyncUI('', 'info');

    state.capture.accountId = defaultAccountId();
    state.stats.month = monthKey(todayISO());
    $('#dateInput').value = todayISO();
    buildIntervalSelect();
    populateFilterCats();
    renderQuickButtons();
    wireEvents();
    initReceiptScan();
    renderBalance();
    renderCapture();
    renderHistory();
    showView(CONFIG.ui.defaultView || 'capture');

    // Sync zuletzt und ohne await: ein hängendes Netz blockiert die UI nicht.
    if (Sync.isEnabled()) {
      Promise.resolve().then(() => Sync.syncNow('start'))
        .catch((e) => { console.error('Sync-Start:', e); toast('Sync fehlgeschlagen: ' + (e && e.message ? e.message : e)); });
      Sync.startTimer();
    }
  }

  init().catch((e) => console.error('Init-Fehler:', e));

  // In der App wird der Service Worker NICHT registriert: die App liefert
  // ihre Dateien aus dem Bundle und ist damit immer aktuell. Im Browser
  // bleibt er der Grund, warum die App offline startet.
  if ('serviceWorker' in navigator && !window.cashCountNative) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('service-worker.js').catch((e) =>
        console.warn('Service Worker nicht registriert:', e));
    });
  }
})();
