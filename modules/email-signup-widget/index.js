// An email-list sign-up block an editor can place in a content area (LGC-193).
// It is a link to the church's hosted Mailchimp form: nothing is collected or
// stored here. The form's address is the "Email list sign-up link" in the site
// settings, else mailchimpUrl in the site config; with neither, the block draws
// nothing at all (no empty heading or dead button).
module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:signupWidgetLabel',
    icon: 'email-icon'
  },
  fields: {
    add: {
      heading: {
        type: 'string',
        label: 'church:signupWidgetHeadingLabel',
        help: 'church:signupWidgetHeadingHelp'
      },
      buttonLabel: {
        type: 'string',
        label: 'church:signupWidgetButtonLabel',
        help: 'church:signupWidgetButtonHelp'
      }
    }
  },
  methods(self) {
    return {
      // The address as the site settings and config give it, '' when unset.
      signupUrl(req) {
        const info = self.apos.modules['church-site'].info(req.data && req.data.global);
        return info.mailchimpUrl || '';
      }
    };
  },
  extendMethods(self) {
    return {
      async load(_super, req, widgets) {
        await _super(req, widgets);
        const url = self.signupUrl(req);
        for (const widget of widgets) {
          widget._signupUrl = url;
        }
      }
    };
  }
};
