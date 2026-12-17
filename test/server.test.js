'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { TOOLS, handle } = require('../index.js');

const call = (name, args) => {
  const r = handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  assert.ok(r.result && !r.result.isError, JSON.stringify(r));
  return r.result.structuredContent || JSON.parse(r.result.content[0].text);
};

test('initialize + tools/list exposes 4 documented tools', () => {
  const init = handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.strictEqual(init.result.serverInfo.name, 'agentspend-guard-mcp');
  const r = handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.strictEqual(r.result.tools.length, 4);
  for (const t of r.result.tools) assert.ok(t.description.length > 40, t.name);
});

test('analyze_usage synthetic sample scores 35', () => {
  const out = call('analyze_usage', {"sample": "runaway"});
  assert.strictEqual(out.score, 35);
});

test('analyze_usage synthetic sample scores 100', () => {
  const out = call('analyze_usage', {"sample": "healthy"});
  assert.strictEqual(out.score, 100);
});

test('stdio protocol smoke: initialize + tools/list + tools/call', async () => {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'index.js')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', d => lines.push(...d.split('\n').filter(Boolean)));
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'analyze_usage', arguments: {"sample": "runaway"} } }) + '\n');
  await new Promise(r => setTimeout(r, 900));
  proc.kill();
  const msgs = lines.map(l => JSON.parse(l));
  assert.strictEqual(msgs[0].result.serverInfo.name, 'agentspend-guard-mcp');
  assert.strictEqual(msgs[1].result.tools.length, 4);
  const out = msgs[2].result.structuredContent || JSON.parse(msgs[2].result.content[0].text);
  assert.strictEqual(out.score, 35);
});
