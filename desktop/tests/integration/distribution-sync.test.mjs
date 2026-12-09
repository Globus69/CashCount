// Sync-Verträglichkeit der Verteilungsmatrix (budget.areas[] / budget.allocations[]).
// Ausschließlich erfundene Daten und ein In-Memory-Transport; kein Netz, keine echten Dateien.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createEmptyDesktopData, normalizeDesktopData } from '../../core/model.mjs';
import { parseLegacyBackup } from '../../core/persistence.mjs';
import { BUDGET_FILE, LEDGER_FILE, budgetPart, createSyncClient, fingerprint } from '../../core/sync.mjs';

const ID = Object.freeze({
  giro: 'mx-acc-giro', rent: 'mx-cat-rent', food: 'mx-cat-food', income: 'mx-cat-income',
  txRent: 'mx-tx-rent', txFood: 'mx-tx-food', txSalary: 'mx-tx-salary', txExtra: 'mx-tx-extra',
  rule: 'mx-rec-rent', goal: 'mx-goal-trip', bucket: 'mx-env-food',
  aReserve: 'mx-area-reserve', aFixed: 'mx-area-fixed', aRecurring: 'mx-area-recurring',
  aVariable: 'mx-area-variable', aEnvelope: 'mx-area-envelope',
  l1: 'mx-alloc-1', l2: 'mx-alloc-2', l3: 'mx-alloc-3', l4: 'mx-alloc-4', l5: 'mx-alloc-5',
});
const MONTH = '2026-04';

const mobileLedger = () => ({
  meta: { app: 'CashCount', version: 2, exportDate: '2026-04-20T09:00:00.000Z' },
  settings: { defaultAccountId: ID.giro, currency: 'EUR', locale: 'de-DE' },
  accounts: [{ id: ID.giro, name: 'Test Giro', startBalanceCents: 300000, order: 10, archived: false }],
  categories: [
    { id: ID.rent, name: 'Miete', type: 'expense' },
    { id: ID.food, name: 'Lebensmittel', type: 'expense' },
    { id: ID.income, name: 'Einnahmen', type: 'income' },
  ],
  transactions: [
    { id: ID.txRent, date: '2026-04-01', type: 'expense', amountCents: 40000, accountId: ID.giro, categoryId: ID.rent, recurringId: ID.rule },
    { id: ID.txFood, date: '2026-04-06', type: 'expense', amountCents: 12000, accountId: ID.giro, categoryId: ID.food },
    { id: ID.txSalary, date: '2026-04-02', type: 'income', amountCents: 250000, accountId: ID.giro, categoryId: ID.income },
  ],
  transfers: [],
  recurring: [{ id: ID.rule, type: 'expense', amountCents: 40000, accountId: ID.giro, categoryId: ID.rent, interval: 'monthly', anchorDay: 1, startDate: '2026-01-01', active: true }],
});

// Basisstand ohne Matrix (so sah ein Desktop vor dem Update aus).
function baseRoot() {
  const root = parseLegacyBackup(mobileLedger());
  root.goals = [{ id: ID.goal, name: 'Reise', targetCents: 120000, monthlyContributionCents: 10000 }];
  root.envelopes = {
    settings: { fundingAccountIds: [ID.giro], overdraft: 'reject' },
    buckets: [{ id: ID.bucket, name: 'Haushalt-Umschlag', categoryIds: [ID.food], archived: false }],
    allocations: [{ id: 'mx-env-alloc', month: MONTH, bucketId: ID.bucket, amountCents: 20000 }],
  };
  root.budget = { ...root.budget, months: [{ month: MONTH, limitCents: 100000, categoryLimits: [] }] };
  return normalizeDesktopData(root);
}

