// Schlagworte (freie Stichwörter je Buchung): Normalisierung und Häufigkeit.
const Tags = (() => {
  const MAX_TAGS = 12, MAX_LENGTH = 40;
  const key = (s) => s.toLocaleLowerCase('de-DE');
  function normalize(input) {
    const parts = Array.isArray(input) ? input : String(input == null ? '' : input).split(',');
    const seen = new Set(), out = [];
    for (const part of parts) {
      if (typeof part !== 'string') continue;
      const tag = part.trim();
      if (!tag || tag.length > MAX_LENGTH) continue;
      const k = key(tag);
      if (seen.has(k)) continue;
      seen.add(k); out.push(tag);
      if (out.length >= MAX_TAGS) break;
    }
    return out;
  }
  // Zuletzt/häufig benutzte Schlagworte aus gespeicherten Buchungen, häufigste zuerst.
  function recent(transactions, limit = 8) {
    const stats = new Map();
    (transactions || []).forEach((t, index) => {
      if (!Array.isArray(t.tags)) return;
      for (const tag of normalize(t.tags)) {
        const k = key(tag), s = stats.get(k) || { tag, count: 0, last: -1 };
        s.count++; s.last = index; stats.set(k, s);
      }
    });
    return [...stats.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, limit).map((s) => s.tag);
  }
  return { MAX_TAGS, MAX_LENGTH, normalize, recent };
})();
if (typeof module !== 'undefined') module.exports = Tags;
