// The weekly bulletin's typed boxes, and the helper that starts a week (LGC-208).
// A bulletin is one record per Sunday, viewed and edited by the office only. These
// tools run as the signed-in office person and keep to drafts themselves: the status
// goes back to draft on every save, a bulletin that is signed off or printed is
// refused, and the status, the sign-off and the event ticks are never in the
// allow-list. A person signs a bulletin off on the site.
const tools = require('../../../lib/mcp-tools.js');
const { prefillWeek } = require('../../bulletin/lib/prefill.js');

const DATE_PATTERN = '^\\d{4}-\\d{2}-\\d{2}$';
const MAX_TEXT = 10000;
const NOTE = 'Saved as a draft. A person reads it and signs the bulletin off on the site.';

// The boxes Claude may fill, and what each is.
const BOXES = {
  prayerRequests: 'longtext',
  continuePraying: 'longtext',
  shutIns: 'longtext',
  military: 'longtext',
  devotional: 'longtext',
  announcements: 'longtext',
  figuresDate: 'date',
  figures: 'longtext'
};
// An edit takes a signed-off bulletin back to draft, as the office's own save does.
const RESET_ON_EDIT = {
  status: 'draft',
  overflowOverride: false
};

function boxSchema(kind, name) {
  return kind === 'date'
    ? {
      type: 'string',
      pattern: DATE_PATTERN,
      description: `${name}, YYYY-MM-DD.`
    }
    : {
      type: 'string',
      maxLength: MAX_TEXT,
      description: `${name}. Plain text: a blank line between paragraphs, a line starting "- " is a list item.`
    };
}

module.exports = {
  register(self) {
    const { ai } = self.apos;
    const weekOf = {
      type: 'string',
      pattern: DATE_PATTERN,
      description: 'The Sunday, YYYY-MM-DD. The coming Sunday (today, on a Sunday) if left out.'
    };
    ai.addTool({
      name: 'bulletin_get_week',
      label: 'Read a week\'s bulletin',
      description: 'Reads the typed boxes of one week\'s bulletin (prayer list, devotional, announcements, ' +
        'figures), and which boxes Claude wrote that a person has not yet confirmed. The office only. Read only.',
      kind: 'query',
      tags: [ 'mcp' ],
      input: {
        type: 'object',
        properties: { weekOf },
        additionalProperties: false
      },
      maxResultChars: 120000,
      handler: 'church-mcp:bulletinGetWeek'
    });
    ai.addTool({
      name: 'bulletin_update_draft',
      label: 'Save a week\'s bulletin boxes as a draft',
      description: 'Saves the typed boxes of one week\'s bulletin as a DRAFT, creating the week if it has none. ' +
        'Only the boxes in `fields` are changed; the rest stay as they are. What Claude writes is flagged as ' +
        'drafted by Claude until a person edits or confirms that box. A bulletin that is already signed off or ' +
        'printed is refused. Claude cannot sign a bulletin off or print it. The office only.',
      kind: 'action',
      tags: [ 'mcp' ],
      input: {
        type: 'object',
        properties: {
          weekOf,
          fields: {
            type: 'object',
            properties: Object.fromEntries(
              Object.entries(BOXES).map(([ name, kind ]) => [
                name,
                boxSchema(kind, name)
              ])
            ),
            additionalProperties: false,
            minProperties: 1
          }
        },
        required: [ 'weekOf', 'fields' ],
        additionalProperties: false
      },
      handler: 'church-mcp:bulletinUpdateDraft'
    });
    ai.addTool({
      name: 'bulletin_prefill_week',
      label: 'Start a week\'s bulletin',
      description: 'Starts one week\'s bulletin draft for the person building it. Leave weekOf out for the coming ' +
        'Sunday. It carries over last week\'s announcements that still apply, only into an empty Announcements box, ' +
        'and flags them as drafted by Claude. It then reports what the church\'s records already fill (the serving ' +
        'roster, events, the set-once blocks, birthdays if the church has them on) and which sections only a person ' +
        'can write. It never writes the prayer list, devotional or figures, never changes text a person typed, and ' +
        'cannot sign off. A bulletin already signed off or printed is refused. The office only.',
      kind: 'action',
      tags: [ 'mcp' ],
      input: {
        type: 'object',
        properties: { weekOf },
        additionalProperties: false
      },
      maxResultChars: 120000,
      handler: 'church-mcp:bulletinPrefillWeek'
    });
  },

  methods(self) {
    const bulletin = () => self.apos.modules.bulletin;
    const find = (req, date) => bulletin().find(req, { weekOf: date }).toObject();

    function view(doc, date) {
      const typed = {};
      for (const name of Object.keys(BOXES)) {
        typed[name] = tools.clip(doc && doc[name], MAX_TEXT);
      }
      return {
        weekOf: date,
        exists: Boolean(doc),
        aposDocId: (doc && doc.aposDocId) || null,
        status: (doc && doc.status) || null,
        fields: typed,
        draftedByClaude: ((doc && doc.drafted) || []).map(item => item.field)
      };
    }

    return {
      async bulletinGetWeek(req, args) {
        return self.churchTool('bulletin_get_week', req, args, {}, async acting => {
          const date = self.dateArg('weekOf', args.weekOf) ?? self.bulletinSunday();
          return view(await find(acting, date), date);
        });
      },

      async bulletinUpdateDraft(req, args) {
        return self.churchTool('bulletin_update_draft', req, args, {}, async acting => {
          const date = self.dateArg('weekOf', args.weekOf);
          const typed = Object.fromEntries(
            Object.entries(args.fields || {})
              .filter(([ name, value ]) => name in BOXES && value !== undefined)
          );
          if (!Object.keys(typed).length) {
            throw self.refuse(`Give at least one box to change: ${Object.keys(BOXES).join(', ')}.`);
          }
          self.dateArg('figuresDate', typed.figuresDate);
          const existing = await find(acting, date);
          if (existing && existing.status !== 'draft') {
            throw self.refuse('That week\'s bulletin is already signed off or printed. ' +
              'Ask the office to reopen it before changing it.');
          }
          // The stored draft is loaded here and only the allow-listed boxes copied
          // onto it: nothing of the document comes from the caller.
          const saved = existing
            ? await bulletin().update(acting, {
              ...existing,
              ...typed,
              ...RESET_ON_EDIT
            })
            : await bulletin().insert(acting, {
              ...bulletin().newInstance(),
              ...typed,
              title: `Bulletin ${date}`,
              weekOf: date,
              status: 'draft'
            });
          return {
            ...view(saved, date),
            changed: Object.keys(typed),
            note: NOTE
          };
        });
      },

      async bulletinPrefillWeek(req, args) {
        return self.churchTool('bulletin_prefill_week', req, args, {}, async acting => {
          const date = self.dateArg('weekOf', args.weekOf) ?? self.bulletinSunday();
          return prefillWeek(bulletin(), acting, date);
        });
      }
    };
  }
};
