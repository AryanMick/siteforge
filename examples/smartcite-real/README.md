# The agreed real Smartcite export

No real Smartcite export has been scored yet. This folder is where the first agreed one goes, so its format and its
score are checked on every test run (`test/smartcite-integration.test.mjs` skips until the files are here).

1. Generate a small site everyone agrees on (for example `node src/cli.mjs generate examples/library.yaml --out outputs/smartcite-sample`)
   and serve or push it where Smartcite will crawl it.
2. In the app, open **Score** for that site, choose what Smartcite crawls (**Preview**, **WordPress** or **Drupal**) and
   press **Verify site**. Go on only when every page matches, so any difference is Smartcite's.
3. Crawl it with Smartcite and export its JSON.
4. Check the export: `node src/cli.mjs check-output --truth <answer key> --actual <export>`. It lists every format error
   and suggests mappings for Smartcite's own content type and field names (`contentTypeMap`, `fieldNameMap`), for dates
   written another way (`dateFields`) and for the crawled address (`originAliases`). Agree the mappings with the
   Smartcite team, or have Smartcite use SiteForge's names.
5. Copy into this folder:
   - `output.json`: the export, unchanged
   - `answer-key.json`: the answer key it was scored against (`private/answer-key.json`, or
     `private/wordpress-answer-key.json` for a WordPress crawl)
   - `options.json` (optional): the agreed mappings, e.g. `{ "fieldNameMap": { "Written by": "author" } }`
6. Run `npm test`. The test fails if the export stops matching the agreed format or matches no page.

The site is invented, so these files hold no real data and can be committed.
