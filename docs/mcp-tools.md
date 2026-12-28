# Claude's tools on the site (LGC-208)

Claude connects through Apostrophe's own MCP server (ADR 0004). This is what it can do, who may do it, and what replaced each tool of our old `@hostedinthebarn/apostrophe-mcp`, which is retired in LGC-209. It is kept up to date by each LGC-208 pull request.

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
| `bulletin_get_week`, `bulletin_update_draft` | The week's typed boxes; saves them as a draft (refused once signed off or printed). | office | LGC-208 part 2 |
| `roster_gaps`, `roster_draft_next_month` | Problems in a month's roster; suggests and saves next month as a draft (refused if one exists). | office, demo data only | LGC-208 part 2 |
| `tasks_this_week`, `task_add`, `task_tick`, `task_untick` | The week's office tasks; add a one-off; tick or untick one under the person's name. | office | LGC-208 part 2 |
| `directory_search` | Households and people by name: names and serving roles only. | office, demo data only | LGC-208 part 3 |

## Every tool of the old package, and what replaced it

| Old tool | Now | Notes |
|---|---|---|
| `whoami` | `whoami` | Same answer: person, role, acting role, draft-only. |
| `events_list` | `events_list` | Same fields and paging. Uses the site's time zone for "today", where the old one took an option. |
| `event_get` | `get_document` (or `events_list`) | Generic. |
| `event_create_draft` | `create_piece` (type `@apostrophecms/event`) | Single-day only: a repeating or several-day event is refused with the reason. `church-roles` still decides who may add what (an event editor, a group leader's own group, not a regular service). |
| `event_update_draft` | `update_document` | One occurrence only: it becomes its own, as in the admin editor. A change to a series' dates, or "this and all after", is refused. Move, cancel (status) and details work. |
| `bulletin_get_week`, `bulletin_update_draft` | same names, LGC-208 part 2 | |
| `roster_gaps`, `roster_draft_next_month` | same names, LGC-208 part 2 | |
| `tasks_this_week`, `task_add`, `task_tick` | same names, LGC-208 part 2 | |
| `task_untick` | `task_untick`, LGC-208 part 2 | Was added by LGC-180's build of the old package but is missing from the build the site pinned after the 4.35 update; the church's `tasks` module has `untick`, so it is ported. |
| `directory_search` | same name, LGC-208 part 3 | |
| `image_upload` | not ported | The generic `save_image_to_media` is refused under the cap, as tested in LGC-206. Pictures go in through the admin screens; photos of people also wait on LGC-137. The old tool's upload-by-link (with its hardening) is not replaced. |
| `page_areas_get` | `get_page_tree`, `get_document` | Generic. |
| `page_area_update_draft` | `update_document`, `add_widgets`, `move_widgets`, `remove_widgets` | **Wider than before:** the old tool changed only a short list of home-page fields. These draft changes to any page's areas, for the office. Still drafts: nothing is published by Claude. A member who isn't office staff is still refused by `church-roles`. |

## Other differences from the old package

- **Audit.** The old package kept every call for a year in its own log, readable at `/mcp/audit`. Now the church tools write to the office-wide audit page, and Apostrophe's change log covers the writes of the generic tools (`get_changes`, kept 60 days by default).
- **The address** changes from `/mcp` to `/api/v1/@apostrophecms/mcp`.
- **No API keys** in production. People connect through sign-in.
