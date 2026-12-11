import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

test('the iOS offline shell contains every local HTML asset, including place learning',()=>{
  const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../src');
  const worker=readFileSync(resolve(root,'service-worker.js'),'utf8');
  const shell=vm.runInNewContext(worker+'\nAPP_SHELL;',{self:{addEventListener(){}}});
  const cached=new Set(shell.map(name=>name.replace(/^\.\//,'')));
  for(const name of cached)assert.ok(existsSync(resolve(root,name)),name);
  for(const page of ['index.html','kategorien.html']){
    const html=readFileSync(resolve(root,page),'utf8');
    for(const [,ref]of html.matchAll(/(?:src|href)=["\x27]([^"\x27]+)["\x27]/g)){
      if(/^(?:[a-z]+:|#|\/\/)/i.test(ref))continue;
      const path=ref.split(/[?#]/)[0].replace(/^\.\//,'');
      assert.ok(existsSync(resolve(root,path)),`${page}: ${path}`);
      assert.ok(cached.has(path),`${page}: ${path} must work offline`);
    }
  }
  assert.ok(cached.has('js/places.js'));
});

test('the mobile backup keeps unknown contract fields and honours autoBook',()=>{
  const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../src');
  const db=readFileSync(resolve(root,'js/db.js'),'utf8');
  assert.match(db,/const value = \{ \.\.\.row \}/,'the backup import copies every field of a record');
  assert.match(db,/recurring: await listRecurring\(\)/,'the backup export writes the recurring rules as they are');
  const app=readFileSync(resolve(root,'js/app.js'),'utf8');
  assert.match(app,/if \(r\.autoBook === false\) continue;/,'the iPhone does not materialize contracts from the import');
});

test('the iPhone counts the converted amount of a multi-currency transfer',()=>{
  const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../src');
  const app=readFileSync(resolve(root,'js/app.js'),'utf8');
  assert.match(app,/tr\.toAmountCents \?\? tr\.amountCents/,'the target account counts the converted amount');
});

test('the iPhone materialises quarterly and half-yearly rules',()=>{
  const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../src');
  const app=readFileSync(resolve(root,'js/app.js'),'utf8');
  assert.match(app,/rule\.interval === 'quarterly'/);
  assert.match(app,/rule\.interval === 'halfyearly'/);
  assert.match(app,/\(\(d\.getMonth\(\) \+ 1 - startMonth \+ 12\) % 12\) % step === 0/);
});
