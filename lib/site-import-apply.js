// Puts a plan from lib/site-import.js into the site (LGC-142): the pictures into the
// media library, the pages and the blog posts. By default it only adds: a page or
// post that already has the address is left alone, so a second run never overwrites
// what the office has edited. `replace` is for starting over on demo content.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const AREAS = new Set([ 'content', 'col1', 'col2', 'col3', 'col4' ]);

function insideOf(dir, file) {
  const full = path.resolve(dir, file);
  if (full !== path.resolve(dir) && !full.startsWith(path.resolve(dir) + path.sep)) {
    throw new Error(`${file} is outside the bundle`);
  }
  return full;
}

function titleOfFile(file) {
  // images/<10-character hash>-<original name>.<extension>
  return path.basename(file).replace(/^[0-9a-f]{10}-/, '').replace(/\.[^.]+$/, '').slice(0, 120);
}

async function importPictures(apos, req, plan, bundleDir, log) {
  const images = new Map();
  const failed = [];
  // Apostrophe puts the image type's own prefix on every image's slug
  const prefix = apos.image.options.slugPrefix || '';
  for (const picture of plan.pictures) {
    const slug = `imported-${picture.sha256.slice(0, 12)}`;
    try {
      let doc = await apos.image.find(req, { slug: `${prefix}${slug}` }).toObject();
      if (!doc) {
        const file = insideOf(bundleDir, picture.file);
        const bytes = fs.readFileSync(file);
        if (createHash('sha256').update(bytes).digest('hex') !== picture.sha256) {
          throw new Error('the file is not the one the scrape recorded');
        }
        const attachment = await apos.attachment.insert(req, {
          name: path.basename(file),
          path: file
        });
        doc = await apos.image.insert(req, {
          ...apos.image.newInstance(),
          title: titleOfFile(picture.file),
          slug,
          attachment
        });
        log(`picture ${picture.file}`);
      }
      images.set(picture.file, doc);
    } catch (e) {
      failed.push(`${picture.file}: ${e.message}`);
    }
  }
  return {
    images,
    failed
  };
}

function area(apos, items) {
  return {
    metaType: 'area',
    _id: apos.util.generateId(),
    items
  };
}

// A plan widget as Apostrophe stores it.
function widgetOf(apos, spec, images, missing) {
  const {
    type, image, ...rest
  } = spec;
  const out = {
    metaType: 'widget',
    _id: apos.util.generateId(),
    type
  };
  for (const [ key, value ] of Object.entries(rest)) {
    if (AREAS.has(key) && Array.isArray(value)) {
      out[key] = area(apos, value.map(item => widgetOf(apos, item, images, missing)));
    } else if (key === 'items') {
      out.items = value.map(item => {
        const { image: picture, ...fields } = item;
        return {
          _id: apos.util.generateId(),
          ...fields,
          ...picture && pictureFields(picture, images, missing)
        };
      });
    } else {
      out[key] = value;
    }
  }
  if (image) {
    Object.assign(out, pictureFields(image, images, missing));
  }
  return out;
}

// A page's banner picture, when it has one. A page's relationship is saved from the
// loaded picture (`_banner`); a widget's is saved from its id.
function bannerFields(banner, images, missing) {
  const doc = banner && images.get(banner.image.file);
  if (banner && !doc) {
    missing.add(banner.image.file);
  }
  return doc ? { _banner: [ doc ] } : {};
}

function pictureFields(picture, images, missing) {
  const doc = images.get(picture.file);
  if (!doc) {
    missing.add(picture.file);
    return {};
  }
  return {
    imageIds: [ doc.aposDocId ],
    imageFields: {}
  };
}

// The site's menu, from the old site's. Only when the settings have none yet, so the
// office's own menu is never replaced (unless `replace`).
async function applyMenu(apos, req, plan, {
  publish, replace, result
}) {
  if (!plan.nav || !plan.nav.length) {
    return;
  }
  const settings = await apos.global.findGlobal(req);
  if ((settings.navigation || []).length && !replace) {
    result.kept.push('the menu');
    return;
  }
  const idOf = async slug => {
    const page = await apos.page.find(req, { slug }).toObject();
    return page && page.aposDocId;
  };
  const target = async entry => {
    const pageId = entry.slug && await idOf(entry.slug);
    return {
      _id: apos.util.generateId(),
      label: entry.label,
      ...pageId
        ? {
          pageIds: [ pageId ],
          pageFields: {}
        }
        : { url: entry.url || entry.slug || '' }
    };
  };
  const navigation = [];
  for (const entry of plan.nav) {
    navigation.push({
      ...await target(entry),
      children: entry.children ? await Promise.all(entry.children.map(target)) : []
    });
  }
  const saved = await apos.global.update(req, {
    ...settings,
    navigation
  });
  (settings.navigation || []).length ? result.replaced.push('the menu') : result.created.push('the menu');
  if (publish) {
    await apos.global.publish(req, saved);
  }
}

async function applyPlan(apos, plan, {
  bundleDir, publish = false, replace = false, log = () => {}
}) {
  const req = apos.task.getReq({ mode: 'draft' });
  const result = {
    pictures: 0,
    created: [],
    replaced: [],
    kept: [],
    failed: []
  };
  const { images, failed } = await importPictures(apos, req, plan, bundleDir, log);
  result.pictures = images.size;
  result.failed.push(...failed);
  const missing = new Set();
  const build = spec => widgetOf(apos, spec, images, missing);

  for (const entry of plan.pages) {
    const manager = apos.modules[entry.type];
    const existing = await apos.page.find(req, { slug: entry.slug }).toObject();
    if (existing && existing.type !== entry.type) {
      result.failed.push(`${entry.slug}: already a ${existing.type}, not imported`);
      continue;
    }
    if (existing && !replace) {
      result.kept.push(entry.slug);
      continue;
    }
    const values = {
      title: entry.title,
      metaDescription: entry.metaDescription,
      ...entry.type === 'content-page' && {
        main: area(apos, entry.main.map(build)),
        ...bannerFields(entry.banner, images, missing)
      }
    };
    const saved = existing
      ? await apos.page.update(req, {
        ...existing,
        ...values
      })
      : await apos.page.insert(req, '_home', 'lastChild', {
        ...manager.newInstance(),
        ...values,
        slug: entry.slug,
        visibility: 'public'
      });
    (existing ? result.replaced : result.created).push(entry.slug);
    if (publish) {
      await apos.page.publish(req, saved);
    }
  }

  const posts = apos.modules['blog-post'];
  for (const entry of plan.posts) {
    const existing = await posts.find(req, { slug: entry.slug }).toObject();
    if (existing && !replace) {
      result.kept.push(`/blog/${entry.slug}`);
      continue;
    }
    const values = {
      title: entry.title,
      publishedOn: entry.publishedOn,
      summary: entry.summary,
      body: area(apos, entry.body.map(build))
    };
    const saved = existing
      ? await posts.update(req, {
        ...existing,
        ...values
      })
      : await posts.insert(req, {
        ...posts.newInstance(),
        ...values,
        slug: entry.slug,
        visibility: 'public'
      });
    (existing ? result.replaced : result.created).push(`/blog/${entry.slug}`);
    if (publish) {
      await posts.publish(req, saved);
    }
  }
  await applyMenu(apos, req, plan, {
    publish,
    replace,
    result
  });
  if (missing.size) {
    result.failed.push(...[ ...missing ].map(file => `${file}: a picture was left out because it could not be added`));
  }
  return result;
}

module.exports = {
  applyPlan,
  titleOfFile
};
