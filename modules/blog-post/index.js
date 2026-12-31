// A blog post (LGC-142): the old site's three posts, and the place the weekly
// update lands (LGC-131; its bulletin button is LGC-228). A post is a title, a date, a short summary
// (the list shows it and search engines read it) and a body made of the same blocks
// as a content page. Posts are drafts until a person publishes them.
const { richText } = require('../content-page/lib/blocks.js');
const { todayIn } = require('../../lib/events-block.js');
const { timeZone } = require('../../lib/time-zone.js');

module.exports = {
  extend: '@apostrophecms/piece-type',
  options: {
    label: 'church:blogPostLabel',
    pluralLabel: 'church:blogPostPluralLabel',
    // Newest first, in the admin lists and on the blog page
    sort: { publishedOn: -1 },
    searchable: true
  },
  fields: {
    add: {
      publishedOn: {
        type: 'date',
        label: 'church:blogPublishedOn',
        required: true
      },
      summary: {
        type: 'string',
        label: 'church:blogSummary',
        help: 'church:blogSummaryHelp',
        textarea: true,
        max: 300
      },
      body: {
        type: 'area',
        label: 'church:blogBody',
        options: {
          widgets: {
            '@apostrophecms/rich-text': richText,
            'church-image': {},
            'church-gallery': {},
            'church-video': {},
            'church-button': {},
            'church-divider': {}
          }
        }
      }
    },
    group: {
      basics: {
        label: 'church:blogBody',
        fields: [ 'title', 'publishedOn', 'summary', 'body' ]
      }
    }
  },
  init(self) {
    // "Fill the bulletin box" (LGC-228): in the menu of a post that has been
    // published, for people who can edit it. modules/blog-post/ui/apos/apps
    // sends the click to /bulletin/from-post/<id>, which does the work and
    // refuses a draft-only post, so the button is a convenience, not the check.
    self.apos.doc.addContextOperation({
      action: 'church-bulletin-from-post',
      context: 'update',
      type: 'event',
      label: 'church:bulletinFromPostButton',
      conditions: [ 'canEdit' ],
      if: {
        type: self.__meta.name,
        lastPublishedAt: { $exists: true }
      }
    });
  },
  extendMethods(self) {
    return {
      // A new post is dated today, as the church sees it, unless the caller names
      // a date. Claude's draft of the weekly update leaves the date out when the
      // author gives none (LGC-231), and a date is required to publish. The importer sets
      // its own, so its "set it by hand" warning still holds.
      newInstance(_super) {
        return {
          ..._super(),
          publishedOn: todayIn(timeZone())
        };
      }
    };
  }
};
