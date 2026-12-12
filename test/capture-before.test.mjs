import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { BEFORE_STEP_HINT, capture, TODAY_STEP_HINT } from '../lib/capture.mjs'
import { imagePixelSize } from '../lib/geometry.mjs'

// End to end, with Playwright's Chromium: a project whose base branch has a single-order page and whose branch adds a
// combined batch page and a stock alerts page, both served the way a single-page app answers routes.

process.env.XDG_CACHE_HOME = await mkdtemp(join(tmpdir(), 'ucr-cache-'))

const SERVER = `import { realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// /orders/31 answers orders/31.html; a route this version lacks answers index.html, its not-found screen, with 200.
export function serveFolder(dir, port = 0) {
    const server = createServer(async (request, response) => {
        const route = new URL(request.url, 'http://localhost').pathname.replaceAll('..', '')
        const page = await readFile(join(dir, route + '.html')).catch(() => readFile(join(dir, 'index.html')))
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        response.end(page)
    })
    return new Promise((done) => server.listen(port, '127.0.0.1', () => done(server)))
}

if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await serveFolder(process.argv[3], Number(process.argv[2]))
`

const CONFIG = `import { join } from 'node:path'

export default {
    baseRef: 'main',
    install: ['true'],
    installKeyPaths: [],
    apps: {
        web: {
            afterUrl: () => process.env.UCR_TEST_AFTER_URL,
            startBefore: async ({ baseline, freePort, startServer }) => {
                const port = await freePort()
                const dir = await baseline()
                return startServer({
                    command: process.execPath,
                    args: [join(dir, 'serve.mjs'), String(port), join(dir, 'site')],
                    url: 'http://127.0.0.1:' + port + '/',
                })
            },
        },
    },
}
`

const page = (body) => `<!doctype html><meta charset="utf-8"><title>Shop</title><main>${body}</main>`
const BASE_FILES = {
    'serve.mjs': SERVER,
    'ui-changes-report.config.mjs': CONFIG,
    'site/index.html': page('<p id="not-found">找不到這筆紀錄</p>'),
    'site/orders/31.html': page(
        '<h1 id="order">Supplier order 31</h1><p class="record">Supplier A, batch 7</p><button id="more" onclick="document.getElementById(\'menu\').hidden = false">More</button><p id="menu" hidden>Print order</p>',
    ),
}
const BRANCH_FILES = {
    'site/order-batches/7.html': page(
        '<h1 id="order-batch">Order batch 7</h1><p class="record">Supplier A, order 31</p><p class="record">Supplier B, order 32</p>',
    ),
    // Scrolls smoothly, as pages styled with scroll-behavior: smooth do.
    'site/stock-alerts.html': page(
        '<style>html { scroll-behavior: smooth }</style><h1 id="stock-alerts">Stock alerts</h1><div id="spacer" style="height: 1500px"></div><p id="threshold">Alert below 10 boxes</p>',
    ),
}

let root
let afterServer

before(async () => {
    root = await mkdtemp(join(tmpdir(), 'ucr-project-'))
    const git = (...args) =>
        execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
            cwd: root,
            stdio: 'pipe',
        })
    git('init', '--quiet', '-b', 'main')
    await writeFiles(BASE_FILES)
    git('add', '.')
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'base')
    git('checkout', '--quiet', '-b', 'feature')
    await writeFiles(BRANCH_FILES)
    git('add', '.')
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'feature')
    const { serveFolder } = await import(pathToFileURL(join(root, 'serve.mjs')).href)
    afterServer = await serveFolder(join(root, 'site'))
    process.env.UCR_TEST_AFTER_URL = `http://127.0.0.1:${afterServer.address().port}`
})

after(() => afterServer?.close())

test('a before step that fails fails the capture and says how to fix the scenario', async () => {
    // The base branch has no order batch 7, so its app shows its not-found screen there.
    const scenarioFile = await writeScenario(
        'strict.mjs',
        `export default {
    title: 'Order batches',
    shots: [
        {
            app: 'web',
            name: 'order-batch',
            path: '/order-batches/7',
            viewports: ['desktop'],
            setup: async ({ page }) => page.locator('#order-batch').waitFor({ timeout: 1_000 }),
            highlights: [{ selector: '.record', note: 'One page for the batch' }],
        },
    ],
}
`,
    )
    await assert.rejects(capture({ root, scenarioFile, fetchBase: false }), (error) => {
        assert.match(
            error.message,
            /^Capture failed:\n- order-batch \/ desktop \/ before: \/order-batches\/7: .*Timeout/,
        )
        assert.ok(error.message.endsWith(`\n\n${BEFORE_STEP_HINT}`))
        assert.doesNotMatch(error.message, /\/ after:/)
        return true
    })
    assert.equal(existsSync(join(root, '.ui-changes-report', 'strict', 'report.json')), false)
})

