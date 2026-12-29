<p><picture><source media="(prefers-color-scheme: dark)" srcset=".github/assets/header-dark.svg"><img src=".github/assets/header-light.svg" width="100%" alt="Aitor Pérez — prz-factory · Node.js · Claude Code · Grok · Orca"></picture></p>

A software factory for coding agents: you write down an idea, and a team of agents specs it, builds it, reviews it and merges it.

[![CI](https://github.com/Tortillaa/prz-factory/actions/workflows/test.yml/badge.svg)](https://github.com/Tortillaa/prz-factory/actions/workflows/test.yml)
[![MIT License](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)
![Node ≥ 22](https://img.shields.io/badge/node-%E2%89%A5%2022-lightgrey)
![0 dependencies](https://img.shields.io/badge/dependencies-0-lightgrey)

> **A note on language:** I built prz-factory for my own use, so the project itself is in Spanish, my native language. That includes the docs and some of the text you'll see while using it.

## In 30 seconds

Coding agents already write good code. What's missing before you can leave them to it is everything around the code: knowing exactly what needs doing, having someone review it with judgement, making sure nothing reaches `main` without passing the tests, and keeping a person in charge of the decisions that matter.

prz-factory turns all of that into code. A local board (a JSON file that only the CLI can change) hands each card to agents that have one role apiece, and a merge gate decides what reaches `main`: small changes land on their own, while anything that affects the business waits for you, with an explanation and a command to approve it. It runs inside [Orca](https://www.onorca.dev/), which gives every agent its own git worktree, and works with both Claude Code and Grok.

## How it works

```mermaid
flowchart LR
  idea([Idea]) --> spec[Spec Writer]
  spec --> build[Builder]
  build --> panel{{Review panel}}
  panel -- fails --> build
  panel -- passes --> merge[Merge agent]
  merge --> gate[[Merge gate]]
  gate -- safe --> main([main])
  gate -- business --> you([Your approval])
  you --> main
```

A card moves across the board (`spec → ready → building → review → merge → done`), and a different agent works on it in each column, in its own worktree:

1. **Spec Writer.** Reads the code, trims the idea down to the smallest thing that solves the problem and writes it up as a card, with testable acceptance criteria and a risk level. If a product decision is missing, it asks you instead of making one up.
2. **Builder.** Builds the card on its own branch, tests first.
3. **Review panel.** Four reviewers go over the same commit in parallel, each through a different lens: QA, security, code and operations. A single fail sends the card back to the Builder.
4. **Merge agent.** Checks whether the change affects the business and explains it to you in plain language.
5. **Merge gate.** Lands only the exact commit the panel approved, with `verify` green and as a fast-forward. If the change is high risk, carries a business label, touches a sensitive path or is large, the gate holds it until you approve it.

No agent can skip a step. The board's code, the gate and a set of guards that watch every command see to that: see [Agent rules](#agent-rules).

## Results

Validated with real agents in this very repository. The full write-up is in [docs/VALIDACION.md](docs/VALIDACION.md) (in Spanish).

| Case | What happened |
|---|---|
| Small change (#11, tab title) | From idea to `main` in **12 minutes, hands-off**: spec, build, light panel and automatic merge |
| Sensitive change (#9 and #10, git hooks) | Full panel; the gate **held it for approval**, stating what changes, why it was asking and how to undo it |
| Stale branch (#6 and #8) | The gate **rebased it on its own** and merged without another review, because the change was identical to the approved one |
| Incomplete security fix (#8) | The security reviewer found nine ways around the guard, each proven in git, before approving it |
| Skill evals | All 8 passed with real agents (Sonnet, Grok and Haiku) on 12 November 2026 |

## Quick start

You need Node 22 or later, git, [Orca](https://www.onorca.dev/) and Claude Code. If any role is going to run on Grok, you also need its CLI (`irm https://x.ai/cli/install.ps1 | iex` on Windows). There are no dependencies to install.

**1. Once per machine**, teach your agents how to fetch the factory. This installs the global `prz-factory-init` skill:

```sh
git clone --depth 1 https://github.com/Tortillaa/prz-factory.git prz-factory-tmp
node prz-factory-tmp/bin/factory.mjs install --user
rm -rf prz-factory-tmp      # in PowerShell: Remove-Item -Recurse -Force prz-factory-tmp
```

**2. In your project**, open an agent and tell it:

> add prz-factory to this repo

The agent copies the factory into the project and walks you through the setup: it checks that the tests pass, asks which merges you want to approve yourself and writes the rules to `CLAUDE.md`.

**3. Commit** `.prz-factory/`, `.claude/`, `.gitattributes` and `factory.config.json`. Every agent works in a fresh worktree and needs them there.

**4. Start it up:** ask the agent in your IDE for a change (the `factory-intake` skill) and, in a Claude Code session inside Orca, run `/factory-run`.

## Day-to-day use

From here on, `factory` stands for `node .prz-factory/bin/factory.mjs`. To type just `factory`, run `npm link` inside `.prz-factory`.

| To | Do this |
|---|---|
| Request a change | Tell the agent in your IDE: the `factory-intake` skill writes the card, asks you whatever the code can't answer and creates it in Ready |
| Put the factory to work | `/factory-run` in a Claude Code session inside Orca |
| See what's going on | `factory status` |
| Approve a merge that's waiting for you | `factory merge <id> --sha <sha> --human` |
| Answer an agent's question | Comment on the card (`factory comment`) and move it back to its column (`factory move`) |
| Delete a card you've dropped | `factory delete <id> --yes` (it refuses if the card is claimed or another open card depends on it, and tells you which branch and worktree were left behind) |
| See what it has cost | `factory report`: workers and minutes by role, model and card |
| Stop | Tell the coordinator to "stop" |
| Clean up worktrees and branches from finished cards | `factory cleanup --apply` |
| Update the factory | `factory update`: clones the latest version and replaces `.prz-factory/` and the skills, leaving your configuration alone; `factory doctor` tells you when there's a new one |

`factory --help` lists every command, and [docs/GUIA.md](docs/GUIA.md) (in Spanish) covers day-to-day work step by step.

## Deployment

This is what `prz-factory-init` does under the hood, in case you want to install without the skill, with Grok or by hand.

### Install

Ask your agent, giving it the full path:

> Install prz-factory in this repository: clone `https://github.com/Tortillaa/prz-factory.git` with `git clone --depth 1` into the `.prz-factory-src` folder, run `node .prz-factory-src/bin/factory.mjs install .`, delete `.prz-factory-src` and then follow the factory-onboard skill you've just installed.

Or do it yourself, from the project's terminal:

```sh
git clone --depth 1 https://github.com/Tortillaa/prz-factory.git .prz-factory-src
node .prz-factory-src/bin/factory.mjs install .
rm -rf .prz-factory-src      # in PowerShell: Remove-Item -Recurse -Force .prz-factory-src
```

The clone goes inside the project so that the `delete-outside` guard allows it to be deleted. To update, run the same three lines again. This is what the install leaves behind:

| Folder or file | What it is |
|---|---|
| `.prz-factory/` | The CLI, the guards and the skills |
| `.claude/skills/` | The skills the agents read (Claude Code and Grok) |
| `.claude/hooks/` and `.claude/settings.json` | The safety guards and the session memory |
| `factory.config.json` | The project's configuration |
| `.gitattributes` | Two lines that mark `.prz-factory/` and `.claude/` as vendored, so GitHub doesn't count them in the project's languages |

### Configure

This is what the `factory-onboard` skill does, step by step:

1. In `factory.config.json`, set the `verify` commands, the sensitive paths (`merge.humanPaths`) and the model for each role (`agents`).
2. Add the rules to the project's `CLAUDE.md`: `factory agents-md`.
3. Check the setup: `factory doctor`. Everything should come out green.
4. If any role runs on Grok, run `grok --trust inspect` once in the project folder.

### Uninstall

Delete `.prz-factory/`, the folders in `.claude/skills/` that contain a `.factory-managed` file, `.claude/hooks/factory-guard.mjs`, `.claude/hooks/factory-memory.mjs`, `.claude/hooks/rsc/`, the `factory-guard` and `factory-memory` entries in `.claude/settings.json`, the `prz-factory` block in `CLAUDE.md`, the two `linguist-vendored` lines in `.gitattributes`, and `factory.config.json`.

## Agent rules

Every rule is enforced by code, not by the agent's goodwill. `factory agents-md` writes the summary to each project's `CLAUDE.md` (or `AGENTS.md`), and each skill repeats the ones for its role in its "Never" section.

| Rule | What enforces it |
|---|---|
| The board is read and changed only through the `factory` CLI, never by editing `board.json` | `src/store.mjs`: lock and atomic writes |
| A card enters Ready only if it passes `factory lint`, and leaves only once its dependencies are Done | `src/store.mjs`, `src/ticket.mjs` |
| One agent per card (and one per lens in review), each in its own worktree, never in the main checkout | `claim` in `src/store.mjs`, `startLane` in `src/lanes.mjs` |
| Each role can only move the card to its own columns; none of them can move it to Done | `LANES` in `src/lanes.mjs` |
| Only the merge gate lands code: the exact commit the whole panel approved, with `verify` green | `src/merge.mjs` |
| Anything that affects the business is approved by a person: High risk, the labels `auth`, `payments`, `pricing`, `schema` and `ops`, sensitive paths or a large diff | `src/merge.mjs`, `merge` in `factory.config.json` |
| An agent can escalate a card to human review but never downgrade it, and never uses `--human` or `--force` | skills; the gate only accepts `--human` with the `merge-approval` label, which only the gate itself can add |
| Deleting a card is up to the person: `factory delete` requires `--yes`, and the skills forbid it unless explicitly asked | `deleteCard` in `src/store.mjs`; `factory-board` skill |
| No `git merge`, commit or push on the base branch from a worker | `protected-push` guard |
| No non-fast-forward push (or deletion) on a protected branch, however the command is written | git `pre-push` hook (`hooks/factory-pre-push.mjs`, installed by `factory install`); the `protected-push` guard blocks `--no-verify` and `core.hooksPath` |
| `main` can't be force-pushed or deleted, even by getting around all of the above | GitHub branch protection (server-side) |
| No reading `.env` or key files; no writing literal keys | `secrets` and `key-literals` guards |
| Recursive deletes only inside the project | `delete-outside` guard |
| The person's session remembers what was done, half-finished files and lessons learned; workers and reviewers inherit nothing (main checkout only), and a failure never blocks the session | `hooks/factory-memory.mjs`; the memory comes from [RSC Harness](https://github.com/ericrisco/rsc-harness) (MIT, unedited copy in `hooks/rsc/`) |
| Never make up a product decision: the card goes to `blocked` with the question | `factory-spec`, `factory-build` and `factory-review` skills |
| The least code that solves the card; code that shouldn't exist gets sent back | `ponytail` and `ponytail-review` skills |
| No screen ships looking "AI-made" (purple gradients, glows, emojis, shouty copy): it follows the direction set in the card | `unslop` skill, in the Spec Writer, the Builder and the `code` lens |
| A screen change is handed over with a `Design:` line and a screenshot of the result (or `--no-screenshot` and the reason), and the `code` lens states how it looked at it when approving | `handoff` and `verdict` in `src/lanes.mjs`, `ui.paths` in `factory.config.json` |
| Commits and comments follow a single format, with evidence | `skills/factory-board/references/writing-standard.md` |
| An agent that's no longer needed is removed automatically: its terminal when it finishes its work, its workspace when the card reaches Done, without relying on the coordinator | `factory dispatch` (`src/dispatch.mjs`), `findLeftovers` in `src/cleanup.mjs` |
| Each agent is named in Orca after the role it takes on (`Builder #N`, `Reviewer qa #N`, `Agente de merge #N`…), even when it shares a workspace with another role | `roleTitle` in `src/run.mjs`, `factory dispatch` (`src/dispatch.mjs`) |
| After the tenth failed round, or the second crashed worker, the card stops and waits for a person | `sendBack` in `src/store.mjs`, `reclaim` in `src/run.mjs` |

The guards (`hooks/factory-guard.mjs`) work the same way with Claude Code and Grok.

**Threat model.** The local barriers (guards, hooks and the merge gate) protect against **mistakes**: an agent that gets something wrong through carelessness or a bad instruction. They don't try to stop an agent that sets out to bypass them, because anything that runs on the machine can be undone from the machine. That guarantee has to come from the server: in this repo, GitHub protects `main` against force-pushes and deletion. In other projects, turn on the same protection in the repository (Settings → Branches; private repos need GitHub Pro).

## Agent roles

Each role is an Orca worker in its own worktree, and loads its skill on its own based on the task it's given. You choose each role's model under `agents` in `factory.config.json`; a freshly installed project runs them all on Claude.

| Role | Works in | Finishes with | Skill | Model in this repo |
|---|---|---|---|---|
| **Coordinator**: launches the others with `factory dispatch`, reconciles the board and brings you every request. Never specs, builds, reviews or merges | — | — | `factory-run` | your session's |
| **Intake**: the agent in your IDE; turns what you ask for in the chat into cards. Never builds or reviews | chat | `factory add` to `ready` (or `backlog`) | `factory-intake` + `factory-spec` + `ponytail` | your session's |
| **Spec Writer**: for ideas you leave in `spec` without writing them up | `spec` | `handoff` to `ready` or `blocked` | `factory-spec` + `ponytail` | Claude Sonnet 5.5, with Fable 5.2 as advisor |
| **Builder** | `building` | `handoff` to `review` or `blocked` | `factory-build` + `ponytail` | Claude Sonnet 5.5, with Fable 5.2 as advisor |
| **Reviewers**, one per lens | `review` | `verdict`: pass, fail or escalate | `factory-review` + `ponytail-review` | Claude Sonnet 5.5, high effort (Grok 4.7 when it has credit) |
| **Merge agent** | `merge` | `merge`, or `handoff` to `blocked` | `factory-merge` | Claude Haiku 5.5 |
| **QA**: only for cards labelled `qa`; tests what's already on the base branch | `qa` | `merge` (closes the card) | `factory-qa` | Claude |

What each lens on the panel looks at (`skills/factory-review/references/lenses.md`). A Low-risk card with no business label only goes through `qa` and `code`:

| Lens | The question it asks |
|---|---|
| `qa` | Does it do what the card says, and is there a test that would notice if it stopped? |
| `security` | Can this change be abused? |
| `code` | Is this the right change, and is every line needed? |
| `ops` | What does this do to the business and to the product in production? |

The advisor is a Claude Code tool: the model consults it on the hard parts, and it gives advice without touching any files. Turn it on with `"advisorModel": "fable"` in `.claude/settings.json`; without it, the Spec Writer and the Builder fall back on an Opus subagent.

## Skills

`skills/` is the source. `factory install` copies them to each project's `.claude/skills/`, and agents pick them on their own from their descriptions, so you never have to invoke one by hand.

Each role loads its own (see [Agent roles](#agent-roles)): `factory-run`, `factory-spec`, `factory-build`, `factory-review`, `factory-merge` and `factory-qa`. There are also:

| Skill | Who uses it | What it's for |
|---|---|---|
| `factory-board` | Everyone | Reading and changing the board through the CLI; includes the writing standard |
| `factory-intake` | The agent in your IDE (Intake) | Turning what you ask for in the chat into cards, asking its questions there and creating them in Ready |
| `ponytail` | Spec Writer and Builder | The smallest change that solves the whole problem |
| `ponytail-review` | Reviewers | Reviewing like the person who'll get the call when it breaks |
| `unslop` | Spec Writer, Builder and the `code` lens, when the card changes a screen | Auditing the interface, setting a direction that belongs to the product and fixing it in nine passes (spacing, colour, icons, copy, type, layout, details, visuals and motion) |
| `factory-lint` | You, with an agent | Writing or going over cards by hand |
| `factory-collect` | You, with an agent | Finding problems in the code and turning them into cards |
| `factory-onboard` | You, with an agent | Setting up the factory in a project, or repairing it if `doctor` fails |
| `prz-factory-init` | You, with an agent, in any repo | Bringing the factory into a project or updating it. Lives in `user-skills/` and is installed once per machine with `factory install --user` |

## Development

```sh
npm test                                   # full suite (Node test runner)
node --test --test-name-pattern "<name>" "test/*.test.mjs"
node bin/factory.mjs install .             # after touching skills/ or hooks/: refreshes the copies in .claude/
node bin/factory.mjs eval [case]           # skill evals with a real agent (uses your account)
```

Changes reach `main` through pull requests; CI runs `npm test` on Linux and Windows with Node 22 and 24, and once a day on macOS. The `protected-push` guard blocks direct pushes to `main` from an agent session. Whatever is merged into `main` is the version every project gets when it installs or updates.

| Document | Contents |
|---|---|
| [CLAUDE.md](CLAUDE.md) | Architecture: board, lanes, merge gate, coordinator and guards |
| [ROADMAP.md](ROADMAP.md) | The phased plan and its status |
| [docs/GUIA.md](docs/GUIA.md) | User guide for anyone working with the factory (in Spanish) |
| [docs/VALIDACION.md](docs/VALIDACION.md) | Tests with real agents: timings, cost and failures (in Spanish) |

## License and credits

[MIT](LICENSE). Inspired by [super-board](https://github.com/EricTechPro/super-board) (MIT), with its own board in a local file instead of GitHub Projects and local fast-forward merges. It includes, unmodified, [ponytail](https://github.com/DietrichGebert/ponytail) (MIT) and [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)) (CC BY 4.0), each under its own license, plus the session memory from [RSC Harness](https://github.com/ericrisco/rsc-harness) (MIT) by Eric Risco.
