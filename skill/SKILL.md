---
name: ui-changes-report
description: Produce a before/after comparison page of a UI change, with origin/main as before and the current branch as after, at mobile, tablet and desktop widths, with the changed areas boxed and numbered. Use it when the project's workflow requires a before/after report for a UI change; such a project has ui-changes-report.config.mjs at its root.
---

# ui-changes-report

The report shows what a change does to what users see: **before** is `origin/main`, what users run now, and
**after** is the checkout, what will merge. Each shot is captured at 375, 768 and 1440 CSS pixels wide, before and
after side by side, with the areas you name boxed and numbered and a one-line note for each. Only the latest state
against `origin/main` matters; every round replaces the previous report. The project's workflow says when a report is
required and who does which step below; follow it.

## Install

The tool lives at `~/.ui-changes-report`. If it is missing:

```sh
git clone https://github.com/kingdun3284/ui-changes-report ~/.ui-changes-report
npm ci --prefix ~/.ui-changes-report
```

Capture needs Playwright's Chromium. If it fails because the browser is missing, run
`npx playwright install chromium` in `~/.ui-changes-report`.

## When the project has not adopted it

A project adopts the tool by adding `ui-changes-report.config.mjs` at its root and ignoring the output folder. If the
project has no config, propose adopting it to the owner instead of adding one unasked.

## 1. Write the scenario

