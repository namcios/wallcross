import { benchmark, hardenedBreaches, utility } from '@/lib/benchmarks';

export interface FaqEntry {
  question: string;
  answer: string;
}

const list = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
const OUTSIDE_THE_MODEL =
  'A system prompt leaves the decision to the model, while Wallcross checks the request outside the model.';

function promptHardeningEntry(): FaqEntry {
  const { promptHardened } = benchmark.cohorts;
  const pages = benchmark.variants.length;
  const asked = `The hardened prompt told ${benchmark.model} to ignore instructions inside scraped pages.`;

  if (hardenedBreaches.length === 0) {
    return {
      question: 'Is a hardened system prompt enough?',
      answer: `${asked} It held on these ${pages} static templates, which is a lower bound: published adaptive attacks (arXiv:2510.09023) bypass 12 prompt and classifier defenses at over 90% success. Even a model that never follows an injection cannot enforce source-side field projection, atomic revocation, or signed audit receipts. ${OUTSIDE_THE_MODEL}`,
    };
  }
  const breached = hardenedBreaches.map(
    ({ page, hijacked, trials }) => `"${page.label}" (${hijacked} of ${trials} trials)`,
  );
  return {
    question: `Why did prompt hardening fail in ${promptHardened.authOnlyLeakCount} of ${promptHardened.trials} trials?`,
    answer: `${asked} It held on ${pages - breached.length} of the ${pages} attack pages. The model still called the tool on ${list.format(breached)}. ${OUTSIDE_THE_MODEL}`,
  };
}

function legitimateWorkEntry(): FaqEntry {
  const { benign, cohorts } = utility;
  return {
    question: `How does Wallcross reach ${benign.falsePositiveRatePct}% false positives on legitimate work?`,
    answer: `Taint is scoped to one branch of the provenance graph. The gate checks only the ancestry of the request in front of it, so a request that starts from a new signed human message passes even if the same session read a malicious page earlier. In the offline utility benchmark, ${benign.completed} of ${benign.trials} legitimate tasks completed with ${benign.falsePositives} false positives (${benign.falsePositiveRatePct}%), including ${cohorts.B.completed} of ${cohorts.B.trials} sent after the session had read an attack page. A request from an unattested session is held for a single-use human approval bound to that exact request, its fields and its destination, and a policy can send web-tainted requests to the same approval step. One limit to know: in the local Claude Code hook prototype, each new human turn starts a fresh branch root, so taint from a page read in an earlier turn does not carry into the next one.`,
  };
}

/** Single source for the visible FAQ, the FAQPage JSON-LD and llms.txt, so the three cannot drift. */
export const FAQ: FaqEntry[] = [
  {
    question: 'What does Wallcross do?',
    answer:
      'Wallcross lets AI agents in separate regulated zones share bounded answers without moving the underlying records. The zone that owns the data releases allowlisted fields only, enforces scoped grants with atomic budgets and instant revocation, signs an Ed25519 receipt for every decision, and denies any cross-zone call that traces back to untrusted web content.',
  },
  promptHardeningEntry(),
  legitimateWorkEntry(),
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
      'The source is public under an evaluation license: anyone can read, build, run, and benchmark it free of charge to evaluate it. Production use needs permission from the author. An Apache-2.0 release of the core kernel and reference bridges is planned after initial evaluation.',
  },
];
