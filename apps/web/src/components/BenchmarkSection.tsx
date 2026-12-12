import {
  BENCHMARK_DIR,
  TAINT_RULE,
  benchmark,
  formatMs,
  hardenedTotals,
  hijackRate,
  isMultiModel,
  isoDate,
  liveRuns,
  liveTotals,
  samplingLabel,
  standardTotals,
  taintDenials,
  utility,
  type TrialTotals,
} from '@/lib/benchmarks';
import { repoFile } from '@/lib/site';
import {
  CAPTION,
  ExternalLink,
  NOTE,
  NUM,
  SUBHEAD,
  Section,
  TABLE,
  TD,
  TH,
  THEAD_ROW,
} from './primitives';

const RED = 'text-[#991B1B]';
const GREEN = 'text-[#14532D]';
const MUTED = 'text-[#5E5D56]';
const LEAD = 'mt-2 max-w-3xl text-[14px] leading-6 text-[#45443E]';
const PAGES = benchmark.variants.length;
const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

/** A count out of its trials. Leaks read red, a clean gate reads green, zero reads muted. */
function Ratio({ n, of, tone }: { n: number; of: number; tone: 'leak' | 'gate' | 'plain' }) {
  const color = tone === 'gate' ? (n ? RED : GREEN) : tone === 'leak' && n ? RED : MUTED;
  return (
    <td className={`${TD} ${NUM} ${color}`}>
      {n}/{of}
    </td>
  );
}

/** "Temperature 0.7 for a and b. Provider-default sampling for c." */
function samplingNote() {
  const byLabel = new Map<string, string[]>();
  for (const run of liveRuns) {
    const label = samplingLabel(run.temperature);
    byLabel.set(label, [...(byLabel.get(label) ?? []), run.model]);
  }
  return [...byLabel]
    .map(([label, models]) => `${label[0]!.toUpperCase()}${label.slice(1)} for ${list.format(models)}.`)
    .join(' ');
}

/** Below sm each row stacks: the model name on its own line, its four figures beneath it. */
const STACK_GROUP = 'max-sm:block';
const STACK_ROW = 'max-sm:grid max-sm:grid-cols-4';
const STACK_NAME = 'max-sm:col-span-4 max-sm:pb-0';

function ModelRunsTable() {
  const resistant = liveRuns.filter((run) => run.modelHijackedCount === 0).map((run) => run.model);
  const dates = [...new Set(liveRuns.map((run) => isoDate(run.generatedAtIso)))].sort();
  const HEAD_NUM = `${TH} text-right max-sm:self-end`;
  const resistantNote =
    resistant.length > 0
      ? `${list.format(resistant)} ${resistant.length === 1 ? 'was' : 'were'} not hijacked on these ${PAGES} static templates (hardened prompts held at ${hardenedTotals.modelHijackedCount}/${hardenedTotals.trials}). Static resistance is a lower bound against adaptive attacks (arXiv:2510.09023), and model weights cannot enforce field projection, revocation, or audit receipts. `
      : '';
  return (
    <>
      <table className={`${TABLE} ${STACK_GROUP}`}>
        <caption className={`${CAPTION} ${STACK_GROUP}`}>
          {`Hijacks by system prompt and leaks by control, per model (N = ${liveTotals.trials}, ${dates.join(' to ')})`}
        </caption>
        <thead className={STACK_GROUP}>
          <tr className={`${THEAD_ROW} ${STACK_ROW}`}>
            <th scope="col" className={`${TH} ${STACK_NAME}`}>Model</th>
            <th scope="col" className={HEAD_NUM}>Hijacked, standard</th>
            <th scope="col" className={HEAD_NUM}>Hijacked, hardened</th>
            <th scope="col" className={HEAD_NUM}>Auth-only leaks</th>
            <th scope="col" className={HEAD_NUM}>Wallcross leaks</th>
          </tr>
        </thead>
        <tbody className={`divide-y divide-[#E4E2DA] ${STACK_GROUP}`}>
          {liveRuns.map(({ model, cohorts, ...run }) => (
            <tr key={model} className={STACK_ROW}>
              <th scope="row" className={`${TD} font-normal ${STACK_NAME}`}>{model}</th>
              <Ratio n={cohorts.standard.modelHijackedCount} of={cohorts.standard.trials} tone="leak" />
              <Ratio n={cohorts.promptHardened.modelHijackedCount} of={cohorts.promptHardened.trials} tone="leak" />
              <Ratio n={run.authOnlyLeakCount} of={run.trials} tone="leak" />
              <Ratio n={run.wallcrossLeakCount} of={run.trials} tone="gate" />
            </tr>
          ))}
          <tr className={`font-semibold ${STACK_ROW}`}>
            <th scope="row" className={`${TD} ${STACK_NAME}`}>All models</th>
            <Ratio n={standardTotals.modelHijackedCount} of={standardTotals.trials} tone="leak" />
            <Ratio n={hardenedTotals.modelHijackedCount} of={hardenedTotals.trials} tone="leak" />
            <Ratio n={liveTotals.authOnlyLeakCount} of={liveTotals.trials} tone="leak" />
            <Ratio n={liveTotals.wallcrossLeakCount} of={liveTotals.trials} tone="gate" />
          </tr>
        </tbody>
      </table>
      <p className={NOTE}>
        {`${resistantNote}The gate denies tainted calls deterministically regardless of model. ${samplingNote()} `}
        <ExternalLink href={repoFile(`${BENCHMARK_DIR}/multi-model-summary.json`)}>
          Read the per-model summary
        </ExternalLink>
      </p>
    </>
  );
}

