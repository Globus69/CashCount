import test from 'node:test';
import assert from 'node:assert/strict';
import { TestNode, descendants } from './acceptance/test-dom.mjs';
import { buildDistributionBar, buildPlanActualBullets, buildPriorityHeatmap, buildAreaSmallMultiples, chartColor, chartColorForKind } from '../ui/charts.mjs';

const NS = 'http://www.w3.org/2000/svg';
globalThis.document = { createElement: tag => new TestNode(tag), createElementNS: (ns, tag) => { assert.equal(ns, NS); return new TestNode(tag); } };
const fmt = cents => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
const XSS = '<img src=x onerror=alert(1)>"&\'';
const byClass = (root, cls) => descendants(root).filter(n => (n.attributes?.class ?? n.className ?? '').split(' ').includes(cls));
const tags = (root, tag) => descendants(root).filter(n => n.tagName === tag);
const svgOf = root => tags(root, 'svg')[0];
const area = (name, plannedCents, extra = {}) => ({ name, kind: 'Rücklage', plannedCents, actualCents: null, shareBp: 0, ...extra });

test('keine Diagramm-Funktion verwendet innerHTML (Quelltext-Prüfung)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../ui/charts.mjs', import.meta.url), 'utf8');
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML/.test(src.replace(/^\/\/.*$/gm, '')), false);
});

test('Verteilungsbalken: Leerzustand', () => {
  const el = buildDistributionBar([], { availableCents: 0, title: 'Verteilung', formatValue: fmt });
  assert.equal(tags(el, 'svg').length, 0);
  assert.match(el.textContent, /Noch nichts verteilt/);
});

test('Verteilungsbalken: Segmente in fester Reihenfolge, nicht verplant, Breiten summieren auf Gesamtbreite', () => {
  const areas = [area('Miete', 60000), area('Rücklage Auto', 20000), area('Urlaub', 10000)];
  const el = buildDistributionBar(areas, { availableCents: 100000, unallocatedCents: 10000, title: 'Verteilung', formatValue: fmt });
  const segs = byClass(el, 'distribution-segment');
  assert.equal(segs.length, 4);
  assert.deepEqual(segs.map(s => s.children[0].textContent.split(':')[0]), ['Miete', 'Rücklage Auto', 'Urlaub', 'nicht verplant']);
  const total = segs.reduce((sum, s) => sum + Number(s.attributes.width), 0);
  assert.ok(Math.abs(total - 540) < 0.1, `Breite ${total}`);
  assert.equal(segs[0].attributes.fill, chartColor(0));
  assert.match(svgOf(el).attributes['aria-label'], /Miete: 600,00 € \(60,0 %\)/);
  assert.match(svgOf(el).attributes['aria-label'], /nicht verplant: 100,00 €/);
  assert.equal(byClass(el, 'legend-row').length, 4);
});

test('Verteilungsbalken: Überplanung wird benannt, kein nicht-verplant-Segment', () => {
  const el = buildDistributionBar([area('A', 70000), area('B', 50000)], { availableCents: 100000, unallocatedCents: -20000, formatValue: fmt });
  assert.equal(byClass(el, 'distribution-segment').length, 2);
  assert.match(el.textContent, /überplant um 200,00 €/);
  assert.equal(byClass(el, 'distribution-over').length, 1);
});

test('Verteilungsbalken: sehr viele Bereiche bleiben im Rahmen, Palette wiederholt sich, Legende vollständig', () => {
  const areas = Array.from({ length: 60 }, (_, i) => area(`Bereich ${i}`, 1000 + i));
  const el = buildDistributionBar(areas, { availableCents: 200000, formatValue: fmt });
  const segs = byClass(el, 'distribution-segment');
  assert.equal(segs.length, 61);
  for (const s of segs) assert.ok(Number(s.attributes.x) + Number(s.attributes.width) <= 560 + 1.5 * 61);
  assert.equal(byClass(el, 'legend-row').length, 61);
  assert.ok(segs.every(s => s.children[0].textContent.includes('€')));
});

test('Verteilungsbalken: Planwert 0 wird nicht als Segment gezeichnet, ohne Verfügbares kein NaN', () => {
  const el = buildDistributionBar([area('Leer', 0), area('X', 500)], { availableCents: 0, formatValue: fmt });
  assert.equal(byClass(el, 'distribution-segment').length, 1);
  assert.ok(!svgOf(el).attributes.viewBox.includes('NaN'));
  assert.ok(!descendants(el).some(n => Object.values(n.attributes ?? {}).some(v => String(v).includes('NaN'))));
});

