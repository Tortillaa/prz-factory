import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as store from '../src/store.mjs';
import * as run from '../src/run.mjs';
import { DEFAULTS, loadConfig } from '../src/config.mjs';
import { GOOD_BODY } from './fixtures.mjs';

const ROOT = path.resolve('/repo');
const config = { ...DEFAULTS, maxWorkers: 3, review: { lenses: ['qa', 'code'] } };

// Builds a board in memory: cards [{ title, column, labels, blockedBy, assignee, run, lenses }].
// lenses: { qa: 'worker-name' | { verdict } } claims or settles review lenses.
function board(cards) {
  const b = { version: 1, nextId: 1, cards: [] };
  for (const c of cards) {
    const card = store.addCard(b, { title: c.title ?? 'card', body: GOOD_BODY, labels: c.labels, blockedBy: c.blockedBy });
    if (c.column && c.column !== 'backlog') store.moveCard(b, card.id, c.column, null, { force: true });
    if (c.assignee) store.claimCard(b, card.id, c.assignee);
    if (c.run) Object.assign(card.run, c.run);
    for (const [lens, v] of Object.entries(c.lenses || {})) {
      if (typeof v === 'string') store.claimLens(b, card.id, lens, v);
      else card.panel.lenses[lens] = { ...v };
    }
  }
  return b;
}

test('plan finishes work before starting more, and fills only free slots', () => {
  const b = board([
    { column: 'ready' },                                  // 1
    { column: 'building' },                               // 2 waiting for a builder
    { column: 'review', run: { branch: 'factory/3-x' } }, // 3 waiting for its panel
    { column: 'qa', assignee: 'qa-4' },                   // 4 in flight: takes a slot
    { column: 'ready', labels: ['qa'] },                  // 5
    { column: 'spec' },                                   // 6 an idea to write up
  ]);
  const actions = run.plan(b, config, ROOT);
  assert.deepEqual(actions.map((a) => [a.id, a.lane, a.lens, a.worker]), [[3, 'review', 'qa', 'review-qa-3'], [3, 'review', 'code', 'review-code-3']]);
  assert.deepEqual(
    run.plan(b, { ...config, maxWorkers: 10 }, ROOT).map((a) => [a.id, a.lane, a.lens]),
    [[3, 'review', 'qa'], [3, 'review', 'code'], [2, 'build', null], [1, 'build', null], [5, 'qa', null], [6, 'spec', null]],
  );
  assert.deepEqual(run.plan(b, { ...config, maxWorkers: 1 }, ROOT), []);
});

test('plan dispatches each lens once: not while claimed, not after its verdict', () => {
  const b = board([
    { column: 'review', run: { branch: 'b1' }, lenses: { qa: 'review-qa-1' } },
    { column: 'review', run: { branch: 'b2' }, lenses: { qa: { verdict: 'pass' }, code: { verdict: 'pass' } } }, // panel done, merge pending
    { column: 'review' }, // no branch: nothing to review
  ]);
  assert.equal(run.inFlight(b).length, 1, 'a claimed lens takes a worker slot');
  assert.deepEqual(run.plan(b, { ...config, maxWorkers: 9 }, ROOT).map((a) => [a.id, a.lens]), [[1, 'code']]);
  const s = run.status(b, config, ROOT);
  assert.deepEqual(s.panels.map((p) => p.lenses), [{ qa: 'reviewing', code: 'waiting' }, { qa: 'pass', code: 'pass' }, { qa: 'waiting', code: 'waiting' }]);
  assert.deepEqual(s.inFlight.map((f) => [f.id, f.worker, f.lens]), [[1, 'review-qa-1', 'qa']]);
});

test('plan skips blocked dependencies and cards outside the pipeline', () => {
  const b = board([{ column: 'ready' }, { column: 'ready', blockedBy: [1] }, { column: 'blocked' }, { column: 'done' }, {}]);
  assert.deepEqual(run.plan(b, { ...config, maxWorkers: 9 }, ROOT).map((a) => a.id), [1]);
});

