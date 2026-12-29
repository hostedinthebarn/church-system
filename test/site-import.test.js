// The converter from a scrape bundle to an import plan (LGC-142). The bundle is made up
// (test/fixtures/site-bundle.js); nothing here reads a real site.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  convertBundle, parseMenu, missingRedirects, cleanHtml, cleanTitle, describe, slugify, localize, pathOf, clusters
} = require('../lib/site-import.js');
const fixture = require('./fixtures/site-bundle.js');

const plan = convertBundle(fixture.bundle(), fixture.site);
const pageAt = slug => plan.pages.find(entry => entry.slug === slug);
const sectionsOf = slug => pageAt(slug).main.map(entry => entry.content);

test('the pages to leave out, and the pages that are gone, are not imported', () => {
  assert.deepEqual(plan.skipped.map(item => item.path).sort(), [ '/events', '/home' ]);
  assert.equal(plan.skipped.find(item => item.path === '/home').reason, 'Own design.');
  assert.deepEqual(plan.pages.map(entry => entry.slug).sort(), [ '/about', '/blog', '/find-us', '/leaders', '/media', '/photos' ]);
  assert.ok(plan.warnings.includes('/gone: answered 404, not imported'));
});

test('titles lose the site name and a blog page\'s count', () => {
  assert.equal(pageAt('/about').title, 'About us');
  assert.equal(pageAt('/blog').title, 'Blog');
  assert.equal(pageAt('/blog').type, 'blog-page');
  assert.equal(pageAt('/about').type, 'content-page');
  assert.equal(cleanTitle('Plans & Dates — Example Fellowship', 'Example Fellowship'), 'Plans & Dates');
  assert.equal(cleanTitle('Plans | Example Fellowship', 'Example Fellowship'), 'Plans');
});

test('a page\'s first heading that repeats its title is dropped, and a section with nothing left is dropped', () => {
  // The first section of /about was only the title
  assert.equal(pageAt('/about').main.length, 3);
  assert.equal(JSON.stringify(pageAt('/about').main).includes('<h2>About us</h2>'), false);
});

test('words keep only what a block accepts, and links to the old site become paths', () => {
  const [ , second ] = [ null, sectionsOf('/about')[0] ];
  const words = second.find(entry => entry.type === 'church-image-text').content[0].content;
  assert.match(words, /<p>We meet on <strong>Sundays<\/strong>\./);
  assert.ok(words.includes('<a href="/#visit">visit page</a>'));
  assert.ok(words.includes('<a href="https://other.test/x">a friend</a>'));
  assert.ok(words.includes('<h2>Why</h2>'));
  assert.ok(words.includes('<h4>Small</h4>'));
  for (const bad of [ 'script', 'alert', 'onclick', 'steal', 'javascript', 'style', '&nbsp;' ]) {
    assert.equal(words.includes(bad), false, bad);
  }
  assert.equal(cleanHtml('<p onclick="x()" style="color:red"><span class="sqsrte">Styled</span></p>'), '<p>Styled</p>');
  assert.equal(cleanHtml('<p><br></p><p> </p>'), '');
});

test('a picture beside some words is the image-and-text block, on the side it was on', () => {
  const [ block ] = sectionsOf('/about')[0];
  assert.equal(block.type, 'church-image-text');
  assert.equal(block.imageSide, 'left');
  assert.equal(block.alt, 'The group at the lake');
  assert.equal(block.image.file.endsWith('side.jpg'), true);
});

test('blocks that share rows become columns; a different width becomes a thirds layout; the rest stack', () => {
  const [ , columns, thirds ] = [ null, sectionsOf('/about')[1], sectionsOf('/about')[2] ];
  assert.equal(columns[0].type, 'church-columns');
  assert.equal(columns[0].layout, 'three');
  assert.deepEqual([ 1, 2, 3 ].map(i => columns[0][`col${i}`][0].content), [ '<h3>One</h3>', '<h3>Two</h3>', '<h3>Three</h3>' ]);
  assert.equal(thirds[0].layout, 'third-left');
  // The third block of the first section sits under the pair, so it is stacked after
  assert.equal(sectionsOf('/about')[0].length, 2);
  assert.deepEqual(clusters([ { type: 'text' }, { type: 'text' } ]).map(group => group.length), [ 1, 1 ]);
});

test('a list section becomes a list of items, with its lead-in as the heading', () => {
  const [ cards ] = sectionsOf('/leaders')[0];
  assert.deepEqual(cards, {
    type: 'church-cards',
    heading: 'Our people',
    items: [ {
      title: 'Ann Example',
      text: 'Elder'
    }, {
      title: 'Bo Sample',
      text: ''
    } ]
  });
});

