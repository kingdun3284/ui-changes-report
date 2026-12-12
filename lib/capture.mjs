import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, relative, resolve } from 'node:path'
import { chromium } from 'playwright'
import { acquireLock, cacheDirFor, ensureBaseline, git, pruneOrphans, resolveBase } from './baseline.mjs'
import { installCorsBridge } from './cors-bridge.mjs'
import { imagePixelSize, imageRect } from './geometry.mjs'
import { loadConfig } from './config.mjs'
import { renderReport, ringShowing } from './page.mjs'
import { afterStopAll, freePort, onStop, startServer, stopAll, stopRecorded, useProcessRegistry } from './processes.mjs'
import { loadScenario, runSetup } from './scenario.mjs'
import { VIEWPORTS, viewportById } from './viewports.mjs'

const MAX_IMAGE_BYTES = 15 * 1024 * 1024
const WARN_TOTAL_BYTES = 50 * 1024 * 1024
// A PNG larger than this is captured again as JPEG, which keeps long pages small at little cost to legibility.
const PNG_BUDGET_BYTES = 1024 * 1024
// The least share of a circle's ring that must lie inside its image for the owner to see the circle.
const MIN_RING_SHOWING = 0.25

const log = (message) => console.error(`[ui-changes-report] ${message}`)

export const GENERATOR = 'ui-changes-report'
// Added once to a failed capture's problems when a before step failed, since the fix is in the scenario.
export const BEFORE_STEP_HINT =
    "A before step failed. The before side shows what users do today for the same task: the base branch's equivalent screen with the same data. Give the shot a `before` with that screen's path, waitFor or setup. Only when the base branch has no equivalent, declare `newScreen` with the reason in the owner's language. A sign-in or network error is a setup problem to fix instead."
// Added once when a figure of the explanation's `today` failed a step, since those figures run on the base branch.
export const TODAY_STEP_HINT =
    'A step of a figure under explanation.today failed. Those figures show how things work today, so they are captured on the base branch: open only screens, records and controls it has, and the state users reach there now. A sign-in or network error is a setup problem to fix instead.'
// The staging folder is named after the tool, so it never collides with a project's own folders.
const STAGING = '.ui-changes-report-staging'

export async function capture({ root, scenarioFile, outDir, fetchBase = true }) {
    const started = Date.now()
    const config = await loadConfig(root)
    const scenario = await loadScenario(scenarioFile, Object.keys(config.apps))
    const out = resolve(outDir ?? join(root, config.outputDir, basename(scenarioFile, extname(scenarioFile))))
    const todayFigures = scenario.explanation?.today.figures ?? []
    const changesFigures = scenario.explanation?.changes.figures ?? []
    const appNames = [...new Set([...scenario.shots, ...todayFigures, ...changesFigures].map((item) => item.app))]
    // A shot that declares a new screen has no before side, so its app's before server is started only when another
    // shot, or a figure of how it works today, needs it.
    const beforeAppNames = appNames.filter(
        (name) =>
            scenario.shots.some((shot) => shot.app === name && shot.before) ||
            todayFigures.some((figure) => figure.app === name),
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
        const hints = new Set()
        const shots = scenario.shots.map((shot) => ({
            name: shot.name,
            app: shot.app,
            path: shot.path,
            ...(shot.before && shot.before.path !== shot.path ? { beforePath: shot.before.path } : {}),
            ...(shot.newScreen ? { newScreen: shot.newScreen } : {}),
            highlights: shot.highlights.map(({ n, selector, note }) => ({ n, selector, note })),
            captures: [],
        }))

        for (const viewport of VIEWPORTS) {
            const wanted = scenario.shots.filter((shot) => shot.viewports.includes(viewport.id))
            if (!wanted.length) continue
            const sides = await Promise.all(
                ['before', 'after'].map((side) =>
                    captureSide({
                        browser,
                        contextOptions: config.contextOptions,
                        side,
                        viewport,
                        shots: wanted,
                        apps,
                        staging,
                        problems,
                        hints,
                    }),
                ),
            )
            for (const shot of wanted) {
                const before = sides[0].get(shot.name)
                const after = sides[1].get(shot.name)
                if (after && (before || shot.newScreen)) {
                    shots.find((s) => s.name === shot.name).captures.push({ viewport: viewport.id, before, after })
                }
            }
            log(`${viewport.label} captured after ${seconds(started)}`)
        }
        let explanation
        if (scenario.explanation) {
            explanation = await captureExplanation({
                browser,
                contextOptions: config.contextOptions,
                explanation: scenario.explanation,
                apps,
                staging,
                problems,
                hints,
            })
            log(`Explanation captured after ${seconds(started)}`)
        }

        if (problems.length) {
            throw new Error([`Capture failed:\n- ${problems.join('\n- ')}`, ...hints].join('\n\n'))
        }

        const manifest = {
            generator: GENERATOR,
            version: 2,
            title: scenario.title,
            scenario: relative(out, resolve(scenarioFile)),
            capturedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
            branch: await git(root, 'rev-parse', '--abbrev-ref', 'HEAD'),
            branchCommit: await git(root, 'rev-parse', 'HEAD'),
            branchDirty: (await git(root, 'status', '--porcelain')).length > 0,
            baseRef: config.baseRef,
            baseCommit,
            behind,
            viewports: VIEWPORTS.filter((v) => shots.some((s) => s.captures.some((c) => c.viewport === v.id))).map(
                ({ id, label, width, height, deviceScaleFactor }) => ({ id, label, width, height, deviceScaleFactor }),
            ),
            ...(explanation ? { explanation } : {}),
            shots,
        }
        await writeFile(join(staging, 'report.json'), `${JSON.stringify(manifest, null, 2)}\n`)
        await writeFile(join(staging, 'index.html'), renderReport(manifest))
        await rm(join(out, 'images'), { recursive: true, force: true })
        for (const entry of ['images', 'report.json', 'index.html'])
            await rename(join(staging, entry), join(out, entry))
        await rm(staging, { recursive: true, force: true })

        const total = await folderBytes(out, manifest)
        if (total > WARN_TOTAL_BYTES) log(`Warning: the report is ${mb(total)} MB; consider fewer or shorter shots.`)
        if (behind > 0) log(`Warning: ${behindWarning(behind, config.baseRef)}`)
        log(`Done in ${seconds(started)}: ${join(out, 'index.html')} (${mb(total)} MB)`)
        return { out, manifest }
    } finally {
        await stopAll()
        await lock.release()
    }
}

