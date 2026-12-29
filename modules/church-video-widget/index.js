// A YouTube video, played from the privacy-enhanced (no-cookie) address, with a
// required title the player is announced by (LGC-216).
const embeds = require('../../lib/embeds.js');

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
      videoUrl: {
        type: 'url',
        label: 'church:widgetVideoUrl',
        help: 'church:widgetVideoUrlHelp',
        required: true
      },
      title: {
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
          widget._embedUrl = embeds.youtubeEmbedUrl(widget.videoUrl);
        }
      }
    };
  }
};
