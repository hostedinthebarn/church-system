// The follow-us icons as a block (LGC-217, LGC-140 PR C). The addresses are
// never typed here: they come from the site settings (Facebook, Instagram,
// YouTube, podcast), else the site config, the same as the footer. With none
// set, the block draws nothing at all.
module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetSocialLinks',
    icon: 'church-social-links-icon',
    description: 'church:widgetSocialLinksDescription'
  },
  icons: { 'church-social-links-icon': 'AccountGroupOutline' },
  fields: {
    add: {
      heading: {
        type: 'string',
        label: 'church:signupWidgetHeadingLabel',
        help: 'church:widgetSocialLinksHeadingHelp'
      }
    }
  },
  extendMethods(self) {
    return {
      async load(_super, req, widgets) {
        await _super(req, widgets);
        const info = self.apos.modules['church-site'].info(req.data && req.data.global);
        for (const widget of widgets) {
          widget._info = info;
        }
      }
    };
  }
};
