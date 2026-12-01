// `factory update`: bring the vendored runtime (.prz-factory/) to the latest main of the factory.
// The marker keeps the commit it was installed from; doctor and update compare it with upstream.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { MARKER, RUNTIME_DIR } from './install.mjs';

export const UPSTREAM = 'https://github.com/Tortillaa/prz-factory.git';
const CLONE_DIR = '.prz-factory-src';
export const upstreamUrl = () => process.env.FACTORY_UPSTREAM || UPSTREAM;

const git = (args, opts = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }).trim();

// The commit a marker file records, or null (old copies have none).
export function markerCommit(dir) {
  try {
    return fs.readFileSync(path.join(dir, RUNTIME_DIR, MARKER), 'utf8').match(/^commit: (\w+)$/m)?.[1] || null;
  } catch {
    return null;
  }
}

// Commit of main at the origin; throws when it cannot be reached.
export function upstreamCommit(timeout = 10000) {
  const sha = git(['ls-remote', upstreamUrl(), 'refs/heads/main'], { timeout }).split(/\s/)[0];
  if (!sha) throw new Error('upstream has no main branch');
  return sha;
}

export function update(root) {
  const isFactory = fs.existsSync(path.join(root, 'bin', 'factory.mjs')) && fs.existsSync(path.join(root, 'skills', 'factory-run'));
  if (isFactory) throw new Error('this is the factory itself: nothing to update, use git pull');
  const dest = path.join(root, RUNTIME_DIR);
  if (fs.existsSync(dest) && !fs.existsSync(path.join(dest, MARKER))) throw new Error(`${dest} exists and is not managed by the factory`);
  const before = markerCommit(root);
  const latest = upstreamCommit();
  if (before === latest) return { status: 'current', commit: latest };

  const clone = path.join(root, CLONE_DIR);
  fs.rmSync(clone, { recursive: true, force: true });
  try {
    git(['clone', '--depth', '1', '--branch', 'main', upstreamUrl(), clone]);
    execFileSync(process.execPath, [path.join(clone, 'bin', 'factory.mjs'), 'install', root, '--json'], { stdio: ['ignore', 'pipe', 'pipe'] });
  } finally {
    fs.rmSync(clone, { recursive: true, force: true });
  }
  return { status: 'updated', from: before, commit: markerCommit(root) };
}
