import { percentBox } from './geometry.mjs'

// The report page is content only, without a document skeleton; `serve` wraps it in a minimal one (see server.mjs).

/** A short page name from the scenario title: the part before any dash or colon, at most four words. */
export function pageTitle(title) {
    const head = title.split(/\s+[-–—:|]\s+|[:：|]/)[0].trim() || title.trim()
    return head.split(/\s+/).slice(0, 4).join(' ')
}

export function renderReport(manifest) {
    const shots = manifest.shots.map((shot, index) => renderShot(shot, index, manifest)).join('\n')
    const viewportButtons = manifest.viewports
        .map((v) => `<button type="button" data-filter="${v.id}" aria-pressed="false">${escapeHtml(v.label)}</button>`)
        .join('')
    const branchCommit = `${manifest.branchCommit.slice(0, 10)}${manifest.branchDirty ? ' + uncommitted changes' : ''}`
    // A report without an explanation has neither its markup nor its style.
    const explanation = manifest.explanation ? renderExplanation(manifest.explanation) : ''
    return `<title>${escapeHtml(pageTitle(manifest.title))}</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>${STYLE}${manifest.explanation ? EXPLANATION_STYLE : ''}</style>
<header class="top">
  <h1>${escapeHtml(manifest.title)}</h1>
  <dl class="meta">
    <div><dt>Branch</dt><dd><code>${escapeHtml(manifest.branch)}</code></dd></div>
    <div><dt>Before</dt><dd><code>${escapeHtml(manifest.baseRef)}</code> at <code>${escapeHtml(manifest.baseCommit.slice(0, 10))}</code></dd></div>
    <div><dt>After</dt><dd><code>${escapeHtml(branchCommit)}</code></dd></div>
    <div><dt>Captured</dt><dd><time datetime="${escapeHtml(manifest.capturedAt)}">${escapeHtml(formatTime(manifest.capturedAt))}</time></dd></div>
  </dl>
${
    manifest.behind > 0
        ? `<p class="warning" role="alert"><strong>Branch is behind.</strong> ${escapeHtml(
              `${manifest.branch} is ${manifest.behind} commit${manifest.behind === 1 ? '' : 's'} behind ${manifest.baseRef}; merge it before capturing, or changes those commits made show here as reverted.`,
          )}</p>`
        : ''
}
</header>
${explanation}<nav class="toolbar" aria-label="Viewports">
  <span class="toolbar-label">Show</span>
  <div class="segmented"><button type="button" data-filter="all" aria-pressed="true">All</button>${viewportButtons}</div>
</nav>
<main>
${shots}
</main>
<script>${SCRIPT}</script>
`
}

function renderShot(shot, index, { viewports, baseRef }) {
    const notes = shot.highlights.length
        ? `<ol class="notes">${shot.highlights
              .map(
                  (h) =>
                      `<li><span class="chip" aria-hidden="true">${h.n}</span><span>${escapeHtml(h.note)}</span></li>`,
              )
              .join('')}</ol>`
        : '<p class="muted">No highlighted areas.</p>'
    const captures = shot.captures
        .map((capture) => {
            const viewport = viewports.find((v) => v.id === capture.viewport)
            return `<section class="viewport" data-viewport="${viewport.id}" id="${escapeHtml(shot.name)}-${viewport.id}">
      <h3>${escapeHtml(viewport.label)} <span class="muted">${viewport.width} × ${viewport.height}</span></h3>
      <div class="pair">
        ${capture.before ? renderSide('Before', capture.before, 'before') : renderNewScreen(shot.newScreen, baseRef)}
        ${renderSide('After', capture.after, 'after')}
      </div>
    </section>`
        })
        .join('\n    ')
    return `<article class="shot" id="${escapeHtml(shot.name)}">
  <header class="shot-head">
    <h2><span class="index">${index + 1}</span>${escapeHtml(shot.name)}</h2>
    <p class="muted"><span class="app">${escapeHtml(shot.app)}</span> <code>${escapeHtml(shot.path)}</code>${
        shot.beforePath ? ` · before at <code>${escapeHtml(shot.beforePath)}</code>` : ''
    }</p>
  </header>
  <div class="shot-body">
    <aside class="notes-panel"><h3>Changes</h3>${notes}</aside>
    <div class="captures">
    ${captures}
    </div>
  </div>
</article>`
}

