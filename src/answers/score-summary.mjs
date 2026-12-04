// The headline numbers of an evaluation report, and the comparison of two runs. Shared by the score history (server),
// the app (browser) and the CLI, so a run looks the same everywhere. No Node-only imports.

/** [key, label, how to read it]. 'higher' metrics are better when they go up; 'lower' ones when they go down. */
export const METRICS = [
  ['pagesFound', 'Pages found', 'higher', 'rate'],
  ['extraUrls', 'Extra URLs', 'lower', 'count'],
  ['clusterF1', 'Cluster F1', 'higher', 'rate'],
  ['adjustedRandIndex', 'Adjusted Rand index', 'higher', 'index'],
  ['contentType', 'Content type accuracy', 'higher', 'rate'],
  ['fieldPresenceF1', 'Fields found (F1)', 'higher', 'rate'],
  ['fieldValueF1', 'Field values (F1)', 'higher', 'rate'],
  ['relationshipF1', 'Relationships (F1)', 'higher', 'rate'],
  ['listingRecordsF1', 'Listing records (F1)', 'higher', 'rate'],
  ['listingValuesF1', 'Listing values (F1)', 'higher', 'rate'],
];

const num = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Headline metrics of an evaluator report; null where the tool did not supply that part. */
export function summaryMetrics(report) {
  return {
    pagesFound: num(report?.coverage?.recall),
    pagesObserved: num(report?.coverage?.observed),
    pagesExpected: num(report?.coverage?.expected),
    extraUrls: num(report?.coverage?.unexpected),
    clusterF1: num(report?.clustering?.allExpected?.pairs?.f1),
    adjustedRandIndex: num(report?.clustering?.allExpected?.adjustedRandIndex),
    contentType: num(report?.contentType?.accuracy),
    fieldPresenceF1: num(report?.fields?.pagePresence?.f1),
    fieldValueF1: num(report?.fields?.values?.f1),
    relationshipF1: num(report?.relationships?.score?.f1),
    listingRecordsF1: num(report?.repeatedItems?.items?.f1),
    listingValuesF1: num(report?.repeatedItems?.values?.f1),
  };
}

/**
 * Differences from `before` to `after` (metric objects from summaryMetrics). A change counts as a regression or an
 * improvement only beyond `tolerance` (0.005 = half a percentage point; for counts, any change).
 */
export function compareMetrics(before, after, { tolerance = 0.005 } = {}) {
  return METRICS.map(([key, label, better, kind]) => {
    const a = num(before?.[key]), b = num(after?.[key]);
    const delta = a === null || b === null ? null : b - a;
    const limit = kind === 'count' ? 0 : tolerance;
    const change = delta === null ? (a === b ? 'same' : 'unavailable') : Math.abs(delta) <= limit ? 'same'
      : (delta > 0) === (better === 'higher') ? 'better' : 'worse';
    return { key, label, kind, before: a, after: b, delta, change };
  });
}

/** Runs that can be compared fairly: same target and the same answer key (same SHA-256). */
export function comparable(a, b) {
  return Boolean(a && b) && a.target === b.target && a.fixture?.answerKey?.sha256 === b.fixture?.answerKey?.sha256;
}

/** Reads a tool name and version from the output's `tool` ("smartcite 2.3.1") and optional `toolVersion`. */
export function toolIdentity(actual) {
  const raw = typeof actual?.tool === 'string' ? actual.tool.trim().slice(0, 200) : '';
  const explicit = typeof actual?.toolVersion === 'string' ? actual.toolVersion.trim().slice(0, 100) : '';
  const match = /^(.*?)[\s@/v-]+v?(\d+(?:\.\d+)*(?:[-+][\w.-]+)?)$/u.exec(raw);
  const name = (match ? match[1] : raw) || null;
  const version = explicit || (match ? match[2] : '') || null;
  return { name, version, raw: raw || null };
}
