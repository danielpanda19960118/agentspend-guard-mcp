#!/usr/bin/env node
'use strict';
/**
 * AgentSpend Guard Cost Caps MCP server (free, MIT).
 * Free MCP server for AI agent cost control: analyze usage logs, per-agent/team/model attribution, budget-cap alerts, runaway-loop detection, forecasts and savings actions. Log analysis only.
 * Honest limits: Analysis of exported usage logs only. This free server does not enforce caps live; enforcement needs your gateway/API integration. Savings figures are labelled estimates, capped to avoid double-counting.
 * Zero dependencies; stdio JSON-RPC transport. Logs go to stderr only.
 */

const core = require('./lib/core.js');
const SERVER_NAME = 'agentspend-guard-mcp';
const INSTRUCTIONS = 'Free AI agent cost-control tools over exported usage logs. Analysis only — live cap enforcement needs your gateway/API integration.';
const FUNNEL = 'Need shared dashboards, alert routing, multi-client workspaces and cap governance for a whole team? AgentSpend Guard rental: https://agentspend-guard-demo.pages.dev/ (Team $499/mo, Agency $999/mo, Enterprise $1,999/mo; 14-day paid pilot $499 credited to month one).';
const logInput = {
  logText: { type: 'string', description: 'Usage log as CSV with header (agent,team,model,tokens,cost,timestamp) or JSON lines/array with the same fields.' },
  sample: { type: 'string', enum: ['runaway', 'healthy'], description: 'Use a labelled synthetic sample instead of logText.' },
  caps: { type: 'object', description: 'Optional monthly budget caps in USD, e.g. {"agent":{"research-agent":50},"team":{"platform":200},"model":{},"total":500}. Alerts fire at 50/80/100% of cap.' },
};
function analyzeFrom(args) {
  const sample = args.sample === 'runaway' ? core.sampleRunaway()
    : args.sample === 'healthy' ? core.sampleHealthy() : null;
  const parsed = core.parseLogs(sample ? sample.text : (args.logText || ''));
  if (!parsed.rows.length) throw new Error('No usage rows parsed. ' + (parsed.errors || []).join(' '));
  return core.analyze(parsed.rows, { caps: args.caps || {}, synthetic: !!sample,
    label: sample ? sample.label : 'Usage analysis' });
}
const TOOLS = [
  { name: 'analyze_usage',
    description: 'Analyze an exported AI agent usage log (CSV/JSON): total cost/tokens, attribution by agent, team and model, budget-cap alerts at 50/80/100% of the caps you pass, runaway/velocity anomalies, month-end forecast, labelled savings estimates and a 0-100 cost-discipline score. Log analysis only — it does not enforce caps live.',
    inputSchema: { type: 'object', properties: logInput },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (args) => { const r = analyzeFrom(args); return { score: r.score, verdict: r.verdict, calls: r.calls,
      totalCost: r.totalCost, totalTokens: r.totalTokens, avgCostPerCall: r.avgCostPerCall,
      byAgent: r.byAgent, byTeam: r.byTeam, byModel: r.byModel, alerts: r.alerts,
      anomalies: r.anomalies, forecast: r.forecast, savings: r.savings, estimatedSaving: r.estimatedSaving,
      syntheticSample: args.sample || null, honestLimit: r.honestLimit, note: FUNNEL }; } },
  { name: 'detect_anomalies',
    description: 'Detect cost anomalies in an agent usage log: repeated-call runaway loops (same agent+model bursting in a short window), cost-velocity spikes and per-call cost outliers, each with severity and evidence counts.',
    inputSchema: { type: 'object', properties: logInput },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (args) => { const r = analyzeFrom(args);
      return { anomalyCount: r.anomalies.length, anomalies: r.anomalies,
        syntheticSample: args.sample || null, honestLimit: r.honestLimit }; } },
  { name: 'attribution_csv',
    description: 'Return per-agent, per-team and per-model cost attribution as CSV (scope,name,calls,tokens,cost_usd,share_pct,avg_cost_per_call) ready for a FinOps spreadsheet or chargeback pack.',
    inputSchema: { type: 'object', properties: logInput },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (args) => { const r = analyzeFrom(args);
      return { totalCost: r.totalCost, csv: core.attributionCSV(r), syntheticSample: args.sample || null }; } },
  { name: 'cost_report',
    description: 'Generate an executive Markdown cost report from a usage log: discipline score, verdict, top spenders, cap alerts, anomalies, forecast and savings actions with labelled estimates.',
    inputSchema: { type: 'object', properties: { ...logInput,
      brand: { type: 'string', description: 'Optional white-label brand for the report title.' } } },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: (args) => { const r = analyzeFrom(args);
      return { score: r.score, verdict: r.verdict,
        report: core.executiveReport(r, { whiteLabel: !!args.brand, brand: args.brand }),
        syntheticSample: args.sample || null, honestLimit: r.honestLimit, note: FUNNEL }; } },
];

function handle(msg) {
  const { id, method, params } = msg;
  const reply = result => ({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: (params && params.protocolVersion) || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: SERVER_NAME, version: '1.0.0' },
        instructions: INSTRUCTIONS + ' ' + FUNNEL,
      });
    case 'ping': return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS.map(({ run, ...t }) => t) });
    case 'tools/call': {
      const tool = TOOLS.find(t => t.name === (params && params.name));
      if (!tool) return fail(-32602, 'Unknown tool: ' + (params && params.name));
      try {
        const out = tool.run((params && params.arguments) || {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true });
      }
    }
    default:
      if (id === undefined) return null;
      return fail(-32601, 'Method not found: ' + method);
  }
}

if (require.main === module) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const out = handle(JSON.parse(line));
        if (out) process.stdout.write(JSON.stringify(out) + '\n');
      } catch (e) { console.error(SERVER_NAME + ':', e.message); }
    }
  });
  console.error(SERVER_NAME + ' running on stdio');
}

module.exports = { TOOLS, handle };
