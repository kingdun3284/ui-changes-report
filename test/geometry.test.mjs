import assert from 'node:assert/strict'
import { test } from 'node:test'
import { imagePixelSize, imageRect, percentBox } from '../lib/geometry.mjs'

test('a full-page capture adds the scroll offset to the client rect', () => {
    const rect = imageRect(
        { x: 10, y: 20, width: 100, height: 30 },
        { scrollX: 0, scrollY: 500, fullPage: true, imageWidth: 375, imageHeight: 2000 },
    )
    assert.deepEqual(rect, { x: 10, y: 520, width: 100, height: 30 })
})

test('a viewport capture uses the client rect and clips it to the image', () => {
    const rect = imageRect(
        { x: 300, y: -10, width: 200, height: 40 },
        { scrollX: 0, scrollY: 500, fullPage: false, imageWidth: 375, imageHeight: 812 },
    )
    assert.deepEqual(rect, { x: 300, y: 0, width: 75, height: 30 })
})

test('an element with no visible area in the image has no rect', () => {
    const options = { scrollX: 0, scrollY: 0, fullPage: false, imageWidth: 375, imageHeight: 812 }
    assert.equal(imageRect({ x: 10, y: 10, width: 0, height: 0 }, options), undefined)
    assert.equal(imageRect({ x: 400, y: 10, width: 50, height: 50 }, options), undefined)
})

test('boxes are placed in percent of the image so they scale with it', () => {
    assert.deepEqual(percentBox({ x: 375, y: 203, width: 75, height: 406 }, 750, 812), {
        left: '50%',
        top: '25%',
        right: '40%',
        bottom: '25%',
    })
})

test('reads the pixel size of PNG and JPEG images', () => {
    const png = Buffer.alloc(24)
    png.writeUInt32BE(0x89504e47, 0)
    png.writeUInt32BE(750, 16)
    png.writeUInt32BE(1624, 20)
    assert.deepEqual(imagePixelSize(png), { width: 750, height: 1624 })
    // SOI, an APP0 segment, then a baseline SOF0 frame header with height 900 and width 1440.
    const jpeg = Buffer.from([
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x84, 0x05, 0xa0, 0x03,
    ])
    assert.deepEqual(imagePixelSize(jpeg), { width: 1440, height: 900 })
})
