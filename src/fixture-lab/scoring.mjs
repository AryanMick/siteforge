// Scoring a tool's output in the app, by target, with a saved history (2026-12-04).
//
// A generated site can be crawled in three places, and each needs its own answer key and address:
//   preview    the SiteForge preview: the site's own answer key; the preview runs on a random local port
//   wordpress  the local WordPress after Push: the WordPress answer key with WordPress's real addresses
//   drupal     the local Drupal after Drupal ↑: the site's own answer key (same paths) on the Drupal address
// The crawled address is mapped onto the answer key's address (the evaluator's originAliases), so full URLs from a
// crawl of the preview or Drupal match. Every score is saved under <job>/scores/<site>/ with the uploaded output, the
// tool's name and version, which answer key it was scored against (file, SHA-256, page count) and the last Verify
// site result for that target, so runs can be compared and a regression traced to the tool or to the site.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Agent, fetch as undiciFetch } from 'undici';
import { evaluate } from '../answers/evaluator.mjs';
import { applySuggestions, checkOutput } from '../answers/output-check.mjs';
import { summaryMetrics, toolIdentity } from '../answers/score-summary.mjs';
import { checkLiveSite } from '../answers/live-check.mjs';
import { drupalPaths, drupalStatus } from '../drupal/runtime.mjs';
import { readConnection } from '../wordpress/client.mjs';
import { atomicJson, jobDirectory, previewRecord, previewSite } from './store.mjs';
import { FixtureHttpError } from './http.mjs';

export const TARGETS = ['preview', 'wordpress', 'drupal'];
export const MAX_RUNS_PER_SITE = 100;
const RUN_ID = /^\d{8}T\d{9}Z-[0-9a-f]{6}$/;
const TARGET_LABEL = { preview: 'Preview', wordpress: 'WordPress', drupal: 'Drupal' };

const scoresDirectory = (jobId, siteId) => join(jobDirectory(jobId), 'scores', siteId);
const verifyFile = (jobId, siteId, target) => join(jobDirectory(jobId), 'scores', siteId, `verify-${target}.json`);
const originOf = (value) => { try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) ? url.origin : null; } catch { return null; } };
const loopback = (origin) => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname); } catch { return false; } };

async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return null; throw error; }
}

export function validTarget(value) {
  const target = value ?? 'preview';
  if (!TARGETS.includes(target)) throw new FixtureHttpError(400, `target must be one of ${TARGETS.join(', ')}`);
  return target;
}
export function validRunId(value) {
  if (typeof value !== 'string' || !RUN_ID.test(value)) throw new FixtureHttpError(400, 'Invalid score run ID');
  return value;
}

async function drupalHolds(directory) {
  const current = await readJson(join(drupalPaths().data, 'current.json'));
  return Boolean(current?.siteDir) && resolve(current.siteDir) === resolve(directory);
}

/** What each target needs and whether it is ready, for the app's target picker. */
export async function targetStatus(owned, jobId, siteId) {
  const wpKey = join(owned.directory, 'private', 'wordpress-answer-key.json');
  const wpInfo = await stat(wpKey).catch(() => null);
  const preview = await previewRecord(jobId, siteId).catch(() => null);
  const drupal = await drupalStatus().catch(() => ({ state: 'stopped' }));
  const inDrupal = await drupalHolds(owned.directory).catch(() => false);
  return {
    preview: { ready: true, address: preview?.url ?? null, note: preview?.url ? null : 'Verify starts a preview if none is running.' },
    wordpress: { ready: Boolean(wpInfo?.isFile()), keyWrittenAt: wpInfo?.mtime?.toISOString() ?? null, note: wpInfo?.isFile() ? null : 'Push this website into WordPress first; the push writes its WordPress answer key.' },
    drupal: { ready: inDrupal, address: drupal.url ?? null, running: drupal.state === 'running', note: inDrupal ? (drupal.state === 'running' ? null : 'Drupal holds this site but is not running; start it to verify.') : 'Push this website into Drupal first (Drupal ↑). Drupal holds one site at a time.' },
  };
}

