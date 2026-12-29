// The general "Content page" (LGC-140): a title and one main area the office
// fills with blocks (sections, columns, text, images, buttons). It is the
// Squarespace-style page: add a block, type in place, drag to reorder.
const { sectionBlocks } = require('./lib/blocks.js');
const metaDescription = require('../../lib/meta-description.js');

module.exports = {
  extend: '@apostrophecms/page-type',
  options: {
    label: 'church:contentPageLabel'
  },
  fields: {
    add: {
      main: {
        type: 'area',
        label: 'church:contentPageMain',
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
        label: 'church:contentPageMain',
        fields: [ 'title', 'main' ]
      },
      seo: {
        label: 'church:metaDescriptionGroup',
        fields: [ 'metaDescription' ]
      }
    }
  }
};
