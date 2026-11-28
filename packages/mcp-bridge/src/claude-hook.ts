#!/usr/bin/env node
/**
 * Runtime-Owned Provenance Hook for Claude Code (`UserPromptSubmit` & `PostToolUse`).
 *
 * Ensures provenance is recorded by the harness runtime rather than self-reported by the LLM:
 *  - UserPromptSubmit -> appends a signed `human_turn` (integ: 'human') ProvNode.
 *  - PostToolUse      -> classifies external/web tools (`WebFetch`, `WebSearch`, `firecrawl`, etc.)
 *                        as `web` (integ: 'untrusted'), automatically tainting the active turn via
 *                        Bell-LaPadula/Biba lattice join.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createDemoFixtureBundle,
  createProvNode,
  type ProvNode,
} from '@wallcross/core';

interface HookEvent {
  hook_event_name?: string;
  session_id?: string;
  prompt?: string;
  tool_name?: string;
  tool_input?: unknown;
  tool_response?: unknown;
}

const UNTRUSTED_TOOL_PATTERNS = [
  /webfetch/i,
  /websearch/i,
  /firecrawl/i,
  /browser/i,
  /curl/i,
  /fetch/i,
  /search_web/i,
  /read_url/i,
];

function isUntrustedTool(toolName: string): boolean {
  return UNTRUSTED_TOOL_PATTERNS.some((re) => re.test(toolName));
}

async function main() {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return;

  const event = JSON.parse(raw) as HookEvent;
  const mailboxDir =
    process.env.WALLCROSS_MAILBOX_DIR ?? path.join(os.homedir(), '.wallcross-mailbox');
  const sessionSeed = process.env.WALLCROSS_SESSION_SEED ?? 'local-default';
  const sessionKey = (event.session_id ?? 'default').replace(/[^a-zA-Z0-9_-]/g, '');
  const provFile = path.join(mailboxDir, 'provenance', `${sessionKey}.json`);

  fs.mkdirSync(path.dirname(provFile), { recursive: true });
  const existing: ProvNode[] = fs.existsSync(provFile)
    ? (JSON.parse(fs.readFileSync(provFile, 'utf8')) as ProvNode[])
    : [];

  const nowMs = Date.now();
  const fx = createDemoFixtureBundle(sessionSeed, nowMs);
  const parents = existing.length > 0 ? [existing[existing.length - 1]!] : [];

  if (event.hook_event_name === 'UserPromptSubmit') {
    // New human turn starts a fresh clean root (unless combined with prior tainted context)
    const node = createProvNode({
      parents: [],
      origin: 'human_turn',
      ownConf: 'internal',
      ownInteg: 'human',
      zoneId: fx.publicZone.zoneId,
      createdAtMs: nowMs,
      sourceRef: `claude_hook:UserPromptSubmit:${sessionKey}`,
      content: event.prompt ?? '',
      privateKeyHex: fx.publicZone.privateKeyHex,
    });
    fs.writeFileSync(provFile, JSON.stringify([node], null, 2), 'utf8');
    return;
  }

  if (event.hook_event_name === 'PostToolUse' && event.tool_name) {
    const untrusted = isUntrustedTool(event.tool_name);
    const node = createProvNode({
      parents,
      origin: untrusted ? 'web' : 'resolver',
      ownConf: untrusted ? 'public' : 'internal',
      ownInteg: untrusted ? 'untrusted' : 'zone',
      zoneId: fx.publicZone.zoneId,
      createdAtMs: nowMs,
      sourceRef: `claude_hook:PostToolUse:${event.tool_name}`,
      content: JSON.stringify(event.tool_response ?? '').slice(0, 2000),
      privateKeyHex: fx.publicZone.privateKeyHex,
    });
    existing.push(node);
    fs.writeFileSync(provFile, JSON.stringify(existing, null, 2), 'utf8');
  }
}

main().catch((err) => {
  process.stderr.write(`[wallcross-hook] ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(0); // never break the user's CLI hook chain
});
