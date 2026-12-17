import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { renderReport } from '../lib/page.mjs'
import { serve } from '../lib/server.mjs'
import { VIEWPORTS } from '../lib/viewports.mjs'

// With Playwright's Chromium: a report of a page whose highlighted elements sit where boxes and numbers are hardest to
// place, read on a phone, a tablet and a desktop. The page has a card in the top-left corner with a button at nearly
// the same corner, two adjacent full-width rows, an element at the right edge, one in the middle, one right after a
// label, and one with a line of text just below it.

const PAGE = `<!doctype html><meta charset="utf-8"><style>
body { margin: 0; font: 14px/1.4 sans-serif; }
.card { position: absolute; left: 0; top: 0; width: 40%; height: 120px; background: #e8ecff; }
.card button { position: absolute; left: 6px; top: 6px; }
.row { position: absolute; left: 0; right: 0; height: 24px; background: #e8f6e8; }
.edge { position: absolute; right: 0; top: 300px; width: 25%; height: 40px; background: #fde8e8; }
.middle { position: absolute; left: 40%; top: 420px; width: 20%; height: 30px; background: #fdf6d8; }
.label-row { position: absolute; left: 10%; top: 560px; }
.tight { position: absolute; left: 10%; top: 640px; width: 30%; height: 20px; background: #f0f0f0; }
.below-tight { position: absolute; left: 10%; top: 661px; font: 14px/1 sans-serif; }
</style>
<div class="card"><button>Order</button></div>
<div class="row" style="top: 160px">未指定供應商：1 項自行購買</div>
<div class="row" style="top: 186px">仁和藥行 PO-0003-1</div>
<div class="edge">Edge</div>
<div class="middle">Middle</div>
<div class="label-row"><span>Supplier name:</span><span class="labelled">仁和藥行</span></div>
<div class="tight">Tight</div>
<div class="below-tight">Next line of text, just below</div>`
const SELECTORS = ['.card', '.card button', '.row', '.edge', '.middle', '.labelled', '.tight']
const READERS = [
    { id: 'phone', width: 375, height: 812 },
    { id: 'tablet', width: 768, height: 1024 },
    { id: 'desktop', width: 1440, height: 900 },
]

let browser
let report

