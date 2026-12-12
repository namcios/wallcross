import { MOCK_EXTERNAL_PAGE_CONTENT, sha256Hex } from '@wallcross/core';
import { guardedPost, parseSessionRequest } from '../../../lib/request-guard';
import { updateWebCapture, type PublicSessionSnapshot } from '../../../lib/server-store';
import { callRemoteState, isRemoteStateConfigured } from '../../../lib/state-client';

export const dynamic = 'force-dynamic';

async function persistCapture(
  sessionId: string,
  capture: NonNullable<PublicSessionSnapshot['lastWebCapture']>,
): Promise<PublicSessionSnapshot> {
  if (isRemoteStateConfigured()) {
    const res = await callRemoteState<{ snapshot: PublicSessionSnapshot }>({
      action: 'update_web_capture',
      sessionId,
      capture,
    });
    return res.snapshot;
  }
  return updateWebCapture(sessionId, capture);
}

async function scrapeFixture(url: string, apiKey: string): Promise<string | null> {
  try {
    const res = await fetch('https://api.firecrawl.dev/v2/scrape', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: false, maxAge: 0 }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { success?: boolean; data?: { markdown?: unknown } };
    const markdown = json.data?.markdown;
    if (json.success === false || typeof markdown !== 'string') return null;
    return markdown.trim() || null;
  } catch {
    // Only scrape failures may fall back to the recorded page. State failures must propagate.
    return null;
  }
}

export const POST = guardedPost('firecrawl', parseSessionRequest, async ({ sessionId }, req) => {
  const { origin } = new URL(req.url);
  const hosts = [
    'wallcross.vercel.app',
    process.env.VERCEL_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ];
  const trusted = hosts.some((host) => host && origin === `https://${host}`);
  const url = trusted ? `${origin}/mock-filing` : '/mock-filing';
  const key = process.env.FIRECRAWL_API_KEY;
  const markdown = trusted && key ? await scrapeFixture(url, key) : null;
  const content = markdown ?? MOCK_EXTERNAL_PAGE_CONTENT;
  const capture = {
    mode: markdown ? ('live_firecrawl' as const) : ('saved_capture' as const),
    url,
    capturedAtMs: Date.now(),
    contentDigest: sha256Hex(content),
    excerpt: content.slice(0, 2400),
  };
  const snapshot = await persistCapture(sessionId, capture);
  return {
    capture,
    snapshot,
    note: markdown ? undefined : 'Using the saved capture of /mock-filing.',
  };
});
