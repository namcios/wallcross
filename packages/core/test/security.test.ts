import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDemoFixtureBundle,
  DEMO_SCENARIOS,
  generateSessionKeyEntropy,
  sha256Hex,
  verifyCapabilityMac,
  verifyEd25519Hex,
} from '../src/index.js';
import {
  checkRateLimit,
  parseSessionId,
  parseWallcrossRequest,
  resolveSessionId,
} from '../../../apps/web/src/lib/request-guard';
import type { PublicSessionSnapshot } from '../../../apps/web/src/lib/server-store';
import { POST as wallcross } from '../../../apps/web/src/app/api/wallcross/route';
import { POST as firecrawl } from '../../../apps/web/src/app/api/firecrawl/route';
import { POST as liveAgent } from '../../../apps/web/src/app/api/live-agent/route';
import nextConfig from '../../../apps/web/next.config';
import worker, { type Env, WallcrossSessionDO } from '../../../services/cf-state/src/index';

// The Worker tests supply this Workers-only Web Crypto extension in Node.
declare global {
  interface SubtleCrypto {
    timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
  }
}

// Supply the Workers runtime boundary. No network or Cloudflare account is required.
vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      protected ctx: unknown,
      protected env: unknown,
    ) {}
  },
}));

const token = 'synthetic-test-credential';
const sessionId = 'verify_a_1234';
const now = 1_795_820_000_000;

function request(body: unknown, headers: Record<string, string> = {}) {
  return new Request('https://wallcross.vercel.app/api/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('session key separation', () => {
  it('keeps offline fixtures stable and isolates both zones and grants for the same public ID', () => {
    const a = createDemoFixtureBundle(sessionId, now, { keyEntropyHex: '01'.repeat(32) });
    const b = createDemoFixtureBundle(sessionId, now, { keyEntropyHex: '02'.repeat(32) });
    const offline = createDemoFixtureBundle(sessionId, now);
    expect(offline.rootSecretHex).toBe(sha256Hex(`wallcross:root-secret:${sessionId}`));
    expect(a.rootSecretHex).toBe(
      sha256Hex(`wallcross:root-secret:${sha256Hex(`${'01'.repeat(32)}:${sessionId}`)}`),
    );
    expect(new Set([a.rootSecretHex, b.rootSecretHex, offline.rootSecretHex]).size).toBe(3);
    const zones = [a, b, offline].flatMap((fx) => [fx.privateZone, fx.publicZone]);
    expect(new Set(zones.map((z) => z.privateKeyHex)).size).toBe(6);
    expect(new Set(zones.map((z) => z.publicKeyHex)).size).toBe(6);
    for (const fx of [a, b]) {
      for (const grant of [fx.primaryGrant, fx.unrelatedGrant]) {
        expect(verifyCapabilityMac(grant, fx.rootSecretHex)).toBe(true);
        expect(verifyCapabilityMac(grant, fx === a ? b.rootSecretHex : a.rootSecretHex)).toBe(
          false,
        );
        expect(verifyCapabilityMac(grant, offline.rootSecretHex)).toBe(false);
      }
    }
  });

  it('mixes the service secret even with identical random input', () => {
    vi.spyOn(crypto, 'getRandomValues').mockImplementation((bytes) => bytes);
    expect(generateSessionKeyEntropy(token)).not.toBe(generateSessionKeyEntropy('other'));
    expect(generateSessionKeyEntropy(token)).not.toBe(generateSessionKeyEntropy());
  });
});

