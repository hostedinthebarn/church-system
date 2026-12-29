// The "meta description" field (LGC-218): the sentence a search engine shows
// under a page's link. Shared by every page or piece type that offers it.
module.exports = {
  type: 'string',
  textarea: true,
  label: 'church:metaDescription',
  help: 'church:metaDescriptionHelp',
  max: 300
};
