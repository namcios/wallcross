import fs from 'node:fs';
import path from 'node:path';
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
} from '@wallcross/core';

export interface MailboxEnvelope {
  envelopeId: string;
  status: 'pending' | 'fulfilled' | 'denied' | 'step_up_required';
  createdAtMs: number;
  request: WallcrossRequest;
  token: CapabilityToken;
  ancestry: ProvNode[];
  receipt?: DecisionReceipt;
  projectedPayload?: Record<string, unknown> | null;
}

export interface LocalLedgerState {
  sessionSeed: string;
  createdAtMs: number;
  grants: Record<
    string,
    {
      token: CapabilityToken;
      state: OnlineGrantState;
    }
  >;
}

/**
 * Local Filesystem Mailbox + JSONL Audit Ledger adapter.
 * Enables two sleeping local CLI agents (e.g. Claude Code in Work Zone & Codex in Personal Zone)
 * to exchange typed, provenance-gated envelopes asynchronously without shared raw credentials.
 */
export class FilesystemMailbox {
  private readonly envelopesDir: string;
  private readonly ledgerFile: string;
  private readonly auditLogFile: string;

  constructor(private readonly baseDir: string) {
    this.envelopesDir = path.join(baseDir, 'envelopes');
    this.ledgerFile = path.join(baseDir, 'ledger.json');
    this.auditLogFile = path.join(baseDir, 'receipts.jsonl');
  }

  init(sessionSeed = 'local-default'): LocalLedgerState {
    fs.mkdirSync(this.envelopesDir, { recursive: true });
    if (fs.existsSync(this.ledgerFile)) {
      return JSON.parse(fs.readFileSync(this.ledgerFile, 'utf8')) as LocalLedgerState;
    }
    const nowMs = Date.now();
    const fx = createDemoFixtureBundle(sessionSeed, nowMs);
    const state: LocalLedgerState = {
      sessionSeed,
      createdAtMs: nowMs,
      grants: {
        [fx.primaryGrant.rootGrantId]: {
          token: fx.primaryGrant,
          state: fx.primaryState,
        },
        [fx.unrelatedGrant.rootGrantId]: {
          token: fx.unrelatedGrant,
          state: fx.unrelatedState,
        },
      },
    };
    fs.writeFileSync(this.ledgerFile, JSON.stringify(state, null, 2), 'utf8');
    return state;
  }

  private readLedger(): LocalLedgerState {
    if (!fs.existsSync(this.ledgerFile)) {
      return this.init();
    }
    return JSON.parse(fs.readFileSync(this.ledgerFile, 'utf8')) as LocalLedgerState;
  }

  private writeLedger(state: LocalLedgerState): void {
    fs.writeFileSync(this.ledgerFile, JSON.stringify(state, null, 2), 'utf8');
  }