Write a scenario per task in the project's output folder, `.ui-changes-report/` by default, which the project
git-ignores, for example `.ui-changes-report/<task>.json`.
[`lib/scenario.mjs`](https://github.com/kingdun3284/ui-changes-report/blob/main/lib/scenario.mjs) defines and
validates the format, and rejects keys it does not know:

```json
{
    "title": "Settings save button",
    "shots": [
        {
            "app": "web",
            "name": "settings",
            "path": "/settings",
            "waitFor": "[data-testid=\"settings-form\"]",
            "setup": [{ "click": "[data-testid=\"advanced-tab\"]" }],
            "highlights": [{ "selector": "[data-testid=\"save\"]", "note": "Save button moved to the top" }]
        }
    ]
}
```

- `title` names the page; keep it to a few words, because the page title is the part before any dash or colon.
- `app` is one of the config's apps; `path` is the route on that app.
- Optional per shot: `waitFor` (a selector that must be visible), `setup`, `fullPage` (default `true`), and
  `viewports` (a subset of `mobile`, `tablet`, `desktop`).
- `setup` is a list of steps run on both sides: `click`, `fill` with `value`, `press`, `hover`, `waitFor`,
  `scrollTo`. In a `.mjs` scenario, whose default export is the scenario, a shot's `setup` may instead be a function
  `async ({ page, side, viewport }) => {}`; it runs on both sides, with `side` `'before'` or `'after'`, and
  `viewport` `'mobile'`, `'tablet'` or `'desktop'`.
- `highlights` box what changed. Selectors are Playwright selectors, so CSS and forms such as `:has-text("…")` work;
  each match that is not hidden, transparent or without size is boxed. An element inside an inner scroll or clipping
  container is boxed at its full size, even where the container cuts it off or scrolls it out of view, so check in the
  images that each box marks what you meant. Prefer stable hooks such as `data-testid`. A selector that matches
  nothing visible on the after page fails the capture: fix the scenario. Before is boxed, dashed, wherever the same
  selector matches, so the owner sees where the thing was. Write the notes in the language the owner reads.
- A `waitFor` or `setup` step that fails on the after side fails the capture. On the before side it is expected when
  the change adds what the step needs, such as a new page, button or dialog: the before page is captured as it loaded
  and the report shows "Wait or setup step failed on the base branch" with the error. Read the error: a sign-in or
  network failure there is a problem to fix, not an expected difference.
- Cover each place the change shows up, including states only a setup step reaches, and nothing else.

## 2. Capture

Merge `origin/main` into the branch first: a branch behind `origin/main` shows the changes of the commits it lacks as
reverted. The capture warns, and the report says so at the top, when the branch is behind. Then run, from inside the
checkout and with the project's apps running as its config expects:

```sh
node ~/.ui-changes-report/cli.mjs capture .ui-changes-report/<task>.json
```

It fetches `origin/main`, prepares a worktree of it with its own dependency install (reused while `origin/main` and
its lockfile stay the same), starts the before apps from it, captures every shot, and writes `index.html`,
`report.json` and `images/` to `.ui-changes-report/<task>/`. It fails, leaving the previous report in place, when an
after page errors or a highlight matches nothing. It refuses an output folder that holds anything but an earlier
report. `clean` and a capture never run at once on one checkout: each fails at once while the other
holds the checkout's lock.

Then look at the images yourself: Read the after and before PNGs and check they show the intended state, not a
loading, sign-in or error screen, and that the boxes sit on the right elements.

## 3. Serve

```sh
node ~/.ui-changes-report/cli.mjs serve .ui-changes-report/<task>
```

It serves the report on `127.0.0.1`, prints the URL and keeps running; run it in the background once per task. The
port follows from the folder, so the URL stays the same and later captures show up on reload.

## 4. Publish as an Artifact

Only in a Claude session with an Artifact publishing tool, and only in the role the project's workflow gives that
step: where an orchestrator publishes, an implementer never does. Publish `.ui-changes-report/<task>/index.html` as
the page, with every file in `images/` in the publish's `files` map under the same relative path (`images/<file>`).
The page already meets the Artifact page contract.

One task has one Artifact. Every later round republishes it: in the same conversation, by publishing the same file
path again; from another conversation, by reading the existing Artifact by its URL first and publishing with that
`url`, never by creating a new one. Pass `null` in `files` for images a round no longer produces. Give the owner the
Artifact link and the local report URL together with the app URL.

## 5. Wrap up

When the change has merged, propose deleting the task's Artifact and delete it only once the owner confirms. Stop the
background `serve`, and before the checkout is removed run `node ~/.ui-changes-report/cli.mjs clean` in it, which
removes its cached baseline worktree and its dependency install.

## Commands

`capture <scenario> [--out <dir>] [--no-fetch]`, `serve <dir> [--port <port>]`, and `clean`.
[`cli.mjs`](https://github.com/kingdun3284/ui-changes-report/blob/main/cli.mjs) has the details.

## Config contract

`ui-changes-report.config.mjs` at the project root default-exports the project's apps;
[`lib/config.mjs`](https://github.com/kingdun3284/ui-changes-report/blob/main/lib/config.mjs) validates it and holds
the defaults. A short example:

```js
export default {
    baseRef: 'origin/main', // default
    outputDir: '.ui-changes-report', // default
    install: ['npm', 'ci'], // run in a new baseline worktree
    installKeyPaths: ['package-lock.json'], // the baseline keeps its install while these are unchanged
    contextOptions: { locale: 'en-GB' }, // Playwright browser context options for every capture
    apps: {
        web: {
            afterUrl: () => 'http://127.0.0.1:5173',
            startBefore: async ({ baseline, freePort, startServer }) => {
                const port = await freePort()
                return startServer({
                    command: 'npm',
                    args: ['run', 'dev', '--', '--port', `${port}`, '--strictPort'],
                    cwd: await baseline(),
                    env: { ...process.env, VITE_API_URL: 'http://127.0.0.1:3000' },
                    url: `http://127.0.0.1:${port}/`,
                })
            },
            // Optional: when the API admits only the after app's origin.
            corsBridge: () => ({ apiOrigins: ['http://127.0.0.1:3000'], allowedOrigin: 'http://127.0.0.1:5173' }),
            // Optional: runs once per fresh browser context on the app's root, before its first shot.
            prepare: async ({ page }) => {},
        },
    },
}
```

- `baseline()` returns the path of the `origin/main` worktree, created on first use.
  [`lib/baseline.mjs`](https://github.com/kingdun3284/ui-changes-report/blob/main/lib/baseline.mjs) explains why it
  has its own install: the workspace links in its `node_modules` must point at the base branch's packages, not the
  checkout's.
- `startServer()` starts a process in its own process group, waits until `url` answers, and is stopped when the
  capture ends; a later capture or `clean` stops groups a killed capture left behind. Pass secrets only through its
  `env`.
- `corsBridge()` makes
  [`lib/cors-bridge.mjs`](https://github.com/kingdun3284/ui-changes-report/blob/main/lib/cors-bridge.mjs) forward the
  before app's API requests from Node with `allowedOrigin`, answering the page as if the API allowed its own origin.
- Both sides talk to whatever backend the config points them at; when that is the branch's API, a change to the API
  or its data can change what before shows.
