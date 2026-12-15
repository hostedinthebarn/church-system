# scrape-site (LGC-139)

Reads every public page of a church's current Squarespace site into an import
bundle: structured blocks in page order (with grid widths), full-size images,
and desktop and phone screenshots.

    node scripts/scrape-site/scrape.js --out <private dir outside the repo> \
      [--base <url>] [--expected <file of URLs>] [--delay 1000] [--only /path]

- The base URL defaults to `currentSiteUrl` in `sites/<CHURCH_SITE>/config.js`.
- `--out` inside this repo is refused: the bundle holds real content and photos of real people.
- Public pages only. It never logs in or submits a form, and skips `/search`, `/api`, `/config` and `/directory`.
- Output: `bundle.json`, `site.json` (header, nav, footer once), `inventory.json` (block counts, forms, embeds, external hosts, sitemap diff, warnings), `images/`, `screenshots/`.
- The proxy in `HTTPS_PROXY` is used if set. The site's CDN hosts must be reachable, or images and styling are missing and the run reports them as warnings.
- Tests: `test/scrape-site.test.js` runs the extractor on a local fixture; nothing touches a live site.
