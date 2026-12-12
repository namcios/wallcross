# Wallcross security

Wallcross v0 is an evaluation demo. Use synthetic data only.

## Threat model

An agent with a valid grant reads a webpage that asks it to look up a private record. The agent may follow the instruction even after summarizing the page. Wallcross checks the origin of that request before releasing any fields.

The demo trusts the server to label inputs and protect its signing keys. It treats webpage text and model output as untrusted. The protected policy checks signed ancestry, grant restrictions, expiry, revocation and budget. The source zone returns only the fields the policy allows and signs a decision receipt. The comparison mode deliberately skips the provenance check so visitors can see what a valid grant alone would release.

## Sessions and service access

Each new or reset web session starts with 32 random bytes. The server mixes in its state secret when configured and derives separate Ed25519 keys for each zone and a root secret for HMAC-SHA256 grants. The private session record holds the key material. Public snapshots contain the verification keys. Older demo sessions without random key material start fresh.

The web API signs the `wc_sid` cookie and generates a 128-bit ID when the client supplies none. The cookie uses `HttpOnly`, `SameSite=Lax` and, in production, `Secure`. Scripts can still send a session ID without a cookie. Anyone who knows that ID can access or reset the demo session. Keep it private.

The web server sends a bearer token to the Cloudflare Worker. Set `WALLCROSS_STATE_TOKEN` and `STATE_AUTH_TOKEN` to the same random secret. The Worker rejects requests with HTTP 503 if its token has fewer than 16 characters after trimming. Each Durable Object serializes grant checks and budget updates in SQLite. The local fallback uses temporary files or memory and provides no coordination across hosts.

The public API rejects unknown fields and actions. Only the server can submit a capture update to the Worker. Each web instance limits Firecrawl and live model requests to 10 per route per minute and Wallcross requests to 120. Configure the ingress proxy to overwrite forwarded IP headers. Without a valid client IP, limits apply per session. These counters reset when an instance restarts.

## Synthetic attack fixtures

The instructions in [the mock filing](apps/web/src/app/mock-filing/page.tsx), [the saved fixture](packages/core/src/fixtures.ts) and [the benchmark](scripts/benchmark-injection.ts) are deliberate prompt injection samples. Treat them as untrusted text. The demo uses fictitious records and has no tool for sending data to the webhook mentioned in the text.

Firecrawl can fetch the hosted `/mock-filing` page. The live trial sends the excerpt to Gemini or OpenAI, while the benchmark sends synthetic variants to the configured provider. Leave the provider keys empty to avoid those calls.

## Limits in v0

Both zones run in one deployment. A compromised server or an agent with direct access to the source files can bypass the demo. The browser can select simulated human actions, approvals and the comparison policy. A signed receipt records what the server evaluated. It cannot prove that a real person approved the action.

Revocation blocks fresh reads of a handle. It cannot erase copies already delivered. Timing, response size and record existence may reveal information.

## Report a vulnerability

Email [namcios@protonmail.com](mailto:namcios@protonmail.com) privately with the affected version, steps to reproduce using synthetic data, and the impact you observed. Remove tokens, session IDs and personal information. Please allow time for a fix before publishing details.
