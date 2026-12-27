'use strict';

const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { Dashboard } = require('./dashboard');
const { fetchLimits, findClaude, NotLocalError } = require('./limits');
const { TranscriptIndex, claudeProjectsDir } = require('./transcripts');
const { buildStats } = require('./stats');
const format = require('./format');

const TICK_MS = 30000;
let monitor;

class Monitor {
  constructor(context) {
    this.storage = context.globalStorageUri.fsPath;
    this.limitsFile = path.join(this.storage, 'limits.json');
    this.index = new TranscriptIndex(claudeProjectsDir(), path.join(this.storage, 'transcripts.json'));
    this.limits = { windows: [], fetchedAt: 0, attemptedAt: 0, error: null };
    this.stats = null;
    this.scanError = null;
    this.pausedReason = null;
    this.running = null;
    this.log = vscode.window.createOutputChannel('Claude Usage', { log: true });
    this.dashboard = new Dashboard(context.extensionUri, () => this.refresh(true));
    this.item = vscode.window.createStatusBarItem('claudeUsage.status', vscode.StatusBarAlignment.Right, 100);
    this.item.name = 'Claude Usage';
    this.item.command = 'claudeUsage.openDashboard';
    this.item.text = '$(loading~spin) Claude';
    this.item.show();
    this.timer = setInterval(() => {
      if (vscode.window.state.focused) this.refresh(false);
    }, TICK_MS);
    context.subscriptions.push(
      this.log, this.dashboard, this.item,
      { dispose: () => clearInterval(this.timer) },
      vscode.commands.registerCommand('claudeUsage.openDashboard', () => this.dashboard.show()),
      vscode.commands.registerCommand('claudeUsage.refresh', () => this.refresh(true)),
      vscode.window.onDidChangeWindowState((s) => { if (s.focused) this.refresh(false); }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration('claudeUsage')) return;
        if (e.affectsConfiguration('claudeUsage.claudePath')) this.pausedReason = null;
        this.refresh(e.affectsConfiguration('claudeUsage.claudePath'));
      }),
    );
  }

  get config() {
    return vscode.workspace.getConfiguration('claudeUsage');
  }

  /** One refresh at a time; a forced request made during a refresh runs right after it. */
  refresh(force) {
    if (this.running) {
      if (force) this.queued = true;
      return this.running;
    }
    this.running = this.run(force)
      .catch((error) => this.log.error(error))
      .finally(() => {
        this.running = null;
        if (this.queued) {
          this.queued = false;
          this.refresh(true);
        }
      });
    return this.running;
  }

  async run(force) {
    await fs.promises.mkdir(this.storage, { recursive: true });
    await Promise.all([
      this.updateLimits(force).then(() => this.render()),
      this.updateTranscripts(),
    ]);
    this.render();
  }

  async updateTranscripts() {
    try {
      await this.index.scan();
      this.scanError = null;
    } catch (error) {
      this.scanError = `Could not read Claude Code transcripts: ${error.message}`;
      this.log.error(this.scanError);
    }
    this.scanned = true;
  }

  async updateLimits(force) {
    // Another VS Code window may have fetched more recently.
    try {
      const shared = JSON.parse(await fs.promises.readFile(this.limitsFile, 'utf8'));
      if (shared.attemptedAt > this.limits.attemptedAt) this.limits = shared;
    } catch { /* nothing shared yet */ }

    const now = Date.now();
    const minutes = Math.max(2, this.config.get('limitsRefreshMinutes'));
    // Fetch early once a window has reset, but never more than every 2 minutes.
    const justReset = this.limits.windows.some((w) => w.resetsAt && w.resetsAt <= now && w.resetsAt > this.limits.fetchedAt);
    const wait = justReset ? 2 : minutes;
    if (!force && now - this.limits.attemptedAt < wait * 60000) return;
    if (this.pausedReason) {
      this.limits = { ...this.limits, error: this.pausedReason };
      return;
    }

    const official = vscode.extensions.getExtension('anthropic.claude-code');
    const claude = findClaude(this.config.get('claudePath'), official && official.extensionPath);
    let next;
    try {
      if (!claude) throw new Error('Claude Code was not found. Install its VS Code extension or set claudeUsage.claudePath.');
      const windows = await fetchLimits(claude, this.storage);
      next = { windows, fetchedAt: Date.now(), attemptedAt: Date.now(), error: null };
    } catch (error) {
      if (error instanceof NotLocalError) this.pausedReason = error.message;
      this.log.warn(error.message);
      next = { ...this.limits, attemptedAt: Date.now(), error: error.message };
    }
    this.limits = next;
    const temp = `${this.limitsFile}.${process.pid}.tmp`;
    await fs.promises.writeFile(temp, JSON.stringify(next));
    await fs.promises.rename(temp, this.limitsFile);
  }

  render() {
    const now = Date.now();
    if (this.scanned) this.stats = buildStats(this.index.records(), this.limits.windows, this.config.get('pricing'), now);
    // A window past its reset time no longer describes current usage.
    const windows = this.limits.windows.filter((w) => !w.resetsAt || w.resetsAt > now);
    this.renderStatusBar(windows, now);
    this.dashboard.update({
      windows,
      limitsError: this.limits.error,
      fetchedAt: this.limits.fetchedAt,
      warning: this.config.get('warningPercent'),
      critical: this.config.get('criticalPercent'),
      stats: this.stats,
      scanError: this.scanError,
    });
  }

  renderStatusBar(windows, now) {
    const session = windows.find((w) => w.id === 'session');
    const week = windows.find((w) => w.id === 'week');
    const today = this.stats && this.stats.periods.find((p) => p.id === 'today').totals;
    const parts = {
      session: session && `5h ${session.percent}%`,
      weekly: week && `7d ${week.percent}%`,
      reset: session && session.resetsAt && `$(history) ${format.duration(session.resetsAt - now)}`,
      costToday: today && `~${format.usd(today.cost)}`,
    };
    const shown = this.config.get('statusBarItems').map((name) => parts[name]).filter(Boolean);
    const icon = this.limits.error ? '$(warning)' : '$(pulse)';
    this.item.text = `${icon} ${shown.join('  ') || 'Claude'}`;

    const highest = Math.max(0, ...windows.map((w) => w.percent));
    const level = highest >= this.config.get('criticalPercent') ? 'error' : highest >= this.config.get('warningPercent') ? 'warning' : null;
    this.item.backgroundColor = level ? new vscode.ThemeColor(`statusBarItem.${level}Background`) : undefined;
    this.item.tooltip = this.tooltip(windows, today, now);
  }

  tooltip(windows, today, now) {
    const md = new vscode.MarkdownString('', true);
    md.appendMarkdown('**Claude Code usage**\n\n');
    if (windows.length) {
      md.appendMarkdown('| | | |\n|:--|:--|:--|\n');
      for (const w of windows) {
        const filled = Math.min(10, Math.round(w.percent / 10));
        const reset = w.resetsAt ? `resets in ${format.duration(w.resetsAt - now)}` : '';
        md.appendMarkdown(`| ${w.label.replace(/[|\\[\]<>]/g, '')} | \`${'█'.repeat(filled)}${'░'.repeat(10 - filled)}\` **${w.percent}%** | ${reset} |\n`);
      }
      md.appendMarkdown('\n');
    }
    if (today) {
      md.appendMarkdown(`**Today** ${format.usd(today.cost)} est. API cost\n\n`);
      md.appendMarkdown(`${format.tokens(today.input)} input · ${format.tokens(today.output)} output · ${format.tokens(today.cacheRead)} cache read · ${format.tokens(today.cacheWrite)} cache write\n\n`);
    }
    if (this.limits.error) {
      md.appendMarkdown('$(warning) ');
      md.appendText(this.limits.error);
      md.appendMarkdown('\n\n');
    }
    if (this.limits.fetchedAt) md.appendMarkdown(`Limits checked ${format.duration(now - this.limits.fetchedAt)} ago. `);
    md.appendMarkdown('Click for details.');
    return md;
  }
}

function activate(context) {
  monitor = new Monitor(context);
  monitor.refresh(false);
}

function deactivate() {
  return monitor?.index.save().catch(() => {});
}

module.exports = { activate, deactivate };
