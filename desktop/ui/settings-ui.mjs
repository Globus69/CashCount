import { isCalendarDay, normalizeDesktopData } from '../core/model.mjs';
import { parseDesktopBackup, parseLegacyBackup } from '../core/persistence.mjs';
import { accountBalanceAt, previewAccountCalibration, reconcileAdditionalAccounts } from '../core/accounts.mjs';
import { euroText, parseEuroCents } from '../core/entries.mjs';
import { addStoreType, allStoreTypes, defaultCategoryFor, removeStoreType, renameStoreType, setStoreTypeDefault, storeTypeName } from '../core/catalog.mjs';

const el = (tag, text, parent) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; parent.append(node); return node; };
const labelled = (parent, text, control) => { const label = el('label', text, parent); label.append(control); return control; };
const euroCents = value => {
  const match = /^([+-]?)(\d{1,15})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if (!match) throw new Error('Startwert: Eurobetrag mit höchstens zwei Nachkommastellen eingeben.');
  const cents = (Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'))) * (match[1] === '-' ? -1 : 1);
  if (!Number.isSafeInteger(cents)) throw new Error('Startwert: Betrag ist zu groß.');
  return cents;
};
const newAccountId = () => globalThis.crypto.randomUUID();
const centsText = cents => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
function parseBackup(text) {
  const parsed = JSON.parse(text);
  if (parsed?.meta?.app === 'CashCount' && parsed.meta.version === 2) return { kind: 'CashCount v2', data: parseLegacyBackup(parsed) };
  if (parsed?.meta?.app === 'CashCountDesktop' && parsed.meta.version === 1) return { kind: 'CashCount Desktop v1', data: parseDesktopBackup(parsed) };
  throw new Error('Nicht unterstütztes Backup. Erwartet wird CashCount v2 oder CashCount Desktop v1.');
}
function parseAccountConfig(text, data) {
  const config = JSON.parse(text);
  if (!config || Array.isArray(config) || typeof config !== 'object' || Object.keys(config).some(key => key !== 'additionalAccounts')) throw new Error('Konfiguration muss ein Objekt mit additionalAccounts[] sein.');
  if (!Array.isArray(config.additionalAccounts)) throw new Error('additionalAccounts muss ein Array sein.');
  for (const [index, account] of config.additionalAccounts.entries()) {
    if (!account || Array.isArray(account) || typeof account !== 'object' || Object.keys(account).sort().join(',') !== 'id,name,startBalanceCents') throw new Error(`Eintrag ${index + 1}: id, name und startBalanceCents erforderlich.`);
  }
  reconcileAdditionalAccounts(data, config);
  return config;
}
function summary(data) {
  return `${data.ledger.accounts.length} Konten, ${data.ledger.transactions.length} Buchungen, ${data.ledger.transfers.length} Transfers, ${data.budget.months.length} Monatspläne, ${data.refunds.length} Erstattungszuordnungen`;
}
const bridgeError = cause => cause?.code === 'USER_CANCELLED' ? 'Dateiauswahl abgebrochen.' : (cause?.message ?? String(cause));
const syncDescriptions = new Set([
  'Synchronisierung läuft; Status danach erneut abfragen.',
  'Teilabschluss: Budgetdatei ausstehend; erneute Synchronisierung möglich.',
  'Unterbrochene Synchronisierung: noch keine Datei bestätigt übertragen; erneute Synchronisierung möglich.',
  'Konflikt: lokale und entfernte Änderungen müssen ausdrücklich geprüft werden.',
  'Noch kein Remote-Ledger vorhanden.',
  'Lokale und entfernte Änderungen vorhanden.',
  'Lokale Änderungen warten auf Veröffentlichung.',
  'Entfernte Änderungen warten auf Übernahme.',
  'Lokale und entfernte Daten stimmen überein.',
]);

export function mount(container, ctx) {
  let alive = true;
  let busy = false;
  let message = '';
  let preview = null;
  let previewFileName = '';
  let importError = '';
  let accountConfig = null;
  let accountText = '{\n  "additionalAccounts": []\n}';
  let syncStatus = 'Noch nicht abgefragt.';
  let repoDraft = '';
  let tokenDraft = '';
  let accountDraft = { name: '', euro: '', id: newAccountId() };
  let accountFieldError = '';
  let jsonError = ''; 
  let calibrationDraft = { accountId: '', date: ctx.today(), euro: '' };
  let calibrationPreview = null;
  let calibrationError = '';
  const openHelp = new Set();
  const renderHelpToggle = (buttonParent, boxParent, key, label, body) => {
    const expanded = openHelp.has(key);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'help-button';
    btn.textContent = expanded ? '? Hilfe schließen' : '? Hilfe';
    btn.setAttribute('aria-expanded', String(expanded));
    btn.setAttribute('aria-controls', `help-${key}`);
    btn.setAttribute('aria-label', `Hilfe zu ${label}`);
    btn.addEventListener('click', () => {
      if (openHelp.has(key)) openHelp.delete(key);
      else openHelp.add(key);
      render();
    });
    buttonParent.append(btn);
    if (expanded) {
      const box = document.createElement('div');
      box.className = 'help-box';
      box.setAttribute('id', `help-${key}`);
      box.setAttribute('role', 'region');
      box.setAttribute('aria-label', `Hilfe zu ${label}`);
      el('p', body, box);
      boxParent.append(box);
    }
  };
  const helpControl = (parent, key, title, body) => {
    const row = el('div', undefined, parent);
    row.className = 'setting-header row';
    el('h3', title, row);
    renderHelpToggle(row, parent, key, title, body);
  };
  const inlineHelp = (parent, key, label, body) => renderHelpToggle(parent, parent, key, label, body);
  const native = async (operation, payload) => {
    if (typeof ctx.nativeRequest !== 'function') throw new Error(`Native Bridge fehlt: ${operation}.`);
    return ctx.nativeRequest(operation, payload);
  };
  const report = (cause, kind = 'error') => { message = bridgeError(cause); ctx.notify(message, kind); if (alive) render(); };
  function renderCalibration(data) {
    const section = el('section', undefined, container); section.className = 'panel entry-details';
    helpControl(section, 'calibration', 'Konten zum Stichtag kalibrieren',
      'Gib den tatsächlichen Kontostand zu Beginn des Starttags an. Buchungen an diesem Tag zählen danach. Frühere Buchungen und Umbuchungen bleiben erhalten und werden im Anfangsbestand gegengerechnet. Die Kalibrierung erzeugt keine Einnahme oder Ausgabe. Der geänderte Anfangsbestand wird beim nächsten bewussten GitHub-Sync mit dem iPhone abgeglichen.');
    el('p', 'Kontostand zu Beginn des Stichtags festlegen. Buchungen am Stichtag zählen anschließend; vorhandene Buchungen bleiben erhalten.', section);
    const accounts = data.ledger.accounts;
    if (!accounts.length) { el('p', 'Zuerst ein Konto anlegen oder ein Kassenbuch importieren.', section); return; }
    if (!accounts.some(row => row.id === calibrationDraft.accountId)) calibrationDraft.accountId = accounts[0].id;
    const controls = el('div', undefined, section); controls.className = 'filter-grid';
    const account = document.createElement('select');
    for (const row of accounts) { const opt = document.createElement('option'); opt.value = row.id; opt.textContent = `${row.name}${row.archived ? ' (archiviert)' : ''}`; account.append(opt); }
    account.value = calibrationDraft.accountId; account.disabled = busy; labelled(controls, 'Konto kalibrieren ', account);
    const date = document.createElement('input'); date.type = 'date'; date.value = calibrationDraft.date; date.max = ctx.today(); date.disabled = busy;
    labelled(controls, 'Startdatum / Stichtag ', date);
    const amount = document.createElement('input'); amount.type = 'text'; amount.inputMode = 'decimal'; amount.value = calibrationDraft.euro; amount.disabled = busy;
    labelled(controls, 'Kontostand am Startdatum in Euro ', amount);
    for (const [control, key] of [[account,'accountId'],[date,'date'],[amount,'euro']]) {
      const update = () => { calibrationDraft[key] = control.value; calibrationPreview = null; };
      control.addEventListener('input', update);
      control.addEventListener('change', () => { update(); if (control === account) render(); });
    }
    const saved = data.budget.calibrations?.find(row => row.accountId === calibrationDraft.accountId);
    if (saved) {
      el('p', `Gespeicherter Start: ${saved.date}, zu Tagesbeginn ${euroText(saved.balanceCents)}.`, section);
      const actual = accountBalanceAt(data, saved.accountId, saved.date, { beginning: true });
      if (actual !== saved.balanceCents) el('p', `Durch spätere Änderungen beträgt der rechnerische Stand am Startdatum jetzt ${euroText(actual)}. Bitte die Kalibrierung prüfen.`, section).setAttribute('role', 'status');
    }
    if (calibrationError) el('p', calibrationError, section).setAttribute('role', 'alert');
    const check = el('button', 'Kalibrierung prüfen', section); check.type = 'button'; check.disabled = busy;
    check.addEventListener('click', () => {
      if (busy) return;
      try {
        calibrationError = '';
        if (!isCalendarDay(calibrationDraft.date) || calibrationDraft.date > ctx.today()) throw new Error('Bitte ein gültiges Startdatum wählen, das nicht in der Zukunft liegt.');
        const base = ctx.getData();
        const result = previewAccountCalibration(base, { accountId: calibrationDraft.accountId, date: calibrationDraft.date, balanceCents: parseEuroCents(calibrationDraft.euro) });
        calibrationPreview = { ...result, base: JSON.stringify(base), draft: JSON.stringify(calibrationDraft) };
      } catch (cause) { calibrationPreview = null; calibrationError = cause.message || String(cause); }
      render();
    });
    if (calibrationPreview) {
      const panel = el('div', undefined, section); panel.className = 'calibration-preview stack';
      el('h4', 'Kalibrierung bestätigen', panel);
      el('p', `Bisher zu Tagesbeginn: ${euroText(calibrationPreview.previousBalanceCents)} · Neu: ${euroText(calibrationPreview.calibration.balanceCents)} · Korrektur des Anfangsbestands: ${euroText(calibrationPreview.adjustmentCents)}.`, panel);
      const save = el('button', 'Kalibrierung speichern', panel); save.type = 'button'; save.className = 'primary'; save.disabled = busy;
      save.addEventListener('click', async () => {
        if (busy) return;
        if (!calibrationPreview) { calibrationError = 'Eingaben geändert. Bitte die Kalibrierung erneut prüfen.'; render(); return; }
        try {
          const current = ctx.getData();
          if (JSON.stringify(current) !== calibrationPreview.base || JSON.stringify(calibrationDraft) !== calibrationPreview.draft) {
            calibrationPreview = null; throw new Error('Daten oder Eingaben haben sich geändert. Bitte die Kalibrierung erneut prüfen.');
          }
          const next = calibrationPreview.data;
          busy = true; render();
          await ctx.updateData(Object.assign(current, next));
          calibrationPreview = null; calibrationError = '';
          message = 'Kontostand zum Startdatum kalibriert.'; ctx.notify(message, 'success');
        } catch (cause) { calibrationError = cause.message || String(cause); ctx.notify(calibrationError, 'error'); }
        finally { busy = false; if (alive) render(); }
      });
      const cancel = el('button', 'Kalibrierung abbrechen', panel); cancel.type = 'button'; cancel.disabled = busy;
      cancel.addEventListener('click', () => { calibrationPreview = null; calibrationError = ''; render(); });
    }
  }
  async function loadConfig() {
    try {
      const result = await native('loadAccountConfig', null);
      if (!alive) return;
      const config = result?.additionalAccounts ? result : result?.config;
      if (!config) throw new Error('Native Kontenkonfiguration hat kein additionalAccounts[] geliefert.');
      parseAccountConfig(JSON.stringify(config), ctx.getData());
      accountConfig = config;
      accountText = JSON.stringify(config, null, 2);
      render();
    } catch (cause) { if (alive) report(new Error(`Kontenkonfiguration nicht verfügbar: ${bridgeError(cause)}`)); }
  }
  async function sync(action, payload = {}) {
    if (busy) return;
    busy = true;
    if (action === 'syncNow') syncStatus = 'Synchronisierung läuft.';
    try {
      let result;
      if (action === 'getSyncStatus') result = typeof ctx.getSyncStatus === 'function'
        ? await ctx.getSyncStatus() : await native('github', { action: 'getConfig' });
      else if (action === 'syncNow') {
        if (typeof ctx.syncNow !== 'function') throw new Error('Synchronisierung ist im Desktop-Shell noch nicht angebunden.');
        result = await ctx.syncNow();
      } else result = await native('github', { action, ...payload });
      if (action === 'configure') {
        if (result?.configured !== true) throw new Error('GitHub-Konfiguration wurde nicht bestätigt.');
        tokenDraft = '';
        message = 'Private GitHub-Verbindung konfiguriert.'; ctx.notify(message);
        // Der bekannte Veroeffentlichungsstand wird erst jetzt lesbar: die Kopfzeile
        // zeigt danach an, ob noch ein Sync noetig ist.
        if (typeof ctx.refreshSyncState === 'function') { try { await ctx.refreshSyncState(); } catch { /* Anzeige bleibt bestehen */ } }
      } else if (action === 'getSyncStatus') {
        syncStatus = typeof result === 'string' && syncDescriptions.has(result) ? result
          : result?.configured === true ? 'Private GitHub-Verbindung konfiguriert.'
            : result?.configured === false ? 'Private GitHub-Verbindung nicht konfiguriert.' : 'Sync-Status nicht verfügbar.';
      } else if (action === 'syncNow') {
        const status = result?.status;
        if (status === 'synced') message = 'Synchronisierung abgeschlossen.';
        else if (status === 'pulled') message = 'Entfernte Daten übernommen; Sync-Abschluss bitte prüfen.';
        else if (status === 'partial') message = 'Teilabschluss: Budgetdatei ist noch nicht synchronisiert.';
        else if (status === 'conflict') message = 'Sync-Konflikt: keine Daten überschrieben.';
        else if (status === 'cancelled' || status === 'canceled') message = 'Synchronisierung abgebrochen.';
        else message = 'Synchronisierung nicht bestätigt. Bitte Status erneut prüfen.';
        syncStatus = message;
        ctx.notify(message, status === 'synced' ? 'info' : 'error');
      } else throw new Error('Unbekannte Sync-Aktion.');
    } catch (cause) {
      syncStatus = cause?.code === 'USER_CANCELLED' ? 'Synchronisierung abgebrochen.' : 'Synchronisierung unvollständig. Bitte Status erneut prüfen.';
      report(new Error(syncStatus));
    }
    finally { busy = false; if (alive) render(); }
  }
  let newStoreType = '';
  const renameDrafts = new Map();
  const expenseLeaves = data => {
    const parents = new Set(data.ledger.categories.map(row => row.parentId).filter(Boolean));
    return data.ledger.categories.filter(row => !row.archived && !parents.has(row.id) && (row.type === 'expense' || row.type === 'both'));
  };
  async function changeCatalog(work, success) {
    if (busy) return false;
    let ok = false;
    try {
      const next = work(ctx.getData());
      await ctx.updateData(next);
      ok = true;
      if (success) { message = success; ctx.notify(message, 'success'); }
    } catch (cause) { message = cause?.message || String(cause); ctx.notify(message, 'error'); }
    if (alive) render();
    return ok;
  }
  function renderStoreTypes(data) {
    helpControl(
      container,
      'store-types',
      'Geschäftsarten',
      'Die Startliste ist fest. Eigene Arten kannst du ergänzen, umbenennen und entfernen, solange kein Händler sie nutzt. Die Vorgabe-Kategorie wird beim Buchen eines Belegs vorgeschlagen, wenn die Art des Ladens bekannt ist.',
    );
    const leaves = expenseLeaves(data);
    const table = el('table', undefined, container);
    table.setAttribute('aria-label', 'Geschäftsarten');
    for (const type of allStoreTypes(data)) {
      const row = el('tr', undefined, table);
      const nameCell = el('td', undefined, row);
      if (type.builtin) { el('span', type.name, nameCell); el('small', ' Standard', nameCell); }
      else {
        const input = document.createElement('input'); input.type = 'text'; input.maxLength = 60;
        input.value = renameDrafts.get(type.id) ?? type.name; input.disabled = busy;
        input.setAttribute('aria-label', `Name der Geschäftsart ${type.name}`);
        input.addEventListener('input', () => { renameDrafts.set(type.id, input.value); });
        nameCell.append(input);
      }
      const categoryCell = el('td', undefined, row);
      const select = document.createElement('select'); select.disabled = busy;
      select.setAttribute('aria-label', `Vorgabe-Kategorie für ${type.name}`);
      const none = el('option', '– keine –', select); none.value = '';
      const current = defaultCategoryFor(data, type.id);
      for (const category of leaves) { const option = el('option', category.name, select); option.value = category.id; }
      if (current && !leaves.some(category => category.id === current)) { const gone = el('option', 'Unbekannte Kategorie', select); gone.value = current; }
      select.value = current ?? '';
      select.addEventListener('change', () => { void changeCatalog(d => setStoreTypeDefault(d, type.id, select.value || null)); });
      categoryCell.append(select);
      const actionCell = el('td', undefined, row);
      if (!type.builtin) {
        const rename = el('button', 'Umbenennen', actionCell); rename.type = 'button'; rename.disabled = busy;
        rename.addEventListener('click', () => { void changeCatalog(d => renameStoreType(d, type.id, renameDrafts.get(type.id) ?? type.name), 'Geschäftsart umbenannt.').then(ok => { if (ok) renameDrafts.delete(type.id); }); });
        const remove = el('button', 'Entfernen', actionCell); remove.type = 'button'; remove.disabled = busy;
        remove.addEventListener('click', () => { void changeCatalog(d => removeStoreType(d, type.id), 'Geschäftsart entfernt.'); });
      }
    }
    const fresh = document.createElement('input'); fresh.type = 'text'; fresh.maxLength = 60; fresh.value = newStoreType; fresh.disabled = busy;
    labelled(container, 'Neue Geschäftsart ', fresh);
    fresh.addEventListener('input', () => { newStoreType = fresh.value; });
    const add = el('button', 'Geschäftsart anlegen', container); add.type = 'button'; add.disabled = busy;
    add.addEventListener('click', () => { void changeCatalog(d => addStoreType(d, newStoreType).data, 'Geschäftsart angelegt.').then(ok => { if (ok) { newStoreType = ''; if (alive) render(); } }); });
    const merchants = data.catalog?.merchants ?? [];
    if (merchants.length) {
      const details = el('details', undefined, container);
      el('summary', `Händler (${merchants.length})`, details);
      const list = el('ul', undefined, details);
      for (const merchant of merchants) el('li', `${merchant.name} · ${storeTypeName(data, merchant.storeTypeId) || 'keine Art'}`, list);
    }
  }
  function render() {
    if (!alive) return;
    container.replaceChildren();
    const data = ctx.getData();
    el('h2', 'Einstellungen', container);
    if (message) { const status = el('p', message, container); status.setAttribute('role', 'status'); }
    helpControl(
      container,
      'existing-accounts',
      'Bestehende Konten',
      'Diese Konten stammen aus deinem Kassenbuch. IDs und Buchungen bleiben erhalten. Einen Startbestand änderst du ausdrücklich über die Kontokalibrierung mit Stichtag und Vorschau.',
    );
    const accounts = el('ul', undefined, container);
    for (const account of data.ledger.accounts) el('li', `${account.name} · ${account.id} · Startwert ${centsText(account.startBalanceCents)}`, accounts);
    if (!data.ledger.accounts.length) el('li', 'Keine Konten vorhanden.', accounts);
    renderCalibration(data);

    helpControl(
      container,
      'additional-accounts',
      'Zusätzliche Desktop-Konten',
      'Lege hier freiwillige Konten nur für den Desktop an (z. B. ein separates Sparkonto). Name und Startwert in Euro eingeben (auch negativ oder 0,00). Bestehende Konten und Buchungen werden dabei nicht verändert.',
    );
    el('p', 'Freiwilliges neues Konto. Bestehende Konten bleiben unverändert. Ohne Konten und Kategorien können Sie ein vorhandenes Backup importieren oder die Synchronisierung verbinden.', container);
    const accountName = document.createElement('input'); accountName.type = 'text'; accountName.value = accountDraft.name;
    labelled(container, 'Neuer Kontoname ', accountName);
    accountName.addEventListener('input', () => { accountDraft.name = accountName.value; });
    const accountEuro = document.createElement('input'); accountEuro.type = 'text'; accountEuro.inputMode = 'decimal'; accountEuro.value = accountDraft.euro;
    labelled(container, 'Startwert in Euro ', accountEuro);
    accountEuro.addEventListener('input', () => { accountDraft.euro = accountEuro.value; });
    const idDetails = el('details', undefined, container);
    el('summary', 'Erweitert: dauerhafte Konto-ID', idDetails);
    el('p', 'Die ID wird automatisch erzeugt. Vor dem ersten Speichern kann sie geändert werden.', idDetails);
    inlineHelp(
      idDetails,
      'account-id',
      'Erweitert: dauerhafte Konto-ID',
      'Jedes Konto braucht eine eindeutige dauerhafte ID (standardmäßig eine zufällige UUID). Ändere sie nur, wenn du auf einem zweiten Mac exakt dieselbe Konto-ID wiederherstellen willst.',
    );
    const accountId = document.createElement('input'); accountId.type = 'text'; accountId.value = accountDraft.id;
    labelled(idDetails, 'Konto-ID ', accountId);
    accountId.addEventListener('input', () => { accountDraft.id = accountId.value; });
    if (accountFieldError) { const error = el('p', accountFieldError, container); error.setAttribute('role', 'alert'); }
    const addAccount = el('button', 'Neues Konto anlegen', container); addAccount.type = 'button'; addAccount.disabled = busy || accountConfig === null;
    addAccount.addEventListener('click', async () => {
      if (busy) return;
      accountFieldError = '';
      let nativeSaved = false;
      try {
        const name = accountDraft.name.trim();
        if (!name) throw new Error('Kontoname: Bitte einen Namen eingeben.');
        const startBalanceCents = euroCents(accountDraft.euro);
        const id = accountDraft.id;
        if (!id || id.trim() !== id) throw new Error('Konto-ID: Bitte eine gültige dauerhafte ID eingeben.');
        const current = parseAccountConfig(accountText, ctx.getData());
        const existing = current.additionalAccounts.find(account => account.id === id);
        const config = existing && existing.name === name && existing.startBalanceCents === startBalanceCents
          ? current : { additionalAccounts: [...current.additionalAccounts, { id, name, startBalanceCents }] };
        reconcileAdditionalAccounts(ctx.getData(), config);
        busy = true;
        const result = await native('saveAccountConfig', { config });
        if (result?.saved !== true) throw new Error('Kontenkonfiguration wurde nicht bestätigt.');
        nativeSaved = true;
        accountConfig = config;
        accountText = JSON.stringify(config, null, 2);
        await ctx.updateData(reconcileAdditionalAccounts(ctx.getData(), config));
        accountDraft = { name: '', euro: '', id: newAccountId() };
        message = 'Neues Desktop-Konto angelegt und gespeichert.'; ctx.notify(message);
      } catch (cause) {
        const detail = bridgeError(cause);
        accountFieldError = /[Nn]ame|name/.test(detail) ? `Kontoname: ${detail}` : /[Ii][Dd]/.test(detail) ? `Konto-ID: ${detail}` : detail;
        report(nativeSaved ? new Error(`Kontenkonfiguration gesichert; Desktop-Kontoübernahme fehlgeschlagen: ${detail}`) : new Error(accountFieldError));
      } finally { busy = false; if (alive) render(); }
    });
    const jsonDetails = el('details', undefined, container);
    el('summary', 'Erweitert: Konfiguration als JSON', jsonDetails);
    el('p', 'Technische Konfiguration aller freiwilligen Zusatzkonten mit additionalAccounts, ID, Name und startBalanceCents.', jsonDetails);
    inlineHelp(
      jsonDetails,
      'account-json',
      'Erweitert: Konfiguration als JSON',
      'Erwartetes Format: {"additionalAccounts":[{"id":"konto-id","name":"Kontoname","startBalanceCents":10000}]}. Beträge stehen in ganzen Cent (10000 = 100,00 €). Bereits angelegte Konten bleiben mit derselben ID erhalten.',
    );
    const accountEditor = document.createElement('textarea'); accountEditor.rows = 7; accountEditor.cols = 60; accountEditor.value = accountText;
    labelled(jsonDetails, 'Konfiguration als JSON ', accountEditor);
    accountEditor.addEventListener('input', () => { accountText = accountEditor.value; });
    if (jsonError) { const error = el('p', jsonError, jsonDetails); error.setAttribute('role', 'alert'); }
    const saveConfig = el('button', 'Kontenkonfiguration prüfen und speichern', jsonDetails); saveConfig.type = 'button'; saveConfig.disabled = busy || accountConfig === null;
    saveConfig.addEventListener('click', async () => {
      if (busy) return;
      let nativeSaved = false;
      try {
        jsonError = '';
        const config = parseAccountConfig(accountText, ctx.getData());
        busy = true;
        const result = await native('saveAccountConfig', { config });
        if (result?.saved !== true) throw new Error('Kontenkonfiguration wurde nicht bestätigt.');
        nativeSaved = true;
        accountConfig = config;
        const next = reconcileAdditionalAccounts(ctx.getData(), config);
        await ctx.updateData(next);
        message = 'Kontenkonfiguration gespeichert und Desktop-Konten übernommen.'; ctx.notify(message);
      } catch (cause) {
        jsonError = `Konfiguration als JSON: ${bridgeError(cause)}`;
        report(nativeSaved
          ? new Error(`Kontenkonfiguration gesichert; Desktop-Kontoübernahme fehlgeschlagen: ${bridgeError(cause)}`)
          : cause);
      }
      finally { busy = false; if (alive) render(); }
    });

    renderStoreTypes(data);

    helpControl(
      container,
      'import-export',
      'Import und Export',
      'Import: Unterstützt CashCount v2 (iPhone-Backup) und CashCount Desktop v1. Nach Auswahl siehst du erst eine Vorschau; erst nach Bestätigung wird der Desktop-Bestand ersetzt (Vorher-Sicherung bleibt lokal). Export: Schreibt eine vollständige JSON-Sicherung ohne Zugangsdaten oder Sync-Status.',
    );
    const file = document.createElement('input'); file.type = 'file'; file.accept = '.json,application/json';
    labelled(container, 'Backup auswählen ', file);
    file.addEventListener('change', async () => {
      preview = null;
      previewFileName = '';
      importError = '';
      let pickedName = '';
      try {
        const selected = file.files?.[0]; if (!selected) return;
        pickedName = selected.name || 'Ausgewählte Datei';
        if (selected.name && !/\.json$/i.test(selected.name)) throw new Error('Bitte eine JSON-Sicherung wählen.');
        if (selected.size > 20_000_000) throw new Error('Backup überschreitet 20 MB.');
        preview = parseBackup(await selected.text());
        previewFileName = pickedName;
        message = `Importvorschau: ${preview.kind} · ${summary(preview.data)}.`;
      } catch (cause) {
        previewFileName = pickedName;
        importError = bridgeError(cause);
        report(cause);
        return;
      }
      render();
    });
    if (previewFileName) {
      el('p', `Ausgewählte Datei: ${previewFileName}`, container);
    }
    if (importError) {
      const error = el('p', importError, container);
      error.className = 'error';
      error.setAttribute('role', 'alert');
    }
    if (preview) {
      const old = summary(data), incoming = summary(preview.data);
      el('p', `Importvorschau (${preview.kind}): Aktuell: ${old}. Nach Import: ${incoming}. Der gesamte Desktop-Datenbestand wird ersetzt.`, container);
      const confirm = document.createElement('input'); confirm.type = 'checkbox';
      labelled(container, 'Vollständigen Ersatz bestätigen ', confirm);
      const importButton = el('button', 'Geprüftes Backup importieren', container); importButton.type = 'button'; importButton.disabled = true;
      confirm.addEventListener('change', () => { importButton.disabled = busy || !confirm.checked; });
      importButton.addEventListener('click', async () => {
        if (!confirm.checked || busy || !preview) return;
        busy = true;
        importError = '';
        try {
          const next = normalizeDesktopData(preview.data);
          await ctx.updateData(next, { reason: 'import', createBackup: true, allowReplace: true });
          preview = null; previewFileName = ''; message = 'Backup vollständig importiert.'; ctx.notify(message);
        } catch (cause) { importError = bridgeError(cause); report(cause); }
        finally { busy = false; if (alive) render(); }
      });
    }
    const exportButton = el('button', 'Desktop-Backup als JSON exportieren', container); exportButton.type = 'button'; exportButton.disabled = busy;
    exportButton.addEventListener('click', async () => {
      if (busy) return; busy = true;
      try { await native('exportBackup', { data: normalizeDesktopData(ctx.getData()) }); message = 'Backup exportiert.'; ctx.notify(message); }
      catch (cause) { report(cause); }
      finally { busy = false; if (alive) render(); }
    });
    inlineHelp(
      container,
      'export-backup',
      'Desktop-Backup als JSON exportieren',
      'Speichert Konten, Buchungen, Budgets, Ziele, Planposten, Umschläge und Erstattungen in eine frei wählbare JSON-Datei. Dein GitHub-Zugangsschlüssel und Sync-Checkpoints werden niemals exportiert.',
    );

    helpControl(
      container,
      'github-sync',
      'Private GitHub-Synchronisierung',
      'Verbinde ein ausschließlich privates GitHub-Repository (Eigentümer/Name) mit einem Fine-grained Access Token (Berechtigung Contents: Read and write). Öffentliche Repositories werden aus Datenschutzgründen abgewiesen; der Schlüssel bleibt nur während der laufenden Sitzung im Arbeitsspeicher.',
    );
    el('p', 'Das vorhandene mobile Ledger-v2-JSON und die separate Budgetdatei werden getrennt synchronisiert.', container);
    const form = el('form', undefined, container);
    const repo = document.createElement('input'); repo.type = 'text'; repo.placeholder = 'Eigentümer/privates-repo'; repo.required = true; repo.value = repoDraft; repo.addEventListener('input', () => { repoDraft = repo.value; });
    labelled(form, 'Repository ', repo);
    const token = document.createElement('input'); token.type = 'password'; token.autocomplete = 'off'; token.required = true; token.value = tokenDraft; token.addEventListener('input', () => { tokenDraft = token.value; });
    labelled(form, 'GitHub-Token ', token);
    const configure = el('button', 'Verbindung konfigurieren', form); configure.type = 'submit'; configure.disabled = busy;
    form.addEventListener('submit', event => {
      event.preventDefault(); if (busy) return;
      const name = repo.value.trim(); repoDraft = repo.value;
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(name) || name.includes('..')) { report(new Error('Repository als Eigentümer/Name eingeben.')); return; }
      const value = token.value; tokenDraft = value; token.value = '';
      if (!value) { report(new Error('Token eingeben.')); return; }
      void sync('configure', { repo: name, token: value });
    });
    el('p', `Sync-Status: ${syncStatus}`, container);
    const statusButton = el('button', 'Sync-Status abrufen', container); statusButton.type = 'button'; statusButton.disabled = busy;
    statusButton.addEventListener('click', () => { void sync('getSyncStatus'); });
    const syncButton = el('button', 'Jetzt synchronisieren', container); syncButton.type = 'button'; syncButton.disabled = busy;
    syncButton.addEventListener('click', () => { void sync('syncNow'); });
    inlineHelp(
      container,
      'sync-actions',
      'Sync-Status abrufen und Jetzt synchronisieren',
      'Sync-Status abrufen liest nur lesend und verändert nichts. Jetzt synchronisieren prüft cashcount-data.json (iPhone) und cashcount-budget-desktop.json (Desktop) getrennt und fragt bei Konflikten immer vor dem Überschreiben nach.',
    );
  }
  const unsubscribe = ctx.subscribe(render);
  render(); void loadConfig();
  return () => { alive = false; tokenDraft = ''; unsubscribe?.(); container.replaceChildren(); };
}
