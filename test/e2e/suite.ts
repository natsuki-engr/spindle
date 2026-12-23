// VS Code の中で動く結合テスト。実際に claude CLI を呼ぶ（利用枠を少し使う）。
import * as vscode from 'vscode';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Controller } from '../../src/controller';
import type { SpindleInlineProvider } from '../../src/provider';

const CONTEXT =
  'ユーザー: 先方の要望は三点。一つ目（上限超過時は通知のみ）と三つ目（請求書を翌月五日発行）は対応可、二つ目（割引率一割五分）は来週の定例で営業部長に確認。';

function token(): vscode.CancellationToken {
  return new vscode.CancellationTokenSource().token;
}

export async function run(): Promise<void> {
  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'spindle');
  assert.ok(ext, '拡張が読み込まれていない');
  const api = (await ext.activate()) as { controller: Controller; provider: SpindleInlineProvider };
  const { controller, provider } = api;

  await controller.setContext(CONTEXT);
  await controller.setInstructions('取引先への返信。丁寧に、簡潔に。');
  console.log('viewState', JSON.stringify(controller.viewState()));

  const doc = await vscode.workspace.openTextDocument({
    language: 'markdown',
    content: '田中様\n\nお世話になっております。\nご要望いただいた三点について、',
  });
  await vscode.window.showTextDocument(doc);
  const end = doc.positionAt(doc.getText().length);

  // 1. 手動（Invoke）で候補が返る
  const manualCtx = { triggerKind: vscode.InlineCompletionTriggerKind.Invoke, selectedCompletionInfo: undefined };
  const items = await provider.provideInlineCompletionItems(doc, end, manualCtx, token());
  assert.ok(items && items.length === 1, '手動で候補が返らない');
  const text = String(items[0].insertText);
  console.log('manual:', JSON.stringify(text));
  assert.ok(text.length > 0 && text.length <= 300);
  assert.ok(!text.startsWith('ご要望いただいた三点について'), '書き写しが残っている');

  // システムプロンプトのファイルに context が入っている
  const sp = readFileSync(join(controller['promptFile']), 'utf8');
  assert.ok(sp.includes(CONTEXT));

  // 2. 打ち進めたら残りが返る（CLI は呼ばない）
  const edit = new vscode.WorkspaceEdit();
  edit.insert(doc.uri, end, text.slice(0, 3));
  await vscode.workspace.applyEdit(edit);
  const pos2 = doc.positionAt(doc.getText().length);
  const t0 = Date.now();
  const items2 = await provider.provideInlineCompletionItems(doc, pos2, manualCtx, token());
  assert.equal(String(items2?.[0].insertText), text.slice(3));
  assert.ok(Date.now() - t0 < 200, '使い回しなのに時間がかかった');

  // 3. 手動モードで自動トリガーは何もしない
  provider.forget();
  const autoCtx = { triggerKind: vscode.InlineCompletionTriggerKind.Automatic, selectedCompletionInfo: undefined };
  assert.equal(await provider.provideInlineCompletionItems(doc, pos2, autoCtx, token()), undefined);

  // 4. 自動モードでは80字以内
  await controller.setMode('auto');
  const items4 = await provider.provideInlineCompletionItems(doc, pos2, autoCtx, token());
  console.log('auto:', JSON.stringify(items4?.[0]?.insertText));
  assert.ok(items4 && String(items4[0].insertText).length <= 80);

  // 5. 取り消すとすぐ戻る
  provider.forget();
  const cts = new vscode.CancellationTokenSource();
  const p = provider.provideInlineCompletionItems(doc, pos2, manualCtx, cts.token);
  setTimeout(() => cts.cancel(), 1200);
  const t5 = Date.now();
  assert.equal(await p, undefined);
  assert.ok(Date.now() - t5 < 3000);

  // 6. 対象外の言語では何もしない
  const ts = await vscode.workspace.openTextDocument({ language: 'typescript', content: 'const a = ' });
  assert.equal(provider.isTarget(ts), false);

  await controller.setMode('manual');
  console.log('last', JSON.stringify(controller.viewState().last));
}
