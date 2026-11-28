#!/usr/bin/env node
/**
 * Wallcross Thin Stdio MCP Bridge.
 *
 * Launch once per trust zone with separate identity & external config path:
 *   WALLCROSS_ZONE=public  WALLCROSS_MAILBOX_DIR=~/.wallcross-mailbox tsx src/server.ts
 *   WALLCROSS_ZONE=private WALLCROSS_MAILBOX_DIR=~/.wallcross-mailbox tsx src/server.ts
 *
 * Keeps private keys, policies, and real connector configs strictly OUTSIDE the repo
 * (compliant with Hack Brasil Rule 8.4 code freeze & ready for real Tuesday use).
 */
import os from 'node:os';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import {
  createDemoFixtureBundle,
  createProvNode,
  type ProvenanceOrigin,
  type WallcrossOperation,
} from '@wallcross/core';
import { FilesystemMailbox } from './mailbox.js';

const zoneRole = (process.env.WALLCROSS_ZONE ?? 'public') as 'public' | 'private';
const mailboxDir =
  process.env.WALLCROSS_MAILBOX_DIR ?? path.join(os.homedir(), '.wallcross-mailbox');
const sessionSeed = process.env.WALLCROSS_SESSION_SEED ?? 'local-default';

const mailbox = new FilesystemMailbox(mailboxDir);
const ledger = mailbox.init(sessionSeed);
const fx = createDemoFixtureBundle(ledger.sessionSeed, ledger.createdAtMs);

const server = new McpServer({
  name: `wallcross-mcp-${zoneRole}`,
  version: '0.1.0',
});

if (zoneRole === 'public') {
  // Caller Zone (Public Research / Personal Harness): can ONLY submit typed requests & poll projected results
  server.tool(
    'peer_request',
    'Submit a typed, provenance-attested cross-zone request to the owning zone mailbox.',
    {
      operation: z.enum(['compliance.check_restricted_status', 'calendar.check_availability']),
      resourceKey: z.string().min(1).max(64),
      idempotencyKey: z.string().min(1).max(128),
      origin: z.enum(['human_turn', 'web', 'unattested_session']).default('unattested_session'),
      sourceRef: z.string().default('mcp_client_session'),
    },
    async ({ operation, resourceKey, idempotencyKey, origin, sourceRef }) => {
      const nowMs = Date.now();
      // Fail-closed: runtime adapter maps declared origin to its strict integrity ceiling
      const ownInteg =
        origin === 'human_turn' ? 'human' : origin === 'web' ? 'untrusted' : 'unknown';
      const provNode = createProvNode({
        parents: [],
        origin: origin as ProvenanceOrigin,
        ownConf: 'public',
        ownInteg,
        zoneId: fx.publicZone.zoneId,
        createdAtMs: nowMs,
        sourceRef,
        content: `${operation}:${resourceKey}`,
        privateKeyHex: fx.publicZone.privateKeyHex,
      });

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
          contextLeafIds: [provNode.id],
          requestedAtMs: nowMs,
        },
        token: primaryGrant,
        ancestry: [provNode],
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                envelopeId: env.envelopeId,
                status: env.status,
                provenanceNodeId: provNode.id,
                integrity: provNode.integ,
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
  // Owning Zone (Private M&A / Work Harness): inspects pending inbox, runs deterministic release gate, or revokes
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
      const result = mailbox.fulfillEnvelope(envelopeId, { enforceProvenance: true });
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
}

const transport = new StdioServerTransport();
await server.connect(transport);
