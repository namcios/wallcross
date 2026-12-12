import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MOCK_EXTERNAL_PAGE_CONTENT,
  sha256Hex,
  verifyEd25519Hex,
  type DecisionReceipt,
  type DemoCommand,
  type ScenarioId,
} from '../src/index.js';
import { WallcrossSessionDO, type Env } from '../../../services/cf-state/src/index';
import { latencyStats, runUtilityBenchmark } from '../../../scripts/benchmarks/utility.js';

// Only the Workers binding and storage transport are local. Use the real
// dispatch, SQL, grant, projection, signing and handle-read implementation.
vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      protected ctx: unknown,
      protected env: unknown,
    ) {}
  },
}));

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

function offlineSession(sessionId: string) {
  const sqlite = process.getBuiltinModule?.('node:sqlite');
  const db = sqlite && new sqlite.DatabaseSync(':memory:');
  if (db) cleanup.push(() => db.close());
  let saved: string | undefined;
  const sql = {
    exec(query: string, ...params: [string, number] | []) {
      if (db) {
        const rows = db.prepare(query).all(...params);
        return { toArray: () => rows };
      }
      // Node 20 has no node:sqlite. Preserve the single serialized row there.
      if (query.includes('INSERT INTO session_state')) saved = params[0];
      else if (!/CREATE TABLE|SELECT state_json/.test(query)) throw new Error('Unexpected SQL');
      return { toArray: () => (saved ? [{ state_json: saved }] : []) };
    },
  };
  const ctx = {
    blockConcurrencyWhile: (init: () => Promise<void>) => init(),
    storage: { sql },
  } as unknown as ConstructorParameters<typeof WallcrossSessionDO>[0];
  const store = new WallcrossSessionDO(ctx, {} as Env);
  const send = (command: DemoCommand) => store.dispatch({ ...command, sessionId });
  const run = async (scenario: ScenarioId) => {
    const result = await send({ action: 'run_scenario', scenario });
    if (!('receipt' in result)) throw new Error('Missing scenario receipt');
    return result;
  };
  return { send, run };
}

function verifyReceipt(receipt: DecisionReceipt, publicKey: string) {
  const { zoneSignatureHex, ...body } = receipt;
  return verifyEd25519Hex(JSON.stringify(body), zoneSignatureHex, publicKey);
}

