// COICOP 2018: 13 Abteilungen als "Zweck" einer Kategorie; ein Kind erbt vom Elternteil.
// Mac-Kopie: desktop/core/coicop.mjs (ein Test prüft die Gleichheit).
const Coicop = (() => {
  const DIVISIONS = Object.freeze([
    ['01','Nahrungsmittel & alkoholfreie Getränke'],['02','Alkohol & Tabak'],['03','Bekleidung & Schuhe'],
    ['04','Wohnen & Energie'],['05','Hausrat & Haushaltsführung'],['06','Gesundheit'],['07','Verkehr'],
    ['08','Information & Kommunikation'],['09','Freizeit, Sport & Kultur'],['10','Bildung'],
    ['11','Gaststätten & Beherbergung'],['12','Versicherungen & Finanzdienste'],['13','Körperpflege & Sonstiges']
  ].map(([code,name]) => Object.freeze({ code, name })));
  function isCode(value) { return typeof value === 'string' && DIVISIONS.some(d => d.code === value); }
  function nameOf(code) { const d = DIVISIONS.find(x => x.code === code); return d ? d.name : null; }
  function purposeOf(categoryId, categories) {
    const byId = new Map((categories || []).map(c => [c.id, c]));
    const seen = new Set();
    let current = byId.get(categoryId);
    while (current && !seen.has(current.id)) {
      if (isCode(current.coicop)) return current.coicop;
      seen.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : null;
    }
    return null;
  }
  return { DIVISIONS, isCode, nameOf, purposeOf };
})();
if (typeof module !== 'undefined') module.exports = Coicop;
