import BenchmarkSection from '@/components/BenchmarkSection';
import SecurityContextSection from '@/components/SecurityContextSection';
import WallcrossConsole from '@/components/WallcrossConsole';
import { ExternalLink, LINK, NOTE, SUBHEAD, Section, TH } from '@/components/primitives';
import { COMPARISON_COLUMNS, COMPARISON_ROWS, COMPARISON_SCOPE } from '@/content/comparison';
import { FAQ } from '@/content/faq';
import { benchmark, formatMs, liveScope, liveTotals, utility } from '@/lib/benchmarks';
import { DEMO_VIDEO_URL, OG_IMAGE, REPO_URL, SITE_URL, repoFile } from '@/lib/site';

const SUMMARY =
  'Wallcross enforces deterministic information barriers for cross-department AI agents. It projects only allowlisted fields at the owning vault, enforces atomic budgets and instant revocation, and blocks untrusted webpages from triggering cross-zone calls.';

const PROOF = [
  {
    value: `${liveTotals.modelHijackedCount}/${liveTotals.modelHijackedCount} → 0`,
    label: `Hijacked calls denied (${liveTotals.authOnlyLeakCount}/${liveTotals.trials} auth-only leaks, ${liveScope})`,
  },
  {
    value: `${utility.benign.completed}/${utility.benign.trials}`,
    label: `Legitimate tasks allowed (${utility.benign.falsePositives} FP, offline scripted suite)`,
  },
  {
    value: formatMs(utility.latency.p50Ms),
    label: `Nearest-rank p50 gate decision, p99 ${formatMs(utility.latency.p99Ms)}`,
  },
  { value: '5/5', label: 'Live concurrency invariants' },
  { value: 'Zero LLM imports', label: 'Pure TypeScript kernel' },
  { value: '85/85', label: 'Automated core, MCP, and security tests' },
];

const STEPS = [
  {
    title: 'Sign where every input came from',
    tech: 'Runtime-signed Ed25519 provenance DAG',
    body: 'The agent runtime signs each human message and each web read as a node in a hash-linked graph. Anything derived from an untrusted page stays untrusted, even after the model summarizes it.',
  },
  {
    title: 'Hand out permissions that can only shrink',
    tech: 'Monotonically attenuated HMAC capabilities',
    body: 'Each agent holds a token limited by audience, operation, resource, expiry, and call budget. A holder can narrow the token offline. Any attempt to widen it fails verification.',
  },
  {
    title: 'Filter at the source, revoke at once',
    tech: 'Source-side projection and serializable revocation on Cloudflare Durable Objects (SQLite)',
    body: 'The owning zone builds a new response with allowlisted fields only. Grant checks, budget debits, and revocations run one at a time per session, so a release cannot race a revoke.',
  },
];

const USE_CASES = [
  {
    title: 'Investment bank M&A walls',
    context: 'CVM · BACEN · FINRA context',
    body: 'A public research agent can ask whether an issuer is restricted. Deal names, bid prices, and counterparties stay with the private M&A desk.',
    status: 'Runs in the live console',
  },
  {
    title: 'Law-firm client matters',
    context: 'LGPD context',
    body: 'An agent on one client matter can run a conflict check against another matter without reading its documents or its client data.',
    status: 'Same policy model, no demo fixture yet',
  },
  {
    title: 'Work and personal agents',
    context: 'Local stdio MCP bridge for Claude Code',
    body: 'A personal agent can ask whether you are free at 15:00. Meeting titles, attendees, and notes stay with the work agent.',
    status: 'Runs in the live console and locally',
  },
];

const JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'SoftwareApplication',
      '@id': `${SITE_URL}#software`,
      name: 'Wallcross',
      url: SITE_URL,
      image: OG_IMAGE.url,
      description: SUMMARY,
      applicationCategory: 'SecurityApplication',
      operatingSystem: 'Node.js 20 or newer',
      isAccessibleForFree: true,
      license: repoFile('LICENSE'),
      featureList: STEPS.map((s) => s.tech),
    },
    {
      '@type': 'FAQPage',
      '@id': `${SITE_URL}#faq`,
      url: SITE_URL,
      mainEntity: FAQ.map(({ question, answer }) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    },
  ],
};