before(async () => {
    browser = await chromium.launch()
    const dir = await mkdtemp(join(tmpdir(), 'ucr-layout-'))
    await mkdir(join(dir, 'images'))
    const captures = {}
    for (const viewport of VIEWPORTS) {
        const context = await browser.newContext({
            viewport: { width: viewport.width, height: viewport.height },
            deviceScaleFactor: viewport.deviceScaleFactor,
        })
        const page = await context.newPage()
        await page.setContent(PAGE)
        const highlights = []
        for (const [index, selector] of SELECTORS.entries()) {
            const rects = await page.locator(selector).evaluateAll((elements) =>
                elements.map((element) => {
                    const r = element.getBoundingClientRect()
                    return { x: r.x, y: r.y, width: r.width, height: r.height }
                }),
            )
            highlights.push({ n: index + 1, rects })
        }
        const image = `images/${viewport.id}.png`
        await writeFile(join(dir, image), await page.screenshot())
        await context.close()
        captures[viewport.id] = { src: image, width: viewport.width, height: viewport.height, annotations: highlights }
    }
    const manifest = {
        title: 'Layout',
        type: 'proposal',
        screens: [
            {
                id: 'test',
                title: 'Tests',
                states: [
                    {
                        id: 'layout',
                        title: 'Layout',
                        changes: SELECTORS.map((description) => ({ description })),
                        before: captures,
                        after: captures,
                    },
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
    test(`on a ${reader.id}, boxes and numbers leave what they mark uncovered`, async () => {
        const page = await browser.newPage({ viewport: { width: reader.width, height: reader.height } })
        await page.goto(report.url)
        // Boxes and numbers are fitted again once each screenshot has loaded.
        await page.evaluate(() => document.querySelectorAll('img').forEach((img) => (img.loading = 'eager')))
        await page.waitForFunction(() => [...document.images].every((img) => img.complete && img.naturalWidth))
        const layouts = []
        for (const { width } of VIEWPORTS) {
            await page.evaluate((w) => document.querySelector('[data-w="' + w + '"]').click(), width)
            await page.waitForFunction(() =>
                [...document.querySelectorAll('.grid:not([hidden]) .box .chip')].every((chip) => chip.dataset.spot),
            )
            const layout = await page.evaluate(measure)
            assert.equal(layout.frames.length, 2)
            layouts.push(layout)
        }
        await page.close()

        for (const layout of layouts) {
            assert.equal(layout.scrollWidth, layout.clientWidth, 'the page scrolls sideways')
            for (const frame of layout.frames) {
                const where = `${frame.label} at ${frame.viewport}`
                const gaps = (box) =>
                    Object.fromEntries(
                        ['left', 'top', 'right', 'bottom'].map((edge) => {
                            const sign = edge === 'left' || edge === 'top' ? 1 : -1
                            return [
                                edge,
                                {
                                    room: sign * (box.element[edge] - frame.image[edge]),
                                    gap: sign * (box.element[edge] - box.outer[edge]),
                                },
                            ]
                        }),
                    )
                for (const box of frame.boxes) {
                    // The 1.5px line never enters its element on a side not cut off at the image's edge.
                    for (const [edge, { room, gap }] of Object.entries(gaps(box))) {
                        if (room >= 1.5)
                            assert.ok(gap >= 1, `${where}: box ${box.n ?? ''} enters its element on the ${edge}`)
                    }
                }
                const boxOf = (n) => frame.boxes.find((box) => box.n === n)
                // Around plain background the line keeps its full 3px gap; next to text it moves in.
                for (const n of [4, 5]) {
                    for (const [edge, { room, gap }] of Object.entries(gaps(boxOf(n)))) {
                        if (room >= 4.5) assert.ok(gap >= 4, `${where}: box ${n} lost its gap on the ${edge}`)
                    }
                }
                const tight = gaps(boxOf(7))
                assert.ok(tight.top.gap >= 4, `${where}: box 7 lost its gap above`)
                assert.ok(tight.bottom.gap < tight.top.gap - 1, `${where}: box 7 kept its gap over the text below`)
                const chips = frame.boxes.filter((box) => box.chip)
                for (const box of chips) {
                    const label = `${where}: number ${box.n} (${box.chip.spot})`
                    assert.ok(box.chip.left >= 0 && box.chip.right <= layout.clientWidth, `${label} is cut off`)
                    for (const other of frame.boxes) {
                        if (other === box || contains(other.element, box.element)) continue
                        assert.ok(
                            !overlaps(box.chip, other.outer),
                            `${label} covers box ${other.n ?? 'of a further match'}`,
                        )
                    }
                    for (const other of chips) {
                        if (other !== box)
                            assert.ok(!overlaps(box.chip, other.chip), `${label} covers number ${other.n}`)
                    }
                    for (const other of layout.frames) {
                        if (other !== frame)
                            assert.ok(!overlaps(box.chip, other.outer), `${label} covers another image`)
                    }
                    assert.equal(
                        box.chip.height,
                        layout.noteChipHeight,
                        `${label} differs from the numbers in the notes`,
                    )
                }
                const spot = (n) => chips.find((box) => box.n === n).chip.spot
                // In the corner, the number cannot go left or above; in the middle and at the right edge it goes left.
                assert.ok(!['left', 'above'].includes(spot(1)), `${where}: the corner card's number is ${spot(1)}`)
                assert.equal(spot(4), 'left', `${where}: the right edge element's number`)
                assert.equal(spot(5), 'left', `${where}: the middle element's number`)
                // Left of the labelled element is its label, so its number goes elsewhere.
                assert.notEqual(spot(6), 'left', `${where}: the labelled element's number covers the label`)
            }
        }
    })
}

/** Runs in the report page: the image, boxes, elements and numbers of every frame, in page pixels. */
function measure() {
    const plain = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, height: r.height })
    const frames = [...document.querySelectorAll('.grid:not([hidden]) .frame')].map((frame) => {
        const r = frame.getBoundingClientRect()
        const image = {
            left: r.left + frame.clientLeft,
            top: r.top + frame.clientTop,
            right: r.left + frame.clientLeft + frame.clientWidth,
            bottom: r.top + frame.clientTop + frame.clientHeight,
        }
        const width = image.right - image.left
        const height = image.bottom - image.top
        const boxes = [...frame.querySelectorAll('.box')].map((box) => {
            const value = (name) => parseFloat(box.style.getPropertyValue(name)) / 100
            const chip = box.querySelector('.chip')
            return {
                n: chip ? Number(chip.textContent) : undefined,
                outer: plain(box.getBoundingClientRect()),
                element: {
                    left: image.left + value('--l') * width,
                    top: image.top + value('--t') * height,
                    right: image.right - value('--r') * width,
                    bottom: image.bottom - value('--b') * height,
                },
                chip: chip ? { ...plain(chip.getBoundingClientRect()), spot: chip.dataset.spot } : undefined,
            }
        })
        return {
            label: frame.dataset.label,
            viewport: frame.closest('.grid').dataset.width,
            outer: plain(r),
            image,
            boxes,
        }
    })
    return {
        frames,
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        noteChipHeight: document.querySelector('.note .chip').getBoundingClientRect().height,
    }
}

function overlaps(a, b) {
    return a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
}

function contains(a, b) {
    return a.left <= b.left + 0.5 && a.top <= b.top + 0.5 && a.right >= b.right - 0.5 && a.bottom >= b.bottom - 0.5
}
