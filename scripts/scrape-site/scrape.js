#!/usr/bin/env node
'use strict';
/* eslint-disable no-console */
// LGC-139: scrape every public page of a church's existing Squarespace site
// into a private import bundle (structured blocks, images, screenshots).
//
//   node scripts/scrape-site/scrape.js --out <dir> [--base <url>] [--site <name>]
//        [--expected <file of URLs>] [--delay <ms>] [--only <path>]
//
// Nothing about the church is written here. The base URL comes from --base, or
// from the site config's currentSiteUrl (sites/<site>/config.js, site =
// --site or CHURCH_SITE). The output holds real church content and photos of
// real people, so --out must be OUTSIDE this repo; the script refuses
// otherwise. Public pages only: it never logs in, never submits a form and
// never opens the paths in NEVER_VISIT.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require('playwright-core');
const { extractPage } = require('./extract');

const REPO = path.resolve(__dirname, '..', '..');
const NEVER_VISIT = [ '/search', '/api/', '/config', '/directory', '/login', '/account' ];

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      a[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    }
  }
  return a;
}

function isInside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function sitemapLocs(xml) {
  return [ ...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g) ].map(m => m[1].replace(/&amp;/g, '&'));
}

function blocked(url) {
  const p = new URL(url).pathname;
  return NEVER_VISIT.some(n => p === n || p.startsWith(n.endsWith('/') ? n : n + '/') || p === n.replace(/\/$/, ''));
}

