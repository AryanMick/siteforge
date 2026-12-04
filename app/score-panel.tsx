'use client';

// Scoring a tool's output for one website (2026-12-04): pick what was crawled (Preview, WordPress or Drupal), verify
// that site first, upload the output, and read the failures, the scores by noise and content type, and the saved
// history with comparisons. Every score is saved on this computer (<job>/scores/<site>/), so it survives a refresh.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleAlert, CircleCheck, Download, FileSearch, Gauge, History, LoaderCircle, RefreshCw, ShieldCheck, Trash2, Wand2 } from 'lucide-react';
import { comparable, compareMetrics, METRICS } from '../src/answers/score-summary.mjs';
import styles from './fixture-lab.module.css';

type Target = 'preview' | 'wordpress' | 'drupal';
const TARGETS: [Target, string][] = [['preview', 'Preview'], ['wordpress', 'WordPress'], ['drupal', 'Drupal']];
type F = { f1: number | null; precision?: number | null; recall?: number | null } | null;
type Scope = { pages: number; coverage: { expected: number; observed: number; recall: number | null }; clustering: { allExpected: { pairs: { f1: number | null } } }; contentType: { accuracy: number | null }; fields: { values: F } };
type Diagnostic = { kind: string; url?: string; field?: string; expected?: string; actual?: string; pageId?: string; type?: string; targetUrl?: string; expectedCluster?: string; predictedCluster?: string; expectedPages?: number; missingPages?: number; observedPages?: number; predictedComposition?: { labels: { label: string; pages: number }[]; totalLabels: number }; expectedComposition?: { labels: { label: string; pages: number }[]; totalLabels: number } };
export type ScoreReport = {
  coverage: { recall: number | null; observed: number; expected: number; unexpected: number; unexpectedUrls?: string[] };
  clustering: { allExpected: { pairs: { f1: number | null }; adjustedRandIndex?: number | null } };
  contentType: { accuracy?: number | null } | null; fields: { values: F; pagePresence?: F }; relationships: { score?: F }; repeatedItems?: { items: F; values: F };
  warnings?: string[]; urlOrigins?: { baseOrigin: string; aliases: string[]; foreign: { origin: string; pages: number }[] };
  diagnostics?: { total: number; recorded: number; truncated: boolean; counts: Record<string, number>; items: Diagnostic[] };
  breakdowns?: { byContentType: Record<string, Scope>; byNoiseStatus: { clean: Scope; noisy: Scope }; byNoiseType: Record<string, Scope>; byNoiseTypeAndSeverity?: Record<string, Record<string, Scope>> };
};
type Metrics = Record<string, number | null>;
type Run = { id: string | null; createdAt: string; target: Target; targetLabel: string; tool: { name: string | null; version: string | null; raw: string | null }; upload: { fileName: string | null; bytes: number; sha256: string; pages: number };
  fixture: { seed: number | null; answerKey: { file: string; sha256: string; pages: number; theme?: string | null; builder?: string | null } }; address: string | null; appliedSuggestions: boolean;
  verification: { ok: boolean; checked: number; problemCount: number; checkedAt: string } | null; metrics: Metrics; warnings: string[] };
type Compatibility = { ok: boolean; warnings: string[]; suggestions: Record<string, unknown>; evidence: Record<string, unknown>; stats: Record<string, number> | null };
type Result = { report: ScoreReport; compatibility: Compatibility; run: Run; options: Record<string, unknown> };
type Targets = Record<Target, { ready: boolean; note: string | null; address?: string | null }>;
type Verification = { ok: boolean; checked: number; totalPages: number; matching: number; wrongStatus: number; missingValues: number; unreachable: number; plannedConditions: number; checkedAt: string; base: string; notes: string[]; problemCount: number; truncated: boolean;
  problems: { url: string; kind: string; expected: number; actual: number | null; message?: string; fields?: { field: string; expected: string }[] }[] };

