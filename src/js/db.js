// db.js — IndexedDB-Layer. Stores: settings, accounts, categories, transactions,
// transfers, recurring. Geldbeträge immer als Integer in Cent.

const DB = (() => {
  const DB_NAME = 'cashcount';
  const DB_VERSION = 3; // v2: accounts + transfers, Kategorie-Hierarchie; v3: snapshots
  const MAX_SNAPSHOTS = 10;
  let _db = null;

  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  }

  function open() {
    if (_db) return Promise.resolve(_db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('settings'))
          db.createObjectStore('settings'); // key: "app"
        if (!db.objectStoreNames.contains('accounts'))
          db.createObjectStore('accounts', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('categories'))
          db.createObjectStore('categories', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('transactions')) {
          const tx = db.createObjectStore('transactions', { keyPath: 'id' });
          tx.createIndex('byDate', 'date');
          tx.createIndex('byCategory', 'categoryId');
        }
        if (!db.objectStoreNames.contains('transfers')) {
          const tr = db.createObjectStore('transfers', { keyPath: 'id' });
          tr.createIndex('byDate', 'date');
        }
        if (!db.objectStoreNames.contains('recurring'))
          db.createObjectStore('recurring', { keyPath: 'id' });
        // v3: automatische Schnappschüsse (rührt keine bestehenden Daten an)
        if (!db.objectStoreNames.contains('snapshots'))
          db.createObjectStore('snapshots', { keyPath: 'id' });
      };
      req.onsuccess = () => {
        _db = req.result;
        // Wenn ein anderer Tab die DB löschen/upgraden will (z. B. DB-Reset im
        // Kategorien-Editor): Verbindung freigeben, sonst blockiert der Vorgang.
        _db.onversionchange = () => { _db.close(); _db = null; };
        resolve(_db);
      };
      req.onerror = () => reject(req.error);
    });
  }

  function store(name, mode) {
    return open().then((db) => db.transaction(name, mode).objectStore(name));
  }
  function reqP(request) {
    return new Promise((res, rej) => {
      request.onsuccess = () => res(request.result);
      request.onerror = () => rej(request.error);
    });
  }

  // --- settings (Einzelobjekt unter key "app") ---
  const getSettings = () => store('settings', 'readonly').then((s) => reqP(s.get('app')));
  const setSettings = (obj) => store('settings', 'readwrite').then((s) => reqP(s.put(obj, 'app')));

  // --- accounts ---
  const listAccounts = () => store('accounts', 'readonly').then((s) => reqP(s.getAll()));
  const putAccount = (a) => store('accounts', 'readwrite').then((s) => reqP(s.put(a)));
  const deleteAccount = (id) => store('accounts', 'readwrite').then((s) => reqP(s.delete(id)));

  // --- categories ---
  const listCategories = () => store('categories', 'readonly').then((s) => reqP(s.getAll()));
  const putCategory = (cat) => store('categories', 'readwrite').then((s) => reqP(s.put(cat)));
  const deleteCategory = (id) => store('categories', 'readwrite').then((s) => reqP(s.delete(id)));

  // --- transactions ---
  const putTransaction = (t) => store('transactions', 'readwrite').then((s) => reqP(s.put(t)));
  const listTransactions = () => store('transactions', 'readonly').then((s) => reqP(s.getAll()));
  const deleteTransaction = (id) => store('transactions', 'readwrite').then((s) => reqP(s.delete(id)));

  // --- transfers ---
  const listTransfers = () => store('transfers', 'readonly').then((s) => reqP(s.getAll()));
  const putTransfer = (t) => store('transfers', 'readwrite').then((s) => reqP(s.put(t)));
  const deleteTransfer = (id) => store('transfers', 'readwrite').then((s) => reqP(s.delete(id)));

  // --- recurring ---
  const listRecurring = () => store('recurring', 'readonly').then((s) => reqP(s.getAll()));
  const putRecurring = (r) => store('recurring', 'readwrite').then((s) => reqP(s.put(r)));
  const deleteRecurring = (id) => store('recurring', 'readwrite').then((s) => reqP(s.delete(id)));

  // Flacht den Kategorie-Baum aus CONFIG zu DB-Records (mit group/parentId/order) ab.
  function buildCategoryRecords(config) {
    const records = [];
    let order = 0;
    for (const col of (config.categoryTree || [])) {
      for (const item of (col.items || [])) {
        const parentId = uuid();
        records.push({
          id: parentId, name: item.name, icon: item.icon || '', color: item.color || '#64748b',
          type: 'expense', group: col.column, parentId: null, order: order++, archived: false,
        });
        for (const child of (item.children || [])) {
          records.push({
            id: uuid(), name: child.name, icon: child.icon || '', color: child.color || item.color || '#64748b',
            type: 'expense', group: col.column, parentId, order: order++, archived: false,
          });
        }
      }
    }
    for (const inc of (config.incomeCategories || [])) {
      records.push({
        id: uuid(), name: inc.name, icon: inc.icon || '', color: inc.color || '#16a34a',
        type: 'income', group: null, parentId: null, order: order++, archived: false,
      });
    }
    return records;
  }

  function localToday() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
      + '-' + String(d.getDate()).padStart(2, '0');
  }

  // Records gegen kaputte/manipulierte Daten absichern (z. B. Backup-Import).
  const HEX_COLOR = /^#[0-9a-f]{3,8}$/i;
  function sanitizeCategory(c) {
    c.icon = String(c.icon || '').slice(0, 4);
    if (!HEX_COLOR.test(String(c.color || ''))) c.color = '#64748b';
    return c;
  }

  // Idempotent: legt beim ersten Start Konten/Kategorien/Settings aus CONFIG an
  // und migriert Daten älterer Versionen (v1: ohne Konten/Kategorie-Hierarchie).
  // Wird beim App-Start UND nach jedem Backup-Import aufgerufen.
  async function ensureSeed(config) {
    const today = localToday();
    // Ein vorhandenes v2-Kassenbuch ist die gemeinsame Quelle beider Geräte.
    // CONFIG darf gelöschte/umbenannte oder flache Desktop-Kategorien nicht
    // erneut anlegen, archivieren oder durch neue IDs ersetzen.
    const existingSettings = await getSettings();
    const existingAccounts = await listAccounts();
    if (existingSettings && existingAccounts.length && typeof existingSettings.startBalanceCents !== 'number') return;

    // Konten zuerst (Settings referenzieren das Default-Konto per ID).
    // Fehlende werden EINZELN ergänzt (Abgleich über Name): robust gegen ein
    // unterbrochenes Erst-Seeding und erlaubt spätere Ergänzungen in config.js.
    let accounts = await listAccounts();
    let ao = accounts.reduce((m, a) => Math.max(m, a.order || 0), 0);
    for (const a of (config.accounts && config.accounts.list) || []) {
      if (accounts.some((x) => x.name === a.name)) continue;
      await putAccount({
        id: uuid(), name: a.name,
        startBalanceCents: Math.round((a.startEuro || 0) * 100),
        order: (ao += 10), archived: false,
      });
    }
    accounts = await listAccounts();
    const defName = config.accounts && config.accounts.default;
    const defAcc = accounts.find((a) => a.name === defName) || accounts[0];

    let settings = await getSettings();
    if (!settings) {
      settings = {
        startDate: today,
        currency: config.app.currency,
        locale: config.app.locale,
        mode: (config.balance && config.balance.mode) || 'once',
        defaultAccountId: defAcc ? defAcc.id : null,
      };
    }
    if (defAcc && (!settings.defaultAccountId || !accounts.some((a) => a.id === settings.defaultAccountId))) {
      settings.defaultAccountId = defAcc.id;
    }
    // v1 -> v2: globaler Anfangsbestand wandert auf das Default-Konto.
    if (typeof settings.startBalanceCents === 'number' && defAcc) {
      defAcc.startBalanceCents = (defAcc.startBalanceCents || 0) + settings.startBalanceCents;
      await putAccount(defAcc);
      delete settings.startBalanceCents;
    }
    await setSettings(settings);

    const cats = await listCategories();
    if (cats.length === 0) {
      for (const rec of buildCategoryRecords(config)) await putCategory(rec);
    } else if (!cats.some((c) => c.group)) {
      // v1 -> v2: neue Spalten-Struktur anlegen; alte flache Ausgaben-Kategorien
      // archivieren (Entscheidung: "ersetzen") — Historie bleibt damit lesbar.
      for (const rec of buildCategoryRecords(config)) {
        if (rec.type === 'income' && cats.some((c) => c.type === 'income' && c.name === rec.name)) continue;
        await putCategory(rec);
      }
      for (const c of cats) {
        if (c.type !== 'income' && !c.archived) {
          c.archived = true;
          await putCategory(sanitizeCategory(c));
        }
      }
    }
    await syncConfigCategories(config);
    await fillMissingCoicop(config);
  }

  // Konfig-Abgleich: in CONFIG.categoryTree/incomeCategories NEU eingetragene
  // Kategorien werden auch auf Bestandsgeräten ergänzt (Abgleich über Name +
  // Spalte bzw. Elternknoten). Bestehende Einträge werden nie verändert —
  // auch archivierte nicht (bewusst ausgeblendet bleibt ausgeblendet).
  async function syncConfigCategories(config) {
    const cats = await listCategories();
    let order = cats.reduce((m, c) => Math.max(m, c.order || 0), 0) + 10;
    for (const col of (config.categoryTree || [])) {
      for (const item of (col.items || [])) {
        let parent = cats.find((c) =>
          c.type !== 'income' && !c.parentId && c.group === col.column && c.name === item.name);
        if (!parent) {
          parent = sanitizeCategory({
            id: uuid(), name: item.name, icon: item.icon || '', color: item.color || '#64748b',
            type: 'expense', group: col.column, parentId: null, order: order, archived: false,
          });
          order += 10;
          await putCategory(parent);
          cats.push(parent);
        }
        for (const ch of (item.children || [])) {
          if (cats.some((c) => c.parentId === parent.id && c.name === ch.name)) continue;
          const rec = sanitizeCategory({
            id: uuid(), name: ch.name, icon: ch.icon || '', color: ch.color || parent.color,
            type: 'expense', group: col.column, parentId: parent.id, order: order, archived: false,
          });
          order += 10;
          await putCategory(rec);
          cats.push(rec);
        }
      }
    }
    for (const inc of (config.incomeCategories || [])) {
      if (cats.some((c) => c.type === 'income' && c.name === inc.name)) continue;
      await putCategory(sanitizeCategory({
        id: uuid(), name: inc.name, icon: inc.icon || '', color: inc.color || '#16a34a',
        type: 'income', group: null, parentId: null, order: order, archived: false,
      }));
      order += 10;
    }
  }

  // Reine Abgleichslogik: welche Kategorien ohne Zweck bekommen welchen Startwert
  // aus CONFIG.categoryTree (Name + Spalte bzw. Elternteil)? Archivierte,
  // Einnahmen und Kategorien mit gültigem coicop bleiben unberührt.
  function matchConfigCoicop(categories, config) {
    const cats = categories || [];
    const out = [];
    const isCode = (v) => (typeof Coicop !== 'undefined' ? Coicop.isCode(v) : typeof v === 'string' && /^(0[1-9]|1[0-3])$/.test(v));
    const open = (c) => c && c.type !== 'income' && !c.archived && !isCode(c.coicop);
    for (const col of ((config && config.categoryTree) || [])) {
      for (const item of (col.items || [])) {
        const parent = cats.find((c) =>
          c.type !== 'income' && !c.parentId && c.group === col.column && c.name === item.name);
        if (!parent) continue;
        if (open(parent) && isCode(item.coicop)) out.push({ id: parent.id, coicop: item.coicop });
        for (const ch of (item.children || [])) {
          const code = isCode(ch.coicop) ? ch.coicop : item.coicop;
          const kid = cats.find((c) => c.parentId === parent.id && c.name === ch.name);
          if (open(kid) && isCode(code)) out.push({ id: kid.id, coicop: code });
        }
      }
    }
    return out;
  }

  // Trägt den Startwert für den Zweck nur dort nach, wo das Feld fehlt.
  async function fillMissingCoicop(config) {
    const cats = await listCategories();
    const changes = matchConfigCoicop(cats, config);
    for (const ch of changes) {
      const cat = cats.find((c) => c.id === ch.id);
      cat.coicop = ch.coicop;
      await putCategory(sanitizeCategory(cat));
    }
    return changes.length;
  }

  // Löscht eine Kategorie mit ihren Unterkategorien UND den wiederkehrenden
  // Regeln, die darauf zeigen. Eine Regel ohne Kategorie macht das gemeinsame
  // Ledger ungültig: die Desktop-App weist dann den gesamten Bestand ab und
  // der Geräteabgleich ist blockiert, bis die Regel auf dem iPhone weg ist.
  // Buchungen bleiben erhalten (die Historie darf auf gelöschte Kategorien
  // zeigen) und werden hier nicht angefasst.
  async function deleteCategoryTree(id) {
    const categories = await listCategories();
    const removed = new Set([id, ...categories.filter((c) => c.parentId === id).map((c) => c.id)]);
    const rules = (await listRecurring()).filter((r) => removed.has(r.categoryId));
    for (const key of removed) await deleteCategory(key);
    for (const rule of rules) await deleteRecurring(rule.id);
    return { removedCategories: [...removed], removedRules: rules.length };
  }

  // --- Export / Import (Backup) ---
  async function exportAll() {
    return {
      meta: { app: 'CashCount', version: 2, exportedAt: new Date().toISOString() },
      settings: await getSettings(),
      accounts: await listAccounts(),
      categories: await listCategories(),
      transactions: await listTransactions(),
      transfers: await listTransfers(),
      recurring: await listRecurring(),
    };
  }

  function clearStore(name) {
    return store(name, 'readwrite').then((s) => reqP(s.clear()));
  }

  // --- Schnappschüsse (Sicherung vor destruktivem Überschreiben) ---
  function countsOf(d) {
    const n = (k) => (Array.isArray(d && d[k]) ? d[k].length : 0);
    return { transactions: n('transactions'), transfers: n('transfers'),
      categories: n('categories'), recurring: n('recurring'), accounts: n('accounts') };
  }
  // Speichert den aktuellen Bestand; leerer Bestand wird nicht gesichert (-> null).
  async function saveSnapshot(reason) {
    const data = await exportAll();
    const counts = countsOf(data);
    if (!counts.transactions && !counts.transfers && !counts.recurring) return null;
    const snap = { id: uuid(), createdAt: new Date().toISOString(),
      reason: String(reason || ''), counts, data };
    await store('snapshots', 'readwrite').then((s) => reqP(s.put(snap)));
    const all = await store('snapshots', 'readonly').then((s) => reqP(s.getAll()));
    all.sort((a, b) => (b.createdAt < a.createdAt ? -1 : b.createdAt > a.createdAt ? 1 : 0));
    for (const old of all.slice(MAX_SNAPSHOTS))
      await store('snapshots', 'readwrite').then((s) => reqP(s.delete(old.id)));
    return { id: snap.id, createdAt: snap.createdAt, reason: snap.reason, counts };
  }
  // Neueste zuerst, ohne die (großen) Daten.
  async function listSnapshots() {
    const all = await store('snapshots', 'readonly').then((s) => reqP(s.getAll()));
    return all.map((x) => ({ id: x.id, createdAt: x.createdAt, reason: x.reason, counts: x.counts }))
      .sort((a, b) => (b.createdAt < a.createdAt ? -1 : b.createdAt > a.createdAt ? 1 : 0));
  }
  async function restoreSnapshot(id, config) {
    const snap = await store('snapshots', 'readonly').then((s) => reqP(s.get(id)));
    if (!snap || !snap.data) throw new Error('Schnappschuss nicht gefunden');
    await importAll(snap.data, config, { reason: 'vor Wiederherstellung' });
  }

  // Prüft Buchungen/Umbuchungen/Regeln; wirft bei dem ersten ungültigen Datensatz.
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  function validateRecords(data) {
    const bad = (what, i, why) => new Error('Import abgelehnt: ' + what + ' Nr. ' + (i + 1) + ' ist ungültig (' + why + '). Es wurde nichts verändert.');
    const check = (key, what, opts) => {
      const list = data[key];
      if (list === undefined && !opts.required) return;
      if (!Array.isArray(list)) return;
      list.forEach((r, i) => {
        if (!r || typeof r !== 'object') throw bad(what, i, 'kein Datensatz');
        if (typeof r.id !== 'string' || !r.id) throw bad(what, i, 'ID fehlt');
        if (!Number.isSafeInteger(r.amountCents) || r.amountCents <= 0) throw bad(what, i, 'Betrag');
        if (opts.date && (typeof r.date !== 'string' || !DATE_RE.test(r.date))) throw bad(what, i, 'Datum');
        if (opts.type && !['expense', 'income'].includes(r.type)) throw bad(what, i, 'Typ');
        if (opts.tags && r.tags != null) {
          const seen = new Set();
          if (!Array.isArray(r.tags) || r.tags.length > 12) throw bad(what, i, 'Schlagworte');
          for (const tag of r.tags) {
            if (typeof tag !== 'string' || !tag || tag !== tag.trim() || tag.length > 40) throw bad(what, i, 'Schlagwort');
            const key = tag.toLocaleLowerCase('de-DE');
            if (seen.has(key)) throw bad(what, i, 'Schlagwort doppelt');
            seen.add(key);
          }
        }
      });
    };
    check('transactions', 'Buchung', { required: true, date: true, type: true, tags: true });
    check('transfers', 'Umbuchung', { date: true });
    check('recurring', 'Regel', { type: true });
  }

  // Ersetzt ALLE Daten durch die aus dem Backup (vorher leeren).
  // Danach ensureSeed(config): migriert alte v1-Backups (ohne accounts/Hierarchie)
  // und stellt sicher, dass Konten + defaultAccountId existieren.
  async function importAll(data, config, opts) {
    if (!data || !Array.isArray(data.transactions) || !Array.isArray(data.categories))
      throw new Error('Ungültiges Backup-Format');
    const v2 = data.meta && data.meta.app === 'CashCount' && data.meta.version === 2;
    if (v2 && (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings) ||
      !['accounts', 'transfers', 'recurring'].every(key => Array.isArray(data[key])))) throw new Error('Ungültiges v2-Kassenbuch');
    const ids = new Set();
    for (const c of data.categories) {
      if (!c || typeof c.id !== 'string' || !c.id.trim() || ids.has(c.id) ||
        typeof c.name !== 'string' || !c.name.trim() || !['expense','income','both'].includes(c.type)) throw new Error('Ungültige oder doppelte Kategorie');
      ids.add(c.id);
    }
    if (v2) {
      const byId = new Map(data.categories.map(c => [c.id,c]));
      for (const c of data.categories) {
        const seen = new Set([c.id]); let parent = c.parentId;
        while (parent != null) {
          if (!byId.has(parent) || seen.has(parent)) throw new Error('Ungültige Kategoriehierarchie');
          seen.add(parent); parent = byId.get(parent).parentId;
        }
      }
    }
    validateRecords(data);
    // Vor dem Überschreiben den bisherigen Bestand sichern (leer -> übersprungen).
    await saveSnapshot((opts && opts.reason) || 'vor Import');
    // Alle Stores gemeinsam ersetzen: Fehler lassen den vorherigen Stand intakt.
    const db = await open();
    const names = ['settings','accounts','categories','transactions','transfers','recurring'];
    await new Promise((resolve, reject) => {
      const tx = db.transaction(names, 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('Import nicht gespeichert'));
      try {
        for (const key of names) tx.objectStore(key).clear();
        if (data.settings) tx.objectStore('settings').put(data.settings, 'app');
        for (const key of names.slice(1)) for (const row of (data[key] || [])) {
          const value = { ...row };
          // Optionale Darstellung nur bereinigen, wenn sie im Quellrecord steht.
          // Fehlende Felder ergänzen wir beim v2-Abgleich nicht.
          if (key === 'categories') {
            if (value.icon !== undefined) value.icon = String(value.icon || '').slice(0,4);
            if (value.color !== undefined && !HEX_COLOR.test(String(value.color))) value.color = '#64748b';
          }
          tx.objectStore(key).put(value);
        }
      } catch (error) { tx.abort(); reject(error); }
    });
    if (config && !v2) await ensureSeed(config);
  }

  // Verbindung schließen (nötig, bevor indexedDB.deleteDatabase greift)
  function close() {
    if (_db) { _db.close(); _db = null; }
  }

  return {
    uuid, open, close, ensureSeed, fillMissingCoicop, matchConfigCoicop,
    getSettings, setSettings,
    listAccounts, putAccount, deleteAccount,
    listCategories, putCategory, deleteCategory, deleteCategoryTree,
    putTransaction, listTransactions, deleteTransaction,
    listTransfers, putTransfer, deleteTransfer,
    listRecurring, putRecurring, deleteRecurring,
    exportAll, importAll,
    saveSnapshot, listSnapshots, restoreSnapshot,
  };
})();

if (typeof module !== 'undefined') module.exports = DB;
