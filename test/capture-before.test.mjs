import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { capture } from '../lib/capture.mjs'
import { readdir } from 'node:fs/promises'

process.env.XDG_CACHE_HOME = await mkdtemp(join(tmpdir(), 'ucr-cache-'))

const SERVER = `import { realpathSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'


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

const page = (body) =>
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Shop</title><main>${body}</main>`
const BASE_FILES = {
    'serve.mjs': SERVER,
    'ui-changes-report.config.mjs': CONFIG,
    'site/index.html': page('<p id="not-found">找不到這筆紀錄</p>'),
    'site/orders.html': page('<h1>Orders</h1><button>New order</button>'),
}
const BRANCH_FILES = {
    'site/orders.html': page(`<h1>Orders</h1><button>New order</button>
    <button onclick="document.querySelector('aside').hidden=false">More actions</button>
    <style>aside{position:absolute;top:200px;animation:slide 2s} @keyframes slide{from{transform:translateY(-160px)}to{transform:none}}</style>
    <aside role="menu" hidden>Print order</aside>`),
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
const example = await readFile(new URL('../examples/orders.mjs', import.meta.url), 'utf8')
test('a single flow makes nine distinct images per phase and preserves the proposal', async () => {
    const scenarioFile = await writeScenario('orders.mjs', example)
    const run = (type) => capture({ root, scenarioFile, fetchBase: false, type })
    const { out, manifest } = await run('proposal')
    assert.equal((await readdir(join(out, 'images'))).length, 9)
    const [closed, open] = manifest.screens[0].states
    assert.equal(open.before, undefined)
    for (const id of ['mobile', 'tablet', 'desktop']) {
        assert.deepEqual(closed.before[id].annotations, [])
        assert.equal(closed.after[id].annotations[0].n, 1)
        assert.equal(open.after[id].annotations[0].n, 1)
        assert.equal(open.after[id].annotations[0].rects[0].y, 200)
    }
    const original = await readFile(join(out, 'index.html'), 'utf8')
    assert.match(original, /Design proposal/)
    assert.doesNotMatch(JSON.stringify(manifest), /selector|waitFor|page.goto/)
    const final = await run('implementation')
    assert.notEqual(final.out, out)
    assert.equal((await readdir(join(final.out, 'images'))).length, 9)
    assert.match(await readFile(join(final.out, 'index.html'), 'utf8'), /Implementation report/)
    assert.equal(await readFile(join(out, 'index.html'), 'utf8'), original)
    await writeScenario(
        'orders.mjs',
        example.replace(
            "await capture('open', { menu })",
            "if (page.viewportSize().width !== 768) await capture('open', { menu })",
        ),
    )
    await assert.rejects(run('proposal'), /orders \/ tablet \/ after: Missing capture: open/)
    assert.equal(await readFile(join(out, 'index.html'), 'utf8'), original)
})
test('before errors and missing highlights fail with context', async () => {
    const scenarioFile = await writeScenario(
        'errors.mjs',
        example
            .replace('await page.goto', "if(side==='before') throw Error('login failed'); await page.goto")
            .replace("capture('closed', { button })", "capture('closed',{button:'#missing'})"),
    )
    await assert.rejects(capture({ root, scenarioFile, fetchBase: false }), (e) => {
        assert.match(e.message, /mobile \/ before: login failed/)
        assert.match(e.message, /desktop \/ after: closed: no visible target button/)
        return true
    })
})

test('a new state needs no baseline navigation and rejects repeated captures', async () => {
    const source = `export default {
 report:{title:'New',screens:[{id:'orders',title:'Orders',states:[{id:'only',title:'Menu',before:false,changes:[{target:'menu',description:'New menu'}]}]}]},
 capture:{async orders({page,side,capture}){
 if(side==='before')throw Error('should never run')
 await page.goto('/orders')
 await page.getByRole('button',{name:'More actions'}).press('Enter')
 await capture('only',{menu:'aside'},{fullPage:true})
 }}
 }`
    const scenarioFile = await writeScenario('new.mjs', source)
    const run = () => capture({ root, scenarioFile, fetchBase: false })
    const { out } = await run()
    assert.equal((await readdir(join(out, 'images'))).length, 3)
    await writeScenario('new.mjs', source.replace('{fullPage:true})', "{fullPage:true});await capture('only')"))
    await assert.rejects(run(), /duplicate state: only/)
})

test('project defaults and screen overrides drive captures and both device pickers', async (t) => {
    const project = join(root, 'desktop')
    await writeFiles({
        'desktop/ui-changes-report.config.mjs': `import config from '../ui-changes-report.config.mjs'
            export default { ...config, viewports: ['desktop'] }`,
    })
    const browser = await chromium.launch()
    t.after(() => browser.close())
    const run = async (type, source) => {
        const scenarioFile = await writeScenario('devices.mjs', source)
        return capture({ root: project, scenarioFile, type, fetchBase: false })
    }
    const desktop = await run('proposal', example)
    assert.equal((await readdir(join(desktop.out, 'images'))).length, 3)
    const page = await browser.newPage()
    page.setDefaultTimeout(3000)
    await page.goto(pathToFileURL(join(desktop.out, 'index.html')).href)
    const check = async (page, labels, selected) => {
        assert.deepEqual(await page.locator('.tabs button').allTextContents(), labels)
        assert.deepEqual(await page.locator('#device option').allTextContents(), labels)
        assert.equal(await page.textContent('[aria-pressed=true][data-w]'), selected)
        assert.equal(await page.textContent('#selectedDevice'), selected)
    }
    await check(page, ['Desktop'], 'Desktop')
    assert.equal(await page.locator('.grid:visible').count(), 2)

    const mixed = await run('implementation', `import scenario from '${new URL('../examples/orders.mjs', import.meta.url)}'
        const orders = scenario.report.screens[0]
        scenario.report.screens.push({ ...orders, id: 'archive', title: 'Archive', viewports: ['tablet', 'mobile'] })
        scenario.capture.archive = scenario.capture.orders
        export default scenario`)
    const [orders, archive] = mixed.manifest.screens
    for (const [screen, ids] of [
        [orders, ['desktop']],
        [archive, ['tablet', 'mobile']],
    ]) {
        const [closed, open] = screen.states
        for (const images of [closed.before, closed.after, open.after]) {
            assert.deepEqual(Object.keys(images).sort(), [...ids].sort())
        }
    }
    for (const width of [1280, 375]) {
        const page = await browser.newPage({ viewport: { width, height: 800 } })
        page.setDefaultTimeout(3000)
        await page.goto(pathToFileURL(join(mixed.out, 'index.html')).href + '#state-archive_closed')
        await check(page, ['Tablet', 'Mobile'], 'Tablet')
        if (width === 375) await page.selectOption('#device', '375')
        else {
            const mobile = page.locator('[data-w="375"]')
            await mobile.press('Enter')
            assert.ok(await mobile.evaluate((button) => button === document.activeElement))
        }
        await page.click('#back')
        await check(page, ['Desktop'], 'Desktop')
        await page.click('#forward')
        await check(page, ['Tablet', 'Mobile'], 'Mobile')
        const widths = await page.locator('.grid:visible').evaluateAll((grids) => grids.map((g) => g.dataset.width))
        assert.deepEqual(widths, ['1440', '1440', '375', '375'])
    }
})
