// A picture with required alt text, a caption, an optional link and a size (LGC-140).
const { imageFields } = require('../content-page/lib/blocks.js');

module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetImageBlock',
    icon: 'church-image-icon',
    description: 'church:widgetImageDescription'
  },
  icons: { 'church-image-icon': 'Image' },
  fields: {
    add: {
      ...imageFields(),
      linkUrl: {
        type: 'url',
        label: 'church:widgetImageLink'
      },
      size: {
        type: 'select',
        label: 'church:widgetImageSize',
        def: 'full',
        choices: [
          {
            label: 'church:widgetImageSizeSmall',
            value: 'small'
          },
          {
            label: 'church:widgetImageSizeMedium',
            value: 'medium'
          },
          {
            label: 'church:widgetImageSizeFull',
            value: 'full'
          }
        ]
      }
    }
  }
};
