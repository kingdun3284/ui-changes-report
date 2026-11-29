import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, relative, resolve } from 'node:path'
import { chromium } from 'playwright'
import { acquireLock, cacheDirFor, ensureBaseline, git, pruneOrphans, resolveBase } from './baseline.mjs'
import { installCorsBridge } from './cors-bridge.mjs'
import { imagePixelSize, imageRect } from './geometry.mjs'
import { loadConfig } from './config.mjs'
import { renderReport } from './page.mjs'
import { afterStopAll, freePort, onStop, startServer, stopAll, stopRecorded, useProcessRegistry } from './processes.mjs'
import { loadScenario, runSetup } from './scenario.mjs'
import { VIEWPORTS } from './viewports.mjs'

const MAX_IMAGE_BYTES = 15 * 1024 * 1024
const WARN_TOTAL_BYTES = 50 * 1024 * 1024
// A PNG larger than this is captured again as JPEG, which keeps long pages small at little cost to legibility.
const PNG_BUDGET_BYTES = 1024 * 1024

const log = (message) => console.error(`[ui-changes-report] ${message}`)

export const GENERATOR = 'ui-changes-report'
// Added once to a failed capture's problems when a before step failed, since the fix is in the scenario.
export const BEFORE_STEP_HINT =
    "A before step failed. The before side shows what users do today for the same task: the base branch's equivalent screen with the same data. Give the shot a `before` with that screen's path, waitFor or setup. Only when the base branch has no equivalent, declare `newScreen` with the reason in the owner's language. A sign-in or network error is a setup problem to fix instead."
// The staging folder is named after the tool, so it never collides with a project's own folders.
const STAGING = '.ui-changes-report-staging'

export async function capture({ root, scenarioFile, outDir, fetchBase = true }) {
    const started = Date.now()
    const config = await loadConfig(root)
    const scenario = await loadScenario(scenarioFile, Object.keys(config.apps))
    const out = resolve(outDir ?? join(root, config.outputDir, basename(scenarioFile, extname(scenarioFile))))
    const appNames = [...new Set(scenario.shots.map((shot) => shot.app))]
    // A shot that declares a new screen has no before side, so its app's before server is started only when another
    // shot needs it.
    const beforeAppNames = appNames.filter((name) => scenario.shots.some((shot) => shot.app === name && shot.before))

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
    const contexts = new Map()
    try {
        for (const shot of shots) {
            if (side === 'before' && !shot.before) continue
            const app = apps[shot.app]
            let context = contexts.get(shot.app)
            if (!context) {
                context = await browser.newContext({
                    ...contextOptions,
                    viewport: { width: viewport.width, height: viewport.height },
                    deviceScaleFactor: viewport.deviceScaleFactor,
                    isMobile: viewport.isMobile,
                    hasTouch: viewport.hasTouch,
                    reducedMotion: 'reduce',
                })
                if (side === 'before' && app.bridge) await installCorsBridge(context, app.bridge)
                contexts.set(shot.app, context)
                if (app.prepare) {
                    const page = await context.newPage()
                    try {
                        await page.goto(side === 'before' ? app.beforeUrl : app.afterUrl, { timeout: 60_000 })
                        await settle(page, 15_000)
                        await app.prepare({ page, side, viewport: viewport.id })
                        await settle(page, 15_000)
                    } catch (error) {
                        problems.push(`${shot.app} / ${viewport.id} / ${side}: prepare failed: ${firstLine(error)}`)
                    } finally {
                        await page.close()
                    }
                }
            }
            const where = `${shot.name} / ${viewport.id} / ${side}`
            try {
                results.set(
                    shot.name,
                    await captureShot({ context, side, viewport, shot, app, staging, problems, where }),
                )
            } catch (error) {
                problems.push(`${where}: ${firstLine(error)}`)
                if (error.beforeStep) hints.add(BEFORE_STEP_HINT)
            }
        }
    } finally {
        // Routes are removed first, so a bridged request still in flight cannot fail after its context closes.
        await Promise.all(
            [...contexts.values()].map(async (context) => {
                await context.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => undefined)
                await context.close().catch(() => undefined)
            }),
        )
    }
    return results
}

async function captureShot({ context, side, viewport, shot, app, staging, problems, where }) {
    // The before side opens the base branch's equivalent screen, which may have its own path, wait and setup.
    const open = side === 'before' ? shot.before : shot
    const page = await context.newPage()
    try {
        const url = new URL(open.path, side === 'before' ? app.beforeUrl : app.afterUrl).href
        // Every step must succeed on both sides, so neither side is captured in a state the scenario did not mean.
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
        await settle(page, 5_000)
        await page.evaluate(async (fullPage) => {
            await document.fonts.ready
            if (fullPage) window.scrollTo(0, 0)
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
        }, shot.fullPage)

        const measured = []
        for (const highlight of shot.highlights) {
            const found = await page.locator(highlight.selector).evaluateAll((elements) => ({
                scrollX: window.scrollX,
                scrollY: window.scrollY,
                rects: elements
                    .filter((element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
                    .map((element) => {
                        const r = element.getBoundingClientRect()
                        return { x: r.x, y: r.y, width: r.width, height: r.height }
                    }),
            }))
            measured.push({ highlight, ...found })
        }

        let format = 'png'
        let buffer = await page.screenshot({ fullPage: shot.fullPage, animations: 'disabled', type: 'png' })
        if (buffer.length > PNG_BUDGET_BYTES) {
            format = 'jpg'
            buffer = await page.screenshot({
                fullPage: shot.fullPage,
                animations: 'disabled',
                type: 'jpeg',
                quality: 85,
            })
        }
        if (buffer.length > MAX_IMAGE_BYTES) throw new Error(`the image is ${mb(buffer.length)} MB, over 15 MB`)
        const pixels = imagePixelSize(buffer)
        const width = Math.round(pixels.width / viewport.deviceScaleFactor)
        const height = Math.round(pixels.height / viewport.deviceScaleFactor)

        const highlights = []
        for (const { highlight, scrollX, scrollY, rects } of measured) {
            const boxes = rects
                .map((rect) =>
                    imageRect(rect, {
                        scrollX,
                        scrollY,
                        fullPage: shot.fullPage,
                        imageWidth: width,
                        imageHeight: height,
                    }),
                )
                .filter(Boolean)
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
    let total = 0
    for (const shot of manifest.shots) {
        for (const capture of shot.captures) {
            for (const side of [capture.before, capture.after].filter(Boolean)) {
                total += (await stat(join(out, side.image))).size
            }
        }
    }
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
