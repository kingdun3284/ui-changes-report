import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { renderReport } from '../lib/page.mjs'
import { VIEWPORTS } from '../lib/viewports.mjs'

const images = Object.fromEntries(
    VIEWPORTS.map(({ id, width, height }) => [
        id,
        {
            src: 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E',
            width,
            height,
            annotations: [{ n: 1, rects: [{ x: 0, y: 0, width, height }] }],
        },
    ]),
)
const report = {
    title: 'Order <script>alert(1)</script>',
    type: 'implementation',
    screens: [
        {
            title: 'Orders & <tags>',
            id: 'orders',
            states: Array.from({ length: 20 }, (_, i) => ({
                id: 's' + i,
                title: 'State ' + (i + 1),
                changes: [{ description: 'Added button' }],
                after: images,
                before: i === 0 ? images : undefined,
                deviation: 'Adjusted spacing for narrow screens.',
            })),
        },
    ],
}

test('safe titles and implementation-only deviation', () => {
    const html = renderReport(report)
    assert.ok(!html.includes('<script>alert'))
    assert.match(html, /Adjusted spacing/)
    assert.doesNotMatch(renderReport({ ...report, type: 'proposal' }), /Adjusted spacing/)
})

test('review twenty states with search, device switching, highlights and zoom', async (t) => {
    const browser = await chromium.launch()
    t.after(() => browser.close())
    for (const width of [375, 803, 1366]) {
        const page = await browser.newPage({ viewport: { width, height: 800 } })
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.setDefaultTimeout(3000)
        await page.setContent(renderReport(report))
        assert.deepEqual(errors, [])
        const bar = await page.locator('.bar').boundingBox()
        assert.deepEqual(bar, { x: 0, y: 0, width, height: 48 })
        await page.click('#pick')
        await page.fill('#find', 'State 20')
        await page.keyboard.press('Enter')
        assert.equal(await page.textContent('#counter'), '20 / 20')
        if (width < 680) await page.selectOption('#device', '1440')
        else await page.click('[data-w="1440"]')
        assert.equal(await page.textContent('#counter'), '20 / 20')
        assert.equal((await page.locator('.bar').boundingBox()).y, 0)
        await page.click('#back')
        assert.equal(await page.textContent('#counter'), '19 / 20')
        await page.click('#forward')
        await page.locator('article:last-of-type .frame:visible').click()
        assert.equal(await page.isVisible('#prev'), false)
        await page.click('#scale')
        const chip = await page.locator('.viewer .chip').boundingBox()
        assert.ok(chip.x >= 0 && chip.x + chip.width <= width)
        await page.click('#hide')
        assert.equal(await page.isVisible('.viewer .box'), false)
        await page.keyboard.press('Escape')
        await page.click('#marks')
        await page.click('#pick')
        await page.fill('#find', '01')
        await page.keyboard.press('Enter')
        await page.locator('article:first-of-type .expand:visible').first().click()
        await page.click('#next')
        assert.equal(await page.isVisible('.viewer .after .box'), true)
        assert.deepEqual(errors, [])
        await page.close()
    }
})
