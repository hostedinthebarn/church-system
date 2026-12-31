// A week's bulletin (LGC-61): the typed boxes, the office's event ticks and
// the status draft -> signed off -> printed. Everything else is filled from
// the church's records each time it is shown (packages/bulletin-logic), so a
// printed copy is always the data as it is now, not a stored snapshot.
//
// Pages (office admin unless noted):
//   (there is no public /bulletin/<date> page: no web version, LGC-143)
//   GET  /bulletin/<date>/edit   the editing screen with a preview
//   GET  /bulletin/<date>/print  the two 14 x 8.5 in pages, for the browser
//   GET  /bulletin/<date>/pdf    the same as a tagged PDF
//   POST /bulletin/<date>/save   typed boxes and event ticks (back to draft)
//   POST /bulletin/<date>/preview  the sheet and the warnings for the editor's
//                                unsaved boxes and ticks; stores nothing (LGC-129)
//   POST /bulletin/<date>/status draft | signedOff | printed
//   POST /bulletin/from-post/<post id>  the button on a published blog post
//                                (LGC-228): adds its summary and address to
//                                Announcements for the Sunday on or after the
//                                post's date, flagged as unconfirmed
//
// Claude's help (LGC-160): the MCP tool `bulletin_prefill_week` (modules/church-mcp,
// which runs lib/prefill.js) starts a week from last week's announcements and
// reports what the records fill; it never writes a hand section, the intro or
// anything a person typed,
// and it flags what it wrote in `drafted` until a person edits that box. The
// status route refuses sign-off while a hand section is empty.
const logic = require('@church-system/bulletin-logic');
const rules = require('../../lib/rules.js');
const { renderEditor, renderPreview } = require('./lib/editor.js');
const { lastWeekText } = require('./lib/last-week.js');
const { fillFromPost } = require('./lib/from-post.js');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const STATUSES = [ 'draft', 'signedOff', 'printed' ];

const handSchema = logic.handFields().map(field => [ field.key, field ]);

