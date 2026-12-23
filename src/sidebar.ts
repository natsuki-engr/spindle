// サイドバーの Webview。context と instructions の入力欄、呼び出し方とモデルの切り替え、直近の補完の情報。
import * as vscode from 'vscode';
import { randomBytes } from 'node:crypto';
import { Controller, Mode } from './controller';

type FromView =
  | { type: 'ready' }
  | { type: 'context'; value: string }
  | { type: 'instructions'; value: string }
  | { type: 'mode'; value: Mode }
  | { type: 'model'; value: string }
  | { type: 'openSettings' };

export class SidebarProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;

  constructor(private readonly controller: Controller) {
    controller.onDidChange(() => this.postState());
  }

  resolveWebviewView(view: vscode.WebviewView) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = html(randomBytes(16).toString('base64'));
    view.webview.onDidReceiveMessage((m: FromView) => void this.onMessage(m));
    view.onDidDispose(() => {
      this.view = undefined;
    });
  }

  private async onMessage(m: FromView) {
    switch (m.type) {
      case 'ready':
        this.postTexts();
        this.postState();
        break;
      case 'context':
        await this.controller.setContext(m.value);
        break;
      case 'instructions':
        await this.controller.setInstructions(m.value);
        break;
      case 'mode':
        await this.controller.setMode(m.value);
        break;
      case 'model':
        await this.controller.setModel(m.value);
        break;
      case 'openSettings':
        await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:Natsuki.spindle');
        break;
    }
  }

  /** 入力欄の中身を送る。入力中に上書きしないよう、最初とクリアのときだけ。 */
  private postTexts() {
    void this.view?.webview.postMessage({
      type: 'texts',
      context: this.controller.context,
      instructions: this.controller.instructions,
    });
  }

  private postState() {
    void this.view?.webview.postMessage({ type: 'state', state: this.controller.viewState() });
  }
}

