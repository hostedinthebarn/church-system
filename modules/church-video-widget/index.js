// A YouTube or Vimeo video, framed from the address the editor pastes (LGC-142).
// The title is required: it is what a screen reader says for the frame.
const { videoEmbed } = require('../../lib/embeds.js');

module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetVideo',
    icon: 'church-video-icon',
    description: 'church:widgetVideoDescription'
  },
  icons: { 'church-video-icon': 'Video' },
  fields: {
    add: {
      url: {
        type: 'url',
        label: 'church:widgetVideoUrl',
        help: 'church:widgetVideoUrlHelp',
        required: true
      },
      videoTitle: {
        type: 'string',
        label: 'church:widgetVideoTitle',
        help: 'church:widgetVideoTitleHelp',
        required: true
      },
      caption: {
        type: 'string',
        label: 'church:widgetCaption'
      }
    }
  },
  extendMethods(self) {
    return {
      async load(_super, req, widgets) {
        await _super(req, widgets);
        for (const widget of widgets) {
          widget._embed = videoEmbed(widget.url);
        }
      }
    };
  }
};
