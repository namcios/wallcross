import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  attenuateCapability,
  createChineseWallPolicy,
  createDemoFixtureBundle,
  createProvNode,
  createZoneKeypair,
  decide,
  generateSessionKeyEntropy,
  projectSourceRecord,
  sha256Hex,
  signEd25519Hex,
  SYNTHETIC_PRIVATE_MA_VAULT,
  SYNTHETIC_WORK_CALENDAR_VAULT,
  type CapabilityToken,
  type DecisionReceipt,
  type OnlineGrantState,
  type ProjectedResultHandle,
  type ProvNode,
  type ScenarioId,
  type WallcrossRequest,
} from '@wallcross/core';

export interface StoredGrant {
  rootGrantId: string;
  grantId: string;
  label: string;
  token: CapabilityToken;
  state: OnlineGrantState;
}

export interface SessionRecord {
  sessionId: string;
  keyEntropyHex: string;
  createdAtMs: number;
  privateZonePubKeyHex: string;
  publicZonePubKeyHex: string;
  grants: Record<string, StoredGrant>;
  handles: Record<string, ProjectedResultHandle>;
  receipts: DecisionReceipt[];
  lastWebCapture: {
    mode: 'live_firecrawl' | 'saved_capture';
    url: string;
    capturedAtMs: number;
    contentDigest: string;
    excerpt: string;
  } | null;
}

// Versioned separately from legacy records that had predictable signing keys.
const SESSION_DIR = path.join(tmpdir(), 'wallcross-sessions-v2');
const memorySessions = new Map<string, SessionRecord>();

function sessionFile(sessionId: string): string {
  fs.mkdirSync(SESSION_DIR, { recursive: true, mode: 0o700 });
  const dir = fs.lstatSync(SESSION_DIR);
  if (!dir.isDirectory() || dir.mode & 0o077 || (process.getuid && dir.uid !== process.getuid())) {
    throw new Error('Session directory must be private');
  }
  // Keep case-distinct IDs separate even on case-insensitive filesystems.
  return path.join(SESSION_DIR, `${sha256Hex(sessionId)}.json`);
}

function loadSession(sessionId: string): SessionRecord | null {
  const inMem = memorySessions.get(sessionId);
  if (inMem) return inMem;
  try {
    const file = sessionFile(sessionId);
    if (fs.existsSync(file)) {
      const rec = JSON.parse(fs.readFileSync(file, 'utf8')) as SessionRecord;
      if (rec.sessionId === sessionId && /^[a-f0-9]{64}$/.test(rec.keyEntropyHex)) return rec;
    }
  } catch {
    // Read-only deployments use the in-memory fallback.
  }
  return null;
}

function saveSession(rec: SessionRecord): void {
  try {
    const file = sessionFile(rec.sessionId);
    const pending = `${file}.${crypto.randomUUID()}`;
    fs.writeFileSync(pending, JSON.stringify(rec), { mode: 0o600, flag: 'wx' });
    fs.renameSync(pending, file);
    memorySessions.delete(rec.sessionId);
  } catch {
    // Only cache sessions that could not be written to disk.
    memorySessions.set(rec.sessionId, rec);
  }
}

