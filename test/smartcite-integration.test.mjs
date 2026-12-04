// Integration with a real tool's output (2026-12-04): crawled addresses, the tool's own names, run comparison, the live
// site check, and — when one is checked in — the agreed real Smartcite sample in examples/smartcite-real/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generate } from '../src/site/generator.mjs';
import { evaluate } from '../src/answers/evaluator.mjs';
import { applySuggestions, checkOutput } from '../src/answers/output-check.mjs';
import { compareMetrics, summaryMetrics, toolIdentity } from '../src/answers/score-summary.mjs';
import { checkLiveSite, samplePages } from '../src/answers/live-check.mjs';

let truth, parent, directory;
test.before(async () => {
  parent = await mkdtemp(join(tmpdir(), 'siteforge-smartcite-'));
  directory = join(parent, 'site');
  await generate({ version: 1, seed: 11, site: { id: 'smartcite-library', domain: 'library', framework: 'html', pageCount: 40, baseUrl: 'http://127.0.0.1:4310' }, noise: { level: 'low' } }, directory);
  truth = JSON.parse(await readFile(join(directory, 'private', 'answer-key.json'), 'utf8'));
});
test.after(() => rm(parent, { recursive: true, force: true }));

const longDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }) : value;
function toolLike(crawled = 'http://127.0.0.1:41234') {
  const rename = { title: 'Title', author: 'Written by', publicationDate: 'Publication Date', isbn: 'ISBN-13' };
  return { version: 1, tool: 'smartcite 2.4.0', pages: truth.pages.map(page => ({
    url: crawled + page.url, cluster: `c-${page.expectedCluster}`, contentType: `T_${page.contentType}`,
    fields: Object.fromEntries(Object.entries(page.fields).map(([name, value]) => [rename[name] ?? name, longDate(value)])),
  })) };
}

test('full URLs from another address score zero and are explained; originAliases fixes them', () => {
  const actual = { version: 1, pages: truth.pages.map(page => ({ url: `http://127.0.0.1:9600${page.url}`, cluster: page.expectedCluster })) };
  const plain = evaluate(truth, actual);
  assert.equal(plain.coverage.observed, 0);
  assert.equal(plain.urlOrigins.foreign[0].origin, 'http://127.0.0.1:9600');
  assert.match(plain.warnings[0], /not on the answer key's http:\/\/127\.0\.0\.1:4310/);
  const aliased = evaluate(truth, actual, { originAliases: ['http://127.0.0.1:9600/'] });
  assert.equal(aliased.coverage.recall, 1);
  assert.deepEqual(aliased.warnings, []);
  // The app's sites have an address without a port; the crawled port must not survive the mapping.
  const portless = { ...truth, site: { ...truth.site, baseUrl: 'http://site-001-library.siteforge.test' } };
  const fromPreview = evaluate(portless, { version: 1, pages: truth.pages.map(page => ({ url: `http://127.0.0.1:41234${page.url}`, cluster: page.expectedCluster })) }, { originAliases: ['http://127.0.0.1:41234'] });
  assert.equal(fromPreview.coverage.recall, 1);
  assert.deepEqual(fromPreview.urlOrigins.foreign, []);
  assert.throws(() => evaluate(truth, actual, { originAliases: ['ftp://x'] }), /originAliases\[0\]/);
  assert.throws(() => evaluate(truth, actual, { originAliases: 'http://x' }), /originAliases/);
});

test('the compatibility check suggests the address, type, field and date mappings of a tool with its own names', () => {
  const actual = toolLike();
  const check = checkOutput(truth, actual);
  assert.equal(check.ok, true);
  assert.deepEqual(check.suggestions.originAliases, ['http://127.0.0.1:41234']);
  assert.equal(check.suggestions.contentTypeMap.T_book, 'book');
  assert.equal(check.suggestions.fieldNameMap['Written by'], 'author');
  assert.equal(check.suggestions.fieldNameMap['Publication Date'], 'publicationDate');
  assert(check.suggestions.dateFields.includes('publicationDate'));
  const before = evaluate(truth, actual);
  const after = evaluate(truth, actual, applySuggestions({}, check.suggestions));
  assert.equal(before.coverage.observed, 0);
  assert.equal(after.coverage.recall, 1);
  assert.equal(after.contentType.accuracy, 1);
  assert.equal(after.fields.values.f1, 1);
});

test('the compatibility check lists every format error and spots slash-only and labelled values', () => {
  const bad = checkOutput(truth, { version: 2, pages: [{ url: '' }, { url: '/a', cluster: 'x', fields: { a: 1 } }, { url: '/a#top', cluster: 'x' }] });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.errors.slice(0, 3), ['actual.version: expected 1', 'actual.pages[0].url: expected a non-empty string', 'actual.pages[1].fields.a: expected a string']);
  assert.match(bad.errors[3], /actual\.pages\[2\]\.url: same page as actual\.pages\[1\]/);
  const detail = truth.pages.find(page => page.kind === 'detail' && page.fields.author);
  const slash = checkOutput(truth, { version: 1, pages: [{ url: detail.url.replace(/\/$/, ''), cluster: 'x' }, { url: detail.url, cluster: 'x', fields: { author: `Author: ${detail.fields.author}` } }] });
  assert(slash.warnings.some(warning => /1 URLs match a page only with or without a trailing slash/.test(warning)), slash.warnings.join('\n'));
  assert(slash.warnings.some(warning => /contain the right text plus more/.test(warning)));
});

