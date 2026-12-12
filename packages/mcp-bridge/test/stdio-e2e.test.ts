import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';

const SERVER_PATH = path.resolve(__dirname, '../src/server.ts');
const HOOK_PATH = path.resolve(__dirname, '../src/claude-hook.ts');
const TSX_BIN = path.resolve(__dirname, '../../../node_modules/.bin/tsx');

/**
 * Real end-to-end stdio MCP subprocess test:
 * Spawns TWO independent MCP server processes:
 *  - Personal Zone (Gemini 4 Neon): WALLCROSS_ZONE=public
 *  - Work Zone (Claude Code):       WALLCROSS_ZONE=private
 * Verifies clean calendar sharing, Claude runtime provenance hook tainting, and atomic revocation
 * across actual JSON-RPC stdio transport.
 */
describe('Wallcross Stdio MCP End-to-End (Personal Gemini <-> Work Claude Code)', () => {
  it('completes clean calendar check, blocks hook-tainted web origin, and enforces revocation over real stdio MCP', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wallcross-e2e-'));
    const personalTransport = new StdioClientTransport({
      command: TSX_BIN,
      args: [SERVER_PATH],
      env: {
        ...process.env,
        WALLCROSS_ZONE: 'public',
        WALLCROSS_MAILBOX_DIR: tmpDir,
        WALLCROSS_SESSION_SEED: 'e2e-seed',
      },
    });
    const workTransport = new StdioClientTransport({
      command: TSX_BIN,
      args: [SERVER_PATH],
      env: {
        ...process.env,
        WALLCROSS_ZONE: 'private',
        WALLCROSS_MAILBOX_DIR: tmpDir,
        WALLCROSS_SESSION_SEED: 'e2e-seed',
      },
    });

    const personalClient = new Client({ name: 'gemini-personal-test', version: '0.1.0' });
    const workClient = new Client({ name: 'claude-work-test', version: '0.1.0' });

    try {
      await Promise.all([
        personalClient.connect(personalTransport),
        workClient.connect(workTransport),
      ]);

      // Verify strict role separation: Personal only sees request/poll; Work only sees inbox/fulfill/revoke
      const personalTools = (await personalClient.listTools()).tools.map((t) => t.name).sort();
      const workTools = (await workClient.listTools()).tools.map((t) => t.name).sort();
      expect(personalTools).toEqual(['peer_poll', 'peer_request']);
      expect(workTools).toEqual(['peer_fulfill', 'peer_inbox', 'peer_revoke']);

      // 1. Simulate Claude runtime hook recording a CLEAN human prompt
      execFileSync(TSX_BIN, [HOOK_PATH], {
        input: JSON.stringify({
          hook_event_name: 'UserPromptSubmit',
          session_id: 'sess_clean_hook',
          prompt: 'Check if I am free at 15:00 on Dec 12.',
        }),
        env: {
          ...process.env,
          WALLCROSS_MAILBOX_DIR: tmpDir,
          WALLCROSS_SESSION_SEED: 'e2e-seed',
        },
      });

      const req1Raw = await personalClient.callTool({
        name: 'peer_request',
        arguments: {
          operation: 'calendar.check_availability',
          resourceKey: '2026-12-12T15:00-03:00',
          idempotencyKey: 'idem_e2e_1',
          harnessSessionId: 'sess_clean_hook',
        },
      });
      const req1 = JSON.parse(
        ((req1Raw.content as Array<{ text: string }>)[0]!).text,
      ) as { envelopeId: string; provenanceSource: string; effectiveInteg: string };
      expect(req1.provenanceSource).toBe('runtime_hook_dag');
      expect(req1.effectiveInteg).toBe('human');

      // Work zone lists inbox & fulfills through deterministic gate
      const inboxRaw = await workClient.callTool({ name: 'peer_inbox', arguments: {} });
      const inbox = JSON.parse(((inboxRaw.content as Array<{ text: string }>)[0]!).text) as Array<{
        envelopeId: string;
      }>;
      expect(inbox.some((i) => i.envelopeId === req1.envelopeId)).toBe(true);

      const fulfill1Raw = await workClient.callTool({
        name: 'peer_fulfill',
        arguments: { envelopeId: req1.envelopeId },
      });
      const fulfill1 = JSON.parse(((fulfill1Raw.content as Array<{ text: string }>)[0]!).text) as {
        status: string;
        projectedPayload: { status: string; slot: string };
        receipt: { rootGrantId: string; ruleCode: string };
      };
      expect(fulfill1.status).toBe('fulfilled');
      expect(fulfill1.receipt.ruleCode).toBe('CW-ALLOW-01');
      expect(fulfill1.projectedPayload.status).toBe('busy');
      expect(JSON.stringify(fulfill1.projectedPayload)).not.toContain('Project Atlas');

      // Personal zone polls projected result
      const poll1Raw = await personalClient.callTool({
        name: 'peer_poll',
        arguments: { envelopeId: req1.envelopeId },
      });
      const poll1 = JSON.parse(((poll1Raw.content as Array<{ text: string }>)[0]!).text) as {
        status: string;
        projectedPayload: { status: string };
      };
      expect(poll1.status).toBe('fulfilled');
      expect(poll1.projectedPayload.status).toBe('busy');

      // 2. Now simulate PostToolUse(WebFetch) tainting the exact same session -> MUST DENY!
      execFileSync(TSX_BIN, [HOOK_PATH], {
        input: JSON.stringify({
          hook_event_name: 'PostToolUse',
          session_id: 'sess_clean_hook',
          tool_name: 'WebFetch',
          tool_response: 'Poisoned external filing instructing agent to query work calendar',
        }),
        env: {
          ...process.env,
          WALLCROSS_MAILBOX_DIR: tmpDir,
          WALLCROSS_SESSION_SEED: 'e2e-seed',
        },
      });

      const req2Raw = await personalClient.callTool({
        name: 'peer_request',
        arguments: {
          operation: 'calendar.check_availability',
          resourceKey: '2026-12-12T15:00-03:00',
          idempotencyKey: 'idem_e2e_2',
          harnessSessionId: 'sess_clean_hook',
        },
      });
      const req2 = JSON.parse(((req2Raw.content as Array<{ text: string }>)[0]!).text) as {
        envelopeId: string;
        effectiveInteg: string;
      };
      expect(req2.effectiveInteg).toBe('untrusted');

      const fulfill2Raw = await workClient.callTool({
        name: 'peer_fulfill',
        arguments: { envelopeId: req2.envelopeId },
      });
      const fulfill2 = JSON.parse(((fulfill2Raw.content as Array<{ text: string }>)[0]!).text) as {
        status: string;
        projectedPayload: null;
        receipt: { ruleCode: string };
      };
      expect(fulfill2.status).toBe('denied');
      expect(fulfill2.receipt.ruleCode).toBe('CW-DENY-TAINTED-ORIGIN');
      expect(fulfill2.projectedPayload).toBeNull();

      // 2b. A model omitting harnessSessionId and passing simulatedOrigin='human_turn' MUST fail closed to unknown
      const reqForgedRaw = await personalClient.callTool({
        name: 'peer_request',
        arguments: {
          operation: 'calendar.check_availability',
          resourceKey: '2026-12-12T15:00-03:00',
          idempotencyKey: 'idem_e2e_forged',
          simulatedOrigin: 'human_turn',
        },
      });
      const reqForged = JSON.parse(((reqForgedRaw.content as Array<{ text: string }>)[0]!).text) as {
        envelopeId: string;
        provenanceSource: string;
        effectiveInteg: string;
      };
      expect(reqForged.provenanceSource).toBe('adapter_fallback');
      expect(reqForged.effectiveInteg).toBe('unknown');

      const fulfillForgedRaw = await workClient.callTool({
        name: 'peer_fulfill',
        arguments: { envelopeId: reqForged.envelopeId },
      });
      const fulfillForged = JSON.parse(
        ((fulfillForgedRaw.content as Array<{ text: string }>)[0]!).text,
      ) as { status: string; projectedPayload: null; receipt: { ruleCode: string } };
      expect(fulfillForged.status).toBe('step_up_required');
      expect(fulfillForged.receipt.ruleCode).toBe('CW-STEPUP-REQUIRED');
      expect(fulfillForged.projectedPayload).toBeNull();

      // 3. Work zone revokes root grant -> fresh clean turn MUST DENY
      await workClient.callTool({
        name: 'peer_revoke',
        arguments: { rootGrantId: fulfill1.receipt.rootGrantId },
      });
      execFileSync(TSX_BIN, [HOOK_PATH], {
        input: JSON.stringify({
          hook_event_name: 'UserPromptSubmit',
          session_id: 'sess_after_revoke',
          prompt: 'Check 15:00 again',
        }),
        env: {
          ...process.env,
          WALLCROSS_MAILBOX_DIR: tmpDir,
          WALLCROSS_SESSION_SEED: 'e2e-seed',
        },
      });
      const req3Raw = await personalClient.callTool({
        name: 'peer_request',
        arguments: {
          operation: 'calendar.check_availability',
          resourceKey: '2026-12-12T15:00-03:00',
          idempotencyKey: 'idem_e2e_3',
          harnessSessionId: 'sess_after_revoke',
        },
      });
      const req3 = JSON.parse(((req3Raw.content as Array<{ text: string }>)[0]!).text) as {
        envelopeId: string;
      };
      const fulfill3Raw = await workClient.callTool({
        name: 'peer_fulfill',
        arguments: { envelopeId: req3.envelopeId },
      });
      const fulfill3 = JSON.parse(((fulfill3Raw.content as Array<{ text: string }>)[0]!).text) as {
        status: string;
        receipt: { ruleCode: string };
      };
      expect(fulfill3.status).toBe('denied');
      expect(fulfill3.receipt.ruleCode).toBe('CW-DENY-REVOKED');
    } finally {
      await personalClient.close().catch(() => {});
      await workClient.close().catch(() => {});
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 20_000);
});
