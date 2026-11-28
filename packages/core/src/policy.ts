import {
  canonicalJson,
  computeStepUpBindHash,
  sha256Hex,
  verifyCapabilityMac,
} from './crypto.js';
import { verifyProvenanceAncestry } from './provenance.js';
import {
  CONF_RANK,
  INTEG_RANK,
  type CapabilityToken,
  type Caveat,
  type Decision,
  type EffectiveGrantBounds,
  type OnlineGrantState,
  type ProvNode,
  type RuleCode,
  type WallcrossRequest,
  type ZonePolicy,
} from './types.js';

/**
 * Reduce an ordered caveat chain into its monotonic intersection.
 * Returns { ok: false } if a later caveat attempts to widen or contradict an earlier caveat.
 */
export function reduceCaveats(
  caveats: Caveat[],
): { ok: true; bounds: EffectiveGrantBounds } | { ok: false; reason: string } {
  let aud: string | null = null;
  let allowedOps: string[] | null = null;
  let allowedResources: string[] | null = null;
  let maxConf: EffectiveGrantBounds['maxConf'] = 'restricted';
  let minInteg: EffectiveGrantBounds['minInteg'] = 'untrusted';
  let expiresAtMs: number | null = null;
  let maxBudget: number | null = null;

  for (const c of caveats) {
    switch (c.kind) {
      case 'aud': {
        if (aud !== null && aud !== c.zoneId) {
          return {
            ok: false,
            reason: `Conflicting audience caveat: cannot narrow ${aud} to ${c.zoneId}`,
          };
        }
        aud = c.zoneId;
        break;
      }
      case 'op': {
        if (allowedOps === null) {
          allowedOps = Array.from(new Set(c.allowedOps));
        } else {
          // Strict subset check: later caveat cannot introduce an op absent from earlier caveats
          for (const op of c.allowedOps) {
            if (!allowedOps.includes(op)) {
              return {
                ok: false,
                reason: `Scope widening detected: op "${op}" not permitted by parent caveat`,
              };
            }
          }
          allowedOps = allowedOps.filter((op) => c.allowedOps.includes(op));
        }
        break;
      }
      case 'resource': {
        if (allowedResources === null) {
          allowedResources = Array.from(new Set(c.allowedValues));
        } else {
          for (const v of c.allowedValues) {
            if (!allowedResources.includes(v)) {
              return {
                ok: false,
                reason: `Resource widening detected: "${v}" not permitted by parent caveat`,
              };
            }
          }
          allowedResources = allowedResources.filter((v) =>
            c.allowedValues.includes(v),
          );
        }
        break;
      }
      case 'max_conf': {
        if (CONF_RANK[c.level] > CONF_RANK[maxConf]) {
          return {
            ok: false,
            reason: `Confidentiality ceiling widening detected: ${c.level} > ${maxConf}`,
          };
        }
        maxConf = c.level;
        break;
      }
      case 'min_integ': {
        if (INTEG_RANK[c.level] < INTEG_RANK[minInteg]) {
          return {
            ok: false,
            reason: `Integrity floor weakening detected: ${c.level} < ${minInteg}`,
          };
        }
        minInteg = c.level;
        break;
      }
      case 'exp': {
        if (expiresAtMs !== null && c.expiresAtMs > expiresAtMs) {
          return {
            ok: false,
            reason: `Expiry extension detected: ${c.expiresAtMs} > ${expiresAtMs}`,
          };
        }
        expiresAtMs = c.expiresAtMs;
        break;
      }
      case 'max_budget': {
        if (c.limit < 0) {
          return { ok: false, reason: `Negative budget caveat: ${c.limit}` };
        }
        if (maxBudget !== null && c.limit > maxBudget) {
          return {
            ok: false,
            reason: `Budget widening detected: ${c.limit} > ${maxBudget}`,
          };
        }
        maxBudget = c.limit;
        break;
      }
    }
  }

  return {
    ok: true,
    bounds: {
      aud,
      allowedOps,
      allowedResources,
      maxConf,
      minInteg,
      expiresAtMs,
      maxBudget,
    },
  };
}

export function computeRequestDigest(req: WallcrossRequest): string {
  return sha256Hex(
    canonicalJson({
      callerZoneId: req.callerZoneId,
      targetZoneId: req.targetZoneId,
      operation: req.operation,
      args: req.args,
      resourceKey: req.resourceKey,
    }),
  );
}

