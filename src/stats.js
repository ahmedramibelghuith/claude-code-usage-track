'use strict';

const { costOf, modelName } = require('./pricing');
const { WINDOW_LENGTH } = require('./limits');

const DAY = 86400000;
const ACTIVE_MS = 10 * 60000;

const empty = (extra) => ({ requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, cost: 0, unpriced: false, ...extra });

function add(total, r) {
  const cacheWrite = r.write5m + r.write1h;
  total.requests += 1;
  total.input += r.input;
  total.output += r.output;
  total.cacheRead += r.cacheRead;
  total.cacheWrite += cacheWrite;
  total.tokens += r.input + r.output + r.cacheRead + cacheWrite;
  if (r.cost === null) total.unpriced = true;
  else total.cost += r.cost;
}

function group(records, keyOf, nameOf) {
  const groups = new Map();
  for (const r of records) {
    const key = keyOf(r);
    if (!groups.has(key)) groups.set(key, empty({ name: nameOf(r) }));
    add(groups.get(key), r);
  }
  return [...groups.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens);
}

function summarize(records) {
  const totals = empty();
  for (const r of records) add(totals, r);
  return {
    totals,
    models: group(records, (r) => r.model, (r) => modelName(r.model)),
    projects: group(records, (r) => r.folder, (r) => r.project),
  };
}

function startOfDay(ms, addDays = 0) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + addDays).getTime();
}

/** Where a limit window started, or null when its reset time is unknown or already past. */
function windowStart(windows, id, now) {
  const w = windows.find((x) => x.id === id);
  return w && w.resetsAt > now ? w.resetsAt - WINDOW_LENGTH[id] : null;
}

/** Everything the status bar and the dashboard show about tokens and cost. */
function buildStats(rawRecords, windows, overrides, now = Date.now()) {
  const records = rawRecords.map((r) => ({ ...r, cost: costOf(r, overrides) }));
  const since = (from) => records.filter((r) => r.time >= from);
  const session = windowStart(windows, 'session', now);
  const week = windowStart(windows, 'week', now);
  const periods = [
    { id: 'session', label: session ? 'This 5-hour session' : 'Last 5 hours', from: session ?? now - WINDOW_LENGTH.session },
    { id: 'today', label: 'Today', from: startOfDay(now) },
    { id: 'week', label: week ? 'This limit week' : 'Last 7 days', from: week ?? now - WINDOW_LENGTH.week },
    { id: 'month', label: 'Last 30 days', from: startOfDay(now, -29) },
  ].map((p) => ({ ...p, ...summarize(since(p.from)) }));

  const daily = [];
  for (let i = 29; i >= 0; i--) {
    const from = startOfDay(now, -i);
    const to = startOfDay(now, 1 - i);
    const totals = empty();
    for (const r of records) if (r.time >= from && r.time < to) add(totals, r);
    daily.push({ day: from, ...totals });
  }
  const activeSessions = new Set(since(now - ACTIVE_MS).map((r) => r.session)).size;
  return { periods, daily, activeSessions };
}

module.exports = { buildStats };
