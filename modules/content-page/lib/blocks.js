// The blocks the office can add to a content page (LGC-140, PR A). One place
// lists them, so the page, the section and the columns offer the same set.
// Every label, help text and default is an interface string (church: namespace);
// no church value (name, URL, address) is written here.

// Rich text limited to the site's heading styles and plain formatting: no
// colour or font pickers, so contrast and the theme can't be broken. H1 is
// the page title, so the blocks start at H2.
const richText = {
  toolbar: [ 'styles', '|', 'bold', 'italic', 'link', 'bulletList', 'orderedList', 'blockquote' ],
  styles: [
    {
      tag: 'p',
      label: 'apostrophe:richTextParagraph'
    },
    {
      tag: 'h2',
      label: 'apostrophe:richTextH2'
    },
    {
      tag: 'h3',
      label: 'apostrophe:richTextH3'
    },
    {
      tag: 'h4',
      label: 'apostrophe:richTextH4'
    }
  ],
  insert: []
};

// The blocks that go inside a column (or straight into a section).
const leaf = () => ({
  '@apostrophecms/rich-text': richText,
  'church-image': {},
  'church-image-text': {},
  'church-button': {},
  'church-give-button': {},
  'church-social-links': {},
  'church-divider': {},
  'church-contact-form': {},
  'church-gallery': {},
  'church-video': {},
  'church-map': {},
  'church-audio': {},
  'church-cards': {},
  'email-signup': {},
  'church-events': {}
});

// What a section holds: a columns block first (the usual layout), then the leaf blocks.
const sectionBlocks = () => ({
  'church-columns': {},
  ...leaf()
});

const sizes = [
  {
    label: 'church:widgetSizeSmall',
    value: 'small'
  },
  {
    label: 'church:widgetSizeMedium',
    value: 'medium'
  },
  {
    label: 'church:widgetSizeLarge',
    value: 'large'
  }
];

// Image fields shared by the image and the image-and-text blocks. Alt text is
// required unless the editor ticks "decorative".
const imageFields = () => ({
  _image: {
    type: 'relationship',
    withType: '@apostrophecms/image',
    label: 'church:widgetImage',
    max: 1,
    required: true
  },
  decorative: {
    type: 'boolean',
    label: 'church:widgetDecorative',
    help: 'church:widgetDecorativeHelp',
    def: false
  },
  alt: {
    type: 'string',
    label: 'church:widgetAlt',
    help: 'church:widgetAltHelp',
    required: true,
    if: { decorative: false }
  },
  caption: {
    type: 'string',
    label: 'church:widgetCaption'
  }
});

module.exports = {
  richText,
  leaf,
  sectionBlocks,
  sizes,
  imageFields
};
