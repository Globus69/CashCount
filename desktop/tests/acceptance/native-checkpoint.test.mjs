import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createEmptyDesktopData } from '../../core/model.mjs';
import { createSyncClient, LEDGER_FILE, BUDGET_FILE } from '../../core/sync.mjs';

const swiftSource = `import Foundation

let input = FileHandle.standardInput.readDataToEndOfFile()
let payload = try JSONSerialization.jsonObject(with: input) as! [String: Any]
let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let writer = NativeStore(directory: folder)
try writer.save(payload["data"] as! [String: Any])
try writer.saveSyncState(payload["checkpoint"] as! [String: Any], repo: "synthetic/repo")
try writer.saveSyncState(payload["secondCheckpoint"] as! [String: Any], repo: "second/repo")
let reader = NativeStore(directory: folder)
let loaded: [String: Any] = [
    "data": (try reader.load()).map { $0 as Any } ?? NSNull(),
    "checkpoint": (try reader.loadSyncState(repo: "synthetic/repo")).map { $0 as Any } ?? NSNull(),
    "secondRepo": (try reader.loadSyncState(repo: "second/repo")).map { $0 as Any } ?? NSNull(),
    "otherRepo": (try reader.loadSyncState(repo: "other/repo")).map { $0 as Any } ?? NSNull()
]
let result = try JSONSerialization.data(withJSONObject: loaded, options: [.sortedKeys])
FileHandle.standardOutput.write(result)
`;

function transport() {
  const files = new Map();
  const writes = [];
  let serial = 0;
  let failBudget = true;
  const hash = content => createHash('sha1').update(`blob ${++serial}\0${content}`).digest('hex');
  return {
    files, writes,
    seed(file, value) {
      const content = JSON.stringify(value);
      files.set(file, { content, sha: hash(content) });
    },
    async readFile(file) { return structuredClone(files.get(file) ?? { missing: true }); },
    async writeFile(file, content, expectedSha) {
      writes.push(file);
      if (file === BUDGET_FILE && failBudget) {
        failBudget = false;
        throw Object.assign(new Error('synthetic outage'), { code: 'GITHUB_NETWORK' });
      }
      assert.equal(expectedSha, files.get(file)?.sha ?? null);
      const sha = hash(content);
      files.set(file, { content, sha });
      return { sha };
    },
  };
}

test('native Save/Load keeps the real pendingBudget boolean for a Core retry after restart', async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'cashcount-native-checkpoint-'));
  try {
    const t = transport();
    t.seed(LEDGER_FILE, {
      meta: { app: 'CashCount', version: 2 }, settings: { defaultAccountId: 'cash' },
      accounts: [{ id: 'cash', name: 'Synthetisch', startBalanceCents: 500 }],
      categories: [{ id: 'food', name: 'Test', type: 'expense' }],
      transactions: [], transfers: [], recurring: [],
    });
    const first = await createSyncClient(t).pull(createEmptyDesktopData());
    assert.equal(first.status, 'pulled');
    const local = structuredClone(first.data);
    local.ledger.transactions.push({ id: 'mac-1', date: '2026-12-09', type: 'expense', amountCents: 25, accountId: 'cash', categoryId: 'food' });
    local.budget.months.push({ month: '2026-12', limitCents: 1000, categoryLimits: [] });
    const partial = await createSyncClient(t).push(local, first.checkpoint, { confirmed: true });
    assert.equal(partial.status, 'partial');
    assert.equal(partial.error.code, 'GITHUB_NETWORK');
    assert.equal(partial.checkpoint.pendingBudget, true);
    assert.equal(t.files.has(BUDGET_FILE), false);
    const secondCheckpoint = { ...partial.checkpoint, ledgerSha: 'b'.repeat(40), budgetSha: 'c'.repeat(40) };
    delete secondCheckpoint.pendingBudget;

    const source = join(temporary, 'main.swift');
    const binary = join(temporary, 'native-checkpoint');
    await writeFile(source, swiftSource);
    const compiled = spawnSync('xcrun', ['swiftc', '-swift-version', '5', '-module-cache-path', join(temporary, 'ModuleCache'), resolve('desktop/native/Storage.swift'), resolve('desktop/native/NativeError.swift'), source, '-o', binary], { encoding: 'utf8' });
    assert.equal(compiled.status, 0, compiled.stderr || compiled.error?.message);
    const saved = spawnSync(binary, [join(temporary, 'state')], {
      input: JSON.stringify({ data: local, checkpoint: partial.checkpoint, secondCheckpoint }), encoding: 'utf8',
    });
    assert.equal(saved.status, 0, saved.stderr || saved.error?.message);
    const persisted = JSON.parse(await readFile(join(temporary, 'state', 'sync-state.json'), 'utf8'));
    assert.equal(persisted.version, 1);
    assert.deepEqual(persisted.repos['synthetic/repo'], partial.checkpoint);
    assert.deepEqual(persisted.repos['second/repo'], secondCheckpoint);
    assert.equal(persisted.repos['synthetic/repo'].pendingBudget, true);
    const loaded = JSON.parse(saved.stdout);
    assert.deepEqual(loaded.data, local);
    assert.equal(loaded.otherRepo, null);
    assert.deepEqual(loaded.secondRepo, secondCheckpoint);
    assert.equal(loaded.checkpoint.pendingBudget, true);
    assert.equal(typeof loaded.checkpoint.pendingBudget, 'boolean');
    assert.deepEqual(loaded.checkpoint, partial.checkpoint);

    const resumed = await createSyncClient(t).push(loaded.data, loaded.checkpoint, { confirmed: true });
    assert.equal(resumed.status, 'synced');
    assert.equal(resumed.checkpoint.pendingBudget, undefined);
    assert.equal(t.writes.filter(file => file === LEDGER_FILE).length, 1);
    assert.equal(JSON.parse(t.files.get(BUDGET_FILE).content).budget.months[0].limitCents, 1000);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
