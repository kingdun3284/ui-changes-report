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

## Development

Run `node --test` with Chromium installed. The [HTML renderer](lib/page.mjs) embeds the controls, styles and browser script without a build step.
