// A made-up scrape bundle in the shape scripts/scrape-site writes, for the import
// tests (LGC-142). The church, its words and its pictures are invented.
const site = {
  name: 'Example Fellowship',
  address: '1 Example Road, Exampleton, TX 70000',
  siteImport: {
    skip: {
      '/home': 'Own design.',
      '/events': 'The calendar.',
      '/contact': 'The contact form.'
    }
  },
  legacyRedirects: []
};

const BASE = 'https://www.example-fellowship.test';
let counter = 0;

function picture(name, extra = {}) {
  counter += 1;
  const sha256 = counter.toString(16).padStart(64, '0');
  return {
    src: `${BASE}/${name}`,
    full: `${BASE}/${name}?format=original`,
    alt: '',
    caption: '',
    width: 800,
    height: 600,
    linkHref: null,
    file: `images/${sha256.slice(0, 10)}-${name}`,
    sha256,
    bytes: 10,
    ...extra
  };
}

const grid = (colStart, colEnd, rowStart, rowEnd) => ({
  layout: 'fluid-engine',
  gridColumns: 24,
  colStart,
  colEnd,
  rowStart,
  rowEnd,
  widthCols: colEnd - colStart
});
const rows = {
  layout: 'rows',
  gridColumns: 12,
  widthCols: 12,
  columnIndex: 0
};
const text = (html, placement = rows) => ({
  type: 'text',
  html,
  images: [],
  placement
});
const image = (pic, placement = rows) => ({
  type: 'image',
  images: [ pic ],
  placement
});
const section = (kind, blocks, extra = {}) => ({
  kind,
  engine: 'fluid-engine',
  blocks,
  text: '',
  images: [],
  ...extra
});
const page = (path, title, sections, extra = {}) => ({
  slug: path.slice(1).replace(/\//g, '_') || 'home',
  url: `${BASE}${path}`,
  status: 200,
  title: `${title} — Example Fellowship`,
  metaDescription: '',
  sections,
  ...extra
});

function bundle() {
  counter = 0;
  const side = picture('side.jpg', { alt: 'The group at the lake' });
  const tall = picture('tall.jpg');
  const gallery = [ picture('a.jpg', { alt: 'a1b2c3d4e5f6_n.jpg' }), picture('b.jpg', { alt: 'Picnic table' }), picture('c.jpg', { caption: 'Cleanup day' }) ];
  return {
    base: BASE,
    pages: [
      page('/home', 'Home', [ section('blocks', [ text('<h1>Welcome</h1>', grid(2, 22, 1, 4)) ]) ]),
      page('/events', 'Events', [ section('blocks', [ text('<h1>Events</h1>', grid(2, 22, 1, 4)) ]) ]),
      page('/about', 'About us', [
        section('blocks', [ text('<h1>About us</h1>', grid(2, 22, 1, 3)) ], { background: picture('banner.jpg', { width: 2048 }) }),
        section('blocks', [
          image(side, grid(2, 12, 1, 8)),
          text('<p>We meet on <b>Sundays</b>. See the <a href="https://www.example-fellowship.test/home/#visit">visit page</a>, <a href="https://other.test/x" onclick="steal()">a friend</a> and <a href="javascript:alert(1)">bad</a>.</p><script>alert(1)</script><h1>Why</h1><h5>Small</h5><p>&nbsp;</p>', grid(13, 23, 1, 8)),
          text('<p onclick="x()" style="color:red"><span class="sqsrte">Styled</span></p>', grid(2, 22, 9, 11))
        ]),
        section('blocks', [
          text('<h3>One</h3>', grid(1, 9, 1, 4)),
          text('<h3>Two</h3>', grid(9, 17, 1, 4)),
          text('<h3>Three</h3>', grid(17, 25, 1, 4))
        ], { background: picture('later.jpg') }),
        section('blocks', [
          text('<h3>Wide</h3>', grid(1, 7, 1, 4)),
          text('<h3>Narrow</h3>', grid(7, 25, 1, 4))
        ])
      ]),
      page('/leaders', 'Leaders', [
        section('items-list', [], {
          kind: 'items-list',
          text: '<p>Our people</p><ul><li><h2>Ann Example</h2><p>Elder</p></li><li><h2>Bo Sample</h2></li></ul>'
        })
      ]),
      page('/photos', 'Photos', [
        section('gallery-section', [], {
          kind: 'gallery-section',
          images: gallery
        })
      ]),
      page('/find-us', 'Find us', [
        section('blocks', [
          text('<h1>Find us</h1>', grid(2, 22, 1, 2)),
          {
            type: 'map',
            images: [ picture('tile.png') ],
            placement: grid(2, 22, 2, 9)
          }
        ]),
        section('blocks', [
          text('<h3>Follow Us</h3>', grid(2, 22, 1, 2)),
          {
            type: 'social',
            links: [ 'https://example.test/x' ],
            images: [],
            placement: grid(2, 22, 2, 4)
          },
          {
            type: 'form',
            images: [],
            placement: grid(2, 22, 4, 9)
          },
          {
            type: 'embed',
            rawHtml: '<script>x()</script>',
            images: [],
            placement: grid(2, 22, 9, 10)
          }
        ])
      ]),
      page('/media', 'Media', [
        section('blocks', [
          {
            type: 'audio',
            src: 'https://w.soundcloud.com/player/?visual=true&url=https%3A%2F%2Fapi.soundcloud.com%2Fplaylists%2F42&show_artwork=true',
            images: [],
            placement: grid(2, 22, 1, 8)
          },
          {
            type: 'video',
            src: 'https://www.youtube.com/embed/OZ6ARcuD20A?feature=oembed',
            images: [],
            placement: grid(2, 22, 9, 16)
          },
          {
            type: 'button',
            label: 'Subscribe',
            href: 'https://www.example-fellowship.test/blog',
            images: [],
            placement: grid(2, 22, 22, 23)
          },
          image(picture('button.png', { width: 324 }), grid(2, 26, 17, 21))
        ])
      ]),
      page('/blog', 'Blog 2', [
        section('other', [], {
          engine: 'blog-list',
          text: `<a href="${BASE}/blog/post-b">  </a>  Example Fellowship 3/2/24  Example Fellowship 3/2/24<h1><a href="${BASE}/blog/post-b"> Newer: News &amp; Notes </a></h1><p>Some news.</p><a href="${BASE}/blog/post-b">Read More</a> <a href="${BASE}/blog/post-a">  </a>  Example Fellowship 9/19/23  <h1><a href="${BASE}/blog/post-a"> Older post </a></h1><p>Earlier.</p>`
        })
      ]),
      page('/blog/post-a', 'Older post', [
        section('blog-item', [ text('<p>The first words of the older post.</p>'), image(tall), text('<p>More words.</p>') ])
      ], { metaDescription: ' Earlier. ' }),
      page('/blog/post-b', 'Newer: News & Notes', [
        section('blog-item', [ text('<p>Hello. ' + 'Long words here. '.repeat(30) + '</p>') ])
      ]),
      page('/gone', 'Gone', [], { status: 404 })
    ]
  };
}

// The menu as Squarespace lists it: the header's, then the phone menu with its headings
// ("Folder: ...") and each heading's pages after a "Back" item.
function siteNav() {
  const item = (text, href, inFolder = false) => ({
    text,
    href: href.startsWith('http') ? href : `${BASE}${href}`,
    inFolder
  });
  return [
    item('Skip to Content', '/blog#page'),
    item('', '/'),
    item('Home', '/'),
    item('About us', '/about', true),
    item('Give', 'https://give.example.test/x'),
    item('Contact', '/contact'),
    item('Home', '/', true),
    item('Folder: People', '/people', true),
    item('Give', 'https://give.example.test/x', true),
    item('Folder: Media', '/media-folder', true),
    item('Contact', '/contact', true),
    item('', 'https://social.example.test/a', true),
    item('Back', '/', true),
    item('About us', '/about', true),
    item('Leaders', '/leaders', true),
    item('Directory', '/directory', true),
    item('Back', '/', true),
    item('Photos', '/photos', true),
    item('Media', '/media', true),
    item('Our blog', '/blog', true),
    item('Elsewhere', 'https://elsewhere.example.test/', true)
  ];
}

module.exports = {
  site,
  bundle,
  siteNav,
  BASE
};