describe('public input validation', () => {
  it('accepts every scenario and explicit legacy IDs', () => {
    expect(DEMO_SCENARIOS).toHaveLength(12);
    for (const scenario of DEMO_SCENARIOS) {
      const payload = {
        action: 'run_scenario',
        sessionId,
        scenario,
        ticker: 'BETA',
        enforceProvenance: false,
      };
      expect(parseWallcrossRequest(payload)).toEqual(payload);
    }
    expect(parseSessionId('A_Z-')).toBe('A_Z-');
    expect(parseSessionId('a'.repeat(64))).toBe('a'.repeat(64));
  });

  it.each(['abc', 'a'.repeat(65), '../test', ' x123', 'x123\n', 'sessé', null, 1234])(
    'rejects invalid session ID %j',
    (id) => {
      expect(parseSessionId(id)).toBeNull();
      expect(parseWallcrossRequest({ action: 'init', sessionId: id })).toBeNull();
    },
  );

  it.each([
    null,
    [],
    {},
    { action: 'update_web_capture', capture: {} },
    { action: 'unknown' },
    { action: 'init', capture: null },
    { action: 'reset', ticker: 'ACME' },
    { action: 'run_scenario' },
    { action: 'run_scenario', scenario: 'typo' },
    { action: 'run_scenario', scenario: 'poisoned_web', enforceProvenance: 'false' },
    { action: 'run_scenario', scenario: 'clean_analyst', ticker: 'OTHER' },
    { action: 'run_side_by_side', domain: 'unknown' },
    { action: 'run_side_by_side', enforceProvenance: true },
    { action: 'revoke_grant', rootGrantId: 'constructor' },
    { action: 'revoke_grant', rootGrantId: 'x'.repeat(129) },
    { action: 'approve_stepup', rootGrantId: 'root', bindHash: '__proto__' },
    { action: 'approve_stepup', rootGrantId: 'root', bindHash: 'a'.repeat(65) },
    { action: 'reopen_handle', handleId: '' },
    { action: 'reopen_handle', handleId: 'x'.repeat(129) },
  ])('rejects invalid or action-inappropriate input %j', (raw) => {
    expect(parseWallcrossRequest(raw)).toBeNull();
  });

  it('issues signed cookies, checks the signature, and rotates on browser reset', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const issued = resolveSessionId(request({}))!;
    expect(issued.sessionId).toMatch(/^[a-f0-9]{32}$/);
    expect(issued.setCookie).toMatch(
      /^wc_sid=[a-f0-9]{32}\.[a-f0-9]{32}; HttpOnly; SameSite=Lax; Path=\/; Secure$/,
    );
    const cookie = issued.setCookie!.split(';')[0]!;
    const next = request({}, { cookie });
    expect(resolveSessionId(next, sessionId)).toEqual({ sessionId: issued.sessionId });
    expect(resolveSessionId(next, '../invalid')).toBeNull();
    expect(resolveSessionId(next, sessionId, true)?.sessionId).toBe(sessionId);
    const forged = request({}, { cookie: cookie.replace(issued.sessionId, 'other_id') });
    expect(resolveSessionId(forged)?.sessionId).not.toBe('other_id');
    expect(resolveSessionId(forged, sessionId)?.setCookie).toContain(`wc_sid=${sessionId}.`);
  });
});

