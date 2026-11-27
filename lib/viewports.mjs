// Each width lands in a different layout band of a typical responsive app (phone, tablet, desktop). Mobile and tablet
// are captured at 2x so text stays legible when the image is shown at its CSS size; desktop is already wide enough.
export const VIEWPORTS = [
    { id: 'mobile', label: 'Mobile', width: 375, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    { id: 'tablet', label: 'Tablet', width: 768, height: 1024, deviceScaleFactor: 2, isMobile: false, hasTouch: false },
    {
        id: 'desktop',
        label: 'Desktop',
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        isMobile: false,
        hasTouch: false,
    },
]

export const VIEWPORT_IDS = VIEWPORTS.map((viewport) => viewport.id)

export function viewportById(id) {
    const viewport = VIEWPORTS.find((candidate) => candidate.id === id)
    if (!viewport) throw new Error(`Unknown viewport "${id}". Use one of: ${VIEWPORT_IDS.join(', ')}.`)
    return viewport
}
