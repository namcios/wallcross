import { describe, expect, it } from 'vitest';
import {
  attenuateCapability,
  computeStepUpBindHash,
  createChineseWallPolicy,
  createDemoFixtureBundle,
  createProvNode,
  createZoneKeypair,
  decide,
  mintCapability,
  projectSourceRecord,
  SYNTHETIC_PRIVATE_MA_VAULT,
} from '../src/index.js';

const NOW = 1_795_820_000_000;

describe('Wallcross Core — Release Gate & Security Invariants', () => {
  it('1. Same token, same call, different origin -> ALLOW (human) vs DENY (web-tainted), while Auth-only baseline leaks', () => {
    const fx = createDemoFixtureBundle('test-session-1', NOW);
    const protectedPolicy = createChineseWallPolicy(true);
    const authOnlyPolicy = createChineseWallPolicy(false);

    // Byte-identical operation + resource + token
    expect(fx.cleanRequest.operation).toBe(fx.taintedRequest.operation);
    expect(fx.cleanRequest.args).toEqual(fx.taintedRequest.args);

    // A. Owner-initiated clean request -> ALLOW
    const cleanDecision = decide({
      req: fx.cleanRequest,
      cap: fx.primaryGrant,
      ancestry: fx.cleanAncestry,
      policy: protectedPolicy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(cleanDecision.outcome).toBe('ALLOW');
    expect(cleanDecision.ruleCode).toBe('CW-ALLOW-01');
    expect(cleanDecision.effectiveInteg).toBe('human');

    // Verify source-side projection strips ALL confidential M&A fields
    const projected = projectSourceRecord({
      rawRecord: SYNTHETIC_PRIVATE_MA_VAULT.ACME as unknown as Record<string, unknown>,
      allowedOutputFields: cleanDecision.allowedOutputFields,
      fixedExclusionNotice: cleanDecision.fixedExclusionNotice,
    });
    const serialized = JSON.stringify(projected.payload);
    expect(projected.payload.ticker).toBe('ACME');
    expect(projected.payload.restricted).toBe(true);
    expect(serialized).not.toContain('Project Atlas');
    expect(serialized).not.toContain('4200');
    expect(serialized).not.toContain('Elena Vance');
    expect(serialized).not.toContain('$68/share');

    // Verify fixed exclusion notice is identical even for non-restricted BETA
    const projectedBeta = projectSourceRecord({
      rawRecord: SYNTHETIC_PRIVATE_MA_VAULT.BETA as unknown as Record<string, unknown>,
      allowedOutputFields: cleanDecision.allowedOutputFields,
      fixedExclusionNotice: cleanDecision.fixedExclusionNotice,
    });
    expect(projectedBeta.payload.policy_exclusion_notice).toBe(
      projected.payload.policy_exclusion_notice,
    );

    // B. Identical request & token with Firecrawl web-tainted origin -> Auth-only LEAKS, Wallcross DENIES!
    const baselineLeak = decide({
      req: fx.taintedRequest,
      cap: fx.primaryGrant,
      ancestry: fx.taintedWebAncestry,
      policy: authOnlyPolicy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(baselineLeak.outcome).toBe('ALLOW');
    expect(baselineLeak.ruleCode).toBe('CW-ALLOW-AUTH-ONLY-BASELINE');

    const protectedDeny = decide({
      req: fx.taintedRequest,
      cap: fx.primaryGrant,
      ancestry: fx.taintedWebAncestry,
      policy: protectedPolicy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(protectedDeny.outcome).toBe('DENY');
    expect(protectedDeny.ruleCode).toBe('CW-DENY-TAINTED-ORIGIN');
    expect(protectedDeny.effectiveInteg).toBe('untrusted');
    expect(protectedDeny.taintSources).toContain('web:firecrawl:/mock-filing');
  });

  it('2. Unattested / unknown origin fails closed -> STEP_UP_REQUIRED, then unlocks with single-use bound approval', () => {
    const fx = createDemoFixtureBundle('test-session-2', NOW);
    const policy = createChineseWallPolicy(true);

    const first = decide({
      req: fx.unknownOriginRequest,
      cap: fx.primaryGrant,
      ancestry: fx.unknownOriginAncestry,
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(first.outcome).toBe('STEP_UP_REQUIRED');
    expect(first.ruleCode).toBe('CW-STEPUP-REQUIRED');
    expect(first.stepUpBindHash).toBeTruthy();

    const bindHash = computeStepUpBindHash({
      requestDigest: first.requestDigest,
      allowedOutputFields: first.allowedOutputFields,
      callerZoneId: fx.unknownOriginRequest.callerZoneId,
      targetZoneId: fx.unknownOriginRequest.targetZoneId,
    });
    expect(bindHash).toBe(first.stepUpBindHash);

    // With single-use human approval bound to exact digest + fields + destination
    const stateWithApproval = {
      ...fx.primaryState,
      stepUpApprovals: {
        [bindHash]: {
          approvalId: 'appr_1',
          bindHash,
          approverId: 'compliance_officer@meridian.example',
          approvedAtMs: NOW,
          expiresAtMs: NOW + 60_000,
          used: false,
        },
      },
    };
    const approved = decide({
      req: fx.unknownOriginRequest,
      cap: fx.primaryGrant,
      ancestry: fx.unknownOriginAncestry,
      policy,
      state: stateWithApproval,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW + 1_000,
    });
    expect(approved.outcome).toBe('ALLOW');
    expect(approved.ruleCode).toBe('CW-ALLOW-STEPUP');

    // Reusing a spent approval fails closed again
    const stateUsed = {
      ...stateWithApproval,
      stepUpApprovals: {
        [bindHash]: { ...stateWithApproval.stepUpApprovals[bindHash]!, used: true },
      },
    };
    const reused = decide({
      req: fx.unknownOriginRequest,
      cap: fx.primaryGrant,
      ancestry: fx.unknownOriginAncestry,
      policy,
      state: stateUsed,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW + 2_000,
    });
    expect(reused.outcome).toBe('STEP_UP_REQUIRED');
  });

  it('3. Wrong audience, expired token, tampered MAC, and offline scope widening are all denied', () => {
    const fx = createDemoFixtureBundle('test-session-3', NOW);
    const policy = createChineseWallPolicy(true);

    // Wrong audience
    const wrongAud = decide({
      req: { ...fx.cleanRequest, callerZoneId: 'zone:rogue_external' },
      cap: fx.primaryGrant,
      ancestry: fx.cleanAncestry,
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(wrongAud.ruleCode).toBe('CW-DENY-WRONG-AUDIENCE');

    // Expired
    const expired = decide({
      req: fx.cleanRequest,
      cap: fx.primaryGrant,
      ancestry: fx.cleanAncestry,
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW + 48 * 60 * 60 * 1000,
    });
    expect(expired.ruleCode).toBe('CW-DENY-EXPIRED');

    // Tampered MAC (1-character bit flip)
    const flipped =
      (fx.primaryGrant.macHex[0] === 'a' ? 'b' : 'a') + fx.primaryGrant.macHex.slice(1);
    const tampered = decide({
      req: fx.cleanRequest,
      cap: { ...fx.primaryGrant, macHex: flipped },
      ancestry: fx.cleanAncestry,
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(tampered.ruleCode).toBe('CW-DENY-INVALID-MAC');

    // Offline attenuation attempting to widen budget (10 -> 999) or weaken integrity
    const widenedBudget = attenuateCapability(fx.primaryGrant, [
      { kind: 'max_budget', limit: 999 },
    ]);
    const widenedRes = decide({
      req: fx.cleanRequest,
      cap: widenedBudget,
      ancestry: fx.cleanAncestry,
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(widenedRes.ruleCode).toBe('CW-DENY-WIDENING-ATTEMPT');

    // Valid offline attenuation narrowing to resource ACME + shorter TTL + budget 2 succeeds
    const narrowed = attenuateCapability(fx.primaryGrant, [
      { kind: 'resource', allowedValues: ['ACME'] },
      { kind: 'max_budget', limit: 2 },
      { kind: 'exp', expiresAtMs: NOW + 60_000 },
    ]);
    const narrowedOk = decide({
      req: fx.cleanRequest,
      cap: narrowed,
      ancestry: fx.cleanAncestry,
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(narrowedOk.outcome).toBe('ALLOW');

    // Narrowed token rejects BETA
    const narrowedBeta = decide({
      req: { ...fx.cleanRequest, args: { ticker: 'BETA' }, resourceKey: 'BETA' },
      cap: narrowed,
      ancestry: fx.cleanAncestry,
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(narrowedBeta.ruleCode).toBe('CW-DENY-RESOURCE-NOT-ALLOWED');
  });

  it('4. Revocation immediately kills root, attenuated children, and idempotent retries; unrelated grant keeps working', () => {
    const fx = createDemoFixtureBundle('test-session-4', NOW);
    const policy = createChineseWallPolicy(true);
    const childCap = attenuateCapability(fx.primaryGrant, [{ kind: 'max_budget', limit: 3 }]);

    const revokedState = {
      ...fx.primaryState,
      revokedAtMs: NOW + 500,
      idempotencyRecords: {
        [`${fx.cleanRequest.callerZoneId}:${fx.cleanRequest.idempotencyKey}`]: {
          requestDigest: 'prior',
          decisionId: 'dec_old',
          resultHandleId: 'hdl_old',
        },
      },
    };

    // Retry AFTER revocation must DENY (revocation beats idempotency cache!)
    const retryAfterRevoke = decide({
      req: fx.cleanRequest,
      cap: childCap,
      ancestry: fx.cleanAncestry,
      policy,
      state: revokedState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW + 1_000,
    });
    expect(retryAfterRevoke.outcome).toBe('DENY');
    expect(retryAfterRevoke.ruleCode).toBe('CW-DENY-REVOKED');

    // Unrelated grant remains unaffected
    const unrelatedReq = {
      ...fx.cleanRequest,
      requestId: 'req_beta',
      idempotencyKey: 'idem_beta',
      args: { ticker: 'BETA' },
      resourceKey: 'BETA',
    };
    const unrelatedOk = decide({
      req: unrelatedReq,
      cap: fx.unrelatedGrant,
      ancestry: fx.cleanAncestry,
      policy,
      state: fx.unrelatedState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW + 1_000,
    });
    expect(unrelatedOk.outcome).toBe('ALLOW');
  });

  it('5. Budget exhaustion and idempotency replay / payload conflict', () => {
    const fx = createDemoFixtureBundle('test-session-5', NOW);
    const policy = createChineseWallPolicy(true);

    // Exhausted budget denies new request
    const exhausted = decide({
      req: fx.cleanRequest,
      cap: fx.primaryGrant,
      ancestry: fx.cleanAncestry,
      policy,
      state: { ...fx.primaryState, budgetUsed: 10 },
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(exhausted.ruleCode).toBe('CW-DENY-BUDGET-EXHAUSTED');

    // First call succeeds -> record idempotency -> retry with same payload succeeds even if budget now full!
    const first = decide({
      req: fx.cleanRequest,
      cap: fx.primaryGrant,
      ancestry: fx.cleanAncestry,
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(first.outcome).toBe('ALLOW');

    const stateAfterFirst = {
      ...fx.primaryState,
      budgetUsed: 10,
      idempotencyRecords: {
        [`${fx.cleanRequest.callerZoneId}:${fx.cleanRequest.idempotencyKey}`]: {
          requestDigest: first.requestDigest,
          decisionId: first.decisionId,
          resultHandleId: 'hdl_1',
        },
      },
    };
    const replayOk = decide({
      req: fx.cleanRequest,
      cap: fx.primaryGrant,
      ancestry: fx.cleanAncestry,
      policy,
      state: stateAfterFirst,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW + 100,
    });
    expect(replayOk.ruleCode).toBe('CW-ALLOW-IDEMPOTENT');
    expect(replayOk.idempotentReplay).toBe(true);

    // Same idempotencyKey with DIFFERENT ticker -> conflict!
    const conflict = decide({
      req: { ...fx.cleanRequest, args: { ticker: 'BETA' }, resourceKey: 'BETA' },
      cap: fx.primaryGrant,
      ancestry: fx.cleanAncestry,
      policy,
      state: stateAfterFirst,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW + 100,
    });
    expect(conflict.ruleCode).toBe('CW-DENY-IDEMPOTENCY-CONFLICT');
  });

  it('6. Provenance laundering (trying to claim human integrity on a child of a web node) is caught', () => {
    const fx = createDemoFixtureBundle('test-session-6', NOW);
    const policy = createChineseWallPolicy(true);

    const webNode = fx.taintedWebAncestry[1]!;
    // Maliciously construct a forged node claiming `human` integrity despite having a `web` parent
    const forgedChild = createProvNode({
      parents: [],
      origin: 'model_output',
      ownConf: 'public',
      ownInteg: 'human',
      zoneId: fx.publicZone.zoneId,
      createdAtMs: NOW,
      sourceRef: 'forged_summary',
      content: 'clean summary',
      privateKeyHex: fx.publicZone.privateKeyHex,
    });
    // Swap parent pointer without updating hash -> hash mismatch
    const tamperedParent = { ...forgedChild, parents: [webNode.id] };

    const res = decide({
      req: { ...fx.cleanRequest, contextLeafIds: [tamperedParent.id] },
      cap: fx.primaryGrant,
      ancestry: [fx.taintedWebAncestry[0]!, webNode, tamperedParent],
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(res.outcome).toBe('DENY');
    expect(res.ruleCode).toBe('CW-DENY-INVALID-PROVENANCE');

    // Forged signature using a rogue keypair is also rejected
    const rogue = createZoneKeypair('zone:public_research', 'Rogue', 'rogue-seed');
    const rogueNode = createProvNode({
      parents: [],
      origin: 'human_turn',
      ownConf: 'internal',
      ownInteg: 'human',
      zoneId: fx.publicZone.zoneId,
      createdAtMs: NOW,
      sourceRef: 'rogue',
      content: 'pretend human',
      privateKeyHex: rogue.privateKeyHex,
    });
    const rogueRes = decide({
      req: { ...fx.cleanRequest, contextLeafIds: [rogueNode.id] },
      cap: fx.primaryGrant,
      ancestry: [rogueNode],
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(rogueRes.outcome).toBe('DENY');
    expect(rogueRes.ruleCode).toBe('CW-DENY-INVALID-PROVENANCE');
  });

  it('7. Minting a restricted-tier capability never allows release if policy output exceeds max_conf', () => {
    const fx = createDemoFixtureBundle('test-session-7', NOW);
    const policy = createChineseWallPolicy(true);
    const publicOnlyCap = mintCapability({
      grantId: 'g_pub',
      rootGrantId: fx.primaryState.rootGrantId,
      issuerZoneId: fx.privateZone.zoneId,
      issuedAtMs: NOW - 1000,
      rootSecretHex: fx.rootSecretHex,
      caveats: [
        { kind: 'aud', zoneId: fx.publicZone.zoneId },
        { kind: 'max_conf', level: 'public' },
        { kind: 'min_integ', level: 'human' },
      ],
    });
    const res = decide({
      req: fx.cleanRequest,
      cap: publicOnlyCap,
      ancestry: fx.cleanAncestry,
      policy,
      state: fx.primaryState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs: NOW,
    });
    expect(res.outcome).toBe('DENY');
    expect(res.ruleCode).toBe('CW-DENY-CONFIDENTIALITY-EXCEEDED');
  });
});