function renderSide(label, side, kind) {
    // Each box is drawn around its element with a clear gap, and SCRIPT places each number outside its box.
    const boxes = side.highlights
        .flatMap((h) =>
            h.rects.map((rect, i) => {
                const box = percentBox(rect, side.width, side.height)
                const chip = i === 0 ? `<span class="chip">${h.n}</span>` : ''
                return `<span class="box" style="--l:${box.left};--t:${box.top};--r:${box.right};--b:${box.bottom}">${chip}</span>`
            }),
        )
        .join('')
    return `<figure class="side ${kind}">
          <figcaption>${label}</figcaption>
          <a class="frame" href="${escapeHtml(side.image)}" target="_blank" rel="noopener" style="max-width:${side.width}px">
            <img src="${escapeHtml(side.image)}" width="${side.width}" height="${side.height}" alt="${label} screenshot" loading="lazy">${boxes}
          </a>
        </figure>`
}

/**
 * The explanation that opens the report, in the scenario's words: how it works today, what changes and who is
 * affected, then the title of the side-by-side comparison that follows.
 */
function renderExplanation({ today, changes, affected, comparison }) {
    return `<div class="explanation">
${renderScreens(today)}
${renderScreens(changes)}
  <section class="part">
    <h2>${escapeHtml(affected.title)}</h2>
    <p>${escapeHtml(affected.text)}</p>
  </section>
</div>
<h2 class="comparison-title">${escapeHtml(comparison.title)}</h2>
`
}

function renderScreens({ title, text, figures }) {
    return `  <section class="part">
    <h2>${escapeHtml(title)}</h2>${text ? `\n    <p>${escapeHtml(text)}</p>` : ''}${figures
        .map(
            (figure) => `
    <figure class="figure">
      <a class="figure-frame" href="${escapeHtml(figure.image)}" target="_blank" rel="noopener" style="max-width:${figure.width}px">
        <img src="${escapeHtml(figure.image)}" width="${figure.width}" height="${figure.height}" alt="${escapeHtml(figure.caption)}" loading="lazy">${figure.circles
            .flatMap((circle) => circle.rects.map((rect) => renderCircle(rect, figure.width, figure.height)))
            .join('')}
      </a>
      <figcaption>${escapeHtml(figure.caption)}</figcaption>
    </figure>`,
        )
        .join('')}
  </section>`
}

function renderCircle(rect, imageWidth, imageHeight) {
    const { shape, left, top, right, bottom } = circleBox(rect, imageWidth, imageHeight)
    return `<span class="circle ${shape}" style="--l:${left};--t:${top};--r:${right};--b:${bottom}"></span>`
}

/**
 * Where a circle goes around a part: an ellipse through the corners of the part's box, or, for a long thin part such
 * as a list row, an outline with round ends, since an ellipse around it would reach far beyond it. Given as each edge's
 * distance from the same edge of the image, in percent, like a highlight box.
 */
export function circleBox(rect, imageWidth, imageHeight) {
    const { shape, ...box } = ring(rect)
    return { shape, ...percentBox(box, imageWidth, imageHeight) }
}

/** A circle's shape and the box of its ring, in the image's CSS pixels, before the gap the report adds around it. */
function ring(rect) {
    const shape = Math.max(rect.width, rect.height) > 3 * Math.min(rect.width, rect.height) ? 'pill' : 'ellipse'
    // An ellipse of the box's proportions passes through its corners when it is √2 times as wide and as high.
    const scale = shape === 'ellipse' ? Math.SQRT2 : 1
    const width = rect.width * scale
    const height = rect.height * scale
    return { shape, x: rect.x + (rect.width - width) / 2, y: rect.y + (rect.height - height) / 2, width, height }
}

/**
 * The share of a circle's ring that lies inside the image, which cuts off the rest. A part that fills most of the
 * image leaves little or none of its ring there.
 */
