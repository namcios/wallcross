import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import {
  createChineseWallPolicy,
  createDemoFixtureBundle,
  decide,
  projectSourceRecord,
  signEd25519Hex,
  SYNTHETIC_PRIVATE_MA_VAULT,
  SYNTHETIC_WORK_CALENDAR_VAULT,
  type CapabilityToken,
  type DecisionReceipt,
  type OnlineGrantState,
  type ProvNode,
  type WallcrossRequest,
} from '../../../packages/core/src/index';

/**
 * Initialize isolated grants for an anonymous judge session.
 */
export const initSession = mutation({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const existing = await ctx.db
      .query('grants')
      .withIndex('by_session', (q) => q.eq('sessionId', sessionId))
      .collect();
    if (existing.length > 0) {
      return { ok: true, alreadyInitialized: true };
    }
    const nowMs = Date.now();
    const fx = createDemoFixtureBundle(sessionId, nowMs);

    await ctx.db.insert('grants', {
      sessionId,
      rootGrantId: fx.primaryGrant.rootGrantId,
      grantId: fx.primaryGrant.grantId,
      label: 'Primary M&A Restricted-List Grant (ACME / BETA / NOVA)',
      tokenJson: JSON.stringify(fx.primaryGrant),
      revokedAtMs: null,
      budgetUsed: 0,
      budgetLimit: fx.primaryState.budgetLimit,
      createdAtMs: nowMs,
    });

    await ctx.db.insert('grants', {
      sessionId,
      rootGrantId: fx.unrelatedGrant.rootGrantId,
      grantId: fx.unrelatedGrant.grantId,
      label: 'Unrelated Public-Coverage Grant (BETA / NOVA only)',
      tokenJson: JSON.stringify(fx.unrelatedGrant),
      revokedAtMs: null,
      budgetUsed: 0,
      budgetLimit: fx.unrelatedState.budgetLimit,
      createdAtMs: nowMs,
    });

    return { ok: true, alreadyInitialized: false };
  },
});

/**
 * Serializable OCC transaction: evaluates capability + revocation + budget + idempotency +
 * provenance together, commits budget debit & receipt atomically, and issues a projected Result Handle.
 */
