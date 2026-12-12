import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { renderReport } from '../lib/page.mjs'
import { serve } from '../lib/server.mjs'
import { viewportById } from '../lib/viewports.mjs'

// With Playwright's Chromium: a report that opens with an explanation, read on a phone, a tablet and a desktop. Its
// figures circle a small icon, a button, a full-width row, an element at the right edge and a short message, on a
// desktop and on a phone screenshot.

const PAGE = `<!doctype html><meta charset="utf-8"><style>
body { margin: 0; font: 14px/1.4 sans-serif; }
.icon { position: absolute; left: 60%; top: 200px; width: 24px; height: 24px; background: #3b82f6; border-radius: 50%; }
.button { position: absolute; left: 20%; top: 300px; width: 100px; height: 36px; }
.row { position: absolute; left: 0; right: 0; top: 420px; height: 40px; background: #e8f6e8; }
.edge { position: absolute; right: 0; top: 520px; width: 40px; height: 40px; background: #fde8e8; }
.message { position: absolute; left: 30%; top: 620px; width: 120px; }
</style>
<div class="icon"></div>
<button class="button">Order</button>
<div class="row">仁和藥行 PO-0003-1</div>
<div class="edge"></div>
<p class="message">找不到這筆紀錄</p>`
const READERS = [
    { id: 'phone', width: 375, height: 812 },
    { id: 'tablet', width: 768, height: 1024 },
    { id: 'desktop', width: 1440, height: 900 },
]

let browser
let report
const figures = []

before(async () => {
    browser = await chromium.launch()
    const dir = await mkdtemp(join(tmpdir(), 'ucr-explanation-'))
    await mkdir(join(dir, 'images'))
    const shootFigure = async (name, viewportId, selectors, caption) => {
        const viewport = viewportById(viewportId)
        const context = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
            deviceScaleFactor: 2,
        })
        const page = await context.newPage()
        await page.setContent(PAGE)
        const circles = []
        for (const [index, selector] of selectors.entries()) {
            const rects = await page.locator(selector).evaluateAll((elements) =>
                elements.map((element) => {
                    const r = element.getBoundingClientRect()
                    return { x: r.x, y: r.y, width: r.width, height: r.height }
                }),
            )
            circles.push({ n: index + 1, selector, rects })
        }
        const image = `images/${name}.png`
        await writeFile(join(dir, image), await page.screenshot())
        await context.close()
        const figure = {
            app: 'web',
            path: '/',
            viewport: viewportId,
            caption,
            image,
            width: viewport.width,
            height: viewport.height,
            circles,
        }
        figures.push(figure)
        return figure
    }
    const today = await shootFigure('today', 'desktop', ['.icon', '.button', '.row', '.edge'], '紅圈是今天要按的地方。')
    const changes = await shootFigure('changes', 'mobile', ['.icon', '.message'], '手機上同一個畫面。')
    const side = (figure) => ({ image: figure.image, width: figure.width, height: figure.height, highlights: [] })
    const manifest = {
        title: 'Explanation layout',
        capturedAt: '2026-01-02T03:04:05Z',
        branch: 'feat/x',
        branchCommit: 'a'.repeat(40),
        branchDirty: false,
        baseRef: 'origin/main',
        baseCommit: 'b'.repeat(40),
        behind: 0,
        viewports: ['mobile', 'desktop'].map(viewportById).map(({ id, label, width, height, deviceScaleFactor }) => ({
            id,
            label,
            width,
            height,
            deviceScaleFactor,
        })),
        explanation: {
            today: { title: '現在怎樣運作', text: '今天要按兩下才看到。', figures: [today] },
            changes: { title: '會改成怎樣', figures: [changes] },
            affected: { title: '誰受影響', text: '負責訂貨的職員。' },
            comparison: { title: '逐頁對照' },
        },
        shots: [
            {
                name: 'layout',
                app: 'web',
                path: '/',
                highlights: [],
                captures: [
                    { viewport: 'mobile', before: side(changes), after: side(changes) },
                    { viewport: 'desktop', before: side(today), after: side(today) },
                ],
            },
        ],
    }
    await writeFile(join(dir, 'index.html'), renderReport(manifest))
    report = await serve(dir, 0)
})

after(async () => {
    await browser?.close()
    report?.server.close()
})

