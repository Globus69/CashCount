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