test('a before override captures the old equivalent screen, and a declared new screen shows its reason', async () => {
    const scenarioFile = await writeScenario(
        'equivalent.json',
        JSON.stringify({
            title: 'Order batches',
            shots: [
                {
                    app: 'web',
                    name: 'order-batch',
                    path: '/order-batches/7',
                    waitFor: '#order-batch',
                    before: { path: '/orders/31', waitFor: '#order' },
                    viewports: ['desktop'],
                    highlights: [{ selector: '.record', note: '同一批的訂單在一頁' }],
                },
                {
                    app: 'web',
                    name: 'stock-alerts',
                    path: '/stock-alerts',
                    waitFor: '#stock-alerts',
                    newScreen: '舊版沒有這個畫面：庫存警示是新功能。',
                    viewports: ['desktop'],
                    highlights: [{ selector: '#stock-alerts', note: '新的庫存警示' }],
                },
            ],
        }),
    )
    const { out, manifest } = await capture({ root, scenarioFile, fetchBase: false })

    const [batch, alerts] = manifest.shots
    assert.equal(batch.path, '/order-batches/7')
    assert.equal(batch.beforePath, '/orders/31')
    const [{ before: old, after: combined }] = batch.captures
    // `.record` is on the record pages only, so a box on each side shows each opened its own record page.
    assert.equal(old.highlights[0].rects.length, 1)
    assert.equal(combined.highlights[0].rects.length, 2)
    assert.ok(existsSync(join(out, old.image)))

    assert.equal(alerts.newScreen, '舊版沒有這個畫面：庫存警示是新功能。')
    assert.equal(alerts.captures[0].before, undefined)
    assert.ok(existsSync(join(out, alerts.captures[0].after.image)))

    const html = await readFile(join(out, 'index.html'), 'utf8')
    assert.match(html, /<code>\/order-batches\/7<\/code> · before at <code>\/orders\/31<\/code>/)
    assert.match(
        html,
        /New screen: <code>main<\/code> has no equivalent\.<\/strong><\/p><p>舊版沒有這個畫面：庫存警示是新功能。/,
    )
})

test('an explanation shows how it works today on the base branch, in a state a step reaches, and what changes on the branch', async () => {
    // The only shot is a new screen, so the before app is started for the figure of how it works today alone.
    const scenarioFile = await writeScenario(
        'explained.json',
        JSON.stringify({
            title: 'Order batches',
            explanation: {
                today: {
                    title: '現在怎樣運作',
                    figures: [
                        {
                            app: 'web',
                            path: '/orders/31',
                            waitFor: '#order',
                            setup: [{ click: '#more' }],
                            circles: ['#menu'],
                            caption: '要按「More」才看到列印。',
                        },
                    ],
                },
                changes: {
                    title: '會改成怎樣',
                    text: '同一批的訂單在一頁。',
                    figures: [
                        {
                            app: 'web',
                            path: '/order-batches/7',
                            viewport: 'mobile',
                            circles: ['.record'],
                            caption: '兩張訂單在同一頁。',
                        },
                        { app: 'web', path: '/stock-alerts', circles: ['#threshold'], caption: '低於十盒時提醒。' },
                    ],
                },
                affected: { title: '誰受影響', text: '負責訂貨的職員。' },
                comparison: { title: '逐頁對照' },
            },
            shots: [
                {
                    app: 'web',
                    name: 'stock-alerts',
                    path: '/stock-alerts',
                    waitFor: '#stock-alerts',
                    newScreen: '舊版沒有這個畫面：庫存警示是新功能。',
                    viewports: ['desktop'],
                    highlights: [{ selector: '#stock-alerts', note: '新的庫存警示' }],
                },
            ],
        }),
    )
    const { out, manifest } = await capture({ root, scenarioFile, fetchBase: false })
    const { today, changes, affected, comparison } = manifest.explanation

    assert.deepEqual(Object.keys(today), ['title', 'figures'])
    const [menu] = today.figures
    // The menu shows only after the step's click, so its circle shows the step ran on the base branch's page.
    assert.equal(menu.image, 'images/explanation-today-1.png')
    assert.deepEqual([menu.width, menu.height], [1440, 900])
    assert.deepEqual(imagePixelSize(await readFile(join(out, menu.image))), { width: 2880, height: 1800 })
    assert.equal(menu.circles[0].rects.length, 1)
    assert.equal(menu.caption, '要按「More」才看到列印。')

    const [batch, alerts] = changes.figures
    assert.equal(changes.text, '同一批的訂單在一頁。')
    assert.deepEqual([batch.viewport, batch.width, batch.height], ['mobile', 375, 812])
    assert.equal(batch.circles[0].rects.length, 2)
    // The threshold is below the first screen, so it was scrolled into view.
    const [threshold] = alerts.circles[0].rects
    assert.ok(threshold.y > 0 && threshold.y + threshold.height < alerts.height, JSON.stringify(threshold))
    assert.equal(alerts.height, 900)
    assert.deepEqual(affected, { title: '誰受影響', text: '負責訂貨的職員。' })
    assert.deepEqual(comparison, { title: '逐頁對照' })

    const html = await readFile(join(out, 'index.html'), 'utf8')
    const at = ['現在怎樣運作', '會改成怎樣', '誰受影響', 'class="comparison-title"', 'class="toolbar"'].map((part) =>
        html.indexOf(part),
    )
    assert.ok(
        at.every((index, i) => index > (at[i - 1] ?? 0)),
        `out of order: ${at}`,
    )
})

