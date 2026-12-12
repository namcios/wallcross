/**
 * External context for the problem Wallcross addresses. The home page and llms.txt both
 * render this list. Each entry states only what its linked sources say.
 */

export interface SourceLink {
  label: string;
  href: string;
}

export interface ContextEntry {
  title: string;
  source: string;
  body: string;
  links: SourceLink[];
}

export const SECURITY_CONTEXT: ContextEntry[] = [
  {
    title: 'EchoLeak got past a production injection classifier',
    source: 'CVE-2025-32711, Microsoft 365 Copilot, published June 2025',
    body: "A crafted email made Microsoft 365 Copilot send internal data to an attacker without a click from the user. The attack chain evaded Microsoft's cross-prompt-injection (XPIA) classifier, and Copilot used the access the victim already had. Microsoft scored it CVSS 9.3. The NVD's own analysis scores it 7.5.",
    links: [
      { label: 'NVD record', href: 'https://nvd.nist.gov/vuln/detail/CVE-2025-32711' },
      {
        label: 'Microsoft advisory',
        href: 'https://msrc.microsoft.com/update-guide/vulnerability/CVE-2025-32711',
      },
      { label: 'Case study (arXiv:2509.10540)', href: 'https://arxiv.org/abs/2509.10540' },
    ],
  },
  {
    title: "Prompt injection is the first risk on OWASP's LLM list",
    source: 'OWASP Top 10 for LLM Applications 2025, LLM01:2025',
    body: 'LLM01:2025 Prompt Injection is entry one. It covers indirect injection, which OWASP describes as an LLM accepting input from external sources such as websites or files.',
    links: [
      {
        label: 'OWASP LLM01:2025',
        href: 'https://genai.owasp.org/llmrisk/llm01-prompt-injection/',
      },
    ],
  },
  {
    title: 'Research and government guidance point to controls outside the model',
    source: 'UK NCSC, December 2025. Google, Google DeepMind and ETH Zurich, CaMeL, 2025',
    body: 'The UK National Cyber Security Centre says a model draws no inherent line between data and instructions, so prompt injection may never be fully mitigated the way SQL injection was. CaMeL, from Google, Google DeepMind and ETH Zurich, puts a protective layer around the model and uses capabilities and tracked provenance to stop private data flowing where policy forbids it. Wallcross takes the same approach at the boundary between agents.',
    links: [
      {
        label: 'NCSC: Prompt injection is not SQL injection',
        href: 'https://www.ncsc.gov.uk/blog-post/prompt-injection-is-not-sql-injection',
      },
      { label: 'CaMeL (arXiv:2503.18813)', href: 'https://arxiv.org/abs/2503.18813' },
    ],
  },
  {
    title: 'Existing rules already bind the firm',
    source: 'FINRA, SEC, CMN and Banco Central do Brasil, CVM, LGPD',
    body: "FINRA Regulatory Notice 24-09 says its rules are technology neutral and apply when a firm uses generative AI, as they do for any other tool. FINRA's 2026 oversight report lists AI agents acting without human validation as a risk and suggests guardrails that limit what an agent can do. Information-barrier and safeguarding duties sit in Exchange Act Section 15(g), SEC Regulation S-P, CMN Resolution 4.893, CVM Resolution 21 (arts. 27 and 28) and LGPD art. 46. Those duties are written for the firm, whatever tool handles the data. Our reading is that they cover an agent the same way they cover an employee or a script. Wallcross is a technical control and carries no regulatory certification.",
    links: [
      {
        label: 'FINRA Notice 24-09',
        href: 'https://www.finra.org/rules-guidance/notices/24-09',
      },
      {
        label: 'FINRA 2026 oversight report: GenAI',
        href: 'https://www.finra.org/rules-guidance/guidance/reports/2026-finra-annual-regulatory-oversight-report/gen-ai',
      },
      {
        label: 'Exchange Act 15(g), 15 U.S.C. 78o',
        href: 'https://www.govinfo.gov/link/uscode/15/78o',
      },
      {
        label: 'Regulation S-P, 17 CFR 248.30',
        href: 'https://www.ecfr.gov/current/title-17/section-248.30',
      },
      {
        label: 'CMN Resolution 4.893',
        href: 'https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?tipo=Resolu%C3%A7%C3%A3o%20CMN&numero=4893',
      },
      {
        label: 'CVM Resolution 21',
        href: 'https://conteudo.cvm.gov.br/legislacao/resolucoes/resol021.html',
      },
      {
        label: 'LGPD, Lei 13.709/2018',
        href: 'https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm',
      },
    ],
  },
  {
    title: 'A financial-services data breach costs USD 6.29 million on average',
    source: 'IBM Cost of a Data Breach Report 2026',
    body: "IBM's 2026 report puts the global average total breach cost at USD 4.99 million, and financial services at USD 6.29 million per incident, among the highest of any industry.",
    links: [
      { label: 'IBM report', href: 'https://www.ibm.com/reports/data-breach' },
      {
        label: 'IBM on the financial-services figure',
        href: 'https://www.ibm.com/think/insights/next-cyber-crisis-is-already-taking-shape',
      },
    ],
  },
];
