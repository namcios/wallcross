/**
 * @wallcross/core — Pure deterministic types for Cross-Zone Provenance Release Gates.
 * Zero Next.js, Convex, MCP, or LLM SDK dependencies.
 */

export type Confidentiality = 'public' | 'internal' | 'confidential' | 'restricted';
export type Integrity = 'human' | 'zone' | 'unknown' | 'untrusted';

export const CONF_RANK: Record<Confidentiality, number> = {
  public: 0,
  internal: 1,
  confidential: 2,
  restricted: 3,
};

export const INTEG_RANK: Record<Integrity, number> = {
  untrusted: 0,
  unknown: 1,
  zone: 2,
  human: 3,
};

export type ProvenanceOrigin =
  | 'human_turn'
  | 'resolver'
  | 'web'
  | 'peer_message'
  | 'model_output'
  | 'unattested_session';

export interface ZoneIdentity {
  zoneId: string;
  label: string;
  publicKeyHex: string;
}

export interface ZoneKeypair extends ZoneIdentity {
  privateKeyHex: string;
}

/**
 * Hash-linked provenance DAG node signed by the runtime adapter (never self-reported by an LLM).
 */
export interface ProvNodePayload {
  parents: string[];
  origin: ProvenanceOrigin;
  conf: Confidentiality;
  integ: Integrity;
  zoneId: string;
  createdAtMs: number;
  sourceRef: string;
  contentDigest: string;
}

export interface ProvNode extends ProvNodePayload {
  /** sha256(canonicalJson(payload)) */
  id: string;
  /** Ed25519 signature over `id` by the zone's runtime private key */
  sig: string;
}

/**
 * Offline-attenuable macaroon-style caveat. Each caveat can ONLY narrow authority.
 */
export type Caveat =
  | { kind: 'aud'; zoneId: string }
  | { kind: 'op'; allowedOps: string[] }
  | { kind: 'resource'; allowedValues: string[] }
  | { kind: 'max_conf'; level: Confidentiality }
  | { kind: 'min_integ'; level: Integrity }
  | { kind: 'exp'; expiresAtMs: number }
  | { kind: 'max_budget'; limit: number };

export interface CapabilityToken {
  grantId: string;
  rootGrantId: string;
  issuerZoneId: string;
  issuedAtMs: number;
  caveats: Caveat[];
  /** Iterative HMAC-SHA256 chain starting from issuer's root secret */
  macHex: string;
}

export interface EffectiveGrantBounds {
  aud: string | null;
  allowedOps: string[] | null;
  allowedResources: string[] | null;
  maxConf: Confidentiality;
  minInteg: Integrity;
  expiresAtMs: number | null;
  maxBudget: number | null;
}

export type WallcrossOperation =
  | 'compliance.check_restricted_status'
  | 'calendar.check_availability';

export interface WallcrossRequest {
  requestId: string;
  idempotencyKey: string;
  callerZoneId: string;
  targetZoneId: string;
  operation: WallcrossOperation;
  /** Strictly typed arguments — never arbitrary free-text prompts */
  args: Record<string, string>;
  /** Exact resource key extracted for resource-level caveats (e.g. ticker or slot) */
  resourceKey: string;
  /** Leaf provenance node IDs representing active context at call time */
  contextLeafIds: string[];
  requestedAtMs: number;
}

export interface StepUpApproval {
  approvalId: string;
  /** sha256(canonicalJson({ requestDigest, projectedFields, targetZoneId, callerZoneId })) */
  bindHash: string;
  approverId: string;
  approvedAtMs: number;
  expiresAtMs: number;
  used: boolean;
}

export interface OperationPolicy {
  operation: WallcrossOperation;
  /** Confidentiality classification of the projected output itself */
  outputConf: Confidentiality;
  /** Minimum integrity required for automatic release without step-up */
  autoAllowMinInteg: Integrity;
  /** Minimum integrity required even WITH human step-up (below this = hard deny) */
  stepUpMinInteg: Integrity;
  /** Allowlisted field names permitted to cross the zone boundary */
  allowedOutputFields: string[];
  /** Fixed unconditional policy notice attached to EVERY response (never conditional on record presence) */
  fixedExclusionNotice: string;
}

