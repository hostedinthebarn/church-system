// A grid of pictures, each with its own required alt text and an optional caption
// (LGC-142). The same rule as the single picture block: alt is the editor's words.
const { imageFields } = require('../content-page/lib/blocks.js');

module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetGallery',
    icon: 'church-gallery-icon',
    description: 'church:widgetGalleryDescription'
  },
  icons: { 'church-gallery-icon': 'ImageMultiple' },
  fields: {
    add: {
      heading: {
        type: 'string',
        label: 'church:widgetGalleryHeading'
      },
      items: {
        type: 'array',
        label: 'church:widgetGalleryItems',
        titleField: 'alt',
        required: true,
        fields: { add: imageFields() }
      }
    }
  }
};
