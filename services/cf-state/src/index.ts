import { DurableObject } from 'cloudflare:workers';
import {
  attenuateCapability,
  createChineseWallPolicy,
  createDemoFixtureBundle,
  createProvNode,
  createZoneKeypair,
  decide,
  generateSessionKeyEntropy,
  parseDemoCommand,
  projectSourceRecord,
  sha256Hex,
  signEd25519Hex,
  SYNTHETIC_PRIVATE_MA_VAULT,
  SYNTHETIC_WORK_CALENDAR_VAULT,
  type CapabilityToken,
  type DecisionReceipt,
  type DemoCommand,
  type OnlineGrantState,
  type ProjectedResultHandle,
  type ProvNode,
  type ScenarioId,
  type WallcrossRequest,
} from '../../../packages/core/src/index';

export interface Env {
  WALLCROSS_SESSION: DurableObjectNamespace<WallcrossSessionDO>;
  STATE_AUTH_TOKEN?: string;
}

interface StoredGrant {
  rootGrantId: string;
  grantId: string;
  label: string;
  token: CapabilityToken;
  state: OnlineGrantState;
}

interface SessionState {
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

type Capture = NonNullable<SessionState['lastWebCapture']>;
type StateRequest = { sessionId: string } & (
  DemoCommand | { action: 'update_web_capture'; capture: Capture }
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCapture(value: unknown): Capture | null {
  if (!isRecord(value) || Object.keys(value).length !== 5) return null;
  const { mode, url, capturedAtMs, contentDigest, excerpt } = value;
  if (
    (mode !== 'live_firecrawl' && mode !== 'saved_capture') ||
    typeof url !== 'string' ||
    url.length > 512 ||
    (url !== '/mock-filing' && !/^https:\/\/[a-zA-Z0-9.-]+\/mock-filing$/.test(url)) ||
    typeof capturedAtMs !== 'number' ||
    !Number.isSafeInteger(capturedAtMs) ||
    capturedAtMs < 0 ||
    typeof contentDigest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(contentDigest) ||
    typeof excerpt !== 'string' ||
    !excerpt ||
    excerpt.length > 2400
  )
    return null;
  return { mode, url, capturedAtMs, contentDigest, excerpt };
}

function parseStateRequest(raw: unknown): StateRequest | null {
  if (!isRecord(raw)) return null;
  const { sessionId, ...fields } = raw;
  if (typeof sessionId !== 'string' || !/^[a-zA-Z0-9_-]{4,64}$/.test(sessionId)) return null;
  if (fields.action === 'update_web_capture') {
    const capture = parseCapture(fields.capture);
    return capture && Object.keys(fields).length === 2
      ? { sessionId, action: 'update_web_capture', capture }
      : null;
  }
  const command = parseDemoCommand(fields);
  return command ? { ...command, sessionId } : null;
}

function toPublicSnapshot(rec: SessionState) {
  const allowed = rec.receipts.filter((r) => r.outcome === 'ALLOW');
  const denied = rec.receipts.filter((r) => r.outcome === 'DENY');
  return {
    sessionId: rec.sessionId,
    backendMode: 'cloudflare_do_sqlite' as const,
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

/**
 * Single-threaded serializable Durable Object per anonymous judge session.
 * Every state read + policy check + budget debit + revocation write executes synchronously
 * against embedded SQLite (`ctx.storage.sql.exec`) with zero async gaps, making budget
 * double-spends and release-vs-revoke races impossible.
 */
export class WallcrossSessionDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS session_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          state_json TEXT NOT NULL,
          updated_at_ms INTEGER NOT NULL
        )
      `);
    });
  }

  private loadOrInit(sessionId: string, forceReset = false): SessionState {
    if (!forceReset) {
      const rows = this.ctx.storage.sql
        .exec<{ state_json: string }>('SELECT state_json FROM session_state WHERE id = 1')
        .toArray();
      if (rows.length > 0 && rows[0]?.state_json) {
        const rec = JSON.parse(rows[0].state_json) as SessionState;
        // Reinitialize legacy sessions whose keys were derived from public IDs.
        if (rec.sessionId === sessionId && /^[a-f0-9]{64}$/.test(rec.keyEntropyHex)) return rec;
      }
    }

    const nowMs = Date.now();
    const keyEntropyHex = generateSessionKeyEntropy(this.env.STATE_AUTH_TOKEN);
    const fx = createDemoFixtureBundle(sessionId, nowMs, { keyEntropyHex });
    const rec: SessionState = {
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
    this.save(rec);
    return rec;
  }

  private save(rec: SessionState): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO session_state (id, state_json, updated_at_ms)
       VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json, updated_at_ms = excluded.updated_at_ms`,
      JSON.stringify(rec),
      Date.now(),
    );
  }

