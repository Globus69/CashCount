import { createEmptyDesktopData, normalizeDesktopData } from '../core/model.mjs';
import { createSyncClient } from '../core/sync.mjs';
import { reconcileAdditionalAccounts } from '../core/accounts.mjs';
import { hasNativeBridge, nativeRequest } from './native-bridge.mjs';

if (typeof globalThis.structuredClone !== 'function') {
  globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));
}

const pages = [
  ['budget', 'Budget', './budgets-ui.mjs'],
  ['goals', 'Ziele', './goals-ui.mjs'],
  ['planning', 'Planung', './planning-ui.mjs'],
  ['envelopes', 'Umschläge', './envelopes-ui.mjs'],
  ['refunds', 'Erstattungen', './refunds-ui.mjs'],
  ['settings', 'Einstellungen', './settings-ui.mjs'],
];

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
  data.envelopes.buckets.length === 0 && data.envelopes.allocations.length === 0 && data.refunds.length === 0;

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
  const navigation = root.getElementById('navigation');
  const view = root.getElementById('view');
  const title = root.getElementById('page-title');
  const status = root.getElementById('storage-status');
  const notice = root.getElementById('notice');
  const syncDecision = root.getElementById('sync-decision');
  if (!navigation || !view || !title || !status || !notice || !syncDecision) throw new Error('App-Shell unvollständig');
  const store = createAppStore(nativeRequest, () => notify('Der Bereich konnte nicht aktualisiert werden. Bitte erneut öffnen.', 'error'));
  let page = 'budget';
  let cleanup = null;
  let loading = true;
  let loadError = null;
  let initialEmpty = false;
  let renderId = 0;
  let checkpoint = null;
  let checkpointRepo = null;
  // A durable marker is written before an operation can change either side.
  // After a crash it forces a fresh remote inspection instead of reusing an
  // old root/checkpoint pair as a write base.
  const recoveryMarker = { ledgerSha: null, budgetSha: null, ledgerHash: null, budgetHash: null, budgetRevision: 0 };
  const isRecoveryMarker = state => state && Object.keys(recoveryMarker).every(key => state[key] === recoveryMarker[key]);
  const syncClient = createSyncClient({
    readFile: file => nativeRequest('github', { action: 'read', file }),
    writeFile: (file, content, expectedSha) => nativeRequest('github', { action: 'write', file, content, expectedSha }),
  });
  async function ensureCheckpoint() {
    const config = await nativeRequest('github', { action: 'getConfig' });
    if (!config?.configured || typeof config.repo !== 'string') throw new Error('Bitte zuerst die private GitHub-Verbindung konfigurieren.');
    if (config.repo === checkpointRepo) return;
    const loaded = await nativeRequest('loadSyncState', null);
    checkpoint = loaded === null || isRecoveryMarker(loaded) ? null : { version: 1, ...loaded };
    checkpointRepo = config.repo;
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
  }
  async function markRecoveryRequired() {
    await persistCheckpoint(recoveryMarker);
    checkpoint = null;
  }

  function setStatus(message, kind = 'ready') {
    status.textContent = message;
    status.dataset.kind = kind;
  }
  function notify(message, kind = 'info') {
    notice.textContent = String(message);
    notice.dataset.kind = kind;
    notice.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    notice.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
    notice.hidden = false;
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
      setStatus('Lokal gespeichert');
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
  async function getSyncStatus() {
    await ensureCheckpoint();
    const result = await syncClient.inspect(store.getData(), checkpoint);
    if (result.status === 'invalid') throw new Error(result.error?.message || 'Remote-Daten sind ungültig.');
    if (result.status === 'conflict') return 'Konflikt: lokale und entfernte Änderungen müssen ausdrücklich geprüft werden.';
    if (!result.remote) return 'Noch kein Remote-Ledger vorhanden.';
    if (result.localChanged && result.remoteChanged) return 'Lokale und entfernte Änderungen vorhanden.';
    if (result.localChanged) return 'Lokale Änderungen warten auf Veröffentlichung.';
    if (result.remoteChanged) return 'Entfernte Änderungen warten auf Übernahme.';
    return 'Lokale und entfernte Daten stimmen überein.';
  }
  async function syncNow() {
    await ensureCheckpoint();
    const local = store.getData();
    const emptyLocal = isEmptyRoot(local);
    const startingRevision = store.revision;
    const inspected = await syncClient.inspect(local, checkpoint);
    if (inspected.status === 'invalid') throw new Error(inspected.error?.message || 'Remote-Daten sind ungültig.');
    if (emptyLocal && !inspected.remote) throw new Error('Weder lokale Daten noch ein Remote-Ledger vorhanden. Bitte zuerst ein Backup importieren.');
    if (inspected.status === 'ready' && !inspected.localChanged && !inspected.remoteChanged && inspected.checkpoint.budgetSha !== null) {
      await persistCheckpoint(inspected.checkpoint);
      return { status: 'synced', message: 'Bereits synchron.' };
    }
    let choice;
    if (emptyLocal && inspected.remote) choice = 'remote';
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
    const pushed = await syncClient.push(local, pushCheckpoint, { confirmed: true, resolution: 'useLocal' });
    if (pushed.status === 'partial') {
      await persistCheckpoint(pushed.checkpoint);
      throw new Error('Ledger übertragen; Budgetdatei noch ausstehend. Bitte Synchronisierung erneut ausführen.');
    }
    if (pushed.status !== 'synced') throw new Error(pushed.error?.message || 'Synchronisierung nicht abgeschlossen. Bitte Remote-Stand erneut prüfen.');
    await persistCheckpoint(pushed.checkpoint);
    return { status: 'synced', message: 'Lokale Daten vollständig synchronisiert.' };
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
    if (initialEmpty && page !== 'settings') { showEmpty(); return; }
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
      const data = await store.load();
      initialEmpty = store.wasMissing;
      setStatus(initialEmpty ? 'Leeres Profil' : 'Lokal geladen');
    } catch (error) {
      loadError = error;
      setStatus('Laden fehlgeschlagen', 'error');
    } finally {
      loading = false;
      render();
    }
  }
  for (const [key, label] of pages) {
    const item = button(label, () => select(key));
    item.className = 'nav-button';
    item.dataset.page = key;
    navigation.append(item);
  }
  load();
  return { store, select, reload: load, getSyncStatus, syncNow };
}

if (typeof document !== 'undefined') mountApp();
