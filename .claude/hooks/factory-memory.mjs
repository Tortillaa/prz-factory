// Session memory (RSC Harness, hooks/rsc/) for the person's own session: runs only in the main checkout,
// never in a worker's worktree, and never blocks: any failure prints {} and exits 0.
// Self-contained like factory-guard.mjs: it is copied as is to .claude/hooks/ next to rsc/.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKLOG = 'Antes de cerrar o compactar: escribe docs/worklog/<AAAA-MM-DD>-<slug>.md con qué hiciste, por qué, archivos tocados, resultado y siguiente paso.';

const git = (cwd, arg) => resolve(execFileSync('git', ['rev-parse', '--path-format=absolute', arg], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());

export async function memory(event, native, here = native.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd()) {
  try {
    if (git(here, '--git-dir') !== git(here, '--git-common-dir')) return {}; // a worktree: a worker or reviewer
    // the project root, not the folder the session happens to be in: one store and one worklog per project
    const cwd = git(here, '--show-toplevel');
    const { handleLifecycle } = await import('./rsc/session-memory-adapter.mjs');
    const output = { ...handleLifecycle({ target: 'claude', event, native, cwd }).output };
    if ((event === 'compact' || event === 'end') && existsSync(join(cwd, 'docs', 'worklog'))) {
      output.systemMessage = [output.systemMessage, WORKLOG].filter(Boolean).join('\n');
    }
    return output;
  } catch {
    return {};
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let native = {};
  try { native = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { /* broken input: still exit 0 */ }
  process.stdout.write(`${JSON.stringify(await memory(process.argv[2], native))}\n`);
}
