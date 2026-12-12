import assert from 'node:assert/strict'
import { test } from 'node:test'
import { circleBox, pageTitle, renderReport, ringShowing } from '../lib/page.mjs'

const side = (image, highlights) => ({ image, width: 375, height: 812, highlights })
const manifest = {
    title: 'Booking link spacing: wider gaps on home',
    capturedAt: '2026-01-02T03:04:05Z',
    branch: 'feat/x',
    branchCommit: 'a'.repeat(40),
    branchDirty: true,
    baseRef: 'origin/main',
    baseCommit: 'b'.repeat(40),
    viewports: [{ id: 'mobile', label: 'Mobile', width: 375, height: 812, deviceScaleFactor: 2 }],
    shots: [
        {
            name: 'home',
            app: 'staff',
            path: '/home',
            highlights: [{ n: 1, selector: '.a', note: 'Gap <wider>' }],
            captures: [
                {
                    viewport: 'mobile',
                    before: side('images/home-mobile-before.png', []),
                    after: side('images/home-mobile-after.png', [
                        { n: 1, rects: [{ x: 0, y: 203, width: 375, height: 81.2 }] },
                    ]),
                },
            ],
        },
    ],
}

test('the page is content only and starts with its title', () => {
    const html = renderReport(manifest)
    assert.match(
        html,
        /^<title>Booking link spacing<\/title>\n<meta name="claude:viewport-fit-sides" content="cover">\n<style>/,
    )
    assert.doesNotMatch(html, /<!doctype|<\/?(html|head|body)[\s>]/i)
})

