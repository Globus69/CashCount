// Pure, CSP-safe SVG chart builders (createElementNS/createElement only, no innerHTML).

const PALETTE = ['#176c5c', '#d97736', '#2c6faa', '#8c4a82', '#3d9970', '#c0392b', '#6d7f86', '#b8860b'];

const svgEl = (tag, attrs = {}, text) => {
  const node = typeof document.createElementNS === 'function'
    ? document.createElementNS('http://www.w3.org/2000/svg', tag)
    : document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
};

const htmlEl = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

export const chartColor = index => PALETTE[index % PALETTE.length];

// Farben der Verteilungs-Bereiche: stabil nach der Bereichsart, nicht nach der Position.
// Die Werte entsprechen den Bereichsart-Tokens des Entwurfs (--cc-area-*); jeder Wert
// hat mindestens 3:1 Kontrast gegen die Flaeche (WCAG 1.4.11) und ist untereinander
// unterscheidbar. Die Index-Farbe (PALETTE) bleibt der Default aller anderen Diagramme.
export const AREA_KIND_CHART_COLORS = Object.freeze({
  reserve: '#176c5c',   // Ruecklage
  fixed: '#2c6faa',     // Fixkosten
  recurring: '#8c4a82', // Wiederkehrend
  variable: '#b35a14',  // Variabel
  envelope: '#5b6f76',  // Umschlag
  oneoff: '#9a2f63',    // Einmalig
});

/**
 * Farbe einer Bereichsart. Die Zuordnung haengt nur an der Art, nie an der Reihenfolge:
 * ein umbenannter oder einsortierter Bereich behaelt seine Farbe.
 * Unbekannte Arten bekommen eine stabile Farbe aus der Palette.
 */
