# AgentSpend Guard Cost Caps — MCP Server

Free, zero-dependency MCP server (stdio) that brings AgentSpend Guard Cost Caps tools into
Claude, Cursor, VS Code, or any MCP client. It runs locally on your machine;
nothing you paste leaves it.

Free MCP server for AI agent cost control: analyze usage logs, per-agent/team/model attribution, budget-cap alerts, runaway-loop detection, forecasts and savings actions. Log analysis only.

- Live demo: https://agentspend-guard-demo.pages.dev/
- Privacy: https://agentspend-guard-demo.pages.dev/privacy.html

## Install

```bash
npx -y agentspend-guard-mcp-server
```

MCP client config:

```json
{
  "mcpServers": {
    "agentspend-guard": { "command": "npx", "args": ["-y", "agentspend-guard-mcp-server"] }
  }
}
```

Note for directories: this is a local stdio server. It is not deployed to a
hosted endpoint and does not need to be — users run it on their own machine.

## Tools

- `analyze_usage` — Parse CSV/JSON usage logs; attribution by agent/team/model, cap alerts at 50/80/100%, anomalies, forecast, discipline score.
- `detect_anomalies` — Runaway-loop, cost-velocity and outlier detection over a usage log.
- `attribution_csv` — Per-agent/team/model cost attribution as CSV for FinOps spreadsheets.
- `cost_report` — Executive Markdown cost report with verdict, alerts and savings actions.

Synthetic samples are labelled synthetic wherever they appear.

## Honest limits

Analysis of exported usage logs only. This free server does not enforce caps live; enforcement needs your gateway/API integration. Savings figures are labelled estimates, capped to avoid double-counting.

## Paid rental (the full workspace)

Need shared dashboards, alert routing, multi-client workspaces and cap governance for a whole team? AgentSpend Guard rental: https://agentspend-guard-demo.pages.dev/ (Team $499/mo, Agency $999/mo, Enterprise $1,999/mo; 14-day paid pilot $499 credited to month one).

Pricing: Team $499/mo (2,000 requests/mo), Agency $999/mo (10,000 requests/mo), Enterprise $1,999/mo (50,000 requests/mo). 14-day paid pilot $499, fully credited toward month one, no auto-renew, no free trial. Higher tiers include more content, not just a higher
price: multi-client workspaces, white-label reports, approval workflow,
analytics, integrations and admin console by tier. The free MCP tools above
are genuinely useful alone; the rental adds the shared team workspace,
history, community and governance around them.

## License

MIT. The paid rental is a separate hosted service.