const percent = (value: number | null | undefined) => value === null || value === undefined ? 'n/a' : `${(value * 100).toFixed(1)}%`;
const shown = (value: number | null, kind: string) => value === null ? 'n/a' : kind === 'count' ? String(value) : kind === 'index' ? value.toFixed(3) : percent(value);
const deltaText = (delta: number | null, kind: string) => delta === null ? '' : kind === 'count' ? `${delta > 0 ? '+' : ''}${delta}` : kind === 'index' ? `${delta > 0 ? '+' : ''}${delta.toFixed(3)}` : `${delta > 0 ? '+' : ''}${(delta * 100).toFixed(1)} pts`;
const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const toolName = (run: Run) => run.tool.name ? `${run.tool.name}${run.tool.version ? ` ${run.tool.version}` : ''}` : 'Unnamed tool';
const DIAGNOSTIC_LABEL: Record<string, string> = { missingUrl: 'Missed pages', wrongFieldValue: 'Wrong values', missingField: 'Missing fields', extraField: 'Extra fields', clusterSplit: 'Cluster splits', clusterMerge: 'Cluster merges', missingRelationship: 'Missing relationships', extraRelationship: 'Extra relationships' };

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof body?.error === 'string' ? body.error : 'The request could not be completed. Please try again.');
  return body as T;
}