test('placement reuses the card worktree when it still exists; each reviewer gets its own', () => {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-wt-'));
  const b = board([{ column: 'qa', run: { worktree: wt } }, { column: 'ready', run: { worktree: path.join(wt, 'gone') } }, { column: 'ready', run: { worktree: ROOT } }]);
  assert.deepEqual(run.placement(b.cards[0], ROOT), { worktree: `path:${wt}` });
  assert.deepEqual(run.placement(b.cards[1], ROOT), { worktree: 'new-top-level', repo: `path:${ROOT}`, name: 'factory-2' });
  assert.equal(run.placement(b.cards[2], ROOT).worktree, 'new-top-level', 'never the main checkout');

  assert.deepEqual(run.placement(b.cards[0], ROOT, 'code'), { worktree: 'new-top-level', repo: `path:${ROOT}`, name: 'factory-1-code' }, 'not the builder worktree');
  b.cards[0].panel.lenses.code = { worktree: wt };
  assert.deepEqual(run.placement(b.cards[0], ROOT, 'code'), { worktree: `path:${wt}` }, 'the same lens reuses its own worktree next round');
});

test('spec names the worker, the card, the skill and the fallbacks', () => {
  const [card] = board([{ title: 'Login', column: 'ready' }]).cards;
  const text = run.spec(card, 'build', 'build-1', ROOT);
  assert.match(text, /factory-build/);
  assert.match(text, /factory start 1 --lane build --as build-1/);
  assert.match(text, /skills[\\/]factory-build[\\/]SKILL\.md/);
  assert.match(text, /bin[\\/]factory\.mjs/);

  const review = run.spec(card, 'review', 'review-ops-1', ROOT, 'ops');
  assert.match(review, /factory start 1 --lane review --lens ops --as review-ops-1/);
  assert.match(review, /\*\*ops\*\* reviewer of a parallel panel/);
  assert.match(review, /factory verdict/);
  assert.throws(() => run.spec(card, 'review', 'review-1', ROOT), /needs --lens/);
  assert.match(run.spec(card, 'spec', 'spec-1', ROOT), /factory start 1 --lane spec --as spec-1[\s\S]*to ready, or to blocked/);
});

test('status flags a coordinator claim left without a dispatch, never a person\'s', () => {
  const b = { version: 1, nextId: 46, cards: [] };
  const mk = (who, lens = null) => {
    const card = store.addCard(b, { title: 'card', body: GOOD_BODY });
    store.moveCard(b, card.id, lens ? 'review' : 'building', null, { force: true });
    if (lens) store.claimLens(b, card.id, lens, who(card.id)); else store.claimCard(b, card.id, who(card.id));
    return card;
  };
  const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
  const lost = mk(() => 'review-qa-46-r3', 'qa');
  lost.panel.lenses.qa.claimedAt = ago(5);
  const sent = mk((id) => `build-${id}`);
  sent.claimedAt = ago(5);
  sent.run.dispatch = 'd1';
  const fresh = mk((id) => `build-${id}`);
  fresh.claimedAt = ago(1);
  const mine = mk(() => 'user');
  mine.claimedAt = ago(5);
  const s = run.status(b, config, ROOT);
  assert.deepEqual(s.inFlight.map((f) => [f.worker, f.undispatched]), [
    ['review-qa-46-r3', true], ['build-47', undefined], ['build-48', undefined], ['user', undefined],
  ]);
});

test('status reports in-flight age, stale claims, approvals, needs-you, blockers and idleness', () => {
  const b = board([
    { column: 'building', assignee: 'build-1' },
    { column: 'blocked', labels: ['needs-you'] },
    { column: 'ready', blockedBy: [1] },
    { column: 'blocked', labels: ['needs-you', 'merge-approval'], run: { branch: 'factory/4-x', reviewedSha: 'abc12345' } },
  ]);
  b.cards[0].claimedAt = new Date(Date.now() - 4 * 60 * 60_000).toISOString();
  const s = run.status(b, config, ROOT);
  assert.equal(s.counts.building, 1);
  assert.equal(s.counts.spec, 0);
  assert.deepEqual(s.inFlight.map((f) => [f.id, f.worker, f.stale]), [[1, 'build-1', true]]);
  assert.deepEqual(s.needsYou.map((n) => n.id), [2], 'a merge request is not listed as a problem');
  assert.deepEqual(s.approvals.map((a) => [a.id, a.branch, a.sha]), [[4, 'factory/4-x', 'abc12345']]);
  assert.deepEqual(s.waitingOnDeps, [{ id: 3, waitingOn: [1] }]);
  assert.equal(s.idle, false);
  assert.equal(run.status(board([{ column: 'done' }]), config, ROOT).idle, true);
});

