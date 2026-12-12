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

test("the before side opens the shot's own path, wait and setup unless before overrides some of them", () => {
    const setup = [{ click: '.new-tab' }]
    const [same, moved] = validateScenario(
        {
            title: 't',
            shots: [
                shot({ waitFor: '.list', setup }),
                shot({
                    name: 'batch',
                    path: '/batches/7',
                    waitFor: '.batch',
                    setup,
                    before: { path: '/orders/31', waitFor: '.order' },
                }),
            ],
        },
        apps,
    ).shots
    assert.deepEqual(same.before, { path: '/list', waitFor: '.list', setup })
    assert.deepEqual(moved.before, { path: '/orders/31', waitFor: '.order', setup })
    assert.equal(moved.path, '/batches/7')
    assert.equal(moved.waitFor, '.batch')
    const beforeSetup = async () => {}
    const [own] = validateScenario({ title: 't', shots: [shot({ setup, before: { setup: beforeSetup } })] }, apps).shots
    assert.equal(own.before.setup, beforeSetup)
    assert.deepEqual(own.setup, setup)
})

test('a declared new screen has no before side and keeps its reason', () => {
    const [newScreen] = validateScenario(
        { title: 't', shots: [shot({ newScreen: ' 舊版沒有這個畫面：庫存警示是新功能。 ' })] },
        apps,
    ).shots
    assert.equal(newScreen.before, undefined)
    assert.equal(newScreen.newScreen, '舊版沒有這個畫面：庫存警示是新功能。')
})

test('rejects a before that overrides nothing or is malformed, and a new screen without a reason or with before', () => {
    assert.throws(
        () =>
            validateScenario(
                {
                    title: 't',
                    shots: [
                        shot({ name: 'empty', before: {} }),
                        shot({
                            name: 'bad',
                            before: { path: 'orders', waitFor: '', setup: [{ fill: 'input' }], url: 1 },
                        }),
                        shot({ name: 'not-object', before: '/orders' }),
                        shot({ name: 'no-reason', newScreen: ' ' }),
                        shot({ name: 'both', newScreen: 'New', before: { path: '/old' } }),
                    ],
                },
                apps,
            ),
        (e) => {
            for (const part of [
                'shots[0] (empty).before: must override at least one of path, waitFor, setup',
                'shots[1] (bad).before: unknown key "url"',
                'shots[1] (bad).before: path must start with "/"',
                'shots[1] (bad).before: waitFor must be a selector string',
                'shots[1] (bad).before.setup[0]: fill needs a value',
                'shots[2] (not-object): before must be an object',
                'shots[3] (no-reason): newScreen must be the reason',
                'shots[4] (both): give either before or newScreen, not both',
            ]) {
                assert.ok(e.message.includes(part), `missing: ${part}\n${e.message}`)
            }
            return true
        },
    )
})

const figure = (extra = {}) => ({
    app: 'staff',
    path: '/orders/31',
    circles: ['.eye'],
    caption: ' 按眼睛後一直轉圈。 ',
    ...extra,
})
const explanation = (extra = {}) => ({
    today: { title: ' 現在怎樣運作 ', figures: [figure({ waitFor: '.order', setup: [{ click: '.eye' }] })] },
    changes: {
        title: '會改成怎樣',
        text: ' 眼睛只給看得到病人的職員。 ',
        figures: [figure({ viewport: 'mobile', fullPage: true, circles: ['.row', '.eye'] })],
    },
    affected: { title: '誰受影響', text: ' 只看自己病人的醫師。 ' },
    comparison: { title: '逐頁對照' },
    ...extra,
})

test('a scenario without an explanation has none', () => {
    assert.equal('explanation' in validateScenario({ title: 't', shots: [shot()] }, apps), false)
})

