// An OpenStreetMap of the church and a Google Maps directions link (LGC-216).
// The place is never typed into the block: the coordinates and the address come
// from the site settings (falling back to the site's config), so the block is
// the same for every church. With no coordinates it shows the address and the
// directions link only.
const embeds = require('../../lib/embeds.js');

// Width of the map's box in degrees of longitude.
const SPANS = {
  close: 0.006,
  town: 0.02,
  area: 0.08
};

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
      title: {
        type: 'string',
        label: 'church:widgetMapTitle',
        help: 'church:widgetMapTitleHelp',
        required: true
      },
      zoom: {
        type: 'select',
        label: 'church:widgetMapZoom',
        def: 'town',
        choices: [
          {
            label: 'church:widgetMapZoomClose',
            value: 'close'
          },
          {
            label: 'church:widgetMapZoomTown',
            value: 'town'
          },
          {
            label: 'church:widgetMapZoomArea',
            value: 'area'
          }
        ]
      },
      showAddress: {
        type: 'boolean',
        label: 'church:widgetMapShowAddress',
        def: true
      }
    }
  },
  extendMethods(self) {
    return {
      async load(_super, req, widgets) {
        await _super(req, widgets);
        const info = self.apos.modules['church-site'].info(req.data && req.data.global);
        const coords = embeds.coordinates(info.latitude, info.longitude);
        for (const widget of widgets) {
          widget._map = {
            address: info.address,
            embedUrl: embeds.osmEmbedUrl(coords, SPANS[widget.zoom] || SPANS.town),
            largerUrl: embeds.osmLargerUrl(coords),
            directionsUrl: embeds.googleDirectionsUrl(info.address, coords)
          };
        }
      }
    };
  }
};
