// sync.js — Geräte-Sync über ein PRIVATES GitHub-Repository (Contents-API).
// Die App speichert den kompletten Datenbestand (DB.exportAll) als JSON-Datei
// im Repo. Abgleich: beim Start, im Zeitintervall, nach Änderungen (debounced)
// und manuell per Refresh-Button.
//
// Konfiguration (Repo + Token) liegt NUR lokal im localStorage des Geräts und
// wird nie mitsynchronisiert. Konflikt (beide Geräte geändert): Nachfrage.

const Sync = (() => {
  const FILE = 'cashcount-data.json';
  const LS = {
    repo: 'cc-sync-repo',       // "benutzer/repository"
    token: 'cc-sync-token',     // fine-grained PAT, Contents read/write
    enabled: 'cc-sync-enabled', // '1' | ''
    sha: 'cc-sync-sha',         // SHA der zuletzt gesehenen Remote-Datei
    lastAt: 'cc-sync-last',     // letzter erfolgreicher Sync (ISO)
    dirtyAt: 'cc-sync-dirty',   // letzte lokale Änderung (ISO)
  };
  const INTERVAL_MS = 5 * 60 * 1000;  // automatischer Abgleich
  const DEBOUNCE_MS = 8 * 1000;       // Push kurz nach einer Änderung
  const FETCH_TIMEOUT_MS = 15 * 1000; // Netz-Zeitlimit je Anfrage
  // Die sechs Abschnitte des Ledger-v2-Formats (siehe Desktop/SYNC.md).
  const LEDGER_SECTIONS = ['settings', 'accounts', 'categories', 'transactions', 'transfers', 'recurring'];

  let _config = null;   // CONFIG (für importAll/ensureSeed)
  let _hooks = {};      // { afterPull, onStatus }
  let _timer = null, _debounce = null, _busy = false;

  const get = (k) => localStorage.getItem(k) || '';
  const set = (k, v) => v ? localStorage.setItem(k, v) : localStorage.removeItem(k);

  const isConfigured = () => !!(get(LS.repo) && get(LS.token));
  const isEnabled = () => isConfigured() && get(LS.enabled) === '1';
  const isDirty = () => (get(LS.dirtyAt) || '0') > (get(LS.lastAt) || '0');

  function status(msg, kind) {
    if (_hooks.onStatus) _hooks.onStatus(msg, kind || 'info');
  }

  // --- Unicode-sicheres Base64 ---
  function b64encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    const bin = atob(b64.replace(/\n/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  // --- GitHub Contents-API ---
  function apiUrl() {
    return `https://api.github.com/repos/${get(LS.repo)}/contents/${FILE}`;
  }
  function headers() {
    return {
      'Authorization': 'Bearer ' + get(LS.token),
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
  }
  // fetch mit 15 s Zeitlimit und verständlicher Meldung.
  async function timedFetch(url, options) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS) : null;
    try {
      return await fetch(url, ctl ? Object.assign({}, options, { signal: ctl.signal }) : options);
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('Zeitüberschreitung — keine Antwort von GitHub (Netz prüfen)');
      throw e;
    } finally { if (timer) clearTimeout(timer); }
  }
  async function fetchRemote() {
    const res = await timedFetch(apiUrl(), { headers: headers(), cache: 'no-store' });
    if (res.status === 404) return null; // noch keine Datei im Repo
    if (res.status === 401 || res.status === 403) throw new Error('Token ungültig oder ohne Zugriff');
    if (!res.ok) throw new Error('GitHub: HTTP ' + res.status);
    const body = await res.json();
    if (body.encoding && body.encoding !== 'base64') {
      // GitHub liefert Dateien groesser als 1 MB nicht base64-kodiert. Der
      // Rohinhalt kommt aus derselben Contents-Adresse (anderer Accept-Header).
      const raw = await timedFetch(apiUrl(), {
        headers: Object.assign({}, headers(), { Accept: 'application/vnd.github.raw' }),
        cache: 'no-store',
      });
      if (!raw.ok) throw new Error('GitHub: HTTP ' + raw.status);
      return { data: JSON.parse(await raw.text()), sha: body.sha };
    }
    return { data: JSON.parse(b64decode(body.content)), sha: body.sha };
  }
  // Kanonischer Vergleich: Objekt-Schluessel sortiert, Listen in ihrer Reihenfolge.
  function stable(value) {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort()
      .map((key) => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
    return JSON.stringify(value === undefined ? null : value);
  }
  async function localHasData() {
    const d = await DB.exportAll();
    return (d.transactions || []).length + (d.transfers || []).length + (d.recurring || []).length > 0;
  }
  async function push(sha, remote, force) {
    const data = await DB.exportAll();
    // Nur bei tatsaechlicher Aenderung schreiben: der Zeitstempel in
    // meta.exportedAt wuerde sonst jede Datei veraendern und damit eine neue
    // Git-SHA erzeugen. Die Desktop-App wertet eine geaenderte SHA als
    // "Remote hat sich geaendert" und meldete dann faelschlich den Konflikt
    // "beide geaendert", obwohl nur eine Seite geaendert hatte.
    if (!force && sha && remote && LEDGER_SECTIONS.every((key) => stable(data[key]) === stable(remote[key]))) {
      set(LS.sha, sha);
      return;
    }
    const payload = {
      message: 'CashCount Sync ' + new Date().toISOString(),
      content: b64encode(JSON.stringify(data)),
    };
    if (sha) payload.sha = sha;
    const res = await timedFetch(apiUrl(), {
      method: 'PUT', headers: headers(), body: JSON.stringify(payload),
    });
    if (res.status === 409 || res.status === 422) throw new Error('Konflikt beim Hochladen — bitte erneut synchronisieren');
    if (!res.ok) throw new Error('GitHub: HTTP ' + res.status);
    const body = await res.json();
    set(LS.sha, body.content.sha);
  }
  // dirtyAtStart: Stand von LS.dirtyAt zu Beginn des Abgleichs (vor dem Fetch).
  // Hat sich das bis zum Import geändert, wurde währenddessen lokal gespeichert:
  // dann NICHT importieren (importAll würde diese Änderung überschreiben).
  async function pullImport(remote, dirtyAtStart) {
    const dirtyBefore = get(LS.dirtyAt);
    if (dirtyAtStart !== undefined && dirtyBefore !== dirtyAtStart) {
      const err = new Error('Lokale Änderung während des Abgleichs — wird beim nächsten Lauf abgeglichen');
      err.localChanged = true;
      throw err;
    }
    await DB.importAll(remote.data, _config, { reason: 'vor Sync-Pull' }); // sichert vorher automatisch
    set(LS.sha, remote.sha);
    if (get(LS.dirtyAt) === dirtyBefore) set(LS.dirtyAt, '');
    if (_hooks.afterPull) await _hooks.afterPull();
  }

  // --- Kernablauf ---
  async function syncNow(reason) {
    if (_busy || !isConfigured()) return;
    _busy = true;
    // Rückfragen (confirm) nur bei bewusst ausgelöstem Sync, nie aus Timer/Start/Änderung.
    // Automatische Laeufe (Start, Aenderung, Intervall) fragen nie nach; alles andere
    // (manuell, Einrichtung, Aufruf ohne Anlass) darf eine Rueckfrage stellen.
    const interactive = !['start', 'change', 'interval'].includes(reason);
    status('Synchronisiere…', 'busy');
    try {
      const dirtyAtStart = get(LS.dirtyAt);
      const remote = await fetchRemote();
      const dirty = isDirty();
      const dirtyBefore = dirtyAtStart;
      // Erster Abgleich: es gab nie einen erfolgreichen Sync (kein SHA/Marker).
      const neverSynced = !get(LS.sha) && !get(LS.lastAt);
      const hasLocal = neverSynced && remote && (await localHasData());
      if (!remote) {
        await push(null); // erste Initialisierung des Repos
      } else if (hasLocal) {
        if (!interactive) {
          status('Konflikt – bitte manuell synchronisieren', 'error');
          return;
        }
        const takeRemote = window.confirm(
          'Erster Abgleich: In der Cloud liegt schon ein Kassenbuch und auf diesem Gerät gibt es Daten.\n\n' +
          'OK = Cloud-Stand übernehmen (lokaler Stand wird vorher als Schnappschuss gesichert)\n' +
          'Abbrechen = weitere Auswahl (noch keine Daten ändern)');
        if (takeRemote) await pullImport(remote, dirtyAtStart);
        else if (window.confirm('Lokalen Stand veröffentlichen und den Cloud-Stand ersetzen?\n\nOK = lokal veröffentlichen\nAbbrechen = Synchronisierung beenden, nichts ändern')) await push(remote.sha, remote.data, true);
        else { status('Synchronisierung abgebrochen. Keine Daten geändert.', 'info'); return; }
      } else if (remote.sha === get(LS.sha)) {
        if (dirty) await push(remote.sha, remote.data); // nur wir haben Neues
      } else if (!dirty) {
        await pullImport(remote, dirtyAtStart); // nur die Cloud hat Neues
      } else if (!interactive) {
        status('Konflikt – bitte manuell synchronisieren', 'error');
        return;
      } else {
        // beide Seiten geändert -> User entscheidet
        const useRemote = window.confirm(
          'Sync-Konflikt: Auf diesem Gerät UND in der Cloud gibt es Änderungen.\n\n' +
          'OK = Cloud-Stand übernehmen (lokale Änderungen verwerfen)\n' +
          'Abbrechen = weitere Auswahl (noch keine Daten ändern)');
        if (useRemote) await pullImport(remote, dirtyAtStart);
        else if (window.confirm('Lokalen Stand einschließlich aller Kategorien wirklich veröffentlichen und den Cloud-Stand ersetzen?\n\nOK = lokal veröffentlichen\nAbbrechen = Synchronisierung ohne Änderungen beenden')) await push(remote.sha, remote.data);
        else { status('Synchronisierung abgebrochen. Keine Daten geändert.', 'info'); return; }
      }
      const completedAt = new Date().toISOString();
      if (get(LS.dirtyAt) === dirtyBefore) set(LS.dirtyAt, '');
      else if (get(LS.dirtyAt)) set(LS.dirtyAt, new Date(Math.max(Date.parse(completedAt) + 1, Date.parse(get(LS.dirtyAt)) || 0)).toISOString());
      set(LS.lastAt, completedAt);
      status('Zuletzt synchronisiert: ' + new Date().toLocaleTimeString('de-DE',
        { hour: '2-digit', minute: '2-digit' }), 'ok');
    } catch (e) {
      console.warn('Sync:', e);
      if (e && e.localChanged) { status('Konflikt – bitte manuell synchronisieren', 'error'); return; }
      status('Sync-Fehler: ' + e.message, 'error');
    }
    finally { _busy = false; }
  }

  // Nach jeder Datenänderung aufrufen: merkt vor und pusht (debounced).
  function markDirty() {
    set(LS.dirtyAt, new Date(Math.max(Date.now(), (Date.parse(get(LS.lastAt)) || 0) + 1, (Date.parse(get(LS.dirtyAt)) || 0) + 1)).toISOString());
    if (!isEnabled()) return;
    clearTimeout(_debounce);
    _debounce = setTimeout(() => syncNow('change'), DEBOUNCE_MS);
  }

  function startTimer() {
    stopTimer();
    if (isEnabled()) _timer = setInterval(() => syncNow('interval'), INTERVAL_MS);
  }
  function stopTimer() {
    if (_timer) { clearInterval(_timer); _timer = null; }
  }

  function configure(repo, token, enabled) {
    set(LS.repo, repo.trim());
    set(LS.token, token.trim());
    set(LS.enabled, enabled ? '1' : '');
    set(LS.sha, ''); // neue Quelle -> Remote-Stand neu ermitteln
    startTimer();
  }

  function init(config, hooks) {
    _config = config;
    _hooks = hooks || {};
  }

  return {
    init, configure, syncNow, markDirty, startTimer, stopTimer,
    isConfigured, isEnabled,
    getRepo: () => get(LS.repo),
    getToken: () => get(LS.token),
    lastSyncAt: () => get(LS.lastAt),
  };
})();

if (typeof module !== 'undefined') module.exports = Sync;
