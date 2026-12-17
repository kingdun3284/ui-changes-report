const $ = (s) => document.querySelector(s),
    all = (s) => [...document.querySelectorAll(s)],
    d = $('dialog')
const items = all('article').map((el) => [el.dataset.group, el.querySelector('h2').textContent])
const escapeText = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const devices = all('#device option')
const tabs = all('[data-w]')
let preferredWidth,
    key,
    large = false

function render() {
    for (const section of sections) {
        const grids = [...section.querySelectorAll('.grid')]
        const active = grids.find((grid) => grid.dataset.width === preferredWidth) ?? grids[0]
        for (const grid of grids) grid.hidden = grid !== active
    }
    sync()
}

function syncDevices(section) {
    const grids = [...section.querySelectorAll('.grid')]
    const width = grids.find((grid) => !grid.hidden).dataset.width
    const picker = $('#device')
    const widths = grids.map((grid) => grid.dataset.width)
    // Keep keyboard focus when switching devices within the same list.
    if (picker.length !== widths.length || widths.some((w, i) => picker.options[i].value !== w)) {
        picker.replaceChildren(...widths.map((w) => devices.find((option) => option.value === w)))
        $('.tabs').replaceChildren(...widths.map((w) => tabs.find((tab) => tab.dataset.w === w)))
    }
    picker.value = width
    $('#selectedDevice').textContent = picker.selectedOptions[0].textContent
    tabs.forEach((button) => {
        button.setAttribute('aria-pressed', button.dataset.w === width)
    })
}
function show(side) {
    const button = key.querySelector('.' + side)
    const frame = document.createElement('div')
    frame.className = button.className
    frame.innerHTML = button.innerHTML
    const img = frame.querySelector('img')
    img.loading = 'eager'
    const width = +img.getAttribute('width'),
        height = +img.getAttribute('height')
    frame.style.width = large ? width + 'px' : 'min(100%,' + width + 'px,' + (76 * width) / height + 'dvh)'
    $('#caption').textContent = key.closest('article').querySelector('h2').textContent
    for (const [id, n] of [
        ['prev', 'before'],
        ['next', 'after'],
    ]) {
        const el = $('#' + id)
        el.hidden = !key.querySelector('.before')
        el.setAttribute('aria-pressed', side === n)
    }
    $('#next').textContent = key.querySelector('.after').dataset.label
    $('#scale').textContent = large ? 'Fit to window' : 'Actual size'
    const viewer = $('.viewer')
    viewer.replaceChildren(frame)
    if (!d.open) d.showModal()
    img.onload = () => place(frame)
    place(frame)
    const box = frame.querySelector('.box') || key.querySelector('.box')
    viewer.scrollLeft = viewer.scrollTop = 0
    if (large && box) {
        const x = (parseFloat(box.style.getPropertyValue('--l')) * width) / 100
        const right = width - (parseFloat(box.style.getPropertyValue('--r')) * width) / 100
        viewer.scrollLeft = Math.min(x - 28, (x + right - viewer.clientWidth) / 2)
        viewer.scrollTop = (parseFloat(box.style.getPropertyValue('--t')) * height) / 100 - viewer.clientHeight / 3
    }
}
$('main').onclick = (e) => {
    const button = e.target.closest('.frame') || e.target.closest('.expand')?.parentElement.nextElementSibling
    if (!button) return
    key = button.closest('.grid')
    show(button.classList.contains('before') ? 'before' : 'after')
}
const number = (i) => String(i + 1).padStart(2, '0')
const sections = all('article'),
    panel = $('#panel'),
    find = $('#find'),
    pick = $('#pick'),
    options = $('#options')
