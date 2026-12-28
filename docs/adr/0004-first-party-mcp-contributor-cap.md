# ADR 0004: Claude connects through Apostrophe's own MCP server, capped at contributor

- **Status:** accepted (Gary, 2026-12-23 and 2026-12-28); LGC-206
- **Amends:** ADR-0003 (MCP OAuth design, kept in the vault under `projects/church-website/`). Where they differ, this one wins.

## Context

Until now Claude reached the site through our own package, `@hostedinthebarn/apostrophe-mcp`, mounted at `/mcp`. Apostrophe 4.35 ships its own MCP server (`@apostrophecms/mcp`, with `@apostrophecms/harness` and `@apostrophecms/oauth`), built in and off by default. The comparison is in the vault (`apostrophe-first-party-mcp-comparison.md`). We would rather not maintain a second server, and nobody is connected to ours yet.

The two cannot run in the same app: both answer `GET /.well-known/oauth-authorization-server`, which clients read at the site's root.

## Decision

1. **Use Apostrophe's server and retire ours.** `app.js` turns `@apostrophecms/mcp` on and no longer configures our package. The package, its local `improve` module and the tests that exercised it were removed in LGC-209, once LGC-208 had ported our church tools. Gary decided (2026-12-28) to archive the public `apostrophe-mcp` repo rather than keep maintaining it.
2. **Every connection acts as a contributor**, whoever signed in and however (sign-in or an API key). `modules/@apostrophecms/mcp` wraps `verifyToken`, the one place every identity passes through, and lowers the user's role. An admin's connection can draft but cannot publish, upload images, or read people, households, relationships or office notes. There is no exception for admins: admin-only work is done in the admin screens.
3. **The real person stays on the capped user as `realUser`**, for the church's own tools (LGC-208), which check that person's role themselves.
4. **Member-editors and group leaders connect too.** They are guests who may change events; as before, `church-roles` decides from the person on every call, and refuses everything but events at the point of saving.
5. **Publishing through MCP is off** (`publishMcp: false` on `@apostrophecms/harness`). The cap would refuse it anyway; the two are separate layers, and each has a test.
6. **No API keys in production.** People connect through sign-in. Keys are accepted in tests only, and the cap applies to them.
7. **Default-deny on types.** Every church type that holds data sets `viewRole: 'admin'`. At start-up the server refuses to run if a non-core type lacks it, unless it is named in `PUBLIC_TYPES` (`lib/mcp-guard.js`). In production it also refuses to run with the cap off, with API keys set, or with publishing on.
8. **The server is on where the site's address is known.** Apostrophe's OAuth needs `baseUrl` (`APOS_BASE_URL`), and with one set every link Apostrophe writes is absolute. So `app.js` turns the server on in production, where a missing address stops the start, and wherever `APOS_BASE_URL` is set. A local stack without it runs as before, with relative links, and no MCP. (A local fallback of `http://localhost:<PORT>` was tried and dropped: reached as `http://app:3000` from another container, every link pointed at localhost.)

## Consequences

- The cap and the guard are tested against the real route with a real MCP client (`test-db/mcp-cap.test.js`), and each capped assertion fails when the cap is switched off (`MCP_TEST_CAP_OFF=1`).
- Until LGC-208 lands the church tools (events by date, bulletin, roster, weekly tasks, directory), Claude has only Apostrophe's generic content tools. The demo has none of the church-specific ones in between.
- Claude's address changes from `/mcp` to `/api/v1/@apostrophecms/mcp`. Discovery follows the 401's `WWW-Authenticate` header; `test-db/mcp-cap.test.js` checks it (it replaces `e2e/mcp-sign-in.spec.js`, which can't run without a base address).
- To try Claude against a local stack, set `APOS_BASE_URL` to the address the browser uses.
- **Signing in to connect (LGC-207).** Apostrophe sends someone who isn't signed in to `getLoginUrl()?returnTo=<the authorization request>`. `modules/@apostrophecms/login` points that at `/sign-in`, as Apostrophe asks of a site that replaces its login page. `church-signin` keeps `returnTo` with the sign-in itself (not in the emailed link), so the link and the typed code both return to the approval page, on any device. Only the approval page's own path is ever followed (`safeReturnTo`, `lib/signin.js`): a full URL, `//host`, a backslash, a control character, an encoded form or any other page goes to `/`. The approval page names the person (`title`, set at every sign-in), followed by the internal `person-…` username, which Apostrophe's template always prints.
- A member-editor reaches the approval page too: it asks `canConnect` of the signed-in guest, so that answer also reads the `eventAccess` note sign-in keeps. The note is only a yes for the approval page; the token check decides again from the person, and clears the note on anyone it refuses.
- **The church's tools (LGC-208)** are added to Apostrophe's server with `apos.ai.addTool` (`modules/church-mcp`, tagged `mcp`). A tool that needs the person's real authority builds its request from `realUser`, is narrow and draft-only, and checks that role first. Each call is audited, and a tool does nothing without the audit trail. Claude adds and moves single occurrences of events only. `docs/mcp-tools.md` lists every tool, who may use it, and what replaced each tool of the old package.
- Not yet verified: the church's time zone in Apostrophe's tools, and a real Claude connection. LGC-209 retests with the Claude app on the demo site.
- A new church type must set `viewRole: 'admin'` (or be added to `PUBLIC_TYPES` on purpose), or the site will not start.
