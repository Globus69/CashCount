import { computePlanningAids } from '../core/analytics.mjs';
import { calculateBudgetHistory, calculateBudgetMonth, copyBudgetPlan, copyBudgetTemplate, nextMonth } from '../core/budgets.mjs';
import { computeDistribution } from '../core/distribution.mjs';
import { isCalendarMonth } from '../core/model.mjs';

const euro = cents => {
  const value = BigInt(cents), absolute = value < 0n ? -value : value;
  const whole = new Intl.NumberFormat('de-DE').format(absolute / 100n);
  return `${value < 0n ? '-' : ''}${whole},${String(absolute % 100n).padStart(2, '0')} €`;
};
const labelMonth = month => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`));
const modes = { off: 'Aus: kein Übertrag', positive: 'Nur positiver Rest aus dem Vormonat', signed: 'Rest und Fehlbetrag aus dem Vormonat' };

export function parseEuro(value) {
  const raw = String(value).trim();
  if (!/^(?:0|[1-9]\d*)(?:,\d{1,2})?$/.test(raw)) throw new Error('Bitte einen nichtnegativen Eurobetrag mit höchstens zwei Nachkommastellen eingeben.');
  const [whole, fraction = ''] = raw.split(',');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Der Betrag ist zu groß.');
  return Number(cents);
}

const previousMonth = month => {
  const year = Number(month.slice(0, 4)), number = Number(month.slice(5));
  if (month === '0001-01') return null;
  return number === 1 ? `${String(year - 1).padStart(4, '0')}-12` : `${month.slice(0, 5)}${String(number - 1).padStart(2, '0')}`;
};
const clone = value => structuredClone(value);
const leafCategories = data => {
  const parents = new Set(data.ledger.categories.map(category => category.parentId).filter(Boolean));
  return data.ledger.categories.filter(category => (category.type === 'expense' || category.type === 'both') && !parents.has(category.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
};
const categoryName = (category, data) => {
  const parent = data.ledger.categories.find(item => item.id === category.parentId);
  return parent ? `${parent.name} / ${category.name}` : category.name;
};
const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const append = (parent, ...children) => { children.forEach(child => parent.append(child)); return parent; };
const button = (text, action) => {
  const node = element('button', text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
};
const field = (label, value, placeholder = 'z. B. 100,00') => {
  const wrapper = element('label');
  const caption = element('span', label);
  const input = element('input');
  input.type = 'text'; input.inputMode = 'decimal'; input.value = value; input.placeholder = placeholder;
  append(wrapper, caption, input);
  return { wrapper, input };
};
const amountValue = cents => cents === null || cents === undefined ? '' : `${Math.trunc(cents / 100)},${String(cents % 100).padStart(2, '0')}`;
const readPlan = (limitInput, categoryInputs, month) => {
  const limitCents = limitInput.value.trim() === '' ? null : parseEuro(limitInput.value);
  const categoryLimits = [];
  let assigned = 0;
  for (const [categoryId, input] of categoryInputs) {
    if (input.value.trim() === '') continue;
    const cents = parseEuro(input.value);
    assigned += cents;
    if (!Number.isSafeInteger(assigned)) throw new Error('Die Summe der Kategorielimits ist zu groß.');
    categoryLimits.push({ categoryId, limitCents: cents });
  }
  if (limitCents !== null && assigned > limitCents) throw new Error('Kategorielimits überschreiten das Gesamtlimit.');
  return { month, limitCents, categoryLimits };
};

const postenText = count => count === 1 ? '1 Posten' : `${count} Posten`;
/** Von der Verteilung verplante Summe und Anzahl der Posten eines Monats (lesend, Rechenlogik in core/distribution.mjs). */
export function plannedByDistribution(data, month) {
  try {
    const distribution = computeDistribution(data, month);
    return { cents: distribution.allocatedCents, count: distribution.areas.reduce((sum, area) => sum + area.allocations.length, 0) };
  } catch { return { cents: 0, count: 0 }; }
}
/**
 * Prüft ein neues Gesamtlimit gegen die Posten der Verteilung. Liefert eine deutsche Meldung oder null.
 * `subject` leitet den Satz bei zu niedrigem Limit ein, `actionNull` bei fehlendem Limit.
 */
export function limitConflict(data, month, limitCents, subject, actionNull) {
  const planned = plannedByDistribution(data, month);
  if (planned.count === 0) return null;
  const where = `in der Verteilung für ${labelMonth(month)}`;
  if (limitCents === null || limitCents === undefined) {
    return `${actionNull} ist nicht möglich: ${where} sind ${postenText(planned.count)} mit ${euro(planned.cents)} geplant, und Posten brauchen ein Gesamtlimit („zur Verfügung“). Bitte zuerst im Screen „Verteilung“ die Posten entfernen.`;
  }
  if (limitCents >= planned.cents) return null;
  return `${subject} (${euro(limitCents)}) liegt um ${euro(planned.cents - limitCents)} unter der Summe der Posten ${where}: ${euro(planned.cents)} in ${postenText(planned.count)}. Bitte das Gesamtlimit auf mindestens ${euro(planned.cents)} setzen oder die Posten im Screen „Verteilung“ verringern.`;
}
const guardLimit = (data, month, limitCents, subject, actionNull) => {
  const message = limitConflict(data, month, limitCents, subject, actionNull);
  if (message) throw Object.assign(new Error(message), { target: 'limit' });
};

/** A WebKit screen. Persistence and normalization belong exclusively to the shell. */
export function mount(container, ctx) {
  let selectedMonth = ctx.today().slice(0, 7);
  if (!isCalendarMonth(selectedMonth)) throw new Error('today() muss einen gültigen lokalen Kalendertag liefern.');
  let selectedTemplateId = '';
  let error = '';
  let errorTarget = null;
  let busy = false;
  let disposed = false;
  let drafts = new Map(); const draftScopes = new Map(); let draftScope = `${selectedMonth}|${selectedTemplateId}`; let skipCapture = false;
  const discard = () => { drafts.clear(); skipCapture = true; error = ''; render(); };

  const save = async (change, message) => {
    if (busy) return;
    busy = true;
    try {
      const next = clone(ctx.getData());
      change(next);
      await ctx.updateData(next);
      drafts.clear(); skipCapture = true; error = ''; errorTarget = null;
      ctx.notify(message, 'success');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      errorTarget = cause?.target ? { text: error, target: cause.target } : null;
      ctx.notify(error, 'error');
    } finally { busy = false; if (!disposed) render(); }
  };

  const render = () => {
    if (disposed) return;
    const data = ctx.getData();
    const plan = data.budget.months.find(item => item.month === selectedMonth);
    const carryover = data.budget.carryovers.find(item => item.month === selectedMonth);
    const categories = leafCategories(data);
    const history = calculateBudgetHistory({ months: data.budget.months, carryovers: data.budget.carryovers, transactions: data.ledger.transactions });
    const previous = history.find(item => item.month === previousMonth(selectedMonth)) ?? null;
    const actual = history.find(item => item.month === selectedMonth) ?? calculateBudgetMonth({ month: selectedMonth, transactions: data.ledger.transactions, carryover, previous });
    const root = element('section', undefined, 'budgets-screen');
    const heading = element('h2', 'Monatsbudgets', 'screen-title');
    const intro = element('p', 'Soll/Ist-Plan für gebuchte Ausgaben. Planreste sind keine Kontostände; es wird keine Zahlung ausgelöst.');
    append(root, heading, intro);
    if (error) { const message = element('p', error, 'form-error'); message.setAttribute('role', 'alert'); append(root, message); }

    const nav = element('nav'); nav.setAttribute('aria-label', 'Monat wählen');
    const back = button('← Vormonat', () => { const month = previousMonth(selectedMonth); if (month) { selectedMonth = month; error = ''; render(); } });
    back.disabled = previousMonth(selectedMonth) === null;
    const forward = button('Folgemonat →', () => { try { selectedMonth = nextMonth(selectedMonth); error = ''; render(); } catch { /* upper calendar boundary */ } });
    forward.disabled = selectedMonth === '9999-12';
    const monthInput = element('input'); monthInput.type = 'month'; monthInput.value = selectedMonth; monthInput.setAttribute('aria-label', 'Monat direkt wählen');
    monthInput.addEventListener('change', () => {
      if (isCalendarMonth(monthInput.value)) { selectedMonth = monthInput.value; error = ''; }
      else error = 'Bitte einen gültigen Monat wählen.';
      render();
    });
    append(nav, back, element('strong', labelMonth(selectedMonth)), monthInput, forward);
    append(root, nav);

    const summary = element('section'); append(summary, element('h2', 'Soll, Ist und Rest'));
    const list = element('dl');
    const metric = (name, value) => append(list, element('dt', name), element('dd', value));
    metric('Gesamtlimit', actual.limitCents === null ? 'Kein Gesamtlimit' : euro(actual.limitCents));
    metric('Übertrag in diesen Monat', `${euro(actual.carryInCents)} · ${modes[actual.carryoverMode]}`);
    metric('Ausgaben Ist (brutto, alle Kategorien und Konten)', euro(actual.grossActualCents));
    metric('Planrest', actual.restCents === null ? 'Ohne Gesamtlimit nicht berechenbar' : euro(actual.restCents));
    metric('Überschreitung', actual.exceededCents === null ? 'Ohne Gesamtlimit nicht berechenbar' : actual.exceededCents > 0 ? euro(actual.exceededCents) : 'Keine');
    append(summary, list);
    const planned = plannedByDistribution(data, selectedMonth);
    if (planned.count > 0) append(summary, element('p', `Von der Verteilung verplant: ${euro(planned.cents)} (${postenText(planned.count)}). Änderungen im Screen „Verteilung“.`, 'budgets-hint'));
    append(root, summary);

    const editor = element('section'); append(editor, element('h2', `Monatsplan · ${labelMonth(selectedMonth)}`));
    if (!plan) append(editor, element('p', 'Für diesen Monat ist noch kein Plan gespeichert. Ein neuer Monat übernimmt nichts automatisch.'));
    const limit = field('Gesamtlimit in Euro (leer = kein Limit; 0 = echtes Nulllimit)', amountValue(plan?.limitCents));
    append(editor, limit.wrapper);
    const categoryInputs = new Map();
    const categoryList = element('div'); append(categoryList, element('h3', 'Blattkategorien · Teil des Gesamtlimits'));
    for (const category of categories) {
      const saved = plan?.categoryLimits.find(item => item.categoryId === category.id);
      const input = field(`${categoryName(category, data)} · Limit in Euro (leer = kein Kategorielimit)`, amountValue(saved?.limitCents));
      categoryInputs.set(category.id, input.input);
      const value = actual.categories[category.id];
      const status = saved ? `Ist ${euro(value?.actualCents ?? 0)} · Rest ${euro(value?.restCents ?? saved.limitCents)}${value?.exceededCents ? ` · Überschreitung ${euro(value.exceededCents)}` : ''}` : `Ist ${euro(value?.actualCents ?? 0)} · kein Kategorielimit`;
      append(categoryList, input.wrapper, element('p', status));
    }
    append(editor, categoryList);
    const limitTarget = errorTarget?.text === error ? errorTarget.target : null;
    if (error && (limitTarget === 'limit' || (!limitTarget && /Kategorielimits|Gesamtlimit|Betrag|groß/.test(error)))) {
      const affected = limitTarget === 'limit' ? limit.input : /Kategorielimits/.test(error) ? [...categoryInputs.values()].find(input => input.value.trim()) ?? limit.input : limit.input;
      affected.setAttribute('aria-invalid', 'true'); affected.setAttribute('aria-describedby', 'budget-field-error');
      const detail = element('p', error, 'form-error'); detail.id = 'budget-field-error'; append(editor, detail);
    }
    append(editor, button('Monatsplan speichern', () => save(next => {
      const record = readPlan(limit.input, categoryInputs, selectedMonth);
      guardLimit(next, selectedMonth, record.limitCents, 'Das Gesamtlimit', 'Ein leeres Gesamtlimit');
      if (plan?.templateId) record.templateId = plan.templateId;
      next.budget.months = next.budget.months.filter(item => item.month !== selectedMonth).concat(record);
    }, 'Monatsplan gespeichert.')));
    append(editor, button('Gesamtlimit entfernen', () => save(next => {
      guardLimit(next, selectedMonth, null, '', 'Das Gesamtlimit zu entfernen');
      const row = next.budget.months.find(item => item.month === selectedMonth);
      if (row) row.limitCents = null;
      else next.budget.months.push({ month: selectedMonth, limitCents: null, categoryLimits: [] });
    }, 'Gesamtlimit entfernt; Kategorielimits bleiben erhalten.')));
    if (plan) append(editor, button('Monatsplan löschen', () => save(next => {
      guardLimit(next, selectedMonth, null, '', 'Den Monatsplan zu löschen');
      next.budget.months = next.budget.months.filter(item => item.month !== selectedMonth);
    }, 'Monatsplan gelöscht.')));
    const sourceMonth = previousMonth(selectedMonth);
    const source = data.budget.months.find(item => item.month === sourceMonth);
    if (source) append(editor, button(`Vormonat ${labelMonth(sourceMonth)} ausdrücklich kopieren`, () => save(next => {
      const copied = copyBudgetPlan(source, selectedMonth);
      guardLimit(next, selectedMonth, copied.limitCents, `Das Gesamtlimit des Vormonatsplans ${labelMonth(sourceMonth)}`, 'Das Kopieren eines Vormonatsplans ohne Gesamtlimit');
      next.budget.months = next.budget.months.filter(item => item.month !== selectedMonth).concat(copied);
    }, 'Vormonatsplan kopiert.')));
    append(root, editor);

    const rollover = element('section'); append(rollover, element('h2', 'Übertrag in diesen Monat'));
    append(rollover, element('p', 'Ein Übertrag verändert nur den Planrest, niemals Konten oder Buchungen. Ohne direkt benachbarten Vormonatsplan beträgt er 0 €.'));
    const choice = element('select'); choice.setAttribute('aria-label', 'Übertragsregel');
    for (const [value, label] of Object.entries(modes)) { const option = element('option', label); option.value = value; choice.append(option); }
    choice.value = carryover?.mode ?? 'off';
    append(rollover, choice, button('Übertragsregel speichern', () => save(next => {
      next.budget.carryovers = next.budget.carryovers.filter(item => item.month !== selectedMonth);
      if (choice.value !== 'off') next.budget.carryovers.push({ month: selectedMonth, mode: choice.value });
    }, 'Übertragsregel gespeichert.')));
    append(root, rollover);

    const templates = element('section'); append(templates, element('h2', 'Monatsvorlagen'));
    const templateSelect = element('select'); templateSelect.setAttribute('aria-label', 'Vorlage wählen');
    const empty = element('option', 'Neue Vorlage'); empty.value = ''; templateSelect.append(empty);
    for (const row of data.budget.templates) { const option = element('option', row.name); option.value = row.id; templateSelect.append(option); }
    if (!data.budget.templates.some(item => item.id === selectedTemplateId)) selectedTemplateId = '';
    templateSelect.value = selectedTemplateId;
    templateSelect.addEventListener('change', () => { selectedTemplateId = templateSelect.value; render(); });
    append(templates, templateSelect);
    const chosen = data.budget.templates.find(item => item.id === selectedTemplateId);
    const name = field('Vorlagenname', chosen?.name ?? '', 'z. B. Standardmonat');
    const templateLimit = field('Gesamtlimit der Vorlage in Euro (leer = kein Limit)', amountValue(chosen?.limitCents));
    append(templates, name.wrapper, templateLimit.wrapper);
    if (error && /Vorlagenname/.test(error)) { name.input.setAttribute('aria-invalid', 'true'); name.input.setAttribute('aria-describedby', 'template-name-error'); const detail = element('p', error, 'form-error'); detail.id = 'template-name-error'; append(templates, detail); }
    const templateInputs = new Map();
    for (const category of categories) {
      const saved = chosen?.categoryLimits.find(item => item.categoryId === category.id);
      const input = field(`${categoryName(category, data)} · Vorlagenlimit in Euro (leer = kein Limit)`, amountValue(saved?.limitCents));
      templateInputs.set(category.id, input.input); append(templates, input.wrapper);
    }
    append(templates, button(chosen ? 'Vorlage ändern' : 'Vorlage anlegen', () => save(next => {
      const title = name.input.value.trim();
      if (!title) throw new Error('Bitte einen Vorlagennamen eingeben.');
      if (next.budget.templates.some(item => item.name === title && item.id !== selectedTemplateId)) throw new Error('Dieser Vorlagenname ist bereits vergeben.');
      const record = readPlan(templateLimit.input, templateInputs, selectedMonth);
      const id = selectedTemplateId || `template-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
      next.budget.templates = next.budget.templates.filter(item => item.id !== id).concat({ id, name: title, limitCents: record.limitCents, categoryLimits: record.categoryLimits });
      selectedTemplateId = id;
    }, 'Vorlage gespeichert.')));
    if (chosen) {
      append(templates, button('Vorlage auf diesen Monat anwenden', () => save(next => {
        const applied = copyBudgetTemplate(chosen, selectedMonth);
        guardLimit(next, selectedMonth, applied.limitCents, `Das Gesamtlimit der Vorlage „${chosen.name}“`, `Das Anwenden der Vorlage „${chosen.name}“ ohne Gesamtlimit`);
        next.budget.months = next.budget.months.filter(item => item.month !== selectedMonth).concat(applied);
      }, 'Vorlage ausdrücklich auf den Monat angewendet.')));
      append(templates, button('Vorlage löschen', () => save(next => {
        next.budget.templates = next.budget.templates.filter(item => item.id !== selectedTemplateId);
        for (const row of next.budget.months) if (row.templateId === selectedTemplateId) delete row.templateId;
        selectedTemplateId = '';
      }, 'Vorlage gelöscht; Monatspläne bleiben erhalten.')));
    }
    append(templates, button('Ungespeicherte Eingaben verwerfen', discard));
    append(root, templates);

    const past = element('section'); append(past, element('h2', 'Historie der gespeicherten Monatspläne'));
    if (history.length === 0) append(past, element('p', 'Noch keine Monatspläne.'));
    for (const row of history.slice().reverse()) {
      const item = button(`${labelMonth(row.month)} · Limit ${row.limitCents === null ? 'keins' : euro(row.limitCents)} · Ist ${euro(row.grossActualCents)} · Rest ${row.restCents === null ? 'ohne Limit' : euro(row.restCents)}`, () => { selectedMonth = row.month; render(); });
      append(past, item);
    }
    append(root, past);

    const aids = computePlanningAids(data, { asOfDate: ctx.today(), month: selectedMonth });
    const aidSection = element('section', undefined, 'budget-aid-card');
    append(aidSection, element('h2', 'Planungshilfe: Richtwerte aus bisherigen Monaten'));
    const histCount = aids.monthlyAverages.activeMonths.length;
    if (!histCount) {
      append(aidSection, element('p', 'Noch keine gebuchten Ausgaben bis zu diesem Monat für Richtwerte vorhanden.'));
    } else {
      append(aidSection, element('p', `Durchschnitt über ${histCount} aktive Monate (${aids.monthlyAverages.activeMonths.join(', ')}): Ausgaben ${euro(aids.monthlyAverages.averageExpenseCents)} · Einnahmen ${euro(aids.monthlyAverages.averageIncomeCents)}.`));
      if (aids.monthlyAverages.categorySuggestions.length) {
        const list = element('ul');
        for (const row of aids.monthlyAverages.categorySuggestions) {
          append(list, element('li', `${row.name}: Ø ${euro(row.averageExpenseCents)}`));
        }
        append(aidSection, list);
      }
      append(aidSection, button('Richtwerte in Monatsplan-Felder übernehmen', () => {
        limit.input.value = amountValue(aids.monthlyAverages.suggestedTotalLimitCents);
        limit.input.dispatchEvent?.(new Event('input'));
        for (const row of aids.monthlyAverages.categorySuggestions) {
          const input = categoryInputs.get(row.categoryId);
          if (input) {
            input.value = amountValue(row.averageExpenseCents);
            input.dispatchEvent?.(new Event('input'));
          }
        }
        captureInputs(root, drafts);
        ctx.notify('Richtwerte in die Eingabefelder übernommen (noch nicht gespeichert).');
      }));
    }
    append(root, aidSection);
    if (!skipCapture) captureInputs(container, drafts);
    const nextScope = `${selectedMonth}|${selectedTemplateId}`;
    draftScopes.set(draftScope, drafts);
    if (nextScope !== draftScope) { drafts = draftScopes.get(nextScope) ?? new Map(); draftScope = nextScope; }
    preserveInputs(container, root, drafts, true); skipCapture = false;
    container.replaceChildren(root);
  };

  const unsubscribe = ctx.subscribe(() => render());
  render();
  return () => { disposed = true; unsubscribe?.(); container.replaceChildren(); };
}

function preserveInputs(container, root, drafts, skipCapture) {
  if (!skipCapture) captureInputs(container, drafts);
  let i = 0;
  const visit = node => {
    if (['input', 'select'].includes(node.tagName?.toLowerCase?.())) {
      const key = String(i++);
      if (drafts.has(key)) { if (node.type === 'checkbox') node.checked = drafts.get(key); else node.value = drafts.get(key); }
      const remember = () => drafts.set(key, node.type === 'checkbox' ? node.checked : node.value);
      node.addEventListener('input', remember); node.addEventListener('change', remember);
    }
    for (const child of node.children ?? []) visit(child);
  }; visit(root);
}
function captureInputs(container, drafts) {
  let i = 0;
  const visit = node => {
    if (['input', 'select'].includes(node.tagName?.toLowerCase?.())) drafts.set(String(i++), node.type === 'checkbox' ? node.checked : node.value);
    for (const child of node.children ?? []) visit(child);
  }; visit(container);
}