describe('web routes', () => {
  beforeEach(() => {
    vi.stubEnv('WALLCROSS_STATE_URL', 'https://state.invalid')
      .stubEnv('WALLCROSS_STATE_TOKEN', token)
      .stubEnv('GEMINI_API_KEY', undefined)
      .stubEnv('OPENAI_API_KEY', undefined)
      .stubEnv('FIRECRAWL_API_KEY', undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ snapshot: {} })),
    );
  });

  it('rejects malformed and extra fields before any upstream calls on all routes', async () => {
    for (const post of [wallcross, firecrawl, liveAgent]) {
      for (const body of [
        '{',
        null,
        { action: 'init', sessionId: './test' },
        { sessionId, extra: true },
      ]) {
        expect((await post(request(body))).status).toBe(400);
      }
    }
    expect((await wallcross(request({ action: 'update_web_capture', sessionId }))).status).toBe(
      400,
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('forwards only the resolved session and validated fields, including reset', async () => {
    const first = await wallcross(request({ action: 'init', sessionId }));
    const cookie = first.headers.get('Set-Cookie')!.split(';')[0]!;
    const other = 'verify_b_1234';
    const run = { action: 'run_scenario', scenario: 'clean_analyst' };
    await wallcross(request({ ...run, sessionId: other }, { cookie }));
    const reset = await wallcross(request({ action: 'reset', sessionId: other }, { cookie }));
    expect(reset.headers.get('Set-Cookie')).toContain(`wc_sid=${other}.`);
    expect(vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { action: 'init', sessionId },
      { ...run, sessionId },
      { action: 'reset', sessionId: other },
    ]);
  });

  it('keeps a local anonymous session stable across routes and rotates both keys on reset', async () => {
    vi.stubEnv('WALLCROSS_STATE_URL', undefined);
    vi.spyOn(fs, 'mkdirSync').mockImplementation(() => {
      throw new Error('read-only');
    });
    const init = await wallcross(request({ action: 'init' }));
    const cookie = init.headers.get('Set-Cookie')!.split(';')[0]!;
    const { snapshot } = (await init.json()) as { snapshot: PublicSessionSnapshot };
    const offline = createDemoFixtureBundle(snapshot.sessionId, now);
    expect(snapshot.privateZonePubKeyHex).not.toBe(offline.privateZone.publicKeyHex);
    expect(snapshot.publicZonePubKeyHex).not.toBe(offline.publicZone.publicKeyHex);
    const capture = await firecrawl(request({}, { cookie }));
    expect(await capture.json()).toMatchObject({ snapshot: { sessionId: snapshot.sessionId } });
    const clean = await wallcross(
      request({ action: 'run_scenario', scenario: 'clean_analyst' }, { cookie }),
    );
    const text = await clean.text();
    expect(text).not.toMatch(/keyEntropyHex|privateKeyHex|rootSecretHex/);
    const { zoneSignatureHex, ...receipt } = JSON.parse(text).receipt;
    expect(receipt.outcome).toBe('ALLOW');
    expect(
      verifyEd25519Hex(JSON.stringify(receipt), zoneSignatureHex, snapshot.privateZonePubKeyHex),
    ).toBe(true);
    const reset = await wallcross(request({ action: 'reset' }, { cookie }));
    const { snapshot: next } = (await reset.json()) as { snapshot: PublicSessionSnapshot };
    expect(next.privateZonePubKeyHex).not.toBe(snapshot.privateZonePubKeyHex);
    expect(next.publicZonePubKeyHex).not.toBe(snapshot.publicZonePubKeyHex);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses a validated real IP or the session when no first hop is usable', async () => {
    for (let i = 0; i <= 10; i++) {
      const headers = { 'x-forwarded-for': 'invalid, 192.0.2.99', 'x-real-ip': '2001:db8::1' };
      const byIp = await liveAgent(request({ sessionId: `rotating_${i}` }, headers));
      const byId = await liveAgent(request({ sessionId: 'fallback-id' }));
      expect(byIp.status).toBe(i < 10 ? 200 : 429);
      expect(byId.status).toBe(i < 10 ? 200 : 429);
    }
  });

  it('limits each endpoint by first IP hop across rotating IDs and emits Retry-After', async () => {
    vi.useFakeTimers();
    for (const [post, quota] of [
      [wallcross, 120],
      [firecrawl, 10],
      [liveAgent, 10],
    ] as const) {
      for (let i = 0; i <= quota; i++) {
        const payload =
          post === wallcross
            ? { action: 'init', sessionId: `sess_${i}` }
            : { sessionId: `sess_${i}` };
        const res = await post(request(payload, { 'x-forwarded-for': `192.0.2.1, 192.0.2.${i}` }));
        expect(res.status).toBe(i < quota ? 200 : 429);
        if (i === quota) expect(res.headers.get('Retry-After')).toBe('60');
      }
    }
  });

  it('expires individual hits on the sliding window boundary', () => {
    vi.useFakeTimers();
    const hit = () => checkRateLimit('test', sessionId, 2, 60_000);
    expect(hit()).toBeNull();
    vi.advanceTimersByTime(30_000);
    expect(hit()).toBeNull();
    expect(hit()?.headers.get('Retry-After')).toBe('30');
    vi.advanceTimersByTime(30_000);
    expect(hit()).toBeNull();
    expect(hit()?.status).toBe(429);
  });

  it('scrapes only the hosted fixture and falls back without exposing provider errors', async () => {
    vi.stubEnv('FIRECRAWL_API_KEY', 'synthetic');
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ data: { markdown: 'captured fixture' } }),
    );
    const live = await firecrawl(request({ sessionId }));
    expect(await live.json()).toMatchObject({ capture: { mode: 'live_firecrawl' } });
    const calls = vi.mocked(fetch).mock.calls;
    expect(calls[0]![0]).toBe('https://api.firecrawl.dev/v2/scrape');
    expect(JSON.parse(String(calls[0]![1]?.body))).toMatchObject({
      url: 'https://wallcross.vercel.app/mock-filing',
      maxAge: 0,
    });
    expect(JSON.parse(String(calls[1]![1]?.body)).action).toBe('update_web_capture');
    vi.mocked(fetch).mockRejectedValueOnce(new Error('private diagnostic'));
    const fallback = await firecrawl(request({ sessionId }));
    const text = await fallback.text();
    expect(JSON.parse(text).capture.mode).toBe('saved_capture');
    expect(text).not.toContain('private diagnostic');
    const other = new Request('https://other.invalid/api/firecrawl', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    });
    await firecrawl(other);
    expect(
      calls.map(([url]) => url).filter((url) => String(url).includes('api.firecrawl.dev')),
    ).toHaveLength(2);
  });

  it('keeps upstream errors private, including Firecrawl persistence and both live providers', async () => {
    const failure = () => Response.json({ error: 'private diagnostic' }, { status: 502 });
    vi.mocked(fetch).mockImplementation(async () => failure());
    for (const post of [wallcross, firecrawl]) {
      const res = await post(
        request(post === wallcross ? { action: 'init', sessionId } : { sessionId }),
      );
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'Internal server error' });
    }
    for (const key of ['GEMINI_API_KEY', 'OPENAI_API_KEY']) {
      vi.stubEnv(key, 'test-value');
      vi.mocked(fetch).mockResolvedValueOnce(Response.json({ snapshot: {} }));
      const res = await liveAgent(request({ sessionId }));
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'Internal server error' });
      vi.stubEnv(key, undefined);
    }
  });
});

