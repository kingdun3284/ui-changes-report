import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { acquireLock, cacheDirFor, ensureBaseline, git, pruneOrphans, resolveBase } from './baseline.mjs'
import { installCorsBridge } from './cors-bridge.mjs'
import { imagePixelSize, imageRect } from './geometry.mjs'
import { loadConfig } from './config.mjs'
import { renderReport } from './page.mjs'
import { afterStopAll, freePort, onStop, startServer, stopAll, stopRecorded, useProcessRegistry } from './processes.mjs'
import { loadScenario } from './scenario.mjs'
import { VIEWPORTS } from './viewports.mjs'

const MAX_IMAGE_BYTES = 15 * 1024 * 1024
const WARN_TOTAL_BYTES = 50 * 1024 * 1024
// A PNG larger than this is captured again as JPEG, which keeps long pages small at little cost to legibility.
const PNG_BUDGET_BYTES = 1024 * 1024
const log = (message) => console.error(`[ui-changes-report] ${message}`)

export const GENERATOR = 'ui-changes-report'
// The staging folder is named after the tool, so it never collides with a project's own folders.
const STAGING = '.ui-changes-report-staging'

export async function capture({ root, scenarioFile, outDir, fetchBase = true, type = 'implementation' }) {
    if (!['proposal', 'implementation'].includes(type)) throw new Error('Expected --type proposal or implementation')
    const started = Date.now()
    const config = await loadConfig(root)
    const { report, flows } = await loadScenario(scenarioFile, Object.keys(config.apps), type)
    const out = resolve(outDir ?? join(root, config.outputDir, basename(scenarioFile, extname(scenarioFile))), type)
    const appNames = [...new Set([...flows.values()].map((f) => f.app))]
    const beforeAppNames = appNames.filter((name) =>
        report.screens.some(
            (screen) => flows.get(screen.id).app === name && screen.states.some((s) => s.before !== false),
        ),
    )
    await assertOutputFolder(out)

    const lock = await acquireLock(root)
    // Released only after stopAll has stopped this run's processes and updated the registry, including when the CLI
    // exits on a signal through stopAll.
    afterStopAll(() => lock.release())
    try {
        const registry = join(cacheDirFor(root), 'processes.json')
        await stopRecorded(registry, log)
        useProcessRegistry(registry)
        // Launched first, so a missing browser fails before the baseline is prepared. The CLI handles signals and
        // closes the browser through stopAll, so Playwright's own signal handlers stay off.
        const browser = await chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false })
        onStop(() => browser.close())
        await pruneOrphans({ log })
        const baseCommit = await resolveBase(root, config.baseRef, { fetch: fetchBase, log })
        let baselineDir
        let servers = 0
        const context = {
            root,
            freePort,
            logFile: (name) => join(cacheDirFor(root), `${name}.log`),
            startServer: (options) =>
                startServer({ logFile: join(cacheDirFor(root), `server-${++servers}.log`), ...options }),
            baseline: async () => {
                baselineDir ??= await ensureBaseline({
                    root,
                    commit: baseCommit,
                    install: config.install,
                    installKeyPaths: config.installKeyPaths,
                    log,
                })
                return baselineDir
            },
        }
        const apps = {}
        for (const name of appNames) {
            const app = config.apps[name]
            const afterUrl = await app.afterUrl(context)
            await assertReachable(afterUrl, `the after side of ${name}`)
            apps[name] = {
                afterUrl,
                bridge: app.corsBridge ? await app.corsBridge(context) : undefined,
                prepare: app.prepare,
            }
        }
        if (beforeAppNames.length) {
            // The baseline is shared, so it is prepared once before the apps' before servers start in parallel.
            await context.baseline()
            log(`Baseline ready after ${seconds(started)}`)
            await Promise.all(
                beforeAppNames.map(async (name) => {
                    const { url } = await config.apps[name].startBefore(context)
                    apps[name].beforeUrl = url
                }),
            )
            log(`Before servers ready after ${seconds(started)}`)
        }

        const behind = Number(await git(root, 'rev-list', '--count', `HEAD..${baseCommit}`))
        if (behind > 0) log(`Warning: ${behindWarning(behind, config.baseRef)}`)
        const staging = join(out, STAGING)
        await rm(staging, { recursive: true, force: true })
        await mkdir(join(staging, 'images'), { recursive: true })
        const problems = []
        for (const screen of report.screens) {
            screen.viewports ??= config.viewports
            for (const state of screen.states) {
                if (state.before === false) delete state.before
                else state.before = {}
                state.after = {}
            }
        }
        for (const viewport of VIEWPORTS) {
            for (const side of ['before', 'after']) {
                const pool = contextPool({
                    browser,
                    contextOptions: config.contextOptions,
                    side,
                    viewport,
                    apps,
                    problems,
                })
                try {
                    for (const screen of report.screens) {
                        if (!screen.viewports.includes(viewport.id)) continue
                        const expected = screen.states.filter((state) => state[side])
                        if (!expected.length) continue
                        const flow = flows.get(screen.id)
                        const context = await pool.get(flow.app)
                        const page = await context.newPage()
                        const where = [screen.id, viewport.id, side].join(' / ')
                        try {
                            await runScreen({ page, flow, expected, side, viewport, staging, screen, type })
                        } catch (error) {
                            problems.push(where + ': ' + firstLine(error))
                        } finally {
                            await page.close()
                        }
                    }
                } finally {
                    await pool.close()
                }
            }
        }
        if (problems.length) throw new Error('Capture failed:\n- ' + problems.join('\n- '))
        const manifest = {
            generator: GENERATOR,
            version: 3,
            ...report,
            baseRef: config.baseRef,
            baseCommit,
            behind,
            branchCommit: await git(root, 'rev-parse', 'HEAD'),
            capturedAt: new Date().toISOString(),
        }
        await writeFile(join(staging, 'report.json'), `${JSON.stringify(manifest, null, 2)}\n`)
        await writeFile(join(staging, 'index.html'), renderReport(manifest))
        await rm(join(out, 'images'), { recursive: true, force: true })
        for (const entry of ['images', 'report.json', 'index.html'])
            await rename(join(staging, entry), join(out, entry))
        await rm(staging, { recursive: true, force: true })

        const total = await folderBytes(out, manifest)
        if (total > WARN_TOTAL_BYTES) log(`Warning: the report is ${mb(total)} MB; consider shorter captures.`)
        if (behind > 0) log(`Warning: ${behindWarning(behind, config.baseRef)}`)
        log(`Done in ${seconds(started)}: ${join(out, 'index.html')} (${mb(total)} MB)`)
        return { out, manifest }
    } finally {
        await stopAll()
        await lock.release()
    }
}

