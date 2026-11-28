# Running Wallcross Between Real Harnesses (Claude Code ↔ Gemini / Antigravity)

Wallcross ships a thin local **stdio MCP bridge** (`@wallcross/mcp-bridge`) backed by a local filesystem mailbox (`~/.wallcross-mailbox/`) and append-only Ed25519 receipt log (`receipts.jsonl`).

Private keys, policies, and real vault/calendar JSON live **outside** this repository via `WALLCROSS_CONFIG_PATH` so you can operate real Work ↔ Personal workflows without modifying frozen repo code.

---

## 1. Work Zone — Claude Code (`WALLCROSS_ZONE=private`)

Add to your Work Claude Code MCP config (`~/.claude.json` or project `.mcp.json`):

```json
{
  "mcpServers": {
    "wallcross-work": {
      "command": "npx",
      "args": ["tsx", "/abs/path/to/wallcross/packages/mcp-bridge/src/server.ts"],
      "env": {
        "WALLCROSS_ZONE": "private",
        "WALLCROSS_MAILBOX_DIR": "/Users/you/.wallcross-mailbox",
        "WALLCROSS_CONFIG_PATH": "/Users/you/.wallcross-private/work-config.json"
      }
    }
  }
}
```

Tools exposed **only** to Work Zone (Claude Code):
- `peer_inbox()` — inspect pending cross-zone requests
- `peer_fulfill(envelopeId)` — execute deterministic `@wallcross/core decide()` + source-side projection
- `peer_revoke(rootGrantId)` — immediately revoke a grant root

---

## 2. Personal Zone — Gemini 4 Neon / Antigravity (`WALLCROSS_ZONE=public`)

Add to your Personal Antigravity / Gemini MCP config:

```json
{
  "mcpServers": {
    "wallcross-personal": {
      "command": "npx",
      "args": ["tsx", "/abs/path/to/wallcross/packages/mcp-bridge/src/server.ts"],
      "env": {
        "WALLCROSS_ZONE": "public",
        "WALLCROSS_MAILBOX_DIR": "/Users/you/.wallcross-mailbox"
      }
    }
  }
}
```

Tools exposed **only** to Personal Zone (Gemini Neon):
- `peer_request(operation, resourceKey, idempotencyKey, ...)` — submit a typed request with runtime-signed provenance
- `peer_poll(envelopeId)` — retrieve only the projected payload + Ed25519 decision receipt

---

## 3. Optional Runtime-Owned Provenance Hooks (Claude Code)

Attach `packages/mcp-bridge/src/claude-hook.ts` to Claude Code's `UserPromptSubmit` and `PostToolUse` hooks so external web fetches (`WebFetch`, `WebSearch`, `firecrawl_*`) automatically append signed `integ: "untrusted"` provenance nodes before any `peer_request` executes. Uninstrumented sessions fail closed as `integ: "unknown"`.

---

## 4. Security Boundary Note

On a single laptop, if both harnesses run under the same OS user with unrestricted shell access, bash commands can bypass MCP. For real production segregation, run the Work Zone adapter under a separate OS user / container or behind a corporate outbound-polling worker.