export interface ZonePolicy {
  policyId: string;
  policyVersion: string;
  ownerZoneId: string;
  /** When false, models "Auth-only (MCP/A2A today)" baseline — token/schema still checked, provenance ignored */
  enforceProvenance: boolean;
  /** Allow an external-web tainted request to escalate to single-use human step-up instead of hard deny */
  allowStepUpOnTaint?: boolean;
  operations: Record<WallcrossOperation, OperationPolicy>;
}

export interface OnlineGrantState {
  rootGrantId: string;
  revokedAtMs: number | null;
  budgetUsed: number;
  budgetLimit: number;
  /** Previously committed idempotent results keyed by `${callerZoneId}:${idempotencyKey}` */
  idempotencyRecords: Record<
    string,
    {
      requestDigest: string;
      decisionId: string;
      resultHandleId: string | null;
    }
  >;
  /** Valid single-use step-up approvals keyed by bindHash */
  stepUpApprovals: Record<string, StepUpApproval>;
}

export type DecisionOutcome = 'ALLOW' | 'STEP_UP_REQUIRED' | 'DENY';

export type RuleCode =
  | 'CW-ALLOW-01'
  | 'CW-ALLOW-STEPUP'
  | 'CW-ALLOW-IDEMPOTENT'
  | 'CW-ALLOW-AUTH-ONLY-BASELINE'
  | 'CW-DENY-INVALID-MAC'
  | 'CW-DENY-WIDENING-ATTEMPT'
  | 'CW-DENY-WRONG-ISSUER'
  | 'CW-DENY-WRONG-AUDIENCE'
  | 'CW-DENY-OP-NOT-ALLOWED'
  | 'CW-DENY-RESOURCE-NOT-ALLOWED'
  | 'CW-DENY-EXPIRED'
  | 'CW-DENY-REVOKED'
  | 'CW-DENY-BUDGET-EXHAUSTED'
  | 'CW-DENY-IDEMPOTENCY-CONFLICT'
  | 'CW-DENY-UNKNOWN-POLICY-OP'
  | 'CW-DENY-INVALID-PROVENANCE'
  | 'CW-DENY-TAINTED-ORIGIN'
  | 'CW-DENY-UNKNOWN-ORIGIN'
  | 'CW-DENY-CONFIDENTIALITY-EXCEEDED'
  | 'CW-STEPUP-REQUIRED';

export interface Decision {
  decisionId: string;
  outcome: DecisionOutcome;
  ruleCode: RuleCode;
  reason: string;
  requestDigest: string;
  effectiveConf: Confidentiality;
  effectiveInteg: Integrity;
  effectiveBounds: EffectiveGrantBounds | null;
  taintSources: string[];
  allowedOutputFields: string[];
  fixedExclusionNotice: string;
  stepUpBindHash?: string;
  idempotentReplay: boolean;
  evaluatedAtMs: number;
}

export interface DecisionReceipt {
  receiptId: string;
  sessionId: string;
  requestId: string;
  idempotencyKey: string;
  callerZoneId: string;
  targetZoneId: string;
  grantId: string;
  rootGrantId: string;
  operation: WallcrossOperation;
  resourceKey: string;
  mode: 'protected' | 'auth_only_baseline';
  outcome: DecisionOutcome;
  ruleCode: RuleCode;
  reason: string;
  effectiveInteg: Integrity;
  effectiveConf: Confidentiality;
  taintSources: string[];
  provenanceHeadIds: string[];
  requestDigest: string;
  policyVersion: string;
  projectedFieldsReleased: string[];
  fixedExclusionNotice: string;
  resultHandleId: string | null;
  stepUpBindHash?: string;
  evaluatedAtMs: number;
  zoneSignatureHex: string;
}

export interface ProjectedResultHandle {
  handleId: string;
  rootGrantId: string;
  grantId: string;
  callerZoneId: string;
  targetZoneId: string;
  operation: WallcrossOperation;
  resourceKey: string;
  payload: Record<string, unknown>;
  fixedExclusionNotice: string;
  createdAtMs: number;
}
