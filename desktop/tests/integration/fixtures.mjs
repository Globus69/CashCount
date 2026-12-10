// Ausschließlich erfundene Daten. IDs sind stabile Fixture-Referenzen, keine App-Daten.
export const IDS = Object.freeze({
  cash: '00000000-0000-4000-8000-000000000101',
  bank: '00000000-0000-4000-8000-000000000102',
  travel: '00000000-0000-4000-8000-000000000103',
  reserve: '00000000-0000-4000-8000-000000000104',
  food: '00000000-0000-4000-8000-000000000201',
  mobility: '00000000-0000-4000-8000-000000000202',
  other: '00000000-0000-4000-8000-000000000203',
  insurance: '00000000-0000-4000-8000-000000000204',
  salary: '00000000-0000-4000-8000-000000000205',
  foodExpense: '00000000-0000-4000-8000-000000000301',
  travelExpense: '00000000-0000-4000-8000-000000000302',
  otherExpense: '00000000-0000-4000-8000-000000000303',
  income: '00000000-0000-4000-8000-000000000304',
  insurancePayment: '00000000-0000-4000-8000-000000000305',
  transfer: '00000000-0000-4000-8000-000000000401',
  goal: '00000000-0000-4000-8000-000000000501',
  plan: '00000000-0000-4000-8000-000000000601',
  envelope: '00000000-0000-4000-8000-000000000701',
  refund: '00000000-0000-4000-8000-000000000801',
});

export const baseline = Object.freeze({
  settings: { defaultAccountId: IDS.bank, currency: 'EUR', locale: 'de-DE' },
  accounts: [
    { id: IDS.cash, name: 'Test Bargeld', startBalanceCents: 100000, order: 10, archived: false },
    { id: IDS.bank, name: 'Test Giro', startBalanceCents: 200000, order: 20, archived: false },
    { id: IDS.travel, name: 'Test Reise', startBalanceCents: 30000, order: 30, archived: false },
    { id: IDS.reserve, name: 'Test Rücklage', startBalanceCents: 50000, order: 40, archived: true },
  ],
  categories: [
    { id: IDS.food, name: 'Test Lebensmittel', type: 'expense' },
    { id: IDS.mobility, name: 'Test Mobilität', type: 'expense' },
    { id: IDS.other, name: 'Test Sonstiges', type: 'expense' },
    { id: IDS.insurance, name: 'Test Versicherung', type: 'expense' },
    { id: IDS.salary, name: 'Test Einnahme', type: 'income' },
  ],
  transactions: [
    { id: IDS.foodExpense, date: '2026-03-05', type: 'expense', amountCents: 26000, categoryId: IDS.food, accountId: IDS.cash },
    { id: IDS.travelExpense, date: '2026-03-10', type: 'expense', amountCents: 23000, categoryId: IDS.mobility, accountId: IDS.bank },
    { id: IDS.otherExpense, date: '2026-03-31', type: 'expense', amountCents: 10000, categoryId: IDS.other, accountId: IDS.travel },
    { id: IDS.income, date: '2026-03-12', type: 'income', amountCents: 5000, categoryId: IDS.salary, accountId: IDS.bank },
    { id: IDS.insurancePayment, date: '2026-04-15', type: 'expense', amountCents: 60000, categoryId: IDS.insurance, accountId: IDS.bank },
  ],
  transfers: [
    { id: IDS.transfer, date: '2026-03-11', amountCents: 8000, fromAccountId: IDS.bank, toAccountId: IDS.cash },
  ],
  recurring: [],
});

export const copyBaseline = () => structuredClone(baseline);

export const desktopSnapshot = () => ({
  budgetDesktopVersion: 1,
  ledger: copyBaseline(),
  budget: { months: [], templates: [], carryovers: [], areas: [], allocations: [] },
  plans: { events: [], links: [] },
  goals: [],
  envelopes: { settings: null, buckets: [], allocations: [] },
  refunds: [],
});

export const expected = Object.freeze({
  marchExpensesCents: 59000,
  marchIncomeCents: 5000,
  marchLimitCents: 100000,
  marchRestCents: 41000,
  foodRestCents: 4000,
  mobilityRestCents: -3000,
  marchBalancesCents: {
    [IDS.cash]: 82000,
    [IDS.bank]: 174000,
    [IDS.travel]: 20000,
    [IDS.reserve]: 50000,
  },
  marchTotalBalanceCents: 326000,
});