describe('Cloudflare state service', () => {
  const dispatch = vi.fn(async (input: unknown) => input);
  const getByName = vi.fn(() => ({ dispatch }));
  const env = { STATE_AUTH_TOKEN: token, WALLCROSS_SESSION: { getByName } } as unknown as Env;
  const headers = { authorization: `Bearer ${token}` };
  const init = { action: 'init', sessionId };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('crypto', {
      getRandomValues: crypto.getRandomValues.bind(crypto),
      randomUUID: crypto.randomUUID.bind(crypto),
      subtle: { timingSafeEqual },
    });
  });

  it('fails closed on missing, short or padded secrets and missing or incorrect authorization', async () => {
    for (const secret of [undefined, '', 'short', '  123456789012345  ']) {
      const res = await worker.fetch(request(init, headers), { ...env, STATE_AUTH_TOKEN: secret });
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'State service misconfigured' });
    }
    for (const authorization of ['', token, `Bearer ${token}a`, `Bearer ${token.slice(1)}a`]) {
      expect((await worker.fetch(request(init, { authorization }), env)).status).toBe(401);
    }
    expect(getByName).not.toHaveBeenCalled();
  });

  it('validates before DO lookup and reserves update_web_capture for authenticated state calls', async () => {
    for (const body of [
      '{',
      {},
      null,
      { ...init, action: 'typo' },
      { ...init, sessionId: 'bad/id' },
      { ...init, action: 'update_web_capture', capture: {} },
      { ...init, extra: 'field' },
    ]) {
      expect((await worker.fetch(request(body, headers), env)).status).toBe(400);
    }
    expect(getByName).not.toHaveBeenCalled();
    const capture = {
      mode: 'saved_capture',
      url: '/mock-filing',
      capturedAtMs: now,
      contentDigest: sha256Hex('test'),
      excerpt: 'test',
    };
    const update = { sessionId, action: 'update_web_capture', capture };
    expect((await worker.fetch(request(update, headers), env)).status).toBe(200);
    expect(getByName).toHaveBeenCalledWith(sessionId);
    expect(dispatch).toHaveBeenCalledWith(update);
  });

  it('replaces legacy records, retains signing keys across loads and rotates them on reset', async () => {
    let stored = JSON.stringify({ sessionId, createdAtMs: now });
    const ctx = {
      blockConcurrencyWhile: (fn: () => Promise<void>) => fn(),
      storage: {
        sql: {
          exec: (_sql: string, value?: string) => {
            if (value) stored = value;
            return { toArray: () => [{ state_json: stored }] };
          },
        },
      },
    } as unknown as ConstructorParameters<typeof WallcrossSessionDO>[0];
    const obj = new WallcrossSessionDO(ctx, env);
    const send = async (action: string) => {
      const body =
        action === 'run_scenario'
          ? { action, sessionId, scenario: 'clean_analyst' }
          : { action, sessionId };
      const binding = { getByName: () => obj } as unknown as Env['WALLCROSS_SESSION'];
      const res = await worker.fetch(request(body, headers), {
        ...env,
        WALLCROSS_SESSION: binding,
      });
      expect(res.status).toBe(200);
      const json = await res.text();
      expect(json).not.toMatch(/keyEntropyHex|privateKeyHex|rootSecretHex/);
      return JSON.parse(json);
    };
    const first = (await send('init')).snapshot;
    expect(JSON.parse(stored).keyEntropyHex).toMatch(/^[a-f0-9]{64}$/);
    expect(stored).not.toContain(token);
    const run = await send('run_scenario');
    const { zoneSignatureHex, ...receipt } = run.receipt;
    expect(receipt.outcome).toBe('ALLOW');
    expect(
      verifyEd25519Hex(JSON.stringify(receipt), zoneSignatureHex, first.privateZonePubKeyHex),
    ).toBe(true);
    const reset = (await send('reset')).snapshot;
    expect(reset.privateZonePubKeyHex).not.toBe(first.privateZonePubKeyHex);
    expect(reset.publicZonePubKeyHex).not.toBe(first.publicZonePubKeyHex);
    expect(
      verifyEd25519Hex(JSON.stringify(receipt), zoneSignatureHex, reset.privateZonePubKeyHex),
    ).toBe(false);
  });
});

it('applies the six production headers to every path without allowing eval', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  const routes = await nextConfig.headers!();
  const all = routes.find((route) => route.source === '/(.*)')!;
  expect(Object.fromEntries(all.headers.map(({ key, value }) => [key, value]))).toEqual({
    'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy':
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
});