test('reclaim releases a card whose worker vanished, and blocks it the second time', () => {
  const b = board([{ column: 'building', assignee: 'build-1', run: { dispatch: 'd1' } }]);
  assert.equal(run.reclaim(b, 1, { worker: 'someone-else' }).action, 'none');
  const first = run.reclaim(b, 1, { worker: 'build-1', reason: 'crashed' });
  assert.equal(first.action, 'released');
  assert.equal(b.cards[0].assignee, null);
  assert.equal(b.cards[0].run.dispatch, undefined);
  assert.equal(run.reclaim(b, 1, {}).action, 'none', 'nothing to reclaim once released');

  store.claimCard(b, 1, 'build-1');
  const second = run.reclaim(b, 1, { reason: 'crashed again' });
  assert.equal(second.action, 'blocked');
  assert.equal(b.cards[0].column, 'blocked');
  assert.ok(b.cards[0].labels.includes('needs-you'));
});

test('reclaim frees one reviewer without touching the rest of the panel', () => {
  const b = board([{ column: 'review', run: { branch: 'b' }, lenses: { qa: 'review-qa-1', code: 'review-code-1' } }]);
  assert.equal(run.reclaim(b, 1, {}).action, 'none', 'two reviewers: say which');
  const first = run.reclaim(b, 1, { worker: 'review-qa-1', reason: 'crashed' });
  assert.deepEqual([first.action, first.lens], ['released', 'qa']);
  assert.deepEqual(store.claimsOf(b.cards[0]).map((k) => k.worker), ['review-code-1']);
  assert.deepEqual(run.plan(b, { ...config, maxWorkers: 9 }, ROOT).map((a) => a.lens), ['qa'], 'the freed lens is dispatched again');

  store.claimLens(b, 1, 'qa', 'review-qa-1');
  const second = run.reclaim(b, 1, { worker: 'review-qa-1', reason: 'crashed again' });
  assert.equal(second.action, 'blocked');
  assert.equal(b.cards[0].column, 'blocked');
  assert.deepEqual(store.claimsOf(b.cards[0]), [], 'leaving review ends every claim');
});

test('stop releases everything in flight and lists the dispatches', () => {
  const b = board([
    { column: 'building', assignee: 'build-1', run: { dispatch: 'd1' } },
    { column: 'qa', assignee: 'qa-2' },
    { column: 'blocked', assignee: 'x' },
    { column: 'review', run: { branch: 'b' }, lenses: { code: 'review-code-4' } },
    { column: 'spec', assignee: 'spec-5' },
  ]);
  run.recordDispatch(b, 4, { worker: 'review-code-4', dispatch: 'd4' });
  const { stopped } = run.stop(b);
  assert.deepEqual(stopped, [
    { id: 1, worker: 'build-1', lens: null, dispatch: 'd1' },
    { id: 2, worker: 'qa-2', lens: null, dispatch: null },
    { id: 4, worker: 'review-code-4', lens: 'code', dispatch: 'd4' },
    { id: 5, worker: 'spec-5', lens: null, dispatch: null },
  ]);
  assert.equal(run.inFlight(b).length, 0);
  assert.equal(b.cards[2].assignee, 'x', 'blocked cards are not in flight');
});

test('recordDispatch writes only while the worker still holds the card or its lens', () => {
  const b = board([{ column: 'building', assignee: 'build-1' }, { column: 'qa' }, { column: 'review', run: { branch: 'b' }, lenses: { qa: 'review-qa-3' } }]);
  assert.equal(run.recordDispatch(b, 1, { worker: 'build-1', dispatch: 'd1' }).recorded, true);
  assert.equal(b.cards[0].run.dispatch, 'd1');
  const late = run.recordDispatch(b, 2, { worker: 'build-2', dispatch: 'd2' });
  assert.equal(late.recorded, false);
  assert.equal(b.cards[1].run.dispatch, undefined);

  const lens = run.recordDispatch(b, 3, { worker: 'review-qa-3', dispatch: 'd3' });
  assert.deepEqual([lens.recorded, lens.lens], [true, 'qa']);
  assert.equal(b.cards[2].panel.lenses.qa.dispatch, 'd3');
  assert.equal(b.cards[2].run.dispatch, undefined, 'a lens dispatch is not the card dispatch');
  assert.equal(run.recordDispatch(b, 3, { worker: 'review-code-3', dispatch: 'd9' }).recorded, false);
});