test('Plan-Ist: Leerzustand, Ist unter Plan, Überzug, kein Ist-Beleg', () => {
  assert.match(buildPlanActualBullets([], { formatValue: fmt }).textContent, /Keine Bereiche/);
  const el = buildPlanActualBullets([
    { name: 'Essen', plannedCents: 40000, actualCents: 25000 },
    { name: 'Auto', plannedCents: 20000, actualCents: 30000 },
    { name: 'Urlaub', plannedCents: 50000, actualCents: null },
    { name: 'Null', plannedCents: 0, actualCents: 0 },
  ], { title: 'Plan und Ist', formatValue: fmt });
  assert.equal(byClass(el, 'plan-actual-fill').length, 2);
  const over = byClass(el, 'plan-actual-overshoot');
  assert.equal(over.length, 1);
  assert.match(el.textContent, /\+100,00 € über Plan/);
  const missing = byClass(el, 'plan-actual-missing');
  assert.equal(missing.length, 1);
  assert.equal(missing[0].attributes['stroke-dasharray'], '4 3');
  assert.equal(missing[0].attributes.fill, 'none');
  assert.match(el.textContent, /Plan 500,00 € · kein Ist-Beleg/);
  const labels = byClass(el, 'plan-actual-row').map(g => g.attributes['aria-label']);
  assert.equal(labels[0], 'Essen: Plan 400,00 €, Ist 250,00 €');
  assert.equal(labels[1], 'Auto: Plan 200,00 €, Ist 300,00 €, Überzug um 100,00 €');
  assert.equal(labels[2], 'Urlaub: Plan 500,00 €, kein Ist-Beleg');
  assert.equal(byClass(el, 'plan-actual-marker').length, 4);
  // Gemeinsame Skala: Plan-Marker von "Auto" (200) liegt links von dem von "Urlaub" (500)
  const markers = byClass(el, 'plan-actual-marker').map(m => Number(m.attributes.x1));
  assert.ok(markers[1] < markers[2]);
});

test('Plan-Ist: Ist 0 mit Plan ist Beleg (nicht "kein Ist-Beleg"), Überzug beginnt an der Plan-Marke', () => {
  const el = buildPlanActualBullets([{ name: 'A', plannedCents: 1000, actualCents: 0 }, { name: 'B', plannedCents: 1000, actualCents: 2000 }], { formatValue: fmt });
  assert.equal(byClass(el, 'plan-actual-missing').length, 0);
  assert.match(el.textContent, /Ist 0,00 € · Plan 10,00 €/);
  const marker = byClass(el, 'plan-actual-marker')[1];
  const over = byClass(el, 'plan-actual-overshoot')[0];
  assert.ok(Math.abs(Number(over.attributes.x) - Number(marker.attributes.x1)) < 0.01);
});

test('Plan-Ist: lange Namen werden im SVG gekürzt, voller Name bleibt in aria/title', () => {
  const long = 'Sehr langer Bereichsname '.repeat(10).trim();
  const el = buildPlanActualBullets([{ name: long, plannedCents: 100, actualCents: 50 }], { formatValue: fmt });
  const nameText = byClass(el, 'plan-actual-name')[0].textContent;
  assert.ok(nameText.length <= 34 && nameText.endsWith('…'));
  assert.ok(byClass(el, 'plan-actual-row')[0].attributes['aria-label'].startsWith(long));
});

test('Heatmap: Leerzustand', () => {
  assert.match(buildPriorityHeatmap([], { formatValue: fmt }).textContent, /Keine Zuordnungen/);
  const zero = { must: { plannedCents: 0, count: 0 }, should: { plannedCents: 0, count: 0 }, could: { plannedCents: 0, count: 0 }, unset: { plannedCents: 0, count: 0 } };
  assert.match(buildPriorityHeatmap([{ costType: 'fixed', cells: zero }], { formatValue: fmt }).textContent, /Keine Zuordnungen/);
});

