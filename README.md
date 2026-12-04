# SiteForge

SiteForge builds fake websites for testing Smartcite, a tool that crawls websites and moves their content to a new system.
Each fake site comes with an answer key: a JSON file that lists every page on the site and every value on each page.
You run Smartcite on the site, then compare what it found with the answer key.

The organizations, people and records are invented. Page layouts follow real sites such as si.edu, nypl.org and
boston.gov, but no real content is copied.

## Run it

You need [Node.js 24](https://nodejs.org). Then, in a terminal:

```bash
git clone https://github.com/AryanMick/siteforge.git
cd siteforge
npm start
```

The first start installs everything (a few minutes). Then the app opens in your browser at http://127.0.0.1:4400. It
runs on your computer only. Press Ctrl+C or close the terminal to stop it. Next time, run `npm start` in the same
folder.

No Git? Press **Code → Download ZIP** on GitHub, unzip it, and double-click `Open SiteForge.command` (Mac) or
`Open SiteForge.bat` (Windows). The first time, macOS may say it can't check the file: open **System Settings →
Privacy & Security** and press **Open Anyway**.

## Addresses

| Address | What it opens |
| --- | --- |
| http://127.0.0.1:4400 | SiteForge |
| http://127.0.0.1:9400 and /wp-admin | The local WordPress and its dashboard |
| http://127.0.0.1:9600 and /admin | The local Drupal and its admin |
| http://localhost:8080 and /wp-admin | The Docker WordPress with a real theme (`bash scripts/test-theme.sh`), if you use it |
| http://127.0.0.1:4400/wp-admin, /admin, /wordpress, /drupal | Shortcuts from SiteForge to the same pages. If that CMS is off, you get a Start button. |

Both CMSs log in as `admin` / `password`, and opening their admin logs you in. Typing /wp-admin or /wp-login.php on
the Drupal site goes to Drupal's admin or login, and /admin on the WordPress site goes to /wp-admin.

## Make a test set

Fill in **Create test set** and press **Generate test set**.

| Setting | What it does |
| --- | --- |
| Websites | How many sites to build (1 to 500). |
| Pages per site | How many pages each site has (5 to 100,000). 0 picks a random size. |
| Site type | Library, government, city, university, healthcare, documentation, museum, nonprofit, public records or news. Each type has its own content and layouts. |
| Technology | Plain HTML, React or Angular. React and Angular pages are built in the browser, like real apps. |
| CMS markup | None, WordPress or Drupal. Adds the classes, scripts and headers those systems put on every page. |
| Markup noise | How much broken or messy HTML to add, from clean to high. |
| Look & page source | Old, conventional or modern design, page-builder markup (Gutenberg, Elementor, Beaver Builder, Divi, WPBakery, Oxygen, Bricks, Avada or SiteOrigin) and how fields are laid out. |
| Noise & scenarios | Which kinds of problems to add, such as misleading metadata, damaged HTML or crawler traps, and how hard to make them. |
| Links & responses | How links are written (relative, root-relative, full URLs or mixed) and server problems such as errors and redirect loops. |
| Repeatability | The seed. The same seed and settings always build the same sites. |

**Randomize settings** sets every choice to random.

## Use a test set

Open **Saved test sets**. Each site has these buttons:

- **Preview** starts the site at a local address. Point Smartcite at that address.
- **ZIP** downloads the website files only. This is what Smartcite may see.
- **JSON** downloads the answer key. Keep it away from Smartcite.
- **WP** and **Drupal** download a theme or module that installs the site into a real WordPress or Drupal.
- **Score** opens the scoring panel: choose what was crawled, verify the site, upload Smartcite's output and see what
  it got wrong (see below).
- **Push** puts the site's content into the real WordPress on your computer (see below).
- **Drupal ↑** puts the site into the real Drupal on your computer (see below).

**Download full test package** saves every site and its answer key, one folder per site.

## The answer key

For every page the answer key records its URL, its content type, its cluster (pages with the same data structure share
a cluster), every field value, which optional fields are missing, links to related records, the records shown on listing
pages and every piece of noise that was added. It is written from the source data before any HTML exists, so it is
always correct.

## Score Smartcite's output

Smartcite writes one JSON file per site:

```json
{ "version": 1, "tool": "smartcite 2.4.0", "pages": [
  { "url": "/books/000001-the-lost-house/", "cluster": "group-7", "contentType": "book",
    "fields": { "title": "The Lost House", "author": "Barry Hills" } } ] }
```

Only `url` and `cluster` are required. `contentType`, `fields`, `relationships` and `repeatedItems` are scored when
present. `tool` (name and version) is not scored but is saved with each score. The full format is in
`examples/smartcite-output.schema.json`. URLs can be relative or full: full URLs on the address that was crawled
(a preview port, the local Drupal or WordPress) are matched to the answer key's pages.

In the app, press **Score** next to a site:

1. **Score against** what Smartcite crawled. **Preview** and **Drupal** use the site's answer key; **WordPress** uses
   the WordPress answer key that **Push** wrote, with WordPress's real addresses. A target is greyed out until it is
   ready (pushed into WordPress, or the site that is in Drupal now). If Smartcite crawled another address, enter it
   under **Crawled address**.
2. **Verify site** opens every page of that running site (up to 2,000, spread evenly) and checks it against the answer
   key. Do this first: if the site itself is broken, the problem is listed here and not blamed on Smartcite. Pages with
   planned server conditions (errors, redirects) are checked for their planned status only; React and Angular sites
   for status only.
3. **Upload output.** The panel shows the headline scores, what to check about the file (for example URLs on another
   address, or parts it did not report), and the comparison with the previous score of the same target and answer key.
   Metrics that got worse are marked in red.
4. If Smartcite uses its own names for content types or fields, or writes dates another way, the panel suggests
   mappings and explains each one. **Score again with these mappings** applies them.
5. **Failures** lists missed pages, wrong values (expected next to extracted), missing and extra fields, cluster splits
   and merges, relationship misses and extra URLs. **By noise type** and **By content type** show the scores for each,
   worst first.
6. **History** keeps every score on this computer, with the uploaded file, the tool's name and version, the answer key
   it was scored against (file, page count, SHA-256), and the last site check. Open an older score, compare any two,
   download the uploaded file again or delete a score. Up to 100 scores are kept per site.

From the command line:

```bash
node src/cli.mjs check-output --truth answer-key.json --actual output.json      # format errors and suggested mappings
node src/cli.mjs evaluate --truth answer-key.json --actual output.json --out report
node src/cli.mjs evaluate ... --origin http://127.0.0.1:9600                   # full URLs from a crawl of that address
node src/cli.mjs evaluate ... --apply-suggestions                              # apply check-output's mappings
node src/cli.mjs evaluate ... --compare old-report/report.json                 # exits 3 if a metric got worse
```

The report shows how many pages were found, how well pages were grouped, and how many field values, relationships and
listing records were right.

### Scoring through the API

The app's API works from scripts too (from this computer only; send `Origin: http://127.0.0.1:4400` on POST and
DELETE). `<site>` is `/api/fixtures/<test set id>/sites/<site id>`.

