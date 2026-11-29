import { readFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { VIEWPORT_IDS } from './viewports.mjs'

const STEP_KINDS = ['click', 'fill', 'press', 'hover', 'waitFor', 'scrollTo']
const SHOT_KEYS = [
    'app',
    'name',
    'path',
    'setup',
    'waitFor',
    'before',
    'newScreen',
    'fullPage',
    'highlights',
    'viewports',
]
const BEFORE_KEYS = ['path', 'waitFor', 'setup']

/** Reads a scenario from a .json file, or from the default export of a .mjs file. */
export async function loadScenario(file, appNames) {
    const path = resolve(file)
    const extension = extname(path)
    let raw
    if (extension === '.json') raw = JSON.parse(await readFile(path, 'utf8'))
    else if (extension === '.mjs') raw = (await import(`${pathToFileURL(path).href}?t=${Date.now()}`)).default
    else throw new Error(`A scenario is a .json or .mjs file, not "${file}".`)
    return validateScenario(raw, appNames)
}

/**
 * Checks a scenario against the apps the project config declares and fills in defaults. Throws one error that lists
 * every problem, so an agent can fix the scenario in one pass.
 */
export function validateScenario(raw, appNames) {
    const problems = []
    const fail = (where, message) => problems.push(`${where}: ${message}`)
    if (!isObject(raw)) throw new Error('The scenario must be an object with "title" and "shots".')
    for (const key of Object.keys(raw)) if (!['title', 'shots'].includes(key)) fail('scenario', `unknown key "${key}"`)
    if (typeof raw.title !== 'string' || !raw.title.trim()) fail('title', 'must be a non-empty string')
    if (!Array.isArray(raw.shots) || raw.shots.length === 0) fail('shots', 'must be a non-empty array')

    const names = new Set()
    const shots = (Array.isArray(raw.shots) ? raw.shots : []).map((shot, index) => {
        const where = `shots[${index}]${isObject(shot) && typeof shot.name === 'string' ? ` (${shot.name})` : ''}`
        if (!isObject(shot)) {
            fail(where, 'must be an object')
            return undefined
        }
        for (const key of Object.keys(shot)) if (!SHOT_KEYS.includes(key)) fail(where, `unknown key "${key}"`)
        if (!appNames.includes(shot.app)) fail(where, `app must be one of ${appNames.join(', ')}, not "${shot.app}"`)
        if (typeof shot.name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(shot.name)) {
            fail(where, 'name must be lowercase letters, digits and dashes')
        } else if (names.has(shot.name)) fail(where, `name "${shot.name}" is used twice`)
        else names.add(shot.name)
        if (typeof shot.path !== 'string' || !shot.path.startsWith('/')) fail(where, 'path must start with "/"')
        if (shot.waitFor !== undefined && !isSelector(shot.waitFor)) fail(where, 'waitFor must be a selector string')
        if (shot.fullPage !== undefined && typeof shot.fullPage !== 'boolean') fail(where, 'fullPage must be boolean')
        const viewports = shot.viewports ?? VIEWPORT_IDS
        if (!Array.isArray(viewports) || viewports.length === 0 || viewports.some((v) => !VIEWPORT_IDS.includes(v))) {
            fail(where, `viewports must be a non-empty subset of ${VIEWPORT_IDS.join(', ')}`)
        }
        validateSetup(shot.setup, where, fail)
        const before = validateBefore(shot, where, fail)
        const highlights = shot.highlights ?? []
        if (!Array.isArray(highlights)) fail(where, 'highlights must be an array')
        else {
            highlights.forEach((highlight, n) => {
                if (!isObject(highlight) || !isSelector(highlight.selector)) {
                    fail(`${where}.highlights[${n}]`, 'needs a selector string')
                }
                if (!isObject(highlight) || typeof highlight.note !== 'string' || !highlight.note.trim()) {
                    fail(`${where}.highlights[${n}]`, 'needs a one-line note')
                }
            })
        }
        return {
            app: shot.app,
            name: shot.name,
            path: shot.path,
            setup: shot.setup ?? [],
            waitFor: shot.waitFor,
            before,
            newScreen: typeof shot.newScreen === 'string' ? shot.newScreen.trim() : undefined,
            fullPage: shot.fullPage ?? true,
            viewports: VIEWPORT_IDS.filter((id) => Array.isArray(viewports) && viewports.includes(id)),
            highlights: Array.isArray(highlights)
                ? highlights.map((h, n) => ({ n: n + 1, selector: h?.selector, note: h?.note?.trim() }))
                : [],
        }
    })

    if (problems.length) throw new Error(`The scenario is invalid:\n- ${problems.join('\n- ')}`)
    return { title: raw.title.trim(), shots }
}

/**
 * What the before side opens: the base branch's screen for the same task and data. It is the shot's own path, wait and
 * setup unless `before` overrides some of them, for when the base branch reaches the same data another way. A shot
 * declares `newScreen`, with the reason the report shows, only when the base branch has no equivalent; it then has no
 * before side.
 */
function validateBefore(shot, where, fail) {
    if (shot.newScreen !== undefined) {
        if (typeof shot.newScreen !== 'string' || !shot.newScreen.trim()) {
            fail(where, "newScreen must be the reason, in the owner's language, that the base branch has no equivalent")
        }
        if (shot.before !== undefined) fail(where, 'give either before or newScreen, not both')
        return undefined
    }
    if (shot.before === undefined) return { path: shot.path, waitFor: shot.waitFor, setup: shot.setup ?? [] }
    const before = shot.before
    if (!isObject(before)) {
        fail(where, `before must be an object with any of ${BEFORE_KEYS.join(', ')}`)
        return undefined
    }
    const keys = Object.keys(before)
    for (const key of keys) if (!BEFORE_KEYS.includes(key)) fail(`${where}.before`, `unknown key "${key}"`)
    if (!keys.some((key) => BEFORE_KEYS.includes(key))) {
        fail(`${where}.before`, `must override at least one of ${BEFORE_KEYS.join(', ')}`)
    }
    if (before.path !== undefined && (typeof before.path !== 'string' || !before.path.startsWith('/'))) {
        fail(`${where}.before`, 'path must start with "/"')
    }
    if (before.waitFor !== undefined && !isSelector(before.waitFor)) {
        fail(`${where}.before`, 'waitFor must be a selector string')
    }
    validateSetup(before.setup, `${where}.before`, fail)
    return {
        path: before.path ?? shot.path,
        waitFor: before.waitFor ?? shot.waitFor,
        setup: before.setup ?? shot.setup ?? [],
    }
}

function validateSetup(setup, where, fail) {
    if (setup === undefined || typeof setup === 'function') return
    if (!Array.isArray(setup)) {
        fail(where, 'setup must be an array of steps, or a function in a .mjs scenario')
        return
    }
    setup.forEach((step, n) => {
        const kinds = isObject(step) ? Object.keys(step).filter((key) => STEP_KINDS.includes(key)) : []
        if (kinds.length !== 1) {
            fail(`${where}.setup[${n}]`, `must have exactly one of ${STEP_KINDS.join(', ')}`)
            return
        }
        const kind = kinds[0]
        const extra = Object.keys(step).filter((key) => key !== kind && !(kind === 'fill' && key === 'value'))
        if (extra.length) fail(`${where}.setup[${n}]`, `unknown key "${extra[0]}"`)
        if (kind === 'press' ? typeof step.press !== 'string' : !isSelector(step[kind])) {
            fail(`${where}.setup[${n}]`, `${kind} must be a ${kind === 'press' ? 'key name' : 'selector'} string`)
        }
        if (kind === 'fill' && typeof step.value !== 'string') fail(`${where}.setup[${n}]`, 'fill needs a value')
    })
}

/** Runs one side's setup steps, or its setup function, on a Playwright page. */
export async function runSetup(setup, page, context) {
    if (typeof setup === 'function') return setup({ page, ...context })
    for (const step of setup) {
        if ('click' in step) await page.locator(step.click).first().click()
        else if ('fill' in step) await page.locator(step.fill).first().fill(step.value)
        else if ('press' in step) await page.keyboard.press(step.press)
        else if ('hover' in step) await page.locator(step.hover).first().hover()
        else if ('waitFor' in step) await page.locator(step.waitFor).first().waitFor({ state: 'visible' })
        else if ('scrollTo' in step) await page.locator(step.scrollTo).first().scrollIntoViewIfNeeded()
    }
}

function isObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isSelector(value) {
    return typeof value === 'string' && value.trim().length > 0
}
