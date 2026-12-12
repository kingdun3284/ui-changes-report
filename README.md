# ui-changes-report

Before/after screenshot reports of a branch's UI changes, for owners who review changes by looking at them and the
AI agents that make those changes.

For each page an agent names in a scenario, the tool captures `origin/main` (before) and the current checkout (after)
at 375, 768 and 1440 CSS pixels wide, and writes a static report: the pairs side by side, the changed areas boxed and
numbered with a note each, screenshots as separate image files. The report is served locally. Before runs from a
cached worktree of `origin/main` with its own dependency install, so it renders the base branch's code, workspace
packages included.

A scenario can open the report with an explanation of the change's impact, in the owner's words: how it works today
and what changes, each in screenshots with the parts discussed circled and a caption, and who is affected. The
side-by-side comparison follows it.

Before shows what users do today for the same task, so a scenario can open the base branch's equivalent screen, such
as the old page of a record a new page combines, on the before side. Every step must succeed on both sides; a failed
before step fails the capture. A screen the base branch has no equivalent of is declared with a reason, which the
report shows in place of the before screenshot.

## Install

Node 22 or later. Clone the repository and link its skill into each agent that should use it:

```sh
git clone https://github.com/kingdun3284/ui-changes-report ~/.ui-changes-report
npm ci --prefix ~/.ui-changes-report
mkdir -p ~/.claude/skills ~/.codex/skills
ln -s ~/.ui-changes-report/skill ~/.claude/skills/ui-changes-report
ln -s ~/.ui-changes-report/skill ~/.codex/skills/ui-changes-report
```

The tool uses Playwright's Chromium; if Playwright has not downloaded it on the machine yet, run
`npx playwright install chromium` in `~/.ui-changes-report`.

## Adopt it in a project

Add `ui-changes-report.config.mjs` at the project's root, describing how to reach each app's after side and how to
start its before side from the baseline worktree, and git-ignore the output folder, `.ui-changes-report/` by default.
Then state in the project's workflow when agents produce a report.

[SKILL.md](skill/SKILL.md) is what agents read: how to write a scenario, capture and serve, and the config
contract.

## Development

Plain Node ESM with no build step. Run the tests with `node --test`.
