import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { viewportIds, viewportProblem } from './viewports.mjs'

export const CONFIG_FILE = 'ui-changes-report.config.mjs'

const DEFAULTS = {
    baseRef: 'origin/main',
    outputDir: '.ui-changes-report',
    install: ['npm', 'ci'],
    installKeyPaths: ['package-lock.json'],
    contextOptions: {},
}

/** Loads the project's config from its root and checks its shape; see examples/ui-changes-report.config.mjs. */
export async function loadConfig(root) {
    const file = join(root, CONFIG_FILE)
    if (!existsSync(file)) {
        throw new Error(`${file} does not exist. This project has not adopted ui-changes-report; see its SKILL.md.`)
    }
    const raw = (await import(pathToFileURL(file).href)).default
    return validateConfig(raw)
}

export function validateConfig(raw) {
    const config = { ...DEFAULTS, ...raw }
    if (config.viewports === undefined) config.viewports = viewportIds
    const problems = []
    const problem = viewportProblem(config.viewports, 'viewports')
    if (problem) problems.push(problem)
    if (typeof config.baseRef !== 'string') problems.push('baseRef must be a string such as "origin/main"')
    if (typeof config.outputDir !== 'string') problems.push('outputDir must be a string')
    if (!Array.isArray(config.install) || !config.install.length) problems.push('install must be a command array')
    if (!Array.isArray(config.installKeyPaths)) problems.push('installKeyPaths must be an array of paths')
    if (typeof config.contextOptions !== 'object' || config.contextOptions === null) {
        problems.push('contextOptions must be an object of Playwright browser context options')
    }
    if (typeof config.apps !== 'object' || config.apps === null || !Object.keys(config.apps).length) {
        problems.push('apps must name at least one app')
    } else {
        for (const [name, app] of Object.entries(config.apps)) {
            if (typeof app?.afterUrl !== 'function') problems.push(`apps.${name}.afterUrl must be a function`)
            if (typeof app?.startBefore !== 'function') problems.push(`apps.${name}.startBefore must be a function`)
            for (const hook of ['corsBridge', 'prepare']) {
                if (app?.[hook] !== undefined && typeof app[hook] !== 'function') {
                    problems.push(`apps.${name}.${hook} must be a function`)
                }
            }
        }
    }
    if (problems.length) throw new Error(`${CONFIG_FILE} is invalid:\n- ${problems.join('\n- ')}`)
    return config
}
