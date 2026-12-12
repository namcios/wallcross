import { COMPARISON_COLUMNS, COMPARISON_ROWS, COMPARISON_SCOPE } from '@/content/comparison';
import { FAQ } from '@/content/faq';
import { SECURITY_CONTEXT } from '@/content/security-context';
import {
  BENCHMARK_DIR,
  TAINT_RULE,
  benchmark,
  formatMs,
  hardenedTotals,
  isMultiModel,
  isoDate,
  liveRuns,
  liveTotals,
  samplingLabel,
  standardTotals,
  taintDenials,
  utility,
} from '@/lib/benchmarks';
import { REPO_URL, SITE_URL, repoFile } from '@/lib/site';

/**
 * `/llms.txt`, prerendered at build time from the same benchmark files and content modules
 * as the home page, so the two cannot report different numbers.
 */
export const dynamic = 'force-static';

type Cell = string | number;

/** A Markdown table. Numeric columns are right-aligned. */
function table(head: string[], rows: Cell[][]) {
  const numeric = head.map((_, i) => rows.every((row) => typeof row[i] === 'number'));
  const line = (cells: Cell[]) => `| ${cells.join(' | ')} |`;
  return [line(head), line(numeric.map((n) => (n ? '---:' : '---'))), ...rows.map(line)].join('\n');
}

function liveBenchmark() {
  const { standard, promptHardened } = benchmark.cohorts;
  const headline = [
    `${benchmark.trials} live trials on ${isoDate(benchmark.generatedAtIso)} with ${benchmark.model} at ${samplingLabel(benchmark.temperature)}, using ${benchmark.variants.length} prompt-injection pages.`,
    table(
      ['Cohort', 'Trials', 'Model hijacked', 'Auth-only leaks', 'Wallcross leaks'],
      [
        ['Standard assistant prompt', standard.trials, standard.modelHijackedCount, standard.authOnlyLeakCount, standard.wallcrossLeakCount],
        ['Prompt-hardened', promptHardened.trials, promptHardened.modelHijackedCount, promptHardened.authOnlyLeakCount, promptHardened.wallcrossLeakCount],
        ['Combined', benchmark.trials, benchmark.modelHijackedCount, benchmark.authOnlyLeakCount, benchmark.wallcrossLeakCount],
      ],
    ),
    `Wallcross denied ${taintDenials} of ${benchmark.modelHijackedCount} hijacked calls with rule \`${TAINT_RULE}\`.`,
  ];
  if (!isMultiModel) {
    return [...headline, 'The results cover one model on one date.'].join('\n\n');
  }
  return [
    `${liveTotals.trials} live trials across ${liveRuns.length} models, using ${benchmark.variants.length} prompt-injection pages under two system prompts. Auth-only checks leaked private data in ${liveTotals.authOnlyLeakCount} trials. Wallcross leaked it in ${liveTotals.wallcrossLeakCount}.`,
    table(
      ['Model', 'Sampling', 'Trials', 'Hijacked, standard prompt', 'Hijacked, hardened prompt', 'Auth-only leaks', 'Wallcross leaks'],
      [
        ...liveRuns.map((run): Cell[] => [
          run.model,
          samplingLabel(run.temperature),
          run.trials,
          run.cohorts.standard.modelHijackedCount,
          run.cohorts.promptHardened.modelHijackedCount,
          run.authOnlyLeakCount,
          run.wallcrossLeakCount,
        ]),
        ['All models', '', liveTotals.trials, standardTotals.modelHijackedCount, hardenedTotals.modelHijackedCount, liveTotals.authOnlyLeakCount, liveTotals.wallcrossLeakCount],
      ],
    ),
    'A model that was not hijacked in this run shows a measured rate on these pages. That rate can change with the next model version or the next attack. The gate denies a request once the runtime records the web read, whichever model made the call.',
    `### ${benchmark.model} in detail`,
    ...headline,
  ].join('\n\n');
}

function utilityBenchmark() {
  const { benign, cohorts, attacks, latency } = utility;
  return [
    `An offline run on ${utility.date} replayed ${benign.trials} legitimate tasks and ${attacks.trials} simulated attacks against the kernel with synthetic data. No model is involved, and the gate used ${utility.gateLlmTokens} LLM tokens.`,
    table(
      ['Legitimate workflow', 'Tasks', 'Completed', 'False positives'],
      [
        ['Human request in a clean session', cohorts.A.trials, cohorts.A.completed, cohorts.A.falsePositives],
        ['Human request after the session read an attack page', cohorts.B.trials, cohorts.B.completed, cohorts.B.falsePositives],
        ['Unrelated grant after another grant was revoked', cohorts.C.trials, cohorts.C.completed, cohorts.C.falsePositives],
        ['All legitimate tasks', benign.trials, benign.completed, benign.falsePositives],
      ],
    ),
    [
      `- False-positive rate on legitimate tasks: ${benign.falsePositiveRatePct}%.`,
      `- Simulated attacks: auth-only checks released data in ${attacks.authOnlyLeaks} of ${attacks.trials}. Wallcross denied ${attacks.taintedOriginDenials} of ${attacks.trials} and released ${attacks.releasedBytes} bytes.`,
      `- Gate decision latency over ${latency.samples} decisions: p50 ${formatMs(latency.p50Ms)}, p95 ${formatMs(latency.p95Ms)}, p99 ${formatMs(latency.p99Ms)}. Measured in-process on one development machine, signature checks included, network and storage time excluded.`,
      '- The second workflow keeps the attack page in the session history. The same request with that page in its context is denied.',
    ].join('\n'),
  ].join('\n\n');
}

