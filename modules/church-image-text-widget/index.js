// A picture beside text, image on the left or right; stacks on a phone (LGC-140).
const { imageFields, richText } = require('../content-page/lib/blocks.js');

module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetImageText',
    icon: 'church-image-text-icon',
    description: 'church:widgetImageTextDescription'
  },
  icons: { 'church-image-text-icon': 'ViewSplitVertical' },
  fields: {
    add: {
      ...imageFields(),
      imageSide: {
        type: 'select',
        label: 'church:widgetImageSide',
        def: 'left',
        choices: [
          {
            label: 'church:widgetImageLeft',
            value: 'left'
          },
          {
            label: 'church:widgetImageRight',
            value: 'right'
          }
        ]
      },
      content: {
        type: 'area',
        label: 'church:widgetText',
        options: { widgets: { '@apostrophecms/rich-text': richText } }
      }
    }
  }
};