module.exports = {
  extend: '@apostrophecms/piece-type',
  options: {
    alias: 'bulletin',
    shortcut: 'G,B',
    label: 'Bulletin',
    pluralLabel: 'Bulletins',
    localized: false,
    viewRole: 'admin',
    editRole: 'admin',
    publishRole: 'admin',
    searchable: false
  },
  fields: {
    add: {
      title: {
        type: 'string',
        label: 'Title',
        readOnly: true
      },
      weekOf: {
        type: 'date',
        label: 'Sunday',
        required: true
      },
      // Moves only through the status route, which checks the panels fit.
      status: {
        type: 'select',
        label: 'Status',
        def: 'draft',
        readOnly: true,
        choices: [
          {
            label: 'Draft',
            value: 'draft'
          },
          {
            label: 'Signed off',
            value: 'signedOff'
          },
          {
            label: 'Printed',
            value: 'printed'
          }
        ]
      },
      overflowOverride: {
        type: 'boolean',
        label: 'Signed off with a full panel',
        def: false,
        readOnly: true
      },
      ...Object.fromEntries(handSchema.map(([ key, field ]) => [ key, field.type === 'date'
        ? {
          type: 'date',
          label: field.label
        }
        : {
          type: 'string',
          label: field.label,
          textarea: true
        } ])),
      // Boxes the prefill tool filled (LGC-160) that no person has edited
      // since: the box's key, the carried items as JSON, and when. A save that
      // changes the box's text removes its entry.
      drafted: {
        type: 'array',
        label: 'Drafted by Claude',
        readOnly: true,
        fields: {
          add: {
            field: {
              type: 'string',
              label: 'Box',
              required: true
            },
            carried: {
              type: 'string',
              label: 'Carried over (JSON)',
              textarea: true
            },
            draftedAt: {
              type: 'string',
              label: 'When'
            }
          }
        }
      },
      // The office's ticks. A public event not listed here keeps its default.
      eventChoices: {
        type: 'array',
        label: 'Event ticks',
        fields: {
          add: {
            eventId: {
              type: 'string',
              label: 'Event',
              required: true
            },
            include: {
              type: 'boolean',
              label: 'In the bulletin'
            },
            membersOk: {
              type: 'boolean',
              label: 'Members-only: put it in the bulletin',
              def: false
            }
          }
        }
      }
    },
    group: {
      basics: {
        label: 'Bulletin',
        fields: [ 'weekOf', 'status', 'overflowOverride', 'drafted', 'eventChoices' ]
      },
      typed: {
        label: 'Typed boxes',
        fields: handSchema.map(([ key ]) => key)
      }
    }
  },
  handlers(self) {
    return {
      beforeSave: {
        titleAndDate(req, doc) {
          if (!DATE_RE.test(doc.weekOf || '')) {
            throw self.apos.error('invalid', 'Give the Sunday this bulletin is for.', { field: 'weekOf' });
          }
          // A bulletin is for a Sunday: its "Those Serving" reads the roster's
          // Sundays, so any other day shows every slot unfilled (a Monday
          // 11/30 bulletin did, 2026-11-25). Archiving a wrong one still works.
          if (!doc.archived && new Date(`${doc.weekOf}T12:00:00Z`).getUTCDay() !== 0) {
            throw self.apos.error('invalid', 'A bulletin is for a Sunday. Pick the Sunday it is for.', { field: 'weekOf' });
          }
          doc.title = `Bulletin ${doc.weekOf}`;
        },
        // Whatever Claude writes is flagged, and a Claude edit never clears a
        // flag; only a person's edit or confirmation does (LGC-160). Claude's
        // requests carry `aposAi` (the MCP's actingReq).
        async flagClaudeText(req, doc) {
          if (!req.aposAi) {
            return;
          }
          const stored = doc._id ? await self.apos.doc.db.findOne({ _id: doc._id }) : null;
          const flags = (doc.drafted || []).slice();
          for (const [ key, field ] of handSchema) {
            if (field.type === 'date') {
              continue;
            }
            const text = doc[key] || '';
            if (text === ((stored && stored[key]) || '')) {
              continue;
            }
            const at = flags.findIndex(item => item.field === key);
            if (text.trim() === '') {
              if (at !== -1) {
                flags.splice(at, 1);
              }
              continue;
            }
            const carried = (req.bulletinCarried && req.bulletinCarried[key]) || '[]';
            const entry = {
              _id: at === -1 ? self.apos.util.generateId() : flags[at]._id,
              field: key,
              carried,
              draftedAt: new Date().toISOString()
            };
            if (at === -1) {
              flags.push(entry);
            } else {
              flags[at] = entry;
            }
          }
          doc.drafted = flags;
        }
      },
      beforeInsert: {
        async oneAWeek(req, doc) {
          if (await self.apos.doc.db.findOne({
            type: self.name,
            weekOf: doc.weekOf
          })) {
            throw self.apos.error('invalid', 'There is already a bulletin for that Sunday.', { field: 'weekOf' });
          }
        }
      }
    };
  },
  methods(self) {
    const site = () => self.apos.modules['church-site'].options.site;
    const config = () => (site().bulletin || {});

    return {
      // Bulletins are built and signed off on /bulletin/<date>/edit. Apostrophe's
      // generic manager offered a Publish button that cannot work for them, so
      // the type stays out of the admin bar (LGC-87).
      addToAdminBar() {},
      siteConfig() {
        return site();
      },
      sheetSite() {
        return {
          ...site(),
          tagline: config().tagline
        };
      },
      sections() {
        return logic.withSwitches(config().switches || {});
      },
      async findWeek(req, date) {
        return self.find(req, { weekOf: date }).toObject();
      },
      // Birthdays and anniversaries from the directory, as plain data. Only
      // read when the church has switched the section on.
      async directory(req) {
        const people = await self.apos.person.find(req).toArray();
        const links = await self.apos.personRelationship.find(req, { kind: 'spouse' }).toArray();
        const byId = new Map(people.map(person => [ person._id, person ]));
        return {
          people: people.map(person => ({
            id: person._id,
            name: `${person.preferredName || person.firstName} ${person.lastName}`,
            firstName: person.preferredName || person.firstName,
            lastName: person.lastName,
            dateOfBirth: person.dateOfBirth,
            inactiveReason: person.inactiveReason,
            hiddenFields: person.hiddenFields
          })),
          relationships: links.map(link => {
            const a = byId.get((link.personAIds || [])[0]);
            const b = byId.get((link.personBIds || [])[0]);
            return {
              personA: a && a._id,
              personB: b && b._id,
              anniversary: link.anniversary,
              deceased: rules.relationshipDeceased([ a, b ])
            };
          })
        };
      },
      // The model for one week, from the saved bulletin (or a blank one) and
      // the church's records. `req` must be able to read people.
      async model(req, date, doc) {
        const sections = self.sections();
        const birthdays = sections.find(section => section.id === 'birthdays');
        const wantDirectory = birthdays.print;
        const standing = await self.apos.bulletinStanding.current(req);
        const sources = config().sources || {};
        // The published roster when there is one for these Sundays; until
        // then the church's demo source, or nothing.
        const rosterData = (self.apos.roster && await self.apos.roster.bulletinData(req, date)) ||
          (sources.roster
            ? sources.roster(date)
            : {
              assignments: [],
              names: {}
            });
        const directory = wantDirectory
          ? await self.directory(req)
          : {
            people: [],
            relationships: []
          };
        const hand = {};
        for (const [ key ] of handSchema) {
          if (doc && doc[key]) {
            hand[key] = doc[key];
          }
        }
        // Real events when the church has any; until then its demo source.
        const realEvents = self.apos.event ? await self.apos.event.bulletinData(req, date) : null;
        const eventChoices = {};
        for (const choice of (doc && doc.eventChoices) || []) {
          eventChoices[choice.eventId] = {
            include: choice.include,
            membersOk: choice.membersOk
          };
        }
        return logic.buildBulletin({
          weekOf: date,
          hand,
          standing,
          site: site(),
          assignments: rosterData.assignments,
          names: rosterData.names,
          events: realEvents || (sources.events ? sources.events(date) : []),
          eventChoices,
          drafted: self.draftedList(doc),
          optionalSections: config().optionalSections || [],
          includeBirthdays: wantDirectory,
          people: directory.people,
          relationships: directory.relationships,
          sections
        });
      },
      // The boxes still flagged "drafted by Claude": [{ field, carried }].
      draftedList(doc) {
        return ((doc && doc.drafted) || []).map(item => {
          let carried = [];
          try {
            carried = JSON.parse(item.carried || '[]');
          } catch (error) {
            carried = [];
          }
          return {
            field: item.field,
            carried: Array.isArray(carried) ? carried : []
          };
        });
      },
      // The hand sections with nothing typed, for sign-off (and the tool's
      // report). The church can list sections it may leave empty in
      // `bulletin.optionalSections`.
      emptyHand(doc) {
        const hand = {};
        for (const [ key ] of handSchema) {
          hand[key] = (doc && doc[key]) || '';
        }
        return logic.emptyHandSections(hand, self.sections(), config().optionalSections || []);
      },
      // The printed hand sections whose text Claude wrote and no person has read
      // yet, for sign-off (and the tool's report).
      unreadHand(doc) {
        return logic.draftedHandSections(self.draftedList(doc).map(item => item.field), self.sections());
      },
      // What the office typed and ticked, onto a bulletin doc. The one place
      // that decides which values count, so the live preview can never show
      // something Save would store differently (LGC-129).
      applyDraft(doc, { hand, eventChoices }) {
        const typed = hand && typeof hand === 'object' ? hand : {};
        const ticks = eventChoices && typeof eventChoices === 'object' && !Array.isArray(eventChoices) ? eventChoices : {};
        for (const [ key, field ] of handSchema) {
          if (typeof typed[key] === 'string') {
            const next = field.type === 'date' && !DATE_RE.test(typed[key]) ? '' : typed[key];
            // A person changing a box that Claude drafted takes it over.
            if (next !== (doc[key] || '')) {
              doc.drafted = (doc.drafted || []).filter(item => item.field !== key);
            }
            doc[key] = next;
          }
        }
        doc.eventChoices = Object.entries(ticks)
          .filter(([ , choice ]) => choice && typeof choice === 'object')
          .map(([ eventId, choice ]) => ({
            _id: self.apos.util.generateId(),
            eventId: String(eventId),
            // `include` is absent on a members-only event: only membersOk is sent.
            include: choice.include !== false,
            membersOk: choice.membersOk === true
          }));
        return doc;
      },
      // A person says they have read Claude's text in a box and want it as it
      // is. Never from Claude's own requests.
      async confirmDrafted(req, date, field) {
        if (req.aposAi) {
          throw self.apos.error('forbidden', 'Only a person can confirm text Claude wrote.');
        }
        const doc = await self.findWeek(req, date);
        if (!doc) {
          throw self.apos.error('notfound', 'Save the bulletin first.');
        }
        if (!(doc.drafted || []).some(item => item.field === field)) {
          // Editing the box already cleared its flag (the editor saves first).
          return doc;
        }
        doc.drafted = doc.drafted.filter(item => item.field !== field);
        return self.update(req, doc);
      },
      async save(req, date, body = {}) {
        const doc = await self.findWeek(req, date) || {
          ...self.newInstance(),
          title: `Bulletin ${date}`,
          weekOf: date
        };
        self.applyDraft(doc, body);
        doc.status = 'draft';
        doc.overflowOverride = false;
        return doc._id ? self.update(req, doc) : self.insert(req, doc);
      },
      // The sheet and the warnings for unsaved boxes. Reads only: the saved
      // week is copied, never changed, and nothing is inserted or updated.
      async preview(req, date, body = {}) {
        const saved = await self.findWeek(req, date);
        const draft = self.applyDraft({ ...(saved || {}) }, body);
        const model = await self.model(req, date, draft);
        const { logo } = await self.assets(req);
        return renderPreview({
          model,
          site: self.sheetSite(),
          logo,
          date
        });
      },
      // The rule for leaving draft: no panel may be full unless the office
      // says so. `overflow` is what the preview measured: [{ panel, lines }].
      async setStatus(req, date, {
        status, override = false, overflow = []
      }) {
        if (!STATUSES.includes(status)) {
          throw self.apos.error('invalid', 'Unknown status.');
        }
        const doc = await self.findWeek(req, date);
        if (!doc) {
          throw self.apos.error('notfound', 'Save the bulletin first.');
        }
        if (status === 'signedOff') {
          // A person writes the prayer list, the devotional, the announcements
          // and the figures (LGC-160); Claude never does.
          const empty = self.emptyHand(doc);
          if (empty.length) {
            throw self.apos.error('invalid', `Still empty: ${empty.map(section => section.title).join(', ')}. A person has to write ${empty.length === 1 ? 'it' : 'them'} before the bulletin can be signed off.`);
          }
          const unread = self.unreadHand(doc);
          if (unread.length) {
            throw self.apos.error('invalid', `Claude wrote text in: ${unread.map(section => section.title).join(', ')}. A person has to read ${unread.length === 1 ? 'it' : 'them'} and change it or confirm it before the bulletin can be signed off.`);
          }
          if (!Array.isArray(overflow) || !overflow.length) {
            throw self.apos.error('invalid', 'The preview has not measured the panels yet.');
          }
          const full = overflow.filter(item => item.lines > 0);
          if (full.length && override !== true) {
            throw self.apos.error('invalid', `Full: ${full.map(item => `${item.panel} by ${item.lines} line(s)`).join(', ')}. Shorten the text, or tick the box to sign off anyway.`);
          }
          doc.overflowOverride = full.length > 0;
        }
        doc.status = status;
        return self.update(req, doc);
      },
      adminOnly(req, res) {
        if (!self.apos.permission.isAdmin(req)) {
          res.status(req.user ? 403 : 404).send('Not found');
          return false;
        }
        return true;
      },
      validDate(req, res) {
        const date = req.params.date;
        if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date))) {
          res.status(404).send('Not found');
          return null;
        }
        return date;
      },
      // `fonts` and `logo` for a page. Screen pages link the fonts and the
      // logo; the PDF embeds both (`embed`), so it needs nothing from the site.
      async assets(req, { embed = false } = {}) {
        const church = self.apos.modules['church-site'];
        return {
          logo: await church.logo(req, { embed }),
          fontCss: church.fontFaceCss({ embed })
        };
      },
      // The week's birthdays and anniversaries slide (LGC-136) for the
      // Sunday `date`: the Monday to Saturday after it, from the directory,
      // with minors only when the church has switched them on.
      async slideHtml(req, date) {
        const announcements = site().announcements || {};
        const { people, relationships } = await self.directory(req);
        return logic.renderSlide({
          rows: logic.celebrationRows({
            people,
            relationships,
            sunday: date,
            includeMinors: announcements.includeMinors === true
          }),
          titleTop: req.t('church:slideTitleTop'),
          titleMain: req.t('church:slideTitleMain'),
          empty: req.t('church:slideEmpty'),
          colors: announcements.slide,
          fontCss: self.apos.modules['church-site'].fontFaceCss({ embed: true }),
          lang: req.locale || 'en'
        });
      },
      async png(html) {
        const { chromium } = require('playwright-core');
        const browser = await chromium.launch({ channel: process.env.BULLETIN_PDF_CHANNEL || 'chrome' });
        try {
          const page = await browser.newPage({ viewport: logic.SLIDE, deviceScaleFactor: 1 });
          await page.setContent(html, { waitUntil: 'load' });
          await page.evaluate(() => document.fonts.ready);
          // The fit script runs once the fonts are in; wait for its answer.
          await page.waitForFunction(() => window.__slideFit || !document.querySelector('.rows'));
          return await page.screenshot({ type: 'png', fullPage: false });
        } finally {
          await browser.close();
        }
      },
      async pdf(html) {
        // Same engine as the preview. playwright-core drives an installed
        // Google Chrome; BULLETIN_PDF_CHANNEL can name another channel.
        const { chromium } = require('playwright-core');
        const browser = await chromium.launch({ channel: process.env.BULLETIN_PDF_CHANNEL || 'chrome' });
        try {
          const page = await browser.newPage();
          await page.setContent(html, { waitUntil: 'load' });
          await page.evaluate(() => document.fonts.ready);
          return await page.pdf({
            width: `${logic.SHEET.widthIn}in`,
            height: `${logic.SHEET.heightIn}in`,
            printBackground: true,
            preferCSSPageSize: true,
            tagged: true
          });
        } finally {
          await browser.close();
        }
      },
      printHtml(view, { logo = null, fontCss = '' } = {}) {
        return logic.renderDocument({
          title: `Bulletin ${view.weekOf}`,
          head: `<style>${fontCss}\n${logic.sheetCss()}</style>`,
          body: logic.renderSheet(view, {
            site: self.sheetSite(),
            mode: 'print',
            logo
          }),
          script: logic.OVERFLOW_SCRIPT
        });
      }
    };
  },
  routes(self) {
    const safe = fn => async (req, res) => {
      try {
        await fn(req, res);
      } catch (error) {
        const status = {
          invalid: 400,
          notfound: 404,
          forbidden: 403
        }[error.name] || 500;
        if (status === 500) {
          self.apos.util.error(error);
        } else {
          // A refusal is logged so it can be traced; never the typed text.
          self.apos.util.warn(`[bulletin] refused ${req.method} ${req.path}: ${(error.data && error.data.message) || error.message}`);
        }
        res.status(status).json({ message: status === 500 ? 'Something went wrong.' : (error.data && error.data.message) || error.message });
      }
    };
    return {
      get: {
        // The office's list of weeks. Before /bulletin/:date so it matches first.
        '/bulletin': safe(async (req, res) => {
          if (!self.adminOnly(req, res)) {
            return;
          }
          const thisWeek = rules.bulletinSunday();
          const weeks = [];
          const start = new Date(`${thisWeek}T12:00:00Z`);
          for (let offset = -4; offset <= 4; offset++) {
            const day = new Date(start);
            day.setUTCDate(day.getUTCDate() + offset * 7);
            weeks.push(day.toISOString().slice(0, 10));
          }
          const docs = await self.find(req, { weekOf: { $in: weeks } }).toArray();
          const byDate = new Map(docs.map(doc => [ doc.weekOf, doc.status || 'draft' ]));
          res.set('Cache-Control', 'no-store');
          return self.sendPage(req, 'list', {
            weeks: weeks.reverse().map(date => ({
              date,
              status: byDate.get(date) || 'none',
              thisWeek: date === thisWeek
            }))
          });
        }),
        '/bulletin/this-week': (req, res) => {
          if (!self.adminOnly(req, res)) {
            return;
          }
          return res.redirect(`/bulletin/${rules.bulletinSunday()}/edit`);
        },
        '/bulletin/:date/edit': safe(async (req, res) => {
          const date = self.validDate(req, res);
          if (!date || !self.adminOnly(req, res)) {
            return;
          }
          const doc = await self.findWeek(req, date);
          const model = await self.model(req, date, doc);
          const { logo, fontCss } = await self.assets(req);
          // Earlier weeks, newest first; 12 reaches back over a few missed weeks.
          const earlier = await self.find(req, { weekOf: { $lt: date } }).sort({ weekOf: -1 }).limit(12).toArray();
          const textKeys = handSchema.filter(([ , field ]) => field.type !== 'date').map(([ key ]) => key);
          res.set('Cache-Control', 'no-store');
          return res.send(renderEditor({
            lastWeek: lastWeekText(earlier, date, textKeys),
            drafted: self.draftedList(doc),
            logo,
            fontCss,
            model,
            doc,
            site: self.sheetSite(),
            date,
            csrfName: self.apos.csrfCookieName,
            demoBanner: req.t('church:demoBanner'),
            figuresDefault: logic.previousSunday(date)
          }));
        }),
        '/bulletin/:date/print': safe(async (req, res) => {
          const date = self.validDate(req, res);
          if (!date || !self.adminOnly(req, res)) {
            return;
          }
          const model = await self.model(req, date, await self.findWeek(req, date));
          res.set('Cache-Control', 'no-store');
          return res.send(self.printHtml(logic.viewFor(model, 'print'), await self.assets(req)));
        }),
        // The birthdays slide for the announcement loop (LGC-136): ?view=html
        // shows the page it is made from, for checking; otherwise a PNG.
        '/bulletin/:date/birthdays.png': safe(async (req, res) => {
          const date = self.validDate(req, res);
          if (!date || !self.adminOnly(req, res)) {
            return;
          }
          const html = await self.slideHtml(req, date);
          res.set('Cache-Control', 'private, no-store');
          if (req.query.view === 'html') {
            return res.type('html').send(html);
          }
          const png = await self.png(html);
          res.set({
            'Content-Type': 'image/png',
            'Content-Disposition': `attachment; filename="birthdays-${date}.png"`
          });
          return res.send(png);
        }),
        '/bulletin/:date/pdf': safe(async (req, res) => {
          const date = self.validDate(req, res);
          if (!date || !self.adminOnly(req, res)) {
            return;
          }
          const model = await self.model(req, date, await self.findWeek(req, date));
          const pdf = await self.pdf(self.printHtml(logic.viewFor(model, 'print'), await self.assets(req, { embed: true })));
          res.set({
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="bulletin-${date}.pdf"`,
            'Cache-Control': 'no-store'
          });
          return res.send(pdf);
        })
      },
      post: {
        // "Fill the bulletin box" (LGC-228). Admin only; the CSRF check is
        // Apostrophe's own, as for the other POSTs. Never signs off or prints.
        '/bulletin/from-post/:postId': safe(async (req, res) => {
          if (!self.adminOnly(req, res)) {
            return;
          }
          const result = await fillFromPost(self, req, req.params.postId);
          res.set('Cache-Control', 'no-store');
          return res.json({
            ok: true,
            ...result,
            weekLabel: logic.longDate(result.weekOf),
            editUrl: `/bulletin/${result.weekOf}/edit`
          });
        }),
        '/bulletin/:date/save': safe(async (req, res) => {
          const date = self.validDate(req, res);
          if (!date || !self.adminOnly(req, res)) {
            return;
          }
          const doc = await self.save(req, date, req.body || {});
          return res.json({
            ok: true,
            status: doc.status
          });
        }),
        // Live preview (LGC-129): same renderer as the edit page, print and PDF.
        // Stores nothing, so nothing is written until Save.
        '/bulletin/:date/preview': safe(async (req, res) => {
          const date = self.validDate(req, res);
          if (!date || !self.adminOnly(req, res)) {
            return;
          }
          const result = await self.preview(req, date, req.body || {});
          res.set('Cache-Control', 'no-store');
          return res.json(result);
        }),
        '/bulletin/:date/confirm': safe(async (req, res) => {
          const date = self.validDate(req, res);
          if (!date || !self.adminOnly(req, res)) {
            return;
          }
          const doc = await self.confirmDrafted(req, date, String((req.body || {}).field || ''));
          return res.json({
            ok: true,
            drafted: self.draftedList(doc).map(item => item.field)
          });
        }),
        '/bulletin/:date/status': safe(async (req, res) => {
          const date = self.validDate(req, res);
          if (!date || !self.adminOnly(req, res)) {
            return;
          }
          const doc = await self.setStatus(req, date, req.body || {});
          return res.json({
            ok: true,
            status: doc.status
          });
        })
      }
    };
  }
};
