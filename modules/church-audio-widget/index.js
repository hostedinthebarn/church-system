// A SoundCloud player (LGC-142), for the sermon podcast. The title is required:
// it is what a screen reader says for the frame.
const { audioEmbed } = require('../../lib/embeds.js');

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
      url: {
        type: 'url',
        label: 'church:widgetAudioUrl',
        help: 'church:widgetAudioUrlHelp',
        required: true
      },
      audioTitle: {
        type: 'string',
        label: 'church:widgetAudioTitle',
        help: 'church:widgetAudioTitleHelp',
        required: true
      }
    }
  },
  extendMethods(self) {
    return {
      async load(_super, req, widgets) {
        await _super(req, widgets);
        for (const widget of widgets) {
          widget._embed = audioEmbed(widget.url);
        }
      }
    };
  }
};
