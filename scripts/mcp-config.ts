import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';

// No executable, path, credential or arbitrary env override is accepted from JSON.
const slug = z
  .string()
  .max(64)
  .regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
const pair = z.strictObject({
  id: slug,
  zoneA: z.strictObject({ role: z.literal('private'), server: slug }),
  zoneB: z.strictObject({ role: z.literal('public'), server: slug }),
});
const manifest = z.strictObject({ version: z.literal(1), pairs: z.array(pair).min(1) });

export function validateManifest(input: unknown) {
  const parsed = manifest.safeParse(input);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.') || 'root');
    throw new Error(`Invalid zones manifest at ${fields.join(', ')}`);
  }
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const { id, zoneA, zoneB } of parsed.data.pairs) {
    if (ids.has(id)) throw new Error('Duplicate zone pair id');
    ids.add(id);
    for (const { server } of [zoneA, zoneB]) {
      if (names.has(server)) throw new Error('Duplicate MCP server name');
      names.add(server);
    }
  }
  return parsed.data;
}

export function generateMcpConfig(input: unknown, serverName?: string) {
  const { pairs } = validateManifest(input);
  const cli = createRequire(__filename).resolve('tsx/cli');
  const bridge = path.resolve(__dirname, '../packages/mcp-bridge/src/server.ts');
  const entries = pairs.flatMap(({ id, zoneA, zoneB }) =>
    [zoneA, zoneB].map(
      ({ role, server }) =>
        [
          server,
          {
            command: process.execPath,
            args: [cli, bridge],
            env: {
              WALLCROSS_ZONE: role,
              WALLCROSS_MAILBOX_DIR: path.join(os.homedir(), '.wallcross-mailbox', id),
              WALLCROSS_SESSION_SEED: id,
            },
          },
        ] as const,
    ),
  );
  const selected =
    serverName === undefined ? entries : entries.filter(([name]) => name === serverName);
  if (!selected.length) throw new Error('Unknown MCP server name');
  return { mcpServers: Object.fromEntries(selected) };
}
