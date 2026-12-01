import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { install, FACTORY_ROOT, MARKER } from '../src/install.mjs';
import { doctor } from '../src/doctor.mjs';

const CLI = path.join(FACTORY_ROOT, 'bin', 'factory.mjs');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const commit = (dir, msg) => (git(dir, 'add', '-A'), git(dir, 'commit', '-q', '-m', msg), git(dir, 'rev-parse', 'HEAD'));

// A local "GitHub": a git repo on main holding a copy of the factory.
function upstream() {
  const dir = tmp('factory-up-');
  git(dir, 'init', '-q', '-b', 'main');
  for (const part of ['bin', 'src', 'hooks', 'skills', 'user-skills', 'package.json']) fs.cpSync(path.join(FACTORY_ROOT, part), path.join(dir, part), { recursive: true });
  return { dir, sha: commit(dir, 'first') };
}
function project(up) {
  const dir = tmp('factory-proj-');
  git(dir, 'init', '-q', '-b', 'main');
  const report = install(dir, { factoryRoot: up.dir });
  return { dir, report };
}
const marker = (dir) => fs.readFileSync(path.join(dir, '.prz-factory', MARKER), 'utf8');
const cli = (cwd, env, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
const withUpstream = (url, fn) => {
  const old = process.env.FACTORY_UPSTREAM;
  process.env.FACTORY_UPSTREAM = url;
  try {
    return fn();
  } finally {
    if (old === undefined) delete process.env.FACTORY_UPSTREAM;
    else process.env.FACTORY_UPSTREAM = old;
  }
};
const updateLine = (dir) => doctor(dir).checks.find((c) => c.name === 'update');

test('install records the commit of the checkout it runs from', () => {
  const up = upstream();
  const { dir, report } = project(up);
  assert.equal(report.runtime.commit, up.sha);
  assert.match(marker(dir), new RegExp(`^commit: ${up.sha}$`, 'm'));
});

test('doctor says a newer version exists and still passes that check', () => {
  const up = upstream();
  const { dir } = project(up);
  fs.writeFileSync(path.join(up.dir, 'NEW'), 'x');
  const newer = commit(up.dir, 'second');
  const line = withUpstream(up.dir, () => updateLine(dir));
  assert.ok(line.ok);
  assert.match(line.detail, new RegExp(`newer version.*${newer.slice(0, 7)}.*factory update`));
});

test('doctor does not fail on an unreachable upstream or a marker without commit', () => {
  const up = upstream();
  const { dir } = project(up);
  const gone = withUpstream(path.join(os.tmpdir(), 'no-such-upstream'), () => updateLine(dir));
  assert.ok(gone.ok);
  assert.match(gone.detail, /could not reach/);
  fs.writeFileSync(path.join(dir, '.prz-factory', MARKER), 'Managed by prz-factory 0.1.0\n');
  const old = withUpstream(up.dir, () => updateLine(dir));
  assert.ok(old.ok);
  assert.match(old.detail, /records no commit/);
});

test('factory update replaces the runtime, records the new commit and leaves no clone', () => {
  const up = upstream();
  const { dir } = project(up);
  fs.mkdirSync(path.join(up.dir, 'skills', 'extra'));
  fs.writeFileSync(path.join(up.dir, 'skills', 'extra', 'SKILL.md'), '---\nname: extra\ndescription: x\n---\n');
  const newer = commit(up.dir, 'second');
  const r = cli(dir, { FACTORY_UPSTREAM: up.dir }, 'update', '--json');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(JSON.parse(r.stdout).status, 'updated');
  assert.match(marker(dir), new RegExp(`^commit: ${newer}$`, 'm'));
  assert.ok(fs.existsSync(path.join(dir, '.prz-factory', 'skills', 'extra', 'SKILL.md')));
  assert.ok(!fs.existsSync(path.join(dir, '.prz-factory-src')));
});

test('factory update when current changes nothing; in the factory repo it fails', () => {
  const up = upstream();
  const { dir } = project(up);
  const before = marker(dir);
  const r = cli(dir, { FACTORY_UPSTREAM: up.dir }, 'update');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /already up to date/);
  assert.equal(marker(dir), before);
  assert.ok(!fs.existsSync(path.join(dir, '.prz-factory-src')));
  assert.match(cli(dir, {}, '--help').stdout, /^  update /m);
  const self = cli(FACTORY_ROOT, { FACTORY_UPSTREAM: up.dir }, 'update');
  assert.equal(self.status, 1);
  assert.match(self.stderr, /factory itself/);
});