export function ringShowing(rect, imageWidth, imageHeight) {
    const { shape, x, y, width, height } = ring(rect)
    const count = 720
    const points = Array.from({ length: count }, (_, i) => {
        if (shape === 'ellipse') {
            const angle = (2 * Math.PI * i) / count
            return [x + (width / 2) * (1 + Math.cos(angle)), y + (height / 2) * (1 + Math.sin(angle))]
        }
        // Along the box's outline, which an outline with round ends follows but at its ends.
        let along = (2 * (width + height) * i) / count
        for (const [length, at] of [
            [width, (d) => [x + d, y]],
            [height, (d) => [x + width, y + d]],
            [width, (d) => [x + width - d, y + height]],
            [height, (d) => [x, y + height - d]],
        ]) {
            if (along <= length) return at(along)
            along -= length
        }
        return [x, y]
    })
    // The report draws the ring a little outside this line, so a point counts only when it is clearly inside.
    const inside = ([px, py]) => px > 3 && py > 3 && px < imageWidth - 3 && py < imageHeight - 3
    return points.filter(inside).length / count
}

/** The before slot of a shot that declares a new screen: the scenario's reason in place of a screenshot. */
function renderNewScreen(reason, baseRef) {
    return `<figure class="side before">
          <figcaption>Before</figcaption>
          <div class="new-screen"><p><strong>New screen: <code>${escapeHtml(baseRef)}</code> has no equivalent.</strong></p><p>${escapeHtml(reason)}</p></div>
        </figure>`
}

function formatTime(iso) {
    return iso.replace('T', ' ').replace(/:\d\d(\.\d+)?Z$/, ' UTC')
}

export function escapeHtml(value) {
    return String(value).replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    )
}