/** The answer key and addresses for scoring or verifying `target`. */
export async function resolveTarget(owned, jobId, siteId, target, { origin } = {}) {
  const notes = [];
  const aliases = new Set();
  let file = join(owned.directory, 'private', 'answer-key.json');
  let address = null;
  if (target === 'wordpress') {
    file = join(owned.directory, 'private', 'wordpress-answer-key.json');
    if (!(await stat(file).catch(() => null))?.isFile()) throw new FixtureHttpError(409, 'Push this website into WordPress first; its WordPress answer key is written when the push finishes.');
    const connection = await readConnection(process.cwd()).catch(() => null);
    if (connection?.url) { address = originOf(connection.url); if (address) aliases.add(address); }
  } else if (target === 'drupal') {
    if (!(await drupalHolds(owned.directory))) throw new FixtureHttpError(409, 'This website is not the one in the local Drupal. Push it into Drupal first (Drupal ↑); Drupal holds one site at a time.');
    const status = await drupalStatus();
    address = originOf(status.url ?? '');
    if (address) aliases.add(address);
  } else {
    const record = await previewRecord(jobId, siteId).catch(() => null);
    address = originOf(record?.url ?? '');
    if (address) aliases.add(address);
  }
  if (origin !== undefined && origin !== null && origin !== '') {
    const given = originOf(origin);
    if (!given) throw new FixtureHttpError(400, 'origin must be an http(s) address, such as http://127.0.0.1:4310');
    aliases.add(given);
  }
  const buffer = await readFile(file).catch(error => {
    if (error.code === 'ENOENT' && target !== 'wordpress') return readFile(join(owned.directory, 'private', 'ground-truth.json'));
    throw error;
  });
  const truth = JSON.parse(buffer.toString('utf8'));
  const keyOrigin = originOf(truth.site?.baseUrl ?? '');
  if (keyOrigin) aliases.delete(keyOrigin);
  return {
    target, truth, address,
    answerKey: { file: file.split(/[\\/]/).pop(), sha256: createHash('sha256').update(buffer).digest('hex'), bytes: buffer.length, pages: truth.pages?.length ?? 0, baseUrl: truth.site?.baseUrl ?? null, source: truth.source ?? 'siteforge', generator: truth.generator ?? truth.generatorVersion ?? null, theme: truth.site?.theme?.name ?? null, builder: truth.site?.builder ?? null },
    originAliases: [...aliases], notes,
  };
}

function runId(date) {
  // Milliseconds keep runs in upload order (newest first) even when several are scored in the same second.
  return `${date.toISOString().replace(/[-:.]/g, '')}-${randomBytes(3).toString('hex')}`;
}

function cleanOptions(options) {
  if (options === undefined || options === null) return {};
  if (typeof options !== 'object' || Array.isArray(options)) throw new FixtureHttpError(400, 'options must be an object');
  // Only JSON options reach the server; normalizer functions are a CLI/library feature.
  return JSON.parse(JSON.stringify(options));
}

/**
 * Scores `actual` for one site and target, and saves the run unless `save` is false.
 * @param {{ owned: any, jobId: string, siteId: string, target: string, actual: any, options?: any, origin?: string | null,
 *   fileName?: string | null, applySuggested?: boolean, save?: boolean, rawBytes?: Buffer | null }} input
 */
export async function scoreSite({ owned, jobId, siteId, target, actual, options = {}, origin = null, fileName = null, applySuggested = false, save = true, rawBytes = null }) {
  const resolved = await resolveTarget(owned, jobId, siteId, target, { origin });
  let scoring = cleanOptions(options);
  const compatibility = checkOutput(resolved.truth, actual, scoring);
  if (!compatibility.ok) throw new FixtureHttpError(400, `The tool output does not match the format: ${compatibility.errors.slice(0, 5).join('; ')}${compatibility.errors.length > 5 ? ` (and ${compatibility.errors.length - 5} more)` : ''}`);
  const aliases = new Set([...(scoring.originAliases ?? []), ...resolved.originAliases]);
  // The crawled address is local (preview, WordPress, Drupal): take it from the output when the app doesn't know it,
  // such as a preview that was restarted on another port since the crawl.
  for (const value of compatibility.suggestions.originAliases ?? []) if (loopback(value)) aliases.add(value);
  if (aliases.size) scoring.originAliases = [...aliases];
  if (applySuggested) scoring = applySuggestions(scoring, compatibility.suggestions);
  let report;
  try { report = evaluate(resolved.truth, actual, scoring); }
  catch (error) { if (error instanceof TypeError) throw new FixtureHttpError(400, `The tool output does not match the format: ${error.message}`); throw error; }
  const recheck = applySuggested || aliases.size ? checkOutput(resolved.truth, actual, scoring) : compatibility;
  const createdAt = new Date();
  const verification = await readJson(verifyFile(jobId, siteId, target));
  const text = rawBytes ?? Buffer.from(JSON.stringify(actual));
  const run = {
    id: runId(createdAt), createdAt: createdAt.toISOString(), target, targetLabel: TARGET_LABEL[target],
    tool: toolIdentity(actual),
    upload: { fileName: typeof fileName === 'string' && fileName ? fileName.slice(0, 200) : null, bytes: text.length, sha256: createHash('sha256').update(text).digest('hex'), pages: actual.pages.length },
    fixture: { jobId, jobName: owned.job.name, siteId, siteName: owned.site.name, seed: owned.site.seed ?? owned.job.config?.seed ?? null, answerKey: resolved.answerKey },
    address: resolved.address, options: scoring, appliedSuggestions: Boolean(applySuggested),
    verification: verification ? { ok: verification.ok, checked: verification.checked, problemCount: verification.problemCount, checkedAt: verification.checkedAt, base: verification.base } : null,
    metrics: summaryMetrics(report),
    // The report already explains a foreign address; drop the check's shorter version of the same warning.
    warnings: [...new Set([...(report.warnings ?? []), ...recheck.warnings.filter(warning => !(report.warnings?.length && warning.startsWith('Most page URLs are on')))])],
  };
  if (save) {
    const directory = scoresDirectory(jobId, siteId);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, `${run.id}.output.json`), text, { mode: 0o600, flag: 'wx' });
    await atomicJson(join(directory, `${run.id}.json`), { ...run, compatibility: recheck, report });
    await pruneRuns(jobId, siteId);
  }
  return { report, compatibility: recheck, run: save ? run : { ...run, id: null }, options: scoring, target };
}