test('run comparison marks regressions and improvements beyond the tolerance', () => {
  const good = evaluate(truth, { version: 1, pages: truth.pages.map(page => ({ url: page.url, cluster: page.expectedCluster, fields: page.fields })) });
  const worse = evaluate(truth, { version: 1, pages: truth.pages.slice(0, 20).map(page => ({ url: page.url, cluster: page.expectedCluster, fields: page.fields })) });
  const changes = Object.fromEntries(compareMetrics(summaryMetrics(good), summaryMetrics(worse)).map(change => [change.key, change]));
  assert.equal(changes.pagesFound.change, 'worse');
  assert.equal(changes.pagesFound.delta, -0.5);
  assert.equal(changes.fieldValueF1.change, 'same');
  assert.equal(changes.relationshipF1.change, 'same');
  assert.equal(compareMetrics(summaryMetrics(worse), summaryMetrics(good)).find(change => change.key === 'pagesFound').change, 'better');
  assert.deepEqual(toolIdentity({ tool: 'smartcite 2.4.0' }), { name: 'smartcite', version: '2.4.0', raw: 'smartcite 2.4.0' });
  assert.deepEqual(toolIdentity({ tool: 'Smartcite', toolVersion: '3.0.0-rc.1' }), { name: 'Smartcite', version: '3.0.0-rc.1', raw: 'Smartcite' });
  assert.deepEqual(toolIdentity({}), { name: null, version: null, raw: null });
});

test('the live check tells a broken site from a healthy one', async () => {
  const pages = new Map(truth.pages.map(page => [page.url, page]));
  let broken = false, hideAuthor = false;
  const server = createServer((request, response) => {
    const page = pages.get(request.url);
    if (!page) { response.writeHead(404).end(); return; }
    if (broken && page.kind === 'detail') { response.writeHead(500).end('error'); return; }
    // Values split into inline runs, as the split-text-runs noise does, still count as shown.
    const show = (value) => { const text = String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;'); return /^(\/|https?:)/.test(text) ? `<img src="${text}" alt="">` : `<span>${text.slice(0, 1)}</span><span>${text.slice(1)}</span>`; };
    response.writeHead(200, { 'Content-Type': 'text/html' }).end(`<html><body>${Object.entries(page.fields).filter(([name]) => !(hideAuthor && name === 'author')).map(([, value]) => `<p>${show(value)}</p>`).join('')}</body></html>`);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const healthy = await checkLiveSite(truth, base);
    assert.equal(healthy.ok, true, JSON.stringify(healthy.problems.slice(0, 2)));
    assert.equal(healthy.matching, truth.pages.length);
    hideAuthor = true;
    const missing = await checkLiveSite(truth, base);
    assert.equal(missing.ok, false);
    assert(missing.problems.every(problem => problem.kind === 'missingValues' && problem.fields.some(item => item.field === 'author')));
    assert.equal(missing.missingValues, truth.pages.filter(page => typeof page.fields.author === 'string' && page.fields.author.length < 300).length);
    hideAuthor = false; broken = true;
    const failing = await checkLiveSite(truth, base, { limit: 10 });
    assert.equal(failing.ok, false);
    assert.equal(failing.checked, 10);
    assert.equal(failing.sampled, true);
    assert(failing.problems.every(problem => problem.kind === 'wrongStatus' && problem.actual === 500));
  } finally { server.close(); }
  assert.deepEqual(samplePages([1, 2, 3, 4], 2), [1, 3]);
  await assert.rejects(checkLiveSite(truth, 'ftp://x'), /http/);
});

// The agreed real Smartcite export. Put the export and the answer key it was crawled from in examples/smartcite-real/
// (see the README there); this test then checks that it is in the agreed format and scores without errors.
test('the agreed real Smartcite export (when present) is in the agreed format and scores', async (t) => {
  const folder = new URL('../examples/smartcite-real/', import.meta.url);
  const output = new URL('output.json', folder), key = new URL('answer-key.json', folder);
  try { await access(output); await access(key); } catch { t.skip('No real Smartcite export in examples/smartcite-real/ yet.'); return; }
  const sample = JSON.parse(await readFile(output, 'utf8'));
  const sampleTruth = JSON.parse(await readFile(key, 'utf8'));
  const options = JSON.parse(await readFile(new URL('options.json', folder), 'utf8').catch(() => '{}'));
  const check = checkOutput(sampleTruth, sample, options);
  assert.deepEqual(check.errors, [], 'the export is in the agreed format');
  const report = evaluate(sampleTruth, sample, applySuggestions(options, check.suggestions));
  assert(report.coverage.observed > 0, 'the export matches pages of its answer key');
});

test('once the suggested mappings are applied, nothing more is suggested', () => {
  const actual = toolLike();
  const first = checkOutput(truth, actual);
  const again = checkOutput(truth, actual, applySuggestions({}, first.suggestions));
  assert.equal(again.suggestions.fieldNameMap, undefined);
  assert.equal(again.suggestions.contentTypeMap, undefined);
  assert.equal(again.suggestions.dateFields, undefined);
});
