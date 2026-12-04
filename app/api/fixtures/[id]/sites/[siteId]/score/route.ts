import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { ownedSite } from '@/fixture-lab/store.mjs';
import { deleteRun, listRuns, readRun, runOutputPath, scoreSite, targetStatus, validRunId, validTarget } from '@/fixture-lab/scoring.mjs';
import { apiError, bodyJson, FixtureHttpError, json, localOnly, validJobId, validSiteId } from '@/fixture-lab/http.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_RESULT_BYTES = 50 * 1024 * 1024;

// Scores a tool's output for one generated site (2026-11-02), by target and with a saved history (2026-12-04).
//   POST ?target=preview|wordpress|drupal&save=0  body: the output itself ({ version: 1, pages: [...] }), or
//        { actual, options?, target?, origin?, fileName?, applySuggestions?, save? }
//        → { report, compatibility, run, options, target }. The answer key never leaves the server; only the report.
//        preview (default) and drupal score against the site's answer key, wordpress against the WordPress answer key
//        written by the last push. origin is the address that was crawled, if not the target's own.
//   GET                       → { runs (newest first, without reports), targets }
//   GET ?run=<id>             → one saved run with its report and compatibility check
//   GET ?run=<id>&kind=output → the output file that was scored
//   DELETE ?run=<id>          → removes a saved run
export async function POST(request: Request, { params }: { params: Promise<{ id: string; siteId: string }> }) {
  try {
    localOnly(request, true); const { id, siteId } = await params; validJobId(id); validSiteId(siteId);
    const owned = await ownedSite(id, siteId);
    const query = new URL(request.url).searchParams;
    const body = await bodyJson(request, MAX_RESULT_BYTES) as Record<string, unknown>;
    const wrapped = body && typeof body === 'object' && 'actual' in body;
    const actual = wrapped ? body.actual : body;
    const settings = wrapped ? body : {};
    const target = validTarget((settings.target as string | undefined) ?? query.get('target') ?? undefined);
    const saveValue = settings.save ?? (query.has('save') ? !['0', 'false', 'no'].includes(query.get('save')!) : true);
    if (typeof saveValue !== 'boolean') throw new FixtureHttpError(400, 'save must be true or false');
    const origin = (settings.origin as string | undefined) ?? query.get('origin') ?? undefined;
    if (origin !== undefined && typeof origin !== 'string') throw new FixtureHttpError(400, 'origin must be a string');
    const result = await scoreSite({
      owned, jobId: id, siteId, target, actual, options: settings.options, origin,
      fileName: typeof settings.fileName === 'string' ? settings.fileName : query.get('fileName') ?? undefined,
      applySuggested: settings.applySuggestions === true || query.get('applySuggestions') === '1', save: saveValue,
    });
    return json(result);
  } catch (error) { return apiError(error); }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string; siteId: string }> }) {
  try {
    localOnly(request); const { id, siteId } = await params; validJobId(id); validSiteId(siteId);
    const owned = await ownedSite(id, siteId);
    const query = new URL(request.url).searchParams;
    const run = query.get('run');
    if (run === null) return json({ runs: await listRuns(id, siteId), targets: await targetStatus(owned, id, siteId) });
    validRunId(run);
    if (query.get('kind') === 'output') {
      const file = runOutputPath(id, siteId, run);
      if (!(await stat(file).catch(() => null))?.isFile()) throw new FixtureHttpError(404, 'Score run not found');
      return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${siteId}-${run}-output.json"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    return json({ run: await readRun(id, siteId, run) });
  } catch (error) { return apiError(error); }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; siteId: string }> }) {
  try {
    localOnly(request, true); const { id, siteId } = await params; validJobId(id); validSiteId(siteId);
    await ownedSite(id, siteId);
    const run = new URL(request.url).searchParams.get('run');
    await deleteRun(id, siteId, validRunId(run));
    return json({ deleted: run });
  } catch (error) { return apiError(error); }
}
