# UI changes report

Review a proposed design and the finished product in separate, local screenshot reports.
The [skill](skill/SKILL.md) guides the agent. The [orders example](examples/orders.mjs) is exercised by the browser tests.

## Install

Use Node 22 or later. Clone this repository into `~/.ui-changes-report`, then run the following commands.

```sh
npm ci
npx playwright install chromium
mkdir -p ~/.codex/skills
ln -s ~/.ui-changes-report/skill ~/.codex/skills/ui-changes-report
```

Adapt the [config example](examples/ui-changes-report.config.mjs) at the product repository root.
Ignore the [configured output directory](lib/config.mjs) in Git. See [CLI usage](cli.mjs) and
[scenario validation](lib/scenario.mjs).

## Choose viewports

By default, both report types capture Mobile (375 × 812), Tablet (768 × 1024) and Desktop (1440 × 900).
Set `viewports: ['tablet', 'desktop']` in the project config to change the default.
A screen can replace that list with its own, even for devices outside the project default.

```js
// Inside report.screens
{ id: 'orders', title: 'Orders', states: orderStates },
{ id: 'billing', title: 'Billing', viewports: ['desktop'], states: billingStates },
```

Use a non-empty array of unique IDs from `mobile`, `tablet` and `desktop`. The list applies to all states and
both sides of a screen. The picker follows the current screen in list order. Each screen shows the first
listed device until the reader chooses a device. Screens without that device keep showing their first choice.

## Development

Run `node --test` with Chromium installed. The [HTML renderer](lib/page.mjs) embeds the controls, styles and browser script without a build step.
