// Verteilungsbildschirm der CashCount-Mac-App: reiner Plan, nie eine Buchung.
// Grundregeln dieses Screens:
//   * Er schreibt nie Daten. Jede Aenderung laeuft ueber einen Helfer aus core/distribution-edit.mjs
//     (oder core/distribution-year.mjs), der eine neue, normalisierte Wurzel liefert; danach wird
//     ctx.updateData(neueWurzel) aufgerufen. budget.areas und budget.allocations bleiben unberuehrt.
//   * Rechnen nur lesend ueber computeDistribution/computePriorityMatrix/computeMonthGrid/
//     suggestAllocations sowie computeYearPlan/computeAnnualItems/planYearFromMonth.
//   * Geld ausschliesslich als sicherer Cent-Integer. Anzeige ueber euroText, Eingabe ueber
//     parseEuroCents; negative Betraege werden abgelehnt.
//   * DOM nur ueber createElement/textContent/setAttribute: kein innerHTML, keine Inline-Handler,
//     kein erzeugtes style-Element (style-src 'self' blockt das).
//   * Genau eine h1 hat die Shell (index.html). Dieser Screen beginnt mit h2, danach h3.
import {
  computeDistribution, computePriorityMatrix, suggestAllocations,
  AREA_KIND_VALUES, AREA_KIND_LABELS, PRIORITY_LABELS, PRIORITY_COLUMNS, COST_TYPE_LABELS,
} from '../core/distribution.mjs';
import {
  setAvailableAmount, addArea, updateArea, removeArea, createStandardAreas,
  addAllocation, updateAllocation, removeAllocation, applySuggestion, copyFromPreviousMonth,
} from '../core/distribution-edit.mjs';
import { computeYearPlan, computeAnnualItems, planYearFromMonth } from '../core/distribution-year.mjs';
import { euroText, parseEuroCents } from '../core/entries.mjs';
import { buildDistributionBar, buildPlanActualBullets, chartColorForKind } from './charts.mjs';
import { render as renderMonthMatrix } from './distribution-months.mjs';

const TABS = [
  ['verteilung', 'Verteilung'],
  ['monate', 'Monats-Matrix'],
  ['prioritaet', 'Prioritäts-Matrix'],
  ['jahr', 'Jahr'],
];

// Die vier moeglichen Bezuege eines Postens (genau einer je Posten).
const REF_KEYS = [
  ['categoryId', 'Kategorie', 'categories'],
  ['bucketId', 'Umschlag', 'buckets'],
  ['goalId', 'Ziel', 'goals'],
  ['recurringId', 'Wiederkehrende Buchung', 'recurring'],
];

const SOURCE_LABELS = {
  recurring: 'Wiederkehrende Buchung',
  goal: 'Ziel (monatliche Planrate)',
  envelope: 'Umschlag-Zuweisung dieses Monats',
  history: 'Durchschnitt der letzten 3 Monate',
};

// CSS-Klassen des Bereichsstreifens (Vertragsgrundlage fuer die Parallel-Arbeit an distribution.css).
const KIND_CLASS = {
  reserve: 'res', fixed: 'fix', recurring: 'rec', variable: 'var', envelope: 'env', oneoff: 'one',
};

// Anzeigehinweis: Kostenart, die der Bereich einem Posten ohne eigene Angabe gibt.
// (Der Kern leitet dasselbe ab; hier steht es nur als Text im Auswahlfeld.)
const COST_TYPE_BY_AREA_KIND = {
  reserve: 'fixed', recurring: 'fixed', fixed: 'fixed', variable: 'variable', envelope: 'variable', oneoff: 'one_off',
};

const MONTH_NAMES = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

let instanceCounter = 0;

// ---------------------------------------------------------------- DOM-Helfer

function node(tag, attrs, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'checked') element.checked = Boolean(value);
    else if (key === 'selected') element.selected = Boolean(value);
    else if (key === 'value') element.value = String(value);
    else element.setAttribute(key, value === true ? 'true' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    element.append(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return element;
}

const hidden = (text) => node('span', { 'aria-hidden': 'true' }, text);
const screenOnly = (text) => node('span', { class: 'vh' }, text);

const monthLong = (value) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(value + '-01T12:00:00Z'));
const monthShort = (value) => MONTH_NAMES[Number(value.slice(5, 7)) - 1] + ' ' + value.slice(2, 4);
const amountText = (cents) => Math.trunc(cents / 100) + ',' + String(Math.abs(cents) % 100).padStart(2, '0');
const percentText = (part, base) => (base > 0 ? ((part / base) * 100).toFixed(1).replace('.', ',') + ' %' : '–');

function shiftMonth(value, delta) {
  const index = Number(value.slice(0, 4)) * 12 + (Number(value.slice(5, 7)) - 1) + delta;
  if (index < 12 || index >= 10000 * 12) return null;
  return String(Math.floor(index / 12)).padStart(4, '0') + '-' + String((index % 12) + 1).padStart(2, '0');
}

const isMonth = (value) => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

// ---------------------------------------------------------------- Screen

