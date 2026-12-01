import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { FACTORY_ROOT } from '../src/install.mjs';

const HOOK = path.join(FACTORY_ROOT, 'hooks', 'factory-memory.mjs');
const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'ignore' });

function repo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'factory-mem-')));
  git(dir, 'init', '-q', '-b', 'trunk');
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init');
  return dir;
}
const run = (cwd, event, native = {}, raw) => {
  const r = spawnSync('node', [HOOK, event], { cwd, input: raw ?? JSON.stringify({ session_id: 's1', cwd, ...native }), encoding: 'utf8' });
  return { status: r.status, out: JSON.parse(r.stdout.trim() || 'null') };
};

test('start in the main checkout resumes the file edited before the end', () => {
  const dir = repo();
  const file = path.join(dir, 'lib', 'widget.js');
  run(dir, 'start');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
  run(dir, 'edit', { tool_input: { file_path: file } });
  run(dir, 'end');
  const { status, out } = run(dir, 'start', { session_id: 's2' });
  assert.equal(status, 0);
  assert.match(out.hookSpecificOutput.additionalContext, /widget\.js/);
});

test('in a worktree it exits 0 with {} and creates no .rsc/', () => {
  const dir = repo();
  const wt = path.join(dir, '..', path.basename(dir) + '-wt');
  git(dir, 'worktree', 'add', '-q', '-b', 'w', wt);
  const { status, out } = run(wt, 'start');
  assert.equal(status, 0);
  assert.deepEqual(out, {});
  assert.ok(!fs.existsSync(path.join(wt, '.rsc')) && !fs.existsSync(path.join(dir, '.rsc')));
});

test('compact and end remind the worklog only when docs/worklog/ exists', () => {
  const dir = repo();
  for (const event of ['compact', 'end']) assert.ok(!JSON.stringify(run(dir, event).out).includes('docs/worklog'));
  fs.mkdirSync(path.join(dir, 'docs', 'worklog'), { recursive: true });
  for (const event of ['compact', 'end']) assert.match(run(dir, event).out.systemMessage, /docs\/worklog\//);
});

test('broken JSON on stdin exits 0', () => {
  assert.equal(run(repo(), 'start', {}, '{nope').status, 0);
});

test('from a subfolder the store and the worklog belong to the project root', () => {
  const dir = repo();
  const sub = path.join(dir, 'lib');
  fs.mkdirSync(path.join(dir, 'docs', 'worklog'), { recursive: true });
  fs.mkdirSync(sub);
  assert.match(run(sub, 'end').out.systemMessage, /docs\/worklog\//);
  assert.ok(!fs.existsSync(path.join(sub, '.rsc')));
});
