// The blog's own page (LGC-142): the list of posts, newest first, and each post at
// /blog/<title-slug>. The page's description is what search engines show for the list.
module.exports = {
  extend: '@apostrophecms/piece-page-type',
  options: {
    label: 'church:blogPageLabel',
    pieceModuleName: 'blog-post',
    perPage: 10
  },
  fields: {
    add: {
      metaDescription: {
        type: 'string',
        label: 'church:metaDescription',
        help: 'church:metaDescriptionHelp',
        textarea: true,
        max: 300
      }
    }
  }
};
