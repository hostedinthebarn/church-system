// The contact form as a block on a content page (LGC-190). Draws the same
// form as /contact and posts there. With no office address in the site
// config the block draws nothing for visitors; editors see why.
module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:contactWidgetLabel',
    icon: 'email-icon'
  },
  fields: {
    add: {
      heading: {
        type: 'string',
        label: 'church:contactWidgetHeading',
        help: 'church:contactWidgetHeadingHelp'
      }
    }
  },
  extendMethods(self) {
    return {
      async load(_super, req, widgets) {
        await _super(req, widgets);
        const contact = self.apos.churchContact;
        const on = contact.isOn();
        for (const widget of widgets) {
          widget._contactOn = on;
          widget._contact = on ? contact.formData(req) : null;
        }
      }
    };
  }
};