// The CDN answers webp or the original at random for a generic Accept; ask for the originals.
const IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/svg+xml,*/*;q=0.5';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchText(context, url, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    const res = await context.request.get(url);
    last = res.status();
    if (res.ok()) {
      return res.text();
    }
    if (![ 429, 502, 503, 504 ].includes(last)) {
      break;
    }
    await sleep(2000 * (i + 1) ** 2);
  }
  throw new Error(`GET ${url} -> ${last}`);
}

async function readSitemap(context, base) {
  const seen = new Set();
  const urls = [];
  const queue = [ new URL('/sitemap.xml', base).href ];
  while (queue.length) {
    const u = queue.shift();
    if (seen.has(u)) {
      continue;
    }
    seen.add(u);
    for (const loc of sitemapLocs(await fetchText(context, u))) {
      (/\.xml(\?|$)/.test(loc) ? queue : urls).push(loc);
    }
  }
  return [ ...new Set(urls) ];
}

function slug(url) {
  const p = new URL(url).pathname.replace(/^\/|\/$/g, '');
  return (p || 'home').replace(/[^a-z0-9._-]+/gi, '_');
}

async function autoScroll(page) {
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 600) {
      window.scrollTo(0, y);
      await new Promise(resolve => setTimeout(resolve, 120));
    }
    window.scrollTo(0, 0);
  });
}

async function loadPage(page, url, tries = 4) {
  let status;
  for (let i = 0; i < tries; i++) {
    const res = await page.goto(url, {
      waitUntil: 'networkidle',
      timeout: 60000
    });
    status = res ? res.status() : 0;
    if (status && status < 400) {
      return status;
    }
    if (![ 429, 502, 503, 504 ].includes(status)) {
      break;
    }
    await sleep(2000 * (i + 1) ** 2);
  }
  return status;
}

async function downloadImage(context, img, referer, imagesDir, cache) {
  if (cache.has(img.full)) {
    return cache.get(img.full);
  }
  let res = await context.request.get(img.full, { headers: { referer, accept: IMAGE_ACCEPT } });
  if (!res.ok() && img.full !== img.src) {
    res = await context.request.get(img.src, { headers: { referer, accept: IMAGE_ACCEPT } });
  }
  if (!res.ok()) {
    const miss = {
      file: null,
      error: `status ${res.status()}`
    };
    cache.set(img.full, miss);
    return miss;
  }
  const body = await res.body();
  const hash = crypto.createHash('sha256').update(body).digest('hex');
  const ext = (res.headers()['content-type'] || '').split('/')[1] || 'bin';
  const base = decodeURIComponent(path.basename(new URL(img.full).pathname)).replace(/[^a-z0-9._-]+/gi, '_').replace(/\.[a-z0-9]+$/i, '');
  const file = `${hash.slice(0, 10)}-${base.slice(0, 60)}.${ext.replace(/[^a-z0-9]/gi, '').replace('jpeg', 'jpg')}`;
  fs.writeFileSync(path.join(imagesDir, file), body);
  const done = {
    file: `images/${file}`,
    sha256: hash,
    bytes: body.length
  };
  cache.set(img.full, done);
  return done;
}

function allImages(page) {
  const list = [];
  for (const s of page.sections) {
    for (const b of s.blocks) {
      list.push(...b.images);
    }
    list.push(...(s.images || []));
    if (s.background) {
      list.push(s.background);
    }
    for (const it of s.items || []) {
      list.push(...it.images);
    }
  }
  return list;
}

function countTypes(pages) {
  const counts = {};
  for (const p of pages) {
    for (const s of p.sections) {
      if (!s.blocks.length) {
        const k = `section:${s.kind}`;
        counts[k] = (counts[k] || 0) + 1;
      }
      for (const b of s.blocks) {
        counts[b.type] = (counts[b.type] || 0) + 1;
      }
    }
  }
  return Object.fromEntries(Object.entries(counts).sort());
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.out) {
    throw new Error('--out <directory outside the repo> is required');
  }
  const out = path.resolve(args.out);
  if (isInside(out, REPO)) {
    throw new Error(`--out ${out} is inside the repo; the bundle holds real people's photos and must stay outside`);
  }
  let base = args.base;
  if (!base) {
    const site = require(path.join(REPO, 'sites', args.site || process.env.CHURCH_SITE || 'la-grange', 'config.js'));
    base = site.currentSiteUrl;
  }
  if (!base) {
    throw new Error('no --base and the site config has no currentSiteUrl');
  }
  const delay = Number(args.delay) || 1000;
  const imagesDir = path.join(out, 'images');
  const shotsDir = path.join(out, 'screenshots');
  fs.mkdirSync(imagesDir, { recursive: true });
  fs.mkdirSync(shotsDir, { recursive: true });

  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch({
    // The container has Playwright's own Chromium and no Chrome: SCRAPE_BROWSER_CHANNEL= (empty) uses it
    ...(process.env.SCRAPE_BROWSER_CHANNEL ?? 'chrome' ? { channel: process.env.SCRAPE_BROWSER_CHANNEL ?? 'chrome' } : {}),
    ...(proxy
      ? {
        proxy: {
          server: proxy,
          bypass: process.env.NO_PROXY || ''
        }
      }
      : {})
  });
  const context = await browser.newContext({
    viewport: {
      width: 1440,
      height: 900
    }
  });
  const mobile = await browser.newContext({
    viewport: {
      width: 390,
      height: 844
    },
    isMobile: true,
    deviceScaleFactor: 2
  });
  const warnings = [];
  try {
    let urls = await readSitemap(context, base);
    const sitemapUrls = [ ...urls ];
    if (args.only) {
      urls = urls.filter(u => new URL(u).pathname === args.only);
    }
    const skipped = urls.filter(blocked);
    urls = urls.filter(u => !blocked(u));

    let expectedDiff = null;
    if (args.expected) {
      const expected = fs.readFileSync(args.expected, 'utf8').split('\n').map(s => s.trim()).filter(Boolean);
      const norm = u => new URL(u, base).pathname.replace(/\/$/, '') || '/';
      const have = new Set(sitemapUrls.map(norm));
      const want = new Set(expected.map(norm));
      expectedDiff = {
        inSitemapNotExpected: [ ...have ].filter(x => !want.has(x)).sort(),
        expectedNotInSitemap: [ ...want ].filter(x => !have.has(x)).sort()
      };
    }

    const page = await context.newPage();
    const mpage = await mobile.newPage();
    const cache = new Map();
    const pages = [];
    let chrome = null;
    let failures = 0;
    for (const url of urls) {
      const status = await loadPage(page, url);
      if (!status || status >= 400) {
        warnings.push(`${url}: status ${status}`);
        pages.push({
          url,
          status,
          error: true,
          sections: []
        });
        failures = [ 403, 429 ].includes(status) ? failures + 1 : failures;
        if (failures >= 3) {
          warnings.push('stopped: three 403/429 answers in a row');
          break;
        }
        await sleep(delay);
        continue;
      }
      failures = 0;
      await autoScroll(page);
      await page.waitForLoadState('networkidle').catch(() => {});
      const data = await page.evaluate(extractPage);
      const name = slug(url);
      await page.screenshot({
        path: path.join(shotsDir, `${name}-desktop.png`),
        fullPage: true
      });
      if (await loadPage(mpage, url) < 400) {
        await autoScroll(mpage);
        await mpage.screenshot({
          path: path.join(shotsDir, `${name}-phone.png`),
          fullPage: true
        });
      } else {
        warnings.push(`${url}: phone screenshot failed`);
      }
      for (const img of allImages(data)) {
        Object.assign(img, await downloadImage(context, img, url, imagesDir, cache));
        if (img.error) {
          warnings.push(`${url}: image ${img.src}: ${img.error}`);
        }
      }
      if (!chrome) {
        chrome = data.chrome;
      }
      delete data.chrome;
      data.status = status;
      data.slug = name;
      data.screenshots = {
        desktop: `screenshots/${name}-desktop.png`,
        phone: `screenshots/${name}-phone.png`
      };
      data.empty = data.sections.every(s => !s.blocks.length && !(s.text || '').trim());
      pages.push(data);
      console.log(`${status} ${url} ${data.sections.length} sections`);
      await sleep(delay);
    }
    pages.sort((x, y) => (x.url < y.url ? -1 : 1));

    const bundle = {
      base,
      pages
    };
    fs.writeFileSync(path.join(out, 'bundle.json'), JSON.stringify(bundle, null, 2));
    fs.writeFileSync(path.join(out, 'site.json'), JSON.stringify({
      base,
      ...chrome
    }, null, 2));
    const inventory = {
      scrapedAt: new Date().toISOString(),
      base,
      canonicalHost: pages.length ? new URL(pages[0].url).host : null,
      squarespace: [ ...new Set(pages.map(p => p.squarespace).filter(Boolean)) ],
      sitemapUrls,
      skippedByPolicy: skipped,
      expectedDiff,
      pages: pages.length,
      failedPages: pages.filter(p => p.error).map(p => p.url),
      emptyPages: pages.filter(p => p.empty).map(p => p.url),
      blockTypeCounts: countTypes(pages),
      unknownBlocks: pages.flatMap(p => p.sections.flatMap(s => s.blocks.filter(b => b.type === 'unknown').map(b => ({
        url: p.url,
        classes: b.classes
      })))),
      images: {
        files: cache.size,
        failed: [ ...cache.values() ].filter(v => !v.file).length
      },
      forms: pages.flatMap(p => p.features.forms.map(f => ({
        url: p.url,
        ...f
      }))),
      iframes: pages.flatMap(p => p.features.iframes.map(src => ({
        url: p.url,
        src
      }))),
      externalHosts: [ ...new Set(pages.flatMap(p => p.features.externalLinks.map(u => new URL(u).hostname))) ].sort(),
      titles: pages.map(p => ({
        url: p.url,
        title: p.title,
        metaDescription: p.metaDescription
      })),
      warnings
    };
    fs.writeFileSync(path.join(out, 'inventory.json'), JSON.stringify(inventory, null, 2));
    console.log(`done: ${pages.length} pages, ${cache.size} images, ${warnings.length} warnings -> ${out}`);
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  main().catch(e => {
    console.error(e.message);
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  isInside,
  sitemapLocs,
  blocked,
  slug,
  countTypes
};
