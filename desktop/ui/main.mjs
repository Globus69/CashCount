import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { createSyncClient, fingerprint, budgetPart, LEDGER_FILE, BUDGET_FILE } from '../core/sync.mjs';
import { localSyncHashes, sameSyncHashes, pendingSyncState, SYNC_PENDING, SYNC_SYNCED, SYNC_UNKNOWN } from '../core/sync-pending.mjs';
import { reconcileAdditionalAccounts } from '../core/accounts.mjs';
import { hasNativeBridge, nativeRequest } from './native-bridge.mjs';
import { bindNativeEvents } from './native-events.mjs';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));
}

// Die Navigation ist nach Aufgaben gegliedert (B0.6, freigegeben am
// 2026-12-12): erst Erfassen, dann die Buchungen, dann Auswerten, Planen und
// Einrichten. Die Gruppenüberschriften orientieren nur - angeklickt wird der
// Eintrag darunter. "TODO & Ideen" steht getrennt ganz oben: es ist kein
// Arbeitsbereich, sondern führt durch die Iterationen.
const NAV_GROUPS = [
  {
    id: 'erfassen', label: 'Erfassen',
    items: [
      ['entries', 'Neue Buchung', './entries-ui.mjs'],
      ['receipts', 'Belege', './receipts-ui.mjs'],
      ['import', 'Kontoauszug', './import-ui.mjs'],
    ],
  },
  {
    id: 'buchungen', label: 'Buchungen',
    items: [
      ['expenses', 'Buchungen & Zuordnung', './expenses-ui.mjs'],
      ['refunds', 'Erstattungen', './refunds-ui.mjs'],
    ],
  },
  {
    id: 'auswerten', label: 'Auswerten',
    items: [
      ['analytics', 'Auswertungen', './analytics-ui.mjs'],
      ['contracts', 'Verträge & Fixkosten', './contracts-ui.mjs'],
    ],
  },
  {
    id: 'planen', label: 'Planen',
    items: [
      ['budget', 'Monatsbudget', './budgets-ui.mjs'],
      ['distribution', 'Verteilung', './distribution-ui.mjs'],
      ['envelopes', 'Umschläge', './envelopes-ui.mjs'],
      ['goals', 'Ziele & Rücklagen', './goals-ui.mjs'],
      ['planning', 'Prognose', './planning-ui.mjs'],
    ],
  },
  {
    id: 'einrichten', label: 'Einrichten',
    items: [
      ['categories', 'Kategorien', './categories-ui.mjs'],
      ['settings', 'Einstellungen', './settings-ui.mjs'],
    ],
  },
];
const NAV_FIRST = [['todo', 'TODO & Ideen', './todo-ui.mjs']];
const pages = [...NAV_FIRST, ...NAV_GROUPS.flatMap(group => group.items)];

