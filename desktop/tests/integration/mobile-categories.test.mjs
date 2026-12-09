import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDesktopData } from '../../core/model.mjs';
import { createSyncClient, LEDGER_FILE, BUDGET_FILE } from '../../core/sync.mjs';
import { addEntryCategory, recordEntry } from '../../core/entries.mjs';
import { previewAccountCalibration, accountBalanceAt } from '../../core/accounts.mjs';
import { mobileRuntime, plain, seedConfig, sharedGitHub } from './mobile-runtime.mjs';

function ledger() {
  return {meta:{app:'CashCount',version:2},settings:{defaultAccountId:'bank',currency:'EUR'},
    accounts:[{id:'bank',name:'Test Bank',startBalanceCents:10000}],
    categories:[{id:'flat',name:'Flache Kategorie',type:'expense'},{id:'salary',name:'Gehalt',type:'income',icon:'€',color:'#16a34a'}],
    transactions:[],transfers:[],recurring:[]};
}

test('actual mobile DB import and restart preserve the exact v2 category and account records without config reseeding',async()=>{
  const {DB}=mobileRuntime();const original=ledger();
  await DB.importAll(original,seedConfig);await DB.ensureSeed(seedConfig);DB.close();await DB.ensureSeed(seedConfig);
  const exported=plain(await DB.exportAll());
  assert.deepEqual(exported.categories,original.categories);assert.deepEqual(exported.accounts,original.accounts);
  assert.deepEqual(original,ledger());
  const empty={...original,categories:[]};await DB.importAll(empty,seedConfig);await DB.ensureSeed(seedConfig);
  assert.deepEqual(plain(await DB.listCategories()),[]);
});

test('first mobile start still seeds defaults and old backups still migrate',async()=>{
  const {DB}=mobileRuntime();await DB.ensureSeed(seedConfig);
  assert.equal((await DB.listCategories()).length,3);assert.equal((await DB.listAccounts()).length,1);
  await DB.importAll({settings:{startBalanceCents:123},categories:[{id:'old',name:'Alte Kategorie',type:'expense'}],transactions:[]},seedConfig);
  assert.equal((await DB.listAccounts())[0].startBalanceCents,123);
  assert.ok((await DB.listCategories()).some(c=>c.id==='old'&&c.archived));
});

test('invalid category hierarchy and an IndexedDB write error cannot partially replace the mobile ledger',async()=>{
  const runtime=mobileRuntime();await runtime.DB.importAll(ledger(),seedConfig);
  const before=plain(await runtime.DB.exportAll());delete before.meta;
  const bad=ledger();bad.categories[0].parentId='missing';
  await assert.rejects(runtime.DB.importAll(bad,seedConfig),/Kategoriehierarchie/);
  const failed=ledger();failed.accounts[0].name='Changed';failed.categories[0].name='fail-here';
  runtime.failNextWrite((store,row)=>store==='categories'&&row.name==='fail-here');
  await assert.rejects(runtime.DB.importAll(failed,seedConfig),/failure|Import/);
  const after=plain(await runtime.DB.exportAll());delete after.meta;assert.deepEqual(after,before);
});