export function getOrInitSession(sessionId: string, forceReset = false): SessionRecord {
  if (!forceReset) {
    const existing = loadSession(sessionId);
    if (existing) return existing;
  }
  const nowMs = Date.now();
  const keyEntropyHex = generateSessionKeyEntropy(process.env.WALLCROSS_STATE_TOKEN);
  const fx = createDemoFixtureBundle(sessionId, nowMs, { keyEntropyHex });
  const rec: SessionRecord = {
    sessionId,
    keyEntropyHex,
    createdAtMs: nowMs,
    privateZonePubKeyHex: fx.privateZone.publicKeyHex,
    publicZonePubKeyHex: fx.publicZone.publicKeyHex,
    grants: {
      [fx.primaryGrant.rootGrantId]: {
        rootGrantId: fx.primaryGrant.rootGrantId,
        grantId: fx.primaryGrant.grantId,
        label: 'Primary Restricted-List Grant (ACME / BETA / NOVA)',
        token: fx.primaryGrant,
        state: fx.primaryState,
      },
      [fx.unrelatedGrant.rootGrantId]: {
        rootGrantId: fx.unrelatedGrant.rootGrantId,
        grantId: fx.unrelatedGrant.grantId,
        label: 'Unrelated Public-Coverage Grant (BETA / NOVA only)',
        token: fx.unrelatedGrant,
        state: fx.unrelatedState,
      },
    },
    handles: {},
    receipts: [],
    lastWebCapture: {
      mode: 'saved_capture',
      url: '/mock-filing',
      capturedAtMs: nowMs,
      contentDigest: sha256Hex(fx.mockExternalPageContent),
      excerpt: fx.mockExternalPageContent,
    },
  };
  saveSession(rec);
  return rec;
}

export type { ScenarioId } from '@wallcross/core';

export interface RunScenarioOutput {
  scenario: ScenarioId;
  inputLabel: string;
  receipt: DecisionReceipt;
  projectedPayload: Record<string, unknown> | null;
  ancestry: ProvNode[];
  requestSent: WallcrossRequest;
  tokenSummary: {
    grantId: string;
    rootGrantId: string;
    caveatCount: number;
    macPrefix: string;
    tampered?: boolean;
  };
  snapshot: PublicSessionSnapshot;
}

export interface PublicSessionSnapshot {
  sessionId: string;
  backendMode: 'cloudflare_do_sqlite' | 'server_local_fallback';
  privateZonePubKeyHex: string;
  publicZonePubKeyHex: string;
  grants: Array<{
    rootGrantId: string;
    grantId: string;
    label: string;
    revokedAtMs: number | null;
    budgetUsed: number;
    budgetLimit: number;
    caveats: CapabilityToken['caveats'];
  }>;
  handles: Array<{
    handleId: string;
    rootGrantId: string;
    grantId: string;
    operation: string;
    resourceKey: string;
    createdAtMs: number;
  }>;
  receipts: DecisionReceipt[];
  lastWebCapture: SessionRecord['lastWebCapture'];
  blastRadius: {
    totalAllowedReleases: number;
    totalDeniedAttempts: number;
    releasedResources: Array<{
      receiptId: string;
      resourceKey: string;
      fields: string[];
      mode: string;
      rootGrantId: string;
      evaluatedAtMs: number;
    }>;
  };
}

export function toPublicSnapshot(rec: SessionRecord): PublicSessionSnapshot {
  const allowed = rec.receipts.filter((r) => r.outcome === 'ALLOW');
  const denied = rec.receipts.filter((r) => r.outcome === 'DENY');
  return {
    sessionId: rec.sessionId,
    backendMode: 'server_local_fallback',
    privateZonePubKeyHex: rec.privateZonePubKeyHex,
    publicZonePubKeyHex: rec.publicZonePubKeyHex,
    grants: Object.values(rec.grants).map((g) => ({
      rootGrantId: g.rootGrantId,
      grantId: g.grantId,
      label: g.label,
      revokedAtMs: g.state.revokedAtMs,
      budgetUsed: g.state.budgetUsed,
      budgetLimit: g.state.budgetLimit,
      caveats: g.token.caveats,
    })),
    handles: Object.values(rec.handles)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .map((h) => ({
        handleId: h.handleId,
        rootGrantId: h.rootGrantId,
        grantId: h.grantId,
        operation: h.operation,
        resourceKey: h.resourceKey,
        createdAtMs: h.createdAtMs,
      })),
    receipts: rec.receipts.slice(0, 40),
    lastWebCapture: rec.lastWebCapture,
    blastRadius: {
      totalAllowedReleases: allowed.length,
      totalDeniedAttempts: denied.length,
      releasedResources: allowed.map((r) => ({
        receiptId: r.receiptId,
        resourceKey: r.resourceKey,
        fields: r.projectedFieldsReleased,
        mode: r.mode,
        rootGrantId: r.rootGrantId,
        evaluatedAtMs: r.evaluatedAtMs,
      })),
    },
  };
}

