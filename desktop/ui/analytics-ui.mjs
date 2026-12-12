import { computePlanningAids, monthSeries, summarizeAnnotationBreakdowns, summarizeByPurpose, summarizeByStoreType, summarizeStatistics } from '../core/analytics.mjs';
import { isCalendarDay, isCalendarMonth } from '../core/model.mjs';
import { buildDailyBarChart, buildDonutChart, buildForecastLineChart, buildTrendBarChart } from './charts.mjs';

const euro = cents => {
  const value = BigInt(cents);
  const abs = value < 0n ? -value : value;
  const whole = new Intl.NumberFormat('de-DE').format(abs / 100n);
  return `${value < 0n ? '-' : ''}${whole},${String(abs % 100n).padStart(2, '0')} €`;
};

const labelMonth = month => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${month}-01T12:00:00Z`));

const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

const button = (label, action, pressed) => {
  const node = el('button', label);
  node.type = 'button';
  if (pressed !== undefined) node.setAttribute('aria-pressed', String(pressed));
  node.addEventListener('click', action);
  return node;
};

const shiftMonth = (month, delta) => {
  const year = Number(month.slice(0, 4));
  const m = Number(month.slice(5)) - 1 + delta;
  const total = year * 12 + m;
  if (total < 12) return null;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12) + 1;
  if (nextYear > 9999) return null;
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}`;
};

const formatShareBps = bps => `${(bps / 100).toFixed(1).replace('.', ',')} %`;

const countWord = (count, singular, plural) => `${count} ${count === 1 ? singular : plural}`;

const buildBreakdownTable = (headers, rows) => {
  const table = el('table');
  const thead = el('thead');
  const headRow = el('tr');
  for (const col of headers) headRow.append(el('th', col));
  thead.append(headRow);
  table.append(thead);
  const tbody = el('tbody');
  for (const row of rows) {
    const tr = el('tr');
    for (const cell of row) tr.append(el('td', cell));
    tbody.append(tr);
  }
  table.append(tbody);
  return table;
};

const metricCard = (label, value, hint) => {
  const card = el('article', undefined, 'card stat-card');
  card.append(el('p', label, 'stat-label'), el('p', value, 'stat-value'));
  if (hint) card.append(el('p', hint, 'muted'));
  return card;
};

