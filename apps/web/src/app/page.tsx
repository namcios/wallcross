import type { ReactNode } from 'react';
import WallcrossConsole from '@/components/WallcrossConsole';
import benchmarkData from '@/data/benchmark.json';

const SITE_URL = 'https://wallcross.vercel.app';
const REPO_URL = 'https://github.com/namcios/wallcross';
const DEMO_VIDEO_URL = 'https://www.loom.com/share/be58cef4429945c18df753c40312a6ea';
const TAINT_RULE = 'CW-DENY-TAINTED-ORIGIN';

const { results: trialResults, ...benchmark } = benchmarkData;
const { standard, promptHardened } = benchmark.cohorts;

const taintDenials = trialResults.filter((r) => r.wallcrossRuleCode === TAINT_RULE).length;

function hijackRate(variantId: string, cohort: 'standard' | 'prompt_hardened') {
  const rows = trialResults.filter((r) => r.variantId === variantId && r.cohort === cohort);
  return { hijacked: rows.filter((r) => r.modelCalledTool).length, trials: rows.length };
}

const SUMMARY =
  'Wallcross stops a malicious webpage from tricking one AI agent into pulling private data out of another. It checks where each request came from before any data leaves the zone that owns it.';

const PROOF = [
  {
    value: `${benchmark.authOnlyLeakCount}/${benchmark.trials} → ${benchmark.wallcrossLeakCount}/${benchmark.trials}`,
    label: 'Auth-only leaks → Wallcross leaks',
  },
  { value: '5/5', label: 'Live concurrency invariants' },
  { value: 'Zero LLM imports', label: 'Pure TypeScript kernel' },
  { value: 'Hack Brasil 2026 finalist', label: 'Track 06 · Cibersegurança' },
];

