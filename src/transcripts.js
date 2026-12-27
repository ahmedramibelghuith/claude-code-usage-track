'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { normalizeModel } = require('./pricing');

const CACHE_VERSION = 1;
const KEEP_MS = 31 * 86400000;
const NEWLINE = 10;

function claudeProjectsDir() {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
}

/** One transcript line -> one usage record, or null. Only counts and ids are kept, never message text. */
function parseLine(line) {
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return null;
  let entry;
  try {
    entry = JSON.parse(line.toString('utf8'));
  } catch {
    return null;
  }
  const message = entry.message;
  const usage = message && message.usage;
  if (entry.type !== 'assistant' || !usage || !message.model || message.model === '<synthetic>') return null;
  const time = Date.parse(entry.timestamp);
  const id = message.id || entry.requestId || entry.uuid;
  if (!id || Number.isNaN(time)) return null;
  const written = usage.cache_creation_input_tokens || 0;
  const write1h = (usage.cache_creation && usage.cache_creation.ephemeral_1h_input_tokens) || 0;
  return {
    id,
    time,
    model: normalizeModel(message.model),
    session: entry.sessionId || '',
    cwd: entry.cwd || '',
    input: usage.input_tokens || 0,
    output: usage.output_tokens || 0,
    cacheRead: usage.cache_read_input_tokens || 0,
    write5m: Math.max(0, written - write1h),
    write1h,
    searches: (usage.server_tool_use && usage.server_tool_use.web_search_requests) || 0,
    fast: usage.speed === 'fast',
    usOnly: usage.inference_geo === 'us',
  };
}

/** Claude Code writes one line per content block, each repeating the message's usage: keep one per message. */
function keepLatest(records, record) {
  const known = records[record.id];
  if (!known || record.output >= known.output) records[record.id] = record;
}

/** Reads complete lines from `offset` and returns the offset just after the last one. */
async function readLines(file, offset, onLine) {
  let pending = [];
  let position = offset;
  let consumed = offset;
  for await (const chunk of fs.createReadStream(file, { start: offset, highWaterMark: 1 << 20 })) {
    let start = 0;
    let end;
    while ((end = chunk.indexOf(NEWLINE, start)) !== -1) {
      const tail = chunk.subarray(start, end);
      onLine(pending.length ? Buffer.concat([...pending, tail]) : tail);
      pending = [];
      start = end + 1;
      consumed = position + start;
    }
    if (start < chunk.length) pending.push(chunk.subarray(start));
    position += chunk.length;
  }
  return consumed;
}

/** Incremental index over ~/.claude/projects: only bytes added since the last scan are read. */
class TranscriptIndex {
  constructor(root, cacheFile) {
    this.root = root;
    this.cacheFile = cacheFile;
    this.files = null;
    this.savedAt = 0;
    this.dirty = false;
  }

  async load() {
    this.files = {};
    try {
      const cache = JSON.parse(await fs.promises.readFile(this.cacheFile, 'utf8'));
      if (cache.version === CACHE_VERSION && cache.root === this.root) this.files = cache.files;
    } catch { /* first run or unreadable cache: rebuild */ }
  }

  async save() {
    if (!this.dirty) return;
    this.dirty = false;
    this.savedAt = Date.now();
    const temp = `${this.cacheFile}.${process.pid}.tmp`;
    await fs.promises.writeFile(temp, JSON.stringify({ version: CACHE_VERSION, root: this.root, files: this.files }));
    await fs.promises.rename(temp, this.cacheFile);
  }

  async list(dir = this.root, found = []) {
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return found;
      throw error;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await this.list(full, found);
      else if (entry.name.endsWith('.jsonl')) found.push(full);
    }
    return found;
  }

  /** @returns {Promise<boolean>} whether anything changed */
  async scan(now = Date.now()) {
    if (!this.files) await this.load();
    let changed = false;
    const seen = new Set();
    for (const full of await this.list()) {
      const key = path.relative(this.root, full);
      let stat;
      try {
        stat = await fs.promises.stat(full);
      } catch {
        continue; // deleted while scanning
      }
      if (stat.mtimeMs < now - KEEP_MS) continue;
      seen.add(key);
      let file = this.files[key];
      if (file && file.size === stat.size && file.mtime === stat.mtimeMs) continue;
      if (!file || stat.size < file.offset) file = { offset: 0, cwd: '', records: {} };
      try {
        file.offset = await readLines(full, file.offset, (line) => {
          const record = parseLine(line);
          if (!record) return;
          if (!file.cwd) file.cwd = record.cwd;
          delete record.cwd;
          keepLatest(file.records, record);
        });
      } catch {
        continue; // locked or deleted: retried on the next scan
      }
      file.size = stat.size;
      file.mtime = stat.mtimeMs;
      this.files[key] = file;
      changed = true;
    }
    for (const key of Object.keys(this.files)) {
      if (!seen.has(key)) {
        delete this.files[key];
        changed = true;
      }
    }
    if (changed) this.dirty = true;
    if (this.dirty && now - this.savedAt > 5 * 60000) await this.save().catch(() => {});
    return changed;
  }

  /** All records, one per API message, tagged with a project name. */
  records() {
    const files = Object.entries(this.files || {});
    // Main sessions sit directly in the project folder; subagents are nested and may run elsewhere.
    files.sort(([a], [b]) => a.split(path.sep).length - b.split(path.sep).length);
    const names = {};
    const unique = {};
    for (const [key, file] of files) {
      const folder = key.split(path.sep)[0];
      if (!names[folder] && file.cwd) names[folder] = file.cwd.split(/[\\/]/).filter(Boolean).pop();
      for (const record of Object.values(file.records)) keepLatest(unique, { ...record, folder });
    }
    return Object.values(unique).map((r) => ({ ...r, project: names[r.folder] || r.folder }));
  }
}

module.exports = { TranscriptIndex, claudeProjectsDir, parseLine };
