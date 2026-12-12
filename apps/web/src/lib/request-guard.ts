import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { parseDemoCommand, type DemoCommand } from '@wallcross/core';

type SessionInput = { sessionId?: string };
type PublicRequest = DemoCommand & SessionInput;
type ResolvedSession = { sessionId: string; setCookie?: string };

export function parseSessionId(input: unknown): string | null {
  return typeof input === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(input) ? input : null;
}

function isObject(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw);
}

export function parseWallcrossRequest(raw: unknown): PublicRequest | null {
  if (!isObject(raw)) return null;
  const { sessionId, ...fields } = raw;
  // Rebuild the discriminated union with the same allowlist used at the Worker boundary.
  const command = parseDemoCommand(fields);
  if (!command || sessionId === undefined) return command;
  const id = parseSessionId(sessionId);
  return id ? { ...command, sessionId: id } : null;
}

export function parseSessionRequest(raw: unknown): SessionInput | null {
  if (!isObject(raw) || Object.keys(raw).some((key) => key !== 'sessionId')) return null;
  if (raw.sessionId === undefined) return {};
  const sessionId = parseSessionId(raw.sessionId);
  return sessionId ? { sessionId } : null;
}

// Local Next.js route bundles share one ephemeral key. Hosted instances share the state secret.
const runtime = globalThis as typeof globalThis & { wallcrossCookieKey?: Buffer };
function cookieTag(sessionId: string): string {
  const key = process.env.WALLCROSS_STATE_TOKEN || (runtime.wallcrossCookieKey ??= randomBytes(32));
  return createHmac('sha256', key)
    .update(`wallcross:cookie:v1:${sessionId}`)
    .digest('hex')
    .slice(0, 32);
}

function verifiedCookie(req: Request): string | null {
  const pair = req.headers
    .get('cookie')
    ?.split(';')
    .find((part) => part.trim().startsWith('wc_sid='));
  if (!pair) return null;
  const [id, tag, extra] = pair.trim().slice('wc_sid='.length).split('.');
  if (!id || !parseSessionId(id) || !tag || !/^[a-f0-9]{32}$/.test(tag) || extra !== undefined) {
    return null;
  }
  return timingSafeEqual(Buffer.from(tag), Buffer.from(cookieTag(id))) ? id : null;
}

export function resolveSessionId(
  req: Request,
  bodySessionId?: unknown,
  reset = false,
): ResolvedSession | null {
  const explicit = parseSessionId(bodySessionId);
  if (bodySessionId !== undefined && !explicit) return null;
  const current = verifiedCookie(req);
  // The existing browser generates a fresh ID on reset. Stateless API clients send IDs on every call.
  if (current && !(reset && explicit && current !== explicit)) return { sessionId: current };
  const sessionId = explicit ?? randomBytes(16).toString('hex');
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return {
    sessionId,
    setCookie: `wc_sid=${sessionId}.${cookieTag(sessionId)}; HttpOnly; SameSite=Lax; Path=/${secure}`,
  };
}

const limits = { 'live-agent': 10, firecrawl: 10, wallcross: 120 } as const;
const MAX_CLIENTS = 4096;
const windows = new Map<string, { hits: number[]; expires: number }>();
let nextSweep = 0;

function clientIp(req: Request): string | null {
  // The ingress proxy must overwrite client-supplied forwarding headers.
  const forwarded = req.headers.get('x-forwarded-for')?.split(',', 1)[0];
  for (const header of [forwarded, req.headers.get('x-real-ip')]) {
    const ip = header?.trim();
    if (!ip || ip.includes('%')) continue;
    const family = isIP(ip);
    if (family === 4) return ip;
    if (family === 6) return new URL(`http://[${ip}]`).hostname;
  }
  return null;
}

function rateLimited(waitMs: number): Response {
  return Response.json(
    { error: 'Too many requests' },
    {
      status: 429,
      headers: { 'Retry-After': String(Math.max(1, Math.ceil(waitMs / 1000))) },
    },
  );
}

/** One timestamp per accepted request, bounded by the per-route quota and total key cap. */
export function checkRateLimit(
  bucket: string,
  clientKey: string,
  maxRequests: number,
  windowMs: number,
): Response | null {
  const now = Date.now();
  if (now >= nextSweep) {
    for (const [key, entry] of windows) {
      if (entry.expires <= now) windows.delete(key);
    }
    nextSweep = now + 10_000;
  }
  const key = `${bucket}:${clientKey}`;
  const existing = windows.get(key);
  if (!existing && windows.size >= MAX_CLIENTS) return rateLimited(nextSweep - now);
  const hits = existing?.hits ?? [];
  while (hits.length && hits[0]! <= now - windowMs) hits.shift();
  if (hits.length >= maxRequests) return rateLimited(hits[0]! + windowMs - now);
  hits.push(now);
  windows.set(key, { hits, expires: now + windowMs });
  return null;
}

export function guardedPost<T extends SessionInput>(
  bucket: keyof typeof limits,
  parse: (raw: unknown) => T | null,
  handle: (body: T & { sessionId: string }, req: Request) => Promise<unknown>,
) {
  return async (req: Request): Promise<Response> => {
    try {
      const ip = clientIp(req);
      const blocked = ip && checkRateLimit(bucket, `ip:${ip}`, limits[bucket], 60_000);
      if (blocked) return blocked;
      const raw: unknown = await req.json().catch(() => null);
      const body = parse(raw);
      if (!body) return Response.json({ error: 'Invalid request' }, { status: 400 });
      const reset = 'action' in body && body.action === 'reset';
      const session = resolveSessionId(req, body.sessionId, reset);
      if (!session) return Response.json({ error: 'Invalid session' }, { status: 400 });
      const { sessionId, setCookie } = session;
      const limited = !ip && checkRateLimit(bucket, `sid:${sessionId}`, limits[bucket], 60_000);
      const response = limited || Response.json(await handle({ ...body, sessionId }, req));
      if (setCookie) response.headers.set('Set-Cookie', setCookie);
      return response;
    } catch {
      return Response.json({ error: 'Internal server error' }, { status: 500 });
    }
  };
}
