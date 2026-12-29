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

Later PRs: gallery, video, map, audio, then the site-aware blocks (cards, give, email list, social, blog list).

# Blog, search description and site menu (LGC-218)

- **Blog.** `blog` is a piece type (title, slug, `publishedAt`, one `_image` with its own `imageAlt`, `main` area of the content-page blocks, `metaDescription`). `blog-page` is the page type that lists them newest first at its own address, with each post below it. The office adds one Blog page; an editor can place it anywhere.
- **Search description.** `metaDescription` (up to 300 characters) is on content pages, blog pages and posts. `outerLayout.html` prints `<meta name="description">` from the post or page being shown. A post never borrows its list page's sentence. The `noindex, nofollow` lines stay (proof of concept).
- **Site menu.** The header links are the `siteMenu` array in the site settings (label and address; a path on this site, `https://`, `mailto:` or `tel:`). Give and Member sign-in are still added by the template. A site with no saved menu gets the site config's `menu` (`sites/<name>/config.js`) written into its settings at start-up, in each locale's language; an empty menu falls back to the config. A config label that starts `church:` is an interface string; a `legacy` entry points at `currentSiteUrl` until the page is ported.
