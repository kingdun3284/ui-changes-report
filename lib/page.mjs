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
    return `<title>${escapeHtml(pageTitle(manifest.title))}</title>
<meta name="claude:viewport-fit-sides" content="cover">
<style>${STYLE}</style>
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
<nav class="toolbar" aria-label="Viewports">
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
    const offsets = chipOffsets(side)
    const boxes = side.highlights
        .flatMap((h) =>
            h.rects.map((rect, i) => {
                const box = percentBox(rect, side.width, side.height)
                const shift = offsets.get(h.n) ? ` style="margin-left:${offsets.get(h.n) * 26}px"` : ''
                const chip = i === 0 ? `<span class="chip"${shift}>${h.n}</span>` : ''
                return `<span class="box" style="left:${box.left};top:${box.top};width:${box.width};height:${box.height}">${chip}</span>`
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

/** The before slot of a shot that declares a new screen: the scenario's reason in place of a screenshot. */
function renderNewScreen(reason, baseRef) {
    return `<figure class="side before">
          <figcaption>Before</figcaption>
          <div class="new-screen"><p><strong>New screen: <code>${escapeHtml(baseRef)}</code> has no equivalent.</strong></p><p>${escapeHtml(reason)}</p></div>
        </figure>`
}

/**
 * How many chip widths to shift each highlight's number chip to the right, so chips of boxes that start at about the
 * same corner, such as a box inside another, sit side by side instead of on top of each other.
 */
export function chipOffsets(side) {
    const near = Math.max(24, side.width * 0.03)
    const placed = []
    const offsets = new Map()
    for (const h of side.highlights) {
        const { x, y } = h.rects[0]
        const shift = placed.filter((p) => Math.abs(p.x - x) < near && Math.abs(p.y - y) < near).length
        offsets.set(h.n, shift)
        placed.push({ x, y })
    }
    return offsets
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
  --mark-halo: rgba(255, 255, 255, 0.9);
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
    --mark-halo: rgba(0, 0, 0, 0.85);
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
  --mark-halo: rgba(0, 0, 0, 0.85);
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
.box {
  position: absolute;
  border: 3px solid var(--mark);
  border-radius: 4px;
  box-shadow: 0 0 0 2px var(--mark-halo), inset 0 0 0 1px var(--mark-halo);
  pointer-events: none;
}
.before .box { border-style: dashed; }
.chip {
  display: inline-grid; place-items: center; flex: none;
  min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px;
  background: var(--mark); color: var(--mark-ink);
  font: 700 12px/1 system-ui, -apple-system, sans-serif;
  box-shadow: 0 0 0 2px var(--mark-halo);
}
.box .chip { position: absolute; top: -12px; left: -12px; z-index: 1; }
.pair .side { padding: 12px 0 0 12px; }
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
})();
`
