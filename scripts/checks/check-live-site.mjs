// Checks a running site against an answer key: every page answers with the expected status and shows every short
// field value. Works for a preview, the local WordPress or Drupal, or the Docker WordPress. The same check runs from the
// app's Verify site button (src/answers/live-check.mjs).
//   npm run check:live -- <answer-key.json> <site address> [--target preview|wordpress|drupal] [--limit N]
//   npm run check:live -- outputs/library/private/wordpress-answer-key.json http://localhost:8080
// Exits 1 when any page differs, and lists the first ones.
import { readFile } from 'node:fs/promises';
import { checkLiveSite } from '../../src/answers/live-check.mjs';

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(`--${name}`); if (i < 0) return undefined; const [, value] = args.splice(i, 2); return value; };
const target = option('target') ?? 'other';
const limit = Number(option('limit') ?? 0);
const [keyFile, base] = args;
if (!keyFile || !/^https?:\/\//.test(base ?? '') || !Number.isInteger(limit) || limit < 0) {
  console.error('Usage: npm run check:live -- <answer-key.json> <site address, e.g. http://127.0.0.1:9600> [--target preview|wordpress|drupal] [--limit N]');
  process.exit(2);
}
const truth = JSON.parse(await readFile(keyFile, 'utf8'));
const result = await checkLiveSite(truth, base, { target, limit });
console.log(`${result.ok ? 'OK' : 'PROBLEMS'}: ${result.checked - result.problemCount} of ${result.checked} pages match ${keyFile} on ${result.base}`);
for (const line of result.notes) console.log(`  ${line}`);
const describe = (problem) => problem.kind === 'missingValues' ? `${problem.url}: missing ${problem.fields.map(item => item.field).join(', ')}`
  : problem.kind === 'unreachable' ? `${problem.url}: no answer (${problem.message})`
  : `${problem.url}: answered ${problem.actual}, expected ${problem.expected}${problem.message ? ` (${problem.message})` : ''}`;
if (result.problems.length) { console.log(result.problems.slice(0, 20).map(describe).join('\n')); process.exit(1); }