const areas = () => [
  { id: ID.aReserve, name: 'Rücklagen', kind: 'reserve', order: 0 },
  { id: ID.aFixed, name: 'Fixkosten', kind: 'fixed', order: 1 },
  { id: ID.aRecurring, name: 'Wiederkehrend', kind: 'recurring', order: 2 },
  { id: ID.aVariable, name: 'Variabel', kind: 'variable' },
  { id: ID.aEnvelope, name: 'Umschläge', kind: 'envelope', order: 4 },
];
const allocations = () => [
  { id: ID.l1, month: MONTH, areaId: ID.aFixed, label: 'Miete (Plan)', amountCents: 40000, priority: 'must', costType: 'fixed', categoryId: ID.rent },
  { id: ID.l2, month: MONTH, areaId: ID.aReserve, label: 'Reise-Rücklage für Größeres', amountCents: 10000, priority: 'should', goalId: ID.goal },
  { id: ID.l3, month: MONTH, areaId: ID.aEnvelope, label: 'Haushalt', amountCents: 15000, priority: 'could', bucketId: ID.bucket },
  { id: ID.l4, month: MONTH, areaId: ID.aRecurring, label: 'Dauerauftrag Miete', amountCents: 5000, priority: 'must', recurringId: ID.rule },
  { id: ID.l5, month: MONTH, areaId: ID.aVariable, label: 'Freizeit', amountCents: 8000 },
];
function withMatrix(root, mutate = x => x) {
  const next = structuredClone(root);
  next.budget.areas = areas();
  next.budget.allocations = allocations();
  mutate(next);
  return normalizeDesktopData(next);
}

const sha = n => String(n).padStart(40, '0');
function fakeTransport() {
  const files = new Map();
  let seq = 1;
  return {
    calls: [], files, failNextWriteOf: null,
    setRaw(file, payload) { const s = sha(seq++); files.set(file, { sha: s, content: JSON.stringify(payload) }); return s; },
    async readFile(file) { this.calls.push({ op: 'read', file }); return files.get(file) ?? { missing: true }; },
    async writeFile(file, content, expectedSha) {
      this.calls.push({ op: 'write', file, expectedSha });
      if (this.failNextWriteOf === file) { this.failNextWriteOf = null; throw Object.assign(new Error('Netz'), { code: 'GITHUB_NETWORK' }); }
      if ((files.get(file)?.sha ?? null) !== expectedSha) throw Object.assign(new Error('CAS'), { code: 'GITHUB_CONFLICT' });
      const next = { sha: sha(seq++), content };
      files.set(file, next);
      return { sha: next.sha };
    },
    writes() { return this.calls.filter(c => c.op === 'write').map(c => c.file); },
    json(file) { return JSON.parse(files.get(file).content); },
  };
}

