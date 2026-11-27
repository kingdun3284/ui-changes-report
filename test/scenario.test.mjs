import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateScenario } from '../lib/scenario.mjs'

const apps = ['staff', 'patient']
const shot = (extra = {}) => ({
    app: 'staff',
    name: 'list',
    path: '/list',
    highlights: [{ selector: '.a', note: 'A' }],
    ...extra,
})

test('fills in defaults: all viewports, full page, numbered highlights', () => {
    const scenario = validateScenario({ title: ' Button spacing ', shots: [shot()] }, apps)
    assert.equal(scenario.title, 'Button spacing')
    assert.deepEqual(scenario.shots[0].viewports, ['mobile', 'tablet', 'desktop'])
    assert.equal(scenario.shots[0].fullPage, true)
    assert.deepEqual(scenario.shots[0].highlights, [{ n: 1, selector: '.a', note: 'A' }])
})

test('keeps the viewport order fixed whatever order the scenario lists them in', () => {
    const scenario = validateScenario({ title: 't', shots: [shot({ viewports: ['desktop', 'mobile'] })] }, apps)
    assert.deepEqual(scenario.shots[0].viewports, ['mobile', 'desktop'])
})

test('reports every problem at once', () => {
    assert.throws(
        () =>
            validateScenario(
                {
                    title: '',
                    shots: [
                        shot({ app: 'nope', path: 'list' }),
                        shot({ highlights: [{ selector: '.b' }] }),
                        shot({ name: 'Bad Name', setup: [{ click: '.x', fill: '.y' }], extra: 1 }),
                    ],
                },
                apps,
            ),
        (e) => {
            for (const part of [
                'title',
                'app must be one of',
                'path must start',
                'name "list" is used twice',
                'needs a one-line note',
                'name must be lowercase',
                'exactly one of',
                'unknown key "extra"',
            ]) {
                assert.match(e.message, new RegExp(part.replace(/[()]/g, '\\$&')))
            }
            return true
        },
    )
})

test('accepts setup steps and a setup function', () => {
    const steps = [{ click: '.open' }, { fill: 'input', value: 'x' }, { press: 'Escape' }, { waitFor: '.dialog' }]
    assert.deepEqual(validateScenario({ title: 't', shots: [shot({ setup: steps })] }, apps).shots[0].setup, steps)
    const setup = async () => {}
    assert.equal(validateScenario({ title: 't', shots: [shot({ setup })] }, apps).shots[0].setup, setup)
    assert.throws(
        () => validateScenario({ title: 't', shots: [shot({ setup: [{ fill: 'input' }] })] }, apps),
        /fill needs a value/,
    )
})

test('rejects keys it does not know, at the top level and in a shot', () => {
    assert.throws(
        () => validateScenario({ title: 't', setup: async () => {}, shots: [shot({ wait: '.x' })] }, apps),
        (e) => /scenario: unknown key "setup"/.test(e.message) && /unknown key "wait"/.test(e.message),
    )
})
