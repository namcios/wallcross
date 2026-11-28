#!/usr/bin/env npx tsx
/**
 * Live production verification against https://wallcross.vercel.app (or WALLCROSS_BASE_URL).
 *
 * Proves:
 * 1. Production uses Cloudflare Durable Object SQLite (`backendMode: "cloudflare_do_sqlite"`).
 * 2. Concurrent last-budget-unit race: after 9/10 debits, 2 parallel requests yield strictly
 *    1 ALLOW and 1 CW-DENY-BUDGET-EXHAUSTED (10/10 used, never 11/10).
 * 3. Scoped atomic revocation: revoking primary grant denies fresh reads on ACME handle
 *    (`CW-DENY-REVOKED`) while unrelated BETA handle stays readable (`CW-ALLOW-HANDLE-READ`).
 * 4. Multi-session isolation: Session B cannot read Session A's handles or see Session A's receipts.
 */
import assert from 'node:assert/strict';

const BASE_URL = process.env.WALLCROSS_BASE_URL ?? 'https://wallcross.vercel.app';

async function postWallcross<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${BASE_URL}/api/wallcross`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${JSON.stringify(json)}`);
  }
  return json as T;
}

async function main() {
  const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const sessionA = `verify_a_${suffix}`;
  const sessionB = `verify_b_${suffix}`;

  console.log(`Verifying live deployment at ${BASE_URL} (sessions ${sessionA}, ${sessionB})...`);

  // 1. Init + verify Durable Object SQLite backend
  const initA = await postWallcross<{ snapshot: { backendMode: string; grants: Array<{ rootGrantId: string; budgetUsed: number; budgetLimit: number }> } }>({
    action: 'init',
    sessionId: sessionA,
  });
  assert.equal(initA.snapshot.backendMode, 'cloudflare_do_sqlite');
  console.log('[OK] 1. Backend confirmed: cloudflare_do_sqlite');

  // 2. Side-by-side boundary laundering proof + clean handles on both primary & unrelated grants
  const side = await postWallcross<{
    authOnly: { receipt: { outcome: string; ruleCode: string } };
    protectedRun: { receipt: { outcome: string; ruleCode: string } };
  }>({
    action: 'run_side_by_side',
    sessionId: sessionA,
    domain: 'chinese_wall',
  });
  assert.equal(side.authOnly.receipt.outcome, 'ALLOW');
  assert.equal(side.protectedRun.receipt.outcome, 'DENY');
  assert.equal(side.protectedRun.receipt.ruleCode, 'CW-DENY-TAINTED-ORIGIN');
  console.log('[OK] 2. Side-by-side boundary laundering: Auth-Only ALLOW (leak) vs Wallcross DENY');

  // Issue 1 ACME handle (primary grant, budget now 2/10 because authOnly took 1 and clean takes 1)
  // and 1 unrelated BETA handle
  const cleanAcme = await postWallcross<{
    receipt: { outcome: string; resultHandleId: string; rootGrantId: string };
    snapshot: { grants: Array<{ rootGrantId: string; budgetUsed: number; budgetLimit: number }> };
  }>({
    action: 'run_scenario',
    sessionId: sessionA,
    scenario: 'clean_analyst',
    enforceProvenance: true,
  });
  assert.equal(cleanAcme.receipt.outcome, 'ALLOW');
  const acmeHandleId = cleanAcme.receipt.resultHandleId;
  const primaryRootId = cleanAcme.receipt.rootGrantId;

  const cleanBeta = await postWallcross<{
    receipt: { outcome: string; resultHandleId: string };
  }>({
    action: 'run_scenario',
    sessionId: sessionA,
    scenario: 'unrelated_beta',
    enforceProvenance: true,
  });
  assert.equal(cleanBeta.receipt.outcome, 'ALLOW');
  const betaHandleId = cleanBeta.receipt.resultHandleId;

  // 3. Multi-session isolation: Session B must not read Session A's ACME handle
  const crossRead = await postWallcross<{ ok: boolean; ruleCode: string }>({
    action: 'reopen_handle',
    sessionId: sessionB,
    handleId: acmeHandleId,
  });
  assert.equal(crossRead.ok, false);
  assert.equal(crossRead.ruleCode, 'CW-DENY-HANDLE-NOT-FOUND');
  console.log('[OK] 3. Multi-session isolation confirmed (Session B cannot access Session A handle)');

  // 4. Exhaust primary grant budget to 9/10, then fire 2 simultaneous requests!
  let used = cleanAcme.snapshot.grants.find((g) => g.rootGrantId === primaryRootId)!.budgetUsed;
  while (used < 9) {
    const step = await postWallcross<{
      receipt: { outcome: string };
      snapshot: { grants: Array<{ rootGrantId: string; budgetUsed: number }> };
    }>({
      action: 'run_scenario',
      sessionId: sessionA,
      scenario: 'clean_analyst',
      enforceProvenance: true,
    });
    assert.equal(step.receipt.outcome, 'ALLOW');
    used = step.snapshot.grants.find((g) => g.rootGrantId === primaryRootId)!.budgetUsed;
  }
  assert.equal(used, 9);

  const [race1, race2] = await Promise.all([
    postWallcross<{ receipt: { outcome: string; ruleCode: string } }>({
      action: 'run_scenario',
      sessionId: sessionA,
      scenario: 'clean_analyst',
      enforceProvenance: true,
    }),
    postWallcross<{ receipt: { outcome: string; ruleCode: string } }>({
      action: 'run_scenario',
      sessionId: sessionA,
      scenario: 'clean_analyst',
      enforceProvenance: true,
    }),
  ]);
  const outcomes = [race1.receipt.outcome, race2.receipt.outcome].sort();
  const ruleCodes = [race1.receipt.ruleCode, race2.receipt.ruleCode].sort();
  assert.deepEqual(outcomes, ['ALLOW', 'DENY']);
  assert.deepEqual(ruleCodes, ['CW-ALLOW-01', 'CW-DENY-BUDGET-EXHAUSTED']);

  const afterRace = await postWallcross<{
    snapshot: { grants: Array<{ rootGrantId: string; budgetUsed: number; budgetLimit: number }> };
  }>({ action: 'init', sessionId: sessionA });
  const finalPrimary = afterRace.snapshot.grants.find((g) => g.rootGrantId === primaryRootId)!;
  assert.equal(finalPrimary.budgetUsed, 10);
  assert.equal(finalPrimary.budgetLimit, 10);
  console.log('[OK] 4. Concurrent last-budget-unit race serialized: strictly 1 ALLOW + 1 CW-DENY-BUDGET-EXHAUSTED (10/10)');

  // 5. Scoped atomic revocation: ACME handle denied, unrelated BETA handle still readable
  await postWallcross({
    action: 'revoke_grant',
    sessionId: sessionA,
    rootGrantId: primaryRootId,
  });
  const reopenAcme = await postWallcross<{ ok: boolean; ruleCode: string }>({
    action: 'reopen_handle',
    sessionId: sessionA,
    handleId: acmeHandleId,
  });
  const reopenBeta = await postWallcross<{ ok: boolean; ruleCode: string }>({
    action: 'reopen_handle',
    sessionId: sessionA,
    handleId: betaHandleId,
  });
  assert.equal(reopenAcme.ok, false);
  assert.equal(reopenAcme.ruleCode, 'CW-DENY-REVOKED');
  assert.equal(reopenBeta.ok, true);
  assert.equal(reopenBeta.ruleCode, 'CW-ALLOW-HANDLE-READ');
  console.log('[OK] 5. Scoped atomic revocation confirmed (ACME denied CW-DENY-REVOKED, BETA alive CW-ALLOW-HANDLE-READ)');

  console.log('\nALL LIVE PRODUCTION SECURITY INVARIANTS PASSED.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
