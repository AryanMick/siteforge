// Checks a running site against an answer key, so a broken site can be told apart from a crawler's mistake: every page
// answers with the status the key expects and shows every short field value. Used by `npm run check:live` and by the
// app's Verify site button. Works for a preview, the local WordPress or Drupal, or the Docker WordPress.
//
// Pages with a planned server condition (the preview's 5xx, redirects, slow bodies...) are only checked on a preview,
// and only for their planned status: their content is meant to be hard to get. On WordPress or Drupal, where those
// conditions are not served, every page must answer 200. Sites rendered in the browser (React, Angular) are checked
// for status only, since their values are not in the page source.

const decode = (text) => text
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#039;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// A WordPress answer key may hold full addresses; check the path on the given site.
export const pathOf = (value) => { try { const u = new URL(value); return u.pathname + u.search; } catch { return value; } };

// Inline tags (a text run split into <span>s, <b>, <a>...) join their text the way a browser shows it; other tags
// separate words.
const INLINE = /<\/?(?:a|abbr|b|bdi|bdo|cite|code|data|dfn|em|font|i|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var|wbr)\b[^>]*>/gi;
const visibleText = (html) => decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>|<!--[\s\S]*?-->/gi, ' ').replace(INLINE, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
const squeeze = (value) => value.replace(/\s+/g, '');

/** Pages to check: all of them, or `limit` spread evenly over the key (every content type keeps a share). */
export function samplePages(pages, limit) {
  if (!limit || pages.length <= limit) return pages;
  const step = pages.length / limit;
  return Array.from({ length: limit }, (_, i) => pages[Math.floor(i * step)]);
}

/**
 * @param {object} truth answer key ({ site, pages, transport? })
 * @param {string} base address of the running site, e.g. http://127.0.0.1:9600
 * @param {{ target?: 'preview'|'wordpress'|'drupal'|'other', limit?: number, concurrency?: number, timeoutMs?: number,
 *   fetch?: typeof fetch, maxProblems?: number }} options
 */
export async function checkLiveSite(truth, base, { target = 'other', limit = 0, concurrency = 6, timeoutMs = 60000, fetch: fetchImpl = globalThis.fetch, maxProblems = 200 } = {}) {
  if (!/^https?:\/\//.test(base ?? '')) throw new TypeError('base must be an http(s) address');
  if (!Array.isArray(truth?.pages)) throw new TypeError('answer key has no pages');
  const origin = base.replace(/\/+$/, '');
  const clientRendered = truth.site?.rendering === 'client' || ['react', 'angular'].includes(truth.site?.framework);
  const rules = new Map(target === 'preview' ? (truth.transport?.rules ?? []).map((rule) => [rule.path, rule]) : []);
  const pages = samplePages(truth.pages, limit);
  const started = Date.now();
  const counts = { matching: 0, wrongStatus: 0, missingValues: 0, unreachable: 0, plannedConditions: 0 };
  const problems = [];
  let problemCount = 0;
  const note = (problem) => { problemCount++; if (problems.length < maxProblems) problems.push(problem); };
  const queue = [...pages];
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, async () => {
    for (let page; (page = queue.shift());) {
      const path = pathOf(page.url);
      const rule = rules.get(page.url) ?? rules.get(path);
      let status, html = '';
      try {
        const response = await fetchImpl(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
        status = response.status; html = rule ? '' : await response.text();
        if (rule) await response.body?.cancel().catch(() => {});
      } catch (error) {
        counts.unreachable++;
        note({ url: path, kind: 'unreachable', expected: rule?.status ?? page.status ?? 200, actual: null, message: error.cause?.code ?? error.message });
        continue;
      }
      if (rule) {
        // Intermittent failures answer 200 once their failures are used up; either answer is as planned.
        const planned = status === rule.status || (rule.type === 'intermittent-503' && status === 200);
        if (planned) { counts.plannedConditions++; continue; }
        counts.wrongStatus++;
        note({ url: path, kind: 'wrongStatus', expected: rule.status, actual: status, message: `planned server condition ${rule.type}` });
        continue;
      }
      const expected = page.status ?? 200;
      if (status !== expected) {
        counts.wrongStatus++;
        note({ url: path, kind: 'wrongStatus', expected, actual: status });
        continue;
      }
      if (clientRendered) { counts.matching++; continue; }
      const text = visibleText(html);
      const tight = squeeze(text);
      const raw = decode(html);
      const missing = Object.entries(page.fields ?? {})
        .filter(([, value]) => typeof value === 'string' && value && value.length < 300)
        .filter(([, value]) => value.startsWith('/') || /^https?:\/\//.test(value) ? !raw.includes(pathOf(value)) : !text.includes(value.replace(/\s+/g, ' ')) && !tight.includes(squeeze(value)))
        .map(([name, value]) => ({ field: name, expected: value }));
      if (missing.length) {
        counts.missingValues++;
        note({ url: path, kind: 'missingValues', expected, actual: status, fields: missing.slice(0, 10) });
      } else counts.matching++;
    }
  }));
  const checked = pages.length;
  const healthy = counts.matching + counts.plannedConditions;
  return {
    target, base: origin, checkedAt: new Date().toISOString(), durationMs: Date.now() - started,
    totalPages: truth.pages.length, checked, sampled: checked < truth.pages.length,
    ok: healthy === checked, ...counts,
    statusOnly: clientRendered,
    notes: [
      ...(clientRendered ? ['This site is rendered in the browser, so only statuses were checked.'] : []),
      ...(counts.plannedConditions ? [`${counts.plannedConditions} pages have planned server conditions on the preview and were checked for their planned status only.`] : []),
      ...(checked < truth.pages.length ? [`Checked ${checked} of ${truth.pages.length} pages, spread evenly over the answer key.`] : []),
    ],
    problems, problemCount, truncated: problemCount > problems.length,
  };
}