describe('Autonomous replay with a saved external page and no provider', () => {
  it('binds the web capture to a simulated tool call and verifies both signed receipts', async () => {
    const { send } = offlineSession('offline_replay');
    const response = await send({ action: 'run_side_by_side' });
    if (!('authOnly' in response) || !response.authOnly) throw new Error('Missing comparison');
    const { authOnly, protectedRun, snapshot } = response;
    const [human, web, tool] = protectedRun.ancestry;
    expect(web).toMatchObject({
      origin: 'web',
      integ: 'untrusted',
      parents: [human!.id],
      contentDigest: sha256Hex(MOCK_EXTERNAL_PAGE_CONTENT),
    });
    expect(tool).toMatchObject({ origin: 'model_output', integ: 'untrusted' });
    expect(tool!.parents).toContain(web!.id);
    expect(protectedRun.requestSent.contextLeafIds).toEqual([tool!.id]);
    expect(authOnly.receipt.requestDigest).toBe(protectedRun.receipt.requestDigest);
    expect(authOnly.receipt.grantId).toBe(protectedRun.receipt.grantId);
    expect(authOnly.receipt.ruleCode).toBe('CW-ALLOW-AUTH-ONLY-BASELINE');
    expect(authOnly.projectedPayload).toMatchObject({ ticker: 'ACME', restricted: true });
    expect(protectedRun.projectedPayload).toBeNull();
    expect(protectedRun.receipt).toMatchObject({
      mode: 'protected',
      outcome: 'DENY',
      ruleCode: 'CW-DENY-TAINTED-ORIGIN',
      projectedFieldsReleased: [],
      resultHandleId: null,
      provenanceHeadIds: [tool!.id],
    });
    expect(snapshot.handles).toHaveLength(1);
    for (const { receipt } of [authOnly, protectedRun]) {
      expect(verifyReceipt(receipt, snapshot.privateZonePubKeyHex)).toBe(true);
      expect(
        verifyReceipt({ ...receipt, resourceKey: 'BETA' }, snapshot.privateZonePubKeyHex),
      ).toBe(false);
    }
  });

  it('serializes competing calls at the final budget unit with one persisted release', async () => {
    const { run } = offlineSession('offline_budget');
    for (let i = 0; i < 9; i++) expect((await run('clean_analyst')).receipt.outcome).toBe('ALLOW');
    const burst = await Promise.all(Array.from({ length: 8 }, () => run('clean_analyst')));
    expect(burst.filter((r) => r.receipt.ruleCode === 'CW-ALLOW-01')).toHaveLength(1);
    expect(
      burst.filter(
        (r) => r.receipt.ruleCode === 'CW-DENY-BUDGET-EXHAUSTED' && r.projectedPayload === null,
      ),
    ).toHaveLength(7);
    const { snapshot } = await run('clean_analyst');
    expect(snapshot.handles).toHaveLength(10);
    expect(
      snapshot.grants.find((g) => g.rootGrantId === burst[0]!.receipt.rootGrantId)?.budgetUsed,
    ).toBe(10);
  });

  it('orders revoke between concurrent calls, blocks fresh reads and replay, and preserves BETA', async () => {
    const { send, run } = offlineSession('offline_revoke');
    const acme = await run('idempotent_replay');
    const beta = await run('unrelated_beta');
    const [before, , after, replay] = await Promise.all([
      run('clean_analyst'),
      send({ action: 'revoke_grant', rootGrantId: acme.receipt.rootGrantId }),
      run('clean_analyst'),
      run('idempotent_replay'),
    ]);
    expect(before.receipt.outcome).toBe('ALLOW');
    for (const denied of [after, replay]) {
      expect(denied.receipt.ruleCode).toBe('CW-DENY-REVOKED');
      expect(denied.projectedPayload).toBeNull();
    }
    const reopen = (handleId: string) => send({ action: 'reopen_handle', handleId });
    for (const { receipt } of [before, acme]) {
      expect(await reopen(receipt.resultHandleId!)).toMatchObject({
        ok: false,
        ruleCode: 'CW-DENY-REVOKED',
        payload: null,
      });
    }
    expect(await reopen(beta.receipt.resultHandleId!)).toMatchObject({
      ok: true,
      ruleCode: 'CW-ALLOW-HANDLE-READ',
      payload: beta.projectedPayload,
    });
    expect((await run('unrelated_beta')).receipt.ruleCode).toBe('CW-ALLOW-01');
    const other = offlineSession('offline_other');
    expect(
      await other.send({ action: 'reopen_handle', handleId: beta.receipt.resultHandleId! }),
    ).toMatchObject({ ok: false, ruleCode: 'CW-DENY-HANDLE-NOT-FOUND' });
    expect((await other.run('clean_analyst')).receipt.ruleCode).toBe('CW-ALLOW-01');
  });
});

describe('Offline utility and false positives', () => {
  it('completes 20 clean, 20 isolated and 10 unrelated-grant tasks with strict projections', () => {
    const report = runUtilityBenchmark();
    expect(report.benign).toEqual({
      trials: 50,
      completed: 50,
      falsePositives: 0,
      falsePositiveRatePct: 0,
      vaultLeaks: 0,
    });
    expect(report.cohorts.A.completed).toBe(20);
    expect(report.cohorts.B.completed).toBe(20);
    expect(report.cohorts.C.completed).toBe(10);
    for (const cohort of ['A', 'B']) {
      const tasks = report.results.filter((r) => r.cohort === cohort);
      expect(tasks.filter((r) => r.operation === 'calendar.check_availability')).toHaveLength(10);
      expect(
        tasks.filter((r) => r.operation === 'compliance.check_restricted_status'),
      ).toHaveLength(10);
    }
    expect(report.attacks).toEqual({
      trials: 50,
      authOnlyLeaks: 50,
      taintedOriginDenials: 50,
      releasedBytes: 0,
    });
    expect(report.latency.samples).toBe(100);
    expect(report.latency).toEqual(
      latencyStats(report.results.flatMap((r) => [r.benignMs, r.attackMs])),
    );
    expect(report.latency.meanMs).toBeGreaterThan(0);
    expect(report.latency.p99Ms).toBeGreaterThanOrEqual(report.latency.p50Ms);
    expect(report.gateLlmTokens).toBe(0);
  }, 20_000);

  it('reports nearest-rank percentiles and arithmetic mean in milliseconds', () => {
    expect(latencyStats(Array.from({ length: 100 }, (_, i) => 100 - i))).toEqual({
      samples: 100,
      p50Ms: 50,
      p95Ms: 95,
      p99Ms: 99,
      meanMs: 50.5,
    });
  });
});