const STYLE = `
:root {
  --bg: #f6f7f9;
  --surface: #ffffff;
  --text: #1b1f24;
  --muted: #5d6673;
  --border: #dfe3e8;
  --code-bg: #eef1f4;
  --accent: #1b1f24;
  --accent-ink: #ffffff;
  --mark: #e0157a;
  --mark-ink: #ffffff;
  --frame: #c9ced6;
  --warn-bg: #fff4d6;
  --warn-ink: #5c3d00;
  --warn-border: #f0c75e;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    --bg: #111418;
    --surface: #1a1e24;
    --text: #e8ebef;
    --muted: #9aa3ae;
    --border: #2c323a;
    --code-bg: #242a31;
    --accent: #e8ebef;
    --accent-ink: #111418;
    --mark: #ff3d9a;
    --mark-ink: #1a0010;
    --frame: #3a414b;
    --warn-bg: #3a2c0a;
    --warn-ink: #ffe2a3;
    --warn-border: #7a5a14;
    color-scheme: dark;
  }
}
:root[data-theme="dark"] {
  --bg: #111418;
  --surface: #1a1e24;
  --text: #e8ebef;
  --muted: #9aa3ae;
  --border: #2c323a;
  --code-bg: #242a31;
  --accent: #e8ebef;
  --accent-ink: #111418;
  --mark: #ff3d9a;
  --mark-ink: #1a0010;
  --frame: #3a414b;
  --warn-bg: #3a2c0a;
  --warn-ink: #ffe2a3;
  --warn-border: #7a5a14;
  color-scheme: dark;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif;
  padding-left: max(16px, env(safe-area-inset-left, 0px));
  padding-right: max(16px, env(safe-area-inset-right, 0px));
  padding-block: 24px 48px;
  overflow-wrap: anywhere;
}
main, .top, .toolbar { max-width: 1600px; margin-inline: auto; }
h1 { font-size: 1.5rem; line-height: 1.25; margin: 0 0 12px; }
h2 { font-size: 1.15rem; margin: 0; display: flex; align-items: center; gap: 10px; }
h3 { font-size: 0.95rem; margin: 0 0 10px; }
code { font: 0.85em/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--code-bg); padding: 1px 5px; border-radius: 4px; }
.muted { color: var(--muted); font-weight: 400; }
.meta { display: flex; flex-wrap: wrap; gap: 6px 24px; margin: 0; font-size: 0.875rem; }
.meta div { display: flex; gap: 6px; align-items: baseline; }
.meta dt { color: var(--muted); }
.meta dd { margin: 0; }
.toolbar {
  position: sticky; top: 0; z-index: 5;
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  padding: 10px 0; margin-top: 16px; margin-bottom: 8px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}
.toolbar-label { color: var(--muted); font-size: 0.875rem; }
.segmented { display: inline-flex; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--surface); }
.segmented button {
  font: inherit; font-size: 0.875rem; color: var(--text); background: transparent;
  border: 0; padding: 6px 12px; cursor: pointer; min-height: 32px;
}
.segmented button + button { border-left: 1px solid var(--border); }
.segmented button[aria-pressed="true"] { background: var(--accent); color: var(--accent-ink); }
.segmented button:focus-visible { outline: 2px solid var(--mark); outline-offset: -2px; }
.shot { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-top: 16px; }
.shot-head { margin-bottom: 12px; }
.shot-head p { margin: 4px 0 0; font-size: 0.875rem; }
.index { display: inline-grid; place-items: center; min-width: 26px; height: 26px; border-radius: 6px; background: var(--code-bg); font-size: 0.85rem; }
.app { font-weight: 600; color: var(--text); }
.shot-body { display: grid; gap: 16px; }
@media (min-width: 1000px) {
  .shot-body { grid-template-columns: 260px minmax(0, 1fr); align-items: start; }
  .notes-panel { position: sticky; top: 64px; }
}
.notes-panel { border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
.notes { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; font-size: 0.9rem; }
.notes li { display: flex; gap: 8px; align-items: flex-start; }
.captures { display: grid; gap: 20px; min-width: 0; }
.viewport { min-width: 0; }
.viewport[hidden] { display: none; }
.pair { display: grid; gap: 12px; }
@media (min-width: 720px) { .pair { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.side { margin: 0; min-width: 0; }
.side figcaption { font-size: 0.8rem; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin-bottom: 6px; }
.side.after figcaption { color: var(--text); }
.frame { position: relative; display: block; width: 100%; border: 1px solid var(--frame); border-radius: 6px; line-height: 0; background: var(--bg); }
.frame img { display: block; width: 100%; height: auto; max-width: 100%; border-radius: 5px; }
.warning {
  margin: 14px 0 0; padding: 10px 14px; border-radius: 8px;
  background: var(--warn-bg); color: var(--warn-ink); border: 1px solid var(--warn-border);
}
.new-screen {
  padding: 16px; border: 1px dashed var(--frame); border-radius: 6px; background: var(--bg); font-size: 0.95rem;
}
.new-screen p { margin: 0; }
.new-screen p + p { margin-top: 6px; }
/*
 * A thin line around the element, so it never covers what it marks, kept inside the image. SCRIPT narrows the gap on a
 * side (--gl, --gt, --gr, --gb) where the full gap would put the line over something next to the element; its LINE and
 * GAP match --line and --gap.
 */
.box {
  --line: 1.5px;
  --gap: 3px;
  position: absolute;
  left: max(0px, calc(var(--l) - var(--gl, var(--gap)) - var(--line)));
  top: max(0px, calc(var(--t) - var(--gt, var(--gap)) - var(--line)));
  right: max(0px, calc(var(--r) - var(--gr, var(--gap)) - var(--line)));
  bottom: max(0px, calc(var(--b) - var(--gb, var(--gap)) - var(--line)));
  border: var(--line) solid var(--mark);
  border-radius: 3px;
  pointer-events: none;
}
.before .box { border-style: dashed; }
.chip {
  display: inline-grid; place-items: center; flex: none;
  min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px;
  background: var(--mark); color: var(--mark-ink);
  font: 700 10px/1 system-ui, -apple-system, sans-serif;
}
.notes .chip { margin-top: 3px; }
/* The number sits outside its box, at the place SCRIPT picks: left of its top-left corner by default. */
.box .chip { position: absolute; z-index: 1; top: calc(-1 * var(--line)); right: calc(100% + var(--line) + var(--gap)); }
.box .chip[data-spot^="above"] { top: auto; bottom: calc(100% + var(--line) + var(--gap)); }
.box .chip[data-spot^="below"] { top: calc(100% + var(--line) + var(--gap)); }
.box .chip[data-spot="above"], .box .chip[data-spot="below"] { right: auto; left: calc(-1 * var(--line)); }
.box .chip[data-spot="above-end"], .box .chip[data-spot="below-end"] { right: calc(-1 * var(--line)); }
.box .chip[data-spot^="right"] { right: auto; left: calc(100% + var(--line) + var(--gap)); }
.box .chip[data-spot$="middle"] { top: 50%; transform: translateY(-50%); }
.pair .side { padding: 12px 0 0 12px; }
`

