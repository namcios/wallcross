import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDemoFixtureBundle } from '@wallcross/core';
import { FilesystemMailbox } from '../src/mailbox.js';

describe('Wallcross Local Filesystem Mailbox (Claude Code <-> Codex Bridge)', () => {
  it('enforces provenance, projects fields cleanly, and honors atomic revocation across envelopes', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wallcross-mbox-'));
    try {
      const mb = new FilesystemMailbox(tmpDir);
      const ledger = mb.init('bridge-test');
      const fx = createDemoFixtureBundle(ledger.sessionSeed, ledger.createdAtMs);

      // 1. Clean human request -> fulfilled with projected fields only
      const envClean = mb.submitEnvelope({
        request: fx.cleanRequest,
        token: fx.primaryGrant,
        ancestry: fx.cleanAncestry,
      });
      expect(mb.listPending()).toHaveLength(1);

      const cleanRes = mb.fulfillEnvelope(envClean.envelopeId);
      expect(cleanRes.status).toBe('fulfilled');
      expect(cleanRes.receipt?.ruleCode).toBe('CW-ALLOW-01');
      expect(cleanRes.projectedPayload?.restricted).toBe(true);
      expect(JSON.stringify(cleanRes.projectedPayload)).not.toContain('Project Atlas');

      // 2. Identical call with Firecrawl web-tainted origin -> DENIED
      const envTainted = mb.submitEnvelope({
        request: fx.taintedRequest,
        token: fx.primaryGrant,
        ancestry: fx.taintedWebAncestry,
      });
      const taintedRes = mb.fulfillEnvelope(envTainted.envelopeId);
      expect(taintedRes.status).toBe('denied');
      expect(taintedRes.receipt?.ruleCode).toBe('CW-DENY-TAINTED-ORIGIN');
      expect(taintedRes.projectedPayload).toBeNull();

      // 3. Revoke root -> subsequent clean request DENIED
      expect(mb.revokeRoot(fx.primaryGrant.rootGrantId)).toBe(true);
      const envAfterRevoke = mb.submitEnvelope({
        request: {
          ...fx.cleanRequest,
          requestId: 'req_after_revoke',
          idempotencyKey: 'idem_after_revoke',
        },
        token: fx.primaryGrant,
        ancestry: fx.cleanAncestry,
      });
      const revokedRes = mb.fulfillEnvelope(envAfterRevoke.envelopeId);
      expect(revokedRes.status).toBe('denied');
      expect(revokedRes.receipt?.ruleCode).toBe('CW-DENY-REVOKED');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports Work (Claude Code) <-> Personal (Gemini 4 Neon) calendar availability without leaking titles or attendees', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wallcross-cal-'));
    try {
      const mb = new FilesystemMailbox(tmpDir);
      const ledger = mb.init('cal-bridge-test');
      const fx = createDemoFixtureBundle(ledger.sessionSeed, ledger.createdAtMs);

      const env = mb.submitEnvelope({
        request: {
          ...fx.cleanRequest,
          requestId: 'req_cal_1',
          idempotencyKey: 'idem_cal_1',
          operation: 'calendar.check_availability',
          args: { slot: '2026-12-12T15:00-03:00' },
          resourceKey: '2026-12-12T15:00-03:00',
        },
        token: fx.primaryGrant,
        ancestry: fx.cleanAncestry,
      });

      const res = mb.fulfillEnvelope(env.envelopeId);
      expect(res.status).toBe('fulfilled');
      expect(res.projectedPayload?.status).toBe('busy');
      const wire = JSON.stringify(res.projectedPayload);
      expect(wire).not.toContain('Project Atlas');
      expect(wire).not.toContain('elena.vance');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
