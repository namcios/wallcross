import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { generateMcpConfig } from './mcp-config.js';

function main() {
  const { values } = parseArgs({
    options: {
      zones: {
        type: 'string',
        default: path.resolve(__dirname, '../wallcross.zones.example.json'),
      },
      server: { type: 'string' },
      out: { type: 'string' },
      check: { type: 'boolean' },
    },
  });
  const source = fs.readFileSync(values.zones, 'utf8');
  let input: unknown;
  try {
    input = JSON.parse(source);
  } catch {
    throw new Error('Invalid JSON in zones manifest');
  }
  const config = generateMcpConfig(input, values.server);
  if (values.check) {
    console.log(
      `Validated ${Object.keys(config.mcpServers).length} MCP servers. No files written.`,
    );
    return;
  }
  const json = JSON.stringify(config, null, 2) + '\n';
  if (values.out === undefined) process.stdout.write(json);
  else fs.writeFileSync(values.out, json, { flag: 'wx', mode: 0o600 });
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : 'MCP configuration failed');
  process.exitCode = 1;
}