export const evaluateRelease = mutation({
  args: {
    sessionId: v.string(),
    rootGrantId: v.string(),
    enforceProvenance: v.boolean(),
    requestJson: v.string(),
    tokenJson: v.string(),
    ancestryJson: v.string(),
  },
  handler: async (ctx, args) => {
    const nowMs = Date.now();
    const fx = createDemoFixtureBundle(args.sessionId, nowMs);
    const req = JSON.parse(args.requestJson) as WallcrossRequest;
    const cap = JSON.parse(args.tokenJson) as CapabilityToken;
    const ancestry = JSON.parse(args.ancestryJson) as ProvNode[];

    const grantRow = await ctx.db
      .query('grants')
      .withIndex('by_session_root', (q) =>
        q.eq('sessionId', args.sessionId).eq('rootGrantId', args.rootGrantId),
      )
      .first();

    const idemRows = await ctx.db
      .query('idempotency')
      .withIndex('by_session_root_key', (q) =>
        q
          .eq('sessionId', args.sessionId)
          .eq('rootGrantId', args.rootGrantId)
          .eq('compositeKey', `${req.callerZoneId}:${req.idempotencyKey}`),
      )
      .collect();

    const approvalRows = await ctx.db
      .query('stepUpApprovals')
      .withIndex('by_session_bind', (q) => q.eq('sessionId', args.sessionId))
      .collect();

    const state: OnlineGrantState = {
      rootGrantId: grantRow?.rootGrantId ?? args.rootGrantId,
      revokedAtMs: grantRow ? grantRow.revokedAtMs : nowMs,
      budgetUsed: grantRow?.budgetUsed ?? 0,
      budgetLimit: grantRow?.budgetLimit ?? 0,
      idempotencyRecords: Object.fromEntries(
        idemRows.map((r) => [
          r.compositeKey,
          {
            requestDigest: r.requestDigest,
            decisionId: r.decisionId,
            resultHandleId: r.resultHandleId,
          },
        ]),
      ),
      stepUpApprovals: Object.fromEntries(
        approvalRows
          .filter((a) => a.rootGrantId === args.rootGrantId)
          .map((a) => [
            a.bindHash,
            {
              approvalId: a.approvalId,
              bindHash: a.bindHash,
              approverId: a.approverId,
              approvedAtMs: a.approvedAtMs,
              expiresAtMs: a.expiresAtMs,
              used: a.used,
            },
          ]),
      ),
    };

    const policy = createChineseWallPolicy(args.enforceProvenance);
    const decision = decide({
      req,
      cap,
      ancestry,
      policy,
      state,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs,
    });

    let resultHandleId: string | null = null;
    let projectedPayload: Record<string, unknown> | null = null;
    let releasedFields: string[] = [];

    if (decision.outcome === 'ALLOW') {
      if (decision.idempotentReplay && idemRows[0]?.resultHandleId) {
        resultHandleId = idemRows[0].resultHandleId;
        const hdl = await ctx.db
          .query('resultHandles')
          .withIndex('by_session_handle', (q) =>
            q.eq('sessionId', args.sessionId).eq('handleId', resultHandleId!),
          )
          .first();
        if (hdl) {
          projectedPayload = JSON.parse(hdl.payloadJson);
          releasedFields = decision.allowedOutputFields;
        }
      } else {
        // Source-side projection BEFORE bytes leave Private M&A Zone!
        const rawSource =
          req.operation === 'calendar.check_availability'
            ? (SYNTHETIC_WORK_CALENDAR_VAULT[req.resourceKey] as unknown as Record<
                string,
                unknown
              >)
            : (SYNTHETIC_PRIVATE_MA_VAULT[req.resourceKey] as unknown as Record<
                string,
                unknown
              >);

        const projected = projectSourceRecord({
          rawRecord: rawSource ?? { ticker: req.resourceKey, restricted: false },
          allowedOutputFields: decision.allowedOutputFields,
          fixedExclusionNotice: decision.fixedExclusionNotice,
        });
        projectedPayload = projected.payload;
        releasedFields = projected.releasedFields;
        resultHandleId = `hdl_${decision.decisionId.slice(0, 12)}`;

        await ctx.db.insert('resultHandles', {
          sessionId: args.sessionId,
          handleId: resultHandleId,
          rootGrantId: cap.rootGrantId,
          grantId: cap.grantId,
          callerZoneId: req.callerZoneId,
          targetZoneId: req.targetZoneId,
          operation: req.operation,
          resourceKey: req.resourceKey,
          payloadJson: JSON.stringify(projected.payload),
          fixedExclusionNotice: projected.fixedExclusionNotice,
          createdAtMs: nowMs,
        });

        // Atomic budget debit + idempotency commit in same serializable mutation
        if (grantRow) {
          await ctx.db.patch(grantRow._id, {
            budgetUsed: grantRow.budgetUsed + 1,
          });
        }
        await ctx.db.insert('idempotency', {
          sessionId: args.sessionId,
          rootGrantId: cap.rootGrantId,
          compositeKey: `${req.callerZoneId}:${req.idempotencyKey}`,
          requestDigest: decision.requestDigest,
          decisionId: decision.decisionId,
          resultHandleId,
          createdAtMs: nowMs,
        });

        // Mark single-use step-up approval consumed
        if (decision.ruleCode === 'CW-ALLOW-STEPUP' && decision.stepUpBindHash) {
          const usedAppr = approvalRows.find(
            (a) => a.bindHash === decision.stepUpBindHash && !a.used,
          );
          if (usedAppr) {
            await ctx.db.patch(usedAppr._id, { used: true });
          }
        }
      }
    }

    const receiptId = `rcpt_${decision.decisionId.slice(0, 12)}`;
    const receiptBody = {
      receiptId,
      sessionId: args.sessionId,
      requestId: req.requestId,
      idempotencyKey: req.idempotencyKey,
      callerZoneId: req.callerZoneId,
      targetZoneId: req.targetZoneId,
      grantId: cap.grantId,
      rootGrantId: cap.rootGrantId,
      operation: req.operation,
      resourceKey: req.resourceKey,
      mode: args.enforceProvenance ? ('protected' as const) : ('auth_only_baseline' as const),
      outcome: decision.outcome,
      ruleCode: decision.ruleCode,
      reason: decision.reason,
      effectiveInteg: decision.effectiveInteg,
      effectiveConf: decision.effectiveConf,
      taintSources: decision.taintSources,
      provenanceHeadIds: req.contextLeafIds,
      requestDigest: decision.requestDigest,
      policyVersion: policy.policyVersion,
      projectedFieldsReleased: releasedFields,
      fixedExclusionNotice: decision.fixedExclusionNotice,
      resultHandleId,
      stepUpBindHash: decision.stepUpBindHash,
      evaluatedAtMs: nowMs,
    };

    const receipt: DecisionReceipt = {
      ...receiptBody,
      zoneSignatureHex: signEd25519Hex(
        JSON.stringify(receiptBody),
        fx.privateZone.privateKeyHex,
      ),
    };

    await ctx.db.insert('receipts', {
      sessionId: args.sessionId,
      receiptId,
      receiptJson: JSON.stringify(receipt),
      evaluatedAtMs: nowMs,
    });

    return { receipt, projectedPayload };
  },
});

