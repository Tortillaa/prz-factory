import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import * as store from '../src/store.mjs';
import { GOOD_BODY } from './fixtures.mjs';

const tmpBoard = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'factory-')), 'board.json');
const CLI = path.join(import.meta.dirname, '..', 'bin', 'factory.mjs');

test('add, move, comment and claim a card', () => {
  const file = tmpBoard();
  const card = store.update(file, (b) => store.addCard(b, { title: 'First', body: GOOD_BODY, labels: ['feature'] }));
  assert.equal(card.id, 1);
  assert.equal(card.column, 'backlog');

  store.update(file, (b) => store.moveCard(b, 1, 'ready', 'user'));
  store.update(file, (b) => store.commentCard(b, 1, { role: 'build', text: 'done' }));
  store.update(file, (b) => store.claimCard(b, 1, 'worker-a'));

  const saved = store.getCard(store.load(file), 1);
  assert.equal(saved.column, 'ready');
  assert.deepEqual(saved.history.map((h) => h.to), ['backlog', 'ready']);
  assert.equal(saved.comments[0].role, 'build');
  assert.equal(saved.assignee, 'worker-a');
});

test('rejects unknown columns, missing cards and double claims', () => {
  const file = tmpBoard();
  store.update(file, (b) => store.addCard(b, { title: 'x' }));
  assert.throws(() => store.update(file, (b) => store.moveCard(b, 1, 'nowhere')), /unknown column/);
  assert.throws(() => store.update(file, (b) => store.moveCard(b, 99, 'ready')), /not found/);
  store.update(file, (b) => store.claimCard(b, 1, 'a'));
  assert.throws(() => store.update(file, (b) => store.claimCard(b, 1, 'b')), /already claimed/);
  // A failed mutation leaves the file as it was.
  assert.equal(store.load(file).cards[0].assignee, 'a');
});

test('concurrent CLI processes never lose a write', async () => {
  const file = tmpBoard();
  const N = 12;
  const run = (i) =>
    new Promise((resolve, reject) => {
      const p = spawn(process.execPath, [CLI, 'add', `card ${i}`, '--json'], { env: { ...process.env, FACTORY_BOARD: file } });
      let out = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (out += d));
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}\n${out}`))));
    });
  await Promise.all(Array.from({ length: N }, (_, i) => run(i)));
  const board = store.load(file);
  assert.equal(board.cards.length, N);
  assert.deepEqual(new Set(board.cards.map((c) => c.id)).size, N);
});

// Makes fs[name] fail with `code` for the first `times` calls whose first argument matches `when`.
function failing(t, name, code, times, when) {
  const real = fs[name];
  let left = times;
  t.mock.method(fs, name, (...args) => {
    if (left > 0 && when(args[0])) {
      left--;
      throw Object.assign(new Error(`${code}: simulated`), { code });
    }
    return real(...args);
  });
}

for (const code of ['EPERM', 'EACCES']) {
  test(`withLock retries a transient ${code} when creating the lock`, (t) => {
    const lock = `${tmpBoard()}.lock`;
    failing(t, 'mkdirSync', code, 3, (p) => p === lock);
    assert.equal(store.withLock(lock, () => 42), 42);
    assert.equal(fs.existsSync(lock), false);
  });
}

for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
  test(`update retries a transient ${code} on rename`, (t) => {
    const file = tmpBoard();
    failing(t, 'renameSync', code, 3, () => true);
    store.update(file, (b) => store.addCard(b, { title: 'kept' }));
    assert.equal(store.load(file).cards[0].title, 'kept');
  });
}

test('non-transient errors and transient ones past the deadline keep their code', (t) => {
  const lock = `${tmpBoard()}.lock`;
  failing(t, 'mkdirSync', 'EPERM', Infinity, (p) => p === lock);
  assert.throws(() => store.withLock(lock, () => 1, { timeoutMs: 100 }), { code: 'EPERM' });
  t.mock.restoreAll();

  failing(t, 'mkdirSync', 'ENOSPC', 1, (p) => p === lock);
  assert.throws(() => store.withLock(lock, () => 1), { code: 'ENOSPC' });
  t.mock.restoreAll();

  const file = tmpBoard();
  failing(t, 'renameSync', 'ENOSPC', 1, () => true);
  assert.throws(() => store.update(file, (b) => store.addCard(b, { title: 'x' })), { code: 'ENOSPC' });
});
