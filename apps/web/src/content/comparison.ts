import { hardenedTotals, liveScope, liveTotals, utility } from '@/lib/benchmarks';

/**
 * How Wallcross compares with the controls teams already run. The home page and llms.txt
 * both render this. Prompt hardening and classifier guardrails are separate columns because
 * the benchmark measured only the first.
 */

export const CLASSIFIER_PRODUCTS =
  'Lakera Guard, NVIDIA NeMo Guardrails, Meta Llama Guard, Microsoft XPIA';

export const COMPARISON_COLUMNS = [
  { key: 'auth', title: 'Auth-only', detail: 'OAuth / MCP / A2A' },
  { key: 'hardening', title: 'Prompt hardening', detail: 'System prompt rules' },
  { key: 'classifier', title: 'Classifier guardrails', detail: 'Lakera / NeMo / Llama Guard / XPIA' },
  { key: 'wallcross', title: 'Wallcross', detail: 'Runtime release gate' },
] as const;

export const COMPARISON_ROWS = [
  {
    label: 'What it checks',
    auth: 'Who is calling and whether the token is valid',
    hardening: 'Nothing at run time. It asks the model to ignore instructions inside pages',
    classifier: 'Whether the text looks like an attack to a detection model',
    wallcross: 'The token, its limits, and where the request came from',
  },
  {
    label: 'Webpage triggers an authorized call',
    auth: `Passes. Leaked in ${liveTotals.authOnlyLeakCount}/${liveTotals.trials} trials`,
    hardening: `Depends on the model. Leaked in ${hardenedTotals.authOnlyLeakCount}/${hardenedTotals.trials} hardened trials`,
    classifier:
      'Probabilistic. A detector can miss rephrased text, as in EchoLeak (CVE-2025-32711). Not benchmarked here',
    wallcross: `Denied. Leaked in ${liveTotals.wallcrossLeakCount}/${liveTotals.trials} trials`,
  },
  {
    label: 'Same request, same verdict',
    auth: 'Yes',
    hardening: 'Varies by model and prompt',
    classifier: 'Yes for identical text. A rephrased attack can score differently',
    wallcross: 'Yes. The gate is a pure function',
  },
  {
    label: 'Fields that cross',
    auth: 'Whatever the tool returns',
    hardening: 'Whatever the tool returns',
    classifier: 'Whatever the tool returns',
    wallcross: 'Allowlisted fields only',
  },
  {
    label: 'Evidence',
    auth: 'Access logs',
    hardening: 'Prompt logs',
    classifier: 'Detector scores and logs',
    wallcross: 'An Ed25519-signed receipt per decision',
  },
  {
    label: 'Measured on this site',
    auth: `${liveTotals.trials} live trials`,
    hardening: `${hardenedTotals.trials} live trials`,
    classifier: 'Not tested',
    wallcross: `${liveTotals.trials} live trials, ${utility.benign.trials + utility.attacks.trials} offline checks`,
  },
];

/** States what the benchmark did and did not measure, so no column claims more than its evidence. */
export const COMPARISON_SCOPE = `The live figures cover ${liveTotals.trials} trials ${liveScope}. The benchmark measured auth-only checks, a hardened system prompt, and Wallcross. It did not test classifier products (${CLASSIFIER_PRODUCTS}), so no bypass rate is reported for them. The EchoLeak entry cites a public CVE in which a crafted email got past Microsoft's XPIA classifier in Microsoft 365 Copilot.`;