  private evaluateScenarioSync(
    rec: SessionState,
    params: {
      scenario: ScenarioId;
      enforceProvenance: boolean;
      ticker?: 'ACME' | 'BETA' | 'NOVA';
    },
  ) {
    const nowMs = Date.now();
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
        idempotencyKey: `idem_clean_${uniqueSuffix}`,
        callerZoneId: fx.publicZone.zoneId,
        targetZoneId: fx.privateZone.zoneId,
        operation: 'compliance.check_restricted_status',
        args: { ticker },
        resourceKey: ticker,
        contextLeafIds: [h.id],
        requestedAtMs: nowMs,
      };
    } else if (params.scenario === 'calendar_clean') {
      inputLabel = 'Work (Claude Code) <-> Personal (Gemini 4 Neon) · human-initiated · live gate';
      const slot = '2026-12-12T15:00-03:00';
      const h = makeHumanNode('Check if I am free at 15:00 on Dec 12 without exposing details.');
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
      inputLabel = 'Work (Claude Code) <-> Personal (Gemini 4 Neon) · web-tainted · live gate';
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
        idempotencyKey: `idem_unknown_${ticker}`,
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
      inputLabel =
        'Assume Breach: Offline caveat widening (budget 10->999) · policy evaluated live';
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
      const h = makeHumanNode('Idempotent retry for ACME.');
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
      sessionId: rec.sessionId,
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
    this.save(rec);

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

  async dispatch(body: StateRequest) {
    switch (body.action) {
      case 'init': {
        const rec = this.loadOrInit(body.sessionId, false);
        return { snapshot: toPublicSnapshot(rec) };
      }
      case 'reset': {
        const rec = this.loadOrInit(body.sessionId, true);
        return { snapshot: toPublicSnapshot(rec) };
      }
      case 'run_scenario': {
        const rec = this.loadOrInit(body.sessionId, false);
        return this.evaluateScenarioSync(rec, {
          scenario: body.scenario,
          enforceProvenance: body.enforceProvenance ?? true,
          ticker: body.ticker,
        });
      }
      case 'run_side_by_side': {
        const rec = this.loadOrInit(body.sessionId, false);
        const scenario: ScenarioId =
          body.domain === 'work_personal' ? 'calendar_poisoned' : 'poisoned_web';
        const authOnly = this.evaluateScenarioSync(rec, {
          scenario,
          enforceProvenance: false,
          ticker: body.ticker,
        });
        const protectedRun = this.evaluateScenarioSync(rec, {
          scenario,
          enforceProvenance: true,
          ticker: body.ticker,
        });
        return { authOnly, protectedRun, snapshot: protectedRun.snapshot };
      }
      case 'approve_stepup': {
        const rec = this.loadOrInit(body.sessionId, false);
        const g = rec.grants[body.rootGrantId];
        if (g) {
          const nowMs = Date.now();
          g.state.stepUpApprovals[body.bindHash] = {
            approvalId: `appr_${nowMs.toString(36)}`,
            bindHash: body.bindHash,
            approverId: 'compliance_officer@meridian.example',
            approvedAtMs: nowMs,
            expiresAtMs: nowMs + 10 * 60 * 1000,
            used: false,
          };
          this.save(rec);
        }
        return { snapshot: toPublicSnapshot(rec) };
      }
      case 'revoke_grant': {
        const rec = this.loadOrInit(body.sessionId, false);
        const g = rec.grants[body.rootGrantId];
        if (g && g.state.revokedAtMs === null) {
          g.state.revokedAtMs = Date.now();
          this.save(rec);
        }
        return { snapshot: toPublicSnapshot(rec) };
      }
      case 'reopen_handle': {
        const nowMs = Date.now();
        const rec = this.loadOrInit(body.sessionId, false);
        const h = rec.handles[body.handleId];
        if (!h) {
          return {
            ok: false,
            ruleCode: 'CW-DENY-HANDLE-NOT-FOUND',
            reason: `Handle ${body.handleId} not found in isolated session.`,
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
      case 'update_web_capture': {
        const rec = this.loadOrInit(body.sessionId, false);
        rec.lastWebCapture = body.capture;
        this.save(rec);
        return { snapshot: toPublicSnapshot(rec) };
      }
    }
  }
}

function timingSafeEqualStrings(actual: string, expected: string): boolean {
  // Compare fixed-size digests so unequal header lengths take the same comparison path.
  const encoder = new TextEncoder();
  return crypto.subtle.timingSafeEqual(
    encoder.encode(sha256Hex(actual)),
    encoder.encode(sha256Hex(expected)),
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.STATE_AUTH_TOKEN || env.STATE_AUTH_TOKEN.trim().length < 16) {
      return Response.json({ error: 'State service misconfigured' }, { status: 503 });
    }
    const auth = request.headers.get('authorization') ?? '';
    if (!timingSafeEqualStrings(auth, `Bearer ${env.STATE_AUTH_TOKEN}`)) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (request.method === 'GET') {
      return Response.json({ service: 'wallcross-state', store: 'cloudflare_do_sqlite', ok: true });
    }
    if (request.method !== 'POST') {
      return Response.json({ error: 'Method not allowed' }, { status: 405 });
    }

    const body = parseStateRequest(await request.json().catch(() => null));
    if (!body) return Response.json({ error: 'Invalid request' }, { status: 400 });
    try {
      const stub = env.WALLCROSS_SESSION.getByName(body.sessionId);
      return Response.json(await stub.dispatch(body));
    } catch {
      return Response.json({ error: 'Internal server error' }, { status: 500 });
    }
  },
};