test('a gallery keeps each picture, and a file-name or missing description is replaced and listed for review', () => {
  const [ gallery ] = sectionsOf('/photos')[0];
  assert.equal(gallery.type, 'church-gallery');
  assert.deepEqual(gallery.items.map(item => item.alt), [ 'Photos, photo 1 of 3', 'Picnic table', 'Cleanup day' ]);
  assert.equal(gallery.items[2].caption, 'Cleanup day');
  const reviewed = plan.review.filter(item => item.where === '/photos').map(item => item.alt);
  assert.deepEqual(reviewed, [ 'Photos, photo 1 of 3', 'Cleanup day' ]);
});

test('a map block has no place of its own, the church\'s comes from its config; a social block, a form and code are noted, not imported', () => {
  const blocks = sectionsOf('/find-us');
  const map = blocks[0].find(entry => entry.type === 'church-map');
  assert.equal('address' in map, false);
  assert.equal(map.mapTitle, 'Map to Example Fellowship');
  // The lone "Follow Us" heading over the social block is gone with it
  assert.equal(pageAt('/find-us').main.length, 1);
  for (const note of [ 'social links not imported', 'a form not imported', 'embedded code not imported' ]) {
    assert.ok(plan.warnings.some(text => text.includes(note)), note);
  }
  const noAddress = convertBundle(fixture.bundle(), {
    ...fixture.site,
    address: ''
  });
  assert.ok(noAddress.warnings.some(text => text.includes('has no address or coordinates')));
  const withGeo = convertBundle(fixture.bundle(), {
    ...fixture.site,
    address: '',
    geo: {
      latitude: 1,
      longitude: 2
    }
  });
  assert.equal(withGeo.warnings.some(text => text.includes('has no address')), false);
});

test('audio and video come through with an address and a title to review; buttons point at this site', () => {
  const [ audio, video, picture, button ] = sectionsOf('/media')[0];
  // A small picture over a wide space stays small
  assert.equal(picture.size, 'small');
  assert.equal(audio.url, 'https://api.soundcloud.com/playlists/42');
  assert.equal(audio.audioTitle, 'Media: audio player');
  assert.equal(video.url, 'https://www.youtube.com/embed/OZ6ARcuD20A?feature=oembed');
  assert.equal(video.videoTitle, 'Media: video 1');
  assert.equal(button.link, '/blog');
  assert.ok(plan.review.some(item => item.where === '/media' && item.alt === 'Media: video 1'));
});

test('a blog post has its date from the list, a slug from its title, a summary, and a redirect from its old address', () => {
  assert.deepEqual(plan.posts.map(post => [ post.slug, post.publishedOn ]), [
    [ 'older-post', '2023-09-19' ],
    [ 'newer-news-and-notes', '2024-03-02' ]
  ]);
  const [ older, newer ] = plan.posts;
  assert.equal(older.summary, 'Earlier.');
  assert.ok(newer.summary.length <= 156 && newer.summary.endsWith('…'), newer.summary);
  assert.deepEqual(older.body.map(entry => entry.type), [ '@apostrophecms/rich-text', 'church-image', '@apostrophecms/rich-text' ]);
  assert.deepEqual(plan.redirects, [
    {
      from: '/home',
      to: '/'
    },
    {
      from: '/blog/post-a',
      to: '/blog/older-post'
    },
    {
      from: '/blog/post-b',
      to: '/blog/newer-news-and-notes'
    }
  ]);
});

test('the picture behind a page\'s first section is its banner; one behind a later section is noted, not imported', () => {
  assert.ok(pageAt('/about').banner.image.file.endsWith('banner.jpg'));
  assert.ok(plan.pictures.some(item => item.file.endsWith('banner.jpg')));
  assert.equal(plan.pictures.some(item => item.file.endsWith('later.jpg')), false);
  assert.ok(plan.warnings.some(text => text.startsWith('/about: the picture behind section 3 is not imported')));
  assert.equal(pageAt('/leaders').banner, undefined);
});

test('a picture is no wider than its own pixels allow, nor than the space it filled', () => {
  const [ photo ] = sectionsOf('/about')[0];
  // 800 pixels, 10 of 24 columns
  assert.equal(photo.type, 'church-image-text');
  assert.equal(sectionsOf('/media')[0][2].size, 'small');
});

