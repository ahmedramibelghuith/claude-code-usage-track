'use strict';

// USD per million tokens, first-party list prices.
// Source: https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-27)
// Cache writes are always 1.25x input (5 minutes) or 2x input (1 hour).
const PRICES = {
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, fast: 2 },
  'claude-mythos-5-2': { input: 8, output: 40, cacheRead: 0.2, fast: 2 },
  'claude-fable-5-1': { input: 10, output: 50, cacheRead: 0.25 },
  'claude-mythos-5-1': { input: 10, output: 50, cacheRead: 0.25 },
  'claude-fable-5': { input: 10, output: 50, cacheRead: 1 },
  'claude-mythos-5': { input: 10, output: 50, cacheRead: 1 },
  'claude-opus-5-6': { input: 4, output: 20, cacheRead: 0.2, fast: 2 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, fast: 2 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5, fast: 2 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-7': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-6': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-5': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-1': { input: 15, output: 75, cacheRead: 1.5 },
  'claude-opus-4': { input: 15, output: 75, cacheRead: 1.5 },
  'claude-sonnet-5-6': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cacheRead: 0.2 },
  'claude-sonnet-4-6': { input: 3, output: 15, cacheRead: 0.3 },
  'claude-sonnet-4-5': { input: 3, output: 15, cacheRead: 0.3 },
  'claude-sonnet-4': { input: 3, output: 15, cacheRead: 0.3 },
  'claude-haiku-5-5': {
    input: 0.1, output: 0.5, cacheRead: 0.01,
    // A request whose whole prompt is over the threshold pays these prices.
    longPrompt: { over: 100000, input: 0.5, output: 2.5, cacheRead: 0.05 },
  },
  'claude-haiku-4-5': { input: 1, output: 5, cacheRead: 0.1 },
};

const WEB_SEARCH_USD = 0.01;
const US_ONLY_MULTIPLIER = 1.1;

/** Strips provider prefixes, dates and suffixes: "us.anthropic.claude-haiku-4-5-20251001-v1:0" -> "claude-haiku-4-5". */
function normalizeModel(id) {
  const m = /claude-[a-z]+-\d+(?:-\d{1,2}(?!\d))?/.exec(id);
  return m ? m[0] : id;
}

/** "claude-opus-5-6" -> "Opus 5.6" */
function modelName(id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?$/.exec(id);
  if (!m) return id;
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
}

/**
 * Estimated USD for one API response, or null when the model has no known price.
 * @param {{model:string,input:number,output:number,cacheRead:number,write5m:number,write1h:number,searches:number,fast:boolean,usOnly:boolean}} r
 * @param {Record<string, {input:number,output:number,cacheRead:number}>} [overrides]
 */
function costOf(r, overrides = {}) {
  const base = overrides[r.model] || PRICES[r.model];
  if (!base) return null;
  const prompt = r.input + r.cacheRead + r.write5m + r.write1h;
  const p = base.longPrompt && prompt > base.longPrompt.over ? base.longPrompt : base;
  const tokens = r.input * p.input
    + r.write5m * p.input * 1.25
    + r.write1h * p.input * 2
    + r.cacheRead * p.cacheRead
    + r.output * p.output;
  const multiplier = (r.fast ? base.fast || 1 : 1) * (r.usOnly ? US_ONLY_MULTIPLIER : 1);
  return (tokens / 1e6) * multiplier + r.searches * WEB_SEARCH_USD;
}

module.exports = { PRICES, normalizeModel, modelName, costOf };
