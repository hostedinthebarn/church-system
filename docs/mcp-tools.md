# Claude's tools on the site (LGC-208)

Claude connects through Apostrophe's own MCP server (ADR 0004). This is what it can do, who may do it, and what replaced each tool of our old `@hostedinthebarn/apostrophe-mcp`, which was retired in LGC-209. It is the record of what the old tools did and what replaced them.

**Office tools** (bulletin, roster, tasks) act as the person who signed in, and only if that person is office staff (an administrator); anyone else is refused with "Only the office can use this tool." and the refusal is on the audit trail.

## The rules every tool lives under

- **Claude acts as a contributor**, whoever signed in: it can read and **draft**, never publish or delete. A person publishes, in the site's own screens.
- **A church tool may act with the signed-in person's real role** (`req.user.realUser`) only where it is narrow, allow-listed and draft-only, or an equally narrow action such as ticking a task. It checks that role first and refuses if the person isn't allowed.
- **Every call to a church tool is written to the audit trail** (`church-audit`, the office-wide audit page): who it acted for, the tool, a hash of the arguments (never the arguments) and the outcome. With no audit trail, the tool does nothing.
- **Member data is demo-only for now.** The tools that read or write member records refuse unless `church-demo` says the data is made up, until the elders sign the data agreement (LGC-15).
- **Events: one occurrence at a time.** Claude can add a single-day event and change or move one occurrence. A repeating or several-day event, and any change to a series' dates, is the office's, in the site's own event editor.

## What Claude has

Apostrophe's generic tools (whoever connects, as a contributor, drafts only): `search_content`, `get_document`, `list_types`, `get_schema`, `get_guidance`, `get_page_tree`, `find_references`, `get_changes`, `get_image`, `create_piece`, `create_page`, `update_document`, `add_widgets`, `copy_widgets`, `move_widgets`, `remove_widgets`, `save_image_to_media`. `publish_document` is switched off. What each type shows a contributor follows its `viewRole`: the people, households, relationships and office notes are admin-only, so Claude sees none of them through these.

The church's own tools (`modules/church-mcp`, tagged `mcp`, so the site's own assistant never has them):

| Tool | Does | Who | Status |
|---|---|---|---|
| `whoami` | Says who signed in, their role, and that Claude works as a contributor. | anyone connected | this PR |
| `events_list` | Lists events from today (or `from`) to `to`, in date order, `limit` up to 50, `page`. Dates are the church's own (its time zone). | anyone connected | this PR |
| `bulletin_get_week` | Reads one week's typed boxes (prayer list, devotional, announcements, figures), and which boxes Claude wrote that a person has not yet confirmed. | office | this PR |
| `bulletin_update_draft` | Saves the boxes it names as a draft, creating the week if there is none. Flagged "drafted by Claude" until a person edits or confirms the box. Refused once the bulletin is signed off or printed. Never the status, sign-off or event ticks. | office | this PR |
| `bulletin_prefill_week` | Starts a week: carries last week's still-current announcements into an empty box (flagged), and reports what the church's records already fill and what only a person can write. | office | this PR |
| `roster_gaps` | What is wrong in a month's servers roster (saved or suggested): empty slots, people away, doubled up. Changes nothing. | office, demo data only | this PR |
| `roster_draft_next_month` | Suggests next month by the site's rotation and saves it as a draft. Nobody is emailed; a person publishes on the roster screen. Refused if that month has a roster. | office, demo data only | this PR |
| `tasks_this_week` | The week's office tasks, who owns each and who ticked it, and the people a task can go to. | office | this PR |
| `task_add`, `task_tick`, `task_untick` | Add a one-off task; tick or untick one under the signed-in person's name. This week only. | office | this PR |
| `directory_search` | Households and people by name, household or serving role: names and serving roles only. The directory's own listing (active, not visitors, not households that left). | office, demo data only | this PR |

## Drafting the weekly update as a blog post (LGC-231)