export default function HomePage() {
  return (
    <div className="min-h-screen bg-[#F7F6F2] text-[#111210]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD).replace(/</g, '\\u003c') }}
      />

      <header className="border-b border-[#E4E2DA]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-flex h-5 w-5 items-center justify-center bg-[#111210] font-mono-code text-[11px] font-semibold text-[#F7F6F2]"
            >
              W
            </span>
            <span className="font-mono-code text-[13px] font-semibold tracking-[0.14em]">
              WALLCROSS
            </span>
          </div>
          <nav aria-label="Main" className="flex items-center gap-5 text-[13px] text-[#5E5D56]">
            <a href="#benchmark" className="hidden hover:text-[#111210] md:inline">
              Benchmark
            </a>
            <a href="#how-it-works" className="hidden hover:text-[#111210] md:inline">
              How it works
            </a>
            <a href="#use-cases" className="hidden hover:text-[#111210] md:inline">
              Use cases
            </a>
            <a href="#faq" className="hidden hover:text-[#111210] md:inline">
              FAQ
            </a>
            <ExternalLink href={REPO_URL}>GitHub</ExternalLink>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl overflow-x-clip px-4 pb-16 pt-9 sm:px-6 sm:pt-12">
        <section aria-labelledby="page-title">
          <h1
            id="page-title"
            className="max-w-3xl text-balance text-[34px] font-semibold leading-[1.08] tracking-[-0.035em] sm:text-[48px]"
          >
            Information barriers for AI agents.
          </h1>
          <div className="mt-5 grid gap-x-10 gap-y-4 text-[16px] leading-relaxed text-[#2A2A27] md:grid-cols-2">
            <p>{SUMMARY}</p>
            <p>
              {`Built for investment banks, law firms, and enterprise AI teams operating across regulated confidentiality walls. Across ${liveTotals.trials} live trials (${liveScope}), auth-only checks leaked private data in ${liveTotals.authOnlyLeakCount} hijacked calls; Wallcross denied all ${liveTotals.modelHijackedCount} with ${liveTotals.wallcrossLeakCount} leaks and 0 bytes released. Technical control only, with no regulatory certification.`}
            </p>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 text-[13px] text-[#45443E]">
            <a
              href="#console"
              className="wc-btn border border-[#111210] bg-[#111210] px-4 py-2 font-medium text-white hover:bg-[#2A2A27]"
            >
              Try the live console
            </a>
            <ExternalLink href={DEMO_VIDEO_URL}>Watch the demo (2m44s)</ExternalLink>
            <span className="text-[#5E5D56]">No login. Synthetic data only.</span>
          </div>

          <dl className="mt-8 grid grid-cols-2 border-l border-t border-[#E4E2DA] bg-white lg:grid-cols-3">
            {PROOF.map((p) => (
              <div
                key={p.label}
                className="flex min-w-0 flex-col-reverse justify-end border-b border-r border-[#E4E2DA] px-3.5 py-3 sm:px-4"
              >
                <dt className="mt-1 text-xs leading-5 text-[#5E5D56]">{p.label}</dt>
                <dd className="tabular-nums text-[15px] font-semibold tracking-[-0.01em] sm:text-[17px]">
                  {p.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <div className="mt-10">
          <WallcrossConsole benchmark={benchmark} />
        </div>

        <BenchmarkSection />

        <Section
          id="how-it-works"
          title="How Wallcross works"
          intro="The gate sits inside the zone that owns the data. It runs three checks before a response leaves, and none of them asks a model for an opinion."
        >
          <ol className="grid border border-[#E4E2DA] bg-white max-md:divide-y md:grid-cols-3 md:divide-x divide-[#E4E2DA]">
            {STEPS.map((s, i) => (
              <li key={s.title} className="p-5 sm:p-6">
                <h3 className={SUBHEAD}>
                  {i + 1}. {s.title}
                </h3>
                <p className="mt-2 text-[14px] leading-6 text-[#45443E]">{s.body}</p>
                <p className="font-mono-code mt-4 text-[11px] leading-5 text-[#5E5D56]">{s.tech}</p>
              </li>
            ))}
          </ol>
        </Section>

        <Section
          id="use-cases"
          title="Who Wallcross is for"
          intro="Teams that already separate people with information barriers and now need the same separation between agents. Wallcross is a technical control and carries no regulatory certification."
        >
          <ul className="grid border border-[#E4E2DA] bg-white max-md:divide-y md:grid-cols-3 md:divide-x divide-[#E4E2DA]">
            {USE_CASES.map((u) => (
              <li key={u.title} className="flex flex-col p-5 sm:p-6">
                <h3 className={SUBHEAD}>{u.title}</h3>
                <p className="mt-1 text-xs leading-5 text-[#5E5D56]">{u.context}</p>
                <p className="mt-3 text-[14px] leading-6 text-[#45443E]">{u.body}</p>
                <p className="mt-auto pt-4 text-xs leading-5 text-[#5E5D56]">{u.status}</p>
              </li>
            ))}
          </ul>
        </Section>

        <Section
          id="compare"
          title="How Wallcross compares"
          intro="Keep OAuth for identity, a careful system prompt, and a classifier if you run one. Wallcross covers the case all three can miss: a valid credential used on behalf of an untrusted page."
        >
          {/* Below lg each row stacks, and data-label supplies the column name. */}
          <table className="block w-full border-collapse border border-[#E4E2DA] bg-white text-left text-[14px] leading-6 lg:table lg:table-fixed">
            <thead className="hidden lg:table-header-group">
              <tr className="border-b border-[#E4E2DA] bg-[#FAF9F5] text-[13px]">
                <td className={TH} />
                {COMPARISON_COLUMNS.map((c) => (
                  <th key={c.key} scope="col" className={TH}>
                    {c.title}
                    <span className="block text-xs font-normal text-[#5E5D56]">{c.detail}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="block divide-y divide-[#E4E2DA] lg:table-row-group">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.label} className="block py-3 lg:table-row lg:py-0">
                  <th scope="row" className="block px-4 pb-1 align-top font-medium lg:table-cell lg:py-3">
                    {row.label}
                  </th>
                  {COMPARISON_COLUMNS.map((c) => (
                    <td
                      key={c.key}
                      data-label={c.title}
                      className={`grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 px-4 py-1 align-top before:text-[13px] before:text-[#5E5D56] before:content-[attr(data-label)] lg:table-cell lg:py-3 lg:before:content-none ${
                        c.key === 'wallcross' ? 'font-medium text-[#14532D]' : 'text-[#45443E]'
                      }`}
                    >
                      {row[c.key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className={NOTE}>
            {COMPARISON_SCOPE}{' '}
            <a href="#context" className={LINK}>
              See the sources
            </a>
          </p>
        </Section>

        <SecurityContextSection />

        <Section id="faq" title="Frequently asked questions">
          <div className="divide-y divide-[#E4E2DA] border-y border-[#E4E2DA]">
            {FAQ.map((f) => (
              <article
                key={f.question}
                className="grid gap-x-10 gap-y-2 py-5 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
              >
                <h3 className={SUBHEAD}>{f.question}</h3>
                <p className="text-[15px] leading-relaxed text-[#45443E]">{f.answer}</p>
              </article>
            ))}
          </div>
        </Section>
      </main>

      <footer className="border-t border-[#E4E2DA]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-4 py-6 text-[13px] text-[#5E5D56] sm:px-6">
          <p>Wallcross v0. TypeScript, Node.js 20 or newer.</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
            <ExternalLink href={REPO_URL}>Source code</ExternalLink>
            <ExternalLink href={repoFile('docs/mcp-setup.md')}>MCP setup</ExternalLink>
            <ExternalLink href={repoFile('LICENSE')}>License</ExternalLink>
          </nav>
        </div>
      </footer>
    </div>
  );
}