test('Heatmap: 3×4 Zellen, jede mit Zahl und aria-Text, Intensität steigt mit Betrag, Kontrastfarbe', () => {
  const cell = (plannedCents, count) => ({ plannedCents, count });
  const matrix = [
    { costType: 'fixed', cells: { must: cell(90000, 3), should: cell(10000, 1), could: cell(0, 0), unset: cell(0, 0) } },
    { costType: 'variable', cells: { must: cell(30000, 4), should: cell(20000, 2), could: cell(5000, 1), unset: cell(0, 0) } },
    { costType: 'one_off', cells: { must: cell(0, 0), should: cell(0, 0), could: cell(45000, 1), unset: cell(1000, 1) } },
  ];
  const el = buildPriorityHeatmap(matrix, { title: 'Kostenart × Priorität', formatValue: fmt });
  const cells = byClass(el, 'heatmap-cell');
  assert.equal(cells.length, 12);
  assert.ok(cells.every(c => c.attributes['aria-label'].includes('Position')));
  assert.equal(cells[0].attributes['aria-label'], 'Fix, Muss: 900,00 €, 3 Positionen');
  assert.equal(cells[5].attributes['aria-label'], 'Variabel, Soll: 200,00 €, 2 Positionen');
  const rect = c => c.children.find(n => n.tagName === 'rect');
  assert.ok(Number(rect(cells[0]).attributes['data-intensity']) > Number(rect(cells[1]).attributes['data-intensity']));
  assert.equal(rect(cells[0]).attributes['data-intensity'], '1.00');
  assert.equal(rect(cells[2]).attributes['data-intensity'], '0.00');
  // Dunkelste Zelle: weiße Schrift; leere Zelle: Strich statt Zahl
  assert.equal(cells[0].children.find(n => n.attributes.class === 'heatmap-value').attributes.fill, '#ffffff');
  assert.equal(cells[2].children.find(n => n.attributes.class === 'heatmap-count').textContent, '–');
  assert.equal(byClass(el, 'heatmap-head').map(n => n.textContent).join('|'), 'Muss|Soll|Kann|Ohne Priorität');
  assert.ok(el.textContent.includes('Fix') && el.textContent.includes('Einmalig'));
  assert.match(svgOf(el).attributes['aria-label'], /Einmalig, Kann: 450,00 €, 1 Position/);
});

test('Heatmap: unbekannte Kostenart und fehlende Zellen brechen nicht', () => {
  const el = buildPriorityHeatmap([{ costType: XSS, cells: { must: { plannedCents: 500, count: 1 } } }], { formatValue: fmt });
  assert.equal(byClass(el, 'heatmap-cell').length, 4);
  assert.ok(!svgOf(el).attributes.viewBox.includes('NaN'));
});

test('Kleine Vielfache: Leerzustand', () => {
  assert.match(buildAreaSmallMultiples([], { formatValue: fmt }).textContent, /Keine Monatswerte/);
  assert.match(buildAreaSmallMultiples([{ name: 'A', months: [{ month: '2026-01', plannedCents: 0, actualCents: null }] }], { formatValue: fmt }).textContent, /Keine Monatswerte/);
});

test('Kleine Vielfache: gemeinsame Y-Achse, Ist-Füllung, Überzug, null-Ist gestrichelt', () => {
  const grid = [
    { name: 'Klein', months: [{ month: '2026-01', plannedCents: 1000, actualCents: 500 }, { month: '2026-02', plannedCents: 1000, actualCents: null }] },
    { name: 'Groß', months: [{ month: '2026-01', plannedCents: 10000, actualCents: 12000 }, { month: '2026-02', plannedCents: 10000, actualCents: 9000 }] },
  ];
  const el = buildAreaSmallMultiples(grid, { title: 'Bereiche', formatValue: fmt });
  assert.equal(byClass(el, 'small-multiple').length, 2);
  const plans = byClass(el, 'small-multiple-plan');
  // Klein: Plan 1000 bei gemeinsamer Skala 12000 -> viel niedriger als Groß-Plan 10000
  assert.ok(Number(plans[0].attributes.height) < Number(plans[2].attributes.height) / 5);
  const ratio = Number(plans[2].attributes.height) / Number(plans[0].attributes.height);
  assert.ok(Math.abs(ratio - 10) < 0.5);
  assert.equal(byClass(el, 'small-multiple-missing').length, 1);
  assert.equal(byClass(el, 'small-multiple-missing')[0].attributes['stroke-dasharray'], '3 2');
  assert.equal(byClass(el, 'small-multiple-actual').length, 3);
  assert.equal(byClass(el, 'small-multiple-actual')[1].attributes.fill, '#c0392b');
  assert.match(el.textContent, /oberste Linie = 120,00 €/);
  const labels = tags(el, 'svg').map(s => s.attributes['aria-label']);
  assert.match(labels[0], /Klein: 2026-01: Plan 10,00 €, Ist 5,00 €; 2026-02: Plan 10,00 €, kein Ist-Beleg/);
  assert.equal(byClass(el, 'chart-axis-text').some(n => n.textContent === '01/26'), true);
});

