import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyDesktopData } from '../core/model.mjs';
import { accountBalanceAt, previewAccountCalibration } from '../core/accounts.mjs';
import { addEntryCategory, assignTransactionCategory, entryCategories, parseEuroCents, recordEntry, renameEntryCategory } from '../core/entries.mjs';

function fixture() {
  const data = createEmptyDesktopData();
  data.ledger.accounts=[{id:'bank',name:'Test Bank',startBalanceCents:10000},{id:'cash',name:'Test Bar',startBalanceCents:2000},{id:'old',name:'Archiv',startBalanceCents:0,archived:true}];
  data.ledger.categories=[{id:'expense',name:'Test Ausgabe',type:'expense'},{id:'income',name:'Test Einnahme',type:'income'},{id:'both',name:'Gemischt',type:'both'}];
  return data;
}
const expense={id:'entry',date:'2026-03-10',type:'expense',amountCents:1234,accountId:'bank',categoryId:'expense',note:' Test '};

test('euro input parses decimal and grouped amounts exactly and rejects invalid or unsafe values',()=>{
  for(const [text,cents] of [['0',0],['-12,34',-1234],['1.234,56',123456],['1234.56',123456],['1.234',123400],['90071992547409,91',Number.MAX_SAFE_INTEGER]]) assert.equal(parseEuroCents(text),cents);
  for(const text of ['','1,234','1e3','NaN','1.2.3','1,2.3','90071992547409,92','Infinity','--1']) assert.throws(()=>parseEuroCents(text));
});

test('one expense and its annotation are atomic, immutable, and immediately included in the account balance',()=>{
  const root=fixture(); const before=structuredClone(root);
  const next=recordEntry(root,expense,{merchant:' Testmarkt ',tags:['Obst, Gemüse']});
  assert.deepEqual(root,before);
  assert.equal(next.ledger.transactions.length,1);
  assert.equal(next.ledger.transactions[0].note,'Test');
  assert.equal(next.ledger.transactions[0].recurringId,null);
  assert.equal(next.annotations[0].merchant,'Testmarkt');
  assert.deepEqual(next.annotations[0].tags,['Obst, Gemüse']);
  assert.equal(accountBalanceAt(next,'bank',expense.date),8766);
  assert.throws(()=>recordEntry(next,expense),/bereits gespeichert/);
});

test('income and transfer use the mobile v2 fields; transfers keep total money unchanged',()=>{
  const initial=recordEntry(fixture(),{...expense,id:'income',type:'income',categoryId:'income',amountCents:500});
  const next=recordEntry(initial,{id:'move',date:expense.date,type:'transfer',amountCents:1000,fromAccountId:'bank',toAccountId:'cash'});
  assert.equal(next.ledger.transactions.length,1); assert.equal(next.ledger.transfers.length,1); assert.deepEqual(next.annotations,[]);
  assert.equal(accountBalanceAt(next,'bank',expense.date),9500);
  assert.equal(accountBalanceAt(next,'cash',expense.date),3000);
});

test('invalid entries never alter input and cannot use archived accounts or mismatched categories',()=>{
  const root=fixture(); const before=JSON.stringify(root);
  for(const patch of [{amountCents:0},{amountCents:-1},{amountCents:0.1},{date:'2026-02-30'},{accountId:'old'},{accountId:'missing'},{categoryId:'income'},{type:'other'},{createdAt:'bad'},{note:'x'.repeat(501)}]) assert.throws(()=>recordEntry(root,{...expense,...patch}));
  assert.throws(()=>recordEntry(root,{...expense,type:'transfer',fromAccountId:'bank',toAccountId:'bank'}),/verschiedene/);
  assert.throws(()=>recordEntry(root,expense,{merchant:'x'.repeat(121)}));
  assert.equal(JSON.stringify(root),before);
});

test('new entries respect the recording start and category creation makes a new empty ledger usable',()=>{
  const root=previewAccountCalibration(fixture(),{accountId:'bank',date:expense.date,balanceCents:10000}).data;
  assert.throws(()=>recordEntry(root,{...expense,date:'2026-03-09'}),/beginnen am 2026-03-10/);
  assert.equal(recordEntry(root,expense).ledger.transactions.length,1);
  const next=addEntryCategory(root,{id:'new-cat',name:'  Einkauf  ',type:'expense'});
  assert.ok(entryCategories(next,'expense').some(r=>r.id==='new-cat'));
  assert.throws(()=>addEntryCategory(next,{id:'duplicate',name:'einkauf',type:'expense'}));
  assert.throws(()=>addEntryCategory(root,{id:'expense',name:'Other',type:'expense'}));
});

test('einer Buchung laesst sich eine andere Kategorie zuweisen',()=>{
  const root=fixture();
  const booked=recordEntry(root,expense);
  const next=assignTransactionCategory(booked,{transactionId:'entry',categoryId:'both'});
  assert.equal(next.ledger.transactions[0].categoryId,'both');
  assert.throws(()=>assignTransactionCategory(next,{transactionId:'entry',categoryId:'income'}),/Buchungsart/);
  assert.throws(()=>assignTransactionCategory(next,{transactionId:'gibt-es-nicht',categoryId:'both'}),/existiert nicht/);
  assert.throws(()=>assignTransactionCategory(next,{transactionId:'entry',categoryId:'gibt-es-nicht'}),/vorhandene Kategorie/);
  assert.equal(booked.ledger.transactions[0].categoryId,'expense');
});

test('eine Kategorie laesst sich umbenennen, ohne ihre Kennung zu verlieren',()=>{
  const root=fixture();
  const next=renameEntryCategory(root,{id:'expense',name:'  Test Ausgabe neu  '});
  const renamed=next.ledger.categories.find(r=>r.id==='expense');
  assert.equal(renamed.name,'Test Ausgabe neu');
  assert.equal(renamed.type,'expense');
  assert.throws(()=>renameEntryCategory(next,{id:'expense',name:'test einnahme'}),/bereits vorhanden/);
  assert.throws(()=>renameEntryCategory(next,{id:'expense',name:''}),/1 bis 120/);
  assert.throws(()=>renameEntryCategory(next,{id:'gibt-es-nicht',name:'Sonstiges'}),/existiert nicht/);
  assert.equal(root.ledger.categories.find(r=>r.id==='expense').name,'Test Ausgabe');
});
