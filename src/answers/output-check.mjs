// Checks a tool's output against the answer key before (and alongside) scoring, and explains what keeps it from
// matching: format errors (all of them, not just the first), URLs on another address, URLs that differ only by a
// trailing slash, the tool's own names for content types and fields, dates written another way, and values that carry
// their labels. It suggests evaluator options (originAliases, contentTypeMap, fieldNameMap, dateFields) that the app
// can apply with one click and the CLI prints. Built for the first real Smartcite export, whose names will not be
// SiteForge's. Suggestions are only offered when the evidence is clear; the report says what each is based on.
import { normalizeDate, normalizeUrl, text, validateActual } from './evaluator.mjs';

const MAX_ERRORS = 50;
const loose = (value) => text(value).toLowerCase();
const nameKey = (value) => String(value).normalize('NFKD').replace(/[̀-ͯ]/gu, '').replace(/[^a-z0-9]/giu, '').toLowerCase();
const isAbsolute = (value) => /^[a-z][a-z0-9+.-]*:/iu.test(value) || value.startsWith('//');
const loopback = (origin) => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname); } catch { return false; } };

function formatErrors(actual) {
  const errors = [];
  const add = (error) => { if (errors.length < MAX_ERRORS) errors.push(error instanceof TypeError ? error.message : String(error)); };
  if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return ['actual: expected an object'];
  const { pages, ...top } = actual;
  try { validateActual({ ...top, pages: [] }); } catch (error) { add(error); }
  if (!Array.isArray(pages)) { if (!errors.length) add(new TypeError('actual.pages: expected an array')); return errors; }
  pages.forEach((page, i) => {
    try { validateActual({ version: 1, pages: [page] }); }
    catch (error) { add(new TypeError(error.message.replace('actual.pages[0]', `actual.pages[${i}]`))); }
  });
  const seen = new Map();
  pages.forEach((page, i) => {
    if (typeof page?.url !== 'string') return;
    let key; try { key = normalizeUrl(page.url, 'http://siteforge.invalid'); } catch { return; }
    if (seen.has(key)) add(new TypeError(`actual.pages[${i}].url: same page as actual.pages[${seen.get(key)}] (${page.url})`));
    else seen.set(key, i);
  });
  return errors;
}

function majority(counts) {
  let best = null, total = 0;
  for (const [label, count] of counts) { total += count; if (!best || count > best[1]) best = [label, count]; }
  return best ? { label: best[0], count: best[1], total, share: best[1] / total } : null;
}

/**
 * @param {object} truth answer key
 * @param {object} actual tool output
 * @param {object} options evaluator options already in use (originAliases, maps...)
 */