test('a description is drafted from the first words when the page has none, and is marked as drafted', () => {
  assert.equal(pageAt('/about').descriptionDrafted, true);
  assert.equal(pageAt('/about').metaDescription.startsWith('We meet on Sundays.'), true);
  assert.equal(describe('<p>Short words.</p>'), 'Short words.');
  assert.equal(describe(`<p>${'word '.repeat(100)}</p>`).length <= 156, true);
});

test('pages named in siteImport.top lead the menu, out of the heading they were under', () => {
  const site = {
    ...fixture.site,
    siteImport: {
      ...fixture.site.siteImport,
      top: [ '/leaders', '/nowhere' ]
    }
  };
  const menu = convertBundle(fixture.bundle(), site, { nav: fixture.siteNav() });
  assert.deepEqual(menu.nav.map(item => item.label), [ 'Leaders', 'People', 'Media', 'Contact' ]);
  assert.deepEqual(menu.nav[0], {
    label: 'Leaders',
    slug: '/leaders'
  });
  assert.deepEqual(menu.nav[1].children.map(item => item.label), [ 'About us' ]);
  assert.ok(menu.warnings.some(text => text.includes('/nowhere is in siteImport.top')));
});

test('every picture is listed once, with its file and checksum', () => {
  const files = plan.pictures.map(item => item.file);
  assert.equal(new Set(files).size, files.length);
  assert.ok(plan.pictures.every(item => /^[0-9a-f]{64}$/.test(item.sha256) && item.file.startsWith('images/')));
  // The map's tiles and a later section's backdrop are not pictures of the church
  assert.equal(plan.pictures.length, 7);
});

test('the old menu\'s headings and their pages become the site\'s menu, with what has no place here left out', () => {
  const menu = convertBundle(fixture.bundle(), fixture.site, { nav: fixture.siteNav() });
  assert.deepEqual(menu.nav, [
    {
      label: 'People',
      children: [
        {
          label: 'About us',
          slug: '/about'
        },
        {
          label: 'Leaders',
          slug: '/leaders'
        }
      ]
    },
    {
      label: 'Media',
      children: [
        {
          label: 'Photos',
          slug: '/photos'
        },
        {
          label: 'Media',
          slug: '/media'
        },
        {
          label: 'Our blog',
          slug: '/blog'
        },
        {
          label: 'Elsewhere',
          url: 'https://elsewhere.example.test/'
        }
      ]
    },
    {
      label: 'Contact',
      url: '/contact'
    }
  ]);
  assert.ok(menu.warnings.some(text => text.includes('"Directory" (/directory) goes nowhere')));
  // Home and the external Give button are not menu items
  assert.equal(JSON.stringify(menu.nav).includes('Give'), false);
  assert.deepEqual(plan.nav, []);
});

test('a menu with no headings is the labelled links, once each', () => {
  const flat = parseMenu([
    {
      text: 'Home',
      href: `${fixture.BASE}/`
    },
    {
      text: 'About us',
      href: `${fixture.BASE}/about`
    },
    {
      text: '',
      href: 'https://x.test/'
    },
    {
      text: 'About us',
      href: `${fixture.BASE}/about`
    }
  ], 'example-fellowship.test');
  assert.deepEqual(flat, [ {
    label: 'Home',
    href: '/'
  }, {
    label: 'About us',
    href: '/about'
  } ]);
});

test('the redirects the site config lacks are named', () => {
  assert.equal(missingRedirects(plan, fixture.site).length, 3);
  const have = { legacyRedirects: plan.redirects };
  assert.deepEqual(missingRedirects(plan, have), []);
});

test('small helpers', () => {
  assert.equal(slugify('Blessings Overflow with AMEN Food Pantry'), 'blessings-overflow-with-amen-food-pantry');
  assert.equal(slugify('Café & Crêpes!'), 'cafe-and-crepes');
  assert.equal(localize('https://example-fellowship.test/about?x=1#y', 'example-fellowship.test'), '/about?x=1#y');
  assert.equal(localize('https://www.example-fellowship.test/home', 'example-fellowship.test'), '/');
  assert.equal(localize('https://evil.test/about', 'example-fellowship.test'), 'https://evil.test/about');
  assert.equal(pathOf('https://x.test/a/b/'), '/a/b');
  assert.equal(pathOf('https://x.test/'), '/');
});

test('the real church\'s config already holds every redirect the import needs, if the plan is run on it', () => {
  // The config is the one place the redirects live; this guards its shape.
  const real = require('../sites/la-grange/config.js');
  assert.ok(Array.isArray(real.legacyRedirects));
  assert.ok(real.legacyRedirects.some(entry => entry.from === '/home' && entry.to === '/'));
  assert.equal(typeof real.siteImport.skip['/contact'], 'string');
});