test('colours are tokens on :root, redefined for both ways of choosing dark mode', () => {
    const html = renderReport(manifest)
    assert.match(html, /\n:root \{\n\s+--bg:/)
    assert.match(
        html,
        /@media \(prefers-color-scheme: dark\) \{\n\s+:root:not\(\[data-theme="light"\]\) \{[^}]*color-scheme: dark;/,
    )
    assert.match(html, /:root\[data-theme="dark"\] \{[^}]*color-scheme: dark;/)
    assert.match(html, /body \{[^}]*background: var\(--bg\);/)
    assert.match(html, /padding-left: max\(16px, env\(safe-area-inset-left, 0px\)\);/)
    assert.match(html, /padding-right: max\(16px, env\(safe-area-inset-right, 0px\)\);/)
})

test('images are referenced by relative path with boxes as overlays in percent', () => {
    const html = renderReport(manifest)
    assert.match(html, /<img src="images\/home-mobile-after\.png"/)
    assert.doesNotMatch(html, /data:image/)
    assert.match(html, /class="box" style="--l:0%;--t:25%;--r:0%;--b:65%"><span class="chip">1<\/span>/)
    assert.match(html, /Gap &lt;wider&gt;/)
    assert.match(html, /aaaaaaaaaa \+ uncommitted changes/)
})

test('the title is a short name without the explanation after a dash or colon', () => {
    assert.equal(pageTitle('Booking link spacing: wider gaps'), 'Booking link spacing')
    assert.equal(pageTitle('Patient list — new create button label'), 'Patient list')
    assert.equal(pageTitle('One two three four five six'), 'One two three four')
    assert.equal(pageTitle('首頁捷徑間距：加大'), '首頁捷徑間距')
})

test('a branch behind the base is called out', () => {
    assert.doesNotMatch(renderReport({ ...manifest, behind: 0 }), /class="warning"/)
    assert.match(
        renderReport({ ...manifest, behind: 2 }),
        /class="warning"[^>]*><strong>Branch is behind\.<\/strong> feat\/x is 2 commits behind origin\/main/,
    )
})

test('a before side opened at another path names that path', () => {
    assert.doesNotMatch(renderReport(manifest), /before at/)
    const html = renderReport({ ...manifest, shots: [{ ...manifest.shots[0], beforePath: '/orders/31' }] })
    assert.match(html, /<code>\/home<\/code> · before at <code>\/orders\/31<\/code>/)
})

test('a declared new screen shows its reason in place of the before screenshot', () => {
    const capture = manifest.shots[0].captures[0]
    const html = renderReport({
        ...manifest,
        shots: [
            {
                ...manifest.shots[0],
                newScreen: '舊版沒有這個畫面：<庫存警示>是新功能。',
                captures: [{ viewport: capture.viewport, after: capture.after }],
            },
        ],
    })
    assert.match(
        html,
        /<figure class="side before">\s*<figcaption>Before<\/figcaption>\s*<div class="new-screen"><p><strong>New screen: <code>origin\/main<\/code> has no equivalent\.<\/strong><\/p><p>舊版沒有這個畫面：&lt;庫存警示&gt;是新功能。<\/p><\/div>/,
    )
    assert.doesNotMatch(html, /home-mobile-before/)
    assert.match(html, /<img src="images\/home-mobile-after\.png"/)
})

const figure = (image, caption, rects) => ({
    app: 'staff',
    path: '/orders/31',
    viewport: 'desktop',
    caption,
    image,
    width: 1440,
    height: 900,
    circles: [{ n: 1, selector: '.x', rects }],
})
const explained = {
    ...manifest,
    explanation: {
        today: {
            title: '現在怎樣運作',
            figures: [
                figure('images/explanation-today-1.png', '按<眼睛>後一直轉圈。', [
                    { x: 700, y: 430, width: 40, height: 40 },
                ]),
            ],
        },
        changes: {
            title: '會改成怎樣',
            text: '眼睛只給看得到病人的職員。',
            figures: [
                figure('images/explanation-changes-1.png', '沒有眼睛的列。', [
                    { x: 0, y: 450, width: 1440, height: 45 },
                ]),
            ],
        },
        affected: { title: '誰受影響', text: '只看自己病人的醫師。' },
        comparison: { title: '逐頁對照' },
    },
}

test('a report without an explanation has neither its markup nor its style', () => {
    assert.doesNotMatch(renderReport(manifest), /explanation|comparison-title|circle/)
})

test('the explanation opens the report, in order, before the comparison and its toolbar', () => {
    const html = renderReport(explained)
    const order = [
        '</header>',
        '<h2>現在怎樣運作</h2>',
        'src="images/explanation-today-1.png"',
        '<figcaption>按&lt;眼睛&gt;後一直轉圈。</figcaption>',
        '<h2>會改成怎樣</h2>',
        '<p>眼睛只給看得到病人的職員。</p>',
        'src="images/explanation-changes-1.png"',
        '<h2>誰受影響</h2>',
        '<p>只看自己病人的醫師。</p>',
        '<h2 class="comparison-title">逐頁對照</h2>',
        '<nav class="toolbar"',
        'src="images/home-mobile-before.png"',
    ]
    const at = order.map((part) => html.indexOf(part))
    order.forEach((part, i) => assert.ok(at[i] > -1, `missing: ${part}`))
    assert.deepEqual(
        at,
        [...at].sort((a, b) => a - b),
        'out of order',
    )
    assert.match(html, /<span class="circle ellipse" style="--l:[\d.]+%;--t:[\d.]+%;--r:[\d.]+%;--b:[\d.]+%"><\/span>/)
    assert.match(html, /<span class="circle pill" style="--l:0%;--t:50%;--r:0%;--b:45%"><\/span>/)
    assert.match(html, /--circle: #e02424;/)
})

test('a circle is an ellipse through the corners of a compact part and an outline with round ends around a long one', () => {
    const part = { x: 100, y: 100, width: 40, height: 20 }
    const ellipse = circleBox(part, 1000, 500)
    assert.equal(ellipse.shape, 'ellipse')
    const share = (value) => Number.parseFloat(value) / 100
    const left = share(ellipse.left) * 1000
    const top = share(ellipse.top) * 500
    const a = ((1 - share(ellipse.left) - share(ellipse.right)) * 1000) / 2
    const b = ((1 - share(ellipse.top) - share(ellipse.bottom)) * 500) / 2
    // Centred on the part, with each corner of the part on the ellipse.
    assert.ok(Math.abs(left + a - 120) < 0.01 && Math.abs(top + b - 110) < 0.01)
    assert.ok(Math.abs((20 / a) ** 2 + (10 / b) ** 2 - 1) < 0.001)
    assert.equal(circleBox({ x: 0, y: 0, width: 30, height: 10 }, 100, 100).shape, 'ellipse')
    assert.deepEqual(circleBox({ x: 0, y: 100, width: 1000, height: 40 }, 1000, 500), {
        shape: 'pill',
        left: '0%',
        top: '20%',
        right: '0%',
        bottom: '72%',
    })
    assert.equal(circleBox({ x: 0, y: 0, width: 10, height: 31 }, 100, 100).shape, 'pill')
})

test('a ring around a part that fills most of the image falls mostly outside it', () => {
    const showing = (rect) => ringShowing(rect, 375, 812)
    assert.equal(showing({ x: 160, y: 400, width: 40, height: 30 }), 1)
    // A list row across the screen keeps its long sides inside.
    assert.ok(showing({ x: 0, y: 400, width: 375, height: 40 }) > 0.85)
    // A full-width card keeps the tops and bottoms of its ellipse.
    const card = showing({ x: 0, y: 256, width: 375, height: 300 })
    assert.ok(card > 0.45 && card < 0.55, `${card}`)
    // A screen-filling list leaves only slivers, and the whole screen nothing.
    assert.ok(showing({ x: 0, y: 56, width: 375, height: 700 }) < 0.15)
    assert.equal(showing({ x: 0, y: 0, width: 375, height: 812 }), 0)
})
