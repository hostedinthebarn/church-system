// A blog post (LGC-218): a title, a date, a picture, the post itself as blocks
// and the sentence search engines show. The posts are listed by the Blog page
// type (modules/blog-page), newest first.
const { sectionBlocks } = require('../content-page/lib/blocks.js');
const metaDescription = require('../../lib/meta-description.js');

module.exports = {
  extend: '@apostrophecms/piece-type',
  options: {
    label: 'church:blogLabel',
    pluralLabel: 'church:blogPluralLabel',
    // Newest first, in the admin and on the public list.
    sort: { publishedAt: -1 },
    searchable: true,
    // G,B is the bulletin's; G,O (blOg) was free.
    shortcut: 'G,O'
  },
  fields: {
    add: {
      publishedAt: {
        type: 'date',
        label: 'church:blogDate',
        required: true
      },
      _image: {
        type: 'relationship',
        label: 'church:blogImage',
        help: 'church:blogImageHelp',
        withType: '@apostrophecms/image',
        max: 1
      },
      imageAlt: {
        type: 'string',
        label: 'church:blogImageAlt',
        help: 'church:blogImageAltHelp'
      },
      main: {
        type: 'area',
        label: 'church:blogBody',
        options: {
          widgets: {
            'church-section': {},
            ...sectionBlocks()
          }
        }
      },
      metaDescription
    },
    group: {
      basics: {
        label: 'church:blogBody',
        fields: [ 'title', 'publishedAt', '_image', 'imageAlt', 'main' ]
      },
      seo: {
        label: 'church:metaDescriptionGroup',
        fields: [ 'metaDescription' ]
      }
    }
  },
  columns: {
    add: {
      publishedAt: { label: 'church:blogDate' }
    }
  }
};