test("an explanation keeps the scenario's words and fills in each figure's defaults: desktop, the screen only", () => {
    const scenario = validateScenario({ title: 't', explanation: explanation(), shots: [shot()] }, apps)
    assert.deepEqual(scenario.explanation, {
        today: {
            title: '現在怎樣運作',
            text: undefined,
            figures: [
                {
                    app: 'staff',
                    path: '/orders/31',
                    waitFor: '.order',
                    setup: [{ click: '.eye' }],
                    viewport: 'desktop',
                    fullPage: false,
                    circles: ['.eye'],
                    caption: '按眼睛後一直轉圈。',
                },
            ],
        },
        changes: {
            title: '會改成怎樣',
            text: '眼睛只給看得到病人的職員。',
            figures: [
                {
                    app: 'staff',
                    path: '/orders/31',
                    waitFor: undefined,
                    setup: [],
                    viewport: 'mobile',
                    fullPage: true,
                    circles: ['.row', '.eye'],
                    caption: '按眼睛後一直轉圈。',
                },
            ],
        },
        affected: { title: '誰受影響', text: '只看自己病人的醫師。' },
        comparison: { title: '逐頁對照' },
    })
    assert.equal(scenario.shots.length, 1)
})

test('a part shown in screenshots may be text alone, and a figure may set itself up with a function', () => {
    const setup = async () => {}
    const { today, changes } = validateScenario(
        {
            title: 't',
            explanation: explanation({
                today: { title: '現在怎樣運作', text: '現在沒有庫存警示。' },
                changes: { title: '會改成怎樣', figures: [figure({ setup })] },
            }),
            shots: [shot()],
        },
        apps,
    ).explanation
    assert.deepEqual(today, { title: '現在怎樣運作', text: '現在沒有庫存警示。', figures: [] })
    assert.equal(changes.figures[0].setup, setup)
})

test('rejects an explanation with parts missing, malformed or unknown, and figures without circles or a caption', () => {
    assert.throws(
        () =>
            validateScenario(
                {
                    title: 't',
                    explanation: {
                        today: {
                            title: '',
                            figures: [
                                figure({
                                    app: 'nope',
                                    path: 'orders',
                                    setup: [{ fill: 'input' }],
                                    viewport: 'phone',
                                    fullPage: 'yes',
                                    circles: [],
                                    caption: ' ',
                                    note: 'x',
                                }),
                            ],
                        },
                        changes: { title: '會改成怎樣', figures: [figure({ circles: ['.eye', ''] })], text: 1 },
                        affected: { title: '誰受影響' },
                        extra: true,
                    },
                    shots: [shot()],
                },
                apps,
            ),
        (e) => {
            for (const part of [
                'explanation: unknown key "extra"',
                'explanation.today: title must be a non-empty string',
                'explanation.today.figures[0]: unknown key "note"',
                'explanation.today.figures[0]: app must be one of staff, patient, not "nope"',
                'explanation.today.figures[0]: path must start with "/"',
                'explanation.today.figures[0].setup[0]: fill needs a value',
                'explanation.today.figures[0]: viewport must be one of mobile, tablet, desktop',
                'explanation.today.figures[0]: fullPage must be boolean',
                'explanation.today.figures[0]: circles must be a non-empty array of selector strings',
                "explanation.today.figures[0]: caption must be one or two sentences in the owner's language",
                'explanation.changes: text must be a non-empty string',
                'explanation.changes.figures[0]: circles must be a non-empty array of selector strings',
                'explanation.affected: text must be a non-empty string',
                'explanation.comparison: must be an object with title',
            ]) {
                assert.ok(e.message.includes(part), `missing: ${part}\n${e.message}`)
            }
            return true
        },
    )
    assert.throws(
        () =>
            validateScenario(
                {
                    title: 't',
                    explanation: explanation({ changes: { title: '會改成怎樣', figures: [] } }),
                    shots: [shot()],
                },
                apps,
            ),
        /explanation\.changes: needs text, figures or both/,
    )
    assert.throws(
        () => validateScenario({ title: 't', explanation: '現在怎樣運作', shots: [shot()] }, apps),
        /explanation: must be an object with today, changes, affected, comparison/,
    )
})
