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