for (const reader of READERS) {
    test(`on a ${reader.id}, the explanation comes first and its circles enclose their parts`, async () => {
        const page = await browser.newPage({ viewport: { width: reader.width, height: reader.height } })
        await page.goto(report.url)
        await page.evaluate(() => document.querySelectorAll('img').forEach((img) => (img.loading = 'eager')))
        await page.waitForFunction(() => [...document.images].every((img) => img.complete && img.naturalWidth))
        const parts = figures.map((figure) =>
            figure.circles.flatMap((circle) => circle.rects.map((rect) => ({ selector: circle.selector, ...rect }))),
        )
        const layout = await page.evaluate(measure, { sizes: figures.map((f) => [f.width, f.height]), parts })

        assert.equal(layout.scrollWidth, layout.clientWidth, 'the page scrolls sideways')
        assert.deepEqual(
            layout.order,
            ['現在怎樣運作', '會改成怎樣', '誰受影響', '逐頁對照', 'toolbar'],
            'the explanation does not come first, in order',
        )
        for (const frame of layout.frames) {
            // A ring reaching past the image's edge is cut off there, keeping its shape, and widens nothing.
            assert.equal(frame.overflow, 'hidden', `${reader.id}: figure ${frame.index + 1} does not cut off its rings`)
            for (const circle of frame.circles) {
                const where = `${reader.id}: ${circle.selector} in figure ${frame.index + 1}`
                assert.equal(circle.ring, '3px', `${where}: ring width`)
                assert.equal(circle.color, 'rgb(224, 36, 36)', `${where}: ring colour`)
                const inner = shrink(circle.outer, 3)
                if (circle.shape === 'pill') {
                    // A long part is outlined, with a gap between the outline and the part on every side.
                    for (const edge of ['left', 'top', 'right', 'bottom']) {
                        const sign = edge === 'left' || edge === 'top' ? 1 : -1
                        assert.ok(sign * (circle.part[edge] - inner[edge]) >= 5.5, `${where}: ${edge}`)
                    }
                } else {
                    // A compact part's corners all lie inside the ellipse, at the image's edge too.
                    const cx = (inner.left + inner.right) / 2
                    const cy = (inner.top + inner.bottom) / 2
                    const a = (inner.right - inner.left) / 2
                    const b = (inner.bottom - inner.top) / 2
                    for (const x of [circle.part.left, circle.part.right]) {
                        for (const y of [circle.part.top, circle.part.bottom]) {
                            assert.ok(((x - cx) / a) ** 2 + ((y - cy) / b) ** 2 < 1, `${where}: corner outside`)
                        }
                    }
                }
            }
        }
        const shapes = Object.fromEntries(layout.frames[0].circles.map((circle) => [circle.selector, circle.shape]))
        assert.deepEqual(shapes, { '.icon': 'ellipse', '.button': 'ellipse', '.row': 'pill', '.edge': 'ellipse' })
        const edge = layout.frames[0].circles.find((circle) => circle.selector === '.edge')
        assert.ok(edge.outer.right > layout.frames[0].image.right, `${reader.id}: the ring at the edge is squeezed in`)

        // The comparison's viewport filter leaves the explanation's figures alone.
        await page.locator('.toolbar [data-filter="desktop"]').click()
        assert.equal(await page.locator('[data-viewport="mobile"]').isVisible(), false)
        const shown = await page
            .locator('.figure-frame img')
            .evaluateAll((all) => all.filter((img) => img.checkVisibility()))
        assert.equal(shown.length, 2)
        await page.close()
    })
}

/** Runs in the report page: the order of its parts and, for each figure, its image, circles and circled parts. */
function measure({ sizes, parts }) {
    const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
    const order = [...document.querySelectorAll('.part h2, .comparison-title, .toolbar')]
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
        .map((element) => (element.classList.contains('toolbar') ? 'toolbar' : element.textContent))
    const frames = [...document.querySelectorAll('.figure-frame')].map((frame, index) => {
        const r = frame.getBoundingClientRect()
        const image = {
            left: r.left + frame.clientLeft,
            top: r.top + frame.clientTop,
            right: r.left + frame.clientLeft + frame.clientWidth,
            bottom: r.top + frame.clientTop + frame.clientHeight,
        }
        const [width, height] = sizes[index]
        const sx = frame.clientWidth / width
        const sy = frame.clientHeight / height
        const circles = [...frame.querySelectorAll('.circle')].map((circle, n) => {
            const part = parts[index][n]
            const style = getComputedStyle(circle)
            return {
                selector: part.selector,
                shape: circle.classList.contains('pill') ? 'pill' : 'ellipse',
                ring: style.borderTopWidth,
                color: style.borderTopColor,
                outer: box(circle.getBoundingClientRect()),
                part: {
                    left: image.left + part.x * sx,
                    top: image.top + part.y * sy,
                    right: image.left + (part.x + part.width) * sx,
                    bottom: image.top + (part.y + part.height) * sy,
                },
            }
        })
        return { index, image, overflow: getComputedStyle(frame).overflow, circles }
    })
    return {
        order,
        frames,
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
    }
}

function shrink(r, by) {
    return { left: r.left + by, top: r.top + by, right: r.right - by, bottom: r.bottom - by }
}
