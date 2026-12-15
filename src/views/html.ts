// The one HTML shell both webviews use. A strict content security policy: no remote anything, scripts only with a
// fresh nonce, styles only from the extension. The scripts build the page with textContent, never innerHTML, so a
// record's text cannot become markup.

import * as crypto from 'crypto';
import * as vscode from 'vscode';

export function nonce(): string {
  return crypto.randomBytes(18).toString('base64').replace(/[^A-Za-z0-9]/g, '');
}

export function shell(webview: vscode.Webview, extensionUri: vscode.Uri, script: string, title: string, bodyClass: string): string {
  const n = nonce();
  const media = (f: string) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', f)).toString();
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource}`,
    `img-src ${webview.cspSource} data:`,
    `font-src ${webview.cspSource}`,
    `script-src 'nonce-${n}'`,
  ].join('; ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${media('panel.css')}">
<title>${title}</title>
</head>
<body class="${bodyClass}">
<div id="app" aria-live="polite"><p class="muted">Reading the project...</p></div>
<script nonce="${n}" src="${media('common.js')}"></script>
<script nonce="${n}" src="${media(script)}"></script>
</body>
</html>`;
}