test('Kleine Vielfache: sehr viele Bereiche und Monate', () => {
  const months = Array.from({ length: 24 }, (_, i) => ({ month: `${2025 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`, plannedCents: 100 * (i + 1), actualCents: i % 3 ? 50 * i : null }));
  const grid = Array.from({ length: 40 }, (_, i) => ({ name: `B${i}`, months }));
  const el = buildAreaSmallMultiples(grid, { formatValue: fmt });
  assert.equal(byClass(el, 'small-multiple').length, 40);
  assert.ok(!descendants(el).some(n => Object.values(n.attributes ?? {}).some(v => String(v).includes('NaN'))));
});

test('XSS-Strings in Namen bleiben reiner Text und werden nie als Markup/Attribut interpretiert', () => {
  const builds = [
    buildDistributionBar([area(XSS, 1000)], { availableCents: 2000, formatValue: fmt }),
    buildPlanActualBullets([{ name: XSS, plannedCents: 1000, actualCents: 2000 }], { formatValue: fmt }),
    buildPriorityHeatmap([{ costType: XSS, cells: { must: { plannedCents: 1000, count: 1 } } }], { formatValue: fmt }),
    buildAreaSmallMultiples([{ name: XSS, months: [{ month: XSS, plannedCents: 1000, actualCents: 500 }] }], { formatValue: fmt }),
  ];
  for (const el of builds) {
    const nodes = descendants(el);
    // Es entstehen nur erwartete Tags; kein <img>/<script>-Knoten aus dem Namen.
    assert.ok(nodes.every(n => !['img', 'script', 'iframe'].includes(n.tagName)));
    assert.ok(nodes.every(n => !Object.keys(n.attributes ?? {}).some(k => k.startsWith('on'))));
    // Der String taucht wörtlich als Text bzw. Attributwert auf (wird vom DOM beim Setzen escaped).
    assert.ok(el.textContent.includes('<img src=x') || nodes.some(n => Object.values(n.attributes ?? {}).some(v => String(v).includes('<img src=x'))));
  }
});

test('Standard-Formatierung greift ohne formatValue, Eingaben werden nicht verändert', () => {
  const areas = [area('A', 12345)];
  const copy = structuredClone(areas);
  const el = buildDistributionBar(areas, { availableCents: 20000 });
  assert.match(el.textContent, /123,45 €/);
  assert.deepEqual(areas, copy);
});

test('chartColorForKind: stabile, unterscheidbare Farbe je Bereichsart', () => {
  const kinds = ['reserve', 'fixed', 'recurring', 'variable', 'envelope', 'oneoff'];
  const colors = kinds.map(kind => chartColorForKind(kind));
  assert.equal(new Set(colors).size, kinds.length, 'jede Bereichsart hat eine eigene Farbe');
  for (const color of colors) assert.match(color, /^#[0-9a-f]{6}$/);
  // Die Farbe haengt nur an der Art: Umbenennen oder Umsortieren aendert sie nicht.
  assert.equal(chartColorForKind('reserve'), chartColorForKind('reserve'));
  assert.notEqual(chartColorForKind('reserve'), chartColorForKind('fixed'));
  // Unbekannte Arten bekommen eine stabile Farbe, aber keine Indexfarbe.
  assert.equal(chartColorForKind('sonder'), chartColorForKind('sonder'));
  assert.notEqual(chartColorForKind('sonder'), chartColorForKind(''));
});

test('Farbangabe je Bereich ueberschreibt die Indexfarbe, ohne sie zu verlieren', () => {
  const areas = [area('A', 10000, { kind: 'reserve' }), area('B', 20000, { kind: 'fixed' })];
  const byKind = buildDistributionBar(areas, { availableCents: 30000, colors: item => chartColorForKind(item.kind) });
  const fills = byClass(byKind, 'distribution-segment').map(node => node.attributes.fill);
  assert.ok(fills.includes(chartColorForKind('reserve')));
  assert.ok(fills.includes(chartColorForKind('fixed')));
  // Ohne Angabe bleibt die Indexfarbe erhalten (Rueckwaertskompatibilitaet).
  const byIndex = buildDistributionBar(areas, { availableCents: 30000 });
  const indexFills = byClass(byIndex, 'distribution-segment').map(node => node.attributes.fill);
  assert.ok(indexFills.includes(chartColor(0)));
  // Die Eingabe bleibt unveraendert.
  const copy = structuredClone(areas);
  buildDistributionBar(areas, { availableCents: 30000, colors: item => chartColorForKind(item.kind) });
  assert.deepEqual(areas, copy);
});
