// A blog post (LGC-142): the old site's three posts, and the place Scott's weekly
// update lands when LGC-131 is decided. A post is a title, a date, a short summary
// (the list shows it and search engines read it) and a body made of the same blocks
// as a content page. Posts are drafts until a person publishes them.
const { richText } = require('../content-page/lib/blocks.js');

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
  }
};
