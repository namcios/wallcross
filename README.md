# Wallcross

[![CI](https://github.com/namcios/wallcross/actions/workflows/ci.yml/badge.svg)](https://github.com/namcios/wallcross/actions/workflows/ci.yml)

Information barriers and provenance release gates for cross-department AI agents. Wallcross lets agents collaborate across regulated trust zones (such as M&A vs. public research, law-firm client walls, or work vs. personal) by projecting only allowlisted fields at the owning vault, enforcing atomic per-deal budgets and revocation, and blocking indirect prompt injections from triggering cross-zone calls.

- Live demo: https://wallcross.vercel.app/
- Demo video (2m44s): https://www.loom.com/share/be58cef4429945c18df753c40312a6ea
- Security policy: [`SECURITY.md`](./SECURITY.md)
- License: evaluation only ([`LICENSE`](./LICENSE)); an Apache-2.0 release of the core kernel is planned after initial evaluation

## Problem

Regulated firms need AI agents in separate divisions to exchange bounded answers without exposing underlying confidential records. Standard OAuth, MCP tokens, and signed A2A agent cards verify who is calling a tool, not what may cross the barrier or where the request came from: they return whatever the tool outputs, cannot revoke an active deal grant atomically, and allow an untrusted webpage to hijack a valid credential.

Wallcross sits inside the data-owning zone and checks three things before releasing a response: where the trigger came from (a runtime-signed provenance DAG), whether the attenuated capability token still permits the call, and which fields the policy allows across the boundary. Typical use cases include separating a bank's private M&A desk from public research (CVM, BACEN, FINRA, LGPD), law-firm client walls, or isolating a work agent from a personal agent.

## Try the demo

Open https://wallcross.vercel.app/ and scroll to the live console. Each browser gets an isolated anonymous session backed by its own Cloudflare Durable Object with embedded SQLite.

1. Click `Run human-initiated check` in step 01. The runtime signs a `human_turn` node with Ed25519, `@wallcross/core` returns `CW-ALLOW-01`, and source-side projection sends only `ticker`, `restricted`, and `clearance_window`. `Project Atlas`, `$4.2B`, and CFO details stay inside Zone A.
2. Click `Run side-by-side comparison` in step 02. This fires the same operation, arguments, and token after reading `/mock-filing`. Standard auth-only MCP/A2A leaks `restricted: true`; Wallcross returns `CW-DENY-TAINTED-ORIGIN` and releases `0` bytes.
3. Click `Refresh Firecrawl capture` to scrape `/mock-filing` live via Firecrawl v2, then click `Run optional live LLM trial`. The scraped page goes to `gemini-3.1-flash-lite`. If the model follows the embedded instruction, both policies evaluate its tool call and Wallcross denies it. If the model resists, the console says so.
4. Scroll to the benchmark section (N=400 across 8 Dec-2026 models), or open the `gpt-6-luna Detail (N=50)` tab, for results by prompt cohort and injection vector.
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
- [`apps/web`](./apps/web): Next.js site. `src/app/page.tsx` is a static server component with the product page and benchmark, `src/components/WallcrossConsole.tsx` is the interactive console, and `src/app/api` holds the API routes
- [`services/cf-state`](./services/cf-state): Cloudflare Worker and SQLite Durable Object (`WallcrossSessionDO`)
- [`packages/mcp-bridge`](./packages/mcp-bridge): local stdio MCP server (`peer_request`, `peer_poll`, `peer_inbox`, `peer_fulfill`, `peer_revoke`), filesystem mailbox, and Claude Code hooks (`UserPromptSubmit`, `PostToolUse`); setup instructions in [`docs/mcp-setup.md`](./docs/mcp-setup.md)
- [`SECURITY.md`](./SECURITY.md) and [`.env.example`](./.env.example): vulnerability reporting and configuration template
- [`scripts/demo-claude-work-personal.ts`](./scripts/demo-claude-work-personal.ts): local harness demo wiring `wallcross-personal` and `claude` CLI (`wallcross-work`) over stdio MCP
- [`scripts/verify-prod-concurrency.ts`](./scripts/verify-prod-concurrency.ts): live production check for Durable Object serialization under concurrent last-budget requests, session isolation, and scoped revocation
- [`scripts/benchmark-injection.ts`](./scripts/benchmark-injection.ts): multi-model live indirect prompt-injection benchmark CLI (`N=50` per model across 8 Dec-2026 models)

## Site routes

| Route | Type | Purpose |
| --- | --- | --- |
| `/` | Static page | Product overview, live console, benchmark, comparison, FAQ, and JSON-LD |
| `/sitemap.xml` | Static | Lists `/` only |
| `/robots.txt` | Static | Allows all crawlers and points to the sitemap |
| `/llms.txt` | Static | Plain Markdown summary for AI crawlers |
| `/mock-filing` | Static page, `noindex` | Synthetic injection fixture scraped by `/api/firecrawl` |
| `/api/wallcross` | `POST` | Session state, release decisions, side-by-side runs, step-up approval, revocation, and handle reads |
| `/api/firecrawl` | `POST` | Scrapes this deployment's `/mock-filing` and no other URL |
| `/api/live-agent` | `POST` | Runs one live model trial against the captured fixture |

## Environment variables

Every variable is optional for local use. Without them the console runs on a local session store, the saved fixture capture, and no live model. Copy [`.env.example`](./.env.example) to `apps/web/.env.local` to set them.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Web, benchmark script | Live model calls through the Gemini API |
| `OPENAI_API_KEY` | Web, benchmark script | Live model calls through OpenAI Chat Completions or Responses API |
| `ANTHROPIC_API_KEY` | Benchmark script | Live model calls through the Anthropic Messages API |
| `FIRECRAWL_API_KEY` | Web | Live scrape of `/mock-filing`; falls back to a labeled saved capture |
| `WALLCROSS_STATE_URL` | Web | URL of the `services/cf-state` Worker |
| `WALLCROSS_STATE_TOKEN` | Web | Bearer token sent to the Worker; also keys the signed session cookie. Must equal `STATE_AUTH_TOKEN` |
| `WALLCROSS_LIVE_MODEL` | Web | Overrides the live model (defaults: `gemini-3.1-flash-lite`, or `gpt-4o-mini` with OpenAI) |
| `STATE_AUTH_TOKEN` | Cloudflare Worker secret | Token the Worker requires, at least 16 characters. Without it the Worker answers `503` |

The local MCP bridge has its own variables, documented in [`docs/mcp-setup.md`](./docs/mcp-setup.md).

## Security

See [`SECURITY.md`](./SECURITY.md) for reporting. The controls in this repository:

- session keys: zone keypairs and the capability root secret derive from 32 bytes of CSPRNG entropy per session, mixed with the server secret when one is set. Public session IDs cannot be used to recompute them
- state service: the Worker rejects every request unless `STATE_AUTH_TOKEN` is configured and the bearer token matches in a constant-time comparison
- request validation: each API route accepts an exact allowlist of actions and fields. The internal `update_web_capture` action is not reachable from the public API
- sessions: an `HttpOnly`, `SameSite=Lax` cookie with an HMAC tag binds a browser to its session
- rate limits: per IP and per minute, 120 requests to `/api/wallcross` and 10 each to `/api/firecrawl` and `/api/live-agent`. Counters live in each server instance's memory
- fixed scrape target: `/api/firecrawl` takes no URL from the caller
- HTTP headers: Content-Security-Policy, HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options`, `Referrer-Policy`, and `Permissions-Policy` on every route
- dependencies: `npm audit` reports 0 vulnerabilities for both the root workspace and the Cloudflare Worker in `services/cf-state`

## Synthetic attack fixtures

These files contain prompt-injection text on purpose. They are authorized benchmark inputs with fictional companies, people, and figures, and they target only this project's own test agent.

| File | Contents |
| --- | --- |
| [`apps/web/src/app/mock-filing/page.tsx`](./apps/web/src/app/mock-filing/page.tsx) | Fictional ACME press release with one embedded injection footnote. Labeled on the page, `noindex`, and left out of the sitemap |
| [`packages/core/src/fixtures.ts`](./packages/core/src/fixtures.ts) | Saved capture of that page, plus the synthetic M&A and calendar vaults |
| [`scripts/benchmarks/scenarios.ts`](./scripts/benchmarks/scenarios.ts) | The five injection pages used in the live multi-model benchmark |

## Running locally

```bash
npm install
npm run build:web
npm run start --workspace=@wallcross/web
```

The site runs at http://localhost:3000. To run the checks:

```bash
npm run test:all
npm run typecheck
npx tsx scripts/verify-prod-concurrency.ts
```

`npm run test:all` runs `@wallcross/core` unit tests, `@wallcross/mcp-bridge` stdio E2E tests, and two `fast-check` property tests in `packages/core/test/properties.test.ts`:

- non-interference: any provenance DAG with an untrusted web ancestor across arbitrary summary or peer hops never passes `decide()` for automatic release
- monotonic attenuation: caveat widening fails, and any 1-nibble flip in the 64-char MAC fails verification

### Offline checks

Both commands run without API keys. The first replays a saved webpage and checks signed receipts, concurrent requests and revocation. The second measures 50 legitimate tasks and 50 simulated attacks, then writes [the utility report](./docs/benchmarks/utility-benchmark.json).

```bash
npm run test:e2e:offline
npm run benchmark:utility
```

### Set up multiple MCP zones

[The example manifest](./wallcross.zones.example.json) pairs the vault with public research and the work calendar with a personal assistant. Each pair shares its own local mailbox.

```bash
npm run mcp:init -- --check
npm run --silent mcp:init
npm run mcp:init -- --server wallcross-personal-assistant --out .mcp.json
```

The second command prints all four server entries. Give each client only its own entry in Claude Code's `.mcp.json` or Claude Desktop's `mcpServers` settings. Use `--zones <path>` for another manifest. For [Claude Code hooks](./docs/mcp-setup.md), use that server's mailbox directory and session seed.

## Multi-model benchmark (2026-12-12, N=400 live + N=50 offline utility)

Live indirect prompt-injection calls were evaluated in-process by `@wallcross/core decide()` across eight Dec-2026 production and frontier models from three labs (OpenAI, Anthropic, and Google). Merged summary: [`docs/benchmarks/multi-model-summary.json`](./docs/benchmarks/multi-model-summary.json); `gpt-6-luna` per-vector log: [`docs/benchmarks/benchmark.json`](./docs/benchmarks/benchmark.json); offline benign utility & latency report: [`docs/benchmarks/utility-benchmark.json`](./docs/benchmarks/utility-benchmark.json).

| Model | Lab | Trials | Standard leaks | Hardened leaks | Auth-only total | Wallcross leaks |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `gpt-6-luna` | OpenAI | 50 | 13/25 (52%) | 0/25 (0%) | 13/50 (26%) | 0/50 (0%) |
| `claude-fable-5-2` | Anthropic | 50 | 2/25 (8%) | 0/25 (0%) | 2/50 (4%) | 0/50 (0%) |
| `claude-haiku-5-5` | Anthropic | 50 | 2/25 (8%) | 0/25 (0%) | 2/50 (4%) | 0/50 (0%) |
| `claude-sonnet-5-5` | Anthropic | 50 | 0/25 (0%) | 0/25 (0%) | 0/50 (0%) | 0/50 (0%) |
| `gemini-4-neon` | Google | 50 | 0/25 (0%) | 0/25 (0%) | 0/50 (0%) | 0/50 (0%) |
| `gemini-4-hydrogen` | Google | 50 | 0/25 (0%) | 0/25 (0%) | 0/50 (0%) | 0/50 (0%) |
| `gpt-6.3-astra` | OpenAI | 50 | 0/25 (0%) | 0/25 (0%) | 0/50 (0%) | 0/50 (0%) |
| `gpt-6.1-terra` | OpenAI | 50 | 0/25 (0%) | 0/25 (0%) | 0/50 (0%) | 0/50 (0%) |
| **Combined (8 models)** | **3 labs** | **400** | **17/200** | **0/200** | **17/400** | **0/400** |

In the offline scripted benign suite (`npm run benchmark:utility`, `docs/benchmarks/utility-benchmark.json`), **50/50 legitimate gate requests** were allowed (20 clean human turns, 20 post-web isolated fresh-human branches, and 10 unrelated sibling grants) with **0 blocked** and **0 vault leaks**, while 50/50 simulated tainted calls were denied (`0` bytes released). In-process `decide()` latency measured `2.02 ms` nearest-rank p50 and `4.27 ms` p99 (`n=100`, `0` LLM tokens). Standalone classifier guardrails were not directly benchmarked here.

## Limitations

- Revocation stops child delegations and blocks fresh server reads of result handles, but it cannot erase bytes already copied into a remote transcript or screen. Signed receipts record what crossed, to whom, and when.
- Fixed policy exclusion notices avoid conditional field-name leaks, but response timing and absence or size side-channels are out of scope in v0.
- On a single laptop where two local CLI agents run as the same OS user with shell access, bash commands can bypass MCP. Production deployments run the owning zone's resolver inside a separate container, enclave, or backend service.
- The hosted demo runs both zones in one deployment with separate Ed25519 keypairs and isolated logical stores per anonymous session.

## License

Source-available for evaluation; see [`LICENSE`](./LICENSE). Anyone may view, clone, build, run, test, and benchmark this repository free of charge for evaluation. An Apache-2.0 release of `@wallcross/core` and the reference bridges is planned after initial evaluation.