| Request | What it does |
| --- | --- |
| `POST <site>/score` with the output as the body | Scores it against the Preview answer key and saves the score. |
| `POST <site>/score` with `{ "actual": …, "target": "wordpress", "origin": …, "options": …, "applySuggestions": true, "save": false, "fileName": … }` | The same with settings. `target` is `preview`, `wordpress` or `drupal`; `?target=` and `?save=0` work too. Answers `{ report, compatibility, run, options }`. |
| `GET <site>/score` | Saved scores, newest first (without reports), and which targets are ready. |
| `GET <site>/score?run=<id>` | One saved score with its full report. `&kind=output` downloads the file that was scored. |
| `DELETE <site>/score?run=<id>` | Deletes a saved score. |
| `POST <site>/verify` with `{ "target": "preview", "limit": 2000 }` | Verifies the running site. `limit: 0` checks every page. |
| `GET <site>/verify?target=preview` | The last verification for that target. |

## Put a site into a real WordPress

SiteForge can run a real WordPress on your computer and fill it with a generated site's content. You don't need PHP,
MySQL or Docker: WordPress Playground runs WordPress inside Node.js.

1. In **Saved test sets**, open a set and press **Start WordPress**. The first start downloads WordPress and the free
   Elementor plugin and takes about a minute. Later starts take 15 to 20 seconds.