test('a figure of how it works today that opens what only the branch has fails, and so does a circle that matches nothing', async () => {
    const scenarioFile = await writeScenario(
        'explained-wrong.mjs',
        `export default {
    title: 'Order batches',
    explanation: {
        today: {
            title: 'Today',
            figures: [
                {
                    app: 'web',
                    path: '/order-batches/7',
                    setup: async ({ page }) => page.locator('#order-batch').waitFor({ timeout: 1_000 }),
                    circles: ['.record'],
                    caption: 'One page for the batch.',
                },
            ],
        },
        changes: {
            title: 'What changes',
            figures: [
                { app: 'web', path: '/order-batches/7', circles: ['#nothing'], caption: 'Nothing here.' },
                { app: 'web', path: '/stock-alerts', viewport: 'mobile', circles: ['#spacer'], caption: 'All of it.' },
            ],
        },
        affected: { title: 'Who is affected', text: 'Staff who order supplies.' },
        comparison: { title: 'Side by side' },
    },
    shots: [
        {
            app: 'web',
            name: 'order-batch',
            path: '/order-batches/7',
            waitFor: '#order-batch',
            before: { path: '/orders/31', waitFor: '#order' },
            viewports: ['desktop'],
            highlights: [{ selector: '.record', note: 'One page for the batch' }],
        },
    ],
}
`,
    )
    await assert.rejects(capture({ root, scenarioFile, fetchBase: false }), (error) => {
        assert.match(error.message, /\n- explanation\.today\.figures\[0\] \/ desktop: \/order-batches\/7: .*Timeout/)
        assert.match(
            error.message,
            /\n- explanation\.changes\.figures\[0\] \/ desktop: circle 1 \(#nothing\) matches nothing visible in the image; fix the scenario/,
        )
        // The spacer is taller than the phone's screen, so its ring would fall outside the image.
        assert.match(
            error.message,
            /\n- explanation\.changes\.figures\[1\] \/ mobile: circle 1 \(#spacer\) fills so much of the image that its ring falls outside it; circle a smaller part, or capture the whole page with fullPage/,
        )
        assert.ok(error.message.endsWith(`\n\n${TODAY_STEP_HINT}`))
        assert.ok(!error.message.includes(BEFORE_STEP_HINT))
        assert.doesNotMatch(error.message, /order-batch \/ desktop/)
        return true
    })
    assert.equal(existsSync(join(root, '.ui-changes-report', 'explained-wrong', 'report.json')), false)
})

async function writeFiles(files) {
    for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(root, path)), { recursive: true })
        await writeFile(join(root, path), content)
    }
}

async function writeScenario(name, content) {
    const file = join(root, '.ui-changes-report', name)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, content)
    return file
}