export function mount(container, ctx) {
  const uid = 'vm' + (++instanceCounter);
  let disposed = false;
  let month = String(ctx.today() || '').slice(0, 7);
  if (!isMonth(month)) month = '1970-01';
  let tab = 'verteilung';
  let year = Number(month.slice(0, 4));
  let busy = false;
  let status = null;          // { message, kind } - Rueckmeldung (role=status)
  let failure = null;         // { message } - Fehler (role=alert)
  let limitEdit = false;
  let limitDraft = '';
  let limitError = '';
  let editor = null;          // Posten-Formular: { mode, areaId, id, values, errors, confirm }
  let areaForm = null;        // Bereich-Formular: { name, kind, error }
  let suggestOpen = false;
  let suggestPicks = null;    // [{ checked, areaId }] parallel zu den Vorschlaegen
  let prioCell = null;        // { costType, priority }
  let collapsed = new Set();
  let helpOpen = new Set();
  let yearMode = 'copy';
  let yearIncludeOneOff = false;
  let focusId = null;
  const byId = new Map();
  const monthsHost = node('div', { class: 'vm-months-host' });

  // ------------------------------------------------------------ Hilfen

  const btn = (text, options) => {
    const opts = options || {};
    const element = node('button', {
      type: opts.type || 'button',
      class: opts.class,
      id: opts.id,
      disabled: busy ? 'true' : null,
      'aria-disabled': opts.ariaDisabled ? 'true' : null,
    }, text);
    if (opts.onClick) element.addEventListener('click', opts.onClick);
    return element;
  };

  const indexIds = (element, map) => {
    if (element.id) map.set(element.id, element);
    const children = element.children || [];
    for (const child of children) indexIds(child, map);
  };

  const restoreFocus = () => {
    const target = focusId ? byId.get(focusId) : null;
    focusId = null;
    if (target && typeof target.focus === 'function') target.focus();
  };

  const data = () => ctx.getData();

  const areaById = (distribution, areaId) => distribution.areas.find((row) => row.areaId === areaId) || null;

  const rawAllocations = (root) => (root.budget && Array.isArray(root.budget.allocations) ? root.budget.allocations : []);

  const rawAllocation = (root, id) => rawAllocations(root).find((row) => row.id === id) || null;

  const nameOfReference = (root, key, id) => {
    if (key === 'categoryId') {
      const found = (root.ledger.categories || []).find((row) => row.id === id);
      return found ? found.name : 'Unbekannte Kategorie';
    }
    if (key === 'bucketId') {
      const found = (root.envelopes.buckets || []).find((row) => row.id === id);
      return found ? found.name : 'Unbekannter Umschlag';
    }
    if (key === 'goalId') {
      const found = (root.goals || []).find((row) => row.id === id);
      return found ? found.name : 'Unbekanntes Ziel';
    }
    const found = (root.ledger.recurring || []).find((row) => row.id === id);
    if (!found) return 'Unbekannte wiederkehrende Buchung';
    return found.name || found.label || found.note || 'Wiederkehrende Buchung';
  };

  const referenceOf = (root, allocationId) => {
    const raw = rawAllocation(root, allocationId);
    if (!raw) return null;
    for (const entry of REF_KEYS) {
      const key = entry[0];
      if (typeof raw[key] === 'string' && raw[key]) return { key: key, label: entry[1], id: raw[key] };
    }
    return null;
  };

  const referenceText = (root, allocationId) => {
    const reference = referenceOf(root, allocationId);
    if (!reference) return 'keine';
    return 'Verknüpft mit ' + reference.label + ': ' + nameOfReference(root, reference.key, reference.id);
  };

  // ------------------------------------------------------------ Aktionen

  const applyResult = async (result, successMessage) => {
    if (!result || result.ok !== true) {
      const message = result && result.error ? result.error : 'Die Aenderung konnte nicht gespeichert werden. Die Daten sind unverändert.';
      failure = { message: message };
      status = null;
      ctx.notify(message, 'error');
      render();
      return false;
    }
    busy = true;
    render();
    try {
      await ctx.updateData(result.data);
      status = { message: successMessage, kind: 'success' };
      failure = null;
      ctx.notify(successMessage, 'success');
      return true;
    } catch (cause) {
      const stale = cause && cause.code === 'STALE_SNAPSHOT';
      const message = stale
        ? 'Die Daten haben sich geändert. Ihre Eingabe bleibt erhalten. Bitte laden Sie den Bereich neu.'
        : (cause instanceof Error ? cause.message : String(cause));
      failure = { message: message };
      ctx.notify(message, 'error');
      return false;
    } finally {
      busy = false;
      render();
    }
  };

  const setMonth = (value) => {
    if (!isMonth(value)) return;
    month = value;
    year = Number(value.slice(0, 4));
    editor = null;
    areaForm = null;
    limitEdit = false;
    prioCell = null;
    suggestOpen = false;
    status = { message: monthLong(value) + ' geöffnet.', kind: 'info' };
    render();
  };

  const selectTab = (key) => {
    tab = key;
    focusId = uid + '-tab-' + key;
    render();
  };

  // ------------------------------------------------------------ Rendern

  function render() {
    if (disposed) return;
    const root = data();
    let distribution = null;
    let computeError = '';
    try {
      distribution = computeDistribution(root, month);
    } catch (cause) {
      computeError = cause instanceof Error ? cause.message : String(cause);
    }
    byId.clear();
    const screen = node('section', { class: 'vm-screen' });
    screen.append(node('p', { class: 'muted' },
      'Verteilen Sie den Betrag, der in einem Monat zur Verfügung steht, auf Bereiche und Posten. Das ist ein Plan: Es wird nichts gebucht und kein Kontostand verändert.'));
    if (busy) screen.append(node('p', { class: 'vm-live', role: 'status' }, 'Wird gespeichert …'));
    if (status) screen.append(node('p', { class: 'vm-live', role: 'status' }, status.message));
    if (failure) screen.append(node('div', { class: 'notice', 'data-kind': 'error', role: 'alert' }, failure.message));
    if (computeError) {
      screen.append(node('h2', {}, 'Verteilung'));
      screen.append(node('div', { class: 'notice', 'data-kind': 'error', role: 'alert' },
        'Die Verteilung konnte nicht berechnet werden. Die Daten sind unverändert. ' + computeError));
      container.replaceChildren(screen);
      indexIds(screen, byId);
      restoreFocus();
      return;
    }
    screen.append(monthNav());
    screen.append(kpis(distribution));
    screen.append(tabBar());
    screen.append(panels(distribution, root));
    container.replaceChildren(screen);
    indexIds(screen, byId);
    if (tab === 'monate') {
      renderMonthMatrix(monthsHost, {
        data: root,
        month: month,
        today: ctx.today(),
        actions: {
          selectMonth: (value) => setMonth(value),
          addAllocation: (areaId, value) => {
            setMonth(value);
            openNewEditor(areaId);
          },
        },
      });
    }
    restoreFocus();
  }

  function monthNav() {
    const previous = shiftMonth(month, -1);
    const next = shiftMonth(month, 1);
    const nav = node('div', { class: 'vm-monthnav', role: 'group', 'aria-label': 'Monat wählen' });
    const back = btn('Vormonat', {
      id: uid + '-btn-prev',
      onClick: () => setMonth(previous),
    });
    back.prepend(hidden('← '));
    if (!previous) back.setAttribute('disabled', 'true');
    const forward = btn('Folgemonat', {
      id: uid + '-btn-next',
      onClick: () => setMonth(next),
    });
    forward.append(hidden(' →'));
    if (!next) forward.setAttribute('disabled', 'true');
    nav.append(back, node('strong', { id: uid + '-month-label' }, monthLong(month)), forward);
    return nav;
  }

  function kpis(distribution) {
    const available = distribution.availableCents;
    const metrics = distribution.metrics;
    const list = node('dl', { class: 'vm-kpis', 'aria-label': 'Kennzahlen ' + monthLong(month) });

    const first = node('div', { class: 'vm-kpi', 'data-state': available === null ? 'none' : null });
    first.append(node('dt', {}, 'Zur Verfügung'));
    const firstBody = node('dd', {});
    if (limitEdit) {
      firstBody.append(limitForm(distribution));
    } else {
      firstBody.append(node('span', { class: 'vm-kpi-value' }, available === null ? 'Nicht festgelegt' : euroText(available)));
      firstBody.append(node('div', { class: 'vm-kpi-note' }, available === null
        ? 'Ohne diesen Betrag lässt sich nichts verteilen.'
        : 'Betrag, den Sie in diesem Monat verteilen.'));
      firstBody.append(btn(available === null ? 'Betrag festlegen' : 'Betrag ändern', {
        class: 'small',
        id: uid + '-btn-limit',
        onClick: () => {
          limitEdit = true;
          limitError = '';
          limitDraft = available === null ? '' : amountText(available);
          focusId = uid + '-limit-input';
          render();
        },
      }));
    }
    first.append(firstBody);
    list.append(first);

    const second = node('div', { class: 'vm-kpi' });
    second.append(node('dt', {}, 'Verplant'));
    second.append(node('dd', {},
      node('span', { class: 'vm-kpi-value' }, euroText(distribution.allocatedCents)),
      node('div', { class: 'vm-kpi-note' }, available === null
        ? 'Summe aller Posten'
        : percentText(distribution.allocatedCents, available) + ' von zur Verfügung')));
    list.append(second);

    const third = node('div', { class: 'vm-kpi', 'data-state': restState(distribution) });
    third.append(node('dt', {}, restLabel(distribution)));
    const thirdValue = distribution.unallocatedCents === null
      ? '–'
      : distribution.unallocatedCents < 0
        ? euroText(-distribution.unallocatedCents)
        : euroText(distribution.unallocatedCents);
    third.append(node('dd', {},
      node('span', { class: 'vm-kpi-value' }, thirdValue),
      node('div', { class: 'vm-kpi-note' }, restNote(distribution))));
    list.append(third);

    const fourth = node('div', { class: 'vm-kpi', 'data-state': mustState(metrics, available) });
    fourth.append(node('dt', {}, mustLabel(metrics, available)));
    fourth.append(node('dd', {},
      node('span', { class: 'vm-kpi-value' }, euroText(metrics.mustCents)),
      node('div', { class: 'vm-kpi-note' }, mustNote(metrics, available))));
    list.append(fourth);

    return list;
  }

  const restState = (distribution) => {
    if (distribution.unallocatedCents === null) return 'none';
    if (distribution.unallocatedCents < 0) return 'over';
    if (distribution.unallocatedCents === 0) return 'ok';
    return 'free';
  };

  // Reine Textbeschriftung: das dekorative Statuszeichen kommt per CSS (data-state).
  // Ein Kindelement im <dt> liesse WebKit keinen Namen mehr fuer die Kennzahl berechnen.
  const restLabel = (distribution) => {
    if (distribution.unallocatedCents === null) return 'Noch nicht verplant';
    if (distribution.unallocatedCents < 0) return 'Überplant um';
    if (distribution.unallocatedCents === 0) return 'Vollständig verteilt';
    return 'Noch nicht verplant';
  };

  const restNote = (distribution) => {
    if (distribution.unallocatedCents === null) return 'Erst „Zur Verfügung“ festlegen.';
    if (distribution.unallocatedCents < 0) return 'Posten übersteigen den verfügbaren Betrag. Speichern ist so nicht möglich.';
    if (distribution.unallocatedCents === 0) return 'Es bleibt nichts unverplant.';
    return percentText(distribution.unallocatedShareBp / 100, 100) + ' von zur Verfügung';
  };

  const mustState = (metrics, available) => {
    if (available === null || metrics.mustCents === 0) return 'none';
    return metrics.mustCovered ? 'ok' : 'over';
  };

  const mustLabel = (metrics, available) => {
    if (metrics.mustCents === 0) return 'Muss-Posten';
    if (available === null) return 'Muss-Posten';
    return metrics.mustCovered ? 'Muss-Posten gedeckt' : 'Muss-Posten nicht gedeckt';
  };

  const mustNote = (metrics, available) => {
    if (metrics.mustCents === 0) return 'Noch keine Muss-Posten eingeplant.';
    if (available === null) return 'Deckung ohne Betrag zur Verfügung nicht prüfbar.';
    return 'Nach Muss und Rücklagen bleiben ' + euroText(metrics.freeAfterMustAndReserveCents) + '.';
  };

  function tabBar() {
    const list = node('div', { class: 'vm-tabs', role: 'tablist', 'aria-label': 'Ansicht' });
    for (const entry of TABS) {
      const key = entry[0];
      const selected = tab === key;
      const tabButton = node('button', {
        type: 'button',
        role: 'tab',
        class: 'vm-tab',
        id: uid + '-tab-' + key,
        'aria-selected': selected ? 'true' : 'false',
        'aria-controls': uid + '-panel-' + key,
        tabindex: selected ? '0' : '-1',
      }, entry[1]);
      tabButton.addEventListener('click', () => selectTab(key));
      list.append(tabButton);
    }
    list.addEventListener('keydown', (event) => {
      const index = TABS.findIndex((entry) => entry[0] === tab);
      let target = null;
      if (event.key === 'ArrowRight') target = (index + 1) % TABS.length;
      else if (event.key === 'ArrowLeft') target = (index + TABS.length - 1) % TABS.length;
      else if (event.key === 'Home') target = 0;
      else if (event.key === 'End') target = TABS.length - 1;
      if (target === null) return;
      event.preventDefault();
      selectTab(TABS[target][0]);
    });
    return list;
  }

  function panels(distribution, root) {
    const wrap = node('div', {});
    for (const entry of TABS) {
      const key = entry[0];
      const panel = node('div', {
        role: 'tabpanel',
        id: uid + '-panel-' + key,
        class: 'vm-panel',
        'aria-labelledby': uid + '-tab-' + key,
        hidden: key === tab ? null : 'true',
      });
      if (key === tab) {
        if (key === 'verteilung') panel.append(...tabVerteilung(distribution, root));
        else if (key === 'monate') panel.append(monthsHost);
        else if (key === 'prioritaet') panel.append(...tabPriority(distribution, root));
        else panel.append(...tabYear(distribution, root));
      }
      wrap.append(panel);
    }
    return wrap;
  }

  // ------------------------------------------------------------ Reiter 1: Verteilung

  function tabVerteilung(distribution, root) {
    const out = [];
    out.push(overview(distribution));
    if (distribution.warnings.length) out.push(warningsBox(distribution.warnings));
    out.push(toolbar(distribution, root));
    if (areaForm) out.push(areaFormSection(distribution, root));
    if (suggestOpen) out.push(suggestionsSection(distribution, root));
    if (!distribution.areas.length) {
      out.push(noAreasSection());
      return out;
    }
    for (const row of distribution.areas) out.push(areaSection(distribution, root, row));
    return out;
  }

  function overview(distribution) {
    const card = node('section', { class: 'card stack', 'aria-labelledby': uid + '-h-overview' });
    card.append(node('h2', { id: uid + '-h-overview' }, 'Wofür ist das Geld eingeplant?'));
    const available = distribution.availableCents;
    if (distribution.allocatedCents === 0 && !(available > 0)) {
      card.append(node('p', { class: 'muted' },
        'Noch nichts verteilt. Sobald Sie Posten anlegen, zeigt dieser Balken, wie sich der Betrag aufteilt.'));
      return card;
    }
    card.append(buildDistributionBar(distribution.areas, {
      availableCents: available === null ? 0 : available,
      unallocatedCents: distribution.unallocatedCents,
      title: 'Nach Bereichen',
      formatValue: euroText,
      colors: (area) => chartColorForKind(area.kind),
    }));
    card.append(buildPlanActualBullets(distribution.areas.map((row) => ({
      name: row.name, kind: row.kind, plannedCents: row.plannedCents, actualCents: row.actualCents,
    })), {
      title: 'Plan und Ist je Bereich',
      formatValue: euroText,
      colors: (row) => chartColorForKind(row.kind),
    }));
    return card;
  }

  function warningsBox(list) {
    const box = node('div', { class: 'notice', 'data-kind': 'warn', role: 'status' });
    box.append(node('strong', {}, 'Hinweise zur Planung'));
    const items = node('ul', {});
    for (const message of list) items.append(node('li', {}, message));
    box.append(items);
    return box;
  }

  function toolbar(distribution, root) {
    const row = node('div', { class: 'row' });
    row.append(node('h2', { id: uid + '-h-areas' }, 'Bereiche und Posten'));
    row.append(btn(distribution.availableCents === null ? 'Betrag zur Verfügung festlegen' : 'Betrag zur Verfügung ändern', {
      id: uid + '-btn-limit-toolbar',
      onClick: () => {
        limitEdit = true;
        limitError = '';
        limitDraft = distribution.availableCents === null ? '' : amountText(distribution.availableCents);
        focusId = uid + '-limit-input';
        render();
      },
    }));
    row.append(btn('Standardbereiche anlegen', {
      id: uid + '-btn-standard',
      onClick: () => {
        const result = createStandardAreas(data());
        const added = result && result.added ? result.added.length : 0;
        return applyResult(result, added > 0
          ? added + ' Standardbereiche angelegt.'
          : 'Alle Standardbereiche sind schon vorhanden.');
      },
    }));
    row.append(btn('Bereich hinzufügen', {
      id: uid + '-btn-area',
      onClick: () => {
        areaForm = { mode: 'create', areaId: '', name: '', kind: 'fixed', error: '' };
        focusId = uid + '-area-name';
        render();
      },
    }));
    row.append(btn('Vorschläge prüfen', {
      id: uid + '-btn-suggest',
      onClick: () => {
        suggestOpen = !suggestOpen;
        suggestPicks = null;
        focusId = uid + '-btn-suggest';
        render();
      },
    }));
    row.append(btn('Vom Vormonat übernehmen', {
      id: uid + '-btn-copy',
      onClick: () => runCopy(),
    }));
    if (distribution.areas.length) {
      row.append(btn(collapsed.size ? 'Alles ausklappen' : 'Alles einklappen', {
        id: uid + '-btn-collapse',
        onClick: () => {
          if (collapsed.size) collapsed = new Set();
          else for (const row of distribution.areas) collapsed.add(row.areaId);
          render();
        },
      }));
    }
    return row;
  }

  function noAreasSection() {
    const card = node('div', { class: 'card state-card' });
    card.append(node('h2', {}, 'Noch keine Bereiche'));
    card.append(node('p', { class: 'muted' },
      'Bereiche gruppieren Ihre Posten, zum Beispiel Rücklagen, Dauerausgaben, Wiederkehrende, Variable/Umschläge und Einmaliges. Legen Sie die fünf Standardbereiche an oder beginnen Sie mit einem eigenen.'));
    const actions = node('div', { class: 'state-actions' });
    actions.append(btn('Standardbereiche anlegen', {
      class: 'primary',
      id: uid + '-btn-standard-empty',
      onClick: () => {
        const result = createStandardAreas(data());
        return applyResult(result, 'Standardbereiche angelegt.');
      },
    }));
    actions.append(btn('Eigenen Bereich anlegen', {
      id: uid + '-btn-area-empty',
      onClick: () => {
        areaForm = { mode: 'create', areaId: '', name: '', kind: 'fixed', error: '' };
        focusId = uid + '-area-name';
        render();
      },
    }));
    card.append(actions);
    return card;
  }

  function limitForm(distribution) {
    const form = node('form', { class: 'vm-limit-form', id: uid + '-limit-form', novalidate: 'novalidate' });
    const input = node('input', {
      id: uid + '-limit-input',
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      value: limitDraft,
      'aria-describedby': uid + '-limit-hint' + (limitError ? ' ' + uid + '-limit-err' : ''),
      'aria-invalid': limitError ? 'true' : null,
    });
    input.addEventListener('input', () => { limitDraft = input.value; });
    form.append(node('label', { for: uid + '-limit-input' }, 'Betrag zur Verfügung in Euro (' + monthLong(month) + ')'));
    form.append(input);
    form.append(node('span', { class: 'vm-kpi-note', id: uid + '-limit-hint' }, distribution.allocatedCents > 0
      ? 'Mindestens ' + euroText(distribution.allocatedCents) + ': so viel ist schon verplant.'
      : 'Zum Beispiel 3000 oder 3000,00'));
    if (limitError) form.append(node('span', { class: 'err', id: uid + '-limit-err' }, hidden('✕'), ' ' + limitError));
    const actions = node('div', { class: 'row' });
    actions.append(btn('Betrag speichern', {
      type: 'submit',
      class: 'primary small',
      id: uid + '-btn-limit-save',
    }));
    actions.append(btn('Abbrechen', {
      class: 'small',
      id: uid + '-btn-limit-cancel',
      onClick: () => { limitEdit = false; limitError = ''; render(); },
    }));
    form.append(actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      runLimitSave(distribution);
    });
    return form;
  }

  function runLimitSave(distribution) {
    let cents = null;
    const raw = String(limitDraft || '').trim();
    if (!raw) {
      limitError = 'Bitte einen Betrag eingeben.';
      render();
      focusId = uid + '-limit-input';
      return;
    }
    try {
      cents = parseEuroCents(raw);
    } catch {
      cents = null;
    }
    if (cents === null) {
      limitError = 'Bitte einen Betrag wie 3000 oder 3000,50 eingeben (höchstens zwei Nachkommastellen).';
    } else if (cents < 0) {
      limitError = 'Der Betrag darf nicht negativ sein.';
    } else if (cents < distribution.allocatedCents) {
      limitError = 'Der Betrag ist kleiner als die geplanten Posten (' + euroText(distribution.allocatedCents)
        + '). Tragen Sie mindestens ' + euroText(distribution.allocatedCents) + ' ein oder verkleinern Sie zuerst Posten.';
    }
    if (limitError) {
      render();
      focusId = uid + '-limit-input';
      return;
    }
    const result = setAvailableAmount(data(), month, cents);
    if (!result.ok) {
      limitError = result.error;
      render();
      focusId = uid + '-limit-input';
      return;
    }
    limitEdit = false;
    limitError = '';
    return applyResult(result, 'Betrag zur Verfügung gespeichert.');
  }

  function areaSection(distribution, root, row) {
    const open = !collapsed.has(row.areaId);
    const headId = uid + '-area-h-' + row.areaId;
    const bodyId = uid + '-area-body-' + row.areaId;
    const section = node('section', { class: 'vm-area', 'aria-labelledby': headId });
    const head = node('header', { class: 'vm-area-head' });
    const title = node('h3', { id: headId });
    const disclosure = node('button', {
      type: 'button',
      class: 'vm-disclosure',
      id: uid + '-disc-' + row.areaId,
      'aria-expanded': open ? 'true' : 'false',
      'aria-controls': bodyId,
    });
    disclosure.append(node('span', { class: 'chev', 'aria-hidden': 'true' }, '▸'));
    disclosure.append(node('span', { class: 'vm-swatch vm-seg-' + (KIND_CLASS[row.kind] || 'fix'), 'aria-hidden': 'true' }));
    disclosure.append(row.name);
    disclosure.append(node('span', { class: 'badge' }, AREA_KIND_LABELS[row.kind] || row.kind));
    disclosure.addEventListener('click', () => {
      if (collapsed.has(row.areaId)) collapsed.delete(row.areaId);
      else collapsed.add(row.areaId);
      render();
    });
    title.append(disclosure);
    head.append(title);
    const noLimit = distribution.availableCents === null;
    const addButton = btn('Posten hinzufügen', {
      class: 'vm-add small',
      id: uid + '-add-' + row.areaId,
      ariaDisabled: noLimit,
      onClick: () => {
        if (noLimit) {
          failure = { message: 'Für ' + monthLong(month) + ' ist noch kein Betrag zur Verfügung festgelegt. Legen Sie ihn zuerst fest.' };
          render();
          return;
        }
        openNewEditor(row.areaId);
      },
    });
    addButton.append(screenOnly(' zu ' + row.name));
    head.append(addButton);
    head.append(areaSums(row));
    section.append(head);

    const body = node('div', { class: 'vm-area-body', id: bodyId, hidden: open ? null : 'true' });
    if (open) {
      body.append(itemsTable(distribution, root, row));
      if (editor && editor.areaId === row.areaId) body.append(editorForm(distribution, root));
      const manage = node('div', { class: 'row vm-area-manage' });
      manage.append(btn('Bereich bearbeiten', {
        class: 'small',
        id: uid + '-area-edit-' + row.areaId,
        onClick: () => {
          areaForm = { mode: 'rename', areaId: row.areaId, name: row.name, kind: row.kind, error: '' };
          focusId = uid + '-area-name';
          render();
        },
      }));
      manage.append(btn('Bereich löschen', {
        class: 'small',
        id: uid + '-area-delete-' + row.areaId,
        onClick: () => runAreaRemove(row),
      }));
      body.append(manage);
    }
    section.append(body);
    return section;
  }

  function areaSums(row) {
    const sums = node('dl', { class: 'vm-area-sums' });
    const planned = node('div', {});
    planned.append(node('dt', {}, 'Geplanned'));
    planned.append(node('dd', {}, euroText(row.plannedCents)));
    const actual = node('div', {});
    actual.append(node('dt', {}, 'Ist'));
    actual.append(node('dd', {}, row.actualCents === null
      ? 'kein Beleg'
      : euroText(row.actualCents) + (row.partial ? ' (nur teilweise belegt)' : '')));
    const share = node('div', {});
    share.append(node('dt', {}, 'Anteil'));
    share.append(node('dd', {}, percentText(row.shareBp / 100, 100)));
    sums.append(planned, actual, share);
    return sums;
  }

  function itemsTable(distribution, root, row) {
    const scroller = node('div', { class: 'vm-scroll', role: 'region', 'aria-label': 'Posten ' + row.name + ', waagerecht scrollbar', tabindex: '0' });
    const table = node('table', { class: 'vm-items' });
    table.append(node('caption', { class: 'vh' }, 'Posten im Bereich ' + row.name + ', ' + monthLong(month) + '. Beträge in Euro.'));
    const head = node('tr', {});
    head.append(node('th', { scope: 'col' }, 'Posten'));
    head.append(node('th', { scope: 'col', class: 'vm-num' }, 'Geplant'));
    head.append(node('th', { scope: 'col', class: 'vm-num' }, 'Ist'));
    head.append(node('th', { scope: 'col', class: 'vm-num' }, 'Rest'));
    head.append(node('th', { scope: 'col' }, 'Priorität'));
    head.append(node('th', { scope: 'col' }, 'Kostenart'));
    head.append(node('th', { scope: 'col' }, 'Verknüpfung'));
    head.append(node('th', { scope: 'col' }, screenOnly('Aktion')));
    table.append(node('thead', {}, head));
    const body = node('tbody', {});
    if (!row.allocations.length) {
      body.append(node('tr', { class: 'vm-empty-row' },
        node('td', { colspan: '8' }, 'In diesem Bereich ist noch nichts eingeplant. Mit „Posten hinzufügen“ legen Sie den ersten an.')));
    }
    for (const item of row.allocations) body.append(itemRow(distribution, root, row, item));
    table.append(body);
    scroller.append(table);
    return scroller;
  }

  function itemRow(distribution, root, row, item) {
    const over = item.restCents !== null && item.restCents < 0;
    const tr = node('tr', {});
    if (over) tr.setAttribute('data-over', 'true');
    tr.append(node('td', { class: 'vm-main' }, node('div', { class: 'vm-item-name' }, item.label)));
    tr.append(node('td', { class: 'vm-num', 'data-label': 'Geplant' }, euroText(item.amountCents)));
    tr.append(node('td', { class: 'vm-num', 'data-label': 'Ist' }, item.actualCents === null
      ? node('span', { class: 'muted' }, 'kein Beleg')
      : euroText(item.actualCents)));
    if (item.restCents === null) {
      tr.append(node('td', { class: 'vm-num', 'data-label': 'Rest' }, hidden('–'), screenOnly(' kein Ist-Beleg')));
    } else if (over) {
      tr.append(node('td', { class: 'vm-num', 'data-label': 'Rest' }, euroText(item.restCents), ' ',
        node('span', { class: 'vm-status', 'data-state': 'over' }, hidden('✕'), 'Überzug')));
    } else {
      tr.append(node('td', { class: 'vm-num', 'data-label': 'Rest' }, euroText(item.restCents)));
    }
    tr.append(node('td', { 'data-label': 'Priorität' }, item.priority
      ? 'Priorität: ' + PRIORITY_LABELS[item.priority]
      : node('span', { class: 'muted' }, 'Priorität offen')));
    tr.append(node('td', { 'data-label': 'Kostenart' }, COST_TYPE_LABELS[item.costType] || '–'));
    tr.append(node('td', { 'data-label': 'Verknüpfung' }, referenceText(root, item.id)));
    const actions = node('div', { class: 'vm-actions' });
    actions.append(btn('Bearbeiten', {
      class: 'small',
      id: uid + '-edit-' + item.id,
      onClick: () => openEditEditor(item.id),
    }));
    tr.append(node('td', { class: 'vm-act' }, actions));
    return tr;
  }

  // ------------------------------------------------------------ Bereichsverwaltung

  function areaFormSection(distribution, root) {
    const card = node('section', { class: 'card stack', 'aria-labelledby': uid + '-h-areaform' });
    card.append(node('h2', { id: uid + '-h-areaform' }, areaForm.mode === 'rename' ? 'Bereich bearbeiten' : 'Bereich hinzufügen'));
    const form = node('form', { class: 'vm-editor', id: uid + '-area-form', novalidate: 'novalidate' });
    const nameInput = node('input', {
      id: uid + '-area-name',
      type: 'text',
      autocomplete: 'off',
      maxlength: '120',
      value: areaForm.name,
      'aria-invalid': areaForm.error ? 'true' : null,
      'aria-describedby': areaForm.error ? uid + '-area-err' : uid + '-area-hint',
    });
    const kindSelect = node('select', { id: uid + '-area-kind' });
    for (const kind of AREA_KIND_VALUES) {
      const option = node('option', { value: kind }, AREA_KIND_LABELS[kind] || kind);
      option.selected = kind === areaForm.kind;
      kindSelect.append(option);
    }
    kindSelect.addEventListener('change', () => { areaForm.kind = kindSelect.value; render(); });
    const fields = node('div', { class: 'vm-fields' });
    nameInput.addEventListener('input', () => { areaForm.name = nameInput.value; });
    const nameField = node('div', { class: 'vm-field' });
    nameField.append(node('label', { for: uid + '-area-name' }, 'Name des Bereichs'), nameInput);
    nameField.append(node('span', { class: 'hint', id: uid + '-area-hint' }, '1 bis 60 Zeichen, jeder Name nur einmal.'));
    if (areaForm.error) nameField.append(node('span', { class: 'err', id: uid + '-area-err' }, hidden('✕'), ' ' + areaForm.error));
    fields.append(nameField);
    const kindField = node('div', { class: 'vm-field' });
    kindField.append(node('label', { for: uid + '-area-kind' }, 'Art des Bereichs'), kindSelect);
    kindField.append(node('span', { class: 'hint' }, 'Bestimmt die Farbe und die Standard-Kostenart der Posten.'));
    fields.append(kindField);
    form.append(fields);
    const actions = node('div', { class: 'row' });
    actions.append(btn(areaForm.mode === 'rename' ? 'Änderungen speichern' : 'Bereich anlegen', {
      type: 'submit',
      class: 'primary',
      id: uid + '-area-save',
    }));
    actions.append(btn('Abbrechen', {
      id: uid + '-area-cancel',
      onClick: () => { areaForm = null; render(); },
    }));
    form.append(actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      return runAreaSave();
    });
    card.append(form);
    return card;
  }

  function runAreaSave() {
    if (!areaForm) return;
    const name = String(areaForm.name || '').trim();
    if (!name) {
      areaForm.error = 'Bitte einen Namen eingeben.';
      render();
      focusId = uid + '-area-name';
      return;
    }
    if (name.length > 60) {
      areaForm.error = 'Der Name darf höchstens 60 Zeichen haben (aktuell ' + name.length + ').';
      render();
      focusId = uid + '-area-name';
      return;
    }
    const root = data();
    const others = (root.budget.areas || []).filter((row) => row.id !== areaForm.areaId);
    if (others.some((row) => String(row.name).toLowerCase() === name.toLowerCase())) {
      areaForm.error = 'Einen Bereich „' + name + '“ gibt es schon. Groß- und Kleinschreibung zählt nicht.';
      render();
      focusId = uid + '-area-name';
      return;
    }
    const result = areaForm.mode === 'rename'
      ? updateArea(root, areaForm.areaId, { name: name, kind: areaForm.kind })
      : addArea(root, { name: name, kind: areaForm.kind });
    if (!result.ok) {
      areaForm.error = result.error;
      render();
      focusId = uid + '-area-name';
      return;
    }
    const mode = areaForm.mode;
    areaForm = null;
    return applyResult(result, mode === 'rename' ? 'Bereich gespeichert.' : 'Bereich angelegt.');
  }

  function runAreaRemove(row) {
    const result = removeArea(data(), row.areaId);
    if (!result.ok) {
      failure = { message: result.error + ' Verschieben oder löschen Sie diese zuerst.' };
      ctx.notify(failure.message, 'error');
      render();
      return;
    }
    return applyResult(result, 'Bereich „' + row.name + '“ gelöscht.');
  }

  function runCopy() {
    const result = copyFromPreviousMonth(data(), month);
    if (!result.ok) {
      failure = { message: result.error };
      ctx.notify(result.error, 'error');
      render();
      return;
    }
    const dropped = result.droppedRefs ? result.droppedRefs.length : 0;
    let message = result.copied + ' Posten aus dem Vormonat übernommen.';
    if (result.skipped) message += ' ' + result.skipped + ' Posten waren schon vorhanden und wurden übersprungen.';
    if (dropped) message += ' ' + dropped + ' Posten kamen ohne Verknüpfung, weil die Kategorie schon belegt war.';
    return applyResult(result, message);
  }

  // ------------------------------------------------------------ Vorschlaege

  function defaultAreaFor(distribution, suggestion) {
    const byKind = distribution.areas.find((row) => row.kind === suggestion.areaKind);
    if (byKind) return byKind.areaId;
    return distribution.areas.length ? distribution.areas[0].areaId : '';
  }

  function suggestionsSection(distribution, root) {
    const list = suggestAllocations(root, month);
    const card = node('section', { class: 'card stack', 'aria-labelledby': uid + '-h-suggest' });
    card.append(node('h2', { id: uid + '-h-suggest' }, 'Vorschläge für ' + monthLong(month)));
    if (!list.length) {
      card.append(node('p', { class: 'muted' },
        'Keine Vorschläge. Alles, was aus wiederkehrenden Buchungen, Zielen, Umschlägen und den letzten drei Monaten bekannt ist, ist schon verplant.'));
      card.append(btn('Schließen', { id: uid + '-suggest-close', onClick: () => { suggestOpen = false; render(); } }));
      return card;
    }
    const picks = suggestPicks && suggestPicks.length === list.length
      ? suggestPicks
      : list.map((suggestion) => ({ checked: false, areaId: defaultAreaFor(distribution, suggestion) }));
    suggestPicks = picks;
    card.append(node('p', { class: 'muted' },
      'Aus wiederkehrenden Buchungen, Zielen, Umschlägen und dem Durchschnitt der letzten drei Monate. Gespeichert wird erst, wenn Sie übernehmen.'));
    const items = node('ul', { class: 'vm-sug-list' });
    list.forEach((suggestion, index) => {
      const item = node('li', { class: 'vm-sug' });
      const checkbox = node('input', { type: 'checkbox', id: uid + '-sg-' + index });
      checkbox.checked = picks[index].checked;
      checkbox.addEventListener('change', () => {
        picks[index].checked = checkbox.checked;
        focusId = uid + '-sg-' + index;
        render();
      });
      item.append(node('label', { for: uid + '-sg-' + index }, checkbox, node('span', {}, suggestion.label)));
      item.append(node('span', { class: 'amt' }, euroText(suggestion.amountCents)));
      item.append(node('span', { class: 'src' }, (SOURCE_LABELS[suggestion.source] || suggestion.source) + ' · ' + (suggestion.note || '')));
      const areaSelect = node('select', { id: uid + '-sg-area-' + index, 'aria-label': 'Bereich für ' + suggestion.label });
      for (const area of distribution.areas) {
        const option = node('option', { value: area.areaId }, area.name);
        option.selected = area.areaId === picks[index].areaId;
        areaSelect.append(option);
      }
      if (!distribution.areas.length) areaSelect.append(node('option', { value: '' }, 'kein Bereich vorhanden'));
      areaSelect.addEventListener('change', () => { picks[index].areaId = areaSelect.value; });
      item.append(node('span', { class: 'src' }, areaSelect));
      items.append(item);
    });
    card.append(items);
    const total = picks.reduce((sum, pick, index) => (pick.checked ? sum + list[index].amountCents : sum), 0);
    const count = picks.filter((pick) => pick.checked).length;
    const free = distribution.availableCents === null ? null : distribution.availableCents - distribution.allocatedCents - total;
    let summary = '';
    if (!count) summary = 'Nichts ausgewählt. Es wird erst etwas gespeichert, wenn Sie übernehmen.';
    else if (free === null) summary = 'Kein Betrag zur Verfügung festgelegt: Übernehmen ist nicht möglich.';
    else if (free < 0) summary = count + ' ausgewählt, zusammen ' + euroText(total) + ': ' + euroText(-free) + ' mehr, als zur Verfügung steht. Wählen Sie weniger Vorschläge.';
    else summary = count + ' ausgewählt, zusammen ' + euroText(total) + '. Danach noch nicht verplant: ' + euroText(free) + '.';
    card.append(node('p', { class: 'vm-preview', role: 'status' }, summary));
    const actions = node('div', { class: 'row' });
    actions.append(btn('Alle auswählen oder abwählen', {
      class: 'small',
      id: uid + '-sg-all',
      onClick: () => {
        const target = picks.some((pick) => !pick.checked);
        for (const pick of picks) pick.checked = target;
        render();
      },
    }));
    actions.append(btn('Ausgewählte übernehmen', {
      class: 'primary',
      id: uid + '-sg-apply',
      onClick: () => runSuggestions(list),
    }));
    actions.append(btn('Schließen', { id: uid + '-suggest-close', onClick: () => { suggestOpen = false; render(); } }));
    card.append(actions);
    return card;
  }

  async function runSuggestions(list) {
    if (!suggestPicks) return;
    let root = data();
    let count = 0;
    for (let index = 0; index < list.length; index += 1) {
      const pick = suggestPicks[index];
      if (!pick.checked) continue;
      const payload = Object.assign({}, list[index]);
      if (pick.areaId) payload.areaId = pick.areaId;
      else delete payload.areaId;
      const result = applySuggestion(root, month, payload);
      if (!result.ok) {
        failure = { message: result.error };
        ctx.notify(result.error, 'error');
        render();
        return;
      }
      root = result.data;
      count += 1;
    }
    suggestOpen = false;
    suggestPicks = null;
    await applyResult({ ok: true, data: root }, count + ' Vorschläge übernommen.');
  }

  // ------------------------------------------------------------ Posten-Formular

  const oldAmount = (allocationId) => {
    const raw = rawAllocation(data(), allocationId);
    return raw ? raw.amountCents : 0;
  };

  function openNewEditor(areaId) {
    editor = {
      mode: 'new',
      areaId: areaId,
      id: '',
      trigger: uid + '-add-' + areaId,
      errors: {},
      confirm: false,
      values: { label: '', amount: '', areaId: areaId, priority: '', costType: '', refKind: 'none', refId: '' },
    };
    focusId = uid + '-ed-label';
    render();
  }

  function openEditEditor(allocationId) {
    const root = data();
    const distribution = computeDistribution(root, month);
    let areaId = '';
    let priority = '';
    for (const row of distribution.areas) {
      for (const item of row.allocations) {
        if (item.id !== allocationId) continue;
        areaId = row.areaId;
        priority = item.priority || '';
      }
    }
    const raw = rawAllocation(root, allocationId);
    let refKind = 'none';
    let refId = '';
    for (const entry of REF_KEYS) {
      const key = entry[0];
      if (raw && typeof raw[key] === 'string' && raw[key]) { refKind = key; refId = raw[key]; }
    }
    editor = {
      mode: 'edit',
      areaId: areaId,
      id: allocationId,
      trigger: uid + '-edit-' + allocationId,
      errors: {},
      confirm: false,
      values: {
        label: raw ? raw.label : '',
        amount: raw ? amountText(raw.amountCents) : '',
        areaId: areaId,
        priority: priority,
        costType: raw && raw.costType ? raw.costType : '',
        refKind: refKind,
        refId: refId,
      },
    };
    focusId = uid + '-ed-label';
    render();
  }

  function previewText(distribution, current) {
    const raw = String(current.values.amount || '').trim();
    if (!raw) return 'Vorschau erscheint, sobald der Betrag gültig ist.';
    let cents = null;
    try { cents = parseEuroCents(raw); } catch { cents = null; }
    if (cents === null || cents < 0) return 'Vorschau erscheint, sobald der Betrag gültig ist.';
    if (distribution.availableCents === null) return 'Kein Betrag zur Verfügung festgelegt: Speichern ist nicht möglich.';
    const old = current.mode === 'edit' ? oldAmount(current.id) : 0;
    const total = distribution.allocatedCents - old + cents;
    const free = distribution.availableCents - total;
    return free >= 0
      ? 'Nach dem Speichern: ' + euroText(total) + ' verplant, ' + euroText(free) + ' noch nicht verplant.'
      : 'Nach dem Speichern wären ' + euroText(-free) + ' zu viel verplant. Speichern ist nicht möglich.';
  }

  function referenceOptions(root, key, currentId) {
    const options = [];
    if (key === 'categoryId') {
      const used = new Set(rawAllocations(root).filter((row) => row.month === month && row.categoryId).map((row) => row.categoryId));
      for (const category of root.ledger.categories || []) {
        if (category.archived === true) continue;
        if (category.type !== 'expense' && category.type !== 'both') continue;
        const taken = used.has(category.id) && category.id !== currentId;
        options.push({ id: category.id, name: taken ? category.name + ' (schon verplant)' : category.name, disabled: taken });
      }
      return options;
    }
    if (key === 'bucketId') {
      for (const bucket of root.envelopes.buckets || []) {
        if (bucket.archived === true) continue;
        options.push({ id: bucket.id, name: bucket.name, disabled: false });
      }
      return options;
    }
    if (key === 'goalId') {
      for (const goal of root.goals || []) {
        if (goal.archived === true) continue;
        options.push({ id: goal.id, name: goal.name, disabled: false });
      }
      return options;
    }
    for (const rule of root.ledger.recurring || []) {
      const name = rule.name || rule.label || rule.note || 'Wiederkehrende Buchung';
      options.push({ id: rule.id, name: name, disabled: false });
    }
    return options;
  }

  function editorForm(distribution, root) {
    const current = editor;
    const values = current.values;
    const errors = current.errors || {};
    const area = areaById(distribution, values.areaId);
    const derived = COST_TYPE_LABELS[COST_TYPE_BY_AREA_KIND[area ? area.kind : 'fixed']] || '';
    const form = node('form', { class: 'vm-editor', id: uid + '-ed-form', novalidate: 'novalidate', 'aria-labelledby': uid + '-ed-title' });
    form.append(node('h4', { id: uid + '-ed-title' }, current.mode === 'new'
      ? 'Neuer Posten in „' + (area ? area.name : '') + '“'
      : 'Posten bearbeiten: ' + values.label));

    const keys = Object.keys(errors);
    if (keys.length) {
      const summary = node('div', { class: 'notice', 'data-kind': 'error', role: 'alert', id: uid + '-ed-summary', tabindex: '-1' });
      summary.append(node('strong', {}, keys.length === 1 ? 'Ein Feld braucht Ihre Korrektur:' : keys.length + ' Felder brauchen Ihre Korrektur:'));
      const list = node('ul', {});
      for (const key of keys) {
        const item = node('li', {});
        const link = node('a', { href: '#' + uid + '-ed-' + (key === 'ref' ? 'refid' : key) }, errors[key]);
        link.addEventListener('click', (event) => { event.preventDefault(); focusEditorField(key); });
        item.append(link);
        list.append(item);
      }
      summary.append(list);
      form.append(summary);
    }

    const field = (key, labelText, control, hint) => {
      const controlId = control.id;
      const hintId = hint ? controlId + '-hint' : null;
      const errorId = errors[key] ? controlId + '-err' : null;
      const described = [hintId, errorId].filter(Boolean).join(' ');
      if (described) control.setAttribute('aria-describedby', described);
      if (errors[key]) control.setAttribute('aria-invalid', 'true');
      const wrap = node('div', { class: 'vm-field' });
      wrap.append(node('label', { for: controlId }, labelText), control);
      if (hint) wrap.append(node('span', { class: 'hint', id: hintId }, hint));
      if (errors[key]) wrap.append(node('span', { class: 'err', id: errorId }, hidden('✕'), ' ' + errors[key]));
      return wrap;
    };

    const labelInput = node('input', { id: uid + '-ed-label', type: 'text', autocomplete: 'off', maxlength: '120', value: values.label });
    labelInput.addEventListener('input', () => { values.label = labelInput.value; });
    const amountInput = node('input', { id: uid + '-ed-amount', type: 'text', inputmode: 'decimal', autocomplete: 'off', value: values.amount });
    amountInput.addEventListener('input', () => { values.amount = amountInput.value; });
    amountInput.addEventListener('change', () => { render(); });
    const areaSelect = node('select', { id: uid + '-ed-area' });
    for (const row of distribution.areas) {
      const option = node('option', { value: row.areaId }, row.name);
      option.selected = row.areaId === values.areaId;
      areaSelect.append(option);
    }
    areaSelect.addEventListener('change', () => { values.areaId = areaSelect.value; current.areaId = areaSelect.value; focusId = uid + '-ed-area'; render(); });
    const prioritySelect = node('select', { id: uid + '-ed-priority' });
    for (const key of ['', 'must', 'should', 'could']) {
      const option = node('option', { value: key }, key === '' ? 'Nicht gesetzt' : PRIORITY_LABELS[key]);
      option.selected = values.priority === key;
      prioritySelect.append(option);
    }
    prioritySelect.addEventListener('change', () => { values.priority = prioritySelect.value; });
    const costSelect = node('select', { id: uid + '-ed-costtype' });
    const costOption = node('option', { value: '' }, derived ? 'Wie Bereich (' + derived + ')' : 'Wie Bereich');
    costOption.selected = values.costType === '';
    costSelect.append(costOption);
    for (const key of ['fixed', 'variable', 'one_off']) {
      const option = node('option', { value: key }, COST_TYPE_LABELS[key]);
      option.selected = values.costType === key;
      costSelect.append(option);
    }
    costSelect.addEventListener('change', () => { values.costType = costSelect.value; });

    const fields = node('div', { class: 'vm-fields' });
    fields.append(field('label', 'Bezeichnung', labelInput, 'Höchstens 80 Zeichen.'));
    fields.append(field('amount', 'Betrag in Euro', amountInput, 'Zum Beispiel 120 oder 120,50'));
    fields.append(field('area', 'Bereich', areaSelect));
    fields.append(field('priority', 'Priorität', prioritySelect, 'Optional. „Soll“ wird nie automatisch gesetzt.'));
    fields.append(field('costtype', 'Kostenart', costSelect, 'Optional. Ohne Angabe gilt die Kostenart des Bereichs.'));
    form.append(fields);

    const group = node('fieldset', {}, node('legend', {}, 'Verknüpfung (optional)'));
    const radios = node('div', { class: 'vm-radios' });
    const refOptions = [['none', 'Keine']].concat(REF_KEYS.map((entry) => [entry[0], entry[1]]));
    for (const entry of refOptions) {
      const key = entry[0];
      const radio = node('input', { type: 'radio', name: uid + '-ed-refkind', id: uid + '-ed-ref-' + key, value: key, checked: values.refKind === key ? 'true' : null });
      radio.addEventListener('change', () => {
        values.refKind = key;
        values.refId = '';
        focusId = uid + '-ed-ref-' + key;
        render();
      });
      radios.append(node('label', { for: uid + '-ed-ref-' + key }, radio, entry[1]));
    }
    group.append(radios);
    if (values.refKind !== 'none') {
      const entry = REF_KEYS.find((item) => item[0] === values.refKind);
      const select = node('select', { id: uid + '-ed-refid' });
      select.append(node('option', { value: '' }, entry[1] + ' wählen …'));
      for (const option of referenceOptions(root, values.refKind, values.refId)) {
        const choice = node('option', { value: option.id }, option.name);
        choice.selected = option.id === values.refId;
        choice.disabled = option.disabled;
        select.append(choice);
      }
      select.addEventListener('change', () => { values.refId = select.value; });
      const hint = values.refKind === 'categoryId' || values.refKind === 'recurringId'
        ? 'Das Ist kommt aus den gebuchten Ausgaben dieses Monats.'
        : 'Für Ziele und Umschläge gibt es kein Ist: Der Posten zeigt „kein Beleg“.';
      group.append(field('ref', entry[1], select, hint));
    }
    form.append(group);

    form.append(node('p', { class: 'vm-preview', id: uid + '-ed-preview', role: 'status' }, previewText(distribution, current)));

    if (current.confirm) {
      const confirmBox = node('div', { class: 'notice', 'data-kind': 'warn', role: 'alert' });
      confirmBox.append(node('strong', {}, 'Posten „' + values.label + '“ löschen?'));
      confirmBox.append(node('p', {}, 'Der Plan für ' + monthLong(month) + ' sinkt um ' + euroText(oldAmount(current.id))
        + '. Buchungen, Kategorien, Ziele und Umschläge bleiben unverändert.'));
      const confirmActions = node('div', { class: 'vm-dialog-actions' });
      confirmActions.append(btn('Posten löschen', { class: 'danger', id: uid + '-ed-delete-confirm', onClick: () => runRemoveAllocation() }));
      confirmActions.append(btn('Behalten', { id: uid + '-ed-delete-cancel', onClick: () => { current.confirm = false; render(); } }));
      confirmBox.append(confirmActions);
      form.append(confirmBox);
    }

    const actions = node('div', { class: 'row' });
    actions.append(btn(current.mode === 'new' ? 'Posten anlegen' : 'Änderungen speichern', { type: 'submit', class: 'primary', id: uid + '-ed-save' }));
    actions.append(btn('Abbrechen', { id: uid + '-ed-cancel', onClick: () => closeEditor() }));
    if (current.mode === 'edit' && !current.confirm) {
      actions.append(btn('Posten löschen', { class: 'danger', id: uid + '-ed-delete', onClick: () => { current.confirm = true; render(); } }));
    }
    form.append(actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      return saveEditor(distribution, root);
    });
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closeEditor();
    });
    return form;
  }

  const focusEditorField = (key) => {
    const target = byId.get(uid + '-ed-' + (key === 'ref' ? 'refid' : key));
    if (target && typeof target.focus === 'function') target.focus();
  };

  const closeEditor = () => {
    const trigger = editor ? editor.trigger : null;
    editor = null;
    focusId = trigger;
    render();
  };

  function validateEditor(distribution, root, current) {
    const errors = {};
    const values = current.values;
    const label = String(values.label || '').trim();
    if (!label) errors.label = 'Bitte eine Bezeichnung eingeben.';
    else if (label.length > 80) errors.label = 'Die Bezeichnung darf höchstens 80 Zeichen haben (aktuell ' + label.length + ').';
    const raw = String(values.amount || '').trim();
    if (!raw) {
      errors.amount = 'Bitte einen Betrag eingeben.';
    } else {
      let cents = null;
      try { cents = parseEuroCents(raw); } catch { cents = null; }
      if (cents === null) errors.amount = 'Bitte einen Betrag wie 120 oder 120,50 eingeben (höchstens zwei Nachkommastellen).';
      else if (cents < 0) errors.amount = 'Der Betrag darf nicht negativ sein.';
      else if (!Number.isSafeInteger(cents)) errors.amount = 'Der Betrag ist zu groß.';
      else if (distribution.availableCents === null) errors.amount = 'Für ' + monthLong(month) + ' ist kein Betrag zur Verfügung festgelegt. Legen Sie ihn zuerst fest.';
      else {
        const old = current.mode === 'edit' ? oldAmount(current.id) : 0;
        const total = distribution.allocatedCents - old + cents;
        if (total > distribution.availableCents) {
          errors.amount = 'Mit ' + euroText(cents) + ' wären ' + euroText(total - distribution.availableCents)
            + ' mehr verplant, als zur Verfügung stehen. Höchstens ' + euroText(distribution.availableCents - (distribution.allocatedCents - old)) + ' sind möglich.';
        }
      }
    }
    if (values.refKind !== 'none') {
      const entry = REF_KEYS.find((item) => item[0] === values.refKind);
      if (!values.refId) {
        const word = entry && entry[1] === 'Kategorie' ? 'eine Kategorie'
          : entry && entry[1] === 'Umschlag' ? 'einen Umschlag'
            : entry && entry[1] === 'Ziel' ? 'ein Ziel' : 'eine wiederkehrende Buchung';
        errors.ref = 'Bitte ' + word + ' auswählen oder „Keine“ wählen.';
      } else if (values.refKind === 'categoryId') {
        const other = rawAllocations(root).find((row) => row.month === month
          && row.categoryId === values.refId && row.id !== current.id);
        if (other) errors.ref = 'Diese Kategorie ist in ' + monthLong(month) + ' schon im Posten „' + other.label + '“ verplant.';
      }
    }
    return errors;
  }

  function saveEditor(distribution, root) {
    if (!editor) return;
    const errors = validateEditor(distribution, root, editor);
    if (Object.keys(errors).length) {
      editor.errors = errors;
      focusId = uid + '-ed-summary';
      render();
      return;
    }
    editor.errors = {};
    const values = editor.values;
    let cents = 0;
    try { cents = parseEuroCents(String(values.amount).trim()); } catch { cents = 0; }
    const payload = { areaId: values.areaId, label: String(values.label).trim(), amountCents: cents };
    if (editor.mode === 'new') {
      payload.month = month;
      if (values.priority) payload.priority = values.priority;
      if (values.costType) payload.costType = values.costType;
      if (values.refKind !== 'none') payload[values.refKind] = values.refId;
      const result = addAllocation(root, payload);
      editor = null;
      return applyResult(result, 'Posten angelegt.');
      return;
    }
    // Beim Bearbeiten: die alte Verknüpfung ausdruecklich mit null entfernen.
    const raw = rawAllocation(root, editor.id);
    payload.priority = values.priority ? values.priority : null;
    payload.costType = values.costType ? values.costType : null;
    for (const entry of REF_KEYS) {
      const key = entry[0];
      if (values.refKind === key) payload[key] = values.refId;
      else if (raw && typeof raw[key] === 'string' && raw[key]) payload[key] = null;
    }
    const result = updateAllocation(root, editor.id, payload);
    editor = null;
    return applyResult(result, 'Änderungen gespeichert.');
  }

  function runRemoveAllocation() {
    if (!editor) return;
    const result = removeAllocation(data(), editor.id);
    if (!result.ok) {
      failure = { message: result.error };
      ctx.notify(result.error, 'error');
      render();
      return;
    }
    editor = null;
    return applyResult(result, 'Posten gelöscht.');
  }

  // ------------------------------------------------------------ Reiter 3: Prioritaets-Matrix

  function helpToggle(key, label, body) {
    const expanded = helpOpen.has(key);
    const button = node('button', {
      type: 'button',
      class: 'help-button',
      id: uid + '-help-' + key,
      'aria-expanded': expanded ? 'true' : 'false',
      'aria-controls': uid + '-helpbox-' + key,
    }, expanded ? '? Hilfe schließen' : '? Hilfe');
    button.addEventListener('click', () => {
      if (helpOpen.has(key)) helpOpen.delete(key);
      else helpOpen.add(key);
      focusId = uid + '-help-' + key;
      render();
    });
    return button;
  }

  function tabPriority(distribution, root) {
    const out = [];
    const matrix = computePriorityMatrix(root, month);
    const available = distribution.availableCents;
    const base = available === null ? matrix.totalCents : available;
    if (matrix.count === 0) {
      const card = node('div', { class: 'card state-card' });
      card.append(node('h2', {}, 'Noch keine Posten verplant'));
      card.append(node('p', { class: 'muted' },
        'Die Matrix ordnet Ihre Posten nach Kostenart und Priorität. Sie füllt sich, sobald Sie in der Verteilung Posten anlegen.'));
      const actions = node('div', { class: 'state-actions' });
      actions.append(btn('Zur Verteilung', { class: 'primary', id: uid + '-btn-to-distribution', onClick: () => selectTab('verteilung') }));
      card.append(actions);
      out.push(card);
      return out;
    }
    const metrics = distribution.metrics;
    out.push(node('p', { class: 'vm-sentence' }, available === null
      ? 'Muss-Posten: ' + euroText(metrics.mustCents) + '. Ohne Betrag zur Verfügung ist die Deckung nicht prüfbar.'
      : 'Muss-Posten: ' + euroText(metrics.mustCents) + ' (' + percentText(metrics.mustCents, available) + ' von zur Verfügung), '
        + (metrics.mustCovered ? 'gedeckt' : 'nicht gedeckt') + '. Nach Muss und Rücklagen bleiben '
        + euroText(metrics.freeAfterMustAndReserveCents) + '. Ohne Priorität: ' + euroText(metrics.unprioritizedCents) + '.'));
    const heading = node('div', { class: 'row' });
    heading.append(node('h2', { id: uid + '-h-prio' }, 'Kostenart × Priorität'));
    heading.append(helpToggle('prio', 'Wie wird gerechnet?', 'Jeder Posten zählt mit seinem geplanten Betrag in genau einer Zelle. Die Kostenart folgt dem Bereich, wenn Sie am Posten keine eigene wählen. „Nicht gesetzt“ sammelt Posten ohne Priorität. Die Prozentwerte beziehen sich auf den Betrag zur Verfügung, nicht auf die Summe der Posten.'));
    out.push(heading);
    if (helpOpen.has('prio')) {
      out.push(node('div', { class: 'help-box', id: uid + '-helpbox-prio', role: 'region', 'aria-label': 'Hilfe zur Berechnung der Prioritäts-Matrix' },
        node('p', {}, 'Jeder Posten zählt mit seinem geplanten Betrag in genau einer Zelle. Die Kostenart folgt dem Bereich, wenn Sie am Posten keine eigene wählen. „Nicht gesetzt“ sammelt Posten ohne Priorität. Die Prozentwerte beziehen sich auf den Betrag zur Verfügung, nicht auf die Summe der Posten.')));
    }

    const table = node('table', { class: 'vm-prio' });
    table.append(node('caption', { class: 'vh' }, 'Kostenart mal Priorität, ' + monthLong(month) + '. Beträge in Euro.'));
    const headRow = node('tr', {});
    headRow.append(node('th', { scope: 'col' }, 'Kostenart'));
    for (const column of PRIORITY_COLUMNS) headRow.append(node('th', { scope: 'col' }, PRIORITY_LABELS[column]));
    headRow.append(node('th', { scope: 'col', class: 'vm-num' }, 'Summe'));
    table.append(node('thead', {}, headRow));
    let max = 1;
    for (const row of matrix.rows) {
      for (const column of PRIORITY_COLUMNS) max = Math.max(max, row.cells[column].plannedCents);
    }
    const body = node('tbody', {});
    for (const row of matrix.rows) {
      const tr = node('tr', {});
      tr.append(node('th', { scope: 'row' }, row.label));
      for (const column of PRIORITY_COLUMNS) {
        const cell = row.cells[column];
        const selected = prioCell && prioCell.costType === row.costType && prioCell.priority === column;
        const level = cell.plannedCents === 0 ? 0 : Math.max(1, Math.ceil(cell.plannedCents / max * 4));
        const cellButton = node('button', {
          type: 'button',
          class: 'vm-cell',
          id: uid + '-pc-' + row.costType + '-' + column,
          'data-level': String(level),
          'data-empty': cell.count === 0 ? 'true' : null,
          'aria-pressed': selected ? 'true' : 'false',
          'aria-label': row.label + ', ' + PRIORITY_LABELS[column] + ': ' + euroText(cell.plannedCents) + ', '
            + cell.count + (cell.count === 1 ? ' Posten' : ' Posten') + ', ' + percentText(cell.plannedCents, base),
        }, node('span', { class: 'amt' }, cell.count === 0 ? '–' : euroText(cell.plannedCents)),
          node('span', { class: 'cnt' }, cell.count === 0 ? 'keine Posten' : cell.count + ' Posten'),
          node('span', { class: 'shr' }, cell.count === 0 ? '' : percentText(cell.plannedCents, base)));
        cellButton.addEventListener('click', () => {
          prioCell = selected ? null : { costType: row.costType, priority: column };
          focusId = uid + '-pc-' + row.costType + '-' + column;
          render();
        });
        tr.append(node('td', {}, cellButton));
      }
      tr.append(node('td', { class: 'vm-num' }, node('strong', {}, euroText(row.totalCents)), node('div', { class: 'muted' }, row.count + ' Posten')));
      body.append(tr);
    }
    table.append(body);
    const footRow = node('tr', {});
    footRow.append(node('th', { scope: 'row' }, 'Summe'));
    for (const column of PRIORITY_COLUMNS) {
      footRow.append(node('td', { class: 'vm-num' }, euroText(matrix.columnTotals[column].plannedCents),
        node('div', { class: 'muted' }, matrix.columnTotals[column].count + ' Posten')));
    }
    footRow.append(node('td', { class: 'vm-num' }, euroText(matrix.totalCents), node('div', { class: 'muted' }, matrix.count + ' Posten')));
    table.append(node('tfoot', {}, footRow));
    table.addEventListener('keydown', (event) => {
      if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const target = event.target;
      if (!target || !target.id) return;
      const match = /-pc-([a-z_]+)-(must|should|could|unset)$/.exec(target.id);
      if (!match) return;
      const rowIndex = matrix.rows.findIndex((row) => row.costType === match[1]);
      const colIndex = PRIORITY_COLUMNS.indexOf(match[2]);
      const dr = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
      const dc = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      const nr = Math.min(Math.max(rowIndex + dr, 0), matrix.rows.length - 1);
      const nc = Math.min(Math.max(colIndex + dc, 0), PRIORITY_COLUMNS.length - 1);
      event.preventDefault();
      const next = byId.get(uid + '-pc-' + matrix.rows[nr].costType + '-' + PRIORITY_COLUMNS[nc]);
      if (next && typeof next.focus === 'function') next.focus();
    });
    out.push(node('div', { class: 'vm-scroll', role: 'region', 'aria-label': 'Prioritäts-Matrix, waagerecht scrollbar', tabindex: '0' }, table));

    if (prioCell) {
      const chosen = [];
      for (const row of distribution.areas) {
        for (const item of row.allocations) {
          if (item.costType !== prioCell.costType) continue;
          if ((item.priority || 'unset') !== prioCell.priority) continue;
          chosen.push({ item: item, area: row });
        }
      }
      const rowLabel = matrix.rows.find((row) => row.costType === prioCell.costType);
      const detail = node('section', { class: 'card stack', 'aria-labelledby': uid + '-h-cell' });
      detail.append(node('h3', { id: uid + '-h-cell' }, 'Posten: ' + (rowLabel ? rowLabel.label : '') + ' × ' + PRIORITY_LABELS[prioCell.priority] + ' (' + chosen.length + ')'));
      if (!chosen.length) {
        detail.append(node('p', { class: 'muted' }, 'In dieser Zelle liegen keine Posten.'));
      } else {
        const detailTable = node('table', {});
        detailTable.append(node('caption', { class: 'vh' }, 'Posten der gewählten Zelle: ' + (rowLabel ? rowLabel.label : '') + ' × ' + PRIORITY_LABELS[prioCell.priority]));
        const detailHead = node('tr', {});
        detailHead.append(node('th', { scope: 'col' }, 'Posten'));
        detailHead.append(node('th', { scope: 'col' }, 'Bereich'));
        detailHead.append(node('th', { scope: 'col', class: 'vm-num' }, 'Geplant'));
        detailHead.append(node('th', { scope: 'col' }, screenOnly('Aktion')));
        detailTable.append(node('thead', {}, detailHead));
        const detailBody = node('tbody', {});
        for (const entry of chosen) {
          const tr = node('tr', {});
          tr.append(node('td', {}, entry.item.label));
          tr.append(node('td', {}, entry.area.name));
          tr.append(node('td', { class: 'vm-num' }, euroText(entry.item.amountCents)));
          tr.append(node('td', {}, btn('Bearbeiten', {
            class: 'small',
            id: uid + '-pc-edit-' + entry.item.id,
            onClick: () => { tab = 'verteilung'; openEditEditor(entry.item.id); },
          })));
          detailBody.append(tr);
        }
        detailTable.append(detailBody);
        detail.append(node('div', { class: 'vm-scroll', role: 'region', 'aria-label': 'Posten der gewählten Zelle', tabindex: '0' }, detailTable));
      }
      out.push(detail);
    }
    return out;
  }

  // ------------------------------------------------------------ Reiter 4: Jahr

  function tabYear(distribution, root) {
    const out = [];
    const nav = node('div', { class: 'vm-monthnav', role: 'group', 'aria-label': 'Jahr wählen' });
    const previous = btn('Vorjahr', { id: uid + '-btn-year-prev', onClick: () => { if (year > 1) { year -= 1; render(); } } });
    if (year <= 1) previous.setAttribute('disabled', 'true');
    const next = btn('Folgjahr', { id: uid + '-btn-year-next', onClick: () => { if (year < 9999) { year += 1; render(); } } });
    if (year >= 9999) next.setAttribute('disabled', 'true');
    nav.append(previous, node('strong', { id: uid + '-year-label' }, String(year)), next);
    out.push(nav);

    let plan = null;
    let annual = null;
    try {
      plan = computeYearPlan(root, year);
      annual = computeAnnualItems(root, year);
    } catch (cause) {
      out.push(node('h2', {}, 'Jahr'));
      out.push(node('div', { class: 'notice', 'data-kind': 'error', role: 'alert' },
        'Der Jahresplan konnte nicht berechnet werden. Die Daten sind unverändert. ' + (cause instanceof Error ? cause.message : String(cause))));
      return out;
    }

    const totals = plan.yearTotals;
    const summary = node('section', { class: 'card stack', 'aria-labelledby': uid + '-h-year' });
    summary.append(node('h2', { id: uid + '-h-year' }, 'Jahresplan ' + year));
    const kpis = node('dl', { class: 'vm-kpis', 'aria-label': 'Kennzahlen ' + year });
    const addKpi = (label, value, note, state) => {
      const item = node('div', { class: 'vm-kpi', 'data-state': state || null });
      item.append(node('dt', {}, label));
      item.append(node('dd', {}, node('span', { class: 'vm-kpi-value' }, value), node('div', { class: 'vm-kpi-note' }, note)));
      kpis.append(item);
    };
    addKpi('Zur Verfügung', totals.availableCents === null ? 'nicht festgelegt' : euroText(totals.availableCents),
      totals.availableMonths + ' von 12 Monaten mit Betrag', totals.availableCents === null ? 'none' : null);
    addKpi('Verplant', euroText(totals.plannedCents), totals.monthsPlanned + ' Monate mit Posten');
    addKpi('Noch nicht verplant', totals.unallocatedCents === null ? '–' : euroText(totals.unallocatedCents),
      totals.monthsUnder + ' Monate unterplantet', totals.unallocatedCents === null ? 'none' : (totals.unallocatedCents < 0 ? 'over' : 'free'));
    addKpi('Überplant', euroText(totals.overplannedCents), totals.monthsOver + ' Monate überplantet', totals.overplannedCents > 0 ? 'over' : 'none');
    summary.append(kpis);
    if (plan.warnings.length) {
      const box = node('div', { class: 'notice', 'data-kind': 'warn', role: 'status' });
      box.append(node('strong', {}, 'Hinweise zur Jahresplanung'));
      const list = node('ul', {});
      for (const warning of plan.warnings) list.append(node('li', {}, warning.message));
      box.append(list);
      summary.append(box);
    }
    out.push(summary);

    const scroller = node('div', { class: 'vm-scroll', role: 'region', 'aria-label': 'Jahresplan je Bereich und Monat, waagerecht scrollbar', tabindex: '0' });
    const table = node('table', { class: 'vm-matrix' });
    table.append(node('caption', { class: 'vh' }, 'Geplant, Ist und Rest je Bereich und Monat im Jahr ' + year + '. Beträge in Euro.'));
    const head = node('tr', {});
    head.append(node('th', { scope: 'col' }, 'Bereich'));
    for (const value of plan.months) head.append(node('th', { scope: 'col', class: 'vm-num' }, monthShort(value)));
    head.append(node('th', { scope: 'col', class: 'vm-num' }, 'Summe'));
    table.append(node('thead', {}, head));
    const body = node('tbody', {});
    for (const area of plan.areas) {
      const tr = node('tr', {});
      tr.append(node('th', { scope: 'row' }, area.name, node('div', { class: 'muted' }, AREA_KIND_LABELS[area.kind] || '')));
      for (const cell of area.cells) {
        tr.append(node('td', { class: 'vm-num', 'data-current': cell.month === month ? 'true' : null }, node('div', { class: 'vm-cell-lines' },
          node('span', {}, node('span', { class: 'k' }, 'Geplant'), euroText(cell.plannedCents)),
          node('span', {}, node('span', { class: 'k' }, 'Ist'), cell.actualCents === null ? 'kein Beleg' : euroText(cell.actualCents)),
          node('span', {}, node('span', { class: 'k' }, 'Rest'), cell.restCents === null ? '–' : euroText(cell.restCents)))));
      }
      tr.append(node('td', { class: 'vm-num' }, euroText(area.totals.plannedCents)));
      body.append(tr);
    }
    table.append(body);
    const foot = node('tfoot', {});
    const footRow = (label, render1, sumNode) => {
      const tr = node('tr', {});
      tr.append(node('th', { scope: 'row', 'data-sum': 'true' }, label));
      for (const total of plan.monthTotals) tr.append(node('td', { class: 'vm-num', 'data-current': total.month === month ? 'true' : null }, render1(total)));
      tr.append(node('td', { class: 'vm-num' }, sumNode));
      foot.append(tr);
    };
    footRow('Zur Verfügung', (total) => (total.availableCents === null ? node('span', { class: 'muted' }, 'nicht festgelegt') : euroText(total.availableCents)),
      totals.availableCents === null ? '–' : euroText(totals.availableCents));
    footRow('Verplant', (total) => euroText(total.plannedCents), euroText(totals.plannedCents));
    footRow('Noch nicht verplant', (total) => (total.unallocatedCents === null ? '–' : euroText(total.unallocatedCents)),
      totals.unallocatedCents === null ? '–' : euroText(totals.unallocatedCents));
    table.append(foot);
    scroller.append(table);
    out.push(scroller);

    const annualCard = node('section', { class: 'card stack', 'aria-labelledby': uid + '-h-annual' });
    annualCard.append(node('h2', { id: uid + '-h-annual' }, 'Jahreskosten und Rücklagen'));
    if (!annual.items.length) {
      annualCard.append(node('p', { class: 'muted' },
        'Für dieses Jahr sind keine jährlich wiederkehrenden Kosten erfasst. Eine wiederkehrende Buchung mit jährlichem Rhythmus erscheint dann hier.'));
    } else {
      const annualTable = node('table', {});
      annualTable.append(node('caption', { class: 'vh' }, 'Jahreskosten im Jahr ' + year + '. Beträge in Euro.'));
      const annualHead = node('tr', {});
      annualHead.append(node('th', { scope: 'col' }, 'Posten'));
      annualHead.append(node('th', { scope: 'col' }, 'Rhythmus'));
      annualHead.append(node('th', { scope: 'col', class: 'vm-num' }, 'Jahresbetrag'));
      annualHead.append(node('th', { scope: 'col' }, 'Fälligkeiten'));
      annualHead.append(node('th', { scope: 'col', class: 'vm-num' }, 'Rücklage je Monat'));
      annualTable.append(node('thead', {}, annualHead));
      const annualBody = node('tbody', {});
      for (const item of annual.items) {
        const tr = node('tr', {});
        tr.append(node('td', {}, item.label));
        tr.append(node('td', {}, item.periodLabel));
        tr.append(node('td', { class: 'vm-num' }, euroText(item.annualCents)));
        tr.append(node('td', {}, item.dueMonths.length ? item.dueMonths.map(monthShort).join(', ') : 'keine'));
        tr.append(node('td', { class: 'vm-num' }, euroText(item.reserveBaseCents)));
        annualBody.append(tr);
      }
      annualTable.append(annualBody);
      annualCard.append(node('div', { class: 'vm-scroll', role: 'region', 'aria-label': 'Jahreskosten, waagerecht scrollbar', tabindex: '0' }, annualTable));
      annualCard.append(node('h3', {}, 'Rücklagen-Verlauf'));
      const timelineTable = node('table', {});
      timelineTable.append(node('caption', { class: 'vh' }, 'Rücklagen-Verlauf im Jahr ' + year + '. Beträge in Euro.'));
      const timelineHead = node('tr', {});
      timelineHead.append(node('th', { scope: 'col' }, 'Monat'));
      timelineHead.append(node('th', { scope: 'col', class: 'vm-num' }, 'Rücklage'));
      timelineHead.append(node('th', { scope: 'col', class: 'vm-num' }, 'Fälligung'));
      timelineHead.append(node('th', { scope: 'col', class: 'vm-num' }, 'Stand'));
      timelineHead.append(node('th', { scope: 'col', class: 'vm-num' }, 'Fehlbetrag'));
      timelineTable.append(node('thead', {}, timelineHead));
      const timelineBody = node('tbody', {});
      for (const step of annual.totals.timeline) {
        const tr = node('tr', {});
        tr.append(node('th', { scope: 'row' }, monthShort(step.month)));
        tr.append(node('td', { class: 'vm-num' }, euroText(step.contributionCents)));
        tr.append(node('td', { class: 'vm-num' }, euroText(step.dueCents)));
        tr.append(node('td', { class: 'vm-num' }, euroText(step.balanceCents)));
        tr.append(node('td', { class: 'vm-num' }, step.underfunded
          ? node('span', { class: 'vm-status', 'data-state': 'over' }, hidden('✕'), 'Fehlbetrag ' + euroText(step.shortfallCents))
          : '–'));
        timelineBody.append(tr);
      }
      timelineTable.append(timelineBody);
      annualCard.append(node('div', { class: 'vm-scroll', role: 'region', 'aria-label': 'Rücklagen-Verlauf, waagerecht scrollbar', tabindex: '0' }, timelineTable));
    }
    out.push(annualCard);

    const planCard = node('section', { class: 'card stack', 'aria-labelledby': uid + '-h-yearplan' });
    planCard.append(node('h2', { id: uid + '-h-yearplan' }, 'Jahr aus Monat planen'));
    planCard.append(node('p', { class: 'muted' }, 'Kopiert die Posten aus ' + monthLong(month) + ' in die Monate des Jahres ' + year
      + ', für die ein Betrag zur Verfügung steht. Monate mit vorhandenen Posten werden nicht überschrieben. Es wird nichts gebucht.'));
    const modes = node('fieldset', { class: 'vm-modes' }, node('legend', {}, 'Modus'));
    const copyRadio = node('input', { type: 'radio', name: uid + '-yearmode', id: uid + '-yearmode-copy', value: 'copy', checked: yearMode === 'copy' ? 'true' : null });
    copyRadio.addEventListener('change', () => { if (copyRadio.checked) { yearMode = 'copy'; render(); } });
    modes.append(node('label', { for: uid + '-yearmode-copy' }, copyRadio, 'Gleiche Beträge'));
    const shareRadio = node('input', { type: 'radio', name: uid + '-yearmode', id: uid + '-yearmode-share', value: 'reserve-share', checked: yearMode === 'reserve-share' ? 'true' : null });
    shareRadio.addEventListener('change', () => { if (shareRadio.checked) { yearMode = 'reserve-share'; render(); } });
    modes.append(node('label', { for: uid + '-yearmode-share' }, shareRadio, 'Anteile am Betrag zur Verfügung'));
    planCard.append(modes);
    const oneOff = node('input', { type: 'checkbox', id: uid + '-year-oneoff' });
    oneOff.checked = yearIncludeOneOff;
    oneOff.addEventListener('change', () => { yearIncludeOneOff = oneOff.checked; });
    planCard.append(node('label', { for: uid + '-year-oneoff' }, oneOff, 'Einmal-Posten mitkopieren'));
    planCard.append(btn('Jahr aus Monat planen', { class: 'primary', id: uid + '-btn-year-plan', onClick: () => runYearPlan() }));
    out.push(planCard);

    return out;
  }

  async function runYearPlan() {
    const result = planYearFromMonth(data(), month, year, { mode: yearMode, includeOneOff: yearIncludeOneOff });
    if (!result.ok) {
      failure = { message: result.error };
      ctx.notify(result.error, 'error');
      render();
      return;
    }
    const message = result.copiedCount + ' Posten in ' + result.filled.length + ' Monaten geplant.';
    await applyResult(result, message);
  }

  render();

  return function cleanup() {
    disposed = true;
  };
}
