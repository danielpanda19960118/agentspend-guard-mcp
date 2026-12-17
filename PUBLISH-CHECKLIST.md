# AgentSpend Guard Cost Caps MCP — publish checklist (official MCP Registry + Glama)

Server name (permanent, cannot rename): `io.github.danielpanda19960118/agentspend-guard-mcp`
npm package: `agentspend-guard-mcp-server` (name checked free on npm 2026-12-17, registry 404)
Registry: https://registry.modelcontextprotocol.io (preview; metadata only)
State: prepared, not published. Nothing below has been done yet.

## Order matters
npm package first (registry verifies the package carries `mcpName`),
then registry publish, then Glama auto-imports (about hourly), then claim.
Pilot one product end to end before replicating across the batch.

## Credential staging (before any secret exists)
- npm token, if used, goes straight from the npm creation page into the
  GitHub repo Actions secret store (or Muse secure entry) — never into
  chat, never as an uploaded file. Verify npm email + 2FA first so only
  one token is ever created; prefer trusted publishing / CI over a token.
- MCP Registry GitHub device code: generate only when the user is at the
  computer, state expiry as a clock time, publish the whole queued batch
  inside that one authorization window.

## Step 1 — GitHub repo
Create public repo `danielpanda19960118/agentspend-guard-mcp` (no auto-generated README — it
blocks a plain push), push this folder, verify the remote name matches
package.json/server.json before publishing anything.

## Step 2 — npm publish
`npm publish --access public` from CI with the staged secret (preferred)
or the user's machine. npm rate-limited (429) this account before: publish
one package at a time, spaced out, and stop on 429 — do not retry-loop.
A staged publish waiting on 2FA approval in the npm account is not
published until that approval happens. Verify:
https://www.npmjs.com/package/agentspend-guard-mcp-server shows 1.0.0 and the README.

## Step 3 — Official MCP Registry
`mcp-publisher validate`, then `mcp-publisher login github` (device code,
user at computer), then `mcp-publisher publish`. Verify the registry API
returns `io.github.danielpanda19960118/agentspend-guard-mcp`.

## Step 4 — Glama (auto + claim)
Wait about an hour, search glama.ai/mcp/servers for "agentspend-guard", sign in with
GitHub, Claim ownership (`glama.json` already names the maintainer).
Local stdio servers cannot be deployed by hosted directories and do not
need to be.

## Cleanup after publish
Delete the npm token / remove the CI secret if it was one-time, revoke
any temporary deploy key, and record final states in the batch ledger.

## Rules
- Every registry publish needs a NEW version; bump package.json +
  server.json together. Published versions are immutable.
- Name cannot be renamed; a new name = a second listing.
- Registry is in preview; data resets are possible before GA.