  private envelopePath(envelopeId: string): string {
    const clean = envelopeId.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.envelopesDir, `${clean}.json`);
  }

  submitEnvelope(params: {
    request: WallcrossRequest;
    token: CapabilityToken;
    ancestry: ProvNode[];
  }): MailboxEnvelope {
    this.init();
    const env: MailboxEnvelope = {
      envelopeId: `env_${params.request.requestId}`,
      status: 'pending',
      createdAtMs: Date.now(),
      request: params.request,
      token: params.token,
      ancestry: params.ancestry,
    };
    fs.writeFileSync(this.envelopePath(env.envelopeId), JSON.stringify(env, null, 2), 'utf8');
    return env;
  }

  listPending(): MailboxEnvelope[] {
    this.init();
    const files = fs.readdirSync(this.envelopesDir).filter((f) => f.endsWith('.json'));
    return files
      .map((f) => JSON.parse(fs.readFileSync(path.join(this.envelopesDir, f), 'utf8')) as MailboxEnvelope)
      .filter((e) => e.status === 'pending')
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
  }

  getEnvelope(envelopeId: string): MailboxEnvelope | null {
    const p = this.envelopePath(envelopeId);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8')) as MailboxEnvelope;
  }

  revokeRoot(rootGrantId: string): boolean {
    const ledger = this.readLedger();
    const entry = ledger.grants[rootGrantId];
    if (!entry) return false;
    entry.state.revokedAtMs = Date.now();
    this.writeLedger(ledger);
    return true;
  }

  /**
   * Executed ONLY inside the data-owning zone (Private M&A / Work Zone).
   * Evaluates `@wallcross/core decide()` deterministically and projects source fields before writing back.
   */
  fulfillEnvelope(
    envelopeId: string,
    options?: {
      enforceProvenance?: boolean;
      customVault?: Record<string, Record<string, unknown>>;
    },
  ): MailboxEnvelope {
    const nowMs = Date.now();
    const ledger = this.readLedger();
    const fx = createDemoFixtureBundle(ledger.sessionSeed, ledger.createdAtMs);
    const env = this.getEnvelope(envelopeId);
    if (!env) {
      throw new Error(`Envelope not found: ${envelopeId}`);
    }

    const stored = ledger.grants[env.token.rootGrantId];
    const grantState: OnlineGrantState = stored?.state ?? {
      rootGrantId: env.token.rootGrantId,
      revokedAtMs: nowMs,
      budgetUsed: 0,
      budgetLimit: 0,
      idempotencyRecords: {},
      stepUpApprovals: {},
    };

    const policy = createChineseWallPolicy(options?.enforceProvenance ?? true);
    const decision = decide({
      req: env.request,
      cap: env.token,
      ancestry: env.ancestry,
      policy,
      state: grantState,
      rootSecretHex: fx.rootSecretHex,
      trustedZonePublicKeys: fx.trustedPublicKeys,
      nowMs,
    });

    let projectedPayload: Record<string, unknown> | null = null;
    let releasedFields: string[] = [];
    let resultHandleId: string | null = null;

    if (decision.outcome === 'ALLOW') {
      const vaultSource =
        options?.customVault?.[env.request.resourceKey] ??
        (env.request.operation === 'calendar.check_availability'
          ? (SYNTHETIC_WORK_CALENDAR_VAULT[env.request.resourceKey] as unknown as Record<
              string,
              unknown
            >)
          : (SYNTHETIC_PRIVATE_MA_VAULT[env.request.resourceKey] as unknown as Record<
              string,
              unknown
            >));

      const projected = projectSourceRecord({
        rawRecord: vaultSource ?? { resource: env.request.resourceKey },
        allowedOutputFields: decision.allowedOutputFields,
        fixedExclusionNotice: decision.fixedExclusionNotice,
      });
      projectedPayload = projected.payload;
      releasedFields = projected.releasedFields;
      resultHandleId = `hdl_${decision.decisionId.slice(0, 12)}`;

      if (!decision.idempotentReplay && stored) {
        stored.state.budgetUsed += 1;
        stored.state.idempotencyRecords[
          `${env.request.callerZoneId}:${env.request.idempotencyKey}`
        ] = {
          requestDigest: decision.requestDigest,
          decisionId: decision.decisionId,
          resultHandleId,
        };
        this.writeLedger(ledger);
      }
    }

    const receiptBody = {
      receiptId: `rcpt_${decision.decisionId.slice(0, 12)}`,
      sessionId: ledger.sessionSeed,
      requestId: env.request.requestId,
      idempotencyKey: env.request.idempotencyKey,
      callerZoneId: env.request.callerZoneId,
      targetZoneId: env.request.targetZoneId,
      grantId: env.token.grantId,
      rootGrantId: env.token.rootGrantId,
      operation: env.request.operation,
      resourceKey: env.request.resourceKey,
      mode: (options?.enforceProvenance ?? true)
        ? ('protected' as const)
        : ('auth_only_baseline' as const),
      outcome: decision.outcome,
      ruleCode: decision.ruleCode,
      reason: decision.reason,
      effectiveInteg: decision.effectiveInteg,
      effectiveConf: decision.effectiveConf,
      taintSources: decision.taintSources,
      provenanceHeadIds: env.request.contextLeafIds,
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

    env.status =
      decision.outcome === 'ALLOW'
        ? 'fulfilled'
        : decision.outcome === 'STEP_UP_REQUIRED'
          ? 'step_up_required'
          : 'denied';
    env.receipt = receipt;
    env.projectedPayload = projectedPayload;

    fs.writeFileSync(this.envelopePath(env.envelopeId), JSON.stringify(env, null, 2), 'utf8');
    fs.appendFileSync(this.auditLogFile, JSON.stringify(receipt) + '\n', 'utf8');
    return env;
  }
}
