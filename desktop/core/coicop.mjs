// COICOP 2018: eigene Kopie von src/js/coicop.js (der Mac-Kern importiert nie aus src/).
// Ein Test (tests/coicop.test.mjs) prüft die Gleichheit.
export const COICOP_DIVISIONS = Object.freeze([
  ['01','Nahrungsmittel & alkoholfreie Getränke'],['02','Alkohol & Tabak'],['03','Bekleidung & Schuhe'],
  ['04','Wohnen & Energie'],['05','Hausrat & Haushaltsführung'],['06','Gesundheit'],['07','Verkehr'],
  ['08','Information & Kommunikation'],['09','Freizeit, Sport & Kultur'],['10','Bildung'],
  ['11','Gaststätten & Beherbergung'],['12','Versicherungen & Finanzdienste'],['13','Körperpflege & Sonstiges']
].map(([code,name]) => Object.freeze({ code, name })));

export function isCoicopCode(value) { return typeof value === 'string' && COICOP_DIVISIONS.some(d => d.code === value); }
export function coicopName(code) { const d = COICOP_DIVISIONS.find(x => x.code === code); return d ? d.name : null; }
export function purposeOf(categoryId, categories) {
  const byId = new Map((categories || []).map(c => [c.id, c]));
  const seen = new Set();
  let current = byId.get(categoryId);
  while (current && !seen.has(current.id)) {
    if (isCoicopCode(current.coicop)) return current.coicop;
    seen.add(current.id);
    current = current.parentId ? byId.get(current.parentId) : null;
  }
  return null;
}
