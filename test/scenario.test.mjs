import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadScenario, validateScenario } from '../lib/scenario.mjs'
import example from '../examples/orders.mjs'

test('only the new JS form is accepted', async () => {
    await assert.rejects(loadScenario('old.json', ['web']), /\.mjs/)
    assert.throws(() => validateScenario({ title: 'old', shots: [] }, ['web']), /unknown key/)
})
test('screen, state, change and flow references must be unambiguous', () => {
    const check = (fn, pattern) => {
        const report = structuredClone(example.report)
        const screen = report.screens[0]
        fn(screen, screen.states[0])
        assert.throws(() => validateScenario({ report, capture: example.capture }, ['web']), pattern)
    }
    check((s) => s.states.push(s.states[0]), /unique/)
    check((s, t) => t.changes.push(t.changes[0]), /unique/)
    check((s) => (s.id = 'unknown'), /run function/)
    check((s, t) => (t.setup = []), /unknown key/)
    check((s, t) => (t.before = true), /before: false/)
    check((s, t) => (t.changes = []), /non-empty/)
    assert.throws(() => validateScenario(example, ['other']), /app/)
})
