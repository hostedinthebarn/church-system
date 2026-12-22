// A thin line or plain space between blocks (LGC-140).
const { sizes } = require('../content-page/lib/blocks.js');

module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetDivider',
    icon: 'church-divider-icon',
    description: 'church:widgetDividerDescription'
  },
  icons: { 'church-divider-icon': 'Minus' },
  fields: {
    add: {
      kind: {
        type: 'select',
        label: 'church:widgetDividerKind',
        def: 'line',
        choices: [
          {
            label: 'church:widgetDividerLine',
            value: 'line'
          },
          {
            label: 'church:widgetDividerSpace',
            value: 'space'
          }
        ]
      },
      height: {
        type: 'select',
        label: 'church:widgetDividerHeight',
        def: 'medium',
        choices: sizes
      }
    }
  }
};