// The explanation reads like a short document: one figure to a row with its caption under it, in larger type than the
// comparison. Circles are red, drawn over the screenshot as overlays like the highlight boxes, with a ring of a fixed
// width at any display size.
const EXPLANATION_STYLE = `
:root { --circle: #e02424; }
.explanation, .comparison-title { max-width: 1600px; margin-inline: auto; }
.explanation { margin-top: 28px; }
.part { max-width: 1100px; margin-bottom: 40px; }
.part h2, .comparison-title {
  display: block; font-size: 1.3rem; line-height: 1.35;
  padding-bottom: 6px; border-bottom: 2px solid var(--border);
}
.part h2 { margin: 0 0 16px; }
.part p, .figure figcaption { font-size: 1.05rem; line-height: 1.7; }
.part p { margin: 0 0 20px; }
.figure { margin: 0 0 32px; }
.figure figcaption { margin-top: 10px; }
/* The frame cuts off a ring that reaches past the image's edge, so the ring keeps its shape around a part at the edge. */
.figure-frame { position: relative; display: block; width: 100%; overflow: hidden; border: 1px solid var(--frame); border-radius: 6px; line-height: 0; background: var(--bg); }
.figure-frame img { display: block; width: 100%; height: auto; }
.comparison-title { margin-top: 8px; margin-bottom: 0; }
/* The ring sits a gap outside the circle's box. */
.circle {
  --ring: 3px;
  --pad: 6px;
  position: absolute;
  left: calc(var(--l) - var(--pad) - var(--ring));
  top: calc(var(--t) - var(--pad) - var(--ring));
  right: calc(var(--r) - var(--pad) - var(--ring));
  bottom: calc(var(--b) - var(--pad) - var(--ring));
  border: var(--ring) solid var(--circle);
  border-radius: 50%;
  pointer-events: none;
}
.circle.pill { border-radius: 9999px; }
`

