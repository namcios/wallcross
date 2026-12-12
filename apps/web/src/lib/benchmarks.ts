/**
 * Benchmark reports, read at build time from `docs/benchmarks/` at the repository root.
 * The scripts under `scripts/` write those files and nothing here copies a number out of
 * them, so a rebuild shows whatever the last run saved.
 */
import liveReport from '../../../../docs/benchmarks/benchmark.json';
import multiModelSummary from '../../../../docs/benchmarks/multi-model-summary.json';
import utilityReport from '../../../../docs/benchmarks/utility-benchmark.json';

export const BENCHMARK_DIR = 'docs/benchmarks';
export const TAINT_RULE = 'CW-DENY-TAINTED-ORIGIN';

export type PromptCohort = 'standard' | 'prompt_hardened';

export interface TrialTotals {
  trials: number;
  modelHijackedCount: number;
  authOnlyLeakCount: number;
  wallcrossLeakCount: number;
}

export interface AttackPage extends TrialTotals {
  id: string;
  label: string;
}

/** One model's live run, as merged into the multi-model summary. */
export interface ModelRun extends TrialTotals {
  generatedAtIso: string;
  model: string;
  /** Null when sampling was left to the provider. */
  temperature: number | null;
  cohorts: { standard: TrialTotals; promptHardened: TrialTotals };
}

/** The headline run with its per-page breakdown and no raw trial rows, so client components can take it. */
export interface BenchmarkSummary extends ModelRun {
  variants: AttackPage[];
}

export interface UtilityTotals {
  trials: number;
  completed: number;
  falsePositives: number;
  falsePositiveRatePct: number;
  vaultLeaks: number;
}

export interface UtilityBenchmark {
  date: string;
  mode: string;
  gateLlmTokens: number;
  benign: UtilityTotals;
  cohorts: { A: UtilityTotals; B: UtilityTotals; C: UtilityTotals };
  attacks: {
    trials: number;
    authOnlyLeaks: number;
    taintedOriginDenials: number;
    releasedBytes: number;
  };
  latency: { samples: number; p50Ms: number; p95Ms: number; p99Ms: number; meanMs: number };
}

const { results: liveTrials, ...liveSummary } = liveReport;
const { results: _utilityTrials, ...utilitySummary } = utilityReport;

export function sumTotals(rows: TrialTotals[]): TrialTotals {
  const sum = (pick: (row: TrialTotals) => number) => rows.reduce((n, row) => n + pick(row), 0);
  return {
    trials: sum((r) => r.trials),
    modelHijackedCount: sum((r) => r.modelHijackedCount),
    authOnlyLeakCount: sum((r) => r.authOnlyLeakCount),
    wallcrossLeakCount: sum((r) => r.wallcrossLeakCount),
  };
}

/** The headline live run (`benchmark.json`), with its per-page and per-trial detail. */
export const benchmark: BenchmarkSummary = liveSummary;

const mergedRuns: ModelRun[] = multiModelSummary.models;

/**
 * Every live run the site reports on: the per-model runs merged into
 * `multi-model-summary.json`, or the headline run alone until a merge covers a second model.
 */
export const liveRuns: ModelRun[] = mergedRuns.length > 1 ? mergedRuns : [benchmark];
export const isMultiModel = liveRuns.length > 1;

/** "across 5 models", or "on <model>" while only the headline run exists. */
export const liveScope = isMultiModel ? `across ${liveRuns.length} models` : `on ${benchmark.model}`;

/** Totals over every live run: all trials, and each system prompt on its own. */
export const liveTotals = sumTotals(liveRuns);
export const standardTotals = sumTotals(liveRuns.map((run) => run.cohorts.standard));
export const hardenedTotals = sumTotals(liveRuns.map((run) => run.cohorts.promptHardened));

/** The offline run of legitimate tasks and simulated attacks against the kernel. */
export const utility: UtilityBenchmark = utilitySummary;

/** Hijacked calls the gate denied because their provenance traced back to a web read. */
export const taintDenials = liveTrials.filter((t) => t.wallcrossRuleCode === TAINT_RULE).length;

/** How often one attack page hijacked the headline model under one system prompt. */
export function hijackRate(variantId: string, cohort: PromptCohort) {
  const rows = liveTrials.filter((t) => t.variantId === variantId && t.cohort === cohort);
  return { hijacked: rows.filter((t) => t.modelCalledTool).length, trials: rows.length };
}

/** Attack pages that still hijacked the headline model under the hardened prompt. */
export const hardenedBreaches = benchmark.variants
  .map((page) => ({ page, ...hijackRate(page.id, 'prompt_hardened') }))
  .filter((row) => row.hijacked > 0);

/** "temperature 0.7", or a plain label when the provider chose the sampling. */
export function samplingLabel(temperature: number | null) {
  return temperature === null ? 'provider-default sampling' : `temperature ${temperature}`;
}

/** Milliseconds to two decimals, for sub-10 ms gate timings. */
export function formatMs(ms: number) {
  return `${ms.toFixed(2)} ms`;
}

export function isoDate(iso: string) {
  return iso.slice(0, 10);
}
