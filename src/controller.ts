// 拡張の状態をまとめて持つ。サイドバー、ステータスバー、補完プロバイダーはここを見る。
import * as vscode from 'vscode';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SpindleError, resolveCli, runCompletion, RunResult } from './claude';
import { buildMessage, buildSystemPrompt, cutAtSentence, estimateTokens, finalize, stripRepeat, tailOf } from './prompt';

export type Mode = 'manual' | 'auto';

export interface LastStats {
  totalMs: number;
  visibleMs?: number;
  cacheRead?: number;
  cacheWrite?: number;
  chars: number;
  maxChars: number;
}

export interface ViewState {
  enabled: boolean;
  mode: Mode;
  model: string;
  status: 'idle' | 'running' | 'error';
  statusText: string;
  autoPaused: boolean;
  contextChars: number;
  contextTokens: number;
  contextWarn: boolean;
  last?: LastStats;
  todayCount: number;
}

const KEY_CONTEXT = 'spindle.context';
const KEY_INSTRUCTIONS = 'spindle.instructions';
const KEY_COUNT = 'spindle.count';

export function config() {
  const c = vscode.workspace.getConfiguration('spindle');
  return {
    enabled: c.get<boolean>('enabled', true),
    mode: c.get<Mode>('mode', 'manual'),
    autoDelayMs: c.get<number>('autoDelayMs', 800),
    model: c.get<string>('model', 'haiku'),
    languages: c.get<string[]>('languages', ['markdown', 'plaintext']),
    excludePatterns: c.get<string[]>('excludePatterns', []),
    cliPath: c.get<string>('cliPath', ''),
    timeoutMs: c.get<number>('timeoutMs', 15000),
    log: c.get<boolean>('log', true),
    maxAuto: c.get<number>('maxChars.auto', 80),
    maxManual: c.get<number>('maxChars.manual', 300),
    contextWarnChars: c.get<number>('contextWarnChars', 100000),
  };
}

