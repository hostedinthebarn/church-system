// A button or link-styled-as-one: label, link, primary or secondary (LGC-140).
// Links that start with http(s) open in a new tab and say so to screen readers.
module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetButton',
    icon: 'church-button-icon',
    description: 'church:widgetButtonDescription'
  },
  icons: { 'church-button-icon': 'GestureTapButton' },
  fields: {
    add: {
      label: {
        type: 'string',
        label: 'church:widgetButtonLabel',
        required: true
      },
      link: {
        type: 'url',
        label: 'church:widgetButtonLink',
        help: 'church:widgetButtonLinkHelp',
        required: true
      },
      style: {
        type: 'select',
        label: 'church:widgetButtonStyle',
        def: 'primary',
        choices: [
          {
            label: 'church:widgetButtonPrimary',
            value: 'primary'
          },
          {
            label: 'church:widgetButtonSecondary',
            value: 'secondary'
          }
        ]
      }
    }
  }
};
