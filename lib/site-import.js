// Turns a scrape bundle of a church's current website (scripts/scrape-site, LGC-139)
// into a plan for the site: content pages, blog posts and the redirects from the old
// addresses (LGC-142). It reads files and writes nothing; lib/site-import-apply.js
// puts the plan into the database. Nothing here names a church: what to leave out
// comes from the site config's `siteImport`, and the church's own address for the map
// from its `address`.
//
// Squarespace lays a section out on a 24-column grid by row and column. Blocks that
// share rows become columns (a picture and some text become one image-and-text
// block); everything else is stacked in order.
const sanitizeHtml = require('sanitize-html');

const GRID_SIDE_BY_SIDE = {
  2: 'two',
  3: 'three',
  4: 'four'
};
const FILE_LIKE_ALT = /\.(jpe?g|png|gif|webp|avif|svg|heic)$|^[\w-]*\d{6,}[\w-]*$/i;
const MAX_DESCRIPTION = 155;

const rich = content => ({
  type: '@apostrophecms/rich-text',
  content
});

// ---------- addresses ----------

function hostOf(value) {
  try {
    return new URL(value).hostname.replace(/^www\./, '');
  } catch (e) {
    return '';
  }
}

// A link back to the old site becomes a path on this one; everything else stays.
function localize(href, baseHost) {
  let url;
  try {
    url = new URL(href);
  } catch (e) {
    return href;
  }
  if (!baseHost || hostOf(href) !== baseHost) {
    return href;
  }
  const path = url.pathname.replace(/^\/home\/?$/, '/');
  return `${path}${url.search}${url.hash}`;
}

function pathOf(url) {
  const path = new URL(url).pathname.replace(/\/+$/, '');
  return path || '/';
}

