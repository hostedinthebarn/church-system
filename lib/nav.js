// The main menu as the office sets it in the site settings (LGC-142): items, each a
// page of the site or a typed address, and headings with items under them. This
// turns what is stored into what the page draws, and drops anything that cannot be
// a link: a page that has since been deleted, an address that is neither a path on
// this site nor an http(s) address, a heading with nothing under it.
const PATH = /^\/(?!\/)[^\s\\]*$/;
const WEB = /^https?:\/\/[^\s\\]+$/i;

function hrefOf(item) {
  // A relationship is loaded as a list, even when it holds at most one page
  const [ page ] = [].concat(item._page || []);
  if (page && typeof page.slug === 'string' && PATH.test(page.slug)) {
    return page.slug;
  }
  const typed = typeof item.url === 'string' ? item.url.trim() : '';
  return PATH.test(typed) || WEB.test(typed) ? typed : '';
}

function leaf(item, here) {
  const href = hrefOf(item);
  const label = String(item.label || '').trim();
  const external = WEB.test(href);
  return href && label
    ? {
      label,
      href,
      external,
      current: Boolean(here) && !external && isCurrent(here, href)
    }
    : null;
}

// `here` is the current path, to mark the item (and its heading) that is the page.
function resolveNav(items, here = '') {
  const out = [];
  for (const item of Array.isArray(items) ? items : []) {
    const label = String(item.label || '').trim();
    const children = (Array.isArray(item.children) ? item.children : []).map(child => leaf(child, here)).filter(Boolean);
    if (children.length && label) {
      out.push({
        label,
        children,
        current: children.some(child => child.current)
      });
    } else {
      const own = leaf(item, here);
      if (own) {
        out.push(own);
      }
    }
  }
  return out;
}

// True when `here` (a path) is `href` or inside it. The home page matches only itself.
function isCurrent(here, href) {
  if (href === '/') {
    return here === '/';
  }
  return here === href || here.startsWith(`${href}/`);
}

module.exports = {
  resolveNav,
  isCurrent
};
