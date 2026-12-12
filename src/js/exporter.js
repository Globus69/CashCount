// exporter.js — CSV-Export & JSON-Backup. Auf iOS bevorzugt über das Teilen-Sheet.

const Exporter = (() => {

  function csvEscape(s) {
    s = String(s == null ? '' : s);
    // CSV-Injection: Formel-Anfänge neutralisieren (Excel/Numbers)
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  // transactions -> CSV-String (deutsch: Semikolon, Komma-Dezimal, mit BOM für Excel)
  function toCSV(transactions, categories, accounts, defaultAccountId) {
    const catName = (id) => {
      const c = categories.find((x) => x.id === id);
      if (!c) return 'Unbekannt';
      if (c.parentId) {
        const p = categories.find((x) => x.id === c.parentId);
        return (p ? p.name + ' / ' : '') + c.name;
      }
      return c.name;
    };
    // Alt-Buchungen ohne accountId zählt die App zum Default-Konto — Export ebenso.
    const accName = (id) => {
      const a = (accounts || []).find((x) => x.id === (id || defaultAccountId));
      return a ? a.name : '';
    };
    const head = ['Datum', 'Typ', 'Kategorie', 'Konto', 'Betrag', 'Notiz', 'Schlagworte'];
    const rows = [...transactions]
      .sort((a, b) => (a.date || '').localeCompare(b.date || ''))
      .map((t) => [
        t.date,
        t.type === 'income' ? 'Einnahme' : 'Ausgabe',
        catName(t.categoryId),
        accName(t.accountId),
        Money.format(t.amountCents, { withSymbol: false }),
        t.note || '',
        Array.isArray(t.tags) ? t.tags.join(', ') : '',
      ].map(csvEscape).join(';'));
    return '﻿' + [head.join(';'), ...rows].join('\r\n');
  }

  function tsStamp() {
    const d = new Date(), p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '-' + p(d.getHours()) + '-' + p(d.getMinutes());
  }

  // Versucht Teilen (iOS), sonst klassischer Download.
  // Rückgabe: 'shared' | 'downloaded' | 'cancelled' | 'failed'.
  async function deliver(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const file = new File([blob], filename, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: filename }); return 'shared'; }
      catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; /* sonst Fallback */ }
    }
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return 'downloaded';
    } catch (e) { return 'failed'; }
  }

  async function exportCSV(transactions, categories, accounts, defaultAccountId) {
    return deliver(`cashcount-${tsStamp()}.csv`,
      toCSV(transactions, categories, accounts, defaultAccountId), 'text/csv');
  }

  async function exportBackup(backupObj) {
    return deliver(`cashcount-backup-${tsStamp()}.json`,
      JSON.stringify(backupObj, null, 2), 'application/json');
  }

  function readBackupFile(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => {
        try { resolve(JSON.parse(r.result)); }
        catch (e) { reject(new Error('Datei ist kein gültiges JSON')); }
      };
      r.onerror = () => reject(r.error);
      r.readAsText(file);
    });
  }

  return { toCSV, exportCSV, exportBackup, readBackupFile };
})();

if (typeof module !== 'undefined') module.exports = Exporter;
