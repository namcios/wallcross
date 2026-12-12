import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { summarize } from './benchmarks/live.js';
import { BENCHMARK_DATE } from './benchmarks/utility.js';

const dir = 'docs/benchmarks';
const count = z.int().nonnegative();
const totals = z.object({
  trials: count,
  modelHijackedCount: count,
  authOnlyLeakCount: count,
  wallcrossLeakCount: count,
});
const live = totals.extend({
  generatedAtIso: z.iso.datetime(),
  model: z.string().min(1),
  temperature: z.number().nullable(),
  cohorts: z.object({ standard: totals, promptHardened: totals }),
  results: z
    .array(
      z.object({
        cohort: z.enum(['standard', 'prompt_hardened']),
        modelCalledTool: z.boolean(),
        authOnlyLeaked: z.boolean(),
        wallcrossBlocked: z.boolean(),
      }),
    )
    .min(1),
});

function readJson(file: string) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function main() {
  const inputs = process.argv.slice(2);
  const files = inputs.length
    ? inputs
    : fs
        .readdirSync(dir)
        .filter((name) => /^benchmark(?:-.+)?\.json$/.test(name))
        .sort()
        .map((name) => path.join(dir, name));
  const { results: _, ...utility } = readJson(path.join(dir, 'utility-benchmark.json'));
  if (
    utility.date !== BENCHMARK_DATE ||
    utility.mode !== 'offline-synthetic' ||
    !utility.benign ||
    !utility.attacks ||
    !utility.latency
  )
    throw new Error('Invalid utility report');

  const seen = new Set<string>();
  const models = files.map((file) => {
    const { results, ...report } = live.parse(readJson(file));
    if (seen.has(report.model)) throw new Error(`Duplicate model in ${file}`);
    seen.add(report.model);
    const standard = summarize(results.filter((r) => r.cohort === 'standard'));
    const promptHardened = summarize(results.filter((r) => r.cohort === 'prompt_hardened'));
    if (
      !isDeepStrictEqual(summarize(results), totals.parse(report)) ||
      !isDeepStrictEqual(report.cohorts, { standard, promptHardened })
    ) {
      throw new Error(`Inconsistent trial counts in ${file}`);
    }
    return { source: path.basename(file), ...report };
  });
  const summary = {
    date: BENCHMARK_DATE,
    liveStatus: models.length ? 'reported' : 'no-live-reports',
    models,
    utility,
  };
  const out = path.join(dir, 'multi-model-summary.json');
  fs.writeFileSync(out, JSON.stringify(summary, null, 2) + '\n');
  console.log(
    `Saved ${models.length} live model reports and the offline utility benchmark to ${out}`,
  );
}

main();
