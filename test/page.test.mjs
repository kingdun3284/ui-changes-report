import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chipOffsets, pageTitle, renderReport } from '../lib/page.mjs'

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
    assert.match(html, /class="box" style="left:0%;top:25%;width:100%;height:10%"><span class="chip">1<\/span>/)
    assert.match(html, /Gap &lt;wider&gt;/)
    assert.match(html, /aaaaaaaaaa \+ uncommitted changes/)
})

test('the title is a short name without the explanation after a dash or colon', () => {
    assert.equal(pageTitle('Booking link spacing: wider gaps'), 'Booking link spacing')
    assert.equal(pageTitle('Patient list — new create button label'), 'Patient list')
    assert.equal(pageTitle('One two three four five six'), 'One two three four')
    assert.equal(pageTitle('首頁捷徑間距：加大'), '首頁捷徑間距')
})

test('chips of boxes that start at the same corner sit side by side', () => {
    const offsets = chipOffsets(
        side('x', [
            { n: 1, rects: [{ x: 16, y: 112, width: 100, height: 36 }] },
            { n: 2, rects: [{ x: 16, y: 112, width: 343, height: 96 }] },
            { n: 3, rects: [{ x: 200, y: 400, width: 10, height: 10 }] },
        ]),
    )
    assert.deepEqual(
        [...offsets],
        [
            [1, 0],
            [2, 1],
            [3, 0],
        ],
    )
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
