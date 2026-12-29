// A map of an address, with a plain link to open it (LGC-142). The address is typed
// into the block: nothing here names a place.
const { mapEmbed, mapLink } = require('../../lib/embeds.js');

module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetMap',
    icon: 'church-map-icon',
    description: 'church:widgetMapDescription'
  },
  icons: { 'church-map-icon': 'MapMarker' },
  fields: {
    add: {
      address: {
        type: 'string',
        label: 'church:widgetMapAddress',
        help: 'church:widgetMapAddressHelp',
        required: true,
        max: 200
      },
      mapTitle: {
        type: 'string',
        label: 'church:widgetMapTitle',
        help: 'church:widgetMapTitleHelp',
        required: true
      }
    }
  },
  extendMethods(self) {
    return {
      async load(_super, req, widgets) {
        await _super(req, widgets);
        for (const widget of widgets) {
          widget._embed = mapEmbed(widget.address);
          widget._link = mapLink(widget.address);
        }
      }
    };
  }
};
