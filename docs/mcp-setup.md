# Running Wallcross between local harnesses (Claude Code and Gemini)

`@wallcross/mcp-bridge` is a local stdio MCP server backed by a filesystem mailbox (`~/.wallcross-mailbox/`) and an append-only Ed25519 receipt log (`receipts.jsonl`).

Private keys, policies, and real vault or calendar JSON files live outside this repository via `WALLCROSS_CONFIG_PATH`, so you can run Work and Personal workflows without editing frozen repo code.

## 1. Work zone: Claude Code (`WALLCROSS_ZONE=private`)

Add this entry to `~/.claude.json` or a project `.mcp.json`:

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

Tools exposed to the work zone:

- `peer_inbox()`: list pending cross-zone requests
- `peer_fulfill(envelopeId)`: run `@wallcross/core` `decide()` and source-side projection
- `peer_revoke(rootGrantId)`: revoke a grant root immediately

## 2. Personal zone: Gemini / Antigravity (`WALLCROSS_ZONE=public`)

Add this entry to your personal MCP config:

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

Tools exposed to the personal zone:

- `peer_request(operation, resourceKey, idempotencyKey, ...)`: submit a typed request with runtime-signed provenance
- `peer_poll(envelopeId)`: read the projected payload and Ed25519 decision receipt

## 3. Runtime-owned provenance hooks (Claude Code)

Attach `packages/mcp-bridge/src/claude-hook.ts` to Claude Code's `UserPromptSubmit` and `PostToolUse` hooks. External web fetches (`WebFetch`, `WebSearch`, `firecrawl_*`) append signed `integ: "untrusted"` provenance nodes before `peer_request` runs. Uninstrumented sessions fail closed as `integ: "unknown"`.

## 4. Security boundary note

On a single laptop, if both harnesses run as the same OS user with unrestricted shell access, bash commands can bypass MCP. Production segregation runs the work zone adapter under a separate OS user, container, or corporate outbound-polling worker.