export function ScorePanel({ base, siteName }: { base: string; siteName: string }) {
  const [target, setTarget] = useState<Target>('preview');
  const [origin, setOrigin] = useState('');
  const [targets, setTargets] = useState<Targets | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [busy, setBusy] = useState<{ file?: string } | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [last, setLast] = useState<{ actual: unknown; fileName: string } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [verifyError, setVerifyError] = useState('');
  const [view, setView] = useState<'failures' | 'noise' | 'types' | 'history'>('failures');
  const [baseline, setBaseline] = useState<Run | null>(null);

  const loadHistory = useCallback(async (openLatest = false) => {
    try {
      const body = await request<{ runs: Run[]; targets: Targets }>(`${base}/score`);
      setRuns(body.runs); setTargets(body.targets); setHistoryError('');
      if (openLatest && body.runs[0]?.id) {
        setTarget(body.runs[0].target);
        const { run } = await request<{ run: Run & { report: ScoreReport; compatibility: Compatibility; options: Record<string, unknown> } }>(`${base}/score?run=${body.runs[0].id}`);
        setResult(previous => previous ?? { report: run.report, compatibility: run.compatibility, run, options: run.options });
      }
    } catch (failure) { setHistoryError((failure as Error).message); }
  }, [base]);
  useEffect(() => { void loadHistory(true); }, [loadHistory]);
  useEffect(() => {
    let live = true;
    request<{ result: Verification | null }>(`${base}/verify?target=${target}`).then(body => { if (live) setVerification(body.result); }).catch(() => { if (live) setVerification(null); });
    return () => { live = false; };
  }, [base, target]);

  async function send(actual: unknown, fileName: string, applySuggestions = false) {
    setBusy({ file: fileName }); setError('');
    try {
      const body = await request<Result>(`${base}/score`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actual, target, fileName, applySuggestions, ...(origin.trim() ? { origin: origin.trim() } : {}) }) });
      setResult(body); setLast({ actual, fileName }); setBaseline(null); setView('failures');
      void loadHistory();
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(null); }
  }
  async function upload(file: File | undefined) {
    if (!file) return;
    let actual: unknown;
    try { actual = JSON.parse(await file.text()); } catch { setResult(null); setError(`${file.name} is not JSON.`); return; }
    await send(actual, file.name);
  }
  async function verify() {
    setVerifying(true); setVerifyError('');
    try { setVerification((await request<{ result: Verification }>(`${base}/verify`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target, ...(origin.trim() ? { origin: origin.trim() } : {}) }) })).result); void loadHistory(); }
    catch (failure) { setVerifyError((failure as Error).message); }
    finally { setVerifying(false); }
  }
  async function openRun(id: string) {
    try {
      const { run } = await request<{ run: Run & { report: ScoreReport; compatibility: Compatibility; options: Record<string, unknown> } }>(`${base}/score?run=${id}`);
      setResult({ report: run.report, compatibility: run.compatibility, run, options: run.options }); setTarget(run.target); setLast(null); setBaseline(null); setView('failures');
    } catch (failure) { setError((failure as Error).message); }
  }
  async function removeRun(id: string) {
    try { await request(`${base}/score?run=${id}`, { method: 'DELETE' }); if (result?.run.id === id) setResult(null); if (baseline?.id === id) setBaseline(null); void loadHistory(); }
    catch (failure) { setHistoryError((failure as Error).message); }
  }

  // The run before the shown one with the same target and answer key, for the automatic comparison.
  const previous = useMemo(() => {
    if (!result) return null;
    const created = Date.parse(result.run.createdAt);
    return runs.find(run => run.id !== result.run.id && Date.parse(run.createdAt) < created && comparable(run, result.run)) ?? null;
  }, [runs, result]);
  const against = baseline ?? previous;
  const ready = targets?.[target]?.ready ?? target === 'preview';
  const suggestions = result ? Object.keys(result.compatibility.suggestions).filter(key => key !== 'originAliases' || !(result.options.originAliases as string[] | undefined)?.length) : [];
  const warnings = result ? [...new Set([...(result.report.warnings ?? []), ...result.compatibility.warnings.filter(warning => !(result.report.warnings?.length && warning.startsWith('Most page URLs are on')))])] : [];

  return <div className={styles.scorePanel} role="region" aria-label={`Score ${siteName}`}>
    <div className={styles.scoreToolbar}>
      <div className={styles.scoreTargets} role="radiogroup" aria-label={`What was crawled for ${siteName}`}>
        <span>Score against</span>
        {TARGETS.map(([value, text]) => { const info = targets?.[value]; const disabled = value !== 'preview' && info !== undefined && !info.ready;
          return <button key={value} type="button" role="radio" aria-checked={target === value} disabled={disabled} title={info?.note ?? (value === 'wordpress' ? 'The WordPress answer key, with WordPress\'s real addresses' : value === 'drupal' ? 'The site\'s answer key on the local Drupal\'s address' : 'The site\'s answer key on the preview\'s address')} onClick={() => setTarget(value)}>{text}</button>; })}
      </div>
      <button className={styles.smallButton} type="button" disabled={verifying || !ready} onClick={() => void verify()} title="Open every page of the running site and check it against the answer key, so problems in the site itself are not blamed on the tool">{verifying ? <LoaderCircle className={styles.spin} size={15} /> : <ShieldCheck size={15} />}Verify site</button>
      <label className={`${styles.smallButton} ${!ready ? styles.disabledLabel : ''}`} title="Upload the tool's output (JSON in the format in examples/smartcite-output.schema.json)"><Gauge size={15} />Upload output<input className={styles.visuallyHidden} type="file" accept="application/json,.json" disabled={!ready} aria-label={`Score a tool's output for ${siteName}`} onChange={event => { void upload(event.target.files?.[0]); event.target.value = ''; }} /></label>
      <details className={styles.scoreOrigin}><summary>Crawled address</summary><label className={styles.field}>Address the tool crawled, if not the {TARGETS.find(([value]) => value === target)![1]} address SiteForge knows<input type="url" placeholder={targets?.[target]?.address ?? 'http://127.0.0.1:4310'} value={origin} onChange={event => setOrigin(event.target.value)} /></label></details>
    </div>
    {!ready && targets?.[target]?.note && <p className={styles.scoreNote}>{targets[target].note}</p>}
    <VerificationLine state={verification} error={verifyError} busy={verifying} />
    {busy && <div className={styles.scoreBox} role="status"><LoaderCircle className={styles.spin} size={15} />Scoring {busy.file}...</div>}
    {error && !busy && <div className={`${styles.scoreBox} ${styles.scoreError}`} role="alert"><CircleAlert size={15} />{error}</div>}
    {result && !busy && <>
      <ScoreSummary result={result} siteName={siteName} />
      {warnings.length > 0 && <ul className={styles.warnList} aria-label="Things to check about this output">{warnings.map(warning => <li key={warning}><CircleAlert size={14} />{warning}</li>)}</ul>}
      {suggestions.length > 0 && <div className={styles.suggestBox}>
        <p><strong>The output uses its own names.</strong> Suggested mappings: {suggestions.map(key => ({ contentTypeMap: 'content types', fieldNameMap: 'field names', dateFields: 'dates written another way', originAliases: 'crawled address' } as Record<string, string>)[key] ?? key).join(', ')}.</p>
        <details><summary>See the suggestions and why</summary><pre>{JSON.stringify({ suggestions: result.compatibility.suggestions, evidence: result.compatibility.evidence }, null, 2)}</pre></details>
        {last ? <button className={styles.smallButton} type="button" onClick={() => void send(last.actual, last.fileName, true)}><Wand2 size={15} />Score again with these mappings</button> : <span>Upload the output again to score it with these mappings.</span>}
      </div>}
      {against && <Comparison before={against} after={result.run} picked={Boolean(baseline)} onClear={() => setBaseline(null)} />}
      <div className={styles.scoreTabs} role="tablist" aria-label="Score details">
        {([['failures', 'Failures'], ['noise', 'By noise type'], ['types', 'By content type'], ['history', `History (${runs.length})`]] as const).map(([value, text]) => <button key={value} type="button" role="tab" aria-selected={view === value} onClick={() => setView(value)}>{text}</button>)}
      </div>
      {view === 'failures' && <Failures key={result.run.id ?? result.run.createdAt} report={result.report} />}
      {view === 'noise' && <Breakdown report={result.report} kind="noise" />}
      {view === 'types' && <Breakdown report={result.report} kind="types" />}
    </>}
    {(view === 'history' || !result) && <HistoryTable runs={runs} error={historyError} current={result?.run.id ?? null} base={base} onOpen={id => void openRun(id)} onCompare={run => { setBaseline(run); }} onDelete={id => void removeRun(id)} onRefresh={() => void loadHistory()} compareTo={result?.run ?? null} />}
  </div>;
}

