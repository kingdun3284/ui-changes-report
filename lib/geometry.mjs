// Highlight boxes are measured in CSS pixels of the captured page and drawn as HTML overlays positioned in percent of
// the image, so they scale with the image at any display width and never alter the screenshot itself.

/**
 * Turns an element's client rect, measured while the page is scrolled to (scrollX, scrollY), into a rect in the
 * coordinates of the screenshot: the whole document for a full-page capture, the viewport otherwise. Returns undefined
 * for an element with no visible area inside the image.
 */
export function imageRect(clientRect, { scrollX, scrollY, fullPage, imageWidth, imageHeight }) {
    const offsetX = fullPage ? scrollX : 0
    const offsetY = fullPage ? scrollY : 0
    const left = clamp(clientRect.x + offsetX, 0, imageWidth)
    const top = clamp(clientRect.y + offsetY, 0, imageHeight)
    const right = clamp(clientRect.x + offsetX + clientRect.width, 0, imageWidth)
    const bottom = clamp(clientRect.y + offsetY + clientRect.height, 0, imageHeight)
    if (right - left < 1 || bottom - top < 1) return undefined
    return { x: round(left), y: round(top), width: round(right - left), height: round(bottom - top) }
}

/** The distance of each edge of a rect from the same edge of an image of the given CSS size, in CSS percentages. */
export function percentBox(rect, imageWidth, imageHeight) {
    const percent = (value, total) => `${round((value / total) * 100, 4)}%`
    return {
        left: percent(rect.x, imageWidth),
        top: percent(rect.y, imageHeight),
        right: percent(imageWidth - rect.x - rect.width, imageWidth),
        bottom: percent(imageHeight - rect.y - rect.height, imageHeight),
    }
}

/** Width and height in pixels of a PNG or JPEG image. */
export function imagePixelSize(buffer) {
    if (buffer.length >= 24 && buffer.readUInt32BE(0) === 0x89504e47) {
        return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
    }
    if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
        let offset = 2
        while (offset + 9 < buffer.length) {
            if (buffer[offset] !== 0xff) throw new Error('Malformed JPEG')
            const marker = buffer[offset + 1]
            const length = buffer.readUInt16BE(offset + 2)
            // Start-of-frame markers carry the dimensions; C4, C8 and CC share the range but are not frames.
            if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
                return { width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) }
            }
            offset += 2 + length
        }
    }
    throw new Error('Unsupported image format; expected PNG or JPEG')
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max)
}

function round(value, digits = 2) {
    const factor = 10 ** digits
    return Math.round(value * factor) / factor
}
