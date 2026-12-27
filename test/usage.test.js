'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { parseUsage, parseReset } = require('../src/limits');
const { costOf, normalizeModel, modelName } = require('../src/pricing');
const { TranscriptIndex } = require('../src/transcripts');
const { buildStats } = require('../src/stats');
const format = require('../src/format');

const NOW = Date.parse('2026-12-27T09:58:00Z');
const record = (over) => ({ model: 'claude-opus-5-6', input: 0, output: 0, cacheRead: 0, write5m: 0, write1h: 0, searches: 0, fast: false, usOnly: false, ...over });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test('parses real /usage output', () => {
  const text = 'You are currently using your subscription to power your Claude Code usage\n\n'
    + 'Current session: 24% used · 2h 2m of 5h · resets Dec 27, 1pm (Europe/Paris)\n'
    + 'Current week (all models): 12% used · day 2 of 7 · resets Jan 2, 2027, 12am (Europe/Paris)\n'
    + 'Current week (Opus): 3.5% used\n\nLast 24h · 449 requests\n  69%  Start fresh when you switch tasks';
  assert.deepEqual(parseUsage(text, NOW), [
    { id: 'session', label: '5-hour session', percent: 24, resetsAt: Date.parse('2026-12-27T12:00:00Z') },
    { id: 'week', label: 'Weekly, all models', percent: 12, resetsAt: Date.parse('2027-01-01T23:00:00Z') },
    { id: 'week (opus)', label: 'Weekly, Opus', percent: 3.5, resetsAt: null },
  ]);
});

test('reset times: no date, minutes, year rollover, daylight saving, bad zone', () => {
  assert.equal(parseReset('resets 1:30pm (Europe/Paris)', NOW), Date.parse('2026-12-27T12:30:00Z'));
  assert.equal(parseReset('resets 9am (Europe/Paris)', NOW), Date.parse('2026-12-28T08:00:00Z'));
  assert.equal(parseReset('resets Jan 2, 12am (UTC)', NOW), Date.parse('2027-01-02T00:00:00Z'));
  assert.equal(parseReset('resets Jul 1, 2026, 12pm (America/New_York)', NOW), Date.parse('2026-07-01T16:00:00Z'));
  assert.equal(parseReset('resets 1pm (Nowhere/Land)', NOW), null);
});

test('cost matches what Claude Code itself reported for the same tokens', () => {
  near(costOf(record({ input: 2, output: 422, cacheRead: 25232, write1h: 8193 })), 0.0790384);
  near(costOf(record({ model: 'claude-haiku-5-5', input: 1211, output: 15 })), 0.0001286);
});

test('price modifiers', () => {
  near(costOf(record({ input: 1e6, fast: true })), 8);
  near(costOf(record({ input: 1e6, usOnly: true })), 4.4);
  near(costOf(record({ write5m: 1e6, searches: 2 })), 5.02);
  near(costOf(record({ model: 'claude-haiku-5-5', input: 1000, cacheRead: 100000 })), 0.0055);
  assert.equal(costOf(record({ model: 'claude-new-9' })), null);
  near(costOf(record({ model: 'claude-new-9', output: 1e6 }), { 'claude-new-9': { input: 1, output: 7, cacheRead: 0 } }), 7);
});

test('model ids', () => {
  assert.equal(normalizeModel('claude-haiku-4-5-20251001'), 'claude-haiku-4-5');
  assert.equal(normalizeModel('claude-opus-4-20250514'), 'claude-opus-4');
  assert.equal(normalizeModel('us.anthropic.claude-opus-5-6-v1:0'), 'claude-opus-5-6');
  assert.equal(normalizeModel('claude-opus-5-6[1m]'), 'claude-opus-5-6');
  assert.equal(modelName('claude-opus-5-6'), 'Opus 5.6');
  assert.equal(modelName('claude-fable-5'), 'Fable 5');
});

test('durations', () => {
  assert.equal(format.duration(20000), '<1m');
  assert.equal(format.duration(123 * 60000), '2h 03m');
  assert.equal(format.duration(76 * 3600000), '3d 4h');
});

test('transcripts: dedupes, reads only appended lines, waits for complete lines, drops deleted files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-track-'));
  try {
    const root = path.join(dir, 'projects');
    const nested = path.join(root, 'proj', 's1', 'subagents');
    fs.mkdirSync(nested, { recursive: true });
    const line = (id, output) => JSON.stringify({
      type: 'assistant', sessionId: 's1', cwd: 'C:\\code\\é-app', timestamp: new Date(NOW - 60000).toISOString(),
      message: { id, model: 'claude-opus-5-6', usage: { input_tokens: 1, output_tokens: output, cache_read_input_tokens: 5, cache_creation_input_tokens: 10, cache_creation: { ephemeral_1h_input_tokens: 4 } } },
    });
    const file = path.join(root, 'proj', 's1.jsonl');
    const cache = path.join(dir, 'cache.json');
    fs.writeFileSync(file, `${line('a', 10)}\n${line('a', 20)}\n{"type":"user"}\nnot json "usage" "assistant"\n`);
    fs.writeFileSync(path.join(nested, 'agent-1.jsonl'), `${line('a', 20)}\n${line('b', 7)}\n`);

    const index = new TranscriptIndex(root, cache);
    assert.equal(await index.scan(NOW), true);
    let records = index.records();
    assert.deepEqual(records.map((r) => [r.id, r.output]).sort(), [['a', 20], ['b', 7]]);
    assert.deepEqual([records[0].project, records[0].write5m, records[0].write1h], ['é-app', 6, 4]);
    assert.equal(await index.scan(NOW), false);

    const next = line('c', 3);
    fs.appendFileSync(file, next.slice(0, 40));
    await index.scan(NOW);
    assert.equal(index.records().length, 2);
    fs.appendFileSync(file, `${next.slice(40)}\n`);
    await index.scan(NOW);
    assert.equal(index.records().length, 3);

    await index.save();
    const reloaded = new TranscriptIndex(root, cache);
    assert.equal(await reloaded.scan(NOW), false);
    assert.equal(reloaded.records().length, 3);

    const { periods, activeSessions, daily } = buildStats(reloaded.records(), [], {}, NOW);
    assert.deepEqual(periods.map((p) => p.totals.requests), [3, 3, 3, 3]);
    assert.equal(periods[0].totals.output, 30);
    assert.equal(activeSessions, 1);
    assert.equal(daily.length, 30);

    fs.rmSync(file);
    await reloaded.scan(NOW);
    assert.equal(reloaded.records().length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('session period follows the limit window', () => {
  const at = (minutes, id) => record({ id, time: NOW - minutes * 60000, output: 1, folder: 'p', project: 'p', session: 's' });
  const windows = [{ id: 'session', percent: 1, resetsAt: NOW + 4 * 3600000 }];
  const { periods } = buildStats([at(30, 'in'), at(90, 'before')], windows, {}, NOW);
  assert.equal(periods[0].totals.requests, 1);
});