The weekly update lives in a blog post (LGC-131). Claude may draft it from the author's rough notes; the author or the office edits and publishes it. Checked through a real MCP client, connected as the office administrator (`test-db/mcp-blog-draft.test.js`):

- `create_piece` with type `blog-post` makes a **draft** (never a published copy) with a title, a date, a summary and, through `add_widgets` on the area `body`, the text. The body is an area, so `create_piece` can't carry it: Claude adds a rich-text widget afterwards.
- **No date given: today's date**, in the church's time zone. This is the one church change: the blog post type's `newInstance` (`modules/blog-post`). A date is required to publish.
- **The summary is 300 characters or fewer.** An over-long one is not refused: Apostrophe cuts it at 300, in `create_piece` and `update_document` alike, and Claude isn't told. Claude should keep the summary short itself; the person editing it sees the cut text.
- **Claude can't publish it.** With `publish_document` switched on in a test, the call comes back "forbidden" and no published copy exists. In production the tool is off.
- The draft shows in the editor's Blog posts list, unpublished.

No church tool was needed, so there is no new audit entry: Apostrophe's change log (`get_changes`) records the writes of the generic tools.

## Every tool of the old package, and what replaced it

| Old tool | Now | Notes |
|---|---|---|
| `whoami` | `whoami` | Same answer: person, role, acting role, draft-only. |
| `events_list` | `events_list` | Same fields and paging. Uses the site's time zone for "today", where the old one took an option. |
| `event_get` | `get_document` (or `events_list`) | Generic. |
| `event_create_draft` | `create_piece` (type `@apostrophecms/event`) | Single-day only: a repeating or several-day event is refused with the reason. `church-roles` still decides who may add what (an event editor, a group leader's own group, not a regular service). |
| `event_update_draft` | `update_document` | One occurrence only: it becomes its own, as in the admin editor. A change to a series' dates, or "this and all after", is refused. Move, cancel (status) and details work. |
| `bulletin_get_week`, `bulletin_update_draft` | same names | Same allow-listed boxes and rules. Now also reports which boxes are Claude's and unconfirmed. |
| `bulletin_prefill_week` | same name | The bulletin module registered it with the old package, so it vanished when the site switched in LGC-206 (nothing noticed: its test loaded the old package). `church-mcp` registers it now; the bulletin module no longer depends on the old package. |
| `roster_gaps`, `roster_draft_next_month` | same names | Same rules, demo data only. |
| `tasks_this_week`, `task_add`, `task_tick` | same names | Same. |
| `task_untick` | `task_untick` | Was added by LGC-180's build of the old package but is missing from the build the site pinned after the 4.35 update; the church's `tasks` module has `untick`, so it is ported. |
| `directory_search` | same name | Same listing and the same answer: names and serving roles. Now the contact details are not even loaded (each read names the fields it needs), and the query is never kept: the audit trail holds a hash of it. A person is matched on the name shown (the preferred name, where there is one). |
| `image_upload` | not ported | The generic `save_image_to_media` is refused under the cap, as tested in LGC-206. Pictures go in through the admin screens; photos of people also wait on LGC-137. The old tool's upload-by-link (with its hardening) is not replaced. |
| `page_areas_get` | `get_page_tree`, `get_document` | Generic. |
| `page_area_update_draft` | `update_document`, `add_widgets`, `move_widgets`, `remove_widgets` | **Wider than before:** the old tool changed only a short list of home-page fields. These draft changes to any page's areas, for the office. Still drafts: nothing is published by Claude. A member who isn't office staff is still refused by `church-roles`. |

## Other differences from the old package

- **Audit.** The old package kept every call for a year in its own log, readable at `/mcp/audit`. Now the church tools write to the office-wide audit page, and Apostrophe's change log covers the writes of the generic tools (`get_changes`, kept 60 days by default).
- **The address** changes from `/mcp` to `/api/v1/@apostrophecms/mcp`.
- **No API keys** in production. People connect through sign-in.
