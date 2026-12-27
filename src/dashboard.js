'use strict';

const crypto = require('crypto');
const vscode = require('vscode');

class Dashboard {
  constructor(extensionUri, onRefresh) {
    this.extensionUri = extensionUri;
    this.onRefresh = onRefresh;
    this.panel = null;
    this.state = null;
  }

  show() {
    if (this.panel) return this.panel.reveal();
    const media = vscode.Uri.joinPath(this.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel('claudeUsage.dashboard', 'Claude Usage', vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [media],
    });
    this.panel = panel;
    panel.iconPath = new vscode.ThemeIcon('graph');
    panel.onDidDispose(() => { this.panel = null; });
    panel.webview.onDidReceiveMessage((message) => {
      if (message.type === 'ready') this.post();
      if (message.type === 'refresh') this.onRefresh();
    });
    const uri = (name) => panel.webview.asWebviewUri(vscode.Uri.joinPath(media, name));
    const nonce = crypto.randomBytes(16).toString('hex');
    panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${panel.webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${uri('dashboard.css')}">
<title>Claude Usage</title>
</head>
<body>
<main id="app"></main>
<script nonce="${nonce}" src="${uri('dashboard.js')}"></script>
</body>
</html>`;
  }

  update(state) {
    this.state = state;
    this.post();
  }

  post() {
    if (this.panel && this.state) this.panel.webview.postMessage(this.state);
  }

  dispose() {
    this.panel?.dispose();
  }
}

module.exports = { Dashboard };
