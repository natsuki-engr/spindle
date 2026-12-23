// インライン補完のプロバイダー。
import * as vscode from 'vscode';
import { config, Controller } from './controller';

const BEFORE_MAX = 8000;
const AFTER_MAX = 2000;
const PREFIX_CHECK = 300;

interface Shown {
  uri: string;
  anchor: number;
  prefix: string;
  text: string;
}

function sleep(ms: number, token: vscode.CancellationToken): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      sub.dispose();
      resolve(true);
    }, ms);
    const sub = token.onCancellationRequested(() => {
      clearTimeout(timer);
      sub.dispose();
      resolve(false);
    });
  });
}

export class SpindleInlineProvider implements vscode.InlineCompletionItemProvider {
  /** ショートカットで呼ばれた直後だけ true */
  manualRequested = false;
  private shown?: Shown;

  constructor(private readonly controller: Controller) {}

  /** 対象のファイルか（言語と除外パターン） */
  isTarget(doc: vscode.TextDocument): boolean {
    const c = config();
    if (!c.enabled || !c.languages.includes(doc.languageId)) {
      return false;
    }
    return !c.excludePatterns.some((pattern) => vscode.languages.match({ pattern }, doc) > 0);
  }

  async provideInlineCompletionItems(
    doc: vscode.TextDocument,
    pos: vscode.Position,
    ctx: vscode.InlineCompletionContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.InlineCompletionItem[] | undefined> {
    const manual = this.manualRequested || ctx.triggerKind === vscode.InlineCompletionTriggerKind.Invoke;
    this.manualRequested = false;

    if (!this.isTarget(doc) || ctx.selectedCompletionInfo) {
      return undefined;
    }

    // 表示中の候補を打ち進めた・一部受け入れた場合は、残りをそのまま返す
    const rest = this.restOfShown(doc, pos);
    if (rest !== undefined) {
      return [new vscode.InlineCompletionItem(rest, new vscode.Range(pos, pos))];
    }

    const c = config();
    if (!manual) {
      if (c.mode !== 'auto' || this.controller.autoPaused) {
        return undefined;
      }
      if (!(await sleep(c.autoDelayMs, token))) {
        return undefined;
      }
    }

    const offset = doc.offsetAt(pos);
    const full = doc.getText();
    const before = full.slice(Math.max(0, offset - BEFORE_MAX), offset);
    const after = full.slice(offset, offset + AFTER_MAX);
    if (!manual && before.trim() === '') {
      return undefined;
    }

    const text = await this.controller.complete(before, after, manual, token);
    if (!text || token.isCancellationRequested) {
      return undefined;
    }
    this.shown = {
      uri: doc.uri.toString(),
      anchor: offset,
      prefix: full.slice(Math.max(0, offset - PREFIX_CHECK), offset),
      text,
    };
    return [new vscode.InlineCompletionItem(text, new vscode.Range(pos, pos))];
  }

  private restOfShown(doc: vscode.TextDocument, pos: vscode.Position): string | undefined {
    const s = this.shown;
    if (!s || s.uri !== doc.uri.toString()) {
      return undefined;
    }
    const offset = doc.offsetAt(pos);
    const full = doc.getText();
    const typed = offset >= s.anchor ? full.slice(s.anchor, offset) : undefined;
    const prefixOk = full.slice(Math.max(0, s.anchor - PREFIX_CHECK), s.anchor) === s.prefix;
    if (typed === undefined || !prefixOk || !s.text.startsWith(typed) || typed.length >= s.text.length) {
      this.shown = undefined;
      return undefined;
    }
    return s.text.slice(typed.length);
  }

  /** 新しく手動で呼び出すときは、表示中の候補を使い回さない */
  forget() {
    this.shown = undefined;
  }
}
