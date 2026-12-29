// A grid of pictures. Each picture carries its own alt text (required unless
// the editor ticks "decorative") and an optional caption (LGC-216).
module.exports = {
  extend: '@apostrophecms/widget-type',
  options: {
    label: 'church:widgetGallery',
    icon: 'church-gallery-icon',
    description: 'church:widgetGalleryDescription'
  },
  icons: { 'church-gallery-icon': 'ImageMultiple' },
  fields: {
    add: {
      _images: {
        type: 'relationship',
        withType: '@apostrophecms/image',
        label: 'church:widgetGalleryImages',
        help: 'church:widgetGalleryImagesHelp',
        required: true,
        max: 24,
        fields: {
          add: {
            decorative: {
              type: 'boolean',
              label: 'church:widgetDecorative',
              help: 'church:widgetDecorativeHelp',
              def: false
            },
            alt: {
              type: 'string',
              label: 'church:widgetAlt',
              help: 'church:widgetAltHelp',
              required: true,
              if: { decorative: false }
            },
            caption: {
              type: 'string',
              label: 'church:widgetCaption'
            }
          }
        }
      },
      columns: {
        type: 'select',
        label: 'church:widgetGalleryColumns',
        def: '3',
        choices: [
          {
            label: 'church:widgetGalleryColumns2',
            value: '2'
          },
          {
            label: 'church:widgetGalleryColumns3',
            value: '3'
          },
          {
            label: 'church:widgetGalleryColumns4',
            value: '4'
          }
        ]
      }
    }
  }
};
