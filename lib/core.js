/* AgentSpend Guard core engine — pure, deterministic, offline.
   Analysis of exported usage logs only. Live enforcement (hard stops,
   throttling, routing) requires the buyer's own gateway/API integration;
   this engine tells you where the money went and what to cap. */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.SpendCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var TIERS = {
    team: { id: "team", name: "Team", price: 499, requests: 2000,
      features: ["attribution", "caps", "alerts", "workspace", "community", "leaderboard", "verseFavorites"] },
    agency: { id: "agency", name: "Agency", price: 999, requests: 10000,
      features: ["attribution", "caps", "alerts", "workspace", "community", "leaderboard", "verseFavorites",
        "multiClient", "privateSpaces", "whiteLabelReport", "forecast", "savingsPlan", "analytics", "integrations"] },
    enterprise: { id: "enterprise", name: "Enterprise", price: 1999, requests: 50000,
      features: ["attribution", "caps", "alerts", "workspace", "community", "leaderboard", "verseFavorites",
        "multiClient", "privateSpaces", "whiteLabelReport", "forecast", "savingsPlan", "analytics", "integrations",
        "policySpec", "admin", "moderation", "auditLog", "webhooks"] }
  };
  var PILOT = { days: 14, price: 499, creditedToMonthOne: true, autoRenew: false };
  var ALERT_THRESHOLDS = [50, 80, 100];
  var HONEST_LIMIT = "Analysis of exported logs only. Live enforcement (hard stops, throttling, model routing at call time) requires your own gateway/API integration. Estimates are labelled as estimates; verify against your provider invoice.";

  function hasFeature(plan, feature) {
    var t = TIERS[plan] || TIERS.team;
    return t.features.indexOf(feature) !== -1;
  }
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) { return "$" + (Math.round((+n || 0) * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function round2(n) { return Math.round(n * 100) / 100; }

  var ALIASES = {
    agent: ["agent", "agent_id", "agent_name", "bot", "assistant", "service"],
    team: ["team", "department", "org", "client", "project", "workspace"],
    model: ["model", "model_id", "deployment", "engine"],
    tokens: ["tokens", "total_tokens", "token_count", "usage_tokens"],
    inputTokens: ["input_tokens", "prompt_tokens"],
    outputTokens: ["output_tokens", "completion_tokens"],
    cost: ["cost", "cost_usd", "amount", "spend", "price", "usd"],
    ts: ["timestamp", "ts", "time", "created_at", "date", "datetime"],
    task: ["task", "task_type", "purpose", "route", "endpoint", "prompt_hash", "request_id"]
  };
  function pick(obj, names) {
    var keys = Object.keys(obj || {});
    for (var i = 0; i < names.length; i++) {
      for (var j = 0; j < keys.length; j++) {
        if (keys[j].toLowerCase().trim() === names[i]) return obj[keys[j]];
      }
    }
    return undefined;
  }
  function normalizeRow(raw, idx) {
    var tokens = parseFloat(pick(raw, ALIASES.tokens));
    if (isNaN(tokens)) {
      var it = parseFloat(pick(raw, ALIASES.inputTokens)) || 0;
      var ot = parseFloat(pick(raw, ALIASES.outputTokens)) || 0;
      tokens = it + ot;
    }
    var cost = parseFloat(String(pick(raw, ALIASES.cost) == null ? "" : pick(raw, ALIASES.cost)).replace(/[$,]/g, ""));
    var tsRaw = pick(raw, ALIASES.ts);
    var ts = tsRaw ? new Date(tsRaw) : null;
    return {
      agent: String(pick(raw, ALIASES.agent) || "unknown-agent").trim().slice(0, 80) || "unknown-agent",
      team: String(pick(raw, ALIASES.team) || "unassigned").trim().slice(0, 80) || "unassigned",
      model: String(pick(raw, ALIASES.model) || "unknown-model").trim().slice(0, 80) || "unknown-model",
      tokens: isNaN(tokens) ? 0 : Math.max(0, tokens),
      cost: isNaN(cost) ? 0 : Math.max(0, cost),
      costMissing: isNaN(cost),
      ts: ts && !isNaN(ts.getTime()) ? ts.toISOString() : null,
      task: String(pick(raw, ALIASES.task) || "").trim().slice(0, 80),
      idx: idx
    };
  }
  function splitCSVLine(line) {
    var out = [], cur = "", q = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (q) {
        if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ",") { out.push(cur); cur = ""; }
      else cur += c;
    }
    out.push(cur);
    return out.map(function (s) { return s.trim(); });
  }
  /* Accepts: CSV with header, JSON lines, or a JSON array. */
  function parseLogs(text) {
    var errors = [], rows = [];
    var src = String(text || "").trim();
    if (!src) return { rows: [], errors: ["No log data provided. Paste CSV (with header) or JSON lines."], format: "empty" };
    if (src[0] === "[") {
      try {
        var arr = JSON.parse(src);
        if (!Array.isArray(arr)) errors.push("JSON input is not an array.");
        else arr.forEach(function (r, i) { rows.push(normalizeRow(r, i)); });
        return { rows: rows, errors: errors, format: "json-array" };
      } catch (e) { errors.push("JSON array parse failed: " + e.message); return { rows: [], errors: errors, format: "json-array" }; }
    }
    var lines = src.split(/\r?\n/).filter(function (l) { return l.trim(); });
    var jsonCount = lines.filter(function (l) { return l.trim()[0] === "{"; }).length;
    if (jsonCount >= Math.max(1, lines.length - 1)) {
      lines.forEach(function (l, i) {
        try { rows.push(normalizeRow(JSON.parse(l), i)); }
        catch (e) { errors.push("Line " + (i + 1) + ": invalid JSON."); }
      });
      return { rows: rows, errors: errors, format: "json-lines" };
    }
    var header = splitCSVLine(lines[0]);
    var known = [];
    Object.keys(ALIASES).forEach(function (k) { known = known.concat(ALIASES[k]); });
    if (!header.some(function (h) { return known.indexOf(h.toLowerCase().trim()) !== -1; })) {
      errors.push("CSV header not recognised. Expected columns like: agent,team,model,tokens,cost,timestamp");
      return { rows: [], errors: errors, format: "csv" };
    }
    for (var i = 1; i < lines.length; i++) {
      var cells = splitCSVLine(lines[i]);
      var obj = {};
      header.forEach(function (h, j) { obj[h] = cells[j]; });
      rows.push(normalizeRow(obj, i - 1));
    }
    return { rows: rows, errors: errors, format: "csv" };
  }

  function groupBy(rows, key) {
    var map = {};
    rows.forEach(function (r) {
      var k = r[key];
      if (!map[k]) map[k] = { name: k, calls: 0, tokens: 0, cost: 0 };
      map[k].calls++; map[k].tokens += r.tokens; map[k].cost += r.cost;
    });
    var total = rows.reduce(function (s, r) { return s + r.cost; }, 0);
    return Object.keys(map).map(function (k) {
      var g = map[k];
      g.cost = round2(g.cost);
      g.sharePct = total > 0 ? round2(g.cost / total * 100) : 0;
      g.avgCostPerCall = g.calls ? round2(g.cost / g.calls * 10000) / 10000 : 0;
      g.avgTokensPerCall = g.calls ? Math.round(g.tokens / g.calls) : 0;
      return g;
    }).sort(function (a, b) { return b.cost - a.cost; });
  }

  function capAlerts(byAgent, byTeam, caps) {
    caps = caps || {};
    var alerts = [];
    function check(groups, scope, capMap) {
      groups.forEach(function (g) {
        var cap = capMap && capMap[g.name] != null ? +capMap[g.name] : null;
        if (cap == null || !(cap > 0)) return;
        var pct = g.cost / cap * 100;
        ALERT_THRESHOLDS.forEach(function (t) {
          if (pct >= t) alerts.push({
            scope: scope, name: g.name, threshold: t, cap: cap, spent: g.cost,
            pctOfCap: round2(pct), overBy: round2(Math.max(0, g.cost - cap)),
            severity: t >= 100 ? "critical" : t >= 80 ? "high" : "medium",
            message: scope + " \"" + g.name + "\" is at " + round2(pct) + "% of its " + money(cap) + " cap (" + money(g.cost) + " spent) — crossed the " + t + "% alert threshold."
          });
        });
      });
    }
    check(byAgent, "agent", caps.agent);
    check(byTeam, "team", caps.team);
    /* Keep only the highest threshold per scope+name for the headline list,
       but report every crossed threshold count. */
    var best = {};
    alerts.forEach(function (a) {
      var k = a.scope + ":" + a.name;
      if (!best[k] || a.threshold > best[k].threshold) best[k] = a;
    });
    return { alerts: Object.keys(best).map(function (k) { return best[k]; })
      .sort(function (a, b) { return b.pctOfCap - a.pctOfCap; }),
      thresholdsCrossed: alerts.length };
  }

  /* Runaway-loop + cost-velocity detection. Deterministic thresholds. */
  function detectAnomalies(rows) {
    var anomalies = [];
    var timed = rows.filter(function (r) { return r.ts; })
      .sort(function (a, b) { return new Date(a.ts) - new Date(b.ts); });
    /* 1. Repeated calls: same agent+model, >=20 calls inside any 10-minute window. */
    var byPair = {};
    timed.forEach(function (r) {
      var k = r.agent + "|" + r.model;
      (byPair[k] = byPair[k] || []).push(r);
    });
    Object.keys(byPair).forEach(function (k) {
      var list = byPair[k], best = 0, bestStart = null, bestCost = 0;
      for (var i = 0; i < list.length; i++) {
        var t0 = new Date(list[i].ts).getTime(), count = 0, cost = 0;
        for (var j = i; j < list.length; j++) {
          if (new Date(list[j].ts).getTime() - t0 > 10 * 60000) break;
          count++; cost += list[j].cost;
        }
        if (count > best) { best = count; bestStart = list[i].ts; bestCost = cost; }
      }
      if (best >= 20) anomalies.push({
        type: "runaway-loop", severity: best >= 60 ? "critical" : "high",
        agent: list[0].agent, model: list[0].model, callsInWindow: best, windowMinutes: 10,
        windowStart: bestStart, windowCost: round2(bestCost),
        title: "Possible runaway loop: " + list[0].agent,
        detail: best + " calls to " + list[0].model + " within 10 minutes starting " + bestStart + " (" + money(bestCost) + " in that window). Repeated-call pattern is consistent with a retry/agent loop. Add a per-agent call-rate cap and a loop breaker in your gateway."
      });
    });
    /* 2. Identical-token repeats: same agent, same token count >=15 times (cacheable / looped prompt). */
    var byTok = {};
    rows.forEach(function (r) {
      if (r.tokens > 0) { var k = r.agent + "|" + r.tokens; (byTok[k] = byTok[k] || []).push(r); }
    });
    Object.keys(byTok).forEach(function (k) {
      var list = byTok[k];
      if (list.length >= 15) anomalies.push({
        type: "identical-repeats", severity: "medium", agent: list[0].agent,
        repeats: list.length, tokensEach: list[0].tokens,
        repeatCost: round2(list.reduce(function (s, r) { return s + r.cost; }, 0)),
        title: "Identical-size repeats: " + list[0].agent,
        detail: list.length + " calls with exactly " + list[0].tokens.toLocaleString("en-US") + " tokens. Identical sizes usually mean the same prompt is being resent — a prompt/response cache could remove most of this cost."
      });
    });
    /* 3. Cost velocity: busiest hour vs median active hour. */
    var byHour = {};
    timed.forEach(function (r) {
      var h = r.ts.slice(0, 13);
      byHour[h] = (byHour[h] || 0) + r.cost;
    });
    var hours = Object.keys(byHour).sort();
    if (hours.length >= 4) {
      var vals = hours.map(function (h) { return byHour[h]; }).sort(function (a, b) { return a - b; });
      var median = vals[Math.floor(vals.length / 2)] || 0;
      var peakHour = hours.reduce(function (a, h) { return byHour[h] > byHour[a] ? h : a; }, hours[0]);
      var peak = byHour[peakHour];
      if (median > 0 && peak >= median * 4 && peak >= 5) anomalies.push({
        type: "cost-velocity", severity: peak >= median * 10 ? "critical" : "high",
        hour: peakHour + ":00 UTC", peakCost: round2(peak), medianHourCost: round2(median),
        multiple: round2(peak / median),
        title: "Cost velocity spike",
        detail: "Hour starting " + peakHour + ":00 UTC cost " + money(peak) + ", " + round2(peak / median) + "x the median active hour (" + money(median) + "). Velocity alerts catch this in the hour it happens instead of at invoice time."
      });
    }
    /* 4. Single-call outliers: cost >= 20x median call cost and >= $1. */
    if (rows.length >= 10) {
      var costs = rows.map(function (r) { return r.cost; }).sort(function (a, b) { return a - b; });
      var med = costs[Math.floor(costs.length / 2)] || 0;
      var outliers = rows.filter(function (r) { return r.cost >= 1 && med > 0 && r.cost >= med * 20; });
      if (outliers.length) anomalies.push({
        type: "expensive-calls", severity: "medium", count: outliers.length,
        outlierCost: round2(outliers.reduce(function (s, r) { return s + r.cost; }, 0)),
        title: "Expensive single calls",
        detail: outliers.length + " call(s) cost at least 20x the median call (" + money(med) + "), totalling " + money(outliers.reduce(function (s, r) { return s + r.cost; }, 0)) + ". Check for oversized context windows or premium-model routing on simple tasks."
      });
    }
    var sevRank = { critical: 0, high: 1, medium: 2 };
    return anomalies.sort(function (a, b) { return sevRank[a.severity] - sevRank[b.severity]; });
  }

  var PREMIUM = /(opus|gpt-5|gpt-4\.5|o1|o3|ultra|max|pro\b|large|premium|sonnet)/i;
  function savingsActions(rows, byModel, anomalies, alerts) {
    var actions = [];
    var total = rows.reduce(function (s, r) { return s + r.cost; }, 0);
    var premium = byModel.filter(function (m) { return PREMIUM.test(m.name); });
    var premiumCost = premium.reduce(function (s, m) { return s + m.cost; }, 0);
    if (premiumCost > 0 && total > 0) {
      /* Estimate: routing the simplest 40% of premium calls to a mid-tier
         model at ~1/5 the price saves ~32% of premium spend. Labelled. */
      var est = round2(premiumCost * 0.32);
      actions.push({ id: "model-routing", title: "Route simple tasks off premium models",
        estimatedMonthlySaving: est, confidence: "estimate",
        detail: "Premium models (" + premium.map(function (m) { return m.name; }).join(", ") + ") account for " + money(premiumCost) + " (" + round2(premiumCost / total * 100) + "% of spend). Routing the simplest ~40% of those calls to a mid-tier model at roughly one-fifth the price would save an estimated " + money(est) + " per period like this one. Validate quality on your own evals before routing." });
    }
    var repeatCost = anomalies.filter(function (a) { return a.type === "identical-repeats"; })
      .reduce(function (s, a) { return s + a.repeatCost; }, 0);
    if (repeatCost > 0) actions.push({ id: "caching", title: "Cache repeated prompts/responses",
      estimatedMonthlySaving: round2(repeatCost * 0.7), confidence: "estimate",
      detail: "Identical-size repeated calls cost " + money(repeatCost) + " in this log. A prompt/response cache typically removes most repeats; estimated saving " + money(repeatCost * 0.7) + " (70% of repeat cost). Cache only where staleness is acceptable." });
    var overCap = (alerts || []).reduce(function (s, a) { return s + a.overBy; }, 0);
    if (overCap > 0) actions.push({ id: "cap-enforcement", title: "Enforce caps at the gateway",
      estimatedMonthlySaving: round2(overCap), confidence: "measured-overage",
      detail: "Spend exceeded configured caps by " + money(overCap) + ". A hard cap with a 50/80/100% alert ladder in your gateway would have stopped or escalated that overage. This product analyses exported logs; enforcement itself needs your gateway/API integration." });
    var loopCost = anomalies.filter(function (a) { return a.type === "runaway-loop"; })
      .reduce(function (s, a) { return s + a.windowCost; }, 0);
    if (loopCost > 0) actions.push({ id: "loop-breaker", title: "Add a runaway-loop breaker",
      estimatedMonthlySaving: round2(loopCost * 0.8), confidence: "estimate",
      detail: "Runaway windows cost " + money(loopCost) + ". A per-agent rate cap (calls/minute) plus a repeated-prompt breaker would have cut an estimated 80% of that. Estimated saving " + money(loopCost * 0.8) + "." });
    if (!actions.length) actions.push({ id: "keep-caps", title: "Keep caps and alerts on",
      estimatedMonthlySaving: 0, confidence: "measured",
      detail: "No premium-model concentration, repeat waste, cap overage or runaway pattern found in this log. Keep per-agent caps with 50/80/100% alerts so the next spike is caught in-hour, not at invoice." });
    return actions.sort(function (a, b) { return b.estimatedMonthlySaving - a.estimatedMonthlySaving; });
  }

  function forecast(rows, totalCost) {
    var timed = rows.filter(function (r) { return r.ts; })
      .sort(function (a, b) { return new Date(a.ts) - new Date(b.ts); });
    if (!timed.length) return { available: false, note: "No timestamps in log; forecast unavailable. Include a timestamp column to forecast month-end." };
    var first = new Date(timed[0].ts), last = new Date(timed[timed.length - 1].ts);
    var spanDays = Math.max(1, (last - first) / 86400000 + 1 / 24);
    var dailyAvg = totalCost / spanDays;
    var daysInMonth = new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth() + 1, 0)).getUTCDate();
    var dayOfMonth = last.getUTCDate();
    var monthToDate = timed.filter(function (r) {
      var d = new Date(r.ts);
      return d.getUTCFullYear() === last.getUTCFullYear() && d.getUTCMonth() === last.getUTCMonth();
    }).reduce(function (s, r) { return s + r.cost; }, 0);
    var projected = monthToDate + dailyAvg * Math.max(0, daysInMonth - dayOfMonth);
    return { available: true, spanDays: round2(spanDays), dailyAverage: round2(dailyAvg),
      monthToDate: round2(monthToDate), daysInMonth: daysInMonth, dayOfMonth: dayOfMonth,
      projectedMonthEnd: round2(projected),
      note: "Linear projection from the observed daily average (" + money(dailyAvg) + "/day over " + round2(spanDays) + " day(s)). It does not model growth, launches or seasonality." };
  }

  function disciplineScore(result) {
    var score = 100;
    result.anomalies.forEach(function (a) {
      score -= a.severity === "critical" ? 25 : a.severity === "high" ? 15 : 7;
    });
    result.alerts.forEach(function (a) { score -= a.threshold >= 100 ? 15 : a.threshold >= 80 ? 8 : 3; });
    if (result.byAgent.length && result.byAgent[0].sharePct > 70) score -= 8;
    if (result.missingCostRows > 0) score -= 5;
    return Math.max(0, Math.min(100, Math.round(score)));
  }

  function analyze(rows, opts) {
    opts = opts || {};
    rows = rows || [];
    var totalCost = round2(rows.reduce(function (s, r) { return s + r.cost; }, 0));
    var totalTokens = rows.reduce(function (s, r) { return s + r.tokens; }, 0);
    var byAgent = groupBy(rows, "agent");
    var byTeam = groupBy(rows, "team");
    var byModel = groupBy(rows, "model");
    var capResult = capAlerts(byAgent, byTeam, opts.caps || {});
    var anomalies = detectAnomalies(rows);
    var daily = {};
    rows.forEach(function (r) { if (r.ts) { var d = r.ts.slice(0, 10); daily[d] = round2((daily[d] || 0) + r.cost); } });
    var result = {
      label: opts.label || "Usage analysis",
      synthetic: !!opts.synthetic,
      calls: rows.length, totalCost: totalCost, totalTokens: totalTokens,
      avgCostPerCall: rows.length ? round2(totalCost / rows.length * 10000) / 10000 : 0,
      missingCostRows: rows.filter(function (r) { return r.costMissing; }).length,
      byAgent: byAgent, byTeam: byTeam, byModel: byModel,
      daily: Object.keys(daily).sort().map(function (d) { return { date: d, cost: daily[d] }; }),
      alerts: capResult.alerts, thresholdsCrossed: capResult.thresholdsCrossed,
      anomalies: anomalies,
      forecast: forecast(rows, totalCost),
      honestLimit: HONEST_LIMIT
    };
    result.savings = savingsActions(rows, byModel, anomalies, capResult.alerts);
    /* Actions overlap (a loop fix also removes repeat cost), so the headline
       total is capped at 85% of observed spend rather than double-counted. */
    result.estimatedSaving = round2(Math.min(totalCost * 0.85,
      result.savings.reduce(function (s, a) { return s + a.estimatedMonthlySaving; }, 0)));
    result.score = disciplineScore(result);
    result.verdict = result.anomalies.some(function (a) { return a.severity === "critical"; }) ||
      result.alerts.some(function (a) { return a.threshold >= 100; })
      ? "Action needed: cap breach or runaway pattern detected."
      : result.anomalies.length || result.alerts.length
        ? "Watch: early-warning thresholds crossed."
        : "Clean: no cap breach, runaway loop or velocity spike in this log.";
    return result;
  }

  /* Deterministic synthetic samples, labelled synthetic everywhere. */
  function sampleRunaway() {
    var lines = ["agent,team,model,tokens,cost,timestamp"];
    var base = Date.UTC(2026, 11, 1, 9, 0, 0);
    var i, t;
    for (i = 0; i < 40; i++) { /* healthy background traffic over 5 days */
      t = new Date(base + i * 3 * 3600000);
      lines.push("support-triage,support,mid-tier-1," + (900 + (i % 7) * 130) + "," + (0.02 + (i % 5) * 0.004).toFixed(3) + "," + t.toISOString());
    }
    for (i = 0; i < 90; i++) { /* runaway loop: 90 premium calls in ~9 minutes */
      t = new Date(base + 2 * 86400000 + i * 6000);
      lines.push("research-agent,platform,premium-opus-x,4200,0.42," + t.toISOString());
    }
    for (i = 0; i < 12; i++) {
      t = new Date(base + 3 * 86400000 + i * 7200000);
      lines.push("sales-qualifier,sales,mid-tier-1," + (1400 + (i % 4) * 200) + ",0.05," + t.toISOString());
    }
    return { label: "Synthetic sample: runaway loop (labelled synthetic)", synthetic: true,
      text: lines.join("\n"),
      caps: { agent: { "research-agent": 20, "support-triage": 50 }, team: { platform: 25 } } };
  }
  function sampleHealthy() {
    var lines = ["agent,team,model,tokens,cost,timestamp"];
    var base = Date.UTC(2026, 11, 1, 9, 0, 0);
    var agents = [["support-triage", "support", "mid-tier-1"], ["docs-helper", "platform", "small-fast-1"],
      ["sales-qualifier", "sales", "mid-tier-1"]];
    for (var i = 0; i < 90; i++) {
      var a = agents[i % 3];
      var t = new Date(base + i * 5400000);
      lines.push(a[0] + "," + a[1] + "," + a[2] + "," + (700 + ((i * 37) % 900)) + "," +
        (0.015 + ((i * 13) % 20) * 0.001).toFixed(3) + "," + t.toISOString());
    }
    return { label: "Synthetic sample: healthy fleet (labelled synthetic)", synthetic: true,
      text: lines.join("\n"),
      caps: { agent: { "support-triage": 50, "docs-helper": 50, "sales-qualifier": 50 }, team: { support: 100 } } };
  }

  function executiveReport(result, opts) {
    opts = opts || {};
    var brand = opts.whiteLabel && opts.brand ? String(opts.brand).slice(0, 60) : "AgentSpend Guard";
    var L = [];
    L.push("# " + brand + " — Agent Cost Executive Report");
    L.push("");
    L.push("Analysis: " + result.label + (result.synthetic ? " (synthetic sample data)" : ""));
    L.push("Cost discipline score: " + result.score + "/100. " + result.verdict);
    L.push("");
    L.push("## Headline numbers");
    L.push("- Calls analysed: " + result.calls.toLocaleString("en-US"));
    L.push("- Total cost in log: " + money(result.totalCost) + " across " + result.totalTokens.toLocaleString("en-US") + " tokens");
    L.push("- Average cost per call: " + money(result.avgCostPerCall));
    if (result.forecast.available) L.push("- Forecast month-end: " + money(result.forecast.projectedMonthEnd) + " (" + result.forecast.note + ")");
    L.push("- Estimated savings identified: " + money(result.estimatedSaving) + " per period like this one (estimates labelled below)");
    L.push("");
    L.push("## Cost attribution");
    [["By agent", result.byAgent], ["By team", result.byTeam], ["By model", result.byModel]].forEach(function (pair) {
      L.push("### " + pair[0]);
      pair[1].slice(0, 10).forEach(function (g) {
        L.push("- " + g.name + ": " + money(g.cost) + " (" + g.sharePct + "%), " + g.calls + " calls, " + money(g.avgCostPerCall) + "/call");
      });
      L.push("");
    });
    L.push("## Budget cap alerts (50/80/100% ladder)");
    if (!result.alerts.length) L.push("- No cap thresholds crossed.");
    result.alerts.forEach(function (a) { L.push("- [" + a.severity + "] " + a.message); });
    L.push("");
    L.push("## Anomalies");
    if (!result.anomalies.length) L.push("- No runaway loop, velocity spike or repeat waste detected.");
    result.anomalies.forEach(function (a) { L.push("- [" + a.severity + "] " + a.title + ": " + a.detail); });
    L.push("");
    L.push("## Savings actions");
    result.savings.forEach(function (a) {
      L.push("- " + a.title + " — estimated saving " + money(a.estimatedMonthlySaving) + " (" + a.confidence + "). " + a.detail);
    });
    L.push("");
    L.push("## Honest limits");
    L.push(HONEST_LIMIT);
    L.push("Pricing: Team $499/mo (2,000 requests/mo), Agency $999/mo (10,000 requests/mo), Enterprise $1,999/mo (50,000 requests/mo). 14-day paid pilot $499, fully credited to month one, no auto-renew. There is no free trial.");
    return L.join("\n");
  }
  function attributionCSV(result) {
    var lines = ["scope,name,calls,tokens,cost_usd,share_pct,avg_cost_per_call"];
    [["agent", result.byAgent], ["team", result.byTeam], ["model", result.byModel]].forEach(function (pair) {
      pair[1].forEach(function (g) {
        lines.push([pair[0], '"' + String(g.name).replace(/"/g, '""') + '"', g.calls, g.tokens, g.cost, g.sharePct, g.avgCostPerCall].join(","));
      });
    });
    return lines.join("\n");
  }
  /* Enterprise: gateway policy/API spec the buyer implements for live enforcement. */
  function policySpec(result, caps) {
    return {
      spec: "agentspend-guard/policy/v1",
      note: "Implement in your own gateway/API layer. AgentSpend Guard analyses exported logs and generates this spec; it does not sit in your request path.",
      alertThresholdsPct: ALERT_THRESHOLDS,
      caps: caps || { agent: {}, team: {} },
      loopBreaker: { maxCallsPerAgentPerMinute: 30, identicalPromptRepeatLimit: 10, action: "pause-agent-and-alert" },
      velocityAlert: { windowMinutes: 60, multipleOfMedianHour: 4, action: "alert" },
      suggestedCapsFromLog: result.byAgent.slice(0, 10).map(function (g) {
        return { agent: g.name, observedCost: g.cost, suggestedMonthlyCap: round2(Math.max(10, g.cost * 1.5)) };
      }),
      webhookEvents: ["cap.threshold.50", "cap.threshold.80", "cap.threshold.100", "anomaly.runaway", "anomaly.velocity"]
    };
  }
  function alertPayload(alert) {
    return { event: "cap.threshold." + alert.threshold, scope: alert.scope, name: alert.name,
      cap: alert.cap, spent: alert.spent, pctOfCap: alert.pctOfCap, severity: alert.severity,
      message: alert.message, source: "agentspend-guard" };
  }

  return { TIERS: TIERS, PILOT: PILOT, ALERT_THRESHOLDS: ALERT_THRESHOLDS, HONEST_LIMIT: HONEST_LIMIT,
    hasFeature: hasFeature, escapeHtml: escapeHtml, money: money,
    parseLogs: parseLogs, analyze: analyze, detectAnomalies: detectAnomalies,
    sampleRunaway: sampleRunaway, sampleHealthy: sampleHealthy,
    executiveReport: executiveReport, attributionCSV: attributionCSV,
    policySpec: policySpec, alertPayload: alertPayload };
});
