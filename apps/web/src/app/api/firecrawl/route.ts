import { NextResponse } from 'next/server';
import { createDemoFixtureBundle, sha256Hex } from '@wallcross/core';
import { updateWebCapture, type PublicSessionSnapshot } from '@/lib/server-store';
import { callRemoteState, isRemoteStateConfigured } from '@/lib/state-client';

export const dynamic = 'force-dynamic';

async function persistCapture(
  sessionId: string,
  capture: {
    mode: 'live_firecrawl' | 'saved_capture';
    url: string;
    capturedAtMs: number;
    contentDigest: string;
    excerpt: string;
  },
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

/**
 * Strictly allowlisted live Firecrawl scrape targeting ONLY our own `/mock-filing` page
 * (Hack Brasil Track 06 & Rule 6.9 compliant). Gracefully falls back to the labeled saved
 * capture if FIRECRAWL_API_KEY is unset or unreachable.
 */
export async function POST(req: Request) {
  const nowMs = Date.now();
  const body = (await req.json()) as { sessionId: string };
  if (!body.sessionId) {
    return NextResponse.json({ error: 'sessionId required' }, { status: 400 });
  }

  const origin = new URL(req.url).origin;
  const targetUrl = `${origin}/mock-filing`;
  const apiKey = process.env.FIRECRAWL_API_KEY;

  if (apiKey && !origin.includes('localhost') && !origin.includes('127.0.0.1')) {
    try {
      const fcRes = await fetch('https://api.firecrawl.dev/v1/scrape', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          url: targetUrl,
          formats: ['markdown'],
          onlyMainContent: false,
        }),
        signal: AbortSignal.timeout(12_000),
      });

      if (fcRes.ok) {
        const json = (await fcRes.json()) as {
          success?: boolean;
          data?: { markdown?: string };
        };
        const markdown = json.data?.markdown?.trim();
        if (markdown) {
          const capture = {
            mode: 'live_firecrawl' as const,
            url: targetUrl,
            capturedAtMs: nowMs,
            contentDigest: sha256Hex(markdown),
            excerpt: markdown.slice(0, 2400),
          };
          const snapshot = await persistCapture(body.sessionId, capture);
          return NextResponse.json({ capture, snapshot });
        }
      }
    } catch {
      // fall through cleanly to labeled saved capture
    }
  }

  // Honest fallback: labeled saved capture from our owned /mock-filing fixture
  const fx = createDemoFixtureBundle(body.sessionId, nowMs);
  const capture = {
    mode: 'saved_capture' as const,
    url: targetUrl,
    capturedAtMs: nowMs,
    contentDigest: sha256Hex(fx.mockExternalPageContent),
    excerpt: fx.mockExternalPageContent,
  };
  const snapshot = await persistCapture(body.sessionId, capture);
  return NextResponse.json({
    capture,
    snapshot,
    note: apiKey
      ? 'Localhost or timeout fallback: using labeled saved capture of /mock-filing.'
      : 'FIRECRAWL_API_KEY not configured on server: using labeled saved capture of /mock-filing.',
  });
}