export function checkOutput(truth, actual, options = {}) {
  const errors = formatErrors(actual);
  const result = { ok: !errors.length, errors, errorsTruncated: errors.length >= MAX_ERRORS, warnings: [], suggestions: {}, evidence: {}, stats: null };
  if (errors.length || !Array.isArray(truth?.pages)) return result;
  const base = truth.site.baseUrl;
  const baseOrigin = new URL(base).origin;
  const truthPages = new Map(truth.pages.map((page) => [normalizeUrl(page.url, base, options), page]));
  const truthTypes = new Set(truth.pages.map((page) => page.contentType));
  const stats = { pages: actual.pages.length, absoluteUrls: 0, matchedUrls: 0, withContentType: 0, withFields: 0, withRelationships: 0, withRepeatedItems: 0 };

  // URLs: another address, then trailing slashes.
  const foreign = new Map();
  for (const page of actual.pages) {
    if (page.contentType !== undefined) stats.withContentType++;
    if (page.fields !== undefined) stats.withFields++;
    if (page.relationships !== undefined) stats.withRelationships++;
    if (page.repeatedItems !== undefined) stats.withRepeatedItems++;
    if (!isAbsolute(page.url)) continue;
    stats.absoluteUrls++;
    const origin = new URL(normalizeUrl(page.url, base, options)).origin;
    if (origin !== baseOrigin) foreign.set(origin, (foreign.get(origin) ?? 0) + 1);
  }
  const top = majority(foreign);
  const aliases = [...(options.originAliases ?? [])];
  if (top && top.count >= actual.pages.length / 2) {
    aliases.push(top.label);
    result.suggestions.originAliases = [top.label];
    result.evidence.originAliases = `${top.count} of ${actual.pages.length} page URLs are on ${top.label}; the answer key's pages are on ${baseOrigin}.`;
    result.warnings.push(`Most page URLs are on ${top.label}, not ${baseOrigin}. Score with that address as the crawled address${loopback(top.label) ? ' (applied automatically for local addresses)' : ''}.`);
  }
  const scoringOptions = { ...options, originAliases: aliases.length ? aliases : undefined };
  const rows = [];
  let slashOnly = 0;
  for (const page of actual.pages) {
    const key = normalizeUrl(page.url, base, scoringOptions);
    const truthPage = truthPages.get(key);
    if (truthPage) { stats.matchedUrls++; rows.push([truthPage, page]); continue; }
    const other = new URL(key);
    other.pathname = other.pathname.endsWith('/') ? other.pathname.replace(/\/+$/, '') || '/' : `${other.pathname}/`;
    if (truthPages.has(other.href)) slashOnly++;
  }
  if (slashOnly) result.warnings.push(`${slashOnly} URLs match a page only with or without a trailing slash. Report URLs exactly as the site links them; they are not merged when scoring.`);
  if (actual.pages.length && stats.matchedUrls === 0) result.warnings.push('No reported URL matches a page in the answer key. Check that this output is for this website and this target (Preview, WordPress or Drupal).');
  else if (stats.matchedUrls < actual.pages.length / 2) result.warnings.push(`Only ${stats.matchedUrls} of ${actual.pages.length} reported URLs match a page in the answer key.`);

  // Content types: the tool's label → the answer key's type it lands on most.
  const typeVotes = new Map();
  for (const [truthPage, page] of rows) {
    if (page.contentType === undefined) continue;
    const label = page.contentType;
    if (truthTypes.has(label) || options.contentTypeMap?.[label] !== undefined) continue;
    if (!typeVotes.has(label)) typeVotes.set(label, new Map());
    typeVotes.get(label).set(truthPage.contentType, (typeVotes.get(label).get(truthPage.contentType) ?? 0) + 1);
  }
  const typeMap = {}, typeEvidence = {};
  for (const [label, votes] of typeVotes) {
    const best = majority(votes);
    if (best && best.share >= 0.6) { typeMap[label] = best.label; typeEvidence[label] = `${best.count} of ${best.total} pages labelled ${JSON.stringify(label)} are ${best.label} pages.`; }
  }
  if (Object.keys(typeMap).length) { result.suggestions.contentTypeMap = typeMap; result.evidence.contentTypeMap = typeEvidence; }
  const unmapped = [...typeVotes.keys()].filter((label) => !typeMap[label]);
  if (unmapped.length) result.warnings.push(`Content types not in the answer key and with no clear match: ${unmapped.slice(0, 10).map((label) => JSON.stringify(label)).join(', ')}.`);

  // Fields: per answer-key type, the tool's field name → the answer-key field it equals most often (or the same
  // name written another way, such as "Publication Date" for publicationDate).
  const fieldVotes = new Map(); // type → actual name → { seen, names: Map(truth name → equal count) }
  const dateCandidates = new Map(), labelled = new Map();
  for (const [truthPage, page] of rows) {
    if (!page.fields) continue;
    const type = truthPage.contentType;
    const expected = Object.entries(truthPage.fields ?? {}).filter(([name]) => truthPage.fieldStates?.[name] !== 'absent');
    const given = options.fieldNameMap ? (options.fieldNameMap[type] && typeof options.fieldNameMap[type] === 'object' ? options.fieldNameMap[type] : options.fieldNameMap) : {};
    for (const [source, value] of Object.entries(page.fields)) {
      // A name the options already map is checked under its mapped name.
      const name = typeof given[source] === 'string' ? given[source] : source;
      const want = truthPage.fields?.[name];
      if (typeof want === 'string') {
        const a = text(value), b = text(want);
        if (a !== b && normalizeDate(a) !== a && normalizeDate(a) === normalizeDate(b)) dateCandidates.set(name, (dateCandidates.get(name) ?? 0) + 1);
        else if (a !== b && b && loose(a).includes(loose(b))) labelled.set(name, (labelled.get(name) ?? 0) + 1);
        continue;
      }
      if (!fieldVotes.has(type)) fieldVotes.set(type, new Map());
      const byName = fieldVotes.get(type);
      if (!byName.has(name)) byName.set(name, { seen: 0, names: new Map(), dates: new Set() });
      const entry = byName.get(name); entry.seen++;
      for (const [truthName, truthValue] of expected) {
        if (typeof truthValue !== 'string') continue;
        const a = text(value), b = text(truthValue);
        const viaDate = a !== b && normalizeDate(a) !== a && normalizeDate(a) === normalizeDate(b);
        if (a === b || loose(a) === loose(b) || viaDate) entry.names.set(truthName, (entry.names.get(truthName) ?? 0) + 1);
        if (viaDate) entry.dates.add(truthName);
      }
    }
  }
  const perType = {}, fieldEvidence = {};
  for (const [type, byName] of fieldVotes) {
    const schema = new Set(truth.schemas?.[type] ?? truth.pages.filter((page) => page.contentType === type).flatMap((page) => Object.keys(page.fields ?? {})));
    const taken = new Set();
    for (const [name, entry] of [...byName.entries()].sort((a, b) => b[1].seen - a[1].seen)) {
      const sameName = [...schema].find((candidate) => nameKey(candidate) === nameKey(name));
      const best = majority(entry.names);
      let target = null, why = null;
      if (sameName) { target = sameName; why = `same name written another way`; }
      else if (best && best.count / entry.seen >= 0.5 && (best.count >= 2 || entry.seen === 1)) { target = best.label; why = `equal to ${best.label} on ${best.count} of ${entry.seen} pages`; }
      if (!target || taken.has(target)) continue;
      taken.add(target);
      if (entry.dates.has(target)) dateCandidates.set(target, (dateCandidates.get(target) ?? 0) + 1);
      (perType[type] ??= {})[name] = target;
      (fieldEvidence[type] ??= {})[name] = why;
    }
  }
  const typesWithMaps = Object.keys(perType);
  if (typesWithMaps.length) {
    // One map for all types when the suggestions agree; otherwise one per answer-key type (every type gets an entry,
    // so a field that happens to share a type's name is never read as a map).
    const flat = {};
    let agree = true;
    for (const map of Object.values(perType)) for (const [from, to] of Object.entries(map)) { if (flat[from] !== undefined && flat[from] !== to) agree = false; flat[from] = to; }
    const typeNamed = Object.keys(flat).some((name) => truthTypes.has(name));
    result.suggestions.fieldNameMap = agree && !typeNamed ? flat : Object.fromEntries([...truthTypes].sort().map((type) => [type, perType[type] ?? {}]));
    result.evidence.fieldNameMap = fieldEvidence;
  }
  const unknown = [...fieldVotes.values()].flatMap((byName) => [...byName.keys()]).filter((name) => !Object.values(perType).some((map) => map[name]));
  if (unknown.length) result.warnings.push(`Field names not in the answer key and with no clear match: ${[...new Set(unknown)].slice(0, 12).map((name) => JSON.stringify(name)).join(', ')}.`);
  const datesGiven = new Set(Array.isArray(options.dateFields) ? options.dateFields : Object.entries(options.dateFields ?? {}).filter(([, on]) => on).map(([name]) => name));
  for (const name of datesGiven) dateCandidates.delete(name);
  if (dateCandidates.size) {
    result.suggestions.dateFields = [...dateCandidates.keys()].sort();
    result.evidence.dateFields = Object.fromEntries([...dateCandidates].map(([name, count]) => [name, `${count} values are the same date written another way`]));
  }
  if (labelled.size) {
    const worst = [...labelled].sort((a, b) => b[1] - a[1]).slice(0, 5);
    result.warnings.push(`Some values contain the right text plus more, such as a label ("Author: ..."): ${worst.map(([name, count]) => `${name} (${count})`).join(', ')}. They score as wrong.`);
  }
  for (const [label, count] of [['contentType', stats.withContentType], ['fields', stats.withFields], ['relationships', stats.withRelationships], ['repeatedItems', stats.withRepeatedItems]]) {
    if (!count) result.warnings.push(`No page reports ${label}, so that part is not scored.`);
  }
  result.stats = stats;
  return result;
}

/** Evaluator options with the suggestions applied over the given ones. */
export function applySuggestions(options, suggestions) {
  const next = { ...options };
  if (suggestions.originAliases) next.originAliases = [...new Set([...(options.originAliases ?? []), ...suggestions.originAliases])];
  if (suggestions.contentTypeMap) next.contentTypeMap = { ...suggestions.contentTypeMap, ...(options.contentTypeMap ?? {}) };
  if (suggestions.fieldNameMap && !options.fieldNameMap) next.fieldNameMap = suggestions.fieldNameMap;
  if (suggestions.dateFields) next.dateFields = [...new Set([...(Array.isArray(options.dateFields) ? options.dateFields : []), ...suggestions.dateFields])];
  return next;
}