export const approveStepUp = mutation({
  args: {
    sessionId: v.string(),
    rootGrantId: v.string(),
    bindHash: v.string(),
    approverId: v.string(),
  },
  handler: async (ctx, args) => {
    const nowMs = Date.now();
    const approvalId = `appr_${nowMs.toString(36)}`;
    await ctx.db.insert('stepUpApprovals', {
      sessionId: args.sessionId,
      rootGrantId: args.rootGrantId,
      approvalId,
      bindHash: args.bindHash,
      approverId: args.approverId,
      approvedAtMs: nowMs,
      expiresAtMs: nowMs + 10 * 60 * 1000,
      used: false,
    });
    return { approvalId, bindHash: args.bindHash };
  },
});

export const revokeGrant = mutation({
  args: {
    sessionId: v.string(),
    rootGrantId: v.string(),
  },
  handler: async (ctx, { sessionId, rootGrantId }) => {
    const nowMs = Date.now();
    const grant = await ctx.db
      .query('grants')
      .withIndex('by_session_root', (q) =>
        q.eq('sessionId', sessionId).eq('rootGrantId', rootGrantId),
      )
      .first();
    if (!grant) return { ok: false, reason: 'Grant not found in session' };
    await ctx.db.patch(grant._id, { revokedAtMs: nowMs });
    return { ok: true, rootGrantId, revokedAtMs: nowMs };
  },
});

export const reopenHandle = query({
  args: {
    sessionId: v.string(),
    handleId: v.string(),
  },
  handler: async (ctx, { sessionId, handleId }) => {
    const handle = await ctx.db
      .query('resultHandles')
      .withIndex('by_session_handle', (q) =>
        q.eq('sessionId', sessionId).eq('handleId', handleId),
      )
      .first();
    if (!handle) {
      return { ok: false, ruleCode: 'CW-DENY-HANDLE-NOT-FOUND', payload: null };
    }
    const grant = await ctx.db
      .query('grants')
      .withIndex('by_session_root', (q) =>
        q.eq('sessionId', sessionId).eq('rootGrantId', handle.rootGrantId),
      )
      .first();
    if (!grant || grant.revokedAtMs !== null) {
      return {
        ok: false,
        ruleCode: 'CW-DENY-REVOKED',
        reason: `Fresh server read denied: root grant ${handle.rootGrantId} was revoked.`,
        payload: null,
      };
    }
    return {
      ok: true,
      ruleCode: 'CW-ALLOW-HANDLE-READ',
      payload: JSON.parse(handle.payloadJson),
      fixedExclusionNotice: handle.fixedExclusionNotice,
    };
  },
});

export const getSessionSnapshot = query({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const grants = await ctx.db
      .query('grants')
      .withIndex('by_session', (q) => q.eq('sessionId', sessionId))
      .collect();
    const receipts = await ctx.db
      .query('receipts')
      .withIndex('by_session_time', (q) => q.eq('sessionId', sessionId))
      .order('desc')
      .take(50);
    const handles = await ctx.db
      .query('resultHandles')
      .withIndex('by_session', (q) => q.eq('sessionId', sessionId))
      .collect();

    return {
      grants: grants.map((g) => ({
        rootGrantId: g.rootGrantId,
        grantId: g.grantId,
        label: g.label,
        revokedAtMs: g.revokedAtMs,
        budgetUsed: g.budgetUsed,
        budgetLimit: g.budgetLimit,
        token: JSON.parse(g.tokenJson) as CapabilityToken,
      })),
      receipts: receipts.map((r) => JSON.parse(r.receiptJson) as DecisionReceipt),
      handles: handles.map((h) => ({
        handleId: h.handleId,
        rootGrantId: h.rootGrantId,
        operation: h.operation,
        resourceKey: h.resourceKey,
        createdAtMs: h.createdAtMs,
      })),
    };
  },
});