export class Controller implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  private status: ViewState['status'] = 'idle';
  private errorText = '';
  private last?: LastStats;
  private running = 0;
  autoPaused = false;

  private promptFile: string;
  private promptWrite: Promise<void> = Promise.resolve();
  private promptDirty = true;
  private writeTimer?: NodeJS.Timeout;

  constructor(private readonly ctx: vscode.ExtensionContext, readonly log: vscode.LogOutputChannel) {
    const dir = (ctx.storageUri ?? ctx.globalStorageUri).fsPath;
    this.promptFile = join(dir, 'system-prompt.txt');
  }

  dispose() {
    this.changed.dispose();
    clearTimeout(this.writeTimer);
  }

  // --- context / instructions ---

  get context(): string {
    return this.ctx.workspaceState.get<string>(KEY_CONTEXT, '');
  }

  get instructions(): string {
    return this.ctx.workspaceState.get<string>(KEY_INSTRUCTIONS, '');
  }

  async setContext(value: string) {
    await this.ctx.workspaceState.update(KEY_CONTEXT, value);
    this.promptDirty = true;
    // 貼り付け中に何度も書かないよう、少し待ってから書き出す
    clearTimeout(this.writeTimer);
    this.writeTimer = setTimeout(() => void this.ensurePromptFile(), 500);
    this.changed.fire();
  }

  async setInstructions(value: string) {
    await this.ctx.workspaceState.update(KEY_INSTRUCTIONS, value);
  }

  private ensurePromptFile(): Promise<void> {
    if (!this.promptDirty) {
      return this.promptWrite;
    }
    this.promptDirty = false;
    const text = buildSystemPrompt(this.context);
    this.promptWrite = this.promptWrite.then(async () => {
      const dir = (this.ctx.storageUri ?? this.ctx.globalStorageUri).fsPath;
      await mkdir(dir, { recursive: true });
      const tmp = `${this.promptFile}.tmp`;
      await writeFile(tmp, text, 'utf8');
      await rename(tmp, this.promptFile);
    });
    return this.promptWrite;
  }

  // --- 設定 ---

  async setMode(mode: Mode) {
    await vscode.workspace.getConfiguration('spindle').update('mode', mode, vscode.ConfigurationTarget.Global);
    this.autoPaused = false;
    this.clearError();
  }

  async setModel(model: string) {
    await vscode.workspace.getConfiguration('spindle').update('model', model, vscode.ConfigurationTarget.Global);
  }

  notifyConfigChanged() {
    this.changed.fire();
  }

  // --- 状態 ---

  private clearError() {
    if (this.status === 'error') {
      this.status = 'idle';
      this.errorText = '';
    }
    this.changed.fire();
  }

  private todayKey(): string {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }

  private get todayCount(): number {
    const v = this.ctx.globalState.get<{ day: string; n: number }>(KEY_COUNT);
    return v && v.day === this.todayKey() ? v.n : 0;
  }

  private async countUp() {
    await this.ctx.globalState.update(KEY_COUNT, { day: this.todayKey(), n: this.todayCount + 1 });
  }

  viewState(): ViewState {
    const c = config();
    const ctxText = this.context;
    let statusText: string;
    if (!c.enabled) {
      statusText = 'Disabled';
    } else if (this.status === 'running') {
      statusText = 'Generating…';
    } else if (this.status === 'error') {
      statusText = this.errorText;
    } else if (c.mode === 'auto') {
      statusText = this.autoPaused ? 'Auto paused (press Ctrl+Alt+L to resume)' : 'Ready · completes when you stop typing';
    } else {
      statusText = 'Ready · press Ctrl+Alt+L to complete';
    }
    return {
      enabled: c.enabled,
      mode: c.mode,
      model: c.model,
      status: c.enabled ? this.status : 'idle',
      statusText,
      autoPaused: this.autoPaused,
      contextChars: ctxText.length,
      contextTokens: estimateTokens(ctxText),
      contextWarn: ctxText.length > c.contextWarnChars,
      last: this.last,
      todayCount: this.todayCount,
    };
  }

  // --- 補完 ---

  /**
   * 1回分の補完。候補がないときは undefined。
   * エラーは状態に反映し、自動呼び出しなら一時停止する。
   */
  async complete(before: string, after: string, manual: boolean, token: vscode.CancellationToken): Promise<string | undefined> {
    const c = config();
    const maxChars = manual ? c.maxManual : c.maxAuto;
    await this.ensurePromptFile();
    if (token.isCancellationRequested) {
      return undefined;
    }

    const ac = new AbortController();
    const sub = token.onCancellationRequested(() => ac.abort());
    const tail = tailOf(before);
    this.running++;
    this.status = 'running';
    this.changed.fire();

    let result: RunResult;
    try {
      result = await runCompletion({
        cliPath: resolveCli(c.cliPath),
        model: c.model,
        systemPromptFile: this.promptFile,
        message: buildMessage(this.instructions, before, after),
        tail,
        maxChars,
        timeoutMs: c.timeoutMs,
        signal: ac.signal,
        cwd: (this.ctx.storageUri ?? this.ctx.globalStorageUri).fsPath,
      });
    } catch (e) {
      const err = e instanceof SpindleError ? e : new SpindleError('cli', String(e));
      this.log.error(`[${err.kind}] ${err.message}`);
      this.status = 'error';
      this.errorText = err.message;
      if (!manual) {
        this.autoPaused = true;
      }
      return undefined;
    } finally {
      sub.dispose();
      this.running--;
      if (this.running === 0 && this.status === 'running') {
        this.status = 'idle';
      }
      this.changed.fire();
    }

    if (manual) {
      this.autoPaused = false;
    }
    if (result.stop === 'abort') {
      this.log.debug(`Cancelled after ${result.totalMs}ms`);
      return undefined;
    }
    if (result.stop === 'mismatch') {
      this.log.warn(`Discarded: the output did not start with the expected tail (tail=${JSON.stringify(tail)})`);
      return undefined;
    }

    const body = stripRepeat(before, result.body);
    if (body !== result.body) {
      this.log.warn(`Removed ${result.body.length - body.length} repeated chars from the start of the output`);
    }
    const text = finalize(cutAtSentence(body, maxChars), after);
    this.last = {
      totalMs: result.totalMs,
      visibleMs: result.visibleMs,
      cacheRead: result.usage?.cacheRead,
      cacheWrite: result.usage?.cacheWrite,
      chars: text.length,
      maxChars,
    };
    await this.countUp();
    if (c.log) {
      const u = result.usage;
      this.log.info(
        `${manual ? 'manual' : 'auto'} ${c.model} total=${result.totalMs}ms visible=${result.visibleMs ?? '-'}ms ` +
          `stop=${result.stop} cacheRead=${u?.cacheRead ?? '-'} cacheWrite=${u?.cacheWrite ?? '-'} input=${u?.input ?? '-'} ` +
          `output=${text.length}/${maxChars} chars`,
      );
    }
    this.changed.fire();
    return text || undefined;
  }
}
