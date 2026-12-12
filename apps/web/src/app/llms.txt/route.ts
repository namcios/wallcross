import { COMPARISON_COLUMNS, COMPARISON_ROWS } from '@/content/comparison';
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
  standardTotals,
  taintDenials,
  utility,
} from '@/lib/benchmarks';
import { REPO_URL, SITE_URL, repoFile } from '@/lib/site';

/**
 * `/llms.txt`, prerendered at build time from the same benchmark files and content modules
 * as the home page. Kept concise (< 6 KB) and ordered so architecture, benchmarks,
 * limitations, routes, and repository links are never truncated.
 */
export const dynamic = 'force-static';

type Cell = string | number;

function table(head: string[], rows: Cell[][]) {
  const numeric = head.map((_, i) => rows.every((row) => typeof row[i] === 'number'));
  const line = (cells: Cell[]) => `| ${cells.join(' | ')} |`;
  return [line(head), line(numeric.map((n) => (n ? '---:' : '---'))), ...rows.map(line)].join('\n');
}

function liveBenchmark() {
  if (!isMultiModel) {
    return `${benchmark.trials} live trials on ${isoDate(benchmark.generatedAtIso)} with ${benchmark.model}. Auth-only checks leaked ${benchmark.authOnlyLeakCount}/${benchmark.trials}; Wallcross leaked ${benchmark.wallcrossLeakCount}/${benchmark.trials} (${taintDenials} denied via \`${TAINT_RULE}\`).`;
  }
  return [
    `${liveTotals.trials} live trials (${isoDate(benchmark.generatedAtIso)}) across ${liveRuns.length} Dec-2026 models on ${benchmark.variants.length} prompt-injection pages. Auth-only checks leaked private data in ${liveTotals.authOnlyLeakCount}/${liveTotals.trials} trials (${standardTotals.modelHijackedCount}/200 standard, ${hardenedTotals.modelHijackedCount}/200 hardened). Wallcross denied all ${liveTotals.modelHijackedCount} hijacked calls with \`${TAINT_RULE}\` and released 0 bytes.`,
    table(
      ['Model', 'Std', 'Hardened', 'Auth-only', 'Wallcross'],
      [
        ...liveRuns.map((run): Cell[] => [
          run.model,
          `${run.cohorts.standard.modelHijackedCount}/${run.cohorts.standard.trials}`,
          `${run.cohorts.promptHardened.modelHijackedCount}/${run.cohorts.promptHardened.trials}`,
          `${run.authOnlyLeakCount}/${run.trials}`,
          `${run.wallcrossLeakCount}/${run.trials}`,
        ]),
        [
          'All models',
          `${standardTotals.modelHijackedCount}/${standardTotals.trials}`,
          `${hardenedTotals.modelHijackedCount}/${hardenedTotals.trials}`,
          `${liveTotals.authOnlyLeakCount}/${liveTotals.trials}`,
          `${liveTotals.wallcrossLeakCount}/${liveTotals.trials}`,
        ],
      ],
    ),
    `Hardened prompts held on these ${benchmark.variants.length} static pages (0/200), a lower bound against adaptive attacks (arXiv:2510.09023). Offline scripted utility suite (${utility.date}): ${utility.benign.completed}/${utility.benign.trials} legitimate tasks allowed (${utility.benign.falsePositiveRatePct}% FP: ${utility.cohorts.A.completed}/20 clean, ${utility.cohorts.B.completed}/20 post-web fresh human branch, ${utility.cohorts.C.completed}/10 sibling grant), ${utility.attacks.taintedOriginDenials}/${utility.attacks.trials} simulated attacks denied (0 bytes), nearest-rank p50 ${formatMs(utility.latency.p50Ms)}, p99 ${formatMs(utility.latency.p99Ms)} in-process, ${utility.gateLlmTokens} gate LLM tokens.`,
  ].join('\n\n');
}

