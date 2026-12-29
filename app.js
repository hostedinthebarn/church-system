const siteName = process.env.CHURCH_SITE || 'la-grange';
const site = require(`./sites/${siteName}/config.js`);

const sessionSecret = process.env.CHURCH_SESSION_SECRET;
if (!sessionSecret && process.env.NODE_ENV === 'production') {
  throw new Error('Set CHURCH_SESSION_SECRET in production');
}

// Claude's sign-in (OAuth, for the MCP server) needs the site's absolute address,
// APOS_BASE_URL, and with one set Apostrophe writes every link as an absolute one.
// So the server is on in production, where a missing address stops the start, and
// wherever the address is set. A local stack without it runs as before.
const mcpOn = process.env.NODE_ENV === 'production' || Boolean(process.env.APOS_BASE_URL);

// MongoDB comes from APOS_MONGODB_URI (Apostrophe reads it itself); there is
// no other database option in this project.
require('apostrophe')({
  // The project root is this file's folder, whoever loads it. Without this
  // Apostrophe uses the entry script's folder, so e2e/seed-admin.js (which
  // requires this file) found no project modules: harmless until the first
  // project page type (LGC-140), then the admin was never made and every
  // signed-in browser test timed out.
  root: module,
  shortName: 'church-system',
  modules: {
    '@apostrophecms/express': {
      options: {
        port: process.env.PORT || 3000,
        // Behind a tunnel or proxy, listen on loopback only (CHURCH_ADDRESS=127.0.0.1)
        // and trust one proxy hop (CHURCH_TRUST_PROXY=1), so the
        // sign-in rate limit counts real visitors, not the proxy. Both off by default.
        ...(process.env.CHURCH_ADDRESS ? { address: process.env.CHURCH_ADDRESS } : {}),
        // One hop, not `true`: `true` believes the leftmost X-Forwarded-For entry,
        // which a visitor can write, so rate limits could be dodged. One hop takes
        // the last entry, which Cloudflare's edge appends (checked 2026-12-01).
        ...(process.env.CHURCH_TRUST_PROXY === '1' ? { trustProxy: 1 } : {}),
        session: {
          secret: sessionSecret || 'poc-dev-only-not-a-secret',
          // Secure when the request came in over HTTPS (behind the tunnel, read from
          // X-Forwarded-Proto via CHURCH_TRUST_PROXY); plain HTTP locally keeps working.
          cookie: { secure: 'auto' }
        }
      }
    },
    '@apostrophecms/i18n': {
      options: {
        defaultLocale: 'en',
        locales: {
          en: { label: 'English' },
          es: {
            label: 'Español',
            prefix: '/es'
          }
        }
      }
    },
    '@apostrophecms/page': {
      options: {
        types: [ {
          name: '@apostrophecms/home-page',
          label: 'Home'
        }, {
          name: '@apostrophecms/event-page',
          label: 'Events'
        }, {
          name: 'content-page',
          label: 'Content page'
        }, {
          name: 'blog-page',
          label: 'Blog'
        } ]
      }
    },
    // Claude connects through Apostrophe's own MCP server (LGC-206, ADR 0004),
    // capped at contributor by modules/@apostrophecms/mcp. Publishing stays with
    // people. There are no API keys: people sign in.
    '@apostrophecms/mcp': { enabled: mcpOn },
    '@apostrophecms/harness': { options: { publishMcp: false } },
    ...(mcpOn ? { 'church-mcp': {} } : {}),
    'church-site': { options: { site } },
    theme: {},
    'content-page': {},
    'church-section-widget': {},
    'church-columns-widget': {},
    'church-image-widget': {},
    'church-image-text-widget': {},
    'church-button-widget': {},
    'church-divider-widget': {},
    'church-gallery-widget': {},
    'church-video-widget': {},
    'church-map-widget': {},
    'church-audio-widget': {},
    'church-cards-widget': {},
    'blog-post': {},
    'blog-page': {},
    'email-signup-widget': {},
    'church-social-links-widget': {},
    'church-give-button-widget': {},
    'church-signin': {},
    'church-contact': {},
    'church-contact-form-widget': {},
    'church-audit': {},
    'church-demo': {},
    'church-directory': {},
    person: {},
    household: {},
    'person-relationship': {},
    group: {},
    'office-note': {},
    'away-date': {},
    '@apostrophecms/event': {},
    '@apostrophecms/event-page': {},
    'church-calendar': {},
    'church-events-widget': {},
    'event-office': {},
    'church-roles': {},
    'serving-role': {},
    'serve-together': {},
    roster: {},
    'bulletin-standing': {},
    bulletin: {},
    // The timer that builds the week and sends the morning reminders.
    tasks: { options: { schedule: process.env.NODE_ENV !== 'test' && process.env.CHURCH_TASKS_TIMER !== 'off' } }
  }
});
