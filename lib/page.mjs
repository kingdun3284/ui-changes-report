import { readFileSync } from 'node:fs'
import { percentBox } from './geometry.mjs'
import { VIEWPORTS } from './viewports.mjs'
import { wrapPage } from './server.mjs'

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
const css = read('report.css'),
    controls = read('controls.html')
        .replace('<!-- devices -->', VIEWPORTS.map((v) => `<button data-w="${v.width}">${v.label}</button>`).join(''))
        .replace('<!-- options -->', VIEWPORTS.map((v) => `<option value="${v.width}">${v.label}</option>`).join('')),
    script = read('report.js')
const escape = (text) =>
    text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const paragraph = (text) => (text ? `<p>${escape(text)}</p>` : '')

function card(image, side, label) {
    const { src, width, height, annotations } = image
    const boxes = annotations
        .flatMap(({ n, rects }) =>
            rects.map((rect, index) => {
                const { left, right, top, bottom } = percentBox(rect, width, height)
                return `<span class="box" style="--l:${left};--t:${top};--r:${right};--b:${bottom}">${index ? '' : `<span class="chip">${n}</span>`}</span>`
            }),
        )
        .join('')
    return `<div><div class="cap">${label}<button class="push expand" aria-label="Zoom ${label}">⤢</button></div>
 <button class="frame ${side}" data-label="${label}" aria-label="Enlarge ${label}">
 <img loading="lazy" width="${width}" height="${height}" src="${escape(src)}" alt="${label} screenshot">${boxes}</button></div>`
}

function needsGutter(image) {
    return image?.annotations.some(({ rects }) => rects[0].x < image.width * 0.1)
}

function section(screen, state, index, proposal) {
    const notes = state.changes
        .map(({ description }, i) => `<div class="note"><span class="chip">${i + 1}</span>${escape(description)}</div>`)
        .join('')
    const viewports = screen.viewports?.map((id) => VIEWPORTS.find((v) => v.id === id)) ?? VIEWPORTS
    const grids = viewports.map(
        ({ id, width }, i) => `<div class="grid${needsGutter(state.before?.[id]) || needsGutter(state.after[id]) ? ' edge' : ''}${state.before ? '' : ' solo'}" data-width="${width}" style="--one:${width}px;--pair:${2 * width + 18}px" ${i ? 'hidden' : ''}>
 ${state.before ? card(state.before[id], 'before', 'Before') : ''}
 ${card(state.after[id], 'after', proposal ? 'Proposed' : 'After')}</div>`,
    ).join('')
    const group = escape(screen.title)
    return `<article id="state-${screen.id}_${state.id}" data-group="${group}">
 <div class="row"><span class="num">${String(index).padStart(2, '0')} · ${group}</span><h2>${escape(state.title)}</h2>
 ${state.before ? '' : '<span class="tag">New state</span>'}</div>
 ${paragraph(state.description)}
 ${!proposal && state.deviation ? `<p><strong>Change from proposal</strong> · ${escape(state.deviation)}</p>` : ''}
 ${notes}${grids}</article>`
}
export function renderReport(report) {
    const proposal = report.type === 'proposal'
    const kind = proposal ? 'Design proposal' : 'Implementation report'
    let index = 0
    const sections = report.screens
        .flatMap((screen) => screen.states.map((state) => section(screen, state, ++index, proposal)))
        .join('\n')
    return wrapPage(`<title>${escape(report.title)} · ${kind}</title>
 <style>${css}</style>${controls}
 <main><div class="intro"><div class="kind">${kind}</div><h1>${escape(report.title)}</h1>
 ${paragraph(report.summary)}${report.behind ? `<p class="warning">Branch behind ${escape(report.baseRef)} by ${report.behind} commits. Comparisons may include unrelated changes.</p>` : ''}</div>
 ${sections}</main><script>${script}</script></html>`)
}
