import * as vscode from 'vscode';
import { config, Controller } from './controller';
import { SpindleInlineProvider } from './provider';
import { SidebarProvider } from './sidebar';

export function activate(ctx: vscode.ExtensionContext) {
  const log = vscode.window.createOutputChannel('Spindle', { log: true });
  const controller = new Controller(ctx, log);
  const provider = new SpindleInlineProvider(controller);
  const sidebar = new SidebarProvider(controller);

  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.command = 'spindle.toggleMode';
  const renderStatus = () => {
    const s = controller.viewState();
    const label = `Spindle: ${s.mode === 'auto' ? (s.autoPaused ? 'Auto (paused)' : 'Auto') : 'Manual'} · ${s.model}`;
    if (!s.enabled) {
      status.text = '$(circle-slash) Spindle: Disabled';
    } else if (s.status === 'running') {
      status.text = `$(loading~spin) ${label}`;
    } else if (s.status === 'error') {
      status.text = `$(warning) ${label}`;
    } else {
      status.text = label;
    }
    status.tooltip = `${s.statusText}\nClick to toggle Auto/Manual`;
    status.show();
  };
  renderStatus();

  ctx.subscriptions.push(
    log,
    controller,
    status,
    controller.onDidChange(renderStatus),
    vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, provider),
    vscode.window.registerWebviewViewProvider('spindle.sidebar', sidebar, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('spindle.trigger', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || !provider.isTarget(editor.document)) {
        void vscode.window.showInformationMessage('Spindle: completions are off for this file (see spindle.languages and spindle.excludePatterns).');
        return;
      }
      provider.forget();
      provider.manualRequested = true;
      await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger');
    }),
    vscode.commands.registerCommand('spindle.toggleMode', async () => {
      await controller.setMode(config().mode === 'auto' ? 'manual' : 'auto');
    }),
    vscode.commands.registerCommand('spindle.showLog', () => log.show()),
    vscode.commands.registerCommand('spindle.openSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', '@ext:Natsuki.spindle'),
    ),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('spindle')) {
        controller.notifyConfigChanged();
      }
    }),
  );

  // 結合テスト用
  return { controller, provider };
}

export function deactivate() {}