async function runFiles(jobId, siteId) {
  let names = [];
  try { names = await readdir(scoresDirectory(jobId, siteId)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  return names.filter(name => RUN_ID.test(name.replace(/\.json$/, '')) && name.endsWith('.json') && !name.endsWith('.output.json')).sort().reverse();
}

async function pruneRuns(jobId, siteId) {
  const files = await runFiles(jobId, siteId);
  for (const name of files.slice(MAX_RUNS_PER_SITE)) {
    const id = name.replace(/\.json$/, '');
    await rm(join(scoresDirectory(jobId, siteId), `${id}.json`), { force: true });
    await rm(join(scoresDirectory(jobId, siteId), `${id}.output.json`), { force: true });
  }
}

/** Saved runs, newest first, without their full reports. */
export async function listRuns(jobId, siteId) {
  const runs = [];
  for (const name of await runFiles(jobId, siteId)) {
    const value = await readJson(join(scoresDirectory(jobId, siteId), name));
    if (!value) continue;
    const { report: _report, compatibility: _compatibility, ...run } = value;
    runs.push(run);
  }
  return runs;
}

export async function readRun(jobId, siteId, id) {
  const value = await readJson(join(scoresDirectory(jobId, siteId), `${validRunId(id)}.json`));
  if (!value) throw new FixtureHttpError(404, 'Score run not found');
  return value;
}

export function runOutputPath(jobId, siteId, id) { return join(scoresDirectory(jobId, siteId), `${validRunId(id)}.output.json`); }

export async function deleteRun(jobId, siteId, id) {
  await readRun(jobId, siteId, id);
  await rm(join(scoresDirectory(jobId, siteId), `${id}.json`), { force: true });
  await rm(runOutputPath(jobId, siteId, id), { force: true });
}

/**
 * Checks the running site for `target` against its answer key and keeps the result for the next scores.
 * @param {{ owned: any, jobId: string, siteId: string, target: string, origin?: string | null, limit?: number }} input
 */
export async function verifySite({ owned, jobId, siteId, target, origin = null, limit = 2000 }) {
  const resolved = await resolveTarget(owned, jobId, siteId, target);
  let base = origin ? originOf(origin) : null;
  if (origin && !base) throw new FixtureHttpError(400, 'origin must be an http(s) address');
  if (!base && target === 'preview') base = originOf((await previewSite(jobId, siteId)).url);
  if (!base && target === 'drupal') {
    const status = await drupalStatus();
    if (status.state !== 'running') throw new FixtureHttpError(409, 'Start Drupal first.');
    base = originOf(status.url);
  }
  if (!base && target === 'wordpress') base = originOf(resolved.truth.site?.baseUrl ?? '') ?? resolved.address;
  if (!base) throw new FixtureHttpError(409, `The ${TARGET_LABEL[target]} site's address is unknown. Start it first.`);
  // An HTTPS preview uses the site's own self-signed certificate: trust exactly that one.
  let fetchImpl;
  if (target === 'preview' && base.startsWith('https:')) {
    const ca = await readFile(join(owned.directory, 'private', 'tls', 'cert.pem')).catch(() => null);
    if (ca) { const dispatcher = new Agent({ connect: { ca } }); fetchImpl = (url, init) => undiciFetch(url, { ...init, dispatcher }); }
  }
  const result = await checkLiveSite(resolved.truth, base, { target, limit, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  const saved = { ...result, answerKey: resolved.answerKey };
  await mkdir(scoresDirectory(jobId, siteId), { recursive: true, mode: 0o700 });
  await atomicJson(verifyFile(jobId, siteId, target), saved);
  return saved;
}

export async function lastVerification(jobId, siteId, target) { return readJson(verifyFile(jobId, siteId, target)); }