test('real mobile Sync + desktop Sync roundtrip category IDs, names, hierarchy, archive status, calibration and captured entries',async()=>{
  const github=sharedGitHub();const mobile=mobileRuntime(github.fetch);
  mobile.Sync.init(seedConfig);mobile.Sync.configure('synthetic/private','synthetic-test-token',false);
  await mobile.DB.importAll(ledger(),seedConfig);mobile.Sync.markDirty();await mobile.Sync.syncNow('test');
  const client=createSyncClient(github);const pulled=await client.pull(createEmptyDesktopData());assert.equal(pulled.status,'pulled');
  let desktop=addEntryCategory(pulled.data,{id:'desktop-cat',name:'Am Mac angelegt',type:'expense'});
  desktop=previewAccountCalibration(desktop,{accountId:'bank',date:'2026-03-10',balanceCents:25000}).data;
  desktop=recordEntry(desktop,{id:'desktop-entry',date:'2026-03-10',type:'expense',amountCents:1250,accountId:'bank',categoryId:'desktop-cat'});
  desktop.ledger.transactions[0].place={id:'synthetic-place',name:'Testmarkt',latitude:0,longitude:0,accuracyMeters:5};
  const inspection=await client.inspect(desktop,pulled.checkpoint);const pushed=await client.push(desktop,inspection.checkpoint,{confirmed:true});assert.equal(pushed.status,'synced');
  assert.ok(github.files.has(BUDGET_FILE));
  await mobile.Sync.syncNow('test');await mobile.DB.ensureSeed(seedConfig);
  assert.deepEqual(plain(await mobile.DB.listCategories()),desktop.ledger.categories);
  assert.deepEqual(plain(await mobile.DB.listTransactions()),desktop.ledger.transactions);
  assert.equal((await mobile.DB.listAccounts())[0].startBalanceCents,25000);
  assert.equal(accountBalanceAt(desktop,'bank','2026-03-10'),23750);
  const changed=plain((await mobile.DB.listCategories()).find(c=>c.id==='desktop-cat'));
  changed.name='Am iPhone geändert';changed.archived=true;changed.group='Eigene Gruppe';
  await mobile.DB.putCategory(changed);await mobile.DB.putCategory({id:'child',name:'Unterkategorie',type:'expense',parentId:'desktop-cat',group:'Eigene Gruppe'});
  await mobile.DB.deleteCategory('flat');mobile.Sync.markDirty();await mobile.Sync.syncNow('test');
  const next=await client.pull(desktop,pushed.checkpoint);assert.equal(next.status,'pulled');
  assert.deepEqual(next.data.ledger.categories,plain(await mobile.DB.listCategories()));
  assert.equal(next.data.ledger.transactions[0].categoryId,'desktop-cat');assert.equal(next.data.ledger.categories.some(c=>c.id==='flat'),false);
  assert.deepEqual(next.data.budget.calibrations,desktop.budget.calibrations);
  assert.deepEqual(next.data.ledger.transactions[0].place,desktop.ledger.transactions[0].place);
  assert.equal(JSON.parse(github.files.get(LEDGER_FILE).content).budget,undefined);
});

test('mobile category conflict can be cancelled without a PUT or import and a later explicit remote choice resolves it',async()=>{
  const github=sharedGitHub();const mobile=mobileRuntime(github.fetch);const statuses=[];
  mobile.Sync.init(seedConfig,{onStatus:m=>statuses.push(m)});mobile.Sync.configure('synthetic/private','synthetic-test-token',false);
  await mobile.DB.importAll(ledger(),seedConfig);mobile.Sync.markDirty();await mobile.Sync.syncNow();
  await mobile.DB.putCategory({id:'local',name:'Nur lokal',type:'expense'});mobile.Sync.markDirty();
  const remote=ledger();remote.categories.push({id:'remote',name:'Nur Remote',type:'expense'});
  await github.writeFile(LEDGER_FILE,JSON.stringify(remote),github.files.get(LEDGER_FILE).sha);
  const writes=github.writes.length;mobile.confirm([false,false]);await mobile.Sync.syncNow();
  assert.equal(github.writes.length,writes);assert.ok((await mobile.DB.listCategories()).some(c=>c.id==='local'));
  assert.match(statuses.at(-1),/abgebrochen/);
  mobile.confirm([true]);await mobile.Sync.syncNow();assert.deepEqual(plain(await mobile.DB.listCategories()),remote.categories);
});

test('category edits made during an upload remain dirty and are included in the next sync',async()=>{
  const github=sharedGitHub();const mobile=mobileRuntime(github.fetch);
  mobile.Sync.init(seedConfig);mobile.Sync.configure('synthetic/private','synthetic-test-token',false);
  await mobile.DB.importAll(ledger(),seedConfig);mobile.Sync.markDirty();
  github.onPut(async()=>{await mobile.DB.putCategory({id:'late',name:'Während Upload',type:'expense'});mobile.Sync.markDirty();});
  await mobile.Sync.syncNow();assert.equal(JSON.parse(github.files.get(LEDGER_FILE).content).categories.some(c=>c.id==='late'),false);
  await mobile.Sync.syncNow();assert.equal(JSON.parse(github.files.get(LEDGER_FILE).content).categories.some(c=>c.id==='late'),true);
});