let selected = -1
function sync() {
    const offset = $('.bar').offsetHeight + 10
    document.body.style.setProperty('--offset', offset + 'px')
    const i = Math.max(
        0,
        sections.findLastIndex((el) => el.getBoundingClientRect().top <= offset + Math.min(120, innerHeight * 0.15)),
    )
    if (selected === i) return
    selected = i
    syncDevices(sections[i])
    $('#counter').textContent = number(i) + ' / ' + items.length
    $('#current').textContent = items[i][1]
    $('#back').disabled = i === 0
    $('#forward').disabled = i === items.length - 1
    if (!panel.hidden) list()
}
function closeList() {
    panel.hidden = true
    pick.setAttribute('aria-expanded', 'false')
}
function go(i) {
    if (!sections[i]) return
    closeList()
    sections[i].scrollIntoView()
    history.replaceState(null, '', '#' + sections[i].id)
    sync()
}
function list() {
    let last = '',
        html = ''
    items.forEach(([g, t], i) => {
        if (!(number(i) + ' ' + g + ' ' + t).toLowerCase().includes(find.value.trim().toLowerCase())) return
        if (g !== last) {
            html += '<small>' + escapeText(g) + '</small>'
            last = g
        }
        html +=
            '<button aria-current="' +
            (i === selected) +
            '" data-i="' +
            i +
            '"><span>' +
            number(i) +
            '</span>' +
            escapeText(t) +
            (i === selected ? '<i>✓</i>' : '') +
            '</button>'
    })
    options.innerHTML = html || '<small>No matching items</small>'
    options.scrollTop = 0
    if (!find.value) {
        const a = options.querySelector('[aria-current=true]')
        if (a) options.scrollTop = a.offsetTop - options.offsetTop - options.clientHeight * 0.45
    }
}
function fitPanel() {
    if (panel.hidden) return
    const v = window.visualViewport,
        h = v?.height ?? innerHeight
    options.style.maxHeight =
        Math.min(410, h * 0.55, Math.max(60, h + (v?.offsetTop ?? 0) - options.getBoundingClientRect().top - 20)) + 'px'
}
window.visualViewport?.addEventListener('resize', fitPanel)
window.addEventListener('resize', fitPanel)
pick.onclick = () => {
    if (!panel.hidden) return closeList()
    if (innerHeight - pick.getBoundingClientRect().bottom < 225) $('.bar').scrollIntoView()
    panel.hidden = false
    pick.setAttribute('aria-expanded', 'true')
    find.value = ''
    find.focus({ preventScroll: true })
    fitPanel()
    list()
}
find.oninput = list
find.onkeydown = (e) => {
    if (e.isComposing) return
    if (e.key === 'Enter') {
        e.preventDefault()
        options.querySelector('button')?.click()
    }
    if (e.key === 'ArrowDown') {
        e.preventDefault()
        options.querySelector('button')?.focus()
    }
}
options.onclick = (e) => {
    const el = e.target.closest('button')
    if (el) {
        pick.focus({ preventScroll: true })
        go(+el.dataset.i)
    }
}
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) {
        closeList()
        pick.focus({ preventScroll: true })
    }
})
document.addEventListener('click', (e) => {
    if (!e.target.closest('.jump')) closeList()
})
$('#back').onclick = () => go(selected - 1)
$('#forward').onclick = () => go(selected + 1)
tabs.forEach(
    (b) =>
        (b.onclick = () => {
            let i = selected,
                top = scrollY
            preferredWidth = b.dataset.w
            selected = -1
            render()
            if (top > 100) go(i)
        }),
)
$('#device').onchange = (e) => $('[data-w="' + e.target.value + '"]').click()
$('#marks').onchange = () => {
    document.body.classList.toggle('off', !$('#marks').checked)
    if ($('#marks').checked) all('.frame').forEach(place)
    $('#hide').textContent = $('#marks').checked ? 'Hide highlights' : 'Show highlights'
}
$('#hide').onclick = () => $('#marks').click()
$('#scale').onclick = () => {
    large = !large
    show($('.viewer .before') ? 'before' : 'after')
}
$('#exit').onclick = () => d.close()
d.onclose = () => (large = false)
$('#prev').onclick = () => show('before')
$('#next').onclick = () => show('after')
let lastWidth = innerWidth
onscroll = () => {
    if (lastWidth === innerWidth) sync()
}
onresize = () => {
    if (lastWidth !== innerWidth && scrollY > 100 && selected >= 0) sections[selected].scrollIntoView()
    lastWidth = innerWidth
    sync()
}
// Boxes and numbers are fitted to the screenshot under them, read once the image has loaded. Each side of a box keeps
// the largest gap, of 3, 2, 1 or 0 pixels, that leaves plain background between the element and the line's outer
// edge, so the line neither crosses nor takes in what is drawn next to the element; when none does, the side keeps
// the gap with the least drawn there. Each number goes at a place beside its box, the corners first and then the
// middles of the left and right sides and the far ends of the top and bottom, where it stays inside the image and
// clear of other numbers and of boxes other than those around its own: the first such place over plain background,
// else the one with the least drawn under it, else the left. Before the image can be read (still loading, or opened
// from a file) lines keep the full gap and numbers take the first place that fits. Comparisons allow half a pixel for
// subpixel layout.
const LINE = 1.5
const GAPS = [3, 2, 1, 0]
const PLAIN = 0.02
const spots = ['left', 'above', 'right', 'below', 'left-middle', 'right-middle', 'above-end', 'below-end']
const overlaps = (a, b) =>
    a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5
const contains = (a, b) =>
    a.left <= b.left + 0.5 && a.top <= b.top + 0.5 && a.right >= b.right - 0.5 && a.bottom >= b.bottom - 0.5