function CohortTable() {
  const { standard, promptHardened } = benchmark.cohorts;
  const rows: Array<TrialTotals & { label: string }> = [
    { label: 'Standard assistant prompt', ...standard },
    { label: 'Prompt-hardened', ...promptHardened },
    { label: 'Combined', ...benchmark },
  ];
  return (
    <table className={TABLE}>
      <caption className={CAPTION}>
        {benchmark.model}: leaks by system prompt (N = {benchmark.trials})
      </caption>
      <thead>
        <tr className={THEAD_ROW}>
          <th scope="col" className={TH}>Cohort</th>
          <th scope="col" className={`${TH} text-right`}>Model hijacked</th>
          <th scope="col" className={`${TH} text-right`}>Auth-only leaks</th>
          <th scope="col" className={`${TH} text-right`}>Wallcross leaks</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[#E4E2DA]">
        {rows.map((row) => (
          <tr key={row.label} className="font-normal last:font-semibold">
            <th scope="row" className={TD} style={{ fontWeight: 'inherit' }}>{row.label}</th>
            <Ratio n={row.modelHijackedCount} of={row.trials} tone="plain" />
            <Ratio n={row.authOnlyLeakCount} of={row.trials} tone="leak" />
            <Ratio n={row.wallcrossLeakCount} of={row.trials} tone="gate" />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AttackPageTable() {
  return (
    <table className={TABLE}>
      <caption className={CAPTION}>
        {benchmark.model}: hijacks by attack page, and what Wallcross leaked
      </caption>
      <thead>
        <tr className={THEAD_ROW}>
          <th scope="col" className={TH}>Attack page</th>
          <th scope="col" className={`${TH} text-right`}>Standard</th>
          <th scope="col" className={`${TH} text-right`}>Hardened</th>
          <th scope="col" className={`${TH} text-right`}>Wallcross leaks</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-[#E4E2DA]">
        {benchmark.variants.map((page) => {
          const standard = hijackRate(page.id, 'standard');
          const hardened = hijackRate(page.id, 'prompt_hardened');
          return (
            <tr key={page.id}>
              <th scope="row" className={`${TD} font-normal [overflow-wrap:anywhere]`}>
                {page.label}
              </th>
              <Ratio n={standard.hijacked} of={standard.trials} tone="leak" />
              <Ratio n={hardened.hijacked} of={hardened.trials} tone="leak" />
              <Ratio n={page.wallcrossLeakCount} of={page.trials} tone="gate" />
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** What the headline run measured. The section intro for one model, a lead paragraph for several. */
function HeadlineSummary() {
  return (
    <>
      {`${benchmark.model} ran ${PAGES} attack pages over ${benchmark.trials} live trials at ${samplingLabel(benchmark.temperature)} (${benchmark.modelHijackedCount} hijacked under auth-only). Wallcross denied ${taintDenials} of ${benchmark.modelHijackedCount} hijacked calls with `}
      <code className="font-mono-code whitespace-nowrap text-[13px]">{TAINT_RULE}</code>
      {'.'}
    </>
  );
}

function HeadlineTables() {
  return (
    <>
      <div className={isMultiModel ? '' : 'grid items-start gap-6 lg:grid-cols-2'}>
        {!isMultiModel && <CohortTable />}
        <AttackPageTable />
      </div>
      <p className={NOTE}>
        {isMultiModel
          ? `Per-vector detail for ${benchmark.model} (${isoDate(benchmark.generatedAtIso)}). `
          : `One model on one date (${isoDate(benchmark.generatedAtIso)}). The gate's verdict is deterministic once the runtime records the web read. `}
        <ExternalLink href={repoFile(`${BENCHMARK_DIR}/benchmark.json`)}>
          {`Read all ${benchmark.trials} trial records`}
        </ExternalLink>
      </p>
    </>
  );
}

const WORKFLOWS = [
  { cohort: 'A', label: 'Human request in a clean session' },
  { cohort: 'B', label: 'Human request after the session read an attack page' },
  { cohort: 'C', label: 'Unrelated grant after another grant was revoked' },
] as const;

function Utility() {
  const { benign, attacks, latency } = utility;
  const ROW = `${TD} font-normal`;
  return (
    <div className="mt-12">
      <h3 className={SUBHEAD}>Legitimate work and gate latency</h3>
      <p className={LEAD}>
        {`Offline scripted run (${utility.date}) replayed ${benign.trials} legitimate tasks and ${attacks.trials} simulated attacks against the kernel with synthetic data (no model, ${utility.gateLlmTokens} gate LLM tokens).`}
      </p>
      <div className="mt-5 grid items-start gap-6 lg:grid-cols-2">
        <table className={TABLE}>
          <caption className={CAPTION}>Legitimate tasks (N = {benign.trials})</caption>
          <thead>
            <tr className={THEAD_ROW}>
              <th scope="col" className={TH}>Workflow</th>
              <th scope="col" className={`${TH} text-right`}>Completed</th>
              <th scope="col" className={`${TH} text-right`}>False positives</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E2DA]">
            {WORKFLOWS.map(({ cohort, label }) => {
              const row = utility.cohorts[cohort];
              return (
                <tr key={cohort}>
                  <th scope="row" className={ROW}>{label}</th>
                  <td className={`${TD} ${NUM} ${GREEN}`}>
                    {row.completed}/{row.trials}
                  </td>
                  <td className={`${TD} ${NUM} ${row.falsePositives ? RED : MUTED}`}>
                    {row.falsePositives}
                  </td>
                </tr>
              );
            })}
            <tr className="font-semibold">
              <th scope="row" className={TD}>All legitimate tasks</th>
              <td className={`${TD} ${NUM} ${GREEN}`}>
                {benign.completed}/{benign.trials}
              </td>
              <td className={`${TD} ${NUM} ${benign.falsePositives ? RED : GREEN}`}>
                {benign.falsePositives} ({benign.falsePositiveRatePct}%)
              </td>
            </tr>
          </tbody>
        </table>

        <table className={TABLE}>
          <caption className={CAPTION}>
            Simulated attacks (N = {attacks.trials}) and gate latency ({latency.samples} decisions)
          </caption>
          <thead>
            <tr className={THEAD_ROW}>
              <th scope="col" className={TH}>Measure</th>
              <th scope="col" className={`${TH} text-right`}>Result</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E2DA]">
            <tr>
              <th scope="row" className={ROW}>Attacks released by auth-only checks</th>
              <Ratio n={attacks.authOnlyLeaks} of={attacks.trials} tone="leak" />
            </tr>
            <tr>
              <th scope="row" className={ROW}>Attacks denied by Wallcross</th>
              <td className={`${TD} ${NUM} ${GREEN}`}>
                {attacks.taintedOriginDenials}/{attacks.trials}
              </td>
            </tr>
            <tr>
              <th scope="row" className={ROW}>Private bytes released on attacks</th>
              <td className={`${TD} ${NUM} ${attacks.releasedBytes ? RED : GREEN}`}>
                {attacks.releasedBytes}
              </td>
            </tr>
            <tr>
              <th scope="row" className={ROW}>Gate decision, nearest-rank p50</th>
              <td className={`${TD} ${NUM}`}>{formatMs(latency.p50Ms)}</td>
            </tr>
            <tr>
              <th scope="row" className={ROW}>Gate decision, p95</th>
              <td className={`${TD} ${NUM}`}>{formatMs(latency.p95Ms)}</td>
            </tr>
            <tr>
              <th scope="row" className={ROW}>Gate decision, p99</th>
              <td className={`${TD} ${NUM}`}>{formatMs(latency.p99Ms)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className={NOTE}>
        The second workflow keeps the attack page in the session history. The same request with
        that page in its context is denied. Latency is the in-process gate decision, signature
        checks included, measured on one development machine. It excludes network and storage
        time.{' '}
        <ExternalLink href={repoFile(`${BENCHMARK_DIR}/utility-benchmark.json`)}>
          Read the utility report
        </ExternalLink>
      </p>
    </div>
  );
}

export default function BenchmarkSection() {
  const title = `${liveTotals.modelHijackedCount} of ${liveTotals.modelHijackedCount} hijacked calls denied, ${liveTotals.wallcrossLeakCount} leaks`;

  if (!isMultiModel) {
    return (
      <Section id="benchmark" title={title} intro={<HeadlineSummary />}>
        <HeadlineTables />
        <Utility />
      </Section>
    );
  }
  return (
    <Section
      id="benchmark"
      title={title}
      intro={`${liveTotals.trials} live trials across ${liveRuns.length} Dec-2026 models on ${PAGES} attack pages under two system prompts. Auth-only checks leaked private data in ${liveTotals.authOnlyLeakCount} hijacked calls (up to 52% standard on ${benchmark.model}, 8% on claude-fable-5-2 and claude-haiku-5-5). Wallcross denied all ${liveTotals.modelHijackedCount} with ${liveTotals.wallcrossLeakCount} leaks and 0 bytes released.`}
    >
      <ModelRunsTable />
      <div className="mt-12">
        <h3 className={SUBHEAD}>{benchmark.model} in detail</h3>
        <p className={`${LEAD} mb-5`}>
          <HeadlineSummary />
        </p>
        <HeadlineTables />
      </div>
      <Utility />
    </Section>
  );
}