test('a relaunch with a new dispatch restarts the worker age; the first or a repeated one does not', () => {
  const T0 = '2026-01-01T00:00:00.000Z';
  const b = board([{ column: 'building', assignee: 'build-1' }, { column: 'review', run: { branch: 'b' }, lenses: { qa: 'review-qa-2' } }]);
  b.cards[0].claimedAt = T0;
  b.cards[1].panel.lenses.qa.claimedAt = T0;

  run.recordDispatch(b, 1, { worker: 'build-1', dispatch: 'd1' });
  assert.equal(b.cards[0].claimedAt, T0, 'first dispatch keeps the claim time');
  run.recordDispatch(b, 1, { worker: 'build-1', dispatch: 'd1' });
  assert.equal(b.cards[0].claimedAt, T0, 'same dispatch again changes nothing');
  run.recordDispatch(b, 1, { worker: 'build-1', dispatch: 'd2' });
  assert.ok(b.cards[0].claimedAt > T0);

  run.recordDispatch(b, 2, { worker: 'review-qa-2', dispatch: 'd1' });
  run.recordDispatch(b, 2, { worker: 'review-qa-2', dispatch: 'd2' });
  assert.ok(b.cards[1].panel.lenses.qa.claimedAt > T0);

  const flying = run.status(b, config, ROOT).inFlight;
  assert.deepEqual(flying.map((f) => [f.ageMinutes, f.stale]), [[0, false], [0, false]]);
});

test('plan dispatches the merge agent first, in the card worktree, on its own model', () => {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-wt-'));
  const b = board([{ column: 'ready' }, { column: 'merge', run: { branch: 'factory/2-x', worktree: wt } }]);
  const cfg = { ...config, agents: { merge: { agent: 'claude', model: 'claude-haiku-5-5' }, build: { agent: 'claude', model: 'claude-sonnet-5-5' } } };
  const actions = run.plan(b, cfg, ROOT);
  assert.deepEqual(actions.map((a) => [a.id, a.lane, a.worker, a.launch.model]), [[2, 'merge', 'merge-2', 'claude-haiku-5-5'], [1, 'build', 'build-1', 'claude-sonnet-5-5']]);
  assert.deepEqual(actions[0].placement, { worktree: `path:${wt}` });
  assert.match(run.spec(b.cards[1], 'merge', 'merge-2', ROOT), /factory-merge[\s\S]*factory start 2 --lane merge --as merge-2[\s\S]*`factory merge`/);
  assert.doesNotMatch(run.spec(b.cards[1], 'merge', 'merge-2', ROOT), /ponytail/, 'the merge agent writes no code');
  assert.doesNotMatch(run.spec(b.cards[1], 'merge', 'merge-2', ROOT), /unslop/, 'nor designs screens');
});

test('spec, build and review workers are told to load unslop when the card changes a screen', () => {
  const card = board([{ column: 'ready' }]).cards[0];
  for (const [lane, worker, lens] of [['spec', 'spec-1'], ['build', 'build-1'], ['review', 'review-code-1', 'code']]) {
    assert.match(run.spec(card, lane, worker, ROOT, lens), /changes a screen[\s\S]*`unslop`[\s\S]*skills[\\/]unslop[\\/]SKILL\.md/, lane);
  }
});

test('worker names carry the round after the first: a leftover worker cannot act under the new claim', () => {
  assert.equal(run.workerName(8, 'review', 'qa'), 'review-qa-8');
  assert.equal(run.workerName(8, 'review', 'qa', 3), 'review-qa-8-r3');
  assert.equal(run.workerName(8, 'build', null, 2), 'build-8-r2');

  const b = board([{ column: 'ready' }]);
  assert.equal(run.plan(b, config, ROOT)[0].worker, 'build-1', 'first round: no suffix');
  store.moveCard(b, 1, 'building');
  store.moveCard(b, 1, 'review', null, { force: true });
  b.cards[0].run.branch = 'factory/1-x';
  assert.equal(run.plan(b, config, ROOT)[0].worker, 'review-qa-1');
  store.moveCard(b, 1, 'building', null, { force: true });
  assert.equal(run.plan(b, config, ROOT)[0].worker, 'build-1-r2', 'a card sent back gets a new name');
  store.moveCard(b, 1, 'review', null, { force: true });
  assert.equal(run.plan(b, config, ROOT)[0].worker, 'review-qa-1-r2');

  // The leftover reviewer of round 1 is refused by round 2's claim.
  store.claimLens(b, 1, 'qa', 'review-qa-1-r2');
  assert.throws(() => store.claimLens(b, 1, 'qa', 'review-qa-1'), /already claimed by review-qa-1-r2/);
});

