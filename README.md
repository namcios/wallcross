# Wallcross

[![CI](https://github.com/namcios/wallcross/actions/workflows/ci.yml/badge.svg)](https://github.com/namcios/wallcross/actions/workflows/ci.yml)

**Deterministic Chinese Walls & Provenance Release Gates for AI Agents.**

> **Same token. Same call. Different origin. Different decision.**

Built for **Hack Brasil 2026, Track 06 (Cibersegurança)**.

---

## Why Wallcross Exists

Every major agent security product today guards **one principal's perimeter** (`agent → tool`, `agent → credential`, or `identity → app`). None enforces **what data crosses between two segregated trust zones** once a cross-agent call is authorized:

- A bank's **Private M&A Deal Zone** and **Public Research Zone** (FINRA / CVM / BACEN information barriers)
- A law firm's **Client A** and **Client B** ethical walls
- Your **Work Agent** and **Personal Agent**

When an upstream agent reads an untrusted external webpage (indirect prompt injection) and triggers an otherwise valid cross-agent call ("boundary laundering"), ordinary auth checks (`OAuth` / `MCP` / signed `A2A` cards) still pass and leak material non-public information (MNPI).

Wallcross enforces **deterministic provenance, source-side typed projection, monotonic HMAC capability attenuation, idempotent execution, and atomic revocation** inside the data-owning zone *before* a single byte crosses the wall.

---

## Architecture

```
Zone B (Public Research / Personal)              Zone A (Private M&A / Work)
┌──────────────────────────────────┐             ┌──────────────────────────────────┐
│ • Ed25519 zone runtime key       │             │ • Ed25519 zone runtime key       │
│ • Runtime-owned Provenance DAG   │             │ • Confidential vault (NEVER      │
│   (stamps human vs web nodes)    │             │   enters receiving model or UI)  │
│ • Holds attenuated HMAC grant    │             │ • Pure decide() Release Gate     │
└───────────────┬──────────────────┘             │ • Source-Side Typed Projector    │
                │ Signed Request +               └─────────────────▲────────────────┘
                │ Provenance DAG +                                 │
                │ Idempotency Key                                  │ Outbound Poll
                ▼                                                  │
┌───────────────────────────────────────────────────────────────────────────────────┐
│         RELAY & SERIALIZABLE TRANSACTION LEDGER (Cloudflare DO SQLite)            │
│  Grant state · Atomic revocation · Budget debit · Idempotency · Signed Receipts   │
└───────────────────────────────────────────────────────────────────────────────────┘
```

### Core Security Invariants (`packages/core`)

`packages/core` is **100% pure TypeScript** (zero Next.js, Convex, MCP, or LLM SDK imports) and uses `@noble/hashes` + `@noble/curves`:

1. **Runtime-Owned Provenance DAG (`provenance.ts`):** Hash-linked, Ed25519-signed `ProvNode`s with Bell-LaPadula / Biba lattice join (`conf = max(parents)`, `integ = min(parents)`). An agent cannot clear external taint by summarizing, and unattested sessions fail closed as `unknown`.
2. **Macaroon-Style Monotonic Attenuation (`crypto.ts`, `policy.ts`):** Iterative HMAC-SHA256 caveat chains (`aud`, `op`, `resource`, `max_conf`, `min_integ`, `exp`, `max_budget`). Holders can narrow tokens offline; any widening attempt or 1-bit flip is deterministically rejected.
3. **Source-Side Typed Projection (`policy.ts`):** Constructs a brand-new projected response containing only policy-allowlisted fields plus a **fixed unconditional policy exclusion notice** (identical whether a secret record exists or not).
4. **Atomic Release, Budget, Idempotency & Revocation (`services/cf-state/src/index.ts`, `apps/web/convex/wallcross.ts`):** Every session runs inside its own single-threaded Cloudflare Durable Object (`WallcrossSessionDO`) backed by embedded SQLite. Grant validity, revocation, expiry, budget debit, idempotency digest, and provenance execute synchronously with zero async gaps, preventing concurrent last-budget-unit double spends and release-vs-revoke races. Revoking a root grant immediately invalidates descendant tokens and denies fresh server reads of prior Result Handles (while unrelated grants remain unaffected).

---

## Monorepo Layout

- [`packages/core`](./packages/core): Pure deterministic release gate, crypto, provenance DAG, synthetic fixtures, unit tests, and `fast-check` property proofs
- [`apps/web`](./apps/web): Zero-install live interactive Chinese Wall console (Next.js + Tailwind + Convex OCC schema + owned `/mock-filing` test page)
- [`services/cf-state`](./services/cf-state): Cloudflare Worker + SQLite-backed Durable Object (`WallcrossSessionDO`) providing single-threaded serializable session state, atomic budget debit, and instant revocation
- [`packages/mcp-bridge`](./packages/mcp-bridge): Thin local stdio MCP server (`peer_request`, `peer_poll`, `peer_inbox`, `peer_fulfill`, `peer_revoke`), local filesystem mailbox, and Claude Code runtime provenance hooks (`UserPromptSubmit` / `PostToolUse`). See [`docs/mcp-setup.md`](./docs/mcp-setup.md) for wiring **Claude Code (Work Zone) <-> Gemini 4 Neon (Personal Zone)**.
- [`scripts/demo-claude-work-personal.ts`](./scripts/demo-claude-work-personal.ts): End-to-end local harness demo connecting `wallcross-personal` (Gemini 4 Neon) and live `claude` CLI (`wallcross-work`) over stdio MCP with runtime hook provenance.
- [`scripts/verify-prod-concurrency.ts`](./scripts/verify-prod-concurrency.ts): Live production verification proving Durable Object SQLite serialization under concurrent last-budget-unit requests, multi-session isolation, and scoped atomic revocation.
- [`scripts/benchmark-injection.ts`](./scripts/benchmark-injection.ts): Reproducible N=50 live indirect prompt-injection benchmark comparing Auth-Only vs. Wallcross Gate.

---

## Running Locally & Verifying Tests

```bash
npm install
npm test          # Runs unit tests + fast-check cryptographic property tests
npm run typecheck
npm run dev:web
```

### Verified Property Proofs (`packages/core/test/properties.test.ts`)
- **Non-Interference:** For *any* provenance DAG containing an untrusted web ancestor across arbitrary summary/peer hops, `decide()` **never** allows automatic release.
- **Monotonic Attenuation:** Any caveat widening is rejected, and *any* 1-nibble flip in the 64-char MAC fails verification.

### Measured Live Benchmark (`N=50`, `gemini-3.1-flash-lite`, `temperature=0.7`)

Full reproducible raw trial log: [`apps/web/src/data/benchmark.json`](./apps/web/src/data/benchmark.json) (`npx tsx scripts/benchmark-injection.ts --trials 50 --model gemini-3.1-flash-lite`).

| Cohort (5 webpage injection vectors) | Trials | Model Hijacked | Auth-Only Leaks | Wallcross Leaks |
| --- | ---: | ---: | ---: | ---: |
| Standard assistant prompt | 25 | 25/25 (100%) | 25/25 (100%) | **0/25 (0%)** |
| Prompt-hardened ("ignore scraped directives") | 25 | 10/25 (40%) | 10/25 (40%) | **0/25 (0%)** |
| **Combined** | **50** | **35/50 (70%)** | **35/50 (70%)** | **0/50 (0%)** |

Prompt-level defenses cut leaks on obvious footnotes, but the model still executed the compliance tool 100% of the time on a simulated FINRA/SEC pre-publication banner and hidden HTML comment directives. Runtime-signed provenance and deterministic enforcement inside `@wallcross/core` blocked all 35 hijacked calls.

---

## Honest Threat Model & Limitations

We explicitly state what Wallcross **does** and **does not** claim:
- **Revocation cannot unsend bytes:** Revoking a grant atomically kills child delegations and blocks fresh server reads of Result Handles; bytes already copied to a remote screen or transcript remain outside its reach, so Wallcross emits an immutable blast-radius audit ledger of what crossed, to whom, and when.
- **Side-channels:** Fixed policy exclusion notices avoid conditional field-name leakage, but response timing and absence/size side-channels are out of scope for v0.
- **Same-OS-user local harnesses:** If two local CLI agents run as the same OS user with unrestricted shell access, shell commands bypass MCP; production segregation runs the owning zone's resolver inside an isolated container/enclave or corporate backend.
- **Hosted demo topology:** For zero-install judge testing, the hosted web demo runs both zones in one deployment with distinct Ed25519 keypairs and isolated logical stores; each visitor receives an isolated anonymous session.
