# Importing the church's current website (LGC-142)

The import reads a **scrape bundle** of the old public site and builds the same pages here from the content blocks (`docs/widgets.md`). It is repeatable and safe to run twice. The pages and the pictures in the bundle are the church's own; the bundle holds real photos, so it stays outside the repo.

## Steps

1. **Scrape** the old site into a folder outside the repo (details in `scripts/scrape-site/README.md`):

   ```
   node scripts/scrape-site/scrape.js --out <private folder>
   ```

   Where only Playwright's own Chromium is installed (the HITB container), add `SCRAPE_BROWSER_CHANNEL=` (empty) in front.
2. **Look at what would happen.** Nothing is added without `--apply`:

   ```
   node app church-site:import-site --bundle <private folder>
   ```

   It lists the pages, posts and pictures, what it left out and why, notes about blocks it could not carry over, the redirects the site config still needs, and how many descriptions it wrote itself.
3. **Add them.** Pages and posts that do not exist yet are added as **drafts**; add `--publish` to publish them, or publish from the site. A page or post that already has the address is left alone, so a second run never overwrites the office's edits.

   ```
   node app church-site:import-site --bundle <private folder> --apply [--publish]
   ```

   `--replace` overwrites the ones that exist, discarding edits. For demo content only.

## What it does

- **Pages** become content pages, one section per old section. Blocks that shared rows on the old grid become columns; a picture beside words becomes an image-and-text block. Lists of names and roles become a list of items; photo sections become galleries; video, audio and the map become their blocks. The words keep only what the blocks accept (paragraphs, H2 to H4, bold, italic, links, lists, quotes); links back to the old site become paths on this one.
- **The old home page, `/events` and `/contact`** are left out, because this site already has them (the site config's `siteImport.skip` says why). The contact page's hours and mailing address go in the site settings.
- **Blog posts** become blog posts with a slug from their title (not Squarespace's placeholder), the date from the blog list, and the old summary. Each old address is redirected to the new one.
- **Pictures** go into the media library once each, by checksum, whatever page uses them. A file that is not the one the scrape recorded, or that lies outside the bundle, is refused.
- **The map** shows the church's own address from the site config: the old map is a picture of tiles with no address in it.
- **Redirects** live in the site config's `legacyRedirects`. The import prints any it needs that the config lacks.

## What a person must still do

- **Read the descriptions of pictures and videos.** The old site's picture descriptions were mostly empty or file names. Where there is none, the import writes a plain one from the page ("Hands of Hope, photo 3 of 8") and counts it; a person replaces those with a sentence about the picture. The count is in the dry run's last line.
- **Read the page descriptions** (for search results). Where the old page had none, the first words of the page are used. They are drafts for the office to approve.
- **Check the three blog posts' dates.** All three show the same date on the old site.
- The site stays `noindex` until the cutover.
