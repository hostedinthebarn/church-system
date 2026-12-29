// A list of short items, each a heading and a line or two: the leaders and their
// roles, the mission's points, the youth groups (LGC-142).
module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetCards',
    icon: 'church-cards-icon',
    description: 'church:widgetCardsDescription'
  },
  icons: { 'church-cards-icon': 'ViewGrid' },
  fields: {
    add: {
      heading: {
        type: 'string',
        label: 'church:widgetCardsHeading'
      },
      items: {
        type: 'array',
        label: 'church:widgetCardsItems',
        titleField: 'title',
        required: true,
        fields: {
          add: {
            title: {
              type: 'string',
              label: 'church:widgetCardsItemTitle',
              required: true
            },
            text: {
              type: 'string',
              label: 'church:widgetCardsItemText',
              textarea: true
            },
            link: {
              type: 'url',
              label: 'church:widgetButtonLink',
              help: 'church:widgetButtonLinkHelp'
            },
            linkLabel: {
              type: 'string',
              label: 'church:widgetCardLinkLabel',
              help: 'church:widgetCardLinkHelp'
            }
          }
        }
      }
    }
  }
};