async function runScreen({ page, flow, expected, side, viewport, staging, screen, type }) {
    const pending = new Map(expected.map((state) => [state.id, state]))
    let navigationError
    page.on('response', (response) => {
        if (
            response.status() >= 400 &&
            response.request().isNavigationRequest() &&
            response.frame() === page.mainFrame()
        )
            navigationError = new Error(response.url() + ' answered ' + response.status())
    })
    async function snapshot(id, targets = {}, { fullPage = false } = {}) {
        const state = pending.get(id)
        if (!state) throw new Error('Unexpected or duplicate state: ' + id)
        if (navigationError) throw navigationError
        if (page.url() === 'about:blank') throw new Error('Navigate to the product before capturing ' + id)
        const names = Object.keys(targets)
        for (const name of names)
            if (!state.changes.some((c) => c.target === name)) throw new Error(id + ': unknown target ' + name)
        await readyForScreenshot(page, fullPage)
        const measured = []
        for (const [index, change] of state.changes.entries()) {
            const target = targets[change.target]
            const required = change.removed ? side === 'before' : side === 'after'
            const found = target ? await measure(page, target) : null
            measured.push({ n: index + 1, required, found, target: change.target })
        }
        const { buffer, format, width, height } = await screenshot(page, fullPage, viewport)
        const annotations = []
        for (const { n, required, found, target } of measured) {
            const rects = found ? imageRects(found, { fullPage, width, height }) : []
            if (!rects.length && required) throw new Error(id + ': no visible target ' + target)
            if (rects.length) annotations.push({ n, rects })
        }
        const src = 'images/' + screen.id + '_' + id + '_' + viewport.id + '_' + side + '.' + format
        await writeFile(join(staging, src), buffer)
        state[side][viewport.id] = { src, width, height, annotations }
        pending.delete(id)
    }
    await flow.run({ page, side, viewport: viewport.id, type, capture: snapshot })
    if (navigationError) throw navigationError
    if (pending.size) throw new Error('Missing capture: ' + [...pending.keys()].join(', '))
}

/**
 * The browser contexts of one side at one viewport, one for each app, created and prepared when first used, so the
 * screens of an app share one signed-in browser as a user's would.
 */
