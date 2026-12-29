// The site menu (LGC-218): the links in the header, edited in the site
// settings. Until the office has saved a menu, and for a locale that has none,
// the site's config (`menu`, in sites/<name>/config.js) supplies it. Nothing
// here names a church.

// What an editor may type: a path on this site, a web address, or a mail or
// phone link. Anything else (javascript:, data:, //host) is never rendered.
const URL_PATTERN = '^(/(?!/)|https?://|mailto:|tel:)';
const urlRe = new RegExp(URL_PATTERN, 'i');

function isSafeUrl(url) {
  return typeof url === 'string' && urlRe.test(url.trim());
}

// A config entry is { label, url } or { label, url, legacy: true }. A legacy
// entry is a page that is not on this site yet, so it points at the church's
// current website until the office edits it. A label may be an interface
// string key ('church:home'): `translate` turns it into the visitor's language.
function seedItems(site, translate = label => label) {
  const base = String((site && site.currentSiteUrl) || '').replace(/\/+$/, '');
  return ((site && site.menu) || []).map(entry => ({
    label: translate(entry.label),
    url: entry.legacy ? (base ? `${base}${entry.url}` : '') : entry.url
  })).filter(item => item.label && item.url);
}

// The menu to show, as { label, url, external } with unsafe entries dropped.
// `settings` is the global document. A menu with no entries falls back to the
// config, so the header is never left without links.
function menuItems(settings, site, translate) {
  const saved = settings && settings.siteMenu;
  const items = Array.isArray(saved) && saved.length ? saved : seedItems(site, translate);
  return items
    .filter(item => item && item.label && isSafeUrl(item.url))
    .map(item => {
      const url = item.url.trim();
      return {
        label: item.label,
        url,
        external: !url.startsWith('/')
      };
    });
}

// True when the page being shown is this menu entry: the home entry only on
// the home page, any other on its own path and below it.
function isCurrent(here, url) {
  if (url === '/') {
    return here === '/';
  }
  const path = url.replace(/\/+$/, '');
  return here === path || here.startsWith(`${path}/`);
}

module.exports = {
  URL_PATTERN,
  isSafeUrl,
  seedItems,
  menuItems,
  isCurrent
};
