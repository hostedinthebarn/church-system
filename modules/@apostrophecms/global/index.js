// Site-wide settings the office edits. The logo is content uploaded to the
// deployed site, never a file in the repo: it is the church's mark and is not
// covered by this project's MIT licence. Empty in dev, tests and CI, where the
// site's name stands in as text.
//
// The service times, contact details, Give link and email-list link (LGC-33)
// are also edited here. Left empty, the site's config (sites/<name>/config.js)
// supplies them: see church-site's `info` method.
// Where a menu item goes: a page of the site, or an address typed in (a path on this
// site such as /calendar, or a full https address). A heading with items under it
// needs neither.
const navTarget = () => ({
  _page: {
    type: 'relationship',
    label: 'church:navItemPage',
    withType: '@apostrophecms/any-page-type',
    max: 1
  },
  url: {
    type: 'string',
    label: 'church:navItemUrl',
    help: 'church:navItemUrlHelp'
  }
});

module.exports = {
  fields: {
    add: {
      serviceTimes: {
        type: 'array',
        label: 'church:settingsServiceTimes',
        help: 'church:settingsServiceTimesHelp',
        titleField: 'label',
        group: 'details',
        fields: {
          add: {
            label: {
              type: 'string',
              label: 'church:settingsServiceLabel',
              required: true
            },
            time: {
              type: 'string',
              label: 'church:settingsServiceTime',
              required: true
            }
          }
        }
      },
      address: {
        type: 'string',
        label: 'church:settingsAddress',
        group: 'details'
      },
      phone: {
        type: 'string',
        label: 'church:phone',
        group: 'details'
      },
      email: {
        type: 'string',
        label: 'church:email',
        group: 'details'
      },
      mailingAddress: {
        type: 'string',
        label: 'church:settingsMailingAddress',
        help: 'church:settingsMailingAddressHelp',
        group: 'details'
      },
      officeHours: {
        type: 'string',
        label: 'church:settingsOfficeHours',
        help: 'church:settingsOfficeHoursHelp',
        group: 'details'
      },
      latitude: {
        type: 'float',
        label: 'church:settingsLatitude',
        help: 'church:settingsCoordinatesHelp',
        min: -90,
        max: 90,
        group: 'details'
      },
      longitude: {
        type: 'float',
        label: 'church:settingsLongitude',
        help: 'church:settingsCoordinatesHelp',
        min: -180,
        max: 180,
        group: 'details'
      },
      giveUrl: {
        type: 'url',
        label: 'church:settingsGiveUrl',
        help: 'church:settingsGiveUrlHelp',
        group: 'details'
      },
      mailchimpUrl: {
        type: 'url',
        label: 'church:settingsMailchimpUrl',
        help: 'church:settingsMailchimpUrlHelp',
        group: 'details'
      },
      facebookUrl: {
        type: 'url',
        label: 'church:settingsFacebookUrl',
        help: 'church:settingsSocialHelp',
        group: 'details'
      },
      instagramUrl: {
        type: 'url',
        label: 'church:settingsInstagramUrl',
        help: 'church:settingsSocialHelp',
        group: 'details'
      },
      youtubeUrl: {
        type: 'url',
        label: 'church:settingsYoutubeUrl',
        help: 'church:settingsSocialHelp',
        group: 'details'
      },
      podcastUrl: {
        type: 'url',
        label: 'church:settingsPodcastUrl',
        help: 'church:settingsSocialHelp',
        group: 'details'
      },
      navigation: {
        type: 'array',
        label: 'church:settingsNavigation',
        help: 'church:settingsNavigationHelp',
        titleField: 'label',
        group: 'navigation',
        fields: {
          add: {
            label: {
              type: 'string',
              label: 'church:navItemLabel',
              required: true
            },
            ...navTarget(),
            children: {
              type: 'array',
              label: 'church:navItemChildren',
              help: 'church:navItemChildrenHelp',
              titleField: 'label',
              fields: {
                add: {
                  label: {
                    type: 'string',
                    label: 'church:navItemLabel',
                    required: true
                  },
                  ...navTarget()
                }
              }
            }
          }
        }
      },
      logo: {
        type: 'attachment',
        label: 'Logo',
        group: 'images',
        help: 'Upload the largest version you have: it is also printed on the bulletin cover. PNG, JPG, WebP or SVG.'
      },
      logoAlt: {
        type: 'string',
        label: 'Logo description (alt text)',
        help: 'Read aloud by screen readers. Leave empty to use the church\'s name.'
      }
    },
    group: {
      navigation: {
        label: 'church:settingsNavigationGroup',
        fields: [ 'navigation' ]
      },
      details: {
        label: 'church:settingsDetails',
        fields: [ 'serviceTimes', 'address', 'latitude', 'longitude', 'mailingAddress', 'officeHours', 'phone', 'email', 'giveUrl', 'mailchimpUrl', 'facebookUrl', 'instagramUrl', 'youtubeUrl', 'podcastUrl' ]
      }
    }
  }
};
