# Claude Code Usage Track

**English** | [Français](README.fr.md)

Shows your Claude Code usage in the VS Code status bar:

`5h 26%  7d 12%  2h 53m  ~$17.60`

That is: 5-hour session used, weekly limit used, time until the session resets, and today's estimated API cost. Hover for a summary, click for the dashboard:

- Every plan limit Claude Code reports, with a live reset countdown
- Input, output, cache read and cache write tokens
- Usage by model and by project, for this session, today, this limit week, or 30 days
- Estimated API cost per day

The status bar item turns yellow at 75% and red at 90%.

## About

Claude Code has a limit per 5-hour session and a weekly limit, but you have to open a separate screen to see where you stand. This extension keeps those numbers in view while you code, and shows which models and projects use your tokens.

## Install

You need [Node.js](https://nodejs.org) 22 or later, VS Code 1.90 or later, and Claude Code, signed in: either the official VS Code extension or the CLI.

```
git clone https://github.com/ahmedramibelghuith/claude-code-usage-track.git
cd claude-code-usage-track
npx @vscode/vsce package
code --install-extension claude-code-usage-track-0.1.0.vsix
```

Then run **Developer: Reload Window** from the Command Palette. So far it has been tested on Windows only.

## Where the numbers come from

| Data | Source |
|:--|:--|
| Limits and reset times | Claude Code's own `/usage` command, every 5 minutes while VS Code is focused. It uses no tokens. |
| Tokens and cost | Transcripts in `~/.claude/projects` (or `CLAUDE_CONFIG_DIR`) |

The usage check can never be billed: it runs with a model name that does not exist, so if Claude Code ever treated `/usage` as a prompt, the API would reject it. Limit checks then pause and the status bar shows a warning.

The extension makes no network requests of its own and never reads your credentials. From transcripts it keeps only token counts, model, time, message and session ids, and the project path.

## Good to know

- Limits cover your whole account. Tokens and cost cover Claude Code on this machine only, not claude.ai or other computers.
- Cost is what the same tokens would cost at API list prices. It is not what a Pro or Max subscription charges.
- Claude Code deletes old transcripts, after 30 days by default, so history stops there.
- Limits are read from the text `/usage` prints. If a Claude Code update changes that text, the limits show an error until `src/limits.js` is updated. Tokens and cost keep working.

## Settings

| Setting | Default | |
|:--|:--|:--|
| `claudeUsage.statusBarItems` | all four | Which items to show, and in what order: `session`, `weekly`, `reset`, `costToday` |
| `claudeUsage.limitsRefreshMinutes` | 5 | How often to check limits (minimum 2) |
| `claudeUsage.warningPercent` / `criticalPercent` | 75 / 90 | When the status bar changes color |
| `claudeUsage.claudePath` | empty | Path to the Claude Code executable, if it is not found automatically |
| `claudeUsage.pricing` | empty | Prices for models released after this version |

List prices are in `src/pricing.js`, checked on 2026-12-27.

## Development

Press F5 to run it in a development window. `npm test` runs the tests. There are no dependencies and no build step.

## Skills used

- **VS Code extension API**: status bar, webview, commands, settings
- **JavaScript and Node.js**: streaming file reads, child processes, incremental caching
- **Web interface**: HTML and CSS that follow VS Code themes, keyboard-accessible chart
- **Data processing**: JSONL parsing, deduplication, aggregation, cost calculation
- **Security**: content security policy, no access to credentials
- **Testing**: automated tests with the built-in Node.js test runner

## Author

Ahmed Rami Belghuith ([@ahmedramibelghuith](https://github.com/ahmedramibelghuith))

This is an independent project, not affiliated with Anthropic.

## License

[MIT](LICENSE)