/** Mounts graphical statistics, charts, and planning aids into `container`. */
export function mount(container, ctx) {
  let disposed = false;
  const today = ctx.today();
  if (!isCalendarDay(today)) throw new Error('today() muss einen gültigen lokalen Kalendertag liefern.');
  let selectedMonth = today.slice(0, 7);
  let horizonDays = 90;
  let error = '';

  const render = () => {
    if (disposed) return;
    const data = ctx.getData();
    const stats = summarizeStatistics(data, { month: selectedMonth, asOfDate: today, trendMonths: 6 });
    const breakdowns = summarizeAnnotationBreakdowns(data, { month: selectedMonth, asOfDate: today });
    const purposes = summarizeByPurpose(data, { month: selectedMonth, asOfDate: today });
    const storeTypes = summarizeByStoreType(data, { month: selectedMonth, asOfDate: today });
    const aids = computePlanningAids(data, { asOfDate: today, month: selectedMonth, horizonDays });

    const root = el('section', undefined, 'analytics-screen stack');
    root.append(
      el('h2', 'Auswertungen und Planungshilfen', 'screen-title'),
      el('p', `Grafische Kassenbuch-Statistik und unverbindliche Planungshilfen zum Stichtag ${today}. Transfers werden getrennt ausgewiesen und zählen nicht als Ausgabe.`),
    );
    if (error) {
      const msg = el('p', error, 'error');
      msg.setAttribute('role', 'alert');
      root.append(msg);
    }

    const nav = el('nav', undefined, 'panel row');
    nav.setAttribute('aria-label', 'Auswertungsmonat wählen');
    const prev = shiftMonth(selectedMonth, -1);
    const next = shiftMonth(selectedMonth, 1);
    const backBtn = button('← Vormonat', () => { if (prev) { selectedMonth = prev; error = ''; render(); } });
    backBtn.disabled = !prev;
    const forwardBtn = button('Folgemonat →', () => { if (next) { selectedMonth = next; error = ''; render(); } });
    forwardBtn.disabled = !next;
    const monthPicker = el('input');
    monthPicker.type = 'month';
    monthPicker.value = selectedMonth;
    monthPicker.setAttribute('aria-label', 'Auswertungsmonat direkt wählen');
    monthPicker.addEventListener('change', () => {
      if (isCalendarMonth(monthPicker.value)) { selectedMonth = monthPicker.value; error = ''; }
      else error = 'Bitte einen gültigen Kalendermonat wählen.';
      render();
    });
    nav.append(backBtn, el('strong', labelMonth(selectedMonth)), monthPicker, forwardBtn);
    root.append(nav);

    const kpis = el('div', undefined, 'cards');
    kpis.append(
      metricCard('Einnahmen', euro(stats.incomeCents), `${stats.transactionCount} Buchungen im Monat`),
      metricCard('Ausgaben (brutto)', euro(stats.grossExpenseCents),
        stats.budgetLimitCents === null ? 'Kein Monatslimit gesetzt' : `Monatslimit ${euro(stats.budgetLimitCents)}`),
      metricCard('Nettoausgaben (nach Erstattung)', euro(stats.netExpenseCents),
        stats.linkedRefundCents > 0 ? `Verknüpfte Erstattungen: ${euro(stats.linkedRefundCents)}` : 'Keine verknüpften Erstattungen'),
      metricCard('Monatsbilanz', euro(stats.netCashflowCents),
        stats.transferCount > 0 ? `Transfers (neutral): ${euro(stats.transferVolumeCents)}` : 'Keine Umbuchungen im Monat'),
      metricCard(`Kontostand gesamt (${today})`, euro(stats.accountBalances.totalCents),
        `${stats.accountBalances.accounts.length} Konten berücksichtigt`),
    );
    root.append(kpis);

    const chartGrid = el('div', undefined, 'grid charts-grid');
    chartGrid.append(
      buildDonutChart(stats.topGroups, {
        title: `Ausgaben nach Bereich · ${labelMonth(selectedMonth)}`,
        totalLabel: 'Brutto',
        formatValue: euro,
      }),
      buildTrendBarChart(stats.trend, {
        title: `6-Monats-Trend (${monthSeries(selectedMonth, 6)[0]} bis ${selectedMonth})`,
        formatValue: euro,
      }),
    );
    root.append(chartGrid);
    root.append(buildDailyBarChart(stats.dailyExpenses, {
      title: `Tagesausgaben · ${labelMonth(selectedMonth)}`,
      formatValue: euro,
    }));

    const catPanel = el('section', undefined, 'panel');
    catPanel.append(el('h2', 'Ausgaben nach Detailkategorie'));
    if (!stats.categories.length) {
      catPanel.append(el('p', 'Keine Ausgaben oder Kategorielimits in diesem Monat.', 'muted'));
    } else {
      const table = el('table');
      const thead = el('thead');
      const headRow = el('tr');
      for (const col of ['Kategorie', 'Ist (brutto)', 'Anteil', 'Limit', 'Ausschöpfung']) headRow.append(el('th', col));
      thead.append(headRow);
      table.append(thead);
      const tbody = el('tbody');
      for (const row of stats.categories) {
        const tr = el('tr');
        const pct = `${(row.shareBasisPoints / 10).toFixed(1).replace('.', ',')} %`;
        tr.append(
          el('td', row.name),
          el('td', euro(row.amountCents)),
          el('td', pct),
          el('td', row.budgetLimitCents === null ? 'Kein Limit' : euro(row.budgetLimitCents)),
          el('td', row.utilizationPercent === null ? '–' : `${row.utilizationPercent} %`),
        );
        tbody.append(tr);
      }
      table.append(tbody);
      catPanel.append(table);
    }
    root.append(catPanel);

    const annPanel = el('section', undefined, 'panel stack');
    annPanel.append(el('h2', 'Ausgaben nach Geschäft, Ort & Art'));
    if (breakdowns.totalExpenseCount === 0) {
      annPanel.append(el('p', 'Keine Ausgaben in diesem Monat vorhanden.', 'muted'));
    } else if (breakdowns.classifiedCount === 0) {
      annPanel.append(el(
        'p',
        `Noch keine Zuordnungen für ${countWord(breakdowns.totalExpenseCount, 'Ausgabe', 'Ausgaben')} (${euro(breakdowns.totalExpenseCents)}) in ${labelMonth(selectedMonth)} vorhanden. Unklassifiziert: ${countWord(breakdowns.unclassifiedCount, 'Buchung', 'Buchungen')} (${euro(breakdowns.unclassifiedCents)}, 100,0 %).`,
        'muted',
      ));
    } else if (breakdowns.unclassifiedCount > 0) {
      const unclassifiedBps = breakdowns.totalExpenseCents > 0
        ? Math.round((breakdowns.unclassifiedCents / breakdowns.totalExpenseCents) * 10000)
        : 0;
      annPanel.append(el(
        'p',
        `Zugeordnet: ${breakdowns.classifiedCount} von ${countWord(breakdowns.totalExpenseCount, 'Ausgabe', 'Ausgaben')} · Unklassifiziert: ${countWord(breakdowns.unclassifiedCount, 'Buchung', 'Buchungen')} (${euro(breakdowns.unclassifiedCents)}, ${formatShareBps(unclassifiedBps)}).`,
        'muted',
      ));
    } else {
      annPanel.append(el(
        'p',
        `Alle ${countWord(breakdowns.totalExpenseCount, 'Ausgabe', 'Ausgaben')} (${euro(breakdowns.totalExpenseCents)}) in ${labelMonth(selectedMonth)} sind zugeordnet (0 unklassifiziert).`,
        'success',
      ));
    }

    const typeScopeGrid = el('div', undefined, 'grid');
    const costTypeCard = el('article', undefined, 'card stack');
    costTypeCard.append(
      el('h3', 'Verteilung nach Kostenart'),
      buildBreakdownTable(
        ['Kostenart', 'Buchungen', 'Betrag', 'Anteil'],
        breakdowns.byCostType.map(row => [row.label, String(row.count), euro(row.amountCents), formatShareBps(row.shareBps)]),
      ),
    );
    const scopeCard = el('article', undefined, 'card stack');
    scopeCard.append(
      el('h3', 'Verteilung nach Bereich'),
      buildBreakdownTable(
        ['Bereich', 'Buchungen', 'Betrag', 'Anteil'],
        breakdowns.byScope.map(row => [row.label, String(row.count), euro(row.amountCents), formatShareBps(row.shareBps)]),
      ),
    );
    typeScopeGrid.append(costTypeCard, scopeCard);
    annPanel.append(typeScopeGrid);

    const topGrid = el('div', undefined, 'grid');
    const merchantCard = el('article', undefined, 'card stack');
    merchantCard.append(el('h3', 'Top-Geschäfte'));
    if (!breakdowns.topMerchants.length) {
      merchantCard.append(el('p', 'Noch keine Geschäfte zugeordnet.', 'muted'));
    } else {
      merchantCard.append(buildBreakdownTable(
        ['Geschäft', 'Buchungen', 'Betrag', 'Anteil'],
        breakdowns.topMerchants.map(row => [row.label, String(row.count), euro(row.amountCents), formatShareBps(row.shareBps)]),
      ));
    }
    const locationCard = el('article', undefined, 'card stack');
    locationCard.append(el('h3', 'Top-Orte'));
    if (!breakdowns.topLocations.length) {
      locationCard.append(el('p', 'Noch keine Orte zugeordnet.', 'muted'));
    } else {
      locationCard.append(buildBreakdownTable(
        ['Ort', 'Buchungen', 'Betrag', 'Anteil'],
        breakdowns.topLocations.map(row => [row.label, String(row.count), euro(row.amountCents), formatShareBps(row.shareBps)]),
      ));
    }
    topGrid.append(merchantCard, locationCard);
    annPanel.append(topGrid);

    if (breakdowns.topTags.length > 0) {
      const tagCard = el('article', undefined, 'card stack');
      tagCard.append(
        el('h3', 'Top-Tags'),
        el('p', 'Mehrfach-Tags pro Buchung werden jeweils voll gezählt.', 'muted'),
      );
      const tagRow = el('div', undefined, 'badge-row');
      for (const tag of breakdowns.topTags) {
        tagRow.append(el('span', `${tag.label}: ${euro(tag.amountCents)} (${tag.count}×)`, 'badge badge-tag'));
      }
      tagCard.append(tagRow);
      annPanel.append(tagCard);
    }

    root.append(annPanel);

    const purposePanel = el('section', undefined, 'panel stack');
    purposePanel.append(el('h2', 'Nach Zweck'));
    if (!purposes.length) {
      purposePanel.append(el('p', `Keine Ausgaben in ${labelMonth(selectedMonth)}.`, 'muted'));
    } else {
      purposePanel.append(buildBreakdownTable(
        ['Zweck', 'Buchungen', 'Betrag'],
        purposes.map(row => [row.name, String(row.count), euro(row.totalCents)]),
      ));
    }
    root.append(purposePanel);

    const storeTypePanel = el('section', undefined, 'panel stack');
    storeTypePanel.append(el('h2', 'Nach Geschäftsart'));
    if (!storeTypes.length) {
      storeTypePanel.append(el('p', `Keine Ausgaben in ${labelMonth(selectedMonth)}.`, 'muted'));
    } else {
      storeTypePanel.append(buildBreakdownTable(
        ['Geschäftsart', 'Buchungen', 'Betrag'],
        storeTypes.map(row => [row.name, String(row.count), euro(row.totalCents)]),
      ));
    }
    root.append(storeTypePanel);

    const accountsPanel = el('section', undefined, 'panel');
    accountsPanel.append(el('h2', `Kontostände zum ${today}`));
    if (!stats.accountBalances.accounts.length) {
      accountsPanel.append(el('p', 'Keine Konten vorhanden.', 'muted'));
    } else {
      const list = el('ul');
      for (const acc of stats.accountBalances.accounts) {
        list.append(el('li', `${acc.name}${acc.archived ? ' (archiviert)' : ''}: ${euro(acc.balanceCents)}`));
      }
      accountsPanel.append(list);
    }
    root.append(accountsPanel);

    const aidsPanel = el('section', undefined, 'panel stack');
    aidsPanel.append(
      el('h2', 'Planungshilfen und Liquiditäts-Check'),
      el('p', 'Orientierungswerte aus deinen bisherigen Buchungen, aktiven Regeln, Zielen und offenen Fälligkeiten. Änderungen erfolgen immer nur nach deiner eigenen Bestätigung im jeweiligen Bereich.'),
    );

    const aidsList = el('dl');
    const addAid = (dt, dd) => aidsList.append(el('dt', dt), el('dd', dd));
    const histCount = aids.monthlyAverages.activeMonths.length;
    addAid(
      `Durchschnittliche Monatsausgaben (${histCount ? `letzte ${histCount} aktive Monate` : 'keine Historie'})`,
      euro(aids.monthlyAverages.averageExpenseCents),
    );
    addAid('Durchschnittliche Monatseinnahmen', euro(aids.monthlyAverages.averageIncomeCents));
    addAid('Durchschnittlicher monatlicher Überschuss', euro(aids.monthlyAverages.averageSavingsCents));
    addAid('Wiederkehrende Regeln (Monatsschätzung netto)',
      `Ausgaben ${euro(aids.recurringCommitments.monthlyRecurringExpenseCents)} · Einnahmen ${euro(aids.recurringCommitments.monthlyRecurringIncomeCents)}`);
    addAid('Monatliche Ziel-Rücklagen (Plan)', euro(aids.goalBurden.monthlyFrameworkBurdenCents));
    aidsPanel.append(aidsList);

    if (aids.monthlyAverages.categorySuggestions.length) {
      aidsPanel.append(el('h3', 'Kategorie-Richtwerte (Ø pro aktivem Monat)'));
      const sugList = el('ul');
      for (const sug of aids.monthlyAverages.categorySuggestions.slice(0, 8)) {
        const currentText = sug.currentLimitCents === null ? 'kein Limit' : `aktuelles Limit ${euro(sug.currentLimitCents)}`;
        sugList.append(el('li', `${sug.name}: ${euro(sug.averageExpenseCents)} (${currentText})`));
      }
      aidsPanel.append(sugList);
    }

    const horizonBar = el('div', undefined, 'row');
    horizonBar.append(el('span', 'Prognosehorizont: '));
    for (const days of [30, 90]) {
      horizonBar.append(button(`${days} Tage`, () => { horizonDays = days; render(); }, horizonDays === days));
    }
    aidsPanel.append(horizonBar);

    aidsPanel.append(buildForecastLineChart(aids.liquidityCheck.dailySeries, {
      title: `Liquiditätsverlauf (${horizonDays} Tage bis ${aids.liquidityCheck.through})`,
      formatValue: euro,
    }));

    if (aids.liquidityCheck.deficitAccounts.length) {
      const warn = el('p',
        `Planungshinweis: Mindestens ein Konto sinkt laut Prognose unter 0,00 € (${aids.liquidityCheck.deficitAccounts.map(a => `${a.name}: ${euro(a.lowest.balanceCents)} am ${a.lowest.date}`).join('; ')}).`,
        'error');
      warn.setAttribute('role', 'alert');
      aidsPanel.append(warn);
    } else if (stats.accountBalances.accounts.length) {
      aidsPanel.append(el('p', `Puffer-Check: Alle Konten bleiben im ${horizonDays}-Tage-Horizont bei mindestens 0,00 €. Tiefststand gesamt: ${euro(aids.liquidityCheck.lowestTotal.balanceCents)} am ${aids.liquidityCheck.lowestTotal.date}.`, 'success'));
    }

    root.append(aidsPanel);
    container.replaceChildren(root);
  };

  const unsubscribe = ctx.subscribe(() => render());
  render();
  return () => { disposed = true; unsubscribe?.(); container.replaceChildren(); };
}
