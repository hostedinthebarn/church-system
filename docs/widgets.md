# Content page blocks (LGC-140, PR A)

The "Content page" page type has one `main` area. Every field label and help text is an interface string in `modules/church-site/i18n/church/{en,es}.json`. Schemas are flat on purpose, so the Apostrophe MCP (SW epic 52) can patch a block by its `_id`.

A section holds columns or the leaf blocks. Columns hold the leaf blocks. Text is Apostrophe's rich text, limited to paragraph, H2, H3, H4, bold, italic, link, lists and quote (no colours or fonts; H1 is the page title).

- `church-section`: `background` (plain, panel, brand), `backgroundImage` (optional upload, dark layer added), `padding` (small, medium, large), `width` (narrow, standard, full), `content` (area).
- `church-columns`: `layout` (one, two, third-left, third-right, three, four), `col1` to `col4` (areas; only those the layout uses show). Stacks on phones.
- `church-image`: `_image` (one image, required), `decorative` (bool), `alt` (required unless decorative), `caption`, `linkUrl`, `size` (small, medium, full).
- `church-image-text`: the image fields above, `imageSide` (left, right), `content` (rich text area). The picture goes under the text on phones.
- `church-button`: `label`, `link` (a page path or an http(s) address), `style` (primary, secondary). An http(s) link opens in a new tab and says so to screen readers.
- `church-divider`: `kind` (line, space), `height` (small, medium, large).

Styling is `modules/theme/ui/src/_widgets.scss`, using only `--church-*` theme tokens. No block holds a church value; a test (`test-db/content-page.test.js`) checks the block code for URL and place-name literals.



## Gallery, video, map, audio, list of items (LGC-142)

Offered in a section, in columns, and straight on the page, with the email sign-up and the Events block.

- `church-gallery`: `heading` (optional), `items` (array; each is the image fields above: `_image`, `decorative`, `alt` required unless decorative, `caption`). A grid; no script.
- `church-video`: `url` (YouTube or Vimeo address), `videoTitle` (required: what a screen reader says for the frame), `caption`. The frame comes from `lib/embeds.js`, which accepts only those two providers and rebuilds the address itself (YouTube is framed from `youtube-nocookie.com`). Any other address draws nothing; a signed-in editor sees a warning.
- `church-map`: `mapTitle` (required: what a screen reader says for the frame), `zoom` (close, town, area), `showAddress`. The place is never typed into the block: the coordinates and the address come from the site settings (Latitude, Longitude, Address), else `geo` and `address` in `sites/<name>/config.js`. It shows an OpenStreetMap frame with a marker, a "Get directions" button (Google Maps, to the street address) and a "View a larger map" link. With no coordinates it shows only the address and the directions; with no address either, nothing.
- `church-audio`: `url` (a SoundCloud track, set or playlist), `audioTitle` (required). Same rule as the video.
- `church-cards`: `heading` (optional), `items` (array of `title`, `text`, and an optional `link` with `linkLabel`, which says "Learn more" if empty; an http(s) link opens in a new tab and says so). For the leaders and their roles, the mission's points, the youth groups.
- `church-give-button`: `label` (optional), `style`. The address is the online giving link in the site settings, else `giveUrl` in the site config; with neither, nothing is drawn.
- `church-social-links`: `heading` (optional). The church's Facebook, Instagram, YouTube and podcast links from the site settings, else the site config; with none set, nothing is drawn.

The email-list button (`email-signup`) works the same way, from `mailchimpUrl`.

Every address, and the map's coordinates, go through `lib/embeds.js`, so the providers are listed in one place and tested (`test/embeds.test.js`).

## Blog

`blog-post` is a piece: `title`, `publishedOn` (required), `summary` (shown in the list and used as the page description), and a `body` area (text, image, gallery, video, button, divider). `blog-page` is the page type that lists them newest first, 10 a page, and shows each at `<blog page>/<title-slug>`. Posts are drafts until a person publishes them.

## Page description

A content page and the blog page have a `metaDescription` (up to 300 characters), written under the title in search results; a blog post uses its `summary`. The layout adds `<meta name="description">` when there is one and nothing when there isn't. (The site is still `noindex` until cutover.)

## Banner picture and the site menu (LGC-142)

A content page can have a **banner**: a wide picture behind its title at the top of the page, with a dark layer so the white title reads on any photo. It is decoration (the title says what the page is), so it has no description of its own.

The main menu after Home and Calendar is the **Menu** in the site settings: items that are a page of the site or a typed address, and headings with items under them. A heading is a `<details>`: it opens with a click or Enter, closes on Escape or a click elsewhere, drops down from 861px wide and lists its pages under it on a phone. The heading that holds the current page is underlined, not forced open. Anything that is not a link (a deleted page, a `javascript:` or `//host` address, an empty heading) is not drawn. `Office hours` and `Mailing address` are also in the settings and show on the contact page.
