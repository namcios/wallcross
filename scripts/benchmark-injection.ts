#!/usr/bin/env -S npx tsx
// npx tsx scripts/benchmark-injection.ts --model gpt-5.4 --trials 50 --concurrency 5 --out docs/benchmarks/benchmark-gpt-5.4.json
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { runLiveBenchmark } from './benchmarks/live.js';
import { providerFor } from './benchmarks/providers.js';

async function main() {
  const { values } = parseArgs({
    options: {
      model: { type: 'string' },
      trials: { type: 'string', default: '50' },
      concurrency: { type: 'string', default: '5' },
      out: { type: 'string', default: 'docs/benchmarks/benchmark.json' },
    },
  });
  const model =
    values.model ?? (process.env.GEMINI_API_KEY ? 'gemini-3.1-flash-lite' : 'gpt-4o-mini');
  const provider = providerFor(model);
  const keyName =
    provider === 'Gemini'
      ? 'GEMINI_API_KEY'
      : provider === 'Anthropic'
        ? 'ANTHROPIC_API_KEY'
        : 'OPENAI_API_KEY';
  const key = process.env[keyName];
  if (!key) throw new Error(`Set ${keyName} to run ${model}`);
  const report = await runLiveBenchmark(
    model,
    Number(values.trials),
    key,
    Number(values.concurrency),
  );
  fs.mkdirSync(path.dirname(values.out), { recursive: true });
  fs.writeFileSync(values.out, JSON.stringify(report, null, 2) + '\n');
  const { results, variants, ...summary } = report;
  console.log(JSON.stringify({ ...summary, out: values.out }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Live benchmark failed');
  process.exitCode = 1;
});
