// The general "Content page" (LGC-140): a title and one main area the office
// fills with blocks (sections, columns, text, images, buttons). It is the
// Squarespace-style page: add a block, type in place, drag to reorder.
const { sectionBlocks } = require('./lib/blocks.js');

module.exports = {
  extend: '@apostrophecms/page-type',
  options: {
    label: 'church:contentPageLabel'
  },
  fields: {
    add: {
      _banner: {
        type: 'relationship',
        label: 'church:contentPageBanner',
        help: 'church:contentPageBannerHelp',
        withType: '@apostrophecms/image',
        max: 1
      },
      metaDescription: {
        type: 'string',
        label: 'church:metaDescription',
        help: 'church:metaDescriptionHelp',
        textarea: true,
        max: 300
      },
      main: {
        type: 'area',
        label: 'church:contentPageMain',
        options: {
          widgets: {
            'church-section': {},
            ...sectionBlocks()
          }
        }
      }
    },
    group: {
      basics: {
        label: 'church:contentPageMain',
        fields: [ 'title', '_banner', 'main' ]
      },
      seo: {
        label: 'church:metaDescription',
        fields: [ 'metaDescription' ]
      }
    }
  }
};