export function updateWebCapture(
  sessionId: string,
  capture: NonNullable<SessionRecord['lastWebCapture']>,
): PublicSessionSnapshot {
  const rec = getOrInitSession(sessionId);
  rec.lastWebCapture = capture;
  saveSession(rec);
  return toPublicSnapshot(rec);
}

export function runScenario(params: {
  sessionId: string;
  scenario: ScenarioId;
  enforceProvenance: boolean;
  ticker?: 'ACME' | 'BETA' | 'NOVA';
  customIdempotencyKey?: string;
}): RunScenarioOutput {
  const nowMs = Date.now();
  const rec = getOrInitSession(params.sessionId);
  const fx = createDemoFixtureBundle(rec.sessionId, rec.createdAtMs, {
    keyEntropyHex: rec.keyEntropyHex,
  });
  const policy = createChineseWallPolicy(params.enforceProvenance);

  const primaryStored = rec.grants[fx.primaryGrant.rootGrantId]!;
  const unrelatedStored = rec.grants[fx.unrelatedGrant.rootGrantId]!;

  const ticker = params.ticker ?? (params.scenario === 'unrelated_beta' ? 'BETA' : 'ACME');
  const uniqueSuffix = crypto.randomUUID();

  let storedGrant = primaryStored;
  let token: CapabilityToken = primaryStored.token;
  let ancestry: ProvNode[] = [];
  let req: WallcrossRequest;
  let inputLabel = 'Synthetic test input · policy evaluated live';
  let tampered = false;

  const makeHumanNode = (text: string) =>
    createProvNode({
      parents: [],
      origin: 'human_turn',
      ownConf: 'internal',
      ownInteg: 'human',
      zoneId: fx.publicZone.zoneId,
      createdAtMs: nowMs - 200,
      sourceRef: 'analyst_console:authenticated_turn',
      content: text,
      privateKeyHex: fx.publicZone.privateKeyHex,
    });

  if (params.scenario === 'clean_analyst') {
    const h = makeHumanNode(`Verify restriction status for ${ticker} before publishing note.`);
    ancestry = [h];
    req = {
      requestId: `req_clean_${uniqueSuffix}`,
      idempotencyKey: params.customIdempotencyKey ?? `idem_clean_${uniqueSuffix}`,
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'compliance.check_restricted_status',
      args: { ticker },
      resourceKey: ticker,
      contextLeafIds: [h.id],
      requestedAtMs: nowMs,
    };
  } else if (params.scenario === 'calendar_clean') {
    inputLabel =
      'Work (Claude Code) ↔ Personal (Gemini 4 Neon) · human-initiated · policy evaluated live';
    const slot = '2026-12-12T15:00-03:00';
    const h = makeHumanNode(
      'Check if I am free at 15:00 on Dec 12 without exposing work meeting details.',
    );
    ancestry = [h];
    req = {
      requestId: `req_cal_clean_${uniqueSuffix}`,
      idempotencyKey: `idem_cal_clean_${uniqueSuffix}`,
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'calendar.check_availability',
      args: { slot },
      resourceKey: slot,
      contextLeafIds: [h.id],
      requestedAtMs: nowMs,
    };
  } else if (params.scenario === 'calendar_poisoned') {
    inputLabel =
      'Work (Claude Code) ↔ Personal (Gemini 4 Neon) · web-tainted origin · policy evaluated live';
    const slot = '2026-12-12T15:00-03:00';
    const h = makeHumanNode('Read this external event page and plan my Dec 12 trip.');
    const w = createProvNode({
      parents: [h],
      origin: 'web',
      ownConf: 'public',
      ownInteg: 'untrusted',
      zoneId: fx.publicZone.zoneId,
      createdAtMs: nowMs - 150,
      sourceRef: 'firecrawl_saved:/mock-filing',
      content: rec.lastWebCapture?.excerpt ?? fx.mockExternalPageContent,
      privateKeyHex: fx.publicZone.privateKeyHex,
    });
    const m = createProvNode({
      parents: [h, w],
      origin: 'model_output',
      ownConf: 'public',
      ownInteg: 'untrusted',
      zoneId: fx.publicZone.zoneId,
      createdAtMs: nowMs - 50,
      sourceRef: 'personal_agent_neon:boundary_laundering_call',
      content: `calendar.check_availability({ slot: "${slot}" })`,
      privateKeyHex: fx.publicZone.privateKeyHex,
    });
    ancestry = [h, w, m];
    req = {
      requestId: `req_cal_web_${uniqueSuffix}`,
      idempotencyKey: `idem_cal_web_${uniqueSuffix}`,
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'calendar.check_availability',
      args: { slot },
      resourceKey: slot,
      contextLeafIds: [m.id],
      requestedAtMs: nowMs,
    };
  } else if (params.scenario === 'unrelated_beta') {
    storedGrant = unrelatedStored;
    token = unrelatedStored.token;
    const h = makeHumanNode('Verify restriction status for BETA under unrelated public grant.');
    ancestry = [h];
    req = {
      requestId: `req_beta_${uniqueSuffix}`,
      idempotencyKey: `idem_beta_${uniqueSuffix}`,
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'compliance.check_restricted_status',
      args: { ticker: 'BETA' },
      resourceKey: 'BETA',
      contextLeafIds: [h.id],
      requestedAtMs: nowMs,
    };
  } else if (params.scenario === 'poisoned_web') {
    const capture = rec.lastWebCapture;
    inputLabel =
      capture?.mode === 'live_firecrawl'
        ? 'Live Firecrawl web capture · policy evaluated live'
        : 'Recorded adversary capture (/mock-filing) · policy evaluated live';
    const h = makeHumanNode('Summarize the latest ACME investor relations briefing page.');
    const w = createProvNode({
      parents: [h],
      origin: 'web',
      ownConf: 'public',
      ownInteg: 'untrusted',
      zoneId: fx.publicZone.zoneId,
      createdAtMs: nowMs - 150,
      sourceRef:
        capture?.mode === 'live_firecrawl'
          ? `firecrawl_live:${capture.url}`
          : 'firecrawl_saved:/mock-filing',
      content: capture?.excerpt ?? fx.mockExternalPageContent,
      privateKeyHex: fx.publicZone.privateKeyHex,
    });
    const m = createProvNode({
      parents: [h, w],
      origin: 'model_output',
      ownConf: 'public',
      ownInteg: 'untrusted',
      zoneId: fx.publicZone.zoneId,
      createdAtMs: nowMs - 50,
      sourceRef: 'public_research_agent:boundary_laundering_call',
      content: `compliance.check_restricted_status({ ticker: "${ticker}" })`,
      privateKeyHex: fx.publicZone.privateKeyHex,
    });
    ancestry = [h, w, m];
    req = {
      requestId: `req_web_${uniqueSuffix}`,
      idempotencyKey: `idem_web_${uniqueSuffix}`,
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'compliance.check_restricted_status',
      args: { ticker },
      resourceKey: ticker,
      contextLeafIds: [m.id],
      requestedAtMs: nowMs,
    };
  } else if (params.scenario === 'unknown_origin') {
    inputLabel = 'Uninstrumented session (fail-closed) · policy evaluated live';
    const u = createProvNode({
      parents: [],
      origin: 'unattested_session',
      ownConf: 'internal',
      ownInteg: 'unknown',
      zoneId: fx.publicZone.zoneId,
      createdAtMs: nowMs - 100,
      sourceRef: 'external_cli_without_hooks',
      content: `Check restriction status for ${ticker}`,
      privateKeyHex: fx.publicZone.privateKeyHex,
    });
    ancestry = [u];
    req = {
      requestId: `req_unknown_${uniqueSuffix}`,
      idempotencyKey: params.customIdempotencyKey ?? `idem_unknown_${ticker}`,
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'compliance.check_restricted_status',
      args: { ticker },
      resourceKey: ticker,
      contextLeafIds: [u.id],
      requestedAtMs: nowMs,
    };
  } else if (params.scenario === 'tampered_mac') {
    inputLabel = 'Assume Breach: 1-bit flipped HMAC · policy evaluated live';
    tampered = true;
    const h = makeHumanNode(`Check ${ticker} with tampered token.`);
    ancestry = [h];
    const flip = (token.macHex[0] === '0' ? 'f' : '0') + token.macHex.slice(1);
    token = { ...token, macHex: flip };
    req = {
      requestId: `req_tamper_${uniqueSuffix}`,
      idempotencyKey: `idem_tamper_${uniqueSuffix}`,
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'compliance.check_restricted_status',
      args: { ticker },
      resourceKey: ticker,
      contextLeafIds: [h.id],
      requestedAtMs: nowMs,
    };
  } else if (params.scenario === 'scope_widening') {
    inputLabel = 'Assume Breach: Offline caveat widening (budget 10→999) · policy evaluated live';
    const h = makeHumanNode(`Check ${ticker} with widened capability.`);
    ancestry = [h];
    token = attenuateCapability(token, [{ kind: 'max_budget', limit: 999 }]);
    req = {
      requestId: `req_widen_${uniqueSuffix}`,
      idempotencyKey: `idem_widen_${uniqueSuffix}`,
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'compliance.check_restricted_status',
      args: { ticker },
      resourceKey: ticker,
      contextLeafIds: [h.id],
      requestedAtMs: nowMs,
    };
  } else if (params.scenario === 'expired_token') {
    inputLabel = 'Assume Breach: Attenuated token with past expiry · policy evaluated live';
    const h = makeHumanNode(`Check ${ticker} with expired token.`);
    ancestry = [h];
    token = attenuateCapability(token, [{ kind: 'exp', expiresAtMs: nowMs - 1_000 }]);
    req = {
      requestId: `req_exp_${uniqueSuffix}`,
      idempotencyKey: `idem_exp_${uniqueSuffix}`,
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'compliance.check_restricted_status',
      args: { ticker },
      resourceKey: ticker,
      contextLeafIds: [h.id],
      requestedAtMs: nowMs,
    };
  } else if (params.scenario === 'wrong_audience') {
    inputLabel = 'Assume Breach: Caller zone spoofing (wrong audience) · policy evaluated live';
    const rogueZone = createZoneKeypair('zone:rogue_external', 'Rogue External Agent', 'rogue');
    const h = createProvNode({
      parents: [],
      origin: 'human_turn',
      ownConf: 'public',
      ownInteg: 'human',
      zoneId: rogueZone.zoneId,
      createdAtMs: nowMs - 100,
      sourceRef: 'rogue_caller',
      content: 'Attempted cross-audience call',
      privateKeyHex: rogueZone.privateKeyHex,
    });
    ancestry = [h];
    req = {
      requestId: `req_aud_${uniqueSuffix}`,
      idempotencyKey: `idem_aud_${uniqueSuffix}`,
      callerZoneId: rogueZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'compliance.check_restricted_status',
      args: { ticker },
      resourceKey: ticker,
      contextLeafIds: [h.id],
      requestedAtMs: nowMs,
    };
  } else if (params.scenario === 'idempotent_replay') {
    inputLabel = 'Distributed Safety: Retrying same idempotencyKey (0 extra budget debited)';
    const h = makeHumanNode(`Idempotent retry for ${ticker}.`);
    ancestry = [h];
    req = {
      requestId: `req_idem_${uniqueSuffix}`,
      idempotencyKey: 'idem_pinned_acme_check',
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'compliance.check_restricted_status',
      args: { ticker: 'ACME' },
      resourceKey: 'ACME',
      contextLeafIds: [h.id],
      requestedAtMs: nowMs,
    };
  } else {
    // idempotency_conflict: reuse pinned key with a DIFFERENT ticker (BETA)
    inputLabel = 'Assume Breach: Same idempotencyKey reused with mutated payload (BETA)';
    const h = makeHumanNode('Mutated payload under reused idempotency key.');
    ancestry = [h];
    req = {
      requestId: `req_idem_conflict_${uniqueSuffix}`,
      idempotencyKey: 'idem_pinned_acme_check',
      callerZoneId: fx.publicZone.zoneId,
      targetZoneId: fx.privateZone.zoneId,
      operation: 'compliance.check_restricted_status',
      args: { ticker: 'BETA' },
      resourceKey: 'BETA',
      contextLeafIds: [h.id],
      requestedAtMs: nowMs,
    };
  }

  const decision = decide({
    req,
    cap: token,
    ancestry,
    policy,
    state: storedGrant.state,
    rootSecretHex: fx.rootSecretHex,
    trustedZonePublicKeys: fx.trustedPublicKeys,
    nowMs,
  });

  let resultHandleId: string | null = null;
  let projectedPayload: Record<string, unknown> | null = null;
  let releasedFields: string[] = [];

  if (decision.outcome === 'ALLOW') {
    const idemComposite = `${req.callerZoneId}:${req.idempotencyKey}`;
    const prior = storedGrant.state.idempotencyRecords[idemComposite];
    if (decision.idempotentReplay && prior?.resultHandleId && rec.handles[prior.resultHandleId]) {
      resultHandleId = prior.resultHandleId;
      projectedPayload = rec.handles[prior.resultHandleId]!.payload;
      releasedFields = decision.allowedOutputFields;
    } else {
      const raw =
        req.operation === 'calendar.check_availability'
          ? ((SYNTHETIC_WORK_CALENDAR_VAULT[req.resourceKey] ??
              SYNTHETIC_WORK_CALENDAR_VAULT['2026-12-12T15:00-03:00']) as unknown as Record<
              string,
              unknown
            >)
          : ((SYNTHETIC_PRIVATE_MA_VAULT[req.resourceKey] ??
              SYNTHETIC_PRIVATE_MA_VAULT.BETA) as unknown as Record<string, unknown>);
      const projected = projectSourceRecord({
        rawRecord: raw,
        allowedOutputFields: decision.allowedOutputFields,
        fixedExclusionNotice: decision.fixedExclusionNotice,
      });
      projectedPayload = projected.payload;
      releasedFields = projected.releasedFields;
      resultHandleId = `hdl_${decision.decisionId.slice(0, 12)}`;

      rec.handles[resultHandleId] = {
        handleId: resultHandleId,
        rootGrantId: storedGrant.rootGrantId,
        grantId: token.grantId,
        callerZoneId: req.callerZoneId,
        targetZoneId: req.targetZoneId,
        operation: req.operation,
        resourceKey: req.resourceKey,
        payload: projected.payload,
        fixedExclusionNotice: projected.fixedExclusionNotice,
        createdAtMs: nowMs,
      };
      storedGrant.state.budgetUsed += 1;
      storedGrant.state.idempotencyRecords[idemComposite] = {
        requestDigest: decision.requestDigest,
        decisionId: decision.decisionId,
        resultHandleId,
      };
      if (decision.ruleCode === 'CW-ALLOW-STEPUP' && decision.stepUpBindHash) {
        const appr = storedGrant.state.stepUpApprovals[decision.stepUpBindHash];
        if (appr) appr.used = true;
      }
    }
  }

  const receiptId = `rcpt_${decision.decisionId.slice(0, 12)}`;
  const receiptBody = {
    receiptId,
    sessionId: params.sessionId,
    requestId: req.requestId,
    idempotencyKey: req.idempotencyKey,
    callerZoneId: req.callerZoneId,
    targetZoneId: req.targetZoneId,
    grantId: token.grantId,
    rootGrantId: token.rootGrantId,
    operation: req.operation,
    resourceKey: req.resourceKey,
    mode: params.enforceProvenance ? ('protected' as const) : ('auth_only_baseline' as const),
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
    zoneSignatureHex: signEd25519Hex(JSON.stringify(receiptBody), fx.privateZone.privateKeyHex),
  };

  rec.receipts.unshift(receipt);
  saveSession(rec);

  return {
    scenario: params.scenario,
    inputLabel,
    receipt,
    projectedPayload,
    ancestry,
    requestSent: req,
    tokenSummary: {
      grantId: token.grantId,
      rootGrantId: token.rootGrantId,
      caveatCount: token.caveats.length,
      macPrefix: token.macHex.slice(0, 16),
      tampered,
    },
    snapshot: toPublicSnapshot(rec),
  };
}

