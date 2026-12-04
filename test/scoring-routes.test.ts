// Scoring by target, saved score history and Verify site through the API (2026-12-04).
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DELETE as removeRun, GET as history, POST as score } from '../app/api/fixtures/[id]/sites/[siteId]/score/route';
import { GET as lastVerify, POST as verify } from '../app/api/fixtures/[id]/sites/[siteId]/verify/route';
import { generate } from '../src/site/generator.mjs';
import { jobDirectory, saveJob, siteDirectory } from '../src/fixture-lab/store.mjs';
import { compareMetrics, comparable } from '../src/answers/score-summary.mjs';

const origin = 'http://127.0.0.1:4400';
const send = (method: string, path: string, body?: unknown, query = '') => new Request(`${origin}${path}${query}`, { method, headers: { Origin: origin, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

test('scores by target, keeps a history with fixture identity, compares runs and verifies the preview', { timeout: 120000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'siteforge-scoring-'));
  const previous = process.env.FIXTURE_LAB_DATA_DIR;
  process.env.FIXTURE_LAB_DATA_DIR = root;
  const id = randomUUID(); const siteId = 'site-001-library';
  const params = { params: Promise.resolve({ id, siteId }) };
  const path = `/api/fixtures/${id}/sites/${siteId}`;
  try {
    await mkdir(jobDirectory(id), { recursive: true });
    await generate({ version: 1, seed: 7, site: { id: siteId, name: 'Scoring library', domain: 'library', framework: 'html', pageCount: 30, baseUrl: 'http://127.0.0.1:4310' }, noise: { level: 'medium' } }, siteDirectory(id, siteId));
    await saveJob({ id, name: 'Scoring set', status: 'completed', config: { seed: 7, siteCount: 1 }, createdAt: new Date().toISOString(), sites: [{ id: siteId, name: 'Scoring library', domain: 'library', framework: 'html', pageCount: 30, seed: 7 }] });
    const truth = JSON.parse(await readFile(join(siteDirectory(id, siteId), 'private', 'answer-key.json'), 'utf8'));

    // A crawl of a preview on another port, with full URLs: matched through the crawled address.
    const crawled = 'http://127.0.0.1:45555';
    const perfect = { version: 1, tool: 'smartcite 2.4.0', pages: truth.pages.map((page: { url: string; expectedCluster: string; contentType: string; fields: Record<string, string> }) => ({ url: crawled + page.url, cluster: page.expectedCluster, contentType: page.contentType, fields: page.fields })) };
    const first = await score(send('POST', `${path}/score`, { actual: perfect, fileName: 'smartcite.json' }), params);
    assert.equal(first.status, 200, await first.clone().text());
    const one = await first.json();
    assert.equal(one.target, 'preview');
    assert.equal(one.report.coverage.recall, 1);
    assert.equal(one.report.fields.values.f1, 1);
    assert.deepEqual(one.report.urlOrigins.aliases, [crawled]);
    assert.equal(one.run.tool.name, 'smartcite'); assert.equal(one.run.tool.version, '2.4.0');
    assert.equal(one.run.fixture.answerKey.file, 'answer-key.json');
    assert.match(one.run.fixture.answerKey.sha256, /^[0-9a-f]{64}$/);
    assert.equal(one.run.fixture.seed, 7);
    assert.equal(one.run.upload.fileName, 'smartcite.json');

    // Without saving, and a worse run through the query-string form.
    const partial = { version: 1, tool: 'smartcite 2.5.0', pages: perfect.pages.slice(0, 15).map(({ url, cluster }: { url: string; cluster: string }) => ({ url, cluster })) };
    const unsaved = await (await score(send('POST', `${path}/score`, partial, '?save=0'), params)).json();
    assert.equal(unsaved.run.id, null);
    const second = await (await score(send('POST', `${path}/score`, partial, '?target=preview'), params)).json();
    assert.equal(second.report.coverage.observed, 15);

    const listed = await (await history(new Request(`${origin}${path}/score`), params)).json();
    assert.equal(listed.runs.length, 2);
    assert.equal(listed.runs[0].id, second.run.id, 'newest first');
    assert.equal(listed.runs[0].report, undefined, 'the list leaves reports out');
    assert.equal(listed.targets.preview.ready, true);
    assert.equal(listed.targets.wordpress.ready, false);
    assert.equal(listed.targets.drupal.ready, false);
    assert(comparable(listed.runs[0], listed.runs[1]));
    const changes = compareMetrics(listed.runs[1].metrics, listed.runs[0].metrics);
    assert.equal(changes.find(change => change.key === 'pagesFound')!.change, 'worse');

    const full = await (await history(new Request(`${origin}${path}/score?run=${one.run.id}`), params)).json();
    assert.equal(full.run.report.coverage.recall, 1);
    const output = await history(new Request(`${origin}${path}/score?run=${one.run.id}&kind=output`), params);
    assert.equal(output.status, 200);
    assert.equal((await output.json()).tool, 'smartcite 2.4.0');
    assert.equal((await history(new Request(`${origin}${path}/score?run=../../x`), params)).status, 400);

    // WordPress and Drupal need their push first.
    const wp = await score(send('POST', `${path}/score`, { actual: perfect, target: 'wordpress' }), params);
    assert.equal(wp.status, 409); assert.match((await wp.json()).error, /Push this website into WordPress/);
    const drupal = await score(send('POST', `${path}/score`, { actual: perfect, target: 'drupal' }), params);
    assert.equal(drupal.status, 409);
    assert.equal((await score(send('POST', `${path}/score`, { actual: perfect, target: 'joomla' }), params)).status, 400);

    // A WordPress answer key is used for the WordPress target.
    const wpKey = { ...truth, source: 'wordpress', site: { ...truth.site, baseUrl: 'http://127.0.0.1:9400' }, pages: truth.pages.slice(0, 5) };
    await writeFile(join(siteDirectory(id, siteId), 'private', 'wordpress-answer-key.json'), JSON.stringify(wpKey));
    const wpScore = await (await score(send('POST', `${path}/score`, { actual: { version: 1, pages: wpKey.pages.map((page: { url: string; expectedCluster: string }) => ({ url: page.url, cluster: page.expectedCluster })) }, target: 'wordpress', save: false }), params)).json();
    assert.equal(wpScore.report.coverage.expected, 5);
    assert.equal(wpScore.run.fixture.answerKey.file, 'wordpress-answer-key.json');

    // Format errors are all reported at once.
    const bad = await score(send('POST', `${path}/score`, { version: 1, pages: [{ url: '/a' }, { url: '/b', cluster: 'x', fields: { title: 3 } }] }), params);
    assert.equal(bad.status, 400);
    const message = (await bad.json()).error;
    assert.match(message, /pages\[0\]\.cluster/); assert.match(message, /pages\[1\]\.fields\.title/);

    // Verify site starts a preview and checks it; the next score records the verification.
    const checked = await verify(send('POST', `${path}/verify`, { target: 'preview' }), params);
    assert.equal(checked.status, 200, await checked.clone().text());
    const result = (await checked.json()).result;
    assert.equal(result.ok, true, JSON.stringify(result.problems.slice(0, 3)));
    assert.equal(result.checked, truth.pages.length);
    assert.equal((await (await lastVerify(new Request(`${origin}${path}/verify?target=preview`), params)).json()).result.checkedAt, result.checkedAt);
    const third = await (await score(send('POST', `${path}/score`, { actual: perfect }), params)).json();
    assert.equal(third.run.verification.ok, true);

    assert.equal((await removeRun(send('DELETE', `${path}/score`, undefined, `?run=${second.run.id}`), params)).status, 200);
    assert.equal((await (await history(new Request(`${origin}${path}/score`), params)).json()).runs.length, 2);
    assert.equal((await removeRun(send('DELETE', `${path}/score`, undefined, `?run=${second.run.id}`), params)).status, 404);
  } finally {
    const preview = JSON.parse(await readFile(join(root, 'previews', `${id}--${siteId}.json`), 'utf8').catch(() => 'null'));
    if (preview?.pid) { try { process.kill(preview.pid, 'SIGTERM'); } catch {} }
    if (previous === undefined) delete process.env.FIXTURE_LAB_DATA_DIR; else process.env.FIXTURE_LAB_DATA_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});