// A function giving how much of the screenshot under a rect, in page pixels, is drawn: the pixels clearly unlike the
// rect's most common colour, as a count and as a share. Undefined while the image cannot be read.
const reader = (img) => {
    if (!img.complete || !img.naturalWidth) return undefined
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    try {
        context.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1)
        context.getImageData(0, 0, 1, 1)
    } catch {
        return undefined
    }
    const at = img.getBoundingClientRect()
    const sx = img.naturalWidth / at.width
    const sy = img.naturalHeight / at.height
    return (r) => {
        const x = Math.max(0, Math.floor((r.left - at.left) * sx))
        const y = Math.max(0, Math.floor((r.top - at.top) * sy))
        const w = Math.min(img.naturalWidth, Math.ceil((r.right - at.left) * sx)) - x
        const h = Math.min(img.naturalHeight, Math.ceil((r.bottom - at.top) * sy)) - y
        if (w < 1 || h < 1) return { count: 0, share: 0 }
        canvas.width = w
        canvas.height = h
        context.drawImage(img, x, y, w, h, 0, 0, w, h)
        const data = context.getImageData(0, 0, w, h).data
        const counts = new Map()
        for (let i = 0; i < data.length; i += 4) {
            const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4)
            counts.set(key, (counts.get(key) || 0) + 1)
        }
        let mode = 0
        let most = 0
        counts.forEach((count, key) => {
            if (count > most) {
                most = count
                mode = key
            }
        })
        const red = (mode >> 8) * 16 + 8
        const green = ((mode >> 4) & 15) * 16 + 8
        const blue = (mode & 15) * 16 + 8
        let drawn = 0
        for (let i = 0; i < data.length; i += 4) {
            if (Math.abs(data[i] - red) + Math.abs(data[i + 1] - green) + Math.abs(data[i + 2] - blue) > 60) drawn++
        }
        return { count: drawn, share: drawn / (w * h) }
    }
}
// The first option over plain background, else the one with the least drawn under it.
const plainest = (options, drawn) => {
    if (!drawn || !options.length) return options[0]
    const scored = options.map((option) => ({ option, ...drawn(option.rect) }))
    const plain = scored.find((s) => s.share < PLAIN)
    return (plain || scored.reduce((a, b) => (b.count < a.count ? b : a))).option
}
const place = (frame) => {
    const outer = frame.getBoundingClientRect()
    if (!outer.width || !frame.querySelector('.box') || document.body.classList.contains('off')) return
    const width = frame.clientWidth
    const height = frame.clientHeight
    const left = outer.left + frame.clientLeft
    const top = outer.top + frame.clientTop
    const image = { left, top, right: left + width, bottom: top + height }
    const inside = (r) =>
        r.left >= image.left - 0.5 &&
        r.right <= image.right + 0.5 &&
        r.top >= image.top - 0.5 &&
        r.bottom <= image.bottom + 0.5
    const drawn = reader(frame.querySelector('img'))
    const boxes = [...frame.querySelectorAll('.box')]
    for (const box of boxes) {
        const share = (name) => parseFloat(box.style.getPropertyValue(name)) / 100
        const e = {
            left: left + share('--l') * width,
            top: top + share('--t') * height,
            right: image.right - share('--r') * width,
            bottom: image.bottom - share('--b') * height,
        }
        // What lies between the element and the line's outer edge on each side, for a gap g.
        const bands = {
            '--gl': (g) => ({ left: e.left - g - LINE, right: e.left, top: e.top, bottom: e.bottom }),
            '--gt': (g) => ({ left: e.left, right: e.right, top: e.top - g - LINE, bottom: e.top }),
            '--gr': (g) => ({ left: e.right, right: e.right + g + LINE, top: e.top, bottom: e.bottom }),
            '--gb': (g) => ({ left: e.left, right: e.right, top: e.bottom, bottom: e.bottom + g + LINE }),
        }
        for (const [name, band] of Object.entries(bands)) {
            const gap = plainest(
                GAPS.map((g) => ({ g, rect: band(g) })),
                drawn,
            ).g
            box.style.setProperty(name, gap + 'px')
        }
    }
    const rects = boxes.map((box) => box.getBoundingClientRect())
    const placed = []
    boxes.forEach((box, index) => {
        const chip = box.querySelector('.chip')
        if (!chip) return
        const others = rects.filter((r, i) => i !== index && !contains(r, rects[index]))
        const options = []
        for (const spot of spots) {
            chip.dataset.spot = spot
            const rect = chip.getBoundingClientRect()
            if (inside(rect) && !placed.some((p) => overlaps(p, rect)) && !others.some((o) => overlaps(o, rect))) {
                options.push({ spot, rect })
            }
        }
        const preferred = !drawn && options.find((option) => option.spot === 'above')
        chip.dataset.spot =
            (preferred || plainest(options, drawn))?.spot ?? (frame.closest('dialog') ? 'inside' : 'left')
        placed.push(chip.getBoundingClientRect())
    })
}
const observer = new ResizeObserver((entries) => entries.forEach((entry) => place(entry.target)))
document.querySelectorAll('.frame').forEach((frame) => {
    observer.observe(frame)
    frame.querySelector('img').addEventListener('load', () => place(frame))
})
render()
const initial = sections.findIndex((el) => '#' + el.id === location.hash)
if (initial >= 0) go(initial)