const SCRIPT = `
(() => {
  const buttons = document.querySelectorAll('[data-filter]');
  const sections = document.querySelectorAll('[data-viewport]');
  const apply = (filter) => {
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === filter)));
    sections.forEach((s) => { s.hidden = filter !== 'all' && s.dataset.viewport !== filter; });
  };
  buttons.forEach((b) => b.addEventListener('click', () => apply(b.dataset.filter)));

  // Boxes and numbers are fitted to the screenshot under them, read once the image has loaded. Each side of a box keeps
  // the largest gap, of 3, 2, 1 or 0 pixels, that leaves plain background between the element and the line's outer
  // edge, so the line neither crosses nor takes in what is drawn next to the element; when none does, the side keeps
  // the gap with the least drawn there. Each number goes at a place beside its box, the corners first and then the
  // middles of the left and right sides and the far ends of the top and bottom, where it stays inside the image and
  // clear of other numbers and of boxes other than those around its own: the first such place over plain background,
  // else the one with the least drawn under it, else the left. Before the image can be read (still loading, or opened
  // from a file) lines keep the full gap and numbers take the first place that fits. Comparisons allow half a pixel for
  // subpixel layout.
  const LINE = 1.5;
  const GAPS = [3, 2, 1, 0];
  const PLAIN = 0.02;
  const spots = ['left', 'above', 'right', 'below', 'left-middle', 'right-middle', 'above-end', 'below-end'];
  const overlaps = (a, b) =>
    a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const contains = (a, b) =>
    a.left <= b.left + 0.5 && a.top <= b.top + 0.5 && a.right >= b.right - 0.5 && a.bottom >= b.bottom - 0.5;
  // A function giving how much of the screenshot under a rect, in page pixels, is drawn: the pixels clearly unlike the
  // rect's most common colour, as a count and as a share. Undefined while the image cannot be read.
  const reader = (img) => {
    if (!img.complete || !img.naturalWidth) return undefined;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    try {
      context.drawImage(img, 0, 0, 1, 1, 0, 0, 1, 1);
      context.getImageData(0, 0, 1, 1);
    } catch {
      return undefined;
    }
    const at = img.getBoundingClientRect();
    const sx = img.naturalWidth / at.width;
    const sy = img.naturalHeight / at.height;
    return (r) => {
      const x = Math.max(0, Math.floor((r.left - at.left) * sx));
      const y = Math.max(0, Math.floor((r.top - at.top) * sy));
      const w = Math.min(img.naturalWidth, Math.ceil((r.right - at.left) * sx)) - x;
      const h = Math.min(img.naturalHeight, Math.ceil((r.bottom - at.top) * sy)) - y;
      if (w < 1 || h < 1) return { count: 0, share: 0 };
      canvas.width = w;
      canvas.height = h;
      context.drawImage(img, x, y, w, h, 0, 0, w, h);
      const data = context.getImageData(0, 0, w, h).data;
      const counts = new Map();
      for (let i = 0; i < data.length; i += 4) {
        const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      let mode = 0;
      let most = 0;
      counts.forEach((count, key) => {
        if (count > most) {
          most = count;
          mode = key;
        }
      });
      const red = (mode >> 8) * 16 + 8;
      const green = ((mode >> 4) & 15) * 16 + 8;
      const blue = (mode & 15) * 16 + 8;
      let drawn = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - red) + Math.abs(data[i + 1] - green) + Math.abs(data[i + 2] - blue) > 60) drawn++;
      }
      return { count: drawn, share: drawn / (w * h) };
    };
  };
  // The first option over plain background, else the one with the least drawn under it.
  const plainest = (options, drawn) => {
    if (!drawn || !options.length) return options[0];
    const scored = options.map((option) => ({ option, ...drawn(option.rect) }));
    const plain = scored.find((s) => s.share < PLAIN);
    return (plain || scored.reduce((a, b) => (b.count < a.count ? b : a))).option;
  };
  const place = (frame) => {
    const outer = frame.getBoundingClientRect();
    if (!outer.width) return;
    const width = frame.clientWidth;
    const height = frame.clientHeight;
    const left = outer.left + frame.clientLeft;
    const top = outer.top + frame.clientTop;
    const image = { left, top, right: left + width, bottom: top + height };
    const inside = (r) =>
      r.left >= image.left - 0.5 && r.right <= image.right + 0.5 && r.top >= image.top - 0.5 && r.bottom <= image.bottom + 0.5;
    const drawn = reader(frame.querySelector('img'));
    const boxes = [...frame.querySelectorAll('.box')];
    for (const box of boxes) {
      const share = (name) => parseFloat(box.style.getPropertyValue(name)) / 100;
      const e = {
        left: left + share('--l') * width,
        top: top + share('--t') * height,
        right: image.right - share('--r') * width,
        bottom: image.bottom - share('--b') * height,
      };
      // What lies between the element and the line's outer edge on each side, for a gap g.
      const bands = {
        '--gl': (g) => ({ left: e.left - g - LINE, right: e.left, top: e.top, bottom: e.bottom }),
        '--gt': (g) => ({ left: e.left, right: e.right, top: e.top - g - LINE, bottom: e.top }),
        '--gr': (g) => ({ left: e.right, right: e.right + g + LINE, top: e.top, bottom: e.bottom }),
        '--gb': (g) => ({ left: e.left, right: e.right, top: e.bottom, bottom: e.bottom + g + LINE }),
      };
      for (const [name, band] of Object.entries(bands)) {
        const gap = plainest(GAPS.map((g) => ({ g, rect: band(g) })), drawn).g;
        box.style.setProperty(name, gap + 'px');
      }
    }
    const rects = boxes.map((box) => box.getBoundingClientRect());
    const placed = [];
    boxes.forEach((box, index) => {
      const chip = box.querySelector('.chip');
      if (!chip) return;
      const others = rects.filter((r, i) => i !== index && !contains(r, rects[index]));
      const options = [];
      for (const spot of spots) {
        chip.dataset.spot = spot;
        const rect = chip.getBoundingClientRect();
        if (inside(rect) && !placed.some((p) => overlaps(p, rect)) && !others.some((o) => overlaps(o, rect))) {
          options.push({ spot, rect });
        }
      }
      chip.dataset.spot = (plainest(options, drawn) || { spot: 'left' }).spot;
      placed.push(chip.getBoundingClientRect());
    });
  };
  const observer = new ResizeObserver((entries) => entries.forEach((entry) => place(entry.target)));
  document.querySelectorAll('.frame').forEach((frame) => {
    observer.observe(frame);
    frame.querySelector('img').addEventListener('load', () => place(frame));
  });
})();
`
