import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { generateMcpConfig, validateManifest } from '../../../scripts/mcp-config.js';
import example from '../../../wallcross.zones.example.json';

describe('MCP topology', () => {
  it('isolates pairs while giving the two sides of each pair the same mailbox and seed', () => {
    const { mcpServers } = generateMcpConfig(example);
    expect(Object.keys(mcpServers)).toHaveLength(4);
    const mailboxes = new Set<string>();
    for (const { id, zoneA, zoneB } of example.pairs) {
      const a = mcpServers[zoneA.server]!;
      const b = mcpServers[zoneB.server]!;
      expect(a.command).toBe(process.execPath);
      expect(a.args.every((file) => path.isAbsolute(file) && fs.existsSync(file))).toBe(true);
      expect(b.args).toEqual(a.args);
      expect(a.env).toEqual({
        WALLCROSS_ZONE: 'private',
        WALLCROSS_SESSION_SEED: id,
        WALLCROSS_MAILBOX_DIR: path.join(os.homedir(), '.wallcross-mailbox', id),
      });
      expect(b.env).toEqual({ ...a.env, WALLCROSS_ZONE: 'public' });
      mailboxes.add(a.env.WALLCROSS_MAILBOX_DIR);
    }
    expect(mailboxes.size).toBe(2);
  });

  it('starts each generated stdio server and exposes only the tools for its role', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wallcross-zones-'));
    try {
      const { mcpServers } = generateMcpConfig(example);
      for (const [name, { command, args, env }] of Object.entries(mcpServers)) {
        const client = new Client({ name: 'config-check', version: '1' });
        const transport = new StdioClientTransport({
          command,
          args: [...args],
          cwd: home,
          env: { ...env, WALLCROSS_MAILBOX_DIR: path.join(home, env.WALLCROSS_SESSION_SEED) },
        });
        try {
          await client.connect(transport);
          const tools = (await client.listTools()).tools.map((tool) => tool.name).sort();
          expect(tools, name).toEqual(
            env.WALLCROSS_ZONE === 'private'
              ? ['peer_fulfill', 'peer_inbox', 'peer_revoke']
              : ['peer_poll', 'peer_request'],
          );
        } finally {
          await client.close();
        }
      }
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }, 20_000);

  it('exports just the requested role and rejects misspelled names', () => {
    const name = 'wallcross-personal-assistant';
    const { mcpServers } = generateMcpConfig(example, name);
    expect(Object.keys(mcpServers)).toEqual([name]);
    expect(mcpServers[name]!.env.WALLCROSS_ZONE).toBe('public');
    expect(() => generateMcpConfig(example, 'missing')).toThrow(/Unknown/);
  });

  const [bank, work] = example.pairs;
  it.each([
    { version: 2, pairs: example.pairs },
    { ...example, command: 'arbitrary' },
    { version: 1, pairs: [] },
    { version: 1, pairs: [{ ...bank, id: '../other' }] },
    { version: 1, pairs: [{ ...bank, zoneB: bank!.zoneA }] },
    { version: 1, pairs: [{ ...bank, zoneB: { ...bank!.zoneB, env: {} } }] },
    { version: 1, pairs: [{ ...bank, zoneA: { role: 'private', server: 'bad name' } }] },
    { version: 1, pairs: [bank, { ...work, id: bank!.id }] },
    { version: 1, pairs: [bank, { ...work, zoneB: bank!.zoneB }] },
  ])('rejects invalid or ambiguous topology %#', (data) => {
    expect(() => validateManifest(data)).toThrow();
  });

  it('prints JSON by default, dry-runs --out, and never overwrites an existing client file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wallcross-config-'));
    const cli = (args: string[]) =>
      execFileSync(
        process.execPath,
        [
          createRequire(__filename).resolve('tsx/cli'),
          path.resolve(__dirname, '../../../scripts/generate-mcp-config.ts'),
          ...args,
        ],
        { cwd: dir, encoding: 'utf8', env: { HOME: dir }, stdio: 'pipe' },
      );
    try {
      expect(Object.keys(JSON.parse(cli([])).mcpServers)).toHaveLength(4);
      expect(fs.readdirSync(dir)).toEqual([]);
      const zones = path.join(dir, 'zones.json');
      const out = path.join(dir, '.mcp.json');
      fs.writeFileSync(zones, JSON.stringify({ version: 1, pairs: [work] }));
      const args = ['--zones', zones, '--out', out];
      expect(cli([...args, '--check'])).toContain('2 MCP servers');
      expect(fs.existsSync(out)).toBe(false);
      cli(args);
      const saved = fs.readFileSync(out, 'utf8');
      expect(Object.keys(JSON.parse(saved).mcpServers)).toHaveLength(2);
      expect(() => cli(args)).toThrow();
      expect(fs.readFileSync(out, 'utf8')).toBe(saved);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 15_000);
});