2. Choose how pages are built: **WordPress blocks** (the theme's own layout) or **Elementor** (the real Elementor page
   builder).
3. Press **Push** next to a site, or **Push all sites** to push the whole set one site after another. Sites from
   different test sets never overwrite each other.
4. Open **/wp-admin** (http://127.0.0.1:9400/wp-admin/, user `admin`, password `password`). The menu shows the site's
   content types, such as **Books**, **Authors** and **Events**, each with its fields as columns. Typing
   http://127.0.0.1:4400/wp-admin works too: it opens the WordPress dashboard, or a **Start WordPress** button if
   WordPress is stopped.

What the push does:

- Each SiteForge content type becomes a WordPress content type (custom post type) at the same address, such as
  `/books/` and `/books/000001-the-lost-house/`. If the WordPress site already has a matching type, it is reused.
- Fields are saved as custom fields and shown on the page. Images go into the media library. Topics become tags in
  a **Topics** list.
- The active WordPress theme (Twenty Twenty-Five by default) decides how everything looks.
- Pushing again updates the same posts. **Content types in this WordPress** shows what the site already has.
- Each push writes a WordPress answer key with WordPress's real addresses. Download it next to the push result and
  score Smartcite's crawl of the WordPress site against it.

The same works on any other WordPress: install the plugin in `wordpress/siteforge-importer/`, copy the token from
**Settings → SiteForge Importer**, and run
`node src/cli.mjs wordpress push <site folder> --url <wordpress address> --token <token>` (add `--builder elementor` for
Elementor). The local WordPress keeps its files and database in `.wordpress/` (about 260 MB). Delete `.wordpress/site/`
to start again with an empty WordPress.

### WordPress in Docker, with a real theme

An alternative to the Playground WordPress above: a real WordPress, PHP and MySQL in Docker. Use it to put a generated
site into an existing theme such as Astra or Kadence. Needs [Docker Desktop](https://www.docker.com/products/docker-desktop/)
(or Docker with the compose plugin) running. The SiteForge Importer plugin (`wordpress/siteforge-importer`) is mounted into the container and activated
by `up`, which also writes its token to `.wordpress-docker/connection.json`.

Pick a real theme, let SiteForge interrogate the site, then push the generated content into it. The theme keeps the
design, and content types that already exist (from the theme or a plugin) are reused when they match:

```bash
npm run wordpress:docker -- up                                 # WordPress at http://localhost:8080 (admin / password)
npm run wordpress:docker -- theme astra                        # wordpress.org slug, a theme .zip file or a .zip URL
npm run wordpress:docker -- wp plugin install <slug> --activate  # a plugin the theme needs for its content types
npm run wordpress:docker -- inspect --site outputs/library     # content types, taxonomies, fields; where each type goes
npm run wordpress:docker -- push outputs/library               # same options as wordpress push (--builder, --front-page)
npm run wordpress:docker -- forget outputs/library             # delete what push created
```

Or let SiteForge build its own theme from the site (the WP theme export) and import every page through it:

```bash
npm run wordpress:docker -- load outputs/library    # build the theme, install, activate, import every page
npm run wordpress:docker -- wp theme list           # run any WP-CLI command
npm run wordpress:docker -- down                    # stop, keep the data (reset also deletes it)
```

One command that generates a site and loads it: `bash scripts/test-site.sh`. By default it uses
`examples/wordpress-max-noise.yaml`: every noise type except `delayed-content` (it needs a React or Angular site),
Elementor-style builder markup, source clutter and the mixed server profile. Pass another settings file to use it instead.
The server profile (`transport`) is applied by SiteForge's own server, not by WordPress, so it is recorded in the
answer key but not served from Docker. `baseUrl` in that file must match the WordPress address (port 8080 by default).

The same for a real theme: `bash scripts/test-theme.sh` generates `examples/library.yaml`, starts from an empty
WordPress, installs Astra, shows its content types and pushes the content in. `bash scripts/test-theme.sh kadence
examples/adversarial-library.yaml` picks another theme and settings file. The theme renders the pages, so SiteForge's
markup noise is not on this site; use `test-site.sh` for that.

The login is `admin` / `password` and the address http://localhost:8080 unless you change them: copy
`docker/.env.example` to `docker/.env` and edit it. Loading a new site replaces the previous one. GitHub's checks run
`bash scripts/test-theme.sh astra` on every push and check every page against the WordPress answer key.
## Put a site into a real Drupal

SiteForge also runs a real Drupal 11 on your computer, the same way: no PHP, MySQL or Docker.

1. In **Saved test sets**, open a set and press **Start Drupal**. The first start downloads and installs Drupal (about
   a minute). Later starts take a few seconds.
2. Press **Drupal ↑** next to a site.
3. Open **/admin** (http://127.0.0.1:9600/admin/content, user `admin`, password `password`). Opening /admin logs you in.

Each SiteForge content type becomes a Drupal content type (Book, Event, Author...) and each page a node at the same
address as in the generated site, inside Drupal's own page markup. Because the addresses don't change, the site's own
answer key scores a crawl of the Drupal site. Drupal holds one site at a time: pushing another site replaces it.

Drupal keeps its files and database in `.drupal/` (about 200 MB). Delete `.drupal/site/` to start again. To run on
PHP compiled to WebAssembly, SiteForge changes two things in that copy of Drupal: core's few uses of PHP Fibers run
straight through, and SQLite uses a plain journal instead of WAL. Neither changes the pages Drupal serves.

### WordPress or Drupal theme export

The **WP** and **Drupal** buttons download a package that makes WordPress or Drupal serve the generated pages exactly
as SiteForge made them, with the CMS's own markup around them.

- **WordPress:** upload the WP theme under Appearance → Themes → Add New and activate it. Big themes are too large to
  upload, so unzip them into `wp-content/themes/` instead. Pages import in batches each time you open an admin page,
  or all at once with `php wp-content/themes/<theme>/siteforge-import.php`.
- **Drupal:** unzip the package into the site's `web/` folder and run `drush en siteforge_content -y`. Big sites keep
  importing on admin page loads and cron, or all at once with `drush php:eval "siteforge_content_import_all();"`.

## Check a running site against its answer key

```bash
npm run check:live -- outputs/library/private/answer-key.json http://127.0.0.1:4310            # a preview
npm run check:live -- outputs/library/private/answer-key.json http://127.0.0.1:9600            # the local Drupal
npm run check:live -- outputs/library/private/wordpress-answer-key.json http://127.0.0.1:9400  # the local WordPress
npm run check:live -- outputs/library/private/wordpress-answer-key.json http://localhost:8080   # the Docker WordPress
```

It opens every page in the answer key and reports pages that answer with the wrong status or don't show a value from
the key. Use it before scoring Smartcite, so you know any difference is Smartcite's and not the site's. The app's
**Verify site** button runs the same check. Add `--target preview` for a preview, so pages with planned server
conditions are checked for their planned status, and `--limit N` to check N pages spread over the site.

## Command line

```bash
node src/cli.mjs generate examples/library.yaml --out outputs/library   # build one site from a settings file
node src/cli.mjs serve outputs/library --port 4310                     # preview it
node src/cli.mjs evaluate --truth ... --actual ... --out ...           # score a tool's output
npm run wordpress                                                      # start the local WordPress
node src/cli.mjs wordpress push outputs/library --builder elementor     # push a site into it
npm run drupal                                                         # start the local Drupal
bash scripts/test-theme.sh astra                                       # Docker: a site inside the real Astra theme
node src/cli.mjs drupal push outputs/library                           # put a site into it
npm run benchmark:baseline -- outputs/library                          # score SiteForge's own simple crawler
```

## Folders

| Folder | What it holds |
| --- | --- |
| `app/` | The web app you use at http://127.0.0.1:4400, and its API. |
| `src/site/` | Plans each fake site: settings, records and pages. `generator.mjs` writes the finished site. |
| `src/render/` | Turns pages into HTML: layouts, WordPress and Drupal markup and the CSS. `browser/` holds the scripts that run inside the generated pages. |
| `src/noise/` | Adds the problems on purpose: messy markup, crawler traps and failing server responses. |
| `src/answers/` | Builds the answer key and scores a tool's output against it. |
| `src/cms/` | Packs a site as a WordPress theme or a Drupal module. |
| `src/wordpress/` | Runs the local WordPress, reads what content types a WordPress site has, and pushes a site's content into it. |
| `src/drupal/` | Runs the local Drupal and puts a site into it with the Drupal package from `src/cms/`. |
| `wordpress/siteforge-importer/` | The WordPress plugin that creates the content types, posts, fields and images, and writes the WordPress answer key. |
| `src/preview/` | The local server that shows a generated site. |
| `src/crawl/` | SiteForge's own simple crawlers, used for the baseline benchmark and the app's health check. |
| `src/fixture-lab/` | The app's back end: jobs, saved test sets, downloads and request checks. |
| `src/cli.mjs` | The command-line tool. |
| `scripts/` | Starts the app and its background workers. `checks/` holds the browser tests and `tools/` the benchmarks and audits. |
| `test/` and `features/` | Unit tests and behaviour tests. |
| `config/` | Settings for the behaviour and mutation tests. |
| `docker/` | Optional Docker setups: a real WordPress with real themes (`npm run wordpress:docker`) and a server for a finished test set. |
| `examples/` | Example settings files and the Smartcite output format. |
| `.claude/skills/siteforge/` | Instructions that teach an AI assistant (such as Claude Code) to use SiteForge. |

## Tests

```bash
npm run typecheck       # TypeScript
npm test                # unit tests
npm run test:bdd        # behaviour tests, written in Gherkin
npm run test:mutation   # mutation tests with Stryker (slow)
npm run test:matrix     # every site type with every technology and CMS (about 8 minutes)
```

`npm run test:matrix` builds a small site for each of the 10 site types with HTML, React, Angular and mixed
technology, each with no CMS, WordPress and Drupal markup (120 combinations). For each one it checks the answer key,
opens pages in a browser to find every field where the answer key says it is, requests every link and image, and
scores a perfect answer. `--quick` runs only HTML, React and Angular without CMS markup. The last full run
(2026-11-04) passed all 120.

The browser checks in `scripts/checks/` need the app running. Set `PAGEPILOT_URL=http://127.0.0.1:4400` first
(PowerShell: `$env:PAGEPILOT_URL="http://127.0.0.1:4400"`).

## Known limits

- Windows is checked by GitHub Actions on a Windows machine (unit tests and starting the app), not by hand.
- HTTPS previews need `openssl` installed.
- No real Smartcite output has been scored yet. `examples/smartcite-real/README.md` describes how to check in the
  first agreed export so its format and score are tested on every run.
- WordPress archive pages follow WordPress's defaults (newest first). A theme that changes them is not reflected in the
  WordPress answer key.
