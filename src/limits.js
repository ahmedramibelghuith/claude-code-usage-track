'use strict';

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY = 86400000;

/** Offset of a time zone from UTC, in ms, at a given instant. */
function zoneOffset(ms, timeZone) {
  const parts = {};
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  for (const { type, value } of format.formatToParts(ms)) parts[type] = Number(value);
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return wall - Math.floor(ms / 1000) * 1000;
}

/** Wall-clock time in a zone -> epoch ms. */
function zonedToEpoch(year, month, day, hour, minute, timeZone) {
  const wall = Date.UTC(year, month, day, hour, minute);
  const guess = wall - zoneOffset(wall, timeZone);
  return wall - zoneOffset(guess, timeZone);
}

/** Parses "resets Dec 27, 1pm (Europe/Paris)", with optional year, minutes, or no date at all. */
function parseReset(text, now) {
  const m = /resets\s+(?:([a-z]{3})[a-z]*\s+(\d{1,2})(?:,\s*(\d{4}))?,?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?:\s*\(([^)]+)\))?/i.exec(text);
  if (!m) return null;
  const hour = (Number(m[4]) % 12) + (m[6].toLowerCase() === 'pm' ? 12 : 0);
  const minute = Number(m[5] || 0);
  const zone = m[7] || Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    const today = new Date(now + zoneOffset(now, zone)); // read with getUTC*: "today" in that zone
    const year = today.getUTCFullYear();
    if (!m[1]) {
      const at = (add) => zonedToEpoch(year, today.getUTCMonth(), today.getUTCDate() + add, hour, minute, zone);
      return at(0) > now ? at(0) : at(1);
    }
    const month = MONTHS.indexOf(m[1].toLowerCase());
    if (month < 0) return null;
    const at = (y) => zonedToEpoch(y, month, Number(m[2]), hour, minute, zone);
    if (m[3]) return at(Number(m[3]));
    // No year given: take the one that lands closest to now, so Dec 31 -> Jan 2 works.
    return [year - 1, year, year + 1].map(at).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
  } catch {
    return null; // unknown time zone name
  }
}

/**
 * Reads the "Current ...: N% used" lines of `/usage`.
 * @returns {{id:string,label:string,percent:number,resetsAt:number|null}[]}
 */
function parseUsage(text, now = Date.now()) {
  const windows = [];
  for (const line of text.split('\n')) {
    const m = /^\s*Current ([^:]+):\s*(\d+(?:\.\d+)?)% used(.*)$/i.exec(line);
    if (!m) continue;
    const name = m[1].trim();
    const scope = /^week\s*\((.+)\)$/i.exec(name);
    let id = name.toLowerCase();
    let label = name;
    if (/^session$/i.test(name)) {
      id = 'session';
      label = '5-hour session';
    } else if (/^week$/i.test(name) || (scope && /^all models$/i.test(scope[1]))) {
      id = 'week';
      label = 'Weekly, all models';
    } else if (scope) {
      label = `Weekly, ${scope[1]}`;
    }
    windows.push({ id, label, percent: Number(m[2]), resetsAt: parseReset(m[3], now) });
  }
  return windows;
}

const WINDOW_LENGTH = { session: 5 * 3600000, week: 7 * DAY };

/** Finds the Claude Code executable: setting, official extension, native install, then PATH. */
function findClaude(configured, extensionPath) {
  if (configured) return configured;
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  const candidates = [];
  if (extensionPath) candidates.push(path.join(extensionPath, 'resources', 'native-binary', exe));
  candidates.push(path.join(os.homedir(), '.local', 'bin', exe));
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (path.isAbsolute(dir)) candidates.push(path.join(dir, exe));
  }
  return candidates.find((file) => fs.existsSync(file)) || null;
}

// Deliberately not a real model. /usage needs none, and if a Claude Code version ever sent it to
// the API as a prompt, the request would be rejected as "model not found" instead of being billed.
const NO_MODEL = 'usage-check-only-no-model';
const USAGE_ARGS = ['--output-format', 'json', '--no-session-persistence', '--safe-mode', '--setting-sources', '',
  '--model', NO_MODEL, '--tools', '', '--max-budget-usd', '0.01'];

/** The caller's environment, with every model Claude Code could pick replaced by NO_MODEL. */
function usageEnv() {
  const env = { ...process.env };
  for (const family of ['HAIKU', 'SONNET', 'OPUS', 'FABLE']) env[`ANTHROPIC_DEFAULT_${family}_MODEL`] = NO_MODEL;
  env.ANTHROPIC_MODEL = NO_MODEL;
  env.ANTHROPIC_SMALL_FAST_MODEL = NO_MODEL;
  return env;
}

class NotLocalError extends Error {}

/**
 * Runs Claude Code's own `/usage` command, which it answers without calling a model.
 * Throws NotLocalError when it was treated as a prompt, so the caller stops polling.
 */
function fetchLimits(claude, cwd) {
  const args = ['-p', '/usage', ...USAGE_ARGS];
  return new Promise((resolve, reject) => {
    // No shell: a POSIX shell on Windows would rewrite "/usage" into a file path.
    const child = execFile(claude, args, { cwd, env: usageEnv(), timeout: 60000, windowsHide: true, maxBuffer: 4 << 20 }, (error, stdout, stderr) => {
      let out;
      try {
        out = JSON.parse(stdout);
      } catch {
        const reason = (stderr || (error && error.message) || 'no output').trim().split('\n')[0];
        return reject(new Error(`Claude Code did not return usage: ${reason}`));
      }
      if (out.num_turns > 0 || out.total_cost_usd > 0) {
        return reject(new NotLocalError('This Claude Code version does not answer /usage locally, so limit checks are paused. Update Claude Code, then reload the window.'));
      }
      const text = String(out.result || '');
      const windows = parseUsage(text);
      if (!windows.length) {
        return reject(new Error(text.trim().split('\n')[0] || 'Claude Code reported no plan limits for this account.'));
      }
      resolve(windows);
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end();
  });
}

module.exports = { parseReset, parseUsage, findClaude, fetchLimits, NotLocalError, USAGE_ARGS, usageEnv, WINDOW_LENGTH };