export function localToday(now = new Date()) {
  const y = String(now.getFullYear()).padStart(4, '0');
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const isEmptyRoot = data => Object.keys(data.ledger.settings).length === 0 && data.envelopes.settings === null &&
  data.ledger.accounts.length === 0 && data.ledger.categories.length === 0 &&
  data.ledger.transactions.length === 0 && data.ledger.transfers.length === 0 && data.ledger.recurring.length === 0 &&
  data.budget.months.length === 0 && data.budget.templates.length === 0 && data.budget.carryovers.length === 0 &&
  data.plans.events.length === 0 && data.plans.links.length === 0 && data.goals.length === 0 &&
  data.envelopes.buckets.length === 0 && data.envelopes.allocations.length === 0 && data.refunds.length === 0 &&
  (data.annotations?.length ?? 0) === 0 && (data.receipts?.length ?? 0) === 0 &&
  ['storeTypes', 'storeTypeDefaults', 'merchants', 'products'].every(k => (data.catalog?.[k]?.length ?? 0) === 0);

export function createAppStore(request = nativeRequest, onListenerError = () => {}) {
  let data = null;
  let revision = 0;
  let tail = Promise.resolve();
  let wasMissing = false;
  const listeners = new Set();
  const copies = new WeakMap();
  const snapshot = () => {
    if (data === null) return null;
    const copy = structuredClone(data);
    copies.set(copy, revision);
    return copy;
  };
  const publish = next => {
    data = next;
    revision++;
    for (const listener of [...listeners]) {
      try { listener(snapshot()); }
      catch (error) { onListenerError(error); }
    }
  };
  return {
    getData: snapshot,
    get revision() { return revision; },
    get wasMissing() { return wasMissing; },
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('listener muss eine Funktion sein');
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async load() {
      const loaded = await request('loadState', null);
      const config = await request('loadAccountConfig', null);
      const base = loaded === null ? createEmptyDesktopData() : normalizeDesktopData(loaded);
      const reconciled = reconcileAdditionalAccounts(base, config ?? { additionalAccounts: [] });
      if (reconciled.ledger.accounts.length !== base.ledger.accounts.length) {
        const saved = await request('saveState', { data: reconciled });
        if (saved?.saved !== true) throw new Error('Zusatzkonten konnten nicht gespeichert werden.');
      }
      wasMissing = loaded === null;
      publish(reconciled);
      return snapshot();
    },
    updateData(next, options = {}) {
      const work = async () => {
        if (data === null) throw new Error('Daten wurden noch nicht geladen.');
        const base = copies.get(next);
        if (base !== undefined && base !== revision && !options.allowReplace) {
          const error = new Error('Die Daten haben sich geändert. Bitte den Bereich neu laden.');
          error.code = 'STALE_SNAPSHOT';
          throw error;
        }
        const canonical = normalizeDesktopData(next);
        const replace = options.reason === 'import' && options.createBackup === true && options.allowReplace === true;
        const result = await request(replace ? 'replaceState' : 'saveState', { data: canonical });
        if (result?.saved !== true) throw new Error('Speichern wurde nicht bestätigt.');
        publish(canonical);
        wasMissing = false;
        return snapshot();
      };
      const result = tail.then(work);
      tail = result.catch(() => {});
      return result;
    },
  };
}

export function mountApp(root = document) {
  bindNativeEvents();
  const navigation = root.getElementById('navigation');
  const view = root.getElementById('view');
  const title = root.getElementById('page-title');
  const status = root.getElementById('storage-status');
  const brandMark = root.getElementById('brand-mark');
  const notice = root.getElementById('notice');
  const syncDecision = root.getElementById('sync-decision');
  if (!navigation || !view || !title || !status || !notice || !syncDecision) throw new Error('App-Shell unvollständig');
  const store = createAppStore(nativeRequest, () => notify('Der Bereich konnte nicht aktualisiert werden. Bitte erneut öffnen.', 'error'));
  let page = 'entries';
  let cleanup = null;
  let loading = true;
  let loadError = null;
  let initialEmpty = false;
  let renderId = 0;
  let checkpoint = null;
  let activeJournal = null;
  // Sync-Anzeige: publishedHashes = zuletzt bekannter veroeffentlichter Stand,
  // localHashes = letzter lokaler Stand, localChanged = lokale Aenderung seitdem.
  let publishedHashes = null;
  let publishedVersion = 0;
  let localHashes = null;
  let localChanged = false;
  let syncState = SYNC_UNKNOWN;
  let syncInProgress = false;
  let statusBaseMessage = 'Lokal geladen';
  // A durable marker is written before an operation can change either side.
  // After a crash it forces a fresh remote inspection instead of reusing an
  // old root/checkpoint pair as a write base.
  const recoveryMarker = { ledgerSha: null, budgetSha: null, ledgerHash: null, budgetHash: null, budgetRevision: 0 };
  const isRecoveryMarker = state => state && Object.keys(recoveryMarker).every(key => state[key] === recoveryMarker[key]);
  const syncClient = createSyncClient({
    readFile: file => nativeRequest('github', { action: 'read', file }),
    writeFile: async (file, content, expectedSha) => {
      if (!activeJournal) throw new Error('Sync-Journal fehlt vor Remote-Write.');
      if (file === BUDGET_FILE) {
        const written = JSON.parse(content);
        if (await fingerprint(activeJournal.candidate) !== activeJournal.budgetHash ||
            await fingerprint(budgetPart(written)) !== activeJournal.budgetHash)
          throw new Error('Budgetkandidat weicht vom Sync-Journal ab. Ursprünglichen Stand wiederherstellen und erneut synchronisieren.');
      }
      const saved = await nativeRequest('github', { action: 'write', file, content, expectedSha });
      if (!activeJournal) throw new Error('Sync-Journal fehlt nach Remote-Write.');
      const kind = file === LEDGER_FILE ? 'ledger' : file === BUDGET_FILE ? 'budget' : null;
      if (!kind || typeof saved?.sha !== 'string') throw new Error('Ungültige Remote-Bestätigung.');
      const confirmed = await nativeRequest('confirmSyncJournal', { file: kind, sha: saved.sha });
      if (confirmed?.saved !== true) throw new Error('Remote-Bestätigung konnte nicht journalisiert werden.');
      activeJournal[kind === 'ledger' ? 'confirmedLedgerSha' : 'confirmedBudgetSha'] = saved.sha;
      return saved;
    },
  });
  // Contract (T1/T5/T7): a journal without any confirmed remote write proves no
  // remote ownership and may be discarded via discardSyncJournal; local
  // bookings are never discarded. Confirmed journals can only be finished.
  const journalConfirmed = journal => !!(journal?.confirmedLedgerSha || journal?.confirmedBudgetSha);
  async function localMatchesJournal(journal, local = store.getData()) {
    return await fingerprint(journal.candidate) === journal.budgetHash &&
      await fingerprint(budgetPart(local)) === journal.budgetHash &&
      await fingerprint(local.ledger) === journal.ledgerHash;
  }
  async function discardJournal() {
    const result = await nativeRequest('discardSyncJournal', null);
    if (result?.saved !== true) throw new Error('Unbestätigtes Sync-Journal konnte nicht verworfen werden.');
    activeJournal = null;
  }
  async function recoverJournal(journal) {
    if (journal.version !== 1 || !journal.base || !journal.candidate || typeof journal.ledgerHash !== 'string' || typeof journal.budgetHash !== 'string')
      throw new Error('Ungültige Sync-Journal-Version.');
    const confirmed = journalConfirmed(journal);
    if (!await localMatchesJournal(journal)) {
      // (a) Unconfirmed intent and local data changed since begin: discard the
      // intent and continue with a fresh inspection of the current local data.
      if (!confirmed) return discardJournal();
      throw new Error('Lokaler Stand weicht vom Sync-Journal ab. Bitte Konflikt prüfen.');
    }
    const [ledger, budget] = await Promise.all([
      nativeRequest('github', { action: 'read', file: LEDGER_FILE }),
      nativeRequest('github', { action: 'read', file: BUDGET_FILE }),
    ]);
    const ledgerSha = !ledger || ledger.missing ? null : ledger.sha;
    const budgetSha = !budget || budget.missing ? null : budget.sha;
    const expectedLedger = journal.confirmedLedgerSha ?? journal.base.ledgerSha;
    const expectedBudget = journal.confirmedBudgetSha ?? journal.base.budgetSha;
    if (ledgerSha !== expectedLedger || budgetSha !== expectedBudget) {
      // (b) Remote moved and no own write is confirmed: discard the intent so
      // inspect can offer the regular conflict choice (remote or local).
      if (!confirmed) return discardJournal();
      throw new Error('Remote-SHA weicht vom belegten Sync-Journal ab. Konflikt prüfen; kein automatischer Write.');
    }
    const revision = budgetSha === null ? 0 : JSON.parse(budget.content).revision;
    const expectedRevision = journal.base.budgetRevision + (journal.confirmedBudgetSha ? 1 : 0);
    if (revision !== expectedRevision) {
      if (!confirmed) return discardJournal();
      throw new Error('Remote-Budgetrevision weicht vom Sync-Journal ab.');
    }
    if (journal.confirmedBudgetSha) {
      const complete = { ...journal.base, ledgerSha, budgetSha, ledgerHash: journal.ledgerHash,
        budgetHash: journal.budgetHash, budgetRevision: revision };
      await persistCheckpoint(complete);
      await nativeRequest('clearSyncJournal', null);
      activeJournal = null;
    } else if (journal.confirmedLedgerSha) {
      checkpoint = { ...journal.base, ledgerSha, ledgerHash: journal.ledgerHash, pendingBudget: true };
      activeJournal = journal;
    } else {
      // No remote write was confirmed. Retain the durable intent and retry
      // against its inspected base; native clear requires a final checkpoint.
      checkpoint = journal.base;
      activeJournal = journal;
    }
  }
  async function ensureCheckpoint() {
    const config = await nativeRequest('github', { action: 'getConfig' });
    if (!config?.configured || typeof config.repo !== 'string') throw new Error('Bitte zuerst die private GitHub-Verbindung konfigurieren.');
    const loaded = await nativeRequest('loadSyncState', null);
    checkpoint = loaded === null || isRecoveryMarker(loaded) ? null : { version: 1, ...loaded };
    setPublishedHashes(checkpoint);
    activeJournal = null;
    const journal = await nativeRequest('loadSyncJournal', null);
    if (journal !== null) await recoverJournal(journal);
  }
  async function persistCheckpoint(next) {
    const state = {
      ledgerSha: next.ledgerSha,
      budgetSha: next.budgetSha,
      ledgerHash: next.ledgerHash,
      budgetHash: next.budgetHash,
      budgetRevision: next.budgetRevision,
    };
    if (next.pendingBudget === true) state.pendingBudget = true;
    const result = await nativeRequest('saveSyncState', { state });
    if (result?.saved !== true) throw new Error('Sync-Checkpoint wurde nicht gespeichert. Bitte erneut prüfen.');
    checkpoint = { version: 1, ...state };
    setPublishedHashes(checkpoint);
  }
  async function finishJournal() {
    if (!activeJournal) return;
    // synced without any write leaves an unconfirmed journal; native clear
    // requires a confirmed budget write, so it is discarded instead.
    if (journalConfirmed(activeJournal)) {
      const result = await nativeRequest('clearSyncJournal', null);
      if (result?.saved !== true) throw new Error('Sync-Journal konnte nicht abgeschlossen werden.');
    } else await discardJournal();
    activeJournal = null;
  }
  async function markRecoveryRequired() {
    await persistCheckpoint(recoveryMarker);
    checkpoint = null;
  }

  function setStatus(message, kind = 'ready') {
    status.textContent = message;
    status.dataset.kind = kind;
  }
  // Der Zustand darf nie nur farblich erkennbar sein: der Kreis bekommt einen
  // Text fuer Screenreader und Tooltip, die Kopfzeile nennt den Zustand im Klartext.
  const BRAND_LABELS = {
    [SYNC_PENDING]: 'Sync nötig: lokale Änderungen warten auf Veröffentlichung.',
    [SYNC_SYNCED]: 'Synchronisiert: lokale Daten entsprechen dem veröffentlichten Stand.',
    [SYNC_UNKNOWN]: 'Sync-Status unbekannt: noch kein veröffentlichter Stand vorhanden.',
  };
  function setBrandState(state) {
    if (!brandMark) return;
    brandMark.dataset.state = state;
    const label = BRAND_LABELS[state] ?? BRAND_LABELS[SYNC_UNKNOWN];
    brandMark.setAttribute('aria-label', label);
    brandMark.setAttribute('title', label);
  }
  function setPublishedHashes(value) {
    publishedVersion++;
    publishedHashes = value && typeof value.ledgerHash === 'string' && typeof value.budgetHash === 'string'
      ? { ledgerHash: value.ledgerHash, budgetHash: value.budgetHash }
      : null;
  }
  async function refreshPendingState() {
    const data = store.getData();
    if (!data) return syncState;
    let hashes = null;
    try { hashes = await localSyncHashes(data); }
    catch { return syncState; }
    if (localHashes && !sameSyncHashes(localHashes, hashes)) localChanged = true;
    localHashes = hashes;
    syncState = pendingSyncState({ local: hashes, published: publishedHashes, changed: localChanged });
    return syncState;
  }
  function applySyncState(baseMessage = statusBaseMessage, baseKind = 'ready') {
    if (syncState === SYNC_PENDING) {
      setStatus(`${baseMessage} · Sync nötig`, 'pending');
      setBrandState(SYNC_PENDING);
    } else if (syncState === SYNC_SYNCED) {
      setStatus('Synchronisiert', 'synced');
      setBrandState(SYNC_SYNCED);
    } else {
      setStatus(baseMessage, baseKind);
      setBrandState(SYNC_UNKNOWN);
    }
  }
  // Liest nur den bereits gespeicherten Checkpoint, ohne Netz und ohne Journal-Rettung.
  // Ein zwischenzeitlich aktualisierter Stand (z. B. durch einen laufenden Sync) gewinnt.
  async function loadPublishedState() {
    const version = publishedVersion;
    try {
      const loaded = await nativeRequest('loadSyncState', null);
      if (version !== publishedVersion) return;
      setPublishedHashes(loaded === null || isRecoveryMarker(loaded) ? null : loaded);
    } catch {
      if (version === publishedVersion) setPublishedHashes(null);
    }
  }
  // Frischt den bekannten Veroeffentlichungsstand auf (z. B. nach dem Verbinden mit dem Repository).
  async function refreshSyncState() {
    if (syncInProgress) return syncState;
    try { await ensureCheckpoint(); }
    catch { await loadPublishedState(); }
    await refreshPendingState();
    if (!syncInProgress) applySyncState(statusBaseMessage);
    return syncState;
  }
  // Liest nur lokal (Datei und Hash), ohne Netz und ohne Journal-Rettung.
  async function refreshPublishedState() {
    await loadPublishedState();
    await refreshPendingState();
    if (!syncInProgress) applySyncState(statusBaseMessage);
  }
  // Erfolgs- und Infomeldungen verschwinden nach einiger Zeit von selbst;
  // Fehler bleiben stehen, bis die naechste Meldung kommt.
  let noticeTimer = null;
  function notify(message, kind = 'info') {
    if (noticeTimer !== null) { clearTimeout(noticeTimer); noticeTimer = null; }
    notice.textContent = String(message);
    notice.dataset.kind = kind;
    notice.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    notice.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
    notice.hidden = false;
    if (kind !== 'error' && typeof setTimeout === 'function') {
      noticeTimer = setTimeout(() => { noticeTimer = null; notice.hidden = true; }, 8000);
      noticeTimer?.unref?.();
    }
  }
  function node(tag, content, className) {
    const element = root.createElement(tag);
    if (content !== undefined) element.textContent = content;
    if (className) element.className = className;
    return element;
  }
  function button(label, action, primary = false) {
    const element = node('button', label, primary ? 'primary' : undefined);
    element.type = 'button';
    element.addEventListener('click', action);
    return element;
  }
  async function save(next, options) {
    setStatus('Speichern …', 'saving');
    try {
      const result = await store.updateData(next, options);
      initialEmpty = false;
      statusBaseMessage = 'Lokal gespeichert';
      await refreshPendingState();
      applySyncState(statusBaseMessage);
      return result;
    } catch (error) {
      setStatus('Speichern fehlgeschlagen', 'error');
      notify(error.message || 'Speichern fehlgeschlagen.', 'error');
      throw error;
    }
  }
  function decideSync(message, remoteExists) {
    return new Promise(resolve => {
      syncDecision.replaceChildren();
      syncDecision.hidden = false;
      const previousFocus = root.activeElement;
      syncDecision.setAttribute('role', 'dialog');
      syncDecision.setAttribute('aria-modal', 'true');
      syncDecision.setAttribute('aria-labelledby', 'sync-decision-title');
      navigation.inert = true;
      view.inert = true;
      const actions = node('div', undefined, 'state-actions');
      const finish = choice => { syncDecision.hidden = true; syncDecision.replaceChildren(); syncDecision.removeEventListener?.('keydown', onKeydown); navigation.inert = false; view.inert = false; previousFocus?.focus?.(); resolve(choice); };
      const onKeydown = event => {
        if (event.key === 'Escape') { event.preventDefault(); finish('cancel'); }
        if (event.key !== 'Tab') return;
        const buttons = actions.querySelectorAll('button');
        const first = buttons[0], last = buttons[buttons.length - 1];
        if (event.shiftKey && root.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && root.activeElement === last) { event.preventDefault(); first.focus(); }
      };
      syncDecision.addEventListener('keydown', onKeydown);
      const heading = node('h2', 'Synchronisierung prüfen');
      heading.id = 'sync-decision-title';
      syncDecision.append(heading, node('p', message));
      if (remoteExists) actions.append(button('Remote-Daten übernehmen', () => finish('remote'), true));
      actions.append(button('Lokale Daten veröffentlichen', () => finish('local')));
      actions.append(button('Abbrechen', () => finish('cancel')));
      syncDecision.append(actions);
      actions.querySelector('button')?.focus();
    });
  }
  // One app-wide lock for all sync entry points: ensureCheckpoint resets
  // activeJournal, so a status query must never run inside a running sync
  // (independent of which settings view instance triggered it).
  let syncTail = Promise.resolve();
  let syncRunning = 0;
  const exclusive = work => {
    const run = syncTail.then(work);
    syncTail = run.catch(() => {});
    return run;
  };
  async function getSyncStatus() {
    if (syncRunning > 0) return 'Synchronisierung läuft; Status danach erneut abfragen.';
    return exclusive(inspectSyncStatus);
  }
  async function syncNow() {
    syncRunning++;
    try { return await exclusive(runSync); }
    finally { syncRunning--; }
  }
  async function inspectSyncStatus() {
    await ensureCheckpoint();
    await refreshPendingState();
    applySyncState(statusBaseMessage);
    const result = await syncClient.inspect(store.getData(), checkpoint);
    if (result.status === 'invalid') throw new Error(result.error?.message || 'Remote-Daten sind ungültig.');
    if (activeJournal?.confirmedLedgerSha) return 'Teilabschluss: Budgetdatei ausstehend; erneute Synchronisierung möglich.';
    if (activeJournal) return 'Unterbrochene Synchronisierung: noch keine Datei bestätigt übertragen; erneute Synchronisierung möglich.';
    if (result.status === 'conflict') return 'Konflikt: lokale und entfernte Änderungen müssen ausdrücklich geprüft werden.';
    if (!result.remote) return 'Noch kein Remote-Ledger vorhanden.';
    if (result.localChanged && result.remoteChanged) return 'Lokale und entfernte Änderungen vorhanden.';
    if (result.localChanged) return 'Lokale Änderungen warten auf Veröffentlichung.';
    if (result.remoteChanged) return 'Entfernte Änderungen warten auf Übernahme.';
    return 'Lokale und entfernte Daten stimmen überein.';
  }
  async function performSync() {
    await ensureCheckpoint();
    const local = store.getData();
    if (activeJournal && !await localMatchesJournal(activeJournal, local))
      throw new Error('Lokaler Stand weicht vom Sync-Journal ab. Ursprünglichen Stand wiederherstellen und erneut synchronisieren.');
    const emptyLocal = isEmptyRoot(local);
    const startingRevision = store.revision;
    const inspected = await syncClient.inspect(local, checkpoint);
    if (inspected.status === 'invalid') throw new Error(inspected.error?.message || 'Remote-Daten sind ungültig.');
    if (emptyLocal && !inspected.remote) throw new Error('Weder lokale Daten noch ein Remote-Ledger vorhanden. Bitte zuerst ein Backup importieren.');
    if (!activeJournal && inspected.status === 'ready' && !inspected.localChanged && !inspected.remoteChanged && inspected.checkpoint.budgetSha !== null) {
      await persistCheckpoint(inspected.checkpoint);
      return { status: 'synced', message: 'Bereits synchron.' };
    }
    let choice;
    if (emptyLocal && inspected.remote) choice = 'remote';
    else if (activeJournal) choice = 'local';
    else if (inspected.status === 'ready' && inspected.remoteChanged && !inspected.localChanged) choice = 'remote';
    else choice = await decideSync(
      inspected.status === 'conflict'
        ? 'Lokale und entfernte Daten unterscheiden sich. Wähle ausdrücklich, welche vollständige Fassung erhalten bleiben soll.'
        : 'Lokale Daten können veröffentlicht werden. Der mobile Ledger bleibt im v2-Format; Budgetdaten werden getrennt gespeichert.',
      !!inspected.remote,
    );
    if (choice === 'cancel') {
      const error = new Error('Synchronisierung abgebrochen.');
      error.code = 'USER_CANCELLED';
      throw error;
    }
    if (store.revision !== startingRevision) throw new Error('Lokale Daten haben sich geändert. Bitte Synchronisierung erneut prüfen.');
    if (choice === 'remote') {
      const pulled = await syncClient.pull(local, checkpoint, { resolution: 'useRemote' });
      if (pulled.status !== 'pulled') throw new Error(pulled.error?.message || 'Remote-Daten konnten nicht übernommen werden.');
      await markRecoveryRequired();
      await save(pulled.data, { reason: 'import', createBackup: true, allowReplace: true });
      await persistCheckpoint(pulled.checkpoint);
      return { status: 'synced', message: 'Remote-Daten übernommen und lokal gespeichert.' };
    }
    await markRecoveryRequired();
    const pushCheckpoint = inspected.checkpoint.budgetSha === null
      ? { ...inspected.checkpoint, budgetHash: null } : inspected.checkpoint;
    if (!activeJournal) {
      const canonical = normalizeDesktopData(local);
      const candidate = budgetPart(canonical);
      const localLedgerHash = await fingerprint(canonical.ledger);
      const localBudgetHash = await fingerprint(candidate);
      const base = Object.fromEntries(['version', 'ledgerSha', 'budgetSha', 'ledgerHash', 'budgetHash', 'budgetRevision']
        .map(key => [key, inspected.remoteCheckpoint[key]]));
      // push() writes against baseCheckpoint(remote) for an explicit local
      // conflict resolution; writesLedger must use that same base.
      const writeBase = inspected.status === 'conflict' ? inspected.remoteCheckpoint : pushCheckpoint;
      const journal = { version: 1, base, ledgerHash: localLedgerHash, budgetHash: localBudgetHash,
        candidate, writesLedger: writeBase.ledgerHash !== localLedgerHash || !inspected.remote };
      const begun = await nativeRequest('beginSyncJournal', { journal });
      if (begun?.saved !== true) throw new Error('Sync-Journal wurde nicht gespeichert.');
      activeJournal = journal;
    }
    if (!await localMatchesJournal(activeJournal, local))
      throw new Error('Lokaler Stand weicht vom Sync-Journal ab. Ursprünglichen Stand wiederherstellen und erneut synchronisieren.');
    const pushed = await syncClient.push(local, pushCheckpoint, { confirmed: true, resolution: 'useLocal' });
    if (pushed.status === 'partial') {
      await persistCheckpoint(pushed.checkpoint);
      if (pushed.checkpoint.pendingBudget === true)
        throw new Error('Ledger übertragen; Budgetdatei noch ausstehend. Bitte Synchronisierung erneut ausführen.');
      // Budget write is confirmed; only the post-write verification failed.
      if (activeJournal?.confirmedBudgetSha) {
        try { await finishJournal(); } catch { /* journal stays; recovery on next run */ }
      }
      throw new Error('Daten übertragen, Remote-Abgleich danach unbestätigt. Bitte Synchronisierung erneut prüfen.');
    }
    if (pushed.status !== 'synced') {
      // No write happened in this run (invalid/conflict): an unconfirmed
      // intent must not force future runs onto the local choice.
      if ((pushed.status === 'invalid' || pushed.status === 'conflict') && activeJournal && !journalConfirmed(activeJournal))
        await discardJournal();
      throw new Error(pushed.error?.message || 'Synchronisierung nicht abgeschlossen. Bitte Remote-Stand erneut prüfen.');
    }
    await persistCheckpoint(pushed.checkpoint);
    await finishJournal();
    return { status: 'synced', message: 'Lokale Daten vollständig synchronisiert.' };
  }
  // Der Sync laeuft unter einer eigenen Statusanzeige; danach zaehlt der Zustand wieder:
  // veröffentlicht (gruen), ausstehend (rot) oder unbekannt.
  async function runSync() {
    syncInProgress = true;
    setStatus('Synchronisierung läuft …', 'saving');
    try {
      const result = await performSync();
      localChanged = false;
      await refreshPendingState();
      applySyncState(statusBaseMessage);
      return result;
    } catch (error) {
      await refreshPendingState();
      if (error?.code === 'USER_CANCELLED') applySyncState(statusBaseMessage);
      else {
        setStatus('Synchronisierung fehlgeschlagen', 'error');
        setBrandState(syncState === SYNC_PENDING ? SYNC_PENDING : SYNC_UNKNOWN);
      }
      throw error;
    } finally {
      syncInProgress = false;
    }
  }
  const ctx = {
    getData: store.getData,
    updateData: save,
    today: localToday,
    notify,
    nativeRequest,
    subscribe: store.subscribe,
    getSyncStatus,
    syncNow,
    refreshSyncState,
    navigate: select,
    importBackup: importFirstBackup,
  };
  function card(heading, description) {
    const element = node('div', undefined, 'state-card');
    element.append(node('h2', heading), node('p', description));
    return element;
  }
  async function importFirstBackup() {
    try {
      const imported = await nativeRequest('importBackup', null);
      await save(imported, { reason: 'import', createBackup: true, allowReplace: true });
      notify('Backup wurde übernommen.', 'success');
      render();
    } catch (error) {
      if (error.code !== 'USER_CANCELLED') notify(error.message || 'Import fehlgeschlagen.', 'error');
    }
  }
  function showEmpty() {
    const element = card('Noch keine Desktop-Daten', 'Für einen echten Kassenbestand importiere ein Backup oder richte den privaten Geräteabgleich ein. Ein leeres Profil enthält keine Konten oder Kategorien und zeigt daher noch keinen Kassenbestand.');
    const actions = node('div', undefined, 'state-actions');
    actions.append(button('Backup importieren', importFirstBackup, true));
    actions.append(button('Synchronisierung einrichten', () => select('settings')));
    element.append(actions);
    view.append(element);
  }
  function showError() {
    const element = card('Daten konnten nicht geladen werden', loadError?.message || 'Bitte die App erneut öffnen.');
    const actions = node('div', undefined, 'state-actions');
    actions.append(button('Erneut versuchen', load));
    element.append(actions);
    view.append(element);
  }
  async function render() {
    const id = ++renderId;
    if (cleanup) { cleanup(); cleanup = null; }
    view.replaceChildren();
    const selected = pages.find(([key]) => key === page) || pages[0];
    title.textContent = selected[1];
    for (const item of navigation.querySelectorAll('button')) {
      if (item.dataset.page === page) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    if (loading) { view.append(node('p', 'Lade lokale Daten …')); return; }
    if (loadError) { showError(); return; }
    if (initialEmpty && page !== 'settings' && page !== 'entries') { showEmpty(); return; }
    try {
      const module = await import(selected[2]);
      if (id !== renderId) return;
      if (typeof module.mount !== 'function') throw new Error('Bereich ist nicht verfügbar.');
      const result = module.mount(view, ctx);
      cleanup = typeof result === 'function' ? result : null;
    } catch (error) {
      if (id !== renderId) return;
      view.replaceChildren(card('Bereich konnte nicht geöffnet werden', error.message || 'Bitte erneut versuchen.'));
      notify(`Bereich ${selected[1]} konnte nicht geöffnet werden.`, 'error');
    }
  }
  function select(key) {
    page = key;
    render();
    root.getElementById('main').focus();
  }
  async function load() {
    loading = true;
    loadError = null;
    setStatus('Laden …');
    render();
    try {
      if (!hasNativeBridge()) throw new Error('Die Verbindung zur Mac-App ist nicht verfügbar. Bitte die App erneut öffnen.');
      await store.load();
      initialEmpty = store.wasMissing;
      statusBaseMessage = initialEmpty ? 'Leeres Profil' : 'Lokal geladen';
      setStatus(statusBaseMessage);
    } catch (error) {
      loadError = error;
      setStatus('Laden fehlgeschlagen', 'error');
    } finally {
      loading = false;
      render();
    }
    // Der Veroeffentlichungsstand wird nach dem Rendern nachgezogen: das Laden der
    // Ansicht wartet nicht auf Datei und Hash.
    if (!loadError) await refreshPublishedState();
  }
  const navButton = (key, label) => {
    const item = button(label, () => select(key));
    item.className = 'nav-button';
    item.dataset.page = key;
    return item;
  };
  for (const [key, label] of NAV_FIRST) navigation.append(navButton(key, label));
  navigation.append(node('hr', undefined, 'nav-separator'));
  for (const group of NAV_GROUPS) {
    const heading = node('h2', group.label, 'nav-group');
    heading.id = 'nav-group-' + group.id;
    navigation.append(heading);
    for (const [key, label] of group.items) navigation.append(navButton(key, label));
  }
  load();
  return { store, select, reload: load, getSyncStatus, syncNow, updateData: save, refreshSyncState };
}

if (typeof document !== 'undefined') mountApp();
