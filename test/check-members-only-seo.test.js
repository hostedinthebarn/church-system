// LGC-235: scripts/check-members-only-seo.js, against a small local server
// shaped like the site (no network beyond localhost).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  parseArgs, ldNodes, check
} = require('../scripts/check-members-only-seo.js');

const ld = node => `<script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [ node ]
})}</script>`;
const EVENT = {
  '@type': 'Event',
  name: 'Fellowship meal'
};

function serve(routes) {
  const server = http.createServer((req, res) => {
    const found = routes[req.url];
    res.statusCode = found ? (found.status || 200) : 404;
    res.end(found ? found.body : 'not found');
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(_resolve => server.close(_resolve))
  })));
}

async function run(routes, extra = {}) {
  const site = await serve(routes);
  try {
    const options = {
      public: [ '/events/meal' ],
      private: [ '/events/elders' ],
      ...extra
    };
    return await check(options, async path => {
      const res = await fetch(site.base + path);
      return {
        status: res.status,
        body: await res.text()
      };
    });
  } finally {
    await site.close();
  }
}

const good = { '/events/meal': { body: `<html>${ld(EVENT)}</html>` } };

test('a site that hides the members-only event passes', async () => {
  const results = await run(good);
  assert.ok(results.every(r => r.ok), JSON.stringify(results.filter(r => !r.ok)));
});

test('a members-only page that is served fails, with or without an Event block', async () => {
  const served = await run({
    ...good,
    '/events/elders': { body: '<html>Elders</html>' }
  });
  assert.ok(served.some(r => !r.ok && /private \/events\/elders: 200/.test(r.text)));
  const marked = await run({
    ...good,
    '/events/elders': {
      body: `<html>${ld({
 '@type': 'Event',
name: 'Elders'
})}</html>`
    }
  });
  assert.ok(marked.some(r => !r.ok && /Event block/.test(r.text)));
});

test('a members-only page that is a 404 but still carries an Event block fails', async () => {
  const results = await run({
    ...good,
    '/events/elders': {
      status: 404,
      body: ld(EVENT)
    }
  });
  assert.ok(results.some(r => !r.ok && /private \/events\/elders: 1 Event/.test(r.text)));
});

test('a sitemap that names the private address fails; one that does not passes', async () => {
  const bad = await run({
    ...good,
    '/sitemap.xml': { body: '<loc>https://x.test/events/elders</loc>' }
  });
  assert.ok(bad.some(r => !r.ok && /sitemap\.xml/.test(r.text)));
  const fine = await run({
    ...good,
    '/sitemap.xml': { body: '<loc>https://x.test/events/meal</loc>' }
  });
  assert.ok(fine.every(r => r.ok));
});

test('the probe must find its known-good Event, or the check fails', async () => {
  const results = await run({ '/events/meal': { body: '<html>no markup</html>' } });
  assert.ok(results.some(r => !r.ok && /public \/events\/meal/.test(r.text)));
  const missing = await run({});
  assert.ok(missing.some(r => !r.ok && /public \/events\/meal: 404/.test(r.text)));
});

test('an unreadable JSON-LD block counts against a private page', () => {
  assert.deepEqual(ldNodes('<script type="application/ld+json">{oops</script>').map(n => n['@type']), [ 'UNREADABLE' ]);
  assert.deepEqual(ldNodes('<p>none</p>'), []);
});

test('arguments: the site, one or more --private, one or more --public', () => {
  assert.deepEqual(parseArgs([ 'https://a.test/', '--private', '/e/x', '--public', '/e/y', '--private', '/e/z' ]), {
    base: 'https://a.test',
    private: [ '/e/x', '/e/z' ],
    public: [ '/e/y' ]
  });
  assert.throws(() => parseArgs([ 'https://a.test', '--private', '/e/x' ]));
  assert.throws(() => parseArgs([ '--private', 'nope' ]));
  assert.throws(() => parseArgs([ 'https://a.test', 'stray' ]));
});