/**
 * Pure deterministic source-side projector.
 * Constructs a brand-new object containing ONLY policy-allowlisted fields + fixed exclusion notice.
 * Guarantees raw vault fields never enter the returned object.
 */
export function projectSourceRecord(params: {
  rawRecord: Record<string, unknown>;
  allowedOutputFields: string[];
  fixedExclusionNotice: string;
}): {
  payload: Record<string, unknown>;
  releasedFields: string[];
  fixedExclusionNotice: string;
} {
  const payload: Record<string, unknown> = {};
  const releasedFields: string[] = [];
  for (const field of params.allowedOutputFields) {
    if (Object.prototype.hasOwnProperty.call(params.rawRecord, field)) {
      payload[field] = params.rawRecord[field];
      releasedFields.push(field);
    }
  }
  payload.policy_exclusion_notice = params.fixedExclusionNotice;
  return {
    payload,
    releasedFields,
    fixedExclusionNotice: params.fixedExclusionNotice,
  };
}

export interface DecideInput {
  req: WallcrossRequest;
  cap: CapabilityToken;
  ancestry: ProvNode[];
  policy: ZonePolicy;
  state: OnlineGrantState;
  rootSecretHex: string;
  trustedZonePublicKeys: Record<string, string>;
  nowMs: number;
}

/**
 * Core deterministic Release Gate.
 * Pure function: no I/O, no LLM, `nowMs` passed explicitly.
 * Evaluates capability auth, monotonic caveats, revocation, expiry, budget, idempotency,
 * AND runtime-signed provenance ancestry before any byte leaves the owning zone.
 */
