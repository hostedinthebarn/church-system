// A full-width band (LGC-140): background, padding and width, holding blocks.
const { sectionBlocks, sizes } = require('../content-page/lib/blocks.js');

module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetSection',
    icon: 'church-section-icon',
    description: 'church:widgetSectionDescription'
  },
  icons: { 'church-section-icon': 'ViewAgenda' },
  fields: {
    add: {
      background: {
        type: 'select',
        label: 'church:widgetBackground',
        def: 'plain',
        choices: [
          {
            label: 'church:widgetBackgroundPlain',
            value: 'plain'
          },
          {
            label: 'church:widgetBackgroundPanel',
            value: 'panel'
          },
          {
            label: 'church:widgetBackgroundBrand',
            value: 'brand'
          }
        ]
      },
      backgroundImage: {
        type: 'attachment',
        fileGroup: 'images',
        label: 'church:widgetBackgroundImage',
        help: 'church:widgetBackgroundImageHelp'
      },
      padding: {
        type: 'select',
        label: 'church:widgetPadding',
        def: 'medium',
        choices: sizes
      },
      width: {
        type: 'select',
        label: 'church:widgetWidth',
        def: 'standard',
        choices: [
          {
            label: 'church:widgetWidthNarrow',
            value: 'narrow'
          },
          {
            label: 'church:widgetWidthStandard',
            value: 'standard'
          },
          {
            label: 'church:widgetWidthFull',
            value: 'full'
          }
        ]
      },
      content: {
        type: 'area',
        label: 'church:widgetSectionContent',
        options: { widgets: sectionBlocks() }
      }
    }
  }
};
