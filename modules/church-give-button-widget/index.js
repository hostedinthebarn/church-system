// A Give button (LGC-217, LGC-140 PR C). The address is "Online giving link"
// in the site settings, else giveUrl in the site config: an editor never types
// it. With neither set, the block draws nothing (no dead button).
module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetGive',
    icon: 'church-give-icon',
    description: 'church:widgetGiveDescription'
  },
  icons: { 'church-give-icon': 'HandHeartOutline' },
  fields: {
    add: {
      label: {
        type: 'string',
        label: 'church:widgetButtonLabel',
        help: 'church:widgetGiveLabelHelp'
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
  },
  extendMethods(self) {
    return {
      async load(_super, req, widgets) {
        await _super(req, widgets);
        const { giveUrl } = self.apos.modules['church-site'].info(req.data && req.data.global);
        for (const widget of widgets) {
          widget._giveUrl = giveUrl;
        }
      }
    };
  }
};
