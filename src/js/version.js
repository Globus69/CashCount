// Sichtbare Version der App (oben im Kopf). Muss gleich CACHE_VERSION in
// service-worker.js sein - desktop/tests/mobile-version.test.mjs prueft das.
// Bei jeder Auslieferung beide erhoehen und "stand" auf das Datum setzen.
var CashCountVersion = Object.freeze({ cache: 'cashcount-v22', stand: '2026-12-13' });
if (typeof module !== 'undefined') module.exports = CashCountVersion;