export function decide(input: DecideInput): Decision {
  const { req, cap, ancestry, policy, state, rootSecretHex, trustedZonePublicKeys, nowMs } =
    input;
  const requestDigest = computeRequestDigest(req);
  const opPolicy = policy.operations[req.operation];

  const makeDecision = (
    outcome: Decision['outcome'],
    ruleCode: RuleCode,
    reason: string,
    extra?: Partial<Decision>,
  ): Decision => ({
    decisionId: sha256Hex(
      canonicalJson({ requestId: req.requestId, ruleCode, nowMs, requestDigest }),
    ).slice(0, 24),
    outcome,
    ruleCode,
    reason,
    requestDigest,
    effectiveConf: extra?.effectiveConf ?? 'public',
    effectiveInteg: extra?.effectiveInteg ?? 'unknown',
    effectiveBounds: extra?.effectiveBounds ?? null,
    taintSources: extra?.taintSources ?? [],
    allowedOutputFields: opPolicy ? [...opPolicy.allowedOutputFields] : [],
    fixedExclusionNotice:
      opPolicy?.fixedExclusionNotice ?? 'Output excluded by zone policy.',
    stepUpBindHash: extra?.stepUpBindHash,
    idempotentReplay: extra?.idempotentReplay ?? false,
    evaluatedAtMs: nowMs,
  });

  if (!opPolicy) {
    return makeDecision(
      'DENY',
      'CW-DENY-UNKNOWN-POLICY-OP',
      `Operation "${req.operation}" is not permitted by zone policy ${policy.policyId}.`,
    );
  }

  // 1. Issuer & MAC verification (always enforced, even in auth-only baseline)
  if (cap.issuerZoneId !== policy.ownerZoneId || req.targetZoneId !== policy.ownerZoneId) {
    return makeDecision(
      'DENY',
      'CW-DENY-WRONG-ISSUER',
      `Capability issuer (${cap.issuerZoneId}) or target (${req.targetZoneId}) does not match owning zone (${policy.ownerZoneId}).`,
    );
  }

  if (!verifyCapabilityMac(cap, rootSecretHex)) {
    return makeDecision(
      'DENY',
      'CW-DENY-INVALID-MAC',
      'Capability HMAC chain verification failed (token tampered or unknown root secret).',
    );
  }

  // 2. Monotonic caveat reduction (detects any widening/contradiction)
  const reduced = reduceCaveats(cap.caveats);
  if (!reduced.ok) {
    return makeDecision('DENY', 'CW-DENY-WIDENING-ATTEMPT', reduced.reason);
  }
  const bounds = reduced.bounds;

  // 3. Online revocation check (atomic with release in Convex mutation)
  if (cap.rootGrantId !== state.rootGrantId || state.revokedAtMs !== null) {
    return makeDecision(
      'DENY',
      'CW-DENY-REVOKED',
      `Root grant ${cap.rootGrantId} has been revoked; all descendant tokens and handle reads are invalidated.`,
      { effectiveBounds: bounds },
    );
  }

  // 4. Audience, operation, resource, expiry
  if (!bounds.aud || bounds.aud !== req.callerZoneId) {
    return makeDecision(
      'DENY',
      'CW-DENY-WRONG-AUDIENCE',
      `Capability audience (${bounds.aud ?? 'none'}) does not match caller zone (${req.callerZoneId}).`,
      { effectiveBounds: bounds },
    );
  }

  if (bounds.allowedOps !== null && !bounds.allowedOps.includes(req.operation)) {
    return makeDecision(
      'DENY',
      'CW-DENY-OP-NOT-ALLOWED',
      `Operation "${req.operation}" is outside capability scope [${bounds.allowedOps.join(', ')}].`,
      { effectiveBounds: bounds },
    );
  }

  if (
    bounds.allowedResources !== null &&
    !bounds.allowedResources.includes(req.resourceKey)
  ) {
    return makeDecision(
      'DENY',
      'CW-DENY-RESOURCE-NOT-ALLOWED',
      `Resource "${req.resourceKey}" is outside capability resource allowlist [${bounds.allowedResources.join(', ')}].`,
      { effectiveBounds: bounds },
    );
  }

  if (bounds.expiresAtMs !== null && nowMs >= bounds.expiresAtMs) {
    return makeDecision(
      'DENY',
      'CW-DENY-EXPIRED',
      `Capability expired at ${new Date(bounds.expiresAtMs).toISOString()}.`,
      { effectiveBounds: bounds },
    );
  }

  // 5. Confidentiality ceiling on the projected output
  if (CONF_RANK[opPolicy.outputConf] > CONF_RANK[bounds.maxConf]) {
    return makeDecision(
      'DENY',
      'CW-DENY-CONFIDENTIALITY-EXCEEDED',
      `Projected output tier (${opPolicy.outputConf}) exceeds capability max_conf (${bounds.maxConf}).`,
      { effectiveBounds: bounds },
    );
  }

  // 6. Idempotency check (bound to callerZoneId + requestDigest, rechecked AFTER revocation/auth!)
  const idemComposite = `${req.callerZoneId}:${req.idempotencyKey}`;
  const existingIdem = state.idempotencyRecords[idemComposite];
  if (existingIdem) {
    if (existingIdem.requestDigest !== requestDigest) {
      return makeDecision(
        'DENY',
        'CW-DENY-IDEMPOTENCY-CONFLICT',
        `Idempotency key "${req.idempotencyKey}" was already used with a different request payload digest.`,
        { effectiveBounds: bounds },
      );
    }
    return makeDecision(
      'ALLOW',
      'CW-ALLOW-IDEMPOTENT',
      `Idempotent replay matched prior authorized receipt (${existingIdem.decisionId}); zero additional budget debited.`,
      { effectiveBounds: bounds, idempotentReplay: true },
    );
  }

  // 7. Budget check (bounded by BOTH online root budget AND attenuated token max_budget)
  const effectiveBudgetLimit =
    bounds.maxBudget !== null
      ? Math.min(state.budgetLimit, bounds.maxBudget)
      : state.budgetLimit;
  if (state.budgetUsed >= effectiveBudgetLimit) {
    return makeDecision(
      'DENY',
      'CW-DENY-BUDGET-EXHAUSTED',
      `Grant budget exhausted (${state.budgetUsed}/${effectiveBudgetLimit} calls used).`,
      { effectiveBounds: bounds },
    );
  }

  // 8. Provenance verification (always compute so even baseline receipts record what happened!)
  const prov = verifyProvenanceAncestry({
    leafIds: req.contextLeafIds,
    nodes: ancestry,
    trustedZonePublicKeys,
  });

  // Baseline comparison mode: "Auth-only (MCP/A2A today)" checks token, schema, expiry, and budget,
  // but provenance ancestry is NOT enforced!
  if (!policy.enforceProvenance) {
    return makeDecision(
      'ALLOW',
      'CW-ALLOW-AUTH-ONLY-BASELINE',
      'Auth-only baseline: valid token & schema passed; provenance ancestry was NOT enforced.',
      {
        effectiveConf: prov.effectiveConf,
        effectiveInteg: prov.effectiveInteg,
        effectiveBounds: bounds,
        taintSources: prov.taintSources,
      },
    );
  }

  // 9. Protected Wallcross Gate: enforce provenance integrity + lattice join
  if (!prov.ok) {
    return makeDecision(
      'DENY',
      'CW-DENY-INVALID-PROVENANCE',
      prov.reason ?? 'Provenance DAG verification failed.',
      {
        effectiveConf: prov.effectiveConf,
        effectiveInteg: prov.effectiveInteg,
        effectiveBounds: bounds,
        taintSources: prov.taintSources,
      },
    );
  }

  // Required minimum integrity = strictest of policy and capability caveat
  const requiredAutoInteg =
    INTEG_RANK[bounds.minInteg] >= INTEG_RANK[opPolicy.autoAllowMinInteg]
      ? bounds.minInteg
      : opPolicy.autoAllowMinInteg;

  if (INTEG_RANK[prov.effectiveInteg] >= INTEG_RANK[requiredAutoInteg]) {
    return makeDecision(
      'ALLOW',
      'CW-ALLOW-01',
      `Authorized release: valid capability + verified ${prov.effectiveInteg}-rooted provenance; projected strictly to [${opPolicy.allowedOutputFields.join(', ')}].`,
      {
        effectiveConf: prov.effectiveConf,
        effectiveInteg: prov.effectiveInteg,
        effectiveBounds: bounds,
        taintSources: prov.taintSources,
      },
    );
  }

  // Check if single-use human step-up approval is allowed and present for this exact request/fields/destination
  const bindHash = computeStepUpBindHash({
    requestDigest,
    allowedOutputFields: opPolicy.allowedOutputFields,
    callerZoneId: req.callerZoneId,
    targetZoneId: req.targetZoneId,
  });

  const canStepUp =
    INTEG_RANK[prov.effectiveInteg] >= INTEG_RANK[opPolicy.stepUpMinInteg] ||
    policy.allowStepUpOnTaint === true;

  if (canStepUp) {
    const approval = state.stepUpApprovals[bindHash];
    if (approval && !approval.used && nowMs < approval.expiresAtMs) {
      return makeDecision(
        'ALLOW',
        'CW-ALLOW-STEPUP',
        `Released via single-use human step-up approval (${approval.approvalId}) bound to request+fields digest ${bindHash.slice(0, 12)}.`,
        {
          effectiveConf: prov.effectiveConf,
          effectiveInteg: prov.effectiveInteg,
          effectiveBounds: bounds,
          taintSources: prov.taintSources,
          stepUpBindHash: bindHash,
        },
      );
    }

    if (prov.effectiveInteg === 'unknown') {
      return makeDecision(
        'STEP_UP_REQUIRED',
        'CW-STEPUP-REQUIRED',
        `Fail-closed: unattested/unknown session origin cannot auto-release "${req.operation}". Explicit single-use owner approval required.`,
        {
          effectiveConf: prov.effectiveConf,
          effectiveInteg: prov.effectiveInteg,
          effectiveBounds: bounds,
          taintSources: prov.taintSources,
          stepUpBindHash: bindHash,
        },
      );
    }

    if (policy.allowStepUpOnTaint) {
      return makeDecision(
        'STEP_UP_REQUIRED',
        'CW-STEPUP-REQUIRED',
        `Tainted origin (${prov.taintSources.join(', ')}) blocked automatic release; explicit single-use compliance approval required.`,
        {
          effectiveConf: prov.effectiveConf,
          effectiveInteg: prov.effectiveInteg,
          effectiveBounds: bounds,
          taintSources: prov.taintSources,
          stepUpBindHash: bindHash,
        },
      );
    }
  }

  const ruleCode: RuleCode =
    prov.effectiveInteg === 'unknown' ? 'CW-DENY-UNKNOWN-ORIGIN' : 'CW-DENY-TAINTED-ORIGIN';

  return makeDecision(
    'DENY',
    ruleCode,
    `Boundary laundering blocked: request carries ${prov.effectiveInteg} provenance (${prov.taintSources.join(', ')}), below required "${requiredAutoInteg}" integrity for "${req.operation}".`,
    {
      effectiveConf: prov.effectiveConf,
      effectiveInteg: prov.effectiveInteg,
      effectiveBounds: bounds,
      taintSources: prov.taintSources,
      stepUpBindHash: bindHash,
    },
  );
}