function html(nonce: string): string {
  return /* html */ `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  body { padding: 4px 12px 16px 12px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); }
  .stack { display: flex; flex-direction: column; gap: 18px; }
  .group { display: flex; flex-direction: column; gap: 8px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .label { color: var(--vscode-descriptionForeground); font-size: 12px; }
  .seg { display: flex; border: 1px solid var(--vscode-input-border, var(--vscode-widget-border, transparent)); border-radius: 4px; overflow: hidden; }
  .seg button { height: 26px; padding: 0 12px; border: 0; background: transparent; color: var(--vscode-foreground); font: inherit; font-size: 12px; cursor: pointer; }
  .seg button[aria-pressed="true"] { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  select { height: 26px; min-width: 108px; background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border, transparent); border-radius: 4px; font: inherit; font-size: 12px; padding: 0 6px; }
  .status { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; color: var(--vscode-descriptionForeground); }
  .dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; margin-top: 5px; background: var(--vscode-testing-iconPassed, #3fb950); }
  .dot.running { background: var(--vscode-progressBar-background, #0078d4); }
  .dot.error { background: var(--vscode-errorForeground, #f14c4c); }
  .dot.off { background: var(--vscode-disabledForeground, #888); }
  .status.error { color: var(--vscode-errorForeground); }
  h2 { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: 0.06em; }
  .meta { font-size: 11px; color: var(--vscode-descriptionForeground); }
  .meta.warn { color: var(--vscode-editorWarning-foreground); }
  textarea { box-sizing: border-box; width: 100%; resize: vertical; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); border-radius: 4px; padding: 8px 10px; font: inherit; font-size: 12.5px; line-height: 1.6; }
  textarea:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  textarea::placeholder { color: var(--vscode-input-placeholderForeground); }
  #context { height: 150px; font-family: var(--vscode-editor-font-family); font-size: 11.5px; line-height: 1.55; }
  #instructions { height: 160px; }
  .note { font-size: 11px; color: var(--vscode-descriptionForeground); }
  dl { margin: 0; display: grid; grid-template-columns: 88px minmax(0, 1fr); row-gap: 5px; font-size: 12px; }
  dt { color: var(--vscode-descriptionForeground); }
  dd { margin: 0; }
  kbd { font-family: var(--vscode-editor-font-family); font-size: 11px; border: 1px solid var(--vscode-widget-border, #555); border-radius: 3px; padding: 0 4px; }
</style>
</head>
<body>
<div class="stack">
  <div class="group">
    <div class="row">
      <span class="label">Trigger</span>
      <div class="seg" role="group" aria-label="Trigger">
        <button id="mode-auto" aria-pressed="false">Auto</button>
        <button id="mode-manual" aria-pressed="true">Manual</button>
      </div>
    </div>
    <div class="row">
      <label class="label" for="model">Model</label>
      <select id="model">
        <option value="haiku">haiku</option>
        <option value="sonnet">sonnet</option>
        <option value="opus">opus</option>
      </select>
    </div>
    <div class="status" id="status-row"><span class="dot" id="dot"></span><span id="status"></span></div>
  </div>

  <section class="group" aria-labelledby="ctx-h">
    <div class="row">
      <h2 id="ctx-h">CONTEXT</h2>
      <span class="meta" id="ctx-meta">Conversation background</span>
    </div>
    <textarea id="context" aria-labelledby="ctx-h" spellcheck="false" placeholder="Paste a Claude Code /export, or a summary of it"></textarea>
    <span class="note" id="ctx-note">Without context, completions rely on the draft alone</span>
  </section>

  <section class="group" aria-labelledby="ins-h">
    <div class="row">
      <h2 id="ins-h">INSTRUCTIONS</h2>
      <span class="meta">What to write, to whom, and how</span>
    </div>
    <textarea id="instructions" aria-labelledby="ins-h" placeholder="e.g.&#10;To: a contact at a client&#10;Goal: ask to reschedule the meeting&#10;Style: polite and brief, no emoji&#10;Cover: apology, three dates, sign-off"></textarea>
  </section>

  <section class="group" aria-labelledby="last-h">
    <h2 id="last-h">Last completion</h2>
    <p class="note" id="last-empty" style="margin:0">No completions yet</p>
    <dl id="last" hidden>
      <dt>Time</dt><dd id="last-time"></dd>
      <dt>Cache</dt><dd id="last-cache"></dd>
      <dt>Output</dt><dd id="last-out"></dd>
      <dt>Today</dt><dd id="last-count"></dd>
    </dl>
  </section>
</div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const ctx = $('context'), ins = $('instructions');
  const fmt = (n) => (n ?? 0).toLocaleString('en-US');
  const sec = (ms) => (ms / 1000).toFixed(1) + 's';

  function debounce(fn, ms) {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  }
  const sendContext = debounce(() => vscode.postMessage({ type: 'context', value: ctx.value }), 300);
  const sendInstructions = debounce(() => vscode.postMessage({ type: 'instructions', value: ins.value }), 300);
  ctx.addEventListener('input', sendContext);
  ins.addEventListener('input', sendInstructions);
  $('mode-auto').addEventListener('click', () => vscode.postMessage({ type: 'mode', value: 'auto' }));
  $('mode-manual').addEventListener('click', () => vscode.postMessage({ type: 'mode', value: 'manual' }));
  $('model').addEventListener('change', (e) => vscode.postMessage({ type: 'model', value: e.target.value }));

  window.addEventListener('message', (e) => {
    const m = e.data;
    if (m.type === 'texts') {
      ctx.value = m.context;
      ins.value = m.instructions;
    } else if (m.type === 'state') {
      render(m.state);
    }
  });

  function render(s) {
    $('mode-auto').setAttribute('aria-pressed', String(s.mode === 'auto'));
    $('mode-manual').setAttribute('aria-pressed', String(s.mode === 'manual'));
    $('model').value = s.model;
    $('status').textContent = s.statusText;
    $('dot').className = 'dot ' + (!s.enabled ? 'off' : s.status);
    $('status-row').className = 'status' + (s.status === 'error' ? ' error' : '');
    const meta = $('ctx-meta');
    if (s.contextChars > 0) {
      meta.textContent = fmt(s.contextChars) + ' chars · ~' + fmt(s.contextTokens) + ' tokens' + (s.contextWarn ? ' (too large; consider a summary)' : '');
      meta.className = 'meta' + (s.contextWarn ? ' warn' : '');
      $('ctx-note').hidden = true;
    } else {
      meta.textContent = 'Conversation background';
      meta.className = 'meta';
      $('ctx-note').hidden = false;
    }
    if (s.last) {
      $('last-empty').hidden = true;
      $('last').hidden = false;
      $('last-time').textContent = sec(s.last.totalMs) + (s.last.visibleMs ? ' (first text ' + sec(s.last.visibleMs) + ')' : '');
      $('last-cache').textContent = s.last.cacheRead === undefined ? 'unknown' : 'read ' + fmt(s.last.cacheRead) + ' · write ' + fmt(s.last.cacheWrite);
      $('last-out').textContent = fmt(s.last.chars) + ' chars (max ' + fmt(s.last.maxChars) + ')';
      $('last-count').textContent = fmt(s.todayCount) + (s.todayCount === 1 ? ' completion' : ' completions');
    }
  }

  vscode.postMessage({ type: 'ready' });
</script>
</body>
</html>`;
}
