---
name: ui-changes-report
description: Prepare a high-fidelity design proposal before UI implementation or an implementation report with final product screenshots. Use for UI review in projects with ui-changes-report.config.mjs.
---

# UI review

Follow the project's workflow for timing and ownership. If the project has no config, propose adoption before adding one.
Use the installed tool at [~/.ui-changes-report](../README.md).

## Plan the review

- For a **design proposal**, render one high-fidelity prototype in the real product before formal implementation. Use the product's layout, components and realistic data. Give alternatives only on explicit request, one scenario per alternative. Explain the design reason and any meaningful trade-off once.
- For an **implementation report**, inspect the final diff and running product. Include every visible change, even small spacing, text and colour adjustments. Reuse the approved scenario, add any missing states, and recapture the final checkout. Mention deviations and their reasons in the relevant state. Discuss material design changes before implementing them.
- Write for the owner in their language. Group by screen and interaction state. Share one image set across changes visible together. Include all affected states, including those reached by keyboard, hover or multiple steps. Avoid repeating what the images show.
- Cover the supported devices. Use the project's default viewports unless a screen needs its own [viewport list](../README.md#choose-viewports), such as `viewports: ['desktop']` for a desktop-only screen.
- Compare the same task and data against the base version, even if navigation differs. Use an after-only state only when no equivalent exists. A failed step, missing record or login error needs fixing. Both versions may share a backend.

## Produce the report

Adapt the [working example](../examples/orders.mjs) in the project's ignored output folder. Keep report content separate from Playwright actions. Use stable targets, await each capture, and wait for the intended state before capturing. See [scenario validation](../lib/scenario.mjs) and [capture callbacks](../lib/capture.mjs).

Start the configured app. Check the branch is current with its base. From the project checkout, follow [CLI usage](../cli.mjs) with the appropriate type. Use the same scenario path for both phases. Keep the proposal available for comparison.

Check every screenshot and annotation. Verify the right data, responsive layout and full interaction state, with no loading, sign-in or error screens. Compare the report against the requested changes for omissions. The tool checks declared coverage only.

Serve the relevant report folder locally and give the owner its URL first, with the optional product trial link separately. Reuse the server when refreshing that phase. After merge, stop serving and clean the baseline before removing the checkout.