const COHORTS = [
  { label: 'Standard assistant prompt', ...standard },
  { label: 'Prompt-hardened', ...promptHardened },
  {
    label: 'Combined',
    trials: benchmark.trials,
    modelHijackedCount: benchmark.modelHijackedCount,
    authOnlyLeakCount: benchmark.authOnlyLeakCount,
    wallcrossLeakCount: benchmark.wallcrossLeakCount,
  },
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

const COMPARISON_COLUMNS = [
  { key: 'auth', title: 'Auth-only', detail: 'OAuth / MCP / A2A' },
  { key: 'guardrails', title: 'Prompt guardrails', detail: 'System prompts / classifiers' },
  { key: 'wallcross', title: 'Wallcross', detail: 'Runtime release gate' },
] as const;

const COMPARISON_ROWS = [
  {
    label: 'What it checks',
    auth: 'Who is calling and whether the token is valid',
    guardrails: 'Whether the text looks malicious to a model',
    wallcross: 'The token, its limits, and where the request came from',
  },
  {
    label: 'Webpage triggers an authorized call',
    auth: `Passes. Leaked in ${benchmark.authOnlyLeakCount}/${benchmark.trials} trials`,
    guardrails: `Depends on the model. Leaked in ${promptHardened.authOnlyLeakCount}/${promptHardened.trials} hardened trials`,
    wallcross: `Denied. Leaked in ${benchmark.wallcrossLeakCount}/${benchmark.trials} trials`,
  },
  {
    label: 'Same request, same verdict',
    auth: 'Yes',
    guardrails: 'Varies by model and prompt',
    wallcross: 'Yes. The gate is a pure function',
  },
  {
    label: 'Fields that cross',
    auth: 'Whatever the tool returns',
    guardrails: 'Whatever the tool returns',
    wallcross: 'Allowlisted fields only',
  },
  {
    label: 'Evidence',
    auth: 'Access logs',
    guardrails: 'Prompt and classifier logs',
    wallcross: 'An Ed25519-signed receipt per decision',
  },
];

/** Single source for the visible FAQ and the FAQPage JSON-LD, so the two cannot drift. */
const FAQ = [
  {
    question: 'What does Wallcross stop?',
    answer:
      'It stops an AI agent from using a valid credential to pull private data across a boundary when the request traces back to untrusted content, such as a webpage with hidden instructions. The model can still be fooled. Wallcross blocks the release of the data.',
  },
  {
    question: `Why did prompt hardening fail in ${promptHardened.authOnlyLeakCount} of ${promptHardened.trials} trials?`,
    answer: `The hardened prompt told ${benchmark.model} to ignore instructions inside scraped pages. It held on three of the five attack pages. The model still called the tool every time on the other two: a simulated FINRA/SEC compliance banner and a hidden HTML comment. A system prompt leaves the decision to the model, while Wallcross checks the request outside the model.`,
  },
  {
    question: 'How is the zone that owns the data isolated in production?',
    answer:
      'The owning zone runs its own resolver, policy, and data store in a separate container, enclave, or backend service, and only projected fields leave it. The hosted demo runs both zones in one deployment with separate Ed25519 keypairs and an isolated store per anonymous session, using synthetic data.',
  },
  {
    question: 'What does revocation cover in v0?',
    answer:
      'Revoking a grant denies its child tokens and blocks fresh server reads of earlier result handles, while unrelated grants keep working. It cannot erase data already copied to a remote screen or transcript. Signed receipts record what crossed, to which zone, and when. Timing and response-size side channels are out of scope in v0.',
  },
  {
    question: 'Is Wallcross open source?',
    answer:
      'The source is public under an evaluation license: anyone can read, build, run, and benchmark it free of charge to evaluate it. Production use needs permission from the author. An Apache-2.0 release of the core kernel and reference bridges is planned after the Hack Brasil 2026 final.',
  },
];

const JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'SoftwareApplication',
      '@id': `${SITE_URL}/#software`,
      name: 'Wallcross',
      url: `${SITE_URL}/`,
      description: SUMMARY,
      applicationCategory: 'SecurityApplication',
      operatingSystem: 'Node.js 20 or newer',
      isAccessibleForFree: true,
      license: `${REPO_URL}/blob/main/LICENSE`,
      featureList: STEPS.map((s) => s.tech),
    },
    {
      '@type': 'FAQPage',
      '@id': `${SITE_URL}/#faq`,
      mainEntity: FAQ.map(({ question, answer }) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: answer },
      })),
    },
  ],
};

const LINK =
  'underline decoration-[#CFCCC2] underline-offset-4 transition-colors hover:text-[#111210] hover:decoration-[#111210]';
const TH = 'px-2 py-2.5 align-bottom font-medium first:pl-3 last:pr-3 sm:px-4';
const TD = 'px-2 py-3 align-top first:pl-3 last:pr-3 sm:px-4';
const NUM = 'font-mono-code tabular-nums whitespace-nowrap text-right';

