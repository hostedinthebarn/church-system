// The office's bulletin screen: the typed boxes, the ticks, the section
// switches (read-only here: they are the church's settings) and a preview of
// the sheet with a "this panel is full" signal. English only for the POC: the
// strings are gathered in S so they can move to the i18n files together.
const { addLastWeek } = require('./last-week.js');
const {
  esc, handFields, SECTIONS, renderSheet, sheetCss, OVERFLOW_SCRIPT,
  renderDocument, viewFor, FONT_BODY, FONT_HEADING
} = require('@church-system/bulletin-logic');

// "2026-12" -> "December 2026", for the roster links.
function monthName(month) {
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

const S = {
  title: 'Bulletin',
  status: {
    draft: 'Draft',
    signedOff: 'Signed off',
    printed: 'Printed'
  },
  save: 'Save',
  signOff: 'Sign off',
  override: 'Sign off even though a panel is full',
  markPrinted: 'Mark as printed',
  backToDraft: 'Back to draft',
  pdf: 'Download PDF (14 x 8.5 in)',
  printPage: 'Print page',
  typed: 'Typed for this week',
  events: 'Events in the window',
  eventsHelp: 'Public events are ticked. A members-only event goes in the bulletin only if you tick it here.',
  includeEvent: 'In the bulletin',
  membersOk: 'Members-only: put it in the bulletin',
  noEvents: 'No events fall in the next two weeks.',
  switches: 'Where each section appears',
  switchesHelp: 'Set in the church\'s configuration, not per week.',
  print: 'Print',
  on: 'on',
  off: 'off',
  preview: 'Preview of the printed sheet',
  panels: 'Panel fit',
  warnings: 'Check before signing off',
  saved: 'Saved.',
  failed: 'That did not work: ',
  barLabel: 'Bulletin',
  allBulletins: 'All bulletins',
  membersArea: 'Members area',
  home: 'Home',
  statusLabel: 'Status',
  nothingToCheck: 'Nothing to check.',
  fixRoster: 'Open the roster for',
  fixFigures: 'Go to the figures',
  previewHelp: 'Updates as you type. Nothing is saved until you press Save.',
  previewFailed: 'The preview could not update. It shows the last good version.',
  saveFirst: 'Save first: the status buttons wait for your changes to be saved.',
  savedOlder: 'Saved, but not what you typed since. Press Save again.',
  actions: 'Bulletin actions',
  more: 'Print and share',
  addLast: 'Add last week\'s text',
  noLast: 'No earlier week has text for this box.',
  drafted: 'Drafted by Claude, not yet checked by a person. The bulletin can\'t be signed off until you change this box and save, or confirm you have read it.',
  confirm: 'I have read this and it stays as it is',
  carried: 'Carried over from last week. Delete any that no longer apply:'
};

function label(id, text, extra = '') {
  return `<label for="${id}">${esc(text)}</label>${extra}`;
}

function draftedNote(item) {
  const items = (item.carried || []).map(text => `<li>${esc(text)}</li>`).join('');
  return `<div class="drafted" data-drafted="${esc(item.field)}" role="note"><strong>${esc(S.drafted)}</strong>${items ? `<p>${esc(S.carried)}</p><ul>${items}</ul>` : ''}<p><button type="button" class="linkish" data-confirm="${esc(item.field)}">${esc(S.confirm)}</button></p></div>`;
}

function handForm(hand, figuresDefault, lastWeek = {}, drafted = []) {
  const bySection = new Map();
  for (const field of handFields()) {
    bySection.set(field.section, [ ...(bySection.get(field.section) || []), field ]);
  }
  return [ ...bySection.entries() ].map(([ sectionId, fields ]) => {
    const section = SECTIONS.find(s => s.id === sectionId);
    const inputs = fields.map(field => {
      const id = `hand-${field.key}`;
      if (field.type === 'date') {
        return `<p>${label(id, field.label)}<br><input type="date" id="${id}" data-hand="${field.key}" value="${esc(hand[field.key] || figuresDefault)}"></p>`;
      }
      // A button, not a link: it changes the box and goes nowhere. Nothing is
      // saved until Save. Disabled (and said so) when no earlier week has text.
      const last = lastWeek[field.key];
      const add = last
        ? `<button type="button" class="linkish" data-add-last="${field.key}" data-last-text="${esc(last)}" aria-describedby="${id}">${esc(S.addLast)}<span class="sr-only"> to ${esc(field.label)}</span></button>`
        : `<button type="button" class="linkish" disabled title="${esc(S.noLast)}" aria-describedby="${id}">${esc(S.addLast)}<span class="sr-only"> to ${esc(field.label)}. ${esc(S.noLast)}</span></button>`;
      return `<p>${label(id, field.label)}<br><textarea id="${id}" data-hand="${field.key}" rows="4">${esc(hand[field.key] || '')}</textarea><br>${add}</p>${drafted.filter(item => item.field === field.key).map(draftedNote).join('')}`;
    }).join('');
    // A section with one box keeps the same framed group as the others but no
    // group title: the box's own label says it, in bold like a group title, so
    // the name isn't shown twice (Gary, 2026-12-09).
    if (fields.length === 1) {
      return `<fieldset class="single">${inputs}</fieldset>`;
    }
    return `<fieldset><legend>${esc(section.title)}</legend>${inputs}</fieldset>`;
  }).join('\n');
}

function eventsForm(candidates, choices) {
  if (!candidates.length) {
    return `<p>${esc(S.noEvents)}</p>`;
  }
  const choice = id => choices.find(c => c.eventId === id) || {};
  return `<ul class="event-ticks">${candidates.map(event => {
    const mine = choice(event.id);
    const lead = `${event.statusLabel ? `${esc(event.statusLabel)}: ` : ''}${esc(event.when)}, ${esc(event.title)}`;
    const tick = event.memberOnly
      ? `<label><input type="checkbox" data-event="${esc(event.id)}" data-kind="membersOk" ${mine.membersOk ? 'checked' : ''}> ${esc(S.membersOk)}</label>`
      : `<label><input type="checkbox" data-event="${esc(event.id)}" data-kind="include" ${event.include ? 'checked' : ''}> ${esc(S.includeEvent)}</label>`;
    return `<li>${lead} ${tick}</li>`;
  }).join('')}</ul>`;
}

function switchesTable(sections) {
  return `<ul class="switches">${sections.map(section =>
    `<li>${esc(section.title)}: ${esc(S.print)} ${section.print ? S.on : S.off}</li>`
  ).join('')}</ul>`;
}

// The "check before signing off" list. Used by the edit page and by the live
// preview, so the two read the same (LGC-129).
function warningsHtml(model, date) {
  // Each warning links to where it is fixed.
  const rosterLinks = w => [ ...new Set((w.dates || [ date ]).map(day => String(day).slice(0, 7))) ]
    .map(month => `<a href="/roster/${esc(month)}">${esc(S.fixRoster)} ${esc(monthName(month))}</a>`).join(' ');
  const fixFor = {
    unfilled: null,
    'figures-date': `<a href="#hand-figuresDate">${esc(S.fixFigures)}</a>`
  };
  return model.warnings.length
    ? `<ul data-bulletin-warnings>${model.warnings.map(w =>
      `<li data-warning="${esc(w.code || '')}">${esc(w.message)}${w.code === 'unfilled' ? ` ${rosterLinks(w)}` : fixFor[w.code] ? ` ${fixFor[w.code]}` : ''}</li>`).join('')}</ul>`
    : `<p>${esc(S.nothingToCheck)}</p>`;
}

// The preview's sheet, as the edit page and the live preview both draw it.
function sheetHtml(model, { site, logo = null }) {
  return renderSheet(viewFor(model, 'print'), {
    site,
    mode: 'preview',
    logo
  });
}

// What POST /bulletin/<date>/preview returns for unsaved boxes.
function renderPreview({
  model, site, logo = null, date
}) {
  return {
    html: sheetHtml(model, {
      site,
      logo
    }),
    warnings: warningsHtml(model, date),
    hasWarnings: model.warnings.length > 0
  };
}

const CLIENT = csrfName => `
(function () {
  var date = document.body.getAttribute('data-date');
  function token() {
    var m = document.cookie.split('; ').filter(function (c) { return c.indexOf(${JSON.stringify(csrfName)} + '=') === 0; })[0];
    return m ? decodeURIComponent(m.split('=')[1]) : '';
  }
  function say(text) { document.querySelector('[data-message]').textContent = text; }
  function post(path, body) {
    return fetch('/bulletin/' + date + '/' + path, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token() },
      body: JSON.stringify(body)
    }).then(function (r) { return r.json().then(function (j) { if (!r.ok) { throw new Error(j.message || r.status); } return j; }); });
  }
  var addLastWeek = ${addLastWeek.toString()};
  document.querySelectorAll('[data-add-last]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var box = document.querySelector('[data-hand="' + btn.getAttribute('data-add-last') + '"]');
      box.value = addLastWeek(box.value, btn.getAttribute('data-last-text'));
      // Setting .value fires no event, so tell the preview and the unsaved check.
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.focus();
    });
  });
  document.querySelectorAll('[data-confirm]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      // Save what is typed first, so nothing is lost, then confirm and reload.
      post('save', collect()).then(function () {
        return post('confirm', { field: btn.getAttribute('data-confirm') });
      }).then(function () { window.location.reload(); }).catch(failed);
    });
  });
  function collect() {
    var hand = {}; var choices = {};
    document.querySelectorAll('[data-hand]').forEach(function (el) { hand[el.getAttribute('data-hand')] = el.value; });
    document.querySelectorAll('[data-event]').forEach(function (el) {
      var id = el.getAttribute('data-event');
      choices[id] = choices[id] || {};
      choices[id][el.getAttribute('data-kind')] = el.checked;
    });
    return { hand: hand, eventChoices: choices };
  }
  function failed(e) { say(${JSON.stringify(S.failed)} + e.message); }
  // Fit the full-size sheet into its column. A transform, not zoom: the
  // panel-full check measures scrollHeight and must see the real size.
  var scaler = document.querySelector('[data-preview-scale]');
  function fit() {
    if (!scaler) { return; }
    var box = scaler.parentNode;
    scaler.style.transform = '';
    box.style.height = '';
    var natural = scaler.scrollWidth;
    var scale = Math.min(1, (box.clientWidth - 2) / natural);
    scaler.style.transformOrigin = 'top left';
    scaler.style.transform = 'scale(' + scale + ')';
    box.style.height = Math.ceil(scaler.scrollHeight * scale) + 'px';
  }
  fit();
  window.addEventListener('resize', fit);

  // Live preview (LGC-129). Nothing is stored: the boxes go to /preview and
  // the same renderer as print and PDF sends the sheet back. Unsaved changes
  // are tracked so leaving warns and Sign off waits for a Save.
  var baseline = JSON.stringify(collect());
  var dirty = false;
  var timer = null;
  var seq = 0;
  var inflight = null;
  // The form the sheet on screen was drawn and measured from. Sign off sends
  // that measurement, so it must be the saved form's, not another draft's.
  var measured = baseline;
  function buttons() {
    var wait = dirty || measured !== baseline;
    document.querySelectorAll('[data-needs-saved]').forEach(function (btn) { btn.disabled = wait; });
  }
  function setDirty(now) {
    dirty = now;
    buttons();
    var hint = document.querySelector('[data-save-first]');
    if (hint) { hint.hidden = !now || !document.querySelector('[data-needs-saved]'); }
  }
  window.addEventListener('beforeunload', function (e) {
    if (dirty) { e.preventDefault(); e.returnValue = ''; }
  });
  function refresh() {
    var mine = ++seq;
    var sent = JSON.stringify(collect());
    if (inflight) { inflight.abort(); }
    inflight = new AbortController();
    fetch('/bulletin/' + date + '/preview', {
      method: 'POST', credentials: 'same-origin', signal: inflight.signal,
      headers: { 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token() },
      body: sent
    }).then(function (r) { return r.json().then(function (j) { if (!r.ok) { throw new Error(j.message || r.status); } return j; }); })
      .then(function (j) {
        if (mine !== seq) { return; }
        scaler.innerHTML = j.html;
        document.querySelector('[data-warnings-body]').innerHTML = j.warnings;
        document.querySelector('.checks').classList.toggle('has-warnings', Boolean(j.hasWarnings));
        fit();
        window.__measureBulletin();
        measured = sent;
        buttons();
        var msg = document.querySelector('[data-message]');
        if (msg.textContent === ${JSON.stringify(S.previewFailed)}) { say(''); }
      })
      .catch(function (e) {
        if (e && e.name === 'AbortError') { return; }
        if (mine === seq) { say(${JSON.stringify(S.previewFailed)}); }
      });
  }
  function changed() {
    // Until the next preview lands, the measurement is of an older form.
    measured = null;
    setDirty(JSON.stringify(collect()) !== baseline);
    clearTimeout(timer);
    timer = setTimeout(refresh, 400);
  }
  var form = document.querySelector('.editor-form');
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);

  document.querySelector('[data-action="save"]').addEventListener('click', function () {
    var form = collect();
    var sent = JSON.stringify(form);
    post('save', form).then(function () {
      baseline = sent;
      setDirty(JSON.stringify(collect()) !== baseline);
      // Typed more while the save was on its way: keep it, and say so.
      if (dirty) { say(${JSON.stringify(S.savedOlder)}); return; }
      say(${JSON.stringify(S.saved)});
      location.reload();
    }).catch(failed);
  });
  document.querySelectorAll('[data-status]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var override = document.querySelector('[data-override]');
      // Nothing typed is saved here, so the unsaved warning stays armed.
      post('status', {
        status: btn.getAttribute('data-status'),
        override: Boolean(override && override.checked),
        overflow: window.__bulletinOverflow || []
      }).then(function () { say(${JSON.stringify(S.saved)}); location.reload(); }).catch(failed);
    });
  });
})();
`;

// model: buildBulletin(...) result; doc: the saved bulletin or null.
function renderEditor({
  model, doc, site, date, csrfName, demoBanner, figuresDefault, logo = null, fontCss = '', lastWeek = {}, drafted = []
}) {
  const status = (doc && doc.status) || 'draft';
  // save() stores each typed box as a field on the doc itself (doc.devotional,
  // ...), so read them from there. Reading doc.hand showed every box empty,
  // and pressing Save then wiped the week's text.
  const hand = Object.fromEntries(handFields()
    .filter(field => doc && typeof doc[field.key] === 'string')
    .map(field => [ field.key, doc[field.key] ]));
  const choices = (doc && doc.eventChoices) || [];
  const next = [];
  if (status !== 'draft') {
    next.push(`<button type="button" class="secondary" data-status="draft" data-needs-saved>${esc(S.backToDraft)}</button>`);
  }
  if (status !== 'signedOff') {
    next.push(`<label class="override"><input type="checkbox" data-override> ${esc(S.override)}</label>
<button type="button" class="primary" data-status="signedOff" data-needs-saved>${esc(S.signOff)}</button>`);
  }
  if (status === 'signedOff') {
    next.push(`<button type="button" class="primary" data-status="printed" data-needs-saved>${esc(S.markPrinted)}</button>`);
  }
  const body = `${demoBanner ? `<p class="demo-banner" data-demo-banner>${esc(demoBanner)}</p>` : ''}
<nav class="editor-bar" aria-label="${esc(S.barLabel)}">
<a class="back" href="/bulletin"><span aria-hidden="true">←</span> ${esc(S.allBulletins)}</a>
<span class="spacer"></span>
<a href="/members">${esc(S.membersArea)}</a>
<a href="/">${esc(S.home)}</a>
</nav>
<main id="main" class="editor">
<div class="editor-head">
<h1>${esc(S.title)}: ${esc(model.heading)}</h1>
<p class="status-line">${esc(S.statusLabel)}: <strong class="status-tag status-${esc(status)}" data-bulletin-status>${esc(S.status[status])}</strong></p>
</div>
<p class="more-phone"><a href="/bulletin/${esc(date)}/pdf">${esc(S.pdf)}</a> <a href="/bulletin/${esc(date)}/print">${esc(S.printPage)}</a></p>
<div role="status" data-message aria-live="polite"></div>
<section class="checks${model.warnings.length ? ' has-warnings' : ''}" aria-labelledby="warn"><h2 id="warn">${esc(S.warnings)}</h2><div data-warnings-body>${warningsHtml(model, date)}</div></section>
<div class="editor-grid">
<div class="editor-form">
<section aria-labelledby="typed"><h2 id="typed">${esc(S.typed)}</h2>${handForm(hand, figuresDefault, lastWeek, drafted)}</section>
<section aria-labelledby="ev"><h2 id="ev">${esc(S.events)}</h2><p>${esc(S.eventsHelp)}</p>${eventsForm(model.eventCandidates, choices)}</section>
<details class="settings"><summary>${esc(S.switches)}</summary><p>${esc(S.switchesHelp)}</p>${switchesTable(model.sections)}</details>
</div>
<div class="editor-preview">
<section aria-labelledby="pv"><h2 id="pv">${esc(S.preview)}</h2>
<p class="help">${esc(S.previewHelp)}</p>
<h3 id="fit">${esc(S.panels)}</h3><ul class="fit" data-overflow-status aria-labelledby="fit" aria-live="polite"></ul>
<div class="preview" tabindex="0" role="region" aria-labelledby="pv"><div class="preview-scale" data-preview-scale>${sheetHtml(model, {
 site,
logo
})}</div></div></section>
</div>
</div>
<div class="action-bar" role="region" aria-label="${esc(S.actions)}">
<strong class="status-tag status-${esc(status)}" aria-hidden="true">${esc(S.status[status])}</strong>
<nav class="more" aria-label="${esc(S.more)}"><a href="/bulletin/${esc(date)}/pdf">${esc(S.pdf)}</a> <a href="/bulletin/${esc(date)}/print">${esc(S.printPage)}</a></nav>
<span class="spacer"></span>
<span class="save-first" data-save-first hidden>${esc(S.saveFirst)}</span>
<button type="button" class="secondary" data-action="save">${esc(S.save)}</button>
${next.join('\n')}
</div>
</main>`;
  const css = `${fontCss}
html { scroll-padding-bottom: 6rem; }
body { margin: 0; }
.editor { max-width: 96rem; margin: 0 auto; padding: 1rem 1rem 0; font: 1rem/1.5 ${FONT_BODY}; color: #1d1d1f; }
.editor h1, .editor h2, .editor h3 { font-family: ${FONT_HEADING}; }
.editor h1 { margin: .5rem 0 .25rem; }
.editor h2 { font-size: 1.25rem; margin: 1.5rem 0 .5rem; }
.editor h3 { font-size: 1rem; margin: .75rem 0 .25rem; }
.status-line { margin: 0 0 .5rem; }
.status-tag { display: inline-block; padding: 0 .75rem; border: 2px solid #59256d; border-radius: 999px; color: #59256d; background: #fff; font-weight: 700; line-height: 1.7; }
.status-tag.status-signedOff { border-color: #1e6b3a; color: #1e6b3a; }
.status-tag.status-printed { border-color: #4a4a4a; color: #4a4a4a; }
.checks { margin: .75rem 0; padding: .25rem 1rem .5rem; border: 1px solid #e4dde9; border-radius: 8px; background: #faf7fc; }
.checks.has-warnings { border-left: 6px solid #b42318; }
.checks h2 { margin: .5rem 0; font-size: 1.1rem; }
.checks ul { margin: 0; padding-left: 1.25rem; }
.checks li { margin: .25rem 0; }
.checks a { color: #59256d; font-weight: 600; }
.editor-grid { display: grid; gap: 1.5rem; }
@media (min-width: 1024px) {
  .editor-grid { grid-template-columns: minmax(22rem, 2fr) 3fr; align-items: start; }
  .editor-preview { position: sticky; top: 1rem; max-height: calc(100vh - 7rem); overflow: auto; }
}
.editor-preview .help { margin: 0; color: #4a4a4a; }
.fit { display: flex; flex-wrap: wrap; gap: .25rem .75rem; margin: 0 0 .5rem; padding: 0; list-style: none; font-size: .95rem; }
.editor .preview { max-width: 100%; overflow: hidden; border: 1px solid #d9d2df; border-radius: 6px; background: #fff; }
.preview-scale { width: max-content; }
fieldset { margin: 0 0 1rem; padding: .5rem 1rem 1rem; border: 1px solid #d9d2df; border-radius: 8px; }
legend { padding: 0 .5rem; font-weight: 700; }
fieldset p { margin: .5rem 0 0; }
fieldset label { font-weight: 600; }
fieldset.single label { font-weight: 700; }
fieldset.single p:first-child { margin-top: 0; }
textarea, input[type="date"] { box-sizing: border-box; width: 100%; padding: .5rem .75rem; border: 1px solid #8a7d94; border-radius: 6px; font: 1rem/1.5 ${FONT_BODY}; }
textarea { min-height: 6rem; field-sizing: content; resize: vertical; }
input[type="date"] { width: auto; min-height: 44px; }
.editor button.linkish { min-height: 44px; margin-top: .25rem; padding: 0 .25rem; border: 0; background: none; color: #59256d; font-weight: 600; text-decoration: underline; }
.editor .drafted { margin: .25rem 0 1rem; padding: .5rem .75rem; border-left: 6px solid #59256d; background: #f3ecf6; color: #1b1b1b; }
.editor .drafted p, .editor .drafted ul { margin: .25rem 0; }
.editor button.linkish:disabled { color: #595959; text-decoration: none; cursor: default; filter: none; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.event-ticks { padding-left: 1.25rem; }
.event-ticks label { display: inline-flex; align-items: center; gap: .35rem; min-height: 44px; font-weight: 600; }
.event-ticks input { width: 22px; height: 22px; accent-color: #59256d; }
.settings { margin: 1rem 0 2rem; padding: .25rem 1rem; border: 1px solid #e4dde9; border-radius: 8px; }
.settings summary { min-height: 44px; display: flex; align-items: center; font-weight: 600; cursor: pointer; }
.demo-banner { background: #fde68a; padding: .5rem 1rem; margin: 0; }
.editor-bar { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; padding: .5rem 1rem; background: #f4eff7; border-bottom: 1px solid #ded3e6; font: 600 1rem/1.5 ${FONT_BODY}; }
.editor-bar .spacer, .action-bar .spacer { flex: 1; }
.editor-bar a { display: inline-flex; align-items: center; gap: .35rem; min-height: 44px; padding: 0 1rem; border: 2px solid #59256d; border-radius: 999px; color: #59256d; background: #fff; text-decoration: none; }
.editor-bar a:hover { background: #ebe2f1; }
.editor-bar a.back { color: #fff; background: #59256d; }
.action-bar { position: sticky; bottom: 0; z-index: 10; display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .75rem; margin: 1.5rem -1rem 0; padding: .75rem 1rem; background: #fff; border-top: 1px solid #d9d2df; box-shadow: 0 -4px 12px rgba(0, 0, 0, .06); }
.action-bar .more { display: flex; flex-wrap: wrap; gap: .25rem .75rem; }
.action-bar .more a { display: inline-flex; align-items: center; min-height: 44px; color: #59256d; font-weight: 600; }
.action-bar .override { display: inline-flex; align-items: center; gap: .35rem; min-height: 44px; font-size: .95rem; }
.action-bar .override input { width: 20px; height: 20px; accent-color: #59256d; }
.editor button { min-height: 44px; padding: 0 1.25rem; border: 2px solid #59256d; border-radius: 6px; color: #59256d; background: #fff; font: 600 1rem/1 ${FONT_BODY}; cursor: pointer; }
.editor button.primary { color: #fff; background: #59256d; }
.editor button:hover { filter: brightness(1.1); }
.editor button:disabled { opacity: .55; cursor: not-allowed; filter: none; }
.action-bar .save-first { color: #8a1c12; font-weight: 600; }
.editor :focus-visible { outline: 3px solid #59256d; outline-offset: 2px; box-shadow: 0 0 0 6px #f2b134; }
fieldset, .editor-grid > * { min-width: 0; }
.more-phone { display: none; }
@media (max-width: 640px) {
  .more-phone { display: flex; flex-wrap: wrap; gap: 0 1rem; margin: 0; }
  .more-phone a { display: inline-flex; align-items: center; min-height: 44px; color: #59256d; font-weight: 600; }
  .action-bar { gap: .25rem .5rem; padding: .5rem 1rem; }
  .action-bar .more, .action-bar .status-tag, .action-bar .spacer { display: none; }
  .action-bar .override { order: -1; width: 100%; min-height: 36px; }
  .action-bar button { flex: 1; }
  html { scroll-padding-bottom: 9rem; }
}
/* Last, so the sheet's own rules win over the editor's (.editor h3 and the
   like) and the preview measures the same as the printed PDF. */
${sheetCss()}
`;
  return renderDocument({
    title: `${S.title}: ${model.heading}`,
    head: `<style>${css}</style>`,
    body: `<div data-bulletin-editor>${body}</div>`,
    script: `${OVERFLOW_SCRIPT}\n${CLIENT(csrfName)}`
  }).replace('<body>', `<body data-date="${esc(date)}">`);
}

module.exports = {
  renderEditor,
  renderPreview,
  warningsHtml,
  handForm,
  S
};
