import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { viewportProblem } from './viewports.mjs'

export async function loadScenario(file, apps, type) {
    if (!file.endsWith('.mjs')) throw new Error('Expected a JavaScript scenario (.mjs)')
    const url = pathToFileURL(resolve(file))
    url.searchParams.set('run', Date.now())
    return validateScenario((await import(url)).default, apps, type)
}

function fields(value, allowed, where) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${where} must be an object`)
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) throw new Error(`${where}: unknown key "${key}"`)
    }
}
function text(value, where) {
    if (typeof value !== 'string' || !value.trim()) throw new Error(`${where} needs text`)
}
function list(value, where) {
    if (!Array.isArray(value) || !value.length) throw new Error(`${where} needs a non-empty array`)
    return value
}
function identify(id, seen, where) {
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(id) || seen.has(id))
        throw new Error(`${where}: expected a unique lowercase id, got "${id}"`)
    seen.add(id)
}

// The report is plain data. Only the separate flow map knows about apps and Playwright.
export function validateScenario(raw, apps, type) {
    fields(raw, ['report', 'capture'], 'scenario')
    const { report, capture } = raw
    fields(report, ['title', 'summary', 'screens'], 'report')
    text(report.title, 'report.title')
    if (report.summary !== undefined) text(report.summary, 'summary')
    const ids = new Set()
    const flows = new Map()
    for (const screen of list(report.screens, 'screens')) {
        fields(screen, ['id', 'title', 'viewports', 'states'], 'screen')
        identify(screen.id, ids, 'screen')
        text(screen.title, screen.id)
        if (screen.viewports !== undefined) {
            const problem = viewportProblem(screen.viewports, screen.id + '.viewports')
            if (problem) throw new Error(problem)
        }
        const flow = capture?.[screen.id]
        const { app, run } =
            typeof flow === 'function' ? { app: apps.length === 1 ? apps[0] : undefined, run: flow } : (flow ?? {})
        if (!apps.includes(app) || typeof run !== 'function')
            throw new Error(`capture.${screen.id} needs an app and a run function`)
        flows.set(screen.id, { app, run })
        const states = new Set()
        for (const state of list(screen.states, screen.id + '.states')) {
            fields(state, ['id', 'title', 'description', 'before', 'changes', 'deviation'], screen.id)
            identify(state.id, states, screen.id)
            text(state.title, state.id)
            if (state.before !== undefined && state.before !== false)
                throw new Error('Only use before: false for a new state')
            if (state.description !== undefined) text(state.description, state.id + '.description')
            if (state.deviation !== undefined) text(state.deviation, state.id + '.deviation')
            const targets = new Set()
            for (const change of list(state.changes, state.id + '.changes')) {
                fields(change, ['target', 'description', 'removed'], state.id)
                identify(change.target, targets, state.id + '.target')
                text(change.description, change.target)
                if (change.removed !== undefined && (change.removed !== true || state.before === false))
                    throw new Error('A removed target requires a before image')
            }
        }
    }
    fields(capture, [...ids], 'capture')
    // Screens can reuse state definitions, but their captured images must stay independent.
    const screens = report.screens.map((screen) => structuredClone(screen))
    return { report: { ...report, screens, type }, flows }
}
