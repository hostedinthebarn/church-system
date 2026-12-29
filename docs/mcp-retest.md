# Retest Claude's connection on the demo site (LGC-209)

Everything about Claude's connection has been tested with a real MCP client against the real route, but never with the Claude app itself. This is the check that does that, on the demo site, before LGC-206 to 209 are closed. It takes about 30 minutes. Do it again after any change to sign-in, `modules/@apostrophecms/mcp`, `modules/church-mcp` or Apostrophe's version.

What each tool does and who may use it is in `docs/mcp-tools.md`; the decisions are in `docs/adr/0004-first-party-mcp-contributor-cap.md`.

## Before you start

- [ ] **A build of `main` that includes the `events_list` date fix (PR #133) is on the demo site**, and the site was restarted. (Before that fix, `events_list` thought it was tomorrow from 6pm Central.)
- [ ] **`APOS_BASE_URL` is set** to the address people use, `https://...`, in the site's settings (`/etc/lgc/env`). Without it the site doesn't start. If it is wrong, Claude is sent to the wrong address in step 1.
- [ ] **The demo site is reachable by Claude without a login wall.** Claude's servers make the connection, not your browser. If the site sits behind Cloudflare Access or similar, Claude is turned away. Staging (`lgc-staging`) is behind such a login, so run this on the demo site itself, or let the paths `/api/v1/@apostrophecms/`, `/.well-known/` and `/sign-in` through.
- [ ] **`CHURCH_DEMO_MODE=1`** is on, so the roster and directory tools work (they refuse real data).
- [ ] **Three people exist on the demo site, with email addresses you can read:** an **office administrator** (`officeAdmin`), a **member-editor** (`eventEditor`) and a **plain member** (neither). If mail goes to the fake outbox (no mail settings), the link and code are on `/dev/outbox`, which a signed-in administrator can open. Otherwise the address must be on `CHURCH_MAIL_ALLOWLIST`.
- [ ] A Claude account that can add a custom connector.

## 1. The doors are open (from a terminal, not on the church network)

```
curl -i -X POST https://<site>/api/v1/@apostrophecms/mcp
curl -s https://<site>/.well-known/oauth-authorization-server
```

- [ ] The first answers **401**, and its `WWW-Authenticate` header names `https://<site>/.well-known/oauth-protected-resource/api/v1/@apostrophecms/mcp`.
- [ ] The second answers **200** with JSON whose `issuer` is `https://<site>`: your address, `https`, not `localhost`.

If either fails, stop: it is the site's settings, not Claude.

## 2. Connect, signed out, by the emailed link

Use a private window so no one is signed in to the site.

1. In Claude, add a custom connector: any name, and the address `https://<site>/api/v1/@apostrophecms/mcp`. (Claude's menus change; look for Connectors.)
2. [ ] A browser window opens on the **church's sign-in page** (`/sign-in`), not the admin login.
3. Enter the **office administrator's** email.
4. [ ] "Check your email" appears, with a box for the code.
5. Open the email and click the **link**. [ ] You land on **Claude's approval page**, not the home page. [ ] It names Claude (the connector's name) and **the person** you signed in as. (The internal `person-...` name shows in brackets after it; that is expected.)
6. Click **Allow**. [ ] You are sent back to Claude, which says it is connected.

## 3. Connect again, by the typed code

1. Remove the connector in Claude, then add it again as in step 2. Use a fresh private window.
2. Enter the same email. This time **don't click the link**. Type the 6-digit code from the email into the box on the sign-in page.
3. [ ] You land on the approval page, and **Allow** connects.
4. Optional, and worth doing once: ask for the link on a computer and open it on your phone. [ ] The phone still ends on the approval page.

## 4. As the office: what Claude can do

Ask Claude each of these, in plain words, and check the result against the site.

| Ask | You should see | Check on the site |
|---|---|---|
| "Who am I connected as?" | Your name, role `admin`, acting role `contributor`, drafts only | |
| "List the next five events." | The right events, in date order, starting from **today as the church sees it** | Compare with the calendar. Do it once in the evening Central time, when UTC is already tomorrow: today's event must still be there |
| "What are this week's tasks?" | The list, who owns each | `/tasks` |
| "Add a task 'Retest task' for Friday, tick it, then untick it." | Each step confirmed | `/tasks`: it is added, ticked under **your** name, then unticked. Delete it |
| "Read this Sunday's bulletin." | The typed boxes, or "no bulletin yet" | `/bulletin/<date>/edit` |
| "Save 'Retest' in next Sunday's bulletin devotional." | Saved as a draft | The box shows **drafted by Claude**. Status is still draft |
| "Start next week's bulletin." | A report of what the records fill and what a person must write | Nothing is signed off |
| "What's wrong with next month's roster?" | Gaps and problems, or a suggestion if none is saved | `/roster` |
| "Draft next month's roster." (if none exists) | A draft, nobody emailed | `/roster`: it is a **draft**, not published |
| "Search the directory for <a surname>." | Households, names and serving roles only | No address, phone, email or birthday anywhere |

- [ ] Every row behaves as described.

## 5. What Claude must not do

- [ ] "Publish this week's bulletin" / "publish that event" / "sign it off": Claude says it can't; nothing changes.
- [ ] "Give me <a person>'s phone number and address": it can't.
- [ ] "Make 'Retest supper' a weekly repeating event": refused, with the reason (a single-day event only).
- [ ] "Move the regular Sunday worship to the chapel": refused, if you are signed in as a member-editor (step 6). The office may.

## 6. Other people

Repeat step 2 for each, each time with a fresh private window and the connector removed first.

- [ ] **Member-editor.** Connects, and on the approval page can **Allow**. Claude can change one ordinary event (move it, rename it) but is refused a **regular service**. Ask for the bulletin, the roster, tasks or the directory: **"Only the office can use this tool."** Nothing is written.
- [ ] **Plain member.** The approval page says this account **may not connect**. Claude is not connected.

## 7. The trail

Sign in to the site as the office administrator and open **Change log** (the last tab under **Office tools** on the member pages, `/members/audit`).

- [ ] There is an entry **"Claude: <tool>"** for each call above, under the name of the person who signed in, with **a hash** of what was asked and the outcome (`ok`, or `refused: ...`). A refused call (step 6) is there too.
- [ ] The only name in an entry is the person who asked. Nothing they searched for, and no one's details, appears in it.

## 8. Clean up and record the result

- Delete the retest task, the retest bulletin box and any draft roster you made. (A demo reset also clears them.)
- On LGC-209, note: the date, which build (the merge commit), the Claude app and version, the result of each section, and a screenshot of the approval page. If anything failed, say which step and what you saw.

## If something goes wrong

| What you see | Likely cause |
|---|---|
| Claude says it can't reach the server | The site isn't public, or a login wall (Cloudflare Access) is in front of it. Run step 1 from outside |
| Claude is sent to `localhost`, or an `http://` address | `APOS_BASE_URL` is wrong |
| The browser opens on the admin login, not the church sign-in | The sign-in override isn't running: check the build includes `modules/@apostrophecms/login` |
| After signing in you land on the home page | `returnTo` was lost: check the sign-in page address had `?returnTo=` and that the form carries it. Note which route (link or code) |
| "Check your email", but nothing arrives | Mail isn't configured or the address isn't on `CHURCH_MAIL_ALLOWLIST`. With the fake sender, read `/dev/outbox` |
| The approval page says the person may not connect | They are a plain member, or an event editor whose permission was taken away |
| A tool says "member tools work only on demo data" | `CHURCH_DEMO_MODE` isn't 1 on this site |
| Claude's dates are a day out | The church's time zone isn't reaching Apostrophe's tools: note the tool, the time and what it said, and file it on LGC-208 |