function slugify(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// ---------- words ----------

const plainText = html => sanitizeHtml(String(html || '').replace(/<\/(p|h[1-6]|li|div)>|<br\s*\/?>/gi, ' '), {
  allowedTags: [],
  allowedAttributes: {}
}).replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

function cleanTitle(title, siteName) {
  let text = String(title || '').trim();
  const suffix = new RegExp(`\\s*[—–|-]\\s*${String(siteName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
  text = text.replace(suffix, '').trim();
  // Squarespace titles a blog page "Blog 3": the number is how many posts
  return text.replace(/\s+\d+$/, '').trim();
}

// A short description for search results: the first words of the page, cut at a word.
function describe(text) {
  const words = plainText(text);
  if (words.length <= MAX_DESCRIPTION) {
    return words;
  }
  const cut = words.slice(0, MAX_DESCRIPTION - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 60 ? cut.lastIndexOf(' ') : cut.length).replace(/[,;:\s]+$/, '')}…`;
}

// The page's own words as blocks accept them: paragraphs, H2 to H4, bold, italic,
// links, lists and quotes. H1 is the page title, so a first H1 that repeats it is
// dropped and any other becomes an H2.
function cleanHtml(html, { baseHost, title } = {}) {
  let dropped = false;
  const out = sanitizeHtml(String(html || ''), {
    allowedTags: [ 'p', 'h2', 'h3', 'h4', 'strong', 'em', 'a', 'ul', 'ol', 'li', 'blockquote', 'br' ],
    allowedAttributes: { a: [ 'href' ] },
    allowedSchemes: [ 'http', 'https', 'mailto', 'tel' ],
    transformTags: {
      h1: 'h2',
      h5: 'h4',
      h6: 'h4',
      b: 'strong',
      i: 'em',
      a: (tag, attribs) => ({
        tagName: 'a',
        attribs: attribs.href ? { href: localize(attribs.href, baseHost) } : {}
      })
    },
    exclusiveFilter: frame => !frame.text.trim() && [ 'p', 'h2', 'h3', 'h4', 'li', 'strong', 'em', 'a' ].includes(frame.tag)
  }).trim();
  // The page title is already the page's H1
  const same = new RegExp(`^<h2>\\s*${String(title || '\u0000').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*</h2>`, 'i');
  return out.replace(same, () => {
    dropped = true;
    return '';
  }).trim() || (dropped ? '' : out);
}

// ---------- pictures ----------

function pictureOf(image) {
  return {
    file: image.file,
    sha256: image.sha256,
    bytes: image.bytes
  };
}

function altFor(image, fallback, review, where) {
  const given = String(image.alt || '').trim();
  const caption = String(image.caption || '').trim();
  if (given && !FILE_LIKE_ALT.test(given)) {
    return given;
  }
  const alt = caption || fallback;
  review.push({
    where,
    file: image.file,
    alt
  });
  return alt;
}

const SIZES = [ 'small', 'medium', 'full' ];

// As wide as the space it filled on the old page, but never wider than its own pixels
// allow: a small button picture stretched over a wide column would blur.
function sizeOf(block, image) {
  const width = (block.placement && block.placement.widthCols) || 0;
  const of = (block.placement && block.placement.gridColumns) || 12;
  const part = width / of;
  const bySpace = part >= 0.7 ? 'full' : part >= 0.4 ? 'medium' : 'small';
  const pixels = image.width || 0;
  let byPixels = 'full';
  if (pixels && pixels <= 400) {
    byPixels = 'small';
  } else if (pixels && pixels <= 800) {
    byPixels = 'medium';
  }
  return SIZES[Math.min(SIZES.indexOf(bySpace), SIZES.indexOf(byPixels))];
}

// ---------- blocks ----------

function soundcloudAddress(src) {
  try {
    const url = new URL(src);
    return url.searchParams.get('url') || '';
  } catch (e) {
    return '';
  }
}

function convertBlock(block, context) {
  const {
    page, site, baseHost, review, warnings
  } = context;
  const where = page.path;
  const widgets = [];
  switch (block.type) {
    case 'text': {
      const content = cleanHtml(block.html, {
        baseHost,
        title: page.title
      });
      if (content) {
        widgets.push(rich(content));
      }
      break;
    }
    case 'image':
      for (const image of block.images || []) {
        const link = image.linkHref ? localize(image.linkHref, baseHost) : '';
        widgets.push({
          type: 'church-image',
          image: pictureOf(image),
          alt: altFor(image, `Photo on the ${page.title} page`, review, where),
          decorative: false,
          caption: image.caption || '',
          size: sizeOf(block, image),
          linkUrl: /^https?:|^\//.test(link) && !/\/blog\//.test(link) ? link : ''
        });
      }
      break;
    case 'button':
      widgets.push({
        type: 'church-button',
        label: block.label,
        link: localize(block.href, baseHost),
        style: 'primary'
      });
      break;
    case 'video': {
      page.videos = (page.videos || 0) + 1;
      // The old site kept no title for a video; each frame still needs its own
      const videoTitle = `${page.title}: video ${page.videos}`;
      widgets.push({
        type: 'church-video',
        url: block.src,
        videoTitle
      });
      review.push({
        where,
        file: block.src,
        alt: videoTitle
      });
      break;
    }
    case 'audio':
      widgets.push({
        type: 'church-audio',
        url: soundcloudAddress(block.src) || block.src,
        audioTitle: `${page.title}: audio player`
      });
      break;
    case 'map':
      // The old map is a picture of tiles with no place in it: the church's own
      // address and coordinates, from its config and settings, are what the block shows.
      widgets.push({
        type: 'church-map',
        mapTitle: `Map to ${site.name}`
      });
      if (!site.address && !site.geo) {
        warnings.push(`${where}: a map block, but the site config has no address or coordinates`);
      }
      break;
    case 'social':
      warnings.push(`${where}: social links not imported (they are in the site settings and the footer)`);
      break;
    case 'form':
      warnings.push(`${where}: a form not imported (the contact form is the contact module's)`);
      break;
    case 'embed':
      if (plainText(block.rawHtml) || /<(script|iframe)\b/i.test(block.rawHtml || '')) {
        warnings.push(`${where}: embedded code not imported`);
      }
      break;
    default:
      warnings.push(`${where}: unknown block "${block.type}" skipped`);
  }
  return widgets;
}

function columnLayout(cluster) {
  const widths = cluster.map(block => block.placement.widthCols);
  if (cluster.length === 2) {
    const [ first, second ] = widths;
    if (first * 2 <= second) {
      return 'third-left';
    }
    if (second * 2 <= first) {
      return 'third-right';
    }
  }
  return GRID_SIDE_BY_SIDE[cluster.length] || '';
}

// Blocks that share grid rows are side by side.
function clusters(blocks) {
  const placed = blocks.filter(block => block.placement && block.placement.rowStart);
  if (placed.length !== blocks.length) {
    return blocks.map(block => [ block ]);
  }
  const sorted = [ ...blocks ].sort((a, b) =>
    a.placement.rowStart - b.placement.rowStart ||
    a.placement.colStart - b.placement.colStart);
  const groups = [];
  let end = 0;
  for (const block of sorted) {
    if (groups.length && block.placement.rowStart < end) {
      groups[groups.length - 1].push(block);
      end = Math.max(end, block.placement.rowEnd);
    } else {
      groups.push([ block ]);
      end = block.placement.rowEnd;
    }
  }
  return groups;
}

function convertCluster(cluster, context) {
  if (cluster.length === 1) {
    return convertBlock(cluster[0], context);
  }
  const byColumn = (a, b) => a.placement.colStart - b.placement.colStart;
  const ordered = [ ...cluster ].sort(byColumn);
  const overlapping = ordered.some((block, i) =>
    i && block.placement.colStart < ordered[i - 1].placement.colEnd);
  const layout = columnLayout(ordered);
  const [ left, right ] = ordered;
  // A picture beside some words is the image-and-text block
  const pair = ordered.length === 2 && ((left.type === 'image') !== (right.type === 'image')) &&
    [ left, right ].find(block => block.type === 'image').images.length === 1 &&
    [ left, right ].find(block => block.type === 'text');
  if (!overlapping && pair) {
    const picture = left.type === 'image' ? left : right;
    const words = left.type === 'text' ? left : right;
    const [ image ] = convertBlock(picture, context);
    const text = convertBlock(words, context);
    if (image && text.length) {
      return [ {
        type: 'church-image-text',
        image: image.image,
        alt: image.alt,
        decorative: false,
        caption: image.caption,
        imageSide: left.type === 'image' ? 'left' : 'right',
        content: text
      } ];
    }
  }
  if (!overlapping && layout) {
    const widget = {
      type: 'church-columns',
      layout
    };
    ordered.forEach((block, i) => {
      widget[`col${i + 1}`] = convertBlock(block, context);
    });
    return [ widget ];
  }
  context.warnings.push(`${context.page.path}: ${cluster.length} blocks share rows but do not fit columns; stacked`);
  return ordered.flatMap(block => convertBlock(block, context));
}

// A list of short items: <p>heading</p><ul><li><h2>name</h2><p>role</p></li>…</ul>
function cardsOf(section, context) {
  const html = section.text || '';
  const items = [ ...html.matchAll(/<li>([\s\S]*?)<\/li>/g) ].map(([ , inner ]) => {
    const [ , heading = '' ] = /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/.exec(inner) || [];
    const [ , text = '' ] = /<p[^>]*>([\s\S]*?)<\/p>/.exec(inner) || [];
    return {
      title: plainText(heading || inner),
      text: plainText(text)
    };
  }).filter(item => item.title);
  if (!items.length) {
    context.warnings.push(`${context.page.path}: a list section with no items`);
    return [];
  }
  const [ , lead = '' ] = /^\s*<p[^>]*>([\s\S]*?)<\/p>/.exec(html) || [];
  return [ {
    type: 'church-cards',
    heading: plainText(lead),
    items
  } ];
}

function galleryOf(section, context) {
  const images = (section.images || []).filter(image => image.file);
  const { page, review } = context;
  return images.length
    ? [ {
      type: 'church-gallery',
      heading: '',
      items: images.map((image, i) => ({
        image: pictureOf(image),
        alt: altFor(image, `${page.title}, photo ${i + 1} of ${images.length}`, review, page.path),
        decorative: false,
        caption: image.caption || ''
      }))
    } ]
    : [];
}

function convertSection(section, context) {
  let content;
  if (section.kind === 'gallery-section') {
    content = galleryOf(section, context);
  } else if (section.kind === 'items-list') {
    content = cardsOf(section, context);
  } else {
    // Blocks Squarespace laid out in rows (a blog post) have no grid places
    content = clusters(section.blocks || [])
      .flatMap(cluster => convertCluster(cluster, context));
  }
  return content;
}

// "Follow Us" over a social block that is not imported would hang over nothing.
function dropOrphanHeading(widgets) {
  const last = widgets[widgets.length - 1];
  if (last && last.type === '@apostrophecms/rich-text' && /<h[2-4]>[^<]*<\/h[2-4]>\s*$/.test(last.content) &&
    /follow us/i.test(plainText(last.content.match(/<h[2-4]>[^<]*<\/h[2-4]>\s*$/)[0]))) {
    last.content = last.content.replace(/<h[2-4]>[^<]*<\/h[2-4]>\s*$/, '').trim();
    if (!last.content) {
      widgets.pop();
    }
  }
  return widgets;
}

// ---------- pages, posts and redirects ----------

function postDates(blogPage) {
  const html = ((blogPage && blogPage.sections) || []).map(section => section.text || '').join(' ');
  const dates = new Map();
  // Each post's block starts at its first link; its date follows that link
  for (const segment of html.split('<a href="').slice(1)) {
    const [ , href ] = /^([^"]+)"/.exec(segment) || [];
    const [ , month, day, year ] = /(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(segment) || [];
    if (href && month && !dates.has(href)) {
      const full = year.length === 2 ? `20${year}` : year;
      dates.set(href, `${full}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
    }
  }
  return dates;
}

// ---------- the menu ----------

// Squarespace lists its menu several times (header, phone menu, footer). The phone menu
// is the one that names its headings: "Folder: Ministries", then each heading's pages
// after a "Back" item. Returns [{ label, href }] and headings [{ label, children }].
function parseMenu(items, baseHost) {
  const list = (items || []).filter(Boolean);
  const first = list.findIndex(item => /^Folder:\s/.test(item.text || ''));
  const href = item => localize(item.href, baseHost);
  const entry = item => ({
    label: String(item.text || '').trim(),
    href: href(item)
  });
  if (first === -1) {
    // No headings: the first run of labelled links is the menu
    const seen = new Set();
    return list.filter(item => item.text && !seen.has(item.href) && seen.add(item.href)).map(entry);
  }
  const home = list.slice(0, first).map(item => item.text).lastIndexOf('Home');
  const start = home === -1 ? first : home;
  const backs = list.map((item, i) => item.text === 'Back' ? i : -1).filter(i => i > first);
  const top = list.slice(start, backs[0] ?? list.length).filter(item => item.text);
  const groups = backs.map((from, i) => list.slice(from + 1, backs[i + 1] ?? list.length).filter(item => item.text));
  let folder = 0;
  return top.map(item => {
    const folderName = /^Folder:\s*(.+)$/.exec(item.text);
    if (folderName) {
      const children = (groups[folder] || []).map(entry);
      folder += 1;
      return {
        label: folderName[1].trim(),
        children
      };
    }
    return entry(item);
  });
}

// The menu as this site keeps it: pages of the site, or paths and addresses. Left out:
// the home page and the calendar (always in the menu), Give (its own button), and
// anything that goes nowhere here.
function convertMenu(items, {
  baseHost, pages, posts, skip, top = [], warnings
}) {
  const slugs = new Set([ ...pages.map(page => page.slug), ...posts.map(post => `/blog/${post.slug}`) ]);
  // Pages the site already has under the same address stay linkable
  const stays = new Set(Object.keys(skip).filter(path => path !== '/home'));
  const target = entry => {
    const external = /^https?:\/\//i.test(entry.href);
    if (external) {
      return null;
    }
    const path = entry.href.replace(/[?#].*$/, '').replace(/\/+$/, '') || '/';
    if (path === '/') {
      return false;
    }
    if (slugs.has(path)) {
      return { slug: path };
    }
    if (stays.has(path)) {
      return { url: path };
    }
    return undefined;
  };
  const one = (entry, where) => {
    const found = target(entry);
    if (found === false || (found === null && /give/i.test(entry.label))) {
      return null;
    }
    if (found === null) {
      return {
        label: entry.label,
        url: entry.href
      };
    }
    if (found === undefined) {
      warnings.push(`menu: "${entry.label}" (${entry.href}) goes nowhere on this site${where}, left out`);
      return null;
    }
    return {
      label: entry.label,
      ...found
    };
  };
  const menu = [];
  for (const entry of items) {
    if (entry.children) {
      const children = entry.children.map(child => one(child, ` (under ${entry.label})`)).filter(Boolean);
      if (children.length) {
        menu.push({
          label: entry.label,
          children
        });
      }
    } else {
      const own = one(entry, '');
      if (own) {
        menu.push(own);
      }
    }
  }
  // Pages the church wants at the top of the menu, whichever heading the old one had them under
  for (const path of [ ...top ].reverse()) {
    const page = pages.find(item => item.slug === path);
    if (!page) {
      warnings.push(`menu: ${path} is in siteImport.top but is not in the scrape, left out`);
      continue;
    }
    menu.forEach(item => {
      if (item.children) {
        item.children = item.children.filter(child => child.slug !== path);
      }
    });
    const was = menu.findIndex(item => item.slug === path);
    if (was !== -1) {
      menu.splice(was, 1);
    }
    menu.unshift({
      label: page.title,
      slug: path
    });
  }
  return menu.filter(item => !item.children || item.children.length);
}

function convertBundle(bundle, site, options = {}) {
  const config = site.siteImport || {};
  const skip = {
    ...(config.skip || {}),
    ...(options.skip || {})
  };
  const baseHost = hostOf(bundle.base);
  const warnings = [];
  const review = [];
  const skipped = [];
  const pages = [];
  const posts = [];
  const redirects = [];
  const blogPage = bundle.pages.find(page => pathOf(page.url) === '/blog');
  const dates = postDates(blogPage);

  for (const source of bundle.pages) {
    const path = pathOf(source.url);
    if (source.status !== 200) {
      warnings.push(`${path}: answered ${source.status}, not imported`);
      continue;
    }
    if (skip[path]) {
      skipped.push({
        path,
        reason: skip[path]
      });
      if (path === '/home') {
        redirects.push({
          from: '/home',
          to: '/'
        });
      }
      continue;
    }
    const title = cleanTitle(source.title, site.name) || path.slice(1);
    const page = {
      path,
      title
    };
    const context = {
      page,
      site,
      baseHost,
      review,
      warnings
    };
    const isPost = path.startsWith('/blog/');
    const sections = source.sections || [];
    // The picture behind a page's first section is its banner; one behind a later section is not carried over
    const [ firstSection ] = source.sections || [];
    const banner = !path.startsWith('/blog') && firstSection && firstSection.background && firstSection.background.file
      ? { image: pictureOf(firstSection.background) }
      : null;
    (source.sections || []).slice(banner ? 1 : 0).forEach((section, i) => {
      if (section.background && section.background.file) {
        warnings.push(`${path}: the picture behind section ${i + (banner ? 2 : 1)} is not imported`);
      }
    });
    const body = isPost
      ? sections.flatMap(section => convertSection(section, context))
      : sections.map(section => {
        const content = dropOrphanHeading(convertSection(section, context));
        return content.length
          ? {
            type: 'church-section',
            background: 'plain',
            padding: 'medium',
            width: 'standard',
            content
          }
          : null;
      }).filter(Boolean);
    const firstText = sections.flatMap(section => section.blocks || [])
      .filter(block => block.type === 'text').map(block => cleanHtml(block.html, { title }))
      .find(Boolean) || '';
    const given = plainText(source.metaDescription);
    if (isPost) {
      const slug = slugify(title);
      const date = dates.get(source.url) || '';
      if (!date) {
        warnings.push(`${path}: no date found on the blog page; set it by hand`);
      }
      posts.push({
        oldPath: path,
        slug,
        title,
        publishedOn: date,
        summary: given || describe(firstText),
        body
      });
      redirects.push({
        from: path,
        to: `/blog/${slug}`
      });
    } else if (path === '/blog') {
      pages.push({
        path,
        slug: '/blog',
        type: 'blog-page',
        title,
        metaDescription: given || '',
        main: []
      });
    } else {
      const description = given || describe(firstText);
      pages.push({
        path,
        slug: path,
        type: 'content-page',
        title,
        metaDescription: description,
        descriptionDrafted: !given,
        ...banner && { banner },
        main: body
      });
      if (!body.length) {
        warnings.push(`${path}: nothing to import`);
      }
    }
  }

  const pictures = new Map();
  const collect = widget => {
    if (widget && typeof widget === 'object') {
      if (widget.image && widget.image.file) {
        pictures.set(widget.image.file, widget.image);
      }
      for (const value of Object.values(widget)) {
        (Array.isArray(value) ? value : [ value ]).forEach(collect);
      }
    }
  };
  pages.forEach(collect);
  posts.forEach(collect);

  const nav = options.nav
    ? convertMenu(parseMenu(options.nav, baseHost), {
      baseHost,
      pages,
      posts,
      skip,
      top: config.top,
      warnings
    })
    : [];

  return {
    base: bundle.base,
    nav,
    pages,
    posts,
    redirects,
    skipped,
    warnings,
    review,
    pictures: [ ...pictures.values() ]
  };
}

// The redirects the plan needs that the site config does not already have.
function missingRedirects(plan, site) {
  const have = new Set((site.legacyRedirects || []).map(entry => `${entry.from.toLowerCase()} ${entry.to}`));
  return plan.redirects.filter(entry => !have.has(`${entry.from.toLowerCase()} ${entry.to}`));
}

module.exports = {
  convertBundle,
  parseMenu,
  missingRedirects,
  cleanHtml,
  cleanTitle,
  describe,
  slugify,
  localize,
  pathOf,
  clusters
};
