# Email list provider for the weekly update and the emergency email

LGC-185, written 2026-12-18. Feeds LGC-178, LGC-181, LGC-184 and LGC-150. Gary asked on 2026-12-14 (LGC-130): go with the Mailchimp approach, and check whether MailerLite or another provider would be better, knowing a move means moving the list and the permissions.

This is research, not a decision. Nothing here changes the code, and no account was opened or touched.

## Recommendation

**Stay on Mailchimp for now, and decide again when the church tells us its plan and bill.**

- The weekly update and the emergency email work the same way on every provider checked: our code makes a draft with our HTML, a person reviews it and presses Send. No provider is clearly better at that.
- MailerLite is cheaper (about $0 to $100 a year, against about $200 to $240 for the Mailchimp plan we need), but the gap is small, and a move costs the church's time and risks the opted-out people.
- **Switch to MailerLite if** the church's real Mailchimp bill is above about $20 a month, or the live test shows the church's plan can't take our own HTML. The move is then a one-evening job (below).
- The "other" provider checked is Resend (Broadcasts). It is a fit for us as developers, but it is a weaker fit for an office volunteer who reviews drafts, and its list pricing could not be read. Not recommended for the list. Amazon SES stays for the app's own mail (LGC-146).

## What is not known (and decides it)

1. The church's Mailchimp plan, monthly bill, audience size and template type. Ask via Ron. Unverified until then.
2. Whether the church's plan, or a free test account, accepts our own HTML through the API. Needs the test account (LGC-130).
3. Mailchimp prices below are from the vault's read of 2026-12-10; mailchimp.com could not be fetched on 2026-12-18. MailerLite and Resend prices were read from their sites on 2026-12-18.

## Cost for about 150 people (a list of about 200 to leave room)

The church sends about 4,800 emails a month today (about 200 people, weekly plus extras; unverified). With 150 to 200 people, one weekly update is about 650 to 870 sends a month.

| Provider and plan | Fits? | Cost a month |
|---|---|---|
| Mailchimp Free | No: 500 sends a month, no scheduling | $0 |
| Mailchimp Essentials | Probably not: custom HTML create-only, "upgrade to send" (inferred, unverified) | about $13 |
| Mailchimp Standard | Yes, 5 users, sends 12x contacts | about $20 promo price; 15% nonprofit discount by request, so about $17 |
| MailerLite Free | List fits (250 subscribers, 2,500 emails a month, 2 seats). Going over 250 pauses sending. API access marked "Limited" and custom HTML may be refused | $0 |
| MailerLite Comfort | Yes, 3 seats, sends 10x the subscriber tier | from $12; 30% nonprofit discount with proof such as the IRS letter, so about $8 to $9; 10% off if paid yearly (only the larger discount applies) |
| Resend Free | No: 100 emails a day, so a 150-person emergency email fails | $0 |
| Resend Pro | Sending is fine; pricing for a contact list is a slider on their page that could not be read (unverified) | $20 listed for the transactional plan; 50% nonprofit discount |

Yearly: Mailchimp Standard about $200 to $240. MailerLite Comfort with the nonprofit discount about $100. MailerLite Free $0 if the API allows our HTML on Free (to test).

## API for the weekly update and the emergency email

Both providers can do "draft, then a person sends". Our wrapper must never call send or schedule; a test should assert that.

- **Mailchimp:** `POST /campaigns`, `PUT /campaigns/{id}/content` with `html` and `plain_text`, `GET /campaigns/{id}/send-checklist`, `POST /campaigns/{id}/actions/test`. Stop. A person presses Send. Whole list is `recipients.list_id`; segments by saved segment. Key: full access, can't be scoped, belongs to the user who made it. Detail in the vault note `mailchimp-api.md`.
- **MailerLite:** `POST https://connect.mailerlite.com/api/campaigns` makes a draft; "the campaign is not sent until you schedule it". Body takes `emails[].subject`, `from_name`, `from` (must already be verified), `content` (HTML), and `groups` or `segments`. Scheduling (`delivery: instant`) is what sends, so we never call it. The docs say the HTML `content` field is "not available on every plan and returns an error", without saying which plans (re-read 2026-12-18). The pricing page lists "API & MCP access" as Limited on Free. Test on a free account before relying on either. The key goes in an Authorization header; limit is 120 requests a minute, no read-only scope found.
- **Resend:** `POST /broadcasts` with `html`, `from`, `subject` and a segment. It is a draft unless `send: true` (default false), then a separate send call. Unsubscribe link comes from `{{{RESEND_UNSUBSCRIBE_URL}}}`. Plain text is generated if not given. Broadcasts only go to stored contacts. Review happens in Resend's Broadcasts screen.
- **Emergency all-members email:** the same draft, addressed to the whole list. The provider's list is the opt-in list, not necessarily every member in our system. If the elders want "every member whatever their opt-in", that is a separate send from our app through SES (LGC-146), not the list provider. That is a church decision, not a technical one.

## What moving the list and the permissions involves

Mailchimp to MailerLite:

1. **Export from Mailchimp** (audience, Export): the subscribed list, and also the unsubscribed and cleaned (bounced) lists. All three are needed.
2. **Import into MailerLite:** subscribed as active; unsubscribed and bounced as unsubscribed and bounced, so nobody who opted out gets mail. Check the import mapping (status column, name, tags). Unverified: MailerLite's own "import from Mailchimp" tool; look for it in their import screen.
3. **The sign-up form.** The public site links to a Mailchimp sign-up page through the `mailchimpUrl` site setting in `sites/la-grange/config.js` (the office can also change it in Settings). A move means making a MailerLite form and changing that one value. No code change.
4. **Sender domain.** The church's mail is sent from the preacher's address. The new provider needs its sender verified, and DKIM/SPF records on the church's domain (today only Scott can add DNS records). Do this before the first send, or the mail lands in spam. Warm up with the weekly update, not the emergency email.
5. **Permissions.** Today the Mailchimp account is the church's login(s) and one key belongs to one user. On MailerLite, make the account church-owned (office email), add Scott and Brynna as seats (2 on Free, 3 on Comfort), and make the API key under a dedicated user so it doesn't die when a person leaves. Same rule on Mailchimp.
6. **Past campaigns and templates** don't move. Keep the old account read-only for a while, or export reports first.
7. **SMS.** Mailchimp has an SMS feature and about 12 people signed up for it. MailerLite has no SMS as far as the pricing page shows. SMS is deferred anyway (LGC-2), but tell the church.
8. **New accounts** may be reviewed by hand by MailerLite before sending (unverified); start two days before the first real send.
9. **Data is hosted in the EU** (MailerLite). Mention it to the elders.
10. **Consent.** Moving only subscribed people on the same terms they signed up for is normal. Don't add anyone who wasn't on the list. If a new send in a new tool is a first mail, say so in it.

Effort: one evening for the export, import and form, plus the DNS wait. Risk: the people who opted out come back if their status is lost in step 2.

## Choose by

- Keep Mailchimp if the church's plan already sends our HTML and the bill is about $20 a month or less.
- Move to MailerLite Comfort (nonprofit rate, about $8 to $9) if the bill is higher, or if the Mailchimp plan can't send our HTML.
- MailerLite Free is worth trying only if the test account shows HTML content works on Free; otherwise the extra $8 to $9 a month buys certainty.

## Sources

mailerlite.com/pricing (2026-12-18); developers.mailerlite.com/api/campaigns (2026-12-18); resend.com/pricing and the Create Broadcast reference (2026-12-18); Mailchimp figures from the vault note `mailchimp-api.md` (2026-12-10); email-provider decisions from `go-live-email.md` (LGC-146).
