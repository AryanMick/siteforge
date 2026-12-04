import { z } from 'zod';
import { ownedSite } from '@/fixture-lab/store.mjs';
import { lastVerification, validTarget, verifySite } from '@/fixture-lab/scoring.mjs';
import { apiError, bodyJson, json, localOnly, validJobId, validSiteId } from '@/fixture-lab/http.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Verify site (2026-12-04): opens the pages of the running site for a target and checks them against the answer key,
// so a broken site can be told apart from a crawler's mistake before scoring.
//   POST { target?: 'preview'|'wordpress'|'drupal', origin?: string, limit?: number } → the check result
//        (a preview is started if none runs; limit spreads the check over that many pages, 0 checks all)
//   GET ?target=…  → the last result for that target, or { result: null }
export async function POST(request: Request, { params }: { params: Promise<{ id: string; siteId: string }> }) {
  try {
    localOnly(request, true); const { id, siteId } = await params; validJobId(id); validSiteId(siteId);
    const body = z.object({ target: z.enum(['preview', 'wordpress', 'drupal']).default('preview'), origin: z.string().max(300).optional(), limit: z.number().int().min(0).max(100000).default(2000) }).strict().parse(await bodyJson(request));
    const owned = await ownedSite(id, siteId);
    return json({ result: await verifySite({ owned, jobId: id, siteId, target: body.target, origin: body.origin, limit: body.limit }) });
  } catch (error) { return apiError(error); }
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string; siteId: string }> }) {
  try {
    localOnly(request); const { id, siteId } = await params; validJobId(id); validSiteId(siteId);
    await ownedSite(id, siteId);
    return json({ result: await lastVerification(id, siteId, validTarget(new URL(request.url).searchParams.get('target') ?? undefined)) });
  } catch (error) { return apiError(error); }
}