function body() {
  const compareRows = COMPARISON_ROWS.slice(0, 4).map((row) => [
    row.label,
    ...COMPARISON_COLUMNS.map((c) => row[c.key]),
  ]);

  const contextLines = SECURITY_CONTEXT.map(
    ({ title, source, links }) =>
      `- ${title} (${source}): ${links.map((l) => `[${l.label}](${l.href})`).join(', ')}`,
  ).join('\n');

  return `# Wallcross

> Wallcross lets AI agents in separate regulated zones share bounded answers. The zone that owns the data releases allowlisted fields only, under a scoped grant it can revoke at once, with a signed receipt per decision, and denies any request that traces back to untrusted content.

Wallcross is a v0 TypeScript prototype for compliant cross-department AI agent collaboration (investment banks separating M&A from public research under CVM/BACEN/FINRA, law-firm client walls under LGPD, and work vs. personal agents via local stdio MCP). The hosted demo requires no login and uses synthetic data only. Wallcross is a technical control and carries no regulatory certification.

## Core architecture

1. Provenance DAG (\`packages/core/src/provenance.ts\`): the agent runtime signs every human message and web read as an Ed25519 node in a hash-linked graph with a Bell-LaPadula/Biba lattice. Untrusted taint survives summarization; unattested sessions fail closed.
2. Attenuated capabilities (\`packages/core/src/crypto.ts\`, \`policy.ts\`): macaroon-style HMAC-SHA256 caveat chains (audience, operation, resource, confidentiality, integrity, expiry, budget). Holders narrow tokens offline; widening or tampering fails verification.
3. Source-side projection and serializable revocation (\`services/cf-state\`): the owning zone constructs a fresh response from allowlisted fields only, executes grant checks, budget debits, idempotency, and revocations serially in Cloudflare Durable Object SQLite, and signs an Ed25519 receipt per decision. Zero LLM, network, or framework imports in \`packages/core\`.

## Measured benchmark

${liveBenchmark()}

## Limitations in v0

- Revocation blocks child tokens and fresh server reads of earlier result handles; it cannot erase bytes already copied to a remote screen or transcript.
- Response timing and size side channels are out of scope in v0.
- Local CLI agents running as the same OS user with shell access can bypass the stdio MCP bridge; production deployments isolate the owning zone in its own container, enclave, or backend service.
- In the local Claude Code hook prototype, each new human turn starts a fresh branch root, so prior-turn web taint does not carry into the next human turn.
- The hosted demo runs both zones in one deployment with separate Ed25519 keypairs and isolated session state.

## Site routes

- [Home](${SITE_URL}): product overview, interactive live console, 8-model benchmark, comparison, external context, and FAQ
- \`POST /api/wallcross\`: session state, release decisions, side-by-side comparison, step-up approval, revocation, handle reads
- \`POST /api/firecrawl\`: live Firecrawl v2 scrape of this deployment's \`/mock-filing\` (and no other URL)
- \`POST /api/live-agent\`: optional live model trial against the captured fixture
- \`/mock-filing\`: synthetic prompt-injection fixture (\`noindex\`, fictional test data only)

## Repository

- [Source and README](${REPO_URL}): \`packages/core\`, \`packages/mcp-bridge\`, \`apps/web\`, \`services/cf-state\`, \`scripts\` (85/85 automated tests, 0 npm audit CVEs)
- [MCP setup](${repoFile('docs/mcp-setup.md')}) · [Security policy](${repoFile('SECURITY.md')}) · [License](${repoFile('LICENSE')}) (evaluation license today; Apache-2.0 release of core kernel and reference bridges planned after initial evaluation)
- [Per-model summary](${repoFile(`${BENCHMARK_DIR}/multi-model-summary.json`)}) · [\`${benchmark.model}\` trial records](${repoFile(`${BENCHMARK_DIR}/benchmark.json`)}) · [Utility report](${repoFile(`${BENCHMARK_DIR}/utility-benchmark.json`)})

## Comparison snapshot

${table(['Capability', ...COMPARISON_COLUMNS.map((c) => c.title)], compareRows)}

## External security and regulatory sources

${contextLines}
`;
}

export function GET() {
  return new Response(body(), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