async function captureSide({ browser, contextOptions, side, viewport, shots, apps, staging, problems, hints }) {
    const results = new Map()
    const pool = contextPool({ browser, contextOptions, side, viewport, apps, problems })
    try {
        for (const shot of shots) {
            if (side === 'before' && !shot.before) continue
            const context = await pool.get(shot.app)
            const where = `${shot.name} / ${viewport.id} / ${side}`
            try {
                results.set(
                    shot.name,
                    await captureShot({ context, side, viewport, shot, app: apps[shot.app], staging, problems, where }),
                )
            } catch (error) {
                problems.push(`${where}: ${firstLine(error)}`)
                if (error.beforeStep) hints.add(BEFORE_STEP_HINT)
            }
        }
    } finally {
        await pool.close()
    }
    return results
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

async function captureShot({ context, side, viewport, shot, app, staging, problems, where }) {
    const page = await context.newPage()
    try {
        // The before side opens the base branch's equivalent screen, which may have its own path, wait and setup.
        await openScreen(page, { side, viewport, app, open: side === 'before' ? shot.before : shot })
        await settle(page, 5_000)
        await readyForScreenshot(page, shot.fullPage)

        const measured = []
        for (const highlight of shot.highlights)
            measured.push({ highlight, ...(await measure(page, highlight.selector)) })
        const { buffer, format, width, height } = await screenshot(page, shot.fullPage, viewport)

        const highlights = []
        for (const { highlight, ...found } of measured) {
            const boxes = imageRects(found, { fullPage: shot.fullPage, width, height })
            if (boxes.length) highlights.push({ n: highlight.n, rects: boxes })
            else if (side === 'after') {
                problems.push(
                    `${where}: highlight ${highlight.n} (${highlight.selector}) matches no visible element; fix the scenario`,
                )
            }
        }

        const image = `images/${shot.name}-${viewport.id}-${side}.${format}`
        await writeFile(join(staging, image), buffer)
        return { image, width, height, highlights }
    } finally {
        await page.close()
    }
}

/**
 * Captures the explanation's figures, those of how it works today on the base branch and those of what changes on the
 * branch, and returns the explanation as the report shows it.
 */
async function captureExplanation({ explanation, ...options }) {
    const [today, changes] = await Promise.all(
        [
            ['today', 'before'],
            ['changes', 'after'],
        ].map(([part, side]) => captureFigures({ ...options, part, side, figures: explanation[part].figures })),
    )
    const screens = ({ title, text }, figures) => ({ title, ...(text ? { text } : {}), figures })
    return {
        today: screens(explanation.today, today),
        changes: screens(explanation.changes, changes),
        affected: explanation.affected,
        comparison: explanation.comparison,
    }
}

async function captureFigures({ browser, contextOptions, part, side, figures, apps, staging, problems, hints }) {
    const results = []
    const pools = new Map()
    try {
        for (const [index, figure] of figures.entries()) {
            let pool = pools.get(figure.viewport)
            if (!pool) {
                // A figure is shown on its own row, larger than a side of the comparison, so it is captured at 2x.
                const viewport = { ...viewportById(figure.viewport), deviceScaleFactor: 2 }
                pool = { viewport, ...contextPool({ browser, contextOptions, side, viewport, apps, problems }) }
                pools.set(figure.viewport, pool)
            }
            const context = await pool.get(figure.app)
            const where = `explanation.${part}.figures[${index}] / ${figure.viewport}`
            const image = `images/explanation-${part}-${index + 1}`
            try {
                results.push(
                    await captureFigure({
                        context,
                        side,
                        viewport: pool.viewport,
                        figure,
                        app: apps[figure.app],
                        image,
                        staging,
                        problems,
                        where,
                    }),
                )
            } catch (error) {
                problems.push(`${where}: ${firstLine(error)}`)
                if (error.beforeStep) hints.add(TODAY_STEP_HINT)
            }
        }
    } finally {
        await Promise.all([...pools.values()].map((pool) => pool.close()))
    }
    return results
}

async function captureFigure({ context, side, viewport, figure, app, image, staging, problems, where }) {
    const page = await context.newPage()
    try {
        await openScreen(page, { side, viewport, app, open: figure })
        await settle(page, 5_000)
        if (!figure.fullPage) {
            await page.evaluate(() => document.fonts.ready)
            // The first circled part is brought into the middle of the screen when it is not wholly on it already, at
            // once even on a page that scrolls smoothly, so it is measured and captured where it ends up.
            await page.locator(figure.circles[0]).evaluateAll((elements) => {
                const element = elements.find((e) =>
                    e.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
                )
                if (!element) return
                const r = element.getBoundingClientRect()
                if (r.top < 0 || r.left < 0 || r.bottom > window.innerHeight || r.right > window.innerWidth) {
                    element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
                }
            })
        }
        await readyForScreenshot(page, figure.fullPage)

        const measured = []
        for (const selector of figure.circles) measured.push(await measure(page, selector))
        const { buffer, format, width, height } = await screenshot(page, figure.fullPage, viewport)

        const circles = []
        measured.forEach((found, index) => {
            const rects = imageRects(found, { fullPage: figure.fullPage, width, height })
            const selector = figure.circles[index]
            if (!rects.length) {
                problems.push(
                    `${where}: circle ${index + 1} (${selector}) matches nothing visible in the image; fix the scenario`,
                )
            } else if (rects.some((rect) => ringShowing(rect, width, height) < MIN_RING_SHOWING)) {
                // Its ring would fall mostly outside the image, so the owner would see little or no circle.
                problems.push(
                    `${where}: circle ${index + 1} (${selector}) fills so much of the image that its ring falls outside it; circle a smaller part, or capture the whole page with fullPage`,
                )
            } else circles.push({ n: index + 1, selector, rects })
        })

        const file = `${image}.${format}`
        await writeFile(join(staging, file), buffer)
        return {
            app: figure.app,
            path: figure.path,
            viewport: figure.viewport,
            caption: figure.caption,
            image: file,
            width,
            height,
            circles,
        }
    } finally {
        await page.close()
    }
}

/**
 * Opens a screen and brings it to the state to capture. Every step must succeed, so no screen is captured in a state
 * the scenario did not mean. A failure on the before side is flagged, since its fix is in the scenario.
 */
async function openScreen(page, { side, viewport, app, open }) {
    const url = new URL(open.path, side === 'before' ? app.beforeUrl : app.afterUrl).href
    try {
        const response = await page.goto(url, { waitUntil: 'load', timeout: 60_000 })
        if (response && response.status() >= 400) throw new Error(`${url} answered ${response.status()}`)
        await settle(page, 15_000)
        if (open.waitFor) await page.locator(open.waitFor).first().waitFor({ state: 'visible', timeout: 30_000 })
        await runSetup(open.setup, page, { side, viewport: viewport.id })
    } catch (error) {
        if (side === 'after') throw error
        throw Object.assign(new Error(`${open.path}: ${firstLine(error)}`), { beforeStep: true })
    }
}

async function readyForScreenshot(page, fullPage) {
    await page.evaluate(async (fullPage) => {
        await document.fonts.ready
        if (fullPage) window.scrollTo(0, 0)
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    }, fullPage)
}

/** The client rects of the visible elements a selector matches, with the scroll position they were measured at. */
function measure(page, selector) {
    return page.locator(selector).evaluateAll((elements) => ({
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
    const images = [
        ...(manifest.explanation?.today.figures ?? []),
        ...(manifest.explanation?.changes.figures ?? []),
        ...manifest.shots.flatMap((shot) =>
            shot.captures.flatMap((capture) => [capture.before, capture.after].filter(Boolean)),
        ),
    ]
    let total = 0
    for (const { image } of images) total += (await stat(join(out, image))).size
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