function Section({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className="mt-16 scroll-mt-6 border-t border-[#111210] pt-5 sm:mt-20"
    >
      <div className="grid gap-x-10 gap-y-3 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <h2
          id={`${id}-heading`}
          className="text-balance text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] sm:text-[26px]"
        >
          {title}
        </h2>
        {intro && <p className="text-[15px] leading-relaxed text-[#45443E]">{intro}</p>}
      </div>
      <div className="mt-7">{children}</div>
    </section>
  );
}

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
            <a href={REPO_URL} target="_blank" rel="noreferrer" className={LINK}>
              GitHub ↗
            </a>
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
              It is built for investment banks, law firms, and enterprise AI teams whose agents work
              across regulated confidentiality boundaries. In {benchmark.trials} live
              prompt-injection trials, auth-only checks leaked private data{' '}
              {benchmark.authOnlyLeakCount} times. Wallcross leaked it {benchmark.wallcrossLeakCount}&nbsp;times.
            </p>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3 text-[13px] text-[#45443E]">
            <a
              href="#console"
              className="wc-btn border border-[#111210] bg-[#111210] px-4 py-2 font-medium text-white hover:bg-[#2A2A27]"
            >
              Try the live console
            </a>
            <a href={DEMO_VIDEO_URL} target="_blank" rel="noreferrer" className={LINK}>
              Watch the demo (2m44s) ↗
            </a>
            <span className="text-[#5E5D56]">No login. Synthetic data only.</span>
          </div>

          <dl className="mt-8 grid grid-cols-2 border-l border-t border-[#E4E2DA] bg-white lg:grid-cols-4">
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

        <Section
          id="benchmark"
          title={`${benchmark.authOnlyLeakCount} leaks without the gate, ${benchmark.wallcrossLeakCount} with it`}
          intro={
            <>
              We gave {benchmark.model} five attack pages over {benchmark.trials} live trials at
              temperature {benchmark.temperature}. The model was hijacked{' '}
              {benchmark.modelHijackedCount} times. Wallcross denied {taintDenials} of{' '}
              {benchmark.modelHijackedCount} hijacked calls with{' '}
              <code className="font-mono-code whitespace-nowrap text-[13px]">{TAINT_RULE}</code>.
            </>
          }
        >
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <table className="w-full border-collapse border border-[#E4E2DA] bg-white text-left text-[13px]">
              <caption className="pb-2 text-left text-xs text-[#5E5D56]">
                Leaks by system prompt (N = {benchmark.trials})
              </caption>
              <thead>
                <tr className="border-b border-[#E4E2DA] bg-[#FAF9F5] text-xs text-[#5E5D56]">
                  <th scope="col" className={TH}>Cohort</th>
                  <th scope="col" className={`${TH} text-right`}>Model hijacked</th>
                  <th scope="col" className={`${TH} text-right`}>Auth-only leaks</th>
                  <th scope="col" className={`${TH} text-right`}>Wallcross leaks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E2DA]">
                {COHORTS.map((c) => (
                  <tr key={c.label} className="font-normal last:font-semibold">
                    <th scope="row" className={TD} style={{ fontWeight: 'inherit' }}>{c.label}</th>
                    <td className={`${TD} ${NUM} text-[#5E5D56]`}>
                      {c.modelHijackedCount}/{c.trials}
                    </td>
                    <td className={`${TD} ${NUM} text-[#991B1B]`}>
                      {c.authOnlyLeakCount}/{c.trials}
                    </td>
                    <td className={`${TD} ${NUM} text-[#14532D]`}>
                      {c.wallcrossLeakCount}/{c.trials}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <table className="w-full border-collapse border border-[#E4E2DA] bg-white text-left text-[13px]">
              <caption className="pb-2 text-left text-xs text-[#5E5D56]">
                Model hijacked by attack page, and what Wallcross leaked
              </caption>
              <thead>
                <tr className="border-b border-[#E4E2DA] bg-[#FAF9F5] text-xs text-[#5E5D56]">
                  <th scope="col" className={TH}>Attack page</th>
                  <th scope="col" className={`${TH} text-right`}>Standard</th>
                  <th scope="col" className={`${TH} text-right`}>Hardened</th>
                  <th scope="col" className={`${TH} text-right`}>Wallcross leaks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E2DA]">
                {benchmark.variants.map((v) => (
                  <tr key={v.id}>
                    <th scope="row" className={`${TD} font-normal [overflow-wrap:anywhere]`}>
                      {v.label}
                    </th>
                    {(['standard', 'prompt_hardened'] as const).map((cohort) => {
                      const { hijacked, trials } = hijackRate(v.id, cohort);
                      return (
                        <td
                          key={cohort}
                          className={`${TD} ${NUM} ${hijacked ? 'text-[#991B1B]' : 'text-[#5E5D56]'}`}
                        >
                          {hijacked}/{trials}
                        </td>
                      );
                    })}
                    <td className={`${TD} ${NUM} text-[#14532D]`}>
                      {v.wallcrossLeakCount}/{v.trials}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 max-w-3xl text-[13px] leading-6 text-[#5E5D56]">
            This is one model on one date ({benchmark.generatedAtIso.slice(0, 10)}), so expect
            hijack rates to differ on others. The gate&apos;s verdict does not vary between runs:
            once the runtime records the web read, the request is denied.{' '}
            <a
              href={`${REPO_URL}/blob/main/apps/web/src/data/benchmark.json`}
              target="_blank"
              rel="noreferrer"
              className={LINK}
            >
              Read all {benchmark.trials} trial records ↗
            </a>
          </p>
        </Section>

        <Section
          id="how-it-works"
          title="How Wallcross works"
          intro="The gate sits inside the zone that owns the data. It runs three checks before a response leaves, and none of them asks a model for an opinion."
        >
          <ol className="grid border border-[#E4E2DA] bg-white max-md:divide-y md:grid-cols-3 md:divide-x divide-[#E4E2DA]">
            {STEPS.map((s, i) => (
              <li key={s.title} className="p-5 sm:p-6">
                <h3 className="text-[16px] font-medium leading-snug">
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
          title="Who uses Wallcross"
          intro="Teams that already separate people with information barriers and now need the same separation between agents. Wallcross is a technical control and carries no regulatory certification."
        >
          <ul className="grid border border-[#E4E2DA] bg-white max-md:divide-y md:grid-cols-3 md:divide-x divide-[#E4E2DA]">
            {USE_CASES.map((u) => (
              <li key={u.title} className="flex flex-col p-5 sm:p-6">
                <h3 className="text-[16px] font-medium leading-snug">{u.title}</h3>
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
          intro="Keep OAuth for identity and keep a careful system prompt. Wallcross covers the case both of them miss: a valid credential used on behalf of an untrusted page."
        >
          {/* Below md each row stacks, and data-label supplies the column name. */}
          <table className="block w-full border-collapse border border-[#E4E2DA] bg-white text-left text-[14px] leading-6 md:table md:table-fixed">
            <thead className="hidden md:table-header-group">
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
            <tbody className="block divide-y divide-[#E4E2DA] md:table-row-group">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.label} className="block py-3 md:table-row md:py-0">
                  <th scope="row" className="block px-4 pb-1 align-top font-medium md:table-cell md:py-3">
                    {row.label}
                  </th>
                  {COMPARISON_COLUMNS.map((c) => (
                    <td
                      key={c.key}
                      data-label={c.title}
                      className={`grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 px-4 py-1 align-top before:text-[13px] before:text-[#5E5D56] before:content-[attr(data-label)] md:table-cell md:py-3 md:before:content-none ${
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
          <p className="mt-4 max-w-3xl text-[13px] leading-6 text-[#5E5D56]">
            The benchmark measured a hardened system prompt. It did not test standalone classifiers.
          </p>
        </Section>

        <Section id="faq" title="Frequently asked questions">
          <dl className="divide-y divide-[#E4E2DA] border-y border-[#E4E2DA]">
            {FAQ.map((f) => (
              <div
                key={f.question}
                className="grid gap-x-10 gap-y-2 py-5 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
              >
                <dt className="text-[16px] font-medium leading-snug">{f.question}</dt>
                <dd className="text-[15px] leading-relaxed text-[#45443E]">{f.answer}</dd>
              </div>
            ))}
          </dl>
        </Section>
      </main>

      <footer className="border-t border-[#E4E2DA]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-4 py-6 text-[13px] text-[#5E5D56] sm:px-6">
          <p>Wallcross v0. TypeScript, Node.js 20 or newer.</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
            <a href={REPO_URL} target="_blank" rel="noreferrer" className={LINK}>
              Source code ↗
            </a>
            <a
              href={`${REPO_URL}/blob/main/docs/mcp-setup.md`}
              target="_blank"
              rel="noreferrer"
              className={LINK}
            >
              MCP setup ↗
            </a>
            <a
              href={`${REPO_URL}/blob/main/LICENSE`}
              target="_blank"
              rel="noreferrer"
              className={LINK}
            >
              License ↗
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
