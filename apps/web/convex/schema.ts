import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

/**
 * Convex serializable OCC schema for Wallcross.
 * Isolates every anonymous judge session by `sessionId` so two simultaneous judges
 * cannot inspect or revoke each other's grants, handles, or decision receipts.
 */
export default defineSchema({
  grants: defineTable({
    sessionId: v.string(),
    rootGrantId: v.string(),
    grantId: v.string(),
    label: v.string(),
    tokenJson: v.string(),
    revokedAtMs: v.union(v.number(), v.null()),
    budgetUsed: v.number(),
    budgetLimit: v.number(),
    createdAtMs: v.number(),
  })
    .index('by_session', ['sessionId'])
    .index('by_session_root', ['sessionId', 'rootGrantId']),

  idempotency: defineTable({
    sessionId: v.string(),
    rootGrantId: v.string(),
    compositeKey: v.string(), // `${callerZoneId}:${idempotencyKey}`
    requestDigest: v.string(),
    decisionId: v.string(),
    resultHandleId: v.union(v.string(), v.null()),
    createdAtMs: v.number(),
  }).index('by_session_root_key', ['sessionId', 'rootGrantId', 'compositeKey']),

  stepUpApprovals: defineTable({
    sessionId: v.string(),
    rootGrantId: v.string(),
    approvalId: v.string(),
    bindHash: v.string(),
    approverId: v.string(),
    approvedAtMs: v.number(),
    expiresAtMs: v.number(),
    used: v.boolean(),
  }).index('by_session_bind', ['sessionId', 'bindHash']),

  resultHandles: defineTable({
    sessionId: v.string(),
    handleId: v.string(),
    rootGrantId: v.string(),
    grantId: v.string(),
    callerZoneId: v.string(),
    targetZoneId: v.string(),
    operation: v.string(),
    resourceKey: v.string(),
    payloadJson: v.string(),
    fixedExclusionNotice: v.string(),
    createdAtMs: v.number(),
  })
    .index('by_session', ['sessionId'])
    .index('by_session_handle', ['sessionId', 'handleId']),

  receipts: defineTable({
    sessionId: v.string(),
    receiptId: v.string(),
    receiptJson: v.string(),
    evaluatedAtMs: v.number(),
  }).index('by_session_time', ['sessionId', 'evaluatedAtMs']),
});