function VerificationLine({ state, error, busy }: { state: Verification | null; error: string; busy: boolean }) {
  if (busy) return <p className={styles.scoreNote} role="status"><LoaderCircle className={styles.spin} size={14} />Opening every page of the site and checking it against the answer key...</p>;
  if (error) return <p className={`${styles.scoreNote} ${styles.worse}`} role="alert"><CircleAlert size={14} />{error}</p>;
  if (!state) return <p className={styles.scoreNote}>Not verified yet. Verify the site before scoring, so a broken page is not counted as the tool's mistake.</p>;
  const bad = state.checked - state.matching - state.plannedConditions;
  return <details className={styles.verifyLine} aria-label="Site verification">
    <summary className={state.ok ? styles.better : styles.worse}>{state.ok ? <CircleCheck size={14} /> : <CircleAlert size={14} />}{state.ok ? `Site verified ${when(state.checkedAt)}: all ${state.checked} pages checked match the answer key` : `Site has problems (${when(state.checkedAt)}): ${bad} of ${state.checked} pages differ from the answer key. Fix the site before trusting a score.`}</summary>
    <p>{state.base}{state.notes.length ? ` · ${state.notes.join(' ')}` : ''}</p>
    {state.problems.length > 0 && <div className={styles.tableWrap}><table className={styles.scoreTable}><thead><tr><th>Page</th><th>Problem</th></tr></thead><tbody>{state.problems.slice(0, 50).map(problem => <tr key={problem.url}><td><code>{problem.url}</code></td><td>{problem.kind === 'missingValues' ? `Missing: ${problem.fields!.map(item => `${item.field} (“${item.expected.slice(0, 60)}”)`).join(', ')}` : problem.kind === 'unreachable' ? `No answer (${problem.message})` : `Answered ${problem.actual}, expected ${problem.expected}${problem.message ? ` (${problem.message})` : ''}`}</td></tr>)}</tbody></table></div>}
    {state.truncated && <p>Showing the first {state.problems.length} of {state.problemCount} problems.</p>}
  </details>;
}

