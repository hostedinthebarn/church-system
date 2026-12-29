// A SoundCloud or Apple Podcasts player, or a plain audio file, with a required
// title (LGC-216). An address it can't play shows as a link instead.
const embeds = require('../../lib/embeds.js');

module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetAudio',
    icon: 'church-audio-icon',
    description: 'church:widgetAudioDescription'
  },
  icons: { 'church-audio-icon': 'Headphones' },
  fields: {
    add: {
      audioUrl: {
        type: 'url',
        label: 'church:widgetAudioUrl',
        help: 'church:widgetAudioUrlHelp',
        required: true
      },
      title: {
        type: 'string',
        label: 'church:widgetAudioTitle',
        help: 'church:widgetAudioTitleHelp',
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
          widget._audio = embeds.audioSource(widget.audioUrl);
        }
      }
    };
  }
};
