// The week's birthdays and anniversaries as one 16:9 slide (LGC-136), in the
// layout of the church's own announcement slide: a two-line title, then rows
// of a date pill beside a name pill, in two columns. The caller screenshots it
// at SLIDE size. Colours and words come from the caller (the site config and
// i18n), never from here.
import { esc, renderDocument, FONT_HEADING } from './render.js';

export const SLIDE = { width: 1920, height: 1080 };

// Shrinks the rows until everything fits; if that gets too small, goes to
// three columns and tries again. Never hides a name: at the smallest size it
// stops and leaves the overflow showing, and says so on window.__slideFit.
export const FIT_SCRIPT = `
(function () {
  var root = document.documentElement;
  var list = document.querySelector('.rows');
  function fits() { return !list || list.scrollHeight <= list.clientHeight + 1 && list.scrollWidth <= list.clientWidth + 1; }
  function shrink(min) {
    var scale = 1;
    root.style.setProperty('--scale', scale);
    while (!fits() && scale > min) {
      scale = Math.round((scale - 0.05) * 100) / 100;
      root.style.setProperty('--scale', scale);
    }
    return scale;
  }
  function fit() {
    var scale = shrink(0.6);
    var columns = 2;
    if (!fits()) {
      columns = 3;
      root.style.setProperty('--columns', columns);
      scale = shrink(0.3);
    }
    window.__slideFit = { scale: scale, columns: columns, fits: fits() };
  }
  if (document.fonts && document.fonts.ready) { document.fonts.ready.then(fit); } else { window.addEventListener('load', fit); }
})();
`;

const COLOR_KEYS = [ 'background', 'titleTop', 'titleMain', 'datePill', 'dateInk', 'namePill', 'nameInk' ];

// Each colour must be a hex colour: they go into CSS as written.
function checkColors(colors = {}) {
  for (const key of COLOR_KEYS) {
    if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(colors[key] || '')) {
      throw new TypeError(`Slide colour ${key} must be a hex colour like #59256d, got ${JSON.stringify(colors[key])}`);
    }
  }
  return colors;
}

// rows: celebrationRows(). titleTop, titleMain, empty: the words.
// colors: { background, titleTop, titleMain, datePill, dateInk, namePill, nameInk }.
// fontCss: @font-face rules (embedded, so the screenshot needs nothing else).
export function renderSlide({ rows = [], titleTop, titleMain, empty, colors, fontCss = '', lang = 'en' }) {
  const c = checkColors(colors);
  const css = `${fontCss}
:root { --scale: 1; --columns: 2; }
html, body { margin: 0; width: ${SLIDE.width}px; height: ${SLIDE.height}px; overflow: hidden; }
body { background: ${c.background}; font-family: ${FONT_HEADING}; display: flex; flex-direction: column; box-sizing: border-box; padding: 70px 110px 80px; }
h1 { margin: 0 0 50px; text-align: center; font-weight: 800; text-transform: uppercase; line-height: 1.05; letter-spacing: 0.02em; }
h1 .top { display: block; color: ${c.titleTop}; font-size: 72px; }
h1 .main { display: block; color: ${c.titleMain}; font-size: 104px; }
.rows { flex: 1; min-height: 0; margin: 0; padding: 0; list-style: none; display: grid; grid-template-columns: repeat(var(--columns), 1fr); grid-auto-rows: min-content; align-content: start; column-gap: 80px; row-gap: calc(28px * var(--scale)); }
.row { display: flex; align-items: center; gap: calc(22px * var(--scale)); }
.date { flex: none; box-sizing: border-box; min-width: calc(250px * var(--scale)); text-align: center; background: ${c.datePill}; color: ${c.dateInk}; border-radius: 999px; padding: calc(14px * var(--scale)) calc(30px * var(--scale)); font-size: calc(40px * var(--scale)); font-weight: 700; white-space: nowrap; }
.names { flex: 1; background: ${c.namePill}; color: ${c.nameInk}; border-radius: calc(36px * var(--scale)); padding: calc(14px * var(--scale)) calc(34px * var(--scale)); font-size: calc(40px * var(--scale)); font-weight: 700; line-height: 1.2; }
.names span { display: block; }
.empty { color: ${c.titleTop}; text-align: center; font-size: 56px; font-weight: 700; margin-top: 120px; }`;
  const body = `<h1><span class="top">${esc(titleTop)}</span><span class="main">${esc(titleMain)}</span></h1>
${rows.length
    ? `<ul class="rows">${rows.map(row => `<li class="row"><span class="date">${esc(row.label)}</span><span class="names">${row.names.map(name => `<span>${esc(name)}</span>`).join('')}</span></li>`).join('')}</ul>`
    : `<p class="empty">${esc(empty)}</p>`}`;
  return renderDocument({
    title: `${titleTop} ${titleMain}`,
    lang,
    head: `<style>${css}</style>`,
    body,
    script: rows.length ? FIT_SCRIPT : ''
  });
}