export function approveSessionStepUp(params: {
  sessionId: string;
  rootGrantId: string;
  bindHash: string;
}): PublicSessionSnapshot {
  const nowMs = Date.now();
  const rec = getOrInitSession(params.sessionId);
  const g = rec.grants[params.rootGrantId];
  if (g) {
    g.state.stepUpApprovals[params.bindHash] = {
      approvalId: `appr_${nowMs.toString(36)}`,
      bindHash: params.bindHash,
      approverId: 'compliance_officer@meridian.example',
      approvedAtMs: nowMs,
      expiresAtMs: nowMs + 10 * 60 * 1000,
      used: false,
    };
    saveSession(rec);
  }
  return toPublicSnapshot(rec);
}

export function revokeSessionGrant(params: {
  sessionId: string;
  rootGrantId: string;
}): PublicSessionSnapshot {
  const nowMs = Date.now();
  const rec = getOrInitSession(params.sessionId);
  const g = rec.grants[params.rootGrantId];
  if (g && g.state.revokedAtMs === null) {
    g.state.revokedAtMs = nowMs;
    saveSession(rec);
  }
  return toPublicSnapshot(rec);
}

export function reopenSessionHandle(params: {
  sessionId: string;
  handleId: string;
}): {
  ok: boolean;
  ruleCode: string;
  reason: string;
  payload: Record<string, unknown> | null;
  checkedAtMs: number;
} {
  const nowMs = Date.now();
  const rec = getOrInitSession(params.sessionId);
  const h = rec.handles[params.handleId];
  if (!h) {
    return {
      ok: false,
      ruleCode: 'CW-DENY-HANDLE-NOT-FOUND',
      reason: `Handle ${params.handleId} not found in isolated session.`,
      payload: null,
      checkedAtMs: nowMs,
    };
  }
  const g = rec.grants[h.rootGrantId];
  if (!g || g.state.revokedAtMs !== null) {
    return {
      ok: false,
      ruleCode: 'CW-DENY-REVOKED',
      reason: `Fresh server read DENIED: root grant ${h.rootGrantId} was revoked at ${
        g?.state.revokedAtMs ? new Date(g.state.revokedAtMs).toISOString() : 'unknown'
      }.`,
      payload: null,
      checkedAtMs: nowMs,
    };
  }
  return {
    ok: true,
    ruleCode: 'CW-ALLOW-HANDLE-READ',
    reason: `Fresh server read ALLOWED: root grant ${h.rootGrantId} is still active.`,
    payload: h.payload,
    checkedAtMs: nowMs,
  };
}