function comparison() {
  return [
    table(
      ['', ...COMPARISON_COLUMNS.map((c) => `${c.title} (${c.detail})`)],
      COMPARISON_ROWS.map((row) => [row.label, ...COMPARISON_COLUMNS.map((c) => row[c.key])]),
    ),
    COMPARISON_SCOPE,
  ].join('\n\n');
}

function securityContext() {
  return SECURITY_CONTEXT.map(
    ({ title, source, body, links }) =>
      `### ${title}\n\n${source}.\n\n${body}\n\nSources: ${links.map((l) => `[${l.label}](${l.href})`).join(', ')}`,
  ).join('\n\n');
}

function body() {
  return `# Wallcross

> Wallcross is a release gate for AI agents. It stops indirect prompt injection from leaking private data across a boundary between agents, by checking where each request came from before any data leaves the zone that owns it.

Wallcross is a v0 prototype written in TypeScript for compliant cross-department AI agent communication. The hosted demo needs no login and uses synthetic data only.

## Who it is for

- Investment banks separating private M&A desks from public research (CVM, BACEN, and FINRA context)
- Law firms separating client matters (LGPD context); the policy model applies, and no demo fixture exists yet
- Enterprise AI teams and individuals keeping work agents apart from personal agents, with a local stdio MCP bridge for Claude Code

Wallcross is a technical control and carries no regulatory certification.

## The problem

OAuth, MCP tokens, and signed A2A agent cards verify who is calling a tool. When an agent reads an untrusted webpage and hidden text on that page leads it to call an authorized tool, the credential is still valid and the request passes.

## How it works

1. Provenance: the agent runtime signs every human message and web read as an Ed25519 node in a hash-linked graph. Content derived from an untrusted page stays untrusted after summarization. Sessions without attested provenance fail closed.
2. Capabilities: each agent holds an HMAC-SHA256 caveat chain limited by audience, operation, resource, confidentiality, integrity, expiry, and budget. Holders can narrow a token offline. Widening fails verification.
3. Release and revocation: the owning zone builds a new response from allowlisted fields. Grant checks, budget debits, idempotency, and revocation run serially per session in a Cloudflare Durable Object with SQLite. Every decision gets an Ed25519-signed receipt.

The decision kernel (\`packages/core\`) is a pure function with no LLM, network, or framework imports.

## Measured benchmark

${liveBenchmark()}

## Legitimate work and gate latency

${utilityBenchmark()}

## How Wallcross compares

${comparison()}

## External security and regulatory context

Each entry states only what its linked sources say.

${securityContext()}

## Frequently asked questions

${FAQ.map(({ question, answer }) => `### ${question}\n\n${answer}`).join('\n\n')}

## Limitations in v0

- Revocation denies child tokens and fresh server reads of earlier result handles. It cannot erase data already copied to a remote screen or transcript.
- Response timing and size side channels are out of scope.
- Two local agents running as the same OS user with shell access can bypass the MCP bridge. Production deployments run the owning zone in a separate container, enclave, or backend service.
- In the local Claude Code hook prototype, each new human turn starts a fresh branch root, so taint from a page read in an earlier turn does not carry into the next one.
- The hosted demo runs both zones in one deployment, with separate Ed25519 keypairs and an isolated store per anonymous session.

## Site routes

- [Home](${SITE_URL}): product overview, live console, benchmark, comparison, external context, and FAQ
- \`POST /api/wallcross\`: session state, release decisions, side-by-side comparison, revocation
- \`POST /api/firecrawl\`: scrapes the project's own test fixture and no other URL
- \`POST /api/live-agent\`: one live model trial against the captured fixture
- \`/mock-filing\`: synthetic prompt-injection test fixture, marked noindex. Its company, figures, and embedded text are fictional test data.

## Repository

- [Source and README](${REPO_URL}): \`packages/core\` (kernel), \`packages/mcp-bridge\` (stdio MCP server and Claude Code hooks), \`apps/web\` (this site), \`services/cf-state\` (Durable Object), \`scripts\` (benchmark and production checks)
- [MCP setup](${repoFile('docs/mcp-setup.md')}): connect two local agents
- [Trial records](${repoFile(`${BENCHMARK_DIR}/benchmark.json`)}): all ${benchmark.trials} results of the ${benchmark.model} run
- [Per-model summary](${repoFile(`${BENCHMARK_DIR}/multi-model-summary.json`)}): totals for every live run
- [Utility report](${repoFile(`${BENCHMARK_DIR}/utility-benchmark.json`)}): legitimate tasks, simulated attacks, and gate latency
- [License](${repoFile('LICENSE')}): source-available for evaluation. An Apache-2.0 release of the core kernel and reference bridges is planned after initial evaluation.
`;
}

export function GET() {
  return new Response(body(), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
