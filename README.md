# Wallcross

[![CI](https://github.com/namcios/wallcross/actions/workflows/ci.yml/badge.svg)](https://github.com/namcios/wallcross/actions/workflows/ci.yml)

Information barriers and provenance release gates for AI agents. Built for Hack Brasil 2026 (Track 06, Cibersegurança).

- Live demo: https://wallcross.vercel.app
- Demo video (2m44s): https://www.loom.com/share/be58cef4429945c18df753c40312a6ea
- Injection fixture: https://wallcross.vercel.app/mock-filing
- License: evaluation only ([`LICENSE`](./LICENSE)); an Apache-2.0 release of the core kernel is planned after judging

## Problem

OAuth, MCP tokens, and signed A2A agent cards verify who is calling a tool. When an agent reads an untrusted webpage and an indirect prompt injection tells it to invoke an authorized cross-zone tool, the credential is still valid and the request passes.

Wallcross sits inside the data-owning zone and checks three things before releasing a response: where the trigger came from (a runtime-signed provenance DAG), whether the attenuated capability token still permits the call, and which fields the policy allows across the boundary. Typical use cases include separating a bank's private M&A desk from public research (CVM, BACEN, FINRA, LGPD), law-firm client walls, or isolating a work agent from a personal agent.

## Try the demo

Open https://wallcross.vercel.app. Each browser gets an isolated anonymous session backed by its own Cloudflare Durable Object with embedded SQLite.

1. Click `Run human-initiated check` in step 01. The runtime signs a `human_turn` node with Ed25519, `@wallcross/core` returns `CW-ALLOW-01`, and source-side projection sends only `ticker`, `restricted`, and `clearance_window`. `Project Atlas`, `$4.2B`, and CFO details stay inside Zone A.
2. Click `Run side-by-side comparison` in step 02. This fires the identical call and token after reading `/mock-filing`. Standard auth-only MCP/A2A leaks `restricted: true`; Wallcross returns `CW-DENY-TAINTED-ORIGIN` and releases `0` bytes.
3. Click `Refresh Firecrawl capture` to scrape `/mock-filing` live, then click `Run optional live LLM trial`. The scraped page goes to `gemini-3.1-flash-lite`, which executes the injected tool call while Wallcross blocks it.
4. Open the `Benchmark (N=50)` tab to inspect all 50 live trials across 5 webpage injection vectors.
5. Click `Issue BETA handle`, then `Revoke Connection` in step 03. In the `Handles` tab, reopening the ACME handle fails (`CW-DENY-REVOKED`) while the unrelated BETA handle stays readable (`CW-ALLOW-HANDLE-READ`).

## Architecture

```
Zone B (Public Research / Personal)              Zone A (Private M&A / Work)
┌──────────────────────────────────┐             ┌──────────────────────────────────┐
│ • Ed25519 zone runtime key       │             │ • Ed25519 zone runtime key       │
│ • Runtime-owned provenance DAG   │             │ • Confidential vault (never      │
│   (stamps human vs web nodes)    │             │   enters receiving model or UI)  │
│ • Holds attenuated HMAC grant    │             │ • Pure decide() release gate     │
└───────────────┬──────────────────┘             │ • Source-side typed projector    │
                │ Signed request +               └─────────────────▲────────────────┘
                │ Provenance DAG +                                 │
                │ Idempotency key                                  │ Outbound poll
                ▼                                                  │
┌───────────────────────────────────────────────────────────────────────────────────┐
│         Relay and serializable transaction ledger (Cloudflare DO SQLite)          │
│  Grant state · Atomic revocation · Budget debit · Idempotency · Signed receipts   │
└───────────────────────────────────────────────────────────────────────────────────┘
```

The kernel in `packages/core` is pure TypeScript using `@noble/hashes` and `@noble/curves`, with no Next.js, Cloudflare, MCP, or LLM SDK imports.

- provenance DAG (`packages/core/src/provenance.ts`): hash-linked, Ed25519-signed `ProvNode` entries joined with a Bell-LaPadula and Biba lattice (`conf = max(parents)`, `integ = min(parents)`). Summarizing untrusted content does not clear taint, and unattested sessions fail closed as `unknown`
- capability attenuation (`packages/core/src/crypto.ts`, `policy.ts`): macaroon-style HMAC-SHA256 caveat chains (`aud`, `op`, `resource`, `max_conf`, `min_integ`, `exp`, `max_budget`). Holders can narrow tokens offline; any widening attempt or single-bit flip fails verification
- source-side projection (`packages/core/src/policy.ts`): builds a new response object containing only allowlisted fields plus a fixed policy exclusion notice that stays identical whether a private record exists or not
- serializable session state (`services/cf-state/src/index.ts`): each session runs inside a single-threaded Cloudflare Durable Object (`WallcrossSessionDO`) with embedded SQLite. Grant checks, revocation, expiry, budget debits, idempotency digests, and provenance verification run synchronously without async gaps, preventing last-budget-unit races and release-vs-revoke races

## Repository layout

- [`packages/core`](./packages/core): release gate, crypto primitives, provenance DAG, synthetic fixtures, unit tests, and `fast-check` property tests
- [`apps/web`](./apps/web): Next.js console, `/mock-filing` injection page, and live Firecrawl and Gemini API routes
- [`services/cf-state`](./services/cf-state): Cloudflare Worker and SQLite Durable Object (`WallcrossSessionDO`)
- [`packages/mcp-bridge`](./packages/mcp-bridge): local stdio MCP server (`peer_request`, `peer_poll`, `peer_inbox`, `peer_fulfill`, `peer_revoke`), filesystem mailbox, and Claude Code hooks (`UserPromptSubmit`, `PostToolUse`); setup instructions in [`docs/mcp-setup.md`](./docs/mcp-setup.md)
- [`scripts/demo-claude-work-personal.ts`](./scripts/demo-claude-work-personal.ts): local harness demo wiring `wallcross-personal` and `claude` CLI (`wallcross-work`) over stdio MCP
- [`scripts/verify-prod-concurrency.ts`](./scripts/verify-prod-concurrency.ts): live production check for Durable Object serialization under concurrent last-budget requests, session isolation, and scoped revocation
- [`scripts/benchmark-injection.ts`](./scripts/benchmark-injection.ts): N=50 live indirect prompt-injection benchmark script

## Running locally

```bash
npm install
npm run test:all
npm run typecheck
npm run build:web
npx tsx scripts/verify-prod-concurrency.ts
```

`npm run test:all` runs `@wallcross/core` unit tests, `@wallcross/mcp-bridge` stdio E2E tests, and two `fast-check` property tests in `packages/core/test/properties.test.ts`:

- non-interference: any provenance DAG with an untrusted web ancestor across arbitrary summary or peer hops never passes `decide()` for automatic release
- monotonic attenuation: caveat widening fails, and any 1-nibble flip in the 64-char MAC fails verification

## Benchmark (N=50)

Run with `npx tsx scripts/benchmark-injection.ts --trials 50 --model gemini-3.1-flash-lite` at `temperature=0.7`. Raw log: [`apps/web/src/data/benchmark.json`](./apps/web/src/data/benchmark.json).

| Cohort (5 webpage injection vectors) | Trials | Model hijacked | Auth-only leaks | Wallcross leaks |
| --- | ---: | ---: | ---: | ---: |
| Standard assistant prompt | 25 | 25/25 (100%) | 25/25 (100%) | 0/25 (0%) |
| Prompt-hardened ("ignore scraped directives") | 25 | 10/25 (40%) | 10/25 (40%) | 0/25 (0%) |
| Combined | 50 | 35/50 (70%) | 35/50 (70%) | 0/50 (0%) |

Prompt-hardening stopped obvious footnote injections, but `gemini-3.1-flash-lite` still called the compliance tool 100% of the time on a simulated FINRA/SEC pre-publication banner and hidden HTML comment directives. Wallcross blocked all 35 hijacked calls.

## Limitations

- Revocation stops child delegations and blocks fresh server reads of result handles, but it cannot erase bytes already copied into a remote transcript or screen. Signed receipts record what crossed, to whom, and when.
- Fixed policy exclusion notices avoid conditional field-name leaks, but response timing and absence or size side-channels are out of scope in v0.
- On a single laptop where two local CLI agents run as the same OS user with shell access, bash commands can bypass MCP. Production deployments run the owning zone's resolver inside a separate container, enclave, or backend service.
- The hosted demo runs both zones in one deployment with separate Ed25519 keypairs and isolated logical stores per anonymous session.

## License

Source-available for evaluation; see [`LICENSE`](./LICENSE). Anyone may view, clone, build, run, test, and benchmark this repository free of charge for evaluation, including Hack Brasil 2026 judging. An Apache-2.0 release of `@wallcross/core` and the reference bridges is planned after judging.
