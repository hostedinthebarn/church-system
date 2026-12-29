// The Blog page (LGC-218): the list of posts at the page's address and each
// post below it. It pairs with the `blog` piece type by name.
const metaDescription = require('../../lib/meta-description.js');

module.exports = {
  extend: '@apostrophecms/piece-page-type',
  options: {
    label: 'church:blogPageLabel',
    perPage: 10
  },
  fields: {
    add: { metaDescription },
    group: {
      seo: {
        label: 'church:metaDescriptionGroup',
        fields: [ 'metaDescription' ]
      }
    }
  }
};