function contextPool({ browser, contextOptions, side, viewport, apps, problems }) {
    const contexts = new Map()
    return {
        async get(name) {
            let context = contexts.get(name)
            if (context) return context
            const app = apps[name]
            context = await browser.newContext({
                ...contextOptions,
                baseURL: side === 'before' ? app.beforeUrl : app.afterUrl,
                viewport: { width: viewport.width, height: viewport.height },
                deviceScaleFactor: viewport.deviceScaleFactor,
                isMobile: viewport.isMobile,
                hasTouch: viewport.hasTouch,
                reducedMotion: 'reduce',
            })
            if (side === 'before' && app.bridge) await installCorsBridge(context, app.bridge)
            contexts.set(name, context)
            if (app.prepare) {
                const page = await context.newPage()
                try {
                    await page.goto(side === 'before' ? app.beforeUrl : app.afterUrl, { timeout: 60_000 })
                    await settle(page, 15_000)
                    await app.prepare({ page, side, viewport: viewport.id })
                    await settle(page, 15_000)
                } catch (error) {
                    problems.push(`${name} / ${viewport.id} / ${side}: prepare failed: ${firstLine(error)}`)
                } finally {
                    await page.close()
                }
            }
            return context
        },
        async close() {
            // Routes are removed first, so a bridged request still in flight cannot fail after its context closes.
            await Promise.all(
                [...contexts.values()].map(async (context) => {
                    await context.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined)
                    await context.close().catch(() => undefined)
                }),
            )
        },
    }
}

async function readyForScreenshot(page, fullPage) {
    await page.evaluate(async (fullPage) => {
        await document.fonts.ready
        if (fullPage) window.scrollTo({ left: 0, top: 0, behavior: 'instant' })
        // Match the end positions used by Playwright's animations: 'disabled' screenshot.
        for (const animation of document.getAnimations()) {
            if (
                animation.playState === 'running' &&
                animation.playbackRate &&
                Number.isFinite(animation.effect?.getComputedTiming().endTime)
            )
                animation.finish()
        }
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    }, fullPage)
}

/** The client rects of the visible elements a selector matches, with the scroll position they were measured at. */
function measure(page, selector) {
    const locator = typeof selector === 'string' ? page.locator(selector) : selector
    return locator.evaluateAll((elements) => ({
        scrollX: window.scrollX,
        scrollY: window.scrollY,
        rects: elements
            .filter((element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
            .map((element) => {
                const r = element.getBoundingClientRect()
                return { x: r.x, y: r.y, width: r.width, height: r.height }
            }),
    }))
}

/** Measured rects in the screenshot's coordinates, leaving out those with no visible area inside it. */
function imageRects({ scrollX, scrollY, rects }, { fullPage, width, height }) {
    return rects
        .map((rect) => imageRect(rect, { scrollX, scrollY, fullPage, imageWidth: width, imageHeight: height }))
        .filter(Boolean)
}

/** A PNG screenshot, or a JPEG one when the PNG is large, with its size in CSS pixels. */
async function screenshot(page, fullPage, viewport) {
    let format = 'png'
    let buffer = await page.screenshot({ fullPage, animations: 'disabled', type: 'png' })
    if (buffer.length > PNG_BUDGET_BYTES) {
        format = 'jpg'
        buffer = await page.screenshot({ fullPage, animations: 'disabled', type: 'jpeg', quality: 85 })
    }
    if (buffer.length > MAX_IMAGE_BYTES) throw new Error(`the image is ${mb(buffer.length)} MB, over 15 MB`)
    const pixels = imagePixelSize(buffer)
    return {
        buffer,
        format,
        width: Math.round(pixels.width / viewport.deviceScaleFactor),
        height: Math.round(pixels.height / viewport.deviceScaleFactor),
    }
}

export function behindWarning(behind, baseRef) {
    return `The branch is ${behind} commit${behind === 1 ? '' : 's'} behind ${baseRef}; merge it before capturing, or the report shows those commits' changes as reverted.`
}

/**
 * Refuses an output folder that holds anything but an earlier report of this tool, because a capture replaces the
 * folder's images and report files.
 */
export async function assertOutputFolder(out) {
    // A staging folder alone is what an interrupted first capture leaves.
    const entries = (await readdir(out).catch(() => [])).filter((entry) => entry !== STAGING)
    if (!entries.length) return
    let manifest
    try {
        manifest = JSON.parse(await readFile(join(out, 'report.json'), 'utf8'))
    } catch {
        manifest = undefined
    }
    if (manifest?.generator !== GENERATOR) {
        throw new Error(`${out} is not empty and holds no report of this tool; choose another output folder.`)
    }
}

async function settle(page, timeout) {
    await page.waitForLoadState('networkidle', { timeout }).catch(() => undefined)
}

async function assertReachable(url, what) {
    try {
        await fetch(url, { signal: AbortSignal.timeout(10_000) })
    } catch {
        throw new Error(`${url}, ${what}, does not answer. Start the project's app first.`)
    }
}

async function folderBytes(out, manifest) {
    const images = manifest.screens.flatMap((screen) =>
        screen.states.flatMap((state) => [...Object.values(state.before ?? {}), ...Object.values(state.after)]),
    )
    let total = 0
    for (const { src } of images) total += (await stat(join(out, src))).size
    return total
}

function firstLine(error) {
    return String(error?.message ?? error).split('\n')[0]
}

function seconds(since) {
    return `${Math.round((Date.now() - since) / 1000)} s`
}

function mb(bytes) {
    return (bytes / 1024 / 1024).toFixed(1)
}
