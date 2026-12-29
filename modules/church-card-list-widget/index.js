// A row of cards: a title, a few words, and an optional link each (LGC-217,
// LGC-140 PR C). Flat on purpose: one array of plain fields, no nested areas,
// so the editor stays a simple form. Links to other websites open in a new tab.
module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetCardList',
    icon: 'church-card-list-icon',
    description: 'church:widgetCardListDescription'
  },
  icons: { 'church-card-list-icon': 'ViewGridOutline' },
  fields: {
    add: {
      cards: {
        type: 'array',
        label: 'church:widgetCards',
        titleField: 'title',
        required: true,
        min: 1,
        max: 12,
        fields: {
          add: {
            title: {
              type: 'string',
              label: 'church:widgetCardTitle',
              required: true
            },
            text: {
              type: 'string',
              textarea: true,
              label: 'church:widgetCardText'
            },
            linkLabel: {
              type: 'string',
              label: 'church:widgetCardLinkLabel',
              help: 'church:widgetCardLinkHelp'
            },
            link: {
              type: 'url',
              label: 'church:widgetButtonLink',
              help: 'church:widgetButtonLinkHelp'
            }
          }
        }
      }
    }
  }
};