// Erster Push des matrixlosen Altstands; liefert Transport, Client und Checkpoint.
async function seeded() {
  const transport = fakeTransport();
  const client = createSyncClient(transport);
  const base = baseRoot();
  const inspected = await client.inspect(base);
  assert.equal(inspected.status, 'ready');
  const pushed = await client.push(base, inspected.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  return { transport, client, base, checkpoint: pushed.checkpoint };
}

// Altstand: so hat die Vorgängerversion den Budget-Hash gebildet (ohne areas/allocations).
const legacyBudgetPart = root => {
  const { areas, allocations: _alloc, ...legacyBudget } = root.budget;
  return { budget: legacyBudget, plans: root.plans, goals: root.goals, envelopes: root.envelopes, refunds: root.refunds, annotations: root.annotations ?? [] };
};

test('Hin- und Rückweg: areas/allocations reisen unverändert nur in der Budgetdatei, Ledger bleibt byte-identisch', async () => {
  const { transport, client, base, checkpoint } = await seeded();
  const ledgerBefore = structuredClone(transport.files.get(LEDGER_FILE));
  const budgetRevBefore = transport.json(BUDGET_FILE).revision;

  const planned = withMatrix(base);
  transport.calls.length = 0;
  const inspected = await client.inspect(planned, checkpoint);
  assert.equal(inspected.status, 'ready');
  assert.equal(inspected.localChanged, true);
  assert.equal(inspected.remoteChanged, false);
  const pushed = await client.push(planned, inspected.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');

  assert.deepEqual(transport.writes(), [BUDGET_FILE], 'nur die Budgetdatei wird geschrieben');
  assert.deepEqual(transport.files.get(LEDGER_FILE), ledgerBefore, 'mobiles cashcount-data.json unverändert');
  const ledgerText = transport.files.get(LEDGER_FILE).content;
  assert.ok(!/areas|allocations|"amountCents":15000/.test(ledgerText), 'keine Matrixfelder im mobilen Ledger');

  const remoteBudget = transport.json(BUDGET_FILE);
  assert.equal(remoteBudget.revision, budgetRevBefore + 1);
  assert.deepEqual(remoteBudget.budget.areas, areas());
  assert.deepEqual(remoteBudget.budget.allocations, allocations());
  assert.deepEqual(Object.keys(remoteBudget.budget.allocations[4]).sort(), ['amountCents', 'areaId', 'id', 'label', 'month'].sort(), 'optionale Felder werden nicht erfunden');

  // Rückweg: leerer zweiter Client holt exakt denselben Root.
  const other = createSyncClient(transport);
  const pulled = await other.pull(createEmptyDesktopData());
  assert.equal(pulled.status, 'pulled');
  assert.equal(JSON.stringify(pulled.data), JSON.stringify(planned));
  assert.deepEqual(pulled.data.budget.areas, areas());
  assert.deepEqual(pulled.data.budget.allocations, allocations());
  assert.deepEqual(pulled.data.ledger, base.ledger);

  // Nach dem Push ist alles synchron: ein erneuter Abgleich meldet keine Änderung.
  const again = await client.inspect(planned, pushed.checkpoint);
  assert.equal(again.status, 'ready');
  assert.equal(again.localChanged, false);
  assert.equal(again.remoteChanged, false);
});

test('Erster Push mit Matrix: Ledger ohne Matrixfelder, Budgetdatei mit Matrix, Rückweg identisch', async () => {
  const transport = fakeTransport();
  const client = createSyncClient(transport);
  const planned = withMatrix(baseRoot());
  const inspected = await client.inspect(planned);
  const pushed = await client.push(planned, inspected.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  assert.deepEqual(transport.writes(), [LEDGER_FILE, BUDGET_FILE]);
  const ledger = transport.json(LEDGER_FILE);
  assert.equal(ledger.meta.app, 'CashCount');
  assert.equal(ledger.meta.version, 2);
  assert.deepEqual(Object.keys(ledger).sort(), ['accounts', 'categories', 'meta', 'recurring', 'settings', 'transactions', 'transfers']);
  assert.equal(JSON.stringify(ledger).includes('Rücklagen'), false);
  const pulled = await createSyncClient(transport).pull(createEmptyDesktopData());
  assert.equal(JSON.stringify(pulled.data), JSON.stringify(planned));
});

test('Altstand: Remote ohne areas/allocations bleibt gültig und wird als [] geladen', async () => {
  const transport = fakeTransport();
  const base = baseRoot();
  const ledgerSha = transport.setRaw(LEDGER_FILE, mobileLedger());
  const { areas: _a, allocations: _l, ...legacyBudget } = base.budget;
  assert.equal('areas' in legacyBudget, false);
  transport.setRaw(BUDGET_FILE, {
    app: 'CashCountBudgetDesktop', version: 1, revision: 4, ledgerSha, budgetDesktopVersion: 1,
    budget: legacyBudget, plans: base.plans, goals: base.goals, envelopes: base.envelopes, refunds: base.refunds,
  });
  const client = createSyncClient(transport);
  const inspected = await client.inspect(createEmptyDesktopData());
  assert.equal(inspected.status, 'ready');
  assert.deepEqual(inspected.remote.budget.areas, []);
  assert.deepEqual(inspected.remote.budget.allocations, []);
  const pulled = await client.pull(createEmptyDesktopData());
  assert.equal(pulled.status, 'pulled');
  assert.deepEqual(pulled.data.budget.areas, []);
  assert.deepEqual(pulled.data.budget.allocations, []);
  assert.deepEqual(pulled.data.budget.months, base.budget.months);
});

test('Altstand: ein vor dem Update gespeicherter Checkpoint erzeugt weder lokale Änderung noch Konflikt noch Write', async () => {
  const transport = fakeTransport();
  const base = baseRoot();
  const ledgerSha = transport.setRaw(LEDGER_FILE, mobileLedger());
  const { areas: _a, allocations: _l, ...legacyBudget } = base.budget;
  const budgetSha = transport.setRaw(BUDGET_FILE, {
    app: 'CashCountBudgetDesktop', version: 1, revision: 4, ledgerSha, budgetDesktopVersion: 1,
    budget: legacyBudget, plans: base.plans, goals: base.goals, envelopes: base.envelopes, refunds: base.refunds,
  });
  // Checkpoint, wie ihn die Vorgängerversion gespeichert hätte.
  const oldCheckpoint = {
    version: 1, ledgerSha, budgetSha, budgetRevision: 4,
    ledgerHash: await fingerprint(base.ledger),
    budgetHash: await fingerprint(legacyBudgetPart(base)),
  };
  assert.equal(await fingerprint(budgetPart(base)), oldCheckpoint.budgetHash, 'leere Matrix verändert den Hash nicht');

  const client = createSyncClient(transport);
  const inspected = await client.inspect(base, oldCheckpoint);
  assert.equal(inspected.status, 'ready');
  assert.equal(inspected.localChanged, false);
  assert.equal(inspected.remoteChanged, false);
  transport.calls.length = 0;
  const pushed = await client.push(base, oldCheckpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  assert.deepEqual(transport.writes(), []);

  // Anderes Gerät ändert den Altstand remote (altes Format), lokal nichts geändert: kein Konflikt.
  const budgetFile = transport.json(BUDGET_FILE);
  budgetFile.revision = 5;
  budgetFile.goals = [{ ...base.goals[0], monthlyContributionCents: 11000 }];
  transport.setRaw(BUDGET_FILE, budgetFile);
  const remoteOnly = await client.inspect(base, oldCheckpoint);
  assert.equal(remoteOnly.status, 'ready');
  assert.equal(remoteOnly.localChanged, false);
  assert.equal(remoteOnly.remoteChanged, true);
  const pulled = await client.pull(base, oldCheckpoint);
  assert.equal(pulled.status, 'pulled');
  assert.equal(pulled.data.goals[0].monthlyContributionCents, 11000);
});

test('Altstand: ein Client ohne Matrix schreibt weiterhin eine Budgetdatei ohne areas/allocations', async () => {
  const { transport, client, base, checkpoint } = await seeded();
  const written = transport.json(BUDGET_FILE);
  assert.equal('areas' in written.budget, false);
  assert.equal('allocations' in written.budget, false);
  const edited = structuredClone(base);
  edited.goals = [{ ...base.goals[0], monthlyContributionCents: 12000 }];
  const inspected = await client.inspect(normalizeDesktopData(edited), checkpoint);
  const pushed = await client.push(normalizeDesktopData(edited), inspected.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  assert.equal('areas' in transport.json(BUDGET_FILE).budget, false);
});

test('Ungültige Matrix im Remote wird als invalid abgewiesen, ohne Write', async () => {
  const planned = withMatrix(baseRoot());
  const cases = {
    'unbekanntes Feld an Allokation': b => { b.allocations[0].extra = 1; },
    'unbekanntes Feld an Bereich': b => { b.areas[0].color = 'rot'; },
    'unbekannte Bereichsart': b => { b.areas[0].kind = 'sonstiges'; },
    'areaId ohne Bereich': b => { b.allocations[0].areaId = 'mx-area-fehlt'; },
    'Betrag als Float': b => { b.allocations[0].amountCents = 12.5; },
    'negativer Betrag': b => { b.allocations[0].amountCents = -1; },
    'zwei Referenzen': b => { b.allocations[0].goalId = ID.goal; },
    'ungetrimmtes Label': b => { b.allocations[0].label = ' Miete '; },
    'ungültige Priorität': b => { b.allocations[0].priority = 'wichtig'; },
    'ungültige Kostenart': b => { b.allocations[0].costType = 'monthly'; },
    'doppelter Bereichsname (case-insensitiv)': b => { b.areas[1].name = 'RÜCKLAGEN'; },
    'doppelte Allokations-ID': b => { b.allocations[1].id = b.allocations[0].id; },
    'Überplanung über Monatslimit': b => { b.allocations[4].amountCents = 50000; },
    'Monat ohne Limit': b => { b.allocations[4].month = '2026-05'; },
    'unbekannte Kategorie': b => { b.allocations[0].categoryId = 'mx-cat-fehlt'; },
    'Geheimfeld': b => { b.areas[0].token = 'x'; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const transport = fakeTransport();
    const ledgerSha = transport.setRaw(LEDGER_FILE, mobileLedger());
    const budget = structuredClone(budgetPart(planned));
    mutate(budget.budget);
    transport.setRaw(BUDGET_FILE, { app: 'CashCountBudgetDesktop', version: 1, revision: 2, ledgerSha, budgetDesktopVersion: 1, ...budget });
    const client = createSyncClient(transport);
    const inspected = await client.inspect(createEmptyDesktopData());
    assert.equal(inspected.status, 'invalid', name);
    assert.equal(inspected.error.code, 'SYNC_FORMAT', name);
    const pulled = await client.pull(createEmptyDesktopData());
    assert.equal(pulled.status, 'invalid', name);
    assert.deepEqual(transport.writes(), [], name);
  }
});

test('Gültige Matrix-Varianten werden akzeptiert (nullbare Felder, optionale Referenz, 0-Betrag)', async () => {
  const planned = withMatrix(baseRoot(), r => {
    r.budget.allocations[4] = { id: ID.l5, month: MONTH, areaId: ID.aVariable, label: 'x', amountCents: 0, priority: null, costType: null, categoryId: null };
  });
  const transport = fakeTransport();
  const client = createSyncClient(transport);
  const inspected = await client.inspect(planned);
  const pushed = await client.push(planned, inspected.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  const pulled = await createSyncClient(transport).pull(createEmptyDesktopData());
  assert.equal(pulled.status, 'pulled');
  assert.equal(pulled.data.budget.allocations[4].amountCents, 0);
});

test('Konflikt mit geänderten Allokationen: beide Seiten geändert führt zu bothChanged, nie zu stillem Merge', async () => {
  const { transport, client, base, checkpoint } = await seeded();
  const planned = withMatrix(base);
  const first = await client.inspect(planned, checkpoint);
  const pushedA = await client.push(planned, first.checkpoint, { confirmed: true });
  assert.equal(pushedA.status, 'synced');

  // Gerät B (gleicher Stand) ändert l5 und veröffentlicht zuerst.
  const clientB = createSyncClient(transport);
  const localB = withMatrix(base, r => { r.budget.allocations[4].amountCents = 9000; });
  const insB = await clientB.inspect(localB, pushedA.checkpoint);
  assert.equal(insB.status, 'ready');
  const pushedB = await clientB.push(localB, insB.checkpoint, { confirmed: true });
  assert.equal(pushedB.status, 'synced');

  // Gerät A ändert dieselbe Allokation anders.
  const localA = withMatrix(base, r => { r.budget.allocations[4].amountCents = 7000; });
  const insA = await client.inspect(localA, pushedA.checkpoint);
  assert.equal(insA.status, 'conflict');
  assert.equal(insA.conflict.reason, 'bothChanged');
  assert.equal(insA.conflict.localChanged, true);
  assert.equal(insA.conflict.remoteChanged, true);
  assert.deepEqual(insA.conflict.choices, ['useRemote', 'useLocal', 'cancel']);

  transport.calls.length = 0;
  const blocked = await client.push(localA, insA.checkpoint, { confirmed: true });
  assert.equal(blocked.status, 'conflict');
  assert.deepEqual(transport.writes(), [], 'kein Write ohne ausdrückliche Wahl');
  const pullBlocked = await client.pull(localA, pushedA.checkpoint);
  assert.equal(pullBlocked.status, 'conflict');
  assert.equal(transport.json(BUDGET_FILE).budget.allocations[4].amountCents, 9000, 'Remote unverändert');

  // „Remote verwenden“ liefert Bs Allokationen vollständig.
  const useRemote = await client.pull(localA, pushedA.checkpoint, { resolution: 'useRemote' });
  assert.equal(useRemote.status, 'pulled');
  assert.equal(useRemote.data.budget.allocations[4].amountCents, 9000);
  assert.deepEqual(useRemote.data.budget.areas, areas());

  // „Lokal verwenden“ nur mit den angezeigten SHAs.
  const stale = await client.push(localA, insA.checkpoint, { confirmed: true, resolution: 'useLocal', expectedRemote: { ledgerSha: sha(0), budgetSha: sha(0) } });
  assert.equal(stale.status, 'conflict');
  const useLocal = await client.push(localA, insA.checkpoint, { confirmed: true, resolution: 'useLocal' });
  assert.equal(useLocal.status, 'synced');
  assert.equal(transport.json(BUDGET_FILE).budget.allocations[4].amountCents, 7000);
  assert.deepEqual(transport.writes().filter(f => f === LEDGER_FILE), [], 'mobiles Ledger bleibt unberührt');
});

test('Allokationen nur lokal geändert oder nur remote geändert: kein Konflikt', async () => {
  const { transport, client, base, checkpoint } = await seeded();
  const planned = withMatrix(base);
  const ins = await client.inspect(planned, checkpoint);
  const pushed = await client.push(planned, ins.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');

  const localOnly = withMatrix(base, r => { r.budget.allocations.pop(); });
  const insLocal = await client.inspect(localOnly, pushed.checkpoint);
  assert.equal(insLocal.status, 'ready');
  assert.equal(insLocal.localChanged, true);
  assert.equal(insLocal.remoteChanged, false);

  // anderes Gerät ändert remote
  const clientB = createSyncClient(transport);
  const insB = await clientB.inspect(planned, pushed.checkpoint);
  const pushedB = await clientB.push(withMatrix(base, r => { r.budget.areas[3].name = 'Variabel & Freizeit'; }), insB.checkpoint, { confirmed: true });
  assert.equal(pushedB.status, 'synced');
  const insRemote = await client.inspect(planned, pushed.checkpoint);
  assert.equal(insRemote.status, 'ready');
  assert.equal(insRemote.localChanged, false);
  assert.equal(insRemote.remoteChanged, true);
  const pulled = await client.pull(planned, pushed.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.equal(pulled.data.budget.areas[3].name, 'Variabel & Freizeit');
});

test('Mobiler Ledger-Commit (neue Buchung) bei bestehender Matrix: Matrix bleibt erhalten, kein falscher Konflikt', async () => {
  const { transport, client, base, checkpoint } = await seeded();
  const planned = withMatrix(base);
  const ins = await client.inspect(planned, checkpoint);
  const pushed = await client.push(planned, ins.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');

  const mobile = transport.json(LEDGER_FILE);
  mobile.transactions.push({ id: ID.txExtra, date: '2026-04-09', type: 'expense', amountCents: 2500, accountId: ID.giro, categoryId: ID.food });
  transport.setRaw(LEDGER_FILE, mobile);

  const after = await client.inspect(planned, pushed.checkpoint);
  assert.equal(after.status, 'ready');
  assert.equal(after.localChanged, false);
  assert.equal(after.remoteChanged, true);
  assert.equal(after.ledgerAdvancedSinceBudget, true);
  const pulled = await client.pull(planned, pushed.checkpoint);
  assert.equal(pulled.status, 'pulled');
  assert.equal(pulled.data.ledger.transactions.length, 4);
  assert.deepEqual(pulled.data.budget.allocations, allocations());
  assert.deepEqual(pulled.data.budget.areas, areas());
});

test('Journalpfad: Teilabschluss mit Matrix – Ledger geschrieben, Budget-Retry schreibt nur noch die Budgetdatei mit Matrix', async () => {
  const { transport, client, base, checkpoint } = await seeded();
  const planned = withMatrix(base, r => { r.ledger.transactions.push({ id: ID.txExtra, date: '2026-04-09', type: 'expense', amountCents: 2500, accountId: ID.giro, categoryId: ID.food }); });
  const ins = await client.inspect(planned, checkpoint);
  transport.failNextWriteOf = BUDGET_FILE;
  transport.calls.length = 0;
  const partial = await client.push(planned, ins.checkpoint, { confirmed: true });
  assert.equal(partial.status, 'partial');
  assert.equal(partial.checkpoint.pendingBudget, true);
  assert.deepEqual(transport.writes(), [LEDGER_FILE, BUDGET_FILE]);
  assert.ok(!transport.files.get(LEDGER_FILE).content.includes('Rücklagen'));
  assert.equal('areas' in transport.json(BUDGET_FILE).budget, false, 'Budgetdatei noch auf altem Stand');

  const pending = await client.inspect(planned, partial.checkpoint);
  assert.equal(pending.status, 'ready');
  assert.equal(pending.pendingBudget, true);
  transport.calls.length = 0;
  const retried = await client.push(planned, partial.checkpoint, { confirmed: true });
  assert.equal(retried.status, 'synced');
  assert.deepEqual(transport.writes(), [BUDGET_FILE]);
  assert.deepEqual(transport.json(BUDGET_FILE).budget.allocations, allocations());
  assert.equal(retried.checkpoint.budgetHash, await fingerprint(budgetPart(planned)));
  assert.equal('pendingBudget' in retried.checkpoint, false);

  // Fremde Änderung während des Retry → Konflikt ohne Write, Matrix geht nicht verloren.
  const second = await seeded();
  const planned2 = withMatrix(second.base, r => { r.ledger.transactions.push({ id: ID.txExtra, date: '2026-04-09', type: 'expense', amountCents: 2500, accountId: ID.giro, categoryId: ID.food }); });
  const ins2 = await second.client.inspect(planned2, second.checkpoint);
  second.transport.failNextWriteOf = BUDGET_FILE;
  const partial2 = await second.client.push(planned2, ins2.checkpoint, { confirmed: true });
  assert.equal(partial2.status, 'partial');
  const foreign = second.transport.json(BUDGET_FILE);
  second.transport.setRaw(BUDGET_FILE, { ...foreign, revision: foreign.revision + 1 });
  second.transport.calls.length = 0;
  const raced = await second.client.push(planned2, partial2.checkpoint, { confirmed: true });
  assert.equal(raced.status, 'conflict');
  assert.deepEqual(second.transport.writes(), []);
});

// Unabhängige Referenzumsetzung der dokumentierten Fingerprint-Regel (SYNC.md, B3): rekursiv nach UTF-16
// sortierte Objektschlüssel, Listenreihenfolge unverändert, JSON.stringify-Skalare, SHA-256 über UTF-8.
function referenceFingerprint(value) {
  const stable = v => Array.isArray(v) ? `[${v.map(stable).join(',')}]`
    : v !== null && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`
    : JSON.stringify(v);
  return createHash('sha256').update(Buffer.from(stable(value), 'utf8')).digest('hex');
}

test('Journal-Fingerprint: Kandidat mit Matrix ist inhaltsgebunden, schlüsselreihenfolge-unabhängig und entspricht der dokumentierten Regel', async () => {
  const planned = withMatrix(baseRoot());
  const candidate = budgetPart(planned);
  assert.deepEqual(candidate.budget.areas, areas());
  assert.equal(await fingerprint(candidate), referenceFingerprint(candidate), 'Umlaute in Namen/Labels, UTF-8/UTF-16-Regel');

  // gleiche Daten, andere Schlüsselreihenfolge → gleicher Hash
  const reordered = JSON.parse(JSON.stringify(candidate), (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v);
  assert.notEqual(JSON.stringify(reordered), JSON.stringify(candidate));
  assert.equal(await fingerprint(reordered), await fingerprint(candidate));

  // jede inhaltliche Änderung ändert den Hash; Listenreihenfolge zählt
  const baseHash = await fingerprint(candidate);
  for (const mutate of [
    r => { r.budget.allocations[0].amountCents += 1; },
    r => { r.budget.allocations[0].label = 'Miete (Plan) '.trim() + '!'; },
    r => { r.budget.allocations[1].priority = 'must'; },
    r => { r.budget.areas[0].order = 9; },
    r => { r.budget.areas.reverse(); },
    r => { r.budget.allocations.pop(); },
  ]) {
    const changed = structuredClone(planned);
    mutate(changed);
    assert.notEqual(await fingerprint(budgetPart(changed)), baseHash);
  }

  // leere Matrix: Kandidat enthält die Felder nicht, Hash gleich dem Altformat
  const base = baseRoot();
  assert.equal('areas' in budgetPart(base).budget, false);
  assert.equal('allocations' in budgetPart(base).budget, false);
  assert.equal(await fingerprint(budgetPart(base)), await fingerprint(legacyBudgetPart(base)));
  // einseitig leer: nur die nichtleere Liste steht im Kandidaten
  const onlyAreas = structuredClone(base);
  onlyAreas.budget.areas = areas();
  assert.equal('allocations' in budgetPart(normalizeDesktopData(onlyAreas)).budget, false);
  assert.ok('areas' in budgetPart(normalizeDesktopData(onlyAreas)).budget);
  // budgetPart verändert den Eingabe-Root nie
  assert.deepEqual(Object.keys(base.budget).includes('areas'), true);
});

test('Journal-Fingerprint: Checkpoint-Hash nach Push entspricht Kandidat und frischem Remote-Lesen', async () => {
  const { transport, client, base, checkpoint } = await seeded();
  const planned = withMatrix(base);
  const ins = await client.inspect(planned, checkpoint);
  const pushed = await client.push(planned, ins.checkpoint, { confirmed: true });
  assert.equal(pushed.status, 'synced');
  const candidateHash = await fingerprint(budgetPart(planned));
  assert.equal(pushed.checkpoint.budgetHash, candidateHash);
  assert.equal(candidateHash, referenceFingerprint(budgetPart(planned)));
  const fresh = await createSyncClient(transport).inspect(createEmptyDesktopData());
  assert.equal(fresh.status, 'ready');
  assert.equal(fresh.remoteCheckpoint.budgetHash, candidateHash);
  assert.equal(fresh.remoteCheckpoint.budgetSha, pushed.checkpoint.budgetSha);
  // Der Ledger-Hash ist von der Matrix unabhängig.
  assert.equal(fresh.remoteCheckpoint.ledgerHash, await fingerprint(base.ledger));
});

test('Push mit Matrix verlangt weiterhin ausdrückliche Bestätigung', async () => {
  const { client, base, checkpoint } = await seeded();
  const planned = withMatrix(base);
  await assert.rejects(client.push(planned, checkpoint), { code: 'SYNC_CONFIRMATION_REQUIRED' });
});