test('a reviewer whose round another lens ended becomes an orphan to stop; the one that ended it does not', () => {
  const b = board([{ column: 'review', run: { branch: 'b' }, lenses: { qa: 'review-qa-1', security: 'review-security-1', code: 'review-code-1' } }]);
  run.recordDispatch(b, 1, { worker: 'review-qa-1', dispatch: 'd-qa' });
  run.recordDispatch(b, 1, { worker: 'review-security-1', dispatch: 'd-sec' });
  // code never recorded a dispatch: nothing to stop for it.
  store.sendBack(b, 1, { who: 'review-security-1', role: 'review:security', text: 'S1 blocker' });
  assert.equal(b.cards[0].column, 'building');
  assert.deepEqual(b.cards[0].orphans.map((o) => [o.worker, o.lens, o.dispatch]), [['review-qa-1', 'qa', 'd-qa']]);

  const s = run.status(b, config, ROOT);
  assert.deepEqual(s.toStop.map((o) => [o.id, o.worker, o.dispatch]), [[1, 'review-qa-1', 'd-qa']]);
  assert.equal(s.idle, false, 'not idle while a worker must be stopped');

  store.forgetOrphan(b, 1, 'd-qa');
  assert.deepEqual(run.status(b, config, ROOT).toStop, []);
  assert.throws(() => store.forgetOrphan(b, 1, 'd-qa'), /no orphaned dispatch/);
});

test('the builder of a card that came back is told to call its advisor', () => {
  const b = board([{ column: 'ready' }]);
  const card = b.cards[0];
  assert.doesNotMatch(run.spec(card, 'build', 'build-1', ROOT), /has come back/);
  store.moveCard(b, 1, 'building');
  store.moveCard(b, 1, 'review', null, { force: true });
  store.sendBack(b, 1, { who: 'r', role: 'review:security', text: 'S1' });
  assert.match(run.spec(card, 'build', 'build-1-r2', ROOT), /has come back 1 time from review[\s\S]*call your\s+advisor/);
  assert.doesNotMatch(run.spec(card, 'spec', 'spec-1', ROOT), /has come back/, 'only the builder');
});

test('light panel: a Low-risk card with no business label gets two lenses; anything else, all four', async () => {
  const { lensesFor } = await import('../src/lanes.mjs');
  const full = { ...DEFAULTS, maxWorkers: 20 };
  const high = GOOD_BODY.replace('🟢 **Low**', '🔴 **High**');
  const b = board([
    { column: 'review', run: { branch: 'b1' } },                       // 1: Low, no label
    { column: 'review', run: { branch: 'b2' }, labels: ['pricing'] }, // 2: Low but business
    { column: 'review', run: { branch: 'b3' } },                       // 3: High
  ]);
  b.cards[2].body = high;
  assert.deepEqual(lensesFor(b.cards[0], full), ['qa', 'code']);
  assert.deepEqual(lensesFor(b.cards[1], full), ['qa', 'security', 'code', 'ops']);
  assert.deepEqual(lensesFor(b.cards[2], full), ['qa', 'security', 'code', 'ops']);
  assert.deepEqual(lensesFor(b.cards[0], { ...full, review: { ...full.review, light: [] } }), ['qa', 'security', 'code', 'ops'], 'light: [] turns it off');
  const perCard = run.plan(b, full, ROOT).reduce((n, a) => ({ ...n, [a.id]: (n[a.id] || 0) + 1 }), {});
  assert.deepEqual(perCard, { 1: 2, 2: 4, 3: 4 });

  // An escalation (needs-human) upgrades a light round to the full panel: the missing lenses get dispatched.
  b.cards[0].panel.lenses = { qa: { verdict: 'pass' }, code: { verdict: 'pass' } };
  b.cards[0].labels.push('needs-human');
  assert.deepEqual(run.plan(b, full, ROOT).filter((a) => a.id === 1).map((a) => a.lens), ['security', 'ops']);
});