function ScoreSummary({ result, siteName }: { result: Result; siteName: string }) {
  const { report, run } = result;
  const items: [string, string][] = [
    ['Pages found', `${report.coverage.observed} of ${report.coverage.expected} (${percent(report.coverage.recall)})`],
    ['Extra URLs', String(report.coverage.unexpected)],
    ['Cluster F1', percent(report.clustering.allExpected.pairs.f1)],
    ['Content type', percent(report.contentType?.accuracy)],
    ['Field F1', percent(report.fields.values?.f1)],
    ['Relationship F1', percent(report.relationships.score?.f1)],
    ['Listing records F1', percent(report.repeatedItems?.items?.f1)],
  ];
  const download = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(report, null, 2))}`;
  return <div className={styles.scoreBox} aria-label={`Score for ${siteName}`}>
    <strong>Score for {run.upload.fileName ?? 'uploaded output'}</strong>
    <span className={styles.runMeta}>{run.targetLabel} · {toolName(run)} · answer key {run.fixture.answerKey.file} ({run.fixture.answerKey.pages} pages, {run.fixture.answerKey.sha256.slice(0, 10)}){run.fixture.seed !== null ? ` · seed ${run.fixture.seed}` : ''}{run.id ? ` · saved ${when(run.createdAt)}` : ' · not saved'}{run.appliedSuggestions ? ' · with suggested mappings' : ''}{run.verification ? ` · site ${run.verification.ok ? 'verified' : `had ${run.verification.problemCount} problems`} ${when(run.verification.checkedAt)}` : ' · site not verified'}</span>
    <dl>{items.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    <a href={download} download={`${siteName.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-score.json`}>Download the full report</a>
  </div>;
}

function Comparison({ before, after, picked, onClear }: { before: Run; after: Run; picked: boolean; onClear: () => void }) {
  const changes = compareMetrics(before.metrics, after.metrics).filter(change => change.before !== null || change.after !== null);
  const fair = comparable(before, after);
  const worse = changes.filter(change => change.change === 'worse');
  return <section className={styles.comparison} aria-label="Comparison with an earlier run">
    <div className={styles.comparisonHead}><strong>{worse.length ? `${worse.length} metric${worse.length > 1 ? 's' : ''} got worse` : 'No regressions'} since {picked ? 'the chosen run' : 'the previous run'}</strong><span>{toolName(before)}, {when(before.createdAt)} → {toolName(after)}{after.id ? `, ${when(after.createdAt)}` : ''}</span>{picked && <button type="button" className={styles.linkButton} onClick={onClear}>Compare with the previous run</button>}</div>
    {!fair && <p className={styles.worse}><CircleAlert size={14} />These runs used {before.target !== after.target ? 'different targets' : 'different answer keys'}, so the numbers are not directly comparable.</p>}
    {before.upload.sha256 === after.upload.sha256 && <p className={styles.scoreNote}>Same output file both times; any change comes from the site, the answer key or the mappings.</p>}
    <div className={styles.tableWrap}><table className={styles.scoreTable}><thead><tr><th>Metric</th><th>Before</th><th>Now</th><th>Change</th></tr></thead>
      <tbody>{changes.map(change => <tr key={change.key} className={change.change === 'worse' ? styles.worseRow : change.change === 'better' ? styles.betterRow : undefined}><td>{change.label}</td><td>{shown(change.before, change.kind)}</td><td>{shown(change.after, change.kind)}</td><td className={change.change === 'worse' ? styles.worse : change.change === 'better' ? styles.better : undefined}>{change.change === 'same' ? '—' : change.change === 'unavailable' ? 'n/a' : deltaText(change.delta, change.kind)}</td></tr>)}</tbody></table></div>
  </section>;
}

function Failures({ report }: { report: ScoreReport }) {
  const diagnostics = report.diagnostics;
  const kinds = Object.keys(diagnostics?.counts ?? {}).sort((a, b) => Object.keys(DIAGNOSTIC_LABEL).indexOf(a) - Object.keys(DIAGNOSTIC_LABEL).indexOf(b));
  const [kind, setKind] = useState(kinds[0] ?? '');
  const unexpected = report.coverage.unexpectedUrls ?? [];
  if (!diagnostics || (!diagnostics.total && !unexpected.length)) return <p className={styles.scoreNote}><CircleCheck size={14} />No failures: every page, value and cluster in the answer key matched.</p>;
  const items = diagnostics.items.filter(item => item.kind === kind);
  const all = kind === 'unexpectedUrl';
  return <section className={styles.failures} aria-label="Failures">
    <div className={styles.failureKinds} role="group" aria-label="Kind of failure">
      {kinds.map(value => <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)}>{DIAGNOSTIC_LABEL[value] ?? value} <span>{diagnostics.counts[value]}</span></button>)}
      {unexpected.length > 0 && <button type="button" aria-pressed={all} onClick={() => setKind('unexpectedUrl')}>Extra URLs <span>{unexpected.length}</span></button>}
    </div>
    {all ? <ul className={styles.urlList}>{unexpected.slice(0, 200).map(url => <li key={url}><code>{url}</code></li>)}{unexpected.length > 200 && <li>…and {unexpected.length - 200} more (in the full report)</li>}</ul>
      : <div className={styles.tableWrap}><table className={styles.scoreTable}>{failureTable(kind, items)}</table></div>}
    {!all && items.length < (diagnostics.counts[kind] ?? 0) && <p className={styles.scoreNote}>Showing {items.length} of {diagnostics.counts[kind]}. The report keeps up to {diagnostics.recorded} examples across all kinds; the counts are complete.</p>}
  </section>;
}

function failureTable(kind: string, items: Diagnostic[]) {
  const composition = (value?: { labels: { label: string; pages: number }[]; totalLabels: number }) => value ? value.labels.map(item => `${item.label} (${item.pages})`).join(', ') + (value.totalLabels > value.labels.length ? `, +${value.totalLabels - value.labels.length} more` : '') : '';
  if (kind === 'missingUrl') return <><thead><tr><th>Missed page</th><th>Page ID</th></tr></thead><tbody>{items.map(item => <tr key={item.url}><td><code>{item.url}</code></td><td>{item.pageId}</td></tr>)}</tbody></>;
  if (kind === 'wrongFieldValue') return <><thead><tr><th>Page</th><th>Field</th><th>Expected</th><th>Extracted</th></tr></thead><tbody>{items.map((item, i) => <tr key={i}><td><code>{item.url}</code></td><td>{item.field}</td><td>{item.expected}</td><td className={styles.worse}>{item.actual}</td></tr>)}</tbody></>;
  if (kind === 'missingField') return <><thead><tr><th>Page</th><th>Field</th><th>Expected</th></tr></thead><tbody>{items.map((item, i) => <tr key={i}><td><code>{item.url}</code></td><td>{item.field}</td><td>{item.expected}</td></tr>)}</tbody></>;
  if (kind === 'extraField') return <><thead><tr><th>Page</th><th>Field not in the answer key</th><th>Extracted</th></tr></thead><tbody>{items.map((item, i) => <tr key={i}><td><code>{item.url}</code></td><td>{item.field}</td><td>{item.actual}</td></tr>)}</tbody></>;
  if (kind === 'clusterSplit') return <><thead><tr><th>Answer-key cluster</th><th>Pages</th><th>Split across the tool's clusters</th></tr></thead><tbody>{items.map((item, i) => <tr key={i}><td>{item.expectedCluster}</td><td>{item.expectedPages}{item.missingPages ? ` (${item.missingPages} missed)` : ''}</td><td>{composition(item.predictedComposition)}</td></tr>)}</tbody></>;
  if (kind === 'clusterMerge') return <><thead><tr><th>Tool's cluster</th><th>Pages</th><th>Merges answer-key clusters</th></tr></thead><tbody>{items.map((item, i) => <tr key={i}><td>{item.predictedCluster}</td><td>{item.observedPages}</td><td>{composition(item.expectedComposition)}</td></tr>)}</tbody></>;
  return <><thead><tr><th>Page</th><th>Type</th><th>Target</th></tr></thead><tbody>{items.map((item, i) => <tr key={i}><td><code>{item.url}</code></td><td>{item.type}</td><td><code>{item.targetUrl}</code></td></tr>)}</tbody></>;
}

function Breakdown({ report, kind }: { report: ScoreReport; kind: 'noise' | 'types' }) {
  const [severity, setSeverity] = useState(false);
  const breakdowns = report.breakdowns;
  if (!breakdowns) return <p className={styles.scoreNote}>This report has no breakdowns.</p>;
  const groups: [string, Scope][] = kind === 'types' ? Object.entries(breakdowns.byContentType)
    : severity ? Object.entries(breakdowns.byNoiseTypeAndSeverity ?? {}).flatMap(([type, levels]) => Object.entries(levels).map(([level, scope]) => [`${type} · severity ${level}`, scope] as [string, Scope]))
    : Object.entries(breakdowns.byNoiseType);
  // Worst first: the lowest field F1, then the lowest page coverage.
  const sorted = [...groups].sort(([, a], [, b]) => (a.fields.values?.f1 ?? 2) - (b.fields.values?.f1 ?? 2) || (a.coverage.recall ?? 2) - (b.coverage.recall ?? 2));
  const row = (name: string, scope: Scope, emphasis = false) => <tr key={name} className={emphasis ? styles.totalRow : undefined}><td>{name}</td><td>{scope.coverage.expected}</td><td>{percent(scope.coverage.recall)}</td><td>{percent(scope.clustering.allExpected.pairs.f1)}</td><td>{percent(scope.contentType.accuracy)}</td><td>{percent(scope.fields.values?.f1)}</td></tr>;
  return <section aria-label={kind === 'noise' ? 'Scores by noise type' : 'Scores by content type'}>
    {kind === 'noise' && <label className={styles.checkboxInline}><input type="checkbox" checked={severity} onChange={event => setSeverity(event.target.checked)} />Split by severity</label>}
    {kind === 'noise' && !groups.length && <p className={styles.scoreNote}>No noise was added to this site.</p>}
    <div className={styles.tableWrap}><table className={styles.scoreTable}><thead><tr><th>{kind === 'noise' ? 'Noise type' : 'Content type'}</th><th>Pages</th><th>Found</th><th>Cluster F1</th><th>Content type</th><th>Field F1</th></tr></thead>
      <tbody>{kind === 'noise' && <>{row('Pages without noise', breakdowns.byNoiseStatus.clean, true)}{row('Pages with any noise', breakdowns.byNoiseStatus.noisy, true)}</>}{sorted.map(([name, scope]) => row(name, scope))}</tbody></table></div>
    <p className={styles.scoreNote}>Worst first. A page with several kinds of noise counts in each of them.</p>
  </section>;
}

function HistoryTable({ runs, error, current, base, onOpen, onCompare, onDelete, onRefresh, compareTo }: { runs: Run[]; error: string; current: string | null; base: string; onOpen: (id: string) => void; onCompare: (run: Run) => void; onDelete: (id: string) => void; onRefresh: () => void; compareTo: Run | null }) {
  return <section className={styles.history} aria-label="Score history">
    <div className={styles.comparisonHead}><strong><History size={15} />Saved scores</strong><span>Kept on this computer with the uploaded file, newest first (up to 100 per website).</span><button type="button" className={styles.iconButton} aria-label="Refresh score history" title="Refresh" onClick={onRefresh}><RefreshCw size={15} /></button></div>
    {error && <p className={styles.worse} role="alert">{error}</p>}
    {!runs.length ? <p className={styles.scoreNote}>No saved scores yet.</p> : <div className={styles.tableWrap}><table className={styles.scoreTable}>
      <thead><tr><th>When</th><th>Target</th><th>Tool</th><th>File</th><th>Answer key</th><th>Site</th>{METRICS.filter(([key]) => ['pagesFound', 'clusterF1', 'fieldValueF1'].includes(key)).map(([key, label]) => <th key={key}>{label}</th>)}<th><span className={styles.visuallyHidden}>Actions</span></th></tr></thead>
      <tbody>{runs.map(run => <tr key={run.id} className={run.id === current ? styles.currentRow : undefined}>
        <td>{when(run.createdAt)}</td><td>{run.targetLabel}</td><td>{toolName(run)}</td><td>{run.upload.fileName ?? '—'}</td><td title={run.fixture.answerKey.sha256}>{run.fixture.answerKey.sha256.slice(0, 8)}</td>
        <td>{run.verification ? run.verification.ok ? 'verified' : `${run.verification.problemCount} problems` : '—'}</td>
        <td>{percent(run.metrics.pagesFound)}</td><td>{percent(run.metrics.clusterF1)}</td><td>{percent(run.metrics.fieldValueF1)}</td>
        <td className={styles.historyActions}>
          {run.id !== current && <button type="button" className={styles.iconButton} aria-label={`Open the score from ${when(run.createdAt)}`} title="Open" onClick={() => onOpen(run.id!)}><FileSearch size={15} /></button>}
          {compareTo && run.id !== current && <button type="button" className={styles.linkButton} onClick={() => onCompare(run)} title={comparable(run, compareTo) ? 'Compare the shown score with this one' : 'Different target or answer key: shown with a warning'}>Compare</button>}
          <a className={styles.iconButton} href={`${base}/score?run=${run.id}&kind=output`} aria-label={`Download the output scored ${when(run.createdAt)}`} title="Download the uploaded output"><Download size={15} /></a>
          <button type="button" className={styles.iconButton} aria-label={`Delete the score from ${when(run.createdAt)}`} title="Delete" onClick={() => onDelete(run.id!)}><Trash2 size={15} /></button>
        </td></tr>)}</tbody></table></div>}
  </section>;
}
