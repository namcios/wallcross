#!/usr/bin/env node
/**
 * Wallcross Thin Stdio MCP Bridge.
 *
 * Launch once per trust zone with separate identity & external config path:
 *   Work Zone (Claude Code):
 *     WALLCROSS_ZONE=private WALLCROSS_MAILBOX_DIR=~/.wallcross-mailbox tsx src/server.ts
 *   Personal Zone (Gemini 4 Neon / Antigravity):
 *     WALLCROSS_ZONE=public  WALLCROSS_MAILBOX_DIR=~/.wallcross-mailbox tsx src/server.ts
 *
 * External config (outside the frozen Hack Brasil repo per Rule 8.4):
 *   WALLCROSS_CONFIG_PATH=~/.wallcross-private/config.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  createDemoFixtureBundle,
  createProvNode,
  type ProvNode,
  type ProvenanceOrigin,
  type WallcrossOperation,
} from '@wallcross/core';
import { FilesystemMailbox } from './mailbox.js';

interface ExternalZoneConfig {
  mailboxDir?: string;
  sessionSeed?: string;
  /** Optional custom local vault records (e.g. calendar slots synced by an external script) */
  vault?: Record<string, Record<string, unknown>>;
}

function loadExternalConfig(): ExternalZoneConfig {
  const cfgPath = process.env.WALLCROSS_CONFIG_PATH;
  if (!cfgPath || !fs.existsSync(cfgPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as ExternalZoneConfig;
  } catch {
    return {};
  }
}

const extCfg = loadExternalConfig();
const zoneRole = (process.env.WALLCROSS_ZONE ?? 'public') as 'public' | 'private';
const mailboxDir =
  process.env.WALLCROSS_MAILBOX_DIR ??
  extCfg.mailboxDir ??
  path.join(os.homedir(), '.wallcross-mailbox');
const sessionSeed =
  process.env.WALLCROSS_SESSION_SEED ?? extCfg.sessionSeed ?? 'local-default';

const mailbox = new FilesystemMailbox(mailboxDir);
const ledger = mailbox.init(sessionSeed);
const fx = createDemoFixtureBundle(ledger.sessionSeed, ledger.createdAtMs);

function loadRuntimeProvenance(sessionKey?: string): ProvNode[] | null {
  if (!sessionKey) return null;
  const clean = sessionKey.replace(/[^a-zA-Z0-9_-]/g, '');
  const provFile = path.join(mailboxDir, 'provenance', `${clean}.json`);
  if (!fs.existsSync(provFile)) return null;
  try {
    const nodes = JSON.parse(fs.readFileSync(provFile, 'utf8')) as ProvNode[];
    return nodes.length > 0 ? nodes : null;
  } catch {
    return null;
  }
}

const server = new McpServer({
  name: `wallcross-mcp-${zoneRole}`,
  version: '0.1.0',
});

if (zoneRole === 'public') {
  // Caller Zone (Personal / Public Research, e.g. Gemini 4 Neon / Antigravity)
  server.tool(
    'peer_request',
    'Submit a typed, provenance-attested cross-zone request to the owning zone mailbox.',
    {
      operation: z.enum(['compliance.check_restricted_status', 'calendar.check_availability']),
      resourceKey: z.string().min(1).max(64),
      idempotencyKey: z.string().min(1).max(128),
      harnessSessionId: z
        .string()
        .optional()
        .describe('Optional runtime-instrumented session id to attach signed hook provenance.'),
      simulatedOrigin: z
        .enum(['human_turn', 'web', 'unattested_session'])
        .optional()
        .describe('Used only when no runtime hook provenance file exists; defaults fail-closed to unattested_session.'),
      sourceRef: z.string().default('mcp_client_session'),
    },
    async ({
      operation,
      resourceKey,
      idempotencyKey,
      harnessSessionId,
      simulatedOrigin,
      sourceRef,
    }) => {
      const nowMs = Date.now();
      const hookAncestry = loadRuntimeProvenance(harnessSessionId);

      let ancestry: ProvNode[];
      let leafId: string;

      if (hookAncestry) {
        ancestry = hookAncestry;
        leafId = hookAncestry[hookAncestry.length - 1]!.id;
      } else {
        // Fail closed: uninstrumented harnesses default to `unattested_session` (integ: 'unknown').
        // Model-supplied simulatedOrigin is ignored unless WALLCROSS_ALLOW_SIMULATED_ORIGIN=1 is explicitly enabled for local testing.
        const allowSimulated = process.env.WALLCROSS_ALLOW_SIMULATED_ORIGIN === '1';
        const origin: ProvenanceOrigin =
          allowSimulated && simulatedOrigin ? simulatedOrigin : 'unattested_session';
        const ownInteg =
          origin === 'human_turn' ? 'human' : origin === 'web' ? 'untrusted' : 'unknown';
        const provNode = createProvNode({
          parents: [],
          origin,
          ownConf: 'public',
          ownInteg,
          zoneId: fx.publicZone.zoneId,
          createdAtMs: nowMs,
          sourceRef,
          content: `${operation}:${resourceKey}`,
          privateKeyHex: fx.publicZone.privateKeyHex,
        });
        ancestry = [provNode];
        leafId = provNode.id;
      }

      const primaryGrant = Object.values(ledger.grants)[0]!.token;
      const args: Record<string, string> =
        operation === 'calendar.check_availability'
          ? { slot: resourceKey }
          : { ticker: resourceKey };

      const env = mailbox.submitEnvelope({
        request: {
          requestId: `req_${nowMs.toString(36)}`,
          idempotencyKey,
          callerZoneId: fx.publicZone.zoneId,
          targetZoneId: fx.privateZone.zoneId,
          operation: operation as WallcrossOperation,
          args,
          resourceKey,
          contextLeafIds: [leafId],
          requestedAtMs: nowMs,
        },
        token: primaryGrant,
        ancestry,
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                envelopeId: env.envelopeId,
                status: env.status,
                provenanceSource: hookAncestry ? 'runtime_hook_dag' : 'adapter_fallback',
                leafNodeId: leafId,
                effectiveInteg: ancestry[ancestry.length - 1]!.integ,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    'peer_poll',
    'Poll the mailbox for the projected result and signed decision receipt of a prior request.',
    {
      envelopeId: z.string().min(1),
    },
    async ({ envelopeId }) => {
      const env = mailbox.getEnvelope(envelopeId);
      if (!env) {
        return { content: [{ type: 'text', text: JSON.stringify({ error: 'Not found' }) }] };
      }
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                envelopeId: env.envelopeId,
                status: env.status,
                projectedPayload: env.projectedPayload ?? null,
                receipt: env.receipt ?? null,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );
} else {
  // Owning Zone (Work / Private M&A, e.g. Claude Code)
  server.tool(
    'peer_inbox',
    'List pending cross-zone envelopes awaiting deterministic release-gate evaluation.',
    {},
    async () => {
      const pending = mailbox.listPending();
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              pending.map((e) => ({
                envelopeId: e.envelopeId,
                callerZoneId: e.request.callerZoneId,
                operation: e.request.operation,
                resourceKey: e.request.resourceKey,
                createdAtMs: e.createdAtMs,
              })),
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    'peer_fulfill',
    'Evaluate a pending envelope through the deterministic @wallcross/core release gate and write only projected output + signed receipt.',
    {
      envelopeId: z.string().min(1),
    },
    async ({ envelopeId }) => {
      const result = mailbox.fulfillEnvelope(envelopeId, {
        enforceProvenance: true,
        customVault: extCfg.vault,
      });
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                envelopeId: result.envelopeId,
                status: result.status,
                receipt: result.receipt,
                projectedPayload: result.projectedPayload ?? null,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.tool(
    'peer_revoke',
    'Immediately revoke a root grant so all subsequent requests and descendant tokens are denied.',
    {
      rootGrantId: z.string().min(1),
    },
    async ({ rootGrantId }) => {
      const ok = mailbox.revokeRoot(rootGrantId);
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok, rootGrantId }) }],
      };
    },
  );
}

const transport = new StdioServerTransport();
await server.connect(transport);