export function chartColorForKind(kind) {
  const key = typeof kind === 'string' ? kind : '';
  if (Object.hasOwn(AREA_KIND_CHART_COLORS, key)) return AREA_KIND_CHART_COLORS[key];
  let hash = 0;
  for (const ch of key) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

/**
 * Farbe je Eintrag aus einer optionalen Angabe: Funktion (Eintrag, Index) oder Farbliste.
 * Ohne Angabe bleibt die Index-Farbe (PALETTE) erhalten.
 */
const resolveColor = (colors, item, index) => {
  if (typeof colors === 'function') {
    const value = colors(item, index);
    if (typeof value === 'string' && value.trim()) return value.trim();
  } else if (Array.isArray(colors)) {
    const value = colors[index];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return chartColor(index);
};

/** Builds an SVG donut chart with an accessible legend list. */
export function buildDonutChart(segments, { title, totalLabel, formatValue, emptyText = 'Keine Ausgaben vorhanden.' } = {}) {
  const wrapper = htmlEl('div', undefined, 'chart-card');
  if (title) wrapper.append(htmlEl('h3', title));
  const positive = segments.filter(seg => seg.amountCents > 0);
  if (!positive.length) {
    wrapper.append(htmlEl('p', emptyText, 'muted'));
    return wrapper;
  }
  const total = positive.reduce((sum, seg) => sum + seg.amountCents, 0);
  const size = 180;
  const cx = size / 2;
  const cy = size / 2;
  const r = 64;
  const circumference = 2 * Math.PI * r;

  const layout = htmlEl('div', undefined, 'donut-layout');
  const svg = svgEl('svg', { viewBox: `0 0 ${size} ${size}`, class: 'chart-svg donut-svg', role: 'img', 'aria-label': title ?? 'Kreisdiagramm' });
  svg.append(svgEl('circle', { cx, cy, r, fill: 'none', stroke: '#e8efed', 'stroke-width': 24 }));

  let offset = 0;
  for (const [idx, seg] of positive.entries()) {
    const length = (seg.amountCents / total) * circumference;
    const color = chartColor(seg.colorIndex ?? idx);
    const circle = svgEl('circle', {
      cx, cy, r, fill: 'none', stroke: color, 'stroke-width': 24,
      'stroke-dasharray': `${length.toFixed(2)} ${circumference.toFixed(2)}`,
      'stroke-dashoffset': (-offset).toFixed(2),
      transform: `rotate(-90 ${cx} ${cy})`,
    });
    circle.append(svgEl('title', {}, `${seg.name}: ${formatValue(seg.amountCents)}`));
    svg.append(circle);
    offset += length;
  }

  svg.append(svgEl('text', { x: cx, y: cy - 4, 'text-anchor': 'middle', class: 'donut-total-label' }, totalLabel ?? 'Gesamt'));
  svg.append(svgEl('text', { x: cx, y: cy + 16, 'text-anchor': 'middle', class: 'donut-total-value' }, formatValue(total)));
  layout.append(svg);

  const legend = htmlEl('ul', undefined, 'chart-legend');
  for (const [idx, seg] of positive.entries()) {
    const li = htmlEl('li', undefined, 'legend-row');
    const swatch = htmlEl('span', undefined, 'legend-swatch');
    swatch.setAttribute('data-color-index', String((seg.colorIndex ?? idx) % PALETTE.length));
    swatch.style.backgroundColor = chartColor(seg.colorIndex ?? idx);
    const pct = `${((seg.shareBasisPoints ?? Math.round((seg.amountCents / total) * 1000)) / 10).toFixed(1).replace('.', ',')} %`;
    li.append(swatch, htmlEl('span', seg.name, 'legend-name'), htmlEl('span', `${formatValue(seg.amountCents)} (${pct})`, 'legend-val'));
    legend.append(li);
  }
  layout.append(legend);
  wrapper.append(layout);
  return wrapper;
}

/** Builds a grouped bar chart for multi-month income, expenses, and optional budget limit markers. */
export function buildTrendBarChart(series, { title, formatValue, emptyText = 'Keine Monatsdaten vorhanden.' } = {}) {
  const wrapper = htmlEl('div', undefined, 'chart-card');
  if (title) wrapper.append(htmlEl('h3', title));
  if (!series.length || series.every(item => item.incomeCents === 0 && item.expenseCents === 0 && !item.budgetLimitCents)) {
    wrapper.append(htmlEl('p', emptyText, 'muted'));
    return wrapper;
  }
  const width = 560;
  const height = 220;
  const pad = { top: 20, right: 16, bottom: 34, left: 16 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const maxVal = Math.max(100, ...series.flatMap(item => [item.incomeCents, item.expenseCents, item.budgetLimitCents ?? 0]));

  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart-svg trend-svg', role: 'img', 'aria-label': title ?? '6-Monats-Trend' });
  const baselineY = pad.top + plotH;
  svg.append(svgEl('line', { x1: pad.left, y1: baselineY, x2: width - pad.right, y2: baselineY, stroke: '#c7d6d2', 'stroke-width': 1 }));

  const slotW = plotW / series.length;
  const barW = Math.min(24, Math.max(10, (slotW - 14) / 2));
  series.forEach((item, index) => {
    const groupX = pad.left + index * slotW + slotW / 2;
    const incH = Math.round((item.incomeCents / maxVal) * plotH);
    const expH = Math.round((item.expenseCents / maxVal) * plotH);

    const incRect = svgEl('rect', { x: groupX - barW - 2, y: baselineY - incH, width: barW, height: Math.max(incH, item.incomeCents > 0 ? 2 : 0), rx: 3, fill: '#176c5c' });
    incRect.append(svgEl('title', {}, `${item.month} Einnahmen: ${formatValue(item.incomeCents)}`));
    const expRect = svgEl('rect', { x: groupX + 2, y: baselineY - expH, width: barW, height: Math.max(expH, item.expenseCents > 0 ? 2 : 0), rx: 3, fill: '#d97736' });
    expRect.append(svgEl('title', {}, `${item.month} Ausgaben: ${formatValue(item.expenseCents)}`));
    svg.append(incRect, expRect);

    if (item.budgetLimitCents !== null && item.budgetLimitCents > 0) {
      const limY = baselineY - Math.round((item.budgetLimitCents / maxVal) * plotH);
      const marker = svgEl('line', { x1: groupX - barW - 4, y1: limY, x2: groupX + barW + 4, y2: limY, stroke: '#142d37', 'stroke-width': 2, 'stroke-dasharray': '3 2' });
      marker.append(svgEl('title', {}, `${item.month} Budgetlimit: ${formatValue(item.budgetLimitCents)}`));
      svg.append(marker);
    }

    const label = `${item.month.slice(5)}/${item.month.slice(2, 4)}`;
    svg.append(svgEl('text', { x: groupX, y: height - 10, 'text-anchor': 'middle', class: 'chart-axis-text' }, label));
  });

  wrapper.append(svg);
  const legend = htmlEl('div', undefined, 'chart-inline-legend');
  for (const [color, text] of [['#176c5c', 'Einnahmen'], ['#d97736', 'Ausgaben'], ['#142d37', 'Budgetlimit (gestrichelt)']]) {
    const chip = htmlEl('span', undefined, 'inline-legend-item');
    const dot = htmlEl('span', undefined, 'legend-swatch');
    dot.style.backgroundColor = color;
    chip.append(dot, htmlEl('span', text));
    legend.append(chip);
  }
  wrapper.append(legend);
  return wrapper;
}

/** Builds a daily expense bar chart for a calendar month. */
export function buildDailyBarChart(days, { title, formatValue, emptyText = 'Keine Ausgaben in diesem Monat.' } = {}) {
  const wrapper = htmlEl('div', undefined, 'chart-card');
  if (title) wrapper.append(htmlEl('h3', title));
  const maxVal = Math.max(0, ...days.map(d => d.expenseCents));
  if (maxVal === 0) {
    wrapper.append(htmlEl('p', emptyText, 'muted'));
    return wrapper;
  }
  const width = 560;
  const height = 160;
  const pad = { top: 14, right: 10, bottom: 26, left: 10 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const baselineY = pad.top + plotH;
  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart-svg daily-svg', role: 'img', 'aria-label': title ?? 'Tagesausgaben' });
  svg.append(svgEl('line', { x1: pad.left, y1: baselineY, x2: width - pad.right, y2: baselineY, stroke: '#c7d6d2', 'stroke-width': 1 }));

  const slotW = plotW / days.length;
  const barW = Math.max(4, slotW - 3);
  days.forEach((entry, index) => {
    const x = pad.left + index * slotW + 1.5;
    const barH = Math.round((entry.expenseCents / maxVal) * plotH);
    const rect = svgEl('rect', {
      x: x.toFixed(1),
      y: baselineY - barH,
      width: barW.toFixed(1),
      height: Math.max(barH, entry.expenseCents > 0 ? 2 : 0),
      rx: 2,
      fill: entry.expenseCents > 0 ? '#2c6faa' : '#edf2f0',
    });
    rect.append(svgEl('title', {}, `${entry.date}: ${formatValue(entry.expenseCents)}`));
    svg.append(rect);
    if (entry.day === 1 || entry.day === 10 || entry.day === 20 || entry.day === days.length) {
      svg.append(svgEl('text', { x: x + barW / 2, y: height - 8, 'text-anchor': 'middle', class: 'chart-axis-text' }, String(entry.day)));
    }
  });
  wrapper.append(svg);
  return wrapper;
}

/** Builds a line chart for projected daily account balances over 30 or 90 days. */
export function buildForecastLineChart(dailySeries, { title, formatValue, emptyText = 'Keine Prognosewerte verfügbar.' } = {}) {
  const wrapper = htmlEl('div', undefined, 'chart-card');
  if (title) wrapper.append(htmlEl('h3', title));
  if (!dailySeries.length) {
    wrapper.append(htmlEl('p', emptyText, 'muted'));
    return wrapper;
  }
  const width = 560;
  const height = 180;
  const pad = { top: 18, right: 16, bottom: 28, left: 16 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const values = dailySeries.map(d => d.totalCents);
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(0, ...values);
  const span = Math.max(100, maxVal - minVal);
  const yOf = cents => pad.top + plotH - ((cents - minVal) / span) * plotH;
  const xOf = index => pad.left + (dailySeries.length === 1 ? plotW / 2 : (index / (dailySeries.length - 1)) * plotW);

  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart-svg forecast-svg', role: 'img', 'aria-label': title ?? 'Kontoprognose' });
  const zeroY = yOf(0);
  svg.append(svgEl('line', { x1: pad.left, y1: zeroY.toFixed(1), x2: width - pad.right, y2: zeroY.toFixed(1), stroke: '#c0392b', 'stroke-width': 1, 'stroke-dasharray': '4 3' }));

  const points = dailySeries.map((row, idx) => `${xOf(idx).toFixed(1)},${yOf(row.totalCents).toFixed(1)}`).join(' ');
  const lowest = dailySeries.reduce((best, row) => (row.totalCents < best.totalCents ? row : best), dailySeries[0]);
  const hasDeficit = lowest.totalCents < 0;
  svg.append(svgEl('polyline', { fill: 'none', stroke: hasDeficit ? '#c0392b' : '#176c5c', 'stroke-width': 2.5, points }));

  const start = dailySeries[0];
  const end = dailySeries[dailySeries.length - 1];
  for (const [idx, point, color] of [
    [0, start, '#2c6faa'],
    [dailySeries.indexOf(lowest), lowest, hasDeficit ? '#c0392b' : '#d97736'],
    [dailySeries.length - 1, end, '#176c5c'],
  ]) {
    const circle = svgEl('circle', { cx: xOf(idx).toFixed(1), cy: yOf(point.totalCents).toFixed(1), r: 4, fill: color });
    circle.append(svgEl('title', {}, `${point.date}: ${formatValue(point.totalCents)}`));
    svg.append(circle);
  }
  svg.append(svgEl('text', { x: pad.left, y: height - 8, 'text-anchor': 'start', class: 'chart-axis-text' }, start.date));
  svg.append(svgEl('text', { x: width - pad.right, y: height - 8, 'text-anchor': 'end', class: 'chart-axis-text' }, end.date));
  wrapper.append(svg);

  const summary = htmlEl('p', `Start ${formatValue(start.totalCents)} · Tiefststand ${formatValue(lowest.totalCents)} (${lowest.date}) · Ende ${formatValue(end.totalCents)}`, 'muted');
  wrapper.append(summary);
  return wrapper;
}

// ---------------------------------------------------------------------------
// Verteilungsmatrix-Diagramme (Position/Länge statt Winkel; kein Tortendiagramm).
// Alle Namen laufen ausschließlich über textContent/setAttribute (kein innerHTML).
// Jede Größe ist zusätzlich als Zahl in <title>/aria-label bzw. im Text enthalten.
// ---------------------------------------------------------------------------

const DIST_UNALLOCATED_FILL = '#dfe8e5';
const DIST_OVER_COLOR = '#c0392b';
const DIST_INK = '#142d37';
const DIST_GRID = '#c7d6d2';

const num = value => (Number.isFinite(value) ? value : 0);
const posNum = value => Math.max(0, num(value));
const defaultFormat = cents => `${(num(cents) / 100).toFixed(2).replace('.', ',')} €`;
const fmtOf = formatValue => (typeof formatValue === 'function' ? formatValue : defaultFormat);
const label = name => String(name ?? '');

/** Kürzt lange Namen für SVG-Text; der volle Name bleibt in title/aria erhalten. */
const clipText = (text, max) => {
  const s = label(text);
  return s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s;
};

const percentText = (part, total) => `${(total > 0 ? (part / total) * 100 : 0).toFixed(1).replace('.', ',')} %`;

const monthLabel = month => {
  const m = label(month);
  return /^\d{4}-\d{2}/.test(m) ? `${m.slice(5, 7)}/${m.slice(2, 4)}` : m.slice(0, 7);
};

const chartLegendItem = (color, text, dashed = false) => {
  const chip = htmlEl('span', undefined, 'inline-legend-item');
  const dot = htmlEl('span', undefined, dashed ? 'legend-swatch legend-swatch-dashed' : 'legend-swatch');
  if (dashed) dot.style.border = `2px dashed ${color}`;
  else dot.style.backgroundColor = color;
  chip.append(dot, htmlEl('span', text));
  return chip;
};

/**
 * EIN horizontaler gestapelter Balken über die volle Breite: Segmente je Bereich in der
 * übergebenen (festen) Reihenfolge plus Segment „nicht verplant“.
 * areas = [{name, kind, plannedCents, actualCents|null, shareBp}]
 */
export function buildDistributionBar(areas, { availableCents = 0, unallocatedCents, title, formatValue, colors, emptyText = 'Noch nichts verteilt.' } = {}) {
  const fmt = fmtOf(formatValue);
  const wrapper = htmlEl('div', undefined, 'chart-card distribution-chart');
  if (title) wrapper.append(htmlEl('h3', title));
  const list = Array.isArray(areas) ? areas : [];
  const planned = list.map(area => posNum(area?.plannedCents));
  const plannedTotal = planned.reduce((sum, v) => sum + v, 0);
  const available = posNum(availableCents);
  const free = unallocatedCents === undefined || unallocatedCents === null
    ? available - plannedTotal
    : num(unallocatedCents);
  if (plannedTotal === 0 && available === 0) {
    wrapper.append(htmlEl('p', emptyText, 'muted'));
    return wrapper;
  }
  const freePositive = Math.max(0, free);
  // Basis: Verfügbares, bei Überplanung die Summe der Pläne, damit nie Segmente überlaufen.
  const basis = Math.max(1, plannedTotal + freePositive);
  const width = 560;
  const barH = 44;
  const pad = { left: 10, right: 10, top: 12 };
  const plotW = width - pad.left - pad.right;
  const height = pad.top + barH + 12;

  const parts = list.map((area, index) => ({
    name: label(area?.name), kind: label(area?.kind), cents: planned[index], index, area,
  })).filter(part => part.cents > 0);
  // Farbe je Bereich: mit Angabe nach Bereichsart, sonst wie bisher nach der Position.
  const colorOf = part => resolveColor(colors, part.area ?? part, part.index);
  const ariaParts = parts.map(p => `${p.name}: ${fmt(p.cents)} (${percentText(p.cents, basis)})`);
  if (freePositive > 0) ariaParts.push(`nicht verplant: ${fmt(freePositive)} (${percentText(freePositive, basis)})`);
  const overBy = free < 0 ? -free : 0;
  const summary = `Verfügbar ${fmt(available)}, verplant ${fmt(plannedTotal)}, ${free < 0 ? `überplant um ${fmt(overBy)}` : `nicht verplant ${fmt(freePositive)}`}`;
  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`, class: 'chart-svg distribution-svg', role: 'img',
    'aria-label': `${title ?? 'Verteilung'}: ${summary}. ${ariaParts.join('; ')}`,
  });

  let x = pad.left;
  const addSegment = (part, color, text, extra = {}) => {
    const w = (part.cents / basis) * plotW;
    const rect = svgEl('rect', {
      x: x.toFixed(2), y: pad.top, width: Math.max(w, 1.5).toFixed(2), height: barH,
      fill: color, stroke: '#fff', 'stroke-width': 1.5, class: 'distribution-segment', ...extra,
    });
    rect.append(svgEl('title', {}, text));
    svg.append(rect);
    // Beschriftung im Segment nur, wenn Platz ist; sonst steht sie in der Legende.
    const chars = Math.floor(w / 6.5);
    if (chars >= 4) {
      svg.append(svgEl('text', {
        x: (x + w / 2).toFixed(2), y: pad.top + barH / 2 + 4, 'text-anchor': 'middle',
        class: 'distribution-seg-text', fill: luminance(hexToRgb(color)) < 0.18 ? '#fff' : DIST_INK,
      }, clipText(part.name, chars)));
    }
    x += w;
  };
  for (const part of parts) {
    addSegment(part, colorOf(part), `${part.name}: ${fmt(part.cents)} (${percentText(part.cents, basis)})`);
  }
  if (freePositive > 0) {
    addSegment({ name: 'nicht verplant', cents: freePositive }, DIST_UNALLOCATED_FILL,
      `nicht verplant: ${fmt(freePositive)} (${percentText(freePositive, basis)})`,
      { 'stroke-dasharray': '5 3', stroke: '#6d7f86' });
  }
  wrapper.append(svg);

  wrapper.append(htmlEl('p', summary, free < 0 ? 'distribution-summary distribution-over' : 'distribution-summary muted'));

  const legend = htmlEl('ul', undefined, 'chart-legend distribution-legend');
  for (const part of parts) {
    const li = htmlEl('li', undefined, 'legend-row');
    const swatch = htmlEl('span', undefined, 'legend-swatch');
    swatch.setAttribute('data-color-index', String(part.index % PALETTE.length));
    if (part.area?.kind) swatch.setAttribute('data-color-kind', String(part.area.kind));
    swatch.style.backgroundColor = colorOf(part);
    const kind = part.kind ? ` · ${part.kind}` : '';
    li.append(swatch, htmlEl('span', `${part.name}${kind}`, 'legend-name'),
      htmlEl('span', `${fmt(part.cents)} (${percentText(part.cents, basis)})`, 'legend-val'));
    legend.append(li);
  }
  if (freePositive > 0) {
    const li = htmlEl('li', undefined, 'legend-row');
    const swatch = htmlEl('span', undefined, 'legend-swatch legend-swatch-dashed');
    swatch.style.border = '2px dashed #6d7f86';
    li.append(swatch, htmlEl('span', 'nicht verplant', 'legend-name'),
      htmlEl('span', `${fmt(freePositive)} (${percentText(freePositive, basis)})`, 'legend-val'));
    legend.append(li);
  }
  wrapper.append(legend);
  return wrapper;
}

/**
 * Plan-Ist-Balken je Bereich: Ist = Füllung, Plan = senkrechte Markierung, Überzug = roter
 * Überstand mit Textbeschriftung, fehlender Ist-Beleg = gestrichelt + „kein Ist-Beleg“.
 * rows = [{name, plannedCents, actualCents|null}]
 */
export function buildPlanActualBullets(rows, { title, formatValue, colors, emptyText = 'Keine Bereiche vorhanden.' } = {}) {
  const fmt = fmtOf(formatValue);
  const wrapper = htmlEl('div', undefined, 'chart-card plan-actual-chart');
  if (title) wrapper.append(htmlEl('h3', title));
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) {
    wrapper.append(htmlEl('p', emptyText, 'muted'));
    return wrapper;
  }
  const width = 560;
  const rowH = 46;
  const pad = { top: 8, right: 12, bottom: 8, left: 12 };
  const plotW = width - pad.left - pad.right;
  const height = pad.top + list.length * rowH + pad.bottom;
  const maxVal = Math.max(100, ...list.flatMap(row => [posNum(row?.plannedCents), posNum(row?.actualCents)]));
  const xOf = cents => pad.left + (posNum(cents) / maxVal) * plotW;

  const ariaRows = [];
  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart-svg plan-actual-svg', role: 'img' });
  list.forEach((row, index) => {
    const name = label(row?.name);
    const plan = posNum(row?.plannedCents);
    const hasActual = row?.actualCents !== null && row?.actualCents !== undefined && Number.isFinite(row.actualCents);
    const actual = hasActual ? posNum(row.actualCents) : 0;
    const top = pad.top + index * rowH;
    const barY = top + 20;
    const barH = 14;
    // Farbe je Bereich: mit Angabe nach Bereichsart, sonst wie bisher nach der Position.
    const color = resolveColor(colors, row, index);
    const over = hasActual && actual > plan ? actual - plan : 0;

    let status;
    if (!hasActual) status = `Plan ${fmt(plan)}, kein Ist-Beleg`;
    else if (over > 0) status = `Plan ${fmt(plan)}, Ist ${fmt(actual)}, Überzug um ${fmt(over)}`;
    else status = `Plan ${fmt(plan)}, Ist ${fmt(actual)}`;
    ariaRows.push(`${name}: ${status}`);

    const group = svgEl('g', { class: 'plan-actual-row', role: 'img', 'aria-label': `${name}: ${status}` });
    group.append(svgEl('title', {}, `${name}: ${status}`));
    group.append(svgEl('text', { x: pad.left, y: top + 13, 'text-anchor': 'start', class: 'plan-actual-name' }, clipText(name, 34)));
    const valueText = !hasActual ? `Plan ${fmt(plan)} · kein Ist-Beleg`
      : over > 0 ? `Ist ${fmt(actual)} · Plan ${fmt(plan)} · +${fmt(over)} über Plan`
        : `Ist ${fmt(actual)} · Plan ${fmt(plan)}`;
    group.append(svgEl('text', { x: width - pad.right, y: top + 13, 'text-anchor': 'end', class: over > 0 ? 'plan-actual-value plan-actual-over' : 'plan-actual-value' }, clipText(valueText, 56)));
    group.append(svgEl('rect', { x: pad.left, y: barY, width: plotW, height: barH, rx: 3, fill: '#edf2f0' }));
    if (!hasActual) {
      group.append(svgEl('rect', {
        x: pad.left, y: barY, width: Math.max(xOf(plan) - pad.left, 0).toFixed(2), height: barH, rx: 3,
        fill: 'none', stroke: color, 'stroke-width': 1.5, 'stroke-dasharray': '4 3', class: 'plan-actual-missing',
      }));
    } else {
      const within = Math.min(actual, plan);
      if (within > 0) group.append(svgEl('rect', { x: pad.left, y: barY, width: (xOf(within) - pad.left).toFixed(2), height: barH, rx: 3, fill: color, class: 'plan-actual-fill' }));
      if (over > 0) {
        group.append(svgEl('rect', {
          x: xOf(plan).toFixed(2), y: barY, width: Math.max(xOf(actual) - xOf(plan), 1.5).toFixed(2), height: barH,
          fill: DIST_OVER_COLOR, class: 'plan-actual-overshoot',
        }));
      }
    }
    group.append(svgEl('line', {
      x1: xOf(plan).toFixed(2), y1: barY - 4, x2: xOf(plan).toFixed(2), y2: barY + barH + 4,
      stroke: DIST_INK, 'stroke-width': 2.5, class: 'plan-actual-marker',
    }));
    svg.append(group);
  });
  svg.setAttribute('aria-label', `${title ?? 'Plan und Ist je Bereich'}: ${ariaRows.join('; ')}`);
  wrapper.append(svg);

  // Lesbare Legende: je Bereich der geplante Betrag und sein Anteil an der Planung.
  const plannedTotal = list.reduce((sum, row) => sum + posNum(row?.plannedCents), 0);
  const areaLegend = htmlEl('ul', undefined, 'chart-legend plan-actual-legend');
  list.forEach((row, index) => {
    const planned = posNum(row?.plannedCents);
    const li = htmlEl('li', undefined, 'legend-row plan-actual-legend-row');
    const swatch = htmlEl('span', undefined, 'legend-swatch');
    swatch.setAttribute('data-color-index', String(index % PALETTE.length));
    if (row?.kind) swatch.setAttribute('data-color-kind', String(row.kind));
    swatch.style.backgroundColor = resolveColor(colors, row, index);
    li.append(swatch, htmlEl('span', label(row?.name), 'legend-name'),
      htmlEl('span', `${fmt(planned)} (${percentText(planned, plannedTotal)})`, 'legend-val'));
    areaLegend.append(li);
  });
  wrapper.append(areaLegend);

  const legend = htmlEl('div', undefined, 'chart-inline-legend');
  legend.append(chartLegendItem('#176c5c', 'Ist (Füllung)'), chartLegendItem(DIST_INK, 'Plan (Strich)'),
    chartLegendItem(DIST_OVER_COLOR, 'Überzug (Überstand)'), chartLegendItem('#6d7f86', 'kein Ist-Beleg (gestrichelt)', true));
  wrapper.append(legend);
  return wrapper;
}

const COST_TYPE_LABELS = { fixed: 'Fix', variable: 'Variabel', one_off: 'Einmalig', none: 'Ohne Kostenart' };
const PRIORITY_COLUMNS = [['must', 'Muss'], ['should', 'Soll'], ['could', 'Kann'], ['unset', 'Ohne Priorität']];

const hexToRgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mixWhite = (hex, t) => hexToRgb(hex).map(c => Math.round(255 + (c - 255) * t));
const luminance = ([r, g, b]) => [r, g, b].reduce((sum, c, i) => {
  const s = c / 255;
  const lin = s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  return sum + lin * [0.2126, 0.7152, 0.0722][i];
}, 0);

/**
 * 3×4-Raster Kostenart × Priorität. Intensität (Flächenfarbe) UND Zahl (Betrag + Anzahl)
 * stehen in jeder Zelle; Farbe ist nie alleiniger Träger.
 * matrix = [{costType, cells:{must,should,could,unset}:{plannedCents,count}}]
 */
export function buildPriorityHeatmap(matrix, { title, formatValue, emptyText = 'Keine Zuordnungen vorhanden.' } = {}) {
  const fmt = fmtOf(formatValue);
  const wrapper = htmlEl('div', undefined, 'chart-card priority-heatmap-chart');
  if (title) wrapper.append(htmlEl('h3', title));
  const rows = Array.isArray(matrix) ? matrix : [];
  const cellOf = (row, key) => {
    const cell = row?.cells?.[key];
    return { cents: posNum(cell?.plannedCents), count: Math.max(0, Math.trunc(num(cell?.count))) };
  };
  const maxCents = Math.max(0, ...rows.flatMap(row => PRIORITY_COLUMNS.map(([key]) => cellOf(row, key).cents)));
  const anyData = rows.some(row => PRIORITY_COLUMNS.some(([key]) => { const c = cellOf(row, key); return c.cents > 0 || c.count > 0; }));
  if (!rows.length || !anyData) {
    wrapper.append(htmlEl('p', emptyText, 'muted'));
    return wrapper;
  }
  const width = 560;
  const headH = 28;
  const cellH = 56;
  const labelW = 110;
  const pad = 8;
  const cellW = (width - pad * 2 - labelW) / PRIORITY_COLUMNS.length;
  const height = pad + headH + rows.length * cellH + pad;
  const ariaCells = [];
  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, class: 'chart-svg heatmap-svg', role: 'img' });

  PRIORITY_COLUMNS.forEach(([, text], col) => {
    svg.append(svgEl('text', { x: (pad + labelW + col * cellW + cellW / 2).toFixed(1), y: pad + 18, 'text-anchor': 'middle', class: 'heatmap-head' }, clipText(text, 16)));
  });
  rows.forEach((row, r) => {
    const rowName = COST_TYPE_LABELS[row?.costType] ?? label(row?.costType);
    const y = pad + headH + r * cellH;
    svg.append(svgEl('text', { x: pad, y: y + cellH / 2 + 4, 'text-anchor': 'start', class: 'heatmap-row-label' }, clipText(rowName, 14)));
    PRIORITY_COLUMNS.forEach(([key, prioName], col) => {
      const { cents, count } = cellOf(row, key);
      const t = cents > 0 && maxCents > 0 ? 0.12 + 0.88 * (cents / maxCents) : 0;
      const rgb = t > 0 ? mixWhite('#176c5c', t) : [247, 250, 249];
      const text = `${rowName}, ${prioName}: ${fmt(cents)}, ${count} ${count === 1 ? 'Position' : 'Positionen'}`;
      ariaCells.push(text);
      const x = pad + labelW + col * cellW;
      const cell = svgEl('g', { class: 'heatmap-cell', role: 'img', 'aria-label': text });
      cell.append(svgEl('title', {}, text));
      cell.append(svgEl('rect', {
        x: (x + 1.5).toFixed(1), y: y + 1.5, width: (cellW - 3).toFixed(1), height: cellH - 3, rx: 6,
        fill: `rgb(${rgb.join(',')})`, stroke: cents > 0 ? '#176c5c' : DIST_GRID, 'stroke-width': 1,
        'data-intensity': t.toFixed(2),
      }));
      const ink = luminance(rgb) < 0.18 ? '#ffffff' : DIST_INK;
      const cx = (x + cellW / 2).toFixed(1);
      if (cents > 0 || count > 0) {
        cell.append(svgEl('text', { x: cx, y: y + cellH / 2 - 2, 'text-anchor': 'middle', class: 'heatmap-value', fill: ink }, clipText(fmt(cents), 14)));
        cell.append(svgEl('text', { x: cx, y: y + cellH / 2 + 14, 'text-anchor': 'middle', class: 'heatmap-count', fill: ink }, `${count} Pos.`));
      } else {
        cell.append(svgEl('text', { x: cx, y: y + cellH / 2 + 5, 'text-anchor': 'middle', class: 'heatmap-count', fill: '#526870' }, '–'));
      }
      svg.append(cell);
    });
  });
  svg.setAttribute('aria-label', `${title ?? 'Kostenart nach Priorität'}: ${ariaCells.join('; ')}`);
  wrapper.append(svg);
  wrapper.append(htmlEl('p', 'Je dunkler eine Zelle, desto höher der geplante Betrag. Betrag und Anzahl stehen in jeder Zelle.', 'muted'));
  return wrapper;
}

/**
 * Kleine Balkendiagramme je Bereich mit gemeinsamer Y-Achse (vergleichbare Höhen).
 * Plan = Umriss, Ist = Füllung, fehlender Ist-Beleg = nur gestrichelter Plan-Umriss.
 * grid = [{name, months:[{month, plannedCents, actualCents|null}]}]
 */
export function buildAreaSmallMultiples(grid, { title, formatValue, emptyText = 'Keine Monatswerte vorhanden.' } = {}) {
  const fmt = fmtOf(formatValue);
  const wrapper = htmlEl('div', undefined, 'chart-card small-multiples-chart');
  if (title) wrapper.append(htmlEl('h3', title));
  const areas = Array.isArray(grid) ? grid : [];
  const monthsOf = area => (Array.isArray(area?.months) ? area.months : []);
  const maxVal = Math.max(0, ...areas.flatMap(area => monthsOf(area).flatMap(m => [posNum(m?.plannedCents), posNum(m?.actualCents)])));
  if (!areas.length || maxVal === 0) {
    wrapper.append(htmlEl('p', emptyText, 'muted'));
    return wrapper;
  }
  const width = 220;
  const height = 110;
  const pad = { top: 16, right: 6, bottom: 22, left: 6 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const baselineY = pad.top + plotH;
  const yOf = cents => (posNum(cents) / maxVal) * plotH;

  const container = htmlEl('div', undefined, 'small-multiples-grid');
  areas.forEach((area, index) => {
    const name = label(area?.name);
    const months = monthsOf(area);
    const color = chartColor(index);
    const panel = htmlEl('div', undefined, 'small-multiple');
    const heading = htmlEl('h4', name);
    heading.setAttribute('title', name);
    panel.append(heading);

    const ariaMonths = months.map(m => {
      const hasActual = m?.actualCents !== null && m?.actualCents !== undefined && Number.isFinite(m.actualCents);
      return `${label(m?.month)}: Plan ${fmt(posNum(m?.plannedCents))}, ${hasActual ? `Ist ${fmt(posNum(m.actualCents))}` : 'kein Ist-Beleg'}`;
    });
    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`, class: 'chart-svg small-multiple-svg', role: 'img',
      'aria-label': `${name}: ${ariaMonths.length ? ariaMonths.join('; ') : 'keine Monatswerte'}`,
    });
    svg.append(svgEl('line', { x1: pad.left, y1: pad.top, x2: width - pad.right, y2: pad.top, stroke: DIST_GRID, 'stroke-width': 1, 'stroke-dasharray': '2 3' }));
    svg.append(svgEl('text', { x: pad.left, y: pad.top - 4, 'text-anchor': 'start', class: 'chart-axis-text' }, fmt(maxVal)));
    svg.append(svgEl('line', { x1: pad.left, y1: baselineY, x2: width - pad.right, y2: baselineY, stroke: DIST_GRID, 'stroke-width': 1 }));

    const slotW = months.length ? plotW / months.length : plotW;
    const barW = Math.max(3, Math.min(22, slotW - 4));
    months.forEach((m, i) => {
      const plan = posNum(m?.plannedCents);
      const hasActual = m?.actualCents !== null && m?.actualCents !== undefined && Number.isFinite(m.actualCents);
      const actual = hasActual ? posNum(m.actualCents) : 0;
      const x = pad.left + i * slotW + (slotW - barW) / 2;
      const text = `${name} ${label(m?.month)}: Plan ${fmt(plan)}, ${hasActual ? `Ist ${fmt(actual)}` : 'kein Ist-Beleg'}`;
      const g = svgEl('g', { class: 'small-multiple-month' });
      g.append(svgEl('title', {}, text));
      const planH = yOf(plan);
      g.append(svgEl('rect', {
        x: x.toFixed(2), y: (baselineY - planH).toFixed(2), width: barW.toFixed(2), height: Math.max(planH, plan > 0 ? 1.5 : 0).toFixed(2),
        fill: 'none', stroke: color, 'stroke-width': 1.5, class: hasActual ? 'small-multiple-plan' : 'small-multiple-plan small-multiple-missing',
        ...(hasActual ? {} : { 'stroke-dasharray': '3 2' }),
      }));
      if (hasActual && actual > 0) {
        const actH = yOf(actual);
        g.append(svgEl('rect', {
          x: x.toFixed(2), y: (baselineY - actH).toFixed(2), width: barW.toFixed(2), height: Math.max(actH, 1.5).toFixed(2),
          fill: actual > plan ? DIST_OVER_COLOR : color, 'fill-opacity': 0.85, class: 'small-multiple-actual',
        }));
      }
      svg.append(g);
      if (months.length <= 12 || i % Math.ceil(months.length / 6) === 0) {
        svg.append(svgEl('text', { x: (x + barW / 2).toFixed(2), y: height - 7, 'text-anchor': 'middle', class: 'chart-axis-text' }, monthLabel(m?.month)));
      }
    });
    panel.append(svg);
    container.append(panel);
  });
  wrapper.append(container);

  const legend = htmlEl('div', undefined, 'chart-inline-legend');
  legend.append(chartLegendItem('#176c5c', 'Ist (Füllung)'), chartLegendItem(DIST_INK, 'Plan (Umriss)'),
    chartLegendItem(DIST_OVER_COLOR, 'Ist über Plan'), chartLegendItem('#6d7f86', 'kein Ist-Beleg (gestrichelt)', true));
  wrapper.append(legend);
  wrapper.append(htmlEl('p', `Gemeinsame Skala für alle Bereiche: oberste Linie = ${fmt(maxVal)}.`, 'muted'));
  return wrapper;
}
