'use strict';
// Runs INSIDE the page (page.evaluate), so it must stay self-contained: no
// requires, no closures over module scope. Reads the rendered DOM of one
// Squarespace page and returns its structure: sections -> blocks in page
// order, each block with its type, grid position, cleaned HTML and images.
// Works on 7.1 (Fluid Engine, `.fe-block`) and on the older row/column
// layout (`.sqs-col-N`); anything it cannot classify is kept as raw HTML and
// counted as type "unknown" so the widget ticket sees it.
function extractPage() {
  const abs = u => {
    try {
      return new URL(u, document.baseURI).href;
    } catch (e) {
      return u || '';
    }
  };
  const ALLOWED = new Set([ 'P', 'H1', 'H2', 'H3', 'H4', 'STRONG', 'EM', 'A', 'UL', 'OL', 'LI', 'BR', 'BLOCKQUOTE' ]);
  const RENAME = {
    B: 'STRONG',
    I: 'EM',
    H5: 'H4',
    H6: 'H4'
  };
  const DROP = new Set([ 'SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'IFRAME', 'FORM', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT' ]);

  function clean(node) {
    return clean0(node).replace(/\s*(<\/?(?:p|h[1-4]|ul|ol|li|blockquote)>|<br>)\s*/g, '$1').trim();
  }

  function clean0(node) {
    let out = '';
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        out += child.textContent.replace(/[\s\u00a0]+/g, ' ')
          .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        continue;
      }
      if (child.nodeType !== 1) {
        continue;
      }
      let tag = child.tagName.toUpperCase();
      if (DROP.has(tag)) {
        continue;
      }
      tag = RENAME[tag] || tag;
      const inner = clean0(child);
      if (!ALLOWED.has(tag)) {
        out += inner;
        continue;
      }
      const name = tag.toLowerCase();
      if (name === 'br') {
        out += '<br>';
      } else if (name === 'a') {
        const href = child.getAttribute('href');
        out += href ? `<a href="${abs(href).replace(/"/g, '&quot;')}">${inner}</a>` : inner;
      } else if (!inner.replace(/<br>|\s/g, '')) {
        continue;
      } else {
        out += `<${name}>${inner}</${name}>`;
      }
    }
    return out;
  }

  function fullSize(url) {
    if (!url) {
      return '';
    }
    const u = abs(url);
    let host = '';
    try {
      host = new URL(u).hostname;
    } catch {
      return u;
    }
    const onCdn = host === 'squarespace-cdn.com' || host.endsWith('.squarespace-cdn.com');
    return onCdn ? u.split('?')[0] + '?format=original' : u;
  }

  function imagesIn(el) {
    const found = [];
    const seen = new Set();
    for (const img of el.querySelectorAll('img')) {
      const src = img.getAttribute('data-src') || img.getAttribute('data-image') || img.currentSrc || img.getAttribute('src');
      if (!src || src.startsWith('data:') || seen.has(src)) {
        continue;
      }
      seen.add(src);
      const fig = img.closest('figure');
      const cap = fig && fig.querySelector('figcaption, .image-caption');
      const link = img.closest('a');
      found.push({
        src: abs(src),
        full: fullSize(src),
        alt: img.getAttribute('alt') || '',
        caption: cap ? cap.textContent.trim() : (img.getAttribute('data-image-caption') || ''),
        width: Number(img.getAttribute('data-image-dimensions') && img.getAttribute('data-image-dimensions').split('x')[0]) || img.naturalWidth || null,
        height: Number(img.getAttribute('data-image-dimensions') && img.getAttribute('data-image-dimensions').split('x')[1]) || img.naturalHeight || null,
        linkHref: link ? abs(link.getAttribute('href')) : null
      });
    }
    return found;
  }

  function classify(el) {
    const c = ' ' + el.className + ' ';
    const has = s => c.includes(' ' + s + ' ');
    const comp = el.getAttribute('data-definition-name') || '';
    const types = [
      [ () => has('sqs-block-html') || has('html-block'), 'text' ],
      [ () => has('sqs-block-gallery') || has('gallery-block'), 'gallery' ],
      [ () => has('sqs-block-image-link') || has('sqs-block-image') || has('image-block'), 'image' ],
      [ () => has('sqs-block-button') || /button/.test(comp), 'button' ],
      [ () => has('sqs-block-map') || has('map-block'), 'map' ],
      [ () => has('sqs-block-video') || has('video-block'), 'video' ],
      [ () => has('sqs-block-quote') || has('quote-block'), 'quote' ],
      [ () => has('sqs-block-form') || has('sqs-block-newsletter') || has('form-block') || has('newsletter-block'), 'form' ],
      [ () => has('sqs-block-summary-v2') || has('sqs-block-blog') || has('summary-block') || has('sqs-block-archive'), 'summary' ],
      [ () => has('sqs-block-spacer') || has('spacer-block'), 'spacer' ],
      [ () => has('sqs-block-horizontalrule') || has('horizontalrule-block') || has('sqs-block-line'), 'line' ],
      [ () => has('sqs-block-socialaccountlinks') || has('socialaccountlinks-v2-block'), 'social' ],
      [ () => has('sqs-block-audio') || has('audio-block') || has('sqs-block-soundcloud'), 'audio' ],
      [ () => has('sqs-block-code') || has('sqs-block-embed') || has('code-block') || has('embed-block'), 'embed' ],
      [ () => has('sqs-block-markdown') || has('markdown-block'), 'text' ],
      [ () => has('sqs-block-search') || has('search-block'), 'search' ]
    ];
    for (const [ test, name ] of types) {
      if (test()) {
        return name;
      }
    }
    return 'unknown';
  }

  function placement(el) {
    const fe = el.closest('.fe-block');
    if (fe) {
      const cs = window.getComputedStyle(fe);
      const colStart = parseInt(cs.gridColumnStart, 10);
      const colEnd = parseInt(cs.gridColumnEnd, 10);
      const rowStart = parseInt(cs.gridRowStart, 10);
      const rowEnd = parseInt(cs.gridRowEnd, 10);
      if ([ colStart, colEnd, rowStart, rowEnd ].every(Number.isFinite)) {
        return {
          layout: 'fluid-engine',
          gridColumns: 24,
          colStart,
          colEnd,
          rowStart,
          rowEnd,
          widthCols: colEnd - colStart
        };
      }
      return { layout: 'fluid-engine' };
    }
    const col = el.closest('[class*="sqs-col-"]');
    if (col) {
      const m = /sqs-col-(\d+)/.exec(col.className);
      const row = col.closest('.sqs-row');
      const cols = row ? [ ...row.children ].filter(x => /sqs-col-/.test(x.className)) : [];
      return {
        layout: 'rows',
        gridColumns: 12,
        widthCols: m ? Number(m[1]) : null,
        columnIndex: cols.indexOf(col)
      };
    }
    return { layout: 'flow' };
  }

  function blockData(el) {
    const type = classify(el);
    const out = {
      type,
      id: el.id || null,
      placement: placement(el)
    };
    const content = el.querySelector('.sqs-block-content') || el;
    if (type === 'text' || type === 'quote') {
      out.html = clean(content);
    }
    out.images = imagesIn(el);
    if (type === 'button') {
      const a = el.querySelector('a');
      out.label = a ? a.textContent.trim() : '';
      out.href = a ? abs(a.getAttribute('href')) : null;
    }
    if (type === 'map') {
      const m = el.matches('[data-block-json]') ? el : el.querySelector('[data-block-json]');
      const ctx = el.matches('[data-context]') ? el : el.querySelector('[data-context]');
      out.context = ctx ? ctx.getAttribute('data-context') : null;
      out.mapJson = m ? m.getAttribute('data-block-json') : null;
      const f = el.querySelector('iframe');
      out.src = f ? f.getAttribute('src') : null;
    }
    if (type === 'video' || type === 'embed' || type === 'audio') {
      const f = el.querySelector('iframe');
      out.src = f ? f.getAttribute('src') : null;
      const vw = el.querySelector('.sqs-video-wrapper[data-html]');
      if (vw) {
        out.provider = vw.getAttribute('data-provider-name');
        const m = /src=["']([^"']+)["']/.exec(vw.getAttribute('data-html'));
        out.src = out.src || (m ? m[1] : null);
      }
      const j = el.matches('[data-block-json]') ? el : el.querySelector('[data-block-json]');
      out.json = j ? j.getAttribute('data-block-json') : null;
      if (type === 'embed' || !out.src) {
        out.rawHtml = content.innerHTML;
        out.scriptSrcs = [ ...content.querySelectorAll('script[src], iframe[src]') ].map(n => abs(n.getAttribute('src')));
      }
    }
    if (type === 'form') {
      const ctxEl = el.querySelector('script.sqs-form-block-context');
      if (ctxEl) {
        try {
          const c = JSON.parse(ctxEl.textContent);
          delete c.formFieldFormats;
          delete c.countries;
          out.formContext = c;
        } catch (e) {
          out.formContext = { unparsed: true };
        }
      }
      out.labels = [ ...el.querySelectorAll('label, legend') ].map(l => l.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
      out.controls = [ ...el.querySelectorAll('input, textarea, select, button') ]
        .filter(i => i.type !== 'hidden')
        .map(i => ({
          tag: i.tagName.toLowerCase(),
          type: i.type || null,
          name: i.getAttribute('name') || i.getAttribute('aria-label') || '',
          text: i.tagName === 'BUTTON' ? i.textContent.trim() : undefined
        }));
      const f = el.querySelector('form');
      out.form = f
        ? {
          action: f.getAttribute('action') ? abs(f.getAttribute('action')) : null,
          method: (f.getAttribute('method') || 'get').toLowerCase(),
          fields: [ ...f.querySelectorAll('input, textarea, select') ]
            .filter(i => i.type !== 'hidden')
            .map(i => ({
              name: i.getAttribute('name') || i.getAttribute('aria-label') || '',
              type: i.type || i.tagName.toLowerCase(),
              required: i.required
            })),
          button: (f.querySelector('button, input[type=submit]') || {}).textContent || ''
        }
        : null;
      out.html = clean(content);
    }
    if (type === 'summary') {
      out.html = clean(content);
      out.links = [ ...el.querySelectorAll('a[href]') ].map(a => abs(a.getAttribute('href')));
    }
    if (type === 'social') {
      out.links = [ ...el.querySelectorAll('a[href]') ].map(a => abs(a.getAttribute('href')));
    }
    if (type === 'unknown') {
      out.classes = el.className;
      out.rawHtml = el.outerHTML;
    }
    return out;
  }

  // Top-level .sqs-block elements only (a block never holds another block).
  function topBlocks(root) {
    return [ ...root.querySelectorAll('.sqs-block') ].filter(b => !b.parentElement.closest('.sqs-block'));
  }

  const main = document.querySelector('main') || document.body;
  let roots = [ ...main.querySelectorAll('section.page-section') ];
  if (!roots.length) {
    roots = [ ...main.querySelectorAll('article, .sqs-layout, .content') ].filter(r => !r.parentElement.closest('article, .sqs-layout, .content'));
  }
  if (!roots.length) {
    roots = [ main ];
  }
  const sections = roots.map((s, i) => {
    const blocks = topBlocks(s).map(blockData);
    const cls = s.className && s.className.toString();
    const sec = {
      index: i,
      id: s.getAttribute('data-section-id'),
      theme: s.getAttribute('data-section-theme'),
      engine: s.hasAttribute('data-sqsp-section') ? s.getAttribute('data-sqsp-section') : null,
      kind: /gallery-section/.test(cls) ? 'gallery-section' : /user-items-list/.test(cls) ? 'items-list' : /blog/.test(cls) ? 'blog-list' : blocks.length ? 'blocks' : 'other',
      blocks
    };
    // The picture behind the section (a page's banner): Squarespace keeps it apart from the blocks
    const behind = s.querySelector('.section-background');
    const [ background ] = behind ? imagesIn(behind) : [];
    if (background) {
      sec.background = background;
    }
    if (!blocks.length) {
      sec.text = clean(s);
      sec.images = imagesIn(s);
      sec.rawHtml = s.outerHTML;
    } else if (sec.kind === 'items-list') {
      sec.items = [ ...s.querySelectorAll('.list-item') ].map(li => ({
        html: clean(li),
        images: imagesIn(li)
      }));
    }
    return sec;
  });

  const hostOf = u => {
    try {
      return new URL(u).hostname;
    } catch (e) {
      return '';
    }
  };
  const here = window.location.hostname;
  const external = [ ...new Set([ ...document.querySelectorAll('a[href]') ]
    .map(a => abs(a.getAttribute('href')))
    .filter(u => /^https?:/.test(u) && hostOf(u) !== here)) ].sort();
  const forms = [ ...document.querySelectorAll('form') ].map(f => ({
    action: f.getAttribute('action') ? abs(f.getAttribute('action')) : null,
    method: (f.getAttribute('method') || 'get').toLowerCase(),
    inMain: !!f.closest('main')
  }));
  const iframes = [ ...document.querySelectorAll('iframe') ].map(f => f.getAttribute('src') || f.getAttribute('data-src')).filter(Boolean);

  function navItems(root) {
    return [ ...root.querySelectorAll('a[href]') ].map((a, position) => ({
      position,
      text: a.textContent.replace(/\s+/g, ' ').trim(),
      href: abs(a.getAttribute('href')),
      inFolder: !!a.closest('.header-nav-folder-content, .header-menu-nav-folder-content, [data-folder]')
    })).filter(x => x.text || x.href);
  }
  const header = document.querySelector('header');
  const footer = document.querySelector('footer');
  const meta = n => {
    const m = document.querySelector(`meta[name="${n}"], meta[property="${n}"]`);
    return m ? m.getAttribute('content') || '' : '';
  };
  const canon = document.querySelector('link[rel=canonical]');
  return {
    url: window.location.href,
    canonical: canon ? canon.getAttribute('href') : null,
    title: document.title,
    metaDescription: meta('description'),
    ogImage: meta('og:image'),
    squarespace: /Squarespace/i.test(meta('generator')) || !!document.querySelector('[data-sqsp-section], .sqs-block') ? (document.querySelector('.fe-block') ? '7.1-fluid-engine' : document.querySelector('[data-section-id]') ? '7.1' : '7.0') : null,
    sections,
    features: {
      forms,
      iframes,
      externalLinks: external,
      hasSearchInput: !!document.querySelector('input[type=search], .sqs-search')
    },
    chrome: {
      nav: header ? navItems(header) : [],
      headerHtml: header ? clean(header) : '',
      footerHtml: footer ? clean(footer) : '',
      footerLinks: footer ? navItems(footer) : []
    }
  };
}

module.exports = { extractPage };