test('maxWorkers per agent: reviewers on Grok do not take the slots of builders on Claude', () => {
  const cfg = { ...DEFAULTS, maxWorkers: { claude: 1, grok: 2 }, review: { lenses: ['qa', 'code', 'ops'], light: [] }, agents: { review: { agent: 'grok', model: 'grok-4.7' } } };
  const b = board([
    { column: 'review', run: { branch: 'b1' } }, // 3 lenses on grok: 2 fit
    { column: 'ready' },                          // build on claude: fits
    { column: 'ready' },                          // claude is full
  ]);
  assert.deepEqual(run.plan(b, cfg, ROOT).map((a) => [a.id, a.lane, a.lens, a.launch.agent]), [
    [1, 'review', 'qa', 'grok'], [1, 'review', 'code', 'grok'], [2, 'build', null, 'claude'],
  ]);
  // A claude worker already in flight takes the only claude slot; grok keeps its own two.
  store.claimCard(b, 3, 'build-3');
  store.moveCard(b, 3, 'building', null, { force: true });
  assert.deepEqual(run.plan(b, cfg, ROOT).map((a) => a.launch.agent), ['grok', 'grok']);
});

test('maxWorkers is validated: a number, or a positive number per agent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-mw-'));
  const write = (c) => fs.writeFileSync(path.join(dir, 'factory.config.json'), JSON.stringify(c));
  write({ maxWorkers: { claude: 3, grok: 4 } });
  assert.deepEqual(loadConfig(dir).config.maxWorkers, { claude: 3, grok: 4 });
  for (const bad of [{ maxWorkers: 0 }, { maxWorkers: {} }, { maxWorkers: { claude: 0 } }, { maxWorkers: [3] }]) {
    write(bad);
    assert.throws(() => loadConfig(dir), /"maxWorkers" must be/);
  }
});

