#!/usr/bin/env node
// LGC-235: check, from outside, that a members-only event is not offered to
// search engines. Run it against the deployed site from any machine:
//
//   node scripts/check-members-only-seo.js https://lgc.example.org \
//     --private /events/elders-meeting --public /events/fellowship-meal
//
// --private: the address of a members-only event (get it from a signed-in
//   member's calendar; it is never listed for the public). Repeat it for more.
// --public: the address of a public one-off event. It is the known-good
//   probe: it must answer 200 with an Event block, otherwise this check could
//   only ever say "nothing found" and would prove nothing.
//
// A private address must answer 404 (or any non-200), carry no JSON-LD Event,
// and appear in no sitemap. Exit 0 when all hold, 1 when one fails, 2 on bad use.
// Nothing here writes to the site: it only sends GET requests.
const SITEMAPS = [ '/sitemap.xml', '/sitemap_index.xml', '/sitemap-index.xml', '/sitemap.xml.gz' ];
const LD = /<script[^>]*type="application\/ld\+json"[^>]*>(.*?)<\/script>/gis;

function parseArgs(argv) {
  const out = {
    base: null,
    private: [],
    public: []
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--private' || arg === '--public') {
      const value = argv[++i];
      if (!value || !value.startsWith('/')) {
        throw new Error(`${arg} needs an address starting with /`);
      }
      out[arg.slice(2)].push(value);
    } else if (!out.base && /^https?:\/\//.test(arg)) {
      out.base = arg.replace(/\/+$/, '');
    } else {
      throw new Error(`unexpected argument: ${arg}`);
    }
  }
  if (!out.base || !out.private.length || !out.public.length) {
    throw new Error('give the site address, at least one --private and at least one --public');
  }
  return out;
}

// The JSON-LD nodes in a page. A block that is not JSON is reported, not skipped.
function ldNodes(html) {
  const nodes = [];
  for (const m of html.matchAll(LD)) {
    let parsed;
    try {
      parsed = JSON.parse(m[1]);
    } catch (error) {
      nodes.push({ '@type': 'UNREADABLE' });
      continue;
    }
    for (const block of Array.isArray(parsed) ? parsed : [ parsed ]) {
      nodes.push(...(Array.isArray(block['@graph']) ? block['@graph'] : [ block ]));
    }
  }
  return nodes;
}

async function check(options, fetchPage) {
  const results = [];
  const note = (ok, text) => results.push({
    ok,
    text
  });
  for (const path of options.public) {
    const page = await fetchPage(path);
    const events = page.status === 200 ? ldNodes(page.body).filter(n => n['@type'] === 'Event') : [];
    note(page.status === 200 && events.length > 0, `public ${path}: ${page.status}, ${events.length} Event block(s) (the probe must find one)`);
  }
  for (const path of options.private) {
    const page = await fetchPage(path);
    const events = ldNodes(page.body).filter(n => n['@type'] === 'Event' || n['@type'] === 'UNREADABLE');
    note(page.status !== 200, `private ${path}: ${page.status} (must not be 200)`);
    note(events.length === 0, `private ${path}: ${events.length} Event block(s) (must be 0)`);
  }
  for (const path of SITEMAPS) {
    const page = await fetchPage(path);
    if (page.status === 404) {
      note(true, `${path}: 404, no sitemap`);
      continue;
    }
    // A sitemap answers: it must not name any private address.
    const listed = options.private.filter(p => page.body.includes(p));
    note(page.status === 200 && listed.length === 0, `${path}: ${page.status}, lists ${listed.length} private address(es) (must be 0)`);
  }
  return results;
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`${error.message}\n(see the top of scripts/check-members-only-seo.js)`);
    return 2;
  }
  const fetchPage = async path => {
    const res = await fetch(options.base + path, {
      redirect: 'follow',
      headers: { 'user-agent': 'church-system-seo-check/1 (GET only)' }
    });
    return {
      status: res.status,
      body: await res.text()
    };
  };
  const results = await check(options, fetchPage);
  for (const r of results) {
    // eslint-disable-next-line no-console
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.text}`);
  }
  return results.every(r => r.ok) ? 0 : 1;
}

module.exports = {
  parseArgs,
  ldNodes,
  check
};

if (require.main === module) {
  main(process.argv.slice(2)).then(code => process.exit(code));
}
