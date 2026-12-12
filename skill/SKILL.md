---
name: ui-changes-report
description: Produce a before/after comparison page of a UI change, with origin/main as before and the current branch as after, at mobile, tablet and desktop widths, with the changed areas boxed and numbered, optionally opened by a plain-language explanation of the change's impact in circled screenshots. Use it when the project's workflow requires a before/after report for a UI change; such a project has ui-changes-report.config.mjs at its root.
---

# ui-changes-report

The report shows what a change does to what users see: **before** is `origin/main`, what users run now, and
**after** is the checkout, what will merge. Each shot is captured at 375, 768 and 1440 CSS pixels wide, before and
after side by side, with the areas you name boxed and numbered and a one-line note for each. When the project's
workflow asks for it, the report opens with an [explanation](#the-explanation) of the change's impact, written for the
owner: how it works today, what changes and who is affected, in screenshots with the parts discussed circled. Only the
latest state against `origin/main` matters; every round replaces the previous report. The project's workflow says when
a report is required and who does which step below; follow it.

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
- Optional per shot: `waitFor` (a selector that must be visible), `setup`, `before` and `newScreen` (see
  [The before side](#the-before-side)), `fullPage` (default `true`), and `viewports` (a subset of `mobile`, `tablet`,
  `desktop`).
- `setup` is a list of steps: `click`, `fill` with `value`, `press`, `hover`, `waitFor`, `scrollTo`. In a `.mjs`
  scenario, whose default export is the scenario, a `setup` may instead be a function
  `async ({ page, side, viewport }) => {}`, with `side` `'before'` or `'after'`, and `viewport` `'mobile'`,
  `'tablet'` or `'desktop'`.
- `highlights` box what changed. Selectors are Playwright selectors, so CSS and forms such as `:has-text("…")` work;
  each match that is not hidden, transparent or without size is boxed. An element inside an inner scroll or clipping
  container is boxed at its full size, even where the container cuts it off or scrolls it out of view, so check in the
  images that each box marks what you meant. Prefer stable hooks such as `data-testid`. A selector that matches
  nothing visible on the after page fails the capture: fix the scenario. Before is boxed, dashed, wherever the same
  selector matches, so the owner sees where the thing was. Write the notes in the language the owner reads.
- A page that errors, a `waitFor` that never shows or a `setup` step that fails fails the capture, on the before side
  as on the after side.
- Cover each place the change shows up, including states only a setup step reaches, and nothing else.

### The before side

Before shows what users do today for the same task: the base branch's equivalent screen, with the same data. By
default it opens the shot's own `path`, `waitFor` and `setup`. When the change moves the task to another screen, give
the shot a `before` that opens the screen where users do it now. Each of its `path`, `waitFor` and `setup` replaces the
shot's own on the before side only; the after side is unchanged:

```json
{
    "app": "web",
    "name": "order-batch",
    "path": "/order-batches/7",
    "waitFor": "[data-testid=\"order-batch\"]",
    "before": { "path": "/orders/31", "waitFor": "[data-testid=\"order\"]" },
    "highlights": [{ "selector": "[data-testid=\"order-batch\"]", "note": "One page for all of the batch's orders" }]
}
```

- A new combined record page: before opens the old page of one of the records it combines, with the same data.
- A new dialog for a setting: before opens the old settings page where the same thing was edited.
- A new filter option: before uses the old filter that selected the same rows.

A before step that fails is a scenario bug to fix, never an expected difference. It means the scenario opened something
only the branch has, such as a record id, a route, a filter option, a button or a dialog; point `before` at the base
branch's equivalent instead. A sign-in or network error there is a setup problem to fix.

Only when the base branch has no screen for the task at all, declare `newScreen` with the reason, written in the
language the owner reads, instead of `before`. The shot then has no before side, and the report shows the reason in its
place. This is the rare exception: a screen that replaces, combines or moves an old one has an equivalent, and needs
`before`.

```json
"newScreen": "Stock alerts are new; nothing in the old version warned about low stock."
```

### The explanation

When the project's workflow asks for it, give the scenario an `explanation`. The report shows it first, and the
side-by-side comparison of the shots follows it. It tells the owner, who decides from it, what the change means for
the people who use the screens: how it works today, what changes and who is affected, each shown on the real screens.
Write it before the shots: decide what the owner must understand, show it here, then box every changed area in the
shots.

```json
"explanation": {
    "today": {
        "title": "How it works today",
        "figures": [
            {
                "app": "web",
                "path": "/orders/31",
                "waitFor": "[data-testid=\"order\"]",
                "setup": [{ "click": "[data-testid=\"patient\"] [aria-label=\"View\"]" }],
                "circles": ["dialog [role=\"progressbar\"]"],
                "caption": "Tapping the eye on the patient row opens a window that keeps loading and never shows the patient."
            }
        ]
    },
    "changes": {
        "title": "What changes",
        "figures": [
            {
                "app": "web",
                "path": "/orders/31",
                "waitFor": "[data-testid=\"order\"]",
                "circles": ["[data-testid=\"patient\"]"],
                "caption": "Staff who cannot open the patient no longer see the eye on the patient row."
            }
        ]
    },
    "affected": {
        "title": "Who is affected",
        "text": "Doctors who see only their own patients, when they open an order of another doctor's patient. Other staff see no change."
    },
    "comparison": { "title": "Every screen, before and after" }
}
```

- `today` is captured on the base branch, `origin/main`, and shows what users see and do now. `changes` is captured on
  the checkout and shows the same screens as they will be. `affected` is a short paragraph: who notices the change,
  when, and who does not. `comparison` is the heading of the side-by-side comparison that follows.
- Write every title, text and caption in the language the owner reads, in the words the owner uses for the screens
  and roles, not code or field names. The tool adds no words of its own to the explanation.
- A figure is one screenshot. `app`, `path`, `waitFor` and `setup` work as in a shot; use `setup` to reach the state
  you discuss, such as the dialog a click opens or the message a wrong entry shows. A figure under `today` opens only
  what the base branch has, like a shot's before side. `viewport` is `mobile`, `tablet` or `desktop`, the default. A
  figure shows one screen, scrolled to bring the first circled part into view when it is off screen, or the whole page
  when `fullPage` is `true`.
- `circles` are selectors of the parts the caption talks about, each drawn as a red ring: an ellipse around a compact
  part, an outline with round ends around a long thin one such as a list row. Each must match something visible in the
  image, and its ring must stay mostly inside the image, or the capture fails. A part that fills most of the image,
  such as a list taller than the screen, leaves its ring outside: circle a smaller part of it, or capture the whole
  page with `fullPage`. Circle only what the caption discusses.
- The caption, under the image, is one or two sentences: what the reader sees there and what it means for them.
- `today` and `changes` may have a `text`, a short paragraph before their figures, and may be text alone when there is
  nothing to show, such as `today` for a feature with no equivalent at all.

## 2. Capture

Merge `origin/main` into the branch first: a branch behind `origin/main` shows the changes of the commits it lacks as
reverted. The capture warns, and the report says so at the top, when the branch is behind. Then run, from inside the
checkout and with the project's apps running as its config expects:

```sh
node ~/.ui-changes-report/cli.mjs capture .ui-changes-report/<task>.json
```

It fetches `origin/main`, prepares a worktree of it with its own dependency install (reused while `origin/main` and
its lockfile stay the same), starts the before apps from it, captures every shot and figure, and writes `index.html`,
`report.json` and `images/` to `.ui-changes-report/<task>/`. It fails, leaving the previous report in place, when a
page or step fails on either side, a highlight matches nothing on the after page, or a circle matches nothing in its
figure or fills so much of it that its ring falls outside. It refuses an output folder that holds anything but an
earlier report. `clean` and a capture never run at once on one checkout: each fails at once while the other holds the
checkout's lock.

Then look at the images yourself: Read the after and before PNGs and check they show the intended state, not a
loading, sign-in, not-found or error screen, that before shows the same task and data as after, and that the boxes sit
on the right elements. Check the explanation's figures the same way: each shows the state its caption describes, and
each circle is on the part the caption names.

## 3. Serve

```sh
node ~/.ui-changes-report/cli.mjs serve .ui-changes-report/<task>
```

It serves the report on `127.0.0.1`, prints the URL and keeps running; run it in the background once per task. The
port follows from the folder, so the URL stays the same and later captures show up on reload. Give the owner this URL
together with the app's URL.

## 4. Wrap up

When the change has merged, stop the background `serve`, and before the checkout is removed run
`node ~/.ui-changes-report/cli.mjs clean` in it, which removes its cached baseline worktree and its dependency install.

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
            // Optional: runs once per fresh browser context on the app's root, before its first shot or figure.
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