// `factory dispatch` against a fake Orca: one coordinator step with no manual Orca calls.
test('dispatch: starts what the plan says, stops orphans, releases finished workers, and recovers from a failed start', async () => {
  const { dispatch } = await import('../src/dispatch.mjs');
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'factory-dispatch-')));
  const file = path.join(dir, 'board.json');
  const log = path.join(dir, 'orca.log');
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const prev = { orca: process.env.FACTORY_ORCA, log: process.env.FAKE_ORCA_LOG, fail: process.env.FAKE_ORCA_FAIL };
  process.env.FACTORY_ORCA = path.join(import.meta.dirname, 'fake-orca.mjs');
  process.env.FAKE_ORCA_LOG = log;
  const cfg = { ...config, maxWorkers: 5, agents: { review: { agent: 'grok', model: 'grok-4.7', effort: 'high' } } };
  try {
    store.update(file, (b) => {
      store.addCard(b, { title: 'idea', column: 'spec' });
      const c = store.addCard(b, { title: 'built', body: GOOD_BODY });
      store.moveCard(b, c.id, 'review', null, { force: true });
      c.run.branch = 'factory/2-built';
    });

    const first = dispatch({ file, config: cfg, repoRoot: ROOT });
    assert.deepEqual(first.events.filter((e) => e.kind !== 'served').map((e) => [e.kind, e.id, e.worker]), [['started', 2, 'review-qa-2'], ['started', 2, 'review-code-2'], ['started', 1, 'spec-1']]);
    const starts = calls().filter((c) => c.args[1] === 'worker-start');
    assert.deepEqual(starts[0].args.slice(starts[0].args.indexOf('--agent'), starts[0].args.indexOf('--agent') + 6), ['--agent', 'grok', '--model', 'grok-4.7', '--effort', 'high']);
    assert.match(starts[0].input, /review \(qa\) worker/, 'the spec goes in on stdin');
    assert.ok(starts[2].args.includes('--base-branch'), 'a new worktree is created from the base');
    let b = store.load(file);
    assert.equal(b.cards[1].panel.lenses.qa.dispatch, starts[0].args.length && b.cards[1].panel.lenses.qa.dispatch);
    assert.equal(b.workers.length, 3);

    // The spec writer hands off (its claim is gone) and code fails the round while qa still runs.
    store.update(file, (bd) => store.releaseCard(bd, 1));
    store.update(file, (bd) => store.sendBack(bd, 2, { who: 'review-code-2', role: 'review:code', text: 'C1' }));
    fs.rmSync(log);
    const second = dispatch({ file, config: cfg, repoRoot: ROOT });
    const kinds = second.events.map((e) => [e.kind, e.worker]);
    assert.ok(kinds.some(([k, w]) => k === 'stopped' && w === 'review-qa-2'), 'the qa reviewer of the closed round is stopped');
    assert.ok(kinds.some(([k, w]) => k === 'released' && w === 'spec-1'), 'the finished spec writer is released');
    assert.ok(kinds.some(([k, w]) => k === 'released' && w === 'review-code-2'), 'and so is the reviewer that ended the round');
    assert.ok(kinds.some(([k, w]) => k === 'started' && w === 'build-2'), 'the card goes back to a builder');
    b = store.load(file);
    assert.deepEqual(b.cards[1].orphans, []);
    assert.deepEqual(b.workers.filter((w) => !w.released).map((w) => w.worker).sort(), ['build-2', 'spec-1'], 'the card left in spec gets a new spec writer');
    // Every worker stays on record for `factory report`, with how it ended.
    assert.deepEqual(b.workers.filter((w) => w.released).map((w) => [w.worker, w.outcome]).sort(), [['review-code-2', 'done'], ['review-qa-2', 'round-over'], ['spec-1', 'done']]);

    // A start that Orca refuses gives the claim back, so the next dispatch tries again.
    store.update(file, (bd) => store.addCard(bd, { title: 'idea 2', column: 'spec' }));
    process.env.FAKE_ORCA_FAIL = 'worker-start';
    const third = dispatch({ file, config: cfg, repoRoot: ROOT });
    assert.deepEqual(third.events.filter((e) => e.kind === 'failed').map((e) => e.worker), ['spec-3']);
    assert.equal(store.load(file).cards[2].assignee, null);

    // 4 · A card in done: its clean worktree is removed by the same step, and reported.
    const repo = fs.mkdtempSync(path.join(dir, 'repo-'));
    const g = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
    g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@e.com'); g('config', 'user.name', 't');
    fs.writeFileSync(path.join(repo, 'a'), 'a'); g('add', '.'); g('commit', '-qm', 'i');
    const wtPath = path.join(dir, 'factory-9');
    g('worktree', 'add', '-q', '--detach', wtPath);
    store.update(file, (bd) => {
      bd.nextId = 9;
      const c = store.addCard(bd, { title: 'finished' });
      store.moveCard(bd, c.id, 'done', null, { force: true });
    });
    const fourth = dispatch({ file, config: cfg, repoRoot: repo });
    assert.deepEqual(fourth.events.filter((e) => e.kind === 'cleaned').map((e) => [e.id, path.resolve(e.path)]), [[9, path.resolve(wtPath)]]);
    assert.ok(!fs.existsSync(wtPath));
  } finally {
    for (const [k, v] of [['FACTORY_ORCA', prev.orca], ['FAKE_ORCA_LOG', prev.log], ['FAKE_ORCA_FAIL', prev.fail]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('dispatch: opens the web board in an Orca terminal unless a live serve.json exists', async () => {
  const { dispatch } = await import('../src/dispatch.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-served-'));
  const file = path.join(dir, 'board.json');
  const log = path.join(dir, 'orca.log');
  const creates = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).args).filter((a) => a[1] === 'create') : []);
  const prev = { orca: process.env.FACTORY_ORCA, log: process.env.FAKE_ORCA_LOG, fail: process.env.FAKE_ORCA_FAIL };
  process.env.FACTORY_ORCA = path.join(import.meta.dirname, 'fake-orca.mjs');
  process.env.FAKE_ORCA_LOG = log;
  const step = () => dispatch({ file, config, repoRoot: ROOT }).events.filter((e) => e.kind === 'served');
  try {
    assert.equal(step().length, 1);
    const [args] = creates();
    assert.equal(args[args.indexOf('--title') + 1], 'Tablero web');
    assert.match(args[args.indexOf('--command') + 1], /serve$/);

    fs.rmSync(log, { force: true });
    fs.writeFileSync(path.join(dir, 'serve.json'), JSON.stringify({ port: 4747, pid: process.pid }));
    assert.equal(step().length, 0);
    assert.equal(creates().length, 0, 'a live serve gets no terminal');

    fs.writeFileSync(path.join(dir, 'serve.json'), JSON.stringify({ port: 4747, pid: 2 ** 22 + 12345 }));
    assert.equal(step().length, 1, 'a dead pid gets one');
    assert.equal(creates().length, 1);

    process.env.FAKE_ORCA_FAIL = 'create';
    const [failed] = step();
    assert.match(failed.note, /terminal create/);
  } finally {
    for (const [k, v] of [['FACTORY_ORCA', prev.orca], ['FAKE_ORCA_LOG', prev.log], ['FAKE_ORCA_FAIL', prev.fail]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('roleTitle: every agent is named after its role', async () => {
  const { roleTitle } = await import('../src/run.mjs');
  const c = { id: 7 };
  assert.deepEqual(
    [['spec'], ['build'], ['build', null, 2], ['review', 'code'], ['merge'], ['qa']].map(([l, lens, r]) => roleTitle(c, l, lens, r)),
    ['Spec Writer #7', 'Builder #7', 'Builder #7 · ronda 2', 'Reviewer code #7', 'Agente de merge #7', 'QA #7'],
  );
});

test('dispatch: names the worktree and task after the role, and a failed worktree set only leaves a note', async () => {
  const { dispatch } = await import('../src/dispatch.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-names-'));
  const file = path.join(dir, 'board.json');
  const log = path.join(dir, 'orca.log');
  const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).args);
  const prev = { orca: process.env.FACTORY_ORCA, log: process.env.FAKE_ORCA_LOG, fail: process.env.FAKE_ORCA_FAIL };
  process.env.FACTORY_ORCA = path.join(import.meta.dirname, 'fake-orca.mjs');
  process.env.FAKE_ORCA_LOG = log;
  const cfg = { ...config, maxWorkers: 5, review: { ...config.review, lenses: ['qa'] } };
  try {
    store.update(file, (b) => store.addCard(b, { title: 'to build', body: GOOD_BODY, column: 'ready' }));
    dispatch({ file, config: cfg, repoRoot: ROOT });
    const start = calls().find((a) => a[1] === 'worker-start');
    assert.match(start[start.indexOf('--task-title') + 1], /^Builder #1/);
    assert.equal(start[start.indexOf('--display-name') + 1], 'Builder #1');
    assert.ok(!calls().some((a) => a[0] === 'terminal' && a[1] === 'rename'), 'no terminal rename');

    // A reviewer reuses a worktree that already exists: it is renamed with `worktree set`.
    store.update(file, (b) => {
      store.releaseCard(b, 1);
      store.moveCard(b, 1, 'review', null, { force: true });
      b.cards[0].run.branch = 'factory/1-x';
      b.cards[0].panel.lenses.qa = { worktree: dir };
    });
    fs.rmSync(log);
    process.env.FAKE_ORCA_FAIL = 'set';
    const { events } = dispatch({ file, config: cfg, repoRoot: ROOT });
    assert.deepEqual(calls().find((a) => a[1] === 'set'), ['worktree', 'set', '--worktree', `path:${dir}`, '--display-name', 'Reviewer qa #1', '--json']);
    const started = events.find((e) => e.kind === 'started');
    assert.match(started.note, /worktree set/);
  } finally {
    for (const [k, v] of [['FACTORY_ORCA', prev.orca], ['FAKE_ORCA_LOG', prev.log], ['FAKE_ORCA_FAIL', prev.fail]]) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('report: workers, minutes and wasted rounds per lane, model and card', async () => {
  const { report } = await import('../src/report.mjs');
  const b = board([{ title: 'one', column: 'done' }, { title: 'two', column: 'review' }]);
  const t = (m) => new Date(Date.UTC(2026, 10, 12, 10, m)).toISOString();
  b.workers = [
    { id: 1, worker: 'spec-1', lane: 'spec', agent: 'claude', model: 'claude-sonnet-5-5', startedAt: t(0), endedAt: t(2), outcome: 'done' },
    { id: 1, worker: 'build-1', lane: 'build', agent: 'claude', model: 'claude-sonnet-5-5', startedAt: t(2), endedAt: t(6), outcome: 'done' },
    { id: 2, worker: 'review-qa-2', lane: 'review', lens: 'qa', agent: 'grok', model: 'grok-4.7', startedAt: t(0), endedAt: t(10), outcome: 'round-over' },
    { id: 2, worker: 'review-code-2', lane: 'review', lens: 'code', agent: 'grok', model: 'grok-4.7', startedAt: t(0) }, // still running
  ];
  const r = report(b, Date.parse(t(5)));
  assert.equal(r.workers, 4);
  assert.equal(r.minutes, 2 + 4 + 10 + 5);
  assert.equal(r.wastedMinutes, 10);
  assert.deepEqual(r.byLane.review, { workers: 2, minutes: 15, wasted: 10 });
  assert.deepEqual(r.byModel['claude claude-sonnet-5-5'], { workers: 2, minutes: 6, wasted: 0 });
  assert.deepEqual(r.cards.map((c) => [c.id, c.workers, c.minutes]), [[1, 2, 6], [2, 2, 15]]);
});
